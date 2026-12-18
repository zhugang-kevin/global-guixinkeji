'use strict';
// Every scenario uses synthetic data. No Shopify, portal, provider or real email calls.
require('./test-setup');
require('./test-isolate');
const assert = require('node:assert/strict');
const test = require('node:test');
process.env.NODE_ENV = 'test';
process.env.SSO_SECRET = require('crypto').randomUUID();
process.env.IDENTITY_URL = 'https://portal.invalid';
process.env.OPC_DATA_KEY = require('crypto').randomUUID();
delete process.env.OPC_PUBLIC_MODE;
const { server } = require('./platform-api');
const auth = require('./auth-core');
const pii = require('./pii-crypto');
const store = require('./store');
const service = require('./shopify-service');
const compliance = require('./shopify-compliance');
const landing = require('./merchant-landing');
const drafts = require('./shopify-draft-push');
const upload = require('./shopify-upload');
const owner = 'qa@example.test', shopDomain = 'audit-shop.myshopify.com';
test('新交付未选主题时默认 3C，只有显式选择才使用历史包；未知包不会回退到其他项目', () => {
  const themes = require('./theme-packages'), delivery = require('./shopify-delivery-core');
  const old = process.env.GUIXIN_THEME_PACKAGE;
  try {
    delete process.env.GUIXIN_THEME_PACKAGE;
    assert.equal(themes.defaultId(), '3c-v1');
    const rec = delivery.create(owner, { clientName: 'Neutral project' });
    assert.equal(rec.project.themePackage, '3c-v1');
    assert.equal(delivery.create(owner, { clientName: 'Historical project', themePackage: 'dorjea' }).project.themePackage, 'dorjea');
    assert.equal(themes.get('constructor'), null);
    assert.equal(themes.validateLocal('unknown').ok, false);
    process.env.GUIXIN_THEME_PACKAGE = 'dorjea';
    assert.equal(themes.defaultId(), '3c-v1');
  } finally { if (old === undefined) delete process.env.GUIXIN_THEME_PACKAGE; else process.env.GUIXIN_THEME_PACKAGE = old; }
});
test('商家新增或编辑商品不得凭本地状态冒充 Shopify 已上架', async () => {
  const email = 'listing-modes@example.test';
  const { token } = auth.ssoLogin({ email, role: 'owner', app: 'global' });
  portal({ email, role: 'owner' });
  const post = async (path, body) => (await realFetch(origin + '/api/listing/' + path, {
    method: 'POST', headers: { Authorization: 'Bearer ' + token }, body: JSON.stringify(body)
  })).json();
  const input = { title: 'USB adapter', platform: 'Shopify', desc: 'Compact adapter.', priceUsd: 10 };
  const rejected = await post('save', { ...input, status: 'listed' });
  assert.equal(rejected.ok, false);
  const saved = await post('save', input);
  assert.ok(saved.ok, saved.code);
  const patched = await post('update', { id: saved.listing.id, status: 'listed' });
  assert.equal(patched.ok, false);
  assert.notEqual(require('./listing-core').get(saved.listing.id, email).status, 'listed');
});
test('管道执行身份必须来自有效团队会话，不能由请求体替换；只读账号不执行', async () => {
  const pipeline = require('./pipeline'), original = pipeline.run;
  const calls = [];
  pipeline.run = async (_id, _input, ctx) => { calls.push(ctx); return { ok: true }; };
  try {
    for (const role of ['viewer', 'editor']) {
      const email = role + '-run@example.test';
      portal({ email, dataOwner: owner, role });
      const { token } = auth.ssoLogin({ email, dataOwner: owner, role, app: 'global' });
      const resp = await realFetch(origin + '/api/pipeline/run', { method: 'POST', headers: {Authorization: 'Bearer ' + token},
        body: JSON.stringify({ id: 'statement.reconcile', input: {}, ctx: { owner: 'outside', scope: 'outside', actor: 'outside' } }) });
      assert.equal(resp.status, role === 'viewer' ? 403 : 200);
    }
    assert.equal(calls.length, 1);
    assert.equal(calls[0].scope, owner);
    assert.equal(calls[0].owner, owner);
    assert.equal(calls[0].actor, 'editor-run@example.test');
  } finally { pipeline.run = original; }
});
test('商家健康页可见本人事件摘要，不暴露其他账号日志和本机路径', async () => {
  const email = 'health@example.test';
  const { token } = auth.ssoLogin({ email, role: 'owner', app: 'global' });
  portal({ email, role: 'owner' });
  const obs = require('./observability');
  obs.log('info', 'write.ok', { actor: email, ref: 'internal-only' });
  obs.log('warn', 'other-tenant-marker', { owner: 'another-tenant', ref: 'private-sample' });
  const r = await realFetch(origin + '/api/system/health', { headers: {Authorization: 'Bearer ' + token} });
  assert.equal(r.status, 200);
  const data = await r.json();
  assert.ok(data.observability.recentEvents.some(x => x.msg === 'write.ok'));
  assert.doesNotMatch(JSON.stringify(data), /other-tenant-marker|another-tenant|private-sample|internal-only/);
  assert.equal(data.store.dataDir, undefined);
});
test('通用自动化发布节点不能把未交付的 Shopify 商品标成已上架', async () => {
  const listing = require('./listing-core');
  const L = listing.add({ platform: 'Shopify', title: 'Cloud charger', priceUsd: 10, desc: 'A compact charger.' }, owner);
  assert.ok(L.ok);
  const bus = require('./ecosystem-bus');
  await assert.rejects(bus.call('listing', 'publish', { id: L.listing.id }, { owner, scope: owner }));
  assert.notEqual(listing.get(L.listing.id, owner).status, 'listed');
});
test('实际双签不会在快照二次归一化后丢失 3C 规格或目标店铺设置', () => {
  const sign = require('./signoff-core'), stores = require('./store-core'), review = require('./review-core');
  const read = stores.get;
  const item = { id: 'snap-1', owner, title: 'Item', platform: 'Shopify', storeId: 'snap-store', facts: { c3_specs: { powerW: 10 } } };
  const shop = { shopifyDomain: shopDomain, status: 'active', shopifyPublicationId: 'gid://shopify/Publication/1',
    shopifyLocationId: 'gid://shopify/Location/1', shopifyAutoPublish: false };
  stores.get = (id, tenant) => id === item.storeId && tenant === owner ? shop : null;
  try {
    const submitted = sign.submit(owner, item, 'reviewer', item.id);
    assert.ok(submitted.ok);
    const id = submitted.status.recordId;
    assert.ok(sign.reviewBy('reviewer', id, 'approved', '').ok);
    assert.ok(sign.ownerSignBy('approver', id, '').ok);
    const locked = (row = item) => sign.statusFor(owner, row, row.id).deliveryLocked;
    assert.equal(locked(), false);
    assert.equal(locked({ ...item, facts: { c3_specs: { powerW: 20 } } }), true);
    assert.equal(review.contentHash(item), review.contentHash(review.deliverySnapshot(item)));
    for (const [field, val] of Object.entries({ shopifyAutoPublish: true, shopifyDomain: 'different.myshopify.com',
      shopifyPublicationId: 'gid://shopify/Publication/8', shopifyLocationId: 'gid://shopify/Location/7' })) {
      const original = shop[field];
      shop[field] = val;
      assert.equal(locked(), true, field);
      shop[field] = original;
      assert.equal(locked(), false, field);
    }
  } finally { stores.get = read; }
});
test('漂移核对覆盖第十一件；数值等价不误报、额外规格会报警，不丢并发任务或误报查询成功', async () => {
  const jobs = require('./shopify-jobs'), tenant = 'drift-owner', other = 'drift-other';
  const rows = jobs.all();
  for (let n = 0; n < 11; n++) rows.push({ id: 'drift-' + n, owner: tenant, shopDomain, status: 'published',
    product: { ...product('drift-' + n), publicationId: 'gid://shopify/Publication/3' }, shopifyId: 'gid://shopify/Product/' + (1000 + n) });
  store.save(jobs.FILE, rows);
  let added = false;
  const deps = { resolve: async () => ({}), createClient: () => ({ request: async (_, { body }) => {
    if (!added) { jobs.enqueue(other, 'next', shopDomain, product('next'), 'approved'); added = true; }
    const { variables } = JSON.parse(body);
    const n = Number(variables.id.split('/').pop()) - 1000;
    const row = { ...remote('drift-' + n), id: variables.id, status: 'ACTIVE', publishedOnPublication: n !== 3 };
    row.variants.nodes[0].price = '10.00';
    if (n === 1) row.variants.nodes.push({ sku: 'unknown', price: '9' });
    if (n === 2) return { json: { data: {} } };
    return { json: { data: { product: row } } };
  } }) };
  const out = await jobs.checkDrift(tenant, deps);
  assert.equal(out.checked, 11);
  assert.equal(out.ok, false);
  assert.equal(jobs.list(other).length, 1);
  const list = jobs.list(tenant);
  assert.equal(list[0].drift, null);
  assert.equal(list[1].drift, 'changed');
  assert.equal(list[2].drift, 'check_failed');
  assert.equal(list[3].drift, 'unpublished');
  assert.equal(list[10].drift, null);
  assert.equal((await jobs.checkDrift(tenant, { resolve: async () => { throw Error('offline'); } })).ok, false);
});
test('注册只准创建未开通个人账号，使用独立注册契约且审计不存邮箱与请求值', async () => {
  const hc = require('./hashchain'), register = fields => realFetch(origin + '/api/auth/register', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(fields)
  });
  const email = 'new-workspace@example.test';
  const fields = { email, password: require('crypto').randomUUID(), authorized: true, role: 'superadmin', dataOwner: 'untrusted' };
  const r = await register(fields);
  assert.equal(r.status, 200);
  const body = await r.json();
  assert.equal(body.user.authorized, false);
  assert.equal(body.user.role, 'user');
  const evidence = JSON.stringify(hc.tail(3));
  assert.ok(evidence.includes('auth.register'));
  assert.ok(!evidence.includes(email) && !evidence.includes(fields.password) && !evidence.includes('untrusted'));
  assert.equal((await register({ ...fields, email: 'bad-field@example.test', displayName: ['bad'] })).status, 400);
  assert.ok(!auth.loadUsers().some(u => u.email === 'bad-field@example.test'));
});
test('运费卡对象写入与 CSV 导入分开校验，缺对象不执行', async () => {
  const c = require('./contracts');
  const route = '/api/logistics/ratecard';
  const spec = c.list().find(x => x.path === route && x.method === 'POST');
  assert.ok(spec?.requireSuperAdmin && spec.requireContext);
  assert.equal(c.validate(spec.id, { csv: 'incorrect' }).ok, false);
  const { token } = await auth.login({ username: 'superadmin', password: require('./test-setup').SUPERADMIN_PWD }, 'isolated');
  const r = await realFetch(origin + route, { method: 'POST', headers: { Authorization: 'Bearer ' + token },
    body: JSON.stringify({ csv: 'incorrect' }) });
  assert.equal(r.status, 400);
  assert.equal((await r.json()).meta.stage, 'contract');
});
test('分发记录保留所属店铺，拒绝越权绑定；店铺删除不影响同商家未关联的内容', () => {
  const dist = require('./content-distribution'), shops = require('./store-core');
  const domain = 'distribution-shop.myshopify.com';
  const read = shops.list;
  shops.list = o => o === owner ? [{ platform: 'Shopify', shopifyDomain: domain }] : [];
  try {
    const input = { title: 'Shop-specific', shopDomain: domain };
    assert.equal(dist.create('other', input).ok, false);
    assert.equal(dist.create(owner, input).distribution.shopDomain, domain);
    const other = dist.create(owner, { title: 'Shared' }).distribution;
    compliance.processTopic('shop/redact', domain, {});
    assert(!dist.list(owner).some(r => r.shopDomain === domain));
    assert(dist.list(owner).some(r => r.id === other.id));
  } finally { shops.list = read; }
});
test('同编号的不同事件内容不能混用成功回执，未验证的框架登记不路由客户数据', () => {
  const shop = 'receipt.myshopify.com';
  service.connect(owner, { shopDomain: shop, credentialRef: 'portal:custom_app' });
  assert.equal(service.ownerForShop(shop).ok, false);
  service.recordAuthorization(owner, shop, { ok: true });
  assert.equal(service.ownerForShop(shop).owner, owner);
  const ev = { shopDomain: shop, topic: 'orders/create', eventId: 'same', payload: { id: 1 } };
  assert.equal(service.ingestWebhook(owner, ev).ok, true);
  assert.equal(service.ingestWebhook(owner, { ...ev, payload: { id: 2 } }).ok, false);
  assert.equal(service.ingestWebhook(owner, { ...ev, topic: 'orders/cancelled' }).ok, false);
});
test('真实 HTTP 接收重复 webhook 只同步一次；失败会重放，回执不反射客户与商家信息', async () => {
  const sync = require('./shopify-sync'), vault = require('./shopify-vault');
  const original = [sync.applyEvent, vault.resolveWebhookSecret];
  const hookSecret = require('crypto').randomUUID();
  const raw = JSON.stringify({ id: 1245, email: 'noecho@example.test', customer: { id: 10 } });
  const shop = 'webhook-test.myshopify.com';
  service.ensureShop(owner, shop);
  let count = 0;
  sync.applyEvent = () => ++count === 1 ? { ok: false, code: 'SHOPIFY_SYNC_FAILED' } : { ok: true, action: 'created' };
  vault.resolveWebhookSecret = async () => hookSecret;
  try {
    const statuses = [];
    for (let n = 0; n < 3; n++) {
      const r = await realFetch(origin + '/api/shopify/webhook', { method: 'POST', body: raw, headers: {
        'x-shopify-hmac-sha256': require('./shopify-core').hmacBase64(Buffer.from(raw), hookSecret),
        'x-shopify-shop-domain': shop, 'x-shopify-topic': 'orders/create', 'x-shopify-event-id': 'test-retry'
      } });
      const reply = await r.text();
      statuses.push(r.status);
      assert.doesNotMatch(reply, /example\.test|payload|customer/);
      assert.equal(JSON.parse(reply).ok, n !== 0);
    }
    assert.deepEqual(statuses, [503, 200, 200]);
    assert.equal(count, 2);
  } finally { [sync.applyEvent, vault.resolveWebhookSecret] = original; }
});
test('订阅回执必须命中请求主题、地址和格式；重复报错不能单独作为成功证据', async () => {
  const hook = require('./shopify-webhook');
  const callbackUrl = 'https://example.test/api/shopify/webhook';
  for (const mode of ['wrong-topic', 'wrong-url', 'wrong-format', 'duplicate']) {
    const client = { request: async () => ({ json: { data: { webhookSubscriptionCreate: {
      userErrors: mode === 'duplicate' ? [{ message: 'already exists' }] : [],
      webhookSubscription: { id: 'gid://shopify/WebhookSubscription/1', topic: mode === 'wrong-topic' ? 'ORDERS_PAID' : 'ORDERS_CREATE',
        uri: mode === 'wrong-url' ? 'https://different.example.test/' : callbackUrl, format: mode === 'wrong-format' ? 'XML' : 'JSON' }
    } } } }) };
    assert.equal((await hook.registerWebhooks({ client, callbackUrl, topics: ['orders/create'] })).ok, false);
  }
});
test('用户不能让平台向任意地址发送店铺事件', async () => {
  const { token } = auth.ssoLogin({ email: owner, role: 'owner', app: 'global' });
  const vault = require('./shopify-vault');
  const resolve = vault.resolve;
  let lookedUp = false;
  vault.resolve = async () => { lookedUp = true; throw Error('offline'); };
  try {
    const r = await realFetch(origin + '/api/shopify/webhook/register', { method: 'POST', headers: { Authorization: 'Bearer ' + token },
      body: JSON.stringify({ shopDomain, callbackUrl: 'https://third-party.invalid/' }) });
    assert.equal(r.status, 400);
    assert.equal(lookedUp, false);
  } finally { vault.resolve = resolve; }
});
test('请求日志对买家确认链接做脱敏，原始一次性路径不可见', async () => {
  await realFetch(origin + '/api/flow/confirm/synthetic-marker-only');
  const { token } = await auth.login({ username: 'superadmin', password: require('./test-setup').SUPERADMIN_PWD }, 'isolated');
  const r = await realFetch(origin + '/api/system/requests', { headers: { Authorization: 'Bearer ' + token } });
  assert.equal(r.status, 200);
  const body = await r.json();
  assert.ok(body.requests.some(row => row.path.startsWith('/api/flow/confirm/')));
  assert.doesNotMatch(JSON.stringify(body), /synthetic-marker-only/);
});
test('同店并发绑定只允许一次写入；未确认渠道和停用地点不能自动选中', async () => {
  const connect = require('./shopify-connect');
  const domain = 'only-one.myshopify.com';
  const item = connect.createPendingInstall({ shop: domain, token: { shop: domain, accessToken: require('crypto').randomUUID() } });
  let imports = 0;
  const fetchImpl = async url => {
    const meta = { publications: { nodes: [{ id: 'gid://shopify/Publication/1', catalog: { title: 'Other' } }] },
      locations: { nodes: [{ id: 'gid://shopify/Location/1', isActive: false }] } };
    if (url.endsWith('/import')) imports++;
    return { ok: true, json: async () => ({ ok: true, collection: { status: 'verified' }, data: meta }) };
  };
  const input = { owner, installId: item.id, fetchImpl, autoRegisterWebhooks: false, identityUrl: 'https://portal.invalid' };
  const results = await Promise.all([connect.completePendingInstall(input), connect.completePendingInstall(input)]);
  assert.equal(imports, 1);
  assert.equal(results.filter(r => r.ok).length, 1);
  const done = results.find(r => r.ok);
  assert.equal(done.store.shopifyAutoPublish, false);
  assert.equal(done.meta.publicationId, '');
  assert.equal(done.meta.locationId, '');
  assert.equal(service.ownerForShop(domain).owner, owner);
  const connector = require('./app-recommendations').list(owner, domain).items.find(a => a.required);
  assert.equal(connector.evidence, 'oauth');
  assert.equal(connector.status, 'installed');
});
test('重启后错误密钥不能删除仍可恢复的待绑定记录', () => {
  const file = require.resolve('./shopify-connect');
  const original = process.env.SSO_SECRET;
  const shop = 'recoverable.myshopify.com';
  const id = require(file).createPendingInstall({ shop, token: { shop, accessToken: require('crypto').randomUUID() } }).id;
  try {
    process.env.SSO_SECRET = require('crypto').randomUUID();
    delete require.cache[file];
    assert.throws(() => require(file).getPendingInstall(id), /PENDING/);
  } finally { process.env.SSO_SECRET = original; delete require.cache[file]; }
  assert.equal(require(file).getPendingInstall(id).shop, shop);
});
test('人工队列拒绝覆盖已签收的目标、图片、属性、货号和搜索信息；保留多变体与草稿模式', async () => {
  const L = require('./listing-core'), S = require('./store-core'), opt = require('./shopify-optimize'), jobs = require('./shopify-jobs');
  const source = { id: 'L', storeId: 'S', platform: 'Shopify', title: 'Signed item', desc: 'Actual facts', priceUsd: 3,
    shopifyVariants: ['Red', 'Blue'].map(c => ({ sku: c, price: 3, optionValues: [{ optionName: 'Color', name: c }] })) };
  const target = { id: 'S', status: 'active', shopifyDomain: shopDomain, shopUrl: 'https://store.example.test',
    platform: 'Shopify', shopifyAutoPublish: false, shopifyPublicationId: 'gid://shopify/Publication/8' };
  const originals = [L.get, S.get, opt.prepareQueue, jobs.enqueue, jobs.tick];
  const submissions = [];
  const access = auth.ssoLogin({ email: owner, role: 'owner', app: 'global' });
  try {
    L.get = () => source;
    S.get = () => target;
    opt.prepareQueue = async () => ({ ok: true, listing: source, approval: { contentHash: 'sample' } });
    jobs.enqueue = (o, id, shop, item) => { submissions.push(item); return { ok: true }; };
    jobs.tick = async () => [];
    const submit = extra => realFetch(origin + '/api/shopify/queue', { method: 'POST', headers: { Authorization: 'Bearer ' + access.token },
      body: JSON.stringify({ listingId: 'L', shopDomain, ...extra }) });
    for (const override of [{ shopDomain: 'wrong.myshopify.com' }, { metaTitle: 'changed' }, { attributes: { powerW: 999 } },
      { images: [{ url: 'https://example.test/fake' }] }, { sku: 'new' }, { publicationId: 'gid://shopify/Publication/50' }]) {
      assert.equal((await submit(override)).status, 409);
    }
    assert.equal(submissions.length, 0);
    assert.equal((await submit({})).status, 202);
    assert.equal(submissions[0].autoPublish, false);
    assert.equal(submissions[0].variants.length, 2);
    assert.equal(service.ownerForShop(shopDomain).ok, false, '仅凭排队请求不能认领店铺接收事件和客户合规包');
  } finally { [L.get, S.get, opt.prepareQueue, jobs.enqueue, jobs.tick] = originals; }
});
test('渠道文案不可截断追踪网址；编辑后禁止超长且不沿用原发布回执', () => {
  const d = require('./content-distribution');
  const raw = { title: 'A guide', channels: ['x', 'x', 'constructor'], sourceUrl: 'https://example.test/' + 'a'.repeat(315), campaign: 'a'.repeat(83) };
  const bad = d.create(owner, raw);
  assert.ok(!bad.ok || bad.distribution.variants[0].text.includes(bad.distribution.variants[0].link));
  const out = d.create(owner, { ...raw, sourceUrl: 'https://example.test/guide' }).distribution;
  assert.deepEqual(out.channels, ['x']);
  assert.equal(new URL(out.variants[0].link).searchParams.get('utm_campaign'), out.campaign);
  assert.equal(d.updateVariant(owner, out.id, { channel: 'x', text: 'a'.repeat(281) }).ok, false);
  assert.equal(d.updateVariant(owner, out.id, { channel: 'x', status: 'published', externalUrl: 'https://x.com/example/status/1' }).ok, true);
  const edited = d.updateVariant(owner, out.id, { channel: 'x', text: 'Updated facts' });
  assert.equal(edited.distribution.variants[0].published, false);
});
test('连接器不得手动标记已装，框架登记不能冒充店铺授权', () => {
  const apps = require('./app-recommendations');
  const appId = 'guixin-connector';
  service.ensureShop(owner, shopDomain);
  assert.equal(apps.setStatus(owner, { shopDomain, appId, status: 'installed' }).ok, false);
  assert.equal(apps.list(owner, shopDomain).items.find(a => a.id === appId).status, 'not_started');
});
test('库存按地点和名称验收，缺失值不能视为零，数量不足不能只看第一个地点', async () => {
  for (const mode of ['zero-missing', 'second-wrong', 'all-correct']) {
    const p = product(mode);
    p.variants[0].inventoryQuantities = [0, 1].map(i => ({ locationId: 'gid://shopify/Location/' + (i + 1), name: 'available', quantity: i }));
    const row = remote(mode);
    const inv = row.variants.nodes[0];
    inv.inventoryQuantity = 0;
    inv.inventoryItem = { loc0: mode === 'zero-missing' ? null : { quantities: [{ name: 'available', quantity: 0 }] },
      loc1: { quantities: [{ name: 'available', quantity: mode === 'second-wrong' ? 2 : 1 }] } };
    let sent = false;
    const r = await upload.upload(owner, shopDomain, p, shopClient(() => ({ product: sent ? row : null }), () => { sent = true; return row; }));
    assert.equal(r.ok, mode === 'all-correct', mode);
  }
});
test('签收指纹覆盖非图片流程的变体、库存、图片、属性、店铺和货号', () => {
  const { contentHash } = require('./review-core');
  const base = { id: 'QA', title: 'Item', platform: 'Shopify', storeId: 'one', facts: {} };
  for (const extra of [{ shopifyVariants: [{ sku: 'A', inventoryQuantity: 5 }] }, { shopifyImages: [{ url: 'https://example.test/b.jpg' }] },
    { shopifySku: 'changed' }, { shopifyHandle: 'second' }, { storeId: 'two' }, { facts: { c3_specs: { powerW: 55 } } }]) {
    assert.notEqual(contentHash(base), contentHash({ ...base, ...extra }));
  }
});
test('草稿模式不会默认上线，手填搜索信息过长不能静默截断', () => {
  const cfg = require('./shopify-auto').resolveConfig;
  const shop = { status: 'active', platform: 'Shopify', shopifyDomain: shopDomain, shopifyPublicationId: 'gid://shopify/Publication/123' };
  const listing = { id: 'QA', title: 'A short title', desc: 'Short facts', priceUsd: 5 };
  assert.equal(cfg(listing, shop).product.autoPublish, false);
  assert.equal(cfg({ ...listing, metaTitle: 'a'.repeat(71) }, shop).ok, false);
  assert.equal(cfg({ ...listing, shopifyVariants: [{ inventoryQuantity: -3 }] }, { ...shop, shopifyLocationId: 'gid://shopify/Location/4' }).ok, false);
});
test('分析另一个账号时保留原账号的需求信号', () => {
  const g = require('./growth-service');
  for (const account of [owner, 'neighbour']) assert.equal(g.analyze(account, { inquiries: [{ text: 'Idea ' + account }] }).ok, true);
  assert.equal(g.listSignals(owner).length, 1);
  assert.equal(g.listSignals('neighbour').length, 1);
});
test('手动重放和对账按团队隔离，即使不指定 owner 也不能启动其他店任务', async () => {
  const scope = require('./shopify-reconcile');
  const { token } = auth.ssoLogin({ email: owner, role: 'owner', app: 'global' });
  const old = { replayFailed: scope.replayFailed, reconcileAll: scope.reconcileAll };
  const called = [];
  try {
    scope.replayFailed = scope.reconcileAll = input => { called.push(input); return { ok: true, total: 0 }; };
    for (const route of ['jobs/replay', 'reconcile']) {
      const r = await realFetch(origin + '/api/shopify/' + route, { method: 'POST', headers: { Authorization: 'Bearer ' + token }, body: '{}' });
      assert.equal(r.status, 200);
    }
    assert.deepEqual(called.map(c => c.owners), [[owner], [owner]]);
  } finally { Object.assign(scope, old); }
});
test('试运行重放/对账无业务写、无同步游标推进，只报告本租户候选项', async () => {
  const scope = require('./shopify-reconcile');
  const sync = require('./shopify-sync');
  const old = { applyOrder: sync.applyOrder, applyProduct: sync.applyProduct, applyEvent: sync.applyEvent };
  const events = [owner, 'neighbour'].map((o, i) => ({ owner: o, eventId: String(i), shopDomain }));
  service.ensureShop(owner, shopDomain);
  const before = service.load();
  let calls = 0;
  try {
    sync.applyOrder = sync.applyProduct = sync.applyEvent = () => { calls++; return { ok: true }; };
    const results = scope.replayFailed({ dryRun: true, events, owners: [owner] });
    const r = await scope.reconcileOne({ owner, shopDomain }, { dryRun: true, resolve: async () => ({}), createClient: () => ({ listAll: async () => [{ id: 12 }] }) });
    assert.equal(calls, 0);
    assert.equal(results.total, 1);
    assert.equal(results.results[0].action, 'preview');
    assert.ok(r.dryRun && r.orders === 1 && r.products === 1);
    assert.deepEqual(service.load(), before);
  } finally { Object.assign(sync, old); }
});
test('落地页访客咨询只进入发布者的询盘箱：同意、去重、加密、无回显', async () => {
  const g = require('./growth-service');
  const rec = landing.save(owner, { templateSlug: 'electronics', title: 'QA', brandName: 'QA', publicSlug: 'qa-enquiry' }).page;
  const form = { slug: rec.publicSlug, email: 'inquiry@example.test', message: 'Question for a merchant', consent: true, owner: 'neighbour' };
  const post = body => realFetch(origin + '/api/landing/inquiry', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  assert.equal((await post(form)).status, 404);
  landing.publishLocal(owner, rec.id);
  assert.match(landing.render(landing.getPublic(rec.publicSlug)), /\/api\/landing\/inquiry/);
  assert.equal((await post({ ...form, consent: false })).status, 400);
  for (let i = 0; i < 2; i++) {
    const r = await post(form);
    assert.equal(r.status, 201);
    assert.deepEqual(await r.json(), { ok: true });
  }
  assert.equal(g.listInquiries(owner).filter(r => r.buyer === form.email && r.text === form.message).length, 1);
  assert.equal(g.listInquiries('neighbour').length, 0);
  assert.doesNotMatch(JSON.stringify(store.load('growth.json', {})), /inquiry@|Question for a merchant/);
});
const realFetch = global.fetch;
let origin;
test.before(async () => {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  origin = 'http://127.0.0.1:' + server.address().port;
});
test.after(() => { server.closeAllConnections(); server.close(); });
test.afterEach(() => { global.fetch = realFetch; });
function portal(user) {
  global.fetch = async url => {
    assert.ok(String(url).startsWith('https://portal.invalid/api/sso/'));
    return { status: 200, ok: true, json: async () => ({ ok: true, entitled: true, user }) };
  };
}
test('门户核销保留团队归属，viewer 无法写入、导出客户数据', async () => {
  portal({ email: 'member@example.test', dataOwner: owner, role: 'viewer' });
  const response = await realFetch(origin + '/api/auth/sso?ticket=synthetic');
  assert.equal(response.status, 200);
  const { token } = await response.json();
  const s = auth.authenticateToken(token);
  assert.equal(s.dataOwner, owner);
  assert.equal(s.dataRole, 'viewer');
  const headers = { Authorization: 'Bearer ' + token };
  assert.equal((await realFetch(origin + '/api/shopify/compliance/requests/test/export', { headers })).status, 403);
  assert.equal((await realFetch(origin + '/api/shopify/queue', { method: 'POST', headers, body: '{}' })).status, 403);
});
test('门户权限复查不能继续使用旧团队或旧角色', async () => {
  const email = 'old-team@example.test';
  const { token } = auth.ssoLogin({ email, dataOwner: owner, role: 'editor' });
  portal({ email, dataOwner: 'next@example.test', role: 'viewer' });
  const checked = await auth.checkSsoEntitlement(token, 'ecom');
  const s = auth.authenticateToken(token);
  assert.ok(!checked.ok && !s || (s.dataOwner === 'next@example.test' && s.dataRole === 'viewer'));
});
test('本地未开通账号同邮箱转门户后，原密码不能获得付费工作区', async () => {
  const email = 'prior@example.test', password = require('crypto').randomUUID() + 'Qa9';
  assert.equal((await auth.registerUser({ email, username: email, password })).ok, true);
  assert.equal(auth.ssoLogin({ email, dataOwner: owner, role: 'viewer' }).ok, true);
  assert.equal((await auth.login({ email, password }, 'synthetic')).ok, false);
});
test('公网与生产缺少专用数据键不能用通用密钥加密', () => {
  const key = process.env.OPC_DATA_KEY;
  try {
    delete process.env.OPC_DATA_KEY;
    process.env.OPC_PUBLIC_MODE = '1';
    assert.throws(() => pii.encryptJson({}), /PII/);
    delete process.env.OPC_PUBLIC_MODE;
    process.env.NODE_ENV = 'production';
    assert.throws(() => pii.encryptJson({}), /PII/);
  } finally { process.env.NODE_ENV = 'test'; delete process.env.OPC_PUBLIC_MODE; process.env.OPC_DATA_KEY = key; }
});
for (const replay of [false, true]) test('错键不可覆盖，原密钥可恢复：' + (replay ? '重放' : '订单'), () => {
  const key = process.env.OPC_DATA_KEY;
  const d = service.empty();
  if (replay) d.webhooks.push({ shopDomain, replayPayload: { id: 42 } });
  else d.orders.push({ shopDomain, email: 'protected@example.test' });
  service.save(d);
  try {
    process.env.OPC_DATA_KEY = require('crypto').randomUUID();
    assert.throws(() => service.save(service.load()), /PII|DECRYPT/);
  } finally { process.env.OPC_DATA_KEY = key; }
  assert.deepEqual(service.load(), d);
});
function seedOrders() {
  service.save(service.empty());
  service.ensureShop(owner, shopDomain);
  const d = service.load();
  d.orders = [
    { owner, shopDomain, shopifyId: '77', customerId: '88', email: 'unrelated@example.test' },
    { owner, shopDomain, shopifyId: '81', customerId: '77', email: 'buyer@example.test', shippingAddress: { address1: 'private-road' }, note: 'private-note', custom: 'private-other' },
    { owner, shopDomain, shopifyId: '82', customerId: '99', phone: '123444' }
  ];
  d.webhooks.push({ shopDomain, topic: 'orders/create', replayPayload: { id: 81, customer: { id: 77, email: 'buyer@example.test' } } });
  service.save(d);
}
test('客户 ID 不是订单 ID，订单请求按真实订单匹配，冲突客户不能串单', () => {
  seedOrders();
  const orders = p => compliance.collectCustomerOrders(shopDomain, p).orders.map(o => o.shopifyId);
  assert.deepEqual(orders({ customer: { id: 77, phone: '123444' } }), ['81']);
  assert.deepEqual(orders({ orders_requested: [81] }), ['81']);
  assert.deepEqual(orders({ customer: { id: 88 }, orders_requested: [81] }), []);
});
test('合规包以白名单导出且加密保存，历史明文包再次导出也受约束', () => {
  seedOrders();
  const p = { customer: { email: 'buyer@example.test' }, data_request: { id: 'audit-export' } };
  const result = compliance.processTopic('customers/data_request', shopDomain, p);
  assert.equal(result.ordersFound, 1);
  const saved = store.load(compliance.REQUEST_FILE, {});
  assert.doesNotMatch(JSON.stringify(saved), /private-|buyer@|"shopifyId"/);
  assert.equal(compliance.exportRequest('', result.exportId).ok, false);
  const order = compliance.exportRequest(owner, result.exportId).request.orders[0];
  assert.equal(order.shopifyId, '81');
  assert.doesNotMatch(JSON.stringify(order), /private-|buyer@/);
  store.save(compliance.REQUEST_FILE, { requests: [{ owner, id: 'old', shopDomain, orders: service.load().orders }] });
  assert.doesNotMatch(JSON.stringify(compliance.exportRequest(owner, 'old')), /private-|buyer@/);
});
test('客户删除覆盖嵌套 replay 与台账地址，不误删同数字订单', () => {
  seedOrders();
  store.save('orders.json', [pii.sealOrder({ owner, orderNo: shopDomain + '/#81', externalId: '81', shippingAddress: { address1: 'private-road' } })]);
  compliance.processTopic('customers/redact', shopDomain, { customer: { id: 77, email: 'buyer@example.test' }, orders_to_redact: [81] });
  const d = service.load();
  assert.equal(d.orders[0].email, 'unrelated@example.test');
  assert.doesNotMatch(JSON.stringify(d), /private-road|buyer@|replayPayload/);
  assert.doesNotMatch(JSON.stringify(require('./ecosystem-nodes').listOrders(owner)), /private-road/);
});
test('商店擦除按店铺而非 owner 清理落地页、安装记录及分发记录', () => {
  const files = ['merchant_landings.json', 'app_installations.json', 'content_distributions.json'];
  const other = { owner, shopDomain: 'another.myshopify.com' };
  for (const name of files) store.save(name, [{ owner, shopDomain }, other]);
  compliance.processTopic('shop/redact', shopDomain, { shop_domain: shopDomain });
  for (const name of files) assert.deepEqual(store.load(name, []), [other]);
});
const page = slug => ({ templateSlug: 'electronics', title: 'A new item', brandName: 'QA', shopDomain, publicSlug: slug });
test('保存不暗发，短名与已发布快照保留到人工再次发布', () => {
  const rec = landing.save(owner, page('live-page')).page;
  landing.publishLocal(owner, rec.id);
  landing.save(owner, { ...page('updated'), id: rec.id, title: 'Waiting for approval' });
  assert.equal(landing.getPublic('updated'), null);
  assert.equal(landing.getPublic('live-page').title, rec.title);
  assert.equal(landing.save('other', page('live-page')).ok, false);
  landing.publishLocal(owner, rec.id);
  assert.equal(landing.getPublic('updated').title, 'Waiting for approval');
  assert.equal(landing.getPublic('live-page'), null);
});
test('空白商家页面不从样例继承产品、认证、FAQ、图片、承诺或平台留资', () => {
  const rec = landing.save(owner, page('no-samples')).page;
  const cfg = landing.buildConfig(rec);
  assert.ok(!cfg.hero.image && !cfg.hero.badges?.length && !cfg.stats?.length && !cfg.faqs?.length && !rec.subtitle);
  const html = landing.render(rec);
  assert.doesNotMatch(html, /FAQPage|\/api\/delivery\/intake|\/intake\.html|1 个工作日/);
});
function transport(handler) {
  return { vaultResolve: async () => ({}), clientFactory: () => ({
    request: async (_, req) => ({ status: 200, json: { data: await handler(JSON.parse(req.body)) } })
  }) };
}
function pageTransport(mode, calls) {
  return transport(({ query, variables }) => {
    calls.push(query);
    if (query.includes('LandingPagesLookup')) return { pages: { nodes: mode === 'collision' ? [{ id: 'gid://shopify/Page/400', handle: 'landing-collision' }] : [], pageInfo: { hasNextPage: false } } };
    const input = variables.page;
    if (Object.hasOwn(input, 'seo') || /\bseo\s*\{/.test(query)) throw new Error('Page has no seo field');
    assert.match(query, /seoTitle:\s*metafield\(/);
    const tag = key => input.metafields.find(m => m.namespace === 'global' && m.key === key);
    const result = { id: 'gid://shopify/Page/5', handle: input.handle, title: input.title, isPublished: input.isPublished,
      seoTitle: { value: tag('title_tag').value }, seoDescription: { value: tag('description_tag').value } };
    if (mode === 'seo') result.seoTitle = null;
    if (mode === 'status') result.isPublished = !input.isPublished;
    if (mode === 'handle') result.handle += '-1';
    return { [variables.id ? 'pageUpdate' : 'pageCreate']: { page: result, userErrors: [] } };
  });
}
test('Shopify 2026-10 Page 仅用受支持字段；回执逐值校验；独立发布通道', async () => {
  for (const mode of ['valid', 'seo', 'status', 'handle', 'collision']) {
    // Each independent delivery case gets a fresh starter account, not an exemption from its quota.
    const pageOwner = 'page-' + mode + '@example.test';
    const saved = landing.save(pageOwner, { ...page(mode), subtitle: 'Merchant facts', ctaUrl: 'https://example.test/' });
    assert.equal(saved.ok, true, saved.code);
    const rec = saved.page;
    const calls = [];
    const out = await landing.publishShopify(pageOwner, rec.id, { publish: true }, pageTransport(mode, calls));
    assert.ok(calls.length > 0, '应实际调用页面客户端：' + mode);
    if (mode !== 'collision') assert.ok(calls.some(q => /mutation/.test(q)), '应验证写入回执：' + mode);
    assert.equal(out.ok, mode === 'valid', mode);
    assert.equal(landing.getPublic(mode), null);
    if (mode === 'collision') assert.ok(!calls.some(q => /mutation/.test(q)));
  }
});
function article(opts = {}) {
  return drafts.pushDraft({ type: 'article', owner, shopDomain, fields: { title: 'A', content: 'B', meta_title: 'C', meta_description: 'D', ...opts.fields },
    ...transport(({ query, variables }) => {
      if (query.includes('blogs(')) return { blogs: { nodes: [{ id: 'gid://shopify/Blog/1', handle: 'journal' }, { id: 'gid://shopify/Blog/2', handle: 'news' }] } };
      if (query.includes('articleCreate')) {
        if (opts.capture) opts.capture(variables.article);
        return { articleCreate: { userErrors: [], article: { id: 'gid://shopify/Article/2', isPublished: !!opts.live,
          blog: opts.omitBlog ? null : { handle: opts.returnedBlog || (variables.article.blogId.endsWith('/2') ? 'news' : 'journal') } } } };
      }
      return { metafieldsSet: { userErrors: [], metafields: opts.receipt || [] } };
    })
  });
}
test('文章空回执、错误回执均未验证，已公开不能冒充草稿', async () => {
  for (const receipt of [[], [{ namespace: 'global', key: 'title_tag', value: 'Wrong' }]]) {
    const out = await article({ receipt });
    assert.ok(out.ok && out.seoWritten === false && out.warnings.length > 0);
  }
  assert.equal((await article({ live: true })).ok, false);
  const product = await drafts.pushDraft({ type: 'product', owner, shopDomain, fields: { title: 'A', content: 'B' },
    ...transport(() => ({ productCreate: { userErrors: [], product: { id: 'gid://shopify/Product/2', status: 'ACTIVE' } } })) });
  assert.equal(product.ok, false);
});
test('文章可明确指定现有博客栏目及去重标签，未知栏目不回退', async () => {
  let created;
  await article({ fields: { blog_handle: 'news', tags: 'New, Useful, New' }, capture: a => { created = a; } });
  assert.equal(created.blogId, 'gid://shopify/Blog/2');
  assert.deepEqual(created.tags, ['New', 'Useful']);
  assert.equal((await article({ fields: { blog_handle: 'news' }, omitBlog: true })).ok, false);
  assert.equal((await article({ fields: { blog_handle: 'news' }, returnedBlog: 'other' })).ok, false);
  assert.equal((await article({ fields: { blog_handle: 'missing' } })).ok, false);
});
const product = handle => ({ approved: true, handle, title: 'QA item', variants: [{ sku: 'A-1', price: '10' }] });
const remote = handle => ({ id: 'gid://shopify/Product/41', handle, title: 'QA item', status: 'DRAFT', variants: { nodes: [{ sku: 'A-1', price: '10' }] }, media: { nodes: [] } });
function shopClient(read, write) {
  return { shopDomain, request: async (_, req) => {
    const { query, variables } = JSON.parse(req.body);
    if (query.includes('productByIdentifier')) return { status: 200, json: { data: await read(variables.identifier.handle) } };
    return { status: 200, json: { data: { productSet: { userErrors: [], product: await write(variables.input.handle) } } } };
  } };
}
test('商品只认新鲜回读，金额按数值，SEO 缺失、错 ID 和坏查询不能通过', async () => {
  for (const mode of ['missing', 'money', 'seo', 'wrong-id', 'invalid-query']) {
    let sent = false;
    const client = shopClient(h => {
      if (mode === 'invalid-query') return {};
      if (!sent || mode === 'missing') return { product: null };
      const row = remote(h);
      if (mode === 'money') row.variants.nodes[0].price = '10.00';
      if (mode === 'wrong-id') row.id += '1';
      return { product: row };
    }, h => { sent = true; return remote(h); });
    const result = await upload.upload(owner, shopDomain, { ...product(mode), ...(mode === 'seo' ? { metaTitle: 'Required SEO' } : {}) }, client);
    assert.equal(result.ok, mode === 'money', mode);
    if (mode === 'invalid-query') assert.equal(sent, false);
  }
});
test('同名商品冲突后重试不能认领远端现存商品', async () => {
  const client = shopClient(h => ({ product: remote(h) }), () => assert.fail('unexpected mutation'));
  for (let i = 0; i < 2; i++) assert.equal((await upload.upload(owner, shopDomain, product('occupied'), client)).code, 'HANDLE_CONFLICT');
});
test('并行两个商品各自留存回执，不覆盖另一任务', async () => {
  const sent = new Set();
  const client = shopClient(h => ({ product: sent.has(h) ? remote(h) : null }), h => { sent.add(h); return remote(h); });
  const results = await Promise.all(['one', 'two'].map(h => upload.upload(owner, shopDomain, product(h), client)));
  assert.ok(results.every(r => r.ok));
  for (const h of sent) assert.equal(upload.records().find(r => r.handle === h)?.status, 'verified');
});
test('拒绝静默截断、空值、重复字段和无效类型；非拉丁 handle 稳定', () => {
  const field = { namespace: 'specs', key: 'power', type: 'number_integer', value: '1' };
  for (const fields of [[field, field], [{ ...field, value: 'abc' }], [{ ...field, value: '' }], Array.from({ length: 26 }, (_, i) => ({ ...field, key: 'field' + i }))]) {
    assert.equal(upload.normalizeMetafields(fields).ok, false);
  }
  assert.ok(upload.validate({ ...product('long'), metaTitle: 'a'.repeat(71) }).length);
  assert.notEqual(upload.deriveHandle('电源', '蓝'), upload.deriveHandle('水壶', '黑'));
});
