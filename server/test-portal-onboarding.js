'use strict';
// Full workspace only: run the portal's real pages/scripts with isolated form,
// identity HTTP, and human-verification fixtures. Never contact an outside host.
require('./test-setup');
require('./test-isolate');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { createSandbox, makeEvent, Element } = require('./mini-dom');
if (!Element.prototype.replaceChildren) Element.prototype.replaceChildren = function (...nodes) {
  this.innerHTML = '';
  for (const node of nodes) this.appendChild(node);
};
const portal = path.resolve(__dirname, '../../www.guixinkeji.cn');
const portalScript = path.join(portal, 'assets/js/auth.js');
const hasPortal = fs.existsSync(portalScript);
const portalTest = hasPortal ? test : test.skip;
const authScript = hasPortal ? fs.readFileSync(portalScript, 'utf8') : '';
const preview = 'https://global.guixinkeji.cn/#experience';
const nextTurn = () => new Promise(resolve => setImmediate(resolve));
const guest = { email: 'fresh@example.test', name: '新商家', entitlements: { global: false }, mustChangePassword: false };

function mount(page, { search = '?from=global', user = guest, respond } = {}) {
  const source = fs.readFileSync(path.join(portal, page + '.html'), 'utf8');
  const w = createSandbox(), doc = w.document, requests = [];
  w.location = { href: '/' + page + '.html' + search, pathname: '/' + page + '.html', search };
  w.history = { replaceState(_state, _title, href) { w.location.href = href; w.location.search = ''; } };
  w.setInterval = () => 1;
  w.addEventListener = () => {};
  w.removeEventListener = () => {};
  doc.body.innerHTML = source.match(/<body[^>]*>([\s\S]*?)<\/body>/)[1].replace(/<script[\s\S]*?<\/script>/g, '');
  const get = id => doc.getElementById(id);
  const form = get(page + 'Form');
  if (form) {
    for (const name of ['name', 'email', 'password', 'confirm']) if (get(name)) form[name] = get(name);
    form.email.value = guest.email;
    if (form.password) form.password.value = 'Example12345';
    if (page === 'register') {
      form.name.value = guest.name;
      form.confirm.value = form.password.value;
      get('agree').checked = true;
    }
  }
  w.fetch = async (route, opts) => {
    requests.push(route);
    if (route === '/api/captcha') return Response.json({ id: 'human-fixture', bg: '', pieceBg: '' });
    if (respond) {
      const result = await respond(route, opts);
      if (result) return result;
    }
    if (route === '/api/register' || route === '/api/login') return Response.json({ ok: true, user });
    if (route === '/api/portal') return Response.json({ ok: true, user, sites: [
      { key: 'global', url: 'https://global.guixinkeji.cn/', name: '外贸系统', tags: [], domain: 'global.guixinkeji.cn' }
    ] });
    if (route === '/api/sso/ticket') return Response.json({ ok: true, ticket: 'fixture' });
    return Response.json({});
  };
  vm.createContext(w);
  vm.runInContext(authScript, w, { filename: 'portal-auth.js' });
  if (form) {
    const inline = source.match(/<script>\s*(GXAuth\.bindForm[\s\S]*?)<\/script>/);
    assert.ok(inline);
    vm.runInContext(inline[1], w, { filename: page + '.html' });
  }
  const submit = () => form.dispatchEvent(makeEvent('submit', form));
  const completeHumanStep = () => {
    // Form contract only. This fixture never solves or submits a real captcha.
    doc.querySelector('[data-captcha]')._captcha = {
      id: 'human-fixture', x: 4, value: () => ({ captchaId: 'human-fixture', captchaX: 4 }), load() {}, fail() {}
    };
  };
  return { w, doc, get, requests, submit, completeHumanStep, form };
}

