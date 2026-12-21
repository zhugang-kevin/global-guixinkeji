'use strict';
/* 三套餐真实目录与额度约束：启航版 / 成长版 / 旗舰版。 */
const fs = require('fs');
const os = require('os');
const path = require('path');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'guixin-plans-'));
process.env.OPC_DATA_DIR = tmp;
fs.writeFileSync(path.join(tmp, 'users.json'), JSON.stringify([
  { username: 'starter@test.local', email: 'starter@test.local', plan: 'starter' },
  { username: 'pro@test.local', email: 'pro@test.local', plan: 'pro' },
  { username: 'flagship@test.local', email: 'flagship@test.local', plan: 'flagship' },
  { username: 'legacy@test.local', email: 'legacy@test.local', plan: 'standard' },
  { username: 'default@test.local', email: 'default@test.local' }
]), 'utf8');

const planLimits = require('./plan-limits');
const merchantLanding = require('./merchant-landing');
const distribution = require('./content-distribution');
const landingPages = require('./landing-pages');

let pass = 0, fail = 0;
function ok(cond, name, extra) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { fail++; console.log('  ✗ ' + name + (extra !== undefined ? '   [' + JSON.stringify(extra) + ']' : '')); }
}

console.log('\n== 套餐目录 ==');
const catalog = planLimits.listPublic();
ok(catalog.length === 3, '对外只展示三个套餐', catalog.map(x => x.id));
ok(catalog.map(x => x.label).join('/') === '启航版/成长版/专业版 / 服务机构版', '套餐名称正确', catalog.map(x => x.label));
ok(catalog[0].limits.stores === 1 && catalog[1].limits.stores === 3 && catalog[2].limits.stores === 10, '店铺上限 1/3/10');
ok(catalog[0].limits.users === 3 && catalog[1].limits.users === 10 && catalog[2].limits.users === 30, '用户上限 3/10/30');
ok(catalog[0].limits.textTokens === 100000 && catalog[1].limits.textTokens === 300000 && catalog[2].limits.textTokens === 1000000, '文本 tokens 月度额度 10万/30万/100万');
ok(catalog[0].limits.imageGenerations === 20 && catalog[1].limits.imageGenerations === 80 && catalog[2].limits.imageGenerations === 300, 'AI 图片月度额度 20/80/300');
ok(catalog[0].price.monthly === 299 && catalog[0].price.yearly === 2980 && catalog[1].price.monthly === 699 && catalog[1].price.yearly === 6980 && catalog[2].price.monthly === 1999 && catalog[2].price.yearly === 19980, '套餐价格为 299/699/1999 元每月');
ok(catalog[0].limits.landingPages === 3 && catalog[1].limits.landingPages === 15 && catalog[2].limits.landingPages === 50, '落地页上限 3/15/50');
ok(catalog[0].limits.distributionItems === 20 && catalog[1].limits.distributionItems === 200 && catalog[2].limits.distributionItems === 500, '内容分发上限 20/200/500');
ok(catalog.every(p => p.price && p.price.monthly > 0 && p.price.yearly > 0), '套餐含价格配置');
ok(catalog.every(p => Array.isArray(p.services) && p.services.length > 0), '套餐含服务内容');
ok(planLimits.PUBLIC_PLAN_IDS.join(',') === 'starter,pro,flagship', '公开套餐 ID 固定三档');

console.log('\n== 旧套餐兼容 ==');
ok(planLimits.canonical('standard') === 'starter' && planLimits.canonical('basic') === 'starter', 'standard/basic 归并到启航版');
ok(planLimits.canonical('professional') === 'pro', 'professional 归并到成长版');
ok(planLimits.planOf('legacy@test.local') === 'starter', '旧套餐账号按启航版额度执行');
ok(planLimits.planOf('default@test.local') === 'starter', '未设置套餐默认启航版');

console.log('\n== 额度硬约束 ==');
for (const [owner, lim] of [['starter@test.local', 3], ['pro@test.local', 15], ['flagship@test.local', 50]]) {
  const q = planLimits.assertQuota(owner, 'landingPages', lim);
  ok(q.ok === false && q.code === 'PLAN_LIMIT_LANDING_PAGES', owner + ' 落地页达上限被拒', q);
}
const distQ = planLimits.assertQuota('starter@test.local', 'distributionItems', 20);
ok(distQ.ok === false && distQ.code === 'PLAN_LIMIT_DISTRIBUTION_ITEMS', '内容分发达上限被拒', distQ);
const ownerQ = planLimits.assertQuota('flagship@test.local', 'stores', 10);
ok(ownerQ.ok === false && ownerQ.code === 'PLAN_LIMIT_STORES', '专业版店铺达上限被拒', ownerQ);
ok(planLimits.assertQuota('flagship@test.local', 'stores', 9).ok === true, '未达上限允许继续');

