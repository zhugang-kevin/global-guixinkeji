'use strict';
// A disposable Chrome context with the real App Home assets. All traffic,
// including App Bridge and the shop responses, stays in the test harness.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { chromium } = require('./perf/node_modules/playwright-core');
const home = require('../server/shopify-embedded-page');
const shop = 'sample-shop.myshopify.com';
const origin = 'https://app.example.test';
const shotDir = path.resolve(__dirname, '../.tmp/connector-launch');
const capture = process.argv.includes('--capture');
const app = name => fs.readFileSync(path.resolve(__dirname, '../app', name));
const widths = [1280, 390, 320];
const problems = [];
let layouts = 0;
async function check(page, name) {
  const layout = await page.evaluate(() => ({
    fits: document.documentElement.scrollWidth <= window.innerWidth,
    named: Array.from(document.querySelectorAll('button,input,textarea')).every(el =>
      el.hidden || el.labels?.length || el.textContent.trim() || el.getAttribute('aria-label')),
    touch: Array.from(document.querySelectorAll('button')).every(el =>
      !el.getClientRects().length || el.getBoundingClientRect().height >= (window.innerWidth <= 640 ? 44 : 32))
  }));
  assert.deepEqual(layout, { fits: true, named: true, touch: true }, name + ': ' + JSON.stringify(layout));
  if (capture) await page.screenshot({ path: path.join(shotDir, name + '.png'), fullPage: true });
  layouts++;
}

async function createDemo(browser, width, deviceScaleFactor = 1) {
  const ctx = await browser.newContext({ viewport: { width, height: width > 640 ? 900 : 844 },
    deviceScaleFactor, locale: 'en-US', timezoneId: 'Asia/Shanghai', serviceWorkers: 'block' });
  const page = await ctx.newPage();
  page.setDefaultTimeout(5000);
  page.on('pageerror', () => problems.push('page error'));
  page.on('console', item => { if (item.type() === 'error') problems.push('console error'); });
  page.on('dialog', d => { problems.push('native dialog'); d.dismiss(); });
  let state = 'outage';
  let saved = {}, likes = [];
  const planSelectionUrl = 'https://admin.shopify.com/store/sample-shop/charges/guixin-connector/pricing_plans';
  await ctx.route('**/*', route => {
    const req = route.request(), url = new URL(req.url()), p = url.pathname;
    const json = value => route.fulfill({ json: { ok: true, ...value } });
    if (url.href === 'https://cdn.shopify.com/shopifycloud/app-bridge.js') {
      return route.fulfill({ contentType: 'application/javascript', body:
        'window.shopify={idToken:async()=>"fixture",reviews:{request(){throw Error("unavailable")}}};window.open=(url,target)=>{window.lastNav={url,target}};' });
    }
    if (url.origin === origin) {
      if (p === '/shopify/app') return route.fulfill({ contentType: 'text/html; charset=utf-8',
        headers: { 'Content-Security-Policy': home.csp(shop), 'Referrer-Policy': 'no-referrer' },
        body: home.render(null, { apiKey: 'fixture' }) });
      if (p === '/js/embedded.js' || p === '/css/embedded.css') return route.fulfill({
        contentType: p.endsWith('js') ? 'text/javascript; charset=utf-8' : 'text/css', body: app(p.slice(1)) });
      if (p === '/favicon.ico') return route.fulfill({ status: 204 });
      if (req.headers().referer) problems.push('app request sent referrer');
      if (p === '/api/shopify/app/session') return json({ shop, token: 'fixture',
        billing: state === 'outage' ? null : { verified: true, entitled: state !== 'none',
          plan: { amount: '5.00' }, planSelectionUrl, status: 'TRIAL', cancelAtEndOfCycle: state === 'scheduled',
          trialEndsAt: '2027-01-08T10:00:00.000Z', currentPeriodEnd: '2027-01-08T10:00:00.000Z' } });
      if (p === '/api/stores/overview') return json({
        connection: { lastSyncAt: '2026-12-20T04:00:00Z', webhooksReady: true, channelReady: true, locationReady: true },
        total: { products: 2, orders: 1, netByCurrency: { KWD: 1.124 } },
        orders: [{ externalId: '123', currency: 'KWD', amount: 1.235, refundedAmount: 0.111, status: 'paid', fulfillmentStatus: 'fulfilled' }],
        products: [{ shopifyProductId: '1', title: 'Stoneware tea cup', desc: 'Blue glaze', shopifyVariants: [{ inventoryQuantity: 42 }] },
          { shopifyProductId: '2', title: 'Glass tea pot', inventoryIncomplete: true, shopifyVariants: [] }] });
      if (p === '/api/copy/drafts') {
        if (req.method() === 'POST') {
          const { type, draft } = req.postDataJSON();
          saved[type] = draft;
          return json({ draft });
        }
        return json({ drafts: saved });
      }
      if (p === '/api/copy/push-draft') return json({ status: 'DRAFT', adminUrl: 'https://admin.shopify.com/store/sample-shop/products/22' });
      if (p === '/api/landing/pages') return json({ pages: [] });
      if (p === '/api/landing/templates') return json({ templates: [] });
      if (p === '/api/shopify/app/likes') {
        if (req.method() === 'POST') likes = req.postDataJSON().liked ? ['1'] : [];
        return json({ ids: likes, liked: !!likes.length });
      }
    }
    problems.push('unexpected request');
    return route.abort();
  });
  const visit = mode => {
    state = mode;
    return page.goto(origin + '/shopify/app?shop=' + shop, { waitUntil: 'domcontentloaded' });
  };
  return { ctx, page, visit, problems, setMode: mode => { state = mode; } };
}

