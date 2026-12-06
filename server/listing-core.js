// ============================================================
// listing-core.js — Listing 资产库（多租户：按 owner 隔离）
// ------------------------------------------------------------
// 业务定位：Listing 工厂生成的文案必须【落库】才算平台资产。
//           用户付费进入平台 → 生成 → 保存 → 后续可查/可改/可导出。
//           之前没有这一层，导致仪表盘 KPI 只能写死假数字。
// 数据隔离：每条记录带 owner（= 登录用户名）。普通用户只见自己的；
//           平台主（Super Admin）可查看全部或指定用户，用于运营与客服。
// ============================================================
const store = require('./store');
const review = require('./review-core');
const platforms = require('./platforms');
const storeCore = require('./store-core');
const FILE = 'listings.json';

const ALL = '*';                 // ALL = 跨租户视图（仅平台主）
const STATUSES = ['draft', 'listed', 'archived'];

function loadAll() { return store.load(FILE, []); }
function saveAll(arr) { store.save(FILE, arr); }

// 可见性：owner 为 undefined/'*' → 全部；否则仅该用户名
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
function nextId() { return 'LST-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 6); }
function cleanStr(v) { return v === undefined || v === null ? '' : String(v).trim(); }
function normalizeImages(v) {
  if (!Array.isArray(v)) return [];
  return v.slice(0, 20).map(x => ({ url: cleanStr(x && x.url), alt: cleanStr(x && x.alt) })).filter(x => x.url);
}
function normalizeVariants(v) {
  if (!Array.isArray(v)) return [];
  return v.slice(0, 100).map(x => {
    const o = x || {};
    return {
      sku: cleanStr(o.sku),
      price: cleanStr(o.price),
      optionValues: Array.isArray(o.optionValues) ? o.optionValues.map(y => ({ optionName: cleanStr(y && y.optionName), name: cleanStr(y && y.name) })).filter(y => y.optionName && y.name) : [],
      inventoryQuantity: Number.isFinite(Number(o.inventoryQuantity)) ? Number(o.inventoryQuantity) : null,
      taxable: o.taxable !== false,
      requiresShipping: o.requiresShipping !== false
    };
  });
}

// 店铺归属：填了 storeId 就必须是本人未关闭的店；平台优先跟随店铺，
// 避免同一个商品在店铺与平台字段上互相矛盾。
function resolveOwnership(rec, owner) {
  const storeId = rec.storeId === undefined || rec.storeId === null ? '' : String(rec.storeId).trim();
  let platform = platforms.normalize(rec.platform);
  if (storeId) {
    const chk = storeCore.assertStore(storeId, owner, { requireActive: true });
    if (!chk.ok) return chk;
    platform = chk.store.platform;
  } else if (platform && !platforms.isPlatform(platform)) {
    return { ok: false, code: 'INVALID', msg: '平台不在支持清单内' };
  }
  return { ok: true, storeId, platform };
}

function list(owner, filter) {
  filter = filter || {};
  let arr = visible(owner);
  if (filter.status) arr = arr.filter(x => x.status === filter.status);
  if (filter.type) arr = arr.filter(x => x.type === filter.type);
  return arr.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
}

// 保存 Listing（生成后可入库）。blocked=true 时拒绝保存（红线命中不得上架）
function add(rec, owner) {
  rec = rec || {};
  if (!rec.title || !String(rec.title).trim()) return { ok: false, code: 'INVALID', msg: 'title 必填' };
  if (rec.blocked) return { ok: false, code: 'BLOCKED', msg: rec.reason || '命中红线，不得保存' };
  const own = resolveOwnership(rec, owner);
  if (!own.ok) return own;
  // 语义层规范字段：priceUsd 为准，price 为兼容别名
  const priceVal = rec.priceUsd !== undefined && rec.priceUsd !== null && rec.priceUsd !== '' ? Number(rec.priceUsd) : (rec.price === undefined || rec.price === '' ? null : Number(rec.price));
  const r = {
    id: nextId(),
    owner: owner || 'unknown',
    storeId: own.storeId,
    platform: own.platform,
    title: String(rec.title).trim(),
    desc: String(rec.desc || ''),
    tags: Array.isArray(rec.tags) ? rec.tags.map(String) : [],
    type: rec.type || '',
    material: rec.material || '',
    craft: rec.craft || '',
    size: rec.size ? String(rec.size) : '',
    use: rec.use ? String(rec.use) : ((rec.facts && rec.facts.use) ? String(rec.facts.use) : ''),
    region: rec.region ? String(rec.region) : ((rec.facts && rec.facts.region) ? String(rec.facts.region) : ''),
    bullets: review.bulletsOf(rec),
    facts: (rec.facts && typeof rec.facts === 'object' && !Array.isArray(rec.facts)) ? Object.assign({}, rec.facts) : null,
    untranslated: Array.isArray(rec.untranslated) ? rec.untranslated : [],
    missing: Array.isArray(rec.missing) ? rec.missing : [],
    price: priceVal,
    priceUsd: priceVal,
    shopifyHandle: cleanStr(rec.shopifyHandle),
    shopifySku: cleanStr(rec.shopifySku),
    shopifyImages: normalizeImages(rec.shopifyImages),
    shopifyVariants: normalizeVariants(rec.shopifyVariants),
    weightKg: rec.weightKg === undefined || rec.weightKg === '' ? null : Number(rec.weightKg),
    destCountry: rec.destCountry || rec.toCountry || '',
    status: STATUSES.includes(rec.status) ? rec.status : 'draft',
    blocked: false,
    source: rec.source || 'factory',
    supplyId: rec.supplyId || '',
    orderNo: rec.orderNo || '',
    seoScore: rec.seoScore === undefined || rec.seoScore === null ? null : Number(rec.seoScore),
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString()
  };
  r.contentHash = review.contentHash(r);
  const arr = loadAll(); arr.push(r); saveAll(arr);
  return { ok: true, listing: r };
}

function get(id, owner) {
  const rec = loadAll().find(x => x.id === id);
  if (!rec || !canAccess(rec, owner)) return null;
  return rec;
}

function update(id, patch, owner) {
  const arr = loadAll();
  const i = arr.findIndex(x => x.id === id);
  if (i < 0) return { ok: false, code: 'NOT_FOUND', msg: 'Listing 不存在' };
  if (!canAccess(arr[i], owner)) return { ok: false, code: 'FORBIDDEN', msg: '无权操作他人 Listing' };
  const r = arr[i];
  if (patch.title !== undefined) {
    if (!String(patch.title).trim()) return { ok: false, code: 'INVALID', msg: 'title 不能为空' };
    r.title = String(patch.title).trim();
  }
  if (patch.desc !== undefined) r.desc = String(patch.desc);
  if (patch.tags !== undefined && Array.isArray(patch.tags)) r.tags = patch.tags.map(String);
  if (patch.size !== undefined) r.size = String(patch.size);
  if (patch.use !== undefined) r.use = String(patch.use);
  if (patch.region !== undefined) r.region = String(patch.region);
  if (patch.bullets !== undefined && Array.isArray(patch.bullets)) r.bullets = patch.bullets.map(String);
  if (patch.facts !== undefined && patch.facts && typeof patch.facts === 'object' && !Array.isArray(patch.facts)) {
    r.facts = Object.assign({}, r.facts || {}, patch.facts);
  }
  if (patch.untranslated !== undefined && Array.isArray(patch.untranslated)) r.untranslated = patch.untranslated;
  if (patch.missing !== undefined && Array.isArray(patch.missing)) r.missing = patch.missing;
  if (patch.status !== undefined) {
    if (!STATUSES.includes(patch.status)) return { ok: false, code: 'INVALID', msg: 'status 非法' };
    r.status = patch.status;
  }
  if (patch.price !== undefined) r.price = patch.price === '' || patch.price === null ? null : Number(patch.price);
  if (patch.priceUsd !== undefined) r.price = patch.priceUsd === '' || patch.priceUsd === null ? null : Number(patch.priceUsd);
  r.priceUsd = r.price;
  if (patch.shopifyHandle !== undefined) r.shopifyHandle = cleanStr(patch.shopifyHandle);
  if (patch.shopifySku !== undefined) r.shopifySku = cleanStr(patch.shopifySku);
  if (patch.shopifyImages !== undefined) r.shopifyImages = normalizeImages(patch.shopifyImages);
  if (patch.shopifyVariants !== undefined) r.shopifyVariants = normalizeVariants(patch.shopifyVariants);
  if (patch.destCountry !== undefined) r.destCountry = String(patch.destCountry);
  if (patch.supplyId !== undefined) r.supplyId = String(patch.supplyId);
  if (patch.storeId !== undefined || patch.platform !== undefined) {
    const own = resolveOwnership({
      storeId: patch.storeId !== undefined ? patch.storeId : r.storeId,
      platform: patch.platform !== undefined ? patch.platform : r.platform
    }, owner);
    if (!own.ok) return own;
    r.storeId = own.storeId;
    r.platform = own.platform;
  }
  if (patch.seoScore !== undefined) r.seoScore = patch.seoScore === '' || patch.seoScore === null ? null : Number(patch.seoScore);
  r.contentHash = review.contentHash(r);
  r.updatedAt = new Date().toISOString();
  arr[i] = r; saveAll(arr);
  return { ok: true, listing: r };
}

function remove(id, owner) {
  const arr = loadAll();
  const i = arr.findIndex(x => x.id === id);
  if (i < 0) return { ok: false, code: 'NOT_FOUND', msg: 'Listing 不存在' };
  if (!canAccess(arr[i], owner)) return { ok: false, code: 'FORBIDDEN', msg: '无权删除他人 Listing' };
  arr.splice(i, 1); saveAll(arr);
  return { ok: true };
}

// 汇总（真实 KPI 数据源，替代写死的假数字）
function summarize(owner) {
  const arr = visible(owner);
  const byStatus = {};
  for (const s of STATUSES) byStatus[s] = 0;
  let totalPrice = 0, priceCount = 0;
  for (const l of arr) {
    byStatus[l.status] = (byStatus[l.status] || 0) + 1;
    if (typeof l.price === 'number' && Number.isFinite(l.price)) { totalPrice += l.price; priceCount++; }
  }
  return {
    ok: true, total: arr.length, byStatus,
    avgPriceUsd: priceCount ? Math.round((totalPrice / priceCount) * 100) / 100 : 0
  };
}

module.exports = { add, get, update, remove, list, summarize, ALL, STATUSES, FILE };
