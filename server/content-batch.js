'use strict';
/* 批量内容 / SEO 草稿工作区
   - 从已归属当前账号的商品导入事实资料，生成英文文章、SEO 与落地页草稿；
   - 保存版本、保留旧回执并按当前内容判断回执是否仍然有效；
   - 只允许写入 Shopify 未发布文章草稿或隐藏页面，绝不自动公开发布。 */
const crypto = require('crypto');
const store = require('./store');
const listing = require('./listing-core');
const copyEngine = require('./copy-engine');
const rulepacks = require('./rulepack-core');
const languagePolicy = require('./language-policy');

const FILE = 'content_batches.json';
const MAX_ITEMS = 50;
const MAX_VERSIONS = 12;
const MAX_RECEIPTS = 40;
const MAX_FIELD = 20000;
const TARGETS = ['article', 'seo', 'landing'];
const SOURCE_KEYS = ['title', 'desc', 'material', 'craft', 'measurements', 'use', 'story', 'audience', 'alt_hint', 'brand', 'reference', 'related'];
const OUTPUT_KEYS = {
  article: ['title', 'excerpt', 'content', 'blog_handle', 'tags'],
  seo: ['meta_title', 'meta_description'],
  landing: ['brandName', 'title', 'subtitle', 'ctaLabel', 'seoTitle', 'seoDescription']
};
const TARGET_FIELDS = {
  article: [
    { out: ['article', 'title'], type: 'article', field: 'title' },
    { out: ['article', 'excerpt'], type: 'article', field: 'excerpt' },
    { out: ['article', 'content'], type: 'article', field: 'content' }
  ],
  seo: [
    { out: ['seo', 'meta_title'], type: 'product', field: 'meta_title' },
    { out: ['seo', 'meta_description'], type: 'product', field: 'meta_description' }
  ],
  landing: [
    { out: ['landing', 'title'], type: 'article', field: 'title' },
    { out: ['landing', 'subtitle'], type: 'article', field: 'excerpt' },
    { out: ['landing', 'seoTitle'], type: 'product', field: 'meta_title' },
    { out: ['landing', 'seoDescription'], type: 'product', field: 'meta_description' }
  ]
};
const LIMITS = {
  article: { title: [10, 85], excerpt: [40, 240], content: [300, 6000] },
  seo: { meta_title: [10, 70], meta_description: [80, 200] },
  landing: { brandName: [1, 80], title: [10, 140], subtitle: [20, 600], seoTitle: [10, 70], seoDescription: [40, 200] }
};
const FIELD_LABELS = {
  title: '文章标题', excerpt: '摘要', content: '正文', meta_title: '搜索标题', meta_description: '搜索描述',
  brandName: '品牌名', subtitle: '副标题', ctaLabel: '按钮文字', seoTitle: '页面搜索标题', seoDescription: '页面搜索描述'
};

function now() { return new Date().toISOString(); }
function clean(v) { return String(v == null ? '' : v); }
function trim(v, n) { return clean(v).trim().slice(0, n || MAX_FIELD); }
function clone(v) { return JSON.parse(JSON.stringify(v)); }
function sha256(s) { return crypto.createHash('sha256').update(String(s)).digest('hex'); }
function len(v) { return Array.from(clean(v)).length; }
function idOf(prefix) { return prefix + '-' + Date.now().toString(36) + '-' + crypto.randomBytes(3).toString('hex'); }
function hashText(v) { return sha256(JSON.stringify(v)); }

