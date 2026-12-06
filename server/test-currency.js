'use strict';
const fs = require('fs');
const path = require('path');

const tmp = path.join(__dirname, '.test-currency-data');
fs.rmSync(tmp, { recursive: true, force: true });
process.env.OPC_DATA_DIR = tmp;

const stores = require('./store-core');
const nodes = require('./ecosystem-nodes');

const owner = 'currency@example.com';
let pass = 0, fail = 0;
const ok = (c, n, d) => {
  if (c) { pass++; console.log('  ✓ ' + n); }
  else { fail++; console.log('  ✗ ' + n + (d !== undefined ? ' [' + JSON.stringify(d).slice(0, 240) + ']' : '')); }
};

(async () => {
  console.log('\n== 多币种口径 ==\n');
  const sr = stores.addStore({ name: 'Currency Store', platform: 'Shopify', status: 'active' }, owner);
  if (!sr.ok) throw new Error(JSON.stringify(sr));
  const storeId = sr.store.id;
  const a = nodes.addOrder({ orderNo: 'USD-1', storeId, qty: 1, amountUsd: 100, currency: 'USD' }, owner);
  const b = nodes.addOrder({ orderNo: 'TWD-1', storeId, qty: 2, amountUsd: 200, currency: 'TWD' }, owner);
  const c = nodes.addOrder({ orderNo: 'USD-2', storeId, qty: 1, amountUsd: 50, currency: 'USD' }, owner);
  ok(a.ok && b.ok && c.ok, '多币种订单写入成功');
  nodes.updateOrder('USD-1', { refundedAmount: 20, refundStatus: 'partial' }, owner);

  const st = stores.statsFor(storeId, owner);
  ok(st.salesByCurrency.USD === 150 && st.salesByCurrency.TWD === 200, '店铺成交额按币种分组', st.salesByCurrency);
  ok(st.salesUsd === 150 && st.mixedCurrency === true, '美元合计只统计 USD，不再混加 TWD', { salesUsd: st.salesUsd, mixed: st.mixedCurrency });
  ok(st.refundedByCurrency.USD === 20 && st.netByCurrency.USD === 130, '退款按币种单独记录并计算净额', { refunded: st.refundedByCurrency, net: st.netByCurrency });

  const ov = stores.overview(owner, {});
  ok(ov.total.salesByCurrency.USD === 150 && ov.total.salesByCurrency.TWD === 200, '总览按币种分组', ov.total.salesByCurrency);
  ok(ov.total.salesUsd === 150 && ov.total.mixedCurrency === true, '总览美元金额不混加其他币种', { usd: ov.total.salesUsd, mixed: ov.total.mixedCurrency });

  const g = nodes.graph(owner);
  const down = (g.nodes || []).find(n => n.id === 'downstream');
  ok(down.metrics.gmvByCurrency.USD === 150 && down.metrics.gmvByCurrency.TWD === 200 && down.metrics.mixedCurrency === true, '生意图谱按币种分组', down.metrics);

  fs.rmSync(tmp, { recursive: true, force: true });
  console.log('\n======== 结果：PASS ' + pass + ' / FAIL ' + fail + ' ========');
  process.exit(fail ? 1 : 0);
})().catch(e => {
  console.error('执行异常：' + (e && e.stack || e));
  process.exit(1);
});
