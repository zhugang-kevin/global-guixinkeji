// ============================================================
// ecosystem-bus.js — 模块注册表 + 模块间事件总线 + 模块能力调用
// 让每个模块「独立」（自带 id/能力/边界声明），又能「互通」（事件总线 + 能力调用）。
// 零依赖（仅 Node 内置）。所有动作都会进入可观测层与哈希链（见 observability.js / hashchain.js）。
// ============================================================
const obs = require('./observability');
const hc = require('./hashchain');

const registry = new Map();    // moduleId -> module 元信息
const handlers = new Map();    // moduleId -> { handlerName: async fn }
const subscribers = new Map(); // event    -> [fn]

// 已入链的模块版本登记：'moduleId@version' -> true
//
// 为什么需要它：模块注册是**启动期**事件，不是业务动作。
// 早期实现每次进程启动都往业务审计链追加 11 条 register:* 记录 ——
// 于是「平台主打开审计轨迹」看到的全是启动噪声，而且链每重启一次就长 11 条。
// 现在改为**每个安装只记一次**（同 id 同版本不重复入链；版本变了才追加新记录，
// 因为那确实是一次值得留痕的变更）。首次启动仍然会记录，所以链不会为空。
const registeredVersions = new Set();
(function seedRegisteredVersions() {
  try {
    const chain = hc.load().chain || [];
    for (const r of chain) {
      if (!r || r.type !== 'module') continue;
      const ref = String(r.ref || '');
      if (ref.indexOf('register:') !== 0) continue;
      const id = ref.slice('register:'.length);
      const ver = r.data && r.data.version ? String(r.data.version) : '';
      if (id && ver) registeredVersions.add(id + '@' + ver);
    }
  } catch (e) { /* 链读不出来时按"未登记"处理，后续仍会正常追加 */ }
})();

// 模块契约校验：缺一项即不合格（杜绝「空模块 / 假模块」）
function validateContract(m) {
  const errs = [];
  if (!m || typeof m !== 'object') return ['module 必须是对象'];
  if (!m.id) errs.push('缺少 id');
  if (!m.name) errs.push('缺少 name');
  if (!m.version) errs.push('缺少 version');
  if (!Array.isArray(m.capabilities)) errs.push('capabilities 必须是数组');
  if (!m.boundaries || typeof m.boundaries !== 'object') errs.push('boundaries 必须是对象');
  return errs;
}

function registerModule(m) {
  const errs = validateContract(m);
  if (errs.length) return { ok: false, errs };
  registry.set(m.id, { ...m, registeredAt: new Date().toISOString() });
  obs.log('info', 'module.registered', { id: m.id, name: m.name });
  // 同一 id + 同一版本不重复入链（重启不再往业务审计链灌启动噪声）
  const key = m.id + '@' + m.version;
  if (!registeredVersions.has(key)) {
    registeredVersions.add(key);
    hc.append('module', 'register:' + m.id, { id: m.id, name: m.name, version: m.version });
  }
  return { ok: true, module: registry.get(m.id) };
}

function registerHandler(moduleId, name, fn) {
  if (!registry.has(moduleId)) return { ok: false, reason: 'module 未注册: ' + moduleId };
  if (typeof fn !== 'function') return { ok: false, reason: 'handler 必须是函数' };
  if (!handlers.has(moduleId)) handlers.set(moduleId, {});
  handlers.get(moduleId)[name] = fn;
  return { ok: true };
}

function getModule(id) { return registry.get(id) || null; }
function getModules() { return Array.from(registry.values()); }
function hasHandler(moduleId, name) { return !!(handlers.get(moduleId) && handlers.get(moduleId)[name]); }

// 跨模块能力调用（互通的核心）
async function call(moduleId, name, input, ctx = {}) {
  const m = handlers.get(moduleId);
  if (!m || !m[name]) throw new Error('handler 不存在: ' + moduleId + '.' + name);
  const t0 = Date.now();
  try {
    const out = await m[name](input, ctx);
    obs.counter('bus.call.' + moduleId + '.' + name + '.ok');
    obs.timer('bus.call.' + moduleId + '.' + name, Date.now() - t0);
    return out;
  } catch (e) {
    obs.counter('bus.call.' + moduleId + '.' + name + '.fail');
    throw e;
  }
}

function on(event, fn) {
  if (!subscribers.has(event)) subscribers.set(event, []);
  subscribers.get(event).push(fn);
  return () => {
    const arr = subscribers.get(event); const i = arr.indexOf(fn);
    if (i >= 0) arr.splice(i, 1);
  };
}

// 事件总线：模块借此互通（如 settlement 导入后通知 logistics）
async function emit(event, payload, from = 'system') {
  if (from !== 'system' && !registry.has(from)) return { ok: false, reason: 'emit 来源未注册: ' + from };
  obs.log('info', 'bus.emit', { event, from });
  hc.append('event', event, { from, payload: typeof payload === 'object' ? undefined : payload });
  const subs = subscribers.get(event) || [];
  const results = [];
  for (const fn of subs) {
    try { results.push(await fn(payload, { from, event })); }
    catch (e) { results.push({ error: String(e.message) }); }
  }
  return { ok: true, delivered: subs.length, results };
}

module.exports = {
  registerModule, registerHandler, getModule, getModules, hasHandler,
  call, on, emit, validateContract
};
