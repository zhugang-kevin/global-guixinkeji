'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const tmp = path.join(__dirname, '.test-product-seo-data');
fs.rmSync(tmp, { recursive: true, force: true });
process.env.OPC_DATA_DIR = tmp;

const upload = require('./shopify-upload');
const pi = require('./product-intelligence');
const schema = require('./product-schema');
const score = require('./content-score');
let pass = 0, fail = 0;
function ok(c, name, extra) { if (c) { pass++; console.log('  ✓ ' + name); } else { fail++; console.log('  ✗ ' + name + (extra !== undefined ? ' :: ' + JSON.stringify(extra).slice(0, 240) : '')); } }

function mock() {
  const state = { remote: null, metafields: [] };
  const client = { shopDomain: 'seo-test.myshopify.com', request: async (_url, req) => {
    const { query, variables } = JSON.parse(req.body);
    if (query.includes('query Existing')) {
      const r = state.remote;
      if (!r) return { json: { data: { product: null } } };
      return { json: { data: { product: { id: r.id, seo: r.seo, handle: r.handle, title: r.title, status: r.status, variants: r.variants, media: r.media, metafields: { nodes: state.metafields } } } } };
    }
    if (query.includes('mutation Upload')) {
      const input = variables.input;
      state.remote = { id: 'gid://shopify/Product/77', handle: input.handle, seo: input.seo, title: input.title, status: 'DRAFT', variants: { nodes: input.variants.map(v => ({ id: 'v1', sku: v.sku, price: v.price, taxable: v.taxable, inventoryQuantity: null })) }, media: { nodes: (input.files || []).map(f => ({ id: 'm1', alt: f.alt, status: 'READY' })) } };
      return { json: { data: { productSet: { product: Object.assign({}, state.remote, { metafields: { nodes: state.metafields } }), userErrors: [] } } } };
    }
    if (query.includes('metafieldsSet')) {
      const list = variables.metafields || [];
      if (!list.every(m => m.ownerId === 'gid://shopify/Product/77')) return { json: { data: { metafieldsSet: { metafields: [], userErrors: [{ message: 'bad owner' }] } } } };
      state.metafields = list.map(m => ({ namespace: m.namespace, key: m.key, value: m.value }));
      return { json: { data: { metafieldsSet: { metafields: state.metafields.map(m => Object.assign({ id: 'mf' }, m)), userErrors: [] } } } };
    }
    throw new Error('Unexpected query: ' + query.slice(0, 50));
  } };
  return { client, state };
}

