import { chromium } from 'playwright-core';
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--no-proxy-server'] });
for (const url of ['https://unsplash.com/s/photos/incense','https://www.pexels.com/search/incense/','https://pixabay.com/images/search/incense/']) {
  const page = await browser.newPage();
  try {
    const r = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 45000 });
    console.log(url, '->', r?.status(), await page.title());
  } catch (e) { console.log(url, '-> ERR', String(e).slice(0,120)); }
  await page.close();
}
await browser.close();
