// ============================================================
// auth-core.js — 平台访问/授权 单一事实源（纯逻辑，可测）
// 业务模型（与用户确认）：
//   - 平台有很多终端用户，不是 SaaS，也不是免费。
//   - 用户必须先付费：只向公司对公账户转账，系统不处理钱。
//   - 平台主持有 Super Admin 账号，付费后手动"授权"该用户 → 用户才能登录使用。
//   - 因此本模块只管：账号、密码、授权开关、会话令牌；不碰支付。
// ------------------------------------------------------------
// 桌面运行时加固（v2.1）：
//   1) 会话持久化：旧实现会话只在内存 → 服务重启即全员掉线。
//      现在会话落盘 data/sessions.json，带 TTL（滑动续期 + 绝对上限），
//      重启后已登录用户无需重新登录。
//   2) 异步 scrypt：旧实现 crypto.scryptSync 会**阻塞事件循环**（每次约 60ms），
//      并发登录会把整个桌面服务卡住。现在改为 crypto.scrypt 异步版。
//   3) 崩溃修复：旧实现 verifyPassword 在哈希长度异常时调用 timingSafeEqual
//      会抛 RangeError → 未捕获异常 → 请求 500。现在先比长度再比内容。
//   4) 登录限流：旧实现可无限次爆破。现在按"账号"和"来源 IP"双桶限流 + 锁定。
//   5) 原子落盘：用户表 / 配置表改走 store.save（temp+fsync+rename）。
// ============================================================
const path = require('path');
const crypto = require('crypto');
const store = require('./store');
const security = require('./security-core');

const DATA_DIR = store.DATA_DIR;
const USERS_FILE = path.join(DATA_DIR, 'users.json');
const CONFIG_FILE = path.join(DATA_DIR, 'config.json');
const SESSIONS_FILE = path.join(DATA_DIR, 'sessions.json');

// ---------- 会话参数（桌面默认：12h 滑动续期 / 30 天绝对上限） ----------
const SESSION_TTL_MS = Math.max(5, Number(process.env.SESSION_TTL_MINUTES || 720)) * 60000;
const SESSION_ABSOLUTE_MS = Math.max(60, Number(process.env.SESSION_ABSOLUTE_HOURS || 720)) * 3600000;
const IDENTITY_URL = String(process.env.IDENTITY_URL || 'https://guixinkeji.cn').replace(/\/+$/, '');
const SSO_SECRET = process.env.SSO_SECRET || '';
// 授权复查缓存：门户那边撤销/新增授权后，业务端最多 10 秒生效（原 60 秒太迟钝）
const ENTITLEMENT_TTL_MS = 10_000;

// ---------- 登录限流参数 ----------
// 单账号阈值低（防定向爆破），单 IP 阈值高（防跨账号喷洒）。
// 若两者相同，桌面单机用户连续输错几次就会把自己锁在门外 —— 包括超管账号。
const LOGIN_MAX_FAILS = Math.max(1, Number(process.env.LOGIN_MAX_FAILS || 5));
const LOGIN_MAX_FAILS_IP = Math.max(LOGIN_MAX_FAILS, Number(process.env.LOGIN_MAX_FAILS_IP || 20));
const LOGIN_WINDOW_MS = Math.max(1, Number(process.env.LOGIN_WINDOW_MINUTES || 15)) * 60000;
const LOGIN_LOCK_MS = Math.max(1, Number(process.env.LOGIN_LOCK_MINUTES || 15)) * 60000;

// 会话表：token -> {username, role, authorized, createdAt, expiresAt, absoluteExpiresAt, lastSeenAt}
let SESSIONS = {};
let sessionsLoaded = false;
let saveTimer = null;

// 登录失败桶：key -> {fails:[ts], lockedUntil}
const rateBuckets = new Map();

// 已知不存在的账号也要走一次等价的 scrypt，避免用响应时间枚举账号
let DUMMY_HASH = null;

// ============================================================
// 密码哈希（scrypt，非明文）
// ============================================================
function scryptAsync(password, salt) {
  return new Promise((resolve, reject) => {
    crypto.scrypt(password, salt, 64, (err, dk) => (err ? reject(err) : resolve(dk)));
  });
}
function hashPasswordSync(pwd) {
  const salt = crypto.randomBytes(16).toString('hex');
  return salt + ':' + crypto.scryptSync(pwd, salt, 64).toString('hex');
}
function hashPassword(pwd) {
  const salt = crypto.randomBytes(16).toString('hex');
  return scryptAsync(pwd, salt).then(h => salt + ':' + h.toString('hex'));
}
function verifyPassword(pwd, stored) {
  if (!stored || typeof stored !== 'string' || stored.indexOf(':') < 0) return Promise.resolve(false);
  const idx = stored.indexOf(':');
  const salt = stored.slice(0, idx);
  const hash = stored.slice(idx + 1);
  return scryptAsync(pwd, salt).then(dk => {
    let expected;
    try { expected = Buffer.from(hash, 'hex'); } catch (e) { return false; }
    // 长度不符说明存储被破坏 —— 必须先判长度，
    // 否则 crypto.timingSafeEqual 会抛 RangeError 把请求打成 500
    if (expected.length !== dk.length) return false;
    return crypto.timingSafeEqual(dk, expected);
  }).catch(() => false);
}
function ensureDummyHash() {
  if (!DUMMY_HASH) DUMMY_HASH = hashPasswordSync(crypto.randomBytes(24).toString('hex'));
  return DUMMY_HASH;
}

// ============================================================
// 存储（原子写）
// ============================================================
function quarantinedUserFiles() {
  const dir = store.QUARANTINE_DIR;
  try {
    if (!require('fs').existsSync(dir)) return [];
    return require('fs').readdirSync(dir).filter(n => n.indexOf('users.json') === 0);
  } catch (e) { return []; }
}

function ensureStore() {
  store.ensure();
  const fs = require('fs');
  if (!fs.existsSync(USERS_FILE)) {
    // 用户表丢失但隔离区里有损坏副本 → 拒绝静默重建空账号体系
    const q = quarantinedUserFiles();
    if (q.length) {
      const err = new Error('用户数据文件损坏已被隔离（' + q.join(', ') + '），请先从 data/quarantine/ 恢复后再启动。拒绝以空账号库继续运行。');
      err.code = 'USER_STORE_CORRUPT';
      throw err;
    }
    // 超管初始密码：**不在源码里写死**。
    // 未设置 SUPERADMIN_PWD 时随机生成一次性强密码，控制台打印 + 落盘到
    // data/_superadmin-credentials.txt（平台主确认后可删除）。
    const seeded = seedPassword();
    const adminPwd = hashPasswordSync(seeded.pwd);
    const users = [{
      username: process.env.SUPERADMIN_USER || 'superadmin',
      displayName: '平台超级管理员',
      role: 'superadmin',
      pwdHash: adminPwd,
      authorized: true,
      createdAt: new Date().toISOString(),
      authorizedAt: new Date().toISOString(),
      authorizedBy: 'system',
      paymentMethod: 'n/a',
      paymentNote: '平台所有者',
      expiresAt: null,
      paymentAmount: null,
      plan: 'platform-owner'
    }];
    store.save('users.json', users, { noBackup: true });
    if (seeded.generated) writeSeedCredentials(seeded.pwd);
  }
}

// 生成 24 位强口令（去掉易混淆字符 0/O/1/l/I）
function generateStrongPassword() {
  const set = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#%^*_+-=';
  const bytes = crypto.randomBytes(32);
  let out = '';
  for (let i = 0; i < 24; i++) out += set[bytes[i] % set.length];
  return out;
}
function seedPassword() {
  if (process.env.SUPERADMIN_PWD) return { pwd: process.env.SUPERADMIN_PWD, generated: false };
  return { pwd: generateStrongPassword(), generated: true };
}
function writeSeedCredentials(pwd) {
  const file = path.join(DATA_DIR, '_superadmin-credentials.txt');
  const user = process.env.SUPERADMIN_USER || 'superadmin';
  const body = [
    '外贸系统 · 平台负责人初始账号',
    '================================================',
    '账号：' + user,
    '初始密码：' + pwd,
    '生成时间：' + new Date().toISOString(),
    '',
    '# 机器可读格式（便于自动化取用）',
    'SUPERADMIN_USERNAME=' + user,
    'SUPERADMIN_PASSWORD=' + pwd,
    '',
    '说明：此密码由系统首次启动时随机生成，只显示这一次。',
    '请立即登录并在系统中修改；确认已记住后可以删除本文件。',
    ''
  ].join('\n');
  try {
    require('fs').writeFileSync(file, body, 'utf8');
  } catch (e) { /* 落盘失败不阻断启动，控制台仍有输出 */ }
  console.log('\n' + '='.repeat(62));
  console.log('  已创建超级管理员账号（初始密码由系统随机生成）');
  console.log('  账号：' + user);
  console.log('  密码：' + pwd);
  console.log('  同时已写入：' + file);
  console.log('  ⚠ 请妥善保存并在首次登录后立即修改。');
  console.log('='.repeat(62) + '\n');
}

