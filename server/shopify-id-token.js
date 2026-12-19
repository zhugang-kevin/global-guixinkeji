'use strict';
/* Shopify App Home ID token (formerly session token) verification and token exchange.
   Docs: ID tokens are strict compact JWS (HS256, client secret), max 1 minute TTL,
   claims aud/iss/dest/exp/nbf must be validated before exchanging for an access token. */
const crypto = require('crypto');

function b64uDecode(seg) {
  if (!/^[A-Za-z0-9_-]+$/.test(seg)) throw new Error('BAD_BASE64URL');
  const padded = seg + '='.repeat((4 - seg.length % 4) % 4);
  return Buffer.from(padded.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8');
}
function b64u(buf) { return Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); }
function nowSec() { return Math.floor(Date.now() / 1000); }
function trim(v) { return String(v == null ? '' : v).trim(); }

function verifyIdToken(token, opts) {
  const o = opts || {};
  const secret = trim(o.clientSecret);
  if (!secret) return { ok: false, status: 500, code: 'SHOPIFY_APP_CLIENT_SECRET_MISSING', msg: 'Shopify App Client Secret 未配置' };
  const clientId = trim(o.clientId);
  if (!clientId) return { ok: false, status: 500, code: 'SHOPIFY_APP_CLIENT_ID_MISSING', msg: 'Shopify App Client ID 未配置' };
  const raw = trim(token);
  if (!/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(raw)) {
    return { ok: false, status: 401, code: 'SHOPIFY_ID_TOKEN_INVALID', msg: 'ID token 格式无效' };
  }
  const parts = raw.split('.');
  let header, payload;
  try {
    header = JSON.parse(b64uDecode(parts[0]));
    payload = JSON.parse(b64uDecode(parts[1]));
  } catch (e) { return { ok: false, status: 401, code: 'SHOPIFY_ID_TOKEN_INVALID', msg: 'ID token 无法解析' }; }
  if (!header || header.alg !== 'HS256' || header.typ && header.typ !== 'JWT') {
    return { ok: false, status: 401, code: 'SHOPIFY_ID_TOKEN_INVALID', msg: 'ID token 签名算法不受支持' };
  }
  const expected = crypto.createHmac('sha256', secret).update(parts[0] + '.' + parts[1]).digest();
  let got;
  try { got = Buffer.from(parts[2].replace(/-/g, '+').replace(/_/g, '/'), 'base64'); }
  catch (e) { got = Buffer.alloc(0); }
  if (got.length !== expected.length || !crypto.timingSafeEqual(got, expected)) {
    return { ok: false, status: 401, code: 'SHOPIFY_ID_TOKEN_INVALID', msg: 'ID token 签名无效' };
  }
  if (!payload || typeof payload !== 'object') return { ok: false, status: 401, code: 'SHOPIFY_ID_TOKEN_INVALID', msg: 'ID token 载荷无效' };
  const now = Number.isFinite(Number(o.now)) ? Number(o.now) : nowSec();
  const exp = Number(payload.exp), nbf = Number(payload.nbf);
  if (!Number.isFinite(exp) || exp <= now) return { ok: false, status: 401, code: 'SHOPIFY_ID_TOKEN_EXPIRED', msg: 'ID token 已过期，请刷新后重试' };
  if (!Number.isFinite(nbf) || nbf > now) return { ok: false, status: 401, code: 'SHOPIFY_ID_TOKEN_INVALID', msg: 'ID token 尚未生效' };
  const destRaw = trim(payload.dest);
  let shop = '';
  try {
    const u = new URL(destRaw);
    if (u.protocol !== 'https:' || u.pathname !== '/' || u.search || u.hash) throw new Error('bad');
    shop = u.hostname.toLowerCase();
    if (!/^[a-z0-9][a-z0-9-]*\.myshopify\.com$/.test(shop)) throw new Error('bad');
  } catch (e) { return { ok: false, status: 401, code: 'SHOPIFY_ID_TOKEN_INVALID', msg: 'ID token 店铺域名无效' }; }
  const origin = 'https://' + shop;
  if (trim(payload.aud) !== clientId) return { ok: false, status: 401, code: 'SHOPIFY_ID_TOKEN_INVALID', msg: 'ID token audience 不匹配' };
  if (trim(payload.iss) !== origin + '/admin') return { ok: false, status: 401, code: 'SHOPIFY_ID_TOKEN_INVALID', msg: 'ID token issuer 不匹配' };
  if (destRaw.replace(/\/$/, '') !== origin) return { ok: false, status: 401, code: 'SHOPIFY_ID_TOKEN_INVALID', msg: 'ID token destination 不匹配' };
  return { ok: true, shop, userId: trim(payload.sub), sessionId: trim(payload.sid), payload };
}

