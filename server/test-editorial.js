'use strict';
require('./test-setup');
// Offline regression: no store, key, browser, network or disk database.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const engine = require('./copy-engine');
const blog = require('./shopify-blog');
const read = p => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');
const product = { type: 'product', field: 'title', source: { title: 'Juniper sticks' } };
const article = { type: 'article', field: 'content', source: {
  title: 'Measuring a holder', desc: 'The base measures 8 cm.', question: 'How wide is the holder?'
} };
const model = text => ({ callModel: async () => ({ ok: true, text, model: 'offline' }) });

test('article contracts use the reader question and only supplied evidence', async () => {
  for (const field of ['title', 'content', 'excerpt', 'meta_title', 'meta_description', 'answer', 'alt_text']) {
    const args = { ...article, field, source: { ...article.source, alt_hint: 'A round holder' } };
    const result = await engine.generate(args, model('The base measures 8 cm.'));
    assert.ok(result.ok, field + ': ' + result.code);
    const prompt = engine.buildPrompt({ ...args, mode: 'write' });
    assert.match(prompt, /How wide is the holder/);
    assert.match(prompt, /citation/i);
    assert.doesNotMatch(prompt, /DORJEA/);
  }
  assert.equal((await engine.generate({ ...article, field: 'category' })).code, 'FIELD_UNSUPPORTED');
  assert.ok((await engine.generate({ ...product, field: 'answer', source: article.source }, model('8 cm.'))).ok);
});

test('do not spend model calls on missing facts, unsupported fields or empty polish', async () => {
  for (const [args, code] of [
    [{ source: { title: '  ' } }, 'SOURCE_REQUIRED'],
    [{ field: 'alt_text' }, 'VISUAL_REQUIRED'],
    [{ field: 'answer' }, 'QUESTION_REQUIRED'],
    [{ field: 'toString' }, 'FIELD_UNSUPPORTED'],
    [{ type: 'constructor' }, 'TYPE_UNSUPPORTED'],
    [{ mode: 'polish' }, 'EXISTING_REQUIRED']
  ]) {
    const result = await engine.generate({ ...product, ...args }, { callModel: () => assert.fail('unexpected call') });
    assert.equal(result.code, code);
  }
});

test('reject malformed envelopes, unsupported claims, fake references and invented quantities', async () => {
  assert.equal(engine.parseModelText('{"error":"empty"}'), '');
  assert.equal(engine.parseModelText('{"text":"truncated'), '');
  for (const text of ['A documented process', 'Made  in\nTibet', 'Material is #1', 'See https://invalid.example/review', 'The base measures 18 cm.']) {
    const result = await engine.generate(article, model(text));
    assert.equal(result.code, 'REDLINE_BLOCKED', text);
    assert.equal(result.text, undefined);
  }
});

test('Shopify article scan supports cursor pages and does not count an incomplete scan as the store total', async () => {
  const calls = [];
  const opts = {
    owner: 'offline', shopDomain: 'editorial-test.myshopify.com',
    vaultResolve: async () => ({}),
    clientFactory: () => ({ request: async (url, req) => {
      const { query, variables } = JSON.parse(req.body);
      assert.match(query, /pageInfo/);
      assert.match(query, /updatedAt/);
      calls.push(variables.after);
      const more = !variables.after;
      const node = { id: 'gid://shopify/Article/' + (more ? 1 : 2), title: 'Choosing a holder', handle: 'holder',
        blog: { title: 'Advice', handle: 'advice' }, summary: '<p>A guide</p>', body: '<h2>Fit</h2><p>Measure first.</p>',
        image: { altText: '' }, updatedAt: '2026-12-01T00:00:00Z', isPublished: !more };
      return { status: 200, json: { data: { shop: { primaryDomain: { url: 'https://shop.example' } },
        articles: { nodes: [node], pageInfo: { hasNextPage: more, endCursor: more ? 'next' : null } } } } };
    } })
  };
  blog.clearCache();
  const page = await blog.listArticles(opts);
  assert.equal(page.nextCursor, 'next');
  assert.equal(page.articles[0].summary, 'A guide');
  assert.match(page.articles[0].body, /Fit\nMeasure first/);
  assert.ok(page.articles[0].issues.includes('补图片说明'));
  assert.equal(page.articles[0].publicUrl, '');
  const last = await blog.listArticles({ ...opts, after: page.nextCursor });
  assert.equal(last.nextCursor, null);
  assert.equal(last.articles[0].publicUrl, 'https://shop.example/blogs/advice/holder');
  assert.ok((await blog.listArticles(opts)).cached);
  assert.deepEqual(calls, [null, 'next']);
});

