// ============================================================
// test-store.js — 店铺表 / 归属 / 筛选 / 隔离 真实 HTTP 回归
// ------------------------------------------------------------
// 验证的不是"接口返回 200"，而是：
//   - 商品/订单真的带 storeId，平台跟随店铺而不是各说各话；
//   - 店铺/平台/状态/日期/销量筛选由服务端真实执行；
//   - 不能把商品挂到别人的店，也不能删还有账的店；
//   - Temu 等平台是真实可选项，但系统不冒充已对接平台 API。
// ============================================================
require('./test-setup');
const { dataDir: DATA } = require('./test-isolate');
const http = require('http');
const fs = require('fs');
const path = require('path');
const { server } = require('./platform-api');

let pass = 0, fail = 0;
const failures = [];
function ok(cond, msg, extra) {
  if (cond) { pass++; console.log('  ✅ ' + msg); }
  else { fail++; failures.push(msg); console.log('  ❌ ' + msg + (extra === undefined ? '' : ' → ' + extra)); }
}
function section(t) { console.log('\n[' + t + ']'); }

let PORT = 0;
function request(method, p, body, token) {
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? null : Buffer.from(JSON.stringify(body), 'utf8');
    const headers = {};
    if (payload) { headers['Content-Type'] = 'application/json'; headers['Content-Length'] = payload.length; }
    if (token) headers['Authorization'] = 'Bearer ' + token;
    const r = http.request({ host: '127.0.0.1', port: PORT, path: p, method, headers }, (res) => {
      let buf = '';
      res.setEncoding('utf8');
      res.on('data', c => buf += c);
      res.on('end', () => {
        let j = null;
        try { j = JSON.parse(buf); } catch (e) { j = { _raw: buf }; }
        resolve({ status: res.statusCode, body: j });
      });
    });
    r.on('error', reject);
    if (payload) r.write(payload);
    r.end();
  });
}
const usersFile = () => JSON.parse(fs.readFileSync(path.join(DATA, 'users.json'), 'utf8'));

