// ============================================================
// test-content-batch.js — 批量内容 / SEO 草稿工作区
// 覆盖：多商品导入与账号隔离、事实约束与搜索预览、批量修改和版本保存、
//       批量生成（注入模型替身）、旧回执过期判断、文章草稿与隐藏落地页写入、
//       HTTP 契约 / 未登录 / 跨账号 / 未确认拦截。
// ============================================================
'use strict';
require('./test-setup');
require('./test-isolate');
process.env.SSO_SECRET = process.env.SSO_SECRET || 'content-batch-test-sso';
if (!process.env.IDENTITY_URL) process.env.IDENTITY_URL = 'http://127.0.0.1:1';
const http = require('http');
const listing = require('./listing-core');
const contentBatch = require('./content-batch');
const { server } = require('./platform-api');

let pass = 0, fail = 0;
function ok(cond, msg, extra) {
  if (cond) { pass++; console.log('  ✅ ' + msg); }
  else { fail++; console.log('  ❌ ' + msg + (extra === undefined ? '' : ' → ' + JSON.stringify(extra))); }
}
function request(port, method, p, body, token) {
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? null : Buffer.from(JSON.stringify(body), 'utf8');
    const headers = {};
    if (payload) { headers['Content-Type'] = 'application/json'; headers['Content-Length'] = payload.length; }
    if (token) headers.Authorization = 'Bearer ' + token;
    const r = http.request({ host: '127.0.0.1', port, path: p, method, headers }, res => {
      let buf = '';
      res.setEncoding('utf8');
      res.on('data', c => buf += c);
      res.on('end', () => {
        let j = null; try { j = JSON.parse(buf); } catch (e) { j = { _raw: buf }; }
        resolve({ status: res.statusCode, body: j });
      });
    });
    r.on('error', reject);
    if (payload) r.write(payload);
    r.end();
  });
}

const OWNER_A = 'batch-a@example.test';
const OWNER_B = 'batch-b@example.test';
const GOOD = {
  article: {
    title: 'A practical guide to choosing a stoneware tea bowl',
    excerpt: 'A clear guide to choosing a stoneware tea bowl by size and use, using only confirmed product facts.',
    content: 'A stoneware tea bowl is a useful daily vessel for people who want a simple tea service at home.\n\n## What the facts say\nThis bowl is made from stoneware clay and is suitable for daily tea service. Check the listed measurements before choosing it for your table ritual. Keep the care simple and follow the confirmed product notes.',
    blog_handle: 'journal', tags: 'Guides, Tea'
  },
  seo: {
    meta_title: 'Stoneware Tea Bowl Guide',
    meta_description: 'A practical guide to choosing a stoneware tea bowl by size and use. Review the confirmed material and measurements before you decide.'
  },
  landing: {
    brandName: 'Guixin Test', title: 'Stoneware tea bowls for daily tea service',
    subtitle: 'A simple guide to size and use based on confirmed product facts.',
    ctaLabel: 'Contact us', seoTitle: 'Stoneware Tea Bowl Guide',
    seoDescription: 'A practical guide to choosing a stoneware tea bowl by size and use. Review confirmed facts before you decide.'
  }
};

function makeListing(owner, n) {
  const r = listing.add({
    title: 'Stoneware Tea Bowl ' + n,
    desc: 'A hand finished stoneware tea bowl for daily tea service.',
    material: 'stoneware clay', craft: 'wheel thrown and hand finished', size: '12 cm diameter',
    use: 'daily tea service', facts: { brand: 'Guixin Test' }
  }, owner);
  if (!r.ok) throw new Error('listing add failed: ' + JSON.stringify(r));
  return r.listing;
}

