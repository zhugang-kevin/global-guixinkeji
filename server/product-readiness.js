'use strict';
/* 商品 / 落地页 / 内容分发的真实完成度与缺口（供进度和复盘共用）。 */
function clean(v) { return String(v == null ? '' : v).trim(); }

function validImageRef(value) {
  const ref = clean(value);
  return /^https?:\/\/[^\s]+$/i.test(ref) || /^photo:[a-f0-9]{64}$/.test(ref);
}

function listingCheck(L, deps) {
  const r = L || {};
  const review = (deps && deps.review) || require('./review-core');
  let score = 0;
  const missing = [];
  if (clean(r.title) && clean(r.desc)) score += 20;
  else missing.push('商品标题或描述还没写全');
  if (Number(r.priceUsd) > 0) score += 15;
  else missing.push('商品售价还没填写');
  if (Array.isArray(r.shopifyImages) && r.shopifyImages.some(img => validImageRef(typeof img === 'string' ? img : img?.url))) score += 15;
  else missing.push('商品图片还没准备');
  if (clean(r.metaTitle || (r.seo && r.seo.title)) && clean(r.metaDescription || (r.seo && r.seo.description))) score += 20;
  else missing.push('搜索标题或搜索描述还没补齐');
  let reviewOk = false;
  try { reviewOk = !!review.check(r)?.ok; } catch (e) { reviewOk = false; }
  if (reviewOk) score += 30;
  else missing.push('商品文案还没通过发布前检查');
  return { score, missing };
}

function landingCheck(rec) {
  const r = rec || {};
  let score = 0;
  const missing = [];
  if (clean(r.brandName) && clean(r.title) && clean(r.subtitle)) score += 30;
  else missing.push('落地页品牌名、主标题或副标题不完整');
  if (clean(r.seoTitle) && clean(r.seoDescription)) score += 20;
  else missing.push('落地页搜索标题或搜索描述不完整');
  if (r.status === 'published' && !r.unpublishedChanges) score += 30;
  else missing.push(r.unpublishedChanges ? '落地页修改后还未确认发布' : '落地页还没有发布');
  if ((Array.isArray(r.faqs) && r.faqs.length > 0) || clean(r.imageUrl)) score += 20;
  else missing.push('落地页缺少主图或常见问题');
  return { score, missing };
}

function distributionCheck(rec) {
  const r = rec || {};
  const variants = Array.isArray(r.variants) ? r.variants : [];
  let score = 0;
  const missing = [];
  if (variants.some(v => clean(v && v.text))) score += 40;
  else missing.push('内容分发文案还没有生成');
  if (clean(r.sourceUrl)) score += 20;
  else missing.push('内容分发还没有原文链接');
  if (variants.some(v => clean(v && v.externalUrl) && v && v.published === true)) score += 20;
  else missing.push('内容还没有发布链接');
  if (clean(r.scheduledAt) || r.status === 'scheduled' || variants.some(v => v?.published && clean(v.externalUrl))) score += 20;
  else missing.push('内容分发还没有排期');
  return { score, missing };
}

module.exports = { listingCheck, landingCheck, distributionCheck };
