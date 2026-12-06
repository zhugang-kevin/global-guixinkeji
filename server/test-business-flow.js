#!/usr/bin/env node
/* 经营流程核心验收：义乌混装报价、深圳电压变更、确认与订单结果。 */
"use strict";
const flow = require("./business-flow-core");
let pass = 0, fail = 0;
function ok(c, name, detail) {
  if (c) { pass++; console.log("  ✅ " + name + (detail ? " → " + detail : "")); }
  else { fail++; console.log("  ❌ " + name + (detail ? " → " + detail : "")); }
}
const product = flow.createProduct({
  owner: "demo",
  name: "收纳盒",
  skus: [
    { id: "red", name: "红色收纳盒", attributes: { color: "红" } },
    { id: "blue", name: "蓝色收纳盒", attributes: { color: "蓝" } },
  ],
  facts: [
    { skuId: "*", key: "材质", value: "PP", source: "供应商参数表", evidenceId: "EV-001", validTo: "2027-12-31" },
    { skuId: "*", key: "起订量", value: 300, source: "供应商确认", evidenceId: "EV-002", validTo: "2027-12-31" },
    { skuId: "*", key: "箱规", value: 60, source: "供应商确认", evidenceId: "EV-003", validTo: "2027-12-31" },
  ],
});
ok(product.ok === true, "商品档案通过（来源/证据/有效期齐全）", JSON.stringify(product.issues));
const inquiry = flow.parseInquiry({
  items: [{ skuId: "red", color: "红", qty: 200 }, { skuId: "blue", color: "蓝", qty: 200 }],
  mix: true, cartonQty: 60, moq: 300, incoterm: "FOB", destination: "US", currency: "USD",
}, product.product);
ok(inquiry.status === "READY", "义乌混装询价可报价", `${inquiry.status} conflicts=${inquiry.conflicts.length}`);
const quote = flow.buildQuote({
  product: product.product, inquiry,
  pricing: { unitPrice: 12, packagingFeePerUnit: 0.5, cartonQty: 60, moq: 300, currency: "USD", validDays: 7 },
  compatibility: [{ key: "颜色", confirmed: true }],
});
ok(quote.status === "READY" && quote.lines.length === 2 && quote.totals.qty === 400, "组合报价行与总量正确", JSON.stringify(quote.totals));
ok(quote.totals.cartons === 7, "箱数按总数量/箱规向上取整", String(quote.totals.cartons));
const tierQuote = flow.buildQuote({ product: product.product, inquiry,
  pricing: { tiers: [{ minQty: 300, unitPrice: 12 }, { minQty: 600, unitPrice: 10 }], packagingFeePerUnit: 0.5, cartonQty: 60, moq: 300, currency: 'USD' },
  compatibility: [{ key: '颜色', confirmed: true }] });
ok(tierQuote.status === 'READY' && tierQuote.pricing_basis.unitPrice === 12 && tierQuote.pricing_basis.tierApplied.minQty === 300, '按数量选择阶梯价', JSON.stringify(tierQuote.pricing_basis));
const marginQuote = flow.buildQuote({ product: product.product, inquiry,
  pricing: { unitPrice: 12, unitCost: 14, minMarginRate: 20, packagingFeePerUnit: 0.5, cartonQty: 60, moq: 300, currency: 'USD' },
  compatibility: [{ key: '颜色', confirmed: true }] });
ok(marginQuote.status === 'BLOCK', '低于毛利底线不能报价', JSON.stringify(marginQuote.pricing_basis));
const negQuote = flow.buildQuote({ product: product.product, inquiry,
  pricing: { unitPrice: 10, packagingFeePerUnit: -20, cartonQty: 60, moq: 300, currency: 'USD' },
  compatibility: [{ key: '颜色', confirmed: true }] });
ok(negQuote.status === 'BLOCK' && negQuote.ok === false && negQuote.sendable === false, '负包装费不能生成负总价报价', JSON.stringify(negQuote.totals));
const unconfirmed = flow.buildQuote({ product: product.product, inquiry,
  pricing: { unitPrice: 12, packagingFeePerUnit: 0.5, cartonQty: 60, moq: 300, currency: 'USD' },
  compatibility: [{ key: '输出电压 220V', confirmed: false }] });
