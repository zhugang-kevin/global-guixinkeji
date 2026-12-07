'use strict';

const fs = require('fs');
const path = require('path');
const { requireDorjeaShop } = require('./lib/dorjea-shop');
const { createClient } = require('../server/shopify-client');
const { fromShopifyLocation } = require('../agents/lib/logistics');

const ROOT = path.resolve(__dirname, '..');
const SHOP = requireDorjeaShop(process.env);
const token = String(process.env.SHOPIFY_ACCESS_TOKEN || '').trim();
if (!token) {
  console.error('SHOPIFY_ACCESS_TOKEN is missing');
  process.exit(2);
}

const QUERY = `query Locations {
  locations(first: 20) {
    nodes {
      id
      name
      isActive
      address { countryCode provinceCode province city }
    }
  }
}`;

(async () => {
  const client = createClient({ shopDomain: SHOP, accessToken: token });
  const response = await client.request('/graphql.json', {
    method: 'POST',
    body: JSON.stringify({ query: QUERY })
  });
  const json = response && response.json;
  if (!json || json.errors) {
    throw new Error('Shopify locations query failed: ' + JSON.stringify(json && json.errors));
  }
  const nodes = (json.data && json.data.locations && json.data.locations.nodes) || [];
  const origins = nodes.map(fromShopifyLocation);
  const end = new Date();
  const localDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' }).format(end);
  const outDir = path.join(ROOT, 'docs', '_evidence');
  fs.mkdirSync(outDir, { recursive: true });
  const file = path.join(outDir, 'shopify-locations-' + localDate + '.json');
  const report = {
    schema: 'dorjea.shopify-locations.v1',
    generatedAt: end.toISOString(),
    localDate,
    shop: SHOP,
    locationCount: origins.length,
    origins,
    note: 'Origin candidates are Shopify location names and country/region only; they are not supplier provenance evidence.'
  };
  fs.writeFileSync(file, JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify({ ok: true, locationCount: origins.length, origins, file }, null, 2));
})().catch((error) => {
  console.error(JSON.stringify({ ok: false, message: String(error.message || error) }, null, 2));
  process.exit(1);
});
