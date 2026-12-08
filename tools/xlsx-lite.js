'use strict';

/* 零依赖读写 xlsx。存在理由：商家只会用 Excel，不会碰 CSV 的引号转义；
   而资料包验收器必须能在没有 python / 没有 npm 包的环境里跑。

   只做够用的子集：
     读：EOCD → 中央目录 → 本地头（store / deflate），校验 CRC32
     写：deflate + 中央目录 + EOCD
   刻意不做：样式、公式求值、宏、外部引用、稀疏大表的流式读。

   出错一律抛 ZIP_* / XLSX_*，不会静默返回空表——
   "读出一张空表" 比 "读失败" 危险得多，前者会让门禁以为商家没交商品。 */

const zlib = require('zlib');

/* ---------- zip ---------- */

let CRC_TABLE = null;
function crc32(buf) {
  if (!CRC_TABLE) {
    CRC_TABLE = new Int32Array(256);
    for (let n = 0; n < 256; n += 1) {
      let c = n;
      for (let k = 0; k < 8; k += 1) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
      CRC_TABLE[n] = c;
    }
  }
  let crc = -1;
  for (let i = 0; i < buf.length; i += 1) crc = (crc >>> 8) ^ CRC_TABLE[(crc ^ buf[i]) & 0xFF];
  return (crc ^ -1) >>> 0;
}

function fail(code, detail) {
  const e = new Error(code + ': ' + detail);
  e.code = code;
  throw e;
}

function readZip(buffer) {
  const buf = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);
  if (buf.length < 22) fail('ZIP_TOO_SMALL', '文件只有 ' + buf.length + ' 字节，不是 zip');
  let eocd = -1;
  const floor = Math.max(0, buf.length - 65557);
  for (let i = buf.length - 22; i >= floor; i -= 1) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) fail('ZIP_NO_EOCD', '找不到 zip 结尾记录（文件被截断或不是 xlsx）');

  const diskEntries = buf.readUInt16LE(eocd + 8);
  const total = buf.readUInt16LE(eocd + 10);
  if (diskEntries !== total) fail('ZIP_MULTI_DISK', '不支持分卷 zip');
  let offset = buf.readUInt32LE(eocd + 16);
  const commentLen = buf.readUInt16LE(eocd + 20);
  if (eocd + 22 + commentLen > buf.length) fail('ZIP_TRUNCATED', 'EOCD 声明的注释长度超出文件');

  const entries = new Map();
  for (let n = 0; n < total; n += 1) {
    if (offset + 46 > buf.length) fail('ZIP_TRUNCATED', '中央目录第 ' + (n + 1) + ' 项超出文件长度');
    if (buf.readUInt32LE(offset) !== 0x02014b50) fail('ZIP_BAD_CENTRAL_DIR', '中央目录第 ' + (n + 1) + ' 项签名不对');
    const method = buf.readUInt16LE(offset + 10);
    const crc = buf.readUInt32LE(offset + 16);
    const compSize = buf.readUInt32LE(offset + 20);
    const uncompSize = buf.readUInt32LE(offset + 24);
    const nameLen = buf.readUInt16LE(offset + 28);
    const extraLen = buf.readUInt16LE(offset + 30);
    const commentLen2 = buf.readUInt16LE(offset + 32);
    const local = buf.readUInt32LE(offset + 42);
    const name = buf.toString('utf8', offset + 46, offset + 46 + nameLen);
    offset += 46 + nameLen + extraLen + commentLen2;

    if (local + 30 > buf.length) fail('ZIP_TRUNCATED', name + ' 的本地头超出文件长度');
    if (buf.readUInt32LE(local) !== 0x04034b50) fail('ZIP_BAD_LOCAL_HEADER', name + ' 本地头签名不对');
    const lNameLen = buf.readUInt16LE(local + 26);
    const lExtraLen = buf.readUInt16LE(local + 28);
    const dataStart = local + 30 + lNameLen + lExtraLen;
    if (dataStart + compSize > buf.length) fail('ZIP_TRUNCATED', name + ' 的数据超出文件长度');
    const raw = buf.subarray(dataStart, dataStart + compSize);

    let data;
    if (method === 0) data = Buffer.from(raw);
    else if (method === 8) {
      try { data = zlib.inflateRawSync(raw); } catch (e) { fail('ZIP_INFLATE_FAILED', name + '：' + e.message); }
      if (data.length !== uncompSize) fail('ZIP_SIZE_MISMATCH', name + ' 解压后 ' + data.length + ' ≠ 声明 ' + uncompSize);
    } else fail('ZIP_UNSUPPORTED_METHOD', name + ' 用了不支持的压缩方式 ' + method);

    if (crc32(data) !== crc) fail('ZIP_CRC_MISMATCH', name + ' 内容被改过（CRC 不符）');
    entries.set(name, data);
  }
  return entries;
}

