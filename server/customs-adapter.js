// ============================================================
// customs-adapter.js — 9610 海关出口清单 CEB603 / 回执 CEB604 适配器
// ------------------------------------------------------------
// 公开依据：
//   · 海关总署公告 2018 年第 194 号、2024 年第 167 号（9610 清单核放/汇总申报）
//   · 单一窗口公开的 CEB603Message（出口清单）与 CEB604Message（出口清单回执）
//     字段定义：InventoryHead / InventoryList / BaseTransfer / InventoryReturn
//   · 海关 JGS/20 常用代码：币制、国别、运输方式、包装、计量单位
// 边界：
//   · 无外部通道时不发请求、不伪造回执；
//   · 电子签名必须由配置的网关或签名服务完成；没有签名能力时不得声称可直接向海关申报；
//   · 只以 CEB604 回执状态推进 submitted/released，异常/退单/待回执保持草稿。
// ============================================================
'use strict';

const crypto = require('crypto');
const ADAPTER_VERSION = 'ceb603-adapter-v1';
const CEB_NS = 'http://www.chinaport.gov.cn/ceb';
const MAX_RAW = 32768;

const CURRENCY_CODES = {
  CNY: '142', USD: '502', EUR: '300', GBP: '303', JPY: '116', HKD: '110',
  CAD: '501', AUD: '601', NZD: '609', SGD: '132', KRW: '133', THB: '136',
  RUB: '344', CHF: '331', MOP: '121', PHP: '129', MYR: '122', TWD: '143'
};
const COUNTRY_CODES = {
  CN: '142', US: '502', GB: '303', UK: '303', DE: '304', FR: '305', JP: '116',
  CA: '501', AU: '601', NZ: '609', HK: '110', MO: '121', SG: '132', KR: '133',
  TW: '143', IT: '307', CH: '331', RU: '344', ES: '312', NL: '309', SE: '330',
  BE: '301', DK: '302', NO: '326', FI: '318', AT: '315', PL: '327', PT: '311',
  GR: '310', IE: '306', LU: '308', MX: '429', BR: '410', IN: '131', AE: '135',
  SA: '137', ZA: '141', MY: '122', TH: '136', VN: '152', PH: '129', ID: '112'
};
const TRANSPORT_CODES = {
  '空运': '4', '航空': '4', '航空运输': '4', 'AIR': '4',
  '邮政': '5', '邮件': '5', '邮政运输': '5', 'POST': '5',
  '海运': '1', '水路': '1', '水运': '1', '江海运输': '1', 'SEA': '1',
  '铁路': '2', '铁路运输': '2', 'RAIL': '2',
  '公路': '3', '公路运输': '3', 'ROAD': '3',
  '其他': '9', 'OTHER': '9'
};
const WRAP_CODES = {
  '木箱': '1', '纸箱': '2', '桶装': '3', '散装': '4', '托盘': '5',
  '包': '6', '编织袋': '6', '油罐车': '7', '集装箱': '8', '其他': '9'
};
const UNIT_CODES = {
  '个': '007', '件': '011', '只': '008', '套': '006', '台': '001', '张': '010',
  '支': '012', '双': '025', '盒': '140', '袋': '136', '瓶': '142', '箱': '120',
  '包': '125', '千克': '035', '公斤': '035', '克': '036', '米': '030', '本': '132',
  '册': '131', '份': '022', '卷': '018', '块': '017', '条': '015', '根': '014',
  '把': '016', '副': '019', '组': '021', '对': '026', '枚': '134', '粒': '139',
  '升': '095', '毫升': '096', '批': '121', '桶': '123', '盘': '031', '座': '002',
  '辆': '003', '艘': '004', '架': '005'
};
// CEB604 出口清单回执 returnStatus（单一窗口公开口径）
const RETURN_STATUS = {
  '1': { state: 'pending', label: '电子口岸已暂存' },
  '2': { state: 'pending', label: '电子口岸申报中' },
  '3': { state: 'pending', label: '发送海关成功' },
  '4': { state: 'rejected', label: '发送海关失败' },
  '100': { state: 'rejected', label: '海关退单' },
  '120': { state: 'submitted', label: '海关入库' },
  '300': { state: 'submitted', label: '人工审核' },
  '500': { state: 'submitted', label: '海关查验' },
  '399': { state: 'submitted', label: '海关审结' },
  '800': { state: 'released', label: '放行' },
  '899': { state: 'released', label: '结关' }
};

function trim(v) { return v === undefined || v === null ? '' : String(v).trim(); }
function clip(s, n) { s = String(s == null ? '' : s); return s.length > (n || MAX_RAW) ? s.slice(0, n || MAX_RAW) : s; }
function finiteNum(v, fallback) { const n = Number(v); return Number.isFinite(n) ? n : fallback; }
function digits(v) { return trim(v).replace(/[^0-9]/g, ''); }
function code3(v) { v = trim(v).toUpperCase(); return /^\d{3}$/.test(v) ? v : ''; }
function code4(v) { v = trim(v); return /^\d{4}$/.test(v) ? v : ''; }

