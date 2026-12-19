'use strict';
// Merchant-supplied photography only. Keep the browser's re-encoded copy out of
// shared listings, queue JSON, request logs, model usage records and the web root.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const store = require('./store');
const prefix = 'data:image/jpeg;base64,';
const digest = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const ref = url => /^photo:[a-f0-9]{64}$/.test(url);
const invalid = () => { throw Error('请选择清晰的商家原图，每款一至五张，短边至少 480 像素'); };

// Accept only the baseline JPEG profile produced by our canvas. Do not forward
// EXIF, comments, extra APP segments, filenames or arbitrary client URLs.
function parse(data) {
  if (typeof data !== 'string' || !data.startsWith(prefix) || data.length > 2100000) invalid();
  const b = Buffer.from(data.slice(prefix.length), 'base64');
  if (prefix + b.toString('base64') !== data || b.length < 26 ||
      b.readUInt16BE(0) !== 0xffd8 || b.readUInt16BE(b.length - 2) !== 0xffd9) invalid();
  let width, height;
  for (let i = 2; i + 4 < b.length;) {
    const marker = b.readUInt16BE(i), len = b.readUInt16BE(i + 2);
    if (len < 2 || i + len + 2 > b.length - 2) invalid();
    if (marker === 0xffc0) {
      if (width || len < 11) invalid();
      height = b.readUInt16BE(i + 5);
      width = b.readUInt16BE(i + 7);
      if (Math.min(width, height) < 480 || Math.max(width, height) > 2048) invalid();
    } else if (marker === 0xffda) {
      if (!width || len < 8 || i + len + 2 >= b.length - 2) invalid();
      for (let j = i + len + 2; j < b.length - 2; j++) {
        if (b[j] === 255 && b[j + 1] !== 0 && (b[j + 1] < 208 || b[j + 1] > 215)) invalid();
      }
      return { b, url: 'photo:' + digest(b), width, height };
    } else if (marker === 0xffe0) {
      if (len !== 16 || b.toString('ascii', i + 4, i + 9) !== 'JFIF\0') invalid();
    } else if (![0xffdb, 0xffc4, 0xffdd].includes(marker)) invalid();
    i += 2 + len;
  }
  invalid();
}
function unique(files) {
  if (!Array.isArray(files) || !files.length || files.length > 5) invalid();
  const rows = files.map(parse);
  if (rows.reduce((n, x) => n + x.b.length, 0) > 4 * 1024 * 1024) invalid();
  return [...new Map(rows.map(r => [r.url, r])).values()];
}
function location(L, url) {
  if (!L.owner || !L.id || !ref(url)) invalid();
  return path.join(store.DATA_DIR, 'product-photos', digest(JSON.stringify([L.owner, L.id, url])) + '.jpg');
}
function persist(L, files) {
  const rows = unique(files);
  if (rows.length !== L.shopifyImages.length || rows.some((x, i) => x.url !== L.shopifyImages[i].url)) invalid();
  fs.mkdirSync(path.dirname(location(L, rows[0].url)), { recursive: true, mode: 0o700 });
  rows.forEach(x => store.atomicWriteFile(location(L, x.url), x.b));
}
function remove(L) {
  for (const x of L.shopifyImages) {
    try { fs.unlinkSync(location(L, x.url)); }
    catch (e) { if (e.code !== 'ENOENT') throw e; }
  }
}
function read(L, x) {
  const b = fs.readFileSync(location(L, x.url));
  if ('photo:' + digest(b) !== x.url) invalid();
  return b;
}
function preview(L) {
  return L.shopifyImages.map(x => prefix + read(L, x).toString('base64'));
}

const policyQuery = 'query PhotoStore { shop { currencyCode shopPolicies { type body } } }';
async function checkStore(client) {
  const { json } = await client.request('/graphql.json', { method: 'POST', body: JSON.stringify({ query: policyQuery }) });
  const shop = json?.data?.shop;
  if (json?.errors || !Array.isArray(shop?.shopPolicies)) return '无法核对店铺币种和政策，请检查店铺授权';
  if (shop.currencyCode !== 'USD') return '店铺主币种不是美元，不能直接使用美元售价';
  const policies = shop.shopPolicies.filter(p => String(p.body || '').replace(/<[^>]*>|&nbsp;|\s/g, '').length);
  const missing = [['PRIVACY_POLICY','隐私政策'], ['REFUND_POLICY','退款政策']].filter(([key]) => !policies.some(p => p.type === key));
  return missing.length ? '请先在 Shopify 核对并发布' + missing.map(x => x[1]).join('和') : '';
}
const stageQuery = 'mutation StagePhotos($input: [StagedUploadInput!]!) { stagedUploadsCreate(input: $input) { stagedTargets { url resourceUrl parameters { name value } } userErrors { message } } }';
function stagingUrl(value, shopDomain) {
  const url = new URL(value);
  if (url.protocol !== 'https:' || url.username || url.password || url.port ||
      !(url.hostname === shopDomain || /^(?:[a-z0-9-]+\.)*shopify\.com$/.test(url.hostname) ||
        /^(?:shopify-[a-z0-9-]+\.)?storage\.googleapis\.com$/.test(url.hostname) ||
        /^shopify-[a-z0-9-]+\.s3(?:[.-][a-z0-9-]+)?\.amazonaws\.com$/.test(url.hostname))) {
    throw Error('无法确认店铺图片暂存地址');
  }
  return url.href;
}
function filenameFor(product, index) {
  const p = product || {};
  const variant = Array.isArray(p.variants) && p.variants[0] ? p.variants[0] : {};
  const raw = String(variant.sku || p.handle || 'product').trim();
  const base = raw.replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80) || 'product';
  return base + '-' + (index === 0 ? 'main' : 'detail-' + (index + 1)) + '.jpg';
}
// Executed only by the approval-checked queue. Do not persist signed targets.
async function stage(owner, product, client, opts) {
  if (!opts.checkApproval()) throw Error('签收已失效，停止图片上传');
  const L = { owner, id: opts.listingId };
  const rows = product.images.map((x, i) => ({ b: read(L, x), filename: filenameFor(product, i) }));
  const input = rows.map(x => ({ filename: x.filename, mimeType: 'image/jpeg', resource: 'IMAGE', httpMethod: 'POST' }));
  const { json } = await client.request('/graphql.json', { method: 'POST', body: JSON.stringify({ query: stageQuery, variables: { input } }) });
  const result = json?.data?.stagedUploadsCreate;
  if (json?.errors || result?.userErrors?.length || result?.stagedTargets?.length !== rows.length) throw Error('Shopify 未能分配图片位置');
  const files = [];
  for (const [i, target] of result.stagedTargets.entries()) {
    const url = stagingUrl(target.url, client.shopDomain);
    const originalSource = stagingUrl(target.resourceUrl, client.shopDomain);
    const form = new FormData();
    for (const p of target.parameters) form.append(p.name, p.value);
    form.append('file', new Blob([rows[i].b], { type: 'image/jpeg' }), rows[i].filename);
    if (!opts.checkApproval()) throw Error('签收已失效，停止图片上传');
    const r = await (opts.fetchImpl || fetch)(url, { method: 'POST', body: form, redirect: 'error', signal: AbortSignal.timeout(45000) });
    if (!r.ok) throw Error('商品图片暂存失败');
    files.push({ originalSource, alt: product.images[i].alt, contentType: 'IMAGE' });
  }
  return files;
}
module.exports = { unique, ref, preview, persist, remove, checkStore, stage, filenameFor };
