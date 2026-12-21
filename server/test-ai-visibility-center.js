// ============================================================
// test-ai-visibility-center.js — 商品级 GEO / AEO / AIEO 资料中心
// ============================================================
'use strict';
require('./test-setup');
require('./test-isolate');
process.env.SSO_SECRET = process.env.SSO_SECRET || 'ai-visibility-test-sso';
const http = require('http');
const listing = require('./listing-core');
const aiv = require('./ai-visibility-center');
const { server } = require('./platform-api');

let pass = 0, fail = 0;
function ok(cond, msg, extra) {
  if (cond) { pass++; console.log('  ✅ ' + msg); }
  else { fail++; console.log('  ❌ ' + msg + (extra === undefined ? '' : ' → ' + JSON.stringify(extra).slice(0, 600))); }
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

const OWNER = 'aiv-owner@example.test';
const OTHER = 'aiv-other@example.test';

(async function main() {
  console.log('\n[模块：商品级 GEO / AEO / AIEO 资料]');
  ok(aiv.AI_ENGINES.length >= 7 && ['openai', 'anthropic', 'perplexity', 'google', 'bing'].every(id => aiv.AI_ENGINES.some(e => e.id === id)), 'AI 平台清单覆盖 OpenAI/Claude/Perplexity/Google/Bing 等');
  ok(/不代表任何 AI 引擎已收录/.test(aiv.BASE_BOUNDARY) && /不能承诺/.test(aiv.BASE_BOUNDARY), '边界声明不承诺全平台收录或排名');
  const full = listing.add({
    title: 'Stoneware Tea Bowl', desc: 'A hand finished stoneware tea bowl for daily tea service at home.',
    material: 'stoneware clay', craft: 'wheel thrown and hand finished', size: '12 cm diameter', use: 'daily tea service',
    facts: { brand: 'Guixin Test', origin: 'Jingdezhen, China', region: 'Jiangxi' },
    shopifySku: 'SKU-TEA-001', shopifyImages: [{ url: 'https://cdn.example.test/bowl.jpg', alt: 'Stoneware tea bowl on a table' }],
    shopifyUrl: 'https://shop.example.test/products/stoneware-tea-bowl', priceUsd: 38, destCountry: 'US', status: 'listed'
  }, OWNER).listing;
  const pFull = aiv.buildProductProfile(full, { url: 'https://shop.example.test/products/stoneware-tea-bowl' });
  ok(pFull.ok && pFull.facts.brand === 'Guixin Test' && pFull.facts.material === 'stoneware clay' && pFull.facts.price === 38 && pFull.facts.currency === 'USD', '商品事实提取包含品牌、材质、价格、币种');
  ok(pFull.answerCount >= 5 && pFull.answers.some(a => /material/i.test(a.question) && /stoneware clay/.test(a.answer)) && pFull.answers.some(a => /measurements/i.test(a.question) && /12 cm/.test(a.answer)) && pFull.answers.some(a => /price/i.test(a.question) && /38/.test(a.answer)), '问答块仅由真实商品资料生成');
  ok(pFull.answers.every(a => Array.from(a.answer).length <= 320 && a.factsUsed.length > 0), '回答长度适合直接引用且标明依据');
  ok(pFull.answerMarkdown.includes('## What material') && pFull.answerMarkdown.includes('## What are the measurements'), '可展示回答块包含问题标题');
  ok(pFull.productSchema && pFull.productSchema['@type'] === 'Product' && pFull.productSchema.brand && pFull.productSchema.brand.name === 'Guixin Test' && pFull.productSchema.material === 'stoneware clay' && pFull.productSchema.offers.price === '38' && pFull.productSchema.offers.priceCurrency === 'USD', 'Product 结构化数据含品牌、材质、价格与币种');
  ok(!/aggregateRating|review/i.test(JSON.stringify(pFull.productSchema)), '结构化数据不编造评论评分');
  ok(Array.isArray(pFull.productSchema.additionalProperty) && pFull.productSchema.additionalProperty.some(x => /Used|Use/i.test(x.name) && /daily tea service/.test(x.value)), '商品用途等真实属性进入机器可读资料');
  ok(pFull.faqSchema && pFull.faqSchema['@type'] === 'FAQPage' && pFull.faqSchema.mainEntity.length === pFull.answerCount && /可见正文/.test(pFull.faqNote), '常见问答结构化数据与回答块一致并提示必须可见展示');
  ok(pFull.scores.GEO.score >= 60 && pFull.scores.AEO.score >= 60 && pFull.scores.AIEO.score >= 60 && pFull.scores.overall >= 60 && pFull.blocked === false, '地域/答案/AI 引用三项评分可计算');
  ok(Array.isArray(pFull.engines) && pFull.engines.length === aiv.AI_ENGINES.length && /不能承诺/.test(pFull.boundary), '资料中心列出 AI 平台但明确不承诺收录');
  const thin = listing.add({ title: 'Plain Bowl', desc: 'A bowl.' }, OWNER).listing;
  const pThin = aiv.buildProductProfile(thin, {});
  ok(pThin.ok && pThin.missing.some(m => m.key === 'material') && pThin.missing.some(m => m.key === 'price') && pThin.missing.some(m => m.key === 'url') && pThin.missing.some(m => m.key === 'images'), '缺失商品事实逐项列出，不自动补齐');
  ok(pThin.answerCount <= 1 && !pThin.answers.some(a => /price|material|measurements/i.test(a.question)), '资料不足时不会编造价格/材质/尺寸回答');
  ok(!pThin.productSchema || !pThin.productSchema.offers, '缺少有效价格时不伪造 Offer');
  ok(pThin.scores.overall < pFull.scores.overall, '资料越完整评分越高');
  const bad = listing.add({ title: 'Certified Bowl', desc: 'Certified stoneware bowl with 99 cm size.', material: 'stoneware', priceUsd: 25 }, OWNER).listing;
  const pBad = aiv.buildProductProfile(bad, {});
  ok(pBad.blocked === true && pBad.bannedHits.length > 0 && pBad.bannedHits.some(x => /certified/i.test(x)), '禁用宣称会阻断 AI 资料并提示修改');
  const noTitle = aiv.buildProductProfile({ desc: 'x' }, {});
  ok(!noTitle.ok && noTitle.code === 'TITLE_REQUIRED', '缺标题时拒绝生成');

  console.log('\n[HTTP：登录、账号隔离与只读生成]');
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const PORT = server.address().port;
  try {
    const unauth = await request(PORT, 'GET', '/api/ai-visibility/engines', undefined, null);
    ok(unauth.status === 401, '未登录不能读取 AI 平台清单');
    const sa = await request(PORT, 'POST', '/api/auth/login', { username: 'superadmin', password: process.env.SUPERADMIN_PWD });
    const ua = 'aiv-http-a@example.test', ub = 'aiv-http-b@example.test';
    await request(PORT, 'POST', '/api/auth/register', { email: ua, password: 'aiv-http-pass-1', displayName: 'AI 可见度甲' });
    await request(PORT, 'POST', '/api/auth/register', { email: ub, password: 'aiv-http-pass-2', displayName: 'AI 可见度乙' });
    await request(PORT, 'POST', '/api/admin/authorize', { username: ua, authorized: true, paymentAmount: 1999, plan: 'starter', months: 12 }, sa.body.token);
    await request(PORT, 'POST', '/api/admin/authorize', { username: ub, authorized: true, paymentAmount: 1999, plan: 'starter', months: 12 }, sa.body.token);
    const ta = (await request(PORT, 'POST', '/api/auth/login', { email: ua, password: 'aiv-http-pass-1' })).body.token;
    const tb = (await request(PORT, 'POST', '/api/auth/login', { email: ub, password: 'aiv-http-pass-2' })).body.token;
    const eng = await request(PORT, 'GET', '/api/ai-visibility/engines', undefined, ta);
    ok(eng.status === 200 && eng.body.ok && eng.body.engines.length >= 7 && /不承诺|不能承诺/.test(eng.body.boundary), 'HTTP 返回 AI 平台清单与真实边界');
    const saved = await request(PORT, 'POST', '/api/listing/save', {
      title: 'HTTP AI Visibility Bowl', desc: 'A stoneware bowl for daily tea service.', material: 'stoneware clay', size: '12 cm', use: 'daily tea', priceUsd: 28,
      facts: { brand: 'HTTP Brand' }, shopifySku: 'SKU-HTTP-1', shopifyUrl: 'https://shop.example.test/products/http-bowl'
    }, ta);
    ok(saved.status === 200 && saved.body.listing && saved.body.listing.id, '创建商品用于 HTTP 检查');
    const lid = saved.body.listing.id;
    const list = await request(PORT, 'GET', '/api/ai-visibility/products', undefined, ta);
    ok(list.status === 200 && list.body.ok && list.body.products.some(p => p.listingId === lid && p.scores && p.missingCount >= 0), 'HTTP 商品列表返回评分摘要');
    const one = await request(PORT, 'GET', '/api/ai-visibility/product?id=' + encodeURIComponent(lid), undefined, ta);
    ok(one.status === 200 && one.body.ok && one.body.listingId === lid && one.body.answers.length >= 2 && one.body.productSchema && one.body.faqSchema, 'HTTP 单商品返回问答块与结构化数据预览');
    const other = await request(PORT, 'GET', '/api/ai-visibility/product?id=' + encodeURIComponent(lid), undefined, tb);
    ok(other.status === 404 && other.body.code === 'NOT_FOUND', 'HTTP 不能查看其他账号商品的 AI 资料');
    const otherList = await request(PORT, 'GET', '/api/ai-visibility/products', undefined, tb);
    ok(otherList.status === 200 && otherList.body.products.length === 0, 'HTTP 商品列表按账号隔离');
    const missing = await request(PORT, 'GET', '/api/ai-visibility/product?id=NO-SUCH', undefined, ta);
    ok(missing.status === 404, 'HTTP 不存在商品返回 404');
  } finally {
    try { server.closeAllConnections(); } catch (e) { /* ignore */ }
    server.close();
  }

  console.log('\n============================================');
  console.log('商品 AI 可见度资料中心：通过 ' + pass + ' / 失败 ' + fail);
  console.log('============================================');
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e && e.stack || e); process.exit(1); });
