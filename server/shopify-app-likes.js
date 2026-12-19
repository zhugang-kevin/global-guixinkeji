'use strict';
/* Per-shop product likes saved only in the local Guixin workspace.
   Likes are not published to Shopify and are removed on uninstall/shop redact. */
const store = require('./store');

const FILE = 'shopify_app_likes.json';

function clean(v) { return String(v == null ? '' : v).trim(); }
function loadAll() {
  const raw = store.load(FILE, {});
  return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
}
function saveAll(d) { store.save(FILE, d, { redaction: true }); }
function keyOf(owner, shop) { return encodeURIComponent(clean(owner)) + '|' + clean(shop).toLowerCase(); }

function list(owner, shop) {
  if (!owner || !shop) return [];
  const rec = loadAll()[keyOf(owner, shop)];
  return rec && Array.isArray(rec.liked) ? rec.liked.slice() : [];
}

function set(owner, shop, productId, liked) {
  if (!owner || !shop) return { ok: false, code: 'SHOPIFY_APP_SESSION_REQUIRED', msg: '缺少 Shopify 店铺会话' };
  const id = clean(productId);
  if (!/^\d{1,30}$/.test(id)) return { ok: false, code: 'INVALID_PRODUCT_ID', msg: '商品编号无效' };
  const d = loadAll();
  const key = keyOf(owner, shop);
  const prev = d[key] && Array.isArray(d[key].liked) ? d[key].liked : [];
  const next = liked ? Array.from(new Set(prev.concat(id))) : prev.filter(x => x !== id);
  d[key] = {
    owner: clean(owner), shopDomain: clean(shop).toLowerCase(), liked: next,
    updatedAt: new Date().toISOString()
  };
  saveAll(d);
  return { ok: true, productId: id, liked: next.indexOf(id) >= 0, ids: next };
}

function removeShop(shop) {
  const domain = clean(shop).toLowerCase();
  if (!domain) return { ok: true, removed: 0 };
  const d = loadAll();
  let removed = 0;
  for (const key of Object.keys(d)) {
    const rec = d[key];
    if ((rec && clean(rec.shopDomain).toLowerCase() === domain) || key.endsWith('|' + domain)) {
      delete d[key];
      removed++;
    }
  }
  if (removed) saveAll(d);
  return { ok: true, removed };
}

module.exports = { FILE, list, set, removeShop };
