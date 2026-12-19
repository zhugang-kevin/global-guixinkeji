'use strict';
require('./test-setup');
require('./test-isolate');
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const xlsx = require('../tools/xlsx-lite');
const tpl = require('../tools/dorjea-catalog-template');
const catalogImport = require('./catalog-import');
const listing = require('./listing-core');
const policy = require('./language-policy');

let pass = 0, fail = 0;
function ok(cond, name, extra) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; console.log('  ✗ ' + name + (extra === undefined ? '' : ' :: ' + JSON.stringify(extra).slice(0, 240))); }
}
const REPO = path.resolve(__dirname, '..');
const OWNER = 'excel-import-test';

function workbook(rows) {
  const sheets = tpl.buildSheets();
  const product = sheets.find(s => s.name === '商品');
  const headers = product.rows[0];
  for (const row of rows) product.rows.push(headers.map(h => row[h] == null ? '' : String(row[h])));
  return xlsx.writeWorkbook(sheets);
}
const baseRow = {
  product_id: 'DEMO-001', title: 'Demo Ceramic Tea Bowl', handle: 'demo-ceramic-tea-bowl',
  body_html: '<p>Hand-thrown ceramic tea bowl for daily tea service.</p>', type: 'Tea Bowl', tags: 'tea;bowl',
  status: 'draft', sku: 'DEMO-001', price_usd: '24.50', inventory: '10', materials: 'ceramic',
  craft_method: 'hand-thrown', seo_title: 'Demo Ceramic Tea Bowl | Demo',
  meta_description: 'A hand-thrown ceramic tea bowl for daily tea service at home.',
  images: 'https://example.com/demo-bowl.jpg', alt_texts: 'Ceramic tea bowl on a wooden table'
};

