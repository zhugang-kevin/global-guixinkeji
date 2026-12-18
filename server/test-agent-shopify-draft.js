'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const tmpRoot = path.join(__dirname, '..', '.tmp');
fs.mkdirSync(tmpRoot, { recursive: true });
const tmpDir = fs.mkdtempSync(path.join(tmpRoot, 'agent-shopify-draft-'));
process.env.OPC_DATA_DIR = path.join(tmpDir, 'data');

const { AgentOrchestrator } = require('../agents/lib/orchestrator');
const { EvidenceLedger } = require('../agents/lib/ledger');
const { ShopifyAdminDraftAdapter } = require('../agents/adapters/shopify-admin-draft');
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
const reviewer = { id: 'reviewer-1', role: 'independent_reviewer' };
const culture = { id: 'culture-1', role: 'culture_claims_qc' };
const financeReviewer = { id: 'finance-reviewer-1', role: 'finance_reviewer' };
const audit = { id: 'audit-1', role: 'audit' };
const release = { id: 'release-1', role: 'release_manager' };

const mandate = grantMandate(human, {
  confirmation: HUMAN_CONFIRMATION,
  taskTypes: ['product'],
  collections: ['incense'],
  maxPriceCny: 500,
  allowPublish: false,
  expiresAt: new Date(Date.now() + 86400000).toISOString()
});

function fakeShopify() {
  const state = {
    calls: [],
    inputs: [],
    product: null,
    publishCalled: false
  };
  const client = {
    shopDomain: 'n6x12s-7p.myshopify.com',
    async request(url, options) {
      state.calls.push(url);
      const body = options && options.body ? JSON.parse(options.body) : {};
      const query = String(body.query || '');
      if (query.indexOf('publishablePublish') >= 0 || query.indexOf('productSet') >= 0 && /status:\s*'?ACTIVE'?/.test(query)) {
        state.publishCalled = true;
        throw new Error('draft adapter must never publish');
      }
      if (query.indexOf('currentAppInstallation') >= 0) {
        return { json: { data: { currentAppInstallation: { accessScopes: [{ handle: 'write_products' }, { handle: 'read_products' }] } } } };
      }
      if (query.indexOf('mutation Upload') >= 0) {
        const input = body.variables.input;
        state.inputs.push(input);
        if (input.status !== 'DRAFT') throw new Error('upload must create DRAFT only');
        state.product = {
          id: 'gid://shopify/Product/9001',
          handle: input.handle,
          seo: input.seo,
          title: input.title,
          status: 'DRAFT',
          variants: { nodes: input.variants.map((v) => ({ id: 'gid://shopify/ProductVariant/1', sku: v.sku, price: v.price, taxable: true, inventoryQuantity: 0,
            selectedOptions: v.optionValues.map(o => ({ name: o.optionName, value: o.name })) })) },
          media: { nodes: [] }
        };
        return { json: { data: { productSet: { product: state.product, userErrors: [] } } } };
      }
      if (query.indexOf('query Existing') >= 0) {
        return { json: { data: { product: state.product } } };
      }
      throw new Error('unexpected Shopify query: ' + query.slice(0, 80));
    }
  };
  return { client, state };
}

function productTask(orch, priceCny) {
  return orch.createTask(orchestratorActor, { type: 'product', title: 'Highland Incense', collection: 'incense', priceCny: priceCny == null ? 68 : priceCny });
}

function submit(orch, task, metaOverrides) {
  return orch.submit(curator, task.id, {
    title: 'Highland Incense',
    body: 'A draft product description.',
    meta: Object.assign({
      handle: 'highland-incense',
      sku: 'DORJEA-INC-001',
      price: '68',
      currency: 'USD',
      priceCny: 68,
      productType: 'Incense',
      vendor: 'DORJEA',
      images: []
    }, metaOverrides || {})
  });
}

function approve(orch, task) {
  orch.review(reviewer, task.id, 'content', 'approve', 'copy checked');
  orch.review(culture, task.id, 'culture', 'approve', 'culture and claims checked');
  orch.review(financeReviewer, task.id, 'finance', 'approve', 'price checked');
  orch.runAudit(audit, task.id);
}

