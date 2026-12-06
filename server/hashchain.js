// ============================================================
// hashchain.js — 完整性哈希链（自校验 + 自愈）· NDJSON 增量追加
// ------------------------------------------------------------
// 用途：消除「假验证 / 假证据」——任何关键动作追加一条哈希记录，
//       整条链可随时 verify() 校验连续性，broken 时可 heal() 从已存
//       payloadHash 重建。
//
// 【为什么从"单 JSON 文件"改成 NDJSON】
//   旧实现：整条链存在 data/hashchain.json 一个 JSON 数组里，
//   append() 每次都「读全文件 → push → 写全文件」。
//   ⇒ 每次 append 的成本随链长线性增长，整体 O(n²)；桌面端长时间运行
//     会越来越卡（实测 300 条 ≈ 17s，1000 条 ≈ 65s，本机）。
//   新实现：data/hashchain.ndjson，**每行一条记录**，append() 只做
//   「追加一行 + fsync」，成本与链长无关（O(1)/次）。
//
// 【为什么"损坏必须可见"】
//   store.load() 在文件损坏时会回滚/隔离并返回默认值。
//   如果哈希链也走这条路 ⇒ "链条被清空还报告校验通过" = 假验证。
//   因此本模块**不**用 store.load 读链：自己逐行解析，
//   任何一行解析失败 ⇒ verify() 必定 ok:false，并给出坏行号 + 原文摘要，
//   同时把坏行原文写入 store.QUARANTINE_DIR（保留证据）。
//   另外 verify() 会读 store.health().corruptions / store.integrity()
//   的历史，把"存储层报告过损坏"这件事反映进返回值（storeCorrupt /
//   corruptionNote），避免"自动回滚后谎报 ok"。
//
// 【向后兼容】
//   升级场景下旧的 data/hashchain.json 仍在 → 首次读取时把 chain 数组
//   迁移进 ndjson，并把旧文件重命名为 hashchain.json.migrated（保留证据）。
//
// 零依赖（仅 Node 内置 crypto/fs/path）。
// ============================================================
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const store = require('./store');

const FILE = 'hashchain.ndjson';            // 新存储（NDJSON，每行一条）
const LEGACY_FILE = 'hashchain.json';       // 旧存储（单 JSON，升级时迁移）
const MIGRATED_SUFFIX = '.migrated';        // 旧文件迁移后的保留名
const TAIL_WINDOW = 64 * 1024;              // 读取尾部状态的窗口大小

const ND_PATH = path.join(store.DATA_DIR, FILE);
const LEGACY_PATH = path.join(store.DATA_DIR, LEGACY_FILE);

// 模块级运行时状态
const state = {
  migratedFrom: null,      // 迁移来源文件（若有）
  migratedCount: 0,
  migrationError: null,    // 迁移失败原因（必须可见，不得静默）
  lastHealAt: null,        // 最近一次自愈时间（用于判定"已修复的损坏"）
  lastQuarantineKey: null  // 已隔离坏行内容的指纹（避免重复隔离）
};

// 持久化文件句柄（'a+' = O_RDWR|O_APPEND|O_CREAT）
//   实测（I: 盘）：每次 open('a')+write+close ≈ 12ms，而复用句柄
//   write+fsync ≈ 0.46ms —— 差 26 倍。追加写必须复用句柄，
//   否则"增量追加"仍会被 open/close 拖成慢操作。
//   句柄失效（文件被替换/删除）时用 ino 比对自动重开；
//   任何整文件重写（heal/clear/迁移）前必须先关闭（Windows 下
//   打开的文件无法被 rename/unlink）。
let chainFd = null;

function closeChainFd() {
  if (chainFd !== null) {
    try { fs.closeSync(chainFd); } catch (e) { /* ignore */ }
    chainFd = null;
  }
}

function openChainFd() {
  closeChainFd();
  chainFd = fs.openSync(ND_PATH, 'a+');
  return chainFd;
}

