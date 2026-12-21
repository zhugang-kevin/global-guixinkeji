'use strict';
/* 外贸系统套餐目录与硬额度：启航版 / 成长版 / 专业版。
 * 旧套餐 ID 归并到三档，避免既有账号失配；平台主账号保留内部无限额度。
 * 文本 tokens / AI 图片张数按自然月统计，超限在调用前直接拒绝。
 * 额外店铺通过账号 extraStores 叠加；基础套餐店铺数不被修改。 */
const auth = require('./auth-core');

const PUBLIC_PLAN_IDS = ['starter', 'pro', 'flagship'];
const LEGACY_ALIASES = { standard: 'starter', basic: 'starter', professional: 'pro' };
const PLAN_IDS = ['starter', 'pro', 'flagship', 'platform-owner', 'standard', 'basic', 'professional'];
const MAX_EXTRA_STORES = 100;
const MAX_EXTRA_PACKS = 100;
const EXTRA_TEXT_PACK_TOKENS = 1000000;
const EXTRA_IMAGE_PACK_IMAGES = 50;

const PLANS = {
  starter: {
    id: 'starter', label: '启航版', tagline: '适合刚起步的小商家，先把一个店铺、商品和内容跑起来',
    price: { currency: 'CNY', monthly: 299, yearly: 2980, unit: '元' },
    limits: { stores: 1, users: 3, landingPages: 3, distributionItems: 20, textTokens: 100000, imageGenerations: 20 },
    services: [
      '1 个商家账号 + 1 家店铺 + 3 个用户（含所有者）',
      '平台核心功能：仪表盘、商品、内容与搜索优化、落地页、店铺、订单、结算、报关、物流、增长工作台、经营复盘',
      '文本生成额度 10 万 tokens/月，AI 图片额度 20 张/月',
      '新手引导、模板库和知识库',
      '在线工单支持：普通队列，查看回复、要求补充或确认验收'
    ],
    notes: '以自助入驻为主；不包含专属实施和代运营。外部 API、物流、支付、报关费用另计。'
  },
  pro: {
    id: 'pro', label: '成长版', tagline: '适合有团队的跨境商家和工厂，提高多店与内容运营效率',
    price: { currency: 'CNY', monthly: 699, yearly: 6980, unit: '元' },
    limits: { stores: 3, users: 10, landingPages: 15, distributionItems: 200, textTokens: 300000, imageGenerations: 80 },
    services: [
      '包含启航版全部功能，支持 3 家店铺、10 个用户（含所有者）',
      '文本生成额度 30 万 tokens/月，AI 图片额度 80 张/月',
      '批量内容、批量上架前检查和发布辅助',
      '一次上线实施与使用培训协助（每账号一次，以商家验收为准）',
      '优先工单支持：排在普通队列之前，平台接单后可追踪结果'
    ],
    notes: '实施与培训按合同范围执行；不承诺销量、流量或平台审核结果。'
  },
  flagship: {
    id: 'flagship', label: '专业版 / 服务机构版', tagline: '适合多品牌、多店铺和服务机构，按更高额度与服务级别交付',
    price: { currency: 'CNY', monthly: 1999, yearly: 19980, unit: '元' },
    limits: { stores: 10, users: 30, landingPages: 50, distributionItems: 500, textTokens: 1000000, imageGenerations: 300 },
    services: [
      '包含成长版全部功能，支持 10 家店铺、30 个用户（含所有者）',
      '文本生成额度 100 万 tokens/月，AI 图片额度 300 张/月',
      '专属实施对接、培训和阶段复盘：专人接单，提交成果后由商家验收',
      '定制模板、接口或私有化部署按项目另行评估'
    ],
    notes: '服务内容与响应级别以合同为准；外部接入按实际资质与授权另计。'
  },
  'platform-owner': {
    id: 'platform-owner', label: '平台内部账号', tagline: '平台负责人的内部管理账号，不对外售卖',
    price: null,
    limits: { stores: Infinity, users: Infinity, landingPages: Infinity, distributionItems: Infinity, textTokens: Infinity, imageGenerations: Infinity },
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

function findLocalUser(owner) {
  const users = auth.loadUsers();
  const key = String(owner || '').toLowerCase();
  return users.find((x) => String(x.username || '').toLowerCase() === key
    || (x.email && String(x.email).toLowerCase() === key)) || null;
}

function planOf(owner) {
  const u = findLocalUser(owner);
  const plan = canonical(u && u.plan);
  return plan === 'platform-owner' && u?.role !== 'superadmin' ? 'starter' : plan;
}

function clampExtraStores(v) {
  const n = Number(v);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.min(MAX_EXTRA_STORES, Math.floor(n));
}

function clampPack(v) {
  const n = Number(v);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.min(MAX_EXTRA_PACKS, Math.floor(n));
}

function extraStoresOf(owner) {
  const u = findLocalUser(owner);
  return clampExtraStores(u && u.extraStores);
}

function extraPacksOf(owner) {
  const u = findLocalUser(owner);
  return {
    extraTextPacks: clampPack(u && u.extraTextPacks),
    extraImagePacks: clampPack(u && u.extraImagePacks)
  };
}

function limitsFor(owner) {
  const base = getPlan(planOf(owner)).limits;
  const out = Object.assign({}, base);
  const extra = extraStoresOf(owner);
  const packs = extraPacksOf(owner);
  if (extra > 0 && Number.isFinite(base.stores)) out.stores = base.stores + extra;
  if (packs.extraTextPacks > 0 && Number.isFinite(base.textTokens)) out.textTokens = base.textTokens + packs.extraTextPacks * EXTRA_TEXT_PACK_TOKENS;
  if (packs.extraImagePacks > 0 && Number.isFinite(base.imageGenerations)) out.imageGenerations = base.imageGenerations + packs.extraImagePacks * EXTRA_IMAGE_PACK_IMAGES;
  out.extraStores = extra;
  out.extraTextPacks = packs.extraTextPacks;
  out.extraImagePacks = packs.extraImagePacks;
  return out;
}

const RESOURCE_META = {
  stores: {
    key: 'stores', limitKey: 'stores', code: 'PLAN_LIMIT_STORES', name: '店铺',
    msg: (n) => '当前套餐最多 ' + n + ' 个店铺（含额外店铺），已达上限。升级套餐或加购额外店铺后可继续添加。'
  },
  users: {
    key: 'users', limitKey: 'users', code: 'PLAN_LIMIT_USERS', name: '用户',
    msg: (n) => '当前套餐最多 ' + n + ' 个用户（含所有者），已达上限。升级套餐后可继续添加。'
  },
  landingPages: {
    key: 'landingPages', limitKey: 'landingPages', code: 'PLAN_LIMIT_LANDING_PAGES', name: '落地页',
    msg: (n) => '当前套餐最多 ' + n + ' 个落地页，已达上限。升级套餐后可继续添加。'
  },
  distributionItems: {
    key: 'distributionItems', limitKey: 'distributionItems', code: 'PLAN_LIMIT_DISTRIBUTION_ITEMS', name: '内容分发记录',
    msg: (n) => '当前套餐最多 ' + n + ' 条内容分发记录，已达上限。升级套餐后可继续添加。'
  },
  textTokens: {
    key: 'textTokens', limitKey: 'textTokens', code: 'QUOTA_TEXT_EXCEEDED', name: '文本 tokens',
    msg: (n) => '本月文本生成额度已用完（上限 ' + n + ' tokens），请等待下月重置或购买文本加量包。'
  },
  imageGenerations: {
    key: 'imageGenerations', limitKey: 'imageGenerations', code: 'QUOTA_IMAGE_EXCEEDED', name: 'AI 图片',
    msg: (n) => '本月 AI 图片额度已用完（上限 ' + n + ' 张），请等待下月重置或购买图片加量包。'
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

function assertUserQuota(owner, currentUsersIncludingOwner) {
  return assertQuota(owner, 'users', currentUsersIncludingOwner);
}

module.exports = {
  PLAN_IDS, PUBLIC_PLAN_IDS, PLANS, LIMITS, MAX_EXTRA_STORES, MAX_EXTRA_PACKS, EXTRA_TEXT_PACK_TOKENS, EXTRA_IMAGE_PACK_IMAGES,
  canonical, getPlan, listPublic, planOf, limitsFor, extraStoresOf, extraPacksOf, clampExtraStores, clampPack, findLocalUser,
  assertQuota, assertStoreQuota, assertUserQuota, RESOURCE_META
};
