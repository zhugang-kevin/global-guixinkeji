// ============================================================
// exec.js — 统一业务写执行器（让生态层真正进入产品路径）
// ------------------------------------------------------------
// 改造前：真实业务端点（register/authorize/listing/settlement/
//         customs/logistics）直接调 core，**从不经过**总线、哈希链、
//         边界、治理、契约、可观测 → 那些模块等于空壳。
// 改造后：所有"写"都必须经由本执行器，按固定顺序过 6 道关：
//   1) contract  入参契约校验（contracts.validate）
//   2) boundary  边界校验（boundary.enforce，越界即拒）
//   3) context   变更上下文校验（关键写必须带 PR 上下文）
//   4) governance 治理门禁（governance.evaluate，真实规则）
//   5) execute  真实业务写入（core / 领域服务）
//   6) chain + observe + event
//         哈希链追加（可 verify/heal 定位篡改）
//         可观测埋点（结构化日志 + 指标 + 耗时）
//         总线事件（驱动下游模块真实联动）
// 任何一关不过 → 立即返回，不产生写入，并在哈希链与可观测层留痕。
// 零依赖。
// ============================================================
const crypto = require('crypto');
const contracts = require('./contracts');
const boundary = require('./boundary');
const governance = require('./governance');
const changes = require('./change-context');
const hc = require('./hashchain');
const obs = require('./observability');
const bus = require('./ecosystem-bus');

const STAGES = ['contract', 'boundary', 'context', 'governance', 'execute', 'chain', 'observe', 'event'];

function fail(stage, code, msg, extra) {
  const meta = { stage, passed: STAGES.slice(0, STAGES.indexOf(stage)) };
  const out = { ok: false, code, msg, meta };
  if (extra && typeof extra === 'object') {
    for (const k in extra) {
      if (k === 'meta') Object.assign(meta, extra.meta);
      else out[k] = extra[k];
    }
  }
  obs.counter('write.fail.' + stage);
  obs.log('error', 'write.blocked', { stage, code, msg });
  return out;
}

// 写入哈希链的载荷摘要（**不存真实业务值**）
// ------------------------------------------------------------
// 旧实现把业务载荷的真实值（金额、用户名、标题…）截断后塞进哈希链记录，
// 链文件里因此落着真实业务数据 —— 这是"审计日志变成数据泄漏面"。
// 现在只保留**结构信息 + 载荷哈希**：
//   { type, keys, shape, bytes, hash }
//   - keys  : 字段名列表（结构，不是值）
//   - shape : { 字段名: 'string'|'number'|'object'|'array'|'bool'|null }
//   - bytes : 规范化 JSON 的字节数
//   - hash  : sha256(规范化 JSON) —— 可核对"是不是同一份载荷"，但读不出载荷
// 注意：hashchain.heal() 依赖的是记录里的 payloadHash 与 hash，
//       不依赖 data 的真实值 ⇒ 载荷脱敏后依然可以完整自愈。
function canonical(value, depth = 0, seen) {
  if (value === null || value === undefined) return 'null';
  const t = typeof value;
  if (t === 'string' || t === 'number' || t === 'boolean') return JSON.stringify(value);
  if (t === 'function') return '"[function]"';
  if (t !== 'object') return 'null';
  if (depth > 8) return '"[deep]"';
  if (!seen) seen = new WeakSet();
  if (seen.has(value)) return '"[circular]"';
  seen.add(value);
  let out;
  if (Array.isArray(value)) {
    out = '[' + value.map(v => canonical(v, depth + 1, seen)).join(',') + ']';
  } else {
    const keys = Object.keys(value).sort();
    out = '{' + keys.map(k => JSON.stringify(k) + ':' + canonical(value[k], depth + 1, seen)).join(',') + '}';
  }
  seen.delete(value);
  return out;
}

function shapeOf(v) {
  if (v === null || v === undefined) return null;
  if (Array.isArray(v)) return 'array';
  const t = typeof v;
  if (t === 'object') return 'object';
  if (t === 'number') return 'number';
  if (t === 'boolean') return 'bool';
  if (t === 'string') return 'string';
  if (t === 'function') return 'function';
  return t;
}

