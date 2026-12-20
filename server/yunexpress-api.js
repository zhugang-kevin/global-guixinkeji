// ============================================================
// yunexpress-api.js — 云途物流开放平台（OpenAPI）官方适配器
// ------------------------------------------------------------
// 官方公开文档：https://open.yunexpress.cn/
// 环境：沙盒 https://openapi-sbx.yunexpress.cn / 生产 https://openapi.yunexpress.cn
// 认证：POST /openapi/oauth2/token（grantType/appId/appSecret/sourceKey）
// 请求头：token / date（13 位毫秒）/ sign / Content-Type / Accept-Language
// 签名：HMAC-SHA256(appSecret, 正序拼接 body,date,method,uri)，Base64
// 边界：只使用平台级加密通道凭证（全部入驻商家共享）；不内置官方密钥；不伪造订单/轨迹/报价；
//       不返回 token/sign/appSecret；业务写操作只调用官方真实接口。
// ============================================================
'use strict';
const crypto = require('crypto');
const vault = require('./carrier-integrations');
const logistics = require('./logistics-core');
const SCHEMAS = require('./yunexpress-schemas.json');

const BASES = {
  sandbox: 'https://openapi-sbx.yunexpress.cn',
  production: 'https://openapi.yunexpress.cn'
};
const PATHS = {
  token: '/openapi/oauth2/token',
  products: '/v1/basic-data/products/getlist',
  priceTrial: '/v1/price-trial/get',
  orderCreate: '/v1/order/package/create',
  orderInfo: '/v1/order/info/get',
  label: '/v1/order/label/get',
  cancel: '/v1/order/cancel',
  trackInfo: '/v1/track-service/info/get',
  trackAll: '/v1/track-service/getAllForOPenApi',
  subscribeOrder: '/v1/track-service/subscribe-by-order',
  unsubscribeOrder: '/v1/track-service/unsubscribe-by-order',
  getSubscribeOrder: '/v1/track-service/subscribe-by-order/get',
  subscribeShipping: '/v1/track-service/subscribe-by-shipping',
  unsubscribeShipping: '/v1/track-service/unsubscribe-by-shipping',
  getSubscribeShipping: '/v1/track-service/subscribe-by-shipping/get'
};
const SUBSCRIBE_TYPES = ['A', 'F', 'L', 'N', 'EL', 'ANC'];
const QUERY_TYPES = ['C', 'Y', 'T'];
const TOKEN_INVALID_CODES = ['0200401001', '0200401002'];
const AUTH_ERROR_CODES = ['0200401001', '0200401002', '0200401101', '0200401102', '0200412000', '0200412001', '0200412002'];

const tokenCache = new Map();
function trim(v) { return v === undefined || v === null ? '' : String(v).trim(); }
function short(v, n) { return trim(v).slice(0, n || 200); }
function nowMs(opts) { return (opts && opts.now && opts.now()) || Date.now(); }
function hasControl(v) { return /[\u0000-\u001f\u007f]/.test(String(v === undefined || v === null ? '' : v)); }
function isPlainObject(v) { return !!v && typeof v === 'object' && !Array.isArray(v); }
function getBase(creds, env) {
  const override = trim(env && env.YUNEXPRESS_API_BASE).replace(/\/+$/, '');
  return override || BASES[creds.environment] || BASES.sandbox;
}
function canUse(creds) { return !!(creds && creds.environment && creds.appId && creds.appSecret && creds.sourceKey); }
function cacheKey(creds, base) {
  const secretHash = crypto.createHash('sha256').update(String(creds.appSecret || ''), 'utf8').digest('hex').slice(0, 16);
  return [base, creds.appId, creds.sourceKey, secretHash].join('|');
}
function clearTokenCache() { tokenCache.clear(); }

function signContent(date, method, uri, bodyStr) {
  const fields = { date: String(date), method: String(method).toUpperCase(), uri: String(uri) };
  if (bodyStr !== undefined && bodyStr !== null && String(bodyStr) !== '') fields.body = String(bodyStr);
  return Object.keys(fields).sort().map(k => k + '=' + fields[k]).join('&');
}
function signRequest(secret, date, method, uri, bodyStr) {
  return crypto.createHmac('sha256', String(secret || '')).update(signContent(date, method, uri, bodyStr), 'utf8').digest('base64');
}
function buildQueryString(params) {
  if (!isPlainObject(params)) return '';
  const keys = Object.keys(params).sort();
  const parts = [];
  for (const k of keys) {
    const v = params[k];
    if (v === undefined || v === null || v === '') continue;
    parts.push(encodeURIComponent(k) + '=' + encodeURIComponent(String(v)));
  }
  return parts.join('&');
}

