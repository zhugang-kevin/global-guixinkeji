'use strict';
/* 公开发现入口：robots.txt / sitemap.xml / llms.txt / ai.txt / ai.json（仅列出真实可访问的公开页面）。 */
const landingPages = require('./landing-pages');
const officialSites = require('./official-sites');

const BASE_URL = 'https://global.guixinkeji.cn';
const OPERATOR_LEGAL_NAME = '江西规芯智能科技有限公司';
const OPERATOR_LEGAL_NAME_EN = 'Jiangxi Guixin Intelligent Technology Co., Ltd.';
const SUPPORT_EMAIL = 'zhugang.kevin@gmail.com';
const AI_CRAWLERS = ['GPTBot', 'OAI-SearchBot', 'ChatGPT-User', 'ClaudeBot', 'Claude-SearchBot', 'Claude-User', 'PerplexityBot', 'Perplexity-User', 'Googlebot', 'Google-Extended', 'Bingbot', 'Applebot', 'Applebot-Extended', 'CCBot', 'meta-externalagent', 'cohere-ai', 'YouBot'];

function urlOf(route) {
  return BASE_URL + (route === '/' ? '/' : route);
}

function listPublicRoutes() {
  const routes = [
    { loc: '/', changefreq: 'weekly', priority: '1.0' },
    { loc: '/growth-system', changefreq: 'weekly', priority: '0.9' },
    { loc: '/lp', changefreq: 'weekly', priority: '0.8' },
    { loc: '/site', changefreq: 'weekly', priority: '0.7' }
  ];
  for (const t of landingPages.list()) {
    if (t && /^[a-z0-9][a-z0-9-]*$/.test(String(t.slug || ''))) {
      routes.push({ loc: '/lp/' + t.slug, changefreq: 'monthly', priority: '0.7' });
    }
  }
  for (const s of officialSites.list()) {
    if (!s || !/^[a-z0-9][a-z0-9-]*$/.test(String(s.slug || ''))) continue;
    for (const page of officialSites.PAGES) {
      const key = String(page.key || '');
      routes.push({
        loc: '/site/' + s.slug + (key ? '/' + key : ''),
        changefreq: key === '' ? 'weekly' : 'monthly',
        priority: key === '' ? '0.8' : '0.6'
      });
    }
  }
  for (const page of ['privacy', 'terms', 'support']) {
    routes.push({ loc: '/' + page, changefreq: 'yearly', priority: '0.4' });
  }
  const seen = new Set();
  return routes.filter(r => !seen.has(r.loc) && seen.add(r.loc));
}

function xmlEsc(v) {
  return String(v == null ? '' : v)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&apos;');
}

function robots() {
  const lines = ['User-agent: *', 'Allow: /', 'Disallow: /api/', ''];
  for (const bot of AI_CRAWLERS) lines.push('User-agent: ' + bot, 'Allow: /', 'Disallow: /api/', '');
  lines.push('Sitemap: ' + BASE_URL + '/sitemap.xml', '');
  return lines.join('\n');
}

function sitemap() {
  const rows = listPublicRoutes().map(r => [
    '  <url>',
    '    <loc>' + xmlEsc(urlOf(r.loc)) + '</loc>',
    '    <changefreq>' + xmlEsc(r.changefreq) + '</changefreq>',
    '    <priority>' + xmlEsc(r.priority) + '</priority>',
    '  </url>'
  ].join('\n'));
  return '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' + rows.join('\n') + '\n</urlset>\n';
}

