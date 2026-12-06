import { chromium } from 'playwright-core';
const q = process.argv[2] || 'incense smoke';
const url = `https://api.openverse.org/v1/images/?q=${encodeURIComponent(q)}&page_size=20&license_type=commercial,modification&format=json`;
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const page = await browser.newPage();
await page.setExtraHTTPHeaders({ Accept: 'application/json' });
const r = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 });
console.log('status', r.status());
const txt = await page.locator('body').innerText();
let data;
try { data = JSON.parse(txt); } catch(e) { console.log(txt.slice(0,300)); process.exit(1); }
for (const x of data.results || []) {
  console.log(JSON.stringify({ title: x.title, creator: x.creator, license: x.license, lv: x.license_version, source: x.source, w: x.width, h: x.height, url: x.url, foreign: x.foreign_landing_url }));
}
console.log('COUNT', data.result_count);
await browser.close();
