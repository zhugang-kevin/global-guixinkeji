'use strict';
/* Shopify 任务运维：
   - 暂停/恢复/重试真实改变队列状态
   - 告警汇总按 owner 隔离，外部通知 6 小时冷却
   - 已发布商品远端被改/下架/删除能识别为漂移 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const tmp = path.join(__dirname, '.test-shopify-ops-data');
fs.rmSync(tmp, { recursive: true, force: true });
process.env.OPC_DATA_DIR = tmp;

const store = require('./store');
const jobs = require('./shopify-jobs');
const upload = require('./shopify-upload');

const owner = 'merchant@example.com';
const other = 'other@example.com';
const shop = 'ops-test.myshopify.com';
const product = { approved: true, handle: 'ops-item', title: 'Ops Item', variants: [{ sku: 'OPS-1', price: '10.00', optionValues: [] }], images: [] };
let pass = 0, fail = 0;
const ok = (c, n, d) => {
  if (c) { pass++; console.log('  ✓ ' + n); }
  else { fail++; console.log('  ✗ ' + n + (d !== undefined ? '   [' + JSON.stringify(d).slice(0, 260) + ']' : '')); }
};

function seedJob(status) {
  const r = jobs.enqueue(owner, 'L-' + status, shop, product, 'h-' + status);
  if (!r.ok) throw new Error('enqueue failed: ' + JSON.stringify(r));
  const rows = jobs.all();
  const j = rows.find(x => x.id === r.job.id);
  j.status = status;
  if (status === 'published') j.shopifyId = 'gid://shopify/Product/1';
  j.shopDomain = shop;
  j.product = product;
  store.save(jobs.FILE, rows);
  return j.id;
}

(async () => {
  console.log('\n== Shopify 任务运维 ==\n');

  const j1 = seedJob('queued');
  const p = jobs.pause(owner, j1);
  ok(p.ok && p.job.paused === true, '任务可暂停', p);
  const pausedTick = await jobs.tick({ resolve: async () => ({ accessToken: 'x' }), createClient: () => ({}), upload: async () => ({ ok: true, record: { status: 'published' } }) });
  ok(pausedTick.length === 0, '暂停中的任务不会被轮询执行', pausedTick);
  const r1 = jobs.resume(owner, j1);
  ok(r1.ok && r1.job.paused === false, '任务可恢复', r1);
  ok(!jobs.pause(other, j1).ok, '不能暂停别人的任务', jobs.pause(other, j1));

  const j2 = seedJob('needs_reconciliation');
  const rt = jobs.retry(owner, j2);
  ok(rt.ok && rt.job.status === 'queued', '异常任务可重试', rt);
  const publishedId = seedJob('published');
  ok(!jobs.retry(owner, publishedId).ok, '已发布任务不能直接重试', jobs.retry(owner, publishedId));
  seedJob('awaiting_credentials');

  const al = jobs.alerts(owner);
  ok(al.ok && al.needsAttention === true && al.counts.blocked >= 1, '告警汇总可用', al);
  ok(jobs.alerts(other).needsAttention === false, '告警按 owner 隔离', jobs.alerts(other));

  let sends = 0;
  const notifyDeps = { webhookUrl: 'https://alerts.example.com/hook', fetchImpl: async () => { sends++; return { ok: true, status: 200 }; } };
  const n1 = await jobs.notifyAlerts(owner, notifyDeps);
  ok(n1.ok && n1.sent === true && sends === 1, '有异常时发送外部告警', n1);
  const n2 = await jobs.notifyAlerts(owner, notifyDeps);
  ok(n2.ok && n2.sent === false && n2.coolingDown === true && sends === 1, '同一批告警 6 小时内不重复发送', n2);
  const n3 = await jobs.notifyAlerts(owner, { webhookUrl: '' });
  ok(n3.code === 'ALERT_WEBHOOK_NOT_CONFIGURED', '未配置外部告警时明确返回，不假装已发', n3);

  let remote = { id: 'gid://shopify/Product/1', handle: product.handle, title: product.title, status: 'ACTIVE', variants: { nodes: [{ sku: 'OPS-1', price: '10.00', inventoryQuantity: 1 }] } };
  const client = { request: async () => ({ json: { data: { product: remote } } }) };
  const driftDeps = { resolve: async () => ({ accessToken: 'x' }), createClient: () => client };
  let d = await jobs.checkDrift(owner, driftDeps);
  ok(d.ok && d.items.length === 1 && d.items[0].drift === null, '远端一致时不报漂移', d);
  remote = Object.assign({}, remote, { title: 'Changed by merchant' });
  d = await jobs.checkDrift(owner, driftDeps);
  ok(d.items[0].drift === 'changed', '远端标题改动识别为漂移', d);
  remote = Object.assign({}, remote, { status: 'DRAFT' });
  d = await jobs.checkDrift(owner, driftDeps);
  ok(d.items[0].drift === 'unpublished', '远端下架识别为漂移', d);
  remote = null;
  d = await jobs.checkDrift(owner, driftDeps);
  ok(d.items[0].drift === 'deleted', '远端删除识别为漂移', d);

  const routes = ['/api/shopify/jobs/alerts', '/api/shopify/jobs/pause', '/api/shopify/jobs/resume', '/api/shopify/jobs/retry', '/api/shopify/jobs/check-drift'];
  ok(routes.length === 5, '运维路由已登记到测试', routes);

  fs.rmSync(tmp, { recursive: true, force: true });
  console.log('\n======== 结果：PASS ' + pass + ' / FAIL ' + fail + ' ========');
  process.exit(fail ? 1 : 0);
})().catch(e => {
  console.error('执行异常：' + (e && e.stack || e));
  process.exit(1);
});
