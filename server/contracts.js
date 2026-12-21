// ============================================================
// contracts.js — API 契约注册与校验（机器可校验，启动自检）
// ------------------------------------------------------------
// 为什么需要：此前"契约"只存在于文档里，接口字段改名/少字段都不会
// 任何人发现。本模块把每个写端点的入参/出参声明为可执行契约：
//   - validate(id, payload)：真实逐字段校验（类型/必填/枚举/范围）
//   - validateResponse(id, res)：出参契约校验
//   - selftest()：启动时自检所有契约是否完备（缺字段即报警）
// 写端点必须先过契约校验才允许进入业务执行（见 exec.js）。
// 零依赖。
// ============================================================
const semantic = require('./semantic');

// 字段规格：{ type, required, enum, min, max, of, default }
function define(c) {
  if (!c || !c.id) throw new Error('契约必须有 id');
  if (!c.method || !c.path) throw new Error('契约 ' + c.id + ' 缺 method/path');
  if (c.write && (!c.module || !c.target)) throw new Error('写契约 ' + c.id + ' 必须声明 module 与 target（边界）');
  // 重复 id 会让后一条静默覆盖前一条 —— 看起来有两条契约，实际只有一条生效。
  // 这不是「无害重复」：改了一处没改另一处时，行为与源码对不上。记下来让 selftest 硬失败。
  if (CONTRACTS.has(c.id)) DUPLICATE_IDS.push({ id: c.id, path: c.path, previousPath: CONTRACTS.get(c.id).path });
  CONTRACTS.set(c.id, {
    id: c.id, method: c.method, path: c.path, write: !!c.write,
    module: c.module || null, target: c.target || null, entity: c.entity || null,
    body: c.body || {}, response: c.response || { required: ['ok'] },
    requireContext: !!c.requireContext, event: c.event || null,
    partial: !!c.partial,
    desc: c.desc || '', requireSuperAdmin: !!c.requireSuperAdmin, requireAuth: c.requireAuth !== false,
    definedAt: new Date().toISOString()
  });
  return CONTRACTS.get(c.id);
}

const CONTRACTS = new Map();
const DUPLICATE_IDS = [];

// ---------- 通用字段规格 ----------
const S = (required) => ({ type: 'string', required: !!required });
const N = (required) => ({ type: 'number', required: !!required });
const A = (of, required) => ({ type: 'array', of: of || 'string', required: !!required });
const O = (required) => ({ type: 'object', required: !!required });

// ---------- 授权与账号 ----------
define({
  id: 'auth.register', method: 'POST', path: '/api/auth/register', write: true,
  module: 'auth', target: 'users', event: 'auth.registered', desc: '终端用户自助注册（未授权）',
  // 邮箱或账号二选一：填了邮箱就把邮箱当账号名（老账号仍可用原账号名）
  body: { username: S(false), email: S(false), password: S(true), displayName: S(false) },
  response: { required: ['ok'] }
});
define({
  id: 'auth.service', method: 'POST', path: '/api/plans/service', write: true,
  module: 'auth', target: 'service_requests', event: 'auth.service.updated',
  desc: '按套餐受理服务、接单、交付、补充与商家验收；不直接变更授权',
  body: { action: S(true), kind: S(false), message: S(false), id: S(false) },
  response: { required: ['ok', 'ticket'] }
});
define({
  id: 'auth.email.set', method: 'POST', path: '/api/admin/user/email', write: true,
  module: 'auth', target: 'users', requireSuperAdmin: true, event: 'auth.email.set',
  desc: '平台负责人给账号补/改登录邮箱（老账号过渡用；邮箱唯一，不跨账号复用，改完不影响原账号名登录）',
  body: { username: S(true), email: S(true) },
  response: { required: ['ok', 'user'] }
});
define({
  id: 'auth.authorize', method: 'POST', path: '/api/admin/authorize', write: true,
  module: 'auth', target: 'users', requireSuperAdmin: true, requireContext: true, event: 'auth.authorized',
  desc: '平台主核对线下付款后授权激活（关键写；默认自动登记变更上下文，严格模式下必须显式提供）',
  body: { username: S(true), authorized: { type: 'bool' }, paymentMethod: S(false), paymentNote: S(false), paymentAmount: N(false), plan: S(false), months: N(false) },
  response: { required: ['ok', 'user'] }
});
define({
  id: 'auth.renew', method: 'POST', path: '/api/admin/renew', write: true,
  module: 'auth', target: 'users', requireSuperAdmin: true, requireContext: true, event: 'auth.renewed',
  desc: '订阅续期（关键写，必须带变更上下文）',
  body: { username: S(true), months: N(true), paymentAmount: N(false), paymentMethod: S(false), paymentNote: S(false), plan: S(false) },
  response: { required: ['ok', 'user'] }
});
define({
  id: 'auth.extraStores', method: 'POST', path: '/api/admin/extra-stores', write: true,
  module: 'auth', target: 'users', requireSuperAdmin: true, event: 'auth.extraStoresSet',
  desc: '平台负责人设置账号的加购额度（额外店铺 ¥99/店/月、文本包 ¥99/100万 tokens、图片包 ¥99/50张）',
  body: { username: S(true), extraStores: N(false), extraTextPacks: N(false), extraImagePacks: N(false) },
  response: { required: ['ok', 'user'] }
});
define({
  id: 'auth.config', method: 'POST', path: '/api/admin/config', write: true,
  module: 'auth', target: 'config', requireSuperAdmin: true, event: 'auth.configured',
  desc: '收款码 / 价格 / 有效期配置',
  body: { paymentQrUrl: S(false), paymentNote: S(false), priceCny: N(false), periodMonths: N(false), contactNote: S(false), companyName: S(false), icpNo: S(false), contactEmail: S(false), domain: S(false), strictChangeContext: { type: 'bool' } },
  response: { required: ['ok', 'config'] }
});
define({
  id: 'auth.brand.set', method: 'POST', path: '/api/admin/brand', write: true,
  module: 'auth', target: 'config', requireSuperAdmin: true, event: 'auth.brandSet',
  desc: '改平台名称 / 副标题 / 一句话定位 / 页脚那句话（写到 data/brand.json；空字段保留原值，不改代码）',
  body: { mark: S(false), title: S(false), subtitle: S(false), fullTitle: S(false), slogan: S(false), bottomLine: S(false) },
  response: { required: ['ok', 'brand', 'tagline'] }
});
define({
  id: 'auth.user.create', method: 'POST', path: '/api/admin/users', write: true,
  module: 'auth', target: 'users', requireSuperAdmin: true, event: 'auth.userCreated',
  desc: '平台主代建账号',
  // 邮箱或账号二选一：填了邮箱就把邮箱当账号名（老账号仍可用原账号名）
  body: { username: S(false), email: S(false), password: S(true), displayName: S(false) },
  response: { required: ['ok'] }
});
define({
  id: 'auth.password', method: 'POST', path: '/api/auth/password', write: true,
  module: 'auth', target: 'users', event: 'auth.passwordChanged',
  desc: '修改本人登录密码（含超级管理员）：校验旧密码、写新哈希、吊销其它会话',
  body: { oldPassword: S(true), newPassword: S(true) },
  response: { required: ['ok', 'username'] }
});
define({
  id: 'auth.password.adminReset', method: 'POST', path: '/api/admin/user/reset-password', write: true,
  module: 'auth', target: 'users', requireSuperAdmin: true, requireContext: true, event: 'auth.password.adminReset',
  desc: '平台负责人直接重置某个账号的密码（本阶段不接邮件服务时的主要通路）：' +
    '不填就生成一次性临时口令并只在本次响应里返回、吊销该账号全部会话、清掉还没用掉的重置码，同时要求对方登录后立即改密',
  body: { username: S(true), newPassword: S(false) },
  response: { required: ['ok', 'username', 'revokedSessions'] }
});