async function exercise(browser, width) {
  const { ctx, page, visit, setMode } = await createDemo(browser, width);
  const planSelectionUrl = 'https://admin.shopify.com/store/sample-shop/charges/guixin-connector/pricing_plans';
  await visit('outage');
  await page.waitForSelector('#retry');
  assert.equal(await page.locator('#plan').count(), 0);
  setMode('none');
  await page.click('#retry');
  await page.waitForSelector('#plan');
  assert.equal(await page.innerText('.price'), '$5.00 USD every 30 days');
  assert.equal(await page.locator('footer b a').count(), 0);
  await page.click('#language');
  assert.equal(await page.innerText('.price'), '$5.00 USD / 30 天');
  await page.click('#language');
  await check(page, width + '-plan');
  await page.click('#plan');
  assert.deepEqual(await page.evaluate(() => window.lastNav), { url: planSelectionUrl, target: '_top' });
  setMode('trial');
  await page.click('#retry');
  await page.waitForSelector('#subscriptionPolicy');
  assert.match(await page.innerText('main'), /KWD 1\.124/);
  assert.match(await page.innerText('#subscriptionPolicy'), /Not provided/);
  await page.click('#cancelPlan');
  await page.waitForSelector('#cancelSteps:visible');
  await page.click('#openSettings');
  assert.deepEqual(await page.evaluate(() => window.lastNav),
    { url: 'https://admin.shopify.com/store/sample-shop/settings/apps', target: '_top' });
  assert.equal(await page.locator('footer b a').count(), 0);
  await check(page, width + '-subscription');
  await page.click('#like-0');
  await page.waitForSelector('#like-0[aria-pressed=true]');
  await page.click('#toggleLiked');
  assert.equal(await page.locator('#like-1').count(), 0);
  await page.click('#product');
  await page.fill('#title', 'Blue tea cup');
  await page.fill('#content', 'Stoneware. Blue glaze.');
  await page.click('#prepare');
  await page.click('#push');
  await page.waitForSelector('#received:visible');
  await page.fill('#title', 'Revised tea cup');
  assert.equal(await page.isVisible('#received'), false);
  assert.equal(await page.isVisible('#review'), false);
  assert.equal(await page.inputValue('#meta_title'), 'Revised tea cup');
  await page.fill('#meta_description', 'Merchant-approved custom SEO');
  await page.fill('#content', 'Revised body.');
  assert.equal(await page.inputValue('#meta_description'), 'Merchant-approved custom SEO');
  await check(page, width + '-product');
  await page.click('#language');
  assert.equal(await page.inputValue('#title'), 'Revised tea cup');
  assert.equal(await page.getAttribute('html', 'lang'), 'zh-CN');
  await page.click('#article');
  await page.fill('#title', '保留这篇文章');
  await page.click('#overview');
  await page.click('#use-0');
  await page.waitForSelector('#keepArticle');
  await page.press('#keepArticle', 'Enter');
  await page.click('#article');
  assert.equal(await page.inputValue('#title'), '保留这篇文章');
  await page.click('#overview');
  await page.click('#use-0');
  await page.click('#replaceArticle');
  assert.equal(await page.inputValue('#title'), 'Stoneware tea cup');
  await check(page, width + '-article-zh');
  await page.click('#page');
  await check(page, width + '-page-zh');
  await visit('scheduled');
  await page.waitForSelector('#subscriptionPolicy');
  assert.equal(await page.locator('#cancelPlan').count(), 0);
  assert.match(await page.innerText('#subscriptionPolicy'), /Cancellation scheduled/);
  await check(page, width + '-scheduled');
  await ctx.close();
}

async function main() {
  if (capture) fs.mkdirSync(shotDir, { recursive: true });
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    for (const width of widths) await exercise(browser, width);
    assert.deepEqual(problems, []);
    console.log(JSON.stringify({ browser: browser.version(), widths, layouts, problems, externalServices: 'fixtures' }));
  } finally { await browser.close(); }
}
module.exports = { createDemo };
if (require.main === module) main().catch(error => { console.error(error.message); process.exitCode = 1; });
