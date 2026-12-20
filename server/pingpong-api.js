// ============================================================
// pingpong-api.js — PingPong 开放平台官方认证/验证适配器
// ------------------------------------------------------------
// 官方公开文档（open.pingpongx.com/docs/developer/guide/quick-access/）：
//   test       https://test-gateway.pingpongx.com
//   sandbox    https://sandbox-gateway.pingpongx.com
//   production https://gateway.pingpongx.com
//   获取 token GET {endpoint}/v2/token/get?app_id={app_id}&app_secret={app_secret}
//   响应 { code:0, message:"ok", data:{ access_token, expires_in:7200 } }
//   后续请求 Authorization: Bearer <access_token>
//   对账服务：PingPongCheckout 官方通过 SFTP 提供 zip 对账文件（需申请开通白名单 IP、
//   RSA 公钥与 ClientId，路径与账单周期见 platform-service-catalog.js）。
// 边界：
//   · 每个客户使用自己的门户收款账户凭证，不使用平台共用账号；
//   · access_token 只缓存在进程内存，不落盘、不返回前端、不写日志；
//   · 官方对账单通过 SFTP 下发，不是公开 REST 下载地址；在取得并配置 SFTP 账号/私钥前，
//     fetchStatements 如实返回 NOT_IMPLEMENTED，对账走 CSV 导入，绝不编造下载结果。
// ============================================================
'use strict';

const crypto = require('crypto');
const accountClient = require('./account-client');
const catalog = require('./platform-service-catalog');

const ENDPOINTS = {
  test: 'https://test-gateway.pingpongx.com',
  sandbox: 'https://sandbox-gateway.pingpongx.com',
  production: 'https://gateway.pingpongx.com'
};
const TOKEN_PATH = '/v2/token/get';
const TOKEN_TTL_DEFAULT = 7200;
const TOKEN_SAFETY_MS = 60 * 1000;
const TOKEN_CACHE = new Map();
const TOKEN_TIMEOUT_MS = 10000;

function trim(v) { return v === undefined || v === null ? '' : String(v).trim(); }
function endpointFor(envName, env) {
  const override = trim(env && env.PINGPONG_API_BASE).replace(/\/+$/, '');
  if (override) return override;
  const key = trim(envName || 'production').toLowerCase();
  return ENDPOINTS[key] || ENDPOINTS.production;
}
function getCreds(account) {
  const f = (account && account.fields) || {};
  return {
    environment: trim(f.environment || 'production').toLowerCase(),
    appId: trim(f.appId),
    appSecret: trim(f.appSecret),
    clientId: trim(f.clientId)
  };
}
function hasCreds(over) {
  const c = getCreds(over);
  return !!(c.appId && c.appSecret);
}
function cacheKey(baseUrl, creds) {
  return crypto.createHash('sha256').update(baseUrl + '|' + creds.environment + '|' + creds.appId + '|' + creds.appSecret).digest('hex');
}
function clearTokenCache() { TOKEN_CACHE.clear(); }

function mapFailureStatus(status) {
  if (status === 401) return { code: 'PINGPONG_AUTH_FAILED', msg: 'PingPong 凭证未通过官方认证（HTTP 401）' };
  if (status === 429) return { code: 'PINGPONG_RATE_LIMITED', msg: 'PingPong 接口请求过于频繁（HTTP 429），请稍后重试' };
  if (status >= 500) return { code: 'PINGPONG_UNAVAILABLE', msg: 'PingPong 开放平台暂时不可用（HTTP ' + status + '）' };
  return { code: 'PINGPONG_AUTH_FAILED', msg: 'PingPong 凭证验证失败（HTTP ' + status + '）' };
}

async function getAccessToken(account, opts) {
  const o = opts || {};
  const over = o.account || account;
  const creds = getCreds(over);
  if (!creds.appId || !creds.appSecret) {
    return { ok: false, code: 'NO_CREDENTIAL', msg: 'PingPong 账户缺少开放平台 appId / appSecret', hint: '请到规芯门户「收款账户」补齐后点「验证」' };
  }
  const env = o.env || process.env;
  const base = endpointFor(creds.environment, env);
  const key = cacheKey(base, creds);
  const now = (o.now && o.now()) || Date.now();
  const hit = TOKEN_CACHE.get(key);
  if (hit && hit.expiresAt > now + TOKEN_SAFETY_MS) {
    return { ok: true, accessToken: hit.token, expiresIn: Math.max(1, Math.round((hit.expiresAt - now) / 1000)), cached: true, environment: creds.environment, baseUrl: base };
  }
  const fetchImpl = o.fetchImpl || global.fetch;
  const url = base + TOKEN_PATH + '?app_id=' + encodeURIComponent(creds.appId) + '&app_secret=' + encodeURIComponent(creds.appSecret);
  let res, text = '';
  try {
    res = await fetchImpl(url, { method: 'GET', headers: { Accept: 'application/json' }, redirect: 'error', signal: AbortSignal.timeout(Number(o.timeoutMs) || TOKEN_TIMEOUT_MS) });
    text = await res.text();
  } catch (e) {
    return { ok: false, code: 'PINGPONG_UNAVAILABLE', msg: 'PingPong 开放平台连不上或请求超时；未取得授权，未保存任何凭据', error: trim(e && e.message || e).slice(0, 200) };
  }
  let data = null;
  try { data = JSON.parse(text); } catch (e) { data = null; }
  if (!res || !res.ok) {
    const m = mapFailureStatus(res ? res.status : 0);
    const providerMsg = data && (data.message || data.msg || data.error) ? String(data.message || data.msg || data.error).slice(0, 180) : '';
    return { ok: false, code: m.code, msg: m.msg + (providerMsg ? '：' + providerMsg : ''), httpStatus: res ? res.status : 0 };
  }
  if (!data || typeof data !== 'object' || data.code !== 0 || !data.data || !data.data.access_token) {
    const code = data && data.code !== undefined && data.code !== 0 ? data.code : null;
    const providerMsg = data && (data.message || data.msg || data.error) ? String(data.message || data.msg || data.error).slice(0, 180) : '';
    return {
      ok: false, code: code !== null ? 'PINGPONG_AUTH_FAILED' : 'PINGPONG_UNAVAILABLE',
      msg: (code !== null ? 'PingPong 官方返回业务错误（code=' + String(code).slice(0, 20) + '）' : 'PingPong 官方响应格式异常，缺少授权凭证') + (providerMsg ? '：' + providerMsg : ''),
      httpStatus: res.status, providerCode: code
    };
  }
  const expiresIn = Number(data.data.expires_in) > 0 ? Number(data.data.expires_in) : TOKEN_TTL_DEFAULT;
  const token = String(data.data.access_token);
  TOKEN_CACHE.set(key, { token, expiresAt: now + expiresIn * 1000 });
  return { ok: true, accessToken: token, expiresIn, cached: false, environment: creds.environment, baseUrl: base };
}