test('OS2 journal presents real article metadata, topic links and evidence-aware shopping path', () => {
  const section = name => read('dorjea-theme-os2/sections/dorjea-' + name + '.liquid');
  assert.match(section('blog-grid'), /blog\.all_tags/);
  assert.match(section('blog-grid'), /current_tags/);
  assert.match(section('blog-grid'), /divided_by: 200\.0/);
  assert.match(section('article-hero'), /article\.updated_at/);
  assert.match(section('article-content'), /related_product\.value/);
  assert.doesNotMatch(section('article-content'), /first incense collection is in development/);
  assert.match(section('content-related-articles'), /shown_count/);
  assert.match(read('dorjea-theme-os2/snippets/structured-data-article.liquid'), /canonical_url/);
});

const vm = require('node:vm');
const { createSandbox, makeEvent } = require('./mini-dom');
function studio(extra) {
  const w = createSandbox();
  w.URL = URL;
  const actions = {};
  const host = w.document.createElement('div');
  w.document.body.appendChild(host);
  const byId = id => w.document.getElementById(id);
  w.OPC = {
    on(name, fn) { actions[name] = fn; },
    esc: s => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'),
    toastWarn() {}, toastOk() {}, session: { user: () => ({ username: 'editor' }) }
  };
  vm.runInNewContext(read('app/js/content-score-shared.js'), w);
  vm.runInNewContext(read('app/js/editorial.js'), w);
  const ui = w.OPCEditorial;
  ui.install(Object.assign({ navigate: () => ui.viewCopy(host), download() {}, listing: () => null }, extra || {}));
  ui.viewCopy(host);
  function fill(id, text) {
    const el = byId(id);
    assert.ok(el, id);
    el.value = text;
    el.dispatchEvent(makeEvent('input', el));
  }
  return { ui, w, fill, byId, actions, host };
}

test('drafts survive navigation by type, not logout; preview is escaped', () => {
  const { ui, fill, byId, actions, host } = studio();
  fill('cp_title', 'Juniper');
  fill('cp_out_meta_title', '<img src=x>');
  // mini-dom serializes text nodes without re-escaping: inspect the parsed tree.
  assert.equal(byId('cp_preview').querySelector('img'), null);
  assert.equal(byId('cp_preview').querySelector('strong').textContent, '<img src=x>');
  actions['act.copy.type']('article');
  assert.equal(byId('cp_title').value, '');
  fill('cp_title', 'Holder sizes');
  actions['act.copy.type']('product');
  assert.equal(byId('cp_title').value, 'Juniper');
  ui.reset();
  ui.viewCopy(host);
  assert.equal(byId('cp_title').value, '');
});

test('batch fills only missing fields and skips unsupported alt/answer; failure stays visible', async () => {
  const { w, fill, byId, actions } = studio();
  fill('cp_title', 'Juniper sticks');
  fill('cp_out_title', 'Keep my wording');
  const calls = [];
  w.OPC.apiPost = async (url, options) => {
    assert.equal(url, '/api/copy/generate');
    calls.push(options.field);
    if (options.field === 'content') throw new Error('Review this claim');
    return { ok: true, text: 'Draft ' + options.field };
  };
  await actions['act.copy.fill']();
  assert.deepEqual(calls.sort(), ['category', 'content', 'excerpt', 'meta_description', 'meta_title']);
  assert.equal(byId('cp_out_title').value, 'Keep my wording');
  assert.equal(byId('cp_out_excerpt').value, 'Draft excerpt');
  assert.match(byId('cp_warn_content').textContent, /Review this claim/);
});

