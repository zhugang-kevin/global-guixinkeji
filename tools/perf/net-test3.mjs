import { chromium } from 'playwright-core';
const browser = await chromium.launch({ channel: 'chrome', headless: true });
for (const url of ['https://unsplash.com/s/photos/incense','https://api.openverse.org/v1/images/?q=incense&page_size=5','https://commons.wikimedia.org/w/api.php?action=query&format=json&meta=siteinfo']) {
  const page = await browser.newPage();
  try {
    const r = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 45000 });
    console.log(url, '->', r?.status(), (await page.title()).slice(0,80));
  } catch (e) { console.log(url, '-> ERR', String(e).slice(0,140)); }
  await page.close();
}
await browser.close();
