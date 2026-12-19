'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'guixin-shopify-hardening-'));
process.env.OPC_DATA_DIR = TMP;

let pass = 0, fail = 0;
function ok(cond, name, extra) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; console.log('  ✗ ' + name + (extra === undefined ? '' : ' :: ' + JSON.stringify(extra).slice(0, 260))); }
}

(async () => {
  console.log('\n== Shopify App Hardening ==\n');
  const repo = path.resolve(__dirname, '..');
  const toml = fs.readFileSync(path.join(repo, 'shopify-connector', 'shopify.app.toml'), 'utf8');
  const oauth = require('./shopify-oauth');
  const scopes = 'write_products,read_publications,read_orders,read_locations,write_content';
  ok(oauth.DEFAULT_SCOPES === scopes && toml.includes('scopes = "' + scopes + '"'),
    '公开应用 TOML 和 OAuth 默认仅保留工作台所需权限');
  // The CLI's generated bundle is not a source file. Validate it separately
  // with verify-shopify-release, which must fail if the bundle is missing.
  const release = require('../tools/verify-shopify-release');
  const env = { SHOPIFY_PARTNER_ORG_ID: '1', SHOPIFY_PARTNER_API_ACCESS_TOKEN: 'fixture' };
  const url = 'https://global.guixinkeji.cn/api/shopify/compliance';
  const bundle = { modules: [
    { type: 'app_access', config: { scopes, redirect_url_allowlist: [oauth.DEFAULT_REDIRECT] } },
    { type: 'app_home', config: { embedded: true, app_url: 'https://global.guixinkeji.cn/shopify/app' } },
    { type: 'webhooks', config: { api_version: '2026-10' } },
    { type: 'privacy_compliance_webhooks', config: { api_version: '2026-10', customers_redact_url: url,
      customers_data_request_url: url, shop_redact_url: url } }
  ] };
  ok(release.check(toml, bundle, env).ok && !release.check(toml, null, env).ok &&
    !release.check(toml, bundle, {}).ok, '发布要求 CLI 真实构建清单、Partner 当前订阅配置');
  bundle.modules[0].config.scopes += ',write_themes';
  ok(!release.check(toml, bundle, env).ok, '部署清单与最小权限不一致必须阻止发布');
  const cfg = { clientId: 'client_x', clientSecret: 'secret_x', scopes: 'read_products,write_products,write_online_store_navigation', redirectUri: 'https://global.guixinkeji.cn/api/shopify/oauth/callback', apiVersion: '2026-10', stateSecret: 'state_x' };
  let scopeCode = '';
  try {
    await oauth.exchangeCode('shop.myshopify.com', 'code_x', cfg, async () => ({
      ok: true, status: 200, text: async () => JSON.stringify({ access_token: 'tok', scope: 'read_products,write_products' })
    }));
  } catch (e) { scopeCode = e.code; }
  ok(scopeCode === 'SHOPIFY_SCOPES_MISSING', '授权缺少配置要求的导航权限时拒绝标记已连接', scopeCode);

  const tokenMod = require('./shopify-token');
  let refreshReq = null;
  const refreshed = await tokenMod.refreshAccessToken({
    shop: 'shop.myshopify.com', refreshToken: 'shprt_old', cfg,
    fetchImpl: async (url, opt) => {
      refreshReq = { url, body: String(opt.body) };
      return { ok: true, status: 200, text: async () => JSON.stringify({ access_token: 'shpat_new', refresh_token: 'shprt_new', expires_in: 3600, refresh_token_expires_in: 7776000 }) };
    }
  });
  ok(refreshed.ok && refreshed.accessToken === 'shpat_new' && refreshed.refreshToken === 'shprt_new', 'refresh_token grant 换取新访问令牌与新刷新令牌');
  ok(refreshReq && refreshReq.url === 'https://shop.myshopify.com/admin/oauth/access_token' &&
    refreshReq.body.includes('grant_type=refresh_token') && refreshReq.body.includes('refresh_token=shprt_old') &&
    !JSON.stringify(refreshed).includes('secret_x'), '刷新请求参数正确且结果不泄露 Client Secret');
  const noRefresh = await tokenMod.refreshAccessToken({ shop: 'shop.myshopify.com', refreshToken: '', cfg, fetchImpl: async () => { throw Error('must not call'); } });
  ok(noRefresh.ok === false && noRefresh.code === 'REFRESH_TOKEN_MISSING', '缺少刷新令牌时明确失败，不发网络请求');

  // 401 -> 单次刷新 -> 重试成功
  let apiHits = 0, sawOld = 0, sawNew = 0;
  const srv = http.createServer((req, res) => {
    apiHits++;
    const tok = String(req.headers['x-shopify-access-token'] || '');
    if (tok === 'old_token') { sawOld++; res.writeHead(401, { 'Content-Type': 'application/json' }); res.end('{"errors":"Unauthorized"}'); return; }
    if (tok === 'new_token') { sawNew++; res.writeHead(200, { 'Content-Type': 'application/json' }); res.end('{"ok":true}'); return; }
    res.writeHead(403); res.end('{}');
  });
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  const baseUrl = 'http://127.0.0.1:' + srv.address().port;
  const clientLib = require('./shopify-client');
  let refreshCalls = 0;
  const client = clientLib.createClient({
    shopDomain: 'shop.myshopify.com', accessToken: 'old_token', baseUrl, maxRetries: 1, sleep: async () => {},
    onRefresh: async () => { refreshCalls++; return { ok: true, accessToken: 'new_token' }; }
  });
  const retried = await client.request('/graphql.json', { method: 'POST', body: '{}' });
  ok(retried.status === 200 && refreshCalls === 1 && sawOld === 1 && sawNew === 1 && apiHits === 2, '401 后自动刷新一次并重试成功', { apiHits, refreshCalls });
  let failRefreshCode = '';
  const badClient = clientLib.createClient({
    shopDomain: 'shop.myshopify.com', accessToken: 'old_token', baseUrl, maxRetries: 1, sleep: async () => {},
    onRefresh: async () => ({ ok: false, code: 'SHOPIFY_REFRESH_FAILED' })
  });
  try { await badClient.request('/graphql.json', { method: 'POST', body: '{}' }); } catch (e) { failRefreshCode = e.code; }
  ok(failRefreshCode === 'SHOPIFY_AUTH_REFRESH_FAILED', '刷新失败时明确报错，不静默重试');
  await new Promise(r => srv.close(r));

  // 卸载 Webhook 与商品删除主题
  const core = require('./shopify-core');
  const wh = require('./shopify-webhook');
  ok(wh.TOPIC_ENUM['app/uninstalled'] === 'APP_UNINSTALLED' && wh.DEFAULT_TOPICS.includes('app/uninstalled') &&
    wh.DEFAULT_TOPICS.includes('products/delete'), '默认订阅包含 app/uninstalled 与 products/delete');
  ok(core.normalizeWebhook('app/uninstalled', { myshopify_domain: 'u.myshopify.com' }).kind === 'uninstall' &&
    core.normalizeWebhook('products/delete', { id: 9 }).kind === 'product_delete', '卸载与商品删除事件归一化正确');
  const svc = require('./shopify-service');
  const owner = 'merchant@example.com', shop = 'uninstall-test.myshopify.com';
  svc.recordAuthorization(owner, shop, { ok: true });
  ok(svc.ownerForShop(shop).ok === true, '授权后的店铺可解析归属');
  const un = svc.ingestWebhook(owner, { shopDomain: shop, topic: 'app/uninstalled', eventId: 'evt-uninstall-1', payload: { myshopify_domain: shop } });
  ok(un.ok && un.action === 'uninstalled', '卸载事件落盘并标记 uninstalled', un);
  const conn = svc.load().connections.find(c => c.owner === owner && c.shopDomain === shop);
  ok(conn && conn.status === 'uninstalled' && conn.webhooksReady === false && conn.uninstalledAt, '连接记录标记卸载时间并关闭 Webhook 就绪状态', conn);
  ok(svc.ownerForShop(shop).ok === false, '卸载后的 Webhook 不再解析回该店铺，不继续处理客户数据');

  // 报关提交前必须完整
  const customs = require('./customs-core');
  const draft = customs.addBatch({ items: [{ nameCn: '测试品', nameEn: 'Test Item', qty: 1, weightKg: 0.1, amountUsd: 1 }] }, 'hardening@example.com');
  const sub = customs.setState(draft.batch.id, 'submitted', 'hardening@example.com');
  ok(sub.ok === false && sub.code === 'INCOMPLETE' && Array.isArray(sub.missing) && sub.missing.length > 0, '报关资料不完整时拒绝标记已申报并列出缺项', sub);
  ok(customs.get(draft.batch.id, 'hardening@example.com').status === 'draft', '被拒绝后批次仍保持草稿');

  // 多币种对账不混加
  const settlement = require('./settlement-core');
  const so = 'currency@example.com';
  settlement.addSettlement({ platform: 'Shopify', currency: 'USD', grossAmount: 100, platformFee: 0, providerFee: 0, fxRate: 7.2 }, so);
  settlement.addSettlement({ platform: 'Shopify', currency: 'EUR', grossAmount: 100, platformFee: 0, providerFee: 0, fxRate: 7.8 }, so);
  const rec = settlement.reconcile({ expectedForeign: 200 }, so);
  ok(rec.ok && rec.multiCurrency === true && rec.matched === null && rec.actualNetForeign === null, '多币种对账不再把 USD 与 EUR 直接相加', rec);
  ok(rec.currencies && rec.currencies.USD.netForeign === 100 && rec.currencies.EUR.netForeign === 100, '多币种按币种分别列出净额');
  const recCur = settlement.reconcile({ currency: 'USD', expectedForeign: 100 }, so);
  ok(recCur.ok && recCur.multiCurrency === false && recCur.actualNetForeign === 100 && recCur.matched === true, '指定币种时可按该币种核对');
  const recBy = settlement.reconcile({ expectedByCurrency: { USD: 100, EUR: 90 } }, so);
  ok(recBy.ok && recBy.currencies.USD.variance === 0 && recBy.currencies.EUR.variance === 10 && recBy.matched === false, 'expectedByCurrency 逐币种给出差异');

  // 公开需求留资 PII 加密落盘
  const delivery = require('./shopify-delivery-core');
  const intake = delivery.intake({ name: '公开客户甲', email: 'private-lead@example.com', market: 'US', category: '3C', needs: '测试需求', consent: true });
  ok(intake.ok && intake.id, '公开需求提交成功');
  const rawDelivery = fs.readFileSync(path.join(TMP, 'shopify-deliveries.json'), 'utf8');
  ok(!rawDelivery.includes('private-lead@example.com') && !rawDelivery.includes('公开客户甲') && rawDelivery.includes('contactPiiEnc'),
    '交付文件磁盘不保存联系人姓名与邮箱明文');
  const stored = delivery.get(intake.id, delivery.INTAKE_OWNER);
  ok(stored && stored.contactEmail === 'private-lead@example.com' && stored.contactName === '公开客户甲' && stored.consentAt, '授权读取时透明解密并保存同意时间');
  const dupLead = delivery.intake({ name: '公开客户甲', email: 'private-lead@example.com', market: 'US', category: '3C', consent: true });
  ok(dupLead.ok && dupLead.duplicate === true && dupLead.id === intake.id, '短时间重复提交不重复灌库');

  fs.rmSync(TMP, { recursive: true, force: true });
  console.log('\nResult: PASS ' + pass + ' / FAIL ' + fail);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); try { fs.rmSync(TMP, { recursive: true, force: true }); } catch (_) {} process.exit(1); });
