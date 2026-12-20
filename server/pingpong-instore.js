// ============================================================
// pingpong-instore.js — PingPong Checkout 终端收单（云 MIS）V4 适配器
// ------------------------------------------------------------
// 官方公开文档：
//   acquirer-api-docs-v4-en.pingpongx.com/notes/zh/api/services/InPersonPayments/*
// 覆盖：unifiedPay / payment/query / payment/refund / refund/query / misCancel
// 公共请求字段：accId/clientId/signType/sign/version/bizContent
// 签名：全报文除 sign 外按 key ASCII 升序 key=value&...，前加盐 secretKey，
//       SHA256（或 MD5）后转大写。
// 边界：每个商家只使用自己在加密库里的终端凭证；无凭证不请求、不造交易；
//       响应与异步通知必须带有效签名；本地保存交易/退款台账与状态；
//       终态不回退；金额/币种不一致会标记并拒绝采用通知；不从估算生成回款。
// ============================================================
'use strict';

const crypto = require('crypto');
const store = require('./store');
const vault = require('./pingpong-instore-vault');

const FILE = 'pingpong_instore_payments.json';
const DEFAULT_NOTIFY_URL = 'https://global.guixinkeji.cn/api/settlement/pingpong/instore/notify';
const ENDPOINTS = {
  sandbox: 'https://sandbox-acquirer-payment-instore-sg.pingpongx.com',
  'prod-fra': 'https://acquirer-payment-instore.pingpongx.com',
  'prod-sg': 'https://acquirer-payment-instore-sg.pingpongx.com',
  'prod-us': 'https://acquirer-payment-instore-us.pingpongx.com'
};
const PATHS = {
  pay: '/onsiteAcquirer/payment/unifiedPay',
  query: '/onsiteAcquirer/payment/query',
  refund: '/onsiteAcquirer/payment/refund',
  refundQuery: '/onsiteAcquirer/refund/query',
  cancel: '/onsiteAcquirer/payment/misCancel'
};
const METHODS = ['Card Purchase', 'QR-POSScan', 'QR Payment', 'Octopus'];
const OK_CODES = new Set(['000000', '001000', '002000']);
// 官方不同页面同时出现 PROCESSING 与 IPROCESSING（查询页笔误），两者都接受并归为 PROCESSING。
const ORDER_QUERY_STATUSES = new Set(['INIT', 'PROCESSING', 'IPROCESSING', 'SUCCESS', 'FAILED', 'AUTH_SUCCESS', 'CANCEL', 'CLOSED']);
const ORDER_NOTIFY_STATUSES = new Set(['SUCCESS', 'FAILED', 'CANCEL', 'AUTH_SUCCESS']);
const REFUND_CREATE_STATUSES = new Set(['ACCEPT_SUCCESS', 'FAILED', 'PROCESSING']);
const REFUND_QUERY_STATUSES = new Set(['PROCESSING', 'SUCCESS', 'FAILED']);
const CARD_TRANSINFO_FIELDS = [
  'acqBankName', 'acqTermnialId', 'acqMerchantId', 'acqRRN', 'acqStan', 'acqRspCode',
  'acqRspMessage', 'acqBatchNumber', 'acqInvoiceNumber', 'desensitizedCardNo',
  'issuerBankName', 'cardHolderName', 'cardType', 'issuerBankCountry', 'cardBrand'
];
const NOTIFY_CARD_FIELDS = [
  'cardLevel', 'cardType', 'firstName', 'lastName', 'firstSixDigits', 'lastFourDigits',
  'ipCountry', 'isoCountry', 'issuringBank', 'isoCountryA2', 'paymentBrand'
];
const CUSTOMER_LIMITS = { firstName: 24, lastName: 24, email: 128, phone: 20, birthDate: 10, identificationType: 20, identificationId: 20 };
const GOODS_LIMITS = { name: 128, description: 255, sku: 255, unitPrice: 12, number: 12, imgUrl: 255, virtualProduct: 1 };

function trim(v) { return v === undefined || v === null ? '' : String(v).trim(); }
function short(v, n) { return trim(v).slice(0, n || 200); }
function hasUnsafe(v) { return /[<>\u0000-\u001f\u007f]/.test(v === undefined || v === null ? '' : String(v)); }
function tooLong(v, n) { return trim(v).length > n; }
function getBase(creds, env) {
  const override = trim(env && env.PINGPONG_INSTORE_API_BASE).replace(/\/+$/, '');
  return override || ENDPOINTS[creds.environment] || ENDPOINTS.sandbox;
}
function canUseEnv(creds) { return !!(creds && creds.accId && creds.clientId && creds.secretKey); }

function signContent(salt, fields, signType) {
  const keys = Object.keys(fields || {}).filter(k => k !== 'sign').sort();
  const parts = [];
  for (const k of keys) {
    const v = fields[k];
    if (v === undefined || v === null) continue;
    const s = typeof v === 'object' ? JSON.stringify(v) : String(v);
    if (s === '') continue;
    parts.push(k + '=' + s);
  }
  const payload = String(salt || '') + parts.join('&');
  const algo = String(signType || 'SHA256').toUpperCase() === 'MD5' ? 'md5' : 'sha256';
  return crypto.createHash(algo).update(payload, 'utf8').digest('hex').toUpperCase();
}

function sameSign(a, b) {
  const x = Buffer.from(String(a || '').toUpperCase());
  const y = Buffer.from(String(b || '').toUpperCase());
  return x.length === y.length && x.length > 0 && crypto.timingSafeEqual(x, y);
}

