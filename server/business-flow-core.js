// ============================================================
// business-flow-core.js — 商品事实 → 询价 → 报价 → 确认 → 变更 → 订单结果
// ------------------------------------------------------------
// 纯函数核心：不依赖平台接口、不伪造事实。所有“缺资料/冲突/未确认”
// 都返回明确状态，不自动补值。UI/API 接入前先用测试固定行为。
// ============================================================
"use strict";

const crypto = require("crypto");

function uid(prefix) { return prefix + "-" + crypto.randomUUID().slice(0, 8); }
function nowIso() { return new Date().toISOString(); }
function num(v) { if (v === "" || v === null || v === undefined) return null; const n = Number(v); return Number.isFinite(n) ? n : null; }
function clone(v) { return JSON.parse(JSON.stringify(v)); }
function dayMs(n) { return 24 * 60 * 60 * 1000; }

function validDate(v) {
  if (!v) return true;
  const t = Date.parse(v);
  return Number.isFinite(t);
}

function validateProduct(product) {
  const issues = [];
  const skus = Array.isArray(product.skus) ? product.skus : [];
  if (!product.name) issues.push({ level: 'BLOCK', code: 'PRODUCT_NAME_MISSING', msg: '商品名称缺失' });
  if (!skus.length) issues.push({ level: 'BLOCK', code: 'SKU_MISSING', msg: '至少需要一个 SKU' });
  const skuIds = new Set();
  for (const s of skus) {
    if (!s.id || !s.name) issues.push({ level: 'BLOCK', code: 'SKU_INVALID', msg: 'SKU 需要 id 和名称' });
    if (skuIds.has(s.id)) issues.push({ level: 'BLOCK', code: 'SKU_DUPLICATE', msg: 'SKU 重复：' + s.id });
    skuIds.add(s.id);
  }
  const facts = Array.isArray(product.facts) ? product.facts : [];
  const seen = new Map();
  for (const f of facts) {
    if (!f.key || f.value === undefined || f.value === null || f.value === '') {
      issues.push({ level: 'BLOCK', code: 'FACT_INCOMPLETE', msg: '事实项缺少 key/value' });
      continue;
    }
    const sku = f.skuId || '*';
    if (sku !== '*' && !skuIds.has(sku)) issues.push({ level: 'BLOCK', code: 'FACT_SKU_UNKNOWN', msg: `事实 ${f.key} 指向未知 SKU ${sku}` });
    if (!f.source) issues.push({ level: 'MANUAL', code: 'FACT_SOURCE_MISSING', msg: `事实 ${f.key} 缺来源` });
    if (!f.evidenceId) issues.push({ level: 'MANUAL', code: 'FACT_EVIDENCE_MISSING', msg: `事实 ${f.key} 缺证据编号` });
    if (!validDate(f.validFrom) || !validDate(f.validTo)) issues.push({ level: 'MANUAL', code: 'FACT_DATE_INVALID', msg: `事实 ${f.key} 日期格式不正确` });
    if (f.validTo && Date.parse(f.validTo) < Date.now()) issues.push({ level: 'MANUAL', code: 'FACT_EXPIRED', msg: `事实 ${f.key} 已过有效期` });
    const k = sku + '::' + f.key;
    const prev = seen.get(k);
    if (prev && String(prev.value) !== String(f.value) && !f.validFrom) {
      issues.push({ level: 'BLOCK', code: 'FACT_CONFLICT', msg: `同一 SKU 的 ${f.key} 有两个值（${prev.value} / ${f.value}）` });
    }
    if (!prev || String(f.validFrom || '') >= String(prev.validFrom || '')) seen.set(k, f);
  }
  const blocking = issues.some((x) => x.level === 'BLOCK');
  return { ok: !blocking, issues, blocking, manual: issues.filter((x) => x.level === 'MANUAL') };
}

function createProduct(input) {
  const p = {
    id: input.id || uid('prd'),
    owner: input.owner || '',
    name: String(input.name || '').trim(),
    skus: clone(input.skus || []),
    facts: clone(input.facts || []),
    version: 1,
    createdAt: nowIso(),
    history: [],
  };
  const v = validateProduct(p);
  return { ok: v.ok, product: p, issues: v.issues };
}

