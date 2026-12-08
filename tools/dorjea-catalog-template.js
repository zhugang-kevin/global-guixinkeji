'use strict';

/* 商家上架模板的单一来源。存在理由：模板说明、tag 词表、验收门禁必须来自同一张表，
   否则我们会拿着 A 列要求收料，用 B 列判定合格。

   用法：
     node tools/dorjea-catalog-template.js --make-xlsx out/DORJEA-catalog-template.xlsx
     node tools/dorjea-catalog-template.js --make-csv  out/catalog.csv
     node tools/dorjea-catalog-template.js --from      商家回传.xlsx --out 包/catalog.csv
     node tools/dorjea-catalog-template.js --columns        （打印列契约，给文档用） */

const fs = require('fs');
const path = require('path');
const xlsx = require('./xlsx-lite.js');
const catalog = require('./validate-dorjea-catalog.js');

const REPO = path.resolve(__dirname, '..');
const BOM = String.fromCharCode(0xFEFF);
const SHEET_PRODUCTS = '商品';

/* need: required=永远必填 / active=上架(active)必填 / conditional=看别的列填没填 / optional */
const COLUMNS = [
  { name: 'product_id', cn: '产品ID', group: '标识', need: 'required', example: 'DJ-IN-001', why: '对账主键；重复会被当成同一条覆盖掉' },
  { name: 'name_cn', cn: '中文名（内部）', group: '标识', need: 'optional', example: '柏木檀香线香', why: '只用于你们内部对账，不进前台' },
  { name: 'title', cn: '英文标题', group: '内容', need: 'required', example: 'DORJEA Juniper Incense, 30 Sticks', why: '商品页标题、搜索结果都读它；不能出现中文' },
  { name: 'handle', cn: 'URL handle', group: '内容', need: 'required', example: 'juniper-incense-30', why: '小写字母数字加连字符；以后改要 301' },
  { name: 'body_html', cn: '商品描述（HTML）', group: '内容', need: 'active', example: '<p>Hand-rolled juniper sticks, 21 cm.</p>', why: '空的话商品页只有图；这里出现的宣称词会被逐条查证据' },
  { name: 'type', cn: '产品类型', group: '内容', need: 'active', example: 'Incense', why: '筛选页和分类找不到没类型的商品' },
  { name: 'tags', cn: '标签（分号分隔）', group: '内容', need: 'active', example: 'incense;morning', why: '集合按 tag 自动匹配；词表外的 tag 等于商品进不了任何集合' },
  { name: 'status', cn: '状态', group: '内容', need: 'required', example: 'draft', why: '只能是 draft / active / archive；active 会收紧全部必填' },

  { name: 'sku', cn: 'SKU', group: '变体', need: 'required', example: 'DJ-IN-001', why: '订单和库存要靠它回溯到这一条' },
  { name: 'price_usd', cn: '售价 USD', group: '变体', need: 'required', example: '28.00', why: '无效价格进不了结账' },
  { name: 'compare_at_usd', cn: '划线价 USD', group: '变体', need: 'conditional', example: '', why: '只在真有历史成交价时填；低于或等于售价会被当假折扣硬拒' },
  { name: 'cost_usd', cn: '成本 USD（内部）', group: '变体', need: 'optional', example: '9.40', why: '只在内部算毛利，不进前台' },
  { name: 'inventory', cn: '库存', group: '变体', need: 'required', example: '12', why: '负数或小数会造成超卖' },
  { name: 'weight_g', cn: '运费重量 g', group: '变体', need: 'active', example: '180', why: '缺了算不出运费，结账页给不出运费方案' },
  { name: 'barcode', cn: 'GTIN / EAN', group: '变体', need: 'optional', example: '', why: '不合法会影响 Google Shopping 收录' },
  { name: 'hs_code', cn: 'HS Code', group: '变体', need: 'active', example: '3306.10', why: '报关和关税都要它' },

  { name: 'origin_country', cn: '原产国', group: '产地', need: 'active', example: 'China', why: '原产地标识与报关共用' },
  { name: 'origin_region', cn: '产区（自治区/省）', group: '产地', need: 'conditional', example: 'Tibet', why: '写了西藏产地就必须有区或县，否则算无证产地宣称' },
  { name: 'origin_county', cn: '产县 / 产地城镇', group: '产地', need: 'conditional', example: 'Maizhokang', why: '同上，越具体越能核' },
  { name: 'shipping_from', cn: '发货地', group: '产地', need: 'active', example: 'Lhasa, China', why: '发货时效和清关说明要写清从哪发' },
  { name: 'target_markets', cn: '目标市场（内部）', group: '产地', need: 'optional', example: 'US;EU;UK', why: '决定合规矩阵查哪几栏，不进前台' },

  { name: 'materials', cn: '成分', group: '溯源', need: 'active', example: 'Juniper powder, sandalwood powder, natural binder', why: '商品页规格表 Materials 行；空则显示 Missing' },
  { name: 'craft_method', cn: '工艺', group: '溯源', need: 'active', example: 'Hand-rolled', why: '规格表 Method 行；空则显示 Missing' },
  { name: 'batch', cn: '批次号', group: '溯源', need: 'active', example: 'B-2026-11', why: '规格表 Batch 行；出问题要靠它定位到具体一批' },
  { name: 'production_date', cn: '生产日期', group: '溯源', need: 'active', example: '2026-11-12', why: '规格表 Production date 行' },
  { name: 'artisan_name', cn: '制作人姓名', group: '溯源', need: 'conditional', example: 'Dorjea Lhamo', why: '填了名字就必须同时给同意；不填则规格表 Made by 显示 Pending' },
  { name: 'artisan_consent', cn: '制作人同意公开', group: '溯源', need: 'conditional', example: 'true', why: 'true / false。false 时不能公开人名' },
  { name: 'workshop_name', cn: '工坊名称', group: '溯源', need: 'optional', example: 'Lhasa workshop', why: '规格表 Workshop 行；不填显示 Pending，不算错' },
  { name: 'workshop_address', cn: '工坊地址', group: '溯源', need: 'conditional', example: 'Chengguan, Lhasa', why: '写了工坊名就要地址，否则无法核实' },
  { name: 'verification_status', cn: '核验状态', group: '溯源', need: 'required', example: 'documented', why: '枚举：unverified / pending / internal / documented / verified' },
  { name: 'verification_level', cn: '核验等级 1-5', group: '溯源', need: 'conditional', example: '2', why: '主题固定输出「X / 5」，超范围会显示成 9 / 5' },
  { name: 'verification_method', cn: '核验方式', group: '溯源', need: 'optional', example: 'site visit 2026-11', why: '说明这一等级是怎么来的' },

  { name: 'images', cn: '图片文件名（分号分隔）', group: '媒体', need: 'required', example: 'dj-in-001-main.jpg;dj-in-001-detail.jpg;dj-in-001-label.jpg;dj-in-001-workshop.jpg', why: '文件名必须真的在资料包 media/ 里；至少 4 张（主图/细节/标签/工坊）' },
  { name: 'alt_texts', cn: '图片 alt（分号分隔）', group: '媒体', need: 'required', example: 'Box front;Stick close-up;Label back;Workshop table', why: '数量要与图片一致；读屏和图片来源都靠它' },
  { name: 'video', cn: '视频文件名', group: '媒体', need: 'optional', example: 'dj-in-001.mp4', why: '没有就空着，别填外链' },

  { name: 'seo_title', cn: 'SEO Title', group: 'SEO', need: 'active', example: 'Juniper Incense, 30 Sticks | DORJEA', why: '超过 60 字符搜索结果会截断' },
  { name: 'meta_description', cn: 'Meta Description', group: 'SEO', need: 'active', example: 'Hand-rolled juniper incense with batch and workshop details.', why: '空的话搜索摘要由主题默认拼，可读性差' },
  { name: 'keywords', cn: '关键词（内部）', group: 'SEO', need: 'optional', example: 'tibetan incense;juniper', why: '给写文案的人看，不进结构化数据' },

  { name: 'oem_factory', cn: '生产工厂（内部，不公开）', group: '内部', need: 'optional', example: '', why: '明确不公开，只用于追溯' },
  { name: 'test_report', cn: '检测报告（包内路径）', group: '内部', need: 'conditional', example: 'evidence/lab-2026-11.pdf', why: '写 verified 或任何环保/认证词时的依据' },
  { name: 'certifications', cn: '证书编号', group: '内部', need: 'conditional', example: '', why: '写 certified / organic 之类必须有编号' },
  { name: 'evidence_ref', cn: '证据文件（包内路径）', group: '内部', need: 'required', example: 'evidence/batch-2026-11.pdf', why: '至少一份能打开的文件；指向不存在的文件等于没有证据' },
  { name: 'faq_count', cn: 'FAQ 条数', group: '内部', need: 'optional', example: '5', why: '商品页 FAQ 区块规划用' },
  { name: 'owner', cn: '负责人', group: '内部', need: 'optional', example: '', why: '退回补料时知道找谁' },
  { name: 'due_date', cn: '截止日期', group: '内部', need: 'optional', example: '2026-12-20', why: '排期用' },
  { name: 'notes', cn: '备注', group: '内部', need: 'optional', example: '', why: '任何需要人工看的一句话' }
];

