// ============================================================
// customs-core.js — 9610 跨境电商零售出口 报关中台
// 监管方式 9610：清单核放、汇总申报（北京海关口径）。
// 本模块做：报关批次 CRUD、自动合计、清单(manifest)生成、状态机。
// 注意：实际申报需通过"单一窗口"或货代/报关行 API；本模块只生成待申报数据。
//       submitted / released 是**本地人工状态标记**，不是官方申报/放行结果：
//       批次对象显式携带 declarationSource=local-manual-state、
//       officialReceipt=false、officialReceiptNo=null，接口响应同步披露，
//       前端也必须标"（人工标记）"，不得让用户误以为已取得海关回执。
// ============================================================
const store = require('./store');
const FILE = 'customs.json';

const MANUAL_DECLARATION = {
  declarationSource: 'local-manual-state',
  officialReceipt: false,
  officialReceiptNo: null,
  declarationNote: '本状态为系统内人工标记，未接入单一窗口/报关行，未取得官方申报或放行回执；正式结果以报关行回执为准'
};

// HS 参考表（仅作录入提示，待以《中华人民共和国进出口税则》/报关行确认为准）
const HS_REF = [
  { hs: '7113.11', nameCn: '银制首饰(镶嵌)', nameEn: 'Silver jewellery, plated/set', note: '纯银/镀银；藏银(合金)可能归入 7117，待报关行确认' },
  { hs: '7117.19', nameCn: '仿首饰(贱金属)', nameEn: 'Imitation jewellery, base metal', note: '藏银多为铜锡合金，优先考虑此税号' },
  { hs: '6110.19', nameCn: '动物细毛针织衫', nameEn: 'Knitted sweater, fine animal hair', note: '牦牛绒针织，待确认' },
  { hs: '6214.30', nameCn: '羊毛/动物细毛披巾', nameEn: 'Shawl, wool/fine animal hair', note: '牦牛绒围巾' },
  { hs: '4419.00', nameCn: '木制餐具/厨房用具', nameEn: 'Tableware/kitchenware, wood', note: '木碗，出口需 IPPC 熏蒸标识' }
];

function loadAll() { return store.load(FILE, []); }
function saveAll(arr) { store.save(FILE, arr); }
const ALL = '*';                 // ALL = 跨租户视图（仅平台主 Super Admin）
function visible(owner) {
  const arr = loadAll();
  if (!owner || owner === ALL) return arr;
  return arr.filter(x => x.owner === owner);
}
function canAccess(rec, owner) {
  if (!rec) return false;
  if (!owner || owner === ALL) return true;
  return rec.owner === owner;
}
function list(owner) {
  return visible(owner).map(b => Object.assign({}, b, { completeness: completeness(b) }));
}
// 报关批次号：**全局唯一**（跨租户）。
// 历史缺陷：原来按"当前 owner 已有批次数 +1"推导 → 两个租户会拿到**同一个 batchNo**，
// 而 batchNo 是报关清单对外标识，重复会导致清单与单一窗口对不上。
// 现在取所有批次里当年最大的序号 +1（用 max 而非 count，删过批次也不会撞号）。
function nextBatchNo() {
  const y = new Date().getFullYear();
  const prefix = 'CUS-' + y + '-';
  const arr = loadAll().filter(x => x.batchNo && x.batchNo.indexOf(prefix) === 0);
  let max = 0;
  for (const x of arr) {
    const m = /(\d+)\s*$/.exec(x.batchNo);
    if (m) max = Math.max(max, parseInt(m[1], 10) || 0);
  }
  return prefix + String(max + 1).padStart(4, '0');
}

const DECLARE_TYPES = ['清单核放', '汇总申报'];
const STATUSES = ['draft', 'submitted', 'released'];

