'use strict';
/* Shopify Webhook → global 商品库/订单台账 的同步桥。
   - shopify-service 仍保留原始事件；这里只做工作台可用的映射。
   - 商品：只覆盖 source=shopify-import/shopify-sync 的记录；本地人工商品不被远端覆盖。
   - 订单：金额按 Shopify 原币种记录在 currency 字段，amountUsd 保留原金额，不做汇率假换算。 */
const core = require('./shopify-core');
const storeCore = require('./store-core');
const listingCore = require('./listing-core');
const nodes = require('./ecosystem-nodes');

function htmlToText(html) {
  return String(html || '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function tagsOf(v) {
  if (Array.isArray(v)) return v.map(String).filter(Boolean);
  return String(v || '').split(',').map(x => x.trim()).filter(Boolean);
}

function findStore(owner, shopDomain) {
  const shop = core.normalizeShopDomain(shopDomain);
  return storeCore.list(owner).find(s =>
    s.platform === 'Shopify' &&
    (s.shopifyDomain === shop || String(s.shopUrl || '').replace(/^https?:\/\//, '').replace(/\/.*$/, '').toLowerCase() === shop)
  ) || null;
}

function variantMap(payload) {
  const options = Array.isArray(payload.options) ? payload.options : [];
  return (Array.isArray(payload.variants) ? payload.variants : []).map(v => {
    const optionValues = [];
    for (let i = 0; i < 3; i++) {
      const name = options[i] && options[i].name;
      const val = v['option' + (i + 1)];
      if (name && val) optionValues.push({ optionName: String(name), name: String(val) });
    }
    return {
      sku: String(v.sku || ''),
      price: String(v.price == null ? '' : v.price),
      optionValues,
      inventoryQuantity: v.inventory_quantity != null && Number.isFinite(Number(v.inventory_quantity)) ? Number(v.inventory_quantity) : null,
      taxable: v.taxable !== false
    };
  });
}

function imageMap(payload) {
  return (Array.isArray(payload.images) ? payload.images : [])
    .map(i => ({ url: String(i.src || i.url || ''), alt: String(i.alt || i.altText || '') }))
    .filter(x => x.url);
}

function statusOf(shopifyStatus) {
  return String(shopifyStatus || '').toLowerCase() === 'active' ? 'listed'
    : (String(shopifyStatus || '').toLowerCase() === 'archived' ? 'archived' : 'draft');
}

function productId(row) {
  return String(row.facts?.shopifyProductId || '').replace(/^gid:\/\/shopify\/Product\//, '');
}

function applyProduct(owner, shopDomain, payload) {
  const p = payload || {};
  const remoteId = String(p.id == null ? '' : p.id);
  if (!remoteId) return { ok: false, code: 'SHOPIFY_PRODUCT_ID_REQUIRED' };
  const store = findStore(owner, shopDomain);
  if (!store) return { ok: false, code: 'SHOPIFY_STORE_REQUIRED', shopDomain };
  const variants = variantMap(p);
  const images = imageMap(p);
  const first = variants[0] || {};
  const list = listingCore.list(owner);
  const existing = list.find(l => l.storeId === store.id && productId(l) === remoteId) ||
    list.find(l => l.storeId === store.id && !productId(l) && p.handle && l.shopifyHandle === String(p.handle));
  if (existing?.facts?.shopifyDeletedAt || Date.parse(existing?.facts?.shopifyUpdatedAt) > Date.parse(p.updated_at)) {
    return { ok: true, action: 'stale', listingId: existing.id };
  }
  // A products/update webhook can contain the first 100 variants and only
  // the GIDs for the remainder. Do not replace a full snapshot with a slice.
  const partial = Array.isArray(p.variant_gids) && p.variant_gids.length > variants.length;
  const facts = {
    shopifyProductId: remoteId,
    shopifyStatus: String(p.status || ''),
    shopifyUpdatedAt: String(p.updated_at || existing?.facts?.shopifyUpdatedAt || ''),
    inventoryIncomplete: partial || (!Array.isArray(p.variants) && existing?.facts?.inventoryIncomplete === true),
    shopifyImportedAt: new Date().toISOString()
  };
  if (existing) {
    if (existing.source === 'shopify-import' || existing.source === 'shopify-sync') {
      const patch = {
        title: p.title || existing.title,
        desc: p.body_html == null ? existing.desc : htmlToText(p.body_html),
        tags: p.tags == null ? existing.tags : tagsOf(p.tags),
        status: p.status ? statusOf(p.status) : existing.status,
        shopifyHandle: String(p.handle || existing.shopifyHandle || ''),
        shopifySku: first.sku || existing.shopifySku || '',
        shopifyVariants: Array.isArray(p.variants) && !partial ? variants : existing.shopifyVariants,
        shopifyImages: Array.isArray(p.images) ? images : existing.shopifyImages,
        facts
      };
      const r = listingCore.update(existing.id, patch, owner);
      return r.ok ? { ok: true, action: 'updated', listingId: existing.id } : r;
    }
    const r = listingCore.update(existing.id, { facts: Object.assign({}, existing.facts || {}, facts) }, owner);
    return r.ok ? { ok: true, action: 'remote-only', listingId: existing.id } : r;
  }
  const r = listingCore.add({
    title: p.title || ('Shopify ' + remoteId),
    desc: htmlToText(p.body_html),
    tags: tagsOf(p.tags),
    type: p.product_type || '',
    platform: 'Shopify',
    storeId: store.id,
    status: statusOf(p.status),
    priceUsd: null,
    source: 'shopify-sync',
    shopifyHandle: String(p.handle || ''),
    shopifySku: first.sku || '',
    shopifyVariants: variants,
    shopifyImages: images,
    facts
  }, owner);
  return r.ok ? { ok: true, action: 'created', listingId: r.listing.id } : r;
}

function applyProductDelete(owner, shopDomain, payload) {
  const remoteId = String((payload && payload.id) == null ? '' : payload.id);
  const store = findStore(owner, shopDomain);
  if (!store || !remoteId) return { ok: false, code: 'SHOPIFY_STORE_OR_ID_REQUIRED' };
  const existing = listingCore.list(owner).find(l =>
    l.storeId === store.id && productId(l) === remoteId
  );
  if (!existing) return { ok: true, action: 'missing' };
  if (existing.source !== 'shopify-import' && existing.source !== 'shopify-sync') {
    return { ok: true, action: 'remote-only-local-kept', listingId: existing.id };
  }
  const r = listingCore.update(existing.id, { status: 'archived', facts: { shopifyDeletedAt: new Date().toISOString() } }, owner);
  return r.ok ? { ok: true, action: 'archived', listingId: existing.id } : r;
}

function orderStatus(payload) {
  const o = payload || {};
  const fin = String(o.financial_status || '').toLowerCase();
  const ful = String(o.fulfillment_status || '').toLowerCase();
  if (o.cancelled_at || ['voided', 'refunded'].includes(fin)) return 'cancelled';
  if (ful === 'fulfilled') return 'fulfilled';
  return 'paid';
}

function refundStatusOf(payload) {
  const fin = String((payload && payload.financial_status) || '').toLowerCase();
  if (fin === 'refunded') return 'full';
  if (fin === 'partially_refunded') return 'partial';
  return 'none';
}

function uniqueStrings(list) {
  return Array.from(new Set((list || []).map(String).filter(Boolean)));
}

function findLedgerOrder(owner, shopDomain, externalId) {
  const store = findStore(owner, shopDomain);
  if (!store) return { ok: false, code: 'SHOPIFY_STORE_REQUIRED', shopDomain };
  const id = String(externalId || '');
  if (!id) return { ok: false, code: 'SHOPIFY_ORDER_ID_REQUIRED' };
  const direct = nodes.listOrders(owner).find(o => o.storeId === store.id && String(o.externalId || '') === id);
  if (direct) return { ok: true, store, order: direct };
  const svc = require('./shopify-service').load();
  const raw = svc.orders.find(x => x.owner === owner && x.shopDomain === core.normalizeShopDomain(shopDomain) && String(x.shopifyId || '') === id);
  if (!raw) return { ok: false, code: 'SHOPIFY_ORDER_NOT_FOUND', externalId: id };
  const orderNo = raw.shopDomain + '/' + raw.name;
  const fallback = nodes.getOrder(orderNo, owner);
  return fallback ? { ok: true, store, order: fallback } : { ok: false, code: 'SHOPIFY_ORDER_NOT_FOUND', orderNo };
}

function applyOrder(owner, shopDomain, payload) {
  const o = payload || {};
  const remoteId = String(o.id == null ? '' : o.id);
  const name = String(o.name || remoteId || '').trim();
  if (!name) return { ok: false, code: 'SHOPIFY_ORDER_ID_REQUIRED' };
  const store = findStore(owner, shopDomain);
  if (!store) return { ok: false, code: 'SHOPIFY_STORE_REQUIRED', shopDomain };
  const lineItems = Array.isArray(o.line_items) ? o.line_items : [];
  const qty = Math.max(1, lineItems.reduce((a, li) => a + (Number(li.quantity) || 0), 0));
  // The ledger holds realized orders. A subsequent orders/paid event imports
  // an authorization or pending payment once Shopify actually captures it.
  const payment = String(o.financial_status || '').trim().toLowerCase();
  if (!o.cancelled_at && !['paid', 'partially_refunded', 'refunded', 'voided'].includes(payment)) {
    return { ok: true, action: 'awaiting-payment' };
  }
  const amount = o.total_price == null || o.total_price === '' ? NaN : Number(o.total_price);
  if (!Number.isFinite(amount) || amount < 0) return { ok: false, code: 'SHOPIFY_ORDER_AMOUNT_INVALID' };
  const listings = listingCore.list(owner).filter(l => l.storeId === store.id);
  let listingId = '';
  for (const li of lineItems) {
    const sku = String(li.sku || '');
    const title = String(li.title || '');
    const hit = listings.find(l =>
      (sku && (l.shopifySku === sku || (l.shopifyVariants || []).some(v => String(v.sku) === sku))) ||
      (title && l.title === title)
    );
    if (hit) { listingId = hit.id; break; }
  }
  const addr = o.shipping_address || {};
  const customer = o.customer || {};
  const fulfillments = Array.isArray(o.fulfillments) ? o.fulfillments : [];
  const trackingNumbers = uniqueStrings(fulfillments.flatMap(f => Array.isArray(f.tracking_numbers) ? f.tracking_numbers : []));
  const trackingUrls = uniqueStrings(fulfillments.flatMap(f => Array.isArray(f.tracking_urls) ? f.tracking_urls : []));
  const buyerName = [addr.name, customer.first_name, customer.last_name].filter(Boolean).join(' ').trim() || String(customer.email || o.email || '');
  const email = String(o.email || customer.email || '');
  const address1 = String(addr.address1 || '');
  const country = String(addr.country || addr.country_code || '');
  const piiMissing = !email || !address1 || !country;
  const orderNo = shopDomain + '/' + name;
  const rec = {
    orderNo,
    storeId: store.id,
    listingId,
    qty,
    amountUsd: amount,
    currency: String(o.currency || 'USD'),
    platform: 'Shopify',
    destCountry: String(addr.country_code || (customer.default_address && customer.default_address.country_code) || ''),
    buyerName,
    email,
    phone: String(o.phone || customer.phone || addr.phone || ''),
    shippingName: String(addr.name || ''),
    address1,
    address2: String(addr.address2 || ''),
    city: String(addr.city || ''),
    province: String(addr.province || addr.province_code || ''),
    zip: String(addr.zip || ''),
    country,
    externalId: remoteId,
    customerId: String(customer.id || o.customer_id || ''),
    fulfillmentStatus: String(o.fulfillment_status || 'unfulfilled'),
    trackingNumbers,
    trackingUrls,
    refundStatus: refundStatusOf(o),
    piiMissing,
    note: String(o.note || ''),
    status: orderStatus(o)
  };
  // Only reconciliation snapshots supply the total AND the IDs. Webhook
  // deltas are applied separately and must never reset a previously seen refund.
  if (o.total_refunded != null && Number.isFinite(Number(o.total_refunded)) && Array.isArray(o.refund_ids)) {
    rec.refundedAmount = Number(o.total_refunded);
    rec.refundIds = uniqueStrings(o.refund_ids);
  }
  const added = nodes.addOrder(Object.assign({ refundedAmount: 0, refundIds: [] }, rec), owner);
  if (added.ok) return { ok: true, action: 'created', orderNo, orderId: added.order.id, piiMissing };
  if (added.code === 'EXISTS') {
    const patch = Object.assign({}, rec);
    const prior = nodes.getOrder(orderNo, owner);
    if (prior?.refundedAmount > (patch.refundedAmount || 0)) {
      delete patch.refundedAmount; delete patch.refundIds; delete patch.refundStatus;
      if (prior.refundStatus === 'full') patch.status = 'cancelled';
    }
    if (!rec.email) delete patch.email;
    if (!rec.phone) delete patch.phone;
    if (!rec.shippingName) delete patch.shippingName;
    if (!rec.address1) delete patch.address1;
    if (!rec.address2) delete patch.address2;
    if (!rec.city) delete patch.city;
    if (!rec.province) delete patch.province;
    if (!rec.zip) delete patch.zip;
    if (!rec.country) delete patch.country;
    if (!rec.trackingNumbers.length) delete patch.trackingNumbers;
    if (!rec.trackingUrls.length) delete patch.trackingUrls;
    const updated = nodes.updateOrder(orderNo, patch, owner);
    return updated.ok ? { ok: true, action: 'updated', orderNo, piiMissing } : updated;
  }
  return added;
}

function applyRefund(owner, shopDomain, payload) {
  const r = core.normalizeRefund(payload || {});
  const found = findLedgerOrder(owner, shopDomain, r.orderId);
  if (!found.ok) return found;
  const order = found.order;
  const refundId = String(r.refundId || '');
  const refundIds = Array.isArray(order.refundIds) ? order.refundIds : [];
  if (refundId && refundIds.includes(refundId)) return { ok: true, action: 'duplicate', orderNo: order.orderNo };
  // Unknown/failed or cross-currency events cannot provide a reliable delta.
  // The next GraphQL snapshot supplies the authoritative total and refund IDs.
  if (!refundId || !(r.amount > 0) || !r.currency || r.currency !== String(order.currency || '').toUpperCase()) {
    return { ok: true, action: 'awaiting-reconciliation', orderNo: order.orderNo };
  }
  const units = Math.round((Number(order.refundedAmount) || 0) * 10000) + Math.round(r.amount * 10000);
  const refunded = units / 10000;
  const gross = Math.round(Number(order.amountUsd) * 10000);
  const full = gross > 0 && units >= gross;
  const patch = {
    refundedAmount: refunded,
    refundStatus: full ? 'full' : 'partial',
    refundIds: refundId ? refundIds.concat(refundId) : refundIds
  };
  if (full) patch.status = 'cancelled';
  const updated = nodes.updateOrder(order.orderNo, patch, owner);
  return updated.ok ? { ok: true, action: 'refunded', orderNo: order.orderNo, refundedAmount: refunded, full } : updated;
}

function applyFulfillment(owner, shopDomain, payload) {
  const f = core.normalizeFulfillment(payload || {});
  const found = findLedgerOrder(owner, shopDomain, f.orderId);
  if (!found.ok) return found;
  const order = found.order;
  const shipment = String(f.shipmentStatus || '').toLowerCase();
  const patch = {
    fulfillmentStatus: shipment && shipment !== 'pending' ? 'fulfilled' : (f.status === 'success' ? 'fulfilled' : order.fulfillmentStatus || 'unfulfilled')
  };
  if (f.trackingNumbers.length) patch.trackingNumbers = uniqueStrings((order.trackingNumbers || []).concat(f.trackingNumbers));
  if (f.trackingUrls.length) patch.trackingUrls = uniqueStrings((order.trackingUrls || []).concat(f.trackingUrls));
  if (['in_transit', 'out_for_delivery', 'delivered', 'attempted_delivery'].includes(shipment)) {
    patch.fulfillmentStatus = 'fulfilled';
    if (order.status !== 'cancelled') patch.status = 'shipped';
  } else if (f.status === 'success' && order.status === 'paid') {
    patch.status = 'fulfilled';
  }
  const updated = nodes.updateOrder(order.orderNo, patch, owner);
  return updated.ok ? { ok: true, action: 'fulfillment', orderNo: order.orderNo } : updated;
}

function applyOrderEdit(owner, shopDomain, payload) {
  const orderId = String((payload && payload.order_edit && payload.order_edit.order_id) || (payload && payload.order_id) || '');
  const found = findLedgerOrder(owner, shopDomain, orderId);
  if (!found.ok) return found;
  return { ok: true, action: 'edit-recorded', orderNo: found.order.orderNo, note: '等待对账任务拉取订单最新金额' };
}

function applyEvent(event) {
  const e = event || {};
  if (!e.owner || !e.shopDomain) return { ok: false, code: 'OWNER_OR_SHOP_REQUIRED' };
  const topic = String(e.topic || '');
  if (topic === 'products/create' || topic === 'products/update') return applyProduct(e.owner, e.shopDomain, e.payload);
  if (topic === 'products/delete') return applyProductDelete(e.owner, e.shopDomain, e.payload);
  if (topic === 'app/uninstalled') return { ok: true, action: 'uninstalled', shopDomain: e.shopDomain };
  if (topic === 'orders/create' || topic === 'orders/updated' || topic === 'orders/cancelled' || topic === 'orders/paid' ||
      topic === 'orders/fulfilled' || topic === 'orders/partially_fulfilled') return applyOrder(e.owner, e.shopDomain, e.payload);
  if (topic === 'orders/edited') return applyOrderEdit(e.owner, e.shopDomain, e.payload);
  if (topic === 'refunds/create') return applyRefund(e.owner, e.shopDomain, e.payload);
  if (topic === 'fulfillments/create' || topic === 'fulfillments/update') return applyFulfillment(e.owner, e.shopDomain, e.payload);
  return { ok: true, action: 'skipped', topic };
}

module.exports = {
  htmlToText, tagsOf, findStore, findLedgerOrder, applyProduct, applyProductDelete, applyOrder,
  applyRefund, applyFulfillment, applyOrderEdit, applyEvent
};
