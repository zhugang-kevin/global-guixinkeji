'use strict';
/* GLOBAL 独立认证：注册/登录/找回密码/邮箱验证全部走 Supabase；不调用 guixinkeji.cn 门户。 */
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

require('./test-setup');
require('./test-isolate');

const calls = [];
const accounts = new Map();
const tokens = new Map();
let seq = 0;

function createAccount(email, password, confirmed) {
  const rec = {
    id: 'sb-' + (++seq), aud: 'authenticated', role: 'authenticated', email,
    email_confirmed_at: confirmed ? new Date().toISOString() : null,
    confirmed_at: confirmed ? new Date().toISOString() : null,
    user_metadata: {}, created_at: new Date().toISOString()
  };
  accounts.set(email, { password, user: rec });
  return rec;
}
function issueToken(email) {
  const acc = accounts.get(email);
  if (!acc) return null;
  const tok = 'tok-' + email + '-' + (++seq);
  tokens.set(tok, email);
  return { access_token: tok, token_type: 'bearer', expires_in: 3600, refresh_token: 'ref-' + seq, user: acc.user };
}
function confirm(email) {
  const acc = accounts.get(email);
  if (acc) {
    acc.user.email_confirmed_at = new Date().toISOString();
    acc.user.confirmed_at = acc.user.email_confirmed_at;
  }
}

function json(res, status, body) {
  const data = JSON.stringify(body);
  res.writeHead(status, { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) });
  res.end(data);
}

const mock = http.createServer((req, res) => {
  let raw = '';
  req.on('data', c => raw += c);
  req.on('end', () => {
    let body = {};
    try { body = raw ? JSON.parse(raw) : {}; } catch (e) { body = {}; }
    const u = new URL(req.url, 'http://127.0.0.1');
    const p = u.pathname;
    calls.push({ method: req.method, path: p, query: u.search, body, auth: req.headers.authorization || '', apikey: req.headers.apikey || '' });
    if (p === '/auth/v1/otp') {
      if (body.email === 'resend@example.test') return json(res, 400, { error_code: 'email_address_not_authorized' });
      return json(res, 200, {});
    }
    if (p === '/auth/v1/token' && u.searchParams.get('grant_type') === 'pkce') {
      const otp = calls.findLast(c => c.path === '/auth/v1/otp');
      const digest = require('node:crypto').createHash('sha256').update(body.code_verifier || '').digest('base64url');
      if (body.auth_code !== 'one-time-example' || !otp || digest !== otp.body.code_challenge || otp.used) {
        return json(res, 400, { error_code: 'flow_state_expired' });
      }
      otp.used = true;
      return json(res, 200, issueToken(otp.body.email));
    }
    if (p === '/auth/v1/signup' && req.method === 'POST') {
      const email = String(body.email || '').toLowerCase();
      if (accounts.has(email)) return json(res, 422, { code: 422, error_code: 'user_already_exists', msg: 'User already registered' });
      const user = createAccount(email, String(body.password || ''), false);
      return json(res, 200, { user, session: null });
    }
    if (p === '/auth/v1/token' && req.method === 'POST' && u.searchParams.get('grant_type') === 'password') {
      const email = String(body.email || '').toLowerCase();
      const acc = accounts.get(email);
      if (!acc || acc.password !== body.password) return json(res, 400, { error: 'invalid_grant', error_description: 'Invalid login credentials', error_code: 'invalid_credentials', msg: 'Invalid login credentials' });
      if (!acc.user.email_confirmed_at) return json(res, 400, { error: 'invalid_grant', error_description: 'Email not confirmed', error_code: 'email_not_confirmed', msg: 'Email not confirmed' });
      return json(res, 200, issueToken(email));
    }
    if (p === '/auth/v1/resend' && req.method === 'POST') {
      const email = String(body.email || '').toLowerCase();
      if (!accounts.has(email)) return json(res, 200, {});
      return json(res, 200, {});
    }
    if (p === '/auth/v1/recover' && req.method === 'POST') {
      return json(res, 200, {});
    }
    if (p === '/auth/v1/user' && req.method === 'GET') {
      const tok = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
      const email = tokens.get(tok);
      if (!email || !accounts.has(email)) return json(res, 401, { error: 'invalid_token', error_description: 'invalid jwt' });
      return json(res, 200, accounts.get(email).user);
    }
    if (p === '/auth/v1/user' && req.method === 'PUT') {
      const tok = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
      const email = tokens.get(tok);
      if (!email || !accounts.has(email)) return json(res, 401, { error: 'invalid_token', error_description: 'invalid jwt' });
      if (typeof body.password === 'string') accounts.get(email).password = body.password;
      return json(res, 200, accounts.get(email).user);
    }
    return json(res, 404, { error: 'not_found' });
  });
});

