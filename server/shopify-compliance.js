'use strict';
/* Shopify mandatory compliance webhooks:
   customers/data_request, customers/redact, shop/redact.
   Signed with the app client secret (public app), never with a store webhook secret. */
const crypto = require('crypto');
const core = require('./shopify-core');
const store = require('./store');
const shopifyService = require('./shopify-service');
const nodes = require('./ecosystem-nodes');

const COMPLIANCE_TOPICS = ['customers/data_request', 'customers/redact', 'shop/redact'];
const AUDIT_FILE = 'shopify-compliance.json';
const REQUEST_FILE = 'shopify-compliance-requests.json';
const MAX_AUDIT = 200;
const MAX_REQUESTS = 100;
const pii = require('./pii-crypto');
const media = require('./photo-media');
const deletionLedger = require('./deletion-ledger');
const SAFE_ORDER_FIELDS = ['shopifyId', 'externalId', 'createdAt', 'currency', 'totalPrice', 'amountUsd', 'qty', 'financialStatus', 'fulfillmentStatus', 'refundStatus', 'refundedAmount', 'status'];

function header(headers, name) {
  const h = headers || {};
  const lower = name.toLowerCase();
  for (const key of Object.keys(h)) {
    if (key.toLowerCase() === lower) return String(h[key] == null ? '' : h[key]).trim();
  }
  return '';
}
function isComplianceTopic(topic) {
  return COMPLIANCE_TOPICS.includes(String(topic || '').trim().toLowerCase());
}
function bodyText(rawBody) {
  return Buffer.isBuffer(rawBody) ? rawBody.toString('utf8') : String(rawBody == null ? '' : rawBody);
}
function hashId(v) {
  return v ? crypto.createHash('sha256').update(String(v)).digest('hex').slice(0, 16) : '';
}
function normPhone(v) { return String(v || '').replace(/[^0-9]/g, ''); }
function normEmail(v) { return String(v || '').trim().toLowerCase(); }
function loadAudit() {
  const d = store.load(AUDIT_FILE, { requests: [] });
  return { requests: Array.isArray(d && d.requests) ? d.requests : [] };
}
function saveAudit(d) {
  if (d.requests.length > MAX_AUDIT) d.requests.length = MAX_AUDIT;
  store.save(AUDIT_FILE, d);
}
function loadRequests() {
  const d = store.load(REQUEST_FILE, { requests: [] }, { throwOnCorrupt: true });
  if (!Array.isArray(d?.requests)) throw new Error('PII_REQUESTS_INVALID');
  return { requests: d.requests.map(({ ordersEnc, orders, ...r }) => {
    const rows = ordersEnc ? pii.decryptJson(ordersEnc) : orders;
    if (!Array.isArray(rows)) throw new Error('PII_REQUESTS_INVALID');
    return { ...r, orders: rows.map(scrubOrderPii) };
  }) };
}
function saveRequests(d) {
  if (d.requests.length > MAX_REQUESTS) d.requests.length = MAX_REQUESTS;
  const requests = d.requests.map(({ orders, ...r }) => ({ ...r, ordersEnc: pii.encryptJson(orders.map(scrubOrderPii)) }));
  store.save(REQUEST_FILE, { requests }, { redaction: true });
}

function customerMatcher(payload) {
  const p = payload || {};
  const c = p.customer || {};
  const customer = String(c.id ?? p.customer_id ?? '');
  const ids = new Set([p.orders_requested, p.orders_to_redact].flatMap(v => Array.isArray(v) ? v.map(String).filter(Boolean) : []));
  const email = normEmail(c.email || p.email);
  const phone = normPhone(c.phone || p.phone);
  return function match(o) {
    const ord = o || {};
    const orderId = String(ord.shopifyId || ord.externalId || '');
    if (customer && ord.customerId && String(ord.customerId) !== customer) return false;
    if (ids.size) return ids.has(orderId);
    if (customer && ord.customerId) return String(ord.customerId) === customer;
    if (email && normEmail(ord.email) === email) return true;
    if (phone && normPhone(ord.phone) === phone) return true;
    return false;
  };
}

