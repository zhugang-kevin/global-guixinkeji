// ============================================================
// csv-core.js — 服务器端 CSV 生成（导出交付的唯一出口）
// ------------------------------------------------------------
// 前端不再自己拼 CSV：否则「未验收版」可以被绕过，公式注入防护也只在浏览器里。
// 规则：
//   1. 所有单元格一律加引号、内部引号翻倍；
//   2. 以 = + - @ Tab CR 开头的值先加单引号，防 Excel 公式注入；
//   3. 输出带 UTF-8 BOM，Excel 直接打开不乱码；
//   4. 只做文本生成，不写盘。
// ============================================================
'use strict';

function cell(v) {
  let s = v == null ? '' : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
  return '"' + s.replace(/"/g, '""') + '"';
}

function toCsv(rows, opts) {
  const o = opts || {};
  const body = (Array.isArray(rows) ? rows : [])
    .map(r => (Array.isArray(r) ? r : []).map(cell).join(','))
    .join('\r\n');
  return (o.bom === false ? '' : '\ufeff') + body;
}

function dateTag(d) {
  const x = d || new Date();
  return x.getFullYear() + String(x.getMonth() + 1).padStart(2, '0') + String(x.getDate()).padStart(2, '0');
}

module.exports = { cell, toCsv, dateTag };
