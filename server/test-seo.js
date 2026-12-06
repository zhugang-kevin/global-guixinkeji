// ============================================================
// test-seo.js — SEO/GEO/AEO/AIEO 审计器测试（真实核对，非假象）
// 运行：node test-seo.js
// ============================================================
const seo = require('./seo-auditor');

let pass = 0, fail = 0; const fails = [];
function ok(name, cond) { if (cond) { pass++; console.log('  ✓ ' + name); } else { fail++; fails.push(name); console.log('  ✗ ' + name); } }

console.log('\n[SEO/GEO/AEO/AIEO 审计器测试]');

// 判据数量诚实可见
ok('审计判据存在且为可引用子集', seo.CHECKS.length >= 15 && seo.CHECKS.length <= 60);

// 一个「好」页面应全部通过
const good = {
  title: 'Handmade Tibetan Silver Bracelet | Himalayan Craft',
  metaDescription: 'A handmade Tibetan silver bracelet crafted by a Tibetan cooperative. Ethically sourced, no religious motifs.',
  lang: 'en',
  canonical: 'https://shop.example.com/p/bracelet',
  hreflang: [
    { hreflang: 'x-default', href: 'https://shop.example.com/p/bracelet' },
    { hreflang: 'en', href: 'https://shop.example.com/en/p/bracelet' },
    { hreflang: 'zh', href: 'https://shop.example.com/zh/p/bracelet' }
  ],
  robots: 'index,follow',
  og: { title: 'x', description: 'y', image: 'z' },
  jsonLd: [{ '@type': 'Organization', address: { streetAddress: 'Lhasa' } }],
  viewport: true,
  images: { total: 2, withAlt: 2 },
  h1: ['Handmade Tibetan Silver Bracelet'],
  bodyText: '...',
  https: true,
  orgSchema: true,
  faqSchema: true,
  hasFaqText: true,
  author: 'Tibet OPC Coop'
};
const g = seo.audit(good);
ok('好页面审计返回 ok', g.ok === true);
ok('好页面通过全部判据', g.passed === g.total && g.failed === 0);
ok('好页面得分 100', g.score === 100);
ok('分类得分齐全(SEO/GEO/AEO/AIEO)', ['SEO', 'GEO', 'AEO', 'AIEO'].every(c => g.byCategory[c].total > 0));

// 一个「坏」页面应暴露失败
const bad = {
  title: 'x', metaDescription: '', lang: '', canonical: null, hreflang: [],
  robots: 'noindex', og: {}, jsonLd: [], viewport: false,
  images: { total: 1, withAlt: 0 }, h1: [], bodyText: '', https: false,
  orgSchema: false, faqSchema: false, hasFaqText: false, author: ''
};
const b = seo.audit(bad);
ok('坏页面存在失败项', b.failed > 0 && b.score < 100);

// HTML 真实提取（正则解析，非假）
const html = `<!DOCTYPE html><html lang="en"><head>
<title>Test Page</title>
<meta name="description" content="A real description longer than fifty characters for the audit test page.">
<link rel="canonical" href="https://x.com/p">
<link rel="alternate" hreflang="x-default" href="https://x.com/p">
<link rel="alternate" hreflang="en" href="https://x.com/en/p">
<meta property="og:title" content="Test Page">
<meta name="robots" content="index,follow">
<meta name="viewport" content="width=device-width, initial-scale=1">
<script type="application/ld+json">{"@type":"Organization","address":{"streetAddress":"Lhasa"}}</script>
</head><body>
<h1>Test Page</h1>
<img src="a.jpg" alt="bracelet">
</body></html>`;
const m = seo.extractMeta(html);
ok('extractMeta 提取 title', m.title === 'Test Page');
ok('extractMeta 提取 lang', m.lang === 'en');
ok('extractMeta 提取 canonical', m.canonical === 'https://x.com/p');
ok('extractMeta 提取 hreflang×2', m.hreflang.length === 2);
ok('extractMeta 提取 orgSchema', m.orgSchema === true);
ok('extractMeta 提取 og:title', m.og.title === 'Test Page');
ok('extractMeta 统计图片 alt', m.images.total === 1 && m.images.withAlt === 1);

const ah = seo.auditHtml(html, 'https://x.com/p');
ok('auditHtml 端到端返回 ok', ah.ok === true && ah.total === seo.CHECKS.length);
ok('auditHtml 提取后通过多数判据', ah.passed >= 8);

console.log(`\nSEO 审计器测试：通过 ${pass} / 失败 ${fail}`);
if (fail) { console.log('失败项：', fails.join(' | ')); process.exit(1); }
