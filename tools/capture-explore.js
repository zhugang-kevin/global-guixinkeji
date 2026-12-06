// ============================================================
// capture-explore.js — 生成「免费诊断说明」HTML（真实截图）
// ------------------------------------------------------------
// 做什么：在隔离临时数据目录里启动真实系统，用真实 Chrome 打开登录页，
//        走一遍免费诊断的完整流程，截下表单、三种结论、成本试算、
//        资质清单与服务商空态，最后把截图和说明打包成一个独立 HTML。
// 边界：只写 docs/_explore_evidence 与 docs/免费诊断说明.html；
//      临时数据跑完删除，不碰 server/data 的真实数据。
// ============================================================
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');

const PROJECT_ROOT = path.resolve(__dirname, '..');
const SERVER_DIR = path.join(PROJECT_ROOT, 'server');
const OUT_DIR = path.join(PROJECT_ROOT, 'docs', '_explore_evidence');
const HTML_OUT = path.join(PROJECT_ROOT, 'docs', '免费诊断说明.html');
const TMP_ROOT = path.resolve(os.tmpdir());
const TMP_PREFIX = 'tibet-opc-explore-';
const SA_PWD = 'explore-demo-pwd-2026';

function assertWrite(p) {
  const a = path.resolve(p);
  const inProject = a === PROJECT_ROOT || a.startsWith(PROJECT_ROOT + path.sep);
  if (!inProject) throw new Error('WRITE_OUT_OF_SCOPE: ' + a);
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
function findBrowser() { for (const p of BROWSERS) if (fs.existsSync(p)) return p; return null; }

function createCdp(wsUrl) {
  const ws = new WebSocket(wsUrl);
  let seq = 1;
  const pending = new Map();
  const ready = new Promise((resolve, reject) => {
    ws.addEventListener('open', () => resolve());
    ws.addEventListener('error', () => reject(new Error('CDP 连接失败')));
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
      const t = setTimeout(() => { if (pending.has(id)) { pending.delete(id); reject(new Error('CDP 超时: ' + method)); } }, timeoutMs || 20000);
      const cur = pending.get(id);
      const r0 = cur.resolve, j0 = cur.reject;
      cur.resolve = v => { clearTimeout(t); r0(v); };
      cur.reject = e => { clearTimeout(t); j0(e); };
    });
  }
  return { ws, ready, send };
}
function esc(s) {
  return String(s === undefined || s === null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

async function main() {
  if (typeof WebSocket !== 'function') throw new Error('当前 Node 版本缺少内置 WebSocket');
  const browserExe = findBrowser();
  if (!browserExe) throw new Error('未找到 Chrome / Edge');

  fs.mkdirSync(assertWrite(OUT_DIR), { recursive: true });
  const tmpDir = fs.mkdtempSync(path.join(TMP_ROOT, TMP_PREFIX));
  const dataDir = path.join(tmpDir, 'data');
  const profileDir = path.join(tmpDir, 'chrome-profile');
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
  async function waitHealth() {
    for (let i = 0; i < 100; i++) {
      try { const r = await fetch(BASE + '/health'); if (r.status === 200) return; } catch (e) { }
      await sleep(200);
    }
    throw new Error('后端未启动：' + serverLog.slice(-500));
  }

  try {
    await waitHealth();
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
      throw new Error('等待超时：' + label);
    };
    async function saveShot(name, clip) {
      const r = await S('Page.captureScreenshot', clip ? { format: 'png', clip, captureBeyondViewport: true } : { format: 'png' }, 40000);
      const buf = Buffer.from(r.data || '', 'base64');
      if (buf.slice(0, 8).toString('hex') !== '89504e470d0a1a0a') throw new Error('截图不是 PNG：' + name);
      const file = assertWrite(path.join(OUT_DIR, name));
      fs.writeFileSync(file, buf);
      shots.push({ name, bytes: buf.length, sha256: crypto.createHash('sha256').update(buf).digest('hex') });
    }
    async function fullPage(name) {
      const h = await evaluate(`Math.max(document.getElementById('auth').scrollHeight, document.documentElement.scrollHeight, 900)`);
      await S('Emulation.setDeviceMetricsOverride', { width: 1440, height: Math.min(1800, Math.max(900, h + 20)), deviceScaleFactor: 1, mobile: false });
      await sleep(250);
      await saveShot(name);
      await S('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    }
    // 只截弹窗本身：先给足高度，再按弹窗边界裁切，避免截到一大片灰色遮罩。
    async function modalShot(name) {
      const need = await evaluate(`(()=>{const b=document.getElementById('ex_body');
        return b ? Math.max(700, b.scrollHeight + 120) : 900;})()`);
      const vh = Math.min(2400, Math.max(1000, Math.ceil(need / 0.86) + 80));
      await S('Emulation.setDeviceMetricsOverride', { width: 1440, height: vh, deviceScaleFactor: 1, mobile: false });
      await sleep(350);
      const rect = await evaluate(`(()=>{const m=document.querySelector('.modal[role="dialog"]');
        if(!m) return null; const b=m.getBoundingClientRect();
        return {x:Math.floor(b.x),y:Math.floor(b.y),width:Math.ceil(b.width),height:Math.ceil(b.height)};})()`);
      if (!rect) throw new Error('找不到诊断弹窗');
      await saveShot(name, { x: rect.x, y: rect.y, width: rect.width, height: rect.height, scale: 1 });
      await S('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    }
    async function openExplore() {
      await evaluate('OPCExplore.open()');
      await waitFor(() => evaluate("!!document.getElementById('ex_cat')"), 8000, '诊断表单');
    }
    async function fillDiagnosis(c) {
      await evaluate(`(()=>{
        const set=(id,v)=>{const e=document.getElementById(id); if(e) e.value=v;};
        set('ex_cat', ${JSON.stringify(c.category)});
        set('ex_prov', ${JSON.stringify(c.province || '')});
        set('ex_budget', ${JSON.stringify(String(c.budget))});
        set('ex_hours', ${JSON.stringify(String(c.hours))});
        const s=document.getElementById('ex_supply'); if(s) s.checked=${c.supply ? 'true' : 'false'};
        const e=document.getElementById('ex_entity'); if(e) e.checked=${c.entity ? 'true' : 'false'};
      })()`);
    }
    async function diagnose(c) {
      await openExplore();
      await fillDiagnosis(c);
      await evaluate("document.getElementById('ex_go').click()");
      await waitFor(() => evaluate("!!document.querySelector('.diag-hero')"), 8000, '诊断结果');
      await sleep(300);
    }
    async function closeExplore() {
      await evaluate('OPCExplore.close()');
      await sleep(250);
    }

    await S('Page.navigate', { url: BASE + '/' });
    await waitFor(() => evaluate("document.readyState==='complete' && !!document.getElementById('btn_explore')"), 20000, '登录页');
    await sleep(600);
    await fullPage('explore-login.png');

    // 表单
    await openExplore();
    await sleep(300);
    await modalShot('01-form.png');

    // 例 1：可以先小单试
    const tryCase = { category: '手工编织围巾', province: '云南 大理', budget: 50000, hours: 30, supply: true, entity: true };
    await fillDiagnosis(tryCase);
    await evaluate("document.getElementById('ex_go').click()");
    await waitFor(() => evaluate("!!document.querySelector('.diag-hero')"), 8000, '诊断结果 A');
    await sleep(300);
    await modalShot('02-result-try.png');

    // 成本试算
    await evaluate("document.getElementById('ex_next').click()");
    await waitFor(() => evaluate("!!document.getElementById('ex_cost')"), 8000, '成本表单');
    await evaluate(`(()=>{
      const set=(id,v)=>{const e=document.getElementById(id); if(e) e.value=v;};
      set('ex_factory','30'); set('ex_freight','8'); set('ex_pack','2'); set('ex_price','10');
      set('ex_fx','7.2'); set('ex_pf','10'); set('ex_prf','1'); set('ex_ad','16'); set('ex_return','5');
    })()`);
    await evaluate("document.getElementById('ex_cost').click()");
    await waitFor(() => evaluate("document.body.innerText.indexOf('每卖一单')>=0"), 8000, '成本结果');
    await sleep(300);
    await modalShot('03-cost.png');

    // 合规清单
    await evaluate("document.getElementById('ex_next').click()");
    await waitFor(() => evaluate("!!document.getElementById('ex_comp')"), 8000, '合规表单');
    await evaluate(`(()=>{
      const set=(id,v)=>{const e=document.getElementById(id); if(e) e.value=v;};
      set('ex_ccat','手工编织围巾'); set('ex_dest','US'); set('ex_plat','Etsy');
    })()`);
    await evaluate("document.getElementById('ex_comp').click()");
    await waitFor(() => evaluate("document.body.innerText.indexOf('强制')>=0"), 8000, '合规结果');
    await sleep(300);
    await modalShot('04-compliance.png');

    // 服务商空态
    await evaluate("document.getElementById('ex_next').click()");
    await waitFor(() => evaluate("document.body.innerText.indexOf('服务商')>=0"), 8000, '服务商步骤');
    await sleep(300);
    await modalShot('05-providers-empty.png');

    // 例 2：现在不建议投入
    await closeExplore();
    await diagnose({ category: '木碗', province: '云南 大理', budget: 8000, hours: 10, supply: true, entity: false });
    await modalShot('06-result-not-yet.png');
    await closeExplore();

    // 例 3：先补条件
    await diagnose({ category: '红珊瑚手串', province: '云南 大理', budget: 50000, hours: 30, supply: true, entity: true });
    await modalShot('07-result-prepare.png');
    await closeExplore();

    // 用真实 API 取三组结论，写进说明页（不是前端抄一份文案）
    const cases = [
      { name: '可以先小单试', input: tryCase },
      { name: '现在不建议投入', input: { category: '木碗', province: '云南 大理', budget: 8000, hours: 10, supply: true, entity: false } },
      { name: '先补条件', input: { category: '红珊瑚手串', province: '云南 大理', budget: 50000, hours: 30, supply: true, entity: true } }
    ];
    for (const c of cases) {
      const apiInput = {
        category: c.input.category, province: c.input.province || '',
        budgetCny: c.input.budget, hoursPerWeek: c.input.hours,
        hasSupply: !!c.input.supply, hasEntity: !!c.input.entity
      };
      const r = await fetch(BASE + '/api/explore/diagnose', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(apiInput)
      }).then(x => x.json());
      c.result = r;
    }

    const img = name => 'data:image/png;base64,' + fs.readFileSync(path.join(OUT_DIR, name)).toString('base64');
    const html = renderHtml({ shots, img, cases });
    fs.writeFileSync(assertWrite(HTML_OUT), html, 'utf8');
    fs.writeFileSync(assertWrite(path.join(OUT_DIR, 'explore-manifest.json')), JSON.stringify({
      generatedAt: new Date().toISOString(),
      tool: 'tools/capture-explore.js',
      source: '真实本机系统 + 隔离临时数据；截图内为演示输入，不是真实客户',
      shots,
      cases: cases.map(c => ({ name: c.name, input: c.input, verdict: c.result && c.result.verdict, verdictLabel: c.result && c.result.verdictLabel }))
    }, null, 2) + '\n', 'utf8');

    console.log('免费诊断说明已生成：' + HTML_OUT);
    console.log('截图 ' + shots.length + ' 张；三组结论：' + cases.map(c => c.name + '=' + (c.result && c.result.verdict)).join(' / '));
  } finally {
    try { if (cdp) cdp.ws.close(); } catch (e) { }
    try { if (browserProc) browserProc.kill(); } catch (e) { }
    try { if (serverProc) serverProc.kill(); } catch (e) { }
    for (let i = 0; i < 3; i++) {
      try { fs.rmSync(tmpDir, { recursive: true, force: true }); break; } catch (e) { }
    }
  }
}

function renderHtml(ctx) {
  const caseCards = ctx.cases.map(c => {
    const r = c.result || {};
    return `<div class="case">
      <div class="case-head"><b>${esc(c.name)}</b><span class="verdict ${esc(r.verdict || '')}">${esc(r.verdictLabel || '')}</span></div>
      <table class="mini">
        <tr><td>填了什么</td><td>${esc(c.input.category)} · ${esc(c.input.province || '')} · 资金 ¥${esc(c.input.budget)} · 每周 ${esc(c.input.hours)} 小时 · 货源 ${c.input.supply ? '有' : '无'} · 主体 ${c.input.entity ? '有' : '无'}</td></tr>
        <tr><td>品类风险</td><td>${esc(r.categoryRisk || '—')}：${esc(r.categoryNote || '')}</td></tr>
        <tr><td>判断依据</td><td>${(r.factors || []).map(f => (f.ok ? '✓ ' : '! ') + esc(f.label + '：' + f.detail)).join('<br>')}</td></tr>
        <tr><td>必须做</td><td>${(r.mustDo || []).map(esc).join('<br>')}</td></tr>
        <tr><td>不要做</td><td>${(r.mustNot || []).map(esc).join('<br>')}</td></tr>
        <tr><td>结果性质</td><td>规则加权 · verified=false · notAdvice=true · 不是成功率预测</td></tr>
      </table>
    </div>`;
  }).join('');

  return `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>外贸系统 · 免费诊断是什么、结果长什么样</title>
<style>
:root{--ink:#12232e;--muted:#5b6b77;--line:#dbe4ea;--bg:#f4f7f9;--card:#fff;--teal:#0d7a76;--warn:#a15c00;--ok:#1d7a46;--bad:#a12a2a}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--ink);font:15px/1.75 "Microsoft YaHei","PingFang SC",system-ui,sans-serif}
header{background:#0f2b33;color:#fff;padding:36px 28px 28px}
header h1{margin:0 0 10px;font-size:27px}
header p{margin:5px 0;color:#c9dbe0;max-width:980px}
.wrap{max-width:1160px;margin:0 auto;padding:24px 20px 70px}
h2{margin:34px 0 12px;font-size:21px}
h3{margin:18px 0 8px;font-size:16px;color:var(--teal)}
.card{background:#fff;border:1px solid var(--line);border-radius:14px;padding:18px;margin:0 0 18px;box-shadow:0 1px 2px rgba(15,43,51,.04)}
.notice{background:#fff7e6;border:1px solid #f0d9a8;color:#6b4a00;padding:12px 14px;border-radius:10px;margin:16px 0}
.summary{display:grid;grid-template-columns:repeat(4,1fr);gap:12px;margin:18px 0}
.summary>div{background:#fff;border:1px solid var(--line);border-radius:12px;padding:14px}
.summary b{display:block;font-size:15px;margin-bottom:4px}
.summary span{font-size:12.5px;color:var(--muted)}
figure{margin:14px 0;border:1px solid var(--line);border-radius:10px;overflow:hidden;background:#eef2f4}
figure img{display:block;width:100%;height:auto}
figcaption{font-size:12px;color:var(--muted);padding:8px 10px;background:#fff;border-top:1px solid var(--line)}
table{width:100%;border-collapse:collapse;background:#fff;border:1px solid var(--line);border-radius:10px;overflow:hidden;margin:10px 0}
th,td{padding:9px 10px;border-bottom:1px solid var(--line);text-align:left;font-size:13.5px;vertical-align:top}
th{background:#eef4f6}
.mini td:first-child{width:110px;color:var(--muted);white-space:nowrap}
.case{border:1px solid var(--line);border-radius:12px;padding:14px 16px;margin:12px 0;background:#fff}
.case-head{display:flex;justify-content:space-between;gap:10px;align-items:center}
.verdict{font-size:12px;padding:3px 9px;border-radius:999px;background:#eef1f4;color:var(--muted)}
.verdict.try{background:#e5f5ec;color:var(--ok)}
.verdict.prepare{background:#fff2df;color:var(--warn)}
.verdict.not_yet{background:#fdecec;color:var(--bad)}
.two{display:grid;grid-template-columns:1fr 1fr;gap:16px}
.kv{font-size:13.5px}
.kv b{color:var(--teal)}
ol,ul{padding-left:20px}
.boundary{background:#f7f9fa;border-left:3px solid #9fb3bf;padding:10px 12px;color:#3f505b;font-size:13.5px}
code{background:#eef2f4;padding:1px 5px;border-radius:4px}
footer{color:var(--muted);font-size:13px;margin-top:28px}
@media(max-width:900px){.summary,.two{grid-template-columns:1fr 1fr}}
@media(max-width:600px){.summary,.two{grid-template-columns:1fr}}
</style></head>
<body>
<header>
  <h1>免费诊断是什么？结果长什么样？</h1>
  <p>这是给“还没开店、不知道从哪开始”的人用的第一步。不注册、不付费，填几项就给结论。</p>
  <p>下面每一张图都是真实系统里点出来的，不是效果图；三组结论也来自真实接口。</p>
</header>
<div class="wrap">
  <div class="notice"><b>先分清两个词：</b>“免费诊断”严格说是第一步里的第 1 个工具；整个免费第一步其实有 4 个工具：诊断、成本试算、资质清单、服务商目录。点“开始免费诊断”会把这 4 步串起来。</div>

  <div class="summary">
    <div><b>不用注册</b><span>不填手机号、不填身份信息</span></div>
    <div><b>不用付钱</b><span>免费给结论，不卖课、不卖软件</span></div>
    <div><b>4 项 + 2 个勾选</b><span>品类、地区、资金、时间；货源、主体</span></div>
    <div><b>3 分钟</b><span>规则算，不排队等人工</span></div>
  </div>

  <h2>一、登录页上的入口</h2>
  <figure><img src="${ctx.img('explore-login.png')}" alt="登录页免费诊断入口"><figcaption>登录页最上面就是“开始免费诊断”，不用先注册。</figcaption></figure>

  <h2>二、诊断要填什么</h2>
  <table>
    <tr><th>要填的</th><th>为什么问</th><th>不填会怎样</th></tr>
    <tr><td>卖什么品类 / 产品</td><td>决定品类合规风险：食品、化妆品、电池、儿童用品、濒危材质等风险不同</td><td>必填；不填无法判断</td></tr>
    <tr><td>在哪个省 / 市</td><td>只用于推荐当地综试区公共服务平台，不用于判断能不能做</td><td>可以不填，会推荐“当地”而不是具体省市</td></tr>
    <tr><td>可投入资金（元）</td><td>低于 5000 元抗风险很弱；2 万以上才覆盖小单试错 + 头程 + 少量广告</td><td>必填；按你亏得起的钱填，不要借</td></tr>
    <tr><td>每周可投入小时</td><td>低于 8 小时不建议急着开店；8–20 小时只能单平台单店</td><td>必填；不要填“理论上能挤出来”的时间</td></tr>
    <tr><td>有没有稳定货源</td><td>没有货源就无法履约，这是硬条件</td><td>勾选；不勾会被判“先补条件”</td></tr>
    <tr><td>有没有营业执照 / 个体户</td><td>正式出口、平台入驻通常需要主体</td><td>勾选；没有也能先诊断，但会进“必须做”</td></tr>
  </table>
  <figure><img src="${ctx.img('01-form.png')}" alt="免费诊断表单"><figcaption>真实表单：四项输入 + 两个勾选。</figcaption></figure>

  <h2>三、诊断会给出什么</h2>
  <p>只有三种结论，不会给你“成功率 87%”这种假精度：</p>
  <table>
    <tr><th>结论</th><th>什么时候给</th><th>意思</th></tr>
    <tr><td><b>可以先小单试</b></td><td>有货源、品类不是高风险，资金 / 时间 / 主体三项里最多只缺一项</td><td>按最小成本跑通一单，不要先囤货、不要先投广告</td></tr>
    <tr><td><b>先补条件</b></td><td>没有货源，或品类是高风险（食品 / 化妆品 / 电池 / 儿童 / 濒危材质等）</td><td>先把货源或资质解决，再谈开店</td></tr>
    <tr><td><b>现在不建议投入</b></td><td>资金、时间、主体里缺两项以上</td><td>先补短板，别借钱、别辞职、别买课</td></tr>
  </table>
  <div class="two">
    <div class="card"><h3>固定会给的 5 个判断依据</h3><ul>
      <li>货源与生产能力</li><li>可投入资金</li><li>每周可投入时间</li><li>经营主体</li><li>品类合规风险</li>
    </ul></div>
    <div class="card"><h3>固定会给的行动清单</h3><ul>
      <li>接下来必须做（按顺序）</li><li>现在不要做（4 条硬规矩）</li><li>当地可用资源（综试区 / 报关行）</li><li>结果性质说明：规则加权，不是成功率预测</li>
    </ul></div>
  </div>

  <h2>四、三种结论的真实样子</h2>
  <h3>例 1：可以先小单试</h3>
  <figure><img src="${ctx.img('02-result-try.png')}" alt="诊断结果：可以先小单试"><figcaption>手工编织围巾 · 云南大理 · 5 万 · 每周 30 小时 · 有货源 · 有主体</figcaption></figure>
  <h3>例 2：现在不建议投入</h3>
  <figure><img src="${ctx.img('06-result-not-yet.png')}" alt="诊断结果：现在不建议投入"><figcaption>木碗 · 8 千 · 每周 10 小时 · 有货源 · 无主体：资金、时间、主体三项缺口</figcaption></figure>
  <h3>例 3：先补条件</h3>
  <figure><img src="${ctx.img('07-result-prepare.png')}" alt="诊断结果：先补条件"><figcaption>红珊瑚手串：濒危材质高风险，先解决资质，不是“改个词就能卖”</figcaption></figure>
  ${caseCards}

  <h2>五、免费第一步的另外三个工具</h2>
  <h3>1）单品成本试算</h3>
  <p>算一件商品卖一单到底赚多少：出厂价、头程、包装、售价、汇率、平台佣金、收款手续费、广告费、退货率。会给出最大可承受广告费，以及售价降 10%、头程涨 20% 等变化的敏感度。</p>
  <figure><img src="${ctx.img('03-cost.png')}" alt="单品成本试算"><figcaption>真实计算结果：每卖一单赚多少、钱花在哪、哪个变量最要命。</figcaption></figure>
  <h3>2）资质与合规清单</h3>
  <p>按品类、目的国、平台列出“强制 / 条件性 / 待确认”三类事项，每项都写为什么、怎么办、找谁核。不是法律意见，最终以报关行、认证机构和平台官方为准。</p>
  <figure><img src="${ctx.img('04-compliance.png')}" alt="资质与合规清单"><figcaption>真实清单：强制项、条件性项、待确认项分开列。</figcaption></figure>
  <h3>3）服务商目录</h3>
  <p>由平台负责人人工录入，不做预置、不编造、不担保。没有录入时会直接说“还没有服务商”，不会拿假名单充数。</p>
  <figure><img src="${ctx.img('05-providers-empty.png')}" alt="服务商目录空态"><figcaption>真实空态：没有服务商就直说，并告诉你先找当地报关行 / 综试区。</figcaption></figure>

  <h2>六、它不做什么（必须说清）</h2>
  <div class="card">
    <ul>
      <li><b>不是成功率预测：</b>没有“87% 能成”这种数字，规则算不出成功率。</li>
      <li><b>不是法律 / 税务 / 海关意见：</b>结论只供你决定下一步，最终以官方与持牌服务商书面意见为准。</li>
      <li><b>不替你做平台审核：</b>平台类目规则以平台官方为准。</li>
      <li><b>不承诺出单、不承诺回本：</b>诊断只判断“现在该不该动手”，不保证结果。</li>
      <li><b>不代收资金、不替服务商背书：</b>服务商目录只是线索，价格与资质你自己核。</li>
      <li><b>不保存身份信息：</b>诊断与试算不落盘；只有你主动提交线索时才记录联系方式。</li>
    </ul>
  </div>

  <h2>七、为什么免费，以及它怎么接后面的付费</h2>
  <div class="card">
    <p><b>为什么免费：</b>多数人卡在“不知道能不能做”，先收费只会把人挡在门外；免费诊断先给结论，建立信任。</p>
    <p><b>怎么接付费：</b>诊断之后，如果结论是“可以先小单试”，下一步才是保存商品、写英文 Listing、做审稿签收、报关/物流/结算台账；这些需要开通账号。免费诊断本身不保存业务数据，也不替你做作业。</p>
    <p><b>一句话口径：</b>免费告诉你能不能做、还缺什么；付费帮你把要做的事记清楚、查得到、能交付。</p>
  </div>

  <footer>
    生成时间：${esc(new Date().toLocaleString('zh-CN', { hour12: false }))}　｜　
    截图来源：真实本机系统 + 隔离临时数据；演示输入不是真实客户　｜　
    文件：docs/免费诊断说明.html
  </footer>
</div>
</body></html>`;
}

main().catch(e => {
  console.error('生成失败：', e && e.stack ? e.stack : e);
  process.exit(1);
});
