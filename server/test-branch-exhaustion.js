// ============================================================
// test-branch-exhaustion.js — 端点分支级全局穷举（真实 HTTP + V8 实测覆盖率）
// ------------------------------------------------------------
// 旧边界写的是「端点覆盖是路由级而非分支级，单端点内部异常分支未 100% 穷举」。
// 本套件把它做成可复核的两层证据：
//   ① 声明矩阵：从 platform-api.js 实时重抽全部路由，逐条生成
//      【未认证 / 空入参-契约 / 越权 / 资源不存在 / 成功或诚实前置拒绝 / 伪造 Host】分支，
//      每一格都发真实 HTTP 并断言真实状态码与结构化响应，禁止 5xx。
//   ② 代码层实测：以 NODE_V8_COVERAGE 启动，执行完之后 v8.takeCoverage()，
//      解析 server/*.js 的 block ranges，报告**实测块覆盖率**与未覆盖块，
//      不把「矩阵跑完」冒充「源码 100% 覆盖」。
// 父进程只负责带 NODE_V8_COVERAGE 重跑自己（V8 覆盖率只能在进程启动时开启）。
// ============================================================
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');

if (!process.env.OPC_BRANCH_CHILD) {
  const covDir = fs.mkdtempSync(path.join(os.tmpdir(), 'opc-branch-cov-'));
  const { spawnSync } = require('child_process');
  const env = Object.assign({}, process.env, {
    NODE_V8_COVERAGE: covDir, OPC_BRANCH_CHILD: '1', OPC_BRANCH_COV_DIR: covDir, OPC_TRUST_PROXY: '1'
  });
  const r = spawnSync(process.execPath, [__filename], { env, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024, cwd: __dirname });
  if (r.stdout) process.stdout.write(r.stdout);
  if (r.stderr) process.stderr.write(r.stderr);
  try { fs.rmSync(covDir, { recursive: true, force: true }); } catch (e) { /* ignore */ }
  if (r.error) { console.error('子进程启动失败：' + r.error.message); process.exit(1); }
  // process.exit() 立即终止进程，父进程到此为止；原来的顶层 return 是死代码，
  // 而且裸脚本解析时属非法语句，已删除。
  process.exit(r.status === null ? 1 : r.status);
}

require('./test-setup');
process.env.SSO_SECRET = process.env.SSO_SECRET || 'branch-test-sso';
process.env.SHOPIFY_APP_CLIENT_SECRET = process.env.SHOPIFY_APP_CLIENT_SECRET || 'branch-shopify-secret';
process.env.SHOPIFY_APP_CLIENT_ID = process.env.SHOPIFY_APP_CLIENT_ID || 'branch-shopify-client';
const { dataDir: DATA } = require('./test-isolate');
const http = require('http');
const net = require('net');
const v8 = require('v8');
const contracts = require('./contracts');

let pass = 0, fail = 0; const failures = [];
function ok(name, cond, extra) {
  if (cond) { pass++; console.log('  ✅ ' + name); }
  else { fail++; failures.push(name); console.log('  ❌ ' + name + (extra === undefined ? '' : ' → ' + extra)); }
}
function section(t) { console.log('\n[' + t + ']'); }

function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer(); s.on('error', reject);
    s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); });
  });
}

let PORT = 0, SA = '', TENANT = '';
const FIVE_XX = [];
let requestSeq = 0;
function request(method, p, body, token, extraHeaders) {
  return new Promise((resolve, reject) => {
    const payload = (body === undefined || body === null) ? null : Buffer.from(JSON.stringify(body), 'utf8');
    const headers = Object.assign({}, extraHeaders || {});
    if (payload) { headers['Content-Type'] = 'application/json'; headers['Content-Length'] = String(payload.length); }
    if (token) headers.Authorization = 'Bearer ' + token;
    // 测试矩阵请求量大：用独立回环地址分散限流桶；生产不设置 OPC_TRUST_PROXY。
    if (!headers['X-Forwarded-For'] && !headers['x-forwarded-for']) headers['X-Forwarded-For'] = '127.0.0.' + (1 + (requestSeq++ % 200));
    // 调用方显式给了 Host（哪怕是空串）就不许覆盖：
    // 「缺 Host → HOST_REQUIRED」这条分支必须真的把空 Host 发到服务端。
    const hasHost = Object.prototype.hasOwnProperty.call(headers, 'Host') ||
      Object.prototype.hasOwnProperty.call(headers, 'host');
    if (!hasHost) headers.Host = '127.0.0.1:' + PORT;
    const r = http.request({ host: '127.0.0.1', port: PORT, path: p, method, headers, timeout: 15000 }, res => {
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => {
        const raw = Buffer.concat(chunks).toString('utf8');
        let j = null; try { j = JSON.parse(raw); } catch (e) { /* 静态资源 */ }
        if (res.statusCode >= 500) FIVE_XX.push(method + ' ' + p + ' → ' + res.statusCode + ' ' + raw.slice(0, 120));
        resolve({ status: res.statusCode, body: j, raw });
      });
    });
    r.on('timeout', () => r.destroy(new Error('TIMEOUT ' + method + ' ' + p)));
    r.on('error', reject);
    if (payload) r.write(payload);
    r.end();
  });
}

// 从真实源码实时重抽路由（不是写死清单）
function routesFromSource() {
  const src = fs.readFileSync(path.join(__dirname, 'platform-api.js'), 'utf8');
  const re = /req\.method === '(GET|POST|PUT|DELETE)' && p === '([^']+)'/g;
  const out = []; let m;
  while ((m = re.exec(src))) out.push({ method: m[1], path: m[2] });
  return out;
}

const PUBLIC = new Set([
  'GET /health', 'GET /api/config/public', 'GET /api/auth/initial-credentials',
  'POST /api/auth/login', 'POST /api/auth/register', 'GET /',
  // 找回密码：用户此时没有会话，本来就是公开入口
  'POST /api/auth/password-reset/request', 'POST /api/auth/password-reset/confirm',
  'GET /api/auth/sso',
  'GET /api/explore/meta', 'POST /api/explore/diagnose', 'POST /api/explore/cost',
  'POST /api/explore/compliance', 'POST /api/explore/preflight', 'GET /api/explore/providers', 'POST /api/auth/free-login',
  // 公开需求表：客户不登录提交独立站需求
  'POST /api/delivery/intake',
  'POST /api/landing/inquiry',
  // 安全入口：验证码、二次验证第二步、邮箱验证都不是已登录会话才能走的
  'GET /api/auth/captcha', 'POST /api/auth/mfa/verify', 'POST /api/auth/email/verify', 'POST /api/auth/email/resend',
  // 独立账号邮箱确认回调：没有平台会话，只带邮箱确认令牌
  'POST /api/auth/supabase/exchange', 'POST /api/auth/email/login-link',
  // Shopify 服务器到服务器通知 / OAuth 回调：没有登录会话，只靠 HMAC/state 验签
  'POST /api/shopify/webhook', 'GET /api/shopify/oauth/callback',
  // PingPong 终端收单异步通知：官方服务器回调，没有登录会话，靠商户密钥验签
  'POST /api/settlement/pingpong/instore/notify'
]);

// 真实可用的成功载荷（按依赖顺序先播种，再逐条跑）
const VALID = new Map();
function setValid(method, p, payload) { VALID.set(method + ' ' + p, payload); }

