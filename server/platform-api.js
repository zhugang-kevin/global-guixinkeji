// ============================================================
// platform-api.js — 统一后端入口
// ------------------------------------------------------------
// 架构：所有"写"操作统一经由 exec.js（契约 → 边界 → 变更上下文 → 治理
//       → 执行 → 哈希链 → 可观测 → 总线事件），不再直接调 core。
//       这样模块总线 / 哈希链 / 边界 / 治理 / 契约 / 可观测才真正在产品
//       路径上生效，而不是"诊断端点里的空壳"。
// 零依赖（仅 Node 内置 http / crypto），免 npm install，离线可跑。
// 启动：node platform-api.js   （端口 PORT 或 3001）
// ============================================================
const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const PLATFORM_VERSION = require('./package.json').version;
const core = require('./redline-core');
const rulepacks = require('./rulepack-core');
const auth = require('./auth-core');
const supabaseAuth = require('./supabase-auth');
const flow = require('./flow-service');
const growth = require('./growth-service');
const settlement = require('./settlement-core');
const customs = require('./customs-core');
const logistics = require('./logistics-core');
const yunexpressApi = require('./yunexpress-api');
const carrierIntegrations = require('./carrier-integrations');
const platformServiceCatalog = require('./platform-service-catalog');
const customsChannelConfig = require('./customs-channel-config');
const listing = require('./listing-core');
const catalogImport = require('./catalog-import');
const supplierImport = require('./supplier-import');
const batchAutoPublish = require('./batch-auto-publish');
const review = require('./review-core');
const signoff = require('./signoff-core');
const storeCore = require('./store-core');
const platforms = require('./platforms');
const csvCore = require('./csv-core');
const handoff = require('./handoff-core');
const explore = require('./explore-core');
const selectCore = require('./select-core');
const freightApi = require('./freight-api');
const pingpongSync = require('./pingpong-sync');
const pingpongApi = require('./pingpong-api');
const pingpongInStore = require('./pingpong-instore');
const store = require('./store');
const planLimits = require('./plan-limits');
const quotaCore = require('./quota-core');
const security = require('./security-core');
const backup = require('./backup-core');
const shopifyJobs = require('./shopify-jobs');
const shopifyOptimize = require('./shopify-optimize');
const shopifyCore = require('./shopify-core');
const shopifyVault = require('./shopify-vault');
const shopifyClient = require('./shopify-client');
const shopifyService = require('./shopify-service');
const shopifyWebhook = require('./shopify-webhook');
const shopifySync = require('./shopify-sync');
const shopifyReconcile = require('./shopify-reconcile');
const shopifyAuto = require('./shopify-auto');
const shopifyDelivery = require('./shopify-delivery-core');
const shopifyOAuth = require('./shopify-oauth');
const shopifyConnect = require('./shopify-connect');
const shopifyCompliance = require('./shopify-compliance');
const shopifyIdToken = require('./shopify-id-token');
const shopifyEmbeddedStore = require('./shopify-embedded-store');
const shopifyBilling = require('./shopify-billing');
const shopifyAppLikes = require('./shopify-app-likes');
const shopifyEmbeddedPage = require('./shopify-embedded-page');
const themePackages = require('./theme-packages');
const landingPages = require('./landing-pages');
const officialSites = require('./official-sites');
const legalPages = require('./legal-pages');
const growthSystem = require('./growth-system');
const publicDiscovery = require('./public-discovery');
const shopifyBlog = require('./shopify-blog');
const merchantLanding = require('./merchant-landing');
const contentDistribution = require('./content-distribution');
const appRecommendations = require('./app-recommendations');
const productSchema = require('./product-schema');
const aiVisibility = require('./ai-visibility-center');
const aiVisibilityMonitor = require('./ai-visibility-monitor');
const contentScore = require('./content-score');
const onboardingProgress = require('./onboarding-progress');
const retrospective = require('./retrospective');
const planService = require('./plan-service');

// 生态系统层
const bus = require('./ecosystem-bus');
const hc = require('./hashchain');
const obs = require('./observability');
const boundary = require('./boundary');
const governance = require('./governance');
const pipeline = require('./pipeline');
const seo = require('./seo-auditor');
const contracts = require('./contracts');
const semantic = require('./semantic');
const exec = require('./exec');
const changes = require('./change-context');
const support = require('./support-core');
const nodes = require('./ecosystem-nodes');
const rpa = require('./rpa-core');
const ai = require('./ai-core');
const aiKey = require('./ai-key');
const imageAi = require('./image-ai');
const copyEngine = require('./copy-engine');
const languagePolicy = require('./language-policy');
const copyDrafts = require('./copy-drafts');
const contentBatch = require('./content-batch');
const shopifyDraftPush = require('./shopify-draft-push');
const photoWorkflow = require('./photo-workflow');
const usageClient = require('./usage-client');
require('./ecosystem-bootstrap').bootstrap();

const PORT = Number(process.env.OPC_PORT || process.env.PORT || 3001);
// 桌面单机部署：默认只监听本机回环地址，不对外暴露。
// 需要局域网访问时显式设 HOST=0.0.0.0（并同步配置 CORS_ORIGINS）。
const HOST = process.env.HOST || '127.0.0.1';
// 前端静态资源目录（同端口提供，实现"一个命令 = 一个桌面系统"）
const APP_DIR = path.join(__dirname, '..', 'app');
// 统一账号中心：门户签发一次性票据，本服务拿票据去核销后落本地会话。
const SSO_SECRET = process.env.SSO_SECRET || '';
const IDENTITY_URL = String(process.env.IDENTITY_URL || 'https://guixinkeji.cn').replace(/\/+$/, '');
// 同一套应用挂两个域名：global=外贸系统，ecom=出海帮。门户授权按域名分别校验。
const SSO_APP_KEYS = { 'global.guixinkeji.cn': 'global', 'ecom.guixinkeji.cn': 'ecom' };
function ssoAppKeyOf(req) {
  const h = hostOf(req && req.headers && req.headers.host);
  return SSO_APP_KEYS[h] || 'global';
}
// GLOBAL 站点默认独立认证（Supabase）；其他站点/本地测试保留原方式。
// GLOBAL 始终独立。仅在其他域名（含本地隔离测试）允许选择本地登录。
function authProviderFor(req) {
  const h = hostOf(req && req.headers && req.headers.host).replace(/\.$/, '');
  const independent = String(process.env.OPC_AUTH_PROVIDER || '').trim().toLowerCase() === 'supabase';
  return h === 'global.guixinkeji.cn' || independent ? 'supabase' : 'local';
}
function identityFailureStatus(code) {
  if (code === 'RATE_LIMITED') return 429;
  if (['AUTH_NOT_CONFIGURED', 'AUTH_SERVICE_UNAVAILABLE', 'AUTH_SERVICE_ERROR'].includes(code)) return 503;
  if (code === 'ACCOUNT_CONFLICT') return 409;
  if (['EMAIL_NOT_VERIFIED', 'TEAM_ONLY', 'NOT_AUTHORIZED', 'EXPIRED'].includes(code)) return 403;
  if (code === 'AUTH' || code === 'MFA_REQUIRED') return 401;
  return 400;
}
async function registerIndependent(fields) {
  if (!supabaseAuth.config().configured) return { ok: false, code: 'AUTH_NOT_CONFIGURED', msg: '账号服务尚未配置，请联系平台负责人' };
  const email = String(fields.email || '').trim().toLowerCase();
  const { displayName, password } = fields;
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || email.length > 254) return { ok: false, code: 'INVALID', msg: '邮箱格式不正确' };
  if (password.length < 6 || password.length > 200) return { ok: false, code: 'WEAK_PASSWORD', msg: '密码请使用 6–200 位' };
  if (!supabaseAuth.inTeam(email)) return supabaseAuth.teamOnly();
  const out = await supabaseAuth.signUp({ email, password, displayName });
  if (!out.ok) return { ok: false, code: out.code, msg: out.msg };
  const bound = auth.bindSupabaseUser({ supabaseUser: out.user, displayName, registration: out.verificationRequired });
  if (!bound.ok) return bound;
  // Only provider acceptance; never present this as inbox delivery.
  return {
    ok: true, user: { username: email, email, role: 'user', authorized: false, plan: 'starter', emailVerified: !!bound.user.emailVerified },
    authProvider: 'supabase', verificationRequired: out.verificationRequired,
    accepted: !!out.verificationRequired, delivered: false, mailStatus: out.verificationRequired ? 'accepted' : 'not_required',
    verificationNote: out.verificationNote, mailService: 'supabase'
  };
}
// 同一套应用两个站点，品牌名必须跟着域名走，否则 ecom 打开还是“外贸系统”。
// global 沿用后台可改的品牌（brand.json），ecom 固定为“出海帮”。
const ECOM_BRAND = {
  mark: '帮', title: '出海帮',
  subtitle: '跨境电商系统', fullTitle: '出海帮 · 跨境电商系统'
};
function brandForHost(req) {
  const base = rulepacks.brand();
  if (ssoAppKeyOf(req) !== 'ecom') return base;
  return Object.assign({}, base, ECOM_BRAND);
}
// 请求体上限（CSV 批量导入是最大消费者，给到 8MB）
const MAX_BODY_BYTES = Number(process.env.MAX_BODY_BYTES || 8 * 1024 * 1024);
// 内存请求日志环形缓冲（只留最近 200 条，不落盘、不占内存）
const REQUEST_LOG_MAX = 200;
const requestLog = [];
const STARTED_AT = Date.now();

// CORS：桌面部署下前端与 API 同源（同端口），CORS 只在"用 file:// 直接打开
// 前端"或"前后端分端口"时才必要。
// 旧实现硬编码 '*' —— 任何人开的网页都能打你的接口。现在支持白名单：
//   CORS_ORIGINS=https://a.com,https://b.com   未配置时保持宽松（桌面单机）
const ALLOWED_ORIGINS = (process.env.CORS_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean);

// ---- 域名 / 服务隔离（真实硬拦截，不是文档声明）----
// 背景：本机可能同时跑多个域名/多个项目，或由反向代理把多个域名指向同一个端口。
// 若不校验 Host，任何一个解析到本机的域名（含 DNS rebinding）都能读到本系统页面与接口。
// 规则：默认**只接受回环 Host**；需要别的域名落到本服务时，必须在 OPC_HOST_ALLOWLIST
//       （或 CORS_ORIGINS 的来源主机名）里显式列出，未列出的 Host 一律 403。
// 注意：这只管「落到本服务的请求」，不读写其它项目或共享服务器上的 Nginx/vhost 配置。
const HOST_ALLOWLIST = (process.env.OPC_HOST_ALLOWLIST || '')
  .split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
const LOOPBACK_HOSTS = ['127.0.0.1', 'localhost', '::1'];
function hostOf(raw) {
  let h = String(raw || '').trim().toLowerCase();
  if (!h) return '';
  if (h.charAt(0) === '[') { const i = h.indexOf(']'); return i > 0 ? h.slice(1, i) : h; }
  const i = h.lastIndexOf(':');
  return i > 0 ? h.slice(0, i) : h;
}
function buildAllowedHosts() {
  const set = new Set(LOOPBACK_HOSTS);
  for (const h of HOST_ALLOWLIST) { const x = hostOf(h); if (x) set.add(x); }
  for (const o of ALLOWED_ORIGINS) {
    if (o === '*') continue;
    try { const h = new URL(o).hostname.toLowerCase(); if (h) set.add(h); } catch (e) { /* 非法配置忽略 */ }
  }
  if (HOST && HOST !== '0.0.0.0') { const x = hostOf(HOST); if (x) set.add(x); }
  return Array.from(set);
}
const ALLOWED_HOSTS = buildAllowedHosts();
function originAllowed(origin) {
  if (!origin) return true; // 同源请求 / 非浏览器客户端本来就没有 Origin
  if (ALLOWED_ORIGINS.length) return ALLOWED_ORIGINS.indexOf(origin) >= 0 || ALLOWED_ORIGINS.indexOf('*') >= 0;
  try { return ALLOWED_HOSTS.indexOf(new URL(origin).hostname.toLowerCase()) >= 0; }
  catch (e) { return false; }
}
function checkIsolation(req) {
  const rawHost = req.headers && req.headers.host;
  const host = hostOf(rawHost);
  if (!host) return { ok: false, code: 'HOST_REQUIRED', reason: '请求缺少 Host 头（HTTP/1.1 必需）' };
  if (ALLOWED_HOSTS.indexOf(host) < 0) return {
    ok: false, code: 'HOST_NOT_ALLOWED', reason: '该 Host 未获准访问本服务（防止其它域名跳串 / DNS rebinding）',
    received: String(rawHost), allowed: ALLOWED_HOSTS
  };
  const origin = req.headers && req.headers.origin;
  if (origin && !originAllowed(origin)) return {
    ok: false, code: 'ORIGIN_NOT_ALLOWED', reason: '来源站点不在允许清单内', received: String(origin)
  };
  return { ok: true, host };
}

function corsHeaders(req) {
  const origin = (req && req.headers && req.headers.origin) || '';
  const h = Object.assign({
    'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type,Authorization,X-Request-Id',
    'Access-Control-Max-Age': '600',
    'Vary': 'Origin, Host'
  }, security.securityHeaders(security.isSecureRequest(req)));
  if (ALLOWED_ORIGINS.length) {
    if (origin && (ALLOWED_ORIGINS.indexOf(origin) >= 0 || ALLOWED_ORIGINS.indexOf('*') >= 0)) {
      h['Access-Control-Allow-Origin'] = origin;
    }
    // 不在白名单 → 不下发 Allow-Origin，浏览器自然拦截
  } else {
    h['Access-Control-Allow-Origin'] = origin || '*';
  }
  return h;
}

// ---------- 响应发送：永不二次 writeHead，永不泄露内部堆栈给前端 ----------
function send(res, code, obj) {
  res.setHeader('Cache-Control', 'no-store');
  if (res.writableEnded) return;
  const headers = Object.assign(
    { 'Content-Type': 'application/json; charset=utf-8' },
    res.__cors || corsHeaders(null)
  );
  let body;
  try {
    body = JSON.stringify(obj === undefined ? null : obj);
  } catch (e) {
    code = 500;
    body = JSON.stringify({ ok: false, code: 'INTERNAL', msg: '响应序列化失败' });
  }
  try { res.writeHead(code, headers); } catch (e) { /* headers 已发出 */ }
  res.end(body);
}

// ---------- 请求体读取：带体积上限 ----------
function readRawBody(req, limit) {
  const max = limit || MAX_BODY_BYTES;
  return new Promise((resolve, reject) => {
    let size = 0, over = false;
    const chunks = [];
    req.on('data', (c) => {
      if (over) return;
      size += c.length;
      if (size > max) { over = true; chunks.length = 0; return; }
      chunks.push(c);
    });
    req.on('end', () => {
      if (over) {
        const e = new Error('请求体超过上限（' + Math.round(max / 1024 / 1024 * 10) / 10 + ' MB）');
        e.code = 'PAYLOAD_TOO_LARGE';
        reject(e);
        return;
      }
      resolve(Buffer.concat(chunks));
    });
    req.on('error', reject);
    req.on('aborted', () => { const e = new Error('请求被中断'); e.code = 'ABORTED'; reject(e); });
  });
}

function readBody(req, limit) {
  const max = limit || MAX_BODY_BYTES;
  return new Promise((resolve, reject) => {
    let size = 0, over = false;
    const chunks = [];
    req.on('data', (c) => {
      if (over) return;
      size += c.length;
      if (size > max) { over = true; chunks.length = 0; return; }
      chunks.push(c);
    });
    req.on('end', () => {
      if (over) {
        const e = new Error('请求体超过上限（' + Math.round(max / 1024 / 1024 * 10) / 10 + ' MB）');
        e.code = 'PAYLOAD_TOO_LARGE';
        reject(e);
        return;
      }
      const d = Buffer.concat(chunks).toString('utf8');
      if (!d || !d.trim()) { resolve({}); return; }
      try { resolve(JSON.parse(d)); }
      catch (e) { const err = new Error('请求体不是合法 JSON'); err.code = 'INVALID_JSON'; reject(err); }
    });
    req.on('error', reject);
    req.on('aborted', () => { const e = new Error('请求被中断'); e.code = 'ABORTED'; reject(e); });
  });
}
function getToken(req) { return req.shopifySessionToken || (req.headers['authorization'] || '').replace(/^Bearer\s*/i, ''); }
function clientKey(req) {
  // 旧实现无条件相信 X-Forwarded-For —— 客户端随手伪造就能绕过登录限流。
  // 现在只有显式 OPC_TRUST_PROXY=1（部署在自家反向代理后面）才读它。
  return security.clientIp(req) || 'unknown';
}

// ---------- 静态资源托管（前端与 API 同端口） ----------
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webm': 'video/webm',
  '.mp4': 'video/mp4',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.map': 'application/json; charset=utf-8'
};
// 品牌名可由后台修改，注入 <title> 前必须转义，避免把用户输入当富文本。
function escapeHtmlText(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[c]));
}
// 静态页的品牌文案按域名改写：爬虫和无 JS 环境也能看到正确品牌，
// 不再依赖前端脚本在加载后替换。只改 <title> 和带 data-brand-* 标记的元素，
// 正文里作为普通名词出现的“外贸系统”不动。
const STATIC_BRAND_TEXT = { title: '外贸系统', subtitle: '国际贸易独立站', fullTitle: '外贸系统 · 国际贸易独立站' };
function injectStaticBrandTitle(html, brand) {
  const title = escapeHtmlText(brand.title);
  const subtitle = escapeHtmlText(brand.subtitle);
  const fullTitle = escapeHtmlText(brand.fullTitle || (brand.title + ' · ' + brand.subtitle));
  const out = String(html).replace(/<title>([\s\S]*?)<\/title>/gi, (m, inner) => {
    const text = inner.trim();
    if (text === STATIC_BRAND_TEXT.fullTitle) return '<title>' + fullTitle + '</title>';
    return '<title>' + text
      .replace(new RegExp(STATIC_BRAND_TEXT.title, 'g'), title)
      .replace(new RegExp(STATIC_BRAND_TEXT.subtitle, 'g'), subtitle) + '</title>';
  });
  return out
    .replace(/(<[^>]*\bdata-brand-full\b[^>]*>)\s*外贸系统 · 国际贸易独立站\s*(<)/g, (m, a, b) => a + fullTitle + b)
    .replace(/(<[^>]*\bdata-brand-title\b[^>]*>)\s*外贸系统\s*(<)/g, (m, a, b) => a + title + b)
    .replace(/(<[^>]*\bid="page_title"[^>]*>)\s*外贸系统\s*(<)/g, (m, a, b) => a + title + b);
}
function serveStatic(req, res, url) {
  if (req.method !== 'GET' && req.method !== 'HEAD') return false;
  let p;
  try { p = decodeURIComponent(url.pathname); } catch (e) { return false; }
  if (p === '/' || p === '/index.html') p = '/index.html';
  // 兼容旧版买方确认链接（历史报价记录里保存的是 /app/ 前缀）
  if (p === '/app/flow-confirm.html') p = '/flow-confirm.html';
  // 兼容历史商品图 URL：文件已改成全局唯一名，旧地址仍返回同一张图
  const legacyUpload = /^\/uploads\/cutetalkers\/products\/([a-z0-9-]+)\/(0[1-5])\.jpg$/i.exec(p);
  if (legacyUpload) p = '/uploads/cutetalkers/products/' + legacyUpload[1] + '/' + legacyUpload[1] + '-' + legacyUpload[2] + '.jpg';
  // 防目录穿越：规范化后必须仍在 APP_DIR 内
  const rel = path.normalize(p).replace(/^([/\\]+)/, '');
  if (!rel || rel.indexOf('..') >= 0 || rel.indexOf('\0') >= 0) return false;
  const file = path.join(APP_DIR, rel);
  if (file !== APP_DIR && file.indexOf(APP_DIR + path.sep) !== 0) return false;
  let st;
  try { st = fs.statSync(file); } catch (e) { return false; }
  if (!st.isFile()) return false;
  const ext = path.extname(file).toLowerCase();
  const headers = Object.assign({
    'Content-Type': MIME[ext] || 'application/octet-stream',
    'Content-Length': st.size,
    'Cache-Control': 'no-cache',
    'X-Content-Type-Options': 'nosniff'
  }, res.__cors || {});
  let body = null;
  if (ext === '.html') {
    try { body = Buffer.from(injectStaticBrandTitle(fs.readFileSync(file, 'utf8'), brandForHost(req)), 'utf8'); }
    catch (e) { return false; }
    headers['Content-Length'] = body.length;
  }
  try { res.writeHead(200, headers); } catch (e) { return false; }
  if (req.method === 'HEAD') { res.end(); return true; }
  if (body) { res.end(body); return true; }
  fs.createReadStream(file).pipe(res);
  return true;
}

// ---------- 列表分页 / 关键字过滤（桌面端数据量上来后必需） ----------
function paginate(items, url) {
  const list = Array.isArray(items) ? items : [];
  const total = list.length;
  const rawSize = parseInt((url.searchParams.get('pageSize') || ''), 10);
  const rawPage = parseInt((url.searchParams.get('page') || ''), 10);
  if (!rawSize && !rawPage) {
    // 未传分页参数 → 返回全量（保持既有行为，前端自行分页）
    return { items: list, paged: false, page: 1, pageSize: total, total, totalPages: 1 };
  }
  const pageSize = Math.min(500, Math.max(1, rawSize || 50));
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const page = Math.min(Math.max(1, rawPage || 1), totalPages);
  return {
    items: list.slice((page - 1) * pageSize, page * pageSize),
    paged: true, page, pageSize, total, totalPages
  };
}
function matchQuery(rec, q) {
  if (!q) return true;
  const needle = String(q).trim().toLowerCase();
  if (!needle) return true;
  try {
    return JSON.stringify(rec).toLowerCase().indexOf(needle) >= 0;
  } catch (e) { return false; }
}
function sendList(res, url, key, items, req) {
  const q = url.searchParams.get('q') || url.searchParams.get('keyword') || '';
  const filtered = q ? items.filter(x => matchQuery(x, q)) : items;
  const r = paginate(filtered, url);
  const payload = { ok: true, [key]: r.items };
  if (r.paged) {
    payload.page = r.page; payload.pageSize = r.pageSize;
    payload.total = r.total; payload.totalPages = r.totalPages;
  }
  if (q) payload.query = q;
  return send(res, 200, payload);
}

// ============================================================
// 多租户数据隔离（收费平台的核心约束）
// ------------------------------------------------------------
// 读：普通付费用户只能读自己的（scope = 本人用户名）；Super Admin 可读
//     全部（scope='*'）或指定用户（?owner=）。
// 写：归属永远是**实际操作账号**（owner = 会话用户名），即使 Super Admin
//     代操作也不会把数据写到 '*' 名下造成全员可见。
// ============================================================
function resolveScope(sess, url) {
  const me = sess.session.username;
  const role = sess.session.role;
  if (role !== 'superadmin') return sess.session.dataOwner || me;
  const want = url.searchParams.get('owner');
  if (!want || want === '*' || want === 'all') return '*';
  const u = auth.loadUsers().find(x => x.username === want);
  if (!u) return me;
  return u.username;
}

// 错误码 → HTTP 状态
function statusFor(r) {
  if (r && r.ok) return 200;
  if (r && Number.isInteger(r.status) && r.status >= 400 && r.status < 500) return r.status;
  const code = (r && r.code) || '';
  const stage = (r && r.meta && r.meta.stage) || '';
  if (code === 'FORBIDDEN') return 403;
  if (code.indexOf('PLAN_LIMIT_') === 0) return 403;
  if (['NOT_FOUND', 'LANDING_NOT_FOUND', 'DISTRIBUTION_NOT_FOUND', 'MISSION_PLAN_NOT_FOUND'].includes(code)) return 404;
  if (['LANDING_SLUG_TAKEN', 'SHOPIFY_SHOP_ALREADY_BOUND', 'MISSION_PLAN_NOT_PENDING'].includes(code)) return 409;
  if (code === 'NO_SESSION' || code === 'EXPIRED' || code === 'NOT_AUTHORIZED') return 401;
  if (code === 'RATE_LIMITED') return 429;
  if (['EXTERNAL_FAILED', 'EXTERNAL_RECEIPT_INVALID', 'CEB_SIGNATURE_FAILED', 'PINGPONG_UNAVAILABLE', 'PINGPONG_SIGNATURE_INVALID', 'YUNEXPRESS_UNAVAILABLE', 'SFTP_FAILED', 'SFTP_TIMEOUT', 'SFTP_ARCHIVE_INVALID'].includes(code)) return 502;
  if (code === 'SFTP_CONFIG_INCOMPLETE') return 412;
  if (code === 'PINGPONG_RATE_LIMITED') return 429;
  if (code === 'YUNEXPRESS_RATE_LIMITED') return 429;
  if (code === 'CEB_RECEIPT_PENDING') return 202;
  if (code === 'NO_CREDENTIAL') return 412;          // 本地前置条件（未配置外部凭证）未满足，不是服务端故障，不能报 5xx
  if (code === 'LOCKED' || code === 'BAD_TRANSITION') return 409;
  if (code === 'BLOCKED') return 400;               // 内容不合规 = 请求内容错误
  if (stage === 'boundary' || stage === 'governance') return 403;
  return 400;
}

// 费率卡对象直传路径的示例识别：所有 (承运商/服务/数值) 都来自模板演示行即判示例。
// 与 logistics-core.isExampleRateCsv() 形成双重防线，避免绕过 CSV 端点伪造"真实费率"。
function isExampleRateCardObject(card) {
  if (!card || typeof card !== 'object' || Array.isArray(card)) return false;
  const p = logistics.parseRateCardCsv(logistics.RATE_TEMPLATE);
  if (!p.ok) return false;
  const demo = p.rows.map(r => JSON.stringify({ carrier: r.carrier, service: r.service, base: r.base, perKg: r.perKg, zones: r.zones }));
  const keys = [];
  for (const carrier of Object.keys(card)) {
    const svcs = card[carrier];
    if (!svcs || typeof svcs !== 'object') return false;
    for (const service of Object.keys(svcs)) {
      const v = svcs[service] || {};
      keys.push(JSON.stringify({ carrier, service, base: v.base, perKg: v.perKg, zones: v.zones }));
    }
  }
  return keys.length > 0 && keys.every(k => demo.indexOf(k) >= 0);
}

// ============================================================
// 统一写入口
// spec = { contractId, superAdmin?, handler, event?, chainType?, requireContext?,
//          contentCheck?, seo?, refOf?, eventPayload? }
// ============================================================
async function doWrite(req, res, url, spec) {
  const token = getToken(req);
  let body;
  try { body = (spec && spec.body !== undefined) ? spec.body : await readBody(req); }
  catch (e) {
    if (e && e.code === 'PAYLOAD_TOO_LARGE') {
      return send(res, 413, { ok: false, code: 'PAYLOAD_TOO_LARGE', msg: e.message });
    }
    return send(res, 400, { ok: false, code: 'INVALID', msg: '请求体不是合法 JSON' });
  }
  const sess = auth.requireAnySession(token);
  if (!sess.ok) return send(res, 401, sess);
  const tier = sess.session.tier || 'paid';
  // 免费会话在写路径上的第二道闸：即使路由守卫被绕过，也只允许写线索台账。
  if (tier === 'free' && spec.contractId !== 'explore.lead') {
    return send(res, 403, {
      ok: false, code: 'NOT_AUTHORIZED', tier: 'free', contractId: spec.contractId || null,
      msg: '免费探索会话不能写业务数据；该操作需要激活后使用'
    });
  }
  if (sess.session.dataRole === 'viewer' && spec.contractId !== 'auth.password') {
    return send(res, 403, { ok: false, code: 'FORBIDDEN', msg: '只读成员不能修改业务数据' });
  }
  if (spec.superAdmin) {
    const sa = auth.requireSuperAdmin(token);
    if (!sa.ok) return send(res, 403, sa);
  }
  const scope = resolveScope(sess, url);
  const ctx = {
    actor: sess.session.username,
    owner: sess.session.dataOwner || sess.session.username,   // 写归属：团队数据所有者
    scope,                           // 读作用域
    role: sess.session.role,
    authorized: tier === 'paid',
    tier,
    freeWriteTarget: tier === 'free' ? 'explore_leads' : null,
    strictContext: !!auth.getConfig().strictChangeContext,
    changeContextId: (body && body.changeContextId) || spec.changeContextId || null
  };
  const r = await exec.write({
    contractId: spec.contractId,
    payload: body,
    ctx,
    handler: spec.handler,
    event: spec.event,
    chainType: spec.chainType,
    requireContext: spec.requireContext,
    contentCheck: spec.contentCheck,
    seo: spec.seo,
    refOf: spec.refOf,
    eventPayload: spec.eventPayload,
    contextTitle: spec.contextTitle,
    contextWhy: spec.contextWhy,
    contextImpact: spec.contextImpact
  });
  return send(res, statusFor(r), r);
}

// Shopify App Home is not a GLOBAL account or a theme/portal operator.
const SHOPIFY_HOME_PATHS = new Set([
  '/api/stores/overview', '/api/listing/list', '/api/shopify/reconcile',
  '/api/copy/drafts', '/api/copy/push-draft', '/api/landing/templates',
  '/api/landing/pages', '/api/landing/pages/publish-shopify', '/api/shopify/app/likes'
]);
const SHOPIFY_BOOT_PATHS = new Set([
  '/api/shopify/app/session', '/api/shopify/app/billing/status', '/api/shopify/app/billing/subscribe',
  '/api/shopify/compliance/requests'
]);

