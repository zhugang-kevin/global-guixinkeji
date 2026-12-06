'use strict';

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..', '..');
const THEME = path.resolve(ROOT, process.env.DORJEA_OS2_THEME_DIR || 'dorjea-theme-os2');
const errors = [];
const warnings = [];
let checks = 0;

const ok = (condition, message) => {
  checks += 1;
  if (!condition) errors.push(message);
};
const warn = (condition, message) => {
  checks += 1;
  if (!condition) warnings.push(message);
};
const read = (rel) => fs.readFileSync(path.join(THEME, rel), 'utf8');
const exists = (rel) => fs.existsSync(path.join(THEME, rel));
const walk = (dir, base = dir) => {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(full, base));
    else out.push(path.relative(base, full).replace(/\\/g, '/'));
  }
  return out;
};
const parseJsonFile = (rel) => {
  try { return JSON.parse(read(rel)); }
  catch (error) { errors.push(`${rel}: invalid JSON (${error.message})`); return null; }
};

const required = [
  'layout/theme.liquid',
  'assets/dorjea-tokens.css',
  'assets/dorjea-components.css',
  'assets/dorjea-theme.js',
  'config/settings_schema.json',
  'config/settings_data.json',
  'templates/index.json',
  'templates/product.incense.json',
  'templates/collection.incense.json',
  'templates/article.education.json',
  'templates/page.standard.json',
  'templates/cart.json',
  'sections/dorjea-hero.liquid',
  'sections/dorjea-mission.liquid',
  'sections/dorjea-values.liquid',
  'sections/dorjea-cta.liquid',
  'sections/dorjea-community-waitlist.liquid',
  'sections/dorjea-commerce-product-grid.liquid',
  'sections/dorjea-artisan-card.liquid',
  'sections/dorjea-trust-verification-index.liquid',
  'sections/dorjea-trust-provenance-timeline.liquid',
  'sections/dorjea-trust-evidence-gallery.liquid',
  'sections/dorjea-content-faq.liquid',
  'sections/dorjea-product-main.liquid',
  'sections/dorjea-product-specs.liquid',
  'sections/dorjea-commerce-cart-trust.liquid',
  'snippets/dorjea-commerce-buy-box.liquid',
  'snippets/dorjea-trust-summary.liquid'
];
for (const rel of required) ok(exists(rel), `missing required OS2 file: ${rel}`);

const settingsSchema = parseJsonFile('config/settings_schema.json') || [];
ok(settingsSchema[0]?.name === 'theme_info', 'settings_schema.json must start with theme_info');
ok(String(settingsSchema[0]?.theme_version || '').startsWith('2.'), 'theme_version must be in the 2.x line');
const settingIds = new Set();
for (const group of settingsSchema) {
  for (const setting of group.settings || []) {
    if (setting.id) settingIds.add(setting.id);
  }
}
for (const id of ['brand_tagline', 'enable_verification', 'enable_evidence_gallery', 'enable_waitlist', 'enable_newsletter', 'enable_wholesale', 'enable_journal', 'enable_prayer_wall', 'trust_missing_label', 'trust_pending_label', 'trust_documented_label', 'trust_verified_label']) {
  ok(settingIds.has(id), `settings_schema.json missing ${id}`);
}
const settingsData = parseJsonFile('config/settings_data.json');
if (settingsData?.current) {
  for (const key of Object.keys(settingsData.current)) {
    ok(settingIds.has(key), `settings_data.json contains unknown setting: ${key}`);
  }
}

const allFiles = walk(THEME);
const liquidFiles = allFiles.filter((file) => file.endsWith('.liquid'));
const jsonFiles = allFiles.filter((file) => file.endsWith('.json'));

const sectionSchemas = new Map();
for (const file of liquidFiles.filter((item) => /^sections\/[^/]+\.liquid$/.test(item))) {
  const source = read(file);
  const match = source.match(/\{%-?\s*schema\s*-?%\}([\s\S]*?)\{%-?\s*endschema\s*-?%\}/);
  ok(Boolean(match), `${file}: missing {% schema %}`);
  if (!match) continue;
  let schema;
  try { schema = JSON.parse(match[1]); }
  catch (error) { errors.push(`${file}: invalid schema JSON (${error.message})`); continue; }
  ok(Boolean(schema.name), `${file}: schema.name is required`);
  const type = path.basename(file, '.liquid');
  sectionSchemas.set(type, { schema, file });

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
    if (setting.type === 'range') ok(setting.min !== undefined && setting.max !== undefined, `${file}: range ${setting.id} needs min/max`);
  }
  if (/dorjea-(hero|mission|values|cta|community-waitlist|commerce-product-grid|artisan-card|trust-|content-.*|product-main|product-specs|commerce-cart-trust)/.test(type)) {
    ok(Boolean(schema.presets && schema.presets.length), `${file}: reusable OS2 section needs a preset`);
  }
}

