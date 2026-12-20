'use strict';
// Runs from test-shopify-embedded-billing against the real HTTP server and
// isolated file store. Only App Bridge and Shopify's APIs are fixtures.
const vm = require('vm');
const { createSandbox } = require('./mini-dom');

function documentLink(window, part) {
  return !!window.document.querySelector('a[href*="' + part + '"]');
}

function shopify(query, v, log) {
  const pageInfo = { hasNextPage: false };
  if (query.includes('GuixinOrders')) {
    if (log.noOrders) return { errors: [{ extensions: { code: 'ACCESS_DENIED' } }], data: { orders: null } };
    return { data: { orders: { pageInfo, nodes: [{
      id: 'gid://shopify/Order/8', name: '#8', displayFinancialStatus: 'PARTIALLY_REFUNDED',
      displayFulfillmentStatus: 'FULFILLED', currencyCode: 'USD', email: 'private@example.test',
      lineItems: { nodes: [{ id: 'gid://shopify/LineItem/7', sku: 'SKU-1', quantity: 1 }] },
      totalPriceSet: { shopMoney: { amount: '20.00' } }, totalRefundedSet: { shopMoney: { amount: '2.00' } },
      refunds: [{ id: 'gid://shopify/Refund/11' }]
    }] } } };
  }
  if (query.includes('GuixinProducts')) return { data: { products: { pageInfo, nodes: [{
    id: 'gid://shopify/Product/9', title: 'Linen bag', handle: 'linen-bag', status: 'ACTIVE',
    descriptionHtml: '<p>Blue linen</p>', variants: { nodes: [{ id: 'gid://shopify/ProductVariant/3',
      sku: 'SKU-1', price: '20.00', inventoryQuantity: 7 }] }
  }] } } };
  if (query.includes('stagedUploadsCreate')) {
    log.staged = v.input[0];
    return { data: { stagedUploadsCreate: { userErrors: [], stagedTargets: [{
      url: 'https://shopify-staged-uploads.storage.googleapis.com/', resourceUrl: 'https://cdn.shopify.com/fixture/image.png',
      parameters: [{ name: 'key', value: 'fixture' }]
    }] } } };
  }
  if (query.includes('mutation DraftProduct')) {
    log.product = v.input;
    log.media = v.media;
    log.products = (log.products || 0) + 1;
    return { data: { productCreate: { userErrors: [], product: { ...v.input, id: 'gid://shopify/Product/49', handle: 'blue' } } } };
  }
  if (query.includes('query DraftBlogs')) return { data: { shop: { name: 'QA' },
    blogs: { pageInfo, nodes: [{ id: 'gid://shopify/Blog/10', handle: 'news' }] } } };
  if (query.includes('mutation DraftArticle')) {
    log.article = v.article;
    return { data: { articleCreate: { userErrors: [], article: { ...v.article, id: 'gid://shopify/Article/23',
      handle: 'guide', blog: { handle: 'news' } } } } };
  }
  if (query.includes('mutation DraftSeo')) return { data: { metafieldsSet: { userErrors: [], metafields: v.metafields } } };
  if (query.includes('query LandingPagesLookup')) return { data: { pages: { nodes: [], pageInfo } } };
  if (query.includes('pageCreate(')) {
    log.page = v.page;
    return { data: { pageCreate: { userErrors: [], page: { ...v.page, id: 'gid://shopify/Page/6',
      seoTitle: v.page.metafields[0], seoDescription: v.page.metafields[1] } } } };
  }
  return null;
}

