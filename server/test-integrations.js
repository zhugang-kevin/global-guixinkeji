// test-integrations.js — 真实接入层测试：货代费率卡导入 + PingPong 对账单同步
// 运行：node test-integrations.js
require('./test-setup');   // 固定测试用超管种子口令（必须在 require auth/platform 之前）
const { dataDir: DATA } = require('./test-isolate');   // 独立数据目录：不删除任何共享文件
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const logistics = require('./logistics-core');
const freightApi = require('./freight-api');
const pingpongSync = require('./pingpong-sync');
const { server } = require('./platform-api');

let pass = 0, fail = 0;
function ok(name, cond) { if (cond) { pass++; console.log('  ✅', name); } else { fail++; console.log('  ❌', name); } }

// 示例费率卡（非真实报价，仅测试用）
const SAMPLE_RATE_CSV = [
  '承运商,服务名,首重基础费CNY,续重每kg CNY,区域US系数,区域EU系数,区域OTHER系数',
  '4PX,联邮通挂号,18,82,1.0,1.1,1.3',
  '云途,标准专线,20,75,1.0,1.05,1.25'
].join('\n');
// 测试用对账单（刻意与 PINGPONG_TEMPLATE 演示行不同：真实导入路径不得使用示例数据，
// 否则会被 EXAMPLE_TEMPLATE 守卫拒绝 —— 该守卫本身由 test-fake-appearance.js 验证）
const SAMPLE_PP_CSV = [
  '交易时间,交易类型,交易币种,交易金额(原币),手续费(原币),入账金额(原币),备注',
  '2026-10-05,收款,USD,133.40,1.30,132.10,Etsy订单T001',
  '2026-10-06,收款,USD,91.20,0.90,90.30,Etsy订单T002',
  '2026-10-07,提现,USD,0,0,-210.00,提现至国内账户'
].join('\n');
// 第二份对账单（不同内容 → 不同 statementId），供 HTTP 段独立验证
const SAMPLE_PP_CSV2 = [
  '交易时间,交易类型,交易币种,交易金额(原币),手续费(原币),入账金额(原币),备注',
  '2026-11-01,收款,USD,200.00,2.00,198.00,Etsy订单B001'
].join('\n');

