// ============================================================
// capture-e2e-presentation.js — 真实前端全流程走查 + 截图 + 证据清单
// ------------------------------------------------------------
// · 启动隔离临时数据目录的真实 server/platform-api.js
// · 真实 Chrome (Playwright-core) 完成注册 → 待开通 → 管理员开通 → 商家登录 →
//   建店 → 商品/审稿/结算/物流/报关管理 → 推广与内容 → 管理台 → 公开页
// · 另以路由夹具渲染 Shopify App Home 真实前端，并验证生产注册邀请门禁
// · 每步保存 PNG 到 docs/presentations/screenshots，输出 manifest
// ============================================================
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const net = require('net');
const { spawn, spawnSync } = require('child_process');

const PROJECT_ROOT = path.resolve(__dirname, '..');
const SERVER_DIR = path.join(PROJECT_ROOT, 'server');
const OUT_DIR = path.join(PROJECT_ROOT, 'docs', 'presentations', 'screenshots');
const TMP_ROOT = path.resolve(os.tmpdir());
const TMP_PREFIX = 'guixin-e2e-presentation-';
const SA_PWD = 'tour-demo-pwd-2026';
const MERCHANT = { email: 'demo.merchant@example.test', password: 'DemoPass!2026', name: '星海跨境演示店' };
const REVIEWER = { email: 'demo.reviewer@example.test', password: 'ReviewerPass!2026', name: '演示审稿人' };
const sleep = ms => new Promise(r => setTimeout(r, ms));

function assertInProject(p) {
  const a = path.resolve(p);
  if (a !== PROJECT_ROOT && !a.startsWith(PROJECT_ROOT + path.sep)) throw new Error('WRITE_OUT_OF_SCOPE: ' + a);
  return a;
}
function inOwnTemp(p) {
  const a = path.resolve(p);
  if (!a.startsWith(TMP_ROOT + path.sep)) return false;
  return path.basename(TMP_ROOT && a).startsWith(TMP_PREFIX) ||
    a.slice(TMP_ROOT.length + 1).split(path.sep).some(s => s.startsWith(TMP_PREFIX));
}
function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.on('error', reject);
    s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); });
  });
}
function cleanEnv(dataDir, port) {
  const env = Object.assign({}, process.env, {
    OPC_DATA_DIR: dataDir, OPC_PORT: String(port), PORT: String(port), HOST: '127.0.0.1',
    SUPERADMIN_PWD: SA_PWD, NODE_ENV: 'test', SHOPIFY_API_KEY: 'demo-local-app-key',
    OPC_PUBLIC_MODE: '0', OPC_AUTH_PROVIDER: 'local'
  });
  for (const k of ['OPC_HOST_ALLOWLIST', 'CORS_ORIGINS', 'NODE_V8_COVERAGE', 'NODE_OPTIONS',
    'SUPABASE_URL', 'SUPABASE_ANON_KEY', 'GLOBAL_TEAM_EMAILS', 'OPC_BOOTSTRAP_ADMIN_EMAIL',
    'SSO_SECRET', 'IDENTITY_URL', 'SHOPIFY_PARTNER_ORG_ID', 'SHOPIFY_PARTNER_API_ACCESS_TOKEN',
    'SHOPIFY_APP_GID', 'SHOPIFY_APP_CLIENT_ID', 'SHOPIFY_APP_REDIRECT_URI', 'OPC_CAPTCHA',
    'OPC_REQUIRE_EMAIL_VERIFIED', 'OPC_EMAIL_ENDPOINT', 'OPC_EMAIL_KEY', 'OPC_EMAIL_FROM',
    'OPC_ADMIN_2FA_REQUIRED']) delete env[k];
  env.SHOPIFY_API_KEY = 'demo-local-app-key';
  env.SHOPIFY_APP_CLIENT_ID = 'demo-local-app-key';
  return env;
}

const BROWSERS = [
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe'
];
function findBrowser() { return BROWSERS.find(p => fs.existsSync(p)) || null; }

