import { chromium } from 'playwright-core';
const q = process.argv[2];
const url = `https://api.openverse.org/v1/images/?q=${encodeURIComponent(q)}&page_size=30&license=by,cc0,pdm&license_type=commercial,modification&format=json`;
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const page = await browser.newPage();
await page.setExtraHTTPHeaders({ Accept: 'application/json' });
const r = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 });
const data = JSON.parse(await page.locator('body').innerText());
for (const x of data.results || []) {
  if (x.width >= 800 && x.height >= 600) console.log(JSON.stringify({ title: x.title, creator: x.creator, license: x.license, lv: x.license_version, w: x.width, h: x.height, url: x.url, foreign: x.foreign_landing_url }));
}
console.log('COUNT', data.result_count);
await browser.close();
