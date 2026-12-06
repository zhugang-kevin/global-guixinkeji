import { chromium } from 'playwright-core';
const urls = ['/', '/pages/about', '/pages/faq', '/pages/craft', '/pages/materials-compliance', '/pages/artisans', '/pages/our-cause', '/pages/shipping-returns', '/pages/journal', '/pages/wholesale', '/pages/agency'];
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const page = await browser.newPage();
for (const u of urls) {
  await page.goto('https://dorjea.com' + u, { waitUntil: 'domcontentloaded', timeout: 60000 });
  const text = (await page.locator('body').innerText()).toLowerCase();
  console.log(u, text.includes('thangka') ? 'HAS THANGKA' : 'clean');
}
await browser.close();
