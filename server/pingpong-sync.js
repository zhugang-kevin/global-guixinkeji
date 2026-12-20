// ============================================================
// pingpong-sync.js — PingPong 对账单 → 结算结汇中台 自动同步
// ------------------------------------------------------------
// 业务回路：平台销售 → 收款商(PingPong) → 外币净额 → 结汇 → 人民币。
// 本模块做"对账单导入→结算单"的离线自动同步：
//   - 解析 PingPong 导出的对账单 CSV（列名可配置映射）
//   - 每行"入账/收款"生成为一条结算单（reconciliation 用）
//   - 支持 dryRun 预览、按 statementId 幂等去重（不重复导入）
// 注：导入的是"经 PingPong 处理过的资金流"，平台手续费(Etsy/Amazon)
//     不在 PingPong 账单内，导入时 platformFee=0，需另行与平台账单核对。
// ============================================================
'use strict';
const crypto = require('crypto');
const store = require('./store');
const settlement = require('./settlement-core');

const IMPORTED_FILE = 'pingpong_imported.json';

// 对账单 CSV 模板（示例数据，非真实对账单——仅展示期望列结构）
const PINGPONG_TEMPLATE = [
  '交易时间,交易类型,交易币种,交易金额(原币),手续费(原币),入账金额(原币),备注',
  '2026-10-01,收款,USD,120.00,1.20,118.80,Etsy订单A001',
  '2026-10-02,收款,USD,80.50,0.81,79.69,Etsy订单A002',
  '2026-10-03,提现,USD,0,0,-200.00,提现至国内账户'
].join('\n');

// 示例模板识别：表头一致且每一行都是演示行（含只贴一行示例的情况）。
// 反假象：把演示流水导入会凭空生成"真实"结算单与收入，属于伪造资金数据，
//         正式导入必须硬拒绝；dryRun 预览不写入，可保留但须标注为示例。
function normalizedCsvLines(csv) {
  if (typeof csv !== 'string') return [];
  return csv.split(/\r?\n/)
    .map(l => l.split(',').map(s => s.trim()).join(','))
    .filter(Boolean);
}
function isExampleStatementCsv(csv) {
  const input = normalizedCsvLines(csv);
  const demo = normalizedCsvLines(PINGPONG_TEMPLATE);
  if (input.length < 2 || demo.length < 2 || input[0] !== demo[0]) return false;
  const demoRows = demo.slice(1);
  return input.slice(1).every(l => demoRows.indexOf(l) >= 0);
}


// 对账单模板规格：列映射、过滤规则、错误码都与真实导入逻辑一致。
const PINGPONG_TEMPLATE_SPEC = {
  title: 'PingPong 对账单 CSV 模板规格',
  templateEndpoint: 'GET /api/settlement/pingpong/template',
  importEndpoint: 'POST /api/settlement/pingpong/import',
  encoding: 'UTF-8；逗号分隔；第一行为表头；CRLF / LF 均可',
  columns: [
    { name: '交易时间', aliases: ['交易日期', 'date', '时间', 'Time'], type: 'string', required: true,
      rule: '建议在导入前统一为 YYYY-MM-DD，避免口径混乱', example: '2026-10-01', badExample: '(空)',
      onError: '必要列；表头未识别 → BAD_HEADER 并回传 detected 列清单，整份不导入' },
    { name: '交易类型', aliases: ['类型', 'type', 'Type'], type: 'string', required: true,
      rule: '用于区分收款与提现；命中 提现/withdraw/transfer-out/转出/付款/pay 的行会被排除', example: '收款', badExample: '提现',
      onError: '列缺失时该字段为空，只能靠 credit>0 / gross>0 判入账；提现行可能误收，需人工复核 type 字段' },
    { name: '交易币种', aliases: ['币种', 'currency', 'Currency'], type: 'string', required: true,
      rule: 'ISO 币种代码', example: 'USD', badExample: '美元',
      onError: '列缺失时默认 USD 且不报错；非 USD 对账单必须显式提供本列，否则币种会错' },
    { name: '交易金额(原币)', aliases: ['交易金额', '金额', 'amount', 'Amount'], type: 'number', required: true,
      rule: '销售总额（未扣手续费）', example: '120.00', badExample: '$120.00',
      onError: '必要列；表头未识别 → BAD_HEADER。值非数值 → Number() 得 NaN → 该行被 settlement.addSettlement 拒绝并写入 errors，不静默通过' },
    { name: '手续费(原币)', aliases: ['手续费', 'fee', 'Fee'], type: 'number', required: true,
      rule: '收款商手续费；平台手续费不在此对账单内，需另与平台后台账单核对', example: '1.20', badExample: '(空)',
      onError: '列缺失或空值按 0 处理且不报错 → 会高估净额；须与平台后台账单复核平台手续费' },
    { name: '入账金额(原币)', aliases: ['入账金额', 'net', 'Net'], type: 'number', required: true,
      rule: '净额；提现行为负数，会被过滤规则排除', example: '118.80', badExample: '-200.00(提现行)',
      onError: '列缺失或空值按 0 处理且不报错 → 仅靠 gross>0 判入账，提现行可能被误当收入，须配合交易类型列核对' },
    { name: '备注', aliases: ['订单号', '参考号', 'ref', 'Ref', '备注/订单号'], type: 'string', required: false,
      rule: '写入结算单备注，便于逐笔对账', example: 'Etsy订单A001', badExample: '-',
      onError: '可选列；缺失写空字符串，不影响导入，但逐笔追溯会少一个锚点' }
  ],
  filterRule: '仅"入账/收款"行生成结算单；提现、转出、付款行被排除，避免把提现误当收入导入',
  errorCodes: {
    EMPTY: '空文件', TOO_SHORT: '不足表头 + 1 行数据', BAD_HEADER: '必要列未识别（返回 detected 列清单）',
    INVALID: 'fxRate 必须为正数（结汇需汇率）', NO_ROWS: '过滤后无有效数据行',
    EXAMPLE_TEMPLATE: '导入内容仍是示例模板（演示流水），正式导入被拒绝；dryRun 预览仍可查看结构且不写入'
  },
  note: '示例数据不是真实对账单，**直接「导入并生成结算单」会被以 EXAMPLE_TEMPLATE 拒绝**，避免凭空生成资金记录；「预览（不写入）」可查看列结构。真实表头可能不同，请用 DEFAULT_MAPPING 的别名核对后再导入。平台手续费不在 PingPong 对账单内，导入后须与 Etsy/Amazon 后台账单复核一次；系统只做人工 CSV 导入，未与收款商接口核验。'
};

