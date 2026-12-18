'use strict';
/* Supabase Auth 代理：只负责注册、登录、邮箱确认、找回密码与内置邮件发送。
   业务数据、套餐、权限、会话仍保存在本平台；前端不直接接触 Supabase 密钥。 */
const crypto = require('crypto');

function config() {
  const url = String(process.env.SUPABASE_URL || '').trim().replace(/\/+$/, '');
  const key = String(process.env.SUPABASE_ANON_KEY || '').trim();
  const site = String(process.env.PUBLIC_BASE_URL || 'https://global.guixinkeji.cn').trim().replace(/\/+$/, '');
  return {
    url, key, configured: !!(url && key),
    signupRedirect: site + '/auth-callback.html',
    resetRedirect: site + '/reset-password.html'
  };
}

function mapError(data, status) {
  const j = data || {};
  const code = String(j.error_code || j.code || j.error || '').toLowerCase();
  const desc = String(j.error_description || j.msg || j.message || j.error || '');
  if (/already|exists|user_already_exists/.test(code + ' ' + desc)) {
    return { code: 'EXISTS', msg: '这个邮箱已经注册过了，直接登录或找回密码即可' };
  }
  if (/email_not_confirmed|email not confirmed/.test(code + ' ' + desc)) {
    return { code: 'EMAIL_NOT_VERIFIED', msg: '邮箱还没有确认：请打开邮箱里的确认链接，或重新发送确认邮件' };
  }
  if (/invalid_credentials|invalid login/i.test(code + ' ' + desc)) {
    return { code: 'AUTH', msg: '邮箱或密码错误' };
  }
  if (status === 429 || /rate.?limit|too_many/.test(code + ' ' + desc)) {
    return { code: 'RATE_LIMITED', msg: '操作过于频繁，请稍后再试' };
  }
  if (/weak_password/.test(code)) return { code: 'WEAK_PASSWORD', msg: '密码太简单，请换一个更安全的密码' };
  if (/invalid_email|email_address_invalid/.test(code + ' ' + desc)) return { code: 'INVALID', msg: '邮箱格式不正确' };
  return { code: 'AUTH_SERVICE_ERROR', msg: '账号服务返回异常，请稍后重试' };
}

async function call(pathname, opts) {
  const o = opts || {};
  const cfg = config();
  if (!cfg.configured) {
    return { ok: false, status: 503, code: 'AUTH_NOT_CONFIGURED', msg: '账号服务尚未配置，请联系平台负责人' };
  }
  const headers = { apikey: cfg.key, 'Content-Type': 'application/json' };
  if (o.token) headers.Authorization = 'Bearer ' + o.token;
  else headers.Authorization = 'Bearer ' + cfg.key;
  let url = cfg.url + pathname;
  if (o.query) {
    const qs = new URLSearchParams(o.query).toString();
    if (qs) url += (url.indexOf('?') >= 0 ? '&' : '?') + qs;
  }
  try {
    const r = await fetch(url, {
      method: o.method || 'POST',
      headers,
      body: o.body === undefined ? undefined : JSON.stringify(o.body),
      signal: AbortSignal.timeout(12000)
    });
    const text = await r.text();
    let data;
    try { data = JSON.parse(text); } catch (e) { data = null; }
    if (!r.ok) {
      const mapped = mapError(data, r.status);
      return { ok: false, status: r.status, code: mapped.code, msg: mapped.msg };
    }
    if (!data || typeof data !== 'object' || Array.isArray(data) || data.error || data.error_code) {
      return { ok: false, status: 502, code: 'AUTH_SERVICE_ERROR', msg: '账号服务没有返回有效结果，请稍后重试' };
    }
    return { ok: true, status: r.status, data };
  } catch (e) {
    return { ok: false, status: 0, code: 'AUTH_SERVICE_UNAVAILABLE', msg: '账号服务暂时连不上，请稍后重试' };
  }
}

