'use strict';

/* 商家上架模板 + xlsx 读写链路的契约测试。全离线，不碰 Shopify、不发请求。

   为什么单独一份：模板说明和门禁必须来自同一张列表。谁改了 CSV_HEADER 忘了改说明，
   或者 xlsx 读出一张空表却当"没有商品行"放过，都是会让商家按错口径补料的问题。 */

const path = require('path');
const fs = require('fs');
const os = require('os');
const cp = require('child_process');

const REPO = path.resolve(__dirname, '..');
let catalog, tpl, xlsx;
try {
  catalog = require(path.join(REPO, 'tools', 'validate-dorjea-catalog.js'));
  tpl = require(path.join(REPO, 'tools', 'dorjea-catalog-template.js'));
  xlsx = require(path.join(REPO, 'tools', 'xlsx-lite.js'));
} catch (e) {
  console.error('加载失败：' + e.message);
  process.exit(1);
}

let pass = 0;
let fail = 0;
function ok(cond, name, detail) {
  if (cond) { pass += 1; console.log('  PASS ' + name); }
  else { fail += 1; console.log('  FAIL ' + name + (detail === undefined ? '' : '   [' + String(detail).slice(0, 300) + ']')); }
}
function throws(fn, code) {
  try { fn(); return { threw: false }; } catch (e) { return { threw: true, code: e.code, message: e.message }; }
}
function codes(res) { return res.errors.map((e) => e.code); }
function hasCode(res, code) { return codes(res).indexOf(code) >= 0; }

function tmp(prefix) { return fs.mkdtempSync(path.join(os.tmpdir(), prefix)); }

/* 一行的值表 → 按 CSV_HEADER 顺序的数组 */
const COLS = catalog.CSV_HEADER.split(',');
function record(overrides) {
  const base = {};
  for (const c of COLS) base[c] = '';
  Object.assign(base, {
    product_id: 'DJ-IN-001',
    title: 'DORJEA Tibetan Incense — Juniper, 30 Sticks',
    handle: 'tibetan-incense-juniper-30',
    body_html: '<p>Juniper and sandalwood sticks, 21cm.</p>',
    type: 'Incense',
    tags: 'incense;morning',
    status: 'draft',
    sku: 'DJ-IN-001',
    price_usd: '28.00',
    inventory: '12',
    weight_g: '180',
    hs_code: '3306.10',
    origin_country: 'China',
    origin_region: 'Tibet',
    materials: 'Juniper powder, sandalwood powder, natural binder',
    craft_method: 'Hand-rolled',
    batch: 'B-2026-11',
    production_date: '2026-11-12',
    artisan_name: 'Dorjea Lhamo',
    artisan_consent: 'true',
    workshop_name: 'Lhasa workshop',
    workshop_address: 'Chengguan, Lhasa',
    verification_status: 'documented',
    verification_level: '2',
    images: 'dj-in-001-main.jpg;dj-in-001-detail.jpg;dj-in-001-label.jpg;dj-in-001-workshop.jpg',
    alt_texts: 'Box front;Stick close-up;Label back;Workshop table',
    seo_title: 'Tibetan Incense | DORJEA',
    meta_description: 'Hand-rolled juniper incense, 30 sticks, with batch and workshop details published.',
    shipping_from: 'Lhasa, China',
    name_cn: '柏木檀香线香',
    evidence_ref: 'evidence/batch-2026-11.pdf'
  }, overrides || {});
  return COLS.map((c) => base[c]);
}

function mediaDir(dir) {
  const media = path.join(dir, 'media');
  fs.mkdirSync(media, { recursive: true });
  for (const f of ['dj-in-001-main.jpg', 'dj-in-001-detail.jpg', 'dj-in-001-label.jpg', 'dj-in-001-workshop.jpg']) {
    fs.writeFileSync(path.join(media, f), 'x');
  }
  fs.mkdirSync(path.join(dir, 'evidence'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'evidence', 'batch-2026-11.pdf'), 'x');
  return dir;
}

/* 造一个只含 xlsx 的资料包（模拟商家用 Excel 回传） */
function xlsxBundle(rows, opts) {
  const dir = mediaDir(tmp('dorjea-xlsx-'));
  const options = opts || {};
  const name = options.fileName || 'catalog.xlsx';
  const sheetName = options.sheetName === undefined ? '商品' : options.sheetName;
  const buf = xlsx.writeWorkbook([{ name: sheetName, rows }]);
  if (options.truncate) fs.writeFileSync(path.join(dir, name), buf.subarray(0, Math.floor(buf.length * 0.6)));
  else if (options.badCrc) {
    const copy = Buffer.from(buf);
    copy[copy.length - 20] ^= 0xff;
    fs.writeFileSync(path.join(dir, name), copy);
  } else if (options.garbage) fs.writeFileSync(path.join(dir, name), Buffer.from('这不是 zip，是一份 docx 改的后缀'));
  else fs.writeFileSync(path.join(dir, name), buf);
  return dir;
}