test('edits during generation win over late responses; no repeated calls on missing key', async () => {
  const { w, fill, byId, actions } = studio();
  fill('cp_title', 'Holder');
  let done;
  w.OPC.apiPost = () => new Promise(resolve => { done = resolve; });
  const request = actions['act.copy.gen']('title');
  fill('cp_out_title', 'Manual');
  done({ ok: true, text: 'Stale' });
  await request;
  assert.equal(byId('cp_out_title').value, 'Manual');
  let paid = 0;
  w.OPC.apiPost = async (url, args) => {
    if (args.field === 'category') return { ok: true, text: 'Home' };
    paid++;
    throw Object.assign(new Error('No model'), { code: 'KEY_REQUIRED' });
  };
  await actions['act.copy.fill']();
  assert.equal(paid, 1);
});

test('attribution links preserve existing parameters; contribution is not revenue', () => {
  const { ui } = studio();
  const tagged = ui.campaignUrl('https://store.example/p?variant=1#info', 'email', 'newsletter', 'spring collection');
  assert.equal(new URL(tagged).searchParams.get('utm_campaign'), 'spring collection');
  assert.match(tagged, /variant=1.*#info$/);
  assert.equal(ui.campaignUrl('javascript:void(0)', 'x', 'y', 'z'), '');
  assert.equal(ui.campaignUrl('https://store.example', 'x', 'y', ''), '');
  const result = ui.performance({ visits: '200', orders: '4', net: '120', costs: '75', spend: '30' });
  assert.equal(result.roas, 4);
  assert.equal(result.contribution, 15);
  assert.equal(result.conversion, 2);
  assert.equal(ui.performance({ visits: '0', orders: '0', spend: '0' }).roas, null);
  assert.equal(ui.performance({ visits: '', net: '120', spend: '0' }).contribution, null);
});

test('product review queue separates currencies and prioritizes refund investigation before copy changes', () => {
  const { ui } = studio();
  const rows = [
    { id: '1', status: 'listed', salesQty: 5, title: 'Base', desc: 'Short', netByCurrency: { USD: 20, TWD: 500 } },
    { id: '2', status: 'listed', salesQty: 1, title: 'Holder', refundedByCurrency: { EUR: 9 } },
    { id: '3', status: 'archived', salesQty: 8, title: 'Retired' },
    { id: '4', status: 'draft', title: 'New', salesQty: 0 }
  ];
  const tasks = ui.opportunities(rows);
  assert.deepEqual(Array.from(tasks, t => t.row.id), ['2', '1', '4']);
  assert.match(tasks[0].reason, /退款/);
  assert.match(tasks[1].reason, /描述/);
  assert.equal(ui.netText(rows[0]), 'USD 20.00 / TWD 500.00');
  assert.equal(ui.netText(rows[3]), '—');
  assert.equal(rows[0].id, '1');
});

test('blog can sort, filter and open an article copy without losing data to a late shop response', async () => {
  const { ui, w, fill, byId, actions, host } = studio();
  vm.runInNewContext(read('app/js/table.js'), w);
  ui.viewBlog(host);
  const rows = ['Zebra', 'Amber'].map((title, i) => ({
    id: String(i + 1), title, handle: title, body: 'Body of ' + title,
    summary: '', isPublished: !i, issues: ['补摘要'], adminUrl: 'https://admin.shopify.com/', publicUrl: ''
  }));
  let late;
  w.OPC.apiGet = () => new Promise(resolve => { late = resolve; });
  fill('blog_shop', 'first.myshopify.com');
  const first = actions['act.blog.load']();
  w.OPC.apiGet = async () => ({ ok: true, articles: rows });
  fill('blog_shop', 'second.myshopify.com');
  await actions['act.blog.load']();
  late({ ok: true, articles: [] });
  await first;
  const titles = () => Array.from(byId('blog_tbl').querySelectorAll('tbody b')).map(b => b.textContent);
  assert.deepEqual(titles(), ['Zebra', 'Amber']);
  byId('blog_tbl').querySelector('[data-tbl-sort="title"]').click();
  assert.deepEqual(titles(), ['Amber', 'Zebra']);
  actions['act.blog.filter']('hidden');
  assert.deepEqual(titles(), ['Amber']);
  actions['act.blog.edit']('2');
  assert.equal(byId('cp_out_content').value, 'Body of Amber');
});

test('review package keeps untrusted text inert and avoids sending private campaign numbers to the model', async () => {
  const { ui, w, fill, actions } = studio();
  let packet;
  ui.install({ download(name, data) { packet = JSON.parse(data); } });
  fill('cp_title', 'Base size');
  fill('cp_reference', 'https://example.com/source');
  fill('cp_related', 'javascript:invalid');
  fill('cp_out_content', '## Size\n<em>Small</em>');
  fill('cm_spend', '249');
  let payload;
  w.OPC.apiPost = async (url, args) => { payload = args; return { ok: true, text: 'Small base' }; };
  await actions['act.copy.gen']('title');
  assert.doesNotMatch(JSON.stringify(payload), /249|example\.com|javascript:/);
  actions['act.copy.export']();
  assert.equal(packet.status, 'needs_review');
  assert.match(packet.bodyHtml, /<h2>Size<\/h2>/);
  assert.match(packet.bodyHtml, /&lt;em&gt;/);
  assert.doesNotMatch(packet.bodyHtml, /javascript:/);
});

test('article TOC is independent of reveal animations, including reduced motion', () => {
  const w = createSandbox();
  w.document.body.innerHTML = '<div class="dj-article-layout"><section data-toc-source><h2>Care</h2><h3>Tools</h3></section><nav data-toc><div data-toc-links></div></nav></div>';
  w.matchMedia = () => ({ matches: true });
  vm.runInNewContext(read('dorjea-theme-os2/assets/dorjea-theme.js'), w);
  assert.equal(w.document.querySelectorAll('[data-toc-links] a').length, 2);
});

function productPage(options) {
  const w = createSandbox();
  w.URL = URL;
  w.addEventListener = () => {};
  w.location.href = 'https://store.example/products/holder?utm_source=mail#fit';
  w.history = { replaceState: (state, title, url) => { w.location.href = String(url); } };
  w.document.body.innerHTML = '<div data-product><div data-product-variants></div>' +
    '<form class="product-form"><input data-variant-id value="10"><button data-add-to-cart></button>' +
    '<span data-price></span>' + (options ? '<select data-option-position="0" value="Small"></select>' : '') + '</form></div>';
  const find = selector => w.document.querySelector(selector);
  const variants = (options || ['Default Title']).map((value, i) => ({
    id: i + 10, price: String(30 + i), options: [value], available: i !== 2, url: '/products/holder?variant=' + (i + 10)
  }));
  find('[data-product-variants]').textContent = JSON.stringify(variants);
  vm.runInNewContext(read('dorjea-theme-os2/assets/theme.js'), w);
  return { w, find, select(value) {
    const option = find('select');
    option.value = value;
    option.dispatchEvent(makeEvent('change', option));
  } };
}

test('a single Default Title product needs no selector and remains purchasable', () => {
  const { find } = productPage();
  assert.equal(find('button').disabled, false);
  assert.equal(find('input').value, '10');
});

test('variant selection retains campaign and anchor; unavailable combination never submits the last variant', () => {
  const { w, find, select } = productPage(['Small', 'Medium', 'Large']);
  select('N/A');
  assert.equal(find('input').disabled, true);
  assert.equal(find('button').disabled, true);
  assert.equal(find('[data-price]').textContent, '');
  select('Medium');
  assert.equal(find('input').disabled, false);
  assert.equal(find('input').value, '11');
  assert.equal(find('button').disabled, false);
  assert.equal(new URL(w.location.href).searchParams.get('variant'), '11');
  assert.match(w.location.href, /utm_source=mail.*#fit$/);
  select('Large');
  assert.equal(find('button').disabled, true);
});

test('storefront uses locale and has a fallback description when merchant SEO is blank', () => {
  const layout = read('dorjea-theme-os2/layout/theme.liquid');
  assert.match(layout, /lang="\{\{ request\.locale\.iso_code/);
  assert.match(layout, /article\.excerpt_or_content/);
  assert.match(layout, /product\.description/);
});

test('collection contracts cover the collection fields and use collection rules', async () => {
  assert.ok(engine.CONTRACTS.collection, 'collection contract exists');
  const base = { type: 'collection', field: 'content', source: {
    title: 'Morning Incense', desc: 'Juniper sticks and a brass holder in the morning set.',
    alt_hint: 'Three sticks in a brass holder', question: 'What is inside the set?'
  } };
  for (const field of ['title', 'content', 'excerpt', 'meta_title', 'meta_description', 'alt_text', 'answer']) {
    const result = await engine.generate({ ...base, field }, model('A short collection line without numbers.'));
    assert.ok(result.ok, field + ': ' + result.code);
  }
  const prompt = engine.buildPrompt({ ...base, mode: 'write' });
  assert.match(prompt, /collection description/i);
  const cat = await engine.generate({ type: 'collection', field: 'category', mode: 'write',
    source: { title: 'Incense collection', desc: 'incense sticks' } });
  assert.ok(cat.ok && /Incense/.test(cat.text), 'category from registry: ' + cat.text);
});

test('studio offers a collection tab with category, and article still has no category', () => {
  const { byId, actions } = studio();
  assert.ok(byId('cp_workspace').textContent.includes('集合页'), 'collection tab present');
  actions['act.copy.type']('collection');
  assert.ok(byId('cp_title'), 'collection source title field');
  assert.equal(byId('cp_material'), null, 'collection has no material source field');
  assert.ok(byId('cp_out_category'), 'collection has category output');
  assert.ok(byId('cp_out_content'), 'collection has content output');
  actions['act.copy.type']('article');
  assert.equal(byId('cp_out_category'), null, 'article keeps no category');
  const loc = byId('cp_locale');
  assert.ok(loc && /阿拉伯语/.test(loc.innerHTML) && /中文/.test(loc.innerHTML) && /英语/.test(loc.innerHTML) && /法语/.test(loc.innerHTML) && /俄语/.test(loc.innerHTML) && /西班牙语/.test(loc.innerHTML), '语言选择只列出联合国六种官方语言');
  assert.ok(!/日语|德语/.test(loc.innerHTML), '不包含其他语种');
});

const pushDraft = require('./shopify-draft-push');

test('draft push creates Shopify drafts only: product DRAFT, article hidden, collection updates existing only', async () => {
  const calls = [];
  const clientFactory = () => ({ request: async (url, req) => {
    const body = JSON.parse(req.body);
    calls.push(body);
    if (/productCreate/.test(body.query)) return { status: 200, json: { data: { productCreate: { product: { id: 'gid://shopify/Product/555', handle: 'juniper', title: 'Juniper', status: 'DRAFT' }, userErrors: [] } } } };
    if (/blogs\(/.test(body.query)) return { status: 200, json: { data: { shop: { name: 'Test Store' }, blogs: { nodes: [{ id: 'gid://shopify/Blog/9', handle: 'journal', title: 'Journal' }] } } } };
    if (/articleCreate/.test(body.query)) return { status: 200, json: { data: { articleCreate: { article: { id: 'gid://shopify/Article/777', handle: 'a', title: 'A', isPublished: false, blog: { handle: 'journal' } }, userErrors: [] } } } };
    return { status: 200, json: { data: {} } };
  } });
  const base = { owner: 'o@example.com', shopDomain: 'editorial-test.myshopify.com', vaultResolve: async () => ({ accessToken: 't' }), clientFactory,
    fields: { title: 'Juniper sticks', content: 'First line\n## Details\nSecond line', excerpt: 'sum', meta_title: 'MT', meta_description: 'MD' } };
  const p = await pushDraft.pushDraft({ ...base, type: 'product' });
  assert.ok(p.ok, p.code + ' ' + p.msg);
  assert.equal(p.id, '555');
  assert.match(p.adminUrl, /admin\.shopify\.com\/store\/editorial-test\/products\/555/);
  const pv = calls.find(x => /productCreate/.test(x.query)).variables.input;
  assert.equal(pv.status, 'DRAFT');
  assert.match(pushDraft.PRODUCT_MUTATION, /ProductCreateInput!/, 'productCreate input type matches the 2026-10 schema');
  assert.match(pv.descriptionHtml, /<h2>Details<\/h2>/);
  assert.equal(pv.seo.title, 'MT');
  calls.length = 0;
  const a = await pushDraft.pushDraft({ ...base, type: 'article' });
  assert.ok(a.ok, a.code + ' ' + a.msg);
  assert.equal(a.isPublished, false);
  const av = calls.find(x => /articleCreate/.test(x.query)).variables.article;
  assert.equal(av.isPublished, false);
  assert.equal(av.blogId, 'gid://shopify/Blog/9');
  assert.equal(av.author.name, 'Test Store');
  assert.equal(av.summary, 'sum');
  assert.ok(a.warnings.length >= 1, 'article SEO warning visible');
  assert.equal((await pushDraft.pushDraft({ ...base, type: 'collection' })).code, 'COLLECTION_HANDLE_REQUIRED');
  assert.equal((await pushDraft.pushDraft({ ...base, type: 'collection', fields: { ...base.fields, collection_handle: 'existing-collection' } })).code, 'COLLECTION_NOT_FOUND');
  assert.equal((await pushDraft.pushDraft({ ...base, type: 'product', fields: { title: '', content: 'x' } })).code, 'TITLE_REQUIRED');
});

test('draft actually contains approved answers and references, and never renders a dangerous link or raw HTML', async () => {
  let saved;
  const r = await pushDraft.pushDraft({ owner: 'sample', shopDomain: 'sample.myshopify.com', type: 'product',
    fields: { title: 'A guide', content: 'Details', question: 'What?', answer: '<script>test</script>',
      reference: 'https://example.test/source', related: 'javascript:alert(1)' },
    vaultResolve: async () => ({}), clientFactory: () => ({ request: async (_, req) => {
      const body = JSON.parse(req.body);
      if (/productCreate/.test(body.query)) {
        saved = body.variables.input;
        return { status: 200, json: { data: { productCreate: { product: { id: 'gid://shopify/Product/9', handle: 'a-guide', title: 'A guide', status: 'DRAFT', seo: body.variables.input.seo || null }, userErrors: [] } } } };
      }
      if (/metafieldsSet/.test(body.query)) {
        const m = body.variables.metafields || [];
        return { status: 200, json: { data: { metafieldsSet: { metafields: m.map(({ namespace, key, value }, i) => ({ id: 'mf' + i, namespace, key, value })), userErrors: [] } } } };
      }
      return { status: 200, json: { data: {} } };
    } }) });
  assert.equal(r.ok, true);
  assert.match(saved.descriptionHtml, /What\?/);
  assert.match(saved.descriptionHtml, /&lt;script&gt;/);
  assert.match(saved.descriptionHtml, /https:\/\/example\.test\/source/);
  assert.doesNotMatch(saved.descriptionHtml, /<script>|javascript:/);
  assert.ok(r.warnings.length);
});

test('copy-draft and push routes are wired in platform-api', () => {
  const src = read('server/platform-api.js');
  assert.ok(src.includes("p === '/api/copy/drafts'"));
  assert.ok(src.includes("p === '/api/copy/push-draft'"));
  assert.ok(/copyDrafts\.list\(ctxBase\.owner\)/.test(src));
  assert.ok(/shopifyDraftPush\.pushDraft\(/.test(src));
});

test('studio pushes the current draft to Shopify via the push-draft API', async () => {
  const { w, fill, byId, actions } = studio();
  fill('cp_shop', 'editorial-test.myshopify.com');
  fill('cp_out_title', 'Juniper Sticks');
  fill('cp_out_content', 'A clean line.');
  let sent = null;
  w.OPC.apiPost = async (url, args) => {
    assert.equal(url, '/api/copy/push-draft');
    sent = args;
    return { ok: true, id: '123', handle: 'juniper', adminUrl: 'https://admin.shopify.com/store/editorial-test/products/123', warnings: [] };
  };
  await actions['act.copy.push']();
  assert.equal(sent.type, 'product');
  assert.equal(sent.shop, 'editorial-test.myshopify.com');
  assert.equal(sent.fields.title, 'Juniper Sticks');
  assert.match(byId('cp_push_msg').textContent, /已建草稿/);
  assert.match(byId('cp_push_msg').textContent, /123/);
  actions['act.copy.type']('collection');
  assert.ok(byId('cp_shop') && byId('cp_collection_handle'), 'collection provides existing-collection update controls');
  assert.ok(byId('cp_push_note'), 'collection explains it will not create a new collection');
});

test('drafts load from and save to the editor bridge', async () => {
  const saved = [];
  const extra = {
    loadDrafts: async () => ({ ok: true, drafts: { product: { source: { title: 'Loaded Title' }, output: {}, notes: {}, campaign: {} } } }),
    saveDrafts: async (type, draft) => { saved.push({ type, draft }); return { ok: true }; }
  };
  const { fill, byId } = studio(extra);
  await new Promise(r => setTimeout(r, 30));
  assert.equal(byId('cp_title').value, 'Loaded Title');
  fill('cp_title', 'Edited Title');
  await new Promise(r => setTimeout(r, 650));
  assert.ok(saved.some(x => x.type === 'product' && x.draft.source.title === 'Edited Title'));
});

test('editor and API apply identical scoring, and draft push includes supported facts, links and blog classification', async () => {
  const { w, fill, byId, actions } = studio();
  actions['act.copy.type']('article');
  const input = { title: 'How to choose', content: '## Details\n' + 'x'.repeat(320), excerpt: 'A'.repeat(51),
    meta_title: 'Choosing a cable', meta_description: 'B'.repeat(60), answer: 'See the specification for the stated power rating.', alt_text: 'Cable on a desk' };
  for (const [key, value] of Object.entries(input)) fill('cp_out_' + key, value);
  fill('cp_question', 'Power?');
  fill('cp_reference', 'https://example.test/source');
  fill('cp_related', 'https://example.test/product');
  const result = require('./content-score').scoreContent({ ...input, question: 'Power?', reference: 'https://example.test/source' });
  assert.equal(result.score, 100);
  assert.match(byId('cp_checks').textContent, /100\s*分/);
  assert.equal(require('./content-score').scoreContent({ reference: 'https://user@example.test' }).checks.find(x => x.id === 'reference').ok, false);
  fill('cp_blog_handle', 'guides');
  fill('cp_tags', 'How-to, Cable');
  fill('cp_shop', 'article.myshopify.com');
  let sent;
  w.OPC.apiPost = async (url, body) => { sent = body; return { ok: true, warnings: ['SEO not verified'] }; };
  await actions['act.copy.push']();
  assert.equal(sent.fields.blog_handle, 'guides');
  assert.equal(sent.fields.question, 'Power?');
  assert.equal(sent.fields.reference, 'https://example.test/source');
  assert.match(byId('cp_status').textContent, /SEO not verified/);
});

test('delayed draft reads cannot erase newer typed edits or resurrect the previous account', async () => {
  let finish;
  const { ui, fill, byId, host } = studio({ loadDrafts: () => new Promise(resolve => { finish = resolve; }) });
  fill('cp_title', 'New input');
  const answer = title => ({ ok: true, drafts: { product: { source: { title }, output: {}, notes: {}, campaign: {} } } });
  finish(answer('Old input'));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(byId('cp_title').value, 'New input');
  ui.reset(); ui.viewCopy(host);
  const first = finish;
  ui.reset(); ui.viewCopy(host);
  first(answer('Different account'));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(byId('cp_title').value, '');
});

test('draft save failures remain visible; repeated push while in flight does not create a second article', async () => {
  const { w, actions, fill, byId } = studio({ saveDrafts: async () => { throw Error('network'); } });
  fill('cp_shop', 'article.myshopify.com');
  fill('cp_out_title', 'QA title');
  fill('cp_out_content', 'QA facts');
  await new Promise(resolve => setTimeout(resolve, 600));
  assert.match(byId('cp_status').textContent, /未保存/);
  let submitted = 0;
  w.OPC.apiPost = async () => { submitted++; await new Promise(resolve => setImmediate(resolve)); return { ok: true }; };
  await Promise.all([actions['act.copy.push'](), actions['act.copy.push']()]);
  assert.equal(submitted, 1);
});

test('unconfigured provider status never shows a model name', () => {
  const aiCore = require('./ai-core');
  const ps = aiCore.providerStatus({});
  if (ps.source === 'none') {
    assert.equal(ps.activeProvider, 'rules');
    assert.equal(ps.minimax.name, '未配置模型');
    assert.equal(ps.minimax.model, '');
  }
});