const requestHandler = async (req, res) => {
  let url;
  try { url = new URL(req.url, 'http://localhost'); }
  catch (e) { return send(res, 400, { ok: false, code: 'BAD_URL', msg: 'bad url' }); }
  const p = url.pathname;
  const safePath = p.replace(/^\/api\/flow\/confirm\/.*$/, '/api/flow/confirm/[redacted]');

  let embeddedSession;
  // ---- 每请求：域名隔离硬校验 / CORS 头 / 请求 ID / 计时 / 内存请求日志 ----
  res.__cors = corsHeaders(req);
  /* 强制 MFA 绑定：未绑定管理员拿到的是受限会话，只能访问 MFA 绑定相关接口。 */
  if (p.startsWith('/api/')) {
    const appSession = String(req.headers['x-guixin-session'] || '');
    const early = auth.authenticateToken(appSession || getToken(req));
    if (appSession || early?.authProvider === 'shopify') {
      // A memory session selects the workspace, never replaces Shopify sign-in.
      const cfg = shopifyOAuth.config();
      const bridge = shopifyIdToken.verifyIdToken(getToken(req), cfg);
      if (!appSession || early?.authProvider !== 'shopify' || !bridge.ok ||
          early.shopifyShop !== bridge.shop || early.shopifyUser !== bridge.userId ||
          shopifyEmbeddedStore.ownerForShop(bridge.shop) !== early.dataOwner) {
        return send(res, 401, { ok: false, code: 'SHOPIFY_APP_SESSION_REQUIRED', msg: '请从 Shopify 后台重新打开应用。' });
      }
      req.shopifySessionToken = appSession;
      embeddedSession = early;
    }
    if (early && authProviderFor(req) === 'supabase' && ((early.authProvider !== 'supabase' && early.authProvider !== 'shopify') || early.ssoEmail)) {
      return send(res, 401, { ok: false, code: 'NO_SESSION', msg: '请使用 GLOBAL 独立账号重新登录。' });
    }
    if (early && early.mfaSetup) {
      const allowed = p === '/api/health' || p === '/api/config/public'
        || p.indexOf('/api/auth/') === 0 || p.indexOf('/api/admin/mfa') === 0;
      if (!allowed) return send(res, 403, {
        ok: false, code: 'MFA_SETUP_REQUIRED',
        msg: '管理员二次验证尚未绑定：请先完成 MFA 绑定，绑定前不能使用业务功能'
      });
    }
  }

  const iso = checkIsolation(req);
  if (!iso.ok) {
    return send(res, 403, {
      ok: false, code: iso.code, msg: iso.reason,
      received: iso.received || null,
      allowed: iso.allowed || ALLOWED_HOSTS
    });
  }
  const requestId = crypto.randomBytes(8).toString('hex');
  res.__requestId = requestId;
  res.setHeader('X-Request-Id', requestId);
  const startedAt = Date.now();

  // 真实请求日志（内存环形缓冲 + 指标计数），供 /api/system/requests 与状态栏查看
  res.on('finish', () => {
    const ms = Date.now() - startedAt;
    requestLog.push({
      id: requestId, method: req.method, path: safePath,
      status: res.statusCode, ms, ts: new Date().toISOString()
    });
    if (requestLog.length > REQUEST_LOG_MAX) requestLog.shift();
    try {
      obs.counter('http.' + Math.floor(res.statusCode / 100) + 'xx');
      obs.timer('http.request', ms);
      if (res.statusCode >= 400) obs.log('warn', 'http.error', { id: requestId, method: req.method, path: safePath, status: res.statusCode, ms });
    } catch (e) { /* 指标失败不影响响应 */ }
  });

  try {
    // ---- CORS 预检 ----
    if (req.method === 'OPTIONS') {
      res.writeHead(204, res.__cors);
      return res.end();
    }

    // ---- 应用层限流（公网第一道低成本门槛；仍建议在反代/WAF 再做一层） ----
    if (p.startsWith('/api/')) {
      let cat = 'api';
      if (p === '/api/auth/register') cat = 'register';
      else if (p === '/api/landing/inquiry') cat = 'inquiry';
      else if (p === '/api/delivery/intake') cat = 'intake';
      else if (p.indexOf('/api/auth/password-reset/') === 0 || p.indexOf('/api/auth/email/') === 0) cat = 'reset';
      else if (p === '/api/auth/captcha') cat = 'captcha';
      else if (p === '/api/auth/mfa/verify') cat = 'mfa';
      else if (p.indexOf('/api/auth/') === 0) cat = 'auth';
      else if (p.indexOf('/api/admin/') === 0) cat = 'admin';
      const rl = security.rateLimit(cat, security.clientIp(req));
      if (!rl.ok) {
        res.setHeader('Retry-After', String(rl.retryAfterSec));
        return send(res, 429, {
          ok: false, code: 'RATE_LIMITED',
          msg: '请求太频繁，请 ' + Math.max(1, Math.ceil(rl.retryAfterSec / 60)) + ' 分钟后再试',
          retryAfterSec: rl.retryAfterSec
        });
      }
    }

    // Run before all business routes, including listing/build and contract writes.
    const privacyRequest = /^\/api\/shopify\/compliance\/requests\/[^/]+\/export$/.test(p);
    if (embeddedSession && !SHOPIFY_BOOT_PATHS.has(p) && !privacyRequest) {
      const owner = embeddedSession.dataOwner;
      const shop = embeddedSession.shopifyShop;
      let billing = shopifyBilling.statusView(owner, shop);
      if (!billing.verified) {
        const check = await shopifyBilling.verifyActiveSubscription(owner, shop);
        billing = check.billing || shopifyBilling.statusView(owner, shop);
        if (!check.ok) return send(res, 503, { ok: false, code: 'BILLING_VERIFY_FAILED', msg: check.msg, billing });
      }
      if (!billing.entitled) return send(res, 402, {
        ok: false, code: 'PAYMENT_REQUIRED', billing,
        msg: '请在 Shopify 确认套餐，每 30 天 5.00 美元。符合条件的店铺可享试用，剩余天数以 Shopify 为准。'
      });
    }

    if (embeddedSession && !privacyRequest && !SHOPIFY_BOOT_PATHS.has(p) && !SHOPIFY_HOME_PATHS.has(p)) {
      return send(res, 403, { ok: false, code: 'FORBIDDEN', msg: '请在 Shopify 应用内使用店铺工作台。' });
    }
    // ---- 探活（桌面端启动即用；含运行时关键指标） ----
    if ((req.method === 'GET' && p === '/health') || (req.method === 'HEAD' && p === '/health')) {
      return send(res, 200, {
        ok: true, service: 'platform-api', version: PLATFORM_VERSION, ts: new Date().toISOString(),
        uptimeMs: Date.now() - STARTED_AT,
        host: HOST, port: PORT,
        apiBase: (security.config().httpsConfigured ? 'https://' : 'http://') + (HOST === '0.0.0.0' ? '127.0.0.1' : HOST) + ':' + PORT,
        secure: security.isSecureRequest(req),
        publicMode: security.config().publicMode,
        staticFrontend: fs.existsSync(APP_DIR)
      });
    }

    // ---- 静态前端（同端口托管，实现"一个命令 = 一个桌面系统"） ----
    if ((req.method === 'GET' || req.method === 'HEAD') && !p.startsWith('/api/')) {
      // 公开产品演示视频（支持 Range，便于复核人员拖动播放）
      if (p === '/demo/guixin-connector-demo.webm') {
        const vfile = path.join(APP_DIR, 'media', 'guixin-connector-demo.webm');
        let vst;
        try { vst = fs.statSync(vfile); } catch (e) { vst = null; }
        if (!vst || !vst.isFile()) {
          res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end('Not found'); return;
        }
        const baseHeaders = { 'Content-Type': 'video/webm', 'Accept-Ranges': 'bytes', 'Cache-Control': 'public, max-age=3600', 'X-Content-Type-Options': 'nosniff' };
        const range = String(req.headers.range || '');
        const rm = /^bytes=(\d*)-(\d*)$/.exec(range);
        if (rm && (rm[1] || rm[2])) {
          let start = rm[1] ? Number(rm[1]) : Math.max(0, vst.size - Number(rm[2]));
          let end = rm[1] && rm[2] ? Number(rm[2]) : vst.size - 1;
          if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || end < start || start >= vst.size) {
            res.writeHead(416, { 'Content-Range': 'bytes */' + vst.size }); res.end(); return;
          }
          end = Math.min(end, vst.size - 1);
          res.writeHead(206, Object.assign({}, baseHeaders, { 'Content-Range': 'bytes ' + start + '-' + end + '/' + vst.size, 'Content-Length': end - start + 1 }));
          if (req.method === 'HEAD') res.end(); else fs.createReadStream(vfile, { start, end }).pipe(res);
          return;
        }
        res.writeHead(200, Object.assign({}, baseHeaders, { 'Content-Length': vst.size }));
        if (req.method === 'HEAD') res.end(); else fs.createReadStream(vfile).pipe(res);
        return;
      }
      // Legacy bookmarks are not install requests. Keep the signed callback for in-flight legacy grants only.
      if (req.method === 'GET' && (p === '/' || p === '/index.html') && url.searchParams.get('shop') && !url.searchParams.has('shopify_connect')) {
        const cfg = shopifyOAuth.config();
        if (shopifyOAuth.isConfigured(cfg)) {
          let installShop = '';
          try { installShop = shopifyOAuth.normalizeShop(url.searchParams.get('shop')); } catch (e) { installShop = ''; }
          if (installShop) {
            if (url.searchParams.has('hmac') && !shopifyOAuth.verifyQueryHmac(url.searchParams, cfg.clientSecret)) {
              res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
              res.end('<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Invalid install request</title></head><body style="font-family:sans-serif;padding:40px"><h1>Invalid install request</h1><p>The Shopify install signature could not be verified. Please reinstall the app from your Shopify admin.</p></body></html>');
              return;
            }
            const target = url.searchParams.has('hmac')
              ? 'https://admin.shopify.com/store/' + installShop.split('.')[0] + '/apps/' + encodeURIComponent(cfg.clientId)
              : 'https://admin.shopify.com/';
            res.writeHead(302, { Location: target, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
            res.end();
            return;
          }
        }
      }
      // 公开发现入口：robots.txt / sitemap.xml / llms.txt / ai.txt / ai.json
      if (req.method === 'GET' || req.method === 'HEAD') {
        const disc = p === '/robots.txt' ? { body: publicDiscovery.robots(), type: 'text/plain; charset=utf-8' }
          : p === '/sitemap.xml' ? { body: publicDiscovery.sitemap(), type: 'application/xml; charset=utf-8' }
            : p === '/llms.txt' ? { body: publicDiscovery.llms(), type: 'text/plain; charset=utf-8' }
              : p === '/ai.txt' ? { body: publicDiscovery.aiTxt(), type: 'text/plain; charset=utf-8' }
                : p === '/ai.json' ? { body: publicDiscovery.aiJson(), type: 'application/json; charset=utf-8' } : null;
        if (disc) {
          res.writeHead(200, { 'Content-Type': disc.type, 'Cache-Control': 'public, max-age=3600', 'X-Content-Type-Options': 'nosniff' });
          if (req.method === 'HEAD') res.end(); else res.end(disc.body);
          return;
        }
      }
      // 公共服务平台：全球电商增长系统公开蓝图
      if (req.method === 'GET' && (p === '/growth-system' || p === '/growth-system/')) {
        const html = growthSystem.render();
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'public, max-age=300', 'X-Content-Type-Options': 'nosniff' });
        res.end(html);
        return;
      }
      // Guixin Connector 公开法律与支持页面（Shopify App Store 合规）
      const legalMatch = p.match(/^\/(privacy|terms|support)\/?$/);
      if (legalMatch) {
        const html = legalPages[legalMatch[1]]();
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'public, max-age=300', 'X-Content-Type-Options': 'nosniff' });
        if (req.method === 'HEAD') res.end(); else res.end(html);
        return;
      }
      // 品牌官网模板（多页：首页/产品/工厂品控/合作场景/新闻/联系，购买链接跳 Shopify）
      const siteMatch = p.match(/^\/site\/([a-z0-9][a-z0-9-]*)(?:\/([a-z0-9-]+))?\/?$/);
      if (p === '/site' || p === '/site/') {
        const html = officialSites.renderGallery();
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff' });
        if (req.method === 'HEAD') res.end(); else res.end(html);
        return;
      }
      if (siteMatch) {
        const site = officialSites.get(siteMatch[1]);
        const html = site ? officialSites.renderPage(site, siteMatch[2] || '') : null;
        const status = html ? 200 : 404;
        res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff' });
        const out = html || '<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Page not found</title></head><body style="font-family:sans-serif;padding:40px"><h1>Page not found</h1><p><a href="/site">Brand official site templates</a></p></body></html>';
        if (req.method === 'HEAD') res.end(); else res.end(out);
        return;
      }
      // 多行业 Landing Page 模板库（服务端渲染，SEO/OG/JSON-LD 与留资表单）
      if (p === '/lp' || p === '/lp/' || /^\/lp\/[a-z0-9][a-z0-9-]*$/.test(p)) {
        const slug = (p === '/lp' || p === '/lp/') ? '' : p.slice(4);
        let html = '', status = 200;
        if (!slug) html = landingPages.renderGallery();
        else {
          const tpl = landingPages.get(slug);
          if (!tpl) {
            status = 404;
            html = '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>模板不存在</title></head><body style="font-family:sans-serif;padding:40px"><h1>模板不存在</h1><p><a href="/lp">返回模板库</a></p></body></html>';
          } else html = landingPages.renderTemplate(tpl);
        }
        res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff' });
        if (req.method === 'HEAD') res.end(); else res.end(html);
        return;
      }
      // 商家自助落地页（平台托管，发布后公开）
      const mland = p.match(/^\/l\/([a-z0-9][a-z0-9-]*)\/?$/);
      if (mland) {
        const row = merchantLanding.getPublic(mland[1]);
        const html = row ? merchantLanding.render(row) : null;
        const status = html ? 200 : 404;
        res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff' });
        const out = html || '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>页面不存在</title></head><body style="font-family:sans-serif;padding:40px"><h1>页面不存在或尚未发布</h1><p><a href="/">返回规芯科技</a></p></body></html>';
        if (req.method === 'HEAD') res.end(); else res.end(out);
        return;
      }
      if (p === '/shopify/app' || p === '/shopify/app/') {
        try {
          const cfg = shopifyOAuth.config();
          const html = shopifyEmbeddedPage.render(null, { apiKey: cfg.clientId });
          res.writeHead(200, {
            'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store',
            'Content-Security-Policy': shopifyEmbeddedPage.csp(url.searchParams.get('shop')), 'X-Content-Type-Options': 'nosniff',
            'Referrer-Policy': 'no-referrer'
          });
          if (req.method === 'HEAD') res.end(); else res.end(html);
        } catch (e) {
          res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
          res.end('Shopify embedded app is not configured.');
        }
        return;
      }
      if (serveStatic(req, res, url)) {
        return;
      }
      // 非 API 路径但没有对应静态文件 → 直接 404，不要掉进业务区的鉴权分支
      return send(res, 404, { ok: false, code: 'NOT_FOUND', msg: 'not found: ' + p, requestId });
    }

    // ---- PingPong 终端收单异步通知：公开路由，按商户密钥验签后在本地更新交易状态 ----
    if (req.method === 'POST' && p === '/api/settlement/pingpong/instore/notify') {
      let b;
      try { b = await readBody(req); }
      catch (e) { return send(res, 400, { ok: false, code: 'INVALID', msg: '请求体不是合法 JSON' }); }
      const out = pingpongInStore.handleNotify(b);
      if (!out.ok) return send(res, out.code === 'PINGPONG_SIGNATURE_INVALID' ? 401 : (out.code === 'NO_CREDENTIAL' || out.code === 'NOT_FOUND' ? 404 : 400), { ok: false, code: out.code, msg: out.msg });
      return send(res, 200, { ok: true });
    }

    // ---- Shopify 强制合规 Webhook：公开路由，只信任 App Client Secret 计算的原始体 HMAC ----
    if (req.method === 'POST' && (p === '/api/shopify/compliance' || p.startsWith('/api/shopify/compliance/'))) {
      let raw;
      try { raw = await readRawBody(req, 2 * 1024 * 1024); }
      catch (e) {
        return send(res, e.code === 'PAYLOAD_TOO_LARGE' ? 413 : 400, { ok: false, code: e.code || 'INVALID', msg: e.message });
      }
      const suffix = p.slice('/api/shopify/compliance'.length).replace(/^\/+/, '');
      const topicOverride = suffix === 'customers-data-request' ? 'customers/data_request'
        : suffix === 'customers-redact' ? 'customers/redact'
          : suffix === 'shop-redact' ? 'shop/redact' : '';
      const out = await shopifyCompliance.handle({ rawBody: raw, headers: req.headers }, {
        appSecret: process.env.SHOPIFY_APP_CLIENT_SECRET || shopifyOAuth.config().clientSecret,
        topicOverride
      });
      return send(res, out.status || (out.ok ? 200 : 401), out);
    }

    // ---- Shopify Webhook：无登录会话，只信任原始请求体的 HMAC ----
    if (req.method === 'POST' && p === '/api/shopify/webhook') {
      let raw;
      try { raw = await readRawBody(req, 2 * 1024 * 1024); }
      catch (e) {
        return send(res, e.code === 'PAYLOAD_TOO_LARGE' ? 413 : 400, { ok: false, code: e.code || 'INVALID', msg: e.message });
      }
      const incomingTopic = String(req.headers['x-shopify-topic'] || '').trim().toLowerCase();
      if (shopifyCompliance.isComplianceTopic(incomingTopic)) {
        const cOut = await shopifyCompliance.handle({ rawBody: raw, headers: req.headers }, {
          appSecret: process.env.SHOPIFY_APP_CLIENT_SECRET || shopifyOAuth.config().clientSecret
        });
        return send(res, cOut.status || (cOut.ok ? 200 : 401), cOut);
      }
      const out = await shopifyWebhook.handle({ rawBody: raw, headers: req.headers }, {
        resolveOwner: (shop) => shopifyService.ownerForShop(shop),
        resolveSecret: (owner, shop) => shopifyVault.resolveWebhookSecret(owner, shop),
        ingest: (owner, ev) => shopifyService.ingestWebhook(owner, ev)
      });
      if (out.ok && !out.syncOk) {
        try {
          out.sync = shopifySync.applyEvent({
            owner: out.owner, shopDomain: out.shopDomain,
            topic: out.topic, kind: out.kind, payload: out.payload
          });
        } catch (e) {
          out.sync = { ok: false, code: 'SHOPIFY_SYNC_FAILED' };
          obs.log('error', 'shopify.sync', { code: 'SHOPIFY_SYNC_FAILED' });
        }
        shopifyService.markSync(out.owner, out.shopDomain, out.eventId, out.sync, out.sync.ok ? null : out.payload);
        if (out.sync && out.sync.piiMissing) obs.log('warn', 'shopify.pii_missing', { event: 'orders' });
      }
      if (out.ok && String(out.topic || '').toLowerCase() === 'app_subscriptions/update') {
        try { out.billing = shopifyBilling.handleWebhook(out.owner, out.shopDomain, out.topic, out.payload); }
        catch (e) { out.billing = { ok: false, code: 'BILLING_SUBSCRIPTION_INVALID' }; }
      }
      // 同步失败且可重试时返回 503，让 Shopify 重推；事件已落盘，重推会幂等重放。
      const syncFailed = out.ok && out.sync && out.sync.ok === false && shopifyReconcile.retryable(out.sync.code);
      return send(res, syncFailed ? 503 : (out.status || (out.ok ? 200 : 401)), {
        ok: out.ok === true && out.sync?.ok !== false, duplicate: !!out.duplicate,
        code: out.code || (out.sync?.ok === false ? 'SHOPIFY_SYNC_FAILED' : undefined)
      });
    }

    // ---- Shopify App Home 嵌入式会话：校验 App Bridge ID token，token exchange，自动建店/绑定 ----
    if (req.method === 'POST' && p === '/api/shopify/app/session') {
      const cfg = shopifyOAuth.config();
      const authz = String(req.headers.authorization || '');
      const idToken = /^Bearer\s+/i.test(authz) ? authz.replace(/^Bearer\s+/i, '').trim() : '';
      const verified = shopifyIdToken.verifyIdToken(idToken, { clientSecret: cfg.clientSecret, clientId: cfg.clientId });
      if (!verified.ok) return send(res, verified.status || 401, { ok: false, code: verified.code, msg: verified.msg });
      const owner = auth.shopifyOwnerFor(verified.shop);
      const prior = shopifyConnect.shopBoundOwner(verified.shop);
      if (prior && prior !== owner) return send(res, 409, { ok: false, code: 'SHOPIFY_SHOP_ALREADY_BOUND', msg: '请联系支持确认原店铺工作区。' });
      const exchanged = await shopifyIdToken.exchangeIdToken({ shop: verified.shop, idToken, cfg });
      if (!exchanged.ok) return send(res, exchanged.code === 'SHOPIFY_SCOPES_MISSING' ? 409 : 502, exchanged);
      const warnings = [];
      const existingStore = storeCore.list(owner).find(st => String(st.shopifyDomain || '').toLowerCase() === verified.shop);
      if (!existingStore || !existingStore.shopifyPublicationId || !existingStore.shopifyLocationId) {
        const meta = await shopifyConnect.fetchShopMeta(verified.shop, exchanged.accessToken, cfg.apiVersion).catch(() => null);
        if (!meta?.ok && !existingStore) return send(res, 502, { ok: false, code: 'SHOPIFY_META_FAILED', msg: '无法读取店铺信息，请重试。' });
        if (meta?.ok) {
          const bound = shopifyConnect.bindStore({ owner, shop: verified.shop, meta, storeName: verified.shop, autoPublish: false });
          if (!bound.ok) return send(res, 409, bound);
        } else warnings.push('SHOPIFY_META_FAILED');
      }
      const saved = shopifyEmbeddedStore.save(owner, verified.shop, exchanged);
      if (!saved.ok) return send(res, 500, { ok: false, code: 'SHOPIFY_APP_OWNER_REQUIRED', msg: '无法保存店铺授权' });
      try {
        const conn = shopifyService.load().connections.find(c => c.owner === owner && c.shopDomain === verified.shop);
        let webhooks = null;
        if (!conn || conn.webhooksReady !== true) {
          webhooks = await shopifyConnect.registerStoreWebhooks(verified.shop, exchanged.accessToken, { cfg });
          if (!webhooks.ok) warnings.push('部分 Shopify Webhook 未注册成功');
        }
        if (shopifyEmbeddedStore.ownerForShop(verified.shop) !== owner) return send(res, 401, { ok: false, code: 'SHOPIFY_APP_SESSION_REQUIRED' });
        shopifyService.recordAuthorization(owner, verified.shop, webhooks || { ok: true });
      } catch (e) { warnings.push('店铺初始化未完全成功，请稍后重试'); }
      let billing = { ok: true, billing: shopifyBilling.statusView(owner, verified.shop) };
      try {
        const checked = await shopifyBilling.verifyActiveSubscription(owner, verified.shop, {});
        billing = { ok: checked.ok !== false, billing: checked.billing || shopifyBilling.statusView(owner, verified.shop), error: checked.ok === false ? checked.msg : null };
      } catch (e) { billing = { ok: false, billing: shopifyBilling.statusView(owner, verified.shop), error: '无法读取 Shopify 订阅状态' }; }
      if (shopifyEmbeddedStore.ownerForShop(verified.shop) !== owner) return send(res, 401, { ok: false, code: 'SHOPIFY_APP_SESSION_REQUIRED' });
      const issued = auth.ensureShopifySession(verified.shop, verified.userId);
      return send(res, 200, {
        ok: true, token: issued.token, shop: verified.shop,
        billing: billing.billing, billingError: billing.error || null, warnings
      });
    }

    // ---- Shopify OAuth 一键连接回调：公开路由，用签名 state + Shopify HMAC 校验 ----
    if (req.method === 'GET' && p === '/api/shopify/oauth/callback') {
      const redirectWith = (params) => {
        res.writeHead(302, { Location: '/?' + new URLSearchParams(params).toString() });
        res.end();
      };
      try {
        const cfg = shopifyOAuth.config();
        if (!shopifyOAuth.isConfigured(cfg)) {
          return redirectWith({ shopify_connect: 'error', message: '平台尚未配置 Shopify App 凭证' }), undefined;
        }
        const st = shopifyOAuth.verifyState(url.searchParams.get('state'), cfg.stateSecret);
        if (!st.ok) return redirectWith({ shopify_connect: 'error', message: '授权请求已过期或无效，请重新发起连接' }), undefined;
        const shop = url.searchParams.get('shop') || '';
        if (String(shop).toLowerCase() !== st.payload.shop) return redirectWith({ shopify_connect: 'error', message: '授权店铺与发起请求不一致' }), undefined;
        if (!shopifyOAuth.verifyQueryHmac(url.searchParams, cfg.clientSecret)) {
          return redirectWith({ shopify_connect: 'error', message: 'Shopify 回调签名校验失败' }), undefined;
        }
        if (st.payload.pending) {
          const pendingToken = await shopifyOAuth.exchangeCode(st.payload.shop, url.searchParams.get('code') || '', cfg);
          const inst = shopifyConnect.createPendingInstall({
            shop: pendingToken.shop, token: pendingToken, storeName: st.payload.storeName
          });
          return redirectWith({ shopify_connect: 'pending', shop: pendingToken.shop, install: inst.id }), undefined;
        }
        const out = await shopifyConnect.connectFromCode({
          email: st.payload.email, shop: st.payload.shop, code: url.searchParams.get('code') || '', cfg,
          bind: true, storeName: st.payload.storeName, autoPublish: st.payload.autoPublish === true
        });
        if (!out.ok) return redirectWith({ shopify_connect: 'error', message: out.msg || 'Shopify 连接失败' }), undefined;
        return redirectWith({ shopify_connect: 'ok', shop: out.shop, hooks: out.webhooks?.ok ? 'ready' : 'pending',
          target: out.meta.publicationId && out.meta.locationId ? 'ready' : 'pending' }), undefined;
      } catch (e) {
        return redirectWith({ shopify_connect: 'error', message: 'Shopify 连接失败，请稍后重试' }), undefined;
      }
    }

    // 统一账号授权复查：SSO 会话每 10 秒最多向账号中心确认一次（同时是 /api/system/rev 的来源）。
    // 免费探索/公开配置不受影响；取消勾选后最多 10 秒业务接口即被拒绝。
    const ssoToken = getToken(req);
    if (authProviderFor(req) !== 'supabase' && ssoToken && p.startsWith('/api/')
      && p.indexOf('/api/auth/') !== 0
      && p.indexOf('/api/explore/') !== 0
      && p !== '/api/config/public') {
      const ent = await auth.checkSsoEntitlement(ssoToken, ssoAppKeyOf(req));
      if (!ent.ok) return send(res, 403, ent);
    }

    // ============================================================
    // 免登录区：注册 / 登录 / 退出 / 会话 / 公开配置
    // ============================================================
    // 人机验证：本地模式不弹；公网模式真实强制。答案不下发、一次性、5 分钟过期。
    if (req.method === 'GET' && p === '/api/auth/captcha') {
      return send(res, 200, security.createCaptcha());
    }
    // 统一账号票据登录：票据一次性、60 秒有效，由规芯账号中心核销并校验开通状态。
    if (req.method === 'GET' && p === '/api/auth/sso') {
      if (authProviderFor(req) === 'supabase') {
        return send(res, 410, { ok: false, code: 'AUTH_PROVIDER_SUPABASE', msg: '当前站点使用独立账号，不再接受门户登录票据，请直接在本站登录' });
      }
      if (!SSO_SECRET) return send(res, 503, { ok: false, code: 'SSO_NOT_CONFIGURED', msg: '统一登录尚未配置' });
      const ticket = String(url.searchParams.get('ticket') || '');
      if (!ticket) return send(res, 400, { ok: false, code: 'TICKET_REQUIRED', msg: '缺少登录票据，请从规芯门户进入' });
      let data;
      try {
        const r = await fetch(IDENTITY_URL + '/api/sso/redeem', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-SSO-Secret': SSO_SECRET },
          body: JSON.stringify({ ticket, app: ssoAppKeyOf(req) }),
          signal: AbortSignal.timeout(5000)
        });
        data = await r.json().catch(() => ({}));
        if (!r.ok || !data.ok) return send(res, 401, { ok: false, code: 'SSO_DENIED', msg: data.error || '票据无效或已过期' });
      } catch {
        return send(res, 502, { ok: false, code: 'SSO_UNREACHABLE', msg: '连不上统一账号中心，请稍后再试' });
      }
      const out = auth.ssoLogin({
        email: data.user && data.user.email,
        displayName: data.user && data.user.name,
        dataOwner: data.user && data.user.dataOwner,
        role: data.user && data.user.role,
        app: ssoAppKeyOf(req)
      });
      if (!out.ok) return send(res, 400, out);
      obs.counter('login.sso.ok');
      obs.log('info', 'auth.sso', { username: out.user && out.user.username });
      return send(res, 200, out);
    }
    if (req.method === 'POST' && p === '/api/auth/register') {
      const b = await readBody(req);
      const cfg = security.config();
      if (cfg.captchaRequired) {
        const cap = security.verifyCaptcha(b.captchaId, b.captchaAnswer);
        if (!cap.ok) return send(res, 400, cap);
      }
      const independent = authProviderFor(req) === 'supabase';
      if (cfg.publicMode) {
        // 公网自助注册必须留下真实邮箱；未配置邮件网关时不发验证邮件，
        // 账号以未开通状态进入待开通队列，由平台负责人核对后开通。
        if (!String(b.email || '').trim()) return send(res, 400, { ok: false, code: 'EMAIL_REQUIRED', msg: '公网注册必须填写邮箱' });
      }
      // The public entry may create an unentitled account only. Never accept a caller's
      // role, team, paid tier or change-context ID. Do not put an email into chain refs.
      const r = await exec.write({
        contractId: 'auth.register', chainType: 'auth',
        payload: { username: b.username, email: b.email, password: b.password, displayName: b.displayName },
        ctx: { actor: 'registration-visitor', role: 'visitor', tier: 'public', authorized: false },
        handler: independent ? registerIndependent : fields => auth.registerUser(fields)
      });
      delete r.meta;
      if (independent) return send(res, r.ok ? 200 : identityFailureStatus(r.code), r);
      if (r.ok) {
        if (r.user && r.user.email && cfg.emailConfigured && (cfg.emailVerificationRequired || cfg.emailConfigured)) {
          const sent = await auth.requestEmailVerification(r.user.email);
          r.verificationRequired = true;
          r.delivered = !!sent.delivered;
          r.verificationNote = sent.verified ? '这个邮箱已经验证过了。' : (sent.delivered ? '验证码已发到邮箱，请查收。' : (sent.message || sent.msg || '验证码未能发送，请联系平台负责人。'));
        }
      }
      return send(res, r.ok ? 200 : 400, r);
    }
    if (req.method === 'POST' && p === '/api/auth/login') {
      const b = await readBody(req);
      if (authProviderFor(req) === 'supabase') {
        const email = String(b.email || b.username || '').trim().toLowerCase();
        const password = String(b.password || '');
        if (!email || !password) return send(res, 400, { ok: false, code: 'INVALID', msg: '邮箱和密码都要填写' });
        const out = await supabaseAuth.loginWithPassword({ email, password });
        const r = out.ok
          ? await auth.completeSupabaseLogin({
            supabaseUser: out.user,
            displayName: out.user && out.user.user_metadata && out.user.user_metadata.display_name
          })
          : out;
        obs.counter('login.supabase.' + (r.ok ? 'ok' : (r.code || 'fail')));
        if (r.ok) obs.log('info', 'auth.login', { provider: 'supabase', username: r.user && r.user.username });
        return send(res, r.ok ? 200 : identityFailureStatus(r.code), r);
      }
      const loginCfg = security.config();
      let r = await auth.login(b, clientKey(req), { requireEmailVerified: loginCfg.emailVerificationRequired && loginCfg.emailConfigured });
      // 本地兼容模式保留统一账号回退；GLOBAL 的 Supabase 模式不会走到这里。
      if (!r.ok && r.code === 'AUTH') {
        const loginEmail = String(b.email || b.username || '').trim();
        if (loginEmail.indexOf('@') > 0 && SSO_SECRET && IDENTITY_URL) {
          try {
            const ir = await fetch(IDENTITY_URL + '/api/sso/password-login', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', 'X-SSO-Secret': SSO_SECRET },
              body: JSON.stringify({ email: loginEmail, password: String(b.password || '') }),
              signal: AbortSignal.timeout(5000)
            });
            const idata = await ir.json().catch(() => ({}));
            if (ir.ok && idata.ok && idata.user && idata.user.email) {
              r = auth.ssoLogin({
                email: idata.user.email,
                displayName: idata.user.name,
                dataOwner: idata.user.dataOwner,
                role: idata.user.role
              });
            } else if (idata && idata.code === 'NOT_ENTITLED') {
              r = { ok: false, code: 'NOT_ENTITLED', msg: idata.error || '外贸系统还没有对你开通，请联系平台负责人开通后再试' };
            } else if (idata && idata.code === 'MUST_CHANGE_PASSWORD') {
              r = { ok: false, code: 'MUST_CHANGE_PASSWORD', msg: idata.error || '请先在门户修改临时密码，再进入业务系统' };
            }
          } catch (e) { /* 统一账号中心不可达时保持凭据错误 */ }
        }
      }
      obs.counter('login.' + (r.ok ? 'ok' : (r.code || 'fail')));
      if (r.ok) obs.log('info', 'auth.login', { username: b.username });
      // 错误码 → 状态码：401 凭据错误 / 403 未激活或已过期 / 429 被限流
      let code = 200;
      if (!r.ok) {
        if (r.code === 'AUTH') code = 401;
        else if (r.code === 'RATE_LIMITED') code = 429;
        else if (r.code === 'NOT_AUTHORIZED' || r.code === 'EXPIRED' || r.code === 'EMAIL_NOT_VERIFIED') code = 403;
        else if (r.code === 'MFA_REQUIRED') code = 401;
        else code = 400;
      }
      return send(res, code, r);
    }
    // ---- 二次验证第二步（登录时已拿到一次性挑战令牌）----
    if (req.method === 'POST' && p === '/api/auth/mfa/verify') {
      const b = await readBody(req);
      const r = auth.completeMfa(b.mfaToken, b.code);
      obs.counter('mfa.verify.' + (r.ok ? 'ok' : 'fail'));
      if (r.ok) {
        hc.append('auth', 'mfa.login', { username: r.user.username });
        return send(res, 200, r);
      }
      return send(res, r.code === 'MFA_EXPIRED' ? 401 : 400, r);
    }
    // 邮件链接登录不自动注册；短期 verifier 仅在本站 HTTPS 浏览器内使用。
    if (req.method === 'POST' && p === '/api/auth/email/login-link') {
      if (authProviderFor(req) !== 'supabase') return send(res, 400, { ok: false, code: 'AUTH_PROVIDER_LOCAL', msg: '当前站点不使用邮件链接登录' });
      const b = await readBody(req);
      const email = String(b.email || '').trim().toLowerCase();
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || email.length > 254) return send(res, 400, { ok: false, code: 'INVALID', msg: '邮箱格式不正确' });
      if (security.config().captchaRequired) {
        const cap = security.verifyCaptcha(b.captchaId, b.captchaAnswer);
        if (!cap.ok) return send(res, 400, cap);
      }
      const verifier = crypto.randomBytes(32).toString('base64url');
      const out = await supabaseAuth.requestLoginLink(email, verifier);
      if (!out.ok) return send(res, identityFailureStatus(out.code), { ok: false, code: out.code, msg: out.msg });
      res.setHeader('Set-Cookie', '__Host-global-link=' + verifier + '; Max-Age=900; Path=/; Secure; HttpOnly; SameSite=Lax');
      hc.append('auth', 'login-link:requested', { provider: 'supabase', mailStatus: 'accepted' });
      return send(res, 200, out);
    }
    // ---- 邮箱验证 ----
    if (req.method === 'POST' && p === '/api/auth/supabase/exchange') {
      if (authProviderFor(req) !== 'supabase') return send(res, 400, { ok: false, code: 'AUTH_PROVIDER_LOCAL', msg: '当前站点不使用独立邮箱确认' });
      const b = await readBody(req);
      if (b.code !== undefined) {
        const match = /(?:^|;\s*)__Host-global-link=([a-zA-Z0-9_-]{43})(?:;|$)/.exec(req.headers.cookie || '');
        const out = await supabaseAuth.exchangeLoginCode(b.code, match ? match[1] : '');
        if (!out.ok) return send(res, identityFailureStatus(out.code), { ok: false, code: out.code, msg: out.msg });
        res.setHeader('Set-Cookie', '__Host-global-link=; Max-Age=0; Path=/; Secure; HttpOnly; SameSite=Lax');
        const login = await auth.completeSupabaseLogin({ supabaseUser: out.user });
        hc.append('auth', 'login-link:exchanged', { provider: 'supabase', result: login.ok ? 'ok' : login.code });
        return send(res, login.ok ? 200 : identityFailureStatus(login.code), login);
      }
      const got = await supabaseAuth.getUser(String(b.accessToken || ''));
      if (!got.ok) return send(res, got.code === 'AUTH_NOT_CONFIGURED' || got.code === 'AUTH_SERVICE_UNAVAILABLE' ? 503 : 401, { ok: false, code: got.code === 'AUTH_NOT_CONFIGURED' || got.code === 'AUTH_SERVICE_UNAVAILABLE' ? got.code : 'AUTH', msg: got.msg || '邮件链接无效或已过期，请重新申请' });
      const bound = auth.bindSupabaseUser({
        supabaseUser: got.user,
        displayName: got.user && got.user.user_metadata && got.user.user_metadata.display_name
      });
      if (!bound.ok) return send(res, identityFailureStatus(bound.code), bound);
      hc.append('auth', 'supabase.emailVerified', { provider: 'supabase' });
      return send(res, 200, { ok: true, emailVerified: true, user: auth.publicUser(bound.user), authProvider: 'supabase' });
    }
    if (req.method === 'POST' && p === '/api/auth/email/verify') {
      if (authProviderFor(req) === 'supabase') return send(res, 410, { ok: false, code: 'AUTH_PROVIDER_SUPABASE', msg: '请打开邮箱里的确认链接完成验证' });
      const b = await readBody(req);
      const r = auth.verifyEmailCode(b.email, b.code);
      obs.counter('auth.email.verify.' + (r.ok ? 'ok' : 'fail'));
      if (r.ok) hc.append('auth', 'email.verified', { username: r.username });
      return send(res, r.ok ? 200 : 400, r);
    }
    if (req.method === 'POST' && p === '/api/auth/email/resend') {
      const b = await readBody(req);
      if (authProviderFor(req) === 'supabase') {
        const email = String(b.email || '').trim().toLowerCase();
        if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return send(res, 400, { ok: false, code: 'INVALID', msg: '邮箱格式不正确' });
        if (!supabaseAuth.inTeam(email)) return send(res, 403, supabaseAuth.teamOnly());
        const out = await supabaseAuth.resendConfirmation(email);
        if (!out.ok) return send(res, identityFailureStatus(out.code), { ok: false, code: out.code, msg: out.msg });
        return send(res, 200, { ok: true, accepted: true, delivered: false, mailStatus: 'accepted', mailService: 'supabase', note: out.note });
      }
      const r = await auth.requestEmailVerification(b.email);
      // 不暴露"这个邮箱是否注册过"：没注册也返回同样的 200 外壳。
      return send(res, 200, {
        ok: true,
        delivered: !!r.delivered,
        note: r.delivered ? '验证码已发出，请查收邮箱。' : (r.note || '未能确认发出验证码。请稍后重试或联系平台负责人。')
      });
    }

    // ---- 找回密码 ----
    // 用户没登录、没有会话，所以这两步不走统一写执行器（治理会以「未授权」拒绝），
    // 但必须进哈希链留痕；且**绝不把验证码写进链路，也不在响应里返回**。
    if (req.method === 'POST' && p === '/api/auth/password-reset/request') {
      const b = await readBody(req);
      if (security.config().captchaRequired) {
        const cap = security.verifyCaptcha(b.captchaId, b.captchaAnswer);
        if (!cap.ok) return send(res, 400, cap);
      }
      if (authProviderFor(req) === 'supabase') {
        const email = String(b.email || '').trim().toLowerCase();
        if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || email.length > 254) return send(res, 400, { ok: false, code: 'INVALID', msg: '邮箱格式不正确' });
        if (!supabaseAuth.inTeam(email)) return send(res, 403, supabaseAuth.teamOnly());
        const out = await supabaseAuth.requestPasswordReset(email);
        if (!out.ok) return send(res, identityFailureStatus(out.code), { ok: false, code: out.code, msg: out.msg });
        obs.counter('auth.reset.request.supabase');
        hc.append('auth', 'password-reset:requested', { provider: 'supabase', mailStatus: 'accepted' });
        return send(res, 200, { ok: true, accepted: true, delivered: false, mailStatus: 'accepted', mailService: 'supabase', note: out.note });
      }
      const r = auth.requestPasswordReset(b);
      obs.counter('auth.reset.request.' + (r.ok ? 'ok' : 'fail'));
      if (r.ok) hc.append('auth', 'password-reset:requested', { delivered: !!r.delivered });
      return send(res, r.ok ? 200 : 400, r);
    }
    if (req.method === 'POST' && p === '/api/auth/password-reset/confirm') {
      const b = await readBody(req);
      if (authProviderFor(req) === 'supabase') {
        const pwd = String(b.newPassword || '');
        if (pwd.length < 6 || pwd.length > 200) return send(res, 400, { ok: false, code: 'WEAK_PASSWORD', msg: '新密码需 6–200 位' });
        const out = await supabaseAuth.updatePassword(String(b.accessToken || ''), pwd);
        if (!out.ok) {
          const unavailable = out.code === 'AUTH_NOT_CONFIGURED' || out.code === 'AUTH_SERVICE_UNAVAILABLE';
          return send(res, unavailable ? 503 : 401, { ok: false, code: unavailable ? out.code : 'AUTH', msg: unavailable ? out.msg : '重设链接无效或已过期，请重新申请找回密码' });
        }
        const bound = auth.bindSupabaseUser({ supabaseUser: out.user });
        if (!bound.ok) return send(res, identityFailureStatus(bound.code), bound);
        const revoked = auth.revokeUserSessions(bound.user.username);
        obs.counter('auth.reset.confirm.supabase');
        hc.append('auth', 'password-reset:completed', { username: bound.user.username, provider: 'supabase' });
        return send(res, 200, { ok: true, username: bound.user.username, email: bound.user.email || '', revokedSessions: revoked });
      }
      const r = await auth.resetPassword(b);
      obs.counter('auth.reset.confirm.' + (r.ok ? 'ok' : 'fail'));
      if (r.ok) hc.append('auth', 'password-reset:completed', { username: r.username });
      return send(res, r.ok ? 200 : 400, r);
    }
    if (req.method === 'POST' && p === '/api/auth/logout') {
      const r = auth.logout(getToken(req));
      obs.counter('auth.logout');
      return send(res, r.ok ? 200 : 401, r);
    }
    if (req.method === 'GET' && p === '/api/auth/session') {
      const r = auth.sessionInfo(getToken(req));
      return send(res, r.ok ? 200 : 401, r);
    }
    if (req.method === 'GET' && p === '/api/config/public') {
      const c = auth.getConfig();
      return send(res, 200, {
        ok: true, paymentQrUrl: c.paymentQrUrl, paymentNote: c.paymentNote,
        priceCny: c.priceCny, periodMonths: c.periodMonths, contactNote: c.contactNote,
        plans: planLimits.listPublic(),
        languages: languagePolicy.publicList(),
        legal: {
          companyName: c.companyName || '',
          icpNo: c.icpNo || '',
          contactEmail: c.contactEmail || '',
          domain: c.domain || ''
        },
        // 品牌与一句话定位：登录页也要显示正确名字，所以放在公开配置里
        brand: brandForHost(req), tagline: rulepacks.tagline(),
        security: {
          publicMode: security.config().publicMode,
          authProvider: authProviderFor(req),
          registrationMode: authProviderFor(req) === 'supabase' ? 'team' : 'local',
          teamConfigured: authProviderFor(req) === 'supabase' ? supabaseAuth.teamConfigured() : undefined,
          captchaRequired: security.config().captchaRequired,
          emailVerificationRequired: authProviderFor(req) === 'supabase' ? true : security.config().emailVerificationRequired,
          emailConfigured: authProviderFor(req) === 'supabase' ? supabaseAuth.config().configured : security.config().emailConfigured,
          https: security.isSecureRequest(req)
        }
      });
    }
    // ---- 买方确认链接：凭一次性 token 查看报价并确认，不开放账号 ----
    const confirmMatch = p.match(/^\/api\/flow\/confirm\/([^/]{1,128})$/);
    if (confirmMatch) {
      const token = confirmMatch[1];
      const q = flow.getByConfirmToken(token);
      if (!q) return send(res, 404, { ok: false, code: 'CONFIRM_NOT_FOUND', msg: '确认链接无效' });
      if (!q.sendable || q.status !== 'READY') return send(res, 409, { ok: false, code: 'QUOTE_NOT_SENDABLE', msg: '这份报价还不是可发送状态，不能确认' });
      if (q.confirmExpiresAt && Date.parse(q.confirmExpiresAt) < Date.now()) return send(res, 410, { ok: false, code: 'CONFIRM_EXPIRED', msg: '确认链接已过期' });
      if (req.method === 'GET') {
        return send(res, 200, { ok: true, quote: { quoteId: q.quoteId, version: q.version, status: q.status, lines: q.lines, totals: q.totals, validUntil: q.validUntil, expiresAt: q.confirmExpiresAt } });
      }
      if (req.method === 'POST') {
        const b = await readBody(req);
        const r = flow.confirmByToken(token, b);
        if (r.ok) hc.append('flow', 'flow.confirm.public', { quoteId: q.quoteId, decision: r.record && r.record.decision });
        return send(res, r.ok ? 200 : 400, r);
      }
    }

    // ---- 公开需求表：客户不登录提交独立站需求，进入待认领池 ----
    if (req.method === 'POST' && p === '/api/landing/inquiry') {
      const b = await readBody(req, 12000);
      const slug = String(b?.slug || '');
      const email = String(b?.email || '').trim().toLowerCase();
      const message = String(b?.message || '').trim();
      if (!/^[a-z0-9-]{1,60}$/.test(slug) || typeof b.email !== 'string' || email.length > 254 ||
          !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || typeof b.message !== 'string' ||
          !message || message.length > 2000 || b.consent !== true || b.website) {
        return send(res, 400, { ok: false, code: 'INVALID' });
      }
      const page = merchantLanding.getPublic(slug);
      if (!page?.owner) return send(res, 404, { ok: false, code: 'LANDING_NOT_FOUND' });
      // Only the published record selects the recipient. Do not accept actor, assignee,
      // product, workspace or change-context IDs from an anonymous visitor.
      const out = await exec.write({
        contractId: 'growth.inquiry.landing', payload: { slug, email, message, consent: true },
        ctx: { actor: 'landing-visitor', owner: page.owner, scope: page.owner, role: 'visitor', tier: 'public', authorized: false },
        chainType: 'business', refOf: r => r.inquiry?.id,
        handler: () => growth.addInquiry(page.owner, { buyer: email, text: message, source: 'landing:' + slug })
      });
      return send(res, out.ok ? 201 : statusFor(out), out.ok ? { ok: true } : { ok: false, code: out.code });
    }
    if (req.method === 'POST' && p === '/api/delivery/intake') {
      const b = await readBody(req, 64 * 1024);
      const out = shopifyDelivery.intake(b);
      if (out.ok) obs.counter('delivery.intake');
      return send(res, out.ok ? 201 : 400, out);
    }

    // ---- 探索模式（免费第一步）：不登录也能用 ----
    // 产品前门：先给结论，再谈注册。四个端点全部无状态、不落盘，
    // 因此不需要契约 / 边界 / 会话，也不产生任何业务数据。
    if (req.method === 'GET' && p === '/api/explore/meta') {
      return send(res, 200, explore.meta());
    }
    if (req.method === 'POST' && p === '/api/explore/diagnose') {
      const b = await readBody(req);
      const r = explore.diagnose(b);
      return send(res, r.ok ? 200 : 400, r);
    }
    if (req.method === 'POST' && p === '/api/explore/preflight') {
      const b = await readBody(req);
      const r = explore.preflight(b);
      return send(res, r.ok ? 200 : 400, r);
    }
    if (req.method === 'POST' && p === '/api/explore/cost') {
      const b = await readBody(req);
      const r = explore.cost(b);
      return send(res, r.ok ? 200 : 400, r);
    }
    if (req.method === 'POST' && p === '/api/explore/compliance') {
      const b = await readBody(req);
      const r = explore.compliance(b);
      return send(res, r.ok ? 200 : 400, r);
    }
    if (req.method === 'GET' && p === '/api/explore/providers') {
      return send(res, 200, explore.listProviders({ category: url.searchParams.get('category') }));
    }
    // 选品诊断：登录后可用；只算账、不接平台数据，也不写业务库。
    if (req.method === 'POST' && p === '/api/select/diagnose') {
      const sess = auth.requireAnySession(getToken(req));
      if (!sess.ok) return send(res, 401, sess);
      const b = await readBody(req);
      const r = selectCore.diagnose(b);
      return send(res, r.ok ? 200 : 400, r);
    }
    // 免费探索登录：密码正确但未付费 / 已过期 → 只读探索会话（不是绕过付费）
    if (req.method === 'POST' && p === '/api/auth/free-login') {
      const b = await readBody(req);
      if (authProviderFor(req) === 'supabase') {
        const email = String(b.email || b.username || '').trim().toLowerCase();
        const password = String(b.password || '');
        if (!email || !password) return send(res, 400, { ok: false, code: 'INVALID', msg: '请填写 GLOBAL 邮箱和密码' });
        const out = await supabaseAuth.loginWithPassword({ email, password });
        const login = out.ok ? await auth.completeSupabaseLogin({ supabaseUser: out.user, allowFree: true }) : out;
        return send(res, login.ok ? 200 : identityFailureStatus(login.code), login);
      }
      const r = await auth.freeLogin(b, clientKey(req));
      obs.counter('free_login.' + (r.ok ? 'ok' : (r.code || 'fail')));
      if (r.ok) return send(res, 200, r);
      if (r.code === 'AUTH') return send(res, 401, r);
      if (r.code === 'RATE_LIMITED') return send(res, 429, r);
      return send(res, 400, r);
    }
    // 首次启动初始管理员凭据：**本机回环 + 凭据文件仍在**才提供。
    // 后端未设置 SUPERADMIN_PWD 时口令是每次部署都不同的随机值，
    // 所以登录页必须从真实文件回读，不能写死 —— 写死就是一个永远登不进去的账号。
    // 平台主记住口令后删除 data/_superadmin-credentials.txt，此接口即停止提供。
    if (req.method === 'GET' && p === '/api/auth/initial-credentials') {
      if (authProviderFor(req) === 'supabase') return send(res, 200, { ok: true, available: false });
      // 反向代理下 socket 是 127.0.0.1，必须看代理写入的真实客户端地址；
      // 只信 X-Real-IP（Nginx 用 $remote_addr 覆盖），不信可被伪造的 XFF 首项。
      const realIp = String(req.headers['x-real-ip'] || (req.socket && req.socket.remoteAddress) || '');
      if (!auth.isLoopbackAddress(realIp)) {
        return send(res, 403, { ok: false, code: 'FORBIDDEN', msg: '初始管理员凭据仅允许本机访问' });
      }
      const c = (() => {
        try { return auth.readInitialCredentials(); }
        catch (e) { return { available: false, reason: 'SEED_FAILED', msg: '账号体系初始化失败：' + (e && e.message ? e.message : String(e)) }; }
      })();
      // 口令绝不写日志、不进哈希链、不进可观测计数 —— 审计轨迹里不能留明文口令
      return send(res, 200, {
        ok: true,
        available: !!c.available,
        username: c.available ? c.username : null,
        password: c.available ? c.password : null,
        reason: c.reason || null,
        msg: c.msg || null,
        source: c.source || null
      });
    }

    // ============================================================
    // 统一鉴权：免登录区里每个端点都已 return，凡是能落到这里的
    // /api/ 路径一律必须持有有效会话。
    // 旧写法只覆盖 /api/system/*、/api/pipelines、/api/pipeline/run 三个前缀，
    // 结果 /api/contracts、/api/semantic、/api/seo/catalog、/api/seo/audit
    // 成了无鉴权裸接口（由 test-branch-exhaustion.js 真实 HTTP 实测发现，已修）。
    // 白名单式前缀会随新增端点持续漏，改为「默认拒绝 + 显式免登录」才不会漏。
    // ============================================================
    if (p.startsWith('/api/')) {
      const sess0 = auth.requireAnySession(getToken(req));
      if (!sess0.ok) return send(res, 401, sess0);
      // 免费探索会话：只放行探索与账号自助，其余一律 403（不是 401——会话是有效的，只是没买）。
      if (sess0.session.tier === 'free') {
        const FREE_ALLOWED = ['/api/explore/', '/api/auth/session', '/api/auth/logout', '/api/auth/password', '/api/system/rev'];
        const allowed = FREE_ALLOWED.some(prefix =>
          prefix.endsWith('/') ? p.indexOf(prefix) === 0 : p === prefix);
        if (!allowed) {
          return send(res, 403, {
            ok: false, code: 'NOT_AUTHORIZED', tier: 'free',
            msg: '该功能需要激活后使用；诊断、成本试算、合规清单、服务商目录不需要激活',
            freeAllowed: FREE_ALLOWED,
            hint: '先完成免费诊断；需要保存 Listing / 报关 / 结算数据时，再由平台主激活账号'
          });
        }
      }
    }
    if (req.method === 'GET' && p === '/api/system/isolation') {
      return send(res, 200, {
        ok: true,
        mode: (ALLOWED_ORIGINS.length || HOST_ALLOWLIST.length) ? 'explicit-allowlist' : 'loopback-only',
        binding: HOST + ':' + PORT,
        allowedHosts: ALLOWED_HOSTS,
        allowedOrigins: ALLOWED_ORIGINS,
        enforced: ['HOST_REQUIRED', 'HOST_NOT_ALLOWED', 'ORIGIN_NOT_ALLOWED'],
        note: '仅约束落到本服务的请求；共享服务器上其它域名的 vhost / Nginx 配置不在本项目范围内，本项目不读写。'
      });
    }
    if (req.method === 'GET' && p === '/api/system/modules') {
      return send(res, 200, { ok: true, modules: bus.getModules(), pipelines: pipeline.list() });
    }
    if (req.method === 'GET' && p === '/api/system/health') {
      const { session } = auth.requireAnySession(getToken(req));
      const owner = session.dataOwner || session.username;
      const admin = session.role === 'superadmin';
      const health = obs.health(), storage = store.health(), chain = hc.verify();
      if (!admin) {
        // Global event buffers include other workspaces and internal error details.
        const ownSummaries = rows => rows.filter(e => e.meta?.actor === session.username &&
          ['write.ok', 'change.bound'].includes(e.msg)).map(({ ts, level, msg }) => ({ ts, level, msg }));
        health.recentEvents = ownSummaries(health.recentEvents);
        health.recentErrors = ownSummaries(health.recentErrors);
      }
      return send(res, 200, {
        ok: true,
        observability: health,
        hashchain: admin ? chain : { ok: chain.ok, count: chain.count, brokenAt: chain.brokenAt },
        contracts: contracts.selftest(),
        boundaries: boundary.load(),
        governanceRules: governance.rules.map(r => ({ id: r.id, desc: r.desc })),
        changes: changes.summary(owner),
        rpa: rpa.summarize(owner),
        store: admin ? storage : { ok: storage.ok }
      });
    }
    // 数据版本号：前端每 8 秒查一次，变了就重载当前视图（准实时跟进后台改动）
    if (req.method === 'GET' && p === '/api/system/rev') {
      return send(res, 200, { ok: true, rev: store.rev(), at: new Date().toISOString() });
    }
    // 哈希链 = 全租户审计轨迹 → 仅超级管理员可读；且限制条数（防止一次拉走全量）
    if (p === '/api/system/hashchain' || p === '/api/system/hashchain/verify' || p === '/api/system/hashchain/heal') {
      const sa = auth.requireSuperAdmin(getToken(req));
      if (!sa.ok) return send(res, 403, { ok: false, code: sa.code || 'FORBIDDEN', msg: '哈希链为全租户审计轨迹，仅超级管理员可访问' });
    }
    if (req.method === 'GET' && p === '/api/system/hashchain') {
      const n = Math.min(200, Math.max(1, parseInt(url.searchParams.get('n') || '10', 10) || 10));
      return send(res, 200, { ok: true, chain: hc.tail(n), n });
    }
    if (req.method === 'POST' && p === '/api/system/hashchain/verify') {
      return send(res, 200, hc.verify());
    }
    if (req.method === 'POST' && p === '/api/system/hashchain/heal') {
      return send(res, 200, hc.heal());
    }
    // 持久化完整性巡检（损坏文件 / 隔离区 / 备份状态）—— 运维可见，不再静默
    if (req.method === 'GET' && p === '/api/system/store') {
      const sa = auth.requireSuperAdmin(getToken(req));
      if (!sa.ok) return send(res, 403, { ok: false, code: 'FORBIDDEN', msg: '存储巡检仅超级管理员可访问' });
      return send(res, 200, { ok: true, integrity: store.integrity(), health: store.health() });
    }
    // 最近的真实请求（内存环形缓冲，不落盘）—— 全站运维视图，仅平台负责人可读
    if (req.method === 'GET' && p === '/api/system/requests') {
      const sa = auth.requireSuperAdmin(getToken(req));
      if (!sa.ok) return send(res, 403, { ok: false, code: sa.code || 'FORBIDDEN', msg: '请求日志仅平台负责人可查看' });
      const limit = Math.min(200, Math.max(1, parseInt(url.searchParams.get('n') || '50', 10) || 50));
      return send(res, 200, { ok: true, requests: requestLog.slice(-limit), total: requestLog.length });
    }
    if (req.method === 'GET' && p === '/api/system/boundaries') {
      return send(res, 200, { ok: true, boundaries: boundary.load() });
    }
    if (req.method === 'POST' && p === '/api/system/boundary') {
      const sa = auth.requireSuperAdmin(getToken(req));
      if (!sa.ok) return send(res, 403, sa);
      const b = await readBody(req);
      if (!b || typeof b.moduleId !== 'string' || !b.moduleId.trim() ||
          !b.bounds || typeof b.bounds !== 'object' || Array.isArray(b.bounds)) {
        return send(res, 400, { ok: false, code: 'INVALID', msg: 'moduleId（非空字符串）与 bounds（对象）必填' });
      }
      for (const k of ['read', 'write', 'events']) {
        if (b.bounds[k] !== undefined &&
            (!Array.isArray(b.bounds[k]) || !b.bounds[k].every(x => typeof x === 'string'))) {
          return send(res, 400, { ok: false, code: 'INVALID', msg: 'bounds.' + k + ' 必须是字符串数组' });
        }
      }
      const nb = boundary.setBoundary(b.moduleId, b.bounds);
      if (!nb) return send(res, 400, { ok: false, code: 'INVALID', msg: 'moduleId 非法，未写入边界' });
      return send(res, 200, { ok: true, boundary: nb });
    }
    if (req.method === 'POST' && p === '/api/system/governance/evaluate') {
      const b = await readBody(req);
      const raw = (b && b.ctx && typeof b.ctx === 'object') ? b.ctx : {};
      // 反「假门禁」：结论型布尔必须由服务端依据真实状态重算，
      // 不能让调用方自己填 true 就得到 ok:true（旧实现正是这样，等于没有门禁）。
      // 反「假门禁」：结论型字段 / 策略阈值一律不接受调用方自填。
      // 旧实现把 b.ctx 原样送进规则，填 authorized:true 即可拿 ok:true。
      // 名单必须覆盖所有「能改变结论」的字段；只列 8 个布尔会留下 seoThreshold
      // 这类可下调阈值的旁路（第十二轮真实 HTTP 复核发现，已收口）。
      const CONCLUSION_KEYS = [
        'contractOk', 'boundaryOk', 'authorized', 'contextOk', 'contentOk', 'seoScore',
        'seoThreshold', 'role', 'session', 'actor', 'ok', 'releasable', 'mode',
        'results', 'failed', 'evidence', 'passed', 'score', 'tested', 'chained', 'chainOk',
        'contractReason', 'boundaryReason', 'contentReason', 'contextReason'
      ];
      const forged = CONCLUSION_KEYS.filter(k => Object.prototype.hasOwnProperty.call(raw, k));
      if (forged.length) {
        return send(res, 400, {
          ok: false, code: 'CONCLUSION_FIELDS_FORBIDDEN',
          msg: '治理结论不接受调用方自填，必须由服务端按真实状态重算',
          fields: forged,
          hint: '请提供原始材料：moduleId / contractId / payload / target / changeContextId / html / url / contextRequired / seoRequired'
        });
      }
      // 服务端真实重算（每一项都来自系统状态，不是入参镜像）
      const sess = auth.requireSession(getToken(req));
      const evContract = raw.contractId ? contracts.validate(raw.contractId, raw.payload) : null;
      const evBoundary = raw.target ? boundary.assert(raw.moduleId, 'write', raw.target) : null;
      const evRedline = (typeof raw.html === 'string' && raw.html)
        ? core.scanFields({ title: raw.title || '', desc: raw.html }) : null;
      const evSeo = (typeof raw.html === 'string' && raw.html) ? seo.auditHtml(raw.html, raw.url) : null;
      const evContext = raw.changeContextId
        ? changes.get(raw.changeContextId, sess.ok ? sess.session.username : '*') : null;
      const realCtx = {
        moduleId: raw.moduleId,
        contractOk: evContract ? evContract.ok : false,
        contractId: raw.contractId || null,
        boundaryOk: evBoundary ? evBoundary.ok : false,
        boundaryReason: evBoundary && !evBoundary.ok ? evBoundary.reason : undefined,
        target: raw.target || null,
        authorized: sess.ok === true,
        actor: sess.ok ? sess.session.username : null,
        contextRequired: !!raw.contextRequired,
        contextOk: !!evContext,
        contextId: raw.changeContextId || null,
        contentOk: evRedline ? !evRedline.block : undefined,
        contentReason: evRedline && evRedline.block ? '内容命中红线' : undefined,
        seoRequired: !!raw.seoRequired,
        // 阈值由服务端固定：调用方不得把 70 改成 0 让低分内容"通过诊断"。
        seoThreshold: governance.SEO_DEFAULT_THRESHOLD,
        seoScore: evSeo ? evSeo.score : undefined
      };
      const ev = governance.evaluate(realCtx);
      // 明确标注：这是**诊断求值**，不是发布门禁；真正的门禁在 exec.js 统一写路径。
      return send(res, 200, {
        ok: ev.ok, mode: 'server-computed', releasable: false,
        note: '结论由服务端真实状态重算；本端点仅用于诊断，发布门禁以 exec.js 为准',
        assumptions: {
          contextRequired: !!raw.contextRequired,
          seoRequired: !!raw.seoRequired,
          seoThreshold: governance.SEO_DEFAULT_THRESHOLD,
          policySource: 'server-fixed',
          note: '前两项是诊断用的 what-if 条件，不是门禁结论；阈值固定不可由调用方下调'
        },
        results: ev.results, failed: ev.failed,
        evidence: {
          contract: evContract ? { ok: evContract.ok, errors: evContract.errors || [] } : null,
          boundary: evBoundary ? { ok: evBoundary.ok, reason: evBoundary.reason || null } : null,
          session: { ok: sess.ok, actor: realCtx.actor },
          redline: evRedline ? { blocked: !!evRedline.block, hits: evRedline.hits || [] } : null,
          seo: evSeo ? { score: evSeo.score, passed: evSeo.passed, total: evSeo.total } : null,
          changeContext: evContext ? { ok: true, id: evContext.id } : null
        }
      });
    }
    if (req.method === 'GET' && p === '/api/pipelines') {
      return send(res, 200, { ok: true, pipelines: pipeline.list() });
    }
    if (req.method === 'POST' && p === '/api/pipeline/run') {
      const sess = auth.requireSession(getToken(req));
      if (!sess.ok) return send(res, 401, sess);
      if (sess.session.dataRole === 'viewer') return send(res, 403, { ok: false, code: 'FORBIDDEN' });
      const b = await readBody(req);
      const owner = sess.session.dataOwner || sess.session.username;
      const r = await pipeline.run(b.id, b.input, { owner, scope: owner, actor: sess.session.username });
      return send(res, r.ok ? 200 : 400, r);
    }

    // ============================================================
    // 契约 / 语义层（可查询，可自检）
    // ============================================================
    if (req.method === 'GET' && p === '/api/contracts') {
      return send(res, 200, { ok: true, selftest: contracts.selftest(), contracts: contracts.list() });
    }
    if (req.method === 'GET' && p === '/api/semantic') {
      return send(res, 200, { ok: true, entities: semantic.describe() });
    }
    if (req.method === 'GET' && p === '/api/seo/catalog') {
      const brief = (c, tier) => ({
        id: c.id, cat: c.cat, sev: c.sev || null, title: c.title, tier,
        rationale: c.rationale || c.requires || null,
        source: c.source || null, requires: c.requires || null, howToVerify: c.howToVerify || null
      });
      return send(res, 200, {
        ok: true,
        gate: seo.CHECKS.map(c => brief(c, 'gate')),
        extended: seo.EXTENDED.map(c => brief(c, 'extended')),
        external: seo.EXTERNAL.map(c => brief(c, 'external')),
        counts: { gate: seo.CHECKS.length, extended: seo.EXTENDED.length,
          external: seo.EXTERNAL.length, decidable: seo.DECIDABLE_COVERAGE,
          total: seo.CATALOG_COVERAGE },
        note: seo.COVERAGE_NOTE
      });
    }
    if (req.method === 'POST' && p === '/api/seo/audit') {
      const b = await readBody(req);
      if (typeof b.html !== 'string' || !b.html.trim())
        return send(res, 400, { ok: false, code: 'INVALID', msg: 'html 必填' });
      return send(res, 200, seo.auditHtmlFull(b.html, b.url || null));
    }

    // ============================================================
    // 红线扫描 / Listing 生成（计算类：留痕但不改业务数据）
    // ============================================================
    if (req.method === 'POST' && p === '/api/redline/scan') {
      const sess0 = auth.requireSession(getToken(req));
      if (!sess0.ok) return send(res, 401, sess0);
      const b = await readBody(req);
      const rp = rulepacks.packForOwner(sess0.session.username);
      const items = (b.items && Array.isArray(b.items))
        ? b.items.map(f => rulepacks.scanFields(rp.pack, f))
        : [rulepacks.scanText(rp.pack, b.text || '')];
      const results = items.map((r, i) => ({
        index: i, block: r.block, hits: r.hits, wood: r.wood,
        suggestion: r.block ? rulepacks.suggestion(rp.pack, r.hits) : (r.wood ? '本条目含木制品，出口需具备 IPPC 熏蒸标识。' : '')
      }));
      const summary = { total: results.length, blocked: results.filter(x => x.block).length, wood: results.filter(x => x.wood).length };
      obs.counter('redline.scan'); obs.counter('redline.blocked.' + summary.blocked);
      obs.log('info', 'redline.scan', { actor: sess0.session.username, packId: rp.pack.id, total: summary.total, blocked: summary.blocked });
      hc.append('redline', 'scan', { actor: sess0.session.username, packId: rp.pack.id, total: summary.total, blocked: summary.blocked });
      return send(res, 200, {
        ok: true, packId: rp.pack.id, coverageVerified: rp.pack.coverage.verified,
        coverageNote: rp.pack.coverage.note,
        scannedAt: new Date().toISOString(), results, summary
      });
    }
    if (req.method === 'POST' && p === '/api/listing/build') {
      const sess0 = auth.requireSession(getToken(req));
      if (!sess0.ok) return send(res, 401, sess0);
      const b = await readBody(req);
      const items = Array.isArray(b.items) ? b.items : [];
      const rp = rulepacks.packForOwner(sess0.session.username);
      // 覆盖率硬门禁：任一输入命中规则包未覆盖的类目 → 整批拒绝、零写入。
      // 绝不「换个词库就假装已覆盖全品类」。
      const uncovered = [];
      items.forEach((f, i) => {
        const cv = rulepacks.checkCoverage(rp.pack, f);
        if (!cv.ok) uncovered.push(Object.assign({ index: i }, cv));
      });
      if (uncovered.length) {
        return send(res, 400, {
          ok: false, code: 'RULEPACK_NOT_COVERED', packId: rp.pack.id,
          msg: '当前规则包未覆盖该类目，已整批拒绝生成；未产生任何 Listing，系统不做无依据的合规判断',
          uncovered, coverageNote: rp.pack.coverage.note
        });
      }
      const listings = items.map((f, i) => {
        const chk = rulepacks.scanFields(rp.pack, f);
        if (chk.block) return { index: i, input: f, blocked: true, reason: rulepacks.suggestion(rp.pack, chk.hits) };
        const L = rulepacks.buildListing(rp.pack, f);
        const R = review.check(Object.assign({}, f, L), { redlineHits: chk.hits || [] });
        return { index: i, input: f, blocked: false, ...L, contentHash: review.contentHash(Object.assign({}, f, L)), review: R };
      });
      const reviewSummary = review.summarize(listings.filter(x => !x.blocked).map(x => x.review));
      obs.counter('listing.build');
      obs.log('info', 'listing.build', { actor: sess0.session.username, packId: rp.pack.id, count: listings.length });
      hc.append('listing', 'build', { actor: sess0.session.username, packId: rp.pack.id, count: listings.length });
      return send(res, 200, {
        ok: true, packId: rp.pack.id, coverageVerified: rp.pack.coverage.verified,
        listings, reviewSummary
      });
    }
    // 编辑后复检：只做检查、不写数据。改过的文案必须重新过红线与硬门禁。
    if (req.method === 'POST' && p === '/api/listing/review') {
      const sess0 = auth.requireSession(getToken(req));
      if (!sess0.ok) return send(res, 401, sess0);
      const b = await readBody(req);
      const input = b.listing && typeof b.listing === 'object' ? b.listing : {};
      const rp = rulepacks.packForOwner(sess0.session.username);
      const chk = rulepacks.scanText(rp.pack, [input.title, input.desc, (input.tags || []).join(' ')].join('\n'));
      if (chk.block) {
        return send(res, 200, {
          ok: true, blocked: true, redline: { block: true, hits: chk.hits || [] },
          msg: rulepacks.suggestion(rp.pack, chk.hits)
        });
      }
      const R = review.check(input, { redlineHits: chk.hits || [] });
      obs.counter('listing.review');
      return send(res, 200, {
        ok: true, blocked: false, review: R, contentHash: review.contentHash(input),
        redline: { block: false, hits: chk.hits || [] }
      });
    }
    // 规则包目录 / 当前账号偏好（读）：覆盖率声明随响应返回，不隐藏边界。
    if (req.method === 'GET' && p === '/api/system/rulepack') {
      const sess0 = auth.requireSession(getToken(req));
      if (!sess0.ok) return send(res, 401, sess0);
      const desc = rulepacks.describe(sess0.session.username);
      // 前端拿到规则包后会用它覆盖界面品牌，这里必须同样按域名给品牌，
      // 否则 ecom 先显示“出海帮”又被改回“外贸系统”。
      const hostBrand = brandForHost(req);
      desc.brand = hostBrand;
      if (desc.current) desc.current.brand = hostBrand;
      return send(res, 200, desc);
    }

    // ============================================================
    // 登录后业务区（需已登录且已授权会话）+ 多租户数据隔离
    // ============================================================
    const sess = auth.requireAnySession(getToken(req));
    if (!sess.ok) return send(res, 401, sess);
    const tier = sess.session.tier || 'paid';
    // 免费探索会话进业务区：只允许提交线索与改密码，其余一律 403。
    // 注意：这里用常量而不是内联字面量比较——路由覆盖测试会从源码抽取端点声明，
    // 内联的「方法 + 路径」判断会被误当成又声明了一条路由。
    const FREE_WRITE = { lead: '/api/explore/lead', password: '/api/auth/password' };
    if (tier === 'free') {
      const freeOk = (req.method === 'POST' && p === FREE_WRITE.lead) ||
        (req.method === 'POST' && p === FREE_WRITE.password);
      if (!freeOk) {
        return send(res, 403, {
          ok: false, code: 'NOT_AUTHORIZED', tier: 'free',
          msg: '免费探索会话不能使用该业务功能；需要激活后再用'
        });
      }
    }
    const scope = resolveScope(sess, url);
    const me = sess.session.username;
    const ctxBase = {
      actor: me, owner: sess.session.dataOwner || me, scope, role: sess.session.role, dataRole: sess.session.dataRole || 'owner',
      authorized: tier === 'paid', tier,
      freeWriteTarget: tier === 'free' ? 'explore_leads' : null
    };

    if (sess.session.authProvider === 'shopify') {
      const shopForBilling = String(sess.session.shopifyShop || '');
      if (req.method === 'GET' && p === '/api/shopify/app/billing/status') {
        let out;
        try { out = await shopifyBilling.verifyActiveSubscription(ctxBase.owner, shopForBilling, {}); }
        catch (e) { out = { ok: false, code: 'BILLING_VERIFY_FAILED', msg: '无法读取 Shopify 订阅状态' }; }
        return send(res, out.ok ? 200 : 502, Object.assign({}, shopifyBilling.statusView(ctxBase.owner, shopForBilling), { ok: out.ok === true, verified: out.ok === true, error: out.ok ? null : out.msg, code: out.code }));
      }
      if (req.method === 'POST' && p === '/api/shopify/app/billing/subscribe') {
        if (!/^[a-z0-9][a-z0-9-]*\.myshopify\.com$/.test(shopForBilling)) return send(res, 400, { ok: false, code: 'SHOPIFY_APP_SESSION_REQUIRED', msg: '缺少 Shopify 店铺会话' });
        if (!shopifyBilling.statusView(ctxBase.owner, shopForBilling).verified) {
          const check = await shopifyBilling.verifyActiveSubscription(ctxBase.owner, shopForBilling);
          if (!check.ok) return send(res, 503, check);
        }
        let out;
        try { out = shopifyBilling.createSubscription(ctxBase.owner, shopForBilling, {}); }
        catch (e) { out = { ok: false, code: 'BILLING_GRAPHQL_FAILED', msg: '无法生成 Shopify 套餐选择链接' }; }
        if (out.ok) obs.log('info', 'shopify.billing.plan_select', { shop: shopForBilling, source: 'shopify-app-pricing' });
        return send(res, out.ok ? 200 : statusFor(out), out);
      }
      if (req.method === 'GET' && p === '/api/shopify/app/likes') {
        return send(res, 200, { ok: true, ids: shopifyAppLikes.list(ctxBase.owner, shopForBilling) });
      }
      if (req.method === 'POST' && p === '/api/shopify/app/likes') {
        if (!/^[a-z0-9][a-z0-9-]*\.myshopify\.com$/.test(shopForBilling)) return send(res, 400, { ok: false, code: 'SHOPIFY_APP_SESSION_REQUIRED', msg: '缺少 Shopify 店铺会话' });
        const b = await readBody(req);
        const out = shopifyAppLikes.set(ctxBase.owner, shopForBilling, b && b.productId, !(b && b.liked === false));
        return send(res, out.ok ? 200 : statusFor(out), out);
      }
    }

    if (req.method === 'GET' && p === '/api/theme-packages') {
      return send(res, 200, { ok: true, packages: themePackages.list(), defaultId: themePackages.defaultId() });
    }
    if (req.method === 'GET' && p === '/api/plans') {
      const planOwner = ctxBase.role === 'superadmin' ? me : ctxBase.owner;
      const planId = planLimits.planOf(planOwner);
      const plan = planLimits.getPlan(planId);
      const localUser = auth.loadUsers().find(u => String(u.username || '').toLowerCase() === String(planOwner || '').toLowerCase() || String(u.email || '').toLowerCase() === String(planOwner || '').toLowerCase());
      const planUser = localUser ? auth.publicUser(localUser) : null;
      const quotaUsage = quotaCore.summary(planOwner);
      const usage = {
        stores: storeCore.list(planOwner).length,
        landingPages: merchantLanding.list(planOwner).length,
        distributionItems: contentDistribution.list(planOwner).length,
        textTokens: quotaUsage.textTokens,
        imageGenerations: quotaUsage.imageGenerations
      };
      return send(res, 200, {
        ok: true, plans: planLimits.listPublic(),
        current: {
          id: plan.id, label: plan.label, tagline: plan.tagline, price: plan.price,
          limits: Object.assign({}, plan.limits, planLimits.limitsFor(planOwner)),
          services: plan.services, notes: plan.notes,
          authorized: planUser ? planUser.authorized : false,
          activatedAt: planUser ? planUser.activatedAt : null,
          authorizedAt: planUser ? planUser.authorizedAt : null,
          expiresAt: planUser ? planUser.expiresAt : null,
          expired: planUser ? planUser.expired : false,
          daysLeft: planUser ? planUser.daysLeft : null
        },
        usage, quota: quotaUsage, service: planService.read(ctxBase)
      });
    }
    if (req.method === 'POST' && p === '/api/plans/service') {
      return doWrite(req, res, url, {
        contractId: 'auth.service', chainType: 'business',
        handler: b => planService.write(ctxBase, b),
        refOf: r => r.ticket?.id || null,
        eventPayload: r => ({ id: r.ticket?.id, status: r.ticket?.status })
      });
    }
    if (req.method === 'GET' && p === '/api/onboarding/progress') {
      const out = onboardingProgress.get(ctxBase.owner);
      return send(res, out.ok ? 200 : 400, out);
    }
    if (req.method === 'GET' && p === '/api/retrospective') {
      const focus = retrospective.getFocus(ctxBase.owner, Object.fromEntries(url.searchParams));
      if (!focus.ok) return send(res, 400, focus);
      return send(res, 200, Object.assign({}, focus, { history: retrospective.list(ctxBase.owner) }));
    }
    if (req.method === 'POST' && p === '/api/retrospective/finish') {
      return doWrite(req, res, url, {
        contractId: 'growth.retrospective.finish', chainType: 'business',
        handler: b => retrospective.finish(ctxBase.owner, b),
        refOf: r => r.review?.id || null
      });
    }
    if (req.method === 'POST' && p === '/api/retrospective') {
      return doWrite(req, res, url, {
        contractId: 'growth.retrospective.save', chainType: 'business',
        handler: (b) => retrospective.save(ctxBase.owner, b),
        refOf: (r) => (r && r.review ? r.review.id : null)
      });
    }
    if (req.method === 'GET' && p === '/api/shopify/delivery') {
      const includeIntake = ctxBase.role === 'superadmin';
      return send(res, 200, { ok: true, list: shopifyDelivery.listFor(ctxBase.owner, includeIntake), checklist: shopifyDelivery.CHECKLIST, intakeOwner: includeIntake ? shopifyDelivery.INTAKE_OWNER : null, role: ctxBase.role });
    }
    if (req.method === 'POST' && p === '/api/shopify/delivery') {
      if (ctxBase.dataRole === 'viewer') return send(res, 403, { ok: false, code: 'FORBIDDEN' });
      const b = await readBody(req);
      const out = shopifyDelivery.create(ctxBase.owner, b);
      return send(res, out.ok ? 201 : 400, out);
    }
    if (p.indexOf('/api/shopify/delivery/') === 0) {
      const rest = p.slice('/api/shopify/delivery/'.length).split('/');
      const id = decodeURIComponent(rest[0] || '');
      const action = rest[1] || '';
      if (!id) return send(res, 400, { ok: false, code: 'ID_REQUIRED', msg: '缺少交付项目 ID' });
      if (req.method === 'GET' && !action) {
        const rec = shopifyDelivery.get(id, ctxBase.owner);
        if (!rec) return send(res, 404, { ok: false, code: 'NOT_FOUND', msg: '交付项目不存在，或不属于当前账号' });
        return send(res, 200, { ok: true, project: shopifyDelivery.publicRec(rec) });
      }
      if (req.method === 'POST' && (action === 'authorize-real-store' || action === 'revoke-real-store')) {
        if (ctxBase.dataRole === 'viewer') return send(res, 403, { ok: false, code: 'FORBIDDEN' });
        const b = await readBody(req);
        const out = action === 'authorize-real-store'
          ? shopifyDelivery.authorizeRealStore(id, b && b.owner || ctxBase.owner, ctxBase.role, b, ctxBase.owner)
          : shopifyDelivery.revokeRealStore(id, ctxBase.owner, ctxBase.dataRole === 'owner' ? 'owner' : ctxBase.role, b && b.reason, ctxBase.owner);
        return send(res, out.ok ? 200 : (out.code === 'NOT_FOUND' ? 404 : 403), out);
      }
      if (req.method === 'POST' && action === 'check') {
        if (ctxBase.dataRole === 'viewer') return send(res, 403, { ok: false, code: 'FORBIDDEN' });
        const out = await shopifyDelivery.check(id, ctxBase.owner);
        return send(res, out.ok ? 200 : (out.code === 'NOT_FOUND' ? 404 : (out.code === 'PREPAYMENT_STAGE_BLOCKED' ? 403 : 409)), out);
      }
      if (req.method === 'POST' && action === 'pages') {
        if (ctxBase.dataRole === 'viewer') return send(res, 403, { ok: false, code: 'FORBIDDEN' });
        const b = await readBody(req);
        const out = await shopifyDelivery.applyPages(id, ctxBase.owner, { publish: b && b.publish === true });
        return send(res, out.ok ? 200 : (out.code === 'NOT_FOUND' ? 404 : (out.code === 'PREPAYMENT_STAGE_BLOCKED' ? 403 : 409)), out);
      }
      if (req.method === 'POST' && action === 'navigation') {
        if (ctxBase.dataRole === 'viewer') return send(res, 403, { ok: false, code: 'FORBIDDEN' });
        const b = await readBody(req);
        const out = await shopifyDelivery.applyNavigation(id, ctxBase.owner, { replace: b && b.replace === true });
        return send(res, out.ok ? 200 : (out.code === 'NOT_FOUND' ? 404 : (out.code === 'PREPAYMENT_STAGE_BLOCKED' ? 403 : 409)), out);
      }
      if (req.method === 'POST' && action === 'claim') {
        if (ctxBase.role !== 'superadmin') return send(res, 403, { ok: false, code: 'FORBIDDEN', msg: '只有平台负责人能从公开需求池认领项目' });
        const out = shopifyDelivery.claim(id, ctxBase.owner);
        return send(res, out.ok ? 200 : 400, out);
      }
      if (req.method === 'POST' && action === 'theme') {
        if (ctxBase.dataRole === 'viewer') return send(res, 403, { ok: false, code: 'FORBIDDEN' });
        const out = await shopifyDelivery.installThemeSection(id, ctxBase.owner, {});
        return send(res, out.ok ? 200 : (out.code === 'NOT_FOUND' ? 404 : (out.code === 'PREPAYMENT_STAGE_BLOCKED' ? 403 : 409)), out);
      }
      if (req.method === 'POST' && action === 'theme-package') {
        if (ctxBase.dataRole === 'viewer') return send(res, 403, { ok: false, code: 'FORBIDDEN' });
        const out = await shopifyDelivery.installThemePackage(id, ctxBase.owner, {});
        return send(res, out.ok ? 200 : (out.code === 'NOT_FOUND' ? 404 : (out.code === 'PREPAYMENT_STAGE_BLOCKED' ? 403 : 409)), out);
      }
      if (req.method === 'POST' && action === 'seo-pack') {
        if (ctxBase.dataRole === 'viewer') return send(res, 403, { ok: false, code: 'FORBIDDEN' });
        const out = shopifyDelivery.buildSeoPack(id, ctxBase.owner);
        return send(res, out.ok ? 200 : (out.code === 'NOT_FOUND' ? 404 : 400), out);
      }
      if (req.method === 'POST' && action === 'seo-audit') {
        if (ctxBase.dataRole === 'viewer') return send(res, 403, { ok: false, code: 'FORBIDDEN' });
        const out = await shopifyDelivery.auditStoreSeo(id, ctxBase.owner, {});
        return send(res, out.ok ? 200 : (out.code === 'NOT_FOUND' ? 404 : (out.code === 'PREPAYMENT_STAGE_BLOCKED' ? 403 : 409)), out);
      }
      if (req.method === 'POST' && action === 'structured-data') {
        if (ctxBase.dataRole === 'viewer') return send(res, 403, { ok: false, code: 'FORBIDDEN' });
        const out = await shopifyDelivery.installStructuredData(id, ctxBase.owner, {});
        return send(res, out.ok ? 200 : (out.code === 'NOT_FOUND' ? 404 : (out.code === 'PREPAYMENT_STAGE_BLOCKED' ? 403 : 409)), out);
      }
      if (req.method === 'POST' && action === 'manual') {
        if (ctxBase.dataRole === 'viewer') return send(res, 403, { ok: false, code: 'FORBIDDEN' });
        const b = await readBody(req);
        const out = shopifyDelivery.markManual(id, ctxBase.owner, b.key, b.done === true, b.note);
        return send(res, out.ok ? 200 : 400, out);
      }
      if (req.method === 'POST' && action === 'update') {
        if (ctxBase.dataRole === 'viewer') return send(res, 403, { ok: false, code: 'FORBIDDEN' });
        const b = await readBody(req);
        const out = shopifyDelivery.update(id, ctxBase.owner, b);
        return send(res, out.ok ? 200 : 400, out);
      }
    }

    if (req.method === 'GET' && p === '/api/shopify/jobs') {
      return send(res, 200, { ok: true, jobs: shopifyJobs.list(ctxBase.owner) });
    }
    if (req.method === 'GET' && p === '/api/shopify/jobs/alerts') {
      return send(res, 200, shopifyJobs.alerts(ctxBase.owner));
    }
    if (req.method === 'POST' && p === '/api/shopify/jobs/pause') {
      if (ctxBase.dataRole === 'viewer') return send(res, 403, { ok: false, code: 'FORBIDDEN' });
      const b = await readBody(req);
      const out = shopifyJobs.pause(ctxBase.owner, b.id);
      if (out.ok) obs.counter('shopify.job.pause');
      return send(res, out.ok ? 200 : 409, out);
    }
    if (req.method === 'POST' && p === '/api/shopify/jobs/resume') {
      if (ctxBase.dataRole === 'viewer') return send(res, 403, { ok: false, code: 'FORBIDDEN' });
      const b = await readBody(req);
      const out = shopifyJobs.resume(ctxBase.owner, b.id);
      if (out.ok) obs.counter('shopify.job.resume');
      return send(res, out.ok ? 200 : 409, out);
    }
    if (req.method === 'POST' && p === '/api/shopify/jobs/retry') {
      if (ctxBase.dataRole === 'viewer') return send(res, 403, { ok: false, code: 'FORBIDDEN' });
      const b = await readBody(req);
      const out = shopifyJobs.retry(ctxBase.owner, b.id);
      if (out.ok) {
        obs.counter('shopify.job.retry');
        shopifyJobs.tick({ owner: ctxBase.owner }).catch(e => obs.log('error', 'shopify.jobs', { message: String(e.message || e) }));
      }
      return send(res, out.ok ? 200 : 409, out);
    }
    if (req.method === 'POST' && p === '/api/shopify/jobs/check-drift') {
      if (ctxBase.dataRole === 'viewer') return send(res, 403, { ok: false, code: 'FORBIDDEN' });
      const out = await shopifyJobs.checkDrift(ctxBase.owner);
      return send(res, out.ok ? 200 : 502, out);
    }
    if (req.method === 'POST' && p === '/api/shopify/jobs/replay') {
      if (ctxBase.dataRole === 'viewer') return send(res, 403, { ok: false, code: 'FORBIDDEN' });
      const b = await readBody(req);
      const out = shopifyReconcile.replayFailed({ owners: [ctxBase.owner], limit: b.limit, dryRun: !!b.dryRun });
      return send(res, out.failed ? 409 : 200, out.failed ? { ...out, ok: false, msg: '部分事件重放失败，请查看失败记录' } : out);
    }
    if (req.method === 'POST' && p === '/api/shopify/reconcile') {
      if (ctxBase.dataRole === 'viewer') return send(res, 403, { ok: false, code: 'FORBIDDEN' });
      const b = await readBody(req);
      const out = await shopifyReconcile.reconcileAll({ owners: [ctxBase.owner], dryRun: !!b.dryRun });
      return send(res, out.failed || out.skipped ? 409 : 200, out.failed || out.skipped ? { ...out, ok: false, msg: out.skipped ? '已有对账任务正在进行' : '部分店铺对账失败，请查看失败记录' } : out);
    }
    if (req.method === 'GET' && p === '/api/shopify/compliance/requests') {
      if (!['owner', 'admin'].includes(ctxBase.dataRole)) return send(res, 403, { ok: false, code: 'FORBIDDEN' });
      return send(res, 200, { ok: true, requests: shopifyCompliance.listRequests(ctxBase.owner) });
    }
    const compExportMatch = p.match(/^\/api\/shopify\/compliance\/requests\/([^/]+)\/export$/);
    if (req.method === 'GET' && compExportMatch) {
      if (!['owner', 'admin'].includes(ctxBase.dataRole)) return send(res, 403, { ok: false, code: 'FORBIDDEN' });
      let id = '';
      try { id = decodeURIComponent(compExportMatch[1]); } catch (e) { id = ''; }
      const out = shopifyCompliance.exportRequest(ctxBase.owner, id);
      return send(res, out.ok ? 200 : (out.status || 404), out);
    }
    if (req.method === 'GET' && p === '/api/shopify/oauth/status') {
      return send(res, 200, Object.assign({ ok: true }, shopifyOAuth.installTarget()));
    }
    if (req.method === 'POST' && p === '/api/shopify/oauth/start') {
      if (ctxBase.dataRole === 'viewer') return send(res, 403, { ok: false, code: 'FORBIDDEN', msg: '只读成员不能发起 Shopify 连接' });
      await readBody(req);
      const target = shopifyOAuth.installTarget();
      return send(res, 200, { ok: true, ...target, authorizeUrl: target.installUrl });
    }
    if (req.method === 'POST' && p === '/api/shopify/oauth/complete') {
      if (ctxBase.dataRole === 'viewer') return send(res, 403, { ok: false, code: 'FORBIDDEN', msg: '只读成员不能完成 Shopify 连接' });
      const b = await readBody(req);
      const out = await shopifyConnect.completePendingInstall({
        owner: ctxBase.owner, installId: String(b.installId || ''), cfg: shopifyOAuth.config()
      });
      if (!out.ok) return send(res, out.status || (out.code === 'INSTALL_EXPIRED' ? 404 : 409), out);
      shopifyService.ensureShop(ctxBase.owner, out.shop);
      return send(res, 200, out);
    }
    if (req.method === 'GET' && p === '/api/shopify/publications') {
      try {
        const shopDomain = shopifyCore.normalizeShopDomain(url.searchParams.get('shop') || '');
        const credential = await shopifyVault.resolve(ctxBase.owner, shopDomain);
        const client = shopifyClient.createClient(Object.assign({}, credential, { onRefresh: credential.onRefresh }));
        const out = await client.request('/graphql.json', { method: 'POST', body: JSON.stringify({ query: 'query { publications(first: 50) { nodes { id catalog { title } } } }' }) });
        if (out.json.errors) return send(res, 502, { ok: false, code: 'SHOPIFY_PUBLICATIONS_FAILED' });
        const nodes = out.json.data && out.json.data.publications && out.json.data.publications.nodes || [];
        return send(res, 200, { ok: true, publications: nodes.map(x => ({ id: x.id, title: x.catalog && x.catalog.title || x.id })) });
      } catch (e) { return send(res, e.code === 'INVALID_SHOP_DOMAIN' ? 400 : 409, { ok: false, code: 'SHOPIFY_NOT_READY', msg: '无法读取 Shopify 渠道；请检查门户凭证、权限和店铺域名' }); }
    }
    if (req.method === 'GET' && p === '/api/shopify/blog/articles') {
      let shopDomain;
      try { shopDomain = shopifyCore.normalizeShopDomain(url.searchParams.get('shop') || ''); }
      catch (e) { return send(res, 400, { ok: false, code: e.code || 'INVALID_SHOP_DOMAIN', msg: '请先填写店铺域名，例如 xxx.myshopify.com。' }); }
      try {
        const out = await shopifyBlog.listArticles({ owner: ctxBase.owner, shopDomain, after: url.searchParams.get('after'), noCache: url.searchParams.get('fresh') === '1' });
        return send(res, 200, out);
      } catch (e) {
        const m = String(e && e.message || '');
        let msg = '读取博客失败：平台这边暂时连不上店铺，请稍后重试。';
        if (/门户/.test(m)) msg = '这个账号在门户里还没有这家店的 Shopify 凭证，或凭证还没通过验证。请用录入凭证的那个门户账号登录，或到门户「收款与店铺凭证」里补充后再试。';
        else if (e && e.code === 'SHOPIFY_BLOG_QUERY_FAILED') msg = '店铺凭证读不到博客数据，可能缺少内容权限。请到门户检查凭证权限后重试。';
        return send(res, 409, { ok: false, code: 'SHOPIFY_NOT_READY', msg });
      }
    }
    if (req.method === 'POST' && p === '/api/shopify/webhook/register') {
      if (ctxBase.dataRole === 'viewer') return send(res, 403, { ok: false, code: 'FORBIDDEN' });
      const b = await readBody(req);
      let shopDomain;
      try { shopDomain = shopifyCore.normalizeShopDomain(b.shopDomain); }
      catch (e) { return send(res, 400, { ok: false, code: e.code, msg: e.message }); }
      const callbackUrl = String(process.env.SHOPIFY_WEBHOOK_URL || 'https://global.guixinkeji.cn/api/shopify/webhook').trim();
      if (b.callbackUrl != null && b.callbackUrl !== callbackUrl) {
        return send(res, 400, { ok: false, code: 'SHOPIFY_WEBHOOK_URL_INVALID', msg: '仅允许使用平台配置的店铺事件接收地址' });
      }
      let credential;
      try { credential = await shopifyVault.resolve(ctxBase.owner, shopDomain); }
      catch (e) { return send(res, 409, { ok: false, code: 'SHOPIFY_NOT_READY', msg: '门户 Shopify 凭证未通过验证，不能注册 Webhook' }); }
      const client = shopifyClient.createClient(Object.assign({}, credential, { onRefresh: credential.onRefresh }));
      const out = await shopifyWebhook.registerWebhooks({ client, callbackUrl, topics: b.topics });
      if (out.ok) shopifyService.ensureShop(ctxBase.owner, shopDomain);
      return send(res, out.ok ? 200 : 502, out);
    }
    if (req.method === 'POST' && p === '/api/shopify/auto-queue') {
      if (ctxBase.dataRole === 'viewer') return send(res, 403, { ok: false, code: 'FORBIDDEN' });
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(ctxBase.owner)) return send(res, 409, { ok: false, code: 'PORTAL_ACCOUNT_REQUIRED', msg: '请从规芯门户使用邮箱账号进入' });
      const b = await readBody(req);
      const out = await shopifyAuto.autoEnqueue(ctxBase.owner, b.listingId);
      return send(res, out.ok ? 202 : (out.code === 'NOT_SHOPIFY' ? 400 : 409), out);
    }
    if (req.method === 'POST' && p === '/api/shopify/queue') {
      if (ctxBase.dataRole === 'viewer') return send(res, 403, { ok: false, code: 'FORBIDDEN' });
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(ctxBase.owner)) return send(res, 409, { ok: false, code: 'PORTAL_ACCOUNT_REQUIRED', msg: '请从规芯门户使用邮箱账号进入，再提交 Shopify 刊登任务' });
      const b = await readBody(req);
      const preSource = listing.get(String(b.listingId || ''), ctxBase.owner);
      if (!preSource) return send(res, 404, { ok: false, code: 'NOT_FOUND' });
      if (preSource.source === photoWorkflow.sourceName) return send(res, 409, { ok: false, code: 'USE_SHOPIFY_QUEUE', msg: '原图商品只能按签收时核对的店铺和图片自动提交' });
      if (preSource.platform !== 'Shopify') return send(res, 400, { ok: false, code: 'NOT_SHOPIFY' });
      let shopDomain;
      try { shopDomain = shopifyCore.normalizeShopDomain(b.shopDomain); }
      catch (e) { return send(res, 400, { ok: false, code: e.code, msg: e.message }); }
      const ownedStore = preSource.storeId && storeCore.get(preSource.storeId, ctxBase.owner);
      if (!ownedStore || ownedStore.status !== 'active' || ownedStore.platform !== 'Shopify') return send(res, 409, { ok: false, code: 'SHOPIFY_STORE_REQUIRED', msg: '请先把商品归到本人启用中的 Shopify 店铺' });
      let storedDomain = '';
      try { storedDomain = shopifyCore.normalizeShopDomain(ownedStore.shopifyDomain || ownedStore.shopUrl); } catch {}
      if (!storedDomain || storedDomain !== shopDomain) return send(res, 409, { ok: false, code: 'SHOPIFY_STORE_MISMATCH', msg: '请核对商品所属店铺和目标域名' });
      const locked = ['handle', 'sku', 'publicationId', 'variants', 'attributes', 'metafields', 'images', 'seo', 'metaTitle', 'metaDescription', 'autoPublish'];
      if (locked.some(k => Object.hasOwn(b, k))) return send(res, 409, { ok: false, code: 'APPROVAL_REQUIRED', msg: '不能在提交时替换签收资料。请先保存商品或店铺设置，再核对并签收。' });
      const prepared = await shopifyOptimize.prepareQueue({
        owner: ctxBase.owner,
        listingId: b.listingId,
        optimize: b.optimize === true,
        locale: b.locale,
        tone: b.tone,
        seoThreshold: b.seoThreshold,
        actor: ctxBase.actor
      });
      if (prepared.ai && prepared.ai.aiVerified && !prepared.reused) {
        usageClient.reportUsage({
          owner: ctxBase.owner, system: ssoAppKeyOf(req), kind: 'llm',
          provider: prepared.ai.provider, model: prepared.ai.model,
          units: { tokensIn: (prepared.ai.usage || {}).promptTokens, tokensOut: (prepared.ai.usage || {}).completionTokens },
          costCny: prepared.ai.costCny, ref: prepared.runId || null
        });
      }
      if (!prepared.ok) {
        const status = prepared.code === 'NOT_FOUND' ? 404
          : (prepared.code === 'NOT_SHOPIFY' || prepared.code === 'INVALID' ? 400 : 409);
        return send(res, status, prepared);
      }
      const source = prepared.listing;
      const approval = prepared.approval;
      const config = shopifyAuto.resolveConfig(source, storeCore.get(source.storeId, ctxBase.owner));
      if (!config.ok) return send(res, 409, config);
      if (config.shopDomain !== shopDomain) return send(res, 409, { ok: false, code: 'SHOPIFY_STORE_MISMATCH' });
      const { product, handle } = config;
      const { title: metaTitle, description: metaDesc } = product.seo || {};
      const result = shopifyJobs.enqueue(ctxBase.owner, source.id, shopDomain, product, approval.contentHash);
      if (result.ok) {
        obs.counter('shopify.queue');
        if (prepared.optimized) obs.counter('shopify.optimized_queue');
        shopifyJobs.tick({ owner: ctxBase.owner }).catch(e => obs.log('error', 'shopify.jobs', { message: String(e.message || e) }));
      }
      const schemaInfo = productSchema.buildProductSchema(source, { url: 'https://' + shopDomain + '/products/' + handle });
      return send(res, result.ok ? 202 : 400, Object.assign({}, result, {
        optimized: prepared.optimized,
        reused: prepared.reused,
        seo: prepared.seo,
        meta: { title: metaTitle, description: metaDesc },
        schema: schemaInfo.ok ? schemaInfo.schema : null,
        schemaWarnings: schemaInfo.warnings || [],
        handle,
        ai: prepared.ai || null
      }));
    }

    // ---- 增长工作台：需求信号 → 内容配方 → 发布 → 效果 → 咨询 ----
    if (req.method === 'GET' && p === '/api/growth/today') return send(res, 200, growth.today(ctxBase.owner));
    if (req.method === 'GET' && p === '/api/growth/signals') return send(res, 200, { ok: true, signals: growth.listSignals(ctxBase.owner) });
    if (req.method === 'GET' && p === '/api/growth/recipes') return send(res, 200, { ok: true, recipes: growth.listRecipes(ctxBase.owner) });
    if (req.method === 'GET' && p === '/api/growth/publishes') return send(res, 200, { ok: true, publishes: growth.listPublishes(ctxBase.owner) });
    if (req.method === 'GET' && p === '/api/growth/events') return send(res, 200, { ok: true, events: growth.listEvents(ctxBase.owner) });
    if (req.method === 'GET' && p === '/api/growth/funnel') return send(res, 200, growth.funnel(ctxBase.owner, url.searchParams.get('productId') || ''));
    if (req.method === 'GET' && p === '/api/growth/inquiries') return send(res, 200, { ok: true, inquiries: growth.listInquiries(ctxBase.owner) });
    if (req.method === 'GET' && p === '/api/growth/experiments') return send(res, 200, { ok: true, experiments: growth.listExperiments(ctxBase.owner) });
    if (req.method === 'GET' && p === '/api/growth/experiments/summary') return send(res, 200, growth.experimentSummary(ctxBase.owner, url.searchParams.get('id') || ''));
    if (req.method === 'GET' && p === '/api/growth/followups') return send(res, 200, { ok: true, followups: growth.listFollowups(ctxBase.owner) });
    if (req.method === 'GET' && p === '/api/growth/economics') return send(res, 200, { ok: true, economics: growth.listEconomics(ctxBase.owner) });
    if (req.method === 'GET' && p === '/api/growth/batches') return send(res, 200, { ok: true, batches: growth.listBatches(ctxBase.owner) });
    if (req.method === 'GET' && p === '/api/growth/mission') return send(res, 200, growth.getMission(ctxBase.owner));

    // ---- 经营流程：商品事实 → 询价 → 报价 → 变更 → 确认 → 订单 ----
    if (req.method === 'GET' && p === '/api/flow/products') {
      return send(res, 200, { ok: true, products: flow.listProducts(ctxBase.owner) });
    }
    const flowProductGet = p.match(/^\/api\/flow\/products\/([^/]+)$/);
    if (req.method === 'GET' && flowProductGet) {
      const one = flow.getProduct(ctxBase.owner, decodeURIComponent(flowProductGet[1]));
      return one ? send(res, 200, { ok: true, product: one }) : send(res, 404, { ok: false, code: 'NOT_FOUND' });
    }
    if (req.method === 'GET' && p === '/api/flow/inquiries') {
      return send(res, 200, { ok: true, inquiries: flow.listInquiries(ctxBase.owner) });
    }
    if (req.method === 'GET' && p === '/api/flow/quotes') {
      return send(res, 200, { ok: true, quotes: flow.listQuotes(ctxBase.owner) });
    }
    if (req.method === 'GET' && p === '/api/flow/acceptances') {
      return send(res, 200, { ok: true, acceptances: flow.listAcceptances(ctxBase.owner) });
    }
    if (req.method === 'GET' && p === '/api/flow/orders') {
      return send(res, 200, { ok: true, orders: flow.listOrders(ctxBase.owner) });
    }
    if (req.method === 'GET' && p === '/api/flow/refs') {
      return send(res, 200, { ok: true, refs: flow.listRefs(ctxBase.owner) });
    }
    if (req.method === 'POST' && p === '/api/flow/impact') {
      const b = await readBody(req);
      return send(res, 200, flow.changeImpact(ctxBase.owner, b));
    }

    // 修改本人登录密码（含超级管理员）：必须走统一写执行器，不绕过契约/边界/治理/哈希链。
    // 请求体里的口令由 exec.digest 脱敏后才进审计链。
    if (req.method === 'POST' && p === '/api/auth/password') {
      if (authProviderFor(req) === 'supabase') {
        return doWrite(req, res, url, {
          contractId: 'auth.password', chainType: 'auth',
          handler: async (b) => {
            const sess = auth.requireAnySession(getToken(req));
            if (!sess.ok) return sess;
            const u = auth.loadUsers().find(x => x.username === sess.session.username);
            if (!u || !u.email) return { ok: false, code: 'NO_SESSION', msg: '账号缺少邮箱，请先联系平台负责人补齐' };
            if (!b || !b.oldPassword || !b.newPassword) return { ok: false, code: 'INVALID', msg: '当前密码与新密码必填' };
            if (String(b.newPassword).length < 6 || String(b.newPassword).length > 200) return { ok: false, code: 'WEAK_PASSWORD', msg: '新密码需 6–200 位' };
            if (b.oldPassword === b.newPassword) return { ok: false, code: 'SAME_PASSWORD', msg: '新密码不能与当前密码相同' };
            const check = await supabaseAuth.loginWithPassword({ email: u.email, password: b.oldPassword });
            if (!check.ok) return { ok: false, code: check.code === 'AUTH' ? 'BAD_OLD_PASSWORD' : check.code, msg: check.code === 'AUTH' ? '当前密码不正确' : check.msg };
            const up = await supabaseAuth.updatePassword(check.accessToken, b.newPassword);
            if (!up.ok) return { ok: false, code: up.code || 'AUTH_SERVICE_ERROR', msg: up.msg || '修改密码失败，请稍后重试' };
            const revoked = auth.revokeOtherSessions(u.username, getToken(req));
            return { ok: true, username: u.username, pwdChangedAt: new Date().toISOString(), revokedSessions: revoked };
          },
          refOf: (r) => (r && r.username ? r.username : null)
        });
      }
      return doWrite(req, res, url, {
        contractId: 'auth.password', chainType: 'auth',
        handler: (b) => auth.changePassword(getToken(req), b),
        refOf: (r) => (r && r.username ? r.username : null)
      });
    }

    // 切换规则包：按当前登录账号（ctxBase.owner）存偏好，绝不从请求体取 owner，
    // 避免 A 租户改到 B 租户的规则。所有写仍走统一执行器。
    if (req.method === 'POST' && p === '/api/system/rulepack/select') {
      return doWrite(req, res, url, {
        contractId: 'system.rulepack.select', chainType: 'redline',
        handler: (b) => rulepacks.setPreference(ctxBase.owner, b.packId),
        refOf: (r) => (r && r.packId ? r.packId : null)
      });
    }

    // ---- 增长工作台写端点 ----
    if (req.method === 'POST' && p === '/api/growth/signals/analyze') {
      return doWrite(req, res, url, { contractId: 'growth.signals.analyze', chainType: 'business', handler: (b) => growth.analyze(ctxBase.owner, b), refOf: () => null });
    }
    if (req.method === 'POST' && p === '/api/growth/recipes') {
      return doWrite(req, res, url, { contractId: 'growth.recipe.create', chainType: 'business', handler: (b) => growth.createRecipe(ctxBase.owner, b), refOf: (r) => (r && r.recipe ? r.recipe.id : null) });
    }
    if (req.method === 'POST' && p === '/api/growth/publish') {
      return doWrite(req, res, url, { contractId: 'growth.publish', chainType: 'business', handler: (b) => growth.publish(ctxBase.owner, b), refOf: (r) => (r && r.task ? r.task.id : null) });
    }
    if (req.method === 'POST' && p === '/api/growth/events') {
      return doWrite(req, res, url, { contractId: 'growth.event', chainType: 'business', handler: (b) => growth.addEvent(ctxBase.owner, b), refOf: (r) => (r && r.event ? r.event.id : null) });
    }
    if (req.method === 'POST' && p === '/api/growth/inquiries') {
      return doWrite(req, res, url, { contractId: 'growth.inquiry.create', chainType: 'business', handler: (b) => growth.addInquiry(ctxBase.owner, b), refOf: (r) => (r && r.inquiry ? r.inquiry.id : null) });
    }
    if (req.method === 'POST' && p === '/api/growth/experiments') {
      return doWrite(req, res, url, { contractId: 'growth.experiment.create', chainType: 'business', handler: (b) => growth.createExperiment(ctxBase.owner, b), refOf: (r) => (r && r.experiment ? r.experiment.id : null) });
    }
    if (req.method === 'POST' && p === '/api/growth/followups') {
      return doWrite(req, res, url, { contractId: 'growth.followup.create', chainType: 'business', handler: (b) => growth.createFollowup(ctxBase.owner, b), refOf: (r) => (r && r.followup ? r.followup.id : null) });
    }
    if (req.method === 'POST' && p === '/api/growth/followups/update') {
      return doWrite(req, res, url, { contractId: 'growth.followup.update', chainType: 'business', handler: (b) => growth.updateFollowup(ctxBase.owner, b.id, b), refOf: () => null });
    }
    if (req.method === 'POST' && p === '/api/growth/economics') {
      return doWrite(req, res, url, { contractId: 'growth.economics.add', chainType: 'business', handler: (b) => growth.addEconomics(ctxBase.owner, b), refOf: (r) => (r && r.economics ? r.economics.id : null) });
    }
    if (req.method === 'POST' && p === '/api/growth/batches') {
      return doWrite(req, res, url, { contractId: 'growth.batch.create', chainType: 'business', handler: (b) => growth.createBatch(ctxBase.owner, b), refOf: (r) => (r && r.batch ? r.batch.id : null) });
    }
    if (req.method === 'POST' && p === '/api/growth/batches/accept') {
      return doWrite(req, res, url, { contractId: 'growth.batch.accept', chainType: 'business', handler: (b) => growth.acceptBatchTask(ctxBase.owner, b.batchId, b.taskId, b.accepted), refOf: () => null });
    }
    if (req.method === 'POST' && p === '/api/growth/inquiries/update') {
      return doWrite(req, res, url, { contractId: 'growth.inquiry.update', chainType: 'business', handler: (b) => growth.updateInquiry(ctxBase.owner, b.id, b), refOf: () => null });
    }
    if (req.method === 'POST' && p === '/api/growth/mission/plan') {
      return doWrite(req, res, url, { contractId: 'growth.mission.plan', chainType: 'business', handler: (b) => growth.saveMissionPlan(ctxBase.owner, b, { actor: ctxBase.actor, role: ctxBase.dataRole || 'owner' }), refOf: (r) => (r && r.plan ? r.plan.id : null) });
    }
    if (req.method === 'POST' && p === '/api/growth/mission/approve') {
      return doWrite(req, res, url, { contractId: 'growth.mission.approve', chainType: 'business', handler: (b) => growth.decideMissionPlan(ctxBase.owner, b, { actor: ctxBase.actor, role: ctxBase.dataRole || 'owner' }), refOf: (r) => (r && r.plan ? r.plan.id : null) });
    }
    if (req.method === 'POST' && p === '/api/growth/mission/daily') {
      return doWrite(req, res, url, { contractId: 'growth.mission.daily', chainType: 'business', handler: (b) => growth.recordMissionDaily(ctxBase.owner, b, { actor: ctxBase.actor }), refOf: (r) => (r && r.entry ? r.entry.id : null) });
    }

    // ---- 经营流程写端点（统一走 doWrite：契约/边界/审计/幂等）----
    if (req.method === 'POST' && p === '/api/flow/products') {
      return doWrite(req, res, url, {
        contractId: 'flow.product.create', chainType: 'business',
        handler: (b) => flow.createProduct(ctxBase.owner, b),
        refOf: (r) => (r && r.product ? r.product.id : null)
      });
    }
    if (req.method === 'POST' && p === '/api/flow/inquiries') {
      return doWrite(req, res, url, {
        contractId: 'flow.inquiry.create', chainType: 'business',
        handler: (b) => flow.createInquiry(ctxBase.owner, b),
        refOf: (r) => (r && r.inquiry ? r.inquiry.id : null)
      });
    }
    if (req.method === 'POST' && p === '/api/flow/quotes') {
      return doWrite(req, res, url, {
        contractId: 'flow.quote.create', chainType: 'business',
        handler: (b) => flow.createQuote(ctxBase.owner, b),
        refOf: (r) => (r && r.quote ? r.quote.id : null)
      });
    }
    if (req.method === 'POST' && p === '/api/flow/acceptances') {
      return doWrite(req, res, url, {
        contractId: 'flow.acceptance.create', chainType: 'business',
        handler: (b) => flow.recordAcceptance(ctxBase.owner, b),
        refOf: (r) => (r && r.record ? r.record.id : null)
      });
    }
    if (req.method === 'POST' && p === '/api/flow/refs') {
      return doWrite(req, res, url, {
        contractId: 'flow.refs.add', chainType: 'business',
        handler: (b) => flow.addRefs(ctxBase.owner, b.refs),
        refOf: () => null
      });
    }
    if (req.method === 'POST' && p === '/api/flow/orders') {
      return doWrite(req, res, url, {
        contractId: 'flow.order.result', chainType: 'business',
        handler: (b) => flow.orderResult(ctxBase.owner, b),
        refOf: (r) => (r && r.order ? r.order.id : null)
      });
    }

    // ---- 管理台（仅 Super Admin）----
    if (p.startsWith('/api/admin/')) {
      const sa = auth.requireSuperAdmin(getToken(req));
      if (!sa.ok) return send(res, 403, sa);
    }
    // ---- 管理员二次验证（TOTP） ----
    if (req.method === 'GET' && p === '/api/admin/mfa') {
      return send(res, 200, auth.mfaStatus(getToken(req)));
    }
    if (req.method === 'POST' && p === '/api/admin/mfa/setup') {
      const r = auth.beginMfaSetup(getToken(req));
      if (r.ok) hc.append('auth', 'mfa.setupStarted', { username: auth.requireSuperAdmin(getToken(req)).session.username });
      return send(res, r.ok ? 200 : 403, r);
    }
    if (req.method === 'POST' && p === '/api/admin/mfa/enable') {
      return doWrite(req, res, url, {
        contractId: 'auth.mfa.enable', superAdmin: true,
        handler: (b) => auth.enableMfa(getToken(req), b.code),
        refOf: () => null
      });
    }
    if (req.method === 'POST' && p === '/api/admin/mfa/disable') {
      return doWrite(req, res, url, {
        contractId: 'auth.mfa.disable', superAdmin: true,
        handler: (b) => auth.disableMfa(getToken(req), b),
        refOf: () => null
      });
    }
    // ---- 安全状态 / 备份 ----
    if (req.method === 'GET' && p === '/api/admin/security/status') {
      const sa = auth.requireSuperAdmin(getToken(req));
      if (!sa.ok) return send(res, 403, sa);
      const bs = backup.status();
      const hcHealth = hc.verify();
      const posture = security.posture({
        backup: bs,
        sessions: auth.activeSessions().length,
        hashchain: { ok: hcHealth.ok, count: hcHealth.count },
        lastErrors: (obs.health().recent || []).filter(x => x.level === 'error').slice(-8)
      });
      posture.authProvider = authProviderFor(req);
      if (posture.authProvider === 'supabase') {
        posture.emailConfigured = supabaseAuth.config().configured;
        posture.emailVerificationRequired = true;
        posture.emailProvider = 'supabase';
        posture.warnings = (posture.warnings || []).filter(w => !/邮件网关/.test(w));
        posture.teamConfigured = supabaseAuth.teamConfigured();
        if (!posture.emailConfigured) posture.warnings.push('GLOBAL 独立账号服务尚未配置，不能登录或请求邮件。');
        if (!posture.teamConfigured) posture.warnings.push('内测名单尚未设置：新注册和邮件入口关闭，访客可免登录体验。');
      }
      return send(res, 200, {
        ok: true,
        security: posture,
        note: '应用层加固不替代 WAF / 反向代理 / 系统防火墙；公网部署必须同时配置 HTTPS 与专业风控。'
      });
    }
    if (req.method === 'GET' && p === '/api/admin/backup/status') {
      const sa = auth.requireSuperAdmin(getToken(req));
      if (!sa.ok) return send(res, 403, sa);
      return send(res, 200, backup.status());
    }
    if (req.method === 'POST' && p === '/api/admin/backup/run') {
      return doWrite(req, res, url, {
        contractId: 'backup.run', superAdmin: true, requireContext: true,
        handler: (b) => backup.run(b.reason || 'manual'),
        refOf: (r) => (r.backup ? r.backup.dir : null)
      });
    }

    if (req.method === 'GET' && p === '/api/admin/users') {
      return sendList(res, url, 'users', auth.listUsers(getToken(req)).users || [], req);
    }
    // 平台负责人视角：谁申请了找回密码，要把哪个码转达给他
    if (req.method === 'GET' && p === '/api/admin/password-resets') {
      const ss = auth.requireSession(getToken(req));
      if (!ss.ok) return send(res, 401, ss);
      if (ss.session.role !== 'superadmin') {
        return send(res, 403, { ok: false, code: 'FORBIDDEN', msg: '只有平台负责人能看找回密码请求' });
      }
      if (authProviderFor(req) === 'supabase') {
        return send(res, 200, { ok: true, count: 0, resets: [], mode: 'supabase', note: '当前站点由独立账号服务发送找回密码邮件，不需要人工转达重置码。' });
      }
      return send(res, 200, auth.listPasswordResets());
    }
    // 给老账号补登录邮箱（邮箱唯一、不跨账号复用）
    if (req.method === 'POST' && p === '/api/admin/user/email') {
      return doWrite(req, res, url, {
        contractId: 'auth.email.set', chainType: 'auth',
        handler: (b) => {
          if (authProviderFor(req) === 'supabase') {
            const u = auth.loadUsers().find(x => x.username === b.username);
            if (u && (u.authProvider === 'sso' || u.ssoManaged || u.supabaseUserId || u.authProvider === 'supabase')) {
              return { ok: false, code: 'AUTH_PROVIDER_SUPABASE', status: 403, msg: '不能在平台后台改写已绑定的身份邮箱。' };
            }
            if (!supabaseAuth.inTeam(b.email)) return supabaseAuth.teamOnly();
          }
          return auth.setUserEmail(b.username, b.email);
        },
        refOf: (r) => (r && r.user ? r.user.username : null)
      });
    }
    // 改平台名称 / 标语 / 页脚那句话（写 data/brand.json，不改代码）
    if (req.method === 'POST' && p === '/api/admin/brand') {
      return doWrite(req, res, url, {
        contractId: 'auth.brand.set', superAdmin: true,
        handler: (b) => {
          const r = rulepacks.setBrand(b);
          if (r && r.brand) r.brand = brandForHost(req);
          return r;
        },
        refOf: (r) => (r && r.brand ? r.brand.title : null),
        contextTitle: (b) => '改平台名称与标语：' + (b.title || '（沿用原名称）'),
        contextWhy: () => '平台负责人调整对外展示的品牌文案',
        contextImpact: () => '登录页、导航、页面标题、页脚那句话会一起变；不影响任何业务数据'
      });
    }
    // 负责人直接重置某账号密码：独立认证站点改发找回密码邮件
    if (req.method === 'POST' && p === '/api/admin/user/reset-password') {
      return doWrite(req, res, url, {
        contractId: 'auth.password.adminReset', superAdmin: true,
        handler: async (b) => {
          if (authProviderFor(req) === 'supabase') {
            const u = auth.loadUsers().find(x => x.username === b.username || (x.email && x.email === b.username));
            if (!u) return { ok: false, code: 'NOT_FOUND', msg: '账号不存在' };
            if (!u.email) return { ok: false, code: 'EMAIL_REQUIRED', msg: '该账号还没有邮箱，请先补齐邮箱后再发送找回密码邮件' };
            if (!u.supabaseUserId) {
              return { ok: false, code: 'ACCOUNT_MIGRATION_REQUIRED', status: 409, msg: '该账号尚未绑定独立账号：请让商家先在登录页用同一邮箱完成注册并确认邮箱，绑定后再由平台发送找回密码邮件' };
            }
            if (!supabaseAuth.inTeam(u.email)) return supabaseAuth.teamOnly();
            const sent = await supabaseAuth.requestPasswordReset(u.email);
            if (!sent.ok) return sent;
            return {
              ok: true, username: u.username, email: u.email,
              revokedSessions: auth.revokeUserSessions(u.username),
              mode: 'supabase-email', temporaryPassword: null,
              msg: '重设密码邮件请求已受理，尚未确认收件；该账号旧登录会话已下线。'
            };
          }
          return auth.adminResetPassword(getToken(req), b);
        },
        refOf: (r) => (r && r.username ? r.username : null),
        contextTitle: (b) => '负责人发送找回密码邮件：' + (b.username || b.email || ''),
        contextWhy: () => '独立认证站点由账号服务向用户邮箱发送重设密码邮件',
        contextImpact: (b) => ('账号 ' + (b.username || b.email || '') + ' 的旧登录会话将下线，用户需从邮箱重设密码')
      });
    }
    if (req.method === 'POST' && p === '/api/admin/users') {
      return doWrite(req, res, url, {
        contractId: 'auth.user.create', superAdmin: true,
        handler: async (b) => authProviderFor(req) === 'supabase'
          ? { ok: false, code: 'AUTH_PROVIDER_SUPABASE', status: 403, msg: '由获邀成员在 GLOBAL 注册并确认邮箱，后台不代建本地密码账号。' }
          : auth.createUser(getToken(req), b),
        refOf: (r) => (r.user ? r.user.username : null)
      });
    }
    if (req.method === 'POST' && p === '/api/admin/authorize') {
      return doWrite(req, res, url, {
        contractId: 'auth.authorize', superAdmin: true,
        handler: b => {
          if (authProviderFor(req) === 'supabase' && b.authorized) {
            if (!b.months) return { ok: false, code: 'INVALID', msg: '请按合同选择服务周期。' };
            const u = auth.loadUsers().find(x => x.username === b.username);
            if (!u?.supabaseUserId || !u.emailVerified) return { ok: false, code: 'EMAIL_NOT_VERIFIED', msg: '请先在 GLOBAL 注册并确认邮箱。' };
          }
          return auth.authorizeUser(getToken(req), b);
        },
        refOf: (r) => (r.user ? r.user.username : null),
        contextTitle: (b) => (b.authorized ? '账号授权激活：' + b.username : '账号授权取消：' + b.username),
        contextWhy: (b) => '平台主核对线下付款记录后操作（付款方式：' + (b.paymentMethod || '未填') + '；付款备注：' + (b.paymentNote || '无') + '）',
        contextImpact: (b) => ('账号 ' + b.username + ' 的登录与使用权限' + (b.months ? ('，有效期 ' + b.months + ' 个月') : '') + '；不影响其他账号数据')
      });
    }
    if (req.method === 'POST' && p === '/api/admin/renew') {
      return doWrite(req, res, url, {
        contractId: 'auth.renew', superAdmin: true,
        handler: b => {
          if (authProviderFor(req) === 'supabase') {
            if (!b.months) return { ok: false, code: 'INVALID', msg: '请按合同选择服务周期。' };
            const u = auth.loadUsers().find(x => x.username === b.username);
            if (!u?.supabaseUserId || !u.emailVerified) return { ok: false, code: 'EMAIL_NOT_VERIFIED', msg: '请先在 GLOBAL 注册并确认邮箱。' };
          }
          return auth.renewUser(getToken(req), b);
        },
        refOf: (r) => (r.user ? r.user.username : null),
        contextTitle: (b) => '订阅续期：' + b.username,
        contextWhy: (b) => '平台主核对续费记录后操作（付款备注：' + (b.paymentNote || '无') + '）',
        contextImpact: (b) => ('账号 ' + b.username + ' 的订阅到期日顺延 ' + b.months + ' 个月')
      });
    }
    if (req.method === 'POST' && p === '/api/admin/extra-stores') {
      return doWrite(req, res, url, {
        contractId: 'auth.extraStores', superAdmin: true,
        handler: (b) => auth.setExtraStores(getToken(req), b)
      });
    }
    if (req.method === 'POST' && p === '/api/admin/config') {
      return doWrite(req, res, url, {
        contractId: 'auth.config', superAdmin: true,
        handler: (b) => auth.setConfig(getToken(req), b)
      });
    }
    if (req.method === 'GET' && p === '/api/admin/revenue') {
      return send(res, 200, auth.revenueSummary(getToken(req)));
    }
    if (req.method === 'GET' && p === '/api/admin/config') {
      return send(res, 200, { ok: true, config: auth.getConfig() });
    }

    // ---- 交付包（Handoff Pack）：把本地已有产物固定成可交给外部角色的快照 ----
    // 刻意不接平台/货代/报关 API：唯一能落到真实业务的是「可被别人执行的文件」。
    if (req.method === 'POST' && p === '/api/handoff/export') {
      return doWrite(req, res, url, {
        contractId: 'handoff.export',
        handler: (b) => handoff.build(b, ctxBase.owner),
        refOf: (r) => (r.pack ? r.pack.id : null),
        eventPayload: (b) => ({ listingId: b.listingId })
      });
    }
    if (req.method === 'GET' && p === '/api/handoff/list') {
      return sendList(res, url, 'packs', handoff.list(scope), req);
    }
    if (req.method === 'GET' && p === '/api/handoff/pack') {
      const r = handoff.get(url.searchParams.get('id'), scope);
      return send(res, r.ok ? 200 : statusFor(r), r);
    }

    // ---- 探索模式（需要会话）：线索台账 / 目录维护 ----
    // 免费会话唯一允许的写：提交服务需求线索。
    if (req.method === 'POST' && p === '/api/explore/lead') {
      return doWrite(req, res, url, {
        contractId: 'explore.lead',
        handler: (b) => explore.createLead(b, ctxBase.owner),
        refOf: (r) => (r.lead ? r.lead.id : null),
        eventPayload: (b) => ({ providerId: b.providerId })
      });
    }
    if (req.method === 'POST' && p === '/api/explore/providers/import') {
      return doWrite(req, res, url, {
        contractId: 'explore.providers.import', superAdmin: true,
        handler: (b) => explore.importProviders(b.providers, ctxBase.owner)
      });
    }

    // ---- 店铺与平台目录 ----
    if (req.method === 'GET' && p === '/api/platforms') {
      return send(res, 200, {
        ok: true, platforms: platforms.list(),
        note: '平台是归属标签，不代表系统已对接该平台的开店/上架/订单接口。'
      });
    }
    if (req.method === 'GET' && p === '/api/stores') {
      const un = storeCore.unassigned(scope);
      return send(res, 200, {
        ok: true,
        stores: storeCore.list(scope),
        unassigned: un,
        note: un.products || un.orders
          ? '还有 ' + un.products + ' 个商品、' + un.orders + ' 个订单没有归到店铺，报表里单列，不伪造归属。'
          : '所有商品和订单都已归店。'
      });
    }
    if (req.method === 'GET' && p === '/api/stores/overview') {
      const bound = embeddedSession && storeCore.list(scope).find(st => st.shopifyDomain === embeddedSession.shopifyShop);
      if (embeddedSession && !bound) return send(res, 409, { ok: false, code: 'SHOPIFY_STORE_REQUIRED', msg: '店铺尚未绑定，请重新连接。' });
      const out = storeCore.overview(scope, {
        storeId: bound?.id || url.searchParams.get('storeId'),
        platform: url.searchParams.get('platform'),
        storeStatus: url.searchParams.get('storeStatus'),
        productStatus: url.searchParams.get('productStatus'),
        orderStatus: url.searchParams.get('orderStatus'),
        from: url.searchParams.get('from'),
        to: url.searchParams.get('to'),
        sort: url.searchParams.get('sort')
      });
      if (embeddedSession) {
        const conn = shopifyService.status(ctxBase.owner).connections.find(c => c.shopDomain === embeddedSession.shopifyShop);
        const products = out.products.filter(p => !p.facts?.shopifyDeletedAt);
        return send(res, 200, {
          ok: true, total: { ...out.total, products: products.length },
          connection: {
            webhooksReady: !!conn?.webhooksReady, lastSyncAt: conn?.lastSyncAt || null,
            syncFailed: !!conn?.lastError, locationReady: !!bound.shopifyLocationId, channelReady: !!bound.shopifyPublicationId
          },
          products: products.map(({ title, desc, shopifyVariants, shopifyImages, facts, status }) => ({
            title, desc, status, shopifyImages: shopifyImages?.slice(0, 1),
            shopifyProductId: String(facts?.shopifyProductId || '').replace(/^gid:\/\/shopify\/Product\//, ''),
            inventoryIncomplete: !!facts?.inventoryIncomplete,
            shopifyVariants: facts?.inventoryIncomplete ? [] : shopifyVariants?.map(({ inventoryQuantity }) => ({ inventoryQuantity }))
          })),
          orders: out.orders.map(({ externalId, currency, amountUsd, refundedAmount, refundStatus, fulfillmentStatus, status }) =>
            ({ externalId, currency, amount: amountUsd, refundedAmount, refundStatus, fulfillmentStatus, status }))
        });
      }
      return send(res, 200, out);
    }
    if (req.method === 'POST' && p === '/api/stores/add') {
      return doWrite(req, res, url, {
        contractId: 'store.add',
        handler: (b) => storeCore.addStore(b, ctxBase.owner),
        refOf: (r) => (r.store ? r.store.id : null),
        eventPayload: (b) => ({ name: b.name, platform: b.platform })
      });
    }
    if (req.method === 'POST' && p === '/api/stores/update') {
      return doWrite(req, res, url, {
        contractId: 'store.update',
        handler: (b) => storeCore.updateStore(b.id, b, scope),
        refOf: (r) => (r.store ? r.store.id : null)
      });
    }
    if (req.method === 'POST' && p === '/api/stores/remove') {
      return doWrite(req, res, url, {
        contractId: 'store.remove',
        handler: (b) => storeCore.removeStore(b.id, scope),
        refOf: () => null
      });
    }

    // ---- Listing 资产库 ----
    if (req.method === 'GET' && p === '/api/listing/list') {
      return sendList(res, url, 'listings', listing.list(scope, { status: url.searchParams.get('status') }), req);
    }
    if (req.method === 'POST' && p === '/api/listing/import') {
      return doWrite(req, res, url, {
        contractId: 'listing.import',
        handler: (b) => catalogImport.importBuffer(ctxBase.owner, b),
        refOf: (r) => (r.listings && r.listings[0] ? r.listings[0].id : null),
        eventPayload: (b) => ({ fileName: b.fileName || 'demo-catalog-template.xlsx' })
      });
    }
    if (req.method === 'POST' && p === '/api/automation/batch-publish') {
      return doWrite(req, res, url, {
        contractId: 'listing.batchAutoPublish',
        handler: (b) => batchAutoPublish.runBatch(ctxBase.owner, b),
        refOf: () => null,
        eventPayload: (b) => ({ storeId: b.storeId, count: Array.isArray(b.listingIds) ? b.listingIds.length : 0, publish: b.publish !== false })
      });
    }
    if (req.method === 'POST' && p === '/api/listing/import-url') {
      return doWrite(req, res, url, {
        contractId: 'listing.importUrl',
        handler: async (b) => {
          const parsed = await supplierImport.importSupplierInput(b);
          if (!parsed.ok) return parsed;
          const title = parsed.title || (parsed.desc ? parsed.desc.slice(0, 60) : '');
          if (!title) return { ok: false, code: 'PARSE_FAILED', msg: '没有解析到标题，请粘贴页面 HTML 或手工录入' };
          const rec = {
            title, desc: parsed.desc || '', platform: 'Shopify', storeId: b.storeId || '',
            source: 'supplier-url', supplyId: parsed.sourceUrl || parsed.finalUrl || '',
            shopifySku: parsed.sku || '', priceUsd: parsed.price,
            shopifyImages: (parsed.images || []).map(u => ({ url: u, alt: parsed.title ? parsed.title.slice(0, 120) : '' })),
            facts: { supplierImport: { sourceUrl: parsed.sourceUrl || parsed.finalUrl || '', sourcePlatform: parsed.sourcePlatform || 'generic', via: parsed.via || 'url', fetchedAt: parsed.fetchedAt || '', price: parsed.price, currency: parsed.currency || null, brand: parsed.brand || '', keywords: parsed.keywords || '', warnings: parsed.warnings || [] } }
          };
          const added = listing.add(rec, ctxBase.owner, rulepacks.packForOwner(ctxBase.owner).pack, { merchantEdit: true });
          if (!added.ok) return added;
          return { ok: true, listing: added.listing, parsed: { sourcePlatform: parsed.sourcePlatform, warnings: parsed.warnings, note: parsed.note, images: parsed.images.length } };
        },
        refOf: (r) => (r.listing ? r.listing.id : null),
        eventPayload: (b) => ({ source: 'supplier-url' })
      });
    }
    if (req.method === 'POST' && p === '/api/listing/save') {
      return doWrite(req, res, url, {
        contractId: 'listing.save',
        contentCheck: (b) => {
          const chk = core.scanRedline([b.title, b.desc, b.type, b.material, b.craft, b.story].join(' '));
          return { ok: !chk.block, reason: chk.block ? core.suggestionFor(chk.hits) : '', hits: chk.hits };
        },
        handler: (b) => {
          // 后端强制再过一次红线（前端规则可被绕过）
          const chk = core.scanRedline([b.title, b.desc, b.type, b.material, b.craft, b.story].join(' '));
          if (chk.block) return { ok: false, code: 'BLOCKED', msg: core.suggestionFor(chk.hits), hits: chk.hits };
          const norm = semantic.normalize('listing', b);
          return listing.add(norm, ctxBase.owner, norm.source === photoWorkflow.sourceName ? rulepacks.packForOwner(ctxBase.owner).pack : null, { merchantEdit: true });
        },
        refOf: (r) => (r.listing ? r.listing.id : null),
        eventPayload: (b) => ({ title: b.title })
      });
    }
    if (req.method === 'POST' && p === '/api/listing/update') {
      const scanListingUpdate = (b) => {
        const existing = listing.get(b.id, scope);
        if (!existing) return null;
        const merged = Object.assign({}, existing, b);
        return rulepacks.scanFields(rulepacks.packForOwner(ctxBase.owner).pack, merged);
      };
      return doWrite(req, res, url, {
        contractId: 'listing.update',
        contentCheck: (b) => {
          const chk = scanListingUpdate(b);
          if (!chk) return { ok: true };
          return { ok: !chk.block, reason: chk.block ? rulepacks.suggestion(rulepacks.packForOwner(ctxBase.owner).pack, chk.hits) : '', hits: chk.hits };
        },
        handler: (b) => {
          const existing = listing.get(b.id, scope);
          if (!existing) return { ok: false, code: 'NOT_FOUND', msg: 'Listing 不存在' };
          if (existing.source === photoWorkflow.sourceName) {
            const editable = ['id', 'metaTitle', 'metaDescription', 'changeContextId'];
            if (Object.keys(b).some(k => !editable.includes(k))) {
              return { ok: false, code: 'INVALID', msg: '原图建品只能修改搜索标题和搜索描述，不能手动更改上架状态或其他资料' };
            }
          }
          if (b.status !== undefined && b.status !== existing.status) {
            return { ok: false, code: 'STATUS_USE_PUBLISH', msg: '不能用编辑接口直接改上架状态；普通商品请走发布门禁，Shopify 商品请走上传与签收队列' };
          }
          const norm = semantic.normalize('listing', b);
          const chk = rulepacks.scanFields(rulepacks.packForOwner(ctxBase.owner).pack, Object.assign({}, existing, norm));
          if (chk.block) return { ok: false, code: 'BLOCKED', msg: rulepacks.suggestion(rulepacks.packForOwner(ctxBase.owner).pack, chk.hits), hits: chk.hits };
          delete norm.status;
          return listing.update(b.id, norm, scope, { merchantEdit: true });
        },
        refOf: (r) => (r.listing ? r.listing.id : null)
      });
    }
    if (req.method === 'POST' && p === '/api/listing/remove') {
      return doWrite(req, res, url, {
        contractId: 'listing.remove',
        handler: (b) => listing.remove(b.id, scope)
      });
    }
    // 发布 Listing（SEO/GEO/AEO/AIEO 门禁 + 变更上下文）
    if (req.method === 'POST' && p === '/api/listing/publish') {
      const b = await readBody(req);
      const L = listing.get(b.id, scope);
      if (!L) return send(res, 404, { ok: false, code: 'NOT_FOUND', msg: 'Listing 不存在' });
      if (L.platform === 'Shopify') return send(res, 409, { ok: false, code: 'USE_SHOPIFY_QUEUE', msg: 'Shopify 商品必须走真实上传任务，不可只改本地上架状态' });
      const threshold = Number(b.seoThreshold || 70);
      const report = b.html ? seo.auditHtml(b.html, b.url) : seo.audit(ai.buildPage(L, b.url));
      return doWrite(req, res, url, {
        contractId: 'listing.publish',
        body: b,
        seo: { required: true, score: report.score, threshold, report },
        handler: () => {
          const r = listing.update(b.id, { status: 'listed', seoScore: report.score }, scope);
          if (!r.ok) return r;
          return { ok: true, listing: r.listing, seo: { score: report.score, passed: report.passed, failed: report.failed, byCategory: report.byCategory } };
        },
        refOf: (r) => (r.listing ? r.listing.id : null),
        contextTitle: '发布 Listing：' + (L.title || b.id),
        contextWhy: '文案与页面已就绪，通过 SEO/GEO/AEO/AIEO 门禁后上架',
        contextImpact: 'Listing 状态由 draft 变更为 listed，对海外买家可见'
      });
    }

    // ---- 审稿与签收（交付锁的唯一依据）----
    if (req.method === 'GET' && p === '/api/listing/signoff/list') {
      const s0 = auth.requireSession(getToken(req));
      if (!s0.ok) return send(res, 401, s0);
      return send(res, 200, { ok: true, records: signoff.list(s0.session.username), summary: signoff.summarize(s0.session.username) });
    }
    if (req.method === 'GET' && p === '/api/listing/signoff/inbox') {
      const s0 = auth.requireSession(getToken(req));
      if (!s0.ok) return send(res, 401, s0);
      if (url.searchParams.has('preview')) {
        const result = signoff.preview(url.searchParams.get('preview'), s0.session.username, s0.session.role === 'superadmin');
        return result ? send(res, 200, { ok: true, ...result }) : send(res, 404, { ok: false, code: 'NOT_FOUND', msg: '审稿内容不可用或已经变化' });
      }
      return send(res, 200, { ok: true, records: signoff.inbox(s0.session.username) });
    }
    if (req.method === 'GET' && p === '/api/listing/signoff/pending-owner') {
      const s0 = auth.requireSuperAdmin(getToken(req));
      if (!s0.ok) return send(res, 403, s0);
      return send(res, 200, { ok: true, records: signoff.pendingOwner() });
    }
    if (req.method === 'POST' && p === '/api/listing/signoff/submit') {
      return doWrite(req, res, url, {
        contractId: 'listing.signoff.submit',
        contentCheck: (b) => {
          const l = (b && b.listing && typeof b.listing === 'object') ? b.listing : null;
          if (!l) return { ok: true };
          const chk = core.scanRedline([l.title, l.desc, (l.tags || []).join(' ')].join(' '));
          return { ok: !chk.block, reason: chk.block ? core.suggestionFor(chk.hits) : '', hits: chk.hits };
        },
        handler: (b, ctx) => {
          const owner = ctx.owner;
          let source = null, listingId = '';
          if (b.listing && typeof b.listing === 'object') {
            if (b.listing.source === photoWorkflow.sourceName) return { ok: false, code: 'INVALID', msg: '原图商品请使用已存的商品提交审稿' };
            source = b.listing;
            listingId = b.listing.id || b.listingId || '';
          } else if (b.listingId) {
            source = listing.get(b.listingId, owner);
            if (!source) return { ok: false, code: 'NOT_FOUND', msg: 'Listing 不存在或不属于当前账号' };
            listingId = source.id;
          } else {
            return { ok: false, code: 'INVALID', msg: '缺少要提交的内容' };
          }
          const rp = rulepacks.packForOwner(owner);
          const snap = review.deliverySnapshot(source);
          if (source.source === photoWorkflow.sourceName) {
            const store = storeCore.get(source.storeId, owner);
            if (!photoWorkflow.matches(source, store)) return { ok: false, code: 'SHOPIFY_STORE_MISMATCH', msg: '店铺设置已变更，请重新核对' };
            const target = shopifyAuto.resolveConfig(source, store);
            if (!target.ok) return target;
          }
          if (!snap.title) return { ok: false, code: 'INVALID', msg: '标题不能为空' };
          const chk = rulepacks.scanText(rp.pack, [snap.title, snap.desc, snap.tags.join(' ')].join('\n'));
          if (chk.block) {
            return { ok: false, code: 'BLOCKED', msg: rulepacks.suggestion(rp.pack, chk.hits || []), hits: chk.hits || [] };
          }
          const R = review.check(source, { redlineHits: chk.hits || [] });
          if (!R.ok) return { ok: false, code: 'REVIEW_NOT_PASSED', msg: '自动质检还没通过，不能提交审稿', review: R };
          const u = auth.findUserByIdentifier(auth.loadUsers(), b.reviewer);
          if (!u) return { ok: false, code: 'REVIEWER_NOT_FOUND', msg: '审稿人账号不存在，请先在管理里建好账号' };
          if (u.role !== 'superadmin' && !u.authorized) {
            return { ok: false, code: 'REVIEWER_NOT_ACTIVATED', msg: '审稿人账号还没有开通，不能审稿' };
          }
          if (u.username === owner) {
            return { ok: false, code: 'NEED_INDEPENDENT_REVIEWER', msg: '审稿人不能和执行人是同一个账号，请换一个账号' };
          }
          const r = signoff.submit(owner, source, u.username, String(listingId || ''));
          if (r.ok) obs.counter('listing.signoff.submit');
          return r;
        },
        refOf: (r) => (r.status ? r.status.recordId : null),
        eventPayload: (b) => ({ reviewer: b.reviewer })
      });
    }
    if (req.method === 'POST' && p === '/api/listing/signoff/review') {
      return doWrite(req, res, url, {
        contractId: 'listing.signoff.review',
        handler: (b, ctx) => {
          const r = signoff.reviewBy(ctx.actor, b.id, b.decision, b.note);
          if (r.ok) obs.counter('listing.signoff.review');
          return r;
        },
        refOf: (r) => (r.status ? r.status.recordId : null),
        eventPayload: (b) => ({ decision: b.decision })
      });
    }
    if (req.method === 'POST' && p === '/api/listing/signoff/owner') {
      return doWrite(req, res, url, {
        contractId: 'listing.signoff.owner', superAdmin: true,
        handler: async (b, ctx) => {
          if (b.confirm !== true) return { ok: false, code: 'CONFIRM_REQUIRED', msg: '签收必须显式确认' };
          const r = signoff.ownerSignBy(ctx.actor, b.id, b.note);
          if (!r.ok) return r;
          obs.counter('listing.signoff.signed');
          const rec = r.record || {};
          const L = rec.listingId ? listing.get(rec.listingId, rec.owner) : null;
          if (!L || L.platform !== 'Shopify') return r;
          try {
            const aq = await shopifyAuto.autoEnqueue(rec.owner, rec.listingId);
            return Object.assign({}, r, { autoQueue: aq });
          } catch (e) {
            return Object.assign({}, r, { autoQueue: { ok: false, code: 'SHOPIFY_AUTO_QUEUE_FAILED', msg: String(e.message || e) } });
          }
        },
        refOf: (r) => (r.status ? r.status.recordId : null),
        contextTitle: (b) => '项目负责人签收 Listing：' + (b.id || ''),
        contextWhy: '审稿人已通过，项目负责人确认可以交付',
        contextImpact: '该内容标记为已验收；内容改动会让签收自动失效'
      });
    }

    // ---- 服务器端交付导出：未双签只能拿“未验收版” ----
    if (req.method === 'POST' && p === '/api/listing/delivery/export') {
      const s0 = auth.requireSession(getToken(req));
      if (!s0.ok) return send(res, 401, s0);
      const session = s0.session;
      if (session.role !== 'superadmin' && session.authorized !== true) {
        return send(res, 403, { ok: false, code: 'NOT_AUTHORIZED', msg: '导出交付内容需要已开通的账号' });
      }
      const b = await readBody(req);
      const items = Array.isArray(b.items) ? b.items.slice(0, 200) : [];
      if (!items.length) return send(res, 400, { ok: false, code: 'NO_ITEMS', msg: '没有可导出的内容' });
      const kind = b.kind === 'qa' ? 'qa' : 'catalog';
      const owner = session.username;
      const rp = rulepacks.packForOwner(owner);
      const details = items.map((item, i) => {
        const snap = review.deliverySnapshot(item);
        const hash = review.contentHash(snap);
        const chk = rulepacks.scanText(rp.pack, [snap.title, snap.desc, snap.tags.join(' ')].join('\n'));
        const R = chk.block ? null : review.check(item, { redlineHits: chk.hits || [] });
        const sign = signoff.statusFor(owner, item, item.id || '');
        let label = '未验收版';
        let reason = sign.reasonText;
        if (chk.block) { label = '禁止交付'; reason = rulepacks.suggestion(rp.pack, chk.hits || []); }
        else if (R && !R.ok) { label = '未验收版'; reason = '自动质检未通过：' + (R.hardFailures || []).map(f => f.id + ' ' + f.name).join('；'); }
        else if (!sign.deliveryLocked) { label = '已验收'; reason = ''; }
        return { i, item, snap, hash, blocked: !!chk.block, R, sign, label, reason };
      });
      const signedCount = details.filter(x => x.label === '已验收').length;
      const blockedCount = details.filter(x => x.label === '禁止交付').length;
      const versionLabel = blockedCount ? '禁止交付' : (signedCount === details.length ? '已验收版' : '未验收版');
      const date = csvCore.dateTag();
      const rows = [];

      if (kind === 'qa') {
        rows.push(['序号', '英文标题', '自动质检结果', '分数', '必须改的项', '需要留意', '智能审稿',
          '内容核对码', '交付状态', '审稿人（签字）', '审稿时间', '项目负责人（签字）', '签收时间', '执行人', '备注']);
        details.forEach((d) => {
          const R = d.R || {};
          const hard = (R.hardFailures || []).map(f => f.id + ' ' + f.name + '：' + f.detail).join('；');
          const warn = (R.warnings || []).filter(w => w.id !== 'H17' && w.id !== 'H18').map(w => w.id + ' ' + w.name).join('；');
          rows.push([
            d.i + 1, d.snap.title,
            d.blocked ? '禁止交付' : (R.ok ? '通过' : '未通过'),
            R.score == null ? '' : R.score,
            hard, warn, '未接通', d.hash, d.label,
            d.sign.reviewer ? d.sign.reviewer.username : '',
            d.sign.reviewer ? d.sign.reviewer.at : '',
            d.sign.ownerSign ? d.sign.ownerSign.username : '',
            d.sign.ownerSign ? d.sign.ownerSign.at : '',
            owner, d.reason || ''
          ]);
        });
      } else {
        rows.push(['title', 'bullet_1', 'bullet_2', 'bullet_3', 'bullet_4', 'bullet_5', 'description',
          'tags', 'price', 'size', 'material', 'craft', 'use', 'region',
          'review_status', 'review_score', 'review_must_fix', 'ai_review', 'content_hash',
          'delivery_status', 'reviewer', 'reviewer_signed_at', 'owner_signer', 'owner_signed_at', 'lock_reason']);
        details.forEach((d) => {
          const b5 = (d.snap.bullets || []).slice(0, 5);
          while (b5.length < 5) b5.push('');
          const R = d.R || {};
          rows.push([
            d.snap.title, b5[0], b5[1], b5[2], b5[3], b5[4], d.snap.desc,
            d.snap.tags.join('; '), d.snap.priceUsd == null ? '' : ('$' + Number(d.snap.priceUsd).toFixed(2)),
            d.snap.size, d.snap.material, d.snap.craft, d.snap.use, d.snap.region,
            d.blocked ? 'BLOCKED' : (R.ok ? 'PASS' : 'FAIL'),
            R.score == null ? '' : R.score,
            (R.hardFailures || []).map(f => f.id + ' ' + f.name).join('; '),
            'UNAVAILABLE', d.hash, d.label,
            d.sign.reviewer ? d.sign.reviewer.username : '',
            d.sign.reviewer ? d.sign.reviewer.at : '',
            d.sign.ownerSign ? d.sign.ownerSign.username : '',
            d.sign.ownerSign ? d.sign.ownerSign.at : '',
            d.reason || ''
          ]);
        });
      }

      const filename = versionLabel + (kind === 'qa' ? '_质检单_' : '_商品清单_') + date + '.csv';
      obs.counter('listing.delivery.export');
      obs.log('info', 'listing.delivery.export', { actor: owner, kind, total: details.length, signed: signedCount, blocked: blockedCount });
      return send(res, 200, {
        ok: true,
        kind,
        versionLabel,
        deliveryLocked: signedCount !== details.length,
        counts: { total: details.length, signed: signedCount, unsigned: details.length - signedCount, blocked: blockedCount },
        filename,
        csv: csvCore.toCsv(rows)
      });
    }

    // ---- 统一服务接入中心：平台级 + 商家级 + 外部审批依赖如实汇总 ----
    if (req.method === 'GET' && p === '/api/services/integration-center') {
      const out = await require('./integration-center').buildIntegrationCenter({ owner: ctxBase.owner, role: ctxBase.role });
      return send(res, 200, out);
    }
    // ---- 真实 KPI ----
    if (req.method === 'GET' && p === '/api/dashboard/kpi') {
      const ls = listing.summarize(scope);
      const se = settlement.summarize({}, scope);
      const cu = customs.summarize(scope);
      const lo = logistics.summarize(scope);
      let cnyNet = 0; for (const k in se.byCurrency) cnyNet += se.byCurrency[k].cnyNet;
      let pendingShip = 0; for (const k in lo.byStatus) if (k !== 'delivered') pendingShip += lo.byStatus[k];
      return send(res, 200, {
        ok: true,
        scope: scope === '*' ? 'all' : scope,
        kpi: {
          listingsTotal: ls.total,
          listingsByStatus: ls.byStatus,
          avgPriceUsd: ls.avgPriceUsd,
          settlements: se.total,
          cnyNet: Math.round(cnyNet * 100) / 100,
          customsBatches: cu.total,
          customsByStatus: cu.byStatus,
          shipments: lo.total,
          pendingShipments: pendingShip,
          supplyItems: nodes.listSupply(scope).length,
          orders: nodes.listOrders(scope).length,
          rpaJobs: rpa.summarize(scope).total,
          changeContexts: changes.summary(scope).total
        }
      });
    }

    // ============================================================
    // ① 结算结汇中台
    // ============================================================
    if (req.method === 'POST' && p === '/api/settlement/add') {
      return doWrite(req, res, url, {
        contractId: 'settlement.add',
        handler: (b) => settlement.addSettlement(semantic.normalize('settlement', b), ctxBase.owner),
        refOf: (r) => (r.settlement ? r.settlement.id : null)
      });
    }
    if (req.method === 'POST' && p === '/api/settlement/update') {
      return doWrite(req, res, url, {
        contractId: 'settlement.update',
        handler: (b) => settlement.update(b.id, semantic.normalize('settlement', b), scope)
      });
    }
    if (req.method === 'POST' && p === '/api/settlement/remove') {
      return doWrite(req, res, url, {
        contractId: 'settlement.remove',
        handler: (b) => settlement.remove(b.id, scope)
      });
    }
    if (req.method === 'GET' && p === '/api/settlement/list') {
      return sendList(res, url, 'settlements', settlement.list(scope), req);
    }
    if (req.method === 'GET' && p === '/api/settlement/summarize') {
      return send(res, 200, settlement.summarize({ platform: url.searchParams.get('platform'), from: url.searchParams.get('from'), to: url.searchParams.get('to') }, scope));
    }
    if (req.method === 'POST' && p === '/api/settlement/reconcile') {
      const b = await readBody(req);
      const r = settlement.reconcile(b, scope);
      obs.counter('settlement.reconcile');
      return send(res, 200, r);
    }
    if (req.method === 'GET' && p === '/api/settlement/pingpong/template') {
      return send(res, 200, { ok: true, template: pingpongSync.PINGPONG_TEMPLATE, mapping: pingpongSync.DEFAULT_MAPPING, spec: pingpongSync.PINGPONG_TEMPLATE_SPEC });
    }
    if (req.method === 'POST' && p === '/api/settlement/pingpong/import') {
      return doWrite(req, res, url, {
        contractId: 'settlement.pingpong.import',
        handler: (b) => {
          const isSuper = ctxBase.role === 'superadmin';
          if (!isSuper && b.owner && b.owner !== ctxBase.owner) {
            return { ok: false, code: 'FORBIDDEN', msg: '只能导入当前账号自己的回款记录' };
          }
          const targetOwner = isSuper ? ((b.owner && b.owner !== '*') ? b.owner : ctxBase.owner) : ctxBase.owner;
          return pingpongSync.syncToSettlement(b.csv, {
            mapping: b.mapping, fxRate: b.fxRate, statementId: b.statementId,
            platform: b.platform, domesticAccount: b.domesticAccount, dryRun: b.dryRun,
            owner: targetOwner
          });
        }
      });
    }
    if (req.method === 'GET' && p === '/api/settlement/pingpong/account') {
      const r = await pingpongApi.getAccountStatus(ctxBase.owner);
      return send(res, r.ok ? 200 : statusFor(r), r);
    }
    if (req.method === 'POST' && p === '/api/settlement/pingpong/account') {
      return doWrite(req, res, url, {
        contractId: 'settlement.pingpong.account',
        handler: (b) => pingpongApi.saveAccount(ctxBase.owner, b),
        contextTitle: () => '保存 PingPong 开放平台凭证',
        contextWhy: () => '商家保存自己的 PingPong 开放平台凭证并通过官方授权验证（密钥加密保存在门户金库）',
        contextImpact: () => '仅更新当前商家的 PingPong 收款账户凭证与验证状态，不影响其他商家或历史结算单'
      });
    }
    if (req.method === 'POST' && p === '/api/settlement/pingpong/sync') {
      const b = await readBody(req);
      const r = await pingpongApi.fetchStatements({
        from: b.from, to: b.to, cycle: b.cycle, fxRate: b.fxRate, platform: b.platform,
        dryRun: b.dryRun, domesticAccount: b.domesticAccount, owner: ctxBase.owner
      });
      // 统一走 statusFor：NO_CREDENTIAL 等「前置条件未满足」是 412，不是 502 Bad Gateway。
      // 旧写法把未配置凭证当成上游网关故障报 5xx，会让监控误判服务本身坏了。
      return send(res, r.ok ? 200 : statusFor(r), r);
    }
    if (req.method === 'POST' && p === '/api/settlement/pingpong/verify') {
      const r = await pingpongApi.verifyAccount(ctxBase.owner);
      return send(res, r.ok ? 200 : statusFor(r), r);
    }
    if (req.method === 'GET' && p === '/api/settlement/pingpong/instore/list') {
      return send(res, 200, pingpongInStore.list(ctxBase.owner));
    }
    if (req.method === 'GET' && p === '/api/settlement/pingpong/instore/credentials') {
      return send(res, 200, require('./pingpong-instore-vault').getMasked(ctxBase.owner));
    }
    if (req.method === 'GET' && p === '/api/settlement/pingpong/reconciliation') {
      const sftpStatus = require('./pingpong-sftp').status(process.env);
      const ready = sftpStatus.ready === true;
      return send(res, 200, {
        ok: true, guide: platformServiceCatalog.PINGPONG.reconciliation,
        services: platformServiceCatalog.PINGPONG.services,
        officialLinks: platformServiceCatalog.PINGPONG.officialLinks,
        sftpConfigured: ready, autoPullAvailable: ready, sftpStatus,
        note: ready
          ? 'PingPong 官方 SFTP 已配置；凭证验证通过后可拉取官方 zip 对账单并生成结算单，仍需核对平台手续费与官方账单。'
          : '官方对账单通过 SFTP 服务提供；当前系统尚未配置 SFTP 账号与私钥，自动拉取未开通，请使用表格导入对账。'
      });
    }
    if (req.method === 'POST' && p === '/api/settlement/pingpong/instore/credentials') {
      return doWrite(req, res, url, {
        contractId: 'pingpong.instore.credentials',
        handler: (b) => require('./pingpong-instore-vault').save(ctxBase.owner, b),
        contextTitle: () => '保存 PingPong 终端收单凭证',
        contextWhy: () => '商家在收款与结汇页面更新自己的 PingPong 云 MIS 终端付款凭证（密钥加密保存）',
        contextImpact: () => '仅影响当前商家自己的终端收款通道，不修改其他商家或历史交易'
      });
    }
    if (req.method === 'POST' && p === '/api/settlement/pingpong/instore/pay') {
      return doWrite(req, res, url, {
        contractId: 'pingpong.instore.pay',
        handler: (b) => pingpongInStore.pay(ctxBase.owner, b),
        refOf: (r) => (r.order ? r.order.merchantTransactionId : null),
        contextTitle: (b) => 'PingPong 终端收款：' + (b.merchantTransactionId || '新建'),
        contextWhy: (b) => '商家发起 PingPong 云 MIS 终端收款（' + (b.amount || '') + ' ' + (b.currency || '') + '，' + (b.paymentMethod || '') + '）',
        contextImpact: () => '向 PingPong 官方终端接口发下单请求并保存本地终端交易记录'
      });
    }
    if (req.method === 'POST' && p === '/api/settlement/pingpong/instore/query') {
      return doWrite(req, res, url, {
        contractId: 'pingpong.instore.query',
        handler: (b) => pingpongInStore.query(ctxBase.owner, b),
        refOf: (r) => (r.order ? r.order.merchantTransactionId : null)
      });
    }
    if (req.method === 'POST' && p === '/api/settlement/pingpong/instore/refund') {
      return doWrite(req, res, url, {
        contractId: 'pingpong.instore.refund',
        handler: (b) => pingpongInStore.refund(ctxBase.owner, b),
        refOf: (r) => (r.refund ? r.refund.merchantRefundId : null),
        contextTitle: (b) => 'PingPong 终端退款：' + (b.merchantTransactionId || ''),
        contextWhy: (b) => '商家发起 PingPong 云 MIS 终端退款（' + (b.amount || '') + ' ' + (b.currency || '') + '）',
        contextImpact: () => '向 PingPong 官方终端接口发退款请求并记录退款状态'
      });
    }
    if (req.method === 'POST' && p === '/api/settlement/pingpong/instore/refund-query') {
      return doWrite(req, res, url, {
        contractId: 'pingpong.instore.refundQuery',
        handler: (b) => pingpongInStore.refundQuery(ctxBase.owner, b),
        refOf: (r) => (r.refund ? r.refund.merchantRefundId : null)
      });
    }
    if (req.method === 'POST' && p === '/api/settlement/pingpong/instore/cancel') {
      return doWrite(req, res, url, {
        contractId: 'pingpong.instore.cancel',
        handler: (b) => pingpongInStore.cancel(ctxBase.owner, b),
        refOf: (r) => (r.order ? r.order.merchantTransactionId : null),
        contextTitle: (b) => 'PingPong 终端取消：' + (b.merchantTransactionId || ''),
        contextWhy: () => '商家取消一笔 PingPong 云 MIS 终端订单',
        contextImpact: () => '向 PingPong 官方终端接口发取消请求并记录 cancelStatus'
      });
    }

    // ============================================================
    // ② 9610 报关中台
    // ============================================================
    if (req.method === 'POST' && p === '/api/customs/add') {
      return doWrite(req, res, url, {
        contractId: 'customs.add',
        handler: (b) => customs.addBatch(semantic.normalize('customsBatch', b), ctxBase.owner),
        refOf: (r) => (r.batch ? r.batch.id : null)
      });
    }
    if (req.method === 'POST' && p === '/api/customs/update') {
      return doWrite(req, res, url, {
        contractId: 'customs.update',
        handler: (b) => customs.update(b.id, semantic.normalize('customsBatch', b), scope)
      });
    }
    if (req.method === 'POST' && p === '/api/customs/remove') {
      return doWrite(req, res, url, {
        contractId: 'customs.remove',
        handler: (b) => customs.remove(b.id, scope)
      });
    }
    if (req.method === 'POST' && p === '/api/customs/submit') {
      return doWrite(req, res, url, {
        contractId: 'customs.submit',
        handler: (b) => customs.setState(b.id, 'submitted', scope),
        refOf: (r) => (r.batch ? r.batch.id : null)
      });
    }
    if (req.method === 'POST' && p === '/api/customs/release') {
      return doWrite(req, res, url, {
        contractId: 'customs.release',
        handler: (b) => customs.setState(b.id, 'released', scope),
        refOf: (r) => (r.batch ? r.batch.id : null),
        eventPayload: (b) => {
          const rec = customs.get(b.id, scope);
          return { trackingNos: rec ? (rec.trackingNos || []) : [], batchNo: rec ? rec.batchNo : null };
        }
      });
    }
    if (req.method === 'POST' && p === '/api/customs/declare') {
      return doWrite(req, res, url, {
        contractId: 'customs.declare',
        handler: (b) => customs.submitExternal(b.id, scope),
        refOf: (r) => (r.batch ? r.batch.id : null),
        eventPayload: (b) => {
          const rec = customs.get(b.id, scope);
          return { batchNo: rec ? rec.batchNo : null, trackingNos: rec ? (rec.trackingNos || []) : [] };
        }
      });
    }
    if (req.method === 'POST' && p === '/api/customs/retry') {
      return doWrite(req, res, url, {
        contractId: 'customs.retry',
        handler: (b) => customs.retryExternal(b.id, scope),
        refOf: (r) => (r.batch ? r.batch.id : null),
        eventPayload: (b) => ({ batchId: b.id })
      });
    }
    if (req.method === 'POST' && p === '/api/customs/receipt') {
      return doWrite(req, res, url, {
        contractId: 'customs.receipt',
        handler: (b) => customs.recordOfficialReceipt(b.id, b, scope),
        refOf: (r) => (r.batch ? r.batch.id : null),
        contextTitle: (b) => '录入报关官方回执：' + (b.receiptNo || ''),
        contextWhy: (b) => '收到报关行/单一窗口官方回执后录入（状态：' + (b.status || '') + '；回执号：' + (b.receiptNo || '') + '）',
        contextImpact: (b) => '仅推进该报关批次的官方回执记录与申报/放行状态，不修改其他租户或外部系统'
      });
    }
    if (req.method === 'GET' && p === '/api/customs/adapter') {
      return send(res, 200, customs.adapterStatus());
    }
    if (req.method === 'GET' && p === '/api/customs/channel') {
      const sa = auth.requireSuperAdmin(getToken(req));
      if (!sa.ok) return send(res, 403, { ok: false, code: 'FORBIDDEN', msg: '只有平台负责人可以查看平台报关通道配置' });
      return send(res, 200, { ok: true, config: customsChannelConfig.getMasked(), adapter: customs.adapterStatus() });
    }
    if (req.method === 'POST' && p === '/api/customs/channel') {
      return doWrite(req, res, url, {
        contractId: 'customs.channel.save', superAdmin: true,
        handler: (b) => {
          const sa = auth.requireSuperAdmin(getToken(req));
          const r = customsChannelConfig.save(b, { actor: (sa.ok && sa.session && sa.session.username) || 'platform' });
          return r.ok ? Object.assign({}, r, { adapter: customs.adapterStatus() }) : r;
        },
        contextTitle: () => '配置平台级报关 / 单一窗口授权通道',
        contextWhy: () => '平台负责人保存实际申报主体授权的 9610 通道模式、签名服务与访问令牌；平台只做系统集成与授权对接，不作为收发货人、报关企业或申报主体',
        contextImpact: () => '影响全平台商家的外部授权申报通道配置；不改变任何商家的货权、报关批次归属或实际申报主体'
      });
    }
    if (req.method === 'GET' && p === '/api/customs/ceb603') {
      const out = customs.exportCeb603(url.searchParams.get('id') || '', scope);
      return send(res, out.ok ? 200 : statusFor(out), out);
    }
    if (req.method === 'POST' && p === '/api/customs/receipt-import') {
      return doWrite(req, res, url, {
        contractId: 'customs.receiptImport',
        handler: (b) => customs.importOfficialReceipt(b.id, b.raw, scope),
        refOf: (r) => (r && r.batch ? r.batch.id : null),
        contextTitle: (b) => '导入 CEB604 官方回执',
        contextWhy: () => '导入报关行或单一窗口返回的 CEB604 回执，按回执状态推进当前商家的报关批次',
        contextImpact: () => '仅更新该报关批次与当前商家提交记录，不伪造官方回执或修改其他商家数据'
      });
    }
    if (req.method === 'GET' && p === '/api/customs/summary-declaration') {
      const out = customs.summaryGroups(scope, { month: url.searchParams.get('month') || '' });
      return send(res, out.ok ? 200 : statusFor(out), out);
    }
    if (req.method === 'GET' && p === '/api/customs/guide') {
      return send(res, 200, { ok: true, guide: platformServiceCatalog.SINGLE_WINDOW, adapter: customs.adapterStatus() });
    }
    if (req.method === 'GET' && p === '/api/customs/manifest') {
      const out = customs.generateManifest(url.searchParams.get('id') || url.searchParams.get('batchNo'), scope);
      return send(res, out.ok ? 200 : statusFor(out), out);
    }
    if (req.method === 'GET' && p === '/api/customs/list') {
      return sendList(res, url, 'batches', customs.list(scope), req);
    }
    if (req.method === 'GET' && p === '/api/customs/summary') {
      return send(res, 200, customs.summarize(scope));
    }
    if (req.method === 'GET' && p === '/api/customs/hsref') {
      const rp = rulepacks.packForOwner(me);
      const ref = rulepacks.hsRefFor(rp.pack);
      return send(res, 200, {
        ok: true, hsRef: ref.items, packId: ref.packId, verified: ref.verified, note: ref.note
      });
    }

    // ============================================================
    // ③ 物流对接中台
    // ============================================================
    if (req.method === 'POST' && p === '/api/logistics/quote') {
      const b = await readBody(req);
      return send(res, 200, logistics.quote(b));
    }
    if (req.method === 'POST' && p === '/api/logistics/add') {
      return doWrite(req, res, url, {
        contractId: 'logistics.add',
        handler: (b) => logistics.addShipment(semantic.normalize('shipment', b), ctxBase.owner),
        refOf: (r) => (r.shipment ? r.shipment.id : null)
      });
    }
    if (req.method === 'POST' && p === '/api/logistics/update') {
      return doWrite(req, res, url, {
        contractId: 'logistics.update',
        handler: (b) => logistics.update(b.id, semantic.normalize('shipment', b), scope)
      });
    }
    if (req.method === 'POST' && p === '/api/logistics/track') {
      return doWrite(req, res, url, {
        contractId: 'logistics.track',
        handler: (b) => logistics.track(b.id, b, scope)
      });
    }
    if (req.method === 'POST' && p === '/api/logistics/remove') {
      return doWrite(req, res, url, {
        contractId: 'logistics.remove',
        handler: (b) => logistics.remove(b.id, scope)
      });
    }
    if (req.method === 'GET' && p === '/api/logistics/list') {
      return sendList(res, url, 'shipments', logistics.list(scope), req);
    }
    if (req.method === 'GET' && p === '/api/logistics/summary') {
      return send(res, 200, logistics.summarize(scope));
    }
    if (req.method === 'GET' && p === '/api/logistics/ratecard') {
      const meta = logistics.getRateMeta();
      return send(res, 200, {
        ok: true, rateCard: logistics.getRateCard(), placeholder: logistics.isPlaceholderRate(),
        verified: meta.verified, source: meta.source, note: meta.note
      });
    }
    if (req.method === 'GET' && p === '/api/logistics/ratecard/template') {
      return send(res, 200, { ok: true, template: logistics.RATE_TEMPLATE, spec: logistics.RATE_TEMPLATE_SPEC });
    }
    if (req.method === 'POST' && p === '/api/logistics/ratecard/import') {
      return doWrite(req, res, url, {
        contractId: 'logistics.ratecard.import', superAdmin: true,
        handler: (b) => {
          if (typeof b.csv === 'string' && b.csv.trim()) return logistics.importRateCardCsv(b.csv);
          if (b.rateCard && typeof b.rateCard === 'object') {
            if (isExampleRateCardObject(b.rateCard))
              return { ok: false, code: 'EXAMPLE_TEMPLATE', msg: '该费率卡对象全部来自示例模板，已拒绝写入' };
            const okk = logistics.setRateCard(b.rateCard, { source: 'manual-object-import' });
            const meta = logistics.getRateMeta();
            return { ok: okk, rateCard: logistics.getRateCard(), placeholder: false, verified: false, source: meta.source, note: meta.note };
          }
          return { ok: false, code: 'INVALID', msg: '需提供 csv 文本或 rateCard 对象' };
        }
      });
    }
    if (req.method === 'POST' && p === '/api/logistics/ratecard') {
      return doWrite(req, res, url, {
        contractId: 'logistics.ratecard.set', superAdmin: true,
        handler: (b) => {
          if (b.rateCard && isExampleRateCardObject(b.rateCard))
            return { ok: false, code: 'EXAMPLE_TEMPLATE', msg: '该费率卡对象全部来自示例模板，已拒绝写入' };
          const okk = logistics.setRateCard(b.rateCard, { source: 'manual-object-import' });
          const meta = logistics.getRateMeta();
          return { ok: okk, rateCard: logistics.getRateCard(), placeholder: false, verified: false, source: meta.source, note: meta.note };
        }
      });
    }
    // ---- 平台级货代物流通道（当前：云途；全部入驻商家共享，凭证仅平台负责人可管理） ----
    if (req.method === 'GET' && p === '/api/logistics/yunexpress/credentials') {
      const sa = auth.requireSuperAdmin(getToken(req));
      const m = carrierIntegrations.getMasked('yunexpress');
      if (sa.ok) return send(res, 200, m);
      return send(res, 200, {
        ok: true, providerId: 'yunexpress', providerName: '云途物流', platformManaged: true,
        configured: !!m.configured, verified: !!m.verified, environment: m.environment || '',
        note: m.configured && m.verified
          ? '云途官方物流由平台统一开通并已通过验证，全部入驻商家可直接使用；商家无需填写或查看平台凭证。'
          : (m.configured
            ? '平台已填写云途物流通道凭证，但尚未完成通道验证；请联系平台负责人验证后再使用。'
            : '平台尚未开通云途官方物流，请联系平台负责人配置。')
      });
    }
    if (req.method === 'GET' && p === '/api/admin/carriers') {
      const sa = auth.requireSuperAdmin(getToken(req));
      if (!sa.ok) return send(res, 403, { ok: false, code: 'FORBIDDEN', msg: '只有平台负责人可以查看平台物流通道配置' });
      return send(res, 200, carrierIntegrations.listMasked());
    }
    if (req.method === 'GET' && p === '/api/admin/services/overview') {
      const sa = auth.requireSuperAdmin(getToken(req));
      if (!sa.ok) return send(res, 403, { ok: false, code: 'FORBIDDEN', msg: '只有平台负责人可以查看平台服务总览' });
      const cusAll = customs.list('*');
      const cusByStatus = { draft: 0, submitted: 0, released: 0 };
      for (const b of cusAll) { const st = String((b && b.status) || 'draft'); if (cusByStatus[st] === undefined) cusByStatus[st] = 0; cusByStatus[st]++; }
      const carriers = carrierIntegrations.listMasked();
      return send(res, 200, {
        ok: true, updatedAt: platformServiceCatalog.UPDATED_AT,
        logistics: { providers: carriers.providers || [] },
        pingpong: {
          stats: pingpongInStore.platformStats(),
          services: platformServiceCatalog.PINGPONG.services,
          reconciliation: platformServiceCatalog.PINGPONG.reconciliation,
          officialLinks: platformServiceCatalog.PINGPONG.officialLinks,
          summary: platformServiceCatalog.PINGPONG.summary,
          sftpStatus: require('./pingpong-sftp').status(process.env),
          note: '终端收款凭证由各商家自行加密保存，平台只查看汇总数量与状态；SFTP 对账服务需先向 PingPong 申请开通。'
        },
        customs: {
          adapter: customs.adapterStatus(),
          channel: customsChannelConfig.getMasked(),
          stats: { batches: cusAll.length, byStatus: cusByStatus, attempts: cusAll.reduce((n, b) => n + (Array.isArray(b.declarationAttempts) ? b.declarationAttempts.length : 0), 0) },
          guide: platformServiceCatalog.SINGLE_WINDOW,
          note: '9610 报关批次按商家隔离；平台只查看汇总数量与申报通道状态，不展示其他敏感资料。'
        }
      });
    }
    if (req.method === 'POST' && p === '/api/logistics/yunexpress/credentials') {
      return doWrite(req, res, url, {
        contractId: 'logistics.yunexpress.credentials', superAdmin: true,
        handler: (b) => {
          const sa = auth.requireSuperAdmin(getToken(req));
          const r = carrierIntegrations.save('yunexpress', b, { actor: (sa.ok && sa.session && sa.session.username) || 'platform' });
          if (r.ok) yunexpressApi.clearTokenCache();
          return r;
        },
        contextTitle: () => '配置平台级云途物流通道',
        contextWhy: () => '平台负责人统一配置云途开放平台 environment / appId / appSecret / sourceKey 与默认发件人，为全部入驻商家提供物流服务',
        contextImpact: () => '影响全平台商家的云途官方物流通道；不修改任何商家的历史运单和本地数据归属'
      });
    }
    if (req.method === 'POST' && p === '/api/logistics/yunexpress/verify') {
      const sa = auth.requireSuperAdmin(getToken(req));
      if (!sa.ok) return send(res, 403, { ok: false, code: 'FORBIDDEN', msg: '只有平台负责人可以验证平台级云途物流通道' });
      const r = await yunexpressApi.verifyAccount({ actor: (sa.ok && sa.session && sa.session.username) || 'platform' });
      return send(res, r.ok ? 200 : statusFor(r), r);
    }
    if (req.method === 'POST' && p === '/api/logistics/yunexpress/products') {
      const b = await readBody(req);
      const r = await yunexpressApi.listProducts(ctxBase.owner, b);
      return send(res, r.ok ? 200 : statusFor(r), r);
    }
    if (req.method === 'POST' && p === '/api/logistics/yunexpress/price') {
      const b = await readBody(req);
      const r = await yunexpressApi.trialFreight(ctxBase.owner, b);
      return send(res, r.ok ? 200 : statusFor(r), r);
    }
    if (req.method === 'POST' && p === '/api/logistics/yunexpress/order') {
      return doWrite(req, res, url, {
        contractId: 'logistics.yunexpress.create',
        handler: async (b) => {
          const r = await yunexpressApi.createOrder(ctxBase.owner, b);
          return r;
        },
        refOf: (r) => (r && (r.waybillNumber || (r.shipment && r.shipment.id) || null)),
        contextTitle: (b) => '云途官方下单：' + (b && b.product_code ? b.product_code : ''),
        contextWhy: (b) => '商家向云途官方提交单票寄件预报（' + (b && b.customer_order_number ? b.customer_order_number : '未填客户单号') + '）',
        contextImpact: () => '在云途官方创建真实运单并把官方回执写入当前商家的本地运单记录'
      });
    }
    if (req.method === 'POST' && p === '/api/logistics/yunexpress/order-info') {
      const b = await readBody(req);
      const r = await yunexpressApi.getOrderInfo(ctxBase.owner, b);
      return send(res, r.ok ? 200 : statusFor(r), r);
    }
    if (req.method === 'POST' && p === '/api/logistics/yunexpress/label') {
      const b = await readBody(req);
      const r = await yunexpressApi.getLabel(ctxBase.owner, b);
      return send(res, r.ok ? 200 : statusFor(r), r);
    }
    if (req.method === 'POST' && p === '/api/logistics/yunexpress/cancel') {
      return doWrite(req, res, url, {
        contractId: 'logistics.yunexpress.cancel',
        handler: (b) => yunexpressApi.cancelOrder(ctxBase.owner, b),
        refOf: (r) => (r && r.waybillNumber ? r.waybillNumber : null),
        contextTitle: (b) => '云途撤销运单：' + (b && b.waybill_number ? b.waybill_number : ''),
        contextWhy: () => '商家向云途官方申请撤销未完成运单并同步本地状态',
        contextImpact: () => '影响该运单在云途官方的状态；本地仅同步当前商家的运单记录'
      });
    }
    if (req.method === 'POST' && p === '/api/logistics/yunexpress/track') {
      return doWrite(req, res, url, {
        contractId: 'logistics.yunexpress.track',
        handler: (b) => yunexpressApi.queryTracking(ctxBase.owner, { order_number: b.order_number }, { full: !!b.full }),
        refOf: (r) => (r && r.orderNumber ? r.orderNumber : null)
      });
    }
    if (req.method === 'POST' && p === '/api/logistics/yunexpress/subscribe/order') {
      return doWrite(req, res, url, {
        contractId: 'logistics.yunexpress.subscribeOrder',
        handler: (b) => yunexpressApi.subscribeOrder(ctxBase.owner, b),
        refOf: (r) => (r && r.accepted && r.accepted.length ? r.accepted[0] : null),
        contextTitle: (b) => '云途运单轨迹订阅：' + ((b && b.waybill_numbers && b.waybill_numbers.length) || 0) + ' 个',
        contextWhy: () => '商家按运单号向云途官方订阅轨迹',
        contextImpact: () => '在云途官方账户下登记运单轨迹订阅关系'
      });
    }
    if (req.method === 'POST' && p === '/api/logistics/yunexpress/unsubscribe/order') {
      return doWrite(req, res, url, {
        contractId: 'logistics.yunexpress.unsubscribeOrder',
        handler: (b) => yunexpressApi.unsubscribeOrder(ctxBase.owner, b),
        refOf: (r) => (r && r.removed && r.removed.length ? r.removed[0] : null),
        contextTitle: (b) => '云途取消运单轨迹订阅：' + ((b && b.waybill_numbers && b.waybill_numbers.length) || 0) + ' 个',
        contextWhy: () => '商家按运单号取消云途官方轨迹订阅',
        contextImpact: () => '在云途官方账户下取消对应运单的轨迹订阅关系'
      });
    }
    if (req.method === 'POST' && p === '/api/logistics/yunexpress/subscription/order') {
      const b = await readBody(req);
      const r = await yunexpressApi.getOrderSubscription(ctxBase.owner, b);
      return send(res, r.ok ? 200 : statusFor(r), r);
    }
    if (req.method === 'POST' && p === '/api/logistics/yunexpress/subscribe/shipping') {
      return doWrite(req, res, url, {
        contractId: 'logistics.yunexpress.subscribeShipping',
        handler: (b) => yunexpressApi.subscribeShipping(ctxBase.owner, b),
        refOf: (r) => (r && r.accepted && r.accepted[0] ? r.accepted[0].product_code : null),
        contextTitle: (b) => '云途物流产品轨迹订阅：' + ((b && b.subscribe_products && b.subscribe_products.length) || 0) + ' 个',
        contextWhy: () => '商家按物流产品向云途官方订阅轨迹',
        contextImpact: () => '在云途官方账户下登记物流产品轨迹订阅关系'
      });
    }
    if (req.method === 'POST' && p === '/api/logistics/yunexpress/unsubscribe/shipping') {
      return doWrite(req, res, url, {
        contractId: 'logistics.yunexpress.unsubscribeShipping',
        handler: (b) => yunexpressApi.unsubscribeShipping(ctxBase.owner, b),
        refOf: (r) => (r && r.removed && r.removed[0] ? r.removed[0].product_code : null),
        contextTitle: (b) => '云途取消物流产品轨迹订阅：' + ((b && b.subscribe_products && b.subscribe_products.length) || 0) + ' 个',
        contextWhy: () => '商家按物流产品取消云途官方轨迹订阅',
        contextImpact: () => '在云途官方账户下取消对应物流产品的轨迹订阅关系'
      });
    }
    if (req.method === 'POST' && p === '/api/logistics/yunexpress/subscription/shipping') {
      const b = await readBody(req);
      const r = await yunexpressApi.getShippingSubscription(ctxBase.owner, b);
      return send(res, r.ok ? 200 : statusFor(r), r);
    }

    // ============================================================
    // ④ 变更上下文（PR 上下文）
    // ============================================================
    if (req.method === 'GET' && p === '/api/changes') {
      return sendList(res, url, 'changes', changes.list(scope), req);
    }
    if (req.method === 'POST' && p === '/api/changes') {
      return doWrite(req, res, url, {
        contractId: 'change.create',
        handler: (b) => changes.create(b, ctxBase.owner),
        refOf: (r) => (r.change ? r.change.id : null)
      });
    }
    if (req.method === 'GET' && p === '/api/changes/trace') {
      const id = url.searchParams.get('id');
      const r = changes.trace(id, scope);
      return send(res, r && r.ok ? 200 : 404, r && r.ok ? r : { ok: false, code: 'NOT_FOUND', msg: '变更上下文不存在或无权查看' });
    }
    if (req.method === 'GET' && p === '/api/changes/lookup') {
      const ref = url.searchParams.get('ref');
      const r = changes.contextOf(ref, scope);
      // 历史缺陷：此处漏传 HTTP 状态码，把响应体当成状态码 → writeHead 抛
      // "Invalid status code" → 该端点 100% 返回 500（因从未被测试覆盖而未被发现）。
      return send(res, r ? 200 : 404,
        r ? { ok: true, ...r } : { ok: false, code: 'NOT_FOUND', msg: '该记录未绑定变更上下文' });
    }

    // ============================================================
    // ⑤ 培训 / 客服
    // ============================================================
    if (req.method === 'GET' && p === '/api/support/search') {
      return send(res, 200, support.search(url.searchParams.get('q') || '', { cat: url.searchParams.get('cat') || null }));
    }
    if (req.method === 'GET' && p === '/api/support/article') {
      const r = support.get(url.searchParams.get('id'));
      return send(res, r.ok ? 200 : 404, r);
    }
    if (req.method === 'GET' && p === '/api/support/categories') {
      return send(res, 200, support.categories());
    }
    if (req.method === 'GET' && p === '/api/support/scripts') {
      return send(res, 200, support.scriptCatalog());
    }
    if (req.method === 'GET' && p === '/api/support/script') {
      const code = url.searchParams.get('code');
      const vars = {};
      for (const [k, v] of url.searchParams) if (k !== 'code') vars[k] = v;
      const r = support.script(code, vars);
      return send(res, r.ok ? 200 : 404, r);
    }
    if (req.method === 'GET' && p === '/api/support/list') {
      return send(res, 200, support.list(url.searchParams.get('cat') || null));
    }

    // ============================================================
    // ⑥ 上中下游生态
    // ============================================================
    if (req.method === 'GET' && p === '/api/nodes/graph') {
      return send(res, 200, nodes.graph(scope));
    }
    if (req.method === 'GET' && p === '/api/nodes/supply') {
      return sendList(res, url, 'supply', nodes.listSupply(scope), req);
    }
    if (req.method === 'POST' && p === '/api/nodes/supply/add') {
      return doWrite(req, res, url, {
        contractId: 'supply.add',
        handler: (b) => nodes.addSupply(b, ctxBase.owner),
        refOf: (r) => (r.supply ? r.supply.id : null)
      });
    }
    if (req.method === 'POST' && p === '/api/nodes/order/update') {
      return doWrite(req, res, url, {
        contractId: 'order.update',
        handler: (b) => nodes.updateOrder(b.orderNo, b, ctxBase.owner),
        refOf: (r) => (r.order ? r.order.orderNo : null)
      });
    }
    if (req.method === 'GET' && p === '/api/nodes/orders') {
      return sendList(res, url, 'orders', nodes.listOrders(scope), req);
    }
    if (req.method === 'POST' && p === '/api/nodes/order') {
      return doWrite(req, res, url, {
        contractId: 'order.create',
        handler: async (b) => {
          const rec = nodes.addOrder(b, ctxBase.owner);
          if (!rec.ok) return rec;
          // 下游成交 → 自动触发 RPA 履约（结算/报关/物流真实落库）
          const job = await rpa.run('fulfillment.order', {
            orderNo: rec.order.orderNo,
            listingId: b.listingId || '',
            supplyId: b.supplyId || '',
            qty: rec.order.qty,
            amountUsd: rec.order.amountUsd,
            currency: rec.order.currency,
            platform: rec.order.platform,
            destCountry: rec.order.destCountry,
            buyerName: rec.order.buyerName,
            fxRate: b.fxRate,
            platformFee: b.platformFee,
            providerFee: b.providerFee,
            carrier: b.carrier,
            service: b.service,
            weightKg: b.weightKg
          }, ctxBase);
          return {
            ok: true,
            order: rec.order,
            rpa: { ok: job.ok, id: job.job ? job.job.id : null, status: job.job ? job.job.status : 'failed', msg: job.msg, steps: job.job ? job.job.steps : [] }
          };
        },
        refOf: (r) => (r.order ? r.order.id : null)
      });
    }

    // ============================================================
    // ⑦ RPA 自动化
    // ============================================================
    if (req.method === 'GET' && p === '/api/rpa/types') {
      return send(res, 200, rpa.types());
    }
    if (req.method === 'GET' && p === '/api/rpa/jobs') {
      return sendList(res, url, 'jobs', rpa.list(scope), req);
    }
    if (req.method === 'GET' && p === '/api/rpa/summary') {
      return send(res, 200, rpa.summarize(scope));
    }
    if (req.method === 'GET' && p === '/api/rpa/job') {
      const j = rpa.get(url.searchParams.get('id'), scope);
      return send(res, j ? 200 : 404, j ? { ok: true, job: j } : { ok: false, code: 'NOT_FOUND', msg: '作业不存在' });
    }
    if (req.method === 'POST' && p === '/api/rpa/run') {
      return doWrite(req, res, url, {
        contractId: 'rpa.run',
        handler: (b) => rpa.run(b.type, b.input || {}, Object.assign({}, ctxBase, { changeContextId: b.changeContextId || null })),
        refOf: (r) => (r.job ? r.job.id : null)
      });
    }

    // ============================================================
    // ⑧ AI 增强层
    // ============================================================
    if (req.method === 'GET' && p === '/api/ai/status') {
      const keyCfg = await aiKey.resolveAiKey(ctxBase.owner);
      return send(res, 200, { ok: true, status: ai.providerStatus(keyCfg), key_required: !keyCfg, runs: ai.listRuns(scope) });
    }
    if (req.method === 'POST' && p === '/api/ai/enhance') {
      return doWrite(req, res, url, {
        contractId: 'ai.enhance',
        handler: async (b) => {
          let L = b.listing || null;
          if (b.listingId) {
            L = listing.get(b.listingId, scope);
            if (!L) return { ok: false, code: 'NOT_FOUND', msg: 'Listing 不存在' };
          }
          if (!L) return { ok: false, code: 'INVALID', msg: '需提供 listingId 或 listing' };
          const locale = languagePolicy.normalizeLocale(b.locale, 'en');
          if (!locale) return { ok: false, code: 'LANGUAGE_UNSUPPORTED', msg: '仅支持联合国六种官方语言：阿拉伯语、中文、英语、法语、俄语、西班牙语' };
          b.locale = locale;
          const qCheck = quotaCore.assertTextQuota(ctxBase.owner);
          if (!qCheck.ok) return qCheck;
          const keyCfg = await aiKey.resolveAiKey(ctxBase.owner);
          const r = await ai.enhance({
            listing: L, locale: b.locale, tone: b.tone, html: b.html, url: b.url,
            keyCfg: keyCfg,
            pack: rulepacks.packForOwner(ctxBase.owner).pack
          });
          if (!r.ok) return r;
          if (r.aiVerified) quotaCore.recordTextUsage(ctxBase.owner, r.usage);
          const run = ai.recordRun({
            owner: ctxBase.owner, actor: ctxBase.actor,
            listingId: b.listingId || null,
            provider: r.provider, aiVerified: r.aiVerified, model: r.model,
            usage: r.usage, costCny: r.costCny,
            seoScore: r.verification.seo.score,
            changed: r.changed,
            rejected: r.aiRejected || null
          });
          if (r.aiVerified) {
            usageClient.reportUsage({
              owner: ctxBase.owner, system: ssoAppKeyOf(req), kind: 'llm',
              provider: r.provider, model: r.model,
              units: { tokensIn: (r.usage || {}).promptTokens, tokensOut: (r.usage || {}).completionTokens },
              costCny: r.costCny, ref: run.id
            });
          }
          return Object.assign({}, r, { runId: run.id });
        },
        refOf: (r) => (r.runId || null)
      });
    }
    if (req.method === 'GET' && p === '/api/image-ai/status') {
      const st = await imageAi.status(ctxBase.owner);
      return send(res, 200, Object.assign({ ok: true }, st, { runs: imageAi.listRuns(ctxBase.owner).slice(0, 10) }));
    }
    if (req.method === 'POST' && p === '/api/image-ai/generate') {
      return doWrite(req, res, url, {
        contractId: 'image.generate',
        handler: async (b) => {
          if (ctxBase.dataRole === 'viewer') return { ok: false, code: 'FORBIDDEN', msg: '只读成员不能生成图片' };
          const qCheck = quotaCore.assertImageQuota(ctxBase.owner, Math.max(1, Math.min(4, Number(b.n) || 1)));
          if (!qCheck.ok) return qCheck;
          const out = await imageAi.generate(b, { owner: ctxBase.owner });
          if (out && out.ok) quotaCore.recordImageUsage(ctxBase.owner, (out.images && out.images.length) || 1);
          return Object.assign({}, out, { quota: quotaCore.summary(ctxBase.owner) });
        }
      });
    }

    // ============================================================
    // 内容工场：商品和文章只生成候选稿，不写入店铺。
    // ============================================================
    if (req.method === 'POST' && p === '/api/copy/generate') {
      if (ctxBase.dataRole === 'viewer') return send(res, 403, { ok: false, code: 'FORBIDDEN' });
      const b = await readBody(req);
      const locale = languagePolicy.normalizeLocale(b.locale, 'en');
      if (!locale) return send(res, 400, { ok: false, code: 'LANGUAGE_UNSUPPORTED', msg: '仅支持联合国六种官方语言：阿拉伯语、中文、英语、法语、俄语、西班牙语' });
      b.locale = locale;
      const keyCfg = b.field === 'category' ? null : await aiKey.resolveAiKey(ctxBase.owner);
      const photo = b.type === 'product' && b.field === 'photo_bundle';
      if (photo && locale !== 'en') return send(res, 400, { ok: false, code: 'LANGUAGE_UNSUPPORTED', msg: '原图识图建品当前只支持英语（属联合国六种官方语言之一）' });
      if (b.field !== 'category') {
        const qCheck = quotaCore.assertTextQuota(ctxBase.owner);
        if (!qCheck.ok) return send(res, 429, qCheck);
      }
      const rr = photo ? await photoWorkflow.generate({
        owner: ctxBase.owner, keyCfg, pack: rulepacks.packForOwner(ctxBase.owner).pack,
        source: b.source || {}, photos: b.photos, consent: b.consent, storeId: b.storeId, locale
      }) : await copyEngine.generate({
        owner: ctxBase.owner,
        pack: rulepacks.packForOwner(ctxBase.owner).pack,
        type: b.type,
        field: b.field,
        mode: b.mode,
        source: b.source || {},
        tone: b.tone,
        locale: b.locale,
        pageType: b.pageType,
        targetPrompt: b.targetPrompt,
        keyCfg,
      });
      try {
        obs.log(rr.ok ? 'info' : 'warn', 'copy.generate', {
          owner: ctxBase.owner, type: b.type, field: b.field, mode: b.mode,
          ok: rr.ok, code: rr.code || null, aiVerified: rr.aiVerified === true,
        });
      } catch (e) { /* 留痕失败不影响结果 */ }
      if (rr.aiVerified || (photo && rr.usage)) {
        try {
          quotaCore.recordTextUsage(ctxBase.owner, rr.usage);
          if (photo) ai.recordRun({ owner: ctxBase.owner, actor: ctxBase.actor, provider: rr.provider,
            model: rr.model, aiVerified: rr.aiVerified === true, usage: rr.usage, costCny: rr.costCny,
            kind: 'photo_bundle', rejected: rr.ok ? null : rr.code });
          usageClient.reportUsage({
            owner: ctxBase.owner, system: ssoAppKeyOf(req), kind: 'llm',
            provider: rr.provider, model: rr.model,
            units: { tokensIn: (rr.usage || {}).promptTokens, tokensOut: (rr.usage || {}).completionTokens },
            costCny: rr.costCny, ref: 'copy-' + Date.now().toString(36),
          });
        } catch (e) { /* 上报失败不影响写作结果 */ }
      }
      const codeMap = { INVALID: 400, CONFIRM_REQUIRED: 409, EXISTS: 409, SHOPIFY_STORE_REQUIRED: 409, TYPE_UNSUPPORTED: 400, FIELD_UNSUPPORTED: 400, MODE_UNSUPPORTED: 400, EXISTING_REQUIRED: 400,
        SOURCE_REQUIRED: 400, VISUAL_REQUIRED: 400, QUESTION_REQUIRED: 400, KEY_REQUIRED: 409, REDLINE_BLOCKED: 422 };
      return send(res, rr.ok ? 200 : (codeMap[rr.code] || 502), rr);
    }

    // ============================================================
    if (req.method === 'GET' && p === '/api/copy/drafts') {
      return send(res, 200, { ok: true, drafts: copyDrafts.list(ctxBase.owner) });
    }
    if (req.method === 'POST' && p === '/api/copy/drafts') {
      if (ctxBase.dataRole === 'viewer') return send(res, 403, { ok: false, code: 'FORBIDDEN' });
      const b = await readBody(req);
      const out = copyDrafts.save(ctxBase.owner, b.type, b.draft);
      return send(res, out.ok ? 200 : (out.code === 'TOO_LARGE' ? 413 : 400), out);
    }
    if (req.method === 'POST' && p === '/api/copy/push-draft') {
      if (ctxBase.dataRole === 'viewer') return send(res, 403, { ok: false, code: 'FORBIDDEN' });
      const b = await readBody(req);
      let shopDomain;
      try { shopDomain = shopifyCore.normalizeShopDomain(b.shop || ''); }
      catch (e) { return send(res, 400, { ok: false, code: e.code || 'INVALID_SHOP_DOMAIN', msg: '请填写店铺域名，例如 xxx.myshopify.com' }); }
      try {
        if (embeddedSession && (shopDomain !== embeddedSession.shopifyShop || !['product', 'article'].includes(b.type))) {
          return send(res, 403, { ok: false, code: 'FORBIDDEN' });
        }
        const out = await shopifyDraftPush.pushDraft({ owner: ctxBase.owner, shopDomain, type: b.type, fields: b.fields || {}, embedded: !!embeddedSession, photo: embeddedSession ? b.photo : undefined });
        try { obs.log(out.ok ? 'info' : 'warn', 'copy.push_draft', { owner: ctxBase.owner, type: b.type, ok: out.ok, code: out.code || null, id: out.id || null }); } catch (e) { /* 留痕失败不影响结果 */ }
        const codeMap = { TYPE_UNSUPPORTED: 400, TITLE_REQUIRED: 400, CONTENT_REQUIRED: 400, COLLECTION_HANDLE_REQUIRED: 400, COLLECTION_NOT_FOUND: 404, LANGUAGE_UNSUPPORTED: 400, SHOPIFY_USER_ERROR: 422, SHOPIFY_GRAPHQL_FAILED: 502, BLOG_NOT_FOUND: 409, REDLINE_BLOCKED: 422 };
        return send(res, out.ok ? 200 : (codeMap[out.code] || 409), out);
      } catch (e) {
        const m = String((e && e.message) || '');
        const msg = /门户/.test(m)
          ? '这个账号在门户里还没有这家店的 Shopify 凭证，或凭证还没通过验证。请先到门户「收款与店铺凭证」配置。'
          : '推送失败：' + (m.slice(0, 200) || '请稍后重试');
        return send(res, 409, { ok: false, code: 'SHOPIFY_NOT_READY', msg });
      }
    }

    // ============================================================
    // 批量内容 / SEO 草稿工作区
    // ============================================================
    if (req.method === 'GET' && p === '/api/content/batch') {
      const pack = rulepacks.packForOwner(ctxBase.owner).pack;
      const out = contentBatch.list(ctxBase.owner, pack);
      return send(res, out.ok ? 200 : 400, out);
    }
    if (req.method === 'POST' && p === '/api/content/batch/import') {
      return doWrite(req, res, url, {
        contractId: 'content.batch.import',
        handler: (b) => contentBatch.importListings(ctxBase.owner, b, rulepacks.packForOwner(ctxBase.owner).pack),
        refOf: () => null
      });
    }
    if (req.method === 'POST' && p === '/api/content/batch/save') {
      return doWrite(req, res, url, {
        contractId: 'content.batch.save',
        handler: (b) => contentBatch.save(ctxBase.owner, b, rulepacks.packForOwner(ctxBase.owner).pack),
        refOf: () => null
      });
    }
    if (req.method === 'POST' && p === '/api/content/batch/generate') {
      return doWrite(req, res, url, {
        contractId: 'content.batch.generate',
        handler: async (b) => {
          const qCheck = quotaCore.assertTextQuota(ctxBase.owner);
          if (!qCheck.ok) return qCheck;
          const pack = rulepacks.packForOwner(ctxBase.owner).pack;
          let keyCfg = null;
          try { keyCfg = await aiKey.resolveAiKey(ctxBase.owner); } catch (e) { keyCfg = null; }
          const out = await contentBatch.generate(ctxBase.owner, b, {
            generate: (spec) => copyEngine.generate(Object.assign({}, spec, { keyCfg }))
          }, pack);
          if (out && out.ok) {
            for (const row of (out.results || [])) {
              if (!row || !row.ok || !row.aiVerified) continue;
              try {
                quotaCore.recordTextUsage(ctxBase.owner, row.usage);
                usageClient.reportUsage({
                  owner: ctxBase.owner, system: ssoAppKeyOf(req), kind: 'llm',
                  provider: row.provider || 'ai', model: row.model || '',
                  units: { tokensIn: (row.usage || {}).promptTokens, tokensOut: (row.usage || {}).completionTokens },
                  costCny: row.costCny == null ? null : row.costCny, ref: row.itemId || null
                });
              } catch (e) { /* 用量上报失败不影响草稿结果 */ }
            }
            try { obs.log('info', 'content.batch.generate', { owner: ctxBase.owner, changed: out.changed || 0, fields: (out.results || []).length }); } catch (e) { /* 留痕失败不影响结果 */ }
          }
          return out;
        },
        refOf: () => null
      });
    }
    if (req.method === 'POST' && p === '/api/content/batch/push') {
      return doWrite(req, res, url, {
        contractId: 'content.batch.push',
        handler: async (b) => {
          const pack = rulepacks.packForOwner(ctxBase.owner).pack;
          const templates = merchantLanding.templates();
          const out = await contentBatch.push(ctxBase.owner, b, {
            pushDraft: shopifyDraftPush.pushDraft,
            saveLanding: merchantLanding.save,
            publishLandingShopify: merchantLanding.publishShopify,
            defaultTemplateSlug: () => (templates[0] && templates[0].slug) || ''
          }, pack);
          if (out && out.ok) {
            try { obs.log('info', 'content.batch.push', { owner: ctxBase.owner, itemId: b.itemId || null, target: b.target || null, reused: out.reused === true }); } catch (e) { /* 留痕失败不影响结果 */ }
          }
          return out;
        },
        refOf: (r) => (r && r.receipt ? r.receipt.receiptRowId : null)
      });
    }

    // ---- 商家自助落地页 ----
    if (req.method === 'GET' && p === '/api/landing/templates') {
      return send(res, 200, { ok: true, templates: merchantLanding.templates() });
    }
    if (req.method === 'GET' && p === '/api/landing/pages') {
      return send(res, 200, { ok: true, pages: merchantLanding.list(ctxBase.owner) });
    }
    const landingContentCheck = (b) => {
      const existing = b && b.id ? merchantLanding.get(ctxBase.owner, b.id) : null;
      const merged = Object.assign({}, existing || {}, b || {});
      const faqText = (Array.isArray(merged.faqs) ? merged.faqs : []).map(f => [f && f.q, f && f.a].filter(Boolean).join(' ')).join(' ');
      const scan = rulepacks.scanText(rulepacks.packForOwner(ctxBase.owner).pack, [merged.brandName, merged.title, merged.subtitle, merged.seoTitle, merged.seoDescription, merged.ctaLabel, faqText].join(' '));
      return { ok: !scan.block, reason: scan.block ? rulepacks.suggestion(rulepacks.packForOwner(ctxBase.owner).pack, scan.hits) : '', hits: scan.hits };
    };
    if (req.method === 'POST' && p === '/api/landing/pages') {
      return doWrite(req, res, url, { contractId: 'landing.save', chainType: 'business', contentCheck: landingContentCheck, handler: (b) => merchantLanding.save(ctxBase.owner, embeddedSession ? { ...b, shopDomain: embeddedSession.shopifyShop } : b), refOf: (r) => (r && r.page ? r.page.id : null) });
    }
    if (req.method === 'POST' && p === '/api/landing/pages/publish-local') {
      return doWrite(req, res, url, {
        contractId: 'landing.publish_local', chainType: 'business',
        contentCheck: (b) => landingContentCheck({ id: String(b.id || '') }),
        handler: (b) => merchantLanding.publishLocal(ctxBase.owner, String(b.id || '')),
        refOf: (r) => (r && r.page ? r.page.id : null)
      });
    }
    if (req.method === 'POST' && p === '/api/landing/pages/remove') {
      return doWrite(req, res, url, { contractId: 'landing.remove', chainType: 'business', handler: (b) => merchantLanding.remove(ctxBase.owner, String(b.id || '')), refOf: () => null });
    }
    if (req.method === 'POST' && p === '/api/landing/pages/publish-shopify') {
      return doWrite(req, res, url, {
        contractId: 'landing.publish_shopify', chainType: 'business',
        contentCheck: (b) => landingContentCheck({ id: String(b.id || '') }),
        handler: (b) => merchantLanding.publishShopify(ctxBase.owner, String(b.id || ''), embeddedSession ? { ...b, shopDomain: embeddedSession.shopifyShop, publish: false } : b),
        refOf: (r) => (r && r.page ? r.page.id : null)
      });
    }

    // ---- 内容分发中心 ----
    if (req.method === 'GET' && p === '/api/distribution/list') {
      const shops = storeCore.list(ctxBase.owner).filter(s => s.platform === 'Shopify' && s.shopifyDomain)
        .map(s => ({ name: s.name, shopDomain: s.shopifyDomain }));
      return send(res, 200, { ok: true, shops, channels: contentDistribution.CHANNELS, distributions: contentDistribution.list(ctxBase.owner) });
    }
    if (req.method === 'POST' && p === '/api/distribution/create') {
      return doWrite(req, res, url, { contractId: 'distribution.create', chainType: 'business', handler: (b) => contentDistribution.create(ctxBase.owner, b), refOf: (r) => (r && r.distribution ? r.distribution.id : null) });
    }
    if (req.method === 'POST' && p === '/api/distribution/update') {
      return doWrite(req, res, url, { contractId: 'distribution.update', chainType: 'business', handler: (b) => contentDistribution.updateVariant(ctxBase.owner, String(b.id || ''), b), refOf: (r) => (r && r.distribution ? r.distribution.id : null) });
    }
    if (req.method === 'POST' && p === '/api/distribution/remove') {
      return doWrite(req, res, url, { contractId: 'distribution.remove', chainType: 'business', handler: (b) => contentDistribution.remove(ctxBase.owner, String(b.id || '')), refOf: () => null });
    }

    // ---- 推荐 Shopify APP 安装状态 ----
    if (req.method === 'GET' && p === '/api/apps/recommendations') {
      const out = appRecommendations.list(ctxBase.owner, url.searchParams.get('shop') || '');
      return send(res, out.ok ? 200 : 400, out);
    }
    if (req.method === 'POST' && p === '/api/apps/recommendations/status') {
      return doWrite(req, res, url, { contractId: 'apps.status', chainType: 'business', handler: (b) => appRecommendations.setStatus(ctxBase.owner, b), refOf: (r) => (r && r.item ? r.item.appId : null) });
    }

    // ---- 内容评分与商品结构化数据预览 ----
    if (req.method === 'POST' && p === '/api/copy/seo-score') {
      const b = await readBody(req);
      return send(res, 200, contentScore.scoreContent(b));
    }
    if (req.method === 'GET' && p === '/api/ai-visibility/engines') {
      return send(res, 200, { ok: true, engines: aiVisibility.AI_ENGINES, boundary: aiVisibility.BASE_BOUNDARY });
    }
    if (req.method === 'GET' && p === '/api/ai-visibility/products') {
      const rows = listing.list(ctxBase.owner).slice(0, 100);
      return send(res, 200, { ok: true, products: rows.map(x => aiVisibility.summarize(x, {})), boundary: aiVisibility.BASE_BOUNDARY });
    }
    if (req.method === 'GET' && p === '/api/ai-visibility/product') {
      const L = listing.get(String(url.searchParams.get('id') || ''), ctxBase.owner);
      if (!L) return send(res, 404, { ok: false, code: 'NOT_FOUND', msg: '商品不存在或不属于当前账号' });
      let derivedUrl = '';
      if (L.storeId) {
        const st = storeCore.get(L.storeId, ctxBase.owner);
        if (st && /^[a-z0-9][a-z0-9-]*.myshopify.com$/i.test(String(st.shopifyDomain || '')) && L.shopifyHandle) {
          derivedUrl = 'https://' + String(st.shopifyDomain).toLowerCase() + '/products/' + encodeURIComponent(String(L.shopifyHandle));
        }
      }
      const out = aiVisibility.buildProductProfile(L, {
        url: url.searchParams.get('url') || derivedUrl, market: url.searchParams.get('market') || '',
        locale: url.searchParams.get('locale') || '', brand: url.searchParams.get('brand') || '', currency: url.searchParams.get('currency') || ''
      });
      return send(res, out.ok ? 200 : 400, out);
    }
    if (req.method === 'GET' && p === '/api/ai-visibility/external/status') {
      return send(res, 200, aiVisibilityMonitor.providerStatus());
    }
    if (req.method === 'GET' && p === '/api/ai-visibility/external/check') {
      const out = await aiVisibilityMonitor.check(url.searchParams.get('provider') || '', {
        query: url.searchParams.get('query') || '', url: url.searchParams.get('url') || ''
      });
      const status = out.ok ? 200 : (['QUERY_REQUIRED','NO_CREDENTIAL','UNKNOWN_PROVIDER'].includes(out.code) ? 400 : 502);
      return send(res, status, out);
    }
    if (req.method === 'GET' && p === '/api/seo/product-schema') {
      const L = listing.get(String(url.searchParams.get('listingId') || ''), ctxBase.owner);
      if (!L) return send(res, 404, { ok: false, code: 'NOT_FOUND', msg: 'Listing 不存在或不属于当前账号' });
      const out = productSchema.buildProductSchema(L, { url: url.searchParams.get('url') || '' });
      return send(res, out.ok ? 200 : 400, out);
    }

    // ⑨ 货代真实报价查询（凭证就绪才真实调用）
    // ============================================================
    if (req.method === 'POST' && p === '/api/logistics/freight/quote') {
      const b = await readBody(req);
      const r = await freightApi.queryQuote(Object.assign({}, b, { owner: ctxBase.owner }));
      return send(res, r.ok ? 200 : statusFor(r), r);
    }

    return send(res, 404, { ok: false, code: 'NOT_FOUND', msg: 'not found: ' + p });
  } catch (e) {
    const ecode = (e && e.code) || '';
    if (ecode === 'PAYLOAD_TOO_LARGE') {
      return send(res, 413, { ok: false, code: ecode, msg: e.message, requestId });
    }
    if (ecode === 'INVALID_JSON') {
      return send(res, 400, { ok: false, code: 'INVALID', msg: '请求体不是合法 JSON', requestId });
    }
    // 真正崩溃：留痕但不把内部堆栈当成正常返回
    try {
      obs.log('error', 'request.crash', { id: requestId, method: req.method, path: safePath, message: String((e && e.message) || e) });
    } catch (e2) { /* ignore */ }
    console.error('[request.crash]', requestId, req.method, p, (e && e.stack) || e);
    if (res.headersSent) { try { res.end(); } catch (e3) { /* ignore */ } return; }
    return send(res, 500, { ok: false, code: 'INTERNAL', msg: '服务器内部错误', requestId });
  }
};

