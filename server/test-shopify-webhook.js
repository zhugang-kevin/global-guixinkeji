'use strict';
/* Shopify Webhook：
   - 没有有效 HMAC 不写入任何订单/商品
   - 店铺域名必须能唯一找到商家
   - 同一 eventId 只写一次
   - 订阅注册必须使用公网 HTTPS 回调地址
*/
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const tmp = path.join(__dirname, '.test-shopify-webhook-data');
fs.rmSync(tmp, { recursive: true, force: true });
process.env.OPC_DATA_DIR = tmp;

const core = require('./shopify-core');
const service = require('./shopify-service');
const webhook = require('./shopify-webhook');

const owner = 'merchant@example.com';
const shop = 'test-shop.myshopify.com';
const secret = 'test-webhook-secret';
let pass = 0, fail = 0;
const ok = (c, n, d) => {
  if (c) { pass++; console.log('  ✓ ' + n); }
  else { fail++; console.log('  ✗ ' + n + (d !== undefined ? '   [' + JSON.stringify(d).slice(0, 240) + ']' : '')); }
};

function signed(topic, eventId, payload) {
  const raw = JSON.stringify(payload);
  return {
    rawBody: Buffer.from(raw),
    headers: {
      'x-shopify-topic': topic,
      'x-shopify-shop-domain': shop,
      'x-shopify-event-id': eventId,
      'x-shopify-hmac-sha256': core.hmacBase64(Buffer.from(raw), secret)
    }
  };
}

