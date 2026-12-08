'use strict';

/* 商家回传商品资料的验收门禁。存在理由：能不能上架不能靠谁读一眼表格的感觉。
   纯离线：不联网、不碰 Shopify、不发消息；只读一个资料包目录。

   一个资料包 =
     catalog.csv     必填；商家用 Excel 回传时改名 catalog.xlsx 也可以，列契约完全一致
     media/          商品图（images 列里的文件名）
     evidence/       检测报告、授权、批次单（test_report / evidence_ref 列里的相对路径）

   错误分两档：
     blocking  前台会说出没有依据的话（无证 verified、假折扣、无证疗效宣称、公开字段带中文）
     其余      字段缺口，draft 阶段允许，status=active 时升为错误
   每条错误都带 consequence：这一格空着，顾客那边会看到什么。 */

const fs = require('fs');
const path = require('path');
const xlsx = require('./xlsx-lite.js');

const REPO = path.resolve(__dirname, '..');
const CSV_HEADER = [
  'product_id', 'name_cn', 'title', 'handle', 'body_html', 'type', 'tags', 'status',
  'sku', 'price_usd', 'compare_at_usd', 'cost_usd', 'inventory', 'weight_g', 'barcode', 'hs_code',
  'origin_country', 'origin_region', 'origin_county', 'shipping_from', 'target_markets',
  'materials', 'craft_method', 'batch', 'production_date', 'artisan_name', 'artisan_consent',
  'workshop_name', 'workshop_address', 'verification_status', 'verification_level', 'verification_method',
  'images', 'alt_texts', 'video',
  'seo_title', 'meta_description', 'keywords',
  'oem_factory', 'test_report', 'certifications', 'evidence_ref',
  'faq_count', 'owner', 'due_date', 'notes'
].join(',');

/* 顾客会看到的列：这些列里出现中文，违反 English-only */
const PUBLIC_COLUMNS = [
  'title', 'handle', 'body_html', 'type', 'materials', 'craft_method', 'batch', 'production_date',
  'artisan_name', 'workshop_name', 'workshop_address', 'shipping_from', 'alt_texts',
  'seo_title', 'meta_description', 'video'
];

/* 主题真的会显示的 metafield（扫 liquid 得到，别手写死） */
const META_COLUMNS = [
  'materials', 'craft_method', 'batch', 'production_date', 'artisan_name', 'workshop_name',
  'workshop_address', 'verification_status', 'verification_level', 'verification_method',
  'origin_country', 'origin_region', 'origin_county'
];

const STATUSES = ['draft', 'active', 'archive'];
const VERIFICATION_STATUSES = ['', 'unverified', 'pending', 'internal', 'documented', 'verified'];
const MIN_IMAGES = 4;

/* 来源：dorjea-theme-os2/sections/dorjea-product-specs.liquid:26-33 的 if/else 分支。
   Missing = 硬缺口；Pending = 主题认可的"还没补"状态，所以只算提醒。 */
const SPEC_ROWS = [
  { column: 'materials', row: 'Materials', shows: 'Missing' },
  { column: 'craft_method', row: 'Method', shows: 'Missing' },
  { column: 'batch', row: 'Batch', shows: 'Missing' },
  { column: 'production_date', row: 'Production date', shows: 'Missing' },
  { column: 'artisan_name', row: 'Made by', shows: 'Pending' },
  { column: 'workshop_name', row: 'Workshop', shows: 'Pending' },
  { column: 'verification_level', row: 'Verification', shows: 'Not yet assigned' }
];

const MEDICAL_CLAIMS = [
  /\bcure[sd]?\b/i, /\bheal(?:s|ing)?\b/i, /\banxiety\b/i, /\bstress relief\b/i, /\binsomnia\b/i,
  /\bdepress(?:ion|ant)\b/i, /\bsleep (?:quality|disorder)s?\b/i, /\btherapeutic\b/i,
  /\banti-?(?:bacterial|microbial|viral|fungal)\b/i, /\breliev(?:es|ing) (?:pain|symptoms)\b/i,
  /\breduces? (?:stress|anxiety|pain)\b/i, /\bFDA\b/, /\bWHO\b/
];
const GREEN_CLAIMS = [
  /\bnon-?toxic\b/i, /\btoxin-?free\b/i, /\bchemical-?free\b/i, /\ball[- ]natural\b/i,
  /\beco-?friendly\b/i, /\bsustainable\b/i, /\bbiodegradable\b/i, /\bcompostable\b/i,
  /\borganic\b/i, /\bcertified\b/i, /\bpesticide-?free\b/i, /\bhypoallergenic\b/i,
  /\batm-?safe\b/i, /\bsafe for (?:children|pets|pregnan)/i
];
const ORIGIN_CLAIMS = [/\bmade in tibet\b/i, /\bfrom tibet\b/i, /\btibetan[- ]made\b/i, /\bhandmade in tibet\b/i];