function config(opts) {
  const env = (opts && opts.env) || process.env;
  const rt = opts && opts.runtime && typeof opts.runtime === 'object' ? opts.runtime : null;
  const pick = (rtKey, envKey, fallback) => trim(rt ? (rt[rtKey] !== undefined ? rt[rtKey] : fallback) : (env[envKey] !== undefined ? env[envKey] : fallback));
  const mode = trim(rt ? (rt.mode || 'manual') : (env.CUSTOMS_DECLARATION_MODE || 'manual')).toLowerCase();
  const signatureMode = trim(rt ? (rt.signatureMode || 'gateway') : (env.CUSTOMS_CEB_SIGNATURE_MODE || 'gateway')).toLowerCase();
  const signerUrl = pick('signerUrl', 'CUSTOMS_CEB_SIGNER_URL', '');
  const signerToken = pick('signerToken', 'CUSTOMS_CEB_SIGNER_TOKEN', '');
  const signatureConfigured = signatureMode === 'gateway' || (signatureMode === 'signer_http' && !!(signerUrl && signerToken));
  const extra = {
    signatureMode, signerUrl, signerToken, signatureConfigured,
    dxpId: pick('dxpId', 'CUSTOMS_CEB_DXP_ID', ''), copCode: pick('copCode', 'CUSTOMS_CEB_COP_CODE', ''), copName: pick('copName', 'CUSTOMS_CEB_COP_NAME', '')
  };
  if (mode === 'broker_http') {
    const url = pick('brokerUrl', 'CUSTOMS_BROKER_URL', '');
    const token = pick('brokerToken', 'CUSTOMS_BROKER_TOKEN', '');
    return Object.assign({
      mode: 'broker_http', label: '报关行 / 外综服 HTTP 网关',
      format: trim(rt ? (rt.format || 'xml') : env.CUSTOMS_BROKER_FORMAT) || 'xml', endpoint: url, token,
      timeoutMs: Math.max(1000, finiteNum(rt ? rt.brokerTimeoutMs : env.CUSTOMS_BROKER_TIMEOUT_MS, 15000)),
      configured: !!(url && token && signatureConfigured)
    }, extra);
  }
  if (mode === 'single_window_http') {
    const url = pick('singleWindowUrl', 'CUSTOMS_SINGLE_WINDOW_URL', '');
    const token = pick('singleWindowToken', 'CUSTOMS_SINGLE_WINDOW_TOKEN', '');
    return Object.assign({
      mode: 'single_window_http', label: '单一窗口 / 电子口岸 HTTP 网关',
      format: trim(rt ? (rt.format || 'xml') : env.CUSTOMS_SINGLE_WINDOW_FORMAT) || 'xml', endpoint: url, token,
      timeoutMs: Math.max(1000, finiteNum(rt ? rt.singleWindowTimeoutMs : env.CUSTOMS_SINGLE_WINDOW_TIMEOUT_MS, 20000)),
      configured: !!(url && token && signatureConfigured)
    }, extra);
  }
  return Object.assign({
    mode: 'manual', label: '未配置自动申报通道', format: 'xml',
    endpoint: '', token: '', timeoutMs: 15000, configured: false
  }, extra);
}

function adapterStatus(opts) {
  const c = config(opts);
  const hint = c.configured
    ? '自动申报通道已开启（仅限实际申报主体授权；平台不作为收发货人、报关企业或申报主体）：按 CEB603 出口清单报文提交，只有收到 CEB604 官方回执（海关入库/审结/放行/结关）才更新状态。'
    : (c.mode === 'manual'
      ? '未开启自动申报通道：请导出清单交实际申报主体或报关行；收到官方回执后在记录里人工录入回执号。平台只做单证准备与授权对接，平台不作为申报主体。'
      : '自动申报通道缺少网址、令牌或签名配置：不会发起申报，请补齐后再试；通道仅可由实际申报主体授权使用，平台不作为申报主体。');
  return {
    ok: true, mode: c.mode, label: c.label, configured: c.configured,
    format: c.format, signatureMode: c.signatureMode, signatureConfigured: c.signatureConfigured,
    authorizationOnly: true, platformIsDeclarant: false,
    version: ADAPTER_VERSION, hint
  };
}

function xmlEscape(v) {
  return String(v == null ? '' : v)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&apos;');
}
function xmlDecode(v) {
  return String(v == null ? '' : v)
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'").replace(/&amp;/g, '&');
}

