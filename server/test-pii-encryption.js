'use strict';
const path = require('path');
const fs = require('fs');
const tmp = path.join(__dirname, '.test-pii-encryption-data');
fs.rmSync(tmp, { recursive: true, force: true });
process.env.OPC_DATA_DIR = tmp;

const store = require('./store');
const service = require('./shopify-service');
const nodes = require('./ecosystem-nodes');
let pass = 0, fail = 0;
function ok(c, name, extra) { if (c) { pass++; console.log('  ✓ ' + name); } else { fail++; console.log('  ✗ ' + name + (extra !== undefined ? ' :: ' + JSON.stringify(extra).slice(0, 240) : '')); } }

console.log('\n== Protected Customer Data Encryption At Rest ==\n');
const owner = 'merchant@example.com';
const shop = 'pii-test.myshopify.com';
service.ensureShop(owner, shop);
const payload = {
  id: 8801, name: '#8801', email: 'buyer.secret@example.com', phone: '+15551234567',
  buyerName: 'Secret Buyer', shippingName: 'Secret Buyer',
  shipping_address: { first_name: 'Secret', last_name: 'Buyer', address1: '123 Secret Lane', address2: 'Apt 9', city: 'Secretville', province: 'CA', zip: '90210', country: 'United States', phone: '+15551234567' },
  created_at: '2026-12-17T10:00:00Z', total_price: '99.00', currency: 'USD', financial_status: 'paid', note: 'private delivery note', line_items: []
};
const ing = service.ingestWebhook(owner, { shopDomain: shop, topic: 'orders/create', eventId: 'evt-pii-1', payload });
ok(ing.ok && !ing.duplicate, '订单事件落盘', ing);
const rawShopify = fs.readFileSync(path.join(tmp, 'shopify.json'), 'utf8');
ok(rawShopify.indexOf('buyer.secret@example.com') < 0 && rawShopify.indexOf('+15551234567') < 0 && rawShopify.indexOf('123 Secret Lane') < 0 && rawShopify.indexOf('private delivery note') < 0, 'shopify.json 磁盘不含订单 PII 明文', rawShopify.slice(0, 200));
ok(rawShopify.indexOf('piiEnc') >= 0 && rawShopify.indexOf('v1.') >= 0, '订单 PII 以 AES-GCM 密文保存');
const loaded = service.load().orders.find(o => o.shopifyId === '8801');
ok(loaded && loaded.email === 'buyer.secret@example.com' && loaded.phone === '+15551234567' && loaded.shippingAddress && loaded.shippingAddress.address1 === '123 Secret Lane' && loaded.shippingAddress.city === 'Secretville' && !loaded.piiEnc, '授权读取时透明解密且不暴露密文字段', loaded);

const d = service.load();
d.webhooks.push({ owner, shopDomain: shop, topic: 'orders/create', eventId: 'evt-replay-secret', kind: 'order', receivedAt: new Date().toISOString(), replayPayload: { id: 8802, email: 'replay.secret@example.com', phone: '+15550000000' } });
service.save(d);
const rawReplay = fs.readFileSync(path.join(tmp, 'shopify.json'), 'utf8');
ok(rawReplay.indexOf('replay.secret@example.com') < 0 && rawReplay.indexOf('+15550000000') < 0 && rawReplay.indexOf('replayPayloadEnc') >= 0, 'Webhook 重放载荷同样加密落盘');
const replayEv = service.load().webhooks.find(e => e.eventId === 'evt-replay-secret');
ok(replayEv && replayEv.replayPayload && replayEv.replayPayload.email === 'replay.secret@example.com' && !replayEv.replayPayloadEnc, '重放载荷读取时恢复');

const added = nodes.addOrder({ buyerName: 'Ledger Buyer', email: 'ledger.secret@example.com', phone: '+15559999999', address1: '9 Ledger Road', city: 'Ledger City', zip: '10001', country: 'US', externalId: '8801', amountUsd: 99, qty: 1, currency: 'USD', orderNo: shop + '/#8801', platform: 'Shopify' }, owner);
ok(added.ok, '订单台账写入成功', added);
const rawOrders = fs.readFileSync(path.join(tmp, 'orders.json'), 'utf8');
ok(rawOrders.indexOf('ledger.secret@example.com') < 0 && rawOrders.indexOf('+15559999999') < 0 && rawOrders.indexOf('9 Ledger Road') < 0 && rawOrders.indexOf('piiEnc') >= 0, '订单台账 orders.json 同样加密落盘', rawOrders.slice(0, 200));
const ledgerOrder = nodes.listOrders(owner).find(o => o.email === 'ledger.secret@example.com');
ok(ledgerOrder && ledgerOrder.buyerName === 'Ledger Buyer' && ledgerOrder.phone === '+15559999999' && ledgerOrder.zip === '10001', '台账读取透明解密', ledgerOrder);

const priorKey = process.env.OPC_DATA_KEY;
process.env.OPC_DATA_KEY = 'a-different-wrong-key';
const failed = service.load().orders.find(o => o.shopifyId === '8801');
ok(failed && failed.piiDecryptError === true && !failed.email, '密钥不匹配时拒绝泄露密文并标记错误', failed);
process.env.OPC_DATA_KEY = priorKey;
if (priorKey === undefined) delete process.env.OPC_DATA_KEY;

const red = service.redactCustomer(shop, (o) => String(o.shopifyId) === '8801');
ok(red.ok && red.redacted === 1, '客户删除请求可定位加密订单', red);
const rawAfter = fs.readFileSync(path.join(tmp, 'shopify.json'), 'utf8');
ok(rawAfter.indexOf('buyer.secret@example.com') < 0 && rawAfter.indexOf('123 Secret Lane') < 0, '删除后磁盘不再保留订单 PII');
const afterOrder = service.load().orders.find(o => o.shopifyId === '8801');
ok(afterOrder && afterOrder.email === '' && afterOrder.phone === '' && (!afterOrder.shippingAddress || !afterOrder.shippingAddress.address1) && afterOrder.piiRedactedAt, '删除后读取为空且保留删除标记', afterOrder);

fs.rmSync(tmp, { recursive: true, force: true });
console.log('\n======== 结果：PASS ' + pass + ' / FAIL ' + fail + ' ========');
process.exit(fail ? 1 : 0);