function verifySignedObject(creds, obj) {
  if (!obj || typeof obj !== 'object') return false;
  if (!obj.sign) return false;
  const signType = trim(obj.signType || creds.signType || 'SHA256').toUpperCase();
  const candidates = [];
  if (typeof obj.bizContent === 'string') candidates.push(obj.bizContent);
  else if (obj.bizContent && typeof obj.bizContent === 'object') {
    candidates.push(JSON.stringify(obj.bizContent));
  }
  for (const bc of candidates) {
    const fields = {};
    for (const k of Object.keys(obj)) {
      if (k === 'sign') continue;
      fields[k] = k === 'bizContent' ? bc : obj[k];
    }
    if (sameSign(obj.sign, signContent(creds.secretKey, fields, signType))) return true;
  }
  return false;
}

function signRequest(creds, bizContent) {
  const bizStr = typeof bizContent === 'string' ? bizContent : JSON.stringify(bizContent || {});
  const signType = trim(creds.signType || 'SHA256').toUpperCase() === 'MD5' ? 'MD5' : 'SHA256';
  const body = {
    accId: creds.accId,
    clientId: creds.clientId,
    signType,
    version: '1.0',
    bizContent: bizStr
  };
  body.sign = signContent(creds.secretKey, body, signType);
  return body;
}

async function callApi(creds, pathKey, bizContent, opts) {
  const o = opts || {};
  const env = o.env || process.env;
  const base = getBase(creds, env);
  const url = base + PATHS[pathKey];
  const body = signRequest(creds, bizContent);
  const fetchImpl = o.fetchImpl || global.fetch;
  if (typeof fetchImpl !== 'function') return { ok: false, code: 'PINGPONG_UNAVAILABLE', msg: '运行环境不支持外部网络请求' };
  let res, text = '';
  try {
    res = await fetchImpl(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(body),
      redirect: 'error',
      signal: AbortSignal.timeout(Number(o.timeoutMs) || 15000)
    });
    text = await res.text();
  } catch (e) {
    const timedOut = e && (e.name === 'TimeoutError' || e.name === 'AbortError');
    return { ok: false, code: 'PINGPONG_UNAVAILABLE', msg: timedOut ? 'PingPong 终端服务请求超时，未取得结果' : 'PingPong 终端服务连不上，未取得结果' };
  }
  let data = null;
  try { data = JSON.parse(text); } catch (e) { data = null; }
  if (!res || !res.ok) {
    const status = res ? res.status : 0;
    if (status === 429) return { ok: false, code: 'PINGPONG_RATE_LIMITED', msg: 'PingPong 终端服务请求过于频繁，请稍后重试', httpStatus: status };
    return {
      ok: false,
      code: status >= 500 || status === 0 ? 'PINGPONG_UNAVAILABLE' : 'PINGPONG_API_ERROR',
      msg: 'PingPong 终端服务返回 HTTP ' + status + (data && data.description ? '：' + short(data.description, 160) : ''),
      httpStatus: status, upstreamCode: data && data.code
    };
  }
  if (!data || typeof data !== 'object') return { ok: false, code: 'PINGPONG_UNAVAILABLE', msg: 'PingPong 终端服务响应不是合法 JSON' };
  if (!verifySignedObject(creds, data)) return { ok: false, code: 'PINGPONG_SIGNATURE_INVALID', msg: 'PingPong 终端服务响应缺少签名或验签失败，已拒绝使用该响应', httpStatus: res.status };
  if (data.accId && trim(data.accId) !== trim(creds.accId)) return { ok: false, code: 'PINGPONG_API_ERROR', msg: 'PingPong 终端服务响应 accId 与当前凭证不一致，已拒绝使用该响应', httpStatus: res.status };
  if (data.clientId && trim(data.clientId) !== trim(creds.clientId)) return { ok: false, code: 'PINGPONG_API_ERROR', msg: 'PingPong 终端服务响应 clientId 与当前凭证不一致，已拒绝使用该响应', httpStatus: res.status };
  if (!OK_CODES.has(String(data.code || ''))) {
    return { ok: false, code: 'PINGPONG_API_ERROR', msg: 'PingPong 终端服务返回错误：' + short(data.description || ('code=' + data.code), 220), upstreamCode: data.code, description: data.description || '', httpStatus: res.status };
  }
  let biz = data.bizContent;
  if (typeof biz === 'string' && biz.trim()) { try { biz = JSON.parse(biz); } catch (e) { biz = null; } }
  if (!biz || typeof biz !== 'object' || Array.isArray(biz)) biz = {};
  return { ok: true, code: String(data.code), description: trim(data.description), bizContent: biz, httpStatus: res.status };
}

function loadDb() {
  const raw = store.load(FILE, { orders: {}, refunds: {} });
  if (!raw || typeof raw !== 'object') return { orders: {}, refunds: {} };
  return { orders: raw.orders && typeof raw.orders === 'object' ? raw.orders : {}, refunds: raw.refunds && typeof raw.refunds === 'object' ? raw.refunds : {} };
}
function saveDb(db) { store.save(FILE, db, { redaction: true }); }
function orderKey(owner, merchantTransactionId) { return String(owner || '').toLowerCase() + '|' + trim(merchantTransactionId); }
function refundKey(owner, merchantRefundId) { return String(owner || '').toLowerCase() + '|' + trim(merchantRefundId); }

