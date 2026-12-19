'use strict';
/* Shopify Webhook 接收与订阅注册。
   接收侧只信任原始请求体上的 HMAC；没有验签、没有店铺归属、没有签名密钥，
   一律不写订单/商品。事件 ID 用于幂等去重。 */
const core = require('./shopify-core');

function header(headers, name) {
  const h = headers || {};
  const lower = name.toLowerCase();
  for (const key of Object.keys(h)) {
    if (key.toLowerCase() === lower) return String(h[key] == null ? '' : h[key]).trim();
  }
  return '';
}

function bodyText(rawBody) {
  if (Buffer.isBuffer(rawBody)) return rawBody.toString('utf8');
  return String(rawBody == null ? '' : rawBody);
}

async function handle(input, deps) {
  const d = deps || {};
  const headers = input.headers || {};
  const topic = header(headers, 'x-shopify-topic');
  const shopDomainRaw = header(headers, 'x-shopify-shop-domain');
  const eventId = header(headers, 'x-shopify-event-id');
  const hmac = header(headers, 'x-shopify-hmac-sha256');
  if (!topic || !shopDomainRaw || !eventId || !hmac) {
    return { ok: false, code: 'SHOPIFY_WEBHOOK_HEADERS_MISSING', status: 400, msg: 'Webhook 缺少 topic / 店铺域名 / 事件 ID / 签名' };
  }
  let shopDomain;
  try { shopDomain = core.normalizeShopDomain(shopDomainRaw); } catch (e) {
    return { ok: false, code: e.code, status: 400, msg: e.message };
  }

  const ownerRes = await d.resolveOwner(shopDomain);
  if (!ownerRes || !ownerRes.ok) {
    return { ok: false, code: (ownerRes && ownerRes.code) || 'SHOPIFY_SHOP_NOT_CONNECTED', status: 404, msg: '这个店铺还没有登记归属商家' };
  }
  const owner = ownerRes.owner;

  let secret = '';
  try { secret = await d.resolveSecret(owner, shopDomain); } catch (e) { secret = ''; }
  if (!secret) return { ok: false, code: 'SHOPIFY_WEBHOOK_SECRET_MISSING', status: 409, msg: '门户还没有保存这家店的 Webhook 签名密钥' };

  const rawBody = bodyText(input.rawBody);
  const verified = core.verifyWebhook(rawBody, hmac, secret);
  if (!verified.ok) return { ok: false, code: verified.code, status: 401, msg: 'Webhook 签名验证失败' };

  let payload;
  try { payload = rawBody ? JSON.parse(rawBody) : {}; }
  catch (e) { return { ok: false, code: 'INVALID_JSON', status: 400, msg: 'Webhook 请求体不是合法 JSON' }; }

  try {
    const out = d.ingest(owner, { shopDomain, topic, eventId, payload });
    return Object.assign({ ok: true, owner, shopDomain, topic, eventId, payload }, out || {});
  } catch (e) {
    return { ok: false, code: e.code || 'SHOPIFY_WEBHOOK_INGEST_FAILED', status: 500, msg: String(e.message || e) };
  }
}

const TOPIC_ENUM = {
  'orders/create': 'ORDERS_CREATE',
  'orders/updated': 'ORDERS_UPDATED',
  'orders/cancelled': 'ORDERS_CANCELLED',
  'orders/paid': 'ORDERS_PAID',
  'orders/edited': 'ORDERS_EDITED',
  'orders/fulfilled': 'ORDERS_FULFILLED',
  'orders/partially_fulfilled': 'ORDERS_PARTIALLY_FULFILLED',
  'refunds/create': 'REFUNDS_CREATE',
  'products/create': 'PRODUCTS_CREATE',
  'products/update': 'PRODUCTS_UPDATE',
  'products/delete': 'PRODUCTS_DELETE',
  'app/uninstalled': 'APP_UNINSTALLED',
  'app_subscriptions/update': 'APP_SUBSCRIPTIONS_UPDATE'
};
const DEFAULT_TOPICS = [
  'orders/create', 'orders/updated', 'orders/cancelled', 'orders/paid', 'orders/edited',
  'orders/fulfilled', 'orders/partially_fulfilled', 'refunds/create',
  'products/create', 'products/update', 'products/delete',
  'app/uninstalled', 'app_subscriptions/update'
];
const CREATE_MUTATION = `mutation CreateWebhook($topic: WebhookSubscriptionTopic!, $webhookSubscription: WebhookSubscriptionInput!) {
  webhookSubscriptionCreate(topic: $topic, webhookSubscription: $webhookSubscription) {
    webhookSubscription { id topic uri format }
    userErrors { field message }
  }
}`;

