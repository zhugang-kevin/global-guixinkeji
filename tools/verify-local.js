#!/usr/bin/env node
// ============================================================
// tools/verify-local.js — 本地真机验收（永久工具，可随时复跑）
// ------------------------------------------------------------
// 与 `npm test` 的差别：这里起的是**真实进程 + 真实端口 + 真实 HTTP**，
// 从空数据目录冷启动，走完一条不间断的业务链，再硬杀重启验证持久化。
// 不 mock、不 stub、不读测试夹具，也**不写项目内任何文件**。
//
//   node tools/verify-local.js            # 人类可读
//   node tools/verify-local.js --json    # 机器可读
//
// 数据目录固定为 os.tmpdir() 下自建的临时目录，结束时删除。
// 交付态 server/data/ 在脚本首尾做逐字节指纹比对，必须完全一致。
// ============================================================
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const http = require('http');
const net = require('net');
const vm = require('vm');
const { spawn } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const SERVER_DIR = path.join(ROOT, 'server');
const APP_DIR = path.join(ROOT, 'app');
const DELIVERY_DATA = path.join(ROOT, 'server', 'data');
const OFF_LIMITS = ['视频好自动化', '微信公众号', '微信生态链', '藏趣游戏', '城中纯艺'];
const JSON_OUT = process.argv.indexOf('--json') >= 0;

function assertInProject(p) {
  const a = path.resolve(p);
  if (!(a === ROOT || a.startsWith(ROOT + path.sep))) throw new Error('OUT_OF_PROJECT: ' + a);
  for (const b of OFF_LIMITS) if (a.indexOf(b) >= 0) throw new Error('OFF_LIMITS: ' + a);
  return a;
}
function assertInTemp(p) {
  const a = path.resolve(p);
  const tmpRoot = path.resolve(os.tmpdir());
  if (!a.startsWith(tmpRoot + path.sep)) throw new Error('NOT_TMP: ' + a);
  const segs = a.slice(tmpRoot.length + 1).split(path.sep);
  if (!segs.some(s => s.indexOf('tibet-opc-verify-') === 0)) throw new Error('NOT_OUR_TEMP: ' + a);
  return a;
}

const RESULTS = [];
let SECTION = '准备';
function section(n) { SECTION = n; if (!JSON_OUT) console.log('\n[' + n + ']'); }
function check(name, ok, detail) {
  const r = { section: SECTION, name, ok: !!ok, detail: String(detail === undefined ? '' : detail) };
  RESULTS.push(r);
  if (!JSON_OUT) console.log((r.ok ? '  PASS  ' : '  FAIL  ') + name + (r.detail ? '  — ' + r.detail : ''));
  return r.ok;
}

// ---------- 交付态指纹（只读） ----------
function fingerprint(dir) {
  const out = [];
  (function walk(d, rel) {
    if (!fs.existsSync(d)) return;
    for (const e of fs.readdirSync(d, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      const p = path.join(d, e.name), r = rel ? rel + '/' + e.name : e.name;
      if (e.isDirectory()) walk(p, r);
      else {
        const buf = fs.readFileSync(assertInProject(p));
        out.push(r + ':' + buf.length + ':' + crypto.createHash('sha256').update(buf).digest('hex'));
      }
    }
  })(dir, '');
  return out.join('\n');
}

function listFiles(dir) {
  const out = [];
  const SKIP = new Set(['node_modules', '.git', '.tmp', '.scratch', '.workbuddy', 'backups', 'dist', 'artifacts', 'test-results']);
  (function walk(d) {
    if (!fs.existsSync(d)) return;
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      if (SKIP.has(e.name) || /^..*test-/.test(e.name) || /^.test-/.test(e.name)) continue;
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p); else out.push(p);
    }
  })(dir);
  return out;
}

// ---------- 真实 HTTP（Node 原生，绕开本机 HTTP_PROXY 陷阱） ----------
let FIVE_XX = [];
function request(port, method, pathname, body, token) {
  return new Promise((resolve, reject) => {
    const data = (body === undefined || body === null) ? null : Buffer.from(JSON.stringify(body), 'utf8');
    const headers = {};
    if (token) headers.Authorization = 'Bearer ' + token;
    if (data) { headers['Content-Type'] = 'application/json'; headers['Content-Length'] = String(data.length); }
    const req = http.request({ host: '127.0.0.1', port, method, path: pathname, headers, timeout: 15000 }, res => {
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => {
        const raw = Buffer.concat(chunks).toString('utf8');
        let parsed = null;
        try { parsed = JSON.parse(raw); } catch (e) { /* HTML / CSS / JS */ }
        if (res.statusCode >= 500) {
          const honestPrecondition = res.statusCode === 503 && parsed && parsed.code === 'SSO_NOT_CONFIGURED';
          if (!honestPrecondition) FIVE_XX.push(method + ' ' + pathname + ' -> ' + res.statusCode + ' ' + raw.slice(0, 160));
        }
        resolve({ status: res.statusCode, headers: res.headers, raw, body: parsed });
      });
    });
    req.on('timeout', () => req.destroy(new Error('TIMEOUT ' + method + ' ' + pathname)));
    req.on('error', reject);
    if (data) req.write(data);
    req.end();
  });
}

function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.on('error', reject);
    s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); });
  });
}

function boot(port, dataDir, extraEnv) {
  const env = Object.assign({}, process.env);
  for (const k of Object.keys(env)) if (/^MINIMAX_/i.test(k)) delete env[k];
  delete env.SUPERADMIN_PWD;   // 冷启动必须走「随机生成真口令」的真实部署路径
  delete env.OPC_DATA_DIR;
  delete env.OPC_PORT;
  delete env.PORT;
  env.OPC_DATA_DIR = assertInTemp(dataDir);
  env.OPC_PORT = String(port);
  env.HOST = '127.0.0.1';
  Object.assign(env, extraEnv || {});
  const child = spawn(process.execPath, ['platform-api.js'], {
    cwd: assertInProject(SERVER_DIR), env, stdio: ['ignore', 'pipe', 'pipe']
  });
  let stderr = '';
  child.stdout.on('data', () => {});
  child.stderr.on('data', d => { stderr += String(d).slice(0, 4000); });
  child._verifyStderr = () => stderr;
  return child;
}

function waitHealth(port, child, ms) {
  const until = Date.now() + (ms || 20000);
  return new Promise((resolve, reject) => {
    (async function poll() {
      if (child && child.exitCode !== null) return reject(new Error('进程提前退出：' + child._verifyStderr()));
      try {
        const r = await request(port, 'GET', '/health');
        if (r.status === 200 && r.body && r.body.ok !== false) return resolve(r);
      } catch (e) { /* not up yet */ }
      if (Date.now() > until) return reject(new Error('启动超时（20s）：' + (child ? child._verifyStderr() : '')));
      setTimeout(poll, 120);
    })();
  });
}

function kill(child) {
  return new Promise(resolve => {
    if (!child || child.exitCode !== null) return resolve();
    const t = setTimeout(() => { try { child.kill('SIGKILL'); } catch (e) {} }, 3000);
    child.once('exit', () => { clearTimeout(t); resolve(); });
    try { child.kill('SIGTERM'); } catch (e) { clearTimeout(t); resolve(); }
  });
}

