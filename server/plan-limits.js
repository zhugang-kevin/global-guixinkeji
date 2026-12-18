'use strict';
/* 外贸系统套餐硬约束：店铺数。用户数在现有单账号模型下没有“同主体多用户”承载，
 * 不伪造一个计数；店铺数按套餐真实拦截。 */
const auth = require('./auth-core');

const PLAN_IDS = ['standard', 'starter', 'basic', 'pro', 'professional', 'flagship', 'platform-owner'];
const LIMITS = {
  standard: { stores: 3 },
  starter: { stores: 3 },
  basic: { stores: 3 },
  pro: { stores: 10 },
  professional: { stores: 10 },
  flagship: { stores: 30 },
  'platform-owner': { stores: Infinity }
};

function planOf(owner) {
  const users = auth.loadUsers();
  const u = users.find((x) => String(x.username || '').toLowerCase() === String(owner || '').toLowerCase()
    || (x.email && String(x.email).toLowerCase() === String(owner || '').toLowerCase()));
  return (u && u.plan) || 'standard';
}

function limitsFor(owner) {
  return LIMITS[String(planOf(owner)).toLowerCase()] || LIMITS.standard;
}

function assertStoreQuota(owner, currentCount) {
  const lim = limitsFor(owner);
  if (Number(currentCount) >= lim.stores) {
    return {
      ok: false,
      code: 'PLAN_LIMIT_STORES',
      msg: '当前套餐最多 ' + lim.stores + ' 个店铺，已达上限。升级套餐后可继续添加。'
    };
  }
  return { ok: true };
}

module.exports = { PLAN_IDS, LIMITS, planOf, limitsFor, assertStoreQuota };