// ---------- 首次启动初始凭据：真实回读，绝不编造 ----------
//
// 后端在未设置 SUPERADMIN_PWD 时会**随机**生成一次性强口令（见 seedPassword），
// 所以任何"默认密码"提示都必须从磁盘上的真实凭据文件回读。
// 前端曾硬编码过一个遗留口令（15 位），而真实口令是每次部署都不同的 24 位随机值
// —— 结果就是全新部署后登录页提示的那个密码**永远登不进去**，用户彻底卡死。
//
// 可用性窗口：平台主记住口令后应删除 data/_superadmin-credentials.txt；
// 删除后本函数返回 available=false，不再泄露任何口令。
function readInitialCredentials() {
  const file = path.join(DATA_DIR, '_superadmin-credentials.txt');
  // 首次访问时先确保账号体系已就位 —— 空目录首次访问即触发播种，
  // 于是"全新部署 → 打开登录页 → 看到真实初始口令"是一条完整可用的路径。
  ensureStore();
  let raw;
  try {
    raw = require('fs').readFileSync(file, 'utf8');
  } catch (e) {
    return {
      available: false,
      reason: 'CREDENTIALS_FILE_ABSENT',
      msg: '未找到初始凭据文件（若启动时设置了 SUPERADMIN_PWD 环境变量则本就没有此文件；平台主记住口令后删除该文件，本接口即停止提供）'
    };
  }
  const mu = /SUPERADMIN_USERNAME=(.*)/.exec(raw);
  const mp = /SUPERADMIN_PASSWORD=(.*)/.exec(raw);
  if (!mu || !mp) {
    return { available: false, reason: 'CREDENTIALS_FILE_UNPARSABLE', msg: '初始凭据文件格式异常，无法解析' };
  }
  const username = String(mu[1] || '').trim();
  const password = String(mp[1] || '').trim();
  if (!username || !password) {
    return { available: false, reason: 'CREDENTIALS_FILE_UNPARSABLE', msg: '初始凭据文件内容为空' };
  }
  return {
    available: true,
    username,
    password,
    source: 'generated-on-first-boot',
    file: '_superadmin-credentials.txt'
  };
}

// 回环地址判定：初始凭据只允许本机进程读取。
// 注意：这里必须用 socket 的真实对端地址，不能用 x-forwarded-for ——
// 后者由客户端随意伪造，用它做门禁等于没有门禁。
function isLoopbackAddress(addr) {
  if (!addr) return false;
  let a = String(addr).trim().toLowerCase();
  if (a.startsWith('::ffff:')) a = a.slice(7);
  if (a === '::1') return true;
  if (a === 'localhost') return true;
  return /^127\./.test(a);
}

function loadUsers() {
  ensureStore();
  // 关键数据必须硬失败：用户表损坏时返回空数组 = 整个平台变成"谁都登不进去"却毫无提示
  const users = store.load('users.json', [], { throwOnCorrupt: true });
  if (!Array.isArray(users)) {
    const err = new Error('users.json 结构非法（不是数组），已拒绝继续。');
    err.code = 'USER_STORE_INVALID';
    throw err;
  }
  return users;
}
function saveUsers(users) { store.save('users.json', users); }

// ---------- 会话持久化 ----------
function loadSessions() {
  if (sessionsLoaded) return SESSIONS;
  const raw = store.load('sessions.json', {});
  const map = (raw && typeof raw === 'object' && !Array.isArray(raw)) ? raw : {};
  const now = Date.now();
  let dropped = 0;
  for (const t of Object.keys(map)) {
    const s = map[t];
    if (!s || typeof s !== 'object' || !s.username || !(s.expiresAt > now)) { delete map[t]; dropped++; continue; }
  }
  SESSIONS = map;
  sessionsLoaded = true;
  if (dropped) persistSessions();
  return SESSIONS;
}
function persistSessions() {
  // 冷启动后未访问会话时内存为空，不能用它覆盖上次运行留下的有效记录。
  if (!sessionsLoaded) return;
  try {
    store.save('sessions.json', SESSIONS, { durable: false, redaction: true });
    // 同步写已经包含最新续期、退出和吊销。取消排队的旧快照写，避免重载后再次落盘。
    if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
  } catch (e) { /* 保留尚未执行的续期写入，存储层记录错误 */ }
}
function schedulePersist() {
  if (saveTimer) return;
  saveTimer = setTimeout(() => { saveTimer = null; persistSessions(); }, 1000);
  if (typeof saveTimer.unref === 'function') saveTimer.unref();
}
function flushSessions() {
  if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
  persistSessions();
}
function revokeUserSessions(username) {
  loadSessions();
  let n = 0;
  for (const t of Object.keys(SESSIONS)) {
    if (SESSIONS[t].username === username) { delete SESSIONS[t]; n++; }
  }
  if (n) persistSessions();
  return n;
}
// 改密后保留当前会话、吊销该账号其它会话，避免旧令牌继续可用。
function revokeOtherSessions(username, keepToken) {
  loadSessions();
  let n = 0;
  for (const t of Object.keys(SESSIONS)) {
    if (t !== keepToken && SESSIONS[t].username === username) { delete SESSIONS[t]; n++; }
  }
  if (n) persistSessions();
  return n;
}

// ============================================================
// 登录限流
// ============================================================
function bucket(key) {
  let b = rateBuckets.get(key);
  if (!b) { b = { fails: [], lockedUntil: 0 }; rateBuckets.set(key, b); }
  return b;
}
function pruneBucket(b) {
  const cut = Date.now() - LOGIN_WINDOW_MS;
  b.fails = b.fails.filter(t => t > cut);
}
function rateCheck(key, maxFails) {
  if (!key) return { locked: false };
  const limit = maxFails || LOGIN_MAX_FAILS;
  const b = bucket(key);
  pruneBucket(b);
  if (b.lockedUntil > Date.now()) {
    return { locked: true, retryAfterSec: Math.ceil((b.lockedUntil - Date.now()) / 1000) };
  }
  if (b.fails.length >= limit) {
    b.lockedUntil = Date.now() + LOGIN_LOCK_MS;
    return { locked: true, retryAfterSec: Math.ceil(LOGIN_LOCK_MS / 1000) };
  }
  return { locked: false };
}
function rateFail(key) { if (!key) return; const b = bucket(key); pruneBucket(b); b.fails.push(Date.now()); }
function rateClear(key) { if (key) rateBuckets.delete(key); }