function writeZip(entries) {
  const list = Array.from(entries.entries()).map(([name, content]) => {
    const data = Buffer.isBuffer(content) ? content : Buffer.from(String(content), 'utf8');
    const deflated = zlib.deflateRawSync(data, { level: 9 });
    const body = deflated.length < data.length ? deflated : data;
    return { name, data, body, method: deflated.length < data.length ? 8 : 0 };
  });

  const chunks = [];
  const central = [];
  let offset = 0;
  for (const entry of list) {
    const nameBuf = Buffer.from(entry.name, 'utf8');
    const crc = crc32(entry.data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 6);
    local.writeUInt16LE(entry.method, 8);
    local.writeUInt16LE(0, 10);
    local.writeUInt16LE(0, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(entry.body.length, 18);
    local.writeUInt32LE(entry.data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);
    chunks.push(local, nameBuf, entry.body);

    const head = Buffer.alloc(46);
    head.writeUInt32LE(0x02014b50, 0);
    head.writeUInt16LE(20, 4);
    head.writeUInt16LE(20, 6);
    head.writeUInt16LE(0, 8);
    head.writeUInt16LE(entry.method, 10);
    head.writeUInt16LE(0, 12);
    head.writeUInt16LE(0, 14);
    head.writeUInt32LE(crc, 16);
    head.writeUInt32LE(entry.body.length, 20);
    head.writeUInt32LE(entry.data.length, 24);
    head.writeUInt16LE(nameBuf.length, 28);
    central.push({ head, nameBuf, offset });
    offset += 30 + nameBuf.length + entry.body.length;
  }

  let centralSize = 0;
  const centralBufs = [];
  for (const c of central) {
    c.head.writeUInt16LE(c.nameBuf.length, 28);
    c.head.writeUInt32LE(c.offset, 42);
    const buf = Buffer.concat([c.head, c.nameBuf]);
    centralBufs.push(buf);
    centralSize += buf.length;
  }
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(central.length, 8);
  eocd.writeUInt16LE(central.length, 10);
  eocd.writeUInt32LE(centralSize, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([Buffer.concat(chunks), Buffer.concat(centralBufs), eocd]);
}

/* ---------- spreadsheetml ---------- */

function decodeEntities(text) {
  return String(text)
    .replace(/_x000D_/g, '')
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

function encodeEntities(text) {
  return String(text == null ? '' : text)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&apos;')
    /* 控制字符在 Excel 里会毁掉整张表，只留 \t \n \r */
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '');
}

function parseSharedStrings(xml) {
  if (!xml) return [];
  const out = [];
  const parts = String(xml).split(/<si\b[^>]*>/).slice(1);
  for (const part of parts) {
    const body = part.split('</si>')[0];
    const runs = Array.from(body.matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)).map((m) => decodeEntities(m[1]));
    out.push(runs.join(''));
  }
  return out;
}

function colIndex(ref) {
  const m = /^([A-Z]+)/.exec(String(ref).toUpperCase());
  if (!m) return -1;
  let n = 0;
  for (const ch of m[1]) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

function colName(index) {
  let n = Number(index) + 1;
  let name = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    name = String.fromCharCode(65 + rem) + name;
    n = Math.floor((n - 1) / 26);
  }
  return name;
}

/* Excel 日期序列号 → ISO 日期。只在调用方确认这是日期列时用。 */
function serialToIsoDate(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || n < 1 || n > 80000) return null;
  const ms = Math.round((n - 25569) * 86400 * 1000);
  return new Date(ms).toISOString().slice(0, 10);
}

function readWorksheet(xml, shared) {
  const rows = [];
  const rowRe = /<row\b[^>]*>([\s\S]*?)<\/row>/g;
  for (const rowMatch of String(xml).matchAll(rowRe)) {
    const cells = [];
    for (const c of rowMatch[1].matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const attrs = c[1] || '';
      const inner = c[2] || '';
      const ref = (/r="([^"]+)"/.exec(attrs) || [])[1];
      const type = (/t="([^"]+)"/.exec(attrs) || [])[1];
      const col = ref ? colIndex(ref) : cells.length;
      let value = '';
      if (type === 's') {
        const v = /<v>([\s\S]*?)<\/v>/.exec(inner);
        const idx = v ? Number(decodeEntities(v[1]).trim()) : NaN;
        if (!Number.isInteger(idx) || idx < 0 || idx >= shared.length) {
          fail('XLSX_BAD_SHARED_REF', '共享字符串下标 ' + (v ? v[1] : '(空)') + ' 越界');
        }
        value = shared[idx];
      } else if (type === 'inlineStr') {
        value = Array.from(inner.matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)).map((m) => decodeEntities(m[1])).join('');
      } else if (type === 'b') {
        const v = /<v>([\s\S]*?)<\/v>/.exec(inner);
        value = v && decodeEntities(v[1]).trim() === '1' ? 'true' : 'false';
      } else {
        const v = /<v>([\s\S]*?)<\/v>/.exec(inner);
        value = v ? decodeEntities(v[1]).trim() : '';
      }
      while (cells.length < col) cells.push('');
      cells[col] = value;
    }
    if (cells.some((x) => String(x).trim() !== '')) rows.push(cells);
  }
  return rows;
}