function cleanSource(input) {
  const out = {};
  for (const k of SOURCE_KEYS) out[k] = k === 'desc' || k === 'story' ? trim(input && input[k], 12000) : trim(input && input[k], 600);
  return out;
}
function cleanOutputs(input) {
  const src = input && typeof input === 'object' ? input : {};
  const out = {};
  for (const kind of TARGETS) {
    out[kind] = {};
    const values = src[kind] && typeof src[kind] === 'object' ? src[kind] : {};
    for (const k of OUTPUT_KEYS[kind]) out[kind][k] = trim(values[k], MAX_FIELD);
  }
  return out;
}
function cleanLocale(v, fallback) {
  const raw = trim(v, 20) || fallback || 'en';
  return languagePolicy.normalizeLocale(raw, fallback === null ? null : 'en');
}
function cleanShop(v) {
  const s = trim(v, 200).toLowerCase();
  if (!s) return '';
  return /^[a-z0-9][a-z0-9-]*\.myshopify\.com$/.test(s) ? s : null;
}
function emptyItem(listingRecord, locale) {
  const L = listingRecord || {};
  const facts = L.facts && typeof L.facts === 'object' ? L.facts : {};
  const images = Array.isArray(L.shopifyImages) ? L.shopifyImages : [];
  const alt = (images.find(x => x && x.alt) || {}).alt || '';
  const source = cleanSource({
    title: L.title || '', desc: L.desc || '', material: L.material || facts.material || '',
    craft: L.craft || facts.craft || '', measurements: L.size || facts.size || facts.measurements || '',
    use: L.use || facts.use || '', story: facts.story || '', audience: facts.audience || '',
    alt_hint: alt, brand: facts.brand || L.brand || '', reference: '', related: ''
  });
  const outputs = cleanOutputs({});
  outputs.landing.brandName = source.brand;
  outputs.landing.ctaLabel = 'Contact us';
  return {
    id: idOf('BCB'), listingId: String(L.id || ''), title: trim(L.title || source.title || '未命名商品', 300),
    locale: cleanLocale(locale || 'en', 'en') || 'en', shopDomain: '', source, outputs, note: '',
    revision: 1, versions: [], receipts: [], createdAt: now(), updatedAt: now()
  };
}
function snapshotOf(item) {
  return { source: cleanSource(item.source), outputs: cleanOutputs(item.outputs), locale: item.locale || 'en', shopDomain: item.shopDomain || '', note: trim(item.note, 500) };
}
function pushVersion(item, reason) {
  const snap = snapshotOf(item);
  const ver = (item.versions || []).length ? Math.max.apply(null, item.versions.map(v => Number(v.version) || 0)) + 1 : 1;
  item.versions = (item.versions || []).concat([{ version: ver, at: now(), reason: trim(reason, 120), hash: hashText(snap), snapshot: snap }]);
  if (item.versions.length > MAX_VERSIONS) item.versions = item.versions.slice(-MAX_VERSIONS);
  return item.versions[item.versions.length - 1];
}
function loadAll() {
  const a = store.load(FILE, {});
  return a && typeof a === 'object' && !Array.isArray(a) ? a : {};
}
function saveAll(all) { store.save(FILE, all); }
function ownerRecord(all, owner) {
  if (!all[owner] || typeof all[owner] !== 'object' || Array.isArray(all[owner])) all[owner] = {};
  const rec = all[owner];
  if (!Array.isArray(rec.items)) rec.items = [];
  return rec;
}
function publicVersion(v) {
  return { version: v.version, at: v.at, reason: v.reason, hash: String(v.hash || '').slice(0, 16) };
}
function itemHash(item, target) {
  const base = { target: target || '', locale: item.locale || 'en', source: cleanSource(item.source) };
  if (target === 'article') base.copy = { article: cleanOutputs(item.outputs).article, seo: cleanOutputs(item.outputs).seo };
  else if (target === 'seo') base.copy = cleanOutputs(item.outputs).seo;
  else if (target === 'landing') base.copy = cleanOutputs(item.outputs).landing;
  return sha256(JSON.stringify(base));
}
function receiptFresh(item, receipt) {
  return receipt && receipt.target && receipt.contentHash === itemHash(item, receipt.target) &&
    String(receipt.shopDomain || '') === String(item.shopDomain || '');
}
function publicReceipt(item, receipt) {
  const fresh = receiptFresh(item, receipt);
  return {
    id: receipt.id || '', receiptRowId: receipt.receiptRowId || '', target: receipt.target || '',
    shopDomain: receipt.shopDomain || '', at: receipt.at || '', contentHash: String(receipt.contentHash || '').slice(0, 16),
    handle: receipt.handle || '', adminUrl: receipt.adminUrl || '', hidden: receipt.hidden === true,
    isPublished: receipt.isPublished === true, draftType: receipt.draftType || '', warnings: Array.isArray(receipt.warnings) ? receipt.warnings : [],
    fresh, stale: !fresh
  };
}

