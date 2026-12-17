'use strict';
const fs = require('fs');
const path = require('path');
const themeDir = path.join(__dirname, '..', 'shopify-3c-v1');
let pass = 0, fail = 0;
function ok(c, name, extra) { if (c) { pass++; console.log('  ✓ ' + name); } else { fail++; console.log('  ✗ ' + name + (extra !== undefined ? ' :: ' + JSON.stringify(extra).slice(0, 240) : '')); } }
console.log('\n== 3C Theme Skeleton V1 ==\n');
const required = ['layout/theme.liquid', 'config/settings_schema.json', 'config/settings_data.json', 'sections/header.liquid', 'sections/footer.liquid', 'sections/main-hero.liquid', 'sections/product-specs.liquid', 'sections/collection-grid.liquid', 'sections/compatibility-center.liquid', 'snippets/spec-table.liquid', 'snippets/product-card.liquid', 'templates/index.json', 'templates/product.json', 'templates/collection.json', 'templates/page.compatibility.json', 'assets/theme.css', 'assets/compatibility.js', 'locales/en.default.json'];
for (const rel of required) ok(fs.existsSync(path.join(themeDir, rel)), '存在 ' + rel);
for (const rel of ['config/settings_schema.json', 'config/settings_data.json', 'templates/index.json', 'templates/product.json', 'templates/collection.json', 'templates/page.compatibility.json', 'locales/en.default.json']) {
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
console.log('\n======== 结果：PASS ' + pass + ' / FAIL ' + fail + ' ========');
process.exit(fail ? 1 : 0);
