// growth-core.js — 需求信号 → 内容配方 → 发布 → 咨询 → 报价 → 订单
// 只使用商家已授权/手动导入的数据；没有数据时明确“样本不足”，不编趋势。
"use strict";
const crypto = require('crypto');
function nowIso() { return new Date().toISOString(); }
function uid(p) { return p + '-' + crypto.randomUUID().slice(0, 8); }
function norm(s) { return String(s || '').trim().toLowerCase(); }
function num(v) { if (v === '' || v === null || v === undefined) return null; const n = Number(v); return Number.isFinite(n) ? n : null; }

function analyzeDemand(input) {
  const b = input || {};
  const rows = [];
  for (const q of Array.isArray(b.inquiries) ? b.inquiries : []) {
    if (!q || !String(q.text || '').trim()) continue;
    rows.push({ productId: q.productId || null, topic: String(q.topic || (q.productId ? '商品咨询' : q.text)).trim().slice(0, 40), source: q.source || 'inquiry', at: q.at || nowIso(), missing: Array.isArray(q.missing) ? q.missing : [] });
  }
  for (const s of Array.isArray(b.searchTerms) ? b.searchTerms : []) {
    if (!s || !String(s.term || '').trim()) continue;
    rows.push({ productId: s.productId || null, topic: String(s.term).trim().slice(0, 40), source: 'search', at: s.at || nowIso(), missing: [] });
  }
  for (const f of Array.isArray(b.faq) ? b.faq : []) {
    if (!f || !String(f.question || '').trim()) continue;
    rows.push({ productId: f.productId || null, topic: String(f.question).trim().slice(0, 40), source: 'faq', at: f.at || nowIso(), missing: [] });
  }
  const map = new Map();
  for (const r of rows) {
    const key = (r.productId || 'all') + '::' + norm(r.topic);
    if (!map.has(key)) map.set(key, { id: uid('sig'), productId: r.productId, topic: r.topic, count: 0, sources: {}, missing: {}, lastAt: r.at });
    const x = map.get(key);
    x.count++;
    x.sources[r.source] = (x.sources[r.source] || 0) + 1;
    (r.missing || []).forEach((m) => { x.missing[m] = (x.missing[m] || 0) + 1; });
    if (String(r.at) > String(x.lastAt)) x.lastAt = r.at;
  }
  const signals = Array.from(map.values()).map((x) => ({ ...x, missing: Object.keys(x.missing), priority: x.count * 10 + Object.keys(x.missing).length * 3 })).sort((a, b2) => b2.priority - a.priority);
  return { ok: true, signals, sample: rows.length, note: rows.length ? '基于已导入/授权的数据；不是全网需求' : '样本不足：至少导入一条询盘、搜索词或客服问题' };
}

function buildRecipe(input) {
  const b = input || {};
  const product = b.product || {};
  const channel = String(b.channel || 'wechat');
  const topic = String(b.topic || '').trim();
  if (!product.id || !product.name) return { ok: false, code: 'PRODUCT_REQUIRED', msg: '内容配方必须绑定商品' };
  const facts = Array.isArray(product.facts) ? product.facts : [];
  const usable = facts.filter((f) => f.source && f.evidenceId);
  const missing = [];
  if (!usable.length) missing.push('商品资料没有可引用的事实（来源/证据）');
  const factLines = usable.slice(0, 8).map((f) => `${f.key}：${f.value}${f.unit ? ' ' + f.unit : ''}（来源：${f.source}；证据：${f.evidenceId}）`);
  const titleBase = String(product.name) + (topic ? '｜' + topic : '');
  const body = [
    topic ? `今天回答一个真实问题：${topic}` : `介绍一下 ${product.name}`,
    ...factLines,
    '以上信息来自已登记资料；没有证据的产地、等级、认证或功效不做承诺。',
  ].join('\n');
  const script = [
    '0–3 秒：' + (topic || product.name) + '，先说买家最关心的问题。',
    '3–10 秒：展示实物/细节，逐项念出已核实参数。',
    '10–15 秒：说明适不适合、怎么咨询/报价，不承诺效果。',
  ].join('\n');
  const faq = usable.slice(0, 4).map((f) => ({ q: f.key + '是多少？', a: String(f.value) + (f.unit ? ' ' + f.unit : '') + '（来源：' + f.source + '）' }));
  return {
    ok: true,
    recipe: {
      id: uid('rcp'), productId: product.id, productVersion: product.version || null,
      channel, topic: topic || null, title: titleBase.slice(0, 80), body, script,
      faq, cta: channel === 'wechat' ? '点此咨询 / 获取报价' : 'Get a quote',
      facts_used: usable.map((f) => ({ key: f.key, value: f.value, source: f.source, evidenceId: f.evidenceId })),
      missing, status: 'draft', version: 1, createdAt: nowIso(),
    },
  };
}