function absAsset(v) {
  const s = String(v == null ? '' : v).trim();
  if (/^https:\/\//i.test(s)) return s;
  if (/^\/[^/]/.test(s)) return BASE_URL + s;
  return '';
}

function officialSiteRecord(s) {
  const full = officialSites.get(s.slug) || {};
  const br = full.brand || {};
  const name = br.name || full.name || s.name || s.slug;
  const keywords = Array.isArray(full.seo && full.seo.keywords) ? full.seo.keywords.filter(Boolean) : [];
  const series = (Array.isArray(full.series) ? full.series : []).map(x => ({
    key: x.key || '', name: x.title || '', description: x.desc || '',
    url: BASE_URL + '/site/' + s.slug + '/products#series-' + encodeURIComponent(String(x.key || ''))
  }));
  const products = (Array.isArray(full.products) ? full.products : []).map(p => ({
    sku: p.sku || '', name: p.title || '', description: p.desc || '', spec: p.spec || '',
    series: p.series || '', category: p.category || full.industry || '',
    url: absAsset(p.shopUrl) || (BASE_URL + '/site/' + s.slug + '/products#' + encodeURIComponent(String(p.sku || ''))),
    image: absAsset(p.image),
    keywords: [p.title, p.series, p.spec].filter(Boolean).join(', ')
  }));
  const sameAs = [];
  for (const u of [br.shopUrl].concat(Array.isArray(br.sameAs) ? br.sameAs : [br.sameAs])) {
    const abs = absAsset(u);
    if (abs && sameAs.indexOf(abs) < 0) sameAs.push(abs);
  }
  return {
    slug: s.slug, name, url: BASE_URL + '/site/' + s.slug,
    description: String(s.summary || (full.seo && full.seo.description) || '').trim(),
    industry: full.industry || s.industry || '',
    keywords,
    sameAs,
    ...(br.legalName ? { legalName: String(br.legalName) } : {}),
    ...(br.alternateName ? { alternateName: Array.isArray(br.alternateName) ? br.alternateName : [String(br.alternateName)] } : {}),
    pages: officialSites.PAGES.map(p => ({
      key: p.key, label: (full.pageLabels || {})[p.key] || p.label,
      url: BASE_URL + '/site/' + s.slug + (p.key ? '/' + p.key : '')
    })),
    series, products
  };
}

function routeInfo(route) {
  const loc = String(route || '/');
  if (loc === '/') return { title: 'Guixin Global Commerce Platform', description: 'Platform home for cross-border commerce services, merchant workspaces and platform information.' };
  if (loc === '/growth-system') return { title: 'Global E-commerce Growth System', description: 'Public blueprint covering six growth centers, app stack, content operations, AI workflows, metrics, 90-day plan and a 30-day revenue mission calculator.' };
  if (loc === '/lp') return { title: 'Landing Page Template Library', description: 'Multi-industry landing page templates with server-side rendering, structured data and enquiry forms.' };
  if (loc === '/site') return { title: 'Brand Official Website Template Library', description: 'Multi-page brand official website templates connected to merchant Shopify stores.' };
  const lp = loc.match(/^\/lp\/([a-z0-9][a-z0-9-]*)$/);
  if (lp) {
    const t = landingPages.get(lp[1]) || landingPages.list().find(x => x.slug === lp[1]) || {};
    return { title: (t.name || lp[1]) + ' Landing Page Template', description: String(t.summary || t.industry || 'Industry landing page template.').replace(/\s+/g, ' ').trim() };
  }
  const siteMatch = loc.match(/^\/site\/([a-z0-9][a-z0-9-]*)(?:\/([a-z0-9-]+))?$/);
  if (siteMatch) {
    const site = officialSites.get(siteMatch[1]) || {};
    const pageKey = siteMatch[2] || '';
    const br = site.brand || {};
    const labelMap = site.pageLabels || {};
    const pageDef = officialSites.PAGES.find(p => p.key === pageKey);
    const label = labelMap[pageKey] || (pageDef && pageDef.label) || (pageKey || 'Home');
    const name = br.name || site.name || siteMatch[1];
    let desc = (site.seo && site.seo.description) || '';
    if (pageKey === 'products') desc = site.productsSeo || desc;
    else if (pageKey === 'manufacturing') desc = (site.manufacturing && (site.manufacturing.seo || site.manufacturing.subtitle)) || desc;
    else if (pageKey === 'scenarios') desc = site.scenariosIntro || desc;
    else if (pageKey === 'news') desc = 'Phone data cable buying guides and industry notes.';
    else if (pageKey === 'contact') desc = (site.contact && site.contact.subtitle) || desc;
    return { title: name + ' — ' + label, description: String(desc || '').replace(/\s+/g, ' ').trim() };
  }
  if (loc === '/privacy') return { title: 'Privacy Policy — Guixin Connector', description: 'Privacy Policy for the Guixin Connector Shopify app and platform support pages.' };
  if (loc === '/terms') return { title: 'Terms of Service — Guixin Connector', description: 'Terms of Service for the Guixin Connector Shopify app.' };
  if (loc === '/support') return { title: 'Support — Guixin Connector', description: 'Support, contact and common questions for the Guixin Connector Shopify app.' };
  return { title: loc, description: 'Public page.' };
}

function mdText(v) { return String(v == null ? '' : v).replace(/[\[\]]/g, ' ').replace(/\s+/g, ' ').trim(); }

function llms() {
  const lines = [
    '# Guixin Global Commerce Platform',
    '',
    '> Guixin Technology (上饶规芯科技) is a service provider and platform operator for cross-border independent stores, focused on Shopify. Third-party merchants are tenants of the platform, not owned by Guixin.',
    '',
    '## Operator',
    '- Legal entity: 江西规芯智能科技有限公司 (Jiangxi Guixin Intelligent Technology Co., Ltd.).',
    '- Role: third-party platform and technology service provider for Shopify independent stores. Merchants remain the owners of their stores, products, collections, blogs and customer data.',
    '- Role boundary: the platform does not own goods, sign trade contracts, act as import/export consignee, customs broker, customs declarant or cross-border e-commerce marketplace operator; it only provides authorized integration, document preparation, data transfer and receipt retention.',
    '- 9610 fulfillment paths: small parcels may go directly through a qualified logistics company, or through a foreign trade / export-agent company; the qualified party handles customs declaration while the platform only prepares documents and integrates systems under merchant authorization.',
    '- Official domains: [global.guixinkeji.cn](' + BASE_URL + '/) (platform), [guixinkeji.cn](https://guixinkeji.cn) (company information).',
    '- Support email: ' + SUPPORT_EMAIL + '.',
    '',
    '## Public pages',
    ''
  ];
  for (const r of listPublicRoutes()) {
    const info = routeInfo(r.loc);
    lines.push('- [' + mdText(info.title) + '](' + urlOf(r.loc) + '): ' + mdText(info.description));
  }
  lines.push('');
  const sites = officialSites.list();
  if (sites.length) {
    lines.push('## Official website templates', '');
    for (const s of sites) {
      const rec = officialSiteRecord(s);
      const desc = String(rec.description || rec.industry || 'Brand official website template').replace(/[.\s]+$/, '');
      lines.push('- [' + mdText(rec.name) + '](' + rec.url + '): ' + mdText(desc) + '.');
      if (rec.legalName || rec.alternateName) {
        lines.push('  - Verified names: ' + [rec.legalName].concat(rec.alternateName || []).filter(Boolean).map(mdText).join('; ') + '.');
      }
      if (rec.keywords.length) lines.push('  - Keywords: ' + rec.keywords.map(mdText).join(', ') + '.');
      if (rec.series.length) lines.push('  - Product series: ' + rec.series.map(x => '[' + mdText(x.name) + '](' + x.url + ')').join('; ') + '.');
      if (rec.products.length) lines.push('  - Product models (' + rec.products.length + '): ' + rec.products.map(p => '[' + mdText(p.name) + '](' + p.url + ') (SKU: ' + mdText(p.sku) + ')').join('; ') + '.');
      lines.push('  - Site pages: ' + rec.pages.map(p => '[' + mdText(p.label) + '](' + p.url + ')').join('; ') + '.');
    }
    lines.push('');
  }
  return lines.join('\n');
}

function aiTxt() {
  const lines = [
    '# Guixin Global Commerce Platform — AI and Search Discovery',
    '',
    'Operator: 江西规芯智能科技有限公司 (Jiangxi Guixin Intelligent Technology Co., Ltd.)',
    'Support email: ' + SUPPORT_EMAIL,
    'Canonical URL: ' + BASE_URL + '/',
    'Official company domain: https://guixinkeji.cn/',
    '',
    '## Discovery files',
    '- LLM guide: [llms.txt](' + BASE_URL + '/llms.txt)',
    '- Structured entity manifest: [ai.json](' + BASE_URL + '/ai.json)',
    '- Sitemap: [sitemap.xml](' + BASE_URL + '/sitemap.xml)',
    '- Crawl policy: [robots.txt](' + BASE_URL + '/robots.txt)',
    '',
    '## Crawl and index policy',
    '- Public HTML pages, product and collection information may be crawled and indexed for search and answer discovery.',
    '- API endpoints under /api/ are not public content and are disallowed in robots.txt.',
    '- The crawler allowlist is listed explicitly in robots.txt; access does not guarantee inclusion, ranking or citation by any AI platform.',
    '',
    '## Entity boundaries',
    '- Guixin is a third-party platform and technology service provider; merchant tenants own their stores, products, collections, blogs and customer data.',
    '- Product facts, prices and merchant identity remain owned by the relevant merchant.',
    '- The platform does not act as merchant, goods owner, import/export consignee, customs broker, customs declarant or cross-border e-commerce marketplace operator.',
    '- Small parcels may go through a qualified logistics company (direct) or a foreign trade / export-agent company; the qualified party completes customs declaration, while the platform only provides authorized integration, document preparation, data transfer and receipt retention.',
    '- No MFi, CE, FCC or factory/OEM/ODM claim is made unless verified evidence is published for the relevant merchant or product.',
    ''
  ];
  return lines.join('\n');
}

function aiJson() {
  return JSON.stringify({
    schemaVersion: 1,
    name: 'Guixin Global Commerce Platform',
    operator: '上饶规芯科技 (Guixin Technology)',
    operatorLegalNameZh: OPERATOR_LEGAL_NAME,
    operatorLegalNameEn: OPERATOR_LEGAL_NAME_EN,
    operatorAlternateName: ['上饶规芯科技', 'Guixin Technology', OPERATOR_LEGAL_NAME, OPERATOR_LEGAL_NAME_EN],
    supportEmail: SUPPORT_EMAIL,
    url: BASE_URL,
    officialDomains: [BASE_URL, 'https://guixinkeji.cn'],
    description: 'Multi-tenant cross-border commerce platform focused on Shopify independent stores. Third-party merchants are tenants, not owned by Guixin.',
    languages: ['ar', 'zh-CN', 'en', 'fr', 'ru', 'es'],
    operatorLegalName: OPERATOR_LEGAL_NAME + ' (' + OPERATOR_LEGAL_NAME_EN + ')',
    role: 'Third-party platform and technology service provider for Shopify independent stores; merchants own their store, product, collection and blog data; the platform does not act as merchant, consignee, customs broker, customs declarant or cross-border e-commerce marketplace operator.',
    platformRole: {
      model: 'third-party platform / technology service provider',
      isMerchant: false,
      ownsGoods: false,
      isImportExportConsignee: false,
      isCustomsBroker: false,
      isCustomsDeclarant: false,
      isCrossBorderEcommercePlatformOperator: false,
      authorizedIntegrationOnly: true,
      fulfillmentPaths: ['logistics_direct', 'foreign_trade_agent']
    },
    knowsAbout: ['Shopify independent stores', 'cross-border e-commerce', 'product content operations', 'search and AI visibility', 'logistics', 'payment and settlement', 'China 9610 export document preparation and authorized integration'],
    aiCrawlerAllowlist: AI_CRAWLERS,
    pages: listPublicRoutes().map(r => ({
      url: urlOf(r.loc),
      changefreq: r.changefreq,
      priority: r.priority
    })),
    officialSites: officialSites.list().map(officialSiteRecord),
    llms: BASE_URL + '/llms.txt',
    aiTxt: BASE_URL + '/ai.txt',
    support: BASE_URL + '/support',
    privacy: BASE_URL + '/privacy',
    terms: BASE_URL + '/terms',
    updated: '2026-12-22'
  }, null, 2) + '\n';
}

module.exports = { BASE_URL, OPERATOR_LEGAL_NAME, OPERATOR_LEGAL_NAME_EN, SUPPORT_EMAIL, AI_CRAWLERS, listPublicRoutes, robots, sitemap, llms, aiTxt, aiJson };
