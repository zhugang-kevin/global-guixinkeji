// ============================================================
// lifecycle.js — 计划 / 评估 / 执行 / 检测 / 验证 / 发布 六阶段执行器
// ------------------------------------------------------------
// 为什么需要：此前这套流程只写在文档里（"计划=文档、执行=改代码…"），
// 系统里没有任何可调用、可留痕、可门禁的实现 —— 那正是"假框架"。
//
// 本模块不另起一套空壳，而是把项目里**已有的真实能力**按固定顺序串起来：
//   plan    校验并登记真实计划（步骤非空、可序列化、落盘）
//   assess  真跑 governance.evaluate（基于真实会话 / 契约 / 边界）
//   execute 调用业务动作（唯一注入点；必须返回真实 {ok:...}）
//   check   真跑一组检查函数，逐项留痕，任一失败即停
//   verify  真跑 hc.verify()，链不自洽就不许发布
//   release 前五阶段全过才写审计链 + 发总线事件
//
// 任一步失败立即停止，不进入下一阶段，不产生"看起来完成"的假绿。
// 每次运行完整落盘 lifecycle_runs.json，可复查、可追责。
// 零依赖。
// ============================================================
const store = require('./store');
const hc = require('./hashchain');
const obs = require('./observability');
const bus = require('./ecosystem-bus');
const governance = require('./governance');

const FILE = 'lifecycle_runs.json';
const STAGES = ['plan', 'assess', 'execute', 'check', 'verify', 'release'];