function scanField(pack, source, text, issues) {
  if (!trim(text)) return;
  const hits = copyEngine.scanBanned(text, source);
  for (const h of hits) issues.push({ text: h, field: '' });
  if (pack) {
    const r = rulepacks.scanText(pack, text);
    if (r && r.block) for (const h of (r.hits || [])) issues.push({ text: '规则禁词：' + clean(h), field: '' });
  }
}
function checkChannel(item, pack, kind, required) {
  const fields = OUTPUT_KEYS[kind];
  const out = (item.outputs && item.outputs[kind]) || {};
  const missing = [], warnings = [];
  let passed = 0;
  for (const f of required) {
    const value = clean(out[f]).trim();
    const range = (LIMITS[kind] || {})[f] || [1, MAX_FIELD];
    const n = len(value);
    if (!value) { missing.push(FIELD_LABELS[f] || f); warnings.push((FIELD_LABELS[f] || f) + ' 为空'); continue; }
    if (n < range[0] || n > range[1]) warnings.push((FIELD_LABELS[f] || f) + ' 偏' + (n < range[0] ? '短' : '长') + '：' + n + ' 字（参考 ' + range[0] + '-' + range[1] + '）');
    else passed++;
  }
  for (const f of fields) {
    if (required.includes(f)) continue;
    const value = clean(out[f]).trim();
    if (value) {
      const range = (LIMITS[kind] || {})[f];
      if (range && (len(value) < range[0] || len(value) > range[1])) warnings.push((FIELD_LABELS[f] || f) + ' 偏' + (len(value) < range[0] ? '短' : '长') + '：' + len(value) + ' 字');
    }
  }
  return { score: Math.round(passed * 100 / Math.max(1, required.length)), missing, warnings };
}
function analyzeItem(item, pack) {
  const out = cleanOutputs(item.outputs);
  const issues = [];
  const seen = new Set();
  for (const kind of TARGETS) {
    for (const f of OUTPUT_KEYS[kind]) {
      const text = clean(out[kind][f]);
      if (!text) continue;
      const local = [];
      scanField(pack, item.source, text, local);
      for (const x of local) {
        const key = x.text;
        if (!seen.has(key)) { seen.add(key); issues.push({ text: key, area: kind, field: f }); }
      }
    }
  }
  const article = checkChannel(item, pack, 'article', ['title', 'excerpt', 'content']);
  const seo = checkChannel(item, pack, 'seo', ['meta_title', 'meta_description']);
  const landing = checkChannel(item, pack, 'landing', ['brandName', 'title', 'subtitle', 'seoTitle', 'seoDescription']);
  const previewTitle = clean(out.seo.meta_title || out.article.title || out.landing.seoTitle);
  const previewDescription = clean(out.seo.meta_description || out.article.excerpt || out.landing.seoDescription);
  return {
    completeness: { article, seo, landing },
    overall: Math.round((article.score + seo.score + landing.score) / 3),
    missing: { article: article.missing, seo: seo.missing, landing: landing.missing },
    warnings: [].concat(article.warnings, seo.warnings, landing.warnings),
    bannedHits: issues.map(x => x.text),
    blocked: issues.length > 0,
    preview: {
      title: previewTitle, description: previewDescription,
      titleLength: len(previewTitle), descriptionLength: len(previewDescription),
      host: item.shopDomain || ''
    },
    targets: TARGETS.reduce((acc, t) => {
      const canPush = t === 'article' ? !!(clean(out.article.title) && clean(out.article.content))
        : (t === 'landing' ? !!(clean(out.landing.brandName) && clean(out.landing.title)) : !!clean(out.seo.meta_title));
      acc[t] = { canPush, score: t === 'article' ? article.score : (t === 'seo' ? seo.score : landing.score) };
      return acc;
    }, {})
  };
}
function publicItem(item, pack) {
  const analysis = analyzeItem(item, pack);
  return {
    id: item.id, listingId: item.listingId || '', title: item.title || '', locale: item.locale || 'en', shopDomain: item.shopDomain || '',
    source: cleanSource(item.source), outputs: cleanOutputs(item.outputs), note: item.note || '',
    revision: item.revision || 1, updatedAt: item.updatedAt || '', createdAt: item.createdAt || '',
    versions: (item.versions || []).map(publicVersion),
    receipts: (item.receipts || []).map(r => publicReceipt(item, r)),
    analysis,
    landingPageId: item.landingPageId || ''
  };
}
function list(owner, pack) {
  if (!owner) return { ok: false, code: 'OWNER_REQUIRED', msg: '缺少当前账号' };
  const rec = ownerRecord(loadAll(), owner);
  return { ok: true, workspace: { items: rec.items.map(it => publicItem(it, pack || rulepacks.defaultPack())), updatedAt: rec.updatedAt || '' } };
}

