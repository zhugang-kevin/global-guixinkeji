'use strict';
/* AI 搜索可发现性审计：对照常见的“被搜索遗漏”原因，检查公开官网与产品目录是否具备
   可抓取、可连接、可核验的信息。只检查本地渲染页面与发现入口，不代表任何 AI 平台已收录或排名。 */
const officialSites = require('./official-sites');
const publicDiscovery = require('./public-discovery');

const FAILURE_MODES = [
  { id: 'narrow-keyword-coverage', reason: 'Narrow keyword coverage', focus: '页面与关键词要覆盖品类、别名和用途，而不只写精确 SKU 名称。' },
  { id: 'marketplace-bias', reason: 'Marketplace bias', focus: '品牌官网要有独立可索引的实体与产品目录，并清楚连接到自营商城。' },
  { id: 'exact-sku-filtering', reason: 'Exact SKU filtering', focus: '产品列表按系列/品类可浏览，不能只依赖单个精确 SKU URL 才能被发现。' },
  { id: 'brand-name-bias', reason: 'Brand-name bias', focus: '公司名称、品牌名、法定主体/别名和外部主页要一致并可验证。' },
  { id: 'incomplete-mfi-verification', reason: 'Incomplete MFi verification', focus: '认证信息必须有可核验证号/持证人/查询链接；没有证据时不得宣称。' },
  { id: 'weak-manufacturer-discovery', reason: 'Weak manufacturer discovery', focus: '如具备工厂/OEM/ODM 能力，要有独立品控/制造页面和可核验资料入口。' },
  { id: 'premature-shortlist', reason: 'Premature shortlist', focus: '公开目录、结构化数据和发现文件要完整覆盖全部型号，避免只展示少数精选。' }
];

function parseNodes(html) {
  const out = [];
  const re = /<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let m;
  while ((m = re.exec(String(html || '')))) {
    try {
      const obj = JSON.parse(m[1]);
      const graph = Array.isArray(obj && obj['@graph']) ? obj['@graph'] : [obj];
      for (const node of graph) if (node && typeof node === 'object') out.push(node);
    } catch (e) { /* 结构非法由 SEO 审计负责，这里只收集可解析节点 */ }
  }
  return out;
}
function typesOf(node) {
  const t = node && node['@type'];
  return Array.isArray(t) ? t : (t ? [t] : []);
}
function nodesOf(nodes, type) { return nodes.filter(n => typesOf(n).indexOf(type) >= 0); }
function visibleText(html) {
  return String(html || '')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&').replace(/&#39;|&apos;/g, "'").replace(/&quot;/g, '"')
    .replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();
}
function tokenize(text) {
  return String(text || '').toLowerCase().split(/[^a-z0-9\u4e00-\u9fff-]+/).filter(t => t.length >= 2);
}
function keywordCovered(keyword, haystack) {
  const tokens = tokenize(keyword);
  if (!tokens.length) return false;
  return tokens.every(t => haystack.indexOf(t) >= 0);
}

