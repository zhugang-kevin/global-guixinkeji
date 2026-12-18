'use strict';
// One approved SKU -> Shopify draft. Stable handle makes retries an upsert.
const crypto = require('crypto');
const store = require('./store');
const core = require('./shopify-core');
const media = require('./photo-media');
const FILE = 'shopify_uploads.json';
const MUTATION = `mutation Upload($identifier: ProductSetIdentifiers, $input: ProductSetInput!) {
  productSet(identifier: $identifier, input: $input, synchronous: true) {
    product { id handle title status variants(first: 100) { nodes { id sku price taxable inventoryQuantity } } media(first: 100) { nodes { id alt status } } metafields(first: 50) { nodes { namespace key value } } }
    userErrors { code field message }
  }
}`;
const ACTIVATE = `mutation Activate($identifier: ProductSetIdentifiers!, $input: ProductSetInput!) { productSet(identifier: $identifier, input: $input, synchronous: true) { product { id status } userErrors { message } } }`;
const PUBLISH = `mutation Publish($id: ID!, $input: [PublicationInput!]!) { publishablePublish(id: $id, input: $input) { userErrors { message } } }`;
const VERIFY_PUBLICATION = `query Check($id: ID!, $publicationId: ID!) { product(id: $id) { id status publishedOnPublication(publicationId: $publicationId) } }`;
const CHECK_PRODUCT = `query Existing($identifier: ProductIdentifierInput!) {
  product: productByIdentifier(identifier: $identifier) {
    id handle title status seo { title description }
    remoteRef: metafield(namespace: "guixin_sync", key: "creation_ref") { value }
    variants(first: 100) { nodes { id sku price taxable inventoryQuantity selectedOptions { name value } INVENTORY_SELECTION } pageInfo { hasNextPage } }
    media(first: 100) { nodes { id alt status } pageInfo { hasNextPage } }
    metafields(first: 50) { nodes { namespace key value } }
  }
}`;
const METAFIELDS_SET = `mutation SetProductMetafields($metafields: [MetafieldsSetInput!]!) { metafieldsSet(metafields: $metafields) { metafields { id namespace key value } userErrors { field message code } } }`;
const METAFIELD_TYPES = ['single_line_text_field', 'multi_line_text_field', 'number_integer', 'number_decimal', 'boolean', 'list.single_line_text_field', 'json'];
function cleanText(v) { return String(v == null ? '' : v).trim(); }
function deriveHandle(title, sku) {
  function slug(v) { return String(v || '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80); }
  return slug(title) || slug(sku) || ('product-' + digest([cleanText(title), cleanText(sku)]).slice(0, 18));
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
  if (list.length > 25) return { ok: false, metafields: [], errors: ['一次最多写入 25 个商品属性，请精简后重新审核'] };
  for (const raw of list) {
    const m = raw || {};
    const namespace = cleanText(m.namespace), key = cleanText(m.key), type = cleanText(m.type);
    const badName = !/^[a-z][a-z0-9_]*$/.test(namespace) || !/^[A-Za-z][A-Za-z0-9_]*$/.test(key);
    const badType = !METAFIELD_TYPES.includes(type);
    if (badName) errors.push('metafield namespace/key 格式不支持');
    if (badType) errors.push('metafield type 不支持：' + type);
    if (badName || badType) continue;
    const value = m.value === undefined || m.value === null ? '' : String(m.value);
    if (!value.trim()) { errors.push('metafield 值不能为空：' + key); continue; }
    if (namespace === 'guixin_sync' || (namespace === 'global' && ['title_tag', 'description_tag'].includes(key))) {
      errors.push('系统保留字段：' + key); continue;
    }
    let valid = true;
    if (type === 'number_integer') valid = /^-?\d+$/.test(value) && Number.isSafeInteger(Number(value));
    if (type === 'number_decimal') valid = /^-?\d+(?:\.\d+)?$/.test(value) && Number.isFinite(Number(value));
    if (type === 'boolean') valid = ['true', 'false'].includes(value);
    if (type === 'single_line_text_field') valid = !/[\r\n]/.test(value);
    if (type === 'json' || type === 'list.single_line_text_field') {
      try {
        const parsed = JSON.parse(value);
        if (type !== 'json') valid = Array.isArray(parsed) && parsed.length > 0 && parsed.every(x => typeof x === 'string' && x.trim() && !/[\r\n]/.test(x));
      } catch { valid = false; }
    }
    if (!valid) { errors.push('metafield 值与类型不符：' + key); continue; }
    if (value.length > 5000) { errors.push('metafield 值过长：' + key); continue; }
    const idx = out.findIndex(x => x.namespace === namespace && x.key === key);
    const row = { namespace, key, type, value };
    if (idx >= 0) errors.push('metafield 字段重复：' + key); else out.push(row);
  }
  return { ok: errors.length === 0, metafields: out, errors };
}
async function syncMetafields(client, ownerId, metafields) {
  if (!metafields.length) return { ok: true, metafields: [] };
  if (!normalizeMetafields(metafields).ok) return { ok: false, error: '商品属性无效' };
  const r = await client.request('/graphql.json', { method: 'POST', body: JSON.stringify({ query: METAFIELDS_SET, variables: { metafields: metafields.map(m => ({ ownerId, namespace: m.namespace, key: m.key, type: m.type, value: m.value })) } }) });
  const payload = r.json && r.json.data && r.json.data.metafieldsSet;
  const errs = (payload && payload.userErrors) || [];
  if (r.json && r.json.errors || !payload || errs.length) {
    return { ok: false, error: String((errs[0] && errs[0].message) || (r.json && r.json.errors && r.json.errors[0] && r.json.errors[0].message) || 'Shopify 未返回 metafieldsSet 结果') };
  }
  if (!Array.isArray(payload.metafields) || !metafields.every(m => payload.metafields.some(row =>
    row && row.namespace === m.namespace && row.key === m.key && row.value === m.value))) return { ok: false, error: '商品属性回执不完整' };
  return { ok: true, metafields: payload.metafields };
}
function validate(raw) {
  const p = raw || {}, errors = [];
  const handle = cleanText(p.handle);
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(handle)) errors.push('handle 必须是稳定的小写英文/数字/连字符');
  if (!cleanText(p.title)) errors.push('title 必填');
  if (p.approved !== true) errors.push('商品资料必须先获人工批准');
  if (!Array.isArray(p.variants) || !p.variants.length || p.variants.length > 100) return errors.concat('需要 1 至 100 个可回读的变体');
  if (p.images != null && (!Array.isArray(p.images) || p.images.length > 100)) return errors.concat('图片清单格式或数量不正确');
  if (p.variants.length > 1 && !p.options?.length) errors.push('多变体必须提供商品选项');
  const skus = new Set();
  for (const v of p.variants) {
    if (!v || (v.optionValues != null && !Array.isArray(v.optionValues))) { errors.push('变体或选项格式无效'); continue; }
    const quantities = new Set();
    const sku = cleanText(v.sku), price = cleanText(v.price);
    if (!sku || skus.has(sku)) errors.push('SKU 缺失或重复');
    skus.add(sku);
    if (!/^\d+(?:\.\d{1,2})?$/.test(price) || Number(price) <= 0) errors.push('价格必须是正数且最多两位小数');
    if (v.taxable !== undefined && typeof v.taxable !== 'boolean') errors.push('taxable 必须是布尔值');
    if (v.inventoryQuantities !== undefined) {
      if (!Array.isArray(v.inventoryQuantities)) errors.push('库存数量必须是数组');
      else for (const q of v.inventoryQuantities) {
        if (!q) { errors.push('缺少库存地点信息'); continue; }
        if (!/^gid:\/\/shopify\/Location\/\d+$/.test(cleanText(q.locationId))) errors.push('库存地点 ID 格式不对');
        if (!['available', 'on_hand'].includes(cleanText(q.name) || 'available')) errors.push('库存名称只能是 available 或 on_hand');
        const key = [cleanText(q.locationId), cleanText(q.name) || 'available'].join('|');
        if (quantities.has(key)) errors.push('同一地点的库存类型重复');
        quantities.add(key);
        if (!cleanText(q.quantity) || !Number.isInteger(Number(q.quantity)) || Number(q.quantity) < 0 || Number(q.quantity) > 2147483647) errors.push('库存数量必须是非负整数');
      }
    }
  }
  if (p.photo && !p.images?.length) errors.push('原图商品缺少图片');
  for (const f of p.images || []) {
    if (!f) { errors.push('缺少图片信息'); continue; }
    if (p.photo) {
      if (!media.ref(f.url) || !f.alt) errors.push('原图或图片说明缺失');
      continue;
    }
    try { const u = new URL(f.url); if (u.protocol !== 'https:' || !u.hostname || u.username || u.password) throw Error(); }
    catch { errors.push('图片必须使用可供 Shopify 读取的 HTTPS URL'); }
  }
  if (p.options && (!Array.isArray(p.options) || p.options.length > 3)) errors.push('最多三个商品选项');
  if (p.autoPublish === true && !/^gid:\/\/shopify\/Publication\/\d+$/.test(cleanText(p.publicationId))) errors.push('自动发布必须指定有效 publicationId');
  const mf = normalizeMetafields(p.metafields);
  if (!mf.ok) errors.push(...mf.errors);
  if (cleanText(p.metaTitle || p.meta_title).length > 70 || cleanText(p.metaDescription || p.meta_description).length > 200) errors.push('搜索信息超出限制，请精简后再审核');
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
      if (typeof v.requiresShipping === 'boolean') out.inventoryItem = { requiresShipping: v.requiresShipping };
      if (Array.isArray(v.inventoryQuantities) && v.inventoryQuantities.length) {
        out.inventoryItem = { ...out.inventoryItem, tracked: true };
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
function records() { return store.load(FILE, [], { throwOnCorrupt: true }); }
function persist(record) {
  const latest = records();
  const index = latest.findIndex(r => r.key === record.key);
  // A compliance purge or a newer worker must not be undone by a late response.
  if (index < 0 || latest[index].attemptId !== record.attemptId) throw Error('上传任务已失效');
  latest[index] = record;
  store.save(FILE, latest);
}
function inventoryLocations(input) {
  return [...new Set(input.variants.flatMap(v => (v.inventoryQuantities || []).map(q => q.locationId)))];
}
async function remoteByHandle(client, handle, locations = []) {
  // Locations are validated Shopify GIDs, not free-form strings.
  const levels = locations.map((id, i) => 'loc' + i + ': inventoryLevel(locationId: ' + JSON.stringify(id) + ') { quantities(names: ["available","on_hand"]) { name quantity } }');
  const query = CHECK_PRODUCT.replace('INVENTORY_SELECTION', levels.length ? 'inventoryItem { ' + levels.join(' ') + ' }' : '');
  const r = await client.request('/graphql.json', { method: 'POST', body: JSON.stringify({ query, variables: { identifier: { handle } } }) });
  if (r.json?.errors?.length || !r.json?.data || !Object.hasOwn(r.json.data, 'product') ||
      (r.json.data.product !== null && !r.json.data.product?.id)) throw Error('Shopify 商品查询失败');
  return r.json.data.product;
}
function equalPrice(x, y) {
  const norm = v => /^\d+(?:\.\d+)?$/.test(String(v)) ? String(v).replace(/^0+(?=\d)/, '').replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '') : null;
  return norm(x) !== null && norm(x) === norm(y);
}
const working = new Set();
async function upload(owner, shopDomain, product, client, options) {
  const key = core.normalizeShopDomain(shopDomain) + '|' + cleanText(product?.handle);
  if (working.has(key)) return { ok: false, code: 'SHOPIFY_JOB_RUNNING', msg: '同一商品正在提交，请勿重复操作' };
  working.add(key);
  try { return await runUpload(owner, shopDomain, product, client, options); }
  finally { working.delete(key); }
}
async function runUpload(owner, shopDomain, product, client, options) {
  const shop = core.normalizeShopDomain(shopDomain);
  if (!owner || !client || client.shopDomain !== shop) throw Error('商家或店铺客户端不匹配');
  const errors = validate(product);
  if (errors.length) return { ok: false, code: 'UPLOAD_INVALID', errors };
  const mfParsed = normalizeMetafields(product.metafields);
  if (!mfParsed.ok) return { ok: false, code: 'UPLOAD_INVALID', errors: mfParsed.errors };
  const metafields = mfParsed.metafields;
  const input = buildInput(product), key = owner + '|' + shop + '|' + input.handle;
  const hash = digest({ input, metafields, autoPublish: product.autoPublish === true, publicationId: product.publicationId || '' }), all = records(), previous = all.find(x => x.key === key);
  const unchanged = previous?.hash === hash && ['verified', 'published'].includes(previous.status);
  const publishedBefore = previous?.status === 'published' || !!previous?.publishedAt;
  if (previous?.status === 'manual_review' || (previous?.listingId && options?.listingId !== previous.listingId)) {
    return { ok: false, code: 'HANDLE_CONFLICT', record: previous, msg: '商品归属未核实，请先人工核对' };
  }
  if (previous && (previous.status === 'published' || previous.publishedAt) && previous.hash !== hash) {
    return { ok: false, code: 'LIVE_CHANGE_REVIEW_REQUIRED', record: previous, msg: '此商品已在线销售；修改会影响买家看到的版本，请先走独立变更审核' };
  }
  const previousHash = previous && (previous.appliedHash || previous.hash);
  const locations = inventoryLocations(input);
  if (product.photo) {
    if (!options?.listingId || !options.checkApproval?.()) return { ok: false, code: 'APPROVAL_EXPIRED', msg: '签收已失效，停止上传' };
    const reason = await media.checkStore(client);
    if (reason) return { ok: false, code: 'UPLOAD_INVALID', msg: reason, record: { status: 'manual_review' } };
  }
  const previousId = previous && previous.shopifyId;
  const record = { ...previous, key, owner, shopDomain: shop, handle: input.handle, hash, status: 'started',
    at: new Date().toISOString(), attemptId: crypto.randomUUID(), listingId: options?.listingId || previous?.listingId || null };
  const rows = records();
  const index = rows.findIndex(r => r.key === key);
  if (previous && index < 0) return { ok: false, code: 'APPROVAL_EXPIRED' };
  if (index < 0) rows.push(record); else rows[index] = record;
  store.save(FILE, rows);
  try {
    let out = await remoteByHandle(client, input.handle, locations);
    // Reconciliation must never undo a merchant's decision to withdraw a live item.
    if (publishedBefore && out?.status !== 'ACTIVE') {
      const e = Error('已发布的商品不再处于上架状态，请核对后再操作'); e.code = 'HANDLE_CONFLICT'; throw e;
    }
    const recovered = !previousId && record.creationRef && out?.remoteRef?.value === record.creationRef && previousHash === hash && out.status === 'DRAFT';
    if ((out && !previousId && !recovered) || (!out && previousId) ||
        (out?.status === 'ACTIVE' && (previousHash !== hash || product.autoPublish !== true))) {
      const e = Error('Shopify 商品状态或归属不匹配，拒绝覆盖'); e.code = 'HANDLE_CONFLICT'; throw e;
    }
    if (out && previousId && out.id !== previousId) {
      const e = Error('Shopify Handle 指向不同商品，拒绝覆盖'); e.code = 'HANDLE_CONFLICT'; throw e;
    }
    if (!out || (previousId && previousHash !== hash)) {
      if (product.photo) {
        input.files = await media.stage(owner, product, client, options);
        if (!options.checkApproval()) return { ok: false, code: 'APPROVAL_EXPIRED', record: { status: 'approval_expired' } };
      }
      if (!product.photo && options?.checkApproval && !options.checkApproval()) {
        Object.assign(record, { status: 'approval_expired' });
        persist(record);
        return { ok: false, code: 'APPROVAL_EXPIRED', record };
      }
      if (!previousId) {
        // Create only (no handle upsert). A response lost after commit is recoverable
        // only from this random, pre-recorded store-side provenance marker.
        record.creationRef = crypto.randomUUID();
        persist(record);
        input.metafields = [{ namespace: 'guixin_sync', key: 'creation_ref', type: 'single_line_text_field', value: record.creationRef }];
      }
      const response = await client.request('/graphql.json', { method: 'POST', body: JSON.stringify({ query: MUTATION, variables: { identifier: previousId ? { id: previousId } : null, input } }) });
      const body = response.json || {}, payload = body.data && body.data.productSet;
      if (body.errors || !payload || (payload.userErrors || []).length || !payload.product || !payload.product.id) {
        const e = Error('Shopify 拒绝商品上传'); e.details = body.errors || (payload && payload.userErrors) || []; throw e;
      }
      out = payload.product;
      if (out.status !== 'DRAFT' || out.handle !== input.handle || (previousId && out.id !== previousId)) throw Error('草稿与目标不一致');
      record.shopifyId = out.id;
      record.appliedHash = hash;
      persist(record);
    }
    if (metafields.length && !unchanged && !publishedBefore) {
      if (options?.checkApproval && !options.checkApproval()) {
        Object.assign(record, { status: 'approval_expired' });
        persist(record);
        return { ok: false, code: 'APPROVAL_EXPIRED', record };
      }
      const synced = await syncMetafields(client, out.id, metafields);
      if (!synced.ok) { const e = Error('Shopify 商品属性写入失败'); e.code = 'METAFIELDS_SYNC_FAILED'; throw e; }
    }
    const fresh = await remoteByHandle(client, input.handle, locations);
    if (!fresh || fresh.id !== out.id || fresh.variants?.pageInfo?.hasNextPage || fresh.media?.pageInfo?.hasNextPage) throw Error('商品回读缺失或不完整');
    out = fresh;
    const remoteVariants = out.variants && out.variants.nodes || [];
    const remoteMetafields = out.metafields && out.metafields.nodes || [];
    const remoteMedia = out.media && out.media.nodes || [];
    const remoteBySku = new Map(remoteVariants.map(v => [String(v.sku), v]));
    const variantsMatch = remoteVariants.length === input.variants.length && input.variants.every(v => {
      const r = remoteBySku.get(v.sku);
      if (!r || !equalPrice(r.price, v.price)) return false;
      if (v.taxable !== undefined && r.taxable !== v.taxable) return false;
      if (product.options?.length && !v.optionValues.every(ov => r.selectedOptions?.some(x => x.name === ov.optionName && x.value === ov.name))) return false;
      if (Array.isArray(v.inventoryQuantities) && v.inventoryQuantities.length) {
        return v.inventoryQuantities.every(q => {
          const level = r.inventoryItem?.['loc' + locations.indexOf(q.locationId)];
          return level?.quantities?.some(x => x.name === q.name && x.quantity === q.quantity);
        });
      }
      return true;
    });
    const mediaMatch = remoteMedia.length === (input.files || []).length && remoteMedia.every((m, i) =>
      m.status === 'READY' && cleanText(m.alt) === input.files[i].alt);
    const seoMatch = !input.seo || Object.entries(input.seo).every(([key, value]) => out.seo?.[key] === value);
    if (!mediaMatch && remoteMedia.some(m => m.status === 'UPLOADED' || m.status === 'PROCESSING')) {
      Object.assign(record, { status: 'awaiting_media', shopifyId: out.id, updatedAt: new Date().toISOString() });
      persist(record);
      return { ok: false, code: 'SHOPIFY_MEDIA_PROCESSING', record, msg: 'Shopify 图片仍在处理，稍后自动回读' };
    }
    const metafieldsMatch = !metafields.length || metafields.every(m => remoteMetafields.some(rm => rm.namespace === m.namespace && rm.key === m.key && String(rm.value) === String(m.value)));
    if (!(out.status === 'DRAFT' || (out.status === 'ACTIVE' && product.autoPublish === true && previousId && previousHash === hash)) ||
        out.handle !== input.handle || out.title !== input.title || !variantsMatch || !mediaMatch || !metafieldsMatch || !seoMatch) {
      const e = Error('Shopify 回读结果与提交商品不一致'); e.details = { id: out.id, status: out.status }; throw e;
    }
    Object.assign(record, { status: 'verified', appliedHash: hash, shopifyId: out.id, verifiedAt: new Date().toISOString(), variantCount: remoteVariants.length, mediaCount: remoteMedia.length });
    delete record.error; delete record.details; delete record.failedAt;
    persist(record);
    if (product.autoPublish === true) {
      const checkApproval = options && options.checkApproval;
      if (checkApproval && !checkApproval()) {
        Object.assign(record, { status: 'approval_expired', error: '商品审核已失效，停止发布' });
        persist(record);
        return { ok: false, code: 'APPROVAL_EXPIRED', record, msg: record.error };
      }
      if (publishedBefore && out.status !== 'ACTIVE') {
        const e = Error('商品状态已变化，停止自动重新发布'); e.code = 'HANDLE_CONFLICT'; throw e;
      }
      if (out.status !== 'ACTIVE') {
        const active = await client.request('/graphql.json', { method: 'POST', body: JSON.stringify({ query: ACTIVATE, variables: { identifier: { id: out.id }, input: { status: 'ACTIVE' } } }) });
        const a = active.json && active.json.data && active.json.data.productSet;
        if (active.json.errors || !a || (a.userErrors || []).length || !a.product || a.product.id !== out.id || a.product.status !== 'ACTIVE') throw Error('Shopify 商品激活失败');
      }
      if (checkApproval && !checkApproval()) {
        Object.assign(record, { status: 'approval_expired', error: '商品审核已失效，停止发布' });
        persist(record);
        return { ok: false, code: 'APPROVAL_EXPIRED', record, msg: record.error };
      }
      if (!publishedBefore) {
        const pub = await client.request('/graphql.json', { method: 'POST', body: JSON.stringify({ query: PUBLISH, variables: { id: out.id, input: [{ publicationId: product.publicationId }] } }) });
        const pp = pub.json && pub.json.data && pub.json.data.publishablePublish;
        if (pub.json.errors || !pp || (pp.userErrors || []).length) throw Error('Shopify 渠道发布失败');
      }
      const check = await client.request('/graphql.json', { method: 'POST', body: JSON.stringify({ query: VERIFY_PUBLICATION, variables: { id: out.id, publicationId: product.publicationId } }) });
      const live = check.json && check.json.data && check.json.data.product;
      if (check.json?.errors?.length || !live || live.id !== out.id || live.status !== 'ACTIVE' || live.publishedOnPublication !== true) throw Error('Shopify 渠道发布回读未通过');
      Object.assign(record, { status: 'published', publicationId: product.publicationId, publishedAt: new Date().toISOString() });
      persist(record);
    }
    return { ok: true, unchanged: !!unchanged, record };
  } catch (e) {
    const credentialError = e.code === 'SHOPIFY_HTTP_ERROR' && (e.status === 401 || e.status === 403);
    const status = e.code === 'HANDLE_CONFLICT' ? 'manual_review' : (credentialError ? 'credential_error' : 'needs_reconciliation');
    Object.assign(record, { status, error: credentialError ? 'Shopify 凭证失效或缺少权限' : '未核实远端商品或发布状态', details: null, failedAt: new Date().toISOString() });
    if (typeof record.error === 'string') record.error = record.error.slice(0, 300);
    persist(record);
    return { ok: false, code: e.code || 'SHOPIFY_UPLOAD_UNCERTAIN', record, msg: credentialError ? 'Shopify 凭证失效或缺少权限，上传已暂停' : (e.code === 'HANDLE_CONFLICT' ? e.message : '可能已有远端草稿；核对 Shopify 后再重试') };
  }
}
module.exports = { validate, buildInput, normalizeSeo, normalizeMetafields, deriveHandle, syncMetafields, upload, records, equalPrice, MUTATION, METAFIELDS_SET };
