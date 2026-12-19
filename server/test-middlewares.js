// test-middlewares.js — 结算/报关/物流 中台 单元测试 + HTTP 集成测试
// 运行：node test-middlewares.js
require('./test-setup');   // 固定测试用超管种子口令（必须在 require auth/platform 之前）
const { dataDir: DATA } = require('./test-isolate');   // 独立数据目录：不删除任何共享文件
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const settlement = require('./settlement-core');
const customs = require('./customs-core');
const logistics = require('./logistics-core');
const { server, listen0 } = (() => { const m = require('./platform-api'); return { server: m.server, listen0: () => new Promise(r => server.listen(0, r)) }; })();

let pass = 0, fail = 0;
function ok(name, cond) { if (cond) { pass++; console.log('  ✅', name); } else { fail++; console.log('  ❌', name); } }

(async () => {
  // ---------- 单元测试 ----------
  console.log('[单元测试]');

  // 结算
  const s = settlement.addSettlement({ platform: 'Etsy', currency: 'USD', grossAmount: 1000, platformFee: 95, paymentProvider: 'PingPong', providerFee: 5, fxRate: 7.2, fxFee: 3, domesticAccount: '工行***', note: '10月回款' });
  ok('结算单创建+派生计算', s.ok && s.settlement.netForeign === 900 && s.settlement.cnyAmount === 6480 && s.settlement.cnyNet === 6477);
  const sum = settlement.summarize({});
  ok('结算汇总 total=1/cnyNet≈6477', sum.total === 1 && Math.abs(sum.byCurrency.USD.cnyNet - 6477) < 0.01);
  const rec = settlement.reconcile({ expectedForeign: 900 });
  ok('对账 variance=0/matched', rec.matched === true && rec.variance === 0);
  const rec2 = settlement.reconcile({ expectedForeign: 800 });
  ok('对账差异 -100', rec2.variance === 100);
  settlement.remove(s.settlement.id);

  // 报关
  const b = customs.addBatch({
    declareType: '清单核放', carrier: '4PX', trackingNos: ['LZ123'],
    domesticConsignor: '测试出口企业', domesticConsignorCode: '91360000TEST00001X', overseasConsignee: 'Test Buyer',
    tradeCountry: 'US', transportMode: '空运', tradeTerms: 'FOB', currency: 'USD', grossWeightKg: 1,
    packageCount: 1, packageType: '纸箱', invoiceNo: 'INV-001',
    items: [
      { orderNo: 'E1', sku: 'P1', hsCode: '7117.19', nameCn: '藏银吊坠', nameEn: 'Tibetan silver pendant', qty: 2, unit: '件', weightKg: 0.1, amountUsd: 60, destCountry: 'US' },
      { orderNo: 'E2', sku: 'P2', hsCode: '4419.00', nameCn: '木碗', nameEn: 'Wooden bowl', qty: 1, unit: '件', weightKg: 0.3, amountUsd: 25, destCountry: 'US' }
    ]
  });
  ok('报关批次创建+合计', b.ok && b.batch.totalQty === 3 && b.batch.totalWeightKg === 0.4 && b.batch.totalAmountUsd === 85);
  ok('自动批次号 CUS-年-NNNN', /^CUS-\d{4}-\d{4}$/.test(b.batch.batchNo));
  const m = customs.generateManifest(b.batch.id);
  ok('清单生成含表头与明细行', m.ok && m.csv.includes('藏银吊坠') && m.csv.includes('CUS-'));
  const st = customs.setState(b.batch.id, 'submitted');
  ok('状态→submitted', st.ok && st.batch.status === 'submitted');
  const rl = customs.setState(b.batch.id, 'released');
  ok('状态→released', rl.ok && rl.batch.status === 'released');
  const upd = customs.update(b.batch.id, { items: [] });
  ok('已申报批次禁止修改', !upd.ok && upd.code === 'LOCKED');
  const delRel = customs.remove(b.batch.id);
  ok('已放行批次禁止删除', !delRel.ok && delRel.code === 'LOCKED' && customs.get(b.batch.id) !== null);
  // 重新建一草稿删
  const b2 = customs.addBatch({ items: [{ nameCn: 'x', nameEn: 'x', qty: 1, weightKg: 0.1, amountUsd: 1 }] });
  customs.remove(b2.batch.id);
  ok('草稿可删', !customs.get(b2.batch.id));

  // 物流
  const q = logistics.quote({ carrier: '4PX', service: '联邮通挂号', weightKg: 0.5, toCountry: 'US' });
  ok('运费估算 (15+75*0.5)*1.0=52.5', q.ok && q.costCny === 52.5 && q.placeholder === true);
  const qe = logistics.quote({ carrier: '4PX', service: '不存在', weightKg: 0.5, toCountry: 'US' });
  ok('无费率返回 NO_RATE', !qe.ok && qe.code === 'NO_RATE');
  const sh = logistics.addShipment({ carrier: '4PX', service: '联邮通挂号', weightKg: 0.5, toCountry: '美国', toName: 'John', declaredValueUsd: 60 });
  ok('运单创建+自动计费', sh.ok && sh.shipment.costCny === 52.5 && sh.shipment.status === 'created');
  const tr = logistics.track(sh.shipment.id, { status: 'in_transit', location: '成都', note: '已交寄' });
  ok('轨迹更新→in_transit+shippedAt', tr.ok && tr.shipment.status === 'in_transit' && tr.shipment.shippedAt);
  const tr2 = logistics.track(sh.shipment.id, { status: 'delivered', location: 'US', note: '妥投' });
  ok('轨迹→delivered+deliveredAt', tr2.ok && tr2.shipment.deliveredAt);
  const ls = logistics.summarize();
  ok('物流汇总 total=1/totalCost=52.5', ls.total === 1 && ls.totalCostCny === 52.5);
  logistics.remove(sh.shipment.id);

  // ---------- HTTP 集成 ----------
  console.log('[HTTP 集成]');
  await listen0();
  const port = server.address().port;
  const base = `http://localhost:${port}`;

  // 登录 superadmin（默认密码）
  const login = await fetch(base + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'superadmin', password: process.env.SUPERADMIN_PWD }) }).then(r => r.json());
  ok('管理员登录拿到 token', login.ok && login.token);
  const H = { 'Content-Type': 'application/json', authorization: 'Bearer ' + login.token };
  const jpost = async (p, body) => { const r = await fetch(base + p, { method: 'POST', headers: H, body: JSON.stringify(body) }); return r.json(); };
  const jget = async (p) => { const r = await fetch(base + p, { headers: H }); return r.json(); };

  // 未授权访问中台应 401（用假 token）
  const noAuth = await fetch(base + '/api/settlement/list', { headers: { authorization: 'Bearer bad' } });
  ok('假 token 中台返回 401', noAuth.status === 401);

  // 结算集成
  const sAdd = await fetch(base + '/api/settlement/add', { method: 'POST', headers: H, body: JSON.stringify({ platform: 'Etsy', grossAmount: 500, platformFee: 40, providerFee: 2, fxRate: 7.1 }) }).then(r => r.json());
  ok('HTTP 结算新增', sAdd.ok && sAdd.settlement.cnyNet > 0);
  const sSum = await jget('/api/settlement/summarize');
  ok('HTTP 结算汇总 total>=1', sSum.ok && sSum.total >= 1);

  // 报关集成
  const cAdd = await fetch(base + '/api/customs/add', { method: 'POST', headers: H, body: JSON.stringify({
    carrier: '4PX', domesticConsignor: '测试出口企业', domesticConsignorCode: '91360000TEST00001X', overseasConsignee: 'Test Buyer',
    tradeCountry: 'US', transportMode: '空运', tradeTerms: 'FOB', currency: 'USD', grossWeightKg: 1, packageCount: 1, packageType: '纸箱', invoiceNo: 'INV-002',
    items: [{ orderNo: 'E3', hsCode: '7117.19', nameCn: '藏银吊坠', nameEn: 'Pendant', qty: 3, unit: '件', weightKg: 0.2, amountUsd: 90, destCountry: 'US' }]
  }) }).then(r => r.json());
  ok('HTTP 报关新增', cAdd.ok && cAdd.batch.batchNo);
  const cManifest = await jget('/api/customs/manifest?id=' + cAdd.batch.id);
  ok('HTTP 清单生成', cManifest.ok && cManifest.csv.includes('Pendant'));
  const cSub = await fetch(base + '/api/customs/submit', { method: 'POST', headers: H, body: JSON.stringify({ id: cAdd.batch.id }) }).then(r => r.json());
  ok('HTTP 报关提交', cSub.ok && cSub.batch.status === 'submitted');

  // 物流集成
  const lQuote = await jpost('/api/logistics/quote', { carrier: '云途', service: '标准专线', weightKg: 1, toCountry: '德国' });
  ok('HTTP 运费估算(云途德国)', lQuote.ok && lQuote.zone === 'EU' && lQuote.costCny > 0);
  const lAdd = await fetch(base + '/api/logistics/add', { method: 'POST', headers: H, body: JSON.stringify({ carrier: '云途', service: '标准专线', weightKg: 1, toCountry: '德国', toName: 'Max' }) }).then(r => r.json());
  ok('HTTP 运单新增', lAdd.ok && lAdd.shipment.costCny > 0);
  const lSum = await jget('/api/logistics/summary');
  ok('HTTP 物流汇总', lSum.ok && lSum.total >= 1);

  server.close();
  console.log(`\n结果：通过 ${pass} / 失败 ${fail}`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error('测试异常', e); process.exit(1); });
