'use strict';
/* Shopify 内容优化：AI/规则增强 -> 红线与 SEO 门禁 -> 写回 Listing -> 双签复核。
   优化改变内容会让旧双签的 contentHash 失效，这是硬约束：不能绕过审核发布。 */
const aiCore = require('./ai-core');
const seo = require('./seo-auditor');
const listingCore = require('./listing-core');
const signoff = require('./signoff-core');
const rulepacks = require('./rulepack-core');
const review = require('./review-core');
const store = require('./store');

const DEFAULT_SEO_THRESHOLD = 70;
const CACHE_FILE = 'shopify_optimize.json';
const CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const CACHE_MAX = 500;

function cacheLoad() {
  const now = Date.now();
  return store.load(CACHE_FILE, []).filter(x => {
    const at = Date.parse(x && x.at);
    return Number.isFinite(at) && now - at < CACHE_TTL_MS;
  });
}
function cacheSave(rows) { store.save(CACHE_FILE, Array.isArray(rows) ? rows.slice(-CACHE_MAX) : []); }
function cacheKey(owner, listingId, contentHash) { return owner + '|' + listingId + '|' + contentHash; }
function remember(owner, listingId, listing, seoInfo, ai, runId) {
  const hash = review.contentHash(listing);
  const rows = cacheLoad().filter(x => !(x.owner === owner && x.listingId === listingId));
  rows.push({
    key: cacheKey(owner, listingId, hash), owner, listingId, contentHash: hash,
    at: new Date().toISOString(), seo: seoInfo, ai, runId: runId || null
  });
  cacheSave(rows);
}

function depsOf(overrides) {
  return Object.assign({
    ai: aiCore,
    seo,
    listing: listingCore,
    signoff,
    rulepacks,
    resolveAiKey: require('./ai-key').resolveAiKey
  }, overrides || {});
}

function thresholdOf(v) {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? Math.min(100, n) : DEFAULT_SEO_THRESHOLD;
}

function aiSummary(r) {
  return {
    provider: r.provider || 'rules',
    aiVerified: !!r.aiVerified,
    model: r.model || null,
    usage: r.usage || null,
    costCny: r.costCny === undefined ? null : r.costCny,
    rejected: r.aiRejected || null,
    error: r.aiError || null
  };
}

/* 商品 Listing 不是落地页：canonical/JSON-LD/FAQ/hreflang 由 Shopify 模板负责，
   商品侧真正能控制的是标题与描述。门禁只卡这两项，完整页面分仅作参考。 */
const LISTING_REQUIRED_CHECKS = ['seo.title', 'seo.desc'];

function seoSummary(report, threshold) {
  const all = Array.isArray(report && report.items) ? report.items : [];
  const items = LISTING_REQUIRED_CHECKS
    .map(id => all.find(x => x && x.id === id))
    .filter(Boolean);
  const passed = items.filter(x => x.pass).length;
  const failed = items.length - passed;
  return {
    score: items.length ? Math.round(passed / items.length * 100) : 0,
    passed, failed, threshold, items,
    fullScore: Number(report && report.score) || 0,
    note: '商品文案门禁只看标题长度与描述长度；canonical/JSON-LD/FAQ 等由店铺模板负责，不计入商品门禁。'
  };
}

function sameContent(a, b) {
  return String(a.title || '') === String(b.title || '') &&
    String(a.desc || '') === String(b.desc || '') &&
    JSON.stringify(Array.isArray(a.tags) ? a.tags : []) === JSON.stringify(Array.isArray(b.tags) ? b.tags : []);
}