/* --- CSV --- */

function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  const src = String(text == null ? '' : text).replace(/^﻿/, '');
  let i = 0;
  const pushField = () => { row.push(field); field = ''; };
  const pushRow = () => {
    pushField();
    const blank = row.every((cell) => String(cell).trim() === '');
    if (!blank) rows.push(row);
    row = [];
  };
  while (i < src.length) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"') {
        if (src[i + 1] === '"') { field += '"'; i += 2; continue; }
        quoted = false; i += 1; continue;
      }
      field += ch; i += 1; continue;
    }
    if (ch === '"') { quoted = true; i += 1; continue; }
    if (ch === ',') { pushField(); i += 1; continue; }
    if (ch === '\r') { i += 1; continue; }
    if (ch === '\n') { pushRow(); i += 1; continue; }
    field += ch; i += 1;
  }
  if (field !== '' || row.length) pushRow();
  return rows;
}

function splitList(value) {
  return String(value == null ? '' : value)
    .split(/[;|]/)
    .map((s) => s.trim())
    .filter((s) => s !== '');
}

/* --- 词表：从 docs/dorjea-taxonomy-map.json 的集合规则里推，不另写一份 --- */

function loadTaxonomy(file) {
  let map;
  try {
    map = JSON.parse(fs.readFileSync(file || path.join(REPO, 'docs', 'dorjea-taxonomy-map.json'), 'utf8'));
  } catch (e) {
    return { collections: [], tags: [], error: 'TAXONOMY_UNREADABLE: ' + e.message };
  }
  const collections = [];
  const tags = new Set();
  for (const c of (map.collections || [])) {
    const conditions = ((c.rule || {}).conditions || []).map((x) => String(x.value).toLowerCase());
    collections.push({ handle: c.handle, title: c.title, match: (c.rule || {}).match || 'all', tags: conditions });
    for (const t of conditions) tags.add(t);
  }
  for (const p of (map.products || [])) for (const t of (p.tags || [])) tags.add(String(t).toLowerCase());
  return { collections, tags: Array.from(tags).sort(), error: null };
}

/* --- 主题实际读取的 metafield --- */

function walkLiquid(dir, out) {
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { return out; }
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walkLiquid(full, out);
    else if (/\.liquid$/.test(entry.name)) out.push(full);
  }
  return out;
}

function renderedMetafields(themeDir) {
  const files = walkLiquid(themeDir || path.join(REPO, 'dorjea-theme-os2'), []);
  const keys = new Set();
  for (const file of files) {
    let text;
    try { text = fs.readFileSync(file, 'utf8'); } catch (e) { continue; }
    for (const m of text.matchAll(/dorjea[.:]([a-z_]+)/g)) keys.add(m[1]);
    for (const m of text.matchAll(/\bmf\.([a-z_]+)/g)) keys.add(m[1]);
  }
  return Array.from(keys).sort();
}

/* 资料列名（craft_method）与主题 key（craft_method / method）之间的别名 */
const META_ALIASES = {
  materials: ['materials', 'material_origin', 'material_source'],
  craft_method: ['craft_method', 'method'],
  verification_method: ['verification_method']
};

function metaIsRendered(column, rendered) {
  if (rendered.indexOf(column) >= 0) return true;
  for (const alias of (META_ALIASES[column] || [])) if (rendered.indexOf(alias) >= 0) return true;
  return false;
}

/* --- 校验 --- */

function isNumber(value) { return /^-?\d+(?:\.\d+)?$/.test(String(value).trim()); }

function hasCjk(value) { return /[㐀-䶿一-鿿豈-﫿぀-ヿ가-힯]/.test(String(value || '')); }

function escapeHtmlFree(value) { return String(value || '').replace(/<[^>]*>/g, ' '); }

function isUnsafeRel(rel) {
  const clean = String(rel || '').replace(/\\/g, '/').trim();
  return !clean || clean.includes('..') || clean.startsWith('/') || /^[a-zA-Z]:/.test(clean);
}