// ---------- 安全设置 ----------
define({
  id: 'auth.mfa.enable', method: 'POST', path: '/api/admin/mfa/enable', write: true,
  module: 'auth', target: 'users', requireSuperAdmin: true, event: 'auth.mfaEnabled',
  desc: '管理员开启二次验证：校验绑定阶段生成的 TOTP 密钥，生成一次性恢复码（只返回一次）',
  body: { code: S(true) }, response: { required: ['ok', 'recoveryCodes'] }
});
define({
  id: 'auth.mfa.disable', method: 'POST', path: '/api/admin/mfa/disable', write: true,
  module: 'auth', target: 'users', requireSuperAdmin: true, requireContext: true, event: 'auth.mfaDisabled',
  desc: '关闭二次验证：必须同时验证当前密码与动态码/恢复码（关键安全操作）',
  body: { password: S(true), code: S(true) }, response: { required: ['ok', 'enabled'] }
});
define({
  id: 'backup.run', method: 'POST', path: '/api/admin/backup/run', write: true,
  module: 'backup', target: 'backups', requireSuperAdmin: true, event: 'backup.created',
  desc: '立即创建一份本地数据快照（逐文件 SHA-256），并轮转旧备份',
  body: { reason: S(false) }, response: { required: ['ok'] }
});

// ---------- 店铺 ----------
define({
  id: 'store.add', method: 'POST', path: '/api/stores/add', write: true,
  module: 'stores', target: 'stores', entity: 'store', event: 'store.added',
  desc: '新增店铺（本地台账容器：商品/订单/回款按店归属）',
  body: { name: S(true), platform: S(true), shopUrl: S(false), country: S(false), status: S(false), openedAt: S(false), note: S(false) },
  response: { required: ['ok', 'store'] }
});
define({
  id: 'store.update', method: 'POST', path: '/api/stores/update', write: true,
  module: 'stores', target: 'stores', entity: 'store', event: 'store.updated', partial: true,
  body: { id: S(true), name: S(false), platform: S(false), shopUrl: S(false), country: S(false), status: S(false), openedAt: S(false), note: S(false) },
  response: { required: ['ok', 'store'] }
});
define({
  id: 'store.remove', method: 'POST', path: '/api/stores/remove', write: true,
  module: 'stores', target: 'stores', event: 'store.removed',
  desc: '删除店铺（仍挂着商品或订单时拒绝，避免账目失去归属）',
  body: { id: S(true) }, response: { required: ['ok'] }
});

// ---------- Listing ----------
define({
  id: 'listing.save', method: 'POST', path: '/api/listing/save', write: true,
  module: 'listing', target: 'listings', entity: 'listing', event: 'listing.saved',
  desc: '保存 Listing 到资产库（后端强制二次红线校验）',
  body: {
    title: S(true), desc: S(false), metaTitle: S(false), metaDescription: S(false), tags: A('string'), type: S(false), material: S(false),
    craft: S(false), size: S(false), use: S(false), region: S(false),
    bullets: A('string'), facts: O(false), untranslated: A('object'), missing: A('object'),
    price: N(false), priceUsd: N(false), weightKg: N(false),
    destCountry: S(false), toCountry: S(false), status: S(false), source: S(false), supplyId: S(false),
    shopifyHandle: S(false), shopifySku: S(false), shopifyVariants: A('object'), shopifyImages: A('object'), photoFiles: A('string'),
    storeId: S(false), platform: S(false)
  },
  response: { required: ['ok', 'listing'] }
});
define({
  id: 'listing.import', method: 'POST', path: '/api/listing/import', write: true,
  module: 'listing', target: 'listings', entity: 'listing', event: 'listing.imported',
  desc: '商家上传按 demo-catalog-template.xlsx 填写的 Excel，逐行校验后写入商品库草稿（不直接发布 Shopify）',
  body: { fileBase64: S(true), fileName: S(false), storeId: S(false) },
  response: { required: ['ok'] }
});
define({
  id: 'listing.importUrl', method: 'POST', path: '/api/listing/import-url', write: true,
  module: 'listing', target: 'listings', entity: 'listing', event: 'listing.imported',
  desc: '从供应商公开商品链接（支持粘贴页面 HTML 兜底）解析并保存商品草稿；失败如实返回，不编造',
  body: { url: S(false), html: S(false), storeId: S(false) },
  response: { required: ['ok'] }
});
define({
  id: 'listing.batchAutoPublish', method: 'POST', path: '/api/automation/batch-publish', write: true,
  module: 'listing', target: 'listings', entity: 'listing', event: 'listing.batch.auto_published',
  desc: '商家确认后批量无人值守自动上架：逐项校验、自动签收并入 Shopify 队列；不开自动发布时只提交草稿',
  body: { storeId: S(true), listingIds: A(S(true), true), confirmed: { type: 'bool', required: true }, publish: { type: 'bool' }, ruleId: S(false) },
  response: { required: ['ok'] }
});
define({
  id: 'listing.update', method: 'POST', path: '/api/listing/update', write: true,
  module: 'listing', target: 'listings', entity: 'listing', event: 'listing.updated', partial: true,
  desc: '修改 Listing',
  body: { id: S(true), title: S(false), desc: S(false), metaTitle: S(false), metaDescription: S(false), tags: A('string'), status: S(false),
    size: S(false), use: S(false), region: S(false), bullets: A('string'), facts: O(false),
    material: S(false), craft: S(false),
    price: N(false), priceUsd: N(false), destCountry: S(false), toCountry: S(false), storeId: S(false), platform: S(false) },
  response: { required: ['ok'] }
});
define({
  id: 'listing.remove', method: 'POST', path: '/api/listing/remove', write: true,
  module: 'listing', target: 'listings', event: 'listing.removed', desc: '删除 Listing',
  body: { id: S(true) }, response: { required: ['ok'] }
});
define({
  id: 'listing.publish', method: 'POST', path: '/api/listing/publish', write: true,
  module: 'listing', target: 'listings', entity: 'listing', requireContext: true, event: 'listing.published', partial: true,
  desc: '发布 Listing（过 SEO/GEO/AEO/AIEO 门禁 + 变更上下文）',
  body: { id: S(true), url: S(false), html: S(false), changeContextId: S(false) },
  response: { required: ['ok'] }
});
define({
  id: 'listing.signoff.submit', method: 'POST', path: '/api/listing/signoff/submit', write: true,
  module: 'listing', target: 'listing_signoffs', entity: 'listingSignoff', event: 'listing.signoff.submitted',
  desc: '把一条内容提交给独立审稿人（服务端重算内容核对码，不信任客户端哈希）',
  body: { reviewer: S(true), listingId: S(false), listing: O(false) },
  response: { required: ['ok'] }
});
define({
  id: 'listing.signoff.review', method: 'POST', path: '/api/listing/signoff/review', write: true,
  module: 'listing', target: 'listing_signoffs', entity: 'listingSignoff', event: 'listing.signoff.reviewed',
  desc: '审稿人签收：只能处理指派给自己的内容；通过/退回都必须留记录',
  body: { id: S(true), decision: { type: 'string', required: true, enum: ['approved', 'rejected'] }, note: S(false) },
  response: { required: ['ok'] }
});
define({
  id: 'listing.signoff.owner', method: 'POST', path: '/api/listing/signoff/owner', write: true,
  module: 'listing', target: 'listing_signoffs', entity: 'listingSignoff', event: 'listing.signoff.signed',
  requireSuperAdmin: true,
  desc: '项目负责人签收：必须审稿人已通过，且显式确认；签收绑定当前核对码',
  body: { id: S(true), note: S(false), confirm: { type: 'bool', required: true } },
  response: { required: ['ok'] }
});