async function main() {
  const pw = require(path.join(PROJECT_ROOT, 'tools', 'perf', 'node_modules', 'playwright-core'));
  const browserExe = findBrowser();
  if (!browserExe) throw new Error('Chrome/Edge not found');
  fs.mkdirSync(assertInProject(OUT_DIR), { recursive: true });
  for (const f of fs.readdirSync(OUT_DIR)) {
    if (/^\d\d-.*\.png$/.test(f)) fs.unlinkSync(path.join(OUT_DIR, f));
  }
  const tmpDir = fs.mkdtempSync(path.join(TMP_ROOT, TMP_PREFIX));
  if (!inOwnTemp(tmpDir)) throw new Error('TEMP_SCOPE_FAILED');
  const dataDir = path.join(tmpDir, 'data');
  fs.mkdirSync(dataDir, { recursive: true });

  const port = await freePort();
  const BASE = 'http://127.0.0.1:' + port;
  const serverProc = spawn(process.execPath, [path.join(SERVER_DIR, 'platform-api.js')], {
    cwd: SERVER_DIR, env: cleanEnv(dataDir, port), stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true
  });
  let serverLog = '';
  serverProc.stdout.on('data', d => { serverLog = (serverLog + d).slice(-5000); });
  serverProc.stderr.on('data', d => { serverLog = (serverLog + d).slice(-5000); });

  const manifest = {
    generatedAt: new Date().toISOString(), tool: 'tools/capture-e2e-presentation.js',
    note: '真实本机系统 + 临时隔离数据；所有账号、店铺、金额均为演示数据，不连接真实客户或外部平台。',
    node: process.version, browser: browserExe, base: BASE,
    steps: [], diagnostics: { consoleErrors: [], pageErrors: [], httpErrors: [], failedRequests: [] },
    checks: [], production: {}
  };
  let browser = null;
  const diag = manifest.diagnostics;
  function record(step) {
    step.index = manifest.steps.length + 1;
    step.file = step.file || ('step-' + String(step.index).padStart(2, '0') + '.png');
    step.at = new Date().toISOString();
    manifest.steps.push(step);
    return step;
  }
  function check(name, cond, detail) {
    const ok = !!cond;
    manifest.checks.push({ name, ok, detail: detail === undefined ? '' : String(detail) });
    if (!ok) console.log('  FAIL ' + name + (detail ? ' :: ' + detail : ''));
    return ok;
  }
  function attachDiag(page, tag) {
    page.on('pageerror', e => diag.pageErrors.push(tag + ': ' + (e && e.message || e)));
    page.on('console', m => {
      if (m.type() === 'error' && !/status of 403 \(Forbidden\)/.test(m.text())) diag.consoleErrors.push(tag + ': ' + m.text());
    });
    page.on('response', r => {
      const u = r.url();
      const expectedLoginGate = r.status() === 403 && /\/api\/auth\/login$/.test(u);
      if (r.status() >= 400 && !/favicon\.ico/.test(u) && !/\/cdn\.shopify\.com\//.test(u) && !expectedLoginGate) diag.httpErrors.push(tag + ': ' + r.status() + ' ' + u);
    });
    page.on('requestfailed', r => {
      const u = r.url();
      if (!/favicon\.ico/.test(u) && !/\/cdn\.shopify\.com\//.test(u)) diag.failedRequests.push(tag + ': ' + u + ' :: ' + ((r.failure() && r.failure().errorText) || ''));
    });
  }
  let stepNo = 0;
  async function shot(page, slug, meta) {
    stepNo++;
    const file = String(stepNo).padStart(2, '0') + '-' + slug + '.png';
    const abs = assertInProject(path.join(OUT_DIR, file));
    await sleep(280);
    const buf = await page.screenshot({ path: abs, type: 'png' });
    const sig = buf.slice(0, 8).toString('hex');
    if (sig !== '89504e470d0a1a0a') throw new Error('not PNG: ' + file);
    const url = page.url();
    const title = await page.title().catch(() => '');
    const visibleText = await page.locator('body').innerText().catch(() => '');
    record(Object.assign({
      slug, file: path.relative(PROJECT_ROOT, abs).replace(/\\/g, '/'), bytes: buf.length,
      sha256: crypto.createHash('sha256').update(buf).digest('hex'), url, title,
      textSample: visibleText.replace(/\s+/g, ' ').trim().slice(0, 220)
    }, meta || {}));
    console.log('  shot ' + file + ' :: ' + (meta && meta.title || slug));
    return abs;
  }
  async function waitFor(page, fn, ms, label) {
    try { await page.waitForFunction(fn, null, { timeout: ms || 15000, polling: 120 }); return true; }
    catch (e) { console.log('  WAIT_TIMEOUT ' + label); return false; }
  }
  async function api(method, p, body, token) {
    const r = await fetch(BASE + p, {
      method,
      headers: Object.assign({ 'Content-Type': 'application/json' }, token ? { authorization: 'Bearer ' + token } : {}),
      body: body === undefined ? undefined : JSON.stringify(body)
    });
    const text = await r.text();
    let j = null; try { j = JSON.parse(text); } catch (e) { j = { raw: text }; }
    return { status: r.status, body: j };
  }
  async function apiOk(method, p, body, token, label) {
    const r = await api(method, p, body, token);
    if (r.status >= 400 || !r.body || r.body.ok === false) {
      throw new Error('API failed ' + (label || p) + ' :: HTTP ' + r.status + ' ' + JSON.stringify(r.body).slice(0, 260));
    }
    return r.body;
  }
  async function uiLogin(page, username, password) {
    await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
    await waitFor(page, () => document.readyState === 'complete' && !!document.getElementById('btn_login'), 20000, 'login form');
    await page.waitForFunction(() => {
      const b = document.getElementById('btn_login');
      return !!b && !b.disabled && !!window.OPC;
    }, null, { timeout: 15000, polling: 120 });
    await page.fill('#login_user', username);
    await page.fill('#login_pwd', password);
    await page.click('#btn_login');
  }
  async function waitApp(page) {
    return waitFor(page, () => {
      const a = document.getElementById('app');
      const c = document.getElementById('content');
      return !!a && getComputedStyle(a).display !== 'none' && !!c && c.textContent.trim().length > 10;
    }, 20000, 'app shell');
  }
  async function logout(page) {
    await page.evaluate(() => window.OPCShell && OPCShell.logout());
    await waitFor(page, () => !!document.getElementById('btn_login'), 15000, 'logout to login');
  }
  async function gotoView(page, view, marker) {
    await page.evaluate(v => window.OPCShell.navigate(v), view);
    // 等待目标视图文字或稳定渲染
    for (let i = 0; i < 120; i++) {
      const txt = await page.locator('#content').innerText().catch(() => '');
      if (txt.trim().length > 20 && (!marker || txt.indexOf(marker) >= 0)) break;
      await sleep(120);
    }
    await sleep(650);
    await page.evaluate(() => { const c = document.getElementById('content'); if (c) c.scrollTop = 0; });
  }

  try {
    for (let i = 0; i < 120; i++) {
      try { const r = await fetch(BASE + '/health'); if (r.status === 200) break; } catch (e) { }
      await sleep(200);
      if (i === 119) throw new Error('server not ready: ' + serverLog.slice(-800));
    }
    browser = await pw.chromium.launch({ executablePath: browserExe, headless: true, args: ['--disable-gpu', '--no-first-run', '--disable-extensions', '--force-device-scale-factor=1'] });
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1, locale: 'zh-CN' });
    const page = await ctx.newPage();
    attachDiag(page, 'main');

    // ---------- A. 公开入口 / 注册 / 邀请门禁 ----------
    await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
    await waitFor(page, () => document.readyState === 'complete' && !!document.getElementById('btn_login') && !!document.getElementById('btn_try'), 20000, 'login entry');
    await sleep(400);
    await shot(page, 'login-entry', { phase: '入口与邀请注册', title: '登录入口：账号登录、免费体验区与注册入口' });

    await page.click('[data-tab="register"]');
    await waitFor(page, () => !!document.getElementById('reg_user') && !!document.getElementById('btn_reg'), 15000, 'register form');
    await sleep(300);
    await shot(page, 'register-form', { phase: '入口与邀请注册', title: '注册表单：独立注册入口与输入校验' });

    await page.click('[data-tab="login"]');
    await waitFor(page, () => !!document.getElementById('btn_try'), 10000, 'login tab');
    await page.click('#btn_try');
    await waitFor(page, () => !!document.getElementById('try_title') && !!document.getElementById('try_value'), 10000, 'sample experience');
    await page.fill('#try_price', '30');
    await page.fill('#try_cost', '18');
    await sleep(300);
    await shot(page, 'sample-experience', { phase: '入口与邀请注册', title: '免登录样品体验：英文内容、自动检查与单件贡献试算' });
    const marginText = await page.locator('#try_value').innerText();
    check('样品体验单件贡献实时试算 30-18=12', /12\.00/.test(marginText), marginText);
    await page.click('#try_done');
    await waitFor(page, () => !document.getElementById('try_result'), 10000, 'close sample');

    // 本地模式真实注册（演示邮箱）→ 进入待开通
    await page.click('[data-tab="register"]');
    await waitFor(page, () => !!document.getElementById('reg_user') && !!document.getElementById('btn_reg'), 10000, 'register again');
    await page.fill('#reg_user', MERCHANT.email);
    await page.fill('#reg_pwd', MERCHANT.password);
    await page.fill('#reg_name', MERCHANT.name);
    await page.click('#btn_reg');
    await waitFor(page, () => !!document.getElementById('pending_box') && document.getElementById('pending_box').textContent.trim().length > 10, 15000, 'pending after register');
    if (await page.locator('#try_done').count()) { await page.click('#try_done').catch(() => {}); await sleep(250); }
    await shot(page, 'register-pending', { phase: '入口与邀请注册', title: '注册成功：账号进入“等待开通”，不会直接获得正式权限' });
    const pendingText = await page.locator('#pending_box').innerText();
    check('新注册账号默认未开通并进入等待开通页', /尚未|等待|开通/.test(pendingText), pendingText.slice(0, 120));

    // 未开通直接登录：应被拒绝并回到等待开通
    await page.click('[data-tab="login"]');
    await waitFor(page, () => !!document.getElementById('login_user') && !!document.getElementById('btn_login'), 10000, 'login tab after register');
    await page.fill('#login_user', MERCHANT.email);
    await page.fill('#login_pwd', MERCHANT.password);
    await page.click('#btn_login');
    await waitFor(page, () => !!document.getElementById('pending_box') && document.getElementById('pending_box').textContent.trim().length > 10, 12000, 'blocked login');
    await sleep(250);
    await shot(page, 'login-blocked-until-approved', { phase: '入口与邀请注册', title: '未开通账号登录被拦截：提示确认套餐并联系平台负责人' });

    // ---------- B. 平台负责人登录 → 后台激活商家 ----------
    await page.evaluate(() => sessionStorage.clear());
    await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
    await waitFor(page, () => !!document.getElementById('btn_login') && !!window.OPC, 15000, 'fresh login');
    await page.fill('#login_user', 'superadmin');
    await page.fill('#login_pwd', SA_PWD);
    await page.click('#btn_login');
    await waitApp(page);
    await gotoView(page, 'admin', '平台管理');
    try {
      await page.waitForFunction(email => {
        const box = document.getElementById('admin_users');
        return !!box && !!box.querySelector('table') && box.textContent.indexOf(email) >= 0;
      }, MERCHANT.email, { timeout: 20000, polling: 150 });
    } catch (e) { console.log('  admin row wait warning: ' + e.message); }
    await sleep(500);
    await shot(page, 'admin-before-activation', { phase: '平台负责人后台', title: '平台管理：新注册商家处于“未开通”，等待负责人核对开通' });

    // 前端填写对公流水/金额/周期并点击开通
    await page.fill('input[data-pay="' + MERCHANT.email + '"]', 'DEMO-PAY-20261220');
    await page.fill('input[data-amt="' + MERCHANT.email + '"]', '1999');
    await page.selectOption('select[data-plan="' + MERCHANT.email + '"]', 'starter');
    await page.selectOption('select[data-term="' + MERCHANT.email + '"]', '12');
    const authBtn = page.locator('button[data-act="act.admin.authorize"][data-arg="' + MERCHANT.email + '|1"]');
    await authBtn.click();
    let authRes = null;
    try {
      authRes = await page.waitForResponse(r => r.url().includes('/api/admin/authorize') && r.request().method() === 'POST', { timeout: 15000 });
      console.log('  admin authorize response: HTTP ' + authRes.status() + ' ' + (await authRes.text()).slice(0, 220));
    } catch (e) { console.log('  admin authorize response wait: ' + e.message); }
    try {
      await page.waitForFunction(email => {
        const box = document.getElementById('admin_users');
        return !!box && box.textContent.indexOf('已开通') >= 0 && !box.querySelector('button[data-arg="' + email + '|1"]');
      }, MERCHANT.email, { timeout: 15000, polling: 150 });
    } catch (e) { console.log('  activated row wait warning: ' + e.message); }
    await sleep(600);
    await shot(page, 'admin-after-activation', { phase: '平台负责人后台', title: '平台管理：核对收款信息后开通账号，记录套餐、周期与到期日' });

    // 用 API 校验状态与创建审稿员（后台数据）
    const saToken = await page.evaluate(() => sessionStorage.getItem('opc_token'));
    const usersRes = await apiOk('GET', '/api/admin/users', undefined, saToken, 'admin users');
    const mUser = (usersRes.users || []).find(u => u.username === MERCHANT.email);
    check('平台后台激活成功：商家状态为已开通', mUser && mUser.authorized === true, mUser && JSON.stringify({ authorized: mUser.authorized, plan: mUser.plan, expiresAt: mUser.expiresAt }));
    await apiOk('POST', '/api/auth/register', { email: REVIEWER.email, password: REVIEWER.password, displayName: REVIEWER.name }, undefined, 'register reviewer');
    await apiOk('POST', '/api/admin/authorize', { username: REVIEWER.email, authorized: true, paymentMethod: '对公转账', paymentAmount: 1999, plan: 'starter', months: 12 }, saToken, 'authorize reviewer');

    await logout(page);
    await waitFor(page, () => document.readyState === 'complete' && !!document.getElementById('btn_login'), 15000, 'login after admin logout');
    await page.fill('#login_user', MERCHANT.email);
    await page.fill('#login_pwd', MERCHANT.password);
    await page.click('#btn_login');
    await waitApp(page);
    await gotoView(page, 'dash', '仪表盘');
    await sleep(700);
    await shot(page, 'merchant-dashboard-first-login', { phase: '商家端全流程', title: '商家首次登录：仪表盘给出当前阶段与下一步动作' });
    const merchantToken = await page.evaluate(() => sessionStorage.getItem('opc_token'));
    check('新开通商家可登录进入工作台', !!merchantToken);
    const reviewerToken = (await apiOk('POST', '/api/auth/login', { username: REVIEWER.email, password: REVIEWER.password }, undefined, 'reviewer login')).token;
    const saSeedToken = (await apiOk('POST', '/api/auth/login', { username: 'superadmin', password: SA_PWD }, undefined, 'superadmin seed login')).token;

    // 通过真实前端表单创建第一家店
    await gotoView(page, 'stores', '我的店铺');
    await page.fill('#st_name', '星海跨境演示店');
    await page.fill('#st_url', 'https://demo-guixin.myshopify.com');
    await page.fill('#st_shop_domain', 'demo-guixin.myshopify.com');
    await page.fill('#st_country', 'US');
    await page.fill('#st_opened', '2026-01-15');
    await page.fill('#st_note', '隔离演示数据，非真实店铺');
    await page.click('button[data-act="act.store.add"]');
    await waitFor(page, () => {
      const m = document.getElementById('st_msg');
      return !!m && m.textContent.indexOf('店铺已建好') >= 0;
    }, 15000, 'store created');
    await sleep(700);
    await shot(page, 'store-created-via-ui', { phase: '商家端全流程', title: '真实前端建店：通过表单创建店铺并刷新店铺台账' });
    const stores1 = await apiOk('GET', '/api/stores', undefined, merchantToken, 'stores');
    const store1 = (stores1.stores || stores1.rows || [])[0];
    check('前端建店成功：店铺台账出现星海跨境演示店', !!store1 && /星海/.test(JSON.stringify(store1)), store1 && store1.name);

    // ---------- C. 种子业务数据（隔离演示） ----------
    const seedStore2 = await apiOk('POST', '/api/stores/add', {
      name: '北美品牌独立站（演示）', platform: 'Shopify', status: 'active',
      shopUrl: 'https://demo-brand.myshopify.com', shopifyDomain: 'demo-brand.myshopify.com', country: 'US', openedAt: '2026-04-01', note: '隔离演示数据'
    }, merchantToken, 'store2');
    const store2Id = seedStore2.store && seedStore2.store.id;
    const store1Id = store1 && store1.id;
    const seeds = [
      { type: '发夹', material: '醋酸板材', craft: '手工打磨', size: '8cm', use: '日常', price: 12, story: '手工打磨的醋酸发夹，边缘圆润不刮头发' },
      { type: '书签', material: '牛皮纸', craft: '印刷', size: '5cm×15cm', use: '学习', price: 4, story: '牛皮纸书签，随手夹在书里标记读到哪一页' },
      { type: '收纳盒', material: '硬纸板', craft: '组装', size: '25cm×18cm', use: '桌面', price: 11, story: '硬纸板收纳盒，放在桌面上收小物件' },
      { type: '发圈', material: '醋酸板材', craft: '手工打磨', size: '6cm', use: '日常', price: 8, story: '醋酸发圈，日常扎发不容易勾头发' },
      { type: '手账本', material: '牛皮纸', craft: '印刷', size: '15cm×21cm', use: '学习', price: 9, story: '牛皮纸封面手账本，适合学习记录与随身书写' },
      { type: '收纳篮', material: '硬纸板', craft: '组装', size: '30cm×20cm', use: '桌面', price: 15, story: '硬纸板收纳篮，放在桌面分类收纳小物' }
    ];
    const listingIds = [];
    for (let i = 0; i < seeds.length; i++) {
      const seed = seeds[i];
      const built = await apiOk('POST', '/api/listing/build', { items: [seed] }, merchantToken, 'build ' + seed.type);
      const L = built.listings && built.listings[0];
      if (!L) throw new Error('listing build empty: ' + seed.type);
      const saved = await apiOk('POST', '/api/listing/save', Object.assign({}, seed, L, {
        price: seed.price, priceUsd: seed.price, storeId: i % 2 ? store2Id : store1Id
      }), merchantToken, 'save ' + seed.type);
      if (saved.listing && saved.listing.id) listingIds.push(saved.listing.id);
    }
    check('演示商品 6 条已生成并保存', listingIds.length === 6, listingIds.length);
    // 双签流程：第 1 条完成，第 2 条待审，其余未提交
    if (listingIds[0]) {
      const subRes = await api('POST', '/api/listing/signoff/submit', { listingId: listingIds[0], reviewer: REVIEWER.email }, merchantToken);
      if (subRes.status >= 400 || !subRes.body || !subRes.body.ok) {
        console.log('  signoff submit detail: ' + JSON.stringify(subRes.body).slice(0, 1000));
        check('演示商品可提交双签审稿', false, 'HTTP ' + subRes.status + ' ' + (subRes.body && subRes.body.code));
      } else {
        const recId = subRes.body.status && subRes.body.status.recordId;
        if (recId) {
          await apiOk('POST', '/api/listing/signoff/review', { id: recId, decision: 'approved', note: '逐条核对，未发现误译与曲解' }, reviewerToken, 'signoff review');
          await apiOk('POST', '/api/listing/signoff/owner', { id: recId, confirm: true, note: '同意作为演示交付' }, saSeedToken, 'signoff owner');
          check('演示商品完成独立审稿与负责人签收', true);
        }
      }
    }
    if (listingIds[1]) {
      await apiOk('POST', '/api/listing/signoff/submit', { listingId: listingIds[1], reviewer: REVIEWER.email }, merchantToken, 'signoff submit 2');
    }
    await apiOk('POST', '/api/settlement/add', {
      storeId: store1Id, platform: 'Shopify', currency: 'USD', date: '2026-11-10', grossAmount: 268,
      platformFee: 12, paymentProvider: 'PingPong', providerFee: 3, fxRate: 7.2, fxFee: 5,
      domesticAccount: '演示对公账户', note: '演示回款，非真实资金'
    }, merchantToken, 'settlement add');
    const supply = await apiOk('POST', '/api/nodes/supply/add', {
      product: '醋酸发夹（演示货源）', qtyAvailable: 500, leadTimeDays: 7, unitCostCny: 3.2
    }, merchantToken, 'supply add');
    const supplyId = supply.supply && supply.supply.id;
    if (listingIds[0] && supplyId) {
      await apiOk('POST', '/api/nodes/order', {
        orderNo: 'DEMO-1001', qty: 20, amountUsd: 240, fxRate: 7.2, storeId: store1Id,
        destCountry: 'US', weightKg: 1.2, listingId: listingIds[0], supplyId
      }, merchantToken, 'order add');
    }
    await apiOk('POST', '/api/customs/add', {
      declareType: '清单核放', carrier: '燕文演示', trackingNos: ['YTDEMO20261116'],
      items: [{
        orderNo: 'DEMO-1001', sku: 'HAIR-001', hsCode: '9615.11', nameCn: '醋酸发夹',
        nameEn: 'Acetate Hair Clip', qty: 20, unit: '个', weightKg: 1.2, amountUsd: 240, destCountry: 'US'
      }]
    }, merchantToken, 'customs add');
    // 内容分发演示记录
    try {
      await apiOk('POST', '/api/distribution/create', {
        shopDomain: 'demo-guixin.myshopify.com', sourceType: 'product', title: 'Acetate Hair Clip Gift Guide',
        summary: 'A practical guide for gifting handmade hair accessories.', points: 'Hand-finished edges; Lightweight daily wear; Gift-ready packaging',
        sourceUrl: 'https://demo-guixin.myshopify.com/products/acetate-hair-clip', campaign: 'winter-gift-2026', channels: ['blog', 'email', 'social']
      }, merchantToken, 'distribution create');
    } catch (e) { console.log('  seed note distribution: ' + e.message); }

    // ---------- D. 商家端全部主要视图 ----------
    const merchantViews = [
      ['dash', '仪表盘', 'merchant-dashboard', '仪表盘'],
      ['stores', '我的店铺', 'stores-list', '店铺台账与订单筛选'],
      ['listings', '我的商品', 'listings', '商品库与改价上架'],
      ['factory', '审稿与签收', 'factory-signoff', '写商品介绍、人工审稿与双签'],
      ['copy', '内容工场', 'content-studio', '原图建品、内容草稿与审核包'],
      ['blog', '博客', 'blog', '博客文章筛选与选题'],
      ['landing', '落地页', 'landing-pages', '行业落地页模板与发布'],
      ['distribution', '内容分发', 'distribution', '多平台内容拆分与排期'],
      ['ai', '文案润色', 'ai-polish', 'AI 文案润色与变更留痕'],
      ['logistics', '发货与物流', 'logistics', '运费试算、单号与轨迹'],
      ['customs', '出口报关', 'customs', '报关草稿与清单核放'],
      ['settlement', '收款与结汇', 'settlement', '回款、费用与结汇台账'],
      ['growth', '增长工作台', 'growth', '今天先做哪条咨询与内容'],
      ['delivery', '建店交付', 'delivery', '建店交付需求与上线门禁'],
      ['select', '选品诊断', 'product-select', '选品利润与风险诊断'],
      ['preflight', '出海预评估', 'preflight', '货源、成本、合规预评估'],
      ['flowYiwu', '义乌：报价流程', 'flow-yiwu', '义乌混装询价与配置报价'],
      ['flowShenzhen', '深圳：规格确认', 'flow-shenzhen', '深圳规格拆解与变更影响'],
      ['nodes', '生意上下游', 'business-nodes', '货源、成交与回款一条线'],
      ['rpa', '自动跟单', 'rpa', '自动跟进发货到结算'],
      ['eco', '经营数据体检', 'data-health', '数据完整性与错误检查'],
      ['support', '学习与问答', 'support', '学习与问答知识库'],
      ['retrospective', '经营复盘', 'retrospective', '按真实数据找缺口与下一步'],
      ['plan', '套餐与用量', 'plan-usage', '套餐、服务内容与额度']
    ];
    for (const [view, marker, slug, title] of merchantViews) {
      if (view === 'dash') { await gotoView(page, view, marker); }
      else await gotoView(page, view, marker);
      const bad = await page.locator('#content').innerText();
      if (/这个页面暂时还打不开|页面出错|加载失败/.test(bad)) {
        check('视图可正常渲染：' + view, false, bad.slice(0, 160));
      }
      await shot(page, slug, { phase: '商家端全流程', view, title });
    }
    check('商家端 24 个主要视图均已真实打开', manifest.steps.filter(s => s.phase === '商家端全流程' && s.view).length >= 24);

    // 商品表交互截图：搜索一条商品
    await gotoView(page, 'listings', '我的商品');
    const searchBox = page.locator('#content input[type="search"], #content input[placeholder*="搜"]').first();
    if (await searchBox.count()) {
      await searchBox.fill('发夹');
      await sleep(500);
      await shot(page, 'listings-search-interaction', { phase: '商家端全流程', view: 'listings', title: '商品表真实交互：按关键词即时筛选' });
      await searchBox.fill('');
    }

    // ---------- E. 平台负责人：运行台 / 操作记录 / 管理台 ----------
    await logout(page);
    await loginSuperadminSecond(page);
    await waitApp(page);
    for (const [view, marker, slug, title] of [
      ['console', '运行台', 'platform-console', '平台运行台：任务、模型与用量'],
      ['changes', '操作记录', 'change-audit', '操作记录：关键操作留痕与追溯'],
      ['admin', '平台管理', 'admin-console-final', '平台管理：账号、套餐与安全状态']
    ]) {
      await gotoView(page, view, marker);
      await shot(page, slug, { phase: '平台负责人后台', view, title });
    }

    // ---------- F. 公开页面 ----------
    const pubCtx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1, locale: 'zh-CN' });
    const pub = await pubCtx.newPage();
    attachDiag(pub, 'public');
    for (const [url, slug, title, marker] of [
      ['/lp', 'public-lp', '公开 Landing Page 模板库', '模板'],
      ['/growth-system', 'public-growth-system', '公开全球增长系统蓝图', '增长'],
      ['/privacy.html', 'public-privacy', '公开隐私政策页', '隐私'],
      ['/terms.html', 'public-terms', '公开用户协议页', '协议']
    ]) {
      await pub.goto(BASE + url, { waitUntil: 'domcontentloaded' });
      await waitFor(pub, m => document.readyState === 'complete' && document.body.innerText.trim().length > 20, 15000, url);
      await sleep(400);
      await shot(pub, slug, { phase: '公开页面', title, url });
    }
    await pubCtx.close();

    // ---------- G. Shopify App Home（真实前端 + 夹具数据） ----------
    await captureShopifyFixture(browser, BASE, shot, check);

    // ---------- H. 移动端真实前端 ----------
    const mctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true, locale: 'zh-CN' });
    const mp = await mctx.newPage();
    attachDiag(mp, 'mobile');
    await mp.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
    await waitFor(mp, () => document.readyState === 'complete' && !!document.getElementById('btn_login') && !!document.getElementById('btn_try'), 20000, 'mobile login');
    await sleep(400);
    await shot(mp, 'mobile-login', { phase: '移动端', title: '移动端登录入口（390×844）' });
    await mp.fill('#login_user', MERCHANT.email);
    await mp.fill('#login_pwd', MERCHANT.password);
    await mp.click('#btn_login');
    const mobileApp = await waitApp(mp).catch(() => false);
    await sleep(800);
    if (mobileApp) {
      await shot(mp, 'mobile-dashboard', { phase: '移动端', title: '移动端商家仪表盘（390×844）' });
    } else {
      check('移动端登录进入工作台', false, 'did not reach app shell');
    }
    await mctx.close();

    // ---------- I. 生产环境真实注册邀请门禁与页面 ----------
    await captureProduction(browser, shot, check, manifest);

    // ---------- J. 汇总诊断 ----------
    const dCount = diag.consoleErrors.length + diag.pageErrors.length + diag.httpErrors.length + diag.failedRequests.length;
    manifest.summary = {
      steps: manifest.steps.length,
      checks: manifest.checks.length,
      failedChecks: manifest.checks.filter(c => !c.ok).length,
      diagnostics: dCount
    };
    fs.writeFileSync(assertInProject(path.join(PROJECT_ROOT, 'docs', 'presentations', 'e2e-run-manifest.json')), JSON.stringify(manifest, null, 2) + '\n', 'utf8');
    console.log('\nSummary: ' + JSON.stringify(manifest.summary));
    if (dCount) console.log('Diagnostics:\n' + JSON.stringify(diag, null, 2).slice(0, 4000));
    if (manifest.summary.failedChecks > 0) process.exitCode = 2;
  } finally {
    try { if (browser) await browser.close(); } catch (e) { }
    try { serverProc.kill(); } catch (e) { }
    await sleep(500);
    try { if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(serverProc.pid), '/T', '/F'], { stdio: 'ignore' }); } catch (e) { }
    for (let i = 0; i < 15; i++) {
      try { fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 250 }); break; }
      catch (e) { await sleep(300); }
    }
  }

  async function loginSuperadminSecond(p) {
    await p.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
    await waitFor(p, () => document.readyState === 'complete' && !!document.getElementById('btn_login') && !!window.OPC, 20000, 'superadmin login form');
    await p.fill('#login_user', 'superadmin');
    await p.fill('#login_pwd', SA_PWD);
    await p.click('#btn_login');
  }
}