function collectCustomerOrders(shopDomain, payload) {
  const p = payload || {};
  let owner = '';
  try { const oe = shopifyService.ownerForShop(shopDomain); if (oe && oe.ok) owner = oe.owner; } catch (e) { owner = ''; }
  const match = customerMatcher(p);
  const shopOrders = shopifyService.load().orders.filter(o => o.shopDomain === shopDomain && o.owner === owner);
  if (shopOrders.some(o => o.piiDecryptError)) throw new Error('PII_DECRYPT_FAILED');
  const svcOrders = shopOrders.filter(match);
  let ledgerOrders = [];
  if (owner) {
    const rows = nodes.listOrders(owner).filter(o => String(o.orderNo || '').startsWith(shopDomain + '/'));
    if (rows.some(o => o.piiDecryptError)) throw new Error('PII_DECRYPT_FAILED');
    ledgerOrders = rows.filter(match);
  }
  return { owner, orders: svcOrders.concat(ledgerOrders) };
}

function scrubOrderPii(order) {
  const out = {};
  for (const key of SAFE_ORDER_FIELDS) {
    const v = order?.[key];
    if (typeof v === 'number' || typeof v === 'string') out[key] = v;
  }
  return out;
}

function handleDataRequest(shopDomain, payload) {
  const p = payload || {};
  const found = collectCustomerOrders(shopDomain, p);
  const requestId = String((p.data_request && p.data_request.id) || p.id || '');
  const customerHash = hashId(p.customer?.id || p.customer_id || normEmail(p.customer?.email || p.email) || normPhone(p.customer?.phone || p.phone));
  const reqs = loadRequests();
  const existing = reqs.requests.findIndex(r => r.shopDomain === shopDomain && r.requestId === requestId && r.customerHash === customerHash);
  const exportId = 'cdr-' + hashId(shopDomain + '|' + requestId + '|' + customerHash);
  const packageRec = {
    id: exportId,
    requestId,
    shopDomain,
    owner: found.owner || '',
    customerHash,
    receivedAt: new Date().toISOString(),
    status: 'ready',
    exportedAt: null,
    orders: found.orders.map(o => scrubOrderPii(o))
  };
  if (existing >= 0) reqs.requests[existing] = Object.assign({}, reqs.requests[existing], packageRec);
  else reqs.requests.unshift(packageRec);
  saveRequests(reqs);
  return { received: true, requestId, ownerMatched: !!found.owner, ordersFound: found.orders.length, exportId };
}

function handleCustomerRedact(shopDomain, payload) {
  const p = payload || {};
  const match = customerMatcher(p);
  const matchedIds = [];
  try {
    const pre = collectCustomerOrders(shopDomain, p);
    for (const o of pre.orders) {
      const id = String(o.shopifyId || o.externalId || o.orderNo || '').trim();
      if (id) matchedIds.push(id);
    }
  } catch (e) { /* 收集失败时仍按请求中的订单编号记录删除台账 */ }
  const requested = [p.orders_to_redact, p.orders_requested].flatMap(v => Array.isArray(v) ? v.map(String).filter(Boolean) : []);
  const svc = shopifyService.redactCustomer(shopDomain, match);
  const led = nodes.redactShopOrders(shopDomain, match);
  const reqs = loadRequests();
  const before = reqs.requests.length;
  const customerHash = hashId(p.customer?.id || p.customer_id || normEmail(p.customer?.email || p.email) || normPhone(p.customer?.phone || p.phone));
  reqs.requests = reqs.requests.filter(r => {
    if (r.shopDomain !== shopDomain) return true;
    return !(customerHash && r.customerHash === customerHash) && !r.orders.some(match);
  });
  if (reqs.requests.length !== before) saveRequests(reqs);
  deletionLedger.append({
    type: 'customer', shopDomain,
    customerId: String(p.customer?.id ?? p.customer_id ?? ''),
    customerHash, orderIds: Array.from(new Set(requested.concat(matchedIds)))
  });
  return { redacted: (svc.redacted || 0) + (led.redacted || 0), storeRecords: svc.redacted || 0, ledgerRecords: led.redacted || 0, requestRecords: before - reqs.requests.length };
}