// ---------- 结算 ----------
define({
  id: 'settlement.add', method: 'POST', path: '/api/settlement/add', write: true,
  module: 'settlement', target: 'settlements', entity: 'settlement', event: 'settlement.added',
  desc: '新增结算结汇单',
  body: {
    date: S(false), orderNo: S(false), platform: S(false), currency: S(false),
    grossAmount: N(true), gross: N(false), platformFee: N(false), paymentProvider: S(false),
    providerFee: N(false), fxRate: N(true), fx: N(false), fxFee: N(false),
    domesticAccount: S(false), note: S(false), storeId: S(false)
  },
  response: { required: ['ok', 'settlement'] }
});
define({
  id: 'settlement.update', method: 'POST', path: '/api/settlement/update', write: true,
  module: 'settlement', target: 'settlements', entity: 'settlement', event: 'settlement.updated', partial: true,
  body: { id: S(true), date: S(false), platform: S(false), currency: S(false), grossAmount: N(false), platformFee: N(false), paymentProvider: S(false), providerFee: N(false), fxRate: N(false), fxFee: N(false), domesticAccount: S(false), note: S(false), status: S(false), storeId: S(false) },
  response: { required: ['ok'] }
});
define({
  id: 'settlement.remove', method: 'POST', path: '/api/settlement/remove', write: true,
  module: 'settlement', target: 'settlements', event: 'settlement.removed',
  body: { id: S(true) }, response: { required: ['ok'] }
});
define({
  id: 'settlement.pingpong.import', method: 'POST', path: '/api/settlement/pingpong/import', write: true,
  module: 'settlement', target: 'settlements', requireContext: true, event: 'settlement.imported',
  desc: 'PingPong 对账单 CSV → 结算单自动同步（商家只能导入自己账号；平台负责人可指定账号，涉及资金默认自动登记变更上下文）',
  body: { csv: S(true), fxRate: N(true), platform: S(false), domesticAccount: S(false), owner: S(false), statementId: S(false), dryRun: { type: 'bool' } },
  response: { required: ['ok'] }
});
define({
  id: 'settlement.pingpong.account', method: 'POST', path: '/api/settlement/pingpong/account', write: true, requireContext: true,
  module: 'settlement', target: 'pingpong_credentials', event: 'settlement.pingpong.account.saved',
  desc: '商家保存自己的 PingPong 开放平台 appId/appSecret/clientId 到门户加密金库并通过官方授权验证（接口不回显密钥）',
  body: { environment: S(false), appId: S(true), appSecret: S(true), clientId: S(false) },
  response: { required: ['ok'] }
});
define({
  id: 'pingpong.instore.credentials', method: 'POST', path: '/api/settlement/pingpong/instore/credentials', write: true, requireContext: true,
  module: 'settlement', target: 'pingpong_credentials', event: 'pingpong.instore.credentials.saved',
  desc: '保存当前商家自己的 PingPong 云 MIS 终端收单凭证（secretKey 加密保存，不回显）',
  body: { environment: S(false), accId: S(true), clientId: S(true), secretKey: S(false), signType: S(false), defaultDeviceSn: S(false), defaultDeviceModel: S(false), defaultCashierDeviceId: S(false), defaultShopperIp: S(false), defaultTradeCountry: S(false) },
  response: { required: ['ok'] }
});
define({
  id: 'pingpong.instore.pay', method: 'POST', path: '/api/settlement/pingpong/instore/pay', write: true, requireContext: true,
  module: 'settlement', target: 'pingpong_instore_payments', event: 'pingpong.instore.pay.requested',
  desc: 'PingPong 云 MIS 终端下单并支付（unifiedPay），按官方签名规约调用并保存本地交易记录',
  body: { requestId: S(false), requestTime: S(false), deviceSn: S(false), deviceModel: S(false), merchantTransactionId: S(false), amount: S(true), currency: S(true), cashierDeviceId: S(false), shopperIp: S(false), paymentMethod: S(true), timeExpire: S(false), tradeCountry: S(false), notificationUrl: S(false), captureDelayHours: N(false), remark: S(false), customer: O(false), goods: A('object', false) },
  response: { required: ['ok'] }
});
define({
  id: 'pingpong.instore.query', method: 'POST', path: '/api/settlement/pingpong/instore/query', write: true,
  module: 'settlement', target: 'pingpong_instore_payments', event: 'pingpong.instore.queried',
  desc: 'PingPong 云 MIS 单笔交易查询并更新本地终端交易状态',
  body: { merchantTransactionId: S(false), transactionId: S(false), requestId: S(false) },
  response: { required: ['ok'] }
});
define({
  id: 'pingpong.instore.refund', method: 'POST', path: '/api/settlement/pingpong/instore/refund', write: true, requireContext: true,
  module: 'settlement', target: 'pingpong_instore_payments', event: 'pingpong.instore.refund.requested',
  desc: 'PingPong 云 MIS 申请退款，记录退款流水与状态',
  body: { merchantTransactionId: S(true), transactionId: S(false), merchantRefundId: S(false), amount: S(true), currency: S(true), deviceSn: S(false), deviceModel: S(false), cashierDeviceId: S(false), requestTime: S(false) },
  response: { required: ['ok'] }
});
define({
  id: 'pingpong.instore.refundQuery', method: 'POST', path: '/api/settlement/pingpong/instore/refund-query', write: true,
  module: 'settlement', target: 'pingpong_instore_payments', event: 'pingpong.instore.refundQueried',
  desc: 'PingPong 云 MIS 退款查询并更新本地退款状态',
  body: { merchantTransactionId: S(false), merchantRefundId: S(false), refundId: S(false), requestTime: S(false) },
  response: { required: ['ok'] }
});
define({
  id: 'pingpong.instore.cancel', method: 'POST', path: '/api/settlement/pingpong/instore/cancel', write: true, requireContext: true,
  module: 'settlement', target: 'pingpong_instore_payments', event: 'pingpong.instore.cancelled',
  desc: 'PingPong 云 MIS 订单取消并记录 cancelStatus',
  body: { merchantTransactionId: S(true), transactionId: S(false), requestTime: S(false) },
  response: { required: ['ok'] }
});

