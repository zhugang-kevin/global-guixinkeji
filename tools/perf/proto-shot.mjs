import { chromium } from 'playwright-core';
const base = 'file:///G:/上饶规芯科技/sites/global.guixinkeji.cn/docs/design/dorjea-os2/home.html';
const out = 'G:/上饶规芯科技/sites/global.guixinkeji.cn/docs/design/dorjea-os2';
const browser = await chromium.launch({ channel: 'chrome', headless: true });
for (const [name, viewport, mobile] of [['desktop',{width:1440,height:1000},false],['mobile',{width:390,height:844},true]]) {
  const ctx = await browser.newContext({ viewport, isMobile: mobile, deviceScaleFactor: mobile?3:1 });
  const page = await ctx.newPage();
  await page.goto(base, { waitUntil: 'load', timeout: 60000 });
  await page.waitForTimeout(2500);
  await page.screenshot({ path: `${out}/home-${name}.png`, fullPage: false });
  console.log(name, await page.title());
  await ctx.close();
}
await browser.close();