function headerNames() {
  return COLUMNS.map((c) => c.name);
}

function assertContract() {
  const gate = catalog.CSV_HEADER.split(',');
  const mine = headerNames();
  const missing = gate.filter((c) => mine.indexOf(c) < 0);
  const extra = mine.filter((c) => gate.indexOf(c) < 0);
  if (missing.length || extra.length) {
    throw new Error('TEMPLATE_CONTRACT_DRIFT: 模板缺列 ' + missing.join(',') + ' / 多出列 ' + extra.join(','));
  }
  return true;
}

function tagVocabulary() {
  const taxonomy = catalog.loadTaxonomy();
  const tally = new Map();
  for (const c of taxonomy.collections) for (const t of new Set(c.tags)) tally.set(t, (tally.get(t) || 0) + 1);
  return { taxonomy, primaries: Array.from(tally.entries()).filter(([, n]) => n >= 2).map(([t]) => t) };
}

function sheetProduct() {
  return { name: SHEET_PRODUCTS, rows: [headerNames()] };
}

function sheetGuide() {
  const rows = [['列名（别改）', '中文说明', '分组', '何时必填', '能不能给顾客看到', '示例', '不填/填错会怎样']];
  for (const c of COLUMNS) {
    rows.push([
      c.name, c.cn, c.group,
      c.need === 'required' ? '永远必填'
        : c.need === 'active' ? '上架时必填（draft 可先空）'
          : c.need === 'conditional' ? '看条件（见说明）' : '可空',
      catalog.PUBLIC_COLUMNS.indexOf(c.name) >= 0 ? '会显示到前台' : '内部字段',
      c.example || '', c.why
    ]);
  }
  rows.push([]);
  rows.push(['三条硬规则', '1 前台字段不能出现中文；2 没有依据的词（non-toxic / organic / certified / 疗效）不要写；3 verified 必须有能打开的报告文件', '', '', '', '', '']);
  rows.push(['日期怎么写', 'production_date / due_date 请写成文本 2026-11-12。Excel 会自动改成日期数字，我们会还原，但还原不了的（比如只写 2026）会被退回。', '', '', '', '', '']);
  rows.push(['状态怎么用', '先交 draft，我们跑门禁；改成 active 之前必须把 draft 阶段的所有提醒补齐', '', '', '', '', '']);
  return { name: '填写说明', rows };
}