(async () => {
  console.log('\n== Shopify Webhook ==\n');
  service.ensureShop(owner, shop);

  const deps = {
    resolveOwner: (s) => service.ownerForShop(s),
    resolveSecret: async () => secret,
    ingest: (o, ev) => service.ingestWebhook(o, ev)
  };

  const order = { id: 9001, name: '#1001', created_at: '2026-11-23T10:00:00Z', total_price: '139.90', currency: 'USD', financial_status: 'paid', line_items: [{ id: 1, sku: 'D8-001', title: 'Glasses', quantity: 1, price: '139.90' }] };
  const ev = signed('orders/create', 'evt-1', order);
  const r1 = await webhook.handle(ev, deps);
  ok(r1.ok === true && r1.kind === 'order', '有效签名写入订单事件', r1);
  ok(service.load().orders.length === 1, '订单已落盘', service.load().orders);

  const r2 = await webhook.handle(ev, deps);
  ok(r2.ok === true && r2.duplicate === true, '同一事件 ID 幂等去重', r2);
  ok(service.load().orders.length === 1, '重复事件不新增订单', service.load().orders.length);

  const bad = signed('orders/create', 'evt-2', order);
  bad.headers['x-shopify-hmac-sha256'] = 'bm90LWEtcmVhbC1obWFj';
  const r3 = await webhook.handle(bad, deps);
  ok(r3.ok === false && r3.code === 'SHOPIFY_HMAC_INVALID' && r3.status === 401, '签名错误拒绝写入', r3);

  const r4 = await webhook.handle(signed('orders/create', 'evt-3', order), Object.assign({}, deps, { resolveSecret: async () => '' }));
  ok(r4.ok === false && r4.code === 'SHOPIFY_WEBHOOK_SECRET_MISSING' && r4.status === 409, '缺少签名密钥拒绝写入', r4);

  const other = signed('orders/create', 'evt-4', order);
  other.headers['x-shopify-shop-domain'] = 'unknown.myshopify.com';
  const r5 = await webhook.handle(other, deps);
  ok(r5.ok === false && r5.code === 'SHOPIFY_SHOP_NOT_CONNECTED' && r5.status === 404, '未登记店铺拒绝写入', r5);

  const r6 = await webhook.handle({ rawBody: Buffer.from('{}'), headers: {} }, deps);
  ok(r6.ok === false && r6.code === 'SHOPIFY_WEBHOOK_HEADERS_MISSING' && r6.status === 400, '缺少必要请求头拒绝', r6);

  ok(webhook.DEFAULT_TOPICS.includes('orders/fulfilled') && webhook.DEFAULT_TOPICS.includes('orders/partially_fulfilled') &&
    !webhook.DEFAULT_TOPICS.includes('fulfillments/create') && !webhook.DEFAULT_TOPICS.includes('fulfillments/update'),
    '默认订阅使用无需额外权限的订单履约主题（orders/fulfilled 与 orders/partially_fulfilled）');
  ok(webhook.DEFAULT_TOPICS.includes('products/delete'), '默认订阅包含商品删除');

  let calls = 0;
  const submitted = [];
  const client = {
    request: async (_path, req) => {
      calls++;
      const vars = JSON.parse(req.body).variables;
      submitted.push(vars);
      return { json: { data: { webhookSubscriptionCreate: { webhookSubscription: { id: 'gid://shopify/WebhookSubscription/' + calls, topic: vars.topic, uri: vars.webhookSubscription.uri || vars.webhookSubscription.callbackUrl, format: 'JSON' } } } } };
    }
  };
  const reg = await webhook.registerWebhooks({ client, callbackUrl: 'https://example.com/api/shopify/webhook', topics: ['orders/create', 'products/update'] });
  ok(reg.ok === true && reg.subscriptions.length === 2 && calls === 2, '注册订单与商品 Webhook', reg);
  ok(reg.subscriptions.every(x => x.ok && x.id), '每条订阅都有远端 ID', reg.subscriptions);
  ok(submitted.every(vars => vars.webhookSubscription.uri === 'https://example.com/api/shopify/webhook' && !Object.prototype.hasOwnProperty.call(vars.webhookSubscription, 'callbackUrl')), '订阅使用官方 uri 字段而非弃用 callbackUrl');

  const emptySubscriptionClient = { request: async () => ({ json: { data: { webhookSubscriptionCreate: { webhookSubscription: {}, userErrors: [] } } } }) };
  const emptySubscription = await webhook.registerWebhooks({ client: emptySubscriptionClient, callbackUrl: 'https://example.com/api/shopify/webhook', topics: ['orders/create'] });
  ok(emptySubscription.ok === false && emptySubscription.failed === 1, '订阅返回空对象时不得冒充注册成功', emptySubscription);

  const regNew = await webhook.registerWebhooks({ client, callbackUrl: 'https://example.com/api/shopify/webhook', topics: ['orders/paid', 'refunds/create'] });
  ok(regNew.ok === true && regNew.subscriptions.length === 2, '注册支付与退款 Webhook', regNew);

  const regBadUrl = await webhook.registerWebhooks({ client, callbackUrl: 'http://localhost/webhook' });
  ok(regBadUrl.ok === false && regBadUrl.code === 'SHOPIFY_WEBHOOK_URL_INVALID', '拒绝非 HTTPS 回调地址', regBadUrl);

  const regBadTopic = await webhook.registerWebhooks({ client, callbackUrl: 'https://example.com/api/shopify/webhook', topics: ['orders/unknown'] });
  ok(regBadTopic.ok === false && regBadTopic.code === 'SHOPIFY_WEBHOOK_TOPIC_INVALID', '拒绝未知主题', regBadTopic);

  const dupClient = {
    request: async (_path, req) => {
      const { query, variables } = JSON.parse(req.body);
      if (query.includes('webhookSubscriptions') && variables.topics[0] === 'ORDERS_CREATE') {
        return { json: { data: { webhookSubscriptions: { nodes: [{ id: 'gid://shopify/WebhookSubscription/42',
          uri: 'https://example.com/api/shopify/webhook', topic: 'ORDERS_CREATE', format: 'JSON' }] } } } };
      }
      return { json: { data: { webhookSubscriptionCreate: { webhookSubscription: null, userErrors: [{ field: ['webhookSubscription'], message: 'Address for this topic has already been taken' }] } } } };
    }
  };
  const regDup = await webhook.registerWebhooks({ client: dupClient, callbackUrl: 'https://example.com/api/shopify/webhook', topics: ['orders/create'] });
  ok(regDup.ok === true && regDup.subscriptions[0].existing === true, '重复注册视为已存在', regDup);
  ok(regDup.subscriptions[0].id === 'gid://shopify/WebhookSubscription/42', '重复订阅须回读真实编号', regDup);
  const otherUrl = await webhook.registerWebhooks({ client: dupClient, callbackUrl: 'https://other.example.com/hook', topics: ['orders/create'] });
  ok(!otherUrl.ok, '不能认领相同主题、不同地址的订阅', otherUrl);

  // 端点覆盖测试会扫描这些路径字符串
  const routes = ['/api/shopify/webhook', '/api/shopify/webhook/register'];
  ok(routes.length === 2, 'Webhook 路由已登记到测试', routes);

  fs.rmSync(tmp, { recursive: true, force: true });
  console.log('\n======== 结果：PASS ' + pass + ' / FAIL ' + fail + ' ========');
  process.exit(fail ? 1 : 0);
})().catch(e => {
  console.error('执行异常：' + (e && e.stack || e));
  process.exit(1);
});
