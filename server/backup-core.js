// ============================================================
// backup-core.js — 本地数据快照与监控
// ------------------------------------------------------------
// 做什么：把 data/ 下的业务数据复制到 data/backups/<时间戳>/，逐文件记录
//         SHA-256 与大小，按保留份数轮转；后台按小时巡检，过旧/失败会报警。
// 不做什么：不做异地容灾，不做数据库 PITR。公网部署仍必须把 backups/
//         同步到另一块盘/对象存储，并做恢复演练 —— 本地快照挡不住整机损坏。
// 安全：备份里包含账号哈希与业务数据，权限按数据目录处理，不得公开下载。
// ============================================================
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');
const store = require('./store');
const security = require('./security-core');
const deletionLedger = require('./deletion-ledger');

const DATA_DIR = store.DATA_DIR;
const BACKUP_DIR = process.env.OPC_BACKUP_DIR || path.join(DATA_DIR, 'backups');
const MANIFEST = 'manifest.json';
const EXCLUDE_FILES = new Set(['_superadmin-credentials.txt', 'sessions.json']);
const state = { lastAttemptAt: null, lastSuccessAt: null, lastError: null, lastResult: null, running: false };
let timer = null;

function ensureDir() {
  fs.mkdirSync(BACKUP_DIR, { recursive: true });
}
function isDataFile(name) {
  if (EXCLUDE_FILES.has(name)) return false;
  if (name === MANIFEST || name === 'quarantine') return false;
  return /\.(json|ndjson|txt)$/i.test(name) && !/\.bak$/i.test(name);
}
function dataFiles() {
  try {
    return fs.readdirSync(DATA_DIR, { withFileTypes: true })
      .filter(d => d.isFile() && isDataFile(d.name))
      .map(d => d.name);
  } catch (e) { return []; }
}
function stamp() {
  const d = new Date();
  const p = n => String(n).padStart(2, '0');
  return d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + '-' + p(d.getHours()) + p(d.getMinutes()) + p(d.getSeconds()) + '-' + String(d.getMilliseconds()).padStart(3, '0');
}
function sha256File(file) {
  const h = crypto.createHash('sha256');
  h.update(fs.readFileSync(file));
  return h.digest('hex');
}
function prune(keep) {
  const keepN = Math.max(1, Number(keep) || 14);
  let dirs = [];
  try {
    dirs = fs.readdirSync(BACKUP_DIR, { withFileTypes: true })
      .filter(d => d.isDirectory() && /^\d{8}-\d{6}-\d{3}$/.test(d.name))
      .map(d => d.name).sort().reverse();
  } catch (e) { return []; }
  const removed = [];
  for (const d of dirs.slice(keepN)) {
    try {
      fs.rmSync(path.join(BACKUP_DIR, d), { recursive: true, force: true });
      removed.push(d);
    } catch (e) { /* 删除失败不掩盖；下次巡检再试 */ }
  }
  return removed;
}

function run(reason) {
  const cfg = security.config();
  state.lastAttemptAt = new Date().toISOString();
  state.running = true;
  try {
    const files = dataFiles();
    if (!files.length) {
      state.lastError = '数据目录没有可备份的业务文件';
      return { ok: false, code: 'NO_DATA', msg: '数据目录还没有业务文件，未创建空备份', at: state.lastAttemptAt };
    }
    ensureDir();
    const dirName = stamp();
    const dir = path.join(BACKUP_DIR, dirName);
    fs.mkdirSync(dir, { recursive: true });
    const entries = [];
    for (const name of files) {
      const src = path.join(DATA_DIR, name);
      const dst = path.join(dir, name);
      fs.copyFileSync(src, dst);
      const st = fs.statSync(dst);
      entries.push({ name, bytes: st.size, sha256: sha256File(dst) });
    }
    const manifest = {
      version: 1,
      createdAt: new Date().toISOString(),
      reason: reason || 'manual',
      dataDir: DATA_DIR,
      fileCount: entries.length,
      totalBytes: entries.reduce((a, x) => a + x.bytes, 0),
      files: entries,
      note: '本地快照；未做异地容灾。恢复前请先在副本上演练。'
    };
    fs.writeFileSync(path.join(dir, MANIFEST), JSON.stringify(manifest, null, 2), 'utf8');
    deletionLedger.mirrorToBackup(deletionLedger.load());
    const removed = prune(cfg.backupKeep);
    state.lastSuccessAt = manifest.createdAt;
    state.lastError = null;
    state.lastResult = { dir: dirName, fileCount: manifest.fileCount, totalBytes: manifest.totalBytes, removed: removed.length };
    return { ok: true, backup: Object.assign({ dir: dirName }, manifest), removed };
  } catch (e) {
    state.lastError = e && e.message ? e.message : String(e);
    return { ok: false, code: 'BACKUP_FAILED', msg: '备份失败：' + state.lastError, at: state.lastAttemptAt };
  } finally {
    state.running = false;
  }
}

