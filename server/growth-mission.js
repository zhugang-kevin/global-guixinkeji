'use strict';
/* 30 天营收任务：计划计算、财务控制与每日实际看板。纯函数，无持久化。 */
function num(v) { if (v === '' || v === null || v === undefined) return null; const n = Number(v); return Number.isFinite(n) ? n : null; }
function r2(v) { return Math.round((Number(v) || 0) * 100) / 100; }
function isDateStr(v) { return /^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) && Number.isFinite(Date.parse(String(v) + 'T00:00:00Z')); }

function sanitizePlan(input) {
  const b = input || {};
  const name = String(b.name || '30 天营收任务').trim().slice(0, 120) || '30 天营收任务';
  const startDate = isDateStr(b.startDate) ? String(b.startDate) : new Date().toISOString().slice(0, 10);
  const daysRaw = num(b.days);
  if (daysRaw === null || !Number.isInteger(daysRaw) || daysRaw < 1 || daysRaw > 366) return { ok: false, code: 'MISSION_DAYS_INVALID', msg: '任务天数必须是 1–366 的整数' };
  const targetRevenue = num(b.targetRevenue);
  const aov = num(b.aov);
  const cvr = num(b.conversionRatePct);
  const gm = num(b.grossMarginPct);
  const other = num(b.otherVariablePct === undefined || b.otherVariablePct === '' ? 0 : b.otherVariablePct);
  const ad = num(b.plannedAdSpend === undefined || b.plannedAdSpend === '' ? 0 : b.plannedAdSpend);
  if (!(targetRevenue !== null && targetRevenue > 0)) return { ok: false, code: 'MISSION_TARGET_INVALID', msg: '目标营收必须大于 0' };
  if (!(aov !== null && aov > 0)) return { ok: false, code: 'MISSION_AOV_INVALID', msg: '客单价 AOV 必须大于 0' };
  if (!(cvr !== null && cvr > 0 && cvr <= 100)) return { ok: false, code: 'MISSION_CVR_INVALID', msg: '转化率必须在 0–100% 之间' };
  if (!(gm !== null && gm >= 0 && gm <= 100)) return { ok: false, code: 'MISSION_MARGIN_INVALID', msg: '毛利率必须在 0–100% 之间' };
  if (!(other !== null && other >= 0 && other <= 100)) return { ok: false, code: 'MISSION_VARIABLE_COST_INVALID', msg: '其他变动成本率必须在 0–100% 之间' };
  if (!(ad !== null && ad >= 0)) return { ok: false, code: 'MISSION_AD_BUDGET_INVALID', msg: '计划广告预算必须是非负数字' };
  return {
    ok: true,
    plan: {
      name, startDate, days: daysRaw, currency: 'USD',
      targetRevenue: r2(targetRevenue), aov: r2(aov), conversionRatePct: r2(cvr),
      grossMarginPct: r2(gm), otherVariablePct: r2(other), plannedAdSpend: r2(ad)
    }
  };
}

function metrics(plan) {
  const p = plan || {};
  const targetRevenue = Math.max(0, Number(p.targetRevenue) || 0);
  const aov = Math.max(0, Number(p.aov) || 0);
  const cvr = Math.max(0, Number(p.conversionRatePct) || 0);
  const days = Math.max(1, Number(p.days) || 1);
  const gm = Math.max(0, Number(p.grossMarginPct) || 0);
  const other = Math.max(0, Number(p.otherVariablePct) || 0);
  const ad = Math.max(0, Number(p.plannedAdSpend) || 0);
  const ordersRaw = aov > 0 ? targetRevenue / aov : 0;
  const visitsRaw = cvr > 0 ? ordersRaw / (cvr / 100) : 0;
  const contributionRatePct = gm - other;
  const contributionBeforeAd = targetRevenue * contributionRatePct / 100;
  const contributionAfterAd = contributionBeforeAd - ad;
  const warnings = [];
  if (contributionRatePct <= 0) warnings.push({ code: 'NEGATIVE_CONTRIBUTION', msg: '毛利率扣掉其他变动成本后贡献 ≤ 0，规模越大亏损越大' });
  if (contributionAfterAd < 0) warnings.push({ code: 'AD_BUDGET_EXCEEDS_CONTRIBUTION', msg: '计划广告预算超过投放前贡献，需负责人明确审批' });
  const plannedRoas = ad > 0 ? targetRevenue / ad : null;
  const breakEvenRoas = contributionRatePct > 0 ? 100 / contributionRatePct : null;
  const maxCacPerOrder = ordersRaw > 0 ? contributionBeforeAd / ordersRaw : null;
  return {
    targetRevenue: r2(targetRevenue), aov: r2(aov), conversionRatePct: r2(cvr), days,
    ordersRequired: Math.ceil(ordersRaw), visitsRequired: Math.ceil(visitsRaw),
    ordersPerDay: r2(ordersRaw / days), visitsPerDay: r2(visitsRaw / days),
    requiredDailyRevenue: r2(targetRevenue / days),
    contributionRatePct: r2(contributionRatePct),
    grossProfit: r2(targetRevenue * gm / 100),
    otherVariableCost: r2(targetRevenue * other / 100),
    contributionBeforeAd: r2(contributionBeforeAd),
    contributionAfterAd: r2(contributionAfterAd),
    plannedAdSpend: r2(ad),
    plannedRoas: plannedRoas === null ? null : r2(plannedRoas),
    breakEvenRoas: breakEvenRoas === null ? null : r2(breakEvenRoas),
    maxCacPerOrder: maxCacPerOrder === null ? null : r2(maxCacPerOrder),
    warnings,
    needsApproval: warnings.length > 0,
    note: '按所填假设计算的经营计划，不是结果保证；实际以订单与回款数据为准。'
  };
}

