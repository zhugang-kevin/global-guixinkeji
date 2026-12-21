'use strict';
/* 客户级月度 AI 用量硬额度：文本 tokens / AI 图片张数。
 * - 按 owner + 自然月（UTC YYYY-MM）统计；
 * - 调用前先判断额度，已达上限直接拒绝；
 * - 上游成功后按真实用量入账，不伪造 token 或图片数；
 * - 支持平台级停用开关 OPC_DISABLE_AI_TEXT / OPC_DISABLE_AI_IMAGE。 */
const store = require('./store');
const planLimits = require('./plan-limits');

const FILE = 'usage_quotas.json';

function flag(name) {
  return /^(1|true|yes|on)$/i.test(String(process.env[name] || '').trim());
}
function ownerKey(owner) { return String(owner || '').trim().toLowerCase(); }
function monthOf(d) { return (d instanceof Date ? d : new Date()).toISOString().slice(0, 7); }
function loadAll() {
  const raw = store.load(FILE, {});
  return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
}
function saveAll(map) { store.save(FILE, map, { redaction: true }); }
function readUsage(owner, now) {
  const key = ownerKey(owner);
  const month = monthOf(now);
  const row = (loadAll()[key] || {})[month] || {};
  return {
    owner: key, month,
    textTokens: Math.max(0, Number(row.textTokens) || 0),
    imageGenerations: Math.max(0, Number(row.imageGenerations) || 0),
    updatedAt: row.updatedAt || null
  };
}
function update(owner, now, patch) {
  const key = ownerKey(owner);
  if (!key) return null;
  const month = monthOf(now);
  const map = loadAll();
  const ownerRow = map[key] && typeof map[key] === 'object' ? map[key] : {};
  const cur = ownerRow[month] && typeof ownerRow[month] === 'object' ? ownerRow[month] : {};
  ownerRow[month] = Object.assign({}, cur, patch, { updatedAt: new Date().toISOString() });
  map[key] = ownerRow;
  saveAll(map);
  return readUsage(owner, now);
}
function tokensOf(usage) {
  if (!usage || typeof usage !== 'object') return 0;
  const total = Number(usage.totalTokens);
  if (Number.isFinite(total) && total > 0) return Math.max(0, Math.round(total));
  const pin = Number(usage.promptTokens), pout = Number(usage.completionTokens);
  const sum = (Number.isFinite(pin) ? Math.max(0, pin) : 0) + (Number.isFinite(pout) ? Math.max(0, pout) : 0);
  return Math.round(sum);
}
function assertTextQuota(owner, now) {
  if (flag('OPC_DISABLE_AI_TEXT')) {
    return { ok: false, code: 'AI_DISABLED', msg: '平台已暂停文本生成，请等待平台恢复后再试。' };
  }
  const limits = planLimits.limitsFor(owner);
  const limit = limits.textTokens;
  const used = readUsage(owner, now).textTokens;
  if (Number.isFinite(limit) && used >= limit) {
    return { ok: false, code: 'QUOTA_TEXT_EXCEEDED', used, limit, msg: '本月文本生成额度已用完（已用 ' + used + ' / ' + limit + ' tokens），请等待下月重置或购买文本加量包。' };
  }
  return { ok: true, used, limit };
}
function assertImageQuota(owner, count, now) {
  if (flag('OPC_DISABLE_AI_IMAGE')) {
    return { ok: false, code: 'AI_DISABLED', msg: '平台已暂停 AI 图片生成，请等待平台恢复后再试。' };
  }
  const limits = planLimits.limitsFor(owner);
  const limit = limits.imageGenerations;
  const used = readUsage(owner, now).imageGenerations;
  const need = Math.max(1, Math.ceil(Number(count) || 1));
  if (Number.isFinite(limit) && used + need > limit) {
    return { ok: false, code: 'QUOTA_IMAGE_EXCEEDED', used, limit, requested: need, msg: '本月 AI 图片额度不足（已用 ' + used + ' / ' + limit + ' 张，本次需要 ' + need + ' 张），请等待下月重置或购买图片加量包。' };
  }
  return { ok: true, used, limit };
}
function recordTextUsage(owner, usage, now) {
  const tokens = tokensOf(usage);
  if (!tokens) return readUsage(owner, now);
  const cur = readUsage(owner, now);
  return update(owner, now, { textTokens: cur.textTokens + tokens, imageGenerations: cur.imageGenerations });
}
function recordImageUsage(owner, count, now) {
  const n = Math.max(1, Math.floor(Number(count) || 1));
  const cur = readUsage(owner, now);
  return update(owner, now, { textTokens: cur.textTokens, imageGenerations: cur.imageGenerations + n });
}
function summary(owner, now) {
  const limits = planLimits.limitsFor(owner);
  const usage = readUsage(owner, now);
  const rem = (limit, used) => (Number.isFinite(limit) ? Math.max(0, limit - used) : null);
  return {
    month: usage.month,
    textTokens: usage.textTokens,
    imageGenerations: usage.imageGenerations,
    limits: { textTokens: limits.textTokens, imageGenerations: limits.imageGenerations },
    remaining: {
      textTokens: rem(limits.textTokens, usage.textTokens),
      imageGenerations: rem(limits.imageGenerations, usage.imageGenerations)
    }
  };
}
function clearCache() { /* 预留：当前实时读落盘，避免缓存与多进程不一致 */ }

module.exports = {
  FILE, readUsage, tokensOf,
  assertTextQuota, recordTextUsage,
  assertImageQuota, recordImageUsage,
  summary, clearCache
};
