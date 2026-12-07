'use strict';

const fs = require('fs');
const path = require('path');
const { createClient } = require('../server/shopify-client');
const { AgentOrchestrator } = require('../agents/lib/orchestrator');
const { EvidenceLedger } = require('../agents/lib/ledger');
const { ShopifyAdminDraftAdapter } = require('../agents/adapters/shopify-admin-draft');
const { requireDorjeaShop } = require('./lib/dorjea-shop');

const ROOT = path.resolve(__dirname, '..');
const SHOP = requireDorjeaShop(process.env);
const token = String(process.env.SHOPIFY_ACCESS_TOKEN || '').trim();
if (!token) {
  console.error('SHOPIFY_ACCESS_TOKEN is missing');
  process.exit(2);
}
const mandate = JSON.parse(fs.readFileSync(path.join(ROOT, 'docs', 'dorjea-phase3-mandate.json'), 'utf8'));
const ledgerPath = path.join(ROOT, 'docs', '_evidence', 'dorjea-phase3-live-ledger.jsonl');
const orch = new AgentOrchestrator({
  ledger: new EvidenceLedger(ledgerPath),
  adapter: new ShopifyAdminDraftAdapter({
    owner: 'dorjea.design@gmail.com',
    shopDomain: SHOP,
    shopCurrency: 'TWD',
    client: createClient({ shopDomain: SHOP, accessToken: token })
  })
});

const orchestrator = { id: 'orch-live-1', role: 'orchestrator' };
const curator = { id: 'curator-live-1', role: 'product_curator' };
const reviewer = { id: 'reviewer-live-1', role: 'independent_reviewer' };
const culture = { id: 'culture-live-1', role: 'culture_claims_qc' };
const financeReviewer = { id: 'finance-reviewer-live-1', role: 'finance_reviewer' };
const audit = { id: 'audit-live-1', role: 'audit' };
const release = { id: 'release-live-1', role: 'release_manager' };

(async () => {
  const task = orch.createTask(orchestrator, { type: 'product', title: 'DORJEA Phase 3 Draft Probe', collection: 'incense', priceCny: 1 });
  orch.submit(curator, task.id, {
    title: 'DORJEA Phase 3 Draft Probe',
    body: 'Internal API verification draft. Not for sale. Price, provenance and claims require separate review.',
    meta: {
      handle: 'dorjea-phase3-draft-probe',
      sku: 'DORJEA-PHASE3-PROBE',
      price: '1.00',
      currency: 'TWD',
      priceCny: 1,
      productType: 'Incense',
      vendor: 'DORJEA',
      tags: ['internal-probe'],
      images: []
    }
  });
  orch.review(reviewer, task.id, 'content', 'approve', 'probe copy reviewed');
  orch.review(culture, task.id, 'culture', 'approve', 'no cultural or medical claim');
  orch.review(financeReviewer, task.id, 'finance', 'approve', 'probe price within mandate');
  orch.runAudit(audit, task.id);
  orch.schedule(release, task.id, mandate);
  await orch.publish(release, task.id, mandate);
  orch.verify(audit, task.id);
  const publishEntry = orch.ledger.entries.filter((entry) => entry.action === 'release.publish.draft_only').pop();
  const output = {
    taskId: task.id,
    status: task.status,
    releaseMode: task.releaseMode,
    draftId: publishEntry && publishEntry.detail && publishEntry.detail.draftId,
    draftStatus: publishEntry && publishEntry.detail && publishEntry.detail.draftStatus,
    published: publishEntry && publishEntry.detail && publishEntry.detail.published,
    ledgerValid: orch.health().ledgerValid,
    ledgerPath
  };
  console.log(JSON.stringify(output, null, 2));
})().catch((error) => {
  console.error(JSON.stringify({ ok: false, code: error.code || null, message: String(error.message || error) }, null, 2));
  process.exit(1);
});
