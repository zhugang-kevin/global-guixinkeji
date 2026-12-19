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
const ACTIVE_QUERY = `query ActiveAppSubscriptions { currentAppInstallation { activeSubscriptions { id name status currentPeriodEnd } } }`;

function trim(v) { return String(v == null ? '' : v).trim(); }
function loadAll() {
  const raw = store.load(FILE, {});
  return (raw && typeof raw === 'object' && !Array.isArray(raw)) ? raw : {};
}
function saveAll(d) { store.save(FILE, d); }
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
  const rec = recordOf(shop);
  const entitled = !!(rec && (rec.status === 'ACTIVE' || rec.status === 'TRIAL'));
  return {
    ok: true,
    entitled,
    status: rec && rec.status ? rec.status : 'NONE',
    shopDomain: keyOf(shop),
    plan: {
      id: PLAN.id, name: PLAN.name, amount: PLAN.amount, currencyCode: PLAN.currencyCode,
      interval: PLAN.interval, trialDays: PLAN.trialDays
    },
    subscriptionId: rec ? rec.subscriptionId || null : null,
    currentPeriodEnd: rec ? rec.currentPeriodEnd || null : null,
    lastVerifiedAt: rec ? rec.lastVerifiedAt || null : null,
    updatedAt: rec ? rec.updatedAt || null : null,
    planSelectionUrl: planSelectionUrl(shop) || null,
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

async function gql(client, query, variables) {
  const r = await client.request('/graphql.json', { method: 'POST', body: JSON.stringify({ query, variables: variables || {} }) });
  const json = r && r.json || {};
  if (r.status < 200 || r.status >= 300 || (Array.isArray(json.errors) && json.errors.length)) {
    const first = json.errors && json.errors[0];
    return { ok: false, code: 'BILLING_GRAPHQL_FAILED', msg: 'Shopify 账单请求失败：' + trim((first && first.message) || ('HTTP ' + r.status)).slice(0, 200) };
  }
  return { ok: true, data: json.data || {} };
}

async function verifyActiveSubscription(owner, shopDomain, opts) {
  const o = opts || {};
  const shop = keyOf(shopDomain);
  const c = await clientFor(owner, shop, o);
  if (!c.ok) return c;
  let out;
  try { out = await gql(c.client, ACTIVE_QUERY, {}); }
  catch (e) { return { ok: false, code: 'BILLING_VERIFY_FAILED', msg: '无法读取 Shopify 订阅状态：' + trim(e && e.message).slice(0, 160) }; }
  if (!out.ok) return { ok: false, code: 'BILLING_VERIFY_FAILED', msg: out.msg };
  const nodes = (((out.data.currentAppInstallation || {}).activeSubscriptions) || []);
  const active = nodes.find(x => x && /^gid:\/\/shopify\/AppSubscription\/\d+$/.test(String(x.id || '')) && normalizeStatus(x.status) === 'ACTIVE');
  if (active) {
    updateLocal(owner, shop, {
      subscriptionId: active.id, name: active.name || PLAN.name, status: 'ACTIVE',
      currentPeriodEnd: active.currentPeriodEnd || null, lastVerifiedAt: new Date().toISOString(),
      plan: { id: PLAN.id, amount: PLAN.amount, currencyCode: PLAN.currencyCode, trialDays: PLAN.trialDays }
    });
    return { ok: true, entitled: true, status: 'ACTIVE', subscriptionId: active.id, currentPeriodEnd: active.currentPeriodEnd || null, billing: statusView(owner, shop) };
  }
  const prev = recordOf(shop);
  const prevStatus = prev && prev.status ? prev.status : 'NONE';
  const nextStatus = prevStatus === 'PENDING' ? 'PENDING' : (prevStatus !== 'NONE' ? 'CANCELLED' : 'NONE');
  updateLocal(owner, shop, { status: nextStatus, lastVerifiedAt: new Date().toISOString() });
  return { ok: true, entitled: false, status: nextStatus, billing: statusView(owner, shop) };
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
  const p = payload || {};
  const sub = p.app_subscription || p.appSubscription || p;
  const gid = trim(sub.admin_graphql_api_id || sub.id);
  const status = normalizeStatus(sub.status || p.status);
  if (!/^gid:\/\/shopify\/AppSubscription\/\d+$/.test(gid) || !status) {
    return { ok: false, code: 'BILLING_SUBSCRIPTION_INVALID', msg: '订阅 Webhook 缺少有效订阅编号或状态' };
  }
  updateLocal(owner, shop, {
    subscriptionId: gid, status, name: trim(sub.name) || PLAN.name,
    lastVerifiedAt: new Date().toISOString()
  });
  return { ok: true, subscriptionId: gid, status };
}

function isEntitled(owner, shop) {
  const s = statusView(owner, shop);
  return !!(s && s.entitled);
}

module.exports = {
  PLAN, FILE, billingTest, appHandle, planSelectionUrl, normalizeStatus, statusView, updateLocal, remove,
  verifyActiveSubscription, createSubscription, handleWebhook, isEntitled, ACTIVE_QUERY
};
