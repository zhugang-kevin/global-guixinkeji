'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const REGISTRY = path.join(ROOT, 'docs', 'dorjea-seo-registry.json');
const PROTOTYPE = path.join(ROOT, 'docs', 'design', 'dorjea-offering');
const REPORTS = path.join(ROOT, 'docs', '_agent_reports');
const checks = [];

function pass(name, detail) { checks.push({ name, status: 'pass', detail: detail || '' }); }
function warn(name, detail) { checks.push({ name, status: 'warn', detail: detail || '' }); }
function fail(name, detail) { checks.push({ name, status: 'fail', detail: detail || '' }); }
function assert(condition, message) { if (!condition) throw new Error(message); }
function check(name, fn, warningOnly) {
  try {
    const detail = fn();
    pass(name, detail || 'ok');
  } catch (error) {
    (warningOnly ? warn : fail)(name, error.message);
  }
}

const files = {
  'index.html': 'page-home',
  'collection.html': 'collection-incense',
  'product.html': 'product-highland-morning-incense',
  'cart.html': 'page-cart',
  'checkout.html': 'page-checkout',
  'blog.html': 'page-journal',
  'blog-post.html': 'article-incense-not-room-spray',
  'faq.html': 'page-faq',
  'support.html': 'page-support',
  'contact.html': 'page-contact',
  'wholesale.html': 'page-wholesale',
  'agency.html': 'page-agency',
  'about.html': 'page-about',
  'policies.html': 'page-policies'
};