function emptyFunnelCounts() { return { impression: 0, click: 0, inquiry: 0, quote: 0, accepted: 0, order: 0 }; }
function funnelCount(v) { const n = Number(v); return Number.isFinite(n) && n > 0 ? n : 0; }
function funnelFromCounts(input, note) {
  const counts = emptyFunnelCounts();
  const src = input || {};
  for (const k of Object.keys(counts)) counts[k] = funnelCount(src[k]);
  const impressions = counts.impression, clicks = counts.click, inquiries = counts.inquiry, quotes = counts.quote, accepted = counts.accepted, orders = counts.order;
  return {
    ok: true,
    counts,
    rates: {
      ctr: impressions ? Math.round(clicks / impressions * 10000) / 100 : null,
      inquiry_rate: clicks ? Math.round(inquiries / clicks * 10000) / 100 : null,
      quote_rate: inquiries ? Math.round(quotes / inquiries * 10000) / 100 : null,
      accept_rate: quotes ? Math.round(accepted / quotes * 10000) / 100 : null,
      order_rate: accepted ? Math.round(orders / accepted * 10000) / 100 : null,
    },
    note: note || '只统计本系统/导入事件；未接入的渠道标缺，不推断全网曝光'
  };
}
function effectFunnel(events) {
  const list = Array.isArray(events) ? events : [];
  const counts = emptyFunnelCounts();
  for (const e of list) {
    if (!e || !Object.prototype.hasOwnProperty.call(counts, e.type)) continue;
    const n = num(e.value);
    counts[e.type] += n === null ? 1 : Math.max(0, n);
  }
  return funnelFromCounts(counts, list.length ? '只统计本系统/导入事件；未接入的渠道标缺，不推断全网曝光' : '样本不足：还没有导入曝光/点击/咨询事件');
}

function inquiryKey(input) {
  const s = [input.productId || '', input.buyer || '', input.text || ''].join('|').trim().toLowerCase();
  return crypto.createHash('sha256').update(s).digest('hex').slice(0, 20);
}
function inquiryTask(input, now) {
  const q = input || {};
  const due = q.dueAt ? Date.parse(q.dueAt) : null;
  const t = now ? Date.parse(now) : Date.now();
  const overdue = q.status === 'open' && due !== null && due < t;
  return { id: q.id, productId: q.productId || null, owner: q.assignee || null, status: q.status || 'open', dueAt: q.dueAt || null, overdue, next: overdue ? '已超时，立即回复或转交' : (q.status === 'open' ? '待回复' : '已处理') };
}
function experimentSummary(experiment, events) {
  const exp = experiment || {};
  const list = Array.isArray(exp.variants) ? exp.variants : [];
  const evs = Array.isArray(events) ? events : [];
  const variants = list.map((v) => {
    const own = evs.filter((e) => e.recipeId === v.recipeId);
    return { id: v.id, label: v.label || v.id, recipeId: v.recipeId, funnel: effectFunnel(own), sample: own.length };
  });
  const enough = variants.every((v) => v.sample >= 30);
  return { ok: true, variants, enough, winner: enough ? variants.slice().sort((a, b) => (b.funnel.rates.inquiry_rate || 0) - (a.funnel.rates.inquiry_rate || 0))[0] || null : null, note: enough ? '样本达到 30 条/版本，可比较咨询率' : '样本不足 30 条/版本，不下胜负结论' };
}
function followupTask(f, now) {
  const x = f || {};
  const due = x.dueAt ? Date.parse(x.dueAt) : null;
  const t = now ? Date.parse(now) : Date.now();
  return { id: x.id, reason: x.reason || '未填原因', dueAt: x.dueAt || null, overdue: x.status === 'open' && due !== null && due < t, status: x.status || 'open', next: x.status === 'open' ? (due !== null && due < t ? '已到回访时间' : '等待回访') : '已处理' };
}
function unitEconomics(input) {
  const b = input || {};
  const revenue = num(b.revenueCny), refunds = num(b.refundsCny) || 0, cogs = num(b.cogsCny);
  const ad = num(b.adCny) || 0, material = num(b.materialCny) || 0, service = num(b.serviceCny) || 0, fees = num(b.feesCny) || 0;
  if (!(revenue !== null && revenue >= 0) || !(cogs !== null && cogs >= 0)) return { ok: false, code: 'ECONOMICS_INVALID', msg: '收入和货本必须是非负数字' };
  const profit = Math.round((revenue - refunds - cogs - ad - material - service - fees) * 100) / 100;
  const verified = !!(b.source && b.periodStart && b.periodEnd);
  return { ok: true, productId: b.productId || null, channel: b.channel || null, revenueCny: revenue, refundsCny: refunds, cogsCny: cogs, adCny: ad, materialCny: material, serviceCny: service, feesCny: fees, profitCny: profit, kind: verified ? 'verified' : 'estimate', source: b.source || null, period: verified ? { from: b.periodStart, to: b.periodEnd } : null, note: verified ? '有来源与期间，可作为经营账' : '缺来源或期间，只能算估算' };
}
function batchSummary(batch) {
  const b = batch || {};
  const companies = Array.isArray(b.companies) ? b.companies : [];
  const tasks = Array.isArray(b.tasks) ? b.tasks : [];
  return { ok: true, companies: companies.length, tasks: tasks.length, accepted: tasks.filter((t) => t.accepted === true).length, pending: tasks.filter((t) => t.accepted !== true).length, note: '园区只看企业同意展示的进度与结果，不读企业商业资料' };
}
module.exports = { analyzeDemand, buildRecipe, effectFunnel, funnelFromCounts, inquiryKey, inquiryTask, experimentSummary, followupTask, unitEconomics, batchSummary };
