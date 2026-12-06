'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const tmp = path.join(__dirname, '.test-shopify-jobs-data');
fs.rmSync(tmp, { recursive: true, force: true });
process.env.OPC_DATA_DIR = tmp;
const listing = require('./listing-core');
const signoff = require('./signoff-core');
const jobs = require('./shopify-jobs');
const vault = require('./shopify-vault');
const source = { id: 'L1', owner: 'merchant@example.com', platform: 'Shopify' };
listing.get = () => source;
listing.update = (_id, patch) => { source.status = patch.status; return { ok: true }; };
signoff.statusFor = () => ({ deliveryLocked: false, contentHash: 'signed-hash' });
const product = { approved: true, title: 'Test', handle: 'test-product', variants: [{ sku: 'SKU1', price: '9.99', optionValues: [] }], autoPublish: true, publicationId: 'gid://shopify/Publication/123' };
(async () => {
  const queued = jobs.enqueue(source.owner, source.id, 'test.myshopify.com', product, 'signed-hash');
  assert(queued.ok && queued.job.status === 'queued');
  assert.equal(jobs.list('other@example.com').length, 0);
  let calls = 0;
  const deps = {
    resolve: async () => { if (!calls++) throw Error('凭证未配置'); return { accessToken: 'secret' }; },
    createClient: () => ({ shopDomain: 'test.myshopify.com' }),
    upload: async () => ({ ok: true, record: { status: 'published', shopifyId: 'gid://shopify/Product/1' } })
  };
  await jobs.tick(deps);
  assert.equal(jobs.list(source.owner)[0].status, 'awaiting_credentials');
  const realNow = Date.now;
  Date.now = () => realNow() + 60000;
  await jobs.tick(deps);
  Date.now = realNow;
  assert.equal(jobs.list(source.owner)[0].status, 'published');
  assert.equal(source.status, 'listed');
  assert(!JSON.stringify(jobs.all()).includes('secret'));
  const resolved = await vault.resolve(source.owner, 'test.myshopify.com', { ssoSecret: 'test-secret', identityUrl: 'https://identity.example.com', fetchImpl: async (_url, req) => {
    assert(JSON.parse(req.body).email === source.owner);
    return { ok: true, json: async () => ({ account: { status: 'verified', fields: { clientId: 'test.myshopify.com', accessToken: 'test-token' } } }) };
  } });
  assert.equal(resolved.accessToken, 'test-token');
  const again = jobs.enqueue(source.owner, source.id, 'test.myshopify.com', product, 'signed-hash');
  assert(again.unchanged);
  const second = jobs.enqueue(source.owner, 'L2', 'test.myshopify.com', { ...product, handle: 'second-product' }, 'signed-hash');
  let finishUpload;
  let startedUpload;
  const started = new Promise(resolve => { startedUpload = resolve; });
  const processing = jobs.processOne(second.job, {
    resolve: async () => ({ accessToken: 'secret' }), createClient: () => ({}),
    upload: async () => { startedUpload(); return new Promise(resolve => { finishUpload = resolve; }); }
  });
  await started;
  const changedWhileRunning = jobs.enqueue(source.owner, 'L2', 'test.myshopify.com', { ...product, handle: 'changed-product' }, 'signed-hash');
  assert.equal(changedWhileRunning.code, 'SHOPIFY_JOB_RUNNING');
  const third = jobs.enqueue(source.owner, 'L3', 'test.myshopify.com', { ...product, handle: 'third-product' }, 'signed-hash');
  finishUpload({ ok: true, record: { status: 'published', shopifyId: 'gid://shopify/Product/2' } });
  await processing;
  assert(jobs.all().some(x => x.id === third.job.id && x.status === 'queued'));
  const credentialResult = await jobs.processOne(third.job, {
    resolve: async () => ({ accessToken: 'secret' }), createClient: () => ({}),
    upload: async () => ({ ok: false, record: { status: 'credential_error' }, msg: 'Token 已失效' })
  });
  assert.equal(credentialResult.status, 'awaiting_credentials');
  assert(credentialResult.nextAttemptAt);
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log('Shopify jobs: PASS (including concurrent enqueue and credential retry)');
})().catch(e => { console.error(e); process.exitCode = 1; });
