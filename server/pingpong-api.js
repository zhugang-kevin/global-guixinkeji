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
const pingpongSftp = require('./pingpong-sftp');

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

function maskId(v) {
  const s = trim(v);
  if (!s) return '';
  if (s.length <= 6) return '***';
  return s.slice(0, 3) + '***' + s.slice(-3);
}
function validEnvironment(v) {
  const envName = trim(v || 'production').toLowerCase();
  return Object.prototype.hasOwnProperty.call(ENDPOINTS, envName) ? envName : '';
}
function hasUnsafe(v) { return /[<>\u0000-\u001f\u007f]/.test(v === undefined || v === null ? '' : String(v)); }

async function getAccountStatus(owner) {
  let account;
  try { account = await resolveAccount(owner); }
  catch (e) { return { ok: false, code: 'PINGPONG_UNAVAILABLE', msg: '读取收款账户失败，请稍后重试' }; }
  if (!account) return { ok: true, configured: false, status: 'missing', verified: false, note: '当前账号还没有保存 PingPong 开放平台凭证。' };
  const creds = getCreds(account);
  if (!creds.appId || !creds.appSecret) return { ok: true, configured: false, status: account.status || 'unverified', verified: false, note: 'PingPong 开放平台凭证不完整。' };
  return {
    ok: true, configured: true,
    environment: creds.environment, appIdMasked: maskId(creds.appId), clientId: creds.clientId || '',
    hasAppSecret: true, status: account.status || 'unverified',
    verified: account.status === 'verified', verifiedAt: account.verifiedAt || '',
    note: account.status === 'verified' ? '已通过 PingPong 官方授权验证。' : '凭证已保存，尚未通过官方授权验证。'
  };
}

async function saveAccount(owner, input, opts) {
  const b = input || {};
  const environment = validEnvironment(b.environment);
  if (!environment) return { ok: false, code: 'INVALID', msg: '环境只允许 production / sandbox / test' };
  const appId = trim(b.appId);
  const appSecret = trim(b.appSecret);
  const clientId = trim(b.clientId);
  if (!appId) return { ok: false, code: 'INVALID', msg: '请填写 PingPong 开放平台 appId' };
  if (appId.length > 120 || hasUnsafe(appId)) return { ok: false, code: 'INVALID', msg: 'appId 最多 120 位且不能包含不安全字符' };
  if (!appSecret) return { ok: false, code: 'INVALID', msg: '请填写 PingPong 开放平台 appSecret' };
  if (appSecret.length > 300 || hasUnsafe(appSecret)) return { ok: false, code: 'INVALID', msg: 'appSecret 最多 300 位且不能包含不安全字符' };
  if (clientId.length > 120 || hasUnsafe(clientId)) return { ok: false, code: 'INVALID', msg: 'clientId 最多 120 位且不能包含不安全字符' };
  const imported = await accountClient.importCollection(owner, 'global', 'pingpong', { environment, appId, appSecret, clientId }, { overwrite: true, source: 'global', label: 'PingPong' });
  if (!imported.ok) return imported;
  clearTokenCache();
  const verified = await verifyAccount(owner, opts);
  if (!verified.ok) return Object.assign({ saved: true, savedNote: '凭证已加密保存到门户收款账户，但官方验证未通过' }, verified);
  return Object.assign({}, verified, { saved: true, savedNote: '凭证已加密保存到门户收款账户并通过官方验证' });
}

