'use strict';
/* Shopify connector core: pure normalization, HMAC, pagination and retry helpers.
   No network, no secrets stored here. */
const crypto = require('crypto');

function trim(v) { return String(v == null ? '' : v).trim(); }

function normalizeShopDomain(input) {
  const raw = trim(input).toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/\/.*$/, '')
    .replace(/\.$/, '');
  if (!/^[a-z0-9][a-z0-9-]*\.myshopify\.com$/.test(raw)) {
    const e = new Error('shopDomain 必须是 xxx.myshopify.com');
    e.code = 'INVALID_SHOP_DOMAIN';
    throw e;
  }
  return raw;
}

function hmacBase64(rawBody, secret) {
  return crypto.createHmac('sha256', String(secret || '')).update(rawBody).digest('base64');
}

function verifyWebhook(rawBody, hmacHeader, secret) {
  if (!secret) return { ok: false, code: 'SHOPIFY_WEBHOOK_SECRET_MISSING' };
  const got = trim(hmacHeader);
  if (!got) return { ok: false, code: 'SHOPIFY_HMAC_MISSING' };
  const expected = hmacBase64(rawBody, secret);
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(got, 'utf8');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return { ok: false, code: 'SHOPIFY_HMAC_INVALID' };
  }
  return { ok: true };
}

function money(v) {
  const s = trim(v);
  if (!s) return null;
  return /^\d+(\.\d{1,4})?$/.test(s) ? s : null;
}

function normalizeProduct(raw) {
  const p = raw || {};
  const variants = (Array.isArray(p.variants) ? p.variants : []).map(v => ({
    id: String(v.id == null ? '' : v.id),
    sku: trim(v.sku),
    price: money(v.price),
    inventoryQuantity: Number.isFinite(Number(v.inventory_quantity)) ? Number(v.inventory_quantity) : null,
  }));
  return {
    shopifyId: String(p.id == null ? '' : p.id),
    title: trim(p.title),
    handle: trim(p.handle),
    status: trim(p.status) || 'unknown',
    updatedAt: trim(p.updated_at) || null,
    variants,
  };
}

function normalizeOrder(raw) {
  const o = raw || {};
  const items = (Array.isArray(o.line_items) ? o.line_items : []).map(li => ({
    id: String(li.id == null ? '' : li.id),
    sku: trim(li.sku),
    title: trim(li.title),
    quantity: Number.isFinite(Number(li.quantity)) ? Number(li.quantity) : 0,
    price: money(li.price),
  }));
  const addr = o.shipping_address || {};
  const customer = o.customer || {};
  return {
    shopifyId: String(o.id == null ? '' : o.id),
    customerId: String(customer.id || o.customer_id || ''),
    name: trim(o.name),
    createdAt: trim(o.created_at) || null,
    currency: trim(o.currency) || null,
    totalPrice: money(o.total_price),
    financialStatus: trim(o.financial_status) || null,
    fulfillmentStatus: trim(o.fulfillment_status) || null,
    email: trim(o.email || customer.email) || null,
    phone: trim(o.phone || customer.phone || addr.phone) || null,
    shippingAddress: {
      name: trim(addr.name),
      address1: trim(addr.address1),
      address2: trim(addr.address2),
      city: trim(addr.city),
      province: trim(addr.province),
      provinceCode: trim(addr.province_code),
      zip: trim(addr.zip),
      country: trim(addr.country),
      countryCode: trim(addr.country_code),
      phone: trim(addr.phone),
    },
    items,
  };
}

