'use strict';
/* Shopify 上传链路的 AI/规则内容优化：
   - 优化结果必须写回 Listing，且 SEO 达标才允许写回
   - 双签 contentHash 是硬门禁：优化改变内容后必须重新双签
   - 没有模型 Key 时退回规则模板，但必须标记 aiVerified=false
*/
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const tmp = path.join(__dirname, '.test-shopify-optimize-data');
fs.rmSync(tmp, { recursive: true, force: true });
process.env.OPC_DATA_DIR = tmp;

const listing = require('./listing-core');
const aiCore = require('./ai-core');
const optimize = require('./shopify-optimize');

const owner = 'merchant@example.com';
let pass = 0, fail = 0;
const ok = (c, n, d) => {
  if (c) { pass++; console.log('  ✓ ' + n); }
  else { fail++; console.log('  ✗ ' + n + (d !== undefined ? '   [' + JSON.stringify(d).slice(0, 260) + ']' : '')); }
};

function addListing(title, desc, tags) {
  const r = listing.add({ title, desc, tags: tags || [], platform: 'Shopify', priceUsd: 19.9 }, owner);
  if (!r.ok) throw new Error('seed failed: ' + JSON.stringify(r));
  return r.listing;
}

function aiStub(payload, onCall) {
  return {
    enhance: async () => {
      if (onCall) onCall();
      return Object.assign({
        ok: true, provider: 'rules', aiVerified: false, model: null,
        usage: null, costCny: 0, aiRejected: null, aiError: null, changed: true
      }, payload);
    },
    buildPage: (l) => ({ title: l.title, desc: l.desc }),
    recordRun: (rec) => Object.assign({ id: 'AIR-TEST' }, rec)
  };
}
function seoStub(score) {
  const pass = score >= 70;
  return {
    audit: () => ({
      score, passed: pass ? 2 : 0, failed: pass ? 0 : 2,
      items: [
        { id: 'seo.title', pass, title: '标题长度' },
        { id: 'seo.desc', pass, title: '描述长度' }
      ]
    })
  };
}

const rulepacks = { packForOwner: () => ({ pack: { id: 'test' } }) };
const resolveAiKey = async () => null;
const validSignoff = { statusFor: () => ({ deliveryLocked: false, contentHash: 'signed-hash', label: '已验收' }) };
const staleSignoff = { statusFor: () => ({ deliveryLocked: true, contentHash: 'new-hash', label: '待双签', reasonText: '内容已变，请重新双签' }) };