async function verifyAccount(owner, opts) {
  const o = opts || {};
  let account;
  try { account = await resolveAccount(owner, o); }
  catch (e) { return { ok: false, code: 'PINGPONG_UNAVAILABLE', msg: '读取收款账户失败，请稍后重试' }; }
  if (!account) {
    return {
      ok: false, code: 'NO_CREDENTIAL', msg: '当前账号还没有录入自己的 PingPong 收款账户',
      hint: '在收款与结汇 → PingPong 开放平台凭证中填写并保存，或登录规芯门户 → 收款账户 → 选择 PingPong'
    };
  }
  const creds = getCreds(account);
  if (!creds.appId || !creds.appSecret) {
    return { ok: false, code: 'NO_CREDENTIAL', msg: 'PingPong 账户缺少开放平台 appId / appSecret', hint: '在收款与结汇 → PingPong 开放平台凭证中补齐并保存' };
  }
  const auth = await getAccessToken(account, o);
  if (!auth.ok) return auth;
  let portalSynced = false, portalError = '';
  if (account.id) {
    try {
      const sync = await accountClient.verifyCollection(owner, 'global', 'pingpong', { clientId: creds.clientId });
      portalSynced = !!sync.ok;
      if (!sync.ok) portalError = sync.msg || '门户验证状态同步失败';
    } catch (e) { portalError = '门户验证状态同步异常'; }
  }
  const sftpReady = pingpongSftp.status(process.env, {
    environment: creds.environment === 'production' ? 'production' : 'test', clientId: creds.clientId
  }).ready;
  return {
    ok: true, verified: true, environment: auth.environment,
    expiresIn: auth.expiresIn, cached: auth.cached || false,
    portalSynced, portalError: portalSynced ? '' : portalError,
    checkedAt: new Date((o.now && o.now()) || Date.now()).toISOString(),
    note: 'PingPong appId/appSecret 已通过官方授权验证' + (portalSynced ? '，门户凭证状态已同步为已验证' : '') +
      (sftpReady
        ? '；官方 SFTP 对账渠道已配置，可在收款页按日期拉取官方对账文件并生成结算单。'
        : '；官方对账单通过 SFTP 对账服务提供（需向 PingPong 申请开通），当前请继续使用表格导入对账。')
  };
}

// 拉取对账单：仅使用当前 owner 在门户登记的账户；不使用平台共用环境变量。
async function fetchStatements({ from, to, owner, cycle, fxRate, platform, dryRun, domesticAccount } = {}) {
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
  const creds = getCreds(account);
  const accountEnv = creds.environment === 'production' ? 'production' : 'test';
  const sftpStatus = pingpongSftp.status(process.env, { environment: accountEnv, clientId: creds.clientId });
  // 官方对账文件通过 SFTP 提供，需先向 PingPong 申请开通 IP 白名单、RSA 公钥与 ClientId；
  // 未配置 SFTP 账号/私钥时不发起拉取、不伪造下载结果，保持表格导入兜底。
  if (!sftpStatus.ready) {
    const rec = catalog.PINGPONG.reconciliation;
    return {
      ok: false, code: 'NOT_IMPLEMENTED',
      authVerified: true, environment: auth.environment,
      officialChannel: 'sftp', sftp: rec.sftp, applyTo: rec.applyTo, applyCc: rec.applyCc,
      sftpStatus,
      msg: 'PingPong 官方凭证已通过授权验证；官方对账单通过 SFTP 服务提供（需申请开通），当前自动拉取未开通，请使用表格导入对账',
      hint: '门户已验证你的 appId/appSecret；官方对账需按 SFTP 申请指南开通白名单、RSA 公钥与 ClientId，未开通前沿用表格导入'
    };
  }
  if (sftpStatus.environment !== accountEnv) {
    return {
      ok: false, code: 'SFTP_ENVIRONMENT_MISMATCH', authVerified: true, environment: auth.environment, sftpStatus,
      msg: 'PingPong 开放平台账号环境与平台 SFTP 配置环境不一致，未发起任何拉取',
      hint: '测试/沙箱账号只能使用 test-ppsftp，生产账号只能使用 ppsftp；请平台负责人核对服务端 SFTP 环境配置'
    };
  }
  const pulled = pingpongSftp.pullStatements({
    from, to, cycle, fxRate, platform, dryRun, domesticAccount, owner,
    environment: accountEnv, clientId: creds.clientId
  });
  return Object.assign({ authVerified: true, environment: auth.environment, sftpStatus }, pulled);
}

module.exports = {
  ENDPOINTS, TOKEN_PATH, TOKEN_TTL_DEFAULT, TOKEN_CACHE,
  RECONCILIATION: catalog.PINGPONG.reconciliation,
  getCreds, hasCreds, endpointFor, getAccessToken, verifyAccount, saveAccount, getAccountStatus, fetchStatements, clearTokenCache
};
