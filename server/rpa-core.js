// ============================================================
// rpa-core.js — RPA 履约自动化作业引擎（真实执行 + 逐步留痕 + 可查询）
// ------------------------------------------------------------
// 此前项目里没有"RPA"，所谓自动化只是一个诊断端点。这里做真的：
//   - 作业类型（fulfillment.order / listing.publish / statement.reconcile）
//     各自绑定一条**真实管道**，管道步骤通过模块总线调用真实领域服务，
//     每一步都真实落库（结算单、报关批次、运单、库存扣减、订单状态）。
//   - 作业记录持久化（rpa_jobs.json）：输入、每步耗时/输出/错误、
//     总体结果，可复查、可追溯。
//   - 任一步失败即停（gate），作业标记 failed，绝不伪造成功。
// 零依赖。
// ============================================================
const store = require('./store');
const pipeline = require('./pipeline');
const hc = require('./hashchain');
const obs = require('./observability');
const bus = require('./ecosystem-bus');

const FILE = 'rpa_jobs.json';
const MSG_FILE = 'rpa_messages.json';

const JOB_TYPES = {
  'fulfillment.order': {
    desc: '下游成交 → 履约（结算回写 + 9610 报关 + 运单 + 库存扣减 + 订单状态）',
    pipeline: 'fulfillment.order',
    input: { orderNo: 'string', listingId: 'string', supplyId: 'string', qty: 'number', amountUsd: 'number', currency: 'string', platform: 'string', destCountry: 'string', fxRate: 'number', platformFee: 'number', providerFee: 'number', carrier: 'string', service: 'string', weightKg: 'number' }
  },
  'listing.publish': {
    desc: 'Listing 发布（SEO/GEO/AEO/AIEO 门禁 → 落库为已上架）',
    pipeline: 'listing.publish',
    input: { listingId: 'string', url: 'string', html: 'string', seoThreshold: 'number' }
  },
  'statement.reconcile': {
    desc: 'PingPong 对账单 → 结算单自动同步',
    pipeline: 'statement.reconcile',
    input: { csv: 'string', fxRate: 'number', platform: 'string', domesticAccount: 'string', owner: 'string', dryRun: 'boolean' }
  }
};

function load() { return store.load(FILE, []); }
function save(a) { store.save(FILE, a); }

