'use strict';
const fs = require('fs');
const path = require('path');
const tmp = path.join(__dirname, '.test-merchant-landing-data');
fs.rmSync(tmp, { recursive: true, force: true });
process.env.OPC_DATA_DIR = tmp;
const landing = require('./merchant-landing');
let pass = 0, fail = 0;
function ok(c, name, extra) { if (c) { pass++; console.log('  ✓ ' + name); } else { fail++; console.log('  ✗ ' + name + (extra !== undefined ? ' :: ' + JSON.stringify(extra).slice(0, 260) : '')); } }

(async () => {
  console.log('\n== Merchant Landing Pages ==\n');
  ok(landing.templates().length >= 7, '行业模板可选', landing.templates().length);
  ok(landing.save('lang@example.com', { templateSlug: 'electronics', brandName: 'Lang Bad', publicSlug: 'lang-bad', title: 'Lang Bad', lang: 'ja-JP' }).code === 'LANGUAGE_UNSUPPORTED', '拒绝非联合国官方语言');
  const zhLanding = landing.save('lang@example.com', { templateSlug: 'electronics', brandName: '中文品牌', publicSlug: 'zh-brand', title: '中文落地页', lang: 'zh-CN' });
  ok(zhLanding.ok && zhLanding.page.lang === 'zh-CN' && /<html lang="zh-CN"/.test(landing.render(zhLanding.page)), '支持联合国六种语言中的中文落地页');
  ok(landing.save('owner@example.com', { templateSlug: 'no-such-template' }).code === 'LANDING_TEMPLATE_REQUIRED', '必须选择有效行业模板');
  const saved = landing.save('owner@example.com', {
    templateSlug: 'electronics', brandName: 'Acme Cables', publicSlug: 'acme-cables', title: 'Cables built for daily carry',
    subtitle: 'Verified specs for charging, data and travel.', imageUrl: 'https://cdn.example.com/cable.jpg',
    ctaLabel: 'Ask a question', ctaUrl: 'https://acme.example.com/contact',
    faqs: [{ q: 'What does this page include?', a: 'A template-based landing page with merchant-provided facts.' }]
  });
  ok(saved.ok && saved.page.status === 'draft' && saved.previewPath === '/l/acme-cables', '保存落地页为草稿并返回预览路径', saved);
  const id = saved.page.id;
  ok(landing.getPublic('acme-cables') === null, '草稿不会公开访问');
  const dup = landing.save('other@example.com', { templateSlug: 'electronics', brandName: 'Other', publicSlug: 'acme-cables', title: 'Other' });
  ok(dup.ok === false && dup.code === 'LANDING_SLUG_TAKEN', '不同账号不能占用同一公开短名');
  ok(landing.list('owner@example.com').length === 1 && landing.list('other@example.com').length === 0, '落地页按账号隔离');
  const pub = landing.publishLocal('owner@example.com', id);
  ok(pub.ok && pub.url.endsWith('/l/acme-cables'), '发布到平台域名', pub);
  const rec = landing.getPublic('acme-cables');
  ok(rec && rec.id === id, '发布后可公开读取');
  const html = landing.render(rec);
  ok(html && html.includes('rel="canonical" href="https://global.guixinkeji.cn/l/acme-cables"') && html.includes('Cables built for daily carry') && html.includes('FAQPage') && html.includes('Acme Cables'), '落地页包含 canonical/标题/品牌/FAQ 结构化数据');
  ok(!html.includes('CUTE 3C 示例') && !html.includes('/uploads/cutetalkers/products/'), '商家落地页不沿用示例品牌与示例产品图', html && html.slice(0, 200));
  ok(html.includes('https://cdn.example.com/cable.jpg'), '使用商家提供的真实主图');
  const edit = landing.save('owner@example.com', { id, templateSlug: 'electronics', brandName: 'Acme Cables', publicSlug: 'acme-cables', title: 'Updated headline' });
  ok(edit.ok && edit.page.title === 'Updated headline' && edit.page.status === 'published', '更新资料保留已发布状态');
  ok(landing.save('other@example.com', { id, templateSlug: 'electronics', title: 'hijack' }).code === 'LANDING_NOT_FOUND', '不能修改他人落地页');
  ok(landing.save('owner@example.com', { id, templateSlug: 'electronics', imageUrl: 'javascript:alert(1)' }).code === 'LANDING_URL_INVALID', '非法主图地址被拒绝');
  ok(landing.save('owner@example.com', { id, templateSlug: 'electronics', ctaUrl: 'http://unsafe.example.com' }).code === 'LANDING_URL_INVALID', '非加密按钮链接被拒绝');

  const calls = [];
  const pages = [];
  let nextPage = 8;
  function seoReceipt(page) {
    const read = key => page.metafields.find(m => m.namespace === 'global' && m.key === key);
    return { seoTitle: read('title_tag'), seoDescription: read('description_tag') };
  }
  const mockClient = { request: async (_u, req) => {
    const { query, variables } = JSON.parse(req.body);
    calls.push({ query, variables });
    if (query.includes('query LandingPagesLookup')) return { json: { data: { pages: { nodes: pages, pageInfo: { hasNextPage: false } } } } };
    if (query.includes('mutation CreateLandingPage')) {
      const page = { id: 'gid://shopify/Page/' + (nextPage++), handle: variables.page.handle, title: variables.page.title, isPublished: variables.page.isPublished, ...seoReceipt(variables.page) };
      pages.push(page);
      return { json: { data: { pageCreate: { page, userErrors: [] } } } };
    }
    if (query.includes('mutation UpdateLandingPage')) {
      const hit = pages.find(x => x.id === variables.id);
      if (hit) Object.assign(hit, { handle: variables.page.handle, title: variables.page.title, isPublished: variables.page.isPublished, ...seoReceipt(variables.page) });
      return { json: { data: { pageUpdate: { page: hit || { id: variables.id, handle: variables.page.handle, title: variables.page.title, isPublished: variables.page.isPublished, ...seoReceipt(variables.page) }, userErrors: [] } } } };
    }
    throw new Error('Unexpected query');
  } };
  const deps = { vaultResolve: async () => ({ accessToken: 't' }), clientFactory: () => mockClient };
  const savedShop = landing.save('owner2@example.com', { templateSlug: 'electronics', brandName: 'Shop Brand', publicSlug: 'shop-brand', title: 'Shop page', shopDomain: 'shop-brand.myshopify.com' });
  ok(savedShop.ok && savedShop.page.shopDomain === 'shop-brand.myshopify.com' && savedShop.page.status === 'draft', '保存店铺域名并保持草稿');
  const shopDraftPub = await landing.publishShopify('owner2@example.com', savedShop.page.id, { publish: false }, deps);
  ok(shopDraftPub.ok && shopDraftPub.page.status === 'draft' && landing.getPublic('shop-brand') === null && /admin\.shopify\.com\/store\/shop-brand\/pages\//.test(shopDraftPub.page.shopifyPage.adminUrl), '发布 Shopify 草稿不会暴露平台页面，并返回后台链接', shopDraftPub);
  const shopPub = await landing.publishShopify('owner@example.com', id, { shopDomain: 'acme.myshopify.com', publish: false }, deps);
  ok(shopPub.ok && /^gid:\/\/shopify\/Page\/\d+$/.test(shopPub.shopify.id) && shopPub.shopify.url === 'https://acme.myshopify.com/pages/landing-acme-cables', '创建 Shopify 页面（草稿）', shopPub);
  const createCall = calls.find(c => c.query.includes('mutation CreateLandingPage') && c.variables.page.handle === 'landing-acme-cables');
  ok(createCall && !Object.hasOwn(createCall.variables.page, 'seo') && !/\bseo\s*\{/.test(createCall.query) && seoReceipt(createCall.variables.page).seoTitle.value === edit.page.seoTitle && seoReceipt(createCall.variables.page).seoDescription.value === edit.page.seoDescription && !!edit.page.seoTitle && !!edit.page.seoDescription && createCall.variables.page.isPublished === false && /<h1>Updated headline<\/h1>/.test(createCall.variables.page.body), 'Shopify 页面带 SEO 标题/描述与正文', createCall && createCall.variables.page);
  const shopPub2 = await landing.publishShopify('owner@example.com', id, { shopDomain: 'acme.myshopify.com', publish: true }, deps);
  const updateCall = calls.filter(c => c.query.includes('mutation UpdateLandingPage')).pop();
  ok(shopPub2.ok && shopPub2.shopify.isPublished === true && updateCall && updateCall.variables.id === shopPub.shopify.id && updateCall.variables.page.isPublished === true, '已有 Shopify 页面改为更新并可发布', shopPub2);
  ok((await landing.publishShopify('other@example.com', id, { shopDomain: 'acme.myshopify.com' }, deps)).code === 'LANDING_NOT_FOUND', '不能发布他人落地页');
  ok((await landing.publishShopify('owner@example.com', id, { shopDomain: 'bad' }, deps)).ok === false, '非法店铺域名拒绝发布');

  const api = fs.readFileSync(path.join(__dirname, 'platform-api.js'), 'utf8');
  const routes = ['/api/landing/templates', '/api/landing/pages', '/api/landing/pages/publish-local', '/api/landing/pages/remove', '/api/landing/pages/publish-shopify'];
  ok(routes.every(r => api.includes(r)) && api.includes('merchantLanding.getPublic'), '平台 API 已接入落地页管理与公开 /l/ 路由');

  fs.rmSync(tmp, { recursive: true, force: true });
  console.log('\n======== 结果：PASS ' + pass + ' / FAIL ' + fail + ' ========');
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