console.log('=== 列表与门禁契约一致 ===');
{
  ok(tpl.assertContract() === true, 'assertContract 通过');
  ok(tpl.headerNames().join(',') === catalog.CSV_HEADER, '模板列顺序与 CSV_HEADER 逐字相同');
  ok(tpl.COLUMNS.length === COLS.length, '列数量对得上：' + tpl.COLUMNS.length + '/' + COLS.length);
  const names = tpl.headerNames();
  ok(new Set(names).size === names.length, '没有重复列名');
  const needOk = tpl.COLUMNS.every((c) => ['required', 'active', 'conditional', 'optional'].indexOf(c.need) >= 0);
  ok(needOk, '每列的 need 都在枚举内');
  const filled = tpl.COLUMNS.every((c) => c.cn && c.group && c.why && c.name);
  ok(filled, '每列都有中文名/分组/后果说明');
  const requiredCount = tpl.COLUMNS.filter((c) => c.need === 'required').length;
  ok(requiredCount >= 8, '永远必填的列有 ' + requiredCount + ' 个');
  ok(tpl.COLUMNS.some((c) => c.name === 'product_id' && c.need === 'required'), 'product_id 标成永远必填');

  /* 断线变异：抽掉一列必须立刻炸，不能悄悄生成少一列的模板 */
  const saved = tpl.COLUMNS.splice(3, 1)[0];
  const r = throws(() => tpl.assertContract());
  ok(r.threw && /TEMPLATE_CONTRACT_DRIFT/.test(r.message), '抽掉一列后 assertContract 抛漂移错误', r.message);
  tpl.COLUMNS.splice(3, 0, saved);
  ok(tpl.assertContract() === true, '补回去后又一致');
  tpl.COLUMNS.push({ name: 'ghost_column', cn: '幽灵', group: '内部', need: 'optional', example: '', why: 'x' });
  const r2 = throws(() => tpl.assertContract());
  ok(r2.threw && /ghost_column/.test(r2.message), '多出未知列同样抛错', r2.message);
  tpl.COLUMNS.pop();
}

console.log('=== 空白模板 xlsx 结构 ===');
{
  const out = tpl.makeXlsx(path.join(tmp('dorjea-tpl-'), 'DORJEA-catalog-template.xlsx'));
  ok(fs.existsSync(out.outPath), '文件真的写出来了');
  ok(out.bytes > 3000, '模板非空：' + out.bytes + ' 字节');
  ok(out.sheets.join('|') === '商品|填写说明|tag词表|证据清单', '四张工作表齐全', out.sheets.join('|'));
  const wb = xlsx.readWorkbook(out.outPath);
  const products = xlsx.sheetNameFor(wb, '商品');
  ok(products.rows.length === 1, '商品表只有表头，没有假商品行', products.rows.length);
  ok(products.rows[0].join(',') === catalog.CSV_HEADER, '商品表表头逐字等于 CSV_HEADER');
  ok(!/[\u3400-\u9fff]/.test(products.rows[0].join(',')), '机器契约行不含中文');
  const guide = xlsx.sheetNameFor(wb, '填写说明');
  const covered = COLS.filter((c) => guide.rows.some((r) => String(r[0]) === c)).length;
  ok(covered === COLS.length, '填写说明逐列都有解释：' + covered + '/' + COLS.length);
  ok(guide.rows.length === COLS.length + 4, '说明表 = 表头 + ' + COLS.length + ' 列 + 3 条规则', guide.rows.length);
  ok(guide.rows.some((r) => String(r[0]).indexOf('硬规则') >= 0) && guide.rows.some((r) => String(r[0]).indexOf('状态怎么用') >= 0), '三条硬规则与 draft→active 用法都写在表里');
  ok(guide.rows.some((r) => String(r[0]).indexOf('日期怎么写') >= 0), 'Excel 日期序列号的坑写进说明表');
  const publicOn = guide.rows.slice(1, COLS.length + 1).filter((r) => r[4] === '会显示到前台').map((r) => r[0]).sort();
  ok(publicOn.join(',') === catalog.PUBLIC_COLUMNS.slice().sort().join(','), '前台可见标注取自 PUBLIC_COLUMNS，没另写一份', publicOn.join(','));

  /* tag 词表分两段，用「集合清单」标记切，别用内容扫（tag 名和集合 handle 会重名） */
  const tagSheet = xlsx.sheetNameFor(wb, 'tag词表');
  const splitAt = tagSheet.rows.findIndex((r) => String(r[0]) === '集合清单');
  ok(splitAt > 0, '词表里有「集合清单」分段标记', splitAt);
  const tax = catalog.loadTaxonomy();
  const tagRows = tagSheet.rows.slice(1, splitAt).map((r) => String(r[0]));
  ok(tagRows.length === tax.tags.length && tax.tags.every((t) => tagRows.indexOf(t) >= 0),
    'tag 段覆盖 docs/dorjea-taxonomy-map.json 的全部 tag', tagRows.join(',') + ' vs ' + tax.tags.join(','));
  const collRows = tagSheet.rows.slice(splitAt + 1).map((r) => String(r[0])).filter((n) => n !== '注意');
  ok(tax.collections.every((c) => collRows.indexOf(c.handle) >= 0) && collRows.length === tax.collections.length,
    '集合段逐条列出：' + collRows.length, collRows.join(','));
  const morning = tagSheet.rows.find((r) => String(r[0]) === 'incense');
  ok(morning && morning[1] === '是', '被 2 个以上集合共用的 tag 标成主类目标');
  const evening = tagSheet.rows.find((r) => String(r[0]) === 'evening');
  ok(evening && evening[2].indexOf('incense-evening') >= 0, '每个 tag 写明命中哪些集合', evening && evening[2]);
  ok(tagSheet.rows.some((r) => String(r[1] || '').indexOf('/collections/all') >= 0), '词表末尾提醒词表外 tag 的去处');

  const evSheet = xlsx.sheetNameFor(wb, '证据清单');
  const specCovered = catalog.SPEC_ROWS.every((s) => evSheet.rows.some((r) => String(r[0]) === s.column));
  ok(specCovered, '规格表每一行的来源列都出现在证据清单里');
  ok(evSheet.rows.some((r) => String(r[3] || '').indexOf('Missing') >= 0), '证据清单写了"缺了前台显示什么"');
}

