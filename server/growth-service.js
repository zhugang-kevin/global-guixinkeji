// growth-service.js — 增长工作台的 owner 隔离持久化与业务编排
"use strict";
const store = require('./store');
const pii = require('./pii-crypto');
const core = require('./growth-core');
const mission = require('./growth-mission');
const flow = require('./flow-service');
const FILE = 'growth.json';
function empty() { return { signals: [], recipes: [], publishes: [], events: [], inquiries: [], experiments: [], followups: [], economics: [], batches: [], missionPlans: [], missionDaily: [], missionApprovals: [] }; }
function load() {
  const d = Object.assign(empty(), store.load(FILE, empty(), { throwOnCorrupt: true }));
  d.inquiries = d.inquiries.map(({ contactEnc, ...q }) => contactEnc ? { ...q, ...pii.decryptJson(contactEnc) } : q);
  return d;
}
function save(d) {
  const inquiries = d.inquiries.map(({ buyer, text, ...q }) => ({ ...q, contactEnc: pii.encryptJson({ buyer, text }) }));
  store.save(FILE, { ...d, inquiries });
  return d;
}
function mine(list, owner) { return (list || []).filter((x) => x.owner === owner); }
function stamp(x, owner) { return Object.assign({}, x, { owner, createdAt: x.createdAt || new Date().toISOString() }); }

function analyze(owner, input) {
  const r = core.analyzeDemand(input);
  if (!r.ok) return r;
  const d = load();
  const fresh = r.signals.map((s) => stamp(s, owner));
  d.signals = d.signals.filter(x => x.owner !== owner).concat(mine(d.signals, owner).concat(fresh).slice(-300));
  save(d);
  return Object.assign({}, r, { signals: fresh });
}
function listSignals(owner) { return mine(load().signals, owner).slice().sort((a, b) => b.priority - a.priority); }

function createRecipe(owner, input) {
  const product = flow.getProduct(owner, input.productId);
  if (!product) return { ok: false, code: 'PRODUCT_NOT_FOUND', msg: '商品不存在或不属于当前账号' };
  const r = core.buildRecipe(Object.assign({}, input, { product }));
  if (!r.ok) return r;
  const rec = stamp(r.recipe, owner);
  const d = load(); d.recipes.push(rec); save(d);
  return { ok: true, recipe: rec };
}
function listRecipes(owner) { return mine(load().recipes, owner).slice().reverse(); }

function publish(owner, input) {
  const d = load();
  const rec = mine(d.recipes, owner).find((x) => x.id === input.recipeId);
  if (!rec) return { ok: false, code: 'RECIPE_NOT_FOUND', msg: '内容配方不存在或不属于当前账号' };
  const status = String(input.status || 'published');
  if (!['draft', 'ready', 'published', 'failed'].includes(status)) return { ok: false, code: 'PUBLISH_STATUS_INVALID', msg: '发布状态不支持' };
  if (status === 'published' && !String(input.url || '').trim()) return { ok: false, code: 'PUBLISH_URL_REQUIRED', msg: '标记已发布必须提供链接或发布凭证' };
  const task = stamp({ id: 'pub-' + Date.now().toString(36), recipeId: rec.id, productId: rec.productId, channel: rec.channel, status, url: String(input.url || '').slice(0, 500), note: String(input.note || '').slice(0, 500), publishedAt: status === 'published' ? new Date().toISOString() : null }, owner);
  d.publishes.push(task);
  if (status === 'published') rec.status = 'published';
  save(d);
  return { ok: true, task };
}
function listPublishes(owner) { return mine(load().publishes, owner).slice().reverse(); }

