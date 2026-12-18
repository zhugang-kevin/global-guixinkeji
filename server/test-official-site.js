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
  const xss = sites.renderPage({ slug: 'x', name: '<b>X</b>', palette: {}, brand: {}, seo: { title: '<script>x</script>', description: '" onload="x' }, hero: { title: '<img src=x onerror=1>', subtitle: 'x' } }, '');
  ok(!xss.includes('<script>x</script>') && xss.includes('&lt;script&gt;x&lt;/script&gt;'), '配置输出 HTML 转义');
  console.log('\n======== 结果：PASS ' + pass + ' / FAIL 0 ========');
  process.exit(0);
})().catch(e => { console.error(e.message || e); process.exit(1); });
