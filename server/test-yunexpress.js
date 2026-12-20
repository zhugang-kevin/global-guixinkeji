// ============================================================
// test-yunexpress.js — 云途物流开放平台（OpenAPI）全链路验证
// ------------------------------------------------------------
// 依据官方公开文档：
//   https://open.yunexpress.cn/openApi/doc（接口字典 / 公共文档 / 接口详情）
// 覆盖：环境地址、token 认证、date+sign 签名、官方 schema 校验、凭证加密库、
//       物流产品/试算/下单/详情/面单/撤销/轨迹/订阅/取消订阅/订阅查询、
//       错误映射、令牌过期刷新一次、多租户隔离、本地运单同步、HTTP 全链路。
// ============================================================
'use strict';
require('./test-setup');
process.env.SSO_SECRET = process.env.SSO_SECRET || 'yunexpress-test-sso';
process.env.OPC_DATA_KEY = process.env.OPC_DATA_KEY || 'yunexpress-test-data-key';
const { dataDir: DATA } = require('./test-isolate');
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

let pass = 0, fail = 0;
function ok(cond, msg, extra) {
  if (cond) { pass++; console.log('  ✅ ' + msg); }
  else { fail++; console.log('  ❌ ' + msg + (extra === undefined ? '' : ' → ' + JSON.stringify(extra))); }
}
function section(t) { console.log('\n[' + t + ']'); }
const NOW = Date.now();

function request(port, method, p, body, token) {
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? null : Buffer.from(JSON.stringify(body), 'utf8');
    const headers = {};
    if (payload) { headers['Content-Type'] = 'application/json'; headers['Content-Length'] = payload.length; }
    if (token) headers.Authorization = 'Bearer ' + token;
    const r = http.request({ host: '127.0.0.1', port, path: p, method, headers }, res => {
      let buf = '';
      res.setEncoding('utf8');
      res.on('data', c => buf += c);
      res.on('end', () => {
        let j = null; try { j = JSON.parse(buf); } catch (e) { j = { _raw: buf }; }
        resolve({ status: res.statusCode, body: j, raw: buf });
      });
    });
    r.on('error', reject);
    if (payload) r.write(payload);
    r.end();
  });
}