function importListings(owner, payload, pack) {
  if (!owner) return { ok: false, code: 'OWNER_REQUIRED', msg: '缺少当前账号' };
  const b = payload || {};
  const ids = Array.isArray(b.listingIds) ? Array.from(new Set(b.listingIds.map(x => trim(x, 120)).filter(Boolean))) : [];
  if (!ids.length) return { ok: false, code: 'INVALID', status: 400, msg: '请先选择至少一个商品' };
  const locale = cleanLocale(b.locale || 'en', 'en');
  if (!locale) return { ok: false, code: 'LANGUAGE_UNSUPPORTED', status: 400, msg: '仅支持联合国六种官方语言：阿拉伯语、中文、英语、法语、俄语、西班牙语' };
  const all = loadAll();
  const rec = ownerRecord(all, owner);
  if (rec.items.length >= MAX_ITEMS) return { ok: false, code: 'LIMIT_EXCEEDED', status: 400, msg: '批量工作区最多保留 ' + MAX_ITEMS + ' 个商品，请先删除部分商品' };
  const existing = new Set(rec.items.map(x => String(x.listingId || '')));
  let added = 0, skipped = 0;
  for (const lid of ids) {
    if (rec.items.length >= MAX_ITEMS) break;
    if (existing.has(lid)) { skipped++; continue; }
    const L = listing.get(lid, owner);
    if (!L) { skipped++; continue; }
    const item = emptyItem(L, locale);
    item.shopDomain = cleanShop(b.shopDomain) || '';
    item.source.related = '';
    pushVersion(item, 'import');
    rec.items.push(item);
    existing.add(lid);
    added++;
  }
  if (!added) return { ok: false, code: 'NOT_FOUND', status: 404, msg: '所选商品不存在、不属于当前账号或已在批量工作区内', skipped, workspace: { items: rec.items.map(it => publicItem(it, pack || rulepacks.defaultPack())), updatedAt: rec.updatedAt || '' } };
  rec.updatedAt = now();
  saveAll(all);
  return { ok: true, added, skipped, workspace: { items: rec.items.map(it => publicItem(it, pack || rulepacks.defaultPack())), updatedAt: rec.updatedAt } };
}

function save(owner, payload, pack) {
  if (!owner) return { ok: false, code: 'OWNER_REQUIRED', msg: '缺少当前账号' };
  const b = payload || {};
  const rows = Array.isArray(b.items) ? b.items : [];
  if (!rows.length) return { ok: false, code: 'INVALID', status: 400, msg: '没有需要保存的草稿' };
  if (rows.length > MAX_ITEMS) return { ok: false, code: 'LIMIT_EXCEEDED', status: 400, msg: '一次最多保存 ' + MAX_ITEMS + ' 条草稿' };
  const all = loadAll();
  const rec = ownerRecord(all, owner);
  const byId = new Map(rec.items.map(x => [x.id, x]));
  for (const row of rows) {
    if (!row || !byId.has(String(row.id || ''))) return { ok: false, code: 'NOT_FOUND', status: 404, msg: '草稿不存在或不属于当前账号' };
  }
  let changed = 0;
  for (const row of rows) {
    const item = byId.get(String(row.id));
    const before = JSON.stringify(snapshotOf(item));
    const nextSource = row.source !== undefined ? cleanSource(row.source) : item.source;
    const nextOutputs = row.outputs !== undefined ? cleanOutputs(row.outputs) : item.outputs;
    let locale = item.locale || 'en';
    if (row.locale !== undefined) {
      const loc = cleanLocale(row.locale, null);
      if (!loc) return { ok: false, code: 'LANGUAGE_UNSUPPORTED', status: 400, msg: '仅支持联合国六种官方语言：阿拉伯语、中文、英语、法语、俄语、西班牙语' };
      locale = loc;
    }
    let shopDomain = item.shopDomain || '';
    if (row.shopDomain !== undefined) {
      const sh = cleanShop(row.shopDomain);
      if (sh === null) return { ok: false, code: 'INVALID_SHOP_DOMAIN', status: 400, msg: '店铺域名必须是 xxx.myshopify.com' };
      shopDomain = sh;
    }
    const next = { source: nextSource, outputs: nextOutputs, locale, shopDomain, note: row.note !== undefined ? trim(row.note, 500) : (item.note || '') };
    if (JSON.stringify(next) !== before) {
      item.source = next.source; item.outputs = next.outputs; item.locale = next.locale; item.shopDomain = next.shopDomain; item.note = next.note;
      item.revision = (Number(item.revision) || 1) + 1;
      item.updatedAt = now();
      pushVersion(item, 'manual-save');
      changed++;
    }
  }
  rec.updatedAt = now();
  saveAll(all);
  return { ok: true, changed, workspace: { items: rec.items.map(it => publicItem(it, pack || rulepacks.defaultPack())), updatedAt: rec.updatedAt } };
}

