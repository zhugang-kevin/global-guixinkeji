'use strict';
/* 入驻引导进度（质量分 + 颜色）与经营复盘方向：全部来自真实数据。 */
const fs = require('fs');
const os = require('os');
const path = require('path');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'guixin-progress-'));
process.env.OPC_DATA_DIR = tmp;
const owner = 'owner@test.local';
fs.writeFileSync(path.join(tmp, 'users.json'), JSON.stringify([
  { username: owner, email: owner, plan: 'starter', authorized: true, role: 'user' }
]), 'utf8');

const progress = require('./onboarding-progress');
const retrospective = require('./retrospective');
const storeCore = require('./store-core');
const listing = require('./listing-core');
const merchantLanding = require('./merchant-landing');
const landingPages = require('./landing-pages');
const distribution = require('./content-distribution');
const growth = require('./growth-service');

let pass = 0, fail = 0;
function ok(cond, name, extra) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; console.log('  ✗ ' + name + (extra !== undefined ? '   [' + JSON.stringify(extra) + ']' : '')); }
}
function step(p, key) { return (p.steps || []).find(s => s.key === key) || {}; }

console.log('\n== 颜色与质量分档 ==');
ok(progress.qualityBand(100).color === 'green', '100% 为绿色');
ok(progress.qualityBand(85).color === 'teal', '80–99% 为蓝绿色');
ok(progress.qualityBand(50).color === 'amber', '50–79% 为橙色');
ok(progress.qualityBand(49).color === 'red', '低于 50% 为红色');
ok(progress.qualityBand(100).label.indexOf('完成') >= 0 && progress.qualityBand(50).label.indexOf('完善') >= 0, '颜色同时有文字标签');

console.log('\n== 空账号：真实显示未开始 ==');
let p = progress.get(owner);
ok(p.ok === true && p.steps.length === 5, '返回 5 个引导阶段', p.steps && p.steps.map(s => s.key));
ok(p.overall.percent === 0 && p.overall.color === 'red', '空账号总进度 0 红色', p.overall);
ok(p.next && p.next.view === 'stores', '下一步指向开通店铺', p.next);
ok(p.steps.every(s => s.percent === 0 && s.color === 'red' && Array.isArray(s.missing) && s.missing.length > 0), '每个阶段都说明缺什么');

const f0 = retrospective.getFocus(owner);
ok(f0.ok === true && f0.sections.length === 5, '复盘返回 5 个方向', f0.sections && f0.sections.map(s => s.key));
ok(f0.sections.every(s => s.status === 'missing'), '没有数据时如实标为缺少数据，不编结论', f0.sections.map(s => [s.key, s.status]));
ok(f0.focus.length >= 1 && f0.focus.every(x => x.next && x.next.view), '复盘重点带下一步入口');

console.log('\n== 店铺：本地记录 50%，连接 Shopify 100% ==');
const s1 = storeCore.addStore({ name: '测试店', platform: 'amazon', status: 'active' }, owner);
ok(s1.ok === true, '创建本地店铺', s1);
p = progress.get(owner);
ok(step(p, 'store').percent === 50 && step(p, 'store').color === 'amber', '只有本地店铺记录时商店质量 50% 橙色', step(p, 'store'));
const s2 = storeCore.addStore({ name: 'Shopify 店', platform: 'Shopify', status: 'active', shopifyDomain: 'demo-shop.myshopify.com' }, owner);
ok(s2.ok === true, '创建已连接 Shopify 店铺', s2);
ok(step(progress.get(owner), 'store').percent === 50, '手填域名不等于完成 OAuth 授权');
ok(step(progress.get(owner), 'content').nextAction.view === 'landing', '没有落地页时跳到正确入口');
const shopify = require('./shopify-service');
const originalStatus = shopify.status;
shopify.status = who => ({ connections: who === owner ? [{ shopDomain: 'demo-shop.myshopify.com', status: 'framework-ready', credentialRef: 'portal:custom_app' }] : [] });
ok(step(progress.get(owner), 'store').percent === 50, '只有框架登记没有授权记录不算完成连接');
shopify.status = who => ({ connections: who === owner ? [{ shopDomain: 'demo-shop.myshopify.com', status: 'registered', credentialRef: 'portal:custom_app' }] : [] });
ok(step(progress.get(owner), 'store').percent === 100, '已有门户凭证授权记录的 Shopify 连接计入完成');
shopify.status = who => ({ connections: who === owner ? [{ shopDomain: 'demo-shop.myshopify.com', oauthVerifiedAt: new Date().toISOString() }] : [] });
p = progress.get(owner);
ok(step(p, 'store').percent === 100 && step(p, 'store').color === 'green', '连接 Shopify 后商店质量 100% 绿色', step(p, 'store'));

