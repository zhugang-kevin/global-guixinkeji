'use strict';
/* Owner-scoped Shopify connector service. Secrets are NOT stored here; only a credentialRef.
   All writes are idempotent by (shopDomain, objectId) or (shopDomain, topic, eventId). */
const crypto = require('crypto');
const store = require('./store');
const core = require('./shopify-core');
const pii = require('./pii-crypto');

const FILE = 'shopify.json';
const MAX_EVENTS = 500;
const MAX_LOGS = 300;

function empty() { return { connections: [], products: [], orders: [], webhooks: [], logs: [] }; }
function load() {
  const raw = store.load(FILE, empty(), { throwOnCorrupt: true });
  const d = Object.assign(empty(), raw && typeof raw === 'object' ? raw : {});
  d.orders = (Array.isArray(d.orders) ? d.orders : []).map(pii.unsealOrder);
  d.webhooks = (Array.isArray(d.webhooks) ? d.webhooks : []).map((ev) => {
    if (!ev || !ev.replayPayloadEnc) return ev;
    const out = Object.assign({}, ev);
    try { out.replayPayload = pii.decryptJson(out.replayPayloadEnc); } catch (e) {
      delete out.replayPayload;
      out.replayDecryptError = true;
      out.syncCode = 'REPLAY_PAYLOAD_DECRYPT_FAILED';
    }
    delete out.replayPayloadEnc;
    return out;
  });
  return d;
}
function save(d, options) {
  const out = Object.assign(empty(), d && typeof d === 'object' ? d : {});
  out.orders = (Array.isArray(out.orders) ? out.orders : []).map(pii.sealOrder);
  out.webhooks = (Array.isArray(out.webhooks) ? out.webhooks : []).map((ev) => {
    if (ev && ev.replayDecryptError) throw new Error('REPLAY_PAYLOAD_DECRYPT_FAILED');
    if (!ev || !ev.replayPayload) return ev;
    const copy = Object.assign({}, ev);
    delete copy.replayPayload;
    copy.replayPayloadEnc = pii.encryptJson(ev.replayPayload);
    return copy;
  });
  store.save(FILE, out, options);
  return d;
}
function now() { return new Date().toISOString(); }
function hash(v) { return crypto.createHash('sha256').update(String(v)).digest('hex'); }

function connect(owner, input) {
  if (!owner) return { ok: false, code: 'OWNER_REQUIRED', msg: '缺少商家账号' };
  const b = input || {};
  let shopDomain;
  try { shopDomain = core.normalizeShopDomain(b.shopDomain); } catch (e) { return { ok: false, code: e.code, msg: e.message }; }
  const credentialRef = String(b.credentialRef || '').trim();
  if (!credentialRef) return { ok: false, code: 'SHOPIFY_CREDENTIAL_REF_REQUIRED', msg: '必须引用门户金库中的商家凭证，不能保存明文 Token' };
  const d = load();
  const existing = d.connections.find(x => x.owner === owner && x.shopDomain === shopDomain);
  const rec = {
    owner, shopDomain, credentialRef,
    scopes: Array.isArray(b.scopes) ? b.scopes.map(String) : [],
    status: 'framework-ready',
    installedAt: existing ? existing.installedAt : now(),
    updatedAt: now(),
    lastSyncAt: existing ? existing.lastSyncAt : null,
    lastError: null,
  };
  if (existing) Object.assign(existing, rec); else d.connections.push(rec);
  save(d);
  return { ok: true, connection: rec, note: '仅登记连接；真实 OAuth/Custom App 未接通前 status=framework-ready' };
}

function status(owner) {
  const d = load();
  const conns = d.connections.filter(x => x.owner === owner);
  return { ok: true, connections: conns, orders: d.orders.filter(x => x.owner === owner).length, products: d.products.filter(x => x.owner === owner).length };
}

/* Webhook 没有登录会话，只能按店铺域名找到归属商家。
   同一店铺出现多个 owner 时拒绝处理，避免把订单写进错误租户。 */
