// ============================================================
// store.js — 原子化 JSON 持久化层（桌面运行时地基）
// ------------------------------------------------------------
// 旧实现只有 12 行，有 4 个会在桌面长期运行中造成真实数据损失：
//   1) 非原子写：writeFileSync 途中崩溃 / 断电 / 磁盘满 → 文件被截断
//      → 下次启动 JSON.parse 失败 → 数据静默消失。
//      现在改为：写临时文件 → fsync → rename 原子替换（POSIX/Windows 均为原子）。
//   2) 损坏被静默吞掉：旧代码 catch { return def; }，用户永远不知道数据没了。
//      现在：隔离损坏文件 → 尝试 .bak 回滚 → 记录进 _integrity.json（跨重启保留）
//      → 通过 /api/system/store 暴露给运维与前端状态栏。
//   3) 没有备份：每次成功写入前把"上一版且可解析"的副本留为 .bak。
//   4) 高频写放大：metrics.json 每个计数器都全量重写。
//      现在提供 save(file, obj, {durable:false}) 跳过 fsync（仍是原子替换）。
// 零依赖，仅用 Node 内置 fs/path。
// ============================================================
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');

const DATA_DIR = process.env.OPC_DATA_DIR
  ? path.resolve(process.env.OPC_DATA_DIR)
  : path.join(__dirname, 'data');
const QUARANTINE_DIR = path.join(DATA_DIR, 'quarantine');
const INTEGRITY_FILE = path.join(DATA_DIR, '_integrity.json');

// 运行时状态（可被 health() 查询）
const state = {
  writes: 0,
  bytesWritten: 0,
  errors: [],          // 最近的写入/读取错误
  corruptions: [],     // 检测到的损坏（内存中）
  lastWriteAt: null
};
let tmpSeq = 0;

// 数据版本号：每次业务数据落盘 +1，前端据此判断"后台是否有新改动"。
// 频率类文件（指标、会话续期、完整性记录）不算业务变更，否则前端会被自己的心跳刷屏。
let DATA_REV = 0;
const REV_SKIP = new Set(['metrics.json', 'sessions.json', '_integrity.json']);
function rev() { return DATA_REV; }

// ------------------------------------------------------------
// 基础工具
// ------------------------------------------------------------
function ensure() {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
  if (!fs.existsSync(QUARANTINE_DIR)) fs.mkdirSync(QUARANTINE_DIR, { recursive: true });
  recoverInterruptedWrites();
}

function recoverInterruptedWrites() {
  for (const name of fs.readdirSync(DATA_DIR)) {
    const match = /^\.(.+)\.tmp-(\d+)-(\d+)$/.exec(name);
    if (!match || isAlive(Number(match[2]))) continue;
    try { fs.unlinkSync(path.join(DATA_DIR, name)); } catch (e) { /* 下次启动再试 */ }
  }
}

function nowIso() { return new Date().toISOString(); }

function recordError(file, code, err) {
  const e = { ts: nowIso(), file, code, message: String((err && err.message) || err) };
  state.errors.unshift(e);
  if (state.errors.length > 50) state.errors.pop();
  return e;
}
function recordCorruption(file, err, action) {
  const c = { ts: nowIso(), file, action, message: String((err && err.message) || err) };
  state.corruptions.unshift(c);
  if (state.corruptions.length > 50) state.corruptions.pop();
  persistIntegrity();
  return c;
}

// 完整性记录落盘（跨重启可见 —— 否则"非静默"只是进程内的一句话）
function loadIntegrity() {
  try {
    if (!fs.existsSync(INTEGRITY_FILE)) return { corruptions: [], errors: [] };
    const raw = JSON.parse(fs.readFileSync(INTEGRITY_FILE, 'utf8'));
    return { corruptions: Array.isArray(raw.corruptions) ? raw.corruptions : [], errors: Array.isArray(raw.errors) ? raw.errors : [] };
  } catch (e) { return { corruptions: [], errors: [] }; }
}
function persistIntegrity() {
  ensure();
  const cur = loadIntegrity();
  cur.corruptions = state.corruptions.concat(cur.corruptions).slice(0, 50);
  cur.errors = state.errors.concat(cur.errors).slice(0, 50);
  cur.updatedAt = nowIso();
  try { atomicWriteFile(INTEGRITY_FILE, JSON.stringify(cur, null, 2), { durable: false }); } catch (e) { /* 记录本身写失败不应影响主流程 */ }
}

