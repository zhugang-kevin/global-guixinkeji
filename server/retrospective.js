'use strict';
/* 经营复盘方向：只根据平台真实记录指出本期该看什么、缺什么、下一步做什么。
   没有数据就明确标 missing，不编造结论。 */
const crypto = require('crypto');
const store = require('./store');
const storeCore = require('./store-core');
const listing = require('./listing-core');
const merchantLanding = require('./merchant-landing');
const contentDistribution = require('./content-distribution');
const growth = require('./growth-service');
const nodes = require('./ecosystem-nodes');
const settlement = require('./settlement-core');
const logistics = require('./logistics-core');
const customs = require('./customs-core');
const shopifyDelivery = require('./shopify-delivery-core');
const readiness = require('./product-readiness');

const FILE = 'retrospectives.json';
const SECTION_KEYS = ['goal', 'products', 'content', 'orders', 'fulfillment'];
const PERIOD_TYPES = ['week', 'month', 'custom'];
const MAX_SUMMARY = 2000;
const MAX_NOTE = 1500;

function loadAll() { const a = store.load(FILE, [], { throwOnCorrupt: true }); return Array.isArray(a) ? a : []; }
function saveAll(a) { store.save(FILE, a); }
function now() { return new Date().toISOString(); }
function clean(v) { return String(v == null ? '' : v).trim(); }
function fmtDate(d) { return d.toISOString().slice(0, 10); }
function isDate(s) { return /^\d{4}-\d{2}-\d{2}$/.test(String(s || '')) && Number.isFinite(Date.parse(s)) && fmtDate(new Date(s)) === s; }

function list(owner) {
  if (!owner) return [];
  return loadAll().filter(x => x.owner === owner).slice().reverse();
}

function defaultPeriod(periodType) {
  const end = new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), new Date().getUTCDate()));
  const start = new Date(end);
  if (periodType === 'month') start.setUTCDate(1);
  else {
    const dow = (end.getUTCDay() + 6) % 7;
    start.setUTCDate(end.getUTCDate() - dow);
  }
  return { periodStart: fmtDate(start), periodEnd: fmtDate(end) };
}

function periodOf(b) {
  const periodType = b.periodType || 'week';
  let periodStart = clean(b.periodStart), periodEnd = clean(b.periodEnd);
  if (!periodStart && !periodEnd && periodType !== 'custom') {
    ({ periodStart, periodEnd } = defaultPeriod(periodType));
  }
  if (!PERIOD_TYPES.includes(periodType) || !isDate(periodStart) || !isDate(periodEnd) || periodStart > periodEnd ||
      periodStart < '0002-01-01' || Date.parse(periodEnd) - Date.parse(periodStart) > 365 * 86400000) {
    return { ok: false, code: 'RETROSPECTIVE_PERIOD_INVALID', status: 400, msg: '请选择本周、本月或有效的起止日期，最多 366 天。' };
  }
  const days = 1 + (Date.parse(periodEnd) - Date.parse(periodStart)) / 86400000;
  const before = n => fmtDate(new Date(Date.parse(periodStart) - n * 86400000));
  return { ok: true, periodType, periodStart, periodEnd, days, previousStart: before(days), previousEnd: before(1) };
}