let base, origin;
test.before(async () => {
  await new Promise(r => mock.listen(0, '127.0.0.1', r));
  base = 'http://127.0.0.1:' + mock.address().port;
  process.env.OPC_AUTH_PROVIDER = 'supabase';
  process.env.GLOBAL_TEAM_EMAILS = 'new.user@example.com,legacy@example.com,owner@example.com,reset@example.com,nobody@example.com,confirm@example.com,portal-only@example.com,contract@example.test,wire@example.test,migration@example.test,waiting@example.test,resend@example.test,instant@example.test,owner-bootstrap@example.test,legacy-unbound@example.test,link@example.test';
  process.env.SUPABASE_URL = base;
  process.env.SUPABASE_ANON_KEY = 'test-anon-key';
  process.env.IDENTITY_URL = 'http://127.0.0.1:1';
  delete process.env.SSO_SECRET;
  delete process.env.OPC_PUBLIC_MODE;
  delete process.env.OPC_CAPTCHA;
});

test.after(() => {
  try { const p = require.cache[require.resolve('./platform-api')]; if (p) { p.exports.server.closeAllConnections(); p.exports.server.close(); } } catch (e) { /* ignore */ }
  mock.closeAllConnections(); mock.close();
});

async function boot() {
  if (origin) return;
  const { server } = require('./platform-api');
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  origin = 'http://127.0.0.1:' + server.address().port;
}
async function req(method, p, body, token) {
  await boot();
  const headers = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (token) headers.authorization = 'Bearer ' + token;
  const r = await fetch(origin + p, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: r.status, body: await r.json().catch(() => ({})) };
}
function usersFile() {
  return JSON.parse(fs.readFileSync(path.join(process.env.OPC_DATA_DIR, 'users.json'), 'utf8'));
}
function writeUsers(users) {
  fs.writeFileSync(path.join(process.env.OPC_DATA_DIR, 'users.json'), JSON.stringify(users, null, 2), 'utf8');
}

test('GLOBAL 独立认证：注册发确认邮件、本地不存密码、未确认不能登录', async () => {
  await boot();
  const cfg = await req('GET', '/api/config/public');
  assert.equal(cfg.body.security.authProvider, 'supabase');
  assert.equal(cfg.body.security.emailConfigured, true);

  calls.length = 0;
  const reg = await req('POST', '/api/auth/register', { email: 'New.User@Example.com', password: 'supabase-pass-1', displayName: 'New User' });
  assert.equal(reg.status, 200);
  assert.equal(reg.body.ok, true);
  assert.equal(reg.body.verificationRequired, true);
  assert.equal(reg.body.accepted, true);
  assert.equal(reg.body.delivered, false);
  assert.equal(reg.body.token, undefined);
  const signupCall = calls.find(c => c.path === '/auth/v1/signup');
  assert.ok(signupCall, '必须调用 Supabase 注册');
  assert.equal(signupCall.apikey, 'test-anon-key');
  assert.match(signupCall.body.options.emailRedirectTo, /\/auth-callback\.html$/);

  const local = usersFile().find(u => u.email === 'new.user@example.com');
  assert.ok(local, '本地保存账号档案');
  assert.equal(local.authProvider, 'supabase');
  assert.equal(local.role, 'user');
  assert.equal(local.authorized, false);
  assert.equal(local.plan, 'starter');
  assert.equal(local.pwdHash, undefined, '本地不保存 Supabase 密码');
  assert.equal(fs.readFileSync(path.join(process.env.OPC_DATA_DIR, 'users.json'), 'utf8').includes('supabase-pass-1'), false);

  const dup = await req('POST', '/api/auth/register', { email: 'new.user@example.com', password: 'another-pass' });
  assert.equal(dup.status, 400);
  assert.equal(dup.body.code, 'EXISTS');

  const before = await req('POST', '/api/auth/login', { email: 'new.user@example.com', password: 'supabase-pass-1' });
  assert.equal(before.status, 403);
  assert.equal(before.body.code, 'EMAIL_NOT_VERIFIED');

  const resent = await req('POST', '/api/auth/email/resend', { email: 'new.user@example.com' });
  assert.equal(resent.status, 200);
  assert.equal(resent.body.ok, true);
  assert.equal(resent.body.accepted, true);
  assert.equal(resent.body.delivered, false);
  assert.ok(calls.some(c => c.path === '/auth/v1/resend'), '重发验证邮件走 Supabase');
});