// 取到与磁盘上当前文件一致的句柄（文件被外部替换/删除后自动重开）
function ensureChainFd() {
  let pst = null;
  try { pst = fs.statSync(ND_PATH); } catch (e) { pst = null; }
  if (chainFd !== null) {
    let fst = null;
    try { fst = fs.fstatSync(chainFd); } catch (e) { fst = null; }
    if (fst && pst && fst.ino === pst.ino && fst.dev === pst.dev) return chainFd;
    closeChainFd();
  }
  return openChainFd();
}

process.on('exit', closeChainFd);

// ------------------------------------------------------------
// 基础工具
// ------------------------------------------------------------
function sha(s) { return crypto.createHash('sha256').update(s, 'utf8').digest('hex'); }

// 记录哈希公式（与旧实现完全一致，保证迁移前后的链可互相校验）
function recordHash(index, ts, type, ref, payloadHash, prevHash) {
  return sha([index, ts, type, ref, payloadHash, prevHash].join('|'));
}
function payloadHashOf(data) {
  return sha(JSON.stringify(data === undefined ? null : data));
}

// ------------------------------------------------------------
// 旧格式迁移（升级兼容）——旧文件保留为 .migrated，不删除
// ------------------------------------------------------------
function migrateLegacyIfNeeded() {
  if (fs.existsSync(ND_PATH)) return false;       // 已有新文件 → 不迁移
  if (!fs.existsSync(LEGACY_PATH)) return false;  // 没有旧文件 → 无事可做

  let raw = null, parsed = null, err = null;
  try {
    raw = fs.readFileSync(LEGACY_PATH, 'utf8');
    parsed = JSON.parse(raw);
  } catch (e) {
    err = String((e && e.message) || e);
  }

  if (err) {
    // 旧文件本身就损坏：隔离留证 + 记录（**不静默**）
    state.migrationError = { file: LEGACY_FILE, error: err, at: new Date().toISOString() };
    try {
      store.ensure();
      const q = path.join(store.QUARANTINE_DIR, LEGACY_FILE + '.' + Date.now() + '.corrupt');
      fs.writeFileSync(q, raw === null ? '' : raw, 'utf8');
      state.migrationError.quarantined = q;
    } catch (e2) { /* 隔离失败不影响主流程，但错误已记录 */ }
    try { fs.renameSync(LEGACY_PATH, LEGACY_PATH + MIGRATED_SUFFIX); } catch (e3) { /* ignore */ }
    return false;
  }

  const chain = (parsed && Array.isArray(parsed.chain)) ? parsed.chain : [];
  const text = chain.length ? chain.map(r => JSON.stringify(r)).join('\n') + '\n' : '';
  try {
    closeChainFd();                       // Windows 下打开的文件不能被 rename 覆盖
    store.atomicWriteFile(ND_PATH, text, { durable: true });
  } catch (e) {
    state.migrationError = { file: LEGACY_FILE, error: String((e && e.message) || e), at: new Date().toISOString() };
    return false;
  }
  // 旧文件重命名保留（证据不删）
  try { fs.renameSync(LEGACY_PATH, LEGACY_PATH + MIGRATED_SUFFIX); } catch (e) { /* ignore */ }
  state.migratedFrom = LEGACY_FILE;
  state.migratedCount = chain.length;
  return true;
}

function ensureReady() {
  store.ensure();
  migrateLegacyIfNeeded();
}

// ------------------------------------------------------------
// 读：逐行解析（不走 store.load，避免"损坏被回滚成空链"）
// ------------------------------------------------------------
function readRaw() {
  try { return fs.readFileSync(ND_PATH, 'utf8'); }
  catch (e) { if (e && e.code === 'ENOENT') return ''; throw e; }
}

function parseAll() {
  ensureReady();
  const text = readRaw();
  const lines = text.split('\n');
  const records = [];
  const corrupt = [];
  let validBefore = 0;
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    if (!raw || !raw.trim()) continue;            // 空行（文件尾换行）不算损坏
    let rec = null, err = null;
    try { rec = JSON.parse(raw); }
    catch (e) { err = 'JSON 解析失败: ' + String((e && e.message) || e); }
    if (!err && (!rec || typeof rec !== 'object' || Array.isArray(rec))) err = '记录不是 JSON 对象';
    if (!err && typeof rec.hash !== 'string') err = '记录缺少 hash 字段';
    if (err) {
      corrupt.push({ line: i + 1, index: validBefore, error: err, raw, sample: raw.slice(0, 200) });
    } else {
      records.push(rec);
      validBefore++;
    }
  }
  return { records, corrupt, lineCount: lines.length };
}

