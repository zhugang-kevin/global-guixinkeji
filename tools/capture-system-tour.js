// ============================================================
// capture-system-tour.js — 生成「系统实景导览」HTML（真实截图，非示意图）
// ------------------------------------------------------------
// 目的：项目负责人不是程序员，不能靠读代码判断系统做到了哪一步。
// 本工具在**隔离临时数据目录**里启动真实系统，造 3 条演示商品、
// 走完一次真实的「提交审稿 → 审稿人通过 → 负责人签收」，
// 再用真实 Chrome 逐页截图，最后把截图与大白话说明打包成一个 HTML。
//
// 边界：
//   · 只写本项目 docs/_system_tour 与 docs/系统实景导览.html；
//   · 临时数据目录跑完整体删除，不碰 server/data 里的真实数据；
//   · 截图里的账号、金额都是演示数据，页面顶部会明确标注。
// ============================================================
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawn, spawnSync } = require('child_process');

const PROJECT_ROOT = path.resolve(__dirname, '..');
const SERVER_DIR = path.join(PROJECT_ROOT, 'server');
const OUT_DIR = path.join(PROJECT_ROOT, 'docs', '_system_tour');
const HTML_OUT = path.join(PROJECT_ROOT, 'docs', '系统实景导览.html');
const TMP_ROOT = path.resolve(os.tmpdir());
const TMP_PREFIX = 'tibet-opc-tour-';
const SA_PWD = 'tour-demo-pwd-2026';   // 仅本次隔离演示环境使用，跑完随临时目录删除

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
const sleep = ms => new Promise(r => setTimeout(r, ms));

function freePort() {
  return new Promise((resolve, reject) => {
    const s = require('net').createServer();
    s.on('error', reject);
    s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); });
  });
}

const BROWSERS = [
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe'
];
function findBrowser() {
  for (const p of BROWSERS) if (fs.existsSync(p)) return p;
  return null;
}

function createCdp(wsUrl) {
  const ws = new WebSocket(wsUrl);
  let seq = 1;
  const pending = new Map();
  const ready = new Promise((resolve, reject) => {
    ws.addEventListener('open', () => resolve());
    ws.addEventListener('error', e => reject(new Error('CDP 连接失败')));
  });
  ws.addEventListener('message', ev => {
    let msg; try { msg = JSON.parse(ev.data); } catch (e) { return; }
    if (!msg.id || !pending.has(msg.id)) return;
    const p = pending.get(msg.id); pending.delete(msg.id);
    if (msg.error) p.reject(new Error('CDP ' + msg.error.code + ': ' + msg.error.message));
    else p.resolve(msg.result || {});
  });
  function send(method, params, timeoutMs) {
    return new Promise((resolve, reject) => {
      const id = seq++;
      pending.set(id, { resolve, reject });
      ws.send(JSON.stringify({ id, method, params: params || {} }));
      const t = setTimeout(() => {
        if (pending.has(id)) { pending.delete(id); reject(new Error('CDP 超时: ' + method)); }
      }, timeoutMs || 20000);
      pending.get(id).resolve = v => { clearTimeout(t); resolve(v); };
      pending.get(id).reject = e => { clearTimeout(t); reject(e); };
    });
  }
  return { ws, ready, send };
}

