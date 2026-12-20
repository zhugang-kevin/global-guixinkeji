// ============================================================
// test-customs-declaration.js — 9610 CEB603/CEB604 外部申报与回执闭环
// ============================================================
'use strict';
require('./test-setup');
process.env.SSO_SECRET = process.env.SSO_SECRET || 'customs-test-sso';
const { dataDir: DATA } = require('./test-isolate');
const http = require('http');
const fs = require('fs');
const path = require('path');
const { server } = require('./platform-api');
const adapter = require('./customs-adapter');

let pass = 0, fail = 0;
function ok(cond, msg, extra) {
  if (cond) { pass++; console.log('  ✅ ' + msg); }
  else { fail++; console.log('  ❌ ' + msg + (extra === undefined ? '' : ' → ' + JSON.stringify(extra))); }
}
function section(t) { console.log('\n[' + t + ']'); }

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
        resolve({ status: res.statusCode, body: j });
      });
    });
    r.on('error', reject);
    if (payload) r.write(payload);
    r.end();
  });
}

function ceb604(fields) {
  const f = fields || {};
  const x = k => '<ceb:' + k + '>' + (f[k] === undefined ? '' : f[k]) + '</ceb:' + k + '>';
  return '<?xml version="1.0" encoding="UTF-8"?>' +
    '<ceb:CEB604Message xmlns:ceb="http://www.chinaport.gov.cn/ceb" guid="' + (f.guid || '22222222-2222-2222-2222-222222222222') + '" version="1.0">' +
    '<ceb:InventoryReturn>' +
    x('guid') + x('agentCode') + x('copNo') + x('preNo') + x('invtNo') + x('ebcCode') + x('ebpCode') + x('orderNo') + x('statisticsFlag') +
    x('returnStatus') + x('returnTime') + x('returnInfo') +
    '</ceb:InventoryReturn></ceb:CEB604Message>';
}

function startStub() {
  return new Promise(resolve => {
    const state = { mode: 'accepted', received: [], signed: [] };
    const s = http.createServer((req, res) => {
      let raw = '';
      req.on('data', c => raw += c);
      req.on('end', () => {
        if (req.url.startsWith('/sign')) {
          state.signed.push({ headers: req.headers, raw });
          if (req.headers.authorization !== 'Bearer test-signer-token') {
            res.writeHead(401, { 'Content-Type': 'application/json' });
            return res.end(JSON.stringify({ ok: false, msg: 'bad signer token' }));
          }
          const sig = '<ds:Signature xmlns:ds="http://www.w3.org/2000/09/xmldsig#"><ds:SignedInfo><ds:SignatureMethod Algorithm="http://www.w3.org/2000/09/xmldsig#rsa-sha256"/></ds:SignedInfo><ds:SignatureValue>TEST-SIGNATURE-VALUE</ds:SignatureValue></ds:Signature>';
          res.writeHead(200, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ ok: true, signatureXml: sig }));
        }
        state.received.push({ url: req.url, headers: req.headers, raw });
        const xml = (status, invtNo, info, time) => ceb604({
          guid: '33333333-3333-3333-3333-333333333333', agentCode: '91360000TEST000001', copNo: 'CUS-2026-0001',
          invtNo: invtNo || '', ebcCode: '91360000TEST000001', ebpCode: 'PLAT001', orderNo: 'ORD-CUS-0001',
          statisticsFlag: 'B', returnStatus: status, returnTime: time || '20261220160000000', returnInfo: info || ''
        });
        if (state.mode === 'accepted') {
          res.writeHead(200, { 'Content-Type': 'application/xml; charset=utf-8' });
          return res.end(xml('120', '15012026E000000001', '海关入库', '20261220160000000'));
        }
        if (state.mode === 'released') {
          res.writeHead(200, { 'Content-Type': 'application/xml; charset=utf-8' });
          return res.end(xml('800', '15012026E000000002', '放行', '20261220160500000'));
        }
        if (state.mode === 'pending') {
          res.writeHead(200, { 'Content-Type': 'application/xml; charset=utf-8' });
          return res.end(xml('3', '', '发送海关成功', '20261220160000000'));
        }
        if (state.mode === 'rejected') {
          res.writeHead(200, { 'Content-Type': 'application/xml; charset=utf-8' });
          return res.end(xml('100', '15012026E000000003', 'HS编码与品名不符，退单', '20261220160200000'));
        }
        if (state.mode === 'invalid') {
          res.writeHead(200, { 'Content-Type': 'application/xml; charset=utf-8' });
          return res.end(xml('120', '', '入库但缺清单编号', '20261220160000000'));
        }
        if (state.mode === 'json-legacy') {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ ok: true, receiptNo: 'LEGACY-WRAPPER-9001', status: 'submitted', declaredAt: '2026-12-20T08:00:00Z' }));
        }
        if (state.mode === 'closed') { req.socket.destroy(); return; }
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end('{"error":"unexpected mode"}');
      });
    });
    s.listen(0, '127.0.0.1', () => resolve({ state, port: s.address().port, server: s }));
  });
}