portalTest('from global: register only once, respect agreement and human step, then go to preview without personal data', async () => {
  const p = mount('register');
  await nextTurn();
  assert.equal(p.doc.querySelector('.auth-links a').getAttribute('href'), '/login.html?from=global');
  p.submit();
  await nextTurn();
  assert.match(p.doc.querySelector('.alert').textContent, /滑块|拼图/);
  p.completeHumanStep();
  p.get('agree').checked = false;
  p.submit();
  await nextTurn();
  assert.match(p.doc.querySelector('.alert').textContent, /协议/);
  assert.ok(!p.requests.includes('/api/register'));
  p.get('agree').checked = true;
  p.submit();
  p.submit();
  await nextTurn();
  assert.equal(p.requests.filter(r => r === '/api/register').length, 1);
  assert.equal(p.w.location.href, preview);
});
portalTest('returning user: global access and password gate go via portal; other portal entry points still work', async () => {
  for (const [page, search, user, target] of [
    ['register', '', guest, 'portal.html'],
    ['login', '?next=account.html', guest, 'account.html'],
    ['login', '?from=global', guest, preview],
    ['login', '?from=global', { ...guest, entitlements: { global: true } }, 'portal.html?from=global'],
    ['register', '?from=global', { ...guest, entitlements: { global: true } }, 'portal.html?from=global'],
    ['login', '?from=global', { ...guest, mustChangePassword: true }, 'portal.html?from=global']
  ]) {
    const p = mount(page, { search, user });
    await nextTurn();
    p.completeHumanStep();
    p.submit();
    await nextTurn();
    assert.equal(p.w.location.href, target, page + search);
    assert.ok(!p.requests.includes('/api/sso/ticket'));
  }
});
portalTest('registration: malformed success, duplicate email and network failure do not navigate; retry succeeds', async () => {
  let call = 0;
  const p = mount('register', { respond: route => {
    if (route !== '/api/register') return;
    if (++call === 1) return Response.json({});
    if (call === 2) return Response.json({ error: '这个邮箱已经注册过了' }, { status: 409 });
    if (call === 3) throw Error('Offline fixture');
    if (call === 4) return Response.json({ ok: true, user: {} });
  } });
  await nextTurn();
  for (let i = 0; i < 4; i++) {
    p.completeHumanStep();
    p.submit();
    await nextTurn();
    assert.equal(p.w.location.href, '/register.html?from=global');
    assert.ok(p.doc.querySelector('.alert').textContent);
    assert.doesNotMatch(p.doc.querySelector('.alert').textContent, /客户台账/);
    assert.equal(p.form.querySelector('button[type="submit"]').disabled, false);
  }
  p.completeHumanStep();
  p.submit();
  await nextTurn();
  assert.equal(p.w.location.href, preview);
});
portalTest('portal links keep the global origin through password recovery and registration', async () => {
  const p = mount('login');
  const links = page => page.doc.querySelectorAll('.auth-links a').map(a => a.getAttribute('href'));
  assert.deepEqual(links(p), ['/forgot.html?from=global', '/register.html?from=global']);
  const forgot = mount('forgot');
  assert.deepEqual(links(forgot), ['/login.html?from=global', '/register.html?from=global']);
});
portalTest('portal: guest gets sample only; entitled member takes existing ticket flow once and only from global', async () => {
  const p = mount('portal');
  await nextTurn();
  const card = p.get('siteGrid').querySelector('a');
  assert.equal(card.href, preview);
  assert.match(card.textContent, /体验/);
  assert.ok(!p.requests.includes('/api/sso/ticket'));
  const user = { ...guest, entitlements: { global: true } };
  const standard = mount('portal', { search: '', user });
  await nextTurn();
  assert.ok(!standard.requests.includes('/api/sso/ticket'));
  const gate = mount('portal', { user: { ...user, mustChangePassword: true } });
  gate.get('pwdGate').scrollIntoView = () => {};
  await nextTurn();
  gate.get('siteGrid').querySelector('a').click();
  assert.equal(gate.get('pwdGate').hidden, false);
  assert.ok(!gate.requests.includes('/api/sso/ticket'));
  const member = mount('portal', { user });
  await nextTurn();
  assert.equal(member.requests.filter(r => r === '/api/sso/ticket').length, 1);
  assert.equal(member.w.location.href, 'https://global.guixinkeji.cn/?ticket=fixture');
});

portalTest('isolated identity HTTP: create a brand new account from the portal form, verify access, duplicate and return login', async t => {
  const file = path.resolve(__dirname, '../../../apps/identity/server.js');
  const dataDir = path.join(process.env.OPC_DATA_DIR, 'identity');
  const context = vm.createContext({
    require: require('node:module').createRequire(file), __dirname: path.dirname(file),
    process: { env: { HOST: '127.0.0.1', PORT: '0', DATA_DIR: dataDir, STATIC_ROOT: portal } },
    console: { log() {}, error: console.error }, Buffer, URL, URLSearchParams,
    setInterval: () => ({ unref() {} }), setTimeout, clearTimeout
  });
  // The identity process is contained in this test VM. Substitute only the
  // test widget contract, never set an environment switch in the shipped app.
  vm.runInContext(fs.readFileSync(file, 'utf8'), context, { filename: file });
  const server = vm.runInContext('server', context);
  t.after(() => { server.closeAllConnections(); server.close(); });
  context.checkCaptcha = (id, position) => id === 'human-fixture' && position === 4;
  if (!server.listening) await require('node:events').once(server, 'listening');
  const origin = 'http://127.0.0.1:' + server.address().port;
  let cookie = '';
  const respond = async (route, opts = {}) => {
    assert.ok(['/api/register','/api/login','/api/logout','/api/portal','/api/sso/ticket'].includes(route));
    const r = await fetch(origin + route, { ...opts, redirect: 'error', headers: { ...opts.headers, Cookie: cookie } });
    if (r.headers.has('set-cookie')) cookie = r.headers.get('set-cookie').split(';')[0];
    return r;
  };
  const post = body => ({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const visit = async (page, expectPreview) => {
    const p = mount(page, { respond });
    await nextTurn();
    p.completeHumanStep();
    p.submit();
    const submit = p.form.querySelector('button[type="submit"]');
    for (let i = 0; i < 150 && submit.disabled; i++) await new Promise(r => setTimeout(r, 20));
    assert.equal(submit.disabled, false);
    if (expectPreview) assert.equal(p.w.location.href, preview);
    else assert.match(p.doc.querySelector('.alert').textContent, /已经注册/);
    return p;
  };
  assert.equal((await respond('/api/portal')).status, 401);
  await visit('register', true);
  const created = await (await respond('/api/portal')).json();
  assert.equal(created.user.email, guest.email);
  assert.equal(created.user.entitlements.global, false);
  assert.equal((await respond('/api/sso/ticket', post({ app: 'global' }))).status, 403);
  await respond('/api/logout', post({}));
  assert.equal((await respond('/api/portal')).status, 401);
  await visit('register', false);
  assert.equal((await respond('/api/portal')).status, 401);
  await visit('login', true);
  const returning = await (await respond('/api/portal')).json();
  assert.equal(returning.user.id, created.user.id);
  assert.equal(returning.user.entitlements.global, false);
});
