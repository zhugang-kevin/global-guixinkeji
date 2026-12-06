// ============================================================
// logistics-core.js — 物流对接中台（运单 / 运费 / 轨迹）
// 对接货代(4PX/云途/燕文)。因无货代 API 凭证，本模块做：
//   - 运费估算(基于费率卡；内置费率与人工导入费率都**不是货代核验过的报价**)
//   - 运单 CRUD、人工轨迹状态更新、按承运商/状态汇总。
// 真实对接：待货代 API key 就绪后，在 createShipment/refreshTracking 处接入。
// 反假象：示例模板 CSV 不允许被当成真实报价导入；导入的费率一律标
//         verified=false / source=manual-csv-import，系统不声称已核验。
// ============================================================
const store = require('./store');
const SHIP_FILE = 'logistics.json';
const RATE_FILE = 'ratecard.json';
const RATE_META_FILE = 'ratecard_meta.json';

// 费率卡来源元数据：与费率卡本体分开存，避免污染 getRateCard() 的报价结构。
const BUILTIN_RATE_META = {
  source: 'built-in-placeholder',
  verified: false,
  note: '系统内置占位费率，仅用于演示计价公式，不是货代书面报价，不可作为真实成本依据'
};

// ❓ 占位费率：base(元) + perKg(元/kg)，乘以目的国区域系数。
//   待用户开货代账号取得书面报价后整体替换。
const DEFAULT_RATE = {
  '4PX': {
    '联邮通平邮': { base: 10, perKg: 60, zones: { US: 1.0, EU: 1.1, OTHER: 1.3 } },
    '联邮通挂号': { base: 15, perKg: 75, zones: { US: 1.0, EU: 1.1, OTHER: 1.3 } }
  },
  '云途': {
    '标准专线': { base: 18, perKg: 70, zones: { US: 1.0, EU: 1.05, OTHER: 1.25 } }
  },
  '燕文': {
    '航空小包': { base: 12, perKg: 65, zones: { US: 1.0, EU: 1.1, OTHER: 1.3 } }
  }
};

// ⚠️ 占位费率卡仅为 MVP 演示。真实接入：把货代书面报价整理为下方 CSV 模板，
//    经管理台 /api/logistics/ratecard/import 导入，即整体替换本占位值。
//    列：承运商,服务名,首重基础费CNY,续重每kg CNY,区域US系数,区域EU系数,区域OTHER系数
const RATE_TEMPLATE = [
  '承运商,服务名,首重基础费CNY,续重每kg CNY,区域US系数,区域EU系数,区域OTHER系数',
  '4PX,联邮通挂号,15,75,1.0,1.1,1.3',
  '云途,标准专线,18,70,1.0,1.05,1.25'
].join('\n');


// 模板规格：把"几行示例 CSV"升级为可核对的字段契约。
// 每条规则都与 parseRateCardCsv() 的真实校验一致，不写文档里做不到的要求。
const RATE_TEMPLATE_SPEC = {
  title: '货代书面报价 CSV 模板规格',
  templateEndpoint: 'GET /api/logistics/ratecard/template',
  importEndpoint: 'POST /api/logistics/ratecard/import',
  encoding: 'UTF-8；逗号分隔；第一行为表头；CRLF / LF 均可；纯空行自动忽略',
  columns: [
    { name: '承运商', key: 'carrier', type: 'string', required: true,
      rule: '非空。同一承运商可写多行（每行一个服务名）', example: '4PX', badExample: '(空)', onError: '该行被跳过并写入 errors' },
    { name: '服务名', key: 'service', type: 'string', required: true,
      rule: '非空，需与下单时填写的服务名逐字一致', example: '联邮通挂号', badExample: '(空)', onError: '该行被跳过并写入 errors' },
    { name: '首重基础费CNY', key: 'base', type: 'number', required: true,
      rule: '可为有限数值（含 0），单位人民币元', example: '15', badExample: '15元 / N/A', onError: '数值解析失败 → 该行跳过' },
    { name: '续重每kg CNY', key: 'perKg', type: 'number', required: true,
      rule: '可为有限数值，单位 人民币元/kg', example: '75', badExample: '75/kg', onError: '数值解析失败 → 该行跳过' },
    { name: '区域US系数', key: 'zones.US', type: 'number', required: true,
      rule: '有限数值，通常 ≥1.0', example: '1.0', badExample: '约1.0', onError: '数值解析失败 → 该行跳过' },
    { name: '区域EU系数', key: 'zones.EU', type: 'number', required: true,
      rule: '有限数值；EU 国家清单见 zoneOf()', example: '1.1', badExample: 'EU', onError: '数值解析失败 → 该行跳过' },
    { name: '区域OTHER系数', key: 'zones.OTHER', type: 'number', required: true,
      rule: '有限数值；兜底区域，通常最高', example: '1.3', badExample: '-', onError: '数值解析失败 → 该行跳过' }
  ],
  formula: '运费 = (base + perKg × weightKg) × zones[区域]；weightKg 必须为正数，否则返回 INVALID',
  zoneRule: '目的国命中 US/USA/United States → US；命中 EU 清单 → EU；其余 → OTHER',
  errorCodes: {
    EMPTY: '空文件', TOO_SHORT: '不足表头 + 1 行数据', BAD_HEADER: '表头缺列（返回所需 7 列）',
    NO_ROWS: '无有效数据行（附逐行错误）', NO_RATE: '下单时承运商/服务名组合不在费率卡中',
    EXAMPLE_TEMPLATE: '导入内容仍是示例模板（演示数值），拒绝写入，避免把示例冒充真实报价'
  },
  note: '模板里的 4PX / 云途 数值只是结构示例，**不是真实报价**，直接导入会被以 EXAMPLE_TEMPLATE 拒绝。替换成货代书面报价后导入，系统仍只标记为「人工导入 · 未核验」(verified=false)，因为系统无法自动核验报价真伪；请与报价单逐项核对后再用于成本决策。默认费率卡带 placeholder 标记，不可作为真实成本依据。'
};