// 默认列映射（基于 PingPong 对账单常见表头；请以下载的真实对账单表头核对）
const DEFAULT_MAPPING = {
  date: ['交易时间', '交易日期', 'date', '时间', 'Time'],
  type: ['交易类型', '类型', 'type', 'Type'],
  currency: ['交易币种', '币种', 'currency', 'Currency'],
  gross: ['交易金额(原币)', '交易金额', '金额', 'amount', 'Amount'],
  fee: ['手续费(原币)', '手续费', 'fee', 'Fee'],
  credit: ['入账金额(原币)', '入账金额', 'net', 'Net'],
  ref: ['备注', '订单号', '参考号', 'ref', 'Ref', '备注/订单号']
};

function detectColumns(header, mapping) {
  const map = {};
  for (const field in mapping) {
    const cands = mapping[field];
    let found = -1;
    for (const cand of cands) {
      const i = header.findIndex(h => h.trim().toLowerCase() === String(cand).trim().toLowerCase());
      if (i >= 0) { found = i; break; }
    }
    map[field] = found;
  }
  return map;
}

function parseStatementCsv(csv, mapping) {
  mapping = mapping || DEFAULT_MAPPING;
  if (typeof csv !== 'string' || !csv.trim()) return { ok: false, code: 'EMPTY', msg: '空文件' };
  const lines = csv.split(/\r?\n/).filter(l => l.trim());
  if (lines.length < 2) return { ok: false, code: 'TOO_SHORT', msg: '对账单至少需表头 + 1 行数据' };
  const header = lines[0].split(',').map(s => s.trim());
  const cols = detectColumns(header, mapping);
  const missing = ['date', 'gross'].filter(f => cols[f] < 0);
  if (missing.length) {
    return { ok: false, code: 'BAD_HEADER', msg: '未找到必要列: ' + missing.join(','), detected: cols, header };
  }
  const rows = [];
  for (let i = 1; i < lines.length; i++) {
    const c = lines[i].split(',').map(s => s.trim());
    rows.push({
      date: cols.date >= 0 ? c[cols.date] : '',
      type: cols.type >= 0 ? c[cols.type] : '',
      currency: cols.currency >= 0 ? c[cols.currency] : 'USD',
      gross: Number(cols.gross >= 0 ? c[cols.gross] : 0),
      fee: cols.fee >= 0 ? Number(c[cols.fee] || 0) : 0,
      credit: cols.credit >= 0 ? Number(c[cols.credit] || 0) : 0,
      ref: cols.ref >= 0 ? c[cols.ref] : ''
    });
  }
  return { ok: true, rows, detected: cols, header };
}

function isIncoming(row) {
  if (row.credit > 0) return true;
  if (row.gross > 0 && !/提现|withdraw|transfer[-\s]?out|转出|付款|pay\b/i.test(row.type || '')) return true;
  return false;
}

