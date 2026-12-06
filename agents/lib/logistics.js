'use strict';

const STATUSES = ['draft', 'reviewed', 'approved'];
const SHIPPING_CLASSES = ['standard', 'fragile', 'liquid', 'battery', 'magnetic', 'oversized'];
const INCOTERMS = ['DAP', 'DDP', 'FOB', 'EXW'];
const ISO2 = /^[A-Z]{2}$/;
const HS_CODE = /^\d{6,10}$/;
const FORBIDDEN_TEXT = [
  { code: 'DELIVERY_GUARANTEE_FORBIDDEN', pattern: /guarantee(?:d)?\s+(?:delivery|arrival)|保证(?:送达|到货)|承诺(?:送达|到货)|100%\s*(?:on[-\s]?time|delivery)/i },
  { code: 'CUSTOMS_MISDECLARATION_FORBIDDEN', pattern: /\b(?:gift|sample)\b|礼品|样品/i }
];

function fail(code, message) {
  const error = new Error(message);
  error.code = code;
  throw error;
}

function text(value) {
  return String(value == null ? '' : value).trim();
}

function integer(value) {
  return Number.isInteger(Number(value)) ? Number(value) : null;
}

function decimal(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function normalizeCountry(value) {
  return text(value).toUpperCase();
}

function normalizeTextArray(value) {
  if (!Array.isArray(value)) return [];
  return value.map(normalizeCountry).filter(Boolean);
}

function unique(values) {
  return Array.from(new Set(values));
}

function validateTextSafety(value, errors, field) {
  const s = text(value);
  for (const rule of FORBIDDEN_TEXT) {
    if (rule.pattern.test(s)) errors.push(field + ': ' + rule.code);
  }
}

function normalizeLogistics(input) {
  const i = input || {};
  const origin = i.origin || {};
  const dispatch = i.dispatch || {};
  const pkg = i.package || {};
  const customs = i.customs || {};
  const care = i.care || {};
  const destinations = i.destinations || {};
  const evidence = i.evidence || {};
  return {
    schema: 'dorjea.logistics.v1',
    status: text(i.status || 'draft').toLowerCase(),
    sku: text(i.sku),
    origin: {
      countryCode: normalizeCountry(origin.countryCode),
      region: text(origin.region),
      facility: text(origin.facility),
      locationId: text(origin.locationId)
    },
    dispatch: {
      minDays: integer(dispatch.minDays),
      maxDays: integer(dispatch.maxDays),
      cutoffLocalTime: text(dispatch.cutoffLocalTime),
      timezone: text(dispatch.timezone)
    },
    package: {
      weightGrams: integer(pkg.weightGrams),
      lengthCm: decimal(pkg.lengthCm),
      widthCm: decimal(pkg.widthCm),
      heightCm: decimal(pkg.heightCm)
    },
    shipping: {
      class: text(i.shipping && i.shipping.class).toLowerCase(),
      requiresInsurance: i.shipping && i.shipping.requiresInsurance === true
    },
    customs: {
      hsCode: text(customs.hsCode).replace(/\s+/g, ''),
      descriptionEn: text(customs.descriptionEn),
      incoterm: text(customs.incoterm).toUpperCase()
    },
    care: {
      storage: text(care.storage),
      ventilation: text(care.ventilation),
      safety: text(care.safety)
    },
    destinations: {
      allowedCountryCodes: unique(normalizeTextArray(destinations.allowedCountryCodes)),
      restrictedCountryCodes: unique(normalizeTextArray(destinations.restrictedCountryCodes))
    },
    deliveryGuarantee: i.deliveryGuarantee === false ? false : i.deliveryGuarantee,
    evidence: {
      source: text(evidence.source),
      verifiedAt: text(evidence.verifiedAt),
      verifiedBy: text(evidence.verifiedBy)
    }
  };
}

function validateLogistics(input, options) {
  const normalized = normalizeLogistics(input);
  const errors = [];
  const warnings = [];
  const requireApproved = normalized.status === 'approved' || (options && options.requireApproved === true);

  if (!STATUSES.includes(normalized.status)) errors.push('status: must be draft, reviewed or approved');
  if (!normalized.sku) errors.push('sku: required');
  if (!ISO2.test(normalized.origin.countryCode)) errors.push('origin.countryCode: ISO 3166-1 alpha-2 required');
  if (!normalized.origin.region) warnings.push('origin.region: missing');
  if (!normalized.origin.facility) warnings.push('origin.facility: missing');

  if (normalized.dispatch.minDays === null || normalized.dispatch.minDays < 0) errors.push('dispatch.minDays: non-negative integer required');
  if (normalized.dispatch.maxDays === null || normalized.dispatch.maxDays < 0) errors.push('dispatch.maxDays: non-negative integer required');
  if (normalized.dispatch.minDays !== null && normalized.dispatch.maxDays !== null && normalized.dispatch.minDays > normalized.dispatch.maxDays) errors.push('dispatch: minDays must not exceed maxDays');
  if (normalized.dispatch.maxDays !== null && normalized.dispatch.maxDays > 90) errors.push('dispatch.maxDays: must not exceed 90');
  if (!normalized.dispatch.cutoffLocalTime) warnings.push('dispatch.cutoffLocalTime: missing');
  if (!normalized.dispatch.timezone) warnings.push('dispatch.timezone: missing');

  if (normalized.package.weightGrams === null || normalized.package.weightGrams <= 0) errors.push('package.weightGrams: positive integer required');
  if (normalized.package.weightGrams !== null && normalized.package.weightGrams > 50000) errors.push('package.weightGrams: must not exceed 50000');
  for (const key of ['lengthCm', 'widthCm', 'heightCm']) {
    if (normalized.package[key] === null || normalized.package[key] <= 0) errors.push('package.' + key + ': positive number required');
    else if (normalized.package[key] > 200) errors.push('package.' + key + ': must not exceed 200');
  }

  if (!SHIPPING_CLASSES.includes(normalized.shipping.class)) errors.push('shipping.class: unsupported value');
  if (normalized.shipping.class === 'battery' && normalized.shipping.requiresInsurance !== true) warnings.push('shipping.requiresInsurance: battery goods should be insured');

  if (normalized.customs.hsCode && !HS_CODE.test(normalized.customs.hsCode)) errors.push('customs.hsCode: must be 6-10 digits');
  if (normalized.customs.descriptionEn) validateTextSafety(normalized.customs.descriptionEn, errors, 'customs.descriptionEn');
  if (normalized.customs.incoterm && !INCOTERMS.includes(normalized.customs.incoterm)) errors.push('customs.incoterm: unsupported value');

  validateTextSafety(normalized.care.storage, errors, 'care.storage');
  validateTextSafety(normalized.care.ventilation, errors, 'care.ventilation');
  validateTextSafety(normalized.care.safety, errors, 'care.safety');

  for (const code of normalized.destinations.allowedCountryCodes) if (!ISO2.test(code)) errors.push('destinations.allowedCountryCodes: invalid code ' + code);
  for (const code of normalized.destinations.restrictedCountryCodes) if (!ISO2.test(code)) errors.push('destinations.restrictedCountryCodes: invalid code ' + code);

  if (normalized.deliveryGuarantee !== false) errors.push('deliveryGuarantee: must be explicitly false');

  if (requireApproved) {
    if (!normalized.customs.hsCode) errors.push('customs.hsCode: required before approval');
    if (!normalized.customs.descriptionEn) errors.push('customs.descriptionEn: required before approval');
    if (!normalized.customs.incoterm) errors.push('customs.incoterm: required before approval');
    if (!normalized.care.storage) errors.push('care.storage: required before approval');
    if (!normalized.care.ventilation) errors.push('care.ventilation: required before approval');
    if (!normalized.care.safety) errors.push('care.safety: required before approval');
    if (!normalized.destinations.allowedCountryCodes.length) errors.push('destinations.allowedCountryCodes: at least one country required before approval');
    if (!normalized.evidence.source) errors.push('evidence.source: required before approval');
    if (!normalized.evidence.verifiedAt || !Number.isFinite(Date.parse(normalized.evidence.verifiedAt))) errors.push('evidence.verifiedAt: valid timestamp required before approval');
    if (!normalized.evidence.verifiedBy) errors.push('evidence.verifiedBy: required before approval');
  } else {
    if (!normalized.customs.hsCode) warnings.push('customs.hsCode: missing');
    if (!normalized.customs.descriptionEn) warnings.push('customs.descriptionEn: missing');
    if (!normalized.customs.incoterm) warnings.push('customs.incoterm: missing');
    if (!normalized.care.storage) warnings.push('care.storage: missing');
    if (!normalized.care.ventilation) warnings.push('care.ventilation: missing');
    if (!normalized.care.safety) warnings.push('care.safety: missing');
    if (!normalized.destinations.allowedCountryCodes.length) warnings.push('destinations.allowedCountryCodes: missing');
    if (!normalized.evidence.source) warnings.push('evidence.source: missing');
  }

  return { ok: errors.length === 0, errors, warnings, normalized };
}

function toMetafields(input) {
  const result = validateLogistics(input, { requireApproved: false });
  if (!result.ok) fail('LOGISTICS_INVALID', result.errors.join('; '));
  const n = result.normalized;
  const fields = [
    ['origin_country', 'single_line_text_field', n.origin.countryCode],
    ['origin_region', 'single_line_text_field', n.origin.region],
    ['origin_facility', 'single_line_text_field', n.origin.facility],
    ['dispatch_min_days', 'number_integer', n.dispatch.minDays],
    ['dispatch_max_days', 'number_integer', n.dispatch.maxDays],
    ['package_weight_grams', 'number_integer', n.package.weightGrams],
    ['shipping_class', 'single_line_text_field', n.shipping.class],
    ['requires_insurance', 'boolean', n.shipping.requiresInsurance],
    ['hs_code', 'single_line_text_field', n.customs.hsCode],
    ['incoterm', 'single_line_text_field', n.customs.incoterm],
    ['care_storage', 'multi_line_text_field', n.care.storage],
    ['care_ventilation', 'multi_line_text_field', n.care.ventilation],
    ['care_safety', 'multi_line_text_field', n.care.safety],
    ['allowed_countries', 'json', n.destinations.allowedCountryCodes],
    ['restricted_countries', 'json', n.destinations.restrictedCountryCodes],
    ['delivery_guarantee', 'boolean', false]
  ];
  return fields.filter(([, , value]) => value !== '' && value !== null && value !== undefined && !(Array.isArray(value) && value.length === 0))
    .map(([key, type, value]) => ({ namespace: 'dorjea.logistics', key, type, value }));
}

function fromShopifyLocation(location) {
  const l = location || {};
  const address = l.address || {};
  return {
    locationId: text(l.id),
    facility: text(l.name),
    countryCode: normalizeCountry(address.countryCode),
    region: text(address.provinceCode || address.province),
    city: text(address.city),
    active: l.isActive !== false
  };
}

module.exports = {
  STATUSES,
  SHIPPING_CLASSES,
  INCOTERMS,
  normalizeLogistics,
  validateLogistics,
  toMetafields,
  fromShopifyLocation
};
