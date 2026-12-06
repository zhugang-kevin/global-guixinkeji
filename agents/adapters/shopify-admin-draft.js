'use strict';

const uploader = require('../../server/shopify-upload');

function fail(code, message) {
  const error = new Error(message);
  error.code = code;
  throw error;
}

function escapeHtml(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function bodyToHtml(body) {
  return String(body == null ? '' : body)
    .split(/\n{2,}/)
    .map((part) => '<p>' + escapeHtml(part).replace(/\n/g, '<br>') + '</p>')
    .join('\n');
}

function handleFrom(value) {
  return String(value == null ? '' : value)
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80)
    .replace(/-+$/g, '');
}

function normalizePrice(value) {
  const text = String(value == null ? '' : value).trim();
  if (!/^\d+(?:\.\d{1,2})?$/.test(text) || Number(text) <= 0) fail('PRICE_INVALID', 'draft price must be a positive amount');
  return text;
}

function buildProductPayload(task, shopCurrency) {
  if (!task || task.type !== 'product') fail('ONLY_PRODUCT_DRAFTS_SUPPORTED', 'this adapter only creates product drafts');
  if (!task.artifact || !task.artifact.hash) fail('ARTIFACT_REQUIRED', 'artifact hash is required');
  if (!task.audit || task.audit.result !== 'pass' || task.status !== 'scheduled') {
    fail('ARTIFACT_NOT_APPROVED', 'draft can only be created after the audit gate');
  }
  const artifact = task.artifact;
  const meta = artifact.meta || {};
  const handle = handleFrom(meta.handle || artifact.title);
  if (!handle) fail('HANDLE_REQUIRED', 'a valid product handle is required');
  if (meta.price === null || meta.price === undefined || String(meta.price).trim() === '') {
    fail('SHOPIFY_PRICE_REQUIRED', 'meta.price in the Shopify store currency is required; the CNY mandate ceiling is not a Shopify price');
  }
  if (!/^[A-Z]{3}$/.test(String(meta.currency || '').toUpperCase())) {
    fail('SHOPIFY_CURRENCY_REQUIRED', 'meta.currency must be a three-letter store currency code');
  }
  if (String(meta.currency).toUpperCase() !== shopCurrency) {
    fail('SHOPIFY_CURRENCY_MISMATCH', 'meta.currency must match the Shopify shop currency');
  }
  if (meta.priceCny === null || meta.priceCny === undefined || !Number.isFinite(Number(meta.priceCny))) {
    fail('SHOPIFY_CNY_PRICE_REQUIRED', 'meta.priceCny must contain the verified CNY equivalent used by the mandate');
  }
  if (Number(meta.priceCny) !== Number(task.priceCny)) {
    fail('SHOPIFY_CNY_PRICE_MISMATCH', 'meta.priceCny must equal the task CNY price checked by the mandate');
  }
  if (Array.isArray(meta.variants) && meta.variants.length > 1) {
    fail('MULTI_VARIANT_NOT_SUPPORTED', 'Phase 3 draft adapter supports one variant per product');
  }
  const price = normalizePrice(meta.price);
  const optionName = String(meta.optionName || 'Title').trim();
  const optionValue = String(meta.optionValue || 'Default Title').trim();
  const variants = Array.isArray(meta.variants) && meta.variants.length
    ? meta.variants.map((variant) => ({
      sku: String(variant.sku || '').trim(),
      price: normalizePrice(variant.price),
      taxable: variant.taxable !== false,
      optionValues: [{ optionName, name: optionValue }]
    }))
    : [{ sku: String(meta.sku || ('DORJEA-' + handle.replace(/-/g, '').toUpperCase())).trim(), price, taxable: true, optionValues: [{ optionName, name: optionValue }] }];
  if (variants.some((variant) => !variant.sku)) fail('SKU_REQUIRED', 'every variant needs a SKU');
  if (new Set(variants.map((variant) => variant.sku)).size !== variants.length) fail('SKU_DUPLICATE', 'variant SKUs must be unique');

  return {
    approved: true,
    handle,
    title: String(meta.title || artifact.title || '').trim(),
    descriptionHtml: meta.descriptionHtml || bodyToHtml(artifact.body),
    vendor: String(meta.vendor || 'DORJEA').trim(),
    productType: String(meta.productType || task.collection || '').trim(),
    tags: Array.isArray(meta.tags) ? meta.tags : (task.collection ? [task.collection] : []),
    options: [{ name: optionName, values: [optionValue] }],
    variants,
    images: Array.isArray(meta.images) ? meta.images : [],
    autoPublish: false
  };
}

class ShopifyAdminDraftAdapter {
  constructor(options) {
    const opts = options || {};
    this.owner = String(opts.owner || '').trim();
    this.shopDomain = String(opts.shopDomain || '').trim();
    this.shopCurrency = String(opts.shopCurrency || '').toUpperCase();
    this.client = opts.client || null;
    this.draftOnly = true;
    this.dryRun = false;
    if (!this.owner) fail('SHOPIFY_OWNER_REQUIRED', 'Shopify owner is required');
    if (!this.shopDomain) fail('SHOPIFY_SHOP_REQUIRED', 'Shopify shop domain is required');
    if (!/^[A-Z]{3}$/.test(this.shopCurrency)) fail('SHOPIFY_CURRENCY_REQUIRED', 'the Shopify shop currency is required');
    if (!this.client) fail('SHOPIFY_NOT_CONFIGURED', 'a Shopify Admin API client is required');
  }

  async verifyScopes() {
    const query = 'query ScopeCheck { currentAppInstallation { accessScopes { handle } } }';
    const response = await this.client.request('/graphql.json', { method: 'POST', body: JSON.stringify({ query }) });
    const scopes = response && response.json && response.json.data && response.json.data.currentAppInstallation && response.json.data.currentAppInstallation.accessScopes;
    if (!Array.isArray(scopes)) fail('SHOPIFY_SCOPE_QUERY_FAILED', 'could not read the installed app scopes');
    const handles = scopes.map((scope) => String(scope.handle || '')).filter(Boolean);
    if (!handles.includes('write_products')) fail('SHOPIFY_SCOPE_MISSING', 'write_products scope is missing');
    const allowed = new Set(['write_products', 'read_products', 'read_orders', 'read_fulfillments', 'read_locations']);
    const extra = handles.filter((handle) => !allowed.has(handle));
    if (extra.length) fail('SHOPIFY_SCOPE_EXCESS', 'unexpected scopes: ' + extra.join(', '));
    return handles;
  }

  async createDraft(task) {
    await this.verifyScopes();
    const payload = buildProductPayload(task, this.shopCurrency);
    const result = await uploader.upload(this.owner, this.shopDomain, payload, this.client);
    if (!result.ok) {
      return {
        ok: false,
        draftOnly: true,
        published: false,
        error: result.code || 'SHOPIFY_DRAFT_FAILED',
        detail: result
      };
    }
    return {
      ok: true,
      dryRun: false,
      draftOnly: true,
      published: false,
      id: result.record.shopifyId,
      status: result.record.status,
      record: result.record
    };
  }

  async publish(draft) {
    return {
      ok: true,
      dryRun: false,
      draftOnly: true,
      published: false,
      draftId: draft && draft.id
    };
  }
}

module.exports = { ShopifyAdminDraftAdapter, buildProductPayload };
