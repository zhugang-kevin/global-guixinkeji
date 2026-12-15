// ============================================================
// test-security.js — 公网安全加固真实回归
// ------------------------------------------------------------
// 覆盖：TOTP 二次验证（真实登录链路）/ 图形验证码强制 / 恢复码 /
//       限流 / 安全响应头 / 邮件未配置时不假装发送 / 本地备份真实落盘。
// 不覆盖（必须人工）：反向代理 TLS、WAF、异地容灾、恢复演练。
// ============================================================
require('./test-setup');
const { dataDir: DATA } = require('./test-isolate');
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const security = require('./security-core');
const backup = require('./backup-core');
const { server } = require('./platform-api');

let pass = 0, fail = 0;
const failures = [];
function ok(cond, msg, extra) {
  if (cond) { pass++; console.log('  ✅ ' + msg); }
  else { fail++; failures.push(msg); console.log('  ❌ ' + msg + (extra === undefined ? '' : ' → ' + extra)); }
}
function section(t) { console.log('\n[' + t + ']'); }

let PORT = 0;
function request(method, p, body, token) {
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? null : Buffer.from(JSON.stringify(body), 'utf8');
    const headers = {};
    if (payload) { headers['Content-Type'] = 'application/json'; headers['Content-Length'] = payload.length; }
    if (token) headers['Authorization'] = 'Bearer ' + token;
    const r = http.request({ host: '127.0.0.1', port: PORT, path: p, method, headers }, (res) => {
      let buf = '';
      res.setEncoding('utf8');
      res.on('data', c => buf += c);
      res.on('end', () => {
        let j = null;
        try { j = JSON.parse(buf); } catch (e) { j = { _raw: buf }; }
        resolve({ status: res.statusCode, body: j, headers: res.headers });
      });
    });
    r.on('error', reject);
    if (payload) r.write(payload);
    r.end();
  });
}
function solveCaptcha(svg) {
  const text = (svg.match(/>([^<>]+)</g) || []).map(s => s.slice(1, -1)).join('').replace(/&amp;/g, '&');
  const m = /(\d+)\s*([+−-])\s*(\d+)/.exec(text);
  if (!m) return null;
  const a = Number(m[1]), b = Number(m[3]);
  return m[2] === '+' ? a + b : a - b;
}