console.log('\n== 落地页额度真实生效 ==');
const owner = 'starter@test.local';
const tpl = landingPages.list()[0];
const ids = [];
for (let i = 1; i <= 3; i++) {
  const r = merchantLanding.save(owner, { templateSlug: tpl.slug, brandName: 'Brand ' + i, title: 'Title ' + i });
  ok(r.ok === true, '第 ' + i + ' 个落地页创建成功', r);
  if (r.ok) ids.push(r.page.id);
}
const fourth = merchantLanding.save(owner, { templateSlug: tpl.slug, brandName: 'Brand 4', title: 'Title 4' });
ok(fourth.ok === false && fourth.code === 'PLAN_LIMIT_LANDING_PAGES', '第 4 个落地页被套餐拒绝', fourth);
const edit = merchantLanding.save(owner, { id: ids[0], templateSlug: tpl.slug, brandName: 'Brand 1', title: 'Title Updated' });
ok(edit.ok === true && edit.page.title === 'Title Updated', '修改已有落地页不占新额度', edit);
const removed = merchantLanding.remove(owner, ids[0]);
ok(removed.ok === true, '删除落地页释放额度', removed);
const afterRemove = merchantLanding.save(owner, { templateSlug: tpl.slug, brandName: 'Brand 4', title: 'Title 4' });
ok(afterRemove.ok === true, '释放后可再创建', afterRemove);

console.log('\n== 内容分发额度真实生效 ==');
const distIds = [];
for (let i = 1; i <= 20; i++) {
  const r = distribution.create(owner, { title: 'Post ' + i, summary: 'Summary ' + i, channels: ['linkedin'] });
  if (!r.ok) ok(false, '第 ' + i + ' 条内容分发应成功', r);
  if (r.ok) distIds.push(r.distribution.id);
}
const over = distribution.create(owner, { title: 'Post 21', summary: 'Summary 21', channels: ['linkedin'] });
ok(over.ok === false && over.code === 'PLAN_LIMIT_DISTRIBUTION_ITEMS', '第 21 条内容分发被套餐拒绝', over);
const up = distribution.updateVariant(owner, distIds[0], { channel: 'linkedin', text: 'Updated text' });
ok(up.ok === true && up.distribution.variants[0].text === 'Updated text', '修改已有分发记录不占新额度', up);

console.log('\n== 真实服务履行 ==');
const desk = require('./plan-service');
const ctx = (p) => ({ owner: p + '@test.local', actor: p + '@test.local', role: 'user' });
const admin = { actor: 'ops', role: 'superadmin' };
const open = (p, kind) => desk.write(ctx(p), { action: 'create', kind, message: '检查上线所需的材料', owner: 'fake', priority: 100 });
const basic = open('starter', 'support');
ok(basic.ok && basic.ticket.priority === 1 && basic.ticket.owner === ctx('starter').owner, '启航版标准工单按会话归属');
ok(!open('starter', 'launch').ok && !open('pro', 'review').ok, '越级实施或复盘不能申请');
const launch = open('pro', 'launch');
ok(launch.ok && launch.ticket.priority === 2 && open('pro', 'launch').ticket.id === launch.ticket.id, '成长版培训重复点击只预留一次');
const flag = open('flagship', 'review');
ok(flag.ok && flag.ticket.priority === 3 && open('flagship', 'custom').ok && open('flagship', 'launch').ok, '旗舰版可申请专属对接和定制评估');
ok(desk.read(admin).tickets.map(t => t.priority).join(',') === '3,3,3,2,1', '专属、优先、普通按真实队列排列');
ok(desk.read(ctx('pro')).tickets.length === 1 && !desk.write(ctx('starter'), { action: 'confirm', id: launch.ticket.id }).ok, '工单读写按商家隔离');
const id = launch.ticket.id;
const act = (c, action, message) => desk.write(c, { id, action, message });
ok(!act(ctx('pro'), 'claim').ok && !act(ctx('pro'), 'confirm').ok && !act(admin, 'deliver', '未接单').ok, '接单前不可交付或自证完成');
ok(act(admin, 'claim').ok && !act(admin, 'deliver', ' ').ok && !act({ ...admin, actor: 'second' }, 'deliver', '非负责人').ok, '专人接单，未提供成果不可交付');
ok(act(admin, 'deliver', '已完成首轮配置，请核对清单').ok && act(ctx('pro'), 'reopen', '还缺培训材料').ok, '商家可提补充要求');
ok(act(admin, 'deliver', '已补齐材料，培训完成').ok && act(ctx('pro'), 'confirm').ok, '提供成果后由商家确认');
ok(!open('pro', 'launch').ok && desk.read(ctx('pro')).options.find(x => x.kind === 'launch').remaining === 0, '确认后成长版不再重复占用一次性服务');
ok(desk.read(ctx('pro')).tickets[0].history.length === 6, '交付与补充记录保留历史');
ok(open('starter', 'change').ok && planLimits.planOf(ctx('starter').owner) === 'starter', '套餐变更仅发起申请，不自动开通');
ok(planLimits.canonical('constructor') === 'starter', '异常套餐名不能成为权益');
fs.rmSync(tmp, { recursive: true, force: true });
console.log('\n结果：PASS ' + pass + ' / FAIL ' + fail);
process.exit(fail ? 1 : 0);
