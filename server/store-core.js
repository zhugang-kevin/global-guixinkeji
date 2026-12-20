// ============================================================
// store-core.js — 店铺账本（账号资产容器）
// ------------------------------------------------------------
// 为什么需要：商品和订单原来只有 platform 一个标签，没有「店」。
// 同一个平台开两家店、不同站点、不同公司主体时，平台标签分不清归属，
// 销量也无法按店铺核算。这里把店铺做成真实表，商品/订单/回款绑定 storeId。
//
// 边界：店铺是本地台账，不是平台授权。系统不会自动开店、上架、拉订单；
//       platform 只表示这笔生意发生在哪个平台，未对接任何平台 API。
// ============================================================
const store = require('./store');
const platforms = require('./platforms');
const planLimits = require('./plan-limits');
const FILE = 'stores.json';
const ALL = '*';
const STATUSES = ['active', 'paused', 'closed'];
const STATUS_LABELS = { active: '营业中', paused: '暂停', closed: '已关闭' };

function loadAll() { return store.load(FILE, []); }
function saveAll(arr) { store.save(FILE, arr); }

function visible(owner) {
  const arr = loadAll();
  if (!owner || owner === ALL) return arr;
  return arr.filter(x => x.owner === owner);
}
function canAccess(rec, owner) {
  if (!rec) return false;
  if (!owner || owner === ALL) return true;
  return rec.owner === owner;
}
function nextId() { return 'ST-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 5); }
function txt(v) { return v === undefined || v === null ? '' : String(v).trim(); }

function validateDate(v) {
  const s = txt(v);
  if (!s) return '';
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null;
}

function get(id, owner) {
  const rec = loadAll().find(x => x.id === id);
  return canAccess(rec, owner) ? rec : null;
}

// Listing / 订单侧调用：店铺必须存在且属于同一账号，防止把商品挂到别人店铺。
function assertStore(storeId, owner, opts) {
  const s = get(storeId, owner);
  if (!s) return { ok: false, code: 'STORE_NOT_FOUND', msg: '店铺不存在，或不属于当前账号' };
  if (opts && opts.requireActive && s.status !== 'active') {
    return {
      ok: false,
      code: s.status === 'closed' ? 'STORE_CLOSED' : 'STORE_PAUSED',
      msg: s.status === 'closed' ? '这家店已关闭，不能再挂新商品或新订单' : '这家店已暂停，恢复营业后才能挂新商品或新订单'
    };
  }
  return { ok: true, store: s };
}

function addStore(rec, owner) {
  return store.withFileLock(FILE, () => addStoreLocked(rec, owner));
}
function addStoreLocked(rec, owner) {
  rec = rec || {};
  const name = txt(rec.name);
  if (!name) return { ok: false, code: 'INVALID', msg: '店铺名必填' };
  if (name.length > 80) return { ok: false, code: 'INVALID', msg: '店铺名最长 80 个字' };
  const platform = platforms.normalize(rec.platform);
  if (!platform) return { ok: false, code: 'INVALID', msg: '请选择店铺所在平台' };
  if (!platforms.isPlatform(platform)) {
    return { ok: false, code: 'INVALID', msg: '平台不在支持清单内：' + platforms.PLATFORM_IDS.join(' / ') };
  }
  const status = rec.status ? txt(rec.status) : 'active';
  if (!STATUSES.includes(status)) return { ok: false, code: 'INVALID', msg: '店铺状态非法' };
  const openedAt = validateDate(rec.openedAt);
  if (openedAt === null) return { ok: false, code: 'INVALID', msg: '开店日期格式应为 YYYY-MM-DD' };
  const shopUrl = txt(rec.shopUrl);
  if (shopUrl && !/^https?:\/\//i.test(shopUrl)) {
    return { ok: false, code: 'INVALID', msg: '店铺链接必须以 http:// 或 https:// 开头' };
  }
  const shopifyDomain = txt(rec.shopifyDomain).toLowerCase();
  if (shopifyDomain && !/^[a-z0-9][a-z0-9-]*\.myshopify\.com$/.test(shopifyDomain)) {
    return { ok: false, code: 'INVALID', msg: 'Shopify 店铺域名必须是 xxx.myshopify.com' };
  }
  const shopifyPublicationId = txt(rec.shopifyPublicationId);
  if (shopifyPublicationId && !/^gid:\/\/shopify\/Publication\/\d+$/.test(shopifyPublicationId)) {
    return { ok: false, code: 'INVALID', msg: 'Shopify 销售渠道 ID 格式不对' };
  }
  const arr = loadAll();
  const own = owner || 'unknown';
  const quota = planLimits.assertStoreQuota(own, arr.filter((x) => x.owner === own).length);
  if (!quota.ok) return quota;
  if (arr.some(x => x.owner === own && txt(x.name).toLowerCase() === name.toLowerCase())) {
    return { ok: false, code: 'EXISTS', msg: '你已经有一家同名店铺了；不同平台也请加后缀区分（如「亚马逊-US」）' };
  }
  const now = new Date().toISOString();
  const s = {
    id: nextId(),
    owner: own,
    name,
    platform,
    shopUrl,
    shopifyDomain,
    shopifyPublicationId,
    shopifyLocationId: txt(rec.shopifyLocationId),
    shopifyAutoPublish: rec.shopifyAutoPublish === true,
    country: txt(rec.country),
    status,
    openedAt: openedAt || '',
    note: txt(rec.note),
    createdAt: now,
    updatedAt: now
  };
  arr.push(s); saveAll(arr);
  return { ok: true, store: decorate(s) };
}

function updateStore(id, patch, owner) {
  return store.withFileLock(FILE, () => updateStoreLocked(id, patch, owner));
}
function updateStoreLocked(id, patch, owner) {
  const arr = loadAll();
  const i = arr.findIndex(x => x.id === id);
  if (i < 0) return { ok: false, code: 'NOT_FOUND', msg: '店铺不存在' };
  if (!canAccess(arr[i], owner)) return { ok: false, code: 'FORBIDDEN', msg: '无权修改他人店铺' };
  const s = arr[i];
  patch = patch || {};
  if (patch.name !== undefined) {
    const name = txt(patch.name);
    if (!name) return { ok: false, code: 'INVALID', msg: '店铺名不能为空' };
    if (arr.some(x => x !== s && x.owner === s.owner && txt(x.name).toLowerCase() === name.toLowerCase())) {
      return { ok: false, code: 'EXISTS', msg: '已有同名店铺' };
    }
    s.name = name;
  }
  if (patch.platform !== undefined) {
    const platform = platforms.normalize(patch.platform);
    if (!platforms.isPlatform(platform)) return { ok: false, code: 'INVALID', msg: '平台不在支持清单内' };
    s.platform = platform;
  }
  if (patch.shopUrl !== undefined) {
    const url = txt(patch.shopUrl);
    if (url && !/^https?:\/\//i.test(url)) return { ok: false, code: 'INVALID', msg: '店铺链接必须以 http:// 或 https:// 开头' };
    s.shopUrl = url;
  }
  if (patch.shopifyDomain !== undefined) {
    const domain = txt(patch.shopifyDomain).toLowerCase();
    if (domain && !/^[a-z0-9][a-z0-9-]*\.myshopify\.com$/.test(domain)) {
      return { ok: false, code: 'INVALID', msg: 'Shopify 店铺域名必须是 xxx.myshopify.com' };
    }
    s.shopifyDomain = domain;
  }
  if (patch.shopifyPublicationId !== undefined) {
    const pub = txt(patch.shopifyPublicationId);
    if (pub && !/^gid:\/\/shopify\/Publication\/\d+$/.test(pub)) {
      return { ok: false, code: 'INVALID', msg: 'Shopify 销售渠道 ID 格式不对' };
    }
    s.shopifyPublicationId = pub;
  }
  if (patch.shopifyLocationId !== undefined) s.shopifyLocationId = txt(patch.shopifyLocationId);
  if (patch.shopifyAutoPublish !== undefined) s.shopifyAutoPublish = patch.shopifyAutoPublish === true;
  if (patch.country !== undefined) s.country = txt(patch.country);
  if (patch.note !== undefined) s.note = txt(patch.note);
  if (patch.openedAt !== undefined) {
    const d = validateDate(patch.openedAt);
    if (d === null) return { ok: false, code: 'INVALID', msg: '开店日期格式应为 YYYY-MM-DD' };
    s.openedAt = d;
  }
  if (patch.status !== undefined) {
    const status = txt(patch.status);
    if (!STATUSES.includes(status)) return { ok: false, code: 'INVALID', msg: '店铺状态非法' };
    s.status = status;
  }
  s.updatedAt = new Date().toISOString();
  arr[i] = s; saveAll(arr);
  return { ok: true, store: decorate(s) };
}

// 删除前先看有没有商品/订单挂着：有就拒绝，要求先归档/迁移，
// 避免删店后商品变成「无主账」，报表再也对不上。
function removeStore(id, owner) {
  return store.withFileLock(FILE, () => removeStoreLocked(id, owner));
}
function removeStoreLocked(id, owner) {
  const arr = loadAll();
  const i = arr.findIndex(x => x.id === id);
  if (i < 0) return { ok: false, code: 'NOT_FOUND', msg: '店铺不存在' };
  if (!canAccess(arr[i], owner)) return { ok: false, code: 'FORBIDDEN', msg: '无权删除他人店铺' };
  const s = arr[i];
  const listingCore = require('./listing-core');
  const nodes = require('./ecosystem-nodes');
  const products = listingCore.list(owner).filter(x => x.storeId === s.id).length;
  const orders = nodes.listOrders(owner).filter(x => x.storeId === s.id).length;
  if (products || orders) {
    return {
      ok: false, code: 'STORE_IN_USE',
      msg: '这家店还挂着 ' + products + ' 个商品、' + orders + ' 个订单；先把它们迁到别的店或删掉，再删店铺',
      products, orders
    };
  }
  arr.splice(i, 1); saveAll(arr);
  return { ok: true };
}

function rangeMatch(dateStr, from, to) {
  const d = String(dateStr || '').slice(0, 10);
  if (!d) return true;
  if (from && d < from) return false;
  if (to && d > to) return false;
  return true;
}
function statusMatch(status, want) {
  if (!want) return true;
  if (want === 'all') return true;
  return status === want;
}

// 金额按原币种分组；amountUsd 是历史字段名，实际保存 Shopify 原币金额。
function sumByCurrency(orders, field) {
  const out = {};
  for (const o of orders || []) {
    const cur = String(o.currency || 'USD').toUpperCase();
    const n = Number(o[field || 'amountUsd']) || 0;
    out[cur] = Math.round(((out[cur] || 0) + n) * 10000) / 10000;
  }
  return out;
}
function currencyMeta(byCurrency) {
  const keys = Object.keys(byCurrency || {});
  return {
    salesCurrency: keys.length === 1 ? keys[0] : (keys.length ? 'MIXED' : ''),
    mixedCurrency: keys.length > 1
  };
}

// 店铺统计：商品数、订单数、销量（件）、成交额。全部来自真实表，不造数。
function statsFor(storeId, owner) {
  const listingCore = require('./listing-core');
  const nodes = require('./ecosystem-nodes');
  const products = listingCore.list(owner).filter(x => x.storeId === storeId);
  const orders = nodes.listOrders(owner).filter(x => x.storeId === storeId);
  const live = orders.filter(o => o.status !== 'cancelled');
  const lastOrderAt = live.map(o => o.createdAt).sort().pop() || '';
  const salesByCurrency = sumByCurrency(live, 'amountUsd');
  const refundedByCurrency = sumByCurrency(live, 'refundedAmount');
  const netByCurrency = {};
  for (const cur of new Set(Object.keys(salesByCurrency).concat(Object.keys(refundedByCurrency)))) {
    netByCurrency[cur] = Math.round(((salesByCurrency[cur] || 0) - (refundedByCurrency[cur] || 0)) * 10000) / 10000;
  }
  return {
    productCount: products.length,
    listedCount: products.filter(p => p.status === 'listed').length,
    orderCount: orders.length,
    salesQty: live.reduce((a, o) => a + (Number(o.qty) || 0), 0),
    salesUsd: salesByCurrency.USD || 0,
    salesByCurrency,
    refundedByCurrency,
    netByCurrency,
    ...currencyMeta(salesByCurrency),
    lastOrderAt
  };
}

function decorate(s, owner) {
  const st = statsFor(s.id, owner || s.owner);
  return Object.assign({}, s, {
    platformLabel: platforms.label(s.platform),
    statusLabel: STATUS_LABELS[s.status] || s.status,
    ...st
  });
}

function list(owner) {
  return visible(owner)
    .map(s => decorate(s, owner))
    .sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));
}

