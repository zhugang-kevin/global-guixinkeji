'use strict';
require('./test-setup');
const { dataDir: photoDataDir } = require('./test-isolate');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createSandbox } = require('./mini-dom');
const review = require('./review-core');
const listings = require('./listing-core');
const stores = require('./store-core');
const signoff = require('./signoff-core');
const auto = require('./shopify-auto');
const upload = require('./shopify-upload');
const photo = () => require('./photo-workflow');
const media = () => require('./photo-media');
const owner = 'photo-workflow-test';
fs.writeFileSync(path.join(photoDataDir, 'users.json'), JSON.stringify([{ username: owner, email: owner, plan: 'pro', authorized: true }]), 'utf8');
const keyCfg = { provider: 'deepseek', model: 'deepseek-flash', apiKey: 'offline-mock' };
// Structural JPEG fixture only. No product photograph, model request or external upload in tests.
function jpeg(size = 640, id = 1) {
  return 'data:image/jpeg;base64,' + Buffer.from([255,216,255,192,0,11,8,size >> 8,size & 255,2,128,1,1,17,0,255,218,0,8,1,1,0,0,63,0,id,255,217]).toString('base64');
}
const output = {
  title: 'Blue Round Incense Holders',
  desc: 'A round blue incense holder has a low profile and a raised rim around the centre.',
  type: 'Incense Holders',
  tags: ['incense holders','blue','round','rim','decor','low profile','centre','raised rim','round base','blue holder'],
  bullets: [
    'A wide circular base is visible below the raised edge of the holder.',
    'The blue colour extends from the top surface to the outer sides.',
    'A small opening is visible near the centre of the circular surface.',
    'The outer rim forms a continuous raised line around the opening.',
    'The side view shows a low profile with a gently curved outline.'
  ],
  alts: ['Round blue incense holder with a low rim'],
  article: 'How to compare the profiles of round incense holders'
};
const source = { sku: 'TEST-A', priceUsd: '19.90', inventory: 4, size: '10 cm', material: 'clay', craft: 'fired', use: 'incense' };
const opt = { owner, keyCfg, consent: 'deepseek/deepseek-flash', photos: [jpeg()], source };
function mock(answer = output, observe) {
  return async (url, payload) => {
    if (observe) observe(url, payload);
    return { ok: true, json: { choices: [{ message: { content: JSON.stringify(answer) } }], usage: { prompt_tokens: 123, completion_tokens: 45 } } };
  };
}
const run = (patch = {}, post = mock()) => photo().generate({ ...opt, ...patch }, post);
const store = stores.addStore({ name: 'Photo test', platform: 'Shopify', shopifyDomain: 'photo-test.myshopify.com',
  shopifyPublicationId: 'gid://shopify/Publication/3', shopifyLocationId: 'gid://shopify/Location/4' }, owner).store;
async function create(extra = {}) {
  const r = await run();
  assert.ok(r.ok, r.msg);
  const result = listings.add({ ...r.draft, storeId: store.id, photoFiles: opt.photos, ...extra }, owner);
  assert.ok(result.ok, result.msg);
  return result.listing;
}

