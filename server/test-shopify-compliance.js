'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const tmp = path.join(__dirname, '.test-shopify-compliance-data');
fs.rmSync(tmp, { recursive: true, force: true });
process.env.OPC_DATA_DIR = tmp;

const core = require('./shopify-core');
const service = require('./shopify-service');
const stores = require('./store-core');
const nodes = require('./ecosystem-nodes');
const sync = require('./shopify-sync');
const compliance = require('./shopify-compliance');

const owner = 'compliance@example.com';
const shop = 'compliance-test.myshopify.com';
const appSecret = 'app-client-secret-test';
let pass = 0, fail = 0;
const ok = (c, n, d) => {
  if (c) { pass++; console.log('  ✓ ' + n); }
  else { fail++; console.log('  ✗ ' + n + (d !== undefined ? ' [' + JSON.stringify(d).slice(0, 260) + ']' : '')); }
};
function signed(topic, payload, shopDomain, secret) {
  const raw = JSON.stringify(payload || {});
  return {
    rawBody: Buffer.from(raw),
    headers: {
      'x-shopify-topic': topic,
      'x-shopify-shop-domain': shopDomain || shop,
      'x-shopify-hmac-sha256': core.hmacBase64(Buffer.from(raw), secret || appSecret)
    }
  };
}