(async function main() {
  console.log('\n[模块：导入、账号隔离、事实检查与预览]');
  const l1 = makeListing(OWNER_A, 1);
  const l2 = makeListing(OWNER_A, 2);
  const l3 = makeListing(OWNER_B, 3);
  const imp = contentBatch.importListings(OWNER_A, { listingIds: [l1.id, l2.id, l3.id, 'missing-id'], locale: 'en' });
  ok(imp.ok && imp.added === 2 && imp.skipped === 2, '导入当前账号商品：2 个成功，他人商品和不存在商品跳过', imp);
  ok(imp.workspace.items.length === 2 && imp.workspace.items.every(x => x.locale === 'en'), '批量工作区按账号保存商品与语言');
  const item1 = imp.workspace.items.find(x => x.listingId === l1.id);
  const item2 = imp.workspace.items.find(x => x.listingId === l2.id);
  ok(item1 && item1.source.material === 'stoneware clay' && item1.source.measurements === '12 cm diameter' && item1.source.brand === 'Guixin Test', '商品事实（材质/规格/品牌）进入草稿源资料');
  ok(item1.analysis && item1.analysis.preview && item1.analysis.completeness.article.score === 0 && !item1.analysis.blocked, '初始草稿给出完整度与搜索预览，不伪造已完成');
  ok(contentBatch.list(OWNER_B).workspace.items.length === 0, '其他账号看不到该商家的批量草稿');
  const impAgain = contentBatch.importListings(OWNER_A, { listingIds: [l1.id] });
  ok(!impAgain.ok && impAgain.code === 'NOT_FOUND', '重复导入同一商品不会重复创建草稿');

  console.log('\n[模块：批量修改、版本保存与事实校验]');
  let saved = contentBatch.save(OWNER_A, { items: [{ id: item1.id, outputs: GOOD, shopDomain: 'shop-a.myshopify.com' }] });
  ok(saved.ok && saved.changed === 1, '批量保存修改成功');
  let cur = saved.workspace.items.find(x => x.id === item1.id);
  ok(cur.outputs.article.title === GOOD.article.title && cur.outputs.seo.meta_title === GOOD.seo.meta_title && cur.outputs.landing.title === GOOD.landing.title, '文章、搜索与落地页草稿内容已保存');
  ok(cur.revision === 2 && cur.versions.length === 2, '保存后生成新版本并保留导入版本');
  ok(cur.analysis.completeness.article.score === 100 && cur.analysis.completeness.seo.score === 100 && cur.analysis.completeness.landing.score === 100, '六项完整度评分可计算');
  ok(cur.analysis.preview.title === GOOD.seo.meta_title && cur.analysis.preview.description === GOOD.seo.meta_description && cur.analysis.preview.titleLength === GOOD.seo.meta_title.length, '搜索标题/描述预览与字数来自当前草稿');
  const same = contentBatch.save(OWNER_A, { items: [{ id: item1.id, outputs: GOOD, shopDomain: 'shop-a.myshopify.com' }] });
  ok(same.ok && same.changed === 0 && same.workspace.items.find(x => x.id === item1.id).versions.length === 2, '内容没变化时不重复增加版本');
  const bad = contentBatch.save(OWNER_A, { items: [{ id: item1.id, outputs: Object.assign({}, GOOD, { article: Object.assign({}, GOOD.article, { content: GOOD.article.content + ' This product is certified and measures 99 cm.' }) }) }] });
  cur = bad.workspace.items.find(x => x.id === item1.id);
  ok(cur.analysis.blocked === true && cur.analysis.bannedHits.some(x => /certified/.test(x)) && cur.analysis.bannedHits.some(x => /数字或规格/.test(x)), '禁用宣称与源资料没有的数字会被标出');
  saved = contentBatch.save(OWNER_A, { items: [{ id: item1.id, outputs: GOOD }] });
  ok(saved.ok && saved.workspace.items.find(x => x.id === item1.id).analysis.blocked === false, '改回只引用商品事实的文案后检查通过');

  console.log('\n[模块：写入未发布草稿、旧回执与重复写入保护]');
  let calls = [];
  const depsArticle = {
    pushDraft: async (o) => {
      calls.push(o);
      return { ok: true, id: '9001', handle: 'stoneware-tea-bowl-guide', adminUrl: 'https://admin.shopify.com/store/qa/content/articles/9001', hidden: true, isPublished: false, warnings: [] };
    }
  };
  let push = await contentBatch.push(OWNER_A, { itemId: item1.id, target: 'article', shopDomain: 'shop-a.myshopify.com' }, depsArticle);
  ok(!push.ok && push.code === 'CONFIRM_REQUIRED' && push.status === 409 && calls.length === 0, '未确认时拒绝写入 Shopify');
  push = await contentBatch.push(OWNER_A, { itemId: item1.id, target: 'article', shopDomain: 'shop-a.myshopify.com', confirmed: true }, depsArticle);
  ok(push.ok && push.reused === false && push.receipt.fresh === true && push.receipt.stale === false && push.receipt.hidden === true && push.receipt.isPublished === false, '确认后只写入未发布文章草稿并生成有效回执');
  ok(calls.length === 1 && calls[0].type === 'article' && calls[0].fields.isPublished === undefined && calls[0].fields.title === GOOD.article.title && calls[0].fields.meta_title === GOOD.seo.meta_title, '写入内容来自已保存草稿，不含公开发布动作');
  const curAfterPush = push.workspace.items.find(x => x.id === item1.id);
  ok(curAfterPush.receipts.length === 1 && curAfterPush.receipts[0].fresh === true, '写入后当前回执有效');
  const reuse = await contentBatch.push(OWNER_A, { itemId: item1.id, target: 'article', shopDomain: 'shop-a.myshopify.com', confirmed: true }, depsArticle);
  ok(reuse.ok && reuse.reused === true && calls.length === 1, '相同内容与店铺不会重复写入 Shopify');
  const editedTitle = 'A practical guide to choosing a daily stoneware tea bowl';
  saved = contentBatch.save(OWNER_A, { items: [{ id: item1.id, outputs: Object.assign({}, GOOD, { article: Object.assign({}, GOOD.article, { title: editedTitle }) }) }] });
  const stale = saved.workspace.items.find(x => x.id === item1.id);
  ok(stale.receipts.length === 1 && stale.receipts[0].stale === true && stale.receipts[0].fresh === false, '旧回执在内容修改后标记为已过期，不冒充最新结果');
  push = await contentBatch.push(OWNER_A, { itemId: item1.id, target: 'article', shopDomain: 'shop-a.myshopify.com', confirmed: true }, depsArticle);
  ok(push.ok && push.reused === false && calls.length === 2 && calls[1].fields.title === editedTitle, '修改后可重新写入，使用最新内容');
  const afterSecond = push.workspace.items.find(x => x.id === item1.id);
  ok(afterSecond.receipts.length === 2 && afterSecond.receipts[0].stale === true && afterSecond.receipts[1].fresh === true, '保留旧回执并新增当前有效回执');
  contentBatch.save(OWNER_A, { items: [{ id: item1.id, outputs: Object.assign({}, GOOD, { article: Object.assign({}, GOOD.article, { content: GOOD.article.content + ' certified' }) }) }] });
  const blockedPush = await contentBatch.push(OWNER_A, { itemId: item1.id, target: 'article', shopDomain: 'shop-a.myshopify.com', confirmed: true }, depsArticle);
  ok(!blockedPush.ok && blockedPush.code === 'REDLINE_BLOCKED' && blockedPush.status === 422 && calls.length === 2, '命中禁用词的内容被拒绝写入 Shopify');
  contentBatch.save(OWNER_A, { items: [{ id: item1.id, outputs: GOOD }] });

  console.log('\n[模块：隐藏落地页写入与更新]');
  let landingCalls = [];
  const depsLanding = {
    defaultTemplateSlug: () => 'editorial',
    saveLanding: async (owner2, input) => {
      landingCalls.push({ step: 'save', input });
      return { ok: true, page: { id: input.id || 'LDP-TEST-1', publicSlug: 'guixin-test-stoneware' } };
    },
    publishLandingShopify: async (owner2, id, input) => {
      landingCalls.push({ step: 'publish', id, input });
      return { ok: true, page: { id }, shopify: { id: 'gid://shopify/Page/55', handle: 'landing-guixin-test', isPublished: false, adminUrl: 'https://admin.shopify.com/store/qa/pages/55' } };
    }
  };
  push = await contentBatch.push(OWNER_A, { itemId: item1.id, target: 'landing', shopDomain: 'shop-a.myshopify.com', confirmed: true }, depsLanding);
  ok(push.ok && push.receipt.hidden === true && push.receipt.isPublished === false && push.receipt.draftType === 'hidden_page', '落地页写入 Shopify 隐藏页面并生成回执');
  ok(landingCalls.some(x => x.step === 'save' && x.input.brandName === GOOD.landing.brandName && x.input.title === GOOD.landing.title && x.input.seoTitle === GOOD.landing.seoTitle), '落地页品牌、标题与搜索信息来自已保存文案');
  ok(landingCalls.some(x => x.step === 'publish' && x.input.publish === false), '落地页写入明确要求不公开发布');
  const landingItem = push.workspace.items.find(x => x.id === item1.id);
  ok(landingItem.landingPageId === 'LDP-TEST-1', '隐藏落地页编号已回写到批量草稿');
  const landingEdit = contentBatch.save(OWNER_A, { items: [{ id: item1.id, outputs: Object.assign({}, GOOD, { landing: Object.assign({}, GOOD.landing, { subtitle: 'Updated guide to size and daily tea service based on confirmed facts.' }) }) }] });
  ok(landingEdit.ok, '落地页文案修改并保存');
  push = await contentBatch.push(OWNER_A, { itemId: item1.id, target: 'landing', shopDomain: 'shop-a.myshopify.com', confirmed: true }, depsLanding);
  ok(push.ok && landingCalls.filter(x => x.step === 'save').pop().input.id === 'LDP-TEST-1', '再次写入时更新同一张隐藏落地页，不重复新建');
  const crossPush = await contentBatch.push(OWNER_B, { itemId: item1.id, target: 'article', shopDomain: 'shop-a.myshopify.com', confirmed: true }, depsArticle);
  ok(!crossPush.ok && crossPush.code === 'NOT_FOUND' && crossPush.status === 404, '其他账号不能操作该商家的草稿');

  console.log('\n[模块：批量生成与重新生成（模型替身）]');
  let genCalls = [];
  const genStub = async (spec) => {
    genCalls.push(spec);
    const map = {
      title: spec.type === 'article' ? 'A simple guide to daily tea service' : 'Daily tea guide and facts',
      excerpt: 'A clear summary based on confirmed product facts for daily tea service.',
      content: 'A clear lead paragraph based on confirmed facts.\n\n## Details\nUse the confirmed material, finish and measurements before choosing this bowl for daily tea service. Keep care simple and follow the product facts.',
      meta_title: 'Daily Tea Bowl Guide',
      meta_description: 'A clear guide to daily tea service based on confirmed product facts. Review the confirmed material and measurements before choosing.'
    };
    return { ok: true, text: map[spec.field] || 'Confirmed product facts', aiVerified: true, provider: 'ai', model: 'stub-model', warnings: [], costCny: 0.01, usage: { promptTokens: 10, completionTokens: 5 } };
  };
  const gen = await contentBatch.generate(OWNER_A, { itemIds: [item2.id], targets: ['article', 'seo', 'landing'], overwrite: false }, { generate: genStub });
  ok(gen.ok && gen.changed === 1 && gen.results.length === 9 && gen.results.every(x => x.ok), '批量生成文章、搜索标题描述与落地页文案全部执行');
  const genItem = gen.workspace.items.find(x => x.id === item2.id);
  ok(genItem.outputs.article.title && genItem.outputs.article.excerpt && genItem.outputs.article.content && genItem.outputs.seo.meta_title && genItem.outputs.seo.meta_description, '文章与搜索文案写入草稿');
  ok(genItem.outputs.landing.title && genItem.outputs.landing.subtitle && genItem.outputs.landing.seoTitle && genItem.outputs.landing.seoDescription && genItem.outputs.landing.brandName === 'Guixin Test', '落地页文案写入草稿且保留真实品牌名');
  ok(genItem.analysis.blocked === false && genItem.versions.length >= 2 && genCalls.length === 9 && genCalls.every(x => x.locale === 'en'), '生成结果保留英文语言与版本记录');
  const genAgain = await contentBatch.generate(OWNER_A, { itemIds: [item2.id], targets: ['article'], overwrite: false }, { generate: genStub });
  ok(genAgain.ok && genAgain.changed === 0 && genAgain.results.every(x => x.skipped === true) && genCalls.length === 9, '不覆盖已有内容时跳过已填写项');
  const regen = await contentBatch.generate(OWNER_A, { itemIds: [item2.id], targets: ['article'], overwrite: true }, { generate: genStub });
  ok(regen.ok && regen.changed === 1 && genCalls.length === 12 && regen.workspace.items.find(x => x.id === item2.id).outputs.article.title === 'A simple guide to daily tea service', '重新生成会替换选中内容并保留新版本');
  const l4 = makeListing(OWNER_A, 4);
  const imp4 = contentBatch.importListings(OWNER_A, { listingIds: [l4.id] });
  const item4 = imp4.workspace.items.find(x => x.listingId === l4.id);
  const keyFail = await contentBatch.generate(OWNER_A, { itemIds: [item4.id], targets: ['article'] }, { generate: async () => ({ ok: false, code: 'KEY_REQUIRED', msg: '未配置模型 Key' }) });
  ok(!keyFail.ok && keyFail.code === 'KEY_REQUIRED' && keyFail.results.some(x => x.ok === false && x.code === 'KEY_REQUIRED'), '没有模型 Key 时如实失败，不伪造生成内容');
  ok(contentBatch.list(OWNER_A).workspace.items.find(x => x.id === item4.id).outputs.article.title === '', '模型失败时草稿保持空白');

  console.log('\n[HTTP：登录、契约、跨账号与未确认拦截]');
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const PORT = server.address().port;
  try {
    const unauth = await request(PORT, 'GET', '/api/content/batch', undefined, null);
    ok(unauth.status === 401, '未登录不能读取批量草稿');
    const sa = await request(PORT, 'POST', '/api/auth/login', { username: 'superadmin', password: process.env.SUPERADMIN_PWD });
    const saToken = sa.body.token;
    const ua = 'batch-http-a@example.test', ub = 'batch-http-b@example.test';
    await request(PORT, 'POST', '/api/auth/register', { email: ua, password: 'batch-http-pass-1', displayName: '批量内容甲' });
    await request(PORT, 'POST', '/api/auth/register', { email: ub, password: 'batch-http-pass-2', displayName: '批量内容乙' });
    await request(PORT, 'POST', '/api/admin/authorize', { username: ua, authorized: true, paymentAmount: 1999, plan: 'starter', months: 12 }, saToken);
    await request(PORT, 'POST', '/api/admin/authorize', { username: ub, authorized: true, paymentAmount: 1999, plan: 'starter', months: 12 }, saToken);
    const ta = (await request(PORT, 'POST', '/api/auth/login', { email: ua, password: 'batch-http-pass-1' })).body.token;
    const tb = (await request(PORT, 'POST', '/api/auth/login', { email: ub, password: 'batch-http-pass-2' })).body.token;
    const listA = await request(PORT, 'POST', '/api/listing/save', { title: 'Batch HTTP Tea Bowl', desc: 'A stoneware bowl for daily tea service.', material: 'stoneware clay', size: '12 cm', use: 'daily tea' }, ta);
    const listB = await request(PORT, 'POST', '/api/listing/save', { title: 'Batch HTTP Other Bowl', desc: 'Another bowl for daily tea service.', material: 'stoneware clay' }, tb);
    const badContract = await request(PORT, 'POST', '/api/content/batch/import', { locale: 'en' }, ta);
    ok(badContract.status === 400 && badContract.body.code === 'CONTRACT_VIOLATION', '导入缺少商品编号时按契约拒绝');
    const impHttp = await request(PORT, 'POST', '/api/content/batch/import', { listingIds: [listA.body.listing.id], locale: 'en' }, ta);
    ok(impHttp.status === 200 && impHttp.body.ok && impHttp.body.added === 1 && impHttp.body.workspace.items.length === 1, 'HTTP 导入当前账号商品成功');
    const hid = impHttp.body.workspace.items[0].id;
    const listHttp = await request(PORT, 'GET', '/api/content/batch', undefined, ta);
    const listOther = await request(PORT, 'GET', '/api/content/batch', undefined, tb);
    ok(listHttp.status === 200 && listHttp.body.workspace.items.length === 1 && listOther.body.workspace.items.length === 0, 'HTTP 读取按账号隔离');
    const impOther = await request(PORT, 'POST', '/api/content/batch/import', { listingIds: [listB.body.listing.id] }, ta);
    ok(impOther.status === 404 && impOther.body.ok === false, 'HTTP 不能导入其他账号的商品');
    const saveHttp = await request(PORT, 'POST', '/api/content/batch/save', { items: [{ id: hid, outputs: GOOD, shopDomain: 'shop-a.myshopify.com' }] }, ta);
    ok(saveHttp.status === 200 && saveHttp.body.ok && saveHttp.body.changed === 1 && saveHttp.body.workspace.items[0].revision === 2, 'HTTP 批量保存与版本递增');
    const crossSave = await request(PORT, 'POST', '/api/content/batch/save', { items: [{ id: hid, outputs: GOOD }] }, tb);
    ok(crossSave.status === 404 && crossSave.body.code === 'NOT_FOUND', 'HTTP 不能保存其他账号的草稿');
    const confirmHttp = await request(PORT, 'POST', '/api/content/batch/push', { itemId: hid, target: 'article', shopDomain: 'shop-a.myshopify.com' }, ta);
    ok(confirmHttp.status === 409 && confirmHttp.body.code === 'CONFIRM_REQUIRED', 'HTTP 写入未确认时返回 409');
    const crossPushHttp = await request(PORT, 'POST', '/api/content/batch/push', { itemId: hid, target: 'article', shopDomain: 'shop-a.myshopify.com', confirmed: true }, tb);
    ok(crossPushHttp.status === 404 && crossPushHttp.body.code === 'NOT_FOUND', 'HTTP 不能写入其他账号的草稿');
    const badShop = await request(PORT, 'POST', '/api/content/batch/push', { itemId: hid, target: 'article', shopDomain: 'bad domain', confirmed: true }, ta);
    ok(badShop.status === 400 && badShop.body.code === 'INVALID_SHOP_DOMAIN', 'HTTP 非法店铺域名被拒绝');
    const genHttp = await request(PORT, 'POST', '/api/content/batch/generate', { itemIds: [hid], targets: ['article'], overwrite: true }, ta);
    ok(genHttp.status === 409 && genHttp.body.ok === false && genHttp.body.code === 'KEY_REQUIRED', 'HTTP 未配置模型 Key 时批量生成如实返回未配置');
    const listAfter = await request(PORT, 'GET', '/api/content/batch', undefined, ta);
    ok(listAfter.body.workspace.items[0].receipts.length === 0, '未确认或非法写入不会伪造回执');
  } finally {
    try { server.closeAllConnections(); } catch (e) { /* ignore */ }
    server.close();
  }

  console.log('\n============================================');
  console.log('批量内容 / SEO 草稿工作区：通过 ' + pass + ' / 失败 ' + fail);
  console.log('============================================');
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e && e.stack || e); process.exit(1); });