function ownerForShop(input) {
  let shopDomain;
  try { shopDomain = core.normalizeShopDomain(input); } catch (e) { return { ok: false, code: e.code }; }
  const owners = Array.from(new Set(load().connections.filter(x => x.shopDomain === shopDomain &&
    x.status !== 'uninstalled' && x.status !== 'revoked' &&
    (x.status !== 'framework-ready' || x.oauthVerifiedAt)).map(x => x.owner)));
  if (!owners.length) return { ok: false, code: 'SHOPIFY_SHOP_NOT_CONNECTED' };
  if (owners.length > 1) return { ok: false, code: 'SHOPIFY_SHOP_AMBIGUOUS' };
  return { ok: true, owner: owners[0], shopDomain };
}

/* 只在凭证与店铺归属已核实后登记；单纯排队、框架配置不是接收客户数据的授权。 */
function ensureShop(owner, input) {
  if (!owner) return { ok: false, code: 'OWNER_REQUIRED' };
  let shopDomain;
  try { shopDomain = core.normalizeShopDomain(input); } catch (e) { return { ok: false, code: e.code }; }
  const d = load();
  const existing = d.connections.find(x => x.owner === owner && x.shopDomain === shopDomain);
  if (existing) {
    if (existing.status === 'framework-ready') {
      existing.status = 'registered';
      existing.updatedAt = now();
      save(d);
    }
    return { ok: true, connection: existing, existing: true };
  }
  const rec = {
    owner, shopDomain, credentialRef: 'portal:custom_app', scopes: [],
    status: 'registered', installedAt: now(), updatedAt: now(), lastSyncAt: null, lastError: null
  };
  d.connections.push(rec); save(d);
  return { ok: true, connection: rec, existing: false };
}

function recordAuthorization(owner, shopDomain, webhooks) {
  const registered = ensureShop(owner, shopDomain);
  if (!registered.ok) return registered;
  const d = load();
  const conn = d.connections.find(c => c.owner === owner && c.shopDomain === shopDomain);
  conn.oauthVerifiedAt = now();
  conn.webhooksReady = webhooks?.ok === true;
  conn.status = 'registered';
  if (conn.uninstalledAt) {
    conn.lastSyncAt = null;
    conn.lastReconcile = null;
    conn.lastError = null;
  }
  delete conn.uninstalledAt;
  conn.updatedAt = conn.oauthVerifiedAt;
  save(d);
  return { ok: true };
}
function recordLog(d, owner, action, ok, detail) {
  d.logs.unshift({ owner, action, ok: !!ok, detail: detail || null, at: now() });
  if (d.logs.length > MAX_LOGS) d.logs.length = MAX_LOGS;
}

function upsertOrder(d, owner, order) {
  const key = owner + '|' + order.shopDomain + '|' + order.shopifyId;
  const i = d.orders.findIndex(x => (x.owner + '|' + x.shopDomain + '|' + x.shopifyId) === key);
  const rec = Object.assign({ owner, updatedAt: now() }, order);
  if (i >= 0) { d.orders[i] = Object.assign({}, d.orders[i], rec); return 'updated'; }
  d.orders.push(rec); return 'created';
}

function upsertProduct(d, owner, product) {
  const key = owner + '|' + product.shopDomain + '|' + product.shopifyId;
  const i = d.products.findIndex(x => (x.owner + '|' + x.shopDomain + '|' + x.shopifyId) === key);
  const rec = Object.assign({ owner, updatedAt: now() }, product);
  if (i >= 0) { d.products[i] = Object.assign({}, d.products[i], rec); return 'updated'; }
  d.products.push(rec); return 'created';
}

