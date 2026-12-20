'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'guixin-shopify-embedded-'));
process.env.OPC_DATA_DIR = TMP;
process.env.SHOPIFY_APP_CLIENT_SECRET = 'shpss_embedded_test_secret';
process.env.SHOPIFY_PARTNER_ORG_ID = '101';
process.env.SHOPIFY_PARTNER_API_ACCESS_TOKEN = 'fixture-partner';
process.env.SHOPIFY_APP_GID = 'gid://shopify/App/456';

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
  ok(!idTokenMod.verifyIdToken(signJwt({ ...goodPayload, nbf: now + 1 }, SECRET), { clientSecret: SECRET, clientId: CLIENT_ID, now }).ok,
    '未到生效时间不提前允许使用');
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

  const permanent = await idTokenMod.exchangeIdToken({
    shop: SHOP, idToken: goodToken, cfg,
    fetchImpl: async () => ({ ok: true, status: 200, text: async () => JSON.stringify({ access_token: 'fixture', scope: cfg.scopes }) })
  });
  ok(!permanent.ok && permanent.code === 'SHOPIFY_TOKEN_EXCHANGE_FAILED', '不能把非过期令牌当作可刷新的离线授权');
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
  const identity = { shop: { id: 'gid://shopify/Shop/789', myshopifyDomain: SHOP },
    currentAppInstallation: { app: { id: process.env.SHOPIFY_APP_GID },
      activeSubscriptions: [
        { id: 'gid://shopify/AppSubscription/987', createdAt: '2020-01-01T00:00:00.000Z' },
        { id: 'gid://shopify/AppSubscription/123', createdAt: new Date(Date.now() - 86400000).toISOString() }
      ] } };
  const cycle = { startTime: new Date(Date.now() - 60000).toISOString(), endTime: new Date(Date.now() + 86400000).toISOString() };
  const subscription = {
    shop: identity.shop, app: identity.currentAppInstallation.app, billingPeriod: 'EVERY_30_DAYS',
    legacySubscriptionId: 'gid://shopify/AppSubscription/123',
    currentBillingCycle: cycle, trialEndsAt: null, cancelAtEndOfCycle: false, pendingUpdate: null,
    items: [{ handle: 'guixin-monthly', price: { __typename: 'FlatRatePrice', currency: 'USD', amount: '5.00' } }]
  };
  const activeClient = { request: async (_path, options) => {
    const { query } = JSON.parse(options.body);
    if (!query.includes('BillingIdentity') && query.includes('activeSubscriptions')) return { status: 200, json: { data: {
      currentAppInstallation: { activeSubscriptions: [{ id: 'gid://shopify/AppSubscription/123', status: 'ACTIVE' }] } } } };
    return { status: 200, json: { data: identity } };
  } };
  let captured, answer = { data: { activeSubscription: subscription } };
  const partner = async (url, init) => {
    captured = { url, init, ...JSON.parse(init.body) };
    return { ok: true, status: 200, json: async () => answer };
  };
  const verify = () => billing.verifyActiveSubscription(OWNER, SHOP, { client: activeClient, partnerFetch: partner });
  billing.updateLocal(OWNER, SHOP, { status: 'ACTIVE', lastVerifiedAt: new Date().toISOString() });
  ok(!billing.isEntitled(OWNER, SHOP), '历史 Admin API ACTIVE 不作为 Shopify App Pricing 权益');
  delete process.env.SHOPIFY_PARTNER_API_ACCESS_TOKEN;
  const unavailable = await verify();
  ok(!unavailable.ok && !captured && !billing.isEntitled(OWNER, SHOP), 'Partner 未配置时明确拒绝，不能回退 Admin API');
  process.env.SHOPIFY_PARTNER_API_ACCESS_TOKEN = 'fixture-partner';
  const verified = await verify();
  ok(verified.ok && verified.entitled && billing.isEntitled(OWNER, SHOP) && !billing.isEntitled('other', SHOP), 'Partner API activeSubscription 核实店铺本人权益');
  ok(captured && captured.url === 'https://partners.shopify.com/101/api/2026-10/graphql.json' &&
    captured.init.method === 'POST' && captured.init.headers['X-Shopify-Access-Token'] === 'fixture-partner' &&
    captured.variables.appId === identity.currentAppInstallation.app.id && captured.variables.shopId === identity.shop.id &&
    /activeSubscription\(/.test(captured.query) && captured.query.includes('pendingUpdate') && captured.query.includes('cancelAtEndOfCycle'),
    'Partner GraphQL 精确端点、请求头、商店/应用 GID 与变更字段');
  const wh = billing.handleWebhook(OWNER, SHOP, 'app_subscriptions/update', { app_subscription: { admin_graphql_api_id: 'gid://shopify/AppSubscription/123', status: 'cancelled' } });
  ok(wh.ok && wh.refreshRequired && !billing.statusView(OWNER, SHOP).verified, '乱序取消通知只触发重新核实');
  answer.data.activeSubscription = { ...subscription, cancelAtEndOfCycle: true, pendingUpdate: { items: [{ handle: 'next-plan' }] } };
  const cancelling = await verify();
  ok(cancelling.entitled && cancelling.billing.cancelAtEndOfCycle && cancelling.billing.pendingChange && cancelling.billing.currentPeriodEnd === cycle.endTime, '周期末取消或切换保留本期权益');
  answer.data.activeSubscription = { ...subscription, currentBillingCycle: null, trialEndsAt: cycle.endTime };
  const trial = await verify();
  ok(trial.entitled && trial.status === 'TRIAL' && trial.billing.trialEndsAt === cycle.endTime &&
    trial.billing.trialStartedAt === identity.currentAppInstallation.activeSubscriptions[1].createdAt,
    '试用起始只关联 Partner 对应的 Admin 订阅，不使用列表第一项');
  answer.data.activeSubscription.legacySubscriptionId = 'gid://shopify/AppSubscription/222';
  const different = await verify();
  ok(different.entitled && !different.billing.trialStartedAt && !different.billing.subscriptionCreatedAt,
    '其他订阅和本机时钟不能充当新试用起始日期');
  answer.data.activeSubscription.legacySubscriptionId = null;
  const unknownStart = await verify();
  ok(unknownStart.entitled && !unknownStart.billing.trialStartedAt && unknownStart.billing.trialEndsAt === cycle.endTime,
    '没有对应 Admin 订阅时保留权威试用结束时间和权益，不补造开始日期');
  for (const [name, invalid] of Object.entries({
    shop: { shop: { ...identity.shop, id: 'gid://shopify/Shop/111' } }, app: { app: { id: 'gid://shopify/App/333' } },
    plan: { items: [{ handle: 'other' }] }, interval: { billingPeriod: 'ANNUAL' },
    expired: { currentBillingCycle: { ...cycle, endTime: cycle.startTime } }
  })) {
    answer.data.activeSubscription = { ...subscription, ...invalid };
    const bad = await verify();
    ok(!bad.ok && !billing.isEntitled(OWNER, SHOP), '不能将异常订阅视为已生效：' + name);
  }
  answer = { data: { activeSubscription: null } };
  const none = await verify();
  ok(none.ok && !none.entitled && none.billing.verified, '只有明确的 null 才能判断无订阅');
  answer = { errors: [{ message: 'private-error-fixture' }], data: { activeSubscription: null } };
  const failed = await verify();
  ok(!failed.ok && !JSON.stringify(failed).includes('private-error-fixture') && !billing.statusView(OWNER, SHOP).verified, 'GraphQL 部分错误不等于未购买，且不泄露上游错误');
  ok(billing.billingTest({ test: false }) === false && billing.billingTest({ test: true }) === true, '测试计费标志可显式控制，生产默认可关闭 test');

  let portalCalls = 0;
  const detached = await vault.resolve('shopify+detached@shops.guixinkeji.cn', 'detached.myshopify.com', {
    ssoSecret: 'fixture', fetchImpl: async () => { portalCalls++; throw Error('portal'); }
  }).catch(() => null);
  ok(!detached && !portalCalls, 'Shopify 应用独立身份没有本地授权也不向主站请求凭证');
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

  ok(!auth.authenticateToken(issued.token), '卸载同步吊销该店已签发会话');
  // App Bridge page + config
  const pageMod = require('./shopify-embedded-page');
  const indexHtml = fs.readFileSync(path.join(repo, 'app', 'index.html'), 'utf8');
  const html = pageMod.render(indexHtml, { apiKey: CLIENT_ID, version: 'test' });
  const firstScript = html.indexOf('<script');
  ok(firstScript >= 0 && html.slice(firstScript, firstScript + 160).includes('cdn.shopify.com/shopifycloud/app-bridge.js'), '嵌入式页面首个 script 标签加载 Shopify 官方 App Bridge');
  ok(/<meta name="shopify-api-key" content="client-embedded-test">/.test(html) && html.includes('<base href="/">') &&
    html.includes('<meta name="referrer" content="no-referrer">'), '嵌入式页面配置 API key、no-referrer 与 base 路径');
  ok(html.includes('/js/embedded.js') && html.includes('/css/embedded.css') && !html.includes('js/app.js') &&
    !html.includes('id="auth"') && html.includes('lang="en"'), 'Shopify 加载独立英文工作台，不再混用 GLOBAL 登录或计费');
  const csp = pageMod.csp(SHOP);
  ok(csp.includes('frame-ancestors https://' + SHOP + ' https://admin.shopify.com') &&
    csp.includes("script-src 'self' https://cdn.shopify.com") && !csp.split('frame-ancestors ')[1].includes('*'),
    '只允许当前店及 Shopify Admin 嵌入');
  ok(pageMod.csp('invalid').endsWith('frame-ancestors https://admin.shopify.com'), '缺失或无效店铺仅允许 Admin 嵌入');
  const toml = fs.readFileSync(path.join(repo, 'shopify-connector', 'shopify.app.toml'), 'utf8');
  ok(/embedded\s*=\s*true/.test(toml) && /application_url\s*=\s*"https:\/\/global\.guixinkeji\.cn\/shopify\/app"/.test(toml), 'shopify.app.toml 开启 embedded 并指向 App Home 地址');
  ok(!/(?:themes|online_store_navigation|write_publications|write_inventory|read_files|write_files)/.test(toml) &&
    /write_products/.test(toml) && /write_content/.test(toml), '公开 App 不申请主题、导航、发布、库存和独立文件写入权限');
  ok(['customers/data_request', 'customers/redact', 'shop/redact'].every(t => toml.includes('"' + t + '"')) &&
    toml.includes('https://global.guixinkeji.cn/api/shopify/compliance'), '三项强制隐私回调指向独立服务');
  const terms = require('./legal-pages').terms();
  const support = require('./legal-pages').support();
  ok(/\$5\.00/.test(terms) && /30-day free trial/i.test(terms) && /Shopify App Pricing/.test(terms), '服务条款写明 $5 USD/30 天试用与 Shopify App Pricing');
  ok([terms, support].every(page => /180 days/i.test(page) && /reinstall/i.test(page) &&
    !/ends 30 days later|refunds are handled only/i.test(page)), '试用折算、重装与退款说明不作不实承诺');
  ok(/trial start/i.test(terms) && /trial end/i.test(terms) && /unsubscribe|cancel/i.test(terms) && /excludes applicable taxes/i.test(terms),
    '服务条款明确试用起止日期、取消订阅和税费外价格');
  ok(/\$5\.00/.test(support) && /30-day free trial/i.test(support) && /hosted plan selection/i.test(support) &&
    /unsubscribe|cancel/i.test(support) && /Review this app/i.test(support) && /uninstall/i.test(support),
    '支持页说明 30 天试用、$5/月账单、取消、评价与卸载');
  const embeddedUi = fs.readFileSync(path.join(repo, 'app', 'js', 'embedded.js'), 'utf8');
  ok(embeddedUi.includes('planSelectionUrl') && embeddedUi.includes("global.open(url, '_top')") && !embeddedUi.includes('/api/shopify/app/billing/subscribe'),
    '嵌入前端通过 App Bridge 顶层跳转 Shopify 托管套餐页，不再请求代码内创建订阅');
  ok(embeddedUi.includes("referrerPolicy: 'no-referrer'"), '嵌入会话请求不发送 Referer，避免 id_token 进入访问日志');
  ok(embeddedUi.includes('shopify.reviews') && embeddedUi.includes("btn('reviewApp'") &&
    embeddedUi.includes("btn('cancelPlan'") && embeddedUi.includes('shopify/app/likes') &&
    embeddedUi.includes('trialStartedAt') && embeddedUi.includes('subscriptionPolicy'),
    '嵌入界面提供订阅/取消、试用起止日期、喜欢收藏、原生评价与 Shopify 卸载管理入口');
  ok(!/localStorage|sessionStorage|document\.cookie|data-act="logout"/.test(embeddedUi) &&
    embeddedUi.includes('Guixin Connector') && embeddedUi.includes("credentials: 'omit'"),
    '独立嵌入模式无需第三方存储和 GLOBAL 登录');
  const home = require('./test-shopify-home-journey');
  // End-to-end HTTP: App Home session -> billing subscribe/paywall -> active -> cancel webhook
  process.env.SHOPIFY_APP_CLIENT_ID = CLIENT_ID;
  process.env.SHOPIFY_APP_CLIENT_SECRET = SECRET;
  process.env.SHOPIFY_APP_SCOPES = 'read_products,write_products';
  let fakeActive = false;
  const fakeCaptured = {};
  const origFetch = global.fetch;
  const jsonRes = (obj) => ({ ok: true, status: 200, json: async () => obj, text: async () => JSON.stringify(obj) });
  global.fetch = async (url, init) => {
    const u = String(url || '');
    if (u === 'https://shopify-staged-uploads.storage.googleapis.com/') {
      fakeCaptured.uploaded = !init.headers && init.body?.get('key') === 'fixture' && init.body.get('file')?.type === 'image/png';
      return { ok: true, status: 201 };
    }
    if (u.indexOf('https://' + SHOP + '/admin/oauth/access_token') === 0) {
      fakeCaptured.exchanges = (fakeCaptured.exchanges || 0) + 1;
      fakeCaptured.tokenBody = String(init && init.body || '');
      return { ok: true, status: 200, text: async () => JSON.stringify({ access_token: 'shpat_http_e2e', refresh_token: 'shprt_http_e2e', expires_in: 3600, refresh_token_expires_in: 7776000, scope: 'read_products,write_products' }) };
    }
    if (u === 'https://partners.shopify.com/101/api/2026-10/graphql.json') {
      fakeCaptured.queries = (fakeCaptured.queries || 0) + 1;
      return jsonRes(fakeActive === 'error' ? { errors: [{ message: 'upstream' }] } :
        { data: { activeSubscription: fakeActive ? { ...subscription, cancelAtEndOfCycle: fakeActive === 'scheduled' } : null } });
    }
    if (u.indexOf('https://' + SHOP + '/admin/api/') === 0) {
      const body = JSON.parse(String(init && init.body || '{}'));
      const q = String(body.query || '');
      const fixture = home.shopify(q, body.variables, fakeCaptured);
      if (fixture) return jsonRes(fixture);
      if (q.includes('publications') && q.includes('locations')) {
        return jsonRes({ data: { publications: { nodes: [{ id: 'gid://shopify/Publication/1', name: 'Online Store', catalog: { title: 'Online Store' } }] }, locations: { nodes: [{ id: 'gid://shopify/Location/1', name: 'Warehouse', isActive: true }] } } });
      }
      if (q.includes('webhookSubscriptionCreate')) {
        fakeCaptured.hooks = (fakeCaptured.hooks || 0) + 1;
        const v = body.variables || {};
        return jsonRes({ data: { webhookSubscriptionCreate: { userErrors: [], webhookSubscription: { id: 'gid://shopify/WebhookSubscription/1', topic: v.topic, uri: v.webhookSubscription && v.webhookSubscription.uri, format: 'JSON' } } } });
      }
      if (q.includes('AppSubscriptionCreate')) {
        fakeCaptured.billingCreateCalled = true;
        return jsonRes({ errors: [{ message: 'appSubscriptionCreate must not be called with Shopify App Pricing' }] });
      }
      if (q.includes('myshopifyDomain') && q.includes('currentAppInstallation')) return jsonRes({ data: identity });
    }
    throw Error('Unexpected upstream for isolated test');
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
      if (token && p !== '/api/shopify/app/session') {
        headers.Authorization = 'Bearer ' + goodToken;
        headers['X-Guixin-Session'] = token;
      } else if (token) headers.Authorization = 'Bearer ' + token;
      if (extraHeaders) Object.assign(headers, extraHeaders);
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
  const legacy = await httpReq('GET', '/?shop=' + SHOP);
  ok(legacy.status === 302 && legacy.headers.location === 'https://admin.shopify.com/' &&
    legacy.headers['referrer-policy'] === 'no-referrer', '旧首页仅转交 Shopify 后台，不凭输入域名自动发起安装');
  const badInstall = await httpReq('GET', '/?shop=' + SHOP + '&hmac=invalid');
  ok(badInstall.status === 400, '旧入口保留安装签名错误处理');
  const globalView = fs.readFileSync(path.join(repo, 'app/js/views.js'), 'utf8');
  ok(!globalView.includes('sc_shop') && !globalView.includes('/api/shopify/oauth/start') &&
    globalView.includes('https://admin.shopify.com/'), '独立站不再要求填写域名或选择安装后自动发布');
  const pageRes = await httpReq('GET', '/shopify/app?shop=' + SHOP);
  ok(pageRes.status === 200 && /cdn\.shopify\.com\/shopifycloud\/app-bridge\.js/.test(pageRes.raw) &&
    pageRes.headers['content-security-policy'].endsWith('frame-ancestors https://' + SHOP + ' https://admin.shopify.com') && pageRes.headers['referrer-policy'] === 'no-referrer',
    'GET /shopify/app 返回嵌入式页面、App Bridge 与 Shopify frame-ancestors CSP', pageRes.status);
  for (const path of ['/health', '/shopify/app', '/shopify/app/?shop=' + SHOP]) {
    const get = await httpReq('GET', path);
    const head = await httpReq('HEAD', path);
    ok(head.status === 200 && !head.raw && get.status === head.status &&
      ['content-security-policy', 'content-type', 'cache-control', 'referrer-policy'].every(k => get.headers[k] === head.headers[k]),
      '公开 HEAD 与 GET 的状态和关键头一致且无内容：' + path);
  }
  const sessionRes = await httpReq('POST', '/api/shopify/app/session', {}, goodToken);
  ok(sessionRes.status === 200 && sessionRes.body && sessionRes.body.ok && sessionRes.body.token &&
    sessionRes.body.billing && sessionRes.body.billing.entitled === false && sessionRes.body.billing.plan.amount === '5.00' &&
    sessionRes.body.billing.billingSource === 'shopify-app-pricing' &&
    /^https:\/\/admin\.shopify\.com\/store\/embedded-test\/charges\/guixin-connector\/pricing_plans$/.test(sessionRes.body.billing.planSelectionUrl || ''),
    'POST /api/shopify/app/session 真实校验 ID token、换取令牌、建店并返回 App Pricing 套餐页链接', sessionRes.body && { status: sessionRes.status, code: sessionRes.body.code, billing: sessionRes.body.billing });
  ok(fakeCaptured.tokenBody && fakeCaptured.tokenBody.includes('grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Atoken-exchange') && sessionRes.body && sessionRes.body.token !== 'shpat_http_e2e' && !sessionRes.raw.includes('shpat_http_e2e'),
    '会话接口使用 token exchange 且不把 Shopify access token 返回给浏览器');
  const internalToken = sessionRes.body && sessionRes.body.token;
  const onlyInternal = await httpReq('GET', '/api/listing/list', null, null, { Authorization: 'Bearer ' + internalToken });
  ok(onlyInternal.status === 401 && onlyInternal.body?.code === 'SHOPIFY_APP_SESSION_REQUIRED', '每次嵌入请求必须有当前 App Bridge 凭据，内部会话不能独立使用');
  const blocked = await httpReq('GET', '/api/listing/list', null, internalToken);
  ok(blocked.status === 402 && blocked.body && blocked.body.code === 'PAYMENT_REQUIRED', '未批准订阅时嵌入式会话业务接口返回 402 PAYMENT_REQUIRED', blocked.status);
  const earlyRoute = await httpReq('POST', '/api/listing/build', { items: [] }, internalToken);
  ok(earlyRoute.status === 402, '早于通用路由的内容工具也按已核实套餐解锁');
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
  const likes0 = await httpReq('GET', '/api/shopify/app/likes', null, internalToken);
  const like1 = await httpReq('POST', '/api/shopify/app/likes', { productId: '123', liked: true }, internalToken);
  const likes1 = await httpReq('GET', '/api/shopify/app/likes', null, internalToken);
  const likeBad = await httpReq('POST', '/api/shopify/app/likes', { productId: 'bad-id', liked: true }, internalToken);
  const unlike = await httpReq('POST', '/api/shopify/app/likes', { productId: '123', liked: false }, internalToken);
  const like2 = await httpReq('POST', '/api/shopify/app/likes', { productId: '456', liked: true }, internalToken);
  ok(likes0.status === 200 && likes0.body.ids.length === 0 && like1.status === 200 && like1.body.liked &&
    like1.body.ids.includes('123') && likes1.body.ids.includes('123') && likeBad.status === 400 &&
    likeBad.body.code === 'INVALID_PRODUCT_ID' && unlike.body.liked === false && unlike.body.ids.length === 0 &&
    like2.body.liked && like2.body.ids.includes('456'),
    '喜欢收藏接口按店铺校验并持久化商品 ID，非法编号被拒绝');
  fakeActive = 'scheduled';
  const whBody = JSON.stringify({ app_subscription: { admin_graphql_api_id: 'gid://shopify/AppSubscription/123', status: 'cancelled', name: 'Guixin Monthly' } });
  const whHmac = crypto.createHmac('sha256', SECRET).update(whBody).digest('base64');
  const whRes = await httpReq('POST', '/api/shopify/webhook', whBody, null, {
    'X-Shopify-Topic': 'app_subscriptions/update', 'X-Shopify-Shop-Domain': SHOP,
    'X-Shopify-Event-Id': 'evt-billing-cancel-http', 'X-Shopify-Hmac-Sha256': whHmac
  });
  ok(whRes.status === 200 && whRes.body && whRes.body.ok === true, 'app_subscriptions/update Webhook 验签并处理成功', whRes.body);
  const retained = await httpReq('GET', '/api/listing/list', null, internalToken);
  ok(retained.status === 200 && fakeCaptured.queries === 3, '取消通知后业务接口自动复查 Partner 并保留本期权益');
  fakeActive = 'error';
  const outage = await httpReq('GET', '/api/shopify/app/billing/status', null, internalToken);
  const retry = await httpReq('GET', '/api/listing/list', null, internalToken);
  const unavailablePlan = await httpReq('POST', '/api/shopify/app/billing/subscribe', {}, internalToken);
  ok(unavailablePlan.status === 503 && !unavailablePlan.body.planSelectionUrl, '核实失败时原有选购接口也不提供购买链接');
  ok(outage.status === 502 && !outage.body.ok && outage.body.verified === false && retry.status === 503 &&
    retry.body.code === 'BILLING_VERIFY_FAILED' && !retry.body.billing.planSelectionUrl, '暂不能核实时提示重试而非要求重复购买');
  fakeActive = false;
  const reblocked = await httpReq('GET', '/api/listing/list', null, internalToken);
  ok(reblocked.status === 402, 'Partner 确认无订阅后业务接口才返回 402', reblocked.status);
  const unauthSession = await httpReq('POST', '/api/shopify/app/session', {}, 'forged-token');
  ok(unauthSession.status === 401 && unauthSession.body && unauthSession.body.ok === false, '伪造 ID token 请求会话接口被 401 拒绝');
  await home.run({ httpReq, goodToken, SHOP, ok, fakeCaptured, setPlan: value => { fakeActive = value; } });
  const storeLib = require('./store');
  const embeddedOwner = svc.ownerForShop(SHOP).owner;
  const syncBridge = require('./shopify-sync');
  const sample = { id: 9, handle: 'linen-bag', title: 'Linen bag', variants: [{ sku: 'B', inventory_quantity: 5 }] };
  syncBridge.applyProduct(embeddedOwner, SHOP, { ...sample, variant_gids: [{}, {}] });
  const stock = await httpReq('GET', '/api/stores/overview', null, internalToken);
  ok(stock.body.products?.[0].inventoryIncomplete && stock.body.products[0].shopifyVariants.length === 0,
    '完整规格待对账时嵌入端不下发部分库存');
  syncBridge.applyProductDelete(embeddedOwner, SHOP, { id: 9 });
  const afterDelete = await httpReq('GET', '/api/stores/overview', null, internalToken);
  ok(afterDelete.body.total?.products === 0 && afterDelete.body.products?.length === 0,
    '已删除商品不计入嵌入工作台，不再显示失效的后台商品链接');
  const beforeReinstall = fakeCaptured.exchanges;
  const beforeHooks = fakeCaptured.hooks;
  const uninstallBody = JSON.stringify({ myshopify_domain: SHOP });
  const removed = await httpReq('POST', '/api/shopify/webhook', uninstallBody, null, {
    'X-Shopify-Topic': 'app/uninstalled', 'X-Shopify-Shop-Domain': SHOP,
    'X-Shopify-Event-Id': 'evt-uninstall-http', 'X-Shopify-Hmac-Sha256': crypto.createHmac('sha256', SECRET).update(uninstallBody).digest('base64')
  });
  const stale = await httpReq('GET', '/api/stores/overview', null, internalToken);
  ok(removed.status === 200 && stale.status === 401 && !embeddedStore.has(SHOP) && !billing.isEntitled(OWNER, SHOP),
    '真实 HTTP 卸载通知后，历史会话、店铺授权与套餐均已解除');
  fakeActive = false;
  const reinstall = await httpReq('POST', '/api/shopify/app/session', {}, goodToken);
  ok(reinstall.status === 200 && reinstall.body.billing.verified && !reinstall.body.billing.entitled &&
    fakeCaptured.exchanges === beforeReinstall + 1 && beforeHooks === 13 && fakeCaptured.hooks === beforeHooks + 13,
    '重装先换取授权，重建 13 个业务通知，不能沿用旧套餐');
  ok(!reinstall.body.user && !reinstall.body.owner && !reinstall.raw.includes('flagship'), '嵌入工作台接口不下发 GLOBAL 内部身份与旗舰套餐标记');
  fakeActive = 'scheduled';
  const scheduled = await httpReq('GET', '/api/shopify/app/billing/status', null, reinstall.body.token);
  ok(scheduled.status === 200 && scheduled.body.cancelAtEndOfCycle && scheduled.body.entitled &&
    !fakeCaptured.billingCreateCalled, '重装后保留已安排取消的本期权益，不自动续费或创建新扣款');
  fakeActive = true;
  const likesAfter = await httpReq('GET', '/api/shopify/app/likes', null, reinstall.body.token);
  ok(likesAfter.status === 200 && likesAfter.body && likesAfter.body.ids && likesAfter.body.ids.length === 0, '卸载后喜欢收藏数据被清理', { status: likesAfter.status, body: likesAfter.body });
  fakeActive = false;
  const savedStores = storeLib.load('stores.json', []);
  storeLib.save('stores.json', savedStores.map(st => ({ ...st, owner: 'other-merchant' })));
  const conflict = await httpReq('POST', '/api/shopify/app/session', {}, goodToken);
  ok(conflict.status === 409 && conflict.body.code === 'SHOPIFY_SHOP_ALREADY_BOUND' && !conflict.body.token, '已有商家绑定冲突不能另发工作台会话');
  global.fetch = origFetch;
  await new Promise(r => apiMod.server.close(r));

  fs.rmSync(TMP, { recursive: true, force: true });
  console.log('\nResult: PASS ' + pass + ' / FAIL ' + fail);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); try { fs.rmSync(TMP, { recursive: true, force: true }); } catch (_) {} process.exit(1); });