function expandTargets(targets) {
  const list = Array.isArray(targets) && targets.length ? targets.filter(t => TARGETS.includes(t)) : TARGETS.slice();
  return Array.from(new Set(list));
}
async function generate(owner, payload, deps, pack) {
  if (!owner) return { ok: false, code: 'OWNER_REQUIRED', msg: '缺少当前账号' };
  const b = payload || {};
  const ids = Array.isArray(b.itemIds) ? Array.from(new Set(b.itemIds.map(x => trim(x, 120)).filter(Boolean))) : [];
  if (!ids.length) return { ok: false, code: 'INVALID', status: 400, msg: '请先选择至少一个草稿' };
  const targets = expandTargets(b.targets);
  if (!targets.length) return { ok: false, code: 'INVALID', status: 400, msg: '请选择生成内容类型' };
  const overwrite = b.overwrite === true;
  const polish = b.polish === true;
  const runner = deps && typeof deps.generate === 'function' ? deps.generate : null;
  if (!runner) return { ok: false, code: 'MODEL_UNAVAILABLE', status: 500, msg: '内容生成服务不可用' };
  const all = loadAll();
  const rec = ownerRecord(all, owner);
  const wanted = new Set(ids);
  const items = rec.items.filter(x => wanted.has(x.id));
  if (!items.length) return { ok: false, code: 'NOT_FOUND', status: 404, msg: '未找到可生成的草稿' };
  const results = [];
  let changedItems = 0;
  let fatalCode = '', fatalMsg = '';
  for (const item of items) {
    let itemChanged = false;
    const existingOut = cleanOutputs(item.outputs);
    for (const target of targets) {
      for (const spec of TARGET_FIELDS[target]) {
        const [area, key] = spec.out;
        const before = clean(existingOut[area][key]).trim();
        if (!overwrite && before && !polish) { results.push({ itemId: item.id, target, field: key, ok: true, skipped: true }); continue; }
        const mode = polish && before ? 'polish' : 'write';
        let r;
        try {
          r = await runner({
            owner, type: spec.type, field: spec.field, mode, locale: item.locale || 'en',
            source: Object.assign({}, item.source, { existing: mode === 'polish' ? before : '' }),
            pack: pack || rulepacks.defaultPack(), tone: b.tone || 'warm, factual, artisan-focused'
          });
        } catch (e) {
          r = { ok: false, code: (e && e.code) || 'MODEL_FAILED', msg: (e && e.message) || '模型调用失败' };
        }
        if (r && r.ok && clean(r.text).trim()) {
          existingOut[area][key] = trim(r.text, MAX_FIELD);
          results.push({ itemId: item.id, target, field: key, ok: true, aiVerified: r.aiVerified === true, provider: r.provider || 'ai', model: r.model || '', warnings: r.warnings || [], costCny: r.costCny == null ? null : r.costCny, usage: r.usage || null });
          itemChanged = true;
        } else {
          const code = (r && r.code) || 'MODEL_FAILED';
          const msg = (r && r.msg) || '模型没有返回可用内容';
          results.push({ itemId: item.id, target, field: key, ok: false, code, msg });
          if (['KEY_REQUIRED', 'MODEL_FAILED', 'LANGUAGE_UNSUPPORTED', 'FORBIDDEN', 'MODEL_UNAVAILABLE'].includes(code)) { fatalCode = code; fatalMsg = msg; break; }
        }
      }
      if (fatalCode) break;
    }
    if (fatalCode) break;
    if (itemChanged) {
      item.outputs = existingOut;
      item.revision = (Number(item.revision) || 1) + 1;
      item.updatedAt = now();
      pushVersion(item, 'generate:' + targets.join(','));
      changedItems++;
    }
  }
  if (!changedItems && fatalCode) {
    return { ok: false, code: fatalCode, status: fatalCode === 'KEY_REQUIRED' ? 409 : 400, msg: fatalMsg, results };
  }
  rec.updatedAt = now();
  saveAll(all);
  return { ok: true, changed: changedItems, results, workspace: { items: rec.items.map(it => publicItem(it, pack || rulepacks.defaultPack())), updatedAt: rec.updatedAt } };
}