async function run({ httpReq, goodToken, SHOP, ok, fakeCaptured: log, setPlan }) {
  const css = await httpReq('GET', '/css/embedded.css');
  const script = await httpReq('GET', '/js/embedded.js');
  const page = await httpReq('GET', '/shopify/app?shop=' + SHOP);
  ok(css.status === 200 && script.status === 200 && css.raw.includes('@media') && css.raw.includes('72px') &&
    css.raw.includes(':focus-visible'), '嵌入端真实提供断点样式、键盘焦点与底部留白');
  if (css.status !== 200 || !page.raw.includes('id="home"')) return;
  const w = createSandbox(), d = w.document;
  w.localStorage = w.sessionStorage = undefined;
  let tokens = 0, requests = 0;
  w.shopify = {
    idToken: async () => { tokens++; return goodToken; },
    reviews: { request: async () => { log.reviews = (log.reviews || 0) + 1; return { success: true, code: 'success', message: 'Review modal shown' }; } }
  };
  w.location.search = '?shop=' + SHOP + '&embedded=1';
  w.document.body.innerHTML = '<main id="home"></main>';
  let navigation, detail, token, unsafe;
  w.open = (url, dest) => { navigation = { url, dest }; };
  w.fetch = async (path, options = {}) => {
    if (!path.startsWith('/api/') || options.referrerPolicy !== 'no-referrer' || options.credentials !== 'omit') unsafe = true;
    const header = options.headers.Authorization.replace(/^Bearer /, '');
    requests++;
    const embedded = options.headers['X-Guixin-Session'];
    if (header !== goodToken || (path !== '/api/shopify/app/session' && !embedded)) unsafe = true;
    const r = await httpReq(options.method || 'GET', path, options.body, embedded || header);
    if (path === '/api/shopify/app/session') token = r.body.token;
    if (path.startsWith('/api/stores/overview')) detail = r;
    return { status: r.status, ok: r.status === 200, json: async () => r.body };
  };
  const el = id => d.querySelector('#' + id);
  const click = id => { if (!el(id)) throw Error('Missing UI control: ' + id); el(id).click(); };
  const until = async (check, label) => {
    for (let i = 0; i < 500; i++) {
      if (check()) return;
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    throw Error('UI step did not complete: ' + label);
  };
  const content = () => el('home').textContent;
  setPlan('error');
  vm.runInNewContext(script.raw, w);
  await until(() => el('retry'), 'billing unavailable');
  ok(!el('plan') && !el('sync') && /verify/i.test(content()), '未知订阅仅重试，不引导重复购买');
  setPlan(false);
  click('retry');
  await until(() => el('plan'), 'hosted plan');
  click('plan');
  ok(navigation?.dest === '_top' && /\/charges\/guixin-connector\/pricing_plans$/.test(navigation.url) &&
    content().includes('$5.00') && content().includes('180 days') && !/ends 30 days later/.test(content()) &&
    !el('sync'), '未订阅时仅顶层跳转，告知剩余试用天数可能折算');
  setPlan(true);
  click('retry');
  await until(() => el('sync') && detail?.body?.total?.orders === 1 && content().includes('Linen bag'), 'first sync');
  ok(!unsafe && !detail.raw.includes('private@example') && !('email' in detail.body.orders[0]) &&
    detail.body.total.netByCurrency.USD === 18 && detail.body.connection?.webhooksReady &&
    detail.body.products[0].shopifyVariants[0].inventoryQuantity === 7, '嵌入工作台首次自动同步、库存、退款、净额，订单不返回收件信息');
  const privacy = await httpReq('GET', '/api/shopify/compliance/requests', null, token);
  ok(privacy.status === 200 && Array.isArray(privacy.body.requests), '嵌入端可查看本店的顾客数据请求');
  const plans = await httpReq('GET', '/api/plans', null, token);
  ok(plans.status === 403, 'Shopify 用户不进入 GLOBAL 套餐体系');
  ok(!!el('cancelPlan') && !!el('reviewApp') && /Unsubscribe|取消订阅/i.test(content()) &&
    /Manage or uninstall in Shopify|在 Shopify 管理或卸载/.test(content()) &&
    script.raw.includes('settings/apps') && !script.raw.includes('app_installations/app/guixin-connector'), '订阅管理与卸载使用 Shopify 的应用设置入口');
  click('cancelPlan');
  ok(el('openSettings') && /Settings.*Apps/.test(content()),
    '先解释取消流程，不把套餐选择页面误当成取消确认');
  if (el('openSettings')) click('openSettings');
  ok(navigation?.dest === '_top' && navigation.url.endsWith('/settings/apps'), '订阅取消跳转本店应用设置，不重新购买');
  const reviewBefore = log.reviews || 0;
  click('reviewApp');
  await until(() => el('reviewApp') && content().includes('Review window opened'), 'review prompt');
  ok((log.reviews || 0) === reviewBefore + 1, '评价按钮调用 Shopify 原生 Reviews API');
  ok(el('like-0') && el('like-0').getAttribute('aria-pressed') === 'false', '商品支持喜欢收藏按钮');
  const likesBefore = await httpReq('GET', '/api/shopify/app/likes', null, token);
  click('like-0');
  await until(() => el('like-0') && el('like-0').getAttribute('aria-pressed') === 'true', 'like toggle');
  const liked = await httpReq('GET', '/api/shopify/app/likes', null, token);
  ok(liked.status === 200 && Array.isArray(liked.body.ids) && liked.body.ids.length === likesBefore.body.ids.length + 1, '喜欢状态按店铺持久化保存');
  click('toggleLiked');
  ok(!!el('toggleLiked') && /Show all|显示全部/.test(el('toggleLiked').textContent), '支持只看已喜欢商品');
  click('toggleLiked');
  click('language');
  ok(content().includes('同步'), '中文工作台切换不重新授权');
  click('language');
  click('product');
  el('imageUrl').value = 'https://images.example.org/bag.jpg';
  el('title').value = 'Blue bag';
  el('content').value = 'Linen bag in blue.';
  click('prepare');
  ok(el('meta_title').value === 'Blue bag' && el('meta_description').value === 'Linen bag in blue.', '只按已知事实生成可编辑的 SEO 字段');
  click('save');
  await until(() => content().includes('Draft saved'), 'save');
  const saved = await httpReq('GET', '/api/copy/drafts', null, token);
  ok(saved.body?.drafts?.product?.output?.title === 'Blue bag' && !log.products, '本地保存不创建 Shopify 商品');
  click('push');
  await until(() => el('review'), 'product');
  click('review');
  ok(log.product?.status === 'DRAFT' && log.product?.seo?.title === 'Blue bag' && log.products === 1 &&
    navigation.url.endsWith('/products/49'), '商品草稿与 SEO 写入并跳转 Shopify，未发布');
  ok(log.media?.[0].originalSource === 'https://images.example.org/bag.jpg' && log.media[0].mediaContentType === 'IMAGE', '商家提供的主图随商品草稿发送');
  el('title').value = 'Changed title';
  el('title').dispatchEvent({ type: 'input' });
  ok(el('review')?.hidden && el('received')?.hidden && !el('push')?.disabled, '编辑后的新草稿不能显示旧回执或误导已发送');
  el('title').value = 'Blue bag';
  el('title').dispatchEvent({ type: 'input' });
  ok(el('review') && !el('review').hidden && el('push').disabled, '恢复原内容后回执可用，不重复发送');
  const again = await httpReq('POST', '/api/copy/push-draft', {
    type: 'product', shop: SHOP, fields: saved.body.drafts.product.output
  }, token);
  ok(again.body?.id === '49' && again.body?.reused === true && log.products === 1, '网络重试同一草稿复用回执，不重复创建');
  ok(!!el('photo') && !!el('quality'), '商品编辑器支持本地照片和准备度说明');
  if (el('photo')) {
    const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';
    const invalid = await httpReq('POST', '/api/copy/push-draft', {
      type: 'product', shop: SHOP, fields: { title: 'Test', content: 'Test product' },
      photo: 'data:image/png;base64,bm90LWEtaW1hZ2U='
    }, token);
    ok(invalid.status === 422 && log.products === 1 && !log.staged, '不支持的图片在调用写入前拒绝');
    w.FileReader = class { readAsDataURL() { this.result = 'data:image/png;base64,' + png; this.onload(); } };
    el('imageUrl').value = '';
    el('title').value = 'Green bag';
    el('photo').files = [{ type: 'image/png', name: 'private.png', size: 68 }];
    el('photo').dispatchEvent({ type: 'change' });
    await until(() => !el('push').disabled, 'photo selected');
    el('photo').files = [{ type: 'application/pdf', name: 'wrong.pdf', size: 68 }];
    el('photo').dispatchEvent({ type: 'change' });
    await until(() => !el('push').disabled, 'invalid replacement');
    ok(!el('clearPhoto') && /4 MB/.test(content()), '错误替换图片后不能把上张商品图误传给新草稿');
    el('photo').files = [{ type: 'image/png', name: 'private.png', size: 68 }];
    el('photo').dispatchEvent({ type: 'change' });
    await until(() => !el('push').disabled, 'replace accepted');
    click('push');
    await until(() => log.products === 2 && el('review') && !el('review').disabled, 'photo upload');
    ok(log.staged?.resource === 'IMAGE' && log.staged.filename !== 'private.png' && log.uploaded &&
      log.media[0].originalSource === 'https://cdn.shopify.com/fixture/image.png', '本地图片从受控上传到商品媒体，未传商家私有文件名');
    const textOnly = await httpReq('GET', '/api/copy/drafts', null, token);
    ok(!textOnly.raw.includes(png) && !textOnly.raw.includes('private.png'), '未将原图或本地文件名写入工作区草稿');
  }
  click('article');
  el('title').value = 'Bag guide';
  el('content').value = 'Blue linen.';
  el('blog_handle').value = 'news';
  el('tags').value = 'Guide, Linen';
  click('push');
  await until(() => el('review') && log.article, 'article');
  ok(log.article.isPublished === false && log.article.blogId.endsWith('/10') && log.article.tags.length === 2, '文章正确选择博客栏目与标签且保持隐藏');
  click('page');
  el('brandName').value = 'QA';
  el('title').value = 'Blue bags';
  el('content').value = 'Explore blue linen bags.';
  click('push');
  await until(() => el('review') && log.page, 'page');
  ok(log.page.isPublished === false && log.page.body.includes('blue linen bags'), '落地页存档、写入并验证为 Shopify 未发布页面');
  click('overview');
  ok(!!el('privacyRequests'), '商家能从工作区打开店铺的隐私请求');
  log.noOrders = true;
  click('sync');
  await until(() => el('syncIssue'), 'partial sync');
  ok(!unsafe && tokens === requests && requests > 8, '每次 API 请求都通过 App Bridge 获取当次 ID 凭据');
  ok(content().includes('Linen bag') && !content().includes('private@example'), '订单未获权限时展示同步警告并保留商品');
}
module.exports = { run, shopify };

// Standalone error-path contract; run() above exercises the HTTP happy path.
if (require.main === module) {
  const assert = require('node:assert/strict');
  const source = require('node:fs').readFileSync(require('node:path').resolve(__dirname, '../app/js/embedded.js'), 'utf8');
  (async () => {
    for (const [code, hint] of [['SHOPIFY_SHOP_ALREADY_BOUND', 'workspace'], ['SHOPIFY_SCOPES_MISSING', 'permissions']]) {
      const window = createSandbox();
      window.document.body.innerHTML = '<main id="home"></main>';
      window.shopify = { idToken: async () => 'fixture' };
      const calls = [];
      window.fetch = async path => {
        calls.push(path);
        return { ok: false, status: 409, json: async () => ({ code, msg: 'raw upstream detail' }) };
      };
      vm.runInNewContext(source, window);
      await new Promise(resolve => setImmediate(resolve));
      const root = window.document.querySelector('#home');
      assert.deepEqual(calls, ['/api/shopify/app/session']);
      assert.ok(root.textContent.includes(hint) && root.querySelector('#retry'));
      assert.ok(!root.querySelector('#plan') && !root.querySelector('#sync') && !root.textContent.includes('raw upstream detail'));
    }
    console.log('Shopify App Home — workspace and permission states: PASS');
  })().catch(error => { console.error(error); process.exitCode = 1; });
}