(async () => {
  console.log('\n== Shopify 强制合规 Webhook ==\n');
  service.ensureShop(owner, shop);
  const seed = service.load();
  service.upsertOrder(seed, owner, {
    shopDomain: shop, shopifyId: '9001', name: '#9001', email: 'buyer@example.com', phone: '+15550001111',
    buyerName: 'Buyer One', address1: '1 Main St', city: 'Austin', country: 'US', amountUsd: 10
  });
  service.save(seed);
  const sr = stores.addStore({ name: 'Compliance Store', platform: 'Shopify', status: 'active', shopUrl: 'https://' + shop, shopifyDomain: shop }, owner);
  assert(sr.ok, JSON.stringify(sr));
  const so = sync.applyOrder(owner, shop, {
    id: 9001, name: '#9001', total_price: '10.00', currency: 'USD', financial_status: 'paid',
    email: 'buyer@example.com', phone: '+15550001111',
    line_items: [{ sku: 'SKU-1', title: 'Item', quantity: 1, price: '10.00' }],
    shipping_address: { name: 'Buyer One', address1: '1 Main St', city: 'Austin', country: 'United States', country_code: 'US' },
    customer: { email: 'buyer@example.com', phone: '+15550001111' }
  });
  assert(so.ok, JSON.stringify(so));

  ok(compliance.isComplianceTopic('customers/data_request') && compliance.isComplianceTopic('customers/redact') && compliance.isComplianceTopic('shop/redact'), '识别三类强制合规主题');
  ok(!compliance.isComplianceTopic('orders/create') && !compliance.isComplianceTopic(''), '普通订单主题不误判为合规');

  const badJson = await compliance.handle({
    rawBody: Buffer.from('{'), headers: { 'x-shopify-topic': 'shop/redact', 'x-shopify-shop-domain': shop, 'x-shopify-hmac-sha256': core.hmacBase64(Buffer.from('{'), appSecret) }
  }, { appSecret });
  ok(badJson.ok === false && badJson.code === 'INVALID_JSON' && badJson.status === 400, '非法 JSON 拒绝', badJson);

  const badHmac = await compliance.handle(signed('customers/data_request', {}, shop, 'wrong-secret'), { appSecret });
  ok(badHmac.ok === false && badHmac.code === 'SHOPIFY_HMAC_INVALID' && badHmac.status === 401, '错误 HMAC 拒绝', badHmac);

  const noHmac = await compliance.handle({ rawBody: Buffer.from('{}'), headers: { 'x-shopify-topic': 'customers/data_request', 'x-shopify-shop-domain': shop } }, { appSecret });
  ok(noHmac.ok === false && noHmac.code === 'SHOPIFY_HMAC_MISSING' && noHmac.status === 401, '缺少签名拒绝', noHmac);

  const noSecret = await compliance.handle(signed('customers/data_request', {}), { appSecret: '' });
  ok(noSecret.ok === false && noSecret.code === 'SHOPIFY_COMPLIANCE_SECRET_MISSING' && noSecret.status === 500, '缺少 App Secret 明确失败', noSecret);

  const wrongTopic = await compliance.handle({ rawBody: Buffer.from('{}'), headers: { 'x-shopify-topic': 'orders/create' } }, { appSecret });
  ok(wrongTopic.ok === false && wrongTopic.status === 400, '非合规主题拒绝', wrongTopic);

  const dataReq = await compliance.handle(signed('customers/data_request', {
    shop_id: 1, shop_domain: shop, customer: { id: 77, email: 'buyer@example.com' }, orders_requested: [9001], data_request: { id: 'dr-1' }
  }), { appSecret });
  ok(dataReq.ok === true && dataReq.status === 200 && dataReq.topic === 'customers/data_request' && dataReq.ordersFound === 2 && dataReq.requestId === 'dr-1', '客户数据请求返回 200 且统计订单数', dataReq);
  const auditAfterReq = require('./store').load(compliance.AUDIT_FILE, { requests: [] });
  ok(auditAfterReq.requests.length === 1 && auditAfterReq.requests[0].status === 'recorded' && !JSON.stringify(auditAfterReq).includes('buyer@example.com'), '审计记录不保存明文客户邮箱', auditAfterReq);

  const redact = await compliance.handle(signed('customers/redact', {
    shop_id: 1, shop_domain: shop, customer: { id: 77, email: 'buyer@example.com', phone: '+15550001111' }, orders_to_redact: [9001]
  }), { appSecret });
  ok(redact.ok === true && redact.status === 200 && redact.redacted >= 2 && redact.storeRecords >= 1 && redact.ledgerRecords >= 1, '客户删除请求清除服务与台账中的个人信息', redact);
  const svcOrder = service.load().orders.find(o => o.shopifyId === '9001');
  ok(svcOrder && svcOrder.email === '' && svcOrder.phone === '' && svcOrder.buyerName === '' && svcOrder.address1 === '' && svcOrder.piiRedactedAt, '服务层订单 PII 已抹除', svcOrder);
  const ledgerOrder = nodes.listOrders(owner).find(o => String(o.externalId) === '9001');
  ok(ledgerOrder && ledgerOrder.email === '' && ledgerOrder.phone === '' && ledgerOrder.buyerName === '' && ledgerOrder.address1 === '' && ledgerOrder.piiRedactedAt, '台账订单 PII 已抹除', ledgerOrder);

  const uninstall = await compliance.handle(signed('shop/redact', { shop_id: 1, shop_domain: shop }), { appSecret });
  ok(uninstall.ok === true && uninstall.status === 200 && uninstall.purged === true, '店铺删除请求返回 200', uninstall);
  ok(service.load().orders.length === 0 && service.load().connections.length === 0, '服务层清除该店铺全部数据', service.load());
  ok(nodes.listOrders(owner).length === 0, '台账清除该店铺订单', nodes.listOrders(owner));

  const unknown = await compliance.handle(signed('shop/redact', { shop_id: 2, shop_domain: 'not-installed.myshopify.com' }), { appSecret });
  ok(unknown.ok === true && unknown.status === 200, '未安装店铺的合规通知也返回 200', unknown);

  fs.rmSync(tmp, { recursive: true, force: true });
  console.log('\n======== 结果：PASS ' + pass + ' / FAIL ' + fail + ' ========');
  process.exit(fail ? 1 : 0);
})().catch(e => {
  console.error('执行异常：' + (e && e.stack || e));
  process.exit(1);
});