async function main() {
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  PORT = server.address().port;

  // ============================================================
  section('A. TOTP / 恢复码：算法与一次性行为');
  // ============================================================
  const secret = security.generateTotpSecret();
  ok(/^[A-Z2-7]{20,}$/.test(secret), '生成的 TOTP 密钥是合法 Base32', secret.slice(0, 8) + '…');
  ok(security.verifyTotp(secret, security.totpCode(secret), 1), '当前动态码可验证通过');
  ok(!security.verifyTotp(secret, '000000'), '错误动态码被拒绝');
  ok(!security.verifyTotp(secret, 'abc'), '非 6 位输入被拒绝');
  const rec = security.generateRecoveryCodes(8);
  ok(rec.plain.length === 8 && rec.hashes.length === 8, '生成 8 枚恢复码且只存哈希', rec.plain[0]);
  ok(security.verifyRecoveryCode(rec.hashes, rec.plain[3]) === 3, '恢复码能定位到正确索引');
  ok(security.verifyRecoveryCode(rec.hashes, 'AAAAA-BBBBB') < 0, '错误恢复码被拒绝');
  const uri = security.otpauthUri(secret, 'superadmin', '外贸系统');
  ok(uri.indexOf('otpauth://totp/') === 0 && uri.indexOf(secret) > 0, 'otpauth 链接可用于扫码/手动导入');

  // ============================================================
  section('B. 图形验证码：一次性、答案不下发、错误拒绝');
  // ============================================================
  const cap = security.createCaptcha();
  const answer = solveCaptcha(cap.svg);
  ok(!!cap.id && /<svg/.test(cap.svg), '验证码返回 SVG');
  ok(!Object.prototype.hasOwnProperty.call(cap, 'answer'), '响应里没有直接给出答案字段');
  ok(security.verifyCaptcha(cap.id, answer).ok === true, '正确答案通过');
  const reuse = security.verifyCaptcha(cap.id, answer);
  ok(reuse.ok === false && (reuse.code === 'CAPTCHA_REQUIRED'), '同一个验证码不能重复使用', reuse.code);
  const cap2 = security.createCaptcha();
  const a2 = solveCaptcha(cap2.svg);
  ok(security.verifyCaptcha(cap2.id, a2 + 1).ok === false, '错误答案被拒绝');

  // 拼图滑块：公网模式使用；目标位置不单独下发，答案只在服务端内存
  const slide = security.createSliderCaptcha();
  ok(slide.kind === 'slider' && /<svg/.test(slide.bg) && /<svg/.test(slide.piece), '拼图验证码返回缺口图与拼图块');
  ok(!Object.prototype.hasOwnProperty.call(slide, 'target'), '响应里没有单独的 target 字段');
  const tm = /translate\((\d+),/.exec(slide.bg);
  const targetX = tm ? Number(tm[1]) : NaN;
  ok(Number.isFinite(targetX), '缺口位置能从图中解析（用于自动化验收）');
  ok(security.verifyCaptcha(slide.id, targetX + 40).ok === false, '拖偏太多被拒绝');
  ok(security.verifyCaptcha(slide.id, targetX).ok === true, '拖到缺口位置通过');
  ok(security.verifyCaptcha(slide.id, targetX).ok === false, '拼图验证码同样一次性使用');

  // ============================================================
  section('C. 限流：真实计数、按 IP 分桶');
  // ============================================================
  const ip = '203.0.113.' + Math.floor(Math.random() * 200 + 1);
  let allowed = 0, blocked = false;
  for (let i = 0; i < 601; i++) {
    const r = security.rateLimit('api', ip);
    if (r.ok) allowed++; else { blocked = true; break; }
  }
  ok(allowed === 600 && blocked, '同一 IP 第 601 次被限流（前 600 次放行）', allowed);
  const other = security.rateLimit('api', '198.51.100.9');
  ok(other.ok === true, '另一个 IP 不受影响（不是全局限流）');
  ok(security.rateLimit('register', ip).limit === 10, '注册桶单独收紧到 10 次/小时');

  // ============================================================
  section('D. 安全响应头与 HTTPS 判定');
  // ============================================================
  const head = security.securityHeaders(false);
  ok(/default-src 'self'/.test(head['Content-Security-Policy']) && /frame-ancestors 'none'/.test(head['Content-Security-Policy']), 'CSP 限制脚本来源并禁止被嵌套');
  ok(head['X-Frame-Options'] === 'DENY' && head['X-Content-Type-Options'] === 'nosniff', '点击劫持 / MIME 嗅探防护已开启');
  ok(!head['Strict-Transport-Security'], '纯 HTTP 下不发 HSTS（避免本地开发被锁死）');
  ok(!!security.securityHeaders(true)['Strict-Transport-Security'], 'HTTPS 下下发 HSTS');

  const cfgPublic = await request('GET', '/api/config/public');
  ok(cfgPublic.headers['x-content-type-options'] === 'nosniff', '真实接口响应带 nosniff');
  ok(/frame-ancestors 'none'/.test(cfgPublic.headers['content-security-policy'] || ''), '真实接口响应带 CSP');
  ok(cfgPublic.headers['cache-control'] === 'no-store', 'API 响应禁止缓存');

  // ============================================================
  section('E. 邮件：没配置就不假装已发送');
  // ============================================================
  const mail = await security.sendEmail({ to: 'x@example.com', subject: 't', text: 't' });
  ok(mail.ok === false && mail.code === 'EMAIL_NOT_CONFIGURED', '未配置邮件网关时明确返回 EMAIL_NOT_CONFIGURED');
  const regMail = await request('POST', '/api/auth/register', { email: 'mailtest@example.com', password: 'mailtest-pwd-1' });
  ok(regMail.body.ok === true, '本地模式仍可注册（不强制邮箱验证）');
  ok(!regMail.body.verificationRequired, '本地模式不谎称已发验证邮件');

  // ============================================================
  section('F. 公网验证码强制：没有验证码注册不成功');
  // ============================================================
  process.env.OPC_CAPTCHA = '1';
  try {
    const noCap = await request('POST', '/api/auth/register', { email: 'cap-test@example.com', password: 'cap-test-pwd-1' });
    ok(noCap.status === 400 && noCap.body.code === 'CAPTCHA_REQUIRED', '公网配置下，注册必须先过人机验证', noCap.body.code);
    const c = await request('GET', '/api/auth/captcha');
    ok(c.status === 200 && c.body.id && /<svg/.test(c.body.svg), '验证码接口返回 SVG');
    const ans = solveCaptcha(c.body.svg);
    const withCap = await request('POST', '/api/auth/register', {
      email: 'cap-test@example.com', password: 'cap-test-pwd-1',
      captchaId: c.body.id, captchaAnswer: ans
    });
    ok(withCap.status === 200 && withCap.body.ok === true, '带正确验证码可以注册', withCap.body.code);
    const wrong = await request('POST', '/api/auth/register', {
      email: 'cap-test2@example.com', password: 'cap-test-pwd-2',
      captchaId: c.body.id, captchaAnswer: ans
    });
    ok(wrong.body.ok === false && wrong.body.code === 'CAPTCHA_REQUIRED', '验证码用过一次就不能再用');
  } finally {
    delete process.env.OPC_CAPTCHA;
  }

  // 公网模式：拼图验证真实走 HTTP 链路；未配置邮件网关时仍允许注册，
  // 但账号保持未开通状态，登录后只能先走免费体验。
  delete process.env.OPC_CAPTCHA;
  process.env.OPC_PUBLIC_MODE = '1';
  try {
    const sc = await request('GET', '/api/auth/captcha');
    ok(sc.body.kind === 'slider' && !!sc.body.bg && !!sc.body.piece, '公网模式返回拼图验证码');
    const stm = /translate\((\d+),/.exec(sc.body.bg || '');
    const sx = stm ? Number(stm[1]) : NaN;
    const pubReg = await request('POST', '/api/auth/register', {
      email: 'public-slider@example.com', password: 'public-slider-pwd',
      captchaId: sc.body.id, captchaAnswer: sx
    });
    ok(pubReg.status === 200 && pubReg.body.ok === true && !pubReg.body.verificationRequired,
      '公网拼图通过后可注册（未开邮箱时不发验证码、不谎称验证）', pubReg.status + ':' + (pubReg.body.code || pubReg.body.ok));
    const pubLogin = await request('POST', '/api/auth/login', { email: 'public-slider@example.com', password: 'public-slider-pwd' });
    ok(pubLogin.body.ok === false && pubLogin.body.code === 'NOT_AUTHORIZED',
      '未开通的新账号只能停在待开通状态，不能直接进工作台', pubLogin.body.code);
  } finally {
    delete process.env.OPC_PUBLIC_MODE;
  }

  // ============================================================
  section('G. 管理员二次验证：真实登录链路');
  // ============================================================
  const login1 = await request('POST', '/api/auth/login', { username: 'superadmin', password: process.env.SUPERADMIN_PWD });
  const t1 = login1.body.token;
  ok(!!t1, '未开启二次验证时可正常登录');
  const st0 = await request('GET', '/api/admin/mfa', undefined, t1);
  ok(st0.body.ok === true && st0.body.enabled === false, '初始状态：未开启二次验证');
  const setup = await request('POST', '/api/admin/mfa/setup', {}, t1);
  ok(setup.body.ok === true && setup.body.secret, '生成绑定密钥');
  const code = security.totpCode(setup.body.secret);
  const enabled = await request('POST', '/api/admin/mfa/enable', { code }, t1);
  ok(enabled.body.ok === true && (enabled.body.recoveryCodes || []).length === 8, '用动态码开启二次验证并拿到 8 枚恢复码');
  const users = JSON.parse(fs.readFileSync(path.join(DATA, 'users.json'), 'utf8'));
  const sa = users.find(u => u.username === 'superadmin');
  ok(sa.mfaEnabled === true && !!sa.mfaSecret, '磁盘上 mfaEnabled=true 且保存了密钥');
  ok(JSON.stringify(sa).indexOf(enabled.body.recoveryCodes[0]) < 0, '磁盘上不存恢复码明文');

  const login2 = await request('POST', '/api/auth/login', { username: 'superadmin', password: process.env.SUPERADMIN_PWD });
  ok(login2.status === 401 && login2.body.code === 'MFA_REQUIRED' && login2.body.mfaToken, '只凭密码登录被要求二次验证');
  ok(!login2.body.token, '未过二次验证前不发放会话令牌');
  const mfaOk = await request('POST', '/api/auth/mfa/verify', { mfaToken: login2.body.mfaToken, code: security.totpCode(sa.mfaSecret) });
  ok(mfaOk.status === 200 && mfaOk.body.ok === true && mfaOk.body.token, '动态码正确后拿到会话令牌');
  const sess = await request('GET', '/api/auth/session', undefined, mfaOk.body.token);
  ok(sess.status === 200 && sess.body.ok === true, '二次验证后的会话真实可用');

  const login3 = await request('POST', '/api/auth/login', { username: 'superadmin', password: process.env.SUPERADMIN_PWD });
  const recovery = enabled.body.recoveryCodes[2];
  const mfaRec = await request('POST', '/api/auth/mfa/verify', { mfaToken: login3.body.mfaToken, code: recovery });
  ok(mfaRec.status === 200 && mfaRec.body.ok === true, '恢复码可以登录（手机丢失场景）');
  const afterRec = await request('GET', '/api/admin/mfa', undefined, mfaRec.body.token);
  ok(afterRec.body.recoveryCodesLeft === 7, '用过的恢复码被消耗（剩 7 枚）', afterRec.body.recoveryCodesLeft);

  const badMfa = await request('POST', '/api/auth/mfa/verify', { mfaToken: login3.body.mfaToken, code: '000000' });
  ok(badMfa.body.ok === false, '错误动态码被拒绝');
  const disableNo = await request('POST', '/api/admin/mfa/disable', { password: 'wrong-password', code: '000000' }, mfaOk.body.token);
  ok(disableNo.body.ok === false, '密码错误时无法关闭二次验证');

  // ============================================================
  section('H. 本地备份：真实复制 + 校验 + 健康状态');
  // ============================================================
  fs.writeFileSync(path.join(DATA, 'backup_probe.json'), JSON.stringify({ hello: 'backup' }), 'utf8');
  const b1 = backup.run('test');
  ok(b1.ok === true && b1.backup.fileCount >= 1, '备份成功并记录文件数', b1.code || '');
  const dir = path.join(backup.BACKUP_DIR, b1.backup.dir);
  const copied = path.join(dir, 'backup_probe.json');
  ok(fs.existsSync(copied), '备份文件真的复制到了快照目录');
  const hash = crypto.createHash('sha256').update(fs.readFileSync(copied)).digest('hex');
  const entry = (b1.backup.files || []).find(x => x.name === 'backup_probe.json');
  ok(entry && entry.sha256 === hash, '快照清单的 SHA-256 与文件内容一致');
  const st = backup.status();
  ok(st.ok === true && st.healthy === true && st.last, '备份健康状态正常且能看到最近一份');
  ok(st.backups.length >= 1 && st.backups[0].valid === true, '快照清单可读、结构有效');
  const bHttp = await request('POST', '/api/admin/backup/run', { reason: 'http-test' }, mfaOk.body.token);
  ok(bHttp.status === 200 && bHttp.body.ok === true, '平台主可在界面触发一次真实备份');

  // ============================================================
  section('I. 安全状态端点：不泄露密钥');
  // ============================================================
  // 备案信息：公开页要能读到，格式错误要被拒绝
  const legalSet = await request('POST', '/api/admin/config', {
    companyName: '测试备案主体', icpNo: '测ICP备2026000000号-1',
    contactEmail: 'legal@example.com', domain: 'example.com'
  }, mfaOk.body.token);
  ok(legalSet.body.ok === true, '平台主可保存备案信息');
  const legalPub = await request('GET', '/api/config/public');
  const legal = (legalPub.body && legalPub.body.legal) || {};
  ok(legal.companyName === '测试备案主体' && legal.icpNo === '测ICP备2026000000号-1' &&
    legal.contactEmail === 'legal@example.com' && legal.domain === 'example.com',
    '备案信息在未登录的公开配置里真实可读', JSON.stringify(legal));
  const legalBad = await request('POST', '/api/admin/config', { domain: '不是域名' }, mfaOk.body.token);
  ok(legalBad.body.ok === false && legalBad.body.code === 'INVALID', '非法域名被拒绝', legalBad.body.code);

  const secStatus = await request('GET', '/api/admin/security/status', undefined, mfaOk.body.token);
  ok(secStatus.status === 200 && secStatus.body.security, '安全状态端点可访问');
  ok(secStatus.body.security.emailKeyPresent === false, '只报告“密钥是否存在”，不返回密钥内容');
  ok(JSON.stringify(secStatus.body).indexOf(process.env.OPC_EMAIL_KEY || 'sk-') < 0, '响应里没有邮件密钥');
  ok(Array.isArray(secStatus.body.security.warnings), '安全状态会列出待处理项');
  const ordinary = await request('POST', '/api/auth/register', { email: 'ordinary-sec@example.com', password: 'ordinary-sec-pwd' });
  ok(ordinary.body.ok === true, '普通账号可用于越权验证');
  const ordLogin = await request('POST', '/api/auth/login', { username: 'ordinary-sec@example.com', password: 'ordinary-sec-pwd' });
  // 未授权账号登录会 403，拿不到 token；这里只验证安全状态端点不是公开裸接口。
  const anon = await request('GET', '/api/admin/security/status');
  ok(anon.status === 401, '未登录看不到安全状态');

  server.close();
  console.log('\n公网安全加固验证：通过 ' + pass + ' / 失败 ' + fail);
  if (failures.length) { console.log('失败项：'); failures.forEach(f => console.log('  - ' + f)); }
  process.exit(fail ? 1 : 0);
}
main().catch(e => {
  console.error('测试异常：', e);
  try { server.close(); } catch (x) { /* ignore */ }
  process.exit(1);
});