function guidFor(seed) {
  const h = crypto.createHash('sha256').update('GUISIN-CEB603|' + String(seed || '')).digest('hex').toUpperCase().slice(0, 32);
  return [h.slice(0, 8), h.slice(8, 12), h.slice(12, 16), h.slice(16, 20), h.slice(20, 32)].join('-');
}
function shanghaiParts(date) {
  const d = new Date(date.getTime() + 8 * 3600 * 1000);
  const p = n => String(n).padStart(2, '0');
  return {
    y: d.getUTCFullYear(), m: p(d.getUTCMonth() + 1), d: p(d.getUTCDate()),
    hh: p(d.getUTCHours()), mm: p(d.getUTCMinutes()), ss: p(d.getUTCSeconds())
  };
}
function cebTime(date) {
  const p = shanghaiParts(date);
  return '' + p.y + p.m + p.d + p.hh + p.mm + p.ss;
}
function cebDate(v, fallback) {
  const s = digits(v);
  if (s.length === 8) return s;
  if (s.length === 14) return s.slice(0, 8);
  if (fallback) return cebTime(fallback).slice(0, 8);
  return '';
}
function parseCebReturnTime(v) {
  const s = trim(v);
  const m = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})(\d{3})$/.exec(s);
  if (!m) return '';
  const t = Date.parse(m[1] + '-' + m[2] + '-' + m[3] + 'T' + m[4] + ':' + m[5] + ':' + m[6] + '.' + m[7] + '+08:00');
  return Number.isFinite(t) ? new Date(t).toISOString() : '';
}
function mapCode(table, raw) {
  const v = trim(raw);
  if (!v) return '';
  if (/^\d{1,4}$/.test(v) && table !== COUNTRY_CODES && table !== CURRENCY_CODES) return v;
  const upper = v.toUpperCase();
  return table[upper] || table[v] || '';
}
function currencyCode(v) {
  const raw = trim(v);
  if (!raw) return '';
  if (/^\d{3}$/.test(raw)) return raw;
  return CURRENCY_CODES[raw.toUpperCase()] || '';
}
function countryCode(v) {
  const raw = trim(v);
  if (!raw) return '';
  if (/^\d{3}$/.test(raw)) return raw;
  return COUNTRY_CODES[raw.toUpperCase()] || '';
}
function unitCode(v) {
  const raw = trim(v);
  if (!raw) return '';
  if (/^\d{3}$/.test(raw)) return raw;
  return UNIT_CODES[raw] || '';
}

function normalizePos(s) {
  const v = trim(s).toUpperCase();
  return /^[A-Z0-9]{3,4}$/.test(v) ? v : '';
}

