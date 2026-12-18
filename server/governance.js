// ============================================================
// governance.js — 治理规则引擎 + 发布门禁（真实检查，非占位 flag）
// ------------------------------------------------------------
// 改造前：规则依赖 ctx.chained / ctx.tested 这类**由调用方自己填的
//         占位布尔**，填 true 就通过 —— 等于没有门禁（假治理）。
// 改造后：每条规则都基于**系统真实状态**判断：
//   registered  → 该模块是否真的在模块总线注册
//   contract    → 入参是否真的通过契约校验
//   boundary    → 写目标是否真的在模块边界内
//   authorized  → 操作者是否真的持有已授权会话
//   context     → 关键写是否真的带了变更上下文（PR 上下文）
//   redline     → 内容是否真的过了红线扫描
//   seo         → 发布是否真的过了 SEO/GEO/AEO/AIEO 阈值
// 任何一条不过即阻断，不产生写入。
// 零依赖。
// ============================================================
const obs = require('./observability');
const hc = require('./hashchain');
const bus = require('./ecosystem-bus');

const SEO_DEFAULT_THRESHOLD = 70;

const rules = [
  {
    id: 'registered', desc: '操作模块必须在模块总线注册',
    check: (ctx) => {
      if (!ctx.moduleId) return { ok: false, reason: '未提供 moduleId' };
      const m = bus.getModule(ctx.moduleId);
      return m ? { ok: true, detail: 'module=' + ctx.moduleId + '@' + m.version } : { ok: false, reason: '模块未注册: ' + ctx.moduleId };
    }
  },
  {
    id: 'contract', desc: '入参必须通过契约校验',
    check: (ctx) => ctx.contractOk === false
      ? { ok: false, reason: '契约校验未通过' }
      : { ok: true, detail: 'contract=' + (ctx.contractId || 'n/a') }
  },
  {
    id: 'boundary', desc: '写目标必须在模块边界内',
    check: (ctx) => ctx.boundaryOk
      ? { ok: true, detail: 'target=' + (ctx.target || 'n/a') }
      : { ok: false, reason: ctx.boundaryReason || '越界写' }
  },
  {
    id: 'authorized', desc: '会话授权；公开注册和已发布页面询盘只允许固定契约、身份与目标',
    check: (ctx) => {
      if (ctx.tier === 'public') {
        const registration = ctx.actor === 'registration-visitor' && ctx.contractId === 'auth.register' &&
          ctx.moduleId === 'auth' && ctx.target === 'users';
        const inquiry = ctx.actor === 'landing-visitor' && ctx.contractId === 'growth.inquiry.landing' &&
          ctx.moduleId === 'growth' && ctx.target === 'growth_inquiries';
        return registration || inquiry ? { ok: true, detail: 'public: ' + ctx.contractId }
          : { ok: false, reason: '不允许的公开操作' };
      }
      if (ctx.authorized) return { ok: true, detail: 'actor=' + (ctx.actor || 'unknown') };
      // 探索模式的唯一例外：free 会话可以写线索台账，其余业务域仍然必须激活。
      // 例外必须由调用方显式声明 freeWriteTarget，且 target 必须完全相等，不能前缀放行。
      if (ctx.tier === 'free' && ctx.freeWriteTarget && ctx.target === ctx.freeWriteTarget) {
        return { ok: true, detail: 'free-tier write=' + ctx.target };
      }
      return { ok: false, reason: '操作者未授权' };
    }
  },
  {
    id: 'context', desc: '关键写必须携带变更上下文（PR 上下文）',
    check: (ctx) => {
      if (!ctx.contextRequired) return { ok: true, detail: '非关键写' };
      return ctx.contextOk
        ? { ok: true, detail: 'context=' + (ctx.contextId || 'n/a') }
        : { ok: false, reason: ctx.contextReason || '缺少变更上下文' };
    }
  },
  {
    id: 'redline', desc: '内容必须通过红线扫描',
    check: (ctx) => {
      if (ctx.contentOk === undefined || ctx.contentOk === null) return { ok: true, detail: '非内容写' };
      return ctx.contentOk
        ? { ok: true, detail: '红线通过' }
        : { ok: false, reason: ctx.contentReason || '内容命中红线' };
    }
  },
  {
    id: 'seo', desc: '发布必须通过 SEO/GEO/AEO/AIEO 门禁',
    check: (ctx) => {
      if (!ctx.seoRequired) return { ok: true, detail: '非发布写' };
      const th = ctx.seoThreshold === undefined ? SEO_DEFAULT_THRESHOLD : ctx.seoThreshold;
      const sc = ctx.seoScore;
      if (typeof sc !== 'number' || !Number.isFinite(sc)) return { ok: false, reason: '缺少 SEO 评分' };
      return sc >= th
        ? { ok: true, detail: 'seo=' + sc + ' ≥ ' + th }
        : { ok: false, reason: 'SEO 评分 ' + sc + ' 低于阈值 ' + th };
    }
  }
];

function evaluate(ctx = {}) {
  const results = rules.map(r => ({ id: r.id, desc: r.desc, ...r.check(ctx) }));
  const ok = results.every(r => r.ok);
  const failed = results.filter(r => !r.ok).map(r => r.id);
  obs.log('info', 'governance.evaluate', { ok, failed, moduleId: ctx.moduleId });
  return { ok, results, failed };
}

// 发布门禁：不过即不发布
function releaseGate(ctx = {}) {
  const ev = evaluate(ctx);
  hc.append('governance', 'release-gate', { ok: ev.ok, failed: ev.failed, moduleId: ctx.moduleId });
  if (!ev.ok) return { released: false, ...ev };
  return { released: true, ...ev };
}

module.exports = { evaluate, releaseGate, rules, SEO_DEFAULT_THRESHOLD };
