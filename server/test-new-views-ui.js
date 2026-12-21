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
function loadPage(storage, intercept) {
  const w = createSandbox(), doc = w.document;
  w.location = { origin: 'https://local.example.test', hostname: 'local.example.test', protocol: 'https:', search: '', pathname: '/', hash: '' };
  w.history = { replaceState() {} };
  Object.assign(w._storage, storage || {});
  doc.body.innerHTML = html.match(/<body[^>]*>([\s\S]*?)<\/body>/)[1].replace(/<script[\s\S]*?<\/script>/g, '');
  w.fetch = async (url, opts) => {
    const route = String(url);
    assert.ok(route.startsWith('/') && !route.startsWith('//'));
    const response = intercept && intercept(route, opts);
    return response || fetch(origin + route, opts);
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
  await until(() => { const box = page.doc.getElementById('dash_integrations'); return box && /接入概览/.test(box.textContent || ''); }, '服务接入中心渲染');
  const integ = page.doc.getElementById('dash_integrations').textContent;
  assert.match(integ, /服务接入中心|主题库|PingPong/);
  assert.match(integ, /已可用|待配置|待官方/);
  const progressText = page.doc.getElementById('dash_progress').textContent;
  assert.match(progressText, /入驻进度/);
  assert.match(progressText, /颜色代表完成质量/);
  assert.match(progressText, /已完成 0\/5 步/);
  assert.equal(page.doc.querySelector('[role="progressbar"]').getAttribute('aria-valuenow'), '0');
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
  assert.match(planText, /专业版/);
  assert.match(planText, /文本 tokens/);
  assert.match(planText, /AI 图片/);

  const invalid = await api('POST', '/api/admin/authorize', { username: email, authorized: true, plan: 'platform-owner' }, sa.body.token);
  assert.equal(invalid.body.code, 'PLAN_INVALID');
  const get = id => page.doc.getElementById(id);
  assert.match(planText, /申请服务/);
  get('service_kind').value = 'launch';
  get('service_message').value = '需要上线和培训清单';
  get('service_create').click();
  await until(() => /待接单/.test(get('plan_body').textContent), '工单创建');
  const ops = loadPage({ opc_token: sa.body.token, opc_user: JSON.stringify(sa.body.user) });
  pages.push(ops);
  await until(() => ops.doc.querySelector('[data-service-action="claim"]'), '管理员队列');
  await until(() => ops.doc.querySelector('[data-term]'), '按商家选择订阅周期');
  assert.match(ops.doc.querySelector('[data-term]').textContent, /月付.*年付/);
  ops.doc.querySelector('[data-service-action="claim"]').click();
  await until(() => ops.doc.querySelector('[data-service-action="deliver"]'), '实际接单');
  ops.doc.querySelector('[data-service-reply]').value = '已提供实施与培训清单';
  ops.doc.querySelector('[data-service-action="deliver"]').click();
  await until(() => /待商家确认/.test(ops.doc.getElementById('admin_services').textContent), '等待商家确认');
  page.w.OPCShell.navigate('dash');
  page.w.OPCShell.navigate('plan');
  await until(() => page.doc.querySelector('[data-service-action="confirm"]'), '商家可查看交付');
  page.doc.querySelector('[data-service-action="confirm"]').click();
  await until(() => /已验收/.test(get('plan_body').textContent), '商家实际验收');
  page.w.OPCShell.navigate('retrospective');
  await until(() => { const f = page.doc.getElementById('retro_focus'); return f && /本期先看这些/.test(f.textContent); }, '复盘页渲染');
  assert.match(page.doc.getElementById('retro_focus').textContent, /目标与结果/);
  assert.match(page.doc.getElementById('retro_focus').textContent, /商品与页面/);
  assert.ok(page.doc.getElementById('retro_summary'), '复盘总结输入框存在');
  assert.ok(page.doc.querySelectorAll('[data-retro-note]').length === 5, '五个复盘方向输入框');
  assert.match(page.doc.getElementById('retro_history').textContent, /还没有保存过复盘记录/);

  assert.match(page.doc.getElementById('retro_focus').textContent, /先做这一件/);
  get('retro_suggest').click();
  get('retro_summary').value = '先落实首要动作';
  get('retro_save').click();
  await until(() => page.doc.querySelector('[data-retro-finish]'), '保存并生成待复核行动');
  page.doc.querySelector('[data-retro-result]').value = '已完成核对，等待下期观察';
  page.doc.querySelector('[data-retro-finish]').click();
  await until(() => /已完成核对/.test(get('retro_history').textContent), '复核与追踪结果落盘');

  page.w.OPCShell.navigate('growth');
  await until(() => { const o = page.doc.getElementById('gr_funnel_out'); return o && /曝光/.test(o.textContent) && /数据来源/.test(o.textContent); }, '增长工作台效果链自动渲染');
  const funnelText = page.doc.getElementById('gr_funnel_out').textContent;
  assert.match(funnelText, /曝光/);
  assert.match(funnelText, /报价/);
  assert.match(funnelText, /回款：结算单/);
  assert.match(funnelText, /增长事件 \/ 经营流程 \/ 订单台账 \/ 结算单/);

  const created = await api('POST', '/api/listing/save', {
    title: 'Bamboo Tea Strainer', desc: 'A fine bamboo strainer for loose leaf tea at home.', priceUsd: 12
  }, login.body.token);
  assert.equal(created.status, 200);
  assert.ok(created.body.listing.metaTitle && created.body.listing.metaDescription, '新建商品自动补齐搜索信息');
  page.w.OPCShell.navigate('listings');
  await until(() => page.doc.querySelector('[data-act="act.listing.edit"]'), '商品搜索信息入口');
  page.doc.querySelector('[data-act="act.listing.edit"]').click();
  await until(() => page.doc.getElementById('ls_meta_title'), '搜索信息弹窗');
  page.doc.getElementById('ls_meta_title').value = 'Bamboo Tea Strainer for Loose Leaf';
  page.doc.getElementById('ls_meta_desc').value = 'A fine bamboo strainer for loose leaf tea at home and travel.';
  page.doc.querySelector('.modal .btn.primary').click();
  await until(() => !page.doc.getElementById('ls_meta_title'), '搜索信息保存并关闭弹窗');
  const listAfter = await api('GET', '/api/listing/list', undefined, login.body.token);
  const savedListing = (listAfter.body.listings || []).find(x => x.id === created.body.listing.id);
  assert.equal(savedListing.metaTitle, 'Bamboo Tea Strainer for Loose Leaf');
  assert.equal(savedListing.metaDescription, 'A fine bamboo strainer for loose leaf tea at home and travel.');
});

