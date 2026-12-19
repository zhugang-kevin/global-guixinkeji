// ============================================================
// security-core.js — 公网安全加固（HTTPS 判定 / 限流 / 验证码 / TOTP / 邮件）
// ------------------------------------------------------------
// 边界要说清：
//   - 这里是**应用层**加固，不是 WAF。公网仍必须配反向代理、系统防火墙、
//     专业验证码/风控服务；应用层只负责把最容易被脚本打穿的口子堵上。
//   - 本地模式（默认 127.0.0.1）不弹验证码、不做邮件验证，避免单机用户被折腾；
//     一旦以公网模式运行，验证码与邮箱验证会真实强制，不是摆设。
//   - 零依赖：限流、SVG 验证码、TOTP（RFC 6238）、SMTP 之外的 HTTP 发信
//     全部用 Node 内置模块实现。
// ============================================================
const crypto = require('crypto');
const http = require('http');
const https = require('https');

function flag(name, def) {
  const v = process.env[name];
  if (v === undefined || v === '') return !!def;
  return /^(1|true|yes|on)$/i.test(String(v));
}
function intEnv(name, def) {
  const n = Number(process.env[name]);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : def;
}

function config() {
  const httpsKey = process.env.OPC_HTTPS_KEY || '';
  const httpsCert = process.env.OPC_HTTPS_CERT || '';
  const publicMode = flag('OPC_PUBLIC_MODE', false);
  const trustProxy = flag('OPC_TRUST_PROXY', false);
  const emailEndpoint = process.env.OPC_EMAIL_ENDPOINT || '';
  const emailKey = process.env.OPC_EMAIL_KEY || '';
  const emailFrom = process.env.OPC_EMAIL_FROM || '';
  return {
    publicMode,
    trustProxy,
    httpsConfigured: !!(httpsKey && httpsCert),
    captchaRequired: publicMode || flag('OPC_CAPTCHA', false),
    emailConfigured: !!(emailEndpoint && emailKey && emailFrom),
    emailVerificationRequired: publicMode || flag('OPC_REQUIRE_EMAIL_VERIFIED', false),
    admin2faRequired: flag('OPC_ADMIN_2FA_REQUIRED', publicMode),
    backupIntervalHours: intEnv('OPC_BACKUP_INTERVAL_HOURS', 24),
    backupKeep: intEnv('OPC_BACKUP_KEEP', 14),
    emailEndpoint, emailFrom,
    emailKeyPresent: !!emailKey
  };
}

// ============================================================
// 客户端 IP 与限流
// ============================================================
function clientIp(req) {
  const cfg = config();
  if (cfg.trustProxy) {
    // Nginx 用 $proxy_add_x_forwarded_for 追加真实对端；取最后一跳，避免客户端伪造首段 IP。
    const xff = String((req.headers && req.headers['x-forwarded-for']) || '').split(',').pop().trim();
    if (xff && /^[0-9a-fA-F:.]{3,64}$/.test(xff)) return xff;
  }
  const raw = (req.socket && req.socket.remoteAddress) || '';
  return String(raw).replace(/^::ffff:/, '');
}

const LIMITS = {
  api: { max: 600, windowMs: 60 * 1000 },
  auth: { max: 40, windowMs: 60 * 1000 },
  register: { max: 10, windowMs: 60 * 60 * 1000 },
  inquiry: { max: 12, windowMs: 10 * 60 * 1000 },
  intake: { max: 8, windowMs: 10 * 60 * 1000 },
  reset: { max: 30, windowMs: 60 * 60 * 1000 },
  captcha: { max: 40, windowMs: 10 * 60 * 1000 },
  mfa: { max: 20, windowMs: 10 * 60 * 1000 },
  admin: { max: 120, windowMs: 60 * 1000 }
};
const buckets = new Map();
const counters = { allowed: 0, blocked: 0, byCategory: {} };
let lastSweep = Date.now();

