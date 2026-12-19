'use strict';
/* 待绑定安装流程：OAuth 回调后只保存待绑定票据，用户登录后完成店铺绑定并自动注册业务 Webhook。 */
const path = require('path');
const fs = require('fs');
const tmp = path.join(__dirname, '.test-shopify-pending-install-data');
fs.rmSync(tmp, { recursive: true, force: true });
process.env.OPC_DATA_DIR = tmp;

let connect = require('./shopify-connect');
const storeCore = require('./store-core');
let pass = 0;
function ok(v, name, extra) { if (v) { pass++; console.log('  ✓ ' + name); } else { throw new Error('FAIL ' + name + (extra !== undefined ? ' :: ' + JSON.stringify(extra) : '')); } }

(async () => {
  console.log('\n== Shopify 待绑定安装闭环 ==\n');
  const cfg = { clientId: 'client_abc', clientSecret: 'secret_xyz', scopes: 'read_products,write_products', redirectUri: 'https://global.guixinkeji.cn/api/shopify/oauth/callback', apiVersion: '2026-10', stateSecret: 'state_secret' };
  const metaData = {
    data: {
      publications: { nodes: [{ id: 'gid://shopify/Publication/11', name: 'Online Store', catalog: { title: 'Online Store' } }] },
      locations: { nodes: [{ id: 'gid://shopify/Location/21', name: 'Shop', isActive: true }] }
    }
  };
  const registered = [];
  const fetchImpl = async (u, opt) => {
    const url = String(u);
    if (/collections\/import$/.test(url)) return { ok: true, status: 200, json: async () => ({ ok: true }) };
    if (/collections\/verify$/.test(url)) return { ok: true, status: 200, json: async () => ({ ok: true, collection: { status: 'verified' } }) };
    const body = String((opt && opt.body) || '');
    if (body.indexOf('publications') >= 0) return { ok: true, status: 200, json: async () => metaData };
    if (body.indexOf('webhookSubscriptionCreate') >= 0) {
      const v = JSON.parse(body).variables;
      registered.push(v);
      return { ok: true, status: 200, text: async () => JSON.stringify({ data: { webhookSubscriptionCreate: { webhookSubscription: { id: 'gid://shopify/WebhookSubscription/' + v.topic, topic: v.topic, uri: v.webhookSubscription.uri, format: 'JSON' } } } }) };
    }
    return { ok: false, status: 404, json: async () => ({}), text: async () => '{}' };
  };
  const token = { shop: 'review-shop.myshopify.com', accessToken: 'shpat_pending', refreshToken: 'shprt_pending', scope: 'read_products,write_products', expiresIn: 3600, refreshTokenExpiresIn: 7776000 };
  const pend = connect.createPendingInstall({ shop: 'review-shop.myshopify.com', token, storeName: 'Review Store' });
  ok(pend.ok && pend.id, '创建待绑定票据', pend);
  const pendingItem = connect.getPendingInstall(pend.id);
  ok(pendingItem && pendingItem.shop === 'review-shop.myshopify.com' && pendingItem.token && pendingItem.token.accessToken === 'shpat_pending', '待绑定票据保存店铺与 token', { shop: pendingItem && pendingItem.shop });
  ok(pendingItem.token !== token && pendingItem.token.accessToken === 'shpat_pending' && pendingItem.token.refreshToken === 'shprt_pending', '待绑定票据保存独立 token 副本');
  const persistFile = path.join(tmp, 'shopify-pending-installs.json');
  const rawPersist = fs.readFileSync(persistFile, 'utf8');
  ok(rawPersist.indexOf('shpat_pending') < 0 && rawPersist.indexOf('shprt_pending') < 0 && rawPersist.indexOf('v1.') >= 0, '待绑定 token 加密落盘且不含明文', rawPersist.slice(0, 120));
  delete require.cache[require.resolve('./shopify-connect')];
  connect = require('./shopify-connect');
  const afterRestart = connect.getPendingInstall(pend.id);
  ok(afterRestart && afterRestart.shop === 'review-shop.myshopify.com' && afterRestart.token && afterRestart.token.accessToken === 'shpat_pending' && afterRestart.storeName === 'Review Store', '服务重启后待绑定票据可恢复', { id: pend.id });

  const noOwner = await connect.completePendingInstall({ installId: pend.id, fetchImpl, identityUrl: 'https://identity.test', ssoSecret: 'sso', webhookUrl: 'https://global.guixinkeji.cn/api/shopify/webhook' });
  ok(noOwner.ok === false && noOwner.code === 'OWNER_REQUIRED' && noOwner.status === 401, '未登录账号不能完成绑定', noOwner);

  const done = await connect.completePendingInstall({ installId: pend.id, owner: 'merchant@example.com', fetchImpl, identityUrl: 'https://identity.test', ssoSecret: 'sso', webhookUrl: 'https://global.guixinkeji.cn/api/shopify/webhook', cfg });
  ok(done.ok === true && done.shop === 'review-shop.myshopify.com' && done.store && done.created === true, '登录后完成待绑定店铺创建', done);
  ok(done.store.owner === 'merchant@example.com' && done.store.shopifyDomain === 'review-shop.myshopify.com' && done.store.shopifyPublicationId === 'gid://shopify/Publication/11', '店铺绑定到当前登录商家并保存渠道信息', done.store);
  ok(done.webhooks && done.webhooks.ok === true && done.webhooks.subscriptions.length === 13, '完成绑定时自动注册 13 个业务 Webhook', done.webhooks);
  ok(registered.length === 13 && registered.every(v => v.webhookSubscription.uri === 'https://global.guixinkeji.cn/api/shopify/webhook'), 'Webhook 回调地址正确且全部注册', registered.length);
  ok(storeCore.list('merchant@example.com').length === 1 && storeCore.list('other@example.com').length === 0, '店铺只对当前登录商家可见', storeCore.list('merchant@example.com'));
  ok(fs.readFileSync(persistFile, 'utf8').indexOf(pend.id) < 0, '完成绑定后清除待绑定票据落盘');

  const again = await connect.completePendingInstall({ installId: pend.id, owner: 'merchant@example.com', fetchImpl, identityUrl: 'https://identity.test', ssoSecret: 'sso', webhookUrl: 'https://global.guixinkeji.cn/api/shopify/webhook', cfg });
  ok(again.ok === false && again.code === 'INSTALL_EXPIRED', '同一待绑定票据完成后不可重复使用', again);

  const pendOther = connect.createPendingInstall({ shop: 'review-shop.myshopify.com', token, storeName: 'Review Store' });
  const hijack = await connect.completePendingInstall({ installId: pendOther.id, owner: 'other@example.com', fetchImpl, identityUrl: 'https://identity.test', ssoSecret: 'sso', webhookUrl: 'https://global.guixinkeji.cn/api/shopify/webhook', cfg });
  ok(hijack.ok === false && hijack.code === 'SHOPIFY_SHOP_ALREADY_BOUND' && hijack.status === 409, '同一 Shopify 店铺不能重复绑定到其他账号', hijack);
  const directConflict = await connect.connectFromCode({ email: 'other@example.com', shop: 'review-shop.myshopify.com', code: 'code_x', cfg, fetchImpl, identityUrl: 'https://identity.test', ssoSecret: 'sso', webhookUrl: 'https://global.guixinkeji.cn/api/shopify/webhook' });
  ok(directConflict.ok === false && directConflict.code === 'SHOPIFY_SHOP_ALREADY_BOUND', '直接连接流程同样拦截跨账号重复绑定', directConflict);
  ok(storeCore.list('*').filter(s => s.shopifyDomain === 'review-shop.myshopify.com').length === 1 && !storeCore.list('other@example.com').length, '冲突请求不改动原绑定与其他账号', storeCore.list('*').map(s => ({ owner: s.owner, shopifyDomain: s.shopifyDomain })));

  fs.rmSync(tmp, { recursive: true, force: true });
  console.log('\n======== 结果：PASS ' + pass + ' / FAIL 0 ========');
})().catch(e => { console.error(e.stack || e.message || e); process.exit(1); });