function dashboard(plan, daily, today) {
  const p = plan || {};
  const m = metrics(p);
  const list = (Array.isArray(daily) ? daily : []).slice().sort((a, b) => String(a.date).localeCompare(String(b.date)));
  const totals = list.reduce((acc, x) => {
    acc.visits += Number(x.visits) || 0;
    acc.orders += Number(x.orders) || 0;
    acc.revenue += Number(x.revenue) || 0;
    acc.adSpend += Number(x.adSpend) || 0;
    return acc;
  }, { visits: 0, orders: 0, revenue: 0, adSpend: 0 });
  const todayStr = isDateStr(today) ? String(today) : new Date().toISOString().slice(0, 10);
  const startMs = Date.parse(String(p.startDate || '') + 'T00:00:00Z');
  const days = Math.max(1, Number(p.days) || 1);
  let elapsedDays = 0;
  if (Number.isFinite(startMs)) {
    const diff = Math.floor((Date.parse(todayStr + 'T00:00:00Z') - startMs) / 86400000) + 1;
    elapsedDays = Math.max(0, Math.min(days, diff));
  }
  const targetToDate = r2(m.targetRevenue * elapsedDays / days);
  const actual = {
    daysRecorded: list.length, elapsedDays,
    visits: totals.visits, orders: totals.orders, revenue: r2(totals.revenue), adSpend: r2(totals.adSpend),
    cvrPct: totals.visits > 0 ? r2(totals.orders / totals.visits * 100) : null,
    aov: totals.orders > 0 ? r2(totals.revenue / totals.orders) : null,
    cac: totals.orders > 0 ? r2(totals.adSpend / totals.orders) : null,
    roas: totals.adSpend > 0 ? r2(totals.revenue / totals.adSpend) : null,
    contribution: r2(totals.revenue * m.contributionRatePct / 100 - totals.adSpend)
  };
  const pacePct = targetToDate > 0 ? r2(totals.revenue / targetToDate * 100) : null;
  const projectedRevenue = elapsedDays > 0 ? r2(totals.revenue / elapsedDays * days) : null;
  const alerts = [];
  if (!list.length) alerts.push({ code: 'NO_ACTUALS', msg: '还没有录入每日实际数据' });
  if (list.length && totals.orders === 0 && totals.visits > 0) alerts.push({ code: 'NO_ORDERS', msg: '有访问但还没有订单，先检查商品页与结账' });
  if (elapsedDays > 0 && pacePct !== null && pacePct < 85) alerts.push({ code: 'BEHIND_PACE', msg: '累计营收低于时间进度目标的 85%' });
  if (actual.contribution < 0) alerts.push({ code: 'NEGATIVE_CONTRIBUTION_ACTUAL', msg: '实际投放后贡献为负，立即收紧广告或检查成本' });
  if (actual.cac !== null && m.maxCacPerOrder !== null && actual.cac > m.maxCacPerOrder) alerts.push({ code: 'CAC_ABOVE_LIMIT', msg: '实际 CAC 已超过单均投放前贡献上限' });
  let status = 'no_data';
  if (list.length) {
    const overCac = actual.cac !== null && m.maxCacPerOrder !== null && actual.cac > m.maxCacPerOrder;
    status = (actual.contribution < 0 || overCac) ? 'at_risk' : (pacePct !== null && pacePct < 85 ? 'behind' : 'on_track');
  }
  return {
    ok: true, planId: p.id || null, today: todayStr,
    targetToDate, pacePct, projectedRevenue,
    actual, status, alerts,
    gates: [
      { key: 'pace', label: '营收进度 ≥ 85%', ok: pacePct === null ? null : pacePct >= 85 },
      { key: 'contribution', label: '实际投放后贡献 ≥ 0', ok: list.length ? actual.contribution >= 0 : null },
      { key: 'cac', label: '实际 CAC ≤ 单均贡献上限', ok: actual.cac === null || m.maxCacPerOrder === null ? null : actual.cac <= m.maxCacPerOrder },
      { key: 'roas', label: '实际 ROAS ≥ 盈亏平衡 ROAS', ok: actual.roas === null || m.breakEvenRoas === null ? null : actual.roas >= m.breakEvenRoas }
    ],
    note: '看板仅基于已录入的每日实际数据与计划假设，不替代财务核算。'
  };
}

module.exports = { sanitizePlan, sanitizePlanDate: isDateStr, metrics, dashboard };
