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
const headerExtra = fs.readFileSync(path.join(themeDir, 'sections/header.liquid'), 'utf8');
ok(headerExtra.includes('data-search-open') && headerExtra.includes('C3SearchModal') && headerExtra.includes('data-cart-open') && headerExtra.includes('C3CartDrawer'), 'Header 含搜索面板与抽屉购物车入口及可访问属性');
ok(layout.includes('cart-drawer') && layout.includes("compatibility.js' | asset_url") && layout.includes('window.c3ThemeConfig'), 'Layout 渲染抽屉购物车、主题配置与兼容性脚本');
const cardSrcExtra = fs.readFileSync(path.join(themeDir, 'snippets/product-card.liquid'), 'utf8');
ok(cardSrcExtra.includes('c3-product-hover') && cardSrcExtra.includes('c3-quick-add-form') && cardSrcExtra.includes('c3-price-compare'), '商品卡支持悬浮第二图、划线价与真实快速加购表单');
ok(themeJs.includes("cart/add.js") && themeJs.includes("cart/change.js") && themeJs.includes('FormData') && themeJs.includes('c3-cart-open') && themeJs.includes('c3-search-open'), '主题脚本支持真实加入购物车、购物车改单与搜索/购物车抽屉状态');
ok(themeJs.includes('IntersectionObserver') && themeJs.includes('data-c3-gallery-thumb') && themeJs.includes('data-c3-filter-form') && themeJs.includes('data-reveal'), '主题脚本支持滚动揭示、图库切换与集合筛选');
const productSrcExtra = fs.readFileSync(path.join(themeDir, 'sections/product-specs.liquid'), 'utf8');
ok(productSrcExtra.includes('data-c3-gallery') && productSrcExtra.includes('data-c3-gallery-main') && productSrcExtra.includes('c3-product-highlights') && productSrcExtra.includes('data-sticky-atc'), '商品页含主图图库、规格亮点与吸底加购');
const collSrcExtra = fs.readFileSync(path.join(themeDir, 'sections/collection-grid.liquid'), 'utf8');
ok(collSrcExtra.includes('data-c3-filter-form') && collSrcExtra.includes('collection.filters') && collSrcExtra.includes('name="sort_by"') && collSrcExtra.includes('data-c3-filter-toggle'), '集合页含真实过滤、排序与移动筛选开关');
const indexExtra = JSON.parse(fs.readFileSync(path.join(themeDir, 'templates/index.json'), 'utf8'));
ok(['story', 'collections', 'compat-band'].every(k => indexExtra.order.includes(k)) && ['editorial-story', 'collection-showcase', 'compatibility-band'].every(t => Object.values(indexExtra.sections).some(x => x.type === t)), '首页包含编辑故事、场景系列与兼容性引导新 sections');
for (const relExtra of ['sections/editorial-story.liquid', 'sections/collection-showcase.liquid', 'sections/compatibility-band.liquid', 'sections/cart-drawer.liquid']) {
  ok(fs.existsSync(path.join(themeDir, relExtra)), '存在 ' + relExtra);
}
for (const tokenExtra of ['--c3-night', '.c3-hero-stats', '.c3-collection-layout', '.c3-cart-drawer', '.c3-search-modal', '.c3-sticky-atc', '.c3-showcase-grid', '[data-reveal]']) {
  ok(themeCss.includes(tokenExtra), '视觉系统包含 ' + tokenExtra);
}
ok(themeCss.includes('color-mix(in srgb, var(--c3-accent)') && !themeCss.includes('#0f766e'), '视觉系统使用可配置主色派生令牌并采用新版 Signal Grid 配色');
const robotsTpl = fs.readFileSync(path.join(themeDir, 'templates/robots.txt.liquid'), 'utf8');
ok(robotsTpl.includes('User-agent: GPTBot') && robotsTpl.includes('User-agent: ClaudeBot') && robotsTpl.includes('User-agent: PerplexityBot') && robotsTpl.includes('User-agent: OAI-SearchBot') && robotsTpl.includes('User-agent: CCBot') && robotsTpl.includes('Sitemap: {{ shop.url }}/sitemap.xml'), 'robots 模板允许主流 AI 爬虫并声明 sitemap');
ok(layout.includes('max-image-preview:large') && layout.includes('og:image') && layout.includes('twitter:card') && layout.includes('hreflang="x-default"') && layout.includes('og:locale:alternate'), 'Layout 具备 robots/og:image/Twitter/hreflang 元信息');
ok(prod.includes('"keywords"') && prod.includes('"category"') && prod.includes('BreadcrumbList'), '商品页结构化数据含关键词、分类与面包屑');
const colSnippet = fs.readFileSync(path.join(themeDir, 'snippets/structured-data-collection.liquid'), 'utf8');
const artSnippet = fs.readFileSync(path.join(themeDir, 'snippets/structured-data-article.liquid'), 'utf8');
const blogSnippet = fs.readFileSync(path.join(themeDir, 'snippets/structured-data-blog.liquid'), 'utf8');
const globalSnippet = fs.readFileSync(path.join(themeDir, 'snippets/structured-data-global.liquid'), 'utf8');
ok(colSnippet.includes('BreadcrumbList') && colSnippet.includes('inLanguage'), '集合结构化数据含面包屑与语言');
ok(artSnippet.includes('isPartOf') && artSnippet.includes('datePublished') && artSnippet.includes('BreadcrumbList'), '文章结构化数据含所属博客、发布时间与面包屑');
ok(blogSnippet.includes('BreadcrumbList') && globalSnippet.includes('contactPoint') && globalSnippet.includes('sameAs') && globalSnippet.includes('SearchAction'), '博客/全局结构化数据含面包屑、联系点、同源标识与站内搜索');
ok(collSrcExtra.includes('ItemList') && fs.readFileSync(path.join(themeDir, 'sections/main-blog.liquid'), 'utf8').includes('ItemList'), '集合与博客列表输出 ItemList 结构化数据');
ok(faq.includes('c3_faq_skip_ld') && faq.includes('guixin_seo.structured_data.value contains'), 'FAQ 区块避免与已写入的 FAQPage 结构化数据重复');
console.log('\n======== 结果：PASS ' + pass + ' / FAIL ' + fail + ' ========');
process.exit(fail ? 1 : 0);
