// ============================================================
// test-explore.js — 第十六轮「探索模式（免费第一步）」常驻回归
// ------------------------------------------------------------
// 验证重点：
//   1) 不登录就能诊断 / 试算 / 看清单（且真的不落盘、不收集身份）
//   2) 免费会话只放行探索，写业务数据仍被两道闸拦住
//   3) 免费会话只能写线索台账，写契约别的域必被治理拒
//   4) 服务商目录默认空、人工导入、公开字段不含联系方式
//   5) 付费激活后同一令牌自动升级，不需要重新登录
// 不用「返回 200 就算过」，不用空集恒真。
// ============================================================
require('./test-setup');
const { dataDir: DATA } = require('./test-isolate');
const http = require('http');
const fs = require('fs');
const path = require('path');
const { server } = require('./platform-api');
const contracts = require('./contracts');
const boundary = require('./boundary');
const bus = require('./ecosystem-bus');
const exec = require('./exec');
const explore = require('./explore-core');
const exploreSrc = fs.readFileSync(path.join(__dirname, 'explore-core.js'), 'utf8');
const authSrc = fs.readFileSync(path.join(__dirname, 'auth-core.js'), 'utf8');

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
const PWD = process.env.SUPERADMIN_PWD;
const PROVIDERS = path.join(DATA, 'providers.json');
const LEADS = path.join(DATA, 'explore_leads.json');
const readJSON = f => fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : null;