function prepareCeb603(batch, opts) {
  const b = batch || {};
  const o = opts || {};
  const env = o.env || process.env;
  const missing = [];
  const miss = (field, label) => { if (!missing.some(x => x.field === field)) missing.push({ field, label }); };
  const items = Array.isArray(b.items) ? b.items : [];
  const orderNos = Array.from(new Set(items.map(it => trim(it.orderNo)).filter(Boolean)));
  const singleOrder = orderNos.length === 1 && items.every(it => trim(it.orderNo));
  if (!items.length) miss('items', '至少一条商品明细');
  else if (orderNos.length > 1) miss('orderNo', '同一批次只能填写同一个订单号（9610 清单按订单申报，多订单请拆分批次）');
  else if (orderNos.length === 0) miss('orderNo', '订单号');

  const customsCode = code4(b.customsCode);
  if (!customsCode) miss('customsCode', '申报地海关代码（4 位数字）');
  const portCode = code4(b.portCode);
  if (!portCode) miss('portCode', '出口口岸代码（4 位数字）');
  const podCode = normalizePos(b.podCode);
  if (!podCode) miss('podCode', '指运港代码（3–4 位字母/数字）');
  const ebpCode = trim(b.ebpCode), ebpName = trim(b.ebpName);
  if (!ebpCode) miss('ebpCode', '电商平台代码');
  if (!ebpName) miss('ebpName', '电商平台名称');
  const logisticsCode = trim(b.logisticsCode);
  const logisticsName = trim(b.logisticsName || b.logisticsEnterprise);
  if (!logisticsCode) miss('logisticsCode', '物流企业代码');
  if (!logisticsName) miss('logisticsName', '物流企业名称');
  const agentCode = trim(b.agentCode || b.domesticConsignorCode);
  const agentName = trim(b.agentName || b.domesticConsignor);
  if (!agentCode) miss('agentCode', '申报企业代码（或境内收发货人统一社会信用代码）');
  if (!agentName) miss('agentName', '申报企业名称（或境内收发货人名称）');
  const ebcCode = trim(b.ebcCode || b.domesticConsignorCode);
  const ebcName = trim(b.ebcName || b.ecommerceEnterprise || b.domesticConsignor);
  if (!ebcCode) miss('ebcCode', '电商企业代码（或境内收发货人统一社会信用代码）');
  if (!ebcName) miss('ebcName', '电商企业名称');
  const ownerCode = trim(b.ownerCode) || 'NO';
  const ownerName = trim(b.ownerName || b.domesticConsignor);
  if (!ownerName) miss('ownerName', '生产销售单位名称（或境内收发货人名称）');
  const statisticsFlag = trim(b.statisticsFlag || 'B').toUpperCase();
  if (!['A', 'B'].includes(statisticsFlag)) miss('statisticsFlag', '申报业务类型（A 简化申报 / B 汇总申报）');
  const logisticsNo = trim(b.logisticsNo || (Array.isArray(b.trackingNos) ? b.trackingNos[0] : '') || (items[0] && items[0].trackingNo));
  if (!logisticsNo) miss('logisticsNo', '物流运单号');
  const rt = o.runtime && typeof o.runtime === 'object' ? o.runtime : {};
  const dxpId = trim(b.dxpId || rt.dxpId || env.CUSTOMS_CEB_DXP_ID);
  if (!dxpId) miss('dxpId', '数据交换平台编号（dxpId）');
  const copCode = trim(b.copCode || rt.copCode || env.CUSTOMS_CEB_COP_CODE || agentCode);
  const copName = trim(b.copName || rt.copName || env.CUSTOMS_CEB_COP_NAME || agentName);
  if (!copCode) miss('copCode', '传输企业代码');
  if (!copName) miss('copName', '传输企业名称');
  const tradeMode = trim(b.tradeMode || '9610');
  const trafMode = trim(b.trafMode) ? trim(b.trafMode) : mapCode(TRANSPORT_CODES, b.transportMode);
  if (!/^[0-9A-Z]$/.test(trafMode)) miss('transportMode', '运输方式（空运/海运/铁路/公路/邮政等）');
  const wrapType = trim(b.wrapType) ? trim(b.wrapType) : mapCode(WRAP_CODES, b.packageType);
  if (!/^[0-9]$/.test(wrapType)) miss('packageType', '包装种类（木箱/纸箱/桶装/散装/托盘/包等）');
  const destCode = countryCode(b.batchDestCountry || (items[0] && items[0].destCountry));
  if (!destCode) miss('batchDestCountry', '运抵国/目的国海关代码（如美国 US、英国 GB）');
  const curCode = currencyCode(b.currency || 'USD');
  if (!curCode) miss('currency', '申报币制（USD/CNY/EUR/GBP/JPY 等）');
  const fCur = currencyCode(b.freightCurrency || 'CNY');
  if (!fCur) miss('freightCurrency', '运费币制（默认 CNY）');
  const iCur = currencyCode(b.insuredCurrency || 'CNY');
  if (!iCur) miss('insuredCurrency', '保费币制（默认 CNY）');
  const freight = b.freight === undefined || b.freight === null || b.freight === '' ? 0 : Number(b.freight);
  const insuredFee = b.insuredFee === undefined || b.insuredFee === null || b.insuredFee === '' ? 0 : Number(b.insuredFee);
  if (!Number.isFinite(freight) || freight < 0) miss('freight', '运费（非负数字）');
  if (!Number.isFinite(insuredFee) || insuredFee < 0) miss('insuredFee', '保费（非负数字）');
  const ieDate = cebDate(b.exportDate || b.declareDate, o.now || new Date());
  if (!ieDate) miss('exportDate', '出口日期（YYYYMMDD）');
  const packNo = finiteNum(b.packageCount, NaN);
  if (!Number.isFinite(packNo) || packNo <= 0) miss('packageCount', '件数（正整数）');
  const netWeight = items.reduce((s, it) => s + finiteNum(it.weightKg, 0), 0);
  const grossWeight = finiteNum(b.grossWeightKg, NaN) > 0 ? Number(b.grossWeightKg) : items.reduce((s, it) => s + finiteNum(it.grossWeightKg, finiteNum(it.weightKg, 0)), 0);
  if (!(grossWeight > 0)) miss('grossWeightKg', '毛重（kg）');
  if (!(netWeight > 0)) miss('items.weightKg', '商品净重（kg）');

  const lists = items.map((it, idx) => {
    const lno = idx + 1;
    const orderNo = trim(it.orderNo);
    if (!orderNo) miss('items.orderNo', '第 ' + lno + ' 条订单号');
    const itemNo = trim(it.sku || it.itemNo);
    if (!itemNo) miss('items.sku', '第 ' + lno + ' 条企业商品货号');
    const gname = trim(it.nameCn || it.nameEn);
    if (!gname) miss('items.nameCn', '第 ' + lno + ' 条商品名称');
    const gmodel = trim(it.gmodel || [it.model, it.brand].filter(Boolean).join(' '));
    if (!gmodel) miss('items.model', '第 ' + lno + ' 条规格型号');
    const gcode = digits(it.hsCode);
    if (statisticsFlag === 'A') {
      if (gcode.length !== 4) miss('items.hsCode', '第 ' + lno + ' 条简化申报（A）商品编码需为 4 位');
    } else if (gcode.length !== 10) {
      miss('items.hsCode', '第 ' + lno + ' 条商品编码需为 10 位海关商品编码');
    }
    const qty = Number(it.qty);
    if (!(qty > 0)) miss('items.qty', '第 ' + lno + ' 条数量');
    const weight = Number(it.weightKg);
    if (!(weight > 0)) miss('items.weightKg', '第 ' + lno + ' 条净重');
    const amount = Number(it.amountUsd);
    if (!Number.isFinite(amount) || amount < 0) miss('items.amountUsd', '第 ' + lno + ' 条总价');
    const itemCountry = countryCode(it.destCountry || b.batchDestCountry);
    if (!itemCountry) miss('items.destCountry', '第 ' + lno + ' 条最终目的国代码');
    const itemCur = currencyCode(it.currency || b.currency || 'USD');
    if (!itemCur) miss('items.currency', '第 ' + lno + ' 条币制');
    const u = unitCode(it.unitCode || it.unit || '件');
    const u1 = unitCode(it.unit1 || it.unitCode || it.unit || '件');
    if (!u || !u1) miss('items.unit', '第 ' + lno + ' 条申报计量单位（如 个/件/个=007）');
    const price = it.unitPrice !== undefined && it.unitPrice !== null && it.unitPrice !== ''
      ? Number(it.unitPrice) : (qty > 0 ? Math.round((amount / qty) * 100) / 100 : 0);
    return {
      gnum: lno, itemNo, itemRecordNo: trim(it.itemRecordNo),
      itemName: trim(it.itemName || it.nameCn || it.nameEn),
      gcode, gname, gmodel,
      barCode: trim(it.barCode) || '无',
      country: itemCountry, currency: itemCur,
      qty: Math.round(qty * 100000) / 100000,
      qty1: Math.round(finiteNum(it.qty1, qty) * 100000) / 100000,
      qty2: it.qty2 === undefined || it.qty2 === null || it.qty2 === '' ? null : finiteNum(it.qty2, null),
      unit: u, unit1: u1,
      unit2: it.unit2 ? unitCode(it.unit2) : '',
      price: Math.round(finiteNum(price, 0) * 100000) / 100000,
      totalPrice: Math.round(amount * 100000) / 100000,
      note: trim(it.note)
    };
  });

  const orderNo = orderNos[0] || '';
  const now = o.now || new Date();
  const appTime = o.appTime || cebTime(now);
  const model = {
    messageVersion: 'CEB603Message',
    adapterVersion: ADAPTER_VERSION,
    regulatoryMode: '9610',
    batchNo: trim(b.batchNo),
    rootGuid: guidFor((trim(b.batchNo) || 'NO-BATCH') + '|ROOT'),
    baseTransfer: {
      copCode, copName, dxpMode: trim(b.dxpMode || 'DXP'), dxpId, note: trim(b.transferNote)
    },
    inventory: {
      head: {
        guid: guidFor((trim(b.batchNo) || 'NO-BATCH') + '|' + (orderNo || 'NO-ORDER')),
        appType: '2', appTime, appStatus: '2',
        customsCode, ebpCode, ebpName, orderNo,
        logisticsCode, logisticsName, logisticsNo,
        copNo: trim(b.copNo || b.batchNo),
        ieFlag: 'E', portCode, ieDate, statisticsFlag,
        agentCode, agentName, ebcCode, ebcName,
        ownerCode, ownerName,
        iacCode: trim(b.iacCode), iacName: trim(b.iacName), emsNo: trim(b.emsNo),
        tradeMode, trafMode,
        trafName: trim(b.trafName), voyageNo: trim(b.voyageNo), billNo: trim(b.billNo),
        totalPackageNo: trim(b.totalPackageNo), loctNo: trim(b.loctNo), licenseNo: trim(b.licenseNo),
        country: destCode, POD: podCode,
        freight: Math.round(freight * 100000) / 100000,
        fCurrency: fCur, fFlag: '3',
        insuredFee: Math.round(insuredFee * 100000) / 100000,
        iCurrency: iCur, iFlag: '3',
        wrapType, packNo: Math.round(packNo),
        grossWeight: Math.round(grossWeight * 100000) / 100000,
        netWeight: Math.round(netWeight * 100000) / 100000,
        note: trim(b.note)
      },
      lists
    }
  };
  return { ok: missing.length === 0, missing, model };
}

