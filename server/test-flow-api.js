// ============================================================
// test-flow-api.js — 经营流程 API + 持久化 + owner 隔离
// ============================================================
require('./test-setup');
const { dataDir: DATA } = require('./test-isolate');
const http = require('http');
const fs = require('fs');
const path = require('path');
const { server } = require('./platform-api');

let pass = 0, fail = 0;
function ok(c, msg, extra) {
  if (c) { pass++; console.log('  ✅ ' + msg); }
  else { fail++; console.log('  ❌ ' + msg + (extra === undefined ? '' : ' → ' + extra)); }
}
let PORT = 0;
function req(method, p, body, token) {
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? null : Buffer.from(JSON.stringify(body), 'utf8');
    const headers = {};
    if (payload) { headers['Content-Type'] = 'application/json'; headers['Content-Length'] = payload.length; }
    if (token) headers.Authorization = 'Bearer ' + token;
    const r = http.request({ host: '127.0.0.1', port: PORT, path: p, method, headers }, (res) => {
      let buf = '';
      res.setEncoding('utf8');
      res.on('data', c => buf += c);
      res.on('end', () => {
        let j = null; try { j = JSON.parse(buf); } catch { j = { _raw: buf }; }
        resolve({ status: res.statusCode, body: j });
      });
    });
    r.on('error', reject);
    if (payload) r.write(payload);
    r.end();
  });
}
const FILE = path.join(DATA, 'business_flow.json');