// ---------- 报关资料字段（报关行实际会要的） ----------
// 这里只做“录入 + 完整度提示 + 清单导出”，不做税则判断，也不冒充官方申报。
const BATCH_LABELS = {
  domesticConsignor: '境内收发货人',
  domesticConsignorCode: '境内收发货人统一社会信用代码',
  overseasConsignee: '境外收发货人',
  overseasAddress: '境外收发货人地址',
  ecommerceEnterprise: '电商企业',
  ecommercePlatform: '电商平台',
  logisticsEnterprise: '物流企业',
  tradeCountry: '贸易国',
  originCountry: '原产国',
  batchDestCountry: '目的国',
  transportMode: '运输方式',
  tradeTerms: '成交方式',
  currency: '币制',
  grossWeightKg: '毛重（kg）',
  packageCount: '件数',
  packageType: '包装种类',
  invoiceNo: '发票号',
  contractNo: '合同号',
  destinationPort: '目的港',
  licenseNo: '许可证/证书编号',
  marks: '标记唛码',
  carrier: '承运商'
};
const ITEM_LABELS = {
  orderNo: '订单号',
  trackingNo: '运单号',
  sku: '货号',
  hsCode: 'HS 编码',
  nameCn: '中文品名',
  nameEn: '英文品名',
  model: '规格型号',
  brand: '品牌',
  qty: '数量',
  unit: '单位',
  unitPrice: '单价（USD）',
  amountUsd: '总价（USD）',
  currency: '币制',
  originCountry: '原产国',
  destCountry: '目的国',
  weightKg: '净重（kg）',
  grossWeightKg: '毛重（kg）',
  licenseNo: '许可证/证书编号'
};
const REQUIRED_BATCH = [
  'domesticConsignor', 'domesticConsignorCode', 'overseasConsignee',
  'tradeCountry', 'transportMode', 'tradeTerms', 'currency',
  'grossWeightKg', 'packageCount', 'packageType', 'invoiceNo'
];
const RECOMMENDED_BATCH = [
  'ecommerceEnterprise', 'ecommercePlatform', 'logisticsEnterprise',
  'originCountry', 'batchDestCountry', 'destinationPort', 'contractNo', 'marks', 'licenseNo'
];
const REQUIRED_ITEM = ['orderNo', 'hsCode', 'nameCn', 'nameEn', 'qty', 'unit', 'weightKg', 'amountUsd', 'destCountry'];
const RECOMMENDED_ITEM = ['trackingNo', 'model', 'brand', 'unitPrice', 'currency', 'originCountry', 'grossWeightKg', 'licenseNo'];