async function captureShopifyFixture(browser, BASE, shot, check) {
  const ctx = await browser.newContext({ viewport: { width: 1200, height: 900 }, deviceScaleFactor: 1, locale: 'en-US' });
  const page = await ctx.newPage();
  const liked = new Set();
  const state = {
    connection: { webhooksReady: true, lastSyncAt: '2026-12-20T06:25:06.000Z', syncFailed: false, channelReady: true, locationReady: true },
    total: { products: 2, orders: 1, netByCurrency: { USD: 18.5 } },
    orders: [{ externalId: '1001', amount: 20, currency: 'USD', refundedAmount: 1.5, status: 'paid', fulfillmentStatus: 'fulfilled' }],
    products: [
      { shopifyProductId: '1001', title: 'Handmade Ceramic Tea Bowl', shopifyVariants: [{ inventoryQuantity: 12 }], shopifyImages: [] },
      { shopifyProductId: '1002', title: 'Linen Tea Towel', shopifyVariants: [{ inventoryQuantity: 0 }], shopifyImages: [] }
    ]
  };
  await page.addInitScript(() => {
    window.shopify = {
      idToken: async () => 'fixture.id.token',
      open: () => {},
      reviews: { request: async () => ({ ok: true }) },
      toast: { show: () => {} }
    };
  });
  await page.route('**/cdn.shopify.com/**', route => route.fulfill({ status: 200, contentType: 'application/javascript', body: '/* fixture App Bridge */' }));
  await page.route('**/api/**', async route => {
    const u = new URL(route.request().url());
    const p = u.pathname;
    const method = route.request().method();
    const json = data => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(data) });
    if (p === '/api/shopify/app/session') return json({
      ok: true, token: 'fixture-session', shop: 'audit-store.myshopify.com',
      billing: {
        verified: true, entitled: true, status: 'TRIAL', noCharge: false,
        trialStartedAt: '2026-12-20T06:25:06.000Z', trialEndsAt: '2027-01-19T06:25:06.000Z',
        currentPeriodEnd: '2027-01-19T06:25:06.000Z', cancelAtEndOfCycle: false,
        plan: { amount: '5.00' }, planSelectionUrl: 'https://admin.shopify.com/store/audit-store/charges/guixin-connector/pricing_plans'
      },
      warnings: []
    });
    if (p === '/api/stores/overview') return json({ ok: true, connection: state.connection, total: state.total, orders: state.orders, products: state.products });
    if (p === '/api/copy/drafts') return json({ ok: true, drafts: [] });
    if (p === '/api/landing/templates') return json({ ok: true, templates: [] });
    if (p === '/api/landing/pages') return json({ ok: true, pages: [] });
    if (p === '/api/shopify/app/likes' && method === 'GET') return json({ ok: true, ids: Array.from(liked) });
    if (p === '/api/shopify/app/likes' && method === 'POST') {
      const b = route.request().postDataJSON();
      if (b.liked) liked.add(String(b.productId)); else liked.delete(String(b.productId));
      return json({ ok: true, liked: !!b.liked, ids: Array.from(liked) });
    }
    if (p === '/api/shopify/reconcile') return json({ ok: true, total: 2 });
    return json({ ok: true });
  });
  try {
    await page.goto(BASE + '/shopify/app?shop=audit-store.myshopify.com&locale=en', { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => document.querySelector('#home') && document.querySelector('#home').textContent.length > 100, null, { timeout: 15000, polling: 120 });
    await page.waitForTimeout(500);
    await shot(page, 'shopify-app-home-overview', { phase: 'Shopify App Home', title: 'Guixin Connector 内嵌 App Home：店铺连接进度、商品与订单概览（隔离演练）' });
    await page.click('#like-0');
    await page.waitForFunction(() => {
      const b = document.getElementById('like-0');
      return !!b && b.getAttribute('aria-pressed') === 'true' && /Liked/.test(b.textContent);
    }, null, { timeout: 10000, polling: 120 });
    await page.click('#toggleLiked');
    await page.waitForTimeout(400);
    await shot(page, 'shopify-app-home-liked', { phase: 'Shopify App Home', title: '喜欢与筛选：仅显示已喜欢商品，状态持久化到隔离店铺数据' });
    const likedBody = await page.locator('#home').innerText();
    check('Shopify App Home 喜欢/筛选交互生效', likedBody.includes('1 liked') && likedBody.includes('Handmade Ceramic Tea Bowl') && !likedBody.includes('Linen Tea Towel'), likedBody.slice(0, 120));
    await page.locator('#subscriptionPolicy').scrollIntoViewIfNeeded();
    await page.waitForTimeout(350);
    await shot(page, 'shopify-app-home-subscription', { phase: 'Shopify App Home', title: '订阅与试用：30 天试用起止、续费、取消与评价/卸载入口' });
    await page.click('#language');
    await page.waitForTimeout(350);
    await shot(page, 'shopify-app-home-zh', { phase: 'Shopify App Home', title: 'Guixin Connector 中文界面（隔离演练）' });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.evaluate(() => { document.getElementById('toggleLiked')?.click(); window.scrollTo(0, 0); });
    await page.waitForTimeout(450);
    await shot(page, 'shopify-app-home-mobile', { phase: 'Shopify App Home', title: 'Guixin Connector 移动端适配（390×844）' });
  } catch (e) {
    check('Shopify App Home 夹具渲染与交互', false, String(e && e.message || e));
    throw e;
  } finally {
    await ctx.close().catch(() => {});
  }
}

