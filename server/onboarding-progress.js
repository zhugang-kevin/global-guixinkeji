'use strict';
/* 入驻引导进度：按真实业务记录计算完成质量与颜色，不用点按钮冒充完成。 */
const storeCore = require('./store-core');
const listing = require('./listing-core');
const merchantLanding = require('./merchant-landing');
const contentDistribution = require('./content-distribution');
const growth = require('./growth-service');
const retrospective = require('./retrospective');
const readiness = require('./product-readiness');

function clamp(n) { return Math.max(0, Math.min(100, Math.floor(Number(n) || 0))); }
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
  const connections = stores.length ? require('./shopify-service').status(owner).connections : [];
  const authorized = c => Number.isFinite(Date.parse(c.oauthVerifiedAt)) ||
    (!!c.status && c.status !== 'framework-ready' && !!c.credentialRef);
  const shopifyConnected = stores.some(s => s.platform === 'Shopify' && s.status === 'active' && s.shopifyDomain &&
    connections.some(c => String(c.shopDomain || '').toLowerCase() === String(s.shopifyDomain || '').toLowerCase() && authorized(c)));
  const storePct = stores.length ? (shopifyConnected ? 100 : 50) : 0;
  const storeMissing = [];
  if (!stores.length) storeMissing.push('还没有店铺记录');
  else if (!shopifyConnected) storeMissing.push('请在「我的店铺」完成 Shopify 授权并保持店铺启用。只填域名或框架登记不算连接。');
  steps.push(Object.assign({
    key: 'store', title: '开通店铺', description: '先有一家自己的店铺，商品和订单才有归属；连接 Shopify 后通道才算打通。',
    done: storePct === 100, missing: storeMissing,
    nextAction: { label: stores.length ? '去完善店铺连接' : '去开通店铺', view: 'stores' }
  }, qualityBand(storePct)));

  // 2. 商品
  const listings = listing.list(owner);
  const checks = listings.map(L => readiness.listingCheck(L));
  const listingPct = avgScore(checks);
  const listingMissing = [];
  if (!listings.length) listingMissing.push('还没有商品记录');
  else {
    const bad = checks.filter(c => c.score < 100);
    if (bad.length) listingMissing.push(bad.length + ' 个商品资料还不完整：' + uniqueMissing(bad[0].missing).join('；'));
  }
  steps.push(Object.assign({
    key: 'listings', title: '上传商品', description: '先提供商品原图、价格与事实，再生成并检查商品文案。',
    done: listingPct === 100, missing: uniqueMissing(listingMissing),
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
    done: contentPct === 100, missing: uniqueMissing(contentMissing),
    nextAction: landingPct < 100
      ? { label: pages.length ? '去完善落地页' : '去建落地页', view: 'landing' }
      : { label: dists.length ? '去完善内容分发' : '去创建内容分发', view: 'distribution' }
  }, qualityBand(contentPct)));

  // 4. 增长计划
  const mission = growth.getMission(owner);
  let growthPct = 0;
  const growthMissing = [];
  if (!mission.plan) {
    growthMissing.push('还没有创建 30 天营收任务计划');
  } else {
    const p = mission.plan;
    if (p.status === 'active') growthPct += 40;
    else growthMissing.push('营收任务计划还没有生效');
    if (mission.metrics) growthPct += 10;
    else growthMissing.push('计划目标尚未计算');
    const days = mission.dashboard?.actual?.daysRecorded || 0;
    // 入驻质量衡量设置和首条录入是否完成；经营风险仅在复盘中展示。
    if (days > 0) growthPct += 50;
    else growthMissing.push('请录入第一天的真实访问、订单和营收。没有投放时广告花费填 0。');
  }
  growthPct = clamp(growthPct);
  steps.push(Object.assign({
    key: 'growth', title: '增长计划', description: '创建 30 天营收任务，并每天录入真实访问、订单、营收和广告花费。',
    done: growthPct === 100, missing: uniqueMissing(growthMissing),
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
    else reviewMissing.push('请补充本期最重要的结论');
    if (Array.isArray(latest.nextActions) && latest.nextActions.length) reviewPct += 20;
    else reviewMissing.push('复盘还没有写下下一步动作');
    if (latest.snapshot && Array.isArray(latest.snapshot.sections)) reviewPct += 10;
  }
  reviewPct = clamp(reviewPct);
  steps.push(Object.assign({
    key: 'review', title: '经营复盘', description: '按真实数据找出缺口和原因，写下下一步动作并保存记录。',
    done: reviewPct === 100, missing: uniqueMissing(reviewMissing),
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