test('no paid image request without explicit matching consent, known vision configuration and clean photo copies', async () => {
  for (const patch of [{ consent: false }, { consent: 'other' }, { keyCfg: null }, { keyCfg: { ...keyCfg, model: 'deepseek-v4-pro' } },
    { keyCfg: { ...keyCfg, baseUrl: 'https://example.com' } }, { photos: [] }, { photos: [jpeg(99)] }, { photos: ['https://example.com/a.jpg'] },
    { photos: ['data:image/jpeg;base64,MDAw'] }, { photos: Array(6).fill(jpeg()) }, { source: { priceUsd: '99.999' } }, { source: { inventory: -1 } }]) {
    let called = 0;
    const r = await run(patch, async () => { called++; });
    assert.equal(r.ok, false);
    assert.equal(called, 0);
  }
});
test('one model request per product, not per field/image; no filenames, cost, stock, price or extra data transmitted', async () => {
  let calls = 0;
  const r = await run({ photos: [jpeg(), jpeg()], source: { ...source, email: 'private@example.com', filename: 'secret.jpeg' } },
    mock({ ...output, priceUsd: 799, inventory: 99, material: 'silver', verified: true }, (url, payload) => {
      calls++;
      assert.equal(url, 'https://api.deepseek.com/chat/completions');
      assert.equal(payload.model, 'deepseek-flash');
      const content = payload.messages.at(-1).content;
      assert.equal(content.filter(x => x.type === 'image_url').length, 1);
      assert.equal(content[1].image_url.detail, 'low');
      assert.doesNotMatch(JSON.stringify(payload), /private@|secret\.jpeg|19\.90|TEST-A/);
    }));
  assert.equal(calls, 1);
  assert.ok(r.ok, r.msg);
  assert.equal(r.draft.priceUsd, 19.9);
  assert.equal(r.draft.material, 'clay');
  assert.equal(r.draft.shopifyVariants[0].inventoryQuantity, 4);
  assert.equal(r.draft.shopifyImages.length, 1);
  assert.match(r.draft.facts.category, /Incense Holders$/);
  assert.equal(r.draft.facts.article, output.article);
  assert.equal(r.usage.promptTokens, 123);
  assert.doesNotMatch(JSON.stringify(r), /data:image|offline-mock|secret\.jpeg|silver/);
});
test('invisible commercial facts never inferred, missing is not zero and does not qualify for review', async () => {
  const result = await run({ source: {} }, mock({ ...output, priceUsd: 1, inventory: 1, size: '12 cm', material: 'ivory' }));
  assert.equal(result.ok, true);
  assert.equal(result.draft.priceUsd, undefined);
  assert.equal(result.draft.size, '');
  assert.equal(result.draft.material, '');
  assert.equal(result.draft.shopifyVariants[0].inventoryQuantity, null);
  assert.equal(result.review.ok, false);
  const zero = await run({ source: { ...source, inventory: 0 } });
  assert.equal(zero.draft.shopifyVariants[0].inventoryQuantity, 0);
  assert.equal(zero.review.ok, false);
});
test('reject unsupported claims in every output, malformed or mismatched image descriptions; retain billed usage', async () => {
  for (const patch of [{ alts: [] }, { title: 'Verified Silver Holder' }, { alts: ['From Tibet'] }, { desc: 'Handmade in London' },
    { tags: ['organic'] }, { article: 'Perfect refund in 7 days' }, { bullets: ['Solid brass with a resin base'] }, { type: '12 cm base' }, { title: '<img src=x>' }]) {
    const r = await run({}, mock({ ...output, ...patch }));
    assert.equal(r.ok, false, JSON.stringify(patch));
    assert.equal(r.usage.completionTokens, 45);
    assert.equal(r.draft, undefined);
  }
  const failed = await run({}, async () => ({ ok: false, raw: 'secret' }));
  assert.equal(failed.ok, false);
  assert.doesNotMatch(JSON.stringify(failed), /secret/);
});