test('确认邮箱后由本地授权门控；授权后登录返回本地会话与套餐', async () => {
  await boot();
  confirm('new.user@example.com');
  const pending = await req('POST', '/api/auth/login', { email: 'new.user@example.com', password: 'supabase-pass-1' });
  assert.equal(pending.status, 403);
  assert.equal(pending.body.code, 'NOT_AUTHORIZED');
  assert.equal(pending.body.user.plan, 'starter');

  const users = usersFile();
  const idx = users.findIndex(u => u.email === 'new.user@example.com');
  users[idx].authorized = true;
  users[idx].plan = 'pro';
  users[idx].expiresAt = new Date(Date.now() + 30 * 86400000).toISOString();
  writeUsers(users);

  const login = await req('POST', '/api/auth/login', { email: 'new.user@example.com', password: 'supabase-pass-1' });
  assert.equal(login.status, 200);
  assert.equal(login.body.ok, true);
  assert.ok(login.body.token);
  assert.equal(login.body.user.plan, 'pro');
  assert.equal(login.body.user.authorized, true);
  const sess = await req('GET', '/api/auth/session', undefined, login.body.token);
  assert.equal(sess.status, 200);
  assert.equal(sess.body.session.username, 'new.user@example.com');

  const wrong = await req('POST', '/api/auth/login', { email: 'new.user@example.com', password: 'wrong-password' });
  assert.equal(wrong.status, 401);
  assert.equal(wrong.body.code, 'AUTH');
});

test('旧本地账号同邮箱自动绑定并保留角色/套餐/授权，旧密码不再生效', async () => {
  await boot();
  const users = usersFile();
  users.push({
    username: 'legacy@example.com', email: 'legacy@example.com', displayName: 'Legacy User',
    role: 'user', pwdHash: 'old-local-hash', authorized: true, plan: 'professional',
    expiresAt: null, createdAt: new Date().toISOString()
  });
  users.push({
    username: 'superadmin', displayName: '平台超级管理员', role: 'superadmin',
    email: 'owner@example.com', pwdHash: 'old-admin-hash', authorized: true, plan: 'platform-owner',
    createdAt: new Date().toISOString()
  });
  writeUsers(users);
  createAccount('legacy@example.com', 'legacy-supabase-pass', true);
  createAccount('owner@example.com', 'owner-supabase-pass', true);

  const oldPwd = await req('POST', '/api/auth/login', { email: 'legacy@example.com', password: 'old-local-password' });
  assert.equal(oldPwd.status, 401);

  const login = await req('POST', '/api/auth/login', { email: 'legacy@example.com', password: 'legacy-supabase-pass' });
  assert.equal(login.status, 200);
  assert.equal(login.body.user.plan, 'pro');
  assert.equal(login.body.user.authorized, true);
  const list = usersFile();
  const bound = list.find(u => u.email === 'legacy@example.com');
  assert.ok(bound.supabaseUserId, '绑定 Supabase 用户 ID');
  assert.equal(bound.authProvider, 'supabase');
  assert.equal(bound.role, 'user');
  assert.equal(list.filter(u => u.email === 'legacy@example.com').length, 1, '不重复造账号');

  const admin = await req('POST', '/api/auth/login', { email: 'owner@example.com', password: 'owner-supabase-pass' });
  assert.equal(admin.status, 200);
  assert.equal(admin.body.user.role, 'superadmin');
  assert.equal(admin.body.user.plan, 'platform-owner');
  assert.ok(admin.body.token);
});