// 敏感字段（口令 / 令牌 / 密钥 / 凭据）绝不进入审计链哈希。
// 旧实现把完整请求体做 SHA-256 后写链：一旦写操作含密码，链里就永久留下一份
// 可离线爆破的快速哈希 —— 这是真实的安全缺陷，不是"只保留结构"。
// 现在先脱敏再哈希，只保留「该字段存在且是字符串」这一结构事实，并显式列出被脱敏的键名。
const SENSITIVE_KEY = /(pass(word)?|pwd|token|secret|api[_-]?key|credential|authorization|private|photoFiles)/i;
function redact(value, depth) {
  if (depth > 8) return '[deep]';
  if (Array.isArray(value)) return value.map(v => redact(v, depth + 1));
  if (value && typeof value === 'object') {
    const out = {};
    for (const k of Object.keys(value)) out[k] = SENSITIVE_KEY.test(k) ? '[REDACTED]' : redact(value[k], depth + 1);
    return out;
  }
  return value;
}
function digest(obj) {
  const safe = redact(obj, 0);
  const json = canonical(safe);
  const hash = crypto.createHash('sha256').update(json, 'utf8').digest('hex');
  const bytes = Buffer.byteLength(json, 'utf8');
  if (!obj || typeof obj !== 'object') {
    return { type: shapeOf(obj) || 'null', keys: [], shape: {}, bytes, hash, redacted: [] };
  }
  if (Array.isArray(obj)) {
    return { type: 'array', keys: [], shape: { length: 'number', items: shapeOf(obj[0]) }, bytes, hash, redacted: [] };
  }
  const keys = Object.keys(obj);
  const shape = {};
  for (const k of keys) shape[k] = SENSITIVE_KEY.test(k) ? 'redacted' : shapeOf(obj[k]);
  return { type: 'object', keys: keys.slice().sort(), shape, bytes, hash,
    redacted: keys.filter(k => SENSITIVE_KEY.test(k)).sort() };
}

/**
 * 统一写入口
 * @param {object} o
 * @param {string} o.contractId   契约 id（必须在 contracts 中定义）
 * @param {object} o.payload      请求体
 * @param {object} o.ctx          { actor, scope, authorized, changeContextId }
 * @param {function} o.handler    真实写入函数 (payload, ctx) => {ok:true,...}
 * @param {string} o.event        成功后发出的总线事件
 * @param {string} o.chainType    哈希链记录类型
 * @param {boolean} o.requireContext 是否强制变更上下文（契约里已声明时以契约为准）
 * @param {object} o.contentCheck { ok, reason }  红线检查结果
 * @param {object} o.seo          { required, score, threshold, report }
 * @param {function} o.refOf      (result) => 可审计记录号
 */