async function resolveAccount(owner, opts) {
  const o = opts || {};
  if (o.account) return o.account;
  const account = await accountClient.resolveCollection(owner, 'global', 'pingpong');
  if (!account) return null;
  return account;
}

async function verifyAccount(owner, opts) {
  const o = opts || {};
  let account;
  try { account = await resolveAccount(owner, o); }
  catch (e) { return { ok: false, code: 'PINGPONG_UNAVAILABLE', msg: '读取收款账户失败，请稍后重试' }; }
  if (!account) {
    return {
      ok: false, code: 'NO_CREDENTIAL', msg: '当前账号还没有录入自己的 PingPong 收款账户',
      hint: '登录规芯门户 → 收款账户 → 选择 PingPong，填写商户号与开放平台凭证并验证'
    };
  }
  const creds = getCreds(account);
  if (!creds.appId || !creds.appSecret) {
    return { ok: false, code: 'NO_CREDENTIAL', msg: 'PingPong 账户缺少开放平台 appId / appSecret', hint: '请到规芯门户「收款账户」补齐后点「验证」' };
  }
  const auth = await getAccessToken(account, o);
  if (!auth.ok) return auth;
  return {
    ok: true, verified: true, environment: auth.environment,
    expiresIn: auth.expiresIn, cached: auth.cached || false,
    checkedAt: new Date((o.now && o.now()) || Date.now()).toISOString(),
    note: 'PingPong appId/appSecret 已通过官方授权验证；官方对账单通过 SFTP 对账服务提供（需向 PingPong 申请开通），当前自动拉取未开通，对账请继续使用表格导入。'
  };
}

// 拉取对账单：仅使用当前 owner 在门户登记的账户；不使用平台共用环境变量。
async function fetchStatements({ from, to, owner } = {}) {
  const account = await accountClient.resolveCollection(owner, 'global', 'pingpong');
  if (!account) {
    return {
      ok: false, code: 'NO_CREDENTIAL',
      msg: '当前账号还没有录入自己的 PingPong 收款账户',
      hint: '登录规芯门户 → 收款账户 → 选择 PingPong，填写商户号与开放平台凭证'
    };
  }
  if (!hasCreds(account)) {
    return {
      ok: false, code: 'NO_CREDENTIAL',
      msg: 'PingPong 账户缺少开放平台 appId / appSecret',
      hint: '请到规芯门户「收款账户」补齐后点「验证」'
    };
  }
  if (account.status !== 'verified') {
    return {
      ok: false, code: 'ACCOUNT_UNVERIFIED',
      msg: 'PingPong 账户还没有通过官方接口验证',
      hint: '请到规芯门户「收款账户」点「验证」，通过后再同步'
    };
  }
  const auth = await getAccessToken(account, {});
  if (!auth.ok) return auth;
  // 官方对账文件通过 SFTP 提供，需先向 PingPong 申请开通 IP 白名单、RSA 公钥与 ClientId；
  // 当前系统尚未配置 SFTP 账号与私钥，不能伪造下载结果，保持表格导入兜底。
  const rec = catalog.PINGPONG.reconciliation;
  return {
    ok: false, code: 'NOT_IMPLEMENTED',
    authVerified: true, environment: auth.environment,
    officialChannel: 'sftp', sftp: rec.sftp, applyTo: rec.applyTo, applyCc: rec.applyCc,
    msg: 'PingPong 官方凭证已通过授权验证；官方对账单通过 SFTP 服务提供（需申请开通），当前自动拉取未开通，请使用表格导入对账',
    hint: '门户已验证你的 appId/appSecret；官方对账需按 SFTP 申请指南开通白名单、RSA 公钥与 ClientId，未开通前沿用表格导入'
  };
}

module.exports = {
  ENDPOINTS, TOKEN_PATH, TOKEN_TTL_DEFAULT, TOKEN_CACHE,
  RECONCILIATION: catalog.PINGPONG.reconciliation,
  getCreds, hasCreds, endpointFor, getAccessToken, verifyAccount, fetchStatements, clearTokenCache
};