test('saved photo set is isolated, repeat-safe, draft only and included in final approval with business facts', async () => {
  const L = await create({ status: 'listed' });
  assert.equal(L.status, 'draft');
  assert.equal(L.platform, 'Shopify');
  assert.match(L.shopifyHandle, /^blue-round-incense-holders-/);
  assert.ok(review.check(L).ok, JSON.stringify(review.check(L).hardFailures));
  assert.equal((await create()).id, L.id);
  assert.equal(listings.list(owner).length, 1);
  assert.equal(media().preview(L)[0], jpeg());
  assert.throws(() => media().preview({ ...L, owner: 'another' }));
  assert.doesNotMatch(JSON.stringify(L), /data:image/);
  assert.equal(review.contentHash(review.deliverySnapshot(L)), L.contentHash);
  for (const patch of [{ storeId: 'new' }, { shopifyImages: [] }, { shopifyVariants: [] }, { shopifySku: 'changed' }, { shopifyHandle: 'changed' }]) {
    assert.notEqual(review.contentHash({ ...L, ...patch }), L.contentHash);
  }
  assert.equal(signoff.statusFor(owner, L, L.id).deliveryLocked, true);
  const sign = signoff.submit(owner, L, 'reviewer-test', L.id);
  assert.equal(sign.ok, true);
  assert.equal(signoff.inbox('reviewer-test')[0].photo, true);
  assert.equal(signoff.preview(sign.status.recordId, 'someone-else', false), null);
  assert.equal(signoff.preview(sign.status.recordId, 'reviewer-test', false).photos[0], jpeg());
  assert.equal(signoff.preview(sign.status.recordId, 'reviewer-test', false).snapshot.priceUsd, 19.9);
  assert.equal((await auto.autoEnqueue(owner, L.id)).ok, false);
  assert.equal(signoff.reviewBy('reviewer-test', sign.status.recordId, 'approved').ok, true);
  assert.equal(signoff.ownerSignBy('owner-test', sign.status.recordId, 'offline only').ok, true);
  assert.equal((await auto.autoEnqueue(owner, L.id)).code, 'PREPAYMENT_STAGE_BLOCKED');
  const sync = require('./shopify-sync');
  const result = sync.applyProduct(owner, store.shopifyDomain, { id: 1001, handle: L.shopifyHandle,
    title: 'Different remote title', images: [{ src: 'https://example.com/remote.png' }], status: 'draft' });
  assert.equal(result.action, 'remote-only');
  assert.equal(listings.list(owner).length, 1);
  const synced = listings.get(L.id, owner);
  assert.equal(synced.facts.shopifyProductId, '1001');
  assert.equal(synced.title, output.title);
  assert.equal(review.contentHash(synced), L.contentHash);
  assert.equal(signoff.statusFor(owner, synced, L.id).deliveryLocked, false);
  let calls = 0;
  const replay = await run({ storeId: store.id }, mock(output, () => { calls++; }));
  assert.equal(calls, 0);
  assert.equal(replay.reused, true);
  assert.equal(replay.draft.id, L.id);
  assert.equal(replay.costCny, 0);
  assert.equal(replay.alreadySubmitted, true);
  const other = await run({ storeId: store.id, owner: 'different-account' }, mock(output, () => { calls++; }));
  assert.equal(other.ok, false);
  assert.equal(calls, 0);
});
test('Shopify handoff checks real shop currency and policies before staging; only approved copies upload; idempotent replay', async () => {
  const L = await create();
  const cfg = auto.resolveConfig(L, store);
  assert.equal(cfg.ok, true);
  assert.ok(!auto.resolveConfig(L, { ...store, shopifyDomain: 'different.myshopify.com' }).ok);
  const product = { ...cfg.product, autoPublish: false };
  let remote = null;
  let staged = 0, saves = 0, currencyCode = 'TWD', approved = false;
  const shopPolicies = [{ type: 'PRIVACY_POLICY', body: '<p>Privacy policy text</p>' }];
  const client = { shopDomain: cfg.shopDomain, request: async (route, req) => {
    const { query, variables } = JSON.parse(req.body);
    if (query.includes('shopPolicies')) return { json: { data: { shop: { currencyCode, shopPolicies } } } };
    if (query.includes('query Existing')) return { json: { data: { product: remote } } };
    if (query.includes('stagedUploadsCreate')) {
      assert.equal(variables.input[0].resource, 'IMAGE');
      assert.equal(variables.input[0].filename, 'TEST-A-main.jpg');
      return { json: { data: { stagedUploadsCreate: { userErrors: [], stagedTargets: [
        { url: 'https://shopify-staged-uploads.storage.googleapis.com/', resourceUrl: 'https://shopify-staged-uploads.storage.googleapis.com/tmp/product.jpg', parameters: [{ name: 'key', value: 'tmp/product.jpg' }] }
      ] } } } };
    }
    assert.match(query, /mutation Upload/);
    const p = variables.input;
    assert.equal(p.status, 'DRAFT');
    assert.match(p.files[0].originalSource, /^https:/);
    assert.equal(p.seo.description, output.desc);
    assert.match(p.descriptionHtml, /<li>/);
    assert.equal(p.variants[0].price, '19.90');
    assert.equal(p.productOptions[0].values[0].name, 'Default Title');
    assert.equal(p.variants[0].optionValues[0].name, 'Default Title');
    assert.equal(p.variants[0].inventoryItem.tracked, true);
    assert.equal(p.variants[0].inventoryPolicy, 'DENY');
    saves++;
    remote = { id: 'gid://shopify/Product/1', ...p, variants: { nodes: [{ ...p.variants[0], inventoryQuantity: 4,
      inventoryItem: { loc0: { quantities: [{ name: 'available', quantity: 4 }] } } }] }, media: { nodes: [{ status: 'READY', alt: output.alts[0] }] } };
    return { json: { data: { productSet: { userErrors: [], product: remote } } } };
  } };
  const submit = () => upload.upload(owner, cfg.shopDomain, product, client, {
    listingId: L.id, checkApproval: () => approved,
    fetchImpl: async (url, init) => { staged++; assert.equal(init.body.get('file').type, 'image/jpeg'); assert.equal(init.redirect, 'error'); return { ok: true }; }
  });
  assert.equal((await submit()).ok, false);
  approved = true;
  assert.equal((await submit()).ok, false);
  currencyCode = 'USD';
  assert.equal((await submit()).ok, false);
  assert.equal(staged, 0);
  shopPolicies.push({ type: 'REFUND_POLICY', body: 'The store accepts return requests.' });
  const result = await submit();
  assert.ok(result.ok, result.msg);
  assert.equal((await submit()).unchanged, true);
  assert.equal(saves, 1);
  assert.equal(staged, 1);
  listings.remove(L.id, owner);
  assert.throws(() => media().preview(L));
});

