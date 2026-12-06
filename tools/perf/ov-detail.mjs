import { chromium } from 'playwright-core';
const ids = process.argv.slice(2);
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const page = await browser.newPage();
await page.setExtraHTTPHeaders({ Accept: 'application/json' });
for (const q of ids) {
  const url = `https://api.openverse.org/v1/images/?q=${encodeURIComponent(q)}&page_size=20&format=json`;
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 });
  const data = JSON.parse(await page.locator('body').innerText());
  for (const x of data.results || []) {
    if (x.url.includes(process.argv[2]) || x.title.toLowerCase().includes(q.toLowerCase())) {
      console.log(JSON.stringify({title:x.title, creator:x.creator, license:x.license, license_version:x.license_version, attribution:x.attribution, url:x.url, foreign:x.foreign_landing_url, source:x.source}));
    }
  }
}
await browser.close();
