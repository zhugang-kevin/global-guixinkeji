import { chromium } from 'playwright-core';
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--no-proxy-server'] });
for (const url of ['https://api.openverse.org/v1/images/?q=incense&page_size=5','https://source.unsplash.com/featured/?incense','https://loremflickr.com/800/1000/incense']) {
  const page = await browser.newPage();
  try {
    const r = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 45000 });
    console.log(url, '->', r?.status(), page.url(), (await page.content()).slice(0,200).replace(/\s+/g,' '));
  } catch (e) { console.log(url, '-> ERR', String(e).slice(0,160)); }
  await page.close();
}
await browser.close();
