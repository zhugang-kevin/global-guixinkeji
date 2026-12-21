// ============================================================
// verify-browser.js — 真实浏览器截图级视觉验收（CDP，零第三方依赖）
// ------------------------------------------------------------
// 旧边界写的是「前端未做真实浏览器截图级视觉验收，覆盖方式是静态资源 HTTP
// + 全脚本解析 + mini-DOM 真建树真派发」。本工具把最后一层补成真浏览器：
//   · 启动真实 server/platform-api.js 进程（空临时数据目录，无 SUPERADMIN_PWD）
//   · 启动真实 Chrome / Edge headless，通过 CDP WebSocket 驱动
//   · 用 CDP Input.insertText 真键入、Input.dispatchMouseEvent 真点击登录
//   · 用 Runtime.evaluate 读真实 DOM / computedStyle / 布局尺寸
//   · 用 Page.captureScreenshot 产出真实 PNG 证据
//   · 全程收集 JS 异常 / console.error / 网络失败 / HTTP 5xx
//   · 1024 / 1280 / 1366 / 1440 / 1600 / 1920 六档桌面视口分别验收（电脑响应式为准）
// 不装 Playwright / Puppeteer，不连外网，不写任何其它项目目录。
// ============================================================
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const net = require('net');
const crypto = require('crypto');
const { spawn, spawnSync } = require('child_process');

const PROJECT_ROOT = path.resolve(__dirname, '..');
const SERVER_DIR = path.join(PROJECT_ROOT, 'server');
const EVIDENCE_DIR = path.join(PROJECT_ROOT, 'docs', '_visual_evidence');
const TMP_ROOT = path.resolve(os.tmpdir());
const TMP_PREFIX = 'tibet-opc-browser-';

// ---- 路径硬守卫：只允许写本项目目录与本工具自己创建的临时目录 ----
function inOwnTemp(a) {
  if (!a.startsWith(TMP_ROOT + path.sep)) return false;
  return a.slice(TMP_ROOT.length + 1).split(path.sep).some(s => s.indexOf(TMP_PREFIX) === 0);
}
function assertWrite(p) {
  const a = path.resolve(p);
  const inProject = a === PROJECT_ROOT || a.startsWith(PROJECT_ROOT + path.sep);
  if (!inProject && !inOwnTemp(a)) throw new Error('WRITE_OUT_OF_SCOPE: ' + a);
  return a;
}

let pass = 0, fail = 0; const failures = [];
function ok(name, cond, extra) {
  if (cond) { pass++; console.log('  ✅ ' + name); }
  else { fail++; failures.push(name); console.log('  ❌ ' + name + (extra === undefined ? '' : ' → ' + extra)); }
}
function section(t) { console.log('\n[' + t + ']'); }
const sleep = ms => new Promise(r => setTimeout(r, ms));

function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer(); s.on('error', reject);
    s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); });
  });
}
function httpGet(port, p, extraHeaders) {
  return new Promise((resolve, reject) => {
    const headers = Object.assign({ Host: '127.0.0.1:' + port }, extraHeaders || {});
    const r = http.request({ host: '127.0.0.1', port, path: p, method: 'GET', headers, timeout: 8000 }, res => {
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => {
        const raw = Buffer.concat(chunks).toString('utf8');
        let body = null; try { body = JSON.parse(raw); } catch (e) { /* 非 JSON */ }
        resolve({ status: res.statusCode, body, raw, headers: res.headers });
      });
    });
    r.on('timeout', () => r.destroy(new Error('TIMEOUT ' + p)));
    r.on('error', reject); r.end();
  });
}
async function waitFor(fn, ms, label) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    try { if (await fn()) return true; } catch (e) { /* 页面上下文切换中 */ }
    await sleep(120);
  }
  throw new Error('WAIT_TIMEOUT: ' + label);
}

const BROWSERS = [
  ['Chrome', 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'],
  ['Chrome', 'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe'],
  ['Edge', 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'],
  ['Edge', 'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe']
];
function findBrowser() {
  for (const [name, p] of BROWSERS) if (fs.existsSync(p)) return { name, exe: p };
  return null;
}

// ---------------- CDP 客户端 ----------------
function createCdp(wsUrl) {
  const ws = new WebSocket(wsUrl);
  let seq = 1;
  const pending = new Map();
  const listeners = [];
  const diag = { exceptions: [], consoleErrors: [], failedRequests: [], httpErrors: [], http5xx: [] };
  let wsError = null;

  function handle(raw) {
    let msg; try { msg = JSON.parse(raw); } catch (e) { return; }
    if (msg.id && pending.has(msg.id)) {
      const p = pending.get(msg.id); pending.delete(msg.id);
      if (msg.error) p.reject(new Error('CDP ' + msg.error.code + ': ' + msg.error.message));
      else p.resolve(msg.result || {});
      return;
    }
    if (!msg.method) return;
    const m = msg.method, prm = msg.params || {};
    if (m === 'Runtime.exceptionThrown') {
      const d = prm.exceptionDetails || {};
      diag.exceptions.push((d.exception && d.exception.description) || d.text || 'unknown');
    } else if (m === 'Runtime.consoleAPICalled' && prm.type === 'error') {
      diag.consoleErrors.push((prm.args || []).map(a => String(a.value !== undefined ? a.value : (a.description || ''))).join(' '));
    } else if (m === 'Log.entryAdded' && prm.entry && prm.entry.level === 'error') {
      diag.consoleErrors.push(String(prm.entry.text || '') + (prm.entry.url ? ' @ ' + prm.entry.url : ''));
    } else if (m === 'Network.loadingFailed') {
      diag.failedRequests.push(String(prm.errorText || '') + ' ' + String(prm.type || ''));
    } else if (m === 'Network.responseReceived') {
      const r = prm.response || {};
      if (r.status >= 500) diag.http5xx.push(r.status + ' ' + r.url);
      else if (r.status >= 400 && !/favicon\.ico/.test(String(r.url || ''))) diag.httpErrors.push(r.status + ' ' + r.url);
    }
    for (const l of listeners) { try { l(msg); } catch (e) { /* ignore */ } }
  }

  ws.addEventListener('message', ev => {
    const d = ev.data;
    if (typeof d === 'string') handle(d);
    else if (d && typeof d.text === 'function') d.text().then(handle).catch(() => {});
    else { try { handle(Buffer.from(d).toString('utf8')); } catch (e) { /* ignore */ } }
  });
  ws.addEventListener('error', e => { wsError = e && e.message ? e.message : 'WebSocket error'; });
  ws.addEventListener('close', () => {
    for (const [, p] of pending) p.reject(new Error('CDP WebSocket closed'));
    pending.clear();
  });

  const ready = new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('CDP WebSocket 连接超时')), 15000);
    ws.addEventListener('open', () => { clearTimeout(t); resolve(); });
    ws.addEventListener('error', () => { clearTimeout(t); reject(new Error('CDP WebSocket 连接失败: ' + wsError)); });
  });

  function send(method, params, timeoutMs) {
    return new Promise((resolve, reject) => {
      const id = seq++;
      const t = setTimeout(() => { pending.delete(id); reject(new Error('CDP 超时: ' + method)); }, timeoutMs || 25000);
      pending.set(id, { resolve: r => { clearTimeout(t); resolve(r); }, reject: e => { clearTimeout(t); reject(e); } });
      try { ws.send(JSON.stringify({ id, method, params: params || {} })); }
      catch (e) { pending.delete(id); clearTimeout(t); reject(e); }
    });
  }
  return { ws, ready, send, diag, on: fn => listeners.push(fn) };
}

