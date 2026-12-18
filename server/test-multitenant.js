// ============================================================
// test-multitenant.js — 收费多租户模型 真实端到端测试
// ------------------------------------------------------------
// 这个测试针对真实付费场景：平台有很多不同用户，各扫码付费、
// 由 Super Admin 授权后使用平台。核心断言：
//   1. 注册 → 未激活 → 登录被门控 → 管理员授权 → 可登录
//   2. 【用户间数据隔离】A 看不到 B 的结算/报关/物流/Listing
//   3. 【越权写被拒】A 无法删除/修改 B 的记录
//   4. 【核心付费能力必须登录】未登录调 listing/build、redline/scan → 401
//   5. 【订阅到期即失效】过期用户登录被拒、会话立即失效
//   6. 【平台主可见全部】Super Admin 能看所有用户数据并按用户过滤
//   7. 【KPI 是真实数据】仪表盘数字来自本人真实记录，不是写死的
// ============================================================
require('./test-setup');   // 固定测试用超管种子口令（必须在 require auth/platform 之前）
const { dataDir: DATA } = require('./test-isolate');   // 独立数据目录：不删除任何共享文件
const fs = require('fs');
const path = require('path');
const http = require('http');


let pass = 0, fail = 0;
function ok(name, cond) { if (cond) { pass++; console.log('  ✅', name); } else { fail++; console.log('  ❌', name); } }

const { server } = require('./platform-api');

function req(method, p, body, token) {
  return new Promise((resolve, reject) => {
    const data = body ? JSON.stringify(body) : null;
    const r = http.request({
      host: '127.0.0.1', port: server.address().port, path: p, method,
      headers: Object.assign({ 'Content-Type': 'application/json' }, token ? { authorization: 'Bearer ' + token } : {})
    }, res => {
      let d = ''; res.on('data', c => d += c);
      res.on('end', () => { try { resolve({ status: res.statusCode, body: JSON.parse(d) }); } catch (e) { reject(e); } });
    });
    r.on('error', reject); if (data) r.write(data); r.end();
  });
}