(async () => {
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  PORT = server.address().port;
  const SA = (await req('POST', '/api/auth/login', { username: 'superadmin', password: process.env.SUPERADMIN_PWD })).body.token;
  ok(!!SA, '超管登录');

  const productBody = {
    name: '收纳盒',
    skus: [{ id: 'red', name: '红色收纳盒', attributes: { color: '红' } }, { id: 'blue', name: '蓝色收纳盒', attributes: { color: '蓝' } }],
    facts: [
      { skuId: '*', key: '材质', value: 'PP', source: '供应商参数表', evidenceId: 'EV-001', validTo: '2027-12-31' },
      { skuId: '*', key: '起订量', value: 300, source: '供应商确认', evidenceId: 'EV-002', validTo: '2027-12-31' },
    ],
  };
  const p = await req('POST', '/api/flow/products', productBody, SA);
  ok(p.status === 200 && p.body.ok && p.body.product && p.body.product.id, '创建商品事实档案', p.status + ':' + (p.body.code || ''));
  const productId = p.body.product && p.body.product.id;

  const list = await req('GET', '/api/flow/products', undefined, SA);
  ok(list.status === 200 && list.body.products.some(x => x.id === productId), 'GET 商品列表可读', list.status);

  const inq = await req('POST', '/api/flow/inquiries', {
    productId, items: [{ skuId: 'red', color: '红', qty: 200 }, { skuId: 'blue', color: '蓝', qty: 200 }],
    mix: true, cartonQty: 60, moq: 300, incoterm: 'FOB', destination: 'US', currency: 'USD',
  }, SA);
  ok(inq.status === 200 && inq.body.ok && inq.body.inquiry.id, '创建询价并落盘', inq.status);
  const inquiryId = inq.body.inquiry && inq.body.inquiry.id;

  const q = await req('POST', '/api/flow/quotes', {
    productId, inquiryId,
    pricing: { unitPrice: 12, packagingFeePerUnit: 0.5, cartonQty: 60, moq: 300, currency: 'USD', validDays: 7 },
    compatibility: [{ key: '颜色', confirmed: true }],
  }, SA);
  ok(q.status === 200 && q.body.ok && q.body.quote.totals.qty === 400, '创建组合报价', q.status + ':' + (q.body.code || ''));
  ok(q.body.quote && /^\/flow-confirm\.html\?token=[a-f0-9]{32}$/.test(q.body.quote.confirmUrl || ''), '买方确认链接指向真实可访问页面', q.body.quote && q.body.quote.confirmUrl);
  const legacyLink = await req('GET', '/app/flow-confirm.html?token=' + q.body.quote.confirmToken);
  ok(legacyLink.status === 200 && /报价确认/.test(legacyLink.body._raw || ''), '旧版 /app/ 买方确认链接仍可打开新页面', legacyLink.status);

  const unconfirmed = await req('POST', '/api/flow/quotes', {
    productId, inquiryId,
    pricing: { unitPrice: 12, packagingFeePerUnit: 0.5, cartonQty: 60, moq: 300, currency: 'USD', validDays: 7 },
    compatibility: [{ key: '输出电压 220V', confirmed: false }],
  }, SA);
  ok(unconfirmed.status === 200 && unconfirmed.body.quote.status === 'MANUAL' && !unconfirmed.body.quote.confirmUrl, '未确认条件不生成买方确认链接', unconfirmed.body.quote && unconfirmed.body.quote.status);

  const publicGet = await req('GET', '/api/flow/confirm/' + q.body.quote.confirmToken);
  ok(publicGet.status === 200 && publicGet.body.ok && publicGet.body.quote.quoteId === q.body.quote.quoteId, '买方确认链接可公开读取报价（无需登录）', publicGet.status);
  const publicAck = await req('POST', '/api/flow/confirm/' + q.body.quote.confirmToken, { buyer: '买方', decision: 'accept', note: '确认' });
  ok(publicAck.status === 200 && publicAck.body.ok && publicAck.body.record.decision === 'accept', '买方链接可提交确认', publicAck.status);

  const refsAdd = await req('POST', '/api/flow/refs', { refs: [{ id: 'img-1', type: 'image', productId, skuId: '*', factKey: '材质', factValue: 'PP', status: 'draft' }] }, SA);
  ok(refsAdd.status === 200 && refsAdd.body.ok && refsAdd.body.refs.length === 1, '资产引用可登记', refsAdd.status);
  const refsList = await req('GET', '/api/flow/refs', undefined, SA);
  ok(refsList.status === 200 && refsList.body.refs.some(x => x.id === 'img-1'), '资产引用可读取', refsList.status);

  const manualQuote = await req('POST', '/api/flow/quotes', {
    productId, inquiryId,
    pricing: { unitPrice: 12, packagingFeePerUnit: -20, cartonQty: 60, moq: 300, currency: 'USD', validDays: 7 },
    compatibility: [{ key: '颜色', confirmed: true }],
  }, SA);
  ok(manualQuote.status === 400 && manualQuote.body.code === 'QUOTE_BLOCKED', '负包装费被拒绝，不生成报价', manualQuote.status + ':' + (manualQuote.body.code || ''));

  const locked = await req('POST', '/api/flow/quotes', {
    productId, inquiryId, quoteId: q.body.quote.quoteId,
    pricing: { unitPrice: 13, packagingFeePerUnit: 0.5, cartonQty: 60, moq: 300, currency: 'USD' },
    compatibility: [{ key: '颜色', confirmed: true }],
  }, SA);
  ok(locked.status === 400 && locked.body.code === 'QUOTE_LOCKED', '已接受版本不能被覆盖', locked.status + ':' + (locked.body.code || ''));

  const imp = await req('POST', '/api/flow/impact', {
    change: { productId, skuId: '*', key: '材质', from: 'PP', to: 'ABS' },
    refs: [
      { id: 'img-1', type: 'image', productId, skuId: '*', factKey: '材质', factValue: 'PP', status: 'draft' },
      { id: 'order-1', type: 'order', productId, skuId: '*', factKey: '材质', factValue: 'PP', status: 'fulfilled' },
    ],
  }, SA);
  ok(imp.status === 200 && imp.body.ok && imp.body.impact.affected.length === 2, '变更影响清单可查', imp.status);

  const ack = await req('POST', '/api/flow/acceptances', {
    quoteId: q.body.quote.quoteId, quoteVersion: 1, buyer: '义乌客户', decision: 'revise', note: '蓝色改 300',
  }, SA);
  ok(ack.status === 200 && ack.body.ok && ack.body.record.decision === 'revise', '买方确认记录', ack.status);

  const noEvidence = await req('POST', '/api/flow/orders', { revenueCny: 140, refundsCny: 140, cogsCny: 50, feesCny: 0, settled: true }, SA);
  ok(noEvidence.status === 400 && noEvidence.body.code === 'SETTLEMENT_EVIDENCE_REQUIRED', '无结算凭证不能标实际利润', noEvidence.status + ':' + (noEvidence.body.code || ''));
  const ord = await req('POST', '/api/flow/orders', { revenueCny: 140, refundsCny: 140, cogsCny: 50, feesCny: 0, settled: true, settlementRef: 'ST-001', settledAt: '2026-11-19' }, SA);
  ok(ord.status === 200 && ord.body.ok && ord.body.order.profitKind === 'actual' && ord.body.order.profitCny === -50, '有结算凭证的订单结果落盘', ord.status + ':' + (ord.body.code || ''));

  const fun = await req('GET', '/api/growth/funnel', undefined, SA);
  ok(fun.status === 200 && fun.body.counts.inquiry >= 1 && fun.body.counts.quote >= 1 && fun.body.counts.order >= 1, '询盘/报价/订单自动写入效果链', [fun.status, JSON.stringify(fun.body)]);

  const disk = fs.existsSync(FILE) ? JSON.parse(fs.readFileSync(FILE, 'utf8')) : null;
  ok(disk && disk.products.length >= 1 && disk.quotes.length >= 1 && disk.orders.length >= 1, '数据真实落盘', FILE);
  ok(disk && disk.products.every(x => x.owner === 'superadmin'), '数据按 owner 归属', disk && disk.products.map(x => x.owner).join(','));

  // 另一个付费账号看不到 superadmin 的商品
  await req('POST', '/api/auth/register', { username: 'flow-tester', password: 'flow-test-pass-123', displayName: 'flow tester' }, SA);
  await req('POST', '/api/admin/authorize', { username: 'flow-tester', authorized: true, paymentMethod: 'wechat_qr', paymentNote: '测试', paymentAmount: 299, months: 12 }, SA);
  const T2 = (await req('POST', '/api/auth/login', { username: 'flow-tester', password: 'flow-test-pass-123' })).body.token;
  const list2 = await req('GET', '/api/flow/products', undefined, T2);
  ok(list2.status === 200 && list2.body.products.length === 0, 'owner 隔离：另一个账号看不到', list2.status);

  console.log(`\n经营流程 API：${pass} 通过 / ${fail} 失败（共 ${pass + fail} 项）\n`);
  server.close();
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); try { server.close(); } catch {} process.exit(1); });