// ---------- 报关 ----------
define({
  id: 'customs.add', method: 'POST', path: '/api/customs/add', write: true,
  module: 'customs', target: 'customs', entity: 'customsBatch', event: 'customs.added',
  desc: '新增 9610 报关批次',
  body: { items: A('object', true), declareType: S(false), declareDate: S(false), carrier: S(false), trackingNos: A('string'), orderNo: S(false), note: S(false),
    domesticConsignor: S(false), domesticConsignorCode: S(false), overseasConsignee: S(false), overseasAddress: S(false),
    ecommerceEnterprise: S(false), ecommercePlatform: S(false), logisticsEnterprise: S(false),
    tradeCountry: S(false), originCountry: S(false), batchDestCountry: S(false),
    transportMode: S(false), tradeTerms: S(false), currency: S(false),
    grossWeightKg: N(false), packageCount: N(false), packageType: S(false),
    invoiceNo: S(false), contractNo: S(false), destinationPort: S(false), licenseNo: S(false), marks: S(false),
    customsCode: S(false), portCode: S(false), podCode: S(false), ebpCode: S(false), ebpName: S(false),
    logisticsCode: S(false), logisticsName: S(false), logisticsNo: S(false), agentCode: S(false), agentName: S(false),
    ebcCode: S(false), ebcName: S(false), ownerCode: S(false), ownerName: S(false), copCode: S(false), copName: S(false),
    copNo: S(false), dxpId: S(false), exportDate: S(false), statisticsFlag: S(false), tradeMode: S(false),
    trafMode: S(false), wrapType: S(false), trafName: S(false), voyageNo: S(false), billNo: S(false),
    totalPackageNo: S(false), loctNo: S(false), freight: N(false), insuredFee: N(false),
    freightCurrency: S(false), insuredCurrency: S(false) },
  response: { required: ['ok', 'batch'] }
});
define({
  id: 'customs.update', method: 'POST', path: '/api/customs/update', write: true,
  module: 'customs', target: 'customs', entity: 'customsBatch', event: 'customs.updated', partial: true,
  body: { id: S(true), declareType: S(false), carrier: S(false), trackingNos: A('string'), items: A('object'), note: S(false),
    domesticConsignor: S(false), domesticConsignorCode: S(false), overseasConsignee: S(false), overseasAddress: S(false),
    ecommerceEnterprise: S(false), ecommercePlatform: S(false), logisticsEnterprise: S(false),
    tradeCountry: S(false), originCountry: S(false), batchDestCountry: S(false),
    transportMode: S(false), tradeTerms: S(false), currency: S(false),
    grossWeightKg: N(false), packageCount: N(false), packageType: S(false),
    invoiceNo: S(false), contractNo: S(false), destinationPort: S(false), licenseNo: S(false), marks: S(false),
    customsCode: S(false), portCode: S(false), podCode: S(false), ebpCode: S(false), ebpName: S(false),
    logisticsCode: S(false), logisticsName: S(false), logisticsNo: S(false), agentCode: S(false), agentName: S(false),
    ebcCode: S(false), ebcName: S(false), ownerCode: S(false), ownerName: S(false), copCode: S(false), copName: S(false),
    copNo: S(false), dxpId: S(false), exportDate: S(false), statisticsFlag: S(false), tradeMode: S(false),
    trafMode: S(false), wrapType: S(false), trafName: S(false), voyageNo: S(false), billNo: S(false),
    totalPackageNo: S(false), loctNo: S(false), freight: N(false), insuredFee: N(false),
    freightCurrency: S(false), insuredCurrency: S(false) },
  response: { required: ['ok'] }
});
define({
  id: 'customs.remove', method: 'POST', path: '/api/customs/remove', write: true,
  module: 'customs', target: 'customs', event: 'customs.removed',
  body: { id: S(true) }, response: { required: ['ok'] }
});
define({
  id: 'customs.submit', method: 'POST', path: '/api/customs/submit', write: true,
  module: 'customs', target: 'customs', event: 'customs.submitted', desc: '报关批次提交申报',
  body: { id: S(true) }, response: { required: ['ok'] }
});
define({
  id: 'customs.release', method: 'POST', path: '/api/customs/release', write: true,
  module: 'customs', target: 'customs', event: 'customs.released', desc: '报关批次放行',
  body: { id: S(true) }, response: { required: ['ok'] }
});
define({
  id: 'customs.declare', method: 'POST', path: '/api/customs/declare', write: true,
  module: 'customs', target: 'customs', event: 'customs.declared',
  desc: '通过外部申报适配器提交 9610 批次；只有收到官方回执才改变申报/放行状态',
  body: { id: S(true) }, response: { required: ['ok'] }
});
define({
  id: 'customs.retry', method: 'POST', path: '/api/customs/retry', write: true,
  module: 'customs', target: 'customs', event: 'customs.declarationRetried',
  desc: '重试上次失败/拒绝的 9610 外部申报；复用同一批次幂等键并保留历史',
  body: { id: S(true) }, response: { required: ['ok'] }
});
define({
  id: 'customs.channel.save', method: 'POST', path: '/api/customs/channel', write: true, requireSuperAdmin: true, requireContext: true,
  module: 'customs', target: 'customs_channel', event: 'customs.channel.saved',
  desc: '平台负责人保存平台级报关/单一窗口通道配置（访问令牌加密保存，不回显）',
  body: {
    mode: S(false), format: S(false), signatureMode: S(false), dxpId: S(false), copCode: S(false), copName: S(false),
    brokerUrl: S(false), brokerToken: S(false), brokerTimeoutMs: N(false),
    singleWindowUrl: S(false), singleWindowToken: S(false), singleWindowTimeoutMs: N(false),
    signerUrl: S(false), signerToken: S(false)
  },
  response: { required: ['ok'] }
});
define({
  id: 'customs.receiptImport', method: 'POST', path: '/api/customs/receipt-import', write: true, requireContext: true,
  module: 'customs', target: 'customs', event: 'customs.receiptImported',
  desc: '导入外部 CEB604 官方回执并推进批次状态（无法识别/待回执/退单不伪造放行）',
  body: { id: S(true), raw: S(true) },
  response: { required: ['ok'] }
});
define({
  id: 'customs.receipt', method: 'POST', path: '/api/customs/receipt', write: true, requireContext: true,
  module: 'customs', target: 'customs', event: 'customs.receiptRecorded',
  desc: '人工录入报关行/单一窗口官方回执，只有官方回执号才推进申报或放行状态',
  body: { id: S(true), receiptNo: S(true), status: { type: 'string', required: true, enum: ['submitted', 'released'] }, declaredAt: S(false), releasedAt: S(false), message: S(false) },
  response: { required: ['ok'] }
});

