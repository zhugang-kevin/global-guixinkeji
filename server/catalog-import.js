'use strict';
/* 通用商品 Excel 导入：商家下载 demo-catalog-template.xlsx，填写后上传。
   只创建平台商品库草稿，不直接发布 Shopify；需经过现有质检、双签与上传队列。
   图片列只接收 HTTPS 公网地址；本地图片文件名不会上传，导入结果会明确提示。 */

const xlsx = require('../tools/xlsx-lite');
const listing = require('./listing-core');
const storeCore = require('./store-core');
const rulepacks = require('./rulepack-core');
const languagePolicy = require('./language-policy');

const MAX_ROWS = 200;
const REQUIRED_HEADERS = ['title', 'sku', 'price_usd'];

function clean(v) { return v == null ? '' : String(v).trim(); }
function stripHtml(v) {
  return clean(v)
    .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<\/(?:p|div|li|h[1-6]|br)\s*>/gi, ' ')
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/\s+/g, ' ')
    .trim();
}
function slugify(v) {
  return clean(v).toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80);
}
function splitList(v) {
  return clean(v).split(/[;；\n]+/).map(x => x.trim()).filter(Boolean);
}
function httpsUrl(v) {
  try {
    const u = new URL(clean(v));
    return u.protocol === 'https:' && !u.username && !u.password ? u.href : '';
  } catch (_) { return ''; }
}

function parseWorkbook(buffer) {
  let wb;
  try { wb = xlsx.readWorkbook(buffer); }
  catch (e) { return { ok: false, code: 'INVALID_XLSX', msg: 'Excel 无法读取：' + (e.message || '请重新下载模板填写') }; }
  const sheet = wb.sheets.find(s => clean(s.name) === '商品') || wb.sheets[0];
  if (!sheet || !Array.isArray(sheet.rows) || !sheet.rows.length) return { ok: false, code: 'EMPTY_SHEET', msg: '表格里没有商品工作表或没有表头' };
  const headers = sheet.rows[0].map(x => clean(x).toLowerCase());
  if (new Set(headers).size !== headers.length) return { ok: false, code: 'DUPLICATE_HEADER', msg: '商品表头有重复列名' };
  const missing = REQUIRED_HEADERS.filter(h => !headers.includes(h));
  if (missing.length) return { ok: false, code: 'HEADERS_MISSING', msg: '商品表缺少必需列：' + missing.join('、') + '。请使用平台最新模板。', missing };
  const data = [];
  for (let i = 1; i < sheet.rows.length; i++) {
    const row = sheet.rows[i] || [];
    if (!row.some(c => clean(c))) continue;
    const obj = {};
    headers.forEach((h, idx) => { if (h) obj[h] = clean(row[idx]); });
    data.push({ line: i + 1, row: obj });
  }
  if (!data.length) return { ok: false, code: 'NO_PRODUCTS', msg: '表格中没有可导入的商品行' };
  if (data.length > MAX_ROWS) return { ok: false, code: 'TOO_MANY_ROWS', msg: '一次最多导入 ' + MAX_ROWS + ' 行商品，请分批上传' };
  return { ok: true, rows: data };
}

