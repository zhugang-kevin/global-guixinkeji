'use strict';

const assert = require('assert');
const { parseAmountToCents, formatCents, aggregateOrders, buildReport } = require('../agents/lib/finance-weekly');

let pass = 0;
let fail = 0;
function ok(name, fn) {
  try {
    fn();
    pass += 1;
    console.log('  PASS ' + name);
  } catch (error) {
    fail += 1;
    console.error('  FAIL ' + name + ': ' + error.message);
  }
}

function money(amount, currency) {
  return { shopMoney: { amount: String(amount), currencyCode: currency || 'TWD' } };
}

function order(overrides) {
  const o = overrides || {};
  return {
    id: o.id || 'gid://shopify/Order/1',
    createdAt: o.createdAt || '2026-11-26T10:00:00.000Z',
    displayFinancialStatus: o.financial || 'PAID',
    displayFulfillmentStatus: o.fulfillment || 'UNFULFILLED',
    totalPriceSet: money(o.total == null ? '1000.00' : o.total),
    currentTotalPriceSet: money((Number(o.total ?? 1000) - Number(o.refunds ?? 0)).toFixed(2)),
    netPaymentSet: money((Number(o.total ?? 1000) - Number(o.refunds ?? 0)).toFixed(2)),
    currentSubtotalPriceSet: money(o.subtotal == null ? '900.00' : o.subtotal),
    currentTotalTaxSet: money(o.tax == null ? '0.00' : o.tax),
    currentTotalDiscountsSet: money(o.discounts == null ? '0.00' : o.discounts),
    totalShippingPriceSet: money(o.shipping == null ? '0.00' : o.shipping),
    totalRefundedSet: money(o.refunds == null ? '0.00' : o.refunds)
  };
}

const period = { start: '2026-11-25T00:00:00.000Z', end: '2026-12-02T00:00:00.000Z' };

console.log('[A. Money helpers]');
ok('parses and formats money exactly', () => {
  assert.strictEqual(parseAmountToCents('1234.56'), 123456);
  assert.strictEqual(parseAmountToCents('0.05'), 5);
  assert.strictEqual(formatCents(123456), '1234.56');
  assert.strictEqual(formatCents(5), '0.05');
});

console.log('[B. Empty week]');
ok('empty week is NO_ORDERS with zero revenue and no fake margin', () => {
  const report = buildReport({ shop: 'n6x12s-7p.myshopify.com', generatedAt: '2026-12-02T00:00:00.000Z', periodStart: period.start, periodEnd: period.end, orders: [] });
  assert.strictEqual(report.dataStatus, 'NO_ORDERS');
  assert.strictEqual(report.orderCount, 0);
  assert.strictEqual(report.currencies.length, 0);
  assert.strictEqual(report.cogsStatus, 'NOT_AVAILABLE');
  assert.strictEqual(report.grossMarginStatus, 'NOT_AVAILABLE');
  assert(report.markdown.includes('No orders'));
});

console.log('[C. TWD aggregation]');
ok('aggregates gross, discounts, shipping, tax, refunds and net sales', () => {
  const report = buildReport({
    shop: 'n6x12s-7p.myshopify.com',
    generatedAt: '2026-12-02T00:00:00.000Z',
    periodStart: period.start,
    periodEnd: period.end,
    orders: [
      order({ id: '1', total: '1000.00', subtotal: '900.00', discounts: '50.00', shipping: '60.00', tax: '40.00', refunds: '100.00', fulfillment: 'FULFILLED' }),
      order({ id: '2', createdAt: '2026-11-27T10:00:00.000Z', total: '500.00', subtotal: '450.00', shipping: '30.00', tax: '20.00', refunds: '0.00', fulfillment: 'UNFULFILLED' })
    ]
  });
  assert.strictEqual(report.dataStatus, 'ORDERS_PRESENT');
  assert.strictEqual(report.orderCount, 2);
  assert.strictEqual(report.currencies.length, 1);
  const twd = report.currencies[0];
  assert.strictEqual(twd.currency, 'TWD');
  assert.strictEqual(twd.grossSales, '1500.00');
  assert.strictEqual(twd.productSales, '1350.00');
  assert.strictEqual(twd.discounts, '50.00');
  assert.strictEqual(twd.shipping, '90.00');
  assert.strictEqual(twd.tax, '60.00');
  assert.strictEqual(twd.refunds, '100.00');
  assert.strictEqual(twd.netSales, '1400.00');
  assert.strictEqual(twd.grossAov, '750.00');
  assert.strictEqual(twd.netAov, '700.00');
  assert.strictEqual(twd.fulfilledOrders, 1);
  assert.strictEqual(twd.unfulfilledOrders, 1);
  assert.strictEqual(report.cogsStatus, 'NOT_AVAILABLE');
  assert.strictEqual(report.netProfitStatus, 'NOT_AVAILABLE');
});

ok('ignores orders outside the period', () => {
  const report = buildReport({
    shop: 'n6x12s-7p.myshopify.com',
    generatedAt: '2026-12-02T00:00:00.000Z',
    periodStart: period.start,
    periodEnd: period.end,
    orders: [order({ id: 'old', createdAt: '2026-11-24T10:00:00.000Z' })]
  });
  assert.strictEqual(report.dataStatus, 'NO_ORDERS');
});

console.log('[D. Currency separation]');
ok('never mixes TWD and USD', () => {
  const report = buildReport({
    shop: 'n6x12s-7p.myshopify.com',
    generatedAt: '2026-12-02T00:00:00.000Z',
    periodStart: period.start,
    periodEnd: period.end,
    orders: [
      order({ id: 'twd', total: '1000.00' }),
      order({ id: 'usd', total: '50.00' })
    ]
  });
  const usdOrder = order({ id: 'usd', total: '50.00' });
  for (const key of Object.keys(usdOrder).filter(k => k.endsWith('Set'))) usdOrder[key].shopMoney.currencyCode = 'USD';
  report.currencies = aggregateOrders([order({ id: 'twd', total: '1000.00' }), usdOrder], period).currencies;
  assert.strictEqual(report.currencies.length, 2);
  const usd = report.currencies.find((c) => c.currency === 'USD');
  assert.strictEqual(usd.grossSales, '50.00');
});

console.log('[E. Data quality]');
ok('flags missing currency instead of guessing', () => {
  const bad = order({ id: 'bad' });
  bad.currentTotalPriceSet = { shopMoney: { amount: '100.00', currencyCode: '' } };
  bad.totalPriceSet = bad.currentTotalPriceSet;
  const result = aggregateOrders([bad], period);
  assert.strictEqual(result.orderCount, 0);
  assert(result.dataQualityIssues.some((x) => x.includes('missing shop currency')));
});

console.log('==========================================================');
console.log('Finance weekly: PASS ' + pass + ' / FAIL ' + fail);
if (fail) process.exitCode = 1;