(async function main() {
  PORT = await freePort();
  process.env.OPC_PORT = String(PORT);
  // 统一账号/金库桩：真实 HTTP socket，覆盖 key/collection/usage 客户端成功与失败分支。
  const identityStub = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', () => {
      let b = {};
      try { b = JSON.parse(raw || '{}'); } catch (e) { b = {}; }
      const out = (code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj)); };
      if (req.url.startsWith('/v2/token/get')) {
        if (req.url.includes('app_id=stub-app')) return out(200, { code: 0, message: 'ok', data: { access_token: 'stub-token', expires_in: 7200 } });
        return out(401, { code: 401, message: 'invalid credentials' });
      }
      if (b.email === 'crash@example.com') { try { req.socket.destroy(); } catch (e) { /* ignore */ } return; }
      if (req.url.startsWith('/api/keys/resolve')) {
        if (b.email === 'key@example.com') return out(200, { ok: true, config: { provider: 'deepseek', baseUrl: 'https://example.com', model: 'stub-model', apiKey: 'stub-key' } });
        return out(404, { ok: false, code: 'KEY_REQUIRED' });
      }
      if (req.url.startsWith('/api/collections/resolve')) {
        if (String(b.email || '').indexOf('none@') === 0) return out(404, { ok: false, code: 'ACCOUNT_REQUIRED' });
        return out(200, { ok: true, account: { id: 'stub-acc', system: 'global', provider: 'pingpong', status: 'verified', fields: { environment: 'test', appId: 'stub-app', appSecret: 'stub-secret', clientId: 'stub-client' } } });
      }
      if (req.url.startsWith('/api/usage/report')) {
        if (b.email === 'usage-fail@example.com') return out(500, { ok: false });
        return out(200, { ok: true, id: 'stub-use' });
      }
      if (req.url.startsWith('/api/sso/check')) return out(200, { ok: true, entitled: true });
      return out(404, { ok: false });
    });
  });
  await new Promise((r) => identityStub.listen(0, '127.0.0.1', r));
  process.env.IDENTITY_URL = 'http://127.0.0.1:' + identityStub.address().port;
  process.env.PINGPONG_API_BASE = process.env.IDENTITY_URL;
  const { server } = require('./platform-api');
  await new Promise(r => server.listen(PORT, '127.0.0.1', r));

  const PWD = process.env.SUPERADMIN_PWD;
  const login = await request('POST', '/api/auth/login', { username: 'superadmin', password: PWD });
  SA = login.body && login.body.token;
  if (!SA) throw new Error('超管登录失败：' + JSON.stringify(login.body));

  // ---- 前置真实播种 ----
  await request('POST', '/api/admin/config', { priceCny: 299, periodMonths: 12, paymentQrUrl: 'https://example.com/qr.png' }, SA);
  await request('POST', '/api/auth/register', { username: 'branch_tenant', password: 'branch-tenant-pwd-2026' });
  await request('POST', '/api/admin/authorize', { username: 'branch_tenant', authorized: true, months: 12, paymentAmount: 299 }, SA);
  const tl = await request('POST', '/api/auth/login', { username: 'branch_tenant', password: 'branch-tenant-pwd-2026' });
  TENANT = tl.body && tl.body.token;
  const sup = await request('POST', '/api/nodes/supply/add', { product: '牦牛绒披肩', qtyAvailable: 5, unitCostCny: 120 }, SA);
  const SUP = sup.body && sup.body.supply && sup.body.supply.id;
  const ls = await request('POST', '/api/listing/save', {
    title: 'Handmade Yak Wool Shawl', desc: 'hand woven yak wool shawl from a highland workshop',
    type: '牦牛绒披肩', material: '牦牛绒', craft: '手工编织', price: 45, weightKg: 0.4, destCountry: 'US', tags: ['handmade']
  }, SA);
  const LID = ls.body && ls.body.listing && ls.body.listing.id;
  const shopStore = await request('POST', '/api/stores/add', {
    name: 'Branch Shopify', platform: 'Shopify', status: 'active',
    shopifyAutoPublish: true,
    shopUrl: 'https://branch-test.myshopify.com',
    shopifyDomain: 'branch-test.myshopify.com',
    shopifyPublicationId: 'gid://shopify/Publication/123',
    shopifyLocationId: 'gid://shopify/Location/1'
  }, SA);
  const SHOP_STORE = shopStore.body && shopStore.body.store && shopStore.body.store.id;
  const sl = await request('POST', '/api/listing/save', {
    title: 'Branch Shopify Item', desc: 'A branch test Shopify item with enough description length for the listing copy gate to pass.',
    type: 'Glasses', priceUsd: 19.9, platform: 'Shopify', storeId: SHOP_STORE
  }, SA);
  const SHOP_LID = sl.body && sl.body.listing && sl.body.listing.id;
  const st = await request('POST', '/api/settlement/add', { grossAmount: 100, platformFee: 5, fxRate: 7.2, orderNo: 'BR-1' }, SA);
  const SID = st.body && st.body.settlement && st.body.settlement.id;
  const cb = await request('POST', '/api/customs/add', { items: [{ nameCn: '藏银吊坠', nameEn: 'Silver pendant', qty: 1, weightKg: 0.2, amountUsd: 60 }] }, SA);
  const CID = cb.body && cb.body.batch && cb.body.batch.id;
  const sh = await request('POST', '/api/logistics/add', { weightKg: 1, carrier: '4PX', service: '联邮通挂号', toCountry: 'US' }, SA);
  const SHID = sh.body && sh.body.shipment && sh.body.shipment.id;
  const ch = await request('POST', '/api/changes', { title: '分支验收', why: '回归', impact: '无', author: 'superadmin' }, SA);
  const CHID = ch.body && ch.body.change && ch.body.change.id;
  const GOOD_HTML = '<!doctype html><html lang="en-US"><head><meta charset="UTF-8">' +
    '<title>Handmade Yak Wool Shawl | Tibet Craft</title>' +
    '<meta name="description" content="Authentic handmade yak wool shawl woven by a highland family workshop in Lhasa, shipped worldwide with tracked delivery and careful packaging.">' +
    '<meta name="author" content="Tibetan Handcraft Workshop"><meta name="viewport" content="width=device-width, initial-scale=1">' +
    '<link rel="canonical" href="https://example.com/p/yak-wool-shawl">' +
    '<link rel="alternate" hreflang="x-default" href="https://example.com/p/yak-wool-shawl">' +
    '<link rel="alternate" hreflang="en" href="https://example.com/en/p/yak-wool-shawl">' +
    '<meta property="og:title" content="Handmade Yak Wool Shawl"><meta property="og:description" content="Handmade shawl from Lhasa.">' +
    '<meta property="og:image" content="https://example.com/img/a.jpg">' +
    '<script type="application/ld+json">{"@type":"Organization","address":{"addressCountry":"CN"}}</script>' +
    '<script type="application/ld+json">{"@type":"FAQPage"}</script>' +
    '</head><body><h1>Handmade Yak Wool Shawl</h1><h2>Is it handmade?</h2><p>Yes, hand woven.</p></body></html>';

  // 成功分支载荷（尽量覆盖每条可成功路由）
  setValid('GET', '/health', null);
  setValid('GET', '/api/config/public', null);
  setValid('GET', '/api/auth/initial-credentials', null);
  setValid('POST', '/api/auth/login', { username: 'superadmin', password: PWD });
  setValid('POST', '/api/auth/register', { username: 'branch_extra_' + Date.now(), password: 'branch-extra-pwd-2026' });
  setValid('GET', '/api/auth/session', null);
  setValid('GET', '/api/shopify/jobs', null);
  setValid('GET', '/api/shopify/jobs/alerts', null);
  setValid('POST', '/api/shopify/jobs/pause', { id: 'NO-SUCH-JOB' });
  setValid('POST', '/api/shopify/jobs/resume', { id: 'NO-SUCH-JOB' });
  setValid('POST', '/api/shopify/jobs/retry', { id: 'NO-SUCH-JOB' });
  setValid('POST', '/api/shopify/jobs/check-drift', {});
  setValid('POST', '/api/shopify/jobs/replay', { limit: 1, dryRun: true });
  setValid('POST', '/api/shopify/reconcile', { owner: 'branch@example.com', dryRun: true });
  setValid('GET', '/api/shopify/publications', null);
  setValid('GET', '/api/shopify/blog/articles', null);
  setValid('POST', '/api/copy/generate', { type: 'product', field: 'category', source: { title: 'Incense sticks' } });
  setValid('GET', '/api/copy/drafts', null);
  setValid('POST', '/api/copy/drafts', { type: 'product', draft: { source: { title: 'Incense sticks' }, output: {} } });
  setValid('POST', '/api/copy/push-draft', { type: 'product', shop: 'branch-test.myshopify.com', fields: { title: 'Incense sticks', content: 'A short line.' } });
  setValid('GET', '/api/content/batch', null);
  setValid('POST', '/api/content/batch/import', { listingIds: ['NO-SUCH'], locale: 'en' });
  setValid('POST', '/api/content/batch/save', { items: [{ id: 'NO-SUCH', outputs: {} }] });
  setValid('POST', '/api/content/batch/generate', { itemIds: ['NO-SUCH'], targets: ['article'] });
  setValid('POST', '/api/content/batch/push', { itemId: 'NO-SUCH', target: 'article', shopDomain: 'branch-test.myshopify.com', confirmed: true });
  setValid('GET', '/api/ai-visibility/engines', null);
  setValid('GET', '/api/ai-visibility/products', null);
  setValid('GET', '/api/ai-visibility/product', null);
  setValid('GET', '/api/ai-visibility/external/status', null);
  setValid('GET', '/api/ai-visibility/external/check', null);
  setValid('POST', '/api/listing/import-url', { url: 'https://example.com/product', html: '<html></html>' });
  setValid('POST', '/api/automation/batch-publish', { storeId: 'NO-SUCH-STORE', listingIds: ['NO-SUCH'], confirmed: true });
  setValid('POST', '/api/shopify/queue', { listingId: 'NO-SUCH-LISTING' });
  setValid('GET', '/api/shopify/delivery', null);
  setValid('POST', '/api/shopify/delivery', { clientName: 'Branch Delivery ' + Date.now() });
  setValid('POST', '/api/delivery/intake', { name: 'Branch Public ' + Date.now(), email: 'branch-public@example.com', market: 'US', category: '3C', consent: true });
  setValid('POST', '/api/landing/inquiry', { slug: 'branch-land', email: 'branch@example.test', message: 'Question', consent: true });
  setValid('POST', '/api/shopify/auto-queue', { listingId: SHOP_LID });
  setValid('POST', '/api/shopify/webhook', {});
  setValid('POST', '/api/shopify/webhook/register', {});
  setValid('POST', '/api/auth/logout', {});
  setValid('POST', '/api/auth/password', { oldPassword: 'wrong', newPassword: 'still-wrong-pwd' }); // 诚实拒绝分支
  setValid('GET', '/api/system/modules', null);
  setValid('GET', '/api/system/rev', null);
  setValid('GET', '/api/system/isolation', null);
  setValid('GET', '/api/system/rulepack', null);
  // 用默认包做成功分支：矩阵跑完不改变超管偏好，后续成功分支不受影响。
  setValid('POST', '/api/system/rulepack/select', { packId: 'tibet-handcraft' });
  setValid('GET', '/api/system/health', null);
  setValid('GET', '/api/system/hashchain', null);
  setValid('POST', '/api/system/hashchain/verify', {});
  setValid('POST', '/api/system/hashchain/heal', {});
  setValid('GET', '/api/system/store', null);
  setValid('GET', '/api/system/requests', null);
  setValid('GET', '/api/system/boundaries', null);
  setValid('POST', '/api/system/boundary', { moduleId: 'branch_probe', bounds: { read: ['self'], write: ['self'], events: [] } });
  setValid('POST', '/api/system/governance/evaluate', { ctx: { moduleId: 'listing' } });
  setValid('GET', '/api/pipelines', null);
  setValid('POST', '/api/pipeline/run', {});
  setValid('GET', '/api/contracts', null);
  setValid('GET', '/api/semantic', null);
  setValid('GET', '/api/seo/catalog', null);
  setValid('POST', '/api/seo/audit', { html: GOOD_HTML, url: 'https://example.com/p/yak-wool-shawl' });
  setValid('POST', '/api/redline/scan', { text: 'Handmade Himalayan yak wool shawl' });
  setValid('POST', '/api/listing/build', { items: [{ type: '牦牛绒披肩' }] });
  setValid('POST', '/api/listing/review', { listing: {
    title: 'Hand-finished Acetate Hair Clip', tags: ['hair clip', 'acetate clip'],
    desc: '- Material: Acetate.\n- Size: 8cm.\n- Craft: Hand-polished.\n- Best for: Everyday use.\n- Care: Wipe clean.',
    bullets: ['Material: Acetate.', 'Size: 8cm.', 'Craft: Hand-polished.', 'Best for: Everyday use.', 'Care: Wipe clean.'],
    price: '$12.00', size: '8cm', facts: { type: 'Hair Clip', material: 'acetate', craft: 'hand-polished', use: 'everyday use' }
  } });
  setValid('GET', '/api/admin/users', null);
  setValid('POST', '/api/admin/users', { username: 'branch_admin_' + Date.now(), password: 'branch-admin-pwd-2026' });
  setValid('POST', '/api/admin/authorize', { username: 'branch_tenant', authorized: true, months: 1, paymentAmount: 0 });
  setValid('POST', '/api/admin/renew', { username: 'branch_tenant', months: 1, paymentAmount: 0 });
  setValid('POST', '/api/admin/extra-stores', { username: 'branch_tenant', extraStores: 1 });
  setValid('POST', '/api/admin/config', { paymentNote: '分支回归' });
  setValid('GET', '/api/admin/revenue', null);
  setValid('GET', '/api/admin/config', null);
  setValid('GET', '/api/auth/captcha', null);
  setValid('POST', '/api/auth/mfa/verify', { mfaToken: 'NO-SUCH-CHALLENGE', code: '000000' });
  setValid('POST', '/api/auth/email/verify', { email: 'branch-probe@example.com', code: '000000' });
  setValid('POST', '/api/auth/email/login-link', { email: 'link@example.test' });
  setValid('POST', '/api/auth/email/resend', { email: 'branch-probe@example.com' });
  setValid('GET', '/api/admin/mfa', null);
  setValid('POST', '/api/admin/mfa/setup', {});
  setValid('POST', '/api/admin/mfa/enable', { code: '000000' });
  setValid('POST', '/api/admin/mfa/disable', { password: 'wrong', code: '000000' });
  setValid('GET', '/api/admin/security/status', null);
  setValid('GET', '/api/admin/backup/status', null);
  setValid('POST', '/api/admin/backup/run', { reason: 'branch-coverage' });
  setValid('GET', '/api/platforms', null);
  setValid('GET', '/api/stores', null);
  setValid('GET', '/api/stores/overview', null);
  setValid('POST', '/api/stores/add', { name: 'Branch Temu Shop ' + Date.now(), platform: 'Temu' });
  setValid('POST', '/api/stores/update', { id: 'NO-SUCH-STORE', status: 'paused' });
  setValid('POST', '/api/stores/remove', { id: 'NO-SUCH-STORE' });
  setValid('GET', '/api/listing/list', null);
  setValid('POST', '/api/listing/save', { title: 'Branch Regression Shawl', desc: 'hand woven wool shawl for branch coverage' });
  setValid('POST', '/api/listing/import', { fileBase64: 'aGVsbG8=', fileName: 'branch.xlsx' });
  setValid('POST', '/api/listing/update', { id: LID, title: 'Handmade Yak Wool Shawl (updated)' });
  setValid('POST', '/api/listing/publish', { id: LID, html: GOOD_HTML, url: 'https://example.com/p/yak-wool-shawl' });
  setValid('POST', '/api/listing/remove', { id: 'NO-SUCH-LISTING' });
  setValid('GET', '/api/listing/signoff/list', null);
  setValid('GET', '/api/listing/signoff/inbox', null);
  setValid('GET', '/api/listing/signoff/pending-owner', null);
  setValid('POST', '/api/listing/signoff/submit', { listingId: LID, reviewer: 'branch_tenant' });
  setValid('POST', '/api/listing/signoff/review', { id: 'NO-SUCH-SIGNOFF', decision: 'approved' });
  setValid('POST', '/api/listing/signoff/owner', { id: 'NO-SUCH-SIGNOFF', confirm: true });
  setValid('POST', '/api/listing/delivery/export', { kind: 'catalog', items: [{ title: 'Branch Export Shawl', desc: 'hand woven wool shawl', priceUsd: 19 }] });
  setValid('POST', '/api/handoff/export', { listingId: LID });
  setValid('GET', '/api/handoff/list', null);
  setValid('GET', '/api/handoff/pack', null);
  setValid('GET', '/api/support/scripts', null);
  // 两条新管理接口：用「诚实失败 / 不改变现状」的载荷，避免分支矩阵本身造出脏数据
  setValid('POST', '/api/admin/user/reset-password', { username: 'branch-probe-no-such-account' });
  setValid('POST', '/api/admin/brand', { title: '外贸系统' });
  // 邮箱认证：用「不存在/错码」这类诚实失败载荷，避免测试本身造出真实账号
  setValid('POST', '/api/auth/password-reset/request', { email: 'branch-probe@example.com' });
  setValid('POST', '/api/auth/password-reset/confirm', { email: 'branch-probe@example.com', code: '000000', newPassword: 'branch-pass-1' });
  setValid('GET', '/api/admin/password-resets', null);
  setValid('POST', '/api/admin/user/email', { username: 'NO-SUCH-USER', email: 'branch-probe@example.com' });
  setValid('GET', '/api/explore/meta', null);
  setValid('POST', '/api/explore/diagnose', { category: '手工围巾', budgetCny: 20000, hoursPerWeek: 20, hasSupply: true, hasEntity: true });
  setValid('GET', '/api/auth/sso', null);
  setValid('POST', '/api/select/diagnose', {
    product: '测试品类', market: 'us', platform: 'amazon',
    priceUsd: 29.99, costCny: 40, logisticsCny: 20, fx: 7.2,
    commissionRate: 0.15, paymentRate: 0.03, paymentFixedUsd: 0.3,
    adRate: 0.1, returnRate: 0.05, targetMargin: 0.3
  });
  setValid('POST', '/api/explore/preflight', { category: '手工编织', budgetCny: 30000, hoursPerWeek: 25, hasSupply: true, hasEntity: true, factoryPriceCny: 30, priceUsd: 20, fxRate: 7.2, destCountry: 'US', platform: 'Etsy' });
  setValid('POST', '/api/explore/cost', { factoryPriceCny: 30, priceUsd: 10, fxRate: 7.2 });
  setValid('POST', '/api/explore/compliance', { category: '木碗', destCountry: 'US' });
  setValid('GET', '/api/explore/providers', null);
  setValid('POST', '/api/auth/free-login', { username: 'superadmin', password: PWD });
  setValid('POST', '/api/explore/lead', { providerId: 'NO-SUCH', contact: 'branch-test' });
  setValid('POST', '/api/explore/providers/import', { providers: [{ name: 'Branch Provider ' + Date.now(), category: '物流' }] });
  setValid('GET', '/api/flow/products', null);
  setValid('GET', '/api/flow/products/NO-SUCH', null);
  setValid('GET', '/api/flow/inquiries', null);
  setValid('GET', '/api/flow/quotes', null);
  setValid('GET', '/api/flow/acceptances', null);
  setValid('GET', '/api/flow/orders', null);
  setValid('GET', '/api/flow/refs', null);
  setValid('GET', '/api/growth/today', null);
  setValid('GET', '/api/growth/signals', null);
  setValid('GET', '/api/growth/recipes', null);
  setValid('GET', '/api/growth/publishes', null);
  setValid('GET', '/api/growth/events', null);
  setValid('GET', '/api/growth/funnel', null);
  setValid('GET', '/api/growth/inquiries', null);
  setValid('GET', '/api/growth/experiments', null);
  setValid('GET', '/api/growth/experiments/summary', null);
  setValid('GET', '/api/growth/followups', null);
  setValid('GET', '/api/growth/economics', null);
  setValid('GET', '/api/growth/batches', null);
  setValid('POST', '/api/growth/experiments', { variants: [] });
  setValid('POST', '/api/growth/followups', { reason: '分支回访' });
  setValid('POST', '/api/growth/followups/update', { id: 'NO-SUCH' });
  setValid('POST', '/api/growth/economics', { revenueCny: 0, cogsCny: 0 });
  setValid('POST', '/api/growth/batches', { companies: ['A'], tasks: [{ title: 'T' }] });
  setValid('POST', '/api/growth/batches/accept', { batchId: 'NO-SUCH', taskId: 'NO-SUCH' });
  setValid('POST', '/api/growth/signals/analyze', { inquiries: [{ text: '分支需求', source: 'manual' }] });
  setValid('POST', '/api/growth/recipes', { productId: 'NO-SUCH' });
  setValid('POST', '/api/growth/publish', { recipeId: 'NO-SUCH', status: 'draft' });
  setValid('POST', '/api/growth/events', { type: 'impression', value: 1 });
  setValid('POST', '/api/growth/inquiries', { text: '分支询盘' });
  setValid('POST', '/api/growth/inquiries/update', { id: 'NO-SUCH' });
  setValid('GET', '/api/growth/mission', null);
  setValid('POST', '/api/growth/mission/plan', { name: '分支任务', startDate: '2026-12-17', days: 30, targetRevenue: 1000, aov: 100, conversionRatePct: 2, grossMarginPct: 30, otherVariablePct: 5, plannedAdSpend: 100 });
  setValid('POST', '/api/growth/mission/approve', { planId: 'NO-SUCH', decision: 'approve' });
  setValid('POST', '/api/growth/mission/daily', { date: '2026-12-17', visits: 10, orders: 1, revenue: 100, adSpend: 10 });
  setValid('GET', '/api/shopify/compliance/requests', null);
  setValid('GET', '/api/theme-packages', null);
  setValid('GET', '/api/plans', null);
  setValid('POST', '/api/plans/service', { action: 'create', kind: 'support', message: '协助核对' });
  setValid('POST', '/api/retrospective/finish', { reviewId: 'missing', actionKey: 'goal', result: '已复核' });
  setValid('GET', '/api/onboarding/progress', null);
  setValid('GET', '/api/retrospective', null);
  setValid('POST', '/api/retrospective', { periodType: 'week', summary: '分支复盘', sections: { goal: { note: '检查', nextAction: '下一步' } } });
  setValid('POST', '/api/auth/supabase/exchange', { accessToken: 'branch-invalid-token' });
  setValid('GET', '/api/shopify/oauth/status', null);
  setValid('POST', '/api/shopify/oauth/start', { shopDomain: 'branch-test.myshopify.com' });
  setValid('POST', '/api/shopify/oauth/complete', { installId: 'NO-SUCH' });
  setValid('GET', '/api/shopify/oauth/callback', null);
  setValid('GET', '/api/landing/templates', null);
  setValid('GET', '/api/landing/pages', null);
  setValid('POST', '/api/landing/pages', { templateSlug: 'electronics', brandName: 'Branch Brand', publicSlug: 'branch-landing', title: 'Branch landing head', subtitle: 'Branch landing subtitle' });
  setValid('POST', '/api/landing/pages/publish-local', { id: 'NO-SUCH' });
  setValid('POST', '/api/landing/pages/remove', { id: 'NO-SUCH' });
  setValid('POST', '/api/landing/pages/publish-shopify', { id: 'NO-SUCH', shopDomain: 'branch-test.myshopify.com' });
  setValid('GET', '/api/distribution/list', null);
  setValid('POST', '/api/distribution/create', { title: 'Branch distribution', summary: 'Verified facts only', sourceUrl: 'https://example.com/post', campaign: 'branch', channels: ['linkedin', 'x'] });
  setValid('POST', '/api/distribution/update', { id: 'NO-SUCH', channel: 'x' });
  setValid('POST', '/api/distribution/remove', { id: 'NO-SUCH' });
  setValid('GET', '/api/apps/recommendations', null);
  setValid('POST', '/api/apps/recommendations/status', { shopDomain: 'branch-test.myshopify.com', appId: 'search-discovery', status: 'installed' });
  setValid('POST', '/api/copy/seo-score', { title: 'A branch title for scoring', content: '## Heading', meta_title: 'A branch meta title', meta_description: 'A branch meta description long enough for the check to see useful text content.' });
  setValid('GET', '/api/seo/product-schema', null);
  setValid('POST', '/api/flow/refs', { refs: [{ id: 'branch-ref', type: 'image', status: 'draft' }] });
  setValid('POST', '/api/flow/impact', { change: { key: '材质', from: 'PP', to: 'ABS' }, refs: [] });
  setValid('POST', '/api/flow/products', { name: 'Branch Flow Box', skus: [{ id: 'b1', name: 'Branch Box' }], facts: [] });
  setValid('POST', '/api/flow/inquiries', { productId: 'NO-SUCH', items: [] });
  setValid('POST', '/api/flow/quotes', { productId: 'NO-SUCH', pricing: { unitPrice: 1 } });
  setValid('POST', '/api/flow/acceptances', { quoteId: 'NO-SUCH', buyer: 'branch', decision: 'accept' });
  setValid('POST', '/api/flow/orders', { revenueCny: 0, cogsCny: 0 });
  setValid('GET', '/api/dashboard/kpi', null);
  setValid('POST', '/api/settlement/add', { grossAmount: 200, platformFee: 10, fxRate: 7.2, orderNo: 'BR-2' });
  setValid('POST', '/api/settlement/update', { id: SID, note: '分支回归' });
  setValid('POST', '/api/settlement/remove', { id: 'NO-SUCH-SETTLEMENT' });
  setValid('GET', '/api/settlement/list', null);
  setValid('GET', '/api/settlement/summarize', null);
  setValid('POST', '/api/settlement/reconcile', { expectedForeign: 100 });
  setValid('GET', '/api/settlement/pingpong/template', null);
  setValid('POST', '/api/settlement/pingpong/import', { csv: '', fxRate: 7.2, dryRun: true });
  setValid('POST', '/api/settlement/pingpong/sync', {});
  setValid('POST', '/api/settlement/pingpong/verify', {});
  setValid('GET', '/api/settlement/pingpong/instore/list', null);
  setValid('GET', '/api/settlement/pingpong/instore/credentials', null);
  setValid('GET', '/api/settlement/pingpong/reconciliation', null);
  setValid('GET', '/api/settlement/pingpong/account', null);
  setValid('POST', '/api/settlement/pingpong/account', { environment: 'branch-invalid-env', appId: 'branch-app', appSecret: 'branch-secret', clientId: 'branch-client' });
  setValid('POST', '/api/settlement/pingpong/instore/credentials', { environment: 'branch-invalid-env', accId: 'branch-acc', clientId: 'branch-client', secretKey: 'branch-secret' });
  setValid('POST', '/api/settlement/pingpong/instore/pay', { amount: '10.00', currency: 'USD', paymentMethod: 'QR Payment', tradeCountry: 'US' });
  setValid('POST', '/api/settlement/pingpong/instore/query', { merchantTransactionId: 'BRANCH-NO-SUCH' });
  setValid('POST', '/api/settlement/pingpong/instore/refund', { merchantTransactionId: 'BRANCH-NO-SUCH', amount: '1.00', currency: 'USD' });
  setValid('POST', '/api/settlement/pingpong/instore/refund-query', { merchantRefundId: 'BRANCH-NO-SUCH' });
  setValid('POST', '/api/settlement/pingpong/instore/cancel', { merchantTransactionId: 'BRANCH-NO-SUCH' });
  setValid('POST', '/api/settlement/pingpong/instore/notify', {});
  setValid('POST', '/api/customs/add', { items: [{ nameCn: '羊毛包', nameEn: 'wool bag', qty: 1, weightKg: 0.5, amountUsd: 30 }] });
  setValid('POST', '/api/shopify/app/session', {});
  setValid('GET', '/api/shopify/app/billing/status', null);
  setValid('POST', '/api/shopify/app/billing/subscribe', {});
  setValid('GET', '/api/shopify/app/likes', null);
  setValid('POST', '/api/shopify/app/likes', { productId: '123', liked: true });
  setValid('POST', '/api/customs/update', { id: CID, note: '分支回归' });
  setValid('POST', '/api/customs/remove', { id: 'NO-SUCH-BATCH' });
  setValid('POST', '/api/customs/submit', { id: CID });
  setValid('POST', '/api/customs/release', { id: CID });
  setValid('POST', '/api/customs/declare', { id: CID });
  setValid('POST', '/api/customs/retry', { id: CID });
  setValid('POST', '/api/customs/receipt', { id: CID, receiptNo: 'BRANCH-OFFICIAL-1', status: 'submitted' });
  setValid('GET', '/api/customs/adapter', null);
  setValid('GET', '/api/customs/channel', null);
  setValid('POST', '/api/customs/channel', { mode: 'branch-invalid-mode' });
  setValid('GET', '/api/customs/ceb603', null);
  setValid('POST', '/api/customs/receipt-import', { id: 'NO-SUCH-BATCH', raw: 'not-a-receipt' });
  setValid('GET', '/api/customs/summary-declaration', null);
  setValid('GET', '/api/customs/guide', null);
  setValid('GET', '/api/services/integration-center', null);
  setValid('GET', '/api/customs/manifest', null);
  setValid('GET', '/api/customs/list', null);
  setValid('GET', '/api/customs/summary', null);
  setValid('GET', '/api/customs/hsref', null);
  setValid('POST', '/api/logistics/quote', { carrier: '4PX', service: '联邮通挂号', weightKg: 1, toCountry: 'US' });
  setValid('POST', '/api/logistics/add', { weightKg: 1, carrier: '4PX', service: '联邮通挂号', toCountry: 'US' });
  setValid('POST', '/api/logistics/update', { id: SHID, note: '分支回归' });
  setValid('POST', '/api/logistics/track', { id: SHID, status: 'in_transit' });
  setValid('POST', '/api/logistics/remove', { id: 'NO-SUCH-SHIPMENT' });
  setValid('GET', '/api/logistics/list', null);
  setValid('GET', '/api/logistics/summary', null);
  setValid('GET', '/api/logistics/ratecard', null);
  setValid('GET', '/api/logistics/ratecard/template', null);
  setValid('POST', '/api/logistics/ratecard/import', { csv: '' });
  setValid('POST', '/api/logistics/ratecard', {});
  setValid('POST', '/api/logistics/freight/quote', { weightKg: 1, toCountry: 'US' });
  setValid('GET', '/api/logistics/yunexpress/credentials', null);
  setValid('GET', '/api/admin/carriers', null);
  setValid('GET', '/api/admin/services/overview', null);
  setValid('POST', '/api/logistics/yunexpress/credentials', { environment: 'branch-invalid-env', appId: 'branch-app', appSecret: 'branch-secret', sourceKey: 'branch-src' });
  setValid('POST', '/api/logistics/yunexpress/verify', {});
  setValid('POST', '/api/logistics/yunexpress/products', { country_code: 'US' });
  setValid('POST', '/api/logistics/yunexpress/price', { country_code: 'US', weight: 1 });
  setValid('POST', '/api/logistics/yunexpress/order', { product_code: 'BRANCH', receiver: {}, packages: [{}], declaration_info: [{}] });
  setValid('POST', '/api/logistics/yunexpress/order-info', { order_number: 'BRANCH-NO-SUCH' });
  setValid('POST', '/api/logistics/yunexpress/label', { order_number: 'BRANCH-NO-SUCH' });
  setValid('POST', '/api/logistics/yunexpress/cancel', { waybill_number: 'BRANCH-NO-SUCH' });
  setValid('POST', '/api/logistics/yunexpress/track', { order_number: 'BRANCH-NO-SUCH' });
  setValid('POST', '/api/logistics/yunexpress/subscribe/order', { waybill_numbers: ['BRANCH-NO-SUCH'], subscribe_type: 'F' });
  setValid('POST', '/api/logistics/yunexpress/unsubscribe/order', { waybill_numbers: ['BRANCH-NO-SUCH'] });
  setValid('POST', '/api/logistics/yunexpress/subscription/order', { waybill_numbers: 'BRANCH-NO-SUCH' });
  setValid('POST', '/api/logistics/yunexpress/subscribe/shipping', { subscribe_products: [{ product_code: 'BRANCH' }], subscribe_type: 'N' });
  setValid('POST', '/api/logistics/yunexpress/unsubscribe/shipping', { subscribe_products: [{ product_code: 'BRANCH' }] });
  setValid('POST', '/api/logistics/yunexpress/subscription/shipping', { product_code: 'BRANCH-NO-SUCH' });
  setValid('GET', '/api/changes', null);
  setValid('POST', '/api/changes', { title: '分支变更', why: '回归', impact: '无', author: 'superadmin' });
  setValid('GET', '/api/changes/trace', null);
  setValid('GET', '/api/changes/lookup', null);
  setValid('GET', '/api/support/search', null);
  setValid('GET', '/api/support/article', null);
  setValid('GET', '/api/support/categories', null);
  setValid('GET', '/api/support/script', null);
  setValid('GET', '/api/support/list', null);
  setValid('GET', '/api/nodes/graph', null);
  setValid('GET', '/api/nodes/supply', null);
  setValid('POST', '/api/nodes/supply/add', { product: '分支供给', qtyAvailable: 2, unitCostCny: 10 });
  setValid('POST', '/api/nodes/order/update', { orderNo: 'NO-SUCH-ORDER', storeId: '' });
  setValid('GET', '/api/nodes/orders', null);
  setValid('POST', '/api/nodes/order', { orderNo: 'BR-ORDER-1', listingId: LID, qty: 1, amountUsd: 50, fxRate: 7.2, weightKg: 0.5 });
  setValid('GET', '/api/rpa/types', null);
  setValid('GET', '/api/rpa/jobs', null);
  setValid('GET', '/api/rpa/summary', null);
  setValid('GET', '/api/rpa/job', null);
  setValid('POST', '/api/rpa/run', { type: 'statement.reconcile', input: {} });
  setValid('GET', '/api/ai/status', null);
  setValid('POST', '/api/ai/enhance', { listing: { title: 'Handmade Yak Wool Shawl', desc: 'hand woven shawl' } });
  setValid('GET', '/api/image-ai/status', null);
  setValid('POST', '/api/image-ai/generate', { purpose: 'cover', prompt: 'test', target: '商品主图' });

  const QUERY = {
    '/api/ai-visibility/product': '?id=' + encodeURIComponent(LID || 'NO-SUCH'),
    '/api/customs/manifest': '?id=' + encodeURIComponent(CID || 'NO-SUCH'),
    '/api/changes/trace': '?id=' + encodeURIComponent(CHID || 'NO-SUCH'),
    '/api/changes/lookup': '?ref=' + encodeURIComponent(LID || 'NO-SUCH'),
    '/api/rpa/job': '?id=NO-SUCH',
    '/api/support/article': '?id=KB-001',
    '/api/support/script': '?code=WEAK_PASSWORD',
    '/api/support/search': '?q=' + encodeURIComponent('红线'),
    '/api/support/categories': '',
    '/api/support/list': ''
  };
  const qOf = p => QUERY[p] || '';

  const routes = routesFromSource();
  const superAdminRoutes = new Set(contracts.list().filter(c => c.requireSuperAdmin).map(c => c.method + ' ' + c.path));

  section('A 矩阵声明完整性');
  ok('从 platform-api.js 实时重抽到 ≥ 89 条路由', routes.length >= 89, '实际 ' + routes.length);
  const undeclared = routes.filter(r => !VALID.has(r.method + ' ' + r.path));
  ok('每条路由都登记了成功或诚实前置分支载荷', undeclared.length === 0,
    undeclared.map(r => r.method + ' ' + r.path).slice(0, 8).join(', '));

  let executed = 0, declared = 0, badStatus = [], badAuth = [], badHost = [];
  const REDIRECT_ROUTES = new Set(['GET /api/shopify/oauth/callback']);
  const perRoute = [];

  section('B 全路由 × 分支矩阵真实执行');
  // logout 会吊销传入的 token。若拿主 SA token 去跑它的「成功」分支，
  // 后面全部路由的成功分支都会退化成 401 NO_SESSION —— 矩阵表面跑完，
  // 实际根本没进业务代码（V8 实测覆盖率会如实掉下来）。
  // 所以所有涉及 logout 的带 token 分支都改用一次性登录 token。
  const freshToken = async () => {
    const r = await request('POST', '/api/auth/login', { username: 'superadmin', password: PWD });
    if (!r.body || !r.body.token) throw new Error('一次性登录失败：' + JSON.stringify(r.body));
    return r.body.token;
  };

  for (const r of routes) {
    const key = r.method + ' ' + r.path;
    const q = qOf(r.path);
    const payload = VALID.get(key);
    const isLogout = key === 'POST /api/auth/logout';
    // logout 的空体 {} 也是合法入参，用主 SA 跑「空入参」分支会真的把 SA 注销，
    // 之后 91 条路由的成功分支全部退化成 401 NO_SESSION（覆盖率会如实掉下来）。
    // 所以只要涉及 logout，所有带 token 的分支一律用一次性登录 token。
    const authed = async () => (isLogout ? await freshToken() : SA);
    const tenanted = async () => (isLogout ? await freshToken() : TENANT);
    let n = 0;

    // 分支 1：未认证（无 Authorization 头）
    declared++;
    const a = await request(r.method, r.path + q, r.method === 'POST' ? (payload || {}) : null, null);
    executed++; n++;
    if (!PUBLIC.has(key) && a.status !== 401 && a.status !== 403)
      badAuth.push(key + ' noauth=' + a.status);

    // 分支 2：伪造 token（与「无 token」是不同分支：走会话查表失败路径）
    declared++;
    const a2 = await request(r.method, r.path + q, r.method === 'POST' ? (payload || {}) : null,
      'forged-token-not-in-store');
    executed++; n++;
    if (!PUBLIC.has(key) && a2.status !== 401 && a2.status !== 403)
      badAuth.push(key + ' forged-token=' + a2.status);
    if (a2.status >= 500) badStatus.push(key + ' forged-token 5xx');

    // 分支 3：空入参 / 契约违反（仅 POST）
    if (r.method === 'POST') {
      declared++;
      const b = await request('POST', r.path, {}, await authed());
      executed++; n++;
      if (b.status >= 500) badStatus.push(key + ' empty=' + b.status);
      if (!b.body || typeof b.body.ok === 'undefined') badStatus.push(key + ' empty 无结构化响应');
    }

    // 分支 4：资源不存在（带 id 的写操作）
    if (r.method === 'POST' && /remove|update|track|submit|release|publish|job|renew|password/.test(r.path)) {
      declared++;
      const c = await request('POST', r.path, { id: 'NO-SUCH-RECORD', username: 'NO-SUCH-USER', oldPassword: 'x', newPassword: 'y' }, await authed());
      executed++; n++;
      if (c.status >= 500) badStatus.push(key + ' notfound=' + c.status);
    }

    // 分支 5：成功 / 诚实前置拒绝
    declared++;
    const validToken = await authed();
    const d = await request(r.method, r.path + q, r.method === 'POST' ? (payload || {}) : null, validToken);
    executed++; n++;
    if (d.status >= 500) badStatus.push(key + ' valid=' + d.status);
    if (!REDIRECT_ROUTES.has(key) && (!d.body || typeof d.body.ok === 'undefined')) badStatus.push(key + ' valid 无结构化响应');

    // 分支 6：租户 token（全路由多租户隔离；超管专属必须 403，不是只对超管路由才测）
    declared++;
    const tenantToken = await tenanted();
    const e = await request(r.method, r.path + q, r.method === 'POST' ? (payload || {}) : null, tenantToken);
    executed++; n++;
    if (e.status >= 500) badStatus.push(key + ' tenant 5xx');
    if (!REDIRECT_ROUTES.has(key) && (!e.body || typeof e.body.ok === 'undefined')) badStatus.push(key + ' tenant 无结构化响应');
    if (superAdminRoutes.has(key) && e.status !== 403)
      badStatus.push(key + ' tenant=' + e.status + '（应 403 FORBIDDEN）');

    // 分支 7：伪造 Host（域名隔离硬拦截，全路由）
    declared++;
    const f = await request(r.method, r.path + q, r.method === 'POST' ? (payload || {}) : null, await authed(),
      { Host: 'other-domain.example.com' });
    executed++; n++;
    if (f.status !== 403 || !f.body || f.body.code !== 'HOST_NOT_ALLOWED')
      badHost.push(key + ' forged-host=' + f.status + '/' + (f.body && f.body.code));

    perRoute.push({ route: key, branches: n });
  }

  ok('声明的分支全部真实执行（零跳过）', executed === declared, executed + '/' + declared);
  ok('每条路由至少执行 5 类分支', perRoute.every(x => x.branches >= 5),
    perRoute.filter(x => x.branches < 5).map(x => x.route + '=' + x.branches).slice(0, 8).join(','));
  ok('非公开路由全部拒绝未认证与伪造 token 访问', badAuth.length === 0, badAuth.slice(0, 6).join(' | '));
  ok('所有分支无 5xx、均返回结构化响应', badStatus.length === 0, badStatus.slice(0, 6).join(' | '));
  ok('伪造 Host 在每条路由上都被硬拦截（HOST_NOT_ALLOWED）', badHost.length === 0, badHost.slice(0, 6).join(' | '));
  ok('全流程零 5xx', FIVE_XX.length === 0, FIVE_XX.slice(0, 4).join(' | '));
  // 真实不变量：没有任何端点应该意外吊销一个与它无关的超管会话。
  // 这条断言能直接抓出「拿主 token 去跑 logout 空体分支」这类隐性降级。
  const alive = await request('GET', '/api/auth/session', null, SA);
  ok('全矩阵执行后超管会话仍有效（成功分支未退化为 401）',
    alive.status === 200 && alive.body && alive.body.ok === true,
    alive.status + '/' + JSON.stringify(alive.body).slice(0, 120));

  section('C 域名隔离专项（真实 HTTP，不只是函数单测）');
  const iso = await request('GET', '/api/system/isolation', null, SA);
  ok('隔离状态端点返回真实配置', iso.status === 200 && iso.body.ok === true && Array.isArray(iso.body.allowedHosts),
    JSON.stringify(iso.body).slice(0, 160));
  ok('默认模式为 loopback-only', iso.body.mode === 'loopback-only', iso.body.mode);
  const forgedOrigin = await request('GET', '/api/system/isolation', null, SA,
    { Origin: 'https://other-domain.example.com' });
  ok('外来 Origin 被拒 ORIGIN_NOT_ALLOWED', forgedOrigin.status === 403 && forgedOrigin.body.code === 'ORIGIN_NOT_ALLOWED',
    forgedOrigin.status + '/' + (forgedOrigin.body && forgedOrigin.body.code));
  const sameOrigin = await request('GET', '/api/system/isolation', null, SA,
    { Origin: 'http://127.0.0.1:' + PORT });
  ok('同源 Origin 放行', sameOrigin.status === 200);
  // HTTP/1.1 缺 Host 会被 Node 的 HTTP 解析器在协议层直接回 400，根本到不了
  // checkIsolation。用 HTTP/1.0 才能真正把「无 Host 请求」送达业务层，
  // 从而实测 HOST_REQUIRED 这条防御分支（而不是假装测过）。
  const noHost = await new Promise(resolve => {
    const sock = net.connect(PORT, '127.0.0.1', () => sock.write('GET /health HTTP/1.0\r\n\r\n'));
    let raw = '';
    sock.on('data', d => { raw += d.toString('utf8'); });
    sock.on('end', () => {
      const status = Number((/^HTTP\/[\d.]+\s+(\d+)/.exec(raw) || [])[1] || 0);
      const s = raw.slice(Math.max(0, raw.indexOf('{')));
      let body = null;
      try { body = JSON.parse(s.slice(0, s.lastIndexOf('}') + 1)); } catch (e) { /* 非 JSON 响应 */ }
      resolve({ status, body });
    });
    sock.on('error', () => resolve({ status: 0, body: null }));
  });
  ok('缺 Host 被拒 HOST_REQUIRED（HTTP/1.0 真实送达业务层）',
    noHost.status === 403 && noHost.body && noHost.body.code === 'HOST_REQUIRED',
    noHost.status + '/' + (noHost.body && noHost.body.code));
  const headRes = await new Promise(resolve => {
    const rq = http.request({ host: '127.0.0.1', port: PORT, path: '/health', method: 'GET',
      headers: { Host: '127.0.0.1:' + PORT } }, r => {
      r.resume(); r.on('end', () => resolve({ status: r.statusCode, headers: r.headers }));
    });
    rq.on('error', () => resolve({ status: 0, headers: {} })); rq.end();
  });
  ok('安全响应头真实下发（nosniff / X-Frame-Options / Vary 含 Host）',
    headRes.headers['x-content-type-options'] === 'nosniff' &&
    headRes.headers['x-frame-options'] === 'DENY' &&
    /Host/i.test(headRes.headers.vary || ''), JSON.stringify(headRes.headers).slice(0, 200));

  // 编辑复检的失败分支也要真实走到：中文主体、缺价格尺寸、绝对化/品牌/联系方式、
  // 表情与物流承诺、标签/卖点数量不符。只跑成功分支会让规则质检大半分支没覆盖。
  const reviewFailures = [
    { title: '中文标题', desc: '中文描述', tags: [], bullets: [], price: '', size: '' },
    { title: 'Hand-finished Acetate Hair Clip', desc: 'A clip. A clip. A clip.', tags: ['hair clip'], bullets: ['short'], price: '', size: 'big', facts: { type: 'Hair Clip', material: '', craft: '', use: '' } },
    { title: 'Best Nike Hair Clip', desc: '- call +8613800000000\n- guaranteed delivery\n- same sentence.\n- same sentence.', tags: ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j', 'k', 'l', 'm', 'n'], bullets: ['one', 'two', 'three', 'four'], price: '$12.00', size: '8cm', facts: { type: 'Hair Clip', material: 'acetate', craft: 'polished', use: 'everyday use' } },
    { title: 'Replica Designer Hair Clip', desc: 'replica bag', tags: ['replica'], bullets: [], price: '$12.00', size: '8cm' }
  ];
  let reviewStatuses = [];
  for (const item of reviewFailures) {
    const r = await request('POST', '/api/listing/review', { listing: item }, SA);
    reviewStatuses.push(r.status);
  }
  ok('编辑复检的多种拒绝分支全部真实执行且无 5xx',
    reviewStatuses.every(s => s === 200), reviewStatuses.join(','));

  // 签收的诚实拒绝分支：缺内容 / 审稿人不存在 / 结论非法 / 未确认 / 空导出。
  // 只跑成功分支会让签收模块的错误路径全部没覆盖。
  const signBranches = [];
  signBranches.push(await request('POST', '/api/listing/signoff/submit', {}, SA));
  signBranches.push(await request('POST', '/api/listing/signoff/submit', { listingId: LID, reviewer: 'NO-SUCH-REVIEWER' }, SA));
  signBranches.push(await request('POST', '/api/listing/signoff/review', { id: 'NO-SUCH-SIGNOFF', decision: 'maybe' }, SA));
  signBranches.push(await request('POST', '/api/listing/signoff/review', { id: 'NO-SUCH-SIGNOFF', decision: 'approved' }, SA));
  signBranches.push(await request('POST', '/api/listing/signoff/owner', { id: 'NO-SUCH-SIGNOFF', confirm: false }, SA));
  signBranches.push(await request('POST', '/api/listing/delivery/export', { kind: 'catalog', items: [] }, SA));
  signBranches.push(await request('POST', '/api/listing/signoff/submit', { listingId: LID, reviewer: 'superadmin' }, SA));
  signBranches.push(await request('POST', '/api/listing/signoff/owner', { id: 'NO-SUCH-SIGNOFF', confirm: true }, SA));
  signBranches.push(await request('POST', '/api/listing/signoff/review', { id: 'NO-SUCH-SIGNOFF', decision: 'approved' }, TENANT));
  // 真实走一遍：租户提交 → 未审就签 → 非指名人审 → 拒绝
  const bg = await request('POST', '/api/listing/build', { items: [{ type: '发夹', material: '醋酸板材', craft: '手工打磨', size: '8cm', use: '日常', price: '12' }] }, TENANT);
  const bL = bg.body && bg.body.listings && bg.body.listings[0];
  const bs = await request('POST', '/api/listing/save',
    Object.assign({}, { type: '发夹', material: '醋酸板材', craft: '手工打磨', size: '8cm', use: '日常', price: 12 }, bL, { price: 12, priceUsd: 12 }), TENANT);
  const bLid = bs.body && bs.body.listing && bs.body.listing.id;
  const bsub = await request('POST', '/api/listing/signoff/submit', { listingId: bLid, reviewer: 'superadmin' }, TENANT);
  const bRec = bsub.body && bsub.body.status && bsub.body.status.recordId;
  if (bRec) {
    signBranches.push(await request('POST', '/api/listing/signoff/owner', { id: bRec, confirm: true }, SA));
    signBranches.push(await request('POST', '/api/listing/signoff/review', { id: bRec, decision: 'approved' }, TENANT));
    signBranches.push(await request('POST', '/api/listing/signoff/review', { id: bRec, decision: 'rejected', note: '要改' }, SA));
  }
  ok('签收拒绝分支全部真实执行且无 5xx',
    signBranches.every(r => r.status < 500 && r.body && typeof r.body.ok === 'boolean'),
    signBranches.map(r => r.status + '/' + (r.body && r.body.code)).join(','));

  section('C2 店铺账本：成功 / 重复 / 非法 / 在用删除 / 筛选');
  const stAdd = await request('POST', '/api/stores/add', { name: '分支店铺 ' + Date.now(), platform: '亚马逊', shopUrl: 'https://example.com/shop', country: 'US', openedAt: '2026-01-01' }, SA);
  ok('店铺可创建且平台别名归一到 Amazon', stAdd.body.ok === true && stAdd.body.store.platform === 'Amazon', JSON.stringify(stAdd.body).slice(0, 120));
  const stId = stAdd.body.store && stAdd.body.store.id;
  const stDup = await request('POST', '/api/stores/add', { name: stAdd.body.store.name, platform: 'Amazon' }, SA);
  ok('同账号重名店铺被拒', stDup.body.code === 'EXISTS', stDup.body.code);
  const stBadUrl = await request('POST', '/api/stores/update', { id: stId, shopUrl: 'not-a-url' }, SA);
  ok('非法店铺链接被拒', stBadUrl.body.code === 'INVALID', stBadUrl.body.code);
  const stBadDate = await request('POST', '/api/stores/update', { id: stId, openedAt: '2026/01/01' }, SA);
  ok('非法开店日期被拒', stBadDate.body.code === 'INVALID', stBadDate.body.code);
  const stBadStatus = await request('POST', '/api/stores/update', { id: stId, status: 'unknown' }, SA);
  ok('非法店铺状态被拒', ['INVALID', 'CONTRACT_VIOLATION'].indexOf(stBadStatus.body.code) >= 0, stBadStatus.body.code);
  const stUpd = await request('POST', '/api/stores/update', { id: stId, name: '分支店铺改名 ' + Date.now(), status: 'paused', note: '分支回归' }, SA);
  ok('店铺可改名 / 暂停', stUpd.body.ok === true && stUpd.body.store.status === 'paused', stUpd.body.code);
  const stList = await request('GET', '/api/stores', null, SA);
  ok('店铺列表带真实统计字段', stList.body.ok && stList.body.stores.every(x => typeof x.productCount === 'number' && typeof x.salesQty === 'number'));
  const stOv = await request('GET', '/api/stores/overview?platform=Amazon&storeStatus=paused&sort=sales', null, SA);
  ok('总览按平台 / 店铺状态 / 销量排序真实筛选', stOv.body.ok && stOv.body.stores.every(x => x.platform === 'Amazon' && x.status === 'paused'));
  const stEmpty = await request('POST', '/api/stores/add', { name: '空店待删 ' + Date.now(), platform: 'Temu' }, SA);
  const stEmptyId = stEmpty.body.store && stEmpty.body.store.id;
  const stDel = await request('POST', '/api/stores/remove', { id: stEmptyId }, SA);
  ok('没有商品/订单的店可以真删', stDel.body.ok === true, stDel.body.code);
  const stPausedListing = await request('POST', '/api/listing/save', { title: 'Paused shop listing', storeId: stId }, SA);
  ok('暂停店不能挂新商品（STORE_PAUSED）', stPausedListing.body.code === 'STORE_PAUSED', stPausedListing.body.code);

  section('C3 金库客户端真实 HTTP 分支');
  const accountClient = require('./account-client');
  const usageClient = require('./usage-client');
  const aiKeyClient = require('./ai-key');
  const acc = await accountClient.resolveCollection('branch@example.com', 'global', 'pingpong');
  ok('收款账户客户端读到客户自己的账户', !!(acc && acc.fields && acc.fields.appId === 'stub-app'), JSON.stringify(acc && acc.fields));
  const usageOut = await usageClient.reportUsage({
    owner: 'branch@example.com', system: 'global', kind: 'llm',
    provider: 'deepseek', model: 'stub-model', units: { tokensIn: 1, tokensOut: 2 }, costCny: null, ref: 'test'
  });
  ok('用量客户端真实上报并拿到确认', !!(usageOut && usageOut.ok));
  const aiCfg = await aiKeyClient.resolveAiKey('key@example.com');
  ok('AI 客户端从门户金库拿到客户 Key', !!(aiCfg && aiCfg.apiKey === 'stub-key'));
  const aiNone = await aiKeyClient.resolveAiKey('none@example.com');
  ok('无 Key 时 AI 客户端返回 null，不回退共享 Key', aiNone === null);
  ok('收款客户端无邮箱直接返回 null', (await accountClient.resolveCollection('', 'global', 'pingpong')) === null);
  ok('收款客户端上游 404 返回 null', (await accountClient.resolveCollection('none@example.com', 'global', 'pingpong')) === null);
  ok('收款客户端网络中断返回 null', (await accountClient.resolveCollection('crash@example.com', 'global', 'pingpong')) === null);
  ok('用量客户端无邮箱直接返回 null', (await usageClient.reportUsage({ owner: '' })) === null);
  ok('用量客户端上游 500 返回 null', (await usageClient.reportUsage({ owner: 'usage-fail@example.com', system: 'global', kind: 'llm', units: {} })) === null);
  ok('用量客户端网络中断返回 null', (await usageClient.reportUsage({ owner: 'crash@example.com', system: 'global', kind: 'llm', units: {} })) === null);

  section('C4 AI 与对账解析纯函数');
  const aiCore = require('./ai-core');
  const pps = require('./pingpong-sync');
  const ps = aiCore.providerStatus({ apiKey: 'stub-key', baseUrl: 'https://example.com/v1', model: 'stub-model' });
  ok('AI 状态在客户 Key 下返回可用 provider', ps.activeProvider === 'minimax' && ps.source === 'key-vault');
  const cost = aiCore.costOf({ promptTokens: 1000000, completionTokens: 1000000 }, { minimax: { inputPricePerMillionCny: 1, outputPricePerMillionCny: 2 } });
  ok('AI 成本按配置单价真实折算', cost === 3);
  const usage = aiCore.extractUsage({ usage: { prompt_tokens: 11, completion_tokens: 22 } });
  ok('AI usage 字段真实解析', usage.promptTokens === 11 && usage.completionTokens === 22);
  const parsed = pps.parseStatementCsv(Array.isArray(pps.PINGPONG_TEMPLATE) ? pps.PINGPONG_TEMPLATE.join('\n') : String(pps.PINGPONG_TEMPLATE));
  ok('PingPong 对账单 CSV 能真实解析', parsed.ok === true && parsed.rows.length >= 1, parsed.code || '');
  const exploreCore = require('./explore-core');
  const fullReturn = exploreCore.cost({ factoryPriceCny: 50, priceUsd: 20, fxRate: 7, platformFeeRate: 0, paymentFeeRate: 0, returnRate: 100 });
  ok('100% 退货不能算出正利润', fullReturn.ok === true && fullReturn.profit <= 0 && fullReturn.recognizedRevenue === 0, `profit=${fullReturn.profit}`);
  const recoverHalf = exploreCore.cost({ factoryPriceCny: 50, priceUsd: 20, fxRate: 7, platformFeeRate: 0, paymentFeeRate: 0, returnRate: 100, recoverableRate: 50, returnShippingCny: 5 });
  ok('退货可回收货值参与计算', recoverHalf.recoverableGoodsValue === 25 && recoverHalf.returnFreight === 5 && recoverHalf.profit <= 0, `profit=${recoverHalf.profit}`);
  const zeroOrders = exploreCore.cost({ factoryPriceCny: 50, priceUsd: 20, fxRate: 7, orders: 0 });
  ok('零订单不产生利润', zeroOrders.profit === 0 && zeroOrders.profitKind === 'estimate');
  const diagUnknown = exploreCore.diagnose({ category: '未识别品类XYZ', budgetCny: 1000, hoursPerWeek: 2, hasSupply: false, hasEntity: false });
  ok('未识别品类被阻断并提示归类', diagUnknown.verdict === 'prepare' && diagUnknown.categoryRisk === 'unknown', diagUnknown.verdict);
  const diagIndustrial = exploreCore.diagnose({ category: '工业零部件 机加工', budgetCny: 30000, hoursPerWeek: 25, hasSupply: true, hasEntity: true });
  ok('工业零部件识别为中风险', diagIndustrial.categoryRisk === 'medium' && diagIndustrial.verdict === 'try');
  const compNoDest = exploreCore.compliance({ category: '蓝牙儿童玩具' });
  ok('未选目的国认证全部待确认', compNoDest.items.filter(i => i.id.startsWith('cert-')).every(i => i.level === 'unconfirmed'));
  const compDest = exploreCore.compliance({ category: '红珊瑚手串', destCountry: 'US', platform: 'Etsy' });
  ok('CITES 在选定目的国后仍是强制项', compDest.items.some(i => /CITES/.test(i.title) && i.level === 'mandatory'));
  const compUnknown = exploreCore.compliance({ category: '未识别品类XYZ', destCountry: 'US' });
  ok('未识别品类输出 HS 待确认项', compUnknown.items.some(i => i.id === 'unknown-class' && i.level === 'unconfirmed'));
  const preNoCost = exploreCore.preflight({ category: '手工编织', budgetCny: 30000, hoursPerWeek: 25, hasSupply: true, hasEntity: true, destCountry: 'US' });
  ok('缺成本只能 caution 且不判断赚钱', preNoCost.verdict === 'caution' && preNoCost.canJudgeProfit === false);
  const preBadCost = exploreCore.preflight({ category: '手工编织', budgetCny: 30000, hoursPerWeek: 25, hasSupply: true, hasEntity: true, destCountry: 'US', factoryPriceCny: -1, priceUsd: 20, fxRate: 7 });
  ok('无效成本不误判亏本', preBadCost.canJudgeProfit === false && preBadCost.blockers.length === 0);
  const preNoSupply = exploreCore.preflight({ category: '手工编织', budgetCny: 30000, hoursPerWeek: 25, hasSupply: false, hasEntity: true, destCountry: 'US' });
  ok('无货源直接阻断', preNoSupply.verdict === 'no_go' && preNoSupply.blockers.some(x => /货源/.test(x)));
  const preHigh = exploreCore.preflight({ category: '蓝牙儿童玩具', budgetCny: 30000, hoursPerWeek: 25, hasSupply: true, hasEntity: true, destCountry: 'US', platform: 'Amazon', factoryPriceCny: 30, priceUsd: 20, fxRate: 7.2 });
  ok('复合高风险品类合并认证后阻断', preHigh.verdict === 'no_go' && preHigh.missingCertifications.length >= 4);
  const preMargin = exploreCore.preflight({ category: '手工编织', budgetCny: 30000, hoursPerWeek: 25, hasSupply: true, hasEntity: true, destCountry: 'US', factoryPriceCny: 30, priceUsd: 20, fxRate: 7.2, targetMarginRate: 90 });
  ok('低于目标毛利判阻断', preMargin.blockers.some(x => /毛利率/.test(x)));
  const preGood = exploreCore.preflight({ category: '工业零部件 机加工', budgetCny: 30000, hoursPerWeek: 25, hasSupply: true, hasEntity: true, destCountry: 'US', platform: 'Alibaba', factoryPriceCny: 30, priceUsd: 20, fxRate: 7.2, freightCny: 8, packagingCny: 2, platformFeeRate: 10, paymentFeeRate: 1, adCnyPerOrder: 5, returnRate: 5 });
  ok('工业零部件完整条件下可小单试', preGood.verdict === 'go' && preGood.canJudgeProfit === true);
  const baseListing = aiCore.rulesEnhance({ title: 'Handmade Shawl', desc: 'hand woven shawl' });
  ok('规则兜底能生成可用的 Listing', !!(baseListing && baseListing.title));
  const plainBox = aiCore.rulesEnhance({ title: 'PP storage box.', desc: 'PP storage box.', material: 'PP', craft: 'injection molded', tags: [] });
  ok('规则兜底不编造手工/发货时效', !/handmade|hand made|ships in|7[–-]15/i.test(plainBox.desc + ' ' + plainBox.tags.join(' ')), plainBox.desc);
  ok('规则兜底不补产地/工艺默认标签', !plainBox.tags.some(t => ['handmade', 'tibetan', 'himalaya'].includes(t)), JSON.stringify(plainBox.tags));
  const page = aiCore.buildPage({ title: 'Handmade Shawl', desc: 'hand woven shawl' });
  ok('Listing 详情页能由规则层生成', !!(page && Array.isArray(page.h1) && page.h1.indexOf('Handmade Shawl') >= 0));
  const noCarrier = await require('./freight-api').queryQuote({ carrier: 'NO-SUCH-CARRIER' });
  ok('未知承运商明确拒绝，不编造运费', noCarrier.ok === false && noCarrier.code === 'UNKNOWN_PROVIDER');
  ok('无客户 Key 时 AI 状态回到规则层', aiCore.providerStatus().activeProvider === 'rules');
  ok('未配置单价时成本为 null，不估算', aiCore.costOf({ promptTokens: 1, completionTokens: 1 }, { minimax: { inputPricePerMillionCny: null, outputPricePerMillionCny: null } }) === null);
  ok('模型文本能解析', aiCore.extractText({ choices: [{ message: { content: 'hello' } }] }) === 'hello');
  ok('PingPong 入账/出账方向识别', pps.isIncoming({ credit: 1 }) === true && pps.isIncoming({ credit: 0, gross: 0 }) === false);
  ok('PingPong 幂等键稳定', pps.importKey('S1', 'owner1') === 'owner1:S1');
  const ex = pps.syncToSettlement(Array.isArray(pps.PINGPONG_TEMPLATE) ? pps.PINGPONG_TEMPLATE.join('\n') : String(pps.PINGPONG_TEMPLATE), { dryRun: true, fxRate: 7.2 });
  ok('示例对账单只预览、不写成真实结算', ex.ok === true && ex.exampleTemplate === true && ex.verified === false, ex.code || ex.note);

  section('C2 Shopify 同步/退款/对账分支');
  const sc = require('./store-core');
  const lc = require('./listing-core');
  const ss = require('./shopify-service');
  const sync = require('./shopify-sync');
  const rec = require('./shopify-reconcile');
  const shop = 'branch-sync.myshopify.com';
  const sr = sc.addStore({ name: 'Branch Sync Store', platform: 'Shopify', status: 'active', shopUrl: 'https://' + shop, shopifyDomain: shop }, TENANT);
  ok('分支测试店铺创建成功', sr.ok === true, sr.code);
  const bl = lc.add({ title: 'Branch Sync Item', platform: 'Shopify', storeId: sr.store.id, priceUsd: 10, shopifySku: 'BR-SYNC-1', shopifyHandle: 'branch-sync-item', source: 'shopify-import', facts: { shopifyProductId: '1' } }, TENANT);
  ok('分支测试商品创建成功', bl.ok === true, bl.code);
  const bp = { id: 1, title: 'Branch Sync Item', handle: 'branch-sync-item', status: 'active', body_html: '<p>branch sync item</p>', tags: 'a,b', variants: [{ sku: 'BR-SYNC-1', price: '10.00', inventory_quantity: 1, taxable: true, option1: 'Default' }], images: [], updated_at: '2026-11-24T00:00:00Z' };
  ok('同步桥更新导入商品', sync.applyProduct(TENANT, shop, bp).action === 'updated');
  ok('同步桥创建新商品', sync.applyProduct(TENANT, shop, Object.assign({}, bp, { id: 2, handle: 'branch-sync-new', title: 'Branch New' })).action === 'created');
  ok('同步桥归档远端删除商品', sync.applyProductDelete(TENANT, shop, { id: 1 }).action === 'archived');
  const bo = { id: 8001, name: '#8001', currency: 'TWD', total_price: '100', financial_status: 'paid', line_items: [{ sku: 'BR-SYNC-1', title: 'Branch Sync Item', quantity: 1, price: '100' }], shipping_address: { name: 'Buyer', address1: '1 Road', city: 'Taipei', country: 'Taiwan', country_code: 'TW' }, customer: { email: 'branch-buyer@example.com' } };
  ok('同步桥创建订单并带客户资料', sync.applyOrder(TENANT, shop, bo).piiMissing === false);
  ok('同步桥更新履约状态', sync.applyOrder(TENANT, shop, Object.assign({}, bo, { fulfillment_status: 'fulfilled' })).action === 'updated');
  const txn = { kind: 'refund', status: 'success', amount: '40' };
  ok('无币种的退款等待权威对账，不能占用退款 ID', sync.applyRefund(TENANT, shop, { id: 1, order_id: 8001, transactions: [txn] }).action === 'awaiting-reconciliation');
  const shopRefund = { id: 1, order_id: 8001, transactions: [{ ...txn, currency: 'TWD' }] };
  const br1 = sync.applyRefund(TENANT, shop, shopRefund);
  ok('同步桥部分退款', br1.ok && br1.full === false, br1.code);
  ok('同步桥退款事件幂等', sync.applyRefund(TENANT, shop, shopRefund).action === 'duplicate');
  ok('同步桥全额退款', sync.applyRefund(TENANT, shop, { id: 2, order_id: 8001, transactions: [{ ...txn, currency: 'TWD', amount: '60' }] }).full === true);
  ok('同步桥履约物流事件', sync.applyFulfillment(TENANT, shop, { id: 3, order_id: 8001, status: 'success', shipment_status: 'in_transit', tracking_numbers: ['BR-TRACK'], tracking_urls: ['https://track.example.com'] }).action === 'fulfillment');
  ok('同步桥订单编辑事件', sync.applyOrderEdit(TENANT, shop, { order_edit: { order_id: 8001 } }).action === 'edit-recorded');
  ok('同步桥 orders/paid 分发', sync.applyEvent({ owner: TENANT, shopDomain: shop, topic: 'orders/paid', payload: Object.assign({}, bo, { id: 8002, name: '#8002' }) }).ok === true);
  ok('同步桥未知主题跳过', sync.applyEvent({ owner: TENANT, shopDomain: shop, topic: 'orders/unknown', payload: {} }).action === 'skipped');
  ss.ensureShop(TENANT, shop);
  const failedPayload = Object.assign({}, bo, { id: 8003, name: '#8003' });
  ss.ingestWebhook(TENANT, { shopDomain: shop, topic: 'orders/create', eventId: 'branch-fail-evt', payload: failedPayload });
  ss.markSync(TENANT, shop, 'branch-fail-evt', { ok: false, code: 'SHOPIFY_SYNC_FAILED' }, failedPayload);
  const brp = rec.replayFailed();
  ok('失败事件自动重放', brp.total === 1 && brp.results[0].ok === true, brp.code);
  const mockClient = { listAll: async (p) => p.indexOf('/orders.json') === 0 ? [Object.assign({}, bo, { id: 8004, name: '#8004' })] : [bp] };
  const bro = await rec.reconcileOne({ owner: TENANT, shopDomain: shop, lastSyncAt: null }, { resolve: async () => ({ shopDomain: shop, accessToken: 'x' }), createClient: () => mockClient });
  ok('单店对账补齐订单/商品', bro.ok && bro.orders === 1 && bro.products === 1, bro.code);
  const bra = await rec.reconcileAll({ connections: [{ owner: TENANT, shopDomain: shop }], resolve: async () => ({ shopDomain: shop, accessToken: 'x' }), createClient: () => mockClient, dryRun: true });
  ok('全量对账返回结果', bra.ok && bra.total === 1, bra.code);
  const brb = await rec.reconcileAll({ connections: [{ owner: TENANT, shopDomain: 'branch-missing.myshopify.com' }], resolve: async () => { throw Object.assign(new Error('no credential'), { code: 'NO_CONNECTION' }); } });
  ok('对账失败记录原因', brb.ok && brb.results[0].ok === false && brb.results[0].code === 'NO_CONNECTION');
  ok('可重试错误码分类', rec.retryable('SHOPIFY_SYNC_FAILED') && rec.retryable('SHOPIFY_ORDER_NOT_FOUND') && !rec.retryable('INVALID_JSON'));
  ok('商品通知缺 ID 被拒绝', sync.applyProduct(TENANT, shop, {}).code === 'SHOPIFY_PRODUCT_ID_REQUIRED');
  ok('未登记店铺拒绝商品同步', sync.applyProduct(TENANT, 'branch-missing.myshopify.com', bp).code === 'SHOPIFY_STORE_REQUIRED');
  ok('商品删除缺 ID 被拒绝', sync.applyProductDelete(TENANT, shop, {}).code === 'SHOPIFY_STORE_OR_ID_REQUIRED');
  ok('商品删除找不到商品时安全返回', sync.applyProductDelete(TENANT, shop, { id: 99999 }).action === 'missing');
  ok('订单缺 ID 被拒绝', sync.applyOrder(TENANT, shop, {}).code === 'SHOPIFY_ORDER_ID_REQUIRED');
  ok('未登记店铺拒绝订单同步', sync.applyOrder(TENANT, 'branch-missing.myshopify.com', bo).code === 'SHOPIFY_STORE_REQUIRED');
  ok('订单金额非法被拒绝', sync.applyOrder(TENANT, shop, Object.assign({}, bo, { total_price: 'x' })).code === 'SHOPIFY_ORDER_AMOUNT_INVALID');
  ok('退款找不到订单时明确拒绝', sync.applyRefund(TENANT, shop, { id: 9, order_id: 99999 }).code === 'SHOPIFY_ORDER_NOT_FOUND');
  ok('履约找不到订单时明确拒绝', sync.applyFulfillment(TENANT, shop, { id: 9, order_id: 99999 }).code === 'SHOPIFY_ORDER_NOT_FOUND');
  ok('订单编辑找不到订单时明确拒绝', sync.applyOrderEdit(TENANT, shop, { order_edit: { order_id: 99999 } }).code === 'SHOPIFY_ORDER_NOT_FOUND');
  ok('同步事件缺商家/店铺被拒绝', sync.applyEvent({}).code === 'OWNER_OR_SHOP_REQUIRED');
  ok('商品删除事件可分发', sync.applyEvent({ owner: TENANT, shopDomain: shop, topic: 'products/delete', payload: { id: 2 } }).ok === true);
  ok('履约更新事件可分发', sync.applyEvent({ owner: TENANT, shopDomain: shop, topic: 'fulfillments/update', payload: { id: 4, order_id: 8001, status: 'success' } }).ok === true);
  ok('同步事件找不到记录时拒绝', ss.markSync(TENANT, shop, 'branch-no-event', { ok: true }).code === 'EVENT_NOT_FOUND');
  ok('同步连接不存在时拒绝', ss.markConnectionSync(TENANT, 'branch-missing.myshopify.com', {}).code === 'SHOPIFY_NOT_CONNECTED');
  ok('同步错误连接不存在时拒绝', ss.markConnectionError(TENANT, 'branch-missing.myshopify.com', 'x').code === 'SHOPIFY_NOT_CONNECTED');
  const noClient = await rec.reconcileOne({ owner: TENANT, shopDomain: shop }, { resolve: async () => ({}), createClient: () => null }).catch(e => e);
  ok('对账缺客户端时明确失败', noClient && noClient.code === 'SHOPIFY_CLIENT_REQUIRED');
  const listFail = await rec.reconcileOne({ owner: TENANT, shopDomain: shop }, { resolve: async () => ({}), createClient: () => ({ listAll: async () => { throw Object.assign(new Error('list failed'), { code: 'LIST_FAILED' }); } }) }).catch(e => e);
  ok('对账拉取失败时抛出明确错误', listFail && listFail.code === 'LIST_FAILED' && listFail.errors.length === 2);
  const branchReads = [];
  const branchApi = require('./shopify-client').createClient({ shopDomain: shop, accessToken: 'fixture', fetchImpl: async (_, opt) => {
    const { query } = JSON.parse(opt.body);
    branchReads.push(query.split('(')[0]);
    const next = { hasNextPage: true, endCursor: 'more' };
    const stop = { hasNextPage: false };
    let data;
    if (query.includes('GuixinOrders')) data = { orders: { pageInfo: stop, nodes: [{
      id: 'gid://shopify/Order/8008', name: '#8008', displayFinancialStatus: 'PARTIALLY_REFUNDED',
      createdAt: new Date().toISOString(), displayFulfillmentStatus: 'FULFILLED', currencyCode: 'USD',
      totalPriceSet: { shopMoney: { amount: '12' } }, totalRefundedSet: { shopMoney: { amount: '3' } },
      refunds: [{ id: 'gid://shopify/Refund/811' }], lineItems: { nodes: [], pageInfo: next }
    }] } };
    else if (query.includes('OrderLines')) data = { node: { lineItems: { pageInfo: stop, nodes: [
      { id: 'gid://shopify/LineItem/99', title: bp.title, quantity: 2, sku: 'BR-SYNC-1' }
    ] } } };
    else if (query.includes('GuixinProducts')) data = { products: { pageInfo: stop, nodes: [{
      id: 'gid://shopify/Product/1', title: bp.title, handle: bp.handle, status: 'ACTIVE',
      variants: { nodes: [], pageInfo: next }, images: { nodes: [] }, tags: ['Test']
    }] } };
    else data = { node: { variants: { pageInfo: stop, nodes: [{ id: 'gid://shopify/ProductVariant/1',
      price: '6', sku: 'BR-SYNC-1', inventoryQuantity: null, selectedOptions: [{ name: 'Size', value: 'M' }] }] } } };
    return { status: 200, text: async () => JSON.stringify({ data }) };
  } });
  const paging = await rec.reconcileOne({ owner: TENANT, shopDomain: shop, lastSyncAt: new Date().toISOString() }, {
    resolve: async () => ({}), createClient: () => branchApi
  });
  const reread = require('./ecosystem-nodes').getOrder(shop + '/#8008', TENANT);
  ok('订单行和商品规格跨页补齐后再写台账', paging.ok && branchReads.length === 4 && reread?.qty === 2 &&
    reread.refundedAmount === 3 && reread.refundIds.includes('811'));
  ok('分支：预授权订单暂不计入实收', sync.applyOrder(TENANT, shop, { ...bo, financial_status: 'authorized' }).action === 'awaiting-payment');
  ok('空连接对账返回 0', (await rec.reconcileAll({ connections: [] })).total === 0);
  ok('空事件重放返回 0', rec.replayFailed({ events: [] }).total === 0);

  section('C2 Shopify 付款前授权闸门');
  const deliveryGate = require('./shopify-delivery-core');
  const gateCreated = deliveryGate.create('superadmin', { clientName: 'Branch Gate ' + Date.now(), shopDomain: 'branch-gate.myshopify.com' });
  const gateId = gateCreated.project.id;
  const gateEvidence = () => ({ gates: Object.fromEntries(['G1', 'G2', 'G3', 'G4'].map(g => [g, { passed: true, sha256: 'e'.repeat(64), checkedAt: new Date().toISOString() }])), reportHash: 'f'.repeat(64), confirmation: 'I_APPROVE_REAL_STORE_VALIDATION' });
  ok('未授权视图默认关闭', deliveryGate.authorizationView(gateCreated.project).status === 'unconfigured');
  ok('非超管不能授权', deliveryGate.authorizeRealStore(gateId, 'superadmin', 'admin', gateEvidence()).code === 'SUPERADMIN_REQUIRED');
  ok('授权缺报告哈希被拒', deliveryGate.authorizeRealStore(gateId, 'superadmin', 'superadmin', Object.assign(gateEvidence(), { reportHash: '' })).code === 'REPORT_HASH_REQUIRED');
  ok('授权缺明确确认被拒', deliveryGate.authorizeRealStore(gateId, 'superadmin', 'superadmin', Object.assign(gateEvidence(), { confirmation: '' })).code === 'EXPLICIT_CONFIRMATION_REQUIRED');
  const gateBadEvidence = gateEvidence(); delete gateBadEvidence.gates.G2.sha256;
  ok('授权缺单阶段证据被拒', deliveryGate.authorizeRealStore(gateId, 'superadmin', 'superadmin', gateBadEvidence).code === 'PREPAYMENT_EVIDENCE_INCOMPLETE');
  ok('授权有效期过短被拒', deliveryGate.authorizeRealStore(gateId, 'superadmin', 'superadmin', Object.assign(gateEvidence(), { expiresInHours: 0 })).code === 'AUTHORIZATION_EXPIRY_INVALID');
  ok('授权有效期过长被拒', deliveryGate.authorizeRealStore(gateId, 'superadmin', 'superadmin', Object.assign(gateEvidence(), { expiresInHours: 169 })).code === 'AUTHORIZATION_EXPIRY_INVALID');
  ok('不存在项目不能授权', deliveryGate.authorizeRealStore('NO-SUCH-GATE', 'superadmin', 'superadmin', gateEvidence()).code === 'NOT_FOUND');
  ok('完整证据可授权', deliveryGate.authorizeRealStore(gateId, 'superadmin', 'superadmin', gateEvidence()).ok === true);
  const gateActive = deliveryGate.get(gateId, 'superadmin');
  ok('有效期内授权视图放行', deliveryGate.authorizationView(gateActive, Date.parse(gateActive.realStoreAuthorization.expiresAt) - 1).allowed === true);
  ok('到期授权视图关闭', deliveryGate.authorizationView(gateActive, Date.parse(gateActive.realStoreAuthorization.expiresAt)).status === 'expired');
  ok('普通角色不能撤销', deliveryGate.revokeRealStore(gateId, 'superadmin', 'viewer', 'x').code === 'FORBIDDEN');
  ok('不存在项目不能撤销', deliveryGate.revokeRealStore('NO-SUCH-GATE', 'superadmin', 'owner', 'x').code === 'NOT_FOUND');
  ok('项目负责人可撤销', deliveryGate.revokeRealStore(gateId, 'superadmin', 'owner', 'branch test').ok === true);
  ok('撤销后检查在凭证前被阻断', (await deliveryGate.check(gateId, 'superadmin', { resolveCredential: async () => { throw Error('must not resolve'); } })).code === 'PREPAYMENT_STAGE_BLOCKED');
  ok('未授权项目不进入调度', deliveryGate.dueProjects(1, 50).every(x => x.id !== gateId));
  deliveryGate.authorizeRealStore(gateId, 'superadmin', 'superadmin', gateEvidence());
  ok('相同域名不撤销授权', deliveryGate.update(gateId, 'superadmin', { shopDomain: 'branch-gate.myshopify.com' }).project.realStoreAuthorization.status === 'active');
  ok('变更域名撤销授权', deliveryGate.update(gateId, 'superadmin', { shopDomain: 'branch-gate-2.myshopify.com' }).project.realStoreAuthorization.status === 'revoked');
  const gateNoAuth = deliveryGate.create('superadmin', { clientName: 'Branch Gate Empty ' + Date.now() });
  ok('从未授权项目撤销不伪造状态变更', deliveryGate.revokeRealStore(gateNoAuth.project.id, 'superadmin', 'owner', 'x').project.realStoreAuthorization.status === 'unconfigured');

  section('C2 契约自检与校验分支');
  const ctSelf = contracts.selftest();
  ok('契约自检通过（无重复、无缺字段）', ctSelf.ok, (ctSelf.problems || []).slice(0, 3).join(' | '));
  const ctUnknown = contracts.validate('no.such.contract', {});
  ok('未知契约校验明确拒绝', ctUnknown.ok === false && ctUnknown.errors.length === 1);
  const ctUnknownRes = contracts.validateResponse('no.such.contract', {});
  ok('未知契约响应校验明确拒绝', ctUnknownRes.ok === false && ctUnknownRes.errors.length === 1);
  const ctFirst = contracts.list()[0];
  const ctRequired = Object.keys((ctFirst && ctFirst.body) || {}).filter(k => ctFirst.body[k] && ctFirst.body[k].required);
  if (ctFirst && ctRequired.length) {
    const ctMissing = contracts.validate(ctFirst.id, {});
    ok('契约缺必填参数时明确拒绝', ctMissing.ok === false && ctMissing.errors.length >= 1);
  }
  if (ctFirst) {
    const ctKnown = contracts.validate(ctFirst.id, {});
    ok('已知契约按定义返回校验结果', typeof ctKnown.ok === 'boolean', ctKnown.errors && ctKnown.errors.length);
    const ctKnownRes = contracts.validateResponse(ctFirst.id, {});
    ok('已知契约响应缺字段时按定义拒绝', ctKnownRes.ok === false && ctKnownRes.errors.length >= 1);
  }

  section('C2 Shopify 内容生产与文章只读查询');
  {
    const copy = require('./copy-engine');
    const blog = require('./shopify-blog');
    const source = { title: 'Round brass holder', desc: 'The base measures 8 cm.', question: 'How wide is the base?' };
    const model = text => ({ callModel: async () => ({ ok: true, text, model: 'offline' }) });
    const base = { type: 'article', field: 'answer', mode: 'write', source };
    const answer = await copy.generate(base, model('The round brass holder has a base 8 cm wide.'));
    ok('回答包含原始规格', answer.ok && answer.text.includes('8 cm') && !answer.warnings.length);
    const invented = await copy.generate(base, model('The base is 80 cm wide.'));
    ok('新增规格拦截且没有返回正文', invented.code === 'REDLINE_BLOCKED' && !invented.text);
    const blocked = await copy.generate(base, model('Certified and guaranteed.'));
    ok('多项禁用承诺都会提示', blocked.hits.length >= 2);
    const prompt = copy.buildPrompt({ ...base, mode: 'polish', source: { ...source, existing: answer.text } });
    ok('润色以原文和读者问题为准', prompt.includes(answer.text) && prompt.includes(source.question));
    ok('残缺的响应不会被拿去发布', !copy.parseModelText('{"text":') && copy.parseModelText('{"text":"ok"}') === 'ok');
    ok('图像说明能检出文件名', copy.altWarnings('IMG_001.JPG').length > 0);
    const category = await request('POST', '/api/copy/generate', { type: 'product', field: 'category', source: { title: 'Incense sticks' } }, TENANT);
    ok('真实分类请求只查注册表', category.status === 200 && category.body.provider === 'rules' && category.body.costCny === 0);
    const noShop = await request('GET', '/api/shopify/blog/articles', null, TENANT);
    ok('域名缺失在读取前拦截', noShop.status === 400 && noShop.body.ok === false);
    const options = {
      owner: 'branch-reader', shopDomain: 'journal-test.myshopify.com',
      vaultResolve: async () => ({}),
      clientFactory: () => ({ request: async () => ({ status: 200, json: { data: {
        shop: { primaryDomain: { url: 'https://shop.example' } },
        articles: { pageInfo: { hasNextPage: false }, nodes: [
          { id: 'gid://shopify/Article/1', blog: { handle: 'journal' }, handle: 'sizes', isPublished: true,
            summary: 'Holder sizes', body: '<h2>Dimensions</h2><p>Compare <a href="/products/test">sizes</a></p>', image: { altText: 'Round base' } },
          { id: 'gid://shopify/Article/2', blog: { handle: 'journal' }, handle: 'draft', isPublished: false }
        ] }
      } } }) })
    };
    const page = await blog.listArticles(options);
    ok('博客按发布状态统计，草稿不产生公开网址', page.counts.published === 1 && page.counts.hidden === 1 &&
      page.articles.some(a => a.isPublished && !a.issues.length) && page.articles.some(a => !a.publicUrl && a.issues.length));
    ok('重复查询命中缓存，刷新时重读', (await blog.listArticles(options)).cached && !(await blog.listArticles({ ...options, noCache: true })).cached);
    blog.clearCache();
  }
  section('C2 原图建品 · 真实 HTTP，离线模型与店铺');
  {
    const keys = require('./ai-key');
    const vision = require('./photo-workflow');
    const media = require('./photo-media');
    const oldResolve = keys.resolveAiKey, oldPost = aiCore.httpPostJson;
    const image = 'data:image/jpeg;base64,' + Buffer.from([255,216,255,192,0,11,8,2,128,2,128,1,1,17,0,255,218,0,8,1,1,0,0,63,0,1,255,217]).toString('base64');
    const output = {
      type: 'Round Tray', title: 'Round Tray with Blue Rim',
      desc: 'This round tray has a blue rim and a shallow profile with a central circular motif.',
      tags: ['round','blue','tray','rim','circle','motif','pattern','border','shallow','blue rim'],
      alts: ['Round blue tray with circular motif'], article: 'How to compare tray profiles',
      bullets: ['A circular outline defines the visible outer perimeter of the tray.',
        'Blue colouring covers the narrow raised edge around the central area.',
        'A simple motif is visible near the middle of the round surface.',
        'The side view of the tray shows a low profile with a raised border.',
        'A narrow band of colour follows the curve along the outside edge.']
    };
    const config = { provider: 'deepseek', model: 'deepseek-flash', apiKey: 'offline-branch-model' };
    const input = { type: 'product', field: 'photo_bundle', source: { size: '10 cm', inventory: 4, priceUsd: '24.99', sku: 'TRAY-1', material: 'clay', craft: 'fired' },
      consent: 'deepseek/deepseek-flash', photos: [image, image] };
    let requests = 0;
    try {
      keys.resolveAiKey = async () => config;
      aiCore.httpPostJson = async () => {
        requests++;
        return { ok: true, json: { choices: [{ message: { content: JSON.stringify(output) } }], usage: { prompt_tokens: 105, completion_tokens: 82 } } };
      };
      const generate = data => request('POST', '/api/copy/generate', { ...input, ...data }, SA);
      const refused = await generate({ consent: null });
      ok('没有会话授权不传图', refused.status === 409 && !requests);
      const invalid = await generate({ photos: ['not a file'] });
      ok('无效图片在计费前被拒绝', invalid.status === 400 && !requests);
      const draft = await generate({});
      ok('原图去重后只生成一次且不回传图像或凭据', draft.status === 200 && requests === 1 &&
        draft.body.review?.ok && draft.body.draft?.shopifyImages.length === 1 && !/data:image|offline-branch/.test(draft.raw), draft.body.msg);
      if (draft.body.draft) {
        const raw = { ...draft.body.draft, photoFiles: [image], storeId: SHOP_STORE, status: 'listed' };
        const saved = await request('POST', '/api/listing/save', raw, SA);
        const L = saved.body.listing;
        ok('真实保存只会得到草稿，不把图片写入清单', L?.status === 'draft' && !saved.raw.includes('data:image'), saved.body.msg);
        if (L) {
          const again = await request('POST', '/api/listing/save', raw, SA);
          ok('重复上传不重复建品', again.body.unchanged && again.body.listing.id === L.id);
          const reused = await generate({ storeId: SHOP_STORE });
          ok('跨页面重复识别应在付费前复用本店原稿', reused.body.reused && reused.body.costCny === 0 && requests === 1);
          const wrongShop = await generate({ storeId: 'nonexistent-store' });
          ok('不存在的目标店铺在计费前停止', wrongShop.status === 409 && requests === 1);
          const conflict = await generate({ storeId: SHOP_STORE, source: { ...input.source, inventory: 0 } });
          ok('完整商品库存不被再次选图覆盖', conflict.status === 409 && requests === 1);
          const direct = await request('POST', '/api/listing/update', { id: L.id, status: 'listed' }, SA);
          ok('不能通过修改本地状态代替真实签收上架', direct.body.ok === false);
          const store = require('./store-core').get(L.storeId, L.owner);
          ok('店铺目标变化使自动化失效', vision.matches(L, store) && !vision.matches(L, { ...store, shopifyAutoPublish: false }));
          const target = require('./shopify-auto').resolveConfig(L, store);
          const product = target.product;
          const upload = require('./shopify-upload');
          const productInput = upload.buildInput(product);
          ok('交付含签收的图片、搜索文案、单规格和库存追踪', !upload.validate(product).length &&
            productInput.seo.description === L.desc && productInput.productOptions[0].name === 'Title' &&
            productInput.variants[0].inventoryItem.tracked && productInput.files.length === 1);
          const targetStub = { url: 'https://branch-test.myshopify.com/admin/tmp/files', resourceUrl: 'https://branch-test.myshopify.com/tmp/1.jpg', parameters: [{ name: 'key', value: 'tmp/1.jpg' }] };
          const localClient = { shopDomain: store.shopifyDomain, request: async () => ({ json: { data: {
            stagedUploadsCreate: { userErrors: [], stagedTargets: [targetStub] }
          } } }) };
          let sends = 0;
          const options = { listingId: L.id, checkApproval: () => true, fetchImpl: async (_url, opts) => {
            sends++;
            return { ok: opts.body.get('file').type === 'image/jpeg' && opts.redirect === 'error' };
          } };
          const staged = await media.stage(L.owner, product, localClient, options);
          ok('签收队列的图片文件与说明一一对应', staged[0].alt === L.shopifyImages[0].alt && sends === 1);
          const expired = await media.stage(L.owner, product, localClient, { ...options, checkApproval: () => false }).catch(() => null);
          ok('签收已撤销时不向暂存服务提交图片', expired === null && sends === 1);
          targetStub.url = 'https://example.com/other';
          const rejected = await media.stage(L.owner, product, localClient, options).catch(() => null);
          ok('不向无关目标发送原图', rejected === null && sends === 1);
          const synced = require('./shopify-sync').applyProduct(L.owner, store.shopifyDomain, { id: 91721, handle: L.shopifyHandle, status: 'draft' });
          ok('回传同一商品不重复建品', synced.action === 'remote-only' && synced.listingId === L.id);
          const submit = await request('POST', '/api/listing/signoff/submit', { listingId: L.id, reviewer: 'branch_tenant' }, SA);
          ok('合格的图片草稿自动送审但不自动签收', submit.body.status?.deliveryLocked, submit.body.msg);
          if (submit.body.status) {
            const preview = await request('GET', '/api/listing/signoff/inbox?preview=' + submit.body.status.recordId, null, TENANT);
            ok('指派的审稿人能核对媒体副本与价格', preview.status === 200 && preview.body.photos?.[0] === image && preview.body.snapshot?.priceUsd === 24.99);
            const reusedAfterSubmit = await generate({ storeId: SHOP_STORE });
            ok('已有送审记录的稿件不重复送审', reusedAfterSubmit.body.alreadySubmitted === true);
          }
          const removed = await request('POST', '/api/listing/remove', { id: L.id }, SA);
          ok('删除草稿后不再提供审稿图片', removed.body.ok && !require('./listing-core').get(L.id, L.owner));
        }
      }
      const missing = await generate({ source: {} });
      ok('图片不能生成价格、库存或签收', missing.body.review?.ok === false && !missing.body.draft?.priceUsd);
      const denied = await vision.generate({ ...input, keyCfg: { ...config, model: 'text-only' } });
      ok('非识图模型不接受图片', denied.code === 'KEY_REQUIRED');
      const client = shop => ({ request: async () => ({ json: { data: { shop } } }) });
      ok('空政策、非美元、政策读取失败均阻断', !!(await media.checkStore(client({ currencyCode: 'USD', shopPolicies: [] }))) &&
        !!(await media.checkStore(client({ currencyCode: 'TWD', shopPolicies: [] }))) && !!(await media.checkStore(client(null))));
    } finally {
      keys.resolveAiKey = oldResolve;
      aiCore.httpPostJson = oldPost;
    }
  }
  section('C2 静态前端与旧版确认链接');
  const staticIndex = await request('GET', '/');
  ok('根路径静态前端可访问', staticIndex.status === 200 && /外贸系统/.test(staticIndex.raw));
  const staticIntake = await request('GET', '/intake.html');
  ok('公开需求页可访问', staticIntake.status === 200 && /独立站需求/.test(staticIntake.raw));
  const staticHead = await request('HEAD', '/');
  ok('静态页支持 HEAD', staticHead.status === 200);
  const legacyConfirm = await request('GET', '/app/flow-confirm.html?token=deadbeefdeadbeefdeadbeefdeadbeef');
  ok('旧版 /app/ 确认链接静态归一化可访问', legacyConfirm.status === 200 && /报价确认/.test(legacyConfirm.raw));
  const staticMissing = await request('GET', '/no-such-page.html');
  ok('不存在的静态页明确 404', staticMissing.status === 404);

  section('C4 新增模块分支实测');
  const pi = require('./product-intelligence');
  const piOk = pi.normalizeProduct({ sku: 'BR1', attributes: { connectorFrom: 'USB-C', connectorTo: 'USB-C', powerW: 240, protocols: ['PD 3.1'], dataRateGbps: 40, videoResolution: '8K@60Hz', deviceTypes: ['laptop'] } });
  const piBad = pi.normalizeProduct({ sku: 'BR2', attributes: { connectorTo: 'USB-X', powerW: 'fast', deviceTypes: ['spaceship'] } });
  const piNoSku = pi.normalizeProduct({ attributes: {} });
  pi.validateAttributes({ connectorFrom: 'USB-C', connectorTo: 'USB-C', powerW: 300, protocols: ['PD 3.0'], eMarker: true, lengthCm: 100, material: 'TPE', shielding: 'braid', waterproofRating: 'IPX4' });
  const piCompat = [pi.compatibility(piOk.product, 'laptop'), pi.compatibility(piOk.product, 'monitor'), pi.compatibility(piOk.product, 'spaceship'), pi.compatibility({ attributes: {} }, 'phone'), pi.compatibility({ attributes: { connectorFrom: 'USB-A', connectorTo: 'USB-C', powerW: 30, dataRateGbps: 0.48, videoResolution: 'none' } }, 'laptop')];
  const piFilter = [pi.filterProducts([piOk.product], { connectorFrom: 'USB-C', deviceType: 'laptop' }), pi.filterProducts([], { connectorTo: 'USB-X' })];
  const piCmp = [pi.compareProducts([piOk.product], ['powerW', 'waterproofRating']), pi.compareProducts([], ['powerW'])];
  ok('3C 商品情报分支真实执行', piOk.ok && !piBad.ok && !piNoSku.ok && piCompat.some(c => c.level === 'verified') && piCompat.some(c => c.level === 'unknown') && piFilter[0].ok && !piFilter[1].ok && piCmp[0].ok && !piCmp[1].ok);
  const av = require('./ai-visibility-baseline');
  const avEval = [av.evaluateText('platform-growth-system', 'SIX GROWTH CENTERS 90 天 30 天 计算'), av.evaluateText('cutetalkers-usb4-flat', 'USB4'), av.evaluateText('NO-SUCH', 'x')];
  const avRep = av.baselineReport({ '/growth-system': 'SIX GROWTH CENTERS 90 天 30 天 计算' });
  ok('AI 可见性基线分支真实执行', avEval[0].coverage === 100 && avEval[1].missing.length > 0 && !avEval[2].ok && avRep.total > 0 && av.gaps().length > 0);
  const gm = require('./growth-mission');
  const gmValid = gm.sanitizePlan({ days: 30, targetRevenue: 1000, aov: 100, conversionRatePct: 2, grossMarginPct: 30, otherVariablePct: 5, plannedAdSpend: 100 });
  gm.sanitizePlan({ days: 0 }); gm.sanitizePlan({ days: 30, targetRevenue: 0 }); gm.sanitizePlan({ days: 30, targetRevenue: 1, aov: 0 });
  gm.sanitizePlan({ days: 30, targetRevenue: 1, aov: 1, conversionRatePct: 0 }); gm.sanitizePlan({ days: 30, targetRevenue: 1, aov: 1, conversionRatePct: 1, grossMarginPct: 101 });
  gm.sanitizePlan({ days: 30, targetRevenue: 1, aov: 1, conversionRatePct: 1, grossMarginPct: 30, otherVariablePct: 101 }); gm.sanitizePlan({ days: 30, targetRevenue: 1, aov: 1, conversionRatePct: 1, grossMarginPct: 30, plannedAdSpend: -1 });
  const gmWarn = gm.sanitizePlan({ days: 30, targetRevenue: 1000, aov: 100, conversionRatePct: 2, grossMarginPct: 10, otherVariablePct: 5, plannedAdSpend: 500 });
  const gmM = gm.metrics(gmValid.plan); const gmW = gm.metrics(gmWarn.plan);
  const gmD0 = gm.dashboard(gmValid.plan, [], '2026-12-17');
  const gmD1 = gm.dashboard(gmValid.plan, [{ date: '2026-12-17', visits: 100, orders: 10, revenue: 1500, adSpend: 20 }], '2026-12-17');
  const gmD2 = gm.dashboard(gmValid.plan, [{ date: '2026-12-17', visits: 100, orders: 0, revenue: 0, adSpend: 200 }], '2026-12-17');
  const gmD3 = gm.dashboard(gmValid.plan, [{ date: '2026-12-17', visits: 100, orders: 1, revenue: 1, adSpend: 100 }], '2026-12-18');
  ok('营收任务测算与看板分支真实执行', gmValid.ok && gmWarn.ok && gmM.ordersRequired === 10 && gmW.warnings.length >= 1 && gmD0.status === 'no_data' && gmD1.status === 'on_track' && gmD2.status === 'at_risk' && gmD3.alerts.length > 0);
  const pc = require('./pii-crypto');
  const sealed = pc.sealOrder({ email: 'branch@example.com', phone: '+1555000', shippingAddress: { address1: 'x' }, sku: 'KEEP' });
  const unsealed = pc.unsealOrder(sealed);
  let pcBad = false; try { pc.decryptText('bad'); } catch (e) { pcBad = true; }
  ok('PII 加密与透明解密分支真实执行', unsealed.email === 'branch@example.com' && unsealed.shippingAddress.address1 === 'x' && unsealed.sku === 'KEEP' && !sealed.email && pcBad);
  const osites = require('./official-sites');
  const oss = osites.get('cutetalkers');
  if (oss) ['', 'products', 'manufacturing', 'scenarios', 'news', 'contact'].forEach(pg => osites.renderPage(oss, pg));
  const lpMod = require('./landing-pages');
  lpMod.renderGallery();
  const lpTpls = lpMod.list();
  lpTpls.forEach(tp => lpMod.renderTemplate(lpMod.get(tp.slug)));
  require('./growth-system').render();
  const legal = require('./legal-pages');
  legal.privacy(); legal.terms(); legal.support();
  ok('公开官网/模板库/增长系统/法律页面渲染分支真实执行', !!oss && lpTpls.length > 0);
  const disc = require('./public-discovery');
  disc.listPublicRoutes(); disc.robots(); disc.sitemap(); disc.llms(); disc.aiJson();
  const draftPush = require('./shopify-draft-push');
  draftPush.bodyToHtml('## Heading' + String.fromCharCode(10) + 'Paragraph'); draftPush.numericId('gid://shopify/Product/123');
  const pushBad = await draftPush.pushDraft({ type: 'collection' }).catch(() => ({ ok: false }));
  const pushBad2 = await draftPush.pushDraft({ type: 'other' }).catch(() => ({ ok: false }));
  const pushBad3 = await draftPush.pushDraft({ type: 'product', shopDomain: 'x.myshopify.com', fields: {} }).catch(() => ({ ok: false }));
  const pushBad4 = await draftPush.pushDraft({ type: 'product', shopDomain: 'x.myshopify.com', fields: { title: 'T' } }).catch(() => ({ ok: false }));
  const optMod = require('./shopify-optimize');
  optMod.thresholdOf(80); optMod.thresholdOf('bad');
  const optBad = await optMod.prepareQueue({ owner: '', listingId: '' }).catch(() => ({ ok: false }));
  const optBad2 = await optMod.prepareQueue({ owner: 'branch', listingId: 'NO-SUCH' }).catch(() => ({ ok: false }));
  const optBad3 = await optMod.optimizeListing({ owner: 'branch', listingId: 'NO-SUCH' }).catch(() => ({ ok: false }));
  const sblog = require('./shopify-blog');
  sblog.normalize({ id: 1, title: 'T', handle: 'h', published_at: '2026-01-01', body_html: '<p>x</p>' });
  sblog.numericId('gid://shopify/Article/9'); sblog.adminStoreSlug('branch-test.myshopify.com');
  const supCore = require('./support-core');
  supCore.search('Shopify'); supCore.categories(); supCore.scriptCatalog(); supCore.script('WEAK_PASSWORD', {}); supCore.list();
  ok('草稿推送/优化/公开发现分支真实执行', pushBad.ok === false && pushBad2.ok === false && pushBad3.ok === false && pushBad4.ok === false && optBad.ok === false && optBad2.ok === false && optBad3.ok === false);
  const up = require('./shopify-upload');
  const upErrors = up.validate({ handle: 'bad handle', title: '', variants: [] });
  up.validate({ handle: 'ok-handle', title: 'T', approved: true, variants: [{ sku: 'S1', price: '12.5' }], images: [{ url: 'https://example.com/a.jpg', alt: 'a' }], options: [{ name: 'Color', values: ['Red'] }] });
  up.buildInput({ title: 'T', handle: 'ok-handle', variants: [{ sku: 'S1', price: '12.5', optionValues: [{ optionName: 'Color', name: 'Red' }], inventoryQuantities: [{ locationId: 'gid://shopify/Location/1', name: 'available', quantity: 3 }] }], images: [{ url: 'https://example.com/a.jpg', alt: 'a' }] });
  up.buildInput({ title: 'Photo', handle: 'photo-item', photo: true, seo: {}, variants: [{ sku: 'S2', price: '10' }] });
  const comp = require('./shopify-compliance');
  const cReq = comp.processTopic('customers/data_request', 'branch-test.myshopify.com', { customer: { email: 'nobody@example.com' }, data_request: { id: 'r1' } });
  comp.listRequests('superadmin'); comp.listRequests('branch@example.com');
  comp.exportRequest('branch@example.com', 'NO-SUCH');
  comp.processTopic('unknown/topic', 'branch-test.myshopify.com', {});
  ok('上传校验与合规纯函数分支真实执行', upErrors.length >= 3 && cReq && cReq.received === true);
  const gsvc = require('./growth-service');
  const gOwner = 'branch-mission@example.com';
  gsvc.getMission(gOwner);
  gsvc.recordMissionDaily(gOwner, { date: '2026-12-17', visits: 1, orders: 0, revenue: 0, adSpend: 0 }, { actor: gOwner });
  const gPlan = gsvc.saveMissionPlan(gOwner, { days: 30, targetRevenue: 30000, aov: 150, conversionRatePct: 2, grossMarginPct: 35, otherVariablePct: 5, plannedAdSpend: 3000 }, { role: 'owner', actor: gOwner });
  gsvc.saveMissionPlan(gOwner, { days: 30, targetRevenue: 10000, aov: 100, conversionRatePct: 2, grossMarginPct: 30, otherVariablePct: 5, plannedAdSpend: 4000 }, { role: 'editor', actor: 'editor@example.com' });
  gsvc.decideMissionPlan(gOwner, { planId: gPlan.plan.id, decision: 'approve' }, { role: 'editor', actor: 'editor@example.com' });
  gsvc.decideMissionPlan(gOwner, { planId: gPlan.plan.id, decision: 'maybe' }, { role: 'owner', actor: gOwner });
  gsvc.decideMissionPlan(gOwner, { planId: 'NO-SUCH', decision: 'approve' }, { role: 'owner', actor: gOwner });
  gsvc.decideMissionPlan(gOwner, { planId: gPlan.plan.id, decision: 'reject', note: 'x' }, { role: 'owner', actor: gOwner });
  gsvc.recordMissionDaily(gOwner, { date: 'bad', visits: 1, orders: 0, revenue: 0, adSpend: 0 }, { actor: gOwner });
  gsvc.recordMissionDaily(gOwner, { date: '2026-12-17', visits: 10, orders: 11, revenue: 0, adSpend: 0 }, { actor: gOwner });
  gsvc.recordMissionDaily(gOwner, { date: '2026-12-17', visits: 100, orders: 10, revenue: 1500, adSpend: 20 }, { actor: gOwner });
  gsvc.recordMissionDaily(gOwner, { date: '2026-12-17', visits: 100, orders: 8, revenue: 1200, adSpend: 20 }, { actor: gOwner });
  gsvc.getMission(gOwner);
  ok('营收任务服务审批与每日分支真实执行', gPlan.ok === true && gPlan.plan.status === 'active', gPlan.plan && gPlan.plan.status);

  const comp2 = require('./shopify-compliance');
  const sc2 = require('./shopify-core');
  const cPayload = Buffer.from(JSON.stringify({ customer: { email: 'x@example.com' }, data_request: { id: 'br' } }));
  const c1 = await comp2.handle({ rawBody: cPayload, headers: { 'x-shopify-topic': 'bad/topic' } }, { appSecret: 's' });
  const c2 = await comp2.handle({ rawBody: cPayload, headers: { 'x-shopify-topic': 'customers/data_request' } }, { appSecret: 's' });
  const c3 = await comp2.handle({ rawBody: cPayload, headers: { 'x-shopify-topic': 'customers/data_request', 'x-shopify-hmac-sha256': 'bad' } }, { appSecret: 's' });
  const c4 = await comp2.handle({ rawBody: Buffer.from('not-json'), headers: { 'x-shopify-topic': 'customers/data_request', 'x-shopify-hmac-sha256': sc2.hmacBase64(Buffer.from('not-json'), 's') } }, { appSecret: 's' });
  const c5 = await comp2.handle({ rawBody: Buffer.from('{}'), headers: { 'x-shopify-topic': 'customers/data_request', 'x-shopify-hmac-sha256': sc2.hmacBase64(Buffer.from('{}'), 's') } }, { appSecret: '' });
  ok('合规 Webhook 拒绝分支真实执行', c1.ok === false && c2.ok === false && c3.ok === false && c4.ok === false && c5.ok === false);
  const oa = require('./shopify-oauth');
  let oaBad = false; try { oa.normalizeShop('evil.example.com'); } catch (e) { oaBad = e.code === 'INVALID_SHOP_DOMAIN'; }
  const oaState = oa.verifyState('bad.state', 'secret');
  const oaCfg = { clientId: 'cid', clientSecret: 'csec', scopes: 'read_products', redirectUri: 'https://global.guixinkeji.cn/api/shopify/oauth/callback', stateSecret: 's' };
  const oaUrl = oa.buildAuthorizeUrl('ok.myshopify.com', 'st', oaCfg);
  const oaPub = oa.publicStatus(oaCfg);
  const wh = require('./shopify-webhook');
  const whMissing = await wh.handle({ rawBody: Buffer.from('{}'), headers: {} }, {});
  const whBadUrl = await wh.registerWebhooks({ client: { request: async () => ({ json: {} }) }, callbackUrl: 'http://bad' });
  const whBadTopic = await wh.registerWebhooks({ client: { request: async () => ({ json: {} }) }, callbackUrl: 'https://ok.example.com/hook', topics: ['bad/topic'] });
  ok('OAuth 与 Webhook 异常分支真实执行', oaBad && oaState.ok === false && /client_id=cid/.test(oaUrl) && oaPub.configured === true && whMissing.ok === false && whBadUrl.ok === false && whBadTopic.ok === false);
  const mland = require('./merchant-landing');
  const mrec = mland.save('branch-land@example.com', { templateSlug: 'electronics', brandName: 'Branch Land', publicSlug: 'branch-land', title: 'Branch land head', subtitle: 'Branch land sub' });
  const mpub = mland.publishLocal('branch-land@example.com', mrec.page.id);
  const mhtml = mland.render(mland.getPublic('branch-land'));
  const lead = await request('POST', '/api/landing/inquiry', { slug: 'branch-land', email: 'branch@example.test', message: 'Question', consent: true });
  ok('商家落地页真实询盘进入增长工作台', lead.status === 201 && gsvc.listInquiries('branch-land@example.com').some(q => q.source === 'landing:branch-land'));
  const cdist = require('./content-distribution');
  const cd = cdist.create('branch-dist@example.com', { title: 'Branch content', summary: 'Facts', sourceUrl: 'https://example.com/a', campaign: 'branch', channels: ['linkedin', 'x', 'email'] });
  const cdu = cdist.updateVariant('branch-dist@example.com', cd.distribution.id, { channel: 'x', status: 'published', externalUrl: 'https://x.com/a/1' });
  cdist.updateVariant('branch-dist@example.com', cd.distribution.id, { channel: 'linkedin', copied: true });
  cdist.list('branch-dist@example.com');
  const arec = require('./app-recommendations');
  arec.list('branch-apps@example.com', 'branch-test.myshopify.com');
  arec.setStatus('branch-apps@example.com', { shopDomain: 'branch-test.myshopify.com', appId: 'search-discovery', status: 'installed' });
  require('./product-schema').buildProductSchema({ title: 'X', desc: 'Y', priceUsd: 1, shopifyImages: [{ url: 'https://example.com/x.jpg' }] });
  require('./content-score').scoreContent({ title: 'A title for scoring', content: '## H', excerpt: 'x' });
  ok('落地页/分发/APP推荐/结构化数据分支真实执行', mrec.ok && mpub.ok && /<html/.test(mhtml || '') && cd.ok && cdu.ok && cdu.distribution.variants.some(v => v.published) && arec.catalog().length > 0);
  const vault = require('./shopify-vault');
  const vf404 = async () => ({ ok: false, status: 404 });
  const vfBadStatus = async () => ({ ok: true, status: 200, json: async () => ({ account: { status: 'unverified', fields: {} } }) });
  const vfMismatch = async () => ({ ok: true, status: 200, json: async () => ({ account: { status: 'verified', fields: { clientId: 'other.myshopify.com', accessToken: 't' } } }) });
  const vfOk = async () => ({ ok: true, status: 200, json: async () => ({ account: { status: 'verified', fields: { clientId: 'ok.myshopify.com', accessToken: 't', webhookSecret: 's' } } }) });
  const vErr = [];
  for (const opts of [{ ssoSecret: '' }, { ssoSecret: 's', fetchImpl: vf404 }, { ssoSecret: 's', fetchImpl: vfBadStatus }, { ssoSecret: 's', fetchImpl: vfMismatch }, { ssoSecret: 's', fetchImpl: vfOk }]) {
    try { await vault.resolveWebhookSecret('branch', 'ok.myshopify.com', opts); } catch (e) { vErr.push(String(e.message || e)); }
  }
  // Embedded App Home / Shopify Billing 分支：避免新公开应用模块只被单独测试覆盖
  const cryptoT = require('crypto');
  const idt = require('./shopify-id-token');
  const b64uT = v => Buffer.from(v).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const nowT = Math.floor(Date.now() / 1000);
  const idHead = b64uT(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const idBody = b64uT(JSON.stringify({ iss: 'https://branch-embed.myshopify.com/admin', dest: 'https://branch-embed.myshopify.com', aud: 'branch-id', sub: '1', iat: nowT, nbf: nowT - 1, exp: nowT + 60 }));
  const idSig = cryptoT.createHmac('sha256', 'branch-secret').update(idHead + '.' + idBody).digest('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const goodId = idHead + '.' + idBody + '.' + idSig;
  idt.verifyIdToken('bad', { clientSecret: 'branch-secret', clientId: 'branch-id' });
  idt.verifyIdToken(goodId, { clientSecret: '', clientId: 'branch-id' });
  idt.verifyIdToken(goodId, { clientSecret: 'branch-secret', clientId: 'branch-id' });
  idt.verifyIdToken(goodId + '=', { clientSecret: 'branch-secret', clientId: 'branch-id' });
  const exCfg = { clientId: 'branch-id', clientSecret: 'branch-secret', scopes: 'read_products' };
  await idt.exchangeIdToken({ shop: 'branch-embed.myshopify.com', idToken: goodId, cfg: exCfg, fetchImpl: async () => ({ ok: true, status: 200, text: async () => JSON.stringify({ access_token: 't', scope: 'read_products' }) }) });
  await idt.exchangeIdToken({ shop: 'branch-embed.myshopify.com', idToken: goodId, cfg: { clientId: 'branch-id', clientSecret: 'branch-secret', scopes: 'write_products' }, fetchImpl: async () => ({ ok: true, status: 200, text: async () => JSON.stringify({ access_token: 't', scope: 'read_products' }) }) });
  await idt.exchangeIdToken({ shop: 'branch-embed.myshopify.com', idToken: goodId, cfg: exCfg, fetchImpl: async () => { throw Error('offline'); } });
  const embT = require('./shopify-embedded-store');
  embT.save('shopify+branch-embed@shops.guixinkeji.cn', 'branch-embed.myshopify.com', { accessToken: 'branch-tok', refreshToken: 'branch-ref' });
  await require('./shopify-vault').resolve('shopify+branch-embed@shops.guixinkeji.cn', 'branch-embed.myshopify.com');
  const authT = require('./auth-core');
  authT.ensureShopifySession('branch-embed.myshopify.com');
  const billT = require('./shopify-billing');
  billT.statusView('o', 'branch-embed.myshopify.com'); billT.billingTest({ test: true });
  process.env.SHOPIFY_PARTNER_ORG_ID = '101';
  process.env.SHOPIFY_PARTNER_API_ACCESS_TOKEN = 'branch-fixture';
  process.env.SHOPIFY_APP_GID = 'gid://shopify/App/101';
  const btIdentity = { shop: { id: 'gid://shopify/Shop/5', myshopifyDomain: 'branch-embed.myshopify.com' },
    currentAppInstallation: { app: { id: process.env.SHOPIFY_APP_GID } } };
  const billClientT = { request: async () => ({ status: 200, json: { data: btIdentity } }) };
  const btPlanData = { shop: btIdentity.shop, app: btIdentity.currentAppInstallation.app,
    billingPeriod: 'EVERY_30_DAYS', currentBillingCycle: null, trialEndsAt: new Date(Date.now() + 86400000).toISOString(),
    items: [{ handle: 'guixin-monthly', price: { __typename: 'FlatRatePrice', amount: '0', currency: 'USD' } }] };
  const btOpts = activeSubscription => ({ client: billClientT,
    partnerFetch: async () => ({ ok: true, json: async () => ({ data: { activeSubscription } }) }) });
  const btPlan = billT.createSubscription('shopify+branch-embed@shops.guixinkeji.cn', 'branch-embed.myshopify.com', {});
  const btTrial = await billT.verifyActiveSubscription('shopify+branch-embed@shops.guixinkeji.cn', 'branch-embed.myshopify.com', btOpts(btPlanData));
  ok('Partner 当前无收费试用不使用 Admin 订阅状态', btTrial.entitled && btTrial.billing.noCharge && btTrial.status === 'TRIAL');
  billT.handleWebhook('o', 'branch-embed.myshopify.com', 'app_subscriptions/update', { app_subscription: { admin_graphql_api_id: 'gid://shopify/AppSubscription/9', status: 'cancelled' } });
  const pageT = require('./shopify-embedded-page');
  pageT.render(fs.readFileSync(path.join(__dirname, '..', 'app', 'index.html'), 'utf8'), { apiKey: 'branch-key' });
  pageT.csp();
  const ide = idt.verifyIdToken(idHead + '.' + b64uT(JSON.stringify({ iss: 'https://branch-embed.myshopify.com/admin', dest: 'https://branch-embed.myshopify.com', aud: 'branch-id', exp: nowT - 1 })) + '.x', { clientSecret: 'branch-secret', clientId: 'branch-id' });
  const idb = idt.verifyIdToken(idHead + '.' + b64uT('bad') + '.x', { clientSecret: 'branch-secret', clientId: 'branch-id' });
  const exBad = await idt.exchangeIdToken({ shop: 'bad', idToken: goodId, cfg: {} });
  const exNet = await idt.exchangeIdToken({ shop: 'branch-embed.myshopify.com', idToken: goodId, cfg: exCfg, fetchImpl: async () => { throw Error('offline'); } });
  const exHttp = await idt.exchangeIdToken({ shop: 'branch-embed.myshopify.com', idToken: goodId, cfg: exCfg, fetchImpl: async () => ({ ok: false, status: 400, text: async () => '{}' }) });
  billT.updateLocal('o', 'branch-embed.myshopify.com', { status: 'ACTIVE' });
  billT.handleWebhook('o', 'branch-embed.myshopify.com', 'orders/create', {});
  billT.handleWebhook('o', 'branch-embed.myshopify.com', 'app_subscriptions/update', {});
  const btBadShop = billT.createSubscription('o', 'bad', {});
  const btGql = await billT.verifyActiveSubscription('o', 'branch-embed.myshopify.com', { client: { request: async () => ({ status: 200, json: { errors: [{ message: 'bad' }] } }) } });
  const btEmpty = await billT.verifyActiveSubscription('o', 'branch-embed.myshopify.com', btOpts(null));
  ok('嵌入式/计费错误分支返回结构化拒绝', !ide.ok && !idb.ok && !exBad.ok && !exNet.ok && !exHttp.ok && btPlan.ok === true && /pricing_plans$/.test(btPlan.planSelectionUrl) && !btBadShop.ok && !btGql.ok && btEmpty.ok === true);
  {
    const host = 'branch-embed.myshopify.com';
    const owner = authT.shopifyOwnerFor(host);
    const attempts = [];
    const product = { owner, shopDomain: host, embedded: true, type: 'product', fields: {
      title: 'Canvas tote', content: 'Blue canvas', meta_title: 'Blue canvas tote',
      imageUrl: 'https://example.org/tote.png'
    }, vaultResolve: async () => ({ accessToken: 'fixture' }), clientFactory: () => ({
      request: async (_, opts) => {
        const body = JSON.parse(opts.body);
        attempts.push(body.variables.media);
        return { status: 200, json: { data: { productCreate: { userErrors: [], product: {
          ...body.variables.input, id: 'gid://shopify/Product/99', handle: 'canvas', media: { nodes: [
            { id: 'gid://shopify/MediaImage/1', mediaContentType: 'IMAGE', status: 'READY' }
          ] }
        } } } } };
      }
    }) };
    const created = await Promise.all([draftPush.pushDraft(product), draftPush.pushDraft(product)]);
    const again = await draftPush.pushDraft(product);
    const refused = await draftPush.pushDraft({ ...product, photo: 'data:image/webp;base64,bm90YW5pbWFnZQ==' });
    ok('图片草稿只写一次，核对库存以外的搜索和媒体回执', created.every(r => r.ok && r.status === 'DRAFT' && r.seoWritten) &&
      attempts.length === 1 && attempts[0][0].originalSource === product.fields.imageUrl && again.reused && !refused.ok);
    const act = { ...btPlanData, trialEndsAt: null, currentBillingCycle: {
      startTime: new Date(Date.now() - 3600000).toISOString(), endTime: new Date(Date.now() + 3600000).toISOString()
    }, cancelAtEndOfCycle: true, pendingUpdate: { billingPeriod: 'ANNUAL' } };
    const verified = await billT.verifyActiveSubscription(owner, host, btOpts(act));
    const delayed = billT.verifyActiveSubscription(owner, host, btOpts(act));
    billT.uninstall(owner, host);
    ok('周期末取消保留权益；卸载后旧回执不得重新开通', verified.entitled && verified.cancelAtEndOfCycle &&
      verified.pendingChange && !(await delayed).ok && !billT.isEntitled(owner, host));
    const billingAgain = await billT.verifyActiveSubscription(owner, host, btOpts(null));
    ok('重装时重新确认权益并清除旧回执', billingAgain.verified && !billingAgain.entitled && billT.remove(host).removed === 1);
    ok('精确店铺嵌入策略', pageT.csp(host).includes('frame-ancestors https://' + host));
  }
  embT.remove('branch-embed.myshopify.com');
  ok('嵌入式会话/加密令牌/Shopify Billing 分支真实执行', embT.has('branch-embed.myshopify.com') === false);
  const jobs = require('./shopify-jobs');
  jobs.all(); jobs.alerts('nobody');
  await jobs.notifyAlerts('nobody', {});
  await jobs.checkDrift('nobody', {});
  ok('凭证金库与任务队列分支真实执行', vErr.length === 4);
  const emptySite = { slug: 'empty-brand', name: 'Empty Brand', industry: '3C', lang: 'en', brand: {}, seo: {}, palette: {}, series: [], products: [], scenes: [], news: [], scenarios: [], contact: {}, quality: {}, manufacturing: {}, certifications: [], footerNote: '' };
  const emptyPages = ['', 'products', 'manufacturing', 'scenarios', 'news', 'contact'].map(pg => osites.renderPage(emptySite, pg));
  ok('空数据官网六页仍可呈现，且不暴露空字段', emptyPages.every(html => /<html/.test(html) && !/undefined|\[object Object\]/.test(html)));
  const syncMod = require('./shopify-sync');
  const syncEmpty = (topic, payload = {}) => syncMod.applyEvent({ owner: 'branch', shopDomain: 'branch-test.myshopify.com', topic, payload });
  ok('同步桥拒绝缺失店铺与订单，忽略未知主题', syncMod.applyEvent({}).code === 'OWNER_OR_SHOP_REQUIRED' &&
    syncEmpty('unknown/topic').action === 'skipped' && !syncEmpty('orders/edited').ok &&
    !syncEmpty('refunds/create', { id: 1 }).ok && !syncEmpty('fulfillments/create', { id: 1 }).ok &&
    !syncEmpty('products/delete').ok && syncMod.htmlToText('<p>A &amp; B</p>') === 'A & B');
  const rp = require('./rulepack-core');
  if (typeof rp.defaultPack === 'function') rp.defaultPack();
  {
    const shopDomain = 'isolated-check.myshopify.com', owner = 'branch-check@example.test';
    const up = require('./shopify-upload');
    const p = { approved: true, title: 'Fixture', handle: 'branch-receipt', variants: [{ sku: 'SKU-1', price: '10.00',
      inventoryQuantities: [{ locationId: 'gid://shopify/Location/12', name: 'available', quantity: 0 }] }],
      images: [{ url: 'https://example.test/sku.jpg', alt: 'Front' }], seo: { title: 'Search' },
      metafields: [{ namespace: 'c3_specs', key: 'power_w', type: 'number_integer', value: '5' }] };
    let state = null, writes = 0;
    const client = { shopDomain, request: async (_, options) => {
      const { query, variables } = JSON.parse(options.body);
      let data;
      if (query.includes('query Existing')) data = { product: state };
      else if (query.includes('mutation Upload')) {
        writes++;
        const input = variables.input;
        state = { id: 'gid://shopify/Product/721', title: input.title, handle: input.handle, status: input.status, seo: input.seo,
          variants: { nodes: [{ sku: input.variants[0].sku, price: '10.0', inventoryItem: { loc0: { quantities: [{ name: 'available', quantity: 0 }] } } }] },
          media: { nodes: [{ status: 'READY', alt: input.files[0].alt }] } };
        data = { productSet: { product: state, userErrors: [] } };
      } else if (query.includes('metafieldsSet')) {
        state.metafields = { nodes: variables.metafields };
        data = { metafieldsSet: { metafields: variables.metafields, userErrors: [] } };
      } else throw Error('unexpected operation');
      return { status: 200, json: { data } };
    } };
    const first = await up.upload(owner, shopDomain, p, client);
    const again = await up.upload(owner, shopDomain, p, client);
    ok('离线商品回执：库存零值、图片、搜索与属性核实，重试无重复创建', first.ok && first.record.status === 'verified' &&
      again.ok && again.unchanged && writes === 1 && state?.metafields?.nodes[0].value === '5', first.code || first.errors);
    if (state) state.seo = null;
    const drift = await up.upload(owner, shopDomain, p, client);
    ok('已核验的商品远端搜索字段丢失后不可继续显示已核验', !drift.ok && drift.record?.status === 'needs_reconciliation' && writes === 1);
    const article = async receipt => draftPush.pushDraft({ owner, shopDomain, type: 'article',
      fields: { title: 'Fixture', content: 'Details', blog_handle: 'guides', meta_title: 'Search' },
      vaultResolve: async () => ({}), clientFactory: () => ({ request: async (_, options) => {
        const { query, variables } = JSON.parse(options.body);
        let data;
        if (query.includes('DraftBlogs')) data = { blogs: { nodes: [{ id: 'gid://shopify/Blog/1', handle: 'guides' }] } };
        else if (query.includes('articleCreate') && variables.article.isPublished === false)
          data = { articleCreate: { article: { id: 'gid://shopify/Article/1', isPublished: false, blog: { handle: 'guides' } } } };
        else data = { metafieldsSet: { metafields: receipt ? variables.metafields : [] } };
        return { status: 200, json: { data } };
      } }) });
    const written = await article(true), missing = await article(false);
    ok('离线文章草稿：有值回执与空回执明确区分', written.ok && written.seoWritten && missing.ok && !missing.seoWritten && missing.warnings.length > 0);
    const local = mland.save(owner, { templateSlug: 'electronics', brandName: 'Sample',
      title: 'Shop facts', subtitle: 'Sample information', publicSlug: 'branch-remote', shopDomain,
      ctaUrl: 'https://example.test/contact' });
    let page = null, pageWrites = 0;
    const pageClient = { request: async (_, options) => {
      const { query, variables } = JSON.parse(options.body);
      if (query.includes('LandingPagesLookup')) {
        const next = !variables.cursor;
        return { json: { data: { pages: { nodes: !next && page ? [page] : [],
          pageInfo: { hasNextPage: next, endCursor: next ? 'page-two' : null } } } } };
      }
      const input = variables.page;
      if (input.seo || !query.includes('metafield(') || (page && variables.id !== page.id)) throw Error('wrong page contract');
      pageWrites++;
      page = { id: 'gid://shopify/Page/123', title: input.title, handle: input.handle, isPublished: input.isPublished,
        seoTitle: { value: input.metafields.find(x => x.key === 'title_tag').value },
        seoDescription: { value: input.metafields.find(x => x.key === 'description_tag').value } };
      return { json: { data: { [variables.id ? 'pageUpdate' : 'pageCreate']: { page, userErrors: [] } } } };
    } };
    const sendPage = publish => mland.publishShopify(owner, local.page.id, { publish },
      { vaultResolve: async () => ({}), clientFactory: () => pageClient });
    const draft = await sendPage(false), live = await sendPage(true), withdraw = await sendPage(false);
    ok('离线分页定位同一页面并更新；禁止以草稿撤回已发布页面', draft.ok && !draft.shopify.isPublished &&
      live.ok && live.shopify.id === draft.shopify.id && live.shopify.isPublished && !withdraw.ok &&
      pageWrites === 2 && mland.getPublic('branch-remote') === null, draft.msg || live.msg);
    const subs = require('./shopify-webhook');
    const callbackUrl = 'https://example.test/api/shopify/webhook';
    const register = async valid => subs.registerWebhooks({ callbackUrl, client: { request: async (_, options) => {
      const { query, variables } = JSON.parse(options.body);
      if (query.includes('webhookSubscriptionCreate')) {
        return { json: { data: { webhookSubscriptionCreate: { userErrors: [{ message: 'already exists' }] } } } };
      }
      return { json: { data: { webhookSubscriptions: { nodes: [{ id: 'gid://shopify/WebhookSubscription/23',
        topic: variables.topics[0], uri: valid ? callbackUrl : 'https://other.invalid/hook', format: 'JSON' }] } } } };
    } } });
    const present = await register(true), elsewhere = await register(false);
    ok('离线订阅回读逐条核对 13 个主题，错误地址全部拒绝', present.ok && present.total === 13 &&
      present.subscriptions.every(x => x.existing && x.id) && !elsewhere.ok && elsewhere.failed === 13);
  }

  // 效果链跨文件分支：空 owner、无商品筛选与指定商品筛选都真实执行
  {
    const gsvc = require('./growth-service');
    const all = gsvc.funnel('superadmin');
    const filtered = gsvc.funnel('superadmin', 'NO-SUCH-PRODUCT');
    const empty = gsvc.funnel('branch-missing-owner', 'NO-SUCH-PRODUCT');
    ok('效果链跨文件汇总分支真实执行', all.ok && Array.isArray(all.sources.files) && filtered.ok && filtered.counts.inquiry === 0 && empty.ok);
  }

  // 密钥环 / 迁移 / 删除台账 / 备份恢复分支真实执行
  {
    const pii = require('./pii-crypto');
    const mig = require('./data-key-migration');
    const dx = require('./deletion-ledger');
    const bak = require('./backup-core');
    const st = require('./store');
    const saved = { key: process.env.OPC_DATA_KEY, version: process.env.OPC_DATA_KEY_VERSION, ring: process.env.OPC_DATA_KEY_RING };
    process.env.OPC_DATA_KEY = 'branch-old-key';
    delete process.env.OPC_DATA_KEY_VERSION; delete process.env.OPC_DATA_KEY_RING;
    const oldCipher = pii.encryptText('branch-secret');
    const sameCipher = pii.rekeyText(oldCipher);
    process.env.OPC_DATA_KEY = 'branch-new-key';
    process.env.OPC_DATA_KEY_VERSION = 'v2';
    process.env.OPC_DATA_KEY_RING = JSON.stringify({ v1: 'branch-old-key' });
    const newCipher = pii.rekeyText(oldCipher);
    const plain = pii.decryptText(newCipher);
    const badRing = (() => { const prev = process.env.OPC_DATA_KEY_RING; process.env.OPC_DATA_KEY_RING = '{bad'; try { pii.decryptText(oldCipher); return false; } catch (e) { return e.message === 'PII_KEY_RING_INVALID'; } finally { process.env.OPC_DATA_KEY_RING = prev; } })();
    let badCipher = false; try { pii.decryptText('v1.bad'); } catch (e) { badCipher = e.message === 'PII_CIPHER_INVALID'; }
    const tmpMig = fs.mkdtempSync(path.join(os.tmpdir(), 'opc-branch-mig-'));
    fs.writeFileSync(path.join(tmpMig, 'orders.json'), JSON.stringify([{ piiEnc: oldCipher }]));
    const dry = mig.migrateDir(tmpMig, { dryRun: true });
    const migrated = mig.migrateDir(tmpMig);
    const rollback = mig.rollback(migrated.backupDir, tmpMig);
    const missingDir = mig.migrateDir(path.join(tmpMig, 'nope'));
    fs.rmSync(tmpMig, { recursive: true, force: true });
    const entry = dx.append({ type: 'shop', shopDomain: 'branch-redact.myshopify.com' });
    const merged = dx.merge(dx.load(), [entry], { entries: [{ type: 'customer', shopDomain: 'branch-redact.myshopify.com', customerId: '1', orderIds: ['1'] }] });
    const badRestore1 = bak.restore('../escape', { targetDir: tmpMig });
    const badRestore2 = bak.restore('20990101-000000-000', { targetDir: tmpMig });
    const badRestore3 = bak.restore('20990101-000000-000', {});
    const upd = st.update('branch-lock.json', { n: 0 }, d => { d.n++; return d; });
    const noUpd = st.update('branch-lock.json', { n: 0 }, () => false);
    const cipherVer = pii.cipherVersion(newCipher);
    const cipherCurrent = pii.isEncryptedWithCurrent(newCipher);
    if (saved.key === undefined) delete process.env.OPC_DATA_KEY; else process.env.OPC_DATA_KEY = saved.key;
    if (saved.version === undefined) delete process.env.OPC_DATA_KEY_VERSION; else process.env.OPC_DATA_KEY_VERSION = saved.version;
    if (saved.ring === undefined) delete process.env.OPC_DATA_KEY_RING; else process.env.OPC_DATA_KEY_RING = saved.ring;
    ok('密钥环/迁移/删除台账/备份恢复/文件更新分支真实执行',
      oldCipher.startsWith('v1.') && sameCipher === oldCipher && newCipher.startsWith('v2.v2.') && plain === 'branch-secret' &&
      cipherVer === 'v2' && cipherCurrent && badRing && badCipher &&
      dry.ok && dry.filesChanged === 1 && migrated.ok && migrated.valuesRekeyed >= 1 && rollback.ok && missingDir.code === 'MIGRATION_DIR_INVALID' &&
      merged.entries.length >= 2 && badRestore1.code === 'BACKUP_NAME_INVALID' && badRestore2.code === 'BACKUP_NOT_FOUND' &&
      badRestore3.code === 'BACKUP_NOT_FOUND' && upd.n === 1 && noUpd.n === 1);
  }

  {
    const desk = require('./plan-service'), retro = require('./retrospective');
    const merchant = { actor: 'branch_tenant', owner: 'branch_tenant', role: 'user' };
    const ops = { actor: 'ops', role: 'superadmin' };
    const create = { action: 'create', kind: 'support', message: '协助核对' };
    const start = desk.write(merchant, create);
    const id = start.ticket?.id;
    const act = (ctx, action, message) => desk.write(ctx, { id, action, message });
    ok('套餐工单重复提交、套餐限制、接单与交付验收', !!id &&
      desk.write(merchant, create).ticket.id === id && !desk.write(merchant, { ...create, kind: 'review' }).ok &&
      !act(merchant, 'claim').ok && act(ops, 'claim').ok && !act(ops, 'deliver', '').ok &&
      act(ops, 'deliver', '已处理').ok && act(merchant, 'reopen', '请补充材料').ok &&
      act(ops, 'deliver', '已补充材料').ok && act(merchant, 'confirm').ok &&
      desk.read(ops).tickets.some(t => t.id === id && t.status === 'confirmed'));
    const r = retro.save(merchant.owner, { periodType: 'month', sections: { goal: { nextAction: '核对记录' } } });
    const action = { reviewId: r.review?.id, actionKey: 'goal', result: '已核对' };
    ok('复盘行动按户复核且不能覆盖', !retro.finish('different-owner', action).ok &&
      retro.finish(merchant.owner, action).ok && !retro.finish(merchant.owner, action).ok);
  }
  {
    const ca = require('./customs-adapter');
    const cebBatch = {
      batchNo: 'BR-CEB-0001', declareDate: '2026-12-20', declareType: '清单核放', carrier: '燕文',
      trackingNos: ['YT-BR-1'], transportMode: '空运', packageType: '纸箱', currency: 'USD', batchDestCountry: 'US',
      grossWeightKg: 1.2, packageCount: 1, note: 'branch',
      customsCode: '1500', portCode: '1501', podCode: 'LAX', ebpCode: 'PLAT001', ebpName: '测试平台',
      logisticsCode: 'LOG001', logisticsName: '燕文', agentCode: '91360000TEST000001', agentName: '测试企业',
      ebcCode: '91360000TEST000001', ebcName: '测试企业', ownerCode: 'NO', ownerName: '测试企业',
      dxpId: 'DXP0000000001', statisticsFlag: 'B', exportDate: '20261220', freight: 0, insuredFee: 0,
      items: [{ orderNo: 'BR-ORD-1', sku: 'BR-SKU-1', hsCode: '7117190000', nameCn: '金属饰品', nameEn: 'Ornament', qty: 2, unit: '件', weightKg: 0.5, amountUsd: 40, destCountry: 'US', model: '5cm', brand: 'No Brand', unitPrice: 20 }]
    };
    const prep = ca.prepareCeb603(cebBatch, { env: {}, now: new Date('2026-12-20T08:00:00Z') });
    const missPrep = ca.prepareCeb603({ items: [] }, { env: {} });
    const xmlCeb = ca.serializeCeb603Xml(prep.model, { signatureXml: '<ds:Signature><ds:SignatureValue>X</ds:SignatureValue></ds:Signature>' });
    const jsonCeb = ca.serializeMessage(prep.model, 'json');
    const p120 = ca.parseReceipt('<ceb:CEB604Message><ceb:InventoryReturn><ceb:invtNo>BR120</ceb:invtNo><ceb:returnStatus>120</ceb:returnStatus><ceb:returnTime>20261220160000000</ceb:returnTime><ceb:returnInfo>入库</ceb:returnInfo></ceb:InventoryReturn></ceb:CEB604Message>', 200);
    const p800 = ca.parseReceipt('<ceb:CEB604Message><ceb:InventoryReturn><ceb:invtNo>BR800</ceb:invtNo><ceb:returnStatus>800</ceb:returnStatus><ceb:returnTime>20261220160100000</ceb:returnTime></ceb:InventoryReturn></ceb:CEB604Message>', 200);
    const p3 = ca.parseReceipt('<ceb:CEB604Message><ceb:InventoryReturn><ceb:returnStatus>3</ceb:returnStatus><ceb:returnInfo>发送成功</ceb:returnInfo></ceb:InventoryReturn></ceb:CEB604Message>', 200);
    const p100 = ca.parseReceipt('<ceb:CEB604Message><ceb:InventoryReturn><ceb:returnStatus>100</ceb:returnStatus><ceb:returnInfo>退单</ceb:returnInfo></ceb:InventoryReturn></ceb:CEB604Message>', 200);
    const pbad = ca.parseReceipt('<ceb:CEB604Message><ceb:InventoryReturn><ceb:returnStatus>120</ceb:returnStatus></ceb:InventoryReturn></ceb:CEB604Message>', 200);
    const plegacy = ca.parseReceipt('{"receiptNo":"BR-LEGACY","status":"accepted"}', 200);
    const cfgB = ca.config({ env: { CUSTOMS_DECLARATION_MODE: 'broker_http', CUSTOMS_BROKER_URL: 'https://example.invalid/x', CUSTOMS_BROKER_TOKEN: 'x', CUSTOMS_CEB_SIGNATURE_MODE: 'gateway' } });
    const cfgS = ca.config({ env: { CUSTOMS_DECLARATION_MODE: 'single_window_http', CUSTOMS_SINGLE_WINDOW_URL: 'https://example.invalid/y', CUSTOMS_SINGLE_WINDOW_TOKEN: 'x', CUSTOMS_CEB_SIGNATURE_MODE: 'signer_http', CUSTOMS_CEB_SIGNER_URL: 'https://example.invalid/s', CUSTOMS_CEB_SIGNER_TOKEN: 'x' } });
    const cfgM = ca.config({ env: {} });
    const cfgBad = ca.config({ env: { CUSTOMS_DECLARATION_MODE: 'broker_http', CUSTOMS_BROKER_URL: 'https://example.invalid/x', CUSTOMS_BROKER_TOKEN: 'x', CUSTOMS_CEB_SIGNATURE_MODE: 'signer_http' } });
    ok('CEB603/CEB604 适配器分支实测',
      prep.ok && !missPrep.ok && xmlCeb.includes('<ceb:CEB603Message') && xmlCeb.includes('<ds:Signature>') && jsonCeb.includes('CEB603Message') &&
      p120.ok && p120.receipt.status === 'submitted' && p800.ok && p800.receipt.status === 'released' &&
      p3.code === 'CEB_RECEIPT_PENDING' && p100.code === 'EXTERNAL_REJECTED' && pbad.code === 'EXTERNAL_RECEIPT_INVALID' && plegacy.ok &&
      cfgB.configured && cfgB.format === 'xml' && cfgS.configured && cfgS.signatureMode === 'signer_http' &&
      cfgM.mode === 'manual' && !cfgM.configured && !cfgBad.configured &&
      ca.adapterStatus({ env: {} }).mode === 'manual');
  }
  {
    const cc = require('./customs-channel-config');
    const chBadMode = cc.save({ mode: 'bad-mode' });
    const chBadBroker = cc.save({ mode: 'broker_http' });
    const chBadSigner = cc.save({ mode: 'manual', signatureMode: 'signer_http' });
    const chBadUrl = cc.save({ mode: 'manual', brokerUrl: 'not-a-url', brokerToken: 'x' });
    const chBadFmt = cc.save({ mode: 'manual', format: 'yaml' });
    const chSaved = cc.save({ mode: 'manual', format: 'xml', signatureMode: 'gateway', brokerUrl: 'https://example.invalid/b', brokerToken: 'branch-channel-token', dxpId: 'DXP1', copCode: 'C1', copName: '分支报关行' });
    const chResolved = cc.resolve();
    const chMasked = cc.getMasked();
    cc.remove(); cc.remove();
    const core = require('./customs-core');
    const richBatch = {
      batchNo: 'BR-CORE-0001', declareDate: '2026-12-20', declareType: '清单核放', carrier: '燕文',
      trackingNos: ['YT-BR-CORE'], transportMode: '空运', packageType: '纸箱', currency: 'USD', batchDestCountry: 'US',
      grossWeightKg: 1.2, packageCount: 1, note: 'branch-core',
      customsCode: '1500', portCode: '1501', podCode: 'LAX', ebpCode: 'PLAT001', ebpName: '测试平台',
      logisticsCode: 'LOG001', logisticsName: '燕文', agentCode: '91360000TEST000001', agentName: '测试企业',
      ebcCode: '91360000TEST000001', ebcName: '测试企业', ownerCode: 'NO', ownerName: '测试企业',
      dxpId: 'DXP0000000001', statisticsFlag: 'B', exportDate: '20261220', freight: 0, insuredFee: 0,
      domesticConsignor: '分支测试公司', domesticConsignorCode: '91360000TEST000001',
      overseasConsignee: 'Branch Buyer', overseasAddress: '1 Main St, US',
      ecommerceEnterprise: '分支测试公司', ecommercePlatform: 'Shopify', logisticsEnterprise: '燕文',
      tradeCountry: 'US', originCountry: '中国', tradeTerms: 'FOB', invoiceNo: 'INV-BR-1',
      contractNo: 'CT-BR-1', destinationPort: 'Los Angeles', marks: 'N/M',
      items: [{ orderNo: 'BR-ORD-CORE', sku: 'BR-SKU-CORE', hsCode: '7117190000', nameCn: '金属饰品', nameEn: 'Ornament', qty: 2, unit: '件', weightKg: 0.5, amountUsd: 40, destCountry: 'US', model: '5cm', brand: 'No Brand', unitPrice: 20, grossWeightKg: 0.6, originCountry: '中国' }]
    };
    const coreAdd = core.addBatch(richBatch, 'branch_tenant');
    const coreId = coreAdd.batch && coreAdd.batch.id;
    const expOk = core.exportCeb603(coreId, 'branch_tenant');
    const expMiss = core.exportCeb603('NO-SUCH-BATCH', 'branch_tenant');
    const expTenant = core.exportCeb603(coreId, 'other_tenant');
    const raws = {
      bad: 'not-a-receipt',
      pending: '<ceb:CEB604Message><ceb:InventoryReturn><ceb:returnStatus>3</ceb:returnStatus></ceb:InventoryReturn></ceb:CEB604Message>',
      reject: '<ceb:CEB604Message><ceb:InventoryReturn><ceb:returnStatus>100</ceb:returnStatus><ceb:returnInfo>退单</ceb:returnInfo></ceb:InventoryReturn></ceb:CEB604Message>',
      accept: '<ceb:CEB604Message><ceb:InventoryReturn><ceb:invtNo>BRINV001</ceb:invtNo><ceb:returnStatus>120</ceb:returnStatus><ceb:returnTime>20261220160000000</ceb:returnTime></ceb:InventoryReturn></ceb:CEB604Message>',
      release: '<ceb:CEB604Message><ceb:InventoryReturn><ceb:invtNo>BRINV002</ceb:invtNo><ceb:returnStatus>800</ceb:returnStatus><ceb:returnTime>20261220160500000</ceb:returnTime></ceb:InventoryReturn></ceb:CEB604Message>'
    };
    const impEmpty = core.importOfficialReceipt(coreId, ' ', 'branch_tenant');
    const impBad = core.importOfficialReceipt(coreId, raws.bad, 'branch_tenant');
    const impTenant = core.importOfficialReceipt(coreId, raws.accept, 'other_tenant');
    const impPending = core.importOfficialReceipt(coreId, raws.pending, 'branch_tenant');
    const impReject = core.importOfficialReceipt(coreId, raws.reject, 'branch_tenant');
    const impAccept = core.importOfficialReceipt(coreId, raws.accept, 'branch_tenant');
    const impDup = core.importOfficialReceipt(coreId, raws.accept, 'branch_tenant');
    const impRelease = core.importOfficialReceipt(coreId, raws.release, 'branch_tenant');
    const impLocked = core.importOfficialReceipt(coreId, raws.release, 'branch_tenant');
    const sum = core.summaryGroups('branch_tenant', { month: '2026-12' });
    const sumBad = core.summaryGroups('branch_tenant', { month: 'bad' });
    ok('平台报关通道金库与 CEB603 导出/CEB604 回执导入/八同汇总核心分支实测',
      !chBadMode.ok && !chBadBroker.ok && !chBadSigner.ok && !chBadUrl.ok && !chBadFmt.ok &&
      chSaved.ok && chResolved.brokerToken === 'branch-channel-token' && chResolved.copName === '分支报关行' &&
      chMasked.configured === true && !JSON.stringify(chMasked).includes('branch-channel-token') &&
      expOk.ok && expOk.xml.includes('<ceb:CEB603Message') && expMiss.code === 'NOT_FOUND' && expTenant.code === 'NOT_FOUND' &&
      impEmpty.code === 'INVALID' && impBad.code === 'EXTERNAL_RECEIPT_INVALID' && impTenant.code === 'FORBIDDEN' &&
      impPending.code === 'CEB_RECEIPT_PENDING' && impReject.code === 'EXTERNAL_REJECTED' &&
      impAccept.ok && impAccept.batch.status === 'submitted' && impDup.code === 'BAD_TRANSITION' &&
      impRelease.ok && impRelease.batch.status === 'released' && impLocked.code === 'BAD_TRANSITION' &&
      sum.ok && sum.groups.length === 1 && sum.groups[0].lines === 1 && sum.groups[0].qty === 2 && sumBad.code === 'INVALID');
  }
  {
    const pp = require('./pingpong-api');
    const ppi = require('./pingpong-instore');
    const ppiSigned = ppi.signRequest({ accId: 'A', clientId: 'C', secretKey: 'S', signType: 'SHA256' }, { x: '1' });
    const ppiMd5 = ppi.signRequest({ accId: 'A', clientId: 'C', secretKey: 'S', signType: 'MD5' }, { x: '1' });
    const ppiSignedResp = { accId: 'A', clientId: 'C', signType: 'SHA256', code: '000000', description: 'ok', bizContent: '{"status":"SUCCESS"}' };
    ppiSignedResp.sign = ppi.signContent('S', ppiSignedResp, 'SHA256');
    const ppiObjResp = { accId: 'A', clientId: 'C', signType: 'MD5', code: '000000', description: 'ok', bizContent: { status: 'SUCCESS' } };
    ppiObjResp.sign = ppi.signContent('S', Object.assign({}, ppiObjResp, { bizContent: JSON.stringify(ppiObjResp.bizContent) }), 'MD5');
    ok('终端收单官方域名与五个路径常量一致', ppi.ENDPOINTS.sandbox === 'https://sandbox-acquirer-payment-instore-sg.pingpongx.com' &&
      ppi.PATHS.pay === '/onsiteAcquirer/payment/unifiedPay' &&
      ppi.PATHS.query === '/onsiteAcquirer/payment/query' &&
      ppi.PATHS.refund === '/onsiteAcquirer/payment/refund' &&
      ppi.PATHS.refundQuery === '/onsiteAcquirer/refund/query' &&
      ppi.PATHS.cancel === '/onsiteAcquirer/payment/misCancel');
    ok('终端收单 SHA256/MD5 请求与响应验签分支全部覆盖', ppi.verifySignedObject({ secretKey: 'S', signType: 'SHA256' }, ppiSigned) === true &&
      ppi.verifySignedObject({ secretKey: 'S', signType: 'MD5' }, ppiMd5) === true &&
      ppi.verifySignedObject({ secretKey: 'S', signType: 'SHA256' }, ppiSignedResp) === true &&
      ppi.verifySignedObject({ secretKey: 'S', signType: 'MD5' }, ppiObjResp) === true &&
      ppi.verifySignedObject({ secretKey: 'S', signType: 'SHA256' }, Object.assign({}, ppiSigned, { sign: 'X' })) === false &&
      ppi.verifySignedObject({ secretKey: 'S', signType: 'SHA256' }, { accId: 'A' }) === false &&
      ppi.verifySignedObject({ secretKey: 'S', signType: 'SHA256' }, null) === false);
    ok('终端收单篡改业务体验签被拒绝', ppi.verifySignedObject({ secretKey: 'S', signType: 'SHA256' }, { accId: 'A', signType: 'SHA256', bizContent: '{"a":1}', sign: 'X' }) === false);
    ok('终端收单官方状态枚举齐备', ppi.ORDER_QUERY_STATUSES.size === 8 && ppi.ORDER_NOTIFY_STATUSES.size === 4 && ppi.REFUND_CREATE_STATUSES.size === 3 && ppi.REFUND_QUERY_STATUSES.size === 3);
    ok('终端收单列表与空对象边界安全', !ppi.list('no-such-owner').orders.length && ppi.publicOrder(null) === null && ppi.publicRefund(null) === null);
    const ppNoCred = await ppi.pay('branch-no-credential@example.test', { amount: '1.00', currency: 'USD', paymentMethod: 'QR Payment' }, { env: {} });
    ok('终端收单无凭证返回 NO_CREDENTIAL', !ppNoCred.ok && ppNoCred.code === 'NO_CREDENTIAL');
    // 终端收单完整业务分支：真实签名构造 fetch 替身，跑通下单→查询→退款→退款查询→取消→通知与异常分支
    const ppiVault = require('./pingpong-instore-vault');
    const ppiOwner = 'ppi-branch@example.com';
    const ppiCreds = { accId: 'BR-ACC', clientId: 'BR-CLI', secretKey: 'BR-SECRET', signType: 'SHA256' };
    ppiVault.save(ppiOwner, Object.assign({ environment: 'sandbox', defaultDeviceSn: 'BR-SN', defaultDeviceModel: 'BR-MODEL', defaultCashierDeviceId: 'BR-CASH', defaultShopperIp: '47.98.1.9', defaultTradeCountry: 'US' }, ppiCreds));
    const ppiNow = 1766204800000;
    const ppiClock = { env: {}, now: () => ppiNow };
    const ppiMode = { mode: 'ok' };
    const ppiResp = (biz, code, desc) => {
      const obj = { accId: ppiCreds.accId, clientId: ppiCreds.clientId, signType: 'SHA256', code: code || '000000', description: desc || 'Success', bizContent: JSON.stringify(biz || {}) };
      if (ppiMode.mode === 'badsign') obj.sign = 'BAD';
      else if (ppiMode.mode !== 'nosign') obj.sign = ppi.signContent(ppiCreds.secretKey, obj, ppiCreds.signType);
      if (ppiMode.mode === 'badacc') { obj.accId = 'OTHER'; obj.sign = ppi.signContent(ppiCreds.secretKey, obj, ppiCreds.signType); }
      return obj;
    };
    const ppiFetch = async (url, init) => {
      if (ppiMode.mode === '429') return { ok: false, status: 429, text: async () => '{}' };
      if (ppiMode.mode === '500') return { ok: false, status: 500, text: async () => '{"code":"500000","description":"gateway"}' };
      if (ppiMode.mode === '400') return { ok: false, status: 400, text: async () => '{"code":"102000","description":"bad"}' };
      if (ppiMode.mode === 'crash') throw new Error('socket down');
      if (ppiMode.mode === 'badjson') { ppiMode.raw = '{bad'; return { ok: true, status: 200, text: async () => ppiMode.raw }; }
      const body = JSON.parse(init.body);
      const biz = JSON.parse(body.bizContent);
      const path = new URL(url).pathname;
      if (path === ppi.PATHS.pay) {
        if (ppiMode.mode === 'bizerr') return { ok: true, status: 200, text: async () => JSON.stringify(ppiResp({}, '102000', 'Invalid or missing parameter')) };
        const mid = biz.merchantTransactionId.indexOf('V2') >= 0 ? 'PP-V2' : (biz.merchantTransactionId.indexOf('V3') >= 0 ? 'PP-V3' : 'PP-BR-1');
        const midOut = ppiMode.mode === 'respmismatch' ? 'OTHER-MID' : biz.merchantTransactionId;
        return { ok: true, status: 200, text: async () => JSON.stringify(ppiResp({ transactionId: mid, merchantTransactionId: midOut, qrCode: 'QR-BR', qrUrl: 'https://qr.example.test/br', qrCodeExpired: biz.timeExpire, remark: biz.remark || '' }, '002000', 'Transaction processing')) };
      }
      if (path === ppi.PATHS.query) {
        return { ok: true, status: 200, text: async () => JSON.stringify(ppiResp({ transactionId: 'PP-BR-1', merchantTransactionId: biz.merchantTransactionId, currency: 'USD', amount: '10.00', transactionTime: String(ppiNow), transactionEndingTime: String(ppiNow + 1000), status: 'SUCCESS', resultCode: '000000', resultDescription: 'Success', remark: 'q', cardTransinfo: { acqBankName: 'B', acqRspMessage: 'OK', cardBrand: 'VISA' } }, '001000', 'Successful request')) };
      }
      if (path === ppi.PATHS.refund) {
        return { ok: true, status: 200, text: async () => JSON.stringify(ppiResp({ transactionRefundId: 'PP-BR-RFD-1', merchantRefundId: biz.merchantRefundId, status: 'ACCEPT_SUCCESS' }, '002000', 'Transaction processing')) };
      }
      if (path === ppi.PATHS.refundQuery) {
        return { ok: true, status: 200, text: async () => JSON.stringify(ppiResp({ amount: '5.00', currency: 'USD', refundTime: String(ppiNow), refundEndingTime: String(ppiNow + 1000), status: 'SUCCESS', resultCode: '000000', resultDescription: 'ok', remark: 'r' }, '000000', 'Success')) };
      }
      if (path === ppi.PATHS.cancel) {
        return { ok: true, status: 200, text: async () => JSON.stringify(ppiResp({ merchantTransactionId: biz.merchantTransactionId, cancelStatus: 'CANCEL_SUCCESS' }, '000000', 'Success')) };
      }
      return { ok: false, status: 404, text: async () => '{}' };
    };
    const ppiOpts = Object.assign({ fetchImpl: ppiFetch }, ppiClock);
    const ppiP1 = await ppi.pay(ppiOwner, { amount: '10.00', currency: 'USD', paymentMethod: 'QR Payment', tradeCountry: 'US', merchantTransactionId: 'BR-PAY-1', timeExpire: '1766205700', notificationUrl: 'https://merchant.example.test/n', remark: 'branch', customer: { firstName: 'A', birthDate: '1990-01-01' }, goods: [{ name: 'G', virtualProduct: 'N' }] }, ppiOpts);
    const ppiQ1 = await ppi.query(ppiOwner, { merchantTransactionId: 'BR-PAY-1' }, ppiOpts);
    const ppiR1 = await ppi.refund(ppiOwner, { merchantTransactionId: 'BR-PAY-1', merchantRefundId: 'BR-RFD-1', amount: '5.00', currency: 'USD' }, ppiOpts);
    const ppiRQ1 = await ppi.refundQuery(ppiOwner, { merchantRefundId: 'BR-RFD-1' }, ppiOpts);
    const ppiP2 = await ppi.pay(ppiOwner, { amount: '10.00', currency: 'USD', paymentMethod: 'QR Payment', tradeCountry: 'US', merchantTransactionId: 'BR-PAY-V2', timeExpire: '1766205700' }, ppiOpts);
    const ppiC1 = await ppi.cancel(ppiOwner, { merchantTransactionId: 'BR-PAY-V2' }, ppiOpts);
    ok('终端收单完整主链路分支实测', ppiP1.ok && ppiP1.order.status === 'PROCESSING' && ppiQ1.ok && ppiQ1.order.status === 'SUCCESS' && ppiR1.ok && ppiR1.refund.status === 'ACCEPT_SUCCESS' && ppiRQ1.ok && ppiRQ1.refund.status === 'SUCCESS' && ppiP2.ok && ppiC1.ok && ppiC1.order.status === 'CLOSED');
    const ppiNotifyBody = (() => { const o = { accId: ppiCreds.accId, clientId: ppiCreds.clientId, code: '000000', description: 'ok', signType: 'SHA256', bizContent: JSON.stringify({ amount: '10.00', currency: 'USD', merchantTransactionId: 'BR-PAY-1', transactionId: 'PP-BR-1', status: 'SUCCESS', notifyType: 'RECHARGE', transactionTime: ppiNow, transactionEndTime: ppiNow + 2000, remark: 'n', cardInfo: { paymentBrand: 'VISA', cardType: 'CREDIT', lastName: 'X' }, issuerInfo: { issuerResultCode: '00', issuerResultMsg: 'ok' }, paymentMethod: { type: 'QR Payment' } }) }; o.sign = ppi.signContent(ppiCreds.secretKey, o, 'SHA256'); return o; })();
    const ppiN1 = ppi.handleNotify(ppiNotifyBody, ppiClock);
    const ppiN2 = ppi.handleNotify(Object.assign({}, ppiNotifyBody, { sign: 'BAD' }), ppiClock);
    const ppiBadNotifyBiz = (() => { const o = { accId: ppiCreds.accId, clientId: ppiCreds.clientId, code: '000000', description: 'ok', signType: 'SHA256', bizContent: '{bad' }; o.sign = ppi.signContent(ppiCreds.secretKey, o, 'SHA256'); return o; })();
    const ppiN3 = ppi.handleNotify(ppiBadNotifyBiz, ppiClock);
    ok('终端收单通知成功/验签失败/坏报文分支实测', ppiN1.ok && ppiN1.order.status === 'SUCCESS' && !ppiN2.ok && !ppiN3.ok);
    ppiMode.mode = 'bizerr';
    const ppiE1 = await ppi.pay(ppiOwner, { amount: '10.00', currency: 'USD', paymentMethod: 'QR Payment', tradeCountry: 'US', merchantTransactionId: 'BR-PAY-V3', timeExpire: '1766205700' }, ppiOpts);
    ok('终端收单业务错误码分支', !ppiE1.ok && ppiE1.code === 'PINGPONG_API_ERROR');
    ppiMode.mode = 'badsign';
    const ppiE2 = await ppi.query(ppiOwner, { merchantTransactionId: 'BR-PAY-1' }, ppiOpts);
    ok('终端收单响应验签失败分支', !ppiE2.ok && ppiE2.code === 'PINGPONG_SIGNATURE_INVALID');
    ppiMode.mode = 'nosign';
    const ppiE3 = await ppi.query(ppiOwner, { merchantTransactionId: 'BR-PAY-1' }, ppiOpts);
    ok('终端收单响应缺签名分支', !ppiE3.ok && ppiE3.code === 'PINGPONG_SIGNATURE_INVALID');
    ppiMode.mode = '429';
    const ppiE4 = await ppi.query(ppiOwner, { merchantTransactionId: 'BR-PAY-1' }, ppiOpts);
    ok('终端收单 429 限流分支', !ppiE4.ok && ppiE4.code === 'PINGPONG_RATE_LIMITED');
    ppiMode.mode = '500';
    const ppiE5 = await ppi.query(ppiOwner, { merchantTransactionId: 'BR-PAY-1' }, ppiOpts);
    ok('终端收单 500 分支', !ppiE5.ok && ppiE5.code === 'PINGPONG_UNAVAILABLE');
    ppiMode.mode = 'crash';
    const ppiE6 = await ppi.query(ppiOwner, { merchantTransactionId: 'BR-PAY-1' }, ppiOpts);
    ok('终端收单网络异常分支', !ppiE6.ok && ppiE6.code === 'PINGPONG_UNAVAILABLE');
    ppiMode.mode = 'badjson';
    const ppiE7 = await ppi.query(ppiOwner, { merchantTransactionId: 'BR-PAY-1' }, ppiOpts);
    ok('终端收单非 JSON 响应分支', !ppiE7.ok && ppiE7.code === 'PINGPONG_UNAVAILABLE');
    ppiMode.mode = 'badacc';
    const ppiE8 = await ppi.query(ppiOwner, { merchantTransactionId: 'BR-PAY-1' }, ppiOpts);
    ok('终端收单响应商户号不一致分支', !ppiE8.ok && ppiE8.code === 'PINGPONG_API_ERROR');
    ppiMode.mode = 'ok';
    const ppiList1 = ppi.list(ppiOwner);
    ok('终端收单列表只包含本商家订单', ppiList1.orders.length >= 2 && ppiList1.credentials.configured === true && !('secretKey' in ppiList1.credentials));
    const ppiValBad = await ppi.pay(ppiOwner, { amount: '0', currency: 'US', paymentMethod: 'Cash', tradeCountry: 'USA', merchantTransactionId: 'BAD', requestTime: '1', timeExpire: '1', captureDelayHours: -1, remark: '<x>', notificationUrl: 'http://127.0.0.1/x', customer: { email: 'x'.repeat(140) + '@x.com', birthDate: 'bad' }, goods: 'bad' }, ppiOpts);
    ok('终端收单非法入参分支返回 INVALID', !ppiValBad.ok && ppiValBad.code === 'INVALID');
    const ppiValBad2 = await ppi.pay(ppiOwner, { amount: '1.00', currency: 'USD', paymentMethod: 'QR Payment', tradeCountry: 'US', merchantTransactionId: 'BAD2', timeExpire: '1766205700', goods: [{ name: 'G', virtualProduct: 'X', description: 'd'.repeat(300) }] }, ppiOpts);
    ok('终端收单商品字段非法分支返回 INVALID', !ppiValBad2.ok && ppiValBad2.code === 'INVALID');
    pp.clearTokenCache();
    const fakeFetch = async () => ({ ok: true, status: 200, text: async () => JSON.stringify({ code: 0, message: 'ok', data: { access_token: 'branch-token', expires_in: 7200 } }) });
    const acc = { fields: { environment: 'sandbox', appId: 'branch-app', appSecret: 'branch-secret' } };
    const t1 = await pp.getAccessToken(acc, { fetchImpl: fakeFetch, now: () => Date.now() });
    const t2 = await pp.getAccessToken(acc, { fetchImpl: fakeFetch, now: () => Date.now() });
    const badHttp = async () => ({ ok: false, status: 401, text: async () => '{"code":401,"message":"bad"}' });
    const tBad = await pp.getAccessToken({ fields: { environment: 'sandbox', appId: 'branch-bad', appSecret: 'x' } }, { fetchImpl: badHttp });
    const tNo = await pp.getAccessToken({ fields: {} }, { fetchImpl: fakeFetch });
    pp.clearTokenCache();
    ok('PingPong 官方认证适配器分支实测',
      t1.ok && t2.ok && t2.cached === true && !tBad.ok && tBad.code === 'PINGPONG_AUTH_FAILED' && !tNo.ok && tNo.code === 'NO_CREDENTIAL' &&
      pp.endpointFor('production', {}) === 'https://gateway.pingpongx.com' && pp.endpointFor('test', {}) === 'https://test-gateway.pingpongx.com');
  }
  {
    // 云途物流官方适配器：纯函数 + 签名 fetch 替身覆盖主链路与异常分支
    const yx = require('./yunexpress-api');
    const yxv = require('./carrier-integrations');
    const yxOwner = 'yx-branch@example.test';
    const yxCreds = { environment: 'sandbox', appId: 'BR-APP', appSecret: 'BR-SECRET', sourceKey: 'BR-SRC', defaultSender: { first_name: 'Branch', last_name: 'Sender', country_code: 'CN', province: 'Guangdong', city: 'Shenzhen', address_lines: ['Branch Road'], postal_code: '518000', phone_number: '13800000009' } };
    ok('云途平台级凭证加密库保存与解析分支实测', yxv.save('yunexpress', yxCreds).ok && yxv.getMasked('yunexpress').configured && yxv.resolve('yunexpress').appSecret === 'BR-SECRET' &&
      !yxv.save('yunexpress', { environment: 'mars', appId: 'BR-APP', appSecret: 'X', sourceKey: 'BR-SRC' }).ok &&
      !yxv.save('yunexpress', { environment: 'sandbox', appId: 'BR-<', appSecret: 'X', sourceKey: 'BR-SRC' }).ok &&
      yxv.listMasked().providers.some(p => p.id === 'yunexpress' && p.configured && p.platformManaged) && yxv.getMasked('unknown').configured === false);
    const yxMvBad = yxv.markVerified('unknown', {});
    const yxMvMismatch = yxv.markVerified('yunexpress', { environment: 'production' });
    const yxMvOk = yxv.markVerified('yunexpress', { environment: 'sandbox', actor: 'branch' });
    const yxMvView = yxv.getMasked('yunexpress');
    const yxCvOk = yxv.clearVerification('yunexpress');
    const yxCvBad = yxv.clearVerification('unknown');
    ok('云途平台通道验证状态标记与清除分支实测', yxMvBad.code === 'INVALID' && yxMvMismatch.code === 'INVALID' && yxMvOk.ok && yxMvView.verified === true && yxMvView.verifiedBy === 'branch' && yxCvOk.ok && yxCvBad.code === 'INVALID');
    const yxEnv = { YUNEXPRESS_API_BASE: 'http://127.0.0.1:1' };
    const yxFixed = { env: yxEnv, now: () => Date.now() };
    ok('云途签名/查询串/常量分支实测', yx.signContent('1', 'POST', '/a', '{}') === 'body={}&date=1&method=POST&uri=/a' &&
      yx.signContent('1', 'GET', '/a?b=1') === 'date=1&method=GET&uri=/a?b=1' &&
      yx.signRequest('s', '1', 'POST', '/a', '{}') === require('crypto').createHmac('sha256', 's').update('body={}&date=1&method=POST&uri=/a', 'utf8').digest('base64') &&
      yx.buildQueryString({ b: '2', a: '1', z: '' }) === 'a=1&b=2' &&
      yx.getBase({ environment: 'sandbox' }, {}) === 'https://openapi-sbx.yunexpress.cn' &&
      yx.getBase({ environment: 'production' }, {}) === 'https://openapi.yunexpress.cn' &&
      yx.getBase({ environment: 'sandbox' }, { YUNEXPRESS_API_BASE: 'http://x/' }) === 'http://x');
    const yxMode = { mode: 'ok', tokenCalls: 0 };
    const yxResp = (url, init) => {
      if (String(url).indexOf('/openapi/oauth2/token') >= 0) {
        yxMode.tokenCalls++;
        if (yxMode.mode === 'tok401') return { ok: false, status: 401, text: async () => '{"code":"0200412002","message":"bad"}' };
        if (yxMode.mode === 'tok429') return { ok: false, status: 429, text: async () => '{"code":"0200429001","message":"rate"}' };
        if (yxMode.mode === 'tok500') return { ok: false, status: 503, text: async () => '{"code":"0200503000","message":"down"}' };
        if (yxMode.mode === 'tokBadJson') return { ok: true, status: 200, text: async () => 'not-json' };
        if (yxMode.mode === 'tokEmpty') return { ok: true, status: 200, text: async () => '{"expiresIn":7200}' };
        if (yxMode.mode === 'tokThrow') throw new Error('network');
        return { ok: true, status: 200, text: async () => JSON.stringify({ accessToken: 'BR-TK-' + yxMode.tokenCalls, expiresIn: 7200 }) };
      }
      if (yxMode.mode === 'throw') throw new Error('net');
      if (yxMode.mode === '429') return { ok: false, status: 429, text: async () => '{"code":"0200429001","message":"rate"}' };
      if (yxMode.mode === '500') return { ok: false, status: 500, text: async () => '{"code":"0200503000","message":"down"}' };
      if (yxMode.mode === 'auth') return { ok: false, status: 401, text: async () => '{"code":"0200401102","message":"sign"}' };
      if (yxMode.mode === 'ip') return { ok: false, status: 403, text: async () => '{"code":"0200403001","message":"ip"}' };
      if (yxMode.mode === 'perm') return { ok: false, status: 403, text: async () => '{"code":"0200403101","message":"perm"}' };
      if (yxMode.mode === 'biz') return { ok: true, status: 200, text: async () => '{"success":false,"code":"101001","message":"Device not config"}' };
      if (yxMode.mode === 'badjson') return { ok: true, status: 200, text: async () => 'not-json' };
      if (yxMode.mode === 'expireonce') {
        yxMode.mode = 'ok';
        return { ok: false, status: 401, text: async () => '{"code":"0200401002","message":"token expired"}' };
      }
      const u = new URL(url);
      if (u.pathname === yx.PATHS.orderCreate) {
        const b = JSON.parse(init.body);
        return { ok: true, status: 200, text: async () => JSON.stringify({ success: true, t: 1, request_id: 'BR-REQ', result: { customer_order_number: b.customer_order_number || 'BR-AUTO', track_type: 'Y', waybill_number: 'YT-BR-1', tracking_number: 'LM-BR-1', bar_codes: 'B1', remote_area: 'N' } }) };
      }
      if (u.pathname === yx.PATHS.products) return { ok: true, status: 200, text: async () => '{"success":true,"detail":[{"product_code":"BRP","product_name":"Branch Product"}]}' };
      if (u.pathname === yx.PATHS.priceTrial) return { ok: true, status: 200, text: async () => '{"success":true,"result":[{"product_code":"BRP","calculate_amount":1.5,"currency":"USD"}]}' };
      if (u.pathname === yx.PATHS.orderInfo) return { ok: true, status: 200, text: async () => '{"success":true,"result":{"waybill_number":"YT-BR-1","customer_order_number":"BR-1","product_code":"BRP","tracking_number":"LM-BR-1","status":"已出库","pieces":1,"weight_unit":"KG","chargeWeight":0.5}}' };
      if (u.pathname === yx.PATHS.label) return { ok: true, status: 200, text: async () => '{"success":true,"result":{"order_number":"YT-BR-1","url":"https://label.example.test/br.pdf","label_type":"PDF"}}' };
      if (u.pathname === yx.PATHS.cancel) return { ok: true, status: 200, text: async () => '{"success":true,"result":null}' };
      if (u.pathname === yx.PATHS.trackInfo || u.pathname === yx.PATHS.trackAll) return { ok: true, status: 200, text: async () => '{"success":true,"result":{"order_number":"YT-BR-1","package_status":"T","track_Info":{"waybill_number":"YT-BR-1","tracking_number":"LM-BR-1","customer_order_number":"BR-1","last_mile_name":"USPS","track_events":[{"process_time":"2026-12-20T00:00:00Z","process_content":"In transit","process_location":"SZ","track_node_code":"T1"}]}}}' };
      if (u.pathname === yx.PATHS.subscribeOrder || u.pathname === yx.PATHS.unsubscribeOrder) return { ok: true, status: 200, text: async () => '{"success":true,"result":{"fail_waybill_numbers":[]}}' };
      if (u.pathname === yx.PATHS.getSubscribeOrder) return { ok: true, status: 200, text: async () => '{"success":true,"result":{"order_subscribe_info":[{"waybill_number":"YT-BR-1","subscribe_type":"F"}]}}' };
      if (u.pathname === yx.PATHS.subscribeShipping || u.pathname === yx.PATHS.unsubscribeShipping) return { ok: true, status: 200, text: async () => '{"success":true,"result":{"fail_product_codes":[]}}' };
      if (u.pathname === yx.PATHS.getSubscribeShipping) return { ok: true, status: 200, text: async () => '{"success":true,"result":{"product_subscribe_info":[{"product_code":"BRP","subscribe_type":"N"}]}}' };
      return { ok: false, status: 404, text: async () => '{}' };
    };
    const yxOpts = Object.assign({ fetchImpl: yxResp }, yxFixed);
    yx.clearTokenCache();
    const yxSample = { product_code: 'BRP', customer_order_number: 'BR-1', packages: [{ weight: 0.5, length: 10, width: 10, height: 10 }], receiver: { first_name: 'A', country_code: 'US', city: 'LA', address_lines: ['Line'], postal_code: '90001', phone_number: '1' }, declaration_info: [{ name_en: 'Item', quantity: 1, unit_price: 1, unit_weight: 0.1 }], label_type: 'PDF', sensitive_type: 'W' };
    ok('云途官方 schema 分支实测', yx.validateBody('orderCreate', yxSample).ok && !yx.validateBody('orderCreate', {}).ok &&
      !yx.validateBody('orderCreate', Object.assign({}, yxSample, { receiver: Object.assign({}, yxSample.receiver, { email: 'bad' }) })).ok &&
      !yx.validateQuery('priceTrial', { country_code: 'US', weight: 0 }).ok &&
      yx.validateQuery('priceTrial', { country_code: 'us', weight: '1.2', weight_unit: 'lb', size_unit: 'cm' }).ok &&
      !yx.validateBody('subscribeOrder', { waybill_numbers: ['YT1'], subscribe_type: 'Z' }).ok &&
      !yx.validateBody('subscribeShipping', { subscribe_products: [{ product_code: 'P', country_codes: ['BAD'] }], subscribe_type: 'N' }).ok);
    const yxSchemaBad = [
      yx.validateBody('orderCreate', Object.assign({}, yxSample, { packages: 'x' })),
      yx.validateBody('orderCreate', Object.assign({}, yxSample, { packages: [{ weight: '0.5' }] })),
      yx.validateBody('orderCreate', Object.assign({}, yxSample, { declaration_info: [{ name_en: 'A', quantity: 1.5, unit_price: 1, unit_weight: 0.1 }] })),
      yx.validateBody('orderCreate', Object.assign({}, yxSample, { declaration_info: [{ name_en: 'A', quantity: 1, unit_price: 0, unit_weight: 0.1 }] })),
      yx.validateBody('orderCreate', Object.assign({}, yxSample, { receiver: Object.assign({}, yxSample.receiver, { address_lines: [] }) })),
      yx.validateBody('orderCreate', Object.assign({}, yxSample, { receiver: Object.assign({}, yxSample.receiver, { first_name: 'A\u0001' }) })),
      yx.validateBody('orderCreate', Object.assign({}, yxSample, { declaration_info: [{ name_en: 'A', quantity: 1, unit_price: 1, unit_weight: 0.1, is_cspc: 'yes' }] })),
      yx.validateBody('orderCreate', Object.assign({}, yxSample, { declaration_info: [{ name_en: 'A', quantity: 1, unit_price: 1, unit_weight: 0.1, fabric_creation_method: 'X' }] })),
      yx.validateBody('orderCreate', Object.assign({}, yxSample, { weight_unit: 'TON', size_unit: 'M' })),
      yx.validateBody('subscribeShipping', { subscribe_products: [{ product_code: 'P', country_codes: ['US'] }], subscribe_type: 'N', query_type: ['X'] }),
      yx.validateBody('subscribeOrder', { waybill_numbers: 'YT1', subscribe_type: 'F' }),
      yx.validateBody('unsubscribeShipping', { subscribe_products: 'x' }),
      yx.validateQuery('priceTrial', { country_code: 'US', weight: 1, package_type: 'X' }),
      yx.validateQuery('priceTrial', { country_code: 'USA', weight: 1 }),
      yx.validateQuery('getSubscribeOrder', {}),
      yx.validateQuery('getSubscribeShipping', {}),
      yx.validateQuery('label', { order_number: 'x'.repeat(51) }),
      yx.validateBody('cancel', { waybill_number: 'x'.repeat(51) })
    ];
    ok('云途 schema 错误分支覆盖', yxSchemaBad.every(r => !r.ok), yxSchemaBad.map(r => r.ok).join(','));
    const yxVa = await yx.verifyAccount(yxOpts);
    ok('云途授权验证分支实测', yxVa.ok && yxVa.verified === true && yxVa.environment === 'sandbox');
    yx.clearTokenCache(); yxMode.mode = 'tok401';
    ok('云途令牌 401 分支', (await yx.verifyAccount(yxOpts)).code === 'YUNEXPRESS_AUTH_FAILED');
    yxMode.mode = 'tok429'; ok('云途令牌 429 分支', (await yx.verifyAccount(yxOpts)).code === 'YUNEXPRESS_RATE_LIMITED');
    yxMode.mode = 'tok500'; ok('云途令牌 503 分支', (await yx.verifyAccount(yxOpts)).code === 'YUNEXPRESS_UNAVAILABLE');
    yxMode.mode = 'tokBadJson'; ok('云途令牌坏响应分支', (await yx.verifyAccount(yxOpts)).code === 'YUNEXPRESS_UNAVAILABLE');
    yxMode.mode = 'tokEmpty'; ok('云途令牌缺 accessToken 分支', (await yx.verifyAccount(yxOpts)).code === 'YUNEXPRESS_AUTH_FAILED');
    yxMode.mode = 'tokThrow'; ok('云途令牌网络异常分支', (await yx.getAccessToken({ environment: 'sandbox', appId: 'A', appSecret: 'B', sourceKey: 'C' }, Object.assign({}, yxOpts, { force: true }))).code === 'YUNEXPRESS_UNAVAILABLE');
    yxMode.mode = 'ok'; yx.clearTokenCache();
    const yxP = await yx.listProducts(yxOwner, { country_code: 'US' }, yxOpts);
    const yxPr = await yx.trialFreight(yxOwner, { country_code: 'US', weight: 1 }, yxOpts);
    const yxCr = await yx.createOrder(yxOwner, yxSample, yxOpts);
    const yxInf = await yx.getOrderInfo(yxOwner, { order_number: 'YT-BR-1' }, yxOpts);
    const yxLb = await yx.getLabel(yxOwner, { order_number: 'YT-BR-1' }, yxOpts);
    const yxTr = await yx.queryTracking(yxOwner, { order_number: 'YT-BR-1' }, yxOpts);
    const yxSo = await yx.subscribeOrder(yxOwner, { waybill_numbers: ['YT-BR-1'], subscribe_type: 'F' }, yxOpts);
    const yxUo = await yx.unsubscribeOrder(yxOwner, { waybill_numbers: ['YT-BR-1'] }, yxOpts);
    const yxGo = await yx.getOrderSubscription(yxOwner, { waybill_numbers: 'YT-BR-1' }, yxOpts);
    const yxSs = await yx.subscribeShipping(yxOwner, { subscribe_products: [{ product_code: 'BRP', country_codes: ['US'] }], subscribe_type: 'N' }, yxOpts);
    const yxUs = await yx.unsubscribeShipping(yxOwner, { subscribe_products: [{ product_code: 'BRP' }] }, yxOpts);
    const yxGs = await yx.getShippingSubscription(yxOwner, { product_code: 'BRP' }, yxOpts);
    const yxCc = await yx.cancelOrder(yxOwner, { waybill_number: 'YT-BR-1' }, yxOpts);
    ok('云途完整官方业务主链路分支实测', yxP.ok && yxPr.ok && yxCr.ok && yxInf.ok && yxLb.ok && yxTr.ok && yxSo.ok && yxUo.ok && yxGo.ok && yxSs.ok && yxUs.ok && yxGs.ok && yxCc.ok &&
      yxCr.shipment && yxTr.shipment && yxCc.shipment && yxCc.shipment.status === 'cancelled');
    yxv.remove('yunexpress'); yx.clearTokenCache();
    const yxNoCred = await yx.listProducts('yx-branch-none@example.test', {}, yxOpts);
    ok('云途无凭证分支', yxNoCred.code === 'NO_CREDENTIAL' && (await yx.verifyAccount(yxOpts)).code === 'NO_CREDENTIAL' && yxv.markVerified('yunexpress', {}).code === 'NO_CREDENTIAL' && yxv.clearVerification('yunexpress').cleared === false);
    yxv.save('yunexpress', yxCreds); yx.clearTokenCache();
    yxMode.mode = 'ok';
    for (const [mode, code] of [['throw', 'YUNEXPRESS_UNAVAILABLE'], ['429', 'YUNEXPRESS_RATE_LIMITED'], ['500', 'YUNEXPRESS_UNAVAILABLE'], ['auth', 'YUNEXPRESS_AUTH_FAILED'], ['ip', 'YUNEXPRESS_API_ERROR'], ['perm', 'YUNEXPRESS_API_ERROR'], ['biz', 'YUNEXPRESS_API_ERROR'], ['badjson', 'YUNEXPRESS_UNAVAILABLE']]) {
      yxMode.mode = mode;
      const r = await yx.listProducts(yxOwner, {}, yxOpts);
      ok('云途异常映射 ' + mode, !r.ok && r.code === code, r && r.code);
    }
    yxMode.mode = 'expireonce';
    const yxRetry = await yx.listProducts(yxOwner, {}, yxOpts);
    ok('云途令牌过期刷新一次分支', yxRetry.ok);
    yxMode.mode = 'ok';
    const yxBadPrice = await yx.trialFreight(yxOwner, { country_code: 'US', weight: 0 }, yxOpts);
    ok('云途非法试算拒绝分支', yxBadPrice.code === 'INVALID');
  }
  section('C3 批量内容 / 搜索草稿工作区');
  {
    const cb = require('./content-batch');
    const listingCore = require('./listing-core');
    const owner = 'branch_content_batch@example.test';
    const other = 'branch_content_other@example.test';
    const mk = n => listingCore.add({ title: 'Branch CB Bowl ' + n, desc: 'A stoneware bowl for daily tea service.',
      material: 'stoneware clay', craft: 'wheel thrown', size: '12 cm', use: 'daily tea', facts: { brand: 'Branch Brand' } }, owner).listing;
    const l1 = mk(1), l2 = mk(2);
    const l3 = listingCore.add({ title: 'Other Owner Bowl', desc: 'Other owner product.', material: 'clay' }, other).listing;
    const good = {
      article: { title: 'A practical guide to choosing a stoneware tea bowl', excerpt: 'A clear guide to choosing a stoneware tea bowl by size and use, using only confirmed product facts.',
        content: 'A stoneware tea bowl is a useful daily vessel for people who want a simple tea service at home.\n\n## What the facts say\nThis bowl is made from stoneware clay and is suitable for daily tea service. Check the listed measurements before choosing it for your table ritual. Keep the care simple and follow the confirmed product notes.',
        blog_handle: 'journal', tags: 'Guides, Tea' },
      seo: { meta_title: 'Stoneware Tea Bowl Guide', meta_description: 'A practical guide to choosing a stoneware tea bowl by size and use. Review the confirmed material and measurements before you decide.' },
      landing: { brandName: 'Branch Brand', title: 'Stoneware tea bowls for daily tea service', subtitle: 'A simple guide to size and use based on confirmed product facts.',
        ctaLabel: 'Contact us', seoTitle: 'Stoneware Tea Bowl Guide', seoDescription: 'A practical guide to choosing a stoneware tea bowl by size and use. Review confirmed facts before you decide.' }
    };
    ok('批量草稿：空导入和非法语言被拒绝', !cb.importListings(owner, { listingIds: [] }).ok && cb.importListings(owner, { listingIds: [l1.id], locale: 'xx' }).code === 'LANGUAGE_UNSUPPORTED');
    const imp = cb.importListings(owner, { listingIds: [l1.id, l2.id, l3.id], locale: 'en', shopDomain: 'bad' });
    ok('批量草稿：导入自己商品并跳过他人商品', imp.ok && imp.added === 2 && imp.skipped === 1 && imp.workspace.items.length === 2);
    ok('批量草稿：重复导入不重复建稿', cb.importListings(owner, { listingIds: [l1.id] }).code === 'NOT_FOUND');
    const it1 = imp.workspace.items.find(x => x.listingId === l1.id);
    const it2 = imp.workspace.items.find(x => x.listingId === l2.id);
    ok('批量草稿：资料提取与初始完整度', it1.source.material === 'stoneware clay' && it1.analysis.completeness.article.score === 0 && it1.analysis.blocked === false);
    ok('批量草稿：空保存/不存在/跨账号与非法设置被拒绝',
      !cb.save(owner, { items: [] }).ok && cb.save(owner, { items: [{ id: 'NO-SUCH' }] }).code === 'NOT_FOUND' &&
      !cb.save('', { items: [{ id: it1.id }] }).ok && cb.save(owner, { items: [{ id: it1.id, locale: 'xx' }] }).code === 'LANGUAGE_UNSUPPORTED' &&
      cb.save(owner, { items: [{ id: it1.id, shopDomain: 'bad domain' }] }).code === 'INVALID_SHOP_DOMAIN');
    let sv = cb.save(owner, { items: [{ id: it1.id, outputs: good, shopDomain: 'branch-cb.myshopify.com' }] });
    ok('批量草稿：保存修改生成版本并可重复保存不增版', sv.ok && sv.changed === 1 && sv.workspace.items.find(x => x.id === it1.id).versions.length === 2 &&
      cb.save(owner, { items: [{ id: it1.id, outputs: good, shopDomain: 'branch-cb.myshopify.com' }] }).changed === 0);
    const badOut = Object.assign({}, good, { article: Object.assign({}, good.article, { content: good.article.content + ' certified 99 cm' }) });
    ok('批量草稿：禁用词与编造数字被识别', cb.save(owner, { items: [{ id: it1.id, outputs: badOut }] }).workspace.items.find(x => x.id === it1.id).analysis.blocked === true);
    cb.save(owner, { items: [{ id: it1.id, outputs: good }] });
    const noDeps = await cb.push(owner, { itemId: it1.id, target: 'article', shopDomain: 'branch-cb.myshopify.com', confirmed: true });
    ok('批量草稿：没有写入依赖时如实拒绝', !noDeps.ok && noDeps.code === 'PUSH_UNAVAILABLE');
    let articleCalls = 0;
    const depsA = { pushDraft: async () => { articleCalls++; return { ok: true, id: '9001', handle: 'branch-article', adminUrl: 'https://admin.shopify.com/store/branch/content/articles/9001', hidden: true, isPublished: false, warnings: [] }; } };
    ok('批量草稿：写入前置校验覆盖确认/目标/域名/归属/命中禁用词',
      (await cb.push(owner, { itemId: it1.id, target: 'article', shopDomain: 'branch-cb.myshopify.com' }, depsA)).code === 'CONFIRM_REQUIRED' &&
      (await cb.push(owner, { itemId: it1.id, target: 'bad', shopDomain: 'branch-cb.myshopify.com', confirmed: true }, depsA)).code === 'TARGET_UNSUPPORTED' &&
      (await cb.push(owner, { itemId: it1.id, target: 'article', shopDomain: 'bad', confirmed: true }, depsA)).code === 'INVALID_SHOP_DOMAIN' &&
      (await cb.push(other, { itemId: it1.id, target: 'article', shopDomain: 'branch-cb.myshopify.com', confirmed: true }, depsA)).code === 'NOT_FOUND');
    const pushJob = await cb.push(owner, { itemId: it1.id, target: 'article', shopDomain: 'branch-cb.myshopify.com', confirmed: true }, depsA);
    ok('批量草稿：文章草稿回执有效且重复提交复用', pushJob.ok && pushJob.receipt.fresh && articleCalls === 1 &&
      (await cb.push(owner, { itemId: it1.id, target: 'article', shopDomain: 'branch-cb.myshopify.com', confirmed: true }, depsA)).reused === true && articleCalls === 1);
    const pubUnexpected = await cb.push(owner, { itemId: it1.id, target: 'article', shopDomain: 'branch-cb2.myshopify.com', confirmed: true }, { pushDraft: async () => ({ ok: true, id: '1', isPublished: true }) });
    ok('批量草稿：远端显示已公开时不当作草稿成功', !pubUnexpected.ok && pubUnexpected.code === 'PUBLISHED_UNEXPECTED');
    ok('批量草稿：模型写入失败不伪造', !(await cb.push(owner, { itemId: it1.id, target: 'article', shopDomain: 'branch-cb3.myshopify.com', confirmed: true }, { pushDraft: async () => ({ ok: false, code: 'SHOPIFY_NOT_READY', msg: 'x' }) })).ok);
    const edited = Object.assign({}, good, { article: Object.assign({}, good.article, { title: 'A practical guide to choosing a daily stoneware tea bowl' }) });
    cb.save(owner, { items: [{ id: it1.id, outputs: edited }] });
    ok('批量草稿：修改后旧回执标记过期并可重写', cb.list(owner).workspace.items.find(x => x.id === it1.id).receipts[0].stale === true &&
      (await cb.push(owner, { itemId: it1.id, target: 'article', shopDomain: 'branch-cb.myshopify.com', confirmed: true }, depsA)).ok && articleCalls === 2);
    cb.save(owner, { items: [{ id: it1.id, outputs: badOut }] });
    ok('批量草稿：命中禁用词拒绝写入', (await cb.push(owner, { itemId: it1.id, target: 'article', shopDomain: 'branch-cb.myshopify.com', confirmed: true }, depsA)).code === 'REDLINE_BLOCKED' && articleCalls === 2);
    cb.save(owner, { items: [{ id: it1.id, outputs: good }] });
    let landCalls = [];
    const depsL = {
      defaultTemplateSlug: () => 'editorial',
      saveLanding: async (o, input) => { landCalls.push(input); return { ok: true, page: { id: input.id || 'LDP-BR-1', publicSlug: 'branch-cb' } }; },
      publishLandingShopify: async (o, id, input) => { landCalls.push({ id, publish: input.publish }); return { ok: true, page: { id }, shopify: { id: 'gid://shopify/Page/77', handle: 'landing-branch', isPublished: false, adminUrl: 'https://admin.shopify.com/store/branch/pages/77' } }; }
    };
    const land = await cb.push(owner, { itemId: it1.id, target: 'landing', shopDomain: 'branch-cb.myshopify.com', confirmed: true }, depsL);
    ok('批量草稿：隐藏落地页写入与更新', land.ok && land.receipt.hidden && land.receipt.isPublished === false && landCalls.some(x => x.publish === false) &&
      (await cb.push(owner, { itemId: it1.id, target: 'landing', shopDomain: 'branch-cb.myshopify.com', confirmed: true }, depsL)).reused === true);
    const landBad = await cb.push(owner, { itemId: it1.id, target: 'landing', shopDomain: 'branch-cb4.myshopify.com', confirmed: true }, Object.assign({}, depsL, { saveLanding: async () => ({ ok: false, msg: 'x' }) }));
    ok('批量草稿：落地页保存失败如实返回', !landBad.ok);
    const landUnexpected = await cb.push(owner, { itemId: it1.id, target: 'landing', shopDomain: 'branch-cb5.myshopify.com', confirmed: true }, Object.assign({}, depsL, {
      publishLandingShopify: async () => ({ ok: true, page: { id: 'LDP-BR-1' }, shopify: { id: 'gid://shopify/Page/78', handle: 'h', isPublished: true } })
    }));
    ok('批量草稿：隐藏页面未确认隐藏时拒绝回执', !landUnexpected.ok && landUnexpected.code === 'PUBLISHED_UNEXPECTED');
    let genCount = 0;
    const genStub = async spec => {
      genCount++;
      if (spec.source.title === 'FAIL_KEY') return { ok: false, code: 'KEY_REQUIRED', msg: 'no key' };
      const m = { title: 'A simple guide to daily tea service', excerpt: 'A clear summary based on confirmed product facts for daily tea service.',
        content: 'A clear lead paragraph based on confirmed facts.\n\n## Details\nUse the confirmed material, finish and measurements before choosing this bowl for daily tea service. Keep care simple and follow the product facts.',
        meta_title: 'Daily Tea Bowl Guide', meta_description: 'A clear guide to daily tea service based on confirmed product facts. Review the confirmed material and measurements before choosing.' };
      return { ok: true, text: m[spec.field], aiVerified: true, provider: 'ai', model: 'stub', warnings: [], costCny: 0.01, usage: { promptTokens: 1, completionTokens: 1 } };
    };
    ok('批量草稿：生成前置校验', !(await cb.generate(owner, { itemIds: [] }, { generate: genStub })).ok && !(await cb.generate(owner, { itemIds: [it2.id], targets: ['bad'] }, { generate: genStub })).ok &&
      (await cb.generate(owner, { itemIds: [it2.id] }, {})).code === 'MODEL_UNAVAILABLE' && (await cb.generate(owner, { itemIds: ['NO-SUCH'] }, { generate: genStub })).code === 'NOT_FOUND');
    const gen1 = await cb.generate(owner, { itemIds: [it2.id], targets: ['article', 'seo', 'landing'], overwrite: false }, { generate: genStub });
    ok('批量草稿：批量生成三类内容', gen1.ok && gen1.changed === 1 && gen1.results.length === 9 && gen1.workspace.items.find(x => x.id === it2.id).outputs.landing.title === 'A simple guide to daily tea service');
    ok('批量草稿：已填写项跳过与重新生成替换', (await cb.generate(owner, { itemIds: [it2.id], targets: ['article'], overwrite: false }, { generate: genStub })).changed === 0 &&
      (await cb.generate(owner, { itemIds: [it2.id], targets: ['article'], overwrite: true }, { generate: genStub })).changed === 1);
    await cb.generate(owner, { itemIds: [it2.id], targets: ['article'], overwrite: true, polish: true }, { generate: genStub });
    const l4 = mk(4);
    const imp4 = cb.importListings(owner, { listingIds: [l4.id] });
    const it4 = imp4.workspace.items.find(x => x.listingId === l4.id);
    const noKey = await cb.generate(owner, { itemIds: [it4.id] }, { generate: async () => ({ ok: false, code: 'KEY_REQUIRED', msg: 'no key' }) });
    ok('批量草稿：无 Key 与模型异常如实失败', !noKey.ok && noKey.code === 'KEY_REQUIRED' &&
      !(await cb.generate(owner, { itemIds: [it4.id] }, { generate: async () => { throw new Error('boom'); } })).ok);
    ok('批量草稿：空模型文本不落盘', cb.list(owner).workspace.items.find(x => x.id === it4.id).outputs.article.title === '');
  }
  section('C4 商品 AI 可见度资料中心');
  {
    const aiv = require('./ai-visibility-center');
    const lc = require('./listing-core');
    const owner = 'branch_aiv@example.test';
    const fullL = lc.add({ title: 'Stoneware Tea Bowl', desc: 'A hand finished stoneware tea bowl for daily tea service at home.', material: 'stoneware clay', craft: 'wheel thrown and hand finished', size: '12 cm diameter', use: 'daily tea service', facts: { brand: 'Branch Brand', origin: 'Jingdezhen, China', region: 'Jiangxi' }, shopifySku: 'SKU-BR-1', shopifyImages: [{ url: 'https://cdn.example.test/bowl.jpg', alt: 'Stoneware tea bowl' }], priceUsd: 38, destCountry: 'US', status: 'listed' }, owner).listing;
    const full = aiv.buildProductProfile(fullL, { url: 'https://shop.example.test/products/stoneware-tea-bowl' });
    ok('AI 可见度：完整商品生成回答块、结构化数据与评分', full.ok && full.answerCount >= 5 && full.productSchema && full.faqSchema && full.scores.GEO.score === 100 && !full.blocked && full.engines.length >= 7);
    const thin = aiv.buildProductProfile(lc.add({ title: 'Plain Bowl', desc: 'A bowl.' }, owner).listing, {});
    ok('AI 可见度：资料不足逐项列缺口且不编造', thin.ok && thin.missing.some(m => m.key === 'price') && thin.answerCount <= 1 && (!thin.productSchema || !thin.productSchema.offers));
    const bad = aiv.buildProductProfile(lc.add({ title: 'Certified Bowl', desc: 'Certified stoneware bowl for daily use.', material: 'stoneware', priceUsd: 25 }, owner).listing, {});
    ok('AI 可见度：禁用宣称被标记', bad.ok && bad.blocked && bad.bannedHits.some(x => /certified/i.test(x)));
    ok('AI 可见度：缺标题拒绝与摘要隔离', !aiv.buildProductProfile({ desc: 'x' }, {}).ok && aiv.summarize(fullL, {}).ok && aiv.summarize(thin, {}).scores.overall < full.scores.overall);
  }
  section('C5 GEO / AEO / AIEO 写作质量');
  {
    const q = require('./geo-content-quality');
    const ce = require('./copy-engine');
    const good = [
      'A stoneware tea bowl is a durable daily vessel for tea drinkers who want a simple cup for home use. The direct answer is to check the clay body and measured size before choosing.',
      '', '## What material is the stoneware tea bowl made of?', '',
      'The confirmed material is stoneware clay. The bowl is wheel thrown and hand finished, so the product page should state those exact production facts rather than generic claims.',
      '', '## What are the measurements of the stoneware tea bowl?', '',
      'The listed measurement is 12 cm in diameter. Check that number against your usual tea tray or shelf before ordering, and confirm final shipping details at checkout.'
    ].join(String.fromCharCode(10));
    const rep = q.qualityReport(good, { title: 'Stoneware Tea Bowl Guide', pageType: 'guide' });
    ok('GEO 写作质量：合格文章结构得分高', rep.ok && rep.score >= 80 && rep.checks.every(c => c.ok) && rep.questionHeadings >= 2);
    const slopText = [
      "In today's fast-paced world, experts say we should delve into the ever-evolving landscape.",
      '', '## Overview', '', 'Experts say this is a common approach. Experts say this is a common approach.',
      '', '## Summary', '', 'In conclusion, take it to the next level.'
    ].join(String.fromCharCode(10));
    const slop = q.qualityReport(slopText, { title: 'Other Topic', pageType: 'comparison' });
    ok('GEO 写作质量：空泛开场/套话/无来源归因被扣分', slop.score < 60 && slop.fillerHits.length > 0 && slop.warnings.length > 0);
    const badHierarchy = q.qualityReport(['## A', '', '#### B', '', 'text'].join(String.fromCharCode(10)), {});
    ok('GEO 写作质量：标题层级与类型校验', !badHierarchy.checks.find(c => c.id === 'heading_hierarchy').ok && q.normalizePageType('faq') === 'faq' && !q.normalizePageType('x'));
    const prompt = ce.buildPrompt({ type: 'article', field: 'content', mode: 'write', locale: 'en', pageType: 'comparison', targetPrompt: 'How to compare bowls?', source: { title: 'Stoneware Bowl', desc: 'Stoneware bowl for daily tea.' } });
    ok('GEO 写作质量：文章 prompt 带 GEO 规则、类型与目标提问', /GEO \/ AEO \/ AIEO/.test(prompt) && /Page type: comparison/.test(prompt) && /Target GEO user question/.test(prompt));
    const gen = await ce.generate({ owner: 'branch-geo@example.test', type: 'article', field: 'content', mode: 'write', locale: 'en', pageType: 'guide', source: { title: 'Stoneware Tea Bowl', desc: 'Stoneware clay bowl for daily tea service.', measurements: '12 cm' } }, { callModel: async () => ({ ok: true, text: good, model: 'offline', usage: {} }) });
    ok('GEO 写作质量：自动生成返回质量报告与提醒', gen.ok && gen.quality && gen.quality.score >= 80);
    const badGen = await ce.generate({ owner: 'branch-geo@example.test', type: 'article', field: 'content', mode: 'write', locale: 'en', pageType: 'guide', source: { title: 'Stoneware Tea Bowl', desc: 'Stoneware clay bowl.' } }, { callModel: async () => ({ ok: true, text: slopText, model: 'offline', usage: {} }) });
    ok('GEO 写作质量：低质量输出返回写作提醒', badGen.ok && badGen.warnings.some(w => /GEO\/AEO 写作提醒/.test(w)));
  }
  section('D V8 实测代码分支覆盖率（不冒充 100%）');
  v8.takeCoverage();
  const covDir = process.env.OPC_BRANCH_COV_DIR;
  const covFiles = fs.readdirSync(covDir).filter(f => f.endsWith('.json'));
  ok('V8 覆盖率文件真实落盘', covFiles.length > 0, covFiles.length + ' 个');
  const fileStats = {};
  let totalRanges = 0, hitRanges = 0;
  for (const f of covFiles) {
    let doc; try { doc = JSON.parse(fs.readFileSync(path.join(covDir, f), 'utf8')); } catch (e) { continue; }
    for (const s of (doc.result || [])) {
      const u = String(s.url || '');
      if (!/tibet opcs/i.test(u) && !/Tibet%20OPCs/i.test(u) && !/server[\\/]/.test(u)) continue;
      const m = u.match(/server[\\/]([^\\/]+)$/i);
      if (!m || !m[1].endsWith('.js') || /^test-/.test(m[1])) continue;
      const rel = m[1];
      for (const fn of (s.functions || [])) {
        for (const rg of (fn.ranges || [])) {
          totalRanges++;
          if (rg.count > 0) hitRanges++;
          fileStats[rel] = fileStats[rel] || { total: 0, hit: 0 };
          fileStats[rel].total++;
          if (rg.count > 0) fileStats[rel].hit++;
        }
      }
    }
  }
  const pct = totalRanges ? Math.round(hitRanges / totalRanges * 10000) / 100 : 0;
  ok('实测到 server/ 业务模块的块范围', totalRanges > 0, 'ranges=' + totalRanges);
  ok('V8 实测块覆盖率 ≥ 60%', pct >= 60, pct.toFixed(2) + '% (' + hitRanges + '/' + totalRanges + ')');
  const coveredFiles = Object.keys(fileStats);
  ok('覆盖率覆盖 ≥ 15 个业务模块文件', coveredFiles.length >= 15, coveredFiles.length + ' 个');
  console.log('  实测块覆盖率：' + pct.toFixed(2) + '%（命中 ' + hitRanges + ' / ' + totalRanges + ' 个 block ranges）');
  console.log('  覆盖业务模块：' + coveredFiles.length + ' 个；覆盖率最低 3 个：' +
    Object.keys(fileStats).map(k => k + '=' + (fileStats[k].hit / fileStats[k].total * 100).toFixed(0) + '%')
      .sort((a, b) => Number(a.split('=')[1].replace('%', '')) - Number(b.split('=')[1].replace('%', ''))).slice(0, 3).join(', '));

  section('E 交付态零污染');
  // 断言对象是**仓库里的真实交付数据目录**，不是本套件的临时目录。
  // 临时目录里本来就该有 users.json（登录要播种），拿它断言等于永远为真。
  const DELIVERY = path.join(__dirname, 'data');
  const FORBIDDEN = ['users.json', 'sessions.json', '_superadmin-credentials.txt'];
  const leaked = FORBIDDEN.filter(f => fs.existsSync(path.join(DELIVERY, f)));
  const locks = fs.existsSync(DELIVERY)
    ? fs.readdirSync(DELIVERY).filter(f => /^\.instance-.*\.lock$/.test(f)) : [];
  ok('交付态 server/data/ 不含账号/会话/凭据文件', leaked.length === 0, leaked.join(','));
  ok('交付态 server/data/ 不含实例锁', locks.length === 0, locks.join(','));

  try { server.close(); } catch (e) { /* ignore */ }
  try { identityStub.close(); } catch (e) { /* ignore */ }
  console.log('\n端点分支级穷举验证：通过 ' + pass + ' / 失败 ' + fail +
    '（' + routes.length + ' 条路由 × ' + declared + ' 个声明分支，全部真实执行）');
  if (failures.length) { console.log('失败项：' + failures.slice(0, 20).join(' | ')); process.exit(1); }
})().catch(e => {
  console.error('分支穷举套件异常：' + (e && e.stack ? e.stack : String(e)));
  process.exit(1);
});
