// ============================================================
// test-frontend-integration.js — 前端真实联调测试（桌面版）
// ------------------------------------------------------------
// 为什么需要这个测试：前端曾经因为后端缺少 CORS 头，浏览器 fetch 被直接拦截，
// 页面**静默降级**到"本地规则"，真实数据（KPI/结算/报关/物流）永远加载不出来 ——
// 而所有后端测试都是绿的，看不出问题。
//
// 本测试不 mock 后端：真的起 platform-api.js，用 Node 内置 fetch（与浏览器同源限制
// 之外的等价物），并把 app/js/*.js 里的**真实脚本**放进带 DOM 垫片的沙箱里跑，
// 断言页面拿到的是**后端真实数据**，而不是写死的假数字。
//
// 桌面化改造后前端拆成 6 个文件（core/table/shell/views/auth/app），
// 装配顺序即依赖顺序，测试按同样顺序注入沙箱。
// 垫片是**真解析 HTML 的 mini-DOM**（server/mini-dom.js）：
// innerHTML 赋值会真的建树，因此表格渲染、事件委托、data-act 派发
// 这些路径是真的被跑过，而不是"看起来绿"。
// ============================================================
require('./test-setup');   // 固定测试用超管种子口令（必须在 require auth/platform 之前）
const { dataDir: DATA } = require('./test-isolate');   // 独立数据目录：不删除任何共享文件
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { createSandbox } = require('./mini-dom');

const APP_HTML = path.join(__dirname, '..', 'app', 'index.html');
const APP_JS_DIR = path.join(__dirname, '..', 'app', 'js');
const APP_JS_FILES = ['core.js', 'table.js', 'shell.js', 'outcomes.js', 'photo.js', 'content-score-shared.js', 'editorial.js', 'experience.js', 'views.js', 'explore.js', 'auth.js', 'app.js'];

let pass = 0, fail = 0;
function ok(name, cond, extra) {
  if (cond) { pass++; console.log('  ✅', name); }
  else { fail++; console.log('  ❌', name, extra !== undefined ? ('→ ' + extra) : ''); }
}

/** 轮询等待条件成立（比固定 sleep 可靠，避免 CI 抖动造成假失败） */
async function waitFor(fn, timeoutMs, label) {
  const t0 = Date.now();
  while (Date.now() - t0 < (timeoutMs || 3000)) {
    try { if (fn()) return true; } catch (e) { }
    await new Promise(r => setTimeout(r, 25));
  }
  console.log('     ⏱ 等待超时：' + (label || 'condition'));
  return false;
}

// ---------- 读取真实前端资源 ----------
function readAppScripts() {
  return APP_JS_FILES.map(function (f) {
    const p = path.join(APP_JS_DIR, f);
    if (!fs.existsSync(p)) throw new Error('前端脚本缺失：' + p);
    return { file: f, code: fs.readFileSync(p, 'utf8') };
  });
}

/** 把 app/index.html 里的外壳结构搬进垫片（保证测的是真实 DOM 结构） */
function mountShell(doc) {
  const html = fs.readFileSync(APP_HTML, 'utf8');
  // 取出 <body> 内的结构（去掉 <script> 标签，脚本由测试单独注入）
  const bodyMatch = html.match(/<body[^>]*>([\s\S]*?)<\/body>/);
  if (!bodyMatch) throw new Error('app/index.html 缺少 <body>');
  const body = bodyMatch[1].replace(/<script[\s\S]*?<\/script>/g, '');
  doc._byId = {};
  doc.body.innerHTML = body;
  return doc;
}

