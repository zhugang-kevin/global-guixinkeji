'use strict';
/* 实时抓取 Shopify 店铺公开页面，生成 SEO / GEO / AEO / AIEO 体检报告。
   只读取公开页面与根路径文件；密码页、登录墙、404 和抓取失败均明确标 blocked，
   不把未审计页面算作通过，也不保存原始 HTML。 */
const seo = require('./seo-auditor');

const PAGE_PATHS = ['/', '/collections/all', '/pages/about', '/pages/faq', '/pages/shipping', '/pages/returns', '/pages/privacy', '/pages/terms', '/pages/contact'];
const ROOT_FILES = ['/robots.txt', '/sitemap.xml', '/llms.txt', '/ai.json'];
const CATS = ['SEO', 'GEO', 'AEO', 'AIEO'];
const MAX_BYTES = 3 * 1024 * 1024;
const SEV_RANK = { high: 0, med: 1, low: 2 };

function clean(v) { return String(v == null ? '' : v).trim(); }
function originOf(input) {
  let u;
  try { u = new URL(String(input || '')); } catch (e) { return null; }
  if (u.protocol !== 'https:' || u.username || u.password || u.port) return null;
  return u.origin;
}
function cleanHandle(v) {
  const h = clean(v).toLowerCase();
  return /^[a-z0-9][a-z0-9-]{0,119}$/.test(h) ? h : '';
}
function round(n) { return Math.round(Number(n) * 10) / 10; }
function pct(passed, total) { return total ? Math.round(passed / total * 100) : 0; }

async function fetchText(fetchImpl, url, opts) {
  const o = opts || {};
  const timeout = Math.max(1000, Number(o.timeoutMs) || 12000);
  const r = await fetchImpl(url, {
    method: 'GET', redirect: 'follow',
    headers: { Accept: 'text/html,application/xhtml+xml,text/plain,application/json,*/*' },
    signal: AbortSignal.timeout(timeout)
  });
  const headers = r && r.headers;
  const contentType = headers && typeof headers.get === 'function' ? String(headers.get('content-type') || '') : '';
  const text = await r.text();
  const bytes = Buffer.byteLength(text, 'utf8');
  if (bytes > MAX_BYTES) return { ok: false, status: r.status, contentType, text: '', bytes, code: 'RESPONSE_TOO_LARGE' };
  return { ok: !!r.ok, status: Number(r.status) || 0, contentType, text: String(text || ''), bytes };
}