function addEvent(owner, input) {
  const type = String(input.type || '');
  if (!['impression', 'click', 'inquiry', 'quote', 'accepted', 'order'].includes(type)) return { ok: false, code: 'EVENT_TYPE_INVALID', msg: '事件类型不支持' };
  const ev = stamp({ id: 'evt-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 5), productId: input.productId || null, recipeId: input.recipeId || null, inquiryId: input.inquiryId || null, type, value: Number(input.value) || 1, source: String(input.source || 'manual').slice(0, 80), quoteId: input.quoteId || null, at: input.at || new Date().toISOString() }, owner);
  const d = load(); d.events.push(ev); save(d);
  return { ok: true, event: ev };
}
function listEvents(owner) { return mine(load().events, owner).slice(-500); }
function funnel(owner, productId) { return core.effectFunnel(mine(load().events, owner).filter((e) => !productId || e.productId === productId)); }

function addInquiry(owner, input) {
  const text = String(input.text || '').trim();
  if (!text) return { ok: false, code: 'INQUIRY_TEXT_REQUIRED', msg: '询盘内容不能为空' };
  const key = core.inquiryKey(input);
  const d = load();
  const exist = mine(d.inquiries, owner).find((q) => q.key === key && q.status === 'open');
  if (exist) return { ok: true, inquiry: exist, deduped: true };
  const hours = Number(input.dueHours) > 0 ? Number(input.dueHours) : 4;
  const rec = stamp({ id: 'inq-' + require('crypto').randomUUID(), key, productId: input.productId || null, buyer: String(input.buyer || '').slice(0, 254), text: text.slice(0, 2000), source: String(input.source || 'manual').slice(0, 80), status: 'open', assignee: String(input.assignee || owner), dueAt: new Date(Date.now() + hours * 3600 * 1000).toISOString(), next: '待回复' }, owner);
  d.inquiries.push(rec); save(d);
  addEvent(owner, { type: 'inquiry', productId: rec.productId, inquiryId: rec.id, source: 'system:inquiry', at: rec.createdAt });
  return { ok: true, inquiry: rec, deduped: false };
}
function listInquiries(owner) { return mine(load().inquiries, owner).slice().reverse().map((q) => Object.assign({}, q, core.inquiryTask(q))); }
function updateInquiry(owner, id, input) {
  const d = load();
  const q = mine(d.inquiries, owner).find((x) => x.id === id);
  if (!q) return { ok: false, code: 'INQUIRY_NOT_FOUND', msg: '询盘不存在或不属于当前账号' };
  if (input.status && !['open', 'replied', 'quoted', 'closed'].includes(input.status)) return { ok: false, code: 'INQUIRY_STATUS_INVALID', msg: '询盘状态不支持' };
  if (input.assignee !== undefined) q.assignee = String(input.assignee || '');
  if (input.status) q.status = input.status;
  if (input.next !== undefined) q.next = String(input.next || '');
  q.updatedAt = new Date().toISOString();
  save(d);
  return { ok: true, inquiry: Object.assign({}, q, core.inquiryTask(q)) };
}

function createExperiment(owner, input) {
  const variants = Array.isArray(input.variants) ? input.variants.filter((v) => v && v.recipeId && v.label) : [];
  if (variants.length < 2) return { ok: false, code: 'EXPERIMENT_VARIANTS_REQUIRED', msg: '至少两个版本才能做实验' };
  const rec = stamp({ id: 'exp-' + Date.now().toString(36), productId: input.productId || null, name: String(input.name || '内容实验').slice(0, 120), variants: variants.map((v, i) => ({ id: v.id || ('v' + (i + 1)), label: String(v.label).slice(0, 80), recipeId: v.recipeId })), status: 'running' }, owner);
  const d = load(); d.experiments.push(rec); save(d);
  return { ok: true, experiment: rec };
}
function listExperiments(owner) { return mine(load().experiments, owner).slice().reverse(); }
function experimentSummary(owner, id) {
  const exp = mine(load().experiments, owner).find((x) => x.id === id);
  if (!exp) return { ok: false, code: 'EXPERIMENT_NOT_FOUND', msg: '实验不存在或不属于当前账号' };
  return Object.assign({ ok: true, experiment: exp }, core.experimentSummary(exp, mine(load().events, owner)));
}

function createFollowup(owner, input) {
  if (!input.reason) return { ok: false, code: 'FOLLOWUP_REASON_REQUIRED', msg: '回访必须有原因' };
  const dueAt = input.dueAt ? new Date(input.dueAt).toISOString() : new Date(Date.now() + 7 * 86400000).toISOString();
  const rec = stamp({ id: 'fu-' + Date.now().toString(36), inquiryId: input.inquiryId || null, productId: input.productId || null, reason: String(input.reason).slice(0, 200), note: String(input.note || '').slice(0, 1000), assignee: String(input.assignee || owner), dueAt, status: 'open' }, owner);
  const d = load(); d.followups.push(rec); save(d);
  return { ok: true, followup: Object.assign({}, rec, core.followupTask(rec)) };
}
function listFollowups(owner) { return mine(load().followups, owner).slice().reverse().map((x) => Object.assign({}, x, core.followupTask(x))); }
function updateFollowup(owner, id, input) {
  const d = load(); const f = mine(d.followups, owner).find((x) => x.id === id);
  if (!f) return { ok: false, code: 'FOLLOWUP_NOT_FOUND', msg: '回访任务不存在或不属于当前账号' };
  if (input.status && !['open', 'done', 'skipped'].includes(input.status)) return { ok: false, code: 'FOLLOWUP_STATUS_INVALID', msg: '回访状态不支持' };
  if (input.status) f.status = input.status;
  if (input.note !== undefined) f.note = String(input.note || '').slice(0, 1000);
  f.updatedAt = new Date().toISOString(); save(d);
  return { ok: true, followup: Object.assign({}, f, core.followupTask(f)) };
}

function addEconomics(owner, input) {
  const r = core.unitEconomics(input);
  if (!r.ok) return r;
  const rec = stamp(Object.assign({ id: 'eco-' + Date.now().toString(36) }, r), owner);
  const d = load(); d.economics.push(rec); save(d);
  return { ok: true, economics: rec };
}
function listEconomics(owner) { return mine(load().economics, owner).slice().reverse(); }

function createBatch(owner, input) {
  const companies = Array.isArray(input.companies) ? input.companies : [];
  const tasks = Array.isArray(input.tasks) ? input.tasks : [];
  if (!companies.length || !tasks.length) return { ok: false, code: 'BATCH_EMPTY', msg: '服务批次至少需要企业和任务' };
  const rec = stamp({ id: 'bat-' + Date.now().toString(36), name: String(input.name || '服务批次').slice(0, 120), companies: companies.map((c) => String(c).slice(0, 120)), tasks: tasks.map((t, i) => ({ id: t.id || ('t' + (i + 1)), company: t.company || '', title: String(t.title || '服务任务').slice(0, 160), accepted: false })) }, owner);
  const d = load(); d.batches.push(rec); save(d);
  return { ok: true, batch: rec, summary: core.batchSummary(rec) };
}
function listBatches(owner) { return mine(load().batches, owner).slice().reverse().map((b) => Object.assign({}, b, { summary: core.batchSummary(b) })); }
function acceptBatchTask(owner, batchId, taskId, accepted) {
  const d = load(); const b = mine(d.batches, owner).find((x) => x.id === batchId);
  if (!b) return { ok: false, code: 'BATCH_NOT_FOUND', msg: '批次不存在或不属于当前账号' };
  const t = (b.tasks || []).find((x) => x.id === taskId);
  if (!t) return { ok: false, code: 'BATCH_TASK_NOT_FOUND', msg: '任务不存在' };
  t.accepted = accepted === true; t.acceptedAt = t.accepted ? new Date().toISOString() : null; save(d);
  return { ok: true, batch: b, summary: core.batchSummary(b) };
}

function today(owner) {
  const qs = listInquiries(owner);
  const quotes = flow.listQuotes(owner);
  const now = Date.now();
  const expiring = quotes.filter((q) => q.status === 'READY' && q.validUntil && Date.parse(q.validUntil) > now && Date.parse(q.validUntil) - now < 3 * 86400000).map((q) => ({ quoteId: q.quoteId, productId: q.productId, validUntil: q.validUntil }));
  return {
    ok: true,
    overdue_inquiries: qs.filter((q) => q.overdue),
    open_inquiries: qs.filter((q) => q.status === 'open'),
    expiring_quotes: expiring,
    top_signals: listSignals(owner).slice(0, 5),
    draft_recipes: listRecipes(owner).filter((r) => r.status === 'draft').slice(0, 5),
    note: '只基于本系统已导入的数据；没有数据的项显示为空，不编造机会。'
  };
}

function getMission(owner, opts) {
  const d = load();
  const plans = mine(d.missionPlans, owner).slice().sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  const active = plans.find((p) => p.status === 'active') || null;
  const pending = plans.find((p) => p.status === 'pending_approval') || null;
  const plan = active || pending || plans[0] || null;
  const allDaily = plan ? mine(d.missionDaily, owner).filter((x) => x.planId === plan.id).sort((a, b) => String(a.date).localeCompare(String(b.date))) : [];
  const approvals = mine(d.missionApprovals, owner).slice().sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  return {
    ok: true,
    plan,
    metrics: plan ? mission.metrics(plan) : null,
    dashboard: plan ? mission.dashboard(plan, allDaily, opts && opts.today) : null,
    daily: allDaily.slice(-90),
    pending_plan: active ? pending : null,
    history: plans.slice(0, 12).map((p) => ({ id: p.id, name: p.name, status: p.status, startDate: p.startDate, days: p.days, targetRevenue: p.targetRevenue, proposedBy: p.proposedBy, approvedBy: p.approvedBy, createdAt: p.createdAt })),
    approvals: approvals.slice(0, 20),
    note: plan ? '计划与看板按当前账号数据计算；没有实际录入的日期不补零冒充。' : '还没有营收任务计划；先设定目标、客单价、转化率与成本假设。'
  };
}

function saveMissionPlan(owner, input, ctx) {
  const r = mission.sanitizePlan(input);
  if (!r.ok) return r;
  const m = mission.metrics(r.plan);
  const c = ctx || {};
  const role = String(c.role || 'owner');
  const actor = String(c.actor || owner);
  const canApprove = role === 'owner' || role === 'admin';
  const needsApproval = m.warnings.length > 0 || !canApprove;
  const now = new Date().toISOString();
  const d = load();
  const existing = mine(d.missionPlans, owner);
  if (!needsApproval) {
    for (const p of existing) if (p.status === 'active' || p.status === 'pending_approval') p.status = 'archived';
  }
  const rec = stamp({
    id: 'mp-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 5),
    ...r.plan,
    status: needsApproval ? 'pending_approval' : 'active',
    proposedBy: actor,
    approvedBy: needsApproval ? null : actor,
    approvedAt: needsApproval ? null : now,
    warnings: m.warnings.map((w) => w.code),
    note: String(input.note || '').slice(0, 500)
  }, owner);
  const row = Object.assign({}, rec);
  d.missionPlans = (d.missionPlans || []).concat([row]);
  let approval = null;
  if (needsApproval) {
    approval = stamp({
      id: 'map-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 4),
      planId: row.id,
      type: 'mission_plan',
      status: 'pending',
      requestedBy: actor,
      reason: m.warnings.length ? m.warnings.map((w) => w.msg).join('；') : '非所有者提交计划，需要数据所有者审批'
    }, owner);
    d.missionApprovals = (d.missionApprovals || []).concat([approval]);
  }
  save(d);
  return { ok: true, plan: row, metrics: m, needsApproval, approval };
}

function decideMissionPlan(owner, input, ctx) {
  const c = ctx || {};
  const role = String(c.role || 'owner');
  if (role !== 'owner' && role !== 'admin') return { ok: false, code: 'FORBIDDEN', status: 403, msg: '只有数据所有者或管理员可以审批营收计划与预算' };
  const decision = String(input.decision || '');
  if (!['approve', 'reject'].includes(decision)) return { ok: false, code: 'MISSION_DECISION_INVALID', msg: '审批结论必须是 approve 或 reject' };
  const d = load();
  const plan = mine(d.missionPlans, owner).find((p) => p.id === input.planId);
  if (!plan) return { ok: false, code: 'MISSION_PLAN_NOT_FOUND', msg: '营收计划不存在或不属于当前账号' };
  if (plan.status !== 'pending_approval') return { ok: false, code: 'MISSION_PLAN_NOT_PENDING', msg: '只有待审批计划可以审批' };
  const actor = String(c.actor || owner);
  const now = new Date().toISOString();
  if (decision === 'approve') {
    for (const p of mine(d.missionPlans, owner)) {
      if (p.id !== plan.id && (p.status === 'active' || p.status === 'pending_approval')) p.status = 'archived';
    }
    plan.status = 'active';
    plan.approvedBy = actor;
    plan.approvedAt = now;
  } else {
    plan.status = 'rejected';
    plan.rejectedBy = actor;
    plan.rejectedAt = now;
  }
  plan.decisionNote = String(input.note || '').slice(0, 500);
  for (const ap of mine(d.missionApprovals, owner)) {
    if (ap.planId === plan.id && ap.status === 'pending') {
      ap.status = decision === 'approve' ? 'approved' : 'rejected';
      ap.decidedBy = actor;
      ap.decidedAt = now;
      ap.decisionNote = plan.decisionNote;
    }
  }
  save(d);
  return { ok: true, plan, decision };
}

function recordMissionDaily(owner, input, ctx) {
  const d = load();
  const plans = mine(d.missionPlans, owner).slice().sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  const active = plans.find((p) => p.status === 'active') || null;
  if (!active) {
    const pending = plans.find((p) => p.status === 'pending_approval');
    return { ok: false, code: pending ? 'MISSION_PLAN_NOT_ACTIVE' : 'MISSION_PLAN_REQUIRED', msg: pending ? '营收计划还在待审批，批准后才能录入实际数据' : '请先创建并激活营收任务计划' };
  }
  const date = String(input.date || '');
  if (!mission.sanitizePlanDate(date)) return { ok: false, code: 'MISSION_DATE_INVALID', msg: '日期格式必须是 YYYY-MM-DD' };
  const n = (v) => { const x = Number(v); return Number.isFinite(x) && x >= 0 ? x : null; };
  const visits = n(input.visits), orders = n(input.orders), revenue = n(input.revenue), adSpend = n(input.adSpend);
  if (![visits, orders, revenue, adSpend].every((v) => v !== null)) return { ok: false, code: 'MISSION_DAILY_INVALID', msg: '访问、订单、营收、广告花费必须是非负数字' };
  if (!Number.isInteger(visits) || !Number.isInteger(orders)) return { ok: false, code: 'MISSION_DAILY_INVALID', msg: '访问与订单数必须是整数' };
  if (orders > visits) return { ok: false, code: 'MISSION_DAILY_INVALID', msg: '订单数不能大于访问数' };
  const actor = String((ctx && ctx.actor) || owner);
  const now = new Date().toISOString();
  const allDaily = mine(d.missionDaily, owner);
  const existing = allDaily.find((x) => x.planId === active.id && x.date === date);
  let entry;
  if (existing) {
    existing.visits = visits; existing.orders = orders; existing.revenue = Math.round(revenue * 100) / 100;
    existing.adSpend = Math.round(adSpend * 100) / 100; existing.note = String(input.note || '').slice(0, 500);
    existing.updatedBy = actor; existing.updatedAt = now;
    entry = existing;
  } else {
    entry = stamp({
      id: 'md-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 5),
      planId: active.id, date, visits, orders,
      revenue: Math.round(revenue * 100) / 100, adSpend: Math.round(adSpend * 100) / 100,
      note: String(input.note || '').slice(0, 500), enteredBy: actor
    }, owner);
    d.missionDaily = (d.missionDaily || []).concat([entry]);
  }
  save(d);
  const rows = d.missionDaily ? mine(d.missionDaily, owner).filter((x) => x.planId === active.id).sort((a, b) => String(a.date).localeCompare(String(b.date))) : [];
  return { ok: true, entry, dashboard: mission.dashboard(active, rows) };
}

module.exports = { analyze, listSignals, createRecipe, listRecipes, publish, listPublishes, addEvent, listEvents, funnel, addInquiry, listInquiries, updateInquiry, createExperiment, listExperiments, experimentSummary, createFollowup, listFollowups, updateFollowup, addEconomics, listEconomics, createBatch, listBatches, acceptBatchTask, today, getMission, saveMissionPlan, decideMissionPlan, recordMissionDaily };
