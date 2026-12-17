// ============================================================
// ecosystem-nodes.js — 上游 / 中游 / 下游生态建模与真实数据流
// ------------------------------------------------------------
// 业务链路：上游（货源供给：产能/库存/交期）
//            → 中游（平台中台：Listing 资产、报关、物流）
//            → 下游（海外销售渠道：Etsy/Amazon/Shopify 成交）
//            → 回写（成交额进入结算结汇中台）
// 此前完全没有建模，模块之间只靠人肉理解。这里把三段节点、边、
// 数据流落成真实记录与可统计的图，任何一环缺失都能看出来。
// 零依赖。
// ============================================================
const store = require('./store');
const semantic = require('./semantic');
const listing = require('./listing-core');
const settlement = require('./settlement-core');
const platforms = require('./platforms');
const storeCore = require('./store-core');
const pii = require('./pii-crypto');

const SUPPLY_FILE = 'supply.json';
const ORDER_FILE = 'orders.json';

function loadSupply() { return store.load(SUPPLY_FILE, []); }
function saveSupply(a) { store.save(SUPPLY_FILE, a); }
function loadOrders() {
  const arr = store.load(ORDER_FILE, []);
  return Array.isArray(arr) ? arr.map(pii.unsealOrder) : [];
}
function saveOrders(a) { store.save(ORDER_FILE, (Array.isArray(a) ? a : []).map(pii.sealOrder)); }

const ALL = '*';
function visibleSupply(owner) {
  const a = loadSupply();
  if (!owner || owner === ALL) return a;
  return a.filter(x => x.owner === owner);
}
function visibleOrders(owner) {
  const a = loadOrders();
  if (!owner || owner === ALL) return a;
  return a.filter(x => x.owner === owner);
}