function mapError(status, data) {
  const code = trim(data && data.code);
  const detail = trim(data && (data.msg || data.message || data.description || data.error_description || data.error));
  const httpStatus = Number(status) || 0;
  if (httpStatus === 429 || code === '0200429001') {
    return { ok: false, code: 'YUNEXPRESS_RATE_LIMITED', msg: '云途开放平台请求过于频繁，请稍后重试', httpStatus, upstreamCode: code || null, upstreamMessage: detail };
  }
  if (httpStatus >= 500 || code.indexOf('02005') === 0) {
    return { ok: false, code: 'YUNEXPRESS_UNAVAILABLE', msg: '云途开放平台暂时不可用，未取得业务结果', httpStatus, upstreamCode: code || null, upstreamMessage: detail };
  }
  if (httpStatus === 401 || httpStatus === 412 || AUTH_ERROR_CODES.includes(code)) {
    return {
      ok: false, code: 'YUNEXPRESS_AUTH_FAILED',
      msg: '云途凭证或签名验证未通过' + (code ? '（' + code + '）' : '') + (detail ? '：' + short(detail, 160) : ''),
      httpStatus, upstreamCode: code || null, upstreamMessage: detail
    };
  }
  if (code === '0200403001') {
    return { ok: false, code: 'YUNEXPRESS_API_ERROR', msg: '云途拒绝访问：当前服务器 IP 不在应用白名单内，请到云途控制台配置 IP 白名单', httpStatus, upstreamCode: code, upstreamMessage: detail };
  }
  if (code === '0200403101') {
    return { ok: false, code: 'YUNEXPRESS_API_ERROR', msg: '云途拒绝访问：当前应用没有该接口权限，请在云途工单中申请对应权限', httpStatus, upstreamCode: code, upstreamMessage: detail };
  }
  const safeDetail = detail ? short(detail, 200) : '未返回具体原因';
  return { ok: false, code: 'YUNEXPRESS_API_ERROR', msg: '云途业务处理失败' + (code ? '（' + code + '）' : '') + '：' + safeDetail, httpStatus, upstreamCode: code || null, upstreamMessage: detail };
}

async function getAccessToken(creds, opts) {
  const o = opts || {};
  if (!canUse(creds)) return { ok: false, code: 'NO_CREDENTIAL', msg: '还没有配置云途开放平台凭证，请先在「发货与物流」保存 environment / appId / appSecret / sourceKey' };
  const env = o.env || process.env;
  const base = getBase(creds, env);
  const key = cacheKey(creds, base);
  const now = nowMs(o);
  if (!o.force) {
    const cached = tokenCache.get(key);
    if (cached && cached.expiresAt > now) return { ok: true, accessToken: cached.token, expiresIn: Math.max(1, Math.floor((cached.expiresAt - now) / 1000)), cached: true, environment: creds.environment };
  }
  const fetchImpl = o.fetchImpl || global.fetch;
  if (typeof fetchImpl !== 'function') return { ok: false, code: 'YUNEXPRESS_UNAVAILABLE', msg: '运行环境不支持外部网络请求' };
  const body = JSON.stringify({ grantType: 'client_credentials', appId: creds.appId, appSecret: creds.appSecret, sourceKey: creds.sourceKey });
  let res, text = '';
  try {
    res = await fetchImpl(base + PATHS.token, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body,
      redirect: 'error',
      signal: AbortSignal.timeout(Number(o.timeoutMs) || 15000)
    });
    text = await res.text();
  } catch (e) {
    const timedOut = e && (e.name === 'TimeoutError' || e.name === 'AbortError');
    return { ok: false, code: 'YUNEXPRESS_UNAVAILABLE', msg: timedOut ? '云途授权服务请求超时，未取得访问令牌' : '连不上云途授权服务，未取得访问令牌' };
  }
  let data = null;
  try { data = JSON.parse(text); } catch (e) { data = null; }
  if (!res || !res.ok) {
    const mapped = mapError(res ? res.status : 0, data);
    if (!data) { mapped.code = res && Number(res.status) >= 500 ? 'YUNEXPRESS_UNAVAILABLE' : (res && Number(res.status) === 429 ? 'YUNEXPRESS_RATE_LIMITED' : 'YUNEXPRESS_AUTH_FAILED'); mapped.msg = '云途授权服务返回 HTTP ' + (res ? res.status : 0); }
    return mapped;
  }
  if (!data || typeof data !== 'object') return { ok: false, code: 'YUNEXPRESS_UNAVAILABLE', msg: '云途授权服务返回内容无法解析' };
  const accessToken = trim(data.accessToken);
  if (!accessToken) {
    const mapped = mapError(200, data);
    if (mapped.code === 'YUNEXPRESS_API_ERROR') { mapped.code = 'YUNEXPRESS_AUTH_FAILED'; mapped.msg = '云途授权响应缺少 accessToken' + (mapped.upstreamMessage ? '：' + short(mapped.upstreamMessage, 160) : ''); }
    return mapped;
  }
  const expiresInRaw = Number(data.expiresIn);
  const expiresIn = Number.isFinite(expiresInRaw) && expiresInRaw > 0 ? Math.floor(expiresInRaw) : 7200;
  const ttl = Math.max(30, expiresIn - 60) * 1000;
  tokenCache.set(key, { token: accessToken, expiresAt: now + ttl, expiresIn });
  return { ok: true, accessToken, expiresIn, cached: false, environment: creds.environment };
}

