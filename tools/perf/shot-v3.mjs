import { chromium } from 'playwright-core';
import fs from 'node:fs';
const out = 'G:/上饶规芯科技/sites/global.guixinkeji.cn/docs/evidence';
fs.mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ channel: 'chrome', headless: true });
for (const [name, viewport, mobile] of [['desktop',{width:1440,height:900},false],['mobile',{width:390,height:844},true]]) {
  const ctx = await browser.newContext({ viewport, isMobile: mobile, deviceScaleFactor: mobile?3:1 });
  const page = await ctx.newPage();
  await page.goto('https://dorjea.com/', { waitUntil: 'load', timeout: 90000 });
  await page.waitForTimeout(2500);
  await page.screenshot({ path: `${out}/dorjea-v3-home-${name}.png`, fullPage: false });
  console.log(name, await page.title());
  await ctx.close();
}
await browser.close();