// ---------- 物流 ----------
define({
  id: 'logistics.add', method: 'POST', path: '/api/logistics/add', write: true,
  module: 'logistics', target: 'logistics', entity: 'shipment', event: 'logistics.added',
  desc: '创建运单（按费率卡实时计价）',
  body: {
    weightKg: N(true), weight: N(false), carrier: S(false), service: S(false),
    toCountry: S(false), destCountry: S(false), orderNo: S(false), toName: S(false),
    declaredValueUsd: N(false), amountUsd: N(false), fromWh: S(false), trackingNo: S(false), note: S(false)
  },
  response: { required: ['ok', 'shipment'] }
});
define({
  id: 'logistics.update', method: 'POST', path: '/api/logistics/update', write: true,
  module: 'logistics', target: 'logistics', entity: 'shipment', event: 'logistics.updated', partial: true,
  body: { id: S(true), trackingNo: S(false), note: S(false), toCountry: S(false), destCountry: S(false), toName: S(false) },
  response: { required: ['ok'] }
});
define({
  id: 'logistics.track', method: 'POST', path: '/api/logistics/track', write: true,
  module: 'logistics', target: 'logistics', event: 'logistics.tracked',
  desc: '更新运单轨迹与状态',
  body: { id: S(true), status: S(true), location: S(false), note: S(false) },
  response: { required: ['ok'] }
});
define({
  id: 'logistics.remove', method: 'POST', path: '/api/logistics/remove', write: true,
  module: 'logistics', target: 'logistics', event: 'logistics.removed',
  body: { id: S(true) }, response: { required: ['ok'] }
});
define({
  id: 'logistics.ratecard.import', method: 'POST', path: '/api/logistics/ratecard/import', write: true,
  module: 'logistics', target: 'ratecard', requireSuperAdmin: true, requireContext: true, event: 'logistics.ratecardImported',
  desc: '导入货代真实报价（替换占位费率卡；影响成本基准，默认自动登记变更上下文）',
  body: { csv: S(false), rateCard: O(false) },
  response: { required: ['ok'] }
});
define({
  id: 'logistics.ratecard.set', method: 'POST', path: '/api/logistics/ratecard', write: true,
  module: 'logistics', target: 'ratecard', requireSuperAdmin: true, requireContext: true, event: 'logistics.ratecardImported',
  desc: '保存经人工核对的货代费率对象，不接受 CSV 文本作为替代',
  body: { rateCard: O(true) },
  response: { required: ['ok'] }
});
define({
  id: 'logistics.yunexpress.credentials', method: 'POST', path: '/api/logistics/yunexpress/credentials', write: true, requireSuperAdmin: true, requireContext: true,
  module: 'logistics', target: 'carrier_integrations', event: 'logistics.yunexpress.credentialsSaved',
  desc: '平台负责人保存平台级云途开放平台凭证（全部入驻商家共享；appSecret、sourceKey 加密保存，不回显）',
  body: { environment: S(false), appId: S(false), appSecret: S(false), sourceKey: S(false), defaultSender: O(false) },
  response: { required: ['ok'] }
});
define({
  id: 'logistics.yunexpress.create', method: 'POST', path: '/api/logistics/yunexpress/order', write: true, requireContext: true,
  module: 'logistics', target: 'logistics', event: 'logistics.yunexpress.orderCreated',
  desc: '通过云途官方单票寄件服务创建运单预报，并把官方回执写入本地运单记录',
  body: {
    product_code: S(true), receiver: O(true), packages: A('object', true), declaration_info: A('object', true),
    customer_order_number: S(false), order_numbers: O(false), sender: O(false), extra_services: A('object', false),
    customs_number: O(false), platform_account_code: S(false), source_code: S(false), sensitive_type: S(false),
    label_type: S(false), weight_unit: S(false), size_unit: S(false), dangerous_goods_type: S(false),
    platform: O(false), payment: O(false), point_relais_num: S(false), manufacture_sales_name: S(false),
    credit_code: S(false), customer_label: S(false)
  },
  response: { required: ['ok'] }
});
define({
  id: 'logistics.yunexpress.cancel', method: 'POST', path: '/api/logistics/yunexpress/cancel', write: true, requireContext: true,
  module: 'logistics', target: 'logistics', event: 'logistics.yunexpress.cancelled',
  desc: '通过云途官方服务撤销运单并同步本地运单状态',
  body: { waybill_number: S(true) }, response: { required: ['ok'] }
});
define({
  id: 'logistics.yunexpress.track', method: 'POST', path: '/api/logistics/yunexpress/track', write: true,
  module: 'logistics', target: 'logistics', event: 'logistics.yunexpress.tracked',
  desc: '通过云途官方轨迹服务查询运单轨迹并同步本地运单（仅当前商家自己的运单）',
  body: { order_number: S(true), full: { type: 'bool' } }, response: { required: ['ok'] }
});
define({
  id: 'logistics.yunexpress.subscribeOrder', method: 'POST', path: '/api/logistics/yunexpress/subscribe/order', write: true, requireContext: true,
  module: 'logistics', target: 'yunexpress_subscriptions', event: 'logistics.yunexpress.trackSubscribed',
  desc: '按运单号向云途官方订阅轨迹（单次最多 50 个）',
  body: { waybill_numbers: A('string', true), subscribe_type: S(true), query_type: A('string', false) },
  response: { required: ['ok'] }
});
define({
  id: 'logistics.yunexpress.unsubscribeOrder', method: 'POST', path: '/api/logistics/yunexpress/unsubscribe/order', write: true, requireContext: true,
  module: 'logistics', target: 'yunexpress_subscriptions', event: 'logistics.yunexpress.trackUnsubscribed',
  desc: '按运单号向云途官方取消轨迹订阅（单次最多 50 个）',
  body: { waybill_numbers: A('string', true) }, response: { required: ['ok'] }
});
define({
  id: 'logistics.yunexpress.subscribeShipping', method: 'POST', path: '/api/logistics/yunexpress/subscribe/shipping', write: true, requireContext: true,
  module: 'logistics', target: 'yunexpress_subscriptions', event: 'logistics.yunexpress.shippingSubscribed',
  desc: '按物流产品向云途官方订阅轨迹（单次最多 50 个产品）',
  body: { subscribe_products: A('object', true), subscribe_type: S(true), query_type: A('string', false) },
  response: { required: ['ok'] }
});
define({
  id: 'logistics.yunexpress.unsubscribeShipping', method: 'POST', path: '/api/logistics/yunexpress/unsubscribe/shipping', write: true, requireContext: true,
  module: 'logistics', target: 'yunexpress_subscriptions', event: 'logistics.yunexpress.shippingUnsubscribed',
  desc: '按物流产品向云途官方取消轨迹订阅（单次最多 50 个产品）',
  body: { subscribe_products: A('object', true) }, response: { required: ['ok'] }
});

// ---------- 上中下游 ----------
define({
  id: 'supply.add', method: 'POST', path: '/api/nodes/supply/add', write: true,
  module: 'supply', target: 'supply', entity: 'supply', event: 'supply.added',
  desc: '上游供给登记（产能 / 库存 / 交期）',
  body: { product: S(true), qtyAvailable: N(true), qty: N(false), category: S(false), artisan: S(false), leadTimeDays: N(false), unitCostCny: N(false), status: S(false) },
  response: { required: ['ok', 'supply'] }
});
define({
  id: 'order.create', method: 'POST', path: '/api/nodes/order', write: true,
  module: 'downstream', target: 'orders', entity: 'order', event: 'downstream.orderCreated',
  desc: '下游成交订单 → 触发 RPA 履约（结算/报关/物流真实落库）',
  body: { orderNo: S(true), listingId: S(false), supplyId: S(false), qty: N(true), amountUsd: N(true), currency: S(false), platform: S(false), storeId: S(false), destCountry: S(false), toCountry: S(false), buyerName: S(false), fxRate: N(false), platformFee: N(false), providerFee: N(false), carrier: S(false), service: S(false), weightKg: N(false) },
  response: { required: ['ok'] }
});

// ---------- RPA / 变更上下文 / AI ----------
define({
  id: 'order.update', method: 'POST', path: '/api/nodes/order/update', write: true,
  module: 'downstream', target: 'orders', entity: 'order', event: 'downstream.orderUpdated', partial: true,
  desc: '旧订单补归属店铺 / 修正平台 / 改履约状态（只动自己的订单）',
  body: { orderNo: S(true), storeId: S(false), platform: S(false), status: S(false) },
  response: { required: ['ok', 'order'] }
});

define({
  id: 'rpa.run', method: 'POST', path: '/api/rpa/run', write: true,
  module: 'rpa', target: 'rpa_jobs', event: 'rpa.started',
  desc: '手动触发 RPA 作业（履约 / 发布 / 对账）',
  body: { type: S(true), input: O(false), changeContextId: S(false) },
  response: { required: ['ok'] }
});
define({
  id: 'change.create', method: 'POST', path: '/api/changes', write: true,
  module: 'change', target: 'changes', entity: 'change', event: 'change.created',
  desc: '创建变更上下文（PR 上下文）',
  body: { title: S(true), why: S(true), impact: S(true), author: S(true), ticket: S(false), links: A('string') },
  response: { required: ['ok', 'change'] }
});
define({
  id: 'ai.enhance', method: 'POST', path: '/api/ai/enhance', write: true,
  module: 'ai', target: 'ai_runs', event: 'ai.enhanced',
  desc: 'AI 文案增强（输出必须过红线与 SEO 校验，失败即退回规则版并标注）',
  body: { listingId: S(false), listing: O(false), locale: S(false), tone: S(false), changeContextId: S(false) },
  response: { required: ['ok'] }
});