test('三档切换按月或年续期，月末不溢出、降档保留数据且不允许超额新建', async () => {
  const sa = (await api('POST', '/api/auth/login', { username: 'superadmin', password: process.env.SUPERADMIN_PWD })).body;
  const auth = require('./auth-core');
  const email = 'plan-transition@example.test';
  assert.ok((await auth.registerUser({ email, password: 'plan-test-123' })).ok);
  const change = (plan, months, paymentAmount = 0) => auth.renewUser(sa.token, { username: email, plan, months, paymentAmount });
  assert.ok(auth.authorizeUser(sa.token, { username: email, plan: 'starter', authorized: true, months: 1 }).ok);
  const store = require('./store'), stores = require('./store-core');
  store.update('users.json', [], rows => rows.map(u => u.username === email ? { ...u, expiresAt: '2032-01-31T12:00:00.000Z' } : u));
  assert.equal(change('pro', 1).user.expiresAt, '2032-02-29T12:00:00.000Z');
  assert.equal(change('flagship', 12).user.expiresAt, '2033-02-28T12:00:00.000Z');
  assert.equal(change('platform-owner', 12).ok, false);
  assert.equal(change('pro', 0.5).ok, false);
  assert.equal(change('pro', 1, -1).ok, false);
  for (let i = 0; i < 9; i++) assert.ok(stores.addStore({ name: 'Store ' + i, platform: 'Shopify' }, email).ok);
  assert.equal(change('starter', 1).user.plan, 'starter');
  assert.equal(stores.list(email).length, 9);
  assert.equal(stores.addStore({ name: 'Extra', platform: 'Shopify' }, email).code, 'PLAN_LIMIT_STORES');
  assert.equal(change('flagship', 1).user.plan, 'flagship');
  assert.ok(stores.addStore({ name: 'Extra', platform: 'Shopify' }, email).ok);
});