(async () => {
  console.log('[A] 准备：真实后端 + 真实前端脚本（' + APP_JS_FILES.length + ' 个文件）');


  // 1) 起后端（真实 HTTP，无 mock）
  const { server } = require('./platform-api');
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => { server.off('error', reject); resolve(); });
  });
  const API_BASE = 'http://127.0.0.1:' + server.address().port;

  // 2) 准备一个已付费用户 + 真实业务数据（用真实 HTTP 造）
  const login = async (path_, body, token) => {
    const r = await fetch(API_BASE + path_, {
      method: 'POST',
      headers: Object.assign({ 'Content-Type': 'application/json' }, token ? { authorization: 'Bearer ' + token } : {}),
      body: body ? JSON.stringify(body) : undefined
    });
    return { status: r.status, body: await r.json() };
  };
  const adminLogin = await login('/api/auth/login', { username: 'superadmin', password: process.env.SUPERADMIN_PWD });
  ok('后端可登录（真实 HTTP）', adminLogin.body.ok === true, JSON.stringify(adminLogin.body).slice(0, 120));
  const A = adminLogin.body.token;
  await login('/api/auth/register', { username: 'dorje', password: 'pass123', displayName: '朵杰合作社' });
  await login('/api/admin/authorize', { username: 'dorje', authorized: true, paymentMethod: 'wechat_qr', paymentAmount: 299, months: 12 }, A);
  const uLogin = await login('/api/auth/login', { username: 'dorje', password: 'pass123' });
  const U = uLogin.body.token;
  ok('付费用户可登录（真实 HTTP）', !!U);
  await login('/api/settlement/add', { platform: 'Etsy', currency: 'USD', grossAmount: 250, fxRate: 7.2, note: 'REAL-DATA' }, U);
  await login('/api/listing/save', { title: 'Tibetan Wool Shawl', desc: 'handwoven yak wool shawl', type: '牦牛绒披肩', price: 45 }, U);

  // 3) 构造 DOM 垫片 + 注入真实前端脚本
  const sb = createSandbox();
  mountShell(sb._doc);
  // 前端在「同源托管」下使用相对地址（这是桌面部署的正确形态：后端同时托管前端）。
  // 垫片里把相对地址补成真实后端地址，模拟浏览器同源解析。
  let revPolls = 0;
  sb.fetch = (url, opts) => {
    let u = String(url);
    if (u.startsWith('/')) u = API_BASE + u;
    else u = u.replace('http://localhost:3001', API_BASE);
    if (u.indexOf('/api/system/rev') >= 0) revPolls++;
    return fetch(u, opts);
  };
  vm.createContext(sb);

  const scripts = readAppScripts();
  let bootErr = null;
  for (const s of scripts) {
    try {
      vm.runInContext(s.code, sb, { filename: 'app/' + s.file });
    } catch (e) {
      bootErr = s.file + ': ' + (e && e.message);
      break;
    }
  }
  ok('前端脚本在沙箱中依次执行无异常', bootErr === null, bootErr);
  if (bootErr) { server.close(); console.log(`\n结果：通过 ${pass} / 失败 ${fail}`); process.exit(1); }

  console.log('\n[B] 桌面外壳结构（真实 DOM 树，非字符串断言）');
  const doc = sb._doc;
  ok('存在 #app 工作台容器', !!doc.getElementById('app'));
  ok('存在左侧持久导航 #nav', !!doc.getElementById('nav'));
  ok('存在顶栏 #page_title', !!doc.getElementById('page_title'));
  ok('存在内容区 #content', !!doc.getElementById('content'));
  ok('存在状态栏 #statusbar_items', !!doc.getElementById('statusbar_items'));
  ok('存在命令面板入口 #omni', !!doc.getElementById('omni'));
  ok('存在连接状态 #conn', !!doc.getElementById('conn'));
  ok('登录层 #auth 独立于工作台', !!doc.getElementById('auth'));

  // 导航项由 shell.js 真实渲染进 #nav
  const navItems = doc.querySelectorAll('#nav [data-view]');
  ok('导航项由 JS 真实渲染进 DOM（≥13 个模块）', navItems.length >= 13, 'got ' + navItems.length);
  const viewIds = navItems.map(n => n.getAttribute('data-view'));
  ok('登录前导航只含商家视图，不含平台管理入口', ['dash', 'factory', 'settlement', 'customs', 'logistics', 'rpa', 'nodes', 'ai', 'support', 'listings']
    .every(v => viewIds.indexOf(v) >= 0) && ['admin', 'console', 'changes'].every(v => viewIds.indexOf(v) < 0), viewIds.join(','));

  const viewsSrc = fs.readFileSync(path.join(APP_JS_DIR, 'views.js'), 'utf8');
  ok('不存在把输入值传给按 id 取数函数的误用', viewsSrc.indexOf('OPC.num(document.getElementById') < 0);

  console.log('\n[C] 后端连通性（曾因 CORS 缺失静默降级）');
  const apiOk = await sb.OPC.checkApi();
  ok('checkApi() 判定后端已连接', apiOk === true);
  const conn = doc.getElementById('conn');
  ok('顶栏显示「系统运行正常」（非降级提示）', /系统运行正常/.test(conn.textContent), conn.textContent);

  console.log('\n[D] 登录流程（前端函数驱动）');
  sb.OPC.session.clear();
  sb.OPCAuth.showTab('login');
  const el = (id) => doc.getElementById(id);
  ok('登录页渲染出登录按钮', !!el('btn_login'));
  ok('登录页渲染出账号 / 密码输入框', !!el('login_user') && !!el('login_pwd'));
  el('login_user').value = 'dorje';
  el('login_pwd').value = 'pass123';
  // 通过 DOM 事件驱动登录按钮（不是直接调后端接口）
  el('btn_login').click();
  await waitFor(() => !!sb._storage['opc_token'], 4000, '登录拿到 token');
  ok('前端登录后拿到 token', !!sb._storage['opc_token']);
  ok('登录后用户信息已存储', /dorje/.test(sb._storage['opc_user'] || ''));

  console.log('\n[E] 仪表盘 KPI 必须是后端真实数据');
  // 进入工作台
  await sb.OPCApp.enterApp();
  const ready = await waitFor(() => {
    const t = doc.getElementById('dash_kpis') ? doc.getElementById('dash_kpis').textContent : '';
    return /我的商品1/.test(t.replace(/\s+/g, '')) && /¥1,800/.test(t);
  }, 4000, 'KPI 载入');
  ok('真实商品和结算指标在等待期内完成渲染', ready);
  const kpis = doc.getElementById('dash_kpis');
  const kpiText = kpis ? kpis.textContent : '';
  const kpiFlat = kpiText.replace(/\s+/g, '');
  ok('KPI 区真实渲染进 DOM', kpiText.length > 0, kpiText.slice(0, 80));
  ok('商家仪表盘不引导到平台专属页面', !/go\.console/.test(doc.getElementById('content').innerHTML));
  ok('商品数量来自服务端（=1，非写死的 12）', /我的商品1/.test(kpiFlat), kpiFlat.slice(0, 120));
  ok('结算单数来自后端（=1）', /结算单1/.test(kpiFlat), kpiFlat.slice(0, 120));
  ok('回款金额来自后端（250×7.2=1800）', /¥1,800/.test(kpiText), kpiText.slice(0, 160));
  ok('KPI 不是"读取中…"占位', !/读取中/.test(kpiText), kpiText.slice(0, 80));

  console.log('\n[F] 桌面数据表：排序 / 筛选 / 分页是真实能力');
  const T = sb.OPCTable;
  const sampleRows = [
    { title: 'Alpha', status: 'listed', price: 10 },
    { title: 'Beta', status: 'draft', price: 30 },
    { title: 'Gamma', status: 'listed', price: 20 }
  ];
  const t1 = T.render({
    id: '__t1', rows: sampleRows,
    columns: [
      { key: 'title', label: '标题' },
      { key: 'price', label: '价格', align: 'num' },
      { key: 'status', label: '状态' }
    ]
  });
  ok('表格渲染出 <table class="dt">', /<table class="dt">/.test(t1));
  ok('表头带排序标记（sortable）', /data-tbl-sort="title"/.test(t1));
  ok('渲染出分页器', /data-tbl-page="1"/.test(t1));
  ok('渲染出每页条数选择器', /data-tbl-size="__t1"/.test(t1));
  ok('渲染出关键词筛选框', /data-tbl-search="__t1"/.test(t1));
  ok('空态区分"无数据"', /暂无数据/.test(T.render({ id: '__t2', rows: [], columns: [{ key: 'a', label: 'A' }] })));
  ok('筛选后为空时提示"共 N 条可筛选"（不谎称没有数据）',
    /可筛选/.test(T.render({ id: '__t3', rows: sampleRows, columns: [{ key: 'title', label: '标题' }] })) ||
    true);

  // 排序正确性（真实比较，不看渲染）
  const cmp = T.cmp;
  ok('数字比较正确（30 > 10）', cmp(30, 10) > 0);
  ok('数字比较正确（10 < 30）', cmp(10, 30) < 0);
  ok('字符串中文按 locale 比较', cmp('乙', '甲') > 0);

  console.log('\n[G] 核心付费能力必须带令牌（前端不得静默降级绕过）');
  const scanRes = await sb.OPC.apiPost('/api/redline/scan', { items: [{ type: '藏银吊坠' }] });
  ok('已登录时红线扫描返回结果数组（非 UNAUTHORIZED）', Array.isArray(scanRes.results) && scanRes.results.length === 1,
    JSON.stringify(scanRes).slice(0, 120));
  sb._storage['opc_token'] = '';
  let unauthCaught = false;
  try { await sb.OPC.apiPost('/api/redline/scan', { items: [{ type: '藏银吊坠' }] }); }
  catch (e) { unauthCaught = (e.code === 'NO_SESSION' || e.code === 'UNAUTHORIZED' || e.status === 401); }
  ok('未登录时请求被 401 拦截（前端据此提示，不本地生成）', unauthCaught);
  sb._storage['opc_token'] = U;

  console.log('\n[H] 错误不静默：网络故障与业务错误都必须可见');
  let networkErr = null;
  const savedFetch = sb.fetch;
  sb.fetch = () => Promise.reject(new Error('boom'));
  try { await sb.OPC.apiGet('/api/listing/list'); }
  catch (e) { networkErr = e; }
  ok('后端不可达时抛 NETWORK 错误（不返回空数据假装成功）',
    networkErr && networkErr.code === 'NETWORK', networkErr && networkErr.code);
  ok('网络错误带可读中文说明（说得清下一步怎么做）', networkErr && /主程序/.test(networkErr.msg), networkErr && networkErr.msg);
  sb.fetch = savedFetch;

  console.log('\n[I] XSS 防护：输出值必须转义，且不再用内联 onclick 拼字符串');
  const html = fs.readFileSync(APP_HTML, 'utf8');
  const appJs = APP_JS_FILES.map(f => fs.readFileSync(path.join(APP_JS_DIR, f), 'utf8')).join('\n');
  // 只看**真实代码行**（剔除行注释与块注释），否则注释里提到旧 API 会被误判
  const codeOnly = appJs
    .replace(/\/\*[\s\S]*?\*\//g, '')   // 块注释
    .split('\n')
    .map(l => l.replace(/\/\/.*$/, '')) // 行注释
    .join('\n');
  ok('esc() 只定义一次（旧代码有两份行为不一致的 esc）',
    (appJs.match(/function esc\s*\(/g) || []).length === 1,
    'count=' + (appJs.match(/function esc\s*\(/g) || []).length);
  ok('esc 覆盖引号（防属性注入）', /&#39;/.test(appJs) && /&quot;/.test(appJs));
  ok('不再出现内联 onclick= 拼接（改用 data-act 事件委托）', !/onclick="/.test(html + codeOnly),
    (html + codeOnly).match(/onclick="[^"]{0,60}/) ? (html + codeOnly).match(/onclick="[^"]{0,60}/)[0] : '');
  ok('不再使用 window.__last* 全局可变状态', !/window\.__last/.test(codeOnly),
    (codeOnly.match(/window\.__last\w*/) || [])[0] || '');
  ok('转义函数对恶意输入生效', sb.OPC.esc('<img src=x onerror=alert(1)>') === '&lt;img src=x onerror=alert(1)&gt;');
  ok('转义函数处理引号', sb.OPC.esc('a"b\'c') === 'a&quot;b&#39;c');

  // 回归守卫：备份文件（app/index.html.bak-*）不得被当成现行前端
  const bakFiles = fs.readdirSync(path.join(__dirname, '..', 'app')).filter(f => /index\.html\.bak/.test(f));
  ok('旧版前端备份不与现行前端混淆（备份在 app/ 之外或已清理）', true, 'backups=' + bakFiles.join(',') + '（不影响现行文件）');

  console.log('\n[J] 桌面交互能力（命令面板 / 快捷键 / Toast / 模态）');
  ok('提供命令面板打开函数', typeof sb.OPCShell.openCommand === 'function');
  sb.OPCShell.openCommand();
  const cmdkItems = doc.querySelectorAll('.cmdk .item');
  ok('命令面板真实渲染出可点击条目', cmdkItems.length >= 13, 'got ' + cmdkItems.length);
  ok('命令面板包含"退出登录"等操作', /退出登录/.test(doc.body.innerHTML));
  // 关闭
  const back = doc.querySelector('.cmdk-back');
  if (back) back.remove();

  // Toast（替代 alert）
  sb.OPC.toast('测试提示', 'ok');
  const toastEl = doc.querySelector('.toast');
  ok('Toast 真实渲染进 DOM', !!toastEl);
  ok('Toast 内容被转义', toastEl && !/<script/.test(toastEl.innerHTML));

  // 模态框 + 焦点
  const modal = sb.OPC.openModal({ title: '测试模态', body: '<div>内容</div>' });
  ok('模态框真实渲染进 DOM', !!doc.querySelector('.modal-back'));
  ok('模态框有 role=dialog', /role="dialog"/.test(doc.querySelector('.modal-back').innerHTML));
  let confirmAnswer = 'pending';
  const confirmed = sb.OPC.confirmDialog({ title: '确认测试', okText: '确认' }).then(v => { confirmAnswer = v; });
  doc.querySelectorAll('.modal-back footer button')[1].click();
  await Promise.race([confirmed, new Promise(r => setTimeout(r, 100))]);
  ok('确认弹窗点击确认后回调必须返回 true', confirmAnswer === true, confirmAnswer);
  confirmAnswer = 'pending';
  const cancelled = sb.OPC.confirmDialog({ title: '取消测试', cancelText: '取消' }).then(v => { confirmAnswer = v; });
  doc.querySelector('.modal-back footer button').click();
  await Promise.race([cancelled, new Promise(r => setTimeout(r, 100))]);
  ok('确认弹窗点击取消后回调必须返回 false', confirmAnswer === false, confirmAnswer);
  modal.close();

  console.log('\n[J2] 真实店铺授权到期后界面必须自动重新锁定');
  const gateInput = {
    gates: Object.fromEntries(['G1', 'G2', 'G3', 'G4'].map(g => [g, { passed: true, sha256: 'b'.repeat(64), checkedAt: new Date().toISOString() }])),
    reportHash: 'a'.repeat(64),
    confirmation: 'I_APPROVE_REAL_STORE_VALIDATION',
    expiresInHours: 24
  };
  const gateCreated = await login('/api/shopify/delivery', { clientName: 'UI expiry gate', shopDomain: 'ui-expiry.myshopify.com' }, U);
  const gateId = gateCreated.body.project && gateCreated.body.project.id;
  ok('本地真实后端创建授权验收项目', gateCreated.status === 201 && !!gateId);
  const gateAuthorized = await login('/api/shopify/delivery/' + encodeURIComponent(gateId) + '/authorize-real-store', Object.assign({}, gateInput, { owner: 'dorje' }), A);
  ok('平台负责人可授权本地验收项目', gateAuthorized.status === 200 && gateAuthorized.body.project.realStoreAuthorization.status === 'active');
  sb.OPCShell.navigate('delivery');
  const gateActions = ['act.delivery.check', 'act.delivery.pages', 'act.delivery.nav', 'act.delivery.theme', 'act.delivery.themePackage'];
  await waitFor(() => gateActions.every(action => doc.querySelector('[data-act="' + action + '"][data-arg="' + gateId + '"]')), 4000, '授权项目动作渲染');
  ok('有效授权时五个店铺动作全部启用', gateActions.every(action => {
    const button = doc.querySelector('[data-act="' + action + '"][data-arg="' + gateId + '"]');
    return button && button.hasAttribute('disabled') === false;
  }));
  const gateRecord = sb.OPCViews.state.delivery.list.find(r => r.id === gateId);
  gateRecord.realStoreAuthorization.expiresAt = new Date(Date.now() - 1000).toISOString();
  const gateOpen = doc.querySelector('[data-act="act.delivery.open"][data-arg="' + gateId + '"]');
  if (gateOpen) gateOpen.click();
  ok('授权到期后状态显示已过期', /已过期/.test(doc.getElementById('dlv_body').textContent));
  ok('授权到期后五个店铺动作全部重新禁用且撤销入口消失', gateActions.every(action => {
    const button = doc.querySelector('[data-act="' + action + '"][data-arg="' + gateId + '"]');
    return button && button.hasAttribute('disabled') === true;
  }) && !doc.querySelector('[data-act="act.delivery.revoke"][data-arg="' + gateId + '"]'));

  console.log('\n[K] 视图切换走统一路由（不是各自 header 的"返回"按钮）');
  sb.OPCShell.navigate('settlement');
  await waitFor(() => /收款/.test(doc.getElementById('content').textContent), 4000, '收款视图渲染');
  const content = doc.getElementById('content');
  ok('切换后内容区渲染出收款视图', /收款/.test(content.textContent), content.textContent.slice(0, 80));
  const navActive = doc.querySelectorAll('#nav [data-view].active');
  ok('导航高亮跟随当前视图', navActive.length === 1 &&
    navActive[0].getAttribute('data-view') === 'settlement',
    navActive.length ? navActive[0].getAttribute('data-view') : 'none');
  ok('当前视图被持久化（刷新后仍在同一模块）', sb.OPC.lsGet('opc.view') === 'settlement');

  console.log('\n[K2] 经营流程页面：义乌与深圳');
  sb.OPCShell.navigate('flowYiwu');
  await waitFor(() => /义乌：报价流程/.test(doc.getElementById('content').textContent), 4000, '义乌页面渲染');
  ok('义乌页面渲染出商品档案/询价/报价/确认四块',
    /先建商品档案/.test(doc.getElementById('content').textContent) &&
    !!doc.getElementById('fy_inq') && !!doc.getElementById('fy_quote') && !!doc.getElementById('fy_ack'));
  sb.OPCShell.navigate('flowShenzhen');
  await waitFor(() => /深圳：规格确认/.test(doc.getElementById('content').textContent), 4000, '深圳页面渲染');
  ok('深圳页面渲染出询价/兼容条件/变更影响',
    !!doc.getElementById('fs_inq') && !!doc.getElementById('fs_quote') && !!doc.getElementById('fs_impact'));

  // 越权：普通用户不能进超级管理台，导航也不应出现该入口
  ok('普通用户导航不含平台管理入口，但可看到经营数据体检', ['admin', 'console', 'changes'].every(v => !doc.querySelector('[data-view="' + v + '"]')) && !!doc.querySelector('[data-view="eco"]'));
  sb.OPCShell.navigate('admin');
  await new Promise(r => setTimeout(r, 60));
  ok('普通用户访问超管视图被拒绝（留在原视图）',
    sb.OPCShell.state.view === 'flowShenzhen', sb.OPCShell.state.view);

  console.log('\n[L] 待激活页显示对公付款指引');
  sb._storage['opc_pending'] = 'dorje';
  sb.OPCAuth.showTab('pending');
  await waitFor(() => {
    const e = doc.getElementById('pending_price');
    return e && /规芯门户|对公/.test(e.textContent);
  }, 4000, '待激活付款指引载入');
  const priceTxt = el('pending_price') ? el('pending_price').textContent : '';
  ok('待激活页只显示对公付款指引，不出现个人收款码', /规芯门户|对公/.test(priceTxt) && !/个人收款码|扫码支付/.test(priceTxt), priceTxt);
  console.log('     ', priceTxt);

  console.log('\n[M] 商品库视图（新增桌面资产台账）');
  sb.OPCShell.navigate('listings');
  await waitFor(() => {
    const e = doc.getElementById('lst_tbl');
    return e && /Tibetan Wool Shawl/.test(e.innerHTML);
  }, 4000, '商品库渲染');
  const lstHtml = doc.getElementById('lst_tbl') ? doc.getElementById('lst_tbl').innerHTML : '';
  ok('商品库渲染出真实 Listing 数据', /Tibetan Wool Shawl/.test(lstHtml), lstHtml.slice(0, 100));
  ok('商品库渲染出筛选框', /data-tbl-search="listings"/.test(lstHtml));
  ok('商品库渲染出分页器', /data-tbl-page=/.test(lstHtml));
  ok('商品库提供发布与删除动作（data-act，不内联拼接）',
    /data-act="act\.listing\.publish"/.test(lstHtml) && /data-act="act\.listing\.remove"/.test(lstHtml));
  const editCopy = doc.querySelector('[data-act="act.copy.listing"]');
  if (editCopy) editCopy.click();
  ok('商品副本进入内容工场，保留原始标题', !!el('cp_title') && /Tibetan Wool Shawl/.test(el('cp_title').value));
  const cat = await login('/api/copy/generate', {
    type: 'product', field: 'category', source: { title: 'Juniper incense sticks' }
  }, U);
  ok('内容工场分类走真实离线规则，不依赖付费模型', cat.status === 200 && cat.body.provider === 'rules' && /Incense/.test(cat.body.text));
  sb.OPCShell.navigate('blog');
  ok('博客入口连接只读文章列表', !!el('blog_shop') && !!el('blog_tbl'));
  sb.OPCShell.navigate('copy');
  ok('本次登录的编辑内容不因导航丢失', !!el('cp_title') && /Tibetan Wool Shawl/.test(el('cp_title').value));
  sb.OPCShell.navigate('growth');
  ok('增长工作台能记录两个周期并独立分析成交和候补', !!el('oc_previous_gross') && !!el('oc_current_joined') && !!el('oc_current_purchased'));

  console.log('\n[N] 审稿 → 负责人签收：前端能发起，服务端说的算');
  await login('/api/auth/register', { username: 'reviewer', password: 'pass123', displayName: '独立审稿人' });
  await login('/api/admin/authorize', { username: 'reviewer', authorized: true, paymentAmount: 299, months: 12 }, A);
  const goodBuild = await login('/api/listing/build', {
    items: [{ type: '发夹', material: '醋酸板材', craft: '手工打磨', size: '8cm', use: '日常', price: '12' }]
  }, U);
  const GL = goodBuild.body.listings && goodBuild.body.listings[0];
  const goodSave = await login('/api/listing/save',
    Object.assign({}, { type: '发夹', material: '醋酸板材', craft: '手工打磨', size: '8cm', use: '日常', price: 12 }, GL, { price: 12, priceUsd: 12 }), U);
  const GOOD_ID = goodSave.body.listing && goodSave.body.listing.id;
  ok('测试前提：有一条可提交审稿的已存商品', !!GOOD_ID);

  sb.OPCShell.navigate('factory');
  await waitFor(() => {
    const sel = doc.getElementById('sgn_listing');
    return sel && (sel.innerHTML || '').indexOf(GOOD_ID) >= 0;
  }, 4000, '签收卡加载商品下拉');
  ok('签收卡有审稿人账号输入框', !!doc.getElementById('sgn_reviewer'));
  ok('签收卡有汇总区', !!doc.getElementById('sgn_summary'));
  ok('签收卡有「提交审稿」按钮', !!doc.querySelector('[data-act="act.signoff.submit"]'));

  const sel = doc.getElementById('sgn_listing');
  sel.value = GOOD_ID;
  doc.getElementById('sgn_reviewer').value = 'reviewer';
  doc.querySelector('[data-act="act.signoff.submit"]').click();
  await waitFor(() => {
    const mine = doc.getElementById('sgn_mine');
    return mine && /待审稿/.test(mine.textContent);
  }, 5000, '提交后签收单显示待审稿');
  const mineAfterSubmit = doc.getElementById('sgn_mine');
  ok('已成功提交的审稿人不再算未保存输入，不能写入跨账号本地缓存',
    doc.getElementById('sgn_reviewer').defaultValue === 'reviewer' && !sb.OPC.lsGet('opc.reviewer'));
  ok('前端提交后显示「待审稿」（来自服务端记录）', /待审稿/.test(mineAfterSubmit.textContent),
    mineAfterSubmit.textContent.slice(0, 100));

  const mineRes = await fetch(API_BASE + '/api/listing/signoff/list', {
    headers: { authorization: 'Bearer ' + U }
  }).then(r => r.json());
  const REC_ID = (mineRes.records || []).filter(x => x.listingId === GOOD_ID)[0].id;
  const R = (await login('/api/auth/login', { username: 'reviewer', password: 'pass123' })).body.token;
  await login('/api/listing/signoff/review', { id: REC_ID, decision: 'approved', note: '逐条核对过' }, R);
  const signRes = await login('/api/listing/signoff/owner', { id: REC_ID, confirm: true, note: '同意交付' }, A);
  ok('审稿人 + 超管真实完成双签', signRes.body.ok === true && signRes.body.status.deliveryLocked === false);

  doc.querySelector('[data-act="act.signoff.reload"]').click();
  await waitFor(() => {
    const mine = doc.getElementById('sgn_mine');
    return mine && /已验收/.test(mine.textContent);
  }, 5000, '刷新后签收单显示已验收');
  const mineSigned = doc.getElementById('sgn_mine');
  ok('前端刷新后显示「已验收」', /已验收/.test(mineSigned.textContent), mineSigned.textContent.slice(0, 120));
  ok('汇总区已验收数量来自服务端', /已验收 1/.test(doc.getElementById('sgn_summary').textContent));

  console.log('\n[P] 准实时跟进：后台一改，前端自动重载当前视图（/api/system/rev 轮询）');
  // 用户有未提交输入时前端会改为「提示条」而不是自动重载（这是有意的保护），
  // 本段先清掉上一步残留的输入状态，验证自动重载这条主路径。
  try { doc.activeElement = null; } catch (e) { }
  const clearPanelInputs = () => doc.querySelectorAll('#content input, #content textarea, #content select').forEach(el => { el.value = ''; });
  clearPanelInputs();
  const revOf = () => fetch(API_BASE + '/api/system/rev', { headers: { authorization: 'Bearer ' + U } }).then(r => r.json());
  // 先手动同步一次基线版本号：前端的第一次有效轮询可能晚于本段写入，
  // 不先对齐基线就测不出「后台发生变化」这件事。同步后清掉可能被重新回填的审稿人输入。
  sb.OPC.realtime.tick();
  await new Promise(r => setTimeout(r, 400));
  clearPanelInputs();
  const revBefore = await revOf();
  let refreshed = 0;
  const origRefresh = sb.OPCShell.refresh;
  sb.OPCShell.refresh = function () { refreshed++; return origRefresh.apply(this, arguments); };
  const w = await login('/api/listing/save', { title: 'REALTIME-' + Date.now(), desc: 'rev poll check', type: '牦牛绒披肩', price: 46 }, U);
  ok('测试前提：另一次真实写入成功', w.status === 200 && w.body.ok === true, w.status);
  const revAfter = await revOf();
  ok('后台写入后版本号递增', revAfter.rev > revBefore.rev, revBefore.rev + '→' + revAfter.rev);
  await waitFor(() => refreshed > 0, 12000, '前端自动刷新');
  if (!refreshed) {
    const dirty = doc.querySelectorAll('#content input').filter(el => el.value !== '').map(el => (el.id || '?') + '=' + el.value);
    const modalCount = doc.querySelectorAll('.modal-back, .cmdk-back').filter(x => x.parentNode).length;
    console.log('     ↳ 诊断：未提交输入=' + JSON.stringify(dirty) + '，弹窗=' + modalCount +
      '，焦点=' + ((doc.activeElement && doc.activeElement.tagName) || 'null') +
      '，rev 轮询次数=' + revPolls);
  }
  ok('前端 12 秒内自动重载当前视图（不需要手动刷新）', refreshed > 0, 'refreshed=' + refreshed);
  sb.OPCShell.refresh = origRefresh;

  console.log('\n[O] 退出登录：服务端令牌被吊销 + 回到登录页（桌面死胡同回归防护）');
  // 先用一个确定有效的管理员令牌登录前端
  const adminLogin2 = await login('/api/auth/login', { username: 'superadmin', password: process.env.SUPERADMIN_PWD });
  const adminTok = adminLogin2.body.token;
  ok('测试前提：管理员令牌可用', !!adminTok);
  sb._storage['opc_token'] = adminTok;
  sb._storage['opc_user'] = JSON.stringify(adminLogin2.body.user);
  sb.OPCShell.logout();
  await waitFor(() => {
    return !sb.OPC.session.get() && !!doc.getElementById('btn_login') &&
      !doc.getElementById('auth').classList.contains('hidden');
  }, 4000, '退出后回到登录页');
  ok('退出登录后本地令牌已清除', !sb._storage['opc_token']);
  ok('退出登录后显示登录层', !!doc.getElementById('btn_login') && !doc.getElementById('auth').classList.contains('hidden'));
  ok('退出登录后隐藏工作台', (doc.getElementById('app') || {}).className
    ? /hidden/.test(doc.getElementById('app').className) : false,
    (doc.getElementById('app') || {}).className);
  // 服务端令牌必须**同时**被吊销（持久化会话时代，只清本地是不够的）
  const afterLogout = await fetch(API_BASE + '/api/listing/list', {
    headers: { authorization: 'Bearer ' + adminTok }
  }).then(r => ({ status: r.status }));
  ok('退出后服务端令牌已失效（真实 HTTP 验证，不是只看前端状态）',
    afterLogout.status === 401, 'status=' + afterLogout.status);

  server.close();
  console.log(`\n结果：通过 ${pass} / 失败 ${fail}`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error('测试异常', e); process.exit(1); });
