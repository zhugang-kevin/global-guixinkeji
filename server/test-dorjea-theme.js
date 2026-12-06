'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { createSandbox } = require('./mini-dom');

const themeRoot = path.join(__dirname, '..', 'dorjea-theme');
const source = fs.readFileSync(path.join(themeRoot, 'sections', 'main-product.liquid'), 'utf8');
const script = fs.readFileSync(path.join(themeRoot, 'assets', 'theme.js'), 'utf8');
let pass = 0;
let fail = 0;

function test(name, fn) {
  try {
    fn();
    pass += 1;
    console.log('  PASS ' + name);
  } catch (error) {
    fail += 1;
    console.error('  FAIL ' + name + ': ' + error.message);
  }
}

const variants = [
  {
    id: 101,
    options: ['Black', 'Small'],
    available: true,
    price: '$59.00',
    compare_at_price: '$79.00',
    sku: '',
    featured_media_id: 201,
    url: '/products/glasses?variant=101'
  },
  {
    id: 102,
    options: ['Black', 'Large'],
    available: false,
    price: '$62.00',
    compare_at_price: null,
    sku: 'D8-BLK-L',
    featured_media_id: 202,
    url: '/products/glasses?variant=102'
  },
  {
    id: 103,
    options: ['Tortoise', 'Small'],
    available: true,
    price: '$64.00',
    compare_at_price: '$84.00',
    sku: 'D8-TOR-S',
    featured_media_id: 203,
    url: '/products/glasses?variant=103'
  }
];

function fixture() {
  return `<!doctype html><html><body>
    <section class="product-page" data-product
      data-unavailable-label="Unavailable" data-sold-out-label="Sold out"
      data-add-label="Add to cart" data-in-stock-label="In stock" data-out-of-stock-label="Out of stock">
      <div class="product-page__media">
        <div class="product-page__media-item is-active" data-media-id="201"></div>
        <div class="product-page__media-item" data-media-id="202"></div>
        <div class="product-page__media-item" data-media-id="203"></div>
        <button class="product-page__thumb is-active" data-media-thumb="201"></button>
        <button class="product-page__thumb" data-media-thumb="202"></button>
        <button class="product-page__thumb" data-media-thumb="203"></button>
      </div>
      <div class="product-page__price">
        <div class="price price--sale" data-price-wrap>
          <span data-price>$59.00</span><s data-compare-price hidden>$79.00</s>
        </div>
      </div>
      <form class="product-form">
        <input data-variant-id value="101">
        <select data-option-position="0"><option value="Black" selected>Black</option><option value="Tortoise">Tortoise</option></select>
        <select data-option-position="1"><option value="Small" selected>Small</option><option value="Large">Large</option></select>
        <div class="quantity">
          <button data-qty-minus></button><input data-qty-input type="number" min="1" max="5" value="1"><button data-qty-plus></button>
        </div>
        <button data-add-to-cart><span data-add-to-cart-text>Add to cart</span></button>
        <div data-dynamic-checkout><button data-payment-button>Buy now</button></div>
        <p data-stock>In stock</p>
        <p data-sku data-sku-label="Product code"></p>
      </form>
      <script type="application/json" data-product-variants>${JSON.stringify(variants)}</script>
    </section>
  </body></html>`;
}

function setup(html) {
  const sandbox = createSandbox();
  const resizeListeners = [];
  const history = [];
  sandbox.addEventListener = (type, fn) => { if (type === 'resize') resizeListeners.push(fn); };
  sandbox.requestAnimationFrame = fn => fn();
  sandbox.history = { replaceState: (state, title, url) => history.push(url) };
  sandbox.Event = function Event(type) { this.type = type; };
  sandbox.document.body.innerHTML = html || fixture();
  for (const select of sandbox.document.querySelectorAll('[data-option-position]')) {
    const selected = Array.from(select.querySelectorAll('option')).find(option => option.hasAttribute('selected'));
    select.value = selected ? selected.value : select.querySelector('option').value;
  }
  vm.runInNewContext(script, sandbox, { filename: 'theme.js' });
  return { document: sandbox.document, history, resizeListeners };
}

function select(root, position, value) {
  const node = root.querySelector('[data-option-position="' + position + '"]');
  node.value = value;
  for (const listener of node._listeners.change || []) listener({ type: 'change' });
}

test('variant data is scoped inside the product root consumed by theme.js', () => {
  const productStart = source.indexOf('data-product');
  const variantNode = source.indexOf('data-product-variants');
  const productEnd = source.indexOf('</section>', productStart);
  assert.ok(productStart >= 0 && variantNode > productStart && variantNode < productEnd,
    'data-product-variants must appear before the product section closes');
});