function safeRelative(bundleDir, rel) {
  if (isUnsafeRel(rel) || !bundleDir) return null;
  return path.join(bundleDir, String(rel).replace(/\\/g, '/').trim());
}

function rowsToCsv(rows) {
  return (rows || []).map((r) => (r || []).map((cell) => {
    const text = cell == null ? '' : String(cell);
    return '"' + text.replace(/"/g, '""') + '"';
  }).join(',')).join('\r\n') + '\r\n';
}

/* 商家只会用 Excel。资料包里 catalog.csv 优先；没有 csv 时接受根目录的 xlsx，
   但判定口径完全不变——xlsx 只是同一张表的另一种载体。 */
function findWorkbook(bundleDir) {
  const fixed = path.join(bundleDir, 'catalog.xlsx');
  if (fs.existsSync(fixed)) return fixed;
  let names = [];
  try { names = fs.readdirSync(bundleDir).filter((n) => /\.xlsx$/i.test(n)); } catch (e) { return null; }
  return names.length === 1 ? path.join(bundleDir, names[0]) : null;
}

/* Excel 会把「2026-11-12」自动存成日期序列号。表头能定位日期列，所以按列还原；
   只在 20000–60000 这段（1954–2064 年）还原，避免把只填了年份的 2026 变成 1975-07-18。 */
const DATE_COLUMNS = ['production_date', 'due_date'];
const SERIAL_MIN = 20000;
const SERIAL_MAX = 60000;

function looksLikeExcelSerial(raw) {
  if (!/^\d+(?:\.0+)?$/.test(String(raw).trim())) return false;
  const n = Number(String(raw).trim());
  return n >= SERIAL_MIN && n <= SERIAL_MAX;
}

function restoreDateCells(rows) {
  const header = (rows[0] || []).map((h) => String(h == null ? '' : h).trim().toLowerCase());
  const idx = DATE_COLUMNS.map((c) => header.indexOf(c)).filter((i) => i >= 0);
  if (!idx.length) return rows;
  return rows.map((row, r) => {
    if (r === 0) return row;
    const copy = (row || []).slice();
    for (const i of idx) {
      const raw = copy[i];
      if (raw == null || raw === '' || !looksLikeExcelSerial(raw)) continue;
      const iso = xlsx.serialToIsoDate(raw);
      if (iso) copy[i] = iso;
    }
    return copy;
  });
}

function workbookToCsv(file) {
  const wb = xlsx.readWorkbook(file);
  const named = wb.sheets.find((s) => s.name === '商品') || wb.sheets[0];
  if (!named) failLike('XLSX_NO_SHEETS', 'xlsx 里没有任何工作表');
  if (!named.rows.length) {
    const e = new Error('XLSX_SHEET_EMPTY: 工作表「' + named.name + '」是空的');
    e.code = 'XLSX_SHEET_EMPTY';
    throw e;
  }
  return { csvText: rowsToCsv(restoreDateCells(named.rows)), sheetName: named.name, sheets: wb.names };
}

function failLike(code, message) {
  const e = new Error(code + ': ' + message);
  e.code = code;
  throw e;
}

function validateCatalog(input) {
  const opts = input || {};
  const bundleDir = opts.bundleDir ? path.resolve(opts.bundleDir) : null;
  const requireMedia = opts.requireMedia !== false;
  const sourceInfo = { source: 'catalog.csv' };
  let pending = null;
  let csvText = opts.csvText != null ? opts.csvText : '';
  if (opts.csvText == null && bundleDir) {
    const csvPath = path.join(bundleDir, 'catalog.csv');
    if (fs.existsSync(csvPath)) {
      csvText = fs.readFileSync(csvPath, 'utf8');
    } else {
      let wbFile = null;
      try {
        wbFile = findWorkbook(bundleDir);
        if (!wbFile) throw Object.assign(new Error('NO_CATALOG: 资料包根目录既没有 catalog.csv 也没有 catalog.xlsx'), { code: 'NO_CATALOG' });
        const wb = workbookToCsv(wbFile);
        csvText = wb.csvText;
        sourceInfo.source = path.basename(wbFile) + ' 的「' + wb.sheetName + '」表';
      } catch (e) {
        csvText = '';
        pending = { code: e.code || 'CATALOG_READ_FAILED', message: e.message };
      }
    }
  }
  const taxonomy = opts.taxonomy || loadTaxonomy(opts.taxonomyFile);
  const rendered = opts.renderedMetafields || renderedMetafields(opts.themeDir);

  const errors = [];
  const warnings = [];
  let checks = 0;
  let currentProduct = null;

  const hit = (list, severity, code, row, column, message, consequence) => {
    checks += 1;
    list.push({
      code, row, column: column || null, product: currentProduct, message,
      consequence: consequence || '', blocking: severity === 'blocking'
    });
  };
  const err = (code, row, column, message, consequence) => hit(errors, 'error', code, row, column, message, consequence);
  const block = (code, row, column, message, consequence) => hit(errors, 'blocking', code, row, column, message, consequence);
  const warn = (code, row, column, message, consequence) => hit(warnings, 'warn', code, row, column, message, consequence);
  const pass = () => { checks += 1; };

  /* 表头 */
  if (pending) {
    block(pending.code, 0, null, pending.message, '资料包读不出表格，整包退回');
    return finish();
  }
  const lines = parseCsv(csvText);
  if (!lines.length) {
    block('EMPTY_CSV', 0, null, (sourceInfo.source || 'catalog.csv') + ' 读不出任何内容', '资料包不可用');
    return finish();
  }
  const header = lines[0].map((h) => String(h).trim().toLowerCase());
  const expected = CSV_HEADER.split(',');
  const missingCols = expected.filter((c) => header.indexOf(c) < 0);
  const unknownCols = header.filter((c) => c && expected.indexOf(c) < 0);
  checks += 1;
  if (missingCols.length) {
    block('HEADER_MISSING_COLUMN', 1, null, '表头缺少必需列：' + missingCols.join(', '), '表格式不对，整包退回重填');
  }
  if (unknownCols.length) warn('COLUMN_UNKNOWN', 1, unknownCols.join(','), '表头有多余列：' + unknownCols.join(', '), '不影响上架，但说明表被改过');

  const rows = lines.slice(1);
  if (!rows.length) {
    block('EMPTY_BUNDLE', 0, null, '表里没有任何商品行', '0 商品 = 没有可上架的资料');
    return finish();
  }

  const seen = { product_id: new Map(), handle: new Map(), sku: new Map() };
  const tagSet = new Set(taxonomy.tags);

  rows.forEach((cells, index) => {
    const rowNo = index + 2;
    const rec = {};
    header.forEach((h, i) => { rec[h] = cells[i] == null ? '' : String(cells[i]).trim(); });
    const id = rec.product_id || ('#' + rowNo);
    currentProduct = id;
    const get = (c) => rec[c] || '';
    const strict = rec.status === 'active';
    /* 状态未知的行按严格处理，别让它蒙混过关 */
    const gap = (code, row, column, message, consequence) => {
      if (strict) err(code, row, column, message, consequence);
      else warn(code, row, column, message, consequence);
    };
    /* 标识 */
    if (!get('product_id')) block('PRODUCT_ID_MISSING', rowNo, 'product_id', '缺 product_id', '无法对账，也不知道哪条资料对应哪个商品');
    else if (seen.product_id.has(rec.product_id)) block('DUPLICATE_PRODUCT_ID', rowNo, 'product_id', 'product_id 与第 ' + seen.product_id.get(rec.product_id) + ' 行重复', '导入会互相覆盖');
    else seen.product_id.set(rec.product_id, rowNo);

    if (!get('title')) err('TITLE_MISSING', rowNo, 'title', '缺英文标题', '商品页没有标题，Search 里也没法读');
    if (!get('sku')) err('SKU_MISSING', rowNo, 'sku', '缺 SKU', '订单和库存无法回溯到这一条');
    else if (seen.sku.has(rec.sku)) block('DUPLICATE_SKU', rowNo, 'sku', 'SKU 与第 ' + seen.sku.get(rec.sku) + ' 行重复', '库存会串');
    else seen.sku.set(rec.sku, rowNo);

    const handle = get('handle');
    if (!handle) err('HANDLE_MISSING', rowNo, 'handle', '缺 URL handle', '链接由 Shopify 猜，之后要改要 301');
    else if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(handle)) block('HANDLE_INVALID', rowNo, 'handle', 'handle 不合规则：' + handle, '只能小写字母数字加连字符；带中文或空格会生成难看的 URL');
    else if (seen.handle.has(handle)) block('DUPLICATE_HANDLE', rowNo, 'handle', 'handle 与第 ' + seen.handle.get(handle) + ' 行重复', '两个商品抢同一个 URL');
    else seen.handle.set(handle, rowNo);

    if (!get('body_html')) gap('BODY_MISSING', rowNo, 'body_html', '缺商品描述', '商品页正文是空的');
    if (!get('type')) gap('TYPE_MISSING', rowNo, 'type', '缺产品类型', '筛选和分类页找不到它');
    if (!get('name_cn')) warn('NAME_CN_MISSING', rowNo, 'name_cn', '缺中文名（内部对账用）', '不影响前台，只影响你们自己查');

    /* 价格 */
    const price = get('price_usd');
    let priceNum = NaN;
    if (!price || !isNumber(price) || Number(price) <= 0) {
      block('PRICE_INVALID', rowNo, 'price_usd', '售价无效：' + (price || '(空)'), '没有有效售价就进不了结账');
    } else priceNum = Number(price);
    const compare = get('compare_at_usd');
    if (compare) {
      if (!isNumber(compare) || Number(compare) <= priceNum) {
        block('COMPARE_AT_FAKE', rowNo, 'compare_at_usd', '对比价 ' + compare + ' 不高于售价' + (price || ''), '划线价是假折扣，顾客看到的就是"原价"骗术');
      } else pass();
    } else pass();
    if (get('inventory') && (!/^\d+$/.test(get('inventory')))) block('INVENTORY_INVALID', rowNo, 'inventory', '库存不是非负整数：' + get('inventory'), '会出现负库存或超卖');
    else pass();
    if (!get('weight_g') || !isNumber(get('weight_g')) || Number(get('weight_g')) <= 0) gap('WEIGHT_MISSING', rowNo, 'weight_g', '缺重量', '运费算不出来，结账页会给不出运费方案');
    else pass();
    if (get('cost_usd') && !isNumber(get('cost_usd'))) err('COST_INVALID', rowNo, 'cost_usd', '成本不是数字', '毛利算不了');
    else pass();
    if (get('barcode') && !/^[0-9A-Za-z-]{6,14}$/.test(get('barcode'))) warn('BARCODE_ODD', rowNo, 'barcode', '条码格式可疑：' + get('barcode'), 'GTIN 不合法会影响 Google Shopping');
    else pass();
    if (!get('hs_code')) gap('HS_CODE_MISSING', rowNo, 'hs_code', '缺 HS Code', '报关和关税算不了');
    else pass();
    if (!get('origin_country')) gap('ORIGIN_COUNTRY_MISSING', rowNo, 'origin_country', '缺原产国', '原产地标识和报关都要它');
    else pass();
    if (!get('shipping_from')) gap('SHIPPING_FROM_MISSING', rowNo, 'shipping_from', '缺发货地', '发货时效没法写');
    else pass();

    /* 状态 */
    if (STATUSES.indexOf(rec.status) < 0) {
      err('STATUS_UNKNOWN', rowNo, 'status', '状态不是 draft/active/archive：' + (rec.status || '(空)'), '上架策略无法判定，按最严处理');
    } else pass();

    /* tag 与集合 */
    const tags = splitList(get('tags')).map((t) => t.toLowerCase());
    if (!tags.length) gap('TAG_NONE', rowNo, 'tags', '没有任何 tag', '集合是按 tag 自动匹配的，这商品不会进任何集合');
    else {
      const unknown = tags.filter((t) => !tagSet.has(t));
      if (unknown.length) {
        gap('TAG_UNKNOWN', rowNo, 'tags', '词表外的 tag：' + unknown.join(', '),
          '词表外的 tag 不命中任何集合规则，商品只会留在 /collections/all；现有集合：' +
          taxonomy.collections.map((c) => c.handle).join(' / '));
      } else pass();
      /* 集合规则里被 ≥2 个集合共用的 tag 是主类目标（incense / thangka）。
         只报"有子类目 tag 却缺主类目"这一种真会漏进集合的情况，
         不然任何带 incense 的商品都会被其它 incense-* 集合误报。 */
      const tally = new Map();
      for (const c of taxonomy.collections) for (const t of new Set(c.tags)) tally.set(t, (tally.get(t) || 0) + 1);
      const primaries = new Set(Array.from(tally.entries()).filter(([, n]) => n >= 2).map(([t]) => t));
      const tagSetRow = new Set(tags);
      const unmet = [];
      for (const c of taxonomy.collections) {
        if (c.match !== 'all' || c.tags.length < 2) continue;
        const sub = c.tags.filter((t) => !primaries.has(t));
        const hasSub = sub.some((t) => tagSetRow.has(t));
        const missingPrimary = c.tags.filter((t) => primaries.has(t) && !tagSetRow.has(t));
        if (hasSub && missingPrimary.length) unmet.push(c.handle + '（缺 tag: ' + missingPrimary.join(',') + '）');
      }
      if (unmet.length) {
        gap('TAG_RULE_UNMET', rowNo, 'tags', 'tag 组合进不了这些集合：' + unmet.join('；'),
          '集合页会显示为空，首页卡点进去没货');
      } else pass();
    }

    /* 中文残留 */
    for (const col of PUBLIC_COLUMNS) {
      const raw = get(col);
      if (raw && hasCjk(raw)) {
        block('CHINESE_IN_PUBLIC_FIELD', rowNo, col, '顾客可见列 ' + col + ' 含中文：' + raw.slice(0, 40), '违反 English-only，中文会直接出现在前台和 URL/结构化数据里');
      } else pass();
    }

    /* 宣称 */
    const claimText = [get('title'), escapeHtmlFree(get('body_html')), get('meta_description'), get('materials')].join(' ');
    const hasReport = !!get('test_report');
    const hasCert = !!get('certifications');
    const medical = MEDICAL_CLAIMS.filter((re) => re.test(claimText));
    if (medical.length) {
      const detail = medical.map((r) => (claimText.match(r) || [''])[0]).filter(Boolean).join(', ');
      block('CLAIM_MEDICAL', rowNo, 'body_html', '疗效/机构宣称：' + detail,
        '检测报告也证明不了香能缓解焦虑；这类话在欧美是医疗与广告合规风险');
    } else pass();
    const green = GREEN_CLAIMS.filter((re) => re.test(claimText));
    if (green.length) {
      const detail = green.map((r) => (claimText.match(r) || [''])[0]).filter(Boolean).join(', ');
      if (hasReport || hasCert) warn('CLAIM_REVIEW', rowNo, 'body_html', '环保/认证类词需人工核对：' + detail, '有引用文件，但报告是否覆盖这句话要人看');
      else block('CLAIM_UNSUPPORTED', rowNo, 'body_html', '无证宣称：' + detail, '没有 test_report / certifications 依据，前台不能出现这些词');
    } else pass();
    const origin = ORIGIN_CLAIMS.filter((re) => re.test(claimText));
    if (origin.length) {
      if (get('origin_region') || get('origin_county')) pass();
      else block('ORIGIN_CLAIM_UNPROVEN', rowNo, 'body_html', '写了西藏产地但没有 region/county', '"Made in Tibet" 必须有到区/县的产地记录');
    } else pass();

    /* 制作人同意 */
    if (get('artisan_name') && get('artisan_consent') !== 'true') {
      block('ARTISAN_CONSENT_MISSING', rowNo, 'artisan_consent', '有 artisan_name 但 artisan_consent 不是 true', '未经同意公开人名；主题 Made by 行会把名字显示出来');
    } else pass();

    /* 日期：Excel 会偷偷改成序列号，进 Shopify 前必须还是 ISO 文本 */
    for (const dateCol of DATE_COLUMNS) {
      const raw = get(dateCol);
      if (!raw) continue;
      if (/^\d{4}-\d{2}-\d{2}$/.test(raw) && !Number.isNaN(Date.parse(raw))) { pass(); continue; }
      if (looksLikeExcelSerial(raw)) {
        block('DATE_AS_SERIAL', rowNo, dateCol, dateCol + ' 被 Excel 存成了序列号 ' + raw +
          '（对应 ' + (xlsx.serialToIsoDate(raw) || '无法还原') + '）', '直接导入会把这串数字当日期写进商品页规格表');
        continue;
      }
      gap('DATE_FORMAT', rowNo, dateCol, dateCol + ' = "' + raw + '" 不是 YYYY-MM-DD',
        dateCol === 'production_date' ? '规格表 Production date 行会显示原始文本或 Missing' : '排期日期没法排序');
    }

    /* 证据等级 */
    const vStatus = get('verification_status');
    if (VERIFICATION_STATUSES.indexOf(vStatus) < 0) {
      err('VERIFICATION_STATUS_INVALID', rowNo, 'verification_status', '状态值不在枚举内：' + vStatus, '主题的 Verified 文案分支会走错');
    } else pass();
    const vLevel = get('verification_level');
    if (vLevel && (!/^[1-5]$/.test(vLevel))) {
      err('VERIFICATION_LEVEL_INVALID', rowNo, 'verification_level', '等级必须是 1–5 的整数：' + vLevel, '主题写死输出 "X / 5"，超范围会显示成 9 / 5');
    } else pass();
    if (vStatus === 'verified') {
      const reportPath = safeRelative(bundleDir, get('test_report'));
      const reasons = [];
      if (!get('test_report')) reasons.push('没有 test_report');
      else if (bundleDir && (!reportPath || !fs.existsSync(reportPath))) reasons.push('test_report 指向的文件不在包里');
      if (!vLevel || Number(vLevel) < 3) reasons.push('等级低于 3');
      if (!get('evidence_ref')) reasons.push('没有 evidence_ref');
      if (reasons.length) {
        block('VERIFIED_WITHOUT_EVIDENCE', rowNo, 'verification_status', 'verified 但证据不足：' + reasons.join('；'),
          '前台会显示 Verified，而后台没有任何文件支撑（' + path.relative(REPO, bundleDir || '.') + '）');
      } else pass();
    } else pass();

    /* 规格表每一行的来源列 —— 后果直接引 sections/dorjea-product-specs.liquid 的分支 */
    for (const spec of SPEC_ROWS) {
      if (get(spec.column)) pass();
      else gap('SPEC_' + spec.column.toUpperCase() + '_MISSING', rowNo, spec.column,
        '缺 ' + spec.column + '（规格表 ' + spec.row + ' 行）',
        '商品页规格表 ' + spec.row + ' 行会显示 ' + spec.shows);
    }

    /* 工坊地址：主题的 Workshop 行只印名字，但 documented 档要求可核实的地址 */
    if (get('workshop_name') && !get('workshop_address')) {
      gap('WORKSHOP_ADDRESS_MISSING', rowNo, 'workshop_address', '有 workshop_name 但没有地址',
        '工坊无法核实；metafields 契约里 documented 档要求地址与同意书都齐');
    } else pass();

    /* 图片 */
    const images = splitList(get('images'));
    const alts = splitList(get('alt_texts'));
    if (!images.length) gap('IMAGE_MISSING', rowNo, 'images', '没有图片', '商品页只有文字，集合页是空缩略图');
    else {
      if (images.length < MIN_IMAGES) gap('IMAGE_COUNT_LOW', rowNo, 'images', '图片 ' + images.length + ' 张，少于 ' + MIN_IMAGES + ' 张', '缺主图/细节/标签/工坊任一项，Provenance 区块就填不满');
      else pass();
      if (!alts.length) block('ALT_MISSING', rowNo, 'alt_texts', '图片 alt 全空', '无障碍读屏和图片来源都缺');
      else if (alts.length !== images.length) block('ALT_COUNT_MISMATCH', rowNo, 'alt_texts', 'alt ' + alts.length + ' 条 vs 图片 ' + images.length + ' 张', '会有图没 alt');
      else pass();
      for (const name of images) {
        if (isUnsafeRel(name)) {
          block('IMAGE_PATH_ESCAPE', rowNo, 'images', '非法图片路径：' + name, '只允许包内 media/ 下的文件名');
          continue;
        }
        if (requireMedia && bundleDir) {
          const exists = fs.existsSync(path.join(bundleDir, 'media', name)) || fs.existsSync(safeRelative(bundleDir, name));
          if (!exists) block('IMAGE_FILE_MISSING', rowNo, 'images', 'media/ 里找不到 ' + name, '导入时这张图会失败，商品图位空着');
          else pass();
        } else pass();
      }
    }

    /* 引用文件存在性 */
    for (const col of ['test_report', 'evidence_ref']) {
      const val = get(col);
      if (!val) continue;
      if (isUnsafeRel(val)) { block('EVIDENCE_PATH_ESCAPE', rowNo, col, '非法引用路径：' + val, '只允许包内相对路径'); continue; }
      if (bundleDir && !fs.existsSync(safeRelative(bundleDir, val))) {
        gap('EVIDENCE_FILE_MISSING', rowNo, col, col + ' 指向的文件不在包里：' + val, '后台点了也打不开，等于没有证据');
      } else pass();
    }

    /* SEO */
    if (get('seo_title') && get('seo_title').length > 60) warn('SEO_TITLE_LONG', rowNo, 'seo_title', 'SEO Title ' + get('seo_title').length + ' 字符（>60）', '搜索结果里会被截断');
    else pass();
    if (!get('meta_description')) gap('META_DESC_MISSING', rowNo, 'meta_description', '缺 meta description', '搜索结果用主题默认摘要，可读性差');
    else if (get('meta_description').length > 155) warn('META_DESC_LONG', rowNo, 'meta_description', 'Meta Description ' + get('meta_description').length + ' 字符（>155）', '会被截断');
    else pass();

    /* 填了但主题不显示 */
    for (const col of META_COLUMNS) {
      if (get(col) && !metaIsRendered(col, rendered)) {
        warn('META_NOT_RENDERED', rowNo, col, '填了 ' + col + '，但主题里没有读取它', '顾客看不到，白花精力填');
      } else pass();
    }

    rec.__id = id;
  });

  function finish() {
    const blocking = errors.filter((e) => e.blocking).length;
    return {
      ok: errors.length === 0,
      checks,
      errors,
      warnings,
      summary: {
        rows: Math.max(0, parseCsv(csvText).length - 1),
        errors: errors.length,
        warnings: warnings.length,
        blocking,
        taxonomyTags: taxonomy.tags.length,
        renderedMetafields: rendered.length
      },
      taxonomy,
      rendered,
      source: sourceInfo.source
    };
  }
  return finish();
}