// ------------------------------------------------------------
// 原子写：temp → fsync → rename
// ------------------------------------------------------------
function fsyncDir(dir) {
  try {
    const fd = fs.openSync(dir, 'r');
    try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
  } catch (e) {
    // Windows 上对目录 fsync 会抛 EPERM/EISDIR；POSIX 上可以。失败不致命。
  }
}

function sleepSync(ms) {
  try { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); }
  catch (e) { const end = Date.now() + ms; while (Date.now() < end) { /* 忙等兜底 */ } }
}

function nativeReplaceFile(tmp, target) {
  const from = Buffer.from(tmp, 'utf16le').toString('base64');
  const to = Buffer.from(target, 'utf16le').toString('base64');
  // 不再用 Add-Type 现场编译 C#：临时程序集写入失败会直接把保存打成 500。
  // Move-Item -Force 由 PowerShell 直接调用系统重命名，同目录覆盖已存在文件。
  const script = "$ErrorActionPreference='Stop'; " +
    "$from=[Text.Encoding]::Unicode.GetString([Convert]::FromBase64String('" + from + "')); " +
    "$to=[Text.Encoding]::Unicode.GetString([Convert]::FromBase64String('" + to + "')); " +
    "if(-not (Test-Path -LiteralPath $to)){ throw 'target missing' }; " +
    "Move-Item -LiteralPath $from -Destination $to -Force";
  const result = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
    encoding: 'utf8', timeout: 15000, windowsHide: true
  });
  if (result.error || result.status !== 0) {
    const err = new Error('Windows 原子替换失败：' + String(result.error && result.error.message || result.stderr || result.status));
    err.code = 'ATOMIC_REPLACE_FAILED';
    throw err;
  }
}

function atomicWriteFile(target, text, opts = {}) {
  const durable = opts.durable !== false;
  ensure();
  const dir = path.dirname(target);
  const tmp = path.join(dir, '.' + path.basename(target) + '.tmp-' + process.pid + '-' + (tmpSeq++));
  let fd;
  try {
    fd = fs.openSync(tmp, 'w');
    fs.writeFileSync(fd, text, 'utf8');
    if (durable) { try { fs.fsyncSync(fd); } catch (e) { /* 某些文件系统不支持 */ } }
    fs.closeSync(fd);
    fd = null;
    let renameErr = null;
    for (let attempt = 0; attempt < 6; attempt++) {
      try { fs.renameSync(tmp, target); renameErr = null; break; }
      catch (e) {
        renameErr = e;
        const retryable = e && (e.code === 'EPERM' || e.code === 'EEXIST' || e.code === 'EACCES' || e.code === 'EBUSY');
        if (!retryable) throw e;
        sleepSync(20 * (attempt + 1));
      }
    }
    if (renameErr) {
      if (process.platform !== 'win32') throw renameErr;
      nativeReplaceFile(tmp, target);
    }
  } finally {
    if (fd !== null && fd !== undefined) { try { fs.closeSync(fd); } catch (e) { /* 已关闭 */ } }
    try { if (fs.existsSync(tmp)) fs.unlinkSync(tmp); } catch (e) { /* 保留现场供下次启动清理 */ }
  }
  if (durable) fsyncDir(dir);
  state.writes++;
  state.bytesWritten += Buffer.byteLength(text, 'utf8');
  state.lastWriteAt = nowIso();
  return target;
}

