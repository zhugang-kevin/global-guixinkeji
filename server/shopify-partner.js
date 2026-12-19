'use strict';
// Admin identifies this installation only. Partner API is the billing authority.
const IDENTITY_QUERY = 'query BillingIdentity { shop { id myshopifyDomain } currentAppInstallation { app { id } activeSubscriptions { id createdAt } } }';
const ACTIVE_QUERY = `query ActiveSubscription($appId: ID!, $shopId: ID!) {
  activeSubscription(appId: $appId, shopId: $shopId) {
    app { id } shop { id myshopifyDomain }
    billingPeriod cancelAtEndOfCycle trialEndsAt legacySubscriptionId
    currentBillingCycle { startTime endTime }
    items { handle price { __typename currency ... on FlatRatePrice { amount } } }
    pendingUpdate { billingPeriod }
  }
}`;
let nextSlot = 0;
const trim = value => String(value || '').trim();
const keyOf = value => trim(value).toLowerCase();

function partnerConfig() {
  const org = trim(process.env.SHOPIFY_PARTNER_ORG_ID);
  const token = trim(process.env.SHOPIFY_PARTNER_API_ACCESS_TOKEN);
  const appId = trim(process.env.SHOPIFY_APP_GID);
  if (!/^[1-9]\d*$/.test(org) || !token || (appId && !/^gid:\/\/shopify\/App\/\d+$/.test(appId))) return null;
  return { token, appId, url: 'https://partners.shopify.com/' + org + '/api/2026-10/graphql.json' };
}

async function installation(client, shop) {
  const config = partnerConfig();
  if (!config) return null;
  const identity = await client.request('/graphql.json', { method: 'POST', body: JSON.stringify({ query: IDENTITY_QUERY }) });
  const admin = identity.json;
  if (identity.status !== 200 || admin?.errors?.length) return null;
  const shopId = admin?.data?.shop?.id;
  const appId = admin?.data?.currentAppInstallation?.app?.id;
  if (!/^gid:\/\/shopify\/Shop\/\d+$/.test(shopId) || keyOf(admin.data.shop.myshopifyDomain) !== shop ||
      !/^gid:\/\/shopify\/App\/\d+$/.test(appId) || (config.appId && config.appId !== appId)) return null;
  const subs = admin?.data?.currentAppInstallation?.activeSubscriptions;
  const created = Array.isArray(subs) && subs[0] && Number.isFinite(Date.parse(subs[0].createdAt)) ? subs[0].createdAt : null;
  return { shopId, appId, config, subscriptionCreatedAt: created };
}

async function currentContract(client, shop, opts, plan) {
  const target = await installation(client, shop);
  if (!target) return null;
  const { shopId, appId, config } = target;
  // Partner API: 4 requests/s per client. Coalesce per shop and bound the
  // queue on this single-process server rather than retrying indefinitely.
  const delay = Math.max(0, nextSlot - Date.now());
  if (delay > 4000) return null;
  nextSlot = Date.now() + delay + 260;
  if (delay) await new Promise(resolve => setTimeout(resolve, delay));
  const res = await (opts.partnerFetch || global.fetch)(config.url, {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(8000),
    headers: { 'Content-Type': 'application/json', 'X-Shopify-Access-Token': config.token },
    body: JSON.stringify({ query: ACTIVE_QUERY, variables: { appId, shopId } })
  });
  if (!res.ok) return null;
  const data = await res.json();
  if (!data || data.errors?.length) return null;
  return parseContract(data, shop, shopId, appId, plan, target.subscriptionCreatedAt);
}

function parseContract(data, shop, shopId, appId, plan, subscriptionCreatedAt) {
  const sub = data.data?.activeSubscription;
  if (sub === null) return { status: 'NONE', subscriptionId: null, currentPeriodEnd: null, trialEndsAt: null,
    trialStartedAt: null, subscriptionCreatedAt: null,
    pendingChange: false, cancelAtEndOfCycle: false, noCharge: false };
  if (!sub || sub.app?.id !== appId || sub.shop?.id !== shopId || keyOf(sub.shop.myshopifyDomain) !== shop ||
      sub.billingPeriod !== plan.interval || !Array.isArray(sub.items)) return null;
  const item = sub.items.find(i => i?.handle === plan.id);
  if (item?.price?.__typename !== 'FlatRatePrice' || item.price.currency !== plan.currencyCode ||
      !/^\d+(\.\d+)?$/.test(String(item.price.amount))) return null;
  const trial = sub.currentBillingCycle === null && Date.parse(sub.trialEndsAt) > Date.now();
  const end = trial ? sub.trialEndsAt : sub.currentBillingCycle?.endTime;
  if (!(Date.parse(end) > Date.now()) || (!trial && !(Date.parse(sub.currentBillingCycle.startTime) <= Date.now()))) return null;
  const created = Number.isFinite(Date.parse(subscriptionCreatedAt)) ? subscriptionCreatedAt : null;
  return {
    status: trial ? 'TRIAL' : 'ACTIVE', subscriptionId: sub.legacySubscriptionId || null,
    currentPeriodEnd: end, trialEndsAt: trial ? end : null,
    trialStartedAt: trial ? created : null, subscriptionCreatedAt: created,
    noCharge: Number(item.price.amount) === 0,
    cancelAtEndOfCycle: sub.cancelAtEndOfCycle === true, pendingChange: !!sub.pendingUpdate
  };
}
module.exports = { currentContract, ACTIVE_QUERY };