function buildDeclarationMessage(batch, opts) {
  return prepareCeb603(batch, opts).model;
}

function tagLines(indent, nsPrefix, obj, order) {
  const p = nsPrefix ? nsPrefix + ':' : '';
  return order.map(k => {
    const v = obj[k];
    if (v === undefined || v === null) return '';
    return ' '.repeat(indent) + '<' + p + k + '>' + xmlEscape(v) + '</' + p + k + '>';
  }).filter(Boolean).join('\n');
}

const HEAD_ORDER = [
  'guid', 'appType', 'appTime', 'appStatus', 'customsCode', 'ebpCode', 'ebpName', 'orderNo',
  'logisticsCode', 'logisticsName', 'logisticsNo', 'copNo', 'ieFlag', 'portCode', 'ieDate',
  'statisticsFlag', 'agentCode', 'agentName', 'ebcCode', 'ebcName', 'ownerCode', 'ownerName',
  'iacCode', 'iacName', 'emsNo', 'tradeMode', 'trafMode', 'trafName', 'voyageNo', 'billNo',
  'totalPackageNo', 'loctNo', 'licenseNo', 'country', 'POD', 'freight', 'fCurrency', 'fFlag',
  'insuredFee', 'iCurrency', 'iFlag', 'wrapType', 'packNo', 'grossWeight', 'netWeight', 'note'
];
const LIST_ORDER = [
  'gnum', 'itemNo', 'itemRecordNo', 'itemName', 'gcode', 'gname', 'gmodel', 'barCode',
  'country', 'currency', 'qty', 'qty1', 'qty2', 'unit', 'unit1', 'unit2', 'price', 'totalPrice', 'note'
];