function resolveFact(product, skuId, key, at) {
  const t = at ? Date.parse(at) : Date.now();
  const list = (product.facts || []).filter((f) => f.key === key && (f.skuId === skuId || f.skuId === '*' || !f.skuId));
  const valid = list.filter((f) => {
    const from = f.validFrom ? Date.parse(f.validFrom) : -Infinity;
    const to = f.validTo ? Date.parse(f.validTo) : Infinity;
    return from <= t && t <= to;
  });
  valid.sort((a, b) => String(b.validFrom || '').localeCompare(String(a.validFrom || '')));
  return valid[0] || null;
}

function parseInquiry(input, product) {
  const b = input || {};
  const items = Array.isArray(b.items) ? b.items : [];
  const conflicts = [];
  const missing = [];
  const questions = [];
  if (!items.length) missing.push('买方没有提供任何款式/数量');
  const skus = new Map((product && product.skus || []).map((s) => [s.id, s]));
  for (const it of items) {
    const sku = skus.get(it.skuId);
    if (!sku) { conflicts.push(`SKU 不存在：${it.skuId || '未填'}`); continue; }
    const qty = num(it.qty);
    if (!(qty > 0)) { missing.push(`${sku.name} 的数量没有确认`); continue; }
    if (it.color && sku.attributes && sku.attributes.color && !String(sku.attributes.color).includes(it.color)) {
      conflicts.push(`${sku.name} 没有颜色「${it.color}」；现有：${sku.attributes.color}`);
    }
  }
  if (b.mix === false && new Set(items.map((x) => x.skuId)).size > 1) {
    conflicts.push('买方要混装，但当前规则不允许混装；需要先确认');
  }
  if (b.cartonQty === undefined || b.cartonQty === null) missing.push('箱规（每箱装数）未确认');
  if (b.moq === undefined || b.moq === null) missing.push('起订量未确认');
  if (b.incoterm === undefined || b.incoterm === null) missing.push('贸易条件（FOB/CIF/EXW 等）未确认');
  if (b.destination === undefined || b.destination === null) missing.push('目的国/目的地未确认');
  if (b.currency === undefined || b.currency === null) missing.push('报价币种未确认');
  for (const m of missing) questions.push(m + '？');
  return {
    ok: conflicts.length === 0,
    items: clone(items),
    conditions: {
      mix: b.mix !== false,
      cartonQty: num(b.cartonQty),
      moq: num(b.moq),
      incoterm: b.incoterm || null,
      destination: b.destination || null,
      currency: b.currency || null,
    },
    missing,
    conflicts,
    questions,
    status: conflicts.length ? 'BLOCK' : (missing.length ? 'MANUAL' : 'READY'),
  };
}

