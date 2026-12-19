'use strict';
/* 双签通过后自动建 Shopify 刊登任务。
   前提是商品已归到本人启用中的 Shopify 店，且店铺里保存了 myshopify 域名与销售渠道。
   handle/SKU 首次自动生成并写回 Listing，之后保持稳定；内容改动仍由双签 contentHash 把关。 */
const core = require('./shopify-core');
const listingCore = require('./listing-core');
const storeCore = require('./store-core');
const signoff = require('./signoff-core');
const shopifyJobs = require('./shopify-jobs');
const shopifyOptimize = require('./shopify-optimize');
const productIntelligence = require('./product-intelligence');

const { slugify, defaultHandle, defaultSku } = require('./shopify-identity');
function optionDefs(variants) {
  const names = [], values = Object.create(null);
  for (const v of variants) {
    for (const ov of (v.optionValues || [])) {
      const name = String(ov.optionName || '').trim();
      const value = String(ov.name || '').trim();
      if (!name || !value) continue;
      if (!values[name]) { names.push(name); values[name] = []; }
      if (!values[name].includes(value)) values[name].push(value);
    }
  }
  return names.map(name => ({ name, values: values[name] }));
}

function resolveConfig(listing, store) {
  const L = listing || {}, S = store || {};
  if (S.platform !== 'Shopify') return { ok: false, code: 'SHOPIFY_STORE_REQUIRED', msg: '商品必须归到 Shopify 店铺' };
  if (S.status !== 'active') return { ok: false, code: 'SHOPIFY_STORE_REQUIRED', msg: '店铺不在营业中，不能自动上架' };
  const photo = L.source === 'merchant-photos';
  if (photo && (!require('./photo-workflow').matches(L, S) || !require('./review-core').check(L).ok)) {
    return { ok: false, code: 'REVIEW_NOT_PASSED', msg: '商品资料或店铺设置已变化，需要重新核对' };
  }
  let shopDomain;
  try { shopDomain = core.normalizeShopDomain(S.shopifyDomain || S.shopUrl || ''); }
  catch (e) { return { ok: false, code: 'SHOPIFY_DOMAIN_REQUIRED', msg: '请先在店铺设置里填 Shopify 域名（xxx.myshopify.com）' }; }
  const publicationId = String(S.shopifyPublicationId || '').trim();
  if (!/^gid:\/\/shopify\/Publication\/\d+$/.test(publicationId)) {
    return { ok: false, code: 'SHOPIFY_PUBLICATION_REQUIRED', msg: '请先在店铺设置里读取并保存销售渠道' };
  }
  const handle = String(L.shopifyHandle || defaultHandle(L)).trim();
  const sku = String(L.shopifySku || defaultSku(L)).trim();
  const locationId = String(S.shopifyLocationId || '').trim();
  const storedVariants = Array.isArray(L.shopifyVariants) ? L.shopifyVariants : [];
  if (storedVariants.some(v => v.inventoryQuantity != null && v.inventoryQuantity !== '' &&
      (!Number.isInteger(Number(v.inventoryQuantity)) || Number(v.inventoryQuantity) < 0))) {
    return { ok: false, code: 'UPLOAD_INVALID', msg: '请填写非负整数库存；未知时请留空。' };
  }
  const variants = (storedVariants.length ? storedVariants : [{ sku, price: L.priceUsd, optionValues: [] }]).map((v, i) => {
    const qty = v.inventoryQuantity === undefined || v.inventoryQuantity === null || v.inventoryQuantity === '' ? null : Number(v.inventoryQuantity);
    const out = {
      sku: String(v.sku || (sku + '-' + (i + 1))).trim(),
      price: v.price === undefined || v.price === null || v.price === '' ? L.priceUsd : v.price,
      optionValues: Array.isArray(v.optionValues) ? v.optionValues : [],
      inventoryQuantity: Number.isFinite(qty) ? qty : null,
      requiresShipping: v.requiresShipping !== false, taxable: v.taxable !== false
    };
    if (locationId && Number.isFinite(qty)) {
      out.inventoryQuantities = [{ locationId, name: 'available', quantity: Math.max(0, Math.trunc(qty)) }];
    }
    return out;
  });
  if (variants.some(v => v.inventoryQuantity !== null) && !locationId) {
    return { ok: false, code: 'SHOPIFY_LOCATION_REQUIRED', msg: '商品填了库存数量，请先在店铺设置里填库存地点' };
  }
  const images = (Array.isArray(L.shopifyImages) ? L.shopifyImages : []).map(x => ({ url: String(x && x.url || '').trim(), alt: String(x && x.alt || '') })).filter(x => x.url);
  const options = optionDefs(variants);
  if (String(L.metaTitle || '').trim().length > 70 || String(L.metaDescription || '').trim().length > 200) {
    return { ok: false, code: 'UPLOAD_INVALID', msg: '搜索标题或描述超过上限，请精简后重新签收。' };
  }
  const seoTitle = String(L.metaTitle || L.title || '').replace(/\s+/g, ' ').trim().slice(0, 70);
  const seoDescRaw = String(L.metaDescription || L.desc || '').replace(/\s+/g, ' ').trim();
  const seoDesc = (seoDescRaw.length >= 50 ? seoDescRaw : [String(L.title || '').trim(), seoDescRaw].filter(Boolean).join(' — ')).trim().slice(0, 200);
  const attrs = L.facts && typeof L.facts === 'object' ? (L.facts.c3_specs || L.facts.attributes) : null;
  const mf = attrs && typeof attrs === 'object' ? productIntelligence.toShopifyMetafields(attrs) : { ok: true, metafields: [] };
  if (!mf.ok) return { ok: false, code: 'ATTRIBUTES_INVALID', msg: '商品规格不符合 3C 属性字典', errors: mf.errors };
  const faqRaw = L.facts && Array.isArray(L.facts.faq) ? L.facts.faq : [];
  const faq = faqRaw.map(x => ({ q: String((x && (x.q || x.question)) || '').trim(), a: String((x && (x.a || x.answer)) || '').trim() })).filter(x => x.q && x.a).slice(0, 20);
  if (faq.length) {
    const productUrl = 'https://' + (S.shopifyDomain || '').replace(/^https?:\/\//i, '').replace(/\/+$/, '') + '/products/' + encodeURIComponent(String(handle || '').trim());
    const schema = {
      '@context': 'https://schema.org', '@type': 'FAQPage', '@id': productUrl + '#faq',
      mainEntity: faq.map(x => ({ '@type': 'Question', name: x.q, acceptedAnswer: { '@type': 'Answer', text: x.a } }))
    };
    mf.metafields.push({ namespace: 'guixin_seo', key: 'structured_data', type: 'json', value: JSON.stringify(schema) });
  }
  const product = {
    approved: true,
    handle,
    title: L.title,
    descriptionHtml: String(L.desc || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\n/g, '<br>'),
    tags: L.tags,
    productType: L.type,
    options,
    variants,
    images,
    autoPublish: S.shopifyAutoPublish === true,
    publicationId
  };
  if (seoTitle || seoDesc) product.seo = Object.assign({}, seoTitle ? { title: seoTitle } : {}, seoDesc ? { description: seoDesc } : {});
  if (mf.ok && mf.metafields.length) product.metafields = mf.metafields;
  if (photo) {
    const escape = x => String(x).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    product.photo = true;
    product.descriptionHtml = '<p>' + escape(L.desc) + '</p><ul>' + L.bullets.map(x => '<li>' + escape(x) + '</li>').join('') + '</ul>';
  }
  return { ok: true, shopDomain, publicationId, locationId, handle, sku, product };
}

async function autoEnqueue(owner, listingId, deps) {
  const d = Object.assign({
    listing: listingCore, store: storeCore, jobs: shopifyJobs,
    prepareQueue: shopifyOptimize.prepareQueue
  }, deps || {});
  const L0 = d.listing.get(String(listingId || ''), owner);
  if (!L0) return { ok: false, code: 'NOT_FOUND', msg: 'Listing 不存在' };
  if (L0.platform !== 'Shopify') return { ok: true, skipped: true, code: 'NOT_SHOPIFY' };
  const prepared = await d.prepareQueue({ owner, listingId: L0.id, optimize: false }, d.prepareDeps);
  if (!prepared.ok) return prepared;
  const L = prepared.listing;
  const store = L.storeId ? d.store.get(L.storeId, owner) : null;
  if (!store) return { ok: false, code: 'SHOPIFY_STORE_REQUIRED', msg: '商品还没有归到 Shopify 店铺' };
  const cfg = resolveConfig(L, store);
  if (!cfg.ok) return cfg;
  if (cfg.product.photo && !require('./photo-workflow').authorized(owner, cfg.shopDomain)) {
    return { ok: false, code: 'PREPAYMENT_STAGE_BLOCKED', msg: '该店尚未授权真实店铺验收。授权生效后，可重新提交已签收的商品。' };
  }

  const patch = {};
  if (!L.shopifyHandle) patch.shopifyHandle = cfg.handle;
  if (!L.shopifySku) patch.shopifySku = cfg.sku;
  // The fallback variant is derived, not an edit to the signed merchant specification.
  if (Object.keys(patch).length && !cfg.product.photo) d.listing.update(L.id, patch, owner);

  const result = d.jobs.enqueue(owner, L.id, cfg.shopDomain, cfg.product, prepared.approval.contentHash);
  if (!result || !result.ok) return result || { ok: false, code: 'SHOPIFY_ENQUEUE_FAILED' };
  if (typeof d.jobs.tick === 'function') {
    Promise.resolve(d.jobs.tick({ owner })).catch(() => {});
  }
  return {
    ok: true, job: result.job, unchanged: !!result.unchanged,
    shopDomain: cfg.shopDomain, publicationId: cfg.publicationId,
    handle: cfg.handle, sku: cfg.sku, seo: prepared.seo
  };
}

module.exports = { slugify, defaultHandle, defaultSku, optionDefs, resolveConfig, autoEnqueue };
