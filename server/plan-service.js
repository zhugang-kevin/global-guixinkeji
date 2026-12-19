'use strict';
// 服务由平台人员交付；工单本身不修改订阅、订单或商店。优先级和可用次数只从服务端计算。
const crypto = require('node:crypto');
const store = require('./store');
const plans = require('./plan-limits');
const FILE = 'service_requests.json';
const level = { starter: 1, pro: 2, flagship: 3 };
const catalog = [
  { kind: 'support', min: 1, label: '在线工单', detail: '描述遇到的问题和希望得到的结果，平台回复处理方法。' },
  { kind: 'change', min: 1, label: '套餐变更咨询', detail: '说明目标套餐和周期。仅供核对，不自动扣款、变更套餐或删除数据。' },
  { kind: 'launch', min: 2, label: '上线实施与培训', detail: '说明店铺准备情况、培训重点和可用时间。交付实施清单与培训记录。' },
  { kind: 'review', min: 3, label: '阶段经营复盘', detail: '说明复盘日期和经营问题。对接人反馈差距、改进动作与复查指标。' },
  { kind: 'custom', min: 3, label: '定制项目评估', detail: '提交模板、接口或部署需求。仅评估范围，报价和实施另行确认。' }
];
function load() {
  const records = store.load(FILE, [], { throwOnCorrupt: true });
  if (!Array.isArray(records)) throw new Error('服务记录格式异常');
  return records;
}
function options(plan, tickets) {
  return catalog.filter(item => item.min <= level[plan]).map(item => {
    const once = plan === 'pro' && item.kind === 'launch';
    const active = tickets.find(t => t.kind === item.kind && t.status !== 'confirmed');
    const used = once && tickets.some(t => t.kind === item.kind && t.plan === 'pro' && t.status === 'confirmed');
    return { ...item, remaining: once ? (active || used ? 0 : 1) : null, activeId: active?.id || null, available: !active && !used };
  });
}
function read(ctx) {
  const admin = ctx.role === 'superadmin';
  const tickets = load().filter(t => admin || t.owner === ctx.owner);
  if (admin) {
    const rank = { claimed: 0, submitted: 0, delivered: 1, confirmed: 2 };
    tickets.sort((a, b) => rank[a.status] - rank[b.status] || b.priority - a.priority || a.createdAt.localeCompare(b.createdAt));
  } else tickets.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  return { admin, tickets, options: admin ? [] : options(plans.planOf(ctx.owner), tickets) };
}
const deny = msg => ({ ok: false, status: 403, code: 'PLAN_SERVICE_DENIED', msg });
const invalid = msg => ({ ok: false, status: 400, code: 'INVALID', msg });
function write(ctx, b) {
  const admin = ctx.role === 'superadmin';
  const message = String(b.message || '').trim();
  const action = b.action;
  if (!ctx.actor || (!admin && !ctx.owner)) return deny('请登录后操作');
  if (message.length > 1500) return invalid('服务说明最多 1500 字');
  return store.withFileLock(FILE, () => {
    const tickets = load();
    const now = new Date().toISOString();
    let ticket;
    if (action === 'create') {
      if (admin) return deny('请由商家发起服务申请');
      if (!message) return invalid('请说明需要的协助，不要填写密码或客户资料');
      const plan = plans.planOf(ctx.owner);
      const opt = options(plan, tickets.filter(t => t.owner === ctx.owner)).find(o => o.kind === b.kind);
      if (!opt) return deny('当前套餐不含这项服务，请查看可申请的服务');
      if (opt.activeId) {
        const active = tickets.find(t => t.id === opt.activeId);
        if (active.message === message) return { ok: true, ticket: active, duplicate: true };
        return invalid('同一服务已有进行中的申请，请先查看该工单。');
      }
      if (!opt.available) return deny('成长版的一次实施与培训已经验收，可继续申请在线工单支持');
      ticket = {
        id: 'SR-' + crypto.randomUUID(), owner: ctx.owner, plan, priority: level[plan], kind: opt.kind, label: opt.label,
        message, status: 'submitted', history: [], createdAt: now
      };
      tickets.push(ticket);
    } else {
      ticket = tickets.find(t => t.id === b.id && (admin || t.owner === ctx.owner));
      if (!ticket) return { ok: false, status: 404, code: 'NOT_FOUND', msg: '没有找到这张服务工单' };
      if (admin && action === 'claim' && ticket.status === 'submitted') {
        ticket.assignee = ctx.actor;
        ticket.status = 'claimed';
      } else if (admin && action === 'deliver' && ticket.status === 'claimed' && ticket.assignee === ctx.actor) {
        if (!message) return invalid('请填写实际处理结果或交付清单');
        ticket.status = 'delivered';
      } else if (!admin && action === 'reopen' && ticket.status === 'delivered') {
        if (!message) return invalid('请说明还需补充的内容');
        ticket.status = 'claimed';
      } else if (!admin && action === 'confirm' && ticket.status === 'delivered') {
        ticket.status = 'confirmed';
      } else return deny('当前身份或工单状态不支持这项操作，请刷新后查看');
    }
    ticket.updatedAt = now;
    ticket.history.push({ action, message, actor: ctx.actor, at: now });
    store.save(FILE, tickets);
    return { ok: true, ticket };
  });
}
module.exports = { read, write };
