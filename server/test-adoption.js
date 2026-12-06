// ============================================================
// test-adoption.js — 本轮「套用到现有项目」的三项能力回归
// ------------------------------------------------------------
// A. 六阶段生命周期：真实顺序 / 失败即停 / 发布门禁 / 落盘可查
// B. RPA 作业互通：真实总线事件 / 生态层订阅 / 上游输出传递 / 链路回溯
// C. 培训内容：面向代理 / 批发商 / 市场开拓的真实条目可检索
// 断言一律验证真实副作用，不写"返回 200 就算过"。
// ============================================================
const fs = require('fs');
const path = require('path');
const { dataDir: DATA } = require('./test-isolate');
require('./test-setup');

const bus = require('./ecosystem-bus');
const pipeline = require('./pipeline');
const rpa = require('./rpa-core');
const lifecycle = require('./lifecycle');
const support = require('./support-core');
const hc = require('./hashchain');
const obs = require('./observability');
require('./ecosystem-bootstrap').bootstrap();

let pass = 0, fail = 0;
function ok(name, cond, extra) {
  if (cond) { pass++; console.log('  ✅', name); }
  else { fail++; console.log('  ❌', name, extra === undefined ? '' : '→ ' + extra); }
}
function section(t) { console.log('\n' + t); }

