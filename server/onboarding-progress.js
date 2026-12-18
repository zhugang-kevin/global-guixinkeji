'use strict';
/* 入驻引导进度：按真实业务记录计算完成质量与颜色，不用点按钮冒充完成。 */
const storeCore = require('./store-core');
const listing = require('./listing-core');
const merchantLanding = require('./merchant-landing');
const contentDistribution = require('./content-distribution');
const growth = require('./growth-service');
const retrospective = require('./retrospective');
const readiness = require('./product-readiness');

function clamp(n) { return Math.max(0, Math.min(100, Math.round(Number(n) || 0))); }
function qualityBand(percent) {
  const p = clamp(percent);
  if (p >= 100) return { percent: p, color: 'green', tone: 'ok', label: '优秀 · 已完成' };
  if (p >= 80) return { percent: p, color: 'teal', tone: 'info', label: '良好 · 可继续优化' };
  if (p >= 50) return { percent: p, color: 'amber', tone: 'warn', label: '已开始 · 待完善' };
  return { percent: p, color: 'red', tone: 'danger', label: '待启动 · 需重点完善' };
}

function uniqueMissing(list) { return Array.from(new Set((list || []).filter(Boolean))).slice(0, 5); }
function avgScore(checks) { if (!checks.length) return 0; return clamp(checks.reduce((a, x) => a + x.score, 0) / checks.length); }

