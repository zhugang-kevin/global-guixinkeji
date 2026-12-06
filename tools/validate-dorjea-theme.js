'use strict';

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const themeRoot = path.resolve(process.env.GUIXIN_THEME_DIR || path.join(__dirname, '..', 'dorjea-theme'));
const errors = [];
const warnings = [];
let checks = 0;

function ok(condition, message) {
  checks += 1;
  if (!condition) errors.push(message);
}

function warn(condition, message) {
  checks += 1;
  if (!condition) warnings.push(message);
}

function walk(dir, base = dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(full, base));
    else out.push(path.relative(base, full).replace(/\\/g, '/'));
  }
  return out;
}

function read(rel) {
  return fs.readFileSync(path.join(themeRoot, rel), 'utf8');
}

function parseJson(rel) {
  try {
    return JSON.parse(read(rel));
  } catch (error) {
    errors.push(`${rel}: invalid JSON (${error.message})`);
    return null;
  }
}

function getKey(obj, dotted) {
  return dotted.split('.').reduce((acc, part) => (acc && Object.prototype.hasOwnProperty.call(acc, part) ? acc[part] : undefined), obj);
}

const required = [
  'layout/theme.liquid',
  'layout/password.liquid',
  'assets/base.css',
  'assets/theme.js',
  'config/settings_schema.json',
  'config/settings_data.json',
  'locales/en.default.json',
  'templates/index.json',
  'templates/product.json',
  'templates/collection.json',
  'templates/list-collections.json',
  'templates/page.json',
  'templates/page.contact.json',
  'templates/cart.json',
  'templates/search.json',
  'templates/404.json',
  'templates/blog.json',
  'templates/article.json',
  'templates/password.liquid',
  'templates/gift_card.liquid',
  'templates/customers/login.liquid',
  'templates/customers/register.liquid',
  'templates/customers/account.liquid',
  'templates/customers/order.liquid',
  'templates/customers/addresses.liquid',
  'templates/customers/activate_account.liquid',
  'templates/customers/reset_password.liquid',
  'templates/customers/recover_customer_password.liquid'
];

for (const rel of required) ok(fs.existsSync(path.join(themeRoot, rel)), `missing required file: ${rel}`);

const files = walk(themeRoot);
const liquidFiles = files.filter((file) => file.endsWith('.liquid'));
const jsonFiles = files.filter((file) => file.endsWith('.json'));

const themeLayout = read('layout/theme.liquid');
ok(themeLayout.includes('content_for_header'), 'layout/theme.liquid must include content_for_header');
ok(themeLayout.includes('content_for_layout'), 'layout/theme.liquid must include content_for_layout');
ok(themeLayout.includes("asset_url | stylesheet_tag"), 'layout/theme.liquid must load base.css');
ok(themeLayout.includes("asset_url"), 'layout/theme.liquid must load assets');

const themeInfo = parseJson('config/settings_schema.json');
if (themeInfo) {
  ok(Array.isArray(themeInfo) && themeInfo.length > 0, 'settings_schema.json must be a non-empty array');
  ok(themeInfo[0] && themeInfo[0].name === 'theme_info', 'settings_schema.json must start with theme_info');
  ok(themeInfo[0] && themeInfo[0].theme_name, 'theme_info.theme_name is required');
}

const settingsSchema = themeInfo || [];
const settingIds = new Set();
for (const group of settingsSchema) {
  for (const setting of group.settings || []) {
    if (setting.id) settingIds.add(setting.id);
  }
}

const settingsData = parseJson('config/settings_data.json');
if (settingsData && settingsData.current) {
  for (const key of Object.keys(settingsData.current)) {
    ok(settingIds.has(key), `settings_data.json contains unknown setting: ${key}`);
  }
}

const locale = parseJson('locales/en.default.json') || {};

for (const file of jsonFiles) {
  parseJson(file);
}

