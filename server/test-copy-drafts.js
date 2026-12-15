'use strict';
require('./test-setup');
require('./test-isolate');
const test = require('node:test');
const assert = require('node:assert/strict');
const drafts = require('./copy-drafts');

test('drafts are stored per owner with type validation, size limit and removal', () => {
  const r = drafts.save('a@example.com', 'product', { source: { title: 'T1' }, output: { title: 'Out' }, revision: 2, status: 's', shop: 'shop-a.myshopify.com' });
  assert.ok(r.ok);
  const got = drafts.list('a@example.com');
  assert.equal(got.product.source.title, 'T1');
  assert.equal(got.product.shop, 'shop-a.myshopify.com');
  assert.equal(drafts.list('b@example.com').product, undefined, 'owner isolation');
  assert.equal(drafts.save('a@example.com', 'widget', {}).code, 'TYPE_UNSUPPORTED');
  assert.equal(drafts.save('', 'product', {}).code, 'OWNER_REQUIRED');
  assert.equal(drafts.save('a@example.com', 'product', null).code, 'DRAFT_REQUIRED');
  const big = {}; for (let i = 0; i < 15; i++) big['k' + i] = 'x'.repeat(20000);
  assert.equal(drafts.save('a@example.com', 'article', { output: big }).code, 'TOO_LARGE');
  drafts.save('a@example.com', 'article', { output: { content: 'hello' } });
  assert.equal(drafts.list('a@example.com').article.output.content, 'hello');
  drafts.save('a@example.com', 'collection', { source: { title: 'C' } });
  assert.equal(drafts.list('a@example.com').collection.source.title, 'C');
  drafts.remove('a@example.com', 'product');
  assert.equal(drafts.list('a@example.com').product, undefined);
});