function ingestWebhook(owner, input) {
  if (!owner) return { ok: false, code: 'OWNER_REQUIRED' };
  const b = input || {};
  let shopDomain;
  try { shopDomain = core.normalizeShopDomain(b.shopDomain); } catch (e) { return { ok: false, code: e.code, msg: e.message }; }
  const topic = String(b.topic || '').trim();
  const eventId = String(b.eventId || '').trim();
  if (!topic || !eventId) return { ok: false, code: 'SHOPIFY_EVENT_ID_REQUIRED', msg: 'Webhook 必须带 topic 和 eventId' };
  const d = load();
  const prior = d.webhooks.find(x => x.owner === owner && x.shopDomain === shopDomain && x.eventId === eventId);
  const payloadHash = hash(JSON.stringify(b.payload || {}));
  if (prior) {
    if (prior.topic !== topic || prior.payloadHash !== payloadHash) {
      return { ok: false, status: 409, code: 'SHOPIFY_WEBHOOK_INGEST_FAILED' };
    }
    return { ok: true, duplicate: true, eventId, kind: prior.kind, syncOk: prior.syncOk === true };
  }
  const norm = core.normalizeWebhook(topic, b.payload || {});
  const event = { owner, shopDomain, topic, eventId, kind: norm.kind, receivedAt: now(), payloadHash };
  d.webhooks.unshift(event);
  if (d.webhooks.length > MAX_EVENTS) d.webhooks.length = MAX_EVENTS;
  let action = null;
  if (norm.kind === 'order' && norm.data.shopifyId) action = upsertOrder(d, owner, Object.assign({ shopDomain }, norm.data));
  if (norm.kind === 'product' && norm.data.shopifyId) action = upsertProduct(d, owner, Object.assign({ shopDomain }, norm.data));
  if (norm.kind === 'uninstall') {
    for (const conn of d.connections) {
      if (conn.owner === owner && conn.shopDomain === shopDomain) {
        conn.status = 'uninstalled';
        conn.uninstalledAt = now();
        conn.webhooksReady = false;
        conn.updatedAt = conn.uninstalledAt;
      }
    }
    const auth = require('./auth-core');
    if (owner === auth.shopifyOwnerFor(shopDomain)) auth.revokeUserSessions(owner);
    require('./shopify-embedded-store').remove(shopDomain);
    require('./shopify-billing').uninstall(owner, shopDomain);
    require('./shopify-app-likes').removeShop(shopDomain);
    action = 'uninstalled';
  }
  recordLog(d, owner, 'webhook:' + topic, true, { eventId, action, shopDomain });
  save(d);
  return { ok: true, duplicate: false, eventId, kind: norm.kind, action };
}

async function sync(owner, opts) {
  if (!owner) return { ok: false, code: 'OWNER_REQUIRED' };
  const o = opts || {};
  const client = o.client;
  if (!client || typeof client.listOrders !== 'function' || typeof client.listProducts !== 'function') {
    return { ok: false, code: 'SHOPIFY_CLIENT_REQUIRED' };
  }
  const d = load();
  const conn = d.connections.find(x => x.owner === owner && x.shopDomain === client.shopDomain);
  if (!conn) return { ok: false, code: 'SHOPIFY_NOT_CONNECTED' };
  const result = { ok: true, orders: 0, products: 0, errors: [] };
  try {
    const orders = await client.listOrders();
    for (const raw of orders) {
      const order = core.normalizeOrder(raw);
      if (order.shopifyId) { upsertOrder(d, owner, Object.assign({ shopDomain: conn.shopDomain }, order)); result.orders++; }
    }
    const products = await client.listProducts();
    for (const raw of products) {
      const product = core.normalizeProduct(raw);
      if (product.shopifyId) { upsertProduct(d, owner, Object.assign({ shopDomain: conn.shopDomain }, product)); result.products++; }
    }
    conn.status = 'framework-ready';
    conn.lastSyncAt = now();
    conn.lastError = null;
    recordLog(d, owner, 'sync', true, result);
  } catch (e) {
    conn.lastError = String(e && e.message || e);
    conn.status = 'sync-failed';
    result.ok = false;
    result.code = e.code || 'SHOPIFY_SYNC_FAILED';
    result.msg = conn.lastError;
    recordLog(d, owner, 'sync', false, result);
  }
  save(d);
  return result;
}

function markSync(owner, shopDomain, eventId, sync, payload) {
  const d = load();
  const e = d.webhooks.find(x => x.owner === owner && x.shopDomain === shopDomain && x.eventId === eventId);
  if (!e) return { ok: false, code: 'EVENT_NOT_FOUND' };
  e.syncOk = !!(sync && sync.ok);
  e.syncCode = (sync && sync.code) || '';
  e.syncAction = (sync && sync.action) || '';
  e.syncAt = now();
  e.syncAttempts = (Number(e.syncAttempts) || 0) + 1;
  if (e.syncOk) delete e.replayPayload;
  else if (payload) e.replayPayload = payload;
  save(d);
  return { ok: true, event: e };
}