function publicRefund(r) {
  if (!r) return null;
  return {
    merchantRefundId: r.merchantRefundId, transactionRefundId: r.transactionRefundId || '',
    merchantTransactionId: r.merchantTransactionId, amount: r.amount, currency: r.currency,
    status: r.status, upstreamStatus: r.upstreamStatus || '', lastIgnoredStatus: r.lastIgnoredStatus || '',
    upstreamAmountMismatch: r.upstreamAmountMismatch || '', upstreamCurrencyMismatch: r.upstreamCurrencyMismatch || '',
    refundTime: r.refundTime || '', refundEndingTime: r.refundEndingTime || '',
    resultCode: r.resultCode || '', resultDescription: r.resultDescription || '',
    remark: r.remark || '', createdAt: r.createdAt, updatedAt: r.updatedAt
  };
}
function publicOrder(o, db) {
  if (!o) return null;
  const refunds = Object.values((db && db.refunds) || {}).filter(r => r.owner === o.owner && r.merchantTransactionId === o.merchantTransactionId).map(publicRefund);
  return {
    merchantTransactionId: o.merchantTransactionId, transactionId: o.transactionId || '',
    amount: o.amount, currency: o.currency, paymentMethod: o.paymentMethod, tradeCountry: o.tradeCountry,
    deviceSn: o.deviceSn, deviceModel: o.deviceModel, cashierDeviceId: o.cashierDeviceId,
    status: o.status || 'INIT', upstreamStatus: o.upstreamStatus || '', lastIgnoredStatus: o.lastIgnoredStatus || '',
    cancelStatus: o.cancelStatus || '', qrCode: o.qrCode || '', qrUrl: o.qrUrl || '', qrCodeExpired: o.qrCodeExpired || '',
    remark: o.remark || '', requestId: o.requestId || '', requestTime: o.requestTime || '',
    createdAt: o.createdAt, updatedAt: o.updatedAt, lastQueriedAt: o.lastQueriedAt || '',
    transactionTime: o.transactionTime || '', transactionEndingTime: o.transactionEndingTime || '',
    lastCancelAt: o.lastCancelAt || '', lastNotifyAt: o.lastNotifyAt || '',
    upstreamAmountMismatch: o.upstreamAmountMismatch || '', upstreamCurrencyMismatch: o.upstreamCurrencyMismatch || '',
    resultCode: o.resultCode || '', resultDescription: o.resultDescription || '',
    cardTransinfo: o.cardTransinfo || null,
    notifyCardInfo: o.notifyCardInfo || null, notifyIssuerCode: o.notifyIssuerCode || '', notifyIssuerMsg: o.notifyIssuerMsg || '',
    notifyPaymentMethod: o.notifyPaymentMethod || '', refunds
  };
}

function nowMs(opts) { return (opts && opts.now && opts.now()) || Date.now(); }
function nowIso(ms) { return new Date(ms).toISOString(); }
function genId(prefix, ms) { return prefix + '-' + ms.toString(36).toUpperCase() + '-' + crypto.randomBytes(3).toString('hex').toUpperCase(); }
function isIpv4(s) {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(trim(s));
  return !!m && m.slice(1).every(x => Number(x) >= 0 && Number(x) <= 255);
}
function validAmount(v) {
  const s = trim(v);
  if (!s || s.length > 12) return false;
  if (!/^\d{1,10}(\.\d{1,6})?$/.test(s)) return false;
  return Number(s) > 0;
}
function amountUnits(v) {
  const m = /^(\d+)(?:\.(\d{1,6}))?$/.exec(trim(v));
  if (!m) return null;
  return BigInt(m[1]) * 1000000n + BigInt((m[2] || '').padEnd(6, '0'));
}
function validCurrency(v) { return /^[A-Z]{3}$/.test(trim(v).toUpperCase()); }
function validCountry(v) { return /^[A-Z]{2}$/.test(trim(v).toUpperCase()); }
function validPublicUrl(s) {
  const v = trim(s);
  if (!v) return true;
  if (v.length > 255 || hasUnsafe(v)) return false;
  try {
    const u = new URL(v);
    if (!['https:', 'http:'].includes(u.protocol)) return false;
    const h = u.hostname.toLowerCase();
    if (h === 'localhost' || h === '127.0.0.1' || h === '::1' || /^10\./.test(h) || /^192\.168\./.test(h) || /^172\.(1[6-9]|2\d|3[01])\./.test(h)) return false;
    return true;
  } catch (e) { return false; }
}
function cleanCustomer(c, errors) {
  if (c === undefined || c === null) return null;
  if (typeof c !== 'object' || Array.isArray(c)) { errors.push('customer 必须是对象'); return null; }
  const out = {};
  for (const k of Object.keys(CUSTOMER_LIMITS)) {
    if (c[k] === undefined || c[k] === null || trim(c[k]) === '') continue;
    const s = trim(c[k]);
    if (tooLong(s, CUSTOMER_LIMITS[k])) { errors.push('customer.' + k + ' 超过 ' + CUSTOMER_LIMITS[k] + ' 位'); continue; }
    if (hasUnsafe(s)) { errors.push('customer.' + k + ' 含有不安全字符'); continue; }
    out[k] = s;
  }
  if (out.birthDate && !/^\d{4}-\d{2}-\d{2}$/.test(out.birthDate)) errors.push('customer.birthDate 须为 YYYY-MM-DD');
  return Object.keys(out).length ? out : null;
}
function cleanGoods(arr, errors) {
  if (arr === undefined || arr === null) return null;
  if (!Array.isArray(arr)) { errors.push('goods 必须是数组'); return null; }
  const out = [];
  for (let i = 0; i < arr.length; i++) {
    const g = arr[i];
    if (!g || typeof g !== 'object' || Array.isArray(g)) { errors.push('goods[' + i + '] 必须是对象'); continue; }
    const item = {};
    for (const k of Object.keys(GOODS_LIMITS)) {
      if (g[k] === undefined || g[k] === null || trim(g[k]) === '') continue;
      const s = trim(g[k]);
      if (tooLong(s, GOODS_LIMITS[k])) { errors.push('goods[' + i + '].' + k + ' 超过 ' + GOODS_LIMITS[k] + ' 位'); continue; }
      if (hasUnsafe(s)) { errors.push('goods[' + i + '].' + k + ' 含有不安全字符'); continue; }
      if (k === 'virtualProduct' && !['Y', 'N'].includes(s.toUpperCase())) { errors.push('goods[' + i + '].virtualProduct 只允许 Y 或 N'); continue; }
      item[k] = k === 'virtualProduct' ? s.toUpperCase() : s;
    }
    if (Object.keys(item).length) out.push(item);
  }
  return out.length ? out : null;
}