function sweep(now) {
  if (now - lastSweep < 60 * 1000) return;
  lastSweep = now;
  for (const [k, b] of buckets) {
    if (now - b.start > 2 * 60 * 60 * 1000) buckets.delete(k);
  }
}

function rateLimit(category, ip) {
  const spec = LIMITS[category] || LIMITS.api;
  const now = Date.now();
  sweep(now);
  const key = category + '|' + (ip || 'unknown');
  let b = buckets.get(key);
  if (!b || now - b.start >= spec.windowMs) b = { start: now, count: 0 };
  b.count++;
  buckets.set(key, b);
  counters.byCategory[category] = counters.byCategory[category] || { allowed: 0, blocked: 0 };
  if (b.count > spec.max) {
    counters.blocked++;
    counters.byCategory[category].blocked++;
    return {
      ok: false,
      retryAfterSec: Math.max(1, Math.ceil((b.start + spec.windowMs - now) / 1000)),
      limit: spec.max,
      category
    };
  }
  counters.allowed++;
  counters.byCategory[category].allowed++;
  return { ok: true, remaining: spec.max - b.count, limit: spec.max, category };
}

function rateStats() {
  return { counters: JSON.parse(JSON.stringify(counters)), buckets: buckets.size, limits: LIMITS };
}

// ============================================================
// 安全响应头
// ============================================================
function securityHeaders(isSecure) {
  const h = {
    'Content-Security-Policy': [
      "default-src 'self'",
      "img-src 'self' data: https:",
      "style-src 'self' 'unsafe-inline'",
      "script-src 'self'",
      "connect-src 'self'",
      "font-src 'self' data:",
      "object-src 'none'",
      "base-uri 'self'",
      "form-action 'self'",
      "frame-ancestors 'none'"
    ].join('; '),
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'no-referrer',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=()',
    'Cross-Origin-Opener-Policy': 'same-origin',
    'Cross-Origin-Resource-Policy': 'same-origin',
    'X-Permitted-Cross-Domain-Policies': 'none'
  };
  if (isSecure) h['Strict-Transport-Security'] = 'max-age=31536000; includeSubDomains';
  return h;
}

function isSecureRequest(req) {
  if (req.socket && req.socket.encrypted) return true;
  const cfg = config();
  if (cfg.trustProxy) {
    const proto = String((req.headers && req.headers['x-forwarded-proto']) || '').split(',')[0].trim();
    return proto === 'https';
  }
  return false;
}

// ============================================================
// 图形验证码（SVG，四则运算；答案只存哈希，一次性）
// 说明：这是低成本人机门槛，不是专业风控。公网请叠加 WAF / 专业验证码。
// ============================================================
const captchas = new Map();
const CAPTCHA_TTL_MS = 5 * 60 * 1000;
const CAPTCHA_MAX_TRIES = 5;

function captchaHash(id, answer) {
  return crypto.createHash('sha256').update(id + ':' + String(answer).trim()).digest('hex');
}
function randInt(min, max) { return min + crypto.randomInt(max - min + 1); }

