'use strict';

const fs = require('fs');
const path = require('path');
const { requireDorjeaShop } = require('./lib/dorjea-shop');
const { createClient } = require('../server/shopify-client');
const { buildReport } = require('../agents/lib/finance-weekly');

const ROOT = path.resolve(__dirname, '..');
const SHOP = requireDorjeaShop(process.env);
const token = String(process.env.SHOPIFY_ACCESS_TOKEN || '').trim();
if (!token) {
  console.error('SHOPIFY_ACCESS_TOKEN is missing');
  process.exit(2);
}

const ORDER_QUERY = `
query FinanceOrders($cursor: String) {
  orders(first: 250, after: $cursor, sortKey: CREATED_AT, reverse: true) {
    pageInfo { hasNextPage endCursor }
    nodes {
      id
      name
      createdAt
      displayFinancialStatus
      displayFulfillmentStatus
      currentTotalPriceSet { shopMoney { amount currencyCode } }
      currentSubtotalPriceSet { shopMoney { amount currencyCode } }
      currentTotalTaxSet { shopMoney { amount currencyCode } }
      currentTotalDiscountsSet { shopMoney { amount currencyCode } }
      totalShippingPriceSet { shopMoney { amount currencyCode } }
      totalRefundedSet { shopMoney { amount currencyCode } }
      netPaymentSet { shopMoney { amount currencyCode } }
      fulfillments(first: 5) { id status }
    }
  }
}`;

async function fetchOrders(client, periodStart) {
  const orders = [];
  let cursor = null;
  let pages = 0;
  let truncated = false;
  while (pages < 5) {
    pages += 1;
    const response = await client.request('/graphql.json', {
      method: 'POST',
      body: JSON.stringify({ query: ORDER_QUERY, variables: { cursor } })
    });
    const json = response && response.json;
    if (!json || json.errors) {
      const error = new Error('Shopify orders query failed');
      error.details = json && json.errors;
      throw error;
    }
    const payload = json.data && json.data.orders;
    const nodes = (payload && payload.nodes) || [];
    orders.push(...nodes);
    const oldest = nodes.length ? nodes[nodes.length - 1].createdAt : null;
    if (oldest && Date.parse(oldest) < Date.parse(periodStart)) break;
    if (!payload || !payload.pageInfo || !payload.pageInfo.hasNextPage) break;
    cursor = payload.pageInfo.endCursor;
    if (pages === 5) truncated = true;
  }
  return { orders, truncated };
}

(async () => {
  const client = createClient({ shopDomain: SHOP, accessToken: token });
  const shopResponse = await client.request('/graphql.json', {
    method: 'POST',
    body: JSON.stringify({ query: '{ shop { currencyCode } }' })
  });
  const shopCurrency = shopResponse && shopResponse.json && shopResponse.json.data && shopResponse.json.data.shop && shopResponse.json.data.shop.currencyCode;
  const end = new Date();
  const start = new Date(end.getTime() - 7 * 24 * 60 * 60 * 1000);
  const localDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' }).format(end);
  const fetched = await fetchOrders(client, start.toISOString());
  const report = buildReport({
    shop: SHOP,
    generatedAt: end.toISOString(),
    shopCurrency,
    localDate,
    periodStart: start.toISOString(),
    periodEnd: end.toISOString(),
    orders: fetched.orders
  });
  if (fetched.truncated) report.dataQualityIssues.push('PAGE_LIMIT_REACHED: more than 1250 recent orders were not scanned');
  report.source = { ordersScanned: fetched.orders.length, pageLimit: 5, pageSize: 250 };
  const date = localDate;
  const outDir = path.join(ROOT, 'docs', '_evidence');
  fs.mkdirSync(outDir, { recursive: true });
  const jsonPath = path.join(outDir, 'finance-weekly-' + date + '.json');
  const mdPath = path.join(outDir, 'finance-weekly-' + date + '.md');
  fs.writeFileSync(jsonPath, JSON.stringify(report, null, 2) + '\n');
  fs.writeFileSync(mdPath, report.markdown);
  console.log(JSON.stringify({
    ok: true,
    dataStatus: report.dataStatus,
    period: report.period,
    orderCount: report.orderCount,
    currencies: report.currencies.map((c) => ({ currency: c.currency, grossSales: c.grossSales, netSales: c.netSales, refunds: c.refunds })),
    cogsStatus: report.cogsStatus,
    grossMarginStatus: report.grossMarginStatus,
    jsonPath,
    mdPath
  }, null, 2));
})().catch((error) => {
  console.error(JSON.stringify({ ok: false, code: error.code || null, message: String(error.message || error), details: error.details || null }, null, 2));
  process.exit(1);
});
