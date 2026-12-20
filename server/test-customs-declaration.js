// ============================================================
// test-customs-declaration.js — 9610 外部申报适配器与官方回执闭环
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

function startStub() {
  return new Promise(resolve => {
    const state = { mode: 'accepted', received: [] };
    const s = http.createServer((req, res) => {
      let raw = '';
      req.on('data', c => raw += c);
      req.on('end', () => {
        state.received.push({ url: req.url, headers: req.headers, raw });
        if (state.mode === 'accepted') {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ ok: true, receiptNo: 'OFFICIAL-9610-9001', status: 'submitted', declaredAt: '2026-12-20T08:00:00Z', message: 'accepted by broker' }));
        }
        if (state.mode === 'released') {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ data: { receiptNo: 'OFFICIAL-9610-9002', status: 'released', declaredAt: '2026-12-20T08:00:00Z', releasedAt: '2026-12-20T09:00:00Z' } }));
        }
        if (state.mode === 'xml') {
          res.writeHead(200, { 'Content-Type': 'application/xml; charset=utf-8' });
          return res.end('<?xml version="1.0"?><Response><receiptNo>OFFICIAL-XML-9003</receiptNo><status>submitted</status><declaredAt>2026-12-20T08:00:00Z</declaredAt><message>xml accepted</message></Response>');
        }
        if (state.mode === 'rejected') {
          res.writeHead(422, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ error: 'HS code not accepted by broker', code: 'HS_INVALID' }));
        }
        if (state.mode === 'invalid') {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ ok: true, message: 'got it, no receipt number' }));
        }
        if (state.mode === 'closed') {
          req.socket.destroy();
          return;
        }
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
  items: [{
    orderNo: 'ORD-CUS-0001', sku: 'SKU-CUS-1', hsCode: '7117.19', nameCn: '金属饰品',
    nameEn: 'Base metal ornament', qty: 2, unit: '件', weightKg: 0.5, amountUsd: 40,
    destCountry: 'US', model: '5cm', brand: 'No Brand', unitPrice: 20, grossWeightKg: 0.6, originCountry: '中国'
  }]
};