test('找回密码：Supabase 发邮件、重置链接改密、旧会话失效', async () => {
  await boot();
  createAccount('reset@example.com', 'old-supabase-pass', true);
  const reg = await req('POST', '/api/auth/register', { email: 'reset@example.com', password: 'old-supabase-pass' });
  assert.equal(reg.status, 400);
  assert.equal(reg.body.code, 'EXISTS');
  // 未在本地注册的邮箱也允许走找回接口，但不泄露是否存在
  calls.length = 0;
  const r1 = await req('POST', '/api/auth/password-reset/request', { email: 'reset@example.com' });
  assert.equal(r1.status, 200);
  assert.equal(r1.body.ok, true);
  assert.equal(r1.body.accepted, true);
  assert.equal(r1.body.delivered, false);
  const recover = calls.find(c => c.path === '/auth/v1/recover');
  assert.ok(recover, '必须调用 Supabase 找回密码');
  assert.match(recover.query, /redirect_to=/);
  assert.match(decodeURIComponent(recover.query), /reset-password\.html/);
  assert.equal(JSON.stringify(r1.body).includes('"code"'), false);

  const rUnknown = await req('POST', '/api/auth/password-reset/request', { email: 'nobody@example.com' });
  assert.equal(rUnknown.status, 200);
  assert.equal(JSON.stringify(rUnknown.body), JSON.stringify(r1.body));

  const tok = 'tok-reset@example.com';
  tokens.set(tok, 'reset@example.com');
  const bad = await req('POST', '/api/auth/password-reset/confirm', { accessToken: 'bad-token', newPassword: 'new-supabase-pass' });
  assert.equal(bad.status, 401);
  assert.equal(bad.body.ok, false);

  const ok = await req('POST', '/api/auth/password-reset/confirm', { accessToken: tok, newPassword: 'new-supabase-pass' });
  assert.equal(ok.status, 200);
  assert.equal(ok.body.ok, true);
  const oldLogin = await req('POST', '/api/auth/login', { email: 'reset@example.com', password: 'old-supabase-pass' });
  assert.equal(oldLogin.status, 401);
  assert.equal(oldLogin.body.code, 'AUTH');
  const newLogin = await req('POST', '/api/auth/login', { email: 'reset@example.com', password: 'new-supabase-pass' });
  assert.equal(newLogin.status, 403);
  assert.equal(newLogin.body.code, 'NOT_AUTHORIZED');
});

test('邮箱确认回调：用 Supabase 令牌确认本地邮箱，不创建业务会话', async () => {
  await boot();
  const reg = await req('POST', '/api/auth/register', { email: 'confirm@example.com', password: 'confirm-pass-1', displayName: 'Confirm' });
  assert.equal(reg.status, 200);
  confirm('confirm@example.com');
  const tok = 'tok-confirm-exchange';
  tokens.set(tok, 'confirm@example.com');
  const bad = await req('POST', '/api/auth/supabase/exchange', { accessToken: 'invalid' });
  assert.equal(bad.status, 401);
  const out = await req('POST', '/api/auth/supabase/exchange', { accessToken: tok });
  assert.equal(out.status, 200);
  assert.equal(out.body.ok, true);
  assert.equal(out.body.emailVerified, true);
  assert.equal(out.body.token, undefined);
  const local = usersFile().find(u => u.email === 'confirm@example.com');
  assert.equal(local.emailVerified, true);
  assert.ok(local.supabaseUserId);
  assert.equal(local.authProvider, 'supabase');
});

test('GLOBAL 不再接受 guixinkeji.cn 门户票据或密码回退', async () => {
  await boot();
  const sso = await req('GET', '/api/auth/sso?ticket=portal-ticket');
  assert.equal(sso.body.ok, false);
  assert.equal(sso.status >= 400, true);
  assert.equal(sso.body.code, 'AUTH_PROVIDER_SUPABASE');
  const login = await req('POST', '/api/auth/login', { email: 'portal-only@example.com', password: 'whatever' });
  assert.equal(login.status, 401);
  assert.equal(login.body.code, 'AUTH');
});

test('独立注册使用服务端写契约，错误字段不提交；审计不附带注册邮箱', async () => {
  const path = '/api/auth/register', email = 'contract@example.test';
  const fields = { email, password: require('crypto').randomUUID(), displayName: 'Isolated' };
  calls.length = 0;
  const invalid = await req('POST', path, { ...fields, displayName: ['not a string'] });
  assert.equal(invalid.status, 400);
  assert.equal(invalid.body.code, 'CONTRACT_VIOLATION');
  assert.equal(calls.length, 0);
  const valid = await req('POST', path, fields);
  assert.equal(valid.status, 200);
  const recent = JSON.stringify(require('./hashchain').tail(1));
  assert.ok(recent.includes('auth.register') && !recent.includes(email) && !recent.includes(fields.password));
  assert.equal(valid.body.user.authorized, false);
  assert.equal(valid.body.user.role, 'user');
  assert.equal(valid.body.meta, undefined);
});

