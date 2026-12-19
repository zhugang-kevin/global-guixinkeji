'use strict';
/* Multi-tenant Shopify OAuth connect: exchange code -> save verified vault row -> bind store. */
const oauth = require('./shopify-oauth');
const storeCore = require('./store-core');

async function saveVault(email, shop, token, cfg, opts) {
  const o = opts || {};
  const identityUrl = String(o.identityUrl || process.env.IDENTITY_URL || 'https://guixinkeji.cn').replace(/\/+$/, '');
  const ssoSecret = o.ssoSecret || process.env.SSO_SECRET;
  const fetchImpl = o.fetchImpl || global.fetch;
  if (!ssoSecret) return { ok: false, code: 'SSO_NOT_CONFIGURED', msg: '平台未配置门户密钥，无法保存凭证' };
  const fields = {
    clientId: shop,
    accessToken: token.accessToken,
    webhookSecret: cfg.clientSecret,
    autoRefresh: 'true',
    appClientId: cfg.clientId,
    tokenRefreshedAt: new Date().toISOString(),
    tokenExpiresIn: String(token.expiresIn || 3600)
  };
  if (token.refreshToken) {
    fields.refreshToken = token.refreshToken;
    fields.refreshTokenExpiresIn = String(token.refreshTokenExpiresIn || 0);
  }
  const headers = { 'Content-Type': 'application/json', 'X-SSO-Secret': ssoSecret };
  const r1 = await fetchImpl(identityUrl + '/api/collections/import', {
    method: 'POST', headers,
    body: JSON.stringify({ email, system: 'shopify', provider: 'custom_app', label: 'Shopify OAuth 授权', overwrite: true, source: 'shopify-oauth', fields }),
    signal: AbortSignal.timeout(15000)
  });
  const j1 = await r1.json().catch(() => ({}));
  if (!r1.ok || !j1.ok) return { ok: false, code: (j1 && j1.code) || 'VAULT_IMPORT_FAILED', msg: (j1 && j1.error) || '保存 Shopify 凭证失败' };
  const r2 = await fetchImpl(identityUrl + '/api/collections/verify', {
    method: 'POST', headers,
    body: JSON.stringify({ email, system: 'shopify', provider: 'custom_app', clientId: shop }),
    signal: AbortSignal.timeout(15000)
  });
  const j2 = await r2.json().catch(() => ({}));
  if (!r2.ok || !j2.ok || j2.collection?.status !== 'verified') return { ok: false, code: 'VAULT_VERIFY_FAILED', msg: 'Shopify 店铺授权未通过验证' };
  return { ok: true, collection: j2.collection };
}

async function fetchShopMeta(shop, accessToken, apiVersion, fetchImpl) {
  const f = fetchImpl || global.fetch;
  const ver = apiVersion || '2026-10';
  const query = 'query { publications(first: 50) { nodes { id name autoPublish catalog { title } } } locations(first: 10) { nodes { id name isActive } } }';
  const r = await f('https://' + shop + '/admin/api/' + ver + '/graphql.json', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Shopify-Access-Token': accessToken },
    body: JSON.stringify({ query }),
    signal: AbortSignal.timeout(15000)
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.errors || !j.data) {
    return { ok: false, code: 'SHOPIFY_META_FAILED', msg: '读取 Shopify 渠道与库存地点失败' };
  }
  const pubs = ((j.data.publications && j.data.publications.nodes) || []).map(x => ({
    id: x.id, name: x.name || (x.catalog && x.catalog.title) || x.id
  }));
  const locs = ((j.data.locations && j.data.locations.nodes) || []).map(x => ({ id: x.id, name: x.name || '', isActive: x.isActive !== false }));
  const pub = pubs.find(x => /^(online store|在线商店)$/i.test(x.name)) || null;
  const active = locs.filter(x => x.isActive);
  const loc = active.find(x => /shop location/i.test(x.name || '')) ||
    active.find(x => /^(online store|warehouse|main|default|store)$/i.test((x.name || '').trim())) ||
    active[0] || null;
  return { ok: true, publications: pubs, locations: locs, publicationId: pub ? pub.id : '', locationId: loc ? loc.id : '' };
}