const EU = ['DE', 'FR', 'GB', 'NL', 'IT', 'ES', 'BE', 'SE', 'PL', '奥地利', '德国', '法国', '英国', '荷兰', '意大利', '西班牙'];
function zoneOf(country) {
  if (!country) return 'OTHER';
  if (/美国|US|USA|United States/i.test(country)) return 'US';
  if (EU.some(c => country.includes(c) || c.includes(country))) return 'EU';
  return 'OTHER';
}
function getRateCard() { return store.load(RATE_FILE, DEFAULT_RATE); }
function getRateMeta() {
  const m = store.load(RATE_META_FILE, BUILTIN_RATE_META);
  return (m && typeof m === 'object' && !Array.isArray(m)) ? m : BUILTIN_RATE_META;
}
// 写入费率卡时同时落来源元数据；不写 meta 会让"已导入"费率仍被当成内置占位。
function setRateCard(card, meta) {
  if (!card || typeof card !== 'object' || Array.isArray(card)) return false;
  store.save(RATE_FILE, card);
  store.save(RATE_META_FILE, Object.assign({}, BUILTIN_RATE_META, meta || {}, {
    source: (meta && meta.source) || 'manual-object-import',
    verified: false,
    importedAt: new Date().toISOString(),
    note: '人工导入的费率卡，系统无法核验是否为货代书面报价；请与报价单逐项核对后再用于成本决策'
  }));
  return true;
}

// 当前费率卡是否仍是内置占位：结构相同，或元数据仍标记为内置占位。
function isPlaceholderRate() {
  const meta = getRateMeta();
  if (meta.source === 'built-in-placeholder' || meta.source === 'example-template') return true;
  return JSON.stringify(getRateCard()) === JSON.stringify(DEFAULT_RATE);
}

// 示例模板识别：表头一致且每一行都是模板里的演示行（含只贴一行示例的情况）。
// 这类 CSV 只是列结构演示，导入后会伪装成"真实费率"，必须拒绝写入。
function normalizedCsvLines(csv) {
  if (typeof csv !== 'string') return [];
  return csv.split(/\r?\n/)
    .map(l => l.split(',').map(s => s.trim()).join(','))
    .filter(Boolean);
}
function isExampleRateCsv(csv) {
  const input = normalizedCsvLines(csv);
  const demo = normalizedCsvLines(RATE_TEMPLATE);
  if (input.length < 2 || demo.length < 2 || input[0] !== demo[0]) return false;
  const demoRows = demo.slice(1);
  return input.slice(1).every(l => demoRows.indexOf(l) >= 0);
}

