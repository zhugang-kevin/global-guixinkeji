'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const tmp = path.join(__dirname, '.test-shopify-upload-data');
fs.rmSync(tmp, { recursive: true, force: true });
process.env.OPC_DATA_DIR = tmp;
const upload = require('./shopify-upload');
const product = { approved: true, handle: 'sku-test-001', title: 'Test item', variants: [{ sku: 'SKU-001', price: '19.90', optionValues: [] }], images: [{ url: 'https://example.com/a.jpg', alt: 'Front' }] };
function mock(opts) {
  const state = { remote: opts && opts.existing || null, mutations: 0, failAfterMutation: !!(opts && opts.failAfterMutation), mediaStatus: opts && opts.mediaStatus || 'READY' };
  const client = { shopDomain: 'test.myshopify.com', request: async (_url, req) => {
    const { query, variables } = JSON.parse(req.body);
    if (query.includes('query Existing')) return { json: { data: { product: state.remote } } };
    if (query.includes('mutation Upload')) {
      state.mutations++;
      const p = variables.input;
      const locations = [...new Set(p.variants.flatMap(v => (v.inventoryQuantities || []).map(q => q.locationId)))];
      state.remote = { id: 'gid://shopify/Product/1', handle: p.handle, title: p.title, status: 'DRAFT',
        remoteRef: p.metafields?.find(x => x.namespace === 'guixin_sync'), seo: p.seo,
        variants: { nodes: p.variants.map((v, i) => ({
          id: 'v' + i, sku: v.sku, price: v.price, taxable: v.taxable,
          selectedOptions: v.optionValues.map(x => ({ name: x.optionName, value: x.name })),
          inventoryQuantity: v.inventoryQuantities?.[0]?.quantity ?? null,
          inventoryItem: Object.fromEntries(locations.map((location, index) => ['loc' + index, {
            quantities: v.inventoryQuantities.filter(q => q.locationId === location).map(({ name, quantity }) => ({ name, quantity }))
          }]))
        })) }, media: { nodes: (p.files || []).map(f => ({ id: 'm1', alt: f.alt, status: state.mediaStatus })) } };
      if (state.failAfterMutation) { state.failAfterMutation = false; throw Error('connection reset'); }
      return { json: { data: { productSet: { product: state.remote, userErrors: [] } } } };
    }
    if (query.includes('mutation Activate')) { state.remote.status = 'ACTIVE'; return { json: { data: { productSet: { product: state.remote, userErrors: [] } } } }; }
    if (query.includes('mutation Publish')) {
      state.live = true;
      return { json: { data: { publishablePublish: { userErrors: [] } } } };
    }
    if (query.includes('query Check')) return { json: { data: { product: { id: state.remote.id, status: state.remote.status, publishedOnPublication: !!state.live } } } };
    throw Error('Unexpected query');
  } };
  return { client, state };
}
(async () => {
  let checks = 0;
  function ok(v) { assert(v); checks++; }
  ok(upload.validate(product).length === 0);
  ok(/product\s*\{[^}]*\btitle\b/.test(upload.MUTATION));
  ok(upload.validate({ ...product, approved: false }).length > 0);
  const defaultInput = upload.buildInput(product);
  ok(defaultInput.productOptions.length === 1 && defaultInput.productOptions[0].name === 'Title' && defaultInput.variants[0].optionValues[0].name === 'Default Title', '无选项单变体自动补 Default Title，满足 productSet 契约');
  ok(upload.validate({ ...product, images: [{ url: 'http://example.com/a.jpg' }] }).length > 0);
  const a = mock();
  let r = await upload.upload('merchant@example.com', a.client.shopDomain, product, a.client);
  ok(r.ok && r.record.status === 'verified' && a.state.mutations === 1);
  r = await upload.upload('merchant@example.com', a.client.shopDomain, product, a.client);
  ok(r.ok && r.unchanged && a.state.mutations === 1);
  const changed = { ...product, title: 'Changed title' };
  r = await upload.upload('merchant@example.com', a.client.shopDomain, changed, a.client);
  ok(r.ok && a.state.mutations === 2 && a.state.remote.title === 'Changed title');
  const live = { ...changed, autoPublish: true, publicationId: 'gid://shopify/Publication/123' };
  r = await upload.upload('merchant@example.com', a.client.shopDomain, live, a.client);
  ok(r.ok && r.record.status === 'published' && a.state.remote.status === 'ACTIVE');
  const interrupted = mock();
  const interruptedProduct = { ...product, handle: 'interrupted-publish', autoPublish: true, publicationId: 'gid://shopify/Publication/123' };
  r = await upload.upload('interrupted@example.com', interrupted.client.shopDomain, interruptedProduct, interrupted.client);
  ok(r.ok && r.record.status === 'published');
  const rows = upload.records();
  const interruptedRow = rows.find(x => x.owner === 'interrupted@example.com');
  interruptedRow.status = 'verified';
  delete interruptedRow.publishedAt;
  delete interruptedRow.publicationId;
  interrupted.state.live = false;
  require('./store').save(upload.FILE || 'shopify_uploads.json', rows);
  interrupted.state.remote.status = 'DRAFT';
  r = await upload.upload('interrupted@example.com', interrupted.client.shopDomain, interruptedProduct, interrupted.client);
  ok(r.ok && r.record.status === 'published' && interrupted.state.remote.status === 'ACTIVE' && interrupted.state.mutations === 1);
  for (const status of ['ACTIVE', 'DRAFT']) {
    const removed = mock(), merchant = 'removed-' + status + '@example.test';
    const run = () => upload.upload(merchant, removed.client.shopDomain, live, removed.client);
    ok((await run()).ok && removed.state.live);
    removed.state.live = false;
    removed.state.remote.status = status;
    for (let n = 0; n < 2; n++) {
      const check = await run();
      ok(!check.ok && !removed.state.live && removed.state.remote.status === status && removed.state.mutations === 1);
    }
  }
  const stale = mock();
  const staleProduct = { ...product, handle: 'stale-approval', autoPublish: true, publicationId: 'gid://shopify/Publication/123' };
  r = await upload.upload('stale@example.com', stale.client.shopDomain, staleProduct, stale.client, { checkApproval: () => false });
  ok(!r.ok && r.code === 'APPROVAL_EXPIRED' && stale.state.remote === null && stale.state.mutations === 0);
  r = await upload.upload('stale@example.com', stale.client.shopDomain, staleProduct, stale.client, { checkApproval: () => !stale.state.remote });
  ok(!r.ok && r.code === 'APPROVAL_EXPIRED' && stale.state.remote.status === 'DRAFT');
  r = await upload.upload('merchant@example.com', a.client.shopDomain, { ...live, title: 'New live text' }, a.client);
  assert(!r.ok && r.code === 'LIVE_CHANGE_REVIEW_REQUIRED' && a.state.mutations === 3, JSON.stringify({ r, mutations: a.state.mutations })); checks++;
  ok(upload.validate({ ...live, publicationId: '' }).length > 0);
  const conflict = mock({ existing: { id: 'gid://shopify/Product/other', handle: 'another-handle', title: 'Other', status: 'ACTIVE', variants: { nodes: [] }, media: { nodes: [] } } });
  r = await upload.upload('merchant@example.com', conflict.client.shopDomain, { ...product, handle: 'another-handle' }, conflict.client);
  ok(!r.ok && r.code === 'HANDLE_CONFLICT' && conflict.state.mutations === 0);
  const timeout = mock({ failAfterMutation: true });
  r = await upload.upload('another@example.com', timeout.client.shopDomain, product, timeout.client);
  ok(!r.ok && r.record.status === 'needs_reconciliation');
  r = await upload.upload('another@example.com', timeout.client.shopDomain, product, timeout.client);
  ok(r.ok && timeout.state.mutations === 1);
  const pending = mock({ mediaStatus: 'PROCESSING' });
  r = await upload.upload('third@example.com', pending.client.shopDomain, product, pending.client);
  ok(!r.ok && r.record.status === 'awaiting_media');
  pending.state.remote.media.nodes[0].status = 'READY';
  r = await upload.upload('third@example.com', pending.client.shopDomain, product, pending.client);
  ok(r.ok && pending.state.mutations === 1);
  const multi = {
    ...product,
    handle: 'multi-variant',
    options: [{ name: 'Color', values: ['Black', 'White'] }],
    variants: [
      { sku: 'M-BLK', price: '139.90', taxable: true, optionValues: [{ optionName: 'Color', name: 'Black' }], inventoryQuantities: [{ locationId: 'gid://shopify/Location/1', name: 'available', quantity: 20 }] },
      { sku: 'M-WHT', price: '139.90', taxable: false, optionValues: [{ optionName: 'Color', name: 'White' }], inventoryQuantities: [{ locationId: 'gid://shopify/Location/1', name: 'available', quantity: 15 }] }
    ]
  };
  const m = mock();
  r = await upload.upload('multi@example.com', m.client.shopDomain, multi, m.client);
  ok(r.ok && r.record.variantCount === 2 && m.state.remote.variants.nodes.length === 2);
  ok(m.state.remote.variants.nodes[0].inventoryQuantity === 20 && m.state.remote.variants.nodes[1].inventoryQuantity === 15);
  ok(upload.validate({ ...product, variants: [{ sku: 'BAD', price: '1', inventoryQuantities: [{ locationId: 'bad', name: 'available', quantity: -1 }] }] }).length > 0);
  ok(!JSON.stringify(upload.records()).includes('accessToken'));
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log('Shopify upload: PASS ' + checks + ' / FAIL 0');
})().catch(e => { console.error(e); process.exitCode = 1; });