test('product behavior initializes variant listeners from embedded JSON', () => {
  const { document } = setup();
  const root = document.querySelector('[data-product]');
  const dataNode = root.querySelector('[data-product-variants]');
  assert.ok(dataNode, 'variant data node must be inside the product root');
  assert.strictEqual(JSON.parse(dataNode.textContent).length, variants.length);
  assert.strictEqual(root.querySelectorAll('[data-option-position]').length, 2);
  for (const select of root.querySelectorAll('[data-option-position]')) {
    assert.strictEqual((select._listeners.change || []).length, 1,
      'each option select must have exactly one variant update listener');
  }
});

test('the Liquid product provides an explicit translatable SKU label', () => {
  assert.ok(source.includes('data-sku-label="{{ \'products.product.sku\' | t }}"'),
    'the SKU node must provide its label even when the initial variant has no SKU');
});

test('changing options updates variant id, sale price, stock, sku, media, and URL', () => {
  const { document, history } = setup();
  const root = document.querySelector('[data-product]');
  select(root, 0, 'Tortoise');
  assert.strictEqual(root.querySelector('[data-variant-id]').value, 103);
  assert.strictEqual(root.querySelector('[data-price]').textContent, '$64.00');
  assert.strictEqual(root.querySelector('[data-compare-price]').textContent, '$84.00');
  assert.strictEqual(root.querySelector('[data-compare-price]').hidden, false);
  assert.strictEqual(root.querySelector('[data-add-to-cart]').disabled, false);
  assert.strictEqual(root.querySelector('[data-stock]').textContent, 'In stock');
  assert.strictEqual(root.querySelector('[data-sku]').textContent, 'Product code: D8-TOR-S');
  assert.strictEqual(root.querySelector('[data-media-id="203"]').classList.contains('is-active'), true);
  assert.strictEqual(root.querySelector('[data-media-thumb="203"]').classList.contains('is-active'), true);
  assert.strictEqual(history[history.length - 1], '/products/glasses?variant=103');
});

test('a variant with an empty initial SKU keeps the configured SKU label', () => {
  const { document } = setup();
  const root = document.querySelector('[data-product]');
  select(root, 1, 'Large');
  select(root, 0, 'Tortoise');
  select(root, 1, 'Small');
  assert.strictEqual(root.querySelector('[data-sku]').textContent, 'Product code: D8-TOR-S');
});

test('sold-out variant disables purchase and clears compare-at price', () => {
  const { document } = setup();
  const root = document.querySelector('[data-product]');
  select(root, 1, 'Large');
  assert.strictEqual(root.querySelector('[data-variant-id]').value, 102);
  assert.strictEqual(root.querySelector('[data-price]').textContent, '$62.00');
  assert.strictEqual(root.querySelector('[data-compare-price]').hidden, true);
  assert.strictEqual(root.querySelector('[data-price-wrap]').classList.contains('price--sale'), false);
  assert.strictEqual(root.querySelector('[data-add-to-cart]').disabled, true);
  assert.strictEqual(root.querySelector('[data-add-to-cart-text]').textContent, 'Sold out');
  assert.strictEqual(root.querySelector('[data-dynamic-checkout]').hidden, true);
  assert.strictEqual(root.querySelector('[data-stock]').textContent, 'Out of stock');
  assert.strictEqual(root.querySelector('[data-sku]').textContent, 'Product code: D8-BLK-L');
});

test('an unavailable option combination disables purchase without stale SKU', () => {
  const { document } = setup();
  const root = document.querySelector('[data-product]');
  select(root, 0, 'Tortoise');
  select(root, 1, 'Large');
  assert.strictEqual(root.querySelector('[data-add-to-cart]').disabled, true);
  assert.strictEqual(root.querySelector('[data-add-to-cart-text]').textContent, 'Unavailable');
  assert.strictEqual(root.querySelector('[data-variant-id]').value, '');
  assert.strictEqual(root.querySelector('[data-sku]').textContent, '');
  assert.strictEqual(root.querySelector('[data-dynamic-checkout]').hidden, true);
});

test('dynamic checkout follows variant availability', () => {
  const { document } = setup();
  const root = document.querySelector('[data-product]');
  const checkout = root.querySelector('[data-dynamic-checkout]');
  assert.strictEqual(checkout.hidden, false);
  select(root, 1, 'Large');
  assert.strictEqual(checkout.hidden, true);
  select(root, 1, 'Small');
  assert.strictEqual(checkout.hidden, false);
});

test('quantity controls respect minimum and maximum', () => {
  const { document } = setup();
  const root = document.querySelector('[data-product]');
  const input = root.querySelector('[data-qty-input]');
  root.querySelector('[data-qty-minus]').click();
  assert.strictEqual(input.value, 1);
  for (let i = 0; i < 10; i += 1) root.querySelector('[data-qty-plus]').click();
  assert.strictEqual(input.value, 5);
});

console.log('DORJEA theme behavior: PASS ' + pass + ' / FAIL ' + fail);
if (fail) process.exitCode = 1;
