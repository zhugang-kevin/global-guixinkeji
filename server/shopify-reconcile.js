'use strict';
/* 漏推补偿：
   1) 同步失败的事件落盘 payload，定时重放；
   2) 按连接定时从 Shopify 拉取最近订单/商品，补齐漏掉的 Webhook。 */
const service = require('./shopify-service');
const vault = require('./shopify-vault');
const clientMod = require('./shopify-client');
const sync = require('./shopify-sync');
const core = require('./shopify-core');

let running = false;

function retryable(code) {
  return ['SHOPIFY_SYNC_FAILED', 'SHOPIFY_ORDER_NOT_FOUND', 'SHOPIFY_STORE_REQUIRED'].includes(String(code || ''));
}

function replayFailed(deps) {
  const d = deps || {};
  const events = d.events ? d.events.filter(e => !d.owners || d.owners.includes(e.owner)) : service.failedEvents(d.limit || 20, d.owners);
  const results = [];
  for (const e of events) {
    if (d.dryRun) {
      results.push({ eventId: e.eventId, topic: e.topic, action: 'preview' });
      continue;
    }
    let r;
    try {
      r = sync.applyEvent({ owner: e.owner, shopDomain: e.shopDomain, topic: e.topic, kind: e.kind, payload: e.replayPayload });
    } catch (err) {
      r = { ok: false, code: 'SHOPIFY_SYNC_FAILED' };
    }
    if (!d.dryRun) service.markSync(e.owner, e.shopDomain, e.eventId, r, r.ok ? null : e.replayPayload);
    results.push({ eventId: e.eventId, topic: e.topic, ok: !!r.ok, code: r.code || '', action: r.action || '' });
  }
  return { ok: true, dryRun: !!d.dryRun, total: results.length, failed: results.filter(r => r.ok === false).length, results };
}

async function reconcileOne(conn, deps) {
  const d = deps || {};
  const resolve = d.resolve || ((owner, shop) => vault.resolve(owner, shop));
  const create = d.createClient || clientMod.createClient;
  const credential = await resolve(conn.owner, conn.shopDomain);
  const client = create(credential);
  if (!client || typeof client.listAll !== 'function') throw Object.assign(new Error('Shopify 客户端不可用'), { code: 'SHOPIFY_CLIENT_REQUIRED' });
  // Capture the start, not the end of a long import. Preserve the overlap
  // so edits that race pagination will be seen in the next import.
  const startedAt = new Date().toISOString();
  const sinceMs = Date.parse(conn.lastSyncAt || '');
  const since = Number.isFinite(sinceMs) ? new Date(sinceMs - 5 * 60 * 1000).toISOString() : null;
  const orderPath = '/orders.json?status=any&limit=250' + (since ? '&updated_at_min=' + encodeURIComponent(since) : '');
  const productPath = '/products.json?limit=250' + (since ? '&updated_at_min=' + encodeURIComponent(since) : '');
  const errors = [];
  async function read(object, load) {
    try { return await load(); }
    catch (error) { errors.push({ object, code: error.code || 'SHOPIFY_SYNC_FAILED' }); return []; }
  }
  const orders = await read('order', () => typeof client.listOrders === 'function'
    ? client.listOrders(since ? { updatedAtMin: since } : undefined) : client.listAll(orderPath));
  const products = await read('product', () => typeof client.listProducts === 'function'
    ? client.listProducts(since ? { updatedAtMin: since } : undefined) : client.listAll(productPath));
  // If neither area was readable retain the original all-failed contract.
  if (errors.length === 2) throw Object.assign(Error('订单和商品均未读取成功'), { code: errors[0].code, errors });
  if (d.dryRun) return { ok: !errors.length, dryRun: true, orders: orders.length, products: products.length, errors };
  if (['uninstalled', 'revoked'].includes(service.load().connections.find(c =>
    c.owner === conn.owner && c.shopDomain === conn.shopDomain)?.status)) {
    return { ok: false, code: 'SHOPIFY_NOT_CONNECTED', orders: 0, products: 0, errors };
  }
  let orderCount = 0, productCount = 0;
  for (const raw of products) {
    if (!raw || raw.id == null) continue;
    const r = sync.applyProduct(conn.owner, conn.shopDomain, raw);
    if (r.ok) productCount++;
    else errors.push({ object: 'product', id: raw.id, code: r.code || 'FAILED' });
  }
  for (const raw of orders) {
    const o = core.normalizeOrder(raw);
    if (!o.shopifyId) continue;
    const r = sync.applyOrder(conn.owner, conn.shopDomain, raw);
    if (r.ok) { if (r.action !== 'awaiting-payment') orderCount++; }
    else errors.push({ object: 'order', id: o.shopifyId, code: r.code || 'FAILED' });
  }
  if (!errors.length) service.markConnectionSync(conn.owner, conn.shopDomain, { orders: orderCount, products: productCount, at: startedAt });
  else service.markConnectionError(conn.owner, conn.shopDomain, JSON.stringify(errors.slice(0, 5)));
  return { ok: !errors.length, orders: orderCount, products: productCount, errors };
}

async function reconcileAll(deps) {
  if (running) return { ok: true, skipped: 'running', total: 0 };
  running = true;
  try {
    const d = deps || {};
    const conns = (d.connections || service.load().connections || []).filter(c =>
      !['uninstalled', 'revoked', 'framework-ready'].includes(c.status) && (!d.owners || d.owners.includes(c.owner)));
    const results = [];
    for (const c of conns) {
      try {
        results.push(Object.assign({ owner: c.owner, shopDomain: c.shopDomain }, await reconcileOne(c, d)));
      } catch (e) {
        if (!d.dryRun) service.markConnectionError(c.owner, c.shopDomain, '店铺对账失败，请核对授权和网络');
        results.push({ owner: c.owner, shopDomain: c.shopDomain, ok: false, error: '店铺对账失败，请核对授权和网络', code: e.code || '' });
      }
    }
    return { ok: true, dryRun: !!d.dryRun, total: results.length, failed: results.filter(r => !r.ok).length, results };
  } finally {
    running = false;
  }
}

module.exports = { retryable, replayFailed, reconcileOne, reconcileAll };