ok(unconfirmed.status === 'MANUAL' && unconfirmed.sendable === false, '未确认条件不是可发送报价');

const impact = flow.changeImpact({
  change: { productId: product.product.id, skuId: "*", key: "材质", from: "PP", to: "ABS" },
  refs: [
    { id: "img-1", type: "image", productId: product.product.id, skuId: "*", factKey: "材质", factValue: "PP", status: "draft" },
    { id: "copy-1", type: "copy", productId: product.product.id, skuId: "*", factKey: "材质", factValue: "PP", status: "published" },
    { id: "quote-1", type: "quote", productId: product.product.id, skuId: "*", factKey: "材质", factValue: "PP", status: "draft" },
    { id: "order-1", type: "order", productId: product.product.id, skuId: "*", factKey: "材质", factValue: "PP", status: "fulfilled" },
  ],
});
ok(impact.affected.length === 4, "材质变更找出 4 个受影响对象", JSON.stringify(impact.counts));
ok(impact.affected.find(x => x.id === "order-1").action === "preserve_snapshot", "已成交订单保留快照");
ok(impact.affected.find(x => x.id === "copy-1").action === "create_task", "已发布内容创建任务，不静默改写");

const noQuoteAck = flow.recordAcceptance({ buyer: '测试', decision: 'accept' });
ok(noQuoteAck.ok === false && noQuoteAck.code === 'QUOTE_REQUIRED', '没有报价编号不能生成接受记录', noQuoteAck.code);
const ack = flow.recordAcceptance({
  quoteId: quote.quoteId, quoteVersion: quote.version, buyer: "义乌客户",
  decision: "revise", note: "蓝色改为 300", quote, productVersion: product.product.version,
  facts: product.product.facts, checks: ["规格一致"], files: ["quote.pdf"],
});
ok(ack.ok && ack.next.includes("新版本"), "买方修改生成新版本，不覆盖旧版");

const noEvidence = flow.orderResult({ revenueCny: 140, refundsCny: 140, cogsCny: 50, feesCny: 0, settled: true });
ok(noEvidence.ok === false && noEvidence.code === 'SETTLEMENT_EVIDENCE_REQUIRED', '没有结算凭证不能标实际利润', noEvidence.code);
const result = flow.orderResult({ revenueCny: 140, refundsCny: 140, cogsCny: 50, feesCny: 0, adCny: 0, returnShippingCny: 5, settled: true, settlementRef: 'ST-001', settledAt: '2026-11-19' });
ok(result.profitKind === "actual" && result.profitCny === -55, "有结算凭证的全额退款为负，不冒充利润", `profit=${result.profitCny}`);

// 深圳：输入 220V / 输出 12V，买方要求输出 220V → 兼容性未确认，不能 READY
const sz = flow.createProduct({
  owner: "demo", name: "电源模块",
  skus: [{ id: "m1", name: "电源模块 M1", attributes: { input: "220V", output: "12V" } }],
  facts: [
    { skuId: "m1", key: "输入电压", value: "220V", source: "规格书", evidenceId: "EV-10", validTo: "2027-12-31" },
    { skuId: "m1", key: "输出电压", value: "12V", source: "规格书", evidenceId: "EV-11", validTo: "2027-12-31" },
  ],
});
const szInquiry = flow.parseInquiry({ items: [{ skuId: "m1", qty: 100 }], cartonQty: 20, moq: 50, incoterm: "EXW", destination: "DE", currency: "EUR" }, sz.product);
const szQuote = flow.buildQuote({
  product: sz.product, inquiry: szInquiry,
  pricing: { unitPrice: 80, cartonQty: 20, moq: 50, currency: "EUR", validDays: 7 },
  compatibility: [{ key: "输出电压 220V", confirmed: false }],
});
ok(szQuote.status === "MANUAL" && szQuote.unconfirmed_compatibility.length === 1, "未确认兼容条件不能变正式报价", szQuote.status);

console.log(`\n经营流程核心：${pass} 通过 / ${fail} 失败（共 ${pass + fail} 项）\n`);
process.exit(fail ? 1 : 0);
