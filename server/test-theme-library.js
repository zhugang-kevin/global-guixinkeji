// ============================================================
// test-theme-library.js — 多行业主题库、页面级定制 schema 与 UI/UX 服务选项
// ============================================================
'use strict';
require('./test-setup');
process.env.SSO_SECRET = process.env.SSO_SECRET || 'theme-library-test-sso';
require('./test-isolate');
const fs = require('fs');
const path = require('path');
const themePackages = require('./theme-packages');
const delivery = require('./shopify-delivery-core');

const ROOT = path.join(__dirname, '..');
let pass = 0, fail = 0;
function ok(cond, msg, extra) {
  if (cond) { pass++; console.log('  ✅ ' + msg); }
  else { fail++; console.log('  ❌ ' + msg + (extra === undefined ? '' : ' → ' + JSON.stringify(extra))); }
}
function section(t) { console.log('\n[' + t + ']'); }
function json(file) { return JSON.parse(fs.readFileSync(file, 'utf8')); }
function schemaOf(file) {
  const s = fs.readFileSync(file, 'utf8');
  const m = s.match(/\{% schema %\}([\s\S]*?)\{% endschema %\}/);
  if (!m) return null;
  try { return JSON.parse(m[1]); } catch (e) { return null; }
}
function settingIds(schema) { return (schema && schema.settings || []).map(x => x.id); }