function normalizeOrderStatus(raw) {
  const st = trim(raw).toUpperCase();
  return st === 'IPROCESSING' ? 'PROCESSING' : st;
}
function applyOrderStatus(rec, rawStatus) {
  const raw = trim(rawStatus).toUpperCase();
  if (!raw) return false;
  const st = normalizeOrderStatus(raw);
  const cur = rec.status || 'INIT';
  if (['SUCCESS', 'CANCEL', 'CLOSED'].includes(cur)) {
    if (st !== cur) rec.lastIgnoredStatus = raw;
    return false;
  }
  if (cur === 'AUTH_SUCCESS' && ['INIT', 'PROCESSING', 'FAILED'].includes(st)) {
    rec.lastIgnoredStatus = raw;
    return false;
  }
  rec.status = st;
  return true;
}
function applyRefundStatus(rec, rawStatus) {
  const st = trim(rawStatus).toUpperCase();
  if (!st) return false;
  const cur = rec.status || '';
  if (['SUCCESS', 'FAILED'].includes(cur) && st !== cur) { rec.lastIgnoredStatus = st; return false; }
  rec.status = st;
  return true;
}
function cleanCardTransinfo(ci) {
  if (!ci || typeof ci !== 'object' || Array.isArray(ci)) return null;
  const out = {};
  for (const k of CARD_TRANSINFO_FIELDS) {
    if (trim(ci[k])) out[k] = short(ci[k], 255);
  }
  return Object.keys(out).length ? out : null;
}
function cleanNotifyCardInfo(ci) {
  if (!ci || typeof ci !== 'object' || Array.isArray(ci)) return null;
  const out = {};
  for (const k of NOTIFY_CARD_FIELDS) {
    if (trim(ci[k])) out[k] = short(ci[k], 255);
  }
  return Object.keys(out).length ? out : null;
}

async function pay(owner, input, opts) {
  const o = opts || {};
  const env = o.env || process.env;
  const creds = vault.resolve(owner);
  if (!creds) return { ok: false, code: 'NO_CREDENTIAL', msg: '还没有配置你的 PingPong 终端收单凭证，请先在「收款与结汇」里保存终端凭证' };
  const b = input || {};
  const ms = nowMs(o);
  const nowSec = Math.floor(ms / 1000);
  const requestTime = trim(b.requestTime) || String(ms);
  const requestId = trim(b.requestId) || genId('PPI-REQ', ms);
  const merchantTransactionId = trim(b.merchantTransactionId) || genId('PPI-TXN', ms);
  const deviceSn = trim(b.deviceSn || creds.defaultDeviceSn);
  const deviceModel = trim(b.deviceModel || creds.defaultDeviceModel);
  const cashierDeviceId = trim(b.cashierDeviceId || creds.defaultCashierDeviceId);
  const shopperIp = trim(b.shopperIp || creds.defaultShopperIp);
  const paymentMethod = trim(b.paymentMethod);
  const currency = trim(b.currency || 'USD').toUpperCase();
  const amount = trim(b.amount);
  const tradeCountry = trim(b.tradeCountry || creds.defaultTradeCountry || 'US').toUpperCase();
  let timeExpire = trim(b.timeExpire);
  const captureRaw = b.captureDelayHours === undefined || b.captureDelayHours === '' || b.captureDelayHours === null ? 0 : Number(b.captureDelayHours);
  const remark = trim(b.remark);
  const notificationUrl = trim(b.notificationUrl || env.PINGPONG_INSTORE_NOTIFY_URL || DEFAULT_NOTIFY_URL);
  const errors = [];
  if (!requestId) errors.push('requestId');
  else if (tooLong(requestId, 64) || hasUnsafe(requestId)) errors.push('requestId（最多 64 位且不含不安全字符）');
  if (!merchantTransactionId) errors.push('merchantTransactionId');
  else if (tooLong(merchantTransactionId, 64) || hasUnsafe(merchantTransactionId)) errors.push('merchantTransactionId（最多 64 位且不含不安全字符）');
  if (!requestTime || !/^\d{13}$/.test(requestTime)) errors.push('requestTime（13 位毫秒时间戳）');
  if (!deviceSn) errors.push('设备序列号 deviceSn');
  else if (tooLong(deviceSn, 64) || hasUnsafe(deviceSn)) errors.push('deviceSn（最多 64 位且不含不安全字符）');
  if (!deviceModel) errors.push('设备型号 deviceModel');
  else if (tooLong(deviceModel, 64) || hasUnsafe(deviceModel)) errors.push('deviceModel（最多 64 位且不含不安全字符）');
  if (!cashierDeviceId) errors.push('收银机设备编号 cashierDeviceId');
  else if (hasUnsafe(cashierDeviceId)) errors.push('cashierDeviceId 不能包含不安全字符');
  if (!isIpv4(shopperIp) || hasUnsafe(shopperIp)) errors.push('用户 IPv4 地址 shopperIp');
  if (!METHODS.includes(paymentMethod)) errors.push('支付方式 paymentMethod（' + METHODS.join(' / ') + '）');
  if (!validCurrency(currency)) errors.push('三位币种 currency');
  if (!validAmount(amount)) errors.push('交易金额 amount（大于 0、最多 12 位且精度不超过 6 位的数字字符串）');
  if (!validCountry(tradeCountry)) errors.push('交易国家二字码 tradeCountry');
  if (timeExpire) {
    if (!/^\d{10}$/.test(timeExpire)) errors.push('订单超期时间 timeExpire（10 位秒级时间戳）');
    else {
      const ts = Number(timeExpire);
      if (ts < nowSec + 60) timeExpire = String(nowSec + 60);
      else if (ts > nowSec + 259200) timeExpire = String(nowSec + 259200);
    }
  } else {
    timeExpire = String(nowSec + 259200);
  }
  if (!Number.isInteger(captureRaw) || captureRaw !== 0) errors.push('captureDelayHours（终端收单仅支持 0 立即扣款；手动请款请走线上预授权流程）');
  if (remark && (tooLong(remark, 255) || hasUnsafe(remark))) errors.push('remark（最多 255 位且不含不安全字符）');
  if (!validPublicUrl(notificationUrl)) errors.push('notificationUrl（最多 255 位、公网 http/https 地址，不能是 localhost 或内网地址）');
  const customer = cleanCustomer(b.customer, errors);
  const goods = cleanGoods(b.goods, errors);
  if (errors.length) return { ok: false, code: 'INVALID', msg: '终端收款资料不完整或不合法：' + errors.slice(0, 6).join('；') };

  const db = loadDb();
  if (db.orders[orderKey(owner, merchantTransactionId)]) {
    return { ok: false, code: 'INVALID', msg: '该终端订单号 merchantTransactionId 已存在，请使用「查询」刷新状态或更换新的订单号' };
  }
  const biz = {
    requestId, requestTime, captureDelayHours: 0, deviceSn, deviceModel,
    merchantTransactionId, amount, currency, cashierDeviceId, shopperIp,
    paymentMethod, timeExpire, tradeCountry
  };
  if (notificationUrl) biz.notificationUrl = notificationUrl;
  if (remark) biz.remark = remark;
  if (customer) biz.customer = customer;
  if (goods) biz.goods = goods;

  const r = await callApi(creds, 'pay', biz, o);
  if (!r.ok) return r;
  const rb = r.bizContent;
  const respTxn = trim(rb.transactionId), respMtx = trim(rb.merchantTransactionId);
  if (!respTxn || !respMtx) return { ok: false, code: 'PINGPONG_API_ERROR', msg: 'PingPong 终端服务响应缺少 transactionId / merchantTransactionId' };
  if (respMtx !== merchantTransactionId) return { ok: false, code: 'PINGPONG_API_ERROR', msg: 'PingPong 终端服务响应 merchantTransactionId 与请求不一致，已拒绝落账' };
  const createdAt = nowIso(ms);
  const rec = {
    owner: String(owner).toLowerCase(), environment: creds.environment,
    merchantTransactionId, transactionId: respTxn,
    amount, currency, paymentMethod, tradeCountry, deviceSn, deviceModel, cashierDeviceId,
    status: 'PROCESSING', upstreamStatus: '', lastIgnoredStatus: '', cancelStatus: '',
    qrCode: trim(rb.qrCode), qrUrl: trim(rb.qrUrl), qrCodeExpired: trim(rb.qrCodeExpired),
    remark: trim(rb.remark) || remark, requestId, requestTime,
    createdAt, updatedAt: createdAt,
    customerProvided: !!customer, goodsCount: goods ? goods.length : 0
  };
  db.orders[orderKey(owner, merchantTransactionId)] = rec;
  saveDb(db);
  return { ok: true, order: publicOrder(rec, db), upstreamCode: r.code, description: r.description };
}

