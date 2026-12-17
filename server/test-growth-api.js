// ============================================================
// test-growth-api.js — 增长工作台 API/持久化/隔离
// ============================================================
require('./test-setup');
const { dataDir: DATA } = require('./test-isolate');
const http = require('http');
const fs = require('fs');
const path = require('path');
const { server } = require('./platform-api');
let pass = 0, fail = 0;
function ok(c, msg, extra) { if (c) { pass++; console.log('  ✅ ' + msg); } else { fail++; console.log('  ❌ ' + msg + (extra === undefined ? '' : ' → ' + extra)); } }
let PORT = 0;
function req(method, p, body, token) {
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? null : Buffer.from(JSON.stringify(body), 'utf8');
    const headers = {}; if (payload) { headers['Content-Type'] = 'application/json'; headers['Content-Length'] = payload.length; } if (token) headers.Authorization = 'Bearer ' + token;
    const r = http.request({ host: '127.0.0.1', port: PORT, path: p, method, headers }, (res) => {
      let buf = ''; res.setEncoding('utf8'); res.on('data', c => buf += c); res.on('end', () => { let j = null; try { j = JSON.parse(buf); } catch { j = { _raw: buf }; } resolve({ status: res.statusCode, body: j }); });
    });
    r.on('error', reject); if (payload) r.write(payload); r.end();
  });
}
(async () => {
  await new Promise(r => server.listen(0, '127.0.0.1', r)); PORT = server.address().port;
  const SA = (await req('POST', '/api/auth/login', { username: 'superadmin', password: process.env.SUPERADMIN_PWD })).body.token;
  const gc = require('./growth-core');
  ok(gc.analyzeDemand({}).sample === 0, '无数据时需求分析标记样本不足');
  ok(gc.buildRecipe({}).ok === false, '内容配方必须绑定商品');
  ok(gc.effectFunnel([]).note.includes('样本不足'), '空事件不伪造效果');
  ok(gc.unitEconomics({ revenueCny: 1 }).ok === false, '缺货本经营账被拒绝');
  ok(gc.batchSummary({ companies: [], tasks: [] }).tasks === 0, '空批次汇总不造假');

  ok(gc.experimentSummary({ variants: [{ id: 'a', recipeId: 'r1' }, { id: 'b', recipeId: 'r2' }] }, []).enough === false, '实验无样本不下结论');
  ok(gc.followupTask({ status: 'done' }).next === '已处理', '已完成回访不再催办');
  ok(gc.unitEconomics({ revenueCny: 100, cogsCny: 50, source: '对账单', periodStart: '2026-11-01', periodEnd: '2026-11-30' }).kind === 'verified', '有来源与期间标经营账');
  const demoRecipe = gc.buildRecipe({ product: { id: 'p1', name: '测试品', facts: [{ key: '材质', value: 'PP', source: '资料', evidenceId: 'E1' }] }, channel: 'wechat', topic: '测试' });
  ok(demoRecipe.ok && demoRecipe.recipe.facts_used.length === 1, '内容配方走成功分支');

  const prod = await req('POST', '/api/flow/products', { name: '收纳盒', skus: [{ id: 'red', name: '红色收纳盒', attributes: { color: '红' } }], facts: [{ skuId: '*', key: '材质', value: 'PP', source: '供应商资料表', evidenceId: 'EV-1', validTo: '2027-12-31' }, { skuId: '*', key: '箱规', value: 60, source: '供应商确认', evidenceId: 'EV-2', validTo: '2027-12-31' }] }, SA);
  const productId = prod.body.product.id;

  const sig = await req('POST', '/api/growth/signals/analyze', { inquiries: [{ productId, text: '红色 300 件 FOB US', source: '微信' }, { productId, text: '红色 300 件', source: '平台' }], searchTerms: [{ productId, term: '红色收纳盒 批发' }] }, SA);
  ok(sig.status === 200 && sig.body.ok && sig.body.signals.length >= 1 && sig.body.signals[0].count >= 2, '需求信号聚类', sig.status);
  const sigs = await req('GET', '/api/growth/signals', undefined, SA);
  ok(sigs.status === 200 && sigs.body.signals.length >= 1, '需求信号落盘可读');

  const rec = await req('POST', '/api/growth/recipes', { productId, channel: 'wechat', topic: '红色收纳盒批发' }, SA);
  ok(rec.status === 200 && rec.body.ok && rec.body.recipe.facts_used.length >= 1 && /PP/.test(rec.body.recipe.body), '内容配方只用已登记事实', rec.status);
  const recipeId = rec.body.recipe.id;

  const badPub = await req('POST', '/api/growth/publish', { recipeId, status: 'published' }, SA);
  ok(badPub.status === 400 && badPub.body.code === 'PUBLISH_URL_REQUIRED', '标记已发布必须有链接/凭证', badPub.status + ':' + (badPub.body.code || ''));
  const pub = await req('POST', '/api/growth/publish', { recipeId, status: 'published', url: 'https://example.com/p/1' }, SA);
  ok(pub.status === 200 && pub.body.ok && pub.body.task.publishedAt, '发布任务落盘', pub.status);

  for (const [type, value] of [['impression', 100], ['click', 10], ['inquiry', 2], ['quote', 1], ['accepted', 1], ['order', 1]]) {
    await req('POST', '/api/growth/events', { productId, type, value, source: 'manual' }, SA);
  }
  const funnel = await req('GET', '/api/growth/funnel?productId=' + encodeURIComponent(productId), undefined, SA);
  ok(funnel.status === 200 && funnel.body.counts.impression === 100 && funnel.body.rates.ctr === 10, '效果链按商品统计', JSON.stringify(funnel.body.counts));

  const inq = await req('POST', '/api/growth/inquiries', { productId, buyer: '义乌客户', text: '红色 300 件', source: '微信', dueHours: 4 }, SA);
  const inq2 = await req('POST', '/api/growth/inquiries', { productId, buyer: '义乌客户', text: '红色 300 件', source: '微信', dueHours: 4 }, SA);
  ok(inq.status === 200 && inq.body.ok && inq2.body.deduped === true, '询盘去重', inq2.status);
  const update = await req('POST', '/api/growth/inquiries/update', { id: inq.body.inquiry.id, status: 'replied', next: '已发报价' }, SA);
  ok(update.status === 200 && update.body.inquiry.status === 'replied', '询盘状态可更新', update.status);
  const today = await req('GET', '/api/growth/today', undefined, SA);
  ok(today.status === 200 && today.body.ok && Array.isArray(today.body.open_inquiries), '今日待办可读', today.status);

  const exp = await req('POST', '/api/growth/experiments', { productId, name: '首图测试', variants: [{ label: 'A', recipeId: recipeId }, { label: 'B', recipeId: recipeId }] }, SA);
  ok(exp.status === 200 && exp.body.ok, '内容 A/B 实验可创建', exp.status);
  const expSum = await req('GET', '/api/growth/experiments/summary?id=' + exp.body.experiment.id, undefined, SA);
  ok(expSum.status === 200 && expSum.body.ok && expSum.body.enough === false, '样本不足不下结论', JSON.stringify(expSum.body.enough));

  const fu = await req('POST', '/api/growth/followups', { inquiryId: inq.body.inquiry.id, reason: '报价后 7 天未回复', dueAt: '2026-11-26' }, SA);
  ok(fu.status === 200 && fu.body.ok && fu.body.followup.reason, '回访任务可创建', fu.status);
  const fuUp = await req('POST', '/api/growth/followups/update', { id: fu.body.followup.id, status: 'done', note: '已回访' }, SA);
  ok(fuUp.status === 200 && fuUp.body.followup.status === 'done', '回访状态可更新', fuUp.status);

  const eco = await req('POST', '/api/growth/economics', { productId, channel: 'wechat', revenueCny: 1000, refundsCny: 0, cogsCny: 600, adCny: 100, materialCny: 50, serviceCny: 50, feesCny: 20 }, SA);
  ok(eco.status === 200 && eco.body.economics.kind === 'estimate', '无来源经营账只算估算', eco.body.economics && eco.body.economics.kind);
  const ecoV = await req('POST', '/api/growth/economics', { productId, channel: 'wechat', revenueCny: 1000, cogsCny: 600, source: '平台结算CSV', periodStart: '2026-11-01', periodEnd: '2026-11-30' }, SA);
  ok(ecoV.status === 200 && ecoV.body.economics.kind === 'verified', '有来源与期间才算经营账', ecoV.body.economics && ecoV.body.economics.kind);

  const batch = await req('POST', '/api/growth/batches', { name: '园区试点', companies: ['企业A'], tasks: [{ company: '企业A', title: '商品资料包' }] }, SA);
  ok(batch.status === 200 && batch.body.ok && batch.body.summary.pending === 1, '服务批次可创建', batch.status);
  const acc = await req('POST', '/api/growth/batches/accept', { batchId: batch.body.batch.id, taskId: batch.body.batch.tasks[0].id, accepted: true }, SA);
  ok(acc.status === 200 && acc.body.summary.accepted === 1, '企业可确认批次任务', acc.status);

  // 30 天营收任务：目标测算、每日看板、预算审批与 owner 隔离
  const missionCore = require('./growth-mission');
  const missionSvc = require('./growth-service');
  const mk = missionCore.sanitizePlan({ days: 30, targetRevenue: 30000, aov: 150, conversionRatePct: 2, grossMarginPct: 35, otherVariablePct: 5, plannedAdSpend: 3000 });
  const mm = missionCore.metrics(mk.plan);
  ok(mk.ok && mm.ordersRequired === 200 && mm.visitsRequired === 10000 && mm.contributionBeforeAd === 9000 && mm.contributionAfterAd === 6000, '目标反向测算订单/访问与投放前后贡献', mm);
  ok(mm.breakEvenRoas === 3.33 && mm.maxCacPerOrder === 45 && mm.warnings.length === 0, '盈亏平衡 ROAS 与单均贡献上限计算正确', { be: mm.breakEvenRoas, cac: mm.maxCacPerOrder });
  ok(missionCore.sanitizePlan({ days: 0, targetRevenue: 1, aov: 1, conversionRatePct: 2, grossMarginPct: 30 }).ok === false, '非法任务天数被拒绝');
  ok(missionCore.sanitizePlan({ days: 30, targetRevenue: -1, aov: 1, conversionRatePct: 2, grossMarginPct: 30 }).ok === false, '负目标被拒绝');
  ok(missionCore.sanitizePlan({ days: 30, targetRevenue: 1000, aov: 100, conversionRatePct: 0, grossMarginPct: 30 }).ok === false, '零转化率被拒绝');

  const todayStr = new Date().toISOString().slice(0, 10);
  const planBody = { name: '30 天验证任务', startDate: todayStr, days: 30, targetRevenue: 30000, aov: 150, conversionRatePct: 2, grossMarginPct: 35, otherVariablePct: 5, plannedAdSpend: 3000 };
  const badPlan = await req('POST', '/api/growth/mission/plan', Object.assign({}, planBody, { targetRevenue: -5 }), SA);
  ok(badPlan.status === 400 && badPlan.body.ok === false, 'API 拒绝非法营收计划', badPlan.status + ':' + (badPlan.body.code || ''));
  const plan = await req('POST', '/api/growth/mission/plan', planBody, SA);
  ok(plan.status === 200 && plan.body.ok && plan.body.plan.status === 'active' && plan.body.needsApproval === false, '所有者创建可行计划直接生效', plan.body.plan && plan.body.plan.status);
  const planId = plan.body.plan.id;
  const got0 = await req('GET', '/api/growth/mission', undefined, SA);
  ok(got0.status === 200 && got0.body.plan && got0.body.plan.id === planId && got0.body.metrics.ordersRequired === 200 && got0.body.dashboard.status === 'no_data' && got0.body.dashboard.alerts.some(a => a.code === 'NO_ACTUALS'), '任务看板无实际数据时如实标注', got0.body.dashboard && got0.body.dashboard.status);

  const badDaily = await req('POST', '/api/growth/mission/daily', { date: todayStr, visits: 10, orders: 11, revenue: 100, adSpend: 10 }, SA);
  ok(badDaily.status >= 400 && badDaily.body.ok === false && badDaily.body.code === 'MISSION_DAILY_INVALID', '订单数大于访问数被拒绝', badDaily.status + ':' + (badDaily.body.code || ''));
  const daily1 = await req('POST', '/api/growth/mission/daily', { date: todayStr, visits: 100, orders: 10, revenue: 1500, adSpend: 200, note: '首日' }, SA);
  ok(daily1.status === 200 && daily1.body.ok && daily1.body.dashboard.actual.orders === 10 && daily1.body.dashboard.status === 'on_track', '录入每日实际并计算看板状态', daily1.body.dashboard && daily1.body.dashboard.status);
  ok(daily1.body.dashboard.actual.cac === 20 && daily1.body.dashboard.actual.roas === 7.5 && daily1.body.dashboard.actual.contribution === 250, '看板实时计算 CAC / ROAS / 投放后贡献', daily1.body.dashboard.actual);
  ok(daily1.body.dashboard.gates.every(g => g.ok === true), '达标时所有门禁为通过', daily1.body.dashboard.gates);
  const daily2 = await req('POST', '/api/growth/mission/daily', { date: todayStr, visits: 100, orders: 8, revenue: 1200, adSpend: 200 }, SA);
  ok(daily2.status === 200 && daily2.body.entry.id === daily1.body.entry.id && daily2.body.dashboard.actual.daysRecorded === 1 && daily2.body.dashboard.actual.orders === 8, '同一日期更新覆盖不重复累计', daily2.body.dashboard.actual);

  const overBody = Object.assign({}, planBody, { name: '超贡献预算计划', targetRevenue: 10000, aov: 100, grossMarginPct: 30, otherVariablePct: 5, plannedAdSpend: 4000 });
  const over = await req('POST', '/api/growth/mission/plan', overBody, SA);
  ok(over.status === 200 && over.body.ok && over.body.plan.status === 'pending_approval' && over.body.needsApproval === true && over.body.metrics.warnings.some(w => w.code === 'AD_BUDGET_EXCEEDS_CONTRIBUTION'), '广告预算超过贡献转待审批', over.body.plan && over.body.plan.status);
  const got1 = await req('GET', '/api/growth/mission', undefined, SA);
  ok(got1.body.plan.id === planId && got1.body.pending_plan && got1.body.pending_plan.id === over.body.plan.id, '待审批期间原生效计划继续有效', { active: got1.body.plan.id, pending: got1.body.pending_plan && got1.body.pending_plan.id });
  const badDecision = await req('POST', '/api/growth/mission/approve', { planId: over.body.plan.id, decision: 'maybe' }, SA);
  ok(badDecision.status === 400 && badDecision.body.code === 'MISSION_DECISION_INVALID', '非法审批结论被拒绝', badDecision.status + ':' + (badDecision.body.code || ''));
  const approved = await req('POST', '/api/growth/mission/approve', { planId: over.body.plan.id, decision: 'approve', note: '同意测试预算' }, SA);
  ok(approved.status === 200 && approved.body.ok && approved.body.plan.status === 'active' && approved.body.plan.approvedBy === 'superadmin', '所有者审批通过后计划生效', approved.body.plan && approved.body.plan.status);
  const got2 = await req('GET', '/api/growth/mission', undefined, SA);
  ok(got2.body.plan.id === over.body.plan.id && got2.body.pending_plan === null && got2.body.history.some(h => h.id === planId && h.status === 'archived'), '审批通过后旧计划归档', got2.body.history);

  const over2 = await req('POST', '/api/growth/mission/plan', overBody, SA);
  const rejected = await req('POST', '/api/growth/mission/approve', { planId: over2.body.plan.id, decision: 'reject', note: '预算过高' }, SA);
  ok(rejected.status === 200 && rejected.body.plan.status === 'rejected', '审批驳回保留记录且不生效', rejected.body.plan && rejected.body.plan.status);
  const reApprove = await req('POST', '/api/growth/mission/approve', { planId: over2.body.plan.id, decision: 'approve' }, SA);
  ok(reApprove.status >= 400 && reApprove.body.code === 'MISSION_PLAN_NOT_PENDING', '已驳回计划不能重复审批', reApprove.status + ':' + (reApprove.body.code || ''));

  const edPlan = await missionSvc.saveMissionPlan('team-owner@example.com', planBody, { role: 'editor', actor: 'editor@example.com' });
  ok(edPlan.ok && edPlan.needsApproval && edPlan.plan.status === 'pending_approval' && edPlan.plan.proposedBy === 'editor@example.com', '非所有者提交计划必须待审批', edPlan.plan && edPlan.plan.status);
  const edDeny = await missionSvc.decideMissionPlan('team-owner@example.com', { planId: edPlan.plan.id, decision: 'approve' }, { role: 'editor', actor: 'editor@example.com' });
  ok(edDeny.ok === false && edDeny.code === 'FORBIDDEN' && edDeny.status === 403, '非所有者不能自行审批计划', edDeny);
  const ownerApprove = await missionSvc.decideMissionPlan('team-owner@example.com', { planId: edPlan.plan.id, decision: 'approve' }, { role: 'owner', actor: 'owner@example.com' });
  ok(ownerApprove.ok && ownerApprove.plan.status === 'active', '数据所有者可审批团队提交的计划', ownerApprove.plan && ownerApprove.plan.status);
  const otherMission = missionSvc.getMission('somebody-else@example.com');
  ok(otherMission.ok && otherMission.plan === null && otherMission.history.length === 0, '任务计划按 owner 严格隔离', otherMission.history);

  const disk = fs.existsSync(path.join(DATA, 'growth.json')) ? JSON.parse(fs.readFileSync(path.join(DATA, 'growth.json'), 'utf8')) : null;
  ok(disk && disk.signals.length >= 1 && disk.recipes.length >= 1 && disk.events.length >= 6 && disk.missionPlans.length >= 3 && disk.missionDaily.length >= 1 && disk.missionApprovals.length >= 2, '增长数据与营收计划真实落盘', path.join(DATA, 'growth.json'));

  console.log(`\n增长工作台 API：${pass} 通过 / ${fail} 失败（共 ${pass + fail} 项）\n`);
  server.close(); process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); try { server.close(); } catch {} process.exit(1); });