async function signUp(opts) {
  const o = opts || {};
  const cfg = config();
  if (!cfg.configured) return { ok: false, status: 503, code: 'AUTH_NOT_CONFIGURED', msg: '账号服务尚未配置，请联系平台负责人' };
  const target = o.redirectTo || cfg.signupRedirect;
  const data = { display_name: String(o.displayName || '').slice(0, 80) };
  const res = await call('/auth/v1/signup', {
    method: 'POST',
    // Direct GoTrue HTTP calls use redirect_to and data. Keep options for existing adapters.
    query: { redirect_to: target },
    body: {
      email: o.email, password: o.password, data,
      options: { emailRedirectTo: target, data }
    }
  });
  if (!res.ok) return res;
  const user = res.data.user || res.data;
  const session = res.data.access_token ? res.data : (res.data.session?.access_token ? res.data.session : null);
  if (user && Array.isArray(user.identities) && user.identities.length === 0 && !session) {
    return { ok: false, status: 400, code: 'EXISTS', msg: '这个邮箱已经注册过了，直接登录或找回密码即可' };
  }
  if (!user || !user.id || !user.email || String(user.email).toLowerCase() !== o.email) {
    return { ok: false, status: 502, code: 'AUTH_SERVICE_ERROR', msg: '账号服务没有返回正确的用户信息，请稍后重试' };
  }
  return {
    ok: true, user, session,
    accessToken: session && session.access_token || '',
    refreshToken: session && session.refresh_token || '',
    verificationRequired: !session,
    verificationNote: session ? '账号已创建，正式功能以开通状态为准。' : '已提交发信请求。请打开邮件里的确认链接，未收到时可检查垃圾邮件或稍后重发。'
  };
}

async function loginWithPassword(opts) {
  const o = opts || {};
  const res = await call('/auth/v1/token', {
    method: 'POST', query: { grant_type: 'password' },
    body: { email: o.email, password: o.password }
  });
  if (!res.ok) return res;
  const data = res.data || {};
  if (!data.access_token || !data.user || !data.user.email) {
    return { ok: false, status: 502, code: 'AUTH_SERVICE_ERROR', msg: '账号服务没有返回完整登录结果，请稍后重试' };
  }
  return {
    ok: true, user: data.user,
    accessToken: data.access_token,
    refreshToken: data.refresh_token || '',
    expiresIn: Number(data.expires_in) || 0
  };
}

async function resendConfirmation(email, redirectTo) {
  const cfg = config();
  if (!cfg.configured) return { ok: false, status: 503, code: 'AUTH_NOT_CONFIGURED', msg: '账号服务尚未配置，请联系平台负责人' };
  const res = await call('/auth/v1/resend', {
    method: 'POST',
    query: { redirect_to: redirectTo || cfg.signupRedirect },
    body: { type: 'signup', email, options: { emailRedirectTo: redirectTo || cfg.signupRedirect } }
  });
  return res.ok ? { ok: true, delivered: true, note: '已提交请求。如果邮箱已注册且尚未验证，请查收确认邮件。' } : res;
}

async function requestPasswordReset(email, redirectTo) {
  const cfg = config();
  if (!cfg.configured) return { ok: false, status: 503, code: 'AUTH_NOT_CONFIGURED', msg: '账号服务尚未配置，请联系平台负责人' };
  const target = redirectTo || cfg.resetRedirect;
  const res = await call('/auth/v1/recover', {
    method: 'POST', query: { redirect_to: target }, body: { email }
  });
  if (!res.ok) return res;
  return { ok: true, delivered: true, note: '如果这个邮箱已经注册，找回密码邮件会发送到邮箱。' };
}

async function getUser(accessToken) {
  if (!accessToken) return { ok: false, status: 401, code: 'AUTH', msg: '登录凭证无效，请重新打开邮件链接' };
  const res = await call('/auth/v1/user', { method: 'GET', token: String(accessToken) });
  if (!res.ok) return res;
  const user = res.data;
  if (!user || !user.email) return { ok: false, status: 401, code: 'AUTH', msg: '登录凭证无效，请重新打开邮件链接' };
  return { ok: true, user };
}

async function updatePassword(accessToken, password) {
  if (!accessToken) return { ok: false, status: 401, code: 'AUTH', msg: '重设链接无效或已过期，请重新申请找回密码' };
  const res = await call('/auth/v1/user', {
    method: 'PUT', token: String(accessToken), body: { password }
  });
  if (!res.ok) return res;
  const user = res.data;
  if (!user || !user.email) return { ok: false, status: 502, code: 'AUTH_SERVICE_ERROR', msg: '账号服务没有返回用户信息，请稍后重试' };
  return { ok: true, user };
}

module.exports = {
  config, call, signUp, loginWithPassword, resendConfirmation,
  requestPasswordReset, getUser, updatePassword,
  // 测试与内部可注入的随机标识（不参与认证）
  newTraceId: () => crypto.randomBytes(8).toString('hex')
};