(async () => {
  await new Promise((r, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', () => { server.off('error', reject); r(); }); });

  console.log('[A] 付费门控：注册 → 未激活 → 授权 → 可登录');
  const admin = await req('POST', '/api/auth/login', { username: 'superadmin', password: process.env.SUPERADMIN_PWD });
  ok('Super Admin 可登录', admin.body.ok === true && !!admin.body.token);
  const A = admin.body.token;

  // 两个真实付费用户，各自扫码付费后被授权
  for (const u of ['tashi', 'lhamo']) {
    const reg = await req('POST', '/api/auth/register', { username: u, password: 'pass123', displayName: u });
    ok(`${u} 注册成功且默认未激活`, reg.body.ok === true && reg.body.user.authorized === false);
    const blocked = await req('POST', '/api/auth/login', { username: u, password: 'pass123' });
    ok(`${u} 未授权登录被拦截`, blocked.body.ok === false && blocked.body.code === 'NOT_AUTHORIZED');
    const authz = await req('POST', '/api/admin/authorize', {
      username: u, authorized: true, paymentMethod: 'wechat_qr',
      paymentNote: '扫码支付 ¥299', paymentAmount: 299, months: 12
    }, A);
    ok(`${u} 管理员授权成功`, authz.body.ok === true && authz.body.user.authorized === true);
    ok(`${u} 授权记录了付费金额与到期日`, authz.body.user.paymentAmount === 299 && !!authz.body.user.expiresAt);
  }

  const tashi = (await req('POST', '/api/auth/login', { username: 'tashi', password: 'pass123' })).body.token;
  const lhamo = (await req('POST', '/api/auth/login', { username: 'lhamo', password: 'pass123' })).body.token;
  ok('两个付费用户均可登录', !!tashi && !!lhamo);

  console.log('\n[B] 用户间数据隔离（关键回归：曾经 A 能看到 B 的钱）');
  const sAdd = await req('POST', '/api/settlement/add', {
    platform: 'Etsy', currency: 'USD', grossAmount: 100, fxRate: 7.2, note: 'TASHI-SECRET-001'
  }, tashi);
  ok('tashi 写入自己的结算单', sAdd.body.ok === true && sAdd.body.settlement.owner === 'tashi');

  const cAdd = await req('POST', '/api/customs/add', {
    items: [{ nameCn: '藏银手镯', nameEn: 'Silver Bangle', qty: 1, weightKg: 0.1, amountUsd: 35 }]
  }, lhamo);
  ok('lhamo 写入自己的报关批次', cAdd.body.ok === true && cAdd.body.batch.owner === 'lhamo');

  const lAdd = await req('POST', '/api/logistics/add', {
    carrier: '4PX', service: '联邮通挂号', weightKg: 0.5, toCountry: '美国', toName: 'John'
  }, lhamo);
  ok('lhamo 写入自己的运单', lAdd.body.ok === true && lAdd.body.shipment.owner === 'lhamo');

  const lList = await req('GET', '/api/settlement/list', null, lhamo);
  ok('lhamo 看不到 tashi 的结算单', lList.body.ok === true && lList.body.settlements.length === 0);
  ok('lhamo 响应中不含 TASHI-SECRET-001', !JSON.stringify(lList.body).includes('TASHI-SECRET-001'));

  const tList = await req('GET', '/api/customs/list', null, tashi);
  ok('tashi 看不到 lhamo 的报关批次', tList.body.ok === true && tList.body.batches.length === 0);

  const tShip = await req('GET', '/api/logistics/list', null, tashi);
  ok('tashi 看不到 lhamo 的运单', tShip.body.ok === true && tShip.body.shipments.length === 0);

  console.log('\n[C] 越权写被拒');
  const sid = sAdd.body.settlement.id;
  const del = await req('POST', '/api/settlement/remove', { id: sid }, lhamo);
  ok('lhamo 删除 tashi 结算单 → FORBIDDEN', del.body.ok === false && del.body.code === 'FORBIDDEN');
  const upd = await req('POST', '/api/settlement/update', { id: sid, grossAmount: 9999 }, lhamo);
  ok('lhamo 修改 tashi 结算单 → FORBIDDEN', upd.body.ok === false && upd.body.code === 'FORBIDDEN');
  const stillThere = await req('GET', '/api/settlement/list', null, tashi);
  ok('tashi 的结算单未被篡改', stillThere.body.settlements[0].grossAmount === 100);

  console.log('\n[D] 核心付费能力必须登录（付费门控）');
  const noAuthBuild = await req('POST', '/api/listing/build', { items: [{ type: '藏银吊坠' }] });
  ok('未登录 listing/build → 401', noAuthBuild.status === 401);
  const noAuthScan = await req('POST', '/api/redline/scan', { text: '唐卡' });
  ok('未登录 redline/scan → 401', noAuthScan.status === 401);
  const noAuthSave = await req('POST', '/api/listing/save', { title: 'x', desc: 'y' });
  ok('未登录 listing/save → 401', noAuthSave.status === 401);
  const authBuild = await req('POST', '/api/listing/build', { items: [{ type: '藏银吊坠' }] }, tashi);
  ok('已登录用户可正常生成 Listing', authBuild.body.ok === true && authBuild.body.listings.length === 1);

  console.log('\n[E] Listing 资产库：隔离 + 红线后端强制');
  const save = await req('POST', '/api/listing/save', {
    title: 'Tibetan Silver Bangle', desc: 'handmade silver bangle', type: '藏银手镯', price: 35
  }, tashi);
  ok('tashi 保存 Listing 成功并归属本人', save.body.ok === true && save.body.listing.owner === 'tashi');
  const lListings = await req('GET', '/api/listing/list', null, lhamo);
  ok('lhamo 看不到 tashi 的 Listing', lListings.body.ok === true && lListings.body.listings.length === 0);
  const badSave = await req('POST', '/api/listing/save', {
    title: 'Buddha statue thangka', desc: 'hand carved buddha statue'
  }, tashi);
  ok('后端强制红线：命中宗教词不可保存', badSave.body.ok === false && badSave.body.code === 'BLOCKED');

  console.log('\n[F] 平台主（Super Admin）跨用户可见');
  const all = await req('GET', '/api/settlement/list', null, A);
  ok('平台主可见全部用户的结算单', all.body.ok === true && all.body.settlements.length === 1);
  const filtered = await req('GET', '/api/settlement/list?owner=tashi', null, A);
  ok('平台主可按用户过滤（tashi）', filtered.body.ok === true && filtered.body.settlements.length === 1);
  const filteredNone = await req('GET', '/api/settlement/list?owner=lhamo', null, A);
  ok('平台主按 lhamo 过滤 → 空（其无结算单）', filteredNone.body.ok === true && filteredNone.body.settlements.length === 0);
  const normalUserTriesOwner = await req('GET', '/api/settlement/list?owner=tashi', null, lhamo);
  ok('普通用户用 ?owner= 无法越权（仍只看自己）', normalUserTriesOwner.body.ok === true && normalUserTriesOwner.body.settlements.length === 0);

  console.log('\n[G] KPI 是真实数据（不是写死的假数字）');
  const kpiT = await req('GET', '/api/dashboard/kpi', null, tashi);
  ok('tashi KPI 反映其真实记录', kpiT.body.ok === true && kpiT.body.kpi.settlements === 1 && kpiT.body.kpi.listingsTotal === 1 && kpiT.body.kpi.cnyNet === 720);
  const kpiL = await req('GET', '/api/dashboard/kpi', null, lhamo);
  ok('lhamo KPI 不含 tashi 的数据', kpiL.body.ok === true && kpiL.body.kpi.settlements === 0 && kpiL.body.kpi.listingsTotal === 0 && kpiL.body.kpi.cnyNet === 0);
  ok('lhamo KPI 反映其自己的报关/物流', kpiL.body.kpi.customsBatches === 1 && kpiL.body.kpi.shipments === 1);

  console.log('\n[H] 订阅到期 → 立即失效');
  // 让 tashi 的订阅在过去到期
  const usersFile = path.join(DATA, 'users.json');
  const users = JSON.parse(fs.readFileSync(usersFile, 'utf8'));
  const tu = users.find(u => u.username === 'tashi');
  tu.expiresAt = new Date(Date.now() - 86400000).toISOString();
  fs.writeFileSync(usersFile, JSON.stringify(users, null, 2));
  const expiredLogin = await req('POST', '/api/auth/login', { username: 'tashi', password: 'pass123' });
  ok('过期用户登录被拒（EXPIRED）', expiredLogin.body.ok === false && expiredLogin.body.code === 'EXPIRED');
  const expiredSess = await req('GET', '/api/settlement/list', null, tashi);
  ok('过期用户的旧会话立即失效', expiredSess.status === 401 && expiredSess.body.code === 'EXPIRED');

  console.log('\n[I] 续期与收入概览');
  const renew = await req('POST', '/api/admin/renew', { username: 'tashi', months: 12, paymentAmount: 299 }, A);
  ok('平台主可为过期用户续期', renew.body.ok === true && renew.body.user.authorized === true);
  const renewedLogin = await req('POST', '/api/auth/login', { username: 'tashi', password: 'pass123' });
  ok('续期后可重新登录', renewedLogin.body.ok === true && !!renewedLogin.body.token);
  const rev = await req('GET', '/api/admin/revenue', null, A);
  ok('收入概览统计真实付费额', rev.body.ok === true && rev.body.totalUsers === 2 && rev.body.authorizedUsers === 2 && rev.body.totalRevenueCny === 598);
  const revDenied = await req('GET', '/api/admin/revenue', null, tashi);
  ok('普通用户看不到收入概览', revDenied.status === 403);

  console.log('\n[J] 取消授权 → 立即踢出');
  const revoke = await req('POST', '/api/admin/authorize', { username: 'lhamo', authorized: false }, A);
  ok('取消授权成功', revoke.body.ok === true && revoke.body.user.authorized === false);
  const revokedSess = await req('GET', '/api/settlement/list', null, lhamo);
  ok('被取消授权的用户会话立即失效', revokedSess.status === 401);

  server.close();
  console.log(`\n结果：通过 ${pass} / 失败 ${fail}`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error('测试异常', e); server.close(); process.exit(1); });