function createMathCaptcha() {
  const id = crypto.randomBytes(12).toString('hex');
  const a = randInt(2, 19);
  const b = randInt(2, 9);
  const plus = crypto.randomInt(2) === 1;
  let answer, expr;
  if (plus) { answer = a + b; expr = a + ' + ' + b; }
  else { answer = a - b; expr = a + ' − ' + b; }
  const chars = String(expr + ' = ?').split('');
  let x = 10;
  const glyphs = chars.map(ch => {
    const cx = x;
    x += ch === ' ' ? 8 : 22;
    const rot = randInt(-16, 16);
    const y = randInt(30, 38);
    const size = randInt(19, 24);
    return '<text x="' + cx + '" y="' + y + '" font-size="' + size + '" font-family="Arial, sans-serif" ' +
      'fill="hsl(' + randInt(0, 360) + ',55%,32%)" transform="rotate(' + rot + ' ' + cx + ' ' + y + ')">' +
      ch.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;') + '</text>';
  }).join('');
  const lines = Array.from({ length: 5 }).map(() =>
    '<line x1="' + randInt(0, 200) + '" y1="' + randInt(0, 50) + '" x2="' + randInt(0, 200) + '" y2="' + randInt(0, 50) +
    '" stroke="hsl(' + randInt(0, 360) + ',45%,70%)" stroke-width="1"/>'
  ).join('');
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="52" viewBox="0 0 200 52" role="img" aria-label="人机验证题">' +
    '<rect width="200" height="52" fill="#f7f4ec"/>' + lines + glyphs + '</svg>';
  captchas.set(id, { kind: 'math', hash: captchaHash(id, answer), expiresAt: Date.now() + CAPTCHA_TTL_MS, tries: 0 });
  if (captchas.size > 5000) {
    const now = Date.now();
    for (const [k, v] of captchas) if (v.expiresAt <= now) captchas.delete(k);
  }
  return { ok: true, kind: 'math', id, svg, expiresInSec: CAPTCHA_TTL_MS / 1000 };
}

// 拼图滑块：公网模式默认使用。答案只在内存里，客户端只拿到"缺口图 + 拼图块"。
// 说明：这不是专业风控，滑块可被图像识别破解；它用来挡住最廉价的脚本刷注册。
const SLIDER_W = 280, SLIDER_H = 140, SLIDER_PIECE = 52, SLIDER_TOP = 48;
const SLIDER_TOLERANCE = 12;
function sliderPath() {
  return 'M7,5 H34 Q40,5 40,11 V18 a8,8 0 1 1 0,16 V41 Q40,47 34,47 H7 Q1,47 1,41 V34 a8,8 0 1 0 0,-16 V11 Q1,5 7,5 Z';
}
function sliderScene(hue) {
  // 一张小场景图：天空、太阳、远山、湖面、云；拼图块直接裁出对应图块，便于肉眼比对。
  const skyTop = 'hsl(' + hue + ',55%,58%)', skyBottom = 'hsl(' + ((hue + 42) % 360) + ',62%,34%)';
  const hill1 = 'hsl(' + ((hue + 135) % 360) + ',38%,30%)', hill2 = 'hsl(' + ((hue + 165) % 360) + ',42%,23%)';
  const water = 'hsl(' + ((hue + 190) % 360) + ',45%,32%)';
  return '<rect width="' + SLIDER_W + '" height="' + SLIDER_H + '" fill="' + skyTop + '"/>' +
    '<rect y="70" width="' + SLIDER_W + '" height="70" fill="' + skyBottom + '"/>' +
    '<circle cx="214" cy="34" r="22" fill="hsl(42,92%,74%)" opacity=".95"/>' +
    '<path d="M0 96 L58 48 L112 88 L154 60 L224 104 L280 72 L280 140 L0 140 Z" fill="' + hill1 + '"/>' +
    '<path d="M0 118 L48 88 L96 108 L148 82 L210 116 L280 94 L280 140 L0 140 Z" fill="' + hill2 + '"/>' +
    '<path d="M0 128 Q70 116 140 128 T280 126 L280 140 L0 140 Z" fill="' + water + '"/>' +
    '<circle cx="42" cy="30" r="9" fill="rgba(255,255,255,.78)"/>' +
    '<circle cx="54" cy="26" r="11" fill="rgba(255,255,255,.78)"/>' +
    '<circle cx="67" cy="31" r="8" fill="rgba(255,255,255,.78)"/>' +
    '<rect x="24" y="36" width="50" height="7" rx="3.5" fill="rgba(255,255,255,.72)"/>' +
    '<circle cx="174" cy="26" r="6" fill="rgba(255,255,255,.62)"/>' +
    '<circle cx="184" cy="24" r="8" fill="rgba(255,255,255,.62)"/>' +
    '<rect x="160" y="31" width="40" height="5" rx="2.5" fill="rgba(255,255,255,.55)"/>';
}
function createSliderCaptcha() {
  const id = crypto.randomBytes(12).toString('hex');
  const target = randInt(62, SLIDER_W - SLIDER_PIECE - 18);
  const hue = randInt(0, 360);
  const scene = sliderScene(hue);
  const bgPath = sliderPath();
  const bg = '<svg xmlns="http://www.w3.org/2000/svg" width="' + SLIDER_W + '" height="' + SLIDER_H + '" viewBox="0 0 ' + SLIDER_W + ' ' + SLIDER_H + '" role="img" aria-label="拖动拼图完成验证">' +
    scene +
    '<g transform="translate(' + target + ',' + SLIDER_TOP + ')"><path d="' + bgPath + '" fill="rgba(8,18,24,.58)" stroke="rgba(255,255,255,.9)" stroke-width="1.5"/></g>' +
    '</svg>';
  const piece = '<svg xmlns="http://www.w3.org/2000/svg" width="' + SLIDER_PIECE + '" height="' + SLIDER_PIECE + '" viewBox="0 0 52 52" role="img" aria-label="拼图块">' +
    '<g clip-path="url(#p-capture-' + id + ')"><g transform="translate(' + (-target) + ',' + (-SLIDER_TOP) + ')">' + scene + '</g></g>' +
    '<defs><clipPath id="p-capture-' + id + '"><path d="' + bgPath + '"/></clipPath></defs>' +
    '<path d="' + bgPath + '" fill="none" stroke="rgba(255,255,255,.95)" stroke-width="1.5"/></svg>';
  captchas.set(id, { kind: 'slider', target, expiresAt: Date.now() + CAPTCHA_TTL_MS, tries: 0 });
  if (captchas.size > 5000) {
    const now = Date.now();
    for (const [k, v] of captchas) if (v.expiresAt <= now) captchas.delete(k);
  }
  return { ok: true, kind: 'slider', id, bg, piece, width: SLIDER_W, height: SLIDER_H, pieceSize: SLIDER_PIECE, pieceTop: SLIDER_TOP, maxX: SLIDER_W - SLIDER_PIECE - 12, tolerance: SLIDER_TOLERANCE, expiresInSec: CAPTCHA_TTL_MS / 1000 };
}
function createCaptcha() {
  return config().publicMode ? createSliderCaptcha() : createMathCaptcha();
}

