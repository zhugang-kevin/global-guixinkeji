import { chromium } from 'playwright-core';
import fs from 'node:fs';
const items = JSON.parse(process.argv[2]);
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const page = await browser.newPage();
for (const it of items) {
  try {
    const r = await page.goto(it.url, { waitUntil: 'load', timeout: 60000 });
    const buf = await r.body();
    fs.writeFileSync(it.out, buf);
    console.log('OK', it.out, buf.length, r.status());
  } catch(e) { console.log('ERR', it.url, String(e).slice(0,120)); }
}
await browser.close();