(async () => {
  console.log('[A. Draft adapter only creates DRAFT]');
  const fake = fakeShopify();
  const adapter = new ShopifyAdminDraftAdapter({
    owner: 'dorjea.design@gmail.com',
    shopDomain: 'n6x12s-7p.myshopify.com',
    shopCurrency: 'USD',
    client: fake.client
  });
  const ledgerFile = path.join(tmpDir, 'ledger.jsonl');
  const orch = new AgentOrchestrator({ ledger: new EvidenceLedger(ledgerFile), adapter });

  await ok('approved product becomes publish_ready, not published', async () => {
    const task = productTask(orch);
    submit(orch, task);
    approve(orch, task);
    orch.schedule(release, task.id, mandate);
    await orch.publish(release, task.id, mandate);
    assert.strictEqual(task.status, 'publish_ready');
    assert.strictEqual(task.releaseMode, 'draft_only');
    assert.strictEqual(fake.state.product.status, 'DRAFT');
    assert.strictEqual(fake.state.publishCalled, false);
  });

  await ok('Shopify input is DRAFT with variant price and no autoPublish', async () => {
    const input = fake.state.inputs[0];
    assert(input, 'upload mutation was sent');
    assert.strictEqual(input.status, 'DRAFT');
    assert.strictEqual(input.handle, 'highland-incense');
    assert.strictEqual(input.variants.length, 1);
    assert.strictEqual(input.variants[0].sku, 'DORJEA-INC-001');
    assert.strictEqual(input.variants[0].price, '68');
  });

  await ok('draft readback is recorded in ledger', async () => {
    const entries = orch.ledger.entries;
    const last = entries[entries.length - 1];
    assert.strictEqual(last.action, 'release.publish.draft_only');
    assert.strictEqual(last.detail.published, false);
    assert(last.detail.draftId, 'draft id recorded');
    assert.strictEqual(orch.health().ledgerValid, true);
  });

  await ok('draft can be verified without being published', async () => {
    const task = orch.list().find((x) => x.status === 'publish_ready');
    orch.verify(audit, task.id);
    assert.strictEqual(task.status, 'verified');
  });

  await throws(async () => {
    const task = productTask(orch, 70);
    submit(orch, task, { handle: 'no-price-product', sku: 'DORJEA-INC-002', price: undefined, priceCny: 70 });
    approve(orch, task);
    orch.schedule(release, task.id, mandate);
    await adapter.createDraft(task);
  }, 'SHOPIFY_PRICE_REQUIRED', 'adapter refuses to use CNY task price as Shopify store price');

  await throws(async () => {
    const task = productTask(orch, 68);
    submit(orch, task, {
      handle: 'two-variant-product',
      sku: 'DORJEA-INC-003',
      variants: [
        { sku: 'DORJEA-INC-003-A', price: '68' },
        { sku: 'DORJEA-INC-003-B', price: '78' }
      ]
    });
    approve(orch, task);
    orch.schedule(release, task.id, mandate);
    await adapter.createDraft(task);
  }, 'MULTI_VARIANT_NOT_SUPPORTED', 'Phase 3 rejects multi-variant products');

  await throws(async () => {
    const failing = new AgentOrchestrator({
      ledger: orch.ledger,
      adapter: new ShopifyAdminDraftAdapter({
        owner: 'dorjea.design@gmail.com',
        shopDomain: 'n6x12s-7p.myshopify.com',
        shopCurrency: 'USD',
        client: { shopDomain: 'n6x12s-7p.myshopify.com', request() { throw new Error('network down'); } }
      })
    });
    const task = productTask(failing, 69);
    submit(failing, task, { price: '69', priceCny: 69 });
    approve(failing, task);
    failing.schedule(release, task.id, mandate);
    await failing.publish(release, task.id, mandate);
  }, 'SHOPIFY_DRAFT_FAILED', 'adapter failure leaves task scheduled');

  console.log('[B. Scope guard]');
  await throws(async () => {
    await adapter.createDraft({ type: 'page', artifact: { hash: 'x', title: 'Wholesale', body: 'Draft page.' } });
  }, 'ONLY_PRODUCT_DRAFTS_SUPPORTED', 'page draft is rejected by the product-only adapter');

  console.log('[C. Scope guard]');
  await ok('Phase 4 read scopes are accepted', async () => {
    const phase4Adapter = new ShopifyAdminDraftAdapter({
      owner: 'dorjea.design@gmail.com',
      shopDomain: 'n6x12s-7p.myshopify.com',
      shopCurrency: 'TWD',
      client: {
        shopDomain: 'n6x12s-7p.myshopify.com',
        async request() {
          return { json: { data: { currentAppInstallation: { accessScopes: [
            { handle: 'write_products' },
            { handle: 'read_products' },
            { handle: 'read_orders' },
            { handle: 'read_fulfillments' },
            { handle: 'read_locations' }
          ] } } } };
        }
      }
    });
    const handles = await phase4Adapter.verifyScopes();
    assert(handles.includes('read_orders'));
    assert(handles.includes('read_fulfillments'));
    assert(handles.includes('read_locations'));
  });

  await throws(async () => {
    const extraScopeAdapter = new ShopifyAdminDraftAdapter({
      owner: 'dorjea.design@gmail.com',
      shopDomain: 'n6x12s-7p.myshopify.com',
      shopCurrency: 'USD',
      client: {
        shopDomain: 'n6x12s-7p.myshopify.com',
        async request() {
          return { json: { data: { currentAppInstallation: { accessScopes: [{ handle: 'write_products' }, { handle: 'write_orders' }] } } } };
        }
      }
    });
    await extraScopeAdapter.verifyScopes();
  }, 'SHOPIFY_SCOPE_EXCESS', 'unexpected scopes are rejected');

  await throws(async () => {
    const missingScopeAdapter = new ShopifyAdminDraftAdapter({
      owner: 'dorjea.design@gmail.com',
      shopDomain: 'n6x12s-7p.myshopify.com',
      shopCurrency: 'USD',
      client: {
        shopDomain: 'n6x12s-7p.myshopify.com',
        async request() {
          return { json: { data: { currentAppInstallation: { accessScopes: [] } } } };
        }
      }
    });
    await missingScopeAdapter.verifyScopes();
  }, 'SHOPIFY_SCOPE_MISSING', 'missing write_products is rejected');

  console.log('[D. Credentials guard]');
  await throws(async () => {
    const noCred = new ShopifyAdminDraftAdapter({ owner: 'dorjea.design@gmail.com', shopDomain: 'n6x12s-7p.myshopify.com', shopCurrency: 'USD' });
    await noCred.createDraft({ type: 'product', artifact: { hash: 'x', title: 'x', body: 'x', meta: { handle: 'x', sku: 'X', price: 1 } } });
  }, 'SHOPIFY_NOT_CONFIGURED', 'missing client is rejected');

  fs.rmSync(tmpDir, { recursive: true, force: true });
  console.log('==========================================================');
  console.log('Agent Shopify draft: PASS ' + pass + ' / FAIL ' + fail);
  if (fail) process.exitCode = 1;
})();