async function captureProduction(browser, shot, check, manifest) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1, locale: 'zh-CN' });
  const page = await ctx.newPage();
  try {
    const inviteEmail = 'not-invited-' + Date.now() + '@example.invalid';
    const registerTry = await fetch('https://global.guixinkeji.cn/api/auth/register', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: inviteEmail, password: 'DemoPass!2026', displayName: 'Invite Gate Probe' }),
      signal: AbortSignal.timeout(15000)
    });
    const regBody = await registerTry.json().catch(() => ({}));
    const linkTry = await fetch('https://global.guixinkeji.cn/api/auth/email/login-link', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: inviteEmail }),
      signal: AbortSignal.timeout(15000)
    });
    const linkBody = await linkTry.json().catch(() => ({}));
    const pubCfg = await fetch('https://global.guixinkeji.cn/api/config/public', { signal: AbortSignal.timeout(15000) }).then(r => r.json()).catch(() => ({}));
    manifest.production = {
      registerProbeStatus: registerTry.status, registerProbeCode: regBody.code,
      loginLinkProbeStatus: linkTry.status, loginLinkProbeCode: linkBody.code,
      security: pubCfg.security || null
    };
    check('生产环境：匿名注册探测先被强制人机验证拦截', registerTry.status === 400 && regBody.code === 'CAPTCHA_REQUIRED', registerTry.status + ' ' + regBody.code);
    check('生产环境：登录链接探测受强制人机验证保护', linkTry.status === 400 && linkBody.code === 'CAPTCHA_REQUIRED', linkTry.status + ' ' + linkBody.code);
    const psec = pubCfg.security || {};
    check('生产环境：账号使用内测名单 + 邮箱确认 + 独立账号服务', psec.authProvider === 'supabase' && psec.registrationMode === 'team' && psec.teamConfigured === true && psec.emailVerificationRequired === true && psec.emailConfigured === true, JSON.stringify(psec));

    await page.goto('https://global.guixinkeji.cn/?tab=register', { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForFunction(() => document.readyState === 'complete' && document.body.innerText.trim().length > 30, null, { timeout: 20000, polling: 150 }).catch(() => {});
    await page.waitForTimeout(1800);
    await shot(page, 'production-register-invite', { phase: '生产环境', title: '生产环境真实注册页：内测邀请限制与安全说明' });
    const bodyText = await page.locator('body').innerText();
    check('生产注册页公开配置已加载（邀请内测、账号服务、协议链接）', /注册|内测|邮箱|密码/.test(bodyText) && bodyText.length > 100, bodyText.slice(0, 100));
  } catch (e) {
    manifest.production.error = String(e && e.message || e);
    console.log('  production capture warning: ' + manifest.production.error);
  } finally {
    await ctx.close().catch(() => {});
  }
}

main().catch(err => { console.error('CAPTURE_FAILED: ' + (err && err.stack || err)); process.exitCode = 1; });
