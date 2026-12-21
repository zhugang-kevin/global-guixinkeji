'use strict';
/* 客户级 AI 月度硬额度：文本 tokens / AI 图片张数；以及额外店铺上限。 */
const fs = require('fs');
const os = require('os');
const path = require('path');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'guixin-quota-'));
process.env.OPC_DATA_DIR = tmp;
fs.writeFileSync(path.join(tmp, 'users.json'), JSON.stringify([
  { username: 'starter@test.local', email: 'starter@test.local', plan: 'starter', extraStores: 2 },
  { username: 'packs@test.local', email: 'packs@test.local', plan: 'starter', extraTextPacks: 1, extraImagePacks: 2 },
  { username: 'pro@test.local', email: 'pro@test.local', plan: 'pro' },
  { username: 'flagship@test.local', email: 'flagship@test.local', plan: 'flagship' }
]), 'utf8');

const planLimits = require('./plan-limits');
const quotaCore = require('./quota-core');
const contracts = require('./contracts');
let pass = 0, fail = 0;
function ok(cond, name, extra) {
  if (cond) { pass++; console.log('  ✅ ' + name); }
  else { fail++; console.log('  ❌ ' + name + (extra !== undefined ? ' → ' + JSON.stringify(extra).slice(0, 300) : '')); }
}

(async () => {
  console.log('\n== 套餐与额度配置 ==');
  const sLim = planLimits.limitsFor('starter@test.local');
  ok(sLim.stores === 3 && sLim.extraStores === 2 && sLim.users === 3 && sLim.textTokens === 100000 && sLim.imageGenerations === 20, '启航版含 1 基础店 + 2 额外店、3 用户、10 万 tokens、20 张图', sLim);
  ok(planLimits.limitsFor('pro@test.local').stores === 3 && planLimits.limitsFor('pro@test.local').users === 10, '成长版 3 店 / 10 用户');
  const pLim = planLimits.limitsFor('packs@test.local');
  ok(pLim.textTokens === 1100000 && pLim.imageGenerations === 120 && pLim.extraTextPacks === 1 && pLim.extraImagePacks === 2, '文本加量包 +100万 tokens、图片加量包 +50 张/包', pLim);
  ok(planLimits.limitsFor('flagship@test.local').stores === 10 && planLimits.limitsFor('flagship@test.local').users === 30 && planLimits.limitsFor('flagship@test.local').textTokens === 1000000 && planLimits.limitsFor('flagship@test.local').imageGenerations === 300, '专业版 10 店 / 30 用户 / 100 万 tokens / 300 张图');
  ok(planLimits.assertUserQuota('starter@test.local', 3).ok === false && planLimits.assertUserQuota('starter@test.local', 2).ok === true, '用户席位（含所有者）达 3 后拒绝新增');
  ok(contracts.get('auth.extraStores') && contracts.get('auth.extraStores').path === '/api/admin/extra-stores' && contracts.validate('auth.extraStores', { username: 'x@test.local', extraStores: 2 }).ok, '额外店铺管理契约与 /api/admin/extra-stores 已登记');

  console.log('\n== 文本 tokens 月度硬上限 ==');
  const t1 = quotaCore.assertTextQuota('starter@test.local');
  ok(t1.ok && t1.limit === 100000 && t1.used === 0, '初始文本额度可用');
  quotaCore.recordTextUsage('starter@test.local', { promptTokens: 40000, completionTokens: 20000 });
  quotaCore.recordTextUsage('starter@test.local', { promptTokens: 25000, completionTokens: 15000 });
  const used = quotaCore.readUsage('starter@test.local');
  ok(used.textTokens === 100000, '按真实 prompt+completion tokens 累计到 10 万', used);
  const t2 = quotaCore.assertTextQuota('starter@test.local');
  ok(t2.ok === false && t2.code === 'QUOTA_TEXT_EXCEEDED' && t2.used === 100000 && t2.limit === 100000, '达到 10 万 tokens 后拒绝继续调用', t2);
  ok(quotaCore.summary('starter@test.local').remaining.textTokens === 0, '套餐用量返回文本剩余 0');
  const tpro = quotaCore.assertTextQuota('pro@test.local');
  ok(tpro.ok && tpro.limit === 300000, '成长版额度独立为 30 万 tokens');

  console.log('\n== AI 图片月度硬上限 ==');
  const i1 = quotaCore.assertImageQuota('starter@test.local', 20);
  ok(i1.ok && i1.limit === 20, '20 张额度内允许调用');
  quotaCore.recordImageUsage('starter@test.local', 18);
  const i2 = quotaCore.assertImageQuota('starter@test.local', 3);
  ok(i2.ok === false && i2.code === 'QUOTA_IMAGE_EXCEEDED' && i2.used === 18 && i2.requested === 3, '剩余 2 张时请求 3 张被拒', i2);
  ok(quotaCore.assertImageQuota('starter@test.local', 2).ok === true, '剩余额度刚好够 2 张时允许');
  quotaCore.recordImageUsage('starter@test.local', 2);
  const i3 = quotaCore.assertImageQuota('starter@test.local', 1);
  ok(i3.ok === false && i3.used === 20, '20 张用完后继续拒绝', i3);
  ok(quotaCore.summary('starter@test.local').remaining.imageGenerations === 0, '套餐用量返回图片剩余 0');

  console.log('\n== 平台级停用开关 ==');
  process.env.OPC_DISABLE_AI_TEXT = '1';
  const td = quotaCore.assertTextQuota('flagship@test.local');
  ok(td.ok === false && td.code === 'AI_DISABLED', '平台停用文本生成后即使有额度也拒绝', td);
  delete process.env.OPC_DISABLE_AI_TEXT;
  process.env.OPC_DISABLE_AI_IMAGE = '1';
  const id = quotaCore.assertImageQuota('flagship@test.local', 1);
  ok(id.ok === false && id.code === 'AI_DISABLED', '平台停用图片生成后即使有额度也拒绝', id);
  delete process.env.OPC_DISABLE_AI_IMAGE;

  fs.rmSync(tmp, { recursive: true, force: true });
  console.log('\n======== 结果：PASS ' + pass + ' / FAIL ' + fail + ' ========');
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