// 对外暴露的用户字段（绝不含 pwdHash）
// ============================================================
// 邮箱：注册 / 登录 / 找回密码
// ------------------------------------------------------------
// 做出口生意的人，账号天然是邮箱：平台注册、收款商、货代全靠邮箱。
// 三条硬规则：
//   ① 邮箱统一小写去空格后比对（大小写不算错误），存储也用小写；
//   ② 邮箱本身就是账号名（username = email），老账号继续用原账号名登录，
//      两条路并存，不强制迁移、不会把已有用户锁在门外；
//   ③ 找回密码不假设一定有邮件服务。没有发信能力时，6 位重置码写到本机，
//      由平台负责人在管理台看到并转达 —— 绝不在接口响应里把码返回给调用方，
//      否则任何人输入别人的邮箱就能改别人的密码。
// ============================================================
const EMAIL_RE = /^[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$/;
const RESET_TTL_MS = Math.max(5, Number(process.env.RESET_TTL_MINUTES || 30)) * 60000;
const RESET_MAX_TRIES = 10;

function normalizeEmail(v) {
  const s = String(v == null ? '' : v).trim().toLowerCase();
  if (!s || s.length > 254) return '';
  if (!EMAIL_RE.test(s)) return '';
  return s;
}

function loadResets() {
  // 重置码表损坏时不能当成"没有请求"放过去 —— 硬失败，避免异常路径被忽略
  const arr = store.load('password_resets.json', [], { throwOnCorrupt: true });
  return Array.isArray(arr) ? arr : [];
}
function saveResets(list) { store.save('password_resets.json', list); }
function resetCodeHash(code) {
  return crypto.createHash('sha256').update('opc-reset:' + String(code)).digest('hex');
}

function findUserByIdentifier(users, id) {
  const raw = String(id == null ? '' : id).trim();
  if (!raw) return null;
  const low = raw.toLowerCase();
  const asEmail = normalizeEmail(raw);
  return users.find(u =>
    String(u.username || '').toLowerCase() === low ||
    (u.email && String(u.email).toLowerCase() === low) ||
    (asEmail && u.email && u.email === asEmail)
  ) || null;
}

/**
 * 申请找回密码。
 * 不暴露「这个邮箱有没有注册」：存在的与不存在的返回同一句话。
 * 也不返回重置码本身 —— 码只落本机，由平台负责人转达。
 */
function requestPasswordReset(input) {
  const email = normalizeEmail(input && (input.email || input.username));
  if (!email) return { ok: false, code: 'INVALID', msg: '请填写正确的邮箱地址' };

  const generic = {
    ok: true, requested: true, delivered: false, mailService: 'none',
    note: '如果这个邮箱已经注册，系统会生成一个 6 位重置码。请联系平台负责人，把邮箱报给他，他会把码给你；拿到码后回到这里设置新密码。',
    expiresInMinutes: Math.round(RESET_TTL_MS / 60000)
  };

  const users = loadUsers();
  const u = findUserByIdentifier(users, email);
  if (!u) return generic;   // 不泄露是否存在

  const code = String(crypto.randomInt(0, 1000000)).padStart(6, '0');
  const list = loadResets().filter(r => r.username !== u.username);   // 每个账号只保留最新一条
  list.push({
    username: u.username,
    email: u.email || '',
    code,                                  // 仅本机、仅平台负责人可见（用于转达）
    codeHash: resetCodeHash(code),         // 校验用
    createdAt: new Date().toISOString(),
    expiresAt: Date.now() + RESET_TTL_MS,
    tries: 0, used: false
  });
  saveResets(list);
  return generic;
}

/** 用重置码设置新密码；成功后吊销该账号全部会话（旧登录一律失效） */
async function resetPassword(input) {
  const email = normalizeEmail(input && (input.email || input.username));
  const code = String((input && input.code) || '').trim();
  const newPassword = (input && input.newPassword) || '';

  if (!email) return { ok: false, code: 'INVALID', msg: '请填写邮箱' };
  if (!/^\d{6}$/.test(code)) return { ok: false, code: 'INVALID', msg: '重置码是 6 位数字' };
  if (!newPassword) return { ok: false, code: 'INVALID', msg: '请填写新密码' };
  if (String(newPassword).length < 6) return { ok: false, code: 'WEAK_PASSWORD', msg: '新密码至少 6 位' };
  if (String(newPassword).length > 200) return { ok: false, code: 'INVALID', msg: '密码过长' };

  const users = loadUsers();
  const u = findUserByIdentifier(users, email);
  // 账号不存在与码不对给同一句话，避免拿找回接口探测账号
  const BAD = { ok: false, code: 'INVALID', msg: '邮箱或重置码不正确' };
  if (!u) return BAD;

  const list = loadResets();
  const rec = list.find(r => r.username === u.username && !r.used);
  if (!rec) return { ok: false, code: 'INVALID', msg: '没有待用的重置码，请重新申请' };
  if (!(rec.expiresAt > Date.now())) return { ok: false, code: 'EXPIRED', msg: '重置码已经过期，请重新申请' };
  if ((rec.tries || 0) >= RESET_MAX_TRIES) {
    return { ok: false, code: 'RATE_LIMITED', msg: '重置码试错次数太多，请重新申请' };
  }
  if (rec.codeHash !== resetCodeHash(code)) {
    rec.tries = (rec.tries || 0) + 1;
    saveResets(list);
    return BAD;
  }

  u.pwdHash = await hashPassword(newPassword);
  u.passwordChangedAt = new Date().toISOString();
  saveUsers(users);
  rec.used = true;
  rec.usedAt = new Date().toISOString();
  saveResets(list);
  revokeUserSessions(u.username);
  return { ok: true, username: u.username, msg: '密码已经重设，请用新密码登录' };
}

/** 平台负责人视角：当前还没用掉的重置请求（含要转达的 6 位码） */
function listPasswordResets() {
  const now = Date.now();
  const rows = loadResets()
    .filter(r => !r.used && r.expiresAt > now)
    .map(r => ({
      username: r.username, email: r.email || '',
      code: r.code, createdAt: r.createdAt,
      expiresAt: new Date(r.expiresAt).toISOString(),
      minutesLeft: Math.max(0, Math.round((r.expiresAt - now) / 60000)),
      tries: r.tries || 0
    }));
  return { ok: true, count: rows.length, resets: rows };
}

/** 清掉某账号还没用掉的重置码（负责人直接重置后，旧码必须作废） */
function clearResetsFor(username) {
  const list = loadResets();
  const keep = list.filter(r => r.username !== username || r.used);
  const removed = list.length - keep.length;
  if (removed > 0) saveResets(keep);
  return removed;
}

/**
 * 平台负责人直接重置某个账号的密码。
 * 本阶段不接邮件服务，「用户收到邮件点链接」这条路走不通；
 * 现实可用的通路就是负责人当面/微信把临时口令交给对方。
 *
 * 安全约定（缺一不可）：
 *   ① 只有超管会话能调用；
 *   ② 不填 newPassword 时生成 24 位临时口令，且只在本次响应返回一次，不落明文、不进审计链；
 *   ③ 重置后吊销该账号全部会话（对方旧登录立刻失效）；
 *   ④ 清掉该账号未使用的重置码（避免旧码还能改一次）；
 *   ⑤ 标记 mustChangePassword，对方登录后界面会持续提醒改密。
 */
async function adminResetPassword(token, input) {
  const sa = requireSuperAdmin(token);
  if (!sa.ok) return { ok: false, code: sa.code, msg: sa.msg };

  const raw = String((input && (input.username || input.email)) || '').trim();
  if (!raw) return { ok: false, code: 'INVALID', msg: '请填写要重置的账号或邮箱' };

  const users = loadUsers();
  const u = findUserByIdentifier(users, raw);
  if (!u) return { ok: false, code: 'NOT_FOUND', msg: '没有这个账号：' + raw };

  const provided = (input && typeof input.newPassword === 'string' && input.newPassword) ? input.newPassword : '';
  const pwd = provided || generateStrongPassword();
  if (String(pwd).length < 6) return { ok: false, code: 'WEAK_PASSWORD', msg: '新密码至少 6 位' };
  if (String(pwd).length > 200) return { ok: false, code: 'INVALID', msg: '密码过长' };

  u.pwdHash = await hashPassword(pwd);
  u.passwordChangedAt = new Date().toISOString();
  u.passwordChangedBy = sa.session.username;
  u.mustChangePassword = true;
  saveUsers(users);

  const clearedResets = clearResetsFor(u.username);
  const revoked = revokeUserSessions(u.username);

  return {
    ok: true,
    username: u.username,
    email: u.email || '',
    role: u.role,
    // 手填的密码不回显（人家自己知道）；系统生成的只显示这一次
    temporaryPassword: provided ? null : pwd,
    generated: !provided,
    revokedSessions: revoked,
    clearedResets,
    mustChangePassword: true,
    note: provided
      ? '已按你填写的密码重置，对方所有已登录设备已下线。'
      : '这是系统生成的临时密码，只显示这一次，请立刻转给对方；对方登录后请提醒改成自己的密码。'
  };
}

/** 给账号补/改邮箱（老账号过渡用；邮箱唯一） */
function setUserEmail(username, email) {
  const em = normalizeEmail(email);
  if (!em) return { ok: false, code: 'INVALID', msg: '邮箱格式不正确' };
  const users = loadUsers();
  const u = users.find(x => x.username === username);
  if (!u) return { ok: false, code: 'NOT_FOUND', msg: '没有这个账号' };
  const dup = users.find(x => x !== u && x.email && x.email === em);
  if (dup) return { ok: false, code: 'EXISTS', msg: '这个邮箱已经被别的账号用了' };
  u.email = em;
  u.emailUpdatedAt = new Date().toISOString();
  saveUsers(users);
  return { ok: true, user: publicUser(u) };
}

function publicUser(u) {
  return {
    username: u.username, email: u.email || '', displayName: u.displayName, role: u.role,
    authorized: u.authorized, createdAt: u.createdAt,
    authorizedAt: u.authorizedAt, authorizedBy: u.authorizedBy,
    // 首次激活日期独立保存，续期不覆盖；旧账号回退到最近一次授权时间。
    activatedAt: u.activatedAt || u.authorizedAt || null,
    paymentMethod: u.paymentMethod, paymentNote: u.paymentNote,
    // 订阅期（收费模型）：授权有效期、付费金额、套餐
    expiresAt: u.expiresAt || null,
    paymentAmount: (u.paymentAmount === undefined ? null : u.paymentAmount),
    plan: (() => { try { return require('./plan-limits').canonical(u.plan || 'starter'); } catch (e) { return u.plan || 'starter'; } })(),
    extraStores: (() => { try { return require('./plan-limits').clampExtraStores(u.extraStores); } catch (e) { return Math.max(0, Math.floor(Number(u.extraStores) || 0)); } })(),
    extraTextPacks: (() => { try { return require('./plan-limits').clampPack(u.extraTextPacks); } catch (e) { return Math.max(0, Math.floor(Number(u.extraTextPacks) || 0)); } })(),
    extraImagePacks: (() => { try { return require('./plan-limits').clampPack(u.extraImagePacks); } catch (e) { return Math.max(0, Math.floor(Number(u.extraImagePacks) || 0)); } })(),
    // 是否用的还是别人给的临时密码（负责人重置后置位，本人改密后清除）
    mustChangePassword: !!u.mustChangePassword,
    authProvider: u.authProvider || 'local', shopifyShop: u.shopifyShop || null,
    emailVerified: !!u.emailVerified,
    emailVerifiedAt: u.emailVerifiedAt || null,
    mfaEnabled: !!u.mfaEnabled,
    // 实时派生的状态：已过期 / 即将到期
    expired: isExpired(u),
    daysLeft: daysLeft(u)
  };
}

// 订阅到期判断（到期即失效，等价于"未激活"）
function isExpired(u) {
  if (!u || !u.authorized) return false;
  if (!u.expiresAt) return false;                 // 未设有效期 = 永久授权
  return new Date(u.expiresAt).getTime() <= Date.now();
}
function daysLeft(u) {
  if (!u || !u.expiresAt) return null;
  const ms = new Date(u.expiresAt).getTime() - Date.now();
  return Math.ceil(ms / 86400000);
}

// ============================================================
// 注册（终端用户自助，或管理员代建）
// ============================================================
async function registerUser({ username, email, password, displayName }) {
  const em = normalizeEmail(email);
  if (email && !em) return { ok: false, code: 'INVALID', msg: '邮箱格式不正确' };
  let uname = String(username || '').trim();

  // 邮箱优先：填了邮箱就把邮箱当账号名，用户只需记住一个东西
  if (em && !uname) uname = em;
  if (!uname) return { ok: false, code: 'INVALID', msg: '请填写邮箱' };
  if (!email && uname.indexOf('@') >= 0) return { ok: false, code: 'INVALID', msg: '邮箱格式不正确' };
  if (!password) return { ok: false, code: 'INVALID', msg: '请填写密码' };
  if (String(password).length < 6) return { ok: false, code: 'WEAK_PASSWORD', msg: '密码至少 6 位' };
  if (String(password).length > 200) return { ok: false, code: 'INVALID', msg: '密码过长' };
  if (uname.length < 3) return { ok: false, code: 'INVALID', msg: '邮箱或账号至少 3 个字符' };

  // 哈希期间别的请求可能已经保存了新账号；读取、判重和写入之间不能再 await。
  const pwdHash = await hashPassword(password);
  const users = loadUsers();
  const low = uname.toLowerCase();
  if (users.find(u => String(u.username || '').toLowerCase() === low)) {
    return { ok: false, code: 'EXISTS', msg: '这个邮箱或账号已经注册过了，直接登录即可' };
  }
  if (em && users.find(u => String(u.email || '').toLowerCase() === em)) {
    return { ok: false, code: 'EXISTS', msg: '这个邮箱已经注册过了，直接登录即可' };
  }

  const u = {
    username: uname, email: em || '',
    displayName: displayName || (em ? em.split('@')[0] : uname),
    role: 'user', pwdHash, authorized: false,
    createdAt: new Date().toISOString(), paymentMethod: '', paymentNote: ''
  };
  users.push(u); saveUsers(users);
  return { ok: true, user: publicUser(u) };
}

// ============================================================
// 修改本人登录密码（含超级管理员）—— 补齐此前「系统内没有修改密码功能」的缺口
// 安全要求：必须验证旧密码；新密码不落日志、不进哈希链（exec.digest 已脱敏）；
//           改密后吊销该账号其它会话，只保留当前会话。
// ============================================================
async function changePassword(token, { oldPassword, newPassword }) {
  const chk = requireSession(token);
  if (!chk.ok) return { ok: false, code: chk.code, msg: chk.msg };
  if (typeof oldPassword !== 'string' || typeof newPassword !== 'string')
    return { ok: false, code: 'INVALID', msg: '当前密码与新密码必填' };
  if (newPassword.length < 6 || newPassword.length > 200)
    return { ok: false, code: 'WEAK_PASSWORD', msg: '新密码需 6–200 位' };
  if (oldPassword === newPassword)
    return { ok: false, code: 'SAME_PASSWORD', msg: '新密码不能与当前密码相同' };
  const oldOk = await verifyPassword(oldPassword, chk.user.pwdHash);
  if (!oldOk) return { ok: false, code: 'BAD_OLD_PASSWORD', msg: '当前密码不正确' };
  const users = loadUsers();
  const u = users.find(x => x.username === chk.user.username);
  if (!u) return { ok: false, code: 'NO_SESSION', msg: '账号不存在' };
  u.pwdHash = await hashPassword(newPassword);
  u.pwdChangedAt = new Date().toISOString();
  u.mustChangePassword = false;   // 本人已自行改密，临时密码标记清除
  saveUsers(users);
  const revoked = revokeOtherSessions(u.username, token);
  return { ok: true, username: u.username, pwdChangedAt: u.pwdChangedAt, revokedSessions: revoked };
}

// ============================================================
// 登录（受授权门控 + 限流）
// ============================================================
async function login(creds, clientKey, opts) {
  opts = opts || {};
  creds = creds || {};
  // 邮箱与老账号名都接受：填什么就用什么去找人（大小写不敏感）
  const identifier = String(creds.email || creds.username || '').trim();
  const password = creds.password;
  const uKey = 'u:' + identifier.toLowerCase();
  const iKey = clientKey ? 'ip:' + String(clientKey) : null;

  for (const k of [uKey, iKey]) {
    const rc = rateCheck(k, k === iKey ? LOGIN_MAX_FAILS_IP : LOGIN_MAX_FAILS);
    if (rc.locked) {
      const mins = Math.max(1, Math.ceil(rc.retryAfterSec / 60));
      return { ok: false, code: 'RATE_LIMITED', msg: '登录尝试过于频繁，请 ' + mins + ' 分钟后再试', retryAfterSec: rc.retryAfterSec };
    }
  }

  const users = loadUsers();
  const u = findUserByIdentifier(users, identifier);
  // 账号不存在时也跑一次等价哈希，避免用耗时差异枚举账号
  const passOk = u ? await verifyPassword(password, u.pwdHash) : await verifyPassword(password, ensureDummyHash());
  if (!u || !passOk || u.ssoManaged || u.authProvider === 'sso' || u.authProvider === 'supabase') {
    rateFail(uKey); rateFail(iKey);
    return { ok: false, code: 'AUTH', msg: '账号或密码错误' };
  }
  rateClear(uKey); rateClear(iKey);

  // 公网模式下可要求邮箱已验证；本地模式默认不拦，避免把单机用户锁在门外。
  if (opts.requireEmailVerified && u.email && !u.emailVerified) {
    return { ok: false, code: 'EMAIL_NOT_VERIFIED', msg: '邮箱还没有验证：请先到邮箱收 6 位验证码并完成验证', email: u.email };
  }

  return afterCredentialCheck(u, opts);
}

function afterCredentialCheck(u, opts) {
  opts = opts || {};
  // 付费/授权门控：普通登录必须已授权且未过期；freeLogin 允许未付费账号拿到「只读探索」会话。
  const paid = !!u.authorized && !isExpired(u);
  if (!paid && !opts.allowFree) {
    if (!u.authorized) return { ok: false, code: 'NOT_AUTHORIZED', msg: '该账号尚未激活：请查看当前套餐并联系平台负责人开通，或等待平台审核', user: publicUser(u) };
    return { ok: false, code: 'EXPIRED', msg: '订阅已到期，请续费后由管理员续期', user: publicUser(u) };
  }

  // 已开启二次验证：先发一次性挑战，验过动态码才建会话。
  const cfg = security.config();
  if (u.role === 'superadmin' && cfg.admin2faRequired && !u.mfaEnabled) {
    return issueSession(u, paid, { mfaSetup: true });
  }
  if (u.mfaEnabled && u.mfaSecret) {
    const mfaToken = security.createMfaChallenge(u.username);
    return {
      ok: false, code: 'MFA_REQUIRED', mfaToken,
      msg: '这个账号已开启二次验证，请输入手机验证器上的 6 位动态码',
      user: { username: u.username }
    };
  }
  return issueSession(u, paid);
}

// ============================================================
// Supabase 账号映射：身份由 Supabase 管，角色/套餐/授权仍由平台管
// ============================================================
function findLocalByEmail(users, em) {
  const hits = users.filter(x => String(x.email || '').toLowerCase() === em || String(x.username || '').toLowerCase() === em);
  if (hits.length > 1) return { error: 'ACCOUNT_CONFLICT' };
  return { user: hits[0] || null };
}

function bindSupabaseUser(input) {
  const o = input || {};
  const su = o.supabaseUser || {};
  const id = String(su.id || '').trim();
  const em = normalizeEmail(su.email);
  if (!id || !em) return { ok: false, code: 'INVALID', msg: '账号服务返回的用户信息不完整' };
  // A callback or a provider session alone is not proof of mailbox confirmation.
  const stamp = su.email_confirmed_at ?? (!su.phone && su.confirmed_at);
  const verified = typeof stamp === 'string' && Number.isFinite(Date.parse(stamp));
  if (!verified && !o.registration) {
    return { ok: false, code: 'EMAIL_NOT_VERIFIED', msg: '请先打开邮箱中的确认链接，再登录。' };
  }
  const users = loadUsers();
  let u = users.find(x => String(x.supabaseUserId || '') === id) || null;
  const hit = findLocalByEmail(users, em);
  const bootstrap = normalizeEmail(process.env.OPC_BOOTSTRAP_ADMIN_EMAIL || '');
  // Never mutate or disclose a prior profile on an unverified registration.
  // A verified login / callback will reconcile the real identity and plan.
  if (!verified && (u || bootstrap === em || hit.user || hit.error)) {
    return { ok: true, created: false, user: {
      username: em, email: em, role: 'user', plan: 'starter', authorized: false, emailVerified: false
    } };
  }
  if (hit.error || (u && hit.user && u !== hit.user)) {
    return { ok: false, code: 'ACCOUNT_CONFLICT', msg: '同一邮箱存在多个旧账号，请联系平台负责人处理' };
  }
  if (!u) u = hit.user;
  if (u && (u.ssoManaged || u.authProvider === 'sso')) {
    return { ok: false, code: 'ACCOUNT_CONFLICT', msg: '此邮箱有门户历史记录，不能用于自动绑定。请联系 GLOBAL 负责人核对独立账号。' };
  }
  // 防止直接通过上游创建未经邀请的本地账号；已绑定的 GLOBAL 账号继续可用。
  const mail = require('./supabase-auth');
  if ((!u || !u.supabaseUserId) && !mail.inTeam(em)) return mail.teamOnly();
  if (u && u.supabaseUserId && String(u.supabaseUserId) !== id) {
    return { ok: false, code: 'ACCOUNT_CONFLICT', msg: '该邮箱已经绑定其他登录身份，请联系平台负责人' };
  }
  let created = false;
  if (!u) {
    const isBootstrap = !!(verified && bootstrap && em === bootstrap);
    u = {
      username: em, email: em,
      displayName: String(o.displayName || (su.user_metadata && su.user_metadata.display_name) || em.split('@')[0]).slice(0, 80),
      role: isBootstrap ? 'superadmin' : 'user',
      authorized: isBootstrap,
      plan: isBootstrap ? 'platform-owner' : 'starter',
      authProvider: 'supabase', supabaseUserId: id,
      createdAt: new Date().toISOString(), paymentMethod: '', paymentNote: ''
    };
    users.push(u);
    created = true;
  } else {
    if (u.email && normalizeEmail(u.email) !== em) {
      return { ok: false, code: 'ACCOUNT_CONFLICT', msg: '账号邮箱不匹配，请联系平台负责人核对。' };
    }
    if (!u.supabaseUserId && u.username) revokeUserSessions(u.username);
    if (!u.email) u.email = em;
    if (!u.username) u.username = em;
    if (!u.displayName && o.displayName) u.displayName = String(o.displayName).slice(0, 80);
    u.authProvider = 'supabase';
    u.supabaseUserId = id;
    try { u.plan = require('./plan-limits').canonical(u.plan || 'starter'); } catch (e) { /* ignore */ }
  }
  if (verified) {
    u.emailVerified = true;
    if (!u.emailVerifiedAt) u.emailVerifiedAt = new Date().toISOString();
  }
  // Explicit deployer-configured bootstrap admin: only a verified mailbox can promote.
  if (verified && bootstrap && em === bootstrap) {
    if (!u.displayName) u.displayName = String(o.displayName || em.split('@')[0]).slice(0, 80);
    u.role = 'superadmin';
    u.authorized = true;
    const now = new Date().toISOString();
    u.authorizedAt = u.authorizedAt || now;
    u.activatedAt = u.activatedAt || u.authorizedAt;
    u.authorizedBy = u.authorizedBy || 'supabase-bootstrap';
    u.plan = 'platform-owner';
    u.expiresAt = null;
  }
  saveUsers(users);
  return { ok: true, user: u, created };
}

async function completeSupabaseLogin(input) {
  const o = input || {};
  const bound = bindSupabaseUser({ supabaseUser: o.supabaseUser, displayName: o.displayName });
  if (!bound.ok) return bound;
  return afterCredentialCheck(bound.user, { allowFree: o.allowFree === true });
}

function shopifyOwnerFor(shop) {
  const host = String(shop || '').trim().toLowerCase();
  if (!/^[a-z0-9][a-z0-9-]*\.myshopify\.com$/.test(host)) {
    const e = new Error('invalid shop domain'); e.code = 'INVALID_SHOP_DOMAIN'; throw e;
  }
  const sub = host.replace(/\.myshopify\.com$/, '');
  return 'shopify+' + sub + '@shops.guixinkeji.cn';
}
function forgetShopifyShop(shop) {
  const owner = shopifyOwnerFor(shop);
  const users = store.load('users.json', [], { throwOnCorrupt: true });
  const kept = users.filter(u => !(u.username === owner && u.authProvider === 'shopify' && u.shopifyShop === shop));
  revokeUserSessions(owner);
  if (users.length !== kept.length) store.save('users.json', kept, { redaction: true });
  return owner;
}
function ensureShopifySession(shop, shopifyUser = '') {
  const host = String(shop || '').trim().toLowerCase();
  const owner = shopifyOwnerFor(host);
  const users = loadUsers();
  let u = users.find(x => String(x.username || '').toLowerCase() === owner);
  if (!u) {
    u = {
      username: owner, email: owner,
      displayName: 'Shopify ' + host.replace(/\.myshopify\.com$/, ''),
      role: 'user', pwdHash: hashPasswordSync(crypto.randomBytes(24).toString('hex')),
      authorized: true, plan: 'flagship', authProvider: 'shopify', shopifyShop: host,
      emailVerified: true, createdAt: new Date().toISOString(), paymentMethod: 'shopify-billing', paymentNote: 'Shopify App Home install'
    };
    users.push(u); saveUsers(users);
  } else {
    let dirty = false;
    if (u.role !== 'user') { u.role = 'user'; dirty = true; }
    if (!u.authorized) { u.authorized = true; dirty = true; }
    if (u.plan !== 'flagship') { u.plan = 'flagship'; dirty = true; }
    if (u.authProvider !== 'shopify') { u.authProvider = 'shopify'; dirty = true; }
    if (u.shopifyShop !== host) { u.shopifyShop = host; dirty = true; }
    if (!u.emailVerified) { u.emailVerified = true; dirty = true; }
    if (dirty) saveUsers(users);
  }
  const issued = issueSession(u, true, { authProvider: 'shopify', shopifyShop: host, shopifyUser, dataRole: 'owner' });
  return Object.assign({}, issued, { owner, shop: host });
}
function issueSession(u, paid, extra) {
  const now = Date.now();
  const token = crypto.randomBytes(24).toString('hex');
  loadSessions();
  SESSIONS[token] = {
    username: u.username, role: u.role, authorized: paid, tier: paid ? 'paid' : 'free',
    authProvider: u.authProvider || 'local',
    createdAt: now,
    expiresAt: Math.min(now + SESSION_TTL_MS, now + SESSION_ABSOLUTE_MS),
    absoluteExpiresAt: now + SESSION_ABSOLUTE_MS,
    lastSeenAt: now,
    ...(extra || {})
  };
  persistSessions();
  const cfg = security.config();
  return {
    ok: true, token, user: publicUser(u), tier: paid ? 'paid' : 'free', sso: !!((extra||{}).ssoEmail),
    mustChangePassword: !!u.mustChangePassword,
    expiresAt: SESSIONS[token].expiresAt,
    ...(extra && extra.mfaSetup ? { mfa_setup_required: true, msg: '管理员二次验证未开启：当前会话只能完成 MFA 绑定，不能使用业务功能' } : {}),
    ...(paid ? {} : { msg: '免费探索会话：可诊断 / 试算 / 看清单 / 提线索；保存业务数据需激活' })
  };
}

// 二次验证第二步：挑战令牌 + 动态码/恢复码 → 会话
function completeMfa(mfaToken, code) {
  const rec = security.peekMfaChallenge(mfaToken);
  if (!rec) return { ok: false, code: 'MFA_EXPIRED', msg: '验证已过期，请重新登录' };
  const u = loadUsers().find(x => x.username === rec.username);
  if (!u || !u.mfaEnabled || !u.mfaSecret) {
    security.consumeMfaChallenge(mfaToken);
    return { ok: false, code: 'MFA_NOT_ENABLED', msg: '该账号没有开启二次验证，请重新登录' };
  }
  const c = String(code || '').trim();
  let ok = security.verifyTotp(u.mfaSecret, c);
  if (!ok) {
    const idx = security.verifyRecoveryCode(u.mfaRecoveryCodes || [], c);
    if (idx >= 0) {
      const users = loadUsers();
      const target = users.find(x => x.username === u.username);
      target.mfaRecoveryCodes = (target.mfaRecoveryCodes || []).filter((_, i) => i !== idx);
      target.mfaRecoveryCodesUsed = (target.mfaRecoveryCodesUsed || 0) + 1;
      saveUsers(users);
      ok = true;
    }
  }
  if (!ok) {
    security.mfaChallengeFail(mfaToken);
    return { ok: false, code: 'MFA_INVALID', msg: '动态码不对；若手机丢了，请用一枚恢复码' };
  }
  security.consumeMfaChallenge(mfaToken);
  const paid = !!u.authorized && !isExpired(u);
  return issueSession(u, paid);
}

function mfaStatus(token) {
  const chk = requireSuperAdmin(token);
  if (!chk.ok) return chk;
  const u = loadUsers().find(x => x.username === chk.session.username);
  return {
    ok: true, enabled: !!u.mfaEnabled, enabledAt: u.mfaEnabledAt || null,
    recoveryCodesLeft: (u.mfaRecoveryCodes || []).length,
    required: security.config().admin2faRequired
  };
}

const MFA_PENDING = new Map();
function beginMfaSetup(token) {
  const chk = requireSuperAdmin(token);
  if (!chk.ok) return chk;
  const secret = security.generateTotpSecret();
  MFA_PENDING.set(chk.session.username, { secret, expiresAt: Date.now() + 10 * 60 * 1000 });
  return {
    ok: true, secret,
    otpauth: security.otpauthUri(secret, chk.session.username, '外贸系统'),
    note: '用手机验证器（Google Authenticator / Microsoft Authenticator / 1Password 等）手动输入这串密钥，或导入 otpauth 链接。绑定前不会生效。'
  };
}
function enableMfa(token, code) {
  const chk = requireSuperAdmin(token);
  if (!chk.ok) return chk;
  const pend = MFA_PENDING.get(chk.session.username);
  if (!pend || pend.expiresAt <= Date.now()) return { ok: false, code: 'MFA_SETUP_EXPIRED', msg: '绑定已过期，请重新生成密钥' };
  if (!security.verifyTotp(pend.secret, code, 1)) return { ok: false, code: 'MFA_INVALID', msg: '动态码不对，确认手机时间准确后重试' };
  const users = loadUsers();
  const u = users.find(x => x.username === chk.session.username);
  const rec = security.generateRecoveryCodes(8);
  u.mfaEnabled = true;
  u.mfaSecret = pend.secret;
  u.mfaEnabledAt = new Date().toISOString();
  u.mfaRecoveryCodes = rec.hashes;
  u.mfaRecoveryCodesUsed = 0;
  saveUsers(users);
  MFA_PENDING.delete(chk.session.username);
  if (SESSIONS[token]) { SESSIONS[token].mfaSetup = false; persistSessions(); }
  // 开启二次验证后吊销该账号其它设备会话，避免旧设备绕过新安全设置继续用。
  const revoked = revokeOtherSessions(chk.session.username, token);
  return { ok: true, enabled: true, recoveryCodes: rec.plain, revokedSessions: revoked, note: '恢复码只显示这一次，请打印或抄到离线处保存。' };
}
function disableMfa(token, { password, code }) {
  const chk = requireSuperAdmin(token);
  if (!chk.ok) return chk;
  const users = loadUsers();
  const u = users.find(x => x.username === chk.session.username);
  return verifyPassword(password, u.pwdHash).then(okPwd => {
    if (!okPwd) return { ok: false, code: 'BAD_OLD_PASSWORD', msg: '当前密码不正确' };
    const c = String(code || '').trim();
    const ok = security.verifyTotp(u.mfaSecret, c) || security.verifyRecoveryCode(u.mfaRecoveryCodes || [], c) >= 0;
    if (!ok) return { ok: false, code: 'MFA_INVALID', msg: '动态码或恢复码不对' };
    u.mfaEnabled = false;
    u.mfaSecret = '';
    u.mfaRecoveryCodes = [];
    u.mfaEnabledAt = null;
    saveUsers(users);
    return { ok: true, enabled: false };
  });
}

// 免费探索登录：账号密码正确但未付费/已过期时，发给只读探索会话。
// 注意：不绕过密码校验、不绕过限流；只是把「未付费」从拒绝改为受限放行。
async function freeLogin(creds, clientKey) {
  return login(creds, clientKey, { allowFree: true });
}

// ============================================================
// 令牌校验
// ============================================================
function authenticateToken(token) {
  if (!token) return null;
  loadSessions();
  const s = SESSIONS[token];
  if (!s) return null;
  const now = Date.now();
  if (!(s.expiresAt > now)) {
    delete SESSIONS[token];
    persistSessions();
    return null;
  }
  // 滑动续期（不超过绝对上限）—— 桌面端长时间挂着不会被莫名踢下线
  const renewed = Math.min(now + SESSION_TTL_MS, s.absoluteExpiresAt);
  if (renewed !== s.expiresAt) { s.expiresAt = renewed; s.lastSeenAt = now; schedulePersist(); }
  return { username: s.username, role: s.role, authorized: s.authorized, tier: s.tier || (s.authorized ? 'paid' : 'free'), expiresAt: s.expiresAt, authProvider: s.authProvider || 'local', ssoEmail: s.ssoEmail || '', shopifyShop: s.shopifyShop || '', shopifyUser: s.shopifyUser || '', dataOwner: s.dataOwner || s.ssoEmail || s.username, dataRole: s.dataRole || (s.role === 'superadmin' ? 'admin' : 'owner'), mfaSetup: !!s.mfaSetup };
}
function requireSuperAdmin(token) {
  const s = authenticateToken(token);
  if (!s) return { ok: false, code: 'NO_SESSION', msg: '未登录或会话失效' };
  if (s.role !== 'superadmin') return { ok: false, code: 'FORBIDDEN', msg: '需要超级管理员权限' };
  return { ok: true, session: s };
}

// 任意已登录且已授权的用户会话（运营中台读写用）
function requireSession(token) {
  const s = authenticateToken(token);
  if (!s) return { ok: false, code: 'NO_SESSION', msg: '未登录或会话失效' };
  if (!s.authorized) return { ok: false, code: 'NOT_AUTHORIZED', msg: '账号未激活' };
  // 订阅到期 → 会话立即失效（授权是收费门控，过期即不得使用）
  const u = loadUsers().find(x => x.username === s.username);
  if (!u) return { ok: false, code: 'NO_SESSION', msg: '账号不存在' };
  // 统一账号会话的授权来自门户勾选（checkSsoEntitlement 每 60 秒复查），
  // 不看本地 users.json 的 authorized，避免两套付费状态打架。
  if (!s.ssoEmail) {
    if (!u.authorized) return { ok: false, code: 'NOT_AUTHORIZED', msg: '账号未激活' };
    if (isExpired(u)) return { ok: false, code: 'EXPIRED', msg: '订阅已到期，请续费' };
  }
  return { ok: true, session: s, user: u };
}

// 任意有效会话（免费探索 / 已付费都算），tier 以用户当前真实状态重算：
// 免费账号在平台主激活后，无需重新登录即可升级为 paid 权限。
function requireAnySession(token) {
  const s = authenticateToken(token);
  if (!s) return { ok: false, code: 'NO_SESSION', msg: '未登录或会话失效' };
  const u = loadUsers().find(x => x.username === s.username);
  if (!u) return { ok: false, code: 'NO_SESSION', msg: '账号不存在' };
  if (s.ssoEmail) {
    return { ok: true, session: Object.assign({}, s, { tier: 'paid', authorized: true }), user: u };
  }
  // 付费 / 遗留会话：保持原不变量——取消授权或到期立即失效，绝不被免费层兜住。
  if (s.tier !== 'free') {
    if (!u.authorized) return { ok: false, code: 'NOT_AUTHORIZED', msg: '账号未激活' };
    if (isExpired(u)) return { ok: false, code: 'EXPIRED', msg: '订阅已到期，请续费' };
    return { ok: true, session: Object.assign({}, s, { tier: 'paid', authorized: true }), user: u };
  }
  // 免费会话：tier 以用户当前真实状态重算，激活后同一令牌自动升级。
  const tier = (u.authorized && !isExpired(u)) ? 'paid' : 'free';
  return { ok: true, session: Object.assign({}, s, { tier, authorized: tier === 'paid' }), user: u };
}

// 退出登录（吊销当前令牌）
function logout(token) {
  loadSessions();
  if (!token || !SESSIONS[token]) return { ok: false, code: 'NO_SESSION', msg: '无此会话' };
  delete SESSIONS[token];
  persistSessions();
  return { ok: true };
}

// 当前会话详情（桌面端状态栏展示"会话有效期"）
function sessionInfo(token) {
  const s = authenticateToken(token);
  if (!s) return { ok: false, code: 'NO_SESSION', msg: '未登录或会话失效' };
  // tier 以用户当前真实状态重算：免费账号被激活后，同一令牌立即变 paid。
  const u = loadUsers().find(x => x.username === s.username);
  const tier = s.ssoEmail ? 'paid' : ((u && u.authorized && !isExpired(u)) ? 'paid' : 'free');
  return {
    ok: true,
    // 每次读取都返回服务端最新账号状态，避免仪表盘使用登录时的旧到期日。
    user: u ? publicUser(u) : null,
    session: {
      username: s.username, role: s.role, tier, authorized: tier === 'paid',
      // 是否仍在用别人给的临时密码：登录页刷新后靠它判断要不要继续提醒
      mustChangePassword: !!(u && u.mustChangePassword),
      sso: !!s.ssoEmail,
      mfaSetupRequired: !!s.mfaSetup,
      expiresAt: s.expiresAt,
      ttlMinutes: Math.max(0, Math.round((s.expiresAt - Date.now()) / 60000))
    }
  };
}

// 当前活跃会话（管理台可见，便于发现异常登录）
function activeSessions() {
  loadSessions();
  const now = Date.now();
  return Object.keys(SESSIONS)
    .map(t => ({ token: t.slice(0, 8) + '…', username: SESSIONS[t].username, role: SESSIONS[t].role, expiresAt: SESSIONS[t].expiresAt, idle: now - (SESSIONS[t].lastSeenAt || now) }))
    .filter(s => s.expiresAt > now)
    .sort((a, b) => a.expiresAt - b.expiresAt);
}

// ============================================================
// 用户管理（仅 Super Admin）
// ============================================================
function listUsers(token) {
  const chk = requireSuperAdmin(token);
  if (!chk.ok) return chk;
  return { ok: true, users: loadUsers().map(publicUser) };
}
async function createUser(token, { username, email, password, displayName }) {
  const chk = requireSuperAdmin(token);
  if (!chk.ok) return chk;
  // 代建账号也必须保留平台主填写的邮箱：旧实现把 email 丢掉，
  // 结果用户拿邮箱登录永远查不到账号，只能靠内部用户名，和界面承诺不一致。
  return registerUser({ username, email, password, displayName });
}
// 自然月按 UTC 顺延，月末落在目标月最后一天，不跨到下个月。
function subscriptionEnd(start, months) {
  const d = new Date(start);
  const day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + months);
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, last));
  return d.toISOString();
}
function authorizeUser(token, { username, authorized, paymentMethod, paymentNote, paymentAmount, plan, months }) {
  const chk = requireSuperAdmin(token);
  if (!chk.ok) return chk;
  const users = loadUsers();
  const u = users.find(x => x.username === username);
  if (!u) return { ok: false, code: 'NOT_FOUND', msg: '用户不存在' };
  if (u.role === 'superadmin') return { ok: false, code: 'FORBIDDEN', msg: '不能修改超级管理员授权状态' };
  const now = new Date().toISOString();
  u.authorized = !!authorized;
  u.authorizedAt = now;
  u.authorizedBy = chk.session.username;
  if (authorized && !u.activatedAt) u.activatedAt = now;
  if (paymentMethod !== undefined) u.paymentMethod = paymentMethod;
  if (paymentNote !== undefined) u.paymentNote = paymentNote;
  if (paymentAmount !== undefined && paymentAmount !== null && paymentAmount !== '') {
    const amt = Number(paymentAmount);
    if (!Number.isFinite(amt) || amt < 0) return { ok: false, code: 'INVALID', msg: 'paymentAmount 必须为非负数' };
    u.paymentAmount = amt;
  }
  if (plan !== undefined && plan !== null && plan !== '') {
    const plans = require('./plan-limits');
    if (!plans.PLAN_IDS.includes(String(plan)) || plan === 'platform-owner') return { ok: false, code: 'PLAN_INVALID', msg: '套餐不在支持清单内' };
    u.plan = plans.canonical(plan);
  }
  // 兼容旧本地模式缺省期限；独立 GLOBAL 开通时必须给出有效月数。
  if (authorized) {
    if (months !== undefined && months !== null && months !== '') {
      const m = Number(months);
      if (!Number.isSafeInteger(m) || m <= 0 || m > 1200) return { ok: false, code: 'INVALID', msg: '订阅期必须是 1–1200 的整数月' };
      u.expiresAt = subscriptionEnd(now, m);
    } else if (u.expiresAt === undefined || u.expiresAt === null) {
      u.expiresAt = null; // 永久
    }
  } else {
    u.expiresAt = null;
  }
  // 取消授权 → 吊销其所有会话（立即生效，且落盘）
  if (!u.authorized) revokeUserSessions(username);
  saveUsers(users);
  return { ok: true, user: publicUser(u) };
}