test('进度加载失败可重试；复盘切换周期不丢草稿，提交失败不报成功', async () => {
  const login = (await api('POST', '/api/auth/login', { email: 'views-ui@example.test', password: 'views-ui-pass-1' })).body;
  assert.ok(login.ok && login.token);
  let failProgress = true;
  const page = loadPage({ opc_token: login.token, opc_user: JSON.stringify(login.user) }, (url, opts) => {
    if (url === '/api/onboarding/progress' && failProgress) return Response.json({ ok: false, code: 'FAILED' }, { status: 503 });
    if (url === '/api/retrospective' && opts.method === 'POST') return Response.json({ ok: false, msg: '未保存' }, { status: 400 });
  });
  pages.push(page);
  const get = id => page.doc.getElementById(id);
  await until(() => get('dash_retry'), '提供重试');
  assert.doesNotMatch(get('dash_next_title').textContent + get('dash_todo').textContent, /全部完成|全部阶段已完成/);
  failProgress = false;
  get('dash_retry').click();
  await until(() => get('dash_progress').textContent.includes('已完成'), '重试读取新进度');
  page.w.OPCShell.navigate('retrospective');
  await until(() => get('retro_summary'), '进入复盘');
  get('retro_summary').value = '周草稿';
  const select = get('retro_period');
  const switchTo = value => { select.value = value; select.dispatchEvent(require('./mini-dom').makeEvent('change', select)); };
  switchTo('month');
  await until(() => get('retro_summary'), '月复盘');
  assert.equal(get('retro_summary').value, '');
  switchTo('week');
  await until(() => get('retro_summary'), '周复盘');
  assert.equal(get('retro_summary').value, '周草稿');
  switchTo('custom');
  assert.ok(/请选择有效/.test(get('retro_focus').textContent), '自定义周期缺日期时等待填写');
  const fromDate = get('retro_from');
  fromDate.value = '2026-12-01';
  fromDate.dispatchEvent(require('./mini-dom').makeEvent('change', fromDate));
  assert.ok(/请选择有效/.test(get('retro_focus').textContent), '只填开始日期仍不误请求');
  switchTo('week');
  await until(() => get('retro_summary'), '从自定义返回周复盘');
  assert.equal(get('retro_summary').value, '周草稿', '自定义日期输入不会覆盖原周期草稿');
  let ok = 0, error = 0;
  page.w.OPC.toastOk = () => { ok++; };
  page.w.OPC.toastErr = () => { error++; };
  get('retro_save').click();
  await until(() => error, '失败提示');
  assert.equal(ok, 0);
  assert.equal(get('retro_summary').value, '周草稿');
});

test('平台后台：填写实收金额后前端按数字契约提交并成功开通账号', async () => {
  const email = 'admin-ui-authorize@example.test';
  const reg = await api('POST', '/api/auth/register', { email, password: 'admin-ui-pass-1', displayName: '后台开通界面测试' });
  assert.equal(reg.status, 200);
  const sa = await api('POST', '/api/auth/login', { username: 'superadmin', password: process.env.SUPERADMIN_PWD });
  assert.equal(sa.status, 200);
  const page = loadPage({ opc_token: sa.body.token, opc_user: JSON.stringify(sa.body.user) });
  pages.push(page);
  page.w.OPC.toastOk = () => {};
  page.w.OPC.toastErr = () => {};
  page.w.OPC.toastWarn = () => {};
  page.w.OPCShell.navigate('admin');
  await until(() => {
    const box = page.doc.getElementById('admin_users');
    return box && box.querySelector('table') && box.textContent.includes(email);
  }, '管理台用户表');
  page.doc.querySelector('[data-pay="' + email + '"]').value = 'UI-PAY-20261220';
  page.doc.querySelector('[data-amt="' + email + '"]').value = '1999';
  page.doc.querySelector('[data-plan="' + email + '"]').value = 'starter';
  page.doc.querySelector('[data-term="' + email + '"]').value = '12';
  const btn = page.doc.querySelector('[data-act="act.admin.authorize"][data-arg="' + email + '|1"]');
  assert.ok(btn, '开通按钮存在');
  btn.click();
  const users = await (async () => {
    for (let i = 0; i < 200; i++) {
      const list = await api('GET', '/api/admin/users', undefined, sa.body.token);
      const hit = (list.body.users || []).find(u => u.username === email);
      if (hit && hit.authorized) return hit;
      await new Promise(r => setTimeout(r, 20));
    }
    return null;
  })();
  assert.ok(users && users.authorized, '填写金额后开通成功');
  assert.equal(users.paymentAmount, 1999, '实收金额以数字保存');
  assert.equal(users.paymentMethod, 'UI-PAY-20261220');
  assert.ok(users.expiresAt, '服务到期日已生成');
});

test('商家收款页显示 PingPong 官方对账服务指南与对账单导入入口', async () => {
  const login = (await api('POST', '/api/auth/login', { email: 'views-ui@example.test', password: 'views-ui-pass-1' })).body;
  assert.ok(login.ok && login.token);
  const page = loadPage({ opc_token: login.token, opc_user: JSON.stringify(login.user) });
  pages.push(page);
  page.w.OPCShell.navigate('settlement');
  await until(() => {
    const g = page.doc.getElementById('pp_recon_guide');
    return g && /SFTP/.test(g.textContent || '');
  }, 'PingPong 官方对账指南渲染');
  const guide = page.doc.getElementById('pp_recon_guide').textContent;
  assert.match(guide, /acq-tech-mc@pingpongx\.com/);
  assert.match(guide, /test-ppsftp\.pingpongx\.com:22222/);
  assert.match(guide, /Settlement Report/);
  const status = page.doc.getElementById('pp_recon_status').textContent;
  assert.match(status, /自动拉取未开通/);
  const verifyHint = page.doc.getElementById('pp_verify_card').textContent;
  assert.match(verifyHint, /SFTP/);
  assert.doesNotMatch(verifyHint, /未提供批量对账单下载/);
  const imp = page.doc.getElementById('pp_card');
  assert.ok(imp, '对账单导入卡片存在');
  assert.notEqual(imp.style.display, 'none', '商家可见对账单导入卡片');
  assert.match(imp.textContent, /批量导入回款/);
});