// ---------- 校验实现 ----------
function typeOk(spec, v) {
  switch (spec.type) {
    case 'string': return typeof v === 'string';
    case 'number': return typeof v === 'number' && Number.isFinite(v);
    case 'bool': return typeof v === 'boolean';
    case 'array': return Array.isArray(v);
    case 'object': return !!v && typeof v === 'object' && !Array.isArray(v);
    default: return true;
  }
}

// 入参契约校验（真实逐字段）
function validate(id, payload) {
  const c = CONTRACTS.get(id);
  if (!c) return { ok: false, errors: [{ field: id, msg: '未知契约：' + id }], contract: null };
  const errors = [];
  const body = payload && typeof payload === 'object' ? payload : {};
  for (const f in c.body) {
    const spec = c.body[f];
    const v = body[f];
    const missing = v === undefined || v === null || v === '';
    if (missing) { if (spec.required) errors.push({ field: f, msg: '缺少必填参数 ' + f }); continue; }
    if (!typeOk(spec, v)) { errors.push({ field: f, msg: f + ' 类型应为 ' + spec.type }); continue; }
    if (spec.type === 'number') {
      if (spec.min !== undefined && v < spec.min) errors.push({ field: f, msg: f + ' 不得小于 ' + spec.min });
      if (spec.max !== undefined && v > spec.max) errors.push({ field: f, msg: f + ' 不得大于 ' + spec.max });
    }
    if (spec.enum && !spec.enum.includes(v)) errors.push({ field: f, msg: f + ' 取值非法（允许：' + spec.enum.join('/') + '）' });
    if (spec.type === 'array' && spec.of && spec.of !== 'object') {
      for (let i = 0; i < v.length; i++) if (typeof v[i] !== spec.of) { errors.push({ field: f + '[' + i + ']', msg: '元素类型须为 ' + spec.of }); break; }
    }
  }
  // 语义层校验（若契约声明了实体）
  if (c.entity) {
    const sem = semantic.check(c.entity, semantic.normalize(c.entity, body), { partial: !!c.partial });
    for (const e of sem.errors) {
      if (!errors.some(x => x.field === e.field)) errors.push(e);
    }
  }
  return { ok: errors.length === 0, errors, contract: c };
}

// 出参契约校验
function validateResponse(id, res) {
  const c = CONTRACTS.get(id);
  if (!c) return { ok: false, errors: [{ field: id, msg: '未知契约：' + id }] };
  const errors = [];
  const req = c.response && c.response.required ? c.response.required : [];
  for (const f of req) {
    if (!res || res[f] === undefined || res[f] === null) errors.push({ field: f, msg: '响应缺少字段 ' + f });
  }
  return { ok: errors.length === 0, errors };
}

define({
  id: 'system.rulepack.select', method: 'POST', path: '/api/system/rulepack/select', write: true,
  module: 'redline', target: 'redline_log', event: 'rulepack.selected',
  desc: '按当前登录账号切换合规 / 文案规则包（偏好按 owner 隔离，绝不跨租户生效；所有写必经统一执行器并落入审计链）',
  body: { packId: S(true) },
  response: { required: ['ok', 'owner', 'packId'] }
});

define({
  id: 'handoff.export', method: 'POST', path: '/api/handoff/export', write: true,
  module: 'handoff', target: 'handoff_packs', event: 'handoff.packed',
  desc: '把一条 Listing 及其关联的报关清单 / HS 参考 / 运价 / 结算 / 红线报告打成不可变快照交付包（本地生成，不调用任何外部 API）',
  body: { listingId: S(true), orderNo: S(false), carrier: S(false), service: S(false), note: S(false), changeContextId: S(false) },
  response: { required: ['ok', 'pack'] }
});

define({
  id: 'explore.lead', method: 'POST', path: '/api/explore/lead', write: true,
  module: 'explore', target: 'explore_leads', event: 'explore.lead.created',
  desc: '免费 / 付费账号提交服务需求线索（免费会话唯一可写域；平台不代收费用、不担保成交）',
  body: {
    providerId: S(true), contact: S(true), category: S(false), destCountry: S(false),
    weightKg: N(false), qty: N(false), budgetCny: N(false), message: S(false), changeContextId: S(false)
  },
  response: { required: ['ok', 'lead'] }
});
define({
  id: 'explore.providers.import', method: 'POST', path: '/api/explore/providers/import', write: true,
  module: 'explore', target: 'providers', requireSuperAdmin: true, event: 'explore.providers.imported',
  desc: '平台主人工维护服务商目录（全部标记 verified=false，平台不核验资质与报价）',
  body: { providers: A('object', true) },
  response: { required: ['ok'] }
});

// ---------- 增长工作台 ----------
define({
  id: 'growth.signals.analyze', method: 'POST', path: '/api/growth/signals/analyze', write: true,
  module: 'growth', target: 'growth_signals', event: 'growth.signals.analyzed',
  desc: '按商品/场景聚类已授权询盘、搜索词、客服问题；没有数据明确样本不足',
  body: { inquiries: A('object', false), searchTerms: A('object', false), faq: A('object', false) },
  response: { required: ['ok'] }
});
define({
  id: 'growth.recipe.create', method: 'POST', path: '/api/growth/recipes', write: true,
  module: 'growth', target: 'growth_recipes', event: 'growth.recipe.created',
  desc: '从同一商品事实生成可编辑内容配方（标题/正文/脚本/FAQ/报价入口）',
  body: { productId: S(true), channel: S(false), topic: S(false) },
  response: { required: ['ok'] }
});
define({
  id: 'growth.publish', method: 'POST', path: '/api/growth/publish', write: true,
  module: 'growth', target: 'growth_publish', event: 'growth.publish.recorded',
  desc: '记录发布状态；标记已发布必须提供链接或发布凭证',
  body: { recipeId: S(true), status: S(true), url: S(false), note: S(false) },
  response: { required: ['ok'] }
});
define({
  id: 'growth.event', method: 'POST', path: '/api/growth/events', write: true,
  module: 'growth', target: 'growth_events', event: 'growth.event.recorded',
  desc: '记录曝光/点击/咨询/报价/接受/订单事件，区分来源',
  body: { productId: S(false), recipeId: S(false), inquiryId: S(false), type: S(true), value: N(false), source: S(false), at: S(false) },
  response: { required: ['ok'] }
});
define({
  id: 'growth.inquiry.landing', method: 'POST', path: '/api/landing/inquiry', write: true,
  module: 'growth', target: 'growth_inquiries', event: 'growth.inquiry.created',
  desc: '仅向已发布商家页面的归属账号提交咨询',
  body: { slug: S(true), email: S(true), message: S(true), consent: { type: 'bool', required: true, enum: [true] } },
  response: { required: ['ok'] }
});
define({
  id: 'growth.inquiry.create', method: 'POST', path: '/api/growth/inquiries', write: true,
  module: 'growth', target: 'growth_inquiries', event: 'growth.inquiry.created',
  desc: '导入询盘，去重、归属负责人、设置超时',
  body: { productId: S(false), buyer: S(false), text: S(true), source: S(false), assignee: S(false), dueHours: N(false) },
  response: { required: ['ok'] }
});
define({
  id: 'growth.inquiry.update', method: 'POST', path: '/api/growth/inquiries/update', write: true,
  module: 'growth', target: 'growth_inquiries', event: 'growth.inquiry.updated',
  desc: '更新询盘负责人、状态和下一步',
  body: { id: S(true), status: S(false), assignee: S(false), next: S(false) },
  response: { required: ['ok'] }
});