function verifyCaptcha(id, answer) {
  const rec = captchas.get(String(id || ''));
  if (!rec) return { ok: false, code: 'CAPTCHA_REQUIRED', msg: '请先完成人机验证' };
  if (rec.expiresAt <= Date.now()) { captchas.delete(String(id)); return { ok: false, code: 'CAPTCHA_EXPIRED', msg: '验证码已过期，请刷新重试' }; }
  rec.tries++;
  if (rec.tries > CAPTCHA_MAX_TRIES) { captchas.delete(String(id)); return { ok: false, code: 'CAPTCHA_LOCKED', msg: '验证次数过多，请刷新重试' }; }
  let ok = false;
  if (rec.kind === 'slider') {
    const n = Number(answer);
    ok = (typeof answer === 'number' || (typeof answer === 'string' && /^\d{1,3}$/.test(answer))) &&
      Number.isInteger(n) && n >= 0 && n <= SLIDER_W - SLIDER_PIECE - 12 && Math.abs(n - rec.target) <= SLIDER_TOLERANCE;
  } else {
    const got = captchaHash(String(id), answer);
    ok = got.length === rec.hash.length && crypto.timingSafeEqual(Buffer.from(got), Buffer.from(rec.hash));
  }
  if (ok) captchas.delete(String(id));
  return ok ? { ok: true } : { ok: false, code: 'CAPTCHA_INVALID', msg: rec.kind === 'slider' ? '拼图没对准，请再拖一次' : '人机验证答案不对，请重新填写' };
}