function txt(v) { return v === undefined || v === null ? '' : String(v).trim(); }
function filled(v) { return txt(v) !== ''; }
function numOrNull(v) {
  if (v === undefined || v === null || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

// 完整度只对“报关资料”负责：缺项如实列出，不阻止存草稿，也不假装齐全。
function completeness(b) {
  b = b || {};
  const items = Array.isArray(b.items) ? b.items : [];
  const missing = [];
  const recommended = [];
  for (const f of REQUIRED_BATCH) if (!filled(b[f])) missing.push({ field: f, label: BATCH_LABELS[f] || f });
  for (const f of RECOMMENDED_BATCH) if (!filled(b[f])) recommended.push({ field: f, label: BATCH_LABELS[f] || f });
  items.forEach((it, i) => {
    for (const f of REQUIRED_ITEM) if (!filled(it[f])) missing.push({ field: f, label: '第 ' + (i + 1) + ' 条 ' + (ITEM_LABELS[f] || f), item: i + 1 });
    for (const f of RECOMMENDED_ITEM) if (!filled(it[f])) recommended.push({ field: f, label: '第 ' + (i + 1) + ' 条 ' + (ITEM_LABELS[f] || f), item: i + 1 });
  });
  const total = REQUIRED_BATCH.length + items.length * REQUIRED_ITEM.length;
  const got = total - missing.length;
  const score = total > 0 ? Math.round(got / total * 100) : 0;
  return {
    ok: missing.length === 0,
    score,
    missing,
    recommended,
    requiredTotal: total,
    note: missing.length
      ? '还缺 ' + missing.length + ' 项报关行常要的资料；缺项不影响存草稿，但不能当成资料齐全的正式清单。'
      : '必填的报关资料已齐全；仍以报关行审核结果为准。'
  };
}

function csvCell(v) {
  const s = txt(v);
  return '"' + s.replace(/"/g, '""') + '"';
}


function computeTotals(items) {
  let qty = 0, w = 0, amt = 0, gross = 0, grossSeen = false;
  for (const it of items || []) {
    qty += Number(it.qty) || 0;
    w += Number(it.weightKg) || 0;
    amt += Number(it.amountUsd) || 0;
    const g = Number(it.grossWeightKg);
    if (Number.isFinite(g) && g > 0) { gross += g; grossSeen = true; }
  }
  return {
    totalQty: qty,
    totalWeightKg: Math.round(w * 1000) / 1000,
    totalAmountUsd: Math.round(amt * 100) / 100,
    totalGrossWeightKg: grossSeen ? Math.round(gross * 1000) / 1000 : null
  };
}
function validateItem(it) {
  if (!it || !it.nameCn || !it.nameEn) return 'nameCn/nameEn 必填';
  if (!Number.isFinite(Number(it.qty)) || Number(it.qty) <= 0) return 'qty 必须为正数';
  if (!Number.isFinite(Number(it.weightKg)) || Number(it.weightKg) <= 0) return 'weightKg 必须为正数';
  if (!Number.isFinite(Number(it.amountUsd)) || Number(it.amountUsd) < 0) return 'amountUsd 必须非负数';
  return null;
}

function addBatch(rec, owner) {
  rec = rec || {};
  const items = Array.isArray(rec.items) ? rec.items : [];
  if (!items.length) return { ok: false, code: 'INVALID', msg: '报关明细不能为空' };
  for (let i = 0; i < items.length; i++) {
    const err = validateItem(items[i]);
    if (err) return { ok: false, code: 'INVALID', msg: '第' + (i + 1) + '条明细：' + err };
  }
  // 申报类型不能静默兜底：非法值必须显式拒绝，否则录入人以为选的是「汇总申报」，
  // 系统却悄悄写成「清单核放」，清单与真实申报口径对不上。
  let declareType = '清单核放';
  if (rec.declareType !== undefined && rec.declareType !== null && rec.declareType !== '') {
    if (!DECLARE_TYPES.includes(rec.declareType))
      return { ok: false, code: 'INVALID', msg: 'declareType 非法，只允许：' + DECLARE_TYPES.join(' / ') };
    declareType = rec.declareType;
  }
  const t = computeTotals(items);
  const b = {
    id: 'CB-' + Date.now().toString(36),
    owner: owner || 'unknown',
    batchNo: nextBatchNo(),
    declareDate: rec.declareDate || new Date().toISOString().slice(0, 10),
    declareType,
    carrier: rec.carrier || '',
    trackingNos: Array.isArray(rec.trackingNos) ? rec.trackingNos : [],
    domesticConsignor: txt(rec.domesticConsignor),
    domesticConsignorCode: txt(rec.domesticConsignorCode),
    overseasConsignee: txt(rec.overseasConsignee),
    overseasAddress: txt(rec.overseasAddress),
    ecommerceEnterprise: txt(rec.ecommerceEnterprise),
    ecommercePlatform: txt(rec.ecommercePlatform),
    logisticsEnterprise: txt(rec.logisticsEnterprise),
    tradeCountry: txt(rec.tradeCountry),
    originCountry: txt(rec.originCountry),
    batchDestCountry: txt(rec.batchDestCountry),
    transportMode: txt(rec.transportMode),
    tradeTerms: txt(rec.tradeTerms),
    currency: txt(rec.currency) || 'USD',
    grossWeightKg: numOrNull(rec.grossWeightKg),
    packageCount: numOrNull(rec.packageCount),
    packageType: txt(rec.packageType),
    invoiceNo: txt(rec.invoiceNo),
    contractNo: txt(rec.contractNo),
    destinationPort: txt(rec.destinationPort),
    licenseNo: txt(rec.licenseNo),
    marks: txt(rec.marks),
    items,
    ...t,
    status: 'draft',
    submittedAt: null, releasedAt: null,
    // 人工状态标记：从创建起就显式声明"未取得官方回执"，避免后续状态被误读
    ...MANUAL_DECLARATION,
    note: rec.note || '',
    createdAt: new Date().toISOString()
  };
  const arr = loadAll(); arr.push(b); saveAll(arr);
  return { ok: true, batch: b, completeness: completeness(b) };
}

function get(id, owner) {
  const key = txt(id);
  if (!key) return null;
  const arr = loadAll();
  const rec = arr.find(x => x.id === key) || arr.find(x => x.batchNo === key);
  return canAccess(rec, owner) ? rec : null;
}
function update(id, patch, owner) {
  const arr = loadAll(); const i = arr.findIndex(x => x.id === id);
  if (i < 0) return { ok: false, code: 'NOT_FOUND', msg: '报关批次不存在' };
  if (!canAccess(arr[i], owner)) return { ok: false, code: 'FORBIDDEN', msg: '无权操作他人报关批次' };
  const b = arr[i];
  if (b.status !== 'draft') return { ok: false, code: 'LOCKED', msg: '已申报批次不可修改' };
  if (patch.declareType !== undefined && patch.declareType !== null && patch.declareType !== '') {
    if (!DECLARE_TYPES.includes(patch.declareType))
      return { ok: false, code: 'INVALID', msg: 'declareType 非法，只允许：' + DECLARE_TYPES.join(' / ') };
    b.declareType = patch.declareType;
  }
  if (patch.carrier !== undefined) b.carrier = patch.carrier;
  if (patch.note !== undefined) b.note = patch.note;
  if (Array.isArray(patch.trackingNos)) b.trackingNos = patch.trackingNos;
  for (const f of [
    'domesticConsignor', 'domesticConsignorCode', 'overseasConsignee', 'overseasAddress',
    'ecommerceEnterprise', 'ecommercePlatform', 'logisticsEnterprise', 'tradeCountry',
    'originCountry', 'batchDestCountry', 'transportMode', 'tradeTerms', 'currency',
    'packageType', 'invoiceNo', 'contractNo', 'destinationPort', 'licenseNo', 'marks'
  ]) {
    if (patch[f] !== undefined) b[f] = txt(patch[f]);
  }
  if (patch.grossWeightKg !== undefined) b.grossWeightKg = numOrNull(patch.grossWeightKg);
  if (patch.packageCount !== undefined) b.packageCount = numOrNull(patch.packageCount);
  if (Array.isArray(patch.items)) {
    for (let i2 = 0; i2 < patch.items.length; i2++) {
      const err = validateItem(patch.items[i2]);
      if (err) return { ok: false, code: 'INVALID', msg: '第' + (i2 + 1) + '条明细：' + err };
    }
    b.items = patch.items; Object.assign(b, computeTotals(patch.items));
  }
  arr[i] = b; saveAll(arr);
  return { ok: true, batch: b, completeness: completeness(b) };
}
function remove(id, owner) {
  const arr = loadAll(); const i = arr.findIndex(x => x.id === id);
  if (i < 0) return { ok: false, code: 'NOT_FOUND', msg: '报关批次不存在' };
  if (!canAccess(arr[i], owner)) return { ok: false, code: 'FORBIDDEN', msg: '无权删除他人报关批次' };
  if (arr[i].status !== 'draft') return { ok: false, code: 'LOCKED', msg: '已申报批次不可删除' };
  arr.splice(i, 1); saveAll(arr); return { ok: true };
}
function setState(id, next, owner) {
  const arr = loadAll(); const i = arr.findIndex(x => x.id === id);
  if (i < 0) return { ok: false, code: 'NOT_FOUND', msg: '报关批次不存在' };
  if (!canAccess(arr[i], owner)) return { ok: false, code: 'FORBIDDEN', msg: '无权操作他人报关批次' };
  const b = arr[i];
  if (next === 'submitted') {
    if (b.status !== 'draft') return { ok: false, code: 'BAD_TRANSITION', msg: '仅草稿可提交' };
    const c = completeness(b);
    if (!c.ok) {
      return {
        ok: false, code: 'INCOMPLETE',
        msg: '报关资料还不完整，不能标记为已申报；先补齐 ' + c.missing.map(x => x.label).slice(0, 6).join('、') + (c.missing.length > 6 ? ' 等 ' + c.missing.length + ' 项' : ''),
        missing: c.missing, completeness: c
      };
    }
    b.status = 'submitted'; b.submittedAt = new Date().toISOString();
  } else if (next === 'released') {
    if (b.status !== 'submitted') return { ok: false, code: 'BAD_TRANSITION', msg: '仅已申报可放行' };
    b.status = 'released'; b.releasedAt = new Date().toISOString();
  } else return { ok: false, code: 'INVALID', msg: '未知状态' };
  // 兼容旧批次：状态变更时补齐人工标记，杜绝"旧记录看起来像官方申报"
  Object.assign(b, MANUAL_DECLARATION);
  arr[i] = b; saveAll(arr);
  return {
    ok: true, batch: b,
    declarationSource: b.declarationSource,
    officialReceipt: b.officialReceipt,
    officialReceiptNo: b.officialReceiptNo,
    note: b.declarationNote
  };
}

// 清单生成：供单一窗口/货代录入的 CSV 文本（不是官方回执）
function generateManifest(id, owner) {
  const b = get(id, owner);
  if (!b) return { ok: false, code: 'NOT_FOUND', msg: '报关批次不存在' };
  const c = completeness(b);
  const meta = [
    '境内收发货人=' + (b.domesticConsignor || ''),
    '统一社会信用代码=' + (b.domesticConsignorCode || ''),
    '境外收发货人=' + (b.overseasConsignee || ''),
    '电商企业=' + (b.ecommerceEnterprise || ''),
    '电商平台=' + (b.ecommercePlatform || ''),
    '物流企业=' + (b.logisticsEnterprise || ''),
    '贸易国=' + (b.tradeCountry || ''),
    '原产国=' + (b.originCountry || ''),
    '目的国=' + (b.batchDestCountry || ''),
    '运输方式=' + (b.transportMode || ''),
    '成交方式=' + (b.tradeTerms || ''),
    '币制=' + (b.currency || ''),
    '毛重kg=' + (b.grossWeightKg === null || b.grossWeightKg === undefined ? '' : b.grossWeightKg),
    '件数=' + (b.packageCount === null || b.packageCount === undefined ? '' : b.packageCount),
    '包装=' + (b.packageType || ''),
    '发票号=' + (b.invoiceNo || ''),
    '合同号=' + (b.contractNo || ''),
    '目的港=' + (b.destinationPort || ''),
    '许可证/证书=' + (b.licenseNo || ''),
    '唛头=' + (b.marks || '')
  ].join(' | ');
  const head = ['序号', '订单号', '运单号', 'SKU', 'HS编码', '品名(中)', '品名(英)',
    '规格型号', '品牌', '数量', '单位', '单价(USD)', '总价(USD)', '币制',
    '原产国', '目的国', '净重(kg)', '毛重(kg)', '许可证/证书'];
  const lines = [head.map(csvCell).join(',')];
  b.items.forEach((it, idx) => {
    const total = Number(it.amountUsd) || 0;
    const qty = Number(it.qty) || 0;
    const unitPrice = it.unitPrice !== undefined && it.unitPrice !== null && it.unitPrice !== ''
      ? Number(it.unitPrice)
      : (qty > 0 ? total / qty : 0);
    lines.push([
      idx + 1, it.orderNo || '', it.trackingNo || (b.trackingNos || []).join(';'), it.sku || '',
      it.hsCode || '', it.nameCn, it.nameEn, it.model || '', it.brand || '',
      it.qty, it.unit || '件', Math.round(unitPrice * 100) / 100, total,
      it.currency || b.currency || 'USD',
      it.originCountry || b.originCountry || '', it.destCountry || b.batchDestCountry || '',
      it.weightKg, it.grossWeightKg === undefined || it.grossWeightKg === null || it.grossWeightKg === '' ? '' : it.grossWeightKg,
      it.licenseNo || b.licenseNo || ''
    ].map(csvCell).join(','));
  });
  const csv = lines.join('\n');
  const header = `# 报关清单 ${b.batchNo} | 监管方式 9610 | ${b.declareType} | 承运 ${b.carrier} | 合计 ${b.totalQty}件/${b.totalWeightKg}kg/$${b.totalAmountUsd}\n` +
    `# 报关资料：${meta}\n` +
    `# 资料完整度：${c.score}%${c.missing.length ? ' | 缺：' + c.missing.map(x => x.label).join('、') : ' | 必填项齐全'}\n`;
  return {
    ok: true, batchNo: b.batchNo, csv: header + csv,
    completeness: c
  };
}

function summarize(owner) {
  const arr = visible(owner);
  const byStatus = {};
  for (const s of STATUSES) byStatus[s] = 0;
  let totalUsd = 0, totalKg = 0;
  for (const b of arr) { byStatus[b.status]++; totalUsd += b.totalAmountUsd; totalKg += b.totalWeightKg; }
  return { ok: true, total: arr.length, byStatus, totalAmountUsd: Math.round(totalUsd * 100) / 100, totalWeightKg: Math.round(totalKg * 1000) / 1000 };
}

module.exports = {
  addBatch, get, update, remove, setState, generateManifest, summarize, list, completeness,
  BATCH_LABELS, ITEM_LABELS, REQUIRED_BATCH, REQUIRED_ITEM,
  HS_REF, DECLARE_TYPES, STATUSES, MANUAL_DECLARATION, FILE, ALL
};
