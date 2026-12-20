// ============================================================
// test-real-integration.js — 生态层接入业务路径的**真实**端到端验证
// ------------------------------------------------------------
// 本测试不测"模块能不能调用"，而测**产品路径上是否真的经过这些层**：
//   契约 → 边界 → 变更上下文(PR) → 治理 → 执行 → 哈希链 → 可观测 → 总线
// 全部走真实 HTTP + 真实磁盘数据 + 真实文件级篡改检测。
// 断言失败即代表"又变回空壳了"。
// 运行：node test-real-integration.js
// ============================================================
require('./test-setup');   // 固定测试用超管种子口令（必须在 require auth/platform 之前）
const { dataDir: DATA } = require('./test-isolate');   // 独立数据目录：不删除任何共享文件
const fs = require('fs');
const path = require('path');
const http = require('http');

const CLEAN = [
  'users.json', 'config.json', 'listings.json', 'settlements.json', 'customs.json',
  'logistics.json', 'supply.json', 'orders.json', 'changes.json', 'rpa_jobs.json',
  'ai_runs.json', 'hashchain.json', 'hashchain.ndjson', 'metrics.json', 'boundaries.json', 'ratecard.json'
];

let pass = 0, fail = 0; const fails = [];
function ok(name, cond) { if (cond) { pass++; console.log('  ✅', name); } else { fail++; fails.push(name); console.log('  ❌', name); } }

const { server } = require('./platform-api');

function req(method, p, body, token) {
  return new Promise((resolve, reject) => {
    const data = body ? JSON.stringify(body) : null;
    const r = http.request({
      host: '127.0.0.1', port: server.address().port, path: p, method,
      headers: Object.assign({ 'Content-Type': 'application/json' }, token ? { authorization: 'Bearer ' + token } : {})
    }, res => {
      let d = ''; res.on('data', c => d += c);
      res.on('end', () => { try { resolve({ status: res.statusCode, body: JSON.parse(d) }); } catch (e) { resolve({ status: res.statusCode, body: { raw: d } }); } });
    });
    r.on('error', reject); if (data) r.write(data); r.end();
  });
}

const GOOD_PAGE = `<!doctype html><html lang="en-US"><head>
<title>Handmade Yak Wool Shawl from Lhasa Tibet</title>
<meta name="description" content="Authentic handmade yak wool shawl woven by a highland family workshop in Lhasa, Tibet, shipped worldwide with tracking.">
<link rel="canonical" href="https://example.com/p/yak-wool-shawl">
<link rel="alternate" hreflang="en" href="https://example.com/p/yak-wool-shawl">
<link rel="alternate" hreflang="x-default" href="https://example.com/p/yak-wool-shawl">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="author" content="Tibetan Handcraft Workshop">
<meta property="og:title" content="Handmade Yak Wool Shawl">
<meta property="og:description" content="Authentic handmade yak wool shawl from Lhasa, Tibet.">
<meta property="og:image" content="https://example.com/img/shawl.jpg">
<script type="application/ld+json">{"@type":"Organization","name":"Tibetan Handcraft","address":{"@type":"PostalAddress","addressLocality":"Lhasa","addressCountry":"CN"}}</script>
<script type="application/ld+json">{"@type":"FAQPage","mainEntity":[{"@type":"Question","name":"Is it handmade?","acceptedAnswer":{"@type":"Answer","text":"Yes, hand woven."}}]}</script>
</head><body><h1>Handmade Yak Wool Shawl from Lhasa Tibet</h1><h2>Is it handmade?</h2><p>Yes.</p></body></html>`;

