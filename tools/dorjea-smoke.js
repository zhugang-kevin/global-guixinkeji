'use strict';

/* DORJEA 店铺侧只读冒烟：验证"授权通了、店对得上、数据能读、线上可达"。
   本脚本全程只发 GET，不建、不改、不删任何东西；数据缺口记 GAP（可接受），
   只有通道问题（令牌/店身份/线上 5xx）记 FAIL。令牌永不进入输出。 */

const { resolveDorjeaShop, DORJEA_SHOP } = require('./lib/dorjea-shop');

const API_VERSION = '2026-10';
const PUBLIC_ORIGIN = 'https://dorjea.com';
const PUBLIC_PATHS = ['/', '/robots.txt', '/sitemap.xml', '/llms.txt'];

function summarize(checks) {
  const summary = { pass: 0, gap: 0, fail: 0 };
  for (const c of checks) {
    if (c.status === 'PASS') summary.pass += 1;
    else if (c.status === 'GAP') summary.gap += 1;
    else summary.fail += 1;
  }
  summary.exitCode = summary.fail ? 1 : 0;
  return summary;
}

async function readJson(fetchImpl, url, opts) {
  const res = await fetchImpl(url, opts);
  let payload = null;
  try { payload = await res.json(); } catch (e) { payload = null; }
  return { status: res.status, ok: res.ok, payload };
}

async function runSmoke(options) {
  const opts = options || {};
  const env = opts.env || {};
  const fetchImpl = opts.fetchImpl || fetch;
  const publicFetch = opts.publicFetch || fetch;
  const checks = [];
  const push = (name, status, detail) => checks.push({ name, status, detail: String(detail == null ? '' : detail) });
  const data = { shop: null, liveTheme: null, drafts: 0, currency: null, products: 0, collections: 0, pages: 0, articles: 0 };

  let shop;
  try {
    shop = resolveDorjeaShop(env);
    push('店铺守卫', 'PASS', '已钉住 ' + DORJEA_SHOP);
  } catch (e) {
    push('店铺守卫', 'FAIL', e.code + '：环境变量指向别的店，未发出任何请求');
    return { ok: false, data, checks, summary: summarize(checks) };
  }

  const token = String(env.SHOPIFY_ACCESS_TOKEN || '').trim();
  if (!token) {
    push('Admin 令牌', 'FAIL', 'AUTH_MISSING：未设置 SHOPIFY_ACCESS_TOKEN，未发出任何请求');
    return { ok: false, data, checks, summary: summarize(checks) };
  }
  push('Admin 令牌', 'PASS', '已从环境变量读取（值不打印）');

  const base = 'https://' + shop + '/admin/api/' + API_VERSION;
  const authOpts = { method: 'GET', headers: { 'X-Shopify-Access-Token': token } };

  const shopRes = await readJson(fetchImpl, base + '/shop.json', authOpts);
  const remoteDomain = String((shopRes.payload && shopRes.payload.shop && shopRes.payload.shop.myshopify_domain) || '').toLowerCase();
  if (!shopRes.ok || !remoteDomain) {
    push('店铺身份', 'FAIL', 'SHOP_UNREADABLE：HTTP ' + shopRes.status + '，令牌可能无效或权限不足');
    return { ok: false, data, checks, summary: summarize(checks) };
  }
  if (remoteDomain !== DORJEA_SHOP) {
    push('店铺身份', 'FAIL', 'SHOP_IDENTITY_MISMATCH：令牌属于 ' + remoteDomain + '，不是 ' + DORJEA_SHOP + '，已停止后续读取');
    return { ok: false, data, checks, summary: summarize(checks) };
  }
  const shopInfo = shopRes.payload.shop;
  data.shop = shopInfo.name;
  data.currency = shopInfo.currency;
  push('店铺身份', 'PASS', 'name=' + shopInfo.name + ' / currency=' + shopInfo.currency);

  const themeRes = await readJson(fetchImpl, base + '/themes.json', authOpts);
  if (!themeRes.ok || !themeRes.payload || !Array.isArray(themeRes.payload.themes)) {
    push('主题', 'FAIL', 'THEMES_UNREADABLE：HTTP ' + themeRes.status);
  } else {
    const themes = themeRes.payload.themes;
    const live = themes.find((t) => t.role === 'main');
    data.drafts = themes.filter((t) => t.role !== 'main').length;
    if (!live) {
      push('主题', 'FAIL', 'NO_LIVE_THEME：读到 ' + themes.length + ' 个主题但没有 role=main');
    } else {
      data.liveTheme = live.name;
      push('主题', 'PASS', 'live=' + live.name + ' / draft ' + data.drafts + ' 个');
    }
  }

  const productRes = await readJson(fetchImpl, base + '/products.json?limit=250', authOpts);
  if (!productRes.ok) {
    push('商品', 'FAIL', 'PRODUCTS_UNREADABLE：HTTP ' + productRes.status);
  } else {
    data.products = ((productRes.payload && productRes.payload.products) || []).length;
    push('商品', data.products ? 'PASS' : 'GAP', '在售商品 ' + data.products + ' 个' + (data.products ? '' : '（店铺是空货架，顾客进店无事可买）'));
  }

  const collRes = await readJson(fetchImpl, base + '/custom_collections.json?limit=250', authOpts);
  if (!collRes.ok) {
    push('分类', 'FAIL', 'COLLECTIONS_UNREADABLE：HTTP ' + collRes.status);
  } else {
    const list = (collRes.payload && collRes.payload.custom_collections) || [];
    data.collections = list.length;
    push('分类', data.collections ? 'PASS' : 'GAP', '自定义分类 ' + data.collections + ' 个'
      + (data.collections ? '：' + list.map((c) => c.handle).join(',') : ''));
  }

  const pageRes = await readJson(fetchImpl, base + '/pages.json?limit=250', authOpts);
  if (!pageRes.ok) {
    push('固定页', 'FAIL', 'PAGES_UNREADABLE：HTTP ' + pageRes.status);
  } else {
    const list = (pageRes.payload && pageRes.payload.pages) || [];
    data.pages = list.length;
    push('固定页', data.pages ? 'PASS' : 'GAP', '页面 ' + data.pages + ' 个'
      + (data.pages ? '：' + list.map((p) => p.handle).join(',') : '（退款/隐私/配送政策缺位）'));
  }

  const articleRes = await readJson(fetchImpl, base + '/articles.json?limit=250', authOpts);
  if (!articleRes.ok) {
    push('博客', 'FAIL', 'ARTICLES_UNREADABLE：HTTP ' + articleRes.status);
  } else {
    const list = (articleRes.payload && articleRes.payload.articles) || [];
    data.articles = list.length;
    const nonAscii = list.filter((a) => /[^\x20-\x7e]/.test(String(a.handle || ''))).map((a) => a.handle);
    if (!data.articles) push('博客', 'GAP', '文章 0 篇');
    else if (nonAscii.length) push('博客', 'GAP', '文章 ' + data.articles + ' 篇，其中 ' + nonAscii.length
      + ' 个非英文 handle 需重建+301：' + nonAscii.join(','));
    else push('博客', 'PASS', '文章 ' + data.articles + ' 篇，handle 全英文');
  }

  const publicResults = [];
  for (const p of PUBLIC_PATHS) {
    let status = 0;
    try {
      const res = await publicFetch(PUBLIC_ORIGIN + p);
      status = res.status;
    } catch (e) {
      status = -1;
    }
    publicResults.push({ path: p, status });
  }
  const serverErrors = publicResults.filter((r) => r.status === -1 || r.status >= 500);
  const notFound = publicResults.filter((r) => r.status >= 400 && r.status < 500);
  if (serverErrors.length) {
    push('公开站', 'FAIL', '线上不可用：' + serverErrors.map((r) => r.path + '=' + r.status).join(','));
  } else if (notFound.length) {
    push('公开站', 'GAP', '可达但有 ' + notFound.length + ' 个入口 404：' + notFound.map((r) => r.path).join(','));
  } else {
    push('公开站', 'PASS', PUBLIC_PATHS.length + ' 个入口全部 200');
  }
  data.publicPaths = publicResults;

  return {
    ok: checks.every((c) => c.status !== 'FAIL'),
    data,
    checks,
    summary: summarize(checks)
  };
}

