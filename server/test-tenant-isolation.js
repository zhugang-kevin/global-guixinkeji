// ============================================================
// test-tenant-isolation.js — 多租户隔离回归验证
// ------------------------------------------------------------
// 背景：这套件锁死四类曾经真实存在的跨租户缺陷：
//   C4 变更上下文跨租户可见（付费平台的审计轨迹泄漏）
//   C5 供应链货源跨租户可消耗（扣别人库存）
//   H6 对账单导入幂等键跨租户冲突（后者被误判"已导入"→ 静默丢数据）
//   M4 报关批次号跨租户重复（对外标识重复 → 与单一窗口对不上）
//   + 绑定键跨租户覆盖（两个租户同号记录互相抹掉审计绑定）
// 全程使用**独立数据目录**，不污染真实数据。
// ============================================================
const fs = require('fs');
const path = require('path');
const http = require('http');

// 必须在 require 任何业务模块之前设定数据目录（store 在加载时解析）
const TMP_DATA = path.join(require('os').tmpdir(), 'tibet-opc-test-tenant_' + Date.now());
fs.mkdirSync(TMP_DATA, { recursive: true });
process.env.OPC_DATA_DIR = TMP_DATA;
require('./test-setup');

const changes = require('./change-context');
const nodes = require('./ecosystem-nodes');
const pingpong = require('./pingpong-sync');
const customs = require('./customs-core');

let pass = 0, fail = 0;
function ok(name, cond, extra) {
  if (cond) { pass++; console.log('  ✅', name); }
  else { fail++; console.log('  ❌', name, extra === undefined ? '' : ('→ ' + extra)); }
}
function cleanup() {
  try {
    const cached = require.cache[require.resolve('./hashchain')];
    if (cached && cached.exports && typeof cached.exports.closeChainFd === 'function') cached.exports.closeChainFd();
  } catch (e) { /* 未加载则无需关闭 */ }
  for (let i = 0; i < 3; i++) {
    try { fs.rmSync(TMP_DATA, { recursive: true, force: true }); break; }
    catch (e) { /* 句柄偶发占用，重试 */ }
  }
}

// 用 PingPong 真实对账单表头（见 pingpong-sync.js 的 PINGPONG_TEMPLATE）
const CSV = [
  '交易时间,交易类型,交易币种,交易金额(原币),手续费(原币),入账金额(原币),备注',
  '2026-01-05,收款,USD,100,3,97,Etsy订单A001',
  '2026-01-06,提现,USD,0,2,-2,提现至国内账户'
].join('\n');

