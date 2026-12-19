'use strict';
/* Shopify App Pricing (managed pricing) for the embedded Guixin Connector app.
   Plan: 30-day free trial, then USD $5.00 every 30 days, configured in the
   Partner Dashboard and approved on Shopify's hosted plan selection page.
   The app must not call appSubscriptionCreate while App Pricing is enabled. */
const store = require('./store');
const vault = require('./shopify-vault');
const clientLib = require('./shopify-client');

const FILE = 'shopify_billing.json';
const PLAN = {
  id: 'guixin-monthly',
  name: 'Guixin Monthly',
  amount: '5.00',
  currencyCode: 'USD',
  interval: 'EVERY_30_DAYS',
  trialDays: 30
};
const { currentContract, ACTIVE_QUERY } = require('./shopify-partner');
const AUTHORITY = 'partner.activeSubscription';
const MAX_AGE = 120000;
const pending = new Map();

function trim(v) { return String(v == null ? '' : v).trim(); }
function loadAll() {
  const raw = store.load(FILE, {});
  return (raw && typeof raw === 'object' && !Array.isArray(raw)) ? raw : {};
}
function saveAll(d) { store.save(FILE, d, { redaction: true }); }
function keyOf(shop) { return trim(shop).toLowerCase(); }
function flag(v, fallback) {
  if (v === undefined || v === null || v === '') return fallback;
  return /^(1|true|yes|on)$/i.test(String(v));
}
function billingTest(opts) {
  const o = opts || {};
  if (o.test !== undefined) return o.test === true;
  if (process.env.SHOPIFY_BILLING_TEST !== undefined && process.env.SHOPIFY_BILLING_TEST !== '') return flag(process.env.SHOPIFY_BILLING_TEST, false);
  const publicProd = process.env.NODE_ENV === 'production' && /^(1|true|yes|on)$/i.test(process.env.OPC_PUBLIC_MODE || '');
  return !publicProd;
}
function appHandle() { return trim(process.env.SHOPIFY_APP_HANDLE || 'guixin-connector'); }
function planSelectionUrl(shopDomain) {
  const shop = keyOf(shopDomain);
  if (!/^[a-z0-9][a-z0-9-]*\.myshopify\.com$/.test(shop)) return '';
  const storeHandle = shop.replace(/\.myshopify\.com$/, '');
  return 'https://admin.shopify.com/store/' + encodeURIComponent(storeHandle) +
    '/charges/' + encodeURIComponent(appHandle()) + '/pricing_plans';
}
function normalizeStatus(s) {
  const v = trim(s).toUpperCase();
  if (['ACTIVE', 'CANCELLED', 'DECLINED', 'EXPIRED', 'FROZEN', 'PENDING'].includes(v)) return v;
  return v || 'NONE';
}
function recordOf(shop) { return loadAll()[keyOf(shop)] || null; }

function statusView(owner, shop) {
  const saved = recordOf(shop);
  const rec = saved && saved.owner === owner && owner ? saved : {};
  const until = Date.parse(rec.verifiedUntil);
  const verified = rec.authority === AUTHORITY && until > Date.now() && until <= Date.now() + MAX_AGE;
  const entitled = verified && (rec.status === 'ACTIVE' || rec.status === 'TRIAL');
  return {
    ok: true, verified, entitled,
    status: verified || rec.uninstalledAt ? rec.status : 'NONE',
    shopDomain: keyOf(shop), plan: { ...PLAN },
    subscriptionId: entitled ? rec.subscriptionId : null,
    currentPeriodEnd: entitled ? rec.currentPeriodEnd : null,
    trialStartedAt: entitled ? rec.trialStartedAt || null : null,
    trialEndsAt: entitled ? rec.trialEndsAt : null,
    subscriptionCreatedAt: rec.subscriptionCreatedAt || null,
    cancelAtEndOfCycle: entitled && rec.cancelAtEndOfCycle === true,
    pendingChange: entitled && rec.pendingChange === true,
    noCharge: entitled && rec.noCharge === true,
    lastVerifiedAt: rec.authority === AUTHORITY ? rec.lastVerifiedAt : null,
    updatedAt: rec.updatedAt || null,
    planSelectionUrl: verified ? planSelectionUrl(shop) : null,
    billingSource: 'shopify-app-pricing'
  };
}
function updateLocal(owner, shop, patch) {
  const key = keyOf(shop);
  if (!key) return { ok: false, code: 'INVALID_SHOP_DOMAIN' };
  const d = loadAll();
  const prev = d[key] || { shopDomain: key, owner: owner || '', createdAt: new Date().toISOString() };
  d[key] = Object.assign({}, prev, patch || {}, { shopDomain: key, owner: owner || prev.owner || '', updatedAt: new Date().toISOString() });
  saveAll(d);
  return { ok: true, record: d[key] };
}
function remove(shop) {
  const key = keyOf(shop);
  pending.delete(key);
  const d = loadAll();
  if (d[key]) { delete d[key]; saveAll(d); return { ok: true, removed: 1 }; }
  return { ok: true, removed: 0 };
}

