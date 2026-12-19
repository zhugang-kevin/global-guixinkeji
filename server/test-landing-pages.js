'use strict';
const assert = require('assert');
const lp = require('./landing-pages');
let pass = 0;
function ok(v, name, extra) { if (v) { pass++; console.log('  ✓ ' + name); } else { throw new Error('FAIL ' + name + (extra !== undefined ? ' :: ' + JSON.stringify(extra) : '')); } }
(async () => {
  console.log('\n== 多行业 Landing Page 模板库 ==\n');
  const items = lp.list();
  ok(items.length >= 6, '至少 6 个行业模板', items.map(x => x.slug));
  ok(items.some(x => x.slug === 'electronics') && items.some(x => x.slug === 'beauty') && items.some(x => x.slug === 'home') && items.some(x => x.slug === 'b2b') && items.some(x => x.slug === 'apparel') && items.some(x => x.slug === 'food') && items.some(x => x.slug === 'saas'), '覆盖 3C/美妆/家居/B2B/服饰/食品/SaaS');
  const gallery = lp.renderGallery();
  ok(gallery.includes('<!doctype html>') && gallery.includes('/lp/electronics') && gallery.includes('/lp/beauty') && gallery.includes('/lp/saas'), '模板库首页列出所有模板链接');
  for (const item of items) {
    const tpl = lp.get(item.slug);
    ok(!!tpl, '模板配置存在：' + item.slug);
    const html = lp.renderTemplate(tpl);
    ok(html.startsWith('<!doctype html>') && html.includes('<meta name="viewport"'), item.slug + ' 输出完整 HTML 与 viewport');
    ok(html.includes('<title>') && html.includes('rel="canonical"') && html.includes('property="og:title"'), item.slug + ' 具备 SEO / OG 元信息');
    ok(html.includes('application/ld+json') && html.includes('FAQPage'), item.slug + ' 输出 FAQPage JSON-LD');
    ok(html.includes('id="lp-lead-form"') && html.includes('/api/delivery/intake') && html.includes('name="consent"') && html.includes('name="website"'), item.slug + ' 含留资表单与防垃圾字段');
    ok(html.includes('lp-hero') && html.includes('lp-visual-card'), item.slug + ' 渲染 Hero 与视觉卡片');
    ok(!/<script[^>]*src=/i.test(html), item.slug + ' 不依赖外部脚本');
  }
  const elec = lp.renderTemplate(lp.get('electronics'));
  ok(elec.includes('lp-skip') && elec.includes('id="lp-main"') && elec.includes('lp-mobile-nav') && elec.includes('aria-label="Mobile navigation"'), '落地页具备跳转到正文、移动端导航与可访问标签');
  ok(elec.includes(':focus-visible') && elec.includes('prefers-reduced-motion'), '落地页具备可见焦点环与减少动画适配');
  const arHtml = lp.renderTemplate(Object.assign({}, lp.get('home'), { lang: 'ar' }));
  ok(/<html lang="ar" dir="rtl">/.test(arHtml), '阿拉伯语落地页输出 RTL 方向');
  ok(elec.includes('/uploads/cutetalkers/products/display-240w/display-240w-01.jpg'), '3C 模板使用平台托管产品图槽位');
  const xss = lp.renderTemplate({ slug: 'x', name: 'X', layout: 'tech', palette: {}, seo: { title: '<script>alert(1)</script>', description: '"><img src=x>' }, hero: { title: '<b>bad</b>', subtitle: 'x' }, lead: { category: 'x' } });
  ok(!xss.includes('<script>alert(1)</script>') && xss.includes('&lt;script&gt;alert(1)&lt;/script&gt;'), '配置文本 HTML 转义，不执行注入');
  ok(lp.get('no-such-slug') === null, '未知模板返回 null');
  console.log('\n======== 结果：PASS ' + pass + ' / FAIL 0 ========');
  process.exit(0);
})().catch(e => { console.error(e.message || e); process.exit(1); });