async function main() {
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  PORT = server.address().port;

  const login = await request('POST', '/api/auth/login', { username: 'superadmin', password: process.env.SUPERADMIN_PWD });
  const token = login.body && login.body.token;
  ok(!!token, '平台主登录成功');

  // ============================================================
  section('A. 平台目录：Temu 等是真实选项，但明确不是已对接');
  // ============================================================
  const pf = await request('GET', '/api/platforms', undefined, token);
  const ids = (pf.body.platforms || []).map(x => x.id);
  ok(pf.status === 200 && ids.indexOf('Temu') >= 0, '平台清单含 Temu');
  for (const p of ['Amazon', 'SHEIN', 'Walmart', 'eBay', 'TikTok Shop', 'Shopee', 'Shopify', '抖音小店', '微信小店', '快手小店', '淘宝', '天猫', '京东', '拼多多', 'Etsy']) {
    ok(ids.indexOf(p) >= 0, '平台清单含 ' + p);
  }
  ok(/不代表系统已对接/.test(pf.body.note || ''), '平台目录明确写出“不是已对接平台接口”');

  // ============================================================
  section('B. 店铺表：建店 / 重名 / 平台校验');
  // ============================================================
  const s1 = await request('POST', '/api/stores/add', { name: 'Temu-US 主店', platform: 'Temu', country: 'US', openedAt: '2026-03-01' }, token);
  ok(s1.status === 200 && s1.body.ok === true && s1.body.store.id, '创建 Temu 店铺成功');
  const storeId = s1.body.store.id;
  ok(s1.body.store.platform === 'Temu' && s1.body.store.platformLabel.indexOf('Temu') >= 0, '平台与显示名真实落库');

  const dup = await request('POST', '/api/stores/add', { name: 'temu-us 主店', platform: 'Amazon' }, token);
  ok(dup.body.ok === false && dup.body.code === 'EXISTS', '同账号重名店铺被拒绝（大小写不敏感）', dup.body.code);

  const badPlat = await request('POST', '/api/stores/add', { name: '乱填平台店', platform: '不存在的平台' }, token);
  ok(badPlat.body.ok === false && badPlat.body.code === 'INVALID', '不支持的平台被拒绝，不静默兜底', badPlat.body.code);

  const badDate = await request('POST', '/api/stores/add', { name: '日期错店', platform: 'Amazon', openedAt: '2026/03/01' }, token);
  ok(badDate.body.ok === false && badDate.body.code === 'INVALID', '开店日期格式错误被拒绝');

  // ============================================================
  section('C. 商品归属：storeId 决定平台，不能被请求体覆盖');
  // ============================================================
  const L1 = await request('POST', '/api/listing/save', {
    title: 'Tibetan silver pendant', desc: 'Handmade pendant', tags: ['tibetan'], priceUsd: 39,
    storeId, platform: 'Amazon'
  }, token);
  ok(L1.status === 200 && L1.body.ok === true && L1.body.listing.storeId === storeId, '商品绑定店铺成功');
  ok(L1.body.listing.platform === 'Temu', '商品平台跟随店铺（请求里写 Amazon 也不会串）', L1.body.listing.platform);

  const L2 = await request('POST', '/api/listing/save', {
    title: 'Felt bookmark', desc: 'Handmade bookmark', tags: ['felt'], priceUsd: 8
  }, token);
  ok(L2.body.ok === true && !L2.body.listing.storeId, '不选店铺仍可保存（记为未归店，不伪造归属）');

  const badStore = await request('POST', '/api/listing/save', { title: 'Bad store', storeId: 'ST-not-exists' }, token);
  ok(badStore.body.ok === false && badStore.body.code === 'STORE_NOT_FOUND', '挂到不存在的店被拒绝', badStore.body.code);

  // ============================================================
  section('D. 订单归属与销量：按店/平台/状态/日期/销量真实筛选');
  // ============================================================
  const O1 = await request('POST', '/api/nodes/order', {
    orderNo: 'TEMU-9001', qty: 2, amountUsd: 78, storeId,
    listingId: L1.body.listing.id, destCountry: 'US', fxRate: 7.2
  }, token);
  ok(O1.status === 200 && O1.body.ok === true, '订单写入成功');
  const order = O1.body.order || {};
  ok(order.storeId === storeId && order.platform === 'Temu', '订单归属店铺且平台跟随店铺', JSON.stringify({ storeId: order.storeId, platform: order.platform }));

  const L3 = await request('POST', '/api/listing/save', { title: 'Felt coaster', priceUsd: 12, storeId }, token);
  const O2 = await request('POST', '/api/nodes/order', {
    orderNo: 'TEMU-9002', qty: 7, amountUsd: 84, listingId: L3.body.listing.id, fxRate: 7.2
  }, token);
  ok(O2.body.ok === true && O2.body.order.storeId === storeId, '订单没填店铺但选了商品，自动跟随商品归属');

  const O3 = await request('POST', '/api/nodes/order', { orderNo: 'TEMU-9003', qty: 1, amountUsd: 5, fxRate: 7.2 }, token);
  ok(O3.body.ok === true && !O3.body.order.storeId, '不选店铺/商品的订单先记为未归店');
  const O3fix = await request('POST', '/api/nodes/order/update', { orderNo: 'TEMU-9003', storeId }, token);
  ok(O3fix.body.ok === true && O3fix.body.order.storeId === storeId && O3fix.body.order.platform === 'Temu', '旧订单可补归属店铺并跟随平台');
  await request('POST', '/api/nodes/order/update', { orderNo: 'TEMU-9003', status: 'cancelled' }, token);

  const ov = await request('GET', '/api/stores/overview?storeId=' + encodeURIComponent(storeId), undefined, token);
  const ovb = ov.body;
  ok(ovb.ok && ovb.total.products === 2 && ovb.total.orders === 3, '按店筛选：商品 2 / 订单 3', JSON.stringify(ovb.total));
  ok(ovb.total.salesQty === 9 && Math.abs(ovb.total.salesUsd - 162) < 0.01, '按店销量 9 件 / $162', JSON.stringify({ q: ovb.total.salesQty, usd: ovb.total.salesUsd }));

  const ovPlatBad = await request('GET', '/api/stores/overview?platform=Amazon', undefined, token);
  ok(ovPlatBad.body.total.products === 0 && ovPlatBad.body.total.orders === 0, '按 Amazon 筛不到 Temu 的商品/订单');
  const ovPlat = await request('GET', '/api/stores/overview?platform=Temu', undefined, token);
  ok(ovPlat.body.total.products === 2 && ovPlat.body.total.orders === 3, '按 Temu 筛到 2 个商品 / 3 个订单');

  const ovFuture = await request('GET', '/api/stores/overview?from=2099-01-01', undefined, token);
  ok(ovFuture.body.total.products === 0 && ovFuture.body.total.orders === 0, '日期筛选真的生效（未来日期筛不到）');

  const ovSales = await request('GET', '/api/stores/overview?sort=sales', undefined, token);
  ok(ovSales.body.products[0] && ovSales.body.products[0].id === L3.body.listing.id,
    '按销量排序：卖出 7 件的商品排第一', ovSales.body.products[0] && ovSales.body.products[0].title);

  const ovStatus = await request('GET', '/api/stores/overview?orderStatus=cancelled', undefined, token);
  ok(ovStatus.body.total.orders === 1 && ovStatus.body.orders[0].orderNo === 'TEMU-9003', '按订单状态筛选：只返回那 1 笔已取消订单');
  const ovProductStatus = await request('GET', '/api/stores/overview?productStatus=draft&storeId=' + encodeURIComponent(storeId), undefined, token);
  ok(ovProductStatus.body.total.products === 2, '按商品状态筛选：两个都是草稿');

  // ============================================================
  section('E. 删除与暂停：有账不能删，关店不能挂新账');
  // ============================================================
  const del = await request('POST', '/api/stores/remove', { id: storeId }, token);
  ok(del.body.ok === false && del.body.code === 'STORE_IN_USE', '还挂着商品/订单的店不能删', del.body.code);
  const pse = await request('POST', '/api/stores/update', { id: storeId, status: 'paused' }, token);
  ok(pse.body.ok === true && pse.body.store.status === 'paused', '店铺可暂停');
  const pausedL = await request('POST', '/api/listing/save', { title: 'Paused shop product', storeId }, token);
  ok(pausedL.body.ok === false && pausedL.body.code === 'STORE_PAUSED', '暂停店不能挂新商品', pausedL.body.code);
  const closed = await request('POST', '/api/stores/update', { id: storeId, status: 'closed' }, token);
  ok(closed.body.ok === true, '店铺可关闭');

  // ============================================================
  section('F. 结算归属：选了店铺，平台跟随店铺');
  // ============================================================
  const set = await request('POST', '/api/settlement/add', {
    storeId, platform: 'Amazon', grossAmount: 100, fxRate: 7.2, paymentProvider: 'PingPong'
  }, token);
  ok(set.status === 200 && set.body.ok === true && set.body.settlement.storeId === storeId, '回款绑定店铺成功');
  ok(set.body.settlement.platform === 'Temu', '回款平台跟随店铺（不是请求里的 Amazon）', set.body.settlement.platform);
  const setBadProv = await request('POST', '/api/settlement/add', {
    grossAmount: 100, fxRate: 7.2, paymentProvider: '未知收款商'
  }, token);
  ok(setBadProv.body.ok === false && ['INVALID', 'CONTRACT_VIOLATION'].indexOf(setBadProv.body.code) >= 0, '收款方式只允许 PingPong / 万里汇 / PayPal', setBadProv.body.code);

  // ============================================================
  section('G. 多租户：不能把商品挂到别人的店');
  // ============================================================
  const u2 = await request('POST', '/api/admin/users', { username: 'store2', email: 'store2@example.com', password: 'store2-pwd-123', displayName: '二号店' }, token);
  ok(u2.body.ok === true, '平台主代建第二个账号');
  const auth2 = await request('POST', '/api/admin/authorize', { username: 'store2', authorized: true, months: 12 }, token);
  ok(auth2.body.ok === true, '第二个账号已授权');
  const login2 = await request('POST', '/api/auth/login', { username: 'store2@example.com', password: 'store2-pwd-123' });
  const t2 = login2.body && login2.body.token;
  ok(!!t2, '第二个账号登录成功');

  const cross = await request('POST', '/api/listing/save', { title: '偷挂商品', storeId }, t2);
  ok(cross.body.ok === false && cross.body.code === 'STORE_NOT_FOUND', '不能把商品挂到别人的店', cross.body.code);
  const crossOrder = await request('POST', '/api/nodes/order', { orderNo: 'X-1', qty: 1, amountUsd: 1, storeId, fxRate: 7.2 }, t2);
  ok(crossOrder.body.ok === false && crossOrder.body.code === 'STORE_NOT_FOUND', '不能把订单挂到别人的店', crossOrder.body.code);
  const ownStore = await request('POST', '/api/stores/add', { name: 'Temu-US 主店', platform: 'Temu' }, t2);
  ok(ownStore.body.ok === true, '不同账号可以有自己的同名店铺（按账号隔离）');
  const otherOverview = await request('GET', '/api/stores/overview', undefined, t2);
  ok(otherOverview.body.total.stores === 1 && otherOverview.body.total.products === 0, '第二个账号只看到自己的店和自己的商品', JSON.stringify(otherOverview.body.total));

  // ============================================================
  section('H. 磁盘与审计：归属写进真实文件');
  // ============================================================
  const storesOnDisk = JSON.parse(fs.readFileSync(path.join(DATA, 'stores.json'), 'utf8'));
  ok(storesOnDisk.length === 2, 'stores.json 真实落盘 2 家店');
  const listingsOnDisk = JSON.parse(fs.readFileSync(path.join(DATA, 'listings.json'), 'utf8'));
  ok(listingsOnDisk.filter(x => x.storeId === storeId).length === 2, 'listings.json 中 2 个商品带同一 storeId');
  const ordersOnDisk = JSON.parse(fs.readFileSync(path.join(DATA, 'orders.json'), 'utf8'));
  ok(ordersOnDisk.every(o => o.storeId === storeId), 'orders.json 中订单全部带 storeId');
  ok(usersFile().every(u => u.role !== 'user' || u.username !== 'store2' || u.authorized === true),
    '第二个账号授权状态真实落盘');

  server.close();
  console.log('\n店铺与归属验证：通过 ' + pass + ' / 失败 ' + fail);
  if (failures.length) { console.log('失败项：'); failures.forEach(f => console.log('  - ' + f)); }
  process.exit(fail ? 1 : 0);
}
main().catch(e => {
  console.error('测试异常：', e);
  try { server.close(); } catch (x) { /* ignore */ }
  process.exit(1);
});