function purgeRelatedData(shopDomain) {
  const shop = String(shopDomain || '').toLowerCase();
  const out = { stores: 0, listings: 0, jobs: 0, uploads: 0, deliveries: 0, optimize: 0, drafts: 0, signoffs: 0, growth: 0, aiRuns: 0 };
  // Do not infer ownership from a display name or remove another store's rows.
  for (const [field, file] of [['draftReceipts', 'shopify_draft_receipts.json'], ['landingPages', 'merchant_landings.json'], ['appStatus', 'app_installations.json'], ['distributions', 'content_distributions.json']]) {
    const rows = store.load(file, [], { throwOnCorrupt: true });
    const kept = rows.filter(r => r.shopDomain !== shop && r.live?.shopDomain !== shop && r.shopifyPage?.shopDomain !== shop);
    out[field] = rows.length - kept.length;
    if (out[field]) store.save(file, kept, { redaction: true });
  }
  const stores = store.load('stores.json', [], { throwOnCorrupt: true });
  const removedStores = Array.isArray(stores) ? stores.filter(s => String(s && s.shopifyDomain || '').toLowerCase() === shop) : [];
  const storeIds = new Set(removedStores.map(s => String(s.id)));
  const owners = new Set(removedStores.map(s => s.owner).filter(Boolean));
  // An interrupted installation can have a scoped shop account before store binding.
  const embeddedOwner = require('./auth-core').shopifyOwnerFor(shop);
  owners.add(embeddedOwner);
  const storeNames = new Set(removedStores.map(s => String(s.name || '').toLowerCase()).filter(Boolean));
  if (removedStores.length) {
    store.save('stores.json', stores.filter(s => String(s && s.shopifyDomain || '').toLowerCase() !== shop), { redaction: true });
    out.stores = removedStores.length;
  }
  const remainingStores = (Array.isArray(stores) ? stores : []).filter(s => String(s && s.shopifyDomain || '').toLowerCase() !== shop);
  const ownersWithRemaining = new Set(remainingStores.map(s => s.owner).filter(Boolean));
  const ownersDone = Array.from(owners).filter(o => !ownersWithRemaining.has(o));

  const listings = store.load('listings.json', []);
  const removedListings = Array.isArray(listings) ? listings.filter(l => storeIds.has(String(l && l.storeId)) || (l && l.facts && String(l.facts.shopifyDomain || '').toLowerCase() === shop)) : [];
  const listingIds = new Set(removedListings.map(l => String(l.id)));
  if (removedListings.length) {
    for (const l of removedListings) {
      if (Array.isArray(l.shopifyImages)) media.remove({ ...l, shopifyImages: l.shopifyImages.filter(x => media.ref(x?.url)) });
    }
    store.save('listings.json', listings.filter(l => !removedListings.includes(l)), { redaction: true });
    out.listings = removedListings.length;
  }

  const deliveries = store.load('shopify-deliveries.json', []);
  if (Array.isArray(deliveries)) {
    const kept = deliveries.filter(r => String(r && r.shopDomain || '').toLowerCase() !== shop);
    if (kept.length !== deliveries.length) { store.save('shopify-deliveries.json', kept); out.deliveries = deliveries.length - kept.length; }
  }
  const jobs = store.load('shopify_jobs.json', []);
  if (Array.isArray(jobs)) {
    const kept = jobs.filter(j => String(j && j.shopDomain || '').toLowerCase() !== shop && !listingIds.has(String(j && j.listingId)));
    if (kept.length !== jobs.length) { store.save('shopify_jobs.json', kept); out.jobs = jobs.length - kept.length; }
  }
  const uploads = store.load('shopify_uploads.json', []);
  if (Array.isArray(uploads)) {
    const kept = uploads.filter(r => String(r && r.shopDomain || '').toLowerCase() !== shop);
    if (kept.length !== uploads.length) { store.save('shopify_uploads.json', kept); out.uploads = uploads.length - kept.length; }
  }
  const optimize = store.load('shopify_optimize.json', []);
  if (Array.isArray(optimize)) {
    const kept = optimize.filter(r => !listingIds.has(String(r && r.listingId)) && !ownersDone.includes(r && r.owner));
    if (kept.length !== optimize.length) { store.save('shopify_optimize.json', kept); out.optimize = optimize.length - kept.length; }
  }
  const signoffs = store.load('listing_signoffs.json', []);
  if (Array.isArray(signoffs)) {
    const kept = signoffs.filter(r => !listingIds.has(String(r && r.listingId)) && !ownersDone.includes(r && r.owner));
    if (kept.length !== signoffs.length) { store.save('listing_signoffs.json', kept); out.signoffs = signoffs.length - kept.length; }
  }
  const drafts = store.load('copy_drafts.json', {});
  if (drafts && typeof drafts === 'object' && !Array.isArray(drafts)) {
    let changed = false;
    for (const owner of Object.keys(drafts)) {
      if (ownersDone.includes(owner)) { delete drafts[owner]; changed = true; out.drafts++; continue; }
      if (!owners.has(owner) || !drafts[owner] || typeof drafts[owner] !== 'object') continue;
      for (const type of Object.keys(drafts[owner])) {
        const d = drafts[owner][type];
        const shopVal = String(d && d.shop || '').toLowerCase();
        if (shopVal && (shopVal === shop || storeNames.has(shopVal))) { delete drafts[owner][type]; changed = true; out.drafts++; }
      }
      if (!Object.keys(drafts[owner]).length) delete drafts[owner];
    }
    if (changed) store.save('copy_drafts.json', drafts, { redaction: true });
  }
  const growth = store.load('growth.json', null);
  if (growth && typeof growth === 'object') {
    let changed = false;
    const removedRecipeIds = new Set();
    for (const row of (Array.isArray(growth.recipes) ? growth.recipes : [])) {
      if (!row || typeof row !== 'object') continue;
      const hit = ownersDone.includes(row.owner)
        || (row.listingId && listingIds.has(String(row.listingId)))
        || (row.productId && listingIds.has(String(row.productId)));
      if (hit && row.id !== undefined && row.id !== null) removedRecipeIds.add(String(row.id));
    }
    for (const key of Object.keys(growth)) {
      if (!Array.isArray(growth[key])) continue;
      const before = growth[key].length;
      growth[key] = growth[key].filter(row => {
        if (!row || typeof row !== 'object') return true;
        if (ownersDone.includes(row.owner)) return false;
        if (row.listingId && listingIds.has(String(row.listingId))) return false;
        if (row.productId && listingIds.has(String(row.productId))) return false;
        if (row.recipeId && removedRecipeIds.has(String(row.recipeId))) return false;
        if (row.variants && Array.isArray(row.variants) && row.variants.some(v => v && removedRecipeIds.has(String(v.recipeId)))) return false;
        return true;
      });
      if (growth[key].length !== before) { out.growth += before - growth[key].length; changed = true; }
    }
    if (changed) store.save('growth.json', growth);
  }
  const aiRuns = store.load('ai_runs.json', null);
  if (Array.isArray(aiRuns)) {
    const kept = aiRuns.filter(r => !ownersDone.includes(r && r.owner) && !listingIds.has(String(r && r.listingId)));
    if (kept.length !== aiRuns.length) { store.save('ai_runs.json', kept); out.aiRuns = aiRuns.length - kept.length; }
  }
  return out;
}

