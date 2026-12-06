'use strict';
/* 从规芯门户收款账户金库取当前客户自己的收款账户；没有则返回 null。 */
const IDENTITY_URL = String(process.env.IDENTITY_URL || 'https://guixinkeji.cn').replace(/\/+$/, '');
const SSO_SECRET = process.env.SSO_SECRET || '';
const CACHE = new Map();
const TTL = 60 * 1000;

async function resolveCollection(owner, system, provider) {
  const email = String(owner || '').trim().toLowerCase();
  if (!email || !SSO_SECRET) return null;
  const cacheKey = email + ':' + system + ':' + provider;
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
module.exports = { resolveCollection };
