#!/usr/bin/env node
'use strict';
/* DORJEA 站点评分：SEO / GEO / AEO / AIEO 四轴打分 + 可收录性硬门。
   只对线上真实页面发 GET（模拟爬虫），不改任何东西；报告写 docs/_agent_reports/。
   诚实边界：本工具只能证明"抓取信号就绪"（robots/sitemap/canonical/结构化数据），
   收录与排名由搜索引擎决定，无法保证；GSC 提交 sitemap 是人工步骤。 */

const fs = require('fs');
const path = require('path');
const https = require('https');

const REPO = path.resolve(__dirname, '..');
const REGISTRY = path.join(REPO, 'docs', 'dorjea-seo-registry.json');
const REPORTS = path.join(REPO, 'docs', '_agent_reports');
const BASE = 'https://dorjea.com';
const UA = 'DORJEA-Site-Score/1.0 (+https://dorjea.com)';
const EXTRA_LIVE = ['/collections/incense-morning', '/collections/incense-stillness', '/collections/incense-evening', '/pages/craft', '/pages/provenance-center', '/pages/materials-compliance', '/pages/artisans', '/pages/our-cause', '/pages/shipping-returns'];

function get(url, tries) {
  const attempt = (left) => new Promise((resolve) => {
    const req = https.get(url, { headers: { 'User-Agent': UA, Accept: 'text/html,application/xml,text/plain,*/*' }, timeout: 15000 }, (res) => {
      let data = '';
      res.on('data', (c) => { data += c; });
      res.on('end', () => {
        if ((res.statusCode === 429 || res.statusCode >= 500) && left > 0) {
          setTimeout(() => resolve(attempt(left - 1)), 3000);
          return;
        }
        resolve({ status: res.statusCode, body: data, headers: res.headers });
      });
    });
    req.on('timeout', () => req.destroy());
    req.on('error', () => resolve({ status: 0, body: '', headers: {} }));
  });
  return attempt(tries === undefined ? 1 : tries);
}

function extract(html) {
  const out = {};
  const t = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  out.title = t ? t[1].trim() : '';
  const m = html.match(/<meta\s+name="description"\s+content="([^"]*)"/i);
  out.metaDescription = m ? m[1].trim() : '';
  const c = html.match(/<link\s+rel="canonical"\s+href="([^"]*)"/i);
  out.canonical = c ? c[1].trim() : '';
  out.h1 = (html.match(/<h1[\s>]/gi) || []).length;
  out.h2 = (html.match(/<h2[\s>]/gi) || []).length;
  const og = html.match(/<meta\s+property="og:title"\s+content="([^"]*)"/i);
  out.ogTitle = og ? og[1].trim() : '';
  out.noindex = /<meta\s+name="robots"\s+content="[^"]*noindex/i.test(html);
  out.hasMain = /<main[\s>]/i.test(html);
  const blocks = [];
  const re = /<script[^>]*type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/gi;
  let mm;
  while ((mm = re.exec(html))) {
    try { blocks.push(JSON.parse(mm[1])); } catch (e) { blocks.push({ __parseError: true }); }
  }
  out.jsonld = blocks;
  out.jsonldTypes = [];
  const walk = (n) => {
    if (!n || typeof n !== 'object') return;
    if (Array.isArray(n)) { n.forEach(walk); return; }
    if (n['@type']) out.jsonldTypes.push(String(n['@type']));
    if (n['@graph']) walk(n['@graph']);
  };
  blocks.forEach(walk);
  out.internalLinks = (html.match(/<a\s[^>]*href="\/[^"]*"/gi) || []).length;
  return out;
}

function addCheck(list, axis, name, weight, fn) {
  list.push({ axis, name, weight, fn });
}