function formatReport(res) {
  const lines = [];
  lines.push((res.ok ? 'PASS' : 'FAIL') + ' 商品数据门禁 — 行数 ' + res.summary.rows + ' / 检查 ' + res.checks +
    ' / 错误 ' + res.summary.errors + '（其中硬性 ' + res.summary.blocking + '） / 提醒 ' + res.summary.warnings);
  if (res.source && res.source !== 'catalog.csv') lines.push('表格来源：' + res.source);
  const stamp = (f) => (f.product ? '[' + f.product + '] ' : '');
  for (const e of res.errors) {
    lines.push((e.blocking ? 'BLOCK ' : 'ERROR ') + '第' + e.row + '行 ' + stamp(e) + '[' + (e.column || '-') + '] ' + e.code + '：' + e.message);
    if (e.consequence) lines.push('      后果：' + e.consequence);
  }
  for (const w of res.warnings) {
    lines.push('WARN  第' + w.row + '行 ' + stamp(w) + '[' + (w.column || '-') + '] ' + w.code + '：' + w.message);
    if (w.consequence) lines.push('      后果：' + w.consequence);
  }
  lines.push(res.ok ? '结论：可以进入上架流程（资料齐且无无证宣称）' : '结论：退回商家补料，未通过门禁');
  return lines.join('\n');
}

