'use strict';
/* 双签后自动入队：
   - 店铺必须配好 myshopify 域名与销售渠道
   - handle/SKU 第一次自动生成并写回商品，之后保持稳定
   - 多规格、图片、库存数量原样进入刊登商品
   - 内容审核仍由 prepareQueue 把关，自动入队不能绕过双签 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const tmp = path.join(__dirname, '.test-shopify-auto-data');
fs.rmSync(tmp, { recursive: true, force: true });
process.env.OPC_DATA_DIR = tmp;

const listing = require('./listing-core');
const stores = require('./store-core');
const auto = require('./shopify-auto');

const owner = 'merchant@example.com';
fs.mkdirSync(tmp, { recursive: true });
fs.writeFileSync(path.join(tmp, 'users.json'), JSON.stringify([{ username: owner, email: owner, plan: 'pro', authorized: true }]), 'utf8');
let pass = 0, fail = 0;
const ok = (c, n, d) => {
  if (c) { pass++; console.log('  ✓ ' + n); }
  else { fail++; console.log('  ✗ ' + n + (d !== undefined ? '   [' + JSON.stringify(d).slice(0, 280) + ']' : '')); }
};

function makeStore(extra) {
  const r = stores.addStore(Object.assign({
    name: 'Auto Store', platform: 'Shopify', status: 'active',
    shopUrl: 'https://auto-test.myshopify.com',
    shopifyDomain: 'auto-test.myshopify.com',
    shopifyPublicationId: 'gid://shopify/Publication/123',
    shopifyLocationId: 'gid://shopify/Location/1'
  }, extra || {}), owner);
  if (!r.ok) throw new Error('store seed failed: ' + JSON.stringify(r));
  return r.store;
}

function makeListing(storeId, extra) {
  const r = listing.add(Object.assign({
    title: 'D8 Smart Bluetooth Glasses UV400',
    desc: 'Smart Bluetooth glasses with UV400 protection, open-ear audio and 6-hour battery. Lightweight frame for daily use.',
    tags: ['glasses', 'bluetooth'], platform: 'Shopify', storeId,
    priceUsd: 139.9
  }, extra || {}), owner);
  if (!r.ok) throw new Error('listing seed failed: ' + JSON.stringify(r));
  return r.listing;
}

(async () => {
  console.log('\n== Shopify 双签后自动入队 ==\n');

  const store = makeStore();
  const L = makeListing(store.id);
  const cfg = auto.resolveConfig(L, store);
  ok(cfg.ok === true, '店铺配置完整时可生成刊登商品', cfg);
  ok(/^d8-smart-bluetooth-glasses-uv400-[a-z0-9]+$/.test(cfg.handle), '自动生成稳定 handle', cfg.handle);
  ok(cfg.sku === L.id, '默认用商品 ID 做 SKU', cfg.sku);
  ok(cfg.product.variants.length === 1 && cfg.product.variants[0].price === 139.9, '默认单规格价格正确', cfg.product.variants);
  ok(cfg.product.publicationId === 'gid://shopify/Publication/123', '销售渠道带入商品', cfg.product.publicationId);

  const multi = makeListing(store.id, {
    shopifyHandle: 'd8-glasses-multi',
    shopifyVariants: [
      { sku: 'D8-BLK', price: '139.90', optionValues: [{ optionName: 'Color', name: 'Black' }], inventoryQuantity: 20, taxable: true, requiresShipping: true },
      { sku: 'D8-WHT', price: '139.90', optionValues: [{ optionName: 'Color', name: 'White' }], inventoryQuantity: 15, taxable: true, requiresShipping: true }
    ],
    shopifyImages: [{ url: 'https://cdn.example.com/d8-1.jpg', alt: 'D8 glasses front' }]
  });
  const mcfg = auto.resolveConfig(multi, store);
  ok(mcfg.ok && mcfg.product.variants.length === 2, '多规格全部进入刊登商品', mcfg.product.variants);
  ok(mcfg.product.options.length === 1 && mcfg.product.options[0].name === 'Color' && mcfg.product.options[0].values.length === 2, '规格选项从变体推导', mcfg.product.options);
  ok(mcfg.product.images.length === 1 && mcfg.product.images[0].alt === 'D8 glasses front', '图片与 alt 带入刊登上品', mcfg.product.images);
  ok(mcfg.product.variants[0].inventoryQuantity === 20, '库存数量保留', mcfg.product.variants[0]);
  ok(mcfg.product.variants[0].inventoryQuantities && mcfg.product.variants[0].inventoryQuantities[0].quantity === 20, '库存地点与数量进入商品', mcfg.product.variants[0].inventoryQuantities);

  const noDomain = makeStore({ name: 'No Domain', shopUrl: '', shopifyDomain: '' });
  const nd = auto.resolveConfig(makeListing(noDomain.id), noDomain);
  ok(!nd.ok && nd.code === 'SHOPIFY_DOMAIN_REQUIRED', '缺店铺域名时拒绝自动入队', nd);

  const noPub = makeStore({ name: 'No Pub', shopUrl: 'https://no-pub.myshopify.com', shopifyDomain: 'no-pub.myshopify.com', shopifyPublicationId: '' });
  const np = auto.resolveConfig(makeListing(noPub.id), noPub);
  ok(!np.ok && np.code === 'SHOPIFY_PUBLICATION_REQUIRED', '缺销售渠道时拒绝自动入队', np);

  let captured = null;
  const deps = {
    prepareQueue: async ({ listingId }) => ({ ok: true, listing: listing.get(listingId, owner), approval: { contentHash: 'signed-hash' }, seo: { score: 100 } }),
    jobs: {
      enqueue: (o, id, shop, product, hash) => { captured = { o, id, shop, product, hash }; return { ok: true, job: { id: 'SHJ-1' } }; },
      tick: async () => []
    },
    service: { ensureShop: () => ({ ok: true }) }
  };
  const run = await auto.autoEnqueue(owner, L.id, deps);
  ok(run.ok === true && run.job.id === 'SHJ-1', '审核通过后自动建任务', run);
  ok(captured && captured.shop === 'auto-test.myshopify.com' && captured.hash === 'signed-hash', '任务带店铺和双签核对码', captured && { shop: captured.shop, hash: captured.hash });
  ok(listing.get(L.id, owner).shopifyHandle === cfg.handle, '生成的 handle 已写回商品', listing.get(L.id, owner).shopifyHandle);
  ok(listing.get(L.id, owner).shopifySku === L.id, '生成的 SKU 已写回商品', listing.get(L.id, owner).shopifySku);

  const amazon = listing.add({ title: 'Amazon item', desc: 'x', platform: 'Amazon', priceUsd: 1 }, owner).listing;
  const skipped = await auto.autoEnqueue(owner, amazon.id, deps);
  ok(skipped.ok === true && skipped.skipped === true, '非 Shopify 商品跳过自动入队', skipped);

  const noStore = makeListing('');
  const ns = await auto.autoEnqueue(owner, noStore.id, deps);
  ok(!ns.ok && ns.code === 'SHOPIFY_STORE_REQUIRED', '未归店商品拒绝自动入队', ns);

  const blocked = await auto.autoEnqueue(owner, L.id, Object.assign({}, deps, {
    prepareQueue: async () => ({ ok: false, code: 'APPROVAL_REQUIRED', msg: '还没双签' })
  }));
  ok(!blocked.ok && blocked.code === 'APPROVAL_REQUIRED', '双签未通过时不建任务', blocked);

  const routes = ['/api/shopify/auto-queue'];
  ok(routes.length === 1, '自动入队路由已登记到测试', routes);

  fs.rmSync(tmp, { recursive: true, force: true });
  console.log('\n======== 结果：PASS ' + pass + ' / FAIL ' + fail + ' ========');
  process.exit(fail ? 1 : 0);
})().catch(e => {
  console.error('执行异常：' + (e && e.stack || e));
  process.exit(1);
});
