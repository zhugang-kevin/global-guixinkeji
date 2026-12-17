'use strict';
/* 3C 配件商品情报 V1：属性字典、Metafields 映射、兼容性引擎、筛选与对比。
   只根据商家已提供的事实输出结论；缺失属性返回 unknown，不编造参数或认证。 */

const ATTRIBUTE_DICTIONARY = {
  connectorFrom: { label: '输入端接口', type: 'enum', values: ['USB-A', 'USB-C', 'Lightning', 'Micro-USB', 'HDMI'] },
  connectorTo: { label: '输出端接口', type: 'enum', values: ['USB-A', 'USB-C', 'Lightning', 'Micro-USB', 'HDMI'] },
  powerW: { label: '最大充电功率', type: 'number', unit: 'W', min: 0, max: 500 },
  protocols: { label: '支持协议', type: 'multi_enum', values: ['PD 3.1', 'PD 3.0', 'PD 2.0', 'QC 4+', 'QC 3.0', 'USB4', 'Thunderbolt 4', 'PPS'] },
  dataRateGbps: { label: '最大数据速率', type: 'number', unit: 'Gbps', min: 0, max: 120 },
  videoResolution: { label: '视频输出', type: 'enum', values: ['none', '4K@60Hz', '8K@60Hz'] },
  lengthCm: { label: '线长', type: 'number', unit: 'cm', min: 1, max: 1000 },
  material: { label: '材质', type: 'string', max: 120 },
  shielding: { label: '屏蔽结构', type: 'string', max: 120 },
  eMarker: { label: 'E-Marker 芯片', type: 'boolean' },
  waterproofRating: { label: '防水等级', type: 'string', max: 40 },
  deviceTypes: { label: '适用设备类型', type: 'multi_enum', values: ['phone', 'tablet', 'laptop', 'handheld', 'monitor', 'dock', 'drive', 'audio'] },
  certifications: { label: '商家已提供的认证', type: 'multi_enum', values: ['USB-IF', 'CE', 'FCC', 'RoHS', 'REACH', 'UKCA', 'UN38.3'] }
};

const METAFIELDS = Object.keys(ATTRIBUTE_DICTIONARY).map((key) => {
  const def = ATTRIBUTE_DICTIONARY[key];
  const type = def.type === 'enum' || def.type === 'string' ? 'single_line_text_field'
    : def.type === 'multi_enum' ? 'list.single_line_text_field'
      : def.type === 'boolean' ? 'boolean'
        : (Number.isInteger(def.min) && Number.isInteger(def.max) ? 'number_integer' : 'number_decimal');
  return { namespace: 'c3_specs', key, label: def.label, type, unit: def.unit || '', validation: def };
});

const DEVICE_PROFILES = {
  phone: { connector: 'USB-C', typicalMinPowerW: 20, typicalMaxPowerW: 100, needsData: false, needsVideo: false },
  tablet: { connector: 'USB-C', typicalMinPowerW: 20, typicalMaxPowerW: 140, needsData: false, needsVideo: false },
  laptop: { connector: 'USB-C', typicalMinPowerW: 65, typicalMaxPowerW: 240, needsData: false, needsVideo: false },
  handheld: { connector: 'USB-C', typicalMinPowerW: 15, typicalMaxPowerW: 45, needsData: false, needsVideo: false },
  monitor: { connector: 'USB-C', typicalMinPowerW: 15, typicalMaxPowerW: 100, needsData: true, needsVideo: true, minDataRateGbps: 5, requiredVideo: '4K@60Hz' },
  dock: { connector: 'USB-C', typicalMinPowerW: 60, typicalMaxPowerW: 100, needsData: true, needsVideo: true, minDataRateGbps: 5, requiredVideo: '4K@60Hz' },
  drive: { connector: 'USB-C', typicalMinPowerW: 5, typicalMaxPowerW: 15, needsData: true, needsVideo: false, minDataRateGbps: 5 },
  audio: { connector: 'USB-C', typicalMinPowerW: 0, typicalMaxPowerW: 5, needsData: false, needsVideo: false }
};

function str(v) { return String(v == null ? '' : v).trim(); }
function num(v) { if (v === '' || v == null) return null; const n = Number(v); return Number.isFinite(n) ? n : null; }
function videoRank(v) { return v === '8K@60Hz' ? 2 : (v === '4K@60Hz' ? 1 : 0); }