async function signedRequest(creds, schemaName, method, payload, opts) {
  const o = opts || {};
  const env = o.env || process.env;
  const base = getBase(creds, env);
  const path = SCHEMAS.interfaces[schemaName].path;
  const isGet = method === 'GET';
  const bodyStr = isGet ? '' : JSON.stringify(payload || {});
  const queryStr = isGet ? buildQueryString(payload || {}) : '';
  const uri = path + (isGet && queryStr ? '?' + queryStr : '');
  const date = String(nowMs(o));
  if (!/^\d{13}$/.test(date)) return { ok: false, code: 'INVALID', msg: '请求时间戳必须为 13 位毫秒' };
  const sign = signRequest(creds.appSecret, date, method, uri, bodyStr);
  const fetchImpl = o.fetchImpl || global.fetch;
  if (typeof fetchImpl !== 'function') return { ok: false, code: 'YUNEXPRESS_UNAVAILABLE', msg: '运行环境不支持外部网络请求' };
  const retryToken = async () => {
    if (o._retriedToken) return null;
    const tk = await getAccessToken(creds, Object.assign({}, o, { force: true }));
    if (!tk.ok) return tk;
    return signedRequest(creds, schemaName, method, payload, Object.assign({}, o, { _retriedToken: true }));
  };
  const tk = await getAccessToken(creds, o);
  if (!tk.ok) return tk;
  let res, text = '';
  try {
    const headers = {
      'Content-Type': 'application/json;charset=utf-8',
      'Accept-Language': 'zh-CN',
      token: tk.accessToken,
      date,
      sign
    };
    const init = { method, headers, redirect: 'error', signal: AbortSignal.timeout(Number(o.timeoutMs) || 20000) };
    if (!isGet) init.body = bodyStr;
    res = await fetchImpl(base + uri, init);
    text = await res.text();
  } catch (e) {
    const timedOut = e && (e.name === 'TimeoutError' || e.name === 'AbortError');
    return { ok: false, code: 'YUNEXPRESS_UNAVAILABLE', msg: timedOut ? '云途服务请求超时，未取得业务结果' : '连不上云途服务，未取得业务结果' };
  }
  let data = null;
  try { data = JSON.parse(text); } catch (e) { data = null; }
  const status = res ? res.status : 0;
  const code = trim(data && data.code);
  if (TOKEN_INVALID_CODES.includes(code) && !o._retriedToken) {
    // 仅当访问令牌失效（不是请求签名错误）时刷新令牌并重试一次。
    tokenCache.delete(cacheKey(creds, base));
    const again = await retryToken();
    if (again) return again;
  }
  if (TOKEN_INVALID_CODES.includes(code)) return mapError(status, data);
  if (!res || !res.ok) return mapError(status, data);
  if (!data || typeof data !== 'object') return { ok: false, code: 'YUNEXPRESS_UNAVAILABLE', msg: '云途服务返回内容无法解析' };
  if (!(data.success === true || data.success === 'true')) return mapError(status, data);
  return { ok: true, data, result: data.result !== undefined ? data.result : (data.detail !== undefined ? data.detail : null), message: trim(data.msg) || trim(data.message), t: data.t, upstreamCode: trim(data.code) || '' };
}

// ---------------- 官方 schema 校验 ----------------
const QUERY_ENUMS = {
  priceTrial: {
    weight_unit: ['KG', 'G', 'LBS', 'LB'],
    package_type: ['C', 'E', 'F'],
    product_group_code: ['DH', 'EM', 'FB', 'MA', 'PY', 'UP', 'SP', 'A', 'RT', 'EP'],
    size_unit: ['CM', 'INCH']
  }
};
const QUERY_RANGES = {
  priceTrial: { weight: [0.001, 1000], pieces: [0, 1000], length: [0, 10000], width: [0, 10000], height: [0, 10000] }
};
const QUERY_LENGTHS = {
  products: { country_code: [0, 2] },
  priceTrial: { country_code: [2, 2], postal_code: [0, 20], origin: [1, 20] },
  orderInfo: { order_number: [1, 50] },
  label: { order_number: [1, 50] },
  trackInfo: { order_number: [1, 50] },
  trackAll: { order_number: [1, 50] },
  getSubscribeOrder: { waybill_numbers: [1, 20000] },
  getSubscribeShipping: { product_code: [1, 50] }
};
const QUERY_UPPER = { priceTrial: ['weight_unit', 'package_type', 'product_group_code', 'size_unit', 'country_code', 'origin'] };
function validateQuery(schemaName, input) {
  const def = SCHEMAS.interfaces[schemaName];
  const errs = [];
  const clean = {};
  const src = isPlainObject(input) ? input : {};
  for (const q of def.query || []) {
    const key = trim(q.name);
    const req = String(q.required) === '1';
    let v = src[key];
    if (v === undefined || v === null || v === '') {
      if (req) errs.push(key + ' 必填');
      continue;
    }
    if (hasControl(v)) { errs.push(key + ' 不能包含控制字符'); continue; }
    if (q.type === 'number') {
      const n = Number(v);
      if (!Number.isFinite(n)) { errs.push(key + ' 必须是数字'); continue; }
      const r = (QUERY_RANGES[schemaName] || {})[key];
      if (r && (n < r[0] || n > r[1])) { errs.push(key + ' 必须在 ' + r[0] + ' 到 ' + r[1] + ' 之间'); continue; }
      if (key === 'pieces' && !Number.isInteger(n)) { errs.push(key + ' 必须是整数'); continue; }
      v = n;
    } else {
      v = trim(v);
      if (key === 'waybill_numbers' && schemaName === 'getSubscribeOrder' && Array.isArray(input.waybill_numbers)) {
        v = input.waybill_numbers.map(x => trim(x)).filter(Boolean).join(',');
      }
      if ((QUERY_UPPER[schemaName] || []).includes(key)) v = v.toUpperCase();
      if (key === 'waybill_numbers') {
        const ids = String(v).split(',').map(x => trim(x)).filter(Boolean);
        if (!ids.length) { errs.push('waybill_numbers 至少提供 1 个运单号'); continue; }
        if (ids.length > 50) { errs.push('waybill_numbers 单次最多 50 个运单号'); continue; }
        if (ids.some(x => x.length > 50)) { errs.push('waybill_numbers 单个运单号最多 50 位'); continue; }
        v = ids.join(',');
      }
      const len = (QUERY_LENGTHS[schemaName] || {})[key];
      if (len && (v.length < len[0] || v.length > len[1])) { errs.push(key + ' 长度须在 ' + len[0] + ' 到 ' + len[1] + ' 之间'); continue; }
      const en = (QUERY_ENUMS[schemaName] || {})[key];
      if (en) {
        v = v.toUpperCase();
        if (key === 'weight_unit' && v === 'LB') v = 'LBS';
        if (!en.includes(v) && !(key === 'weight_unit' && v === 'LBS')) { errs.push(key + ' 只支持 ' + en.join('/')); continue; }
      }
    }
    clean[key] = v;
  }
  return errs.length ? { ok: false, errors: errs, clean } : { ok: true, errors: [], clean };
}