(async function main() {
  const stub = await startStub();
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const PORT = server.address().port;
  const BASE_ENV = {
    CUSTOMS_DECLARATION_MODE: process.env.CUSTOMS_DECLARATION_MODE,
    CUSTOMS_BROKER_URL: process.env.CUSTOMS_BROKER_URL,
    CUSTOMS_BROKER_TOKEN: process.env.CUSTOMS_BROKER_TOKEN,
    CUSTOMS_BROKER_FORMAT: process.env.CUSTOMS_BROKER_FORMAT,
    CUSTOMS_SINGLE_WINDOW_URL: process.env.CUSTOMS_SINGLE_WINDOW_URL,
    CUSTOMS_SINGLE_WINDOW_TOKEN: process.env.CUSTOMS_SINGLE_WINDOW_TOKEN,
    CUSTOMS_SINGLE_WINDOW_FORMAT: process.env.CUSTOMS_SINGLE_WINDOW_FORMAT
  };
  const resetEnv = () => {
    delete process.env.CUSTOMS_DECLARATION_MODE;
    delete process.env.CUSTOMS_BROKER_URL;
    delete process.env.CUSTOMS_BROKER_TOKEN;
    delete process.env.CUSTOMS_BROKER_FORMAT;
    delete process.env.CUSTOMS_SINGLE_WINDOW_URL;
    delete process.env.CUSTOMS_SINGLE_WINDOW_TOKEN;
    delete process.env.CUSTOMS_SINGLE_WINDOW_FORMAT;
  };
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

    section('A. 适配器纯逻辑');
    const st0 = adapter.adapterStatus({ env: {} });
    ok(st0.ok && st0.mode === 'manual' && st0.configured === false && /未配置/.test(st0.hint), '默认 manual 模式未配置，不冒充已对接');
    const msg = adapter.buildDeclarationMessage(Object.assign({}, FULL_BATCH, {
      batchNo: 'CUS-2026-9001', totalQty: 2, totalWeightKg: 0.5, totalAmountUsd: 40, totalGrossWeightKg: 0.6
    }));
    ok(msg.messageVersion === adapter.ADAPTER_VERSION && msg.regulatoryMode === '9610' && msg.batchNo === 'CUS-2026-9001', '报文带版本、9610 监管方式与批次号');
    ok(msg.header.domesticConsignor === '规芯测试公司' && msg.items[0].nameEn === 'Base metal ornament' && msg.items[0].unitPrice === 20, '报文带抬头与商品明细字段');
    ok(!('owner' in msg) && !('token' in msg) && !JSON.stringify(msg).includes('Bearer'), '报文不包含 owner/Token/认证头');
    const xml = adapter.serializeMessage(Object.assign({}, msg, { header: Object.assign({}, msg.header, { marks: 'A&B <x>' }) }), 'xml');
    ok(xml.includes('<CustomsDeclaration') && xml.includes('A&amp;B &lt;x&gt;') && xml.includes('<nameEn>Base metal ornament</nameEn>'), 'XML 序列化正确转义并包含明细');
    const pr = adapter.parseReceipt('{"receiptNo":"R-1","status":"accepted","declaredAt":"2026-12-20T08:00:00Z"}', 200);
    ok(pr.ok && pr.receipt.receiptNo === 'R-1' && pr.receipt.status === 'submitted', '解析 JSON 官方回执 accepted→submitted');
    const px = adapter.parseReceipt('<?xml version="1.0"?><Response><receiptNo>R-XML</receiptNo><status>released</status><declaredAt>2026-12-20T08:00:00Z</declaredAt></Response>', 200);
    ok(px.ok && px.receipt.receiptNo === 'R-XML' && px.receipt.status === 'released' && !!px.receipt.releasedAt, '解析 XML 放行回执');
    const bad = adapter.parseReceipt('{"ok":true,"message":"no receipt"}', 200);
    ok(!bad.ok && bad.error.code === 'RECEIPT_NO_MISSING', '缺少官方回执号被判定无效');
    const noCred = await adapter.submitDeclaration(Object.assign({}, FULL_BATCH, { batchNo: 'CUS-2026-9002' }), { env: {} });
    ok(!noCred.ok && noCred.code === 'NO_CREDENTIAL', '未配置通道时返回 NO_CREDENTIAL，不发请求不伪造回执');

    section('B. API：未配置外部通道时的诚实边界');
    const un = await request(PORT, 'GET', '/api/customs/adapter', undefined, token);
    ok(un.status === 200 && un.body.ok && un.body.configured === false && un.body.mode === 'manual', 'GET /api/customs/adapter 返回当前未配置状态');
    const b1 = await addBatch();
    const dec0 = await request(PORT, 'POST', '/api/customs/declare', { id: b1.id }, token);
    ok(dec0.status === 412 && dec0.body.code === 'NO_CREDENTIAL', '未配置时提交外部申报返回 412 NO_CREDENTIAL，不伪造已申报', dec0.status + ':' + dec0.body.code);
    let list = await request(PORT, 'GET', '/api/customs/list', undefined, token);
    let rec1 = (list.body.batches || []).find(x => x.id === b1.id);
    ok(rec1.status === 'draft' && rec1.officialReceipt === false && rec1.officialReceiptNo === null && !(rec1.declarationAttempts || []).length, 'NO_CREDENTIAL 不改状态、不产生假提交记录');
    const r0 = await request(PORT, 'POST', '/api/customs/retry', { id: b1.id }, token);
    ok(r0.status === 400 && r0.body.code === 'NO_FAILED_ATTEMPT', '没有失败记录时重试返回 NO_FAILED_ATTEMPT', r0.body.code);
    const thin = await request(PORT, 'POST', '/api/customs/add', { items: [{ nameCn: '测试品', nameEn: 'Test item', qty: 1, weightKg: 0.2, amountUsd: 10 }] }, token);
    const decThin = await request(PORT, 'POST', '/api/customs/declare', { id: thin.body.batch.id }, token);
    ok(decThin.status === 400 && decThin.body.code === 'INCOMPLETE', '资料不完整拒绝外部申报并列出缺项', decThin.body.code);

    section('C. API：人工录入官方回执（离线报关行回执）');
    const noNo = await request(PORT, 'POST', '/api/customs/receipt', { id: b1.id, receiptNo: '   ', status: 'submitted' }, token);
    ok(noNo.status === 400 && noNo.body.code === 'INVALID', '没有官方回执号不允许推进状态', noNo.body.code);
    const man1 = await request(PORT, 'POST', '/api/customs/receipt', { id: b1.id, receiptNo: 'MANUAL-OFFICIAL-001', status: 'submitted', declaredAt: '2026-12-20T10:00:00Z', message: '报关行回执原件存档 A-01' }, token);
    ok(man1.status === 200 && man1.body.ok && man1.body.batch.status === 'submitted' && man1.body.officialReceipt === true && man1.body.officialReceiptNo === 'MANUAL-OFFICIAL-001', '人工录入官方回执后状态变为已申报且带官方回执号');
    ok(man1.body.declarationSource === 'manual-official-receipt' && /人工录入/.test(man1.body.note || ''), '人工回执明确标注来源，不冒称自动核验');
    const updLocked = await request(PORT, 'POST', '/api/customs/update', { id: b1.id, note: 'try edit' }, token);
    ok(updLocked.status === 409 && updLocked.body.code === 'LOCKED', '取得回执后批次锁定不可改', updLocked.body.code);
    const manRel = await request(PORT, 'POST', '/api/customs/receipt', { id: b1.id, receiptNo: 'MANUAL-OFFICIAL-001', status: 'released', releasedAt: '2026-12-20T11:00:00Z' }, token);
    ok(manRel.status === 200 && manRel.body.batch.status === 'released' && manRel.body.officialReceipt === true, '已申报批次可补录官方放行回执');
    list = await request(PORT, 'GET', '/api/customs/list', undefined, token);
    rec1 = list.body.batches.find(x => x.id === b1.id);
    ok((rec1.declarationAttempts || []).length === 2 && rec1.declarationAttempts.every(a => a.status === 'accepted'), '人工回执事件完整保留在提交历史中');

    section('D. API：模式 A 报关行 HTTP（真实本地 HTTP 桩）');
    stub.state.mode = 'accepted';
    process.env.CUSTOMS_DECLARATION_MODE = 'broker_http';
    process.env.CUSTOMS_BROKER_URL = 'http://127.0.0.1:' + stub.port + '/declare';
    process.env.CUSTOMS_BROKER_TOKEN = 'test-broker-token';
    process.env.CUSTOMS_BROKER_FORMAT = 'json';
    const ad1 = await request(PORT, 'GET', '/api/customs/adapter', undefined, token);
    ok(ad1.body.configured === true && ad1.body.mode === 'broker_http' && ad1.body.format === 'json', '配置 broker_http 后 adapter 状态为已配置');
    const b2 = await addBatch();
    const dec2 = await request(PORT, 'POST', '/api/customs/declare', { id: b2.id }, token);
    ok(dec2.status === 200 && dec2.body.ok && dec2.body.batch.status === 'submitted' && dec2.body.officialReceipt === true, '外部申报成功且返回官方回执后状态才变为已申报', dec2.status + ':' + dec2.body.code);
    ok(dec2.body.officialReceiptNo === 'OFFICIAL-9610-9001' && dec2.body.declarationSource === 'broker_http', '批次记录官方回执号与 adapter 来源');
    const got = stub.state.received[stub.state.received.length - 1];
    ok(got && got.headers.authorization === 'Bearer test-broker-token', '真实 HTTP 请求携带 Bearer 认证头');
    ok(got && got.headers['idempotency-key'] === 'guixin-9610-' + b2.batchNo, '真实 HTTP 请求带批次幂等键');
    let sent; try { sent = JSON.parse(got.raw); } catch (e) { sent = null; }
    ok(sent && sent.regulatoryMode === '9610' && sent.batchNo === b2.batchNo && sent.items[0].hsCode === '7117.19', '发送的是规范化 9610 申报报文而不是原草稿对象');
    ok(got && got.raw.indexOf('test-broker-token') < 0, 'Token 不进入请求体/落盘报文');
    list = await request(PORT, 'GET', '/api/customs/list', undefined, token);
    const rec2 = list.body.batches.find(x => x.id === b2.id);
    ok(rec2.declarationAttempts.length === 1 && rec2.declarationAttempts[0].status === 'accepted' && rec2.declarationAttempts[0].request.includes('9610') && rec2.declarationAttempts[0].response.includes('OFFICIAL-9610-9001'), '批次保留原始请求与官方回执响应');
    const retryOk = await request(PORT, 'POST', '/api/customs/retry', { id: b2.id }, token);
    ok(retryOk.status === 409 && retryOk.body.code === 'BAD_TRANSITION', '已成功批次禁止重试', retryOk.body.code);

    section('E. API：失败保留证据、重试复用幂等键');
    stub.state.mode = 'rejected';
    const b3 = await addBatch();
    const decFail = await request(PORT, 'POST', '/api/customs/declare', { id: b3.id }, token);
    ok(decFail.status === 400 && decFail.body.code === 'EXTERNAL_REJECTED', '外部拒绝返回 EXTERNAL_REJECTED，不报成功', decFail.status + ':' + decFail.body.code);
    list = await request(PORT, 'GET', '/api/customs/list', undefined, token);
    let rec3 = list.body.batches.find(x => x.id === b3.id);
    ok(rec3.status === 'draft' && rec3.officialReceipt === false && rec3.declarationAttempts.length === 1 && rec3.declarationAttempts[0].status === 'rejected', '外部拒绝后批次保持草稿且错误尝试已落库');
    ok(rec3.declarationAttempts[0].httpStatus === 422 && rec3.declarationAttempts[0].response.includes('HS code not accepted') && rec3.declarationAttempts[0].request.includes(b3.batchNo), '拒绝记录保留 HTTP 状态、原始请求与错误响应');
    stub.state.mode = 'accepted';
    const decRetry = await request(PORT, 'POST', '/api/customs/retry', { id: b3.id }, token);
    ok(decRetry.status === 200 && decRetry.body.ok && decRetry.body.batch.status === 'submitted', '重试成功后取得官方回执并更新状态');
    const got2 = stub.state.received[stub.state.received.length - 1];
    const got1 = stub.state.received.find(r => r.raw.includes(b3.batchNo));
    ok(got1 && got2 && got1.headers['idempotency-key'] === got2.headers['idempotency-key'], '重试复用同一批次幂等键，避免上游重复申报');
    list = await request(PORT, 'GET', '/api/customs/list', undefined, token);
    rec3 = list.body.batches.find(x => x.id === b3.id);
    ok(rec3.declarationAttempts.length === 2 && rec3.declarationAttempts[0].status === 'rejected' && rec3.declarationAttempts[1].status === 'accepted', '失败与成功两次尝试都保留');

    section('F. API：无效回执 / 网络失败 / 模式 B 单一窗口 XML');
    stub.state.mode = 'invalid';
    const b4 = await addBatch();
    const decInvalid = await request(PORT, 'POST', '/api/customs/declare', { id: b4.id }, token);
    ok(decInvalid.status === 502 && decInvalid.body.code === 'EXTERNAL_RECEIPT_INVALID', '响应缺少回执号返回 EXTERNAL_RECEIPT_INVALID', decInvalid.status + ':' + decInvalid.body.code);
    list = await request(PORT, 'GET', '/api/customs/list', undefined, token);
    let rec4 = list.body.batches.find(x => x.id === b4.id);
    ok(rec4.status === 'draft' && rec4.declarationAttempts.length === 1 && rec4.declarationAttempts[0].status === 'failed', '无效回执不改状态且保留尝试');
    stub.state.mode = 'closed';
    const b5 = await addBatch();
    const decNet = await request(PORT, 'POST', '/api/customs/declare', { id: b5.id }, token);
    ok(decNet.status === 502 && decNet.body.code === 'EXTERNAL_FAILED', '网络中断返回 EXTERNAL_FAILED，批次保持草稿', decNet.status + ':' + decNet.body.code);
    list = await request(PORT, 'GET', '/api/customs/list', undefined, token);
    const rec5 = list.body.batches.find(x => x.id === b5.id);
    ok(rec5.status === 'draft' && rec5.declarationAttempts.length === 1 && rec5.declarationAttempts[0].status === 'failed' && rec5.declarationAttempts[0].request.includes('9610'), '网络失败也保留原始请求');

    stub.state.mode = 'xml';
    process.env.CUSTOMS_DECLARATION_MODE = 'single_window_http';
    process.env.CUSTOMS_SINGLE_WINDOW_URL = 'http://127.0.0.1:' + stub.port + '/single-window';
    process.env.CUSTOMS_SINGLE_WINDOW_TOKEN = 'test-sw-token';
    process.env.CUSTOMS_SINGLE_WINDOW_FORMAT = 'xml';
    const b6 = await addBatch();
    const decXml = await request(PORT, 'POST', '/api/customs/declare', { id: b6.id }, token);
    ok(decXml.status === 200 && decXml.body.ok && decXml.body.batch.status === 'submitted' && decXml.body.officialReceiptNo === 'OFFICIAL-XML-9003', '模式 B 单一窗口 XML 请求与 XML 回执解析成功', decXml.status + ':' + decXml.body.code);
    const gotXml = stub.state.received[stub.state.received.length - 1];
    ok(gotXml && /application\/xml/.test(gotXml.headers['content-type'] || '') && gotXml.raw.startsWith('<?xml') && gotXml.raw.includes('<BatchNo>' + b6.batchNo + '</BatchNo>'), '模式 B 发送 XML 报文并带正确 Content-Type');
    process.env.CUSTOMS_SINGLE_WINDOW_URL = 'http://127.0.0.1:1/unreachable';
    const b7 = await addBatch();
    const decXmlFail = await request(PORT, 'POST', '/api/customs/declare', { id: b7.id }, token);
    ok(decXmlFail.status === 502 && decXmlFail.body.code === 'EXTERNAL_FAILED', '模式 B 通道不可达明确失败，不假成功', decXmlFail.status + ':' + decXmlFail.body.code);

    const disk = JSON.parse(fs.readFileSync(path.join(DATA, 'customs.json'), 'utf8'));
    ok(disk.every(b => b.officialReceipt === false || !!b.officialReceiptNo), '落盘数据满足：有 officialReceipt=true 必有官方回执号');
    ok(!JSON.stringify(disk).includes('test-broker-token') && !JSON.stringify(disk).includes('test-sw-token'), '认证 Token 不出现在任何落盘数据中');

    section('G. 旧本地人工标记兼容性仍保留但明确非官方');
    const b8 = await addBatch();
    const legacy = await request(PORT, 'POST', '/api/customs/submit', { id: b8.id }, token);
    ok(legacy.status === 200 && legacy.body.batch.status === 'submitted' && legacy.body.officialReceipt === false && legacy.body.declarationSource === 'local-manual-state', '旧接口仍明确标为本地人工状态、无官方回执');
  } catch (e) {
    fail++;
    console.log('  ❌ 未捕获异常：' + (e && e.stack || e));
  } finally {
    resetEnv();
    try { server.closeAllConnections(); server.close(); } catch (e) {}
    try { stub.server.closeAllConnections(); stub.server.close(); } catch (e) {}
    for (const k of Object.keys(BASE_ENV)) {
      if (BASE_ENV[k] === undefined) delete process.env[k]; else process.env[k] = BASE_ENV[k];
    }
  }
  console.log('\n============================================');
  console.log('9610 外部申报适配器：通过 ' + pass + ' / 失败 ' + fail);
  console.log('============================================');
  if (fail) process.exitCode = 1;
})();