function listBackups() {
  ensureDir();
  let dirs = [];
  try {
    dirs = fs.readdirSync(BACKUP_DIR, { withFileTypes: true })
      .filter(d => d.isDirectory() && /^\d{8}-\d{6}-\d{3}$/.test(d.name))
      .map(d => d.name).sort().reverse();
  } catch (e) { return []; }
  return dirs.map(name => {
    let m = null;
    try { m = JSON.parse(fs.readFileSync(path.join(BACKUP_DIR, name, MANIFEST), 'utf8')); } catch (e) { m = null; }
    return { name, createdAt: m && m.createdAt, fileCount: m && m.fileCount, totalBytes: m && m.totalBytes, valid: !!m };
  });
}

function status() {
  const cfg = security.config();
  const backups = listBackups();
  const last = backups[0] || null;
  const ageHours = last && last.createdAt ? (Date.now() - new Date(last.createdAt).getTime()) / 3600000 : null;
  const maxAge = cfg.backupIntervalHours * 1.5;
  const dataCount = dataFiles().length;
  let healthy = true, reason = '';
  if (dataCount > 0 && !last) { healthy = false; reason = '还没有任何备份'; }
  else if (ageHours !== null && ageHours > maxAge) { healthy = false; reason = '最近一次备份已超过 ' + Math.round(ageHours) + ' 小时（上限 ' + Math.round(maxAge) + ' 小时）'; }
  else if (!last && dataCount === 0) { healthy = false; reason = '数据目录还没有业务文件，暂无备份'; }
  if (state.lastError) { healthy = false; reason = state.lastError; }
  return {
    ok: true,
    backupDir: BACKUP_DIR,
    intervalHours: cfg.backupIntervalHours,
    keep: cfg.backupKeep,
    dataFiles: dataCount,
    backups,
    last,
    ageHours: ageHours === null ? null : Math.round(ageHours * 10) / 10,
    healthy,
    reason,
    lastAttemptAt: state.lastAttemptAt,
    lastSuccessAt: state.lastSuccessAt || (last && last.createdAt) || null,
    lastError: state.lastError,
    running: state.running,
    note: '这是本机快照，不是异地容灾；公网部署请同步到另一块盘/对象存储，并定期演练恢复。'
  };
}

function due() {
  const cfg = security.config();
  if (!state.lastSuccessAt) return true;
  return (Date.now() - new Date(state.lastSuccessAt).getTime()) >= cfg.backupIntervalHours * 3600000;
}

function startScheduler() {
  if (timer) return;
  const tick = () => {
    try { if (due()) run('scheduled'); } catch (e) { state.lastError = e && e.message ? e.message : String(e); }
  };
  timer = setInterval(tick, 10 * 60 * 1000);
  if (timer.unref) timer.unref();
  setTimeout(tick, 15 * 1000).unref();
}

function stopScheduler() {
  if (timer) { clearInterval(timer); timer = null; }
}

function readLedgerFile(file) {
  try { return fs.existsSync(file) ? deletionLedger.merge(JSON.parse(fs.readFileSync(file, 'utf8'))) : { entries: [] }; }
  catch (e) { return { entries: [] }; }
}