// 店铺页总览：服务端筛选（店铺 / 平台 / 状态 / 日期 / 销量排序），
// 避免前端只筛当前页或拿假数字。
function overview(owner, filter) {
  filter = filter || {};
  const listingCore = require('./listing-core');
  const nodes = require('./ecosystem-nodes');
  const from = txt(filter.from);
  const to = txt(filter.to);
  const storeId = txt(filter.storeId);
  const platform = platforms.normalize(filter.platform);
  const storeStatus = txt(filter.storeStatus);
  const productStatus = txt(filter.productStatus);
  const orderStatus = txt(filter.orderStatus);
  const sort = txt(filter.sort) || 'date';

  const stores = list(owner).filter(s =>
    (!storeId || s.id === storeId) &&
    (!platform || s.platform === platform) &&
    (!storeStatus || s.status === storeStatus)
  );
  const storeMap = {};
  visible(owner).forEach(s => { storeMap[s.id] = s; });

  const allProducts = listingCore.list(owner);
  const allOrders = nodes.listOrders(owner);
  const salesByListing = {};
  for (const o of allOrders) {
    if (!o.listingId || o.status === 'cancelled') continue;
    const cur = salesByListing[o.listingId] || { qty: 0, byCurrency: {}, refundedByCurrency: {} };
    const currency = String(o.currency || 'USD').toUpperCase();
    cur.qty += Number(o.qty) || 0;
    cur.byCurrency[currency] = Math.round(((cur.byCurrency[currency] || 0) + (Number(o.amountUsd) || 0)) * 10000) / 10000;
    cur.refundedByCurrency[currency] = Math.round(((cur.refundedByCurrency[currency] || 0) + (Number(o.refundedAmount) || 0)) * 10000) / 10000;
    salesByListing[o.listingId] = cur;
  }

  let products = allProducts.filter(p => {
    const st = storeMap[p.storeId];
    const pPlatform = (st && st.platform) || p.platform || '';
    return (!storeId || p.storeId === storeId) &&
      (!platform || pPlatform === platform) &&
      (!productStatus || p.status === productStatus) &&
      rangeMatch(p.createdAt, from, to);
  }).map(p => {
    const st = storeMap[p.storeId];
    const sale = salesByListing[p.id] || { qty: 0, byCurrency: {}, refundedByCurrency: {} };
    const netByCurrency = {};
    for (const cur of new Set(Object.keys(sale.byCurrency || {}).concat(Object.keys(sale.refundedByCurrency || {})))) {
      netByCurrency[cur] = Math.round(((sale.byCurrency[cur] || 0) - (sale.refundedByCurrency[cur] || 0)) * 10000) / 10000;
    }
    return Object.assign({}, p, {
      storeName: st ? st.name : '',
      platform: (st && st.platform) || p.platform || '',
      platformLabel: platforms.label((st && st.platform) || p.platform),
      salesQty: sale.qty,
      salesUsd: (sale.byCurrency && sale.byCurrency.USD) || 0,
      salesByCurrency: sale.byCurrency || {},
      refundedByCurrency: sale.refundedByCurrency || {},
      netByCurrency,
      ...currencyMeta(sale.byCurrency || {})
    });
  });
  if (sort === 'sales') products.sort((a, b) => b.salesQty - a.salesQty || String(b.createdAt).localeCompare(String(a.createdAt)));
  else products.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));

  let orders = allOrders.filter(o => {
    const st = storeMap[o.storeId];
    const oPlatform = (st && st.platform) || o.platform || '';
    return (!storeId || o.storeId === storeId) &&
      (!platform || oPlatform === platform) &&
      (!orderStatus || o.status === orderStatus) &&
      rangeMatch(o.createdAt, from, to);
  }).map(o => {
    const st = storeMap[o.storeId];
    const p = allProducts.find(x => x.id === o.listingId);
    return Object.assign({}, o, {
      storeName: st ? st.name : '',
      platform: (st && st.platform) || o.platform || '',
      platformLabel: platforms.label((st && st.platform) || o.platform),
      listingTitle: p ? p.title : ''
    });
  });
  if (sort === 'sales' || sort === 'amount') orders.sort((a, b) => (Number(b.amountUsd) || 0) - (Number(a.amountUsd) || 0));
  else orders.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));

  const liveOrders = allOrders.filter(o => o.status !== 'cancelled' &&
    (!storeId || o.storeId === storeId) &&
    (!platform || (((storeMap[o.storeId] && storeMap[o.storeId].platform) || o.platform)) === platform) &&
    rangeMatch(o.createdAt, from, to));
  const unassigned = {
    products: allProducts.filter(x => !x.storeId).length,
    orders: allOrders.filter(x => !x.storeId).length
  };

  const totalSalesByCurrency = sumByCurrency(liveOrders, 'amountUsd');
  const totalRefundedByCurrency = sumByCurrency(liveOrders, 'refundedAmount');
  const totalNetByCurrency = {};
  for (const cur of new Set(Object.keys(totalSalesByCurrency).concat(Object.keys(totalRefundedByCurrency)))) {
    totalNetByCurrency[cur] = Math.round(((totalSalesByCurrency[cur] || 0) - (totalRefundedByCurrency[cur] || 0)) * 10000) / 10000;
  }
  return {
    ok: true,
    stores,
    products,
    orders,
    total: {
      stores: stores.length,
      products: products.length,
      orders: orders.length,
      salesQty: liveOrders.reduce((a, o) => a + (Number(o.qty) || 0), 0),
      salesUsd: totalSalesByCurrency.USD || 0,
      salesByCurrency: totalSalesByCurrency,
      refundedByCurrency: totalRefundedByCurrency,
      netByCurrency: totalNetByCurrency,
      ...currencyMeta(totalSalesByCurrency)
    },
    filter: { storeId, platform: platform || '', storeStatus, productStatus, orderStatus, from, to, sort },
    unassigned,
    platforms: platforms.list(),
    note: '平台是归属标签，不是已对接的平台接口；店铺是本地台账，不会自动开店、上架或拉单。'
  };
}

// 兼容旧数据：老 Listing / 订单没有 storeId 时，报表按「未归店」展示，不伪造归属。
function unassigned(owner) {
  const listingCore = require('./listing-core');
  const nodes = require('./ecosystem-nodes');
  return {
    products: listingCore.list(owner).filter(x => !x.storeId).length,
    orders: nodes.listOrders(owner).filter(x => !x.storeId).length
  };
}

module.exports = {
  FILE, ALL, STATUSES, STATUS_LABELS,
  addStore, updateStore, removeStore, get, list, overview, statsFor, assertStore, unassigned
};