// HTTPS：配置了证书/私钥就原生起 TLS；否则保持本地 HTTP。
// 公网部署若由 Nginx/Caddy 终止 TLS，则设 OPC_TRUST_PROXY=1 并只监听回环。
function createPrimaryServer() {
  const cfg = security.config();
  if (!cfg.httpsConfigured) return http.createServer(requestHandler);
  const keyFile = process.env.OPC_HTTPS_KEY;
  const certFile = process.env.OPC_HTTPS_CERT;
  let key, cert;
  try {
    key = fs.readFileSync(keyFile);
    cert = fs.readFileSync(certFile);
  } catch (e) {
    throw new Error('HTTPS 证书读取失败：' + (e && e.message ? e.message : String(e)));
  }
  return https.createServer({ key, cert, minVersion: 'TLSv1.2' }, requestHandler);
}
const server = createPrimaryServer();

// ============================================================
// 桌面运行时：优雅关闭 + 崩溃兜底 + 实例锁
// ============================================================
let shuttingDown = false;
// 跟踪所有活跃连接：否则 keep-alive 连接会让 server.close() 永远等下去，
// 桌面用户点关闭时进程却退不出来（真实事故）
const openSockets = new Set();
server.on('connection', (s) => {
  openSockets.add(s);
  s.on('close', () => openSockets.delete(s));
});
function flushAll() {
  try { if (typeof auth.flushSessions === 'function') auth.flushSessions(); } catch (e) { /* ignore */ }
  try { if (typeof obs.flush === 'function') obs.flush(); } catch (e) { /* ignore */ }
}
function gracefulShutdown(signal, opts) {
  if (shuttingDown) return;
  shuttingDown = true;
  const shouldExit = !(opts && opts.exit === false);
  console.log('[' + signal + '] 正在优雅关闭：停止接收新请求 → 落盘 → 退出');
  // **先落盘，再关连接。**
  // 旧实现把 flushAll() 放在 server.close 的回调里，而该回调要等所有
  // keep-alive 连接断开才触发。桌面端用户点"关闭"时往往还有浏览器连接挂着，
  // 于是"关闭那一刻还挂在内存里的状态"要一直等到进程被杀才写下去 ——
  // 恰恰是最该保住的数据最容易丢。现在关闭动作一触发就同步落盘，与连接回收解耦。
  try { flushAll(); } catch (e) { /* ignore */ }
  // 强制退出兜底只在"真的要退出"时武装：opts.exit===false（测试/嵌入调用）
  // 时若还留着 10 秒后 process.exit(1) 的定时器，会把调用方的进程莫名杀掉。
  if (shouldExit) {
    const killer = setTimeout(() => {
      console.error('[shutdown] 优雅关闭超时（10s），强制退出');
      try { flushAll(); } catch (e) { /* ignore */ }
      process.exit(1);
    }, 10000);
    if (killer.unref) killer.unref();
  }
  // server.close() 的回调在"服务本来就没在监听"时可能永远不触发
  // （Node 内部 this.once('close') 挂在已经发过的 close 事件上），
  // 那会导致真实关机时进程挂着不退、最后被 10s 兜底以 exit(1) 结束。
  // 所以先看 listening 状态：已经关了就直接收尾。
  if (server.listening) {
    server.close(() => {
      try { flushAll(); } catch (e) { /* ignore */ }
      console.log('[shutdown] 已安全退出');
      if (shouldExit) process.exit(0);
    });
  } else {
    console.log('[shutdown] 已安全退出');
    if (shouldExit) process.exit(0);
  }
  // 1 秒内没有新请求就断开残留连接（keep-alive 会让 close() 一直等）
  const closer = setTimeout(() => {
    try { if (typeof server.closeIdleConnections === 'function') server.closeIdleConnections(); } catch (e) { /* ignore */ }
    for (const s of openSockets) { try { s.destroy(); } catch (e) { /* ignore */ } }
    openSockets.clear();
  }, 1000);
  if (closer.unref) closer.unref();
}
process.on('SIGINT', () => gracefulShutdown('SIGINT'));
process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
// Windows 上关闭控制台窗口不会走信号处理 —— 靠 exit 钩子兜底落盘
process.on('exit', () => { try { flushAll(); } catch (e) { /* ignore */ } });
process.on('uncaughtException', (e) => {
  console.error('[uncaughtException]', (e && e.stack) || e);
  try { obs.log('error', 'process.uncaughtException', { message: String((e && e.message) || e) }); } catch (e2) { /* ignore */ }
});
process.on('unhandledRejection', (e) => {
  console.error('[unhandledRejection]', (e && e.stack) || e);
  try { obs.log('error', 'process.unhandledRejection', { message: String((e && e.message) || e) }); } catch (e2) { /* ignore */ }
});

