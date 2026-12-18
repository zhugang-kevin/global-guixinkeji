'use strict';
// Supplemental acceptance, not a substitute for verify-local.js: verify that
// repeated basenames actually resolve by full path and the bytes do not drift.
// Run from the project root. Only the isolated local server is contacted.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const root = path.resolve(__dirname, '../..');
for (const key of Object.keys(process.env)) {
  if (/^(OPC_|SUPABASE_|SHOPIFY_|SSO_|IDENTITY_|SUPERADMIN_|PUBLIC_BASE_URL)/.test(key)) delete process.env[key];
}
process.env.OPC_AUTH_PROVIDER = 'local';
require('../../server/test-setup');
require('../../server/test-isolate');
const { server } = require('../../server/platform-api');
const digest = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
async function main() {
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => { server.off('error', reject); resolve(); });
  });
  const base = 'http://127.0.0.1:' + server.address().port;
  async function get(uri) {
    const url = new URL(uri, base);
    assert.equal(url.origin, base);
    const r = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(5000) });
    assert.equal(r.status, 200, uri);
    return r;
  }
  const report = { catalogs: 0, templates: 0, photos: 0, entrypoints: 0, resources: 0 };
  const links = new Set(), pages = new Set();
  for (const [folder, prefix, catalogFile] of [['landing-pages','/lp','landing-catalog.json'],['official-sites','/site','official-sites-catalog.json']]) {
    const raw = fs.readFileSync(path.join(root, 'server', folder, catalogFile), 'utf8');
    const rows = JSON.parse(raw);
    const lib = require('../../server/' + folder);
    assert.deepEqual(lib.list().map(r => r.slug), rows.map(r => r.slug));
    assert.ok(rows.length > 0);
    const gallery = await (await get(prefix)).text();
    for (const row of rows) {
      assert.match(row.slug, /^[a-z0-9-]+$/);
      assert.deepEqual(lib.get(row.slug), row);
      const uri = prefix + '/' + row.slug;
      assert.ok(gallery.includes(uri) && !pages.has(uri), uri);
      pages.add(uri);
      const html = await (await get(uri)).text();
      assert.match(html, /<!doctype html>/i);
      assert.ok(html.includes(uri), uri);
      report.templates++;
    }
    for (const uri of raw.match(/\/uploads\/[a-zA-Z0-9/_-]+\.jpg/g) || []) links.add(uri);
    report.catalogs++;
  }
  const rel = 'uploads/cutetalkers/products', dir = path.join(root, 'app', rel);
  const photos = fs.readdirSync(dir, {recursive: true}).filter(f => /\.jpg$/i.test(f));
  assert.ok(photos.length >= 50);
  const served = new Set();
  for (const f of photos) {
    const uri = '/' + rel + '/' + f.split(path.sep).join('/');
    assert.ok(!served.has(uri.toLowerCase()), uri);
    served.add(uri.toLowerCase());
    const response = await get(uri);
    assert.match(response.headers.get('content-type'), /^image\/jpeg\b/i);
    const actual = Buffer.from(await response.arrayBuffer());
    assert.ok(actual.length > 0 && actual[0] === 0xff && actual[1] === 0xd8, uri);
    assert.equal(digest(actual), digest(fs.readFileSync(path.join(dir, f))), uri);
    report.photos++;
  }
  for (const uri of links) assert.ok(served.has(uri.toLowerCase()), uri);
  report.photosReferencedByCatalogs = links.size;
  const assets = new Set();
  for (const uri of ['/', '/auth-callback.html', '/reset-password.html']) {
    const html = await (await get(uri)).text();
    const resources = [...html.matchAll(/<(?:script|link)\b[^>]*?(?:src|href)="([^"]+\.(?:js|css)(?:\?[^"]*)?)"/gi)];
    assert.ok(resources.some(m => m[1].includes('.js')), uri);
    for (const [, ref] of resources) assets.add(ref);
    report.entrypoints++;
  }
  for (const ref of assets) {
    const response = await get(ref);
    const relPath = new URL(ref, base).pathname.slice(1);
    assert.match(relPath, /^(?:js|css)\/[a-zA-Z0-9_.-]+$/);
    const bytes = Buffer.from(await response.arrayBuffer());
    assert.equal(digest(bytes), digest(fs.readFileSync(path.join(root, 'app', relPath))), ref);
    report.resources++;
  }
  console.log(JSON.stringify(report));
}
main().catch(err => { console.error('Verification failed:', err.code || err.name, (err.stack || '').split('\n').find(s => s.includes('verify-assets.js:'))); process.exitCode = 1; })
  .finally(() => { server.closeAllConnections(); server.close(); });
