// ============================================================
// observability.js — 结构化日志 + 指标 + 健康聚合（可观测/运维层基础）
// ------------------------------------------------------------
// 改造前：每次 counter() / timer() / log() 都 store.save('metrics.json')
//         全量重写整个文件（实测 metrics.json 已 49KB）⇒ 高频写放大，
//         桌面端长时间运行会持续吃 I/O。
// 改造后：**防抖批量落盘**（默认 500ms 合并写一次），并提供 flush()
//         供关机（exit 钩子自动触发）/ 测试显式落盘。
// 另补齐健康信息：uptimeMs / startedAt / lastFlushAt / counters 总数 /
//         events 总数 / 最近错误摘要。
// 零依赖。所有模块动作经此留痕，供 health() 聚合与运维排查。
// ============================================================
const store = require('./store');

const FILE = 'metrics.json';
const FLUSH_INTERVAL_MS = 500;
const MAX_EVENTS = 500;

const startedAt = Date.now();

let state = store.load(FILE, null) || { counters: {}, timers: {}, events: [] };
if (!state || typeof state !== 'object') state = { counters: {}, timers: {}, events: [] };
if (!state.counters || typeof state.counters !== 'object') state.counters = {};
if (!state.timers || typeof state.timers !== 'object') state.timers = {};
if (!Array.isArray(state.events)) state.events = [];
if (!state.meta || typeof state.meta !== 'object') state.meta = {};
if (typeof state.meta.totalEvents !== 'number') state.meta.totalEvents = state.events.length;

let dirty = false;
let flushTimer = null;
let lastFlushAt = null;

// ------------------------------------------------------------
// 落盘（批量）
// ------------------------------------------------------------
function persist() {
  store.save(FILE, state);
  lastFlushAt = new Date().toISOString();
  dirty = false;
}

// 显式落盘（关机/测试用）—— 同步、可等待
function flush() {
  if (flushTimer) { clearTimeout(flushTimer); flushTimer = null; }
  if (!dirty) return { flushed: false, reason: 'no-changes', at: lastFlushAt };
  try {
    persist();
    return { flushed: true, at: lastFlushAt };
  } catch (e) {
    return { flushed: false, error: String((e && e.message) || e), at: lastFlushAt };
  }
}

// 合并写：窗口内所有增量只落一次盘
function scheduleFlush() {
  if (flushTimer) return;
  flushTimer = setTimeout(() => {
    flushTimer = null;
    try { flush(); } catch (e) { /* 落盘失败不阻断业务；但脏标记保留，等下次重试 */ }
  }, FLUSH_INTERVAL_MS);
  if (flushTimer && typeof flushTimer.unref === 'function') flushTimer.unref();  // 不阻止进程退出
}

// 关机兜底：进程退出前把未落盘的指标写下去（否则最后一批指标会丢）
process.on('exit', () => { try { flush(); } catch (e) { /* ignore */ } });

// ------------------------------------------------------------
// 埋点
// ------------------------------------------------------------
function counter(name, by = 1) {
  state.counters[name] = (state.counters[name] || 0) + by;
  dirty = true;
  scheduleFlush();
}
function timer(name, ms) {
  state.timers[name] = state.timers[name] || { count: 0, totalMs: 0 };
  state.timers[name].count++;
  state.timers[name].totalMs += ms;
  dirty = true;
  scheduleFlush();
}
function log(level, msg, meta) {
  state.events.push({ ts: new Date().toISOString(), level, msg, meta });
  state.meta.totalEvents = (state.meta.totalEvents || 0) + 1;
  if (state.events.length > MAX_EVENTS) state.events.shift();
  dirty = true;
  scheduleFlush();
}

// ------------------------------------------------------------
// 健康聚合
// ------------------------------------------------------------
function health() {
  let counterHits = 0;
  for (const k in state.counters) counterHits += (state.counters[k] || 0);
  const recentErrors = state.events.filter(e => e && (e.level === 'error' || e.level === 'warn')).slice(-10);
  return {
    ok: true,
    counters: state.counters,
    timers: state.timers,
    recentEvents: state.events.slice(-20),
    ts: new Date().toISOString(),
    // —— 新增：运行期与落盘状况 ——
    startedAt: new Date(startedAt).toISOString(),
    uptimeMs: Date.now() - startedAt,
    lastFlushAt,
    flushIntervalMs: FLUSH_INTERVAL_MS,
    pendingFlush: dirty,
    countersTotal: Object.keys(state.counters).length,
    counterHits,
    eventsTotal: state.meta.totalEvents || 0,
    eventsBuffered: state.events.length,
    recentErrors
  };
}

// 真清空并立刻落盘
function reset() {
  state = { counters: {}, timers: {}, events: [], meta: { totalEvents: 0 } };
  dirty = true;
  return flush();
}

module.exports = { counter, timer, log, health, reset, flush, FILE };
