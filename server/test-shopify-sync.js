'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const tmp = path.join(__dirname, '.test-shopify-sync-data');
fs.rmSync(tmp, { recursive: true, force: true });
process.env.OPC_DATA_DIR = tmp;

const stores = require('./store-core');
const listing = require('./listing-core');
const nodes = require('./ecosystem-nodes');
const sync = require('./shopify-sync');

const owner = 'sync@example.com';
const shop = 'sync-test.myshopify.com';
let pass = 0, fail = 0;
const ok = (c, n, d) => {
  if (c) { pass++; console.log('  ✓ ' + n); }
  else { fail++; console.log('  ✗ ' + n + (d !== undefined ? ' [' + JSON.stringify(d).slice(0, 240) + ']' : '')); }
};

(async () => {
  console.log('\n== Shopify → global 同步桥 ==\n');
  const sr = stores.addStore({
    name: 'Sync Store', platform: 'Shopify', status: 'active',
    shopUrl: 'https://' + shop, shopifyDomain: shop,
    shopifyPublicationId: 'gid://shopify/Publication/1',
    shopifyLocationId: 'gid://shopify/Location/1'
  }, owner);
  assert(sr.ok, JSON.stringify(sr));
  const store = sr.store;

  const imported = listing.add({
    title: 'Old title', desc: 'Old desc', tags: ['old'], platform: 'Shopify', storeId: store.id,
    priceUsd: null, source: 'shopify-import', shopifyHandle: 'sync-glasses', shopifySku: 'SKU-1',
    shopifyVariants: [{ sku: 'SKU-1', price: '10.00', optionValues: [] }],
    shopifyImages: [], facts: { shopifyProductId: 'gid://shopify/Product/1' }
  }, owner);
  assert(imported.ok, JSON.stringify(imported));

  const product = {
    id: 1, title: 'New title', handle: 'sync-glasses', status: 'active',
    body_html: '<p>New description with enough content for sync.</p>', tags: 'a, b', product_type: 'Glasses',
    options: [{ name: 'Color', values: ['Black', 'White'] }],
    variants: [
      { sku: 'SKU-1', price: '10.00', inventory_quantity: 3, taxable: true, option1: 'Black' },
      { sku: 'SKU-2', price: '12.00', inventory_quantity: 5, taxable: false, option1: 'White' }
    ],
    images: [{ src: 'https://cdn.example.com/1.jpg', alt: 'Front' }],
    updated_at: '2026-11-24T00:00:00Z'
  };
  const r1 = sync.applyProduct(owner, shop, product);
  ok(r1.ok && r1.action === 'updated', '已有导入商品被远端更新', r1);
  let L = listing.get(imported.listing.id, owner);
  ok(L.title === 'New title' && L.status === 'listed', '标题/状态已同步', L);
  ok((L.shopifyVariants || []).length === 2 && L.shopifyVariants[0].optionValues[0].optionName === 'Color', '多变体/选项已同步', L.shopifyVariants);
  ok((L.shopifyImages || []).length === 1 && L.shopifyImages[0].alt === 'Front', '图片已同步', L.shopifyImages);

  const created = sync.applyProduct(owner, shop, Object.assign({}, product, {
    id: 2, handle: 'sync-cable', title: 'Sync Cable',
    variants: [
      { sku: 'CABLE-1', price: '9.00', inventory_quantity: 1, taxable: true, option1: 'Black' },
      { sku: 'CABLE-2', price: '9.00', inventory_quantity: 1, taxable: true, option1: 'White' }
    ]
  }));
  ok(created.ok && created.action === 'created', '新商品自动进商品库', created);
  const L2 = listing.get(created.listingId, owner);
  ok(L2.source === 'shopify-sync' && L2.priceUsd === null, '同步商品保留原币种、不伪造美元', L2 && { source: L2.source, priceUsd: L2.priceUsd });

  const local = listing.add({
    title: 'Local title', desc: 'Local desc', platform: 'Shopify', storeId: store.id,
    priceUsd: 19.9, source: 'factory', shopifyHandle: 'local-item'
  }, owner);
  assert(local.ok, JSON.stringify(local));
  const r3 = sync.applyProduct(owner, shop, Object.assign({}, product, { id: 3, handle: 'local-item', title: 'Remote overwrite' }));
  const L3 = listing.get(local.listing.id, owner);
  ok(r3.ok && r3.action === 'remote-only', '本地人工商品不被远端覆盖', r3);
  ok(L3.title === 'Local title', '本地标题保持不变', L3.title);

  const variants = Array.from({ length: 2048 }, (_, i) => ({ sku: 'ITEM-' + i, price: '3.00', inventory_quantity: 1 }));
  const many = sync.applyProduct(owner, shop, { ...product, id: 9, handle: 'many', variants });
  const stored = () => listing.get(many.listingId, owner);
  ok(many.ok && stored().shopifyVariants.length === 2048 && stored().shopifyVariants[2047].sku === 'ITEM-2047',
    'GraphQL 翻页后库存保留默认上限 2048 个规格，不在落盘时截断为 100');
  const changed = { ...product, id: 9, handle: 'many-new', updated_at: '2026-11-26T00:00:00Z',
    title: 'Updated title', variants: variants.slice(0, 105), body_html: '' };
  sync.applyProduct(owner, shop, changed);
  ok(stored().shopifyVariants.length === 105 && stored().desc === '', '规格变更及清空描述后数据与 Shopify 一致');
  sync.applyProduct(owner, shop, { ...product, id: 9, handle: 'many-new' });
  ok(stored().title === 'Updated title' && stored().shopifyVariants.length === 105, '迟到的商品事件不能回滚新版库存');
  sync.applyProduct(owner, shop, { ...changed, updated_at: '2026-11-27T00:00:00Z',
    variant_gids: variants.map((_, i) => ({ admin_graphql_api_id: 'gid://shopify/ProductVariant/' + i })),
    variants: variants.slice(0, 100) });
  ok(stored().shopifyVariants.length === 105 && stored().facts.inventoryIncomplete === true, '大商品截断通知不覆盖完整规格或声称库存准确');
  sync.applyProduct(owner, shop, { ...changed, updated_at: '2026-11-27T00:00:00Z', variants });
  ok(stored().shopifyVariants.length === 2048 && !stored().facts.inventoryIncomplete, '同一时间戳的完整对账可恢复库存');
  sync.applyProductDelete(owner, shop, { id: 9 });
  sync.applyProduct(owner, shop, changed);
  ok(stored().status === 'archived' && stored().facts.shopifyDeletedAt, '已删除的商品不被滞后快照复活');

  const del = sync.applyProductDelete(owner, shop, { id: 1 });
  ok(del.ok && del.action === 'archived', '远端删除后标记归档', del);
  ok(listing.get(imported.listing.id, owner).status === 'archived', '商品状态已归档', listing.get(imported.listing.id, owner).status);

  const order = {
    id: 100, name: '#1001', created_at: '2026-11-24T00:00:00Z', currency: 'TWD', total_price: '1740.00',
    financial_status: 'paid', fulfillment_status: null,
    line_items: [{ sku: 'SKU-1', title: 'New title', quantity: 2, price: '870.00' }],
    shipping_address: {
      name: 'Test Buyer', address1: '1 Test Rd', address2: 'Suite 2', city: 'Taipei',
      province: 'Taipei', zip: '100', country: 'Taiwan', country_code: 'TW', phone: '+886900000000'
    },
    customer: { email: 'buyer@example.com', phone: '+886911111111' }
  };
  const o1 = sync.applyOrder(owner, shop, order);
  ok(o1.ok && o1.action === 'created', '订单自动进 global 台账', o1);
  let O = nodes.listOrders(owner).find(x => x.orderNo === o1.orderNo);
  ok(O && O.qty === 2 && O.amountUsd === 1740 && O.currency === 'TWD', '订单金额按原币种记录', O && { qty: O.qty, amountUsd: O.amountUsd, currency: O.currency });
  ok(O && O.listingId === imported.listing.id && O.status === 'paid', '订单关联商品与状态正确', O && { listingId: O.listingId, status: O.status });
  ok(O && O.externalId === '100' && O.email === 'buyer@example.com' && O.phone === '+886911111111', '订单外部 ID 与联系方式已保存', O && { externalId: O.externalId, email: O.email, phone: O.phone });
  ok(O && O.shippingName === 'Test Buyer' && O.address1 === '1 Test Rd' && O.city === 'Taipei' && O.country === 'Taiwan', '收货地址已完整保存', O && { shippingName: O.shippingName, address1: O.address1, city: O.city, country: O.country });
  ok(O && O.piiMissing === false, '客户资料完整时不报警', O && O.piiMissing);
  ok(O && O.refundStatus === 'none' && O.refundedAmount === 0, '新订单初始退款状态正确', O && { refundStatus: O.refundStatus, refundedAmount: O.refundedAmount });

  const o2 = sync.applyOrder(owner, shop, Object.assign({}, order, { fulfillment_status: 'fulfilled' }));
  O = nodes.listOrders(owner).find(x => x.orderNo === o1.orderNo);
  ok(o2.ok && o2.action === 'updated' && O.status === 'fulfilled' && O.fulfillmentStatus === 'fulfilled', '订单更新幂等并更新状态', { o2, status: O && O.status });
  ok(nodes.listOrders(owner).length === 1, '同一订单不重复', nodes.listOrders(owner).length);

  const refund1 = { id: 5001, order_id: 100, currency: 'TWD', transactions: [{ kind: 'refund', status: 'success', amount: '740.00', currency: 'TWD' }] };
  const rf1 = sync.applyEvent({ owner, shopDomain: shop, topic: 'refunds/create', kind: 'refund', payload: refund1 });
  O = nodes.listOrders(owner).find(x => x.orderNo === o1.orderNo);
  ok(rf1.ok && rf1.action === 'refunded' && rf1.full === false, '部分退款事件写入台账', rf1);
  ok(O && O.refundStatus === 'partial' && O.refundedAmount === 740 && O.status === 'fulfilled', '部分退款不改变履约状态', O && { refundStatus: O.refundStatus, refundedAmount: O.refundedAmount, status: O.status });

  const rf2 = sync.applyEvent({ owner, shopDomain: shop, topic: 'refunds/create', kind: 'refund', payload: refund1 });
  O = nodes.listOrders(owner).find(x => x.orderNo === o1.orderNo);
  ok(rf2.ok && rf2.action === 'duplicate' && O.refundedAmount === 740, '同一退款事件不重复累加', rf2);

  const refund2 = { id: 5002, order_id: 100, currency: 'TWD', transactions: [{ kind: 'refund', status: 'success', amount: '1000.00', currency: 'TWD' }] };
  const rf3 = sync.applyEvent({ owner, shopDomain: shop, topic: 'refunds/create', kind: 'refund', payload: refund2 });
  O = nodes.listOrders(owner).find(x => x.orderNo === o1.orderNo);
  ok(rf3.ok && rf3.full === true && O.refundStatus === 'full' && O.refundedAmount === 1740 && O.status === 'cancelled', '全额退款后订单转为已取消', O && { refundStatus: O.refundStatus, refundedAmount: O.refundedAmount, status: O.status });

  const e = sync.applyEvent({ owner, shopDomain: shop, topic: 'orders/create', kind: 'order', payload: Object.assign({}, order, { id: 101, name: '#1002' }) });
  ok(e.ok && e.action === 'created', 'applyEvent 分发订单事件', e);

  const paidEvent = sync.applyEvent({ owner, shopDomain: shop, topic: 'orders/paid', kind: 'order', payload: Object.assign({}, order, { id: 102, name: '#1003', financial_status: 'paid' }) });
  const O3 = nodes.listOrders(owner).find(x => x.orderNo === paidEvent.orderNo);
  ok(paidEvent.ok && paidEvent.action === 'created' && O3.status === 'paid', 'orders/paid 事件写入订单', paidEvent);

  const ff = { id: 6001, order_id: 102, status: 'success', shipment_status: 'in_transit', tracking_numbers: ['TRACK123'], tracking_urls: ['https://track.example.com/123'] };
  const fe = sync.applyEvent({ owner, shopDomain: shop, topic: 'fulfillments/create', kind: 'fulfillment', payload: ff });
  const O3b = nodes.listOrders(owner).find(x => x.orderNo === paidEvent.orderNo);
  ok(fe.ok && fe.action === 'fulfillment' && O3b.status === 'shipped' && O3b.fulfillmentStatus === 'fulfilled' && O3b.trackingNumbers.includes('TRACK123'), '履约/物流事件更新发货状态', O3b && { status: O3b.status, fulfillmentStatus: O3b.fulfillmentStatus, trackingNumbers: O3b.trackingNumbers });

  const editEvent = sync.applyEvent({ owner, shopDomain: shop, topic: 'orders/edited', kind: 'order_edit', payload: { order_edit: { order_id: 102 } } });
  ok(editEvent.ok && editEvent.action === 'edit-recorded', '订单编辑事件已记录并等待对账', editEvent);

  const noPii = sync.applyOrder(owner, shop, Object.assign({}, order, { id: 103, name: '#1004', shipping_address: null, customer: { email: '' } }));
  const O4 = nodes.listOrders(owner).find(x => x.orderNo === noPii.orderNo);
  ok(noPii.ok && noPii.piiMissing === true && O4.piiMissing === true, '缺邮箱/地址的订单明确标记客户资料缺失', noPii);

  // The shop currency can differ from the buyer currency. Never convert by
  // guessing, cancel an order one cent early or consume a failed refund ID.
  const cents = sync.applyOrder(owner, shop, { ...order, id: 104, name: '#1005', currency: 'USD', total_price: '10.00' });
  const refund = (id, tx, extras = {}) => sync.applyRefund(owner, shop, {
    id, order_id: 104, transactions: [{ kind: 'refund', status: 'success', currency: 'USD', ...tx }], ...extras
  });
  const centsRow = () => nodes.getOrder(cents.orderNo, owner);
  refund(600, { status: 'failure', amount: '10.00' }, { amount: '10.00' });
  ok(centsRow().refundedAmount === 0 && !centsRow().refundIds.includes('600'), '失败退款不使用原始金额、不占用成功编号');
  refund(601, { currency: 'EUR', amount: '8.50' });
  ok(centsRow().refundedAmount === 0 && !centsRow().refundIds.includes('601'), '不得将买家外币退款直接冲减店铺美元');
  refund(600, { currency: 'EUR', amount: '8.50', amount_set: { shop_money: { amount: '9.99', currency_code: 'USD' } } });
  ok(centsRow().refundedAmount === 9.99 && centsRow().refundStatus === 'partial' && centsRow().status === 'paid',
    '按店铺币种退款，仍差一美分不能标记全退');
  refund(602, { amount: '0.01' });
  ok(centsRow().refundStatus === 'full' && centsRow().refundedAmount === 10, '最后一美分到账才全退');
  const dinar = sync.applyOrder(owner, shop, { ...order, id: 105, name: '#1006', currency: 'KWD', total_price: '1.235' });
  sync.applyRefund(owner, shop, { id: 603, order_id: 105,
    transactions: [{ kind: 'refund', status: 'success', currency: 'KWD', amount: '0.111' }] });
  const tally = stores.overview(owner, { storeId: store.id });
  ok(nodes.getOrder(dinar.orderNo, owner).refundedAmount === 0.111 && tally.total.netByCurrency.KWD === 1.124 &&
    tally.total.salesByCurrency.KWD === 1.235, '保留三位小数货币的成交和退款精度');
  sync.applyOrder(owner, shop, { ...order, id: 106, name: '#1007', financial_status: null });
  ok(!nodes.listOrders(owner).some(o => o.externalId === '106' && o.status === 'paid'), '付款状态缺失不得算作已付订单');

  const missing = sync.applyProduct(owner, 'missing.myshopify.com', product);
  ok(!missing.ok && missing.code === 'SHOPIFY_STORE_REQUIRED', '未登记店铺时明确拒绝', missing);

  fs.rmSync(tmp, { recursive: true, force: true });
  console.log('\n======== 结果：PASS ' + pass + ' / FAIL ' + fail + ' ========');
  process.exit(fail ? 1 : 0);
})().catch(e => {
  console.error('执行异常：' + (e && e.stack || e));
  process.exit(1);
});
