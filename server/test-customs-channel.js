// ============================================================
// test-customs-channel.js — 平台级报关通道金库 + CEB603 导出 / CEB604 回执导入 / 八同原则汇总
// ============================================================
'use strict';
require('./test-setup');
process.env.SSO_SECRET = process.env.SSO_SECRET || 'customs-channel-test-sso';
const { dataDir: DATA } = require('./test-isolate');
const http = require('http');
const fs = require('fs');
const path = require('path');
const channel = require('./customs-channel-config');
const { server } = require('./platform-api');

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
    const state = { mode: 'accepted', received: [] };
    const s = http.createServer((req, res) => {
      let raw = '';
      req.on('data', c => raw += c);
      req.on('end', () => {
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
        if (state.mode === 'pending') {
          res.writeHead(200, { 'Content-Type': 'application/xml; charset=utf-8' });
          return res.end(xml('3', '', '发送海关成功', '20261220160000000'));
        }
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end('{"error":"unexpected mode"}');
      });
    });
    s.listen(0, '127.0.0.1', () => resolve({ state, port: s.address().port, server: s }));
  });
}

const FULL_BATCH = {
  declareType: '清单核放', carrier: '燕文', trackingNos: ['YT-CH-0001'],
  domesticConsignor: '规芯测试公司', domesticConsignorCode: '91360000TEST000001',
  overseasConsignee: 'Demo Buyer', overseasAddress: '1 Main St, Los Angeles, CA 90001, US',
  ecommerceEnterprise: '规芯测试公司', ecommercePlatform: 'Shopify', logisticsEnterprise: '燕文',
  tradeCountry: 'US', originCountry: '中国', batchDestCountry: 'US',
  transportMode: '空运', tradeTerms: 'FOB', currency: 'USD',
  grossWeightKg: 1.2, packageCount: 1, packageType: '纸箱',
  invoiceNo: 'INV-CH-001', contractNo: 'CT-CH-001', destinationPort: 'Los Angeles', marks: 'N/M',
  customsCode: '1500', portCode: '1501', podCode: 'LAX',
  ebpCode: 'PLAT001', ebpName: '规芯测试平台', logisticsCode: 'LOG001', logisticsName: '燕文',
  agentCode: '91360000TEST000001', agentName: '规芯测试公司', ebcCode: '91360000TEST000001', ebcName: '规芯测试公司',
  ownerCode: 'NO', ownerName: '规芯测试公司', dxpId: 'DXP0000000001',
  exportDate: '2026-12-20', statisticsFlag: 'B', freight: 0, insuredFee: 0, note: '平台通道测试',
  items: [{
    orderNo: 'ORD-CH-0001', sku: 'SKU-CH-1', hsCode: '7117190000', nameCn: '金属饰品',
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
  for (const k of ENV_KEYS) delete process.env[k];
  try {
    section('A. 平台报关通道加密金库（校验 / 加密落盘 / 不回显）');
    const init = channel.getMasked();
    ok(init.ok && init.configured === false && init.mode === 'manual' && init.hasBrokerToken === false, '默认未配置、manual 模式、无令牌');
    ok(init.authorizationOnly === true && init.platformIsDeclarant === false && /不作为.*申报主体/.test(init.authorizationNote || '') && /不作为.*申报主体/.test(channel.AUTHORIZATION_NOTE || ''), '授权通道配置明确平台只做授权集成、不是申报主体');
    ok(channel.save({ mode: 'auto_fake' }).code === 'INVALID', '拒绝未知通道模式');
    ok(channel.save({ mode: 'broker_http' }).code === 'INVALID', 'broker_http 缺网关地址/令牌被拒绝');
    ok(channel.save({ mode: 'single_window_http', singleWindowUrl: 'http://127.0.0.1:1/sw' }).code === 'INVALID', 'single_window_http 缺访问令牌被拒绝');
    ok(channel.save({ mode: 'manual', signatureMode: 'signer_http' }).code === 'INVALID', 'signer_http 缺签名服务地址/令牌被拒绝');
    ok(channel.save({ mode: 'manual', brokerUrl: 'ftp://bad.example' }).code === 'INVALID', '拒绝非 http/https 网关地址');
    ok(channel.save({ mode: 'manual', brokerToken: 'bad<token' }).code === 'INVALID', '拒绝含不安全字符的令牌');
    ok(channel.save({ mode: 'manual', format: 'yaml' }).code === 'INVALID', '拒绝不支持的报文格式');
    const brokerUrl = 'http://127.0.0.1:' + stub.port + '/declare';
    const saved = channel.save({
      mode: 'broker_http', format: 'xml', signatureMode: 'gateway',
      dxpId: 'DXP0000000001', copCode: 'COP001', copName: '测试报关行',
      brokerUrl, brokerToken: 'test-broker-token', brokerTimeoutMs: 5000
    }, { actor: 'superadmin' });
    ok(saved.ok && saved.config.configured === true && saved.config.mode === 'broker_http' && saved.config.hasBrokerToken === true, '保存报关行通道配置成功并返回脱敏视图');
    ok(!JSON.stringify(saved).includes('test-broker-token'), '保存响应不包含令牌明文');
    const diskText = fs.readFileSync(path.join(DATA, 'customs_channel.json'), 'utf8');
    ok(diskText.includes('brokerTokenEnc') && !diskText.includes('test-broker-token') && /"brokerTokenEnc":\s*"v[12]\./.test(diskText), '落盘令牌为 AES 密文，无明文');
    const resolved = channel.resolve();
    ok(resolved.mode === 'broker_http' && resolved.brokerUrl === brokerUrl && resolved.brokerToken === 'test-broker-token' && resolved.dxpId === 'DXP0000000001', 'resolve 运行时能解密得到通道配置');
    const kept = channel.save({ mode: 'manual' });
    ok(kept.ok && kept.config.mode === 'manual' && kept.config.hasBrokerToken === true && kept.config.brokerUrl === brokerUrl, '编辑配置不重复填令牌时保留原加密令牌');
    ok(channel.save({ mode: 'broker_http' }).ok === true && channel.resolve().brokerToken === 'test-broker-token', '切回报关行模式仍复用已保存令牌');

    section('B. HTTP：平台报关通道权限与运行时生效');
    const saLogin = await request(PORT, 'POST', '/api/auth/login', { username: 'superadmin', password: process.env.SUPERADMIN_PWD });
    const saToken = saLogin.body && saLogin.body.token;
    ok(saLogin.status === 200 && !!saToken, '超级管理员登录成功');
    const m1 = 'customs.one@example.test', m2 = 'customs.two@example.test', pwd = 'Customs!2026';
    await request(PORT, 'POST', '/api/auth/register', { email: m1, password: pwd, displayName: '报关测试商家一' });
    await request(PORT, 'POST', '/api/auth/register', { email: m2, password: pwd, displayName: '报关测试商家二' });
    await request(PORT, 'POST', '/api/admin/authorize', { username: m1, authorized: true, paymentMethod: '演示对公', paymentAmount: 1999, plan: 'starter', months: 12 }, saToken);
    await request(PORT, 'POST', '/api/admin/authorize', { username: m2, authorized: true, paymentMethod: '演示对公', paymentAmount: 1999, plan: 'starter', months: 12 }, saToken);
    const m1Token = (await request(PORT, 'POST', '/api/auth/login', { email: m1, password: pwd })).body.token;
    const m2Token = (await request(PORT, 'POST', '/api/auth/login', { email: m2, password: pwd })).body.token;
    ok(!!m1Token && !!m2Token, '两个商家登录成功');

    const chUnauth = await request(PORT, 'GET', '/api/customs/channel', undefined, null);
    const chMerchant = await request(PORT, 'GET', '/api/customs/channel', undefined, m1Token);
    const chPostUnauth = await request(PORT, 'POST', '/api/customs/channel', { mode: 'manual' }, null);
    const chPostMerchant = await request(PORT, 'POST', '/api/customs/channel', { mode: 'manual' }, m1Token);
    ok(chUnauth.status === 401, '未登录不能读取平台报关通道配置');
    ok(chMerchant.status === 403 && chMerchant.body.code === 'FORBIDDEN', '普通商家不能读取平台报关通道配置');
    ok(chPostUnauth.status === 401, '未登录不能修改平台报关通道配置');
    ok(chPostMerchant.status === 403 && chPostMerchant.body.code === 'FORBIDDEN', '普通商家不能修改平台报关通道配置');
    const chGet = await request(PORT, 'GET', '/api/customs/channel', undefined, saToken);
    ok(chGet.status === 200 && chGet.body.ok && chGet.body.config.mode === 'broker_http' && chGet.body.config.hasBrokerToken === true, '超级管理员读取脱敏通道配置与通道状态');
    ok(chGet.body.adapter && chGet.body.adapter.configured === true && chGet.body.adapter.mode === 'broker_http', '金库配置直接驱动适配器为已配置');
    ok(!JSON.stringify(chGet.body).includes('test-broker-token'), '通道配置响应不泄露令牌');
    const chPostBad = await request(PORT, 'POST', '/api/customs/channel', { mode: 'invalid_mode' }, saToken);
    ok(chPostBad.status === 400 && chPostBad.body.code === 'INVALID', '超级管理员保存非法通道模式返回 400');
    const chPostOk = await request(PORT, 'POST', '/api/customs/channel', {
      mode: 'broker_http', format: 'xml', signatureMode: 'gateway',
      brokerUrl, brokerToken: 'test-broker-token', brokerTimeoutMs: 5000,
      dxpId: 'DXP0000000001', copCode: 'COP001', copName: '测试报关行'
    }, saToken);
    ok(chPostOk.status === 200 && chPostOk.body.ok && chPostOk.body.config.hasBrokerToken === true && !JSON.stringify(chPostOk.body).includes('test-broker-token'), '超级管理员 HTTP 保存成功且不回显令牌');
    const ad = await request(PORT, 'GET', '/api/customs/adapter', undefined, m1Token);
    ok(ad.status === 200 && ad.body.configured === true && ad.body.mode === 'broker_http', '环境变量为空时，商家端读取到的适配器由平台金库配置生效');
    const ov = await request(PORT, 'GET', '/api/admin/services/overview', undefined, saToken);
    ok(ov.status === 200 && ov.body.customs && ov.body.customs.channel && ov.body.customs.channel.configured === true && ov.body.customs.adapter.configured === true, '平台服务总览同步显示报关通道已配置');
    ok(!JSON.stringify(ov.body).includes('test-broker-token'), '平台服务总览不泄露通道令牌');

    const addBatch = async (tok, extra) => {
      const r = await request(PORT, 'POST', '/api/customs/add', Object.assign({}, FULL_BATCH, extra || {}), tok);
      if (r.status !== 200 || !r.body.ok) throw new Error('add batch failed: ' + JSON.stringify(r.body));
      return r.body.batch;
    };

    section('C. CEB603 导出（仅生成报文，不伪造已提交）');
    const b1 = await addBatch(m1Token);
    const cebUnauth = await request(PORT, 'GET', '/api/customs/ceb603?id=' + encodeURIComponent(b1.id), undefined, null);
    ok(cebUnauth.status === 401, '未登录不能导出 CEB603');
    const ceb1 = await request(PORT, 'GET', '/api/customs/ceb603?id=' + encodeURIComponent(b1.id), undefined, m1Token);
    ok(ceb1.status === 200 && ceb1.body.ok && ceb1.body.format === 'xml' && ceb1.body.batchNo === b1.batchNo, '商家可导出自己的完整批次 CEB603');
    ok(/<ceb:CEB603Message\b/.test(ceb1.body.xml) && /<ceb:tradeMode>9610<\/ceb:tradeMode>/.test(ceb1.body.xml) && /<ceb:BaseTransfer>/.test(ceb1.body.xml), '导出 XML 为 9610 CEB603Message 结构');
    ok(JSON.parse(ceb1.body.json).messageVersion === 'CEB603Message', '同时返回结构化 JSON 报文模型');
    ok(/未向海关发送/.test(ceb1.body.note || ''), '导出说明明确未向海关发送、不代表申报成功');
    const cebCross = await request(PORT, 'GET', '/api/customs/ceb603?id=' + encodeURIComponent(b1.id), undefined, m2Token);
    ok(cebCross.status === 404, '其他商家不能导出该批次的 CEB603');
    let listAfterExport = await request(PORT, 'GET', '/api/customs/list', undefined, m1Token);
    const b1After = listAfterExport.body.batches.find(x => x.id === b1.id);
    ok(b1After.status === 'draft' && b1After.officialReceipt === false && (b1After.declarationAttempts || []).length === 0, '查看 CEB603 不改变批次状态、不产生假提交记录');
    const bIncomplete = await addBatch(m1Token, { customsCode: '', dxpId: '', ebpCode: '', items: [Object.assign({}, FULL_BATCH.items[0], { hsCode: '711719' })] });
    const cebMissing = await request(PORT, 'GET', '/api/customs/ceb603?id=' + encodeURIComponent(bIncomplete.id), undefined, m1Token);
    ok(cebMissing.status === 400 && cebMissing.body.code === 'CEB_FIELDS_MISSING' && Array.isArray(cebMissing.body.missing) && cebMissing.body.missing.length >= 3, '资料不完整时拒绝导出并逐项列出缺项', cebMissing.body.code);

    section('D. 平台通道运行时申报 + CEB604 回执导入');
    stub.state.mode = 'accepted';
    const b2 = await addBatch(m1Token);
    const dec2 = await request(PORT, 'POST', '/api/customs/declare', { id: b2.id }, m1Token);
    ok(dec2.status === 200 && dec2.body.ok && dec2.body.batch.status === 'submitted' && dec2.body.batch.officialReceiptNo === '15012026E000000001', '商家通过平台金库配置的报关行通道真实提交并收到 CEB604 120 入库回执', dec2.status + ':' + dec2.body.code);
    ok(dec2.body.batch.declarationSource === 'broker_http', '批次来源记录 broker_http');
    const got = stub.state.received[stub.state.received.length - 1];
    ok(got && got.url === '/declare' && got.headers.authorization === 'Bearer test-broker-token' && /<ceb:CEB603Message\b/.test(got.raw) && /<ceb:tradeMode>9610<\/ceb:tradeMode>/.test(got.raw), '平台金库地址/令牌实际用于发送 CEB603 XML');

    const b3 = await addBatch(m1Token, { items: [Object.assign({}, FULL_BATCH.items[0], { orderNo: 'ORD-CH-0003', qty: 2, weightKg: 0.5, amountUsd: 40 })] });
    const impEmpty = await request(PORT, 'POST', '/api/customs/receipt-import', { id: b3.id, raw: '   ' }, m1Token);
    ok(impEmpty.status === 400 && impEmpty.body.code === 'INVALID', '空回执被拒绝');
    const impBig = await request(PORT, 'POST', '/api/customs/receipt-import', { id: b3.id, raw: 'x'.repeat(70000) }, m1Token);
    ok(impBig.status === 400 && impBig.body.code === 'INVALID', '超过 64KB 的回执被拒绝');
    const impCross = await request(PORT, 'POST', '/api/customs/receipt-import', { id: b3.id, raw: ceb604({ invtNo: '15012026E000000050', returnStatus: '120' }) }, m2Token);
    ok(impCross.status === 403 && impCross.body.code === 'FORBIDDEN', '其他商家不能给该批次导入回执');
    const impBad = await request(PORT, 'POST', '/api/customs/receipt-import', { id: b3.id, raw: 'not-a-receipt' }, m1Token);
    ok(impBad.status === 400 && impBad.body.code === 'EXTERNAL_RECEIPT_INVALID', '无法识别的回执被拒绝，不改变状态');
    const impInvalid = await request(PORT, 'POST', '/api/customs/receipt-import', { id: b3.id, raw: ceb604({ returnStatus: '120', invtNo: '' }) }, m1Token);
    ok(impInvalid.status === 400 && impInvalid.body.code === 'EXTERNAL_RECEIPT_INVALID', 'CEB604 120 缺清单编号被判定无效回执');
    const impPending = await request(PORT, 'POST', '/api/customs/receipt-import', { id: b3.id, raw: ceb604({ returnStatus: '3', returnInfo: '发送海关成功' }) }, m1Token);
    ok(impPending.status === 202 && impPending.body.ok === false && impPending.body.code === 'CEB_RECEIPT_PENDING', 'CEB604 3 发送成功仅记为 pending，不把批次推进为已申报', impPending.status + ':' + impPending.body.code);
    listAfterExport = await request(PORT, 'GET', '/api/customs/list', undefined, m1Token);
    let rec3 = listAfterExport.body.batches.find(x => x.id === b3.id);
    ok(rec3.status === 'draft' && rec3.officialReceipt === false && rec3.declarationAttempts.length === 1 && rec3.declarationAttempts[0].status === 'pending' && rec3.lastSubmission.code === 'CEB_RECEIPT_PENDING', '待回执记录落库且保留草稿状态');
    const thinRes = await request(PORT, 'POST', '/api/customs/add', { items: [{ nameCn: '测试品', nameEn: 'Test item', qty: 1, weightKg: 0.2, amountUsd: 10 }] }, m1Token);
    const impIncomplete = await request(PORT, 'POST', '/api/customs/receipt-import', { id: thinRes.body.batch.id, raw: ceb604({ invtNo: '15012026E000000051', returnStatus: '120' }) }, m1Token);
    ok(impIncomplete.status === 400 && impIncomplete.body.code === 'INCOMPLETE', '资料不完整的批次不能导入官方回执');
    const impRejected = await request(PORT, 'POST', '/api/customs/receipt-import', { id: b3.id, raw: ceb604({ returnStatus: '100', returnInfo: 'HS编码与品名不符，退单' }) }, m1Token);
    ok(impRejected.status === 400 && impRejected.body.ok === false && impRejected.body.code === 'EXTERNAL_REJECTED', 'CEB604 100 退单被记录为 rejected，不报成功', impRejected.status + ':' + impRejected.body.code);
    listAfterExport = await request(PORT, 'GET', '/api/customs/list', undefined, m1Token);
    rec3 = listAfterExport.body.batches.find(x => x.id === b3.id);
    ok(rec3.status === 'draft' && rec3.officialReceipt === false && rec3.declarationAttempts.length === 2 && rec3.declarationAttempts[1].status === 'rejected', '退单尝试保留且批次仍为草稿');
    const impAccepted = await request(PORT, 'POST', '/api/customs/receipt-import', { id: b3.id, raw: ceb604({ invtNo: '15012026E000000005', returnStatus: '120', returnTime: '20261220160000000', returnInfo: '海关入库' }) }, m1Token);
    ok(impAccepted.status === 200 && impAccepted.body.ok && impAccepted.body.batch.status === 'submitted' && impAccepted.body.officialReceiptNo === '15012026E000000005', '导入有效 CEB604 120 回执后批次变为已申报并记录官方清单号', impAccepted.status + ':' + impAccepted.body.code);
    ok(impAccepted.body.batch.declarationSource === 'ceb604-import' && impAccepted.body.batch.declarationProvider === 'ceb604-import' && impAccepted.body.batch.declarationAttempts.length === 3 && impAccepted.body.batch.declarationAttempts[2].status === 'accepted', '导入来源与提交历史明确记录 ceb604-import');
    ok(/请留存回执原件/.test(impAccepted.body.note || ''), '导入说明提示留存回执原件');
    const impDup = await request(PORT, 'POST', '/api/customs/receipt-import', { id: b3.id, raw: ceb604({ invtNo: '15012026E000000006', returnStatus: '120' }) }, m1Token);
    ok(impDup.status === 409 && impDup.body.code === 'BAD_TRANSITION', '已申报批次禁止重复导入入库回执');
    const impRelease = await request(PORT, 'POST', '/api/customs/receipt-import', { id: b3.id, raw: ceb604({ invtNo: '15012026E000000007', returnStatus: '800', returnTime: '20261220170500000', returnInfo: '放行' }) }, m1Token);
    ok(impRelease.status === 200 && impRelease.body.ok && impRelease.body.batch.status === 'released' && !!impRelease.body.batch.releasedAt, '已申报批次可导入 CEB604 800 放行回执并变为已放行', impRelease.status + ':' + impRelease.body.code);
    const impAfterRelease = await request(PORT, 'POST', '/api/customs/receipt-import', { id: b3.id, raw: ceb604({ invtNo: '15012026E000000008', returnStatus: '800' }) }, m1Token);
    ok(impAfterRelease.status === 409 && impAfterRelease.body.code === 'BAD_TRANSITION', '已放行批次不可重复导入回执');
    const impReleaseB2 = await request(PORT, 'POST', '/api/customs/receipt-import', { id: b2.id, raw: ceb604({ invtNo: '15012026E000000009', returnStatus: '800', returnTime: '20261220181500000' }) }, m1Token);
    ok(impReleaseB2.status === 200 && impReleaseB2.body.batch.status === 'released' && impReleaseB2.body.batch.officialReceiptNo === '15012026E000000009', '报关行通道已申报批次可继续导入放行回执');

    section('E. 八同原则汇总申报（仅已放行 + 官方回执 + 业务类型 B）');
    const bG2 = await addBatch(m1Token, { items: [Object.assign({}, FULL_BATCH.items[0], { orderNo: 'ORD-CH-G2', sku: 'SKU-CH-G2', qty: 3, weightKg: 0.8, amountUsd: 30 })] });
    const relG2 = await request(PORT, 'POST', '/api/customs/receipt', { id: bG2.id, receiptNo: 'OFFICIAL-G2-001', status: 'released', declaredAt: '2026-12-21T09:00:00Z', releasedAt: '2026-12-21T10:00:00Z' }, m1Token);
    ok(relG2.status === 200 && relG2.body.batch.status === 'released', '批次 G2 已取得人工录入的官方放行回执');
    const bG3 = await addBatch(m1Token, { customsCode: '3100', portCode: '3101', items: [Object.assign({}, FULL_BATCH.items[0], { orderNo: 'ORD-CH-G3', sku: 'SKU-CH-G3', qty: 1, weightKg: 0.2, amountUsd: 12 })] });
    await request(PORT, 'POST', '/api/customs/receipt', { id: bG3.id, receiptNo: 'OFFICIAL-G3-001', status: 'released', declaredAt: '2026-12-21T09:30:00Z', releasedAt: '2026-12-21T10:30:00Z' }, m1Token);
    const bGA = await addBatch(m1Token, { statisticsFlag: 'A', items: [Object.assign({}, FULL_BATCH.items[0], { orderNo: 'ORD-CH-A' })] });
    await request(PORT, 'POST', '/api/customs/receipt', { id: bGA.id, receiptNo: 'OFFICIAL-A-001', status: 'released', declaredAt: '2026-12-20T09:00:00Z', releasedAt: '2026-12-20T10:00:00Z' }, m1Token);
    const bNov = await addBatch(m1Token, { exportDate: '2026-11-29', items: [Object.assign({}, FULL_BATCH.items[0], { orderNo: 'ORD-CH-NOV' })] });
    await request(PORT, 'POST', '/api/customs/receipt', { id: bNov.id, receiptNo: 'OFFICIAL-NOV-001', status: 'released', declaredAt: '2026-11-29T09:00:00Z', releasedAt: '2026-11-30T10:00:00Z' }, m1Token);

    const sumUnauth = await request(PORT, 'GET', '/api/customs/summary-declaration?month=2026-12', undefined, null);
    ok(sumUnauth.status === 401, '未登录不能查看汇总申报');
    const sumBadMonth = await request(PORT, 'GET', '/api/customs/summary-declaration?month=2026%2F12', undefined, m1Token);
    ok(sumBadMonth.status === 400 && sumBadMonth.body.code === 'INVALID', '月份格式非法返回 400');
    const sum = await request(PORT, 'GET', '/api/customs/summary-declaration?month=2026-12', undefined, m1Token);
    ok(sum.status === 200 && sum.body.ok && sum.body.rule === '八同原则' && Array.isArray(sum.body.groups) && sum.body.groups.length >= 2, '商家获取 2026-12 汇总申报分组成功');
    ok(/八同原则/.test(sum.body.note || '') && /不会自动代替正式申报/.test(sum.body.note || ''), '汇总说明明确按公开八同原则归并且不冒充正式申报');
    const gMain = sum.body.groups.find(g => g.customsCode === '1500' && g.hsCode === '7117190000');
    ok(!!gMain && gMain.lines === 3 && gMain.qty === 7 && gMain.amount === 110 && gMain.sourceBatches.includes(b2.batchNo) && gMain.sourceBatches.includes(b3.batchNo) && gMain.sourceBatches.includes(bG2.batchNo) && !gMain.sourceBatches.includes(bNov.batchNo), '相同八项要素的 b2/b3/G2 合并为一组并汇总行数/数量/金额', gMain);
    ok(gMain && gMain.entries.some(e => e.batchNo === bG2.batchNo && e.qty === 3 && e.amountUsd === 30) && gMain.entries.some(e => e.batchNo === b3.batchNo && e.orderNo === 'ORD-CH-0003'), '分组保留每个来源批次的明细行用于复核');
    const gOther = sum.body.groups.find(g => g.customsCode === '3100' && g.hsCode === '7117190000');
    ok(!!gOther && gOther.lines === 1 && gOther.qty === 1 && gOther.amount === 12 && gOther.sourceBatches.length === 1 && gOther.sourceBatches[0] === bG3.batchNo, '海关代码不同的批次单独成组');
    const allSource = sum.body.groups.reduce((acc, g) => acc.concat(g.sourceBatches), []);
    ok(!allSource.includes(bGA.batchNo), '业务类型 A（简化申报）批次不纳入汇总申报数据');
    ok(!allSource.includes(bNov.batchNo), '非汇总月份的已放行批次不纳入 2026-12 汇总');
    ok(!allSource.includes(b1.id) && !allSource.some(x => x === b1.batchNo), '未申报/草稿批次不纳入汇总');
    ok(sum.body.excluded && sum.body.excluded.nonB >= 1 && sum.body.excluded.unreleased >= 1, '汇总结果如实给出被排除的 A 模式与未放行数量', sum.body.excluded);
    ok(sum.body.totals && sum.body.totals.amountByCurrency && sum.body.totals.amountByCurrency.USD === gMain.amount + gOther.amount && sum.body.totals.lines === gMain.lines + gOther.lines, '汇总合计按币种统计且与分组一致', sum.body.totals);
    ok(typeof sum.body.csv === 'string' && sum.body.csv.startsWith('\ufeff') && sum.body.csv.includes('"收发货人"') && sum.body.csv.includes(gMain.hsCode) && sum.body.csv.includes(gMain.sourceBatches[0]), '汇总申报同时返回服务端生成的表格（带 BOM、表头与八同分组数据）');
    const sumNov = await request(PORT, 'GET', '/api/customs/summary-declaration?month=2026-11', undefined, m1Token);
    const novSource = sumNov.body.groups.reduce((acc, g) => acc.concat(g.sourceBatches), []);
    ok(sumNov.status === 200 && novSource.includes(bNov.batchNo) && !novSource.includes(bG2.batchNo), '按月份筛选能正确取到 2026-11 的放行批次');
    const sumOtherMerchant = await request(PORT, 'GET', '/api/customs/summary-declaration?month=2026-12', undefined, m2Token);
    ok(sumOtherMerchant.status === 200 && sumOtherMerchant.body.groups.length === 0 && sumOtherMerchant.body.sourceBatches === 0, '其他商家看不到该商家的汇总数据（租户隔离）');

    const disk = JSON.parse(fs.readFileSync(path.join(DATA, 'customs.json'), 'utf8'));
    ok(disk.every(b => b.officialReceipt === false || !!b.officialReceiptNo), '落盘数据保持：有 officialReceipt=true 必有官方回执号');
    const chDisk = fs.readFileSync(path.join(DATA, 'customs_channel.json'), 'utf8');
    ok(!chDisk.includes('test-broker-token') && !disk.some(b => JSON.stringify(b).includes('test-broker-token')), '令牌明文未进入报关通道或批次落盘文件');
  } catch (e) {
    fail++;
    console.log('  ❌ 未捕获异常：' + (e && e.stack || e));
  } finally {
    for (const k of ENV_KEYS) { if (savedEnv[k] === undefined) delete process.env[k]; else process.env[k] = savedEnv[k]; }
    try { server.closeAllConnections(); server.close(); } catch (e) {}
    try { stub.server.closeAllConnections(); stub.server.close(); } catch (e) {}
  }
  console.log('\n============================================');
  console.log('平台报关通道/CEB603/CEB604/汇总申报：通过 ' + pass + ' / 失败 ' + fail);
  console.log('============================================');
  if (fail) process.exitCode = 1;
})();
