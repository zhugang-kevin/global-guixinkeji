import { chromium } from 'playwright-core';
const base = 'file:///G:/上饶规芯科技/sites/global.guixinkeji.cn/docs/design/dorjea-os2/home.html';
const out = 'G:/上饶规芯科技/sites/global.guixinkeji.cn/docs/design/dorjea-os2';
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, deviceScaleFactor: 2 });
const page = await ctx.newPage();
await page.goto(base, { waitUntil: 'load', timeout: 60000 });
await page.waitForTimeout(3000);
const height = await page.evaluate(() => document.body.scrollHeight);
for (let y = 0; y < height; y += 700) {
  await page.evaluate((v) => window.scrollTo(0, v), y);
  await page.waitForTimeout(120);
}
await page.evaluate(() => window.scrollTo(0, 0));
await page.waitForTimeout(400);
const overflow = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
console.log('mobile overflow', overflow, 'height', height);
await page.screenshot({ path: `${out}/home-mobile-full.png`, fullPage: true });
await browser.close();