// ------------------------------------------------------------
// 读：损坏可感知 + 自动回滚
// ------------------------------------------------------------
function tryParse(raw) {
  try { return { ok: true, value: JSON.parse(raw) }; }
  catch (e) { return { ok: false, error: e }; }
}

function load(file, def, opts) {
  ensure();
  const f = path.join(DATA_DIR, file);
  if (!fs.existsSync(f)) return def;

  let raw;
  try { raw = fs.readFileSync(f, 'utf8'); }
  catch (e) { recordError(file, 'READ_FAILED', e); if (opts && opts.throwOnCorrupt) throw e; return def; }

  const parsed = tryParse(raw);
  if (parsed.ok) return parsed.value;

  // —— 损坏：不静默吞掉 ——
  // 1) 先尝试用 .bak 回滚（备份可解析才回滚）
  const bak = f + '.bak';
  if (fs.existsSync(bak)) {
    try {
      const bRaw = fs.readFileSync(bak, 'utf8');
      const bParsed = tryParse(bRaw);
      if (bParsed.ok) {
        atomicWriteFile(f, bRaw, { durable: false });
        recordCorruption(file, parsed.error, 'recovered-from-backup');
        return bParsed.value;
      }
    } catch (e) { recordError(file, 'BACKUP_RESTORE_FAILED', e); }
  }

  // 2) 无法回滚：把损坏文件移入隔离区（保留证据），并记录 —— 跨重启仍可查到
  const qPath = path.join(QUARANTINE_DIR, file + '.' + Date.now() + '.corrupt');
  try {
    fs.renameSync(f, qPath);
  } catch (e) {
    recordError(file, 'QUARANTINE_MOVE_FAILED', e);
    try { fs.copyFileSync(f, qPath); } catch (e2) { recordError(file, 'QUARANTINE_COPY_FAILED', e2); }
  }
  recordCorruption(file, parsed.error, 'quarantined-no-backup');
  // 关键数据（用户表等）必须硬失败：返回一个"空列表"等于让系统带着空数据继续跑
  if (opts && opts.throwOnCorrupt) {
    const err = new Error('数据文件损坏且无可用备份：' + file + '（已隔离到 ' + qPath + '）');
    err.code = 'STORE_CORRUPT';
    err.file = file;
    throw err;
  }
  return def;
}

// ------------------------------------------------------------
// 文件级跨进程锁：多个进程同时写同一 JSON 时串行化，避免备份/主文件交错。
// ------------------------------------------------------------
const FILE_LOCKS = new Map();
function fileLockPath(file) {
  return path.join(DATA_DIR, '.file-' + path.basename(file).replace(/[^\w.-]/g, '_') + '.lock');
}
function acquireFileLock(file, opts) {
  ensure();
  const base = path.basename(file);
  if (FILE_LOCKS.has(base)) return { reentrant: true, release() {} };
  const lockFile = fileLockPath(base);
  const token = crypto.randomBytes(12).toString('hex');
  const timeoutMs = Math.max(200, Number(opts && opts.lockTimeoutMs) || 5000);
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    let fd;
    try {
      fd = fs.openSync(lockFile, 'wx');
      fs.writeFileSync(fd, JSON.stringify({ pid: process.pid, token, at: Date.now() }), 'utf8');
      fs.closeSync(fd);
      FILE_LOCKS.set(base, token);
      return {
        reentrant: false,
        file: lockFile,
        token,
        release() {
          const held = FILE_LOCKS.get(base);
          if (held !== token) return;
          FILE_LOCKS.delete(base);
          const current = readLock(lockFile);
          if (!current || current.token !== token) return;
          try { fs.unlinkSync(lockFile); } catch (e) { /* ignore */ }
        }
      };
    } catch (e) {
      if (fd !== undefined) { try { fs.closeSync(fd); } catch (e2) { /* ignore */ } }
      // Windows may transiently return EPERM/EACCES while another process is
      // releasing or replacing the lock file; treat these as contention, not fatal.
      if (!e || !['EEXIST', 'EPERM', 'EACCES', 'EBUSY'].includes(e.code)) throw e;
      const current = readLock(lockFile);
      let age = 0;
      try { age = Date.now() - fs.statSync(lockFile).mtimeMs; } catch (e2) { age = 0; }
      let stale = false;
      if (current && current.pid) {
        if (!isAlive(current.pid) || age > 60000) stale = true;
      } else if (age > 2000) {
        // 锁文件刚创建、内容还没写完时是空的/半截 JSON，新鲜期内必须等待，不能抢锁。
        stale = true;
      }
      if (stale) {
        const again = readLock(lockFile);
        if (again && current && again.raw === current.raw) {
          try { fs.unlinkSync(lockFile); } catch (e2) { if (e2 && e2.code !== 'ENOENT') { /* 下一轮重试 */ } }
        }
        continue;
      }
      if (Date.now() >= deadline) {
        const err = new Error('数据文件写入锁竞争超时：' + base);
        err.code = 'STORE_FILE_LOCK_TIMEOUT';
        throw err;
      }
      sleepSync(10);
    }
  }
}
function withFileLock(file, fn, opts) {
  const lock = acquireFileLock(file, opts);
  try { return fn(); } finally { if (lock && !lock.reentrant) lock.release(); }
}
function update(file, def, mutator, opts) {
  return withFileLock(file, () => {
    const current = load(file, def, opts);
    const next = mutator(current);
    if (next === undefined || next === false) return current;
    save(file, next, opts);
    return next;
  }, opts);
}