function handleShopRedact(shopDomain) {
  require('./shopify-embedded-store').remove(shopDomain);
  require('./shopify-billing').remove(shopDomain);
  require('./shopify-app-likes').removeShop(shopDomain);
  require('./auth-core').forgetShopifyShop(shopDomain);
  const svc = shopifyService.purgeShop(shopDomain);
  const led = nodes.purgeShopOrders(shopDomain);
  const related = purgeRelatedData(shopDomain);
  const reqs = loadRequests();
  const beforeReqs = reqs.requests.length;
  reqs.requests = reqs.requests.filter(r => r.shopDomain !== shopDomain);
  if (reqs.requests.length !== beforeReqs) saveRequests(reqs);
  const audit = loadAudit();
  const before = audit.requests.length;
  audit.requests = audit.requests.filter(r => r.shopDomain !== shopDomain);
  const removedAudit = before - audit.requests.length;
  if (removedAudit) saveAudit(audit);
  deletionLedger.append({ type: 'shop', shopDomain: String(shopDomain || '').toLowerCase() });
  return { purged: true, storeRecords: svc.removed || 0, ledgerRecords: led.removed || 0, auditRecords: removedAudit, requestRecords: beforeReqs - reqs.requests.length, related };
}

function deletionMatcher(entry) {
  const e = entry || {};
  const ids = new Set((Array.isArray(e.orderIds) ? e.orderIds : []).map(String).filter(Boolean));
  const customerId = String(e.customerId || '');
  const customerHash = String(e.customerHash || '');
  return function match(o) {
    const ord = o || {};
    const orderId = String(ord.shopifyId || ord.externalId || '').trim();
    const orderNo = String(ord.orderNo || '');
    const trailing = orderNo.includes('/#') ? orderNo.slice(orderNo.lastIndexOf('/#') + 2) : '';
    if (ids.size && (ids.has(orderId) || (trailing && ids.has(trailing)))) return true;
    if (customerId && String(ord.customerId || '') === customerId) return true;
    if (customerHash) {
      const h = hashId(ord.customerId || normEmail(ord.email) || normPhone(ord.phone));
      if (h && h === customerHash) return true;
    }
    return false;
  };
}