function sheetTags() {
  const { taxonomy, primaries } = tagVocabulary();
  const rows = [['可用 tag', '是否主类目标', '命中哪些集合（集合按 tag 自动匹配）']];
  for (const tag of taxonomy.tags) {
    const hits = taxonomy.collections.filter((c) => c.tags.indexOf(tag) >= 0).map((c) => c.handle);
    rows.push([tag, primaries.indexOf(tag) >= 0 ? '是' : '否', hits.join(' / ')]);
  }
  rows.push([]);
  rows.push(['集合清单', '', '']);
  for (const c of taxonomy.collections) rows.push([c.handle, c.title, c.tags.join(' + ') + '（match=' + c.match + '）']);
  rows.push([]);
  rows.push(['注意', '词表外的 tag 不命中任何集合规则，商品只会出现在 /collections/all', '']);
  return { name: 'tag词表', rows };
}

function sheetEvidence() {
  const rows = [['资料类型', '最低要求', '放在包里的位置', '没有它前台会怎样']];
  for (const spec of catalog.SPEC_ROWS) {
    rows.push([spec.column, spec.row + ' 行的来源', 'catalog.csv 的 ' + spec.column + ' 列', '规格表 ' + spec.row + ' 行显示 ' + spec.shows]);
  }
  rows.push(['图片', catalog.MIN_IMAGES + ' 张起', 'media/', '图片位空着，Provenance 区块填不满']);
  rows.push(['检测报告', '能打开的 pdf/图片', 'evidence/', '写了 verified 却没有文件 → 门禁直接拒']);
  rows.push(['授权同意', '制作人书面同意', 'evidence/', '有人名无同意 → 门禁直接拒']);
  return { name: '证据清单', rows };
}