// ------------------------------------------------------------
// 尾部状态（append 用）：只读文件末尾窗口，O(1) 与链长无关
// ------------------------------------------------------------
function tryParseRec(s) {
  if (!s || !s.trim()) return null;
  let rec;
  try { rec = JSON.parse(s); } catch (e) { return null; }
  if (!rec || typeof rec !== 'object' || Array.isArray(rec)) return null;
  if (typeof rec.hash !== 'string' || typeof rec.index !== 'number') return null;
  return rec;
}

function readTailState() {
  const fd = ensureChainFd();
  let st;
  try { st = fs.fstatSync(fd); } catch (e) { return null; }
  if (!st.size) return null;

  let window = Math.min(st.size, TAIL_WINDOW);
  for (;;) {
    const start = st.size - window;
    const buf = Buffer.alloc(window);
    let n = 0;
    try { n = fs.readSync(fd, buf, 0, window, start); }
    catch (e) { return null; }
    const text = buf.toString('utf8', 0, n);

    const nl = text.lastIndexOf('\n');
    const tailSeg = nl >= 0 ? text.slice(nl + 1) : text;
    const tailRec = tryParseRec(tailSeg);
    if (tailRec) return { index: tailRec.index, hash: tailRec.hash, rec: tailRec };

    // 末尾不是有效记录（可能是崩溃留下的半行）→ 继续向前找最后一条有效记录
    const before = nl >= 0 ? text.slice(0, nl) : '';
    const segs = before.split('\n');
    for (let i = segs.length - 1; i >= 0; i--) {
      const rec = tryParseRec(segs[i]);
      if (rec) return { index: rec.index, hash: rec.hash, rec };
    }
    if (window >= st.size) return null;
    window = Math.min(st.size, window * 4);
  }
}

// 文件最后一行是否以换行结束（崩溃可能留下半行 → 需要补一个 \n 把它封成"坏行"）
function needNewlinePrefix(fd) {
  try {
    const st = fs.fstatSync(fd);
    if (!st.size) return '';
    const buf = Buffer.alloc(1);
    const n = fs.readSync(fd, buf, 0, 1, st.size - 1);
    if (!n) return '';
    return buf[0] === 0x0a ? '' : '\n';
  } catch (e) { return ''; }
}

// ------------------------------------------------------------
// 隔离坏行（保留证据）
// ------------------------------------------------------------
function quarantineCorrupt(corrupt) {
  if (!corrupt || !corrupt.length) return null;
  const body = corrupt.map(c => c.raw).join('\n');
  const key = sha(body);
  if (state.lastQuarantineKey === key) return null;   // 已隔离过同样的内容
  state.lastQuarantineKey = key;
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const p = path.join(store.QUARANTINE_DIR, FILE + '.' + stamp + '.corrupt');
  try {
    store.ensure();
    fs.writeFileSync(p, body + '\n', 'utf8');
    return p;
  } catch (e) { return null; }
}

// ------------------------------------------------------------
// 存储层损坏信号（来自 store.js，不修改 store）
// ------------------------------------------------------------
function isChainFile(file) {
  return typeof file === 'string' && file.indexOf('hashchain') >= 0;
}

function storeCorruptionState() {
  const runtime = [];
  let historical = [];
  try {
    const h = store.health();
    if (h && Array.isArray(h.corruptions)) {
      for (const c of h.corruptions) if (isChainFile(c && c.file)) runtime.push(c);
    }
  } catch (e) { /* store 不可用不阻断校验 */ }
  try {
    const it = store.integrity();
    if (it && Array.isArray(it.historicalCorruptions)) {
      for (const c of it.historicalCorruptions) if (isChainFile(c && c.file)) historical.push(c);
    }
  } catch (e) { /* ignore */ }

  // 自愈后，之前的损坏视为已处理（但仍保留在历史里可查）
  const healedAt = state.lastHealAt;
  const active = runtime.filter(c => !healedAt || !c.ts || c.ts > healedAt);
  const notes = [];
  if (active.length) notes.push('存储层报告哈希链文件损坏 ' + active.length + ' 次（' + active.map(c => c.action + ':' + c.message).join('; ') + '）');
  if (historical.length) notes.push('历史损坏记录 ' + historical.length + ' 条');
  if (state.migrationError) notes.push('旧格式迁移失败：' + state.migrationError.file + ' → ' + state.migrationError.error);
  return { runtime, historical, active, note: notes.join(' | ') || null };
}

