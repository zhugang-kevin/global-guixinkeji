'use strict';

function fail(code, message) {
  const error = new Error(message);
  error.code = code;
  throw error;
}

function parseAmountToCents(value) {
  const text = String(value == null ? '' : value).trim();
  if (!/^-?\d+(?:\.\d{1,2})?$/.test(text)) fail('MONEY_INVALID', 'invalid money amount: ' + text);
  const negative = text.startsWith('-');
  const unsigned = negative ? text.slice(1) : text;
  const parts = unsigned.split('.');
  const whole = Number(parts[0]);
  const fraction = Number((parts[1] || '').padEnd(2, '0'));
  const cents = whole * 100 + fraction;
  if (!Number.isSafeInteger(cents)) fail('MONEY_INVALID', 'amount exceeds exact integer range');
  return negative ? -cents : cents;
}

function formatCents(cents) {
  const n = Number(cents) || 0;
  const sign = n < 0 ? '-' : '';
  const abs = Math.abs(n);
  return sign + Math.floor(abs / 100) + '.' + String(abs % 100).padStart(2, '0');
}

function money(order, key) {
  const set = order && order[key];
  const shopMoney = set && set.shopMoney;
  if (!shopMoney) return { cents: 0, currency: null };
  return {
    cents: parseAmountToCents(shopMoney.amount),
    currency: String(shopMoney.currencyCode || '').trim() || null
  };
}

function emptyBucket(currency) {
  return {
    currency,
    orderCount: 0,
    grossSalesCents: 0,
    productSalesCents: 0,
    discountsCents: 0,
    shippingCents: 0,
    taxCents: 0,
    refundsCents: 0,
    netSalesCents: 0,
    netReceiptsCents: 0,
    ordersWithRefunds: 0,
    fulfilledOrders: 0,
    partiallyFulfilledOrders: 0,
    unfulfilledOrders: 0,
    financialStatuses: {},
    fulfillmentStatuses: {}
  };
}

function countStatus(target, key) {
  const value = String(key || 'UNKNOWN');
  target[value] = (target[value] || 0) + 1;
}

function aggregateOrders(orders, period) {
  if (!Array.isArray(orders)) fail('ORDERS_REQUIRED', 'orders must be an array');
  const p = period || {};
  if (!p.start || !p.end) fail('PERIOD_REQUIRED', 'period start and end are required');
  const startMs = Date.parse(p.start);
  const endMs = Date.parse(p.end);
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || startMs >= endMs) fail('PERIOD_INVALID', 'period is invalid');
  const buckets = new Map();
  const dataQualityIssues = [];
  const seen = new Set();
  let includedOrderCount = 0;

  for (const order of orders) {
    if (order && (order.test || order.cancelledAt)) continue;
    const createdAt = Date.parse(order && order.createdAt);
    if (!Number.isFinite(createdAt)) {
      dataQualityIssues.push('order missing valid createdAt: ' + String(order && order.id));
      continue;
    }
    if (createdAt < startMs || createdAt >= endMs) continue;
    if (!order.id || seen.has(order.id)) {
      dataQualityIssues.push('missing or duplicate order id');
      continue;
    }
    seen.add(order.id);
    // currentTotalPriceSet may already reflect returns. Never subtract a refund from it.
    const total = money(order, 'totalPriceSet');
    const currency = total.currency;
    if (!currency) {
      dataQualityIssues.push('order missing shop currency or original total: ' + String(order.id));
      continue;
    }
    const amounts = ['currentTotalPriceSet', 'currentSubtotalPriceSet', 'currentTotalDiscountsSet',
      'totalShippingPriceSet', 'currentTotalTaxSet', 'totalRefundedSet'].map(key => money(order, key));
    const receipts = money(order, 'netPaymentSet');
    if (amounts.some(x => x.currency !== currency) || (receipts.currency && receipts.currency !== currency)) {
      dataQualityIssues.push('incomplete or mixed currency: ' + String(order.id));
      continue;
    }
    if (!buckets.has(currency)) buckets.set(currency, emptyBucket(currency));
    const bucket = buckets.get(currency);
    bucket.orderCount += 1;
    includedOrderCount += 1;
    bucket.grossSalesCents += total.cents;
    const [, products, discounts, shipping, tax, refunded] = amounts;
    bucket.productSalesCents += products.cents;
    bucket.discountsCents += discounts.cents;
    bucket.shippingCents += shipping.cents;
    bucket.taxCents += tax.cents;
    const refunds = refunded.cents;
    if (!receipts.currency) {
      bucket.netReceiptsCents = null;
      dataQualityIssues.push('net payment missing: ' + String(order.id));
    } else if (bucket.netReceiptsCents !== null) bucket.netReceiptsCents += receipts.cents;
    bucket.refundsCents += refunds;
    if (refunds > 0) bucket.ordersWithRefunds += 1;
    countStatus(bucket.financialStatuses, order.displayFinancialStatus);
    countStatus(bucket.fulfillmentStatuses, order.displayFulfillmentStatus);
    const fulfillmentStatus = String(order.displayFulfillmentStatus || '').toUpperCase();
    if (fulfillmentStatus === 'FULFILLED') bucket.fulfilledOrders += 1;
    else if (fulfillmentStatus === 'PARTIALLY_FULFILLED') bucket.partiallyFulfilledOrders += 1;
    else bucket.unfulfilledOrders += 1;
  }

  const currencies = Array.from(buckets.values()).map((bucket) => {
    const net = bucket.grossSalesCents - bucket.refundsCents;
    return Object.assign({}, bucket, {
      grossSales: formatCents(bucket.grossSalesCents),
      productSales: formatCents(bucket.productSalesCents),
      discounts: formatCents(bucket.discountsCents),
      shipping: formatCents(bucket.shippingCents),
      tax: formatCents(bucket.taxCents),
      refunds: formatCents(bucket.refundsCents),
      netSales: formatCents(net),
      netSalesCents: net,
      netReceipts: bucket.netReceiptsCents === null ? null : formatCents(bucket.netReceiptsCents),
      grossAov: bucket.orderCount ? formatCents(Math.round(bucket.grossSalesCents / bucket.orderCount)) : '0.00',
      netAov: bucket.orderCount ? formatCents(Math.round(net / bucket.orderCount)) : '0.00'
    });
  }).sort((a, b) => a.currency.localeCompare(b.currency));

  return {
    period: { start: new Date(startMs).toISOString(), end: new Date(endMs).toISOString() },
    dataStatus: dataQualityIssues.length ? 'INCOMPLETE' : includedOrderCount ? 'ORDERS_PRESENT' : 'NO_ORDERS',
    orderCount: includedOrderCount,
    currencies,
    dataQualityIssues
  };
}