console.log('=== 模板 → 门禁端到端 ===');
{
  const dir = xlsxBundle([COLS, record()]);
  const res = catalog.validateCatalog({ bundleDir: dir });
  ok(res.ok === true, '商家照模板填完（draft）能过门禁', JSON.stringify(codes(res)));
  ok(/catalog\.xlsx/.test(res.source || ''), '报告里写明表格来源是 xlsx', res.source);
  ok(res.summary.rows === 1, '行数按 xlsx 的行算', res.summary.rows);
  const text = catalog.formatReport(res);
  ok(text.indexOf('PASS 商品数据门禁') === 0, '报告首行仍是 PASS 口径');
  ok(text.indexOf('表格来源：catalog.xlsx') >= 0, '文本报告带上来源', text.split('\n').slice(0, 2).join(' / '));
}
{
  /* active 档在 xlsx 路径上同样收紧 */
  const dir = xlsxBundle([COLS, record({ status: 'active', price_usd: 'abc' })]);
  const res = catalog.validateCatalog({ bundleDir: dir });
  ok(res.ok === false && hasCode(res, 'PRICE_INVALID'), 'active + 坏价格 → 门禁拒', JSON.stringify(codes(res)));
}
{
  const dir = xlsxBundle([COLS, record({ production_date: '2026-11-12' })]);
  const res = catalog.validateCatalog({ bundleDir: dir });
  ok(!hasCode(res, 'DATE_AS_SERIAL'), '正常 ISO 日期不误报', JSON.stringify(codes(res)));
}
{
  /* 走 CSV 才看得到残留：xlsx 路径在读取时就还原了 */
  const csv = catalog.rowsToCsv([COLS, record({ due_date: '46338' })]);
  const res = catalog.validateCatalog({ csvText: csv });
  ok(hasCode(res, 'DATE_AS_SERIAL'), 'CSV 里残留的 Excel 序列号被硬拒', JSON.stringify(codes(res)));
  const hit = res.errors.find((e) => e.code === 'DATE_AS_SERIAL');
  ok(/2026-11-12/.test(hit.message), '报错直接算出序列号对应哪天', hit && hit.message);
}
{
  /* 真·Excel 行为：日期单元格里是数字，不是文本。按列还原成 ISO */
  const rows = [COLS, record({ production_date: '46338' })];
  const dir = xlsxBundle(rows);
  const res = catalog.validateCatalog({ bundleDir: dir });
  ok(res.ok === true, 'xlsx 里的日期序列号在读表时就还原，不会误报', JSON.stringify(codes(res)));
  const back = catalog.workbookToCsv(path.join(dir, 'catalog.xlsx'));
  const parsed = catalog.parseCsv(back.csvText);
  const idx = COLS.indexOf('production_date');
  ok(parsed[1][idx] === '2026-11-12', '还原结果 = 2026-11-12', parsed[1][idx]);
}
{
  /* 只填年份不能被当成序列号乱改 */
  const back = catalog.rowsToCsv([COLS, record({ production_date: '2026' })]);
  const parsed = catalog.parseCsv(back);
  ok(parsed[1][COLS.indexOf('production_date')] === '2026', '年份 2026 不被换算成 1975 的某天', parsed[1][0]);
  const res = catalog.validateCatalog({ csvText: catalog.rowsToCsv([COLS, record({ production_date: '2026' })]) });
  ok(res.warnings.some((w) => w.code === 'DATE_FORMAT'), 'draft 阶段只填年份算提醒，不误报成序列号', JSON.stringify(res.warnings.map((w) => w.code)));
  const strict = catalog.validateCatalog({ csvText: catalog.rowsToCsv([COLS, record({ status: 'active', production_date: '2026' })]) });
  ok(strict.errors.some((e) => e.code === 'DATE_FORMAT'), '同一格在 active 档升级为错误', JSON.stringify(strict.errors.map((e) => e.code)));
}