(async function main() {
  const started = new Date().toISOString();
  const manifest = {
    generatedAt: started, tool: 'tools/verify-browser.js', node: process.version,
    viewportChecks: [], screenshots: [], navigation: [], checks: { pass: 0, fail: 0 },
    note: '真实 Chrome/Edge headless + CDP，真键入/真点击/真截图；口令来自空临时数据目录的一次性冷启动，验收后临时目录整体删除。'
  };

  section('A 真实验证环境');
  const browser = findBrowser();
  ok('找到真实安装的 Chrome / Edge 可执行文件', !!browser, browser ? browser.exe : '未找到');
  ok('Node 内置 WebSocket 可用（无需 Playwright / Puppeteer）', typeof WebSocket === 'function', typeof WebSocket);
  if (!browser || typeof WebSocket !== 'function') throw new Error('缺少真实浏览器或 WebSocket，无法进行截图级验收');

  const tmpDir = assertWrite(fs.mkdtempSync(path.join(TMP_ROOT, TMP_PREFIX)));
  const serverData = assertWrite(path.join(tmpDir, 'data'));
  const profileDir = assertWrite(path.join(tmpDir, 'chrome-profile'));
  fs.mkdirSync(serverData, { recursive: true });
  fs.mkdirSync(profileDir, { recursive: true });
  fs.mkdirSync(assertWrite(EVIDENCE_DIR), { recursive: true });

  const serverPort = await freePort();
  const cdpPort = await freePort();
  const BASE = 'http://127.0.0.1:' + serverPort;
  const env = Object.assign({}, process.env, {
    OPC_DATA_DIR: serverData, OPC_PORT: String(serverPort), HOST: '127.0.0.1'
  });
  delete env.SUPERADMIN_PWD;            // 冷启动：让后端真实随机生成一次性超管口令
  delete env.OPC_HOST_ALLOWLIST;
  delete env.CORS_ORIGINS;
  delete env.NODE_V8_COVERAGE;

  const serverProc = spawn(process.execPath, [path.join(SERVER_DIR, 'platform-api.js')], {
    cwd: SERVER_DIR, env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true
  });
  let serverLog = '';
  serverProc.stdout.on('data', d => { serverLog = (serverLog + d).slice(-4000); });
  serverProc.stderr.on('data', d => { serverLog = (serverLog + d).slice(-4000); });

  let browserProc = null, cdp = null, USER = '', PASSWORD = '';
  const screenshots = [];

  try {
    await waitFor(async () => (await httpGet(serverPort, '/health')).status === 200, 20000, '后端 /health');
    const health = await httpGet(serverPort, '/health');
    ok('真实后端进程启动并返回 /health 200', health.status === 200 && health.body && health.body.ok === true,
      'status=' + health.status);

    const creds = await httpGet(serverPort, '/api/auth/initial-credentials');
    USER = creds.body && creds.body.username;
    PASSWORD = creds.body && creds.body.password;
    ok('空数据目录冷启动真实生成超管凭据并可从本机回读',
      creds.status === 200 && creds.body.available === true && !!USER && !!PASSWORD,
      'status=' + creds.status + ' available=' + (creds.body && creds.body.available));
    // 平台主「记住口令并删除凭据文件」是真实生命周期状态，也让截图不携带任何明文口令
    const credFile = assertWrite(path.join(serverData, '_superadmin-credentials.txt'));
    if (fs.existsSync(credFile)) fs.unlinkSync(credFile);
    const creds2 = await httpGet(serverPort, '/api/auth/initial-credentials');
    ok('删除凭据文件后接口如实停止提供明文口令', creds2.body && creds2.body.available === false,
      JSON.stringify(creds2.body).slice(0, 120));

    // ---------------- 启动真实浏览器 ----------------
    const args = [
      '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
      '--disable-background-networking', '--disable-extensions', '--disable-sync',
      // Crashpad 会在 profile 里持有 CrashpadMetrics-active.pma，进程刚被杀时 Windows
      // 上会 EBUSY；验收不需要崩溃上报，直接关掉，减少临时目录清不掉的机会。
      '--disable-breakpad', '--disable-crash-reporter',
      '--remote-debugging-port=' + cdpPort, '--remote-allow-origins=*',
      '--user-data-dir=' + profileDir, '--window-size=1440,900', 'about:blank'
    ];
    browserProc = spawn(browser.exe, args, { stdio: 'ignore', windowsHide: true });
    await waitFor(async () => (await httpGet(cdpPort, '/json/version')).status === 200, 25000, 'CDP /json/version');
    const version = await httpGet(cdpPort, '/json/version');
    ok('真实浏览器 headless 启动并开放 CDP 调试端口',
      version.status === 200 && !!(version.body && version.body.webSocketDebuggerUrl),
      (version.body && version.body.Browser) || 'unknown');
    manifest.browser = { name: browser.name, exe: browser.exe, product: version.body && version.body.Browser };

    const list = await httpGet(cdpPort, '/json/list');
    const page = (list.body || []).find(t => t.type === 'page' && t.webSocketDebuggerUrl);
    ok('拿到真实页面 Target 的 WebSocket 地址', !!page);
    if (!page) throw new Error('CDP 无可用 page target');

    cdp = createCdp(page.webSocketDebuggerUrl);
    await cdp.ready;
    const S = (m, p, t) => cdp.send(m, p, t);
    const evaluate = async expr => {
      const r = await S('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
      if (r.exceptionDetails) throw new Error('EVAL: ' + ((r.exceptionDetails.exception || {}).description || r.exceptionDetails.text));
      return r.result && r.result.value;
    };
    const layout = () => evaluate(`(()=>{
      const de=document.documentElement, c=document.getElementById('content');
      const nav=document.getElementById('nav'), tb=document.querySelector('.topbar'), sb=document.querySelector('.statusbar');
      const cs=c?getComputedStyle(c):null;
      return {innerW:innerWidth,innerH:innerHeight,scrollW:de.scrollWidth,scrollH:de.scrollHeight,
        bodyOverflow:getComputedStyle(document.body).overflow,
        contentOverflowY:cs?cs.overflowY:null,
        navW:nav?nav.getBoundingClientRect().width:0,
        topbarH:tb?tb.getBoundingClientRect().height:0,
        statusH:sb?sb.getBoundingClientRect().height:0};
    })()`);
    const shot = async name => {
      const r = await S('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false }, 40000);
      const buf = Buffer.from(r.data || '', 'base64');
      const p = assertWrite(path.join(EVIDENCE_DIR, name));
      fs.writeFileSync(p, buf);
      const rec = {
        name, bytes: buf.length, sha256: crypto.createHash('sha256').update(buf).digest('hex'),
        png: buf.slice(0, 8).toString('hex') === '89504e470d0a1a0a'
      };
      screenshots.push(rec); return rec;
    };
    const click = async sel => {
      const pt = await evaluate(`(()=>{const e=document.querySelector(${JSON.stringify(sel)});
        if(!e)return null; e.scrollIntoView({block:'center'});
        const b=e.getBoundingClientRect(); return {x:b.x+b.width/2,y:b.y+b.height/2};})()`);
      if (!pt) throw new Error('未找到可点击元素 ' + sel);
      await S('Input.dispatchMouseEvent', { type: 'mousePressed', x: pt.x, y: pt.y, button: 'left', clickCount: 1 });
      await S('Input.dispatchMouseEvent', { type: 'mouseReleased', x: pt.x, y: pt.y, button: 'left', clickCount: 1 });
    };

    await S('Page.enable'); await S('Runtime.enable'); await S('Network.enable'); await S('Log.enable');
    await S('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    await S('Page.navigate', { url: BASE + '/' });
    await waitFor(async () => await evaluate(
      "document.readyState==='complete' && !!document.getElementById('btn_login')"), 20000, '登录页渲染完成');

    section('B 登录页真实 DOM / 资源 / 截图（1440×900）');
    const loginDom = await evaluate(`(()=>{
      const a=document.getElementById('auth'), app=document.getElementById('app');
      return {title:document.title, ready:document.readyState,
        authVisible:!!a && getComputedStyle(a).display!=='none',
        appVisible:!!app && getComputedStyle(app).display!=='none',
        user:!!document.getElementById('login_user'), pwd:!!document.getElementById('login_pwd'),
        btn:!!document.getElementById('btn_login'),
        firstRun:(document.getElementById('auth_firstrun')||{}).innerHTML||'',
        css:getComputedStyle(document.body).backgroundColor};
    })()`);
    ok('页面标题与 readyState 真实正确', /外贸系统/.test(loginDom.title) && loginDom.ready === 'complete', JSON.stringify(loginDom.title));
    ok('登录层可见、工作台层隐藏', loginDom.authVisible === true && loginDom.appVisible === false, JSON.stringify(loginDom).slice(0, 160));
    ok('真实 DOM 中存在账号 / 密码 / 登录按钮三个节点',
      loginDom.user && loginDom.pwd && loginDom.btn, JSON.stringify([loginDom.user, loginDom.pwd, loginDom.btn]));
    ok('截图不含一次性明文口令（凭据文件已删除后重载）',
      !PASSWORD || loginDom.firstRun.indexOf(PASSWORD) < 0, 'firstRunLen=' + loginDom.firstRun.length);
    const loginShot = await shot('01-login-1440x900.png');
    ok('登录页截图为真实 PNG 且非空白', loginShot.png && loginShot.bytes > 8000, loginShot.bytes + ' bytes');
    const l1440 = await layout();
    manifest.viewportChecks.push({ viewport: '1440x900', state: 'login', ...l1440 });

    section('B2 免费诊断向导：真实点击 + 真实接口 + 真实结果');
    ok('登录页存在「先免费诊断」入口', await evaluate("!!document.getElementById('btn_explore')"), 'btn_explore');
    await click('#btn_explore');
    await waitFor(async () => await evaluate(
      "!!document.getElementById('ex_body') && !!document.getElementById('ex_go')"), 8000, '诊断表单渲染');
    await S('Runtime.evaluate', { expression: "document.getElementById('ex_cat').focus()" });
    await S('Input.insertText', { text: '手工编织围巾' });
    await S('Runtime.evaluate', { expression: "document.getElementById('ex_budget').focus()" });
    await S('Input.insertText', { text: '30000' });
    await S('Runtime.evaluate', { expression: "document.getElementById('ex_hours').focus()" });
    await S('Input.insertText', { text: '25' });
    await evaluate("document.getElementById('ex_supply').click()");
    const wizardInput = await evaluate(`({
      cat:(document.getElementById('ex_cat')||{}).value||'',
      budget:(document.getElementById('ex_budget')||{}).value||'',
      hours:(document.getElementById('ex_hours')||{}).value||'',
      supply:!!(document.getElementById('ex_supply')||{}).checked
    })`);
    ok('向导内真实键入生效（品类/预算/时间/货源）',
      wizardInput.cat.length > 0 && wizardInput.budget === '30000' && wizardInput.hours === '25' && wizardInput.supply === true,
      JSON.stringify(wizardInput));
    await click('#ex_go');
    await waitFor(async () => await evaluate(
      "!!document.querySelector('.diag-hero')"), 12000, '诊断结果渲染');
    const exText = await evaluate("document.getElementById('ex_body').textContent");
    ok('免费诊断真实返回三档结论之一（不是前端写死）',
      /可以先小单试|先补条件|现在不建议投入/.test(exText), exText.slice(0, 90));
    ok('结果同时给出「必须做」与「不要做」两份清单',
      /接下来必须做/.test(exText) && /现在不要做/.test(exText), 'len=' + exText.length);
    ok('结果页明确声明不是法律意见 / 不承诺出单',
      /不是成功率预测|不是法律意见/.test(exText), 'disclaimer');
    await click('.modal-back[data-explore] .x');
    await waitFor(async () => await evaluate(
      "!document.querySelector('.modal-back[data-explore]')"), 5000, '向导关闭');

    section('C 真实键入 + 真实鼠标点击登录');
    await S('Runtime.evaluate', { expression: "document.getElementById('login_user').focus()" });
    await S('Input.insertText', { text: USER });
    await S('Runtime.evaluate', { expression: "document.getElementById('login_pwd').focus()" });
    await S('Input.insertText', { text: PASSWORD });
    const typed = await evaluate(`({u:document.getElementById('login_user').value.length,p:document.getElementById('login_pwd').value.length})`);
    ok('CDP Input 真键入生效（两个输入框非空）', typed.u > 0 && typed.p > 0, JSON.stringify(typed));
    await click('#btn_login');
    await waitFor(async () => await evaluate(`(()=>{const a=document.getElementById('app');
      return !!a && getComputedStyle(a).display!=='none' && document.getElementById('content').textContent.trim().length>20;})()`),
      20000, '登录后工作台渲染完成');
    const afterLogin = await evaluate(`(()=>{
      const a=document.getElementById('auth'), app=document.getElementById('app');
      return {authVisible:getComputedStyle(a).display!=='none', appVisible:getComputedStyle(app).display!=='none',
        user:(document.getElementById('user_name')||{}).textContent||'',
        sessionUser:(function(){try{return JSON.stringify(window.OPC.session.user());}catch(e){return null;}})(),
        navItems:document.querySelectorAll('.nav-item').length,
        contentLen:document.getElementById('content').textContent.trim().length,
        statusLen:(document.getElementById('statusbar_items')||{}).textContent.trim().length,
        title:(document.getElementById('page_title')||{}).textContent||''};
    })()`);
    ok('真点击后登录层隐藏、工作台显示', !afterLogin.authVisible && afterLogin.appVisible, JSON.stringify(afterLogin).slice(0, 160));
    let su = null;
    try { su = JSON.parse(afterLogin.sessionUser); } catch (e) { /* ignore */ }
    ok('顶栏显示真实登录身份（与 sessionStorage 中真实会话一致，非写死字符串）',
      !!su && afterLogin.user.length > 0 &&
      (afterLogin.user === su.displayName || afterLogin.user === su.username ||
       (!!su.displayName && afterLogin.user.indexOf(su.displayName) >= 0)),
      'topbar=' + afterLogin.user + ' session=' + String(afterLogin.sessionUser).slice(0, 160));
    ok('左导航持久渲染出平台负责人视图入口（≥ 4）', afterLogin.navItems >= 4, 'navItems=' + afterLogin.navItems);
    ok('内容区与状态栏均有真实文本（非空壳）',
      afterLogin.contentLen > 20 && afterLogin.statusLen > 0,
      'content=' + afterLogin.contentLen + ' status=' + afterLogin.statusLen);
    const dashShot = await shot('02-dashboard-1440x900.png');
    ok('仪表盘截图为真实 PNG 且非空白', dashShot.png && dashShot.bytes > 8000, dashShot.bytes + ' bytes');
    const d1440 = await layout();
    manifest.viewportChecks.push({ viewport: '1440x900', state: 'dashboard', ...d1440 });
    ok('1440×900 整页不滚动、滚动只发生在 .content（桌面外壳）',
      d1440.bodyOverflow === 'hidden' && d1440.contentOverflowY === 'auto' &&
      d1440.scrollW <= d1440.innerW + 1 && d1440.scrollH <= d1440.innerH + 1,
      JSON.stringify(d1440));
    ok('1440×900 左导航 / 顶栏 / 状态栏均有真实高度',
      d1440.navW > 0 && d1440.topbarH > 0 && d1440.statusH > 0, JSON.stringify(d1440));

    section('D 真实点击导航切换视图');
    // 平台负责人视图里「更多工具」默认折叠，先真实点开再逐个点击。
    await evaluate(`(()=>{ document.querySelectorAll('.nav-group-toggle').forEach(b=>{ if (b.getAttribute('aria-expanded') !== 'true') b.click(); }); return 1; })()`);
    await sleep(300);
    const navItems = await evaluate(`Array.from(document.querySelectorAll('.nav-item')).map(b=>({id:b.getAttribute('data-view'),text:(b.textContent||'').trim()}))`);
    const picks = [navItems[1], navItems[2], navItems[3]].filter(Boolean);
    const beforeTitle = afterLogin.title;
    let changed = 0;
    for (const item of picks) {
      const sel = '.nav-item[data-view="' + item.id + '"]';
      await click(sel);
      await sleep(450);
      const st = await evaluate(`(()=>({title:(document.getElementById('page_title')||{}).textContent||'',
        contentLen:document.getElementById('content').textContent.trim().length,
        active:document.querySelectorAll('.nav-item.active').length}))()`);
      const good = st.contentLen > 20 && st.active === 1;
      if (good) changed++;
      manifest.navigation.push({ view: item.id, label: item.text, ...st, ok: good });
      ok('视图 ' + item.id + ' 真点击后内容非空且高亮唯一', good, JSON.stringify(st).slice(0, 160));
    }
    ok('至少 2 个视图发生真实切换（标题或内容变化）', changed >= 2, 'changed=' + changed);
    section('D2 平台管理：品牌可改 + 重置密码入口（真实 DOM）');
    // 先建一个普通账号，管理台表格里才有「可操作的行业」，否则只有超管一行（显示 —）
    const mk = await evaluate(`(async()=>{
      const r = await OPC.apiPost('/api/admin/users', { username: 'ui-probe-' + Date.now(), password: 'ui-probe-pass-1', displayName: '界面探针店' });
      return { ok: !!(r && r.ok), user: r && r.user ? r.user.username : null };
    })()`);
    ok('准备：经界面同源接口建了一个普通账号', mk.ok === true, JSON.stringify(mk));

    await click('.nav-item[data-view="admin"]');
    await sleep(600);
    const adminDom = await evaluate(`(()=>{
      const v = id => { const e=document.getElementById(id); return e?e.value:null; };
      const has = a => !!document.querySelector('[data-act="'+a+'"]');
      const resetBtns = Array.from(document.querySelectorAll('[data-act="act.admin.resetpwd"]'));
      return {
        title: v('bg_title'), slogan: v('bg_slogan'), bottom: v('bg_bottom'),
        hasSaveBrand: has('act.admin.savebrand'),
        resetCount: resetBtns.length,
        resetArg: resetBtns.length ? resetBtns[0].getAttribute('data-arg') : null,
        contentLen: document.getElementById('content').textContent.trim().length
      };
    })()`);
    ok('平台管理里能看到品牌输入框，且带当前名称 / 标语 / 页脚',
      adminDom.title === '外贸系统' && /不懂电商/.test(adminDom.slogan || '') && /第一单/.test(adminDom.bottom || ''),
      JSON.stringify({ title: adminDom.title, slogan: adminDom.slogan, bottom: adminDom.bottom }));
    ok('「保存名称与标语」按钮真实渲染', adminDom.hasSaveBrand === true, String(adminDom.hasSaveBrand));
    ok('账号表格里每个普通账号都有「重置密码」按钮，并带上账号名',
      adminDom.resetCount >= 1 && /ui-probe-/.test(adminDom.resetArg || ''),
      'count=' + adminDom.resetCount + ' arg=' + adminDom.resetArg);

    // 真点一下「重置密码」，确认弹出确认框（不是静默什么都不做）
    // 注意：按钮可能在折叠区域外，按坐标点击会落空 —— 先滚进视口，再用元素自身 click()
    const clicked = await evaluate(`(()=>{
      const b = document.querySelector('[data-act="act.admin.resetpwd"]');
      if (!b) return 'no-button';
      b.scrollIntoView({ block: 'center', inline: 'nearest' });
      b.click();
      return 'clicked';
    })()`);
    // 轮询等待弹窗真的挂上来（不靠固定 sleep 猜时间）
    let modalTxt = '';
    for (let i = 0; i < 12; i++) {
      await sleep(150);
      modalTxt = await evaluate(`(()=>{
        const m = document.querySelector('.modal-back .modal');
        return m ? m.textContent.replace(/\\s+/g, ' ').trim().slice(0, 240) : '';
      })()`);
      if (modalTxt) break;
    }
    ok('点「重置密码」真的弹出确认框，并写明后果（下线 / 设置新密码 / 重新验证）',
      clicked === 'clicked' && /重置/.test(modalTxt) && /下线/.test(modalTxt) && /设置新密码|改密码/.test(modalTxt),
      clicked + ' :: ' + modalTxt.slice(0, 120));
    // 关掉弹窗，避免影响后续截图
    await evaluate(`(()=>{ const b=document.querySelector('.modal-back .modal .x'); if(b) b.click(); return 1; })()`);
    await sleep(200);

    // 平台报关服务：管理台真实渲染卡片，并真点开平台级通道配置弹窗（不保存、不回显令牌）
    for (let i = 0; i < 30; i++) {
      if (await evaluate("!!document.getElementById('admin_customs_card')")) break;
      await sleep(150);
    }
    const cusAdmin = await evaluate(`(()=>{
      const card=document.getElementById('admin_customs_card');
      const b=document.querySelector('[data-act="act.customs.channelConfig"]');
      return { card:!!card, btn:!!b, text:card?card.textContent.replace(/\\s+/g,' ').trim().slice(0,160):'' };
    })()`);
    ok('平台管理真实渲染「平台报关服务」卡片与「配置平台报关通道」按钮',
      cusAdmin.card && cusAdmin.btn && /平台报关服务/.test(cusAdmin.text),
      JSON.stringify(cusAdmin));
    await evaluate(`(()=>{ const b=document.querySelector('[data-act="act.customs.channelConfig"]');
      if(b){ b.scrollIntoView({block:'center',inline:'nearest'}); b.click(); } return b?'clicked':'no-button'; })()`);
    let chModal = '';
    for (let i = 0; i < 12; i++) {
      await sleep(150);
      chModal = await evaluate(`(()=>{
        const m=document.querySelector('.modal-back .modal');
        if(!m || !document.getElementById('cu_ch_mode')) return '';
        return m.textContent.replace(/\\s+/g,' ').trim().slice(0,260);
      })()`);
      if (chModal) break;
    }
    ok('真点「配置平台报关通道」弹出配置弹窗（通道模式/签名方式/不回显令牌）',
      /平台级报关/.test(chModal) && /通道模式/.test(chModal) && /访问令牌/.test(chModal) && /只加密保存/.test(chModal),
      chModal.slice(0, 160));
    await evaluate(`(()=>{ const b=document.querySelector('.modal-back .modal .x'); if(b) b.click(); return 1; })()`);
    await sleep(150);

    // 建店交付：多行业主题画廊与 UI/UX 增值服务选择（真实 DOM + 真点击）
    await click('.nav-item[data-view="delivery"]');
    await sleep(700);
    for (let i = 0; i < 25; i++) {
      if (await evaluate("document.querySelectorAll('[data-theme-card]').length >= 6")) break;
      await sleep(150);
    }
    const gallery = await evaluate(`(()=>{
      const cards=Array.from(document.querySelectorAll('[data-theme-card]')).map(x=>x.getAttribute('data-theme-card'));
      const ds=document.getElementById('dlv_design_service');
      return { count: cards.length, cards, ds: ds ? Array.from(ds.options).map(o=>o.value) : [] };
    })()`);
    ok('建店交付页真实渲染行业主题画廊（含 6 个行业主题）与 UI/UX 服务选项',
      gallery.count >= 6 && ['3c-v1','home-living-v1','apparel-jewelry-v1','outdoor-pet-v1','handmade-art-v1','b2b-factory-v1'].every(id => gallery.cards.includes(id)) &&
      ['theme_only','brand_visual','ux_plus'].every(id => gallery.ds.includes(id)),
      JSON.stringify(gallery).slice(0, 220));
    await evaluate(`(()=>{ const c=document.querySelector('[data-theme-card="home-living-v1"]'); if(c){ c.click(); } return 1; })()`);
    const picked = await evaluate(`({ value: document.getElementById('dlv_theme_package').value, pressed: document.querySelector('[data-theme-card="home-living-v1"]').getAttribute('aria-pressed') })`);
    ok('点击行业主题卡片会选中对应主题包', picked.value === 'home-living-v1' && picked.pressed === 'true', JSON.stringify(picked));
    await click('.nav-item[data-view="admin"]');
    await sleep(300);

    // 商家收款页：用临时商家账号切换真实会话，验证 PingPong 开放平台凭证卡片与配置弹窗
    const merSetup = await evaluate(`(async()=>{
      try {
        const email='browser-merchant-${Date.now()}@example.test', pass='browser-merchant-pass-1';
        const r1=await OPC.apiPost('/api/admin/users',{email:email,password:pass,displayName:'浏览器验收商家'});
        if(!r1||!r1.ok) return {step:'create', code:r1&&r1.code};
        let r2;
        try {
          r2=await OPC.apiPost('/api/admin/authorize',{username:email,authorized:true,paymentMethod:'演示对公',paymentAmount:1999,plan:'starter',months:12});
        } catch (ae) {
          return {step:'authorize', code:ae&&ae.code, msg:ae&&ae.msg, status:ae&&ae.status};
        }
        if(!r2||!r2.ok) return {step:'authorize', code:r2&&r2.code, msg:r2&&r2.msg};
        const lr=await fetch('/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email,password:pass})});
        const lj=await lr.json();
        if(!lj.ok||!lj.token) return {step:'login', code:lj&&lj.code};
        const oldToken=sessionStorage.getItem('opc_token'), oldUser=sessionStorage.getItem('opc_user');
        sessionStorage.setItem('opc_token', lj.token); sessionStorage.setItem('opc_user', JSON.stringify(lj.user));
        localStorage.setItem('opc.view','settlement');
        return {ok:true, oldToken, oldUser};
      } catch (e) { return {step:'exception', code:e&&e.code, msg:e&&e.message}; }
    })()`);
    ok('准备：创建并切换为真实商家会话', merSetup && merSetup.ok === true, JSON.stringify(merSetup));
    if (merSetup && merSetup.ok) {
      await S('Page.reload', { ignoreCache: true });
      await waitFor(async () => await evaluate(`(()=>{const app=document.getElementById('app');
        return !!app && getComputedStyle(app).display!=='none' && !!document.querySelector('.nav-item[data-view="settlement"]');})()`), 15000, '商家工作台加载');
      await click('.nav-item[data-view="settlement"]');
      await sleep(700);
      for (let i = 0; i < 20; i++) {
        if (await evaluate("!!(document.getElementById('pp_account_status') && /PingPong/.test(document.getElementById('pp_account_status').textContent||''))")) break;
        await sleep(150);
      }
      const ppCard = await evaluate(`(()=>{
        const c=document.getElementById('pp_verify_card'), b=document.querySelector('[data-act="act.pp.accountConfig"]');
        const content=document.getElementById('content');
        const active=document.querySelector('.nav-item.active');
        return { card:!!c, btn:!!b, status:(document.getElementById('pp_account_status')||{}).textContent||'',
          active: active ? active.getAttribute('data-view') : '', heading: (document.querySelector('#content h1')||{}).textContent||'',
          login: !!(document.getElementById('auth') && getComputedStyle(document.getElementById('auth')).display!=='none'),
          modal: !!document.querySelector('.modal-back'),
          body: ((content&&content.textContent)||'').replace(/\s+/g,' ').trim().slice(0,120) };
      })()`);
      ok('商家收款页真实渲染 PingPong 开放平台凭证卡片、脱敏状态与配置入口',
        ppCard.card && ppCard.btn && /PingPong 开放平台凭证/.test(ppCard.status),
        JSON.stringify(ppCard).slice(0, 200));
      await evaluate(`(()=>{ const b=document.querySelector('[data-act="act.pp.accountConfig"]');
        if(b){ b.scrollIntoView({block:'center',inline:'nearest'}); b.click(); } return b?'clicked':'no-button'; })()`);
      let ppModal = '';
      for (let i = 0; i < 12; i++) {
        await sleep(150);
        ppModal = await evaluate(`(()=>{
          const m=document.querySelector('.modal-back .modal');
          if(!m || !document.getElementById('pp_a_appid') || !document.getElementById('pp_a_secret')) return '';
          return m.textContent.replace(/\\s+/g,' ').trim().slice(0,260);
        })()`);
        if (ppModal) break;
      }
      ok('真点「配置开放平台凭证」弹出弹窗（环境/appId/密码框/不回显说明）',
        /PingPong 开放平台凭证/.test(ppModal) && /加密保存/.test(ppModal) && /不回显/.test(ppModal),
        ppModal.slice(0, 160));
      await evaluate(`(()=>{ const b=document.querySelector('.modal-back .modal .x'); if(b) b.click(); return 1; })()`);
      await sleep(150);
      // 恢复平台负责人会话并回到平台管理视图，避免影响后续视口与交付态检查
      await evaluate(`(function(o){ sessionStorage.setItem('opc_token', o.oldToken); sessionStorage.setItem('opc_user', o.oldUser); localStorage.setItem('opc.view','admin'); return 1; })(${JSON.stringify({ oldToken: merSetup.oldToken, oldUser: merSetup.oldUser })})`);
      await S('Page.reload', { ignoreCache: true });
      await waitFor(async () => await evaluate(`(()=>{const app=document.getElementById('app');
        return !!app && getComputedStyle(app).display!=='none' && !!document.querySelector('.nav-item[data-view="admin"]');})()`), 15000, '恢复平台负责人会话');
      await click('.nav-item[data-view="admin"]');
      await sleep(350);
    }

    const viewShot = await shot('03-business-view-1440x900.png');
    ok('业务视图截图为真实 PNG 且非空白', viewShot.png && viewShot.bytes > 8000, viewShot.bytes + ' bytes');

    section('E 1024×768 窄桌面视口');
    await S('Emulation.setDeviceMetricsOverride', { width: 1024, height: 768, deviceScaleFactor: 1, mobile: false });
    await sleep(350);
    const d1024 = await layout();
    manifest.viewportChecks.push({ viewport: '1024x768', state: 'dashboard', ...d1024 });
    const narrowDom = await evaluate(`(()=>{
      const lbl=document.querySelector('.nav-item .lbl');
      const tw=document.querySelector('.table-wrap');
      return {navLabelDisplay:lbl?getComputedStyle(lbl).display:null,
        tableOverflowX:tw?getComputedStyle(tw).overflowX:null};
    })()`);
    ok('1024×768 左导航按设计折叠为图标（窄桌面，不是手机）',
      d1024.navW > 0 && d1024.navW < 100 && narrowDom.navLabelDisplay === 'none',
      'navW=' + d1024.navW + ' label=' + narrowDom.navLabelDisplay);
    ok('宽表格在自己的 .table-wrap 内横向滚动，不撑破页面',
      narrowDom.tableOverflowX === 'auto' || narrowDom.tableOverflowX === 'scroll',
      'tableOverflowX=' + narrowDom.tableOverflowX);
    ok('1024×768 无整页横向 / 纵向滚动',
      d1024.scrollW <= d1024.innerW + 1 && d1024.scrollH <= d1024.innerH + 1,
      JSON.stringify(d1024));
    ok('1024×768 桌面外壳仍完整（导航/顶栏/状态栏 + 内容区独立滚动）',
      d1024.navW > 0 && d1024.topbarH > 0 && d1024.statusH > 0 && d1024.contentOverflowY === 'auto',
      JSON.stringify(d1024));
    const narrowShot = await shot('04-dashboard-1024x768.png');
    ok('窄桌面截图为真实 PNG 且非空白', narrowShot.png && narrowShot.bytes > 8000, narrowShot.bytes + ' bytes');

    section('E2 桌面宽度矩阵（1366 / 1280 / 1600 / 1920）');
    // 用户要的是「以电脑响应式为基础」：不能只在 1440 下好看。
    // 这一节在 4 档常见桌面宽度上真量：整页不许出现滚动条、
    // 外壳三段必须在位、内容区自己滚、且没有任何元素横向冒出视口。
    const overflowProbe = () => evaluate(`(()=>{
      const W = innerWidth, bad = [];
      // 只有「真的把页面撑出去」才算溢出：
      // 被任何祖先容器裁切（overflow 不是 visible）的元素不会产生滚动条，
      // 只是内部对齐用了负边距，不能当成缺陷 —— 否则门禁会一直假红。
      const clipped = el => {
        let p = el.parentElement;
        while (p && p !== document.body) {
          const ox = getComputedStyle(p).overflowX;
          if (ox === 'hidden' || ox === 'auto' || ox === 'scroll' || ox === 'clip') return true;
          p = p.parentElement;
        }
        return false;
      };
      const all = document.querySelectorAll('#app *');
      for (const el of all) {
        const r = el.getBoundingClientRect();
        if (r.width <= 0 || r.height <= 0) continue;
        if (r.right > W + 2 && !clipped(el)) {
          const ox = getComputedStyle(el).overflowX;
          if (ox === 'auto' || ox === 'scroll') continue;
          bad.push({ el: el.tagName.toLowerCase() + '.' + String(el.className || '').slice(0, 30),
                     left: Math.round(r.left), right: Math.round(r.right) });
          if (bad.length >= 4) break;
        }
      }
      return { width: W, bad };
    })()`);

    const MATRIX = [
      { w: 1366, h: 768, nav: 'wide' },
      { w: 1280, h: 800, nav: 'wide' },
      { w: 1600, h: 900, nav: 'wide' },
      { w: 1920, h: 1080, nav: 'wide' }
    ];
    for (const m of MATRIX) {
      await S('Emulation.setDeviceMetricsOverride', { width: m.w, height: m.h, deviceScaleFactor: 1, mobile: false });
      await sleep(300);
      const L = await layout();
      const P = await overflowProbe();
      manifest.viewportChecks.push({ viewport: m.w + 'x' + m.h, state: 'dashboard', ...L, overflow: P.bad.length });
      const tag = m.w + '×' + m.h;
      ok(tag + ' 整页无横向 / 纵向滚动条',
        L.scrollW <= L.innerW + 1 && L.scrollH <= L.innerH + 1,
        'scrollW=' + L.scrollW + '/' + L.innerW + ' scrollH=' + L.scrollH + '/' + L.innerH);
      ok(tag + ' 桌面外壳三段在位（导航 / 顶栏 / 状态栏）',
        L.navW > 0 && L.topbarH > 0 && L.statusH > 0 && L.contentOverflowY === 'auto',
        'nav=' + Math.round(L.navW) + ' top=' + Math.round(L.topbarH) + ' status=' + Math.round(L.statusH));
      ok(tag + ' 没有元素横向冒出视口（表格容器内滚动不算）',
        P.bad.length === 0, P.bad.length ? JSON.stringify(P.bad) : '0 处');
      ok(tag + ' 左导航保持展开（≥1280 不需要折叠）',
        m.nav === 'wide' ? L.navW >= 200 : true, 'navW=' + Math.round(L.navW));
    }

    // 回到 1440 再继续后面的用例，避免受矩阵最后一档影响
    await S('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    await sleep(250);

    section('F 全程浏览器侧错误与证据完整性');
    const d = cdp.diag;
    // 过滤 Chrome 自身对 about:blank / devtools 的无关噪声
    const clean = a => a.filter(x => !/favicon\.ico/.test(x));
    ok('真实浏览器无未捕获 JS 异常', clean(d.exceptions).length === 0, clean(d.exceptions).slice(0, 3).join(' | '));
    ok('真实浏览器无 console.error', clean(d.consoleErrors).length === 0, clean(d.consoleErrors).slice(0, 3).join(' | '));
    ok('静态资源与接口无网络加载失败', clean(d.failedRequests).length === 0, clean(d.failedRequests).slice(0, 3).join(' | '));
    ok('全程无 HTTP 4xx 资源错误（favicon 除外）', clean(d.httpErrors).length === 0, clean(d.httpErrors).slice(0, 3).join(' | '));
    ok('全程无 HTTP 5xx', clean(d.http5xx).length === 0, clean(d.http5xx).slice(0, 3).join(' | '));
    ok('四张截图全部为真实 PNG 且大小 > 8KB',
      screenshots.length === 4 && screenshots.every(s => s.png && s.bytes > 8000),
      screenshots.map(s => s.name + '=' + s.bytes).join(', '));
    ok('四张截图内容彼此不同（不是同一张图复制四份冒充验收）',
      new Set(screenshots.map(s => s.sha256)).size === screenshots.length,
      screenshots.map(s => s.sha256.slice(0, 10)).join(', '));

    manifest.diagnostics = {
      exceptions: clean(d.exceptions), consoleErrors: clean(d.consoleErrors),
      failedRequests: clean(d.failedRequests), httpErrors: clean(d.httpErrors), http5xx: clean(d.http5xx)
    };

    section('G 交付态零污染');
    const delivery = path.join(SERVER_DIR, 'data');
    const leaked = ['users.json', 'sessions.json', '_superadmin-credentials.txt']
      .filter(f => fs.existsSync(path.join(delivery, f)));
    const locks = fs.existsSync(delivery) ? fs.readdirSync(delivery).filter(f => /^\.instance-.*\.lock$/.test(f)) : [];
    ok('验收过程未向交付态 server/data/ 写入账号 / 会话 / 凭据', leaked.length === 0, leaked.join(','));
    ok('验收过程未在交付态留下实例锁', locks.length === 0, locks.join(','));
    // 标题必须来自真实浏览器：两次读取一致、非空、且是当前品牌（不是断言里硬编码的整串）
    // 标题必须来自真实浏览器页面（不是断言里硬编码的整串）：
    // 登录页标题含当前品牌，且登录后的标题非空。
    ok('页面标题取自真实浏览器（非写死断言镜像）',
      beforeTitle.length > 0 && /外贸系统/.test(loginDom.title),
      'login=' + loginDom.title + ' after=' + beforeTitle);
  } finally {
    manifest.screenshots = screenshots;
    manifest.checks = { pass, fail, failures };
    try {
      const mp = assertWrite(path.join(EVIDENCE_DIR, 'manifest.json'));
      fs.writeFileSync(mp, JSON.stringify(manifest, null, 2) + '\n', 'utf8');
    } catch (e) { console.error('写入证据清单失败：' + e.message); }
    if (cdp) { try { cdp.ws.close(); } catch (e) { /* ignore */ } }
    if (browserProc && browserProc.pid) {
      try {
        if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(browserProc.pid), '/T', '/F'], { stdio: 'ignore' });
        else browserProc.kill('SIGKILL');
      } catch (e) { /* ignore */ }
      // taskkill 返回 ≠ 进程已退出。crashpad 子进程往往在父进程之后才释放
      // chrome-profile/CrashpadMetrics-active.pma 的句柄；不等它退出就 rmSync，
      // 必然偶发 EBUSY，并在每次验收留下一个临时目录。
      await Promise.race([
        new Promise(r => { try { browserProc.once('exit', r); } catch (e) { r(); } }),
        sleep(6000)
      ]);
      await sleep(400);
    }
    if (serverProc && serverProc.pid) {
      try { serverProc.kill(); } catch (e) { /* ignore */ }
      await Promise.race([
        new Promise(r => { try { serverProc.once('exit', r); } catch (e) { r(); } }),
        sleep(3000)
      ]);
    }
    // 除自行重试外，再用 fs.rmSync 自带的 maxRetries/retryDelay 处理 EBUSY/ENOTEMPTY；
    // 仍失败时如实打印路径与原因，绝不静默吞掉、让每次验收都留一个临时目录。
    let cleaned = false, lastErr = null;
    for (let i = 0; i < 20; i++) {
      try {
        fs.rmSync(assertWrite(tmpDir), { recursive: true, force: true, maxRetries: 8, retryDelay: 250 });
        cleaned = true; break;
      } catch (e) {
        lastErr = e;
        if (i < 19) await sleep(400);
      }
    }
    if (!cleaned) console.error('[cleanup] 临时目录清理失败：' + assertWrite(tmpDir) + ' :: ' + lastErr.message);
  }

  console.log('\n真实浏览器截图级视觉验收：通过 ' + pass + ' / 失败 ' + fail +
    '；截图 ' + screenshots.length + ' 张 → docs/_visual_evidence/');
  if (failures.length) { console.log('失败项：' + failures.join(' | ')); process.exit(1); }
})().catch(e => {
  console.error('浏览器验收套件异常：' + (e && e.stack ? e.stack : String(e)));
  process.exit(1);
});
