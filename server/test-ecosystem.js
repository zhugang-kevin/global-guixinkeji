// ============================================================
// test-ecosystem.js — 生态骨架测试（模块/总线/哈希链/可观测/边界/治理/管道）
// 目标：证明这些层是「真实非空、可互通、可校验、可自愈」，而非空壳。
// 运行：node test-ecosystem.js
// ------------------------------------------------------------
// 哈希链存储已从"单 JSON 文件全量重写"改为 **NDJSON 增量追加**，
// 因此这里的篡改/自愈用例改为按行操作 data/hashchain.ndjson，
// 但**断言语义完全不变**（篡改被精确定位 / 自愈后链恢复完整 /
// 业务写确实进入哈希链 / 链覆盖多种真实写类型）。
// ============================================================
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { dataDir: DATA } = require('./test-isolate');   // 独立数据目录：不删除任何共享文件
require('./test-setup');


// ------------------------------------------------------------
// 升级兼容夹具：在链被首次访问**之前**放一个旧格式 data/hashchain.json，
// 用于验证"旧文件 → ndjson"的自动迁移（旧文件保留为 .migrated）。
// ------------------------------------------------------------
const sha = (s) => crypto.createHash('sha256').update(s, 'utf8').digest('hex');
const legacyRecords = [];
for (let i = 0; i < 3; i++) {
  const ts = '2026-01-01T00:00:0' + i + '.000Z';
  const payloadHash = sha(JSON.stringify({ legacy: i }));
  const prevHash = i === 0 ? 'GENESIS' : legacyRecords[i - 1].hash;
  const hash = sha([i, ts, 'legacy', 'old-' + i, payloadHash, prevHash].join('|'));
  legacyRecords.push({ index: i, ts, type: 'legacy', ref: 'old-' + i, payloadHash, prevHash, hash, data: { legacy: i } });
}
fs.writeFileSync(path.join(DATA, 'hashchain.json'), JSON.stringify({ chain: legacyRecords }, null, 2), 'utf8');

const boot = require('./ecosystem-bootstrap');
boot.bootstrap();
const bus = require('./ecosystem-bus');
const hc = require('./hashchain');
const obs = require('./observability');
const boundary = require('./boundary');
const gov = require('./governance');
const pipeline = require('./pipeline');

let pass = 0, fail = 0; const fails = [];
function ok(name, cond) { if (cond) { pass++; console.log('  ✓ ' + name); } else { fail++; fails.push(name); console.log('  ✗ ' + name); } }