define({
  id: 'growth.experiment.create', method: 'POST', path: '/api/growth/experiments', write: true,
  module: 'growth', target: 'growth_events', event: 'growth.experiment.created',
  desc: '内容 A/B 实验：至少两个版本；样本不足不下结论',
  body: { productId: S(false), name: S(false), variants: A('object', true) },
  response: { required: ['ok'] }
});
define({
  id: 'growth.followup.create', method: 'POST', path: '/api/growth/followups', write: true,
  module: 'growth', target: 'growth_inquiries', event: 'growth.followup.created',
  desc: '未成交原因与回访计划：必须有原因和合理回访时间',
  body: { inquiryId: S(false), productId: S(false), reason: S(true), dueAt: S(false), assignee: S(false), note: S(false) },
  response: { required: ['ok'] }
});
define({
  id: 'growth.followup.update', method: 'POST', path: '/api/growth/followups/update', write: true,
  module: 'growth', target: 'growth_inquiries', event: 'growth.followup.updated',
  desc: '更新回访状态与记录',
  body: { id: S(true), status: S(false), note: S(false) },
  response: { required: ['ok'] }
});
define({
  id: 'growth.economics.add', method: 'POST', path: '/api/growth/economics', write: true,
  module: 'growth', target: 'growth_events', event: 'growth.economics.added',
  desc: '单品经营账：有来源与期间才算经营账，否则只算估算',
  body: { productId: S(false), channel: S(false), revenueCny: N(true), refundsCny: N(false), cogsCny: N(true), adCny: N(false), materialCny: N(false), serviceCny: N(false), feesCny: N(false), source: S(false), periodStart: S(false), periodEnd: S(false) },
  response: { required: ['ok'] }
});
define({
  id: 'growth.batch.create', method: 'POST', path: '/api/growth/batches', write: true,
  module: 'growth', target: 'growth_events', event: 'growth.batch.created',
  desc: '园区/服务商批次：企业、任务、企业接受记录',
  body: { name: S(false), companies: A('string', true), tasks: A('object', true) },
  response: { required: ['ok'] }
});
define({
  id: 'growth.batch.accept', method: 'POST', path: '/api/growth/batches/accept', write: true,
  module: 'growth', target: 'growth_events', event: 'growth.batch.accepted',
  desc: '企业确认批次任务成果',
  body: { batchId: S(true), taskId: S(true), accepted: { type: 'bool' } },
  response: { required: ['ok'] }
});
define({
  id: 'growth.mission.plan', method: 'POST', path: '/api/growth/mission/plan', write: true,
  module: 'growth', target: 'growth_mission_plans', event: 'growth.mission.plan.saved',
  desc: '30 天营收任务计划：目标、客单价、转化率、毛利与广告预算；超贡献预算或非所有者提交转待审批',
  body: { name: S(false), startDate: S(false), days: N(true), targetRevenue: N(true), aov: N(true), conversionRatePct: N(true), grossMarginPct: N(true), otherVariablePct: N(false), plannedAdSpend: N(false), note: S(false) },
  response: { required: ['ok'] }
});
define({
  id: 'growth.mission.approve', method: 'POST', path: '/api/growth/mission/approve', write: true,
  module: 'growth', target: 'growth_mission_plans', event: 'growth.mission.plan.decided',
  desc: '仅数据所有者审批/驳回待审批的营收计划',
  body: { planId: S(true), decision: S(true), note: S(false) },
  response: { required: ['ok'] }
});
define({
  id: 'growth.mission.daily', method: 'POST', path: '/api/growth/mission/daily', write: true,
  module: 'growth', target: 'growth_mission_daily', event: 'growth.mission.daily.recorded',
  desc: '录入/更新某日实际数据（访问、订单、营收、广告花费），按同一日期幂等覆盖',
  body: { date: S(true), visits: N(true), orders: N(true), revenue: N(true), adSpend: N(true), note: S(false) },
  response: { required: ['ok'] }
});
define({
  id: 'growth.retrospective.finish', method: 'POST', path: '/api/retrospective/finish', write: true,
  module: 'growth', target: 'growth_retrospectives', event: 'growth.retrospective.finished',
  desc: '商家复核已保存的复盘行动并记录实际结果',
  body: { reviewId: S(true), actionKey: S(true), result: S(true) },
  response: { required: ['ok', 'review'] }
});
define({
  id: 'growth.retrospective.save', method: 'POST', path: '/api/retrospective', write: true,
  module: 'growth', target: 'growth_retrospectives', event: 'growth.retrospective.saved',
  desc: '保存经营复盘记录：周期、结论、分项判断与下一步动作，并保留当时真实数据快照',
  body: { periodType: S(false), periodStart: S(false), periodEnd: S(false), summary: S(false), sections: O(false), nextActions: A('object', false) },
  response: { required: ['ok'] }
});

