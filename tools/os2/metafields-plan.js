'use strict';

const fs = require('fs');
const path = require('path');

const { requireDorjeaShop } = require('../lib/dorjea-shop');

const ROOT = path.resolve(__dirname, '..', '..');
const plan = JSON.parse(fs.readFileSync(path.join(__dirname, 'metafields.json'), 'utf8'));
const ownerTypes = { product: 'PRODUCT', collection: 'COLLECTION', article: 'ARTICLE' };
const apply = process.argv.includes('--apply');
const domain = requireDorjeaShop(process.env);
const token = process.env.SHOPIFY_ACCESS_TOKEN;
const apiVersion = process.env.SHOPIFY_API_VERSION || '2026-10';

const rows = [];
for (const [owner, definitions] of Object.entries(plan)) {
  if (!ownerTypes[owner]) continue;
  for (const definition of definitions) {
    rows.push({ ownerType: ownerTypes[owner], namespace: plan.namespace, ...definition });
  }
}

console.log(`Metafield definitions: ${rows.length}`);
for (const row of rows) {
  console.log(`${row.ownerType}\t${row.namespace}.${row.key}\t${row.type}\t${row.name}`);
}

if (!apply) {
  console.log('\nDry run only. Set SHOPIFY_ACCESS_TOKEN, then run with --apply to create definitions on ' + domain + '.');
  process.exit(0);
}

if (!domain || !token) {
  console.error('\nMissing SHOPIFY_STORE_DOMAIN or SHOPIFY_ACCESS_TOKEN. Nothing was changed.');
  process.exit(2);
}

const endpoint = `https://${domain}/admin/api/${apiVersion}/graphql.json`;
const mutation = `mutation CreateMetafieldDefinition($definition: MetafieldDefinitionInput!) {
  metafieldDefinitionCreate(definition: $definition) {
    createdDefinition { id name namespace key type { name } ownerType }
    userErrors { field message code }
  }
}`;

(async () => {
  let failed = 0;
  for (const definition of rows) {
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Shopify-Access-Token': token
      },
      body: JSON.stringify({ query: mutation, variables: { definition } })
    });
    const payload = await response.json();
    const result = payload.data?.metafieldDefinitionCreate;
    if (!response.ok || payload.errors || (result?.userErrors || []).length) {
      failed += 1;
      console.error(`FAIL ${definition.ownerType} ${definition.namespace}.${definition.key}`);
      console.error(JSON.stringify(payload.errors || result?.userErrors || payload, null, 2));
    } else {
      console.log(`OK ${definition.ownerType} ${definition.namespace}.${definition.key}`);
    }
  }
  if (failed) {
    console.error(`\n${failed} definition(s) failed. No retry was attempted.`);
    process.exit(1);
  }
  console.log('\nAll definitions created or already present.');
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
