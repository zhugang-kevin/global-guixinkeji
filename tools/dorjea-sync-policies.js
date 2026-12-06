'use strict';
/* Fill blank Shopify store policies (shipping / terms) from docs/dorjea-policies.json via Admin GraphQL.
   Token comes from SHOPIFY_ACCESS_TOKEN only; it is never printed or written.
   Usage: node tools/dorjea-sync-policies.js                      (dry run)
          node tools/dorjea-sync-policies.js --confirm            (fill blank policies)
          node tools/dorjea-sync-policies.js --confirm --overwrite */
const fs = require('fs');
const path = require('path');

const API_VERSION = '2026-10';
const SHOP = (process.env.SHOPIFY_STORE_DOMAIN || 'n6x12s-7p.myshopify.com')
  .replace(/^https?:\/\//, '').replace(/\/+$/, '');
const TOKEN = String(process.env.SHOPIFY_ACCESS_TOKEN || '').trim();
const confirm = process.argv.includes('--confirm');
const overwrite = process.argv.includes('--overwrite');

const specPath = path.join(__dirname, '..', 'docs', 'dorjea-policies.json');
const specs = JSON.parse(fs.readFileSync(specPath, 'utf8')).policies;

if (!TOKEN) {
  console.error('Missing SHOPIFY_ACCESS_TOKEN. Set it in this terminal session only.');
  process.exit(2);
}

async function gql(query, variables) {
  const res = await fetch('https://' + SHOP + '/admin/api/' + API_VERSION + '/graphql.json', {
    method: 'POST',
    headers: {
      'X-Shopify-Access-Token': TOKEN,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify({ query, variables: variables || {} }),
  });
  const text = await res.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch (e) { json = null; }
  if (res.status === 401 || res.status === 403) {
    throw new Error('HTTP ' + res.status + ' — token lacks policy access. Add write_legal_policies to the app, re-authorize, then retry.');
  }
  if (!res.ok) throw new Error('HTTP ' + res.status + ' ' + (json && json.errors ? JSON.stringify(json.errors) : text.slice(0, 300)));
  if (json && json.errors) throw new Error('GraphQL: ' + JSON.stringify(json.errors));
  return json.data;
}

(async () => {
  console.log('Shop:', SHOP);
  const data = await gql('query { shop { shopPolicies { type body } } }');
  const live = new Map((data.shop.shopPolicies || []).map((p) => [p.type, p]));

  const plan = specs.map((s) => {
    const current = live.get(s.type);
    const body = current && current.body ? String(current.body).trim() : '';
    const action = !body ? 'FILL' : (overwrite ? 'OVERWRITE' : 'KEEP');
    return { spec: s, hasBody: Boolean(body), action };
  });

  for (const item of plan) {
    console.log('\n[' + item.action + '] ' + item.spec.type + (item.hasBody ? ' (existing body present)' : ' (blank)'));
    if (item.action !== 'KEEP') console.log('  draft chars=' + item.spec.bodyHtml.length);
  }

  if (!confirm) {
    console.log('\nDry run. Nothing was written. Add --confirm to fill blank policies.');
    return;
  }

  for (const item of plan) {
    if (item.action === 'KEEP') { console.log('\nkept: ' + item.spec.type); continue; }
    const out = await gql(
      'mutation($shopPolicy: ShopPolicyInput!) { shopPolicyUpdate(shopPolicy: $shopPolicy) { shopPolicy { type } userErrors { field message } } }',
      { shopPolicy: { type: item.spec.type, body: item.spec.bodyHtml } }
    );
    const errs = out.shopPolicyUpdate.userErrors || [];
    if (errs.length) throw new Error(item.spec.type + ': ' + JSON.stringify(errs));
    console.log('\nwritten: ' + out.shopPolicyUpdate.shopPolicy.type);
  }

  const after = await gql('query { shop { shopPolicies { type body } } }');
  console.log('\nVerify:');
  for (const p of after.shop.shopPolicies || []) {
    console.log('  ' + p.type.padEnd(18) + ' chars=' + String(p.body || '').trim().length);
  }
})().catch((e) => { console.error('\nFailed:', e.message); process.exit(1); });