// ------------------------------------------------------------
// 写：原子 + 上一版备份
// ------------------------------------------------------------
function save(file, obj, opts = {}) {
  const lock = acquireFileLock(file, opts);
  try { return saveUnlocked(file, obj, opts); }
  finally { if (lock && !lock.reentrant) lock.release(); }
}
function saveUnlocked(file, obj, opts = {}) {
  ensure();
  const f = path.join(DATA_DIR, file);
  const text = JSON.stringify(obj, null, 2);

  // 备份"上一版"——只有当上一版可解析时才值得备份（不把损坏文件滚成 .bak）
  if (!opts.noBackup && !opts.redaction && fs.existsSync(f)) {
    try {
      const prev = fs.readFileSync(f, 'utf8');
      if (prev && prev.trim() && tryParse(prev).ok) {
        try {
          atomicWriteFile(f + '.bak', prev, { durable: false });
        } catch (backupError) {
          recordError(file, 'BACKUP_FAILED', backupError);
          backupError.code = 'BACKUP_FAILED';
          throw backupError;
        }
      }
    } catch (e) {
      if (e && e.code === 'BACKUP_FAILED') throw e;
      recordError(file, 'BACKUP_FAILED', e);
      e.code = 'BACKUP_FAILED';
      throw e;
    }
  }

  try {
    // Never restore the just-erased data from the local recovery copy.
    if (opts.redaction) atomicWriteFile(f + '.bak', text, opts);
    atomicWriteFile(f, text, opts);
  } catch (e) {
    recordError(file, 'WRITE_FAILED', e);
    throw e;
  }
  const base = path.basename(file);
  if (!opts.silent && !REV_SKIP.has(base)) DATA_REV++;
  return f;
}

// ------------------------------------------------------------
// 完整性巡检（运维可见）
// ------------------------------------------------------------
function integrity() {
  ensure();
  const files = [];
  let bad = 0;
  for (const name of fs.readdirSync(DATA_DIR)) {
    if (!name.endsWith('.json')) continue;
    if (name.startsWith('.')) continue;
    const f = path.join(DATA_DIR, name);
    let st; try { st = fs.statSync(f); } catch (e) { continue; }
    if (!st.isFile()) continue;
    let status = 'ok', detail = null;
    try {
      const raw = fs.readFileSync(f, 'utf8');
      const p = tryParse(raw);
      if (!p.ok) { status = 'corrupt'; detail = String(p.error.message); bad++; }
    } catch (e) { status = 'unreadable'; detail = String(e.message); bad++; }
    const hasBak = fs.existsSync(f + '.bak');
    files.push({ file: name, bytes: st.size, modifiedAt: st.mtime.toISOString(), status, detail, hasBackup: hasBak });
  }
  const hist = loadIntegrity();
  return {
    ok: bad === 0,
    checkedAt: nowIso(),
    dataDir: DATA_DIR,
    files,
    corruptFiles: bad,
    historicalCorruptions: hist.corruptions || [],
    quarantined: fs.existsSync(QUARANTINE_DIR) ? fs.readdirSync(QUARANTINE_DIR) : []
  };
}

