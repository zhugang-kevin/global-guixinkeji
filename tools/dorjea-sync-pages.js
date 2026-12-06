'use strict';
/* Sync DORJEA store pages (FAQ / Wholesale / Agency / Support / Policies) from docs/dorjea-pages.json.
   Token comes from SHOPIFY_ACCESS_TOKEN only; it is never printed or written.
   Usage: node tools/dorjea-sync-pages.js                     (dry run)
          node tools/dorjea-sync-pages.js --confirm           (create/update pages)
          node tools/dorjea-sync-pages.js --confirm --only=faq,wholesale */
const fs = require('fs');
const path = require('path');

const API_VERSION = '2026-10';
const SHOP = (process.env.SHOPIFY_STORE_DOMAIN || 'n6x12s-7p.myshopify.com')
  .replace(/^https?:\/\//, '').replace(/\/+$/, '');
const TOKEN = String(process.env.SHOPIFY_ACCESS_TOKEN || '').trim();
const confirm = process.argv.includes('--confirm');
const onlyArg = process.argv.find((a) => a.startsWith('--only='));
const only = onlyArg ? onlyArg.slice('--only='.length).split(',').map((s) => s.trim()).filter(Boolean) : null;

const specPath = path.join(__dirname, '..', 'docs', 'dorjea-pages.json');
const specs = JSON.parse(fs.readFileSync(specPath, 'utf8')).pages
  .filter((p) => !only || only.includes(p.handle));

if (!TOKEN) {
  console.error('Missing SHOPIFY_ACCESS_TOKEN. Set it in this terminal session only.');
  process.exit(2);
}

async function call(p, init) {
  const res = await fetch('https://' + SHOP + '/admin/api/' + API_VERSION + p, Object.assign({
    headers: {
      'X-Shopify-Access-Token': TOKEN,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
  }, init || {}));
  const text = await res.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch (e) { json = null; }
  if (res.status === 401 || res.status === 403) {
    throw new Error('HTTP ' + res.status + ' ' + p + ' — token lacks page access. Add write_content (and read_content) to the app, re-authorize, then retry.');
  }
  if (!res.ok) {
    const detail = json && json.errors ? JSON.stringify(json.errors) : text.slice(0, 300);
    throw new Error('HTTP ' + res.status + ' ' + p + ' ' + detail);
  }
  return json;
}

async function upsertDescription(pageId, value) {
  if (!value) return 'skip';
  const list = await call('/pages/' + pageId + '/metafields.json?limit=250');
  const existing = (list.metafields || []).find((m) => m.namespace === 'global' && m.key === 'description_tag');
  const body = JSON.stringify({
    metafield: { namespace: 'global', key: 'description_tag', type: 'single_line_text_field', value },
  });
  if (existing) {
    await call('/metafields/' + existing.id + '.json', { method: 'PUT', body });
    return 'updated';
  }
  await call('/pages/' + pageId + '/metafields.json', { method: 'POST', body });
  return 'created';
}

(async () => {
  console.log('Shop:', SHOP);
  console.log('Spec:', path.relative(process.cwd(), specPath), '(' + specs.length + ' page(s))');

  const data = await call('/pages.json?limit=250&fields=id,handle,title,updated_at');
  const byHandle = new Map((data.pages || []).map((pg) => [pg.handle, pg]));

  const plan = specs.map((s) => ({ spec: s, live: byHandle.get(s.handle) || null }));
  for (const item of plan) {
    const s = item.spec;
    const action = item.live ? 'UPDATE' : 'CREATE';
    console.log('\n[' + action + '] /pages/' + s.handle + '  "' + s.title + '"');
    if (item.live) console.log('  live page id=' + item.live.id + ' title="' + item.live.title + '" updated_at=' + item.live.updated_at);
    console.log('  body chars=' + s.bodyHtml.length + '  meta description=' + (s.metaDescription ? s.metaDescription.length + ' chars' : 'none'));
  }

  if (!confirm) {
    console.log('\nDry run. Nothing was written. Add --confirm to apply.');
    return;
  }

  for (const item of plan) {
    const s = item.spec;
    let pageId;
    if (item.live) {
      const out = await call('/pages/' + item.live.id + '.json', {
        method: 'PUT',
        body: JSON.stringify({ page: { id: item.live.id, title: s.title, body_html: s.bodyHtml, published: true } }),
      });
      pageId = out.page.id;
      console.log('\nupdated:', s.handle, 'id=' + pageId);
    } else {
      const out = await call('/pages.json', {
        method: 'POST',
        body: JSON.stringify({ page: { title: s.title, handle: s.handle, body_html: s.bodyHtml, published: true } }),
      });
      pageId = out.page.id;
      console.log('\ncreated:', s.handle, 'id=' + pageId);
    }
    const mf = await upsertDescription(pageId, s.metaDescription);
    console.log('  meta description metafield:', mf);
    console.log('  live url: https://' + SHOP.replace('.myshopify.com', '.com') + '/pages/' + s.handle);
  }

  const after = await call('/pages.json?limit=250&fields=id,handle,title,updated_at');
  console.log('\nVerify:');
  for (const s of specs) {
    const hit = (after.pages || []).find((pg) => pg.handle === s.handle);
    console.log('  ' + (hit ? 'ok ' : 'MISSING ') + '/pages/' + s.handle + (hit ? ' updated_at=' + hit.updated_at : ''));
  }
})().catch((e) => { console.error('\nFailed:', e.message); process.exit(1); });