(async function main() {
  // ============================================================
  section('[A] 计划 → 评估 → 执行 → 检测 → 验证 → 发布（真实六阶段）');
  // ============================================================
  const GOV_OK = {
    moduleId: 'listing', contractOk: true, boundaryOk: true, authorized: true,
    contextRequired: false, seoRequired: false
  };
  let releasedCalls = 0, eventSeen = null;
  const off = bus.on('lifecycle.released', (p) => { eventSeen = p; });

  const full = await lifecycle.run({
    subject: '上线一条世俗题材 Listing',
    plan: { steps: ['起草标题', '过红线', 'SEO 审计', '发布'], owner: 'tester', note: '回归用' },
    assessCtx: GOV_OK,
    execute: async () => ({ ok: true, listingId: 'L-ADOP-1' }),
    checks: [
      { id: 'has-id', run: (r) => r && r.listingId ? { ok: true, detail: r.listingId } : { ok: false } },
      { id: 'not-fake', run: (r) => r && r.ok === true }
    ],
    release: async () => { releasedCalls++; return { ok: true }; }
  }, { actor: 'tester', owner: 'tester' });

  ok('完整流程六阶段全过并发布', full.ok === true && full.released === true, 'ok=' + full.ok);
  ok('阶段顺序严格为 plan→assess→execute→check→verify→release',
    full.stages.map(s => s.stage).join(',') === lifecycle.STAGES.join(','),
    full.stages.map(s => s.stage).join(','));
  ok('每阶段都真实留痕（含耗时与结果）',
    full.stages.every(s => s.ok === true && typeof s.ms === 'number'));
  ok('检测结果逐项落痕', Array.isArray(full.checks) && full.checks.length === 2 && full.checks.every(c => c.ok));
  ok('发布动作被真实执行', releasedCalls === 1, 'calls=' + releasedCalls);
  ok('发布事件真实到达总线且带真实 runId', !!eventSeen && eventSeen.runId === full.id);
  const onDisk = lifecycle.get(full.id, 'tester');
  ok('运行记录真实落盘且可复查', !!onDisk && onDisk.released === true && onDisk.stages.length === 6);
  ok('发布写入了真实审计链记录',
    hc.load().chain.some(r => r.ref === 'release:' + full.id), 'ref=release:' + full.id);

  // 失败即停：缺计划 → 不许执行、不许发布
  let executed = 0;
  const noPlan = await lifecycle.run({
    subject: '没有计划', plan: { steps: [] }, assessCtx: GOV_OK,
    execute: async () => { executed++; return { ok: true }; },
    release: async () => ({ ok: true })
  }, { actor: 'tester', owner: 'tester' });
  ok('缺真实计划 → 停在 plan', noPlan.ok === false && noPlan.stoppedAt === 'plan', noPlan.stoppedAt);
  ok('plan 失败后 execute 从未被调用', executed === 0);
  ok('plan 失败不会发布', noPlan.released === false);

  // 检测失败 → 停在 check，不写发布链
  const badCheck = await lifecycle.run({
    subject: '检测不过', plan: { steps: ['a', 'b'] }, assessCtx: GOV_OK,
    execute: async () => ({ ok: true, v: 1 }),
    checks: [{ id: 'always-fail', run: () => ({ ok: false, detail: '刻意失败' }) }]
  }, { actor: 'tester', owner: 'tester' });
  ok('检测失败 → 停在 check', badCheck.ok === false && badCheck.stoppedAt === 'check', badCheck.stoppedAt);
  ok('检测失败后不进入 verify / release',
    !badCheck.stages.some(s => s.stage === 'verify' || s.stage === 'release'));
  ok('检测失败不写发布链记录', !hc.load().chain.some(r => r.ref === 'release:' + badCheck.id));

  // 治理评估不通过 → 停在 assess
  const badAssess = await lifecycle.run({
    subject: '未授权', plan: { steps: ['a'] }, assessCtx: { moduleId: 'listing' },
    execute: async () => ({ ok: true })
  }, { actor: 'tester', owner: 'tester' });
  ok('治理评估不通过 → 停在 assess（门禁不是摆设）',
    badAssess.ok === false && badAssess.stoppedAt === 'assess', badAssess.stoppedAt);

  const sum = lifecycle.summary('tester');
  ok('汇总来自真实落盘记录（不是写死数字）', sum.total === 4 && sum.released === 1 && sum.failed === 3,
    JSON.stringify(sum));
  if (typeof off === 'function') off();

  // ============================================================
  section('[B] RPA 作业独立又互通（真实事件 / 真实上游输出 / 真实链路）');
  // ============================================================
  bus.registerHandler('redline', '__adoption_probe__', async (d) => ({ ok: true, marker: d && d.marker }));
  pipeline.define('__adoption_pipe__', [{ module: 'redline', handler: '__adoption_probe__', gate: true }]);
  rpa.JOB_TYPES['__adoption_job__'] = {
    desc: '回归用探针作业', pipeline: '__adoption_pipe__', input: { marker: 'string' }
  };

  const events = [];
  const off2 = bus.on('rpa.succeeded', (p) => events.push(p));
  const r1 = await rpa.run('__adoption_job__', { marker: 'UPSTREAM-A' }, { owner: 'probe', actor: 'tester' });
  ok('作业真实执行成功', r1.ok === true && r1.job.status === 'succeeded');
  ok('作业完成真实广播 rpa.succeeded（不是空通知）',
    events.length === 1 && events[0].jobId === r1.job.id && events[0].result && events[0].result.marker === 'UPSTREAM-A',
    JSON.stringify(events[0] && events[0].result));
  const msgs = rpa.messages('probe');
  ok('作业间消息板真实落盘', msgs.some(m => m.from === r1.job.id && m.event === 'rpa.succeeded'));
  ok('生态层订阅者真实收到并计数',
    !!(obs.health().counters && obs.health().counters['eco.rpa.__adoption_job__']),
    JSON.stringify(Object.keys(obs.health().counters || {}).slice(0, 8)));

  const r2 = await rpa.run('__adoption_job__', { marker: 'DOWNSTREAM-B' },
    { owner: 'probe', actor: 'tester', triggeredBy: r1.job.id });
  ok('下游作业记录了真实上游 ID', r2.job.triggeredBy === r1.job.id, String(r2.job.triggeredBy));
  ok('下游作业带上了上游的**真实输出**（不是只记个 ID）',
    !!r2.job.upstream && r2.job.upstream.result && r2.job.upstream.result.marker === 'UPSTREAM-A',
    JSON.stringify(r2.job.upstream));
  ok('下游作业自身仍独立执行（输入互不覆盖）',
    r2.job.result && r2.job.result.marker === 'DOWNSTREAM-B', JSON.stringify(r2.job.result));
  const ch = rpa.chain(r2.job.id, 'probe');
  ok('作业链可真实回溯（depth=2）', ch.ok === true && ch.depth === 2 && ch.chain[1].jobId === r1.job.id,
    JSON.stringify(ch.chain.map(x => x.jobId)));
  ok('孤立作业链 depth=1', rpa.chain(r1.job.id, 'probe').depth === 1);

  // 循环 triggeredBy 必须能停（防御真实数据被人工改坏）
  const jobs = JSON.parse(fs.readFileSync(path.join(DATA, rpa.FILE), 'utf8'));
  const a = jobs.find(j => j.id === r1.job.id), b = jobs.find(j => j.id === r2.job.id);
  if (a && b) { a.triggeredBy = b.id; fs.writeFileSync(path.join(DATA, rpa.FILE), JSON.stringify(jobs)); }
  const loop = rpa.chain(r2.job.id, 'probe');
  ok('循环引用不死循环', loop.depth <= 2, 'depth=' + loop.depth);
  if (a) { a.triggeredBy = null; fs.writeFileSync(path.join(DATA, rpa.FILE), JSON.stringify(jobs)); }
  if (typeof off2 === 'function') off2();

  // ============================================================
  section('[C] 培训内容覆盖代理 / 批发商 / 市场开拓');
  // ============================================================
  ok('培训条目补齐到 12 篇', support.ARTICLES.length === 12, '实际 ' + support.ARTICLES.length);
  const cats = support.categories().categories;
  ok('新增 agent / wholesale / market 三个分类',
    !!(cats.agent && cats.wholesale && cats.market), Object.keys(cats).join(','));
  for (const id of ['KB-008', 'KB-009', 'KB-010', 'KB-011', 'KB-012']) {
    const a = support.get(id);
    ok(id + ' 有真实正文（≥400 字）且可检索',
      a.ok === true && a.article.body.length >= 400, a.ok ? ('len=' + a.article.body.length) : '缺失');
  }
  ok('批发 MOQ 检索命中 KB-009', support.search('批发 MOQ 报价').results[0].id === 'KB-009');
  ok('代理检索命中 KB-008', support.search('代理 授权 数据隔离').results[0].id === 'KB-008');
  ok('市场开拓检索命中 KB-010', support.search('市场开拓 SEO AIEO').results[0].id === 'KB-010');
  ok('新增内容不夸大能力（明确写出 Shopify 无对接 / 21 条是子集）',
    support.get('KB-010').article.body.indexOf('没有 Shopify Admin API 对接代码') >= 0
    && support.get('KB-010').article.body.indexOf('代表性可引用子集') >= 0);

  console.log('\n' + '='.repeat(58));
  console.log('套用能力验证：' + pass + ' 通过 / ' + fail + ' 失败（共 ' + (pass + fail) + ' 项）');
  console.log('='.repeat(58));
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('\n❌ 套件异常终止：', (e && e.stack) || e); process.exit(1); });
