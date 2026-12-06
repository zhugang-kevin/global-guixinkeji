// ============================================================
// test-email-auth.js — 邮箱注册 / 登录 / 找回密码 常驻回归（第 23 套）
// ------------------------------------------------------------
// 为什么要单开一套：
// 这三件事是用户进门的第一步，出错就直接流失，而且最容易出「看起来能用」的假象：
//   · 找回密码接口如果把 6 位码返回给调用方 → 谁都能重置别人的密码；
//   · 未知邮箱如果返回不同的话 → 可以拿来枚举账号；
//   · 重置成功后如果不吊销旧会话 → 被盗号者仍然在线。
// 所以这里全部断言**真实副作用**（磁盘、状态流转、旧密码失效），
// 而不是只看返回 200。
// ============================================================
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');

const ISOLATE = require('./test-isolate');

const PORT = 41880 + Math.floor(Math.random() * 200);
const BASE = 'http://127.0.0.1:' + PORT;

let pass = 0, fail = 0;
function ok(name, cond, detail) {
  if (cond) { pass++; console.log('  ✅', name, detail !== undefined && detail !== '' ? '→ ' + detail : ''); }
  else { fail++; console.log('  ❌', name, '→', detail); }
}
function section(t) { console.log('\n[' + t + ']'); }

function request(method, p, body, token) {
  return new Promise((resolve, reject) => {
    const data = body === undefined ? '' : JSON.stringify(body);
    const headers = {};
    if (body !== undefined) { headers['Content-Type'] = 'application/json'; headers['Content-Length'] = Buffer.byteLength(data); }
    if (token) headers.authorization = 'Bearer ' + token;
    const req = http.request(BASE + p, { method, headers }, res => {
      let s = '';
      res.on('data', c => s += c);
      res.on('end', () => {
        let j = {};
        try { j = s ? JSON.parse(s) : {}; } catch (e) { j = { raw: s.slice(0, 200) }; }
        resolve({ status: res.statusCode, body: j });
      });
    });
    req.on('error', reject);
    if (data) req.write(data);
    req.end();
  });
}
const sleep = ms => new Promise(r => setTimeout(r, ms));