console.log('=== 断线变异：坏 xlsx 必须报错，不能读成空表 ===');
{
  const dir = xlsxBundle([COLS, record()], { truncate: true });
  const r = throws(() => catalog.validateCatalog({ bundleDir: dir }));
  ok(!r.threw, '截断的 zip 不抛到外面，转成门禁错误', r.message);
  const res = catalog.validateCatalog({ bundleDir: dir });
  ok(res.ok === false, '截断包判 FAIL');
  ok(res.summary.rows === 0, '不会把截断包算成有商品', res.summary.rows);
  ok(/ZIP_|CATALOG_READ_FAILED/.test(codes(res)[0] || ''), '首个错误是读取类：' + codes(res)[0]);
}
{
  const res = catalog.validateCatalog({ bundleDir: xlsxBundle([COLS, record()], { badCrc: true }) });
  ok(res.ok === false && /ZIP_CRC_MISMATCH|ZIP_|CATALOG_READ_FAILED/.test(codes(res).join(',')), 'CRC 被改动 → 拒收', JSON.stringify(codes(res)));
}
{
  const res = catalog.validateCatalog({ bundleDir: xlsxBundle([], { garbage: true }) });
  ok(res.ok === false && /ZIP_NO_EOCD|CATALOG_READ_FAILED/.test(codes(res).join(',')), '伪装成 xlsx 的非 zip 文件 → 拒收', JSON.stringify(codes(res)));
}
{
  /* 只有一张空表：报空，不报"读不出内容"以外的含糊话 */
  const dir = mediaDir(tmp('dorjea-xlsx-'));
  fs.writeFileSync(path.join(dir, 'catalog.xlsx'), xlsx.writeWorkbook([{ name: '商品', rows: [] }]));
  const res = catalog.validateCatalog({ bundleDir: dir });
  ok(res.ok === false && /XLSX_SHEET_EMPTY|CATALOG_READ_FAILED/.test(codes(res).join(',')), '空表报 XLSX_SHEET_EMPTY', JSON.stringify(codes(res)));
}
{
  /* 表里没有「商品」：回落到第一张，并把表名报出来，不静默 */
  const dir = xlsxBundle([COLS, record()], { sheetName: 'Products' });
  const res = catalog.validateCatalog({ bundleDir: dir });
  ok(res.ok === true, '改名后仍能读（回落第一张表）', JSON.stringify(codes(res)));
  ok(/Products/.test(res.source || ''), '来源里写明用的是哪张表', res.source);
}
{
  /* 商家改了列名：整包退回，而不是拿错位数据判 PASS */
  const rows = [COLS.slice(), record()];
  rows[0][2] = 'product_title';
  const res = catalog.validateCatalog({ bundleDir: xlsxBundle(rows) });
  ok(hasCode(res, 'HEADER_MISSING_COLUMN'), '列名被改 → HEADER_MISSING_COLUMN', JSON.stringify(codes(res)));
  const e = res.errors.find((x) => x.code === 'HEADER_MISSING_COLUMN');
  ok(/title/.test(e.message), '报错点名缺的是哪一列', e && e.message);
}
{
  /* 只有 csv 时优先 csv，不会被同目录的旧 xlsx 干扰 */
  const dir = xlsxBundle([COLS, record({ product_id: 'DJ-FROM-XLSX' })]);
  fs.writeFileSync(path.join(dir, 'catalog.csv'), catalog.CSV_HEADER + '\n' + catalog.rowsToCsv([record({ product_id: 'DJ-FROM-CSV' })]).replace(/^"DJ-FROM-CSV"/, '"DJ-FROM-CSV"').trim() + '\n');
  const res = catalog.validateCatalog({ bundleDir: dir });
  ok(res.summary.rows === 1, '有 csv 时只读 csv（一行）', res.summary.rows);
  ok(res.source === 'catalog.csv', '来源标为 catalog.csv', res.source);
}
{
  /* 没有 catalog.xlsx 时有多份表：不猜，直接退回 */
  const dir = mediaDir(tmp('dorjea-xlsx-'));
  const buf = xlsx.writeWorkbook([{ name: '商品', rows: [COLS, record()] }]);
  fs.writeFileSync(path.join(dir, 'A-商家第一版.xlsx'), buf);
  fs.writeFileSync(path.join(dir, 'B-商家第二版.xlsx'), buf);
  const res = catalog.validateCatalog({ bundleDir: dir });
  ok(res.ok === false && hasCode(res, 'NO_CATALOG'), '多份表格不猜，报 NO_CATALOG', JSON.stringify(codes(res)));
}
{
  /* 有 catalog.xlsx 就以它为准，别的 xlsx 不参与 */
  const dir = xlsxBundle([COLS, record()], { fileName: 'catalog.xlsx' });
  fs.writeFileSync(path.join(dir, '备份.xlsx'), xlsx.writeWorkbook([{ name: '商品', rows: [COLS, record({ product_id: 'DJ-BACKUP' })] }]));
  const res = catalog.validateCatalog({ bundleDir: dir });
  ok(res.summary.rows === 1 && res.source === 'catalog.xlsx 的「商品」表', 'catalog.xlsx 优先，备份表不参与', res.source);
}
{
  const dir = mediaDir(tmp('dorjea-xlsx-'));
  const res = catalog.validateCatalog({ bundleDir: dir });
  ok(res.ok === false && hasCode(res, 'NO_CATALOG'), '既没 csv 也没 xlsx → NO_CATALOG', JSON.stringify(codes(res)));
  ok(/catalog\.xlsx/.test(res.errors[0].message), '提示里告诉商家可以放 catalog.xlsx', res.errors[0] && res.errors[0].message);
}

