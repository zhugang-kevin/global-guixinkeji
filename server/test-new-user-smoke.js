'use strict';
// Isolated registration journeys: boot the actual HTML script list and talk to a
// fresh loopback server. No browser, real mail, store, portal or paid provider.
require('./test-setup');
require('./test-isolate');
const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createSandbox, makeEvent } = require('./mini-dom');
for (const key of ['OPC_PUBLIC_MODE','OPC_CAPTCHA','OPC_REQUIRE_EMAIL_VERIFIED','OPC_EMAIL_ENDPOINT','OPC_EMAIL_KEY','OPC_EMAIL_FROM','SSO_SECRET','OPC_ADMIN_2FA_REQUIRED']) delete process.env[key];
const { server } = require('./platform-api');
const auth = require('./auth-core');
const security = require('./security-core');
const dir = path.resolve(__dirname, '../app');
const html = fs.readFileSync(path.join(dir, 'index.html'), 'utf8');
const scripts = [...html.matchAll(/<script src="(js\/[\w.-]+\.js)(?:\?[^"]*)?"/g)].map(m => [m[1], fs.readFileSync(path.join(dir, m[1]), 'utf8')]);
const password = 'LocalSample123';
const browsers = [];
process.env.OPC_AUTH_PROVIDER = 'local';
let origin;
test.before(async () => {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  origin = 'http://127.0.0.1:' + server.address().port;
});
test.afterEach(() => {
  process.env.OPC_AUTH_PROVIDER = 'local';
  delete process.env.GLOBAL_TEAM_EMAILS;
  for (const b of browsers.splice(0)) b.w.OPC.realtime.stop();
  for (const key of ['OPC_PUBLIC_MODE','OPC_CAPTCHA','OPC_REQUIRE_EMAIL_VERIFIED','OPC_EMAIL_ENDPOINT','OPC_EMAIL_KEY','OPC_EMAIL_FROM']) delete process.env[key];
});
test.after(() => { server.closeAllConnections(); server.close(); });
async function until(check, what) {
  for (let i = 0; i < 240; i++) {
    if (check()) return;
    await new Promise(r => setTimeout(r, 20));
  }
  assert.fail('未到达：' + what);
}
function page({ hash = '', storage = {}, intercept, publicSite = false, search = '' } = {}) {
  const w = createSandbox(), doc = w.document;
  const hostname = publicSite ? 'global.guixinkeji.cn' : 'local.example.test';
  w.location = { origin: 'https://' + hostname, hostname, protocol: 'https:', search, pathname: '/', hash };
  w.history = { replaceState() { w.location.hash = ''; } };
  Object.assign(w._storage, storage);
  doc.body.innerHTML = html.match(/<body[^>]*>([\s\S]*?)<\/body>/)[1].replace(/<script[\s\S]*?<\/script>/g, '');
  const requests = [];
  w.fetch = async (url, opts) => {
    const route = String(url);
    assert.ok(route.startsWith('/') && !route.startsWith('//'), 'only same-origin paths');
    requests.push(route);
    const reply = intercept && await intercept(route, opts);
    return reply || fetch(origin + route, opts);
  };
  vm.createContext(w);
  for (const [filename, code] of scripts) vm.runInContext(code, w, { filename });
  const get = id => doc.getElementById(id);
  const click = id => { const x = get(id); assert.ok(x, id); x.click(); };
  const tab = name => doc.querySelector('[data-tab="' + name + '"]').click();
  const fill = (id, text) => { const x = get(id); assert.ok(x, id); x.value = text; x.dispatchEvent(makeEvent('input', x)); };
  const p = { w, doc, get, click, tab, fill, requests };
  browsers.push(p);
  return p;
}
async function post(route, data) {
  const r = await fetch(origin + route, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) });
  return r.json();
}
async function register(p, email) {
  p.tab('register');
  await until(() => p.get('reg_user') && !p.get('btn_reg').disabled, '可用的本地注册表单');
  p.fill('reg_user', email);
  p.fill('reg_pwd', password);
  p.click('btn_reg');
}
test('独立注册：等待确认时可体验；刷新仍用链接，不显示旧验证码；回登录免重填邮箱', async t => {
  const mail = require('./supabase-auth');
  process.env.OPC_AUTH_PROVIDER = 'supabase';
  const email = 'preview-link@example.test';
  process.env.GLOBAL_TEAM_EMAILS = email;
  t.mock.method(mail, 'config', () => ({ configured: true }));
  const signup = t.mock.method(mail, 'signUp', async fields => ({
    ok: true, user: { id: 'smoke-link', email: fields.email }, verificationRequired: true,
    verificationNote: '已提交发信请求。'
  }));
  const p = page({ publicSite: true });
  await register(p, email);
  p.click('btn_reg');
  await until(() => p.get('btn_email_resend'), '独立邮箱确认页');
  assert.equal(signup.mock.callCount(), 1);
  assert.ok(!p.get('email_code'));
  const next = page({ publicSite: true, storage: p.w._storage });
  await until(() => next.get('btn_email_resend'), '刷新恢复邮箱确认');
  assert.ok(!next.get('email_code'), '邮件链接用户不应被要求输入数字验证码');
  assert.ok(!next.get('pending_box'));
  assert.doesNotMatch(next.get('auth_body').textContent, /已经发送|已送达/);
  next.click('btn_verify_try');
  assert.ok(next.get('try_title'));
  next.click('try_done');
  assert.equal(next.w.OPC.session.get(), '');
  assert.equal(next.w.OPC.session.verifying(), email);
  next.click('btn_email_back');
  assert.equal(next.get('login_user').value, email);
  assert.equal(next.get('login_pwd').value, '');
  assert.ok(!next.w.OPC.session.verifying());
  assert.ok(!JSON.stringify(next.w._storage).includes(password));
  assert.equal(require('./shopify-jobs').all().length, 0);
});
test('独立认证未就绪：注册和找回均不误导提交，保留体验和恢复入口', async t => {
  process.env.OPC_AUTH_PROVIDER = 'supabase';
  let configured = false;
  t.mock.method(require('./supabase-auth'), 'config', () => ({ configured }));
  const p = page({ publicSite: true });
  p.tab('register');
  await until(() => p.get('btn_reg') || p.get('reg_retry'), '注册加载结果');
  assert.ok(!p.get('btn_reg'));
  assert.ok(p.get('reg_retry'));
  assert.doesNotMatch(p.get('auth_body').textContent, /进入待开通/);
  p.click('btn_try');
  assert.ok(p.get('try_title'));
  p.click('try_done');
  p.tab('reset');
  assert.ok(!p.get('btn_rs_request'));
  assert.ok(p.get('reg_retry'));
  configured = true;
  process.env.GLOBAL_TEAM_EMAILS = 'preview-recovery@example.test';
  p.click('reg_retry');
  await until(() => p.get('btn_rs_request'), '账号服务恢复');
  p.tab('register');
  await until(() => p.get('btn_reg'), '恢复可注册');
  assert.equal(p.requests.filter(r => /\/api\/auth\//.test(r)).length, 0);
});
test('独立确认页：确认成功后只清除当前待验证邮箱，回登录或直接打开免登录体验', async () => {
  const w = createSandbox(), doc = w.document, email = 'after-confirm@example.test';
  const callback = fs.readFileSync(path.join(dir, 'auth-callback.html'), 'utf8');
  const client = fs.readFileSync(path.join(dir, 'js/auth-callback.js'), 'utf8');
  doc.body.innerHTML = callback.match(/<body[^>]*>([\s\S]*?)<\/body>/)[1].replace(/<script[\s\S]*?<\/script>/g, '');
  w._storage.opc_verifying = email;
  w._storage.opc_verify_kind = 'link';
  w.location = { pathname: '/auth-callback.html', hash: '#type=signup&access_token=fixture', search: '' };
  w.history = { replaceState() { w.location.hash = ''; } };
  w.URLSearchParams = URLSearchParams;
  w.fetch = async (url, init) => {
    assert.equal(url, '/api/auth/supabase/exchange');
    assert.equal(init.method, 'POST');
    assert.equal(w.location.hash, '');
    return Response.json({ ok: true, emailVerified: true, user: { email, authorized: false } });
  };
  vm.createContext(w);
  vm.runInContext(client, w);
  await until(() => doc.getElementById('result').textContent.includes('已验证'), '确认成功');
  assert.ok(!w._storage.opc_verifying);
  assert.ok(!w._storage.opc_verify_kind);
  assert.ok(!w._storage.opc_token);
  assert.equal(doc.getElementById('callback_try').getAttribute('href'), '/#experience');
});
test('official site: standalone login and registration stay on site without a mail gateway', async () => {
  process.env.OPC_PUBLIC_MODE = '1';
  process.env.OPC_EMAIL_ENDPOINT = '';
  process.env.OPC_EMAIL_KEY = '';
  process.env.OPC_EMAIL_FROM = '';
  const p = page({ publicSite: true });
  p.tab('register');
  await until(() => p.get('btn_reg') && p.get('reg_user') && p.get('reg_pwd'), '外贸站注册表单');
  assert.ok(!p.get('portal_register'), '注册不再跳门户');
  await until(() => p.get('reg_note') && /邮箱验证暂未开启/.test(p.get('reg_note').textContent), '未开邮箱提示');
  await until(() => p.get('reg_captcha_img') && (p.get('reg_captcha_img').innerHTML || '').length > 0, '人机验证');
  p.tab('login');
  assert.ok(!p.get('portal_login'), '登录页不再跳转 guixinkeji.cn');
  assert.ok(p.get('login_pwd'), '独立登录表单默认可见');
  assert.ok(p.get('login_user'), '账号输入框默认可见');
  assert.ok(!p.doc.querySelector('details #login_pwd'), '独立登录不在折叠区');
  assert.ok(p.get('exp_copy') && p.get('exp_margin') && p.get('exp_photo') && p.get('exp_explore'), '公开体验区四个入口可见');
  p.tab('reset');
  assert.ok(!p.get('portal_reset'), '找回密码不再跳转 guixinkeji.cn');
  await until(() => p.get('rs_email') && p.get('btn_rs_request'), '站内找回密码表单');
  assert.ok(p.get('rs_pwd') && !p.doc.querySelector('details #rs_pwd'));
});
test('official site registration form shows a retry instead of jumping to the portal when config is unavailable', async () => {
  const p = page({ publicSite: true, intercept: r => r === '/api/config/public' ? new Response('{}', { status: 503 }) : null });
  p.tab('register');
  await until(() => p.get('reg_retry'), '重试按钮');
  assert.ok(!p.get('portal_register'));
  assert.ok(!p.get('btn_reg'));
  assert.ok(p.get('btn_try'));
  p.click('btn_try');
  assert.ok(p.get('try_result'));
});
test('registration config failure: a visible retry replaces a dead form; no premature submit', async () => {
  let offline = true;
  const p = page({ intercept: route => route === '/api/config/public' && offline ? new Response('{}', { status: 503 }) : null });
  p.tab('register');
  await until(() => p.get('reg_retry'), '重试按钮');
  assert.ok(!p.get('btn_reg'));
  offline = false;
  p.click('reg_retry');
  await until(() => p.get('btn_reg'), '恢复注册');
  assert.ok(!p.requests.includes('/api/auth/register'));
});
test('portal return opens a working read-only experience: content, search, article, checks and USD margin without a store or model', async () => {
  const p = page({ hash: '#experience', publicSite: true });
  await until(() => p.get('try_title'), '新账号体验');
  assert.match(p.get('try_result').textContent, /博客/);
  assert.match(p.get('try_result').textContent, /搜索/);
  assert.match(p.get('try_result').textContent, /未发布/);
  const original = p.get('try_title').value;
  p.click('try_next');
  assert.notEqual(p.get('try_title').value, original);
  p.fill('try_price', '30');
  p.fill('try_cost', '18');
  assert.match(p.get('try_value').textContent, /12\.00/);
  p.fill('try_cost', '31');
  assert.match(p.get('try_value').textContent, /-1\.00/);
  p.fill('try_cost', '');
  assert.doesNotMatch(p.get('try_value').textContent, /30\.00/);
  p.fill('try_title', 'X');
  assert.match(p.get('try_checks').textContent, /标题/);
  assert.equal(p.w.OPC.session.get(), '');
  assert.deepEqual(p.requests.filter(r => !['/health','/api/config/public'].includes(r)), []);
  assert.equal(require('./listing-core').list('*').length, 0);
  assert.equal(require('./shopify-jobs').all().length, 0);
});
test('fresh email: duplicate click saves once, access before activation is a preview, not a paid account', async () => {
  const p = page();
  const email = 'new-local@example.test';
  await register(p, email);
  p.click('btn_reg');
  await until(() => p.get('pending_box'), '待开通');
  assert.equal(p.requests.filter(r => r === '/api/auth/register').length, 1);
  assert.ok(p.get('try_title'));
  assert.equal(p.w.OPC.session.get(), '');
  assert.equal((await post('/api/auth/login', { email, password })).code, 'NOT_AUTHORIZED');
  const login = page();
  login.fill('login_user', email);
  login.fill('login_pwd', password);
  login.click('btn_login');
  await until(() => login.get('pending_box'), '未开通的回访账号');
  assert.ok(login.get('pending_try'));
  assert.equal(login.w.OPC.session.get(), '');
  assert.ok(!JSON.stringify(login.w._storage).includes(password));
});
test('concurrent independent signups are retained and the same email can only be created once', async () => {
  const emails = ['parallel-a@example.test','parallel-b@example.test','PARALLEL-A@example.test'];
  const replies = await Promise.all(emails.map(email => auth.registerUser({ email, password })));
  assert.equal(replies.filter(r => r.ok).length, 2);
  assert.equal(replies.filter(r => r.code === 'EXISTS').length, 1);
  assert.equal(auth.loadUsers().filter(u => /^parallel-/.test(u.email || '')).length, 2);
  assert.equal((await auth.registerUser({ username: 'separate', email: 'bad', password })).ok, false);
});
test('email verification survives reload, failed delivery is not a false success, then verification opens preview', async () => {
  process.env.OPC_REQUIRE_EMAIL_VERIFIED = '1';
  process.env.OPC_EMAIL_ENDPOINT = 'https://mail.invalid';
  process.env.OPC_EMAIL_KEY = 'smoke-only';
  process.env.OPC_EMAIL_FROM = 'no-reply@example.test';
  const original = security.sendEmail;
  let received, count = 0;
  security.sendEmail = async envelope => {
    if (++count === 1) return { ok: false, msg: '模拟邮件未发出' };
    received = envelope.text.match(/\d{6}/)[0];
    return { ok: true };
  };
  try {
    const p = page();
    const email = 'verify@example.test';
    await register(p, email);
    await until(() => p.get('email_code'), '验证步骤');
    assert.match(p.get('auth_body').textContent, /未发出/);
    assert.ok(!p.get('reg_pwd') || !p.get('reg_pwd').value);
    const next = page({ storage: p.w._storage });
    assert.ok(next.get('email_code'), '刷新后没有跳过验证');
    assert.ok(!next.get('pending_box'));
    assert.equal((await post('/api/auth/login', { email, password })).code, 'EMAIL_NOT_VERIFIED');
    next.click('btn_email_resend');
    await until(() => received && !next.get('btn_email_resend').disabled, '本地模拟寄送');
    next.fill('email_code', received);
    next.click('btn_email_verify');
    await until(() => next.get('try_title'), '验证后可体验');
    assert.equal(next.w.OPC.session.get(), '');
    assert.equal(next.w.OPC.session.pending(), email);
    assert.ok(!JSON.stringify(next.w._storage).includes(password));
  } finally { security.sendEmail = original; }
});
test('customer entry: register URL opens register tab and pending page lists three plans', async () => {
  const entry = fs.readFileSync(path.join(dir, 'register.html'), 'utf8');
  assert.match(entry, /location\.replace\('\/\?tab=register'\)/);
  const p = page({ search: '?tab=register', publicSite: true });
  await until(() => p.get('btn_reg') && p.get('reg_user'), '注册页直达');
  assert.ok(p.doc.querySelector('[data-tab="register"]').classList.contains('active'), '注册标签处于选中状态');
  const cfg = await (await fetch(origin + '/api/config/public')).json();
  assert.ok(Array.isArray(cfg.plans) && cfg.plans.length === 3, '公开配置返回三档套餐');
  const pending = page({ storage: { opc_pending: 'new-customer@example.test' }, publicSite: true });
  await until(() => pending.doc.querySelectorAll('#pending_price .plan-card').length === 3, '等待开通页显示三档套餐');
  assert.match(pending.get('pending_price').textContent, /启航版|成长版|旗舰版/);
  assert.match(pending.get('pending_price').textContent, /在线工单/);
  assert.match(pending.get('pending_price').textContent, /一次上线实施/);
  assert.match(pending.get('pending_price').textContent, /阶段复盘/);
});
test('activated account with an empty store enters the dashboard, logs out visibly and logs back in', async () => {
  const email = 'returning@example.test';
  await auth.registerUser({ email, password });
  // Provision this fixture after signup, like the existing admin operation.
  const admin = await post('/api/auth/login', { username: 'superadmin', password: process.env.SUPERADMIN_PWD });
  assert.equal(auth.authorizeUser(admin.token, { username: email, authorized: true, months: 1 }).ok, true);
  const p = page();
  for (let attempt = 0; attempt < 2; attempt++) {
    p.fill('login_user', email);
    p.fill('login_pwd', password);
    p.click('btn_login');
    await until(() => p.get('dash_next_title')?.textContent === '开通店铺', '首个店铺引导');
    assert.equal(p.get('page_title').textContent, '仪表盘');
    assert.equal(p.get('app').classList.contains('hidden'), false);
    assert.equal(p.get('auth').classList.contains('hidden'), true);
    assert.ok(p.get('dash_try'));
    p.click('dash_try');
    assert.ok(p.get('try_title'));
    p.click('try_done');
    p.click('btn_logout_top');
    await until(() => !p.w.OPC.session.get(), '退出');
    assert.equal(p.get('auth').classList.contains('hidden'), false, '退出后登录区必须可见，不能只检查按钮存在');
    assert.ok(!p.get('dash_next_title'), '退出后清除上个工作台的内容');
    assert.equal(p.get('login_pwd').value, '');
  }
});

test('public preview: close lands on an experience home, not a second sign-in; cost and time estimates use live formulas', async () => {
  const p = page({ hash: '#experience', publicSite: true });
  p.fill('try_tasks', '10');
  p.fill('try_manual', '20');
  p.fill('try_assisted', '8');
  p.fill('try_hourly', '15');
  p.fill('try_tools', '3');
  assert.match(p.get('try_saving').textContent, /2\.00 小时/);
  assert.match(p.get('try_saving').textContent, /27\.00/);
  p.fill('try_tools', '33');
  assert.match(p.get('try_saving').textContent, /-3\.00/);
  p.fill('try_tasks', '');
  assert.doesNotMatch(p.get('try_saving').textContent, /USD/);
  p.click('try_done');
  assert.ok(!p.get('login_pwd'));
  assert.ok(p.get('experience_login'));
  assert.ok(!p.get('experience_portal'), '体验区不再跳转 guixinkeji.cn 门户');
  p.click('btn_try');
  assert.ok(p.get('try_title'));
  assert.equal(p.w.OPC.session.get(), '');
  await until(() => p.requests.includes('/api/config/public'), '品牌与注册配置');
  assert.equal(p.requests.filter(x => x === '/api/config/public').length, 1);
});
test('preview preflights a merchant photo locally without attributing sample text to it or transmitting the image', async () => {
  const p = page();
  p.click('btn_try');
  const input = p.get('try_file');
  const before = p.get('try_result').textContent;
  function select(file) {
    input.files = [file];
    input.dispatchEvent(makeEvent('change', input));
  }
  select({ type: 'text/plain', size: 10 });
  await until(() => /JPG/.test(p.get('try_image').textContent), '格式错误');
  let closed = 0;
  const create = p.doc.createElement.bind(p.doc);
  p.doc.createElement = tag => tag === 'canvas' ? {
    getContext: () => ({ fillRect() {}, drawImage() {} }),
    toDataURL: () => 'data:image/jpeg;base64,YQ=='
  } : create(tag);
  p.w.createImageBitmap = async file => ({ width: file.width, height: file.height, close() { closed++; } });
  select({ type: 'image/png', size: 200, width: 150, height: 120 });
  await until(() => /480/.test(p.get('try_image').textContent), '低清图反馈');
  select({ type: 'image/jpeg', size: 10240, width: 4096, height: 3000 });
  await until(() => /1600 × 1600/.test(p.get('try_image').textContent), '压缩尺寸');
  assert.equal(closed, 2);
  assert.equal(p.get('try_result').textContent, before);
  assert.ok(p.get('try_image').querySelector('img'));
  assert.deepEqual(p.requests.filter(r => !['/health','/api/config/public'].includes(r)), []);
  assert.equal(JSON.stringify([p.w._storage, p.w._ls]).includes('data:image'), false);
});
test('local validation, duplicate email recovery and switching back to a new challenge do not create a second user', async () => {
  const email = 'twice@example.test';
  assert.ok((await auth.registerUser({ email, password })).ok);
  const p = page();
  p.tab('register');
  await until(() => p.get('reg_user'), '本地注册');
  p.fill('reg_user', email);
  p.fill('reg_pwd', '123');
  p.click('btn_reg');
  assert.match(p.get('reg_msg').textContent, /密码/);
  assert.ok(!p.requests.includes('/api/auth/register'));
  p.fill('reg_pwd', password);
  p.click('btn_reg');
  await until(() => p.get('reg_login'), '已有账号的登录引导');
  p.click('reg_login');
  assert.equal(p.get('login_user').value, email);
  assert.equal(p.get('login_pwd').value, '');
  assert.equal(auth.loadUsers().filter(u => u.email === email).length, 1);
  process.env.OPC_CAPTCHA = '1';
  let finishFirst, request = 0;
  const w = page({ intercept: route => {
    if (route !== '/api/auth/captcha') return;
    if (++request === 1) return new Promise(resolve => { finishFirst = resolve; });
    return Response.json({ id: 'fixture-' + request, svg: '<svg><title>当前题目 ' + request + '</title></svg>' });
  } });
  w.tab('register');
  await until(() => finishFirst, '首次请求');
  w.tab('login');
  w.tab('register');
  await until(() => /当前题目 2/.test(w.get('reg_captcha_img').textContent), '重建人机验证');
  finishFirst(Response.json({ id: 'old-fixture', svg: '<svg><title>已过期</title></svg>' }));
  await new Promise(resolve => setImmediate(resolve));
  assert.match(w.get('reg_captcha_img').textContent, /当前题目 2/);
  w.tab('login');
  w.tab('register');
  await until(() => /当前题目 3/.test(w.get('reg_captcha_img').textContent), '不沿用旧题目');
});
test('platform account lands on the platform backend only, and slow health cannot bring the login layer back', async () => {
  let release;
  const first = new Promise(resolve => { release = resolve; });
  let probes = 0;
  const p = page({ intercept: route => route === '/health' && ++probes === 1 ? first : null });
  p.fill('login_user', 'superadmin');
  p.fill('login_pwd', process.env.SUPERADMIN_PWD);
  p.click('btn_login');
  await until(() => !!p.w.OPC.session.get() && !!p.get('admin_users'), '登录平台管理后台');
  assert.equal(p.get('page_title').textContent, '平台管理');
  assert.ok(p.doc.querySelector('[data-view="admin"]'), '平台账号导航包含平台管理');
  assert.ok(!p.doc.querySelector('[data-view="dash"]'), '平台账号导航不混入商家视图');
  assert.ok(!p.doc.querySelector('[data-view="listings"]'), '平台账号导航不混入商家商品视图');
  release(Response.json({ ok: true }));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(p.get('auth').classList.contains('hidden'), true);
  assert.equal(p.get('app').classList.contains('hidden'), false);
  p.click('btn_logout_top');
  await until(() => !p.w.OPC.session.get(), '账号退出');
});

test('内测注册与邮件登录提示明确；只发送邮箱、不自动注册、不影响密码输入', async t => {
  process.env.OPC_AUTH_PROVIDER = 'supabase';
  process.env.GLOBAL_TEAM_EMAILS = 'link@example.test';
  t.mock.method(require('./supabase-auth'), 'config', () => ({ configured: true }));
  let sent;
  const p = page({ publicSite: true, intercept: (route, opts) => {
    if (route !== '/api/auth/email/login-link') return;
    sent = JSON.parse(opts.body);
    return Response.json({ ok: true, mailStatus: 'accepted', note: '请在同一浏览器打开链接' });
  } });
  p.tab('register');
  await until(() => p.get('reg_user'), '内测注册');
  assert.match(p.get('auth_body').textContent, /仅限.*内测/);
  p.tab('login');
  p.fill('login_user', 'link@example.test');
  p.fill('login_pwd', password);
  p.click('btn_login_link');
  await until(() => sent && /同一浏览器/.test(p.get('login_msg').textContent), '链接登录');
  assert.deepEqual(sent, { email: 'link@example.test' });
  assert.equal(p.get('login_pwd').value, password);
  assert.equal(p.w.OPC.session.get(), '');
});

test('窄屏拼图：逻辑坐标与显示同步，第二指针与过期事件不改变当前题目', async () => {
  process.env.OPC_CAPTCHA = '1';
  const p = page({ intercept: route => route === '/api/auth/captcha' ? Response.json({
    id: 'fixture-slider', kind: 'slider', width: 280, height: 140, pieceTop: 48,
    pieceSize: 52, maxX: 216, bg: '<svg></svg>', piece: '<svg></svg>'
  }) : undefined });
  p.tab('register');
  await until(() => p.get('reg_slide_piece'), '拼图');
  const stage = p.doc.querySelector('.slide-stage'), piece = p.get('reg_slide_piece'), range = p.get('reg_slide_range');
  stage.getBoundingClientRect = () => ({ width: 140 });
  let released = null;
  piece.setPointerCapture = () => {};
  piece.releasePointerCapture = id => { released = id; };
  piece.onpointerdown({ pointerId: 2, clientX: 0 });
  piece.onpointermove({ pointerId: 3, clientX: 30 });
  assert.equal(Number(range.value), 0);
  piece.onpointermove({ pointerId: 2, clientX: 70 });
  assert.equal(Number(range.value), 140);
  assert.equal(piece.style.left, '50%');
  piece.onpointerup({ pointerId: 2 });
  assert.equal(released, 2);
  range.value = '70'; range.oninput();
  assert.equal(piece.style.left, '25%');
  p.tab('login'); p.tab('register');
  await until(() => p.get('reg_slide_piece') && p.get('reg_slide_piece') !== piece, '新题');
  range.value = '99'; range.oninput();
  assert.equal(piece.style.left, '25%');
  assert.equal(Number(p.get('reg_slide_range').value), 0);
});

test('登录链接回跳：清除地址栏、只保存 GLOBAL 会话，未开通或失败不能进入工作台', async () => {
  for (const status of [200, 403, 401]) {
    const w = createSandbox();
    w.document.body.innerHTML = '<div id="result"></div>';
    w.location = { pathname: '/auth-callback.html', search: '?code=single-use', hash: '', replace(path) { this.to = path; } };
    w.history = { replaceState() { w.location.search = ''; } };
    w.URLSearchParams = URLSearchParams;
    let sent;
    w.fetch = async (route, o) => {
      assert.equal(route, '/api/auth/supabase/exchange');
      assert.equal(w.location.search, '');
      sent = JSON.parse(o.body);
      const user = { email: 'sample@example.test' };
      return Response.json(status === 200 ? { ok: true, user, token: 'local-only' } :
        status === 403 ? { ok: false, code: 'NOT_AUTHORIZED', user } : { ok: false, msg: '已过期' }, { status });
    };
    vm.runInNewContext(fs.readFileSync(path.join(dir, 'js/auth-callback.js'), 'utf8'), w);
    await until(() => w.location.to || /过期|开通/.test(w.document.getElementById('result').textContent), '回跳状态');
    assert.deepEqual(sent, { code: 'single-use' });
    assert.equal(w._storage.opc_token || '', status === 200 ? 'local-only' : '');
    assert.equal(w.location.to || '', status === 200 ? '/' : '');
  }
});

test('账号网关已配置但没有内测名单：保留密码登录，访客直接体验，无发信按钮', async t => {
  process.env.OPC_AUTH_PROVIDER = 'supabase';
  delete process.env.GLOBAL_TEAM_EMAILS;
  delete process.env.OPC_BOOTSTRAP_ADMIN_EMAIL;
  t.mock.method(require('./supabase-auth'), 'config', () => ({ configured: true }));
  const p = page({ publicSite: true });
  p.tab('register');
  await until(() => p.get('reg_retry'), '内测未开放提示');
  assert.match(p.get('auth_body').textContent, /内测名单/);
  assert.ok(!p.get('btn_reg'));
  p.tab('login');
  assert.ok(p.get('btn_login') && !p.get('btn_login_link'));
  p.click('btn_try');
  await until(() => p.get('try_title'), '免登录试用');
  assert.ok(!p.w.OPC.session.get());
});