function isPasswordPage(html) {
  const h = String(html || '');
  return (/<input[^>]+type=["']password["']/i.test(h) && /store password|password|opening soon/i.test(h) && !/<main\b[\s\S]*<h1/i.test(h));
}

function failedItem(x) {
  return { id: x.id, cat: x.cat, sev: x.sev || 'med', title: x.title, detail: x.detail || '' };
}

function compactPage(report, url, path, httpStatus) {
  const gate = report.gate || { items: [], byCategory: {}, passed: 0, total: 0 };
  const extended = report.extended || { items: [], byCategory: {}, passed: 0, total: 0 };
  const failedGate = (gate.items || []).filter(x => !x.pass);
  const failedExtended = (extended.items || []).filter(x => !x.pass);
  const byCategory = {};
  for (const cat of CATS) {
    const g = (gate.byCategory || {})[cat] || { passed: 0, total: 0 };
    const e = (extended.byCategory || {})[cat] || { passed: 0, total: 0 };
    byCategory[cat] = {
      gate: { passed: g.passed || 0, total: g.total || 0, score: g.score || 0 },
      extended: { passed: e.passed || 0, total: e.total || 0, score: e.score || 0 },
      score: pct((g.passed || 0) + (e.passed || 0), (g.total || 0) + (e.total || 0))
    };
  }
  const top = failedGate.map(failedItem).concat(
    failedExtended.slice().sort((a, b) => (SEV_RANK[a.sev] ?? 9) - (SEV_RANK[b.sev] ?? 9)).map(failedItem)
  );
  return {
    path, url, ok: true,
    status: failedGate.length ? 'warn' : 'ok',
    httpStatus: httpStatus || 200,
    gateScore: report.gateScore || 0,
    fullScore: (report.full && report.full.score) || 0,
    gatePassed: gate.passed || 0,
    gateTotal: gate.total || 0,
    extendedPassed: extended.passed || 0,
    extendedTotal: extended.total || 0,
    failedGateCount: failedGate.length,
    failedExtendedCount: failedExtended.length,
    failedIds: failedGate.concat(failedExtended).map(x => x.id),
    byCategory,
    topIssues: top,
    unverifiableCount: (report.unverifiable && report.unverifiable.total) || 0
  };
}

function aggregate(pages) {
  const audited = pages.filter(p => p.ok);
  const byCategory = {};
  let gatePassed = 0, gateTotal = 0, extPassed = 0, extTotal = 0;
  for (const cat of CATS) {
    byCategory[cat] = { gatePassed: 0, gateTotal: 0, extendedPassed: 0, extendedTotal: 0, score: 0 };
  }
  const issueMap = new Map();
  for (const p of audited) {
    gatePassed += p.gatePassed; gateTotal += p.gateTotal;
    extPassed += p.extendedPassed; extTotal += p.extendedTotal;
    for (const cat of CATS) {
      const c = p.byCategory[cat];
      byCategory[cat].gatePassed += c.gate.passed;
      byCategory[cat].gateTotal += c.gate.total;
      byCategory[cat].extendedPassed += c.extended.passed;
      byCategory[cat].extendedTotal += c.extended.total;
    }
    for (const id of p.failedIds || []) issueMap.set(id, (issueMap.get(id) || 0) + 1);
  }
  for (const cat of CATS) {
    const c = byCategory[cat];
    c.gateScore = pct(c.gatePassed, c.gateTotal);
    c.extendedScore = pct(c.extendedPassed, c.extendedTotal);
    c.score = pct(c.gatePassed + c.extendedPassed, c.gateTotal + c.extendedTotal);
  }
  const issueIds = Array.from(issueMap.keys());
  const known = new Map();
  for (const p of audited) for (const item of p.topIssues || []) if (!known.has(item.id)) known.set(item.id, item);
  const topIssues = issueIds.map(id => Object.assign({}, known.get(id) || { id, cat: '', sev: 'med', title: id, detail: '' }, { pages: issueMap.get(id) }))
    .sort((a, b) => (SEV_RANK[a.sev] ?? 9) - (SEV_RANK[b.sev] ?? 9) || b.pages - a.pages)
    .slice(0, 20);
  return {
    auditedPages: audited.length,
    blockedPages: pages.length - audited.length,
    gate: { passed: gatePassed, total: gateTotal, score: pct(gatePassed, gateTotal) },
    extended: { passed: extPassed, total: extTotal, score: pct(extPassed, extTotal) },
    full: { passed: gatePassed + extPassed, total: gateTotal + extTotal, score: pct(gatePassed + extPassed, gateTotal + extTotal) },
    byCategory,
    failedGateCount: audited.reduce((n, p) => n + p.failedGateCount, 0),
    failedExtendedCount: audited.reduce((n, p) => n + p.failedExtendedCount, 0),
    topIssues
  };
}

async function rootFile(fetchImpl, base, path, opts) {
  const url = base + path;
  try {
    const res = await fetchText(fetchImpl, url, opts);
    const out = { path, url, httpStatus: res.status, ok: !!res.ok, present: !!res.ok && clean(res.text).length > 0, bytes: res.bytes || 0, contentType: res.contentType || '' };
    if (!res.ok) return Object.assign(out, { code: res.code || ('HTTP_' + res.status) });
    if (path === '/robots.txt') {
      out.hasSitemap = /^\s*Sitemap:\s*\S+/im.test(res.text);
      out.aiBots = {
        gptBot: /User-agent:\s*GPTBot/i.test(res.text),
        claudeBot: /User-agent:\s*ClaudeBot/i.test(res.text),
        perplexityBot: /User-agent:\s*PerplexityBot/i.test(res.text)
      };
    } else if (path === '/sitemap.xml') {
      out.isXml = /<(urlset|sitemapindex)\b/i.test(res.text);
      out.urlCount = (res.text.match(/<loc>/gi) || []).length;
    } else if (path === '/ai.json') {
      try { const j = JSON.parse(res.text); out.validJson = true; out.site = typeof j.site === 'string' ? j.site : ''; }
      catch (e) { out.validJson = false; }
    }
    return out;
  } catch (e) {
    return { path, url, ok: false, present: false, httpStatus: 0, bytes: 0, contentType: '', code: e.code || 'FETCH_FAILED' };
  }
}

async function auditStorefront(input) {
  const o = input || {};
  const base = originOf(o.baseUrl);
  if (!base) return { ok: false, code: 'PRIMARY_DOMAIN_UNVERIFIED', msg: '需要已验证 HTTPS 的主域名才能抓取真实店铺' };
  const fetchImpl = o.fetchImpl || global.fetch;
  if (typeof fetchImpl !== 'function') return { ok: false, code: 'FETCH_REQUIRED', msg: '缺少抓取实现' };
  const handles = Array.from(new Set((Array.isArray(o.productHandles) ? o.productHandles : []).map(cleanHandle).filter(Boolean))).slice(0, 3);
  const paths = PAGE_PATHS.concat(handles.map(h => '/products/' + h));
  const pages = await Promise.all(paths.map(async path => {
    const url = base + path;
    try {
      const res = await fetchText(fetchImpl, url, o);
      if (!res.ok) return { path, url, ok: false, status: 'blocked', httpStatus: res.status, code: res.code || ('HTTP_' + res.status), message: '页面未成功抓取' };
      if (!/html/i.test(res.contentType)) return { path, url, ok: false, status: 'blocked', httpStatus: res.status, code: 'NOT_HTML', message: '返回内容不是 HTML 页面' };
      if (isPasswordPage(res.text)) return { path, url, ok: false, status: 'blocked', httpStatus: res.status, code: 'STORE_PASSWORD_PROTECTED', message: '店铺启用了密码保护，公开抓取无法审计该页面' };
      return compactPage(seo.auditHtmlFull(res.text, url), url, path, res.status);
    } catch (e) {
      return { path, url, ok: false, status: 'blocked', httpStatus: 0, code: e.code || 'FETCH_FAILED', message: '页面抓取失败' };
    }
  }));
  const files = {};
  const rootRows = await Promise.all(ROOT_FILES.map(path => rootFile(fetchImpl, base, path, o)));
  for (const row of rootRows) files[row.path] = row;
  const summary = aggregate(pages);
  const audited = pages.filter(p => p.ok);
  const rootMissing = ['/robots.txt', '/sitemap.xml'].filter(p => !files[p].present);
  const aiFilesMissing = ['/llms.txt', '/ai.json'].filter(p => !files[p].present);
  const status = audited.length === 0 ? 'blocked' : (summary.failedGateCount > 0 || rootMissing.length ? 'warn' : 'ok');
  return {
    ok: true,
    generatedAt: new Date().toISOString(),
    baseUrl: base,
    status,
    pageCount: pages.length,
    auditedPages: audited.length,
    blockedPages: pages.length - audited.length,
    summary,
    pages,
    files,
    rootMissing,
    aiFilesMissing,
    notes: [
      '只审计本次公开抓取到的 HTML 与根路径文件；密码保护、登录墙、404 或抓取失败标为 blocked，不计入分数。',
      'score 由页面公开 HTML 的硬规则与扩展可判定规则计算；外部数据项（索引、排名、真实 AI 引用等）不在此报告内，也不能由本报告推断。',
      'llms.txt / ai.json 缺失会列在 aiFilesMissing，不会假装已部署。'
    ]
  };
}

module.exports = { PAGE_PATHS, ROOT_FILES, auditStorefront, aggregate, compactPage, originOf, cleanHandle };
