'use strict';

const assert = require('assert');
const { validateLogistics, toMetafields, fromShopifyLocation } = require('../agents/lib/logistics');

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

function valid(overrides) {
  return Object.assign({
    status: 'approved',
    sku: 'DORJEA-INC-001',
    origin: { countryCode: 'CN', region: 'Tibet', facility: 'Workshop A' },
    dispatch: { minDays: 2, maxDays: 5, cutoffLocalTime: '12:00', timezone: 'Asia/Shanghai' },
    package: { weightGrams: 250, lengthCm: 20, widthCm: 10, heightCm: 6 },
    shipping: { class: 'standard', requiresInsurance: false },
    customs: { hsCode: '330741', descriptionEn: 'Tibetan incense sticks', incoterm: 'DAP' },
    care: { storage: 'Store dry', ventilation: 'Use in a ventilated room', safety: 'Never leave incense unattended' },
    destinations: { allowedCountryCodes: ['US', 'CA'], restrictedCountryCodes: [] },
    deliveryGuarantee: false,
    evidence: { source: 'supplier_spec', verifiedAt: '2026-12-02T00:00:00.000Z', verifiedBy: 'finance-1' }
  }, overrides || {});
}

console.log('[A. Valid records]');
ok('approved logistics record is valid', () => {
  const r = validateLogistics(valid());
  assert.strictEqual(r.ok, true, r.errors.join('; '));
  assert.strictEqual(r.errors.length, 0);
});

ok('draft may omit approval-only fields with warnings', () => {
  const r = validateLogistics({
    status: 'draft', sku: 'DORJEA-INC-001',
    origin: { countryCode: 'CN' },
    dispatch: { minDays: 2, maxDays: 5 },
    package: { weightGrams: 250, lengthCm: 20, widthCm: 10, heightCm: 6 },
    shipping: { class: 'standard' },
    deliveryGuarantee: false
  });
  assert.strictEqual(r.ok, true, r.errors.join('; '));
  assert(r.warnings.some((x) => x.includes('customs.hsCode')));
  assert(r.warnings.some((x) => x.includes('evidence.source')));
});

console.log('[B. Required and numeric guards]');
ok('rejects missing SKU and invalid status', () => {
  const r = validateLogistics(valid({ sku: '', status: 'live' }));
  assert.strictEqual(r.ok, false);
  assert(r.errors.some((x) => x.includes('sku')));
  assert(r.errors.some((x) => x.includes('status')));
});

ok('rejects minDays greater than maxDays', () => {
  const r = validateLogistics(valid({ dispatch: { minDays: 6, maxDays: 3 } }));
  assert.strictEqual(r.ok, false);
  assert(r.errors.some((x) => x.includes('minDays must not exceed maxDays')));
});

ok('rejects zero weight and invalid dimensions', () => {
  const r = validateLogistics(valid({ package: { weightGrams: 0, lengthCm: 0, widthCm: 10, heightCm: 6 } }));
  assert.strictEqual(r.ok, false);
  assert(r.errors.some((x) => x.includes('weightGrams')));
  assert(r.errors.some((x) => x.includes('lengthCm')));
});

console.log('[C. No false promises]');
ok('requires deliveryGuarantee to be explicitly false', () => {
  const r = validateLogistics(valid({ deliveryGuarantee: true }));
  assert.strictEqual(r.ok, false);
  assert(r.errors.some((x) => x.includes('deliveryGuarantee')));
});

ok('rejects guarantee language in care or customs text', () => {
  const r = validateLogistics(valid({ care: { storage: 'Guaranteed delivery in 3 days', ventilation: 'Use in a ventilated room', safety: 'Never leave unattended' } }));
  assert.strictEqual(r.ok, false);
  assert(r.errors.some((x) => x.includes('DELIVERY_GUARANTEE_FORBIDDEN')));
});

ok('rejects gift/sample customs descriptions', () => {
  const r = validateLogistics(valid({ customs: { hsCode: '330741', descriptionEn: 'Gift sample incense', incoterm: 'DAP' } }));
  assert.strictEqual(r.ok, false);
  assert(r.errors.some((x) => x.includes('CUSTOMS_MISDECLARATION_FORBIDDEN')));
});

console.log('[D. Customs and approval completeness]');
ok('rejects invalid HS code and country code', () => {
  const r = validateLogistics(valid({ customs: { hsCode: 'ABC', descriptionEn: 'Incense', incoterm: 'DAP' }, destinations: { allowedCountryCodes: ['USA'] } }));
  assert.strictEqual(r.ok, false);
  assert(r.errors.some((x) => x.includes('hsCode')));
  assert(r.errors.some((x) => x.includes('allowedCountryCodes')));
});

ok('approved record cannot omit evidence, HS or care', () => {
  const r = validateLogistics(valid({ customs: {}, care: {}, evidence: {} }));
  assert.strictEqual(r.ok, false);
  assert(r.errors.some((x) => x.includes('customs.hsCode')));
  assert(r.errors.some((x) => x.includes('care.storage')));
  assert(r.errors.some((x) => x.includes('evidence.source')));
});

console.log('[E. Metafields and location mapping]');
ok('metafields include the delivery guarantee false flag', () => {
  const fields = toMetafields(valid());
  const guarantee = fields.find((f) => f.key === 'delivery_guarantee');
  assert(guarantee);
  assert.strictEqual(guarantee.type, 'boolean');
  assert.strictEqual(guarantee.value, false);
  assert(fields.some((f) => f.key === 'hs_code'));
});

ok('Shopify location maps to an origin candidate', () => {
  const origin = fromShopifyLocation({
    id: 'gid://shopify/Location/1', name: 'DORJEA Studio', isActive: true,
    address: { countryCode: 'TW', provinceCode: 'TPE', city: 'Taipei' }
  });
  assert.strictEqual(origin.countryCode, 'TW');
  assert.strictEqual(origin.region, 'TPE');
  assert.strictEqual(origin.facility, 'DORJEA Studio');
});

console.log('==========================================================');
console.log('Logistics fields: PASS ' + pass + ' / FAIL ' + fail);
if (fail) process.exitCode = 1;
