'use strict';
const pi = require('./product-intelligence');
let pass = 0, fail = 0;
function ok(c, name, extra) { if (c) { pass++; console.log('  ✓ ' + name); } else { fail++; console.log('  ✗ ' + name + (extra !== undefined ? ' :: ' + JSON.stringify(extra).slice(0, 240) : '')); } }

console.log('\n== 3C Product Intelligence V1 ==\n');
ok(Object.keys(pi.ATTRIBUTE_DICTIONARY).length >= 12 && pi.METAFIELDS.every(m => m.namespace === 'c3_specs' && m.type), '属性字典与 Shopify Metafields 映射完整', pi.METAFIELDS.length);
ok(pi.validateAttributes({ connectorFrom: 'USB-A', connectorTo: 'USB-C', powerW: 240, protocols: ['PD 3.1'], dataRateGbps: 40, videoResolution: 'none', lengthCm: 120, eMarker: true }).ok === true, '合法属性通过校验');
ok(pi.validateAttributes({ connectorTo: 'USB-Z', powerW: 'fast', deviceTypes: ['phone', 'spaceship'] }).ok === false, '非法接口/功率/设备类型被拒绝');
ok(pi.validateAttributes({ connectorFrom: 'USB-C', connectorTo: 'USB-C', powerW: 300 }).warnings.some(w => /PD 3\.1/.test(w)), '超 240W 未声明 PD 3.1 给出警告');
ok(pi.normalizeProduct({ title: '无 SKU' }).ok === false, '缺少 SKU 被拒绝');

const cable240 = pi.normalizeProduct({ sku: 'C240', title: '240W C to C', price: 29, attributes: { connectorFrom: 'USB-C', connectorTo: 'USB-C', powerW: 240, protocols: ['PD 3.1', 'USB4'], dataRateGbps: 40, videoResolution: '8K@60Hz', lengthCm: 120, eMarker: true, deviceTypes: ['phone', 'laptop', 'monitor'] } });
const cableA = pi.normalizeProduct({ sku: 'A60', title: '60W A to C', price: 9, attributes: { connectorFrom: 'USB-A', connectorTo: 'USB-C', powerW: 60, protocols: ['PD 3.0', 'QC 3.0'], dataRateGbps: 0.48, videoResolution: 'none', lengthCm: 100, deviceTypes: ['phone'] } });
const cableUnknown = pi.normalizeProduct({ sku: 'U1', title: 'Unknown spec', attributes: { connectorFrom: 'USB-C', connectorTo: 'USB-C' } });
ok(cable240.ok && cableA.ok && cableUnknown.ok, '商品标准化成功');

const c1 = pi.compatibility(cable240, 'laptop');
ok(c1.level === 'verified' && c1.factsUsed.includes('powerW'), '240W USB-C 线兼容 USB-C 笔记本', c1);
const c2 = pi.compatibility(cable240, 'phone');
ok(c2.level === 'verified', '240W 线兼容手机', c2);
const c3 = pi.compatibility(cableA, 'handheld');
ok(c3.level === 'verified', '60W USB-A 转 USB-C 兼容掌机（设备端 USB-C）', c3);
const c4 = pi.compatibility(cableA, 'drive');
ok(c4.level === 'not_compatible' && /数据速率/.test(c4.reasons.join('；')), '仅 0.48Gbps 线不能用作高速移动硬盘线', c4);
const c5 = pi.compatibility(cable240, 'monitor');
ok(c5.level === 'verified' && c5.factsUsed.includes('videoResolution'), '支持 8K 的 USB4 线兼容显示器', c5);
const c6 = pi.compatibility(cableUnknown, 'laptop');
ok(c6.level === 'unknown' && !/verified/.test(c6.level), '缺少功率事实时返回 unknown 不冒充兼容', c6);
const c7 = pi.compatibility(cableA, 'spaceship');
ok(c7.ok === false && c7.level === 'unknown', '未知设备类型不猜测');
const usbAtoA = pi.normalizeProduct({ sku: 'AA', attributes: { connectorFrom: 'USB-A', connectorTo: 'USB-A', powerW: 15 } });
ok(pi.compatibility(usbAtoA, 'phone').level === 'not_compatible', '接口不匹配明确判定不兼容');

const f1 = pi.filterProducts([cable240, cableA, cableUnknown], { connectorFrom: 'USB-C', connectorTo: 'USB-C', powerMinW: 100 });
ok(f1.ok && f1.count === 1 && f1.items[0].sku === 'C240', '按接口与最低功率筛选', f1);
const f2 = pi.filterProducts([cable240, cableA, cableUnknown], { deviceType: 'drive' });
ok(f2.ok && f2.count === 1 && f2.items[0].sku === 'C240', '筛选不把缺属性商品当作满足设备兼容', f2);
ok(pi.filterProducts([], { connectorTo: 'USB-X' }).ok === false, '非法筛选条件被拒绝');

const cmp = pi.compareProducts([cable240, cableA], ['powerW', 'dataRateGbps', 'waterproofRating']);
ok(cmp.ok && cmp.rows[0].values[0].value === 240 && cmp.rows[1].values[1].value === 0.48, '对比返回真实属性值');
ok(cmp.missingFacts.some(x => x.key === 'waterproofRating' && x.sku === 'C240'), '对比缺失属性标记 missing 不补假值', cmp.missingFacts);
ok(pi.compareProducts([], ['powerW']).ok === false, '空对比请求被拒绝');

console.log('\n======== 结果：PASS ' + pass + ' / FAIL ' + fail + ' ========');
process.exit(fail ? 1 : 0);