function get(owner) {
  if (!owner) return { ok: false, code: 'OWNER_REQUIRED', msg: '缺少商家账号' };
  const steps = [];

  // 1. 店铺
  const stores = storeCore.list(owner);
  const shopifyConnected = stores.some(s => s.platform === 'Shopify' && String(s.shopifyDomain || '').trim());
  const storePct = stores.length ? (shopifyConnected ? 100 : 50) : 0;
  const storeMissing = [];
  if (!stores.length) storeMissing.push('还没有店铺记录');
  else if (!shopifyConnected) storeMissing.push('还没有连接 Shopify 店铺（当前只是本地店铺记录）');
  steps.push(Object.assign({
    key: 'store', title: '开通店铺', description: '先有一家自己的店铺，商品和订单才有归属；连接 Shopify 后通道才算打通。',
    done: storePct >= 80, missing: storeMissing,
    nextAction: { label: stores.length ? '去完善店铺连接' : '去开通店铺', view: 'stores' }
  }, qualityBand(storePct)));

  // 2. 商品
  const listings = listing.list(owner);
  const checks = listings.map(L => readiness.listingCheck(L));
  let listingPct = avgScore(checks);
  const listingMissing = [];
  if (!listings.length) listingMissing.push('还没有商品记录');
  else {
    const bad = checks.filter(c => c.score < 100);
    if (bad.length) listingMissing.push(bad.length + ' 个商品资料还不完整：' + uniqueMissing(bad[0].missing).join('；'));
  }
  steps.push(Object.assign({
    key: 'listings', title: '上传商品', description: '把商品标题、描述、售价、图片、搜索信息和发布前检查补齐。',
    done: listingPct >= 80, missing: uniqueMissing(listingMissing),
    nextAction: { label: listings.length ? '去完善商品' : '去添加商品', view: 'listings' }
  }, qualityBand(listingPct)));

  // 3. 内容与落地页
  const pages = merchantLanding.list(owner);
  const dists = contentDistribution.list(owner);
  const landingChecks = pages.map(p => readiness.landingCheck(p));
  const distChecks = dists.map(d => readiness.distributionCheck(d));
  const landingPct = avgScore(landingChecks);
  const distPct = avgScore(distChecks);
  const contentPct = clamp((landingPct + distPct) / 2);
  const contentMissing = [];
  if (!pages.length) contentMissing.push('还没有落地页');
  else if (landingPct < 100) contentMissing.push('落地页还没补齐：' + uniqueMissing(landingChecks.find(c => c.score < 100).missing).join('；'));
  if (!dists.length) contentMissing.push('还没有内容分发记录');
  else if (distPct < 100) contentMissing.push('内容分发还没补齐：' + uniqueMissing(distChecks.find(c => c.score < 100).missing).join('；'));
  steps.push(Object.assign({
    key: 'content', title: '内容与落地页', description: '把商品内容、搜索信息和落地页真正发布出去，而不是只存草稿。',
    done: contentPct >= 80, missing: uniqueMissing(contentMissing),
    nextAction: { label: (pages.length && landingPct < 100) ? '去完善落地页' : (dists.length ? '去完善内容分发' : (pages.length ? '去创建内容分发' : '去建落地页')), view: (pages.length && landingPct < 100) ? 'landing' : 'distribution' }
  }, qualityBand(contentPct)));

  // 4. 增长计划
  let mission = {};
  try { mission = growth.getMission(owner) || {}; } catch (e) { mission = {}; }
  let growthPct = 0;
  const growthMissing = [];
  if (!mission.plan) {
    growthMissing.push('还没有创建 30 天营收任务计划');
  } else {
    const p = mission.plan;
    if (p.status === 'active') growthPct += 40;
    else growthMissing.push('营收任务计划还没有生效');
    if (mission.metrics) growthPct += 10;
    const d = mission.dashboard || {};
    const days = (d.actual && d.actual.daysRecorded) || 0;
    if (days > 0) growthPct += 30;
    else growthMissing.push('还没有录入每日实际数据');
    if (days > 0) {
      if (d.status === 'on_track') growthPct += 20;
      else if (d.status === 'behind') { growthPct += 10; growthMissing.push('当前营收进度低于时间进度 85%'); }
      else if (d.status === 'at_risk') { growthPct += 5; growthMissing.push('实际投放后贡献为负或获客成本超过上限'); }
    }
  }
  growthPct = clamp(growthPct);
  steps.push(Object.assign({
    key: 'growth', title: '增长计划', description: '创建 30 天营收任务，并每天录入真实访问、订单、营收和广告花费。',
    done: growthPct >= 80, missing: uniqueMissing(growthMissing),
    nextAction: { label: mission.plan ? (mission.plan.status === 'active' ? '去录入每日数据' : '去查看计划状态') : '去制定 30 天任务', view: 'growth' }
  }, qualityBand(growthPct)));

  // 5. 经营复盘
  const reviews = retrospective.list(owner);
  let reviewPct = 0;
  const reviewMissing = [];
  if (!reviews.length) {
    reviewMissing.push('还没有保存经营复盘');
  } else {
    const latest = reviews[0];
    reviewPct = 60;
    if (latest.summary) reviewPct += 10;
    if (Array.isArray(latest.nextActions) && latest.nextActions.length) reviewPct += 20;
    else reviewMissing.push('复盘还没有写下下一步动作');
    if (latest.snapshot && Array.isArray(latest.snapshot.sections)) reviewPct += 10;
  }
  reviewPct = clamp(reviewPct);
  steps.push(Object.assign({
    key: 'review', title: '经营复盘', description: '按真实数据找出缺口和原因，写下下一步动作并保存记录。',
    done: reviewPct >= 80, missing: uniqueMissing(reviewMissing),
    nextAction: { label: reviews.length ? '去继续复盘' : '去开始复盘', view: 'retrospective' }
  }, qualityBand(reviewPct)));

  const overallPct = clamp(steps.reduce((a, s) => a + s.percent, 0) / steps.length);
  const overall = qualityBand(overallPct);
  const nextStep = steps.find(s => s.percent < 100) || null;
  return {
    ok: true, generatedAt: new Date().toISOString(),
    overall: Object.assign({}, overall, { total: steps.length, completed: steps.filter(s => s.done).length }),
    steps,
    next: nextStep ? { key: nextStep.key, title: nextStep.title, label: nextStep.nextAction.label, view: nextStep.nextAction.view, percent: nextStep.percent } : null
  };
}

module.exports = { get, qualityBand };