// 解析货代报价 CSV → 行数组；表头须含 7 列（见 RATE_TEMPLATE）
function parseRateCardCsv(csv) {
  if (typeof csv !== 'string' || !csv.trim()) return { ok: false, code: 'EMPTY', msg: '空文件' };
  const lines = csv.split(/\r?\n/).filter(l => l.trim());
  if (lines.length < 2) return { ok: false, code: 'TOO_SHORT', msg: '费率卡至少需表头 + 1 行数据' };
  const header = lines[0].split(',').map(s => s.trim());
  const need = ['承运商', '服务名', '首重基础费CNY', '续重每kg CNY', '区域US系数', '区域EU系数', '区域OTHER系数'];
  const idx = {};
  for (const n of need) { const i = header.indexOf(n); if (i < 0) return { ok: false, code: 'BAD_HEADER', msg: '表头缺少必要列：' + need.join(','), header }; idx[n] = i; }
  const rows = []; const errors = [];
  for (let i = 1; i < lines.length; i++) {
    const c = lines[i].split(',').map(s => s.trim());
    const carrier = c[idx['承运商']], service = c[idx['服务名']];
    const base = Number(c[idx['首重基础费CNY']]), perKg = Number(c[idx['续重每kg CNY']]);
    const us = Number(c[idx['区域US系数']]), eu = Number(c[idx['区域EU系数']]), other = Number(c[idx['区域OTHER系数']]);
    if (!carrier || !service) { errors.push('第' + (i + 1) + '行：承运商或服务名为空'); continue; }
    if (![base, perKg, us, eu, other].every(Number.isFinite)) { errors.push('第' + (i + 1) + '行：数值解析失败'); continue; }
    rows.push({ carrier, service, base, perKg, zones: { US: us, EU: eu, OTHER: other } });
  }
  if (!rows.length) return { ok: false, code: 'NO_ROWS', msg: '无有效数据行', errors };
  return { ok: true, rows, errors };
}

// 导入货代书面报价 CSV：整体替换内置占位值。
// 拒绝示例模板；导入结果如实标注"人工导入、未核验"，绝不声称是已核验的真实报价。
function importRateCardCsv(csv) {
  if (isExampleRateCsv(csv)) {
    return {
      ok: false, code: 'EXAMPLE_TEMPLATE',
      msg: '检测到导入内容是费率卡示例模板（演示数值），不是货代书面报价，已拒绝写入',
      hint: '请从货代取得书面报价，替换示例承运商/服务/数值后再导入'
    };
  }
  const p = parseRateCardCsv(csv);
  if (!p.ok) return p;
  const card = {};
  for (const r of p.rows) {
    card[r.carrier] = card[r.carrier] || {};
    card[r.carrier][r.service] = { base: r.base, perKg: r.perKg, zones: r.zones };
  }
  setRateCard(card, { source: 'manual-csv-import', rows: p.rows.length });
  const meta = getRateMeta();
  return {
    ok: true, imported: p.rows.length, errors: p.errors, rateCard: card,
    placeholder: false, verified: false, source: meta.source, rateNote: meta.note
  };
}

function quote({ carrier, service, weightKg, toCountry }) {
  const w = Number(weightKg);
  if (!Number.isFinite(w) || w <= 0) return { ok: false, code: 'INVALID', msg: 'weightKg 必须为正数' };
  const card = getRateCard();
  const svc = card[carrier] && card[carrier][service];
  if (!svc) return { ok: false, code: 'NO_RATE', msg: '无对应费率(承运商/服务不存在)' };
  const mult = svc.zones[zoneOf(toCountry)] !== undefined ? svc.zones[zoneOf(toCountry)] : svc.zones.OTHER;
  const cost = Math.round((svc.base + svc.perKg * w) * mult * 100) / 100;
  const meta = getRateMeta();
  return {
    ok: true, carrier, service, weightKg: w, toCountry, zone: zoneOf(toCountry), costCny: cost,
    placeholder: isPlaceholderRate(), verified: meta.verified, rateSource: meta.source, rateNote: meta.note
  };
}

function loadAll() { return store.load(SHIP_FILE, []); }
function saveAll(arr) { store.save(SHIP_FILE, arr); }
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
function list(owner) { return visible(owner); }
function nextId() { return 'SHP-' + Date.now().toString(36); }

const STATUSES = ['created', 'in_transit', 'delivered', 'exception'];