const sectionSchemas = new Map();
for (const file of files.filter((item) => /^sections\/[^/]+\.liquid$/.test(item))) {
  const source = read(file);
  const schemaMatch = source.match(/\{%-?\s*schema\s*-?%\}([\s\S]*?)\{%-?\s*endschema\s*-?%\}/);
  ok(Boolean(schemaMatch), `${file}: missing {% schema %}`);
  if (!schemaMatch) continue;
  let schema;
  try {
    schema = JSON.parse(schemaMatch[1]);
  } catch (error) {
    errors.push(`${file}: invalid schema JSON (${error.message})`);
    continue;
  }
  ok(Boolean(schema.name), `${file}: schema.name is required`);
  sectionSchemas.set(path.basename(file, '.liquid'), schema);

  const ids = new Set((schema.settings || []).filter((item) => item.id).map((item) => item.id));
  for (const preset of schema.presets || []) {
    for (const block of preset.blocks || []) {
      const blockSchema = (schema.blocks || []).find((item) => item.type === block.type);
      ok(Boolean(blockSchema), `${file}: preset references unknown block type ${block.type}`);
      if (blockSchema) {
        for (const key of Object.keys(block.settings || {})) {
          ok((blockSchema.settings || []).some((item) => item.id === key), `${file}: preset block ${block.type} has unknown setting ${key}`);
        }
      }
    }
  }
  for (const setting of schema.settings || []) {
    if (setting.type === 'range') {
      ok(setting.min !== undefined && setting.max !== undefined, `${file}: range setting ${setting.id} needs min/max`);
    }
  }
}

const templates = files.filter((file) => /^templates\/[^/]+\.json$/.test(file));
for (const file of templates) {
  const data = parseJson(file);
  if (!data) continue;
  const sections = data.sections || {};
  const order = data.order || [];
  ok(Object.keys(sections).length > 0, `${file}: no sections`);
  ok(order.length === Object.keys(sections).length, `${file}: order must list every section`);
  const seen = new Set();
  for (const key of order) {
    ok(Boolean(sections[key]), `${file}: order references missing section ${key}`);
    ok(!seen.has(key), `${file}: duplicate section in order ${key}`);
    seen.add(key);
  }

  for (const [key, section] of Object.entries(sections)) {
    ok(Boolean(section.type), `${file}: section ${key} missing type`);
    const schema = sectionSchemas.get(section.type);
    ok(Boolean(schema), `${file}: section ${key} type ${section.type} has no section file/schema`);
    if (!schema) continue;

    const allowed = new Set((schema.settings || []).filter((item) => item.id).map((item) => item.id));
    for (const settingKey of Object.keys(section.settings || {})) {
      ok(allowed.has(settingKey), `${file}: section ${key} (${section.type}) has unknown setting ${settingKey}`);
    }

    for (const block of Object.values(section.blocks || {})) {
      const blockSchema = (schema.blocks || []).find((item) => item.type === block.type);
      ok(Boolean(blockSchema), `${file}: section ${key} has unknown block type ${block.type}`);
      if (blockSchema) {
        const blockAllowed = new Set((blockSchema.settings || []).filter((item) => item.id).map((item) => item.id));
        for (const settingKey of Object.keys(block.settings || {})) {
          ok(blockAllowed.has(settingKey), `${file}: section ${key} block ${block.type} has unknown setting ${settingKey}`);
        }
      }
    }

    for (const blockKey of section.block_order || []) {
      ok(Boolean((section.blocks || {})[blockKey]), `${file}: section ${key} block_order references missing block ${blockKey}`);
    }
  }
}

const snippetRefs = new Map();
const sectionRefs = new Map();
const assetRefs = new Map();
const translationRefs = new Map();