function buildQuote(input) {
  const b = input || {};
  const product = b.product || {};
  const inquiry = b.inquiry || {};
  const price = b.pricing || {};
  const items = Array.isArray(inquiry.items) ? inquiry.items : [];
  const conflicts = [...(inquiry.conflicts || [])];
  const missing = [...(inquiry.missing || [])];
  const cartonQty = num(price.cartonQty !== undefined ? price.cartonQty : inquiry.conditions && inquiry.conditions.cartonQty);
  const moq = num(price.moq !== undefined ? price.moq : inquiry.conditions && inquiry.conditions.moq);
  const packagingFee = num(price.packagingFeePerUnit) || 0;
  const totalQtyForTier = items.reduce((sum, it) => sum + (num(it.qty) > 0 ? num(it.qty) : 0), 0);
  let unitPrice = num(price.unitPrice);
  let tierApplied = null;
  const tiers = Array.isArray(price.tiers) ? price.tiers
    .map((t) => ({ minQty: num(t.minQty), unitPrice: num(t.unitPrice) }))
    .filter((t) => t.minQty > 0 && t.unitPrice > 0)
    .sort((a, b) => a.minQty - b.minQty) : [];
  if (tiers.length) {
    const eligible = tiers.filter((t) => totalQtyForTier >= t.minQty);
    tierApplied = eligible.length ? eligible[eligible.length - 1] : null;
    if (!tierApplied) conflicts.push(`总数量 ${totalQtyForTier} 低于最低阶梯 ${tiers[0].minQty}`);
    else unitPrice = tierApplied.unitPrice;
  }
  if (!(unitPrice > 0)) conflicts.push('单价必须大于 0');
  if (!(cartonQty > 0)) conflicts.push('箱规必须大于 0');
  if (!(moq > 0)) conflicts.push('起订量必须大于 0');
  if (!(packagingFee >= 0)) conflicts.push('包装费不能为负数');
  if (!items.length) missing.push('没有报价行');

  const skus = new Map((product.skus || []).map((s) => [s.id, s]));
  const lines = [];
  let totalQty = 0;
  let subtotal = 0;
  for (const it of items) {
    const sku = skus.get(it.skuId);
    const qty = num(it.qty);
    if (!sku || !(qty > 0)) { conflicts.push(`报价行无效：${it.skuId || '未填'}`); continue; }
    const color = it.color || (sku.attributes && sku.attributes.color) || null;
    const lineTotal = qty * (unitPrice + packagingFee);
    lines.push({ skuId: sku.id, name: sku.name, color, qty, unitPrice, packagingFee, lineTotal });
    totalQty += qty;
    subtotal += lineTotal;
  }
  if (moq && totalQty < moq) conflicts.push(`总数量 ${totalQty} 低于起订量 ${moq}`);
  const unitCost = num(price.unitCost);
  const minMarginRate = num(price.minMarginRate);
  let marginRate = null;
  if (unitCost !== null && unitCost >= 0 && unitPrice > 0) {
    marginRate = Math.round((unitPrice - unitCost - packagingFee) / unitPrice * 10000) / 100;
    if (minMarginRate !== null && marginRate < minMarginRate) conflicts.push(`毛利率 ${marginRate}% 低于底线 ${minMarginRate}%`);
  } else if (minMarginRate !== null) {
    missing.push('填了毛利底线但没有提供单件成本 unitCost');
  }
  if (!inquiry.conditions || inquiry.conditions.mix === false) {
    const colors = new Set(lines.map((x) => x.color).filter(Boolean));
    if (colors.size > 1) conflicts.push('多颜色混装未获确认');
  }
  const cartons = cartonQty > 0 ? Math.ceil(totalQty / cartonQty) : null;
  if (!Number.isFinite(subtotal) || subtotal < 0) conflicts.push('报价合计不能为负数或非有限数字');
  const compatibility = Array.isArray(b.compatibility) ? b.compatibility : [];
  const unconfirmed = compatibility.filter((x) => x.confirmed !== true);
  const status = conflicts.length ? 'BLOCK' : ((missing.length || unconfirmed.length) ? 'MANUAL' : 'READY');
  return {
    ok: status !== 'BLOCK',
    status,
    sendable: status === 'READY',
    version: Number(b.version) || 1,
    quoteId: b.quoteId || uid('qte'),
    productId: product.id || null,
    productVersion: product.version || null,
    lines,
    pricing_basis: { unitPrice, tierApplied, unitCost, marginRate, minMarginRate },
    totals: { qty: totalQty, subtotal, cartons, currency: (inquiry.conditions && inquiry.conditions.currency) || price.currency || null },
    compatibility,
    unconfirmed_compatibility: unconfirmed.map((x) => x.key || x.label || '未命名兼容条件'),
    conflicts,
    missing,
    assumptions: [
      '包装费按每件计；未填按 0 计',
      '箱规只用于箱数估算，不代表实际装箱方案',
      '未确认的兼容条件不写入正式报价',
    ],
    validUntil: price.validDays ? new Date(Date.now() + Number(price.validDays) * dayMs()).toISOString() : null,
    createdAt: nowIso(),
  };
}

function changeImpact(input) {
  const b = input || {};
  const change = b.change || {};
  const refs = Array.isArray(b.refs) ? b.refs : [];
  const affected = refs.filter((r) => {
    if (change.productId && r.productId && r.productId !== change.productId) return false;
    if (change.skuId && r.skuId && r.skuId !== change.skuId) return false;
    if (change.key && r.factKey && r.factKey !== change.key) return false;
    if (change.from !== undefined && r.factValue !== undefined && String(r.factValue) !== String(change.from)) return false;
    return true;
  }).map((r) => {
    let action = 'review';
    if (r.status === 'fulfilled') action = 'preserve_snapshot';
    else if (r.status === 'published') action = 'create_task';
    else if (r.type === 'image' || r.type === 'copy') action = 'regenerate';
    else if (r.type === 'quote') action = 'new_version';
    return { ...r, action };
  });
  return {
    change: clone(change),
    affected,
    counts: {
      total: affected.length,
      regenerate: affected.filter((x) => x.action === 'regenerate').length,
      new_version: affected.filter((x) => x.action === 'new_version').length,
      create_task: affected.filter((x) => x.action === 'create_task').length,
      preserve_snapshot: affected.filter((x) => x.action === 'preserve_snapshot').length,
    },
    note: '已成交订单保留成交时快照；本轮不自动改写已发布内容。',
  };
}