// ============================================================
// TOTP（RFC 6238，SHA-1 / 6 位 / 30 秒）
// ============================================================
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
function base32Encode(buf) {
  let bits = 0, value = 0, out = '';
  for (const byte of buf) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) { out += B32[(value >>> (bits - 5)) & 31]; bits -= 5; }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}
function base32Decode(str) {
  const clean = String(str || '').toUpperCase().replace(/[^A-Z2-7]/g, '');
  let bits = 0, value = 0;
  const out = [];
  for (const ch of clean) {
    const idx = B32.indexOf(ch);
    if (idx < 0) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) { out.push((value >>> (bits - 8)) & 255); bits -= 8; }
  }
  return Buffer.from(out);
}
function generateTotpSecret() { return base32Encode(crypto.randomBytes(20)); }
function totpCode(secret, stepOffset) {
  const step = Math.floor(Date.now() / 30000) + (stepOffset || 0);
  const counter = Buffer.alloc(8);
  counter.writeUInt32BE(Math.floor(step / 0x100000000), 0);
  counter.writeUInt32BE(step >>> 0, 4);
  const hmac = crypto.createHmac('sha1', base32Decode(secret)).update(counter).digest();
  const off = hmac[hmac.length - 1] & 0x0f;
  const code = ((hmac[off] & 0x7f) << 24) | (hmac[off + 1] << 16) | (hmac[off + 2] << 8) | hmac[off + 3];
  return String(code % 1000000).padStart(6, '0');
}
function verifyTotp(secret, code, window) {
  const c = String(code || '').replace(/\s+/g, '');
  if (!/^\d{6}$/.test(c)) return false;
  const w = window === undefined ? 1 : window;
  for (let i = -w; i <= w; i++) {
    const expect = totpCode(secret, i);
    if (expect.length === c.length && crypto.timingSafeEqual(Buffer.from(expect), Buffer.from(c))) return true;
  }
  return false;
}
function otpauthUri(secret, account, issuer) {
  const label = encodeURIComponent((issuer || '外贸系统') + ':' + (account || 'admin'));
  const params = new URLSearchParams({ secret, issuer: issuer || '外贸系统', algorithm: 'SHA1', digits: '6', period: '30' });
  return 'otpauth://totp/' + label + '?' + params.toString();
}
function hashRecoveryCode(code) {
  return crypto.createHash('sha256').update('opc-recovery:' + String(code || '').toUpperCase().replace(/[^A-Z0-9]/g, '')).digest('hex');
}
function generateRecoveryCodes(n) {
  const plain = [];
  for (let i = 0; i < (n || 8); i++) {
    const raw = crypto.randomBytes(5).toString('hex').toUpperCase();
    plain.push(raw.slice(0, 5) + '-' + raw.slice(5));
  }
  return { plain, hashes: plain.map(hashRecoveryCode) };
}
function verifyRecoveryCode(hashes, code) {
  const h = hashRecoveryCode(code);
  const idx = (hashes || []).findIndex(x => x.length === h.length && crypto.timingSafeEqual(Buffer.from(x), Buffer.from(h)));
  return idx;
}

const mfaChallenges = new Map();
function createMfaChallenge(username) {
  const token = crypto.randomBytes(24).toString('hex');
  mfaChallenges.set(token, { username, expiresAt: Date.now() + 5 * 60 * 1000, tries: 0 });
  return token;
}
function peekMfaChallenge(token) {
  const rec = mfaChallenges.get(String(token || ''));
  if (!rec || rec.expiresAt <= Date.now()) { mfaChallenges.delete(String(token || '')); return null; }
  return rec;
}
function consumeMfaChallenge(token) { mfaChallenges.delete(String(token || '')); }
function mfaChallengeFail(token) {
  const rec = peekMfaChallenge(token);
  if (!rec) return;
  rec.tries++;
  if (rec.tries >= 6) mfaChallenges.delete(String(token));
}