function buildSheets() {
  return [sheetProduct(), sheetGuide(), sheetTags(), sheetEvidence()];
}

function toCsvText(rows) {
  return catalog.rowsToCsv(rows);
}

/* 商家回传的 xlsx / csv → catalog.csv 文本 */
function extractRows(source, sheetName) {
  const wanted = sheetName || SHEET_PRODUCTS;
  if (/\.csv$/i.test(source)) {
    const parsed = catalog.parseCsv(fs.readFileSync(source, 'utf8'));
    if (!parsed.length) throw Object.assign(new Error('CSV_EMPTY: ' + source), { code: 'CSV_EMPTY' });
    return parsed;
  }
  const wb = xlsx.readWorkbook(source);
  const sheet = xlsx.sheetNameFor(wb, wanted);
  if (!sheet.rows.length) {
    throw Object.assign(new Error('SHEET_EMPTY: 「' + wanted + '」里一行都没有'), { code: 'SHEET_EMPTY' });
  }
  return sheet.rows;
}

function makeCsv(outPath) {
  const text = BOM + toCsvText([headerNames()]);
  fs.mkdirSync(path.dirname(path.resolve(outPath)), { recursive: true });
  fs.writeFileSync(outPath, text);
  return { outPath, columns: headerNames().length };
}

function makeXlsx(outPath) {
  const buf = xlsx.writeWorkbook(buildSheets());
  fs.mkdirSync(path.dirname(path.resolve(outPath)), { recursive: true });
  fs.writeFileSync(outPath, buf);
  return { outPath, bytes: buf.length, sheets: buildSheets().map((s) => s.name) };
}

function main() {
  const args = process.argv.slice(2);
  const flag = (name) => args.indexOf(name) >= 0;
  const value = (name) => {
    const i = args.indexOf(name);
    return i >= 0 ? args[i + 1] : null;
  };
  assertContract();
  try {
    if (flag('--columns')) {
      console.log(toCsvText([['name', 'cn', 'group', 'need', 'public']].concat(
        COLUMNS.map((c) => [c.name, c.cn, c.group, c.need, catalog.PUBLIC_COLUMNS.indexOf(c.name) >= 0 ? 'yes' : 'no'])
      )));
      return;
    }
    if (flag('--make-csv')) {
      const r = makeCsv(value('--make-csv'));
      console.log('模板 CSV 已生成：' + r.outPath + '（' + r.columns + ' 列）');
      return;
    }
    if (flag('--make-xlsx')) {
      const r = makeXlsx(value('--make-xlsx'));
      console.log('模板 xlsx 已生成：' + r.outPath);
      console.log('  ' + r.bytes + ' 字节，工作表：' + r.sheets.join(' / '));
      return;
    }
    if (flag('--from')) {
      const src = value('--from');
      if (!fs.existsSync(src)) { console.error('找不到文件：' + src); process.exitCode = 2; return; }
      const rows = extractRows(src, value('--sheet'));
      const text = toCsvText(rows);
      const out = value('--out');
      if (out) { fs.mkdirSync(path.dirname(path.resolve(out)), { recursive: true }); fs.writeFileSync(out, text); }
      console.log('读出 ' + (rows.length - 1) + ' 行商品，列数 ' + rows[0].length + (out ? ' → ' + out : ''));
      if (!out) process.stdout.write(text);
      return;
    }
  } catch (e) {
    console.error('失败：' + (e.code || '') + ' ' + e.message);
    process.exitCode = 1;
    return;
  }
  console.log('用法：--make-xlsx <路径> | --make-csv <路径> | --from <商家回传.xlsx|.csv> [--out <路径>] [--sheet 商品] | --columns');
}

if (require.main === module) main();

module.exports = {
  SHEET_PRODUCTS,
  COLUMNS,
  headerNames,
  assertContract,
  tagVocabulary,
  buildSheets,
  toCsvText,
  extractRows,
  makeCsv,
  makeXlsx
};
