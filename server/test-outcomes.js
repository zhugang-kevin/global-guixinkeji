'use strict';
require('./test-setup');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const { createSandbox, makeEvent } = require('./mini-dom');
const read = file => fs.readFileSync(path.resolve(__dirname, '..', file), 'utf8');
const outcomes = () => require('../app/js/outcomes');
const audit = () => require('../tools/dorjea-storefront-check');
const weekly = require('../agents/lib/finance-weekly');
const money = amount => ({ shopMoney: { amount: String(amount), currencyCode: 'TWD' } });
const order = { id: '1', createdAt: '2026-12-01T10:00:00Z', currentTotalPriceSet: money(90),
  totalPriceSet: money(100), totalRefundedSet: money(10), netPaymentSet: money(90),
  currentSubtotalPriceSet: money(80), currentTotalTaxSet: money(5), currentTotalDiscountsSet: money(2), totalShippingPriceSet: money(5) };
const week = { shop: 'demo.myshopify.com', periodStart: '2026-12-01', periodEnd: '2026-12-08' };

test('weekly: refunded orders use original total and actual net receipts, not current total less a second refund', () => {
  const report = weekly.buildReport({ ...week, orders: [order, { ...order, id: '2', test: true }, { ...order, id: '3', cancelledAt: '2026-12-03' }] });
  assert.equal(report.orderCount, 1);
  assert.equal(report.currencies[0].grossSales, '100.00');
  assert.equal(report.currencies[0].netSales, '90.00');
  assert.equal(report.currencies[0].netReceipts, '90.00');
  assert.equal(report.netProfitStatus, 'NOT_AVAILABLE');
  const unpaid = weekly.buildReport({ ...week, orders: [{ ...order, netPaymentSet: money(0) }] });
  assert.equal(unpaid.currencies[0].netReceipts, '0.00');
  assert.match(read('tools/dorjea-finance-weekly.js'), /\btotalPriceSet\s*\{/);
});
test('weekly: missing scan, incomplete page, mixed amounts and repeated order IDs are not complete sales reports', () => {
  assert.throws(() => weekly.buildReport(week));
  const broken = weekly.buildReport({ ...week, orders: [], truncated: true });
  assert.equal(broken.dataStatus, 'INCOMPLETE');
  assert.match(broken.markdown, /PAGE_LIMIT_REACHED/);
  const mismatch = { ...order, id: 'bad', totalRefundedSet: { shopMoney: { currencyCode: 'USD', amount: '12' } } };
  const result = weekly.buildReport({ ...week, orders: [order, order, mismatch] });
  assert.equal(result.orderCount, 1);
  assert.equal(result.dataStatus, 'INCOMPLETE');
  assert.ok(result.dataQualityIssues.length >= 2);
});
test('weekly: absent original price with confirmed net receipt never reconstructs a gross from current total', () => {
  const report = weekly.buildReport({ ...week, orders: [{ ...order, totalPriceSet: null }] });
  assert.equal(report.dataStatus, 'INCOMPLETE');
  assert.notEqual(report.currencies[0]?.netSales, '80.00');
});
test('live check extracts only public business evidence and counts independently of markup ordering', () => {
  const h = '<script>Shopify.theme = {"id":22,"schema_version":"2.0.6"}</script><main><h1>Incense</h1>' +
    '<p>0 products</p><a href="/collections/all">Continue shopping</a><form action="/contact#Form-{{ section.id }}">' +
    '<input name="contact[email]" value="private@example.com"></form></main>';
  const r = audit().inspect('/collections/all', 200, h);
  assert.equal(r.theme.version, '2.0.6');
  assert.equal(r.products, 0);
  assert.equal(r.unresolvedForm, true);
  assert.equal(r.emptyLoop, true);
  assert.doesNotMatch(JSON.stringify(r), /private@example/);
  assert.equal(audit().inspect('/collections/all', 503, h).products, undefined);
});
test('storefront read model distinguishes unobservable, contradictory, prelaunch and listed', () => {
  const classify = audit().classify;
  assert.equal(classify({ products: 0 }, {}).stage, 'unknown');
  assert.equal(classify({ products: 0 }, { sampleCount: 1 }).stage, 'inconsistent');
  assert.equal(classify({ products: 0 }, { sampleCount: 0 }).stage, 'prelaunch');
  assert.equal(classify({ products: 2 }, { sampleCount: 1 }).stage, 'listed');
});
test('draft repairs public empty-collection loop, distinguishes filtered results, keeps waitlist consent and working anchors', () => {
  const section = name => read('dorjea-theme-os2/sections/' + name + '.liquid');
  assert.match(section('main-collection'), /collection\.all_products_count/);
  assert.match(section('main-collection'), /settings\.enable_waitlist/);
  assert.match(section('main-collection'), /contact\[tags\]/);
  assert.match(section('main-collection'), /pages\['wholesale'\]/);
  assert.doesNotMatch(section('dorjea-hero') + section('dorjea-community-waitlist'), /id:\s*'[^']*\{\{/);
  assert.match(section('dorjea-hero'), /show_waitlist_form and settings\.enable_waitlist/);
  assert.match(section('main-cart'), /collections\['all'\]/);
  assert.match(section('dorjea-page-content'), /page.handle == 'journal'/);
  assert.doesNotMatch(read('dorjea-theme-os2/templates/index.json'), /No\. The first collection is in development/);
});

const data = {
  gross: '1100', discounts: '100', returns: '50', shippingIncome: '30',
  cogs: '330', fulfillment: '70', fees: '40', ads: '200', overhead: '120',
  sessions: '400', purchased: '10', orders: '12', joined: '22', inquiries: '3',
  tasks: '8', manual: '45', assisted: '15', hourly: '60', tools: '25'
};
test('same-channel performance separates sales, profit, purchase sessions, leads and labor value without double counting', () => {
  const m = outcomes().measure(data);
  assert.equal(m.netSales, 950);
  assert.equal(m.grossSales, 1100);
  assert.equal(m.operatingProfit, 220);
  assert.equal(m.purchaseRate, 2.5);
  assert.equal(m.signupRate, 5.5);
  assert.equal(m.hoursReleased, 4);
  assert.equal(m.laborValue, 240);
  assert.equal(m.automationValue, 215);
  assert.equal(m.salesPerOrder, 79.17);
});
test('zero and missing are distinct, negative results stay visible; no division by zero or fake savings', () => {
  const { measure } = outcomes();
  const m = measure({ sessions: '0', purchased: '0', gross: '0', returns: '0', discounts: '0' });
  assert.equal(m.netSales, 0);
  assert.equal(m.purchaseRate, null);
  assert.equal(m.operatingProfit, null);
  assert.equal(m.laborValue, null);
  assert.equal(measure({ ...data, fees: '' }).operatingProfit, null);
  assert.equal(measure({ ...data, manual: '5' }).automationValue, -105);
  assert.equal(measure({ ...data, ads: '500' }).operatingProfit, -80);
  assert.equal(measure({ ...data, tasks: 0 }).hoursReleased, 0);
  assert.equal(measure({ ...data, sessions: 0, joined: 0, purchased: 0 }).signupRate, null);
  assert.equal(measure({ ...data, gross: '0.3', discounts: '0.1', returns: '0.2' }).netSales, 0);
});
test('invalid observations cannot silently become sales or conversion estimates', () => {
  const { measure } = outcomes();
  for (const patch of [{ sessions: 2 }, { joined: '500' }, { orders: '1.1' }, { fees: -2 }, { ads: '1e4' }, { cogs: '12.0009' }, { gross: true }]) {
    assert.throws(() => measure({ ...data, ...patch }));
  }
});
test('28-day shop calendar stays contiguous over month and leap-year boundaries; no ratios on zero baselines', () => {
  const { dates, compare } = outcomes();
  assert.deepEqual(dates('2026-12-14'), { previous: ['2026-10-20', '2026-11-16'], current: ['2026-11-17', '2026-12-14'] });
  assert.equal(dates('2024-03-27').current[0], '2024-02-29');
  assert.throws(() => dates('2026-02-29'));
  const report = compare({ currency: 'TWD', shop: 'demo', end: '2026-12-14', current: data, previous: { ...data, purchased: '0', gross: '150' } });
  assert.equal(report.change.purchaseRate, 2.5);
  assert.equal(report.change.netSales, 950);
  assert.equal(report.change.operatingProfit, 950);
  assert.throws(() => compare({ end: '2026-12-14', currency: 'TWD', shop: 'demo', previous: { currency: 'USD' }, current: data }));
  assert.throws(() => compare({ end: '2026-12-14', currency: 'TWD', shop: 'demo', previous: { shop: 'other' }, current: data }));
  assert.throws(() => compare({ end: '2026-12-14', currency: 'USD', shop: 'demo', previous: 'invalid', current: data }));
  assert.throws(() => compare({ end: '2026-12-14', currency: 'USD', shop: 'demo', previous: {}, current: { start: '2026-01-01' } }));
});
test('outcome view uses real inputs, actionable stage recommendations and clears values after logout', () => {
  const w = createSandbox();
  const node = id => w.document.getElementById(id);
  w.OPC = { session: { user: () => ({ username: 'operator' }) }, esc: s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;') };
  w.document.body.innerHTML = '<div id="growth_outcomes"></div>';
  vm.runInNewContext(read('app/js/outcomes.js'), w);
  function fill(id, v) {
    const field = node(id);
    assert.ok(field, id);
    field.value = v;
    field.dispatchEvent(makeEvent('input', field));
  }
  const start = () => w.OPCOutcomes.mount(node('growth_outcomes'), () => {});
  start();
  fill('oc_shop', 'demo');
  fill('oc_currency', 'TWD');
  fill('oc_listed', '0');
  for (const [k, v] of Object.entries(data)) fill('oc_current_' + k, v);
  assert.match(node('oc_results').textContent, /220/);
  assert.match(node('oc_results').textContent, /2\.50%/);
  assert.match(node('oc_action').textContent, /候补/);
  start();
  assert.equal(node('oc_current_gross').value, '1100');
  w.OPCOutcomes.reset();
  start();
  assert.equal(node('oc_current_gross').value, '');
});

test('answers come only from visible FAQ blocks; missing page modification dates stay absent', () => {
  const schema = read('dorjea-theme-os2/snippets/structured-data-page.liquid');
  assert.doesNotMatch(schema, /default: 'now'|The production site and batch records|acceptedAnswer/);
  const block = read('dorjea-theme-os2/sections/dorjea-content-faq.liquid');
  assert.match(block, /block.settings.answer .*json/);
});

test('measure a comparable task including review and exclude paused time; no tool gain counted as cash savings', () => {
  const { recordTime, measure } = outcomes();
  let timer = recordTime(null, 'start', 0, 'manual');
  timer = recordTime(timer, 'pause', 120000);
  timer = recordTime(timer, 'resume', 300000);
  const done = recordTime(timer, 'finish', 360000);
  assert.equal(done.minutes, 3);
  assert.equal(done.mode, 'manual');
  assert.throws(() => recordTime(done, 'finish', 390000));
  assert.equal(measure(data).cashSavings, null);
  assert.equal(measure({ ...data, avoided: '75' }).cashSavings, 50);
});

test('incomplete finance snapshots are never marked as orders present', () => {
  const monitor = require('../agents/lib/continuous-monitor');
  const result = monitor.evaluateMonitor({ finance: { period: week, generatedAt: new Date().toISOString(), dataStatus: 'INCOMPLETE' } });
  assert.ok(result.findings.some(f => f.code === 'FINANCE_INCOMPLETE'));
});