test('商家界面：PingPong 开放平台凭证弹窗、CEB603 查看、CEB604 回执导入与八同汇总联动', async () => {
  const login = (await api('POST', '/api/auth/login', { email: 'views-ui@example.test', password: 'views-ui-pass-1' })).body;
  assert.ok(login.ok && login.token);
  const token = login.token;
  const baseBatch = {
    declareType: '清单核放', carrier: '燕文', trackingNos: ['YT-UI-1'],
    domesticConsignor: '界面测试公司', domesticConsignorCode: '91360000TEST000001',
    overseasConsignee: 'UI Buyer', overseasAddress: '1 Main St, US',
    ecommerceEnterprise: '界面测试公司', ecommercePlatform: 'Shopify', logisticsEnterprise: '燕文',
    tradeCountry: 'US', originCountry: '中国', batchDestCountry: 'US',
    transportMode: '空运', tradeTerms: 'FOB', currency: 'USD',
    grossWeightKg: 1.2, packageCount: 1, packageType: '纸箱',
    invoiceNo: 'INV-UI-1', contractNo: 'CT-UI-1', destinationPort: 'Los Angeles', marks: 'N/M',
    customsCode: '1500', portCode: '1501', podCode: 'LAX',
    ebpCode: 'PLAT001', ebpName: '界面测试平台', logisticsCode: 'LOG001', logisticsName: '燕文',
    agentCode: '91360000TEST000001', agentName: '界面测试公司', ebcCode: '91360000TEST000001', ebcName: '界面测试公司',
    ownerCode: 'NO', ownerName: '界面测试公司', dxpId: 'DXP0000000001',
    exportDate: '2026-12-20', statisticsFlag: 'B', freight: 0, insuredFee: 0,
    items: [{ orderNo: 'ORD-UI-REL', sku: 'SKU-UI-REL', hsCode: '7117190000', nameCn: '金属饰品', nameEn: 'Ornament', qty: 2, unit: '件', weightKg: 0.5, amountUsd: 40, destCountry: 'US', model: '5cm', brand: 'No Brand', unitPrice: 20, grossWeightKg: 0.6, originCountry: '中国' }]
  };
  const relAdd = await api('POST', '/api/customs/add', baseBatch, token);
  assert.equal(relAdd.status, 200);
  const rel = relAdd.body.batch;
  const relReceipt = await api('POST', '/api/customs/receipt', { id: rel.id, receiptNo: 'UI-OFFICIAL-REL-1', status: 'released', declaredAt: '2026-12-20T08:00:00Z', releasedAt: '2026-12-20T09:00:00Z', message: '界面回归官方放行回执' }, token);
  assert.equal(relReceipt.status, 200);
  const draftAdd = await api('POST', '/api/customs/add', Object.assign({}, baseBatch, {
    invoiceNo: 'INV-UI-2',
    items: [Object.assign({}, baseBatch.items[0], { orderNo: 'ORD-UI-IMP', sku: 'SKU-UI-IMP', qty: 1, amountUsd: 20 })]
  }), token);
  assert.equal(draftAdd.status, 200);
  const draft = draftAdd.body.batch;

  let accountSaved = false;
  const page = loadPage({ opc_token: token, opc_user: JSON.stringify(login.user) }, (url, opts) => {
    if (url === '/api/settlement/pingpong/account' && (!opts || opts.method !== 'POST')) {
      return Response.json(accountSaved
        ? { ok: true, configured: true, environment: 'sandbox', appIdMasked: 'app***123', clientId: 'client-ui', status: 'verified', verified: true, verifiedAt: '2026-12-20T10:00:00.000Z', note: '已通过官方授权验证' }
        : { ok: true, configured: false, status: 'missing', verified: false, note: '当前账号还没有保存 PingPong 开放平台凭证。' });
    }
    if (url === '/api/settlement/pingpong/account' && opts.method === 'POST') {
      const body = JSON.parse(opts.body || '{}');
      assert.equal(body.appId, 'app-ui-123');
      assert.equal(body.appSecret, 'secret-ui-123');
      accountSaved = true;
      return Response.json({ ok: true, saved: true, verified: true, environment: 'sandbox', expiresIn: 7200, portalSynced: true, note: '已通过官方授权验证，门户凭证状态已同步为已验证' });
    }
  });
  pages.push(page);
  page.w.OPC.toastOk = () => {};
  page.w.OPC.toastErr = () => {};
  page.w.OPC.toastWarn = () => {};
  const get = id => page.doc.getElementById(id);
  const downloads = [];
  const copied = [];
  page.w.Blob = class { constructor(parts, opts) { this.parts = parts || []; this.type = (opts && opts.type) || ''; } };
  page.w.URL.createObjectURL = function (blob) { downloads.push(blob); return 'blob:ui-test'; };
  page.w.navigator.clipboard = { writeText: function (t) { copied.push(String(t)); return Promise.resolve(); } };
  const modalBtn = label => Array.from(page.doc.querySelectorAll('.modal footer .btn')).find(b => (b.textContent || '').trim() === label);
  const blobText = blob => (blob && blob.parts ? blob.parts.join('') : '');

  page.w.OPCShell.navigate('settlement');
  await until(() => /还没有保存 PingPong 开放平台凭证/.test((get('pp_account_status') || {}).textContent || ''), 'PingPong 开放平台凭证初始状态');
  assert.ok(page.doc.querySelector('[data-act="act.pp.accountConfig"]'), '配置开放平台凭证入口存在');
  assert.ok(page.doc.querySelector('[data-act="act.pp.sftpSync"]'), '拉取官方 SFTP 对账单入口存在');
  page.doc.querySelector('[data-act="act.pp.accountConfig"]').click();
  await until(() => get('pp_a_env') && get('pp_a_appid') && get('pp_a_secret'), 'PingPong 凭证弹窗');
  assert.match(page.doc.querySelector('.modal').textContent, /只加密保存|不回显/);
  get('pp_a_env').value = 'sandbox';
  get('pp_a_appid').value = 'app-ui-123';
  get('pp_a_secret').value = 'secret-ui-123';
  get('pp_a_client').value = 'client-ui';
  page.doc.querySelector('.modal .btn.primary').click();
  await until(() => !get('pp_a_appid'), '保存后关闭弹窗');
  await until(() => /PingPong 开放平台凭证已验证/.test((get('pp_account_status') || {}).textContent || ''), '凭证状态刷新为已验证');
  assert.match(get('pp_account_status').textContent, /app\*\*\*123/);
  assert.doesNotMatch(get('pp_verify_out').innerHTML, /secret-ui-123/);
  assert.match(get('pp_verify_out').textContent, /已通过官方授权验证/);
  page.doc.querySelector('[data-act="act.pp.sftpSync"]').click();
  await until(() => get('pp_sf_from') && get('pp_sf_cycle') && get('pp_sf_fx'), 'PingPong 官方 SFTP 拉取弹窗');
  assert.match(page.doc.querySelector('.modal').textContent, /官方目录拉取 zip 对账单/);
  page.doc.querySelector('.modal-back .modal .x').click();
  await until(() => !page.doc.querySelector('.modal-back'), '关闭 SFTP 拉取弹窗');

  page.w.OPCShell.navigate('customs');
  await until(() => page.doc.querySelector('[data-act="act.customs.ceb603"][data-arg="' + draft.id + '"]'), '报关记录表格与操作按钮');
  page.doc.querySelector('[data-act="act.customs.ceb603"][data-arg="' + draft.id + '"]').click();
  await until(() => page.doc.querySelector('.modal pre.code'), 'CEB603 报文弹窗');
  assert.match(page.doc.querySelector('.modal pre.code').textContent, /<ceb:CEB603Message/);
  assert.match(page.doc.querySelector('.modal').textContent, /不代表申报成功/);
  assert.ok(modalBtn('下载 XML') && modalBtn('复制 XML'), 'CEB603 弹窗提供下载与复制按钮');
  modalBtn('下载 XML').click();
  assert.equal(downloads.length, 1, 'CEB603 下载触发文件保存');
  assert.match(downloads[0].type, /application\/xml/);
  assert.match(blobText(downloads[0]), /<ceb:CEB603Message/);
  modalBtn('复制 XML').click();
  await until(() => copied.length === 1, 'CEB603 复制到剪贴板');
  assert.match(copied[0], /<ceb:CEB603Message/);
  page.doc.querySelector('.modal-back .modal .x').click();
  await until(() => !page.doc.querySelector('.modal-back'), '关闭 CEB603 弹窗');

  page.doc.querySelector('[data-act="act.customs.importReceipt"][data-arg="' + draft.id + '"]').click();
  await until(() => get('cu_ri_raw'), '导入 CEB604 回执弹窗');
  get('cu_ri_raw').value = '<ceb:CEB604Message><ceb:InventoryReturn><ceb:invtNo>UIINV120001</ceb:invtNo><ceb:returnStatus>120</ceb:returnStatus><ceb:returnTime>20261220160000000</ceb:returnTime><ceb:returnInfo>海关入库</ceb:returnInfo></ceb:InventoryReturn></ceb:CEB604Message>';
  page.doc.querySelector('.modal .btn.primary').click();
  await until(() => !get('cu_ri_raw'), '回执导入后关闭弹窗');
  await until(() => /UIINV120001/.test((get('cu_tbl') || {}).textContent || '') && /已申报（官方回执）/.test(get('cu_tbl').textContent), '回执导入后列表刷新为已申报（官方回执）');

  page.doc.querySelector('[data-act="act.customs.manifest"][data-arg="' + draft.id + '"]').click();
  await until(() => page.doc.querySelector('.modal pre.code'), '报关清单弹窗');
  assert.ok(modalBtn('下载清单') && modalBtn('复制清单'), '报关清单弹窗提供下载与复制按钮');
  modalBtn('下载清单').click();
  const manBlob = downloads[downloads.length - 1];
  assert.match(blobText(manBlob), /# 报关清单/);
  assert.match(blobText(manBlob), /订单号/);
  modalBtn('复制清单').click();
  await until(() => copied.some(x => /# 报关清单/.test(x)), '报关清单复制到剪贴板');
  page.doc.querySelector('.modal-back .modal .x').click();
  await until(() => !page.doc.querySelector('.modal-back'), '关闭报关清单弹窗');

  get('cu_sum_month').value = '2026-12';
  page.doc.querySelector('[data-act="act.customs.summaryDecl"]').click();
  await until(() => /汇总申报参考已生成/.test((get('cu_summary_out') || {}).textContent || ''), '八同原则汇总结果渲染');
  const summaryText = get('cu_summary_out').textContent;
  assert.match(summaryText, /八同原则/);
  assert.ok(summaryText.includes(rel.batchNo), '汇总结果包含已放行且有官方回执的批次');
  assert.doesNotMatch(summaryText, new RegExp(draft.batchNo), '未放行批次不纳入 2026-12 汇总');
  assert.match(summaryText, /7117190000/);
  assert.match(summaryText, /USD/);
  const sumCsvBtn = page.doc.querySelector('[data-act="act.customs.summaryCsv"]');
  const sumCopyBtn = page.doc.querySelector('[data-act="act.customs.summaryCopy"]');
  assert.ok(sumCsvBtn && sumCopyBtn, '汇总申报结果提供下载与复制清单');
  sumCsvBtn.click();
  const sumBlob = downloads[downloads.length - 1];
  assert.match(blobText(sumBlob), /^\ufeff"收发货人",/);
  assert.match(blobText(sumBlob), new RegExp(rel.batchNo));
  assert.match(blobText(sumBlob), /7117190000/);
  sumCopyBtn.click();
  await until(() => copied.some(x => /^"收发货人",/.test(x)), '汇总明细复制到剪贴板');
});

test('平台后台：建店交付展示多行业主题画廊与 UI/UX 增值服务选择', async () => {
  const sa = await api('POST', '/api/auth/login', { username: 'superadmin', password: process.env.SUPERADMIN_PWD });
  assert.equal(sa.status, 200);
  const page = loadPage({ opc_token: sa.body.token, opc_user: JSON.stringify(sa.body.user) });
  pages.push(page);
  page.w.OPC.toastOk = () => {};
  page.w.OPC.toastErr = () => {};
  page.w.OPC.toastWarn = () => {};
  page.w.OPCShell.navigate('delivery');
  await until(() => page.doc.querySelectorAll('[data-theme-card]').length >= 6 && page.doc.getElementById('dlv_design_service'), '主题画廊与设计服务选择');
  const cards = Array.from(page.doc.querySelectorAll('[data-theme-card]')).map(x => x.getAttribute('data-theme-card'));
  ['3c-v1', 'home-living-v1', 'apparel-jewelry-v1', 'outdoor-pet-v1', 'handmade-art-v1', 'b2b-factory-v1'].forEach(id => assert.ok(cards.includes(id), '缺少主题卡片 ' + id));
  assert.match(page.doc.getElementById('dlv_theme_gallery').textContent, /家居木作/);
  assert.match(page.doc.getElementById('dlv_theme_gallery').textContent, /工厂精品 B2B/);
  page.doc.querySelector('[data-theme-card="home-living-v1"]').click();
  assert.equal(page.doc.getElementById('dlv_theme_package').value, 'home-living-v1');
  assert.equal(page.doc.querySelector('[data-theme-card="home-living-v1"]').getAttribute('aria-pressed'), 'true');
  const options = Array.from(page.doc.getElementById('dlv_design_service').querySelectorAll('option')).map(x => x.value);
  assert.deepEqual(options, ['not_sure', 'theme_only', 'brand_visual', 'ux_plus']);
  assert.match(page.doc.getElementById('dlv_design_service').textContent, /高级 UI\/UX 陪跑/);
});

test('商家界面：批量内容工作区导入、预览、批量修改、保存版本与写入确认', async () => {
  const email = 'batch-ui@example.test';
  await api('POST', '/api/auth/register', { email, password: 'batch-ui-pass-1', displayName: '批量界面' });
  const sa = await api('POST', '/api/auth/login', { username: 'superadmin', password: process.env.SUPERADMIN_PWD });
  await api('POST', '/api/admin/authorize', { username: email, authorized: true, plan: 'pro', months: 12, paymentAmount: 0 }, sa.body.token);
  const login = await api('POST', '/api/auth/login', { email, password: 'batch-ui-pass-1' });
  const token = login.body.token;
  const listingAdd = await api('POST', '/api/listing/save', {
    title: 'Batch UI Stoneware Bowl', desc: 'A stoneware bowl for daily tea service.',
    material: 'stoneware clay', craft: 'wheel thrown', size: '12 cm', use: 'daily tea', facts: { brand: 'Batch UI Brand' }
  }, token);
  assert.equal(listingAdd.status, 200);
  const listingId = listingAdd.body.listing.id;
  const page = loadPage({ opc_token: token, opc_user: JSON.stringify(login.body.user) });
  pages.push(page);
  const warns = [];
  page.w.OPC.toastOk = () => {};
  page.w.OPC.toastErr = () => {};
  page.w.OPC.toastWarn = msg => warns.push(String(msg));
  page.w.OPCShell.navigate('batchcopy');
  await until(() => page.doc.querySelector('.bc-listing-check'), '批量内容商品列表加载');
  assert.match(page.doc.getElementById('bc_workspace').textContent, /批量内容与搜索草稿/);
  assert.match(page.doc.getElementById('bc_listings').textContent, /Batch UI Stoneware Bowl/);
  const lc = page.doc.querySelector('.bc-listing-check[data-listing-id="' + listingId + '"]');
  lc.checked = true;
  page.doc.querySelector('[data-act="act.bc.import"]').click();
  await until(() => page.doc.querySelector('.bc-item'), '导入商品后出现草稿条目');
  const itemNode = page.doc.querySelector('.bc-item');
  const itemId = itemNode.getAttribute('data-item-id');
  assert.ok(itemId, '草稿条目有编号');
  assert.match(itemNode.textContent, /搜索结果预览/);
  assert.match(itemNode.textContent, /完整度/);
  assert.equal(page.doc.querySelector('[data-bc-edit][data-id="' + itemId + '"][data-area="landing"][data-key="brandName"]').value, 'Batch UI Brand', '落地页品牌名来自商品事实');
  const titleInput = page.doc.querySelector('[data-bc-edit][data-id="' + itemId + '"][data-area="article"][data-key="title"]');
  const contentInput = page.doc.querySelector('[data-bc-edit][data-id="' + itemId + '"][data-area="article"][data-key="content"]');
  const seoTitle = page.doc.querySelector('[data-bc-edit][data-id="' + itemId + '"][data-area="seo"][data-key="meta_title"]');
  const seoDesc = page.doc.querySelector('[data-bc-edit][data-id="' + itemId + '"][data-area="seo"][data-key="meta_description"]');
  titleInput.value = 'A practical guide to choosing a stoneware tea bowl';
  titleInput.dispatchEvent({ type: 'input' });
  contentInput.value = 'A stoneware tea bowl is a useful daily vessel for people who want a simple tea service at home.\n\n## What the facts say\nThis bowl is made from stoneware clay and is suitable for daily tea service. Check the listed measurements before choosing it for your table ritual. Keep the care simple and follow the confirmed product notes.';
  contentInput.dispatchEvent({ type: 'input' });
  seoTitle.value = 'Stoneware Tea Bowl Guide';
  seoTitle.dispatchEvent({ type: 'input' });
  seoDesc.value = 'A practical guide to choosing a stoneware tea bowl by size and use. Review the confirmed material and measurements before you decide.';
  seoDesc.dispatchEvent({ type: 'input' });
  page.doc.querySelector('[data-act="act.bc.save"]').click();
  await until(() => /已保存 1 条修改/.test((page.doc.getElementById('bc_ws_status') || {}).textContent || ''), '保存后提示保存条数');
  await until(() => /Stoneware Tea Bowl Guide/.test((page.doc.querySelector('.bc-item .ed-result') || {}).textContent || ''), '搜索预览刷新为已保存内容');
  assert.match(page.doc.querySelector('.bc-item').textContent, /已保存 2 版/);
  const itemCheck = page.doc.querySelector('.bc-item-check[data-item-id="' + itemId + '"]');
  itemCheck.checked = true;
  page.doc.getElementById('bc_batch_shop').value = 'shop-batch.myshopify.com';
  page.doc.getElementById('bc_batch_cta').value = 'Ask a question';
  page.doc.querySelector('[data-act="act.bc.apply"]').click();
  await until(() => page.doc.querySelector('.bc-item').textContent.includes('shop-batch.myshopify.com'), '批量应用店铺域名到选中草稿');
  await until(() => {
    const input = page.doc.querySelector('[data-bc-edit][data-id="' + itemId + '"][data-area="landing"][data-key="ctaLabel"]');
    return input && input.value === 'Ask a question';
  }, '批量应用按钮文字到选中草稿');
  await until(() => /批量应用/.test((page.doc.getElementById('bc_ws_status') || {}).textContent || ''), '批量应用后自动保存');
  page.doc.querySelector('[data-act="act.bc.generate"]').click();
  await until(() => /生成未完成/.test((page.doc.getElementById('bc_generate_msg') || {}).textContent || ''), '没有模型 Key 时批量生成如实提示失败');
  const titleAfter = page.doc.querySelector('[data-bc-edit][data-id="' + itemId + '"][data-area="article"][data-key="title"]');
  assert.equal(String(titleAfter.value || titleAfter.textContent).trim(), 'A practical guide to choosing a stoneware tea bowl', '模型未配置时不会伪造覆盖草稿');
  const confirmBox = page.doc.getElementById('bc_confirm_' + itemId);
  assert.ok(confirmBox && /不公开发布/.test(page.doc.querySelector('.bc-item').textContent), '写入前有明确的未发布确认选项');
  page.doc.querySelector('[data-act="act.bc.push"][data-arg="' + itemId + '|article"]').click();
  await until(() => warns.some(w => /请先勾选确认/.test(w)), '未勾选确认时阻止写入 Shopify');
});

test('商家界面：AI 可见度中心展示地域、答案与 AI 引用评分、回答块与边界', async () => {
  const email = 'aiv-ui@example.test';
  await api('POST', '/api/auth/register', { email, password: 'aiv-ui-pass-1', displayName: 'AI 可见度界面' });
  const sa = await api('POST', '/api/auth/login', { username: 'superadmin', password: process.env.SUPERADMIN_PWD });
  await api('POST', '/api/admin/authorize', { username: email, authorized: true, plan: 'pro', months: 12, paymentAmount: 0 }, sa.body.token);
  const login = await api('POST', '/api/auth/login', { email, password: 'aiv-ui-pass-1' });
  const token = login.body.token;
  const add = await api('POST', '/api/listing/save', {
    title: 'AI Visibility Tea Bowl', desc: 'A hand finished stoneware tea bowl for daily tea service at home.',
    material: 'stoneware clay', craft: 'wheel thrown', size: '12 cm', use: 'daily tea service',
    facts: { brand: 'AI Vis Brand' }, priceUsd: 28, destCountry: 'US'
  }, token);
  assert.equal(add.status, 200);
  const page = loadPage({ opc_token: token, opc_user: JSON.stringify(login.body.user) });
  pages.push(page);
  page.w.OPC.toastOk = () => {};
  page.w.OPC.toastErr = () => {};
  page.w.OPC.toastWarn = () => {};
  const copied = [];
  page.w.navigator.clipboard = { writeText: t => { copied.push(String(t)); return Promise.resolve(); } };
  page.w.OPCShell.navigate('aivisibility');
  await until(() => page.doc.querySelector('[data-act="act.aiv.open"]'), 'AI 可见度商品列表加载');
  assert.match(page.doc.getElementById('aiv_workspace').textContent, /AI 可见度（地域 \/ 答案 \/ AI 引用）/);
  assert.match(page.doc.getElementById('aiv_products').textContent, /AI Visibility Tea Bowl/);
  assert.match(page.doc.getElementById('aiv_engines').textContent, /OpenAI|Claude|Perplexity/);
  page.doc.querySelector('[data-act="act.aiv.open"]').click();
  await until(() => page.doc.getElementById('aiv_detail'), 'AI 可见度商品资料生成');
  const detail = page.doc.getElementById('aiv_detail').textContent;
  assert.match(detail, /可引用回答块/);
  assert.match(detail, /stoneware clay/);
  assert.match(detail, /不代表任何 AI 引擎已收录/);
  assert.match(detail, /地域定向/);
  assert.match(detail, /答案问答/);
  assert.match(detail, /AI 引用/);
  page.doc.querySelector('[data-act="act.aiv.copy"][data-arg="answers"]').click();
  await until(() => copied.length === 1 && /## What material/.test(copied[0]), '复制回答块');
  page.doc.querySelector('[data-act="act.aiv.copy"][data-arg="product"]').click();
  await until(() => copied.length === 2 && /"@type": "Product"/.test(copied[1]), '复制商品结构化资料');
  page.doc.querySelector('[data-act="act.aiv.copy"][data-arg="faq"]').click();
  await until(() => copied.length === 3 && /"@type": "FAQPage"/.test(copied[2]), '复制常见问答结构化资料');
});