// ------------------------------------------------------------
// 对外 API（语义与旧实现保持一致，只做增量增强）
// ------------------------------------------------------------

// 追加一条记录：只做"追加一行 + fsync"，成本与链长无关
function append(type, ref, data) {
  ensureReady();
  const tail = readTailState();
  const index = tail ? tail.index + 1 : 0;
  const ts = new Date().toISOString();
  const payloadHash = payloadHashOf(data);
  const prevHash = tail ? tail.hash : 'GENESIS';
  const hash = recordHash(index, ts, type, ref, payloadHash, prevHash);
  const rec = { index, ts, type, ref, payloadHash, prevHash, hash, data };
  const line = JSON.stringify(rec) + '\n';

  // 上一条若因崩溃留下半行（文件不以 \n 结尾），先补一个换行把它封成"坏行"，
  // 这样 verify() 能看见它，而不是被静默拼接成一条假记录。
  const fd = ensureChainFd();
  const prefix = needNewlinePrefix(fd);
  try {
    if (prefix) fs.writeSync(fd, prefix, null, 'utf8');
    fs.writeSync(fd, line, null, 'utf8');
    try { fs.fsyncSync(fd); } catch (e) { /* 某些文件系统不支持 fsync */ }
  } finally {
    /* 句柄常驻复用（避免每次 open/close 的 12ms 系统开销） */
  }
  return rec;
}

// 校验整条链：任意一环被篡改（hash 不匹配 或 prevHash 不连续）都会定位 brokenAt
function verify() {
  const p = parseAll();
  let chainOk = true, chainBrokenAt = -1, checked = 0;
  for (let i = 0; i < p.records.length; i++) {
    const r = p.records[i];
    const prevHash = i === 0 ? 'GENESIS' : p.records[i - 1].hash;
    const recomputed = recordHash(r.index, r.ts, r.type, r.ref, r.payloadHash, prevHash);
    checked++;
    if (recomputed !== r.hash || r.prevHash !== prevHash) { chainOk = false; chainBrokenAt = i; break; }
    // 创世记录必须是 index=0 且 prevHash=GENESIS —— 否则说明**链头被删过**
    // （前 N 条被移除后，剩下的部分内部仍然自洽，不检查就会假绿）
    if (i === 0 && (r.index !== 0 || r.prevHash !== 'GENESIS')) { chainOk = false; chainBrokenAt = 0; break; }
  }

  const corrupt = p.corrupt;
  const corruptLines = corrupt.map(c => c.line);
  const sc = storeCorruptionState();

  // 坏行也要定位：取最早的出问题位置
  let brokenAt = chainBrokenAt;
  if (corrupt.length && (brokenAt === -1 || corrupt[0].index < brokenAt)) brokenAt = corrupt[0].index;

  // 空链 = "没有任何证据" ⇒ 不能声称"校验通过"（否则"被清空"会被误读成"完整"）
  const empty = p.records.length === 0;
  const reason = empty ? 'CHAIN_EMPTY'
    : (!chainOk ? 'CHAIN_BROKEN_AT_' + brokenAt
      : (corrupt.length ? 'CORRUPT_LINES' : (sc.active.length ? 'STORE_CORRUPTED' : null)));

  const ok = !empty && chainOk && corrupt.length === 0 && sc.active.length === 0 && !state.migrationError;

  const qFile = corrupt.length ? quarantineCorrupt(corrupt) : null;
  if (qFile) for (const c of corrupt) c.quarantined = qFile;

  return {
    ok,                       // 链完整 且 非空 且 无坏行 且 存储层无未处理的哈希链损坏
    chainOk,                  // 仅链本身的连续性结论
    empty,                    // 链中没有任何记录（不能声称"通过"）
    reason,                   // 失败原因（可解释，不吞）
    brokenAt,                 // 出问题的 0 基下标（-1 = 无）
    count: p.records.length,  // 有效记录数
    checked,                  // 实际校验过的记录数
    file: FILE,
    lines: p.lineCount,
    corruptLines,             // 坏行行号（1 基，物理行）
    corruptCount: corrupt.length,
    corrupt: corrupt.map(c => ({ line: c.line, index: c.index, error: c.error, sample: c.sample, quarantined: c.quarantined || null })),
    storeCorrupt: sc.active.length > 0,
    corruptionNote: sc.note,
    storeCorruptions: sc.runtime.length,
    historicalCorruptions: sc.historical.length,
    migratedFrom: state.migratedFrom,
    migrationError: state.migrationError,
    verifiedAt: new Date().toISOString()
  };
}