test('原生邮件接口收到回跳地址及昵称，重发指向同一确认页', async () => {
  const email = 'wire@example.test';
  calls.length = 0;
  const reg = await req('POST', '/api/auth/register', { email, displayName: 'A Shop', password: require('crypto').randomUUID() });
  assert.equal(reg.status, 200);
  assert.equal(reg.body.mailStatus, 'accepted');
  const resent = await req('POST', '/api/auth/email/resend', { email });
  assert.equal(resent.status, 200);
  for (const path of ['/auth/v1/signup', '/auth/v1/resend']) {
    const call = calls.find(c => c.path === path);
    assert.ok(call);
    const target = new URLSearchParams(call.query).get('redirect_to');
    assert.equal(target, require('./supabase-auth').config().signupRedirect);
    if (path.endsWith('signup')) assert.equal(call.body.data.display_name, 'A Shop');
  }
});

test('新邮箱未确认前不改变旧账号档案、开通信息或对外返回它；确认后才合并', async () => {
  const email = 'migration@example.test';
  const prior = { username: 'migration', email, displayName: 'Prior', plan: 'pro', role: 'user', authorized: true };
  writeUsers([...usersFile(), prior]);
  const r = await req('POST', '/api/auth/register', { email, password: require('crypto').randomUUID() });
  assert.equal(r.status, 200);
  assert.equal(r.body.verificationRequired, true);
  assert.equal(r.body.user.authorized, false);
  assert.equal(r.body.user.plan, 'starter');
  assert.deepEqual(usersFile().find(u => u.email === email), prior);
  confirm(email);
  const info = await req('POST', '/api/auth/supabase/exchange', { accessToken: issueToken(email).access_token });
  assert.equal(info.status, 200);
  assert.equal(info.body.emailVerified, true);
  const merged = usersFile().filter(u => u.email === email);
  assert.equal(merged.length, 1);
  assert.equal(merged[0].username, prior.username);
  assert.equal(merged[0].plan, prior.plan);
  assert.equal(merged[0].authorized, true);
  assert.equal(merged[0].authProvider, 'supabase');
});

test('邮箱确认须有服务端确认时间；缺失时不能返回已验证', async () => {
  const email = 'waiting@example.test';
  createAccount(email, require('crypto').randomUUID(), false);
  const res = await req('POST', '/api/auth/supabase/exchange', { accessToken: issueToken(email).access_token });
  assert.equal(res.status, 403);
  assert.equal(res.body.code, 'EMAIL_NOT_VERIFIED');
  assert.equal(res.body.emailVerified, undefined);
  assert.ok(!usersFile().some(u => u.email === email && u.emailVerified));
});

test('独立账号服务限流、停机或响应损坏，重发与找回均不得报已发信', async t => {
  const original = global.fetch;
  let status = 429;
  t.mock.method(global, 'fetch', (url, opts) => {
    if (String(url).startsWith(base + '/auth/v1/')) {
      return Promise.resolve(new Response(status === 200 ? '<html>Unavailable</html>' : '{"message":"upstream detail"}', { status }));
    }
    return original(url, opts);
  });
  for (status of [429, 503, 200]) for (const path of ['email/resend', 'password-reset/request']) {
    const r = await req('POST', '/api/auth/' + path, { email: 'resend@example.test' });
    assert.equal(r.status, status === 429 ? 429 : 503);
    assert.equal(r.body.ok, false);
    assert.ok(!r.body.delivered);
    assert.ok(!JSON.stringify(r.body).includes('upstream detail'));
  }
});

test('独立账号服务直返会话时不多发验证邮件、不下发身份服务凭据、不自动开通', async t => {
  const email = 'instant@example.test';
  const original = global.fetch;
  t.mock.method(global, 'fetch', (url, opts) => {
    if (String(url).startsWith(base + '/auth/v1/signup')) {
      const user = createAccount(email, require('crypto').randomUUID(), true);
      return Promise.resolve(Response.json({ ...issueToken(email), user }));
    }
    return original(url, opts);
  });
  const r = await req('POST', '/api/auth/register', { email, password: require('crypto').randomUUID() });
  assert.equal(r.status, 200);
  assert.equal(r.body.user.authorized, false);
  assert.equal(r.body.verificationRequired, false);
  assert.equal(r.body.delivered, false);
  assert.equal(r.body.accepted, false);
  assert.equal(r.body.mailStatus, 'not_required');
  assert.ok(!/access_token|refresh_token|accessToken|refreshToken/.test(JSON.stringify(r.body)));
});