function renderMarkdown(report) {
  const lines = [];
  lines.push('# DORJEA finance weekly');
  lines.push('');
  lines.push('- Generated: `' + report.generatedAt + '`');
  lines.push('- Shop: `' + report.shop + '`');
  if (report.shopCurrency) lines.push('- Shop currency: `' + report.shopCurrency + '`');
  if (report.localDate) lines.push('- Local report date: `' + report.localDate + '`');
  lines.push('- Period: `' + report.period.start + '` → `' + report.period.end + '`');
  lines.push('- Data status: `' + report.dataStatus + '`');
  lines.push('- COGS: `NOT_AVAILABLE`');
  lines.push('- Expenses: `NOT_AVAILABLE`');
  lines.push('- Gross margin / net profit: `NOT_AVAILABLE`');
  lines.push('');
  if (report.dataQualityIssues.length) {
    lines.push('## Data quality — incomplete, do not use as a period total');
    report.dataQualityIssues.forEach(issue => lines.push('- ' + issue));
    lines.push('');
  }
  if (!report.currencies.length) {
    lines.push(report.dataStatus === 'NO_ORDERS' ? 'No orders eligible after removing tests and cancellations. No revenue or profit is reported.' : 'No reliable total available.');
    return lines.join('\n') + '\n';
  }
  lines.push('| Currency | Orders | Original total | Discounts | Shipping | Tax | Refunds | Total less refunds | Net payments | Original AOV | After refund AOV |');
  lines.push('| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |');
  for (const c of report.currencies) {
    lines.push('| ' + [c.currency, c.orderCount, c.grossSales, c.discounts, c.shipping, c.tax, c.refunds, c.netSales, c.netReceipts ?? '—', c.grossAov, c.netAov].join(' | ') + ' |');
  }
  lines.push('');
  lines.push('## Fulfillment');
  for (const c of report.currencies) {
    lines.push('- ' + c.currency + ': fulfilled `' + c.fulfilledOrders + '`, partially fulfilled `' + c.partiallyFulfilledOrders + '`, unfulfilled `' + c.unfulfilledOrders + '`');
  }
  lines.push('');
  lines.push('## Limits');
  lines.push('- Cohort by order creation date, excluding cancelled/test orders. Amounts include tax and shipping. These are not Shopify Analytics net product sales or settlement amounts.');
  lines.push('- COGS, operating expenses, refund fees, payment fees and shipping cost are not in this report.');
  lines.push('- No gross margin or net profit is claimed.');
  return lines.join('\n') + '\n';
}

function buildReport(input) {
  const i = input || {};
  if (!i.shop) fail('SHOP_REQUIRED', 'shop is required');
  const generatedAt = i.generatedAt || new Date().toISOString();
  const aggregated = aggregateOrders(i.orders, { start: i.periodStart, end: i.periodEnd });
  if (i.truncated) {
    aggregated.dataQualityIssues.push('PAGE_LIMIT_REACHED: the scan did not cover the requested period.');
    aggregated.dataStatus = 'INCOMPLETE';
  }
  const report = Object.assign({
    schema: 'dorjea.finance-weekly.v2',
    basis: 'created order cohort; grossSales=totalPriceSet; netSales=totalPriceSet minus totalRefundedSet; netReceipts=netPaymentSet',
    generatedAt,
    shop: String(i.shop),
    shopCurrency: i.shopCurrency ? String(i.shopCurrency) : null,
    localDate: i.localDate || null,
    currencySource: 'shopMoney',
    cogsStatus: 'NOT_AVAILABLE',
    expensesStatus: 'NOT_AVAILABLE',
    grossMarginStatus: 'NOT_AVAILABLE',
    netProfitStatus: 'NOT_AVAILABLE'
  }, aggregated);
  report.markdown = renderMarkdown(report);
  return report;
}

module.exports = { parseAmountToCents, formatCents, aggregateOrders, buildReport, renderMarkdown };
