'use strict';
/* 外贸系统套餐目录与硬额度：启航版 / 成长版 / 旗舰版。
 * 旧套餐 ID 归并到三档，避免既有账号失配；平台主账号保留内部无限额度。 */
const auth = require('./auth-core');

const PUBLIC_PLAN_IDS = ['starter', 'pro', 'flagship'];
const LEGACY_ALIASES = { standard: 'starter', basic: 'starter', professional: 'pro' };
const PLAN_IDS = ['starter', 'pro', 'flagship', 'platform-owner', 'standard', 'basic', 'professional'];

const PLANS = {
  starter: {
    id: 'starter', label: '启航版', tagline: '适合刚起步的小商家，先把店铺、商品和内容跑起来',
    price: { currency: 'CNY', monthly: 599, yearly: 5980, unit: '元' },
    limits: { stores: 3, landingPages: 3, distributionItems: 20 },
    services: [
      '平台核心功能：仪表盘、商品、内容与搜索优化、落地页、店铺、订单、结算、报关、物流、增长工作台、经营复盘',
      '新手引导、模板库和知识库',
      '在线工单支持：普通队列，查看回复、要求补充或确认验收'
    ],
    notes: '以自助入驻为主；不包含专属实施和代运营。'
  },
  pro: {
    id: 'pro', label: '成长版', tagline: '适合有团队的跨境商家和工厂，提高多店与内容运营效率',
    price: { currency: 'CNY', monthly: 1999, yearly: 19800, unit: '元' },
    limits: { stores: 10, landingPages: 15, distributionItems: 200 },
    services: [
      '包含启航版全部功能，店铺、落地页和内容分发额度更高',
      '一次上线实施与使用培训协助（每账号一次，以商家验收为准）',
      '优先工单支持：排在普通队列之前，平台接单后可追踪结果'
    ],
    notes: '实施与培训按合同范围执行；不承诺销量、流量或平台审核结果。'
  },
  flagship: {
    id: 'flagship', label: '旗舰版 / 服务机构版', tagline: '适合多品牌、多店铺和服务机构，按更高额度与服务级别交付',
    price: { currency: 'CNY', monthly: 5999, yearly: 59800, unit: '元' },
    limits: { stores: 30, landingPages: 50, distributionItems: 500 },
    services: [
      '包含成长版全部功能，店铺、落地页和内容分发额度最高',
      '专属实施对接、培训和阶段复盘：专人接单，提交成果后由商家验收',
      '定制模板、接口或私有化部署按项目另行评估'
    ],
    notes: '服务内容与响应级别以合同为准；当前单账号模型不包含子账号。'
  },
  'platform-owner': {
    id: 'platform-owner', label: '平台内部账号', tagline: '平台负责人的内部管理账号，不对外售卖',
    price: null,
    limits: { stores: Infinity, landingPages: Infinity, distributionItems: Infinity },
    services: ['平台管理与全部内部功能'],
    notes: '内部账号，不对外售卖。'
  }
};

const LIMITS = {};
for (const id of Object.keys(PLANS)) LIMITS[id] = PLANS[id].limits;
LIMITS.standard = PLANS.starter.limits;
LIMITS.basic = PLANS.starter.limits;
LIMITS.professional = PLANS.pro.limits;

function canonical(id) {
  const raw = String(id || '').trim().toLowerCase();
  const mapped = Object.hasOwn(LEGACY_ALIASES, raw) ? LEGACY_ALIASES[raw] : raw;
  return Object.hasOwn(PLANS, mapped) ? mapped : 'starter';
}

function getPlan(id) {
  return PLANS[canonical(id)];
}

function listPublic() {
  return PUBLIC_PLAN_IDS.map(id => {
    const p = PLANS[id];
    return {
      id: p.id, label: p.label, tagline: p.tagline, price: p.price,
      limits: p.limits, services: p.services.slice(), notes: p.notes
    };
  });
}

function planOf(owner) {
  const users = auth.loadUsers();
  const u = users.find((x) => String(x.username || '').toLowerCase() === String(owner || '').toLowerCase()
    || (x.email && String(x.email).toLowerCase() === String(owner || '').toLowerCase()));
  const plan = canonical(u && u.plan);
  return plan === 'platform-owner' && u?.role !== 'superadmin' ? 'starter' : plan;
}

function limitsFor(owner) {
  return getPlan(planOf(owner)).limits;
}

const RESOURCE_META = {
  stores: {
    key: 'stores', limitKey: 'stores', code: 'PLAN_LIMIT_STORES', name: '店铺',
    msg: (n) => '当前套餐最多 ' + n + ' 个店铺，已达上限。升级套餐后可继续添加。'
  },
  landingPages: {
    key: 'landingPages', limitKey: 'landingPages', code: 'PLAN_LIMIT_LANDING_PAGES', name: '落地页',
    msg: (n) => '当前套餐最多 ' + n + ' 个落地页，已达上限。升级套餐后可继续添加。'
  },
  distributionItems: {
    key: 'distributionItems', limitKey: 'distributionItems', code: 'PLAN_LIMIT_DISTRIBUTION_ITEMS', name: '内容分发记录',
    msg: (n) => '当前套餐最多 ' + n + ' 条内容分发记录，已达上限。升级套餐后可继续添加。'
  }
};

function assertQuota(owner, resource, currentCount) {
  const meta = RESOURCE_META[resource];
  if (!meta) return { ok: true };
  const limit = limitsFor(owner)[meta.limitKey];
  if (!Number.isFinite(limit)) return { ok: true };
  if (Number(currentCount) >= limit) {
    return { ok: false, code: meta.code, msg: meta.msg(limit), limit, resource };
  }
  return { ok: true };
}

function assertStoreQuota(owner, currentCount) {
  return assertQuota(owner, 'stores', currentCount);
}

module.exports = {
  PLAN_IDS, PUBLIC_PLAN_IDS, PLANS, LIMITS,
  canonical, getPlan, listPublic, planOf, limitsFor,
  assertQuota, assertStoreQuota
};
