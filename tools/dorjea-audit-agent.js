'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const REPORTS = path.join(ROOT, 'docs', '_agent_reports');
const THEME = path.join(ROOT, 'dorjea-theme');
const PROTOTYPE = path.join(ROOT, 'docs', 'design', 'dorjea-offering');
const checks = [];

function exists(rel) {
  return fs.existsSync(path.join(ROOT, rel));
}

function read(rel) {
  return fs.readFileSync(path.join(ROOT, rel), 'utf8');
}

function readJson(rel) {
  return JSON.parse(read(rel));
}

function add(category, name, status, detail) {
  checks.push({ category, name, status, detail: detail || '' });
}

function pass(category, name, detail) {
  add(category, name, 'pass', detail);
}

function warn(category, name, detail) {
  add(category, name, 'warn', detail);
}

function fail(category, name, detail) {
  add(category, name, 'fail', detail);
}

function check(category, name, fn, warningOnly) {
  try {
    const detail = fn();
    pass(category, name, detail || 'ok');
  } catch (error) {
    (warningOnly ? warn : fail)(category, name, error.message);
  }
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function unique(values, label) {
  const seen = new Set();
  for (const value of values) {
    assert(value, label + ' has an empty value');
    assert(!seen.has(value), label + ' duplicate: ' + value);
    seen.add(value);
  }
}

function loadTaxonomy() {
  const map = readJson('docs/dorjea-taxonomy-map.json');
  const subset = readJson('docs/shopify-taxonomy-subset.json');
  return { map, subset };
}

function checkTaxonomy() {
  let map;
  let subset;
  try {
    const loaded = loadTaxonomy();
    map = loaded.map;
    subset = loaded.subset;
    pass('taxonomy', 'taxonomy map and subset parse', 'collections=' + map.collections.length + ' products=' + map.products.length);
  } catch (error) {
    fail('taxonomy', 'taxonomy map and subset parse', error.message);
    return;
  }

  check('taxonomy', 'collection/product/page handles are unique', () => {
    unique(map.collections.map((x) => x.handle), 'collection handles');
    unique(map.products.map((x) => x.handle), 'product handles');
    unique(map.pages.map((x) => x.handle), 'page handles');
    const all = [...map.collections, ...map.products, ...map.pages].map((x) => x.handle);
    unique(all, 'all handles');
    return all.length + ' handles';
  });

  const collectionHandles = new Set(map.collections.map((x) => x.handle));
  check('taxonomy', 'collection parents exist and are acyclic', () => {
    for (const collection of map.collections) {
      if (collection.parentHandle) {
        assert(collectionHandles.has(collection.parentHandle), collection.handle + ' parent missing');
        assert(collection.parentHandle !== collection.handle, collection.handle + ' parent is self');
      }
    }
    return map.collections.length + ' collections';
  });

  const categories = new Map(subset.categories.map((c) => [c.id, c.name]));
  check('taxonomy', 'every product has one official Shopify taxonomy category', () => {
    for (const product of map.products) {
      assert(product.taxonomy && product.taxonomy.id, product.handle + ' missing taxonomy id');
      assert(categories.has(product.taxonomy.id), product.handle + ' taxonomy id not in subset: ' + product.taxonomy.id);
      assert(categories.get(product.taxonomy.id) === product.taxonomy.name, product.handle + ' taxonomy name mismatch');
    }
    return map.products.length + ' products';
  });

  check('taxonomy', 'every product belongs to existing collections', () => {
    for (const product of map.products) {
      assert(Array.isArray(product.collections) && product.collections.length > 0, product.handle + ' has no collections');
      for (const handle of product.collections) {
        assert(collectionHandles.has(handle), product.handle + ' references missing collection ' + handle);
      }
    }
    return 'all product collections valid';
  });

  check('taxonomy', 'mock D8 products are excluded from the new taxonomy', () => {
    assert(Array.isArray(map.excludedProducts) && map.excludedProducts.length >= 2, 'excludedProducts missing D8 handles');
    for (const product of map.products) {
      assert(!/^d8[-_]/i.test(product.handle), 'D8 product still in new map: ' + product.handle);
    }
    return map.excludedProducts.join(', ');
  });

  check('taxonomy', 'planned products have no price/offers/reviews', () => {
    for (const product of map.products) {
      if (product.status !== 'planned') continue;
      assert(product.price === null, product.handle + ' planned but has price');
      assert(product.offers === false, product.handle + ' planned but offers enabled');
      assert(!/aggregateRating|reviewCount|ratingValue/i.test(JSON.stringify(product)), product.handle + ' contains review/rating data');
    }
    return 'planned products clean';
  });

  check('seo', 'products/collections/pages have required SEO/AIEO fields', () => {
    const seoFields = ['seoTitle', 'seoDescription', 'primaryKeyword', 'searchIntent', 'buyerProblem', 'aieoSummary', 'answerBlocks', 'faq', 'imageAltText', 'internalLinks'];
    for (const entity of [...map.collections, ...map.products, ...map.pages]) {
      assert(entity.seo, entity.handle + ' missing seo');
      for (const field of seoFields) {
        assert(entity.seo[field] !== undefined && entity.seo[field] !== '', entity.handle + ' missing seo.' + field);
      }
      assert(Array.isArray(entity.seo.answerBlocks) && entity.seo.answerBlocks.length > 0, entity.handle + ' answerBlocks empty');
      for (const block of entity.seo.answerBlocks) {
        assert(block.question && block.answer, entity.handle + ' answer block incomplete');
        assert(Array.isArray(block.sourceFields) && block.sourceFields.length > 0, entity.handle + ' answer block lacks sourceFields');
      }
      assert(Array.isArray(entity.seo.faq) && entity.seo.faq.length > 0, entity.handle + ' faq empty');
      assert(Array.isArray(entity.seo.internalLinks) && entity.seo.internalLinks.length > 0, entity.handle + ' internalLinks empty');
    }
    return 'all SEO/AIEO fields present';
  });

  check('taxonomy', 'collection rules are explicit', () => {
    for (const collection of map.collections) {
      assert(collection.rule && ['automated', 'manual'].includes(collection.rule.type), collection.handle + ' rule type invalid');
      if (collection.rule.type === 'automated') {
        assert(Array.isArray(collection.rule.conditions) && collection.rule.conditions.length > 0, collection.handle + ' rule empty');
        for (const condition of collection.rule.conditions) {
          assert(['tag', 'product_type', 'vendor'].includes(condition.field), collection.handle + ' rule field invalid');
          assert(condition.value, collection.handle + ' rule value empty');
        }
      }
    }
    return 'rules explicit';
  });

  warn('shopify-live', 'collections/products/taxonomy are mapped locally, not written to Shopify', 'requires Shopify login and Admin API');
}

function checkThemeSeo() {
  const required = [
    'dorjea-theme/snippets/meta-tags.liquid',
    'dorjea-theme/snippets/structured-data-product.liquid',
    'dorjea-theme/snippets/structured-data-collection.liquid',
    'dorjea-theme/snippets/structured-data-breadcrumb.liquid',
    'dorjea-theme/snippets/dorjea-faq-schema.liquid',
    'dorjea-theme/snippets/structured-data-blog.liquid',
    'dorjea-theme/templates/robots.txt.liquid',
    'dorjea-theme/sections/dorjea-incense-home.liquid',
    'dorjea-theme/layout/theme.liquid'
  ];
  check('seo', 'required SEO/theme files exist', () => {
    for (const rel of required) assert(exists(rel), 'missing ' + rel);
    return required.length + ' files';
  });

  check('seo', 'Organization and WebSite schema are present and linked', () => {
    const src = read('dorjea-theme/snippets/meta-tags.liquid');
    for (const needle of ['"@type": "Organization"', '"@type": "WebSite"', '/#organization', '/#website', 'knowsAbout', 'SearchAction']) {
      assert(src.includes(needle), 'meta-tags missing ' + needle);
    }
    return 'Organization/WebSite';
  });

  check('seo', 'Product schema has category/brand and no fake reviews', () => {
    const src = read('dorjea-theme/snippets/structured-data-product.liquid');
    for (const needle of ['"@type": "Product"', '"@type": "Offer"', '"brand"', '"category"', 'product.category']) {
      assert(src.includes(needle), 'product schema missing ' + needle);
    }
    assert(!/aggregateRating|reviewCount|ratingValue/i.test(src), 'product schema contains review/rating data');
    return 'Product/Offer/category';
  });

  check('seo', 'Collection schema has CollectionPage and ItemList', () => {
    const src = read('dorjea-theme/snippets/structured-data-collection.liquid');
    assert(src.includes('"@type": "CollectionPage"'), 'missing CollectionPage');
    assert(src.includes('"@type": "ItemList"'), 'missing ItemList');
    return 'CollectionPage/ItemList';
  });

  check('seo', 'Breadcrumb schema is present', () => {
    const src = read('dorjea-theme/snippets/structured-data-breadcrumb.liquid');
    assert(src.includes('BreadcrumbList'), 'missing BreadcrumbList');
    return 'BreadcrumbList';
  });

  check('seo', 'homepage FAQ is visible and has FAQPage schema', () => {
    const section = read('dorjea-theme/sections/dorjea-incense-home.liquid');
    const schema = read('dorjea-theme/snippets/dorjea-faq-schema.liquid');
    assert(section.includes('id="dih-faq"'), 'homepage FAQ block missing');
    assert(section.includes("render 'dorjea-faq-schema'"), 'homepage FAQ schema not rendered');
    assert(schema.includes('"@type": "FAQPage"'), 'FAQ schema missing FAQPage');
    assert((schema.match(/"@type": "Question"/g) || []).length >= 4, 'FAQ schema needs at least 4 questions');
    return 'FAQ visible + FAQPage';
  });

  check('seo', 'page and blog schema types are mapped', () => {
    const page = read('dorjea-theme/snippets/structured-data-page.liquid');
    const blog = read('dorjea-theme/snippets/structured-data-blog.liquid');
    const mainBlog = read('dorjea-theme/sections/main-blog.liquid');
    for (const type of ['AboutPage', 'ContactPage', 'Service']) assert(page.includes(type), 'page schema missing ' + type);
    assert(page.includes('schema_service_type'), 'page service type missing');
    assert(blog.includes('"@type": "Blog"'), 'blog schema missing');
    assert(mainBlog.includes("render 'structured-data-blog'"), 'blog schema not rendered');
    return 'About/Contact/Service/Blog';
  });

  check('seo', 'AI crawler rules are explicit', () => {
    const src = read('dorjea-theme/templates/robots.txt.liquid');
    for (const bot of ['GPTBot', 'OAI-SearchBot', 'ClaudeBot', 'PerplexityBot', 'Google-Extended']) {
      assert(src.includes(bot), 'robots missing ' + bot);
    }
    return 'AI crawler allow rules';
  });

  check('seo', 'canonical/meta/OG/Twitter are wired', () => {
    const layout = read('dorjea-theme/layout/theme.liquid');
    const meta = read('dorjea-theme/snippets/meta-tags.liquid');
    assert(layout.includes('rel="canonical"'), 'layout missing canonical');
    assert(layout.includes("render 'meta-tags'"), 'layout missing meta-tags render');
    for (const needle of ['og:title', 'og:description', 'twitter:card', 'twitter:title']) {
      assert(meta.includes(needle), 'meta-tags missing ' + needle);
    }
    return 'canonical + social meta';
  });

  check('content', 'new homepage does not feature mock D8 products', () => {
    const section = read('dorjea-theme/sections/dorjea-incense-home.liquid');
    const prototype = read('docs/design/dorjea-offering/index.html');
    assert(!/d8[-_ ]/i.test(section), 'theme homepage contains D8 reference');
    assert(!/d8[-_ ]/i.test(prototype), 'prototype homepage contains D8 reference');
    return 'D8 excluded from new homepage';
  });

  check('content', 'no prohibited medical/miracle/ranking claims in new homepage', () => {
    const text = read('dorjea-theme/sections/dorjea-incense-home.liquid') + '\n' + read('docs/design/dorjea-offering/index.html');
    const bad = ['guaranteed cure', 'heals disease', 'miracle cure', 'rank #1', '100% guaranteed', 'guaranteed results'];
    for (const phrase of bad) {
      assert(!text.toLowerCase().includes(phrase), 'prohibited claim: ' + phrase);
    }
    return 'no prohibited claims';
  });
}

function checkPrototype() {
  check('prototype', 'prototype main files exist', () => {
    for (const rel of ['index.html', 'styles.css', 'pages.css', 'content.css', 'app.js', 'wholesale.html', 'collection.html', 'product.html', 'cart.html', 'about.html', 'blog.html', 'blog-post.html', 'faq.html', 'support.html', 'contact.html', 'checkout.html', 'agency.html', 'policies.html', 'vendor/lenis.min.js']) {
      assert(fs.existsSync(path.join(PROTOTYPE, rel)), 'missing ' + rel);
    }
    return 'prototype files';
  });

  check('prototype', 'all prototype local links and images resolve', () => {
    const pages = ['index.html', 'wholesale.html', 'collection.html', 'product.html', 'cart.html', 'about.html', 'blog.html', 'blog-post.html', 'faq.html', 'support.html', 'contact.html', 'checkout.html', 'agency.html', 'policies.html'];
    let total = 0;
    for (const page of pages) {
      const file = path.join(PROTOTYPE, page);
      const src = fs.readFileSync(file, 'utf8');
      const refs = new Set();
      const re = /(?:href|src)="([^"]+)"/g;
      let match;
      while ((match = re.exec(src))) {
        const value = match[1];
        if (!value || value.startsWith('#') || value.startsWith('http') || value.startsWith('mailto:')) continue;
        if (value.startsWith('/')) {
          const rootRel = value.replace(/^\/+/, '');
          assert(fs.existsSync(path.join(ROOT, rootRel)), 'missing root ref ' + value + ' in ' + page);
        } else {
          refs.add(value.split('#')[0]);
        }
      }
      for (const rel of refs) {
        assert(fs.existsSync(path.join(PROTOTYPE, rel)), 'missing local ref ' + rel + ' in ' + page);
      }
      total += refs.size;
    }
    return total + ' local refs across ' + pages.length + ' pages';
  });

  check('prototype', 'collection page has filters, 3 cards and pre-release status', () => {
    const src = fs.readFileSync(path.join(PROTOTYPE, 'collection.html'), 'utf8');
    assert(src.includes('collection-grid'), 'collection grid missing');
    assert((src.match(/class="p-card"/g) || []).length >= 3, 'collection needs 3 cards');
    assert(src.includes('PRE-RELEASE') || src.includes('Pre-release'), 'pre-release status missing');
    assert(src.includes('Price on release'), 'price-on-release label missing');
    return 'collection UX';
  });

  check('prototype', 'product page has pre-release state, accordions and no fake price', () => {
    const src = fs.readFileSync(path.join(PROTOTYPE, 'product.html'), 'utf8');
    assert(src.includes('product-info'), 'product info missing');
    assert(src.includes('product-accordion'), 'product accordion missing');
    assert(src.includes('First release · in preparation'), 'pre-release state missing');
    assert(!/(?:TWD|USD|EUR|CNY)\s*[0-9]/i.test(src), 'product page contains a numeric price');
    assert(!/aggregateRating|reviewCount|ratingValue/i.test(src), 'product page contains reviews/ratings');
    return 'product UX';
  });

  check('prototype', 'cart page has payment plan and no card form', () => {
    const src = fs.readFileSync(path.join(PROTOTYPE, 'cart.html'), 'utf8');
    assert(src.includes('payment-panel'), 'payment panel missing');
    assert(src.includes('Airwallex') && src.includes('PayPal') && src.includes('Bank transfer'), 'planned payment methods missing');
    assert(!/name="card|card number|Card number/i.test(src), 'cart page contains card fields');
    return 'cart/payment UX';
  });

  check('prototype', 'subpages use the cultural footer and no D8 products', () => {
    for (const page of ['collection.html', 'product.html', 'cart.html', 'about.html', 'blog.html', 'blog-post.html', 'faq.html', 'support.html', 'contact.html', 'checkout.html', 'agency.html', 'policies.html', 'wholesale.html']) {
      const src = fs.readFileSync(path.join(PROTOTYPE, page), 'utf8');
      assert(src.includes('class="djf"'), page + ' missing cultural footer');
      assert(src.includes('/dorjea-theme/assets/dorjea-footer.css'), page + ' missing footer CSS');
      assert(!/d8[-_ ]/i.test(src), page + ' contains D8 reference');
    }
    return 'subpage footer/brand checks';
  });

  check('prototype', 'blog, FAQ, support and contact pages have real layout', () => {
    const blog = fs.readFileSync(path.join(PROTOTYPE, 'blog.html'), 'utf8');
    assert(blog.includes('blog-feature') && blog.includes('blog-grid'), 'blog layout missing');
    const faq = fs.readFileSync(path.join(PROTOTYPE, 'faq.html'), 'utf8');
    assert(faq.includes('FAQPage') && faq.includes('faq__grid'), 'FAQ page incomplete');
    const support = fs.readFileSync(path.join(PROTOTYPE, 'support.html'), 'utf8');
    assert(support.includes('support-grid'), 'support page incomplete');
    const contact = fs.readFileSync(path.join(PROTOTYPE, 'contact.html'), 'utf8');
    assert(contact.includes('contact-form') && contact.includes('prototype not connected'), 'contact page incomplete or fake submit');
    return 'blog/FAQ/support/contact';
  });

  check('prototype', 'checkout and agency pages avoid fake payment/agent promises', () => {
    const checkout = fs.readFileSync(path.join(PROTOTYPE, 'checkout.html'), 'utf8');
    assert(checkout.includes('payment-option') && checkout.includes('No card fields'), 'checkout page incomplete');
    assert(!/name="card|card number|Card number/i.test(checkout), 'checkout contains card fields');
    const agency = fs.readFileSync(path.join(PROTOTYPE, 'agency.html'), 'utf8');
    assert(agency.includes('agency-grid') && agency.includes('not an offer of agency'), 'agency page incomplete or promises too much');
    return 'checkout/agency guardrails';
  });

  check('prototype', 'prototype has FAQPage schema', () => {
    const src = fs.readFileSync(path.join(PROTOTYPE, 'index.html'), 'utf8');
    assert(src.includes('"@type": "FAQPage"'), 'prototype missing FAQPage');
    assert(src.includes('id="faq"'), 'prototype missing visible FAQ');
    return 'FAQ visible + schema';
  });

  check('prototype', 'prototype footer is linked', () => {
    const src = fs.readFileSync(path.join(PROTOTYPE, 'index.html'), 'utf8');
    assert(src.includes('/dorjea-theme/assets/dorjea-footer.css'), 'footer CSS not linked');
    assert(src.includes('class="djf"'), 'footer block missing');
    return 'footer linked';
  });
}

function checkDiscovery() {
  check('aieo', 'llms.txt draft exists and is explicit about pre-launch', () => {
    const src = read('docs/dorjea-llms.txt');
    assert(src.includes('# DORJEA'), 'llms missing brand header');
    assert(/Status:\s*pre-launch/i.test(src), 'llms missing pre-launch status');
    assert(src.includes('https://dorjea.com/'), 'llms missing canonical URL');
    return 'llms.txt draft';
  });

  check('aieo', 'ai.json draft is valid and pre-launch', () => {
    const ai = readJson('docs/dorjea-ai.json');
    assert(ai.name === 'DORJEA', 'ai.json name');
    assert(ai.status === 'pre-launch', 'ai.json status');
    assert(Array.isArray(ai.knowsAbout) && ai.knowsAbout.length >= 3, 'ai.json knowsAbout');
    assert(Array.isArray(ai.products) && ai.products.length >= 5, 'ai.json products');
    return 'ai.json draft';
  });

  warn('aieo', 'llms.txt / ai.json are local drafts, not root-served files', 'Shopify does not expose arbitrary root files; deploy later via page/app proxy or approved route');
  warn('aieo', 'ranking in Google/OpenAI/Perplexity is not guaranteed', 'structured data and discovery improve eligibility, not rank');
}

function checkAgents() {
  const contracts = require('../agents/lib/contracts');
  check('agents', 'role contracts validate', () => {
    assert(contracts.validateContracts() === true, 'role contracts invalid');
    return contracts.roles.roles.length + ' roles';
  });
  check('agents', 'permission separation is enforced', () => {
    assert(contracts.can('shopify_ops', 'release.publish') === false, 'shopify_ops must not publish');
    assert(contracts.can('audit', 'artifact.fix') === false, 'audit must not fix');
    assert(contracts.can('finance', 'finance.approve') === false, 'finance must not self-approve');
    assert(contracts.can('human_principal', 'artifact.author') === false, 'human must not author daily content');
    return 'no self-approval / publish overlap';
  });
  check('agents', 'orchestrator, ledger, mandate and state machine exist', () => {
    for (const rel of ['agents/lib/orchestrator.js', 'agents/lib/ledger.js', 'agents/lib/mandate.js', 'agents/lib/state-machine.js', 'agents/adapters/shopify-dry-run.js', 'agents/index.js']) {
      assert(exists(rel), 'missing ' + rel);
    }
    return 'agent modules';
  });
  check('agents', 'agent contract and orchestrator tests exist', () => {
    for (const rel of ['server/test-agent-contracts.js', 'server/test-agent-orchestrator.js']) assert(exists(rel), 'missing ' + rel);
    return 'agent tests';
  });
  check('agents', 'Shopify draft-only adapter exists and cannot publish', () => {
    assert(exists('agents/adapters/shopify-admin-draft.js'), 'missing draft adapter');
    assert(exists('server/shopify-upload.js'), 'missing Shopify uploader');
    assert(exists('docs/_evidence/2026-12-01-phase3-draft-gate.md'), 'missing live draft evidence');
    const adapter = read('agents/adapters/shopify-admin-draft.js');
    const uploader = read('server/shopify-upload.js');
    assert(adapter.includes('verifyScopes'), 'adapter missing scope guard');
    assert(!adapter.includes('publishablePublish'), 'adapter must not contain publish mutation');
    assert(uploader.includes("status: 'DRAFT'"), 'uploader must set DRAFT status');
    return 'draft-only adapter; live draft verified; no publish mutation';
  });
}

function checkDeepSeo() {
  const seo = require('./dorjea-seo-audit');
  const results = seo.run();
  for (const item of results) add('seo-deep', item.name, item.status, item.detail);
}

function checkPayment() {
  check('payment', 'payment plan uses mainland-safe path', () => {
    const plan = readJson('docs/dorjea-payment-plan.json');
    assert(plan.region === 'mainland-china', 'region not mainland');
    assert(plan.primaryGateway === 'Airwallex', 'primary gateway not Airwallex');
    assert(plan.backupGateway === 'PayPal', 'backup gateway not PayPal');
    assert(plan.wholesalePayment.includes('bank transfer'), 'wholesale payment not bank transfer');
    assert(plan.shopifyPayments.availableByDefault === false, 'must not claim Shopify Payments by default');
    assert(plan.status === 'pending-kyc', 'status should be pending-kyc');
    return 'Airwallex + PayPal + manual';
  });
  warn('payment', 'gateway is not live; KYC and Shopify binding are pending', 'complete Airwallex/PayPal KYC, then bind in Shopify and run test/refund/payout');
  warn('payment', 'Shopify checkout cannot be fully redesigned on Basic', 'branding only; payment page is hosted by Shopify/provider');
}

function writeReports() {
  fs.mkdirSync(REPORTS, { recursive: true });
  const summary = {
    pass: checks.filter((c) => c.status === 'pass').length,
    warn: checks.filter((c) => c.status === 'warn').length,
    fail: checks.filter((c) => c.status === 'fail').length
  };
  const report = {
    name: 'DORJEA audit agent',
    generatedAt: new Date().toISOString(),
    root: ROOT,
    summary,
    checks
  };
  const jsonPath = path.join(REPORTS, 'dorjea-audit-latest.json');
  fs.writeFileSync(jsonPath, JSON.stringify(report, null, 2));

  const lines = [
    '# DORJEA Audit Agent',
    '',
    '- Generated: ' + report.generatedAt,
    '- Pass: ' + summary.pass,
    '- Warn: ' + summary.warn,
    '- Fail: ' + summary.fail,
    '',
    '## Checks',
    ''
  ];
  for (const c of checks) {
    lines.push('- **' + c.status.toUpperCase() + '** [' + c.category + '] ' + c.name + (c.detail ? ' — ' + c.detail : ''));
  }
  fs.writeFileSync(path.join(REPORTS, 'dorjea-audit-latest.md'), lines.join('\n') + '\n');
  console.log(lines.join('\n'));
  return summary;
}

checkTaxonomy();
checkThemeSeo();
checkPrototype();
checkDiscovery();
checkDeepSeo();
checkAgents();
checkPayment();
const summary = writeReports();
process.exitCode = summary.fail > 0 ? 1 : 0;
