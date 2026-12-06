'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { draftFor } = require('../agents/lib/drafts');
const { AgentOrchestrator } = require('../agents/lib/orchestrator');
const { EvidenceLedger } = require('../agents/lib/ledger');
const { ShopifyMockAdapter } = require('../agents/adapters/shopify-mock');
const { HUMAN_CONFIRMATION, grantMandate } = require('../agents/lib/mandate');

let pass = 0;
let fail = 0;
async function ok(name, fn) {
  try {
    await fn();
    pass += 1;
    console.log('  PASS ' + name);
  } catch (error) {
    fail += 1;
    console.error('  FAIL ' + name + ': ' + error.message);
  }
}

const registry = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'docs', 'dorjea-seo-registry.json'), 'utf8'));
const entries = [...registry.pages, ...registry.articles, ...registry.collections, ...registry.products];

(async () => {
console.log('[A. Draft generation from SEO registry]');
await ok('every registry entry produces a draft', () => {
  for (const entry of entries) {
    const draft = draftFor(entry);
    assert(draft, entry.id + ' no draft');
    assert(draft.body && draft.body.length > 120, entry.id + ' draft too short');
    assert(draft.primaryKeyword === entry.primaryKeyword, entry.id + ' keyword mismatch');
    assert(draft.status === 'draft', entry.id + ' draft status');
    assert(!/aggregateRating|reviewCount|ratingValue/i.test(JSON.stringify(draft)), entry.id + ' fake review');
    assert(!/d8[-_ ]/i.test(draft.body), entry.id + ' D8 content');
    if (draft.type === 'product') {
      assert(draft.priceCny === null, entry.id + ' product draft has price');
      assert(draft.offers === false, entry.id + ' product draft has offer');
    }
  }
  return entries.length + ' drafts';
});

await ok('unknown content type is rejected', () => {
  let caught = null;
  try { draftFor({ contentType: 'nope' }); } catch (error) { caught = error; }
  assert(caught && caught.code === 'CONTENT_TYPE_INVALID');
});

console.log('[B. Draft -> independent review -> mock adapter]');
const human = { id: 'human-1', role: 'human_principal' };
const orchActor = { id: 'orch-1', role: 'orchestrator' };
const curator = { id: 'curator-1', role: 'product_curator' };
const writer = { id: 'writer-1', role: 'content_seo' };
const reviewer = { id: 'reviewer-1', role: 'independent_reviewer' };
const culture = { id: 'culture-1', role: 'culture_claims_qc' };
const financeReviewer = { id: 'finance-reviewer-1', role: 'finance_reviewer' };
const audit = { id: 'audit-1', role: 'audit' };
const release = { id: 'release-1', role: 'release_manager' };
const mandate = grantMandate(human, {
  confirmation: HUMAN_CONFIRMATION,
  taskTypes: ['product', 'page'],
  collections: ['incense'],
  maxPriceCny: 500,
  allowPublish: true,
  expiresAt: new Date(Date.now() + 86400000).toISOString()
});
const orchestrator = new AgentOrchestrator({ ledger: new EvidenceLedger(), adapter: new ShopifyMockAdapter() });

await ok('product draft passes four-eyes and mock publish', async () => {
  const entry = registry.products.find((p) => p.id === 'product-highland-morning-incense');
  const draft = draftFor(entry);
  const task = orchestrator.createTask(orchActor, { type: 'product', title: draft.title, collection: 'incense', priceCny: 128 });
  orchestrator.submit(curator, task.id, draft);
  orchestrator.review(reviewer, task.id, 'content', 'approve', 'copy checked');
  orchestrator.review(culture, task.id, 'culture', 'approve', 'culture checked');
  orchestrator.review(financeReviewer, task.id, 'finance', 'approve', 'price checked');
  orchestrator.runAudit(audit, task.id);
  orchestrator.schedule(release, task.id, mandate);
  await orchestrator.publish(release, task.id, mandate);
  assert.strictEqual(task.status, 'publish_ready');
  assert.strictEqual(task.artifact.title, draft.title);
});

await ok('page draft passes independent review and mock publish', async () => {
  const entry = registry.pages.find((p) => p.id === 'page-support');
  const draft = draftFor(entry);
  const task = orchestrator.createTask(orchActor, { type: 'page', title: draft.title, collection: null, priceCny: null });
  orchestrator.submit(writer, task.id, draft);
  orchestrator.review(reviewer, task.id, 'content', 'approve', 'copy checked');
  orchestrator.review(culture, task.id, 'culture', 'approve', 'culture checked');
  orchestrator.runAudit(audit, task.id);
  orchestrator.schedule(release, task.id, mandate);
  await orchestrator.publish(release, task.id, mandate);
  assert.strictEqual(task.status, 'publish_ready');
  assert.strictEqual(task.reviews.finance, undefined);
});

console.log('==========================================================');
console.log('Agent drafts: PASS ' + pass + ' / FAIL ' + fail);
if (fail) process.exitCode = 1;
})();