function readWorkbook(source) {
  const buffer = typeof source === 'string' ? require('fs').readFileSync(source) : source;
  const entries = readZip(buffer);
  const get = (name) => {
    const entry = entries.get(name);
    if (!entry) fail('XLSX_MISSING_PART', 'xlsx 包里没有 ' + name);
    return entry.toString('utf8');
  };
  const workbookXml = get('xl/workbook.xml');
  const relsXml = entries.has('xl/_rels/workbook.xml.rels')
    ? entries.get('xl/_rels/workbook.xml.rels').toString('utf8') : '';
  const rels = new Map();
  for (const r of relsXml.matchAll(/<Relationship\b[^>]*Id="([^"]+)"[^>]*Target="([^"]+)"[^>]*\/>/g)) {
    rels.set(r[1], r[2].replace(/^\/?xl\//, '').replace(/^\//, 'xl/'));
  }
  const shared = parseSharedStrings(entries.has('xl/sharedStrings.xml')
    ? entries.get('xl/sharedStrings.xml').toString('utf8') : '');

  const sheets = [];
  for (const s of workbookXml.matchAll(/<sheet\b([^>]*)\/>/g)) {
    const attrs = s[1];
    const name = (/name="([^"]*)"/.exec(attrs) || [])[1];
    const rid = (/r:id="([^"]+)"/.exec(attrs) || [])[1];
    if (!name) fail('XLSX_BAD_SHEET', 'workbook.xml 里有个 sheet 没有 name');
    let target = rels.get(rid) || ('xl/worksheets/sheet' + (sheets.length + 1) + '.xml');
    if (!target.startsWith('xl/')) target = 'xl/' + target;
    const entry = entries.get(target);
    if (!entry) fail('XLSX_SHEET_NOT_FOUND', '工作表 ' + name + ' 指向的文件不在包里：' + target);
    sheets.push({ name, rows: readWorksheet(entry.toString('utf8'), shared) });
  }
  if (!sheets.length) fail('XLSX_NO_SHEETS', '这个 xlsx 里没有任何工作表');
  return { sheets, names: sheets.map((s) => s.name) };
}

function sheetNameFor(workbook, wanted) {
  const hit = workbook.sheets.find((s) => s.name === wanted);
  if (!hit) {
    const e = new Error('XLSX_SHEET_NOT_FOUND: 表里没有「' + wanted + '」，实际是 ' + workbook.names.join(' / '));
    e.code = 'XLSX_SHEET_NOT_FOUND';
    throw e;
  }
  return hit;
}

function buildWorksheetXml(rows) {
  let out = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>';
  rows.forEach((row, r) => {
    out += '<row r="' + (r + 1) + '">';
    (row || []).forEach((value, c) => {
      const text = value == null ? '' : String(value);
      if (text === '') return;
      out += '<c r="' + colName(c) + (r + 1) + '" t="inlineStr"><is><t xml:space="preserve">' +
        encodeEntities(text) + '</t></is></c>';
    });
    out += '</row>';
  });
  return out + '</sheetData></worksheet>';
}

/* 生成一个最小可用 xlsx：全部 inlineStr，不做样式。Excel / WPS / Google Sheets 都能开。 */
function writeWorkbook(sheets) {
  const list = Array.isArray(sheets) ? sheets : [sheets];
  const entries = new Map();
  entries.set('[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
    '<Default Extension="xml" ContentType="application/xml"/>' +
    '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
    list.map((_, i) => '<Override PartName="/xl/worksheets/sheet' + (i + 1) + '.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>').join('') +
    '</Types>');
  entries.set('_rels/.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>' +
    '</Relationships>');
  entries.set('xl/workbook.xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" ' +
    'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>' +
    list.map((s, i) => '<sheet name="' + encodeEntities(s.name) + '" sheetId="' + (i + 1) + '" r:id="rId' + (i + 1) + '"/>').join('') +
    '</sheets></workbook>');
  entries.set('xl/_rels/workbook.xml.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    list.map((_, i) => '<Relationship Id="rId' + (i + 1) + '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet' + (i + 1) + '.xml"/>').join('') +
    '</Relationships>');
  list.forEach((s, i) => entries.set('xl/worksheets/sheet' + (i + 1) + '.xml', buildWorksheetXml(s.rows)));
  return writeZip(entries);
}

module.exports = {
  crc32,
  readZip,
  writeZip,
  readWorkbook,
  sheetNameFor,
  writeWorkbook,
  buildWorksheetXml,
  readWorksheet,
  parseSharedStrings,
  decodeEntities,
  encodeEntities,
  colIndex,
  colName,
  serialToIsoDate
};
