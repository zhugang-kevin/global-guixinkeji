'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'guixin-shopify-embedded-'));
process.env.OPC_DATA_DIR = TMP;
process.env.SHOPIFY_APP_CLIENT_SECRET = process.env.SHOPIFY_APP_CLIENT_SECRET || 'shpss_embedded_test_secret';

let pass = 0, fail = 0;
function ok(cond, name, extra) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; console.log('  ✗ ' + name + (extra === undefined ? '' : ' :: ' + JSON.stringify(extra).slice(0, 280))); }
}
function b64u(v) { return Buffer.from(v).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); }
function signJwt(payload, secret) {
  const header = b64u(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const body = b64u(JSON.stringify(payload));
  const sig = crypto.createHmac('sha256', secret).update(header + '.' + body).digest('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  return header + '.' + body + '.' + sig;
}

(async () => {
  console.log('\n== Shopify Embedded App + Billing Hardening ==\n');
  const repo = path.resolve(__dirname, '..');
  const CLIENT_ID = 'client-embedded-test';
  const SECRET = 'shpss_embedded_test_secret';
  const SHOP = 'embedded-test.myshopify.com';
  const now = Math.floor(Date.now() / 1000);
  const idTokenMod = require('./shopify-id-token');
  const goodPayload = { iss: 'https://' + SHOP + '/admin', dest: 'https://' + SHOP, aud: CLIENT_ID, sub: '42', sid: 'sid-1', iat: now, nbf: now - 5, exp: now + 60 };
  const goodToken = signJwt(goodPayload, SECRET);
  const v1 = idTokenMod.verifyIdToken(goodToken, { clientSecret: SECRET, clientId: CLIENT_ID, now });
  ok(v1.ok && v1.shop === SHOP && v1.userId === '42' && v1.sessionId === 'sid-1', '有效 App Bridge ID token 通过签名与 claims 校验', v1);
  ok(idTokenMod.verifyIdToken(goodToken, { clientSecret: '', clientId: CLIENT_ID, now }).code === 'SHOPIFY_APP_CLIENT_SECRET_MISSING', '缺少 Client Secret 时按规范返回 500 错误码');
  ok(idTokenMod.verifyIdToken(goodToken, { clientSecret: 'wrong', clientId: CLIENT_ID, now }).code === 'SHOPIFY_ID_TOKEN_INVALID', '错误签名被拒绝');
  ok(idTokenMod.verifyIdToken(signJwt(Object.assign({}, goodPayload, { exp: now - 1 }), SECRET), { clientSecret: SECRET, clientId: CLIENT_ID, now }).code === 'SHOPIFY_ID_TOKEN_EXPIRED', '过期 ID token 被拒绝');
  ok(idTokenMod.verifyIdToken(signJwt(Object.assign({}, goodPayload, { aud: 'other' }), SECRET), { clientSecret: SECRET, clientId: CLIENT_ID, now }).code === 'SHOPIFY_ID_TOKEN_INVALID', 'audience 不匹配被拒绝');
  ok(idTokenMod.verifyIdToken(signJwt(Object.assign({}, goodPayload, { iss: 'https://evil.myshopify.com/admin' }), SECRET), { clientSecret: SECRET, clientId: CLIENT_ID, now }).code === 'SHOPIFY_ID_TOKEN_INVALID', 'issuer 不匹配被拒绝');
  ok(idTokenMod.verifyIdToken(signJwt(Object.assign({}, goodPayload, { dest: 'https://evil.myshopify.com' }), SECRET), { clientSecret: SECRET, clientId: CLIENT_ID, now }).code === 'SHOPIFY_ID_TOKEN_INVALID', 'destination 不匹配被拒绝');
  ok(!idTokenMod.verifyIdToken(goodToken + '=', { clientSecret: SECRET, clientId: CLIENT_ID, now }).ok, '带填充的非紧凑 JWS 被拒绝');

  let sentBody = '';
  const cfg = { clientId: CLIENT_ID, clientSecret: SECRET, scopes: 'read_products,write_products,write_online_store_navigation', apiVersion: '2026-10' };
  const ex = await idTokenMod.exchangeIdToken({
    shop: SHOP, idToken: goodToken, cfg,
    fetchImpl: async (url, opt) => {
      sentBody = String(opt.body);
      return { ok: true, status: 200, text: async () => JSON.stringify({
        access_token: 'shpat_embed_new', refresh_token: 'shprt_embed_new', expires_in: 3600, refresh_token_expires_in: 7776000,
        scope: 'read_products,write_products,write_online_store_navigation'
      }) };
    }
  });
  ok(ex.ok && ex.accessToken === 'shpat_embed_new' && ex.refreshToken === 'shprt_embed_new', 'token exchange 返回短期离线令牌与刷新令牌', ex);
  ok(sentBody.includes('grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Atoken-exchange') &&
    sentBody.includes('subject_token=') && sentBody.includes('expiring=1') &&
    sentBody.includes('requested_token_type=urn%3Ashopify%3Aparams%3Aoauth%3Atoken-type%3Aoffline-access-token'),
    'token exchange 请求包含官方 grant_type / subject_token / expiring=1 参数');
  const exMissing = await idTokenMod.exchangeIdToken({
    shop: SHOP, idToken: goodToken, cfg,
    fetchImpl: async () => ({ ok: true, status: 200, text: async () => JSON.stringify({ access_token: 't', scope: 'read_products,write_products' }) })
  });
  ok(exMissing.ok === false && exMissing.code === 'SHOPIFY_SCOPES_MISSING', 'token exchange 缺少已请求 scope 时拒绝');

  const embeddedStore = require('./shopify-embedded-store');
  const OWNER = 'shopify+embedded-test@shops.guixinkeji.cn';
  const sv = embeddedStore.save(OWNER, SHOP, ex);
  ok(sv.ok, '嵌入式令牌保存成功');
  const rawTokens = fs.readFileSync(path.join(TMP, embeddedStore.FILE), 'utf8');
  ok(!rawTokens.includes('shpat_embed_new') && !rawTokens.includes('shprt_embed_new') && rawTokens.includes('accessTokenEnc'), '本地令牌文件加密落盘，不含明文 access/refresh token');
  const vault = require('./shopify-vault');
  const resolved = await vault.resolve(OWNER, SHOP);
  ok(resolved.accessToken === 'shpat_embed_new' && resolved.refreshToken === 'shprt_embed_new' && typeof resolved.onRefresh === 'function', 'vault.resolve 优先解析嵌入式加密令牌并附带刷新回调');
  const whSecret = await vault.resolveWebhookSecret(OWNER, SHOP);
  ok(whSecret === SECRET, '嵌入式店铺 Webhook 验签使用 App Client Secret');

  const auth = require('./auth-core');
  const issued = auth.ensureShopifySession(SHOP);
  const sess = auth.authenticateToken(issued.token);
  ok(issued.ok && sess && sess.authProvider === 'shopify' && sess.shopifyShop === SHOP && sess.dataOwner === issued.owner, '生成合成 Shopify 店铺会话，不要求 GLOBAL 登录', sess);
  ok(issued.user && issued.user.authProvider === 'shopify' && issued.user.shopifyShop === SHOP, '返回给前端的用户信息标记 Shopify 来源');

  const billing = require('./shopify-billing');
  const billingSource = fs.readFileSync(path.join(__dirname, 'shopify-billing.js'), 'utf8');
  ok(!/appSubscriptionCreate\s*\(/.test(billingSource) && !/mutation AppSubscriptionCreate/.test(billingSource), 'App Pricing 模式下代码不再调用 appSubscriptionCreate');
  const created = billing.createSubscription(OWNER, SHOP, {});
  ok(created.ok && created.billingSource === 'shopify-app-pricing' &&
    created.planSelectionUrl === 'https://admin.shopify.com/store/embedded-test/charges/guixin-connector/pricing_plans' &&
    created.trialDays === 30, '生成 Shopify 托管套餐选择页链接（$5 USD/月、30 天试用）', created);
  ok(created.plan.amount === '5.00' && created.plan.currencyCode === 'USD' && created.plan.interval === 'EVERY_30_DAYS' && created.plan.trialDays === 30,
    'App Pricing 套餐为 30 天免费试用、每 30 天 USD $5.00、USD 币种', created.plan);
  ok(billing.planSelectionUrl('bad') === '' && billing.createSubscription(OWNER, 'bad', {}).code === 'INVALID_SHOP_DOMAIN', '非法店铺域名不返回套餐链接');
  ok(billing.isEntitled(OWNER, SHOP) === false && billing.statusView(OWNER, SHOP).status === 'NONE' && billing.statusView(OWNER, SHOP).billingSource === 'shopify-app-pricing',
    '未批准前不授予订阅权益，且账单来源标记为 Shopify App Pricing');
  const activeClient = {
    request: async () => ({ status: 200, json: { data: { currentAppInstallation: { activeSubscriptions: [
      { id: 'gid://shopify/AppSubscription/123', name: 'Guixin Monthly', status: 'ACTIVE', currentPeriodEnd: '2027-01-19T00:00:00Z' }
    ] } } } })
  };
  const verified = await billing.verifyActiveSubscription(OWNER, SHOP, { client: activeClient });
  ok(verified.ok && verified.entitled === true && billing.isEntitled(OWNER, SHOP) === true, 'activeSubscriptions 返回 ACTIVE 后才授予权益');
  const wh = billing.handleWebhook(OWNER, SHOP, 'app_subscriptions/update', { app_subscription: { admin_graphql_api_id: 'gid://shopify/AppSubscription/123', status: 'cancelled', name: 'Guixin Monthly' } });
  ok(wh.ok && wh.status === 'CANCELLED' && billing.isEntitled(OWNER, SHOP) === false, 'app_subscriptions/update 取消事件立即撤销权益');
  ok(billing.billingTest({ test: false }) === false && billing.billingTest({ test: true }) === true, '测试计费标志可显式控制，生产默认可关闭 test');

  const core = require('./shopify-core');
  const whMod = require('./shopify-webhook');
  ok(whMod.TOPIC_ENUM['app_subscriptions/update'] === 'APP_SUBSCRIPTIONS_UPDATE' && whMod.DEFAULT_TOPICS.includes('app_subscriptions/update'), '默认 Webhook 订阅包含 app_subscriptions/update');
  ok(whMod.DEFAULT_TOPICS.includes('orders/fulfilled') && whMod.DEFAULT_TOPICS.includes('orders/partially_fulfilled') &&
    !whMod.DEFAULT_TOPICS.includes('fulfillments/create'), '默认 Webhook 使用 read_orders 权限内的履约主题，避免无权主题导致注册失败');
  ok(core.normalizeWebhook('app_subscriptions/update', { app_subscription: { status: 'active' } }).kind === 'subscription', '订阅事件归一化正确');

  const svc = require('./shopify-service');
  svc.recordAuthorization(OWNER, SHOP, { ok: true });
  const un = svc.ingestWebhook(OWNER, { shopDomain: SHOP, topic: 'app/uninstalled', eventId: 'evt-embedded-uninstall', payload: { myshopify_domain: SHOP } });
  ok(un.ok && un.action === 'uninstalled', '卸载事件标记连接取消');
  ok(embeddedStore.has(SHOP) === false && !fs.readFileSync(path.join(TMP, embeddedStore.FILE), 'utf8').includes(SHOP), '卸载事件删除本地加密令牌');
  ok(svc.ownerForShop(SHOP).ok === false && billing.statusView(OWNER, SHOP).status === 'CANCELLED', '卸载后不再解析店铺且订阅状态取消');

  // App Bridge page + config
  const pageMod = require('./shopify-embedded-page');
  const indexHtml = fs.readFileSync(path.join(repo, 'app', 'index.html'), 'utf8');
  const html = pageMod.render(indexHtml, { apiKey: CLIENT_ID, version: 'test' });
  const firstScript = html.indexOf('<script');
  ok(firstScript >= 0 && html.slice(firstScript, firstScript + 160).includes('cdn.shopify.com/shopifycloud/app-bridge.js'), '嵌入式页面首个 script 标签加载 Shopify 官方 App Bridge');
  ok(/<meta name="shopify-api-key" content="client-embedded-test">/.test(html) && html.includes('<base href="/">') &&
    html.includes('<meta name="referrer" content="no-referrer">'), '嵌入式页面配置 API key、no-referrer 与 base 路径');
  ok(html.indexOf('/js/embedded.js') > 0 && html.indexOf('/js/embedded.js') < html.indexOf('js/app.js'), 'embedded.js 在 app.js 之前加载');
  const csp = pageMod.csp();
  ok(/frame-ancestors https:\/\/\*\.myshopify\.com https:\/\/admin\.shopify\.com/.test(csp) && /script-src 'self' https:\/\/cdn\.shopify\.com/.test(csp), '嵌入式响应 CSP 允许 Shopify 后台 iframe 与 App Bridge CDN');
  const toml = fs.readFileSync(path.join(repo, 'shopify-connector', 'shopify.app.toml'), 'utf8');
  ok(/embedded\s*=\s*true/.test(toml) && /application_url\s*=\s*"https:\/\/global\.guixinkeji\.cn\/shopify\/app"/.test(toml), 'shopify.app.toml 开启 embedded 并指向 App Home 地址');
  ok(!/read_themes|write_themes/.test(toml) && /write_online_store_navigation/.test(toml), '公开 App Store 配置移除直接主题文件权限，保留导航权限');
  const manifest = fs.readFileSync(path.join(repo, 'shopify-connector', '.shopify', 'deploy-bundle', 'manifest.json'), 'utf8');
  ok(/"embedded": true/.test(manifest) && manifest.includes('/shopify/app') && !/read_themes|write_themes/.test(manifest), '部署 manifest 与 TOML 的嵌入式与权限配置一致');
  const terms = require('./legal-pages').terms();
  const support = require('./legal-pages').support();
  ok(/\$5\.00/.test(terms) && /30-day free trial/i.test(terms) && /Shopify App Pricing/.test(terms), '服务条款写明 $5 USD/30 天试用与 Shopify App Pricing');
  ok(/\$5\.00/.test(support) && /30-day free trial/i.test(support) && /hosted plan selection/i.test(support), '支持页说明 30 天试用、$5/月账单与托管套餐页');
  const embeddedUi = fs.readFileSync(path.join(repo, 'app', 'js', 'embedded.js'), 'utf8');
  ok(embeddedUi.includes('planSelectionUrl') && embeddedUi.includes("global.open(url, '_top')") && !embeddedUi.includes('/api/shopify/app/billing/subscribe'),
    '嵌入前端通过 App Bridge 顶层跳转 Shopify 托管套餐页，不再请求代码内创建订阅');
  ok(embeddedUi.includes("referrerPolicy: 'no-referrer'"), '嵌入会话请求不发送 Referer，避免 id_token 进入访问日志');
  ok(embeddedUi.includes('grid-template-rows:var(--topbar-h) 1fr') && embeddedUi.includes('[data-act="logout"]') &&
    embeddedUi.includes('padding-bottom:72px') && embeddedUi.includes('Guixin Connector'),
    '嵌入模式隐藏状态栏与退出按钮、避免顶栏竖排并预留 Sidekick 底部空间');

  // End-to-end HTTP: App Home session -> billing subscribe/paywall -> active -> cancel webhook
  process.env.SHOPIFY_APP_CLIENT_ID = process.env.SHOPIFY_APP_CLIENT_ID || CLIENT_ID;
  process.env.SHOPIFY_APP_CLIENT_SECRET = SECRET;
  process.env.SHOPIFY_APP_SCOPES = 'read_products,write_products';
  let fakeActive = false;
  const fakeCaptured = {};
  const origFetch = global.fetch;
  const jsonRes = (obj) => ({ ok: true, status: 200, json: async () => obj, text: async () => JSON.stringify(obj) });
  global.fetch = async (url, init) => {
    const u = String(url || '');
    if (u.indexOf('https://' + SHOP + '/admin/oauth/access_token') === 0) {
      fakeCaptured.tokenBody = String(init && init.body || '');
      return { ok: true, status: 200, text: async () => JSON.stringify({ access_token: 'shpat_http_e2e', refresh_token: 'shprt_http_e2e', expires_in: 3600, refresh_token_expires_in: 7776000, scope: 'read_products,write_products' }) };
    }
    if (u.indexOf('https://' + SHOP + '/admin/api/') === 0) {
      const body = JSON.parse(String(init && init.body || '{}'));
      const q = String(body.query || '');
      if (q.includes('publications') && q.includes('locations')) {
        return jsonRes({ data: { publications: { nodes: [{ id: 'gid://shopify/Publication/1', name: 'Online Store', catalog: { title: 'Online Store' } }] }, locations: { nodes: [{ id: 'gid://shopify/Location/1', name: 'Warehouse', isActive: true }] } } });
      }
      if (q.includes('webhookSubscriptionCreate')) {
        const v = body.variables || {};
        return jsonRes({ data: { webhookSubscriptionCreate: { userErrors: [], webhookSubscription: { id: 'gid://shopify/WebhookSubscription/1', topic: v.topic, uri: v.webhookSubscription && v.webhookSubscription.uri, format: 'JSON' } } } });
      }
      if (q.includes('AppSubscriptionCreate')) {
        fakeCaptured.billingCreateCalled = true;
        return jsonRes({ errors: [{ message: 'appSubscriptionCreate must not be called with Shopify App Pricing' }] });
      }
      if (q.includes('ActiveAppSubscriptions')) {
        return jsonRes({ data: { currentAppInstallation: { activeSubscriptions: fakeActive ? [{ id: 'gid://shopify/AppSubscription/123', name: 'Guixin Monthly', status: 'ACTIVE', currentPeriodEnd: '2027-01-19T00:00:00Z' }] : [] } } });
      }
    }
    return origFetch(url, init);
  };
  const http = require('http');
  const apiMod = require('./platform-api');
  await new Promise((resolve, reject) => { apiMod.server.once('error', reject); apiMod.server.listen(0, '127.0.0.1', resolve); });
  const base = 'http://127.0.0.1:' + apiMod.server.address().port;
  function httpReq(method, p, body, token, extraHeaders) {
    return new Promise((resolve, reject) => {
      const data = body === undefined || body === null ? null : Buffer.from(typeof body === 'string' ? body : JSON.stringify(body));
      const headers = Object.assign({ Host: '127.0.0.1:' + apiMod.server.address().port }, extraHeaders || {});
      if (data) { headers['Content-Type'] = 'application/json'; headers['Content-Length'] = String(data.length); }
      if (token) headers.Authorization = 'Bearer ' + token;
      const r = http.request({ host: '127.0.0.1', port: apiMod.server.address().port, path: p, method, headers }, res => {
        const chunks = []; res.on('data', c => chunks.push(c)); res.on('end', () => {
          const raw = Buffer.concat(chunks).toString('utf8');
          let json = null; try { json = JSON.parse(raw); } catch (_) {}
          resolve({ status: res.statusCode, body: json, raw, headers: res.headers });
        });
      });
      r.on('error', reject); if (data) r.write(data); r.end();
    });
  }
  const pageRes = await httpReq('GET', '/shopify/app');
  ok(pageRes.status === 200 && /cdn\.shopify\.com\/shopifycloud\/app-bridge\.js/.test(pageRes.raw) &&
    /frame-ancestors https:\/\/\*\.myshopify\.com https:\/\/admin\.shopify\.com/.test(String(pageRes.headers['content-security-policy'] || '')),
    'GET /shopify/app 返回嵌入式页面、App Bridge 与 Shopify frame-ancestors CSP', pageRes.status);
  const sessionRes = await httpReq('POST', '/api/shopify/app/session', {}, goodToken);
  ok(sessionRes.status === 200 && sessionRes.body && sessionRes.body.ok && sessionRes.body.token &&
    sessionRes.body.billing && sessionRes.body.billing.entitled === false && sessionRes.body.billing.plan.amount === '5.00' &&
    sessionRes.body.billing.billingSource === 'shopify-app-pricing' &&
    /^https:\/\/admin\.shopify\.com\/store\/embedded-test\/charges\/guixin-connector\/pricing_plans$/.test(sessionRes.body.billing.planSelectionUrl || ''),
    'POST /api/shopify/app/session 真实校验 ID token、换取令牌、建店并返回 App Pricing 套餐页链接', sessionRes.body && { status: sessionRes.status, code: sessionRes.body.code, billing: sessionRes.body.billing });
  ok(fakeCaptured.tokenBody && fakeCaptured.tokenBody.includes('grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Atoken-exchange') && sessionRes.body && sessionRes.body.token !== 'shpat_http_e2e' && !sessionRes.raw.includes('shpat_http_e2e'),
    '会话接口使用 token exchange 且不把 Shopify access token 返回给浏览器');
  const internalToken = sessionRes.body && sessionRes.body.token;
  const blocked = await httpReq('GET', '/api/listing/list', null, internalToken);
  ok(blocked.status === 402 && blocked.body && blocked.body.code === 'PAYMENT_REQUIRED', '未批准订阅时嵌入式会话业务接口返回 402 PAYMENT_REQUIRED', blocked.status);
  const subRes = await httpReq('POST', '/api/shopify/app/billing/subscribe', {}, internalToken);
  ok(subRes.status === 200 && subRes.body && subRes.body.ok &&
    subRes.body.planSelectionUrl === 'https://admin.shopify.com/store/embedded-test/charges/guixin-connector/pricing_plans' &&
    subRes.body.billingSource === 'shopify-app-pricing' && subRes.body.trialDays === 30 && subRes.body.plan.amount === '5.00',
    'POST /api/shopify/app/billing/subscribe 返回 Shopify 托管套餐选择页链接', subRes.body);
  ok(!fakeCaptured.billingCreateCalled, '整个订阅流程从未调用 appSubscriptionCreate');
  fakeActive = true;
  const statusRes = await httpReq('GET', '/api/shopify/app/billing/status', null, internalToken);
  ok(statusRes.status === 200 && statusRes.body && statusRes.body.entitled === true && statusRes.body.status === 'ACTIVE', 'Shopify 订阅批准后 status 接口核实 ACTIVE 并解锁权益', statusRes.body);
  const allowed = await httpReq('GET', '/api/listing/list', null, internalToken);
  ok(allowed.status === 200 && allowed.body && allowed.body.ok === true, '订阅生效后嵌入式会话可正常访问商家业务接口');
  const whBody = JSON.stringify({ app_subscription: { admin_graphql_api_id: 'gid://shopify/AppSubscription/123', status: 'cancelled', name: 'Guixin Monthly' } });
  const whHmac = crypto.createHmac('sha256', SECRET).update(whBody).digest('base64');
  const whRes = await httpReq('POST', '/api/shopify/webhook', whBody, null, {
    'X-Shopify-Topic': 'app_subscriptions/update', 'X-Shopify-Shop-Domain': SHOP,
    'X-Shopify-Event-Id': 'evt-billing-cancel-http', 'X-Shopify-Hmac-Sha256': whHmac
  });
  ok(whRes.status === 200 && whRes.body && whRes.body.ok === true, 'app_subscriptions/update Webhook 验签并处理成功', whRes.body);
  const reblocked = await httpReq('GET', '/api/listing/list', null, internalToken);
  ok(reblocked.status === 402, '订阅取消 Webhook 后业务接口立即重新被 402 拦截', reblocked.status);
  const unauthSession = await httpReq('POST', '/api/shopify/app/session', {}, 'forged-token');
  ok(unauthSession.status === 401 && unauthSession.body && unauthSession.body.ok === false, '伪造 ID token 请求会话接口被 401 拒绝');
  global.fetch = origFetch;
  await new Promise(r => apiMod.server.close(r));

  fs.rmSync(TMP, { recursive: true, force: true });
  console.log('\nResult: PASS ' + pass + ' / FAIL ' + fail);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); try { fs.rmSync(TMP, { recursive: true, force: true }); } catch (_) {} process.exit(1); });