// 续期：在现有到期日基础上顺延（不丢失已付周期）
function renewUser(token, { username, months, paymentAmount, paymentMethod, paymentNote, plan }) {
  const chk = requireSuperAdmin(token);
  if (!chk.ok) return chk;
  const users = loadUsers();
  const u = users.find(x => x.username === username);
  if (!u) return { ok: false, code: 'NOT_FOUND', msg: '用户不存在' };
  if (u.role === 'superadmin') return { ok: false, code: 'FORBIDDEN', msg: '不能续期超级管理员账号' };
  const m = Number(months);
  if (!Number.isSafeInteger(m) || m <= 0 || m > 1200) return { ok: false, code: 'INVALID', msg: '订阅期必须是 1–1200 的整数月' };
  // 续期必须先有有效授权（付费才能续）
  if (!u.authorized) return { ok: false, code: 'NOT_AUTHORIZED', msg: '该账号未激活，请先授权激活' };
  const base = (u.expiresAt && !isExpired(u)) ? new Date(u.expiresAt) : new Date();
  u.expiresAt = subscriptionEnd(base, m);
  u.authorized = true;
  if (!u.activatedAt) u.activatedAt = u.authorizedAt || new Date().toISOString();
  u.authorizedAt = new Date().toISOString();
  u.authorizedBy = chk.session.username;
  if (paymentAmount !== undefined && paymentAmount !== null && paymentAmount !== '') {
    const amount = Number(paymentAmount);
    if (!Number.isFinite(amount) || amount < 0) return { ok: false, code: 'INVALID', msg: '实收金额必须为非负数' };
    u.paymentAmount = amount;
  }
  if (paymentMethod !== undefined && paymentMethod !== '') u.paymentMethod = paymentMethod;
  if (paymentNote !== undefined && paymentNote !== '') u.paymentNote = paymentNote;
  if (plan !== undefined && plan !== null && plan !== '') {
    const plans = require('./plan-limits');
    if (!plans.PLAN_IDS.includes(String(plan)) || plan === 'platform-owner') return { ok: false, code: 'PLAN_INVALID', msg: '套餐不在支持清单内' };
    u.plan = plans.canonical(plan);
  }
  saveUsers(users);
  return { ok: true, user: publicUser(u) };
}