try {
  section('A. 多行业主题包目录');
  const list = themePackages.list().filter(x => !x.legacy);
  ok(list.length >= 6, '平台提供至少 6 个行业主题包（3C/家居/服饰珠宝/户外宠物/手工艺/工厂B2B）', list.map(x => x.id));
  const expected = ['3c-v1', 'home-living-v1', 'apparel-jewelry-v1', 'outdoor-pet-v1', 'handmade-art-v1', 'b2b-factory-v1'];
  ok(expected.every(id => list.some(x => x.id === id && x.exists)), '全部行业主题目录存在且被登记');
  ok(list.every(x => x.industry && x.bestFor && x.style && x.palette && x.customizable && x.customizable.length >= 6), '每个主题都有行业、适合品类、风格、配色与可定制范围元数据');
  const accents = new Set(list.map(x => x.palette.accent));
  ok(accents.size === list.length, '每个行业主题有独立配色方案', Array.from(accents));
  ok(themePackages.defaultId() === '3c-v1', '默认主题保持 3c-v1 兼容');

  section('B. 每个主题的 collection / page / product 可定制 schema');
  const requiredTemplates = ['index.json', 'product.json', 'collection.json', 'page.json', 'page.about.json', 'page.faq.json', 'page.contact.json'];
  for (const pkg of list) {
    const root = path.join(ROOT, pkg.dir);
    const v = themePackages.validateLocal(pkg.id, root);
    ok(v.ok, pkg.name + '：本地主题包校验通过', v.validation && v.validation.output);
    ok(requiredTemplates.every(t => fs.existsSync(path.join(root, 'templates', t))), pkg.name + '：首页/集合/商品/页面模板齐全');
    const settingsSchema = json(path.join(root, 'config/settings_schema.json'));
    const brand = (settingsSchema.find(x => x.name === '品牌设置') || {}).settings || [];
    const ids = brand.map(x => x.id);
    ok(['accent_color', 'background_color', 'surface_color', 'text_color', 'muted_color', 'border_color', 'night_color', 'heading_font', 'corner_radius', 'content_width'].every(k => ids.includes(k)), pkg.name + '：全局配色/字体/圆角/宽度均可配置', ids);
    const data = json(path.join(root, 'config/settings_data.json')).current;
    ok(data.accent_color === pkg.palette.accent && data.background_color === pkg.palette.background, pkg.name + '：预设配色与目录元数据一致');

    const collectionSchema = schemaOf(path.join(root, 'sections/collection-grid.liquid'));
    const cIds = settingIds(collectionSchema);
    ok(collectionSchema && ['columns', 'products_per_page', 'show_filters', 'show_sort', 'heading_override', 'description_override', 'card_show_vendor', 'card_show_quick_add', 'card_show_second_image', 'empty_heading'].every(k => cIds.includes(k)), pkg.name + '：集合页支持列数/筛选/排序/标题描述/卡片元素定制', cIds);
    const productSchema = schemaOf(path.join(root, 'sections/product-specs.liquid'));
    const pIds = settingIds(productSchema);
    ok(productSchema && ['show_breadcrumb', 'show_vendor', 'show_sku', 'gallery_layout', 'show_thumbnails', 'show_highlights', 'show_description', 'show_assurances', 'show_specifications', 'show_spec_table', 'show_compatibility', 'show_sticky_atc', 'add_to_cart_label'].every(k => pIds.includes(k)), pkg.name + '：商品页支持图库/规格/描述/卖点/吸底加购/文案定制', pIds);
    ok(productSchema && Array.isArray(productSchema.blocks) && productSchema.blocks.some(b => b.type === 'assurance'), pkg.name + '：商品页支持添加/删除购买说明区块');
    const pageSchema = schemaOf(path.join(root, 'sections/main-page.liquid'));
    const pgIds = settingIds(pageSchema);
    ok(pageSchema && ['show_breadcrumb', 'show_title', 'width', 'tone', 'padding_top', 'padding_bottom', 'cta_label', 'cta_url'].every(k => pgIds.includes(k)), pkg.name + '：内容页面支持标题/宽度/底色/留白/按钮定制', pgIds);
    const headerSchema = schemaOf(path.join(root, 'sections/header.liquid'));
    const footerSchema = schemaOf(path.join(root, 'sections/footer.liquid'));
    ok(headerSchema && settingIds(headerSchema).includes('menu') && footerSchema && settingIds(footerSchema).includes('newsletter_heading'), pkg.name + '：页头/页脚菜单与订阅区可配置');
    const blogSchema = schemaOf(path.join(root, 'sections/main-blog.liquid'));
    const articleSchema = schemaOf(path.join(root, 'sections/main-article.liquid'));
    ok(blogSchema && settingIds(blogSchema).includes('columns') && articleSchema && settingIds(articleSchema).includes('show_tags'), pkg.name + '：博客列表与文章详情可配置');
    const collTpl = json(path.join(root, 'templates/collection.json'));
    const prodTpl = json(path.join(root, 'templates/product.json'));
    ok(Object.values(collTpl.sections).some(s => s.type === 'collection-grid') && Object.keys(collTpl.sections).length >= 2, pkg.name + '：集合模板包含可编辑主区块和可增删内容区块');
    ok(Object.values(prodTpl.sections).some(s => s.type === 'product-specs') && Object.values(prodTpl.sections).some(s => s.type === 'faq-accordion'), pkg.name + '：商品模板包含商品主区块与 FAQ 可编辑区块');
    const layoutTpl = fs.readFileSync(path.join(root, 'layout/theme.liquid'), 'utf8');
    const robotsTpl = fs.existsSync(path.join(root, 'templates/robots.txt.liquid')) ? fs.readFileSync(path.join(root, 'templates/robots.txt.liquid'), 'utf8') : '';
    const productLd = fs.readFileSync(path.join(root, 'sections/product-specs.liquid'), 'utf8');
    ok(layoutTpl.includes('og:image') && layoutTpl.includes('hreflang="x-default"') && robotsTpl.includes('User-agent: GPTBot') && robotsTpl.includes('User-agent: ClaudeBot'), pkg.name + '：含 og:image/hreflang 与 AI 爬虫 robots 模板');
    ok(productLd.includes('BreadcrumbList') && productLd.includes('"keywords"') && ids.includes('social_x'), pkg.name + '：商品页含关键词/面包屑与社交资料设置');

  }

  section('C. UI/UX 增值服务选择（建店交付项目）');
  const owner = 'theme-buyer@example.test';
  const bad = delivery.create(owner, { clientName: '服务校验客户', market: 'US', category: '家居', themePackage: 'home-living-v1', designService: 'free_magic' });
  ok(!bad.ok && bad.code === 'DESIGN_SERVICE_INVALID', '拒绝不在服务目录中的 UI/UX 服务选项');
  const created = delivery.create(owner, { clientName: '家居定制客户', market: 'US', category: '家居木作', themePackage: 'home-living-v1', designService: 'brand_visual' });
  ok(created.ok && created.project.themePackage === 'home-living-v1' && created.project.designService === 'brand_visual', '创建交付项目可选择行业主题包与品牌视觉定制服务', created);
  const updated = delivery.update(created.project.id, owner, { designService: 'ux_plus' });
  ok(updated.ok && updated.project.designService === 'ux_plus', '交付项目的 UI/UX 服务可升级为高级陪跑');
  const badTheme = delivery.create('other@example.test', { clientName: '未知主题客户', themePackage: 'not-a-theme', designService: 'theme_only' });
  ok(!badTheme.ok && badTheme.code === 'THEME_PACKAGE_UNKNOWN', '未知主题包被拒绝');
  ok(Object.keys(delivery.DESIGN_SERVICES).length === 4 && delivery.DESIGN_SERVICES.ux_plus.includes('UI/UX'), '服务目录明确区分标准主题包、品牌视觉定制与高级 UI/UX 陪跑');
} catch (e) {
  fail++;
  console.log('  ❌ 未捕获异常：' + (e && e.stack || e));
}
console.log('\n============================================');
console.log('多行业主题库与页面定制：通过 ' + pass + ' / 失败 ' + fail);
console.log('============================================');
if (fail) process.exitCode = 1;
