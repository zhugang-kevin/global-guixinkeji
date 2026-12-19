'use strict';
const fs = require('fs');
const path = require('path');
const themeDir = path.join(__dirname, '..', 'shopify-3c-v1');
let pass = 0, fail = 0;
function ok(c, name, extra) { if (c) { pass++; console.log('  ✓ ' + name); } else { fail++; console.log('  ✗ ' + name + (extra !== undefined ? ' :: ' + JSON.stringify(extra).slice(0, 240) : '')); } }
console.log('\n== 3C Theme Skeleton V1 ==\n');
const required = ['layout/theme.liquid', 'config/settings_schema.json', 'config/settings_data.json', 'sections/header.liquid', 'sections/footer.liquid', 'sections/main-hero.liquid', 'sections/product-specs.liquid', 'sections/collection-grid.liquid', 'sections/compatibility-center.liquid', 'sections/value-props.liquid', 'sections/featured-collection.liquid', 'sections/faq-accordion.liquid', 'sections/main-page.liquid', 'sections/main-blog.liquid', 'sections/main-article.liquid', 'snippets/spec-table.liquid', 'snippets/product-card.liquid', 'snippets/structured-data-global.liquid', 'snippets/structured-data-collection.liquid', 'snippets/structured-data-blog.liquid', 'snippets/structured-data-article.liquid', 'snippets/structured-data-page.liquid', 'templates/index.json', 'templates/product.json', 'templates/collection.json', 'templates/page.json', 'templates/page.compatibility.json', 'templates/blog.json', 'templates/article.json', 'assets/theme.css', 'assets/theme.js', 'assets/compatibility.js', 'locales/en.default.json'];
for (const rel of required) ok(fs.existsSync(path.join(themeDir, rel)), '存在 ' + rel);
for (const rel of ['config/settings_schema.json', 'config/settings_data.json', 'templates/index.json', 'templates/product.json', 'templates/collection.json', 'templates/page.json', 'templates/page.compatibility.json', 'templates/blog.json', 'templates/article.json', 'locales/en.default.json']) {
  let good = true; try { JSON.parse(fs.readFileSync(path.join(themeDir, rel), 'utf8')); } catch (e) { good = false; }
  ok(good, 'JSON 合法 ' + rel);
}
const spec = fs.readFileSync(path.join(themeDir, 'snippets/spec-table.liquid'), 'utf8');
ok(spec.includes('c3_specs.connectorFrom') && spec.includes('c3_specs.powerW') && spec.includes('Not provided'), '商品规格读取 c3_specs metafields，缺失显示 Not provided');
const prod = fs.readFileSync(path.join(themeDir, 'sections/product-specs.liquid'), 'utf8');
ok(prod.includes("form 'product'") && prod.includes("render 'spec-table'"), '商品页含真实 Shopify 商品表单与规格表');
const compat = fs.readFileSync(path.join(themeDir, 'sections/compatibility-center.liquid'), 'utf8');
ok(compat.includes('data-c3-compat') && compat.includes('c3_specs.powerW') && compat.includes('Select a device type'), '兼容性页面只读取真实 metafields 并要求选择设备');
const js = fs.readFileSync(path.join(themeDir, 'assets/compatibility.js'), 'utf8');
ok(js.includes('PROFILES') && js.includes('Connector specs are not provided') && js.includes('unknown'), '前端兼容脚本缺失属性返回 unknown，不伪造 verified');
ok(!/aggregateRating|reviewCount|fake/i.test(prod + compat + js), '模板不含虚假评分/评论数据');
const header = fs.readFileSync(path.join(themeDir, 'sections/header.liquid'), 'utf8');
ok(header.includes("linklists['main-menu']") && header.includes('link.links') && header.includes('c3-subnav'), 'Header 读取 main-menu 并显示子菜单');
const footer = fs.readFileSync(path.join(themeDir, 'sections/footer.liquid'), 'utf8');
ok(footer.includes("linklists['footer']") && footer.includes('/pages/contact') && !footer.includes('/pages/support'), 'Footer 支持菜单或政策链接，不保留失效的 support 链接');
const layout = fs.readFileSync(path.join(themeDir, 'layout/theme.liquid'), 'utf8');
ok(layout.includes("render 'structured-data-global'") && layout.includes('structured-data-collection') && layout.includes('structured-data-article') && layout.includes('guixin_seo.structured_data'), 'Layout 输出全局/集合/文章结构化数据并读取 SEO metafield');
const index = JSON.parse(fs.readFileSync(path.join(themeDir, 'templates/index.json'), 'utf8'));
ok(['hero','values','featured','faq'].every(k => index.order.includes(k)) && index.sections.values && index.sections.featured, '首页模板包含 Hero、价值卡片、精选集合和 FAQ');
const faq = fs.readFileSync(path.join(themeDir, 'sections/faq-accordion.liquid'), 'utf8');
ok(faq.includes('FAQPage') && faq.includes('block.settings.question'), 'FAQ Section 输出 FAQPage 结构化数据');
ok(layout.includes('dir="{% if request.locale.iso_code == \'ar\' %}rtl{% else %}ltr{% endif %}"') && layout.includes('c3-skip-link') && layout.includes("asset_url | script_tag") === false && layout.includes("theme.js' | asset_url"), '布局支持 RTL、跳过导航并加载主题交互脚本');
ok(header.includes('data-menu-toggle') && header.includes('C3MobileMenu') && header.includes('data-menu-close') && header.includes('aria-expanded'), 'Header 具备移动菜单开关与可访问状态');
const themeJs = fs.readFileSync(path.join(themeDir, 'assets/theme.js'), 'utf8');
ok(themeJs.includes('setOpen') && themeJs.includes('Escape') && themeJs.includes('c3-menu-open'), '移动菜单支持键盘关闭与滚动锁定脚本');
const themeCss = fs.readFileSync(path.join(themeDir, 'assets/theme.css'), 'utf8');
ok(themeCss.includes(':focus-visible') && themeCss.includes('prefers-reduced-motion') && themeCss.includes('.c3-mobile-menu') && themeCss.includes('@media (max-width: 900px)'), '主题 CSS 含焦点环、动效减弱、移动菜单与响应式断点');
const settings = JSON.parse(fs.readFileSync(path.join(themeDir, 'config/settings_schema.json'), 'utf8'));
ok(settings[1].settings.some(x => x.id === 'accent_color') && settings[1].settings.some(x => x.id === 'background_color'), '主题支持配置主色与页面背景色');
console.log('\n======== 结果：PASS ' + pass + ' / FAIL ' + fail + ' ========');
process.exit(fail ? 1 : 0);
