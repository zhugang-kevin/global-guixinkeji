// ============================================================
// integration-center.js — 第三方服务平台统一接入中心
// ------------------------------------------------------------
// 把平台提供的全部服务汇总成商家看得懂、可执行、可核验的状态：
//   - 平台级统一接入（主题库、云途物流、单一窗口通道、身份门户）
//   - 商家自有凭证/授权（Shopify、PingPong 开放平台、终端收单、模型 Key）
//   - 外部审批/资质依赖（PingPong SFTP、9610 自动申报）
// 只读取脱敏状态，永不返回密钥/令牌；未配置/待审核不伪装成已接通。
// ============================================================
'use strict';
const storeCore = require('./store-core');
const themePackages = require('./theme-packages');
const carrierIntegrations = require('./carrier-integrations');
const customsChannelConfig = require('./customs-channel-config');
const pingpongSftp = require('./pingpong-sftp');
const pingpongApi = require('./pingpong-api');
const pingpongInstoreVault = require('./pingpong-instore-vault');
const aiKey = require('./ai-key');
const ai = require('./ai-core');
const rolePolicy = require('./platform-role-policy');

function trim(v) { return v === undefined || v === null ? '' : String(v).trim(); }

async function buildIntegrationCenter({ owner, role }) {
  const isAdmin = role === 'superadmin';
  const scopeOwner = isAdmin ? '*' : owner;
  const services = [];

  // 1) 行业主题库与页面定制
  const themes = themePackages.list().filter(x => !x.legacy && x.exists);
  services.push({
    id: 'theme_library', group: '设计与店铺', name: '多行业主题库与页面定制',
    scope: 'platform', requiredBy: 'platform',
    state: themes.length ? 'ready' : 'missing',
    stateLabel: themes.length ? (themes.length + ' 个行业主题可用') : '主题包缺失',
    description: '覆盖 3C、家居木作、服饰珠宝、户外宠物、手工艺文创、工厂 B2B 六个行业；集合页、商品页、内容页、博客/文章、页头页脚与全局配色/字体/圆角/宽度均可在主题编辑器定制。',
    actionView: 'delivery', actionLabel: '选择主题与建店交付',
    guide: ['在「建店交付」新建项目并选择行业主题卡', '真实店铺完成授权后在主题副本安装', '在 Shopify 主题编辑器继续调整集合页、商品页与页面'],
    externalRequirement: ''
  });

  // 2) UI/UX 增值服务
  services.push({
    id: 'design_service', group: '设计与店铺', name: 'UI/UX 设计与体验增值服务',
    scope: 'merchant', requiredBy: 'merchant',
    state: 'available', stateLabel: '可选增值服务',
    description: '平台提供标准主题包自助配置、品牌视觉定制、高级 UI/UX 陪跑三种服务；具体范围与费用写入交付项目与合同。',
    actionView: 'delivery', actionLabel: '在交付项目中选择服务',
    guide: ['打开「建店交付」查看主题画廊与页面能力', '按需要选择 UI/UX 增值服务', '由平台确认范围、周期与报价后再执行'],
    externalRequirement: ''
  });

  // 3) Shopify 店铺与连接器
  const stores = storeCore.list(scopeOwner);
  const shopifyStores = stores.filter(s => s.platform === 'Shopify');
  const activeStores = shopifyStores.filter(s => s.status === 'active');
  services.push({
    id: 'shopify', group: '店铺与渠道', name: 'Shopify 店铺与 Guixin Connector',
    scope: 'merchant', requiredBy: 'merchant',
    state: activeStores.length ? 'connected' : 'not_configured',
    stateLabel: activeStores.length ? ('已连接 ' + activeStores.length + ' 家 Shopify 店铺') : '尚未连接 Shopify 店铺',
    description: '商家用自己的 Shopify 店铺授权安装 Guixin Connector，连接商品、内容草稿、订单与渠道；平台不能替商家静默安装。',
    actionView: 'stores', actionLabel: '去我的店铺 / 建店交付',
    guide: ['在「我的店铺」新增 Shopify 店铺域名并保持营业状态', '由商家在 Shopify 后台授权 Guixin Connector', '在「建店交付」完成真实店铺授权与 G1–G4 检查'],
    externalRequirement: '需要商家本人的 Shopify 店铺与授权；第三方 App 必须商家自己在后台确认安装'
  });

  // 4) 内容 / 增长 / 落地页 + AI 模型 Key
  let keyCfg = null;
  try { keyCfg = await aiKey.resolveAiKey(owner); } catch (e) { keyCfg = null; }
  const aiStatus = ai.providerStatus(keyCfg ? {
    apiKey: keyCfg.apiKey, baseUrl: keyCfg.baseUrl, model: keyCfg.model, provider: keyCfg.provider
  } : {});
  const aiReady = aiStatus.activeProvider !== 'rules';
  services.push({
    id: 'ai_content', group: '内容与增长', name: '内容工场 / 落地页 / 内容分发',
    scope: 'merchant', requiredBy: 'merchant',
    state: aiReady ? 'connected' : 'action_required',
    stateLabel: aiReady ? ('模型已接通：' + (aiStatus.activeProvider || '已配置')) : '可先用模板，AI 增强待配置模型 Key',
    description: '内容工场、博客、行业落地页、内容分发与增长复盘已内置；AI 增强使用商家自己的模型 Key，不借用平台共用密钥。',
    actionView: 'copy', actionLabel: '去内容工场',
    guide: ['在规芯门户「模型接入」录入并测试自己的模型 Key', '回到「内容工场 / 落地页 / 内容分发」生成与发布草稿', '在「增长工作台」跟进询盘与经营复盘'],
    externalRequirement: 'AI 大模型增强需要商家自己的模型 Key；没有 Key 时使用规则模板，不冒充大模型结果'
  });

  // 5) 云途物流平台级通道
  const yx = carrierIntegrations.getMasked('yunexpress');
  const yxState = yx.verified ? 'verified' : (yx.configured ? 'pending_verification' : 'not_configured');
  services.push({
    id: 'logistics_yunexpress', group: '履约与合规', name: '云途官方物流通道（平台级共享）',
    scope: 'platform', requiredBy: 'platform',
    state: yxState,
    stateLabel: yx.verified ? ('已通过官方验证 · ' + (yx.environment || 'sandbox')) : (yx.configured ? '已配置但未通过官方验证' : '平台尚未配置'),
    description: '平台统一接入云途开放平台，全部入驻商家共享物流通道；商家不接触平台密钥，运单/轨迹/订阅记录仍按商家隔离。',
    actionView: isAdmin ? 'admin' : 'logistics', actionLabel: isAdmin ? '平台管理核对云途通道' : '查看物流服务',
    guide: isAdmin
      ? ['平台管理 → 平台物流通道核对环境、appId、appSecret、sourceKey', '点击验证云途通道并确认状态为已通过官方验证', '如官方提示应用/IP 权限，按返回原因到云途控制台处理']
      : ['在「发货与物流」使用云途查询、试算、下单、面单、轨迹与订阅', '不需要填写平台级云途密钥'],
    externalRequirement: yx.verified ? '' : '需要平台负责人在云途开放平台核对应用凭证与接口/IP 权限并完成验证'
  });

  // 6) PingPong 开放平台凭证
  let ppStatus = { ok: true, configured: false, state: 'missing' };
  try { ppStatus = await pingpongApi.getAccountStatus(owner); } catch (e) { ppStatus = { ok: false, configured: false, code: 'PINGPONG_UNAVAILABLE' }; }
  const ppState = ppStatus.verified ? 'verified' : (ppStatus.configured ? 'pending_verification' : 'not_configured');
  services.push({
    id: 'pingpong_open_platform', group: '收款与对账', name: 'PingPong 开放平台凭证',
    scope: 'merchant', requiredBy: 'merchant',
    state: ppState,
    stateLabel: ppStatus.verified ? '已通过 PingPong 官方授权验证' : (ppStatus.configured ? '已保存但尚未验证通过' : '尚未保存凭证'),
    description: '商家使用自己的 PingPong appId/appSecret；可在 GLOBAL 保存到门户加密金库并通过官方 token 接口验证，密钥不回显。',
    actionView: 'settlement', actionLabel: '配置 PingPong 开放平台凭证',
    guide: ['收款与结汇 → PingPong 开放平台凭证', '填写环境、appId、appSecret、clientId 并保存验证', '验证通过后同步门户状态并可用于后续官方对账'],
    externalRequirement: '需要商家自己的 PingPong 商户账号与开放平台应用；企业 KYC 以 PingPong 官方审核为准'
  });

  // 7) PingPong 终端收单（云 MIS）
  const ppi = pingpongInstoreVault.getMasked(owner);
  services.push({
    id: 'pingpong_terminal', group: '收款与对账', name: 'PingPong 终端收单（云 MIS）',
    scope: 'merchant', requiredBy: 'merchant',
    state: ppi.configured ? 'configured' : 'not_configured',
    stateLabel: ppi.configured ? ('已保存终端凭证 · ' + (ppi.environment || '')) : '尚未配置终端商户凭证',
    description: '商家配置自己的 accId / clientId / secretKey，用于线下 POS / 扫码终端收款、查询、退款、退款查询与撤销；请求签名、响应验签。',
    actionView: 'settlement', actionLabel: '配置终端收单凭证',
    guide: ['收款与结汇 → PingPong 终端收款（云 MIS）', '填写终端环境、accId、clientId、secretKey 与默认终端', '先用查询或小额测试确认交易与验签正常'],
    externalRequirement: '需要商家已开通 PingPong 终端收单商户与终端设备；密钥只加密保存'
  });

  // 8) PingPong 官方 SFTP 对账
  const accountEnv = ppStatus.environment === 'production' ? 'production' : 'test';
  const sftp = pingpongSftp.status(process.env, { environment: accountEnv, clientId: '' });
  services.push({
    id: 'pingpong_sftp', group: '收款与对账', name: 'PingPong 官方 SFTP 自动对账',
    scope: 'platform', requiredBy: 'external',
    state: sftp.ready ? (sftp.environment === accountEnv ? 'configured' : 'environment_mismatch') : 'external_required',
    stateLabel: sftp.ready
      ? (sftp.environment === accountEnv ? ('已配置 · ' + sftp.environment) : '已配置环境与商家账号环境不一致')
      : '待官方开通与平台配置',
    description: '平台已实现官方 SFTP zip/xlsx 自动拉取与幂等入账；开通前商家继续用表格导入对账，不伪造对账文件。',
    actionView: isAdmin ? 'admin' : 'settlement', actionLabel: isAdmin ? '平台管理查看 SFTP 开通指引' : '查看对账指引与表格导入',
    guide: ['按官方指南向 acq-tech-mc@pingpongx.com 申请（抄送 acq-ts@pingpongx.com）', '提交服务器 IP、RSA 公钥与 ClientId，等待白名单与 SFTP 账号开通', '获批后由平台安全配置 SFTP 环境变量；商家在收款页按日期与结汇汇率拉取'],
    externalRequirement: '需要 PingPong 官方开通 SFTP、IP 白名单、RSA 公钥与 ClientId；未开通前使用表格导入兜底'
  });

  // 9) 9610 授权报关 / 单一窗口通道（平台不是申报主体）
  const ch = customsChannelConfig.getMasked();
  const chAuto = ch.configured && ch.mode && ch.mode !== 'manual';
  services.push({
    id: 'customs_9610', group: '履约与合规', name: '9610 授权申报通道集成（平台不作申报主体）',
    scope: 'platform', requiredBy: 'external',
    state: chAuto ? 'configured' : 'manual_fallback',
    stateLabel: chAuto ? ('授权通道已配置 · ' + ch.mode) : '当前使用清单导出 / 回执导入兜底',
    description: '平台只做授权对接、单证准备、CEB603/CEB604 报文生成与回执留存；实际申报由具备资质的商家、物流公司、外贸公司/外综服企业或报关企业完成。小件可走物流公司直发，也可走外贸公司/代理出口；平台不作为收发货人、报关企业、跨境电商交易平台或申报主体。',
    platformRole: rolePolicy.ROLE,
    platformBoundary: rolePolicy.BOUNDARY,
    platformIsDeclarant: false,
    authorizationOnly: true,
    fulfillmentPaths: rolePolicy.FULFILLMENT_PATHS.map(p => ({ id: p.id, name: p.name, declaringParty: p.declaringParty })),
    actionView: isAdmin ? 'admin' : 'customs', actionLabel: isAdmin ? '平台管理查看授权通道' : '查看报关与回执导入',
    guide: isAdmin
      ? ['平台管理 → 平台报关服务 → 配置授权通道（仅限实际申报主体授权）', '凭据与 dxpId/copCode/copName 属于实际申报主体或其授权服务商；平台不把自己登记为申报主体', '先用测试批次核对 CEB603/CEB604，再切换生产']
      : ['出口报关 → 由实际申报主体（物流公司/外贸公司/报关行）补充 CEB603 资料', '收到 CEB604 回执后导入或人工录入，保留原件', '汇总申报前使用「汇总申报（八同原则）」生成参考'],
    externalRequirement: '需要实际履约/申报主体（商家、物流公司、外贸公司或报关企业）具备对应海关注册/备案、电子口岸卡介质或数字证书、DXPID 或授权网关；平台自身不作为申报主体，不办理也不冒用申报主体资质'
  });

  // 10) 统一账号与密钥金库
  const portalConfigured = !!(process.env.IDENTITY_URL && process.env.SSO_SECRET);
  services.push({
    id: 'identity_portal', group: '平台基础', name: '统一账号与密钥金库（规芯门户）',
    scope: 'platform', requiredBy: 'platform',
    state: portalConfigured ? 'connected' : 'not_configured',
    stateLabel: portalConfigured ? '已连接门户服务' : '门户连接尚未配置',
    description: '统一账号、商家模型 Key 与收款凭证加密金库；GLOBAL 只通过内部密钥与门户通信，不落明文密钥。',
    actionView: isAdmin ? 'console' : null, actionLabel: isAdmin ? '查看账号与运行状态' : '',
    guide: ['商家在规芯门户管理账号、模型 Key 与收款账户金库', 'GLOBAL 通过内部通信读取当前账号自己的凭证并做状态同步', '密钥不回显、不进入日志'],
    externalRequirement: portalConfigured ? '' : '需要平台负责人配置门户服务地址与内部通信密钥'
  });

  // summary
  const readyStates = new Set(['ready', 'available', 'connected', 'verified', 'configured', 'manual_fallback']);
  const summary = {
    total: services.length,
    ready: services.filter(s => readyStates.has(s.state)).length,
    actionRequired: services.filter(s => s.state === 'not_configured' || s.state === 'action_required' || s.state === 'pending_verification').length,
    externalPending: services.filter(s => s.state === 'external_required' || s.state === 'environment_mismatch').length,
    themeCount: themes.length,
    shopifyStores: activeStores.length
  };
  return {
    ok: true, role: isAdmin ? 'superadmin' : 'merchant',
    generatedAt: new Date().toISOString(),
    summary, services,
    note: '状态来自真实配置与只读检查；未配置、待官方审核或缺企业资质的服务会如实标注，不会伪装成已接入。'
  };
}

module.exports = { buildIntegrationCenter };