function findOrder(db, owner, input) {
  const b = input || {};
  const own = String(owner).toLowerCase();
  if (trim(b.merchantTransactionId)) return db.orders[orderKey(owner, b.merchantTransactionId)] || null;
  if (trim(b.transactionId)) return Object.values(db.orders).find(x => x.owner === own && x.transactionId === trim(b.transactionId)) || null;
  return null;
}

async function query(owner, input, opts) {
  const o = opts || {};
  const creds = vault.resolve(owner);
  if (!creds) return { ok: false, code: 'NO_CREDENTIAL', msg: '还没有配置你的 PingPong 终端收单凭证' };
  const b = input || {};
  if (!trim(b.merchantTransactionId) && !trim(b.transactionId)) return { ok: false, code: 'INVALID', msg: '查询需至少提供 merchantTransactionId 或 transactionId' };
  const db = loadDb();
  const rec = findOrder(db, owner, b);
  if (!rec) return { ok: false, code: 'NOT_FOUND', msg: '本地没有找到这笔终端交易' };
  const ms = nowMs(o);
  const requestId = trim(b.requestId) || genId('PPI-QRY', ms);
  if (tooLong(requestId, 64) || hasUnsafe(requestId)) return { ok: false, code: 'INVALID', msg: 'requestId 最多 64 位且不能含不安全字符' };
  const requestTime = String(ms);
  if (!/^\d{13}$/.test(requestTime)) return { ok: false, code: 'INVALID', msg: 'requestTime 不是有效的 13 位毫秒时间戳' };
  const biz = { requestId, requestTime, merchantTransactionId: rec.merchantTransactionId };
  if (rec.transactionId) biz.transactionId = rec.transactionId;
  const r = await callApi(creds, 'query', biz, o);
  if (!r.ok) return r;
  const rb = r.bizContent;
  const rawStatus = trim(rb.status).toUpperCase();
  if (!ORDER_QUERY_STATUSES.has(rawStatus)) return { ok: false, code: 'PINGPONG_API_ERROR', msg: '查询响应缺少有效交易状态' };
  const rtx = trim(rb.transactionId), rmtx = trim(rb.merchantTransactionId);
  if (!rtx && !rmtx) return { ok: false, code: 'PINGPONG_API_ERROR', msg: '查询响应缺少交易流水号' };
  if (rmtx && rmtx !== rec.merchantTransactionId) return { ok: false, code: 'PINGPONG_API_ERROR', msg: '查询响应 merchantTransactionId 与本地订单不一致，已拒绝更新' };
  if (rtx && rec.transactionId && rtx !== rec.transactionId) return { ok: false, code: 'PINGPONG_API_ERROR', msg: '查询响应 transactionId 与本地订单不一致，已拒绝更新' };
  rec.upstreamStatus = rawStatus;
  applyOrderStatus(rec, rawStatus);
  if (rtx) rec.transactionId = rtx;
  if (trim(rb.transactionTime)) rec.transactionTime = trim(rb.transactionTime);
  if (trim(rb.transactionEndingTime)) rec.transactionEndingTime = trim(rb.transactionEndingTime);
  if (trim(rb.remark)) rec.remark = short(rb.remark, 255);
  if (trim(rb.resultCode)) rec.resultCode = trim(rb.resultCode);
  if (trim(rb.resultDescription)) rec.resultDescription = short(rb.resultDescription, 500);
  const ci = cleanCardTransinfo(rb.cardTransinfo);
  if (ci) rec.cardTransinfo = ci;
  if (trim(rb.currency) && trim(rb.currency).toUpperCase() !== rec.currency) rec.upstreamCurrencyMismatch = trim(rb.currency).toUpperCase();
  if (trim(rb.amount) && trim(rb.amount) !== rec.amount) rec.upstreamAmountMismatch = trim(rb.amount);
  rec.lastQueriedAt = nowIso(ms);
  rec.updatedAt = nowIso(ms);
  db.orders[orderKey(owner, rec.merchantTransactionId)] = rec;
  saveDb(db);
  return { ok: true, order: publicOrder(rec, db), upstreamCode: r.code, description: r.description };
}