function makeStub(api) {
  return new Promise(resolve => {
    const ACCOUNTS = {
      'APP-SBX': { appSecret: 'SECRET-SBX', sourceKey: 'SRC-SHARED' },
      'APP-PROD': { appSecret: 'SECRET-PROD', sourceKey: 'SRC-SHARED' },
      'APP-OTHER': { appSecret: 'SECRET-OTHER', sourceKey: 'SRC-OTHER' },
      'HTTP-APP-1': { appSecret: 'HTTP-SECRET-1', sourceKey: 'HTTP-SRC-1' }
    };
    const state = {
      tokenRequests: [], requests: [], gatewayBad: 0, tokenSeq: 0, waybillSeq: 0,
      tokens: new Map(), orders: {}, aliases: {}, waybills: {},
      trackStatus: {}, expireNextToken: false
    };
    const json = (res, status, obj) => { res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' }); res.end(typeof obj === 'string' ? obj : JSON.stringify(obj)); };
    const credits = (token) => state.tokens.get(token);
    const findOrder = (on) => state.orders[on] || state.orders[state.aliases[on]] || null;
    const server = http.createServer((req, res) => {
      let raw = '';
      req.on('data', c => raw += c);
      req.on('end', () => {
        const url = req.url;
        if (url === api.PATHS.token && req.method === 'POST') {
          let body = {}; try { body = JSON.parse(raw || '{}'); } catch (e) { body = null; }
          state.tokenRequests.push(body || {});
          if (!body) return json(res, 400, { code: '0400', message: 'bad body' });
          if (body.appId === 'APP-BAD') return json(res, 401, { code: '0200412002', message: 'appId or secret error' });
          if (body.appId === 'APP-RATE') return json(res, 429, { code: '0200429001', message: 'too many requests' });
          if (body.appId === 'APP-DOWN') return json(res, 503, { code: '0200503000', message: 'upstream unavailable' });
          if (body.appId === 'APP-BADJSON') return json(res, 200, 'not-json');
          if (body.appId === 'APP-EMPTY') return json(res, 200, { expiresIn: 7200 });
          if (body.appId === 'APP-NET') { try { req.socket.destroy(); } catch (e) {} return; }
          const acc = ACCOUNTS[body.appId];
          if (!acc || body.grantType !== 'client_credentials' || body.appSecret !== acc.appSecret || body.sourceKey !== acc.sourceKey) {
            return json(res, 401, { code: '0200412002', message: 'appId or secret error' });
          }
          state.tokenSeq++;
          const tk = 'TK-' + body.appId + '-' + state.tokenSeq;
          state.tokens.set(tk, { appId: body.appId, appSecret: acc.appSecret });
          return json(res, 200, { accessToken: tk, expiresIn: 7200 });
        }
        const now = Date.now();
        const pathOnly = url.split('?')[0];
        const rec = { method: req.method, url, path: pathOnly, raw, headers: req.headers };
        state.requests.push(rec);
        const tokenHeader = req.headers.token;
        const cred = credits(tokenHeader);
        if (!cred) return json(res, 401, { code: '0200401001', message: 'missing or unknown token' });
        if (state.expireNextToken) {
          state.expireNextToken = false;
          state.tokens.delete(tokenHeader);
          return json(res, 401, { code: '0200401002', message: 'token expired' });
        }
        const date = String(req.headers.date || '');
        if (!/^\d{13}$/.test(date) || Math.abs(Number(date) - now) > 300000) { state.gatewayBad++; return json(res, 401, { code: '0200401102', message: 'date invalid' }); }
        const expected = api.signRequest(cred.appSecret, date, req.method, url, req.method === 'GET' ? '' : raw);
        if (String(req.headers.sign || '') !== expected) { state.gatewayBad++; return json(res, 401, { code: '0200401102', message: 'sign invalid' }); }
        if (!/application\/json/i.test(String(req.headers['content-type'] || '')) || req.headers['accept-language'] !== 'zh-CN') { state.gatewayBad++; return json(res, 400, { code: '0200400000', message: 'bad headers' }); }
        const qs = new URL(url, 'http://127.0.0.1').searchParams;
        let body = null; if (req.method === 'POST') { try { body = JSON.parse(raw || '{}'); } catch (e) { body = {}; } }
        rec.body = body;

        if (pathOnly === api.PATHS.products && req.method === 'GET') {
          const list = [{ product_code: 'THPHR', product_name: '云途全球专线挂号（特惠带电）' }, { product_code: 'S1002', product_name: '云途标准专线' }];
          const cc = qs.get('country_code');
          return json(res, 200, { success: true, t: Math.floor(now / 1000), detail: cc === 'US' ? list : list });
        }
        if (pathOnly === api.PATHS.priceTrial && req.method === 'GET') {
          return json(res, 200, {
            success: true, t: Math.floor(now / 1000),
            result: [
              { product_code: 'THPHR', product_name: '云途全球专线挂号（特惠带电）', fee_name: '运费', calculate_amount: 12.34, currency: 'CNY', interval_day: '7-12', price_name: '协议价', price_type: 'AG', convert_currency: 'USD', rate: 0.14, convert_amount: 1.73 },
              { product_code: 'S1002', product_name: '云途标准专线', fee_name: '运费', calculate_amount: 18.5, currency: 'CNY', interval_day: '5-9' }
            ]
          });
        }
        if (pathOnly === api.PATHS.orderCreate && req.method === 'POST') {
          const pc = String(body.product_code || '');
          if (pc === 'ERR_BIZ') return json(res, 400, { success: false, code: '101001', message: 'Device not config' });
          if (pc === 'ERR_RA') return json(res, 429, { code: '0200429001', message: 'too many requests' });
          if (pc === 'ERR_5XX') return json(res, 503, { code: '0200503000', message: 'upstream unavailable' });
          if (pc === 'ERR_AUTH') return json(res, 401, { code: '0200401102', message: 'sign invalid' });
          if (pc === 'ERR_PERM') return json(res, 403, { code: '0200403101', message: 'forbidden' });
          if (pc === 'ERR_BADJSON') return json(res, 200, 'not-json');
          if (pc === 'ERR_NET') { try { req.socket.destroy(); } catch (e) {} return; }
          const key = String(body.customer_order_number || '') || ('AUTO-' + (Object.keys(state.waybills).length + 1));
          let waybill = state.waybills[key];
          if (!waybill) {
            state.waybillSeq++;
            waybill = 'YT900000000000' + String(state.waybillSeq).padStart(4, '0');
            state.waybills[key] = waybill;
            state.orders[waybill] = {
              waybill_number: waybill, customer_order_number: key, product_code: pc,
              tracking_number: 'LM' + String(100000000 + state.waybillSeq) + 'US', status: '已出库'
            };
            state.orders[key] = state.orders[waybill];
            if (body.order_numbers && body.order_numbers.waybill_number) state.aliases[body.order_numbers.waybill_number] = waybill;
          }
          const o = state.orders[waybill];
          state.aliases[o.tracking_number] = waybill;
          state.aliases[key] = waybill;
          return json(res, 200, {
            success: true, t: Math.floor(now / 1000), request_id: 'REQ-' + state.waybillSeq,
            result: { customer_order_number: key, track_type: 'Y', waybill_number: o.waybill_number, tracking_number: o.tracking_number, bar_codes: 'BAR-' + state.waybillSeq, remote_area: 'N' }
          });
        }
        if (pathOnly === api.PATHS.orderInfo && req.method === 'GET') {
          const on = qs.get('order_number') || '';
          const o = findOrder(on);
          if (!o) return json(res, 200, { success: false, code: '107001', message: 'order not found' });
          return json(res, 200, { success: true, t: Math.floor(now / 1000), result: Object.assign({ pieces: 1, weight_unit: 'KG', size_unit: 'CM', chargeWeight: 0.55 }, o) });
        }
        if (pathOnly === api.PATHS.label && req.method === 'GET') {
          const on = qs.get('order_number') || '';
          return json(res, 200, { success: true, t: Math.floor(now / 1000), result: { order_number: on, url: 'https://label.example.test/' + encodeURIComponent(on) + '.pdf', label_type: 'PDF', label_string: '' } });
        }
        if (pathOnly === api.PATHS.cancel && req.method === 'POST') {
          const wn = String(body.waybill_number || '');
          const o = findOrder(wn) || state.orders[wn];
          if (o) { o.status = 'CANCELLED'; state.cancelled = Object.assign({}, state.cancelled || {}, { [wn]: true }); }
          return json(res, 200, { success: true, t: Math.floor(now / 1000), result: null });
        }
        if ((pathOnly === api.PATHS.trackInfo || pathOnly === api.PATHS.trackAll) && req.method === 'GET') {
          const on = qs.get('order_number') || '';
          const o = findOrder(on);
          const status = state.trackStatus[on] || state.trackStatus[o && o.waybill_number] || 'T';
          const wb = o ? o.waybill_number : on;
          const lmid = o ? o.tracking_number : '';
          const events = status === 'D'
            ? [
              { process_time: '2026-12-18T10:00:00.000Z', process_content: 'Shipment information received', process_country: 'CN', process_province: '', process_city: 'Shenzhen', process_location: 'Shenzhen, CN', track_node_code: 'PRE_INFO', track_node_description: '信息接收', node_labels: [{ label_code: 'X', label_name: '预报', label_name_en: 'Info' }] },
              { process_time: '2026-12-19T12:00:00.000Z', process_content: 'Delivered', process_country: 'US', process_province: 'CA', process_city: 'Los Angeles', process_location: 'Los Angeles, CA', track_node_code: 'DELIVERED', track_node_description: '已签收' }
            ]
            : [
              { process_time: '2026-12-18T10:00:00.000Z', process_content: 'Shipment information received', process_country: 'CN', process_province: '', process_city: 'Shenzhen', process_location: 'Shenzhen, CN', track_node_code: 'PRE_INFO', track_node_description: '信息接收' },
              { process_time: '2026-12-18T18:00:00.000Z', process_content: 'Departed origin facility', process_country: 'CN', process_province: '', process_city: 'Shenzhen', process_location: 'Shenzhen, CN', track_node_code: 'IN_TRANSIT', track_node_description: '运输中' }
            ];
          const info = {
            waybill_number: wb, tracking_number: lmid, customer_order_number: o ? o.customer_order_number : on,
            product_code: 'THPHR', product_name: '云途全球专线挂号（特惠带电）', last_mile_name: 'USPS', last_mile_site: 'https://www.usps.com',
            actual_weight: 0.55, track_events: events
          };
          if (pathOnly === api.PATHS.trackAll) return json(res, 200, { success: true, t: Math.floor(now / 1000), result: { order_number: on, package_status: status, track_Info: info } });
          return json(res, 200, { success: true, t: Math.floor(now / 1000), result: { order_number: on, package_status: status, track_Info: info } });
        }
        if (pathOnly === api.PATHS.subscribeOrder && req.method === 'POST') {
          const fails = (body.waybill_numbers || []).filter(x => /FAIL$/.test(x));
          return json(res, 200, { success: true, t: Math.floor(now / 1000), result: { fail_waybill_numbers: fails } });
        }
        if (pathOnly === api.PATHS.unsubscribeOrder && req.method === 'POST') {
          const fails = (body.waybill_numbers || []).filter(x => /FAIL$/.test(x));
          return json(res, 200, { success: true, t: Math.floor(now / 1000), result: { fail_waybill_numbers: fails } });
        }
        if (pathOnly === api.PATHS.getSubscribeOrder && req.method === 'GET') {
          const ids = String(qs.get('waybill_numbers') || '').split(',').filter(Boolean);
          return json(res, 200, { success: true, t: Math.floor(now / 1000), result: { order_subscribe_info: ids.map(w => ({ waybill_number: w, customer_order_id: 'SHOP-1', tracking_number: 'LM1', subscribe_type: 'F', query_type: ['Y'], subscribe_time: '2026-12-20T00:00:00.000Z' })) } });
        }
        if (pathOnly === api.PATHS.subscribeShipping && req.method === 'POST') {
          const fails = (body.subscribe_products || []).filter(x => /FAIL$/.test(x.product_code)).map(x => x.product_code);
          return json(res, 200, { success: true, t: Math.floor(now / 1000), result: { fail_product_codes: fails } });
        }
        if (pathOnly === api.PATHS.unsubscribeShipping && req.method === 'POST') {
          const fails = (body.subscribe_products || []).filter(x => /FAIL$/.test(x.product_code)).map(x => x.product_code);
          return json(res, 200, { success: true, t: Math.floor(now / 1000), result: { fail_product_codes: fails } });
        }
        if (pathOnly === api.PATHS.getSubscribeShipping && req.method === 'GET') {
          const pc = qs.get('product_code') || '';
          return json(res, 200, { success: true, t: Math.floor(now / 1000), result: { product_subscribe_info: [{ product_code: pc, country_codes: ['US'], subscribe_type: 'N', query_type: ['Y'], subscribe_time: '2026-12-20T00:00:00.000Z' }] } });
        }
        return json(res, 404, { code: '0200404000', message: 'not found' });
      });
    });
    server.listen(0, '127.0.0.1', () => resolve({ state, port: server.address().port, server }));
  });
}

async function main() {
  let api, vault, stub, platform, server, PORT, SA, TOK1, TOK2;
  const saved = { YUNEXPRESS_API_BASE: process.env.YUNEXPRESS_API_BASE };
  try {
    api = require('./yunexpress-api');
    vault = require('./carrier-integrations');
    const logistics = require('./logistics-core');
    stub = await makeStub(api);
    process.env.YUNEXPRESS_API_BASE = 'http://127.0.0.1:' + stub.port;
    const ENV = { YUNEXPRESS_API_BASE: process.env.YUNEXPRESS_API_BASE };
    const FIXED = { env: ENV, now: () => NOW };

    section('A. 官方环境、路径与签名规约');
    ok(api.BASES.sandbox === 'https://openapi-sbx.yunexpress.cn' && api.BASES.production === 'https://openapi.yunexpress.cn', '沙盒与生产基础地址与官方文档一致');
    ok(api.PATHS.token === '/openapi/oauth2/token' &&
      api.PATHS.products === '/v1/basic-data/products/getlist' &&
      api.PATHS.priceTrial === '/v1/price-trial/get' &&
      api.PATHS.orderCreate === '/v1/order/package/create' &&
      api.PATHS.orderInfo === '/v1/order/info/get' &&
      api.PATHS.label === '/v1/order/label/get' &&
      api.PATHS.cancel === '/v1/order/cancel' &&
      api.PATHS.trackInfo === '/v1/track-service/info/get' &&
      api.PATHS.trackAll === '/v1/track-service/getAllForOPenApi' &&
      api.PATHS.subscribeOrder === '/v1/track-service/subscribe-by-order' &&
      api.PATHS.unsubscribeOrder === '/v1/track-service/unsubscribe-by-order' &&
      api.PATHS.getSubscribeOrder === '/v1/track-service/subscribe-by-order/get' &&
      api.PATHS.subscribeShipping === '/v1/track-service/subscribe-by-shipping' &&
      api.PATHS.unsubscribeShipping === '/v1/track-service/unsubscribe-by-shipping' &&
      api.PATHS.getSubscribeShipping === '/v1/track-service/subscribe-by-shipping/get', '15 个官方路径（令牌 + 14 个业务服务）与官方接口字典一致');
    ok(api.signContent('1651049235123', 'POST', '/api/test', '{}') === 'body={}&date=1651049235123&method=POST&uri=/api/test', '有请求体时签名原文按 body/date/method/uri 正序拼接');
    ok(api.signContent('1651049235123', 'GET', '/api/test?x=1') === 'date=1651049235123&method=GET&uri=/api/test?x=1', '无请求体时签名原文不包含 body');
    const manualSign = crypto.createHmac('sha256', 'secret').update('body={}&date=1651049235123&method=POST&uri=/api/test', 'utf8').digest('base64');
    ok(api.signRequest('secret', '1651049235123', 'POST', '/api/test', '{}') === manualSign, 'HMAC-SHA256 使用应用密钥、结果 Base64 与官方示例代码一致');
    ok(api.buildQueryString({ b: '2', a: '1', empty: '', nil: null, c: 'x y' }) === 'a=1&b=2&c=x%20y', '查询串按名称排序、跳过空值并编码');
    ok(api.getBase({ environment: 'sandbox' }, {}) === 'https://openapi-sbx.yunexpress.cn' && api.getBase({ environment: 'production' }, {}) === 'https://openapi.yunexpress.cn' && api.getBase({ environment: 'production' }, { YUNEXPRESS_API_BASE: 'http://127.0.0.1:9/' }) === 'http://127.0.0.1:9', '环境地址与测试覆盖地址解析正确');
    ok(api.SCHEMAS.interfaces.orderCreate.path === '/v1/order/package/create' && api.SCHEMAS.interfaces.orderCreate.body.required.includes('product_code') && api.SCHEMAS.interfaces.orderCreate.body.required.includes('declaration_info'), '官方请求 schema 已固化且保留必填约束');

    section('B. 官方 schema 校验（合法示例/非法资料本地拦截）');
    const sampleOrder = {
      product_code: 'S1002', customer_order_number: 'SHOP-1',
      order_numbers: { platform_order_number: 'PLAT-1', reference_numbers: ['REF-1', 'REF-2'] },
      weight_unit: 'KG', size_unit: 'CM',
      packages: [{ weight: 0.5, length: 20, width: 10, height: 6 }],
      receiver: { first_name: 'John', last_name: 'Doe', company: 'Buyer Co', country_code: 'US', province: 'CA', city: 'Los Angeles', address_lines: ['123 Main St'], postal_code: '90001', phone_number: '1234567890', email: 'buyer@example.test' },
      sender: { first_name: 'Warehouse', last_name: 'One', country_code: 'CN', province: 'Guangdong', city: 'Shenzhen', address_lines: ['No.1 Road'], postal_code: '518000', phone_number: '13800000000' },
      declaration_info: [{ name_en: 'Incense', name_local: '藏香', sku_code: 'SKU-1', quantity: 2, unit_price: 10, unit_weight: 0.25, hs_code: '3307410000', currency: 'USD', purpose: 'Gift' }],
      label_type: 'PDF', sensitive_type: 'W', source_code: 'YT'
    };
    ok(api.validateBody('orderCreate', sampleOrder).ok, '合法单票寄件资料通过官方 schema 校验');
    const v1 = api.validateBody('orderCreate', { product_code: 'S1002' });
    ok(!v1.ok && v1.errors.some(e => /receiver 必填/.test(e)) && v1.errors.some(e => /packages 必填/.test(e)) && v1.errors.some(e => /declaration_info 必填/.test(e)), '缺少收件人/包裹/申报时明确拒绝');
    const vWeight = api.validateBody('orderCreate', Object.assign({}, sampleOrder, { packages: [{ weight: 0, length: 1, width: 1, height: 1 }] }));
    ok(!vWeight.ok && vWeight.errors.some(e => /packages\[0\]\.weight/.test(e)), '包裹重量为 0 时拒绝');
    const vAddr = api.validateBody('orderCreate', Object.assign({}, sampleOrder, { receiver: Object.assign({}, sampleOrder.receiver, { address_lines: ['1', '2', '3', '4'], country_code: 'USA', email: 'bad-email' }) }));
    ok(!vAddr.ok && vAddr.errors.some(e => /address_lines/.test(e)) && vAddr.errors.some(e => /country_code/.test(e)) && vAddr.errors.some(e => /email/.test(e)), '地址行数、国家二字码与邮箱格式错误均被拒绝');
    const vSku = api.validateBody('orderCreate', Object.assign({}, sampleOrder, { packages: [{ weight: 0.5 }, { weight: 0.6 }], declaration_info: [{ name_en: 'Incense', quantity: 1, unit_price: 10, unit_weight: 0.25 }] }));
    ok(!vSku.ok && vSku.errors.some(e => /sku_code/.test(e)), '多个包裹时按官方说明要求 sku_code 必填');
    const vSens = api.validateBody('orderCreate', Object.assign({}, sampleOrder, { sensitive_type: 'X', label_type: 'JPG', declaration_info: [{ name_en: 'Incense', quantity: 0, unit_price: 10, unit_weight: 0.2 }] }));
    ok(!vSens.ok && vSens.errors.some(e => /sensitive_type/.test(e)) && vSens.errors.some(e => /label_type/.test(e)) && vSens.errors.some(e => /quantity/.test(e)), '特殊货品类型、标签类型与申报数量错误均被拒绝');
    const stripped = api.validateBody('orderCreate', Object.assign({}, sampleOrder, { unknown_key: 'x', receiver: Object.assign({}, sampleOrder.receiver, { extra_field: 'y' }) }));
    ok(stripped.ok && !('unknown_key' in stripped.clean) && !('extra_field' in stripped.clean.receiver) && stripped.clean.receiver.country_code === 'US' && stripped.clean.declaration_info[0].currency === 'USD', '未在官方 schema 中的多余项被剔除，内置控制项不会进入云途请求');
    ok(!api.validateQuery('products', { country_code: 'USA' }).ok && api.validateQuery('products', {}).ok, '物流产品查询国家码可选但必须为二字码');
    ok(!api.validateQuery('priceTrial', { country_code: 'US' }).ok && api.validateQuery('priceTrial', { country_code: 'us', weight: '1.2', weight_unit: 'lb', size_unit: 'cm' }).ok &&
      api.validateQuery('priceTrial', { country_code: 'US', weight: '1.2', weight_unit: 'LB', size_unit: 'cm' }).clean.weight_unit === 'LBS' &&
      api.validateQuery('priceTrial', { country_code: 'US', weight: 1.25, length: 1.5, pieces: 2 }).ok, '运费试算按官方范围/单位校验并允许小数尺寸');
    ok(!api.validateQuery('priceTrial', { country_code: 'US', weight: 1001 }).ok && !api.validateQuery('priceTrial', { country_code: 'US', weight: 1, pieces: 1.5 }).ok && !api.validateQuery('priceTrial', { country_code: 'US', weight: 1, package_type: 'X' }).ok, '运费试算越界重量、非整数件数与非法包裹类型被拒绝');
    ok(!api.validateQuery('orderInfo', {}).ok && api.validateQuery('orderInfo', { order_number: 'YT123' }).ok && !api.validateQuery('label', {}).ok && !api.validateQuery('trackInfo', {}).ok, '运单详情/面单/轨迹查询必须提供单号');
    ok(!api.validateQuery('getSubscribeOrder', { waybill_numbers: Array.from({ length: 51 }, (_, i) => 'YT' + i).join(',') }).ok && api.validateQuery('getSubscribeOrder', { waybill_numbers: ['YT1', 'YT2'] }).clean.waybill_numbers === 'YT1,YT2', '按单号订阅查询支持数组转逗号串且限制 50 个');
    ok(api.validateBody('subscribeOrder', { waybill_numbers: ['YT1'], subscribe_type: 'L', query_type: ['Y'] }).ok &&
      !api.validateBody('subscribeOrder', { waybill_numbers: ['YT1'], subscribe_type: 'Z' }).ok &&
      !api.validateBody('subscribeOrder', { waybill_numbers: Array.from({ length: 51 }, (_, i) => 'YT' + i), subscribe_type: 'L' }).ok &&
      !api.validateBody('subscribeOrder', { waybill_numbers: ['YT1'], subscribe_type: 'L', query_type: ['X'] }).ok, '运单订阅模式与查询类型按官方枚举校验，限制 50 个');
    ok(api.validateBody('subscribeShipping', { subscribe_products: [{ product_code: 'THPHR', country_codes: ['US'] }], subscribe_type: 'N', query_type: ['C', 'T'] }).ok &&
      !api.validateBody('subscribeShipping', { subscribe_products: [{ product_code: 'THPHR', country_codes: ['USA'] }], subscribe_type: 'N' }).ok &&
      !api.validateBody('subscribeShipping', { subscribe_products: Array.from({ length: 51 }, (_, i) => ({ product_code: 'P' + i })), subscribe_type: 'N' }).ok, '产品订阅国家码与数量上限按官方要求校验');
    ok(api.validateBody('cancel', { waybill_number: 'YT123' }).ok && !api.validateBody('cancel', {}).ok && api.validateBody('unsubscribeOrder', { waybill_numbers: ['YT1'] }).ok && api.validateBody('unsubscribeShipping', { subscribe_products: [{ product_code: 'THPHR' }] }).ok, '撤销与取消订阅的官方请求结构通过校验');

    section('C. 平台级凭证加密库与配置校验');
    ok(!vault.resolve('yunexpress') && vault.getMasked('yunexpress').configured === false, '平台初始未配置云途通道');
    const svA = vault.save('yunexpress', {
      environment: 'sandbox', appId: 'APP-SBX', appSecret: 'SECRET-SBX', sourceKey: 'SRC-SHARED',
      defaultSender: { first_name: 'Warehouse', last_name: 'One', company: 'Guixin', country_code: 'CN', province: 'Guangdong', city: 'Shenzhen', address_lines: ['No.1 Road'], postal_code: '518000', phone_number: '13800000000', email: 'ship@example.test' }
    }, { actor: 'superadmin' });
    ok(svA.ok && svA.credentials.configured && svA.credentials.platformManaged === true && svA.credentials.environment === 'sandbox' && svA.credentials.appId === 'APP-SBX' && svA.credentials.hasAppSecret && svA.credentials.hasSourceKey && svA.credentials.verified === false && !('appSecret' in svA.credentials) && !('sourceKey' in svA.credentials), '保存平台级云途凭证成功，只返回脱敏视图且初始未验证');
    ok(svA.credentials.sourceKeyMasked === 'SRC***RED' && svA.credentials.defaultSender && svA.credentials.defaultSender.city === 'Shenzhen' && svA.credentials.updatedBy === 'superadmin', '来源标识只显示脱敏片段，默认发件人与最近修改人可核对');
    const resolvedA = vault.resolve('yunexpress');
    ok(resolvedA.appSecret === 'SECRET-SBX' && resolvedA.sourceKey === 'SRC-SHARED' && resolvedA.defaultSender.first_name === 'Warehouse', '服务端可解密得到平台真实凭证与默认发件人');
    const rawVault = fs.readFileSync(path.join(DATA, vault.FILE), 'utf8');
    ok(rawVault.indexOf('SECRET-SBX') < 0 && rawVault.indexOf('SRC-SHARED') < 0 && rawVault.indexOf('No.1 Road') < 0 && rawVault.indexOf('13800000000') < 0, '平台通道配置文件不含明文应用密钥、来源标识或发件人资料');
    const lm = vault.listMasked();
    ok(lm.ok && lm.providers.some(p => p.id === 'yunexpress' && p.implemented && p.configured && p.platformManaged), '平台通道列表显示云途已配置，可供后续继续接入其他货代');
    const keep = vault.save('yunexpress', { environment: 'sandbox', appId: 'APP-SBX' });
    ok(keep.ok && vault.resolve('yunexpress').appSecret === 'SECRET-SBX' && vault.resolve('yunexpress').sourceKey === 'SRC-SHARED', '更新时留空密钥与来源标识保持原值');
    const crossEnv = vault.save('yunexpress', { environment: 'production', appId: 'APP-SBX' });
    ok(!crossEnv.ok && crossEnv.msg.indexOf('切换沙盒/生产环境') >= 0, '切换沙盒/生产环境时拒绝沿用另一环境的应用密钥');
    const badSave = [
      vault.save('yunexpress', { environment: 'mars', appId: 'A', appSecret: 'B', sourceKey: 'C' }),
      vault.save('yunexpress', { environment: 'sandbox', appId: 'A<', appSecret: 'B', sourceKey: 'C' }),
      vault.save('yunexpress', { environment: 'sandbox', appId: 'A', appSecret: 'B', sourceKey: 'C', defaultSender: { address_lines: ['1', '2', '3', '4'] } }),
      vault.save('yunexpress', { environment: 'sandbox', appId: 'A', appSecret: 'B', sourceKey: 'C', defaultSender: { first_name: 'A<script>' } }),
      vault.save('unknown', { environment: 'sandbox', appId: 'A', appSecret: 'B', sourceKey: 'C' })
    ];
    ok(badSave.every(r => !r.ok && r.code === 'INVALID') && vault.resolve('yunexpress').appSecret === 'SECRET-SBX' && vault.getMasked('yunexpress').configured === true, '非法环境/字段/发件人/未知服务商全部拒绝，不覆盖已有平台配置');

    section('D. 令牌认证、缓存、刷新与错误映射');
    api.clearTokenCache();
    const beforeTok = stub.state.tokenRequests.length;
    const va = await api.verifyAccount(FIXED);
    ok(va.ok && va.verified === true && va.environment === 'sandbox' && va.expiresIn === 7200 && va.baseHost === '127.0.0.1:' + stub.port && JSON.stringify(va).indexOf('SECRET-SBX') < 0 && !('accessToken' in va), '验证云途授权成功且不返回令牌/密钥');
    const marked = vault.getMasked('yunexpress');
    ok(marked.verified === true && marked.verifiedBy === 'platform' && !!marked.verifiedAt, '验证通过后平台通道记录已通过验证状态与验证人');
    const treq = stub.state.tokenRequests[stub.state.tokenRequests.length - 1];
    ok(treq.grantType === 'client_credentials' && treq.appId === 'APP-SBX' && treq.appSecret === 'SECRET-SBX' && treq.sourceKey === 'SRC-SHARED', '换取令牌请求体严格按官方字段 grantType/appId/appSecret/sourceKey');
    const tokenErrCases = [
      ['凭据错误', { environment: 'sandbox', appId: 'APP-BAD', appSecret: 'X', sourceKey: 'X' }, 'YUNEXPRESS_AUTH_FAILED'],
      ['令牌服务限流', { environment: 'sandbox', appId: 'APP-RATE', appSecret: 'X', sourceKey: 'X' }, 'YUNEXPRESS_RATE_LIMITED'],
      ['令牌服务 5xx', { environment: 'sandbox', appId: 'APP-DOWN', appSecret: 'X', sourceKey: 'X' }, 'YUNEXPRESS_UNAVAILABLE'],
      ['令牌服务坏响应', { environment: 'sandbox', appId: 'APP-BADJSON', appSecret: 'X', sourceKey: 'X' }, 'YUNEXPRESS_UNAVAILABLE'],
      ['令牌响应缺 accessToken', { environment: 'sandbox', appId: 'APP-EMPTY', appSecret: 'X', sourceKey: 'X' }, 'YUNEXPRESS_AUTH_FAILED'],
      ['令牌服务连接中断', { environment: 'sandbox', appId: 'APP-NET', appSecret: 'X', sourceKey: 'X' }, 'YUNEXPRESS_UNAVAILABLE']
    ];
    for (const [label, creds, code] of tokenErrCases) {
      const tk = await api.getAccessToken(creds, FIXED);
      ok(!tk.ok && tk.code === code, label + ' 映射为 ' + code, tk.code);
    }
    api.clearTokenCache();
    const p1 = await api.listProducts('owner-a@example.test', {}, FIXED);
    const tokenCount1 = stub.state.requests.filter(r => r.path === api.PATHS.token).length + stub.state.tokenRequests.length - beforeTok;
    const tokCallsBefore = stub.state.tokenRequests.length;
    const p2 = await api.listProducts('owner-a@example.test', { country_code: 'US' }, FIXED);
    ok(p1.ok && p1.count === 2 && p1.products[0].product_code === 'THPHR' && p2.ok && p2.count === 2, '查询物流产品返回官方产品编码与名称');
    ok(stub.state.tokenRequests.length === tokCallsBefore && stub.state.gatewayBad === 0, '同一凭证有效期内复用令牌，不重复换取；请求头与签名全部通过官方网关等价校验');

    section('E. 试算、下单、本地运单与官方回执同步');
    const price = await api.trialFreight('owner-a@example.test', { country_code: 'US', weight: 0.5, weight_unit: 'KG', package_type: 'C', postal_code: '90001' }, FIXED);
    ok(price.ok && price.count === 2 && price.quotes[0].product_code === 'THPHR' && price.quotes[0].calculate_amount === 12.34 && price.quotes[0].currency === 'CNY' && price.quotes[0].convert_amount === 1.73, '官方运费试算返回产品、费用项、金额币种与换算金额');
    const priceBad = await api.trialFreight('owner-a@example.test', { country_code: 'US', weight: 0 }, FIXED);
    ok(!priceBad.ok && priceBad.code === 'INVALID', '试算重量为 0 在本地拒绝，不发请求');
    const reqCountBefore = stub.state.requests.filter(r => r.path !== api.PATHS.token).length;
    const order1 = await api.createOrder('owner-a@example.test', sampleOrder, FIXED);
    ok(order1.ok && order1.waybillNumber === 'YT9000000000000001' && /^LM\d+US$/.test(order1.trackingNumber) && order1.customerOrderNumber === 'SHOP-1' && order1.trackType === 'Y' && order1.remoteArea === 'N', '通过官方单票寄件创建运单并返回运单号/跟踪号/客户订单号');
    const orderReq = stub.state.requests.filter(r => r.path === api.PATHS.orderCreate).pop();
    ok(orderReq && orderReq.body.sender && orderReq.body.sender.first_name === 'Warehouse' && orderReq.body.sender.country_code === 'CN' && orderReq.body.receiver.country_code === 'US' && orderReq.body.weight_unit === 'KG' && orderReq.body.size_unit === 'CM' && orderReq.body.sensitive_type === 'W' && orderReq.body.declaration_info[0].sku_code === 'SKU-1', '未传发件人时自动带入当前商家保存的默认发件人，官方业务字段按原样提交');
    const localShip = order1.shipment;
    ok(localShip && localShip.carrier === '云途' && localShip.service === 'S1002' && localShip.orderNo === 'SHOP-1' && localShip.waybillNumber === 'YT9000000000000001' && localShip.trackingNo === 'YT9000000000000001' && localShip.trackingNumber === order1.trackingNumber && localShip.source === 'yunexpress-api' && localShip.carrierApiSynced === true && localShip.costCny === null && localShip.yunexpress && localShip.yunexpress.environment === 'sandbox', '官方回执写入本地运单，标注云途官方来源且不估算运费');
    ok(localShip.events.some(e => e.source === 'yunexpress-api' && e.carrierApiSynced === true && /云途官方服务/.test(e.note)), '本地运单事件明确标记来自云途官方服务');
    const order1Dup = await api.createOrder('owner-a@example.test', sampleOrder, FIXED);
    ok(order1Dup.ok && order1Dup.waybillNumber === order1.waybillNumber && logistics.list('owner-a@example.test').filter(s => s.waybillNumber === order1.waybillNumber).length === 1, '同一客户订单重复创建返回同一运单，本地记录幂等更新不重复建单');
    const explicitSender = { first_name: 'Manual', last_name: 'Sender', country_code: 'CN', province: 'Zhejiang', city: 'Yiwu', address_lines: ['Yiwu Market'], postal_code: '322000', phone_number: '13900000000' };
    const orderExplicit = await api.createOrder('owner-a@example.test', Object.assign({}, sampleOrder, { customer_order_number: 'SHOP-EXPLICIT', sender: explicitSender }), FIXED);
    const explicitReq = stub.state.requests.filter(r => r.path === api.PATHS.orderCreate).pop();
    ok(orderExplicit.ok && explicitReq.body.sender && explicitReq.body.sender.first_name === 'Manual', '显式提供发件人时优先使用来件资料', { ok: orderExplicit.ok, code: orderExplicit.code, msg: orderExplicit.msg, sender: explicitReq && explicitReq.body && explicitReq.body.sender });
    const orderReqCount = stub.state.requests.filter(r => r.path === api.PATHS.orderCreate).length;
    const invalidCreate = await api.createOrder('owner-a@example.test', Object.assign({}, sampleOrder, { packages: [{ weight: 0 }] }), FIXED);
    ok(!invalidCreate.ok && invalidCreate.code === 'INVALID' && stub.state.requests.filter(r => r.path === api.PATHS.orderCreate).length === orderReqCount, '非法下单资料在本地拒绝且不请求云途');
    const expireBefore = stub.state.tokenRequests.length;
    stub.state.expireNextToken = true;
    const orderRetry = await api.createOrder('owner-a@example.test', Object.assign({}, sampleOrder, { customer_order_number: 'SHOP-TOKEN-REFRESH' }), FIXED);
    ok(orderRetry.ok && stub.state.tokenRequests.length === expireBefore + 1 && (orderRetry.customerOrderNumber === 'SHOP-TOKEN-REFRESH'), '访问令牌过期（0200401002）时仅刷新令牌并重试一次，业务成功且不重复建单', orderRetry.code);
    const errorCases = [
      ['业务错误 101001', 'ERR_BIZ', 'YUNEXPRESS_API_ERROR', '101001'],
      ['HTTP 429 限流', 'ERR_RA', 'YUNEXPRESS_RATE_LIMITED', '0200429001'],
      ['HTTP 503 上游不可用', 'ERR_5XX', 'YUNEXPRESS_UNAVAILABLE', '0200503000'],
      ['HTTP 401 签名错误', 'ERR_AUTH', 'YUNEXPRESS_AUTH_FAILED', '0200401102'],
      ['HTTP 403 无权限', 'ERR_PERM', 'YUNEXPRESS_API_ERROR', '0200403101'],
      ['响应不是合法 JSON', 'ERR_BADJSON', 'YUNEXPRESS_UNAVAILABLE', ''],
      ['连接中断', 'ERR_NET', 'YUNEXPRESS_UNAVAILABLE', '']
    ];
    for (const [label, pc, code, up] of errorCases) {
      const r = await api.createOrder('owner-a@example.test', Object.assign({}, sampleOrder, { product_code: pc, customer_order_number: 'ERR-' + pc }), FIXED);
      ok(!r.ok && r.code === code && (up ? r.upstreamCode === up : true), label + ' 映射为 ' + code, r.code + '/' + r.upstreamCode);
      if (r && r.msg) ok(JSON.stringify(r).indexOf('SECRET-SBX') < 0 && JSON.stringify(r).indexOf('TK-') < 0, label + ' 错误不泄露密钥或访问令牌');
    }
    ok(!logistics.list('owner-a@example.test').some(s => /^ERR-/.test(s.orderNo)), '失败下单不会写入本地运单');

    const info = await api.getOrderInfo('owner-a@example.test', { order_number: 'SHOP-1' }, FIXED);
    ok(info.ok && info.order && info.order.waybill_number === order1.waybillNumber && info.order.customer_order_number === 'SHOP-1' && info.order.status === '已出库', '查询官方运单详情返回完整官方结果');
    ok(info.shipment && info.shipment.yunexpress.carrier_status === '已出库' && info.shipment.events.some(e => /官方运单状态更新为 已出库/.test(e.note)), '官方运单状态同步到当前商家自己的本地运单');
    const infoAgain = await api.getOrderInfo('owner-a@example.test', { order_number: 'SHOP-1' }, FIXED);
    ok(infoAgain.shipment.events.filter(e => /官方运单状态更新为 已出库/.test(e.note)).length === 1, '重复查询相同官方状态不重复追加本地事件');
    const label = await api.getLabel('owner-a@example.test', { order_number: order1.waybillNumber }, FIXED);
    ok(label.ok && label.url === 'https://label.example.test/' + order1.waybillNumber + '.pdf' && label.labelType === 'PDF' && label.orderNumber === order1.waybillNumber, '获取官方面单返回链接与格式');

    section('F. 轨迹查询、状态映射与订阅关系');
    stub.state.trackStatus[order1.waybillNumber] = 'T';
    const tr1 = await api.queryTracking('owner-a@example.test', { order_number: order1.waybillNumber }, FIXED);
    ok(tr1.ok && tr1.packageStatus === 'T' && tr1.events.length === 2 && tr1.events[0].source === 'yunexpress-api' && tr1.events[0].nodeCode === 'PRE_INFO' && tr1.trackInfo.last_mile_name === 'USPS', '官方轨迹查询返回包裹状态、节点与末端服务商');
    ok(tr1.shipment && tr1.shipment.status === 'in_transit' && tr1.shipment.shippedAt && tr1.shipment.carrierPackageStatus === 'T' && tr1.shipment.lastMileName === 'USPS' && tr1.shipment.events.filter(e => e.source === 'yunexpress-api').length >= 4, '官方轨迹同步本地运单状态与事件，并标记官方来源');
    const evCount1 = tr1.shipment.events.length;
    const tr1Again = await api.queryTracking('owner-a@example.test', { order_number: 'SHOP-1' }, FIXED);
    ok(tr1Again.shipment && tr1Again.shipment.events.length === evCount1, '重复拉取相同轨迹节点不重复追加事件，并支持按客户订单号查询');
    stub.state.trackStatus[order1.waybillNumber] = 'D';
    const tr2 = await api.queryTracking('owner-a@example.test', { order_number: order1.waybillNumber }, FIXED);
    ok(tr2.ok && tr2.packageStatus === 'D' && tr2.shipment.status === 'delivered' && tr2.shipment.deliveredAt && tr2.shipment.events.some(e => /Delivered/.test(e.note)), '官方状态 D 映射为已签收并写入签收事件');
    stub.state.trackStatus[order1.waybillNumber] = 'T';
    const trBack = await api.queryTracking('owner-a@example.test', { order_number: order1.waybillNumber }, FIXED);
    ok(trBack.shipment.status === 'delivered' && trBack.shipment.lastIgnoredCarrierStatus === 'in_transit', '本地已签收终态不被后续在途状态回退');
    const trAll = await api.queryTracking('owner-a@example.test', { order_number: order1.waybillNumber }, Object.assign({}, FIXED, { full: true }));
    ok(trAll.ok && stub.state.requests[stub.state.requests.length - 1].path === api.PATHS.trackAll && trAll.events.length === 2, '全程轨迹开关调用官方 getAllForOPenApi 服务');
    const trUnknown = await api.queryTracking('owner-a@example.test', { order_number: 'YT-NOT-LOCAL' }, FIXED);
    ok(trUnknown.ok && trUnknown.shipment === null, '查询非本账号创建的运单时只展示官方结果，不伪造本地运单');

    const sub1 = await api.subscribeOrder('owner-a@example.test', { waybill_numbers: [order1.waybillNumber, 'YTFAIL'], subscribe_type: 'F', query_type: ['Y'] }, FIXED);
    ok(sub1.ok && sub1.accepted.length === 2 && sub1.failWaybillNumbers.length === 1 && sub1.failWaybillNumbers[0] === 'YTFAIL', '按运单号订阅轨迹返回成功与失败单号');
    const subReq = stub.state.requests.filter(r => r.path === api.PATHS.subscribeOrder).pop();
    ok(subReq.body.waybill_numbers && subReq.body.waybill_numbers.length === 2 && subReq.body.subscribe_type === 'F' && subReq.body.query_type[0] === 'Y', '运单订阅请求体按官方数组结构提交');
    const unsub1 = await api.unsubscribeOrder('owner-a@example.test', { waybill_numbers: [order1.waybillNumber] }, FIXED);
    ok(unsub1.ok && unsub1.removed.length === 1 && unsub1.failWaybillNumbers.length === 0, '按运单号取消轨迹订阅成功');
    const getSub1 = await api.getOrderSubscription('owner-a@example.test', { waybill_numbers: order1.waybillNumber + ',YT2' }, FIXED);
    ok(getSub1.ok && getSub1.count === 2 && getSub1.subscriptions[0].waybill_number === order1.waybillNumber && getSub1.subscriptions[0].subscribe_type === 'F', '查询云途运单订阅关系如实返回订阅配置，不冒充轨迹明细');
    const getSubArr = await api.getOrderSubscription('owner-a@example.test', { waybill_numbers: [order1.waybillNumber] }, FIXED);
    ok(getSubArr.ok && getSubArr.count === 1, '按单号订阅查询接受数组形式并转为逗号串');
    const subShip = await api.subscribeShipping('owner-a@example.test', { subscribe_products: [{ product_code: 'THPHR', country_codes: ['us'] }, { product_code: 'FAIL' }], subscribe_type: 'N', query_type: ['C', 'T'] }, FIXED);
    ok(subShip.ok && subShip.accepted.length === 2 && subShip.failProductCodes.length === 1 && subShip.failProductCodes[0] === 'FAIL' && stub.state.requests.filter(r => r.path === api.PATHS.subscribeShipping).pop().body.subscribe_products[0].country_codes[0] === 'US', '按物流产品订阅轨迹返回失败产品，并规范国家码', subShip);
    const unsubShip = await api.unsubscribeShipping('owner-a@example.test', { subscribe_products: [{ product_code: 'THPHR', country_codes: ['US'] }] }, FIXED);
    ok(unsubShip.ok && unsubShip.removed.length === 1, '取消物流产品轨迹订阅成功');
    const getSubShip = await api.getShippingSubscription('owner-a@example.test', { product_code: 'THPHR' }, FIXED);
    ok(getSubShip.ok && getSubShip.count === 1 && getSubShip.subscriptions[0].product_code === 'THPHR' && getSubShip.subscriptions[0].subscribe_type === 'N', '查询物流产品订阅关系如实返回订阅配置');
    const cancel = await api.cancelOrder('owner-a@example.test', { waybill_number: order1.waybillNumber }, FIXED);
    ok(cancel.ok && cancel.waybillNumber === order1.waybillNumber && cancel.shipment && cancel.shipment.status === 'cancelled' && cancel.shipment.events.some(e => e.source === 'yunexpress-api' && e.status === 'cancelled'), '云途官方撤销运单成功并同步本地为已撤销');
    const cancelAgain = await api.cancelOrder('owner-a@example.test', { waybill_number: order1.waybillNumber }, FIXED);
    ok(cancelAgain.ok && cancelAgain.shipment.events.filter(e => e.status === 'cancelled' && e.source === 'yunexpress-api').length === 1, '重复撤销不重复追加本地撤销事件');
    const cancelUnknown = await api.cancelOrder('owner-a@example.test', { waybill_number: 'YT-NOT-LOCAL' }, FIXED);
    ok(cancelUnknown.ok && cancelUnknown.shipment === null, '撤销非本地运单只返回官方结果，不伪造本地记录');

    section('G. 商家数据隔离与平台共享查价');
    const listA = logistics.list('owner-a@example.test');
    const listB = logistics.list('owner-b@example.test');
    ok(listA.length >= 2 && listB.length === 0, '商家 B 看不到商家 A 的云途运单');
    const trCross = await api.queryTracking('owner-b@example.test', { order_number: order1.waybillNumber }, FIXED);
    ok(trCross.ok && trCross.shipment === null && logistics.list('owner-a@example.test').find(s => s.waybillNumber === order1.waybillNumber).status === 'cancelled', '商家 B 查询同一单号不会改写商家 A 的本地运单');
    api.clearTokenCache();
    const pB = await api.listProducts('owner-b@example.test', {}, FIXED);
    const tokenB = stub.state.tokenRequests[stub.state.tokenRequests.length - 1];
    ok(pB.ok && tokenB.appId === 'APP-SBX' && tokenB.appSecret === 'SECRET-SBX', '商家 B 直接使用平台统一配置的云途通道，不需要也不保存自己的凭证');
    const freightApi = require('./freight-api');
    const fqY = await freightApi.queryQuote({ provider: '云途', service: 'THPHR', weightKg: 0.5, toCountry: 'US', owner: 'owner-a@example.test' });
    ok(fqY.ok && fqY.official === true && fqY.provider === '云途' && fqY.quotes.length === 1 && fqY.quotes[0].product_code === 'THPHR' && fqY.costCny === null, '商家 A 查价使用平台云途通道返回官方试算，不伪造人民币折算');
    const fqB = await freightApi.queryQuote({ provider: '云途', service: 'THPHR', weightKg: 0.5, toCountry: 'US', owner: 'owner-b@example.test' });
    ok(fqB.ok && fqB.official === true && fqB.quotes.length === 1, '商家 B 同样共享平台云途官方试算');
    const fq4 = await freightApi.queryQuote({ provider: '4PX', service: 'x', weightKg: 1, toCountry: 'US' });
    ok(!fq4.ok && fq4.code === 'NO_CREDENTIAL', '4PX 骨架仍保持诚实无凭证');
    ok(logistics.STATUSES.includes('cancelled') && logistics.summarize('owner-a@example.test').ok, '物流状态与汇总兼容 cancelled 及未估算运费(null)');

    section('H. HTTP 全链路：平台级配置、全商家共享、租户隔离与密钥零泄露');
    const { server: srv } = require('./platform-api');
    server = srv;
    await new Promise(r => server.listen(0, '127.0.0.1', r));
    PORT = server.address().port;
    SA = (await request(PORT, 'POST', '/api/auth/login', { username: 'superadmin', password: process.env.SUPERADMIN_PWD })).body.token;
    ok(!!SA, '超管登录成功');
    for (const [email, name] of [['yx.one@example.test', '云途商家一'], ['yx.two@example.test', '云途商家二']]) {
      await request(PORT, 'POST', '/api/auth/register', { email, password: 'YunExpress!2026', displayName: name });
      await request(PORT, 'POST', '/api/admin/authorize', { username: email, authorized: true, paymentMethod: '演示对公', paymentAmount: 1999, plan: 'starter', months: 12 }, SA);
    }
    TOK1 = (await request(PORT, 'POST', '/api/auth/login', { email: 'yx.one@example.test', password: 'YunExpress!2026' })).body.token;
    TOK2 = (await request(PORT, 'POST', '/api/auth/login', { email: 'yx.two@example.test', password: 'YunExpress!2026' })).body.token;
    ok(!!TOK1 && !!TOK2, '两个商家登录成功');
    const hUnauth = await request(PORT, 'GET', '/api/logistics/yunexpress/credentials', null, null);
    ok(hUnauth.status === 401, '未登录读取平台云途通道状态返回 401');
    const hMerchantStatus = await request(PORT, 'GET', '/api/logistics/yunexpress/credentials', null, TOK1);
    ok(hMerchantStatus.status === 200 && hMerchantStatus.body.ok && hMerchantStatus.body.configured === true && hMerchantStatus.body.platformManaged === true && !('appId' in hMerchantStatus.body) && !('appSecret' in hMerchantStatus.body) && !('sourceKey' in hMerchantStatus.body) && !('sourceKeyMasked' in hMerchantStatus.body) && /平台统一/.test(hMerchantStatus.body.note || ''), '商家只能看到平台统一开通状态，看不到平台凭证明细');
    vault.clearVerification('yunexpress');
    const hMerchantUnverified = await request(PORT, 'GET', '/api/logistics/yunexpress/credentials', null, TOK1);
    ok(hMerchantUnverified.body.verified === false && /尚未完成通道验证/.test(hMerchantUnverified.body.note || ''), '平台仅保存凭证未验证时，商家看到尚未验证提示而不是已开通');
    const hCarriersForbidden = await request(PORT, 'GET', '/api/admin/carriers', null, TOK1);
    ok(hCarriersForbidden.status === 403 && hCarriersForbidden.body.code === 'FORBIDDEN', '商家不能查看平台货代通道配置列表');
    const hCarriersAdmin = await request(PORT, 'GET', '/api/admin/carriers', null, SA);
    ok(hCarriersAdmin.status === 200 && hCarriersAdmin.body.ok && hCarriersAdmin.body.providers.some(p => p.id === 'yunexpress' && p.configured && p.platformManaged) && JSON.stringify(hCarriersAdmin.body).indexOf('SECRET-SBX') < 0, '平台负责人可查看平台货代通道脱敏配置列表');
    const hCredMerchantSave = await request(PORT, 'POST', '/api/logistics/yunexpress/credentials', { environment: 'sandbox', appId: 'APP-SBX', appSecret: 'X', sourceKey: 'SRC-SHARED' }, TOK1);
    ok(hCredMerchantSave.status === 403 && hCredMerchantSave.body.code === 'FORBIDDEN', '普通商家不能修改平台级云途通道凭证');
    const hCredBadEnv = await request(PORT, 'POST', '/api/logistics/yunexpress/credentials', { environment: 'mars', appId: 'APP-SBX', appSecret: 'SECRET-SBX', sourceKey: 'SRC-SHARED' }, SA);
    ok(hCredBadEnv.status === 400 && hCredBadEnv.body.code === 'INVALID', 'HTTP 平台负责人保存非法环境凭证被拒绝');
    const hCredSave = await request(PORT, 'POST', '/api/logistics/yunexpress/credentials', {
      environment: 'sandbox', appId: 'APP-SBX', appSecret: 'SECRET-SBX', sourceKey: 'SRC-SHARED',
      defaultSender: { first_name: 'Yun', last_name: 'Sender', country_code: 'CN', province: 'Guangdong', city: 'Shenzhen', address_lines: ['Factory Road 1'], postal_code: '518000', phone_number: '13800000001', email: 'yx1@example.test' }
    }, SA);
    ok(hCredSave.status === 200 && hCredSave.body.ok && hCredSave.body.credentials.configured && hCredSave.body.credentials.platformManaged && hCredSave.body.credentials.environment === 'sandbox' && hCredSave.body.credentials.sourceKeyMasked === 'SRC***RED' && !('appSecret' in hCredSave.body.credentials) && JSON.stringify(hCredSave.body).indexOf('SECRET-SBX') < 0, 'HTTP 平台负责人保存平台云途配置成功，全部入驻商家共享且不接受回密钥明文', hCredSave.status + ':' + JSON.stringify(hCredSave.body).slice(0, 300));
    const rawVault2 = fs.readFileSync(path.join(DATA, vault.FILE), 'utf8');
    ok(rawVault2.indexOf('SECRET-SBX') < 0 && rawVault2.indexOf('SRC-SHARED') < 0, 'HTTP 保存后平台通道文件仍无明文密钥/来源标识');
    const hCredKeep = await request(PORT, 'POST', '/api/logistics/yunexpress/credentials', { environment: 'sandbox', appId: 'APP-SBX' }, SA);
    ok(hCredKeep.status === 200 && vault.resolve('yunexpress').appSecret === 'SECRET-SBX', 'HTTP 更新平台通道留空密钥保持原值');
    const hCrossEnv = await request(PORT, 'POST', '/api/logistics/yunexpress/credentials', { environment: 'production', appId: 'APP-SBX' }, SA);
    ok(hCrossEnv.status === 400 && hCrossEnv.body.code === 'INVALID', 'HTTP 平台切换环境且未提供该环境应用密钥被拒绝');
    const hVerifyMerchant = await request(PORT, 'POST', '/api/logistics/yunexpress/verify', {}, TOK1);
    ok(hVerifyMerchant.status === 403 && hVerifyMerchant.body.code === 'FORBIDDEN', '普通商家不能操作平台通道验证');
    const hVerify = await request(PORT, 'POST', '/api/logistics/yunexpress/verify', {}, SA);
    ok(hVerify.status === 200 && hVerify.body.ok && hVerify.body.verified === true && hVerify.body.environment === 'sandbox' && JSON.stringify(hVerify.body).indexOf('SECRET-SBX') < 0 && JSON.stringify(hVerify.body).indexOf('TK-') < 0, '平台负责人验证平台云途通道通过且不泄露令牌/密钥');
    const hMerchantVerified = await request(PORT, 'GET', '/api/logistics/yunexpress/credentials', null, TOK1);
    ok(hMerchantVerified.status === 200 && hMerchantVerified.body.verified === true && /已通过验证/.test(hMerchantVerified.body.note || '') && !('appId' in hMerchantVerified.body) && !('appSecret' in hMerchantVerified.body), '验证通过后商家状态显示已通过验证且仍不泄露凭证明细');
    const hProducts = await request(PORT, 'POST', '/api/logistics/yunexpress/products', { country_code: 'US' }, TOK1);
    const hProducts2 = await request(PORT, 'POST', '/api/logistics/yunexpress/products', { country_code: 'US' }, TOK2);
    ok(hProducts.status === 200 && hProducts.body.ok && hProducts.body.count === 2 && hProducts2.status === 200 && hProducts2.body.ok && hProducts2.body.count === 2, '全部入驻商家无需自配凭证即可查询平台云途物流产品');
    const hPrice = await request(PORT, 'POST', '/api/logistics/yunexpress/price', { country_code: 'US', weight: 0.5, weight_unit: 'KG' }, TOK1);
    ok(hPrice.status === 200 && hPrice.body.ok && hPrice.body.quotes.length === 2, 'HTTP 商家使用平台通道官方运费试算成功');
    const hPriceBad = await request(PORT, 'POST', '/api/logistics/yunexpress/price', { country_code: 'USA', weight: 0.5 }, TOK1);
    ok(hPriceBad.status === 400 && hPriceBad.body.code === 'INVALID', 'HTTP 非法试算资料返回 400 INVALID');
    const hOrder = await request(PORT, 'POST', '/api/logistics/yunexpress/order', sampleOrder, TOK1);
    ok(hOrder.status === 200 && hOrder.body.ok && hOrder.body.waybillNumber && hOrder.body.shipment && hOrder.body.shipment.source === 'yunexpress-api', 'HTTP 商家一通过平台通道下单成功并写入自己的本地运单');
    const hOrder2 = await request(PORT, 'POST', '/api/logistics/yunexpress/order', Object.assign({}, sampleOrder, { customer_order_number: 'SHOP-2' }), TOK2);
    ok(hOrder2.status === 200 && hOrder2.body.ok && hOrder2.body.waybillNumber && hOrder2.body.shipment && hOrder2.body.waybillNumber !== hOrder.body.waybillNumber, 'HTTP 商家二同样通过平台通道下单成功，各自运单互不覆盖');
    const hOrderBad = await request(PORT, 'POST', '/api/logistics/yunexpress/order', { product_code: 'S1002' }, TOK1);
    ok(hOrderBad.status === 400 && hOrderBad.body.ok === false, 'HTTP 缺少收件人/包裹/申报资料被契约拒绝');
    const hList1 = await request(PORT, 'GET', '/api/logistics/list', null, TOK1);
    const hList2 = await request(PORT, 'GET', '/api/logistics/list', null, TOK2);
    ok(hList1.status === 200 && hList1.body.shipments.some(s => s.waybillNumber === hOrder.body.waybillNumber) && !hList1.body.shipments.some(s => s.waybillNumber === hOrder2.body.waybillNumber) &&
      hList2.status === 200 && hList2.body.shipments.some(s => s.waybillNumber === hOrder2.body.waybillNumber) && !hList2.body.shipments.some(s => s.waybillNumber === hOrder.body.waybillNumber), '共享平台通道下，商家一与商家二仍只看到各自本地运单');
    const hTrack = await request(PORT, 'POST', '/api/logistics/yunexpress/track', { order_number: hOrder.body.waybillNumber }, TOK1);
    ok(hTrack.status === 200 && hTrack.body.ok && hTrack.body.events.length === 2 && hTrack.body.shipment && hTrack.body.shipment.status === 'in_transit', 'HTTP 商家一查询官方轨迹并同步自己的本地运单状态');
    const hTrackTenant = await request(PORT, 'POST', '/api/logistics/yunexpress/track', { order_number: hOrder.body.waybillNumber }, TOK2);
    ok(hTrackTenant.status === 200 && hTrackTenant.body.ok && hTrackTenant.body.shipment === null, '商家二可通过平台通道查询官方轨迹，但不会改写商家一的本地运单');
    const hInfo = await request(PORT, 'POST', '/api/logistics/yunexpress/order-info', { order_number: hOrder.body.customerOrderNumber }, TOK1);
    ok(hInfo.status === 200 && hInfo.body.ok && hInfo.body.order.waybill_number === hOrder.body.waybillNumber, 'HTTP 查询官方运单详情成功');
    const hLabel = await request(PORT, 'POST', '/api/logistics/yunexpress/label', { order_number: hOrder.body.waybillNumber }, TOK1);
    ok(hLabel.status === 200 && hLabel.body.ok && /^https:\/\/label\.example\.test\//.test(hLabel.body.url), 'HTTP 获取云途官方面单链接成功');
    const hSub = await request(PORT, 'POST', '/api/logistics/yunexpress/subscribe/order', { waybill_numbers: [hOrder.body.waybillNumber], subscribe_type: 'F', query_type: ['Y'] }, TOK1);
    ok(hSub.status === 200 && hSub.body.ok && hSub.body.accepted.length === 1, 'HTTP 按运单号订阅轨迹成功');
    const hUnsub = await request(PORT, 'POST', '/api/logistics/yunexpress/unsubscribe/order', { waybill_numbers: [hOrder.body.waybillNumber] }, TOK1);
    ok(hUnsub.status === 200 && hUnsub.body.ok, 'HTTP 取消运单轨迹订阅成功');
    const hGetSub = await request(PORT, 'POST', '/api/logistics/yunexpress/subscription/order', { waybill_numbers: hOrder.body.waybillNumber }, TOK1);
    ok(hGetSub.status === 200 && hGetSub.body.ok && hGetSub.body.count === 1, 'HTTP 查询运单订阅关系成功');
    const hSubShip = await request(PORT, 'POST', '/api/logistics/yunexpress/subscribe/shipping', { subscribe_products: [{ product_code: 'THPHR', country_codes: ['US'] }], subscribe_type: 'N', query_type: ['Y'] }, TOK1);
    ok(hSubShip.status === 200 && hSubShip.body.ok, 'HTTP 按物流产品订阅轨迹成功');
    const hUnsubShip = await request(PORT, 'POST', '/api/logistics/yunexpress/unsubscribe/shipping', { subscribe_products: [{ product_code: 'THPHR', country_codes: ['US'] }] }, TOK1);
    ok(hUnsubShip.status === 200 && hUnsubShip.body.ok, 'HTTP 取消物流产品轨迹订阅成功');
    const hGetSubShip = await request(PORT, 'POST', '/api/logistics/yunexpress/subscription/shipping', { product_code: 'THPHR' }, TOK1);
    ok(hGetSubShip.status === 200 && hGetSubShip.body.ok && hGetSubShip.body.count === 1, 'HTTP 查询物流产品订阅关系成功');
    const hCancel = await request(PORT, 'POST', '/api/logistics/yunexpress/cancel', { waybill_number: hOrder.body.waybillNumber }, TOK1);
    ok(hCancel.status === 200 && hCancel.body.ok && hCancel.body.shipment && hCancel.body.shipment.status === 'cancelled', 'HTTP 撤销云途运单成功并同步本地为已撤销');
    const hOrderBiz = await request(PORT, 'POST', '/api/logistics/yunexpress/order', Object.assign({}, sampleOrder, { product_code: 'ERR_BIZ', customer_order_number: 'ERR-HTTP' }), TOK1);
    ok(hOrderBiz.status === 400 && hOrderBiz.body.code === 'YUNEXPRESS_API_ERROR' && hOrderBiz.body.upstreamCode === '101001', 'HTTP 云途业务错误返回 400 YUNEXPRESS_API_ERROR');
    const hOrderAuth = await request(PORT, 'POST', '/api/logistics/yunexpress/order', Object.assign({}, sampleOrder, { product_code: 'ERR_AUTH', customer_order_number: 'ERR-HTTP-AUTH' }), TOK1);
    ok(hOrderAuth.status === 400 && hOrderAuth.body.code === 'YUNEXPRESS_AUTH_FAILED', 'HTTP 上游签名/凭证错误返回 YUNEXPRESS_AUTH_FAILED');
    const hFreight = await request(PORT, 'POST', '/api/logistics/freight/quote', { provider: '云途', service: 'THPHR', weightKg: 0.5, toCountry: 'US' }, TOK1);
    const hFreight2 = await request(PORT, 'POST', '/api/logistics/freight/quote', { provider: '云途', service: 'THPHR', weightKg: 0.5, toCountry: 'US' }, TOK2);
    ok(hFreight.status === 200 && hFreight.body.ok && hFreight.body.official === true && hFreight.body.quotes.length === 1 && hFreight2.status === 200 && hFreight2.body.ok && hFreight2.body.official === true, '全部入驻商家均可通过平台货运查价入口获取官方试算');
    const hFreight4 = await request(PORT, 'POST', '/api/logistics/freight/quote', { provider: '4px', service: 'standard', weightKg: 0.5, toCountry: 'US' }, TOK1);
    ok(hFreight4.status === 412 && hFreight4.body.code === 'NO_CREDENTIAL', 'HTTP 4PX 查价骨架仍诚实返回 NO_CREDENTIAL');
    const allH = JSON.stringify([hMerchantStatus.body, hMerchantUnverified.body, hMerchantVerified.body, hCarriersAdmin.body, hCredSave.body, hVerify.body, hProducts.body, hPrice.body, hOrder.body, hOrder2.body, hTrack.body, hInfo.body, hLabel.body, hSub.body, hSubShip.body, hGetSub.body, hGetSubShip.body, hCancel.body, hFreight.body]);
    ok(allH.indexOf('SECRET-SBX') < 0 && allH.indexOf('SRC-SHARED') < 0 && allH.indexOf('TK-') < 0, '所有 HTTP 响应不泄露平台云途应用密钥、来源标识或访问令牌');
    const hCredReset = await request(PORT, 'POST', '/api/logistics/yunexpress/credentials', { environment: 'sandbox', appId: 'APP-SBX', appSecret: 'SECRET-NEW', sourceKey: 'SRC-SHARED' }, SA);
    const hAfterReset = await request(PORT, 'GET', '/api/logistics/yunexpress/credentials', null, TOK1);
    ok(hCredReset.status === 200 && hAfterReset.body.verified === false && /尚未完成通道验证/.test(hAfterReset.body.note || ''), '修改平台凭证后验证状态自动清除，需重新验证');
  } catch (e) {
    fail++;
    console.log('  ❌ 未捕获异常：' + (e && e.stack || e));
  } finally {
    try { if (server) server.closeAllConnections(); if (server) server.close(); } catch (e) {}
    try { if (stub && stub.server) { stub.server.closeAllConnections(); stub.server.close(); } } catch (e) {}
    if (saved.YUNEXPRESS_API_BASE === undefined) delete process.env.YUNEXPRESS_API_BASE; else process.env.YUNEXPRESS_API_BASE = saved.YUNEXPRESS_API_BASE;
    try { require('./yunexpress-api').clearTokenCache(); } catch (e) {}
  }
  console.log('\n============================================');
  console.log('云途物流开放平台对接：通过 ' + pass + ' / 失败 ' + fail);
  console.log('============================================');
  if (fail) process.exitCode = 1;
}
main();