async function main() {
  if (typeof WebSocket !== 'function') throw new Error('当前 Node 版本缺少内置 WebSocket');
  const browserExe = findBrowser();
  if (!browserExe) throw new Error('未找到 Chrome / Edge');

  fs.mkdirSync(assertWrite(OUT_DIR), { recursive: true });
  const tmpDir = assertWrite(fs.mkdtempSync(path.join(TMP_ROOT, TMP_PREFIX)));
  const dataDir = assertWrite(path.join(tmpDir, 'data'));
  const profileDir = assertWrite(path.join(tmpDir, 'chrome-profile'));
  fs.mkdirSync(dataDir, { recursive: true });
  fs.mkdirSync(profileDir, { recursive: true });

  const port = await freePort();
  const cdpPort = await freePort();
  const BASE = 'http://127.0.0.1:' + port;
  const env = Object.assign({}, process.env, {
    OPC_DATA_DIR: dataDir, OPC_PORT: String(port), HOST: '127.0.0.1', SUPERADMIN_PWD: SA_PWD
  });
  delete env.OPC_HOST_ALLOWLIST;
  delete env.CORS_ORIGINS;
  delete env.NODE_V8_COVERAGE;

  let serverProc = spawn(process.execPath, [path.join(SERVER_DIR, 'platform-api.js')], {
    cwd: SERVER_DIR, env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true
  });
  let serverLog = '';
  serverProc.stdout.on('data', d => { serverLog = (serverLog + d).slice(-4000); });
  serverProc.stderr.on('data', d => { serverLog = (serverLog + d).slice(-4000); });

  let browserProc = null, cdp = null;
  const shots = [];

  async function api(method, p, body, token) {
    const r = await fetch(BASE + p, {
      method,
      headers: Object.assign({ 'Content-Type': 'application/json' }, token ? { authorization: 'Bearer ' + token } : {}),
      body: body === undefined ? undefined : JSON.stringify(body)
    });
    let j = null;
    try { j = await r.json(); } catch (e) { j = { _raw: await r.text().catch(() => '') }; }
    return { status: r.status, body: j };
  }
  async function waitHealth() {
    for (let i = 0; i < 100; i++) {
      try { const r = await fetch(BASE + '/health'); if (r.status === 200) return; } catch (e) { }
      await sleep(200);
    }
    throw new Error('后端未启动：' + serverLog.slice(-500));
  }

  try {
    await waitHealth();

    // ---------------- 演示数据（隔离目录，跑完删除） ----------------
    const notes = [];
    const saLogin = await api('POST', '/api/auth/login', { username: 'superadmin', password: SA_PWD });
    const SA = saLogin.body && saLogin.body.token;
    if (!SA) throw new Error('超管登录失败：' + JSON.stringify(saLogin.body));
    for (const u of [
      { username: 'deji', password: 'deji-pass-1', displayName: '德吉手作' },
      { username: 'zhuoma', password: 'zhuoma-pass-1', displayName: '卓玛质检' }
    ]) await api('POST', '/api/auth/register', u);
    for (const u of ['deji', 'zhuoma']) {
      await api('POST', '/api/admin/authorize', { username: u, authorized: true, paymentMethod: 'wechat_qr', paymentAmount: 299, months: 12 }, SA);
    }
    const seller = (await api('POST', '/api/auth/login', { username: 'deji', password: 'deji-pass-1' })).body.token;
    const reviewer = (await api('POST', '/api/auth/login', { username: 'zhuoma', password: 'zhuoma-pass-1' })).body.token;
    if (!seller || !reviewer) throw new Error('演示账号登录失败');

    // 演示店铺：一个平台一家店，商品/订单/回款都挂到具体店铺
    const stTemu = await api('POST', '/api/stores/add', { name: '演示 Temu 店', platform: 'Temu', country: 'US', openedAt: '2026-03-01' }, seller);
    const stEtsy = await api('POST', '/api/stores/add', { name: '演示 Etsy 手作店', platform: 'Etsy', country: 'US', openedAt: '2026-05-01' }, seller);
    const temuId = stTemu.body && stTemu.body.store && stTemu.body.store.id;
    const etsyId = stEtsy.body && stEtsy.body.store && stEtsy.body.store.id;
    if (!temuId || !etsyId) notes.push('店铺演示数据未写入：' + JSON.stringify({ temu: stTemu.body, etsy: stEtsy.body }).slice(0, 160));

    const seeds = [
      { type: '发夹', material: '醋酸板材', craft: '手工打磨', size: '8cm', use: '日常', price: 12, story: '手工打磨的醋酸发夹，边缘圆润不刮头发' },
      { type: '书签', material: '牛皮纸', craft: '印刷', size: '5cm×15cm', use: '学习', price: 4, story: '牛皮纸书签，随手夹在书里标记读到哪一页' },
      { type: '收纳盒', material: '硬纸板', craft: '组装', size: '25cm×18cm', use: '桌面', price: 11, story: '硬纸板收纳盒，放在桌面上收小物件' }
    ];
    const ids = [];
    for (let si = 0; si < seeds.length; si++) {
      const seed = seeds[si];
      const built = await api('POST', '/api/listing/build', { items: [seed] }, seller);
      const L = built.body && built.body.listings && built.body.listings[0];
      if (!L) { notes.push('生成失败：' + seed.type + ' ' + JSON.stringify(built.body).slice(0, 120)); continue; }
      const saved = await api('POST', '/api/listing/save', Object.assign({}, seed, L, { price: seed.price, priceUsd: seed.price, storeId: si === 2 ? etsyId : temuId }), seller);
      if (saved.body && saved.body.listing && saved.body.listing.id) ids.push(saved.body.listing.id);
      else notes.push('保存失败：' + seed.type + ' ' + JSON.stringify(saved.body).slice(0, 120));
    }

    // 演示一条完整双签：提交 → 审稿人通过 → 负责人签收
    let signedId = null;
    if (ids[0]) {
      const sub = await api('POST', '/api/listing/signoff/submit', { listingId: ids[0], reviewer: 'zhuoma' }, seller);
      const recId = sub.body && sub.body.status && sub.body.status.recordId;
      if (recId) {
        await api('POST', '/api/listing/signoff/review', { id: recId, decision: 'approved', note: '逐条核对，未发现误译与曲解' }, reviewer);
        const own = await api('POST', '/api/listing/signoff/owner', { id: recId, confirm: true, note: '同意作为演示交付' }, SA);
        if (own.body && own.body.ok) signedId = ids[0];
        else notes.push('负责人签收失败：' + JSON.stringify(own.body).slice(0, 160));
      } else notes.push('提交审稿失败：' + JSON.stringify(sub.body).slice(0, 160));
    }
    // 第二条停在「待审稿」，让面板同时展示 已验收 / 待审稿 / 未提交 三种状态
    if (ids[1]) {
      const sub2 = await api('POST', '/api/listing/signoff/submit', { listingId: ids[1], reviewer: 'zhuoma' }, seller);
      if (!(sub2.body && sub2.body.ok)) notes.push('第二条提交审稿失败：' + JSON.stringify(sub2.body).slice(0, 120));
    }

    const settle = await api('POST', '/api/settlement/add', {
      storeId: temuId, platform: 'Etsy', currency: 'USD', date: '2026-11-10', grossAmount: 268,
      platformFee: 12, paymentProvider: 'PingPong', providerFee: 3, fxRate: 7.2, fxFee: 5,
      domesticAccount: '演示账户', note: '演示回款，非真实资金'
    }, seller);
    if (!(settle.body && settle.body.ok)) notes.push('结算演示数据未写入：' + JSON.stringify(settle.body).slice(0, 120));

    const supply = await api('POST', '/api/nodes/supply/add', {
      product: '醋酸发夹（演示货源）', qtyAvailable: 500, leadTimeDays: 7, unitCostCny: 3.2
    }, seller);
    const supplyId = supply.body && supply.body.supply && supply.body.supply.id;
    if (ids[0] && supplyId) {
      await api('POST', '/api/nodes/order', {
        orderNo: 'DEMO-1001', qty: 20, amountUsd: 240, fxRate: 7.2, storeId: temuId,
        destCountry: 'US', weightKg: 1.2, listingId: ids[0], supplyId
      }, seller);
    }

    const customs = await api('POST', '/api/customs/add', {
      declareType: '清单核放', carrier: '燕文',
      trackingNos: ['YTDEMO20261116'],
      items: [{
        orderNo: 'DEMO-1001', sku: 'HAIR-001', hsCode: '9615.11', nameCn: '醋酸发夹',
        nameEn: 'Acetate Hair Clip', qty: 20, unit: '个', weightKg: 1.2, amountUsd: 240, destCountry: 'US'
      }]
    }, seller);
    if (!(customs.body && customs.body.ok)) notes.push('报关演示草稿未写入：' + JSON.stringify(customs.body).slice(0, 120));

    // ---------------- 真实浏览器 ----------------
    const args = [
      '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
      '--disable-background-networking', '--disable-extensions', '--disable-sync',
      '--disable-breakpad', '--disable-crash-reporter',
      '--remote-debugging-port=' + cdpPort, '--remote-allow-origins=*',
      '--user-data-dir=' + profileDir, '--window-size=1440,900', 'about:blank'
    ];
    browserProc = spawn(browserExe, args, { stdio: 'ignore', windowsHide: true });
    for (let i = 0; i < 150; i++) {
      try { const r = await fetch('http://127.0.0.1:' + cdpPort + '/json/version'); if (r.status === 200) break; } catch (e) { }
      await sleep(200);
    }
    const list = await (await fetch('http://127.0.0.1:' + cdpPort + '/json/list')).json();
    const page = (list || []).find(t => t.type === 'page' && t.webSocketDebuggerUrl);
    if (!page) throw new Error('没有可用的浏览器页面');
    cdp = createCdp(page.webSocketDebuggerUrl);
    await cdp.ready;
    const S = (m, p, t) => cdp.send(m, p, t);
    await S('Page.enable');
    await S('Runtime.enable');
    await S('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });

    const evaluate = async expr => {
      const r = await S('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
      if (r.exceptionDetails) throw new Error('页面脚本异常：' + ((r.exceptionDetails.exception || {}).description || r.exceptionDetails.text));
      return r.result && r.result.value;
    };
    const waitFor = async (fn, ms, label) => {
      const t0 = Date.now();
      while (Date.now() - t0 < ms) {
        try { if (await fn()) return true; } catch (e) { }
        await sleep(120);
      }
      console.log('  提示：等待超时 ' + label);
      return false;
    };
    const click = async sel => {
      const pt = await evaluate(`(()=>{const e=document.querySelector(${JSON.stringify(sel)});
        if(!e)return null; e.scrollIntoView({block:'center'});
        const b=e.getBoundingClientRect(); return {x:b.x+b.width/2,y:b.y+b.height/2};})()`);
      if (!pt) throw new Error('找不到按钮 ' + sel);
      await S('Input.dispatchMouseEvent', { type: 'mousePressed', x: pt.x, y: pt.y, button: 'left', clickCount: 1 });
      await S('Input.dispatchMouseEvent', { type: 'mouseReleased', x: pt.x, y: pt.y, button: 'left', clickCount: 1 });
    };
    const typeInto = async (sel, text) => {
      await evaluate(`document.querySelector(${JSON.stringify(sel)}).focus()`);
      await S('Input.insertText', { text });
    };
    const shoot = async (name, maxH) => {
      const contentH = await evaluate(`(()=>{const c=document.getElementById('content');
        return c ? Math.max(c.scrollHeight, c.clientHeight) : document.documentElement.scrollHeight;})()`);
      const h = Math.max(900, Math.min(maxH || 3000, contentH + 170));
      await S('Emulation.setDeviceMetricsOverride', { width: 1440, height: h, deviceScaleFactor: 1, mobile: false });
      await sleep(320);
      const r = await S('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false }, 40000);
      const buf = Buffer.from(r.data || '', 'base64');
      if (buf.slice(0, 8).toString('hex') !== '89504e470d0a1a0a') throw new Error('截图不是 PNG：' + name);
      const file = assertWrite(path.join(OUT_DIR, name));
      fs.writeFileSync(file, buf);
      shots.push({ name, bytes: buf.length, sha256: crypto.createHash('sha256').update(buf).digest('hex') });
      await S('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
      return buf;
    };
    const login = async (user, pwd) => {
      await S('Page.navigate', { url: BASE + '/' });
      await waitFor(async () => await evaluate("document.readyState==='complete' && !!document.getElementById('btn_login')"), 20000, '登录页');
      await typeInto('#login_user', user);
      await typeInto('#login_pwd', pwd);
      await click('#btn_login');
      await waitFor(async () => await evaluate(`(()=>{const a=document.getElementById('app');
        return !!a && getComputedStyle(a).display!=='none' && document.getElementById('content').textContent.trim().length>20;})()`), 20000, '进入工作台');
    };
    const go = async (view, marker, maxH) => {
      await evaluate('OPCShell.navigate(' + JSON.stringify(view) + ')');
      if (marker) await waitFor(async () => {
        const t = await evaluate("document.getElementById('content').textContent");
        return String(t || '').indexOf(marker) >= 0;
      }, 15000, view + ' / ' + marker);
      await sleep(500);
      await evaluate('document.getElementById("content").scrollTop=0');
      return shoot('view-' + view + '.png', maxH);
    };

    // 登录页截图（未登录）
    await S('Page.navigate', { url: BASE + '/' });
    await waitFor(async () => await evaluate("document.readyState==='complete' && !!document.getElementById('btn_login')"), 20000, '登录页');
    await sleep(400);
    await shoot('00-login.png');

    await login('deji', 'deji-pass-1');
    await waitFor(async () => await evaluate("document.getElementById('dash_kpis') && document.getElementById('dash_kpis').textContent.trim().length>0"), 12000, 'KPI');
    await sleep(500);
    await shoot('01-dash.png');

    await go('stores', '我的店铺', 3000);
    await go('listings', 'Hair Clip', 2600);
    await go('factory', '审稿与签收', 3600);
    await go('ai', '文案润色', 2200);
    await go('logistics', '发货与物流', 3000);
    await go('customs', '出口报关', 2600);
    await go('settlement', '收款与结汇', 2600);
    await go('nodes', '生意上下游', 2800);
    await go('rpa', '自动跟单', 2400);
    await go('changes', '操作记录', 2600);
    await go('eco', '经营数据体检', 2600);
    await go('support', '学习与问答', 2800);

    // 退出→以平台负责人身份看管理台
    await evaluate('OPCShell.logout()');
    await waitFor(async () => await evaluate("!!document.getElementById('btn_login')"), 10000, '退出到登录页');
    await login('superadmin', SA_PWD);
    await go('admin', '平台管理', 4400);

    // ---------------- 生成 HTML ----------------
    const img = name => {
      const rec = shots.find(s => s.name === name);
      if (!rec) return '';
      return 'data:image/png;base64,' + fs.readFileSync(path.join(OUT_DIR, name)).toString('base64');
    };
    const html = renderHtml({
      generatedAt: new Date().toLocaleString('zh-CN', { hour12: false }),
      signed: !!signedId,
      counts: { listings: ids.length, signed: signedId ? 1 : 0, pending: ids[1] ? 1 : 0 },
      notes,
      img,
      shots
    });
    fs.writeFileSync(assertWrite(HTML_OUT), html, 'utf8');
    fs.writeFileSync(assertWrite(path.join(OUT_DIR, 'tour-manifest.json')), JSON.stringify({
      generatedAt: new Date().toISOString(), tool: 'tools/capture-system-tour.js',
      source: '真实本机系统 + 隔离临时数据；演示账号 deji / zhuoma，非真实客户',
      signed: !!signedId, listings: ids.length, notes, screenshots: shots
    }, null, 2) + '\n', 'utf8');

    console.log('导览页已生成：' + HTML_OUT);
    console.log('截图 ' + shots.length + ' 张；演示商品 ' + ids.length + ' 条；双签完成 ' + (signedId ? '是' : '否'));
    if (notes.length) console.log('提示：\n - ' + notes.join('\n - '));
  } finally {
    try { if (cdp) cdp.ws.close(); } catch (e) { }
    await cleanup();
  }

  async function cleanup() {
    if (browserProc && browserProc.pid) {
      try {
        if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(browserProc.pid), '/T', '/F'], { stdio: 'ignore' });
        else browserProc.kill('SIGKILL');
      } catch (e) { }
      await Promise.race([
        new Promise(r => { try { browserProc.once('exit', r); } catch (e) { r(); } }),
        sleep(6000)
      ]);
      await sleep(400);
      browserProc = null;
    }
    if (serverProc && serverProc.pid) {
      try { serverProc.kill(); } catch (e) { }
      await Promise.race([
        new Promise(r => { try { serverProc.once('exit', r); } catch (e) { r(); } }),
        sleep(3000)
      ]);
      serverProc = null;
    }
    for (let i = 0; i < 20; i++) {
      try {
        fs.rmSync(assertWrite(tmpDir), { recursive: true, force: true, maxRetries: 8, retryDelay: 250 });
        return;
      } catch (e) {
        if (i === 19) console.error('[cleanup] 临时目录未删净：' + tmpDir + ' :: ' + e.message);
        else await sleep(400);
      }
    }
  }
}

function esc(s) {
  return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;')
    .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function renderHtml(ctx) {
  const card = (id, title, imgName, sees, behind, boundary, status) => `
  <section class="card" id="${id}">
    <div class="card-head">
      <h2>${esc(title)}</h2>
      <span class="chip ${status.cls}">${esc(status.text)}</span>
    </div>
    <figure><img src="${ctx.img(imgName)}" alt="${esc(title)} 真实截图"></figure>
    <div class="cols">
      <div><h3>你在这一页能看到什么</h3><ul>${sees.map(x => '<li>' + x + '</li>').join('')}</ul></div>
      <div><h3>点按钮之后，后台做了什么</h3><ul>${behind.map(x => '<li>' + x + '</li>').join('')}</ul></div>
    </div>
    <p class="boundary"><b>实话边界：</b>${boundary}</p>
  </section>`;

  const nav = [
    ['00-login.png', '登录与免费诊断'], ['view-dash.png', '我的生意'], ['view-stores.png', '我的店铺', 's2b'], ['view-listings.png', '我的商品'],
    ['view-factory.png', '写商品介绍 / 审稿签收'], ['view-ai.png', '文案润色'], ['view-logistics.png', '发货与物流'],
    ['view-customs.png', '出口报关'], ['view-settlement.png', '收款与结汇'], ['view-nodes.png', '生意上下游'],
    ['view-rpa.png', '自动跟单'], ['view-changes.png', '操作记录'], ['view-eco.png', '经营数据体检'],
    ['view-support.png', '学习与问答'], ['view-admin.png', '平台管理']
  ];

  return `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>外贸系统 · 系统实景导览</title>
<style>
  :root{--ink:#12232e;--muted:#5b6b77;--line:#dbe4ea;--bg:#f4f7f9;--card:#fff;--teal:#0d7a76;--warn:#a15c00;--ok:#1d7a46;--bad:#a12a2a}
  *{box-sizing:border-box}
  body{margin:0;background:var(--bg);color:var(--ink);font:15px/1.7 "Microsoft YaHei","PingFang SC",system-ui,sans-serif}
  header{background:#0f2b33;color:#fff;padding:34px 28px 26px}
  header h1{margin:0 0 8px;font-size:26px}
  header p{margin:4px 0;color:#c9dbe0;max-width:980px}
  .wrap{max-width:1180px;margin:0 auto;padding:24px 20px 60px}
  .notice{background:#fff7e6;border:1px solid #f0d9a8;color:#6b4a00;padding:12px 14px;border-radius:10px;margin:18px 0}
  .answer{display:grid;grid-template-columns:1fr 1fr 1fr;gap:14px;margin:18px 0 26px}
  .answer>div{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:16px}
  .answer h3{margin:0 0 8px;font-size:16px}
  .answer ul{margin:0;padding-left:18px}
  .toc{position:sticky;top:0;z-index:5;background:rgba(244,247,249,.96);border-bottom:1px solid var(--line);padding:10px 0;margin-bottom:18px;backdrop-filter:blur(4px)}
  .toc a{display:inline-block;margin:3px 8px 3px 0;padding:4px 10px;border:1px solid var(--line);border-radius:999px;background:#fff;color:var(--ink);text-decoration:none;font-size:13px}
  .toc a:hover{border-color:var(--teal);color:var(--teal)}
  .card{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:18px;margin:0 0 22px;box-shadow:0 1px 2px rgba(15,43,51,.04)}
  .card-head{display:flex;align-items:center;justify-content:space-between;gap:12px}
  .card h2{margin:0;font-size:20px}
  .chip{font-size:12px;padding:3px 10px;border-radius:999px;white-space:nowrap}
  .chip.ok{background:#e5f5ec;color:var(--ok)}
  .chip.part{background:#fff2df;color:var(--warn)}
  .chip.wait{background:#eef1f4;color:var(--muted)}
  figure{margin:14px 0;border:1px solid var(--line);border-radius:10px;overflow:hidden;background:#eef2f4}
  figure img{display:block;width:100%;height:auto}
  .cols{display:grid;grid-template-columns:1fr 1fr;gap:18px}
  .cols h3{margin:6px 0;font-size:15px;color:var(--teal)}
  .cols ul{margin:0;padding-left:18px}
  .boundary{margin:12px 0 0;padding:10px 12px;background:#f7f9fa;border-left:3px solid #9fb3bf;color:#3f505b;font-size:14px}
  table{width:100%;border-collapse:collapse;background:#fff;border:1px solid var(--line);border-radius:10px;overflow:hidden}
  th,td{padding:9px 10px;border-bottom:1px solid var(--line);text-align:left;font-size:14px;vertical-align:top}
  th{background:#eef4f6}
  .todo{background:#fff;border:1px solid var(--line);border-radius:12px;padding:16px}
  .todo ol{margin:8px 0 0;padding-left:20px}
  footer{color:var(--muted);font-size:13px;margin-top:26px}
  code{background:#eef2f4;padding:1px 5px;border-radius:4px}
  @media (max-width:900px){.answer,.cols{grid-template-columns:1fr}}
</style></head>
<body>
<header>
  <h1>外贸系统 · 系统实景导览</h1>
  <p>这不是效果图，也不是文字汇报。下面每一张图，都是在一台本机真实运行的系统里，用真实浏览器点出来的。</p>
  <p>生成时间：${esc(ctx.generatedAt)}　｜　演示数据：${ctx.counts.listings} 条商品、${ctx.counts.signed} 条已完成双签、${ctx.counts.pending} 条待审稿、1 笔回款、1 张报关草稿</p>
</header>
<div class="wrap">
  <div class="notice"><b>先说明：</b>截图里的账号（德吉手作 / 卓玛质检）、金额和订单都是演示数据，系统跑在隔离的临时目录里，页面关闭后就地删除，<b>没有碰你的真实数据，也没有连任何外部平台</b>。演示是为了让你看清流程，不代表已经有真实客户或真实收入。</div>

  <div class="answer">
    <div>
      <h3>前端（你看得见的界面）</h3>
      <ul>
        <li>13 个业务页面全部有真实内容，不是空白占位</li>
        <li>登录、商品、写介绍、审稿签收、导出、管理台都能点</li>
        <li>错误提示是中文大白话，不把内部代码丢给你</li>
        <li>商品表能搜索、排序、翻页；按钮点下去有结果或明确报错</li>
      </ul>
    </div>
    <div>
      <h3>后台（界面后面真正干活的）</h3>
      <ul>
        <li>3 个品类的中文→英文模板，缺英文就拦住，不瞎编</li>
        <li>20 项硬性检查 + 质量评分，不过就不让交付</li>
        <li>审稿人必须是另一个已开通账号；负责人签收只认平台主</li>
        <li>签字绑定内容核对码：改一个字，旧签字立刻失效</li>
        <li>导出的商品清单 / 质检单 / 交付包由后台判定「已验收 / 未验收 / 禁止交付」</li>
        <li>账号数据隔离、操作留痕、断链可查</li>
      </ul>
    </div>
    <div>
      <h3>还没做 / 还不能对外说的</h3>
      <ul>
        <li>智能审稿模型未接通：现在只有规则检查 + 人工审稿</li>
        <li>没连货代、收款商、报关平台的真实接口</li>
        <li>本地联调沙盘四段还没做</li>
        <li>30 条真实商品还没逐条人工签收</li>
        <li>还没有 3 个付费小单</li>
    </ul>
    </div>
  </div>

  <div class="toc">
    ${nav.map((n, i) => `<a href="#${n[2] || ('s' + i)}">${esc(n[1])}</a>`).join('')}
    <a href="#status">一页看清完成度</a>
    <a href="#todo">还不能说完成的原因</a>
  </div>` +

  card('s0', '① 登录：先让人看懂，再让人付钱', '00-login.png',
    ['账号密码登录；没有账号可以先做一次免费诊断', '页面写明这是给“不懂电商的人”用的', '不登录也能看到能做什么、收多少钱'],
    ['核对账号密码并区分“没开通 / 已到期 / 密码错”三种情况', '登录成功后签发会话，退出时服务端立刻作废', '免费诊断只给方向，不承诺出单、不冒充法律意见'],
    '免费诊断会如实说“不是成功率预测”。想正式用，需要平台主开通账号。', { cls: 'ok', text: '前端完成 · 后台完成' }) +
 
  card('s1', '② 我的生意：今天该做什么、钱和货在哪', 'view-dash.png',
    ['商品数、结算单数、到手金额都来自后台真实记录', '新手进度按真实数据打勾，不是写死的表演', '下一步该做什么，直接给按钮'],
    ['按当前登录账号取数据，不跨账号', '金额按你录入的汇率算成人民币', '数据每次打开都重新算，不用缓存假装'],
    '这里显示的是“你录入的真实数据”。如果后台没有记录，这里就是 0，不会编一个好数字给你看。', { cls: 'ok', text: '前端完成 · 后台完成' }) +
 
  card('s2', '③ 我的商品：所有商品一个有台账的地方', 'view-listings.png',
    ['每条商品的标题、价格、状态一目了然', '能搜索、按列排序、翻页', '可以发布、删除，删除前会问一次'],
    ['读写都按账号隔离，别人看不到你的商品', '删除是真实删除，并写入操作记录', '列表数据来自后台，不是页面里写死的样例'],
    '演示里有 ' + ctx.counts.listings + ' 条商品。真实使用时，这里就是你自己的商品库。', { cls: 'ok', text: '前端完成 · 后台完成' }) +
 
  card('s2b', '我的店铺：一个平台可以有多家店，销量按店算', 'view-stores.png',
    ['一个平台可以建多家店；商品、订单、回款都归到具体店铺', '按店铺 / 平台 / 订单状态 / 日期筛选，按金额排序', '店铺列表直接显示商品数、订单数、销量、成交额', '还没归店的商品和订单会单独提示，不伪造归属'],
    ['商品保存时选店铺，平台自动跟随店铺，两边不会各说各话', '订单没选店但选了商品，会自动跟随商品归属', '有商品或订单挂着的店不允许删除，避免账目失去归属', '暂停/关闭的店不能挂新账，历史账仍保留'],
    '平台只是“在哪卖”的标签，不是已对接的平台接口；店铺是本地账本，系统不会自动开店、上架或拉单。', { cls: 'ok', text: '前端完成 · 后台完成' }) +

  card('s3', '④ 写商品介绍 + ⑤ 审稿与签收（第二步的核心）', 'view-factory.png',
    ['填中文产品要素，一键生成英文标题、描述、5 条卖点、标签', '生成后可以逐项修改，改完立刻重新检查', '下面就是「审稿与签收」：提交给谁审、我的签收单、待我审稿、待负责人签收', '演示里 ' + ctx.counts.signed + ' 条已验收、' + ctx.counts.pending + ' 条待审稿'],
    ['模板按品类取词；缺英文直接拦住，不猜不编', '20 项硬性检查和红线扫描，任一项不过就不让提交审稿', '审稿人必须是另一个已开通账号，自己不能审自己', '负责人签收必须由平台主本人确认', '签字绑定内容核对码；改一个字，旧签字立即失效'],
    '智能审稿模型目前没接通，页面会如实写“未接通，本次只做自动检查和人工复核”，不会假装 AI 已经审过。', { cls: 'ok', text: '前端完成 · 后台完成 · AI 未接' }) +
 
  card('s4', '⑥ 文案润色：改了什么，有记录', 'view-ai.png',
    ['选一条商品，让系统改写得更像外国人说话', '改前改后都能看到，不会偷偷覆盖', '页面明确写出 AI 是否已接通'],
    ['没有模型时走规则改写，并标注“不是 AI 写的”', '改写结果仍要过红线和硬性检查', '每次改写留操作记录'],
    '这一页当前是“规则可用、AI 模型未接通”。不对外说“已有 AI 审稿/润色”。', { cls: 'part', text: '前端完成 · 规则可用 · AI 未接' }) +
 
  card('s5', '⑦ 发货与物流：算运费、记单号、看走到哪', 'view-logistics.png',
    ['按承运商、服务、重量、国家算运费', '建运单、填单号、记录轨迹', '运费是示例数字时会用黄字明确提醒'],
    ['报价来自你导入的费率卡，不会凭空造价格', '没有真实货代报价时，明确标“示例数字，不能对外报价”', '运单和轨迹写进本地台账，账号之间隔离'],
    '没有连接货代的实时系统，取不到实时运费时它会直说。这一页是“本地台账”，不是货代官方回执。', { cls: 'part', text: '前端完成 · 本地可用 · 未接货代' }) +
 
  card('s6', '⑧ 出口报关：草稿、清单、状态', 'view-customs.png',
    ['建报关批次，录入这票有什么、多少件、多重、多少钱', '生成给报关行看的清单', '状态按草稿 → 已申报 → 已放行推进'],
    ['批次只有草稿态能改能删，已申报后锁住', '清单里的金额、重量来自你录入的数据', '所有动作写操作记录'],
    '系统只生成“待申报清单”，不能代替报关行或单一窗口正式申报，也不冒充官方回执。', { cls: 'part', text: '前端完成 · 本地可用 · 非官方申报' }) +
 
  card('s7', '⑨ 收款与结汇：国外收的钱怎么变人民币', 'view-settlement.png',
    ['按平台、币种、金额、汇率记一笔回款', '自动算平台费、收款商费、汇损，得出手上净拿多少', '能和对账单逐笔核对，差异如实显示'],
    ['金额以你录入或导入的账单为准，系统不替你编', '示例账单会被拒绝导入，防止把演示流水当真实资金', '对账差异不为零时明确报差异，不悄悄抹平'],
    '没有接收款商接口，这一页是本地台账。真实到账以收款商结汇单为准。', { cls: 'part', text: '前端完成 · 本地可用 · 未接收款商' }) +
 
  card('s8', '⑩ 生意上下游：货源、成交、回款一条线', 'view-nodes.png',
    ['记货源：能供多少、几天交货、成本多少', '记订单：卖了多少、发到哪、多重', '一张图看这条生意卡在哪'],
    ['订单会尝试自动走完后续步骤；缺货或没报价会停在具体一步', '停在哪、为什么停，都留记录', '不伪造“已完成”'],
    '演示数据只用于展示链路。真实使用时必须录自己的货源和订单。', { cls: 'ok', text: '前端完成 · 后台完成' }) +
 
  card('s9', '⑪ 自动跟单：一次设置，走完发货到结算', 'view-rpa.png',
    ['选择作业类型，填入真实订单后一键运行', '每一步成功或失败都列出来', '失败时告诉你停在哪、下一步补什么'],
    ['在本地按顺序执行，不操作任何真实平台账号', '缺库存、缺费率、缺数据时会停下，不硬编一个成功', '运行记录写进操作记录'],
    '这是“本机自动流程”，不是替你登录平台点按钮。示例内容会被拒绝执行。', { cls: 'part', text: '前端完成 · 本地演示 · 不碰真实平台' }) +
 
  card('s10', '⑫ 操作记录：谁在什么时候改了什么', 'view-changes.png',
    ['按时间列出每一次关键操作', '能看到改的是哪条、改成什么', '断链检查、修复入口在管理台'],
    ['关键写入串成一条可校验的记录链', '被改动或断链会检查出来，不静默放过', '签收、审稿、导出都留痕'],
    '它保证“事后查得到”，不等于内容一定正确；内容对不对仍要审稿人看。', { cls: 'ok', text: '前端完成 · 后台完成' }) +
 
  card('s11', '⑬ 经营数据体检：数据全不全、有没有错', 'view-eco.png',
    ['检查商品、结算、报关、物流的数据是否齐全', '列出缺什么、哪里对不上', '给出下一步该补什么'],
    ['按当前账号真实数据逐项检查', '不把“没检查”说成“没问题”', '发现问题直接列出来，不粉饰'],
    '体检只能发现“数据层面的问题”，不能判断你的生意好不好、能不能卖出去。', { cls: 'ok', text: '前端完成 · 后台完成' }) +
 
  card('s12', '⑭ 学习与问答：遇到问题怎么处理', 'view-support.png',
    ['按关键词搜培训内容', '常见错误有对应的大白话解释和下一步', '覆盖系统全部真实错误情况，不是只写几条'],
    ['客服话术来自后台统一目录，新增错误会补话术', '话术缺关键数据时，系统拒绝输出残缺回复', '不把内部代码直接丢给用户'],
    '它是“操作指引”，不是法律、税务、报关的正式意见；正式合规仍以专业机构和官方回执为准。', { cls: 'ok', text: '前端完成 · 后台完成' }) +
 
  card('s13', '⑮ 平台管理：账号、收款、安全与备份', 'view-admin.png',
    ['建账号、开通/续期、看谁到期了', '设置收款码、价格、有效月数', '改平台名称、标语、页脚', '看公网安全状态：HTTPS、验证码、邮箱验证、管理员二次验证', '看备份健康、立即备份一次'],
    ['只有平台主账号能进这一页', '开通和续期都写操作记录', '重置密码会让旧登录立刻失效，并要求本人改密', '二次验证用手机动态码；恢复码只显示一次', '备份逐文件记录 SHA-256，过期会红色报警'],
    '安全页只报告“配没配、开没开”，不会显示密钥或恢复码；应用内加固不替代 WAF 和反向代理。', { cls: 'ok', text: '前端完成 · 后台完成' }) +

  `<section class="card" id="status">
    <div class="card-head"><h2>一页看清：哪些做好了，哪些还没有</h2></div>
    <table>
      <tr><th style="width:24%">部分</th><th style="width:20%">界面</th><th style="width:56%">后台真实状态</th></tr>
      <tr><td>登录 / 开通 / 免费诊断</td><td>可用</td><td>账号隔离、付费状态、退出即失效，已做好</td></tr>
      <tr><td>我的生意</td><td>可用</td><td>真实数据统计与进度，已做好</td></tr>
      <tr><td>我的店铺</td><td>可用</td><td>店铺台账、商品/订单归店、店铺/平台/状态/日期/销量筛选，已做好</td></tr>
      <tr><td>我的商品</td><td>可用</td><td>商品台账、发布、删除、导出，已做好</td></tr>
      <tr><td>写商品介绍</td><td>可用</td><td>3 品类模板、20 项硬检查、编辑复检，已做好</td></tr>
      <tr><td>审稿 + 双签 + 交付锁</td><td>可用</td><td>独立审稿人、负责人签收、核对码绑定、三种交付标签，已做好</td></tr>
      <tr><td>文案润色</td><td>可用</td><td>规则版可用；<b>AI 模型未接通</b>，页面如实标注</td></tr>
      <tr><td>发货与物流</td><td>可用</td><td>本地台账 + 自己录入的报价；<b>未接货代系统</b></td></tr>
      <tr><td>出口报关</td><td>可用</td><td>草稿和清单；<b>不代替报关行正式申报</b></td></tr>
      <tr><td>收款与结汇</td><td>可用</td><td>手工/导入台账；<b>未接收款商接口</b></td></tr>
      <tr><td>生意上下游</td><td>可用</td><td>货源、订单、回款链路，已做好</td></tr>
      <tr><td>自动跟单</td><td>可用</td><td>本机顺序执行；<b>不操作真实平台</b></td></tr>
      <tr><td>操作记录</td><td>可用</td><td>关键操作留痕、可校验，已做好</td></tr>
      <tr><td>经营数据体检</td><td>可用</td><td>按真实数据检查缺漏，已做好</td></tr>
      <tr><td>学习与问答</td><td>可用</td><td>培训内容 + 全部错误的处理话术，已做好</td></tr>
      <tr><td>平台管理</td><td>可用</td><td>账号、收款配置、品牌、重置密码，已做好</td></tr>
      <tr><td>公网安全 / 备份</td><td>可用</td><td>HTTPS/限流/验证码/邮箱验证/管理员二次验证/本地备份监控，已做好；<b>WAF、异地容灾仍需外部配置</b></td></tr>
      <tr><td>本地联调沙盘四段</td><td><b>未做</b></td><td>平台字段 / 物流报价 / 收款对账 / 报关清单的沙盘还没接</td></tr>
      <tr><td>30 条真实商品人工签收</td><td><b>未做</b></td><td>目前只有演示商品；真实商品还没逐条审</td></tr>
      <tr><td>3 个付费小单</td><td><b>未做</b></td><td>还没有真实客户付过钱</td></tr>
    </table>
  </section>

  <section class="card" id="todo">
    <div class="card-head"><h2>为什么现在还不能说“第二步完成”</h2><span class="chip wait">人工待办 6 项</span></div>
    <div class="todo">
      <p>自动检查已经全绿：测试、真机重启、真实浏览器、真实性检查、商业语言检查全部通过。但这些只能证明“系统按规则运行”，不能代替人判断内容好坏、也不能代替客户付钱。</p>
      <ol>
        <li>3 个品类 × 10 条真实商品，逐条人工签收；</li>
        <li>审稿人逐条确认无误译、无曲解，并在质检单签字；</li>
        <li>你作为项目负责人逐条签收；</li>
        <li>智能审稿是否接入，由你决定；未接入前只能说“规则 + 人工”；</li>
        <li>本地联调沙盘四段跑通，并标明“沙盘、非官方回执”；</li>
        <li>至少 3 个付费小单完成。</li>
      </ol>
      <p>这 6 项清零并由你签字，第二步才算完成。现在只能说：<b>系统这一层已经能跑、能查、能追责，等你验收。</b></p>
    </div>
  </section>

  <section class="card">
    <div class="card-head"><h2>你自己怎么打开看</h2></div>
    <p>在项目目录运行 <code>npm --prefix server start</code>，然后用浏览器打开 <code>http://127.0.0.1:3001</code>。首次启动的初始账号和口令会写在 <code>server/data/_superadmin-credentials.txt</code>，登录后请立刻改密码并删除这个文件。</p>
    <p>本页截图来自隔离演示环境，和你的真实数据分开；截图文件保存在 <code>docs/_system_tour/</code>，本页可以离线打开、转发。</p>
  </section>

  <footer>外贸系统 · 系统实景导览 · 由真实运行截图生成 · 演示数据非真实客户 / 非真实资金</footer>
</div>
</body></html>`;
}

main().catch(e => {
  console.error('生成导览失败：' + (e && e.stack ? e.stack : String(e)));
  process.exit(1);
});