(async () => {
  await new Promise((r, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', () => { server.off('error', reject); r(); }); });
  console.log('\n[生态层真实接入验证] 端口 ' + server.address().port);

  let T = null;   // 普通付费用户 token
  let SA = null;  // 平台主 token

  try {
    // ==========================================================
    console.log('\n[A] 平台主登录 + 变更上下文（PR 上下文）');
    const saLogin = await req('POST', '/api/auth/login', { username: 'superadmin', password: process.env.SUPERADMIN_PWD });
    ok('平台主登录成功', saLogin.body.ok === true && !!saLogin.body.token);
    SA = saLogin.body.token;

    // 关键写缺上下文 → 必须被阻断（真门禁，不是提示）
    const reg = await req('POST', '/api/auth/register', { username: 'lhamo', password: 'pass1234', displayName: 'Lhamo' });
    ok('终端用户注册成功（未激活）', reg.body.ok === true && reg.body.user.authorized === false);
    const blockedLogin = await req('POST', '/api/auth/login', { username: 'lhamo', password: 'pass1234' });
    ok('未授权账号登录被门控', blockedLogin.body.ok === false && blockedLogin.body.code === 'NOT_AUTHORIZED');

    const ctxRes = await req('POST', '/api/changes', {
      title: '开通 Lhamo 账号（线下付款已核对）', why: '用户已通过个人收款码付款 ¥299，流水号已核对',
      impact: 'Lhamo 账号获得 12 个月使用权；不改动其他用户数据', author: 'superadmin'
    }, SA);
    ok('变更上下文创建成功', ctxRes.body.ok === true && !!ctxRes.body.change.id);
    const CTX = ctxRes.body.change.id;

    // 非严格模式：未显式提供上下文时，系统仍会自动登记一条可审计上下文（审计不断档）
    const autoCtx = await req('POST', '/api/admin/authorize', { username: 'lhamo', authorized: true, paymentAmount: 299, months: 12 }, SA);
    ok('未显式提供上下文时自动登记审计上下文', autoCtx.body.ok === true && !!autoCtx.body.meta.contextId);
    const autoTrace = await req('GET', '/api/changes/trace?id=' + autoCtx.body.meta.contextId, null, SA);
    ok('自动登记的上下文内容真实（谁/为何/影响）', autoTrace.body.ok === true
      && autoTrace.body.change.author === 'superadmin'
      && autoTrace.body.change.why.indexOf('付款') >= 0
      && autoTrace.body.change.impact.indexOf('lhamo') >= 0);
    ok('自动上下文已绑定产生的记录', autoTrace.body.records.some(r => r.ref === 'lhamo'));

    // 严格模式：开启后缺上下文必须被阻断
    const cfgOn = await req('POST', '/api/admin/config', { strictChangeContext: true }, SA);
    ok('平台主可开启严格变更上下文模式', cfgOn.body.ok === true && cfgOn.body.config.strictChangeContext === true);
    const strictBlock = await req('POST', '/api/admin/authorize', { username: 'tashi', authorized: true, months: 12 }, SA);
    ok('严格模式下缺变更上下文 → 被阻断且不写入', strictBlock.body.ok === false && strictBlock.body.code === 'CONTEXT_REQUIRED' && strictBlock.status === 400);
    const cfgOff = await req('POST', '/api/admin/config', { strictChangeContext: false }, SA);
    ok('严格模式可关闭', cfgOff.body.ok === true && cfgOff.body.config.strictChangeContext === false);

    const authz = await req('POST', '/api/admin/authorize', { username: 'lhamo', authorized: true, paymentAmount: 299, months: 12, changeContextId: CTX }, SA);
    ok('带变更上下文的授权成功', authz.body.ok === true && authz.body.user.authorized === true);
    ok('授权记录了付费金额与到期日', authz.body.user.paymentAmount === 299 && !!authz.body.user.expiresAt);
    ok('授权记录绑定了变更上下文', !!(authz.body.meta && authz.body.meta.contextId === CTX));

    const trace = await req('GET', '/api/changes/trace?id=' + CTX, null, SA);
    ok('变更上下文可回溯到产生的记录', trace.body.ok === true && trace.body.records.some(r => r.ref === 'lhamo'));

    const login = await req('POST', '/api/auth/login', { username: 'lhamo', password: 'pass1234' });
    ok('授权后登录成功', login.body.ok === true && !!login.body.token);
    T = login.body.token;

    // ==========================================================
    console.log('\n[B] 契约层：缺字段 / 越界目标 必须在业务路径上被拒');
    const contracts = await req('GET', '/api/contracts', null, T);
    ok('契约注册表可查且自检通过', contracts.body.ok === true && contracts.body.selftest.ok === true && contracts.body.contracts.length >= 20);

    const badContract = await req('POST', '/api/settlement/add', { grossAmount: 100 }, T);
    ok('缺必填字段 → CONTRACT_VIOLATION', badContract.body.ok === false && badContract.body.code === 'CONTRACT_VIOLATION' && badContract.status === 400);
    ok('契约错误返回具体字段', Array.isArray(badContract.body.fields) && badContract.body.fields.length > 0);

    // 真实越界：把 settlement 的写边界清空，再尝试写 → 必须被边界层拒绝
    const setB = await req('POST', '/api/system/boundary', { moduleId: 'settlement', bounds: { read: [], write: [], events: [] } }, SA);
    ok('平台主可调整模块边界声明', setB.body.ok === true);
    const crossWrite = await req('POST', '/api/settlement/add', { grossAmount: 100, fxRate: 7.2 }, T);
    ok('越界写 → BOUNDARY_VIOLATION（403）', crossWrite.body.ok === false && crossWrite.body.code === 'BOUNDARY_VIOLATION' && crossWrite.status === 403);
    const restore = await req('POST', '/api/system/boundary', { moduleId: 'settlement', bounds: { read: ['settlements', 'orders', 'pingpong_credentials', 'pingpong_instore_payments'], write: ['settlements', 'pingpong_credentials', 'pingpong_instore_payments'], events: [] } }, SA);
    ok('边界可恢复', restore.body.ok === true);

    // ==========================================================
    console.log('\n[C] 治理门禁：红线内容不得进入业务数据');
    const redlineSave = await req('POST', '/api/listing/save', { title: 'Tibetan Thangka Buddha Statue', desc: 'hand carved buddha statue', type: '藏银吊坠' }, T);
    ok('命中红线 → 被阻断且不落库', redlineSave.body.ok === false && redlineSave.body.code === 'BLOCKED' && redlineSave.status === 400);
    const afterBlock = await req('GET', '/api/listing/list', null, T);
    ok('被拦截的内容确实没有入库', afterBlock.body.listings.length === 0);

    // 红线引擎误报回归（真实历史故障：himalaya 命中 mala/念珠，导致正常文案被拦）
    const core = require('./redline-core');
    ok('回归：Himalayan / himalaya 不再被误判为念珠', core.scanRedline('secular Himalayan craft tradition from the himalaya highlands').block === false);
    ok('回归：excites 不再被误判为 CITES', core.scanRedline('a gift that excites the senses').block === false);
    ok('回归：真实念珠仍被拦截', core.scanRedline('handmade mala bead bracelet').block === true);
    ok('回归：真实佛像仍被拦截', core.scanRedline('carved buddha figure').block === true);
    ok('回归：真实 CITES 单独出现仍被拦截', core.scanRedline('CITES Appendix II species').block === true);
    const gen = core.buildListing({ type: '牦牛绒披肩', material: '牦牛绒', craft: '手工编织', story: 'highland workshop', price: 45 });
    const genSave = await req('POST', '/api/listing/save', { title: gen.title, desc: gen.desc, type: '牦牛绒披肩', material: '牦牛绒', craft: '手工编织', price: 45, weightKg: 0.4, tags: gen.tags }, T);
    ok('回归：系统生成的真实 Listing（含 Himalayan 文案）可以正常保存', genSave.body.ok === true);
    const genList = await req('GET', '/api/listing/list', null, T);
    ok('生成结果确实入库', genList.body.listings.length === 1);

    // ==========================================================
    console.log('\n[D] 上中下游真实链路：供给 → 上架 → 成交 → 履约回写');
    const supply = await req('POST', '/api/nodes/supply/add', {
      product: '牦牛绒披肩', category: '披肩', artisan: 'Drolma', qtyAvailable: 5, leadTimeDays: 10, unitCostCny: 120
    }, T);
    ok('上游供给登记成功', supply.body.ok === true && supply.body.supply.qtyAvailable === 5);
    const SUP = supply.body.supply.id;

    const save = await req('POST', '/api/listing/save', {
      title: 'Handmade Yak Wool Shawl', desc: 'hand woven yak wool shawl from a highland workshop',
      type: '牦牛绒披肩', material: '牦牛绒', craft: '手工编织', price: 45, weightKg: 0.4,
      destCountry: 'US', supplyId: SUP, tags: ['handmade', 'yakwool']
    }, T);
    ok('中游 Listing 落库（带供给绑定）', save.body.ok === true && !!save.body.listing.id && save.body.listing.supplyId === SUP);
    const LST = save.body.listing.id;

    const order = await req('POST', '/api/nodes/order', {
      orderNo: 'ETSY-9001', listingId: LST, supplyId: SUP, qty: 2, amountUsd: 90,
      currency: 'USD', platform: 'Etsy', destCountry: 'US', fxRate: 7.2, platformFee: 9, providerFee: 1.5,
      carrier: '4PX', service: '联邮通挂号', weightKg: 0.8, buyerName: 'A. Buyer'
    }, T);
    ok('下游成交订单创建成功', order.body.ok === true && !!order.body.order.id);
    ok('成交触发 RPA 履约且成功', order.body.rpa && order.body.rpa.ok === true && order.body.rpa.status === 'succeeded');

    const sets = await req('GET', '/api/settlement/list', null, T);
    ok('履约真实写入结算单（回写下游成交额）', sets.body.settlements.length === 1 && sets.body.settlements[0].orderNo === 'ETSY-9001');
    ok('结算单金额来自真实订单（90-9-1.5=79.5 外币净额）', sets.body.settlements[0].netForeign === 79.5);
    const cus = await req('GET', '/api/customs/list', null, T);
    ok('履约真实写入 9610 报关批次', cus.body.batches.length === 1 && cus.body.batches[0].totalQty === 2);
    const ships = await req('GET', '/api/logistics/list', null, T);
    ok('履约真实创建运单并计价', ships.body.shipments.length === 1 && ships.body.shipments[0].costCny > 0);
    const sup2 = await req('GET', '/api/nodes/supply', null, T);
    ok('上游库存被真实扣减（5-2=3）', sup2.body.supply[0].qtyAvailable === 3);
    const ords = await req('GET', '/api/nodes/orders', null, T);
    ok('下游订单状态推进为已履约', ords.body.orders[0].status === 'fulfilled');

    const graph = await req('GET', '/api/nodes/graph', null, T);
    ok('生态图谱四段节点齐全', graph.body.nodes.length === 4);
    ok('三条跨段数据流边真实成立', graph.body.edges.every(e => e.count >= 1));
    ok('成交已全部回写结算（无缺口）', graph.body.gaps.ordersWithoutSettlement.length === 0);

    const jobs = await req('GET', '/api/rpa/jobs', null, T);
    ok('RPA 作业记录可查（每步留痕）', jobs.body.jobs.length === 1 && jobs.body.jobs[0].steps.length === 6);
    ok('RPA 作业步骤全部成功', jobs.body.jobs[0].steps.every(s => s.ok));

    // ==========================================================
    console.log('\n[E] 总线真实联动：报关放行 → 运单自动转运输中');
    // 手工录入结算单（不经 RPA）——验证直接写也进契约/边界/哈希链/指标
    const directSet = await req('POST', '/api/settlement/add', {
      platform: 'Etsy', currency: 'USD', grossAmount: 250, fxRate: 7.2, note: '平台后台手工录入的结算单'
    }, T);
    ok('手工录入结算单成功', directSet.body.ok === true && directSet.body.settlement.netForeign === 250);
    const cus2 = await req('POST', '/api/customs/add', {
      items: [{ orderNo: 'ETSY-9002', hsCode: '6214.30', nameCn: '牦牛绒披肩', nameEn: 'Yak Wool Shawl', qty: 1, unit: '件', weightKg: 0.4, amountUsd: 45, destCountry: 'US' }],
      carrier: '4PX', trackingNos: ['TRK-777'],
      domesticConsignor: '测试出口企业', domesticConsignorCode: '91360000TEST00001X', overseasConsignee: 'Test Buyer',
      tradeCountry: 'US', transportMode: '空运', tradeTerms: 'FOB', currency: 'USD', grossWeightKg: 1,
      packageCount: 1, packageType: '纸箱', invoiceNo: 'INV-004'
    }, T);
    ok('报关批次创建成功', cus2.body.ok === true && !!cus2.body.batch.id);
    const CB = cus2.body.batch.id;
    const ship2 = await req('POST', '/api/logistics/add', {
      weightKg: 0.4, carrier: '4PX', service: '联邮通挂号', toCountry: 'US', trackingNo: 'TRK-777', orderNo: 'ETSY-9002'
    }, T);
    ok('运单创建成功且带 trackingNo', ship2.body.ok === true && ship2.body.shipment.trackingNo === 'TRK-777');
    await req('POST', '/api/customs/submit', { id: CB }, T);
    const rel = await req('POST', '/api/customs/release', { id: CB }, T);
    ok('报关放行成功', rel.body.ok === true);
    const ships2 = await req('GET', '/api/logistics/list', null, T);
    const linked = ships2.body.shipments.find(s => s.trackingNo === 'TRK-777');
    ok('总线订阅者真实把运单推进为 in_transit', !!linked && linked.status === 'in_transit');
    ok('运单轨迹记录了联动来源', !!linked && linked.events.some(e => /报关放行/.test(e.note || '')));

    // ==========================================================
    console.log('\n[F] SEO/GEO/AEO/AIEO 发布门禁');
    // 发布属于关键变更（对外可见），同样需要变更上下文
    // 发布变更上下文：**由实际执行发布的账号创建**（写归属 = 实际操作账号）。
    // 平台主创建的上下文只属于平台主本人，租户拿不到 —— 这是多租户隔离的一部分。
    const pubCtx = await req('POST', '/api/changes', {
      title: '发布牦牛绒披肩 Listing', why: '文案与图片已就绪，需上架 Etsy',
      impact: '该 Listing 状态由 draft 变更为 listed，对海外买家可见', author: 'lhamo'
    }, T);
    ok('发布变更上下文创建成功', pubCtx.body.ok === true);
    const PCTX = pubCtx.body.change.id;

    const noPubCtx = await req('POST', '/api/listing/publish', { id: LST }, T);
    ok('非严格模式下发布自动登记审计上下文', noPubCtx.body.ok === false && !!noPubCtx.body.meta.contextId);

    const lowPub = await req('POST', '/api/listing/publish', { id: LST, changeContextId: PCTX }, T);
    ok('低质量页面发布被 SEO 门禁拦截', lowPub.body.ok === false && lowPub.body.code === 'GOVERNANCE_BLOCKED' && lowPub.body.failed.includes('seo') && lowPub.status === 403);
    ok('拦截响应附逐条 SEO 报告', !!(lowPub.body.seo && Array.isArray(lowPub.body.seo.items) && lowPub.body.seo.items.length > 0));
    const stillDraft = await req('GET', '/api/listing/list', null, T);
    ok('被拦截的发布确实没有改变状态', stillDraft.body.listings[0].status === 'draft');

    const goodPub = await req('POST', '/api/listing/publish', { id: LST, changeContextId: PCTX, html: GOOD_PAGE, url: 'https://example.com/p/yak-wool-shawl' }, T);
    ok('达标页面发布成功', goodPub.body.ok === true && goodPub.body.listing.status === 'listed');
    ok('发布记录了 SEO 评分', typeof goodPub.body.listing.seoScore === 'number' && goodPub.body.listing.seoScore >= 70);

    // ==========================================================
    console.log('\n[G] 哈希链：写操作留痕 + 文件级篡改定位 + 自愈');
    // 注：哈希链是全租户审计轨迹 ⇒ 仅超级管理员可读（platform-api 的既有约束）
    const before = await req('GET', '/api/system/hashchain?n=500', null, SA);
    const chainLen = before.body.chain.length;
    ok('业务写操作确实进入了哈希链', chainLen > 20);
    const types = new Set(before.body.chain.map(c => c.type));
    ok('哈希链覆盖授权/Listing/结算/报关/物流/RPA 多种真实写', ['auth', 'listing', 'settlement', 'customs', 'logistics', 'rpa'].every(t => types.has(t)));

    const verify1 = await req('POST', '/api/system/hashchain/verify', null, SA);
    ok('哈希链自校验通过', verify1.body.ok === true && verify1.body.brokenAt === -1);

    // 真·篡改：直接改磁盘文件（哈希链现为 NDJSON：按行改第 N 行的 hash）
    const hp = path.join(DATA, 'hashchain.ndjson');
    const rawLines = fs.readFileSync(hp, 'utf8').split('\n');
    const recCount = rawLines.filter(x => x && x.trim()).length;
    const victim = Math.min(3, recCount - 1);
    const rec = JSON.parse(rawLines[victim]);
    rec.hash = 'deadbeefdeadbeef';
    rawLines[victim] = JSON.stringify(rec);
    fs.writeFileSync(hp, rawLines.join('\n'), 'utf8');
    const verify2 = await req('POST', '/api/system/hashchain/verify', null, SA);
    ok('磁盘级篡改被精确定位', verify2.body.ok === false && verify2.body.brokenAt === victim);
    const healed = await req('POST', '/api/system/hashchain/heal', null, SA);
    const verify3 = await req('POST', '/api/system/hashchain/verify', null, SA);
    ok('自愈后链恢复完整', verify3.body.ok === true && healed.body.healed >= chainLen);

    // 坏行必须可见：插入一行非法 JSON ⇒ 校验必须失败并报出坏行号（不得假绿）
    const bad = fs.readFileSync(hp, 'utf8').split('\n');
    bad.splice(1, 0, '{"index":1,"hash":BROKEN,,,}');
    fs.writeFileSync(hp, bad.join('\n'), 'utf8');
    const verify4 = await req('POST', '/api/system/hashchain/verify', null, SA);
    ok('损坏行不会被静默跳过（校验失败 + 报出坏行号）',
      verify4.body.ok === false && verify4.body.corruptCount === 1 && verify4.body.corruptLines[0] === 2);
    await req('POST', '/api/system/hashchain/heal', null, SA);
    const verify5 = await req('POST', '/api/system/hashchain/verify', null, SA);
    ok('坏行剔除后链恢复完整', verify5.body.ok === true);

    // ==========================================================
    console.log('\n[H] 可观测：业务写产生真实指标与结构化日志');
    const health = await req('GET', '/api/system/health', null, T);
    const counters = health.body.observability.counters || {};
    ok('写操作计数器真实存在', (counters['write.ok.listing.save'] || 0) >= 1 && (counters['write.ok.settlement.add'] || 0) >= 1);
    ok('总线调用计数真实存在', (counters['bus.call.settlement.create.ok'] || 0) >= 1);
    ok('最近事件包含真实业务写记录', health.body.observability.recentEvents.some(e => e.msg === 'write.ok'));
    ok('健康检查含契约自检与哈希链状态', !!health.body.contracts && !!health.body.hashchain);

    // ==========================================================
    console.log('\n[I] AI 层：无凭证必须诚实降级，输出必须过红线');
    const aiStatus = await req('GET', '/api/ai/status', null, T);
    ok('AI provider 状态完全透明', aiStatus.body.ok === true && !!aiStatus.body.status.activeProvider && !!aiStatus.body.status.note);
    if (!aiStatus.body.status.minimax.credentialed) {
      ok('无凭证时 provider = rules 且不冒充大模型', aiStatus.body.status.activeProvider === 'rules' && aiStatus.body.status.rules.aiVerified === false);
    }
    const aiRes = await req('POST', '/api/ai/enhance', { listingId: LST, locale: 'en-US' }, T);
    if (!aiRes.body.ok) console.log('   [调试] ai/enhance 返回：', JSON.stringify(aiRes.body).slice(0, 500));
    ok('AI 增强返回可核验结果', aiRes.body.ok === true && !!aiRes.body.listing.title);
    ok('AI 输出版本带红线校验结论', aiRes.body.verification && aiRes.body.verification.redline.passed === true);
    ok('AI 输出版本带 SEO 评分（按实际字段）', aiRes.body.verification && typeof aiRes.body.verification.seo.score === 'number');
    ok('AI 运行留痕（provider/模型/成本透明）', !!aiRes.body.runId && aiRes.body.providerStatus !== undefined);
    const aiBad = await req('POST', '/api/ai/enhance', { listing: { title: 'Buddha statue pendant', desc: 'hand carved buddha', tags: ['buddha'] } }, T);
    ok('含宗教词的内容被 AI 层红线拒绝', aiBad.body.ok === false && aiBad.body.code === 'REDLINE_BLOCKED');

    // ==========================================================
    console.log('\n[J] 培训 / 客服：内容可检索，话术可取');
    const kb = await req('GET', '/api/support/search?q=' + encodeURIComponent('红线 拦截'), null, T);
    ok('培训库检索命中相关条目', kb.body.ok === true && kb.body.results.length >= 1 && /红线/.test(kb.body.results[0].title));
    const kbEn = await req('GET', '/api/support/search?q=' + encodeURIComponent('9610 HS 报关'), null, T);
    ok('英文/代码类关键词也能命中', kbEn.body.results.length >= 1);
    const sc = await req('GET', '/api/support/script?code=BLOCKED', null, T);
    ok('按真实错误码取到客服话术', sc.body.ok === true && sc.body.reply.length > 20 && Array.isArray(sc.body.steps));
    const scMiss = await req('GET', '/api/support/script?code=NOT_A_CODE', null, T);
    ok('未知错误码明确返回"无话术"而非编造', scMiss.body.ok === false && scMiss.body.code === 'NO_SCRIPT');

    // ==========================================================
    console.log('\n[K] 语义层：字段别名真实收敛');
    const sem = await req('GET', '/api/semantic', null, T);
    ok('语义契约可查且含全部实体', sem.body.ok === true && sem.body.entities.listing && sem.body.entities.shipment);
    const aliasShip = await req('POST', '/api/logistics/add', {
      weightKg: 1.2, carrier: '4PX', service: '联邮通挂号', toCountry: '德国', declaredValueUsd: 60
    }, T);
    ok('别名 toCountry 收敛为 destCountry', aliasShip.body.ok === true && aliasShip.body.shipment.destCountry === '德国');
    ok('别名 declaredValueUsd 收敛为 amountUsd', aliasShip.body.shipment.amountUsd === 60);

    // ==========================================================
    console.log('\n[L] 多租户隔离在新链路下依然成立');
    const reg2 = await req('POST', '/api/auth/register', { username: 'tashi', password: 'pass1234' });
    const ctx2 = await req('POST', '/api/changes', { title: '开通 Tashi', why: '已收款', impact: '仅开通该账号', author: 'superadmin' }, SA);
    await req('POST', '/api/admin/authorize', { username: 'tashi', authorized: true, paymentAmount: 299, months: 12, changeContextId: ctx2.body.change.id }, SA);
    const tLogin = await req('POST', '/api/auth/login', { username: 'tashi', password: 'pass1234' });
    const T2 = tLogin.body.token;
    const tListings = await req('GET', '/api/listing/list', null, T2);
    ok('新用户看不到别人的 Listing', tListings.body.listings.length === 0);
    const tSets = await req('GET', '/api/settlement/list', null, T2);
    ok('新用户看不到别人的结算单', tSets.body.settlements.length === 0);
    const tCross = await req('POST', '/api/settlement/update', { id: sets.body.settlements[0].id, grossAmount: 99999 }, T2);
    ok('越权改他人结算单被拒', tCross.body.ok === false && tCross.body.code === 'FORBIDDEN');
    const saListings = await req('GET', '/api/listing/list', null, SA);
    ok('平台主仍可查看全部数据', saListings.body.listings.length >= 1);
  } catch (e) {
    fail++; fails.push('异常：' + e.message);
    console.log('  ❌ 异常：', e);
  } finally {
    server.close();
  }

  console.log(`\n生态层真实接入验证：通过 ${pass} / 失败 ${fail}`);
  if (fail) { console.log('失败项：\n - ' + fails.join('\n - ')); process.exit(1); }
})();
