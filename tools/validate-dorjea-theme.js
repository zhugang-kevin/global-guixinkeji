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

/* ── 页内锚点：必须指向主题自己写出来的 id ──────────────────────────────
   Shopify 给段落生成的包裹 id 形如 shopify-section-<分组>__<key>，分组前缀由后台决定。
   源码里写死 #shopify-section-xxx 在页面上永远跳不到任何东西，而且比 404 更难发现：
   链接看着是站内锚点，点下去页面一动不动。要跳段落就在段落自己里写死一个 id。 */
const anchorTargets = new Map();
const literalAnchors = new Set();
const dynamicAnchorPrefixes = new Set();

function noteAnchor(target, where) {
  if (typeof target !== 'string' || target.charAt(0) !== '#') return;
  const name = target.slice(1);
  if (!name || name.indexOf('{') >= 0 || name.indexOf(' ') >= 0) return;
  if (!anchorTargets.has(name)) anchorTargets.set(name, []);
  anchorTargets.get(name).push(where);
}

function collectUrlAnchors(node, where, key) {
  if (typeof node === 'string') {
    if (/_url$|^url$/.test(key || '')) noteAnchor(node, where);
    return;
  }
  if (!node || typeof node !== 'object') return;
  for (const [childKey, child] of Object.entries(node)) collectUrlAnchors(child, where, childKey);
}