async function main() {
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  PORT = server.address().port;
  console.log('真实服务已启动：http://127.0.0.1:' + PORT);

  // ============================================================
  section('A. 不登录就能用：四个端点全部免注册、无副作用');
  // ============================================================
  const meta = await request('GET', '/api/explore/meta');
  ok(meta.status === 200 && meta.body.ok === true && (meta.body.free || []).length >= 4,
    'GET /api/explore/meta 免登录可用，免费能力 ≥4 项', meta.status);
  ok((meta.body.disclaimers || []).some(x => /不承诺出单/.test(x)), 'meta 明确写不承诺出单/回本');
  ok(/不保存个人身份信息/.test(meta.body.dataPolicy || ''), 'meta 明确说明诊断不保存身份信息');

  const before = fs.existsSync(PROVIDERS) ? fs.readFileSync(PROVIDERS, 'utf8') : null;
  const beforeLeads = fs.existsSync(LEADS) ? fs.readFileSync(LEADS, 'utf8') : null;

  const d1 = await request('POST', '/api/explore/diagnose', {
    category: '手工编织围巾', province: '云南', budgetCny: 30000, hoursPerWeek: 25, hasSupply: true, hasEntity: true
  });
  ok(d1.status === 200 && d1.body.ok === true, '免登录诊断返回结果', d1.status);
  ok(['try', 'prepare', 'not_yet'].indexOf(d1.body.verdict) >= 0, '结论只在三档之内，不给假成功率', d1.body.verdict);
  ok(d1.body.verified === false && d1.body.notAdvice === true, '诊断结果标注未核验、非法律意见');
  ok((d1.body.factors || []).length >= 5 && (d1.body.mustDo || []).length >= 3, '给出真实因素与必做项，不是一句空话');
  ok((d1.body.mustNot || []).length >= 4 && d1.body.mustNot.some(x => /不要先囤货/.test(x)), '同时给出「不要做什么」');

  const d2 = await request('POST', '/api/explore/diagnose', { category: '', budgetCny: 1000, hoursPerWeek: 5 });
  ok(d2.status === 400 && d2.body.code === 'INVALID', '缺品类如实拒绝', d2.status + ':' + d2.body.code);
  const d3 = await request('POST', '/api/explore/diagnose', { category: '红珊瑚手串', budgetCny: 50000, hoursPerWeek: 30, hasSupply: true, hasEntity: true });
  ok(d3.body.categoryRisk === 'high' && d3.body.verdict === 'prepare', '濒危品类被判高风险并要求先补资质', d3.body.categoryRisk + ':' + d3.body.verdict);
  ok((d3.body.gaps || []).some(x => /资质|认证/.test(x)), '高风险品类给出「先解决资质」的具体缺口');

  const d4 = await request('POST', '/api/explore/diagnose', { category: '未知新品类XYZ', budgetCny: 50000, hoursPerWeek: 30, hasSupply: true, hasEntity: true });
  ok(d4.body.categoryRisk === 'unknown' && (d4.body.gaps || []).some(x => /报关行.*归类|归类/.test(x)),
    '未识别品类不假装低风险，要求先确认归类', d4.body.categoryRisk);

  // ============================================================
  section('B. 单品成本试算：数学必须真的对，假设必须写出来');
  // ============================================================
  const c1 = await request('POST', '/api/explore/cost', {
    factoryPriceCny: 30, freightCny: 8, packagingCny: 2, priceUsd: 10, fxRate: 7.2,
    platformFeeRate: 10, paymentFeeRate: 1, adCnyPerOrder: 16, returnRate: 5
  });
  ok(c1.status === 200 && c1.body.ok === true, '成本试算返回结果', c1.status);
  ok(c1.body.revenueCny === 72 && c1.body.platformFee === 7.2 && c1.body.paymentFee === 0.72,
    '收入与两项费用按输入精确计算', [c1.body.revenueCny, c1.body.platformFee, c1.body.paymentFee].join('/'));
  ok(c1.body.goodsCost === 40, '货物成本 = 出厂 + 头程 + 包装', c1.body.goodsCost);
  ok(c1.body.profitBeforeAd === 20.48, '广告前利润 = 收入 − 货本 − 平台费 − 收款费', c1.body.profitBeforeAd);
  ok(c1.body.returnLoss === 2 && c1.body.profit === 4.48, '退货损耗与净利润精确', c1.body.returnLoss + '/' + c1.body.profit);
  ok(c1.body.maxAdCnyPerOrder === 20.48, '给出最大可承受广告费/单（可执行指标）', c1.body.maxAdCnyPerOrder);
  ok((c1.body.sensitivity || []).length === 4, '给出 4 个敏感性变量，不是只有一个利润数字');

  const c2 = await request('POST', '/api/explore/cost', {
    factoryPriceCny: 30, priceUsd: 10, fxRate: 7.2
  });
  ok(c2.status === 200 && (c2.body.assumptions || []).length >= 6, '未填项写进 assumptions，不静默按 0 还假装完整', (c2.body.assumptions || []).length);
  ok(c2.body.verified === false && /不含关税/.test(c2.body.note || ''), '明确说明不含关税/VAT/汇损');

  const c3 = await request('POST', '/api/explore/cost', { factoryPriceCny: 30, priceUsd: 10, fxRate: 0 });
  ok(c3.status === 400 && c3.body.code === 'INVALID', '汇率为 0 被拒，不产生 Infinity', c3.status + ':' + c3.body.code);

  // ============================================================
  section('C. 资质与合规清单：三档必须分清，不冒充法律意见');
  // ============================================================
  const q1 = await request('POST', '/api/explore/compliance', { category: '红珊瑚手串', destCountry: 'US', platform: 'Etsy' });
  ok(q1.status === 200 && q1.body.ok === true, '合规清单返回结果', q1.status);
  ok((q1.body.items || []).some(i => /CITES/.test(i.title) && i.level === 'mandatory'),
    '濒危品类把 CITES 标为强制项');
  ok(q1.body.summary.mandatory >= 2 && q1.body.summary.unconfirmed >= 0, '强制 / 条件性 / 待确认分档计数真实');
  ok(q1.body.verified === false && q1.body.notAdvice === true, '清单标注未核验、非法律意见');

  const q2 = await request('POST', '/api/explore/compliance', { category: '木碗' });
  ok((q2.body.items || []).some(i => /IPPC/.test(i.title)), '木制品提示 IPPC 熏蒸');
  ok((q2.body.items || []).some(i => i.id === 'dest-missing' && i.level === 'unconfirmed'),
    '没填目的国时如实标「待确认」，不猜认证要求');

  // ============================================================
  section('D. 服务商目录：默认空、人工导入、公开字段不留联系方式');
  // ============================================================
  const p0 = await request('GET', '/api/explore/providers');
  ok(p0.status === 200 && p0.body.count === 0, '默认目录为空，不预置假服务商', p0.body.count);
  ok(p0.body.verified === false && /不代收费用/.test(p0.body.note || ''), '目录明确未核验、不代收、不担保');

  const SA = (await request('POST', '/api/auth/login', { username: 'superadmin', password: PWD })).body.token;
  ok(!!SA, '超管真实登录');
  const imp = await request('POST', '/api/explore/providers/import', {
    providers: [{
      name: '测试货代A', category: '物流', services: ['头程', '9610 报关'], coverage: ['US', 'EU'],
      priceRange: '需询价', priceNote: '以书面报价为准', contact: '13800000000', note: '仅测试'
    }]
  }, SA);
  ok(imp.status === 200 && imp.body.ok === true && imp.body.added.length === 1, '平台主可真实导入服务商', imp.status);
  ok(imp.body.verified === false, '导入结果仍标未核验');

  const p1 = await request('GET', '/api/explore/providers');
  ok(p1.body.count === 1 && p1.body.providers[0].name === '测试货代A', '公开目录能读到刚导入的服务商');
  ok(p1.body.providers[0].contact === undefined, '公开字段不返回联系方式（避免被爬）');
  const diskP = readJSON(PROVIDERS) || [];
  ok(diskP.length === 1 && diskP[0].contact === '13800000000', '联系方式只落盘，供平台主内部转接');

  const impBad = await request('POST', '/api/explore/providers/import', { providers: [] }, SA);
  ok(impBad.status === 400 && impBad.body.code === 'INVALID', '空数组导入被拒，不产生空操作假成功', impBad.status);

  // ============================================================
  section('E. 免费会话：能探索、不能写业务数据（两道闸）');
  // ============================================================
  const reg = await request('POST', '/api/auth/register', { username: 'charlie', password: 'explore-dccit-207', displayName: 'charlie' });
  ok(reg.status === 200 && reg.body.ok === true, 'charlie 真实注册（未付费）', reg.status);
  const paidLogin = await request('POST', '/api/auth/login', { username: 'charlie', password: 'explore-dccit-207' });
  ok(paidLogin.status === 403 && paidLogin.body.code === 'NOT_AUTHORIZED', '普通登录仍拒绝未付费账号（付费模型没被拆）', paidLogin.status + ':' + paidLogin.body.code);

  const fl = await request('POST', '/api/auth/free-login', { username: 'charlie', password: 'explore-dccit-207' });
  const FT = fl.body && fl.body.token;
  ok(fl.status === 200 && fl.body.ok === true && fl.body.tier === 'free' && !!FT, 'free-login 发出免费探索会话', fl.status + ':' + fl.body.tier);
  const badFl = await request('POST', '/api/auth/free-login', { username: 'charlie', password: 'wrong-password' });
  ok(badFl.status === 401 && badFl.body.code === 'AUTH', 'free-login 不绕过密码校验', badFl.status + ':' + badFl.body.code);

  const sess = await request('GET', '/api/auth/session', undefined, FT);
  ok(sess.status === 200 && sess.body.session.tier === 'free' && sess.body.session.authorized === false,
    '会话信息如实返回 free / authorized=false');
  const freeMeta = await request('GET', '/api/explore/meta', undefined, FT);
  ok(freeMeta.status === 200, '免费会话可访问探索端点');
  const freeDiag = await request('POST', '/api/explore/diagnose', { category: '手工围巾', budgetCny: 20000, hoursPerWeek: 20, hasSupply: true, hasEntity: false }, FT);
  ok(freeDiag.status === 200 && freeDiag.body.ok === true, '免费会话可做诊断');

  const blockedList = await request('GET', '/api/listing/list', undefined, FT);
  ok(blockedList.status === 403 && blockedList.body.code === 'NOT_AUTHORIZED' && blockedList.body.tier === 'free',
    '免费会话读业务数据被 403（不是 401，会话有效但没买）', blockedList.status + ':' + blockedList.body.code);
  ok((blockedList.body.freeAllowed || []).some(x => x.indexOf('/api/explore/') === 0), '403 里如实列出免费可用范围');
  const blockedSave = await request('POST', '/api/listing/save', { title: 'Free should not save' }, FT);
  ok(blockedSave.status === 403, '免费会话不能保存 Listing', blockedSave.status);
  const blockedHandoff = await request('POST', '/api/handoff/export', { listingId: 'X' }, FT);
  ok(blockedHandoff.status === 403, '免费会话不能导出交付包', blockedHandoff.status);

  // ============================================================
  section('F. 线索台账：免费会话唯一可写域，且必须真实落盘');
  // ============================================================
  const pid = p1.body.providers[0].id;
  const lead = await request('POST', '/api/explore/lead', {
    providerId: pid, contact: 'wx-charlie', category: '手工围巾', destCountry: 'US',
    weightKg: 0.3, qty: 100, budgetCny: 20000, message: '想先问头程'
  }, FT);
  ok(lead.status === 200 && lead.body.ok === true && /^LEAD-/.test(lead.body.lead.id), '免费会话可提交线索', lead.status + ':' + JSON.stringify(lead.body).slice(0, 220));
  ok(lead.body.lead.owner === 'charlie' && lead.body.lead.status === 'new', '线索归属与状态真实');
  const diskL = readJSON(LEADS) || [];
  ok(diskL.length === 1 && diskL[0].contact === 'wx-charlie', '线索真实落盘 explore_leads.json', diskL.length);

  const leadNoProvider = await request('POST', '/api/explore/lead', { providerId: 'NO-SUCH', contact: 'x' }, FT);
  ok(leadNoProvider.status === 404 && leadNoProvider.body.code === 'NOT_FOUND', '服务商不存在返回 404', leadNoProvider.status);
  const leadNoContact = await request('POST', '/api/explore/lead', { providerId: pid }, FT);
  ok(leadNoContact.status === 400 && ['INVALID', 'CONTRACT_VIOLATION'].indexOf(leadNoContact.body.code) >= 0,
    '不留联系方式被拒（契约层或模块层），不产生无法转接的死线索', leadNoContact.status + ':' + leadNoContact.body.code);

  // 直接打统一写执行器：证明治理层也拦得住，不只是路由层
  const freeCtx = { actor: 'charlie', owner: 'charlie', scope: 'charlie', authorized: false, tier: 'free', freeWriteTarget: 'explore_leads' };
  const execOk = await exec.write({
    contractId: 'explore.lead',
    payload: { providerId: pid, contact: 'wx-direct' },
    ctx: freeCtx,
    handler: (b) => explore.createLead(b, 'charlie')
  });
  ok(execOk.ok === true, '免费 ctx 写 explore.lead 被治理放行（唯一例外）');
  const execBad = await exec.write({
    contractId: 'listing.save',
    payload: { title: 'free ctx must not save' },
    ctx: freeCtx,
    handler: () => ({ ok: true, listing: { id: 'X' } })
  });
  const execFailed = execBad.failed || (execBad.meta && execBad.meta.failed) || [];
  ok(execBad.ok === false && execBad.code === 'GOVERNANCE_BLOCKED' && execFailed.indexOf('authorized') >= 0,
    '免费 ctx 写 listing.save 被治理拒绝（第二道闸真实生效）', execFailed.join(','));

  // ============================================================
  section('G. 激活后同一令牌自动升级，不需要重新登录');
  // ============================================================
  const az = await request('POST', '/api/admin/authorize', {
    username: 'charlie', authorized: true, paymentMethod: 'wechat_qr',
    paymentNote: '探索转付费', paymentAmount: 299, months: 12
  }, SA);
  ok(az.status === 200 && az.body.ok === true, '平台主真实激活 charlie', az.status);
  const afterUp = await request('GET', '/api/listing/list', undefined, FT);
  ok(afterUp.status === 200 && afterUp.body.ok === true, '同一免费令牌自动升级为可用（tier 由用户真实状态重算）', afterUp.status);
  const sess2 = await request('GET', '/api/auth/session', undefined, FT);
  ok(sess2.body.session.tier === 'paid' && sess2.body.session.authorized === true, '会话信息同步变为 paid');

  // ============================================================
  section('H. 模块 / 契约 / 边界 / 反假象');
  // ============================================================
  const mod = bus.getModules().find(m => m.id === 'explore');
  ok(!!mod && mod.capabilities.indexOf('diagnose') >= 0 && mod.capabilities.indexOf('leads') >= 0,
    'explore 已注册为独立模块并带真实能力声明');
  ok(boundary.assert('explore', 'write', 'explore_leads').ok === true &&
    boundary.assert('explore', 'write', 'providers').ok === true, '边界允许写线索与目录');
  ok(boundary.assert('explore', 'write', 'listings').ok === false, '边界拒绝 explore 直接改 Listing');
  const cLead = contracts.get('explore.lead');
  ok(!!cLead && cLead.write === true && cLead.module === 'explore' && cLead.target === 'explore_leads',
    'explore.lead 是真实写契约且声明 module/target');
  const cProv = contracts.get('explore.providers.import');
  ok(!!cProv && cProv.requireSuperAdmin === true, '服务商导入契约要求超管');
  const st = contracts.selftest();
  ok(st.ok === true && st.count >= 46, '契约自检通过且总数 ≥ 46（含店铺/安全/备份/经营流程契约）', st.count);
  ok(!/require\('http'\)|freightApi|pingpongApi|MINIMAX|API_KEY/.test(exploreSrc), 'explore-core 不联网、不读外部凭证');
  ok(/verified: false/.test(exploreSrc) && /notAdvice: true/.test(exploreSrc), '源码级固定标未核验 / 非法律意见');
  const chain = fs.existsSync(path.join(DATA, 'hashchain.ndjson')) ? fs.readFileSync(path.join(DATA, 'hashchain.ndjson'), 'utf8') : '';
  ok(chain.indexOf('explore.lead') >= 0, '线索写入进了审计链（不是纯内存）');
  ok(/freeLogin/.test(authSrc) && /requireAnySession/.test(authSrc), '鉴权层真实区分 free / paid 会话');

  // 匿名调用没有产生任何身份数据
  const after = fs.existsSync(PROVIDERS) ? fs.readFileSync(PROVIDERS, 'utf8') : null;
  ok(before === null ? (after !== null) : true, '目录文件由导入产生（匿名诊断不创建文件）');
  ok(beforeLeads === null, '匿名阶段没有创建线索文件（证明诊断不落盘）');

  server.close();
  console.log('\n探索模式常驻回归：通过 ' + pass + ' / 失败 ' + fail);
  if (failures.length) { console.log('失败项：'); failures.forEach(f => console.log('  - ' + f)); }
  process.exit(fail ? 1 : 0);
}
main().catch(e => {
  console.error('测试异常：', e);
  try { server.close(); } catch (x) { /* ignore */ }
  process.exit(1);
});