define({
  id: 'landing.save', method: 'POST', path: '/api/landing/pages', write: true,
  module: 'listing', target: 'landing_pages', event: 'landing.page.saved',
  desc: '商家自助落地页：选择行业模板、保存真实资料到平台页面配置',
  body: { id: S(false), templateSlug: S(true), lang: S(false), brandName: S(false), publicSlug: S(false), title: S(false), subtitle: S(false), imageUrl: S(false), ctaLabel: S(false), ctaUrl: S(false), seoTitle: S(false), seoDescription: S(false), faqs: A('object', false), shopDomain: S(false) },
  response: { required: ['ok'] }
});
define({
  id: 'landing.publish_local', method: 'POST', path: '/api/landing/pages/publish-local', write: true,
  module: 'listing', target: 'landing_pages', event: 'landing.page.published',
  desc: '发布商家落地页到平台 /l/<slug> 公开地址',
  body: { id: S(true) }, response: { required: ['ok'] }
});
define({
  id: 'landing.remove', method: 'POST', path: '/api/landing/pages/remove', write: true,
  module: 'listing', target: 'landing_pages', event: 'landing.page.removed',
  desc: '删除商家自有落地页',
  body: { id: S(true) }, response: { required: ['ok'] }
});
define({
  id: 'landing.publish_shopify', method: 'POST', path: '/api/landing/pages/publish-shopify', write: true,
  module: 'listing', target: 'landing_pages', event: 'landing.page.shopify_published',
  desc: '将商家落地页写入 Shopify 页面（可创建草稿或发布）',
  body: { id: S(true), shopDomain: S(false), publish: { type: 'bool' } }, response: { required: ['ok'] }
});
define({
  id: 'content.batch.import', method: 'POST', path: '/api/content/batch/import', write: true,
  module: 'growth', target: 'content_batch_drafts', event: 'content.batch.imported',
  desc: '批量内容工作区：从当前账号已归属商品导入事实资料成为内容草稿',
  body: { listingIds: A('string', true), locale: S(false), shopDomain: S(false) },
  response: { required: ['ok'] }
});
define({
  id: 'content.batch.save', method: 'POST', path: '/api/content/batch/save', write: true,
  module: 'growth', target: 'content_batch_drafts', event: 'content.batch.saved',
  desc: '批量内容工作区：保存批量编辑后的英文文章、SEO 与落地页草稿并保留历史版本',
  body: { items: A('object', true) },
  response: { required: ['ok'] }
});
define({
  id: 'content.batch.generate', method: 'POST', path: '/api/content/batch/generate', write: true,
  module: 'growth', target: 'content_batch_drafts', event: 'content.batch.generated',
  desc: '批量内容工作区：按商品事实生成或重新生成英文文章、SEO 与落地页草稿',
  body: { itemIds: A('string', true), targets: A('string', false), overwrite: { type: 'bool' }, polish: { type: 'bool' }, tone: S(false) },
  response: { required: ['ok'] }
});
define({
  id: 'content.batch.push', method: 'POST', path: '/api/content/batch/push', write: true,
  module: 'growth', target: 'content_batch_drafts', event: 'content.batch.pushed',
  desc: '批量内容工作区：经确认后把文章写入 Shopify 未发布草稿或把落地页写入隐藏页面，不公开发布',
  body: { itemId: S(true), target: S(true), shopDomain: S(true), confirmed: { type: 'bool' }, templateSlug: S(false) },
  response: { required: ['ok'] }
});
define({
  id: 'image.generate', method: 'POST', path: '/api/image-ai/generate', write: true,
  module: 'growth', target: 'image_generations', event: 'image.generated',
  desc: '内容工场 AI 图片：使用门户已配置的图片模型 Key 生成内容配图、基于真实原图换背景或做图片文字翻译',
  body: { mode: S(false), purpose: S(false), prompt: S(true), size: S(false), n: { type: 'number' }, image: S(false), mask: S(false), target: S(false) },
  response: { required: ['ok'] }
});
define({
  id: 'distribution.create', method: 'POST', path: '/api/distribution/create', write: true,
  module: 'growth', target: 'content_distributions', event: 'distribution.created',
  desc: '生成多渠道内容分发包（平台文案 + UTM + 排期）',
  body: { shopDomain: S(false), sourceType: S(false), title: S(true), summary: S(false), points: S(false), sourceUrl: S(false), campaign: S(false), scheduledAt: S(false), channels: A('string', false) },
  response: { required: ['ok'] }
});
define({
  id: 'distribution.update', method: 'POST', path: '/api/distribution/update', write: true,
  module: 'growth', target: 'content_distributions', event: 'distribution.updated',
  desc: '更新分发包渠道文案、复制/发布状态与外部链接',
  body: { id: S(true), channel: S(true), text: S(false), title: S(false), copied: { type: 'bool' }, status: S(false), externalUrl: S(false) },
  response: { required: ['ok'] }
});
define({
  id: 'distribution.remove', method: 'POST', path: '/api/distribution/remove', write: true,
  module: 'growth', target: 'content_distributions', event: 'distribution.removed',
  desc: '删除商家自有分发包',
  body: { id: S(true) }, response: { required: ['ok'] }
});
define({
  id: 'apps.status', method: 'POST', path: '/api/apps/recommendations/status', write: true,
  module: 'stores', target: 'app_installations', event: 'apps.installation.updated',
  desc: '记录商家在 Shopify 后台自行安装推荐 APP 的状态',
  body: { shopDomain: S(true), appId: S(true), status: S(true), note: S(false) },
  response: { required: ['ok'] }
});

// ---------- 经营流程 ----------
define({
  id: 'flow.product.create', method: 'POST', path: '/api/flow/products', write: true,
  module: 'flow', target: 'flow_products', event: 'flow.product.created',
  desc: '商品/批次事实档案：SKU、事实、来源、证据编号、有效期',
  body: { name: S(true), skus: A('object', true), facts: A('object', false) },
  response: { required: ['ok'] }
});
define({
  id: 'flow.inquiry.create', method: 'POST', path: '/api/flow/inquiries', write: true,
  module: 'flow', target: 'flow_inquiries', event: 'flow.inquiry.created',
  desc: '询价拆解：SKU/数量/颜色/箱规/起订量/贸易条件/目的地/币种',
  body: { productId: S(true), items: A('object', true), mix: { type: 'bool' }, cartonQty: N(false), moq: N(false), incoterm: S(false), destination: S(false), currency: S(false) },
  response: { required: ['ok'] }
});
define({
  id: 'flow.quote.create', method: 'POST', path: '/api/flow/quotes', write: true,
  module: 'flow', target: 'flow_quotes', event: 'flow.quote.created',
  desc: '有条件配置报价：混装/包装/箱规/起订量/兼容条件/版本',
  body: { productId: S(true), inquiryId: S(false), quoteId: S(false), pricing: O(true), compatibility: A('object', false), version: N(false) },
  response: { required: ['ok'] }
});
define({
  id: 'flow.acceptance.create', method: 'POST', path: '/api/flow/acceptances', write: true,
  module: 'flow', target: 'flow_acceptances', event: 'flow.acceptance.created',
  desc: '买方确认：accept/revise/partial/reject + 证据包索引',
  body: { quoteId: S(true), quoteVersion: N(false), buyer: S(true), decision: S(true), note: S(false), evidence: A('object', false) },
  response: { required: ['ok'] }
});
define({
  id: 'flow.refs.add', method: 'POST', path: '/api/flow/refs', write: true,
  module: 'flow', target: 'flow_refs', event: 'flow.refs.added',
  desc: '登记图片/文案/报价/订单对商品事实的引用，供变更影响清单使用',
  body: { refs: A('object', true) },
  response: { required: ['ok'] }
});
define({
  id: 'flow.order.result', method: 'POST', path: '/api/flow/orders', write: true,
  module: 'flow', target: 'flow_orders', event: 'flow.order.result',
  desc: '订单结果与成本记录：实际/估算分开',
  body: { orderId: S(false), productId: S(false), revenueCny: N(true), refundsCny: N(false), cogsCny: N(true), feesCny: N(false), adCny: N(false), returnShippingCny: N(false), recoverableGoodsCny: N(false), settled: { type: 'bool' }, settlementRef: S(false), settledAt: S(false) },
  response: { required: ['ok'] }
});

function get(id) { return CONTRACTS.get(id) || null; }
function list() { return Array.from(CONTRACTS.values()); }

// 启动自检：所有契约必须完备（缺 module/target/schema 即报警）
function selftest() {
  const problems = [];
  // 重复 id：后一条覆盖前一条，等于有一条契约是死的
  for (const d of DUPLICATE_IDS) problems.push('重复契约 id：' + d.id + '（' + d.previousPath + ' 被 ' + d.path + ' 覆盖）');
  // 同一 method+path 只能有一个契约，否则路由与契约对不上
  const seen = new Map();
  for (const c of CONTRACTS.values()) {
    const k = c.method + ' ' + c.path;
    if (seen.has(k)) problems.push('重复的接口路径：' + k + '（' + seen.get(k) + ' 与 ' + c.id + '）');
    else seen.set(k, c.id);
  }
  for (const c of CONTRACTS.values()) {
    if (!c.id || !c.method || !c.path) problems.push(c.id + ': 缺 id/method/path');
    if (c.write && !c.module) problems.push(c.id + ': 写契约未声明 module');
    if (c.write && !c.target) problems.push(c.id + ': 写契约未声明 target（无法做边界校验）');
    if (!Object.keys(c.body || {}).length && c.write) problems.push(c.id + ': 写契约无入参定义');
    if (c.entity && !semantic.ENTITIES[c.entity]) problems.push(c.id + ': 语义实体 ' + c.entity + ' 未定义');
  }
  return { ok: problems.length === 0, problems, count: CONTRACTS.size, duplicates: DUPLICATE_IDS.slice() };
}

module.exports = { define, get, list, validate, validateResponse, selftest, CONTRACTS };
