'use strict';
// Optional local review materials. Uses only sample copy. Never signs in,
// publishes, changes the submitted demo, or opens an actual merchant shop.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { chromium } = require('./perf/node_modules/playwright-core');
const { createDemo } = require('./verify-shopify-home-browser');
const dir = path.resolve(__dirname, '../.tmp/connector-launch/capture');
const pause = ms => new Promise(r => setTimeout(r, ms));
const steps = [];
async function main() {
  fs.mkdirSync(dir, { recursive: true });
  const chrome = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    const { page, visit, ctx, problems } = await createDemo(chrome, 1280);
    await page.setViewportSize({width: 1280, height: 720});
    const frame = async (id, title, caption, selector, duration = 6) => {
      if (selector) {
        await page.locator(selector).evaluate(el => el.scrollIntoView({ block: 'center' }));
        await page.locator(selector).hover();
      } else await page.evaluate(() => window.scrollTo(0, 0));
      await pause(100);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
      const filename = id + '.png';
      const bounds = selector ? await page.locator(selector).boundingBox() : null;
      await page.screenshot({ path: path.join(dir, filename) });
      steps.push({ filename, title, caption, duration, bounds });
    };
    const panel = async (id, selector) => {
      const el = page.locator(selector);
      await el.evaluate(e => e.scrollIntoView({block: 'start'}));
      await el.screenshot({path: path.join(dir, 'panel-' + id + '.png')});
    };
    await visit('none');
    await page.waitForSelector('#plan');
    await frame('access','Open the app in Shopify admin',
      'Install from Shopify, approve the requested permissions and open Apps → Guixin Connector. There is no separate login.', null, 7);
    await frame('approve','Check the plan in Shopify',
      'Select Subscribe in Shopify to review eligibility and charges. For testing, use only a no-charge development store.', '#plan', 7);
    await page.click('#plan');
    assert.equal(await page.evaluate(() => window.lastNav.target), '_top');
    await frame('return','Return after approval',
      'The hosted checkout is not shown. If your plan has not appeared yet, check again rather than subscribing twice.', '#retry', 6);
    await visit('trial');
    await page.waitForSelector('#sync');
    await frame('sync','Check store setup',
      'Check the connection and last sync. Select Sync now to refresh products and orders. Incomplete syncs show a warning.', '#sync');
    await page.click('#like-0');
    await page.waitForSelector('#like-0[aria-pressed=true]');
    await page.click('#toggleLiked');
    await frame('liked','Keep a short list of products',
      'Select Like, then Liked only. These choices stay in your workspace and do not change the store catalog.', '#use-0');
    await page.click('#use-0');
    await page.fill('#title', 'A closer look at our stoneware tea cup');
    await page.fill('#content', 'A blue glaze covers the inside of this stoneware cup. The unglazed foot reveals the natural color of the clay.');
    await page.fill('#blog_handle','journal');
    await page.fill('#tags','Stoneware, Tea');
    await frame('blog','Build an article from a product',
      'Use for article copies product facts into the editor. Edit the text, choose an existing blog by handle and enter tags.', '#blog_handle', 7);
    await panel('blog','.editor');
    await page.click('#product');
    await page.fill('#title', 'Blue stoneware tea cup');
    await page.fill('#content', 'Stoneware with a blue glazed interior and a natural clay foot. Hand wash with mild soap, then allow to dry.');
    await frame('product','Prepare a product draft',
      'Enter verified product details. Choose your own photo or a public image link. The original file is not saved with the text.', '#photo', 7);
    await panel('product','.editor');
    await page.fill('#question','How should I clean the cup?');
    await page.fill('#answer','Hand wash with mild soap and allow to dry.');
    await page.click('#prepare');
    await frame('search','Check the search preview',
      'Fill from facts uses the title and description. You can edit either field. Completeness tracks missing details, not rankings.', '#prepare', 7);
    await panel('search','.editor');
    await page.click('#save');
    await page.waitForSelector('#live .notice');
    await frame('save','Keep work private',
      'Save draft keeps the text in the workspace. It does not create a product in Shopify.', '#live', 5);
    await frame('send','Send a draft for review',
      'Add your photo, then choose Send unpublished draft. Review media, price and stock in Shopify. This example stops before sending.', '#push', 8);
    await page.click('#page');
    await page.fill('#brandName','Sample Studio');
    await page.fill('#title','Inside the ceramics studio');
    await page.fill('#content','Explore stoneware, glazed cups and teapots. Read the care notes for each material before choosing a piece.');
    await frame('landing','Prepare a hidden page',
      'Enter the brand, page title and copy. Review the button and image links. Review the hidden page in Shopify before publishing.', '#brandName', 7);
    await panel('landing','.editor');
    await page.click('#overview');
    await page.click('#cancelPlan');
    await frame('billing','Find cancellation instructions',
      'Check the dates shown for the store. Use How to unsubscribe to find app settings. Only Shopify can confirm cancellation.', '#openSettings', 7);
    await frame('help','Get support or manage data',
      'Open Get help for support. Use View requests only for verified privacy requests. No changes were made to a live store.', '#privacyRequests', 7);
    await page.setViewportSize({width:390,height:844});
    await page.click('#article');
    await page.evaluate(() => window.scrollTo(0,0));
    await page.screenshot({ path:path.join(dir,'panel-mobile.png') });
    await ctx.close();

    // A high-resolution crop of the actual catalog actions only. Keep sample
    // metrics, pricing, store identifiers and order data out of the feature art.
    const hero = await createDemo(chrome, 1280, 3);
    await hero.visit('trial');
    await hero.page.click('#like-0');
    await hero.page.waitForSelector('#like-0[aria-pressed=true]');
    await hero.page.locator('#use-0').hover();
    const first = await hero.page.locator('#like-0').boundingBox();
    const last = await hero.page.locator('#item-0').boundingBox();
    assert.equal(first.y, last.y);
    const clip = { x: first.x - 18, y: first.y - 12,
      width: last.x + last.width - first.x + 36, height: first.height + 24 };
    await hero.page.screenshot({ clip, path: path.join(dir, 'catalog-actions.png') });
    await hero.ctx.close();
    assert.deepEqual(problems, []);
    fs.writeFileSync(path.join(dir,'steps.json'), JSON.stringify(steps,null,2));
    console.log(JSON.stringify({ frames:steps.length, seconds:steps.reduce((v,s)=>v+s.duration,0), method:'isolated App Home, fixture responses' }));
  } finally { await chrome.close(); }
}
main().catch(err=>{ console.error(err.message); process.exitCode=1; });
