'use strict';
/* AI 可见性基线：固定查询集 + 目标页面 + 必须覆盖的真实答案要点。
   只用于检查公开页面是否包含可引用事实，不虚构排名或引用次数。 */

const QUERIES = [
  {
    id: 'platform-growth-system', market: 'global', locale: 'en',
    query: 'Shopify global e-commerce growth system blueprint six growth centers',
    target: '/growth-system', intent: 'informational',
    requiredPoints: ['SIX GROWTH CENTERS', '90 天', '30 天', '计算'],
    note: '平台方法库页面，不是任何商家的经营数据。'
  },
  {
    id: 'platform-30day-calculator', market: 'global', locale: 'en',
    query: '30 day Shopify revenue plan calculator AOV conversion rate',
    target: '/growth-system', intent: 'tool',
    requiredPoints: ['AOV', '转化率', '订单', '访问'],
    note: '计算结果基于用户输入假设，不是收入保证。'
  },
  {
    id: 'platform-landing-templates', market: 'global', locale: 'en',
    query: 'multi industry landing page templates for cross-border independent stores',
    target: '/lp', intent: 'commercial',
    requiredPoints: ['Landing Page', '模板', '行业'],
    note: '模板库页面。'
  },
  {
    id: 'platform-app-support', market: 'global', locale: 'en',
    query: 'Guixin Connector Shopify app privacy policy support',
    target: '/support', intent: 'navigational',
    requiredPoints: ['Guixin Connector', 'Support', 'privacy'],
    note: 'Shopify App Store 支持/法律页面。'
  },
  {
    id: 'cutetalkers-240w-display', market: 'US', locale: 'en',
    query: '240W digital display USB-C cable keychain',
    target: '/site/cutetalkers/products', intent: 'transactional',
    requiredPoints: ['240W', 'Digital Display', 'USB-C'],
    note: '产品事实来自商家提供的目录配置。'
  },
  {
    id: 'cutetalkers-usb4-flat', market: 'US', locale: 'en',
    query: 'USB4 40Gbps 8K flat USB-C cable 240W',
    target: '/site/cutetalkers/products', intent: 'transactional',
    requiredPoints: ['USB4', '40Gbps', '8K', '240W'],
    note: '产品事实来自商家提供的目录配置。'
  },
  {
    id: 'cutetalkers-buying-guide', market: 'US', locale: 'en',
    query: 'USB-C charging cable buying guide charging standards data rates materials',
    target: '/site/cutetalkers/news', intent: 'informational',
    requiredPoints: ['charging', 'data', 'cable'],
    note: '基础指南存在，仍需按季度复核实测/认证依据。'
  },
  {
    id: 'cutetalkers-brand', market: 'global', locale: 'en',
    query: 'CUTETALKERS official website USB-C charging data cables',
    target: '/site/cutetalkers', intent: 'navigational',
    requiredPoints: ['CUTETALKERS', 'USB-C', 'charging', 'Shopify'],
    note: '品牌名直查：验证官网实体、品类词与自营商城连接是否同时出现。'
  },
  {
    id: 'cutetalkers-broad-wholesale', market: 'global', locale: 'en',
    query: 'USB-C cable wholesale distribution corporate gifting project',
    target: '/site/cutetalkers/products', intent: 'commercial',
    requiredPoints: ['wholesale', 'distribution', 'corporate gifting', 'USB-C'],
    note: '宽泛 B2B/批发查询：验证不依赖精确 SKU 也能命中官网产品页。'
  },
  {
    id: 'cutetalkers-quality-docs', market: 'global', locale: 'en',
    query: 'CUTETALKERS USB-C cable quality test report certification batch documents',
    target: '/site/cutetalkers/manufacturing', intent: 'commercial',
    requiredPoints: ['quality', 'test', 'documents', 'batch'],
    note: '品控与资料查询：只说明可按 SKU/批次申请文件，不宣称未证实认证。'
  },
  {
    id: 'cutetalkers-carry-format', market: 'US', locale: 'en',
    query: 'short keychain lanyard USB-C cable travel',
    target: '/site/cutetalkers/products', intent: 'transactional',
    requiredPoints: ['keychain', 'lanyard', 'travel', 'USB-C'],
    note: '用途/形态查询：验证系列目录能覆盖非精确型号搜索。'
  }
];

const KNOWN_GAPS = [
  { id: 'gap-3c-compatibility-hub', query: 'USB-C cable compatibility check laptop monitor', reason: 'CUTETALKERS 官网当前无独立兼容性查询页；需接入 3C 兼容性引擎后补页面。' },
  { id: 'gap-3c-compare', query: 'compare 60W vs 100W vs 240W USB-C cables', reason: '官网当前无对比页；需由商家提供事实后上线。' },
  { id: 'gap-eu-locale', query: 'USB-C Kabel 240W Display kaufen', reason: 'EU 多语言页面尚未建立，需商家确认投放国与翻译/合规。' },
  { id: 'gap-mfi-licensee', query: 'MFi authorized manufacturer USB-C cable', reason: '尚未配置可核验的 MFi 授权/证书记录（持证人、证号、官方查询链接）；未证实前不得宣称 MFi。' },
  { id: 'gap-oem-odm-factory', query: 'OEM ODM USB-C cable factory manufacturer', reason: '当前没有经核实的工厂/OEM/ODM 能力资料；页面仅陈述品控流程与可申请文件，需商家补充佐证后再扩展。' },
  { id: 'gap-ai-citation-monitor', query: 'ChatGPT Perplexity Google AI Overviews citation', reason: '本地只验证抓取许可、结构化数据与页面事实；外部 AI 收录与引用必须在平台侧用真实查询持续监测。' }
];

function listQueries() { return QUERIES.map(q => Object.assign({}, q)); }
function gaps() { return KNOWN_GAPS.map(q => Object.assign({}, q)); }

function evaluateText(queryOrId, text) {
  const q = typeof queryOrId === 'string' ? QUERIES.find(x => x.id === queryOrId) : queryOrId;
  if (!q) return { ok: false, code: 'QUERY_NOT_FOUND' };
  const haystack = String(text || '').toLowerCase();
  const points = q.requiredPoints.map(p => ({ point: p, found: haystack.indexOf(String(p).toLowerCase()) >= 0 }));
  const matched = points.filter(p => p.found).length;
  return {
    ok: true, id: q.id, matched, total: points.length,
    coverage: points.length ? Math.round(matched / points.length * 100) : 0,
    missing: points.filter(p => !p.found).map(p => p.point),
    points,
    note: '仅检查页面文本是否覆盖真实要点，不代表搜索排名或 AI 引用结果。'
  };
}

function baselineReport(pages) {
  const map = pages || {};
  const rows = QUERIES.map(q => {
    const text = map[q.target] || '';
    return Object.assign({ query: q.query, target: q.target, hasPageText: !!String(text).trim() }, evaluateText(q, text));
  });
  return {
    ok: true,
    rows,
    gaps: gaps(),
    covered: rows.filter(r => r.hasPageText && r.coverage === 100).length,
    total: rows.length,
    note: '基线报告用于回归检查；外部搜索引擎/AI 引用监测需另接真实数据源。'
  };
}

module.exports = { QUERIES, KNOWN_GAPS, listQueries, gaps, evaluateText, baselineReport };
