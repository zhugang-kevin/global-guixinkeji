'use strict';
/* 独立站交付模块：数据隔离、自动检查、人工项、页面生成。
   全部用注入的 Shopify 客户端，不发起真实网络请求。 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const { dataDir: tmp } = require('./test-isolate');

const D = require('./shopify-delivery-core');

// 端点覆盖引用：GET/POST /api/shopify/delivery 以及 :id/check、:id/pages、:id/manual
const ROUTE_REFS = ['/api/shopify/delivery', '/api/delivery/intake'];

const owner = 'merchant@example.com';
const other = 'other@example.com';
const shop = 'delivery-test.myshopify.com';
let pass = 0, fail = 0;
const ok = (c, n, d) => {
  if (c) { pass++; console.log('  ✓ ' + n); }
  else { fail++; console.log('  ✗ ' + n + (d !== undefined ? '   [' + JSON.stringify(d).slice(0, 300) + ']' : '')); }
};

const allScopes = [
  'read_products', 'write_products', 'read_publications', 'write_publications',
  'read_orders', 'read_inventory', 'write_inventory', 'write_content', 'write_online_store_navigation', 'read_themes', 'write_themes'
];
const allPages = ['about', 'faq', 'shipping', 'returns', 'privacy', 'terms', 'contact', 'compatibility'].map((h, i) => ({
  id: 'gid://shopify/Page/' + (i + 1), handle: h, title: h, isPublished: true
}));
const allTopics = [
  'PRODUCTS_CREATE', 'PRODUCTS_UPDATE', 'PRODUCTS_DELETE',
  'ORDERS_CREATE', 'ORDERS_UPDATED', 'ORDERS_PAID', 'ORDERS_CANCELLED', 'ORDERS_EDITED',
  'ORDERS_FULFILLED', 'ORDERS_PARTIALLY_FULFILLED', 'REFUNDS_CREATE', 'APP_UNINSTALLED', 'APP_SUBSCRIPTIONS_UPDATE'
];

function connectionPage(nodes, after, size) {
  const list = nodes || [];
  if (!size) return { nodes: list, pageInfo: { hasNextPage: false, endCursor: null } };
  const start = Math.max(0, Number(after) || 0);
  const end = Math.min(list.length, start + Number(size));
  return {
    nodes: list.slice(start, end),
    pageInfo: { hasNextPage: end < list.length, endCursor: end < list.length ? String(end) : null }
  };
}

function mockClient(opts) {
  const o = opts || {};
  const calls = [];
  const requests = [];
  const remoteFiles = new Map(Object.entries(o.seedFiles || {}).map(([filename, value]) => [filename, { type: 'TEXT', value: String(value) }]));
  const jobPolls = new Map();
  const createdThemes = [];
  let jobSeq = 0;
  const themeNodes = () => (o.themes || [{ id: 'gid://shopify/OnlineStoreTheme/1', name: 'Horizon', role: 'MAIN' }])
    .map(theme => Object.assign({}, theme, {
      role: o.targetPromoted && String(theme.id).endsWith('/2') ? 'MAIN' : theme.role,
      processing: o.themeProcessing === true,
      processingFailed: o.themeProcessingFailed === true
    })).concat(createdThemes.map(theme => Object.assign({}, theme, {
      role: o.targetPromoted && String(theme.id).endsWith('/2') ? 'MAIN' : theme.role,
      processing: o.themeProcessing === true,
      processingFailed: o.themeProcessingFailed === true
    }))).filter(theme => !o.targetRemoved || !String(theme.id).endsWith('/2'));
  const themePage = (after) => {
    if (o.themeCursorInvalid) return { nodes: themeNodes(), pageInfo: { hasNextPage: true, endCursor: '0' } };
    return connectionPage(themeNodes(), after, o.themePageSize);
  };
  return {
    calls,
    requests,
    remoteFiles,
    async request(pathname, options) {
      const q = String((options && options.body) || '');
      const variables = JSON.parse(q).variables || {};
      calls.push(q.slice(0, 60));
      requests.push({ query: q, variables });
      if (q.includes('DeliveryScopes')) return { json: { data: { currentAppInstallation: { accessScopes: (o.scopes || allScopes).map(handle => ({ handle })) } } } };
      if (q.includes('DeliveryNavScopes')) return { json: { data: { currentAppInstallation: { accessScopes: (o.scopes || allScopes).map(handle => ({ handle })) } } } };
      if (q.includes('DeliveryNavShop')) return { json: { data: { shop: { primaryDomain: { host: 'shop.example.com' } } } } };
      if (q.includes('DeliveryThemeScopes')) return { json: { data: { currentAppInstallation: { accessScopes: (o.scopes || allScopes).map(handle => ({ handle })) } } } };
      if (q.includes('DeliveryLiveTheme')) return { json: { data: { themes: { nodes: themeNodes() } } } };
      if (q.includes('DeliveryThemeFile')) {
        if (o.sectionError) return { json: { data: { themeFilesUpsert: { upsertedThemeFiles: [], userErrors: [{ field: ['files'], message: 'section rejected' }] } } } };
        for (const file of variables.files) remoteFiles.set(file.filename, file.body);
        const id = 'gid://shopify/Job/section-' + (++jobSeq);
        jobPolls.set(id, 0);
        return { json: { data: { themeFilesUpsert: { upsertedThemeFiles: variables.files.map(file => ({ filename: file.filename })), job: { id }, userErrors: [] } } } };
      }
      if (q.includes('DeliveryThemeDuplicate')) {
        const newTheme = { id: 'gid://shopify/OnlineStoreTheme/2', name: 'Copy of Horizon', role: 'UNPUBLISHED' };
        createdThemes.push(newTheme);
        return { json: { data: { themeDuplicate: { newTheme, userErrors: [] } } } };
      }
      if (q.includes('DeliveryThemeRename')) return { json: { data: { themeUpdate: { theme: { id: 'gid://shopify/OnlineStoreTheme/2', name: variables.name, role: 'UNPUBLISHED' }, userErrors: [] } } } };
      if (q.includes('DeliveryJob')) {
        const id = variables.id;
        const count = (jobPolls.get(id) || 0) + 1;
        jobPolls.set(id, count);
        return { json: { data: { job: { id, done: o.jobNeverDone !== true && count > (o.jobPollsBeforeDone || 0) } } } };
      }
      if (q.includes('DeliveryThemeReadback')) {
        let nodes = Array.from(remoteFiles, ([filename, body]) => ({
          filename,
          checksumMd5: require('crypto').createHash('md5').update(body.value, body.type === 'TEXT' ? 'utf8' : 'base64').digest('hex'),
          body: body.type === 'TEXT'
            ? { __typename: 'OnlineStoreThemeFileBodyText', content: body.value }
            : { __typename: 'OnlineStoreThemeFileBodyBase64', contentBase64: body.value }
        }));
        if (o.readbackMissing && nodes.length) nodes = nodes.slice(1);
        if (o.readbackMismatch && nodes.length) {
          nodes = nodes.slice();
          nodes[0] = Object.assign({}, nodes[0], { body: { __typename: 'OnlineStoreThemeFileBodyText', content: 'tampered' } });
        }
        return { json: { data: { theme: {
          id: variables.id,
          name: 'Guixin Template - 测试客户',
          role: o.readbackRole || 'UNPUBLISHED',
          processing: o.themeProcessing === true,
          processingFailed: o.themeProcessingFailed === true,
          files: { nodes, userErrors: o.readbackUserErrors || [], pageInfo: { hasNextPage: false, endCursor: null } }
        } } } };
      }
      if (q.includes('DeliveryThemePackageFiles')) {
        if (o.sectionError && variables.files.some(file => file.filename.startsWith('sections/'))) return { json: { data: { themeFilesUpsert: { upsertedThemeFiles: [], userErrors: [{ field: ['files'], message: 'section rejected' }] } } } };
        if (o.packageError) return { json: { data: { themeFilesUpsert: { upsertedThemeFiles: [], userErrors: [{ field: ['files'], message: 'file rejected' }] } } } };
        let accepted = variables.files.slice();
        if (o.receiptFilter) accepted = accepted.filter(o.receiptFilter);
        for (const file of accepted) remoteFiles.set(file.filename, file.body);
        if (o.promoteTargetAfterFirstPackageWrite) o.targetPromoted = true;
        if (o.removeTargetAfterFirstPackageWrite) o.targetRemoved = true;
        if (o.themeListErrorAfterFirstPackageWrite) o.themeListError = true;
        const id = 'gid://shopify/Job/theme-' + (++jobSeq);
        jobPolls.set(id, 0);
        return { json: { data: { themeFilesUpsert: {
          upsertedThemeFiles: accepted.map(file => ({ filename: file.filename })),
          job: o.omitJob ? null : { id },
          userErrors: []
        } } } };
      }
      if (q.includes('DeliveryMenuCreate')) return { json: { data: { menuCreate: o.menuNullSuccess ? { menu: null, userErrors: [] } : { menu: { id: 'gid://shopify/Menu/9', handle: 'main-menu', title: 'Main menu' }, userErrors: [] } } } };
      if (q.includes('DeliveryMenuUpdate')) return { json: { data: { menuUpdate: o.menuNullSuccess ? { menu: null, userErrors: [] } : { menu: { id: variables.id, handle: 'main-menu', title: 'Main menu' }, userErrors: [] } } } };
      if (q.includes('DeliveryBase')) {
        if (o.baseError) return { json: { errors: [{ message: 'base denied' }] } };
        return { json: { data: {
          shop: { name: 'Test', myshopifyDomain: shop, currencyCode: 'USD', primaryDomain: { host: 'shop.example.com', url: 'https://shop.example.com', sslEnabled: true } },
          currentAppInstallation: { accessScopes: (o.scopes || allScopes).map(handle => ({ handle })) }
        } } };
      }
      if (q.includes('DeliveryPages')) return { json: { data: { pages: connectionPage(o.pages || allPages, variables.after, o.pagePageSize) } } };
      if (q.includes('DeliveryPageLookup')) return o.pageLookupError
        ? { json: { errors: [{ message: 'page lookup denied' }] } }
        : { json: { data: { pages: connectionPage(o.existingPages || [], variables.after, o.pagePageSize) } } };
      if (q.includes('DeliveryProducts')) return { json: { data: { productsCount: { count: o.products == null ? 3 : o.products } } } };
      if (q.includes('DeliveryAuditProducts')) return { json: { data: { products: { nodes: (o.auditProductHandles || [{ handle: 'audit-product' }]).map(handle => ({ handle })) } } } };
      if (q.includes('DeliveryMenus')) return { json: { data: { menus: connectionPage(o.menus || [{ id: 'gid://shopify/Menu/1', handle: 'main-menu', title: 'Main menu' }], variables.after, o.menuPageSize) } } };
      if (q.includes('DeliveryThemes')) return o.themeListError
        ? { json: { errors: [{ message: 'theme list denied' }] } }
        : { json: { data: { themes: themePage(variables.after) } } };
      if (q.includes('DeliveryOrders')) return { json: { data: { ordersCount: { count: o.orders == null ? 1 : o.orders } } } };
      if (q.includes('DeliveryWebhooks')) return { json: { data: { webhookSubscriptions: connectionPage((o.topics || allTopics).map((topic, i) => ({ id: 'gid://shopify/WebhookSubscription/' + (i + 1), topic })), variables.after, o.webhookPageSize) } } };
      if (q.includes('pageCreate') || q.includes('pageUpdate')) {
        const m = /"handle"\s*:\s*"([a-z]+)"/.exec(q);
        const handle = m ? m[1] : 'about';
        if (o.pageErrorHandle && handle === o.pageErrorHandle) {
          return { json: { data: { pageCreate: { page: null, userErrors: [{ field: ['handle'], message: 'handle taken' }] } } } };
        }
        if (o.pageNullSuccess) return { json: { data: { pageCreate: { page: null, userErrors: [] }, pageUpdate: { page: null, userErrors: [] } } } };
        const page = variables.page || {};
        const pageObj = { id: 'gid://shopify/Page/new-' + handle, handle, title: page.title || handle, isPublished: page.isPublished === true,
          metafields: { nodes: o.pageMetafieldDrop ? [] : (page.metafields || []) } };
        return { json: { data: { pageCreate: { page: pageObj, userErrors: [] }, pageUpdate: { page: pageObj, userErrors: [] } } } };
      }
      return { json: { data: {} } };
    }
  };
}

const cred = async () => ({ accessToken: 'test-token' });
function authorizeLocalGate(id) {
  const gates = Object.fromEntries(['G1', 'G2', 'G3', 'G4'].map(g => [g, { passed: true, sha256: 'c'.repeat(64), checkedAt: new Date().toISOString() }]));
  const out = D.authorizeRealStore(id, owner, 'superadmin', { gates, reportHash: 'd'.repeat(64), confirmation: 'I_APPROVE_REAL_STORE_VALIDATION' });
  assert(out.ok, 'LOCAL/MOCK 测试项目授权闸门');
}

(async () => {
  console.log('=== ① 创建与隔离 ===');
  // This suite exercises the full historical package and its validator; select it
  // explicitly. New projects must not inherit that merchant's theme.
  const c = D.create(owner, { clientName: '测试客户', market: 'Taiwan', shopDomain: shop, supportEmail: 'a@b.com', returnDays: 7, themePackage: 'dorjea' });
  ok(c.ok === true, '创建交付项目', c);
  ok(c.project && c.project.shopDomain === shop, '店铺域名已归一化', c.project);
  authorizeLocalGate(c.project.id);
  ok(D.list(owner).length === 1 && D.list(other).length === 0, '按 owner 隔离列表');
  ok(D.get(c.project.id, other) === null, '其他账号读不到项目');
  const dup = D.create(owner, { clientName: '测试客户' });
  ok(dup.ok === false && dup.code === 'DUPLICATE_CLIENT', '同客户不重复建项目', dup);

  console.log('=== ② 自动检查（全通过，人工项未确认）===');
  const client = mockClient();
  const checked = await D.check(c.project.id, owner, { client, resolveCredential: cred });
  ok(checked.ok === true, '检查返回成功', checked);
  const by = {};
  (checked.project.checklist || []).forEach(x => { by[x.key] = x; });
  ok(by.credential.status === 'pass', '凭证通过');
  ok(by.scopes.status === 'pass', '权限通过');
  ok(by.domain.status === 'pass', '域名通过');
  ok(by.pages.status === 'pass', '8 个页面通过');
  ok(by.products.status === 'pass', '商品通过');
  ok(by.navigation.status === 'pass', '菜单读取通过');
  ok(by.theme.status === 'warn' && by.theme.code === 'THEME_PACKAGE_NOT_INSTALLED', '未安装并回读交付主题时不能借线上主题通过');
  ok(by.orders.status === 'pass', '订单接口通过');
  ok(by.webhooks.status === 'pass', 'Webhook 通过');
  ok(['intake', 'payments', 'shipping_tax', 'launch'].every(k => by[k].status === 'manual'), '4 个人工项如实标记人工');
  ok(checked.project.status === 'in_progress', '人工项未确认时不是可交付');

  console.log('=== ③ 人工确认后才可交付 ===');
  let last;
  for (const k of ['intake', 'payments', 'shipping_tax', 'launch']) {
    last = D.markManual(c.project.id, owner, k, true, '已确认');
    ok(last.ok === true, '确认人工项 ' + k, last);
  }
  ok(last.project.status === 'in_progress' && last.project.checklist.find(x => x.key === 'theme').status === 'warn', '主题未交付验证时人工项齐全也不得误报可交付', last.project.status);
  const undo = D.markManual(c.project.id, owner, 'launch', false, '');
  ok(undo.project.status === 'in_progress', '撤销人工确认会回到进行中');
  authorizeLocalGate(c.project.id);

  console.log('=== ④ 缺权限/缺页面/缺 Webhook 时如实报错 ===');
  const weak = mockClient({ scopes: ['read_products'], pages: [allPages[0]], topics: ['ORDERS_CREATE'] });
  const weakOut = await D.check(c.project.id, owner, { client: weak, resolveCredential: cred });
  const wb = {};
  (weakOut.project.checklist || []).forEach(x => { wb[x.key] = x; });
  ok(wb.scopes.status === 'fail' && /缺少必需权限/.test(wb.scopes.detail), '缺权限标红');
  ok(wb.pages.status === 'warn', '缺页面标待处理');
  ok(wb.webhooks.status === 'fail' && wb.webhooks.evidence.missing.length > 0, '缺 Webhook 标红并列出缺失项');

  console.log('=== ⑤ 页面生成（草稿，不发布）===');
  const pageClient = mockClient();
  const pages = await D.applyPages(c.project.id, owner, { publish: false, client: pageClient, resolveCredential: cred });
  ok(pages.ok === true, '8 个页面全部写入', pages);
  ok(Object.keys(pages.pages.ids).length === 8, '落库记录 8 个页面 ID', pages.pages.ids);
  ok(pages.pages.published === false, '默认不发布');
  ok(pages.pages.structuredDataFiles === 8, '页面写入包含 SEO 与结构化数据字段并回读', pages.pages.structuredDataFiles);
  ok(pageClient.calls.filter(x => x.toLowerCase().includes('pagecreate')).length === 8, '真实调用 8 次 pageCreate', pageClient.calls);
  const droppedMeta = await D.applyPages(c.project.id, owner, { publish: false, client: mockClient({ pageMetafieldDrop: true }), resolveCredential: cred });
  ok(droppedMeta.ok === false && droppedMeta.code === 'PAGE_PARTIAL' && droppedMeta.pages.results.some(x => x.code === 'PAGE_METAFIELD_INVALID'), '页面结构化字段未回读时不能标记成功', droppedMeta);

  const noContent = mockClient({ scopes: ['read_products', 'write_products'] });
  const denied = await D.applyPages(c.project.id, owner, { client: noContent, resolveCredential: cred });
  ok(denied.ok === false && denied.code === 'SHOPIFY_SCOPES_MISSING', '缺 write_content 明确拒绝', denied);

  console.log('=== ⑥ 导航菜单写入 ===');
  const navPreview = await D.applyNavigation(c.project.id, owner, { replace: false, client: mockClient(), resolveCredential: cred });
  ok(navPreview.ok === true && navPreview.preview === true, '默认只返回菜单预览', navPreview);
  ok(navPreview.items.some(x => x.title === 'About') && navPreview.items.some(x => x.title === 'Home'), '预览包含基础导航项', navPreview.items);
  ok(navPreview.items.some(x => x.title === 'Shop' && Array.isArray(x.items) && x.items.length >= 2) && navPreview.items.some(x => x.title === 'About' && Array.isArray(x.items) && x.items.some(y => y.title === 'FAQ')), '预览包含 Shop / About 子菜单', navPreview.items);
  const navWrite = await D.applyNavigation(c.project.id, owner, { replace: true, client: mockClient(), resolveCredential: cred });
  ok(navWrite.ok === true && navWrite.menu && navWrite.menu.id, '确认后真实写入菜单', navWrite);
  const navNoScope = await D.applyNavigation(c.project.id, owner, { replace: true, client: mockClient({ scopes: ['read_products'] }), resolveCredential: cred });
  ok(navNoScope.ok === false && navNoScope.code === 'SHOPIFY_SCOPES_MISSING', '缺导航权限明确拒绝', navNoScope);
  const publishBlockedClient = mockClient();
  const publishBlocked = await D.applyPages(c.project.id, owner, { publish: true, client: publishBlockedClient, resolveCredential: cred });
  ok(publishBlocked.ok === false && publishBlocked.code === 'PREPAYMENT_PUBLISH_BLOCKED', '付款验收前禁止发布页面');
  ok(publishBlockedClient.calls.length === 0, '禁止发布时不得读取凭证或调用 Shopify');
  const themeWrite = await D.installThemeSection(c.project.id, owner, { client: mockClient(), resolveCredential: cred });
  ok(themeWrite.ok === false && themeWrite.code === 'THEME_MAIN_WRITE_BLOCKED', '禁止向 MAIN 线上主题写入区块');
  const safeSectionClient = mockClient({ themes: [
    { id: 'gid://shopify/OnlineStoreTheme/1', name: 'Horizon', role: 'MAIN' },
    { id: 'gid://shopify/OnlineStoreTheme/2', name: 'Guixin Template - 测试客户', role: 'UNPUBLISHED' }
  ] });
  const safeSection = await D.installThemeSection(c.project.id, owner, { client: safeSectionClient, resolveCredential: cred, sleep: async () => {} });
  ok(safeSection.ok === true && safeSection.theme.themeId.endsWith('/2'), '主题区块只写入未发布副本', safeSection);
  ok(safeSection.project && safeSection.project.theme && /sections\/guixin-aieo-answers\.liquid/.test(safeSection.project.theme.filename), '记录主题文件名');
  ok(safeSection.theme.verified === true && safeSectionClient.requests.some(r => r.query.includes('DeliveryThemeReadback')), '区块写入后必须异步完成并回读');
  const processingSectionClient = mockClient({ themes: [
    { id: 'gid://shopify/OnlineStoreTheme/1', name: 'Horizon', role: 'MAIN' },
    { id: 'gid://shopify/OnlineStoreTheme/2', name: 'Guixin Template - 测试客户', role: 'UNPUBLISHED' }
  ], themeProcessing: true });
  const processingSection = await D.installThemeSection(c.project.id, owner, { client: processingSectionClient, resolveCredential: cred, sleep: async () => {} });
  ok(processingSection.ok === false && processingSection.code === 'THEME_PROCESSING', '区块回读时主题仍在处理不得标记成功', processingSection);
  const failedSectionClient = mockClient({ themes: [
    { id: 'gid://shopify/OnlineStoreTheme/1', name: 'Horizon', role: 'MAIN' },
    { id: 'gid://shopify/OnlineStoreTheme/2', name: 'Guixin Template - 测试客户', role: 'UNPUBLISHED' }
  ], sectionError: true });
  const failedSection = await D.installThemeSection(c.project.id, owner, { client: failedSectionClient, resolveCredential: cred, sleep: async () => {} });
  ok(failedSection.ok === false && failedSection.code === 'USER_ERROR', '区块写入失败必须明确返回错误', failedSection);
  ok(failedSection.project && failedSection.project.theme.verified === false && failedSection.project.theme.failureCode === 'USER_ERROR', '区块写入失败必须撤销旧的已验证状态并持久化证据', failedSection.project && failedSection.project.theme);
  const themeNoScope = await D.installThemeSection(c.project.id, owner, { client: mockClient({ scopes: ['read_products', 'write_content'] }), resolveCredential: cred });
  ok(themeNoScope.ok === false && themeNoScope.code === 'SHOPIFY_SCOPES_MISSING', '缺 write_themes 明确拒绝', themeNoScope);

  console.log('=== ⑥-B 完整主题包安装 ===');
  const packageClient = mockClient({ jobPollsBeforeDone: 1 });
  const packageOut = await D.installThemePackage(c.project.id, owner, { client: packageClient, resolveCredential: cred, sleep: async () => {} });
  ok(packageOut.ok === true && packageOut.requiresPublish === true, '完整主题写入未发布副本', packageOut);
  ok(packageOut.theme && packageOut.theme.fileCount >= 50 && packageOut.theme.written === packageOut.theme.fileCount, '主题文件全部写入', packageOut.theme);
  ok(packageOut.theme.verified === true && packageOut.theme.packageFingerprint, '安装结果包含回读验证与包指纹', packageOut.theme);
  ok(packageClient.calls.filter(x => x.includes('DeliveryThemePackageFiles')).length >= 2, '主题文件分批写入', packageClient.calls);
  ok(packageClient.requests.filter(x => x.query.includes('DeliveryJob')).length >= 2, '每批异步任务均轮询到完成', packageClient.requests.filter(x => x.query.includes('DeliveryJob')).length);
  ok(packageClient.requests.some(x => x.query.includes('DeliveryThemeReadback')), '安装完成后回读主题文件');
  ok(packageClient.requests.filter(x => x.query.includes('DeliveryThemePackageFiles')).every(x => x.variables.themeId.endsWith('/2')), '主题文件从不写入 MAIN');
  ok(packageClient.requests.filter(x => x.query.includes('DeliveryThemePackageFiles')).every(x => x.query.includes('[OnlineStoreThemeFilesUpsertFileInput!]!')), '使用官方 2026-10 upsert 输入类型');
  ok(packageClient.requests.filter(x => x.query.includes('DeliveryThemePackageFiles')).every(x => x.variables.files.length <= 50), '每批不超过官方 50 文件上限');
  ok(/preview_theme_id=2/.test(packageOut.theme.previewUrl), '返回预览地址', packageOut.theme);
  ok(packageOut.theme.editorUrl === 'https://admin.shopify.com/store/delivery-test/themes/2/editor', '返回当前 Shopify Admin 编辑器地址', packageOut.theme.editorUrl);

  // Multi-batch race requires >20 files. The 3C starter is a single batch.
  const raceProject = D.create(owner, { clientName: 'Main Race', shopDomain: shop, themePackage: 'dorjea' });
  authorizeLocalGate(raceProject.project.id);
  const raceThemes = [
    { id: 'gid://shopify/OnlineStoreTheme/1', name: 'Horizon', role: 'MAIN' },
    { id: 'gid://shopify/OnlineStoreTheme/2', name: 'Guixin Template - Main Race', role: 'UNPUBLISHED' }
  ];
  await D.check(raceProject.project.id, owner, { client: mockClient({ themes: raceThemes }), resolveCredential: cred });
  const promotionClient = mockClient({
    promoteTargetAfterFirstPackageWrite: true,
    themes: raceThemes
  });
  const promotionOut = await D.installThemePackage(raceProject.project.id, owner, { client: promotionClient, resolveCredential: cred, sleep: async () => {} });
  ok(promotionOut.ok === false && promotionOut.code === 'THEME_MAIN_WRITE_BLOCKED', '批次之间目标被提升为 MAIN 时必须立即停止', promotionOut);
  ok(promotionOut.theme && promotionOut.theme.written === 20, '目标变更时只保留已完成批次数量', promotionOut.theme);
  ok(promotionClient.requests.filter(x => x.query.includes('DeliveryThemePackageFiles')).length === 1, '目标成为 MAIN 后不得继续后续批次');
  ok(!promotionClient.requests.some(x => x.query.includes('DeliveryThemeReadback')), '目标成为 MAIN 后不得进入完成回读');
  const removedTargetClient = mockClient({ themes: raceThemes, removeTargetAfterFirstPackageWrite: true });
  const removedTargetOut = await D.installThemePackage(raceProject.project.id, owner, { client: removedTargetClient, resolveCredential: cred, sleep: async () => {} });
  ok(removedTargetOut.ok === false && removedTargetOut.code === 'THEME_DELIVERY_NOT_FOUND', '批次之间交付副本消失时必须停止');
  ok(removedTargetClient.requests.filter(x => x.query.includes('DeliveryThemePackageFiles')).length === 1, '交付副本消失后不得继续后续批次');
  const themeListErrorClient = mockClient({ themes: raceThemes, themeListErrorAfterFirstPackageWrite: true });
  const themeListErrorOut = await D.installThemePackage(raceProject.project.id, owner, { client: themeListErrorClient, resolveCredential: cred, sleep: async () => {} });
  ok(themeListErrorOut.ok === false && themeListErrorOut.code === 'GRAPHQL_ERROR', '批次之间主题角色读取失败必须停止');
  ok(themeListErrorClient.requests.filter(x => x.query.includes('DeliveryThemePackageFiles')).length === 1, '主题角色读取失败后不得继续后续批次');
  const readbackMainClient = mockClient({ themes: raceThemes, readbackRole: 'MAIN' });
  const readbackMainOut = await D.installThemePackage(raceProject.project.id, owner, { client: readbackMainClient, resolveCredential: cred, sleep: async () => {} });
  ok(readbackMainOut.ok === false && readbackMainOut.code === 'THEME_MAIN_WRITE_BLOCKED' && readbackMainOut.theme.verified === false, '最终回读发现目标成为 MAIN 时不得标记完成');

  const verifiedThemes = [
    { id: 'gid://shopify/OnlineStoreTheme/1', name: 'Horizon', role: 'MAIN' },
    { id: 'gid://shopify/OnlineStoreTheme/2', name: 'Guixin Template - 测试客户', role: 'UNPUBLISHED' }
  ];
  const verifiedCheck = await D.check(c.project.id, owner, { client: mockClient({ themes: verifiedThemes }), resolveCredential: cred });
  ok(verifiedCheck.project.checklist.find(x => x.key === 'theme').status === 'pass', '巡检只认可已回读的指定主题副本');
  const missingThemeCheck = await D.check(c.project.id, owner, { client: mockClient({ themes: [verifiedThemes[0]] }), resolveCredential: cred });
  ok(missingThemeCheck.project.checklist.find(x => x.key === 'theme').code === 'THEME_DELIVERY_NOT_FOUND', '交付副本消失时巡检失败');

  const reuseClient = mockClient({ themes: verifiedThemes });
  const reuseOut = await D.installThemePackage(c.project.id, owner, { client: reuseClient, resolveCredential: cred, sleep: async () => {} });
  ok(reuseOut.ok === true && reuseOut.theme.created === false, '已有同名副本时直接复用', reuseOut.theme);
  ok(reuseClient.calls.filter(x => x.includes('DeliveryThemeDuplicate')).length === 0, '复用时不再复制主题');

  const pagedThemes = [
    { id: 'gid://shopify/OnlineStoreTheme/1', name: 'Horizon', role: 'MAIN' },
    ...Array.from({ length: 19 }, (_, i) => ({ id: 'gid://shopify/OnlineStoreTheme/' + (i + 3), name: 'Draft ' + i, role: 'UNPUBLISHED' })),
    { id: 'gid://shopify/OnlineStoreTheme/22', name: 'Guixin Template - 测试客户', role: 'UNPUBLISHED' }
  ];
  const pagedClient = mockClient({ themes: pagedThemes, themePageSize: 20 });
  const pagedReuse = await D.installThemePackage(c.project.id, owner, { client: pagedClient, resolveCredential: cred, sleep: async () => {} });
  ok(pagedReuse.ok === true && pagedReuse.theme.created === false && pagedReuse.theme.themeId.endsWith('/22'), '第二页已有同名副本时必须复用且不得重复创建', pagedReuse);
  ok(pagedClient.calls.filter(x => x.includes('DeliveryThemeDuplicate')).length === 0, '第二页存在交付副本时不得调用复制');
  ok(pagedClient.requests.filter(x => x.query.includes('DeliveryThemes')).every(x => x.query.includes('after: $after') && x.query.includes('pageInfo { hasNextPage endCursor }')), '主题列表查询使用官方游标分页契约');
  const pagedSection = await D.installThemeSection(c.project.id, owner, { client: mockClient({ themes: pagedThemes, themePageSize: 20 }), resolveCredential: cred, sleep: async () => {} });
  ok(pagedSection.ok === true && pagedSection.theme.themeId.endsWith('/22'), '第二页交付副本也允许写入区块', pagedSection);

  const readbackErrorClient = mockClient({
    themes: verifiedThemes,
    readbackUserErrors: [{ code: 'READ_ERROR', filename: 'assets/theme.js' }]
  });
  const readbackError = await D.installThemePackage(c.project.id, owner, { client: readbackErrorClient, resolveCredential: cred, sleep: async () => {} });
  ok(readbackError.ok === false && readbackError.code === 'THEME_READBACK_FAILED' && readbackError.theme.verified === false, '主题文件连接返回 userErrors 时必须失败且不得标记完成', readbackError);
  ok(readbackErrorClient.requests.filter(x => x.query.includes('DeliveryThemeReadback')).every(x => x.query.includes('userErrors { code filename }')), '回读查询必须读取官方文件连接 userErrors');
  ok(Array.isArray(readbackError.theme.readErrors) && readbackError.theme.readErrors[0].filename === 'assets/theme.js', '回读错误必须保存到主题交付证据');
  ok(D._test.webhookMiss(allTopics.filter(topic => topic !== 'PRODUCTS_DELETE')).includes('PRODUCTS_DELETE'), '商品删除 Webhook 缺失时必须被发现');

  const invalidCursorClient = mockClient({ themes: verifiedThemes, themeCursorInvalid: true });
  const invalidCursor = await D.installThemePackage(c.project.id, owner, { client: invalidCursorClient, resolveCredential: cred, sleep: async () => {} });
  ok(invalidCursor.ok === false && invalidCursor.code === 'THEME_LIST_INVALID', '主题分页游标重复时必须拒绝安装', invalidCursor);
  ok(invalidCursorClient.requests.filter(x => x.query.includes('DeliveryThemePackageFiles')).length === 0, '主题分页游标无效时不得写入文件');
  const duplicateThemeClient = mockClient({ themes: [verifiedThemes[0], verifiedThemes[0]] });
  const duplicateTheme = await D.installThemePackage(c.project.id, owner, { client: duplicateThemeClient, resolveCredential: cred });
  ok(duplicateTheme.ok === false && duplicateTheme.code === 'THEME_LIST_INVALID', '主题列表重复 ID 时必须拒绝安装');
  const overLimitThemes = Array.from({ length: 21 }, (_, i) => ({ id: 'gid://shopify/OnlineStoreTheme/' + (i + 1), name: i === 20 ? 'Guixin Template - 测试客户' : 'Draft ' + i, role: i === 20 ? 'UNPUBLISHED' : 'MAIN' }));
  const overLimitTheme = await D.installThemeSection(c.project.id, owner, { client: mockClient({ themes: overLimitThemes, themePageSize: 1 }), resolveCredential: cred });
  ok(overLimitTheme.ok === false && overLimitTheme.code === 'THEME_LIST_TIMEOUT', '主题分页超过安全上限时必须失败而非静默截断');

  const fillerPages = Array.from({ length: 30 }, (_, i) => ({ id: 'gid://shopify/Page/filler-' + i, handle: 'filler-' + i, title: 'Filler', isPublished: true }));
  const fillerMenus = Array.from({ length: 10 }, (_, i) => ({ id: 'gid://shopify/Menu/filler-' + i, handle: 'filler-' + i, title: 'Filler' }));
  const fillerTopics = Array.from({ length: 30 }, (_, i) => 'UNLISTED_' + i);
  const pagedCheckClient = mockClient({ pages: fillerPages.concat(allPages), pagePageSize: 30, menus: fillerMenus.concat([{ id: 'gid://shopify/Menu/main', handle: 'main-menu', title: 'Main menu' }]), menuPageSize: 10, topics: fillerTopics.concat(allTopics), webhookPageSize: 30 });
  const pagedCheck = await D.check(c.project.id, owner, { client: pagedCheckClient, resolveCredential: cred });
  const pagedChecklist = Object.fromEntries(pagedCheck.project.checklist.map(item => [item.key, item]));
  ok(pagedChecklist.pages.status === 'pass', '基础页面位于第二页时巡检不得误报缺失');
  ok(pagedChecklist.navigation.status === 'pass' && pagedChecklist.navigation.evidence.id === 'gid://shopify/Menu/main', '主菜单位于第二页时必须找到 main-menu');
  ok(pagedChecklist.webhooks.status === 'pass', '关键 Webhook 位于第二页时不得误报缺失');
  for (const [operation, root] of [['DeliveryPages', 'pages'], ['DeliveryMenus', 'menus'], ['DeliveryWebhooks', 'webhookSubscriptions']]) {
    ok(pagedCheckClient.requests.filter(x => x.query.includes(operation)).every(x => x.query.includes('after: $after') && x.query.includes(root + '(first:') && x.query.includes('pageInfo { hasNextPage endCursor }')), operation + ' 使用官方游标分页契约');
  }

  const pageLookupFailureClient = mockClient({ pageLookupError: true });
  const pageLookupFailure = await D.applyPages(c.project.id, owner, { client: pageLookupFailureClient, resolveCredential: cred });
  ok(pageLookupFailure.ok === false && pageLookupFailure.code === 'GRAPHQL_ERROR', '页面清单读取失败必须停止写入');
  ok(pageLookupFailureClient.calls.filter(x => /pageCreate|pageUpdate/.test(x)).length === 0, '页面清单读取失败时不得创建或更新任何页面');
  const nullPageClient = mockClient({ pageNullSuccess: true });
  const nullPage = await D.applyPages(c.project.id, owner, { client: nullPageClient, resolveCredential: cred });
  ok(nullPage.ok === false && nullPage.code === 'PAGE_PARTIAL' && nullPage.pages.results.every(item => !item.ok), '页面 mutation 返回空对象时不得标记成功', nullPage);

  const pagedPageClient = mockClient({ existingPages: fillerPages.concat(allPages), pagePageSize: 30 });
  const pagedPageWrite = await D.applyPages(c.project.id, owner, { client: pagedPageClient, resolveCredential: cred });
  ok(pagedPageWrite.ok === true && pagedPageClient.requests.filter(x => /DeliveryPageUpdate/.test(x.query)).length === 8, '已有页面位于第二页时必须更新而非重复创建', pagedPageWrite);
  ok(pagedPageClient.requests.filter(x => /DeliveryPageCreate/.test(x.query)).length === 0, '第二页已有页面不得触发创建');

  const pagedNavClient = mockClient({ pages: fillerPages.concat(allPages), pagePageSize: 30, menus: fillerMenus.concat([{ id: 'gid://shopify/Menu/main', handle: 'main-menu', title: 'Main menu', items: [] }]), menuPageSize: 10 });
  const pagedNav = await D.applyNavigation(c.project.id, owner, { replace: true, client: pagedNavClient, resolveCredential: cred });
  ok(pagedNav.ok === true && pagedNav.menu.id === 'gid://shopify/Menu/main', '第二页主菜单必须更新而非创建重复菜单', pagedNav);
  ok(pagedNav.ok === true && pagedNav.items.some(item => item.title === 'Contact'), '第二页联系页面必须进入导航链接', pagedNav);
  ok(pagedNavClient.calls.filter(x => /DeliveryMenuCreate/.test(x)).length === 0, '第二页已有主菜单不得创建重复菜单');
  const nullMenu = await D.applyNavigation(c.project.id, owner, { replace: true, client: mockClient({ menuNullSuccess: true }), resolveCredential: cred });
  ok(nullMenu.ok === false && nullMenu.code === 'MENU_WRITE_INVALID', '菜单 mutation 返回空对象时不得标记成功', nullMenu);

  const processingPackageClient = mockClient({ themes: verifiedThemes, themeProcessing: true });
  const processingPackage = await D.installThemePackage(c.project.id, owner, { client: processingPackageClient, resolveCredential: cred, sleep: async () => {} });
  ok(processingPackage.ok === false && processingPackage.code === 'THEME_PROCESSING' && processingPackage.theme.written === 0, '主题仍在处理时必须在写入前拒绝');
  ok(processingPackageClient.requests.filter(x => x.query.includes('DeliveryThemePackageFiles')).length === 0, '主题仍在处理时不得写入任何文件');
  const failedProcessingPackageClient = mockClient({ themes: verifiedThemes, themeProcessingFailed: true });
  const failedProcessingPackage = await D.installThemePackage(c.project.id, owner, { client: failedProcessingPackageClient, resolveCredential: cred, sleep: async () => {} });
  ok(failedProcessingPackage.ok === false && failedProcessingPackage.code === 'THEME_PROCESSING_FAILED' && failedProcessingPackage.theme.written === 0, '主题处理失败时必须在写入前拒绝');
  ok(failedProcessingPackageClient.requests.filter(x => x.query.includes('DeliveryThemePackageFiles')).length === 0, '主题处理失败时不得写入任何文件');

  const packageNoScope = await D.installThemePackage(c.project.id, owner, { client: mockClient({ scopes: ['read_products'] }), resolveCredential: cred });
  ok(packageNoScope.ok === false && packageNoScope.code === 'SHOPIFY_SCOPES_MISSING', '完整主题缺 write_themes 明确拒绝', packageNoScope);
  const noReadThemeScope = await D.installThemePackage(c.project.id, owner, { client: mockClient({ scopes: allScopes.filter(x => x !== 'read_themes') }), resolveCredential: cred });
  ok(noReadThemeScope.ok === false && noReadThemeScope.code === 'SHOPIFY_SCOPES_MISSING', '缺少 read_themes 不能假装完成回读', noReadThemeScope);
  const packageMissing = await D.installThemePackage(c.project.id, owner, { themeRoot: path.join(tmp, 'no-theme'), client: mockClient(), resolveCredential: cred });
  const swapped = await D.installThemePackage(c.project.id, owner, { themePackage: '3c-v1', client: mockClient(), resolveCredential: cred });
  ok(!swapped.ok && swapped.code === 'THEME_PACKAGE_UNKNOWN', '不能在安装时替换已授权的主题包');
  ok(packageMissing.ok === false && packageMissing.code === 'THEME_PACKAGE_MISSING', '服务器缺主题包时明确拒绝', packageMissing);
  const packagePartial = await D.installThemePackage(c.project.id, owner, { client: mockClient({ packageError: true }), resolveCredential: cred });
  ok(packagePartial.ok === false && packagePartial.code === 'THEME_PACKAGE_PARTIAL' && packagePartial.theme.written === 0, '写入失败返回部分完成', packagePartial);
  const receiptClient = mockClient({ receiptFilter: file => !file.filename.endsWith('theme.js') });
  const receiptOut = await D.installThemePackage(c.project.id, owner, { client: receiptClient, resolveCredential: cred, sleep: async () => {} });
  ok(receiptOut.ok === false && receiptOut.theme.written === 0 && receiptOut.code === 'THEME_PACKAGE_PARTIAL', '回执缺文件时不能按整批计入成功', receiptOut);
  const noJobClient = mockClient({ omitJob: true });
  const noJobOut = await D.installThemePackage(c.project.id, owner, { client: noJobClient, resolveCredential: cred, sleep: async () => {} });
  ok(noJobOut.ok === false && noJobOut.code === 'THEME_JOB_MISSING', ' mutation 未返回异步任务时不得继续', noJobOut);
  const mismatchClient = mockClient({ readbackMismatch: true });
  const mismatchOut = await D.installThemePackage(c.project.id, owner, { client: mismatchClient, resolveCredential: cred, sleep: async () => {} });
  ok(mismatchOut.ok === false && mismatchOut.code === 'THEME_READBACK_MISMATCH', '回读内容不一致必须失败', mismatchOut);
  const readbackMissingClient = mockClient({ readbackMissing: true });
  const readbackMissingOut = await D.installThemePackage(c.project.id, owner, { client: readbackMissingClient, resolveCredential: cred, sleep: async () => {} });
  ok(readbackMissingOut.ok === false && readbackMissingOut.code === 'THEME_READBACK_MISMATCH', '回读缺文件必须失败', readbackMissingOut);
  const stuckClient = mockClient({ jobNeverDone: true });
  const stuckOut = await D.installThemePackage(c.project.id, owner, { client: stuckClient, resolveCredential: cred, sleep: async () => {}, maxJobPolls: 1 });
  ok(stuckOut.ok === false && stuckOut.code === 'THEME_JOB_TIMEOUT', '异步任务超时必须失败且不得继续写入', stuckOut);
  ok(stuckClient.requests.filter(x => x.query.includes('DeliveryThemePackageFiles')).length === 1, '任务未完成时停止后续批次');
  const recoveredPackage = await D.installThemePackage(c.project.id, owner, { client: mockClient({ themes: verifiedThemes }), resolveCredential: cred, sleep: async () => {} });
  ok(recoveredPackage.ok === true && recoveredPackage.theme.created === false && recoveredPackage.theme.verified === true,
    '部分写入或回读失败后重跑同一副本可对账恢复');
  const processingCheck = await D.check(c.project.id, owner, { client: mockClient({ themes: verifiedThemes, themeProcessing: true }), resolveCredential: cred });
  ok(processingCheck.project.checklist.find(x => x.key === 'theme').status === 'warn', 'Shopify 仍在处理时不得通过');
  const processingFailedCheck = await D.check(c.project.id, owner, { client: mockClient({ themes: verifiedThemes, themeProcessingFailed: true }), resolveCredential: cred });
  ok(processingFailedCheck.project.checklist.find(x => x.key === 'theme').status === 'fail', 'Shopify 处理失败必须标红');

  const invalidThemeRoot = path.join(tmp, 'invalid-theme');
  fs.cpSync(path.join(__dirname, '..', 'dorjea-theme'), invalidThemeRoot, { recursive: true });
  fs.writeFileSync(path.join(invalidThemeRoot, 'templates', 'product.json'), '{invalid json', 'utf8');
  let localValidationCredentialCalls = 0;
  const invalidLocal = await D.installThemePackage(c.project.id, owner, {
    themeRoot: invalidThemeRoot,
    client: mockClient(),
    resolveCredential: async () => { localValidationCredentialCalls++; return { accessToken: 'test-token' }; }
  });
  ok(invalidLocal.ok === false && invalidLocal.code === 'THEME_LOCAL_VALIDATION_FAILED', '本地主题校验失败时拒绝安装', invalidLocal);
  ok(localValidationCredentialCalls === 0, '本地校验必须先于凭证解析和 Shopify 调用');

  console.log('=== ⑥-C SEO / AI 资料包 ===');
  const seoPack = D.buildSeoPack(c.project.id, owner);
  ok(seoPack.ok === true && seoPack.pack && seoPack.pack.pageCount >= 8, '生成 8 页以上 SEO/AI 资料包', seoPack.pack && seoPack.pack.pageCount);
  ok(seoPack.pack.llms.includes(seoPack.pack.domain) && seoPack.pack.llms.includes('## Pages'), 'llms.txt 包含站点与页面');
  ok(seoPack.pack.ai && Array.isArray(seoPack.pack.ai.pages) && seoPack.pack.ai.pages.length >= 8, 'ai.json 是结构化页面清单');
  ok(seoPack.pack.sitemap.includes('<urlset') && seoPack.pack.sitemap.includes('/pages/faq'), 'sitemap 包含 FAQ 页面');
  ok(seoPack.pack.robots.includes('Sitemap:') && seoPack.pack.robots.includes('GPTBot'), 'robots 包含 sitemap 与 AI 爬虫');
  ok(seoPack.pack.domain === 'https://shop.example.com' && seoPack.pack.pages.every(p => p.canonical.startsWith('https://shop.example.com/')), 'canonical 使用已验证主域名而非 myshopify 域名');
  const noDomain = D.create(owner, { clientName: '未验证主域名客户', shopDomain: shop });
  authorizeLocalGate(noDomain.project.id);
  ok(D.buildSeoPack(noDomain.project.id, owner).code === 'PRIMARY_DOMAIN_UNVERIFIED', '没有主域名回读证据时禁止生成 canonical');
  await D.check(noDomain.project.id, owner, { client: mockClient(), resolveCredential: async () => { throw new Error('no credential'); } });
  const faqPage = seoPack.pack.pages.find(p => p.path === '/pages/faq');
  ok(faqPage && faqPage.schema['@graph'].some(x => x['@type'] === 'FAQPage'), 'FAQ 页输出 FAQPage JSON-LD');
  ok(seoPack.project.seoPack.deployment === 'pack_only', '资料包如实标记为平台生成，不假装已部署到 Shopify 根路径');
  ok(D.buildSeoPack(c.project.id, other).code === 'NOT_FOUND', '其他账号不能生成 SEO 包');

  console.log('=== ⑥-D 实时店铺 AI 搜索可见度体检 ===');
  const liveHead = (title, desc, extra) => '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">' +
    '<title>' + title + '</title><meta name="description" content="' + desc + '"><link rel="canonical" href="https://shop.example.com/">' +
    '<meta property="og:title" content="' + title + '"><meta property="og:description" content="' + desc + '"><meta property="og:image" content="https://shop.example.com/a.jpg">' +
    '<script type="application/ld+json">{"@context":"https://schema.org","@type":"Organization","name":"Example Store","url":"https://shop.example.com/","logo":"https://shop.example.com/logo.png"}</script>' +
    (extra || '') + '</head><body><main><nav><a href="/">Home</a></nav><h1>' + title + '</h1><p>' + desc + '</p><h2>Details</h2><p>' + desc + '</p><footer>Example Store</footer></main></body></html>';
  const faqJson = '<script type="application/ld+json">{"@context":"https://schema.org","@type":"FAQPage","mainEntity":[{"@type":"Question","name":"How long is shipping?","acceptedAnswer":{"@type":"Answer","text":"Shipping times are shown at checkout."}},{"@type":"Question","name":"Can I return an item?","acceptedAnswer":{"@type":"Answer","text":"Contact us before returning an item."}}]}</script>';
  const productJson = '<script type="application/ld+json">{"@context":"https://schema.org","@type":"Product","name":"Test Product","offers":{"@type":"Offer","price":"19.90","priceCurrency":"USD","availability":"https://schema.org/InStock"}}</script>';
  const liveFetch = async (url, init) => {
    const u = new URL(url);
    const p = u.pathname;
    if (p === '/robots.txt') return { ok: true, status: 200, headers: { get: () => 'text/plain' }, text: async () => 'User-agent: *\nAllow: /\nSitemap: https://shop.example.com/sitemap.xml\nUser-agent: GPTBot\nAllow: /\n' };
    if (p === '/sitemap.xml') return { ok: true, status: 200, headers: { get: () => 'application/xml' }, text: async () => '<?xml version="1.0"?><urlset><url><loc>https://shop.example.com/</loc></url></urlset>' };
    if (p === '/llms.txt' || p === '/ai.json') return { ok: false, status: 404, headers: { get: () => 'text/plain' }, text: async () => 'missing' };
    if (p === '/pages/returns') return { ok: false, status: 404, headers: { get: () => 'text/html' }, text: async () => 'missing' };
    if (p === '/pages/faq') return { ok: true, status: 200, headers: { get: () => 'text/html; charset=utf-8' }, text: async () => liveHead('FAQ', 'Frequently asked questions about orders, shipping and returns at Example Store.', faqJson) };
    if (p === '/products/audit-product') return { ok: true, status: 200, headers: { get: () => 'text/html; charset=utf-8' }, text: async () => liveHead('Test Product', 'A detailed product description for testing structured live storefront checks.', productJson) };
    return { ok: true, status: 200, headers: { get: () => 'text/html; charset=utf-8' }, text: async () => liveHead('Example Store Page', 'A clear page description with enough detail for search and answer engines to quote.', '') };
  };
  const auditOut = await D.auditStoreSeo(c.project.id, owner, {
    fetchImpl: liveFetch,
    client: mockClient({ auditProductHandles: ['audit-product'] }),
    resolveCredential: cred
  });
  ok(auditOut.ok === true && auditOut.report.auditedPages === 9 && auditOut.report.blockedPages === 1, '实时体检抓取页面并把 404 标为 blocked', auditOut.report && { audited: auditOut.report.auditedPages, blocked: auditOut.report.blockedPages });
  ok(auditOut.report.pages.some(p => p.path === '/products/audit-product' && p.ok), '商品页纳入实时体检');
  const faqAudit = auditOut.report.pages.find(p => p.path === '/pages/faq');
  ok(faqAudit && faqAudit.ok && faqAudit.byCategory.AEO.gate.passed >= 1 && faqAudit.fullScore > 0, '常见问答页的答案引擎得分来自真实 HTML', faqAudit && faqAudit.byCategory.AEO);
  ok(auditOut.report.files['/robots.txt'].present && auditOut.report.files['/robots.txt'].aiBots.gptBot === true, '巡检读取真实 robots.txt 与 AI 爬虫规则', auditOut.report.files['/robots.txt']);
  ok(auditOut.report.files['/sitemap.xml'].urlCount === 1 && auditOut.report.files['/llms.txt'].present === false && auditOut.report.aiFilesMissing.includes('/llms.txt'), '巡检核对 sitemap 与 AI 说明文件缺失');
  ok(!JSON.stringify(auditOut.report).includes('<html'), '体检报告不保存原始 HTML');
  ok(D.get(c.project.id, owner).seoAudit && D.get(c.project.id, owner).seoAudit.generatedAt === auditOut.report.generatedAt, '体检报告落库可复查');
  const noAuthAudit = D.create(owner, { clientName: '未授权体检客户', shopDomain: shop });
  ok((await D.auditStoreSeo(noAuthAudit.project.id, owner, { fetchImpl: liveFetch })).code === 'PREPAYMENT_STAGE_BLOCKED', '真实店铺未授权时不得抓取店铺页面');
  const passwordAudit = await D.auditStoreSeo(c.project.id, owner, {
    productHandles: [], resolveCredential: cred,
    fetchImpl: async (url) => ({ ok: true, status: 200, headers: { get: () => 'text/html' }, text: async () => '<html><body><form action="/password"><input type="password" name="password"><button>Enter store password</button></form></body></html>' })
  });
  ok(passwordAudit.report.pages.every(p => p.status === 'blocked' && p.code === 'STORE_PASSWORD_PROTECTED'), '密码保护页面如实标 blocked，不伪造得分', passwordAudit.report.pages[0]);

  console.log('=== ⑥-E 商品/页面结构化数据落地 ===');
  const gateHtml = '<!doctype html><html><head><title>Theme</title></head><body>{% content_for_layout %}</body></html>';
  const sdClient = mockClient({ themes: verifiedThemes, seedFiles: { 'layout/theme.liquid': gateHtml, 'sections/other.liquid': '<div>other</div>' } });
  const sdOut = await D.installStructuredData(c.project.id, owner, { client: sdClient, resolveCredential: cred, sleep: async () => {} });
  ok(sdOut.ok === true && sdOut.structuredData.verified === true && sdOut.structuredData.includeProductSchema === true && sdOut.structuredData.includeOrganizationSchema === true, '结构化数据片段写入未发布副本并回读', sdOut);
  const snippet = (sdClient.remoteFiles.get('snippets/guixin-structured-data.liquid') || {}).value || '';
  ok(snippet.includes('"@type": "Product"') && snippet.includes('"@type":"Organization"') && snippet.includes('page.metafields.guixin_seo.structured_data'), '片段覆盖商品、组织信息和页面结构化数据');
  ok(((sdClient.remoteFiles.get('layout/theme.liquid') || {}).value || '').includes("render 'guixin-structured-data'"), '主题头部已挂载结构化数据片段');
  const sdAgain = await D.installStructuredData(c.project.id, owner, { client: sdClient, resolveCredential: cred, sleep: async () => {} });
  ok(sdAgain.ok === true && sdAgain.structuredData.includeProductSchema === false && sdAgain.structuredData.includeOrganizationSchema === false, '主题已有商品/组织结构化数据时不重复输出', sdAgain.structuredData);
  const sdMain = await D.installStructuredData(c.project.id, owner, {
    client: mockClient({ themes: verifiedThemes, targetPromoted: true, seedFiles: { 'layout/theme.liquid': gateHtml } }),
    resolveCredential: cred, sleep: async () => {}
  });
  ok(sdMain.ok === false && sdMain.code === 'THEME_MAIN_WRITE_BLOCKED', '禁止向 MAIN 主题写入结构化数据', sdMain);
  ok(D._test.structuredDataSnippet({ includeProduct: false, includeOrganization: false }).includes('page.metafields.guixin_seo.structured_data'), '关闭商品/组织输出时仍保留页面结构化数据渲染');
  const pageSchema = D._test.pageStructuredData(c.project || D.get(c.project.id, owner), 'https://shop.example.com', 'faq', D._test.pageCopy(D.get(c.project.id, owner)).faq);
  ok(pageSchema && pageSchema['@graph'].some(x => x['@type'] === 'FAQPage'), '页面结构化数据包含真实常见问答');

  console.log('=== ⑦ 边界分支与巡检 ===');
  const noShop = D.create(owner, { clientName: '无域名客户' });
  authorizeLocalGate(noShop.project.id);
  const noShopCheck = await D.check(noShop.project.id, owner, { client: mockClient(), resolveCredential: cred });
  const ns = {};
  (noShopCheck.project.checklist || []).forEach(x => { ns[x.key] = x; });
  ok(ns.credential.status === 'fail' && ns.credential.code === 'SHOP_DOMAIN_REQUIRED', '没填域名时凭证项明确失败');
  ok(ns.products.status === 'skip' && ns.pages.status === 'skip', '没填域名时其余自动项跳过');
  const credFail = await D.check(c.project.id, owner, {
    client: mockClient(),
    resolveCredential: async () => { const e = new Error('门户没有可用凭证'); e.code = 'ACCOUNT_REQUIRED'; throw e; }
  });
  const cf = {};
  (credFail.project.checklist || []).forEach(x => { cf[x.key] = x; });
  ok(cf.credential.status === 'fail' && cf.credential.code === 'ACCOUNT_REQUIRED', '凭证解析失败时如实标红');
  const upd = D.update(c.project.id, owner, { market: 'US', returnDays: '0', notes: '边界测试' });
  ok(upd.ok && upd.project.market === 'US' && upd.project.returnDays === 0, '更新项目资料并归一化退货天数', upd.project);
  ok(upd.project.realStoreAuthorization.status === 'revoked', '变更交付资料会自动撤销真实店铺授权');
  authorizeLocalGate(c.project.id);
  ok(D.markManual(c.project.id, owner, 'nope', true).code === 'BAD_ITEM', '未知人工项被拒绝');
  ok(D.markManual(c.project.id, owner, 'credential', true).code === 'NOT_MANUAL', '自动项不能被人工标记');
  const updateClient = mockClient({ existingPages: allPages });
  const updatedPages = await D.applyPages(c.project.id, owner, { publish: false, client: updateClient, resolveCredential: cred });
  ok(updatedPages.ok === true, '已有页面时走更新分支', updatedPages);
  ok(updateClient.calls.filter(x => x.toLowerCase().includes('pageupdate')).length === 8, '真实调用 8 次 pageUpdate', updateClient.calls);
  const copy = D._test.pageCopy({ clientName: 'Example', returnDays: 0 });
  ok(/shown at checkout/.test(copy.shipping) && /Contact us before returning/.test(copy.returns), '缺市场/退货天数时不编造具体时效');
  const escaped = D._test.pageCopy({ clientName: '<img src=x onerror=alert(1)>', market: '<script>alert(1)</script>', supportEmail: '<b>a@b.com</b>' });
  ok(Object.values(escaped).every(html => !html.includes('<img') && !html.includes('<script') && !html.includes('<b>')), '客户输入不得作为原始 HTML 注入页面');
  ok(escaped.about.includes('&lt;img') && escaped.faq.includes('&lt;script&gt;'), '客户输入按 HTML 文本转义');
  ok(D.dueProjects(24, 50).length === 0, '刚检查过的项目不会立刻重复巡检');
  const dueRun = await D.checkDue(24, { limit: 5, client: mockClient(), resolveCredential: cred });
  ok(dueRun.total === 0, '巡检没有到期项目时不发起调用', dueRun);
  const baseFail = await D.check(c.project.id, owner, { client: mockClient({ baseError: true }), resolveCredential: cred });
  const bf = {};
  (baseFail.project.checklist || []).forEach(x => { bf[x.key] = x; });
  ok(bf.scopes.status === 'fail' && bf.scopes.code === 'GRAPHQL_ERROR', 'GraphQL 读数失败时明确标红');
  const partial = await D.applyPages(c.project.id, owner, { publish: false, client: mockClient({ pageErrorHandle: 'faq' }), resolveCredential: cred });
  ok(partial.ok === false && partial.code === 'PAGE_PARTIAL', '单页失败时返回 PAGE_PARTIAL', partial);
  const navUpdate = await D.applyNavigation(c.project.id, owner, {
    replace: true,
    client: mockClient({ menus: [{ id: 'gid://shopify/Menu/1', handle: 'main-menu', title: 'Main menu', items: [] }] }),
    resolveCredential: cred
  });
  ok(navUpdate.ok === true && navUpdate.menu.id === 'gid://shopify/Menu/1', '已有菜单时走更新分支', navUpdate);

  console.log('=== ⑧ 公开需求与认领 ===');
  ok(D.intake({ name: '公开客户', email: 'pub@example.com', market: 'US', category: '3C', consent: false }).code === 'CONSENT_REQUIRED', '未同意联系时拒绝');
  ok(D.intake({ name: '公开客户', email: 'bad', market: 'US', category: '3C', consent: true }).code === 'EMAIL_REQUIRED', '邮箱格式必须有效');
  ok(D.intake({ name: '公开客户', email: 'pub@example.com', market: 'US', category: '3C', website: 'spam', consent: true }).code === 'SPAM', '蜜罐字段拦截机器人');
  const pub = D.intake({ name: '公开客户', email: 'pub@example.com', market: 'US', category: '3C', needs: '想卖充电配件', consent: true });
  ok(pub.ok === true && pub.id, '公开需求创建成功', pub);
  const pubRec = D.get(pub.id, D.INTAKE_OWNER);
  ok(pubRec && pubRec.source === 'public-intake' && pubRec.owner === D.INTAKE_OWNER, '进入公开需求池');
  ok(D.listFor(owner, true).some(x => x.id === pub.id) && !D.listFor(owner, false).some(x => x.id === pub.id), '只有超管视图能看到待认领池');
  const claimed = D.claim(pub.id, owner);
  ok(claimed.ok === true && claimed.project.owner === owner, '团队可认领公开需求');
  ok(D.claim(pub.id, owner).code === 'NOT_INTAKE', '已认领项目不能重复认领');

  const starter = D.create(owner, { clientName: 'Neutral Starter', shopDomain: shop });
  ok(starter.ok && starter.project.themePackage === '3c-v1', '新客户不指定主题时不继承历史商家');
  authorizeLocalGate(starter.project.id);
  const starterClient = mockClient();
  const starterResult = await D.installThemePackage(starter.project.id, owner, { client: starterClient, resolveCredential: cred, sleep: async () => {} });
  const sentFiles = starterClient.requests.filter(x => x.query.includes('DeliveryThemePackageFiles')).flatMap(x => x.variables.files);
  ok(starterResult.ok && starterResult.requiresPublish && starterResult.theme.verified &&
    starterResult.theme.written === sentFiles.length && sentFiles.some(f => f.filename === 'sections/compatibility-center.liquid'),
    '默认 3C 包写入隔离客户端并逐文件回读，保持未发布', starterResult.code);
  const starterRace = await D.installThemePackage(starter.project.id, owner,
    { client: mockClient({ readbackRole: 'MAIN' }), resolveCredential: cred, sleep: async () => {} });
  ok(!starterRace.ok && !starterRace.theme?.verified, '3C 单批写入后回读时角色变为 MAIN 不能视为未发布副本通过');

  console.log('=== 结果 ===');
  console.log('PASS ' + pass + ' / FAIL ' + fail);
  if (fail) process.exitCode = 1;
})().catch(e => { console.error(e); process.exitCode = 1; });
