'use strict';
/* Shopify OAuth one-click connect primitives for multi-tenant merchants.
   No secrets are logged or returned to browser. */
const crypto = require('crypto');

const DEFAULT_SCOPES = 'write_products,read_publications,read_orders,read_locations,write_content';
const DEFAULT_REDIRECT = 'https://global.guixinkeji.cn/api/shopify/oauth/callback';
const STATE_TTL_MS = 15 * 60 * 1000;

function b64u(v) { return Buffer.from(v).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); }
function unb64u(v) { return Buffer.from(String(v).replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8'); }
function trim(v) { return String(v == null ? '' : v).trim(); }

function normalizeShop(input) {
  const raw = trim(input).toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '').replace(/\.$/, '');
  if (!/^[a-z0-9][a-z0-9-]*\.myshopify\.com$/.test(raw)) {
    const e = new Error('Shopify 店铺域名必须是 xxx.myshopify.com');
    e.code = 'INVALID_SHOP_DOMAIN';
    throw e;
  }
  return raw;
}

function config(env) {
  const e = env || process.env;
  const clientId = trim(e.SHOPIFY_APP_CLIENT_ID);
  const clientSecret = trim(e.SHOPIFY_APP_CLIENT_SECRET);
  const scopes = trim(e.SHOPIFY_APP_SCOPES) || DEFAULT_SCOPES;
  const redirectUri = trim(e.SHOPIFY_APP_REDIRECT_URI) || DEFAULT_REDIRECT;
  const apiVersion = trim(e.SHOPIFY_APP_API_VERSION) || '2026-10';
  const stateSecret = trim(e.SHOPIFY_OAUTH_STATE_SECRET) || trim(e.SSO_SECRET) || clientSecret;
  return { clientId, clientSecret, scopes, redirectUri, apiVersion, stateSecret };
}

function isConfigured(cfg) {
  const c = cfg || config();
  return !!(c.clientId && c.clientSecret && c.scopes && c.redirectUri && c.stateSecret);
}

// Only link a live listing after its official URL has been confirmed.
function installTarget(listing = process.env.SHOPIFY_APP_STORE_URL) {
  const url = trim(listing);
  const listed = /^https:\/\/apps\.shopify\.com\/[a-z0-9][a-z0-9-]*\/?$/.test(url);
  return { installMode: 'shopify', listed, installUrl: listed ? url : 'https://admin.shopify.com/' };
}

function publicStatus(cfg) {
  const c = cfg || config();
  return {
    configured: isConfigured(c),
    clientId: c.clientId || '',
    scopes: c.scopes || '',
    redirectUri: c.redirectUri || '',
    missing: ['clientId', 'clientSecret'].filter(k => !c[k])
  };
}

function buildAuthorizeUrl(shopInput, state, cfg) {
  const c = cfg || config();
  if (!isConfigured(c)) {
    const e = new Error('平台尚未配置 Shopify App Client ID / Client Secret，请联系平台管理员配置后再连接');
    e.code = 'SHOPIFY_OAUTH_NOT_CONFIGURED';
    throw e;
  }
  const shop = normalizeShop(shopInput);
  const u = new URL('https://' + shop + '/admin/oauth/authorize');
  u.searchParams.set('client_id', c.clientId);
  u.searchParams.set('scope', c.scopes);
  u.searchParams.set('redirect_uri', c.redirectUri);
  u.searchParams.set('state', state);
  return u.toString();
}

function signState(payload, secret, nowMs) {
  const now = Number.isFinite(Number(nowMs)) ? Number(nowMs) : Date.now();
  const body = Object.assign({}, payload, { iat: now, nonce: crypto.randomBytes(12).toString('hex') });
  const encoded = b64u(JSON.stringify(body));
  const sig = crypto.createHmac('sha256', String(secret || '')).update(encoded).digest('base64url');
  return encoded + '.' + sig;
}

function verifyState(state, secret, nowMs) {
  const parts = String(state || '').split('.');
  if (parts.length !== 2 || !parts[0] || !parts[1]) return { ok: false, code: 'STATE_INVALID' };
  const expected = crypto.createHmac('sha256', String(secret || '')).update(parts[0]).digest('base64url');
  const a = Buffer.from(expected), b = Buffer.from(parts[1]);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return { ok: false, code: 'STATE_INVALID' };
  let payload;
  try { payload = JSON.parse(unb64u(parts[0])); } catch (e) { return { ok: false, code: 'STATE_INVALID' }; }
  const now = Number.isFinite(Number(nowMs)) ? Number(nowMs) : Date.now();
  if (!payload || !payload.iat || now - Number(payload.iat) > STATE_TTL_MS || Number(payload.iat) > now + 60_000) {
    return { ok: false, code: 'STATE_EXPIRED' };
  }
  try { payload.shop = normalizeShop(payload.shop); } catch (e) { return { ok: false, code: 'STATE_INVALID' }; }
  const hasEmail = /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(String(payload.email || ''));
  const pendingInstall = payload.pending === true && !payload.email;
  if (!hasEmail && !pendingInstall) return { ok: false, code: 'STATE_INVALID' };
  return { ok: true, payload };
}

function verifyQueryHmac(params, secret) {
  if (!secret) return false;
  const pairs = [];
  const entries = params instanceof URLSearchParams ? [...params.entries()] : Object.entries(params || {});
  for (const [k, v] of entries) {
    if (k === 'hmac' || k === 'signature') continue;
    pairs.push([k, Array.isArray(v) ? v.join(',') : String(v)]);
  }
  pairs.sort((a, b) => a[0].localeCompare(b[0]));
  const message = pairs.map(([k, v]) => k + '=' + v).join('&');
  const expected = crypto.createHmac('sha256', String(secret)).update(message).digest('hex');
  const got = trim(params instanceof URLSearchParams ? params.get('hmac') : (params && params.hmac)).toLowerCase();
  const a = Buffer.from(expected, 'utf8'), b = Buffer.from(got, 'utf8');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

async function exchangeCode(shopInput, code, cfg, fetchImpl) {
  const c = cfg || config();
  const shop = normalizeShop(shopInput);
  if (!isConfigured(c)) {
    const e = new Error('平台尚未配置 Shopify App 凭证'); e.code = 'SHOPIFY_OAUTH_NOT_CONFIGURED'; throw e;
  }
  if (!trim(code)) { const e = new Error('缺少授权 code'); e.code = 'CODE_REQUIRED'; throw e; }
  const f = fetchImpl || global.fetch;
  const body = new URLSearchParams({
    client_id: c.clientId, client_secret: c.clientSecret, code: trim(code), expiring: '1'
  });
  const r = await f('https://' + shop + '/admin/oauth/access_token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
    body,
    signal: AbortSignal.timeout(15000)
  });
  const text = await r.text();
  let j = {};
  try { j = JSON.parse(text); } catch (e) { j = {}; }
  if (!r.ok || !j.access_token) {
    const e = new Error('Shopify 授权换取 Token 失败（HTTP ' + r.status + (j.error_description ? '：' + String(j.error_description).slice(0, 120) : '') + '）');
    e.code = 'SHOPIFY_TOKEN_EXCHANGE_FAILED'; throw e;
  }
  const scopeList = String(j.scope || '').split(',').map(s => s.trim()).filter(Boolean);
  const granted = new Set(scopeList);
  const required = String(c.scopes || '').split(',').map(s => s.trim()).filter(Boolean);
  const satisfied = s => granted.has(s) || (s.startsWith('read_') && granted.has('write_' + s.slice(5)));
  const missing = required.filter(s => !satisfied(s));
  if (missing.length) {
    const e = new Error('商家授权缺少权限：' + missing.join(', ')); e.code = 'SHOPIFY_SCOPES_MISSING'; throw e;
  }
  return {
    shop,
    accessToken: String(j.access_token),
    refreshToken: String(j.refresh_token || ''),
    scope: String(j.scope || ''),
    expiresIn: Number(j.expires_in) || 0,
    refreshTokenExpiresIn: Number(j.refresh_token_expires_in) || 0
  };
}

module.exports = { installTarget, DEFAULT_SCOPES, DEFAULT_REDIRECT, STATE_TTL_MS, normalizeShop, config, isConfigured, publicStatus, buildAuthorizeUrl, signState, verifyState, verifyQueryHmac, exchangeCode };