(async () => {
  console.log('\n== Language policy (UN six official languages) ==');
  ok(policy.publicList().map(x => x.code).join(',') === 'ar,zh-CN,en,fr,ru,es', '只公开六种官方语言');
  for (const code of ['ar', 'zh-CN', 'en', 'fr', 'ru', 'es']) ok(policy.normalizeLocale(code, null) === code, '允许 ' + code);
  for (const bad of ['ja', 'ja-JP', 'de-DE', 'ko', 'pt-BR', 'it-IT', 'nl']) ok(policy.normalizeLocale(bad, null) === null, '拒绝非官方语言 ' + bad);
  ok(policy.normalizeLocale('en-US', null) === 'en' && policy.normalizeLocale('zh-Hans', null) === 'zh-CN' && policy.normalizeLocale('es-MX', null) === 'es', '常见地区变体规范到六种语言');
  const viewsSrc = fs.readFileSync(path.join(REPO, 'app', 'js', 'views.js'), 'utf8');
  const editorialSrc = fs.readFileSync(path.join(REPO, 'app', 'js', 'editorial.js'), 'utf8');
  ok(['ar', 'zh-CN', 'en', 'fr', 'ru', 'es'].every(c => viewsSrc.includes('value="' + c + '"') && editorialSrc.includes("['" + c + "',")), '文案润色与内容工场界面只提供六种官方语言');
  ok(!/de-DE|ja-JP|ko-KR|pt-BR|it-IT/.test(viewsSrc + editorialSrc), '界面不再出现德语/日语/韩语/葡萄牙语/意大利语选项');

  console.log('\n== Excel template filename ==');
  const newFile = path.join(REPO, 'app', 'downloads', 'demo-catalog-template.xlsx');
  const oldFile = path.join(REPO, 'app', 'downloads', 'DORJEA-catalog-template.xlsx');
  ok(fs.existsSync(newFile), 'demo-catalog-template.xlsx 存在');
  ok(!fs.existsSync(oldFile), '旧文件名 DORJEA-catalog-template.xlsx 已不存在');
  const intake = fs.readFileSync(path.join(REPO, 'app', 'intake.html'), 'utf8');
  ok(intake.includes('/downloads/demo-catalog-template.xlsx') && !intake.includes('DORJEA-catalog-template.xlsx'), '需求页下载入口指向新文件名');

  console.log('\n== Excel import -> listing drafts ==');
  const buf = workbook([baseRow]);
  const out = catalogImport.importBuffer(OWNER, { fileBase64: 'data:application/vnd.openxmlformats-officedocument.spreadsheetml.sheet;base64,' + buf.toString('base64'), fileName: 'demo-catalog-template.xlsx' });
  ok(out.ok === true && out.imported === 1 && out.failed === 0, '有效 Excel 导入一条商品草稿', out);
  const L = listing.list(OWNER)[0];
  ok(L && L.status === 'draft' && L.source === 'excel-import' && L.platform === 'Shopify', '导入结果只建草稿且标记来源');
  ok(L.title === baseRow.title && L.desc.includes('Hand-thrown ceramic tea bowl'), '标题和描述写入');
  ok(L.metaTitle === baseRow.seo_title && L.metaDescription === baseRow.meta_description, '搜索标题和搜索描述写入');
  ok(L.priceUsd === 24.5 && L.shopifySku === 'DEMO-001' && L.shopifyHandle === 'demo-ceramic-tea-bowl', '价格、SKU、handle 写入');
  ok(L.shopifyVariants[0].inventoryQuantity === 10 && L.shopifyVariants[0].price === '24.50', '变体库存与价格写入');
  ok(L.shopifyImages.length === 1 && L.shopifyImages[0].url === 'https://example.com/demo-bowl.jpg' && L.shopifyImages[0].alt.includes('Ceramic tea bowl'), 'HTTPS 图片与 alt 写入');
  ok(Array.isArray(L.tags) && L.tags.includes('tea') && L.tags.includes('bowl'), 'tags 写入');

  const dup = catalogImport.importBuffer(OWNER, { fileBase64: buf.toString('base64') });
  ok(dup.ok === false && dup.code === 'IMPORT_FAILED' && dup.errors.some(e => e.errors.some(x => x.code === 'DUPLICATE_IN_FILE')), '重复 SKU/handle 被拒绝，不覆盖原商品');

  const partialBuf = workbook([
    { ...baseRow, product_id: 'DEMO-002', sku: 'DEMO-002', handle: 'demo-ceramic-cup', title: 'Demo Ceramic Cup' },
    { ...baseRow, product_id: 'DEMO-003', sku: 'DEMO-003', handle: 'demo-bad-price', title: 'Bad Price Bowl', price_usd: 'abc' }
  ]);
  const partial = catalogImport.importBuffer(OWNER, { fileBase64: partialBuf.toString('base64') });
  ok(partial.ok === true && partial.partial === true && partial.imported === 1 && partial.failed === 1, '逐行校验：好行导入，坏行拒绝');
  ok(partial.errors[0].errors.some(x => x.code === 'PRICE_INVALID'), '错误行给出具体原因');

  const localImage = workbook([{ ...baseRow, product_id: 'DEMO-004', sku: 'DEMO-004', handle: 'demo-local-image', title: 'Local Image Bowl', images: 'bowl-main.jpg', alt_texts: 'Bowl' }]);
  const localRes = catalogImport.importBuffer(OWNER, { fileBase64: localImage.toString('base64') });
  ok(localRes.ok === true && localRes.warnings.some(w => w.warnings.some(x => x.code === 'LOCAL_IMAGE_NOT_UPLOADED')), '本地图片名不会假称已上传，给出明确提示');

  const badHeader = xlsx.writeWorkbook([{ name: '商品', rows: [['foo', 'bar'], ['a', 'b']] }]);
  const bad = catalogImport.importBuffer(OWNER, { fileBase64: badHeader.toString('base64') });
  ok(bad.ok === false && bad.code === 'HEADERS_MISSING', '缺少必需列时整表拒绝');
  const notXlsx = catalogImport.importBuffer(OWNER, { fileBase64: Buffer.from('hello').toString('base64') });
  ok(notXlsx.ok === false && notXlsx.code === 'INVALID_XLSX', '非 xlsx 文件被拒绝');
  const apiSrc = fs.readFileSync(path.join(REPO, 'server', 'platform-api.js'), 'utf8');
  ok(apiSrc.includes("p === '/api/listing/import'") && apiSrc.includes('catalogImport.importBuffer'), '平台 API 已挂载 /api/listing/import');

  console.log('\nResult: PASS ' + pass + ' / FAIL ' + fail);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
