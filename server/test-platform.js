// test-platform.js — 红线 + 访问授权 全链路真实测试（零依赖）
require('./test-setup');   // 固定测试用超管种子口令（必须在 require auth/platform 之前）
const { dataDir: DATA } = require('./test-isolate');   // 独立数据目录：不删除任何共享文件
const fs = require('fs');
const path = require('path');
const http = require('http');
const core = require('./redline-core');
const auth = require('./auth-core');

let pass = 0, fail = 0;
function ok(name, cond) { if (cond) { pass++; console.log('  ✅', name); } else { fail++; console.log('  ❌', name); } }

// ============ A. 红线核心 ============
console.log('[A] 红线过滤核心');
ok('唐卡拦截', core.scanRedline('唐卡 手绘').block === true);
ok('佛像拦截(英文)', core.scanRedline('buddha statue').block === true);
ok('藏香拦截', core.scanRedline('藏香 incense').block === true);
ok('木碗 wood 不拦截', (() => { const r = core.scanRedline('核桃木碗'); return r.wood === true && r.block === false; })());
ok('正常条目通过', core.scanRedline('藏银吊坠 几何纹').block === false);
const L = core.buildListing({ type: '藏银吊坠', material: '925银+藏银', craft: '手工錾刻', use: '礼物', price: '32' });
ok('组合材质拆译', /925 sterling silver \+ Tibetan silver alloy/.test(L.title));
ok('标题无中文', !/[一-龥]/.test(L.title));
ok('tags无中文', !/[一-龥]/.test(L.tags.join(' ')));

// ============ B. 访问授权（端到端） ============
console.log('[B] 访问授权 + 付费门控');
const { server } = require('./platform-api');
function req(method, path, body, token) {
  return new Promise((resolve, reject) => {
    const data = body ? JSON.stringify(body) : null;
    const r = http.request({ host: '127.0.0.1', port: server.address().port, path, method, headers: Object.assign({ 'Content-Type': 'application/json' }, token ? { authorization: 'Bearer ' + token } : {}) }, res => {
      let d = ''; res.on('data', c => d += c); res.on('end', () => { try { resolve({ status: res.statusCode, body: JSON.parse(d) }); } catch (e) { reject(e); } });
    });
    r.on('error', reject); if (data) r.write(data); r.end();
  });
}
(async () => {
  await new Promise((r, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', () => { server.off('error', reject); r(); }); });
  const health = await req('GET', '/health');
  ok('健康检查版本号与 package.json 一致', health.status === 200 && health.body.ok === true && health.body.version === require('./package.json').version, health.body && health.body.version);

  // 1) 超级管理员登录（默认账号）
  const adminLogin = await req('POST', '/api/auth/login', { username: 'superadmin', password: process.env.SUPERADMIN_PWD });
  ok('超级管理员可登录', adminLogin.body.ok === true && adminLogin.body.token);
  const adminToken = adminLogin.body.token;

  // 2) 终端用户自助注册 → 默认未授权
  const reg = await req('POST', '/api/auth/register', { username: 'tsering', password: 'pay12345', displayName: '拉萨·卓玛手作' });
  ok('终端用户注册成功', reg.body.ok === true && reg.body.user.authorized === false);

  // 3) 未授权用户登录 → 被门控拦截
  const blockedLogin = await req('POST', '/api/auth/login', { username: 'tsering', password: 'pay12345' });
  ok('未授权登录被拦截(NOT_AUTHORIZED)', blockedLogin.body.ok === false && blockedLogin.body.code === 'NOT_AUTHORIZED');

  // 4) 错误密码 → AUTH
  const badPwd = await req('POST', '/api/auth/login', { username: 'tsering', password: 'wrong' });
  ok('密码错误被拒(AUTH)', badPwd.body.ok === false && badPwd.body.code === 'AUTH');

  // 5) 超级管理员授权该用户（模拟"已扫码付费后"的激活）
  const authz = await req('POST', '/api/admin/authorize', { username: 'tsering', authorized: true, paymentMethod: '微信个人收款码', paymentNote: '已扫码支付 ¥299' }, adminToken);
  ok('超级管理员授权成功', authz.body.ok === true && authz.body.user.authorized === true);

  // 6) 授权后用户可登录
  const okLogin = await req('POST', '/api/auth/login', { username: 'tsering', password: 'pay12345' });
  ok('授权后用户可登录', okLogin.body.ok === true && okLogin.body.token);

  // 7) 普通用户不能调管理员接口
  const noPerm = await req('GET', '/api/admin/users', null, okLogin.body.token);
  ok('普通用户无管理员权限', noPerm.body.ok === false && noPerm.body.code === 'FORBIDDEN');

  // 8) 超级管理员可列用户
  const list = await req('GET', '/api/admin/users', null, adminToken);
  ok('管理员列用户含 tsering', list.body.ok === true && list.body.users.some(u => u.username === 'tsering'));

  // 9) 取消授权 → 会话被吊销
  await req('POST', '/api/admin/authorize', { username: 'tsering', authorized: false }, adminToken);
  const revokedLogin = await req('POST', '/api/auth/login', { username: 'tsering', password: 'pay12345' });
  ok('取消授权后再登录被拦截', revokedLogin.body.ok === false && revokedLogin.body.code === 'NOT_AUTHORIZED');

  // 10) 公开收款配置可读（供注册页展示个人收款码）
  const cfg = await req('GET', '/api/config/public');
  ok('公开收款说明可读', cfg.body.ok === true && typeof cfg.body.paymentNote === 'string');

  // 11) 红线接口：付费门控（未登录 401），已登录可用
  const noAuthScan = await req('POST', '/api/redline/scan', { items: [{ type: '佛像' }, { type: '藏银吊坠' }] });
  ok('未登录红线扫描被拒(401)', noAuthScan.status === 401);
  const scan = await req('POST', '/api/redline/scan', { items: [{ type: '佛像' }, { type: '藏银吊坠' }] }, adminToken);
  ok('scan summary 正确', scan.body.summary && scan.body.summary.total === 2 && scan.body.summary.blocked === 1);

  // 12) Listing 生成同样需要登录（核心付费能力）
  const noAuthBuild = await req('POST', '/api/listing/build', { items: [{ type: '藏银吊坠' }] });
  ok('未登录 Listing 生成被拒(401)', noAuthBuild.status === 401);

  server.close();
  console.log(`\n结果：通过 ${pass} / 失败 ${fail}`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error('测试异常', e); process.exit(1); });