function main() {
  const args = process.argv.slice(2);
  const bundle = args.find((a) => !a.startsWith('-'));
  if (!bundle) {
    console.log('用法：node tools/validate-dorjea-catalog.js <资料包目录> [--json]');
    console.log('资料包根目录放 catalog.csv（或商家原样回传的 catalog.xlsx）');
    console.log('表头契约：' + CSV_HEADER);
    process.exitCode = 2;
    return;
  }
  const dir = path.resolve(bundle);
  const hasCsv = fs.existsSync(path.join(dir, 'catalog.csv'));
  const hasWb = !!findWorkbook(dir);
  if (!hasCsv && !hasWb) {
    console.error('找不到 ' + path.join(bundle, 'catalog.csv') + '（也没有 catalog.xlsx）');
    process.exitCode = 2;
    return;
  }
  const res = validateCatalog({ bundleDir: bundle });
  if (args.includes('--json')) console.log(JSON.stringify(res, null, 2));
  else console.log(formatReport(res));
  process.exitCode = res.ok ? 0 : 1;
}

if (require.main === module) main();

module.exports = {
  CSV_HEADER,
  PUBLIC_COLUMNS,
  META_COLUMNS,
  STATUSES,
  MIN_IMAGES,
  DATE_COLUMNS,
  SPEC_ROWS,
  MEDICAL_CLAIMS,
  GREEN_CLAIMS,
  ORIGIN_CLAIMS,
  parseCsv,
  splitList,
  rowsToCsv,
  looksLikeExcelSerial,
  findWorkbook,
  workbookToCsv,
  loadTaxonomy,
  renderedMetafields,
  metaIsRendered,
  hasCjk,
  isUnsafeRel,
  safeRelative,
  validateCatalog,
  formatReport
};