async function exchangeIdToken(input) {
  const o = input || {};
  const cfg = o.cfg || {};
  const clientId = trim(cfg.clientId), clientSecret = trim(cfg.clientSecret);
  const shop = trim(o.shop).toLowerCase();
  if (!/^[a-z0-9][a-z0-9-]*\.myshopify\.com$/.test(shop)) return { ok: false, code: 'INVALID_SHOP_DOMAIN', msg: '店铺域名无效' };
  if (!clientId || !clientSecret) return { ok: false, code: 'SHOPIFY_OAUTH_NOT_CONFIGURED', msg: 'Shopify App 凭证未配置' };
  const subject = trim(o.idToken);
  if (!subject) return { ok: false, code: 'SHOPIFY_ID_TOKEN_INVALID', msg: '缺少 ID token' };
  const fetchImpl = o.fetchImpl || global.fetch;
  const body = new URLSearchParams({
    client_id: clientId,
    client_secret: clientSecret,
    grant_type: 'urn:ietf:params:oauth:grant-type:token-exchange',
    subject_token: subject,
    subject_token_type: 'urn:ietf:params:oauth:token-type:id_token',
    requested_token_type: 'urn:shopify:params:oauth:token-type:offline-access-token',
    expiring: '1'
  });
  let res;
  try {
    res = await fetchImpl('https://' + shop + '/admin/oauth/access_token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
      body,
      signal: AbortSignal.timeout(15000)
    });
  } catch (e) { return { ok: false, code: 'SHOPIFY_TOKEN_EXCHANGE_FAILED', msg: '无法连接 Shopify 换取店铺授权，请稍后重试' }; }
  const text = await res.text();
  let json = {};
  try { json = JSON.parse(text); } catch (_) { json = {}; }
  if (!res.ok || !json.access_token) {
    return { ok: false, code: 'SHOPIFY_TOKEN_EXCHANGE_FAILED', status: res.status, msg: 'Shopify 授权换取 Token 失败（HTTP ' + res.status + '）' };
  }
  const granted = new Set(String(json.scope || '').split(',').map(s => s.trim()).filter(Boolean));
  const requested = String(cfg.scopes || '').split(',').map(s => s.trim()).filter(Boolean);
  const satisfied = s => granted.has(s) || (s.startsWith('read_') && granted.has('write_' + s.slice(5)));
  const missing = requested.filter(s => !satisfied(s));
  if (missing.length) return { ok: false, code: 'SHOPIFY_SCOPES_MISSING', msg: '商家授权缺少权限：' + missing.join(', '), missing };
  if (!String(json.refresh_token || '').trim() || !(Number(json.expires_in) > 0) || !(Number(json.refresh_token_expires_in) > 0)) {
    return { ok: false, code: 'SHOPIFY_TOKEN_EXCHANGE_FAILED', msg: 'Shopify 未返回可刷新的限时授权，请从后台重新打开应用。' };
  }
  return {
    ok: true, shop,
    accessToken: String(json.access_token),
    refreshToken: String(json.refresh_token || ''),
    expiresIn: Number(json.expires_in) || 0,
    refreshTokenExpiresIn: Number(json.refresh_token_expires_in) || 0,
    scope: String(json.scope || '')
  };
}

module.exports = { verifyIdToken, exchangeIdToken, b64uDecode, b64u };