function enumFor(path, spec) {
  if (path.endsWith('.sensitive_type') || path === 'sensitive_type') return ['W', 'D', 'F', 'L'];
  if (Array.isArray(spec.enum)) return spec.enum.map(String);
  return null;
}
function validateBodyValue(schema, value, path, errs) {
  if (schema.type === 'object') {
    if (!isPlainObject(value)) { errs.push(path + ' 必须是对象'); return null; }
    const out = {};
    for (const req of schema.required || []) {
      if (value[req] === undefined || value[req] === null || value[req] === '') errs.push((path ? path + '.' : '') + req + ' 必填');
    }
    const props = schema.properties || {};
    for (const k of Object.keys(value)) {
      if (!Object.prototype.hasOwnProperty.call(props, k)) continue;
      const v = value[k];
      if (v === undefined || v === null) continue;
      const p = props[k];
      const pth = path ? path + '.' + k : k;
      const cleaned = validateBodyValue(p, v, pth, errs);
      if (cleaned !== undefined) out[k] = cleaned;
    }
    return out;
  }
  if (schema.type === 'array') {
    if (!Array.isArray(value)) { errs.push(path + ' 必须是数组'); return undefined; }
    if (schema.minItems !== undefined && value.length < schema.minItems) errs.push(path + ' 至少 ' + schema.minItems + ' 项');
    if (schema.maxItems !== undefined && value.length > schema.maxItems) errs.push(path + ' 最多 ' + schema.maxItems + ' 项');
    const out = [];
    if (schema.items) {
      for (let i = 0; i < value.length; i++) {
        const cleaned = validateBodyValue(schema.items, value[i], path + '[' + i + ']', errs);
        if (cleaned !== undefined) out.push(cleaned);
      }
    } else out.push.apply(out, value);
    return out;
  }
  if (schema.type === 'string') {
    if (typeof value !== 'string') { errs.push(path + ' 必须是文本'); return undefined; }
    if (hasControl(value)) { errs.push(path + ' 不能包含控制字符'); return undefined; }
    let v = value;
    if (path.endsWith('.sensitive_type') || path === 'sensitive_type' || path.endsWith('weight_unit') || path.endsWith('size_unit') || path.endsWith('label_type')) v = v.toUpperCase();
    if (path.endsWith('country_code')) v = v.toUpperCase();
    if (path.endsWith('.currency') || path === 'currency') v = v.toUpperCase();
    if (schema.minLength !== undefined && v.length < schema.minLength) errs.push(path + ' 至少 ' + schema.minLength + ' 位');
    if (schema.maxLength !== undefined && v.length > schema.maxLength) errs.push(path + ' 最多 ' + schema.maxLength + ' 位');
    const en = enumFor(path, schema);
    if (en && !en.includes(v)) errs.push(path + ' 只支持 ' + en.join('/'));
    if (/(^|\.)label_type$/.test(path) && !['PDF', 'ZPL', 'PNG'].includes(v)) errs.push(path + ' 只支持 PDF/ZPL/PNG');
    if (/(^|\.)weight_unit$/.test(path) && !['KG', 'G', 'LBS'].includes(v)) errs.push(path + ' 只支持 KG/G/LBS');
    if (/(^|\.)size_unit$/.test(path) && !['CM', 'INCH'].includes(v)) errs.push(path + ' 只支持 CM/INCH');
    if (/(^|\.)fabric_creation_method$/.test(path) && !['K', 'W'].includes(v)) errs.push(path + ' 只支持 K（针织）/W（梭织）');
    if (path.endsWith('.email') && v && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) errs.push(path + ' 邮箱格式不正确');
    if (schema.format === 'email' && v && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) errs.push(path + ' 邮箱格式不正确');
    return v;
  }
  if (schema.type === 'number' || schema.type === 'integer') {
    if (typeof value !== 'number' || !Number.isFinite(value)) { errs.push(path + ' 必须是数字'); return undefined; }
    if (schema.type === 'integer' && !Number.isInteger(value)) { errs.push(path + ' 必须是整数'); return undefined; }
    // 官方 schema 的 declaration_info.unit_price/unit_weight 最小值写成 1，但同一文档 constraint 与说明写 0.01 / 0.001，按说明的精度范围执行。
    if (path.endsWith('.unit_price')) {
      if (value < 0.01) errs.push(path + ' 不能小于 0.01');
      if (value > 1000000) errs.push(path + ' 不能大于 1000000');
      return value;
    }
    if (path.endsWith('.unit_weight')) {
      if (value < 0.001) errs.push(path + ' 不能小于 0.001');
      if (value > 1000000) errs.push(path + ' 不能大于 1000000');
      return value;
    }
    if (schema.minimum !== undefined && value < schema.minimum) errs.push(path + ' 不能小于 ' + schema.minimum);
    if (schema.maximum !== undefined && value > schema.maximum) errs.push(path + ' 不能大于 ' + schema.maximum);
    if (schema.exclusiveMinimum !== undefined && value <= schema.exclusiveMinimum) errs.push(path + ' 必须大于 ' + schema.exclusiveMinimum);
    return value;
  }
  if (schema.type === 'boolean') {
    if (typeof value !== 'boolean') { errs.push(path + ' 必须是是/否'); return undefined; }
    return value;
  }
  return value;
}
function validateBody(schemaName, input) {
  const def = SCHEMAS.interfaces[schemaName];
  const errs = [];
  const clean = validateBodyValue(def.body, input, '', errs);
  if (schemaName === 'orderCreate' && clean && !errs.some(e => /packages/.test(e))) {
    if (!Array.isArray(clean.packages) || clean.packages.length < 1) errs.push('packages 至少需要 1 个包裹');
    if (Array.isArray(clean.packages) && clean.packages.length > 1) {
      const decls = Array.isArray(clean.declaration_info) ? clean.declaration_info : [];
      for (let i = 0; i < decls.length; i++) {
        if (!trim(decls[i].sku_code)) errs.push('declaration_info[' + i + '].sku_code：多个包裹时 sku_code 必填');
      }
    }
  }
  if (schemaName === 'subscribeOrder' || schemaName === 'unsubscribeOrder') {
    if (clean && Array.isArray(clean.waybill_numbers)) {
      if (!clean.waybill_numbers.length) errs.push('waybill_numbers 至少提供 1 个运单号');
      if (clean.waybill_numbers.length > 50) errs.push('waybill_numbers 单次最多 50 个运单号');
      clean.waybill_numbers.forEach((x, i) => { if (typeof x === 'string' && (x.length < 1 || x.length > 50)) errs.push('waybill_numbers[' + i + '] 长度须为 1-50'); });
    }
    if (schemaName === 'subscribeOrder' && clean) {
      if (clean.subscribe_type && !SUBSCRIBE_TYPES.includes(clean.subscribe_type)) errs.push('subscribe_type 只支持 ' + SUBSCRIBE_TYPES.join('/'));
      if (clean.query_type !== undefined) {
        if (!Array.isArray(clean.query_type) || clean.query_type.some(x => !QUERY_TYPES.includes(String(x).toUpperCase()))) errs.push('query_type 只支持 ' + QUERY_TYPES.join('/'));
        else clean.query_type = clean.query_type.map(x => String(x).toUpperCase());
      }
    }
  }
  if (schemaName === 'subscribeShipping' || schemaName === 'unsubscribeShipping') {
    if (clean && Array.isArray(clean.subscribe_products)) {
      if (!clean.subscribe_products.length) errs.push('subscribe_products 至少提供 1 个物流产品');
      if (clean.subscribe_products.length > 50) errs.push('subscribe_products 单次最多 50 个物流产品');
      clean.subscribe_products.forEach((p, i) => {
        if (!p || !trim(p.product_code)) errs.push('subscribe_products[' + i + '].product_code 必填');
        if (p && Array.isArray(p.country_codes)) {
          p.country_codes = p.country_codes.map(x => trim(x).toUpperCase());
          if (p.country_codes.some(x => !/^[A-Z]{2}$/.test(x))) errs.push('subscribe_products[' + i + '].country_codes 只支持二字国家码');
        }
      });
      if (schemaName === 'subscribeShipping' && clean.subscribe_type && !SUBSCRIBE_TYPES.includes(clean.subscribe_type)) errs.push('subscribe_type 只支持 ' + SUBSCRIBE_TYPES.join('/'));
      if (schemaName === 'subscribeShipping' && clean.query_type !== undefined) {
        if (!Array.isArray(clean.query_type) || clean.query_type.some(x => !QUERY_TYPES.includes(String(x).toUpperCase()))) errs.push('query_type 只支持 ' + QUERY_TYPES.join('/'));
        else clean.query_type = clean.query_type.map(x => String(x).toUpperCase());
      }
    }
  }
  return errs.length ? { ok: false, code: 'INVALID', msg: '云途资料不符合官方要求：' + errs.slice(0, 6).join('；'), errors: errs, clean } : { ok: true, errors: [], clean };
}

