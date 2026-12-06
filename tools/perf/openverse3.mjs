import { chromium } from 'playwright-core';
const q = process.argv[2];
const url = `https://api.openverse.org/v1/images/?q=${encodeURIComponent(q)}&page_size=40&format=json`;
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const page = await browser.newPage();
await page.setExtraHTTPHeaders({ Accept: 'application/json' });
const r = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 });
const data = JSON.parse(await page.locator('body').innerText());
console.log('count', data.result_count);
for (const x of data.results || []) {
  if (x.width >= 700 && x.height >= 500 && ['by','cc0','pdm'].includes(x.license)) console.log(JSON.stringify({ title: x.title, creator: x.creator, license: x.license, w: x.width, h: x.height, url: x.url, foreign: x.foreign_landing_url }));
}
await browser.close();