function nextId() { return 'RPA-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 5); }

// ---------- 作业执行 ----------
async function run(type, input, ctx = {}) {
  const def = JOB_TYPES[type];
  if (!def) {
    return { ok: false, code: 'UNKNOWN_JOB_TYPE', msg: '未知作业类型：' + type, available: Object.keys(JOB_TYPES) };
  }
  const pl = pipeline.get(def.pipeline);
  if (!pl) {
    return { ok: false, code: 'PIPELINE_MISSING', msg: '作业管道未注册：' + def.pipeline };
  }
  const owner = ctx.scope && ctx.scope !== '*' ? ctx.scope : (ctx.owner || 'unknown');
  // 作业间互通：若本次由上游作业触发，就**真读上游作业的结果**带进上下文，
  // 而不是只记一个字符串 ID。下游作业据此可以基于上游真实输出继续工作。
  const upstreamJob = ctx.triggeredBy ? get(ctx.triggeredBy, owner) : null;
  const job = {
    id: nextId(),
    type,
    pipelineId: def.pipeline,
    owner,
    actor: ctx.actor || 'unknown',
    changeContextId: ctx.changeContextId || null,
    triggeredBy: upstreamJob ? upstreamJob.id : (ctx.triggeredBy || null),
    upstream: upstreamJob ? {
      jobId: upstreamJob.id, type: upstreamJob.type, status: upstreamJob.status,
      result: upstreamJob.result || null,
      steps: (upstreamJob.steps || []).map(s => ({ step: s.step, ok: s.ok }))
    } : null,
    input: input || {},
    status: 'running',
    steps: [],
    result: null,
    error: null,
    createdAt: new Date().toISOString(),
    finishedAt: null
  };
  // 登记作业（同步读-改-写，进程内原子）
  const arr = load(); arr.push(job); save(arr);
  obs.counter('rpa.start.' + type);
  obs.log('info', 'rpa.started', { jobId: job.id, type, owner });

  const t0 = Date.now();
  const r = await pipeline.run(def.pipeline, input || {}, Object.assign({}, ctx, { scope: owner, owner }));
  job.finishedAt = new Date().toISOString();
  job.steps = (r.trace || []).map(t => ({
    step: t.step, ok: t.ok, ms: t.ms, output: t.output || null, error: t.error || null, ts: t.ts
  }));
  job.status = r.ok ? 'succeeded' : 'failed';
  job.result = r.ok ? (r.result || null) : null;
  job.error = r.ok ? null : { stoppedAt: r.stoppedAt, msg: '步骤失败：' + r.stoppedAt };
  job.ms = Date.now() - t0;

  // —— 关键修复（lost-update）——
  //   旧实现：await 之后仍用 await **之前**拿到的旧数组写回磁盘 ⇒
  //   两个并发作业会互相覆盖（后写覆盖前写，丢作业记录）。
  //   现在：写回前**重新读取最新数组**，基于最新数据修改再保存。
  //   load()/save() 都是同步的 ⇒ 读-改-写之间不会被打断（进程内原子）。
  const latest = load();
  const jdx = latest.findIndex(x => x.id === job.id);
  if (jdx >= 0) latest[jdx] = job; else latest.push(job);
  save(latest);
  obs.counter('rpa.' + (r.ok ? 'ok' : 'fail') + '.' + type);
  obs.timer('rpa.' + type, job.ms);
  obs.log(r.ok ? 'info' : 'error', 'rpa.' + (r.ok ? 'succeeded' : 'failed'), { jobId: job.id, type, stoppedAt: r.stoppedAt || null });
  hc.append('rpa', type + ':' + job.id, {
    owner, status: job.status, steps: job.steps.map(s => ({ step: s.step, ok: s.ok })),
    ms: job.ms, contextId: job.changeContextId, triggeredBy: job.triggeredBy
  });

  // 作业间真实互通：完成/失败都向模块总线广播，其他 RPA 作业与生态模块可订阅。
  // 事件里带真实作业结果摘要（不是空通知），并落盘成可查询的作业间消息板。
  const event = r.ok ? 'rpa.succeeded' : 'rpa.failed';
  const payload = {
    jobId: job.id, type, owner, actor: job.actor, status: job.status,
    pipelineId: job.pipelineId, steps: job.steps.map(s => ({ step: s.step, ok: s.ok })),
    result: job.result, error: job.error, triggeredBy: job.triggeredBy,
    changeContextId: job.changeContextId, ts: job.finishedAt
  };
  try { bus.emit(event, payload); } catch (e) { /* 订阅者异常不影响作业结论 */ }
  appendMessage({
    from: job.id, event, type, owner, actor: job.actor, status: job.status,
    triggeredBy: job.triggeredBy, result: job.result, ts: job.finishedAt
  });
  obs.counter('rpa.event.' + (r.ok ? 'succeeded' : 'failed'));

  return {
    ok: r.ok,
    job,
    code: r.ok ? undefined : 'RPA_STEP_FAILED',
    msg: r.ok ? '作业完成' : ('作业在 ' + r.stoppedAt + ' 失败')
  };
}

function list(owner) {
  const arr = load();
  const scoped = (!owner || owner === '*') ? arr : arr.filter(x => x.owner === owner);
  return scoped.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
}

function get(id, owner) {
  const j = load().find(x => x.id === id);
  if (!j) return null;
  if (owner && owner !== '*' && j.owner !== owner) return null;
  return j;
}

// 作业间消息板：真实落盘，供其他作业 / 模块查询上游发生了什么
function appendMessage(msg) {
  const a = store.load(MSG_FILE, []);
  a.push(Object.assign({ id: 'MSG-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 5) }, msg));
  store.save(MSG_FILE, a.slice(-500));
  return msg;
}
function messages(owner) {
  const a = store.load(MSG_FILE, []);
  return (!owner || owner === '*' ? a : a.filter(m => m.owner === owner));
}

// 回溯一条作业链：沿 triggeredBy 逐跳读取**真实作业记录**，循环即停
function chain(id, owner) {
  const out = [];
  const seen = new Set();
  let cur = get(id, owner);
  while (cur && !seen.has(cur.id)) {
    seen.add(cur.id);
    out.push({ jobId: cur.id, type: cur.type, status: cur.status, triggeredBy: cur.triggeredBy, result: cur.result });
    cur = cur.triggeredBy ? get(cur.triggeredBy, owner) : null;
  }
  return { ok: out.length > 0, depth: out.length, chain: out };
}

function types() {
  const out = {};
  for (const k in JOB_TYPES) out[k] = { desc: JOB_TYPES[k].desc, pipeline: JOB_TYPES[k].pipeline, input: JOB_TYPES[k].input };
  return { ok: true, types: out };
}

function summarize(owner) {
  const arr = list(owner);
  const byType = {};
  for (const j of arr) {
    byType[j.type] = byType[j.type] || { total: 0, succeeded: 0, failed: 0, totalMs: 0 };
    byType[j.type].total++;
    if (j.status === 'succeeded') byType[j.type].succeeded++;
    if (j.status === 'failed') byType[j.type].failed++;
    byType[j.type].totalMs += j.ms || 0;
  }
  return {
    ok: true,
    total: arr.length,
    succeeded: arr.filter(j => j.status === 'succeeded').length,
    failed: arr.filter(j => j.status === 'failed').length,
    byType
  };
}

module.exports = { run, list, get, types, summarize, chain, messages, appendMessage, JOB_TYPES, FILE, MSG_FILE };