function restore(backupName, opts) {
  const o = opts || {};
  const name = String(backupName || '');
  if (!/^\d{8}-\d{6}-\d{3}$/.test(name)) return { ok: false, code: 'BACKUP_NAME_INVALID', msg: '备份编号格式不正确' };
  const dir = path.join(BACKUP_DIR, name);
  if (!fs.existsSync(dir)) return { ok: false, code: 'BACKUP_NOT_FOUND', msg: '备份不存在' };
  const targetDir = path.resolve(String(o.targetDir || ''));
  if (!o.targetDir) return { ok: false, code: 'RESTORE_TARGET_REQUIRED', msg: '恢复必须明确指定目标目录，避免直接覆盖生产数据' };
  if (targetDir === DATA_DIR && o.allowInPlace !== true) {
    return { ok: false, code: 'RESTORE_IN_PLACE_REQUIRES_CONFIRM', msg: '覆盖当前数据目录需要显式确认' };
  }
  let manifest;
  try { manifest = JSON.parse(fs.readFileSync(path.join(dir, MANIFEST), 'utf8')); }
  catch (e) { return { ok: false, code: 'BACKUP_MANIFEST_INVALID', msg: '备份清单损坏或不存在' }; }
  if (!manifest || manifest.version !== 1 || !Array.isArray(manifest.files)) return { ok: false, code: 'BACKUP_MANIFEST_INVALID', msg: '备份清单格式不支持' };
  fs.mkdirSync(targetDir, { recursive: true });
  const restored = [];
  for (const entry of manifest.files) {
    const file = String(entry && entry.name || '');
    if (!file || file !== path.basename(file) || file.indexOf('..') >= 0) return { ok: false, code: 'BACKUP_ENTRY_INVALID', msg: '备份清单包含非法文件名' };
    const src = path.join(dir, file);
    if (!fs.existsSync(src)) return { ok: false, code: 'BACKUP_FILE_MISSING', file };
    const buf = fs.readFileSync(src);
    const hash = crypto.createHash('sha256').update(buf).digest('hex');
    if (Number.isFinite(entry.bytes) && buf.length !== entry.bytes) return { ok: false, code: 'BACKUP_FILE_SIZE_MISMATCH', file };
    if (entry.sha256 && hash !== entry.sha256) return { ok: false, code: 'BACKUP_FILE_HASH_MISMATCH', file };
    const dst = path.join(targetDir, file);
    const tmp = dst + '.restore-tmp-' + process.pid;
    fs.writeFileSync(tmp, buf);
    fs.renameSync(tmp, dst);
    restored.push({ name: file, bytes: buf.length, sha256: hash });
  }
  const snapshotLedger = readLedgerFile(path.join(dir, deletionLedger.FILE));
  const targetLedger = readLedgerFile(path.join(targetDir, deletionLedger.FILE));
  const liveLedger = readLedgerFile(path.join(DATA_DIR, deletionLedger.FILE));
  const rootLedger = deletionLedger.readRootMirror();
  const merged = deletionLedger.merge(snapshotLedger, targetLedger, liveLedger, rootLedger);
  fs.writeFileSync(path.join(targetDir, deletionLedger.FILE), JSON.stringify(merged, null, 2), 'utf8');

  let deletionResults = [];
  if (o.replayDeletions !== false && merged.entries.length) {
    const replayScript = [
      "const fs=require('fs'),path=require('path');",
      "const comp=require(" + JSON.stringify(path.join(__dirname, 'shopify-compliance.js')) + ");",
      "const led=JSON.parse(fs.readFileSync(path.join(process.env.OPC_DATA_DIR,'_deletion-ledger.json'),'utf8'));",
      "const out=[];",
      "for(const e of (led.entries||[])){try{out.push(comp.applyDeletionEntry(e));}catch(err){out.push({ok:false,type:e&&e.type,code:String(err&&err.message||err)});}}",
      "process.stdout.write(JSON.stringify(out));"
    ].join('\n');
    const res = spawnSync(process.execPath, ['-e', replayScript], {
      env: Object.assign({}, process.env, { OPC_DATA_DIR: targetDir }),
      encoding: 'utf8', timeout: 30000
    });
    if (res.status !== 0) {
      return { ok: false, code: 'RESTORE_DELETION_REPLAY_FAILED', msg: '恢复后删除台账重放失败', detail: String(res.stderr || '').slice(0, 400), restored };
    }
    try { deletionResults = JSON.parse(res.stdout || '[]'); }
    catch (e) { return { ok: false, code: 'RESTORE_DELETION_REPLAY_FAILED', msg: '恢复后删除台账回执不可解析', restored }; }
    if (deletionResults.some(x => x && x.ok === false)) return { ok: false, code: 'RESTORE_DELETION_REPLAY_FAILED', deletionResults, restored };
  }
  return {
    ok: true, backup: { dir: name, createdAt: manifest.createdAt, fileCount: manifest.files.length },
    targetDir, files: restored, deletionEntries: merged.entries.length, deletionResults
  };
}

module.exports = { BACKUP_DIR, DATA_DIR, run, restore, status, listBackups, startScheduler, stopScheduler, dataFiles };
