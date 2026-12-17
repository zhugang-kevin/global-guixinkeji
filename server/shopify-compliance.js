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
const MAX_AUDIT = 200;
const PII_FIELDS = ['buyerName', 'email', 'phone', 'shippingName', 'address1', 'address2', 'city', 'province', 'zip', 'country'];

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

function customerMatcher(payload) {
  const p = payload || {};
  const c = p.customer || {};
  const ids = new Set((Array.isArray(p.orders_to_redact) ? p.orders_to_redact : []).map(String));
  if (c.id != null) ids.add(String(c.id));
  const email = normEmail(c.email || p.email);
  const phone = normPhone(c.phone || p.phone);
  return function match(o) {
    const ord = o || {};
    if (ord.shopifyId && ids.has(String(ord.shopifyId))) return true;
    if (ord.externalId && ids.has(String(ord.externalId))) return true;
    if (email && normEmail(ord.email) === email) return true;
    if (phone && normPhone(ord.phone) === phone) return true;
    return false;
  };
}

function handleDataRequest(shopDomain, payload) {
  const p = payload || {};
  let owner = '';
  try { const oe = shopifyService.ownerForShop(shopDomain); if (oe && oe.ok) owner = oe.owner; } catch (e) { owner = ''; }
  const match = customerMatcher(p);
  const orders = shopifyService.load().orders.filter(o => o.shopDomain === shopDomain && (match(o) || p.customer_id != null && String(o.customerId || '') === String(p.customer_id)));
  let ledgerOrders = 0;
  if (owner) {
    ledgerOrders = nodes.listOrders(owner).filter(o => String(o.orderNo || '').startsWith(shopDomain + '/') && match(o)).length;
  }
  return { received: true, requestId: String((p.data_request && p.data_request.id) || p.id || ''), ownerMatched: !!owner, ordersFound: orders.length + ledgerOrders };
}

function handleCustomerRedact(shopDomain, payload) {
  const p = payload || {};
  const match = customerMatcher(p);
  const svc = shopifyService.redactCustomer(shopDomain, match);
  const led = nodes.redactShopOrders(shopDomain, match);
  return { redacted: (svc.redacted || 0) + (led.redacted || 0), storeRecords: svc.redacted || 0, ledgerRecords: led.redacted || 0 };
}

function handleShopRedact(shopDomain) {
  const svc = shopifyService.purgeShop(shopDomain);
  const led = nodes.purgeShopOrders(shopDomain);
  const audit = loadAudit();
  const before = audit.requests.length;
  audit.requests = audit.requests.filter(r => r.shopDomain !== shopDomain);
  const removedAudit = before - audit.requests.length;
  if (removedAudit) saveAudit(audit);
  return { purged: true, storeRecords: svc.removed || 0, ledgerRecords: led.removed || 0, auditRecords: removedAudit };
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
  try { shopDomain = core.normalizeShopDomain(shopRaw); }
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

module.exports = { COMPLIANCE_TOPICS, AUDIT_FILE, isComplianceTopic, handle, processTopic };
