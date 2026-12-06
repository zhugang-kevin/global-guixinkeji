// ============================================================
// change-context.js — 变更上下文（PR 上下文）：谁改 / 为何改 / 影响什么
// ------------------------------------------------------------
// 业务意义：平台主对线下付款做"授权激活"、导入货代真实费率、导入
// 对账单、发布 Listing —— 这些都是**不可逆且直接影响钱与合规**的动作。
// 没有"为什么改"，出了问题无法回溯，等于没有审计。
// 本模块要求：关键写必须携带一个已存在的变更上下文 id，
// 写成功后把产生的记录号绑定回该上下文，形成可审计链路。
// 零依赖。
// ============================================================
const crypto = require('crypto');
const store = require('./store');
const semantic = require('./semantic');

const FILE = 'changes.json';

function load() { return store.load(FILE, { contexts: {}, bindings: {} }); }
function save(d) { store.save(FILE, d); }

function nextId() {
  const d = load();
  const n = Object.keys(d.contexts).length + 1;
  return 'CR-' + new Date().getFullYear() + '-' + String(n).padStart(4, '0');
}

// 归属判定：owner 依次取「显式参数 → 记录自带 → 'unknown'」。
// **绝不**回退成 '*'（那等于所有租户共用一份变更上下文）。
function resolveOwner(owner, rec) {
  const o = (owner || (rec && rec.owner) || '').toString().trim();
  return o || 'unknown';
}
// 读过滤：owner === '*'（超管）看全部；否则只看自己的。
// owner 缺省时只看 'unknown' —— 默认不跨租户可见。
function visible(c, owner) {
  if (owner === '*') return true;
  const want = (owner || 'unknown').toString().trim();
  return (c && c.owner ? c.owner : 'unknown') === want;
}

// 创建变更上下文
function create(rec, owner) {
  const norm = semantic.normalize('change', rec || {});
  const chk = semantic.check('change', norm);
  if (!chk.ok) return { ok: false, code: 'INVALID', msg: '变更上下文信息不完整', errors: chk.errors };
  const d = load();
  const id = nextId();
  const c = {
    id,
    owner: resolveOwner(owner, rec),
    title: norm.title,
    why: norm.why,
    impact: norm.impact,
    author: norm.author,
    ticket: norm.ticket || '',
    links: Array.isArray(norm.links) ? norm.links.map(String) : [],
    records: [],
    createdAt: new Date().toISOString(),
    fingerprint: crypto.createHash('sha256')
      .update([id, norm.title, norm.why, norm.impact, norm.author].join('|')).digest('hex').slice(0, 16)
  };
  d.contexts[id] = c;
  save(d);
  return { ok: true, change: c };
}

function get(id, owner) {
  const d = load();
  const c = d.contexts[id] || null;
  if (!c) return null;
  return visible(c, owner) ? c : null;
}

function list(owner) {
  const d = load();
  return Object.values(d.contexts)
    .filter(c => visible(c, owner))
    .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
}

// 关键写前校验：必须给出已存在的上下文 id
// 带 owner 时还会校验归属：不能拿别的租户的 contextId 来给自己的写"盖章"
function requireFor(writeId, contextId, owner) {
  if (!contextId) {
    return {
      ok: false, code: 'CONTEXT_REQUIRED',
      msg: '该操作属于关键变更，必须提供变更上下文（先创建 /api/changes，再带 changeContextId）'
    };
  }
  const c = get(contextId, owner);
  if (!c) return { ok: false, code: 'CONTEXT_NOT_FOUND', msg: '变更上下文不存在或不属于当前账号：' + contextId };
  return { ok: true, context: c };
}

// 自动登记变更上下文：关键写即使未显式提供上下文，也必须留下一条
// 真实、可审计的"谁/为何/影响"记录（auto=true 表示由系统按操作登记）。
// 这样"审计回溯"永远是 100% 覆盖，而不是"靠操作人自觉填写"。
function autoCreate(rec) {
  const d = load();
  const id = nextId();
  const c = {
    id,
    owner: resolveOwner(null, rec),
    title: (rec && rec.title) || '关键变更',
    why: (rec && rec.why) || '系统按操作自动登记（调用方未显式提供变更说明）',
    impact: (rec && rec.impact) || '',
    author: (rec && rec.author) || 'system',
    ticket: (rec && rec.ticket) || '',
    links: [],
    records: [],
    auto: true,
    createdAt: new Date().toISOString(),
    fingerprint: crypto.createHash('sha256')
      .update([id, (rec && rec.title) || '', (rec && rec.why) || '', (rec && rec.author) || ''].join('|')).digest('hex').slice(0, 16)
  };
  d.contexts[id] = c;
  save(d);
  return { ok: true, change: c };
}

// 绑定键：owner + ref。
// 历史缺陷：原来只用 ref 做键 → 两个租户生成同号记录（如同一个 Listing id）
// 会互相覆盖对方的审计绑定，等于丢审计证据。
function bindKey(ref, owner) {
  const o = (owner || 'unknown').toString().trim() || 'unknown';
  return o + ':' + ref;
}

// 写成功后绑定：记录号 → 变更上下文（可审计回溯）
function bind(writeId, ref, contextId, owner) {
  if (!ref || !contextId) return { ok: false, reason: 'ref 与 contextId 均必填' };
  const d = load();
  const c = d.contexts[contextId];
  if (!c) return { ok: false, reason: '变更上下文不存在：' + contextId };
  if (owner && !visible(c, owner)) {
    return { ok: false, reason: '变更上下文不属于当前账号：' + contextId };
  }
  if (!c.records.includes(ref)) c.records.push(ref);
  d.bindings[bindKey(ref, owner || c.owner)] = {
    contextId, writeId, owner: c.owner, at: new Date().toISOString()
  };
  save(d);
  return { ok: true, change: c };
}

// 反查：某条记录由哪个变更产生（按当前账号过滤）
function contextOf(ref, owner) {
  const d = load();
  const want = (owner || 'unknown').toString().trim() || 'unknown';
  // 先按 owner 精确命中；owner==='*' 时再退回全局查找
  let b = d.bindings[bindKey(ref, want)];
  if (!b && owner === '*') {
    const k = Object.keys(d.bindings).filter(x => x.slice(x.indexOf(':') + 1) === ref);
    b = k.length ? d.bindings[k[0]] : null;
  }
  if (!b) return null;
  const c = d.contexts[b.contextId];
  if (!c) return null;
  if (!visible(c, owner)) return null;
  return { change: c, binding: b };
}

// 审计视图：某变更上下文牵动了哪些记录
function trace(contextId, owner) {
  const c = get(contextId, owner);
  if (!c) return { ok: false, code: 'NOT_FOUND', msg: '变更上下文不存在或无权查看' };
  const d = load();
  const records = Object.keys(d.bindings)
    .filter(r => d.bindings[r].contextId === contextId)
    .map(r => ({ ref: r.slice(r.indexOf(':') + 1), writeId: d.bindings[r].writeId, at: d.bindings[r].at }));
  return { ok: true, change: c, records };
}

function summary(owner) {
  const d = load();
  const cs = Object.values(d.contexts).filter(c => visible(c, owner));
  const visibleIds = new Set(cs.map(c => c.id));
  const bindings = Object.keys(d.bindings).filter(k => visibleIds.has(d.bindings[k].contextId));
  return {
    ok: true,
    total: cs.length,
    bindings: bindings.length,
    lastCreatedAt: cs.length ? cs.map(c => c.createdAt).sort().slice(-1)[0] : null
  };
}

module.exports = { create, autoCreate, get, list, requireFor, bind, contextOf, trace, summary, FILE };