function addShipment(rec, owner) {
  rec = rec || {};
  const carrier = rec.carrier || '4PX';
  const service = rec.service || '联邮通挂号';
  const weightKg = Number(rec.weightKg);
  if (!Number.isFinite(weightKg) || weightKg <= 0) return { ok: false, code: 'INVALID', msg: 'weightKg 必须为正数' };
  const q = quote({ carrier, service, weightKg, toCountry: rec.toCountry });
  if (!q.ok) return q;
  const s = {
    id: nextId(),
    owner: owner || 'unknown',
    orderNo: rec.orderNo || '',
    carrier, service,
    // 不代填产地：没写就从国内集运仓走，绝不默认成某个城市
    fromWh: rec.fromWh || '国内集运仓',
    destCountry: rec.destCountry || rec.toCountry || '',
    toName: rec.toName || '',
    weightKg, declaredValueUsd: Number(rec.declaredValueUsd) || 0,
    amountUsd: (rec.amountUsd === undefined || rec.amountUsd === null || rec.amountUsd === '') ? (Number(rec.declaredValueUsd) || 0) : (Number(rec.amountUsd) || 0),
    trackingNo: rec.trackingNo || '',
    status: 'created', costCny: q.costCny,
    shippedAt: null, deliveredAt: null,
    events: [{ ts: new Date().toISOString(), status: 'created', location: rec.fromWh || '国内集运仓', note: '创建运单' }],
    note: rec.note || '',
    createdAt: new Date().toISOString()
  };
  const arr = loadAll(); arr.push(s); saveAll(arr);
  return { ok: true, shipment: s };
}

function get(id, owner) {
  const rec = loadAll().find(x => x.id === id);
  return canAccess(rec, owner) ? rec : null;
}
function update(id, patch, owner) {
  const arr = loadAll(); const i = arr.findIndex(x => x.id === id);
  if (i < 0) return { ok: false, code: 'NOT_FOUND', msg: '运单不存在' };
  if (!canAccess(arr[i], owner)) return { ok: false, code: 'FORBIDDEN', msg: '无权操作他人运单' };
  const s = arr[i];
  if (patch.trackingNo !== undefined) s.trackingNo = patch.trackingNo;
  if (patch.note !== undefined) s.note = patch.note;
  if (patch.destCountry !== undefined) s.destCountry = patch.destCountry;
  if (patch.toCountry !== undefined) s.destCountry = patch.toCountry;
  if (patch.toName !== undefined) s.toName = patch.toName;
  arr[i] = s; saveAll(arr);
  return { ok: true, shipment: s };
}
// 轨迹更新（同时改状态）
function track(id, { status, location, note }, owner) {
  const arr = loadAll(); const i = arr.findIndex(x => x.id === id);
  if (i < 0) return { ok: false, code: 'NOT_FOUND', msg: '运单不存在' };
  if (!canAccess(arr[i], owner)) return { ok: false, code: 'FORBIDDEN', msg: '无权操作他人运单' };
  if (!STATUSES.includes(status)) return { ok: false, code: 'INVALID', msg: '状态非法' };
  const s = arr[i];
  s.status = status;
  if (status === 'in_transit' && !s.shippedAt) s.shippedAt = new Date().toISOString();
  if (status === 'delivered') s.deliveredAt = new Date().toISOString();
  // 人工录入的事件：明确标注来源，不冒充承运商 API 推送的真实轨迹。
  s.events.push({
    ts: new Date().toISOString(), status, location: location || '', note: note || '',
    source: 'manual', carrierApiSynced: false
  });
  s.trackingSource = 'manual';
  arr[i] = s; saveAll(arr);
  return {
    ok: true, shipment: s,
    source: 'manual-status-update', carrierApiSynced: false,
    note: '本次为本地人工状态/备注录入，未连接承运商轨迹接口，不是承运商实时轨迹'
  };
}
function remove(id, owner) {
  const arr = loadAll(); const i = arr.findIndex(x => x.id === id);
  if (i < 0) return { ok: false, code: 'NOT_FOUND', msg: '运单不存在' };
  if (!canAccess(arr[i], owner)) return { ok: false, code: 'FORBIDDEN', msg: '无权删除他人运单' };
  arr.splice(i, 1); saveAll(arr); return { ok: true };
}
function summarize(owner) {
  const arr = visible(owner);
  const byCarrier = {}, byStatus = {};
  for (const s of arr) {
    byCarrier[s.carrier] = byCarrier[s.carrier] || { count: 0, costCny: 0 };
    byCarrier[s.carrier].count++; byCarrier[s.carrier].costCny += s.costCny;
    byStatus[s.status] = (byStatus[s.status] || 0) + 1;
  }
  let totalCost = 0; for (const s of arr) totalCost += s.costCny;
  return { ok: true, total: arr.length, totalCostCny: Math.round(totalCost * 100) / 100, byCarrier, byStatus };
}

module.exports = { quote, getRateCard, getRateMeta, setRateCard, isPlaceholderRate, isExampleRateCsv, parseRateCardCsv, importRateCardCsv, addShipment, get, update, track, remove, summarize, list, STATUSES, DEFAULT_RATE, BUILTIN_RATE_META, RATE_TEMPLATE, RATE_TEMPLATE_SPEC, SHIP_FILE, RATE_FILE, RATE_META_FILE };