function mapRow(obj, index, pack) {
  const activePack = pack || rulepacks.defaultPack();
  const errors = [];
  const warnings = [];
  const title = clean(obj.title);
  if (!title) errors.push({ field: 'title', code: 'TITLE_REQUIRED', msg: '商品标题必填' });
  if (title.length > 255) errors.push({ field: 'title', code: 'TITLE_TOO_LONG', msg: '商品标题不能超过 255 字符' });
  const sku = clean(obj.sku) || clean(obj.product_id);
  if (!sku) errors.push({ field: 'sku', code: 'SKU_REQUIRED', msg: 'SKU 必填' });
  else if (!/^[A-Za-z0-9][A-Za-z0-9_.-]{0,79}$/.test(sku)) errors.push({ field: 'sku', code: 'SKU_INVALID', msg: 'SKU 只能使用字母、数字、点、下划线和连字符' });
  const rawPrice = clean(obj.price_usd);
  const price = Number(rawPrice);
  if (!rawPrice || !Number.isFinite(price) || price <= 0) errors.push({ field: 'price_usd', code: 'PRICE_INVALID', msg: '售价必须是大于 0 的数字' });
  let inventory = null;
  if (clean(obj.inventory)) {
    if (!/^\d+$/.test(clean(obj.inventory))) errors.push({ field: 'inventory', code: 'INVENTORY_INVALID', msg: '库存必须是非负整数' });
    else inventory = Number(clean(obj.inventory));
  }
  const seoTitle = clean(obj.seo_title);
  const seoDescription = clean(obj.meta_description);
  if (seoTitle.length > 70) errors.push({ field: 'seo_title', code: 'SEO_TITLE_TOO_LONG', msg: '搜索标题不能超过 70 字符' });
  if (seoDescription.length > 200) errors.push({ field: 'meta_description', code: 'SEO_DESCRIPTION_TOO_LONG', msg: '搜索描述不能超过 200 字符' });
  const rawHandle = clean(obj.handle);
  const handle = /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(rawHandle) ? rawHandle : slugify(rawHandle || title || sku);
  if (!handle) errors.push({ field: 'handle', code: 'HANDLE_INVALID', msg: 'handle 无法生成，请填写小写英文、数字和连字符' });
  const images = [];
  const imageNames = splitList(obj.images);
  const alts = splitList(obj.alt_texts);
  imageNames.forEach((name, i) => {
    const url = httpsUrl(name);
    if (url) {
      if (!alts[i]) warnings.push({ field: 'alt_texts', code: 'IMAGE_ALT_MISSING', msg: '第 ' + (i + 1) + ' 张图片缺少英文 alt，请在上传 Shopify 前补充' });
      images.push({ url, alt: alts[i] || '' });
    } else {
      warnings.push({ field: 'images', code: 'LOCAL_IMAGE_NOT_UPLOADED', msg: '本地图片「' + name.slice(0, 80) + '」不会随 Excel 上传，请在商品保存后用原图建品或填写 HTTPS 图片地址' });
    }
  });
  const desc = stripHtml(obj.body_html || obj.description || '');
  const type = clean(obj.type);
  const material = clean(obj.materials || obj.material);
  const craft = clean(obj.craft_method || obj.craft);
  const facts = {};
  if (clean(obj.product_id)) facts.productId = clean(obj.product_id).slice(0, 120);
  if (clean(obj.batch)) facts.batch = clean(obj.batch).slice(0, 120);
  if (clean(obj.faq_count)) facts.faqCount = Math.max(0, Math.trunc(Number(clean(obj.faq_count)) || 0));
  const scan = rulepacks.scanText(activePack, [title, desc, type, material, craft].join(' '));
  if (scan.block) errors.push({ field: 'row', code: 'REDLINE_BLOCKED', msg: rulepacks.suggestion(activePack, scan.hits) || '内容命中红线，禁止导入' });
  const coverage = rulepacks.checkCoverage(activePack, { title, desc, type, material, craft });
  if (!coverage.ok) errors.push({ field: 'row', code: coverage.code || 'RULEPACK_NOT_COVERED', msg: coverage.msg || '当前规则包未覆盖该类目' });
  if (errors.length) return { ok: false, index, line: obj.__line, errors, warnings };
  const weightKg = clean(obj.weight_g) && Number.isFinite(Number(clean(obj.weight_g))) && Number(clean(obj.weight_g)) > 0
    ? Math.round(Number(clean(obj.weight_g))) / 1000 : null;
  const tags = splitList(obj.tags).slice(0, 50);
  return {
    ok: true, index, warnings,
    payload: {
      title, desc, type, material, craft,
      tags,
      priceUsd: price,
      weightKg,
      metaTitle: seoTitle || title.slice(0, 70),
      metaDescription: seoDescription || desc.slice(0, 200),
      shopifyHandle: handle,
      shopifySku: sku,
      shopifyImages: images,
      shopifyVariants: [{ sku, price: price.toFixed(2), optionValues: [], inventoryQuantity: inventory, taxable: true, requiresShipping: true }],
      facts: Object.keys(facts).length ? facts : null,
      status: 'draft',
      platform: 'Shopify',
      source: 'excel-import'
    }
  };
}

