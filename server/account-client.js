'use strict';
/* 从规芯门户收款账户金库取当前客户自己的收款账户，并按需保存/同步验证状态。 */
const IDENTITY_URL = String(process.env.IDENTITY_URL || 'https://guixinkeji.cn').replace(/\/+$/, '');
const SSO_SECRET = process.env.SSO_SECRET || '';
const CACHE = new Map();
const TTL = 60 * 1000;

function cacheKeyOf(email, system, provider) { return String(email || '').trim().toLowerCase() + ':' + system + ':' + provider; }
function validEmail(v) { return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(v || '')); }
function clearCache(owner) {
  if (owner === undefined) { CACHE.clear(); return; }
  const prefix = String(owner || '').trim().toLowerCase() + ':';
  for (const k of Array.from(CACHE.keys())) if (k.indexOf(prefix) === 0) CACHE.delete(k);
}
async function postIdentity(pathname, body) {
  if (!SSO_SECRET) return { ok: false, code: 'IDENTITY_NOT_CONFIGURED', msg: '独立账号与门户服务尚未配置，无法保存或验证收款账户' };
  let r, data = null;
  try {
    r = await fetch(IDENTITY_URL + pathname, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-SSO-Secret': SSO_SECRET },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(10000)
    });
    try { data = await r.json(); } catch (e) { data = null; }
  } catch (e) {
    return { ok: false, code: 'IDENTITY_UNAVAILABLE', msg: '门户服务暂时不可用，请稍后重试' };
  }
  if (!r || !r.ok) {
    return { ok: false, code: (data && data.code) || 'IDENTITY_ERROR', msg: (data && (data.error || data.message || data.msg)) || '门户服务返回错误' };
  }
  return Object.assign({ ok: true }, data || {});
}

async function resolveCollection(owner, system, provider) {
  const email = String(owner || '').trim().toLowerCase();
  if (!validEmail(email) || !SSO_SECRET) return null;
  const cacheKey = cacheKeyOf(email, system, provider);
  const hit = CACHE.get(cacheKey);
  if (hit && Date.now() - hit.at < TTL) return hit.account;
  try {
    const r = await fetch(IDENTITY_URL + '/api/collections/resolve', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-SSO-Secret': SSO_SECRET },
      body: JSON.stringify({ email, system, provider }),
      signal: AbortSignal.timeout(5000)
    });
    if (!r.ok) return null;
    const d = await r.json();
    if (!d.ok || !d.account || !d.account.fields) return null;
    CACHE.set(cacheKey, { at: Date.now(), account: d.account });
    return d.account;
  } catch (e) { return null; }
}

async function importCollection(owner, system, provider, fields, opts) {
  const email = String(owner || '').trim().toLowerCase();
  if (!email || !validEmail(email)) return { ok: false, code: 'IDENTITY_EMAIL_REQUIRED', msg: '当前账号未绑定有效邮箱，无法保存到门户收款账户；请先绑定邮箱或登录规芯门户处理' };
  const out = await postIdentity('/api/collections/import', {
    email, system, provider, fields: fields || {},
    overwrite: !!(opts && opts.overwrite),
    label: (opts && opts.label) || '',
    source: (opts && opts.source) || 'global'
  });
  clearCache(email);
  if (!out.ok) return out;
  return out;
}

async function verifyCollection(owner, system, provider, opts) {
  const email = String(owner || '').trim().toLowerCase();
  if (!email || !validEmail(email)) return { ok: false, code: 'IDENTITY_EMAIL_REQUIRED', msg: '当前账号未绑定有效邮箱，无法同步门户收款账户状态；请先绑定邮箱或登录规芯门户处理' };
  const body = { email, system, provider };
  if (opts && opts.clientId) body.clientId = opts.clientId;
  const out = await postIdentity('/api/collections/verify', body);
  clearCache(email);
  return out;
}

module.exports = { resolveCollection, importCollection, verifyCollection, clearCache };