// 恢复备份后重放删除台账：商店级删除重新清理；客户级删除再次抹除 PII。
function applyDeletionEntry(entry) {
  const e = entry || {};
  if (e.type === 'shop') return Object.assign({ ok: true, type: 'shop', replayed: true }, handleShopRedact(e.shopDomain));
  if (e.type === 'customer') {
    const match = deletionMatcher(e);
    const svc = shopifyService.redactCustomer(e.shopDomain, match);
    const led = nodes.redactShopOrders(e.shopDomain, match);
    const reqs = loadRequests();
    const before = reqs.requests.length;
    reqs.requests = reqs.requests.filter(r => {
      if (r.shopDomain !== e.shopDomain) return true;
      if (e.customerHash && r.customerHash === e.customerHash) return false;
      return !Array.isArray(r.orders) || !r.orders.some(match);
    });
    if (reqs.requests.length !== before) saveRequests(reqs);
    return { ok: true, type: 'customer', replayed: true, redacted: (svc.redacted || 0) + (led.redacted || 0), requestRecords: before - reqs.requests.length };
  }
  return { ok: true, type: String(e.type || 'unknown'), skipped: true };
}

function listRequests(owner) {
  const email = normEmail(owner);
  const reqs = loadRequests();
  return reqs.requests.filter(r => r.owner && normEmail(r.owner) === email).map(r => ({
    id: r.id, requestId: r.requestId, shopDomain: r.shopDomain, customerHash: r.customerHash,
    receivedAt: r.receivedAt, status: r.status, exportedAt: r.exportedAt || null, ordersCount: (r.orders || []).length
  }));
}

function exportRequest(owner, id) {
  const email = normEmail(owner);
  const reqs = loadRequests();
  const r = reqs.requests.find(x => email && x.id === String(id || '') && normEmail(x.owner) === email);
  if (!r) return { ok: false, code: 'NOT_FOUND', status: 404, msg: '数据请求不存在或不属于当前账号' };
  if (!r.exportedAt) { r.exportedAt = new Date().toISOString(); r.status = 'exported'; saveRequests(reqs); }
  return { ok: true, request: Object.assign({}, r, { exportedAt: r.exportedAt, status: r.status }) };
}

function processTopic(topic, shopDomain, payload) {
  if (topic === 'customers/data_request') return handleDataRequest(shopDomain, payload);
  if (topic === 'customers/redact') return handleCustomerRedact(shopDomain, payload);
  if (topic === 'shop/redact') return handleShopRedact(shopDomain);
  return { skipped: true };
}