function validateAttributes(input) {
  const src = input || {};
  const out = {};
  const errors = [];
  const warnings = [];
  for (const key of Object.keys(ATTRIBUTE_DICTIONARY)) {
    if (!Object.prototype.hasOwnProperty.call(src, key) || src[key] === '' || src[key] == null) continue;
    const def = ATTRIBUTE_DICTIONARY[key];
    const v = src[key];
    if (def.type === 'enum') {
      if (!def.values.includes(v)) errors.push({ field: key, msg: '取值不在允许范围：' + def.values.join(' / ') });
      else out[key] = v;
    } else if (def.type === 'multi_enum') {
      const arr = Array.isArray(v) ? v.map(String) : String(v).split(',').map(s => s.trim()).filter(Boolean);
      const bad = arr.filter(x => !def.values.includes(x));
      if (bad.length) errors.push({ field: key, msg: '包含不支持的取值：' + bad.join(', ') });
      else out[key] = Array.from(new Set(arr));
    } else if (def.type === 'number') {
      const n = num(v);
      if (n === null || n < def.min || n > def.max) errors.push({ field: key, msg: '必须是 ' + def.min + '–' + def.max + ' 的数字' });
      else out[key] = n;
    } else if (def.type === 'boolean') {
      if (typeof v !== 'boolean') errors.push({ field: key, msg: '必须是布尔值' });
      else out[key] = v;
    } else {
      const s = str(v);
      if (def.max && s.length > def.max) errors.push({ field: key, msg: '长度不能超过 ' + def.max });
      else out[key] = s;
    }
  }
  if (out.powerW !== undefined && out.powerW > 240 && !(Array.isArray(out.protocols) && out.protocols.includes('PD 3.1'))) {
    warnings.push('功率超过 240W 但未声明 PD 3.1，需商家提供测试依据');
  }
  if (out.eMarker === true && out.powerW !== undefined && out.powerW > 60 && !(Array.isArray(out.protocols) && out.protocols.some(p => /^(PD 3\.[01]|USB4)$/.test(p)))) {
    warnings.push('E-Marker 与高功率声明缺少协议依据');
  }
  return { ok: errors.length === 0, attributes: out, errors, warnings };
}

function normalizeProduct(input) {
  const p = input || {};
  const sku = str(p.sku);
  if (!sku) return { ok: false, code: 'SKU_REQUIRED', msg: '商品必须提供 SKU' };
  const checked = validateAttributes(p.attributes || p);
  if (!checked.ok) return { ok: false, code: 'ATTRIBUTES_INVALID', msg: '商品属性不符合 3C 属性字典', errors: checked.errors };
  return {
    ok: true,
    product: {
      sku, title: str(p.title || sku), price: p.price == null ? null : Number(p.price),
      currency: str(p.currency || 'USD') || 'USD', attributes: checked.attributes,
      missingEssential: ['connectorFrom', 'connectorTo'].filter(k => !checked.attributes[k]),
      warnings: checked.warnings
    }
  };
}

function compatibility(product, deviceType) {
  const p = product && product.product ? product.product : (product || {});
  const attrs = p.attributes || {};
  const deviceKey = str(deviceType).toLowerCase();
  const profile = DEVICE_PROFILES[deviceKey];
  if (!profile) return { ok: false, code: 'DEVICE_UNKNOWN', msg: '未知设备类型：' + deviceType, level: 'unknown', reasons: ['设备类型未在字典中定义'] };
  if (!attrs.connectorFrom || !attrs.connectorTo) {
    return { ok: true, deviceType: deviceKey, level: 'unknown', reasons: ['商品缺少接口属性，无法判断兼容性'], factsUsed: [] };
  }
  const reasons = [];
  const factsUsed = ['connectorFrom', 'connectorTo'];
  // 线材至少一端要能接设备；这里以输出端（connectorTo）作为设备端判断，另需说明连接方向。
  if (attrs.connectorTo !== profile.connector) {
    return { ok: true, deviceType: deviceKey, level: 'not_compatible', reasons: ['线材设备端接口为 ' + attrs.connectorTo + '，设备需要 ' + profile.connector], factsUsed };
  }
  let level = 'verified';
  if (profile.typicalMinPowerW > 0 && attrs.powerW === undefined) {
    level = 'unknown'; reasons.push('商品未提供最大功率，无法确认能否达到设备常用充电功率');
  } else if (profile.typicalMinPowerW > 0 && attrs.powerW < profile.typicalMinPowerW) {
    level = 'conditional'; reasons.push('线材最大 ' + attrs.powerW + 'W，低于该设备常见快充功率 ' + profile.typicalMinPowerW + 'W，可能只能慢充');
    factsUsed.push('powerW');
  } else if (attrs.powerW !== undefined) {
    reasons.push('线材最大功率 ' + attrs.powerW + 'W 覆盖该设备常见功率区间');
    factsUsed.push('powerW');
  }
  if (profile.needsData) {
    if (attrs.dataRateGbps === undefined) {
      level = level === 'verified' ? 'unknown' : level;
      reasons.push('商品未提供数据速率，无法确认数据/视频用途');
    } else {
      factsUsed.push('dataRateGbps');
      if (attrs.dataRateGbps < profile.minDataRateGbps) {
        return { ok: true, deviceType: deviceKey, level: 'not_compatible', reasons: reasons.concat(['数据速率 ' + attrs.dataRateGbps + 'Gbps 低于该用途所需 ' + profile.minDataRateGbps + 'Gbps']), factsUsed };
      }
      reasons.push('数据速率 ' + attrs.dataRateGbps + 'Gbps 满足该用途最低要求');
    }
  }
  if (profile.needsVideo) {
    if (attrs.videoResolution === undefined) {
      level = level === 'verified' ? 'unknown' : level;
      reasons.push('商品未提供视频输出能力，无法确认显示器/扩展坞视频用途');
    } else {
      factsUsed.push('videoResolution');
      if (videoRank(attrs.videoResolution) < videoRank(profile.requiredVideo)) {
        return { ok: true, deviceType: deviceKey, level: 'not_compatible', reasons: reasons.concat(['视频输出 ' + attrs.videoResolution + ' 低于该用途所需 ' + profile.requiredVideo]), factsUsed };
      }
      reasons.push('视频输出 ' + attrs.videoResolution + ' 满足该用途最低要求');
    }
  }
  return { ok: true, deviceType: deviceKey, level, reasons, factsUsed: Array.from(new Set(factsUsed)) };
}

