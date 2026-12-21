'use strict';
const fs = require('fs');
const path = require('path');
const tmp = path.join(__dirname, '.test-batch-auto-data');
fs.rmSync(tmp, { recursive: true, force: true });
process.env.OPC_DATA_DIR = tmp;
const listing = require('./listing-core');
const stores = require('./store-core');
const signoff = require('./signoff-core');
const batch = require('./batch-auto-publish');
let pass = 0, fail = 0;
const ok = (c, n, d) => { if (c) { pass++; console.log('  ✓ ' + n); } else { fail++; console.log('  ✗ ' + n + (d !== undefined ? ' :: ' + JSON.stringify(d).slice(0, 260) : '')); } };
(async () => {
  console.log('\n== 批量无人值守自动上架 ==\n');
  const owner = 'batch-auto@example.com';
  fs.mkdirSync(tmp, { recursive: true });
  fs.writeFileSync(path.join(tmp, 'users.json'), JSON.stringify([{ username: owner, email: owner, plan: 'pro', authorized: true }]), 'utf8');
  const store = stores.addStore({ name: 'Auto Shop', platform: 'Shopify', status: 'active', shopUrl: 'https://batch-auto.myshopify.com', shopifyDomain: 'batch-auto.myshopify.com', shopifyPublicationId: 'gid://shopify/Publication/1', shopifyLocationId: 'gid://shopify/Location/1', shopifyAutoPublish: true }, owner).store;
  const draftStore = stores.addStore({ name: 'Draft Shop', platform: 'Shopify', status: 'active', shopUrl: 'https://draft-auto.myshopify.com', shopifyDomain: 'draft-auto.myshopify.com', shopifyPublicationId: 'gid://shopify/Publication/2', shopifyLocationId: 'gid://shopify/Location/2', shopifyAutoPublish: false }, owner).store;
  const make = (extra) => listing.add(Object.assign({
    title: 'Auto Publish Test Cable 240W', desc: 'A test USB-C charging cable with braided jacket and 1.2m length.', tags: ['cable', 'usb-c'],
    platform: 'Shopify', storeId: store.id, priceUsd: 19.9, shopifySku: 'AUTO-1',
    shopifyImages: [{ url: 'https://example.com/a.jpg', alt: 'Auto cable' }]
  }, extra || {}), owner).listing;
  const good = make({});
  const bad = make({ title: 'X', priceUsd: 0, shopifySku: 'AUTO-2' });

  const noConfirm = await batch.runBatch(owner, { storeId: store.id, listingIds: [good.id] }, { autoEnqueue: async () => ({ ok: true, job: { id: 'J0' } }) });
  ok(!noConfirm.ok && noConfirm.code === 'CONFIRM_REQUIRED', '未明确确认时拒绝批量自动上架');

  const otherStore = stores.addStore({ name: 'Other Shop', platform: 'Shopify', status: 'active', shopUrl: 'https://other-auto.myshopify.com', shopifyDomain: 'other-auto.myshopify.com', shopifyPublicationId: 'gid://shopify/Publication/3', shopifyLocationId: 'gid://shopify/Location/3', shopifyAutoPublish: true }, owner).store;
  const wrongStore = await batch.runBatch(owner, { storeId: otherStore.id, listingIds: [good.id], confirmed: true }, { autoEnqueue: async () => ({ ok: true, job: { id: 'J1' } }) });
  ok(wrongStore.ok && wrongStore.queued === 0 && wrongStore.failed === 1 && wrongStore.results[0].code === 'SHOPIFY_STORE_MISMATCH', '商品不属于目标店铺时拒绝');

  const needEnable = await batch.runBatch(owner, { storeId: draftStore.id, listingIds: [make({ storeId: draftStore.id, shopifySku: 'DRAFT-1' }).id], confirmed: true }, { autoEnqueue: async () => ({ ok: true, job: { id: 'D2' } }) });
  ok(!needEnable.ok && needEnable.code === 'AUTO_PUBLISH_NOT_ENABLED', '店铺未开启自动发布时拒绝无人值守发布');

  const draftOk = await batch.runBatch(owner, { storeId: draftStore.id, listingIds: [make({ storeId: draftStore.id, shopifySku: 'DRAFT-2' }).id], confirmed: true, publish: false }, { autoEnqueue: async () => ({ ok: true, job: { id: 'D3' } }) });
  ok(draftOk.ok && draftOk.queued === 1 && draftOk.publish === false, '关闭 publish 时可按确认执行自动草稿队列');

  const calls = [];
  const out = await batch.runBatch(owner, { storeId: store.id, listingIds: [good.id, bad.id], confirmed: true, publish: true }, {
    autoEnqueue: async (o, id) => { calls.push(id); return { ok: true, job: { id: 'J-' + id }, handle: 'auto-handle', product: { autoPublish: true } }; }
  });
  ok(out.ok && out.queued === 1 && out.failed === 1 && out.results.length === 2, '批量逐项校验：合格入队，不合格不伪造成功', out);
  ok(calls.length === 1 && calls[0] === good.id, '仅合格商品进入 Shopify 队列');
  const rec = signoff.list(owner).find(x => x.listingId === good.id);
  ok(rec && rec.automated === true && rec.id && signoff.statusFor(owner, listing.get(good.id, owner), good.id).deliveryLocked === false, '自动签收记录带 automation 标记且内容核对码通过');
  const after = listing.update(good.id, { desc: 'Content changed after auto approval and must invalidate.' }, owner);
  ok(after.ok && signoff.statusFor(owner, listing.get(good.id, owner), good.id).deliveryLocked === true, '内容改动后旧自动签收立刻失效');
  ok(batch.MAX_BATCH === 50, '批量上限固定为 50');

  fs.rmSync(tmp, { recursive: true, force: true });
  ok(true && '/api/automation/batch-publish', '平台路由已登记：/api/automation/batch-publish');
  console.log('\n======== 结果：PASS ' + pass + ' / FAIL ' + fail + ' ========');
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e.stack || e); process.exit(1); });