function setExtraStores(token, { username, extraStores, extraTextPacks, extraImagePacks }) {
  const chk = requireSuperAdmin(token);
  if (!chk.ok) return chk;
  const users = loadUsers();
  const u = users.find(x => x.username === username);
  if (!u) return { ok: false, code: 'NOT_FOUND', msg: '用户不存在' };
  if (u.role === 'superadmin') return { ok: false, code: 'FORBIDDEN', msg: '不能修改超级管理员加购额度' };
  const plans = require('./plan-limits');
  const fields = [
    ['extraStores', extraStores, plans.MAX_EXTRA_STORES, '额外店铺数'],
    ['extraTextPacks', extraTextPacks, plans.MAX_EXTRA_PACKS, '文本加量包数'],
    ['extraImagePacks', extraImagePacks, plans.MAX_EXTRA_PACKS, '图片加量包数']
  ];
  for (const [key, value, max, label] of fields) {
    if (value === undefined || value === null || value === '') continue;
    const n = Number(value);
    if (!Number.isFinite(n) || n < 0 || n > max || Math.floor(n) !== n) {
      return { ok: false, code: 'INVALID', msg: label + '必须是 0–' + max + ' 的整数' };
    }
    u[key] = n;
  }
  u.extraStoresUpdatedAt = new Date().toISOString();
  u.extraStoresUpdatedBy = chk.session.username;
  saveUsers(users);
  return { ok: true, user: publicUser(u), limits: plans.limitsFor(username) };
}

