'use strict';
/* Encrypted local token store for Shopify App Home (embedded) installs.
   Legacy portal-bound merchants keep using shopify-vault; embedded installs do not
   require a separate GLOBAL account or portal collection. Tokens are AES-256-GCM
   encrypted at rest and deleted on uninstall / shop redact. */
const store = require('./store');
const pii = require('./pii-crypto');
const core = require('./shopify-core');

const FILE = 'shopify_app_tokens.json';

function loadAll() {
  const raw = store.load(FILE, {});
  return (raw && typeof raw === 'object' && !Array.isArray(raw)) ? raw : {};
}
function saveAll(d) { store.save(FILE, d, { redaction: true }); }
function shopKey(shop) { return core.normalizeShopDomain(shop).toLowerCase(); }

function save(owner, shopDomain, token) {
  const shop = shopKey(shopDomain);
  if (!owner) return { ok: false, code: 'OWNER_REQUIRED' };
  const t = token || {};
  if (!t.accessToken) return { ok: false, code: 'ACCESS_TOKEN_REQUIRED' };
  const d = loadAll();
  d[shop] = {
    shopDomain: shop,
    owner: String(owner),
    accessTokenEnc: pii.encryptText(String(t.accessToken)),
    refreshTokenEnc: t.refreshToken ? pii.encryptText(String(t.refreshToken)) : '',
    scope: String(t.scope || ''),
    expiresIn: Number(t.expiresIn) || 0,
    refreshTokenExpiresIn: Number(t.refreshTokenExpiresIn) || 0,
    installedAt: (d[shop] && d[shop].installedAt) || new Date().toISOString(),
    updatedAt: new Date().toISOString()
  };
  saveAll(d);
  return { ok: true, shopDomain: shop, updatedAt: d[shop].updatedAt };
}

function get(shopDomain) {
  try { return loadAll()[shopKey(shopDomain)] || null; } catch (e) { return null; }
}
function ownerForShop(shopDomain) {
  const rec = get(shopDomain);
  return rec ? String(rec.owner || '') : '';
}
function has(shopDomain) {
  try { return !!loadAll()[shopKey(shopDomain)]; } catch (e) { return false; }
}

function resolveAccount(owner, shopDomain) {
  let d;
  try { d = loadAll(); } catch (e) { return null; }
  let shop;
  try { shop = shopKey(shopDomain); } catch (e) { return null; }
  const rec = d[shop];
  if (!rec) return null;
  if (owner && String(rec.owner) !== String(owner)) return null;
  try {
    const fields = {
      clientId: shop,
      accessToken: pii.decryptText(rec.accessTokenEnc),
      refreshToken: rec.refreshTokenEnc ? pii.decryptText(rec.refreshTokenEnc) : '',
      webhookSecret: String(process.env.SHOPIFY_APP_CLIENT_SECRET || (() => { try { return require('./shopify-oauth').config().clientSecret || ''; } catch (e) { return ''; } })())
    };
    return { shopDomain: shop, owner: rec.owner, fields };
  } catch (e) { return null; }
}

function remove(shopDomain) {
  let shop;
  try { shop = shopKey(shopDomain); } catch (e) { return { ok: false, code: 'INVALID_SHOP_DOMAIN' }; }
  const d = loadAll();
  if (!d[shop]) return { ok: true, removed: 0 };
  delete d[shop];
  saveAll(d);
  return { ok: true, removed: 1 };
}

module.exports = { FILE, save, get, has, ownerForShop, resolveAccount, remove };
