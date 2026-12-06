'use strict';
/**
 * 选品诊断（外贸系统）
 *
 * 方法：会计恒等式 + 敏感性分析。
 *   毛利 = 售价 − 货款 − 物流 − 平台佣金 − 支付手续费 − 广告 − 退货预留
 * 所有费率由用户按平台账单填写；系统不内置任何“看起来像官方”的固定费率，
 * 也不编造销量、竞争、趋势数据。
 */

const PLATFORMS = {
  amazon: {
    label: '亚马逊',
    reference: 'https://sell.amazon.com/pricing',
    note: '佣金按品类收取，多数品类 8%–15%，部分品类更高；最低 $0.30；专业计划 $39.99/月。请按你的品类与卖家中心账单填写实际费率。'
  },
  etsy: {
    label: 'Etsy',
    reference: 'https://www.etsy.com/legal/fees/',
    note: '本次未能抓取官方费率页，因此系统不提供固定费率。请按卖家中心账单填写成交费与支付处理费（不同国家/收款方式差异很大）。'
  },
  shopify: {
    label: '独立站',
    reference: 'https://www.shopify.com/pricing',
    note: '支付通道费率随套餐、国家、币种变化；请按你的支付服务商账单填写。'
  },
  shopee: {
    label: 'Shopee',
    reference: 'https://seller.shopee.cn/',
    note: '佣金与活动费按站点、类目、卖家等级不同；请按卖家中心账单填写。'
  },
  tiktok: {
    label: 'TikTok Shop',
    reference: 'https://seller.tiktokglobalshop.com/',
    note: '佣金按站点与类目不同；请按卖家中心账单填写。'
  },
  other: {
    label: '其他平台',
    reference: '',
    note: '请按平台账单填写实际费率。'
  }
};

const MARKETS = { us: '美国', eu: '欧盟', sea: '东南亚', me: '中东', jp: '日本', other: '其他市场' };

const COMPLIANCE = {
  none: { label: '没有特殊合规要求', level: 'ok' },
  battery: { label: '含电池 / 带电', level: 'bad', note: '空运与平台规则都更严，先确认 UN38.3/MSDS 与目的国准入' },
  food: { label: '食品 / 食品接触', level: 'bad', note: '需要目的国食品准入与标签，跨境小包通常走不通' },
  cosmetic: { label: '化妆品 / 护肤', level: 'bad', note: '需要成分与备案，平台对这类目审核更严' },
  children: { label: '儿童 / 婴幼儿', level: 'warn', note: '涉及儿童安全标准与年龄标识，先查目的国要求' },
  religious: { label: '宗教 / 文化敏感元素', level: 'warn', note: '国内法与平台政策双重限制，上架前逐项核对' },
  other: { label: '其他（我自己再核实）', level: 'warn', note: '你选了“其他”，请在报告外单独核对目的国准入' }
};

function num(v, fallback) {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}
function text(v, max) { return String(v == null ? '' : v).trim().slice(0, max); }
function money(n) { return Math.round(n * 100) / 100; }
function pct(n) { return Math.round(n * 1000) / 10; }
function ratio(n) { return Math.round(n * 1000) / 1000; }

function compute(b, overrides) {
  const o = overrides || {};
  const price = o.priceUsd != null ? o.priceUsd : b.priceUsd;
  const cost = o.costUsd != null ? o.costUsd : b.costUsd;
  const logistics = o.logisticsUsd != null ? o.logisticsUsd : b.logisticsUsd;
  const commission = price * b.commissionRate;
  const payment = price * b.paymentRate + b.paymentFixedUsd;
  const ad = price * (o.adRate != null ? o.adRate : b.adRate);
  const returns = price * b.returnRate;
  const gross = price - cost - logistics - commission - payment - ad - returns;
  return {
    revenue: price,
    product_cost: cost,
    logistics: logistics,
    commission: commission,
    payment: payment,
    ad: ad,
    returns: returns,
    gross_profit: money(gross),
    margin: ratio(price > 0 ? gross / price : 0)
  };
}

