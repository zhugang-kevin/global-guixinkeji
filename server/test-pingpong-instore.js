// ============================================================
// test-pingpong-instore.js — PingPong 终端收单（云 MIS）V4 全链路
// ------------------------------------------------------------
// 依据官方公开文档：unifiedPay / payment/query / payment/refund /
// refund/query / misCancel / 异步通知 / 签名规约 / 状态码。
// 覆盖：签名算法、凭证加密与隔离、参数校验、下单、查询、退款、
//       退款查询、取消、异步通知验签、终态不回退、商户号/金额一致性、
//       多租户隔离、HTTP 路由与公开通知入口。
// ============================================================
'use strict';
require('./test-setup');
process.env.SSO_SECRET = process.env.SSO_SECRET || 'pingpong-instore-test-sso';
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

const NOW = 1766204800000; // 13 位毫秒时间戳
const NOW_SEC = Math.floor(NOW / 1000);
const FIXED = { now: () => NOW };

function request(port, method, p, body, token, opts) {
  return new Promise((resolve, reject) => {
    const o = opts || {};
    const raw = o.rawBody !== undefined ? o.rawBody : (body === undefined ? null : Buffer.from(JSON.stringify(body), 'utf8'));
    const payload = raw === null ? null : (Buffer.isBuffer(raw) ? raw : Buffer.from(String(raw), 'utf8'));
    const headers = {};
    if (payload) { headers['Content-Type'] = o.contentType || 'application/json'; headers['Content-Length'] = payload.length; }
    if (token) headers.Authorization = 'Bearer ' + token;
    if (o.headers) Object.assign(headers, o.headers);
    const r = http.request({ host: '127.0.0.1', port, path: p, method, headers }, res => {
      let buf = '';
      res.setEncoding('utf8');
      res.on('data', c => buf += c);
      res.on('end', () => {
        let j = null; try { j = JSON.parse(buf); } catch (e) { j = { _raw: buf }; }
        resolve({ status: res.statusCode, body: j, raw: buf, headers: res.headers });
      });
    });
    r.on('error', reject);
    if (payload) r.write(payload);
    r.end();
  });
}

function makeStub(pp) {
  return new Promise(resolve => {
    const credsByAcc = {
      'ACC-ONE': { accId: 'ACC-ONE', clientId: 'CLI-ONE', secretKey: 'SECRET-ONE', signType: 'SHA256' },
      'ACC-TWO': { accId: 'ACC-TWO', clientId: 'CLI-TWO', secretKey: 'SECRET-TWO', signType: 'MD5' },
      'HTTP-ACC-ONE': { accId: 'HTTP-ACC-ONE', clientId: 'HTTP-CLI-ONE', secretKey: 'HTTP-SECRET-ONE', signType: 'SHA256' },
      'HTTP-ACC-TWO': { accId: 'HTTP-ACC-TWO', clientId: 'HTTP-CLI-TWO', secretKey: 'HTTP-SECRET-TWO', signType: 'MD5' }
    };
    const state = {
      requests: [], badRequestSignatures: 0, orders: {}, refunds: {},
      queryStatus: {}, queryOverride: {}, refundStatus: {}, refundQueryStatus: {},
      refundQueryOverride: {}, cancelMode: {}, refundSeq: 0
    };
    const sendSigned = (res, creds, code, description, bizObj, mode) => {
      const m = mode || {};
      const bizStr = typeof bizObj === 'string' ? bizObj : JSON.stringify(bizObj || {});
      const obj = {
        accId: m.badAcc ? 'OTHER-ACC' : creds.accId,
        clientId: m.badClient ? 'OTHER-CLI' : creds.clientId,
        signType: creds.signType,
        code: String(code),
        description,
        bizContent: bizStr
      };
      if (m.badSign) obj.sign = 'BADSIGN';
      else if (!m.noSign) obj.sign = pp.signContent(creds.secretKey, obj, creds.signType);
      res.writeHead(m.httpStatus || 200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(obj));
    };
    const server = http.createServer((req, res) => {
      let raw = '';
      req.on('data', c => raw += c);
      req.on('end', () => {
        let body = null; try { body = JSON.parse(raw || '{}'); } catch (e) { body = null; }
        const rec = { path: req.url, body, signedOk: false };
        state.requests.push(rec);
        if (!body || typeof body !== 'object') { res.writeHead(400, { 'Content-Type': 'application/json' }); return res.end('{}'); }
        const creds = credsByAcc[body.accId];
        const expected = creds && body.clientId === creds.clientId ? pp.signContent(creds.secretKey, body, body.signType || 'SHA256') : '';
        rec.signedOk = !!expected && String(body.sign || '').toUpperCase() === expected.toUpperCase() && body.signType === creds.signType && body.version === '1.0' && typeof body.bizContent === 'string';
        if (!creds || body.clientId !== creds.clientId || !rec.signedOk) {
          state.badRequestSignatures++;
          res.writeHead(401, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ code: '104000', description: 'Invalid signature' }));
        }
        let biz = null; try { biz = JSON.parse(body.bizContent); } catch (e) { biz = null; }
        rec.biz = biz;
        if (!biz || typeof biz !== 'object') { return sendSigned(res, creds, '102000', 'Invalid bizContent'); }
        const crash = () => { try { req.socket.destroy(); } catch (e) { /* ignore */ } };

        if (req.url === pp.PATHS.pay) {
          if (String(biz.merchantTransactionId || '').indexOf('PAY_CRASH') >= 0) return crash();
          const missing = [];
          if (!/^\d{13}$/.test(String(biz.requestTime || ''))) missing.push('requestTime');
          if (!/^\d{10}$/.test(String(biz.timeExpire || ''))) missing.push('timeExpire');
          if (biz.captureDelayHours !== 0) missing.push('captureDelayHours');
          for (const k of ['requestId', 'deviceSn', 'deviceModel', 'merchantTransactionId', 'amount', 'currency', 'cashierDeviceId', 'shopperIp', 'paymentMethod', 'tradeCountry']) if (!biz[k]) missing.push(k);
          if (biz.notificationUrl && !/^https:\/\//.test(biz.notificationUrl)) missing.push('notificationUrl');
          if (biz.remark && /[<>]/.test(biz.remark)) missing.push('remark');
          if (missing.length) return sendSigned(res, creds, '102000', 'Invalid or missing parameter: ' + missing.join(','));
          const mid = biz.merchantTransactionId;
          if (mid.indexOf('PAY_RESPERR') >= 0) return sendSigned(res, creds, '102000', 'Invalid or missing parameter');
          if (mid.indexOf('PAY_BADSIG') >= 0) return sendSigned(res, creds, '002000', 'Transaction processing', { transactionId: 'PP-1', merchantTransactionId: mid }, { badSign: true });
          if (mid.indexOf('PAY_NOSIGN') >= 0) return sendSigned(res, creds, '002000', 'Transaction processing', { transactionId: 'PP-1', merchantTransactionId: mid }, { noSign: true });
          if (mid.indexOf('PAY_BADACC') >= 0) return sendSigned(res, creds, '002000', 'Transaction processing', { transactionId: 'PP-1', merchantTransactionId: mid }, { badAcc: true });
          if (mid.indexOf('PAY_BADCLIENT') >= 0) return sendSigned(res, creds, '002000', 'Transaction processing', { transactionId: 'PP-1', merchantTransactionId: mid }, { badClient: true });
          if (mid.indexOf('PAY_RESPID') >= 0) return sendSigned(res, creds, '002000', 'Transaction processing', { transactionId: 'PP-1', merchantTransactionId: 'OTHER-MID' });
          if (mid.indexOf('PAY_429') >= 0) { res.writeHead(429, { 'Content-Type': 'application/json' }); return res.end(JSON.stringify({ code: '429', description: 'Too Many Requests' })); }
          if (mid.indexOf('PAY_500') >= 0) { res.writeHead(500, { 'Content-Type': 'application/json' }); return res.end(JSON.stringify({ code: '500000', description: 'Error on the internal gateway' })); }
          const txnId = 'PP-TXN-' + mid;
          state.orders[mid] = { transactionId: txnId, merchantTransactionId: mid, amount: biz.amount, currency: biz.currency, status: 'PROCESSING', deviceSn: biz.deviceSn, deviceModel: biz.deviceModel, cashierDeviceId: biz.cashierDeviceId };
          return sendSigned(res, creds, '002000', 'Transaction processing', {
            transactionId: txnId, merchantTransactionId: mid,
            qrCode: 'QR-CODE-' + mid, qrUrl: 'https://qr.example.test/' + encodeURIComponent(mid),
            qrCodeExpired: biz.timeExpire, remark: biz.remark || ''
          });
        }

        if (req.url === pp.PATHS.query) {
          if (String(biz.merchantTransactionId || '').indexOf('QRY_CRASH') >= 0) return crash();
          if (!biz.requestId || !/^\d{13}$/.test(String(biz.requestTime || '')) || (!biz.transactionId && !biz.merchantTransactionId)) return sendSigned(res, creds, '102000', 'Invalid or missing parameter');
          const o = biz.merchantTransactionId ? state.orders[biz.merchantTransactionId] : Object.values(state.orders).find(x => x.transactionId === biz.transactionId);
          if (!o) return sendSigned(res, creds, '107001', 'Transaction failed (transaction does not exist)');
          const mid = o.merchantTransactionId;
          const ov = state.queryOverride[mid] || {};
          if (ov.badSign) return sendSigned(res, creds, '001000', 'Successful request', { transactionId: o.transactionId, merchantTransactionId: mid, status: 'SUCCESS' }, { badSign: true });
          if (ov.noSign) return sendSigned(res, creds, '001000', 'Successful request', { transactionId: o.transactionId, merchantTransactionId: mid, status: 'SUCCESS' }, { noSign: true });
          const out = {
            transactionId: ov.badTxnId ? 'PP-OTHER-TXN' : o.transactionId,
            merchantTransactionId: ov.badId ? 'OTHER-MID' : mid,
            currency: ov.currency || o.currency,
            amount: ov.amount || o.amount,
            transactionTime: String(NOW),
            transactionEndingTime: String(NOW + 5000),
            remark: ov.remark || 'query remark',
            resultCode: '000000',
            resultDescription: 'Success',
            cardTransinfo: {
              acqBankName: 'Bank of America', acqTermnialId: 'TERM-9', acqMerchantId: 'MERCH-9',
              acqRRN: 'RRN-9', acqStan: 'STAN-9', acqRspCode: '00', acqRspMessage: 'Approved',
              acqBatchNumber: 'BATCH-9', acqInvoiceNumber: 'INV-9', desensitizedCardNo: '411111******1111',
              issuerBankName: 'Issuer Bank', cardHolderName: 'Test Holder', cardType: 'CREDIT',
              issuerBankCountry: 'US', cardBrand: 'VISA'
            }
          };
          if (!ov.missingStatus) out.status = ov.status || state.queryStatus[mid] || 'SUCCESS';
          return sendSigned(res, creds, '001000', 'Successful request', out);
        }

        if (req.url === pp.PATHS.refund) {
          const missing = [];
          if (!/^\d{13}$/.test(String(biz.requestTime || ''))) missing.push('requestTime');
          for (const k of ['merchantTransactionId', 'merchantRefundId', 'amount', 'currency', 'deviceSn', 'deviceModel', 'cashierDeviceId']) if (!biz[k]) missing.push(k);
          if (missing.length) return sendSigned(res, creds, '102000', 'Invalid or missing parameter: ' + missing.join(','));
          const o = state.orders[biz.merchantTransactionId];
          if (!o) return sendSigned(res, creds, '107002', 'Transaction failed (original transaction does not exist)');
          const rid = biz.merchantRefundId;
          if (rid.indexOf('REF_BADSIG') >= 0) return sendSigned(res, creds, '002000', 'Transaction processing', { transactionRefundId: 'PP-RFD-1', merchantRefundId: rid, status: 'PROCESSING' }, { badSign: true });
          if (rid.indexOf('REF_MISMATCH') >= 0) return sendSigned(res, creds, '002000', 'Transaction processing', { transactionRefundId: 'PP-RFD-1', merchantRefundId: 'OTHER-RID', status: 'PROCESSING' });
          if (rid.indexOf('REF_BADSTATUS') >= 0) return sendSigned(res, creds, '002000', 'Transaction processing', { transactionRefundId: 'PP-RFD-1', merchantRefundId: rid, status: 'WEIRD' });
          if (rid.indexOf('REF_APIFAIL') >= 0) return sendSigned(res, creds, '107004', 'Transaction failed (original transaction status not match)');
          state.refundSeq++;
          const rtid = 'PP-RFD-' + state.refundSeq;
          const rstatus = state.refundStatus[rid] || 'ACCEPT_SUCCESS';
          state.refunds[rid] = { transactionRefundId: rtid, merchantRefundId: rid, merchantTransactionId: biz.merchantTransactionId, amount: biz.amount, currency: biz.currency, status: rstatus, transactionRefundIdLookup: rtid };
          return sendSigned(res, creds, '002000', 'Transaction processing', { transactionRefundId: rtid, merchantRefundId: rid, status: rstatus });
        }

        if (req.url === pp.PATHS.refundQuery) {
          if (!/^\d{13}$/.test(String(biz.requestTime || '')) || (!biz.merchantRefundId && !biz.refundId)) return sendSigned(res, creds, '102000', 'Invalid or missing parameter');
          const rf = biz.merchantRefundId ? state.refunds[biz.merchantRefundId] : Object.values(state.refunds).find(x => x.transactionRefundId === biz.refundId);
          if (!rf) return sendSigned(res, creds, '107001', 'Transaction failed (transaction does not exist)');
          const ov = state.refundQueryOverride[rf.merchantRefundId] || {};
          if (ov.badSign) return sendSigned(res, creds, '000000', 'Success', { amount: rf.amount, currency: rf.currency, status: 'SUCCESS' }, { badSign: true });
          const out = {
            amount: ov.amount || rf.amount,
            currency: ov.currency || rf.currency,
            refundTime: String(NOW + 1000),
            refundEndingTime: String(NOW + 2000),
            status: ov.status || state.refundQueryStatus[rf.merchantRefundId] || 'SUCCESS',
            resultCode: '000000', resultDescription: 'Refund successful', remark: 'refund remark'
          };
          if (ov.missingStatus) delete out.status;
          return sendSigned(res, creds, '000000', 'Success', out);
        }

        if (req.url === pp.PATHS.cancel) {
          if (!/^\d{13}$/.test(String(biz.requestTime || '')) || !biz.merchantTransactionId) return sendSigned(res, creds, '102000', 'Invalid or missing parameter');
          const o = state.orders[biz.merchantTransactionId];
          if (!o) return sendSigned(res, creds, '107001', 'Transaction failed (transaction does not exist)');
          const mid = biz.merchantTransactionId;
          const mode = state.cancelMode[mid] || {};
          if (mode.badSign) return sendSigned(res, creds, '000000', 'Success', { merchantTransactionId: mid, cancelStatus: 'CANCEL_SUCCESS' }, { badSign: true });
          if (mode.crash) return crash();
          const out = { merchantTransactionId: mode.badId ? 'OTHER-MID' : mid, cancelStatus: mode.cancelStatus || 'CANCEL_SUCCESS' };
          if (mode.missing) delete out.cancelStatus;
          return sendSigned(res, creds, '000000', 'Success', out);
        }

        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ code: '107001', description: 'Not found' }));
      });
    });
    server.listen(0, '127.0.0.1', () => resolve({ state, credsByAcc, port: server.address().port, server }));
  });
}