async function handle(input, deps) {
  const d = deps || {};
  const headers = (input && input.headers) || {};
  const topicRaw = d.topicOverride || header(headers, 'x-shopify-topic');
  const topic = String(topicRaw || '').trim().toLowerCase();
  if (!isComplianceTopic(topic)) {
    return { ok: false, code: 'SHOPIFY_COMPLIANCE_TOPIC_INVALID', status: 400, msg: 'Unsupported compliance topic' };
  }
  const appSecret = String(d.appSecret || process.env.SHOPIFY_APP_CLIENT_SECRET || '').trim();
  if (!appSecret) {
    return { ok: false, code: 'SHOPIFY_COMPLIANCE_SECRET_MISSING', status: 500, msg: 'App client secret is not configured' };
  }
  const hmac = header(headers, 'x-shopify-hmac-sha256');
  if (!hmac) {
    return { ok: false, code: 'SHOPIFY_HMAC_MISSING', status: 401, msg: 'Missing webhook HMAC' };
  }
  const rawBody = bodyText(input && input.rawBody);
  const verified = core.verifyWebhook(rawBody, hmac, appSecret);
  if (!verified.ok) {
    return { ok: false, code: 'SHOPIFY_HMAC_INVALID', status: 401, msg: 'Invalid webhook HMAC' };
  }
  let payload;
  try { payload = rawBody ? JSON.parse(rawBody) : {}; }
  catch (e) { return { ok: false, code: 'INVALID_JSON', status: 400, msg: 'Webhook body is not valid JSON' }; }

  const shopRaw = header(headers, 'x-shopify-shop-domain') || (payload && payload.shop_domain) || '';
  let shopDomain;
  try {
    shopDomain = core.normalizeShopDomain(shopRaw);
    if (!payload || typeof payload !== 'object' || Array.isArray(payload) ||
        (payload.shop_domain && core.normalizeShopDomain(payload.shop_domain) !== shopDomain)) throw new Error('shop mismatch');
  }
  catch (e) {
    return { ok: false, code: 'INVALID_SHOP_DOMAIN', status: 400, msg: 'Invalid shop domain' };
  }

  const audit = loadAudit();
  const eventKey = header(headers, 'x-shopify-event-id') || header(headers, 'x-shopify-webhook-id') || (payload && payload.id) || '';
  const entry = {
    id: eventKey ? hashId(eventKey) : hashId(topic + shopDomain + rawBody),
    topic,
    shopDomain,
    receivedAt: new Date().toISOString(),
    payloadHash: hashId(rawBody)
  };
  if (topic === 'customers/data_request') {
    entry.customerHash = hashId((payload.customer && (payload.customer.id || payload.customer.email)) || '');
    entry.requestId = String((payload.data_request && payload.data_request.id) || payload.id || '').slice(0, 80);
  }

  let result;
  try {
    result = (typeof d.processTopic === 'function') ? d.processTopic(topic, shopDomain, payload) : processTopic(topic, shopDomain, payload);
  } catch (e) {
    return { ok: false, code: 'SHOPIFY_COMPLIANCE_FAILED', status: 500, msg: 'Compliance processing failed' };
  }

  if (topic !== 'shop/redact') {
    const existing = audit.requests.findIndex(r => r.id === entry.id && r.topic === entry.topic && r.shopDomain === entry.shopDomain);
    const merged = Object.assign({}, entry, {
      status: topic === 'customers/redact' ? 'redacted' : 'recorded',
      result: topic === 'customers/data_request' ? { ordersFound: result.ordersFound || 0 } : { redacted: result.redacted || 0 }
    });
    if (existing >= 0) audit.requests[existing] = merged; else audit.requests.unshift(merged);
    saveAudit(audit);
  }

  const safe = {};
  if (result) Object.assign(safe, result);
  return Object.assign({ ok: true, status: 200, topic, shopDomain }, safe);
}

module.exports = {
  COMPLIANCE_TOPICS, AUDIT_FILE, REQUEST_FILE, isComplianceTopic, handle, processTopic,
  listRequests, exportRequest, collectCustomerOrders, purgeRelatedData,
  handleShopRedact, handleCustomerRedact, applyDeletionEntry, deletionMatcher
};
