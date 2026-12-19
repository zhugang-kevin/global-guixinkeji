'use strict';
/* 内容工场草稿持久化（按 owner 隔离，存在服务器数据目录，刷新/换设备不丢）。
   草稿只存编辑中的内容（source/output/notes/campaign/shop/status/origin）。
   不存任何凭据；不写 Shopify。 */
const store = require('./store');
const languagePolicy = require('./language-policy');

const FILE = 'copy_drafts.json';
const TYPES = ['product', 'collection', 'article'];
const MAX_BYTES = 200 * 1024;

function cleanMap(obj) {
  const out = {};
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return out;
  for (const k of Object.keys(obj)) {
    if (typeof obj[k] === 'string') out[k] = obj[k].slice(0, 20000);
    else if (typeof obj[k] === 'number' && Number.isFinite(obj[k])) out[k] = obj[k];
  }
  return out;
}

function cleanDraft(draft) {
  return {
    source: cleanMap(draft.source),
    output: cleanMap(draft.output),
    notes: cleanMap(draft.notes),
    campaign: cleanMap(draft.campaign),
    shop: String(draft.shop || '').trim().slice(0, 200),
    locale: languagePolicy.normalizeLocale(draft.locale, 'en') || 'en',
    revision: Number.isFinite(Number(draft.revision)) ? Number(draft.revision) : 0,
    status: String(draft.status || '').slice(0, 300),
    origin: String(draft.origin || '').slice(0, 500),
    updatedAt: new Date().toISOString(),
  };
}

function loadAll() {
  const a = store.load(FILE, {});
  return (a && typeof a === 'object' && !Array.isArray(a)) ? a : {};
}

function list(owner) {
  const all = loadAll();
  const mine = (owner && all[owner]) || {};
  const out = {};
  for (const t of TYPES) if (mine[t]) out[t] = mine[t];
  return out;
}

function save(owner, type, draft) {
  if (!owner) return { ok: false, code: 'OWNER_REQUIRED' };
  if (!TYPES.includes(type)) return { ok: false, code: 'TYPE_UNSUPPORTED', msg: '草稿类型只支持 product / collection / article' };
  if (!draft || typeof draft !== 'object') return { ok: false, code: 'DRAFT_REQUIRED' };
  if (draft.locale && !languagePolicy.normalizeLocale(draft.locale, null)) return { ok: false, code: 'LANGUAGE_UNSUPPORTED', msg: '仅支持联合国六种官方语言：阿拉伯语、中文、英语、法语、俄语、西班牙语' };
  const clean = cleanDraft(draft);
  if (Buffer.byteLength(JSON.stringify(clean)) > MAX_BYTES) return { ok: false, code: 'TOO_LARGE', msg: '草稿超过 200KB 上限' };
  const all = loadAll();
  if (!all[owner] || typeof all[owner] !== 'object') all[owner] = {};
  all[owner][type] = clean;
  store.save(FILE, all);
  return { ok: true, type, draft: clean };
}

function remove(owner, type) {
  const all = loadAll();
  if (!owner || !all[owner] || !all[owner][type]) return { ok: true };
  delete all[owner][type];
  if (!Object.keys(all[owner]).length) delete all[owner];
  store.save(FILE, all);
  return { ok: true };
}

module.exports = { list, save, remove, TYPES, MAX_BYTES };
