import { chromium } from 'playwright-core';
const q = process.argv[2] || 'Tibetan incense';
const url = `https://commons.wikimedia.org/w/api.php?action=query&generator=search&gsrsearch=${encodeURIComponent(q)}&gsrnamespace=6&gsrlimit=15&prop=imageinfo&iiprop=url%7Cextmetadata&iiurlwidth=1400&format=json`;
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--no-proxy-server'] });
const page = await browser.newPage();
const resp = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 });
const data = await resp.json();
for (const p of Object.values(data.query?.pages || {})) {
  const ii = p.imageinfo?.[0] || {};
  const md = ii.extmetadata || {};
  const lic = md.LicenseShortName?.value || '';
  const artist = (md.Artist?.value || '').replace(/<[^>]+>/g, '').replace(/\s+/g,' ').trim();
  console.log(JSON.stringify({ title: p.title, license: lic, artist, url: ii.thumburl || ii.url, page: ii.descriptionurl }));
}
await browser.close();