(async () => {
  console.log('\n== Shopify 上传链路的 AI 优化 ==\n');

  const l1 = addListing('box', 'box', []);
  let aiCalls = 0;
  const deps1 = {
    ai: aiStub({ listing: { title: 'PP Storage Box with Lid', desc: 'Dust-proof PP storage box for household and office use.', tags: ['storage', 'pp'] } }, () => aiCalls++),
    seo: seoStub(84), signoff: validSignoff, rulepacks, resolveAiKey
  };
  const r1 = await optimize.optimizeListing({ owner, listingId: l1.id, actor: owner }, deps1);
  ok(r1.ok && r1.optimized === true, '优化成功并标记已写回', r1);
  ok(r1.listing.title === 'PP Storage Box with Lid', '标题已写回商品', r1.listing);
  ok(r1.listing.seoScore === 84, 'SEO 分数已落库', r1.listing);
  ok(r1.runId === 'AIR-TEST', '记录 AI 运行', r1);

  const r2 = await optimize.optimizeListing({ owner, listingId: l1.id, actor: owner }, deps1);
  ok(r2.ok && r2.optimized === false && r2.reused === true, '内容未变时复用上次优化', r2);
  ok(r2.listing.title === 'PP Storage Box with Lid', '幂等后内容不变', r2.listing);
  ok(aiCalls === 1, '重复提交不重复调用 AI', { aiCalls });

  const l2 = addListing('plain box', 'plain box', []);
  const r3 = await optimize.optimizeListing({ owner, listingId: l2.id }, {
    ai: aiStub({ listing: { title: 'Plain Box', desc: 'Plain box', tags: [] } }),
    seo: seoStub(50), signoff: validSignoff, rulepacks, resolveAiKey
  });
  ok(!r3.ok && r3.code === 'SEO_BELOW_THRESHOLD', 'SEO 不达标时拒绝写回', r3);
  ok(listing.get(l2.id, owner).title === 'plain box', 'SEO 不达标不改商品', listing.get(l2.id, owner));

  const l3 = addListing('red box', 'red box', []);
  const r4 = await optimize.optimizeListing({ owner, listingId: l3.id }, {
    ai: { enhance: async () => ({ ok: false, code: 'REDLINE_BLOCKED', msg: '命中红线' }), buildPage: (x) => x, recordRun: (x) => x },
    seo: seoStub(90), signoff: validSignoff, rulepacks, resolveAiKey
  });
  ok(!r4.ok && r4.code === 'REDLINE_BLOCKED', '红线命中不写回', r4);
  ok(listing.get(l3.id, owner).title === 'red box', '红线命中不改商品', listing.get(l3.id, owner));

  const l4 = addListing('signed box', 'signed box', []);
  const r5 = await optimize.optimizeListing({ owner, listingId: l4.id }, {
    ai: aiStub({ listing: { title: 'Signed Box Pro', desc: 'A better signed box for daily storage.', tags: ['box'] } }),
    seo: seoStub(82), signoff: staleSignoff, rulepacks, resolveAiKey
  });
  ok(r5.ok && r5.optimized && r5.approval.deliveryLocked === true, '优化后双签失效被透出', r5);

  const l5 = addListing('queue box', 'queue box', []);
  const q1 = await optimize.prepareQueue({ owner, listingId: l5.id, optimize: true }, {
    ai: aiStub({ listing: { title: 'Queue Box Pro', desc: 'Queue box with clear advantages for storage.', tags: ['box'] } }),
    seo: seoStub(85), signoff: staleSignoff, rulepacks, resolveAiKey
  });
  ok(!q1.ok && q1.code === 'APPROVAL_REQUIRED' && q1.optimized === true, '优化改变内容后拒绝直接入队', q1);

  const l6 = addListing('ready box', 'ready box', []);
  const q2 = await optimize.prepareQueue({ owner, listingId: l6.id, optimize: false }, {
    ai: aiStub({}), seo: seoStub(80), signoff: validSignoff, rulepacks, resolveAiKey
  });
  ok(q2.ok && q2.optimized === false, '未优化但已验收且 SEO 通过可入队', q2);

  const l7 = addListing('weak box', 'weak box', []);
  const q3 = await optimize.prepareQueue({ owner, listingId: l7.id, optimize: false }, {
    ai: aiStub({}), seo: seoStub(40), signoff: validSignoff, rulepacks, resolveAiKey
  });
  ok(!q3.ok && q3.code === 'SEO_BELOW_THRESHOLD', '队列拒绝低 SEO 商品', q3);

  const l8 = listing.add({ title: 'Amazon item', desc: 'x', platform: 'Amazon', priceUsd: 1 }, owner).listing;
  const q4 = await optimize.prepareQueue({ owner, listingId: l8.id }, {
    ai: aiStub({}), seo: seoStub(90), signoff: validSignoff, rulepacks, resolveAiKey
  });
  ok(!q4.ok && q4.code === 'NOT_SHOPIFY', '只允许 Shopify 商品走此链路', q4);

  const prevEnv = process.env.NODE_ENV;
  process.env.NODE_ENV = 'production';
  const r6 = await aiCore.enhance({ listing: { title: 'PP storage box.', desc: 'PP storage box.' }, allowRulesFallback: true });
  process.env.NODE_ENV = prevEnv;
  ok(r6.ok === true && r6.aiVerified === false, '无 Key 时规则兜底且标记非 AI', { ok: r6.ok, aiVerified: r6.aiVerified, aiError: r6.aiError });
  ok(r6.aiError && r6.aiError.code === 'KEY_REQUIRED', '规则兜底仍明确提示缺少 Key', r6.aiError);

  fs.rmSync(tmp, { recursive: true, force: true });
  console.log('\n======== 结果：PASS ' + pass + ' / FAIL ' + fail + ' ========');
  process.exit(fail ? 1 : 0);
})().catch(e => {
  console.error('执行异常：' + (e && e.stack || e));
  process.exit(1);
});