// 收入概览（Super Admin）：按平台主**手工登记**的授权金额汇总。
// 反假象：系统只记录对公转账的人工确认，不碰钱、不接支付网关，也没有银行流水。
//         这里统计的是 users.json 里人工填写的 paymentAmount，必须与
//         实际收款逐笔核对；响应显式带 source / verified / note，前端同步披露。
function revenueSummary(token) {
  const chk = requireSuperAdmin(token);
  if (!chk.ok) return chk;
  const users = loadUsers().filter(u => u.role !== 'superadmin');
  const paid = users.filter(u => u.authorized);
  const expired = users.filter(u => u.authorized && isExpired(u));
  const unregistered = users.filter(u => u.paymentAmount === null || u.paymentAmount === undefined).length;
  const total = users.reduce((s, u) => s + (Number(u.paymentAmount) || 0), 0);
  const active = paid.filter(u => !isExpired(u)).reduce((s, u) => s + (Number(u.paymentAmount) || 0), 0);
  return {
    ok: true,
    source: 'manual-authorized-amount',
    verified: false,
    basis: '平台主在管理台激活/续期时手工登记的付款金额（users.json.paymentAmount）',
    note: '不是银行流水，也不是支付网关对账结果：系统不碰钱，未与收款账户核验。请按付款截图/流水号逐笔核对。',
    totalUsers: users.length,
    authorizedUsers: paid.length,
    expiredUsers: expired.length,
    pendingUsers: users.filter(u => !u.authorized).length,
    unregisteredAmountUsers: unregistered,
    totalRevenueCny: Math.round(total * 100) / 100,
    activeRevenueCny: Math.round(active * 100) / 100,
    users: users.map(publicUser)
  };
}