test('only an unsigned draft with identical photos and facts can bind a corrected store target', async () => {
  const shop = stores.addStore({ name: 'New shop', platform: 'Shopify', shopifyAutoPublish: false }, owner).store;
  const first = await create({ storeId: shop.id });
  const target = { shopifyDomain: 'new-test.myshopify.com', shopifyLocationId: 'gid://shopify/Location/7', shopifyPublicationId: 'gid://shopify/Publication/8' };
  stores.updateStore(shop.id, target, owner);
  const reused = await run({ storeId: shop.id }, async () => assert.fail('unexpected paid request'));
  assert.equal(reused.rebind, true);
  const changed = listings.add({ ...reused.draft, photoFiles: opt.photos, storeId: shop.id }, owner);
  assert.ok(changed.ok, changed.msg);
  assert.equal(changed.listing.id, first.id);
  assert.notEqual(changed.listing.contentHash, first.contentHash);
  assert.equal(changed.listing.photoTarget.domain, target.shopifyDomain);
  assert.equal(changed.listing.photoTarget.publish, false);
  assert.ok(signoff.submit(owner, changed.listing, 'reader', first.id).ok);
  stores.updateStore(shop.id, { shopifyAutoPublish: true }, owner);
  assert.equal((await run({ storeId: shop.id })).ok, false);
});

test('merchant feed matches the complete photo set, not a loose filename prefix or a different shop', () => {
  const w = createSandbox();
  w.OPC = { session: { user: () => ({ username: 'operator' }) } };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../app/js/photo.js'), 'utf8'), w);
  const catalog = [{ files: ['a.jpg','b.jpg'], storeId: 'abc', sku: 'A', priceUsd: '7.00', other: 'private' }];
  const find = (files, shop = 'abc') => w.OPCPhoto.match(catalog, files, shop);
  assert.equal(find(['b.jpg','a.jpg']).sku, 'A');
  assert.equal(find(['b.jpg','a.jpg']).other, undefined);
  assert.throws(() => find(['a.jpg']));
  assert.throws(() => find(['a.jpg','b.jpg'], 'different'));
  assert.throws(() => w.OPCPhoto.match([...catalog, ...catalog], ['a.jpg','b.jpg'], 'abc'));
  const rows = [...catalog, { files: ['c.jpg'], storeId: 'abc', sku: 'B' }];
  const batch = w.OPCPhoto.groups(rows, ['c.jpg','b.jpg','a.jpg'].map(name => ({ name })), 'abc');
  assert.equal(batch.length, 2);
  assert.equal(batch[0].files[0].name, 'a.jpg');
  assert.throws(() => w.OPCPhoto.groups(rows, [{ name: 'a.jpg' }], 'abc'));
  assert.throws(() => w.OPCPhoto.groups(rows, [{ name: 'unknown.png' }], 'abc'));
});