function normalizeRefund(raw) {
  const r = raw || {};
  const txs = Array.isArray(r.transactions) ? r.transactions : [];
  // A Shopify refund can contain failed authorizations and successful
  // transactions in the buyer's currency. Only combine settled shop money.
  const settled = txs.filter(t => t?.kind === 'refund' && t.status === 'success');
  const amounts = txs.length ? settled.map(t => {
    const shop = t.amount_set?.shop_money;
    return shop ? { amount: shop.amount, currency: shop.currency_code } : t;
  }) : [r];
  const currencies = new Set(amounts.map(t => trim(t.currency || r.currency).toUpperCase()));
  const valid = currencies.size === 1 && amounts.every(t => money(t.amount) !== null);
  const units = valid ? amounts.reduce((sum, t) => sum + Math.round(Number(t.amount) * 10000), 0) : 0;
  return {
    refundId: String(r.id == null ? '' : r.id),
    orderId: String(r.order_id == null ? '' : r.order_id),
    amount: Number.isSafeInteger(units) ? units / 10000 : 0,
    currency: valid ? [...currencies][0] || null : null,
    createdAt: trim(r.created_at) || null,
  };
}

function normalizeFulfillment(raw) {
  const f = raw || {};
  const trackingNumbers = Array.isArray(f.tracking_numbers) ? f.tracking_numbers.map(trim).filter(Boolean) : [];
  const trackingUrls = Array.isArray(f.tracking_urls) ? f.tracking_urls.map(trim).filter(Boolean) : [];
  return {
    fulfillmentId: String(f.id == null ? '' : f.id),
    orderId: String(f.order_id == null ? '' : f.order_id),
    status: trim(f.status) || null,
    shipmentStatus: trim(f.shipment_status) || null,
    trackingNumbers,
    trackingUrls,
    createdAt: trim(f.created_at) || null,
  };
}

function normalizeWebhook(topic, payload) {
  const t = trim(topic);
  if (t === 'orders/create' || t === 'orders/updated' || t === 'orders/cancelled' || t === 'orders/paid' ||
      t === 'orders/fulfilled' || t === 'orders/partially_fulfilled') {
    return { topic: t, kind: 'order', data: normalizeOrder(payload) };
  }
  if (t === 'orders/edited') {
    return { topic: t, kind: 'order_edit', data: { orderId: String((payload && payload.order_edit && payload.order_edit.order_id) || (payload && payload.order_id) || '') } };
  }
  if (t === 'refunds/create') {
    return { topic: t, kind: 'refund', data: normalizeRefund(payload) };
  }
  if (t === 'fulfillments/create' || t === 'fulfillments/update') {
    return { topic: t, kind: 'fulfillment', data: normalizeFulfillment(payload) };
  }
  if (t === 'products/create' || t === 'products/update') {
    return { topic: t, kind: 'product', data: normalizeProduct(payload) };
  }
  if (t === 'products/delete') {
    return { topic: t, kind: 'product_delete', data: { id: String((payload && payload.id) == null ? '' : payload.id) } };
  }
  if (t === 'app_subscriptions/update') {
    return { topic: t, kind: 'subscription', data: payload || {} };
  }
  if (t === 'app/uninstalled') {
    const p = payload || {};
    return { topic: t, kind: 'uninstall', data: { shopDomain: trim(p.myshopify_domain || p.domain || ''), name: trim(p.name || '') } };
  }
  return { topic: t, kind: 'other', data: payload };
}

function parseNextLink(linkHeader) {
  const s = trim(linkHeader);
  if (!s) return null;
  const parts = s.split(',');
  for (const part of parts) {
    if (/rel="next"/.test(part)) {
      const m = /<([^>]+)>/.exec(part);
      if (m) return m[1];
    }
  }
  return null;
}

function backoffMs(attempt, baseMs, maxMs) {
  const n = Math.max(0, Number(attempt) || 0);
  const base = Number(baseMs) > 0 ? Number(baseMs) : 500;
  const max = Number(maxMs) > 0 ? Number(maxMs) : 30000;
  return Math.min(max, base * Math.pow(2, n));
}

function dedupeKey(shopDomain, topic, eventId) {
  return normalizeShopDomain(shopDomain) + '|' + trim(topic) + '|' + trim(eventId);
}

module.exports = {
  normalizeShopDomain, verifyWebhook, hmacBase64, normalizeProduct, normalizeOrder,
  normalizeRefund, normalizeFulfillment, normalizeWebhook, parseNextLink, backoffMs, dedupeKey, money,
};