// ============================================================
// 平台配置（收款码/说明，Super Admin 维护）
// ============================================================
function defaultConfig() {
  return {
    paymentQrUrl: '',
    paymentNote: '请确认当前套餐并联系平台负责人开通；对公付款方式与金额以平台合同或报价为准，不向个人账户转账。',
    priceCny: null,
    periodMonths: 12,
    contactNote: '对公转账后把回单/流水号发给管理员，核对到账后开通。',
    // 备案信息：上线前必须与营业执照、ICP备案主体逐字一致。
    // 这些字段只作为站点展示与备案核对用，不参与账号权限判断。
    companyName: '江西规芯智能科技有限公司',
    icpNo: '赣ICP备2026028137号-1',
    contactEmail: 'zhugang.kevin@outlook.com',
    domain: 'guixinkeji.cn',
    // 严格变更上下文模式：开启后，关键写（授权/发布/导入）必须显式提供
    // changeContextId，否则被治理门禁阻断；关闭时由系统自动登记审计上下文。
    strictChangeContext: false
  };
}
function getConfig() {
  const raw = store.load('config.json', {});
  return Object.assign(defaultConfig(), (raw && typeof raw === 'object' && !Array.isArray(raw)) ? raw : {});
}
// 保存配置时与现有配置合并（避免只传部分字段就把其余字段清空）
function saveConfig(c) {
  const merged = Object.assign(getConfig(), (c && typeof c === 'object' && !Array.isArray(c)) ? c : {});
  store.save('config.json', merged);
  return merged;
}
function setConfig(token, { paymentQrUrl, paymentNote, priceCny, periodMonths, contactNote, strictChangeContext, companyName, icpNo, contactEmail, domain }) {
  const chk = requireSuperAdmin(token);
  if (!chk.ok) return chk;
  const cur = getConfig();
  if (paymentQrUrl !== undefined) cur.paymentQrUrl = paymentQrUrl;
  if (paymentNote !== undefined) cur.paymentNote = paymentNote;
  if (contactNote !== undefined) cur.contactNote = contactNote;
  if (strictChangeContext !== undefined) cur.strictChangeContext = !!strictChangeContext;
  if (companyName !== undefined) {
    const n = String(companyName || '').trim();
    if (n.length > 80) return { ok: false, code: 'INVALID', msg: '公司名称最长 80 个字' };
    cur.companyName = n;
  }
  if (icpNo !== undefined) {
    const n = String(icpNo || '').trim();
    if (n.length > 60) return { ok: false, code: 'INVALID', msg: '备案号最长 60 个字' };
    cur.icpNo = n;
  }
  if (contactEmail !== undefined) {
    const e = String(contactEmail || '').trim();
    if (e && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e)) return { ok: false, code: 'INVALID', msg: '联系邮箱格式不正确' };
    cur.contactEmail = e;
  }
  if (domain !== undefined) {
    const d = String(domain || '').trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '');
    if (d && !/^[a-z0-9.-]+\.[a-z]{2,}$/.test(d)) return { ok: false, code: 'INVALID', msg: '域名格式不正确，例如 example.com' };
    cur.domain = d;
  }
  if (priceCny !== undefined && priceCny !== '') {
    const p = Number(priceCny);
    if (!Number.isFinite(p) || p < 0) return { ok: false, code: 'INVALID', msg: 'priceCny 必须为非负数' };
    cur.priceCny = p;
  }
  if (periodMonths !== undefined && periodMonths !== '') {
    const m = Number(periodMonths);
    if (!Number.isFinite(m) || m <= 0) return { ok: false, code: 'INVALID', msg: 'periodMonths 必须为正数' };
    cur.periodMonths = m;
  }
  saveConfig(cur);
  return { ok: true, config: cur };
}

// ============================================================
// 邮箱验证（仅在配置了邮件网关时真实发信；不配置就不假装已发送）
// ============================================================
const EMAIL_VERIFY_FILE = 'email_verifications.json';
const EMAIL_CODE_TTL_MS = 30 * 60 * 1000;
const EMAIL_CODE_MAX_TRIES = 10;
function emailCodeHash(email, code) {
  return crypto.createHash('sha256').update('opc-email:' + String(email || '').toLowerCase() + ':' + String(code || '').trim()).digest('hex');
}
function loadEmailVerifications() { return store.load(EMAIL_VERIFY_FILE, []); }
function saveEmailVerifications(list) { store.save(EMAIL_VERIFY_FILE, list); }
function requestEmailVerification(email) {
  const em = normalizeEmail(email);
  if (!em) return Promise.resolve({ ok: false, code: 'INVALID', msg: '邮箱格式不正确' });
  const u = loadUsers().find(x => (x.email && x.email === em) || String(x.username || '').toLowerCase() === em);
  if (!u) return Promise.resolve({ ok: true, delivered: false, note: '如果这个邮箱已经注册，验证码会发到邮箱。' });
  if (u.emailVerified) return Promise.resolve({ ok: true, delivered: false, verified: true, note: '这个邮箱已经验证过了，可以直接登录。' });
  const cfg = security.config();
  if (!cfg.emailConfigured) {
    return Promise.resolve({ ok: false, code: 'EMAIL_NOT_CONFIGURED', msg: '邮件服务尚未配置，系统没有假装已发送验证码；请联系平台负责人线下核验邮箱。' });
  }
  const code = String(crypto.randomInt(0, 1000000)).padStart(6, '0');
  const list = loadEmailVerifications().filter(x => x.key !== em);
  list.push({
    key: em, username: u.username, hash: emailCodeHash(em, code),
    createdAt: new Date().toISOString(), expiresAt: new Date(Date.now() + EMAIL_CODE_TTL_MS).toISOString(), tries: 0
  });
  saveEmailVerifications(list);
  return security.sendEmail({
    to: em,
    subject: '外贸系统：验证你的邮箱',
    text: '你的验证码是 ' + code + '，30 分钟内有效。不是你本人操作就忽略这封邮件。',
    html: '<p>你的验证码是</p><p style="font-size:24px;letter-spacing:4px"><b>' + code + '</b></p><p>30 分钟内有效。不是你本人操作就忽略这封邮件。</p>'
  }).then(r => ({ ok: true, delivered: !!r.ok, message: r.ok ? '验证码已发出' : (r.msg || '邮件发送失败'), code: r.code || null }));
}
function verifyEmailCode(email, code) {
  const em = normalizeEmail(email);
  const c = String(code || '').trim();
  if (!em) return { ok: false, code: 'INVALID', msg: '请填写邮箱' };
  if (!/^\d{6}$/.test(c)) return { ok: false, code: 'INVALID', msg: '验证码是 6 位数字' };
  const list = loadEmailVerifications();
  const rec = list.find(x => x.key === em);
  if (!rec) return { ok: false, code: 'NO_CODE', msg: '没有待验证的验证码，请先点“发送验证码”' };
  if (new Date(rec.expiresAt).getTime() <= Date.now()) {
    saveEmailVerifications(list.filter(x => x !== rec));
    return { ok: false, code: 'CODE_EXPIRED', msg: '验证码已过期，请重新发送' };
  }
  rec.tries = (rec.tries || 0) + 1;
  if (rec.tries > EMAIL_CODE_MAX_TRIES) {
    saveEmailVerifications(list.filter(x => x !== rec));
    return { ok: false, code: 'CODE_LOCKED', msg: '尝试次数过多，请重新发送验证码' };
  }
  const h = emailCodeHash(em, c);
  const ok = h.length === rec.hash.length && crypto.timingSafeEqual(Buffer.from(h), Buffer.from(rec.hash));
  if (!ok) { saveEmailVerifications(list); return { ok: false, code: 'CODE_INVALID', msg: '验证码不对，请检查后重试' }; }
  const users = loadUsers();
  const u = users.find(x => x.username === rec.username);
  if (!u) { saveEmailVerifications(list.filter(x => x !== rec)); return { ok: false, code: 'NOT_FOUND', msg: '账号不存在' }; }
  u.emailVerified = true;
  u.emailVerifiedAt = new Date().toISOString();
  saveUsers(users);
  saveEmailVerifications(list.filter(x => x !== rec));
  return { ok: true, username: u.username, email: u.email, verifiedAt: u.emailVerifiedAt };
}

