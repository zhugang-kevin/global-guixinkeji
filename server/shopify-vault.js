'use strict';
const core = require('./shopify-core');

async function resolveAccount(owner, shopDomain, opts) {
  const o = opts || {};
  // Embedded App Home installs store expiring tokens in the local encrypted store;
  // legacy portal-bound merchants continue through the external identity vault below.
  try {
    const embedded = require('./shopify-embedded-store').resolveAccount(owner, shopDomain);
    if (embedded) return embedded;
  } catch (e) { /* fall through to portal */ }
  if (/^shopify\+[^@]+@shops\.guixinkeji\.cn$/i.test(String(owner))) {
    throw Object.assign(Error('请在 Shopify 后台重新打开应用以恢复店铺授权'), { code: 'SHOPIFY_NOT_READY' });
  }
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
  const o = opts || {};
  return {
    shopDomain: a.shopDomain,
    accessToken: String(a.fields.accessToken),
    refreshToken: String(a.fields.refreshToken || ''),
    onRefresh: async () => {
      const token = require('./shopify-token');
      return token.refreshAndPersist(owner, a.shopDomain, Object.assign({}, o, { fetchImpl: o.fetchImpl }));
    }
  };
}

async function resolveWebhookSecret(owner, shopDomain, opts) {
  const a = await resolveAccount(owner, shopDomain, opts);
  return String(a.fields.webhookSecret || process.env.SHOPIFY_APP_CLIENT_SECRET || oauthSecret() || '');
}
function oauthSecret() {
  try { return require('./shopify-oauth').config().clientSecret || ''; } catch (e) { return ''; }
}

module.exports = { resolve, resolveWebhookSecret, resolveAccount };