test('配置指定管理员邮箱：已确认后把既有本地账号提升为平台管理员', async () => {
  const email = 'owner-bootstrap@example.test';
  const prior = { username: email, email, displayName: 'Owner', plan: 'starter', role: 'user', authorized: false };
  writeUsers([...usersFile(), prior]);
  process.env.OPC_BOOTSTRAP_ADMIN_EMAIL = email;
  try {
    createAccount(email, 'bootstrap-pass-1', true);
    const login = await req('POST', '/api/auth/login', { email, password: 'bootstrap-pass-1' });
    assert.equal(login.status, 200);
    assert.equal(login.body.user.role, 'superadmin');
    assert.equal(login.body.user.plan, 'platform-owner');
    assert.equal(login.body.user.authorized, true);
    const saved = usersFile().filter(u => u.email === email);
    assert.equal(saved.length, 1);
    assert.equal(saved[0].role, 'superadmin');
    const row = saved[0];
    assert.equal(row.plan, 'platform-owner');
  } finally {
    delete process.env.OPC_BOOTSTRAP_ADMIN_EMAIL;
  }
});

test('未绑定独立账号的旧账号不能直接发送找回密码邮件', async () => {
  await boot();
  const email = 'legacy-unbound@example.test';
  writeUsers([...usersFile(), { username: email, email, role: 'user', authorized: true, plan: 'starter', authProvider: 'sso' }]);
  const auth = require('./auth-core');
  const local = await auth.login({ username: 'superadmin', password: process.env.SUPERADMIN_PWD }, '127.0.0.1');
  assert.equal(local.ok, true);
  assert.equal((await req('GET', '/api/auth/session', undefined, local.token)).status, 401);
  const sa = (await req('POST', '/api/auth/login', { email: 'owner-bootstrap@example.test', password: 'bootstrap-pass-1' })).body;
  assert.equal(sa.ok, true);
  const out = await req('POST', '/api/admin/user/reset-password', { username: email }, sa.token);
  assert.equal(out.body.ok, false);
  assert.equal(out.body.code, 'ACCOUNT_MIGRATION_REQUIRED');
});

test('内测名单默认关闭，不接纳门户身份，不把未邀请的外部身份当 GLOBAL 注册', async () => {
  const email = 'not-in-team@example.test';
  const before = calls.length;
  const res = await req('POST', '/api/auth/register', { email, password: 'test-only-123' });
  assert.equal(res.status, 403);
  assert.equal(res.body.code, 'TEAM_ONLY');
  assert.equal(calls.length, before);
  const auth = require('./auth-core');
  const other = createAccount(email, 'test-only-123', true);
  assert.equal(auth.bindSupabaseUser({ supabaseUser: other }).code, 'TEAM_ONLY');
  assert.ok(!usersFile().some(x => x.email === email));
  const portal = usersFile().find(x => x.email === 'legacy-unbound@example.test');
  assert.equal(auth.bindSupabaseUser({ supabaseUser: { ...other, email: portal.email } }).code, 'ACCOUNT_CONFLICT');
  assert.deepEqual(usersFile().find(x => x.email === portal.email), portal);
  assert.equal(auth.ssoLogin({ email: 'new.user@example.com' }).ok, false);
  const sso = auth.ssoLogin({ email: 'separate@example.test' });
  assert.ok(sso.ok);
  assert.equal((await req('GET', '/api/auth/session', undefined, sso.token)).status, 401);
  const guest = await req('POST', '/api/auth/free-login', { email: 'new.user@example.com', password: accounts.get('new.user@example.com').password });
  assert.ok(guest.body.ok && guest.body.token);
  assert.equal(auth.authenticateToken(guest.body.token).authProvider, 'supabase');
  const old = process.env.PUBLIC_BASE_URL;
  try {
    process.env.PUBLIC_BASE_URL = 'https://guixinkeji.cn';
    assert.equal(new URL(require('./supabase-auth').config().resetRedirect).hostname, 'global.guixinkeji.cn');
  } finally { if (!old) delete process.env.PUBLIC_BASE_URL; else process.env.PUBLIC_BASE_URL = old; }
});