// 统一账号（规芯门户）票据登录：账号中心已核销本系统的开通状态，
// 这里只负责把邮箱落成本地账号并发会话，避免绕过中心的收费门控。
function teamContext(email, dataOwner, role) {
  const owner = normalizeEmail(dataOwner || email);
  const dataRole = String(role || (owner === email ? 'owner' : ''));
  if (!owner || !['viewer', 'operator', 'editor', 'owner', 'admin'].includes(dataRole)) return null;
  if (owner !== email && ['owner', 'admin'].includes(dataRole)) return null;
  return { dataOwner: owner, dataRole };
}
function ssoLogin({ email, displayName, dataOwner, role, app }) {
  const em = normalizeEmail(email);
  if (!em) return { ok: false, code: 'INVALID', msg: '统一账号缺少有效邮箱' };
  const team = teamContext(em, dataOwner, role);
  if (!team) return { ok: false, code: 'SSO_DENIED', msg: '团队归属或角色无效，请从门户重新登录' };
  const users = loadUsers();
  let u = users.find(x => String(x.email || '').toLowerCase() === em)
    || users.find(x => String(x.username || '').toLowerCase() === em);
  if (u && (u.authProvider === 'supabase' || u.supabaseUserId)) {
    return { ok: false, code: 'SSO_DENIED', msg: 'GLOBAL 账号只能在独立站登录。' };
  }
  if (u && (u.role === 'superadmin' || u.mfaEnabled)) {
    return { ok: false, code: 'MFA_REQUIRED', msg: '管理员账号请在本系统用密码 + 动态码登录' };
  }
  if (u && (!u.authorized || u.expiresAt || u.authProvider !== 'sso')) {
    // 门户勾选是唯一授权来源：SSO 进入即视为已开通；
    // 本地到期/旧授权不再参与判断，撤销由 60 秒复查负责。
    if (u.authProvider !== 'sso') {
      revokeUserSessions(u.username);
      u.pwdHash = hashPasswordSync(crypto.randomBytes(32).toString('hex'));
      u.authProvider = 'sso';
    }
    u.authorized = true;
    u.expiresAt = null;
    u.ssoManaged = true;
    saveUsers(users);
  }
  if (!u) {
    u = {
      username: em, email: em,
      displayName: String(displayName || em.split('@')[0]).slice(0, 40),
      role: 'user',
      pwdHash: hashPasswordSync(crypto.randomBytes(24).toString('hex')),
      authorized: true,
      authProvider: 'sso',
      createdAt: new Date().toISOString(),
      paymentMethod: '', paymentNote: ''
    };
    users.push(u);
    saveUsers(users);
  }
  return issueSession(u, true, { ssoEmail: em, ...team,
    [app === 'ecom' ? 'ssoChecked_ecom' : 'ssoChecked_global']: app ? Date.now() : 0 });
}

/**
 * 每个应用独立复查。仅同一会话的近期成功校验可作为暂时离线的依据。
 */
const SSO_GRACE_MS = 10 * 60 * 1000;
async function checkSsoEntitlement(token, appKey) {
  loadSessions();
  const s = token ? SESSIONS[token] : null;
  if (!s) return { ok: true }; // 交给业务鉴权返回 401，避免把过期会话误报成 403
  // 同一套应用两个域名：global=外贸系统，ecom=出海帮，按域名分别向门户复查。
  const app = appKey === 'ecom' ? 'ecom' : 'global';
  // 只有通过统一账号票据进入的会话才向门户复查授权。
  // 本地注册账号即使账号名是邮箱（注册邮箱即账号名），也不能按门户授权判定。
  const ssoEmail = (function () {
    if (s.ssoEmail) return normalizeEmail(s.ssoEmail);
    const uname = String(s.username || '');
    if (uname.indexOf('@') <= 0) return '';
    try {
      const u = findUserByIdentifier(loadUsers(), uname);
      return (u && (u.authProvider === 'sso' || u.ssoManaged)) ? normalizeEmail(u.email || uname) : '';
    } catch (e) { return ''; }
  })();
  if (!ssoEmail) return { ok: true }; // 本地账号按本地授权状态管理，不查门户。
  if (!SSO_SECRET) {
    return process.env.NODE_ENV === 'production'
      ? { ok: false, code: 'SSO_NOT_CONFIGURED', msg: '统一授权未配置，已拒绝访问，请联系管理员' }
      : { ok: true };
  }
  const checkedKey = 'ssoChecked_' + app;
  const checkedAt = s[checkedKey] || 0;
  if (Date.now() - checkedAt < ENTITLEMENT_TTL_MS) return { ok: true };
  try {
    const r = await fetch(IDENTITY_URL + '/api/sso/check', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-SSO-Secret': SSO_SECRET },
      body: JSON.stringify({ email: ssoEmail, app }),
      signal: AbortSignal.timeout(5000)
    });
    if (r.status === 400 || r.status === 403) {
      return { ok: false, code: 'SSO_CONFIG_ERROR', msg: '统一授权校验失败，已拒绝访问，请联系管理员' };
    }
    const d = await r.json().catch(() => ({}));
    if (!r.ok || !d.ok) {
      return checkedAt && Date.now() - checkedAt < SSO_GRACE_MS
        ? { ok: true, stale: true }
        : { ok: false, code: 'SSO_UNAVAILABLE', msg: '授权中心暂时不可用，请稍后再试' };
    }
    const team = d.user && teamContext(ssoEmail, d.user.dataOwner, d.user.role);
    const changed = d.user
      ? normalizeEmail(d.user.email) !== ssoEmail || !team || team.dataOwner !== s.dataOwner || team.dataRole !== (s.dataRole || 'owner')
      : !!s.dataRole || s.dataOwner !== ssoEmail;
    if (d.entitled !== true || changed) {
      delete SESSIONS[token];
      persistSessions();
      if (changed && d.entitled === true) return { ok: false, code: 'SSO_DENIED', msg: '团队权限发生变化，请从门户重新登录' };
      return { ok: false, code: 'NOT_ENTITLED', msg: '这个系统还没有对你开通，请联系管理员' };
    }
    s[checkedKey] = Date.now();
    if (app === 'global') s.ssoCheckedAt = Date.now();
    return { ok: true };
  } catch {
    return checkedAt && Date.now() - checkedAt < SSO_GRACE_MS
      ? { ok: true, stale: true }
      : { ok: false, code: 'SSO_UNAVAILABLE', msg: '授权中心暂时不可用，请稍后再试' };
  }
}

module.exports = {
  registerUser, login, freeLogin, logout, sessionInfo, activeSessions, changePassword, ssoLogin, checkSsoEntitlement,
  bindSupabaseUser, completeSupabaseLogin, shopifyOwnerFor, ensureShopifySession, forgetShopifyShop,
  normalizeEmail, findUserByIdentifier, requestPasswordReset, resetPassword,
  adminResetPassword, clearResetsFor, requestEmailVerification, verifyEmailCode,
  completeMfa, mfaStatus, beginMfaSetup, enableMfa, disableMfa, issueSession,
  listPasswordResets, setUserEmail, loadResets, RESET_TTL_MS,
  authenticateToken, requireSuperAdmin, requireSession, requireAnySession,
  listUsers, createUser, authorizeUser, renewUser, setExtraStores, revenueSummary,
  getConfig, saveConfig, setConfig, publicUser, defaultConfig,
  isExpired, daysLeft, hashPassword, verifyPassword,
  flushSessions, revokeUserSessions, revokeOtherSessions,
  readInitialCredentials, isLoopbackAddress,
  USERS_FILE, CONFIG_FILE, loadUsers,
  SESSION_TTL_MS, SESSION_ABSOLUTE_MS, LOGIN_MAX_FAILS, LOGIN_LOCK_MS
};