async function refund(owner, input, opts) {
  const o = opts || {};
  const creds = vault.resolve(owner);
  if (!creds) return { ok: false, code: 'NO_CREDENTIAL', msg: '还没有配置你的 PingPong 终端收单凭证' };
  const b = input || {};
  const db = loadDb();
  const ord = findOrder(db, owner, b);
  if (!ord) return { ok: false, code: 'NOT_FOUND', msg: '本地没有找到要退款的终端交易' };
  if (ord.status !== 'SUCCESS') {
    return { ok: false, code: 'INVALID', msg: '只有支付成功（SUCCESS）的终端交易可以申请退款，当前状态：' + (ord.status || '未知') };
  }
  const ms = nowMs(o);
  const requestTime = String(trim(b.requestTime) || ms);
  const merchantRefundId = trim(b.merchantRefundId) || genId('PPI-REF', ms);
  const amount = trim(b.amount);
  const currency = trim(b.currency || ord.currency).toUpperCase();
  const deviceSn = trim(b.deviceSn !== undefined ? b.deviceSn : ord.deviceSn);
  const deviceModel = trim(b.deviceModel !== undefined ? b.deviceModel : ord.deviceModel);
  const cashierDeviceId = trim(b.cashierDeviceId !== undefined ? b.cashierDeviceId : ord.cashierDeviceId);
  const errors = [];
  if (!/^\d{13}$/.test(requestTime)) errors.push('requestTime（13 位毫秒时间戳）');
  if (!merchantRefundId) errors.push('merchantRefundId');
  else if (tooLong(merchantRefundId, 64) || hasUnsafe(merchantRefundId)) errors.push('merchantRefundId（最多 64 位且不含不安全字符）');
  if (!validAmount(amount)) errors.push('退款金额 amount');
  if (!validCurrency(currency)) errors.push('币种 currency');
  if (validCurrency(currency) && currency !== ord.currency) errors.push('退款币种必须与原交易一致');
  if (!deviceSn) errors.push('设备序列号 deviceSn（POS 退款必填）');
  else if (tooLong(deviceSn, 64) || hasUnsafe(deviceSn)) errors.push('deviceSn（最多 64 位且不含不安全字符）');
  if (!deviceModel) errors.push('设备型号 deviceModel（POS 退款必填）');
  else if (tooLong(deviceModel, 64) || hasUnsafe(deviceModel)) errors.push('deviceModel（最多 64 位且不含不安全字符）');
  if (!cashierDeviceId) errors.push('收银机设备编号 cashierDeviceId');
  else if (hasUnsafe(cashierDeviceId)) errors.push('cashierDeviceId 不能包含不安全字符');
  if (errors.length) return { ok: false, code: 'INVALID', msg: '退款资料不完整或不合法：' + errors.slice(0, 6).join('；') };
  if (db.refunds[refundKey(owner, merchantRefundId)]) {
    return { ok: false, code: 'INVALID', msg: '退款流水号 merchantRefundId 已存在，请使用「退款查询」刷新或更换新的退款流水号' };
  }
  const active = Object.values(db.refunds).filter(r => r.owner === String(owner).toLowerCase() && r.merchantTransactionId === ord.merchantTransactionId && r.status !== 'FAILED');
  const usedUnits = active.reduce((s, r) => { const u = amountUnits(r.amount); return u === null ? s : s + u; }, 0n);
  const reqUnits = amountUnits(amount), ordUnits = amountUnits(ord.amount);
  if (reqUnits === null || ordUnits === null || usedUnits + reqUnits > ordUnits) {
    return { ok: false, code: 'INVALID', msg: '退款金额超过原交易可退金额（已退/处理中折合 ' + usedUnits.toString() + ' 微单位，原交易 ' + ord.amount + ' ' + ord.currency + '）' };
  }
  const biz = { requestTime, merchantTransactionId: ord.merchantTransactionId, merchantRefundId, amount, currency, deviceSn, deviceModel, cashierDeviceId };
  const r = await callApi(creds, 'refund', biz, o);
  if (!r.ok) return r;
  const rb = r.bizContent;
  const rrid = trim(rb.merchantRefundId), rtid = trim(rb.transactionRefundId), rawStatus = trim(rb.status).toUpperCase();
  if (!rtid || !rrid) return { ok: false, code: 'PINGPONG_API_ERROR', msg: '退款响应缺少 transactionRefundId / merchantRefundId' };
  if (rrid !== merchantRefundId) return { ok: false, code: 'PINGPONG_API_ERROR', msg: '退款响应 merchantRefundId 与请求不一致，已拒绝落账' };
  if (!REFUND_CREATE_STATUSES.has(rawStatus)) return { ok: false, code: 'PINGPONG_API_ERROR', msg: '退款响应缺少有效 status' };
  const createdAt = nowIso(ms);
  const rec = {
    owner: String(owner).toLowerCase(), environment: creds.environment,
    merchantTransactionId: ord.merchantTransactionId, merchantRefundId: rrid,
    transactionRefundId: rtid, amount, currency, status: rawStatus, upstreamStatus: rawStatus, lastIgnoredStatus: '',
    refundTime: '', refundEndingTime: '', resultCode: '', resultDescription: '', remark: '',
    createdAt, updatedAt: createdAt
  };
  db.refunds[refundKey(owner, rec.merchantRefundId)] = rec;
  saveDb(db);
  return { ok: true, refund: publicRefund(rec), order: publicOrder(ord, db), upstreamCode: r.code, description: r.description };
}