console.log('\n== 商品 / 内容与落地页 / 增长：随真实数据提升 ==');
const L = listing.add({
  title: 'Silicone Cable Organizer', desc: 'A durable cable organizer for desk and travel.',
  priceUsd: 19.9, storeId: s2.store.id, platform: 'Shopify',
  metaTitle: 'Silicone Cable Organizer for Desk', metaDescription: 'Keep cables tidy at home and on the go.',
  shopifyImages: [{ url: 'https://example.com/a.jpg', alt: 'Cable organizer' }],
  shopifySku: 'SKU-TEST-1'
}, owner);
ok(L.ok === true, '保存一条商品', L);
p = progress.get(owner);
ok(step(p, 'listings').percent > 0 && step(p, 'listings').missing.length >= 0, '商品阶段按真实字段评分', step(p, 'listings'));

const tpl = landingPages.list()[0];
const page = merchantLanding.save(owner, { templateSlug: tpl.slug, brandName: 'Demo Brand', title: 'Desk Organization', subtitle: 'Simple tools for a tidy workspace' });
ok(page.ok === true && merchantLanding.publishLocal(owner, page.page.id).ok === true, '创建并发布落地页', page);
const dist = distribution.create(owner, { title: 'Desk organization guide', summary: 'Practical tips', channels: ['linkedin'], sourceUrl: 'https://example.com/guide' });
ok(dist.ok === true, '创建内容分发记录', dist);
p = progress.get(owner);
ok(step(p, 'content').percent > 0 && step(p, 'content').missing.length === 0 || step(p, 'content').percent > 0, '内容与落地页阶段有真实进度', step(p, 'content'));
ok(step(p, 'content').missing.some(x => /分发.*发布|内容.*发布|发布.*链接/.test(x)) || step(p, 'content').percent < 100, '未完成的发布仍如实扣分', step(p, 'content'));

const plan = growth.saveMissionPlan(owner, {
  name: '30 天测试任务', startDate: '2026-12-01', days: 30,
  targetRevenue: 30000, aov: 100, conversionRatePct: 2, grossMarginPct: 50,
  otherVariablePct: 5, plannedAdSpend: 1000
}, { actor: owner, role: 'owner' });
ok(plan.ok === true, '创建并生效 30 天营收任务', plan);
const beforeDaily = step(progress.get(owner), 'growth');
ok(beforeDaily.percent >= 40 && beforeDaily.percent < 100, '有计划但未录实际数据时不是满质量', beforeDaily);
const daily = growth.recordMissionDaily(owner, { date: '2026-12-18', visits: 100, orders: 2, revenue: 200, adSpend: 20 }, { actor: owner, role: 'owner' });
ok(daily.ok === true, '录入每日实际数据', daily);
p = progress.get(owner);
ok(step(p, 'growth').percent > beforeDaily.percent, '录入实际数据后质量提升', [beforeDaily.percent, step(p, 'growth').percent]);
ok(p.overall.percent > 0 && p.next && p.next.view !== 'stores', '总进度提升且下一步推进', p.overall);