async function optimizeListing(input, deps) {
  const o = input || {}, d = depsOf(deps);
  const owner = String(o.owner || '').trim();
  const id = String(o.listingId || '').trim();
  if (!owner || !id) return { ok: false, code: 'INVALID', msg: '缺少 owner 或 listingId' };
  const before = d.listing.get(id, owner);
  if (!before) return { ok: false, code: 'NOT_FOUND', msg: 'Listing 不存在' };
  if (before.platform !== 'Shopify') return { ok: false, code: 'NOT_SHOPIFY', msg: '只有 Shopify 商品能走上传优化' };
  const threshold = thresholdOf(o.seoThreshold);
  const beforeHash = review.contentHash(before);
  const cached = cacheLoad().find(x => x.key === cacheKey(owner, id, beforeHash));
  if (cached) {
    return {
      ok: true, optimized: false, reused: true, listing: before,
      approval: d.signoff.statusFor(owner, before, id),
      seo: cached.seo, ai: cached.ai, runId: cached.runId || null
    };
  }

  let keyCfg = null;
  try { keyCfg = await d.resolveAiKey(owner); } catch (e) { keyCfg = null; }
  const r = await d.ai.enhance({
    listing: before, locale: o.locale, tone: o.tone, keyCfg,
    pack: d.rulepacks.packForOwner(owner).pack,
    allowRulesFallback: true
  });
  const ai = aiSummary(r || {});
  if (!r || !r.ok) {
    return Object.assign({ ok: false, code: (r && r.code) || 'AI_ENHANCE_FAILED', msg: (r && r.msg) || '内容优化失败', ai, listing: before }, r || {});
  }

  const candidate = r.listing || {};
  const report = d.seo.audit(d.ai.buildPage(candidate));
  const seoInfo = seoSummary(report, threshold);
  const changed = !sameContent(before, candidate);
  const run = typeof d.ai.recordRun === 'function' ? d.ai.recordRun({
    owner, actor: o.actor || owner, listingId: id,
    provider: ai.provider, aiVerified: ai.aiVerified, model: ai.model,
    usage: ai.usage, costCny: ai.costCny,
    seoScore: seoInfo.score, changed, rejected: ai.rejected
  }) : null;
  const base = { ai, seo: seoInfo, candidate, listing: before, changed, reused: false, runId: run && run.id || null };

  if (seoInfo.score < threshold) {
    return Object.assign(base, {
      ok: false, code: 'SEO_BELOW_THRESHOLD',
      msg: '商品文案门禁 ' + seoInfo.score + ' 分（门槛 ' + threshold + '）：标题或描述不达标，商品未写入'
    });
  }
  if (!changed && before.seoScore === seoInfo.fullScore) {
    remember(owner, id, before, seoInfo, ai, run && run.id);
    return Object.assign(base, { ok: true, optimized: false, approval: d.signoff.statusFor(owner, before, id) });
  }

  const patch = { seoScore: seoInfo.fullScore };
  if (changed) {
    patch.title = candidate.title;
    patch.desc = candidate.desc;
    patch.tags = Array.isArray(candidate.tags) ? candidate.tags : [];
  }
  const upd = d.listing.update(id, patch, owner);
  if (!upd.ok) return Object.assign(base, { ok: false, code: upd.code || 'UPDATE_FAILED', msg: upd.msg || '写回商品失败' });
  const latest = upd.listing;
  remember(owner, id, latest, seoInfo, ai, run && run.id);
  return Object.assign(base, { ok: true, optimized: changed, listing: latest, approval: d.signoff.statusFor(owner, latest, id) });
}

/* 队列门禁：可选优化 -> 双签 -> SEO。任何一步不通过都不入队。 */
async function prepareQueue(input, deps) {
  const o = input || {}, d = depsOf(deps);
  const owner = String(o.owner || '').trim();
  const id = String(o.listingId || '').trim();
  if (!owner || !id) return { ok: false, code: 'INVALID', msg: '缺少 owner 或 listingId' };
  let L = d.listing.get(id, owner);
  if (!L) return { ok: false, code: 'NOT_FOUND', msg: 'Listing 不存在' };
  if (L.platform !== 'Shopify') return { ok: false, code: 'NOT_SHOPIFY', msg: '只有 Shopify 商品能走上传优化' };
  const threshold = thresholdOf(o.seoThreshold);
  let optimized = false, reused = false, ai = null, optSeo = null, runId = null;

  if (o.optimize === true) {
    const r = await optimizeListing({ owner, listingId: id, locale: o.locale, tone: o.tone, actor: o.actor, seoThreshold: threshold }, d);
    if (!r.ok) return Object.assign({ optimized: false, reused: false }, r);
    optimized = !!r.optimized;
    reused = !!r.reused;
    ai = r.ai;
    optSeo = r.seo;
    runId = r.runId || null;
    L = d.listing.get(id, owner) || r.listing;
  }

  const approval = d.signoff.statusFor(owner, L, id);
  if (approval.deliveryLocked) {
    return {
      ok: false, code: 'APPROVAL_REQUIRED', optimized, reused, runId,
      msg: optimized
        ? '内容已优化并写入商品，商品文案门禁 ' + ((optSeo && optSeo.score) || '-') + ' 分；请重新完成双签后再上传'
        : (approval.reasonText || '商品尚未完成双签'),
      seo: optSeo || undefined, ai, approval, listing: L
    };
  }

  const report = d.seo.audit(d.ai.buildPage(L));
  const seoInfo = seoSummary(report, threshold);
  if (seoInfo.score < threshold) {
    return {
      ok: false, code: 'SEO_BELOW_THRESHOLD', optimized, reused, runId, ai, seo: seoInfo, listing: L,
      msg: '商品文案门禁 ' + seoInfo.score + ' 分（门槛 ' + threshold + '）：标题或描述不达标，请先优化文案再上传'
    };
  }
  return { ok: true, listing: L, approval, seo: seoInfo, optimized, reused, ai, runId };
}

module.exports = { DEFAULT_SEO_THRESHOLD, thresholdOf, optimizeListing, prepareQueue };
