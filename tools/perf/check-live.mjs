import { chromium } from 'playwright-core';
const urls = ['/', '/pages/about', '/pages/faq', '/pages/craft', '/pages/materials-compliance', '/pages/artisans', '/pages/our-cause', '/pages/shipping-returns', '/pages/journal'];
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const page = await browser.newPage();
for (const u of urls) {
  try {
    const r = await page.goto('https://dorjea.com' + u, { waitUntil: 'domcontentloaded', timeout: 60000 });
    const h1 = await page.locator('h1').first().innerText().catch(()=> '');
    console.log(r.status(), u, '|', (await page.title()).slice(0,70), '|', h1.replace(/\s+/g,' ').slice(0,80));
  } catch(e) { console.log('ERR', u, String(e).slice(0,100)); }
}
await browser.close();
