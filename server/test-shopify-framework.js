'use strict';
/* Shopify connector framework test: mock Shopify API + HMAC + owner isolation + idempotency.
   No real Shopify network calls, no real merchant credentials. */
const fs = require('fs');
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const os = require('os');

const TMP = path.join(__dirname, '.test-shopify-data');
fs.rmSync(TMP, { recursive: true, force: true });
fs.mkdirSync(TMP, { recursive: true });
process.env.OPC_DATA_DIR = TMP;

const core = require('./shopify-core');
const { createClient } = require('./shopify-client');
const svc = require('./shopify-service');

let pass = 0, fail = 0;
function ok(cond, name, detail) {
  if (cond) { pass++; console.log('  ✅ ' + name); }
  else { fail++; console.log('  ❌ ' + name + (detail === undefined ? '' : ' → ' + JSON.stringify(detail))); }
}

function json(res, code, body, headers) {
  res.writeHead(code, Object.assign({ 'Content-Type': 'application/json' }, headers || {}));
  res.end(JSON.stringify(body));
}

(async () => {
  let rateHits = 0;
  const server = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://127.0.0.1');
    if (req.method === 'POST' && u.pathname === '/admin/api/2026-10/graphql.json') {
      let raw = '';
      req.on('data', c => { raw += c.toString(); });
      req.on('end', () => {
        let payload = {};
        try { payload = JSON.parse(raw || '{}'); } catch (_) {}
        const query = String(payload.query || '');
        const vars = payload.variables || {};
        if (query.includes('GuixinOrders')) {
          const nodes = vars.after === 'cursor-1'
            ? [{ id: 'gid://shopify/Order/1003', legacyResourceId: '1003', name: '#1003', totalPriceSet: { shopMoney: { amount: '1.00', currencyCode: 'USD' } }, lineItems: { nodes: [] } }]
            : [
              { id: 'gid://shopify/Order/1001', legacyResourceId: '1001', name: '#1001', createdAt: '2026-11-20T01:02:03Z', currencyCode: 'USD', totalPriceSet: { shopMoney: { amount: '19.90', currencyCode: 'USD' } }, displayFinancialStatus: 'PAID', displayFulfillmentStatus: null, email: 'a@example.com', lineItems: { nodes: [{ id: 'gid://shopify/LineItem/1', sku: 'SKU-A', title: 'A', quantity: 2, originalUnitPriceSet: { shopMoney: { amount: '9.95', currencyCode: 'USD' } } }] } },
              { id: 'gid://shopify/Order/1002', legacyResourceId: '1002', name: '#1002', createdAt: '2026-11-20T02:02:03Z', currencyCode: 'USD', totalPriceSet: { shopMoney: { amount: '5.00', currencyCode: 'USD' } }, displayFinancialStatus: 'PENDING', lineItems: { nodes: [] } }
            ];
          const last = vars.after !== 'cursor-1';
          return json(res, 200, { data: { orders: { nodes, pageInfo: { hasNextPage: last, endCursor: last ? 'cursor-1' : null } } } });
        }
        if (query.includes('GuixinProducts')) {
          return json(res, 200, { data: { products: { nodes: [
            { id: 'gid://shopify/Product/2001', legacyResourceId: '2001', title: 'Product A', handle: 'product-a', status: 'ACTIVE', updatedAt: '2026-11-20T00:00:00Z', variants: { nodes: [{ id: 'gid://shopify/ProductVariant/21', sku: 'SKU-A', price: '9.95', inventoryQuantity: 5 }] } },
            { id: 'gid://shopify/Product/2002', legacyResourceId: '2002', title: 'Product B', handle: 'product-b', status: 'DRAFT', updatedAt: '2026-11-20T00:00:00Z', variants: { nodes: [] } }
          ], pageInfo: { hasNextPage: false, endCursor: null } } } });
        }
        return json(res, 200, { data: {} });
      });
      return;
    }
    if (u.pathname === '/admin/api/2026-10/orders.json' && !u.searchParams.get('page_info')) {
      return json(res, 200, { orders: [
        { id: 1001, name: '#1001', created_at: '2026-11-20T01:02:03Z', currency: 'USD', total_price: '19.90', financial_status: 'paid', fulfillment_status: null, email: 'a@example.com', line_items: [{ id: 1, sku: 'SKU-A', title: 'A', quantity: 2, price: '9.95' }] },
        { id: 1002, name: '#1002', created_at: '2026-11-20T02:02:03Z', currency: 'USD', total_price: '5.00', financial_status: 'pending', line_items: [] }
      ] }, { Link: '<http://127.0.0.1:' + server.address().port + '/admin/api/2026-10/orders.json?page_info=next>; rel="next"' });
    }
    if (u.pathname === '/admin/api/2026-10/orders.json' && u.searchParams.get('page_info') === 'next') {
      return json(res, 200, { orders: [{ id: 1003, name: '#1003', total_price: '1.00', line_items: [] }] });
    }
    if (u.pathname === '/admin/api/2026-10/products.json') {
      return json(res, 200, { products: [
        { id: 2001, title: 'Product A', handle: 'product-a', status: 'active', updated_at: '2026-11-20T00:00:00Z', variants: [{ id: 21, sku: 'SKU-A', price: '9.95', inventory_quantity: 5 }] },
        { id: 2002, title: 'Product B', handle: 'product-b', status: 'draft', updated_at: '2026-11-20T00:00:00Z', variants: [] }
      ] });
    }
    if (u.pathname === '/admin/api/2026-10/rate') {
      rateHits++;
      if (rateHits === 1) return json(res, 429, { errors: 'rate limited' }, { 'Retry-After': '0' });
      return json(res, 200, { ok: true });
    }
    return json(res, 404, { errors: 'not found' });
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  const baseUrl = 'http://127.0.0.1:' + port;
  const owner = 'merchant@example.com';

  console.log('\n[1] HMAC 验签');
  const secret = 'whsec_test';
  const body = JSON.stringify({ id: 1001 });
  const good = crypto.createHmac('sha256', secret).update(body).digest('base64');
  ok(core.verifyWebhook(body, good, secret).ok === true, '正确 HMAC 通过');
  ok(core.verifyWebhook(body, good.slice(0, -1) + 'x', secret).ok === false, '错误 HMAC 被拒');
  ok(core.verifyWebhook(body, '', secret).code === 'SHOPIFY_HMAC_MISSING', '缺 HMAC 被拒');

  console.log('\n[2] 未配置拒绝');
  let code = '';
  try { createClient({ shopDomain: 'test.myshopify.com' }); } catch (e) { code = e.code; }
  ok(code === 'SHOPIFY_NOT_CONFIGURED', '缺商家 Token 直接拒绝', code);

  console.log('\n[3] 分页 + 同步 + owner 隔离');
  const client = createClient({ shopDomain: 'test.myshopify.com', accessToken: 'tok_test', baseUrl, maxRetries: 1, sleep: () => Promise.resolve() });
  const c = svc.connect(owner, { shopDomain: 'test.myshopify.com', credentialRef: 'vault:shopify:test', scopes: ['read_orders', 'read_products'] });
  ok(c.ok && c.connection.status === 'framework-ready', '登记 connection，不落明文 Token');
  ok(!JSON.stringify(svc.load()).includes('tok_test'), '存储中没有明文 Access Token');
  const r = await svc.sync(owner, { client });
  ok(r.ok && r.orders === 3 && r.products === 2, '分页同步 3 单 2 品', r);
  const s1 = svc.status(owner);
  const s2 = svc.status('other@example.com');
  ok(s1.orders === 3 && s1.products === 2, '本商家数据可见');
  ok(s2.orders === 0 && s2.products === 0, '其他商家看不到');

  console.log('\n[4] Webhook 去重与幂等');
  const ev = { shopDomain: 'test.myshopify.com', topic: 'orders/create', eventId: 'evt-1', payload: { id: 9001, name: '#9001', total_price: '7.00', line_items: [] } };
  const a = svc.ingestWebhook(owner, ev);
  const b = svc.ingestWebhook(owner, ev);
  ok(a.ok && a.duplicate === false && a.action === 'created', '首次事件创建订单');
  ok(b.ok && b.duplicate === true, '重复 eventId 不重复写');
  const s3 = svc.status(owner);
  ok(s3.orders === 4, '重复事件后订单仍只加 1', s3.orders);

  console.log('\n[5] 429 重试');
  const order = { id: 'gid://shopify/Order/44', displayFinancialStatus: 'PARTIALLY_REFUNDED',
    displayFulfillmentStatus: 'FULFILLED', totalRefundedSet: { shopMoney: { amount: '4.20' } },
    refunds: [{ id: 'gid://shopify/Refund/91' }], lineItems: { nodes: [] } };
  let sent, response = { data: { orders: { nodes: [order], pageInfo: { hasNextPage: false } } } };
  const graphql = createClient({ shopDomain: 'test.myshopify.com', accessToken: 'test', fetchImpl: async (url, init) => {
    sent = JSON.parse(init.body);
    return { status: 200, text: async () => JSON.stringify(response) };
  } });
  const [row] = await graphql.listOrders();
  ok(sent.query.includes('displayFinancialStatus') && sent.query.includes('displayFulfillmentStatus') &&
    !/\b(financialStatus|fulfillmentStatus)\b/.test(sent.query) && sent.variables.first <= 20 &&
    row.financial_status === 'partially_refunded' && row.fulfillment_status === 'fulfilled' &&
    row.total_refunded === '4.20' && row.refund_ids?.[0] === '91', '2026-10 订单字段、金额与退款去重 ID');
  response = { errors: [{ extensions: { code: 'ACCESS_DENIED' } }], data: { orders: null } };
  const denied = await graphql.listOrders().catch(e => e);
  ok(denied.code === 'SHOPIFY_GRAPHQL_FAILED', '未获订单读取权限不能显示零订单成功');
  response = { data: { products: { nodes: [], pageInfo: { hasNextPage: true, endCursor: 'stuck' } } } };
  const since = new Date(Date.now() - 300000).toISOString();
  const stuck = await graphql.listProducts({ updatedAtMin: since }).catch(e => e);
  ok(sent.variables.query?.includes(since) && sent.query.includes('query: $query'), '商品复查使用增量窗口，不反复下载全店');
  ok(stuck.code === 'SHOPIFY_GRAPHQL_FAILED', '游标异常不能冒充全量导入完成');
  const rr = await client.request('/rate');
  ok(rr.status === 200 && rateHits >= 2, '429 后按 Retry-After 重试成功', { rateHits });

  const schedule = [], waits = [];
  let calls = 0;
  const network = createClient({ shopDomain: 'test.myshopify.com', accessToken: 'test', maxRetries: 2,
    sleep: async ms => waits.push(ms), fetchImpl: async () => {
      calls++;
      const [status, json] = schedule.shift();
      return { status, headers: { get: () => null }, text: async () => JSON.stringify(json) };
    } });
  const send = query => network.request('/graphql.json', { method: 'POST', body: JSON.stringify({ query }) });
  schedule.push([503, {}], [200, { data: {} }]);
  const uncertain = await send('mutation NewDraft { productCreate { userErrors { message } } }').catch(e => e);
  ok(uncertain.code === 'SHOPIFY_HTTP_ERROR' && calls === 1, '503 未知写入结果不得自动重复创建草稿');
  schedule.length = calls = waits.length = 0;
  const throttled = { errors: [{ extensions: { code: 'THROTTLED' } }],
    extensions: { cost: { requestedQueryCost: 200, throttleStatus: { currentlyAvailable: 50, restoreRate: 100 } } } };
  schedule.push([503, {}], [200, throttled], [200, { data: { shop: { name: 'Fixture' } } }]);
  const resumed = await network.graphql('query Shop { shop { name } }').catch(e => e);
  ok(resumed.shop?.name === 'Fixture' && calls === 3 && waits[0] >= 500 && waits[1] >= 1500,
    '只读查询同时支持服务短暂不可用与 HTTP 200 速率限制，按成本恢复速度退避');
  schedule.length = calls = waits.length = 0;
  schedule.push([200, throttled], [200, throttled], [200, throttled]);
  const limited = await network.graphql('query Shop { shop { name } }').catch(e => e);
  ok(limited.code === 'SHOPIFY_RATE_LIMITED' && calls === 3 && waits.length === 2, '限流重试有上限，最后不空等');

  console.log('\n[6] 金额与字段归一化');
  const o = core.normalizeOrder({ id: 1, total_price: '19.90', line_items: [{ price: '9.95', quantity: 2 }] });
  ok(o.totalPrice === '19.90' && o.items[0].price === '9.95' && o.items[0].quantity === 2, '金额保留字符串，不被浮点污染');
  const bad = core.normalizeOrder({ id: 2, total_price: 'abc' });
  ok(bad.totalPrice === null, '非法金额不静默转 0');

  console.log('\n结果：PASS ' + pass + ' / FAIL ' + fail);
  if (server.closeAllConnections) server.closeAllConnections();
  await new Promise(r => server.close(r));
  await new Promise(r => setTimeout(r, 50));
  fs.rmSync(TMP, { recursive: true, force: true });
  process.exitCode = fail ? 1 : 0;
})().catch(e => { console.error(e); process.exit(1); });