async function refundQuery(owner, input, opts) {
  const o = opts || {};
  const creds = vault.resolve(owner);
  if (!creds) return { ok: false, code: 'NO_CREDENTIAL', msg: '还没有配置你的 PingPong 终端收单凭证' };
  const b = input || {};
  const db = loadDb();
  const own = String(owner).toLowerCase();
  const mid = trim(b.merchantRefundId);
  const rid = trim(b.refundId || b.transactionRefundId);
  if (!mid && !rid) return { ok: false, code: 'INVALID', msg: '退款查询需至少提供 merchantRefundId 或 refundId' };
  const rec = mid
    ? db.refunds[refundKey(owner, mid)]
    : Object.values(db.refunds).find(x => x.owner === own && x.transactionRefundId === rid);
  if (!rec) return { ok: false, code: 'NOT_FOUND', msg: '本地没有找到这笔退款记录' };
  if (trim(b.merchantTransactionId) && trim(b.merchantTransactionId) !== rec.merchantTransactionId) return { ok: false, code: 'INVALID', msg: '原交易流水号与退款记录不匹配' };
  const ms = nowMs(o);
  const requestTime = String(trim(b.requestTime) || ms);
  if (!/^\d{13}$/.test(requestTime)) return { ok: false, code: 'INVALID', msg: 'requestTime（13 位毫秒时间戳）' };
  const biz = { requestTime, merchantRefundId: rec.merchantRefundId, merchantTransactionId: rec.merchantTransactionId };
  if (rec.transactionRefundId) biz.refundId = rec.transactionRefundId;
  const r = await callApi(creds, 'refundQuery', biz, o);
  if (!r.ok) return r;
  const rb = r.bizContent;
  const rawStatus = trim(rb.status).toUpperCase();
  if (!REFUND_QUERY_STATUSES.has(rawStatus)) return { ok: false, code: 'PINGPONG_API_ERROR', msg: '退款查询响应缺少有效退款状态' };
  rec.upstreamStatus = rawStatus;
  applyRefundStatus(rec, rawStatus);
  if (trim(rb.amount) && trim(rb.amount) !== rec.amount) rec.upstreamAmountMismatch = trim(rb.amount);
  if (trim(rb.currency) && trim(rb.currency).toUpperCase() !== rec.currency) rec.upstreamCurrencyMismatch = trim(rb.currency).toUpperCase();
  if (trim(rb.refundTime)) rec.refundTime = trim(rb.refundTime);
  if (trim(rb.refundEndingTime)) rec.refundEndingTime = trim(rb.refundEndingTime);
  if (trim(rb.resultCode)) rec.resultCode = trim(rb.resultCode);
  if (trim(rb.resultDescription)) rec.resultDescription = short(rb.resultDescription, 500);
  if (trim(rb.remark)) rec.remark = short(rb.remark, 255);
  rec.updatedAt = nowIso(ms);
  db.refunds[refundKey(owner, rec.merchantRefundId)] = rec;
  saveDb(db);
  const ord = db.orders[orderKey(owner, rec.merchantTransactionId)] || null;
  return { ok: true, refund: publicRefund(rec), order: ord ? publicOrder(ord, db) : null, upstreamCode: r.code, description: r.description };
}

async function cancel(owner, input, opts) {
  const o = opts || {};
  const creds = vault.resolve(owner);
  if (!creds) return { ok: false, code: 'NO_CREDENTIAL', msg: '还没有配置你的 PingPong 终端收单凭证' };
  const b = input || {};
  const db = loadDb();
  const ord = findOrder(db, owner, b);
  if (!ord) return { ok: false, code: 'NOT_FOUND', msg: '本地没有找到要取消的终端交易' };
  const ms = nowMs(o);
  const requestTime = String(trim(b.requestTime) || ms);
  if (!/^\d{13}$/.test(requestTime)) return { ok: false, code: 'INVALID', msg: 'requestTime（13 位毫秒时间戳）' };
  const biz = { requestTime, merchantTransactionId: ord.merchantTransactionId };
  const r = await callApi(creds, 'cancel', biz, o);
  if (!r.ok) return r;
  const rb = r.bizContent;
  const rmtx = trim(rb.merchantTransactionId), cancelStatus = trim(rb.cancelStatus).toUpperCase();
  if (!rmtx || rmtx !== ord.merchantTransactionId) return { ok: false, code: 'PINGPONG_API_ERROR', msg: '取消响应 merchantTransactionId 与本地订单不一致，已拒绝更新' };
  if (!['CANCEL_SUCCESS', 'CANCEL_FAIL_PAID', 'CANCEL_PROCESSING'].includes(cancelStatus)) return { ok: false, code: 'PINGPONG_API_ERROR', msg: '取消响应缺少有效 cancelStatus' };
  ord.cancelStatus = cancelStatus;
  if (cancelStatus === 'CANCEL_SUCCESS' && ord.status !== 'SUCCESS' && ord.status !== 'CANCEL') ord.status = 'CLOSED';
  ord.lastCancelAt = nowIso(ms);
  ord.updatedAt = nowIso(ms);
  db.orders[orderKey(owner, ord.merchantTransactionId)] = ord;
  saveDb(db);
  return { ok: true, order: publicOrder(ord, db), cancelStatus, upstreamCode: r.code, description: r.description };
}