test('邮件链接只登录：同浏览器一次性交换、未付费仍受限、不返回上游凭证', async () => {
  const email = 'link@example.test';
  createAccount(email, 'test-only-123', true);
  async function requestLink() {
    const r = await fetch(origin + '/api/auth/email/login-link', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email }) });
    assert.equal(r.status, 200);
    const data = await r.json();
    assert.equal(data.mailStatus, 'accepted');
    assert.equal(data.accepted, true);
    assert.ok(!data.token && !data.delivered);
    const cookie = r.headers.get('set-cookie');
    assert.ok(cookie && /HttpOnly/i.test(cookie) && /Secure/i.test(cookie));
    const otp = calls.findLast(c => c.path === '/auth/v1/otp');
    assert.equal(otp.body.create_user, false);
    assert.equal(otp.body.code_challenge_method.toLowerCase(), 's256');
    assert.equal(new URLSearchParams(otp.query).get('redirect_to'), 'https://global.guixinkeji.cn/auth-callback.html');
    return cookie.split(';')[0];
  }
  async function exchange(cookie) {
    const r = await fetch(origin + '/api/auth/supabase/exchange', { method: 'POST', headers: { 'Content-Type': 'application/json', cookie }, body: JSON.stringify({ code: 'one-time-example' }) });
    return r.json();
  }
  const first = await requestLink();
  assert.equal((await exchange('')).ok, false);
  assert.equal((await exchange(first)).code, 'NOT_AUTHORIZED');
  writeUsers(usersFile().map(x => x.email === email ? { ...x, authorized: true, plan: 'pro' } : x));
  const second = await requestLink();
  const login = await exchange(second);
  assert.ok(login.ok && login.token);
  assert.equal(login.user.plan, 'pro');
  assert.ok(!/access_token|refresh_token|accessToken|refreshToken/.test(JSON.stringify(login)));
  assert.equal((await exchange(second)).ok, false);
  assert.equal((await req('POST', '/api/auth/email/login-link', { email: 'resend@example.test' })).body.code, 'TEAM_ONLY');
});

test('独立身份：无团队名单不对外开放，不可在后台代建本地账号、改写已绑定邮箱或无限期开通', async t => {
  // 另一组隔离访客，不共用前面十次注册的测试配额；保留原限流策略。
  t.mock.method(require('./security-core'), 'clientIp', () => '192.0.2.22');
  const team = process.env.GLOBAL_TEAM_EMAILS;
  const email = 'link@example.test';
  const sa = (await req('POST', '/api/auth/login', { email: 'owner-bootstrap@example.test', password: accounts.get('owner-bootstrap@example.test').password })).body;
  assert.ok(sa.token);
  try {
    delete process.env.GLOBAL_TEAM_EMAILS;
    const cfg = (await req('GET', '/api/config/public')).body.security;
    assert.equal(cfg.registrationMode, 'team');
    assert.equal(cfg.teamConfigured, false);
    const posture = (await req('GET', '/api/admin/security/status', undefined, sa.token)).body.security;
    assert.equal(posture.teamConfigured, false);
    assert.ok(posture.warnings.some(w => w.includes('内测名单')));
    assert.equal((await req('GET', '/api/auth/initial-credentials')).body.available, false);
    const before = calls.length;
    for (const path of ['register', 'email/login-link', 'email/resend', 'password-reset/request']) {
      const res = await req('POST', '/api/auth/' + path, { email, password: 'local-test-only' });
      assert.equal(res.body.code, 'TEAM_ONLY');
    }
    assert.equal(calls.length, before);
    const login = await req('POST', '/api/auth/login', { email, password: accounts.get(email).password });
    assert.equal(login.body.ok, true);
    assert.equal((await req('POST', '/api/admin/users', { username: 'not-global', password: 'test-only-888' }, sa.token)).body.code, 'AUTH_PROVIDER_SUPABASE');
    assert.equal((await req('POST', '/api/admin/user/email', { username: email, email: 'edited@example.test' }, sa.token)).body.code, 'AUTH_PROVIDER_SUPABASE');
    assert.equal((await req('POST', '/api/admin/authorize', { username: email, authorized: true, plan: 'pro' }, sa.token)).body.ok, false);
    assert.ok(!usersFile().some(u => u.username === 'not-global' || u.email === 'edited@example.test'));
  } finally { process.env.GLOBAL_TEAM_EMAILS = team; }
});
