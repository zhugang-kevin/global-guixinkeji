'use strict';
/* 新界面烟测：质量颜色进度、套餐与用量、经营复盘页面真实渲染。 */
const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

require('./test-setup');
require('./test-isolate');
process.env.OPC_AUTH_PROVIDER = 'local';
delete process.env.OPC_PUBLIC_MODE;

const { server } = require('./platform-api');
const { createSandbox } = require('./mini-dom');
const dir = path.resolve(__dirname, '../app');
const html = fs.readFileSync(path.join(dir, 'index.html'), 'utf8');
const scripts = [...html.matchAll(/<script src="(js\/[\w.-]+\.js)(?:\?[^"]*)?"/g)].map(m => [m[1], fs.readFileSync(path.join(dir, m[1]), 'utf8')]);

let origin;
const pages = [];
test.before(async () => {
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  origin = 'http://127.0.0.1:' + server.address().port;
});
test.after(() => {
  for (const p of pages.splice(0)) { try { p.w.OPC.realtime.stop(); } catch (e) { /* ignore */ } }
  try { server.closeAllConnections(); } catch (e) { /* ignore */ }
  server.close();
});

async function until(check, what) {
  for (let i = 0; i < 240; i++) {
    if (check()) return;
    await new Promise(r => setTimeout(r, 20));
  }
  assert.fail('未到达：' + what);
}
async function api(method, p, body, token) {
  const headers = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (token) headers.authorization = 'Bearer ' + token;
  const r = await fetch(origin + p, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: r.status, body: await r.json().catch(() => ({})) };
}
function loadPage(storage) {
  const w = createSandbox(), doc = w.document;
  w.location = { origin: 'https://local.example.test', hostname: 'local.example.test', protocol: 'https:', search: '', pathname: '/', hash: '' };
  w.history = { replaceState() {} };
  Object.assign(w._storage, storage || {});
  doc.body.innerHTML = html.match(/<body[^>]*>([\s\S]*?)<\/body>/)[1].replace(/<script[\s\S]*?<\/script>/g, '');
  w.fetch = async (url, opts) => {
    const route = String(url);
    assert.ok(route.startsWith('/') && !route.startsWith('//'));
    return fetch(origin + route, opts);
  };
  vm.createContext(w);
  for (const [filename, code] of scripts) vm.runInContext(code, w, { filename });
  return { w, doc };
}

test('登录后：质量颜色进度、套餐用量、经营复盘都能真实渲染', async () => {
  const email = 'views-ui@example.test';
  const reg = await api('POST', '/api/auth/register', { email, password: 'views-ui-pass-1', displayName: 'Views UI' });
  assert.equal(reg.status, 200);
  const sa = await api('POST', '/api/auth/login', { username: 'superadmin', password: process.env.SUPERADMIN_PWD });
  assert.equal(sa.status, 200);
  const authz = await api('POST', '/api/admin/authorize', { username: email, authorized: true, plan: 'pro', months: 12, paymentAmount: 0 }, sa.body.token);
  assert.equal(authz.status, 200);
  const login = await api('POST', '/api/auth/login', { email, password: 'views-ui-pass-1' });
  assert.equal(login.status, 200);

  const sess = await api('GET', '/api/auth/session', undefined, login.body.token);
  assert.equal(sess.status, 200);
  assert.equal(sess.body.user.activatedAt, authz.body.user.activatedAt);
  assert.equal(sess.body.user.expiresAt, authz.body.user.expiresAt);
  // 模拟登录后管理员续期/开通：本地缓存仍是旧状态，进入仪表盘必须从服务端刷新。
  const staleUser = Object.assign({}, login.body.user, { authorized: false, activatedAt: null, expiresAt: null });
  const page = loadPage({ opc_token: login.body.token, opc_user: JSON.stringify(staleUser) });
  pages.push(page);
  await until(() => page.doc.getElementById('dash_progress') && /入驻进度/.test(page.doc.getElementById('dash_progress').textContent), '仪表盘进度渲染');
  const progressText = page.doc.getElementById('dash_progress').textContent;
  assert.match(progressText, /入驻进度/);
  assert.match(progressText, /颜色代表完成质量/);
  assert.ok(page.doc.querySelectorAll('.step-card').length === 5, '五个引导阶段');
  assert.match(page.doc.getElementById('dash_steps').innerHTML, /qbg-(red|amber|teal|green)/);
  const metaText = page.doc.getElementById('dash_meta').textContent;
  assert.match(metaText, /激活日期/, '仪表盘显示激活日期');
  assert.match(metaText, /到期日期/, '仪表盘显示到期日期');
  assert.ok(metaText.includes(String(authz.body.user.activatedAt).slice(0, 10)), '显示真实激活日期');
  assert.ok(metaText.includes(String(authz.body.user.expiresAt).slice(0, 10)), '显示真实到期日期');
  assert.doesNotMatch(metaText, /尚未激活/, '不会停留在旧的未激活缓存');
  assert.equal(JSON.parse(page.w._storage.opc_user).authorized, true, '会话缓存已刷新为服务端最新状态');

  page.w.OPCShell.navigate('plan');
  await until(() => { const b = page.doc.getElementById('plan_body'); return b && /当前套餐/.test(b.textContent) && /成长版/.test(b.textContent); }, '套餐页渲染');
  const planText = page.doc.getElementById('plan_body').textContent;
  assert.match(planText, /当前套餐/);
  assert.match(planText, /激活 /, '套餐页显示激活日期');
  assert.match(planText, /到期 /, '套餐页显示到期日期');
  assert.ok(planText.includes(String(authz.body.user.expiresAt).slice(0, 10)));
  assert.match(planText, /店铺/);
  assert.match(planText, /落地页/);
  assert.match(planText, /内容分发/);
  assert.match(planText, /启航版/);
  assert.match(planText, /旗舰版/);

  page.w.OPCShell.navigate('retrospective');
  await until(() => { const f = page.doc.getElementById('retro_focus'); return f && /本期先看这些/.test(f.textContent); }, '复盘页渲染');
  assert.match(page.doc.getElementById('retro_focus').textContent, /目标与结果/);
  assert.match(page.doc.getElementById('retro_focus').textContent, /商品与页面/);
  assert.ok(page.doc.getElementById('retro_summary'), '复盘总结输入框存在');
  assert.ok(page.doc.querySelectorAll('[data-retro-note]').length === 5, '五个复盘方向输入框');
  assert.match(page.doc.getElementById('retro_history').textContent, /还没有保存过复盘记录/);

  page.w.OPCShell.navigate('growth');
  await until(() => { const o = page.doc.getElementById('gr_funnel_out'); return o && /曝光/.test(o.textContent) && /数据来源/.test(o.textContent); }, '增长工作台效果链自动渲染');
  const funnelText = page.doc.getElementById('gr_funnel_out').textContent;
  assert.match(funnelText, /曝光/);
  assert.match(funnelText, /报价/);
  assert.match(funnelText, /回款：结算单/);
  assert.match(funnelText, /增长事件 \/ 经营流程 \/ 订单台账 \/ 结算单/);
});