function filterProducts(products, filters) {
  const list = Array.isArray(products) ? products : [];
  const f = filters || {};
  const parsed = {};
  if (f.connectorFrom) parsed.connectorFrom = str(f.connectorFrom);
  if (f.connectorTo) parsed.connectorTo = str(f.connectorTo);
  if (f.powerMinW != null && num(f.powerMinW) !== null) parsed.powerMinW = num(f.powerMinW);
  if (f.dataMinGbps != null && num(f.dataMinGbps) !== null) parsed.dataMinGbps = num(f.dataMinGbps);
  if (f.deviceType) parsed.deviceType = str(f.deviceType).toLowerCase();
  const invalid = Object.keys(parsed).filter(k => (k === 'connectorFrom' || k === 'connectorTo') && !ATTRIBUTE_DICTIONARY[k].values.includes(parsed[k]));
  if (invalid.length) return { ok: false, code: 'FILTER_INVALID', msg: '筛选条件取值不支持：' + invalid.join(', ') };
  const items = list.map((p) => p && p.product ? p.product : p).filter(Boolean).filter((p) => {
    const a = p.attributes || {};
    if (parsed.connectorFrom && a.connectorFrom !== parsed.connectorFrom) return false;
    if (parsed.connectorTo && a.connectorTo !== parsed.connectorTo) return false;
    if (parsed.powerMinW !== undefined && !(a.powerW !== undefined && a.powerW >= parsed.powerMinW)) return false;
    if (parsed.dataMinGbps !== undefined && !(a.dataRateGbps !== undefined && a.dataRateGbps >= parsed.dataMinGbps)) return false;
    if (parsed.deviceType && !['verified', 'conditional'].includes(compatibility(p, parsed.deviceType).level)) return false;
    return true;
  });
  return { ok: true, count: items.length, items, appliedFilters: parsed, note: '缺少对应属性的商品不会被当作满足条件。' };
}

function compareProducts(products, attrs) {
  const list = (Array.isArray(products) ? products : []).map(p => p && p.product ? p.product : p).filter(Boolean);
  const keys = (Array.isArray(attrs) && attrs.length ? attrs : Object.keys(ATTRIBUTE_DICTIONARY)).filter(k => ATTRIBUTE_DICTIONARY[k]);
  if (!list.length) return { ok: false, code: 'COMPARE_EMPTY', msg: '至少选择两个商品才能对比' };
  const rows = keys.map((key) => {
    const def = ATTRIBUTE_DICTIONARY[key];
    return {
      key, label: def.label, unit: def.unit || '',
      values: list.map((p) => {
        const a = p.attributes || {};
        return { sku: p.sku, value: a[key] === undefined ? null : a[key], missing: a[key] === undefined };
      })
    };
  });
  return {
    ok: true, skus: list.map(p => p.sku), rows,
    missingFacts: rows.flatMap(r => r.values.filter(v => v.missing).map(v => ({ sku: v.sku, key: r.key }))),
    note: '缺失属性显示为 null，不用推测值补齐。'
  };
}

function toShopifyMetafields(input) {
  const checked = validateAttributes(input || {});
  if (!checked.ok) return { ok: false, code: 'ATTRIBUTES_INVALID', errors: checked.errors };
  const attrs = checked.attributes;
  const out = [];
  for (const m of METAFIELDS) {
    if (attrs[m.key] === undefined) continue;
    const v = attrs[m.key];
    const value = Array.isArray(v) ? JSON.stringify(v) : (typeof v === 'boolean' ? (v ? 'true' : 'false') : String(v));
    out.push({ namespace: m.namespace, key: m.key, type: m.type, value });
  }
  return { ok: true, metafields: out };
}

module.exports = { ATTRIBUTE_DICTIONARY, METAFIELDS, DEVICE_PROFILES, validateAttributes, normalizeProduct, toShopifyMetafields, compatibility, filterProducts, compareProducts };