function failedEvents(limit, owners) {
  const n = Math.max(1, Math.min(100, Number(limit) || 20));
  const data = load();
  const inactive = new Set(data.connections.filter(c => ['revoked', 'uninstalled'].includes(c.status)).map(c => c.shopDomain));
  return data.webhooks.filter(e => !inactive.has(e.shopDomain))
    .filter(e => (!owners || owners.includes(e.owner)) && e.syncOk === false && e.replayPayload && (Number(e.syncAttempts) || 0) < 5)
    .slice(0, n);
}

function markConnectionSync(owner, shopDomain, detail) {
  const d = load();
  const c = d.connections.find(x => x.owner === owner && x.shopDomain === shopDomain);
  if (!c) return { ok: false, code: 'SHOPIFY_NOT_CONNECTED' };
  c.lastSyncAt = detail?.at || now();
  c.lastError = null;
  c.lastReconcile = detail || null;
  save(d);
  return { ok: true };
}

function markConnectionError(owner, shopDomain, err) {
  const d = load();
  const c = d.connections.find(x => x.owner === owner && x.shopDomain === shopDomain);
  if (!c) return { ok: false, code: 'SHOPIFY_NOT_CONNECTED' };
  c.lastError = String(err || '');
  c.lastSyncAt = c.lastSyncAt || null;
  save(d);
  return { ok: true };
}

function redactCustomer(shopDomain, matcher) {
  let shop;
  try { shop = core.normalizeShopDomain(shopDomain); } catch (e) { return { ok: false, code: e.code }; }
  const d = load();
  const match = typeof matcher === 'function' ? matcher : () => false;
  let redacted = 0;
  for (const order of d.orders) {
    if (order.shopDomain !== shop || !match(order)) continue;
    pii.redactOrder(order);
    redacted++;
  }
  for (const ev of d.webhooks) {
    if (ev.shopDomain === shop && ev.replayPayload) {
      const payload = ev.replayPayload || {};
      const order = payload.order || payload;
      const customer = order.customer || {};
      const oid = payload.order_id || (/^orders\//.test(ev.topic || '') || ev.kind === 'order' || payload.order ? order.id : '');
      if (match({ shopifyId: oid, customerId: customer.id || order.customer_id,
        email: order.email || customer.email || order.contact_email,
        phone: order.phone || customer.phone || order.shipping_address?.phone })) delete ev.replayPayload;
    }
  }
  recordLog(d, null, 'compliance:customers/redact', true, { shopDomain: shop, redacted });
  save(d, { redaction: true });
  return { ok: true, redacted };
}

function purgeShop(shopDomain) {
  let shop;
  try { shop = core.normalizeShopDomain(shopDomain); } catch (e) { return { ok: false, code: e.code }; }
  const d = load();
  const before = d.connections.length + d.products.length + d.orders.length + d.webhooks.length + d.logs.length;
  d.connections = d.connections.filter(x => x.shopDomain !== shop);
  d.products = d.products.filter(x => x.shopDomain !== shop);
  d.orders = d.orders.filter(x => x.shopDomain !== shop);
  const erasedEvents = new Set(d.webhooks.filter(x => x.shopDomain === shop).map(x => x.eventId));
  d.webhooks = d.webhooks.filter(x => x.shopDomain !== shop);
  const embeddedOwner = require('./auth-core').shopifyOwnerFor(shop);
  d.logs = d.logs.filter(x => x.owner !== embeddedOwner && x.detail?.shopDomain !== shop && !erasedEvents.has(x.detail?.eventId));
  const after = d.connections.length + d.products.length + d.orders.length + d.webhooks.length + d.logs.length;
  save(d, { redaction: true });
  return { ok: true, removed: before - after };
}

module.exports = {
  FILE, empty, load, save, connect, status, ownerForShop, ensureShop, recordAuthorization, ingestWebhook, sync,
  upsertOrder, upsertProduct, markSync, failedEvents, markConnectionSync, markConnectionError,
  redactCustomer, purgeShop
};