if (require.main === module) {
  // 实例锁：同一端口不允许两个服务进程同时写同一份数据
  let lock = null;
  try {
    lock = store.acquireLock(String(PORT));
  } catch (e) {
    console.error('启动失败：' + e.message);
    process.exit(1);
  }
  server.on('close', () => { if (lock) lock.release(); });
  const secCfg = security.config();
  // 公网硬门禁：非回环监听 + 无 HTTPS + 未声明受信任反代 = 密码明文上路。
  if (HOST !== '127.0.0.1' && HOST !== 'localhost' && HOST !== '::1' && !secCfg.httpsConfigured && !secCfg.trustProxy) {
    console.error('启动失败：监听 ' + HOST + ' 但既没有 HTTPS 证书，也没有声明受信任反向代理。');
    console.error('公网部署请二选一：① 配 OPC_HTTPS_KEY/OPC_HTTPS_CERT；② 由 Nginx/Caddy 终止 TLS，并设 OPC_TRUST_PROXY=1。');
    process.exit(1);
  }
  backup.startScheduler();
  const shopifyTimer = setInterval(() => { shopifyJobs.tick().catch(e => obs.log('error', 'shopify.jobs', { message: String(e.message || e) })); }, 20000);
  if (shopifyTimer.unref) shopifyTimer.unref();
  const shopifyDriftTimer = setInterval(() => {
    const all = shopifyJobs.all();
    const driftOwners = Array.from(new Set(all.filter(j => j.status === 'published' && j.shopifyId).map(j => j.owner)));
    const alertOwners = Array.from(new Set(all.map(j => j.owner)));
    for (const owner of driftOwners) {
      shopifyJobs.checkDrift(owner).then(r => {
        const changed = (r.items || []).filter(x => x.drift);
        if (changed.length) obs.log('warn', 'shopify.drift', { owner, items: changed });
      }).catch(e => obs.log('error', 'shopify.drift', { owner, message: String(e.message || e) }));
    }
    for (const owner of alertOwners) {
      shopifyJobs.notifyAlerts(owner).catch(e => obs.log('error', 'shopify.alert', { owner, message: String(e.message || e) }));
    }
  }, 6 * 60 * 60 * 1000);
  if (shopifyDriftTimer.unref) shopifyDriftTimer.unref();
  const shopifyReplayTimer = setInterval(() => {
    try {
      const r = shopifyReconcile.replayFailed();
      if (r.total) obs.log('info', 'shopify.replay', r);
    } catch (e) { obs.log('error', 'shopify.replay', { message: String(e.message || e) }); }
  }, 2 * 60 * 1000);
  if (shopifyReplayTimer.unref) shopifyReplayTimer.unref();
  const shopifyReconcileTimer = setInterval(() => {
    shopifyReconcile.reconcileAll()
      .then(r => { if (r.total) obs.log('info', 'shopify.reconcile', { total: r.total, results: r.results.map(x => ({ shop: x.shopDomain, ok: x.ok, orders: x.orders, products: x.products, error: x.error })) }); })
      .catch(e => obs.log('error', 'shopify.reconcile', { message: String(e.message || e) }));
  }, 15 * 60 * 1000);
  if (shopifyReconcileTimer.unref) shopifyReconcileTimer.unref();
  const shopifyReconcileBoot = setTimeout(() => {
    shopifyReconcile.reconcileAll()
      .then(r => { if (r.total) obs.log('info', 'shopify.reconcile.boot', { total: r.total }); })
      .catch(e => obs.log('error', 'shopify.reconcile.boot', { message: String(e.message || e) }));
  }, 5 * 60 * 1000);
  if (shopifyReconcileBoot.unref) shopifyReconcileBoot.unref();
  const deliveryHours = Math.max(1, Number(process.env.WB_DELIVERY_CHECK_HOURS || 24));
  const deliveryTimer = setInterval(() => {
    shopifyDelivery.checkDue(deliveryHours, { limit: 20 })
      .then(r => {
        if (!r.total) return;
        const bad = r.results.filter(x => !x.ok || x.status === 'blocked');
        obs.log(bad.length ? 'warn' : 'info', 'shopify.delivery.check', { total: r.total, bad: bad.slice(0, 10) });
      })
      .catch(e => obs.log('error', 'shopify.delivery.check', { message: String(e.message || e) }));
  }, deliveryHours * 60 * 60 * 1000);
  if (deliveryTimer.unref) deliveryTimer.unref();
  const deliveryBoot = setTimeout(() => {
    shopifyDelivery.checkDue(deliveryHours, { limit: 10 })
      .then(r => { if (r.total) obs.log('info', 'shopify.delivery.check.boot', { total: r.total }); })
      .catch(e => obs.log('error', 'shopify.delivery.check.boot', { message: String(e.message || e) }));
  }, 10 * 60 * 1000);
  if (deliveryBoot.unref) deliveryBoot.unref();
  server.listen(PORT, HOST, () => {
    const shown = HOST === '0.0.0.0' ? '127.0.0.1' : HOST;
    const scheme = secCfg.httpsConfigured ? 'https' : 'http';
    console.log('platform-api v2.1 已启动');
    console.log('  接口地址：' + scheme + '://' + shown + ':' + PORT + '/api');
    console.log('  桌面前端：' + scheme + '://' + shown + ':' + PORT + '/  （同一端口，无需另开静态服务器）');
    console.log('  数据目录：' + store.DATA_DIR);
    console.log('  安全状态：' + (secCfg.publicMode ? '公网模式' : '本地模式') +
      ' · HTTPS=' + (secCfg.httpsConfigured ? '已启用' : (secCfg.trustProxy ? '由反代终止' : '未启用')) +
      ' · 验证码=' + (secCfg.captchaRequired ? '强制' : '本地免打扰') +
      ' · 管理员二次验证=' + (secCfg.admin2faRequired ? '要求开启' : '可选'));
    if (secCfg.publicMode) console.log('  自动备份：每 ' + secCfg.backupIntervalHours + ' 小时，保留 ' + secCfg.backupKeep + ' 份（目录 ' + backup.BACKUP_DIR + '）');
    if (ALLOWED_ORIGINS.length) console.log('  CORS 白名单：' + ALLOWED_ORIGINS.join(', '));
    else console.log('  CORS：未配置白名单（默认宽松，桌面单机适用）');
    if (authProviderFor() === 'supabase') {
      console.log('  GLOBAL 独立身份：' + (supabaseAuth.config().configured ? '已配置' : '未配置') +
        ' · 团队邮件：' + (supabaseAuth.teamConfigured() ? '已设名单，收件待验证' : '未设名单，入口关闭'));
    } else if (secCfg.publicMode && !secCfg.emailConfigured) {
      console.log('  ⚠ 公网模式未配置邮件网关：自助注册不发送邮箱验证码，新账号需平台负责人核对后开通。');
    }
  });
}
module.exports = { server, HOST, PORT, APP_DIR, gracefulShutdown, flushAll, checkIsolation, ALLOWED_HOSTS, ALLOWED_ORIGINS, hostOf };
