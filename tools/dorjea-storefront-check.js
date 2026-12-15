'use strict';
/* Anonymous storefront checks, no Admin API, form submits or account state.
   Retain derived observations only, never page bodies, customer details or cookies. */
const fs = require('node:fs');
const path = require('node:path');
const base = 'https://dorjea.com';
const paths = ['/', '/collections/all', '/products.json?limit=1', '/collections/incense-morning',
  '/collections/incense-stillness', '/collections/incense-evening', '/pages/journal', '/blogs/journal',
  '/blogs/artisan-stories', '/pages/contact', '/pages/wholesale', '/pages/shipping-returns', '/cart',
  '/policies/shipping-policy', '/policies/refund-policy', '/sitemap.xml', '/robots.txt', '/llms.txt'];
const textOf = h => h.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
function inspect(route, status, html) {
  const row = { route, status };
  if (status !== 200) return row;
  if (route.startsWith('/products.json')) {
    const feed = JSON.parse(html);
    if (Array.isArray(feed.products)) row.sampleCount = feed.products.length;
    return row;
  }
  if (route.endsWith('.xml')) {
    const urls = [...html.matchAll(/<loc>([^<]+)<\/loc>/g)].map(m => new URL(m[1].replaceAll('&amp;', '&')));
    row.paths = urls.filter(u => u.origin === base).map(u => u.pathname);
    return row;
  }
  if (route.endsWith('.txt')) return { ...row, isText: !/<html/i.test(html) && html.trim().length > 0 };
  if (route === 'workspace') return { ...row, outcomes: html.includes('js/outcomes.js'), editorial: html.includes('js/editorial.js') };
  const raw = html.match(/Shopify\.theme\s*=\s*(\{[^;]*?\})\s*;?/i);
  if (raw) {
    try {
      const theme = JSON.parse(raw[1]);
      row.theme = { id: theme.id, version: theme.schema_version, role: theme.role };
    } catch (_) { row.theme = null; }
  }
  const body = (html.match(/<main\b[^>]*>([\s\S]*?)<\/main>/i)?.[1] || '')
    .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, '');
  const copy = textOf(body);
  row.main = !!copy;
  row.headingCount = (body.match(/<h1\b/gi) || []).length;
  row.canonical = /<link\b[^>]*rel=["']canonical["']/i.test(html);
  row.description = /<meta\b[^>]*name=["']description["'][^>]*content=["'][^"']+/i.test(html);
  row.productLinks = new Set([...body.matchAll(/href=["'](\/products\/[^"'?#]+)/gi)].map(m => m[1])).size;
  row.articleLinks = new Set([...body.matchAll(/href=["'](\/blogs\/[^/"']+\/[^"'?#]+)/gi)].map(m => m[1])).size;
  row.signupForms = (body.match(/name=["']contact\[email\]["']/gi) || []).length;
  row.contactForm = /name=["']contact\[body\]["']/i.test(body);
  row.unresolvedForm = /<form\b[^>]*(?:\{\{|%7B%7B)/i.test(body);
  row.blankDate = /Last updated:?\s*(?:Owner:|Status:|\.)/i.test(copy);
  row.waitlist = /waitlist|notify me|launch updates/i.test(copy) && row.signupForms > 0;
  row.wholesalePath = /href=["']\/pages\/(?:contact|wholesale)(?:[?"'#])/i.test(body);
  if (route.startsWith('/collections/')) {
    const n = copy.match(/\b(\d+)\s+products?\b/i) || copy.match(/\bProducts\s+(\d+)\b/i);
    if (n) row.products = Number(n[1]);
    row.emptyLoop = row.products === 0 && [...body.matchAll(/<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)]
      .some(m => m[1] === route && /continue shopping/i.test(textOf(m[2])));
  }
  return row;
}
function classify(collection, feed) {
  if (collection.products == null || feed.sampleCount == null) return { stage: 'unknown' };
  if ((collection.products > 0) !== (feed.sampleCount > 0)) return { stage: 'inconsistent' };
  return { stage: collection.products > 0 ? 'listed' : 'prelaunch' };
}
async function check(fetchImpl = fetch) {
  const started = new Date().toISOString();
  const rows = [];
  async function get(route, url) {
    let status;
    try {
      const r = await fetchImpl(url, { method: 'GET', redirect: 'manual', signal: AbortSignal.timeout(15000) });
      status = r.status;
      const html = await r.text();
      const row = inspect(route, status, html);
      if (route === '/sitemap.xml' && status === 200) {
        // Use Shopify's exact sitemap window (including its from/to query).
        for (const m of html.matchAll(/<loc>([^<]+)<\/loc>/g)) {
          const u = new URL(m[1].replaceAll('&amp;', '&'));
          if (u.origin === base && /^\/sitemap_(blogs|collections|products)_1\.xml$/.test(u.pathname)) {
            await get(u.pathname, u.href);
          }
        }
      }
      rows.push(row);
    } catch (_) { rows.push({ route, status: status || null, unreadable: true }); }
  }
  for (const route of paths) await get(route, base + route);
  await get('workspace', 'https://global.guixinkeji.cn/');
  const byRoute = key => rows.find(r => r.route === key) || {};
  const home = byRoute('/');
  return {
    observedAt: started, finishedAt: new Date().toISOString(), origin: base, mode: 'anonymous-public-get',
    ...classify(byRoute('/collections/all'), byRoute('/products.json?limit=1')),
    publicTheme: home.theme || null,
    exceptions: rows.filter(r => r.status !== 200 || r.unreadable || r.main === false ||
      r.unresolvedForm || r.emptyLoop || r.blankDate).map(r => r.route),
    notTested: ['theme preview', 'form delivery', 'cart writes', 'checkout', 'payments', 'orders', 'analytics'],
    rows
  };
}
module.exports = { inspect, classify, check };
if (require.main === module) {
  check().then(result => {
    const dir = path.resolve(__dirname, '../docs/_evidence');
    fs.mkdirSync(dir, { recursive: true });
    const name = 'storefront-' + result.observedAt.replace(/[:.]/g, '-') + '.json';
    fs.writeFileSync(path.join(dir, name), JSON.stringify(result, null, 2) + '\n', { flag: 'wx' });
    console.log(name, result.stage, result.publicTheme);
    for (const row of result.rows) console.log(row.route, row.status, JSON.stringify(row.paths ||
      Object.keys(row).filter(k => row[k] === true)), row.products ?? '', row.sampleCount ?? '');
    if (['unknown', 'inconsistent'].includes(result.stage) || result.exceptions.length) process.exitCode = 1;
  }).catch(e => { console.error(e.message); process.exitCode = 1; });
}