// ---------------- 对外业务接口 ----------------
function requireCreds() {
  const creds = vault.resolve('yunexpress');
  if (!creds) return { error: { ok: false, code: 'NO_CREDENTIAL', msg: '平台尚未开通云途物流通道，请平台负责人在「平台管理 → 平台物流通道」配置云途凭证' } };
  return { creds };
}

async function verifyAccount(opts) {
  const c = requireCreds();
  if (c.error) return c.error;
  const tk = await getAccessToken(c.creds, Object.assign({}, opts || {}, { force: true }));
  if (!tk.ok) { vault.clearVerification('yunexpress'); return tk; }
  const base = getBase(c.creds, (opts && opts.env) || process.env);
  vault.markVerified('yunexpress', { environment: c.creds.environment, actor: (opts && opts.actor) || 'platform' });
  return {
    ok: true, verified: true, environment: c.creds.environment, baseHost: base.replace(/^https?:\/\//, ''),
    expiresIn: tk.expiresIn,
    note: '已通过云途官方令牌服务验证平台级云途通道凭证；访问令牌只保存在服务端内存，不回显、不落盘。业务调用仍受云途接口权限与 IP 白名单限制。'
  };
}

async function listProducts(owner, input, opts) {
  const c = requireCreds(); if (c.error) return c.error;
  const v = validateQuery('products', input || {});
  if (!v.ok) return { ok: false, code: 'INVALID', msg: '查询物流产品资料不合法：' + v.errors.join('；') };
  const r = await signedRequest(c.creds, 'products', 'GET', v.clean, opts);
  if (!r.ok) return r;
  const list = Array.isArray(r.data.detail) ? r.data.detail : (Array.isArray(r.result) ? r.result : []);
  return { ok: true, environment: c.creds.environment, products: list, count: list.length, message: r.message, t: r.t };
}

async function trialFreight(owner, input, opts) {
  const c = requireCreds(); if (c.error) return c.error;
  const v = validateQuery('priceTrial', input || {});
  if (!v.ok) return { ok: false, code: 'INVALID', msg: '运费试算资料不合法：' + v.errors.join('；') };
  const r = await signedRequest(c.creds, 'priceTrial', 'GET', v.clean, opts);
  if (!r.ok) return r;
  const quotes = Array.isArray(r.data.result) ? r.data.result : (Array.isArray(r.result) ? r.result : []);
  return { ok: true, environment: c.creds.environment, quotes, count: quotes.length, message: r.message, t: r.t };
}

async function createOrder(owner, input, opts) {
  const c = requireCreds(); if (c.error) return c.error;
  let payload = isPlainObject(input) ? Object.assign({}, input) : input;
  if (isPlainObject(payload) && (payload.sender === undefined || payload.sender === null) && c.creds.defaultSender) payload = Object.assign({}, payload, { sender: c.creds.defaultSender });
  const v = validateBody('orderCreate', payload);
  if (!v.ok) return v;
  const r = await signedRequest(c.creds, 'orderCreate', 'POST', v.clean, opts);
  if (!r.ok) return r;
  const res = isPlainObject(r.result) ? r.result : {};
  const waybillNumber = trim(res.waybill_number);
  const trackingNumber = trim(res.tracking_number);
  const customerOrderNumber = trim(res.customer_order_number) || trim(v.clean.customer_order_number) || '';
  const receiver = isPlainObject(v.clean.receiver) ? v.clean.receiver : {};
  const pkg = Array.isArray(v.clean.packages) && v.clean.packages[0] ? v.clean.packages[0] : {};
  const now = new Date(nowMs(opts)).toISOString();
  const shipment = logistics.addExternalShipment({
    service: trim(v.clean.product_code), productCode: trim(v.clean.product_code),
    orderNo: customerOrderNumber, toName: [receiver.first_name, receiver.last_name].filter(Boolean).join(' '),
    toCountry: trim(receiver.country_code), destCountry: trim(receiver.country_code), weightKg: Number(pkg.weight) || 0,
    waybillNumber, trackingNo: waybillNumber, trackingNumber, customerOrderNumber,
    costCny: null,
    event: { ts: now, status: 'created', location: '云途开放平台', note: '已通过云途官方服务创建运单预报' + (waybillNumber ? '，运单号 ' + waybillNumber : ''), source: 'yunexpress-api', carrierApiSynced: true },
    yunexpress: {
      environment: c.creds.environment, product_code: trim(v.clean.product_code), waybill_number: waybillNumber,
      tracking_number: trackingNumber, customer_order_number: customerOrderNumber,
      track_type: trim(res.track_type), bar_codes: trim(res.bar_codes), remote_area: trim(res.remote_area),
      label_type: trim(v.clean.label_type), created_at: now
    }
  }, owner);
  return {
    ok: true, environment: c.creds.environment, order: res,
    waybillNumber, trackingNumber, customerOrderNumber, trackType: trim(res.track_type),
    barCodes: trim(res.bar_codes), remoteArea: trim(res.remote_area),
    shipment, message: r.message, t: r.t,
    note: '运单已通过云途官方服务创建；本地运单只记录官方回执，不估算运费，实际费用以云途账单为准。'
  };
}

async function getOrderInfo(owner, input, opts) {
  const c = requireCreds(); if (c.error) return c.error;
  const v = validateQuery('orderInfo', input || {});
  if (!v.ok) return { ok: false, code: 'INVALID', msg: '查询运单详情资料不合法：' + v.errors.join('；') };
  const r = await signedRequest(c.creds, 'orderInfo', 'GET', v.clean, opts);
  if (!r.ok) return r;
  const res = isPlainObject(r.result) ? r.result : {};
  const shipment = logistics.syncOrderInfo(owner, {
    orderNumbers: [trim(v.clean.order_number), trim(res.waybill_number), trim(res.tracking_number), trim(res.customer_order_number)].filter(Boolean),
    waybillNumber: trim(res.waybill_number), trackingNumber: trim(res.tracking_number), customerOrderNumber: trim(res.customer_order_number),
    carrierStatus: trim(res.status), chargeWeight: res.chargeWeight, productCode: trim(res.product_code)
  });
  return { ok: true, environment: c.creds.environment, order: res, shipment: shipment || null, message: r.message, t: r.t };
}

async function getLabel(owner, input, opts) {
  const c = requireCreds(); if (c.error) return c.error;
  const v = validateQuery('label', input || {});
  if (!v.ok) return { ok: false, code: 'INVALID', msg: '获取面单资料不合法：' + v.errors.join('；') };
  const r = await signedRequest(c.creds, 'label', 'GET', v.clean, opts);
  if (!r.ok) return r;
  const res = isPlainObject(r.result) ? r.result : {};
  return {
    ok: true, environment: c.creds.environment, orderNumber: trim(res.order_number) || v.clean.order_number,
    url: trim(res.url), labelType: trim(res.label_type), labelString: trim(res.label_string),
    message: r.message, t: r.t
  };
}

async function cancelOrder(owner, input, opts) {
  const c = requireCreds(); if (c.error) return c.error;
  const v = validateBody('cancel', input || {});
  if (!v.ok) return v;
  const r = await signedRequest(c.creds, 'cancel', 'POST', v.clean, opts);
  if (!r.ok) return r;
  const shipment = logistics.markExternalCancelled(owner, v.clean.waybill_number, '已通过云途官方服务撤销运单', new Date(nowMs(opts)).toISOString());
  return { ok: true, environment: c.creds.environment, waybillNumber: v.clean.waybill_number, result: r.result === undefined ? null : r.result, shipment: shipment || null, message: r.message, t: r.t };
}

const PACKAGE_STATUS_MAP = { N: 'created', F: 'created', T: 'in_transit', D: 'delivered', E: 'exception', R: 'exception', C: 'cancelled' };
async function queryTracking(owner, input, opts) {
  const c = requireCreds(); if (c.error) return c.error;
  const o = opts || {};
  const schemaName = o.full ? 'trackAll' : 'trackInfo';
  const v = validateQuery(schemaName, input || {});
  if (!v.ok) return { ok: false, code: 'INVALID', msg: '查询轨迹资料不合法：' + v.errors.join('；') };
  const r = await signedRequest(c.creds, schemaName, 'GET', v.clean, o);
  if (!r.ok) return r;
  const res = isPlainObject(r.result) ? r.result : {};
  const info = isPlainObject(res.track_Info) ? res.track_Info : {};
  const rawPkg = trim(res.package_status).toUpperCase();
  const evRaw = Array.isArray(info.track_events) ? info.track_events : (isPlainObject(info.track_events) ? [info.track_events] : []);
  const events = evRaw.filter(isPlainObject).map(e => ({
    ts: trim(e.process_time || e.process_utc_time), location: trim(e.process_location || [e.process_city, e.process_province, e.process_country].filter(Boolean).join(', ')),
    note: trim(e.process_content), nodeCode: trim(e.track_node_code), nodeDescription: trim(e.track_node_description),
    source: 'yunexpress-api', carrierApiSynced: true
  }));
  const orderNumber = v.clean.order_number;
  const shipment = logistics.syncExternalTracking(owner, {
    matchKeys: [orderNumber, trim(res.order_number), trim(info.waybill_number), trim(info.tracking_number), trim(info.customer_order_number)].filter(Boolean),
    waybillNumber: trim(info.waybill_number), trackingNumber: trim(info.tracking_number), customerOrderNumber: trim(info.customer_order_number),
    carrierPackageStatus: rawPkg, localStatus: PACKAGE_STATUS_MAP[rawPkg] || null,
    events, lastMileName: trim(info.last_mile_name), lastMileSite: trim(info.last_mile_site), productName: trim(info.product_name),
    actualWeight: info.actual_weight, checkedAt: new Date(nowMs(o)).toISOString()
  });
  return {
    ok: true, environment: c.creds.environment, orderNumber: trim(res.order_number) || orderNumber,
    packageStatus: rawPkg, trackInfo: info, events, shipment: shipment || null, message: r.message, t: r.t
  };
}

async function subscribeOrder(owner, input, opts) {
  const c = requireCreds(); if (c.error) return c.error;
  const v = validateBody('subscribeOrder', input || {});
  if (!v.ok) return v;
  const r = await signedRequest(c.creds, 'subscribeOrder', 'POST', v.clean, opts);
  if (!r.ok) return r;
  const res = isPlainObject(r.result) ? r.result : {};
  return { ok: true, environment: c.creds.environment, accepted: v.clean.waybill_numbers, failWaybillNumbers: Array.isArray(res.fail_waybill_numbers) ? res.fail_waybill_numbers : [], message: r.message, t: r.t };
}
async function unsubscribeOrder(owner, input, opts) {
  const c = requireCreds(); if (c.error) return c.error;
  const v = validateBody('unsubscribeOrder', input || {});
  if (!v.ok) return v;
  const r = await signedRequest(c.creds, 'unsubscribeOrder', 'POST', v.clean, opts);
  if (!r.ok) return r;
  const res = isPlainObject(r.result) ? r.result : {};
  return { ok: true, environment: c.creds.environment, removed: v.clean.waybill_numbers, failWaybillNumbers: Array.isArray(res.fail_waybill_numbers) ? res.fail_waybill_numbers : [], message: r.message, t: r.t };
}
async function getOrderSubscription(owner, input, opts) {
  const c = requireCreds(); if (c.error) return c.error;
  const v = validateQuery('getSubscribeOrder', input || {});
  if (!v.ok) return { ok: false, code: 'INVALID', msg: '查询运单订阅资料不合法：' + v.errors.join('；') };
  const r = await signedRequest(c.creds, 'getSubscribeOrder', 'GET', v.clean, opts);
  if (!r.ok) return r;
  const res = isPlainObject(r.result) ? r.result : {};
  const list = Array.isArray(res.order_subscribe_info) ? res.order_subscribe_info : [];
  return { ok: true, environment: c.creds.environment, subscriptions: list, count: list.length, message: r.message, t: r.t };
}
async function subscribeShipping(owner, input, opts) {
  const c = requireCreds(); if (c.error) return c.error;
  const v = validateBody('subscribeShipping', input || {});
  if (!v.ok) return v;
  const r = await signedRequest(c.creds, 'subscribeShipping', 'POST', v.clean, opts);
  if (!r.ok) return r;
  const res = isPlainObject(r.result) ? r.result : {};
  return { ok: true, environment: c.creds.environment, accepted: v.clean.subscribe_products, failProductCodes: Array.isArray(res.fail_product_codes) ? res.fail_product_codes : [], message: r.message, t: r.t };
}
async function unsubscribeShipping(owner, input, opts) {
  const c = requireCreds(); if (c.error) return c.error;
  const v = validateBody('unsubscribeShipping', input || {});
  if (!v.ok) return v;
  const r = await signedRequest(c.creds, 'unsubscribeShipping', 'POST', v.clean, opts);
  if (!r.ok) return r;
  const res = isPlainObject(r.result) ? r.result : {};
  return { ok: true, environment: c.creds.environment, removed: v.clean.subscribe_products, failProductCodes: Array.isArray(res.fail_product_codes) ? res.fail_product_codes : [], message: r.message, t: r.t };
}
async function getShippingSubscription(owner, input, opts) {
  const c = requireCreds(); if (c.error) return c.error;
  const v = validateQuery('getSubscribeShipping', input || {});
  if (!v.ok) return { ok: false, code: 'INVALID', msg: '查询物流产品订阅资料不合法：' + v.errors.join('；') };
  const r = await signedRequest(c.creds, 'getSubscribeShipping', 'GET', v.clean, opts);
  if (!r.ok) return r;
  const res = isPlainObject(r.result) ? r.result : {};
  const list = Array.isArray(res.product_subscribe_info) ? res.product_subscribe_info : [];
  return { ok: true, environment: c.creds.environment, subscriptions: list, count: list.length, message: r.message, t: r.t };
}

module.exports = {
  BASES, PATHS, SCHEMAS, SUBSCRIBE_TYPES, QUERY_TYPES, PACKAGE_STATUS_MAP,
  signContent, signRequest, buildQueryString, getBase, getAccessToken, clearTokenCache,
  validateQuery, validateBody,
  verifyAccount, listProducts, trialFreight, createOrder, getOrderInfo, getLabel, cancelOrder,
  queryTracking, subscribeOrder, unsubscribeOrder, getOrderSubscription,
  subscribeShipping, unsubscribeShipping, getShippingSubscription
};