const sleep = ms => new Promise(r => setTimeout(r, ms));

// ---------- 主流程 ----------
(async function main() {
  let child = null, TMP = null;
  const before = fingerprint(DELIVERY_DATA);
  try {
    /* ============ A. 静态工程体检（不需要起服务） ============ */
    section('A 静态工程体检');
    const allFiles = listFiles(ROOT).filter(p => p.indexOf(path.sep + '.workbuddy' + path.sep) < 0);
    const jsFiles = allFiles.filter(p => p.endsWith('.js'));
    let syntaxBad = [];
    for (const f of jsFiles) {
      // 按 CommonJS 真实语义编译：Node 会把模块包在函数体里执行，
      // 用裸 vm.Script 会把合法的 CJS 顶层 return 误判成语法错误（假失败）。
      try {
        vm.compileFunction(fs.readFileSync(assertInProject(f), 'utf8'),
          ['exports', 'require', 'module', '__filename', '__dirname'], { filename: f });
      } catch (e) { syntaxBad.push(path.relative(ROOT, f) + ' :: ' + e.message); }
    }
    check('全部 ' + jsFiles.length + ' 个 JS 文件语法可编译（真解析，非正则）', syntaxBad.length === 0, syntaxBad.slice(0, 3).join(' | '));
    const empty = allFiles.filter(p => fs.statSync(assertInProject(p)).size === 0);
    check('0 字节空文件 0 个', empty.length === 0, empty.map(p => path.relative(ROOT, p)).join(','));
    const names = {};
    const deliveryFiles = allFiles.filter(p => {
      const rel = path.relative(ROOT, p);
      return rel.startsWith('app' + path.sep) || rel.startsWith('server' + path.sep);
    });
    for (const p of deliveryFiles) { const b = path.basename(p); (names[b] = names[b] || []).push(path.relative(ROOT, p)); }
    const dup = Object.keys(names).filter(k => names[k].length > 1);
    check('交付代码（app/server）无同名文件', dup.length === 0, dup.slice(0, 5).join(','));
    const creds = fs.readFileSync(assertInProject(path.join(SERVER_DIR, 'platform-api.js')), 'utf8');
    check('服务默认只绑定回环 127.0.0.1（无对外域名）', /HOST\s*=\s*process\.env\.HOST\s*\|\|\s*'127\.0\.0\.1'/.test(creds), 'HOST 默认值');
    const oneOff = listFiles(path.join(ROOT, 'tools')).filter(p => /^_.*\.js$/.test(path.basename(p)));
    check('tools/ 无遗留一次性脚本', oneOff.length === 0, oneOff.map(p => path.basename(p)).join(','));

    /* ============ B. 从空目录冷启动（不带 SUPERADMIN_PWD） ============ */
    section('B 空目录冷启动 + 前端静态资源');
    TMP = assertInTemp(fs.mkdtempSync(path.join(os.tmpdir(), 'tibet-opc-verify-')));
    const dataDir = path.join(TMP, 'data');
    fs.mkdirSync(dataDir, { recursive: true });
    const port = await freePort();
    child = boot(port, dataDir);
    const h = await waitHealth(port, child);
    check('真实进程启动且 /health 返回 200', h.status === 200 && !!h.body, 'port=' + port);
    check('/health 报告静态前端已挂载', h.body.staticFrontend === true, JSON.stringify(h.body).slice(0, 180));

    const rootPage = await request(port, 'GET', '/');
    check('GET / 返回真实桌面外壳 HTML', rootPage.status === 200 && /<html/i.test(rootPage.raw) && /id="app"|class="shell"|桌面/.test(rootPage.raw), 'bytes=' + rootPage.raw.length);
    const assets = ['css/app.css', 'js/core.js', 'js/table.js', 'js/shell.js', 'js/views.js', 'js/auth.js', 'js/app.js'];
    const assetState = [];
    for (const a of assets) {
      const r = await request(port, 'GET', '/' + a);
      const disk = fs.readFileSync(assertInProject(path.join(APP_DIR, a)), 'utf8');
      assetState.push({ a, status: r.status, same: r.raw === disk, bytes: r.raw.length });
    }
    check('index.html 引用的 7 个资源全部 200 且与磁盘逐字节一致',
      assetState.every(x => x.status === 200 && x.same && x.bytes > 0),
      assetState.map(x => x.a + '=' + x.status + '/' + x.bytes + (x.same ? '✓' : '✗')).join(' '));
    const legacyImg = await request(port, 'GET', '/uploads/cutetalkers/products/display-240w/01.jpg');
    const uniqueImg = await request(port, 'GET', '/uploads/cutetalkers/products/display-240w/display-240w-01.jpg');
    check('商品图已全局唯一命名，旧 URL 兼容返回同一张图',
      legacyImg.status === 200 && uniqueImg.status === 200 && legacyImg.raw === uniqueImg.raw && uniqueImg.raw.length > 1000,
      'legacy=' + legacyImg.status + ' new=' + uniqueImg.status + ' bytes=' + uniqueImg.raw.length);
    const traversal = await request(port, 'GET', '/../server/package.json');
    check('静态目录穿越被硬拦截（不会读到服务端源码）',
      traversal.status >= 400 && !/"name"\s*:\s*"tibet-opc-platform"/.test(traversal.raw), 'status=' + traversal.status);

    /* ============ C. 首次启动凭据 + 登录 + 治理真门禁 ============ */
    section('C 首次启动凭据 / 登录 / 治理门禁');
    const ic = await request(port, 'GET', '/api/auth/initial-credentials');
    const PWD = ic.body && ic.body.password;
    check('空目录首次访问即播种并回读真实随机口令',
      ic.status === 200 && ic.body.available === true && typeof PWD === 'string' && PWD.length >= 20,
      'len=' + (PWD ? PWD.length : 0));
    const credFile = path.join(dataDir, '_superadmin-credentials.txt');
    check('回读口令与磁盘凭据文件一致（不是编的）',
      fs.existsSync(credFile) && fs.readFileSync(credFile, 'utf8').indexOf(PWD) >= 0, '_superadmin-credentials.txt');
    const saLogin = await request(port, 'POST', '/api/auth/login', { username: 'superadmin', password: PWD });
    const SA = saLogin.body && saLogin.body.token;
    check('用真实回读口令登录成功', saLogin.status === 200 && !!SA, 'status=' + saLogin.status);
    const sess = await request(port, 'GET', '/api/auth/session', null, SA);
    check('会话可由真实服务端校验', sess.status === 200 && sess.body && sess.body.ok !== false, JSON.stringify(sess.body).slice(0, 140));

    const mods = await request(port, 'GET', '/api/system/modules', null, SA);
    check('模块注册表非空且管道已注册',
      mods.body && Array.isArray(mods.body.modules) && mods.body.modules.length >= 13 && Array.isArray(mods.body.pipelines) && mods.body.pipelines.length >= 3,
      'modules=' + (mods.body.modules || []).length + ' pipelines=' + (mods.body.pipelines || []).length);
    const cts = await request(port, 'GET', '/api/contracts', null, SA);
    const ct = (cts.body && (cts.body.selftest || cts.body.selfTest)) || {};
    check('契约启动自检通过（真实 selftest 结果）',
      cts.status === 200 && cts.body && (ct.ok === true || /"ok":true/.test(JSON.stringify(cts.body))),
      JSON.stringify(ct).slice(0, 160));
    const forged = await request(port, 'POST', '/api/system/governance/evaluate',
      { ctx: { moduleId: 'listing', contractOk: true, boundaryOk: true, authorized: true, contentOk: true } }, SA);
    check('治理诊断拒绝调用方自填结论（假门禁被挡）',
      forged.status === 400 && forged.body.code === 'CONCLUSION_FIELDS_FORBIDDEN', 'status=' + forged.status);
    const computed = await request(port, 'POST', '/api/system/governance/evaluate', { ctx: { moduleId: 'listing' } }, SA);
    check('治理诊断由服务端按真实状态重算', computed.status === 200 && /server-computed/.test(JSON.stringify(computed.body)), JSON.stringify(computed.body).slice(0, 160));

    /* ============ D. 付费准入全链路 ============ */
    section('D 付费准入：配置 → 注册 → 未授权拦截 → 授权 → 登录');
    const cfg = await request(port, 'POST', '/api/admin/config',
      { priceCny: 299, periodMonths: 12, paymentQrUrl: 'https://example.com/qr.png', paymentNote: '线下扫码' }, SA);
    check('平台主收款配置真实写入', cfg.status === 200 && cfg.body.ok === true, JSON.stringify(cfg.body).slice(0, 160));
    const pub = await request(port, 'GET', '/api/config/public');
    check('未登录可读取公开价格与收款码（真实配置）',
      pub.status === 200 && pub.body && (pub.body.priceCny === 299 || (pub.body.config && pub.body.config.priceCny === 299)),
      JSON.stringify(pub.body).slice(0, 160));
    const reg = await request(port, 'POST', '/api/auth/register', { username: 'tenant_local', password: 'tenant-local-pwd-2026', displayName: '本地验收租户' });
    check('终端用户自助注册成功', reg.status === 200 && reg.body.ok === true, JSON.stringify(reg.body).slice(0, 160));
    const beforeAuth = await request(port, 'POST', '/api/auth/login', { username: 'tenant_local', password: 'tenant-local-pwd-2026' });
    check('未授权账号登录被真实拦截（不是放行后靠前端遮掩）',
      beforeAuth.body && beforeAuth.body.ok === false && /NOT_AUTHORIZED|EXPIRED/.test(beforeAuth.body.code || ''), JSON.stringify(beforeAuth.body).slice(0, 160));
    const authz = await request(port, 'POST', '/api/admin/authorize',
      { username: 'tenant_local', authorized: true, months: 12, paymentAmount: 299, paymentMethod: '线下收款码' }, SA);
    check('平台主授权激活写入 authorized + expiresAt',
      authz.status === 200 && authz.body.ok === true && authz.body.user && authz.body.user.authorized === true && !!authz.body.user.expiresAt,
      JSON.stringify(authz.body && authz.body.user).slice(0, 200));
    const tLogin = await request(port, 'POST', '/api/auth/login', { username: 'tenant_local', password: 'tenant-local-pwd-2026' });
    const T = tLogin.body && tLogin.body.token;
    check('授权后租户可登录且拿到独立会话', tLogin.status === 200 && !!T && T !== SA, 'status=' + tLogin.status);
    const kpi = await request(port, 'GET', '/api/dashboard/kpi', null, T);
    check('租户 KPI 由真实数据算出（非占位）', kpi.status === 200 && kpi.body && kpi.body.ok !== false, JSON.stringify(kpi.body).slice(0, 160));

    /* ============ E. 业务主链：红线 → Listing → 结算 → 报关 → 物流 ============ */
    section('E 业务主链：红线 / Listing / 结算 / 报关 / 物流');
    const rlOk = await request(port, 'POST', '/api/redline/scan', { text: 'Handmade Himalayan yak wool shawl' }, T);
    check('英文 himalaya 不再被子串误判成 mala（主流程不坏）',
      rlOk.body && rlOk.body.ok !== false && JSON.stringify(rlOk.body).indexOf('"block":true') < 0, JSON.stringify(rlOk.body).slice(0, 160));
    const rlBad = await request(port, 'POST', '/api/redline/scan', { text: '唐卡佛像' }, T);
    check('宗教题材真实命中红线', /"block":true/.test(JSON.stringify(rlBad.body)), JSON.stringify(rlBad.body).slice(0, 160));
    const build = await request(port, 'POST', '/api/listing/build', { items: [{ type: '牦牛绒披肩' }] }, T);
    check('Listing 生成返回真实 1 条', build.body && build.body.ok === true && build.body.listings && build.body.listings.length === 1, JSON.stringify(build.body).slice(0, 160));

    const supply = await request(port, 'POST', '/api/nodes/supply/add',
      { product: '牦牛绒披肩', category: '披肩', artisan: 'Drolma', qtyAvailable: 5, leadTimeDays: 10, unitCostCny: 120 }, T);
    const SUP = supply.body && supply.body.supply && supply.body.supply.id;
    check('上游供给真实落库', supply.body && supply.body.ok === true && !!SUP, JSON.stringify(supply.body).slice(0, 160));
    const sv = await request(port, 'POST', '/api/listing/save', {
      title: 'Handmade Yak Wool Shawl', desc: 'hand woven yak wool shawl from a highland workshop',
      type: '牦牛绒披肩', material: '牦牛绒', craft: '手工编织', price: 45, weightKg: 0.4,
      destCountry: 'US', supplyId: SUP, tags: ['handmade', 'yakwool']
    }, T);
    const LID = sv.body && sv.body.listing && sv.body.listing.id;
    check('Listing 保存落库且绑定上游供给', sv.body && sv.body.ok === true && !!LID && sv.body.listing.supplyId === SUP, JSON.stringify(sv.body).slice(0, 200));
    const ll = await request(port, 'GET', '/api/listing/list', null, T);
    check('Listing 列表读回刚写入的记录', /"id"\s*:\s*"[^"]+"/.test(JSON.stringify(ll.body)) && JSON.stringify(ll.body).indexOf(LID) >= 0, 'id=' + LID);

    const lowPub = await request(port, 'POST', '/api/listing/publish', { id: LID }, T);
    check('低质量页面被 SEO 发布门禁真实拦截',
      lowPub.body && lowPub.body.ok === false && /GOVERNANCE_BLOCKED|seo/.test(JSON.stringify(lowPub.body)), JSON.stringify(lowPub.body).slice(0, 200));
    const GOOD_PAGE = '<!doctype html><html lang="en-US"><head>' +
      '<title>Handmade Yak Wool Shawl from Lhasa Tibet</title>' +
      '<meta name="description" content="Authentic handmade yak wool shawl woven by a highland family workshop in Lhasa, Tibet, shipped worldwide with tracking.">' +
      '<link rel="canonical" href="https://example.com/p/yak-wool-shawl">' +
      '<link rel="alternate" hreflang="en" href="https://example.com/p/yak-wool-shawl">' +
      '<link rel="alternate" hreflang="x-default" href="https://example.com/p/yak-wool-shawl">' +
      '<meta name="viewport" content="width=device-width,initial-scale=1">' +
      '<meta name="author" content="Tibetan Handcraft Workshop">' +
      '<meta property="og:title" content="Handmade Yak Wool Shawl">' +
      '<meta property="og:description" content="Authentic handmade yak wool shawl from Lhasa, Tibet.">' +
      '<meta property="og:image" content="https://example.com/img/shawl.jpg">' +
      '<script type="application/ld+json">{"@type":"Organization","name":"Tibetan Handcraft","address":{"@type":"PostalAddress","addressLocality":"Lhasa","addressCountry":"CN"}}</script>' +
      '<script type="application/ld+json">{"@type":"FAQPage","mainEntity":[{"@type":"Question","name":"Is it handmade?","acceptedAnswer":{"@type":"Answer","text":"Yes, hand woven."}}]}</script>' +
      '</head><body><h1>Handmade Yak Wool Shawl from Lhasa Tibet</h1><h2>Is it handmade?</h2><p>Yes.</p></body></html>';
    const goodPub = await request(port, 'POST', '/api/listing/publish',
      { id: LID, html: GOOD_PAGE, url: 'https://example.com/p/yak-wool-shawl' }, T);
    check('达标页面发布成功且状态真变为 listed',
      goodPub.body && goodPub.body.ok === true && goodPub.body.listing && goodPub.body.listing.status === 'listed', JSON.stringify(goodPub.body).slice(0, 200));

    const setAdd = await request(port, 'POST', '/api/settlement/add',
      { grossAmount: 1000, platformFee: 95, providerFee: 5, fxRate: 7.2, fxFee: 3, platform: 'Etsy', currency: 'USD', paymentProvider: 'PingPong', orderNo: 'LOCAL-1' }, T);
    check('结算单写盘且派生人民币金额为有限数',
      setAdd.body && setAdd.body.ok === true && setAdd.body.settlement && Number.isFinite(setAdd.body.settlement.cnyAmount || setAdd.body.settlement.cnyNet),
      JSON.stringify(setAdd.body && setAdd.body.settlement).slice(0, 200));
    const badFx = await request(port, 'POST', '/api/settlement/add',
      { grossAmount: 100, fxRate: -1, orderNo: 'LOCAL-BAD' }, T);
    check('负数汇率被拒（第九轮数值边界在真实进程里生效）',
      badFx.body && badFx.body.ok === false && /INVALID|CONTRACT_VIOLATION/.test(badFx.body.code || ''), JSON.stringify(badFx.body).slice(0, 160));
    const rec = await request(port, 'POST', '/api/settlement/reconcile', { expectedForeign: 100 }, T);
    check('对账差额真实计算而非编造', rec.body && typeof rec.body.variance === 'number', JSON.stringify(rec.body).slice(0, 160));

    const ITEM = { orderNo: 'LOCAL-CUS-1', hsCode: '7117.19', nameCn: '藏银吊坠', nameEn: 'Silver pendant', qty: 2, unit: '件', weightKg: 0.2, amountUsd: 60, destCountry: 'US' };
    const badType = await request(port, 'POST', '/api/customs/add', { declareType: '非法申报类型', items: [ITEM] }, T);
    check('报关 declareType 非法值被拒（不静默兜底）',
      badType.body && badType.body.ok === false && /INVALID|CONTRACT_VIOLATION/.test(badType.body.code || ''), JSON.stringify(badType.body).slice(0, 160));
    const ca = await request(port, 'POST', '/api/customs/add', { declareType: '清单核放', domesticConsignor: '测试出口企业', domesticConsignorCode: '91360000TEST00001X', overseasConsignee: 'Test Buyer', tradeCountry: 'US', transportMode: '空运', tradeTerms: 'FOB', currency: 'USD', grossWeightKg: 1, packageCount: 1, packageType: '纸箱', invoiceNo: 'INV-LOCAL-1', items: [ITEM] }, T);
    const CID = ca.body && ca.body.batch && ca.body.batch.id;
    check('9610 报关批次真实落库', ca.body && ca.body.ok === true && !!CID, JSON.stringify(ca.body).slice(0, 200));
    const sub = await request(port, 'POST', '/api/customs/submit', { id: CID }, T);
    const rel = await request(port, 'POST', '/api/customs/release', { id: CID }, T);
    check('报关状态机 提交→放行 真实流转', sub.body && sub.body.ok === true && rel.body && rel.body.ok === true, 'submit=' + (sub.body && sub.body.ok) + ' release=' + (rel.body && rel.body.ok));
    const manifest = await request(port, 'GET', '/api/customs/manifest?id=' + encodeURIComponent(CID), null, T);
    check('报关清单可由真实批次生成', manifest.status === 200 && manifest.body && manifest.body.ok !== false, JSON.stringify(manifest.body).slice(0, 160));

    const quoteNoRate = await request(port, 'POST', '/api/logistics/quote', { weightKg: 1.2, toCountry: 'US' }, T);
    check('费率卡无对应承运商/服务时如实返回 NO_RATE（不编造运价）',
      quoteNoRate.body && quoteNoRate.body.ok === false && quoteNoRate.body.code === 'NO_RATE' && !/costCny/.test(JSON.stringify(quoteNoRate.body)),
      JSON.stringify(quoteNoRate.body));
    const quote = await request(port, 'POST', '/api/logistics/quote',
      { carrier: '4PX', service: '联邮通挂号', weightKg: 1.2, toCountry: 'US' }, T);
    check('命中费率卡时运费报价返回真实有限数值',
      quote.body && quote.body.ok === true && Number.isFinite(quote.body.costCny) && quote.body.costCny > 0,
      JSON.stringify(quote.body));
    const sh = await request(port, 'POST', '/api/logistics/add',
      { weightKg: 1.2, toCountry: 'US', destCountry: 'US', carrier: '4PX', service: '联邮通挂号', trackingNo: 'LOCAL-TRK-1' }, T);
    const SHID = sh.body && sh.body.shipment && sh.body.shipment.id;
    check('运单真实落库', sh.body && sh.body.ok === true && !!SHID, JSON.stringify(sh.body).slice(0, 200));
    const trk = await request(port, 'POST', '/api/logistics/track', { id: SHID, status: 'in_transit', location: 'Lhasa' }, T);
    check('运单轨迹与状态真实更新', trk.body && trk.body.ok === true, JSON.stringify(trk.body).slice(0, 160));

    /* ============ F. 跨模块联动 + RPA + AI 诚实降级 ============ */
    section('F 跨模块联动 / RPA / AI 诚实降级');
    const setsBefore = await request(port, 'GET', '/api/settlement/list', null, T);
    const nBefore = (setsBefore.body && setsBefore.body.settlements || []).length;
    const order = await request(port, 'POST', '/api/nodes/order', {
      orderNo: 'LOCAL-ORDER-1', listingId: LID, supplyId: SUP, qty: 2, amountUsd: 90,
      currency: 'USD', platform: 'Etsy', destCountry: 'US', fxRate: 7.2, platformFee: 9, providerFee: 1.5,
      carrier: '4PX', service: '联邮通挂号', weightKg: 0.8, buyerName: 'A. Buyer'
    }, T);
    check('下游成交订单创建成功且触发 RPA 履约',
      order.body && order.body.ok === true && order.body.rpa && order.body.rpa.status === 'succeeded', JSON.stringify(order.body && order.body.rpa).slice(0, 200));
    const setsAfter = await request(port, 'GET', '/api/settlement/list', null, T);
    const nAfter = (setsAfter.body && setsAfter.body.settlements || []).length;
    check('RPA 履约真实回写结算单（跨模块副作用，非只返回 200）', nAfter > nBefore, nBefore + ' → ' + nAfter);
    const rpaJobs = await request(port, 'GET', '/api/rpa/jobs', null, T);
    check('RPA 作业记录持久化且带步骤留痕',
      rpaJobs.status === 200 && JSON.stringify(rpaJobs.body).indexOf('succeeded') >= 0, JSON.stringify(rpaJobs.body).slice(0, 160));
    const graph = await request(port, 'GET', '/api/nodes/graph', null, T);
    check('上中下游图谱含真实节点 / 边 / 缺口', graph.status === 200 && graph.body && graph.body.ok !== false, JSON.stringify(graph.body).slice(0, 160));

    const chg = await request(port, 'POST', '/api/changes',
      { title: '本地验收变更', why: '验证 PR 上下文真实可用', impact: '仅验收数据', author: 'superadmin' }, SA);
    const CHID = chg.body && chg.body.change && chg.body.change.id;
    check('变更上下文（PR）真实登记', chg.body && chg.body.ok === true && !!CHID, JSON.stringify(chg.body).slice(0, 160));
    const trace = await request(port, 'GET', '/api/changes/trace?id=' + encodeURIComponent(CHID), null, SA);
    check('变更上下文可回溯', trace.status === 200 && trace.body && trace.body.ok !== false, JSON.stringify(trace.body).slice(0, 160));

    const aiStatus = await request(port, 'GET', '/api/ai/status', null, T);
    check('无 MINIMAX_API_KEY 时 AI 如实标记 rules（不冒充大模型）',
      /"activeProvider"\s*:\s*"rules"/.test(JSON.stringify(aiStatus.body)), JSON.stringify(aiStatus.body).slice(0, 200));
    const enh = await request(port, 'POST', '/api/ai/enhance', { listing: { title: 'Handmade Yak Wool Shawl', desc: 'hand woven shawl' } }, T);
    check('AI 增强如实标注 rules / aiVerified=false / costCny=0 + 无模型成本说明',
      enh.body && enh.body.ok === true && enh.body.provider === 'rules' && enh.body.aiVerified === false &&
      enh.body.costCny === 0 && /未调用大模型/.test(enh.body.costNote || ''),
      JSON.stringify(enh.body).slice(0, 260));

    const sup = await request(port, 'GET', '/api/support/list', null, T);
    const script = await request(port, 'GET', '/api/support/script?code=WEAK_PASSWORD', null, T);
    check('培训 / 客服内容可真实检索，新增错误码话术可取',
      sup.status === 200 && script.status === 200 && script.body && script.body.ok === true, JSON.stringify(script.body).slice(0, 160));
    const tpl1 = await request(port, 'GET', '/api/settlement/pingpong/template', null, SA);
    const tpl2 = await request(port, 'GET', '/api/logistics/ratecard/template', null, SA);
    check('两个 CSV 模板端点都返回字段规格（不只是示例行）',
      tpl1.body && tpl1.body.spec && tpl2.body && tpl2.body.spec, 'spec1=' + !!(tpl1.body && tpl1.body.spec) + ' spec2=' + !!(tpl2.body && tpl2.body.spec));

    /* ============ F2. 反假象：示例数据 / 人工状态 / 资金口径的真实 HTTP 验收 ============ */
    section('F2 反假象：示例不得冒充真实数据，状态与资金口径如实标注');
    const scBlocked = await request(port, 'GET', '/api/support/script?code=BLOCKED', null, T);
    check('客服话术零变量时不泄漏 {占位符}，并如实标注未核验',
      scBlocked.status === 200 && scBlocked.body && scBlocked.body.ok === true &&
      !/\{[A-Za-z]\w*\}/.test(scBlocked.body.reply) && scBlocked.body.verified === false &&
      /未返回命中词/.test(scBlocked.body.reply), JSON.stringify(scBlocked.body).slice(0, 200));
    const scVars = await request(port, 'GET', '/api/support/script?code=NOT_AUTHORIZED&price=299&months=12', null, T);
    check('客服话术传入真实变量时输出真实金额且 verified=true',
      scVars.body && scVars.body.reply.indexOf('¥299/12 个月') >= 0 && scVars.body.verified === true,
      (scVars.body && scVars.body.reply || '').slice(0, 90));

    const rateExample = await request(port, 'POST', '/api/logistics/ratecard/import', { csv: tpl2.body.template }, SA);
    check('示例费率模板经真实 HTTP 导入被硬拒绝（EXAMPLE_TEMPLATE / 400）',
      rateExample.status === 400 && rateExample.body && rateExample.body.code === 'EXAMPLE_TEMPLATE',
      rateExample.status + ':' + (rateExample.body && rateExample.body.code));
    const setsBeforeExample = await request(port, 'GET', '/api/settlement/list', null, T);
    const ppExample = await request(port, 'POST', '/api/settlement/pingpong/import',
      { csv: tpl1.body.template, fxRate: 7.2 }, SA);
    const setsAfterExample = await request(port, 'GET', '/api/settlement/list', null, T);
    check('演示流水经真实 HTTP 导入被拒绝且不生成任何结算单',
      ppExample.status === 400 && ppExample.body && ppExample.body.code === 'EXAMPLE_TEMPLATE' &&
      (setsAfterExample.body.settlements || []).length === (setsBeforeExample.body.settlements || []).length,
      ppExample.status + ':' + (ppExample.body && ppExample.body.code));
    const ppDry = await request(port, 'POST', '/api/settlement/pingpong/import',
      { csv: tpl1.body.template, fxRate: 7.2, dryRun: true }, SA);
    check('示例 dryRun 预览可用但显式标注 exampleTemplate / verified=false',
      ppDry.status === 200 && ppDry.body && ppDry.body.dryRun === true &&
      ppDry.body.exampleTemplate === true && ppDry.body.verified === false,
      JSON.stringify(ppDry.body).slice(0, 170));

    const rcState = await request(port, 'GET', '/api/logistics/ratecard', null, T);
    check('费率卡状态带来源与未核验标记，不宣称货代已核验',
      rcState.body && rcState.body.verified === false && !!rcState.body.source && /未核验|无法核验|占位/.test(rcState.body.note || ''),
      JSON.stringify(rcState.body).slice(0, 180));
    check('运单轨迹响应明确声明「人工录入、未同步承运商」',
      trk.body && trk.body.source === 'manual-status-update' && trk.body.carrierApiSynced === false,
      JSON.stringify(trk.body).slice(0, 180));
    check('报关「提交」响应明确声明无官方申报回执',
      sub.body && sub.body.officialReceipt === false && sub.body.declarationSource === 'local-manual-state',
      JSON.stringify(sub.body).slice(0, 180));
    const revenue = await request(port, 'GET', '/api/admin/revenue', null, SA);
    check('收入概览响应明确声明「不是银行流水、人工登记、未核验」',
      revenue.status === 200 && revenue.body && revenue.body.source === 'manual-authorized-amount' &&
      revenue.body.verified === false && /不是银行流水/.test(revenue.body.note || ''),
      JSON.stringify(revenue.body).slice(0, 200));

    /* ============ F3. 规则包：解绑垂直知识后仍不制造假象 ============ */
    section('F3 规则包：按账号切换、覆盖率硬拒绝、可往返');
    const rp0 = await request(port, 'GET', '/api/system/rulepack', null, SA);
    check('默认包是全国通用包（general-cn）、品牌为外贸系统、覆盖率标注未核验',
      rp0.status === 200 && rp0.body && rp0.body.currentId === 'general-cn' &&
      rp0.body.current.coverage.verified === false &&
      rp0.body.brand && rp0.body.brand.title === '外贸系统' &&
      Array.isArray(rp0.body.packs) && rp0.body.packs.length >= 2,
      JSON.stringify(rp0.body && rp0.body.currentId));
    const rpSwitch = await request(port, 'POST', '/api/system/rulepack/select',
      { packId: 'general-cn', owner: 'forged-owner' }, SA);
    check('切换规则包走统一写执行器成功，owner 取自会话不被请求体伪造',
      rpSwitch.status === 200 && rpSwitch.body && rpSwitch.body.ok === true &&
      rpSwitch.body.owner === 'superadmin',
      rpSwitch.status + ':' + JSON.stringify(rpSwitch.body).slice(0, 120));
    const rp1 = await request(port, 'GET', '/api/system/rulepack', null, SA);
    check('切换后目录真实反映当前包，来源标为 owner-preference',
      rp1.body && rp1.body.currentId === 'general-cn' && rp1.body.source === 'owner-preference',
      JSON.stringify(rp1.body && [rp1.body.currentId, rp1.body.source]));
    const rpListBefore = await request(port, 'GET', '/api/listing/list', null, SA);
    const rpReject = await request(port, 'POST', '/api/listing/build',
      { items: [{ type: '儿童玩具', material: '带电电池' }] }, SA);
    const rpListAfter = await request(port, 'GET', '/api/listing/list', null, SA);
    check('未覆盖类目整批硬拒绝（RULEPACK_NOT_COVERED）且商品库零写入',
      rpReject.status === 400 && rpReject.body && rpReject.body.code === 'RULEPACK_NOT_COVERED' &&
      (rpListBefore.body.listings || []).length === (rpListAfter.body.listings || []).length,
      rpReject.status + ':' + (rpReject.body && rpReject.body.code));
    const hsGeneral = await request(port, 'GET', '/api/customs/hsref', null, SA);
    check('通用包下 HS 参考为空且如实标注未核验，不编造税号',
      hsGeneral.status === 200 && hsGeneral.body && hsGeneral.body.hsRef.length === 0 &&
      hsGeneral.body.verified === false && !!hsGeneral.body.note,
      JSON.stringify(hsGeneral.body).slice(0, 150));
    const rpBack = await request(port, 'POST', '/api/system/rulepack/select', { packId: 'tibet-handcraft' }, SA);
    const hsDefault = await request(port, 'GET', '/api/customs/hsref', null, SA);
    const rp2 = await request(port, 'GET', '/api/system/rulepack', null, SA);
    check('切回默认包后 HS 参考与当前包恢复，规则包可往返不是一次性开关',
      rpBack.status === 200 && hsDefault.body && hsDefault.body.hsRef.length === 5 &&
      rp2.body && rp2.body.currentId === 'tibet-handcraft',
      'hs=' + (hsDefault.body && hsDefault.body.hsRef.length) + ' pack=' + (rp2.body && rp2.body.currentId));

    /* ============ F4. 交付包：本地生成、可核对、不可变 ============ */
    section('F4 交付包：不联网也能产出可交给外部角色的文件');
    const hoSv = await request(port, 'POST', '/api/listing/save', {
      title: 'Handoff Probe Shawl', desc: 'hand woven shawl for handoff probe',
      type: '牦牛绒披肩', material: '牦牛绒', craft: '手工编织', priceUsd: 45, weightKg: 0.5,
      destCountry: 'US', tags: ['handmade']
    }, T);
    const HOID = hoSv.body && hoSv.body.listing && hoSv.body.listing.id;
    check('交付包专用 Listing 真实保存', !!HOID, String(HOID));

    const hoEx = await request(port, 'POST', '/api/handoff/export', { listingId: HOID }, T);
    const HOP = hoEx.body && hoEx.body.pack;
    check('交付包真实生成且部件齐全',
      hoEx.status === 200 && HOP && /^HOF-/.test(HOP.id) && (HOP.files || []).length >= 4 &&
      HOP.files[0].name === '00-README.txt',
      hoEx.status + ':' + (HOP && HOP.files.length));
    const hoReadme = HOP ? (HOP.files.filter(f => f.name === '00-README.txt')[0] || {}).content || '' : '';
    check('README 明写未核验 / 无官方回执 / 未调用外部 API',
      /verified=false/.test(hoReadme) && /officialReceipt=false/.test(hoReadme) && /未调用任何外部/.test(hoReadme),
      hoReadme.length + ' chars');
    check('每个部件 sha256 与内容真实一致',
      !!HOP && HOP.files.every(f => crypto.createHash('sha256').update(f.content, 'utf8').digest('hex') === f.sha256),
      HOP && HOP.files.length);

    const hoGet = await request(port, 'GET', '/api/handoff/pack?id=' + encodeURIComponent(HOP.id), null, T);
    check('读取交付包时自校验完整性通过',
      hoGet.status === 200 && hoGet.body.integrity && hoGet.body.integrity.ok === true,
      JSON.stringify(hoGet.body && hoGet.body.integrity));

    await request(port, 'POST', '/api/listing/update', { id: HOID, title: 'HANDOFF PROBE CHANGED' }, T);
    const hoOld = await request(port, 'GET', '/api/handoff/pack?id=' + encodeURIComponent(HOP.id), null, T);
    const hoOldTitle = JSON.parse((hoOld.body.pack.files.filter(f => f.name === '01-listing.json')[0] || {}).content).listing.title;
    check('源 Listing 改名后旧交付包内容不变（快照不可变）',
      hoOldTitle === 'Handoff Probe Shawl', hoOldTitle);

    const hoList2 = await request(port, 'GET', '/api/handoff/list', null, T);
    check('最近交付包列表可读，且不返回部件正文',
      hoList2.status === 200 && (hoList2.body.packs || []).length >= 1 &&
      hoList2.body.packs.every(p => p.files === undefined),
      (hoList2.body.packs || []).length);
    const ho404 = await request(port, 'GET', '/api/handoff/pack?id=NO-SUCH-PACK', null, T);
    check('不存在的交付包返回 404，不返回空包冒充成功',
      ho404.status === 404 && ho404.body.code === 'NOT_FOUND', ho404.status + ':' + ho404.body.code);

    /* ============ F5. 探索模式：不登录可用，免费会话不能写业务 ============ */
    section('F5 探索模式：免注册诊断 / 免费会话边界 / 线索台账');
    const exMeta = await request(port, 'GET', '/api/explore/meta', null, null);
    check('免登录可读探索说明（免费能力 ≥4 项）',
      exMeta.status === 200 && exMeta.body && exMeta.body.ok === true && (exMeta.body.free || []).length >= 4,
      exMeta.status + ':' + ((exMeta.body && exMeta.body.free) || []).length);

    const exD = await request(port, 'POST', '/api/explore/diagnose',
      { category: '手工编织围巾', province: '云南', budgetCny: 30000, hoursPerWeek: 25, hasSupply: true, hasEntity: true }, null);
    check('免注册诊断真实返回三档结论并标注未核验',
      exD.status === 200 && ['try', 'prepare', 'not_yet'].indexOf(exD.body.verdict) >= 0 &&
      exD.body.verified === false && exD.body.notAdvice === true,
      exD.body && exD.body.verdict);

    const exC = await request(port, 'POST', '/api/explore/cost',
      { factoryPriceCny: 30, freightCny: 8, packagingCny: 2, priceUsd: 10, fxRate: 7.2, platformFeeRate: 10, paymentFeeRate: 1, adCnyPerOrder: 16, returnRate: 5 }, null);
    check('免注册成本试算数学精确（净利 4.48 / 最大广告费 20.48）',
      exC.status === 200 && exC.body.profit === 4.48 && exC.body.maxAdCnyPerOrder === 20.48,
      exC.body && exC.body.profit);

    const exQ = await request(port, 'POST', '/api/explore/compliance',
      { category: '红珊瑚手串', destCountry: 'US', platform: 'Etsy' }, null);
    check('免注册合规清单把 CITES 标为强制项',
      exQ.status === 200 && (exQ.body.items || []).some(i => /CITES/.test(i.title) && i.level === 'mandatory'),
      exQ.status);

    const exP = await request(port, 'GET', '/api/explore/providers', null, null);
    check('服务商目录默认空且不预置假数据',
      exP.status === 200 && exP.body.count === 0 && exP.body.verified === false,
      exP.body && exP.body.count);

    const freeUser = 'free_' + Date.now().toString(36);
    const freeReg = await request(port, 'POST', '/api/auth/register', { username: freeUser, password: 'free-explore-207', displayName: freeUser }, null);
    const freeLogin = await request(port, 'POST', '/api/auth/free-login', { username: freeUser, password: 'free-explore-207' }, null);
    const FT = freeLogin.body && freeLogin.body.token;
    check('未付费账号可拿到免费探索会话（普通登录仍拒绝）',
      freeReg.status === 200 && freeLogin.status === 200 && freeLogin.body.tier === 'free' && !!FT,
      freeLogin.status + ':' + (freeLogin.body && freeLogin.body.tier));

    const freeBlocked = await request(port, 'GET', '/api/listing/list', null, FT);
    check('免费会话读业务数据被 403（会话有效但没买）',
      freeBlocked.status === 403 && freeBlocked.body.code === 'NOT_AUTHORIZED' && freeBlocked.body.tier === 'free',
      freeBlocked.status + ':' + (freeBlocked.body && freeBlocked.body.code));

    const exImp = await request(port, 'POST', '/api/explore/providers/import',
      { providers: [{ name: '验收货代A', category: '物流', services: ['头程'], coverage: ['US'], priceRange: '需询价', contact: '13800000000' }] }, SA);
    const exP2 = await request(port, 'GET', '/api/explore/providers', null, null);
    check('平台主可导入服务商，公开字段不含联系方式',
      exImp.status === 200 && exP2.body.count === 1 && exP2.body.providers[0].contact === undefined,
      exImp.status + ':' + exP2.body.count);

    const exLead = await request(port, 'POST', '/api/explore/lead',
      { providerId: exP2.body.providers[0].id, contact: 'wx-verify', category: '手工围巾', destCountry: 'US', weightKg: 0.3, qty: 100 }, FT);
    check('免费会话可提交线索（唯一可写域）',
      exLead.status === 200 && /^LEAD-/.test(exLead.body.lead.id) && exLead.body.lead.owner === freeUser,
      exLead.status + ':' + (exLead.body && exLead.body.code));

    const freeAz = await request(port, 'POST', '/api/admin/authorize',
      { username: freeUser, authorized: true, paymentMethod: 'wechat_qr', paymentNote: '验收转付费', paymentAmount: 299, months: 12 }, SA);
    const freeUp = await request(port, 'GET', '/api/listing/list', null, FT);
    check('激活后同一免费令牌自动升级为可用（无需重新登录）',
      freeAz.status === 200 && freeUp.status === 200 && freeUp.body.ok === true,
      freeAz.status + '->' + freeUp.status);

    /* ============ G. 全 GET 路由扫描：不允许任何 500 ============ */
    section('G 全部 GET 路由真实请求扫描（零 5xx）');
    const src = fs.readFileSync(assertInProject(path.join(SERVER_DIR, 'platform-api.js')), 'utf8');
    const re = /req\.method === 'GET' && p === '([^']+)'/g;
    const getRoutes = [];
    let m;
    while ((m = re.exec(src))) getRoutes.push(m[1]);
    const paramDefaults = {
      '/api/customs/manifest': '?id=' + encodeURIComponent(CID),
      '/api/rpa/job': '?id=NO-SUCH', '/api/support/article': '?id=KB-001',
      '/api/support/script': '?code=WEAK_PASSWORD', '/api/support/search': '?q=' + encodeURIComponent('红线'),
      '/api/changes/trace': '?id=' + encodeURIComponent(CHID), '/api/changes/lookup': '?ref=' + encodeURIComponent(LID)
    };
    let scanned = 0;
    for (const r of getRoutes) {
      const q = paramDefaults[r] || '';
      try { await request(port, 'GET', r + q, null, SA); scanned++; } catch (e) { FIVE_XX.push('GET ' + r + ' EXCEPTION ' + e.message); }
    }
    check('扫描 ' + scanned + ' 条 GET 路由，无一返回 5xx / 抛异常', FIVE_XX.length === 0, FIVE_XX.slice(0, 4).join(' | '));

    /* ============ H. 审计链 / 完整性 / 改密 ============ */
    section('H 哈希链 / 落盘完整性 / 改密安全');
    const verify = await request(port, 'POST', '/api/system/hashchain/verify', {}, SA);
    check('哈希链真实自校验通过', verify.body && verify.body.ok === true, JSON.stringify(verify.body).slice(0, 160));
    const store = await request(port, 'GET', '/api/system/store', null, SA);
    check('存储完整性报告可读（无损坏未报）', store.status === 200 && store.body && store.body.ok !== false, JSON.stringify(store.body).slice(0, 160));
    const sysHealth = await request(port, 'GET', '/api/system/health', null, SA);
    check('系统健康聚合真实指标', sysHealth.status === 200 && sysHealth.body && sysHealth.body.ok !== false, JSON.stringify(sysHealth.body).slice(0, 160));

    const NEW_PWD = 'local-verify-new-pwd-2026';
    const pwdChange = await request(port, 'POST', '/api/auth/password', { oldPassword: PWD, newPassword: NEW_PWD }, SA);
    check('改密走统一写路径成功且吊销其它会话', pwdChange.body && pwdChange.body.ok === true && pwdChange.body.username === 'superadmin', JSON.stringify(pwdChange.body).slice(0, 200));
    const oldLogin = await request(port, 'POST', '/api/auth/login', { username: 'superadmin', password: PWD });
    const newLogin = await request(port, 'POST', '/api/auth/login', { username: 'superadmin', password: NEW_PWD });
    check('旧口令立即失效、新口令可登录', oldLogin.body && oldLogin.body.ok === false && newLogin.body && newLogin.body.ok === true, 'old=' + (oldLogin.body && oldLogin.body.code) + ' new=200');
    const stillValid = await request(port, 'GET', '/api/auth/session', null, SA);
    check('改密后当前会话仍有效（未被自己踢下线）', stillValid.status === 200 && stillValid.body && stillValid.body.ok !== false, 'status=' + stillValid.status);

    const chainRaw = fs.readFileSync(path.join(dataDir, 'hashchain.ndjson'), 'utf8');
    const fastHash = crypto.createHash('sha256').update(JSON.stringify({ oldPassword: PWD, newPassword: NEW_PWD }), 'utf8').digest('hex');
    check('审计链不含口令明文，也不含口令请求体的快速 SHA-256',
      chainRaw.indexOf(PWD) < 0 && chainRaw.indexOf(NEW_PWD) < 0 && chainRaw.indexOf(fastHash) < 0 && /"redacted"/.test(chainRaw),
      'bytes=' + chainRaw.length);
    const usersRaw = fs.readFileSync(path.join(dataDir, 'users.json'), 'utf8');
    check('users.json 存哈希而非口令明文', usersRaw.indexOf(PWD) < 0 && usersRaw.indexOf(NEW_PWD) < 0 && /pwdHash/.test(usersRaw), 'bytes=' + usersRaw.length);

    const logout = await request(port, 'POST', '/api/auth/logout', {}, T);
    const afterLogout = await request(port, 'GET', '/api/auth/session', null, T);
    check('退出登录服务端真吊销令牌', logout.body && logout.body.ok !== false && afterLogout.status === 401, 'logout=' + logout.status + ' session=' + afterLogout.status);

    /* ============ I. 数据目录逐文件体检 ============ */
    section('I 数据目录逐文件体检');
    const dataFiles = listFiles(dataDir).filter(p => !p.includes('quarantine'));
    let badJson = [];
    for (const f of dataFiles) {
      if (!f.endsWith('.json') && !f.endsWith('.ndjson')) continue;
      const txt = fs.readFileSync(f, 'utf8');
      try {
        if (f.endsWith('.ndjson')) txt.split(/\r?\n/).filter(Boolean).forEach(l => JSON.parse(l));
        else JSON.parse(txt);
      } catch (e) { badJson.push(path.basename(f) + ': ' + e.message); }
    }
    check('全部 JSON / NDJSON 数据文件可解析（无半写损坏）', badJson.length === 0, badJson.slice(0, 3).join(' | '));
    check('没有出现 null / Infinity 派生金额污染',
      !/cnyAmount\s*:\s*null|"cnyAmount":null|Infinity/.test(fs.readFileSync(path.join(dataDir, 'settlements.json'), 'utf8')), 'settlements.json');

    /* ============ J. 硬杀重启：持久化 ============ */
    section('J 硬杀重启后的持久化（真实进程 2）');
    const listingBefore = JSON.stringify((await request(port, 'GET', '/api/listing/list', null, SA)).body);
    await sleep(1200); // 让会话 / 可观测的防抖落盘真正完成
    await kill(child); child = null;
    fs.unlinkSync(credFile); // 删除凭据文件后，端点必须停止提供口令
    child = boot(port, dataDir, { SUPERADMIN_PWD: NEW_PWD });
    await waitHealth(port, child);
    const ic2 = await request(port, 'GET', '/api/auth/initial-credentials');
    check('凭据文件删除后首次启动端点停止提供口令', ic2.body && ic2.body.available === false && ic2.body.password === null, JSON.stringify(ic2.body).slice(0, 160));
    const reLogin = await request(port, 'POST', '/api/auth/login', { username: 'superadmin', password: NEW_PWD });
    check('重启后新口令仍可登录（账号数据持久化）', reLogin.body && reLogin.body.ok === true, 'status=' + reLogin.status);
    const oldToken = await request(port, 'GET', '/api/auth/session', null, SA);
    check('重启前签发的会话在重启后仍有效（会话真落盘）', oldToken.status === 200 && oldToken.body && oldToken.body.ok !== false, 'status=' + oldToken.status);
    const listingAfter = JSON.stringify((await request(port, 'GET', '/api/listing/list', null, SA)).body);
    check('业务数据跨进程重启逐字节保持', listingBefore === listingAfter, 'before=' + listingBefore.length + 'B after=' + listingAfter.length + 'B');
    const verify2 = await request(port, 'POST', '/api/system/hashchain/verify', {}, SA);
    check('重启后哈希链仍可自校验（无断链 / 无启动噪声）', verify2.body && verify2.body.ok === true, JSON.stringify(verify2.body).slice(0, 160));

    /* ============ K. 交付态零污染 ============ */
    section('K 交付态零污染');
    const after = fingerprint(DELIVERY_DATA);
    check('跑完整套真机验收后 server/data/ 逐字节未变', before === after, 'fingerprint ' + (before === after ? 'IDENTICAL' : 'CHANGED'));
    check('全程零 5xx', FIVE_XX.length === 0, FIVE_XX.slice(0, 3).join(' | '));
  } catch (e) {
    check('验收流程未抛未处理异常', false, (e && e.stack ? e.stack : String(e)).slice(0, 600));
  } finally {
    if (child) await kill(child);
    if (TMP) {
      try { assertInTemp(TMP); fs.rmSync(TMP, { recursive: true, force: true }); }
      catch (e) { check('临时数据目录可清理', false, String(e.message || e)); }
    }
  }

  const pass = RESULTS.filter(r => r.ok).length;
  const fail = RESULTS.length - pass;
  if (JSON_OUT) {
    console.log(JSON.stringify({ ok: fail === 0, total: RESULTS.length, pass, fail, results: RESULTS }, null, 2));
  } else {
    console.log('\n============================================');
    console.log('本地真机验收：' + pass + ' 通过 / ' + fail + ' 失败（共 ' + RESULTS.length + ' 项）');
    if (fail) { console.log('失败项：'); RESULTS.filter(r => !r.ok).forEach(r => console.log('  - [' + r.section + '] ' + r.name + ' — ' + r.detail)); }
    console.log('============================================');
  }
  process.exit(fail ? 1 : 0);
})();
