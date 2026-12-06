import { chromium } from 'playwright-core';
const base = 'file:///G:/上饶规芯科技/sites/global.guixinkeji.cn/docs/design/dorjea-os2/home.html';
const out = 'G:/上饶规芯科技/sites/global.guixinkeji.cn/docs/design/dorjea-os2';
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: 1 });
const page = await ctx.newPage();
await page.goto(base, { waitUntil: 'load', timeout: 60000 });
await page.waitForTimeout(3000);
const height = await page.evaluate(() => document.body.scrollHeight);
for (let y = 0; y < height; y += 800) {
  await page.evaluate((v) => window.scrollTo(0, v), y);
  await page.waitForTimeout(120);
}
await page.evaluate(() => window.scrollTo(0, 0));
await page.waitForTimeout(500);
await page.screenshot({ path: `${out}/home-desktop-full.png`, fullPage: true });
console.log('full', await page.title());
await browser.close();
