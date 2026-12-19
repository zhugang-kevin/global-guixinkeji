'use strict';
/* Public-app Shopify token refresh.
   Uses the expiring offline access token's refresh_token grant, then writes the
   rotated token pair back to the external credential vault. Secrets never leave
   this module in responses/logs. */

const oauth = require('./shopify-oauth');

function cfgOf(opts) {
  const o = opts || {};
  return o.cfg || oauth.config(o.env);
}

async function refreshAccessToken(opts) {
  const o = opts || {};
  const cfg = cfgOf(o);
  if (!cfg.clientId || !cfg.clientSecret) return { ok: false, code: 'SHOPIFY_OAUTH_NOT_CONFIGURED', msg: 'Shopify App 凭证未配置' };
  let shop;
  try { shop = oauth.normalizeShop(o.shop); } catch (e) { return { ok: false, code: e.code || 'INVALID_SHOP_DOMAIN' }; }
  const refreshToken = String(o.refreshToken || '').trim();
  if (!refreshToken) return { ok: false, code: 'REFRESH_TOKEN_MISSING', msg: '缺少 Shopify 刷新令牌，请重新连接店铺' };
  const fetchImpl = o.fetchImpl || global.fetch;
  if (typeof fetchImpl !== 'function') return { ok: false, code: 'FETCH_UNAVAILABLE' };
  const body = new URLSearchParams({
    client_id: cfg.clientId,
    client_secret: cfg.clientSecret,
    grant_type: 'refresh_token',
    refresh_token: refreshToken
  });
  let res;
  try {
    res = await fetchImpl('https://' + shop + '/admin/oauth/access_token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
      body,
      signal: AbortSignal.timeout(15000)
    });
  } catch (e) {
    return { ok: false, code: 'SHOPIFY_REFRESH_NETWORK', msg: '无法连接 Shopify 刷新授权，请稍后重试' };
  }
  const text = await res.text();
  let json = {};
  try { json = JSON.parse(text); } catch (_) { json = {}; }
  if (!res.ok || !json.access_token) {
    return {
      ok: false, code: 'SHOPIFY_REFRESH_FAILED', status: res.status,
      msg: 'Shopify 授权刷新失败（HTTP ' + res.status + '），请重新连接店铺'
    };
  }
  return {
    ok: true,
    shop,
    accessToken: String(json.access_token),
    refreshToken: String(json.refresh_token || refreshToken),
    expiresIn: Number(json.expires_in) || 0,
    refreshTokenExpiresIn: Number(json.refresh_token_expires_in) || 0
  };
}

async function refreshAndPersist(owner, shopDomain, opts) {
  const o = opts || {};
  const vault = require('./shopify-vault');
  let account;
  try { account = await vault.resolveAccount(owner, shopDomain, o); }
  catch (e) { return { ok: false, code: 'VAULT_RESOLVE_FAILED', msg: String((e && e.message) || e) }; }
  const fields = account.fields || {};
  const embeddedStore = require('./shopify-embedded-store');
  const local = embeddedStore.get(account.shopDomain);
  const refreshed = await refreshAccessToken({
    shop: account.shopDomain,
    refreshToken: fields.refreshToken,
    cfg: o.cfg,
    env: o.env,
    fetchImpl: o.fetchImpl
  });
  if (!refreshed.ok) return refreshed;
  if (local) {
    const current = embeddedStore.get(account.shopDomain);
    if (!current || current.owner !== owner || current.accessTokenEnc !== local.accessTokenEnc) {
      return { ok: false, code: 'VAULT_REFRESH_SAVE_FAILED', msg: '店铺授权已变更，请重新打开应用' };
    }
    const savedLocal = embeddedStore.save(owner, account.shopDomain, {
      accessToken: refreshed.accessToken, refreshToken: refreshed.refreshToken, scope: local.scope,
      expiresIn: refreshed.expiresIn, refreshTokenExpiresIn: refreshed.refreshTokenExpiresIn
    });
    if (!savedLocal.ok) return { ok: false, code: 'VAULT_REFRESH_SAVE_FAILED', msg: '刷新后的授权未能写回本地加密凭证库' };
    return { ok: true, accessToken: refreshed.accessToken, expiresIn: refreshed.expiresIn };
  }
  const connect = require('./shopify-connect');
  const saved = await connect.saveVault(owner, account.shopDomain, {
    accessToken: refreshed.accessToken,
    refreshToken: refreshed.refreshToken,
    expiresIn: refreshed.expiresIn,
    refreshTokenExpiresIn: refreshed.refreshTokenExpiresIn
  }, cfgOf(o), o);
  if (!saved.ok) return { ok: false, code: 'VAULT_REFRESH_SAVE_FAILED', msg: saved.msg || '刷新后的授权未能写回凭证库' };
  return { ok: true, accessToken: refreshed.accessToken, expiresIn: refreshed.expiresIn };
}

module.exports = { refreshAccessToken, refreshAndPersist };