function buildChecks() {
  const checks = [];
  // ---- 站点级 ----
  addCheck(checks, 'seo', 'robots.txt 可达且声明 sitemap', 2, (d) => d.robots.status === 200 && /sitemap:/i.test(d.robots.body));
  addCheck(checks, 'seo', 'sitemap.xml 可达且含足够 URL', 3, (d) => d.sitemap.status === 200 && (d.totalLocs || 0) >= 10);
  addCheck(checks, 'seo', '404 正确返回 404 状态', 1, (d) => d.probe.status === 404);
  // ---- 逐页 ----
  addCheck(checks, 'seo', '每个线上页 200 且无 noindex', 3, (d) => d.live.every((p) => p.status === 200 && !p.x.noindex));
  addCheck(checks, 'seo', '每个线上页 canonical 自指', 2, (d) => d.live.every((p) => p.x.canonical && p.x.canonical.replace(/\/$/, '') === (BASE + p.path).replace(/\/$/, '')));
  addCheck(checks, 'seo', '每个线上页 title/meta/H1 合规', 3, (d) => d.live.every((p) => p.x.title.length > 0 && p.x.title.length <= 70 && p.x.metaDescription.length >= 40 && p.x.h1 === 1));
  addCheck(checks, 'seo', '每个线上页有 JSON-LD 与 og:title', 2, (d) => d.live.every((p) => p.x.jsonld.length > 0 && !p.x.jsonld.some((b) => b.__parseError) && p.x.ogTitle));
  // ---- GEO ----
  addCheck(checks, 'geo', '首页含 Organization(名称+网址)', 2, (d) => d.home.x.jsonldTypes.includes('Organization') && d.home.x.canonical.includes('dorjea.com'));
  addCheck(checks, 'geo', 'Organization 带 sameAs 实体链接', 1, (d) => d.home.x.jsonld.some((b) => JSON.stringify(b).includes('sameAs')));
  addCheck(checks, 'geo', 'llms.txt 可达且非空', 2, (d) => d.llms.status === 200 && d.llms.body.length > 200);
  addCheck(checks, 'geo', 'agents.md 可达', 2, (d) => d.agents.status === 200 && d.agents.body.length > 100);
  addCheck(checks, 'geo', '品牌名在每页 title 一致出现', 2, (d) => d.live.every((p) => /dorjea/i.test(p.x.title)));
  addCheck(checks, 'geo', 'provenance/craft 实体支撑页可访问', 1, (d) => d.live.some((p) => p.path === '/pages/provenance-center') && d.live.some((p) => p.path === '/pages/craft'));
  // ---- AEO ----
  addCheck(checks, 'aeo', 'FAQ 页含 FAQPage 且问题数≥3', 3, (d) => {
    const faq = d.faq && d.faq.x.jsonld.find((b) => JSON.stringify(b).includes('FAQPage'));
    if (!faq) return false;
    const count = (JSON.stringify(faq).match(/"@type":"Question"/g) || []).length;
    return count >= 3;
  });
  addCheck(checks, 'aeo', '页面含面包屑结构化数据', 2, (d) => d.live.some((p) => p.x.jsonldTypes.includes('BreadcrumbList')));
  addCheck(checks, 'aeo', '每页有可用 meta description', 2, (d) => d.live.every((p) => p.x.metaDescription.length >= 40));
  addCheck(checks, 'aeo', 'FAQ/内容页标题呈问答式可提取', 1, (d) => d.faq && d.faq.x.h2 >= 3);
  // ---- AIEO ----
  addCheck(checks, 'aieo', 'robots 不封禁主流 AI 爬虫', 3, (d) => !/(user-agent:\s*(gptbot|claudebot|perplexitybot|google-extended|ccbot)[\s\S]*?disallow:\s*\/\s*($|\n))/i.test(d.robots.body));
  addCheck(checks, 'aieo', '全站结构化数据覆盖(Org+WebSite)', 2, (d) => d.home.x.jsonldTypes.includes('Organization') && d.home.x.jsonldTypes.includes('WebSite'));
  addCheck(checks, 'aieo', '语义化 main 标签与内部链接', 2, (d) => d.home.x.hasMain && d.live.every((p) => p.x.internalLinks >= 5));
  addCheck(checks, 'aieo', 'sitemap 覆盖线上页面数', 1, (d) => (d.totalLocs || 0) >= d.live.length);
  addCheck(checks, 'aieo', 'canonical 全为绝对 https 地址', 2, (d) => d.live.every((p) => /^https:\/\/dorjea\.com\//.test(p.x.canonical)));

  return checks;
}

const AXES = { seo: 'SEO', geo: 'GEO', aeo: 'AEO', aieo: 'AIEO' };

function score(checks, data) {
  const axes = {};
  for (const key of Object.keys(AXES)) axes[key] = { got: 0, total: 0, checks: [] };
  const blocking = [];
  for (const c of checks) {
    let pass = false;
    try { pass = Boolean(c.fn(data)); } catch (e) { pass = false; }
    axes[c.axis].total += c.weight;
    if (pass) axes[c.axis].got += c.weight;
    axes[c.axis].checks.push({ name: c.name, weight: c.weight, pass });
    if (!pass && ['robots.txt 可达且声明 sitemap', 'sitemap.xml 可达且含足够 URL', '每个线上页 200 且无 noindex'].includes(c.name)) blocking.push(c.name);
  }
  const out = {};
  let overall = 0;
  let wsum = 0;
  for (const key of Object.keys(axes)) {
    const a = axes[key];
    out[key] = { label: AXES[key], score: a.total ? Math.round((a.got / a.total) * 100) : 0, checks: a.checks };
    overall += a.got;
    wsum += a.total;
  }
  out.overall = wsum ? Math.round((overall / wsum) * 100) : 0;
  out.blocking = blocking;
  return out;
}

async function collect() {
  const registry = JSON.parse(fs.readFileSync(REGISTRY, 'utf8'));
  const paths = ['/'];
  for (const p of registry.pages) {
    if (p.status === 'live' && p.url.startsWith(BASE)) paths.push(p.url.slice(BASE.length) || '/');
  }
  for (const c of EXTRA_LIVE) if (!paths.includes(c)) paths.push(c);
  const uniq = [...new Set(paths)];
  const live = [];
  for (const p of uniq) {
    const r = await get(BASE + p);
    live.push({ path: p, status: r.status, x: extract(r.body) });
    await new Promise((res) => setTimeout(res, 700));
  }
  const robots = await get(BASE + '/robots.txt');
  await new Promise((res) => setTimeout(res, 500));
  const sitemap = await get(BASE + '/sitemap.xml');
  /* Shopify 的 /sitemap.xml 是 sitemapindex（父索引），URL 数在子 sitemap 里。
     是 urlset 就自数；是 index 就抓前 4 个子 sitemap 汇总。 */
  let totalLocs = (sitemap.body.match(/<loc>/g) || []).length;
  if (sitemap.status === 200 && /<sitemapindex/i.test(sitemap.body)) {
    totalLocs = 0;
    const children = [];
    const re = /<loc>([^<]+)<\/loc>/g;
    let mm;
    while ((mm = re.exec(sitemap.body))) children.push(mm[1].trim());
    for (const child of children.slice(0, 4)) {
      await new Promise((res) => setTimeout(res, 400));
      const c = await get(child);
      totalLocs += (c.body.match(/<loc>/g) || []).length;
    }
  }
  await new Promise((res) => setTimeout(res, 500));
  const llms = await get(BASE + '/llms.txt');
  await new Promise((res) => setTimeout(res, 500));
  const agents = await get(BASE + '/agents.md');
  await new Promise((res) => setTimeout(res, 500));
  const probe = await get(BASE + '/this-page-should-not-exist-dorjea-score');
  const home = live.find((p) => p.path === '/');
  const faq = live.find((p) => p.path === '/pages/faq');
  return { live, robots, sitemap, totalLocs, llms, agents, probe, home, faq };
}

async function main() {
  const data = await collect();
  const result = score(buildChecks(), data);
  const report = {
    generatedAt: new Date().toISOString(),
    baseUrl: BASE,
    pagesCrawled: data.live.map((p) => ({ path: p.path, status: p.status })),
    scores: {
      overall: result.overall,
      seo: result.seo.score,
      geo: result.geo.score,
      aeo: result.aeo.score,
      aieo: result.aieo.score,
    },
    indexable: result.blocking.length === 0,
    blocking: result.blocking,
    axes: { seo: result.seo.checks, geo: result.geo.checks, aeo: result.aeo.checks, aieo: result.aieo.checks },
    honestNote: '抓取信号就绪 ≠ 已被收录/有排名。收录由搜索引擎决定；人工步骤=GSC 提交 sitemap（' + BASE + '/sitemap.xml）。',
  };
  fs.mkdirSync(REPORTS, { recursive: true });
  fs.writeFileSync(path.join(REPORTS, 'dorjea-score-latest.json'), JSON.stringify(report, null, 2));

  console.log('DORJEA 站点评分（' + new Date().toISOString().slice(0, 10) + '）');
  for (const key of ['seo', 'geo', 'aeo', 'aieo']) {
    const axis = result[key];
    console.log('  ' + axis.label + ': ' + axis.score + '/100');
    for (const c of axis.checks) if (!c.pass) console.log('    ✗ ' + c.name + '（权重 ' + c.weight + '）');
  }
  console.log('  总分: ' + result.overall + '/100');
  console.log('  可收录性硬门: ' + (result.blocking.length ? '未通过 -> ' + result.blocking.join('；') : '通过（robots/sitemap/状态码/noindex 全部就绪）'));
  console.log('  说明: 抓取信号就绪≠收录/排名；GSC 提交 sitemap 是人工步骤。');
  console.log('  报告: ' + path.relative(REPO, path.join(REPORTS, 'dorjea-score-latest.json')));
  return result.blocking.length ? 1 : 0;
}

if (require.main === module) {
  main().then((code) => process.exit(code)).catch((e) => { console.error('失败：' + (e && e.message ? e.message : e)); process.exit(2); });
}

module.exports = { extract, buildChecks, score };
