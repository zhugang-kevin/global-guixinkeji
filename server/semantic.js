// ============================================================
// semantic.js — 语义层（跨模块统一业务实体与字段名）
// ------------------------------------------------------------
// 为什么需要：此前 settlement / customs / logistics / listing 各自
// 用自己的字段名（toCountry vs destCountry、declaredValueUsd vs
// amountUsd、price vs priceUsd），跨模块拼装时靠人肉对齐 → 必然错。
// 本模块把「订单 / 结算 / 报关 / 运单 / Listing / 供给 / 变更」定义为
// 统一语义实体，字段名、类型、必填项、别名全部机器可校验：
//   - normalize(entity, obj)：把别名字段收敛为规范字段（真实改写数据）
//   - check(entity, obj)：按语义契约校验（真实拒绝不合规数据）
//   - describe()：对外暴露语义契约，供前端与第三方对接使用
// 零依赖。
// ============================================================

const platforms = require('./platforms');

const ENTITIES = {
  // 店铺：账号资产容器（一个平台可有多家店）
  store: {
    desc: '店铺账本：商品/订单/回款按店归属；platform 只是在哪里卖的标签',
    fields: {
      id: { type: 'string' },
      owner: { type: 'string' },
      name: { type: 'string', required: true },
      platform: { type: 'string', required: true },
      shopUrl: { type: 'string' },
      shopifyDomain: { type: 'string' },
      shopifyPublicationId: { type: 'string' },
      shopifyLocationId: { type: 'string' },
      shopifyAutoPublish: { type: 'boolean' },
      country: { type: 'string' },
      status: { type: 'string', enum: ['active', 'paused', 'closed'] },
      openedAt: { type: 'string' },
      note: { type: 'string' },
      createdAt: { type: 'string' },
      updatedAt: { type: 'string' }
    },
    aliases: { shopName: 'name', shop: 'name', channel: 'platform' },
    required: ['name', 'platform']
  },

  // 上游：手作供给（产能 / 库存 / 交期）
  supply: {
    desc: '上游手作供给记录：可售数量、产能交期、单位成本',
    fields: {
      id: { type: 'string' },
      owner: { type: 'string' },
      product: { type: 'string', required: true },
      category: { type: 'string' },
      artisan: { type: 'string' },
      qtyAvailable: { type: 'number', required: true, min: 0 },
      leadTimeDays: { type: 'number', min: 0 },
      unitCostCny: { type: 'number', min: 0 },
      status: { type: 'string', enum: ['available', 'reserved', 'soldout', 'paused'] },
      createdAt: { type: 'string' }
    },
    aliases: { qty: 'qtyAvailable', stock: 'qtyAvailable', leadTime: 'leadTimeDays', cost: 'unitCostCny', costCny: 'unitCostCny' },
    required: ['product', 'qtyAvailable']
  },

  // 中游：Listing 资产
  listing: {
    desc: '中游 Listing 资产：平台可售商品',
    fields: {
      id: { type: 'string' },
      owner: { type: 'string' },
      title: { type: 'string', required: true },
      desc: { type: 'string' },
      metaTitle: { type: 'string' },
      metaDescription: { type: 'string' },
      tags: { type: 'array', of: 'string' },
      type: { type: 'string' },
      material: { type: 'string' },
      craft: { type: 'string' },
      priceUsd: { type: 'number', min: 0 },
      weightKg: { type: 'number', min: 0 },
      destCountry: { type: 'string' },
      status: { type: 'string', enum: ['draft', 'listed', 'archived'] },
      source: { type: 'string' },
      seoScore: { type: 'number' },
      supplyId: { type: 'string' },
      orderNo: { type: 'string' },
      storeId: { type: 'string' },
      platform: { type: 'string' },
      shopifyHandle: { type: 'string' },
      shopifySku: { type: 'string' },
      shopifyImages: { type: 'array' },
      shopifyVariants: { type: 'array' },
      createdAt: { type: 'string' },
      updatedAt: { type: 'string' }
    },
    aliases: { price: 'priceUsd', amount: 'priceUsd', priceUsd: 'priceUsd', toCountry: 'destCountry', country: 'destCountry', weight: 'weightKg', shopId: 'storeId', store: 'storeId', channel: 'platform' },
    required: ['title']
  },

  // 签收记录：绑定内容核对码的两个人工签字
  listingSignoff: {
    desc: 'Listing 审稿与项目负责人签收记录：签字绑定内容核对码，内容改动即失效',
    fields: {
      id: { type: 'string' },
      owner: { type: 'string' },
      listingId: { type: 'string' },
      contentHash: { type: 'string' },
      title: { type: 'string' },
      snapshot: { type: 'object' },
      reviewerUser: { type: 'string' },
      reviewer: { type: 'object' },
      ownerSign: { type: 'object' },
      submittedAt: { type: 'string' },
      createdAt: { type: 'string' },
      updatedAt: { type: 'string' }
    },
    aliases: {},
    required: []
  },

  // 下游：海外成交订单
  order: {
    desc: '下游海外渠道成交订单（Etsy/Amazon/Shopify 等）',
    fields: {
      id: { type: 'string' },
      owner: { type: 'string' },
      orderNo: { type: 'string', required: true },
      listingId: { type: 'string' },
      supplyId: { type: 'string' },
      qty: { type: 'number', required: true, min: 1 },
      amountUsd: { type: 'number', required: true, min: 0 },
      currency: { type: 'string' },
      platform: { type: 'string' },
      storeId: { type: 'string' },
      destCountry: { type: 'string' },
      buyerName: { type: 'string' },
      email: { type: 'string' },
      phone: { type: 'string' },
      shippingName: { type: 'string' },
      address1: { type: 'string' },
      address2: { type: 'string' },
      city: { type: 'string' },
      province: { type: 'string' },
      zip: { type: 'string' },
      country: { type: 'string' },
      externalId: { type: 'string' },
      customerId: { type: 'string' },
      fulfillmentStatus: { type: 'string' },
      trackingNumbers: { type: 'array', of: 'string' },
      trackingUrls: { type: 'array', of: 'string' },
      refundStatus: { type: 'string', enum: ['none', 'partial', 'full'] },
      refundedAmount: { type: 'number', min: 0 },
      refundIds: { type: 'array', of: 'string' },
      piiMissing: { type: 'boolean' },
      note: { type: 'string' },
      status: { type: 'string', enum: ['paid', 'fulfilled', 'shipped', 'settled', 'cancelled'] },
      createdAt: { type: 'string' }
    },
    aliases: { price: 'amountUsd', totalUsd: 'amountUsd', amount: 'amountUsd', quantity: 'qty', toCountry: 'destCountry', country: 'destCountry', orderId: 'orderNo' },
    required: ['orderNo', 'qty', 'amountUsd']
  },

  // 结算结汇（钱回路）
  settlement: {
    desc: '结算结汇单：平台销售 → 收款商 → 结汇 → 国内账户',
    fields: {
      id: { type: 'string' },
      owner: { type: 'string' },
      date: { type: 'string' },
      orderNo: { type: 'string' },
      platform: { type: 'string' },
      storeId: { type: 'string' },
      currency: { type: 'string' },
      grossAmount: { type: 'number', required: true, min: 0 },
      platformFee: { type: 'number', min: 0 },
      paymentProvider: { type: 'string', enum: ['PingPong', '万里汇', 'PayPal'] },
      providerFee: { type: 'number', min: 0 },
      netForeign: { type: 'number' },
      fxRate: { type: 'number', required: true, min: 0 },
      cnyAmount: { type: 'number' },
      fxFee: { type: 'number', min: 0 },
      cnyNet: { type: 'number' },
      domesticAccount: { type: 'string' },
      status: { type: 'string', enum: ['pending', 'reconciled'] },
      note: { type: 'string' },
      createdAt: { type: 'string' }
    },
    aliases: { gross: 'grossAmount', grossUsd: 'grossAmount', fx: 'fxRate', rate: 'fxRate', fee: 'providerFee', net: 'netForeign' },
    required: ['grossAmount', 'fxRate']
  },

  // 9610 报关批次
  customsBatch: {
    desc: '9610 跨境电商零售出口报关批次',
    fields: {
      id: { type: 'string' },
      owner: { type: 'string' },
      batchNo: { type: 'string' },
      declareDate: { type: 'string' },
      declareType: { type: 'string', enum: ['清单核放', '汇总申报'] },
      carrier: { type: 'string' },
      trackingNos: { type: 'array', of: 'string' },
      orderNo: { type: 'string' },
      items: { type: 'array', of: 'object', required: true, min: 1 },
      totalQty: { type: 'number' },
      totalWeightKg: { type: 'number' },
      totalAmountUsd: { type: 'number' },
      status: { type: 'string', enum: ['draft', 'submitted', 'released'] },
      note: { type: 'string' },
      customsCode: { type: 'string' },
      portCode: { type: 'string' },
      podCode: { type: 'string' },
      ebpCode: { type: 'string' },
      ebpName: { type: 'string' },
      logisticsCode: { type: 'string' },
      logisticsName: { type: 'string' },
      logisticsNo: { type: 'string' },
      agentCode: { type: 'string' },
      agentName: { type: 'string' },
      ebcCode: { type: 'string' },
      ebcName: { type: 'string' },
      ownerCode: { type: 'string' },
      ownerName: { type: 'string' },
      copCode: { type: 'string' },
      copName: { type: 'string' },
      copNo: { type: 'string' },
      dxpId: { type: 'string' },
      exportDate: { type: 'string' },
      statisticsFlag: { type: 'string', enum: ['A', 'B'] },
      tradeMode: { type: 'string' },
      trafMode: { type: 'string' },
      wrapType: { type: 'string' },
      trafName: { type: 'string' },
      voyageNo: { type: 'string' },
      billNo: { type: 'string' },
      totalPackageNo: { type: 'string' },
      loctNo: { type: 'string' },
      freight: { type: 'number', min: 0 },
      insuredFee: { type: 'number', min: 0 },
      freightCurrency: { type: 'string' },
      insuredCurrency: { type: 'string' },
      createdAt: { type: 'string' }
    },
    aliases: { no: 'batchNo', orderNos: 'trackingNos', tracking: 'trackingNos' },
    required: ['items']
  },

  // 物流运单
  shipment: {
    desc: '物流运单（4PX / 云途 / 燕文 等）',
    fields: {
      id: { type: 'string' },
      owner: { type: 'string' },
      orderNo: { type: 'string' },
      carrier: { type: 'string' },
      service: { type: 'string' },
      fromWh: { type: 'string' },
      destCountry: { type: 'string' },
      toName: { type: 'string' },
      weightKg: { type: 'number', required: true, min: 0 },
      amountUsd: { type: 'number', min: 0 },
      trackingNo: { type: 'string' },
      status: { type: 'string', enum: ['created', 'in_transit', 'delivered', 'exception'] },
      costCny: { type: 'number' },
      shippedAt: { type: 'string' },
      deliveredAt: { type: 'string' },
      events: { type: 'array', of: 'object' },
      note: { type: 'string' },
      createdAt: { type: 'string' }
    },
    aliases: { toCountry: 'destCountry', country: 'destCountry', declaredValueUsd: 'amountUsd', valueUsd: 'amountUsd', priceUsd: 'amountUsd', weight: 'weightKg', track: 'trackingNo' },
    required: ['weightKg']
  },

  // 变更上下文（PR 上下文）
  change: {
    desc: '关键变更上下文：谁改、为何改、影响什么（可审计回溯）',
    fields: {
      id: { type: 'string' },
      title: { type: 'string', required: true },
      why: { type: 'string', required: true },
      impact: { type: 'string', required: true },
      author: { type: 'string', required: true },
      ticket: { type: 'string' },
      links: { type: 'array', of: 'string' },
      records: { type: 'array', of: 'string' },
      createdAt: { type: 'string' }
    },
    aliases: { reason: 'why', desc: 'why', note: 'why' },
    required: ['title', 'why', 'impact', 'author']
  }
};