function importBuffer(owner, input) {
  const o = input || {};
  if (!owner) return { ok: false, code: 'OWNER_REQUIRED', msg: '缺少账号' };
  let raw = clean(o.fileBase64);
  if (!raw) return { ok: false, code: 'FILE_REQUIRED', msg: '请选择 Excel 文件' };
  raw = raw.replace(/^data:[^;]+;base64,/i, '');
  if (!/^[A-Za-z0-9+/=\r\n]+$/.test(raw)) return { ok: false, code: 'INVALID_FILE', msg: '不是有效的 Excel 文件' };
  const buf = Buffer.from(raw, 'base64');
  if (!buf.length || buf.length > 5 * 1024 * 1024) return { ok: false, code: 'FILE_TOO_LARGE', msg: 'Excel 文件必须小于 5 MB' };
  if (buf[0] !== 0x50 || buf[1] !== 0x4b) return { ok: false, code: 'INVALID_XLSX', msg: '只支持 .xlsx 文件，请使用平台模板' };
  const parsed = parseWorkbook(buf);
  if (!parsed.ok) return parsed;
  const pack = rulepacks.packForOwner(owner).pack || rulepacks.defaultPack();
  let targetStoreId = clean(o.storeId);
  if (targetStoreId) {
    const targetStore = storeCore.list(owner).find(s => s.id === targetStoreId);
    if (!targetStore) return { ok: false, code: 'STORE_NOT_FOUND', msg: '目标店铺不存在或不属于当前账号' };
    if (targetStore.platform !== 'Shopify') return { ok: false, code: 'STORE_NOT_SHOPIFY', msg: 'Excel 导入只能挂到 Shopify 店铺' };
    targetStoreId = targetStore.id;
  }
  const existing = listing.list(owner);
  const seenHandle = new Set(existing.map(x => clean(x.shopifyHandle)).filter(Boolean));
  const seenSku = new Set(existing.map(x => clean(x.shopifySku)).filter(Boolean));
  const imported = [], errors = [], warnings = [];
  for (const item of parsed.rows) {
    const mapped = mapRow({ ...item.row, __line: item.line }, imported.length + errors.length, pack);
    if (!mapped.ok) {
      errors.push({ line: item.line, product: item.row.title || item.row.sku || '', errors: mapped.errors, warnings: mapped.warnings });
      continue;
    }
    const p = mapped.payload;
    if (seenHandle.has(p.shopifyHandle) || seenSku.has(p.shopifySku)) {
      errors.push({ line: item.line, product: p.title, errors: [{ field: 'sku', code: 'DUPLICATE_IN_FILE', msg: 'handle 或 SKU 与已有商品或本表前一行重复' }], warnings: [] });
      continue;
    }
    if (mapped.warnings.length) warnings.push({ line: item.line, product: p.title, warnings: mapped.warnings });
    const added = listing.add({ ...p, storeId: targetStoreId || undefined }, owner, pack, { merchantEdit: true });
    if (!added.ok) {
      errors.push({ line: item.line, product: p.title, errors: [{ field: 'row', code: added.code || 'IMPORT_FAILED', msg: added.msg || '保存商品失败' }], warnings: [] });
      continue;
    }
    seenHandle.add(p.shopifyHandle);
    seenSku.add(p.shopifySku);
    imported.push({ id: added.listing.id, title: added.listing.title, handle: added.listing.shopifyHandle, sku: added.listing.shopifySku });
  }
  return {
    ok: imported.length > 0,
    partial: imported.length > 0 && errors.length > 0,
    code: imported.length ? (errors.length ? 'PARTIAL' : null) : 'IMPORT_FAILED',
    msg: imported.length
      ? ('已导入 ' + imported.length + ' 条商品草稿' + (errors.length ? '，' + errors.length + ' 行未导入' : '') + '；仍需质检、签收后才可上传 Shopify')
      : '没有商品被导入，请查看逐行错误',
    languages: languagePolicy.publicList().map(x => x.code),
    imported: imported.length, failed: errors.length,
    listings: imported, errors, warnings
  };
}

module.exports = { parseWorkbook, mapRow, importBuffer, MAX_ROWS, REQUIRED_HEADERS };