const os2Sections = [...sectionSchemas.keys()].filter((type) => /^dorjea-(hero|mission|values|cta|community-.*|commerce-.*|artisan-card|trust-.*|content-.*|product-main|product-specs|blog-.*|article-.*|page-.*|collection-.*)$/.test(type));
const os2Snippets = ['snippets/dorjea-commerce-buy-box.liquid', 'snippets/dorjea-trust-summary.liquid'];
const os2Files = [
  ...os2Sections.map((type) => `sections/${type}.liquid`),
  ...os2Snippets,
  'assets/dorjea-components.css',
  'assets/dorjea-template-pages.css'
];
const hexRe = /#[0-9a-fA-F]{3,8}\b/g;
for (const rel of os2Files) {
  if (!exists(rel)) continue;
  const source = read(rel);
  hexRe.lastIndex = 0;
  ok(!hexRe.test(source), `${rel}: hardcoded hex colour outside dorjea-tokens.css`);
  ok(!/[\u4e00-\u9fff]/.test(source), `${rel}: contains Chinese characters`);
  ok(!/TODO|FIXME|TBD/.test(source), `${rel}: contains unfinished placeholder marker`);
  ok(!/metafields\.custom\./.test(source), `${rel}: uses custom.* instead of dorjea.*`);
  ok(!/Made in Tibet|made in Tibet|Incense from Tibet/i.test(source), `${rel}: contains an unproven origin claim`);
}

const tokens = read('assets/dorjea-tokens.css');
for (const token of ['--dj-cloud', '--dj-lapis', '--dj-turquoise', '--dj-maroon', '--dj-gold', '--dj-saffron', '--dj-ink', '--dj-state-missing', '--dj-state-pending', '--dj-state-documented', '--dj-state-verified']) {
  ok(tokens.includes(token), `dorjea-tokens.css missing ${token}`);
}

for (const file of jsonFiles) parseJsonFile(file);

const templates = jsonFiles.filter((file) => /^templates\/[^/]+\.json$/.test(file));
for (const file of templates) {
  if (!sectionSchemas.size) break;
  const data = parseJsonFile(file);
  if (!data) continue;
  for (const key of Object.keys(data)) ok(['sections', 'order'].includes(key), `${file}: unsupported top-level key ${key}`);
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
    const entry = sectionSchemas.get(section.type);
    ok(Boolean(entry), `${file}: section ${key} type ${section.type} has no section file/schema`);
    if (!entry) continue;
    const allowed = new Set((entry.schema.settings || []).filter((item) => item.id).map((item) => item.id));
    for (const settingKey of Object.keys(section.settings || {})) {
      ok(allowed.has(settingKey), `${file}: section ${key} (${section.type}) has unknown setting ${settingKey}`);
    }
    for (const block of Object.values(section.blocks || {})) {
      const blockSchema = (entry.schema.blocks || []).find((item) => item.type === block.type);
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

const originSensitive = [...templates, 'sections/announcement-bar.liquid', 'sections/dorjea-footer.liquid', 'snippets/meta-tags.liquid'];
for (const rel of originSensitive) {
  if (!exists(rel)) continue;
  const source = read(rel);
  ok(!/Made in Tibet|made in Tibet|Incense from Tibet/i.test(source), `${rel}: contains an unproven origin claim`);
}

const snippetRefs = new Map();
const sectionRefs = new Map();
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
}
for (const [name, refs] of snippetRefs) ok(exists(`snippets/${name}.liquid`), `missing snippet ${name}.liquid referenced by ${[...new Set(refs)].join(', ')}`);
for (const [name, refs] of sectionRefs) ok(exists(`sections/${name}.liquid`), `missing section ${name}.liquid referenced by ${[...new Set(refs)].join(', ')}`);

const jsCheck = spawnSync(process.execPath, ['--check', path.join(THEME, 'assets', 'dorjea-theme.js')], { encoding: 'utf8' });
checks += 1;
if (jsCheck.status !== 0) errors.push(`assets/dorjea-theme.js: syntax error (${(jsCheck.stderr || '').trim()})`);

const index = parseJsonFile('templates/index.json') || {};
ok((index.order || []).length >= 8, 'templates/index.json must compose at least 8 blocks');
const product = parseJsonFile('templates/product.incense.json') || {};
ok((product.order || []).length >= 8, 'templates/product.incense.json must compose at least 8 blocks');
ok((product.order || []).indexOf('trust-verification') < (product.order || []).indexOf('evidence-gallery'), 'product.incense.json: verification must come before evidence');
ok((product.order || []).indexOf('product-main') === 0, 'product.incense.json: product-main must be first');

ok(!/fonts\.googleapis\.com|fonts\.gstatic\.com/.test(read('layout/theme.liquid')), 'layout/theme.liquid must not load a second remote font stack');
ok(read('layout/theme.liquid').includes('dorjea-tokens.css'), 'layout/theme.liquid must load dorjea-tokens.css');
ok(read('layout/theme.liquid').includes('dorjea-components.css'), 'layout/theme.liquid must load dorjea-components.css');

console.log(`OS2 theme: ${THEME}`);
console.log(`Files: ${allFiles.length}`);
console.log(`Sections: ${sectionSchemas.size}`);
console.log(`Templates: ${templates.length}`);
console.log(`Checks: ${checks}`);
console.log(`Warnings: ${warnings.length}`);
for (const warning of warnings) console.log(`WARN ${warning}`);
console.log(`Errors: ${errors.length}`);
for (const error of errors) console.log(`FAIL ${error}`);
if (errors.length) process.exit(1);
console.log('PASS');