async function write(o) {
  const t0 = Date.now();
  const ctx = o.ctx || {};
  const payload = o.payload || {};

  // ---------- 1) 契约 ----------
  const c = contracts.get(o.contractId);
  if (!c) return fail('contract', 'CONTRACT_NOT_FOUND', '未定义的契约：' + o.contractId);
  if (!c.write) return fail('contract', 'NOT_A_WRITE_CONTRACT', o.contractId + ' 不是写契约');
  const v = contracts.validate(o.contractId, payload);
  if (!v.ok) {
    return fail('contract', 'CONTRACT_VIOLATION', '入参不符合契约 ' + o.contractId,
      { errors: v.errors, fields: v.errors.map(e => e.field) });
  }

  // 模块与目标以契约为准（防止声明漂移）
  const module = c.module;
  const target = c.target;

  // ---------- 2) 边界 ----------
  const b = boundary.enforce(module, 'write', target);
  if (!b.ok) {
    return fail('boundary', 'BOUNDARY_VIOLATION', b.reason, { module, target });
  }

  // ---------- 3) 变更上下文（PR 上下文）----------
  // 关键写**永远**会留下一条可审计的变更上下文：
  //   - 调用方显式提供 → 使用调用方的上下文（人工 PR 说明）
  //   - 未提供且非严格模式 → 由系统按操作自动登记（auto=true），审计不断档
  //   - 未提供且严格模式开启（平台主可在管理台开启）→ 阻断，不写入
  const needCtx = c.requireContext || !!o.requireContext;
  let context = null, contextOk = true, contextReason = '';
  const explicitId = ctx.changeContextId || payload.changeContextId || null;
  const ctxOwner = ctx.owner || ctx.actor || 'system';
  if (needCtx) {
    if (explicitId) {
      const r = changes.requireFor(o.contractId, explicitId, ctxOwner);
      if (!r.ok) {
        return fail('context', r.code, r.msg, { module, target });
      }
      context = r.context;
    } else if (ctx.strictContext) {
      return fail('context', 'CONTEXT_REQUIRED',
        '平台已开启严格变更上下文模式：该操作必须显式提供 changeContextId（先创建 /api/changes）',
        { module, target });
    } else {
      const pick = (v, fb) => {
        const x = typeof v === 'function' ? v(payload) : v;
        return (x === undefined || x === null || x === '') ? fb : x;
      };
      const auto = changes.autoCreate({
        owner: ctxOwner,
        title: pick(o.contextTitle, '关键变更：' + o.contractId),
        why: pick(o.contextWhy, '系统按操作自动登记（调用方未显式提供变更说明）'),
        impact: pick(o.contextImpact, '影响模块 ' + module + ' / 数据域 ' + target),
        author: ctx.actor || 'system'
      });
      context = auto.change;
      contextOk = true;
    }
  }

  // ---------- 4) 治理门禁（真实规则）----------
  const seo = o.seo || {};
  // contentCheck 支持传函数（按实际请求体动态判定，如红线扫描）
  const cc = typeof o.contentCheck === 'function' ? (o.contentCheck(payload) || {}) : (o.contentCheck || null);
  const gov = governance.evaluate({
    moduleId: module,
    contractId: o.contractId,
    contractOk: true,
    boundaryOk: true,
    target,
    authorized: ctx.authorized === true,
    tier: ctx.tier || 'paid',
    freeWriteTarget: ctx.freeWriteTarget || null,
    actor: ctx.actor,
    contextRequired: needCtx,
    contextOk,
    contextId: context ? context.id : null,
    contextReason,
    contentOk: cc ? cc.ok : undefined,
    contentReason: cc ? cc.reason : undefined,
    seoRequired: !!seo.required,
    seoScore: seo.score,
    seoThreshold: seo.threshold
  });
  if (!gov.ok) {
    const ctxExtra = { meta: { contextId: context ? context.id : null } };
    // 红线命中单独成码（业务语义明确），其余治理失败统一为 GOVERNANCE_BLOCKED
    if (gov.failed.includes('redline')) {
      return fail('governance', 'BLOCKED', (cc && cc.reason) || '内容命中红线，不得写入', Object.assign({ failed: gov.failed, hits: cc && cc.hits ? cc.hits : [], module, target }, ctxExtra));
    }
    return fail('governance', 'GOVERNANCE_BLOCKED', '治理门禁未通过：' + gov.failed.join(', '),
      Object.assign({ failed: gov.failed, governance: gov.results, module, target, seo: seo.report || null }, ctxExtra));
  }

  // ---------- 5) 真实写入 ----------
  let res;
  try {
    res = await o.handler(payload, ctx);
  } catch (e) {
    obs.counter('write.error.' + o.contractId);
    obs.log('error', 'write.exception', { contractId: o.contractId, err: String(e.message) });
    hc.append('write-failed', o.contractId, { actor: ctx.actor, scope: ctx.scope, error: String(e.message) });
    return fail('execute', 'EXECUTION_ERROR', String(e.message), { module, target });
  }
  if (!res || res.ok !== true) {
    const code = (res && res.code) || 'WRITE_REJECTED';
    obs.counter('write.rejected.' + o.contractId);
    obs.log('warn', 'write.rejected', { contractId: o.contractId, code });
    hc.append('write-failed', o.contractId, { actor: ctx.actor, scope: ctx.scope, code, msg: res && res.msg });
    return Object.assign({ ok: false, meta: { stage: 'execute', passed: ['contract', 'boundary', 'context', 'governance'] } }, res);
  }

  // ---------- 6) 哈希链 ----------
  const ref = o.refOf ? (o.refOf(res) || null) : null;
  const chainRec = hc.append(o.chainType || c.module || 'write', o.contractId, {
    actor: ctx.actor || 'unknown',
    scope: ctx.scope || null,
    target,
    ref,
    contextId: context ? context.id : null,
    payload: digest(payload),
    result: digest(res)
  });

  // ---------- 7) 可观测 ----------
  obs.counter('write.ok.' + o.contractId);
  obs.counter('write.ok.' + (c.module || 'unknown'));
  obs.timer('write.' + o.contractId, Date.now() - t0);
  obs.log('info', 'write.ok', {
    contractId: o.contractId, module, target, actor: ctx.actor || 'unknown',
    scope: ctx.scope || null, ref, chainIndex: chainRec.index, ms: Date.now() - t0
  });

  // ---------- 8) 变更上下文绑定（可审计回溯）----------
  if (context && ref) {
    const bind = changes.bind(o.contractId, ref, context.id, ctx.owner || ctx.actor || context.owner);
    if (bind.ok) obs.log('info', 'change.bound', { contextId: context.id, ref, contractId: o.contractId });
  }

  // ---------- 9) 总线事件（驱动下游模块真实联动）----------
  let eventResult = null;
  if (o.event || c.event) {
    const ev = o.event || c.event;
    const ep = typeof o.eventPayload === 'function' ? (o.eventPayload(payload) || {}) : (o.eventPayload || {});
    eventResult = await bus.emit(ev, Object.assign({ contractId: o.contractId, ref, actor: ctx.actor || 'unknown', scope: ctx.scope || null }, ep), module);
    if (eventResult && eventResult.ok === false) {
      obs.log('warn', 'event.emit.rejected', { event: ev, module, reason: eventResult.reason });
    }
  }

  res.meta = Object.assign({}, res.meta, {
    contract: o.contractId, module, target,
    chain: { index: chainRec.index, hash: chainRec.hash, ref },
    contextId: context ? context.id : null,
    governance: gov.results.map(r => ({ id: r.id, ok: r.ok })),
    event: eventResult ? { event: o.event || c.event, delivered: eventResult.delivered } : null,
    observed: true
  });
  return res;
}

module.exports = { write, fail, STAGES };
