'use strict';

/* 商品数据门禁的契约测试。全部离线，用临时目录造假包，不碰 Shopify、不发请求。
   这份测试存在的意义：商家回传的资料表能不能上架，由机器判定，不由谁的印象判定。 */

const path = require('path');
const fs = require('fs');
const os = require('os');

let catalog;
try {
  catalog = require(path.resolve(__dirname, '..', 'tools', 'validate-dorjea-catalog.js'));
} catch (e) {
  console.error('加载失败：' + e.message);
  process.exit(1);
}

let pass = 0;
let fail = 0;
function ok(cond, name, detail) {
  if (cond) { pass += 1; console.log('  PASS ' + name); }
  else { fail += 1; console.log('  FAIL ' + name + (detail === undefined ? '' : '   [' + String(detail).slice(0, 260) + ']')); }
}
function codes(res) { return res.errors.map((e) => e.code); }
function hasCode(res, code) { return codes(res).indexOf(code) >= 0; }
function warnCodes(res) { return res.warnings.map((w) => w.code); }
function hasWarn(res, code) { return warnCodes(res).indexOf(code) >= 0; }

const HEAD = catalog.CSV_HEADER;
const CJK_RE = /[\u3400-\u9fff\uf900-\ufaff]/;

function row(overrides) {
  const cols = HEAD.split(',');
  const base = {};
  for (const c of cols) base[c] = '';
  Object.assign(base, {
    product_id: 'DJ-IN-001',
    title: 'DORJEA Tibetan Incense — Juniper, 30 Sticks',
    handle: 'tibetan-incense-juniper-30',
    body_html: '<p>Juniper and sandalwood sticks, 21cm.</p>',
    type: 'Incense',
    tags: 'incense;morning',
    status: 'active',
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
  return cols.map((c) => '"' + String(base[c]).replace(/"/g, '""') + '"').join(',');
}

function makeBundle(rows, opts) {
  const options = opts || {};
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dorjea-catalog-'));
  fs.writeFileSync(path.join(dir, 'catalog.csv'), HEAD + '\n' + rows.join('\n') + '\n');
  const media = path.join(dir, 'media');
  fs.mkdirSync(media, { recursive: true });
  if (options.noMedia !== true) {
    for (const f of ['dj-in-001-main.jpg', 'dj-in-001-detail.jpg', 'dj-in-001-label.jpg', 'dj-in-001-workshop.jpg']) {
      fs.writeFileSync(path.join(media, f), 'x');
    }
  }
  if (options.evidence !== false) {
    fs.mkdirSync(path.join(dir, 'evidence'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'evidence', 'batch-2026-11.pdf'), 'x');
  }
  return dir;
}

function validateDir(dir, opts) {
  const csv = fs.readFileSync(path.join(dir, 'catalog.csv'), 'utf8');
  return catalog.validateCatalog({ csvText: csv, bundleDir: dir, requireMedia: true }, opts || {});
}

console.log('=== CSV 解析 ===');
{
  const p = catalog.parseCsv('a,b\n1,"2, two"\n');
  ok(p[0].join(',') === 'a,b' || p[0][0] === 'a', '基本两列', JSON.stringify(p[0]));
  ok(p[1][1] === '2, two', '引号内的逗号不分列', JSON.stringify(p[1]));
  const q = catalog.parseCsv('a,b\n"x""y",2\n');
  ok(q[1][0] === 'x"y', '两个连续引号是一个引号', q[1][0]);
  const nl = catalog.parseCsv('a,b\n"line1\nline2",2\n');
  ok(nl.length === 2 && nl[1][0] === 'line1\nline2', '引号内换行保留', JSON.stringify(nl[1]));
  const crlf = catalog.parseCsv('a,b\r\n1,2\r\n');
  ok(crlf.length === 2 && crlf[1][1] === '2', 'CRLF 行尾可用', JSON.stringify(crlf));
  const bom = catalog.parseCsv('﻿a,b\n1,2\n');
  ok(bom[0][0] === 'a', 'BOM 被剥掉', bom[0][0]);
  const blanks = catalog.parseCsv('a,b\n1,2\n\n\n');
  ok(blanks.length === 2, '空行不产出行', blanks.length);
}

console.log('=== 表头与空包 ===');
{
  const dir = makeBundle([]);
  const res = catalog.validateCatalog({ csvText: HEAD + '\n', bundleDir: dir });
  ok(hasCode(res, 'EMPTY_BUNDLE'), '零行必须报 EMPTY_BUNDLE 而不是通过', codes(res).join(','));
  ok(res.summary.blocking > 0, '零行时 blocking 非零');
}
{
  const res = catalog.validateCatalog({ csvText: 'sku,price\nX,1\n', bundleDir: makeBundle([]) });
  ok(hasCode(res, 'HEADER_MISSING_COLUMN'), '缺必需表头直接拒收', codes(res).join(','));
}
{
  const res = catalog.validateCatalog({ csvText: HEAD + ',extra_col\n' + row({ extra_col: 'x' }) + '\n', bundleDir: makeBundle([]) });
  ok(hasWarn(res, 'COLUMN_UNKNOWN'), '多余列记 WARN', warnCodes(res).join(','));
}

console.log('=== 干净样本必须通过 ===');
{
  const res = validateDir(makeBundle([row()]));
  ok(res.errors.length === 0, '合规样本零错误', JSON.stringify(res.errors.slice(0, 3)));
  ok(res.summary.rows === 1, '行数读出 1', res.summary.rows);
  ok(res.checks > 40, '每个商品至少跑 40 项', res.checks);
}

console.log('=== 唯一性与标识 ===');
{
  const res = validateDir(makeBundle([row(), row()]));
  ok(hasCode(res, 'DUPLICATE_PRODUCT_ID'), '重复 product_id 被拒', codes(res).join(','));
  const r2 = validateDir(makeBundle([row({ product_id: 'DJ-IN-002', handle: 'other-handle', sku: 'DJ-IN-002' })]));
  ok(r2.errors.length === 0, '换个 ID 后两条并存不报重复', JSON.stringify(r2.errors.slice(0, 2)));
}
{
  const res = validateDir(makeBundle([row({ handle: 'Bad Handle 中文' })]));
  ok(hasCode(res, 'HANDLE_INVALID'), '含空格/中文的 handle 被拒', codes(res).join(','));
}
{
  const res = validateDir(makeBundle([row({ product_id: '' })]));
  ok(hasCode(res, 'PRODUCT_ID_MISSING'), '缺 product_id 被拒', codes(res).join(','));
}

console.log('=== English-only（前台字段不得有中文） ===');
{
  const res = validateDir(makeBundle([row({ title: '藏香·柏木檀香线香' })]));
  ok(hasCode(res, 'CHINESE_IN_PUBLIC_FIELD'), '英文标题里出现中文被拒', codes(res).join(','));
  const e = res.errors.find((x) => x.code === 'CHINESE_IN_PUBLIC_FIELD');
  ok(e && e.column === 'title', '错误定位到具体列', e && e.column);
}
{
  const res = validateDir(makeBundle([row({ name_cn: '藏香·柏木' })]));
  ok(!hasCode(res, 'CHINESE_IN_PUBLIC_FIELD'), '内部列（中文名）允许中文', codes(res).join(','));
}
{
  const res = validateDir(makeBundle([row({ alt_texts: '香盒正面;细节' })]));
  ok(hasCode(res, 'CHINESE_IN_PUBLIC_FIELD'), '图片 alt 中文也被拒', codes(res).join(','));
}

console.log('=== 价格与假折扣 ===');
{
  const res = validateDir(makeBundle([row({ price_usd: 'abc' })]));
  ok(hasCode(res, 'PRICE_INVALID'), '价格非数字被拒', codes(res).join(','));
}
{
  const res = validateDir(makeBundle([row({ price_usd: '0' })]));
  ok(hasCode(res, 'PRICE_INVALID'), '价格 0 被拒', codes(res).join(','));
}
{
  const res = validateDir(makeBundle([row({ price_usd: '28.00', compare_at_usd: '28.00' })]));
  ok(hasCode(res, 'COMPARE_AT_FAKE'), '对比价等于售价＝假折扣，被拒', codes(res).join(','));
}
{
  const res = validateDir(makeBundle([row({ compare_at_usd: '20.00' })]));
  ok(hasCode(res, 'COMPARE_AT_FAKE'), '对比价低于售价也被拒', codes(res).join(','));
}
{
  const res = validateDir(makeBundle([row({ compare_at_usd: '34.00' })]));
  ok(!hasCode(res, 'COMPARE_AT_FAKE'), '对比价高于售价放行', codes(res).join(','));
}
{
  const res = validateDir(makeBundle([row({ inventory: '-3' })]));
  ok(hasCode(res, 'INVENTORY_INVALID'), '负库存被拒', codes(res).join(','));
}
{
  const res = validateDir(makeBundle([row({ weight_g: '' })]));
  ok(hasCode(res, 'WEIGHT_MISSING'), '缺重量记错误（运费算不出）', codes(res).join(','));
  const e = res.errors.find((x) => x.code === 'WEIGHT_MISSING');
  ok(e && /运费/.test(e.consequence), '错误带后果说明', e && e.consequence);
}

console.log('=== tag 词表与集合后果 ===');
{
  const res = validateDir(makeBundle([row({ tags: 'incense;morning' })]));
  ok(!hasCode(res, 'TAG_UNKNOWN') && !hasCode(res, 'TAG_NONE'), '词表内 tag 通过', codes(res).join(','));
}
{
  const res = validateDir(makeBundle([row({ tags: 'incense;morning-ritual' })]));
  ok(hasCode(res, 'TAG_UNKNOWN'), '自造 tag 被拒（集合按 tag 匹配）', codes(res).join(','));
  const e = res.errors.find((x) => x.code === 'TAG_UNKNOWN');
  ok(e && /incense-morning/.test(e.consequence), '后果点名会漏掉的集合', e && e.consequence);
}
{
  const res = validateDir(makeBundle([row({ tags: 'morning' })]));
  ok(hasCode(res, 'TAG_RULE_UNMET'), '有 ritual tag 却没有 incense → 该集合永远为空', codes(res).join(','));
}
{
  const res = validateDir(makeBundle([row({ tags: '' })]));
  ok(hasCode(res, 'TAG_NONE'), '无 tag 记错误', codes(res).join(','));
}

console.log('=== 状态分档：draft 放宽，active 收紧 ===');
{
  const res = validateDir(makeBundle([row({ status: 'draft', hs_code: '', workshop_address: '', evidence_ref: '' })]));
  ok(res.errors.length === 0, 'draft 允许缺口（只出 WARN）', JSON.stringify(res.errors.slice(0, 3)));
  ok(res.warnings.length >= 2, 'draft 的缺口必须留痕', res.warnings.length);
}
{
  const res = validateDir(makeBundle([row({ status: 'unknown-state' })]));
  ok(hasCode(res, 'STATUS_UNKNOWN'), '状态枚举外值被拒', codes(res).join(','));
}
{
  const res = validateDir(makeBundle([row({ status: 'archive', hs_code: '' })]));
  ok(res.errors.length === 0, 'archive 不要求报关字段', JSON.stringify(res.errors.slice(0, 2)));
}

console.log('=== 证据等级：没证据不许写 verified ===');
{
  const res = validateDir(makeBundle([row({ verification_status: 'verified' })]));
  ok(hasCode(res, 'VERIFIED_WITHOUT_EVIDENCE'), 'verified 但缺报告被硬拒', codes(res).join(','));
  const e = res.errors.find((x) => x.code === 'VERIFIED_WITHOUT_EVIDENCE');
  ok(e && e.blocking === true, 'verified 无证据算 blocking', JSON.stringify(e));
}
{
  const dir = makeBundle([]);
  fs.writeFileSync(path.join(dir, 'evidence', 'report.pdf'), 'x');
  fs.writeFileSync(path.join(dir, 'catalog.csv'), HEAD + '\n' + row({
    verification_status: 'verified', test_report: 'evidence/report.pdf', verification_level: '4'
  }) + '\n');
  const res = validateDir(dir);
  ok(!hasCode(res, 'VERIFIED_WITHOUT_EVIDENCE'), 'verified + 报告在包里 + 等级 4 + evidence_ref → 通过', codes(res).join(','));
}
{
  const dir = makeBundle([row({ verification_status: 'verified', test_report: 'evidence/ghost.pdf', verification_level: '4' })]);
  const res = validateDir(dir);
  ok(hasCode(res, 'VERIFIED_WITHOUT_EVIDENCE'), 'verified 但报告文件不在包里 → 仍然硬拒', codes(res).join(','));
}
{
  const res = validateDir(makeBundle([row({ verification_level: '9' })]));
  ok(hasCode(res, 'VERIFICATION_LEVEL_INVALID'), '等级超出 1–5 被拒（主题写死 "/5"）', codes(res).join(','));
}
{
  const res = validateDir(makeBundle([row({ verification_level: 'x' })]));
  ok(hasCode(res, 'VERIFICATION_LEVEL_INVALID'), '等级非整数被拒', codes(res).join(','));
}
{
  const res = validateDir(makeBundle([row({ artisan_name: '', artisan_consent: 'false' })]));
  ok(!hasCode(res, 'ARTISAN_MISSING'), '制作人空缺且未同意公开 → 主题显示 Pending，不算错误', codes(res).join(','));
}
{
  const res = validateDir(makeBundle([row({ artisan_name: 'Dorjea Lhamo', artisan_consent: 'false' })]));
  ok(hasCode(res, 'ARTISAN_CONSENT_MISSING'), '写了制作人姓名却没勾选同意 → 硬拒（不能公开人名）', codes(res).join(','));
}

console.log('=== 无证宣称 ===');
{
  const res = validateDir(makeBundle([row({ body_html: '<p>Non-toxic and eco-friendly incense.</p>' })]));
  ok(hasCode(res, 'CLAIM_UNSUPPORTED'), '"non-toxic / eco-friendly" 无检测依据被拒', codes(res).join(','));
  const e = res.errors.find((x) => x.code === 'CLAIM_UNSUPPORTED');
  ok(e && /non-toxic/i.test(e.detail || e.message || ''), '错误里点出是哪个词', JSON.stringify(e));
}
{
  const res = validateDir(makeBundle([row({ body_html: '<p>Relieves anxiety and improves sleep.</p>' })]));
  ok(hasCode(res, 'CLAIM_MEDICAL'), '疗效宣称被拒', codes(res).join(','));
  const e = res.errors.find((x) => x.code === 'CLAIM_MEDICAL');
  ok(/anxiety/.test(e.message) && !/\\b|banxiety/.test(e.message), '报告里引用命中的原词而不是正则源码', e.message);
}
{
  const res = validateDir(makeBundle([row({ body_html: '<p>Certified organic by the board.</p>', certifications: '' })]));
  ok(hasCode(res, 'CLAIM_UNSUPPORTED'), 'certified/organic 无证书被拒', codes(res).join(','));
}
{
  /* 检测报告不能把疗效宣称变合法：香的实验室报告证明不了"缓解焦虑"。
     所以这里必须仍然硬拒，只额外给一条人工核对提醒。 */
  const res = validateDir(makeBundle([row({
    body_html: '<p>Relieves anxiety.</p>', test_report: 'evidence/lab.pdf', certifications: 'USDA-123'
  })]));
  const e = res.errors.find((x) => x.code === 'CLAIM_MEDICAL');
  ok(!!e, '疗效宣称即使附了报告也仍然硬拒', codes(res).join(','));
  ok(e && e.blocking === true, '疗效宣称算 blocking', JSON.stringify(e));
}
{
  const res = validateDir(makeBundle([row({ body_html: '<p>Handmade in Tibet since 1990.</p>' })]));
  ok(!hasCode(res, 'ORIGIN_CLAIM_UNPROVEN'), '有 origin_region 时产地宣称不报错', codes(res).join(','));
}
{
  const res = validateDir(makeBundle([row({ body_html: '<p>Handmade in Tibet since 1990.</p>', origin_region: '', origin_county: '' })]));
  ok(hasCode(res, 'ORIGIN_CLAIM_UNPROVEN'), '写"Made in Tibet"却没有区县产地 → 硬拒', codes(res).join(','));
  const e = res.errors.find((x) => x.code === 'ORIGIN_CLAIM_UNPROVEN');
  ok(e && e.blocking === true, '产地宣称无证据算 blocking', JSON.stringify(e));
}

console.log('=== 图片 ===');
{
  const dir = makeBundle([row()], { noMedia: true });
  const res = validateDir(dir);
  ok(hasCode(res, 'IMAGE_FILE_MISSING'), 'media 目录里没有的文件名被拒', codes(res).join(','));
}
{
  const res = validateDir(makeBundle([row({ images: 'only-one.jpg' })]));
  ok(res.errors.some((e) => e.code === 'IMAGE_COUNT_LOW' || e.code === 'IMAGE_FILE_MISSING'),
    '图片少于最低张数要有错误', codes(res).join(','));
}
{
  const res = validateDir(makeBundle([row({ alt_texts: '' })]));
  ok(hasCode(res, 'ALT_MISSING'), '缺 alt 文本被拒（无障碍+SEO）', codes(res).join(','));
}
{
  const res = validateDir(makeBundle([row({ alt_texts: 'Box front' })]));
  ok(hasCode(res, 'ALT_COUNT_MISMATCH'), 'alt 数量与图片数量不符被拒', codes(res).join(','));
}
{
  const dir = makeBundle([row({ images: 'a.png;b.png;../../evil.png;c.png' })]);
  let res;
  let threw = null;
  try { res = validateDir(dir); } catch (e) { threw = e; }
  ok(threw === null, '路径穿越不会让校验器抛异常', threw && threw.message);
  ok(res && hasCode(res, 'IMAGE_PATH_ESCAPE'), '../../ 形式的图片名被拒', res && codes(res).join(','));
  const e = res && res.errors.find((x) => x.code === 'IMAGE_PATH_ESCAPE');
  ok(e && e.blocking === true, '路径穿越算 blocking', JSON.stringify(e));
}
{
  const res = catalog.validateCatalog({ csvText: HEAD + '\n' + row({ images: 'x.jpg' }) + '\n', requireMedia: false });
  ok(!hasCode(res, 'IMAGE_FILE_MISSING'), '不要求媒体时不查文件存在（只查格式）', codes(res).join(','));
}

console.log('=== 前台后果可解释：主题真读的 metafield 才映射 ===');
{
  const themeDir = path.resolve(__dirname, '..', 'dorjea-theme-os2');
  const keys = catalog.renderedMetafields(themeDir);
  ok(Array.isArray(keys) && keys.length >= 8, '能从主题里扫出实际使用的 metafield key', keys.length);
  ok(keys.indexOf('batch') >= 0, 'batch 在扫描结果里', keys.join(','));
  ok(keys.indexOf('verification_level') >= 0, 'verification_level 在扫描结果里', keys.join(','));
}
{
  const res = validateDir(makeBundle([row({ batch: '' })]));
  const e = res.errors.concat(res.warnings).find((x) => x.column === 'batch');
  ok(e && /Batch/i.test(e.consequence || ''), 'batch 的后果指向规格表 Batch 行', e && e.consequence);
}

console.log('=== 汇总口径与输出 ===');
{
  const res = validateDir(makeBundle([row()]));
  ok(res.summary.rows === 1 && res.summary.errors === 0, '汇总数与明细一致', JSON.stringify(res.summary));
  ok(typeof res.summary.blocking === 'number', 'blocking 是数字');
  const text = catalog.formatReport(res);
  ok(/^PASS 商品数据门禁/.test(text), '合规样本报告首行是 PASS', text.split('\n')[0]);
  const badText = catalog.formatReport(validateDir(makeBundle([row({ price_usd: 'x' })])));
  ok(/^FAIL 商品数据门禁/.test(badText), '有错时首行是 FAIL', badText.split('\n')[0]);
  ok(badText.indexOf('DJ-IN-001') >= 0, '出错的报告里能看到商品 ID', badText.split('\n')[1]);
  ok(/第2行/.test(badText), '出错行号写进报告', badText.split('\n')[1]);
}
{
  const res = validateDir(makeBundle([row({ price_usd: 'x', handle: 'Bad Handle' })]));
  const bad = res.errors[0];
  ok(typeof bad.row === 'number' && bad.row >= 2, '错误带行号（含表头偏移）', bad.row);
  ok(/第\s*\d+\s*行|row\s*\d+/i.test(catalog.formatReport(res)), '文本报告里出现行号', catalog.formatReport(res).split('\n').slice(0, 6).join(' | '));
}
{
  const res = validateDir(makeBundle([row({ status: 'draft', evidence_ref: '' })]), {});
  const json = JSON.parse(JSON.stringify(res));
  ok(json.summary && Array.isArray(json.errors), '结果可 JSON 序列化');
}

console.log('\nDorjea catalog gate contract: PASS ' + pass + ' / FAIL ' + fail);
if (fail) process.exitCode = 1;