const FIND_SUBSCRIPTION = `query FindSubscription($topics: [WebhookSubscriptionTopic!]!, $uri: String!) {
  webhookSubscriptions(first: 25, topics: $topics, uri: $uri) {
    nodes { id topic uri format }
  }
}`;

async function registerWebhooks(input, deps) {
  const o = input || {};
  const client = o.client;
  if (!client || typeof client.request !== 'function') return { ok: false, code: 'SHOPIFY_CLIENT_REQUIRED' };
  const callbackUrl = String(o.callbackUrl || '').trim();
  if (!/^https:\/\/[^/\s]+/i.test(callbackUrl)) {
    return { ok: false, code: 'SHOPIFY_WEBHOOK_URL_INVALID', msg: 'Webhook 回调地址必须是公网 HTTPS 地址' };
  }
  const topics = Array.isArray(o.topics) && o.topics.length ? [...new Set(o.topics)] : DEFAULT_TOPICS;
  const unknown = topics.filter(t => typeof t !== 'string' || !Object.hasOwn(TOPIC_ENUM, t));
  if (unknown.length) return { ok: false, code: 'SHOPIFY_WEBHOOK_TOPIC_INVALID', msg: '不支持的主题：' + unknown.join(', ') };
  const out = [];
  for (const topic of topics) {
    try {
      const r = await client.request('/graphql.json', {
        method: 'POST',
        body: JSON.stringify({
          query: CREATE_MUTATION,
          variables: { topic: TOPIC_ENUM[topic], webhookSubscription: { uri: callbackUrl, format: 'JSON' } }
        })
      });
      const body = (r && r.json) || {};
      const payload = body.data && body.data.webhookSubscriptionCreate;
      const errors = (payload && payload.userErrors) || [];
      const matches = row => !!row?.id && row.topic === TOPIC_ENUM[topic] &&
        row.uri === callbackUrl && row.format === 'JSON';
      const existing = !body.errors?.length && errors.length === 1 &&
        /already (been )?taken|already exists/i.test(errors[0].message);
      let row = !body.errors?.length && !errors.length && payload?.webhookSubscription;
      if (existing) {
        const check = await client.request('/graphql.json', {
          method: 'POST', body: JSON.stringify({ query: FIND_SUBSCRIPTION,
            variables: { topics: [TOPIC_ENUM[topic]], uri: callbackUrl } })
        });
        if (!check.json?.errors?.length) row = check.json?.data?.webhookSubscriptions?.nodes?.find(matches);
      }
      if (matches(row)) out.push({ topic, ok: true, id: row.id, uri: row.uri, existing: !!existing });
      else out.push({ topic, ok: false, error: 'Shopify 未返回与请求一致的订阅结果' });
    } catch (e) {
      out.push({ topic, ok: false, error: '无法确认 Shopify 订阅状态，请稍后重试' });
    }
  }
  const failed = out.filter(x => !x.ok);
  return {
    ok: failed.length === 0,
    code: failed.length ? 'SHOPIFY_WEBHOOK_REGISTER_FAILED' : undefined,
    subscriptions: out,
    failed: failed.length,
    total: out.length
  };
}

module.exports = { handle, registerWebhooks, DEFAULT_TOPICS, TOPIC_ENUM };
