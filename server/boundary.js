// ============================================================
// boundary.js — 边界层：每个模块允许读/写的数据域，杜绝越界/混乱
// 模块只能读写其声明的域；越界写被硬性拒绝（对应「边界感/边界层」要求）。
// 零依赖。
// ============================================================
const store = require('./store');
const FILE = 'boundaries.json';

function load() { return store.load(FILE, {}); }
function save(d) { store.save(FILE, d); }

function setBoundary(moduleId, bounds) {
  // 模块层也要防崩：HTTP 层会先校验，但总线/RPA 调用可能绕过 HTTP 契约。
  // 旧实现直接 bounds.read，bounds 为 undefined 时抛 TypeError → 500。
  const id = typeof moduleId === 'string' ? moduleId.trim() : '';
  if (!id) return null;
  const bd = (bounds && typeof bounds === 'object' && !Array.isArray(bounds)) ? bounds : {};
  const strArr = (v) => Array.isArray(v) ? v.filter(x => typeof x === 'string') : [];
  const d = load();
  d[id] = { read: strArr(bd.read), write: strArr(bd.write), events: strArr(bd.events) };
  save(d);
  return d[id];
}
function getBoundary(moduleId) { return load()[moduleId] || null; }

// 越界即拒绝（不产生假成功）
function assert(moduleId, action, target) {
  const b = getBoundary(moduleId);
  if (!b) return { ok: false, reason: '模块未在边界层注册: ' + moduleId };
  if (action === 'write' && !b.write.includes(target))
    return { ok: false, reason: moduleId + ' 无写权限: ' + target };
  if (action === 'read' && !b.read.includes(target))
    return { ok: false, reason: moduleId + ' 无读权限: ' + target };
  return { ok: true };
}

// enforce：执行语义别名（文档与业务统一用 enforce；assert 保留兼容）
function enforce(moduleId, action, target) { return assert(moduleId, action, target); }

module.exports = { load, setBoundary, getBoundary, assert, enforce };
