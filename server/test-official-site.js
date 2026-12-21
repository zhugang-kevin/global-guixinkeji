'use strict';
const assert = require('assert');
const sites = require('./official-sites');
let pass = 0;
function ok(v, name, extra) { if (v) { pass++; console.log('  ✓ ' + name); } else { throw new Error('FAIL ' + name + (extra !== undefined ? ' :: ' + JSON.stringify(extra) : '')); } }
(async () => {
  console.log('\n== 品牌官网模板 CUTETALKERS ==\n');
  const list = sites.list();
  ok(list.length >= 1 && list[0].slug === 'cutetalkers', '官网模板已加载');
  const site = sites.get('cutetalkers');
  const pages = ['', 'products', 'manufacturing', 'scenarios', 'news', 'contact'];
  for (const page of pages) {
    const html = sites.renderPage(site, page);
    ok(typeof html === 'string' && html.startsWith('<!doctype html>'), '页面可渲染：/' + (page || 'home'));
    ok(html.includes('<meta name="viewport"') && html.includes('rel="canonical"') && html.includes('og:title'), page + ' 含 viewport/SEO/OG');
    ok(html.includes('application/ld+json') && html.includes('CUTETALKERS'), page + ' 含 Organization JSON-LD 与品牌');
    ok(html.includes('id="osNav"') && html.includes('osBurger') && html.includes('os-footer'), page + ' 有导航与页脚');
    ok(!/<script[^>]*src=/i.test(html), page + ' 无外部脚本依赖');
  }
  const home = sites.renderPage(site, '');
  ok(home.includes('/uploads/cutetalkers/products/display-240w/display-240w-01.jpg') && home.includes('One cable.'), '首页 Hero 使用真实产品图与主标题');
  ok(home.includes('https://1veziq-va.myshopify.com'), '官网与 Shopify 商城互链');
  const products = sites.renderPage(site, 'products');
  ok(products.includes('240W Digital Display Liquid Silicone USB-C Cable') && products.includes('https://1veziq-va.myshopify.com/products/240w-digital-display-liquid-silicone-usb-c-cable-keychain'), '产品页含真实型号与 Shopify 商品链接');
  ok((products.match(/class="os-prod"/g) || []).length === 10, '产品页展示 10 个商品');
  const manufacturing = sites.renderPage(site, 'manufacturing');
  ok(manufacturing.includes('Inspectable details') && manufacturing.includes('Product specification sheet'), '工厂品控页含流程与可核验资料模块');
  const news = sites.renderPage(site, 'news');
  ok(news.includes('How to choose a 240W USB-C cable') && news.includes('USB4 40Gbps and 8K video'), '新闻页含选购指南文章');
  const contact = sites.renderPage(site, 'contact');
  ok(contact.includes('id="osLeadForm"') && contact.includes('/api/delivery/intake') && contact.includes('name="consent"') && contact.includes('name="website"'), '联系页表单接入公开需求接口');
  ok(sites.renderPage(site, 'nope') === null, '未知页面返回 null');

  function ldNodes(html) {
    const out = [];
    for (const m of String(html).matchAll(/<script[^>]+type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/g)) {
      const obj = JSON.parse(m[1]);
      for (const n of (obj['@graph'] || [obj])) out.push(n);
    }
    return out;
  }
  const homeNodes = ldNodes(home);
  const homeOrg = homeNodes.find(n => n['@type'] === 'Organization');
  ok(homeOrg && homeOrg.sameAs && homeOrg.sameAs.includes('https://1veziq-va.myshopify.com') && homeOrg.contactPoint && homeOrg.knowsAbout && homeOrg.knowsAbout.length >= 10,
    'Organization 实体连接自营商城、联系点与品类知识，不只写品牌名', homeOrg && { sameAs: homeOrg.sameAs, knowsAbout: (homeOrg.knowsAbout || []).length });
  ok(homeOrg && homeOrg.hasOfferCatalog && homeOrg.hasOfferCatalog.itemListElement.length === 4, 'Organization 通过 OfferCatalog 连接产品系列');
  ok(home.includes('name="keywords"') && home.includes('USB-C charging cable') && home.includes('/products#series-fast-charging'), '首页输出宽泛品类关键词与系列内部链接');
  ok(home.includes('View all 10 models') && !home.includes('阅读全文') && !home.includes('探索系列'), '英文官网 CTA 与产品数量一致，无中文残留');

  const prodNodes = ldNodes(products);
  const collection = prodNodes.find(n => n['@type'] === 'CollectionPage');
  const itemList = prodNodes.find(n => n['@type'] === 'ItemList');
  const productEntities = prodNodes.filter(n => n['@type'] === 'Product');
  const faq = prodNodes.find(n => n['@type'] === 'FAQPage');
  ok(collection && collection.mainEntity && /#product-list$/.test(collection.mainEntity['@id']), 'CollectionPage.mainEntity 连接到完整产品 ItemList');
  ok(itemList && itemList.numberOfItems === 10 && itemList.itemListElement.length === 10, 'ItemList 完整覆盖 10 个型号');
  ok(productEntities.length === 10 && productEntities.every(p => p.sku && p.brand && p.brand.name === 'CUTETALKERS' && /^https:\/\//.test(p.url)), '每个型号都有独立 Product 实体、SKU、品牌与绝对 URL');
  ok(faq && faq.mainEntity.length >= 3 && /certif/i.test(JSON.stringify(faq)), 'FAQPage 覆盖系列/购买/认证口径且不宣称未证实认证');
  ok(products.includes('id="series-fast-charging"') && products.includes('id="series-travel-carry"') && products.includes('href="#series-fast-charging"'), '产品页提供按系列浏览目录与锚点');
  ok((products.match(/View 240W Digital Display Liquid Silicone USB-C Cable in store/g) || []).length >= 2 && !products.includes('在商城查看'), '商品链接使用包含型号的可理解锚文本');
  ok(products.includes('/manufacturing') && products.includes('/scenarios') && products.includes('/news'), '产品页内部链接到品控、批发合作与博客指南');
  ok(!products.includes('alibaba.') && !products.includes('made-in-china.'), '官网列表不依赖第三方 B2B 平台链接');

  const newsNodes = ldNodes(news);
  const posts = newsNodes.filter(n => n['@type'] === 'BlogPosting');
  ok(posts.length === 3 && posts.every(p => p.headline && p.datePublished && p.author && p.publisher && p.articleBody), '新闻页为每篇文章输出 BlogPosting 实体与正文');
  ok(news.includes('/products') && news.includes('Browse all products'), '新闻页回链完整产品目录');

  const aliasSite = JSON.parse(JSON.stringify(site));
  aliasSite.brand.alternateName = 'CuteTalkers Test Alias';
  aliasSite.brand.legalName = 'Alias Test Company Ltd';
  aliasSite.brand.sameAs = ['https://example.com/brand-profile'];
  const aliasHome = sites.renderPage(aliasSite, '');
  const aliasOrg = ldNodes(aliasHome).find(n => n['@type'] === 'Organization');
  ok(aliasOrg.alternateName === 'CuteTalkers Test Alias' && aliasOrg.legalName === 'Alias Test Company Ltd' && aliasOrg.sameAs.includes('https://example.com/brand-profile'),
    '已核实的别名/法定主体/sameAs 字段可写入 Organization 结构化数据', aliasOrg && { alternateName: aliasOrg.alternateName, legalName: aliasOrg.legalName, sameAs: aliasOrg.sameAs });

  const xss = sites.renderPage({ slug: 'x', name: '<b>X</b>', palette: {}, brand: {}, seo: { title: '<script>x</script>', description: '" onload="x' }, hero: { title: '<img src=x onerror=1>', subtitle: 'x' } }, '');
  ok(!xss.includes('<script>x</script>') && xss.includes('&lt;script&gt;x&lt;/script&gt;'), '配置输出 HTML 转义');
  console.log('\n======== 结果：PASS ' + pass + ' / FAIL 0 ========');
  process.exit(0);
})().catch(e => { console.error(e.message || e); process.exit(1); });