function goalSection(owner, period) {
  const mission = growth.getMission(owner, { allDates: true });
  const { plan } = mission;
  const base = { key: 'goal', title: '目标与结果' };
  if (!plan) return {
    ...base, status: 'missing', evidence: ['还没有创建 30 天营收任务计划'],
    question: '先确定本期营收目标，再记录实际访问、订单和营收。',
    next: { label: '去制定 30 天任务', view: 'growth' }, metrics: { hasPlan: false }
  };
  // 仅对当前计划的日记录求和，不把全计划看板、预测利润或缺失日期当作本期实绩。
  const rows = mission.daily || [];
  function summarize(from, to) {
    const selected = rows.filter(x => isDate(x.date) && x.date >= from && x.date <= to);
    const total = key => selected.length ? Math.round(selected.reduce((n, x) => n + Number(x[key]), 0) * 100) / 100 : null;
    return { daysRecorded: selected.length, visits: total('visits'), orders: total('orders'), revenue: total('revenue'), adSpend: total('adSpend') };
  }
  const current = summarize(period.periodStart, period.periodEnd);
  const previous = summarize(period.previousStart, period.previousEnd);
  const complete = current.daysRecorded === period.days;
  const revenueDelta = complete && previous.daysRecorded === period.days ? Math.round((current.revenue - previous.revenue) * 100) / 100 : null;
  const rates = mission.metrics || {};
  const round = n => Math.round(n * 100) / 100;
  const planStart = Date.parse(plan.startDate);
  const planEnd = planStart + (plan.days - 1) * 86400000;
  const withinPlan = Date.parse(period.periodStart) >= planStart && Date.parse(period.periodEnd) <= planEnd;
  const targetRevenue = withinPlan && plan.days > 0 ? round(plan.targetRevenue * period.days / plan.days) : null;
  const pacePct = complete && targetRevenue > 0 ? round(current.revenue * 100 / targetRevenue) : null;
  const estimatedContribution = current.daysRecorded && Number.isFinite(rates.contributionRatePct)
    ? round(current.revenue * rates.contributionRatePct / 100 - current.adSpend) : null;
  const overBudget = current.orders > 0 && Number.isFinite(rates.maxCacPerOrder) && current.adSpend / current.orders > rates.maxCacPerOrder;
  const metrics = { hasPlan: true, planStatus: plan.status, currency: 'USD', ...current, previous, revenueDelta,
    targetRevenue, pacePct, estimatedContribution, overBudget };
  const evidence = ['当前计划 · 本期已录 ' + current.daysRecorded + '/' + period.days + ' 天'];
  if (current.daysRecorded) {
    evidence.push('已录营收 $' + current.revenue + '，访问 ' + current.visits + '，订单 ' + current.orders + '，广告费 $' + current.adSpend);
    if (current.visits > 0) evidence.push('每百次访问订单数 ' + (100 * current.orders / current.visits).toFixed(2) + '（不是购买会话转化率）');
  }
  if (estimatedContribution !== null) evidence.push('按计划毛利和变动成本估算，已录日期扣广告后贡献 $' + estimatedContribution + '（不是净利润）');
  if (pacePct !== null) evidence.push('本期按天分摊目标 $' + targetRevenue + '，完成 ' + pacePct + '%');
  if (overBudget) evidence.push('已录单均广告费超过计划允许的单均投入');
  evidence.push(revenueDelta === null ? '两期未录全，不比较营收变化' : '比上个等长周期营收变化 ' + (revenueDelta > 0 ? '+' : '') + '$' + revenueDelta);
  let status = 'ok', label = '查看 30 天任务', question = '哪些动作带来了订单，下一期如何复验？';
  if (plan.status !== 'active') {
    status = 'warning'; label = '去核对计划'; question = '计划尚未生效，请先核对计划状态。';
  } else if (estimatedContribution < 0 || overBudget || (current.daysRecorded && current.adSpend > current.revenue)) {
    status = 'critical'; label = '去核对投入'; question = '先核对归因、货款和履约成本，再决定是否继续投放。';
  } else if (!complete) {
    status = 'warning'; label = '去录入每日数据'; question = '先补齐缺少的日记录，再判断经营变化。没有投放时广告费填 0。';
  } else if (current.visits > 0 && !current.orders) {
    status = 'warning'; label = '去检查商品页'; question = '有访问但没有订单。先检查主图、运费说明与结账路径。';
  } else if (pacePct !== null && pacePct < 85) {
    status = 'warning'; label = '核对目标差距'; question = '低于本期分摊目标的 85%。先比较访问、订单量和客单价，找出差距最大的环节。';
  } else if (revenueDelta < 0) {
    status = 'warning'; label = '对比经营记录'; question = current.visits < previous.visits ?
      '营收和访问同时下降。先核对流量来源和内容链接。' : '营收下降。对比两期订单量、客单价及退款原因。';
  }
  return { ...base, status, evidence, question, next: { label, view: label === '去检查商品页' ? 'listings' : 'growth' }, metrics };
}