function handleNotify(payload, opts) {
  const o = opts || {};
  const b = payload || {};
  const creds = vault.findByMerchant(b.accId, b.clientId);
  if (!creds) return { ok: false, code: 'NO_CREDENTIAL', msg: '没有匹配的终端商户凭证' };
  if (!verifySignedObject(creds, b)) return { ok: false, code: 'PINGPONG_SIGNATURE_INVALID', msg: '异步通知验签失败' };
  let biz = b.bizContent;
  if (typeof biz === 'string') { try { biz = JSON.parse(biz); } catch (e) { biz = null; } }
  if (!biz || typeof biz !== 'object' || Array.isArray(biz)) return { ok: false, code: 'PINGPONG_API_ERROR', msg: '异步通知 bizContent 无法解析' };
  const mid = trim(biz.merchantTransactionId);
  if (!mid) return { ok: false, code: 'INVALID', msg: '异步通知缺少 merchantTransactionId' };
  const rawStatus = trim(biz.status).toUpperCase();
  if (!ORDER_NOTIFY_STATUSES.has(rawStatus)) return { ok: false, code: 'PINGPONG_API_ERROR', msg: '异步通知缺少有效交易状态' };
  const db = loadDb();
  const ord = db.orders[orderKey(creds.owner, mid)];
  if (!ord) return { ok: false, code: 'NOT_FOUND', msg: '找不到对应的终端交易' };
  if (trim(biz.transactionId) && ord.transactionId && trim(biz.transactionId) !== ord.transactionId) return { ok: false, code: 'INVALID', msg: '通知交易流水号与本地记录不一致' };
  if (trim(biz.amount) && trim(biz.amount) !== ord.amount) return { ok: false, code: 'INVALID', msg: '通知金额与本地订单不一致，已拒绝更新' };
  if (trim(biz.currency) && trim(biz.currency).toUpperCase() !== ord.currency) return { ok: false, code: 'INVALID', msg: '通知币种与本地订单不一致，已拒绝更新' };
  ord.upstreamStatus = rawStatus;
  applyOrderStatus(ord, rawStatus);
  if (trim(biz.transactionId)) ord.transactionId = trim(biz.transactionId);
  if (trim(biz.transactionTime)) ord.transactionTime = trim(biz.transactionTime);
  if (trim(biz.transactionEndTime)) ord.transactionEndingTime = trim(biz.transactionEndTime);
  if (trim(biz.remark) && !ord.remark) ord.remark = short(biz.remark, 255);
  const ci = cleanNotifyCardInfo(biz.cardInfo);
  if (ci) ord.notifyCardInfo = ci;
  if (biz.paymentMethod && typeof biz.paymentMethod === 'object') ord.notifyPaymentMethod = short(biz.paymentMethod.type, 64);
  if (biz.issuerInfo && typeof biz.issuerInfo === 'object') {
    ord.notifyIssuerCode = short(biz.issuerInfo.issuerResultCode, 32);
    ord.notifyIssuerMsg = short(biz.issuerInfo.issuerResultMsg, 200);
  }
  ord.lastNotify = { code: trim(b.code), description: short(b.description, 200), returnStatus: rawStatus, notifyType: short(biz.notifyType, 32), at: nowIso(nowMs(o)) };
  ord.updatedAt = nowIso(nowMs(o));
  ord.lastNotifyAt = ord.updatedAt;
  db.orders[orderKey(creds.owner, ord.merchantTransactionId)] = ord;
  saveDb(db);
  return { ok: true, order: publicOrder(ord, db) };
}

function list(owner) {
  const own = String(owner || '').toLowerCase();
  const db = loadDb();
  const orders = Object.values(db.orders).filter(o => o.owner === own).sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt))).map(o => publicOrder(o, db));
  return { ok: true, orders, credentials: vault.getMasked(owner) };
}

// 平台级只读汇总：仅输出数量与状态分布，不携带商家身份、订单号或任何凭证明细。
function platformStats() {
  const db = loadDb();
  const orders = Object.values(db.orders || {});
  const refunds = Object.values(db.refunds || {});
  const byStatus = {};
  for (const o of orders) {
    const s = String((o && o.status) || 'UNKNOWN');
    byStatus[s] = (byStatus[s] || 0) + 1;
  }
  const refundByStatus = {};
  for (const r of refunds) {
    const s = String((r && r.status) || 'UNKNOWN');
    refundByStatus[s] = (refundByStatus[s] || 0) + 1;
  }
  return {
    configuredMerchants: vault.countConfigured(),
    orders: orders.length,
    byStatus,
    refunds: refunds.length,
    refundByStatus
  };
}

module.exports = {
  FILE, DEFAULT_NOTIFY_URL, ENDPOINTS, PATHS, METHODS, OK_CODES,
  ORDER_QUERY_STATUSES, ORDER_NOTIFY_STATUSES, REFUND_CREATE_STATUSES, REFUND_QUERY_STATUSES,
  signContent, verifySignedObject, signRequest, callApi,
  pay, query, refund, refundQuery, cancel, handleNotify, list, platformStats,
  loadDb, saveDb, publicOrder, publicRefund
};