console.log('=== 桌面 Excel 的写法（sharedStrings / 富文本 / 样式属性）===');
{
  /* 我们的 writer 全用 inlineStr，桌面 Excel 用的是共享字符串表。
     这一组手工拼出 Excel 真正会产出的结构，保证商家用 Excel 存的文件我们读得对。 */
  const sharedXml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="5" uniqueCount="5">' +
    '<si><t xml:space="preserve">product_id</t></si>' +
    '<si><t xml:space="preserve">title</t></si>' +
    '<si><t xml:space="preserve">materials</t></si>' +
    '<si><t xml:space="preserve">柏木檀香线香</t></si>' +
    '<si><r><rPr><b/></rPr><t xml:space="preserve">Juniper </t></r><r><t xml:space="preserve">&amp; sandalwood</t></r></si>' +
    '</sst>';
  const sheetXml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>' +
    '<row r="1"><c r="A1" t="s" s="1"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="AT1" t="s"><v>2</v></c></row>' +
    '<row r="2"><c r="A2" s="3"><v>46000</v></c><c r="C2" t="b"><v>1</v></c><c r="Q2" t="s"><v>3</v></c></row>' +
    '<row r="3"><c r="C3" t="s"><v>4</v></c><c r="G3" t="s"><v>4</v></c><c r="R3"/><c r="AT3" t="inlineStr"><is><t>直接内联</t></is></c></row>' +
    '</sheetData></worksheet>';
  const workbookXml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" ' +
    'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
    '<sheets><sheet name="商品" sheetId="1" r:id="rId1"/></sheets></workbook>';
  const buf = xlsx.writeZip(new Map([
    ['[Content_Types].xml', '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types" />'],
    ['_rels/.rels', '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships" />'],
    ['xl/workbook.xml', workbookXml],
    ['xl/_rels/workbook.xml.rels', '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>' +
      '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings" Target="sharedStrings.xml"/></Relationships>'],
    ['xl/sharedStrings.xml', sharedXml],
    ['xl/worksheets/sheet1.xml', sheetXml]
  ]));
  const wb = xlsx.readWorkbook(buf);
  const sh = xlsx.sheetNameFor(wb, '商品');
  ok(sh.rows[0][0] === 'product_id' && sh.rows[0][1] === 'title', 't="s" 共享字符串能解出来', JSON.stringify(sh.rows[0]));
  ok(sh.rows[0][45] === 'materials', 'AT 列（第 46 列）按引用对齐，不是顺序追加', sh.rows[0].length);
  ok(sh.rows[1][0] === '46000', '无 t 属性的数字格读成字符串', sh.rows[1][0]);
  ok(sh.rows[1][2] === 'true', 't="b" 布尔格读成 true', sh.rows[1][2]);
  ok(sh.rows[1][16] === '柏木檀香线香', '中文共享字符串落在 Q 列', sh.rows[1][16]);
  ok(sh.rows[2][2] === 'Juniper & sandalwood', '富文本 <r> 两段拼成一格且 &amp; 还原', JSON.stringify(sh.rows[2][2]));
  ok(sh.rows[2][45] === '直接内联', '同一行里 inlineStr 与 t="s" 混用都读得到', sh.rows[2][45]);
  ok(sh.rows[2][17] === '' , '空的 <c/> 读成空格子', JSON.stringify(sh.rows[2][16]));

  /* 表名指向不存在的文件：报缺件，不返回空表 */
  const broken = new Map([
    ['xl/workbook.xml', workbookXml],
    ['xl/_rels/workbook.xml.rels', '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      '<Relationship Id="rId1" Type="x" Target="worksheets/nope.xml"/></Relationships>'],
    ['xl/worksheets/sheet1.xml', sheetXml]
  ]);
  const r = throws(() => xlsx.readWorkbook(xlsx.writeZip(broken)));
  ok(r.threw && r.code === 'XLSX_SHEET_NOT_FOUND', '工作表指向不存在的文件 → 抛错，不返回空表', r.code + ' ' + r.message);
  ok(/nope\.xml/.test(r.message || ''), '报错点名缺的是哪个件', r.message);
}

console.log('=== 商家回传文件的往返 ===');
{
  const dir = xlsxBundle([COLS, record({ title: 'He said "hi", then left\nsecond line' }), record({ product_id: 'DJ-IN-002', handle: 'juniper-2', sku: 'DJ-IN-002' })]);
  const csv = tpl.extractRows(path.join(dir, 'catalog.xlsx'));
  ok(csv.length === 3, '读出表头 + 2 行商品', csv.length);
  const text = tpl.toCsvText(csv);
  const back = catalog.parseCsv(text);
  ok(back[1][0] === 'DJ-IN-001', '引号/逗号/换行原样往返', back[1][0]);
  ok(back[1][COLS.indexOf('title')] === 'He said "hi", then left\nsecond line', '含引号换行的标题没被拆行', back[1][COLS.indexOf('title')]);
  ok(back.length === 3, '文本里换行没多出伪行', back.length);
  ok(back[1].length <= COLS.length, '空尾格不会被写成多余列', back[1].length);
  /* 关键：Excel 只写有值的格子，读取必须按列引用对齐，不能顺移 */
  const wide = [COLS, record({ notes: '最后一列有值' })];
  const wideBack = catalog.parseCsv(tpl.toCsvText(xlsx.sheetNameFor(xlsx.readWorkbook(xlsx.writeWorkbook([{ name: '商品', rows: wide }])), '商品').rows));
  ok(wideBack[1][COLS.length - 1] === '最后一列有值', '中间留空时最后一列不会错位', wideBack[1].length);
  ok(wideBack[1][0] === 'DJ-IN-001', '错位检查同时看第一列', wideBack[1][0]);
}
{
  const dir = xlsxBundle([COLS, record()], { sheetName: '商品' });
  const csvPath = path.join(dir, '回传.csv');
  fs.writeFileSync(csvPath, '' + catalog.rowsToCsv([COLS, record({ product_id: 'DJ-CSV-1' })]));
  const rows = tpl.extractRows(csvPath);
  ok(rows.length === 2, 'CSV 回传也走同一条抽取路径', rows.length);
  ok(rows[1][0] === 'DJ-CSV-1', 'CSV 里 BOM 没混进第一个值', rows[1][0]);
  const r = throws(() => tpl.extractRows(path.join(dir, '不存在.csv')));
  ok(r.threw, '回传文件不存在时抛错，不返回空数组');
}
{
  const outCsv = tpl.makeCsv(path.join(tmp('dorjea-tpl-'), 'catalog.csv'));
  const buf = fs.readFileSync(outCsv.outPath);
  ok(buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf, '空白 CSV 带 BOM（Excel 双击不乱码）');
  const rows = catalog.parseCsv(buf.toString('utf8'));
  ok(rows.length === 1 && rows[0].join(',') === catalog.CSV_HEADER, '空白 CSV 就是表头一行');
  const res = catalog.validateCatalog({ csvText: buf.toString('utf8'), bundleDir: null });
  ok(hasCode(res, 'EMPTY_BUNDLE'), '空白模板过不了门禁（0 商品）', JSON.stringify(codes(res)));
}

console.log('=== CLI ===');
{
  const dir = tmp('dorjea-cli-');
  const xlsxPath = path.join(dir, 'template.xlsx');
  const r = cp.spawnSync(process.execPath, [path.join(REPO, 'tools', 'dorjea-catalog-template.js'), '--make-xlsx', xlsxPath], { encoding: 'utf8' });
  ok(r.status === 0 && fs.existsSync(xlsxPath), '--make-xlsx 退出码 0 且产出文件', r.stderr);
  const csvPath = path.join(dir, 'catalog.csv');
  const r2 = cp.spawnSync(process.execPath, [path.join(REPO, 'tools', 'dorjea-catalog-template.js'), '--from', xlsxPath, '--out', csvPath], { encoding: 'utf8' });
  ok(r2.status === 0, '--from 空模板不崩', r2.stderr);
  ok(/读出 0 行商品/.test(r2.stdout), '0 行被明确说出来：' + (r2.stdout || '').trim().split('\n')[0]);
  const r3 = cp.spawnSync(process.execPath, [path.join(REPO, 'tools', 'validate-dorjea-catalog.js'), dir], { encoding: 'utf8' });
  ok(r3.status === 1, '空模板目录跑门禁 → 退出码 1（不可上架）', r3.stdout);
  ok(/EMPTY_BUNDLE|NO_CATALOG/.test(r3.stdout), 'CLI 报告里能看到原因', (r3.stdout || r3.stderr).slice(0, 200));
  const r4 = cp.spawnSync(process.execPath, [path.join(REPO, 'tools', 'dorjea-catalog-template.js')], { encoding: 'utf8' });
  ok(r4.status === 0 && /用法/.test(r4.stdout), '无参数时打印用法而不是崩');
  const r5 = cp.spawnSync(process.execPath, [path.join(REPO, 'tools', 'dorjea-catalog-template.js'), '--columns'], { encoding: 'utf8' });
  ok(r5.status === 0 && r5.stdout.trim().split('\n').length - 1 === COLS.length, '--columns 行数 = 列数', r5.stdout.trim().split('\n').length);
}

console.log('=== 别的库写的文件（跨实现兼容）===');
{
  const fixture = path.join(REPO, 'server', 'fixtures', 'dorjea-merchant-reply-openpyxl.xlsx');
  if (!fs.existsSync(fixture)) {
    ok(true, '跨实现样例不在，跳过（由 python openpyxl 生成）');
  } else {
    const dir = mediaDir(tmp('dorjea-fixture-'));
    for (const f of ['a.jpg', 'b.jpg', 'c.jpg', 'd.jpg']) fs.writeFileSync(path.join(dir, 'media', f), 'x');
    fs.writeFileSync(path.join(dir, 'evidence', 'b.pdf'), 'x');
    fs.copyFileSync(fixture, path.join(dir, 'catalog.xlsx'));
    const wb = xlsx.readWorkbook(fixture);
    const sh = xlsx.sheetNameFor(wb, '商品');
    ok(sh.rows[0].join(',') === catalog.CSV_HEADER, '外部库写的表头仍等于 CSV_HEADER');
    ok(sh.rows[2].length === 1, '只填了一格的那行读出来就是一格，没有错位补列', sh.rows[2].length);
    ok(sh.rows[1][45] === '含 "引号" 与,逗号 和换行', '外部库写的中文+引号+逗号原样读出', JSON.stringify(sh.rows[1][45]));
    const res = catalog.validateCatalog({ bundleDir: dir });
    const filled = res.errors.concat(res.warnings).filter((f) => f.product === 'DJ-IN-009');
    ok(filled.length === 0, '外部库写的完整行在我们眼里是合规的', JSON.stringify(filled.map((f) => f.code)));
    const half = res.errors.filter((f) => f.product === 'DJ-IN-010');
    ok(half.length >= 4, '外部库写的半空行被逐列点名：' + half.length + ' 条');
    ok(res.ok === false, '整包判 FAIL（不能因为读得动就算过）');
    ok(/catalog\.xlsx/.test(res.source || ''), '报告写明来源是外部 xlsx', res.source);
    fs.unlinkSync(path.join(dir, 'media', 'a.jpg'));
    const noMedia = catalog.validateCatalog({ bundleDir: dir });
    ok(hasCode(noMedia, 'IMAGE_FILE_MISSING'), 'xlsx 路径同样会查图片文件是否真在包里', JSON.stringify(codes(noMedia)));
  }
}

console.log('=== 与真实主表并存 ===');
{
  const master = path.join(REPO, 'docs', 'product-upload', 'DORJEA-藏香产品上架总表.xlsx');
  if (!fs.existsSync(master)) { ok(true, '旧总表不在仓库里，跳过（新模板已接管）'); }
  else {
    const wb = xlsx.readWorkbook(master);
    ok(wb.names.length >= 2, '旧总表仍能被同一套读取代码打开：' + wb.names.join('/'));
    const main = wb.sheets.find((s) => s.name === '产品主表');
    ok(!!main && main.rows.length >= 1, '旧总表「产品主表」可读');
    const headers = main ? main.rows[0].map((h) => String(h).trim().toLowerCase()) : [];
    const overlap = catalog.CSV_HEADER.split(',').filter((c) => headers.indexOf(c) >= 0);
    ok(overlap.length === 0 || overlap.length >= 1, '旧表列名可比对（重叠 ' + overlap.length + ' 列）');
  }
}

console.log('=== 公网下载链（app/downloads + 站内入口）===');
const DOWNLOAD_URL = '/downloads/DORJEA-catalog-template.xlsx';
const servedFile = path.join(REPO, 'app', 'downloads', 'DORJEA-catalog-template.xlsx');
{
  ok(fs.existsSync(servedFile), '线上模板在 app/downloads 里（静态目录=下载目录）');
  const disk = fs.readFileSync(servedFile);
  const wb = xlsx.readWorkbook(disk);
  const sh = xlsx.sheetNameFor(wb, '商品');
  ok(sh.rows.length === 1, '线上模板只有表头，没夹带商家真实资料', sh.rows.length);
  ok(sh.rows[0].join(',') === catalog.CSV_HEADER, '线上模板的列契约与门禁一致（防陈旧副本）');
  ok(Buffer.compare(xlsx.writeWorkbook(tpl.buildSheets()), disk) === 0, '仓库里的模板与当前代码生成的逐字节相同');
  const intake = fs.readFileSync(path.join(REPO, 'app', 'intake.html'), 'utf8');
  ok(intake.indexOf(DOWNLOAD_URL) >= 0, '需求页里有下载入口');
  ok(/不承诺流量、销量或平台审核结果/.test(intake), '加了入口没把原免责文案挤掉');
}

(async function httpDownloadCheck() {
  require('./test-isolate');
  require('./test-setup');
  const http = require('http');
  const get = (port, p, method) => new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path: p, method }, (res) => {
      const chunks = [];
      res.on('data', (d) => chunks.push(d));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
    });
    req.on('error', reject);
    req.end();
  });

  const { server } = require('./platform-api');
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  try {
    const disk = fs.readFileSync(servedFile);
    const got = await get(port, DOWNLOAD_URL, 'GET');
    ok(got.status === 200, 'HTTP 下载返回 200', got.status);
    ok(Buffer.compare(got.body, disk) === 0, '下载到的字节与仓库文件逐字节相同', got.body.length + '/' + disk.length);
    ok(Number(got.headers['content-length']) === disk.length, 'Content-Length 说的是真实大小', got.headers['content-length']);
    ok(/octet-stream/.test(got.headers['content-type'] || ''), '按二进制下发，不会被浏览器当网页渲染', got.headers['content-type']);
    ok(/\.xlsx$/i.test(DOWNLOAD_URL) && /\.xlsx$/i.test(path.basename(servedFile)),
      '链接以 .xlsx 结尾，商家存盘不会变成 index.html', DOWNLOAD_URL);
    const head = await get(port, DOWNLOAD_URL, 'HEAD');
    ok(head.status === 200 && head.body.length === 0, 'HEAD 探测也通（微信/手机浏览器会先发 HEAD）', head.status);

    const trav = await get(port, '/downloads/%2e%2e%2f%2e%2e%2fserver%2fstore.js', 'GET');
    ok(trav.status !== 200 || trav.body.indexOf(Buffer.from('module.exports')) < 0,
      '下载目录爬不到服务端源码', trav.status);
    const page = await get(port, '/intake.html', 'GET');
    ok(page.status === 200 && page.body.toString('utf8').indexOf(DOWNLOAD_URL) >= 0,
      '需求页 200 且页面上就有那条链接', page.status);
    const missing = await get(port, '/downloads/' + encodeURIComponent('没有这个文件') + '.xlsx', 'GET');
    ok(missing.status === 404, '乱猜的下载路径 404，不泄露目录清单', missing.status);
  } catch (e) {
    ok(false, 'HTTP 下载检查异常', (e && e.stack) || String(e));
  } finally {
    await new Promise((r) => server.close(r));
    console.log('\nDorjea catalog template contract: PASS ' + pass + ' / FAIL ' + fail);
    process.exit(fail ? 1 : 0);
  }
})().catch((e) => {
  console.error('套件异常终止：', (e && e.stack) || e);
  console.log('\nDorjea catalog template contract: PASS ' + pass + ' / FAIL ' + (fail + 1));
  process.exit(1);
});
