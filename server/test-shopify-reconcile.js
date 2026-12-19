'use strict';
const fs = require('fs');
const path = require('path');

const tmp = path.join(__dirname, '.test-shopify-reconcile-data');
fs.rmSync(tmp, { recursive: true, force: true });
process.env.OPC_DATA_DIR = tmp;

const stores = require('./store-core');
const nodes = require('./ecosystem-nodes');
const service = require('./shopify-service');
const reconcile = require('./shopify-reconcile');

const owner = 'reconcile@example.com';
const shop = 'reconcile-test.myshopify.com';
let pass = 0, fail = 0;
const ok = (c, n, d) => {
  if (c) { pass++; console.log('  ✓ ' + n); }
  else { fail++; console.log('  ✗ ' + n + (d !== undefined ? ' [' + JSON.stringify(d).slice(0, 240) + ']' : '')); }
};

(async () => {
  console.log('\n== Shopify 漏推补偿 ==\n');
  const sr = stores.addStore({
    name: 'Reconcile Store', platform: 'Shopify', status: 'active',
    shopUrl: 'https://' + shop, shopifyDomain: shop
  }, owner);
  if (!sr.ok) throw new Error(JSON.stringify(sr));
  service.ensureShop(owner, shop);

  const order = {
    id: 7001, name: '#7001', currency: 'TWD', total_price: '25.00', financial_status: 'paid',
    line_items: [{ sku: 'R-1', title: 'Reconcile Item', quantity: 1, price: '25.00' }],
    shipping_address: { name: 'Reconcile Buyer', country_code: 'TW' },
    customer: { email: 'reconcile@example.com' }
  };
  const product = {
    id: 9001, title: 'Reconcile Product', handle: 'reconcile-product', status: 'active',
    body_html: '<p>Reconciled</p>', variants: [{ sku: 'R-1', price: '25.00', inventory_quantity: 1, taxable: true, option1: 'Default' }],
    images: []
  };

  ok(reconcile.retryable('SHOPIFY_SYNC_FAILED') && reconcile.retryable('SHOPIFY_ORDER_NOT_FOUND') && !reconcile.retryable('INVALID_JSON'), '可重试错误码分类正确');

  service.ingestWebhook(owner, { shopDomain: shop, topic: 'orders/create', eventId: 'evt-replay-1', payload: order });
  service.markSync(owner, shop, 'evt-replay-1', { ok: false, code: 'SHOPIFY_SYNC_FAILED' }, order);
  const before = service.failedEvents(10);
  ok(before.length === 1 && before[0].replayPayload, '失败事件保存了可重放载荷');

  const rp = reconcile.replayFailed();
  const afterEvent = service.load().webhooks.find(x => x.eventId === 'evt-replay-1');
  const ledger = nodes.listOrders(owner).find(x => x.externalId === '7001');
  ok(rp.total === 1 && rp.results[0].ok === true, '失败事件可自动重放成功', rp);
  ok(afterEvent.syncOk === true && !afterEvent.replayPayload, '重放成功后清理载荷', afterEvent);
  ok(ledger && ledger.status === 'paid' && ledger.currency === 'TWD', '重放后订单进入台账', ledger);

  const client = {
    listAll: async (p) => p.indexOf('/orders.json') === 0 ? [order, Object.assign({}, order, { id: 7002, name: '#7002' })] : [product]
  };
  const rec = await reconcile.reconcileOne({ owner, shopDomain: shop, lastSyncAt: null }, {
    resolve: async () => ({ shopDomain: shop, accessToken: 'test' }),
    createClient: () => client
  });
  ok(rec.ok && rec.orders === 2 && rec.products === 1, '定时对账补齐订单与商品', rec);
  ok(nodes.listOrders(owner).length === 2, '对账不重复创建已有订单', nodes.listOrders(owner).length);
  ok(service.load().connections.find(x => x.owner === owner && x.shopDomain === shop).lastSyncAt, '对账后记录同步时间');

  const beforePartial = service.load().connections.find(x => x.shopDomain === shop).lastSyncAt;
  let inventorySince;
  const catalogOnly = await reconcile.reconcileOne({ owner, shopDomain: shop, lastSyncAt: beforePartial }, {
    resolve: async () => ({ shopDomain: shop }),
    createClient: () => ({ listAll: client.listAll, listProducts: async options => { inventorySince = options?.updatedAtMin; return [product]; }, listOrders: async () => { throw Error('Order access unavailable'); } })
  }).catch(() => ({}));
  ok(catalogOnly.ok === false && catalogOnly.products === 1 && catalogOnly.errors[0].object === 'order',
    '订单读取失败时仍同步商品，明确返回部分失败');
  ok(Date.parse(inventorySince) === Date.parse(beforePartial) - 300000 &&
    service.load().connections.find(x => x.shopDomain === shop).lastSyncAt === beforePartial, '增量保留五分钟重叠，部分失败不推进水位');
  const removed = await reconcile.reconcileAll({ connections: ['uninstalled', 'revoked'].map(status => ({ owner, shopDomain: shop, status })),
    resolve: async () => { throw Error('must not connect'); } });
  ok(removed.total === 0, '卸载及撤权后停止定时对账');
  const sync = require('./shopify-sync');
  sync.applyOrder(owner, shop, { ...order, id: 7003, name: '#7003', financial_status: 'pending' });
  ok(!nodes.listOrders(owner).some(o => o.externalId === '7003' && o.status === 'paid'), '待付款不能记为已付款');
  sync.applyOrder(owner, shop, { ...order, id: 7004, name: '#7004', financial_status: 'partially_refunded', total_refunded: '4.20', refund_ids: ['91'] });
  const imported = nodes.listOrders(owner).find(o => o.externalId === '7004');
  ok(imported?.refundedAmount === 4.2 && imported.refundIds.includes('91'), '首次导入已退款的订单不应把退款记为零');
  const bad = await reconcile.reconcileAll({
    connections: [{ owner, shopDomain: 'missing.myshopify.com' }],
    resolve: async () => { throw Object.assign(new Error('凭证不可用'), { code: 'NO_CREDENTIAL' }); }
  });
  ok(bad.ok && bad.results[0].ok === false && bad.results[0].code === 'NO_CREDENTIAL', '对账失败明确记录原因', bad);

  fs.rmSync(tmp, { recursive: true, force: true });
  console.log('\n======== 结果：PASS ' + pass + ' / FAIL ' + fail + ' ========');
  process.exit(fail ? 1 : 0);
})().catch(e => {
  console.error('执行异常：' + (e && e.stack || e));
  process.exit(1);
});