function formatSmoke(result) {
  const lines = ['DORJEA 店铺只读冒烟（' + DORJEA_SHOP + '）'];
  for (const c of result.checks) lines.push('  [' + c.status + '] ' + c.name + ' — ' + c.detail);
  const s = result.summary;
  lines.push('结果：PASS ' + s.pass + ' / GAP ' + s.gap + ' / FAIL ' + s.fail
    + '（GAP=数据缺口，需补齐但不代表通道故障；FAIL=授权/身份/线上故障）');
  return lines.join('\n');
}

module.exports = { runSmoke, formatSmoke, summarize, DORJEA_SHOP, PUBLIC_PATHS };

if (require.main === module) {
  (async () => {
    let shop;
    try {
      shop = resolveDorjeaShop(process.env);
    } catch (e) {
      console.error(e.message);
      process.exit(2);
    }
    if (!String(process.env.SHOPIFY_ACCESS_TOKEN || '').trim()) {
      console.error('SHOPIFY_ACCESS_TOKEN 未设置。冒烟只读也需要有效令牌。');
      process.exit(2);
    }
    const result = await runSmoke({ env: process.env });
    console.log(formatSmoke(result));
    // 不用 process.exit：fetch 留下的 socket 还没关完，Windows 下会在退出时触发 libuv 断言崩溃
    process.exitCode = result.summary.exitCode;
  })().catch((error) => {
    console.error('冒烟中断：' + String(error && error.message || error) + '（令牌未打印）');
    process.exitCode = 1;
  });
}