function run() {
  checks.length = 0;
  let registry;
  try {
    registry = JSON.parse(fs.readFileSync(REGISTRY, 'utf8'));
    pass('registry parses', 'entries=' + (registry.pages.length + registry.articles.length + registry.collections.length + registry.products.length));
  } catch (error) {
    fail('registry parses', error.message);
    return checks;
  }

  const entries = [...registry.pages, ...registry.articles, ...registry.collections, ...registry.products];
  const byId = new Map(entries.map((e) => [e.id, e]));

  check('registry covers every content type', () => {
    assert(registry.pages.length >= 11, 'pages incomplete');
    assert(registry.articles.length >= 1, 'articles incomplete');
    assert(registry.collections.length >= 8, 'collections incomplete');
    assert(registry.products.length >= 5, 'products incomplete');
    return registry.pages.length + ' pages, ' + registry.articles.length + ' articles, ' + registry.collections.length + ' collections, ' + registry.products.length + ' products';
  });

  check('ids and canonicals are unique', () => {
    const ids = new Set();
    const canonicals = new Set();
    for (const entry of entries) {
      assert(!ids.has(entry.id), 'duplicate id ' + entry.id);
      ids.add(entry.id);
      assert(!canonicals.has(entry.canonical), 'duplicate canonical ' + entry.canonical);
      canonicals.add(entry.canonical);
    }
    return entries.length + ' unique entries';
  });

  check('primary keywords are unique for indexable content', () => {
    const map = new Map();
    for (const entry of entries) {
      if (!entry.indexable) continue;
      const key = String(entry.primaryKeyword || '').trim().toLowerCase();
      assert(key, entry.id + ' missing primary keyword');
      assert(!map.has(key), 'duplicate primary keyword ' + key + ' in ' + map.get(key) + ' and ' + entry.id);
      map.set(key, entry.id);
    }
    return map.size + ' indexable primary keywords';
  });

  check('all entries have SEO/AEO/GEO fields', () => {
    const required = ['title', 'description', 'h1', 'primaryKeyword', 'secondaryKeywords', 'searchIntent', 'buyerProblem', 'aieoSummary', 'answerBlocks', 'faq', 'schemaTypes', 'internalLinks'];
    for (const entry of entries) {
      for (const field of required) assert(entry[field] !== undefined, entry.id + ' missing ' + field);
      assert(entry.description.length >= 40, entry.id + ' description too short');
      assert(entry.title.length >= 10 && entry.title.length <= 80, entry.id + ' title length');
      assert(Array.isArray(entry.answerBlocks) && entry.answerBlocks.length > 0, entry.id + ' no answer blocks');
      for (const block of entry.answerBlocks) {
        assert(block.question && block.answer, entry.id + ' answer block incomplete');
        assert(Array.isArray(block.sourceFields) && block.sourceFields.length > 0, entry.id + ' answer block lacks sourceFields');
      }
    }
    return 'all SEO/AEO fields present';
  });

  check('schema plan matches content type', () => {
    for (const entry of entries) {
      const types = entry.schemaTypes;
      assert(Array.isArray(types), entry.id + ' schemaTypes not array');
      if (entry.contentType === 'product') {
        assert(types.includes('Product'), entry.id + ' product schema missing');
        assert(!types.includes('Offer') && entry.offer === false, entry.id + ' product must not claim offers');
        assert(entry.taxonomyId && entry.taxonomyName, entry.id + ' taxonomy missing');
      }
      if (entry.contentType === 'collection') assert(types.includes('CollectionPage'), entry.id + ' collection schema missing');
      if (entry.contentType === 'article') assert(types.includes('BlogPosting'), entry.id + ' article schema missing');
      if (entry.id === 'page-home') for (const t of ['Organization', 'WebSite', 'FAQPage']) assert(types.includes(t), 'home missing ' + t);
      if (entry.id === 'page-faq') assert(types.includes('FAQPage'), 'FAQ schema missing');
      if (['page-wholesale', 'page-agency'].includes(entry.id)) assert(types.includes('Service'), entry.id + ' Service schema missing');
      if (entry.id === 'page-about') assert(types.includes('AboutPage'), 'AboutPage missing');
      if (entry.id === 'page-contact') assert(types.includes('ContactPage'), 'ContactPage missing');
      if (['page-cart', 'page-checkout'].includes(entry.id)) assert(types.length === 0, entry.id + ' should not have schema');
    }
    return 'schema plan consistent';
  });

  check('no fake reviews/ratings or D8 content', () => {
    const txt = JSON.stringify(registry);
    assert(!/aggregateRating|reviewCount|ratingValue/i.test(txt), 'review/rating data in registry');
    assert(!/d8[-_ ]/i.test(txt), 'D8 content in registry');
    return 'no fake social proof';
  });

  for (const [file, id] of Object.entries(files)) {
    const entry = byId.get(id);
    const full = path.join(PROTOTYPE, file);
    check(file + ' canonical/robots/schema', () => {
      assert(entry, 'missing registry entry ' + id);
      assert(fs.existsSync(full), 'missing file');
      const html = fs.readFileSync(full, 'utf8');
      assert(html.includes('<link rel="canonical" href="' + entry.canonical + '">'), 'canonical mismatch');
      if (entry.indexable) assert(/<meta name="robots" content="index,follow">/.test(html), 'indexable robots missing');
      else assert(/<meta name="robots" content="noindex/.test(html), 'noindex robots missing');
      const scripts = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map((m) => m[1]);
      if (!entry.schemaTypes.length) {
        assert(scripts.length === 0, 'no schema expected');
        return 'noindex, no schema';
      }
      assert(scripts.length === 1, 'expected exactly one JSON-LD graph, got ' + scripts.length);
      let json;
      try { json = JSON.parse(scripts[0]); } catch (error) { throw new Error('invalid JSON-LD: ' + error.message); }
      const graph = Array.isArray(json['@graph']) ? json['@graph'] : [json];
      const types = graph.map((node) => node['@type']).filter(Boolean);
      const ids = graph.map((node) => node['@id']).filter(Boolean);
      assert(new Set(ids).size === ids.length, 'duplicate @id in page graph');
      assert(types.includes('Organization'), 'Organization missing');
      assert(types.includes('WebSite'), 'WebSite missing');
      assert(types.filter((t) => t === 'Organization').length === 1, 'duplicate Organization');
      assert(types.filter((t) => t === 'WebSite').length === 1, 'duplicate WebSite');
      for (const type of entry.schemaTypes) {
        if (type === 'Organization' || type === 'WebSite' || type === 'BreadcrumbList') continue;
        assert(types.includes(type), 'schema type missing: ' + type);
      }
      if (entry.schemaTypes.includes('FAQPage')) {
        const faq = graph.find((node) => node['@type'] === 'FAQPage');
        assert(faq && Array.isArray(faq.mainEntity), 'FAQPage entities missing');
        assert(faq.mainEntity.length === entry.faq.length, 'FAQPage count mismatch: ' + faq.mainEntity.length + ' vs ' + entry.faq.length);
      }
      if (entry.contentType === 'product') {
        const product = graph.find((node) => node['@type'] === 'Product');
        assert(product, 'Product missing');
        assert(!product.offers, 'Product must not include offers');
        assert(product.category, 'Product category missing');
      }
      if (entry.contentType === 'collection') {
        assert(types.includes('CollectionPage'), 'CollectionPage missing');
      }
      if (entry.contentType === 'article') {
        const article = graph.find((node) => node['@type'] === 'BlogPosting');
        assert(article && article.headline, 'BlogPosting headline missing');
      }
      if (['page-wholesale', 'page-agency'].includes(entry.id)) {
        const service = graph.find((node) => node['@type'] === 'Service');
        assert(service && service.provider, 'Service provider missing');
      }
      return 'JSON-LD valid; types=' + [...new Set(types)].join(',');
    });
  }

  check('all pages have title, meta description and H1', () => {
    for (const [file] of Object.entries(files)) {
      const html = fs.readFileSync(path.join(PROTOTYPE, file), 'utf8');
      assert(/<title>[^<]+<\/title>/.test(html), file + ' missing title');
      assert(/<meta name="description" content="[^"]+">/.test(html), file + ' missing meta description');
      assert(/<h1[\s>]/.test(html), file + ' missing H1');
    }
    return 'titles/meta/H1 present on all ' + Object.keys(files).length + ' pages';
  });

  check('llms/ai discovery lists every canonical', () => {
    const llms = fs.readFileSync(path.join(ROOT, 'docs', 'dorjea-llms.txt'), 'utf8');
    const ai = JSON.parse(fs.readFileSync(path.join(ROOT, 'docs', 'dorjea-ai.json'), 'utf8'));
    for (const entry of entries) {
      if (entry.id === 'page-cart' || entry.id === 'page-checkout') continue;
      assert(llms.includes(entry.canonical) || llms.includes(entry.url), 'llms missing ' + entry.canonical);
    }
    assert(Array.isArray(ai.products) && ai.products.length >= 5, 'ai.json products incomplete');
    assert(Array.isArray(ai.collections) && ai.collections.length >= 8, 'ai.json collections incomplete');
    assert(Array.isArray(ai.pages) && ai.pages.length >= 9, 'ai.json pages incomplete');
    return 'llms/ai discovery coverage';
  });

  const summary = {
    pass: checks.filter((c) => c.status === 'pass').length,
    warn: checks.filter((c) => c.status === 'warn').length,
    fail: checks.filter((c) => c.status === 'fail').length
  };
  fs.mkdirSync(REPORTS, { recursive: true });
  fs.writeFileSync(path.join(REPORTS, 'dorjea-seo-audit-latest.json'), JSON.stringify({ generatedAt: new Date().toISOString(), summary, checks }, null, 2));
  return checks;
}

if (require.main === module) {
  const result = run();
  const summary = {
    pass: result.filter((c) => c.status === 'pass').length,
    warn: result.filter((c) => c.status === 'warn').length,
    fail: result.filter((c) => c.status === 'fail').length
  };
  for (const c of result) console.log(c.status.toUpperCase() + ' ' + c.name + (c.detail ? ' — ' + c.detail : ''));
  console.log('SEO audit: ' + summary.pass + ' pass / ' + summary.warn + ' warn / ' + summary.fail + ' fail');
  process.exitCode = summary.fail ? 1 : 0;
}

module.exports = { run };