async function clientFor(owner, shop, opts) {
  const o = opts || {};
  if (o.client) return { ok: true, client: o.client };
  let credential;
  try { credential = await (o.resolve || vault.resolve)(owner, shop, { fetchImpl: o.fetchImpl }); }
  catch (e) { return { ok: false, code: 'SHOPIFY_NOT_READY', msg: trim(e && e.message) || '门户 Shopify 凭证不可用' }; }
  try {
    const client = (o.clientFactory || clientLib.createClient)({
      shopDomain: shop, accessToken: credential.accessToken, onRefresh: credential.onRefresh, fetchImpl: o.fetchImpl
    });
    return { ok: true, client };
  } catch (e) { return { ok: false, code: 'BILLING_CLIENT_REQUIRED', msg: trim(e && e.message) || '无法创建 Shopify 客户端' }; }
}

function failed() {
  return { ok: false, code: 'BILLING_VERIFY_FAILED', msg: '暂时无法核实 Shopify 套餐，请稍后重试，无需再次购买。' };
}
async function verifyActiveSubscription(owner, shopDomain, opts = {}) {
  const shop = keyOf(shopDomain);
  if (!owner || !planSelectionUrl(shop)) return failed();
  const previous = pending.get(shop);
  if (previous) return previous.owner === owner ? previous.promise : failed();
  const entry = { owner };
  pending.set(shop, entry);
  entry.promise = (async () => {
    let contract;
    try {
      const client = await clientFor(owner, shop, opts);
      contract = client.ok && await currentContract(client.client, shop, opts, PLAN);
    }
    catch (_) { contract = null; }
    // A webhook, uninstall or erasure invalidates any older in-flight read.
    if (pending.get(shop) !== entry) return failed();
    if (!contract) {
      if (recordOf(shop)?.owner === owner) updateLocal(owner, shop, { verifiedUntil: null });
      return failed();
    }
    const now = Date.now();
    const until = Math.min(now + MAX_AGE, Date.parse(contract.currentPeriodEnd) || Infinity);
    const previousRecord = recordOf(shop);
    const trialStartedAt = contract.status === 'TRIAL'
      ? (contract.trialStartedAt || (previousRecord && previousRecord.owner === owner && previousRecord.trialStartedAt) || contract.subscriptionCreatedAt || new Date(now).toISOString())
      : null;
    updateLocal(owner, shop, { ...contract, trialStartedAt, authority: AUTHORITY, uninstalledAt: null,
      lastVerifiedAt: new Date(now).toISOString(), verifiedUntil: new Date(until).toISOString() });
    const billing = statusView(owner, shop);
    return billing.verified ? { ...billing, billing } : failed();
  })().finally(() => { if (pending.get(shop) === entry) pending.delete(shop); });
  return entry.promise;
}

function uninstall(owner, shop) {
  pending.delete(keyOf(shop));
  return updateLocal(owner, shop, { status: 'CANCELLED', verifiedUntil: null, uninstalledAt: new Date().toISOString() });
}

function createSubscription(owner, shopDomain, opts) {
  const shop = keyOf(shopDomain);
  const url = planSelectionUrl(shop);
  if (!url) return { ok: false, code: 'INVALID_SHOP_DOMAIN', msg: '缺少有效 Shopify 店铺域名' };
  updateLocal(owner, shop, { lastPlanSelectionAt: new Date().toISOString() });
  return {
    ok: true,
    billingSource: 'shopify-app-pricing',
    planSelectionUrl: url,
    plan: statusView(owner, shop).plan,
    trialDays: PLAN.trialDays
  };
}

function handleWebhook(owner, shopDomain, topic, payload) {
  const t = trim(topic).toLowerCase();
  if (t !== 'app_subscriptions/update') return { ok: true, skipped: true };
  const shop = keyOf(shopDomain);
  if (!shop) return { ok: false, code: 'INVALID_SHOP_DOMAIN' };
  // Charge updates can be delayed and out of order. Even a cancelled charge
  // can still be paid through the end of the billing cycle.
  pending.delete(shop);
  const prev = recordOf(shop);
  if (prev?.owner === owner && !prev.uninstalledAt) updateLocal(owner, shop, { verifiedUntil: null });
  return { ok: true, refreshRequired: true };
}

function isEntitled(owner, shop) {
  const s = statusView(owner, shop);
  return !!(s && s.entitled);
}

module.exports = {
  PLAN, FILE, billingTest, appHandle, planSelectionUrl, normalizeStatus, statusView, updateLocal, remove,
  verifyActiveSubscription, createSubscription, handleWebhook, isEntitled, uninstall, ACTIVE_QUERY
};