function buildFocus(owner, period = periodOf({})) {
  const sections = [goalSection(owner, period)];

  // 2. 商品与页面
  const stores = storeCore.list(owner);
  const listings = listing.list(owner);
  const landings = merchantLanding.list(owner);
  const listingChecks = listings.map(L => readiness.listingCheck(L));
  const landingChecks = landings.map(P => readiness.landingCheck(P));
  const incompleteListings = listingChecks.filter(x => x.score < 100).length;
  const draftLandings = landingChecks.filter(p => p.score < 100).length;
  const pEv = ['店铺 ' + stores.length + ' 家，商品 ' + listings.length + ' 个，落地页 ' + landings.length + ' 个'];
  if (!stores.length && !listings.length && !landings.length) {
    sections.push({
      key: 'products', title: '商品与页面', status: 'missing', evidence: pEv,
      question: '先有可卖的商品，还是先补落地页？',
      next: { label: '先开通店铺', view: 'stores' },
      metrics: { stores: 0, listings: 0, landings: 0, incompleteListings: 0, draftLandings: 0 }
    });
  } else {
    const pMetrics = { stores: stores.length, listings: listings.length, landings: landings.length, incompleteListings, draftLandings };
    if (!listings.length) {
      sections.push({
        key: 'products', title: '商品与页面', status: 'warning', evidence: pEv.concat('还没有商品记录'),
        question: '首发要上哪几款商品？资料、图片、价格和搜索信息是否齐全？',
        next: { label: '去添加商品', view: 'listings' }, metrics: pMetrics
      });
    } else if (incompleteListings > 0 || draftLandings > 0 || !landings.length) {
      const ev2 = pEv.slice();
      if (incompleteListings > 0) ev2.push(incompleteListings + ' 个商品资料还不完整');
      if (!landings.length) ev2.push('还没有落地页');
      if (draftLandings > 0) ev2.push(draftLandings + ' 个落地页待完善或确认发布');
      sections.push({
        key: 'products', title: '商品与页面', status: 'warning', evidence: ev2,
        question: '先补哪一个商品的资料或页面？补完后能否达到可发布标准？',
        next: { label: incompleteListings > 0 ? '去完善商品' : '去完善落地页', view: incompleteListings > 0 ? 'listings' : 'landing' },
        metrics: pMetrics
      });
    } else {
      sections.push({
        key: 'products', title: '商品与页面', status: 'ok',
        evidence: pEv.concat('商品资料与已建页面均已达到检查要求'),
        question: '现有商品里，哪一个最值得继续加内容、加图片或做测试？',
        next: { label: '查看商品', view: 'listings' }, metrics: pMetrics
      });
    }
  }

  // 3. 内容与渠道
  const dists = contentDistribution.list(owner);
  const distChecks = dists.map(d => readiness.distributionCheck(d));
  const incompleteDists = distChecks.filter(x => x.score < 100).length;
  if (!dists.length) {
    sections.push({
      key: 'content', title: '内容与渠道', status: 'missing',
      evidence: ['还没有内容分发记录'],
      question: '本期准备把哪一篇内容发到哪些渠道？目标客户会在哪个渠道看到？',
      next: { label: '去创建内容分发', view: 'distribution' },
      metrics: { distributions: 0, incompleteDists: 0 }
    });
  } else {
    const cMetrics = { distributions: dists.length, incompleteDists };
    if (incompleteDists > 0) {
      sections.push({
        key: 'content', title: '内容与渠道', status: 'warning',
        evidence: ['内容分发记录 ' + dists.length + ' 条，其中 ' + incompleteDists + ' 条还没补齐链接、排期或发布记录'],
        question: '哪些内容已经发出？发出去的内容有没有带来访问或询盘？',
        next: { label: '去完善内容分发', view: 'distribution' }, metrics: cMetrics
      });
    } else {
      sections.push({
        key: 'content', title: '内容与渠道', status: 'ok',
        evidence: ['内容分发记录 ' + dists.length + ' 条，均已补齐文案、链接和发布记录'],
        question: '哪类内容带来的反馈最好？下周是否继续放大？',
        next: { label: '查看内容分发', view: 'distribution' }, metrics: cMetrics
      });
    }
  }

  // 4. 订单与回款
  const orders = nodes.listOrders(owner).filter(o => {
    const date = clean(o.createdAt).slice(0, 10);
    return isDate(date) && date >= period.periodStart && date <= period.periodEnd;
  });
  const settlements = settlement.list(owner);
  const activeOrders = orders.filter(o => o.status !== 'cancelled');
  const pair = r => JSON.stringify([r.storeId || '', r.orderNo]);
  const written = new Set(settlements.filter(s => s.orderNo).map(pair));
  const reconciled = new Set(settlements.filter(s => s.orderNo && s.status === 'reconciled').map(pair));
  const unwritten = activeOrders.filter(o => !written.has(pair(o)));
  const pending = activeOrders.filter(o => written.has(pair(o)) && !reconciled.has(pair(o)));
  const refunds = orders.filter(o => o.refundStatus === 'partial' || o.refundStatus === 'full' || Number(o.refundedAmount) > 0);
  if (!orders.length) {
    sections.push({
      key: 'orders', title: '订单与回款', status: 'missing',
      evidence: ['本期没有新增订单台账记录，不代表店铺没有成交'],
      question: '是没有流量、没有询盘，还是有询盘但没成交？卡在哪一步？',
      next: { label: '去店铺与订单', view: 'stores' },
      metrics: { orders: 0, activeOrders: 0, unwrittenSettlements: 0, pendingSettlements: 0, refunds: 0 }
    });
  } else {
    const oMetrics = { orders: orders.length, activeOrders: activeOrders.length, unwrittenSettlements: unwritten.length, pendingSettlements: pending.length, refunds: refunds.length };
    const oEv = ['本期新增订单记录 ' + orders.length + ' 笔（不含取消 ' + activeOrders.length + ' 笔），已回写结算 ' + (activeOrders.length - unwritten.length) + ' 笔'];
    if (refunds.length) oEv.push('有 ' + refunds.length + ' 笔退款或部分退款');
    if (pending.length) oEv.push('有 ' + pending.length + ' 笔已登记但仍待对账');
    if (unwritten.length || pending.length) {
      sections.push({
        key: 'orders', title: '订单与回款', status: 'warning',
        evidence: unwritten.length ? oEv.concat('有 ' + unwritten.length + ' 笔订单尚未回写结算') : oEv,
        question: '按店铺和订单号逐笔核对，待对账的不视为已回款。',
        next: { label: '去处理结算', view: 'settlement' }, metrics: oMetrics
      });
    } else if (refunds.length) {
      sections.push({
        key: 'orders', title: '订单与回款', status: 'warning', evidence: oEv,
        question: '退款原因是什么？是商品描述、物流还是质量问题？',
        next: { label: '查看订单', view: 'stores' }, metrics: oMetrics
      });
    } else {
      sections.push({
        key: 'orders', title: '订单与回款', status: 'ok',
        evidence: oEv.concat('订单已全部回写结算，且没有退款记录'),
        question: '这一批订单来自哪个渠道和商品？能否复购或转介绍？',
        next: { label: '查看结算', view: 'settlement' }, metrics: oMetrics
      });
    }
  }

  // 5. 履约与风险
  const shipments = logistics.list(owner);
  const customsList = customs.list(owner);
  const deliveries = shopifyDelivery.list(owner);
  const exceptions = shipments.filter(s => s.status === 'exception').length;
  const pendingShipments = shipments.filter(s => s.status === 'created' || s.status === 'in_transit').length;
  const draftCustoms = customsList.filter(c => c.status === 'draft').length;
  const fMetrics = { shipments: shipments.length, pendingShipments, exceptions, customs: customsList.length, draftCustoms, deliveries: deliveries.length };
  if (!shipments.length && !customsList.length && !deliveries.length) {
    sections.push({
      key: 'fulfillment', title: '履约与风险', status: 'missing',
      evidence: ['还没有发货、报关或建店交付记录'],
      question: '有订单后怎么发货、怎么报关、谁负责异常处理？',
      next: { label: '去发货与物流', view: 'logistics' }, metrics: fMetrics
    });
  } else {
    const fEv = ['发货记录 ' + shipments.length + ' 单（待处理 ' + pendingShipments + '，异常 ' + exceptions + '），报关 ' + customsList.length + ' 票（草稿 ' + draftCustoms + '），建店交付 ' + deliveries.length + ' 个'];
    if (exceptions > 0 || draftCustoms > 0) {
      sections.push({
        key: 'fulfillment', title: '履约与风险', status: 'warning', evidence: fEv,
        question: '异常件和未提交报关单分别由谁处理、什么时候处理完？',
        next: { label: exceptions > 0 ? '去处理物流异常' : '去处理报关', view: exceptions > 0 ? 'logistics' : 'customs' }, metrics: fMetrics
      });
    } else {
      sections.push({
        key: 'fulfillment', title: '履约与风险', status: 'ok', evidence: fEv,
        question: '当前履约节奏能否支撑下一批订单？哪里最可能成为瓶颈？',
        next: { label: '查看履约记录', view: 'logistics' }, metrics: fMetrics
      });
    }
  }

  const rank = { critical: 0, warning: 1, missing: 2, ok: 3 };
  const focus = sections.filter(s => s.status !== 'ok').sort((a, b) => rank[a.status] - rank[b.status]).slice(0, 3);
  const first = focus[0] || sections[0];
  const nextChecks = {
    growth: first.status === 'critical' ? '逐项核对广告费、货款与履约，记录实际成本，并在下期复核单均投入和贡献变化。' :
      first.status === 'ok' ? '记录本期有效的获客动作，下期复查访问和订单变化。' :
        '补齐目标和每日记录，核对流量、订单量和客单价，下期比较目标完成率。',
    listings: '核对首个商品的原图、价格、运费说明及结账路径，下期检查资料缺项和订单变化。',
    stores: first.key === 'orders' ? '检查本期订单同步与退款记录，核对订单量和退款原因。' :
      '在我的店铺添加店铺并完成授权，回来核对连接状态。',
    landing: '补齐首个页面的资料与搜索信息，人工确认发布后检查公开链接。',
    distribution: '为一条内容选定渠道与排期，发布后回填链接，下次核对访问和询盘。',
    settlement: '按店铺逐笔核对订单和到账单，下期复查未登记和待对账笔数。',
    logistics: '核对待处理和异常运单，逐单记录处理结果，下期复查异常件数。',
    customs: '逐票检查报关资料，确认提交结果后再核对草稿数。'
  };
  return {
    ok: true, generatedAt: now(), period, sections, focus,
    suggestion: { key: first.key, text: nextChecks[first.next.view] || first.next.label + '，下次复盘核对「' + first.title + '」的变化。' }
  };
}

