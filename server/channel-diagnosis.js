'use strict';

// This is an evidence request and review plan, not a scrape or a platform audit.
const CHANNELS = {
  independent: { name: '独立站', checks: ['移动端商品页与结账路径', '搜索收录与自然流量入口', '支付、运费和退换货信息', '访问到加购到付款的漏斗'], data: '近30天访问、加购、结账、付款及流量来源数据' },
  amazon: { name: 'Amazon', checks: ['ASIN 标题、图片、卖点与变体', '搜索词曝光和点击', 'FBA/FBM 库存与配送', '广告花费、退货和单品贡献'], data: '近30天 Business Reports、广告、订单、退货及费用数据' },
  shein: { name: 'SHEIN', checks: ['店铺模式及当前官方准入要求', '商品信息、图片和尺码属性', '履约时效与售后责任', '活动价格与单品贡献'], data: '近30天商品曝光、订单、售后及结算数据' },
  ebay: { name: 'eBay', checks: ['刊登标题、Item specifics 和图片', '搜索曝光到点击', '物流承诺与退货政策', '刊登费用及成交成本'], data: '近30天 Seller Hub 流量、订单、退货和费用数据' },
  etsy: { name: 'Etsy', checks: ['商品是否符合当前平台销售政策', '标题、标签、属性和图片', '搜索访问与收藏到下单', '制作交期、运费和费用'], data: '近30天 Shop Stats、订单、广告和费用数据' },
  tiktok_shop: { name: 'TikTok Shop', checks: ['目标站点与当前入驻模式', '商品卡和短视频内容承接', '内容/达人带来的曝光与成交', '履约、退款和佣金'], data: '近30天内容、商品、订单、达人及广告数据' },
  douyin: { name: '抖音电商（中国境内）', checks: ['店铺资质与类目', '商品卡、短视频和直播承接', '内容曝光到商品点击', '履约、退款和投流成本'], data: '近30天罗盘/店铺后台、订单及投流数据' },
  walmart: { name: 'Walmart Marketplace', checks: ['当前官方入驻资格', '商品内容及属性完整度', '配送方案和履约指标', '广告、退货和单品贡献'], data: '近30天 Seller Center 商品、订单、广告和费用数据' },
  aliexpress: { name: 'AliExpress', checks: ['目标市场与店铺经营模式', '商品标题、属性和图片', '搜索/活动曝光到成交', '跨境物流、纠纷与费用'], data: '近30天商品、流量、订单、纠纷和费用数据' },
};
const ALIASES = { '独立站': 'independent', 'shopify': 'independent', 'amazon': 'amazon', '亚马逊': 'amazon', 'shein': 'shein', 'ebay': 'ebay', 'etsy': 'etsy', 'tiktok shop': 'tiktok_shop', 'tiktok_shop': 'tiktok_shop', '抖音': 'douyin', '抖音电商': 'douyin', 'walmart': 'walmart', 'aliexpress': 'aliexpress', '速卖通': 'aliexpress' };
function channelDiagnosis(input) {
  const b = input || {};
  const raw = String(b.channel || b.platform || '').trim();
  const id = ALIASES[raw.toLowerCase()] || null;
  const stage = b.storeStage === 'operating' ? 'operating' : 'planning';
  if (!raw) return { status: 'choose_channel', stage, name: '尚未选择渠道', evidenceLevel: 'self_report', checks: [], missing: ['选择独立站或具体平台'], canJudgeConversion: false, canJudgeActualProfit: false };
  if (!id) return { status: 'unsupported', stage, name: raw, evidenceLevel: 'self_report', checks: [], missing: ['该渠道尚无专属规则，需人工核对官方规则'], canJudgeConversion: false, canJudgeActualProfit: false };
  const c = CHANNELS[id];
  const publicUrl = String(b.storeUrl || '').trim();
  const productUrl = String(b.productUrl || '').trim();
  const hasMetrics = b.hasBackendMetrics === true;
  const missing = [];
  if (stage === 'operating') {
    if (!publicUrl && !productUrl) missing.push('店铺首页或代表性商品公开链接');
    if (!hasMetrics) missing.push(c.data);
  } else {
    missing.push('开店前请核对该渠道当前官方准入条件与目标市场规则');
  }
  return {
    status: 'review_plan', channel: id, name: c.name, stage,
    evidenceLevel: hasMetrics ? 'merchant_claimed_backend_data' : (publicUrl || productUrl ? 'link_submitted_unchecked' : 'self_report'),
    checks: c.checks, missing,
    canJudgeConversion: false, canJudgeActualProfit: false,
    note: '链接仅作为待核查资料，系统当前未抓取页面；后台数据仅登记是否可提供，尚未读取或核验。不能据此判断实际转化率、利润或平台违规状态。'
  };
}
module.exports = { channelDiagnosis, CHANNELS };