// ============================================================
// 邮件（HTTP 发信网关：Resend 兼容 / 通用 webhook）
// ============================================================
function sendEmail({ to, subject, text, html }) {
  const cfg = config();
  if (!cfg.emailConfigured) {
    return Promise.resolve({ ok: false, code: 'EMAIL_NOT_CONFIGURED', msg: '邮件服务尚未配置，系统没有假装已发送' });
  }
  const payload = JSON.stringify({
    from: cfg.emailFrom, to: [to].flat(), subject,
    text: text || '', html: html || undefined
  });
  const u = new URL(cfg.emailEndpoint);
  const mod = u.protocol === 'https:' ? https : http;
  return new Promise(resolve => {
    const req = mod.request({
      hostname: u.hostname, port: u.port || (u.protocol === 'https:' ? 443 : 80),
      path: u.pathname + u.search, method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(payload),
        Authorization: 'Bearer ' + process.env.OPC_EMAIL_KEY
      },
      timeout: 10000
    }, res => {
      let buf = '';
      res.setEncoding('utf8');
      res.on('data', c => buf += c);
      res.on('end', () => {
        const ok = res.statusCode >= 200 && res.statusCode < 300;
        resolve({ ok, status: res.statusCode, msg: ok ? '已交给邮件网关' : '邮件网关拒绝（HTTP ' + res.statusCode + '）' });
      });
    });
    req.on('timeout', () => { req.destroy(); resolve({ ok: false, code: 'EMAIL_TIMEOUT', msg: '邮件网关超时，没有确认发送成功' }); });
    req.on('error', e => resolve({ ok: false, code: 'EMAIL_FAILED', msg: '邮件发送失败：' + (e && e.message ? e.message : String(e)) }));
    req.write(payload); req.end();
  });
}

// ============================================================
// 安全状态（给平台负责人看，不暴露密钥）
// ============================================================
function posture(extra) {
  const cfg = config();
  const p = {
    publicMode: cfg.publicMode,
    httpsConfigured: cfg.httpsConfigured,
    trustProxy: cfg.trustProxy,
    captchaRequired: cfg.captchaRequired,
    emailConfigured: cfg.emailConfigured,
    emailVerificationRequired: cfg.emailVerificationRequired,
    admin2faRequired: cfg.admin2faRequired,
    emailKeyPresent: cfg.emailKeyPresent,
    rateLimit: rateStats(),
    warnings: []
  };
  if (cfg.publicMode && !cfg.httpsConfigured && !cfg.trustProxy) {
    p.warnings.push('公网模式但没有 HTTPS，也没有声明受信任反向代理：密码与令牌会明文传输，禁止直接公网开放。');
  }
  if (cfg.publicMode && !cfg.emailConfigured) {
    p.warnings.push('公网模式但没有配置邮件网关：无法发送邮箱验证码，只能由平台负责人线下核验。');
  }
  if (cfg.publicMode && !cfg.admin2faRequired) {
    p.warnings.push('公网模式但未强制管理员二次验证：建议设置 OPC_ADMIN_2FA_REQUIRED=1。');
  }
  return Object.assign(p, extra || {});
}

module.exports = {
  config, flag, clientIp, rateLimit, rateStats, LIMITS,
  securityHeaders, isSecureRequest,
  createCaptcha, createMathCaptcha, createSliderCaptcha, verifyCaptcha, captchaHash,
  generateTotpSecret, totpCode, verifyTotp, otpauthUri,
  generateRecoveryCodes, hashRecoveryCode, verifyRecoveryCode,
  createMfaChallenge, peekMfaChallenge, consumeMfaChallenge, mfaChallengeFail,
  sendEmail, posture
};