async function registerStoreWebhooks(shop, accessToken, opts) {
  const o = opts || {};
  const cfg = o.cfg || oauth.config();
  const callbackUrl = String(o.webhookUrl || process.env.SHOPIFY_WEBHOOK_URL || 'https://global.guixinkeji.cn/api/shopify/webhook').trim();
  let client = o.webhookClient;
  if (!client) {
    const shopifyClient = require('./shopify-client');
    client = shopifyClient.createClient({
      shopDomain: shop,
      accessToken,
      apiVersion: cfg.apiVersion || '2026-10',
      fetchImpl: o.webhookFetchImpl || o.fetchImpl
    });
  }
  const shopifyWebhook = require('./shopify-webhook');
  return shopifyWebhook.registerWebhooks({ client, callbackUrl, topics: o.webhookTopics });
}

function shopBoundOwner(shop) {
  const target = String(shop || '').toLowerCase();
  if (!target) return '';
  const hit = storeCore.list('*').find(s => s && String(s.shopifyDomain || '').toLowerCase() === target);
  return hit ? String(hit.owner || '') : '';
}

const binding = new Set();
async function withBinding(shop, owner, run) {
  if (binding.has(shop)) return { ok: false, status: 409, code: 'SHOPIFY_SHOP_ALREADY_BOUND', msg: '这家店正在绑定，请勿重复提交' };
  const existing = shopBoundOwner(shop);
  if (existing && existing !== owner) return { ok: false, code: 'SHOPIFY_SHOP_ALREADY_BOUND', status: 409, msg: '该店铺已绑定其他账号' };
  if (!existing) {
    const quota = require('./plan-limits').assertStoreQuota(owner, storeCore.list(owner).length);
    if (!quota.ok) return quota;
  }
  binding.add(shop);
  try { return await run(); } finally { binding.delete(shop); }
}
async function connectFromCode(opts) {
  const shop = oauth.normalizeShop(opts.shop);
  return withBinding(shop, opts.email, async () => {
    const result = await exchangeAndVerify(opts);
    if (!result.ok || opts.bind !== true) return result;
    const bound = bindStore({ owner: opts.email, shop, meta: result.meta, storeName: opts.storeName, autoPublish: opts.autoPublish });
    if (!bound.ok) return bound;
    require('./shopify-service').recordAuthorization(opts.email, shop, result.webhooks);
    return { ...result, store: bound.store };
  });
}
async function exchangeAndVerify(opts) {
  const o = opts || {};
  const cfg = o.cfg || oauth.config();
  try {
    const conflictOwner = shopBoundOwner(oauth.normalizeShop(o.shop));
    if (conflictOwner && conflictOwner !== String(o.email || '').trim()) {
      return { ok: false, code: 'SHOPIFY_SHOP_ALREADY_BOUND', status: 409, msg: '该 Shopify 店铺已绑定到其他账号，不能重复绑定' };
    }
  } catch (e) { /* 域名格式由 exchangeCode 前的校验统一处理 */ }
  let token;
  try { token = await oauth.exchangeCode(o.shop, o.code, cfg, o.fetchImpl); }
  catch (e) { return { ok: false, code: e.code || 'SHOPIFY_TOKEN_EXCHANGE_FAILED', msg: e.message || 'Shopify 授权换取 Token 失败' }; }
  const vaultOut = await saveVault(o.email, token.shop, token, cfg, o);
  if (!vaultOut.ok) return vaultOut;
  const meta = await fetchShopMeta(token.shop, token.accessToken, cfg.apiVersion, o.fetchImpl);
  if (!meta.ok) return meta;
  let webhooks = null;
  if (o.autoRegisterWebhooks !== false) {
    try { webhooks = await registerStoreWebhooks(token.shop, token.accessToken, o); }
    catch (e) { webhooks = { ok: false, code: 'SHOPIFY_WEBHOOK_REGISTER_FAILED', msg: String(e.message || e) }; }
  }
  return { ok: true, shop: token.shop, meta, webhooks };
}