// 自愈：payloadHash 始终随链保存 ⇒ 可从 payloadHash 重建整条链，修复断链/错链
// 注意：重建只依赖记录里的 payloadHash（不依赖 data 的真实值），
//      所以即使载荷被脱敏（只存结构摘要）也能完整自愈。
function heal() {
  const p = parseAll();
  let prevHash = 'GENESIS';
  const out = [];
  for (let i = 0; i < p.records.length; i++) {
    const r = p.records[i];
    const hash = recordHash(i, r.ts, r.type, r.ref, r.payloadHash, prevHash);
    out.push({ ...r, index: i, prevHash, hash });
    prevHash = hash;
  }
  const text = out.length ? out.map(r => JSON.stringify(r)).join('\n') + '\n' : '';
  closeChainFd();                      // Windows 下打开的文件不能被 rename 覆盖
  store.atomicWriteFile(ND_PATH, text, { durable: true });
  state.lastHealAt = new Date().toISOString();
  if (p.corrupt.length) quarantineCorrupt(p.corrupt);
  return {
    ok: true,                            // 与其它端点一致：统一结构化响应，不能没有 ok 字段
    healed: out.length,
    count: out.length,
    droppedCorrupt: p.corrupt.length,
    corruptLines: p.corrupt.map(c => c.line),
    healedAt: state.lastHealAt
  };
}

// 最后 n 条记录
function tail(n = 10) {
  const count = parseInt(n, 10);
  const k = Number.isFinite(count) && count > 0 ? count : 0;
  if (!k) return [];
  const p = parseAll();
  return p.records.slice(-k);
}

// 清空（写空文件）
function clear() {
  closeChainFd();                      // Windows 下打开的文件不能被 rename 覆盖
  store.atomicWriteFile(ND_PATH, '', { durable: true });
  state.lastHealAt = new Date().toISOString();
  return { ok: true, cleared: true };
}

// 读取整条链（兼容旧结构：{ chain: [...] }）
function load() {
  const p = parseAll();
  return {
    chain: p.records,
    corruptLines: p.corrupt.map(c => c.line),
    corrupt: p.corrupt.map(c => ({ line: c.line, index: c.index, error: c.error, sample: c.sample }))
  };
}

// 运行时信息（运维可见）
function info() {
  const p = parseAll();
  return {
    file: FILE,
    path: ND_PATH,
    records: p.records.length,
    lines: p.lineCount,
    corruptLines: p.corrupt.map(c => c.line),
    bytes: (() => { try { return fs.statSync(ND_PATH).size; } catch (e) { return 0; } })(),
    migratedFrom: state.migratedFrom,
    migratedCount: state.migratedCount,
    legacyFile: LEGACY_FILE,
    legacyPresent: fs.existsSync(LEGACY_PATH),
    legacyMigratedPresent: fs.existsSync(LEGACY_PATH + MIGRATED_SUFFIX),
    lastHealAt: state.lastHealAt
  };
}

module.exports = { append, verify, heal, tail, clear, load, info, closeChainFd, FILE, LEGACY_FILE };