function getImported() { return store.load(IMPORTED_FILE, {}); }
function markImported(id, meta) { const m = getImported(); m[id] = meta; store.save(IMPORTED_FILE, m); }

// 幂等键：owner + statementId。
// 历史缺陷：只用 statementId 做键 → 两个不同租户导入同一 statementId 时，
// 后者被误判为"已导入"而**静默跳过**（真实丢数据）。
function importKey(statementId, owner) {
  const o = (owner || '').toString().trim() || 'unknown';
  return o + ':' + statementId;
}

// 核心：对账单 CSV → 结算单（自动同步）
function syncToSettlement(csv, opts) {
  opts = opts || {};
  const parsed = parseStatementCsv(csv, opts.mapping);
  if (!parsed.ok) return parsed;

  // 反假象：演示流水绝不允许生成结算单（涉及资金，宁可拒绝也不伪造）。
  const exampleTemplate = isExampleStatementCsv(csv);
  if (exampleTemplate && !opts.dryRun) {
    return {
      ok: false, code: 'EXAMPLE_TEMPLATE',
      msg: '检测到导入内容是对账单示例模板（演示流水），不是收款商真实对账单，已拒绝生成结算单',
      hint: '请从 PingPong 后台导出真实对账单后再导入；仅需查看列结构时用 dryRun 预览（不写入）'
    };
  }

  const fxRate = Number(opts.fxRate);
  if (!Number.isFinite(fxRate) || fxRate <= 0) {
    return { ok: false, code: 'FX_RATE_REQUIRED', msg: 'fxRate 必须为正数（结算结汇需汇率）' };
  }

  const statementId = opts.statementId || ('PP-' + crypto.createHash('md5').update(csv).digest('hex').slice(0, 10));
  const imported = getImported();
  const key = importKey(statementId, opts.owner);
  if (imported[key]) {
    return { ok: true, skipped: true, statementId, reason: '该对账单已导入（幂等跳过）', previous: imported[key] };
  }

  if (opts.dryRun) {
    const preview = parsed.rows.filter(isIncoming).map(r => ({
      date: r.date, currency: r.currency, gross: r.gross > 0 ? r.gross : (r.credit + (r.fee || 0)),
      providerFee: r.fee, ref: r.ref, type: r.type
    }));
    return {
      ok: true, dryRun: true, statementId, totalRows: parsed.rows.length, incomingCount: preview.length, preview,
      exampleTemplate, verified: false,
      note: exampleTemplate
        ? '这是示例模板预览，仅展示列结构与过滤结果，不写入任何数据'
        : '人工 CSV 解析预览，系统未核验该对账单来源，未写入任何数据'
    };
  }

  const settlements = [];
  const errors = [];
  for (const r of parsed.rows) {
    if (!isIncoming(r)) continue;
    const gross = r.gross > 0 ? r.gross : (r.credit + (r.fee || 0));
    const rec = settlement.addSettlement({
      platform: opts.platform || 'Etsy',
      currency: (r.currency || 'USD').toUpperCase(),
      grossAmount: Math.round(gross * 100) / 100,
      platformFee: 0,
      paymentProvider: 'PingPong',
      providerFee: Math.round((r.fee || 0) * 100) / 100,
      fxRate,
      fxFee: 0,
      domesticAccount: opts.domesticAccount || '',
      note: (opts.notePrefix || 'PingPong 对账单自动导入') + (r.ref ? (' ref:' + r.ref) : '') + (r.type ? (' type:' + r.type) : '') +
        (opts.source === 'pingpong-sftp'
          ? '（来自官方 SFTP 对账单文件；平台手续费请另行核对）'
          : '（平台手续费请另行核对；人工 CSV 导入，未与收款商接口核验）')
    }, opts.owner);
    if (rec.ok) settlements.push(rec.settlement);
    else errors.push({ row: r, err: rec });
  }
  const source = opts.source || 'manual-csv-import';
  markImported(key, { importedAt: new Date().toISOString(), count: settlements.length, statementId, owner: opts.owner || 'unknown', source });
  return {
    ok: true, statementId, imported: settlements.length, settlements, errors, totalRows: parsed.rows.length,
    source, verified: source === 'pingpong-sftp',
    note: source === 'pingpong-sftp'
      ? '结算单由 PingPong 官方 SFTP 对账单文件解析生成；请与 PingPong 后台账单复核，平台手续费另行核对'
      : '结算单由人工导入的对账单 CSV 生成，系统未连接收款商接口，无法核验流水真伪；请与收款商后台账单复核'
  };
}

module.exports = {
  PINGPONG_TEMPLATE, PINGPONG_TEMPLATE_SPEC, DEFAULT_MAPPING,
  parseStatementCsv, isIncoming, isExampleStatementCsv, syncToSettlement, getImported, importKey
};