function isPlainObject(v) { return !!v && typeof v === 'object' && !Array.isArray(v); }

function fieldOf(entity, name) {
  const e = ENTITIES[entity];
  if (!e) return null;
  return e.fields[name] || null;
}

// 别名 → 规范字段名
function canonicalName(entity, name) {
  const e = ENTITIES[entity];
  if (!e) return name;
  if (e.fields[name]) return name;
  if (e.aliases && e.aliases[name]) return e.aliases[name];
  return name;
}

// 真实改写：把别名字段收敛为规范字段（保持原字段不删，便于下游 core 兼容）
function normalize(entity, obj) {
  const e = ENTITIES[entity];
  if (!e) return Object.assign({}, obj || {});
  const out = Object.assign({}, obj || {});
  for (const alias in e.aliases) {
    const target = e.aliases[alias];
    if (alias === target) continue;
    if (out[target] === undefined && out[alias] !== undefined) out[target] = out[alias];
  }
  // 类型收敛：数值字段转数字；数组字段确保是数组
  for (const f in e.fields) {
    const spec = e.fields[f];
    if (out[f] === undefined || out[f] === null) continue;
    if (spec.type === 'number') {
      const n = Number(out[f]);
      out[f] = Number.isFinite(n) ? n : out[f];
    } else if (spec.type === 'array') {
      if (!Array.isArray(out[f])) out[f] = [out[f]];
    } else if (spec.type === 'string') {
      if (typeof out[f] !== 'string') out[f] = String(out[f]);
    }
  }
  return out;
}

