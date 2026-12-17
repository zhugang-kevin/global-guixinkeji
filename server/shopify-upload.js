'use strict';
// One approved SKU -> Shopify draft. Stable handle makes retries an upsert.
const crypto = require('crypto');
const store = require('./store');
const core = require('./shopify-core');
const media = require('./photo-media');
const FILE = 'shopify_uploads.json';
const MUTATION = `mutation Upload($identifier: ProductSetIdentifiers!, $input: ProductSetInput!) {
  productSet(identifier: $identifier, input: $input, synchronous: true) {
    product { id handle title status variants(first: 100) { nodes { id sku price taxable inventoryQuantity } } media(first: 100) { nodes { id alt status } } metafields(first: 50) { nodes { namespace key value } } }
    userErrors { code field message }
  }
}`;
const ACTIVATE = `mutation Activate($identifier: ProductSetIdentifiers!, $input: ProductSetInput!) { productSet(identifier: $identifier, input: $input, synchronous: true) { product { id status } userErrors { message } } }`;
const PUBLISH = `mutation Publish($id: ID!, $input: [PublicationInput!]!) { publishablePublish(id: $id, input: $input) { userErrors { message } } }`;
const VERIFY_PUBLICATION = `query Check($id: ID!, $publicationId: ID!) { product(id: $id) { id status publishedOnPublication(publicationId: $publicationId) } }`;
const CHECK_PRODUCT = `query Existing($identifier: ProductIdentifierInput!) { product: productByIdentifier(identifier: $identifier) { id handle title status variants(first: 100) { nodes { id sku price taxable inventoryQuantity } } media(first: 100) { nodes { id alt status } } metafields(first: 50) { nodes { namespace key value } } } }`;
const METAFIELDS_SET = `mutation SetProductMetafields($metafields: [MetafieldsSetInput!]!) { metafieldsSet(metafields: $metafields) { metafields { id namespace key value } userErrors { field message code } } }`;
const METAFIELD_TYPES = ['single_line_text_field', 'multi_line_text_field', 'number_integer', 'number_decimal', 'boolean', 'list.single_line_text_field', 'json'];
function cleanText(v) { return String(v == null ? '' : v).trim(); }
function deriveHandle(title, sku) {
  function slug(v) { return String(v || '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80); }
  return slug(title) || slug(sku) || ('product-' + Date.now().toString(36));
}
function normalizeSeo(p) {
  const src = p && p.seo && typeof p.seo === 'object' ? p.seo : {};
  const title = cleanText(src.title || (p && (p.metaTitle || p.meta_title))).slice(0, 70);
  const description = cleanText(src.description || (p && (p.metaDescription || p.meta_description))).slice(0, 200);
  return (title || description) ? Object.assign({}, title ? { title } : {}, description ? { description } : {}) : null;
}
function normalizeMetafields(list) {
  if (list === undefined || list === null) return { ok: true, metafields: [], errors: [] };
  if (!Array.isArray(list)) return { ok: false, metafields: [], errors: ['metafields 必须是数组'] };
  const out = [], errors = [];
  for (const raw of list.slice(0, 100)) {
    const m = raw || {};
    const namespace = cleanText(m.namespace), key = cleanText(m.key), type = cleanText(m.type);
    const badName = !/^[a-z][a-z0-9_]*$/.test(namespace) || !/^[A-Za-z][A-Za-z0-9_]*$/.test(key);
    const badType = !METAFIELD_TYPES.includes(type);
    if (badName) errors.push('metafield namespace/key 格式不支持');
    if (badType) errors.push('metafield type 不支持：' + type);
    if (badName || badType) continue;
    const value = m.value === undefined || m.value === null ? '' : String(m.value);
    if (!value) continue;
    if (value.length > 5000) { errors.push('metafield 值过长：' + key); continue; }
    const idx = out.findIndex(x => x.namespace === namespace && x.key === key);
    const row = { namespace, key, type, value };
    if (idx >= 0) out[idx] = row; else out.push(row);
  }
  return { ok: errors.length === 0, metafields: out, errors };
}
async function syncMetafields(client, ownerId, metafields) {
  if (!metafields.length) return { ok: true, metafields: [] };
  const r = await client.request('/graphql.json', { method: 'POST', body: JSON.stringify({ query: METAFIELDS_SET, variables: { metafields: metafields.map(m => ({ ownerId, namespace: m.namespace, key: m.key, type: m.type, value: m.value })) } }) });
  const payload = r.json && r.json.data && r.json.data.metafieldsSet;
  const errs = (payload && payload.userErrors) || [];
  if (r.json && r.json.errors || !payload || errs.length) {
    return { ok: false, error: String((errs[0] && errs[0].message) || (r.json && r.json.errors && r.json.errors[0] && r.json.errors[0].message) || 'Shopify 未返回 metafieldsSet 结果') };
  }
  return { ok: true, metafields: payload.metafields || [] };
}
function validate(raw) {
  const p = raw || {}, errors = [];
  const handle = cleanText(p.handle);
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(handle)) errors.push('handle 必须是稳定的小写英文/数字/连字符');
  if (!cleanText(p.title)) errors.push('title 必填');
  if (p.approved !== true) errors.push('商品资料必须先获人工批准');
  if (!Array.isArray(p.variants) || !p.variants.length) errors.push('至少需要一个变体');
  const skus = new Set();
  for (const v of p.variants || []) {
    const sku = cleanText(v.sku), price = cleanText(v.price);
    if (!sku || skus.has(sku)) errors.push('SKU 缺失或重复');
    skus.add(sku);
    if (!/^\d+(?:\.\d{1,2})?$/.test(price) || Number(price) <= 0) errors.push('价格必须是正数且最多两位小数');
    if (v.taxable !== undefined && typeof v.taxable !== 'boolean') errors.push('taxable 必须是布尔值');
    if (v.inventoryQuantities !== undefined) {
      if (!Array.isArray(v.inventoryQuantities)) errors.push('库存数量必须是数组');
      else for (const q of v.inventoryQuantities) {
        if (!/^gid:\/\/shopify\/Location\/\d+$/.test(cleanText(q.locationId))) errors.push('库存地点 ID 格式不对');
        if (!['available', 'on_hand'].includes(cleanText(q.name) || 'available')) errors.push('库存名称只能是 available 或 on_hand');
        if (!Number.isInteger(Number(q.quantity)) || Number(q.quantity) < 0) errors.push('库存数量必须是非负整数');
      }
    }
  }
  if (p.photo && !p.images?.length) errors.push('原图商品缺少图片');
  for (const f of p.images || []) {
    if (p.photo) {
      if (!media.ref(f.url) || !f.alt) errors.push('原图或图片说明缺失');
      continue;
    }
    try { const u = new URL(f.url); if (u.protocol !== 'https:' || !u.hostname) throw Error(); }
    catch { errors.push('图片必须使用可供 Shopify 读取的 HTTPS URL'); }
  }
  if (p.options && (!Array.isArray(p.options) || p.options.length > 3)) errors.push('最多三个商品选项');
  if (p.autoPublish === true && !/^gid:\/\/shopify\/Publication\/\d+$/.test(cleanText(p.publicationId))) errors.push('自动发布必须指定有效 publicationId');
  const mf = normalizeMetafields(p.metafields);
  if (!mf.ok) errors.push(...mf.errors);
  const seoRaw = p.seo || {};
  if (seoRaw && typeof seoRaw === 'object') {
    if (seoRaw.title && String(seoRaw.title).length > 70) errors.push('SEO 标题不能超过 70 字符');
    if (seoRaw.description && String(seoRaw.description).length > 200) errors.push('SEO 描述不能超过 200 字符');
  }
  return errors;
}
function buildInput(p) {
  const options = p.options || [];
  const defaultTitleOnly = options.length === 0;
  const input = {
    title: cleanText(p.title), handle: cleanText(p.handle), status: 'DRAFT',
    descriptionHtml: cleanText(p.descriptionHtml),
    vendor: cleanText(p.vendor), productType: cleanText(p.productType),
    tags: Array.isArray(p.tags) ? p.tags.map(cleanText).filter(Boolean) : [],
    productOptions: defaultTitleOnly
      ? [{ name: 'Title', position: 1, values: [{ name: 'Default Title' }] }]
      : options.map((o, i) => ({ name: cleanText(o.name), position: i + 1, values: (o.values || []).map(v => ({ name: cleanText(v) })) })),
    variants: p.variants.map(v => {
      const optionValues = (v.optionValues || []).map(x => ({ optionName: cleanText(x.optionName), name: cleanText(x.name) }));
      const out = {
        sku: cleanText(v.sku), price: cleanText(v.price),
        optionValues: optionValues.length ? optionValues : (defaultTitleOnly ? [{ optionName: 'Title', name: 'Default Title' }] : [])
      };
      if (v.taxable !== undefined) out.taxable = v.taxable !== false;
      if (Array.isArray(v.inventoryQuantities) && v.inventoryQuantities.length) {
        out.inventoryQuantities = v.inventoryQuantities.map(q => ({
          locationId: cleanText(q.locationId),
          name: cleanText(q.name) || 'available',
          quantity: Math.max(0, Math.trunc(Number(q.quantity) || 0))
        }));
      }
      return out;
    }),
    files: (p.images || []).map(f => ({ originalSource: cleanText(f.url), alt: cleanText(f.alt), contentType: 'IMAGE' })),
  };
  if (!input.files.length) delete input.files;
  const seo = normalizeSeo(p);
  if (seo) input.seo = seo;
  if (p.photo) {
    // Single-SKU photo workflow: explicitly couple options and variants in
    // productSet and deny overselling when the supplied stock runs out.
    input.productOptions = [{ name: 'Title', position: 1, values: [{ name: 'Default Title' }] }];
    input.variants[0].optionValues = [{ optionName: 'Title', name: 'Default Title' }];
    input.variants[0].inventoryItem = { tracked: true, requiresShipping: true };
    input.variants[0].inventoryPolicy = 'DENY';
  }
  return input;
}
function digest(v) { return crypto.createHash('sha256').update(JSON.stringify(v)).digest('hex'); }
function records() { return store.load(FILE, []); }
async function remoteByHandle(client, handle) {
  const r = await client.request('/graphql.json', { method: 'POST', body: JSON.stringify({ query: CHECK_PRODUCT, variables: { identifier: { handle } } }) });
  if (r.json && r.json.errors) throw Error('Shopify 商品查询失败');
  return r.json && r.json.data && r.json.data.product || null;
}
async function upload(owner, shopDomain, product, client, options) {
  const shop = core.normalizeShopDomain(shopDomain);
  if (!owner || !client || client.shopDomain !== shop) throw Error('商家或店铺客户端不匹配');
  const errors = validate(product);
  if (errors.length) return { ok: false, code: 'UPLOAD_INVALID', errors };
  const mfParsed = normalizeMetafields(product.metafields);
  if (!mfParsed.ok) return { ok: false, code: 'UPLOAD_INVALID', errors: mfParsed.errors };
  const metafields = mfParsed.metafields;
  const input = buildInput(product), key = owner + '|' + shop + '|' + input.handle;
  const hash = digest({ input, metafields, autoPublish: product.autoPublish === true, publicationId: product.publicationId || '' }), all = records(), previous = all.find(x => x.key === key);
  if (previous && previous.hash === hash && (previous.status === 'published' || (previous.status === 'verified' && product.autoPublish !== true))) return { ok: true, unchanged: true, record: previous };
  if (previous && previous.status === 'published' && previous.hash !== hash) {
    return { ok: false, code: 'LIVE_CHANGE_REVIEW_REQUIRED', record: previous, msg: '此商品已在线销售；修改会影响买家看到的版本，请先走独立变更审核' };
  }
  const previousHash = previous && previous.hash;
  if (product.photo) {
    if (!options?.listingId || !options.checkApproval?.()) return { ok: false, code: 'APPROVAL_EXPIRED', msg: '签收已失效，停止上传' };
    const reason = await media.checkStore(client);
    if (reason) return { ok: false, code: 'UPLOAD_INVALID', msg: reason, record: { status: 'manual_review' } };
  }
  const previousId = previous && previous.shopifyId;
  const record = previous || {};
  Object.assign(record, { key, owner, shopDomain: shop, handle: input.handle, hash, status: 'started', at: new Date().toISOString() });
  if (!previous) all.push(record);
  store.save(FILE, all);
  try {
    let out = await remoteByHandle(client, input.handle);
    if (out && !previous) {
      const e = Error('Shopify 已有同 Handle 商品，未确认归属，拒绝覆盖'); e.code = 'HANDLE_CONFLICT'; throw e;
    }
    if (out && previousId && out.id !== previousId) {
      const e = Error('Shopify Handle 指向不同商品，拒绝覆盖'); e.code = 'HANDLE_CONFLICT'; throw e;
    }
    if (!out || (previousId && previousHash !== hash)) {
      if (product.photo) {
        input.files = await media.stage(owner, product, client, options);
        if (!options.checkApproval()) return { ok: false, code: 'APPROVAL_EXPIRED', record: { status: 'approval_expired' } };
      }
      const response = await client.request('/graphql.json', { method: 'POST', body: JSON.stringify({ query: MUTATION, variables: { identifier: { handle: input.handle }, input } }) });
      const body = response.json || {}, payload = body.data && body.data.productSet;
      if (body.errors || !payload || (payload.userErrors || []).length || !payload.product || !payload.product.id) {
        const e = Error('Shopify 拒绝商品上传'); e.details = body.errors || (payload && payload.userErrors) || []; throw e;
      }
      out = payload.product;
    }
    if (metafields.length) {
      const synced = await syncMetafields(client, out.id, metafields);
      if (!synced.ok) { const e = Error('Shopify 商品属性写入失败：' + synced.error); e.code = 'METAFIELDS_SYNC_FAILED'; throw e; }
      const fresh = await remoteByHandle(client, input.handle);
      if (fresh) out = fresh;
    }
    const remoteVariants = out.variants && out.variants.nodes || [];
    const remoteMetafields = out.metafields && out.metafields.nodes || [];
    const remoteMedia = out.media && out.media.nodes || [];
    const remoteBySku = new Map(remoteVariants.map(v => [String(v.sku), v]));
    const variantsMatch = remoteVariants.length === input.variants.length && input.variants.every(v => {
      const r = remoteBySku.get(v.sku);
      if (!r || String(r.price) !== String(v.price)) return false;
      if (v.taxable !== undefined && !!r.taxable !== v.taxable) return false;
      if (Array.isArray(v.inventoryQuantities) && v.inventoryQuantities.length) {
        const expected = Number(v.inventoryQuantities[0].quantity);
        if (Number(r.inventoryQuantity) !== expected) return false;
      }
      return true;
    });
    const mediaMatch = remoteMedia.length >= (input.files || []).length && remoteMedia.every(m => m.status === 'READY') &&
      (!product.photo || (remoteMedia.length === input.files.length && remoteMedia.every((m, i) => m.alt === input.files[i].alt)));
    if (!mediaMatch && remoteMedia.some(m => m.status === 'UPLOADED' || m.status === 'PROCESSING')) {
      Object.assign(record, { status: 'awaiting_media', shopifyId: out.id, updatedAt: new Date().toISOString() });
      store.save(FILE, all);
      return { ok: false, code: 'SHOPIFY_MEDIA_PROCESSING', record, msg: 'Shopify 图片仍在处理，稍后自动回读' };
    }
    const metafieldsMatch = !metafields.length || metafields.every(m => remoteMetafields.some(rm => rm.namespace === m.namespace && rm.key === m.key && String(rm.value) === String(m.value)));
    if (!['DRAFT', 'ACTIVE'].includes(out.status) || out.handle !== input.handle || out.title !== input.title || !variantsMatch || !mediaMatch || !metafieldsMatch) {
      const e = Error('Shopify 回读结果与提交商品不一致'); e.details = { id: out.id, status: out.status }; throw e;
    }
    Object.assign(record, { status: 'verified', shopifyId: out.id, verifiedAt: new Date().toISOString(), variantCount: remoteVariants.length, mediaCount: remoteMedia.length });
    delete record.error; delete record.details; delete record.failedAt;
    store.save(FILE, all);
    if (product.autoPublish === true) {
      const checkApproval = options && options.checkApproval;
      if (checkApproval && !checkApproval()) {
        Object.assign(record, { status: 'approval_expired', error: '商品审核已失效，停止发布' });
        store.save(FILE, all);
        return { ok: false, code: 'APPROVAL_EXPIRED', record, msg: record.error };
      }
      if (out.status !== 'ACTIVE') {
        const active = await client.request('/graphql.json', { method: 'POST', body: JSON.stringify({ query: ACTIVATE, variables: { identifier: { id: out.id }, input: { status: 'ACTIVE' } } }) });
        const a = active.json && active.json.data && active.json.data.productSet;
        if (active.json.errors || !a || (a.userErrors || []).length || !a.product || a.product.status !== 'ACTIVE') throw Error('Shopify 商品激活失败');
      }
      if (checkApproval && !checkApproval()) {
        Object.assign(record, { status: 'approval_expired', error: '商品审核已失效，停止发布' });
        store.save(FILE, all);
        return { ok: false, code: 'APPROVAL_EXPIRED', record, msg: record.error };
      }
      const pub = await client.request('/graphql.json', { method: 'POST', body: JSON.stringify({ query: PUBLISH, variables: { id: out.id, input: [{ publicationId: product.publicationId }] } }) });
      const pp = pub.json && pub.json.data && pub.json.data.publishablePublish;
      if (pub.json.errors || !pp || (pp.userErrors || []).length) throw Error('Shopify 渠道发布失败');
      const check = await client.request('/graphql.json', { method: 'POST', body: JSON.stringify({ query: VERIFY_PUBLICATION, variables: { id: out.id, publicationId: product.publicationId } }) });
      const live = check.json && check.json.data && check.json.data.product;
      if (!live || live.status !== 'ACTIVE' || live.publishedOnPublication !== true) throw Error('Shopify 渠道发布回读未通过');
      Object.assign(record, { status: 'published', publicationId: product.publicationId, publishedAt: new Date().toISOString() });
      store.save(FILE, all);
    }
    return { ok: true, record };
  } catch (e) {
    const credentialError = e.code === 'SHOPIFY_HTTP_ERROR' && (e.status === 401 || e.status === 403);
    const status = e.code === 'HANDLE_CONFLICT' ? 'manual_review' : (credentialError ? 'credential_error' : 'needs_reconciliation');
    Object.assign(record, { status, error: credentialError ? 'Shopify 凭证失效或缺少权限' : e.message, details: product.photo ? null : e.details || null, failedAt: new Date().toISOString() });
    if (typeof record.error === 'string') record.error = record.error.slice(0, 300);
    store.save(FILE, all);
    return { ok: false, code: e.code || 'SHOPIFY_UPLOAD_UNCERTAIN', record, msg: credentialError ? 'Shopify 凭证失效或缺少权限，上传已暂停' : (e.code === 'HANDLE_CONFLICT' ? e.message : '可能已有远端草稿；核对 Shopify 后再重试') };
  }
}
module.exports = { validate, buildInput, normalizeSeo, normalizeMetafields, deriveHandle, syncMetafields, upload, records, MUTATION, METAFIELDS_SET };