function signedNotify(pp, creds, bizObj, mode) {
  const m = mode || {};
  const bizStr = typeof bizObj === 'string' ? bizObj : JSON.stringify(bizObj || {});
  const obj = { accId: creds.accId, clientId: creds.clientId, code: '000000', description: 'Transaction succeeded', signType: creds.signType, bizContent: bizStr };
  if (!m.noSign) obj.sign = m.badSign ? 'BADSIGN' : pp.signContent(creds.secretKey, obj, creds.signType);
  return obj;
}

async function main() {
  let pp, instore, vault, stub, platform, server, PORT, SA, TOK1, TOK2;
  const saved = {
    PINGPONG_INSTORE_API_BASE: process.env.PINGPONG_INSTORE_API_BASE,
    PINGPONG_INSTORE_NOTIFY_URL: process.env.PINGPONG_INSTORE_NOTIFY_URL
  };
  try {
    instore = require('./pingpong-instore');
    vault = require('./pingpong-instore-vault');
    stub = await makeStub(instore);
    process.env.PINGPONG_INSTORE_API_BASE = 'http://127.0.0.1:' + stub.port;
    delete process.env.PINGPONG_INSTORE_NOTIFY_URL;
    const ENV = { PINGPONG_INSTORE_API_BASE: process.env.PINGPONG_INSTORE_API_BASE };

    section('A. 官方常量与签名规约');
    ok(instore.ENDPOINTS.sandbox === 'https://sandbox-acquirer-payment-instore-sg.pingpongx.com' &&
      instore.ENDPOINTS['prod-fra'] === 'https://acquirer-payment-instore.pingpongx.com' &&
      instore.ENDPOINTS['prod-sg'] === 'https://acquirer-payment-instore-sg.pingpongx.com' &&
      instore.ENDPOINTS['prod-us'] === 'https://acquirer-payment-instore-us.pingpongx.com', '四个官方终端域名与文档一致');
    ok(instore.PATHS.pay === '/onsiteAcquirer/payment/unifiedPay' &&
      instore.PATHS.query === '/onsiteAcquirer/payment/query' &&
      instore.PATHS.refund === '/onsiteAcquirer/payment/refund' &&
      instore.PATHS.refundQuery === '/onsiteAcquirer/refund/query' &&
      instore.PATHS.cancel === '/onsiteAcquirer/payment/misCancel', '五个官方终端路径与文档一致');
    ok(['Card Purchase', 'QR-POSScan', 'QR Payment', 'Octopus'].every(x => instore.METHODS.includes(x)), '官方四种终端支付方式一致');
    ok(instore.DEFAULT_NOTIFY_URL === 'https://global.guixinkeji.cn/api/settlement/pingpong/instore/notify', '默认公网异步通知地址使用平台 HTTPS 域名');
    const expectedSha = crypto.createHash('sha256').update('salta=1&b=2', 'utf8').digest('hex').toUpperCase();
    ok(instore.signContent('salt', { b: '2', a: '1', empty: '', nil: null, sign: 'IGNORED' }, 'SHA256') === expectedSha, 'SHA256 签名：剔除 sign/空值、ASCII 升序、盐在前、结果大写');
    const expectedMd5 = crypto.createHash('md5').update('salta=1&b=2', 'utf8').digest('hex').toUpperCase();
    ok(instore.signContent('salt', { b: '2', a: '1' }, 'MD5') === expectedMd5, 'MD5 签名结果与官方规约一致');
    const reqBody = instore.signRequest({ accId: 'A', clientId: 'C', secretKey: 'S', signType: 'SHA256' }, { merchantTransactionId: 'M1' });
    ok(reqBody.accId === 'A' && reqBody.clientId === 'C' && reqBody.signType === 'SHA256' && reqBody.version === '1.0' && typeof reqBody.bizContent === 'string' && reqBody.bizContent === '{"merchantTransactionId":"M1"}', '公共请求字段 accId/clientId/signType/version/bizContent 齐全且 bizContent 为 JSON 字符串');
    ok(instore.verifySignedObject({ secretKey: 'S', signType: 'SHA256' }, reqBody) === true, '按同一规约可验证签名');
    ok(instore.verifySignedObject({ secretKey: 'S', signType: 'SHA256' }, Object.assign({}, reqBody, { sign: 'X' })) === false, '篡改签名被拒绝');
    ok(instore.verifySignedObject({ secretKey: 'S', signType: 'SHA256' }, { accId: 'A', signType: 'SHA256' }) === false, '缺少 sign 被拒绝');
    ok(instore.ORDER_QUERY_STATUSES.has('PROCESSING') && instore.ORDER_QUERY_STATUSES.has('IPROCESSING') && instore.ORDER_QUERY_STATUSES.size === 8, '交易状态兼容官方查询页 PROCESSING/IPROCESSING 两种写法与其余 6 个官方状态');

    section('B. 凭证加密库与多租户隔离');
    const sv1 = vault.save('owner-a@example.test', {
      environment: 'sandbox', accId: 'ACC-ONE', clientId: 'CLI-ONE', secretKey: 'SECRET-ONE', signType: 'SHA256',
      defaultDeviceSn: 'NEC300067041', defaultDeviceModel: 'N950S', defaultCashierDeviceId: '111',
      defaultShopperIp: '47.98.1.1', defaultTradeCountry: 'MY'
    });
    ok(sv1.ok && sv1.credentials.configured === true && sv1.credentials.hasSecretKey === true && sv1.credentials.signType === 'SHA256' && !('secretKey' in sv1.credentials), '保存凭证成功，返回不含明文密钥并带签名方式');
    const sv2 = vault.save('owner-b@example.test', {
      environment: 'sandbox', accId: 'ACC-TWO', clientId: 'CLI-TWO', secretKey: 'SECRET-TWO', signType: 'MD5',
      defaultDeviceSn: 'DEV-B', defaultDeviceModel: 'MODEL-B', defaultCashierDeviceId: '222',
      defaultShopperIp: '47.98.1.2', defaultTradeCountry: 'US'
    });
    ok(sv2.ok && vault.resolve('owner-b@example.test').secretKey === 'SECRET-TWO' && vault.resolve('owner-b@example.test').signType === 'MD5', '不同商家各自保存自己的凭证并按自己的签名方式解析');
    ok(vault.resolve('owner-a@example.test').secretKey === 'SECRET-ONE' && vault.resolve('owner-a@example.test').accId === 'ACC-ONE', 'owner-a 只解析到自己的商户号与密钥');
    const rawVault = fs.readFileSync(path.join(DATA, vault.FILE), 'utf8');
    ok(rawVault.indexOf('SECRET-ONE') < 0 && rawVault.indexOf('SECRET-TWO') < 0, '凭证文件落盘不含明文 secretKey');
    ok(vault.getMasked('owner-a@example.test').secretKey === undefined && vault.getMasked('owner-none@example.test').configured === false, '脱敏视图不返回密钥，未配置商家明确显示未配置');
    const keep = vault.save('owner-a@example.test', { environment: 'sandbox', accId: 'ACC-ONE', clientId: 'CLI-ONE', signType: 'SHA256' });
    ok(keep.ok && vault.resolve('owner-a@example.test').secretKey === 'SECRET-ONE', '更新默认信息留空密钥时保持原密钥');
    ok(vault.findByMerchant('ACC-ONE', 'CLI-ONE') && vault.findByMerchant('ACC-ONE', 'CLI-ONE').owner === 'owner-a@example.test', '异步通知可按 accId+clientId 找到对应商家');
    ok(!vault.findByMerchant('ACC-ONE', 'CLI-TWO') && !vault.findByMerchant('', 'CLI-ONE'), '商户号不匹配或缺失时不匹配凭证');
    ok(!vault.save('owner-x@example.test', { environment: 'bad', accId: 'A', clientId: 'C', secretKey: 'S' }).ok &&
      !vault.save('owner-x@example.test', { environment: 'sandbox', accId: 'A<', clientId: 'C', secretKey: 'S' }).ok &&
      !vault.save('owner-x@example.test', { environment: 'sandbox', accId: 'A', clientId: 'C', secretKey: 'S', signType: 'SHA1' }).ok &&
      !vault.save('owner-x@example.test', { environment: 'sandbox', accId: 'A', clientId: 'C', secretKey: 'S', defaultTradeCountry: 'USA' }).ok, '非法环境/accId/签名方式/国家被拒绝');
    ok(!vault.getMasked('owner-x@example.test').configured, '被拒绝的凭证不会写入');

    section('C. 下单参数校验与真实签名请求');
    const before = stub.state.requests.length;
    const none = await instore.pay('owner-none@example.test', { amount: '10.00', currency: 'USD', paymentMethod: 'QR Payment' }, Object.assign({}, FIXED, { env: ENV }));
    ok(!none.ok && none.code === 'NO_CREDENTIAL', '无凭证商家不发起请求，返回 NO_CREDENTIAL');
    const basePay = {
      amount: '121.23', currency: 'MYR', paymentMethod: 'QR Payment', tradeCountry: 'MY',
      merchantTransactionId: 'VALIDATE-1', remark: 'payment test', notificationUrl: 'https://merchant.example.test/notify'
    };
    const invalids = [
      ['金额缺失', Object.assign({}, basePay, { amount: '' })],
      ['金额为 0', Object.assign({}, basePay, { amount: '0' })],
      ['金额超过 12 位', Object.assign({}, basePay, { amount: '1234567890123' })],
      ['币种非法', Object.assign({}, basePay, { currency: 'US' })],
      ['国家非法', Object.assign({}, basePay, { tradeCountry: 'USA' })],
      ['支付方式非法', Object.assign({}, basePay, { paymentMethod: 'Cash' })],
      ['IPv4 非法', Object.assign({}, basePay, { shopperIp: '999.1.1.1' })],
      ['手动请款 -1', Object.assign({}, basePay, { captureDelayHours: -1 })],
      ['超期时间非 10 位', Object.assign({}, basePay, { timeExpire: '12345' })],
      ['requestTime 非 13 位', Object.assign({}, basePay, { requestTime: '1766204800' })],
      ['备注含 <script>', Object.assign({}, basePay, { remark: 'a<script>' })],
      ['备注超 255', Object.assign({}, basePay, { remark: 'x'.repeat(256) })],
      ['通知地址 localhost', Object.assign({}, basePay, { notificationUrl: 'http://127.0.0.1:8080/notify' })],
      ['通知地址内网', Object.assign({}, basePay, { notificationUrl: 'http://192.168.1.2/notify' })],
      ['设备序列号超长', Object.assign({}, basePay, { deviceSn: 'D'.repeat(65) })],
      ['客户生日格式', Object.assign({}, basePay, { customer: { birthDate: '1990/01/01' } })],
      ['客户邮箱超长', Object.assign({}, basePay, { customer: { email: 'a'.repeat(130) + '@x.com' } })],
      ['商品虚拟标记非法', Object.assign({}, basePay, { goods: [{ name: 'Item', virtualProduct: 'X' }] })],
      ['商品数组类型非法', Object.assign({}, basePay, { goods: 'not-array' })]
    ];
    let allInvalid = true, badMsg = '';
    for (const [label, payload] of invalids) {
      const r = await instore.pay('owner-a@example.test', payload, Object.assign({}, FIXED, { env: ENV }));
      if (r.ok || r.code !== 'INVALID') { allInvalid = false; badMsg = label + ':' + JSON.stringify(r); break; }
    }
    ok(allInvalid, '20 项非法下单参数全部在本地拒绝并说明原因', badMsg);
    ok(stub.state.requests.length === before, '非法参数全部在请求前拦截，未向 PingPong 发任何请求');

    const pay1 = await instore.pay('owner-a@example.test', Object.assign({}, basePay, {
      amount: '121.23', merchantTransactionId: 'OK-PAY-1', timeExpire: String(NOW_SEC + 900),
      requestId: 'REQ-OK-1', customer: { firstName: 'James', lastName: 'LeBron', email: 'j@example.test', phone: '13800000000', birthDate: '1990-01-01', identificationType: 'PASSPORT', identificationId: 'P123' },
      goods: [{ name: 'Incense', description: 'Handmade', sku: 'SKU-1', unitPrice: '121.23', number: '1', imgUrl: 'https://img.example.test/1.jpg', virtualProduct: 'N' }]
    }), Object.assign({}, FIXED, { env: ENV }));
    ok(pay1.ok && pay1.order.status === 'PROCESSING' && pay1.order.merchantTransactionId === 'OK-PAY-1' && pay1.order.transactionId === 'PP-TXN-OK-PAY-1', '下单成功：本地状态为官方 PROCESSING，保存官方交易流水');
    ok(pay1.order.qrCode === 'QR-CODE-OK-PAY-1' && /^https:\/\/qr\.example\.test\//.test(pay1.order.qrUrl) && pay1.order.qrCodeExpired === String(NOW_SEC + 900), '保存二维码编码、二维码地址与过期时间');
    const lastPay = stub.state.requests[stub.state.requests.length - 1];
    ok(lastPay.path === instore.PATHS.pay && lastPay.signedOk === true && stub.state.badRequestSignatures === 0, '下单请求带官方有效签名，桩按同一密钥验签通过');
    ok(lastPay.biz.requestTime === String(NOW) && lastPay.biz.captureDelayHours === 0 && lastPay.biz.timeExpire === String(NOW_SEC + 900) && /^\d{13}$/.test(lastPay.biz.requestTime), 'bizContent 使用 13 位 requestTime、0 立即扣款与 10 位 timeExpire');
    ok(lastPay.biz.customer.firstName === 'James' && lastPay.biz.customer.identificationType === 'PASSPORT' && lastPay.biz.goods[0].virtualProduct === 'N', '客户与商品可选字段按官方结构传入');
    ok(JSON.stringify(pay1).indexOf('SECRET-ONE') < 0 && JSON.stringify(instore.list('owner-a@example.test')).indexOf('SECRET-ONE') < 0, '下单返回与列表均不泄露 secretKey');
    const dup = await instore.pay('owner-a@example.test', Object.assign({}, basePay, { merchantTransactionId: 'OK-PAY-1', timeExpire: String(NOW_SEC + 900) }), Object.assign({}, FIXED, { env: ENV }));
    ok(!dup.ok && dup.code === 'INVALID' && /已存在/.test(dup.msg), '重复 merchantTransactionId 在本地拒绝，不覆盖已有订单');

    const clampEarly = await instore.pay('owner-a@example.test', Object.assign({}, basePay, { merchantTransactionId: 'CLAMP-EARLY', timeExpire: String(NOW_SEC + 10), notificationUrl: '' }), Object.assign({}, FIXED, { env: ENV }));
    ok(clampEarly.ok && stub.state.requests[stub.state.requests.length - 1].biz.timeExpire === String(NOW_SEC + 60) && clampEarly.order.qrCodeExpired === String(NOW_SEC + 60), 'timeExpire 低于 1 分钟按官方规则取 1 分钟');
    const clampLate = await instore.pay('owner-a@example.test', Object.assign({}, basePay, { merchantTransactionId: 'CLAMP-LATE', timeExpire: String(NOW_SEC + 999999), notificationUrl: '' }), Object.assign({}, FIXED, { env: ENV }));
    ok(clampLate.ok && stub.state.requests[stub.state.requests.length - 1].biz.timeExpire === String(NOW_SEC + 259200), 'timeExpire 超过 3 天按官方规则取 3 天');

    const defaultNotify = await instore.pay('owner-a@example.test', Object.assign({}, basePay, { merchantTransactionId: 'OK-DEFAULT-NOTIFY', timeExpire: String(NOW_SEC + 900), notificationUrl: '' }), Object.assign({}, FIXED, { env: { PINGPONG_INSTORE_API_BASE: ENV.PINGPONG_INSTORE_API_BASE } }));
    ok(defaultNotify.ok && stub.state.requests[stub.state.requests.length - 1].biz.notificationUrl === instore.DEFAULT_NOTIFY_URL, '未指定 notificationUrl 时发送平台默认公网 HTTPS 通知地址');

    for (const [label, mid, code] of [
      ['业务错误码 102000', 'PAY_RESPERR-1', 'PINGPONG_API_ERROR'],
      ['响应签名错误', 'PAY_BADSIG-1', 'PINGPONG_SIGNATURE_INVALID'],
      ['响应缺少签名', 'PAY_NOSIGN-1', 'PINGPONG_SIGNATURE_INVALID'],
      ['响应 accId 不一致', 'PAY_BADACC-1', 'PINGPONG_API_ERROR'],
      ['响应 clientId 不一致', 'PAY_BADCLIENT-1', 'PINGPONG_API_ERROR'],
      ['响应 merchantTransactionId 不一致', 'PAY_RESPID-1', 'PINGPONG_API_ERROR'],
      ['HTTP 429 限流', 'PAY_429-1', 'PINGPONG_RATE_LIMITED'],
      ['HTTP 500 上游异常', 'PAY_500-1', 'PINGPONG_UNAVAILABLE'],
      ['连接中断', 'PAY_CRASH-1', 'PINGPONG_UNAVAILABLE']
    ]) {
      const r = await instore.pay('owner-a@example.test', Object.assign({}, basePay, { merchantTransactionId: mid, timeExpire: String(NOW_SEC + 900) }), Object.assign({}, FIXED, { env: ENV }));
      ok(!r.ok && r.code === code, label + ' 映射为 ' + code, r.code);
    }
    const failedMids = ['PAY_RESPERR-1', 'PAY_BADSIG-1', 'PAY_NOSIGN-1', 'PAY_BADACC-1', 'PAY_BADCLIENT-1', 'PAY_RESPID-1', 'PAY_429-1', 'PAY_500-1', 'PAY_CRASH-1'];
    ok(failedMids.every(m => !Object.values(instore.loadDb().orders).some(o => o.merchantTransactionId === m)), '失败、验签不通过与响应不一致的下单全部不落本地订单');

    section('D. 单笔交易查询：官方字段、终态保护与不一致标记');
    const qInvalid = await instore.query('owner-a@example.test', {}, Object.assign({}, FIXED, { env: ENV }));
    ok(!qInvalid.ok && qInvalid.code === 'INVALID', '查询未提供任何交易标识返回 INVALID');
    const qNotFound = await instore.query('owner-a@example.test', { merchantTransactionId: 'NO-SUCH' }, Object.assign({}, FIXED, { env: ENV }));
    ok(!qNotFound.ok && qNotFound.code === 'NOT_FOUND', '查询本地不存在的订单返回 NOT_FOUND');
    const q1 = await instore.query('owner-a@example.test', { merchantTransactionId: 'OK-PAY-1' }, Object.assign({}, FIXED, { env: ENV }));
    ok(q1.ok && q1.order.status === 'SUCCESS' && q1.order.transactionTime === String(NOW) && q1.order.transactionEndingTime === String(NOW + 5000) && q1.order.resultCode === '000000' && q1.order.resultDescription === 'Success' && q1.order.remark === 'query remark', '查询更新状态、交易/终态时间、结果码描述与备注');
    ok(q1.order.cardTransinfo && q1.order.cardTransinfo.acqBankName === 'Bank of America' && q1.order.cardTransinfo.acqTermnialId === 'TERM-9' && q1.order.cardTransinfo.acqMerchantId === 'MERCH-9' && q1.order.cardTransinfo.acqRRN === 'RRN-9' && q1.order.cardTransinfo.acqStan === 'STAN-9' && q1.order.cardTransinfo.acqRspCode === '00' && q1.order.cardTransinfo.acqBatchNumber === 'BATCH-9' && q1.order.cardTransinfo.acqInvoiceNumber === 'INV-9' && q1.order.cardTransinfo.desensitizedCardNo === '411111******1111' && q1.order.cardTransinfo.cardHolderName === 'Test Holder' && q1.order.cardTransinfo.cardBrand === 'VISA', 'cardTransinfo 全部官方字段完整保存');
    const qReq = stub.state.requests[stub.state.requests.length - 1];
    ok(qReq.path === instore.PATHS.query && qReq.signedOk && qReq.biz.requestId && /^\d{13}$/.test(qReq.biz.requestTime) && qReq.biz.merchantTransactionId === 'OK-PAY-1' && qReq.biz.transactionId === 'PP-TXN-OK-PAY-1', '查询请求发送 requestId/13 位 requestTime 与交易/商户流水号');
    stub.state.queryStatus['OK-PAY-1'] = 'PROCESSING';
    const qBack = await instore.query('owner-a@example.test', { merchantTransactionId: 'OK-PAY-1' }, Object.assign({}, FIXED, { env: ENV }));
    ok(qBack.ok && qBack.order.status === 'SUCCESS' && qBack.order.upstreamStatus === 'PROCESSING' && qBack.order.lastIgnoredStatus === 'PROCESSING', '官方后续返回 PROCESSING 时不会把本地 SUCCESS 终态回退，并记录已忽略状态');
    stub.state.queryStatus['OK-PAY-1'] = 'FAILED';
    const qBack2 = await instore.query('owner-a@example.test', { transactionId: 'PP-TXN-OK-PAY-1' }, Object.assign({}, FIXED, { env: ENV }));
    ok(qBack2.ok && qBack2.order.status === 'SUCCESS' && qBack2.order.lastIgnoredStatus === 'FAILED', '终态 SUCCESS 不因后续 FAILED 回退；可按 transactionId 查询');

    const payMismatch = await instore.pay('owner-a@example.test', Object.assign({}, basePay, { merchantTransactionId: 'QRY-MISMATCH', amount: '10.00', currency: 'USD', timeExpire: String(NOW_SEC + 900), notificationUrl: '' }), Object.assign({}, FIXED, { env: ENV }));
    ok(payMismatch.ok, '创建用于金额不一致测试的订单');
    stub.state.queryOverride['QRY-MISMATCH'] = { amount: '99.00', currency: 'EUR' };
    const qMis = await instore.query('owner-a@example.test', { merchantTransactionId: 'QRY-MISMATCH' }, Object.assign({}, FIXED, { env: ENV }));
    ok(qMis.ok && qMis.order.upstreamAmountMismatch === '99.00' && qMis.order.upstreamCurrencyMismatch === 'EUR' && qMis.order.amount === '10.00' && qMis.order.currency === 'USD', '查询金额/币种与本地不一致时保留本地值并明确标记');
    for (const [label, mid, ov, code] of [
      ['查询响应 merchantTransactionId 不一致', 'QRY-MISMATCH', { badId: true }, 'PINGPONG_API_ERROR'],
      ['查询响应 transactionId 不一致', 'QRY-MISMATCH', { badTxnId: true }, 'PINGPONG_API_ERROR'],
      ['查询响应缺少状态', 'QRY-MISMATCH', { missingStatus: true }, 'PINGPONG_API_ERROR'],
      ['查询响应非法状态', 'QRY-MISMATCH', { status: 'UNKNOWN' }, 'PINGPONG_API_ERROR'],
      ['查询响应验签失败', 'QRY-MISMATCH', { badSign: true }, 'PINGPONG_SIGNATURE_INVALID'],
      ['查询响应缺少签名', 'QRY-MISMATCH', { noSign: true }, 'PINGPONG_SIGNATURE_INVALID']
    ]) {
      stub.state.queryOverride[mid] = ov;
      const r = await instore.query('owner-a@example.test', { merchantTransactionId: mid }, Object.assign({}, FIXED, { env: ENV }));
      ok(!r.ok && r.code === code, label + ' 被拒绝为 ' + code, r && r.code);
    }
    stub.state.queryOverride['QRY-MISMATCH'] = {};
    stub.state.queryStatus['QRY-MISMATCH'] = 'SUCCESS';
    const qMis2 = await instore.query('owner-a@example.test', { merchantTransactionId: 'QRY-MISMATCH' }, Object.assign({}, FIXED, { env: ENV }));
    ok(qMis2.ok && qMis2.order.upstreamAmountMismatch === '99.00' && qMis2.order.upstreamCurrencyMismatch === 'EUR', '历史不一致标记保留供核对，不静默清除');
    const payIproc = await instore.pay('owner-a@example.test', Object.assign({}, basePay, { merchantTransactionId: 'QRY-IPROCESSING', amount: '3.00', currency: 'USD', timeExpire: String(NOW_SEC + 900), notificationUrl: '' }), Object.assign({}, FIXED, { env: ENV }));
    ok(payIproc.ok, '创建用于 IPROCESSING 兼容状态测试的订单');
    stub.state.queryStatus['QRY-IPROCESSING'] = 'IPROCESSING';
    const qIproc = await instore.query('owner-a@example.test', { merchantTransactionId: 'QRY-IPROCESSING' }, Object.assign({}, FIXED, { env: ENV }));
    ok(qIproc.ok && qIproc.order.status === 'PROCESSING' && qIproc.order.upstreamStatus === 'IPROCESSING', '官方查询页返回 IPROCESSING 时接受并归一为 PROCESSING，同时保留原始上游状态');

    section('E. 退款与退款查询：前置状态、金额上限、字段一致性与终态保护');
    const payPending = await instore.pay('owner-a@example.test', Object.assign({}, basePay, { merchantTransactionId: 'REFUND-PENDING', amount: '50.00', currency: 'USD', timeExpire: String(NOW_SEC + 900), notificationUrl: '' }), Object.assign({}, FIXED, { env: ENV }));
    ok(payPending.ok && payPending.order.status === 'PROCESSING', '创建处于 PROCESSING 的测试订单');
    const refPending = await instore.refund('owner-a@example.test', { merchantTransactionId: 'REFUND-PENDING', merchantRefundId: 'RFD-PENDING', amount: '10.00', currency: 'USD' }, Object.assign({}, FIXED, { env: ENV }));
    ok(!refPending.ok && refPending.code === 'INVALID' && /SUCCESS/.test(refPending.msg), '主交易未成功时禁止退款（官方：仅 SUCCESS 可退）');
    ok(stub.state.requests[stub.state.requests.length - 1].path === instore.PATHS.pay, '未成功订单的退款被本地拦截，未调用退款接口');

    const beforeRef = stub.state.requests.length;
    const refBad = [
      ['退款金额非法', { amount: '0' }],
      ['退款币种不一致', { currency: 'EUR' }],
      ['退款币种非法', { currency: 'US' }],
      ['设备序列号缺失', { deviceSn: '' }],
      ['设备型号缺失', { deviceModel: '' }],
      ['收银机编号缺失', { cashierDeviceId: '' }],
      ['退款流水号含 <', { merchantRefundId: 'R<1' }]
    ];
    for (const [label, patch] of refBad) {
      const r = await instore.refund('owner-a@example.test', Object.assign({ merchantTransactionId: 'QRY-MISMATCH', merchantRefundId: 'RFD-VALID-0', amount: '5.00', currency: 'USD', deviceSn: 'NEC300067041', deviceModel: 'N950S', cashierDeviceId: '111' }, patch), Object.assign({}, FIXED, { env: ENV }));
      ok(!r.ok && r.code === 'INVALID', label + ' 被本地拒绝', r && r.code);
    }
    ok(stub.state.requests.length === beforeRef, '非法退款资料未向 PingPong 发请求');

    const rf1 = await instore.refund('owner-a@example.test', { merchantTransactionId: 'QRY-MISMATCH', merchantRefundId: 'RFD-PART-1', amount: '4.00', currency: 'USD', remark: 'should-not-send' }, Object.assign({}, FIXED, { env: ENV }));
    ok(rf1.ok && rf1.refund.merchantRefundId === 'RFD-PART-1' && rf1.refund.transactionRefundId === 'PP-RFD-1' && rf1.refund.status === 'ACCEPT_SUCCESS' && rf1.order.status === 'SUCCESS' && rf1.order.refunds.length === 1, '成功交易发起部分退款，保存受理成功退款与订单关联，原交易仍为 SUCCESS');
    const rfReq = stub.state.requests[stub.state.requests.length - 1];
    ok(rfReq.path === instore.PATHS.refund && rfReq.signedOk && /^\d{13}$/.test(rfReq.biz.requestTime) && rfReq.biz.merchantTransactionId === 'QRY-MISMATCH' && rfReq.biz.merchantRefundId === 'RFD-PART-1' && rfReq.biz.amount === '4.00' && rfReq.biz.currency === 'USD' && rfReq.biz.deviceSn === 'NEC300067041' && rfReq.biz.deviceModel === 'N950S' && rfReq.biz.cashierDeviceId === '111' && !('remark' in rfReq.biz), '退款请求字段与官方一致（含 POS 设备字段），不发送官方未定义的 remark');
    const rfDup = await instore.refund('owner-a@example.test', { merchantTransactionId: 'QRY-MISMATCH', merchantRefundId: 'RFD-PART-1', amount: '1.00', currency: 'USD' }, Object.assign({}, FIXED, { env: ENV }));
    ok(!rfDup.ok && rfDup.code === 'INVALID' && /已存在/.test(rfDup.msg), '重复 merchantRefundId 被本地拒绝');
    const rfOver = await instore.refund('owner-a@example.test', { merchantTransactionId: 'QRY-MISMATCH', merchantRefundId: 'RFD-OVER', amount: '6.000001', currency: 'USD' }, Object.assign({}, FIXED, { env: ENV }));
    ok(!rfOver.ok && rfOver.code === 'INVALID' && /超过/.test(rfOver.msg), '累计退款超过原交易金额（按微单位精度比较）被拒绝');
    const rfOverCalls = stub.state.requests.length;
    ok(stub.state.requests[stub.state.requests.length - 1].path === instore.PATHS.refund, '超额退款在请求前被拦截');
    const rfOk2 = await instore.refund('owner-a@example.test', { merchantTransactionId: 'QRY-MISMATCH', merchantRefundId: 'RFD-PART-2', amount: '6.00', currency: 'USD' }, Object.assign({}, FIXED, { env: ENV }));
    ok(rfOk2.ok && rfOk2.order.refunds.length === 2 && stub.state.requests.length === rfOverCalls + 1, '退满剩余可退金额成功，不超额');
    for (const [label, rid, code] of [
      ['退款响应验签失败', 'REF_BADSIG-1', 'PINGPONG_SIGNATURE_INVALID'],
      ['退款响应 merchantRefundId 不一致', 'REF_MISMATCH-1', 'PINGPONG_API_ERROR'],
      ['退款响应状态非法', 'REF_BADSTATUS-1', 'PINGPONG_API_ERROR'],
      ['退款业务错误 107004', 'REF_APIFAIL-1', 'PINGPONG_API_ERROR']
    ]) {
      const o = await instore.pay('owner-a@example.test', Object.assign({}, basePay, { merchantTransactionId: 'ORD-' + rid, amount: '20.00', currency: 'USD', timeExpire: String(NOW_SEC + 900), notificationUrl: '' }), Object.assign({}, FIXED, { env: ENV }));
      if (o.ok) await instore.query('owner-a@example.test', { merchantTransactionId: 'ORD-' + rid }, Object.assign({}, FIXED, { env: ENV }));
      const r = await instore.refund('owner-a@example.test', { merchantTransactionId: 'ORD-' + rid, merchantRefundId: rid, amount: '20.00', currency: 'USD' }, Object.assign({}, FIXED, { env: ENV }));
      ok(!r.ok && r.code === code, label + ' 被识别为 ' + code, r && r.code);
      const exists = Object.values(instore.loadDb().refunds).some(x => x.merchantRefundId === rid);
      ok(!exists, label + ' 不落退款记录');
    }

    const rqInvalid = await instore.refundQuery('owner-a@example.test', {}, Object.assign({}, FIXED, { env: ENV }));
    ok(!rqInvalid.ok && rqInvalid.code === 'INVALID', '退款查询未提供任何退款标识返回 INVALID');
    const rqNotFound = await instore.refundQuery('owner-a@example.test', { merchantRefundId: 'NO-SUCH' }, Object.assign({}, FIXED, { env: ENV }));
    ok(!rqNotFound.ok && rqNotFound.code === 'NOT_FOUND', '退款查询本地不存在返回 NOT_FOUND');
    const rqWrongMid = await instore.refundQuery('owner-a@example.test', { merchantRefundId: 'RFD-PART-1', merchantTransactionId: 'OTHER' }, Object.assign({}, FIXED, { env: ENV }));
    ok(!rqWrongMid.ok && rqWrongMid.code === 'INVALID', '退款查询原交易流水号不匹配返回 INVALID');
    const rq1 = await instore.refundQuery('owner-a@example.test', { merchantRefundId: 'RFD-PART-1' }, Object.assign({}, FIXED, { env: ENV }));
    ok(rq1.ok && rq1.refund.status === 'SUCCESS' && rq1.refund.refundTime === String(NOW + 1000) && rq1.refund.refundEndingTime === String(NOW + 2000) && rq1.refund.resultCode === '000000' && rq1.refund.resultDescription === 'Refund successful' && rq1.refund.remark === 'refund remark' && rq1.order.status === 'SUCCESS', '退款查询更新状态、时间、结果与备注，原订单仍为 SUCCESS');
    const rqReq = stub.state.requests[stub.state.requests.length - 1];
    ok(rqReq.path === instore.PATHS.refundQuery && rqReq.signedOk && rqReq.biz.refundId === rf1.refund.transactionRefundId && rqReq.biz.merchantRefundId === 'RFD-PART-1' && rqReq.biz.merchantTransactionId === 'QRY-MISMATCH' && /^\d{13}$/.test(rqReq.biz.requestTime), '退款查询请求同时发送官方 refundId/merchantRefundId/merchantTransactionId 与 13 位 requestTime');
    stub.state.refundQueryStatus['RFD-PART-1'] = 'PROCESSING';
    const rqBack = await instore.refundQuery('owner-a@example.test', { merchantRefundId: 'RFD-PART-1' }, Object.assign({}, FIXED, { env: ENV }));
    ok(rqBack.ok && rqBack.refund.status === 'SUCCESS' && rqBack.refund.upstreamStatus === 'PROCESSING' && rqBack.refund.lastIgnoredStatus === 'PROCESSING', '退款 SUCCESS 终态不因后续 PROCESSING 回退');
    stub.state.refundQueryStatus['RFD-PART-1'] = 'SUCCESS';
    const rqByRid = await instore.refundQuery('owner-a@example.test', { refundId: rf1.refund.transactionRefundId }, Object.assign({}, FIXED, { env: ENV }));
    ok(rqByRid.ok && rqByRid.refund.merchantRefundId === 'RFD-PART-1', '退款查询支持按官方 refundId 定位本地退款');
    stub.state.refundQueryOverride['RFD-PART-1'] = { amount: '8.88', currency: 'EUR' };
    const rqMis = await instore.refundQuery('owner-a@example.test', { merchantRefundId: 'RFD-PART-1' }, Object.assign({}, FIXED, { env: ENV }));
    ok(rqMis.ok && rqMis.refund.upstreamAmountMismatch === '8.88' && rqMis.refund.upstreamCurrencyMismatch === 'EUR' && rqMis.refund.amount === '4.00' && rqMis.refund.currency === 'USD', '退款查询金额/币种不一致时保留本地值并标记');
    for (const [label, ov, code] of [
      ['退款查询状态缺失', { missingStatus: true }, 'PINGPONG_API_ERROR'],
      ['退款查询状态非法', { status: 'ACCEPT_SUCCESS' }, 'PINGPONG_API_ERROR'],
      ['退款查询验签失败', { badSign: true }, 'PINGPONG_SIGNATURE_INVALID']
    ]) {
      stub.state.refundQueryOverride['RFD-PART-1'] = ov;
      const r = await instore.refundQuery('owner-a@example.test', { merchantRefundId: 'RFD-PART-1' }, Object.assign({}, FIXED, { env: ENV }));
      ok(!r.ok && r.code === code, label + ' 被拒绝为 ' + code, r && r.code);
    }
    stub.state.refundQueryOverride['RFD-PART-1'] = {};

    section('F. 取消订单与异步通知');
    const cancelNotFound = await instore.cancel('owner-a@example.test', { merchantTransactionId: 'NO-SUCH' }, Object.assign({}, FIXED, { env: ENV }));
    ok(!cancelNotFound.ok && cancelNotFound.code === 'NOT_FOUND', '取消不存在订单返回 NOT_FOUND');
    const payCancel = await instore.pay('owner-a@example.test', Object.assign({}, basePay, { merchantTransactionId: 'CANCEL-1', amount: '20.00', currency: 'USD', timeExpire: String(NOW_SEC + 900), notificationUrl: '' }), Object.assign({}, FIXED, { env: ENV }));
    ok(payCancel.ok, '创建待取消订单');
    const c1 = await instore.cancel('owner-a@example.test', { merchantTransactionId: 'CANCEL-1' }, Object.assign({}, FIXED, { env: ENV }));
    ok(c1.ok && c1.cancelStatus === 'CANCEL_SUCCESS' && c1.order.status === 'CLOSED' && c1.order.cancelStatus === 'CANCEL_SUCCESS', '取消成功（CANCEL_SUCCESS）后本地状态置为 CLOSED 并记录取消状态');
    const cReq = stub.state.requests[stub.state.requests.length - 1];
    ok(cReq.path === instore.PATHS.cancel && cReq.signedOk && /^\d{13}$/.test(cReq.biz.requestTime) && cReq.biz.merchantTransactionId === 'CANCEL-1', '取消请求带 13 位 requestTime 与 merchantTransactionId');
    stub.state.cancelMode['OK-PAY-1'] = { cancelStatus: 'CANCEL_FAIL_PAID' };
    const cPaid = await instore.cancel('owner-a@example.test', { merchantTransactionId: 'OK-PAY-1' }, Object.assign({}, FIXED, { env: ENV }));
    ok(cPaid.ok && cPaid.cancelStatus === 'CANCEL_FAIL_PAID' && cPaid.order.status === 'SUCCESS', '已支付订单取消返回 CANCEL_FAIL_PAID，本地支付成功状态不被改写');
    const payCancelProc = await instore.pay('owner-a@example.test', Object.assign({}, basePay, { merchantTransactionId: 'CANCEL-PROC', amount: '20.00', currency: 'USD', timeExpire: String(NOW_SEC + 900), notificationUrl: '' }), Object.assign({}, FIXED, { env: ENV }));
    ok(payCancelProc.ok, '创建取消处理中测试订单');
    stub.state.cancelMode['CANCEL-PROC'] = { cancelStatus: 'CANCEL_PROCESSING' };
    const cProc = await instore.cancel('owner-a@example.test', { merchantTransactionId: 'CANCEL-PROC' }, Object.assign({}, FIXED, { env: ENV }));
    ok(cProc.ok && cProc.cancelStatus === 'CANCEL_PROCESSING' && cProc.order.status === 'PROCESSING', 'CANCEL_PROCESSING 时保持原订单状态并记录 cancelStatus');
    for (const [label, mode, code] of [
      ['取消响应 merchantTransactionId 不一致', { badId: true }, 'PINGPONG_API_ERROR'],
      ['取消响应缺少 cancelStatus', { missing: true }, 'PINGPONG_API_ERROR'],
      ['取消响应验签失败', { badSign: true }, 'PINGPONG_SIGNATURE_INVALID']
    ]) {
      stub.state.cancelMode['CANCEL-PROC'] = mode;
      const r = await instore.cancel('owner-a@example.test', { merchantTransactionId: 'CANCEL-PROC' }, Object.assign({}, FIXED, { env: ENV }));
      ok(!r.ok && r.code === code, label + ' 被拒绝为 ' + code, r && r.code);
    }

    const credsA = stub.credsByAcc['ACC-ONE'];
    const credsB = stub.credsByAcc['ACC-TWO'];
    const payNotify = await instore.pay('owner-a@example.test', Object.assign({}, basePay, { merchantTransactionId: 'NOTIFY-1', amount: '30.00', currency: 'USD', timeExpire: String(NOW_SEC + 900), notificationUrl: 'https://merchant.example.test/notify' }), Object.assign({}, FIXED, { env: ENV }));
    ok(payNotify.ok, '创建用于异步通知测试的订单');
    const notifyBiz = {
      amount: '30.00', currency: 'USD', transactionTime: NOW, transactionEndTime: NOW + 3000,
      merchantTransactionId: 'NOTIFY-1', transactionId: 'PP-TXN-NOTIFY-1', notifyType: 'RECHARGE',
      status: 'SUCCESS', requestId: 'REQ-OK-1', remark: 'notify remark', captureDelayHours: 0,
      paymentMethod: { type: 'QR Payment' },
      issuerInfo: { issuerResultCode: '00', issuerResultMsg: 'Approved by issuer' },
      cardInfo: { cardLevel: 'CLASSIC', cardType: 'CREDIT', firstName: 'Test', lastName: 'User', firstSixDigits: '411111', lastFourDigits: '1111', ipCountry: 'US', isoCountry: 'UNITED STATES', issuringBank: 'Bank', isoCountryA2: 'US', paymentBrand: 'VISA' }
    };
    const nBadSig = instore.handleNotify(signedNotify(instore, credsA, notifyBiz, { badSign: true }));
    ok(!nBadSig.ok && nBadSig.code === 'PINGPONG_SIGNATURE_INVALID', '异步通知验签失败被拒绝');
    const nNoSign = instore.handleNotify(signedNotify(instore, credsA, notifyBiz, { noSign: true }));
    ok(!nNoSign.ok && nNoSign.code === 'PINGPONG_SIGNATURE_INVALID', '异步通知缺少签名被拒绝');
    const nNoCred = instore.handleNotify(signedNotify(instore, { accId: 'NONE', clientId: 'NONE', secretKey: 'X', signType: 'SHA256' }, notifyBiz));
    ok(!nNoCred.ok && nNoCred.code === 'NO_CREDENTIAL', '未知终端商户的通知被拒绝');
    const nWrongMid = instore.handleNotify(signedNotify(instore, credsA, Object.assign({}, notifyBiz, { merchantTransactionId: 'NO-SUCH' })));
    ok(!nWrongMid.ok && nWrongMid.code === 'NOT_FOUND', '未知订单异步通知返回 NOT_FOUND');
    const nAmt = instore.handleNotify(signedNotify(instore, credsA, Object.assign({}, notifyBiz, { amount: '31.00' })));
    ok(!nAmt.ok && nAmt.code === 'INVALID' && /金额/.test(nAmt.msg), '通知金额与本地不一致被拒绝，不更新状态');
    const nCur = instore.handleNotify(signedNotify(instore, credsA, Object.assign({}, notifyBiz, { currency: 'EUR' })));
    ok(!nCur.ok && nCur.code === 'INVALID' && /币种/.test(nCur.msg), '通知币种与本地不一致被拒绝，不更新状态');
    const nTxn = instore.handleNotify(signedNotify(instore, credsA, Object.assign({}, notifyBiz, { transactionId: 'OTHER-TXN' })));
    ok(!nTxn.ok && nTxn.code === 'INVALID', '通知交易流水号不一致被拒绝');
    const nBadStatus = instore.handleNotify(signedNotify(instore, credsA, Object.assign({}, notifyBiz, { status: 'PROCESSING' })));
    ok(!nBadStatus.ok && nBadStatus.code === 'PINGPONG_API_ERROR', '支付通知使用非通知状态枚举被拒绝');
    const nBadJson = instore.handleNotify(signedNotify(instore, credsA, '{bad-json'));
    ok(!nBadJson.ok && nBadJson.code === 'PINGPONG_API_ERROR', '通知 bizContent 非合法 JSON 被拒绝');
    const beforeNotify = instore.loadDb().orders['owner-a@example.test|NOTIFY-1'];
    ok(beforeNotify.status === 'PROCESSING' && !beforeNotify.lastNotifyAt, '以上被拒绝通知全部未改动本地订单');
    const nOk = instore.handleNotify(signedNotify(instore, credsA, notifyBiz), FIXED);
    ok(nOk.ok && nOk.order.status === 'SUCCESS' && nOk.order.transactionEndingTime === String(NOW + 3000) && nOk.order.lastNotifyAt === new Date(NOW).toISOString() && nOk.order.notifyCardInfo && nOk.order.notifyCardInfo.paymentBrand === 'VISA' && nOk.order.remark === 'payment test', '合法异步通知验签通过后更新终态、通知时间、卡信息并保留原订单备注');
    const savedNotify = instore.loadDb().orders['owner-a@example.test|NOTIFY-1'];
    ok(savedNotify.notifyCardInfo && savedNotify.notifyCardInfo.paymentBrand === 'VISA' && savedNotify.notifyCardInfo.lastFourDigits === '1111' && savedNotify.notifyIssuerCode === '00' && savedNotify.notifyIssuerMsg === 'Approved by issuer' && savedNotify.notifyPaymentMethod === 'QR Payment', '通知中的卡信息、发卡行与支付方式按官方字段保存');
    const nRegress = instore.handleNotify(signedNotify(instore, credsA, Object.assign({}, notifyBiz, { status: 'FAILED' })), FIXED);
    ok(nRegress.ok && nRegress.order.status === 'SUCCESS' && nRegress.order.upstreamStatus === 'FAILED' && nRegress.order.lastIgnoredStatus === 'FAILED', '重复/乱序通知不会把 SUCCESS 终态回退为 FAILED');

    section('G. 多租户模块隔离');
    const listA = instore.list('owner-a@example.test');
    const listB = instore.list('owner-b@example.test');
    ok(listA.orders.length > 0 && listB.orders.length === 0, '商家 B 看不到商家 A 的终端订单');
    const bQuery = await instore.query('owner-b@example.test', { merchantTransactionId: 'OK-PAY-1' }, Object.assign({}, FIXED, { env: ENV }));
    ok(!bQuery.ok && bQuery.code === 'NOT_FOUND', '商家 B 查询商家 A 的订单返回 NOT_FOUND');
    const bRefund = await instore.refund('owner-b@example.test', { merchantTransactionId: 'QRY-MISMATCH', merchantRefundId: 'RFD-CROSS', amount: '1.00', currency: 'USD' }, Object.assign({}, FIXED, { env: ENV }));
    ok(!bRefund.ok && bRefund.code === 'NOT_FOUND', '商家 B 不能退款商家 A 的订单');
    const bCancel = await instore.cancel('owner-b@example.test', { merchantTransactionId: 'CANCEL-PROC' }, Object.assign({}, FIXED, { env: ENV }));
    ok(!bCancel.ok && bCancel.code === 'NOT_FOUND', '商家 B 不能取消商家 A 的订单');
    const bNotify = instore.handleNotify(signedNotify(instore, credsB, notifyBiz), FIXED);
    ok(!bNotify.ok && bNotify.code === 'NOT_FOUND', '商家 B 的密钥签名通知不能更新商家 A 的订单');

    section('H. HTTP 全链路：凭证、下单、查询、退款、取消、公开通知');
    const { server: srv } = require('./platform-api');
    server = srv;
    await new Promise(r => server.listen(0, '127.0.0.1', r));
    PORT = server.address().port;
    const sa = await request(PORT, 'POST', '/api/auth/login', { username: 'superadmin', password: process.env.SUPERADMIN_PWD });
    SA = sa.body.token;
    ok(sa.status === 200 && SA, '超管登录成功');
    for (const [email, name] of [['ppi.one@example.test', '终端商家一'], ['ppi.two@example.test', '终端商家二']]) {
      await request(PORT, 'POST', '/api/auth/register', { email, password: 'PingPongInStore!2026', displayName: name });
      await request(PORT, 'POST', '/api/admin/authorize', { username: email, authorized: true, paymentMethod: '演示对公', paymentAmount: 1999, plan: 'starter', months: 12 }, SA);
    }
    TOK1 = (await request(PORT, 'POST', '/api/auth/login', { email: 'ppi.one@example.test', password: 'PingPongInStore!2026' })).body.token;
    TOK2 = (await request(PORT, 'POST', '/api/auth/login', { email: 'ppi.two@example.test', password: 'PingPongInStore!2026' })).body.token;
    ok(TOK1 && TOK2, '两个商家登录成功');

    const hNoAuth = await request(PORT, 'GET', '/api/settlement/pingpong/instore/list', null, null);
    ok(hNoAuth.status === 401, '终端列表未登录返回 401');
    const hEmpty = await request(PORT, 'GET', '/api/settlement/pingpong/instore/list', null, TOK1);
    ok(hEmpty.status === 200 && hEmpty.body.ok && hEmpty.body.credentials.configured === false && hEmpty.body.orders.length === 0, '新商家初始无凭证、无订单');
    const hCredBad = await request(PORT, 'POST', '/api/settlement/pingpong/instore/credentials', { environment: 'mars', accId: 'A', clientId: 'C', secretKey: 'S' }, TOK1);
    ok(hCredBad.status === 400 && hCredBad.body.code === 'INVALID', 'HTTP 非法环境凭证保存被拒绝');
    const hCred1 = await request(PORT, 'POST', '/api/settlement/pingpong/instore/credentials', {
      environment: 'sandbox', accId: 'HTTP-ACC-ONE', clientId: 'HTTP-CLI-ONE', secretKey: 'HTTP-SECRET-ONE', signType: 'SHA256',
      defaultDeviceSn: 'NEC300067041', defaultDeviceModel: 'N950S', defaultCashierDeviceId: '111',
      defaultShopperIp: '47.98.1.1', defaultTradeCountry: 'MY'
    }, TOK1);
    ok(hCred1.status === 200 && hCred1.body.ok && hCred1.body.credentials.configured === true && hCred1.body.credentials.hasSecretKey === true && JSON.stringify(hCred1.body).indexOf('HTTP-SECRET-ONE') < 0, 'HTTP 保存商家一终端凭证成功且不回显密钥', hCred1.status + ':' + JSON.stringify(hCred1.body).slice(0, 200));
    const hCred2 = await request(PORT, 'POST', '/api/settlement/pingpong/instore/credentials', {
      environment: 'sandbox', accId: 'HTTP-ACC-TWO', clientId: 'HTTP-CLI-TWO', secretKey: 'HTTP-SECRET-TWO', signType: 'MD5',
      defaultDeviceSn: 'DEV-B', defaultDeviceModel: 'MODEL-B', defaultCashierDeviceId: '222',
      defaultShopperIp: '47.98.1.2', defaultTradeCountry: 'US'
    }, TOK2);
    ok(hCred2.status === 200 && hCred2.body.ok && hCred2.body.credentials.signType === 'MD5' && JSON.stringify(hCred2.body).indexOf('HTTP-SECRET-TWO') < 0, 'HTTP 保存商家二终端凭证成功且各自签名方式独立', hCred2.status + ':' + JSON.stringify(hCred2.body).slice(0, 200));
    const hCredDup = await request(PORT, 'POST', '/api/settlement/pingpong/instore/credentials', {
      environment: 'sandbox', accId: 'HTTP-ACC-ONE', clientId: 'HTTP-CLI-ONE', secretKey: 'X', signType: 'SHA256'
    }, TOK2);
    ok(hCredDup.status === 400 && hCredDup.body.code === 'INVALID' && /已绑定/.test(hCredDup.body.msg), 'HTTP 其他商家不能重复绑定已被占用的 accId/clientId', hCredDup.status + ':' + hCredDup.body.code);
    const hCredGet = await request(PORT, 'GET', '/api/settlement/pingpong/instore/credentials', null, TOK1);
    ok(hCredGet.status === 200 && hCredGet.body.configured === true && hCredGet.body.accId === 'HTTP-ACC-ONE' && hCredGet.body.signType === 'SHA256' && !('secretKey' in hCredGet.body) && JSON.stringify(hCredGet.body).indexOf('HTTP-SECRET-ONE') < 0, 'HTTP 读取脱敏凭证不泄露密钥');
    const vaultRaw = fs.readFileSync(path.join(DATA, vault.FILE), 'utf8');
    ok(vaultRaw.indexOf('SECRET-ONE') < 0 && vaultRaw.indexOf('SECRET-TWO') < 0 && vaultRaw.indexOf('HTTP-SECRET-ONE') < 0 && vaultRaw.indexOf('HTTP-SECRET-TWO') < 0, 'HTTP 保存后凭证文件仍不含明文密钥');
    const hCredKeep = await request(PORT, 'POST', '/api/settlement/pingpong/instore/credentials', { environment: 'sandbox', accId: 'HTTP-ACC-ONE', clientId: 'HTTP-CLI-ONE', signType: 'SHA256', defaultDeviceSn: 'NEC300067041', defaultDeviceModel: 'N950S', defaultCashierDeviceId: '111', defaultShopperIp: '47.98.1.1', defaultTradeCountry: 'MY' }, TOK1);
    ok(hCredKeep.status === 200 && vault.resolve('ppi.one@example.test').secretKey === 'HTTP-SECRET-ONE', 'HTTP 留空密钥更新默认设备信息后原密钥仍可解密使用');
    const hPay1 = await request(PORT, 'POST', '/api/settlement/pingpong/instore/pay', { amount: '55.00', currency: 'USD', paymentMethod: 'QR Payment', tradeCountry: 'US', remark: 'http pay 1' }, TOK1);
    ok(hPay1.status === 200 && hPay1.body.ok && hPay1.body.order.status === 'PROCESSING' && hPay1.body.order.amount === '55.00' && hPay1.body.order.deviceSn === 'NEC300067041' && hPay1.body.order.cashierDeviceId === '111' && JSON.stringify(hPay1.body).indexOf('HTTP-SECRET-ONE') < 0, 'HTTP 商家一下单成功，自动使用本商家默认设备信息');
    const mid1 = hPay1.body.order.merchantTransactionId;
    const hPay2 = await request(PORT, 'POST', '/api/settlement/pingpong/instore/pay', { amount: '66.00', currency: 'MYR', paymentMethod: 'QR-POSScan', tradeCountry: 'MY', remark: 'http pay 2' }, TOK2);
    ok(hPay2.status === 200 && hPay2.body.ok && hPay2.body.order.paymentMethod === 'QR-POSScan', 'HTTP 商家二下单成功（各自凭证与环境）', hPay2.status + ':' + JSON.stringify(hPay2.body).slice(0, 300));
    const mid2 = hPay2.body.order.merchantTransactionId;
    const crossQuery = await request(PORT, 'POST', '/api/settlement/pingpong/instore/query', { merchantTransactionId: mid1 }, TOK2);
    ok(crossQuery.status === 404 && crossQuery.body.code === 'NOT_FOUND', 'HTTP 商家二查询商家一订单被隔离为 404');
    const crossRefund = await request(PORT, 'POST', '/api/settlement/pingpong/instore/refund', { merchantTransactionId: mid1, amount: '1.00', currency: 'USD' }, TOK2);
    ok(crossRefund.status === 404 && crossRefund.body.code === 'NOT_FOUND', 'HTTP 商家二退款商家一订单被隔离为 404');
    const crossCancel = await request(PORT, 'POST', '/api/settlement/pingpong/instore/cancel', { merchantTransactionId: mid1 }, TOK2);
    ok(crossCancel.status === 404 && crossCancel.body.code === 'NOT_FOUND', 'HTTP 商家二取消商家一订单被隔离为 404');
    const list1 = await request(PORT, 'GET', '/api/settlement/pingpong/instore/list', null, TOK1);
    const list2 = await request(PORT, 'GET', '/api/settlement/pingpong/instore/list', null, TOK2);
    ok(list1.status === 200 && list1.body.orders.length === 1 && list1.body.orders[0].merchantTransactionId === mid1 &&
      list2.status === 200 && list2.body.orders.length === 1 && list2.body.orders[0].merchantTransactionId === mid2, 'HTTP 两个商家各自只看到自己的终端订单');

    const hQuery1 = await request(PORT, 'POST', '/api/settlement/pingpong/instore/query', { merchantTransactionId: mid1 }, TOK1);
    ok(hQuery1.status === 200 && hQuery1.body.ok && hQuery1.body.order.status === 'SUCCESS' && hQuery1.body.order.cardTransinfo.cardBrand === 'VISA', 'HTTP 查询商家一订单成功并返回官方卡信息');
    const hRefundBadCur = await request(PORT, 'POST', '/api/settlement/pingpong/instore/refund', { merchantTransactionId: mid1, amount: '10.00', currency: 'EUR' }, TOK1);
    ok(hRefundBadCur.status === 400 && hRefundBadCur.body.code === 'INVALID', 'HTTP 退款币种不一致被拒绝');
    const hRefund1 = await request(PORT, 'POST', '/api/settlement/pingpong/instore/refund', { merchantTransactionId: mid1, merchantRefundId: 'HTTP-RFD-1', amount: '10.00', currency: 'USD' }, TOK1);
    ok(hRefund1.status === 200 && hRefund1.body.ok && hRefund1.body.refund.status === 'ACCEPT_SUCCESS' && hRefund1.body.refund.amount === '10.00', 'HTTP 商家一退款请求成功返回受理状态');
    const hRefundQuery1 = await request(PORT, 'POST', '/api/settlement/pingpong/instore/refund-query', { merchantRefundId: 'HTTP-RFD-1' }, TOK1);
    ok(hRefundQuery1.status === 200 && hRefundQuery1.body.ok && hRefundQuery1.body.refund.status === 'SUCCESS', 'HTTP 商家一退款查询更新为 SUCCESS');
    const hListAfterRefund = await request(PORT, 'GET', '/api/settlement/pingpong/instore/list', null, TOK1);
    ok(hListAfterRefund.body.orders[0].refunds.length === 1 && hListAfterRefund.body.orders[0].refunds[0].status === 'SUCCESS', 'HTTP 终端列表展示订单关联退款结果');
    const hCancel2 = await request(PORT, 'POST', '/api/settlement/pingpong/instore/cancel', { merchantTransactionId: mid2 }, TOK2);
    ok(hCancel2.status === 200 && hCancel2.body.ok && hCancel2.body.cancelStatus === 'CANCEL_SUCCESS' && hCancel2.body.order.status === 'CLOSED', 'HTTP 商家二取消订单成功并关闭订单');

    const hPayErr = await request(PORT, 'POST', '/api/settlement/pingpong/instore/pay', { merchantTransactionId: 'PAY_RESPERR-HTTP', amount: '10.00', currency: 'USD', paymentMethod: 'QR Payment', tradeCountry: 'US' }, TOK1);
    ok(hPayErr.status === 400 && hPayErr.body.code === 'PINGPONG_API_ERROR' && JSON.stringify(hPayErr.body).indexOf('HTTP-SECRET-ONE') < 0, 'HTTP 上游业务错误返回 400 PINGPONG_API_ERROR 且不泄露密钥');
    const hPaySig = await request(PORT, 'POST', '/api/settlement/pingpong/instore/pay', { merchantTransactionId: 'PAY_BADSIG-HTTP', amount: '10.00', currency: 'USD', paymentMethod: 'QR Payment', tradeCountry: 'US' }, TOK1);
    ok(hPaySig.status === 502 && hPaySig.body.code === 'PINGPONG_SIGNATURE_INVALID', 'HTTP 上游响应验签失败返回 502 PINGPONG_SIGNATURE_INVALID');
    const hPayCrash = await request(PORT, 'POST', '/api/settlement/pingpong/instore/pay', { merchantTransactionId: 'PAY_CRASH-HTTP', amount: '10.00', currency: 'USD', paymentMethod: 'QR Payment', tradeCountry: 'US' }, TOK1);
    ok(hPayCrash.status === 502 && hPayCrash.body.code === 'PINGPONG_UNAVAILABLE', 'HTTP 上游连接中断返回 502 PINGPONG_UNAVAILABLE');
    const hContract = await request(PORT, 'POST', '/api/settlement/pingpong/instore/refund', { merchantTransactionId: mid1, amount: '1.00' }, TOK1);
    ok(hContract.status === 400 && hContract.body.code === 'CONTRACT_VIOLATION', 'HTTP 退款缺少必填 currency 时按契约拒绝');

    const notifyBizHttp = Object.assign({}, notifyBiz, { merchantTransactionId: mid1, transactionId: 'PP-TXN-' + mid1, amount: '55.00', currency: 'USD' });
    const credsHttpA = stub.credsByAcc['HTTP-ACC-ONE'];
    const nBodyBadSig = signedNotify(instore, credsHttpA, notifyBizHttp, { badSign: true });
    const nHttpBadSig = await request(PORT, 'POST', '/api/settlement/pingpong/instore/notify', nBodyBadSig, null);
    ok(nHttpBadSig.status === 401 && nHttpBadSig.body.code === 'PINGPONG_SIGNATURE_INVALID', '公开异步通知：验签失败返回 401 触发官方重试');
    const nHttpUnknown = await request(PORT, 'POST', '/api/settlement/pingpong/instore/notify', signedNotify(instore, { accId: 'ACC-NONE', clientId: 'CLI-NONE', secretKey: 'X', signType: 'SHA256' }, notifyBizHttp), null);
    ok(nHttpUnknown.status === 404 && nHttpUnknown.body.code === 'NO_CREDENTIAL', '公开异步通知：未知商户返回 404');
    const nHttpBadJson = await request(PORT, 'POST', '/api/settlement/pingpong/instore/notify', null, null, { rawBody: '{bad', contentType: 'application/json' });
    ok(nHttpBadJson.status === 400 && nHttpBadJson.body.code === 'INVALID', '公开异步通知：请求体非合法 JSON 返回 400');
    const nHttpAmt = await request(PORT, 'POST', '/api/settlement/pingpong/instore/notify', signedNotify(instore, credsHttpA, Object.assign({}, notifyBizHttp, { amount: '999.99' })), null);
    ok(nHttpAmt.status === 400 && nHttpAmt.body.code === 'INVALID', '公开异步通知：金额不一致返回 400 拒绝更新', nHttpAmt.status + ':' + nHttpAmt.body.code);
    const nHttpMissing = await request(PORT, 'POST', '/api/settlement/pingpong/instore/notify', signedNotify(instore, credsHttpA, Object.assign({}, notifyBizHttp, { merchantTransactionId: 'NO-SUCH' })), null);
    ok(nHttpMissing.status === 404 && nHttpMissing.body.code === 'NOT_FOUND', '公开异步通知：订单不存在返回 404', nHttpMissing.status + ':' + nHttpMissing.body.code);
    const nHttpOk = await request(PORT, 'POST', '/api/settlement/pingpong/instore/notify', signedNotify(instore, credsHttpA, notifyBizHttp), null);
    ok(nHttpOk.status === 200 && nHttpOk.body.ok === true, '公开异步通知：合法签名无需登录态返回 200 成功', nHttpOk.status + ':' + JSON.stringify(nHttpOk.body));
    const afterNotifyList = await request(PORT, 'GET', '/api/settlement/pingpong/instore/list', null, TOK1);
    const notifiedOrder = afterNotifyList.body.orders.filter(o => o.merchantTransactionId === mid1)[0];
    ok(notifiedOrder && notifiedOrder.status === 'SUCCESS' && notifiedOrder.lastNotifyAt, '公开异步通知在后台更新本地订单终态与通知时间');
    ok(afterNotifyList.status === 200 && JSON.stringify(afterNotifyList.body).indexOf('SECRET-ONE') < 0 && JSON.stringify(afterNotifyList.body).indexOf('HTTP-SECRET-ONE') < 0 && JSON.stringify(afterNotifyList.body).indexOf('HTTP-SECRET-TWO') < 0, 'HTTP 列表始终不泄露任何商家密钥');
  } catch (e) {
    fail++;
    console.log('  ❌ 未捕获异常：' + (e && e.stack || e));
  } finally {
    try { if (server) server.closeAllConnections(); if (server) server.close(); } catch (e) {}
    try { if (stub && stub.server) { stub.server.closeAllConnections(); stub.server.close(); } } catch (e) {}
    for (const k of Object.keys(saved)) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
  }
  console.log('\n============================================');
  console.log('PingPong 终端收单（云 MIS）：通过 ' + pass + ' / 失败 ' + fail);
  console.log('============================================');
  if (fail) process.exitCode = 1;
}
main();
