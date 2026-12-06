'use strict';

const assert = require('assert');
const { validateContracts, can, assertCan } = require('../agents/lib/contracts');
const { EvidenceLedger } = require('../agents/lib/ledger');
const { assertTransition, requiresFinance } = require('../agents/lib/state-machine');
const { HUMAN_CONFIRMATION, grantMandate, validateMandate } = require('../agents/lib/mandate');

let pass = 0;
let fail = 0;

function ok(name, fn) {
  try {
    fn();
    pass += 1;
    console.log('  PASS ' + name);
  } catch (error) {
    fail += 1;
    console.error('  FAIL ' + name + ': ' + error.message);
  }
}

function throws(fn, code, name) {
  ok(name, () => {
    let caught = null;
    try { fn(); } catch (error) { caught = error; }
    assert(caught, 'expected an error');
    if (code) assert.strictEqual(caught.code, code, 'expected ' + code + ', got ' + caught.code);
  });
}

console.log('[A. Role contracts]');
ok('role contracts validate', () => assert.strictEqual(validateContracts(), true));
ok('content can author page copy', () => assert.strictEqual(can('content_seo', 'artifact.author:page'), true));
ok('content cannot author products', () => assert.strictEqual(can('content_seo', 'artifact.author:product'), false));
ok('finance cannot approve its own numbers', () => assert.strictEqual(can('finance', 'finance.approve'), false));
ok('audit cannot fix', () => assert.strictEqual(can('audit', 'artifact.fix'), false));
ok('shopify ops cannot publish', () => assert.strictEqual(can('shopify_ops', 'release.publish'), false));
ok('human is not a daily author', () => assert.strictEqual(can('human_principal', 'artifact.author'), false));
throws(() => assertCan({ role: 'shopify_ops' }, 'release.publish'), 'FORBIDDEN', 'assertCan blocks shopify_ops publish');
throws(() => assertCan({ role: 'human_principal' }, 'artifact.author'), 'FORBIDDEN', 'assertCan blocks human authoring');

console.log('[B. State machine]');
ok('draft -> content_review', () => assert.strictEqual(assertTransition('draft', 'content_review'), true));
ok('product requires finance', () => assert.strictEqual(requiresFinance('product'), true));
ok('page does not require finance', () => assert.strictEqual(requiresFinance('page'), false));
throws(() => assertTransition('draft', 'approved'), 'STATE_TRANSITION_DENIED', 'cannot skip to approved');
throws(() => assertTransition('published', 'draft'), 'STATE_TRANSITION_DENIED', 'cannot go backwards to draft');

console.log('[C. Mandate]');
const human = { id: 'human-1', role: 'human_principal' };
const agent = { id: 'agent-1', role: 'orchestrator' };
const future = new Date(Date.now() + 86400000).toISOString();
throws(() => grantMandate(agent, { taskTypes: ['product'], expiresAt: future, maxPriceCny: 100, confirmation: HUMAN_CONFIRMATION }), 'HUMAN_PRINCIPAL_REQUIRED', 'agent cannot grant mandate');
throws(() => grantMandate(human, { taskTypes: ['product'], expiresAt: future, maxPriceCny: 100, confirmation: 'yes' }), 'EXPLICIT_CONFIRMATION_REQUIRED', 'wrong confirmation rejected');
const mandate = grantMandate(human, { taskTypes: ['product'], collections: ['incense'], expiresAt: future, maxPriceCny: 100, allowPublish: true, confirmation: HUMAN_CONFIRMATION });
ok('human mandate grants publish', () => assert.strictEqual(mandate.allowPublish, true));
ok('mandate valid within scope', () => assert.strictEqual(validateMandate(mandate, { taskType: 'product', collection: 'incense', priceCny: 88, action: 'publish' }), true));
throws(() => validateMandate(mandate, { taskType: 'product', collection: 'thangka', action: 'publish' }), 'MANDATE_COLLECTION', 'collection outside mandate blocked');
throws(() => validateMandate(mandate, { taskType: 'product', collection: 'incense', priceCny: 101, action: 'publish' }), 'MANDATE_PRICE_LIMIT', 'price above mandate blocked');
throws(() => validateMandate(mandate, { taskType: 'product', collection: 'incense', action: 'price_change' }), 'MANDATE_PRICE_CHANGE_DENIED', 'price change not pre-authorized');
throws(() => validateMandate(mandate, { taskType: 'product', collection: 'incense', action: 'refund' }), 'MANDATE_REFUND_DENIED', 'refund not pre-authorized');
throws(() => validateMandate(Object.assign({}, mandate, { expiresAt: new Date(Date.now() - 1000).toISOString() }), { taskType: 'product', collection: 'incense', action: 'publish' }), 'MANDATE_EXPIRED', 'expired mandate blocked');

console.log('[D. Evidence ledger]');
ok('ledger verifies and detects tampering', () => {
  const ledger = new EvidenceLedger();
  ledger.append({ action: 'task.create', actor: 'a', role: 'orchestrator', detail: { one: 1 } });
  ledger.append({ action: 'artifact.submit', actor: 'b', role: 'product_curator', artifactHash: 'abc', detail: { two: 2 } });
  assert.strictEqual(ledger.verify(), true);
  ledger.entries[0].detail = { one: 999 };
  assert.strictEqual(ledger.verify(), false);
});

console.log('==========================================================');
console.log('Agent contracts: PASS ' + pass + ' / FAIL ' + fail);
process.exitCode = fail ? 1 : 0;