(async () => {
  console.log('\n== Product SEO / Metafields / Schema ==\n');
  ok(upload.deriveHandle('240W USB-C Cable', 'SKU-1') === '240w-usb-c-cable', '标题生成稳定 SEO handle');
  ok(upload.deriveHandle('中文标题', 'SKU-9') === 'sku-9', '英文标题为空时回退 SKU');
  const seo = upload.normalizeSeo({ metaTitle: '240W USB-C Cable | Brand', metaDescription: 'A verified product description for testing upload.' });
  ok(seo && seo.title === '240W USB-C Cable | Brand' && seo.description.length > 10, 'SEO 标题/描述标准化');
  ok(upload.validate({ approved: true, handle: 'h1', title: 'T', variants: [{ sku: 'S1', price: '1' }], metafields: [{ namespace: 'c3_specs', key: 'powerW', type: 'number_integer', value: '240' }] }).length === 0, '合法 metafields 通过校验');
  ok(upload.validate({ approved: true, handle: 'h1', title: 'T', variants: [{ sku: 'S1', price: '1' }], metafields: [{ namespace: 'Bad Namespace', key: 'x', type: 'bad', value: '1' }] }).length >= 2, '非法 metafield 被拒绝');
  const withSeo = { approved: true, handle: 'seo-product', title: '240W USB-C Cable', metaTitle: '240W USB-C Cable | Brand', metaDescription: 'Fast charging cable with verified product facts for online shoppers.', variants: [{ sku: 'SEO-1', price: '29.90', optionValues: [] }], images: [{ url: 'https://example.com/cable.jpg', alt: '240W cable' }], metafields: pi.toShopifyMetafields({ connectorFrom: 'USB-C', connectorTo: 'USB-C', powerW: 240, protocols: ['PD 3.1'], deviceTypes: ['phone', 'laptop'] }).metafields };
  const input = upload.buildInput(withSeo);
  ok(input.seo && input.seo.title === '240W USB-C Cable | Brand' && /verified product facts/.test(input.seo.description), '普通商品 buildInput 写入 SEO 字段');
  const m = mock();
  let r = await upload.upload('owner@example.com', m.client.shopDomain, withSeo, m.client);
  ok(r.ok && r.record.status === 'verified' && m.state.remote.handle === 'seo-product', '带 SEO 与 metafields 的商品上传成功', r);
  ok(m.state.metafields.length === 5 && m.state.metafields.some(x => x.namespace === 'c3_specs' && x.key === 'powerW' && x.value === '240'), 'c3_specs metafields 写入并回读', m.state.metafields);
  ok(upload.buildInput(withSeo).seo && !('metafields' in upload.buildInput(withSeo)), 'metafields 通过独立写入不混入 productSet.input');
  const mfTypes = pi.toShopifyMetafields({ connectorFrom: 'USB-C', connectorTo: 'USB-C', powerW: 240, dataRateGbps: 0.48, lengthCm: 100 }).metafields;
  ok(mfTypes.some(x => x.key === 'dataRateGbps' && x.type === 'number_decimal') && mfTypes.some(x => x.key === 'powerW' && x.type === 'number_integer'), '小数数据速率使用 number_decimal，功率/长度使用 number_integer', mfTypes);
  const review = require('./review-core');
  ok(review.contentHash({ title: 'T', desc: 'D', metaTitle: 'A' }) !== review.contentHash({ title: 'T', desc: 'D', metaTitle: 'B' }), 'SEO 标题/描述变化会使双签内容指纹失效');

  const sc = schema.buildProductSchema({ title: '240W USB-C Cable', desc: '<p>Fast charging cable</p>', priceUsd: 29.9, shopifySku: 'SEO-1', type: 'Cables', shopifyImages: [{ url: 'https://example.com/cable.jpg' }] }, { url: 'https://shop.example.com/products/seo-product' });
  ok(sc.ok && sc.schema['@type'] === 'Product' && sc.schema.offers.price === '29.9' && sc.schema.offers.priceCurrency === 'USD' && sc.schema.url.includes('/products/seo-product'), 'Product JSON-LD 生成标题/描述/SKU/Offer', sc);
  ok(!('aggregateRating' in sc.schema) && !('review' in sc.schema), '结构化数据不伪造评分/评论');
  ok(schema.buildProductSchema({}).ok === false, '缺少标题拒绝生成 schema');
  const scRich = schema.buildProductSchema({ title: 'Stoneware Tea Bowl', desc: 'Stoneware bowl for daily tea.', priceUsd: 28, tags: ['tea bowl', 'stoneware'], facts: { brand: 'Guixin Test', origin: 'China' }, size: '12 cm', use: 'daily tea', craft: 'wheel thrown', shopifyImages: [{ url: 'https://example.com/bowl.jpg' }] }, { url: 'https://shop.example.com/products/stoneware-tea-bowl' });
  ok(scRich.ok && scRich.schema.brand && scRich.schema.brand.name === 'Guixin Test' && scRich.schema.keywords === 'tea bowl, stoneware' && Array.isArray(scRich.schema.additionalProperty) && scRich.schema.additionalProperty.some(x => /Measurements/.test(x.name)) && scRich.schema.additionalProperty.some(x => /Origin/.test(x.name)), 'Product 结构化数据带入品牌、关键词与真实规格/用途/产地', scRich.schema);

  const sc100 = score.scoreContent({ title: 'How to choose a USB-C cable for laptops', content: '## Key facts\n' + 'x'.repeat(320), excerpt: 'A concise summary of what to check before buying a USB-C cable for your laptop.', meta_title: 'How to choose a USB-C cable for laptops', meta_description: 'A practical checklist covering power, data rate, video output and length when choosing a USB-C cable for laptops and monitors.', question: 'Which USB-C cable do I need for a laptop?', answer: 'Match the connector, charging power and data or video needs, then confirm the cable supports those standards.', reference: 'https://example.com/spec', alt_text: 'Black USB-C cable plugged into a laptop' });
  ok(sc100.ok && sc100.score === 100 && sc100.checks.every(c => c.ok), '内容 SEO/GEO/AEO 评分满分示例', sc100);
  const scBad = score.scoreContent({ title: 'x' });
  ok(scBad.ok && scBad.score < 50 && scBad.checks.some(c => !c.ok), '缺内容如实低分');
  const dp = require('./shopify-draft-push');
  const dCalls = [];
  const dClient = () => ({ request: async (_u, req) => {
    const b = JSON.parse(req.body); dCalls.push(b);
    if (/blogs\(/.test(b.query)) return { status: 200, json: { data: { shop: { name: 'Test Store' }, blogs: { nodes: [{ id: 'gid://shopify/Blog/1', handle: 'journal', title: 'Journal' }] } } } };
    if (/articleCreate/.test(b.query)) return { status: 200, json: { data: { articleCreate: { article: { id: 'gid://shopify/Article/9', handle: 'a', title: 'A', isPublished: false, blog: { handle: 'journal' } }, userErrors: [] } } } };
    if (/metafieldsSet/.test(b.query)) return { status: 200, json: { data: { metafieldsSet: {
      metafields: b.variables.metafields.map(({ namespace, key, value }, i) => ({ id: 'gid://shopify/Metafield/' + (i + 1), namespace, key, value })), userErrors: []
    } } } };
    throw new Error('unexpected');
  } });
  const artOut = await dp.pushDraft({ owner: 'o@example.com', shopDomain: 'seo-test.myshopify.com', type: 'article', vaultResolve: async () => ({ accessToken: 't' }), clientFactory: dClient, fields: { title: 'My article title', content: 'Body', meta_title: 'MT title', meta_description: 'MD description' } });
  const mfCall = dCalls.find(c => /metafieldsSet/.test(c.query));
  ok(artOut.ok && artOut.seoWritten === true && artOut.structuredDataWritten === true && artOut.warnings.length === 0 && mfCall && mfCall.variables.metafields.some(m => m.namespace === 'global' && m.key === 'title_tag' && m.value === 'MT title') && mfCall.variables.metafields.some(m => m.key === 'description_tag') && mfCall.variables.metafields.some(m => m.namespace === 'guixin_seo' && m.key === 'structured_data' && /BlogPosting/.test(m.value)), '文章草稿 SEO 标题/描述与 BlogPosting 结构化数据成功写回', artOut);
  const collectionCalls = [];
  const collectionClient = () => ({ request: async (_u, req) => {
    const b = JSON.parse(req.body); collectionCalls.push(b);
    if (/CollectionByHandle/.test(b.query)) {
      if (b.variables.handle !== 'incense-morning') return { status: 200, json: { data: { shop: { name: 'Test Store', primaryDomain: { url: 'https://seo-test.myshopify.com' } }, collectionByHandle: null } } };
      return { status: 200, json: { data: { shop: { name: 'Test Store', primaryDomain: { url: 'https://seo-test.myshopify.com' } }, collectionByHandle: { id: 'gid://shopify/Collection/42', handle: 'incense-morning', title: 'Morning Incense', seo: { title: '', description: '' } } } } };
    }
    if (/collectionUpdate/.test(b.query)) {
      const input = b.variables.input;
      return { status: 200, json: { data: { collectionUpdate: { collection: { id: input.id, handle: 'incense-morning', title: 'Morning Incense', seo: input.seo || { title: '', description: '' }, descriptionHtml: input.descriptionHtml || '' }, userErrors: [] } } } };
    }
    if (/metafieldsSet/.test(b.query)) {
      const m = b.variables.metafields || [];
      return { status: 200, json: { data: { metafieldsSet: { metafields: m.map(({ namespace, key, value }, i) => ({ id: 'cmf' + i, namespace, key, value })), userErrors: [] } } } };
    }
    throw new Error('unexpected collection query');
  } });
  const col = await dp.pushDraft({ owner: 'o@example.com', shopDomain: 'seo-test.myshopify.com', type: 'collection', vaultResolve: async () => ({ accessToken: 't' }), clientFactory: collectionClient, fields: { title: 'Morning Incense', content: '## Calm mornings\nA soft blend for slow starts.', meta_title: 'Morning Incense | Store', meta_description: 'A soft incense blend for calm morning routines and slow starts.', collection_handle: 'incense-morning' } });
  ok(col.ok && col.updatedExisting === true && col.seoWritten === true && col.structuredDataWritten === true, '已有集合更新 SEO 描述并写入 CollectionPage 结构化数据', col);
  ok(collectionCalls.some(c => /collectionUpdate/.test(c.query)) && !collectionCalls.some(c => /collectionCreate/.test(c.query)), '集合只更新已有记录，不新建集合');
  const colMissing = await dp.pushDraft({ owner: 'o@example.com', shopDomain: 'seo-test.myshopify.com', type: 'collection', vaultResolve: async () => ({ accessToken: 't' }), clientFactory: collectionClient, fields: { title: 'Missing', content: 'Body', collection_handle: 'no-such-collection' } });
  ok(!colMissing.ok && colMissing.code === 'COLLECTION_NOT_FOUND', '不存在的集合明确拒绝，不自动创建', colMissing);
  const colNoHandle = await dp.pushDraft({ owner: 'o@example.com', shopDomain: 'seo-test.myshopify.com', type: 'collection', vaultResolve: async () => ({ accessToken: 't' }), clientFactory: collectionClient, fields: { title: 'Missing', content: 'Body' } });
  ok(!colNoHandle.ok && colNoHandle.code === 'COLLECTION_HANDLE_REQUIRED', '集合缺少 handle 时拒绝');
  const apiSource = fs.readFileSync(path.join(__dirname, 'platform-api.js'), 'utf8');
  ok(['/api/copy/seo-score', '/api/seo/product-schema', '/api/shopify/queue'].every(x => apiSource.includes(x)), '平台 API 已接入 SEO 评分与商品 schema 路由');

  fs.rmSync(tmp, { recursive: true, force: true });
  console.log('\n======== 结果：PASS ' + pass + ' / FAIL ' + fail + ' ========');
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