function serializeCeb603Xml(model, opts) {
  const o = opts || {};
  const m = model || {};
  const inv = m.inventory || { head: {}, lists: [] };
  const bt = m.baseTransfer || {};
  const lines = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<ceb:CEB603Message guid="' + xmlEscape(m.rootGuid || guidFor(m.batchNo || 'EMPTY')) + '" version="1.0" xmlns:ceb="' + CEB_NS + '" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">',
    '  <ceb:Inventory>',
    '    <ceb:InventoryHead>',
    tagLines(6, 'ceb', inv.head || {}, HEAD_ORDER),
    '    </ceb:InventoryHead>'
  ];
  for (const it of inv.lists || []) {
    lines.push('    <ceb:InventoryList>');
    lines.push(tagLines(6, 'ceb', it, LIST_ORDER));
    lines.push('    </ceb:InventoryList>');
  }
  lines.push('  </ceb:Inventory>');
  lines.push('  <ceb:BaseTransfer>');
  lines.push(tagLines(4, 'ceb', bt, ['copCode', 'copName', 'dxpMode', 'dxpId', 'note']));
  lines.push('  </ceb:BaseTransfer>');
  if (o.signatureXml) lines.push(o.signatureXml.trim());
  lines.push('</ceb:CEB603Message>');
  return lines.filter(Boolean).join('\n');
}

function serializeMessage(model, format) {
  if (String(format || 'xml').toLowerCase() === 'json') return JSON.stringify(model, null, 2);
  return serializeCeb603Xml(model);
}

function parseXmlFields(text) {
  const out = {};
  const names = [
    'guid', 'agentCode', 'copNo', 'preNo', 'invtNo', 'ebcCode', 'ebpCode', 'orderNo',
    'statisticsFlag', 'returnStatus', 'returnTime', 'returnInfo',
    'receiptNo', 'officialReceiptNo', 'declarationNo', 'status', 'receiptStatus',
    'declaredAt', 'releasedAt', 'message', 'errMsg', 'errCode'
  ];
  for (const name of names) {
    const m = new RegExp('<(?:[a-zA-Z0-9]+:)?' + name + '(?:\\s[^>]*)?>([\\s\\S]*?)<\\/(?:[a-zA-Z0-9]+:)?' + name + '>', 'i').exec(text);
    if (m) out[name] = xmlDecode(m[1]).trim();
  }
  return Object.keys(out).length ? out : null;
}

function parseReceipt(body, httpStatus) {
  let parsed = body;
  if (typeof body === 'string') {
    const text = body.trim();
    try { parsed = JSON.parse(text); }
    catch (e) {
      parsed = parseXmlFields(text);
      if (!parsed) return { ok: false, code: 'EXTERNAL_RECEIPT_INVALID', error: { code: 'INVALID_RESPONSE_BODY', message: '外部响应不是可识别的 JSON/XML 回执' }, msg: '外部响应无法识别，未改变批次状态' };
    }
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, code: 'EXTERNAL_RECEIPT_INVALID', error: { code: 'INVALID_RESPONSE_BODY', message: '外部响应为空或格式错误' }, msg: '外部响应为空或格式错误' };
  }
  const nested = parsed.data && typeof parsed.data === 'object' && !Array.isArray(parsed.data) ? parsed.data : null;
  const sources = [nested, parsed];
  const pick = keys => {
    for (const src of sources) for (const k of keys) {
      if (src && src[k] !== undefined && src[k] !== null && String(src[k]).trim() !== '') return String(src[k]).trim();
    }
    return '';
  };
  const rawReturn = pick(['returnStatus']);
  if (rawReturn) {
    const code = rawReturn;
    const info = RETURN_STATUS[code] || (Number(code) < 0 ? { state: 'rejected', label: '处理异常回执' } : null);
    const invtNo = pick(['invtNo']).slice(0, 20);
    const returnTimeRaw = pick(['returnTime']);
    const returnInfo = pick(['returnInfo', 'errMsg', 'message']).slice(0, 1000);
    const declaredAt = parseCebReturnTime(returnTimeRaw) || '';
    if (!info) {
      return { ok: false, code: 'EXTERNAL_RECEIPT_INVALID', error: { code: 'OFFICIAL_STATUS_INVALID', rawReturnStatus: code, message: returnInfo || ('未知回执状态：' + code) }, msg: 'CEB604 回执状态无法识别，未改变批次状态' };
    }
    const receiptBase = { receiptNo: invtNo, rawReturnStatus: code, statusLabel: info.label, returnTimeRaw, message: returnInfo };
    if (info.state === 'pending') {
      return {
        ok: false, code: 'CEB_RECEIPT_PENDING', pending: true,
        receipt: Object.assign({ status: 'pending', declaredAt: null, releasedAt: null }, receiptBase),
        error: { code: 'CEB_RECEIPT_PENDING', rawReturnStatus: code, message: 'CEB604：' + info.label + '（' + code + '）' + (returnInfo ? '：' + returnInfo : '') },
        msg: '已收到 CEB604 回执：' + info.label + '（' + code + '），尚未取得海关入库/审结/放行回执，批次保持草稿'
      };
    }
    if (info.state === 'rejected') {
      return {
        ok: false, code: 'EXTERNAL_REJECTED',
        receipt: Object.assign({ status: 'rejected', declaredAt: declaredAt || null, releasedAt: null }, receiptBase),
        error: { code: 'EXTERNAL_REJECTED', rawReturnStatus: code, stateLabel: info.label, message: returnInfo },
        msg: 'CEB604 回执：' + info.label + '（' + code + '）' + (returnInfo ? '：' + returnInfo : '')
      };
    }
    if (!invtNo) {
      return { ok: false, code: 'EXTERNAL_RECEIPT_INVALID', error: { code: 'RECEIPT_NO_MISSING', rawReturnStatus: code, message: 'CEB604 回执缺少清单编号 invtNo' }, msg: 'CEB604 回执缺少清单编号 invtNo，未改变批次状态' };
    }
    return {
      ok: true,
      receipt: {
        receiptNo: invtNo, status: info.state, rawReturnStatus: code, statusLabel: info.label,
        declaredAt: declaredAt || new Date().toISOString(),
        releasedAt: info.state === 'released' ? (declaredAt || new Date().toISOString()) : null,
        message: returnInfo, returnTimeRaw, providerStatus: httpStatus || 200, format: 'CEB604'
      }
    };
  }
  const receiptNo = pick(['receiptNo', 'officialReceiptNo', 'declarationNo', 'entryNo', 'declNo']).slice(0, 160);
  const rawStatus = pick(['receiptStatus', 'status', 'state']).toLowerCase();
  const statusMap = {
    submitted: 'submitted', accepted: 'submitted', declared: 'submitted',
    released: 'released', cleared: 'released', passed: 'released',
    rejected: 'rejected', failed: 'rejected', error: 'rejected'
  };
  const status = statusMap[rawStatus] || '';
  const message = pick(['message', 'msg', 'error', 'detail', 'returnInfo']).slice(0, 500);
  if (!receiptNo) return { ok: false, code: 'EXTERNAL_RECEIPT_INVALID', error: { code: 'RECEIPT_NO_MISSING', message: message || '响应缺少官方回执号' }, msg: message || '响应缺少官方回执号' };
  if (!status || status === 'rejected') return { ok: false, code: 'EXTERNAL_RECEIPT_INVALID', error: { code: 'OFFICIAL_STATUS_INVALID', message: message || ('回执状态不可接受：' + (rawStatus || '缺失')) }, msg: message || '回执状态不可接受' };
  const toIso = v => { const s = trim(v); if (!s) return ''; const t = Date.parse(s); return Number.isFinite(t) ? new Date(t).toISOString() : ''; };
  const declaredAt = toIso(pick(['declaredAt', 'submittedAt', 'declarationTime', 'declarationDate', 'returnTime'])) || new Date().toISOString();
  const releasedAtRaw = toIso(pick(['releasedAt', 'releaseTime', 'releaseDate']));
  return {
    ok: true,
    receipt: {
      receiptNo, status, declaredAt,
      releasedAt: status === 'released' ? (releasedAtRaw || declaredAt) : (releasedAtRaw || null),
      message, rawStatus, providerStatus: httpStatus || 200, format: 'provider-json'
    }
  };
}

