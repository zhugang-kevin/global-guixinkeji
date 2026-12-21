'use strict';
// ============================================================
// platform-role-policy.js — 第三方平台/技术服务商角色边界与两条履约路径
// ------------------------------------------------------------
// 模式 A：平台只提供 Shopify 独立站服务、内容/SEO/AI 可见度、
// 物流/报关/收款系统对接；商品、交易、货权属于商家。
// 平台不作为进出口货物收发货人、报关企业、跨境电商交易平台
// 或 9610 申报主体，也不替商家签贸易合同。
// ============================================================

const ROLE_UPDATED_AT = '2026-12-22';

const ROLE = {
  id: 'third-party-platform-service-provider',
  label: '第三方平台/技术服务商',
  isMerchant: false,
  ownsGoods: false,
  signsTradeContract: false,
  isImportExportConsignee: false,
  isCustomsBroker: false,
  isCrossBorderEcommercePlatformOperator: false,
  isCustomsDeclarant: false,
  platformOwn9610RegistrationRequired: false,
  authorizedIntegrationOnly: true,
  summary: '平台只提供 Shopify 独立站服务、内容/SEO/AI 可见度、物流/报关/收款系统对接；不拥有货物、不签贸易合同，不把自己登记为进出口货物收发货人、报关企业、跨境电商交易平台或 9610 申报主体。'
};

const BOUNDARY = '小件可以直接通过具备资质的物流公司走，也可以通过外贸公司/代理出口企业走；两条路径的实际运输与申报主体分别是物流公司或外贸公司（及其报关代理/报关行）。平台只做授权对接、单证准备、资料流转与回执留存，不冒用任何申报主体身份，也不以平台名义向海关申报。';

const FULFILLMENT_PATHS = [
  {
    id: 'logistics_direct',
    name: '物流公司直发路径',
    scene: '小件由具备相应资质的物流/货代公司直接承运，并按 9610 等适用监管方式办理出口申报。',
    contractParty: '商家与物流/货代公司（或其报关代理/报关行）',
    declaringParty: '具备资质的物流/货代公司或其报关代理/报关行',
    platformRole: [
      '在商家授权下接收、整理订单、商品、收件人与申报要素',
      '生成待申报清单/运单数据并传输给物流公司或经授权的网关',
      '接收并留存运单、轨迹、CEB604 或报关回执',
      '按商家账号隔离保存资料，不改变货权与交易归属'
    ],
    platformMustNot: [
      '不以平台名义充当境内收发货人、电商企业、电商平台或申报企业',
      '不代替物流公司/报关行发送未经授权的海关申报',
      '不把物流公司或报关行的回执改写为平台自身申报结果'
    ],
    credentialsOwner: '物流公司/报关行等实际申报或传输主体；平台仅按授权接入',
    authorization: '商家对物流公司、报关代理及平台数据传输的授权；涉及第三方网关时使用实际申报主体的 dxpId/copCode/copName 与签名凭证'
  },
  {
    id: 'foreign_trade_agent',
    name: '外贸公司/代理出口路径',
    scene: '小件通过外贸公司、外综服或代理出口企业出口，由外贸公司作为出口或代理申报主体。',
    contractParty: '商家与外贸公司/外综服企业（代理出口或购销协议）',
    declaringParty: '外贸公司/外综服企业或其报关代理/报关行',
    platformRole: [
      '整理订单、商品、发票、装箱单、合同等单证要素',
      '经商家授权向外贸公司或其报关行传输单证数据',
      '接收并留存出口报关单、放行回执与结汇/退税单证索引',
      '保留商家与外贸公司的合同及货权边界，不把平台登记为出口方'
    ],
    platformMustNot: [
      '不冒充外贸公司、出口方或境内收发货人',
      '不代外贸公司签订贸易合同或虚构发票、结汇资料',
      '不在平台自身名下办理 9610 企业备案或申报'
    ],
    credentialsOwner: '外贸公司/外综服企业或其报关代理；平台仅按授权接收与传输单证',
    authorization: '商家与外贸公司的代理出口/购销协议，以及商家对平台传输单证的授权'
  }
];

function getPolicy() {
  return {
    roleUpdatedAt: ROLE_UPDATED_AT,
    role: ROLE,
    boundary: BOUNDARY,
    fulfillmentPaths: FULFILLMENT_PATHS
  };
}

module.exports = { ROLE_UPDATED_AT, ROLE, BOUNDARY, FULFILLMENT_PATHS, getPolicy };
