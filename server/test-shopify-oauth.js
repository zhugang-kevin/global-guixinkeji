'use strict';
require('./test-setup');
require('./test-isolate');
const assert = require('assert');
const oauth = require('./shopify-oauth');
const connect = require('./shopify-connect');
let pass = 0;
function ok(v, name, extra) { if (v) { pass++; console.log('  ✓ ' + name); } else { throw new Error('FAIL ' + name + (extra !== undefined ? ' :: ' + JSON.stringify(extra) : '')); } }
(async () => {
  console.log('\n== Shopify OAuth 一键连接 ==\n');
  const cfg = { clientId: 'client_abc', clientSecret: 'secret_xyz', scopes: 'read_products,write_products', redirectUri: 'https://global.guixinkeji.cn/api/shopify/oauth/callback', apiVersion: '2026-10', stateSecret: 'state_secret' };
  ok(oauth.isConfigured(cfg) === true, '配置完整时判定 ready');
  ok(oauth.publicStatus({ clientId: 'x' }).configured === false, '缺少 secret 时不冒充已配置');
  try { oauth.normalizeShop('https://Shop.myshopify.com/admin'); ok(true, 'shop 域名规范化'); } catch (e) { ok(false, 'shop 域名规范化'); }
  ok(oauth.normalizeShop('https://Shop.myshopify.com/admin') === 'shop.myshopify.com', '去掉协议/路径/大小写');
  let invalid = false; try { oauth.normalizeShop('evil.com'); } catch (e) { invalid = e.code === 'INVALID_SHOP_DOMAIN'; } ok(invalid, '拒绝非 myshopify 域名');

  const now = Date.parse('2026-12-17T00:00:00Z');
  const state = oauth.signState({ email: 'm@example.com', shop: 'shop.myshopify.com', storeName: '测试店', autoPublish: true }, cfg.stateSecret, now);
  const vs = oauth.verifyState(state, cfg.stateSecret, now + 1000);
  ok(vs.ok && vs.payload.email === 'm@example.com' && vs.payload.storeName === '测试店', 'state 签名与校验', vs);
  ok(oauth.verifyState(state, 'wrong', now).ok === false, 'state 篡改被拒绝');
  ok(oauth.verifyState(state, cfg.stateSecret, now + oauth.STATE_TTL_MS + 1000).code === 'STATE_EXPIRED', 'state 过期被拒绝');
  const pendingState = oauth.signState({ pending: true, shop: 'shop.myshopify.com' }, cfg.stateSecret, now);
  const vpending = oauth.verifyState(pendingState, cfg.stateSecret, now + 1000);
  ok(vpending.ok && vpending.payload.pending === true && vpending.payload.shop === 'shop.myshopify.com', '安装入口 pending state 无邮箱也有效', vpending);
  const noOwner = oauth.signState({ shop: 'shop.myshopify.com' }, cfg.stateSecret, now);
  ok(oauth.verifyState(noOwner, cfg.stateSecret, now + 1000).ok === false, '非 pending 且无邮箱的 state 仍被拒绝');
  const pend = connect.createPendingInstall({ shop: 'shop.myshopify.com', token: { accessToken: 'shpat_pending', refreshToken: 'shprt_pending' }, storeName: 'Review Store' });
  ok(pend.ok && pend.id && connect.getPendingInstall(pend.id).shop === 'shop.myshopify.com' && connect.getPendingInstall(pend.id).storeName === 'Review Store', '待绑定安装票据一次性保存在内存');
  const url = oauth.buildAuthorizeUrl('shop.myshopify.com', state, cfg);
  const u = new URL(url);
  ok(u.hostname === 'shop.myshopify.com' && u.pathname === '/admin/oauth/authorize' && u.searchParams.get('client_id') === cfg.clientId && u.searchParams.get('redirect_uri') === cfg.redirectUri && u.searchParams.get('state') === state && u.searchParams.get('scope') === cfg.scopes, 'authorize URL 参数正确', url);

  // callback HMAC: sorted key=value string excluding hmac
  const crypto = require('crypto');
  const params = { code: 'abc', shop: 'shop.myshopify.com', state: state, timestamp: '1' };
  const msg = Object.keys(params).sort().map(k => k + '=' + params[k]).join('&');
  params.hmac = crypto.createHmac('sha256', cfg.clientSecret).update(msg).digest('hex');
  const usp = new URLSearchParams(params);
  ok(oauth.verifyQueryHmac(usp, cfg.clientSecret) === true, 'Shopify 回调 HMAC 校验通过');
  ok(oauth.verifyQueryHmac(usp, 'bad') === false, '错误 secret 的 HMAC 被拒绝');

  let sentBody = null;
  const fetchToken = async (u2, opt) => {
    sentBody = { url: u2, body: String(opt.body) };
    return { ok: true, status: 200, text: async () => JSON.stringify({ access_token: 'shpat_1', refresh_token: 'shprt_1', expires_in: 3600, refresh_token_expires_in: 7776000, scope: 'read_products,write_products,read_publications,write_publications,read_orders,read_inventory,write_inventory' }) };
  };
  const ex = await oauth.exchangeCode('shop.myshopify.com', 'code_1', cfg, fetchToken);
  ok(sentBody && sentBody.url === 'https://shop.myshopify.com/admin/oauth/access_token' && sentBody.body.indexOf('expiring=1') >= 0 && sentBody.body.indexOf('client_secret=secret_xyz') >= 0 && sentBody.body.indexOf('code=code_1') >= 0, 'code 换 token 请求含 expiring=1', sentBody);
  ok(ex.accessToken === 'shpat_1' && ex.refreshToken === 'shprt_1' && ex.expiresIn === 3600, '返回 access/refresh token 与有效期', ex);

  const fetchNoScope = async () => ({ ok: true, status: 200, text: async () => JSON.stringify({ access_token: 'shpat_2', expires_in: 3600, scope: 'read_products' }) });
  let missing = null; try { await oauth.exchangeCode('shop.myshopify.com', 'code_2', cfg, fetchNoScope); } catch (e) { missing = e.code; }
  ok(missing === 'SHOPIFY_SCOPES_MISSING', '授权缺少必需 scope 时拒绝');

  // saveVault import + verify payload fields include refresh token and token metadata
  let calls = [];
  const fetchVault = async (u3, opt) => {
    const body = JSON.parse(opt.body);
    calls.push({ url: u3, body });
    if (/import$/.test(u3)) return { ok: true, status: 200, json: async () => ({ ok: true, imported: true }) };
    return { ok: true, status: 200, json: async () => ({ ok: true, collection: { status: 'verified' } }) };
  };
  const saved = await connect.saveVault('m@example.com', 'shop.myshopify.com', ex, cfg, { identityUrl: 'https://identity.test', ssoSecret: 'sso', fetchImpl: fetchVault });
  ok(saved.ok && calls.length === 2, '凭证先导入再官方验证');
  const impFields = calls[0].body.fields;
  ok(impFields.clientId === 'shop.myshopify.com' && impFields.accessToken === 'shpat_1' && impFields.refreshToken === 'shprt_1' && impFields.webhookSecret === cfg.clientSecret && impFields.appClientId === cfg.clientId && impFields.tokenExpiresIn === '3600' && calls[1].body.clientId === 'shop.myshopify.com', '凭证字段完整且按模板校验', { impFields });

  const metaData = {
    data: {
      publications: { nodes: [
        { id: 'gid://shopify/Publication/11', name: 'Online Store', catalog: { title: 'Online Store' } },
        { id: 'gid://shopify/Publication/12', name: 'POS', catalog: { title: 'Point of Sale' } }
      ] },
      locations: { nodes: [{ id: 'gid://shopify/Location/21', name: 'Shop', isActive: true }] }
    }
  };
  const fetchMeta = async () => ({ ok: true, status: 200, json: async () => metaData });
  const meta = await connect.fetchShopMeta('shop.myshopify.com', 'shpat_1', cfg.apiVersion, fetchMeta);
  ok(meta.ok && meta.publicationId === 'gid://shopify/Publication/11' && meta.locationId === 'gid://shopify/Location/21', '自动读取 Online Store 渠道和库存地点', meta);
  const multiMeta = await connect.fetchShopMeta('shop.myshopify.com', 'shpat_1', cfg.apiVersion, async () => ({ ok: true, status: 200, json: async () => ({
    data: { publications: metaData.data.publications, locations: { nodes: [
      { id: 'gid://shopify/Location/31', name: 'My Custom Location', isActive: true },
      { id: 'gid://shopify/Location/32', name: 'Shop location', isActive: true }
    ] } }
  }) }));
  ok(multiMeta.ok && multiMeta.locationId === 'gid://shopify/Location/32', '多活跃库存地点时优先选择 Shop location', multiMeta);

  // connectFromCode 自动注册业务 Webhook（默认 callback 指向平台 /api/shopify/webhook）
  let registered = [];
  let webhookUrlSeen = '';
  const fetchConnect = async (u4, opt) => {
    const url = String(u4);
    if (/\/admin\/oauth\/access_token$/.test(url)) {
      return { ok: true, status: 200, text: async () => JSON.stringify({ access_token: 'shpat_c', refresh_token: 'shprt_c', expires_in: 3600, refresh_token_expires_in: 7776000, scope: 'read_products,write_products,read_publications,write_publications,read_orders,read_inventory,write_inventory' }) };
    }
    if (/collections\/import$/.test(url)) return { ok: true, status: 200, json: async () => ({ ok: true }) };
    if (/collections\/verify$/.test(url)) return { ok: true, status: 200, json: async () => ({ ok: true, collection: { status: 'verified' } }) };
    const body = String((opt && opt.body) || '');
    if (body.indexOf('publications') >= 0) return { ok: true, status: 200, json: async () => metaData };
    if (body.indexOf('webhookSubscriptionCreate') >= 0) {
      const v = JSON.parse(body).variables;
      registered.push(v);
      webhookUrlSeen = v.webhookSubscription.uri;
      return { ok: true, status: 200, text: async () => JSON.stringify({ data: { webhookSubscriptionCreate: { webhookSubscription: { id: 'gid://shopify/WebhookSubscription/' + v.topic, topic: v.topic, uri: v.webhookSubscription.uri, format: 'JSON' } } } }) };
    }
    return { ok: false, status: 404, text: async () => '{}', json: async () => ({}) };
  };
  const connected = await connect.connectFromCode({
    email: 'm@example.com', shop: 'shop.myshopify.com', code: 'code_c', cfg,
    fetchImpl: fetchConnect, identityUrl: 'https://identity.test', ssoSecret: 'sso',
    webhookUrl: 'https://global.guixinkeji.cn/api/shopify/webhook'
  });
  const requiredTopics = ['orders/create', 'orders/updated', 'orders/cancelled', 'orders/paid', 'orders/edited', 'orders/fulfilled', 'orders/partially_fulfilled', 'refunds/create', 'products/create', 'products/update', 'products/delete', 'app/uninstalled', 'app_subscriptions/update'];
  ok(connected.ok && connected.webhooks && connected.webhooks.ok === true, 'connectFromCode 自动注册业务 Webhook', connected);
  ok(connected.webhooks.subscriptions.length === requiredTopics.length && requiredTopics.every(t => registered.some(x => String(x.topic).toLowerCase() === t.replace('/', '_'))), '订单/退款/发货/商品主题全部注册', registered.map(x => x.topic));
  ok(webhookUrlSeen === 'https://global.guixinkeji.cn/api/shopify/webhook', 'Webhook 回调使用平台公网地址', webhookUrlSeen);
  registered = [];
  const connectedNoAuto = await connect.connectFromCode({
    email: 'm@example.com', shop: 'shop.myshopify.com', code: 'code_c2', cfg,
    fetchImpl: fetchConnect, identityUrl: 'https://identity.test', ssoSecret: 'sso',
    webhookUrl: 'https://global.guixinkeji.cn/api/shopify/webhook', autoRegisterWebhooks: false
  });
  ok(connectedNoAuto.ok && connectedNoAuto.webhooks === null && registered.length === 0, '显式关闭时跳过自动 Webhook 注册', connectedNoAuto);
  const apiSource = require('fs').readFileSync(require('path').join(__dirname, 'platform-api.js'), 'utf8');
  const shopifyRoutes = ['/api/shopify/oauth/status', '/api/shopify/oauth/start', '/api/shopify/oauth/complete', '/api/shopify/compliance/requests', '/api/shopify/webhook', '/api/shopify/compliance'];
  ok(shopifyRoutes.every(r => apiSource.indexOf(r) >= 0), '平台 API 已登记 Shopify OAuth / Webhook / 合规路由', shopifyRoutes.filter(r => apiSource.indexOf(r) < 0));
  console.log('\n======== 结果：PASS ' + pass + ' / FAIL 0 ========');
  process.exit(0);
})().catch(e => { console.error(e.message || e); process.exit(1); });
