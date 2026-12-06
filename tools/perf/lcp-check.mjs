import { chromium } from 'playwright-core';

const url = process.argv[2] || 'https://dorjea.com/';
const runsArg = Number(process.argv[3] || 2);

const init = () => {
  window.__perf = { lcp: null, lcpEl: '', cls: 0, fcp: null };
  try {
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) {
        window.__perf.lcp = e.startTime;
        const el = e.element;
        window.__perf.lcpEl = el ? `${el.tagName.toLowerCase()} ${(el.textContent || '').trim().slice(0, 70)}` : '';
      }
    }).observe({ type: 'largest-contentful-paint', buffered: true });
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) if (!e.hadRecentInput) window.__perf.cls += e.value;
    }).observe({ type: 'layout-shift', buffered: true });
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) if (e.name === 'first-contentful-paint') window.__perf.fcp = e.startTime;
    }).observe({ type: 'paint', buffered: true });
  } catch (e) {
    window.__perf.err = String(e);
  }
};

const profiles = [
  { name: 'mobile', viewport: { width: 390, height: 844 }, isMobile: true, deviceScaleFactor: 3 },
  { name: 'desktop', viewport: { width: 1440, height: 900 }, isMobile: false, deviceScaleFactor: 1 },
];

const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--no-proxy-server'] });
const results = [];

for (const profile of profiles) {
  for (let run = 1; run <= runsArg; run++) {
    const context = await browser.newContext({
      viewport: profile.viewport,
      isMobile: profile.isMobile,
      deviceScaleFactor: profile.deviceScaleFactor,
      userAgent: profile.isMobile
        ? 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1'
        : undefined,
    });
    const page = await context.newPage();
    await page.addInitScript(init);
    const started = Date.now();
    await page.goto(url, { waitUntil: 'load', timeout: 90000 });
    await page.waitForTimeout(8000);
    const data = await page.evaluate(() => {
      const nav = performance.getEntriesByType('navigation')[0] || {};
      const res = performance.getEntriesByType('resource');
      const bytes = res.reduce((a, r) => a + (r.transferSize || 0), 0);
      const biggest = res
        .map((r) => ({ n: r.name.split('/').pop(), h: new URL(r.name).host, s: r.transferSize || 0, d: Math.round(r.duration) }))
        .sort((a, b) => b.s - a.s)
        .slice(0, 5);
      const byOrigin = {};
      for (const r of res) {
        const h = new URL(r.name).host;
        byOrigin[h] = (byOrigin[h] || 0) + (r.transferSize || 0);
      }
      return {
        ttfb: Math.round(nav.responseStart || 0),
        domContentLoaded: Math.round(nav.domContentLoadedEventEnd || 0),
        load: Math.round(nav.loadEventEnd || 0),
        fcp: Math.round(window.__perf.fcp || 0),
        lcp: Math.round(window.__perf.lcp || 0),
        lcpEl: window.__perf.lcpEl,
        cls: Number((window.__perf.cls || 0).toFixed(4)),
        requests: res.length,
        transferKB: Math.round(bytes / 1024),
        byOriginKB: Object.fromEntries(Object.entries(byOrigin).map(([k, v]) => [k, Math.round(v / 1024)])),
        biggest,
      };
    });
    data.wallMs = Date.now() - started;
    data.profile = profile.name;
    data.run = run;
    results.push(data);
    await context.close();
  }
}

await browser.close();
console.log(JSON.stringify(results, null, 2));
