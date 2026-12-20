// ============================================================
// pingpong-sftp.js — PingPong 官方 SFTP 对账单自动拉取
// ------------------------------------------------------------
// 官方文档：对账文件通过 SFTP 下发 zip（内含 xlsx 工作表），需先申请
// 服务器 IP 白名单、RSA 公钥与 ClientId。本模块使用系统 OpenSSH sftp
// 与项目内置 xlsx-lite，不引入额外依赖；未配置/未审核通过时不发请求、
// 不伪造文件、不生成假结算单。
// ============================================================
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawnSync: realSpawnSync } = require('child_process');
const xlsx = require('../tools/xlsx-lite');
const pingpongSync = require('./pingpong-sync');

const DEFAULT_HOSTS = { test: 'test-ppsftp.pingpongx.com', production: 'ppsftp.pingpongx.com' };
const DEFAULT_PORT = 22222;
const DEFAULT_TIMEOUT_MS = 60000;
const MAX_FOLDERS = 366;

function trim(v) { return v === undefined || v === null ? '' : String(v).trim(); }
function mask(v) { const s = trim(v); if (!s) return ''; if (s.length <= 4) return '***'; return s.slice(0, 2) + '***' + s.slice(-2); }
function cleanEnvironment(v) {
  const key = trim(v || 'test').toLowerCase();
  if (key === 'production' || key === 'prod') return 'production';
  if (key === 'sandbox') return 'test';
  return key === 'test' ? 'test' : '';
}
function safeRemotePath(p) {
  const s = trim(p).replace(/\/+$/, '');
  if (!s) return '';
  if (/[\u0000-\u001f\u007f"]/.test(s) || s.indexOf('..') >= 0) return '';
  if (s.split('/').some(seg => !seg)) return '';
  return s;
}
function loadConfig(env, opts) {
  const e = env || process.env;
  const o = opts || {};
  const environment = cleanEnvironment(e.PINGPONG_SFTP_ENVIRONMENT || o.environment || 'test');
  const clientId = trim(e.PINGPONG_SFTP_CLIENT_ID || o.clientId);
  const username = trim(e.PINGPONG_SFTP_USER);
  const host = trim(e.PINGPONG_SFTP_HOST) || (environment ? DEFAULT_HOSTS[environment] : '');
  const portNum = Number(e.PINGPONG_SFTP_PORT || DEFAULT_PORT);
  const port = Number.isInteger(portNum) && portNum > 0 && portNum <= 65535 ? portNum : DEFAULT_PORT;
  const privateKeyPath = trim(e.PINGPONG_SFTP_PRIVATE_KEY_PATH);
  const explicitKnownHosts = trim(e.PINGPONG_SFTP_KNOWN_HOSTS);
  const dataDir = trim(e.OPC_DATA_DIR) || path.join(__dirname, 'data');
  const knownHostsPath = explicitKnownHosts || path.join(dataDir, 'pingpong_sftp_known_hosts');
  const remoteRoot = safeRemotePath(e.PINGPONG_SFTP_REMOTE_ROOT || (clientId && username ? clientId + '/' + username : ''));
  const timeoutNum = Number(e.PINGPONG_SFTP_TIMEOUT_MS || DEFAULT_TIMEOUT_MS);
  const timeoutMs = Number.isFinite(timeoutNum) ? Math.min(300000, Math.max(5000, Math.round(timeoutNum))) : DEFAULT_TIMEOUT_MS;
  const binary = trim(e.PINGPONG_SFTP_BIN) || 'sftp';
  const missing = [];
  if (!environment) missing.push('PINGPONG_SFTP_ENVIRONMENT');
  if (!host) missing.push('PINGPONG_SFTP_HOST');
  if (!username) missing.push('PINGPONG_SFTP_USER');
  if (!privateKeyPath) missing.push('PINGPONG_SFTP_PRIVATE_KEY_PATH');
  if (!remoteRoot) missing.push('PINGPONG_SFTP_REMOTE_ROOT');
  const keyExists = !!privateKeyPath && fs.existsSync(privateKeyPath);
  return {
    environment, host, port, username, privateKeyPath, clientId, remoteRoot,
    knownHostsPath, strictHostKeyChecking: explicitKnownHosts ? 'yes' : 'accept-new',
    timeoutMs, binary, missing, keyExists,
    configured: missing.length === 0,
    ready: missing.length === 0 && keyExists
  };
}
function status(env, opts) {
  const c = loadConfig(env, opts);
  return {
    ok: true, configured: c.configured, ready: c.ready,
    environment: c.environment, host: c.host, port: c.port,
    usernameMasked: mask(c.username), clientIdMasked: mask(c.clientId),
    remoteRoot: c.remoteRoot, privateKeyConfigured: c.keyExists,
    knownHostsConfigured: fs.existsSync(c.knownHostsPath),
    missing: c.missing,
    hosts: DEFAULT_HOSTS,
    note: c.ready
      ? 'PingPong 官方 SFTP 已配置，可按官方目录规则拉取 zip 对账单。'
      : 'PingPong 官方 SFTP 尚未配置完整；请先完成官方申请并注入 SFTP 账号与私钥，未配置时不会发起任何拉取。'
  };
}
function pad2(n) { return String(n).padStart(2, '0'); }
function parseDate(v) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trim(v));
  if (!m) return null;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  if (d.getUTCFullYear() !== Number(m[1]) || d.getUTCMonth() !== Number(m[2]) - 1 || d.getUTCDate() !== Number(m[3])) return null;
  return d;
}
function isoDate(d) { return d.getUTCFullYear() + '-' + pad2(d.getUTCMonth() + 1) + '-' + pad2(d.getUTCDate()); }
function compactDate(d) { return d.getUTCFullYear() + pad2(d.getUTCMonth() + 1) + pad2(d.getUTCDate()); }
function folderList(opts) {
  const o = opts || {};
  const now = o.now instanceof Date ? o.now : new Date();
  const to = o.to ? parseDate(o.to) : new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  if (!to) return { ok: false, code: 'INVALID', msg: 'to 日期格式应为 YYYY-MM-DD' };
  let from;
  if (o.from) from = parseDate(o.from);
  else from = new Date(to.getTime() - 6 * 86400000);
  if (!from) return { ok: false, code: 'INVALID', msg: 'from 日期格式应为 YYYY-MM-DD' };
  if (from.getTime() > to.getTime()) return { ok: false, code: 'INVALID', msg: 'from 不能晚于 to' };
  const cycle = trim(o.cycle || 'daily').toLowerCase();
  const folders = [];
  if (cycle === 'daily' || cycle === 'day') {
    for (let t = from.getTime(); t <= to.getTime(); t += 86400000) folders.push(compactDate(new Date(t)));
  } else if (cycle === 'weekly' || cycle === 'week') {
    folders.push(compactDate(from) + '-' + compactDate(to));
  } else if (cycle === 'monthly' || cycle === 'month') {
    let y = from.getUTCFullYear(), m = from.getUTCMonth();
    const endY = to.getUTCFullYear(), endM = to.getUTCMonth();
    while (y < endY || (y === endY && m <= endM)) {
      folders.push(String(y) + pad2(m + 1));
      m += 1;
      if (m > 11) { m = 0; y += 1; }
    }
  } else {
    return { ok: false, code: 'INVALID', msg: 'cycle 只允许 daily / weekly / monthly' };
  }
  if (folders.length > MAX_FOLDERS) return { ok: false, code: 'INVALID', msg: '一次拉取目录过多（最多 ' + MAX_FOLDERS + ' 个），请缩小日期范围' };
  return { ok: true, cycle, from: isoDate(from), to: isoDate(to), folders };
}
function clip(s, n) { const t = String(s === undefined || s === null ? '' : s).replace(/\s+/g, ' ').trim(); return t.length > n ? t.slice(0, n) + '…' : t; }
function runBatch(c, batch, opts) {
  const o = opts || {};
  const spawn = o.spawnSync || realSpawnSync;
  const args = [
    '-q', '-b', '-', '-P', String(c.port), '-i', c.privateKeyPath,
    '-o', 'BatchMode=yes', '-o', 'IdentitiesOnly=yes', '-o', 'ConnectTimeout=15',
    '-o', 'StrictHostKeyChecking=' + c.strictHostKeyChecking,
    '-o', 'UserKnownHostsFile=' + c.knownHostsPath,
    c.username + '@' + c.host
  ];
  let res;
  try {
    res = spawn(o.binary || c.binary, args, {
      input: batch, encoding: 'utf8', timeout: c.timeoutMs, maxBuffer: 20 * 1024 * 1024, windowsHide: true
    });
  } catch (e) {
    return { ok: false, code: 'SFTP_FAILED', msg: '无法启动 SFTP 客户端：' + clip(e && e.message, 200) };
  }
  if (res && res.error) {
    const to = res.error.code === 'ETIMEDOUT' || res.error.code === 'ESRCH';
    return { ok: false, code: to ? 'SFTP_TIMEOUT' : 'SFTP_FAILED', msg: to ? 'PingPong SFTP 连接超时' : 'PingPong SFTP 客户端失败：' + clip(res.error.message, 240) };
  }
  if (!res || res.status !== 0) {
    return { ok: false, code: 'SFTP_FAILED', status: res && res.status, stderr: clip(res && res.stderr, 500), stdout: clip(res && res.stdout, 300), msg: 'PingPong SFTP 返回失败：' + clip((res && (res.stderr || res.stdout)) || ('exit ' + (res && res.status)), 300) };
  }
  return { ok: true, stdout: String((res && res.stdout) || ''), stderr: String((res && res.stderr) || '') };
}
function quoteRemote(p) { return '"' + String(p).replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"'; }
function listFolder(c, folder, opts) {
  const dir = c.remoteRoot.replace(/\/+$/, '') + '/' + folder;
  const r = runBatch(c, 'ls -1 ' + quoteRemote(dir) + '\n', opts);
  if (!r.ok) {
    const err = (r.stderr || '') + ' ' + (r.stdout || '') + ' ' + (r.msg || '');
    if (/no such file|not found|does not exist|failure/i.test(err)) return { ok: true, files: [], missingFolder: true };
    return r;
  }
  const files = r.stdout.split(/\r?\n/).map(l => l.trim()).map(l => l.replace(/^sftp>\s*/, ''))
    .filter(l => l && l !== '.' && l !== '..' && !/^Connected to /i.test(l) && !/^sftp>/.test(l))
    .map(l => l.split('/').pop())
    .filter(n => n && n.indexOf('..') < 0 && !/[\\\u0000-\u001f"]/.test(n));
  return { ok: true, files: Array.from(new Set(files)), dir };
}
function downloadFile(c, folder, name, tempDir, opts) {
  const remote = c.remoteRoot.replace(/\/+$/, '') + '/' + folder + '/' + name;
  const local = path.join(tempDir, folder + '-' + name.replace(/[^A-Za-z0-9_.-]/g, '_')).split(path.sep).join('/');
  fs.mkdirSync(path.dirname(local), { recursive: true });
  const r = runBatch(c, 'get ' + quoteRemote(remote) + ' ' + quoteRemote(local) + '\n', opts);
  if (!r.ok) return r;
  if (!fs.existsSync(local)) return { ok: false, code: 'SFTP_FAILED', msg: 'SFTP 未落盘对账文件：' + name };
  const buf = fs.readFileSync(local);
  try { fs.unlinkSync(local); } catch (e) { /* ignore */ }
  if (buf.length < 4 || buf[0] !== 0x50 || buf[1] !== 0x4b) return { ok: false, code: 'SFTP_ARCHIVE_INVALID', msg: '下载的文件不是有效 zip：' + name };
  return { ok: true, buffer: buf, bytes: buf.length };
}
const ALIASES = {
  date: ['交易时间', '交易日期', '结算时间', '日期', 'date', 'time'],
  type: ['交易类型', '类型', 'type'],
  currency: ['交易币种', '币种', '结算币种', 'currency'],
  gross: ['交易金额(原币)', '交易金额（原币）', '交易金额', '金额', 'amount', 'gross'],
  fee: ['手续费(原币)', '手续费（原币）', '手续费', '交易费用', 'fee'],
  credit: ['入账金额(原币)', '入账金额（原币）', '入账金额', '结算净额', '净额', 'net', 'credit'],
  ref: ['备注', '订单号', '参考号', '网站订单号', '交易流水号', 'ref', 'order']
};
function normHeader(v) { return trim(v).replace(/\s+/g, '').toLowerCase(); }
function detectCols(header) {
  const norm = header.map(normHeader);
  const cols = {};
  for (const field of Object.keys(ALIASES)) {
    let idx = -1;
    for (const alias of ALIASES[field]) {
      const i = norm.indexOf(normHeader(alias));
      if (i >= 0) { idx = i; break; }
    }
    cols[field] = idx;
  }
  return cols;
}
function parseSheet(sheet) {
  const rows = Array.isArray(sheet && sheet.rows) ? sheet.rows : [];
  let hi = -1, cols = null;
  for (let i = 0; i < Math.min(rows.length, 30); i++) {
    const c = detectCols(rows[i] || []);
    if (c.date >= 0 && c.gross >= 0) { hi = i; cols = c; break; }
  }
  if (hi < 0) return { ok: false, reason: 'NO_HEADER', rows: [] };
  const out = [];
  for (let i = hi + 1; i < rows.length; i++) {
    const r = rows[i] || [];
    if (!r.some(v => trim(v))) continue;
    const get = (k) => cols[k] >= 0 ? trim(r[cols[k]]) : '';
    const num = (k) => { const n = Number(get(k).replace(/[,$\s]/g, '')); return Number.isFinite(n) ? n : 0; };
    const row = {
      date: get('date'), type: get('type'), currency: get('currency') || 'USD',
      gross: num('gross'), fee: num('fee'), credit: num('credit'), ref: get('ref')
    };
    if (!row.date) continue;
    out.push(row);
  }
  return { ok: true, rows: out, headerRow: hi + 1 };
}
function parseZipStatements(buffer, fileName) {
  let entries;
  try { entries = xlsx.readZip(buffer); }
  catch (e) { return { ok: false, code: 'SFTP_ARCHIVE_INVALID', msg: '对账 zip 无法读取：' + clip(e && e.message, 160) }; }
  const xlsxNames = [];
  for (const name of entries.keys()) {
    if (/\.xlsx$/i.test(name) && !/^__MACOSX\//.test(name) && !/(^|\/)~\$/.test(name)) xlsxNames.push(name);
  }
  if (!xlsxNames.length) return { ok: false, code: 'SFTP_ARCHIVE_INVALID', msg: '对账 zip 中没有 xlsx 工作表：' + fileName };
  const allRows = [];
  const sheets = [];
  for (const name of xlsxNames) {
    let wb;
    try { wb = xlsx.readWorkbook(entries.get(name)); }
    catch (e) { return { ok: false, code: 'SFTP_ARCHIVE_INVALID', msg: 'xlsx 无法读取（' + name + '）：' + clip(e && e.message, 160) }; }
    for (const sheet of wb.sheets) {
      const sheetNorm = trim(sheet.name).toLowerCase();
      const excluded = /refund|chargeback|withdrawal|reserve|deposit|other\s*fee|adjustment\s*fee|settlement\s*report/i.test(sheetNorm);
      const parsed = parseSheet(sheet);
      const meta = { file: name, sheet: sheet.name, parsed: parsed.ok, rows: parsed.rows.length, imported: 0 };
      if (parsed.ok) {
        const preferred = /purchase|adjustment/i.test(sheetNorm);
        const fallbackOk = !excluded;
        if ((preferred || fallbackOk) && parsed.rows.length) {
          // 只有 Purchase/Adjustment 类流水作为入账来源；退款、拒付、提现等表只统计不导入。
          const take = preferred || (!excluded && !sheets.some(s => s.imported > 0));
          if (take) {
            for (const row of parsed.rows) { row.sheet = sheet.name; row.file = name; }
            allRows.push.apply(allRows, parsed.rows);
            meta.imported = parsed.rows.length;
          }
        }
      }
      sheets.push(meta);
    }
  }
  return { ok: true, rows: allRows, sheets, xlsxNames };
}
function csvClean(v) { return String(v === undefined || v === null ? '' : v).replace(/[\r\n,]/g, ' ').trim(); }
function rowsToCsv(rows) {
  const lines = ['交易时间,交易类型,交易币种,交易金额(原币),手续费(原币),入账金额(原币),备注'];
  for (const r of rows) {
    lines.push([r.date, r.type, r.currency, r.gross, r.fee, r.credit, (r.ref || '') + (r.file ? (' [' + r.file + ']') : '')].map(csvClean).join(','));
  }
  return lines.join('\n');
}
function pullStatements(opts) {
  const o = opts || {};
  const env = o.env || process.env;
  const c = o.config || loadConfig(env, { environment: o.environment, clientId: o.clientId });
  if (!c.ready) {
    return {
      ok: false, code: 'SFTP_CONFIG_INCOMPLETE', missing: c.missing, privateKeyConfigured: c.keyExists,
      msg: 'PingPong 官方 SFTP 尚未配置完整，未发起任何拉取；请先完成官方申请并配置 SFTP 用户名、私钥与目录。',
      hint: '申请材料：服务器 IP、RSA 公钥、ClientId；发送至 acq-tech-mc@pingpongx.com 并抄送 acq-ts@pingpongx.com'
    };
  }
  const foldersRes = folderList({ from: o.from, to: o.to, cycle: o.cycle, now: o.now });
  if (!foldersRes.ok) return foldersRes;
  const fxRate = Number(o.fxRate);
  if (!Number.isFinite(fxRate) || fxRate <= 0) {
    return { ok: false, code: 'FX_RATE_REQUIRED', msg: '自动拉取并生成结算单需要提供有效的结汇汇率 fxRate（正数）' };
  }
  const owner = trim(o.owner) || 'unknown';
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'guixin-pp-sftp-'));
  const files = [];
  const warnings = [];
  const settlementsAll = [];
  const errors = [];
  let importedTotal = 0;
  let skippedFiles = 0;
  try {
    for (const folder of foldersRes.folders) {
      const listed = listFolder(c, folder, o);
      if (!listed.ok) { warnings.push(folder + '：' + listed.msg); continue; }
      if (listed.missingFolder) { warnings.push(folder + '：目录不存在或官方尚未生成对账单'); continue; }
      const zips = (listed.files || []).filter(n => /\.zip$/i.test(n));
      for (const name of zips) {
        const got = downloadFile(c, folder, name, tempDir, o);
        if (!got.ok) { warnings.push(folder + '/' + name + '：' + got.msg); continue; }
        const parsed = parseZipStatements(got.buffer, name);
        if (!parsed.ok) { warnings.push(folder + '/' + name + '：' + parsed.msg); continue; }
        const fileRec = { folder, name, bytes: got.bytes, sheets: parsed.sheets, rows: parsed.rows.length, imported: 0, skipped: false };
        if (!parsed.rows.length) {
          files.push(fileRec);
          continue;
        }
        const csv = rowsToCsv(parsed.rows);
        const statementId = o.statementIdPrefix
          ? o.statementIdPrefix + '-' + folder + '-' + name
          : 'PP-SFTP-' + crypto.createHash('sha256').update(folder + '|' + name + '|').update(got.buffer).digest('hex').slice(0, 16);
        const synced = pingpongSync.syncToSettlement(csv, {
          fxRate, owner, platform: o.platform || 'Shopify', dryRun: o.dryRun === true,
          domesticAccount: o.domesticAccount || '', statementId,
          source: 'pingpong-sftp', notePrefix: 'PingPong 官方 SFTP 对账单导入'
        });
        if (!synced.ok) { warnings.push(folder + '/' + name + '：' + (synced.msg || synced.code)); files.push(fileRec); continue; }
        if (synced.skipped) fileRec.skipped = true;
        fileRec.imported = synced.imported || 0;
        fileRec.statementId = synced.statementId || statementId;
        if (fileRec.skipped) skippedFiles += 1; else importedTotal += fileRec.imported;
        if (synced.settlements) settlementsAll.push.apply(settlementsAll, synced.settlements);
        if (synced.errors && synced.errors.length) errors.push.apply(errors, synced.errors);
        files.push(fileRec);
      }
    }
    return {
      ok: true, source: 'pingpong-sftp', environment: c.environment,
      from: foldersRes.from, to: foldersRes.to, cycle: foldersRes.cycle,
      foldersScanned: foldersRes.folders.length,
      files, imported: importedTotal, skippedFiles, settlements: settlementsAll, errors, warnings,
      dryRun: o.dryRun === true,
      note: files.length
        ? '已通过 PingPong 官方 SFTP 拉取并解析对账文件；系统按传入 fxRate 生成结算单，请与 PingPong 后台账单复核，平台手续费另行核对。'
        : '所选日期/周期目录未找到官方对账 zip 文件（可能尚未结算或尚未生成），未生成任何结算单。'
    };
  } finally {
    try { fs.rmSync(tempDir, { recursive: true, force: true }); } catch (e) { /* ignore */ }
  }
}

module.exports = {
  DEFAULT_HOSTS, DEFAULT_PORT, loadConfig, status, folderList,
  parseZipStatements, parseSheet, rowsToCsv, pullStatements, _runBatch: runBatch, _listFolder: listFolder, _downloadFile: downloadFile
};