async function signXml(cfg, xml, fetchImpl) {
  if (cfg.signatureMode !== 'signer_http') return { ok: true, signedXml: xml, mode: 'gateway' };
  let res, text = '';
  try {
    res = await fetchImpl(cfg.signerUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/xml; charset=utf-8', 'Accept': 'application/json, application/xml', 'Authorization': 'Bearer ' + cfg.signerToken },
      body: xml, redirect: 'error', signal: AbortSignal.timeout(cfg.timeoutMs)
    });
    text = await res.text();
  } catch (e) {
    return { ok: false, code: 'CEB_SIGNATURE_FAILED', msg: '电子签名服务请求失败：' + clip(e && e.message || e, 300), detail: String((e && e.name) || 'Error') };
  }
  if (!res || !res.ok) return { ok: false, code: 'CEB_SIGNATURE_FAILED', msg: '电子签名服务返回错误（HTTP ' + (res ? res.status : 0) + '）', detail: clip(text, 500) };
  let out = text.trim();
  let obj = null;
  try { obj = JSON.parse(text); } catch (e) { obj = null; }
  let manifest = '';
  if (obj && typeof obj === 'object') {
    if (typeof obj.signedXml === 'string') manifest = obj.signedXml;
    else if (typeof obj.signatureXml === 'string') manifest = xml.replace('</ceb:CEB603Message>', obj.signatureXml + '\n</ceb:CEB603Message>');
    else if (obj.ok === false) return { ok: false, code: 'CEB_SIGNATURE_FAILED', msg: obj.msg || obj.error || '电子签名服务拒绝签名', detail: obj };
  } else if (out.startsWith('<')) {
    manifest = out;
  }
  if (!manifest || !/<(?:[a-zA-Z0-9]+:)?Signature\b/.test(manifest) || !/<(?:[a-zA-Z0-9]+:)?SignatureValue\b/.test(manifest)) {
    return { ok: false, code: 'CEB_SIGNATURE_FAILED', msg: '电子签名服务响应缺少有效的 XML 签名节点', detail: clip(text, 500) };
  }
  if (!/<ceb:CEB603Message\b/.test(manifest)) manifest = xml.replace('</ceb:CEB603Message>', manifest + '\n</ceb:CEB603Message>');
  return { ok: true, signedXml: manifest, mode: 'signer_http' };
}