function health() {
  return {
    ok: state.corruptions.length === 0,
    writes: state.writes,
    bytesWritten: state.bytesWritten,
    lastWriteAt: state.lastWriteAt,
    errors: state.errors.slice(0, 10),
    corruptions: state.corruptions.slice(0, 10),
    dataDir: DATA_DIR
  };
}

// ------------------------------------------------------------
// 实例锁：防止同一端口被两个进程同时写同一份数据
// （桌面部署常见事故：用户把 npm start 点了两次）
// ------------------------------------------------------------
function readLock(file) {
  try {
    const raw = fs.readFileSync(file, 'utf8').trim();
    try {
      const value = JSON.parse(raw);
      return { raw, pid: Number(value && value.pid) || null, token: String(value && value.token || '') };
    } catch (e) {
      return { raw, pid: parseInt(raw, 10) || null, token: '' };
    }
  } catch (e) { return null; }
}

function acquireLock(name) {
  ensure();
  const f = path.join(DATA_DIR, '.instance-' + String(name).replace(/[^\w.-]/g, '_') + '.lock');
  for (let attempt = 0; attempt < 4; attempt++) {
    const token = crypto.randomBytes(16).toString('hex');
    const raw = JSON.stringify({ pid: process.pid, token });
    let fd;
    try {
      fd = fs.openSync(f, 'wx');
      fs.writeFileSync(fd, raw, 'utf8');
      fs.closeSync(fd);
      return {
        file: f,
        token,
        release() {
          const current = readLock(f);
          if (!current || current.token !== token) return;
          try { fs.unlinkSync(f); } catch (e) { /* ignore */ }
        }
      };
    } catch (e) {
      if (fd !== undefined) { try { fs.closeSync(fd); } catch (e2) { /* ignore */ } }
      if (!e || e.code !== 'EEXIST') throw e;
      const current = readLock(f);
      if (!current) continue;
      if (current.pid && current.pid !== process.pid && isAlive(current.pid)) {
        const err = new Error('端口 ' + name + ' 已被另一个进程占用（PID ' + current.pid + '）。同一份数据不能被两个服务同时写入，请先关闭那个进程。');
        err.code = 'INSTANCE_LOCKED';
        err.pid = current.pid;
        throw err;
      }
      if (current.pid === process.pid && current.token) {
        fs.writeFileSync(f, raw, 'utf8');
        return {
          file: f,
          token,
          release() {
            const latest = readLock(f);
            if (!latest || latest.token !== token) return;
            try { fs.unlinkSync(f); } catch (e2) { /* ignore */ }
          }
        };
      }
      const stale = f + '.stale-' + process.pid + '-' + token;
      try { fs.renameSync(f, stale); } catch (e2) { if (!e2 || e2.code !== 'ENOENT') throw e2; }
      try { fs.unlinkSync(stale); } catch (e2) { /* ignore */ }
    }
  }
  const err = new Error('实例锁竞争超时：' + name);
  err.code = 'INSTANCE_LOCK_RACE';
  throw err;
}
function isAlive(pid) {
  try { process.kill(pid, 0); return true; }
  catch (e) { return e && e.code === 'EPERM'; }
}

module.exports = {
  load, save, update, withFileLock, rev, integrity, health, acquireLock,
  DATA_DIR, QUARANTINE_DIR, ensure, atomicWriteFile
};
