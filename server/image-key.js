'use strict';
/* 从规芯门户统一 Key 金库读取图片模型配置。
   - 优先使用门户「套图工场图片模型」(ima_image) 的 Key/Base URL/模型；
   - 未单独配置图片 Key 时，才回退使用同账号已配置的中转站文本 Key（source=global_ai_fallback），
     模型使用默认图片模型；中转站分组未开启图片权限时会如实返回上游 403，不伪造图片。
   - 不缓存明文 Key 到日志，不返回 Key 内容。 */
const IDENTITY_URL = String(process.env.IDENTITY_URL || 'https://guixinkeji.cn').replace(/\/+$/, '');
const SSO_SECRET = process.env.SSO_SECRET || '';
const CACHE = new Map();
const TTL = 60 * 1000;

async function resolveServiceKey(owner, service) {
  const email = String(owner || '').trim().toLowerCase();
  if (!email || !SSO_SECRET) return null;
  const cacheKey = email + '|' + service;
  const hit = CACHE.get(cacheKey);
  if (hit && Date.now() - hit.at < TTL) return hit.cfg;
  try {
    const r = await fetch(IDENTITY_URL + '/api/keys/resolve', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-SSO-Secret': SSO_SECRET },
      body: JSON.stringify({ email, service }),
      signal: AbortSignal.timeout(5000)
    });
    if (!r.ok) return null;
    const d = await r.json();
    if (!d.ok || !d.config || !d.config.apiKey) return null;
    const cfg = Object.assign({}, d.config, { service, source: 'portal:' + service });
    CACHE.set(cacheKey, { at: Date.now(), cfg });
    return cfg;
  } catch (e) { return null; }
}

async function resolveImageKey(owner) {
  const image = await resolveServiceKey(owner, 'ima_image');
  if (image) return image;
  const text = await resolveServiceKey(owner, 'global_ai');
  if (!text) return null;
  return Object.assign({}, text, { service: 'ima_image', source: 'global_ai_fallback', fallbackFrom: 'global_ai' });
}

function clearCache() { CACHE.clear(); }

module.exports = { resolveImageKey, resolveServiceKey, clearCache };