function diagnose(input) {
  const b = input || {};
  const product = text(b.product, 60);
  if (!product) return { ok: false, code: 'PRODUCT_REQUIRED', msg: '请先填写产品/品类' };

  const market = MARKETS[b.market] ? b.market : 'us';
  const platform = PLATFORMS[b.platform] ? b.platform : 'amazon';
  const p = PLATFORMS[platform];

  const priceUsd = num(b.priceUsd, 0);
  const costCny = num(b.costCny, 0);
  const logisticsCny = num(b.logisticsCny, 0);
  const fx = num(b.fx, 0);
  const commissionRate = num(b.commissionRate, -1);
  const paymentRate = num(b.paymentRate, 0);
  const paymentFixedUsd = num(b.paymentFixedUsd, 0);
  const adRate = num(b.adRate, 0);
  const returnRate = num(b.returnRate, 0);
  const targetMargin = num(b.targetMargin, 0.3);

  if (!(priceUsd > 0)) return { ok: false, code: 'PRICE_REQUIRED', msg: '请填写大于 0 的售价（美元）' };
  if (!(costCny >= 0)) return { ok: false, code: 'COST_INVALID', msg: '采购成本不能为负数' };
  if (!(logisticsCny >= 0)) return { ok: false, code: 'LOGISTICS_INVALID', msg: '物流成本不能为负数' };
  if (!(fx >= 5 && fx <= 10)) return { ok: false, code: 'FX_INVALID', msg: '请填写 5–10 之间的汇率' };
  if (!(commissionRate >= 0 && commissionRate <= 0.6)) return { ok: false, code: 'COMMISSION_REQUIRED', msg: '请按平台账单填写佣金比例（0–60%）' };
  if (!(paymentRate >= 0 && paymentRate <= 0.2)) return { ok: false, code: 'PAYMENT_INVALID', msg: '支付手续费比例请在 0–20% 之间' };
  if (!(paymentFixedUsd >= 0)) return { ok: false, code: 'PAYMENT_INVALID', msg: '支付固定费不能为负数' };
  if (!(adRate >= 0 && adRate <= 0.5)) return { ok: false, code: 'AD_INVALID', msg: '广告占比请在 0–50% 之间' };
  if (!(returnRate >= 0 && returnRate <= 0.3)) return { ok: false, code: 'RETURN_INVALID', msg: '退货预留请在 0–30% 之间' };
  if (!(targetMargin >= 0 && targetMargin <= 0.9)) return { ok: false, code: 'TARGET_INVALID', msg: '目标毛利率请在 0–90% 之间' };

  const competition = ['low', 'medium', 'high', 'unknown'].includes(b.competition) ? b.competition : 'unknown';
  const compliance = COMPLIANCE[b.compliance] ? b.compliance : 'none';

  const base = {
    priceUsd, costUsd: money(costCny / fx), logisticsUsd: money(logisticsCny / fx),
    commissionRate, paymentRate, paymentFixedUsd, adRate, returnRate
  };
  const r = compute(base);
  const totalRate = commissionRate + paymentRate + adRate + returnRate;
  const denom = 1 - totalRate;
  const breakEven = denom > 0 ? money((base.costUsd + base.logisticsUsd + paymentFixedUsd) / denom) : null;
  const targetPrice = (1 - totalRate - targetMargin) > 0
    ? money((base.costUsd + base.logisticsUsd + paymentFixedUsd) / (1 - totalRate - targetMargin))
    : null;
  const maxProductCost = money(priceUsd * (1 - totalRate - targetMargin) - base.logisticsUsd - paymentFixedUsd);

  const sens = [
    { key: 'base', label: '当前填法', ...r },
    { key: 'price_down', label: '售价降 10%', ...compute(base, { priceUsd: priceUsd * 0.9 }) },
    { key: 'cost_up', label: '采购成本涨 10%', ...compute(base, { costUsd: money(base.costUsd * 1.1) }) },
    { key: 'logistics_up', label: '物流涨 20%', ...compute(base, { logisticsUsd: money(base.logisticsUsd * 1.2) }) },
    { key: 'ad_up', label: '广告占比 +5 个点', ...compute(base, { adRate: Math.min(0.5, adRate + 0.05) }) },
    { key: 'worst', label: '最差组合', ...compute(base, {
      priceUsd: priceUsd * 0.9,
      costUsd: money(base.costUsd * 1.1),
      logisticsUsd: money(base.logisticsUsd * 1.2),
      adRate: Math.min(0.5, adRate + 0.05)
    }) }
  ];
  const worst = sens[sens.length - 1];

  const checks = [];
  if (r.margin >= targetMargin) {
    checks.push({ level: 'ok', title: '达到你设定的毛利红线', detail: '当前毛利率 ' + pct(r.margin) + '%，目标 ' + pct(targetMargin) + '%。红线由你设定，不是平台标准。' });
  } else if (r.margin >= 0) {
    checks.push({ level: 'warn', title: '低于你设定的毛利红线', detail: '当前毛利率 ' + pct(r.margin) + '%，目标 ' + pct(targetMargin) + '%；要达标，售价至少约 $' + (targetPrice == null ? '—' : targetPrice) + '，或把货+运费压到 $' + Math.max(0, maxProductCost) + ' 以内。' });
  } else {
    checks.push({ level: 'bad', title: '当前算法下是亏损', detail: '毛利率 ' + pct(r.margin) + '%，卖一件亏 $' + Math.abs(r.gross_profit).toFixed(2) + '。' });
  }
  if (breakEven != null) {
    checks.push(r.revenue > breakEven
      ? { level: 'ok', title: '高于保本价', detail: '保本售价约 $' + breakEven.toFixed(2) + '；当前售价 $' + r.revenue.toFixed(2) + '。' }
      : { level: 'bad', title: '低于保本价', detail: '保本售价约 $' + breakEven.toFixed(2) + '；当前售价 $' + r.revenue.toFixed(2) + '。' });
  }
  checks.push(worst.margin >= 0
    ? { level: 'ok', title: '最差组合下仍不亏', detail: '售价 −10%、成本 +10%、物流 +20%、广告 +5 个点同时发生时，毛利率仍有 ' + pct(worst.margin) + '%。' }
    : { level: 'warn', title: '最差组合会亏', detail: '售价 −10%、成本 +10%、物流 +20%、广告 +5 个点同时发生时，毛利率为 ' + pct(worst.margin) + '%。' });

  const logisticsShare = r.revenue > 0 ? r.logistics / r.revenue : 0;
  checks.push(logisticsShare <= 0.15
    ? { level: 'ok', title: '物流占比可控', detail: '物流约占售价 ' + pct(logisticsShare) + '%。' }
    : { level: 'warn', title: '物流占比偏高', detail: '物流约占售价 ' + pct(logisticsShare) + '%，建议对比集运/海外仓。' });

  if (competition === 'high') checks.push({ level: 'warn', title: '竞争由你判断为“高”', detail: '这是你的判断，不是平台数据；先准备差异化卖点再投广告。' });
  else if (competition === 'unknown') checks.push({ level: 'warn', title: '竞争程度还没判断', detail: '你填了“不清楚”。建议在目标平台搜同类产品，记录前 20 个结果的价格和评论数。' });
  else checks.push({ level: 'ok', title: '竞争由你判断为“' + (competition === 'low' ? '低' : '中') + '”', detail: '这是你的判断，不是平台数据；上架前仍建议人工核对一次。' });

  const comp = COMPLIANCE[compliance];
  checks.push({ level: comp.level, title: '合规：' + comp.label, detail: comp.level === 'ok' ? '没有勾选特殊合规项；目的国准入仍以平台和海关要求为准。' : comp.note });

  const bad = checks.filter((x) => x.level === 'bad').length;
  const warn = checks.filter((x) => x.level === 'warn').length;
  let verdict;
  if (bad > 0) verdict = { level: 'no', label: '先别上架', summary: '有硬性风险没解决（亏损、低于保本价或合规），先把标红的项解决。' };
  else if (r.margin < targetMargin) verdict = { level: 'no', label: '达不到你的毛利红线', summary: '按你填的实际费率和目标毛利，这个价格不成立；先调价或压成本。' };
  else if (worst.margin < 0 || warn > 0) verdict = { level: 'cautious', label: '谨慎做', summary: '当前达到红线，但还有标黄项或最差组合会亏；先小批量试，不要一次压货。' };
  else verdict = { level: 'go', label: '账面上成立', summary: '按你填的数据，当前和最差组合都不亏；下一步是人工验证需求和竞争，系统没有这部分数据。' };

  return {
    ok: true,
    as_of: '2026-11-18',
    method: '会计恒等式 + 敏感性分析；费率由你按平台账单填写，系统未接入平台后台，未编造销量/竞争/趋势数据。',
    input: {
      product, market, market_label: MARKETS[market],
      platform, platform_label: p.label,
      price_usd: money(priceUsd),
      cost_cny: money(costCny), logistics_cny: money(logisticsCny), fx,
      commission_rate: commissionRate, payment_rate: paymentRate, payment_fixed_usd: paymentFixedUsd,
      ad_rate: adRate, return_rate: returnRate, target_margin: targetMargin,
      competition, compliance
    },
    calc: {
      revenue_usd: money(r.revenue),
      product_cost_usd: money(r.product_cost),
      logistics_usd: money(r.logistics),
      commission_usd: money(r.commission),
      payment_usd: money(r.payment),
      ad_usd: money(r.ad),
      returns_usd: money(r.returns),
      gross_profit_usd: r.gross_profit,
      gross_margin: r.margin,
      break_even_price_usd: breakEven,
      target_price_usd: targetPrice,
      max_product_cost_usd: maxProductCost
    },
    sensitivity: sens,
    verdict, checks,
    next_steps: [
      { label: '去建商品', view: 'listings' },
      { label: '去写商品介绍', view: 'factory' },
      { label: '去算发货运费', view: 'logistics' }
    ],
    references: [
      {
        label: 'Amazon 销售费用（官方）',
        url: 'https://sell.amazon.com/pricing',
        note: '佣金按品类收取，多数品类 8%–15%，部分更高；最低 $0.30；专业计划 $39.99/月。检索日期 2026-11-18。'
      },
      {
        label: 'Etsy 费用政策（官方）',
        url: 'https://www.etsy.com/legal/fees/',
        note: '本次抓取失败，未采用任何固定费率；请按卖家中心账单填写。'
      },
      {
        label: 'Shopify 定价（官方）',
        url: 'https://www.shopify.com/pricing',
        note: '支付费率随套餐、国家、币种变化；请按支付服务商账单填写。'
      },
      {
        label: 'Shopee 卖家中心',
        url: 'https://seller.shopee.cn/',
        note: '佣金与活动费按站点、类目、卖家等级不同；以卖家中心为准。'
      },
      {
        label: 'TikTok Shop 卖家中心',
        url: 'https://seller.tiktokglobalshop.com/',
        note: '佣金按站点与类目不同；以卖家中心为准。'
      }
    ],
    data_gaps: [
      '目标平台的真实销量、搜索量和竞品价格：未接入，需要你人工核对或后续接平台授权',
      '目的国关税、增值税与合规准入：未接入，按海关和平台官方要求核对',
      '真实退货率和广告实际成本：报告用的是你填的预留比例，不是历史账单',
      '汇率风险：报告按你填的单一汇率计算，没有做汇率波动情景'
    ]
  };
}

module.exports = { diagnose, PLATFORMS, MARKETS, COMPLIANCE };