function bindStore(input) {
  const o = input || {};
  const owner = String(o.owner || '').trim();
  const shop = oauth.normalizeShop(o.shop);
  const meta = o.meta || {};
  const autoPublish = o.autoPublish === true;
  const conflictOwner = shopBoundOwner(shop);
  if (conflictOwner && conflictOwner !== owner) {
    return { ok: false, code: 'SHOPIFY_SHOP_ALREADY_BOUND', status: 409, msg: '该 Shopify 店铺已绑定到其他账号，不能重复绑定' };
  }
  const existing = storeCore.list(owner).find(s => String(s.shopifyDomain || '').toLowerCase() === shop);
  const patch = {
    shopifyDomain: shop,
    shopUrl: 'https://' + shop,
    shopifyPublicationId: meta.publicationId || '',
    shopifyLocationId: meta.locationId || '',
    shopifyAutoPublish: autoPublish && !!meta.publicationId && !!meta.locationId,
    status: 'active'
  };
  if (existing) {
    const upd = storeCore.updateStore(existing.id, patch, owner);
    if (!upd.ok) return upd;
    return { ok: true, store: upd.store, created: false };
  }
  const baseName = String(o.storeName || '').trim() || ('Shopify 店铺 ' + shop);
  let created = storeCore.addStore(Object.assign({ name: baseName, platform: 'Shopify', status: 'active' }, patch), owner);
  if (!created.ok && created.code === 'EXISTS') {
    created = storeCore.addStore(Object.assign({ name: 'Shopify 店铺 ' + shop, platform: 'Shopify', status: 'active' }, patch), owner);
  }
  if (!created.ok) return created;
  return { ok: true, store: created.store, created: true };
}

const PENDING_TTL_MS = 20 * 60 * 1000;
const pendingInstalls = new Map();

function pendingFilePath() {
  return require('path').join(require('./store').DATA_DIR, 'shopify-pending-installs.json');
}
function pendingSecret() {
  if ((process.env.NODE_ENV === 'production' || require('./security-core').config().publicMode) &&
      !process.env.SSO_SECRET && !process.env.SHOPIFY_APP_CLIENT_SECRET) throw Error('PENDING_KEY_REQUIRED');
  return process.env.SSO_SECRET || process.env.SHOPIFY_APP_CLIENT_SECRET || 'guixin-pending-install-local-dev';
}
function pendingKey() {
  return require('crypto').createHash('sha256').update(pendingSecret(), 'utf8').digest();
}
function encryptPendingToken(token) {
  const crypto = require('crypto');
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', pendingKey(), iv);
  const body = Buffer.concat([cipher.update(JSON.stringify(token), 'utf8'), cipher.final()]);
  return ['v1', iv.toString('base64'), cipher.getAuthTag().toString('base64'), body.toString('base64')].join('.');
}
function decryptPendingToken(enc) {
  const parts = String(enc || '').split('.');
  if (parts.length !== 4 || parts[0] !== 'v1') return null;
  const decipher = require('crypto').createDecipheriv('aes-256-gcm', pendingKey(), Buffer.from(parts[1], 'base64'));
  decipher.setAuthTag(Buffer.from(parts[2], 'base64'));
  const plain = Buffer.concat([decipher.update(Buffer.from(parts[3], 'base64')), decipher.final()]).toString('utf8');
  return JSON.parse(plain);
}
function cleanupPending(nowMs) {
  const now = nowMs || Date.now();
  for (const [id, item] of pendingInstalls) {
    if (!item || now - item.createdAt > PENDING_TTL_MS) pendingInstalls.delete(id);
  }
}
function loadPersistedPending() {
  const fs = require('fs');
  let rows;
  try { rows = JSON.parse(fs.readFileSync(pendingFilePath(), 'utf8')); }
  catch (e) { if (e.code === 'ENOENT') return; throw Error('PENDING_READ_FAILED'); }
  if (!Array.isArray(rows)) throw Error('PENDING_READ_FAILED');
  const now = Date.now();
  for (const row of rows) {
    if (!row || !row.id || pendingInstalls.has(String(row.id))) continue;
    if (!Number.isFinite(Number(row.createdAt)) || now - Number(row.createdAt) > PENDING_TTL_MS) continue;
    let token = null;
    if (row.token) {
      try { token = decryptPendingToken(row.token); } catch (e) { throw Error('PENDING_DECRYPT_FAILED'); }
      if (!token || !token.accessToken) throw Error('PENDING_DECRYPT_FAILED');
    }
    pendingInstalls.set(String(row.id), {
      shop: oauth.normalizeShop(row.shop),
      token,
      storeName: String(row.storeName || '').slice(0, 80),
      createdAt: Number(row.createdAt)
    });
  }
}
function persistPending() {
  const fs = require('fs');
  const path = require('path');
  cleanupPending();
  const rows = [];
  for (const [id, item] of pendingInstalls) {
    const row = { id, shop: item.shop, storeName: item.storeName, createdAt: item.createdAt };
    if (item.token) row.token = encryptPendingToken(item.token);
    rows.push(row);
  }
  try {
    const file = pendingFilePath();
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = file + '.tmp-' + process.pid;
    fs.writeFileSync(tmp, JSON.stringify(rows), { mode: 0o600 });
    fs.renameSync(tmp, file);
  } catch (e) { throw Error('PENDING_PERSIST_FAILED'); }
}

