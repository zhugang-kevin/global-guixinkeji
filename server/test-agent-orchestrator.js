'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { AgentOrchestrator } = require('../agents/lib/orchestrator');
const { EvidenceLedger } = require('../agents/lib/ledger');
const { ShopifyDryRunAdapter } = require('../agents/adapters/shopify-dry-run');
const { HUMAN_CONFIRMATION, grantMandate } = require('../agents/lib/mandate');

const tmpRoot = path.join(__dirname, '..', '.tmp');
fs.mkdirSync(tmpRoot, { recursive: true });
const tmpDir = fs.mkdtempSync(path.join(tmpRoot, 'agent-test-'));
const ledgerFile = path.join(tmpDir, 'ledger.jsonl');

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
async function throws(fn, code, name) {
  await ok(name, async () => {
    let caught = null;
    try { await fn(); } catch (error) { caught = error; }
    assert(caught, 'expected an error');
    if (code) assert.strictEqual(caught.code, code, 'expected ' + code + ', got ' + caught.code);
  });
}

const human = { id: 'human-1', role: 'human_principal' };
const orchestratorActor = { id: 'orch-1', role: 'orchestrator' };
const curator = { id: 'curator-1', role: 'product_curator' };
const writer = { id: 'writer-1', role: 'content_seo' };
const reviewer = { id: 'reviewer-1', role: 'independent_reviewer' };
const culture = { id: 'culture-1', role: 'culture_claims_qc' };
const finance = { id: 'finance-1', role: 'finance' };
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

const orch = new AgentOrchestrator({
  ledger: new EvidenceLedger(ledgerFile),
  adapter: new ShopifyDryRunAdapter()
});

function reviewedProduct(priceCny) {
  const task = orch.createTask(orchestratorActor, { type: 'product', title: 'Highland Morning', collection: 'incense', priceCny });
  orch.submit(curator, task.id, { title: 'Highland Morning', body: 'Draft product copy for review.' });
  orch.review(reviewer, task.id, 'content', 'approve', 'copy checked');
  orch.review(culture, task.id, 'culture', 'approve', 'culture and claims checked');
  orch.review(financeReviewer, task.id, 'finance', 'approve', 'price checked');
  orch.runAudit(audit, task.id);
  return task;
}

function reviewedPage() {
  const task = orch.createTask(orchestratorActor, { type: 'page', title: 'Wholesale', collection: null, priceCny: null });
  orch.submit(writer, task.id, { title: 'Wholesale', body: 'Draft wholesale page copy.' });
  orch.review(reviewer, task.id, 'content', 'approve', 'copy checked');
  orch.review(culture, task.id, 'culture', 'approve', 'culture and claims checked');
  orch.runAudit(audit, task.id);
  return task;
}

(async () => {
  console.log('[A. Permission boundaries]');
  await throws(() => orch.createTask(human, { type: 'product', title: 'x' }), 'FORBIDDEN', 'human cannot create daily tasks');

  const selfTask = orch.createTask(orchestratorActor, { type: 'page', title: 'Self review probe', priceCny: null });
  orch.submit(writer, selfTask.id, { title: 'Self review probe', body: 'body' });
  await throws(() => orch.review(writer, selfTask.id, 'content', 'approve'), 'FORBIDDEN', 'author role cannot review');
  const financeTask = orch.createTask(orchestratorActor, { type: 'product', title: 'Finance probe', collection: 'incense', priceCny: 100 });
  orch.submit(curator, financeTask.id, { title: 'Finance probe', body: 'body' });
  orch.review(reviewer, financeTask.id, 'content', 'approve', 'copy checked');
  orch.review(culture, financeTask.id, 'culture', 'approve', 'culture checked');
  await throws(() => orch.review(finance, financeTask.id, 'finance', 'approve'), 'FORBIDDEN', 'finance proposer cannot approve');

  console.log('[B. Product four-eyes flow]');
  await ok('product passes content/culture/finance/audit and reaches approved', () => {
    const task = reviewedProduct(128);
    assert.strictEqual(task.status, 'approved');
    assert(task.reviews.content && task.reviews.culture && task.reviews.finance);
    assert.strictEqual(task.audit.result, 'pass');
  });
  await ok('release manager schedules and dry-run publishes', async () => {
    const task = reviewedProduct(128);
    orch.schedule(release, task.id, mandate);
    assert.strictEqual(task.status, 'scheduled');
    await orch.publish(release, task.id, mandate);
    assert.strictEqual(task.status, 'publish_ready');
    assert.strictEqual(task.releaseMode, 'dry_run');
    assert.strictEqual(task.mandateId, mandate.id);
    assert.strictEqual(orch.health().ledgerValid, true);
  });
  await throws(async () => {
    const task = reviewedProduct(128);
    orch.schedule(release, task.id, mandate);
    await orch.publish(release, task.id, { id: 'expired', status: 'active', expiresAt: new Date(Date.now() - 1000).toISOString(), taskTypes: ['product'], collections: ['incense'], maxPriceCny: 500, allowPublish: true });
  }, 'MANDATE_EXPIRED', 'publish blocked by expired mandate');

  console.log('[C. Page flow and freeze]');
  await ok('page skips finance and reaches approved', () => {
    const task = reviewedPage();
    assert.strictEqual(task.status, 'approved');
    assert.strictEqual(task.reviews.finance, undefined);
  });
  await throws(async () => {
    const task = reviewedPage();
    orch.schedule(release, task.id, mandate);
    orch.freeze(audit, task.id, 'test freeze');
    assert.strictEqual(task.status, 'frozen');
    await orch.publish(release, task.id, mandate);
  }, 'STATE_TRANSITION_DENIED', 'freeze blocks publish');

  console.log('[D. Price and mandate guards]');
  await throws(() => {
    const task = reviewedProduct(null);
    orch.schedule(release, task.id, mandate);
  }, 'PRICE_REQUIRED', 'product without price cannot schedule');
  await throws(() => {
    const task = reviewedProduct(600);
    orch.schedule(release, task.id, mandate);
  }, 'MANDATE_PRICE_LIMIT', 'price above mandate blocked');

  console.log('[E. Ledger and audit]');
  await ok('ledger is valid before tamper test', () => assert.strictEqual(orch.health().ledgerValid, true));
  await ok('ledger tampering is detected', () => {
    orch.ledger.entries[0].detail = { tampered: true };
    assert.strictEqual(orch.health().ledgerValid, false);
  });

  fs.rmSync(tmpDir, { recursive: true, force: true });
  console.log('==========================================================');
  console.log('Agent orchestrator: PASS ' + pass + ' / FAIL ' + fail);
  if (fail) process.exitCode = 1;
})();