function recordAcceptance(input) {
  const b = input || {};
  const decision = String(b.decision || '');
  if (!['accept', 'revise', 'partial', 'reject'].includes(decision)) {
    return { ok: false, code: 'DECISION_INVALID', msg: '确认结果必须是 accept/revise/partial/reject' };
  }
  if (!b.quoteId) return { ok: false, code: 'QUOTE_REQUIRED', msg: '接受记录必须绑定报价编号' };
  const quote = b.quote;
  if (!quote) return { ok: false, code: 'QUOTE_NOT_FOUND', msg: '报价不存在，不能生成接受记录' };
  if (quote.quoteId && String(quote.quoteId) !== String(b.quoteId)) return { ok: false, code: 'QUOTE_MISMATCH', msg: '报价编号不一致' };
  if (quote.status !== 'READY') return { ok: false, code: 'QUOTE_NOT_SENDABLE', msg: '当前报价不是可发送状态（' + (quote.status || 'UNKNOWN') + '），不能接受' };
  if (b.quoteVersion && Number(b.quoteVersion) !== Number(quote.version)) return { ok: false, code: 'QUOTE_VERSION_MISMATCH', msg: '买方确认的版本不是当前版本' };
  if (quote.validUntil && Date.parse(quote.validUntil) < Date.now()) return { ok: false, code: 'QUOTE_EXPIRED', msg: '报价已过期，不能接受' };
  const record = {
    id: uid('ack'),
    quoteId: b.quoteId || null,
    quoteVersion: Number(b.quoteVersion) || 1,
    buyer: String(b.buyer || '').trim(),
    decision,
    note: String(b.note || '').slice(0, 2000),
    acceptedAt: nowIso(),
    evidence: clone(b.evidence || []),
    evidencePack: {
      quote: b.quote || null,
      productVersion: b.productVersion || null,
      facts: clone(b.facts || []),
      checks: clone(b.checks || []),
      files: clone(b.files || []),
    },
  };
  return {
    ok: true,
    record,
    next: decision === 'accept' ? '锁定当前版本为成交版本' : '按买方意见生成新版本，旧版保留',
  };
}

function orderResult(input) {
  const b = input || {};
  if (b.settled === true && (!b.settlementRef || !b.settledAt)) {
    return { ok: false, code: 'SETTLEMENT_EVIDENCE_REQUIRED', msg: '标记“实际利润”必须提供结算单号 settlementRef 和结算日期 settledAt' };
  }
  const revenue = num(b.revenueCny);
  const refunds = num(b.refundsCny) || 0;
  const cogs = num(b.cogsCny);
  const fees = num(b.feesCny) || 0;
  const ad = num(b.adCny) || 0;
  const returnShipping = num(b.returnShippingCny) || 0;
  const recoverable = num(b.recoverableGoodsCny) || 0;
  if (!(revenue >= 0) || !(cogs >= 0)) return { ok: false, code: 'INVALID', msg: '收入和货本必须是非负数字' };
  const profit = Math.round((revenue - refunds - cogs - fees - ad - returnShipping + recoverable) * 100) / 100;
  return {
    ok: true,
    orderId: b.orderId || null,
    profitKind: b.settled === true ? 'actual' : 'estimate',
    revenueCny: revenue,
    refundsCny: refunds,
    cogsCny: cogs,
    feesCny: fees,
    adCny: ad,
    returnShippingCny: returnShipping,
    recoverableGoodsCny: recoverable,
    profitCny: profit,
    note: b.settled === true ? '已结算订单：按实际收入/退款/费用记录' : '未结算：这是估算，不是实际利润',
  };
}

module.exports = {
  validateProduct, createProduct, resolveFact, parseInquiry, buildQuote,
  changeImpact, recordAcceptance, orderResult,
};
