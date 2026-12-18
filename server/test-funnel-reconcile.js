// ============================================================
// test-funnel-reconcile.js — 跨文件效果链 + 账号激活/到期日期
// 覆盖 growth.json / business_flow.json / orders.json / settlements.json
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

(async () => {
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  PORT = server.address().port;
  const SA = (await req('POST', '/api/auth/login', { username: 'superadmin', password: process.env.SUPERADMIN_PWD })).body.token;
  ok(!!SA, '平台负责人登录');

  // ---- 账号激活日期 / 到期日期：后端真实字段并随会话刷新 ----
  const email = 'funnel-merchant@example.test';
  const reg = await req('POST', '/api/auth/register', { username: email, email, password: 'Funnel-pass-123', displayName: '效果链商家' });
  ok(reg.status === 200 && reg.body.ok === true && reg.body.user.authorized === false, '商家注册默认未激活');
  ok(reg.body.user.activatedAt === null && reg.body.user.expiresAt === null, '未激活账号不伪造激活/到期日期', JSON.stringify(reg.body.user));
  const authz = await req('POST', '/api/admin/authorize', { username: email, authorized: true, plan: 'pro', months: 6, paymentAmount: 0 }, SA);
  ok(authz.status === 200 && authz.body.user.authorized && !!authz.body.user.activatedAt && !!authz.body.user.expiresAt, '授权后返回激活日期与到期日期', JSON.stringify(authz.body.user));
  const activatedAt = authz.body.user.activatedAt;
  const expiresAt = authz.body.user.expiresAt;
  const login = await req('POST', '/api/auth/login', { email, password: 'Funnel-pass-123' });
  const T = login.body.token;
  ok(login.status === 200 && login.body.user.activatedAt === activatedAt && login.body.user.expiresAt === expiresAt, '登录响应包含激活日期与到期日期');
  const sess = await req('GET', '/api/auth/session', undefined, T);
  ok(sess.status === 200 && sess.body.ok && sess.body.user && sess.body.user.activatedAt === activatedAt && sess.body.user.expiresAt === expiresAt, '/api/auth/session 返回最新账号日期', JSON.stringify(sess.body));
  const plan = await req('GET', '/api/plans', undefined, T);
  ok(plan.status === 200 && plan.body.ok && plan.body.current.activatedAt === activatedAt && plan.body.current.expiresAt === expiresAt && typeof plan.body.current.daysLeft === 'number', '/api/plans 返回激活日期与剩余天数', JSON.stringify(plan.body.current));
  const renewed = await req('POST', '/api/admin/renew', { username: email, months: 1, paymentAmount: 0 }, SA);
  ok(renewed.status === 200 && renewed.body.user.activatedAt === activatedAt && renewed.body.user.expiresAt !== expiresAt, '续期保留首次激活日期并更新到期日期', JSON.stringify(renewed.body.user));
  const sess2 = await req('GET', '/api/auth/session', undefined, T);
  ok(sess2.body.user && sess2.body.user.expiresAt === renewed.body.user.expiresAt, '续期后原会话立即读到新到期日期');

  // ---- 建立跨系统/跨文件数据：经营流程 + 增长询盘 + 订单台账 + 结算单 ----
  const product = await req('POST', '/api/flow/products', {
    name: '效果链测试品',
    skus: [{ id: 'red', name: '红色款', attributes: { color: '红' } }],
    facts: [
      { skuId: '*', key: '材质', value: 'PP', source: '供应商资料表', evidenceId: 'EV-F1', validTo: '2027-12-31' },
      { skuId: '*', key: '起订量', value: 300, source: '供应商确认', evidenceId: 'EV-F2', validTo: '2027-12-31' }
    ]
  }, T);
  const productId = product.body.product && product.body.product.id;
  ok(product.status === 200 && !!productId, '创建经营流程商品');

  const flowInq = await req('POST', '/api/flow/inquiries', {
    productId, items: [{ skuId: 'red', color: '红', qty: 300 }], mix: true,
    cartonQty: 60, moq: 300, incoterm: 'FOB', destination: 'US', currency: 'USD'
  }, T);
  ok(flowInq.status === 200 && flowInq.body.ok, '创建经营流程询盘');
  const quote = await req('POST', '/api/flow/quotes', {
    productId, inquiryId: flowInq.body.inquiry.id,
    pricing: { unitPrice: 12, packagingFeePerUnit: 0.5, cartonQty: 60, moq: 300, currency: 'USD', validDays: 7 },
    compatibility: [{ key: '颜色', confirmed: true }]
  }, T);
  ok(quote.status === 200 && quote.body.ok && quote.body.quote.status === 'READY', '创建可发送报价');
  const accepted = await req('POST', '/api/flow/acceptances', {
    quoteId: quote.body.quote.quoteId, quoteVersion: 1, buyer: '测试买家', decision: 'accept', note: '确认'
  }, T);
  ok(accepted.status === 200 && accepted.body.ok && accepted.body.record.decision === 'accept', '记录买方接受报价');
  const inbox = await req('POST', '/api/growth/inquiries', { productId, buyer: '独立站访客', text: '需要 300 件，麻烦报价', source: 'landing:test' }, T);
  ok(inbox.status === 200 && inbox.body.ok, '写入增长工作台询盘');
  const flowOrder = await req('POST', '/api/flow/orders', { productId, revenueCny: 1000, refundsCny: 0, cogsCny: 600, settled: false }, T);
  ok(flowOrder.status === 200 && flowOrder.body.ok, '写入流程订单结果');

  const ledgerOrder = await req('POST', '/api/nodes/order', { orderNo: 'FUNNEL-ORD-1', qty: 2, amountUsd: 100, platform: 'Other', fxRate: 7.2 }, T);
  ok(ledgerOrder.status === 200 && ledgerOrder.body.ok && !!ledgerOrder.body.order, '写入订单台账 orders.json', JSON.stringify(ledgerOrder.body));
  const settlement = await req('POST', '/api/settlement/add', {
    orderNo: 'FUNNEL-ORD-1', platform: 'Other', currency: 'USD', grossAmount: 100,
    platformFee: 0, providerFee: 0, fxRate: 7.2, note: '效果链回款测试'
  }, T);
  ok(settlement.status === 200 && settlement.body.ok && settlement.body.settlement.cnyNet === 720, '写入结算单 settlements.json', JSON.stringify(settlement.body));

  // 手动导入事件仍参与漏斗，但系统镜像事件不重复计数
  await req('POST', '/api/growth/events', { productId, type: 'impression', value: 100, source: 'manual' }, T);
  await req('POST', '/api/growth/events', { productId, type: 'click', value: 10, source: 'manual' }, T);
  const diskGrowth = JSON.parse(fs.readFileSync(path.join(DATA, 'growth.json'), 'utf8'));
  const mirrored = diskGrowth.events.filter(e => e.owner === email && /^system:/.test(String(e.source || '')));
  ok(mirrored.length >= 4, '流程/询盘写入增长镜像事件', mirrored.map(e => e.type + ':' + e.source).join(','));

  const fun = await req('GET', '/api/growth/funnel', undefined, T);
  const fb = fun.body || {};
  ok(fun.status === 200 && fb.ok, '效果链接口可读');
  ok(fb.counts && fb.counts.impression === 100 && fb.counts.click === 10 && fb.rates.ctr === 10, '曝光/点击来自导入事件', JSON.stringify(fb.counts));
  ok(fb.counts.inquiry === 2 && fb.counts.quote === 1 && fb.counts.accepted === 1, '咨询/报价/接受来自真实记录且镜像事件不重复', JSON.stringify(fb.counts));
  ok(fb.counts.order === 2, '订单合并流程订单与订单台账', JSON.stringify(fb.counts));
  ok(fb.revenue && fb.revenue.settlements === 1 && fb.revenue.cnyNet === 720 && fb.revenue.settledOrders === 1 && fb.revenue.ordersWithoutSettlement === 0, '结算单与订单按订单号回写贯通', JSON.stringify(fb.revenue));
  ok(fb.sources && fb.sources.files.join(',') === 'growth.json,business_flow.json,orders.json,settlements.json', '响应标明跨文件数据来源', JSON.stringify(fb.sources));
  ok(fb.sources.ledgerOrders === 1 && fb.sources.flowOrders === 1 && fb.sources.flowQuotes === 1 && fb.sources.flowAcceptances === 1, '来源明细逐文件计数正确', JSON.stringify(fb.sources));
  ok(fb.reconciliation && fb.reconciliation.recordCounts && fb.reconciliation.recordCounts.inquiry === 2 && fb.reconciliation.systemEventCounts.quote === 1, '对账区区分记录、手动事件与系统镜像事件', JSON.stringify(fb.reconciliation));
  ok(/汇总自/.test(fb.note || ''), '非空漏斗标注真实汇总口径', fb.note);

  const byProduct = await req('GET', '/api/growth/funnel?productId=' + encodeURIComponent(productId), undefined, T);
  const pb = byProduct.body || {};
  ok(pb.counts && pb.counts.impression === 100 && pb.counts.inquiry === 2 && pb.counts.quote === 1 && pb.counts.accepted === 1 && pb.counts.order === 1, '按商品筛选仅统计归属该商品的记录', JSON.stringify(pb.counts));
  ok(pb.revenue && pb.revenue.settlements === 0 && pb.revenue.ordersWithoutSettlement === 0, '商品筛选下未绑定商品的台账订单/结算不误算', JSON.stringify(pb.revenue));

  // ---- 另一商家严格隔离 ----
  const otherEmail = 'funnel-other@example.test';
  await req('POST', '/api/auth/register', { username: otherEmail, email: otherEmail, password: 'Funnel-pass-123' });
  await req('POST', '/api/admin/authorize', { username: otherEmail, authorized: true, plan: 'starter', months: 1, paymentAmount: 0 }, SA);
  const otherLogin = await req('POST', '/api/auth/login', { email: otherEmail, password: 'Funnel-pass-123' });
  const otherFunnel = await req('GET', '/api/growth/funnel', undefined, otherLogin.body.token);
  ok(otherFunnel.status === 200 && Object.values(otherFunnel.body.counts).every(v => v === 0) && otherFunnel.body.sources.ledgerOrders === 0 && otherFunnel.body.revenue.settlements === 0, '另一商家看不到本商家漏斗与结算', JSON.stringify(otherFunnel.body.counts));

  console.log(`\n跨文件效果链与账号日期：${pass} 通过 / ${fail} 失败（共 ${pass + fail} 项）\n`);
  server.close();
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); try { server.close(); } catch {} process.exit(1); });