for (const file of files) {
  if (!/\.(liquid|json)$/.test(file)) continue;
  const source = read(file);
  for (const match of source.matchAll(/\bid="([A-Za-z0-9_:.-]+)"/g)) literalAnchors.add(match[1]);
  for (const match of source.matchAll(/\bid="([A-Za-z0-9_:.-]+)-?\{\{[^}]*\}\}"/g)) dynamicAnchorPrefixes.add(match[1]);
  /* 段落自带的锚点约定：id="{{ section.settings.anchor_id | default: 'Provenance' }}"。
     商家不改设置时渲染出的就是这个字面值，所以它算已声明，不算死锚点。 */
  for (const match of source.matchAll(/\bid="\{\{[^}]*\|\s*default:\s*'([A-Za-z0-9_:.-]+)'/g)) literalAnchors.add(match[1]);
  for (const match of source.matchAll(/\bassign\s+(\w+)\s*=[^\n]*?\|\s*default:\s*'([A-Za-z0-9_:.-]+)'/g)) {
    if (source.includes(`id="{{ ${match[1] } }}"`) || source.includes(`id="{{${match[1]}}}"`)) literalAnchors.add(match[2]);
  }
  for (const match of source.matchAll(/href="#([^"'\s{}]+)"/g)) noteAnchor('#' + match[1], file);
  for (const match of source.matchAll(/assign\s+\w+\s*=\s*'(#[^']+)'/g)) noteAnchor(match[1], file);
  if (file.endsWith('.json')) {
    const parsed = parseJson(file);
    if (parsed) collectUrlAnchors(parsed, file, 'url');
  }
}

for (const schema of sectionSchemas.values()) {
  for (const setting of schema.settings || []) {
    if (/_url$|^url$/.test(setting.id || '') && typeof setting.default === 'string') {
      noteAnchor(setting.default, `schema:${setting.id}`);
    }
  }
}

for (const [target, where] of [...anchorTargets].sort()) {
  const resolved = literalAnchors.has(target)
    || [...dynamicAnchorPrefixes].some((prefix) => target.indexOf(prefix) === 0);
  ok(resolved, `dead in-page anchor: #${target} (${where.slice(0, 3).join(', ')})`);
}

/* 假导航门禁：链接文字点名某个子类目（Morning / Stillness / Evening / Gifts / Cinnabar…），
   href 却指向通用出口（全部商品）。点 "Evening" 落到全部商品列表，等于页面上摆了一个
   并不存在的入口——比链接坏掉更难被发现，因为它"能打开"。
   受保护的词直接从 docs/dorjea-taxonomy-map.json 的子类目 handle 里取，不手写：
   以后加一个子类目集合，这条检查自动认识它。umbrella 集合（handle 不含 '-' 的
   incense / thangka）不参与，因为整店就卖这两条线，指到全部商品不算撒谎。 */
const GENERIC_TARGETS = ['routes.all_products_collection_url', '/collections/all'];

function stem(word) {
  return word.replace(/([^s])s$/, '$1');
}

function protectedCategoryWords() {
  const mapPath = path.join(__dirname, '..', 'docs', 'dorjea-taxonomy-map.json');
  if (!fs.existsSync(mapPath)) return null;
  let parsed = null;
  try {
    parsed = JSON.parse(fs.readFileSync(mapPath, 'utf8'));
  } catch (error) {
    return null;
  }
  const words = new Set();
  for (const collection of parsed.collections || []) {
    const handle = String(collection.handle || '');
    if (handle.indexOf('-') < 0) continue;
    const parent = handle.split('-')[0];
    for (const segment of handle.split('-').slice(1)) {
      if (segment && segment !== parent && segment.length > 3) words.add(stem(segment));
    }
  }
  return words;
}

function findFakeNavLinks(source, words) {
  const hits = [];
  for (const match of String(source).matchAll(/<a\b[^>]*href="([^"]*)"[^>]*>([^<]+)<\/a>/g)) {
    const href = match[1];
    const label = match[2];
    if (label.indexOf('{{') >= 0 || label.indexOf('{%') >= 0) continue;
    if (!GENERIC_TARGETS.some((generic) => href.indexOf(generic) >= 0)) continue;
    const labelWords = label.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean).map(stem);
    const named = [...new Set(labelWords.filter((w) => words.has(w)))];
    if (named.length) hits.push({ label: label.trim(), href, named });
  }
  return hits;
}

/* 同一类缺陷在模板 JSON 里是看不见的：链接文字和地址不在一行上，而是拆成
   cta_label / cta_url 两个设置，由区块自己拼成 <a>。只扫 <a> 标签的话，
   把 cta_label 改成 "Evening" 就能绕过门禁。所以按"同一个设置组里"配对检查。 */
function namedWords(text, words) {
  const parts = String(text).toLowerCase().split(/[^a-z0-9]+/).filter(Boolean).map(stem);
  return [...new Set(parts.filter((w) => words.has(w)))];
}

function findFakeNavPairs(holder, where, words) {
  const hits = [];
  const genericUrls = Object.entries(holder).filter(
    ([key, value]) => typeof value === 'string' && /_url$|^url$/.test(key)
      && GENERIC_TARGETS.some((generic) => value.indexOf(generic) >= 0),
  );
  if (!genericUrls.length) return hits;
  for (const [urlKey, urlValue] of genericUrls) {
    for (const [labelKey, labelValue] of Object.entries(holder)) {
      if (typeof labelValue !== 'string' || labelValue.indexOf('{{') >= 0) continue;
      if (!/label|text|title|name/.test(labelKey)) continue;
      const named = namedWords(labelValue, words);
      if (named.length) {
        hits.push(`${where}: "${labelValue}" (${labelKey}) → ${urlValue} (names ${named.join('/')})`);
      }
    }
  }
  return hits;
}

function walkSettingGroups(node, where, words, hits) {
  if (!node || typeof node !== 'object') return;
  if (!Array.isArray(node)) {
    hits.push(...findFakeNavPairs(node, where, words));
  }
  for (const [key, child] of Object.entries(node)) {
    if (typeof child === 'object' && child !== null) walkSettingGroups(child, `${where}.${key}`, words, hits);
  }
}

function fakeNavHitsFromJson(parsed, file, words) {
  const hits = [];
  walkSettingGroups(parsed, file, words, hits);
  return hits;
}

/* 区块 schema 里的 presets / settings 默认值同样会被商家直接渲染出来，一并扫。 */
function fakeNavHitsFromSchema(schema, file, words) {
  const hits = [];
  for (const preset of schema.presets || []) {
    for (const block of preset.blocks || []) walkSettingGroups(block.settings || {}, `${file}: preset ${preset.name}/${block.type}`, words, hits);
    walkSettingGroups(preset.settings || {}, `${file}: preset ${preset.name}`, words, hits);
  }
  const defaults = {};
  for (const setting of schema.settings || []) {
    if (typeof setting.default === 'string') defaults[setting.id] = setting.default;
  }
  walkSettingGroups(defaults, `${file}: schema defaults`, words, hits);
  return hits;
}

const categoryWords = protectedCategoryWords();
if (categoryWords === null) {
  errors.push('fake-nav detector is blind: docs/dorjea-taxonomy-map.json missing or unreadable, so sub-category links are unchecked');
} else {
  checks += 1;
  const canary = findFakeNavLinks('<a href="{{ routes.all_products_collection_url }}">Evening</a>', categoryWords);
  ok(canary.length === 1, `fake-nav detector self-check (words: ${[...categoryWords].join(', ')})`);
  const honestCanary = findFakeNavLinks('<a href="{{ routes.all_products_collection_url }}">Browse all products</a>', categoryWords);
  ok(honestCanary.length === 0, 'fake-nav detector does not flag a generic label');
  const pairCanary = findFakeNavPairs({ cta_label: 'Evening', cta_url: '/collections/all' }, 'canary', categoryWords);
  ok(pairCanary.length === 1, 'fake-nav pair detector catches a category label beside a generic url', pairCanary.join(' | '));
  const honestPairCanary = findFakeNavPairs({ cta_label: 'View all', cta_url: '/collections/all' }, 'canary', categoryWords);
  ok(honestPairCanary.length === 0, 'fake-nav pair detector ignores an honest label');
  const noUrlCanary = findFakeNavPairs({ cta_label: 'Evening' }, 'canary', categoryWords);
  ok(noUrlCanary.length === 0, 'fake-nav pair detector stays silent without a generic url');

  const fakeLinks = [];
  for (const file of files) {
    if (!/\.(liquid|json)$/.test(file)) continue;
    for (const hit of findFakeNavLinks(read(file), categoryWords)) {
      fakeLinks.push(`${file}: "${hit.label}" → ${hit.href} (names ${hit.named.join('/')})`);
    }
    if (file.endsWith('.json')) {
      const parsed = parseJson(file);
      if (parsed) fakeLinks.push(...fakeNavHitsFromJson(parsed, file, categoryWords));
    } else if (/^sections\/[^/]+\.liquid$/.test(file)) {
      const schema = sectionSchemas.get(path.basename(file, '.liquid'));
      if (schema) fakeLinks.push(...fakeNavHitsFromSchema(schema, file, categoryWords));
    }
  }
  checks += 1;
  if (fakeLinks.length) errors.push(`category label pointing at a generic target:\n  ${fakeLinks.join('\n  ')}`);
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
