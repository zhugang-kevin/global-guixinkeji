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

function loadAll() { const a = store.load(FILE, []); return Array.isArray(a) ? a : []; }
function saveAll(a) { store.save(FILE, a); }
function now() { return new Date().toISOString(); }
function clean(v) { return String(v == null ? '' : v).trim(); }
function fmtDate(d) { return d.toISOString().slice(0, 10); }
function isDate(s) { return /^\d{4}-\d{2}-\d{2}$/.test(String(s || '')) && Number.isFinite(Date.parse(String(s) + 'T00:00:00Z')); }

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

function safe(fn, fallback) { try { const v = fn(); return v === undefined || v === null ? fallback : v; } catch (e) { return fallback; } }

function buildFocus(owner) {
  const sections = [];

  // 1. 目标进度
  const mission = safe(() => growth.getMission(owner), {}) || {};
  const plan = mission.plan || null;
  if (!plan) {
    sections.push({
      key: 'goal', title: '目标与结果', status: 'missing',
      evidence: ['还没有创建 30 天营收任务计划'],
      question: '本期要做到多少营收？现有商品、客单价和转化率能支撑吗？',
      next: { label: '去制定 30 天任务', view: 'growth' },
      metrics: { hasPlan: false }
    });
  } else {
    const d = mission.dashboard || {};
    const actual = d.actual || {};
    const metrics = {
      hasPlan: true, planStatus: plan.status, targetRevenue: plan.targetRevenue,
      revenue: actual.revenue || 0, orders: actual.orders || 0, visits: actual.visits || 0,
      adSpend: actual.adSpend || 0, daysRecorded: actual.daysRecorded || 0,
      pacePct: d.pacePct === undefined ? null : d.pacePct, status: d.status || 'no_data'
    };
    const ev = [
      '已录 ' + (metrics.daysRecorded || 0) + ' 天实际数据，累计营收 ' + metrics.revenue + '，订单 ' + metrics.orders + ' 笔'
    ];
    if (!metrics.daysRecorded) {
      sections.push({
        key: 'goal', title: '目标与结果', status: 'warning',
        evidence: ev.concat('计划已建立，但还没有录入每日实际数据'),
        question: '每天的真实访问、订单、营收和广告花费是否都记录了？',
        next: { label: '去录入每日数据', view: 'growth' }, metrics
      });
    } else if (d.status === 'at_risk') {
      sections.push({
        key: 'goal', title: '目标与结果', status: 'critical',
        evidence: ev.concat((d.alerts || []).map(a => a.msg)),
        question: '为什么贡献为负或获客成本超过上限？先收紧哪一项？',
        next: { label: '去处理风险', view: 'growth' }, metrics
      });
    } else if (d.status === 'behind') {
      sections.push({
        key: 'goal', title: '目标与结果', status: 'warning',
        evidence: ev.concat('当前营收进度 ' + metrics.pacePct + '%，低于时间进度目标的 85%'),
        question: '差距主要来自流量、转化率还是客单价？本周先改哪一个？',
        next: { label: '去看经营看板', view: 'growth' }, metrics
      });
    } else {
      sections.push({
        key: 'goal', title: '目标与结果', status: 'ok',
        evidence: ev.concat('当前进度 ' + metrics.pacePct + '%，仍在正常节奏'),
        question: '哪些动作有效、可以放大？哪些动作可以砍掉？',
        next: { label: '查看 30 天任务', view: 'growth' }, metrics
      });
    }
  }

  // 2. 商品与页面
  const stores = safe(() => storeCore.list(owner), []);
  const listings = safe(() => listing.list(owner), []);
  const landings = safe(() => merchantLanding.list(owner), []);
  const listingChecks = listings.map(L => readiness.listingCheck(L));
  const landingChecks = landings.map(P => readiness.landingCheck(P));
  const incompleteListings = listingChecks.filter(x => x.score < 100).length;
  const draftLandings = landings.filter(p => p.status !== 'published').length;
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
    } else if (incompleteListings > 0 || draftLandings > 0) {
      const ev2 = pEv.slice();
      if (incompleteListings > 0) ev2.push(incompleteListings + ' 个商品资料还不完整');
      if (draftLandings > 0) ev2.push(draftLandings + ' 个落地页还没发布');
      sections.push({
        key: 'products', title: '商品与页面', status: 'warning', evidence: ev2,
        question: '先补哪一个商品的资料或页面？补完后能否达到可发布标准？',
        next: { label: incompleteListings > 0 ? '去完善商品' : '去发布落地页', view: incompleteListings > 0 ? 'listings' : 'landing' },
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
  const dists = safe(() => contentDistribution.list(owner), []);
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
  const orders = safe(() => nodes.listOrders(owner), []);
  const settlements = safe(() => settlement.list(owner), []);
  const activeOrders = orders.filter(o => o.status !== 'cancelled');
  const settledOrderNos = new Set(settlements.map(s => s.orderNo).filter(Boolean));
  const unwritten = activeOrders.filter(o => !settledOrderNos.has(o.orderNo));
  const refunds = orders.filter(o => o.refundStatus === 'partial' || o.refundStatus === 'full' || Number(o.refundedAmount) > 0);
  if (!orders.length) {
    sections.push({
      key: 'orders', title: '订单与回款', status: 'missing',
      evidence: ['还没有成交订单记录'],
      question: '是没有流量、没有询盘，还是有询盘但没成交？卡在哪一步？',
      next: { label: '去店铺与订单', view: 'stores' },
      metrics: { orders: 0, activeOrders: 0, unwrittenSettlements: 0, refunds: 0 }
    });
  } else {
    const oMetrics = { orders: orders.length, activeOrders: activeOrders.length, unwrittenSettlements: unwritten.length, refunds: refunds.length };
    const oEv = ['订单 ' + orders.length + ' 笔（不含取消 ' + activeOrders.length + ' 笔），已回写结算 ' + (activeOrders.length - unwritten.length) + ' 笔'];
    if (refunds.length) oEv.push('有 ' + refunds.length + ' 笔退款或部分退款');
    if (unwritten.length) {
      sections.push({
        key: 'orders', title: '订单与回款', status: 'warning',
        evidence: oEv.concat('有 ' + unwritten.length + ' 笔订单尚未回写结算'),
        question: '未回写结算的订单是漏记了，还是回款还没到账？',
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
  const shipments = safe(() => logistics.list(owner), []);
  const customsList = safe(() => customs.list(owner), []);
  const deliveries = safe(() => shopifyDelivery.list(owner), []);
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
  return { ok: true, generatedAt: now(), sections, focus };
}

function getFocus(owner) {
  if (!owner) return { ok: false, code: 'OWNER_REQUIRED', msg: '缺少商家账号' };
  return buildFocus(owner);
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
  const periodType = PERIOD_TYPES.includes(b.periodType) ? b.periodType : (b.periodType === undefined || b.periodType === '' ? 'week' : null);
  if (!periodType) return { ok: false, code: 'RETROSPECTIVE_PERIOD_INVALID', status: 400, msg: '复盘周期只能是本周、本月或自定义' };
  let periodStart = clean(b.periodStart);
  let periodEnd = clean(b.periodEnd);
  if (periodStart || periodEnd) {
    if (!isDate(periodStart) || !isDate(periodEnd) || periodStart > periodEnd) {
      return { ok: false, code: 'RETROSPECTIVE_PERIOD_INVALID', status: 400, msg: '复盘起止日期格式应为 YYYY-MM-DD，且开始不能晚于结束' };
    }
  } else {
    const def = defaultPeriod(periodType === 'custom' ? 'week' : periodType);
    periodStart = def.periodStart; periodEnd = def.periodEnd;
  }
  const summaryRaw = clean(b.summary);
  if (summaryRaw.length > MAX_SUMMARY) return { ok: false, code: 'RETROSPECTIVE_CONTENT_TOO_LONG', status: 400, msg: '复盘总结最多 ' + MAX_SUMMARY + ' 字' };
  const sanitized = sanitizeSections(b.sections);
  if (sanitized.tooLong) return { ok: false, code: 'RETROSPECTIVE_CONTENT_TOO_LONG', status: 400, msg: '单条复盘记录最多 ' + MAX_NOTE + ' 字' };
  const sections = sanitized.sections;
  const hasContent = !!summaryRaw || Object.keys(sections).some(k => sections[k].note || sections[k].nextAction);
  if (!hasContent) return { ok: false, code: 'RETROSPECTIVE_CONTENT_REQUIRED', status: 400, msg: '请至少写下一条复盘结论或下一步动作' };
  const focus = buildFocus(owner);
  const snapshot = {
    generatedAt: focus.generatedAt,
    sections: focus.sections.map(s => ({ key: s.key, title: s.title, status: s.status, evidence: s.evidence, metrics: s.metrics }))
  };
  const nextActions = Object.keys(sections).map(k => ({ key: k, text: sections[k].nextAction })).filter(x => x.text);
  const rec = {
    id: 'RTR-' + crypto.randomBytes(5).toString('hex'),
    owner, periodType, periodStart, periodEnd,
    summary: summaryRaw.slice(0, MAX_SUMMARY), sections, nextActions,
    snapshot, createdAt: now()
  };
  const arr = loadAll(); arr.push(rec); saveAll(arr);
  return { ok: true, review: rec, note: '复盘已保存，并记录当时的真实数据快照。' };
}

module.exports = { FILE, SECTION_KEYS, PERIOD_TYPES, list, getFocus, save, buildFocus };
