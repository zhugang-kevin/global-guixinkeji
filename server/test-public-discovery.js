'use strict';
const assert = require('assert');
const discovery = require('./public-discovery');
const landingPages = require('./landing-pages');
const officialSites = require('./official-sites');
let pass = 0;
function ok(v, name, extra) { if (v) { pass++; console.log('  ✓ ' + name); } else { throw new Error('FAIL ' + name + (extra !== undefined ? ' :: ' + JSON.stringify(extra) : '')); } }
console.log('\n== Public discovery (robots/sitemap/llms) ==\n');
const robots = discovery.robots();
ok(/User-agent: \*/.test(robots) && /Allow: \//.test(robots), 'robots 允许公开抓取');
ok(/Disallow: \/api\//.test(robots), 'robots 禁止抓取 API');
ok(robots.indexOf('Sitemap: https://global.guixinkeji.cn/sitemap.xml') >= 0, 'robots 声明 sitemap 地址');

const routes = discovery.listPublicRoutes();
const locs = routes.map(r => r.loc);
ok(new Set(locs).size === locs.length, 'sitemap 路径不重复');
ok(locs.includes('/') && locs.includes('/growth-system') && locs.includes('/lp'), '包含首页/增长系统/模板库');
ok(locs.includes('/privacy') && locs.includes('/terms') && locs.includes('/support'), '包含法律与支持页面');
for (const t of landingPages.list()) ok(locs.includes('/lp/' + t.slug), '包含行业模板 /lp/' + t.slug);
for (const s of officialSites.list()) {
  for (const page of officialSites.PAGES) ok(locs.includes('/site/' + s.slug + (page.key ? '/' + page.key : '')), '包含官网页面 /site/' + s.slug + (page.key ? '/' + page.key : ''));
}
ok(!locs.some(l => l.startsWith('/api')), 'sitemap 不包含 API 路径');

const xml = discovery.sitemap();
ok(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>') && /<\/urlset>\s*$/.test(xml), 'sitemap XML 结构完整');
ok(locs.every(l => xml.indexOf('<loc>https://global.guixinkeji.cn' + l + '</loc>') >= 0), 'sitemap 每个路径都有绝对 URL');
ok(!/&(?!amp;|lt;|gt;|quot;|apos;)/.test(xml), 'sitemap XML 特殊字符已转义');

const llms = discovery.llms();
ok(llms.indexOf('# Guixin Global Commerce Platform') === 0 && llms.indexOf('https://global.guixinkeji.cn/growth-system') >= 0, 'llms.txt 含平台定位与增长系统链接');
ok(llms.indexOf('/privacy') >= 0 && llms.indexOf('/terms') >= 0 && llms.indexOf('/support') >= 0, 'llms.txt 含法律与支持页面');
const ai = JSON.parse(discovery.aiJson());
ok(ai.name === 'Guixin Global Commerce Platform' && ai.url === 'https://global.guixinkeji.cn', 'ai.json 声明平台名称与主域名');
ok(Array.isArray(ai.pages) && ai.pages.length === routes.length && ai.pages.every(p2 => p2.url.indexOf('https://global.guixinkeji.cn') === 0), 'ai.json 页面列表与公开 sitemap 一致');
ok(JSON.stringify(ai.languages) === JSON.stringify(['ar', 'zh-CN', 'en', 'fr', 'ru', 'es']), 'ai.json 仅声明联合国六种官方语言');
console.log('\n======== 结果：PASS ' + pass + ' / FAIL 0 ========');
