'use strict';

/* 评分器的契约测试：全部离线。验 extract 能扣出该扣的字段，
   score 在"全过"与"故意打断"两种数据下得出对的分数与硬门结论。 */

const path = require('path');
const s = require(path.resolve(__dirname, '..', 'tools', 'dorjea-score.js'));

let pass = 0;
let fail = 0;
function ok(cond, name, detail) {
  if (cond) { pass += 1; console.log('  PASS ' + name); }
  else { fail += 1; console.log('  FAIL ' + name + (detail === undefined ? '' : '   [' + String(detail).slice(0, 240) + ']')); }
}

const BASE = 'https://dorjea.com';

function pageX(pathname, over) {
  const o = over || {};
  return Object.assign({
    title: 'DORJEA — Tibetan incense and craft',
    metaDescription: 'Tibetan incense and craft, written plainly, with provenance and materials stated before sale.',
    canonical: BASE + pathname,
    h1: 1, h2: 3,
    ogTitle: 'DORJEA',
    noindex: false,
    hasMain: true,
    jsonld: [{ '@type': 'Organization', name: 'DORJEA', url: BASE, sameAs: ['https://example.com/x'] }],
    jsonldTypes: ['Organization', 'WebSite'],
    internalLinks: 20,
  }, o);
}

function fixture() {
  const live = [
    { path: '/', status: 200, x: pageX('/', { jsonldTypes: ['Organization', 'WebSite', 'BreadcrumbList'] }) },
    { path: '/pages/faq', status: 200, x: pageX('/pages/faq') },
    { path: '/pages/provenance-center', status: 200, x: pageX('/pages/provenance-center') },
    { path: '/pages/craft', status: 200, x: pageX('/pages/craft') },
  ];
  const locs = '<urlset>' + Array.from({ length: 12 }, (_, i) => '<url><loc>' + BASE + '/p' + i + '</loc></url>').join('') + '</urlset>';
  const faqJson = { '@type': 'FAQPage', mainEntity: [
    { '@type': 'Question', name: 'q1' }, { '@type': 'Question', name: 'q2' }, { '@type': 'Question', name: 'q3' },
  ] };
  const faq = { path: '/pages/faq', status: 200, x: pageX('/pages/faq', { jsonld: [faqJson] }) };
  return {
    live,
    robots: { status: 200, body: 'User-agent: *\nAllow: /\nSitemap: ' + BASE + '/sitemap.xml\n' },
    sitemap: { status: 200, body: locs }, totalLocs: 12,
    llms: { status: 200, body: 'x'.repeat(300) },
    agents: { status: 200, body: 'x'.repeat(200) },
    probe: { status: 404 },
    home: live[0],
    faq,
  };
}

console.log('1) extract 抽取');
{
  const html = '<html><head><title>DORJEA — Test</title>'
    + '<meta name="description" content="' + 'd'.repeat(60) + '">'
    + '<link rel="canonical" href="' + BASE + '/pages/about">'
    + '<meta property="og:title" content="DORJEA OG">'
    + '<script type="application/ld+json">{"@context":"https://schema.org","@graph":[{"@type":"Organization","sameAs":["x"]}]}</script>'
    + '</head><body><main><h1>A</h1><h2>B</h2><h2>C</h2><a href="/pages/faq">x</a><a href="/collections/all">y</a></main></body></html>';
  const x = s.extract(html);
  ok(x.title === 'DORJEA — Test', 'title');
  ok(x.metaDescription.length === 60, 'meta description');
  ok(x.canonical === BASE + '/pages/about', 'canonical');
  ok(x.h1 === 1 && x.h2 === 2, '标题计数');
  ok(x.ogTitle === 'DORJEA OG', 'og:title');
  ok(x.jsonldTypes.includes('Organization'), 'JSON-LD @graph 展开');
  ok(x.internalLinks === 2 && x.hasMain === true, '内部链接与 main');
  ok(x.noindex === false, 'noindex 默认 false');
}

console.log('2) 全过数据 → 满分且可收录');
{
  const r = s.score(s.buildChecks(), fixture());
  ok(r.overall === 100, '总分 100', r.overall);
  ok(r.blocking.length === 0, '无硬门阻断', JSON.stringify(r.blocking));
}

console.log('3) 打断 robots → SEO 掉分且硬门阻断');
{
  const fx = fixture();
  fx.robots = { status: 200, body: 'User-agent: *\nDisallow: /' };
  const r = s.score(s.buildChecks(), fx);
  ok(r.seo.score < 100, 'SEO 分数下降', r.seo.score);
  ok(r.blocking.length >= 1, '硬门阻断被记录', JSON.stringify(r.blocking));
}

console.log('4) noindex 页面 → 硬门阻断');
{
  const fx = fixture();
  fx.live[1].x.noindex = true;
  const r = s.score(s.buildChecks(), fx);
  ok(r.blocking.some((b) => b.includes('noindex')), 'noindex 触发硬门', JSON.stringify(r.blocking));
}

console.log('5) 缺 FAQPage → AEO 掉分；缺 sameAs → GEO 掉分');
{
  const fx = fixture();
  fx.faq.x.jsonld = [];
  fx.home.x.jsonld = [{ '@type': 'Organization', name: 'DORJEA', url: BASE }];
  fx.home.x.jsonldTypes = ['Organization', 'WebSite', 'BreadcrumbList'];
  const r = s.score(s.buildChecks(), fx);
  ok(r.aeo.score < 100, 'AEO 掉分', r.aeo.score);
  ok(r.geo.score < 100, 'GEO 掉分', r.geo.score);
}

console.log('\nChecks: ' + (pass + fail) + '  PASS: ' + pass + '  FAIL: ' + fail);
if (fail) process.exit(1);