const FULL_BATCH = {
  declareType: '清单核放', carrier: '燕文', trackingNos: ['YT-CUS-0001'],
  domesticConsignor: '规芯测试公司', domesticConsignorCode: '91360000TEST000001',
  overseasConsignee: 'Demo Buyer', overseasAddress: '1 Main St, Los Angeles, CA 90001, US',
  ecommerceEnterprise: '规芯测试公司', ecommercePlatform: 'Shopify', logisticsEnterprise: '燕文',
  tradeCountry: 'US', originCountry: '中国', batchDestCountry: 'US',
  transportMode: '空运', tradeTerms: 'FOB', currency: 'USD',
  grossWeightKg: 1.2, packageCount: 1, packageType: '纸箱',
  invoiceNo: 'INV-CUS-001', contractNo: 'CT-CUS-001', destinationPort: 'Los Angeles', marks: 'N/M',
  customsCode: '1500', portCode: '1501', podCode: 'LAX',
  ebpCode: 'PLAT001', ebpName: '规芯测试平台', logisticsCode: 'LOG001', logisticsName: '燕文',
  agentCode: '91360000TEST000001', agentName: '规芯测试公司', ebcCode: '91360000TEST000001', ebcName: '规芯测试公司',
  ownerCode: 'NO', ownerName: '规芯测试公司', dxpId: 'DXP0000000001',
  exportDate: '2026-12-20', statisticsFlag: 'B', freight: 0, insuredFee: 0, note: '测试出口清单',
  items: [{
    orderNo: 'ORD-CUS-0001', sku: 'SKU-CUS-1', hsCode: '7117190000', nameCn: '金属饰品',
    nameEn: 'Base metal ornament', qty: 2, unit: '件', weightKg: 0.5, amountUsd: 40,
    destCountry: 'US', model: '5cm', brand: 'No Brand', unitPrice: 20, grossWeightKg: 0.6, originCountry: '中国'
  }]
};