for (const file of liquidFiles) {
  const source = read(file);
  let match;
  const renderRe = /\{%-?\s*(?:render|include)\s+'([^']+)'/g;
  while ((match = renderRe.exec(source))) {
    if (!snippetRefs.has(match[1])) snippetRefs.set(match[1], []);
    snippetRefs.get(match[1]).push(file);
  }
  const sectionRe = /\{%-?\s*section\s+'([^']+)'/g;
  while ((match = sectionRe.exec(source))) {
    if (!sectionRefs.has(match[1])) sectionRefs.set(match[1], []);
    sectionRefs.get(match[1]).push(file);
  }
  const assetRe = /'([^']+\.(?:css|js|jpg|jpeg|png|svg|webp|gif|woff2?|ttf|otf))'\s*\|\s*asset_url/gi;
  while ((match = assetRe.exec(source))) {
    if (!assetRefs.has(match[1])) assetRefs.set(match[1], []);
    assetRefs.get(match[1]).push(file);
  }
  const translationRe = /'([a-z0-9_.]+)'\s*\|\s*t\b/g;
  while ((match = translationRe.exec(source))) {
    if (!translationRefs.has(match[1])) translationRefs.set(match[1], []);
    translationRefs.get(match[1]).push(file);
  }
}

for (const [name, refs] of snippetRefs) {
  ok(fs.existsSync(path.join(themeRoot, 'snippets', `${name}.liquid`)), `missing snippet ${name}.liquid referenced by ${[...new Set(refs)].join(', ')}`);
}
for (const [name, refs] of sectionRefs) {
  ok(fs.existsSync(path.join(themeRoot, 'sections', `${name}.liquid`)), `missing section ${name}.liquid referenced by ${[...new Set(refs)].join(', ')}`);
}
for (const [name, refs] of assetRefs) {
  ok(fs.existsSync(path.join(themeRoot, 'assets', name)), `missing asset ${name} referenced by ${[...new Set(refs)].join(', ')}`);
}
for (const [key, refs] of translationRefs) {
  ok(getKey(locale, key) !== undefined, `missing translation key ${key} used by ${[...new Set(refs)].join(', ')}`);
}

const brandAliases = ['多吉雅'];

for (const file of liquidFiles) {
  const source = read(file);
  const prose = brandAliases.reduce((text, alias) => text.split(alias).join(''), source);
  ok(!/[\u4e00-\u9fff]/.test(prose), `${file}: contains Chinese characters; theme copy must be English-only`);
  ok(!/TODO|FIXME|TBD/.test(source), `${file}: contains unfinished placeholder marker`);
  const openTags = (source.match(/\{%/g) || []).length;
  const closeTags = (source.match(/%\}/g) || []).length;
  ok(openTags === closeTags, `${file}: unbalanced Liquid tag delimiters (${openTags}/${closeTags})`);
  const openOutput = (source.match(/\{\{/g) || []).length;
  const closeOutput = (source.match(/\}\}/g) || []).length;
  ok(openOutput === closeOutput, `${file}: unbalanced Liquid output delimiters (${openOutput}/${closeOutput})`);
}

const css = read('assets/base.css');
ok((css.match(/\{/g) || []).length === (css.match(/\}/g) || []).length, 'assets/base.css: unbalanced braces');
ok(css.includes('@media'), 'assets/base.css: responsive rules are required');
ok(css.includes('prefers-reduced-motion'), 'assets/base.css: reduced motion support is required');

const jsCheck = spawnSync(process.execPath, ['--check', path.join(themeRoot, 'assets', 'theme.js')], { encoding: 'utf8' });
checks += 1;
if (jsCheck.status !== 0) errors.push(`assets/theme.js: syntax error (${(jsCheck.stderr || '').trim()})`);

for (const file of files) {
  ok(!file.startsWith('tools/'), `unexpected tools directory inside theme: ${file}`);
}

console.log(`Theme root: ${themeRoot}`);
console.log(`Files: ${files.length}`);
console.log(`Sections: ${sectionSchemas.size}`);
console.log(`Templates: ${templates.length}`);
console.log(`Checks: ${checks}`);
console.log(`Warnings: ${warnings.length}`);
for (const warning of warnings) console.log(`WARN ${warning}`);
console.log(`Errors: ${errors.length}`);
for (const error of errors) console.log(`FAIL ${error}`);

if (errors.length > 0) process.exit(1);
console.log('PASS');