// 语义校验：必填 + 类型 + 范围 + 枚举（真实拒绝，不静默通过）
// opts.partial = true 时跳过"必填"检查（用于局部更新接口的补丁语义）
function check(entity, obj, opts) {
  opts = opts || {};
  const e = ENTITIES[entity];
  if (!e) return { ok: true, errors: [], skipped: true };
  const errors = [];
  const data = obj || {};
  const required = (e.required || []).concat(
    Object.keys(e.fields).filter(k => e.fields[k].required)
  );
  const seen = new Set();
  for (const f of required) {
    if (seen.has(f)) continue; seen.add(f);
    const v = data[f];
    if (v === undefined || v === null || v === '') {
      if (opts.partial) continue;   // 补丁语义：局部更新不要求全量字段
      errors.push({ field: f, msg: '缺少必填字段 ' + f });
    }
  }
  for (const f in e.fields) {
    const spec = e.fields[f];
    const v = data[f];
    if (v === undefined || v === null || v === '') continue;
    if (spec.type === 'number') {
      const n = Number(v);
      if (!Number.isFinite(n)) { errors.push({ field: f, msg: f + ' 必须是数值' }); continue; }
      if (spec.min !== undefined && n < spec.min) errors.push({ field: f, msg: f + ' 不得小于 ' + spec.min });
    } else if (spec.type === 'string') {
      if (typeof v !== 'string') { errors.push({ field: f, msg: f + ' 必须是字符串' }); continue; }
      if (spec.enum && !spec.enum.includes(v)) errors.push({ field: f, msg: f + ' 取值非法（允许：' + spec.enum.join('/') + '）' });
    } else if (spec.type === 'array') {
      if (!Array.isArray(v)) { errors.push({ field: f, msg: f + ' 必须是数组' }); continue; }
      if (spec.min !== undefined && v.length < spec.min) errors.push({ field: f, msg: f + ' 至少需要 ' + spec.min + ' 项' });
      if (spec.of && spec.of !== 'object') {
        for (let i = 0; i < v.length; i++) {
          if (typeof v[i] !== spec.of) { errors.push({ field: f + '[' + i + ']', msg: '元素类型须为 ' + spec.of }); break; }
        }
      }
    }
  }
  return { ok: errors.length === 0, errors, entity };
}

// 跨模块字段映射表（对外说明用）
function describe() {
  const out = {};
  for (const k in ENTITIES) {
    const e = ENTITIES[k];
    out[k] = {
      desc: e.desc,
      required: (e.required || []).concat(Object.keys(e.fields).filter(x => e.fields[x].required)).filter((v, i, a) => a.indexOf(v) === i),
      fields: Object.keys(e.fields),
      aliases: e.aliases || {}
    };
  }
  return out;
}

module.exports = { ENTITIES, normalize, check, describe, canonicalName, isPlainObject };