(async function main() {
  const stub = await startStub();
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const PORT = server.address().port;
  const ENV_KEYS = [
    'CUSTOMS_DECLARATION_MODE', 'CUSTOMS_BROKER_URL', 'CUSTOMS_BROKER_TOKEN', 'CUSTOMS_BROKER_FORMAT',
    'CUSTOMS_SINGLE_WINDOW_URL', 'CUSTOMS_SINGLE_WINDOW_TOKEN', 'CUSTOMS_SINGLE_WINDOW_FORMAT',
    'CUSTOMS_CEB_SIGNATURE_MODE', 'CUSTOMS_CEB_SIGNER_URL', 'CUSTOMS_CEB_SIGNER_TOKEN'
  ];
  const savedEnv = Object.fromEntries(ENV_KEYS.map(k => [k, process.env[k]]));
  const resetEnv = () => { for (const k of ENV_KEYS) delete process.env[k]; };
  const restoreEnv = () => { for (const k of ENV_KEYS) { if (savedEnv[k] === undefined) delete process.env[k]; else process.env[k] = savedEnv[k]; } };
  try {
    resetEnv();
    const login = await request(PORT, 'POST', '/api/auth/login', { username: 'superadmin', password: process.env.SUPERADMIN_PWD });
    const token = login.body && login.body.token;
    ok(login.status === 200 && !!token, '真实登录拿到 token');
    const addBatch = async (extra) => {
      const r = await request(PORT, 'POST', '/api/customs/add', Object.assign({}, FULL_BATCH, extra || {}), token);
      if (r.status !== 200 || !r.body.ok) throw new Error('add batch failed: ' + JSON.stringify(r.body));
      return r.body.batch;
    };

    section('A. CEB603 报文模型 / CEB604 回执解析');
    const st0 = adapter.adapterStatus({ env: {} });
    ok(st0.ok && st0.mode === 'manual' && st0.configured === false && /未开启/.test(st0.hint), '默认 manual 模式未配置，不冒充已对接');
    const prepared = adapter.prepareCeb603(Object.assign({}, FULL_BATCH, { batchNo: 'CUS-2026-9001' }), { env: {}, now: new Date('2026-12-20T08:00:00Z') });
    ok(prepared.ok && prepared.missing.length === 0, '完整 CEB603 必填资料校验通过', prepared.missing);
    const msg = prepared.model;
    ok(msg.messageVersion === 'CEB603Message' && msg.regulatoryMode === '9610' && msg.batchNo === 'CUS-2026-9001', '报文模型为 CEB603Message / 9610');
    ok(msg.inventory.head.tradeMode === '9610' && msg.inventory.head.statisticsFlag === 'B' && msg.inventory.head.ieFlag === 'E', 'InventoryHead 含贸易方式 9610、业务类型 B、进出口标记 E');
    ok(msg.inventory.head.customsCode === '1500' && msg.inventory.head.portCode === '1501' && msg.inventory.head.POD === 'LAX' && msg.inventory.head.country === '502' && msg.inventory.head.trafMode === '4', '海关代码/口岸/指运港/美国国别 502/空运 4 映射正确');
    ok(msg.inventory.lists[0].gcode === '7117190000' && msg.inventory.lists[0].currency === '502' && msg.inventory.lists[0].unit === '011' && msg.inventory.lists[0].barCode === '无', 'InventoryList 商品编码 10 位、币制 502、单位 011、无条码填“无”');
    const missingBatch = adapter.prepareCeb603(Object.assign({}, FULL_BATCH, { customsCode: '', dxpId: '', ebpCode: '', items: [Object.assign({}, FULL_BATCH.items[0], { hsCode: '711719' })] }), { env: {} });
    ok(!missingBatch.ok && missingBatch.missing.some(x => x.field === 'customsCode') && missingBatch.missing.some(x => x.field === 'dxpId') && missingBatch.missing.some(x => x.field === 'ebpCode') && missingBatch.missing.some(x => x.field === 'items.hsCode'), '缺 CEB603 必填字段/HS 非 10 位（B 模式）被逐项列出');
    const multi = adapter.prepareCeb603(Object.assign({}, FULL_BATCH, { items: [FULL_BATCH.items[0], Object.assign({}, FULL_BATCH.items[0], { orderNo: 'ORD-CUS-0002' })] }), { env: {} });
    ok(!multi.ok && multi.missing.some(x => x.field === 'orderNo'), '多订单混在一批被拒绝（9610 清单按订单申报）');
    const xml = adapter.serializeMessage(msg, 'xml');
    ok(xml.startsWith('<?xml') && xml.includes('<ceb:CEB603Message guid="') && xml.includes('xmlns:ceb="http://www.chinaport.gov.cn/ceb"'), 'XML 根节点/命名空间符合 CEB603Message');
    ok(xml.includes('<ceb:InventoryHead>') && xml.includes('<ceb:InventoryList>') && xml.includes('<ceb:BaseTransfer>') && xml.includes('<ceb:tradeMode>9610</ceb:tradeMode>'), 'XML 包含 InventoryHead/InventoryList/BaseTransfer/贸易方式');
    const xmlEsc = adapter.serializeCeb603Xml(msg, { signatureXml: '<ds:Signature><ds:SignatureValue>X</ds:SignatureValue></ds:Signature>' });
    ok(xmlEsc.includes('<ds:Signature>') && xmlEsc.indexOf('</ceb:BaseTransfer>') < xmlEsc.indexOf('<ds:Signature>'), '签名节点位于 BaseTransfer 之后');
    const p120 = adapter.parseReceipt(ceb604({ invtNo: '15012026E000000001', returnStatus: '120', returnTime: '20261220160000000', returnInfo: '海关入库' }), 200);
    ok(p120.ok && p120.receipt.receiptNo === '15012026E000000001' && p120.receipt.status === 'submitted' && p120.receipt.format === 'CEB604', 'CEB604 120 海关入库 → submitted');
    const p800 = adapter.parseReceipt(ceb604({ invtNo: '15012026E000000002', returnStatus: '800', returnTime: '20261220160500000' }), 200);
    ok(p800.ok && p800.receipt.status === 'released', 'CEB604 800 放行 → released');
    const p3 = adapter.parseReceipt(ceb604({ returnStatus: '3', returnTime: '20261220160000000', returnInfo: '发送海关成功' }), 200);
    ok(!p3.ok && p3.code === 'CEB_RECEIPT_PENDING' && p3.pending === true, 'CEB604 3 发送成功仍为 pending，不算已申报');
    const p100 = adapter.parseReceipt(ceb604({ invtNo: '15012026E000000003', returnStatus: '100', returnInfo: '退单' }), 200);
    ok(!p100.ok && p100.code === 'EXTERNAL_REJECTED', 'CEB604 100 海关退单 → rejected');
    const pBad = adapter.parseReceipt(ceb604({ returnStatus: '120', returnInfo: '缺编号' }), 200);
    ok(!pBad.ok && pBad.code === 'EXTERNAL_RECEIPT_INVALID', 'CEB604 120 但缺 invtNo → 无效回执');
    const pLegacy = adapter.parseReceipt('{"receiptNo":"LEGACY-1","status":"accepted"}', 200);
    ok(pLegacy.ok && pLegacy.receipt.status === 'submitted', '兼容报关行包装的简单 JSON 回执');
    const noCred = await adapter.submitDeclaration(Object.assign({}, FULL_BATCH, { batchNo: 'CUS-2026-9002' }), { env: {} });
    ok(!noCred.ok && noCred.code === 'NO_CREDENTIAL', '未配置通道时返回 NO_CREDENTIAL，不发请求不伪造回执');

    section('B. API：未配置自动申报通道时的诚实边界');
    const un = await request(PORT, 'GET', '/api/customs/adapter', undefined, token);
    ok(un.status === 200 && un.body.ok && un.body.configured === false && un.body.mode === 'manual', 'GET /api/customs/adapter 返回未配置状态');
    const b1 = await addBatch();
    const dec0 = await request(PORT, 'POST', '/api/customs/declare', { id: b1.id }, token);
    ok(dec0.status === 412 && dec0.body.code === 'NO_CREDENTIAL', '未配置时提交返回 412 NO_CREDENTIAL', dec0.status + ':' + dec0.body.code);
    let list = await request(PORT, 'GET', '/api/customs/list', undefined, token);
    let rec1 = list.body.batches.find(x => x.id === b1.id);
    ok(rec1.status === 'draft' && rec1.officialReceipt === false && !(rec1.declarationAttempts || []).length, 'NO_CREDENTIAL 不改状态、不产生假提交记录');
    const r0 = await request(PORT, 'POST', '/api/customs/retry', { id: b1.id }, token);
    ok(r0.status === 400 && r0.body.code === 'NO_FAILED_ATTEMPT', '没有失败记录时重试返回 NO_FAILED_ATTEMPT');
    const thin = await request(PORT, 'POST', '/api/customs/add', { items: [{ nameCn: '测试品', nameEn: 'Test item', qty: 1, weightKg: 0.2, amountUsd: 10 }] }, token);
    const decThin = await request(PORT, 'POST', '/api/customs/declare', { id: thin.body.batch.id }, token);
    ok(decThin.status === 400 && decThin.body.code === 'INCOMPLETE', '资料不完整拒绝外部申报并列出缺项');

    section('C. API：人工录入官方回执（离线报关行回执）');
    const noNo = await request(PORT, 'POST', '/api/customs/receipt', { id: b1.id, receiptNo: '   ', status: 'submitted' }, token);
    ok(noNo.status === 400 && noNo.body.code === 'INVALID', '没有官方回执号不允许推进状态');
    const man1 = await request(PORT, 'POST', '/api/customs/receipt', { id: b1.id, receiptNo: '15012026E000000099', status: 'submitted', declaredAt: '2026-12-20T10:00:00Z', message: '报关行回执原件存档 A-01' }, token);
    ok(man1.status === 200 && man1.body.ok && man1.body.batch.status === 'submitted' && man1.body.officialReceipt === true && man1.body.officialReceiptNo === '15012026E000000099', '人工录入官方回执后状态变为已申报且带官方回执号');
    ok(man1.body.declarationSource === 'manual-official-receipt' && /人工录入/.test(man1.body.note || ''), '人工回执明确标注来源，不冒称自动核验');
    const updLocked = await request(PORT, 'POST', '/api/customs/update', { id: b1.id, note: 'try edit' }, token);
    ok(updLocked.status === 409 && updLocked.body.code === 'LOCKED', '取得回执后批次锁定不可改');
    const manRel = await request(PORT, 'POST', '/api/customs/receipt', { id: b1.id, receiptNo: '15012026E000000099', status: 'released', releasedAt: '2026-12-20T11:00:00Z' }, token);
    ok(manRel.status === 200 && manRel.body.batch.status === 'released' && manRel.body.officialReceipt === true, '已申报批次可补录官方放行回执');
    list = await request(PORT, 'GET', '/api/customs/list', undefined, token);
    rec1 = list.body.batches.find(x => x.id === b1.id);
    ok((rec1.declarationAttempts || []).length === 2 && rec1.declarationAttempts.every(a => a.status === 'accepted'), '人工回执事件完整保留在提交历史中');

    section('D. API：模式 A 报关行 HTTP（真实本地 CEB603/CEB604 HTTP 桩）');
    stub.state.mode = 'accepted';
    process.env.CUSTOMS_DECLARATION_MODE = 'broker_http';
    process.env.CUSTOMS_BROKER_URL = 'http://127.0.0.1:' + stub.port + '/declare';
    process.env.CUSTOMS_BROKER_TOKEN = 'test-broker-token';
    process.env.CUSTOMS_BROKER_FORMAT = 'xml';
    process.env.CUSTOMS_CEB_SIGNATURE_MODE = 'gateway';
    const ad1 = await request(PORT, 'GET', '/api/customs/adapter', undefined, token);
    ok(ad1.body.configured === true && ad1.body.mode === 'broker_http' && ad1.body.format === 'xml' && ad1.body.signatureMode === 'gateway', '配置 broker_http 后 adapter 状态为已配置');
    const bMissing = await addBatch({ customsCode: '', dxpId: '', ebpCode: '' });
    const decMissing = await request(PORT, 'POST', '/api/customs/declare', { id: bMissing.id }, token);
    ok(decMissing.status === 400 && decMissing.body.code === 'CEB_FIELDS_MISSING' && Array.isArray(decMissing.body.missing) && decMissing.body.missing.length >= 3, 'CEB603 必填资料缺失时拒绝发送并列出缺项', decMissing.body.code);
    const b2 = await addBatch();
    const dec2 = await request(PORT, 'POST', '/api/customs/declare', { id: b2.id }, token);
    ok(dec2.status === 200 && dec2.body.ok && dec2.body.batch.status === 'submitted' && dec2.body.officialReceipt === true, 'CEB604 120 海关入库回执才把批次变为已申报', dec2.status + ':' + dec2.body.code);
    ok(dec2.body.officialReceiptNo === '15012026E000000001' && dec2.body.declarationSource === 'broker_http', '批次记录 CEB604 invtNo 与 adapter 来源');
    const got = stub.state.received[stub.state.received.length - 1];
    ok(got && got.headers.authorization === 'Bearer test-broker-token' && got.headers['idempotency-key'] === 'guixin-9610-' + b2.batchNo && got.headers['x-guixin-signature-mode'] === 'gateway', 'HTTP 请求头带认证、幂等键与签名模式');
    ok(got && got.headers['content-type'].includes('application/xml') && /<ceb:CEB603Message\b/.test(got.raw) && /<ceb:InventoryHead>/.test(got.raw) && /<ceb:tradeMode>9610<\/ceb:tradeMode>/.test(got.raw) && /<ceb:BaseTransfer>/.test(got.raw), '发送的是 CEB603Message XML 而不是自造结构');
    ok(got && typeof got.raw === 'string' && !got.raw.includes('test-broker-token') && got.raw.includes('规芯测试平台'), 'Token 不进入请求体，业务抬头完整');
    list = await request(PORT, 'GET', '/api/customs/list', undefined, token);
    const rec2 = list.body.batches.find(x => x.id === b2.id);
    ok(rec2.declarationAttempts.length === 1 && rec2.declarationAttempts[0].status === 'accepted' && rec2.declarationAttempts[0].request.includes('<ceb:CEB603Message') && rec2.declarationAttempts[0].response.includes('<ceb:CEB604Message') && rec2.declarationAttempts[0].response.includes('15012026E000000001'), '批次保留 CEB603 原始请求与 CEB604 原始回执');
    const retryOk = await request(PORT, 'POST', '/api/customs/retry', { id: b2.id }, token);
    ok(retryOk.status === 409 && retryOk.body.code === 'BAD_TRANSITION', '已成功批次禁止重试');

    section('E. API：待回执 / 退单 / 重试幂等');
    stub.state.mode = 'pending';
    const bPending = await addBatch({ items: [Object.assign({}, FULL_BATCH.items[0], { orderNo: 'ORD-CUS-0001' })] });
    const decPending = await request(PORT, 'POST', '/api/customs/declare', { id: bPending.id }, token);
    ok(decPending.status === 202 && decPending.body.code === 'CEB_RECEIPT_PENDING', 'CEB604 3 发送成功回执保持草稿并返回 202 待回执', decPending.status + ':' + decPending.body.code);
    list = await request(PORT, 'GET', '/api/customs/list', undefined, token);
    let recP = list.body.batches.find(x => x.id === bPending.id);
    ok(recP.status === 'draft' && recP.officialReceipt === false && recP.declarationAttempts[0].status === 'pending', '待回执不改变批次状态，尝试标记 pending');
    stub.state.mode = 'accepted';
    const retryPending = await request(PORT, 'POST', '/api/customs/retry', { id: bPending.id }, token);
    ok(retryPending.status === 200 && retryPending.body.batch.status === 'submitted', '待回执后重试取得 120 入库回执并更新状态');

    stub.state.mode = 'rejected';
    const b3 = await addBatch();
    const decFail = await request(PORT, 'POST', '/api/customs/declare', { id: b3.id }, token);
    ok(decFail.status === 400 && decFail.body.code === 'EXTERNAL_REJECTED', 'CEB604 100 海关退单返回 EXTERNAL_REJECTED，不报成功', decFail.status + ':' + decFail.body.code);
    list = await request(PORT, 'GET', '/api/customs/list', undefined, token);
    let rec3 = list.body.batches.find(x => x.id === b3.id);
    ok(rec3.status === 'draft' && rec3.officialReceipt === false && rec3.declarationAttempts.length === 1 && rec3.declarationAttempts[0].status === 'rejected', '退单后批次保持草稿且拒绝记录已落库');
    ok(rec3.declarationAttempts[0].response.includes('<ceb:returnStatus>100</ceb:returnStatus>') && rec3.declarationAttempts[0].response.includes('退单'), '退单记录保留 CEB604 原始 returnStatus/returnInfo');
    stub.state.mode = 'accepted';
    const decRetry = await request(PORT, 'POST', '/api/customs/retry', { id: b3.id }, token);
    ok(decRetry.status === 200 && decRetry.body.ok && decRetry.body.batch.status === 'submitted', '重试成功后取得官方回执并更新状态');
    const got2 = stub.state.received[stub.state.received.length - 1];
    const got1 = stub.state.received.find(r => r.raw.includes(b3.batchNo));
    ok(got1 && got2 && got1.headers['idempotency-key'] === got2.headers['idempotency-key'], '重试复用同一批次幂等键，避免上游重复申报');
    list = await request(PORT, 'GET', '/api/customs/list', undefined, token);
    rec3 = list.body.batches.find(x => x.id === b3.id);
    ok(rec3.declarationAttempts.length === 2 && rec3.declarationAttempts[0].status === 'rejected' && rec3.declarationAttempts[1].status === 'accepted', '退单与成功两次尝试都保留');

    section('F. API：无效回执 / 断网 / 模式 B 单一窗口 + 电子签名服务');
    stub.state.mode = 'invalid';
    const b4 = await addBatch();
    const decInvalid = await request(PORT, 'POST', '/api/customs/declare', { id: b4.id }, token);
    ok(decInvalid.status === 502 && decInvalid.body.code === 'EXTERNAL_RECEIPT_INVALID', 'CEB604 缺 invtNo 返回 EXTERNAL_RECEIPT_INVALID', decInvalid.status + ':' + decInvalid.body.code);
    list = await request(PORT, 'GET', '/api/customs/list', undefined, token);
    let rec4 = list.body.batches.find(x => x.id === b4.id);
    ok(rec4.status === 'draft' && rec4.declarationAttempts.length === 1 && rec4.declarationAttempts[0].status === 'failed', '无效回执不改状态且保留尝试');
    stub.state.mode = 'closed';
    const b5 = await addBatch();
    const decNet = await request(PORT, 'POST', '/api/customs/declare', { id: b5.id }, token);
    ok(decNet.status === 502 && decNet.body.code === 'EXTERNAL_FAILED', '网络中断返回 EXTERNAL_FAILED，批次保持草稿', decNet.status + ':' + decNet.body.code);
    list = await request(PORT, 'GET', '/api/customs/list', undefined, token);
    const rec5 = list.body.batches.find(x => x.id === b5.id);
    ok(rec5.status === 'draft' && rec5.declarationAttempts.length === 1 && rec5.declarationAttempts[0].status === 'failed' && rec5.declarationAttempts[0].request.includes('CEB603Message'), '网络失败也保留原始 CEB603 请求');

    stub.state.mode = 'accepted';
    process.env.CUSTOMS_DECLARATION_MODE = 'single_window_http';
    process.env.CUSTOMS_SINGLE_WINDOW_URL = 'http://127.0.0.1:' + stub.port + '/single-window';
    process.env.CUSTOMS_SINGLE_WINDOW_TOKEN = 'test-sw-token';
    process.env.CUSTOMS_SINGLE_WINDOW_FORMAT = 'xml';
    process.env.CUSTOMS_CEB_SIGNATURE_MODE = 'signer_http';
    process.env.CUSTOMS_CEB_SIGNER_URL = 'http://127.0.0.1:' + stub.port + '/sign';
    process.env.CUSTOMS_CEB_SIGNER_TOKEN = 'test-signer-token';
    const b6 = await addBatch();
    const decSigned = await request(PORT, 'POST', '/api/customs/declare', { id: b6.id }, token);
    ok(decSigned.status === 200 && decSigned.body.ok && decSigned.body.batch.status === 'submitted' && decSigned.body.officialReceiptNo === '15012026E000000001', '模式 B 经签名服务加签后提交并解析 CEB604 成功', decSigned.status + ':' + decSigned.body.code);
    const gotSigned = stub.state.received[stub.state.received.length - 1];
    ok(gotSigned && gotSigned.headers.authorization === 'Bearer test-sw-token' && gotSigned.headers['x-guixin-signature-mode'] === 'signer_http' && /<ds:Signature\b/.test(gotSigned.raw) && /<ds:SignatureValue>TEST-SIGNATURE-VALUE<\/ds:SignatureValue>/.test(gotSigned.raw), '模式 B 实际发送带 ds:Signature 的已签名 CEB603 XML');
    const signReq = stub.state.signed[stub.state.signed.length - 1];
    ok(signReq && signReq.headers.authorization === 'Bearer test-signer-token' && /<ceb:CEB603Message\b/.test(signReq.raw), '电子签名服务收到 CEB603 XML 并使用独立签名令牌');
    process.env.CUSTOMS_CEB_SIGNER_URL = 'http://127.0.0.1:1/sign';
    const b7 = await addBatch();
    const decSigFail = await request(PORT, 'POST', '/api/customs/declare', { id: b7.id }, token);
    ok(decSigFail.status === 502 && decSigFail.body.code === 'CEB_SIGNATURE_FAILED', '签名服务不可达返回 CEB_SIGNATURE_FAILED，不发送未签名报文', decSigFail.status + ':' + decSigFail.body.code);

    const disk = JSON.parse(fs.readFileSync(path.join(DATA, 'customs.json'), 'utf8'));
    ok(disk.every(b => b.officialReceipt === false || !!b.officialReceiptNo), '落盘数据满足：有 officialReceipt=true 必有官方回执号');
    ok(!JSON.stringify(disk).includes('test-broker-token') && !JSON.stringify(disk).includes('test-sw-token') && !JSON.stringify(disk).includes('test-signer-token'), '认证 Token 不出现在任何落盘数据中');

    section('G. 旧本地人工标记兼容性仍保留但明确非官方');
    const b8 = await addBatch();
    const legacy = await request(PORT, 'POST', '/api/customs/submit', { id: b8.id }, token);
    ok(legacy.status === 200 && legacy.body.batch.status === 'submitted' && legacy.body.officialReceipt === false && legacy.body.declarationSource === 'local-manual-state', '旧接口仍明确标为本地人工状态、无官方回执');
  } catch (e) {
    fail++;
    console.log('  ❌ 未捕获异常：' + (e && e.stack || e));
  } finally {
    restoreEnv();
    try { server.closeAllConnections(); server.close(); } catch (e) {}
    try { stub.server.closeAllConnections(); stub.server.close(); } catch (e) {}
  }
  console.log('\n============================================');
  console.log('9610 CEB603/CEB604 外部申报：通过 ' + pass + ' / 失败 ' + fail);
  console.log('============================================');
  if (fail) process.exitCode = 1;
})();