console.log('\n== 复盘：真实方向 + 记录保存 + 进度联动 ==');
const f1 = retrospective.getFocus(owner);
ok(f1.sections.find(s => s.key === 'goal').status !== 'missing', '录入计划与实际后目标复盘不再缺失', f1.sections.find(s => s.key === 'goal'));
const fProds = f1.sections.find(s => s.key === 'products');
ok(fProds.status !== 'missing' && fProds.evidence.join(' ').match(/商品|落地页/), '商品与页面复盘引用真实数量', fProds);

const emptySave = retrospective.save(owner, { periodType: 'week', summary: '', sections: {} });
ok(emptySave.ok === false && emptySave.code === 'RETROSPECTIVE_CONTENT_REQUIRED', '空复盘被拒绝', emptySave);
const saved = retrospective.save(owner, {
  periodType: 'week', summary: '本周先把商品和落地页跑通，下周重点补询盘跟进。',
  sections: { goal: { note: '目标进度需要继续跟进', nextAction: '每天录入实际数据' }, products: { note: '主图已补齐', nextAction: '补第二轮商品' } }
});
ok(saved.ok === true && saved.review && saved.review.id, '保存复盘记录', saved);
ok(saved.review.snapshot && Array.isArray(saved.review.snapshot.sections), '复盘保存了当时真实数据快照');
ok(retrospective.list(owner).length === 1 && retrospective.list('other@test.local').length === 0, '复盘记录按账号隔离');
p = progress.get(owner);
ok(step(p, 'review').percent >= 80 && step(p, 'review').color !== 'red', '保存复盘后复盘阶段进度提升', step(p, 'review'));

const badPeriod = retrospective.save(owner, { periodType: 'year', summary: 'x' });
ok(badPeriod.ok === false && badPeriod.code === 'RETROSPECTIVE_PERIOD_INVALID', '非法周期被拒绝', badPeriod);
const tooLong = retrospective.save(owner, { periodType: 'week', summary: 'x'.repeat(5000) });
ok(tooLong.ok === false && tooLong.code === 'RETROSPECTIVE_CONTENT_TOO_LONG', '过长内容被拒绝', tooLong);

shopify.status = originalStatus;
ok(progress.qualityBand(99.8).percent === 99 && p.steps.every(s => s.done === (s.percent === 100)), '不提前显示完成或四舍五入到绿色');
ok(step(p, 'growth').percent === 100, '入驻阶段以完成录入为准，不混淆经营成绩');
const rd = require('./product-readiness');
let calls = 0;
const c = rd.listingCheck({ shopifyImages: [{}] }, { review: { check() { calls++; return { ok: true }; } } });
ok(calls === 1 && c.missing.some(x => x.includes('图片')), '检查仅调用一次，空图不能得分');
const readyBase = {
  title: 'Bamboo Tea Strainer', desc: 'A fine bamboo strainer for loose leaf tea at home.',
  priceUsd: 12, metaTitle: 'Bamboo Tea Strainer for Loose Leaf Tea',
  metaDescription: 'A fine bamboo strainer for loose leaf tea at home.'
};
const okReview = { review: { check: () => ({ ok: true }) } };
const photoRef = 'photo:' + 'a'.repeat(64);
const photoReady = rd.listingCheck({ ...readyBase, shopifyImages: [{ url: photoRef }] }, okReview);
ok(photoReady.score === 100 && !photoReady.missing.some(x => x.includes('图片')), '原图建品保存的图片引用可达到满分', photoReady);
ok(rd.listingCheck({ ...readyBase, shopifyImages: [{ url: 'photo:short' }] }, okReview).score === 85, '无效图片引用不计分');
ok(rd.listingCheck({ ...readyBase, shopifyImages: [{ url: 'https://cdn.example.com/item.jpg' }] }, okReview).score === 100, '有效 https 图片可达到满分');
const metaListing = listing.add({ title: 'Bamboo Tea Strainer', desc: 'A fine bamboo strainer for loose leaf tea.', priceUsd: 12 }, 'meta-default@test.local');
ok(metaListing.ok && metaListing.listing.metaTitle === 'Bamboo Tea Strainer' &&
  metaListing.listing.metaDescription === 'A fine bamboo strainer for loose leaf tea.', '新建商品自动补齐搜索标题与搜索描述', metaListing);
