'use strict';
/* 从规芯门户统一 Key 金库取当前客户的文本模型 Key；没有 Key 返回 null。 */
const IDENTITY_URL = String(process.env.IDENTITY_URL || 'https://guixinkeji.cn').replace(/\/+$/, '');
const SSO_SECRET = process.env.SSO_SECRET || '';
const CACHE = new Map();
const TTL = 60 * 1000;

async function resolveAiKey(owner) {
  const email = String(owner || '').trim().toLowerCase();
  if (!email || !SSO_SECRET) return null;
  const hit = CACHE.get(email);
  if (hit && Date.now() - hit.at < TTL) return hit.cfg;
  try {
    const r = await fetch(IDENTITY_URL + '/api/keys/resolve', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-SSO-Secret': SSO_SECRET },
      body: JSON.stringify({ email, service: 'global_ai' })
    });
    if (!r.ok) return null;
    const d = await r.json();
    if (!d.ok || !d.config || !d.config.apiKey) return null;
    CACHE.set(email, { at: Date.now(), cfg: d.config });
    return d.config;
  } catch (e) { return null; }
}
module.exports = { resolveAiKey };