function load() { return store.load(FILE, []); }
function save(a) { store.save(FILE, a); }
function nextId() { return 'LC-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 5); }

function isPlainObject(v) { return !!v && typeof v === 'object' && !Array.isArray(v); }

/**
 * 运行一次完整的六阶段流程。
 * @param {object} spec
 *   subject      {string} 本次变更主题（必填）
 *   plan         {object} { steps: string[], owner, note } —— 真实计划，步骤不能为空
 *   assessCtx    {object} 传给 governance.evaluate 的**原始材料**；不传则按真实空态评估
 *   execute      {function} 真实业务动作，返回 { ok, ... } 或抛错（唯一注入点）
 *   checks       {Array<{id, run}>} 检测项；run(result) 返回 true / { ok, detail }
 *   release      {function=} 可选：真正发布动作；返回 { ok, ... }，失败即不算发布
 * @param {object} ctx { actor, owner, scope }
 */
async function run(spec, ctx = {}) {
  const s = spec || {};
  const rec = {
    id: nextId(), subject: String(s.subject || ''),
    actor: ctx.actor || 'unknown', owner: ctx.owner || 'unknown',
    stages: [], ok: false, released: false,
    stoppedAt: null, error: null,
    startedAt: new Date().toISOString(), finishedAt: null
  };
  const t0 = Date.now();

  // 登记运行记录（先落盘，保证中断也留痕）
  const arr0 = load(); arr0.push(rec); save(arr0);
  obs.counter('lifecycle.start');

  const stage = async (name, fn) => {
    const st = Date.now();
    const entry = { stage: name, ok: false, ms: 0, detail: null, error: null, ts: new Date().toISOString() };
    try {
      const r = await fn();
      if (r && r.ok === false) throw new Error(r.msg || r.reason || (name + ' 未通过'));
      entry.ok = true;
      entry.detail = (r && r.detail !== undefined) ? r.detail : null;
      rec.stages.push(entry);
      return (r && r.value !== undefined) ? r.value : r;
    } catch (e) {
      entry.error = String(e && e.message ? e.message : e);
      rec.stages.push(entry);
      throw new Error('[' + name + '] ' + entry.error);
    } finally {
      entry.ms = Date.now() - st;
      obs.timer('lifecycle.' + name, entry.ms);
    }
  };

  let execResult = null;
  try {
    // ---- 1. 计划：必须是真实、可序列化、步骤非空的计划 ----
    const plan = await stage('plan', () => {
      const p = s.plan;
      if (!isPlainObject(p) || !Array.isArray(p.steps) || !p.steps.length)
        return { ok: false, msg: '缺少真实计划：plan.steps 必须是非空数组' };
      if (!p.steps.every(x => typeof x === 'string' && x.trim()))
        return { ok: false, msg: '计划步骤必须是非空字符串' };
      try { JSON.stringify(p); } catch (e) { return { ok: false, msg: '计划不可序列化' }; }
      return { ok: true, detail: { steps: p.steps, owner: p.owner || rec.owner, note: p.note || '' }, value: p };
    });
    rec.plan = plan;

    // ---- 2. 评估：真跑治理规则（不是占位 flag）----
    const ev = await stage('assess', () => {
      const a = governance.evaluate(s.assessCtx || {});
      if (!a.ok) return { ok: false, msg: '治理评估未通过：' + a.failed.join(', ') };
      return { ok: true, detail: { rules: a.results.length, failed: a.failed }, value: a };
    });
    rec.assessment = { ok: ev.ok, rules: ev.results.map(r => ({ id: r.id, ok: r.ok })) };

    // ---- 3. 执行：真实业务动作 ----
    execResult = await stage('execute', async () => {
      if (typeof s.execute !== 'function') return { ok: false, msg: '未提供 execute 业务动作' };
      const r = await s.execute();
      if (r === null || r === undefined) return { ok: false, msg: 'execute 未返回任何结果' };
      if (r && r.ok === false) return { ok: false, msg: r.msg || r.code || '业务动作返回失败' };
      return { ok: true, detail: summarize(r), value: r };
    });
    rec.result = summarize(execResult);

    // ---- 4. 检测：逐项真跑，任一失败即停 ----
    const checks = Array.isArray(s.checks) ? s.checks : [];
    const checkResults = await stage('check', async () => {
      const out = [];
      for (const c of checks) {
        if (!c || !c.id || typeof c.run !== 'function')
          return { ok: false, msg: '检测项必须含 id 与 run 函数' };
        let r;
        try { r = await c.run(execResult); }
        catch (e) { r = { ok: false, detail: String(e && e.message ? e.message : e) }; }
        const passed = (r === true) || (isPlainObject(r) && r.ok === true);
        out.push({ id: c.id, ok: passed, detail: (isPlainObject(r) && r.detail) || (passed ? '通过' : '未通过') });
        if (!passed) return { ok: false, msg: '检测未通过：' + c.id };
      }
      return { ok: true, detail: out, value: out };
    });
    rec.checks = checkResults;

    // ---- 5. 验证：哈希链必须自洽（链坏了不许发布）----
    const v = await stage('verify', () => {
      const hv = hc.verify();
      if (!hv.ok) return { ok: false, msg: '哈希链自校验未通过：' + (hv.reason || ('brokenAt=' + hv.brokenAt)) };
      return { ok: true, detail: { count: hv.count, chainOk: hv.chainOk }, value: hv };
    });
    rec.verification = { ok: true, chainCount: v.count };

    // ---- 6. 发布：前五阶段全过才会走到这里 ----
    await stage('release', async () => {
      if (typeof s.release === 'function') {
        const r = await s.release(execResult);
        if (r && r.ok === false) return { ok: false, msg: r.msg || '发布动作失败' };
      }
      hc.append('lifecycle', 'release:' + rec.id, {
        subject: rec.subject, actor: rec.actor, owner: rec.owner,
        stages: STAGES.slice(0, 5).map(x => x), planSteps: (rec.plan.steps || []).length,
        checks: (rec.checks || []).length
      });
      bus.emit('lifecycle.released', {
        runId: rec.id, subject: rec.subject, actor: rec.actor, owner: rec.owner,
        checks: rec.checks, result: rec.result
      });
      obs.counter('lifecycle.released');
      return { ok: true, detail: { released: true } };
    });
    rec.released = true;
    rec.ok = true;
  } catch (e) {
    rec.error = String(e && e.message ? e.message : e);
    rec.stoppedAt = (rec.stages.length ? rec.stages[rec.stages.length - 1].stage : 'plan');
    obs.counter('lifecycle.failed');
    obs.log('error', 'lifecycle.failed', { runId: rec.id, stoppedAt: rec.stoppedAt, error: rec.error });
  }

  rec.finishedAt = new Date().toISOString();
  rec.ms = Date.now() - t0;
  // 重新读取最新数组再写回，避免并发运行互相覆盖
  const latest = load();
  const i = latest.findIndex(x => x.id === rec.id);
  if (i >= 0) latest[i] = rec; else latest.push(rec);
  save(latest);
  return rec;
}

function summarize(r) {
  if (!isPlainObject(r)) return r === undefined ? null : (typeof r === 'object' ? '[array]' : r);
  const o = {};
  for (const k of Object.keys(r)) {
    const v = r[k];
    if (v === null || v === undefined) { o[k] = v; continue; }
    if (typeof v === 'object') { o[k] = Array.isArray(v) ? '[array:' + v.length + ']' : '[object]'; continue; }
    o[k] = typeof v === 'string' && v.length > 120 ? v.slice(0, 120) + '…' : v;
  }
  return o;
}

function get(id, owner) {
  const r = load().find(x => x.id === id);
  if (!r) return null;
  if (owner && owner !== '*' && r.owner !== owner) return null;
  return r;
}
function list(owner) {
  const a = load();
  return (!owner || owner === '*' ? a : a.filter(x => x.owner === owner))
    .sort((x, y) => String(y.startedAt).localeCompare(String(x.startedAt)));
}
function summary(owner) {
  const a = list(owner);
  return {
    ok: true, total: a.length,
    released: a.filter(x => x.released).length,
    failed: a.filter(x => !x.ok).length,
    byStage: STAGES.reduce((m, s) => {
      m[s] = a.filter(x => x.stages.some(t => t.stage === s && t.ok)).length;
      return m;
    }, {})
  };
}

module.exports = { run, get, list, summary, STAGES, FILE };
