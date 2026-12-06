// ============================================================
// pipeline.js — 管道/编排引擎（步骤门禁 + 逐步留痕 + 哈希链记录）
// ------------------------------------------------------------
// 把跨模块动作编排成确定性管道；任一步骤失败即停（gate），不伪造成功。
// 改造点：
//   - 步骤输出会**合并**进上下文（普通对象合并，数组整体替换），
//     使"结算 → 报关 → 物流"这类真链路能拿到上一步产生的记录。
//   - 每步记录 output 摘要，RPA 作业据此生成可审计的步骤轨迹。
// 零依赖。
// ============================================================
const bus = require('./ecosystem-bus');
const obs = require('./observability');
const hc = require('./hashchain');

const PIPELINES = {};

function define(id, steps, meta = {}) {
  if (!id || !Array.isArray(steps) || !steps.length) throw new Error('管道定义不合法: ' + id);
  for (const s of steps) {
    if (!s || !s.module || !s.handler) throw new Error('管道 ' + id + ' 存在非法步骤');
  }
  PIPELINES[id] = { id, steps, meta, definedAt: new Date().toISOString() };
  return PIPELINES[id];
}
function get(id) { return PIPELINES[id] || null; }
function list() { return Object.values(PIPELINES).map(p => ({ id: p.id, steps: p.steps.length, meta: p.meta })); }

function isPlainObject(v) { return !!v && typeof v === 'object' && !Array.isArray(v); }

async function run(id, input, ctx = {}) {
  const pl = get(id);
  if (!pl) return { ok: false, reason: 'pipeline 不存在: ' + id };
  const trace = [];
  const failedSteps = [];
  let data = input;
  obs.counter('pipeline.run.' + id);
  for (const step of pl.steps) {
    const t0 = Date.now();
    const name = step.module + '.' + step.handler;
    try {
      if (!bus.hasHandler(step.module, step.handler))
        throw new Error('handler 不存在: ' + name);
      const out = await bus.call(step.module, step.handler, data, ctx);
      // handler 返回 { ok:false } 也是**真实失败**，不能因为它没抛异常就算成功。
      // 旧实现只看有没有抛错，于是"返回失败对象"的步骤被记成 ok:true，
      // 下游 RPA 作业据此标记 succeeded —— 典型的"假成功"。
      if (out && typeof out === 'object' && out.ok === false)
        throw new Error(out.code ? (out.code + ': ' + (out.msg || '步骤返回失败')) : '步骤返回失败');
      obs.timer('pipeline.' + id, Date.now() - t0);
      obs.counter('pipeline.' + id + '.' + step.handler + '.ok');
      trace.push({ step: name, ok: true, ms: Date.now() - t0, ts: new Date().toISOString(), output: summarize(out) });
      hc.append('pipeline-step', id + ':' + step.handler, { ok: true, actor: ctx.actor || null, scope: ctx.scope || null });
      // 合并步骤输出（普通对象合并；数组整体替换）
      if (isPlainObject(out) && isPlainObject(data)) data = Object.assign({}, data, out);
      else data = out;
    } catch (e) {
      obs.counter('pipeline.' + id + '.' + step.handler + '.fail');
      trace.push({ step: name, ok: false, ms: Date.now() - t0, error: String(e.message), ts: new Date().toISOString() });
      hc.append('pipeline-step', id + ':' + step.handler, { ok: false, error: String(e.message) });
      failedSteps.push(name);
      // gate:false = 允许继续往下跑，但**绝不把失败抹掉**：
      // 记进 failedSteps，最终整体结果必须是失败。
      if (step.gate !== false) return { ok: false, stoppedAt: name, failedSteps, trace, result: data };
    }
  }
  // 任何一步失败过，整体就是失败 —— 不允许"步骤里有红叉、结论却是成功"
  if (failedSteps.length) return { ok: false, stoppedAt: failedSteps[failedSteps.length - 1], failedSteps, trace, result: data };
  return { ok: true, trace, failedSteps: [], result: data };
}

// 输出摘要（避免把大对象塞进轨迹）
function summarize(out) {
  if (out === null || out === undefined) return null;
  if (!isPlainObject(out)) return typeof out === 'object' ? '[array:' + out.length + ']' : out;
  const o = {};
  for (const k of Object.keys(out)) {
    const v = out[k];
    if (v === null || v === undefined) { o[k] = v; continue; }
    if (typeof v === 'object') { o[k] = Array.isArray(v) ? '[array:' + v.length + ']' : '[object]'; continue; }
    if (typeof v === 'string' && v.length > 120) { o[k] = v.slice(0, 120) + '…'; continue; }
    o[k] = v;
  }
  return o;
}

module.exports = { define, get, list, run, summarize, PIPELINES };