function nextSupplyId() { return 'SUP-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 5); }
function nextOrderId() { return 'ORD-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 5); }

// ---------- 上游：供给登记 ----------
function addSupply(rec, owner) {
  const norm = semantic.normalize('supply', rec || {});
  const chk = semantic.check('supply', norm);
  if (!chk.ok) return { ok: false, code: 'INVALID', msg: '供给信息不完整', errors: chk.errors };
  const r = {
    id: nextSupplyId(),
    owner: owner || 'unknown',
    product: norm.product,
    category: norm.category || '',
    artisan: norm.artisan || '',
    qtyAvailable: norm.qtyAvailable,
    leadTimeDays: norm.leadTimeDays === undefined ? 14 : norm.leadTimeDays,
    unitCostCny: norm.unitCostCny === undefined ? null : norm.unitCostCny,
    status: norm.status || 'available',
    createdAt: new Date().toISOString()
  };
  const a = loadSupply(); a.push(r); saveSupply(a);
  return { ok: true, supply: r };
}

function listSupply(owner) { return visibleSupply(owner); }

// 上游供给 → 中游 Listing（消耗库存）
function consumeSupply(supplyId, qty, owner) {
  const a = loadSupply();
  const i = a.findIndex(x => x.id === supplyId);
  if (i < 0) return { ok: false, code: 'NOT_FOUND', msg: '供给记录不存在' };
  // 归属校验：不能消耗别的租户的货源。
  // 历史缺陷：这里只按 id 找记录 → 任意登录用户都能扣减他人库存。
  const recOwner = a[i].owner || 'unknown';
  const want = (owner || '').toString().trim();
  if (want && want !== '*' && want !== recOwner) {
    return { ok: false, code: 'FORBIDDEN', msg: '无权消耗该货源' };
  }
  const q = Number(qty) || 0;
  if (a[i].qtyAvailable < q) {
    return { ok: false, code: 'NO_STOCK', msg: '可用库存不足：现有 ' + a[i].qtyAvailable + '，需要 ' + q };
  }
  a[i].qtyAvailable -= q;
  a[i].status = a[i].qtyAvailable <= 0 ? 'soldout' : 'available';
  saveSupply(a);
  return { ok: true, supply: a[i] };
}

// ---------- 下游：成交订单 ----------
function addOrder(rec, owner) {
  const norm = semantic.normalize('order', rec || {});
  const chk = semantic.check('order', norm);
  if (!chk.ok) return { ok: false, code: 'INVALID', msg: '订单信息不完整', errors: chk.errors };
  let storeId = '', platform = 'Other';
  if (norm.storeId) {
    const st = storeCore.assertStore(norm.storeId, owner, { requireActive: true });
    if (!st.ok) return st;
    storeId = st.store.id;
    platform = st.store.platform;
  } else if (norm.listingId) {
    // 订单没填店铺但选了商品：跟随商品归属，避免同一笔生意两边记法不一致。
    const L = listing.get(norm.listingId, owner);
    if (L && L.storeId) {
      const st = storeCore.assertStore(L.storeId, owner, { requireActive: true });
      if (!st.ok) return st;
      storeId = st.store.id;
      platform = st.store.platform;
    } else if (norm.platform) {
      platform = platforms.normalize(norm.platform);
      if (!platforms.isPlatform(platform)) return { ok: false, code: 'INVALID', msg: 'platform 不在支持清单内' };
    }
  } else if (norm.platform) {
    platform = platforms.normalize(norm.platform);
    if (!platforms.isPlatform(platform)) return { ok: false, code: 'INVALID', msg: 'platform 不在支持清单内' };
  }
  const arr = loadOrders();
  if (arr.some(x => x.orderNo === norm.orderNo)) {
    return { ok: false, code: 'EXISTS', msg: '订单号已存在：' + norm.orderNo };
  }
  const r = {
    id: nextOrderId(),
    owner: owner || 'unknown',
    storeId,
    orderNo: norm.orderNo,
    listingId: norm.listingId || '',
    supplyId: norm.supplyId || '',
    qty: norm.qty,
    amountUsd: norm.amountUsd,
    currency: norm.currency || 'USD',
    platform,
    destCountry: norm.destCountry || '',
    buyerName: norm.buyerName || '',
    email: norm.email || '',
    phone: norm.phone || '',
    shippingName: norm.shippingName || '',
    address1: norm.address1 || '',
    address2: norm.address2 || '',
    city: norm.city || '',
    province: norm.province || '',
    zip: norm.zip || '',
    country: norm.country || '',
    externalId: norm.externalId || '',
    fulfillmentStatus: norm.fulfillmentStatus || 'unfulfilled',
    trackingNumbers: norm.trackingNumbers || [],
    trackingUrls: norm.trackingUrls || [],
    refundStatus: norm.refundStatus || 'none',
    refundedAmount: norm.refundedAmount || 0,
    refundIds: norm.refundIds || [],
    piiMissing: !!norm.piiMissing,
    note: norm.note || '',
    status: norm.status || 'paid',
    createdAt: new Date().toISOString()
  };
  arr.push(r); saveOrders(arr);
  return { ok: true, order: r };
}

function listOrders(owner) { return visibleOrders(owner); }

function getOrder(orderNo, owner) {
  const r = loadOrders().find(x => x.orderNo === orderNo);
  if (!r) return null;
  if (owner && owner !== ALL && r.owner !== owner) return null;
  return r;
}

// 旧订单补归属：只能改自己的订单；填了店铺就跟随店铺平台。
function updateOrder(orderNo, patch, owner) {
  const arr = loadOrders();
  const i = arr.findIndex(x => x.orderNo === orderNo);
  if (i < 0) return { ok: false, code: 'NOT_FOUND', msg: '订单不存在' };
  if (owner && owner !== ALL && arr[i].owner !== owner) return { ok: false, code: 'FORBIDDEN', msg: '无权操作他人订单' };
  patch = patch || {};
  if (patch.storeId !== undefined) {
    const sid = String(patch.storeId || '').trim();
    if (sid) {
      const st = storeCore.assertStore(sid, arr[i].owner);
      if (!st.ok) return st;
      arr[i].storeId = st.store.id;
      arr[i].platform = st.store.platform;
    } else {
      arr[i].storeId = '';
      if (patch.platform !== undefined) {
        const p = platforms.normalize(patch.platform);
        if (!platforms.isPlatform(p)) return { ok: false, code: 'INVALID', msg: 'platform 不在支持清单内' };
        arr[i].platform = p;
      }
    }
  } else if (patch.platform !== undefined) {
    const p = platforms.normalize(patch.platform);
    if (!platforms.isPlatform(p)) return { ok: false, code: 'INVALID', msg: 'platform 不在支持清单内' };
    arr[i].platform = p;
  }
  if (patch.status !== undefined) {
    const allowed = ['paid', 'fulfilled', 'shipped', 'settled', 'cancelled'];
    if (!allowed.includes(patch.status)) return { ok: false, code: 'INVALID', msg: '订单状态非法' };
    arr[i].status = patch.status;
  }
  if (patch.refundStatus !== undefined) {
    if (!['none', 'partial', 'full'].includes(patch.refundStatus)) return { ok: false, code: 'INVALID', msg: '退款状态非法' };
    arr[i].refundStatus = patch.refundStatus;
  }
  if (patch.refundedAmount !== undefined) {
    const n = Number(patch.refundedAmount);
    if (!Number.isFinite(n) || n < 0) return { ok: false, code: 'INVALID', msg: '退款金额非法' };
    arr[i].refundedAmount = n;
  }
  if (patch.qty !== undefined) {
    const n = Number(patch.qty);
    if (!Number.isFinite(n) || n < 1) return { ok: false, code: 'INVALID', msg: '数量非法' };
    arr[i].qty = Math.trunc(n);
  }
  if (patch.amountUsd !== undefined) {
    const n = Number(patch.amountUsd);
    if (!Number.isFinite(n) || n < 0) return { ok: false, code: 'INVALID', msg: '金额非法' };
    arr[i].amountUsd = n;
  }
  for (const f of ['currency', 'listingId', 'externalId', 'buyerName', 'destCountry', 'email', 'phone',
    'shippingName', 'address1', 'address2', 'city', 'province', 'zip', 'country', 'fulfillmentStatus', 'note']) {
    if (patch[f] !== undefined) arr[i][f] = String(patch[f] == null ? '' : patch[f]);
  }
  for (const f of ['trackingNumbers', 'trackingUrls', 'refundIds']) {
    if (patch[f] !== undefined) arr[i][f] = Array.isArray(patch[f]) ? patch[f].map(String) : [];
  }
  if (patch.piiMissing !== undefined) arr[i].piiMissing = !!patch.piiMissing;
  arr[i].updatedAt = new Date().toISOString();
  saveOrders(arr);
  return { ok: true, order: arr[i] };
}

function setOrderStatus(orderNo, status, owner) {
  const arr = loadOrders();
  const i = arr.findIndex(x => x.orderNo === orderNo);
  if (i < 0) return { ok: false, code: 'NOT_FOUND', msg: '订单不存在' };
  if (owner && owner !== ALL && arr[i].owner !== owner) return { ok: false, code: 'FORBIDDEN', msg: '无权操作他人订单' };
  const allowed = ['paid', 'fulfilled', 'shipped', 'settled', 'cancelled'];
  if (!allowed.includes(status)) return { ok: false, code: 'INVALID', msg: '订单状态非法' };
  arr[i].status = status;
  arr[i].updatedAt = new Date().toISOString();
  saveOrders(arr);
  return { ok: true, order: arr[i] };
}

// ---------- 图谱（全部来自真实数据）----------
function graph(owner) {
  const sup = visibleSupply(owner);
  const orders = visibleOrders(owner);
  const lst = listing.list(owner);
  const set = settlement.list(owner);

  // 上游→中游：有绑定供给的 Listing
  const linked = lst.filter(l => l.supplyId && sup.some(s => s.id === l.supplyId));
  // 中游→下游：有 listingId 的订单
  const sold = orders.filter(o => o.listingId && lst.some(l => l.id === o.listingId));
  // 下游→中游：回写结算（按订单号关联）
  const written = set.filter(s => s.orderNo && orders.some(o => o.orderNo === s.orderNo));
  // 未回写的订单（真实缺口，不是假绿）
  const unwritten = orders.filter(o => o.status !== 'cancelled' && !set.some(s => s.orderNo === o.orderNo));

  const gmvByCurrency = {};
  for (const o of orders) {
    const cur = String(o.currency || 'USD').toUpperCase();
    gmvByCurrency[cur] = Math.round(((gmvByCurrency[cur] || 0) + (Number(o.amountUsd) || 0)) * 100) / 100;
  }
  const gmvCurrencies = Object.keys(gmvByCurrency);

  return {
    ok: true,
    nodes: [
      { id: 'upstream', type: 'upstream', label: '上游·货源供给', count: sup.length, metrics: { available: sup.filter(s => s.status === 'available').length, units: sup.reduce((a, s) => a + (s.qtyAvailable || 0), 0) } },
      { id: 'midstream', type: 'midstream', label: '中游·平台中台（Listing 资产）', count: lst.length, metrics: { listed: lst.filter(l => l.status === 'listed').length, draft: lst.filter(l => l.status === 'draft').length } },
      { id: 'downstream', type: 'downstream', label: '下游·海外渠道成交', count: orders.length, metrics: { gmvUsd: gmvByCurrency.USD || 0, gmvByCurrency, gmvCurrency: gmvCurrencies.length === 1 ? gmvCurrencies[0] : (gmvCurrencies.length ? 'MIXED' : ''), mixedCurrency: gmvCurrencies.length > 1, orders: orders.length } },
      { id: 'settlement', type: 'backflow', label: '回写·结算结汇中台', count: set.length, metrics: { cnyNet: Math.round(set.reduce((a, s) => a + (s.cnyNet || 0), 0) * 100) / 100 } }
    ],
    edges: [
      { from: 'upstream', to: 'midstream', type: 'supply→listing', count: linked.length },
      { from: 'midstream', to: 'downstream', type: 'listing→order', count: sold.length },
      { from: 'downstream', to: 'settlement', type: 'order→settlement', count: written.length }
    ],
    gaps: {
      // 真实缺口：成交了但没回写结算 —— 平台必须看见
      ordersWithoutSettlement: unwritten.map(o => ({ orderNo: o.orderNo, amountUsd: o.amountUsd, currency: o.currency || 'USD', status: o.status }))
    },
    flows: orders.slice(-20).reverse().map(o => ({
      orderNo: o.orderNo, listingId: o.listingId, amountUsd: o.amountUsd, currency: o.currency || 'USD',
      platform: o.platform, destCountry: o.destCountry, status: o.status,
      settled: set.some(s => s.orderNo === o.orderNo), createdAt: o.createdAt
    }))
  };
}

function redactShopOrders(shopDomain, matcher) {
  const prefix = String(shopDomain || '').trim().toLowerCase() + '/';
  const match = typeof matcher === 'function' ? matcher : () => true;
  const arr = loadOrders();
  let redacted = 0;
  const piiFields = ['buyerName', 'email', 'phone', 'shippingName', 'address1', 'address2', 'city', 'province', 'zip', 'country'];
  for (const o of arr) {
    if (!String(o.orderNo || '').toLowerCase().startsWith(prefix)) continue;
    if (!match(o)) continue;
    for (const f of piiFields) o[f] = '';
    o.note = '';
    o.piiMissing = true;
    o.piiRedactedAt = new Date().toISOString();
    o.updatedAt = new Date().toISOString();
    redacted++;
  }
  if (redacted) saveOrders(arr);
  return { ok: true, redacted };
}

function purgeShopOrders(shopDomain) {
  const prefix = String(shopDomain || '').trim().toLowerCase() + '/';
  const arr = loadOrders();
  const kept = arr.filter(o => !String(o.orderNo || '').toLowerCase().startsWith(prefix));
  const removed = arr.length - kept.length;
  if (removed) saveOrders(kept);
  return { ok: true, removed };
}

module.exports = {
  updateOrder,
  addSupply, listSupply, consumeSupply,
  addOrder, listOrders, getOrder, setOrderStatus,
  redactShopOrders, purgeShopOrders,
  graph, SUPPLY_FILE, ORDER_FILE, ALL
};
