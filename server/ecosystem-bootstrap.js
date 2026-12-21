// ============================================================
// ecosystem-bootstrap.js — 把真实业务模块注册为「独立 + 带边界 + 可互通」
// ------------------------------------------------------------
// 改造前的问题（都是"空壳"的根因）：
//   1) handler 调用签名与 core 不一致 —— settlement.add / customs.add /
//      logistics.add / logistics.quote 一调就抛错，履约管道第 3 步必挂；
//   2) 模块只有 5 个，Listing / 供给 / 订单 / RPA / AI / 变更 未纳管；
//   3) "模块间互通"只有一行 obs.log，没有任何真实联动。
// 现在：全部 handler 指向真实 core 函数、参数正确、带上租户 scope；
//       并订阅真实业务事件做跨模块联动（报关放行 → 运单转运输中）。
// 零依赖。
// ============================================================
const bus = require('./ecosystem-bus');
const boundary = require('./boundary');
const pipeline = require('./pipeline');
const obs = require('./observability');
const hc = require('./hashchain');
const seo = require('./seo-auditor');
const ai = require('./ai-core');

const core = require('./redline-core');
const settlement = require('./settlement-core');
const customs = require('./customs-core');
const logistics = require('./logistics-core');
const listing = require('./listing-core');
const nodes = require('./ecosystem-nodes');
const pingpongSync = require('./pingpong-sync');

let booted = false;

const MODULES = [
  { id: 'redline',    name: '红线过滤',   version: '1.1.0', capabilities: ['scan', 'build', 'verifyListing'],  boundaries: { read: ['redline', 'listings'], write: ['redline_log'] } },
  { id: 'auth',       name: '访问授权',   version: '1.1.0', capabilities: ['register', 'login', 'authorize', 'renew', 'config', 'service'], boundaries: { read: ['users', 'config', 'service_requests'], write: ['users', 'config', 'service_requests'] } },
  { id: 'settlement', name: '结算结汇',   version: '1.2.0', capabilities: ['add', 'list', 'reconcile', 'pingpongImport', 'pingpongInstore'], boundaries: { read: ['settlements', 'orders', 'pingpong_credentials', 'pingpong_instore_payments'], write: ['settlements', 'pingpong_credentials', 'pingpong_instore_payments'] } },
  { id: 'customs',    name: '9610报关',   version: '1.2.0', capabilities: ['add', 'submit', 'release', 'manifest'], boundaries: { read: ['customs', 'listings', 'customs_channel'], write: ['customs', 'customs_channel'] } },
  { id: 'logistics',  name: '物流对接',   version: '1.2.0', capabilities: ['quote', 'add', 'track', 'ratecard', 'yunexpress'], boundaries: { read: ['logistics', 'ratecard', 'listings', 'carrier_integrations', 'yunexpress_subscriptions'], write: ['logistics', 'ratecard', 'carrier_integrations', 'yunexpress_subscriptions'] } },
  { id: 'listing',    name: 'Listing 资产', version: '1.3.0', capabilities: ['save', 'update', 'publish', 'remove', 'signoff', 'landing'], boundaries: { read: ['listings', 'supply', 'listing_signoffs', 'stores', 'landing_pages'], write: ['listings', 'listing_signoffs', 'landing_pages'] } },
  { id: 'stores',     name: '店铺账本',   version: '1.1.0', capabilities: ['add', 'update', 'remove', 'overview', 'recommendApps'], boundaries: { read: ['stores', 'listings', 'orders', 'app_installations'], write: ['stores', 'app_installations'] } },
  { id: 'backup',     name: '数据备份',   version: '1.0.0', capabilities: ['run', 'status'], boundaries: { read: ['backups'], write: ['backups'] } },
  { id: 'supply',     name: '上游供给',   version: '1.0.0', capabilities: ['add', 'consume'], boundaries: { read: ['supply'], write: ['supply'] } },
  { id: 'downstream', name: '下游渠道',   version: '1.0.0', capabilities: ['order', 'markFulfilled'], boundaries: { read: ['orders', 'listings'], write: ['orders'] } },
  { id: 'rpa',        name: 'RPA 自动化', version: '1.0.0', capabilities: ['run'], boundaries: { read: ['rpa_jobs', 'listings', 'settlements', 'customs', 'logistics', 'orders'], write: ['rpa_jobs'] } },
  { id: 'ai',         name: 'AI 增强',    version: '1.0.0', capabilities: ['enhance'], boundaries: { read: ['listings'], write: ['ai_runs'] } },
  { id: 'change',     name: '变更上下文', version: '1.0.0', capabilities: ['create', 'trace'], boundaries: { read: ['changes'], write: ['changes'] } },
  // 交付包：把本地已有产物固定成可交给外部角色的快照。
  // 只写自己的 handoff_packs 域，读取其它域仅用于打包，不能借它越界改业务数据。
  { id: 'handoff',    name: '交付包导出', version: '1.0.0', capabilities: ['build', 'list', 'get', 'verifyIntegrity'], boundaries: { read: ['handoff_packs', 'listings', 'customs', 'settlements', 'logistics', 'ratecard', 'redline_log'], write: ['handoff_packs'] } },
  // 免费探索：只写服务商目录与线索台账，不碰任何业务账；免费会话的唯一可写域。
  { id: 'explore',    name: '免费探索', version: '1.0.0', capabilities: ['diagnose', 'cost', 'compliance', 'providers', 'leads'], boundaries: { read: ['providers', 'explore_leads', 'listings'], write: ['providers', 'explore_leads'] } },
  { id: 'flow',       name: '经营流程', version: '1.0.0', capabilities: ['product', 'inquiry', 'quote', 'impact', 'acceptance', 'order'], boundaries: { read: ['flow_products', 'flow_inquiries', 'flow_quotes', 'flow_acceptances', 'flow_orders', 'flow_refs'], write: ['flow_products', 'flow_inquiries', 'flow_quotes', 'flow_acceptances', 'flow_orders', 'flow_refs'] } },
  { id: 'growth',     name: '增长工作台', version: '1.4.0', capabilities: ['signals', 'recipes', 'publish', 'events', 'inquiries', 'today', 'mission', 'distribution', 'retrospective', 'contentBatch'], boundaries: { read: ['growth_signals', 'growth_recipes', 'growth_publish', 'growth_events', 'growth_inquiries', 'growth_mission_plans', 'growth_mission_daily', 'content_distributions', 'growth_retrospectives', 'content_batch_drafts'], write: ['growth_signals', 'growth_recipes', 'growth_publish', 'growth_events', 'growth_inquiries', 'growth_mission_plans', 'growth_mission_daily', 'content_distributions', 'growth_retrospectives', 'content_batch_drafts'] } }
];