function getFocus(owner, input = {}) {
  if (!owner) return { ok: false, code: 'OWNER_REQUIRED', msg: '缺少商家账号' };
  const period = periodOf(input);
  return period.ok ? buildFocus(owner, period) : period;
}

function sanitizeSections(input) {
  const out = {};
  const src = input && typeof input === 'object' && !Array.isArray(input) ? input : {};
  let tooLong = false;
  for (const key of SECTION_KEYS) {
    const row = src[key] && typeof src[key] === 'object' ? src[key] : {};
    const note = clean(row.note);
    const nextAction = clean(row.nextAction);
    if (note.length > MAX_NOTE || nextAction.length > MAX_NOTE) tooLong = true;
    if (note || nextAction) out[key] = { note: note.slice(0, MAX_NOTE), nextAction: nextAction.slice(0, MAX_NOTE) };
  }
  return { sections: out, tooLong };
}

function save(owner, input) {
  if (!owner) return { ok: false, code: 'OWNER_REQUIRED', status: 400, msg: '缺少商家账号' };
  const b = input || {};
  const period = periodOf(b);
  if (!period.ok) return period;
  const { periodType, periodStart, periodEnd } = period;
  const summaryRaw = clean(b.summary);
  if (summaryRaw.length > MAX_SUMMARY) return { ok: false, code: 'RETROSPECTIVE_CONTENT_TOO_LONG', status: 400, msg: '复盘总结最多 ' + MAX_SUMMARY + ' 字' };
  const sanitized = sanitizeSections(b.sections);
  if (sanitized.tooLong) return { ok: false, code: 'RETROSPECTIVE_CONTENT_TOO_LONG', status: 400, msg: '单条复盘记录最多 ' + MAX_NOTE + ' 字' };
  const sections = sanitized.sections;
  const hasContent = !!summaryRaw || Object.keys(sections).some(k => sections[k].note || sections[k].nextAction);
  if (!hasContent) return { ok: false, code: 'RETROSPECTIVE_CONTENT_REQUIRED', status: 400, msg: '请至少写下一条复盘结论或下一步动作' };
  const focus = buildFocus(owner, period);
  const snapshot = {
    generatedAt: focus.generatedAt, period,
    sections: focus.sections.map(s => ({ key: s.key, title: s.title, status: s.status, evidence: s.evidence, metrics: s.metrics }))
  };
  const nextActions = Object.keys(sections).map(k => ({ key: k, text: sections[k].nextAction })).filter(x => x.text);
  const rec = {
    id: 'RTR-' + crypto.randomBytes(5).toString('hex'),
    owner, periodType, periodStart, periodEnd,
    summary: summaryRaw.slice(0, MAX_SUMMARY), sections, nextActions,
    snapshot, createdAt: now()
  };
  store.update(FILE, [], arr => { arr.push(rec); return arr; }, { throwOnCorrupt: true });
  return { ok: true, review: rec, note: '复盘已保存，并记录当时的真实数据快照。' };
}

function finish(owner, input) {
  const b = input || {};
  const result = clean(b.result);
  if (!result || result.length > MAX_NOTE) return { ok: false, code: 'INVALID', status: 400, msg: '请用 1–1500 字记录实际动作和观察结果' };
  return store.withFileLock(FILE, () => {
    const rows = loadAll();
    const review = rows.find(r => owner && r.owner === owner && r.id === b.reviewId);
    const action = review?.nextActions?.find(x => x.key === b.actionKey);
    if (!action) return { ok: false, code: 'NOT_FOUND', status: 404, msg: '没有找到这项复盘行动' };
    if (action.finishedAt) return { ok: false, code: 'INVALID', status: 409, msg: '这项行动已经复核，不能覆盖结果' };
    Object.assign(action, { result, finishedAt: now() });
    saveAll(rows);
    return { ok: true, review, note: '已记录实际结果。' };
  });
}

module.exports = { FILE, SECTION_KEYS, PERIOD_TYPES, list, getFocus, save, finish, buildFocus };