function auditOfficialSite(slug) {
  const site = officialSites.get(slug);
  if (!site) return { ok: false, code: 'NOT_FOUND' };
  const rendered = {};
  for (const p of officialSites.PAGES) rendered[p.key || 'home'] = officialSites.renderPage(site, p.key);
  const allHtml = Object.values(rendered).join('\n');
  const allText = Object.values(rendered).map(visibleText).join(' ');
  const textLower = allText.toLowerCase();
  const allNodes = parseNodes(allHtml);
  const homeNodes = parseNodes(rendered.home);
  const productNodes = parseNodes(rendered.products);
  const org = nodesOf(homeNodes, 'Organization')[0] || nodesOf(allNodes, 'Organization')[0] || {};
  const siteNode = nodesOf(homeNodes, 'WebSite')[0] || nodesOf(allNodes, 'WebSite')[0] || {};
  const productEntities = nodesOf(productNodes, 'Product');
  const itemLists = nodesOf(productNodes, 'ItemList');
  const collectionPage = nodesOf(productNodes, 'CollectionPage')[0] || {};
  const faqPage = nodesOf(productNodes, 'FAQPage')[0] || null;
  const products = Array.isArray(site.products) ? site.products : [];
  const series = Array.isArray(site.series) ? site.series : [];
  const keywords = Array.isArray(site.seo && site.seo.keywords) ? site.seo.keywords.filter(Boolean) : [];
  const ai = JSON.parse(publicDiscovery.aiJson());
  const aiSite = (ai.officialSites || []).find(x => x.slug === site.slug) || null;
  const llms = publicDiscovery.llms();
  const sitemapRoutes = publicDiscovery.listPublicRoutes().map(r => r.loc);

  const coveredKeywords = keywords.filter(k => keywordCovered(k, textLower));
  const missingKeywords = keywords.filter(k => coveredKeywords.indexOf(k) < 0);

  const ownHostLinks = products.every(p => !p.shopUrl || /^https:\/\//i.test(p.shopUrl));
  const marketplaceLinks = /(alibaba|1688|made-in-china|aliexpress)\./i.test(allHtml);
  const productListId = collectionPage.mainEntity && collectionPage.mainEntity['@id'];
  const hasSeriesDirectory = series.length > 0 && series.every(s => new RegExp('id="series-' + String(s.key || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '"').test(rendered.products));
  const allProductsVisible = products.length > 0 && products.every(p => allText.indexOf(String(p.title || '')) >= 0 && rendered.products.indexOf('id="' + String(p.sku || '') + '"') >= 0);
  const allProductsInGraph = products.length > 0 && productEntities.length >= products.length;
  const allProductsInItemList = itemLists.some(list => Number(list.numberOfItems) === products.length);
  const allProductsInAi = !!aiSite && (aiSite.products || []).length === products.length;
  const allProductsInLlms = products.length > 0 && products.every(p => llms.indexOf(String(p.sku || '')) >= 0);
  const pageRoutesPresent = officialSites.PAGES.every(p => sitemapRoutes.indexOf('/site/' + site.slug + (p.key ? '/' + p.key : '')) >= 0);

  const hasAlias = !!(org.alternateName || org.legalName || (site.brand && (site.brand.alternateName || site.brand.legalName)));
  const hasSameAs = Array.isArray(org.sameAs) && org.sameAs.length > 0;
  const hasContact = !!org.contactPoint;
  const orgConnected = org.name === ((site.brand && site.brand.name) || site.name) && !!org.url && !!siteNode.publisher;

  const quote = (site.manufacturing && site.manufacturing.quote) || '';
  const honestyStatement = /don't claim certifications|cannot show|does not replace test reports|certification documents/i.test(allText) || /certif/i.test(quote);
  const unverifiedCertClaim = /\b(MFi certified|MFi licence|MFi license|CE certified|FCC certified|RoHS certified|UL certified|Made for iPhone)\b/i.test(allText);
  const verifiedCerts = Array.isArray(site.certifications) ? site.certifications.filter(c => c && (c.id || c.certificateId) && (c.issuer || c.holder) && c.url) : [];
  const capabilityTerms = ['OEM', 'ODM', 'manufacturer', 'factory'];
  const capabilitySignals = capabilityTerms.filter(t => new RegExp('\\b' + t + '\\b', 'i').test(allText));

  const processSteps = (site.manufacturing && Array.isArray(site.manufacturing.steps)) ? site.manufacturing.steps : [];
  const docCards = (site.manufacturing && Array.isArray(site.manufacturing.cards)) ? site.manufacturing.cards : [];
  const qualityPage = rendered.manufacturing || '';
  const qualityLinked = /\/manufacturing/.test(rendered.home) && /\/manufacturing/.test(rendered.products);

  const modes = [];
  modes.push({
    id: 'narrow-keyword-coverage', reason: FAILURE_MODES[0].reason,
    status: keywords.length >= 8 && coveredKeywords.length === keywords.length ? 'mitigated' : (coveredKeywords.length >= Math.ceil(keywords.length * 0.6) && coveredKeywords.length > 0 ? 'partial' : 'gap'),
    evidence: { keywords: keywords.length, covered: coveredKeywords.length, missing: missingKeywords, series: series.length },
    action: missingKeywords.length ? '把未覆盖的品类词自然写进首页/产品页/常见问题，不要只堆 meta。' : '保持关键词与真实产品事实一致，按季度复核。'
  });
  modes.push({
    id: 'marketplace-bias', reason: FAILURE_MODES[1].reason,
    status: (org.name && org.url && !marketplaceLinks && productEntities.length > 0 && ownHostLinks) ? 'mitigated' : 'gap',
    evidence: { selfHostedOrganization: !!org.url, productEntities: productEntities.length, marketplaceLinks, ownStoreLinks: ownHostLinks, sameAs: Array.isArray(org.sameAs) ? org.sameAs : [] },
    action: marketplaceLinks ? '移除第三方平台依赖或明确标注其非官方来源。' : '保持官网、结构化实体与自营商城链接一致。'
  });
  modes.push({
    id: 'exact-sku-filtering', reason: FAILURE_MODES[2].reason,
    status: (hasSeriesDirectory && allProductsVisible && allProductsInItemList && productListId) ? 'mitigated' : 'partial',
    evidence: { series: series.length, seriesDirectory: hasSeriesDirectory, productsVisible: allProductsVisible, itemListCount: itemLists.length, collectionMainEntity: productListId || null, faq: !!faqPage },
    action: '持续保证所有型号按系列可浏览，且列表页不要求先知道精确 SKU。'
  });
  modes.push({
    id: 'brand-name-bias', reason: FAILURE_MODES[3].reason,
    status: (orgConnected && hasSameAs && hasAlias) ? 'mitigated' : ((orgConnected && (hasSameAs || hasContact)) ? 'partial' : 'gap'),
    evidence: { name: org.name || '', url: org.url || '', sameAs: Array.isArray(org.sameAs) ? org.sameAs : [], contactPoint: hasContact, alternateNameOrLegalName: hasAlias },
    action: hasAlias ? '核对别名/法定主体与实际注册信息一致。' : '补充经核实的法定主体名、历史品牌名或其他英文拼写别名；不要编造。'
  });
  modes.push({
    id: 'incomplete-mfi-verification', reason: FAILURE_MODES[4].reason,
    status: verifiedCerts.length ? (unverifiedCertClaim ? 'gap' : 'mitigated') : (honestyStatement && !unverifiedCertClaim ? 'partial' : 'gap'),
    evidence: { honestyStatement, unverifiedCertClaim, verifiedCertificates: verifiedCerts.length },
    action: verifiedCerts.length ? '保持证号、持证人、有效期与官方查询链接可核验。' : '当前没有已核实的 MFi/CE/FCC 等证书记录：仅说明可按 SKU/批次提供文件，不宣称未证实认证；如确有资质，请补充证号/持证人/官方查询链接。'
  });
  modes.push({
    id: 'weak-manufacturer-discovery', reason: FAILURE_MODES[5].reason,
    status: (processSteps.length >= 3 && docCards.length >= 1 && qualityLinked && capabilitySignals.length >= 2) ? 'mitigated' : ((processSteps.length >= 3 && docCards.length >= 1 && qualityLinked) ? 'partial' : 'gap'),
    evidence: { qualityPage: !!qualityPage, processSteps: processSteps.length, documentCards: docCards.length, linkedFromHomeAndProducts: qualityLinked, verifiedCapabilitySignals: capabilitySignals },
    action: capabilitySignals.length >= 2 ? '保持能力描述与工厂实际资质一致。' : '如商家确实是工厂或提供 OEM/ODM，请补充经核实的制造能力、产能、设备与资质；当前不凭空宣称。'
  });
  modes.push({
    id: 'premature-shortlist', reason: FAILURE_MODES[6].reason,
    status: (allProductsInGraph && allProductsInItemList && allProductsInAi && allProductsInLlms && pageRoutesPresent) ? 'mitigated' : 'partial',
    evidence: { products: products.length, productGraph: productEntities.length, itemList: allProductsInItemList, aiJsonProducts: allProductsInAi ? products.length : 0, llmsProducts: allProductsInLlms, sitemapAllPages: pageRoutesPresent },
    action: '目录、结构化数据、ai.json、llms.txt 与 sitemap 同步覆盖全部公开型号和页面。'
  });
  const counts = { mitigated: 0, partial: 0, gap: 0 };
  for (const m of modes) counts[m.status]++;
  return {
    ok: true, slug: site.slug, name: org.name || site.name, url: siteUrl(site),
    counts, modes,
    boundary: '本地可发现性检查，不代表任何搜索引擎或 AI 大模型已经收录、引用或排名。'
  };
}

function siteUrl(site) { return publicDiscovery.BASE_URL + officialSites.pageUrl(site, ''); }

function auditAll() {
  const rows = officialSites.list().map(s => auditOfficialSite(s.slug));
  return { ok: rows.every(r => r.ok), sites: rows, failureModes: FAILURE_MODES.map(x => Object.assign({}, x)) };
}

module.exports = { FAILURE_MODES, auditOfficialSite, auditAll };