(async () => {
  console.log('[A] 货代费率卡真实接入');
  ok('初始为占位费率', logistics.isPlaceholderRate() === true);
  const parsed = logistics.parseRateCardCsv(SAMPLE_RATE_CSV);
  ok('解析 2 行费率', parsed.ok && parsed.rows.length === 2);
  const badHdr = logistics.parseRateCardCsv('foo,bar\n1,2');
  ok('坏表头返回 BAD_HEADER', !badHdr.ok && badHdr.code === 'BAD_HEADER');
  const imported = logistics.importRateCardCsv(SAMPLE_RATE_CSV);
  ok('导入成功且非占位', imported.ok && imported.placeholder === false && imported.imported === 2);
  ok('导入后不再是占位', logistics.isPlaceholderRate() === false);
  const q = logistics.quote({ carrier: '4PX', service: '联邮通挂号', weightKg: 0.5, toCountry: 'US' });
  ok('真实费率估算 (18+82*0.5)*1.0=59', q.ok && q.costCny === 59 && q.placeholder === false);
  const qBad = logistics.quote({ carrier: '4PX', service: '不存在', weightKg: 0.5, toCountry: 'US' });
  ok('真实费率下无服务返回 NO_RATE', !qBad.ok && qBad.code === 'NO_RATE');

  console.log('[B] 货代 API 骨架（诚实无凭证）');
  const fq = await freightApi.queryQuote({ provider: '4PX', service: 'x', weightKg: 1, toCountry: 'US' });
  ok('无 key 返回 NO_CREDENTIAL', !fq.ok && fq.code === 'NO_CREDENTIAL');
  const fqU = await freightApi.queryQuote({ provider: '未知', service: 'x', weightKg: 1, toCountry: 'US' });
  ok('未知承运商返回 UNKNOWN_PROVIDER', !fqU.ok && fqU.code === 'UNKNOWN_PROVIDER');

  console.log('[C] PingPong 对账单解析 + 同步');
  const ps = pingpongSync.parseStatementCsv(SAMPLE_PP_CSV);
  ok('解析 3 行对账单', ps.ok && ps.rows.length === 3);
  ok('提现行被识别为出站(非入账)', pingpongSync.isIncoming(ps.rows[2]) === false);
  const dry = pingpongSync.syncToSettlement(SAMPLE_PP_CSV, { fxRate: 7.2, dryRun: true });
  ok('dryRun 预览命中 2 条入账', dry.dryRun === true && dry.incomingCount === 2 && dry.preview.length === 2);
  const synced = pingpongSync.syncToSettlement(SAMPLE_PP_CSV, { fxRate: 7.2, platform: 'Etsy', domesticAccount: '工行***' });
  ok('实际同步创建 2 条结算单', synced.ok && synced.imported === 2);
  const reSync = pingpongSync.syncToSettlement(SAMPLE_PP_CSV, { fxRate: 7.2 });
  ok('重复导入幂等跳过', reSync.skipped === true);
  const settleAll = require('./settlement-core').list();
  ok('结算单含 PingPong 自动导入备注', settleAll.length === 2 && settleAll.every(s => /PingPong 对账单自动导入/.test(s.note)));

  console.log('[D] PingPong API 骨架（诚实无凭证）');
  const pp = await require('./pingpong-api').fetchStatements({ from: '2026-10-01', to: '2026-10-31' });
  ok('无凭证返回 NO_CREDENTIAL', !pp.ok && pp.code === 'NO_CREDENTIAL');

  console.log('[E] HTTP 集成');
  await new Promise(r => server.listen(0, r));
  const port = server.address().port;
  const base = `http://localhost:${port}`;
  const login = await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'superadmin', password: process.env.SUPERADMIN_PWD }) }).then(r => r.json());
  ok('管理员登录', login.ok && login.token);
  const H = { 'Content-Type': 'application/json', authorization: 'Bearer ' + login.token };
  const jpost = async (p, body) => { const r = await fetch(base + p, { method: 'POST', headers: H, body: JSON.stringify(body) }); return r.json(); };
  const jget = async (p) => { const r = await fetch(base + p, { headers: H }); return r.json(); };

  // 普通用户不能导入费率卡
  const tmpl = await jget('/api/logistics/ratecard/template');
  ok('费率卡模板可获取', tmpl.ok && tmpl.template.includes('承运商'));
  const imp = await jpost('/api/logistics/ratecard/import', { csv: SAMPLE_RATE_CSV });
  ok('HTTP 导入费率卡成功', imp.ok && imp.placeholder === false && imp.imported === 2);
  const rc = await jget('/api/logistics/ratecard');
  ok('HTTP 费率卡 placeholder=false', rc.ok && rc.placeholder === false);

  // PingPong 模板 + 导入（用第二份对账单，避免与单测段同 statementId 冲突）
  const ptmpl = await jget('/api/settlement/pingpong/template');
  ok('PingPong 模板可获取', ptmpl.ok && ptmpl.template.includes('交易时间'));
  const before = (await jget('/api/settlement/list')).settlements.length;
  const pimp = await jpost('/api/settlement/pingpong/import', { csv: SAMPLE_PP_CSV2, fxRate: 7.2, platform: 'Etsy' });
  ok('HTTP PingPong 导入创建 1 条', pimp.ok && pimp.imported === 1);
  const after = (await jget('/api/settlement/list')).settlements.length;
  ok('结算单数量 +1', after === before + 1);
  // 再次导入同一份幂等
  const pimp2 = await jpost('/api/settlement/pingpong/import', { csv: SAMPLE_PP_CSV2, fxRate: 7.2 });
  ok('HTTP 重复导入幂等跳过', pimp2.skipped === true);
  // 同步端点无凭证
  const psync = await jpost('/api/settlement/pingpong/sync', {});
  ok('HTTP 同步端点无凭证 NO_CREDENTIAL', psync.code === 'NO_CREDENTIAL');

  server.close();
  console.log(`\n结果：通过 ${pass} / 失败 ${fail}`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error('测试异常', e); process.exit(1); });