(async () => {
  // test-isolate require 即建立独立临时数据目录，并设置 OPC_DATA_DIR
  const DATA = ISOLATE.dataDir;

  const child = spawn(process.execPath, [path.join(__dirname, 'platform-api.js')], {
    env: Object.assign({}, process.env, { PORT: String(PORT), OPC_DATA_DIR: DATA }),
    stdio: ['ignore', 'pipe', 'pipe']
  });
  let bootLog = '';
  child.stdout.on('data', d => bootLog += d);
  child.stderr.on('data', d => bootLog += d);

  let up = false;
  for (let i = 0; i < 80; i++) {
    await sleep(150);
    try { const r = await request('GET', '/health'); if (r.status === 200) { up = true; break; } } catch (e) { }
  }
  if (!up) {
    console.error('❌ 服务未启动：' + bootLog.slice(0, 600));
    process.exit(1);
  }

  try {
    // ------------------------------------------------------------
    section('A. 邮箱注册：归一化、防重、防脏数据');
    // ------------------------------------------------------------
    const r1 = await request('POST', '/api/auth/register',
      { email: 'Alice.Chen@Example.COM', password: 'alice-pass-1', displayName: 'Alice 工作室' });
    ok('邮箱注册成功', r1.status === 200 && r1.body.ok === true, r1.status + ':' + r1.body.code);
    ok('邮箱统一小写存储（大小写不算错误）',
      r1.body.user && r1.body.user.email === 'alice.chen@example.com', r1.body.user && r1.body.user.email);
    ok('邮箱即账号名（用户只需要记一个东西）',
      r1.body.user && r1.body.user.username === 'alice.chen@example.com', r1.body.user && r1.body.user.username);

    const r2 = await request('POST', '/api/auth/register', { email: 'ALICE.chen@example.com', password: 'other-pass-1' });
    ok('同邮箱重复注册被拒（大小写不同也算同一个）', r2.status === 400 && r2.body.code === 'EXISTS', r2.body.code);

    const r3 = await request('POST', '/api/auth/register', { email: 'not-an-email', password: 'abc12345' });
    ok('邮箱格式不对被拒，不生成半成品账号', r3.status === 400 && r3.body.code === 'INVALID', r3.body.code);

    const r4 = await request('POST', '/api/auth/register', { email: 'weak@example.com', password: '123' });
    ok('密码太短被拒（WEAK_PASSWORD，不是笼统 INVALID）', r4.status === 400 && r4.body.code === 'WEAK_PASSWORD', r4.body.code);

    const usersOnDisk = JSON.parse(fs.readFileSync(path.join(DATA, 'users.json'), 'utf8'));
    ok('被拒的注册没有在磁盘留下账号',
      usersOnDisk.filter(u => u.email === 'weak@example.com' || u.email === 'not-an-email').length === 0,
      'users=' + usersOnDisk.length);

    // ------------------------------------------------------------
    section('B. 邮箱登录 + 老账号仍可用原账号名登录');
    // ------------------------------------------------------------
    const l1 = await request('POST', '/api/auth/login', { email: 'alice.chen@example.com', password: 'alice-pass-1' });
    ok('邮箱登录通过密码校验（未开通则如实返回 NOT_AUTHORIZED）',
      l1.status === 403 && l1.body.code === 'NOT_AUTHORIZED', l1.status + ':' + l1.body.code);

    // 造一个老账号：没有 email 字段，只能用账号名登录
    const legacyUsers = JSON.parse(fs.readFileSync(path.join(DATA, 'users.json'), 'utf8'));
    const crypto = require('crypto');
    const auth = require('./auth-core');
    legacyUsers.push({
      username: 'oldshop', displayName: '老店铺', role: 'user',
      pwdHash: await auth.hashPassword('old-pass-1'), authorized: false,
      createdAt: new Date().toISOString(), paymentMethod: '', paymentNote: ''
    });
    fs.writeFileSync(path.join(DATA, 'users.json'), JSON.stringify(legacyUsers, null, 2), 'utf8');

    const l2 = await request('POST', '/api/auth/login', { username: 'oldshop', password: 'old-pass-1' });
    ok('老账号（无邮箱）仍可用原账号名登录', l2.status === 403 && l2.body.code === 'NOT_AUTHORIZED',
      l2.status + ':' + l2.body.code + '（密码对了，只是没开通）');

    const l3 = await request('POST', '/api/auth/login', { email: 'oldshop@nowhere.test', password: 'old-pass-1' });
    ok('拿一个不存在的邮箱登录不会误匹配到别人', l3.status === 401 && l3.body.code === 'AUTH', l3.status + ':' + l3.body.code);

    // ------------------------------------------------------------
    section('C. 找回密码：不返回码、不泄露账号是否存在');
    // ------------------------------------------------------------
    const q1 = await request('POST', '/api/auth/password-reset/request', { email: 'alice.chen@example.com' });
    ok('受理找回请求', q1.status === 200 && q1.body.ok === true, q1.status);
    ok('响应里没有 6 位码（否则谁都能重置别人）',
      q1.body.code === undefined && JSON.stringify(q1.body).indexOf('"code"') < 0,
      JSON.stringify(q1.body).slice(0, 160));
    ok('明确告知没有发邮件（不假装已发送）',
      q1.body.delivered === false && q1.body.mailService === 'none' && /平台负责人/.test(q1.body.note || ''),
      'delivered=' + q1.body.delivered);

    const q2 = await request('POST', '/api/auth/password-reset/request', { email: 'no-such-user@example.com' });
    ok('未知邮箱与已注册邮箱返回完全一致（不能拿来枚举账号）',
      q2.status === q1.status && JSON.stringify(q2.body) === JSON.stringify(q1.body),
      'same=' + (JSON.stringify(q2.body) === JSON.stringify(q1.body)));

    const q3 = await request('POST', '/api/auth/password-reset/request', { email: '' });
    ok('空邮箱被拒', q3.status === 400 && q3.body.code === 'INVALID', q3.body.code);

    // ------------------------------------------------------------
    section('D. 平台负责人看得到要转达的码，且码不落明文进审计链');
    // ------------------------------------------------------------
    const adminCred = JSON.parse(JSON.stringify(require('./auth-core').readInitialCredentials()));
    const sa = await request('POST', '/api/auth/login', { username: 'superadmin', password: adminCred.password });
    ok('平台负责人登录', sa.status === 200 && !!sa.body.token, sa.status);
    const SA = sa.body.token;

    const list = await request('GET', '/api/admin/password-resets', undefined, SA);
    ok('负责人能看到待处理的重置请求', list.status === 200 && list.body.count >= 1, 'count=' + (list.body.count));
    const rec = (list.body.resets || [])[0] || {};
    ok('请求里带邮箱与 6 位码（用于转达）',
      rec.email === 'alice.chen@example.com' && /^\d{6}$/.test(String(rec.code)), rec.email + '/' + rec.code);

    const chainRaw = fs.readFileSync(path.join(DATA, 'hashchain.ndjson'), 'utf8');
    ok('审计链只记事件、不记明文重置码',
      chainRaw.indexOf(String(rec.code)) < 0 && /password-reset:requested/.test(chainRaw),
      '含事件=' + /password-reset:requested/.test(chainRaw) + ' 含明文码=' + (chainRaw.indexOf(String(rec.code)) >= 0));

    const noAuthList = await request('GET', '/api/admin/password-resets');
    ok('未登录看不到重置请求', noAuthList.status === 401, noAuthList.status);

    // ------------------------------------------------------------
    section('E. 用码重置：错码拒绝、好码生效、旧会话失效');
    // ------------------------------------------------------------
    const wrong = '000000' === rec.code ? '111111' : '000000';
    const w1 = await request('POST', '/api/auth/password-reset/confirm',
      { email: 'alice.chen@example.com', code: wrong, newPassword: 'alice-new-1' });
    ok('错码被拒', w1.status === 400 && w1.body.code === 'INVALID', w1.status + ':' + w1.body.code);

    const w2 = await request('POST', '/api/auth/password-reset/confirm',
      { email: 'alice.chen@example.com', code: rec.code, newPassword: '123' });
    ok('新密码太短被拒（WEAK_PASSWORD）', w2.status === 400 && w2.body.code === 'WEAK_PASSWORD', w2.body.code);

    const good = await request('POST', '/api/auth/password-reset/confirm',
      { email: 'alice.chen@example.com', code: rec.code, newPassword: 'alice-new-1' });
    ok('正确码 + 合规新密码 → 重置成功', good.status === 200 && good.body.ok === true, good.status + ':' + good.body.code);

    const oldPwd = await request('POST', '/api/auth/login', { email: 'alice.chen@example.com', password: 'alice-pass-1' });
    ok('旧密码立刻失效', oldPwd.status === 401 && oldPwd.body.code === 'AUTH', oldPwd.status + ':' + oldPwd.body.code);

    const newPwd = await request('POST', '/api/auth/login', { email: 'alice.chen@example.com', password: 'alice-new-1' });
    ok('新密码可用（未开通则如实 NOT_AUTHORIZED，不是密码错）',
      newPwd.status === 403 && newPwd.body.code === 'NOT_AUTHORIZED', newPwd.status + ':' + newPwd.body.code);

    const reuse = await request('POST', '/api/auth/password-reset/confirm',
      { email: 'alice.chen@example.com', code: rec.code, newPassword: 'alice-third-1' });
    ok('同一个码不能重复使用（一次性）', reuse.status === 400 && reuse.body.code === 'INVALID', reuse.body.code);

    const listAfter = await request('GET', '/api/admin/password-resets', undefined, SA);
    ok('用掉的请求从待办列表消失',
      (listAfter.body.resets || []).every(r => r.email !== 'alice.chen@example.com'),
      'count=' + listAfter.body.count);

    // ------------------------------------------------------------
    section('F. 给老账号补邮箱（过渡用，不锁死任何人）');
    // ------------------------------------------------------------
    const set1 = await request('POST', '/api/admin/user/email',
      { username: 'oldshop', email: 'OldShop@Example.com' }, SA);
    ok('补邮箱成功并归一化', set1.status === 200 && set1.body.ok === true &&
      set1.body.user.email === 'oldshop@example.com', JSON.stringify(set1.body).slice(0, 140));

    const oldByEmail = await request('POST', '/api/auth/login', { email: 'oldshop@example.com', password: 'old-pass-1' });
    ok('补了邮箱后，邮箱与老账号名都能登录',
      oldByEmail.status === 403 && oldByEmail.body.code === 'NOT_AUTHORIZED',
      oldByEmail.status + ':' + oldByEmail.body.code);
    const oldByName = await request('POST', '/api/auth/login', { username: 'oldshop', password: 'old-pass-1' });
    ok('原账号名登录未被破坏', oldByName.status === 403 && oldByName.body.code === 'NOT_AUTHORIZED', oldByName.body.code);

    const dup = await request('POST', '/api/admin/user/email',
      { username: 'oldshop', email: 'alice.chen@example.com' }, SA);
    ok('邮箱不能跨账号复用', dup.status === 400 && dup.body.code === 'EXISTS', dup.body.code);

    const badEmail = await request('POST', '/api/admin/user/email',
      { username: 'oldshop', email: 'still-not-an-email' }, SA);
    ok('补邮箱时格式错误被拒', badEmail.status === 400 && badEmail.body.code === 'INVALID', badEmail.body.code);

    const noSuch = await request('POST', '/api/admin/user/email',
      { username: 'nobody-here', email: 'x@example.com' }, SA);
    ok('给不存在的账号补邮箱如实报 NOT_FOUND', noSuch.status === 404 && noSuch.body.code === 'NOT_FOUND',
      noSuch.status + ':' + noSuch.body.code);

    // ------------------------------------------------------------
    section('G. 品牌与默认规则包是全国口径');
    // ------------------------------------------------------------
    const rp = await request('GET', '/api/system/rulepack', undefined, SA);
    ok('平台品牌为「外贸系统」，不随规则包变化',
      rp.body.brand && rp.body.brand.title === '外贸系统', rp.body.brand && rp.body.brand.title);
    ok('默认规则包是全国通用包', rp.body.currentId === 'general-cn', rp.body.currentId);
    ok('一句话定位随接口返回（前后端不各写一份）',
      rp.body.tagline && /不懂电商/.test(rp.body.tagline.slogan) && /第一单/.test(rp.body.tagline.bottomLine),
      JSON.stringify(rp.body.tagline));

    // ------------------------------------------------------------
    section('H. 负责人直接重置密码（本阶段没有邮件服务时的主通路）');
    // ------------------------------------------------------------
    // 造一个「已开通、且已经登录着」的账号，才能验证重置会把人踢下线
    const targetEmail = 'reset-target-' + Date.now() + '@example.com';
    const regT = await request('POST', '/api/auth/register', { email: targetEmail, password: 'target-pass-1', displayName: '被重置的店' });
    ok('准备：新账号注册成功', regT.status === 200 && regT.body.ok === true, regT.status + ':' + regT.body.code);
    const azT = await request('POST', '/api/admin/authorize',
      { username: targetEmail, authorized: true, months: 12, paymentMethod: 'wechat_qr', paymentAmount: 299 }, SA);
    ok('准备：账号已开通', azT.status === 200 && azT.body.ok === true, azT.status + ':' + azT.body.code);

    const tLogin1 = await request('POST', '/api/auth/login', { email: targetEmail, password: 'target-pass-1' });
    ok('准备：用原密码登录成功，且此时不是临时密码',
      tLogin1.status === 200 && tLogin1.body.ok === true && tLogin1.body.mustChangePassword === false,
      JSON.stringify({ status: tLogin1.status, must: tLogin1.body.mustChangePassword }));

    // 先让这个账号申请一次找回密码，验证「负责人重置会把旧码作废」
    await request('POST', '/api/auth/password-reset/request', { email: targetEmail });

    const rs = await request('POST', '/api/admin/user/reset-password', { username: targetEmail }, SA);
    const tempPwd = rs.body.temporaryPassword;
    ok('负责人重置成功，返回一次性临时口令（24 位）',
      rs.status === 200 && rs.body.ok === true && rs.body.generated === true &&
      typeof tempPwd === 'string' && tempPwd.length === 24,
      JSON.stringify({ status: rs.status, gen: rs.body.generated, len: tempPwd ? tempPwd.length : 0 }));
    ok('重置同时吊销了该账号已登录的会话',
      rs.body.revokedSessions >= 1, 'revoked=' + rs.body.revokedSessions);
    ok('重置作废了该账号还没用掉的找回码',
      rs.body.clearedResets >= 1, 'cleared=' + rs.body.clearedResets);
    ok('返回里明确提示「只显示一次、要让对方改密」',
      /只显示这一次/.test(rs.body.note || '') && /改/.test(rs.body.note || ''), rs.body.note);

    // 旧密码必须失效
    const oldLogin = await request('POST', '/api/auth/login', { email: targetEmail, password: 'target-pass-1' });
    ok('旧密码立即失效（401 AUTH）', oldLogin.status === 401 && oldLogin.body.code === 'AUTH',
      oldLogin.status + ':' + oldLogin.body.code);
    // 旧会话必须失效
    const stale = await request('GET', '/api/session', undefined, tLogin1.body.token);
    ok('旧会话立即失效（401 NO_SESSION）', stale.status === 401 && stale.body.code === 'NO_SESSION',
      stale.status + ':' + (stale.body && stale.body.code));
    // 旧的找回码不能再改密码
    const oldCode = await request('POST', '/api/auth/password-reset/confirm',
      { email: targetEmail, code: '000000', newPassword: 'whatever-1' });
    ok('旧的找回码已被清掉（提示没有待用码，而不是「码不对」）',
      oldCode.status === 400 && /没有待用的重置码/.test(oldCode.body.msg || ''), oldCode.body.msg);

    // 临时口令可用，并标记必须改密
    const tLogin2 = await request('POST', '/api/auth/login', { email: targetEmail, password: tempPwd });
    ok('临时口令能登录，并带「必须改密」标记',
      tLogin2.status === 200 && tLogin2.body.ok === true && tLogin2.body.mustChangePassword === true,
      JSON.stringify({ status: tLogin2.status, must: tLogin2.body.mustChangePassword }));

    // 本人改密后标记清除
    const chg = await request('POST', '/api/auth/password',
      { oldPassword: tempPwd, newPassword: 'brand-new-pass-9' }, tLogin2.body.token);
    ok('本人改密成功', chg.status === 200 && chg.body.ok === true, chg.status + ':' + chg.body.code);
    const tLogin3 = await request('POST', '/api/auth/login', { email: targetEmail, password: 'brand-new-pass-9' });
    ok('本人改密后「必须改密」标记清除',
      tLogin3.status === 200 && tLogin3.body.mustChangePassword === false, String(tLogin3.body.mustChangePassword));

    // 负责人也可以直接指定新密码（此时不回显）
    const rs2 = await request('POST', '/api/admin/user/reset-password',
      { username: targetEmail, newPassword: 'boss-set-this-1' }, SA);
    ok('负责人指定新密码时不回显密码本身',
      rs2.status === 200 && rs2.body.ok === true && rs2.body.generated === false && rs2.body.temporaryPassword === null,
      JSON.stringify({ gen: rs2.body.generated, temp: rs2.body.temporaryPassword }));
    const tLogin4 = await request('POST', '/api/auth/login', { email: targetEmail, password: 'boss-set-this-1' });
    ok('负责人指定的新密码能登录', tLogin4.status === 200 && tLogin4.body.ok === true, tLogin4.status);

    // 权限：非超管不能重置别人
    const forbid = await request('POST', '/api/admin/user/reset-password', { username: targetEmail }, tLogin4.body.token);
    ok('普通用户调用重置接口被拒（403）', forbid.status === 403, forbid.status + ':' + (forbid.body && forbid.body.code));
    // 不存在的账号如实报
    const nf = await request('POST', '/api/admin/user/reset-password', { username: 'no-such-account-xyz' }, SA);
    ok('重置不存在的账号如实报 NOT_FOUND', nf.status === 404 && nf.body.code === 'NOT_FOUND', nf.status + ':' + nf.body.code);
    // 审计链不得出现明文口令
    const chainTxt = fs.readFileSync(path.join(DATA, 'hashchain.ndjson'), 'utf8');
    ok('审计链里没有明文临时口令', chainTxt.indexOf(tempPwd) < 0, 'len=' + tempPwd.length);
    ok('审计链里没有明文新密码', chainTxt.indexOf('boss-set-this-1') < 0, 'checked');

    // ------------------------------------------------------------
    section('I. 平台名称 / 一句话 / 页脚那句话可以改（不用动代码）');
    // ------------------------------------------------------------
    const pub0 = await request('GET', '/api/config/public');
    ok('公开配置里带品牌与标语（登录页无需登录也能显示对的名字）',
      pub0.status === 200 && pub0.body.brand && pub0.body.brand.title === '外贸系统' &&
      pub0.body.tagline && /不懂电商/.test(pub0.body.tagline.slogan),
      JSON.stringify(pub0.body.brand || null));

    const setB = await request('POST', '/api/admin/brand', {
      title: '越洋集市', mark: '洋', subtitle: '把中国货卖到全世界',
      slogan: '从选品到报关，一步一步带你走', bottomLine: '先跑通第一单，再谈放大'
    }, SA);
    ok('负责人改名称与标语成功',
      setB.status === 200 && setB.body.ok === true && setB.body.brand.title === '越洋集市' &&
      setB.body.tagline.bottomLine === '先跑通第一单，再谈放大',
      JSON.stringify(setB.body.brand || null));

    const pub1 = await request('GET', '/api/config/public');
    ok('改完公开配置立刻是新的（登录页会显示新名字）',
      pub1.body.brand.title === '越洋集市' && pub1.body.tagline.slogan === '从选品到报关，一步一步带你走',
      pub1.body.brand.title);

    const rp2 = await request('GET', '/api/system/rulepack', undefined, SA);
    ok('规则包接口里的品牌也一起变（全站只有一个来源）',
      rp2.body.brand.title === '越洋集市' && rp2.body.tagline.slogan === '从选品到报关，一步一步带你走',
      rp2.body.brand.title);

    const partial = await request('POST', '/api/admin/brand', { slogan: '换一句新的' }, SA);
    ok('只改一句话时，名称与其它字段保持不变',
      partial.body.brand.title === '越洋集市' &&
      partial.body.tagline.slogan === '换一句新的' &&
      partial.body.tagline.bottomLine === '先跑通第一单，再谈放大',
      JSON.stringify(partial.body.tagline));

    const blank = await request('POST', '/api/admin/brand', { title: '   ' }, SA);
    ok('名称传空白时保留原名称，不会被清空',
      blank.body.brand.title === '越洋集市', blank.body.brand.title);

    const brandDisk = JSON.parse(fs.readFileSync(path.join(DATA, 'brand.json'), 'utf8'));
    ok('品牌文案真实落盘（data/brand.json），重启后仍是新的',
      brandDisk.title === '越洋集市' && brandDisk.slogan === '换一句新的', JSON.stringify(brandDisk).slice(0, 120));

    const noAuthBrand = await request('POST', '/api/admin/brand', { title: '随便改' });
    ok('未登录不能改品牌（401）', noAuthBrand.status === 401, noAuthBrand.status + ':' + (noAuthBrand.body && noAuthBrand.body.code));

    // 超长输入被截断，不会把界面撑坏
    const longB = await request('POST', '/api/admin/brand', { title: '名'.repeat(80) }, SA);
    ok('名称超长自动截断到 24 字以内（不会撑坏导航）',
      longB.status === 200 && longB.body.brand.title.length <= 24, 'len=' + longB.body.brand.title.length);

    // ------------------------------------------------------------
    section('J. 严格模式：关键写必须写清原因，且界面能就地补');
    // ------------------------------------------------------------
    // 这条修的是一个真缺陷：开启严格模式后，开通 / 续期 / 重置密码直接失败，
    // 而界面上没有任何地方能填「变更原因」—— 功能被自己的合规开关锁死。
    const strictOn = await request('POST', '/api/admin/config', { strictChangeContext: true }, SA);
    ok('准备：开启「关键操作必须写清原因」', strictOn.status === 200 && strictOn.body.ok === true &&
      strictOn.body.config && strictOn.body.config.strictChangeContext === true,
      JSON.stringify(strictOn.body.config || {}).slice(0, 100));

    const gateUser = 'strict-probe-' + Date.now() + '@example.com';
    await request('POST', '/api/auth/register', { email: gateUser, password: 'strict-pass-1' });

    const noCtx = await request('POST', '/api/admin/authorize',
      { username: gateUser, authorized: true, months: 12, paymentMethod: 'wechat_qr', paymentAmount: 299 }, SA);
    ok('严格模式下「开通账号」不带原因被拒绝（CONTEXT_REQUIRED）',
      noCtx.status >= 400 && noCtx.body.code === 'CONTEXT_REQUIRED',
      noCtx.status + ':' + noCtx.body.code);

    const noCtxReset = await request('POST', '/api/admin/user/reset-password', { username: gateUser }, SA);
    ok('严格模式下「重置密码」不带原因同样被拒绝',
      noCtxReset.status >= 400 && noCtxReset.body.code === 'CONTEXT_REQUIRED',
      noCtxReset.status + ':' + noCtxReset.body.code);

    // 界面走的就是这条路：先建一条变更上下文，再带 changeContextId 重试
    const ctx = await request('POST', '/api/changes', {
      title: '开通账号：' + gateUser, why: '客户已扫码付款，核对到账', impact: '只影响该账号的登录与使用', author: 'superadmin'
    }, SA);
    const ctxId = ctx.body && ctx.body.change && ctx.body.change.id;
    ok('能创建变更上下文并拿到 id', ctx.status === 200 && !!ctxId, String(ctxId));

    const withCtx = await request('POST', '/api/admin/authorize',
      { username: gateUser, authorized: true, months: 12, paymentMethod: 'wechat_qr', paymentAmount: 299, changeContextId: ctxId }, SA);
    ok('带上变更原因后「开通账号」成功',
      withCtx.status === 200 && withCtx.body.ok === true, withCtx.status + ':' + withCtx.body.code);

    const withCtx2 = await request('POST', '/api/admin/user/reset-password',
      { username: gateUser, changeContextId: ctxId }, SA);
    ok('带上变更原因后「重置密码」成功，并返回一次性临时口令',
      withCtx2.status === 200 && withCtx2.body.ok === true && (withCtx2.body.temporaryPassword || '').length === 24,
      withCtx2.status + ':' + (withCtx2.body.temporaryPassword || '').length);

    const ctxList = await request('GET', '/api/changes', undefined, SA);
    ok('变更原因被真实记录下来（事后查得到）',
      ctxList.status === 200 && JSON.stringify(ctxList.body).indexOf(ctxId) >= 0,
      'changes=' + ((ctxList.body && ctxList.body.changes && ctxList.body.changes.length) || 0));

    const strictOff = await request('POST', '/api/admin/config', { strictChangeContext: false }, SA);
    ok('恢复为默认（不强制写原因），避免影响后续操作',
      strictOff.status === 200 && strictOff.body.config.strictChangeContext === false,
      String(strictOff.body.config && strictOff.body.config.strictChangeContext));

  } finally {
    try { child.kill(); } catch (e) { }
    await sleep(400);
  }

  console.log('\n' + '='.repeat(58));
  console.log('邮箱注册 / 登录 / 找回密码：通过 ' + pass + ' / 失败 ' + fail);
  console.log('='.repeat(58));
  process.exit(fail ? 1 : 0);
})().catch(e => {
  console.error('❌ 套件异常：' + (e && e.stack || e));
  process.exit(1);
});