function createPendingInstall(input) {
  loadPersistedPending();
  cleanupPending();
  const o = input || {};
  const id = require('crypto').randomBytes(24).toString('hex');
  const shop = oauth.normalizeShop(o.shop);
  const srcToken = o.token && typeof o.token === 'object' ? o.token : null;
  const token = srcToken ? {
    shop,
    accessToken: String(srcToken.accessToken || ''),
    refreshToken: String(srcToken.refreshToken || ''),
    scope: String(srcToken.scope || ''),
    expiresIn: Number(srcToken.expiresIn) || 0,
    refreshTokenExpiresIn: Number(srcToken.refreshTokenExpiresIn) || 0
  } : null;
  pendingInstalls.set(id, {
    shop,
    token,
    storeName: String(o.storeName || '').trim().slice(0, 80),
    createdAt: Date.now()
  });
  persistPending();
  return { ok: true, id, shop, expiresIn: Math.floor(PENDING_TTL_MS / 1000) };
}

function getPendingInstall(id) {
  loadPersistedPending();
  cleanupPending();
  persistPending();
  const item = pendingInstalls.get(String(id || ''));
  return item || null;
}

async function completePendingInstall(input) {
  const o = input || {};
  const item = getPendingInstall(o.installId);
  if (!item || !item.token) return { ok: false, code: 'INSTALL_EXPIRED', status: 404, msg: 'Shopify 安装授权已过期，请重新从 Shopify 授权进入' };
  const owner = String(o.owner || '').trim();
  if (!owner) return { ok: false, code: 'OWNER_REQUIRED', status: 401, msg: '请先登录后再完成 Shopify 店铺绑定' };
  return withBinding(item.shop, owner, () => bindPending(o, item, owner));
}
async function bindPending(o, item, owner) {
  const cfg = o.cfg || oauth.config();
  const conflictOwner = shopBoundOwner(item.shop);
  if (conflictOwner && conflictOwner !== owner) {
    return { ok: false, code: 'SHOPIFY_SHOP_ALREADY_BOUND', status: 409, msg: '该 Shopify 店铺已绑定到其他账号，不能重复绑定' };
  }
  const token = item.token;
  const save = await saveVault(owner, item.shop, token, cfg, o);
  if (!save.ok) return save;
  const meta = await fetchShopMeta(item.shop, token.accessToken, cfg.apiVersion, o.fetchImpl);
  if (!meta.ok) return meta;
  const bound = bindStore({ owner, shop: item.shop, meta, storeName: item.storeName || ('Shopify 店铺 ' + item.shop), autoPublish: false });
  if (!bound.ok) return bound;
  pendingInstalls.delete(String(o.installId));
  persistPending();
  let webhooks = null;
  if (o.autoRegisterWebhooks !== false) {
    try { webhooks = await registerStoreWebhooks(item.shop, token.accessToken, o); }
    catch (e) { webhooks = { ok: false, code: 'SHOPIFY_WEBHOOK_REGISTER_FAILED', msg: String(e.message || e) }; }
  }
  require('./shopify-service').recordAuthorization(owner, item.shop, webhooks);
  return { ok: true, shop: item.shop, store: bound.store, created: bound.created, meta, webhooks };
}

module.exports = { shopBoundOwner, saveVault, fetchShopMeta, connectFromCode, bindStore, createPendingInstall, getPendingInstall, completePendingInstall, registerStoreWebhooks, PENDING_TTL_MS };