async function submitDeclaration(batch, opts) {
  const o = opts || {};
  const env = o.env || process.env;
  const cfg = config({ env, runtime: o.runtime });
  if (!cfg.configured) {
    const why = cfg.mode === 'manual' ? '未配置自动申报通道' : '自动申报通道缺少网址、令牌或签名配置';
    return { ok: false, code: 'NO_CREDENTIAL', mode: cfg.mode, msg: why + '，未提交任何申报；请导出清单交报关行，取得官方回执后再人工录入。', hint: adapterStatus({ env, runtime: o.runtime }).hint };
  }
  const prepared = prepareCeb603(batch, { env, now: o.now, runtime: o.runtime });
  if (!prepared.ok) {
    return {
      ok: false, code: 'CEB_FIELDS_MISSING', mode: cfg.mode,
      missing: prepared.missing,
      msg: 'CEB603 出口清单必填资料不完整（缺 ' + prepared.missing.length + ' 项）：' + prepared.missing.slice(0, 6).map(x => x.label).join('、') + (prepared.missing.length > 6 ? ' 等' : ''),
      hint: '请在「报关资料」里补齐带“官方清单必填”的资料后再提交；不会向任何外部通道发送不完整报文。'
    };
  }
  const model = prepared.model;
  const xml = serializeCeb603Xml(model);
  let requestText = cfg.format === 'json' ? JSON.stringify(model, null, 2) : xml;
  const idempotencyKey = 'guixin-9610-' + (trim(batch && batch.batchNo) || 'unknown');
  const fetchImpl = o.fetchImpl || global.fetch;
  if (typeof fetchImpl !== 'function') return { ok: false, code: 'EXTERNAL_FAILED', mode: cfg.mode, requestText, responseText: '', httpStatus: 0, msg: '运行环境不支持外部网络调用' };
  let signatureMode = cfg.signatureMode;
  if (cfg.format !== 'json') {
    const signed = await signXml(cfg, xml, fetchImpl);
    if (!signed.ok) return { ok: false, code: signed.code, mode: cfg.mode, requestText: xml, responseText: '', httpStatus: 0, error: { code: signed.code, message: signed.msg, detail: signed.detail || null }, msg: signed.msg };
    requestText = signed.signedXml;
    signatureMode = signed.mode;
  }
  const headers = {
    'Accept': 'application/json, application/xml',
    'Content-Type': cfg.format === 'json' ? 'application/json; charset=utf-8' : 'application/xml; charset=utf-8',
    'Idempotency-Key': idempotencyKey,
    'X-Guixin-Adapter': ADAPTER_VERSION,
    'X-Guixin-Signature-Mode': signatureMode
  };
  if (cfg.token) headers.Authorization = 'Bearer ' + cfg.token;
  let res;
  let responseText = '';
  try {
    res = await fetchImpl(cfg.endpoint, { method: 'POST', headers, body: requestText, redirect: 'error', signal: AbortSignal.timeout(cfg.timeoutMs) });
    responseText = await res.text();
  } catch (e) {
    const timedOut = e && (e.name === 'TimeoutError' || e.name === 'AbortError');
    return { ok: false, code: 'EXTERNAL_FAILED', mode: cfg.mode, requestText, responseText: clip(responseText), httpStatus: 0, error: { name: (e && e.name) || 'Error', message: clip((e && e.message) || e, 500) }, msg: timedOut ? '外部申报通道请求超时，未取得回执；批次保持草稿，可重试或人工录入回执。' : '外部申报通道请求失败，未取得回执；批次保持草稿，可重试或人工录入回执。' };
  }
  if (!res || !res.ok) {
    const status = res ? res.status : 0;
    const parsedErr = parseReceipt(responseText, status);
    return { ok: false, code: 'EXTERNAL_REJECTED', mode: cfg.mode, requestText, responseText: clip(responseText), httpStatus: status, error: { httpStatus: status, receipt: parsedErr.receipt || null, message: parsedErr.msg || '' }, msg: parsedErr.msg || ('外部申报通道返回错误（HTTP ' + status + '），未取得官方回执；批次保持草稿。') };
  }
  const parsed = parseReceipt(responseText, res.status);
  if (!parsed.ok) {
    return {
      ok: false, code: parsed.code || 'EXTERNAL_RECEIPT_INVALID', pending: !!parsed.pending, mode: cfg.mode, format: cfg.format,
      requestText, responseText: clip(responseText), httpStatus: res.status,
      receipt: parsed.receipt || null, error: parsed.error || null,
      msg: parsed.msg || '外部通道响应缺少有效官方回执，未改变批次状态。'
    };
  }
  return {
    ok: true, mode: cfg.mode, format: cfg.format, signatureMode,
    requestText, responseText: clip(responseText), httpStatus: res.status,
    idempotencyKey, receipt: parsed.receipt
  };
}

module.exports = {
  ADAPTER_VERSION, CEB_NS, CURRENCY_CODES, COUNTRY_CODES, TRANSPORT_CODES, WRAP_CODES, UNIT_CODES, RETURN_STATUS,
  config, adapterStatus, prepareCeb603, buildDeclarationMessage, serializeCeb603Xml, serializeMessage,
  parseReceipt, submitDeclaration
};