test('photo workbench: locally preview, authorize, auto-save and send once, clear on account change', async () => {
  const w = createSandbox();
  const calls = [];
  let user = 'assistant-test';
  w.crypto = require('node:crypto').webcrypto;
  w.TextEncoder = TextEncoder;
  w.createImageBitmap = async () => ({ width: 640, height: 640, close() {} });
  const createElement = w.document.createElement.bind(w.document);
  w.document.createElement = tag => tag === 'canvas'
    ? { getContext: () => ({ fillRect() {}, drawImage() {} }), toDataURL: () => jpeg() } : createElement(tag);
  w.OPC = {
    session: { user: () => ({ username: user }) }, esc: x => String(x),
    apiGet: async () => ({ stores: [store] }),
    apiPost: async (url, data) => {
      calls.push(url);
      if (url.endsWith('generate')) return run({ ...data, storeId: store.id });
      if (url.endsWith('save')) return { listing: { ...data, id: 'draft-id' } };
      return { ok: true };
    }
  };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../app/js/photo.js'), 'utf8'), w);
  w.document.body.innerHTML = '<div id="ph"></div>';
  const start = () => w.OPCPhoto.mount(w.document.getElementById('ph'), () => {}, () => {});
  start();
  await new Promise(resolve => setImmediate(resolve));
  const field = id => w.document.getElementById('ph_' + id);
  await field('feed').onchange({ target: { files: [{ size: 100, text: async () => JSON.stringify([{ ...source, files: ['a.jpg'], storeId: store.id }]) }] } });
  field('reviewer').oninput({ target: { value: 'reviewer-test' } });
  const select = () => field('files').onchange({ target: { files: [{ type: 'image/jpeg', name: 'a.jpg', size: 12000 }] } });
  await select();
  assert.equal(calls.length, 0);
  assert.match(field('status').textContent, /本机预览/);
  field('consent').onchange({ target: { checked: true } });
  await field('start').onclick();
  assert.match(field('status').textContent, /已送审 1/);
  await select();
  assert.deepEqual(calls, ['/api/copy/generate', '/api/listing/save', '/api/listing/signoff/submit']);
  assert.equal(Object.keys(w._ls).length, 0);
  user = 'second';
  start();
  assert.equal(field('reviewer').value, '');
  assert.equal(field('consent').checked, false);
  assert.equal(field('history').textContent, '');
});

test('photo draft auto-fills search metadata and allows editing only search metadata', async () => {
  const metaOwner = 'photo-meta-test';
  const metaStore = stores.addStore({ name: 'Photo Meta', platform: 'Shopify', shopifyDomain: 'photo-meta.myshopify.com',
    shopifyPublicationId: 'gid://shopify/Publication/5', shopifyLocationId: 'gid://shopify/Location/6' }, metaOwner).store;
  const generated = await run({ owner: metaOwner, storeId: metaStore.id });
  assert.ok(generated.ok, generated.msg);
  const added = listings.add({ ...generated.draft, storeId: metaStore.id, photoFiles: opt.photos }, metaOwner);
  assert.ok(added.ok, added.msg);
  const before = added.listing;
  assert.equal(before.metaTitle, output.title);
  assert.equal(before.metaDescription, output.desc);
  const edited = listings.update(before.id, {
    metaTitle: 'Blue Round Incense Holders for Home',
    metaDescription: 'A round blue incense holder with a raised rim for calm daily use.'
  }, metaOwner, { merchantEdit: true });
  assert.ok(edited.ok, edited.msg);
  assert.equal(edited.listing.metaTitle, 'Blue Round Incense Holders for Home');
  assert.equal(edited.listing.title, before.title);
  assert.deepEqual(edited.listing.shopifyImages.map(x => x.url), before.shopifyImages.map(x => x.url));
  assert.notEqual(edited.listing.contentHash, before.contentHash);
  const rejected = listings.update(before.id, { title: 'Changed title' }, metaOwner, { merchantEdit: true });
  assert.equal(rejected.ok, false);
});