(async function main() {
  console.log('[A] 变更上下文：跨租户不可见');
  const ctxA = changes.create({ title: 'A 的授权激活', why: '已收款', impact: '仅 A', author: 'A' }, 'tenantA');
  ok('创建变更上下文成功', ctxA.ok === true && !!ctxA.change.id);
  ok('变更上下文记录了 owner', ctxA.change.owner === 'tenantA', ctxA.change.owner);

  const listA = changes.list('tenantA');
  const listB = changes.list('tenantB');
  ok('A 能看到自己的变更上下文', listA.some(c => c.id === ctxA.change.id), 'A n=' + listA.length);
  ok('B 看不到 A 的变更上下文（跨租户隔离）', !listB.some(c => c.id === ctxA.change.id), 'B n=' + listB.length);
  ok('B 用 id 直接 trace 也拿不到', changes.trace(ctxA.change.id, 'tenantB').ok === false);
  ok('B 拿不到 A 的上下文对象', changes.get(ctxA.change.id, 'tenantB') === null);
  ok('超管（owner=*）仍能看到全部', changes.list('*').some(c => c.id === ctxA.change.id));
  ok('owner 缺省时默认不跨租户可见', !changes.list().some(c => c.id === ctxA.change.id));

  console.log('\n[B] 审计绑定：不同租户的同号记录互不覆盖');
  const bindA = changes.bind('listing.save', 'LIST-1', ctxA.change.id, 'tenantA');
  const ctxB = changes.create({ title: 'B 的变更', why: '测试', impact: 'B', author: 'B' }, 'tenantB');
  const bindB = changes.bind('listing.save', 'LIST-1', ctxB.change.id, 'tenantB');
  ok('A 与 B 可以绑定同一个记录号', bindA.ok === true && bindB.ok === true);
  const ctxOfA = changes.contextOf('LIST-1', 'tenantA');
  const ctxOfB = changes.contextOf('LIST-1', 'tenantB');
  ok('A 反查到的是 A 的上下文', !!ctxOfA && ctxOfA.change.id === ctxA.change.id, ctxOfA && ctxOfA.change.id);
  ok('B 反查到的是 B 的上下文（未被覆盖）', !!ctxOfB && ctxOfB.change.id === ctxB.change.id, ctxOfB && ctxOfB.change.id);
  ok('越权：不能用别人的 contextId 给自己的写盖章',
    changes.requireFor('listing.save', ctxA.change.id, 'tenantB').ok === false);

  console.log('\n[C] 供应链：不能消耗他人货源');
  const supA = nodes.addSupply({ product: '藏银吊坠', category: '饰品', artisan: 'A', qtyAvailable: 10, unitCostCny: 20 }, 'tenantA');
  ok('A 创建货源成功', supA.ok === true && !!supA.supply.id);
  const before = nodes.getSupply ? null : null;
  const qtyBefore = JSON.parse(fs.readFileSync(path.join(TMP_DATA, 'supply.json'), 'utf8'))
    .find(x => x.id === supA.supply.id).qtyAvailable;
  const deny = nodes.consumeSupply(supA.supply.id, 3, 'tenantB');
  ok('B 消耗 A 的货源被拒（FORBIDDEN）', deny.ok === false && deny.code === 'FORBIDDEN', JSON.stringify(deny));
  const qtyAfter = JSON.parse(fs.readFileSync(path.join(TMP_DATA, 'supply.json'), 'utf8'))
    .find(x => x.id === supA.supply.id).qtyAvailable;
  ok('被拒后 A 的库存数量没有变化', qtyAfter === qtyBefore, qtyBefore + ' → ' + qtyAfter);
  const allow = nodes.consumeSupply(supA.supply.id, 3, 'tenantA');
  ok('A 自己消耗自己的货源允许', allow.ok === true && allow.supply.qtyAvailable === qtyBefore - 3);
  const byAdmin = nodes.consumeSupply(supA.supply.id, 1, '*');
  ok('超管（owner=*）允许操作', byAdmin.ok === true);

  console.log('\n[D] 对账单导入：幂等键按 owner 隔离');
  const impA = pingpong.syncToSettlement(CSV, { fxRate: 7.2, statementId: 'STMT-001', owner: 'tenantA' });
  ok('A 导入对账单成功', impA.ok === true && impA.imported === 1, JSON.stringify(impA).slice(0, 140));
  const impB = pingpong.syncToSettlement(CSV, { fxRate: 7.2, statementId: 'STMT-001', owner: 'tenantB' });
  ok('B 导入同一 statementId 不被误判为"已导入"', impB.ok === true && impB.skipped !== true && impB.imported === 1,
    JSON.stringify(impB).slice(0, 140));
  const impA2 = pingpong.syncToSettlement(CSV, { fxRate: 7.2, statementId: 'STMT-001', owner: 'tenantA' });
  ok('A 再次导入同一 statementId 仍被幂等跳过', impA2.ok === true && impA2.skipped === true, JSON.stringify(impA2).slice(0, 140));

  console.log('\n[E] 报关批次号：跨租户唯一');
  const bA = customs.addBatch({ declareDate: '2026-01-10', carrier: '顺丰', items: [{ nameCn: '藏银吊坠', nameEn: 'Tibetan Silver Pendant', qty: 2, weightKg: 0.1, amountUsd: 30 }] }, 'tenantA');
  const bB = customs.addBatch({ declareDate: '2026-01-11', carrier: '中通', items: [{ nameCn: '牦牛绒披肩', nameEn: 'Yak Wool Shawl', qty: 1, weightKg: 0.5, amountUsd: 45 }] }, 'tenantB');
  ok('A 与 B 都能创建报关批次', bA.ok === true && bB.ok === true, JSON.stringify(bA).slice(0, 120));
  ok('两个租户的 batchNo 不相同', bA.batch.batchNo !== bB.batch.batchNo, bA.batch.batchNo + ' vs ' + bB.batch.batchNo);
  const allNos = customs.list('*').map(x => x.batchNo);
  ok('全部批次号无重复', new Set(allNos).size === allNos.length, allNos.join(','));

  console.log('\n[F] HTTP 层：列表接口按租户过滤');
  const { server } = require('./platform-api');
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const PORT = server.address().port;
  const req = (method, p, body, token) => new Promise((resolve, reject) => {
    const data = body ? JSON.stringify(body) : null;
    const headers = { 'Content-Type': 'application/json' };
    if (token) headers.authorization = 'Bearer ' + token;
    const r = http.request({ host: '127.0.0.1', port: PORT, path: p, method, headers }, (res) => {
      let b = '';
      res.on('data', c => b += c);
      res.on('end', () => { let j = null; try { j = JSON.parse(b); } catch (e) { } resolve({ status: res.statusCode, body: j }); });
    });
    r.on('error', reject);
    if (data) r.write(data);
    r.end();
  });
  const login = async (u, p) => (await req('POST', '/api/auth/login', { username: u, password: p })).body.token;
  const saLogin = await req('POST', '/api/auth/login', { username: 'superadmin', password: process.env.SUPERADMIN_PWD });
  ok('超管可登录（隔离数据目录内自动播种）', saLogin.status === 200 && !!saLogin.body.token,
    'status=' + saLogin.status + ' body=' + JSON.stringify(saLogin.body).slice(0, 120));
  const saTok = saLogin.body.token;
  const regA = await req('POST', '/api/auth/register', { username: 'tenant-a', password: 'tenantA-pwd', displayName: '租户A' }, saTok);
  const regB = await req('POST', '/api/auth/register', { username: 'tenant-b', password: 'tenantB-pwd', displayName: '租户B' }, saTok);
  ok('两个租户账号可注册', regA.status === 200 && regB.status === 200,
    'A=' + JSON.stringify(regA.body).slice(0, 90) + ' B=' + JSON.stringify(regB.body).slice(0, 90));
  const authA = await req('POST', '/api/admin/authorize', { username: 'tenant-a', authorized: true, paymentAmount: 299, months: 12 }, saTok);
  const authB = await req('POST', '/api/admin/authorize', { username: 'tenant-b', authorized: true, paymentAmount: 299, months: 12 }, saTok);
  ok('两个租户账号可被授权激活', authA.status === 200 && authB.status === 200,
    'A=' + JSON.stringify(authA.body).slice(0, 90));
  const tokA = await login('tenant-a', 'tenantA-pwd');
  const tokB = await login('tenant-b', 'tenantB-pwd');
  ok('两个租户都能登录', !!tokA && !!tokB, 'A=' + !!tokA + ' B=' + !!tokB);

  await req('POST', '/api/changes', { title: 'A 的变更', why: '测试', impact: '仅 A', author: 'tenant-a' }, tokA);
  const chA = await req('GET', '/api/changes', null, tokA);
  const chB = await req('GET', '/api/changes', null, tokB);
  ok('HTTP：租户 A 能看到自己的变更上下文', (chA.body.changes || []).length >= 1, 'n=' + (chA.body.changes || []).length);
  ok('HTTP：租户 B 看不到 A 的变更上下文', (chB.body.changes || []).length === 0, 'n=' + (chB.body.changes || []).length);
  const chSA = await req('GET', '/api/changes', null, saTok);
  ok('HTTP：超管能看到全部变更上下文', (chSA.body.changes || []).length >= 1, 'n=' + (chSA.body.changes || []).length);

  await req('POST', '/api/nodes/supply/add', { product: 'A 的货', category: '饰品', artisan: 'A', qtyAvailable: 5, unitCostCny: 10 }, tokA);
  const supListA = await req('GET', '/api/nodes/supply', null, tokA);
  const supListB = await req('GET', '/api/nodes/supply', null, tokB);
  ok('HTTP：货源列表按租户隔离',
    (supListA.body.supply || []).length >= 1 && (supListB.body.supply || []).length === 0,
    'A=' + (supListA.body.supply || []).length + ' B=' + (supListB.body.supply || []).length);

  server.close();
  cleanup();
  console.log('\n' + '='.repeat(56));
  console.log('多租户隔离验证：通过 ' + pass + ' / 失败 ' + fail);
  console.log('='.repeat(56));
  process.exit(fail ? 1 : 0);
})().catch((e) => {
  console.error('\n❌ 套件异常终止：', (e && e.stack) || e);
  cleanup();
  process.exit(1);
});

// 必须最后注册：observability / platform-api 在进程退出时会 flush 并重新写出
// metrics.json；若它们晚于 cleanup 执行，就会出现「目录删了又被重建」的假清理。
process.on('exit', cleanup);
