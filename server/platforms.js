// ============================================================
// platforms.js — 销售平台目录（唯一事实源）
// ------------------------------------------------------------
// 平台只是「这笔生意发生在哪」的归属标签，不代表系统已对接该平台的
// 开店/上架/订单 API。真实对接状态由 integrations 模块与文档如实披露。
// 店铺（stores.json）才是账号资产容器：一个平台可以有多家店。
// ============================================================

const PLATFORMS = [
  { id: 'Amazon', label: '亚马逊 Amazon', aliases: ['amazon', '亚马逊', 'amazon.com'] },
  { id: 'SHEIN', label: 'SHEIN', aliases: ['shein', '希音'] },
  { id: 'Temu', label: 'Temu', aliases: ['temu', '拼多多跨境'] },
  { id: 'Walmart', label: 'Walmart', aliases: ['walmart', '沃尔玛'] },
  { id: 'eBay', label: 'eBay', aliases: ['ebay'] },
  { id: 'TikTok Shop', label: 'TikTok Shop', aliases: ['tiktok', 'tiktok shop', 'tik tok', '抖音跨境'] },
  { id: 'Shopee', label: 'Shopee', aliases: ['shopee', '虾皮'] },
  { id: 'Shopify', label: 'Shopify', aliases: ['shopify'] },
  { id: 'Etsy', label: 'Etsy', aliases: ['etsy', '爱tsy'] },
  { id: '抖音小店', label: '抖音小店', aliases: ['抖店', '抖音', 'douyin'] },
  { id: '微信小店', label: '微信小店', aliases: ['微信小店助手', '微信小商店', 'wechat shop'] },
  { id: '快手小店', label: '快手小店', aliases: ['快手', 'kuaishou'] },
  { id: '淘宝', label: '淘宝', aliases: ['taobao'] },
  { id: '天猫', label: '天猫', aliases: ['tmall'] },
  { id: '京东', label: '京东', aliases: ['jd', '京东国际'] },
  { id: '拼多多', label: '拼多多', aliases: ['pinduoduo', 'pdd'] },
  { id: 'Other', label: '其他平台', aliases: ['other', '其他', '其它'] }
];

const PLATFORM_IDS = PLATFORMS.map(p => p.id);
const PLATFORM_LABELS = PLATFORMS.reduce((m, p) => { m[p.id] = p.label; return m; }, {});

function normalize(value) {
  const raw = String(value === undefined || value === null ? '' : value).trim();
  if (!raw) return '';
  const low = raw.toLowerCase();
  for (const p of PLATFORMS) {
    if (p.id.toLowerCase() === low) return p.id;
    if (p.aliases.some(a => a.toLowerCase() === low)) return p.id;
  }
  return raw;
}

function isPlatform(value) {
  return PLATFORM_IDS.includes(normalize(value));
}

function label(value) {
  const id = normalize(value);
  return PLATFORM_LABELS[id] || id || '';
}

function list() {
  return PLATFORMS.map(p => ({ id: p.id, label: p.label }));
}

module.exports = { PLATFORMS, PLATFORM_IDS, PLATFORM_LABELS, normalize, isPlatform, label, list };