ok(rd.landingCheck({ status: 'published', unpublishedChanges: true }).missing.some(x => x.includes('发布')), '发布后有未发布变更不能报完成');
const period = { periodType: 'custom', periodStart: '2026-12-19', periodEnd: '2026-12-19' };
ok(!retrospective.save(owner, { ...period, periodStart: '2026-02-30', summary: '测试' }).ok, '无效自然日期被拒');
const selected = () => retrospective.getFocus(owner, period).sections.find(s => s.key === 'goal');
ok(selected().metrics.daysRecorded === 0 && selected().metrics.revenue === null, '区间外营收不得带入，缺失不当零');
growth.recordMissionDaily(owner, { date: '2026-12-19', visits: 120, orders: 3, revenue: 250, adSpend: 0 }, { actor: owner, role: 'owner' });
ok(selected().metrics.revenue === 250 && selected().metrics.revenueDelta === 50, '日期过滤后与等长上期比较');
const report = retrospective.getFocus(owner, period);
const goal = report.sections.find(s => s.key === 'goal');
ok(goal.metrics.pacePct === 25 && goal.metrics.estimatedContribution === 112.5 &&
  goal.status === 'warning', '按选定日期分摊目标，已录营收低于计划仍预警，贡献为估计值');
growth.recordMissionDaily(owner, { date: '2026-12-20', visits: 200, orders: 3, revenue: 300, adSpend: 150 }, { actor: owner, role: 'owner' });
const risk = retrospective.getFocus(owner, { ...period, periodStart: '2026-12-20', periodEnd: '2026-12-20' });
ok(risk.focus[0].key === 'goal' && risk.focus[0].status === 'critical' && risk.focus[0].metrics.estimatedContribution === -15 &&
  risk.focus[0].evidence.join(' ').includes('不是净利润'), '广告费虽小于营收，扣除计划成本后贡献为负仍是首要风险');
ok(risk.suggestion.text.includes('核对') && !risk.suggestion.text.includes('？'), '建议包含下一步和复核标准，不把问题直接当行动');
const nodes = require('./ecosystem-nodes'), settlement = require('./settlement-core');
const oldOrders = nodes.listOrders, oldSettlements = settlement.list;
nodes.listOrders = () => ['A','B','C'].map(storeId => ({ orderNo: 'same', storeId, createdAt: '2026-12-19T10:00:00Z' })).concat({ orderNo: 'old', createdAt: '2026-11-01' });
settlement.list = () => [{ orderNo: 'same', storeId: 'A', status: 'reconciled' }, { orderNo: 'same', storeId: 'B', status: 'pending' }];
const orders = retrospective.getFocus(owner, period).sections.find(s => s.key === 'orders').metrics;
ok(orders.orders === 3 && orders.unwrittenSettlements === 1 && orders.pendingSettlements === 1, '仅比较本期订单，不跨店混算或把待核对当回款');
nodes.listOrders = oldOrders; settlement.list = oldSettlements;
const follow = { reviewId: saved.review.id, actionKey: 'goal', result: '核实实际记录' };
ok(!retrospective.finish('another', follow).ok && !retrospective.finish(owner, { ...follow, result: ' ' }).ok, '不能越权或无结果结案');
ok(retrospective.finish(owner, follow).ok && !retrospective.finish(owner, { ...follow, result: '覆盖' }).ok, '行动复核一次，不得覆盖结果');
ok(retrospective.list(owner)[0].nextActions[0].result === follow.result, '行动结果持久可读');
fs.rmSync(tmp, { recursive: true, force: true });
console.log('\n结果：PASS ' + pass + ' / FAIL ' + fail);
process.exit(fail ? 1 : 0);