(async () => {
  console.log('\n[生态骨架测试]');

  // 1) 模块独立 + 带契约
  const MODULE_IDS = ['redline', 'auth', 'settlement', 'customs', 'logistics', 'listing', 'stores', 'backup', 'supply', 'downstream', 'rpa', 'ai', 'change', 'handoff', 'explore', 'flow', 'growth'];
  ok('17 个业务模块已注册为独立模块', bus.getModules().length === MODULE_IDS.length);
  ok('每个业务模块均在册', MODULE_IDS.every(id => !!bus.getModule(id)));
  ok('每个模块均带能力声明', bus.getModules().every(m => Array.isArray(m.capabilities) && m.capabilities.length > 0));
  ok('每个模块均带边界声明', bus.getModules().every(m => m.boundaries && Array.isArray(m.boundaries.read)));

  // 2) 模块能力真实可调用（互通基础）
  ok('redline.scan handler 存在', bus.hasHandler('redline', 'scan'));
  ok('redline.build handler 存在', bus.hasHandler('redline', 'build'));
  ok('settlement.add handler 存在', bus.hasHandler('settlement', 'add'));
  ok('customs.add handler 存在', bus.hasHandler('customs', 'add'));
  ok('logistics.quote handler 存在', bus.hasHandler('logistics', 'quote'));
  const scanOut = await bus.call('redline', 'scan', [{ title: '藏银手链', material: '藏银' }]);
  ok('跨模块调用 redline.scan 真实返回', Array.isArray(scanOut) && scanOut.length === 1);

  // 3) 事件总线互通（模块间通信）
  let delivered = false;
  const off = bus.on('test.event', () => { delivered = true; });
  const em = await bus.emit('test.event', { x: 1 }, 'system');
  ok('事件总线真实送达订阅者', em.delivered >= 1 && delivered === true);
  off();
  const bad = await bus.emit('whatever', {}, 'ghost');
  ok('未注册来源 emit 被拒（边界感）', bad.ok === false);

  // 4) 哈希链：旧格式迁移 + 自校验 + 篡改检测 + 自愈
  const ND = path.join(DATA, 'hashchain.ndjson');
  const LEGACY = path.join(DATA, 'hashchain.json');

  ok('旧格式 hashchain.json 已迁移为 ndjson', fs.existsSync(ND) && !fs.existsSync(LEGACY));
  ok('旧文件被保留为 hashchain.json.migrated（证据不删）', fs.existsSync(LEGACY + '.migrated'));
  ok('迁移后旧记录一条不少且链头仍是创世记录', hc.load().chain.length >= 3 && hc.load().chain[0].type === 'legacy');

  let v = hc.verify();
  ok('启动后哈希链完整', v.ok === true && v.count >= 5);
  hc.append('audit', 'a', { v: 1 });
  hc.append('audit', 'b', { v: 2 });
  ok('追加后链仍完整', hc.verify().ok === true);

  // 真·篡改：直接改磁盘上的 ndjson 第 2 行（0 基下标 1）的 hash
  const lines = fs.readFileSync(ND, 'utf8').split('\n');
  const victim = JSON.parse(lines[1]);
  victim.hash = 'deadbeef';           // 篡改中间环节
  lines[1] = JSON.stringify(victim);
  fs.writeFileSync(ND, lines.join('\n'), 'utf8');
  v = hc.verify();
  ok('篡改被精确定位 (brokenAt=1)', v.ok === false && v.brokenAt === 1);
  const healed = hc.heal();
  v = hc.verify();
  ok('自愈后链恢复完整', v.ok === true && healed.healed >= 5);

  // 4b) 坏行必须可见：插入一行非法 JSON ⇒ 绝不能"跳过坏行就报通过"
  const l2 = fs.readFileSync(ND, 'utf8').split('\n');
  l2.splice(2, 0, '{"index":2,"hash":BROKEN,,,}');     // 第 3 行是坏行
  fs.writeFileSync(ND, l2.join('\n'), 'utf8');
  v = hc.verify();
  ok('坏行不会被静默跳过（校验必须失败并报出坏行号）', v.ok === false && v.corruptCount === 1 && v.corruptLines[0] === 3);
  ok('坏行原文被隔离留证（可追查）', !!(v.corrupt[0] && v.corrupt[0].quarantined && fs.existsSync(v.corrupt[0].quarantined)));
  const healed2 = hc.heal();
  v = hc.verify();
  ok('坏行剔除后链恢复完整', v.ok === true && healed2.droppedCorrupt === 1);

  // 5) 可观测层
  obs.counter('test.metric');
  const h = obs.health();
  ok('指标已真实记录', h.counters['test.metric'] >= 1 && Array.isArray(h.recentEvents));
  ok('健康信息含运行时与落盘状况', typeof h.uptimeMs === 'number' && !!h.startedAt && typeof h.countersTotal === 'number' && typeof h.eventsTotal === 'number');

  // 6) 边界层：越界即拒
  ok('越界写被拒', boundary.assert('redline', 'write', 'users').ok === false);
  ok('边界内写允许', boundary.assert('redline', 'write', 'redline_log').ok === true);
  ok('未注册模块越界被拒', boundary.assert('ghost', 'write', 'x').ok === false);

  // 7) 治理 + 发布门禁（规则基于系统真实状态，不是调用方自填的占位 flag）
  const baseCtx = { moduleId: 'redline', contractOk: true, boundaryOk: true, authorized: true };
  ok('治理全过（真实模块 + 契约/边界/授权均满足）', gov.evaluate(baseCtx).ok === true);
  ok('模块未注册 → 治理不过', gov.evaluate(Object.assign({}, baseCtx, { moduleId: 'ghost' })).ok === false);
  ok('越界 → 治理不过', gov.evaluate(Object.assign({}, baseCtx, { boundaryOk: false })).ok === false);
  ok('未授权会话 → 治理不过', gov.evaluate(Object.assign({}, baseCtx, { authorized: false })).ok === false);
  ok('契约未过 → 治理不过', gov.evaluate(Object.assign({}, baseCtx, { contractOk: false })).ok === false);
  ok('内容命中红线 → 治理不过', gov.evaluate(Object.assign({}, baseCtx, { contentOk: false })).ok === false);
  ok('SEO 未达阈值 → 治理不过', gov.evaluate(Object.assign({}, baseCtx, { seoRequired: true, seoScore: 40 })).ok === false);
  ok('SEO 达标 → 治理通过', gov.evaluate(Object.assign({}, baseCtx, { seoRequired: true, seoScore: 88 })).ok === true);
  ok('关键写缺变更上下文 → 治理不过', gov.evaluate(Object.assign({}, baseCtx, { contextRequired: true, contextOk: false })).ok === false);
  ok('发布门禁放行', gov.releaseGate(baseCtx).released === true);
  ok('越界发布被拦', gov.releaseGate(Object.assign({}, baseCtx, { boundaryOk: false })).released === false);
  ok('未授权发布被拦', gov.releaseGate(Object.assign({}, baseCtx, { authorized: false })).released === false);

  // 8) 管道/编排：真实执行 + 失败即停
  pipeline.define('testpipe', [{ module: 'redline', handler: 'scan' }, { module: 'redline', handler: 'build' }], { desc: 't' });
  ok('管道已定义', !!pipeline.get('testpipe'));
  const pr = await pipeline.run('testpipe', [{ title: '藏银手链', material: '藏银', craft: '手工' }]);
  ok('管道跨模块执行成功', pr.ok === true && pr.trace.length === 2);
  pipeline.define('failpipe', [{ module: 'redline', handler: 'scan' }, { module: 'nope', handler: 'missing', gate: true }]);
  const fpr = await pipeline.run('failpipe', []);
  ok('失败步骤即停（不伪造成功）', fpr.ok === false && !!fpr.stoppedAt);
  const fp = pipeline.get('fulfillment');
  ok('真实履约管道步骤 handler 齐全', fp.steps.every(s => bus.hasHandler(s.module, s.handler)));
  const fo = pipeline.get('fulfillment.order');
  ok('RPA 履约管道（结算/报关/物流/库存/订单）handler 齐全', !!fo && fo.steps.length === 6 && fo.steps.every(s => bus.hasHandler(s.module, s.handler)));
  ok('发布管道 handler 齐全', !!pipeline.get('listing.publish') && pipeline.get('listing.publish').steps.every(s => bus.hasHandler(s.module, s.handler)));
  ok('对账管道 handler 齐全', !!pipeline.get('statement.reconcile') && pipeline.get('statement.reconcile').steps.every(s => bus.hasHandler(s.module, s.handler)));

  // 9) RPA 并发回归：两个并发作业写同一个数组，不能互相覆盖（lost-update）
  const rpa = require('./rpa-core');
  const ctxC = { actor: 'tester', scope: 'concurrency-test', owner: 'concurrency-test' };
  const [ra, rb] = await Promise.all([
    rpa.run('statement.reconcile', { csv: 'a,b\n1,2\n', fxRate: 7.1, platform: 'pingpong', domesticAccount: 'ACC-1', owner: 'concurrency-test', dryRun: true }, ctxC),
    rpa.run('statement.reconcile', { csv: 'c,d\n3,4\n', fxRate: 7.2, platform: 'pingpong', domesticAccount: 'ACC-2', owner: 'concurrency-test', dryRun: true }, ctxC)
  ]);
  const jobs = rpa.list('concurrency-test');
  ok('并发 RPA 作业：两条记录都在（lost-update 回归）', jobs.length === 2);
  ok('并发 RPA 作业：记录均已落终态（无 running 残留）', jobs.every(j => j.status !== 'running'));
  const jA = jobs.find(j => j.id === ra.job.id);
  const jB = jobs.find(j => j.id === rb.job.id);
  ok('并发 RPA 作业：落盘状态与返回一致（后写未覆盖前写）',
    !!jA && !!jB && jA.status === (ra.ok ? 'succeeded' : 'failed') && jB.status === (rb.ok ? 'succeeded' : 'failed'));

  console.log(`\n生态骨架测试：通过 ${pass} / 失败 ${fail}`);
  if (fail) { console.log('失败项：', fails.join(' | ')); process.exit(1); }
})();