async function push(owner, payload, deps, pack) {
  if (!owner) return { ok: false, code: 'OWNER_REQUIRED', msg: '缺少当前账号' };
  const b = payload || {};
  if (b.confirmed !== true) return { ok: false, code: 'CONFIRM_REQUIRED', status: 409, msg: '请先确认只写入未发布草稿或隐藏页面，不会公开发布' };
  const itemId = trim(b.itemId, 120);
  const target = trim(b.target, 20);
  if (!['article', 'landing'].includes(target)) return { ok: false, code: 'TARGET_UNSUPPORTED', status: 400, msg: '只能写入文章草稿或隐藏落地页' };
  const shopDomain = cleanShop(b.shopDomain);
  if (shopDomain === null || !shopDomain) return { ok: false, code: 'INVALID_SHOP_DOMAIN', status: 400, msg: '请填写店铺域名，例如 xxx.myshopify.com' };
  if (!deps) return { ok: false, code: 'PUSH_UNAVAILABLE', status: 500, msg: 'Shopify 草稿写入服务不可用' };
  if (target === 'article' && typeof deps.pushDraft !== 'function') return { ok: false, code: 'PUSH_UNAVAILABLE', status: 500, msg: 'Shopify 草稿写入服务不可用' };
  const all = loadAll();
  const rec = ownerRecord(all, owner);
  const item = rec.items.find(x => x.id === itemId);
  if (!item) return { ok: false, code: 'NOT_FOUND', status: 404, msg: '草稿不存在或不属于当前账号' };
  item.shopDomain = shopDomain;
  const analysis = analyzeItem(item, pack || rulepacks.defaultPack());
  if (analysis.blocked) return { ok: false, code: 'REDLINE_BLOCKED', status: 422, msg: '草稿命中禁用词或防编造检查，请先修改后再写入', hits: analysis.bannedHits };
  const out = cleanOutputs(item.outputs);
  const hash = itemHash(item, target);
  const prior = (item.receipts || []).slice().reverse().find(r => r.target === target && r.shopDomain === shopDomain && r.contentHash === hash && r.ok !== false);
  if (prior) return { ok: true, reused: true, receipt: publicReceipt(item, prior), workspace: { items: rec.items.map(it => publicItem(it, pack || rulepacks.defaultPack())), updatedAt: rec.updatedAt || '' } };
  let receipt;
  if (target === 'article') {
    if (!clean(out.article.title) || !clean(out.article.content)) return { ok: false, code: 'TITLE_REQUIRED', status: 400, msg: '请先准备文章标题和正文' };
    const res = await deps.pushDraft({
      owner, shopDomain, type: 'article', embedded: false,
      fields: {
        title: out.article.title, content: out.article.content, excerpt: out.article.excerpt,
        question: item.source.question || '', answer: '', reference: item.source.reference || '', related: item.source.related || '',
        meta_title: out.seo.meta_title, meta_description: out.seo.meta_description,
        locale: item.locale || 'en', blog_handle: out.article.blog_handle, tags: out.article.tags
      }
    });
    if (!res || res.ok !== true) return { ok: false, code: (res && res.code) || 'PUSH_FAILED', status: 409, msg: (res && res.msg) || 'Shopify 未确认文章草稿，请在后台检查后再试' };
    if (res.isPublished === true) return { ok: false, code: 'PUBLISHED_UNEXPECTED', status: 409, msg: '远端状态显示已公开，请先到 Shopify 核对，不能当作草稿回执' };
    receipt = { receiptRowId: idOf('RCP'), target, shopDomain, at: now(), contentHash: hash, ok: true, id: String(res.id || ''), handle: res.handle || '', adminUrl: res.adminUrl || '', hidden: res.hidden !== false, isPublished: false, draftType: 'article_draft', warnings: Array.isArray(res.warnings) ? res.warnings.slice(0, 10) : [] };
  } else {
    if (!clean(out.landing.brandName) || !clean(out.landing.title)) return { ok: false, code: 'TITLE_REQUIRED', status: 400, msg: '请先准备落地页品牌名和页面标题' };
    if (!deps.saveLanding || !deps.publishLandingShopify) return { ok: false, code: 'PUSH_UNAVAILABLE', status: 500, msg: 'Shopify 页面写入服务不可用' };
    const templateSlug = trim(b.templateSlug || out.landing.templateSlug, 80) || (typeof deps.defaultTemplateSlug === 'function' ? deps.defaultTemplateSlug() : '');
    if (!templateSlug) return { ok: false, code: 'LANDING_TEMPLATE_REQUIRED', status: 400, msg: '缺少可用的落地页模板' };
    const landingInput = {
      id: item.landingPageId || undefined, templateSlug, lang: item.locale || 'en',
      brandName: out.landing.brandName, title: out.landing.title, subtitle: out.landing.subtitle,
      ctaLabel: out.landing.ctaLabel || 'Contact us', ctaUrl: '', imageUrl: '',
      seoTitle: out.landing.seoTitle || out.seo.meta_title || out.landing.title,
      seoDescription: out.landing.seoDescription || out.seo.meta_description || out.landing.subtitle,
      faqs: [], shopDomain
    };
    const saved = await deps.saveLanding(owner, landingInput);
    if (!saved || saved.ok !== true) return { ok: false, code: (saved && saved.code) || 'LANDING_SAVE_FAILED', status: 409, msg: (saved && saved.msg) || '落地页草稿保存失败' };
    item.landingPageId = saved.page.id;
    rec.updatedAt = now();
    saveAll(all);
    const pub = await deps.publishLandingShopify(owner, saved.page.id, { shopDomain, publish: false });
    if (!pub || pub.ok !== true) return { ok: false, code: (pub && pub.code) || 'PUSH_FAILED', status: 409, msg: (pub && pub.msg) || 'Shopify 未确认隐藏页面，请在后台检查后再试' };
    if (!pub.shopify || pub.shopify.isPublished !== false) return { ok: false, code: 'PUBLISHED_UNEXPECTED', status: 409, msg: '远端页面没有确认为隐藏状态，请到 Shopify 核对' };
    receipt = { receiptRowId: idOf('RCP'), target, shopDomain, at: now(), contentHash: hash, ok: true, id: String(pub.shopify.id || ''), handle: pub.shopify.handle || saved.page.publicSlug || '', adminUrl: pub.shopify.adminUrl || '', hidden: true, isPublished: false, draftType: 'hidden_page', landingPageId: saved.page.id, warnings: [] };
  }
  item.receipts = (item.receipts || []).concat([receipt]).slice(-MAX_RECEIPTS);
  item.updatedAt = now();
  rec.updatedAt = now();
  saveAll(all);
  return { ok: true, reused: false, receipt: publicReceipt(item, receipt), workspace: { items: rec.items.map(it => publicItem(it, pack || rulepacks.defaultPack())), updatedAt: rec.updatedAt } };
}

module.exports = {
  FILE, TARGETS, MAX_ITEMS, list, importListings, save, generate, push,
  analyzeItem, itemHash, receiptFresh, emptyItem, cleanSource, cleanOutputs, cleanLocale, cleanShop
};
