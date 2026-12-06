'use strict';
const core = require('./shopify-core');

async function resolveAccount(owner, shopDomain, opts) {
  const o = opts || {};
  const secret = o.ssoSecret || process.env.SSO_SECRET;
  if (!secret) throw Error('SSO_SECRET 未配置，不能从门户读取 Shopify 凭证');
  const base = String(o.identityUrl || process.env.IDENTITY_URL || 'https://guixinkeji.cn').replace(/\/+$/, '');
  const fetchImpl = o.fetchImpl || global.fetch;
  const shop = core.normalizeShopDomain(shopDomain);
  const r = await fetchImpl(base + '/api/collections/resolve', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-SSO-Secret': secret },
    body: JSON.stringify({ email: owner, system: 'shopify', provider: 'custom_app', clientId: shop })
  });
  if (!r.ok) throw Error('门户 Shopify 凭证不可用（HTTP ' + r.status + '）');
  const data = await r.json();
  const account = data.account || {}, fields = account.fields || {};
  if (account.status !== 'verified') throw Error('门户 Shopify 凭证尚未通过官方验证');
  if (core.normalizeShopDomain(fields.clientId) !== shop || !fields.accessToken) throw Error('门户凭证店铺不匹配或缺少 Token');
  return { shopDomain: shop, fields };
}

async function resolve(owner, shopDomain, opts) {
  const a = await resolveAccount(owner, shopDomain, opts);
  return { shopDomain: a.shopDomain, accessToken: String(a.fields.accessToken) };
}

async function resolveWebhookSecret(owner, shopDomain, opts) {
  const a = await resolveAccount(owner, shopDomain, opts);
  return String(a.fields.webhookSecret || '');
}

module.exports = { resolve, resolveWebhookSecret };