function ownerOf(ctx) {
  if (!ctx) return '*';
  // 写归属优先取"实际操作的账号"（owner），再看作用域（scope）
  if (ctx.owner && ctx.owner !== '*') return ctx.owner;
  const s = ctx.scope;
  return (!s || s === '*') ? '*' : s;
}

function bootstrap() {
  if (booted) return { ok: true, already: true };
  booted = true;

  // 1) 注册模块 + 声明边界（边界声明完即生效，写操作会被 enforce 检查）
  for (const m of MODULES) {
    bus.registerModule(m);
    boundary.setBoundary(m.id, m.boundaries);
  }

  // ---------------- 红线模块 ----------------
  bus.registerHandler('redline', 'scan', (items) => (Array.isArray(items) ? items : []).map(core.scanFields));
  bus.registerHandler('redline', 'build', (items) => (Array.isArray(items) ? items : []).map(f => {
    const c = core.scanFields(f);
    return c.block ? { blocked: true, reason: core.suggestionFor(c.hits) } : core.buildListing(f);
  }));
  // 履约前置：校验 Listing 存在且未命中红线
  bus.registerHandler('redline', 'verifyListing', (input, ctx) => {
    const id = input && input.listingId;
    if (!id) throw new Error('缺少 listingId');
    const L = listing.get(id, ownerOf(ctx));
    if (!L) throw new Error('Listing 不存在或不属于当前账号：' + id);
    const chk = core.scanFields(L);
    if (chk.block) throw new Error('Listing 命中红线，不得履约：' + core.suggestionFor(chk.hits));
    return { listing: L, check: { block: false, wood: chk.wood } };
  });

  // ---------------- 结算模块 ----------------
  bus.registerHandler('settlement', 'add', (rec, ctx) => settlement.addSettlement(rec, ownerOf(ctx)));
  bus.registerHandler('settlement', 'list', (filter, ctx) => settlement.list(ownerOf(ctx)));
  bus.registerHandler('settlement', 'reconcile', (filter, ctx) => settlement.reconcile(filter || {}, ownerOf(ctx)));
  bus.registerHandler('settlement', 'pingpongImport', (payload, ctx) => {
    const p = payload || {};
    return pingpongSync.syncToSettlement(p.csv, {
      fxRate: p.fxRate, mapping: p.mapping, statementId: p.statementId,
      platform: p.platform, domesticAccount: p.domesticAccount, dryRun: p.dryRun,
      owner: ownerOf(ctx)
    });
  });
  // 履约步骤：创建结算单
  bus.registerHandler('settlement', 'create', (data, ctx) => {
    const d = data || {};
    const amt = Number(d.amountUsd || (d.listing && d.listing.priceUsd) || 0);
    const fx = Number(d.fxRate || 0);
    if (!amt || !fx) throw new Error('履约需要 amountUsd 与 fxRate');
    const rec = settlement.addSettlement({
      orderNo: d.orderNo,
      date: d.date || new Date().toISOString().slice(0, 10),
      platform: d.platform || 'Etsy',
      currency: d.currency || 'USD',
      grossAmount: amt,
      platformFee: Number(d.platformFee || 0),
      paymentProvider: d.paymentProvider || 'PingPong',
      providerFee: Number(d.providerFee || 0),
      fxRate: fx,
      fxFee: Number(d.fxFee || 0),
      domesticAccount: d.domesticAccount || '',
      note: 'RPA 履约自动生成（订单 ' + (d.orderNo || '-') + '）'
    }, ownerOf(ctx));
    if (!rec.ok) throw new Error('结算单创建失败：' + rec.msg);
    return { settlement: rec.settlement };
  });

  // ---------------- 报关模块 ----------------
  bus.registerHandler('customs', 'add', (rec, ctx) => customs.addBatch(rec, ownerOf(ctx)));
  bus.registerHandler('customs', 'submit', (payload, ctx) => customs.setState(payload.id, 'submitted', ownerOf(ctx)));
  bus.registerHandler('customs', 'release', (payload, ctx) => customs.setState(payload.id, 'released', ownerOf(ctx)));
  bus.registerHandler('customs', 'manifest', (payload, ctx) => customs.generateManifest(payload.id, ownerOf(ctx)));
  // 履约步骤：创建 9610 报关批次
  bus.registerHandler('customs', 'create', (data, ctx) => {
    const d = data || {};
    const L = d.listing || {};
    const items = (Array.isArray(d.items) && d.items.length) ? d.items : [{
      nameCn: d.nameCn || L.type || L.title || '手工制品',
      nameEn: d.nameEn || L.title || 'Handmade craft',
      qty: Number(d.qty || 1),
      weightKg: Number(d.weightKg || L.weightKg || 0),
      amountUsd: Number(d.amountUsd || L.priceUsd || 0),
      destCountry: d.destCountry || L.destCountry || '',
      orderNo: d.orderNo || '',
      unit: '件'
    }];
    const rec = customs.addBatch({
      items,
      declareType: d.declareType || '清单核放',
      declareDate: d.date || new Date().toISOString().slice(0, 10),
      carrier: d.carrier || '4PX',
      trackingNos: d.trackingNos || [],
      orderNo: d.orderNo || '',
      note: 'RPA 履约自动生成（订单 ' + (d.orderNo || '-') + '）'
    }, ownerOf(ctx));
    if (!rec.ok) throw new Error('报关批次创建失败：' + rec.msg);
    return { customsBatch: rec.batch };
  });

  // ---------------- 物流模块 ----------------
  bus.registerHandler('logistics', 'quote', (q) => logistics.quote(q || {}));
  bus.registerHandler('logistics', 'add', (rec, ctx) => logistics.addShipment(rec, ownerOf(ctx)));
  bus.registerHandler('logistics', 'track', (payload, ctx) => logistics.track(payload.id, payload, ownerOf(ctx)));
  bus.registerHandler('logistics', 'ratecard', () => logistics.getRateCard());
  // 履约步骤：创建运单
  bus.registerHandler('logistics', 'create', (data, ctx) => {
    const d = data || {};
    const L = d.listing || {};
    const rec = logistics.addShipment({
      orderNo: d.orderNo || '',
      carrier: d.carrier || '4PX',
      service: d.service || '联邮通挂号',
      weightKg: Number(d.weightKg || L.weightKg || 0),
      toCountry: d.destCountry || L.destCountry || '',
      toName: d.buyerName || '',
      declaredValueUsd: Number(d.amountUsd || L.priceUsd || 0),
      fromWh: d.fromWh || '国内集运仓',
      note: 'RPA 履约自动生成（订单 ' + (d.orderNo || '-') + '）'
    }, ownerOf(ctx));
    if (!rec.ok) throw new Error('运单创建失败：' + rec.msg);
    return { shipment: rec.shipment };
  });

  // ---------------- Listing 模块 ----------------
  bus.registerHandler('listing', 'save', (rec, ctx) => listing.add(rec, ownerOf(ctx), null, { merchantEdit: true }));
  bus.registerHandler('listing', 'update', (payload, ctx) => listing.update(payload.id, payload, ownerOf(ctx), { merchantEdit: true }));
  bus.registerHandler('listing', 'remove', (payload, ctx) => listing.remove(payload.id, ownerOf(ctx)));
  // 发布前的 SEO 门禁（真实评分，按实际字段计算）
  bus.registerHandler('listing', 'seoAudit', (payload) => {
    const p = payload || {};
    const threshold = Number(p.seoThreshold || 70);
    const report = p.html ? seo.auditHtml(p.html, p.url) : seo.audit(ai.buildPage(p.listing || {}, p.url));
    if (report.score < threshold) {
      const failedItems = report.items.filter(i => !i.pass).map(i => i.id + '(' + i.title + ')');
      throw new Error('SEO/GEO/AEO/AIEO 评分 ' + report.score + ' 低于阈值 ' + threshold + '，未通过项：' + failedItems.join('、'));
    }
    return { seo: { score: report.score, passed: report.passed, failed: report.failed, byCategory: report.byCategory, items: report.items } };
  });
  bus.registerHandler('listing', 'publish', (payload, ctx) => {
    const p = payload || {};
    const source = listing.get(p.id, ownerOf(ctx));
    if (!source) throw new Error('未找到要发布的商品');
    if (source.platform === 'Shopify') throw new Error('Shopify 商品只能通过核实远端回执的任务上架');
    const r = listing.update(p.id, { status: 'listed', seoScore: p.seoScore === undefined ? null : p.seoScore }, ownerOf(ctx));
    if (!r.ok) throw new Error('发布失败：' + r.msg);
    return { listing: r.listing };
  });

  // ---------------- 上游 / 下游 ----------------
  bus.registerHandler('supply', 'add', (rec, ctx) => nodes.addSupply(rec, ownerOf(ctx)));
  bus.registerHandler('supply', 'consume', (data, ctx) => {
    const d = data || {};
    if (!d.supplyId) return { supply: null, skipped: '未指定供给记录' };
    // 传入 owner：越权消耗他人货源必须被拒（历史缺陷：这里不传，任意用户可扣他人库存）
    const r = nodes.consumeSupply(d.supplyId, Number(d.qty || 1), ownerOf(ctx));
    if (!r.ok) throw new Error('库存扣减失败：' + r.msg);
    return { supply: r.supply };
  });
  bus.registerHandler('downstream', 'order', (rec, ctx) => nodes.addOrder(rec, ownerOf(ctx)));
  bus.registerHandler('downstream', 'markFulfilled', (data, ctx) => {
    const d = data || {};
    if (!d.orderNo) return { order: null, skipped: '无订单号' };
    const r = nodes.setOrderStatus(d.orderNo, 'fulfilled', ownerOf(ctx));
    if (!r.ok) throw new Error('订单状态更新失败：' + r.msg);
    return { order: r.order };
  });

  // ---------------- AI 模块 ----------------
  bus.registerHandler('ai', 'enhance', (payload) => ai.enhance(payload || {}));

  // ---------------- 真实管道（RPA 的执行体） ----------------
  pipeline.define('fulfillment.order', [
    { module: 'redline', handler: 'verifyListing', gate: true },
    { module: 'settlement', handler: 'create', gate: true },
    { module: 'customs', handler: 'create', gate: true },
    { module: 'logistics', handler: 'create', gate: true },
    { module: 'supply', handler: 'consume', gate: true },
    { module: 'downstream', handler: 'markFulfilled', gate: true }
  ], { desc: '下游成交 → 履约（结算/报关/物流/库存/订单状态）', owner: 'platform', job: 'fulfillment.order' });

  pipeline.define('listing.publish', [
    { module: 'listing', handler: 'seoAudit', gate: true },
    { module: 'listing', handler: 'publish', gate: true }
  ], { desc: 'Listing 发布（SEO/GEO/AEO/AIEO 门禁）', owner: 'platform', job: 'listing.publish' });

  pipeline.define('statement.reconcile', [
    { module: 'settlement', handler: 'pingpongImport', gate: true }
  ], { desc: 'PingPong 对账单 → 结算单同步', owner: 'platform', job: 'statement.reconcile' });

  // 兼容保留：旧的全链路管道（逐步包装 core，供独立调用与回归测试）
  pipeline.define('fulfillment', [
    { module: 'redline', handler: 'scan', gate: true },
    { module: 'redline', handler: 'build', gate: true }
  ], { desc: '红线扫描 → Listing 生成（回归用）', owner: 'platform' });

  // ---------------- 真实跨模块联动（订阅真实业务事件） ----------------
  // 报关批次放行 → 对应运单转入"运输中"（真实写物流记录 + 哈希留痕）
  bus.on('customs.released', async (payload) => {
    try {
      const p = payload || {};
      const nos = Array.isArray(p.trackingNos) ? p.trackingNos : [];
      if (!nos.length) return;
      const scope = p.scope || '*';
      const ships = logistics.list(scope).filter(s => nos.includes(s.trackingNo) && s.status === 'created');
      for (const s of ships) {
        const r = logistics.track(s.id, { status: 'in_transit', location: '集运仓', note: '报关放行后自动转运输中' }, scope);
        if (r.ok) {
          hc.append('auto', 'customs.released→logistics.in_transit', { shipmentId: s.id, scope });
          obs.counter('auto.logistics.in_transit');
        }
      }
      if (ships.length) obs.log('info', 'auto.customs_to_logistics', { count: ships.length, scope });
    } catch (e) {
      obs.log('warn', 'auto.customs_to_logistics.failed', { err: String(e.message) });
    }
  });

  // RPA 作业 → 生态层：作业完成时真实广播到这里，生态层据此留痕并让其他模块感知。
  // 没有这个订阅者，"RPA 之间互通"就只是发了个没人收的事件。
  bus.on('rpa.succeeded', (payload) => {
    const p = payload || {};
    obs.counter('eco.rpa.' + (p.type || 'unknown'));
    obs.log('info', 'eco.rpa.observed', {
      jobId: p.jobId, type: p.type, status: p.status, triggeredBy: p.triggeredBy || null
    });
  });
  bus.on('rpa.failed', (payload) => {
    const p = payload || {};
    obs.counter('eco.rpa.failed.' + (p.type || 'unknown'));
    obs.log('warn', 'eco.rpa.failed', { jobId: p.jobId, type: p.type, error: p.error || null });
  });

  obs.log('info', 'ecosystem.bootstrapped', { modules: bus.getModules().length, pipelines: pipeline.list().length });
  return { ok: true, modules: bus.getModules().length, pipelines: pipeline.list().length };
}

module.exports = { bootstrap, MODULES };
