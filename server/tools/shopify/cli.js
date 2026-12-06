#!/usr/bin/env node
'use strict';
/* Shopify framework CLI. Real sync requires a merchant connection and a Custom App token.
   Token is read from SHOPIFY_ACCESS_TOKEN and is never written to disk. */
const svc = require('../../shopify-service');
const { createClient } = require('../../shopify-client');
const fs = require('fs');
const path = require('path');
const uploader = require('../../shopify-upload');
const vault = require('../../shopify-vault');

function arg(name, f) { const i = process.argv.indexOf('--' + name); return i >= 0 ? process.argv[i + 1] : f; }
const cmd = process.argv[2] || 'status';
const owner = String(arg('owner', process.env.SHOPIFY_OWNER || '')).trim();
const shop = String(arg('shop', process.env.SHOPIFY_SHOP_DOMAIN || '')).trim();
const token = String(process.env.SHOPIFY_ACCESS_TOKEN || '').trim();
const credentialRef = String(process.env.SHOPIFY_CREDENTIAL_REF || '').trim();

if (!owner) { console.error('缺少 --owner 或 SHOPIFY_OWNER'); process.exit(2); }

if (cmd === 'status') {
  console.log(JSON.stringify(svc.status(owner), null, 2));
  process.exit(0);
}
if (cmd === 'connect') {
  if (!shop || !credentialRef) { console.error('connect 需要 SHOPIFY_SHOP_DOMAIN 与 SHOPIFY_CREDENTIAL_REF'); process.exit(2); }
  const r = svc.connect(owner, { shopDomain: shop, credentialRef });
  console.log(JSON.stringify(r, null, 2));
  process.exit(r.ok ? 0 : 2);
}
if (cmd === 'sync') {
  if (!shop) { console.error('sync 需要 SHOPIFY_SHOP_DOMAIN'); process.exit(2); }
  if (!token) { console.error('BLOCKED: 缺少 SHOPIFY_ACCESS_TOKEN（Custom App 未接通时不伪造同步）'); process.exit(2); }
  const client = createClient({ shopDomain: shop, accessToken: token });
  svc.sync(owner, { client }).then(r => { console.log(JSON.stringify(r, null, 2)); process.exit(r.ok ? 0 : 2); });
  return;
}
if (cmd === 'upload') {
  const inputFile = arg('file', '');
  if (!shop || !inputFile) { console.error('upload 需要 --shop 和 --file'); process.exit(2); }
  let product;
  try { product = JSON.parse(fs.readFileSync(path.resolve(inputFile), 'utf8')); }
  catch (e) { console.error('商品文件读取失败：' + e.message); process.exit(2); }
  const errors = uploader.validate(product);
  if (errors.length) { console.error(JSON.stringify({ ok: false, errors }, null, 2)); process.exit(2); }
  const getCredential = token ? Promise.resolve({ shopDomain: shop, accessToken: token }) : vault.resolve(owner, shop);
  getCredential.then(({ accessToken }) => {
    const client = createClient({ shopDomain: shop, accessToken });
    return uploader.upload(owner, shop, product, client);
  }).then(r => { console.log(JSON.stringify(r, null, 2)); process.exit(r.ok ? 0 : 2); })
    .catch(e => { console.error(e.message); process.exit(2); });
  return;
}
console.error('用法：cli.js status|connect|sync|upload --owner <邮箱> --shop xxx.myshopify.com [--file product.json]');
process.exit(2);
