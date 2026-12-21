'use strict';
/* 公开发现入口：robots.txt / sitemap.xml / llms.txt / ai.json（仅列出真实可访问的公开页面）。 */
const landingPages = require('./landing-pages');
const officialSites = require('./official-sites');

const BASE_URL = 'https://global.guixinkeji.cn';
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
  for (const bot of AI_CRAWLERS) lines.push('User-agent: ' + bot, 'Allow: /', '');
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
  return {
    slug: s.slug, name, url: BASE_URL + '/site/' + s.slug,
    description: String(s.summary || (full.seo && full.seo.description) || '').trim(),
    industry: full.industry || s.industry || '',
    keywords,
    sameAs: absAsset(br.shopUrl) ? [absAsset(br.shopUrl)] : [],
    pages: officialSites.PAGES.map(p => ({
      key: p.key, label: (full.pageLabels || {})[p.key] || p.label,
      url: BASE_URL + '/site/' + s.slug + (p.key ? '/' + p.key : '')
    })),
    series, products
  };
}

function llms() {
  const lines = [
    '# Guixin Global Commerce Platform',
    '',
    '> Guixin Technology (上饶规芯科技) is a service provider and platform operator for cross-border independent stores, focused on Shopify. Third-party merchants are tenants of the platform, not owned by Guixin.',
    '',
    '## Operator',
    '- Legal entity: Jiangxi Guixin AI Technology Limited Company (上饶规芯科技).',
    '- Role: third-party service platform for Shopify independent stores. Merchants remain the owners of their stores, products, collections, blogs and customer data.',
    '- Official domains: ' + BASE_URL + ' (platform), https://guixinkeji.cn (company information).',
    '',
    '## Core public pages',
    '- [' + 'Global E-commerce Growth System' + '](' + BASE_URL + '/growth-system): Public blueprint covering six growth centers, app stack, content operations, AI workflows, metrics, 90-day plan and a 30-day revenue mission calculator.',
    '- [' + 'Landing Page Template Library' + '](' + BASE_URL + '/lp): Multi-industry landing page templates with SSR, structured data and enquiry forms.',
    '- [' + 'Guixin Connector legal and support pages' + '](' + BASE_URL + '/privacy): Privacy Policy (' + BASE_URL + '/privacy), Terms of Service (' + BASE_URL + '/terms) and Support (' + BASE_URL + '/support) for the Shopify app Guixin Connector.',
    ''
  ];
  const sites = officialSites.list();
  if (sites.length) {
    lines.push('## Official website templates');
    for (const s of sites) {
      const rec = officialSiteRecord(s);
      const desc = String(rec.description || rec.industry || 'Brand official website template').replace(/[.\s]+$/, '');
      lines.push('- [' + rec.name + '](' + rec.url + '): ' + desc + '.');
      if (rec.keywords.length) lines.push('  - Keywords: ' + rec.keywords.join(', ') + '.');
      if (rec.series.length) lines.push('  - Product series: ' + rec.series.map(x => x.name + ' (' + x.url + ')').join('; ') + '.');
      if (rec.products.length) lines.push('  - Product models (' + rec.products.length + '): ' + rec.products.map(p => p.name + ' [' + p.sku + '] — ' + p.url).join('; ') + '.');
      lines.push('  - Site pages: ' + rec.pages.map(p => p.label + ' (' + p.url + ')').join('; ') + '.');
    }
    lines.push('');
  }
  return lines.join('\n');
}

function aiJson() {
  return JSON.stringify({
    schemaVersion: 1,
    name: 'Guixin Global Commerce Platform',
    operator: '上饶规芯科技 (Guixin Technology)',
    url: BASE_URL,
    description: 'Multi-tenant cross-border commerce platform focused on Shopify independent stores. Third-party merchants are tenants, not owned by Guixin.',
    languages: ['ar', 'zh-CN', 'en', 'fr', 'ru', 'es'],
    operatorLegalName: 'Jiangxi Guixin AI Technology Limited Company',
    role: 'Third-party service platform for Shopify independent stores; merchants own their store, product, collection and blog data.',
    aiCrawlerAllowlist: AI_CRAWLERS,
    pages: listPublicRoutes().map(r => ({
      url: urlOf(r.loc),
      changefreq: r.changefreq,
      priority: r.priority
    })),
    officialSites: officialSites.list().map(officialSiteRecord),
    support: BASE_URL + '/support',
    privacy: BASE_URL + '/privacy',
    terms: BASE_URL + '/terms',
    updated: '2026-12-21'
  }, null, 2) + '\n';
}

module.exports = { BASE_URL, AI_CRAWLERS, listPublicRoutes, robots, sitemap, llms, aiJson };
