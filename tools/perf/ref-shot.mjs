import { chromium } from 'playwright-core';
import fs from 'node:fs';
const out = 'G:/上饶规芯科技/sites/global.guixinkeji.cn/docs/design/references';
const refs = [
  ['craft-beer', 'https://preview.themeforest.net/item/craft-beer-brewery-or-pub-wordpress-theme/full_screen_preview/20110676'],
  ['krafti', 'https://preview.themeforest.net/item/krafti-arts-crafts-wordpress-theme/full_screen_preview/24271362'],
  ['pintscrafts', 'https://preview.themeforest.net/item/pintscrafts-a-theme-crafted-for-breweries-and-pubs/full_screen_preview/21630335'],
  ['dove', 'https://preview.themeforest.net/item/dove-handmade-furniture-responsive-woocommerce-wordpress-theme/full_screen_preview/20331931']
];
const browser = await chromium.launch({ channel: 'chrome', headless: true });
for (const [name, url] of refs) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  try {
    const r = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForTimeout(6000);
    await page.screenshot({ path: `${out}/${name}.png`, fullPage: false });
    console.log(name, r.status(), await page.title());
  } catch (e) { console.log(name, 'ERR', String(e).slice(0,120)); }
  await page.close();
}
await browser.close();
