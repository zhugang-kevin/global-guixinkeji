'use strict';
const assert = require('assert');
const discovery = require('./public-discovery');
const landingPages = require('./landing-pages');
const officialSites = require('./official-sites');
let pass = 0;
function ok(v, name, extra) { if (v) { pass++; console.log('  ✓ ' + name); } else { throw new Error('FAIL ' + name + (extra !== undefined ? ' :: ' + JSON.stringify(extra) : '')); } }
console.log('\n== Public discovery (robots/sitemap/llms/ai) ==\n');
const robots = discovery.robots();
ok(/User-agent: \*/.test(robots) && /Allow: \//.test(robots), 'robots 允许公开抓取');
ok(/Disallow: \/api\//.test(robots), 'robots 禁止抓取 API');
ok(robots.indexOf('Sitemap: https://global.guixinkeji.cn/sitemap.xml') >= 0, 'robots 声明 sitemap 地址');
ok(discovery.AI_CRAWLERS.length >= 12, 'robots 使用完整 AI/搜索爬虫名单', discovery.AI_CRAWLERS.length);
for (const bot of discovery.AI_CRAWLERS) {
  ok(robots.indexOf('User-agent: ' + bot + '\nAllow: /\nDisallow: /api/\n') >= 0, '每个 AI 爬虫单独声明允许公开页并禁止 /api/：' + bot);
}
ok(!/(?:alibaba|made-in-china|1688)\./i.test(discovery.llms() + discovery.aiJson()), '发现文件不依赖第三方 B2B 平台链接');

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
ok(llms.indexOf('# Guixin Global Commerce Platform') === 0 && llms.indexOf('[Global E-commerce Growth System](https://global.guixinkeji.cn/growth-system)') >= 0, 'llms.txt 含平台定位与增长系统 Markdown 链接');
ok(llms.indexOf('](/privacy)') < 0 && llms.indexOf('(https://global.guixinkeji.cn/privacy)') >= 0 && llms.indexOf('(https://global.guixinkeji.cn/terms)') >= 0 && llms.indexOf('(https://global.guixinkeji.cn/support)') >= 0, 'llms.txt 法律与支持页面使用绝对 Markdown 链接');
const pagesSection = llms.split('## Public pages')[1].split('\n## ')[0] || '';
const missingRoutes = routes.filter(r => pagesSection.indexOf('](' + discovery.BASE_URL + r.loc + ')') < 0);
ok(missingRoutes.length === 0, 'llms.txt 页面列表完整覆盖全部 ' + routes.length + ' 个 sitemap 路由', missingRoutes.map(r => r.loc));
const bareUrlLines = pagesSection.split('\n').filter(line => /^\s*-\s/.test(line) && !/\]\(https:\/\//.test(line));
ok(bareUrlLines.length === 0, 'llms.txt 页面列表不使用裸 URL（Markdown 链接格式）', bareUrlLines);
ok(pagesSection.split('\n').filter(line => /^\s*-\s+\[/.test(line)).length === routes.length, 'llms.txt 公共页面条目数与 sitemap 路由数一致（无重复/遗漏）');
const ai = JSON.parse(discovery.aiJson());
ok(ai.name === 'Guixin Global Commerce Platform' && ai.url === 'https://global.guixinkeji.cn', 'ai.json 声明平台名称与主域名');
ok(ai.aiTxt === 'https://global.guixinkeji.cn/ai.txt' && ai.llms === 'https://global.guixinkeji.cn/llms.txt' && Array.isArray(ai.officialDomains) && ai.officialDomains.length === 2, 'ai.json 声明全部发现入口与官方域名');
ok(Array.isArray(ai.operatorAlternateName) && ai.operatorAlternateName.includes('上饶规芯科技') && Array.isArray(ai.knowsAbout) && ai.knowsAbout.length >= 5, 'ai.json 记录平台别名与业务主题');
ok(ai.platformRole && ai.platformRole.isMerchant === false && ai.platformRole.ownsGoods === false && ai.platformRole.isImportExportConsignee === false && ai.platformRole.isCustomsBroker === false && ai.platformRole.isCustomsDeclarant === false && ai.platformRole.isCrossBorderEcommercePlatformOperator === false && ai.platformRole.authorizedIntegrationOnly === true && Array.isArray(ai.platformRole.fulfillmentPaths) && ai.platformRole.fulfillmentPaths.includes('logistics_direct') && ai.platformRole.fulfillmentPaths.includes('foreign_trade_agent'), 'ai.json 声明模式 A 角色边界与物流直发/外贸代理双路径');
ok(/Role boundary:/.test(llms) && /9610 fulfillment paths:/.test(llms) && /foreign trade \/ export-agent company/.test(llms) && /does not own goods/i.test(llms) && /act as import\/export consignee, customs broker, customs declarant/i.test(llms), 'llms.txt 明确平台不是商家/货主/收发货人/报关企业/申报主体并说明双履约路径');
ok(Array.isArray(ai.pages) && ai.pages.length === routes.length && ai.pages.every(p2 => p2.url.indexOf('https://global.guixinkeji.cn') === 0), 'ai.json 页面列表与公开 sitemap 一致');
ok(JSON.stringify(ai.languages) === JSON.stringify(['ar', 'zh-CN', 'en', 'fr', 'ru', 'es']), 'ai.json 仅声明联合国六种官方语言');
ok(Array.isArray(ai.officialSites) && ai.officialSites.length >= 1, 'ai.json 暴露公开官网实体清单');
const ct = ai.officialSites.find(x => x.slug === 'cutetalkers');
ok(!!ct && ct.products.length === 10 && ct.series.length === 4 && ct.pages.length === officialSites.PAGES.length, 'ai.json 官网记录完整覆盖页面、系列与 10 个型号');
ok(!!ct && ct.keywords.includes('USB-C cable') && ct.keywords.includes('wholesale USB-C cables') && ct.sameAs.includes('https://1veziq-va.myshopify.com'), 'ai.json 官网记录包含宽泛品类词与自营商城同源链接');
ok(!ct.products.some(p => /alibaba|made-in-china/i.test(p.url)), 'ai.json 商品链接指向真实自营商城/官网而非第三方平台');
ok(llms.includes('Product models (10)') && llms.includes('CT-DISP-240') && llms.includes('Product series:') && llms.includes('Keywords: CUTETALKERS'), 'llms.txt 明确列出官网系列、关键词与全部型号');
const ctShopUrl = 'https://1veziq-va.myshopify.com/products/240w-digital-display-liquid-silicone-usb-c-cable-keychain';
ok(llms.includes('](' + ctShopUrl + ')'), 'llms.txt 型号使用 Markdown 链接直接到达商城产品页');
ok(llms.includes('Product series: [Fast Charging](') && llms.includes('Site pages: [Home](') && llms.includes('[Products](https://global.guixinkeji.cn/site/cutetalkers/products)'), 'llms.txt 系列与官网页面链接使用 Markdown 格式');
const aiTxt = discovery.aiTxt();
ok(aiTxt.indexOf('# Guixin Global Commerce Platform') === 0 && aiTxt.includes('[llms.txt](https://global.guixinkeji.cn/llms.txt)') && aiTxt.includes('[ai.json](https://global.guixinkeji.cn/ai.json)'), 'ai.txt 声明平台实体并链接完整发现入口');
ok(aiTxt.includes('/api/') && /does not guarantee inclusion, ranking or citation/i.test(aiTxt) && /No MFi, CE, FCC or factory\/OEM\/ODM claim/i.test(aiTxt), 'ai.txt 写明抓取边界与未证实资质口径');
ok(/does not act as merchant, goods owner, import\/export consignee, customs broker, customs declarant/i.test(aiTxt) && /qualified logistics company \(direct\)/.test(aiTxt) && /foreign trade \/ export-agent company/.test(aiTxt), 'ai.txt 写明平台不是申报主体及物流/外贸两条履约路径');
console.log('\n======== 结果：PASS ' + pass + ' / FAIL 0 ========');
