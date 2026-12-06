'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
const THEME = path.resolve(ROOT, process.env.DORJEA_OS2_THEME_DIR || 'dorjea-theme-os2');
const EVIDENCE = path.join(ROOT, 'docs', 'evidence', 'os2');
const errors = [];
let checks = 0;

const ok = (condition, message) => {
  checks += 1;
  if (!condition) errors.push(message);
};
const read = (rel) => fs.readFileSync(path.join(THEME, rel), 'utf8');
const json = (rel) => JSON.parse(read(rel));
const walk = (dir, base = dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
  const full = path.join(dir, entry.name);
  return entry.isDirectory() ? walk(full, base) : [path.relative(base, full).replace(/\\/g, '/')];
});

const files = walk(THEME);
const sectionFiles = files.filter((file) => /^sections\/[^/]+\.liquid$/.test(file));
const sectionSchemas = new Map();
for (const file of sectionFiles) {
  const source = read(file);
  const match = source.match(/\{%-?\s*schema\s*-?%\}([\s\S]*?)\{%-?\s*endschema\s*-?%\}/);
  if (!match) continue;
  const schema = JSON.parse(match[1]);
  sectionSchemas.set(path.basename(file, '.liquid'), { schema, file });
}

const templateFiles = files.filter((file) => /^templates\/[^/]+\.json$/.test(file));
const templateRows = [];
const usage = new Map();

for (const file of templateFiles) {
  const data = json(file);
  for (const key of Object.keys(data)) ok(['sections', 'order'].includes(key), `${file}: unsupported top-level key ${key}`);
  const sections = data.sections || {};
  const order = data.order || [];
  ok(order.length === Object.keys(sections).length, `${file}: order must list every section`);
  const seen = new Set();
  for (const key of order) {
    ok(Boolean(sections[key]), `${file}: order references missing section ${key}`);
    ok(!seen.has(key), `${file}: duplicate section in order ${key}`);
    seen.add(key);
  }
  for (const [key, section] of Object.entries(sections)) {
    const entry = sectionSchemas.get(section.type);
    ok(Boolean(entry), `${file}: section ${key} type ${section.type} has no section schema`);
    if (!entry) continue;
    const settings = section.settings || {};
    const allowed = new Set((entry.schema.settings || []).filter((item) => item.id).map((item) => item.id));
    for (const settingKey of Object.keys(settings)) ok(allowed.has(settingKey), `${file}: section ${key} has unknown setting ${settingKey}`);
    for (const block of Object.values(section.blocks || {})) {
      const blockSchema = (entry.schema.blocks || []).find((item) => item.type === block.type);
      ok(Boolean(blockSchema), `${file}: section ${key} has unknown block type ${block.type}`);
      if (blockSchema) {
        const blockAllowed = new Set((blockSchema.settings || []).filter((item) => item.id).map((item) => item.id));
        for (const settingKey of Object.keys(block.settings || {})) ok(blockAllowed.has(settingKey), `${file}: section ${key} block ${block.type} has unknown setting ${settingKey}`);
      }
    }
    for (const blockKey of section.block_order || []) ok(Boolean((section.blocks || {})[blockKey]), `${file}: section ${key} block_order references missing block ${blockKey}`);
    templateRows.push({
      template: path.basename(file),
      section_id: key,
      section_type: section.type,
      settings_count: Object.keys(settings).length,
      block_count: Object.keys(section.blocks || {}).length
    });
    if (!usage.has(section.type)) usage.set(section.type, []);
    usage.get(section.type).push(path.basename(file));
  }
}

fs.mkdirSync(EVIDENCE, { recursive: true });
const csv = (rows) => rows.map((row) => row.map((value) => `"${String(value).replace(/"/g, '""')}"`).join(',')).join('\n');
fs.writeFileSync(
  path.join(EVIDENCE, 'template-inventory.csv'),
  csv([
    ['template', 'section_id', 'section_type', 'settings_count', 'block_count'],
    ...templateRows.map((row) => [row.template, row.section_id, row.section_type, row.settings_count, row.block_count])
  ]) + '\n'
);

const blockRows = [...sectionSchemas.entries()].map(([type, entry]) => [
  type,
  entry.file,
  (entry.schema.settings || []).length,
  (entry.schema.blocks || []).map((block) => block.type).join('|'),
  (entry.schema.presets || []).length,
  (usage.get(type) || []).join('|')
]);
fs.writeFileSync(
  path.join(EVIDENCE, 'block-inventory.csv'),
  csv([
    ['section_type', 'file', 'settings_count', 'block_types', 'presets', 'used_in_templates'],
    ...blockRows
  ]) + '\n'
);

const reusable = ['dorjea-hero', 'dorjea-mission', 'dorjea-values', 'dorjea-cta', 'dorjea-commerce-product-grid', 'dorjea-artisan-card', 'dorjea-trust-verification-index', 'dorjea-trust-provenance-timeline', 'dorjea-trust-evidence-gallery', 'dorjea-content-faq'];
for (const type of reusable) {
  ok(Boolean(sectionSchemas.get(type)), `missing reusable section ${type}`);
  ok((usage.get(type) || []).length > 0, `reusable section ${type} is not used by any template`);
}

for (const [type, templates] of usage) {
  if (reusable.includes(type)) ok(new Set(templates).size >= 2, `reusable section ${type} is only used on one template`);
}

console.log(`Templates: ${templateFiles.length}`);
console.log(`Sections: ${sectionSchemas.size}`);
console.log(`Rows: ${templateRows.length}`);
console.log(`Checks: ${checks}`);
console.log(`Errors: ${errors.length}`);
for (const error of errors) console.log(`FAIL ${error}`);
if (errors.length) process.exit(1);
console.log('PASS');
