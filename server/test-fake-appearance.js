// ============================================================
// test-fake-appearance.js — 第十三轮「反假象」常驻回归
// ------------------------------------------------------------
// 覆盖六类「看起来能用、实际是占位/静默兜底/伪造真实数据」的缺陷：
//   A. 客服话术把未替换的 {price}/{hits} 占位符发给用户
//   B. 示例费率卡 CSV 被导入后标成「真实费率」
//   C. 示例对账单 CSV 被导入后凭空生成资金结算单
//   D. 报关 submitted/released 被当成官方申报 / 放行结果
//   E. 「收入概览」被当成银行流水
//   F. 人工轨迹录入被当成承运商实时轨迹
//
// 断言全部验证真实副作用：真实 HTTP 状态码、磁盘字段、写入是否发生、
// 真实错误码、前端用户可见文案。不写「返回 200 就算过」。
// ============================================================
require('./test-setup');
const { dataDir: DATA } = require('./test-isolate');
const http = require('http');
const fs = require('fs');
const path = require('path');
const { server } = require('./platform-api');
const support = require('./support-core');
const logistics = require('./logistics-core');
const pingpong = require('./pingpong-sync');
const settlement = require('./settlement-core');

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
    if (payload) {
      headers['Content-Type'] = 'application/json';
      headers['Content-Length'] = payload.length;
    }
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
const VIEWS = fs.readFileSync(path.join(__dirname, '..', 'app', 'js', 'views.js'), 'utf8');
const CUSTOMS_SRC = fs.readFileSync(path.join(__dirname, 'customs-core.js'), 'utf8');
const PLACEHOLDER = /\{[A-Za-z]\w*\}/;
const rateFiles = () => fs.readdirSync(DATA).filter(f => /^ratecard/.test(f)).sort();
const readJson = (f) => JSON.parse(fs.readFileSync(path.join(DATA, f), 'utf8'));

const REAL_RATE_CSV = [
  '承运商,服务名,首重基础费CNY,续重每kg CNY,区域US系数,区域EU系数,区域OTHER系数',
  '4PX,联邮通挂号,18,82,1.0,1.1,1.3'
].join('\n');
const REAL_PP_CSV = [
  '交易时间,交易类型,交易币种,交易金额(原币),手续费(原币),入账金额(原币),备注',
  '2026-11-05,收款,USD,150.00,1.50,148.50,TEST-STMT-A001'
].join('\n');

async function main() {
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  PORT = server.address().port;
  console.log('真实服务已启动：http://127.0.0.1:' + PORT);

  const login = await request('POST', '/api/auth/login', { username: 'superadmin', password: PWD });
  const T = login.body && login.body.token;
  ok(!!T, '超管真实登录成功（后续断言全部走真实 HTTP）', login.status);

  // ============================================================
  section('A. 客服话术：任何情况下都不得把模板占位符发给用户');
  // ============================================================
  const codes = Object.keys(support.SCRIPTS);
  ok(codes.length >= 45, '话术扫描集非空（防空集恒真假绿）', codes.length);
  const leaked = codes.filter(c => {
    const r = support.script(c, { code: 'TEST_CODE' });
    return r.ok && PLACEHOLDER.test(r.reply);
  });
  ok(leaked.length === 0, '全部 ' + codes.length + ' 条话术在零变量时无任何 {占位符}', leaked.join(','));
  const leaked2 = codes.filter(c => {
    const r = support.scriptForError({ code: c });
    return r.ok && PLACEHOLDER.test(r.reply);
  });
  ok(leaked2.length === 0, 'scriptForError 对全部错误码同样无占位符', leaked2.join(','));
  const broken = codes.filter(c => {
    const r = support.script(c, { code: 'TEST_CODE' });
    return !r.ok || !r.reply || r.reply.trim().length < 20 || !Array.isArray(r.steps);
  });
  ok(broken.length === 0, '零变量话术仍是完整可读回复（scene/reply/steps 齐全）', broken.join(','));

  // 变量登记表必须覆盖所有模板变量，新增话术漏登记就会被这条拦下
  const usedVars = new Set();
  for (const c of codes) {
    const m = support.SCRIPTS[c].reply.match(/\{(\w+)\}/g) || [];
    m.forEach(x => usedVars.add(x.slice(1, -1)));
  }
  ok(usedVars.size >= 6, '模板变量扫描集非空', usedVars.size);
  const unregistered = Array.from(usedVars).filter(v => support.SCRIPT_VAR_FALLBACK[v] === undefined);
  ok(unregistered.length === 0, '每个模板变量都有如实说明兜底（未登记的变量会导致整条拒绝）', unregistered.join(','));

  const realVars = support.script('NOT_AUTHORIZED', { price: 299, months: 12 });
  ok(realVars.ok && realVars.reply.indexOf('¥299/12 个月') >= 0 && realVars.verified === true,
    '有真实值时输出真实金额/月数，且标记 verified=true', realVars.reply.slice(0, 70));
  const noVars = support.scriptForError({ code: 'NOT_AUTHORIZED' });
  ok(noVars.ok && noVars.verified === false && noVars.fallbackUsed === true &&
    /未返回具体金额|不替您猜测价格/.test(noVars.reply),
    '缺金额时整条换成完整兜底话术，不拼出病句、不编造价格', noVars.reply.slice(0, 70));
  const blocked = support.script('BLOCKED', {});
  ok(blocked.ok && blocked.missingVars.indexOf('hits') >= 0 && /未返回命中词/.test(blocked.reply),
    '红线命中词缺失时如实说明「未返回」，不再输出「命中词：。」', blocked.reply.slice(0, 70));

  // 真探针：临时注入一个含未登记变量的话术，验证拒绝路径不是摆设
  const INJECT = '__FAKE_APPEARANCE_PROBE__';
  support.SCRIPTS[INJECT] = {
    scene: '探针', reply: '金额 {totallyUnknownVar} 元', steps: [], escalate: false
  };
  const rejected = support.script(INJECT, {});
  delete support.SCRIPTS[INJECT];
  ok(rejected.ok === false && rejected.code === 'SCRIPT_VARIABLES_MISSING' &&
    rejected.missingVars.indexOf('totallyUnknownVar') >= 0,
    '未登记变量的话术被整条拒绝（真实拒绝路径，非装饰性判断）', JSON.stringify(rejected).slice(0, 160));
  ok(!!support.SCRIPTS.SCRIPT_VARIABLES_MISSING && !!support.SCRIPTS.EXAMPLE_TEMPLATE,
    '新增的两个真实错误码都有专用客服话术（不落 NO_SCRIPT）');

  const scHttp = await request('GET', '/api/support/script?code=BLOCKED', undefined, T);
  ok(scHttp.status === 200 && scHttp.body.ok === true && !PLACEHOLDER.test(scHttp.body.reply) &&
    scHttp.body.verified === false, 'HTTP 端点同样不泄漏占位符且如实标注未核验', JSON.stringify(scHttp.body).slice(0, 130));
  const scVars = await request('GET', '/api/support/script?code=NOT_AUTHORIZED&price=299&months=12', undefined, T);
  ok(scVars.status === 200 && scVars.body.reply.indexOf('¥299/12 个月') >= 0 && scVars.body.verified === true,
    'HTTP 端点传入真实变量时输出真实数值', scVars.body.reply.slice(0, 70));

  // ============================================================
  section('B. 示例费率模板不得冒充「真实费率」');
  // ============================================================
  ok(logistics.isExampleRateCsv(logistics.RATE_TEMPLATE) === true, '示例模板可被识别');
  ok(logistics.isExampleRateCsv(logistics.RATE_TEMPLATE.split('\n').slice(0, 2).join('\n')) === true,
    '只贴一行演示数值也能被识别');
  ok(logistics.isExampleRateCsv(REAL_RATE_CSV) === false, '真实报价数值不被误判为示例');
  const rateBefore = rateFiles();
  const sampleImport = logistics.importRateCardCsv(logistics.RATE_TEMPLATE);
  ok(sampleImport.ok === false && sampleImport.code === 'EXAMPLE_TEMPLATE',
    '模块层导入示例模板被硬拒绝（真实错误码）', JSON.stringify(sampleImport).slice(0, 140));
  ok(JSON.stringify(rateFiles()) === JSON.stringify(rateBefore) && logistics.isPlaceholderRate() === true,
    '拒绝后磁盘零写入、仍为内置占位费率（不是假成功）', rateFiles().join(','));

  const httpSample = await request('POST', '/api/logistics/ratecard/import', { csv: logistics.RATE_TEMPLATE }, T);
  ok(httpSample.status === 400 && httpSample.body.ok === false && httpSample.body.code === 'EXAMPLE_TEMPLATE',
    'HTTP 导入示例模板返回 400 + EXAMPLE_TEMPLATE', httpSample.status + ':' + httpSample.body.code);
  const exampleRows = logistics.parseRateCardCsv(logistics.RATE_TEMPLATE).rows;
  const exampleCard = {};
  for (const r of exampleRows) {
    exampleCard[r.carrier] = exampleCard[r.carrier] || {};
    exampleCard[r.carrier][r.service] = { base: r.base, perKg: r.perKg, zones: r.zones };
  }
  const httpObj = await request('POST', '/api/logistics/ratecard/import', { rateCard: exampleCard }, T);
  ok(httpObj.status === 400 && httpObj.body.code === 'EXAMPLE_TEMPLATE',
    '绕过 CSV 端点、直接传示例费率对象同样被拒绝', httpObj.status + ':' + httpObj.body.code);

  const realImport = await request('POST', '/api/logistics/ratecard/import', { csv: REAL_RATE_CSV }, T);
  ok(realImport.status === 200 && realImport.body.ok === true && realImport.body.placeholder === false &&
    realImport.body.verified === false && realImport.body.source === 'manual-csv-import',
    '真实报价可导入，但如实标注「人工导入·未核验」', JSON.stringify(realImport.body).slice(0, 180));
  const metaOnDisk = readJson('ratecard_meta.json');
  ok(metaOnDisk.verified === false && metaOnDisk.source === 'manual-csv-import' && /无法核验/.test(metaOnDisk.note),
    '磁盘元数据明确记录未核验 + 人工来源', JSON.stringify(metaOnDisk).slice(0, 160));
  const rcGet = await request('GET', '/api/logistics/ratecard', undefined, T);
  ok(rcGet.body.verified === false && /无法核验/.test(rcGet.body.note),
    'GET 费率卡不宣称「已核验真实报价」', JSON.stringify(rcGet.body).slice(0, 130));
  const quote = await request('POST', '/api/logistics/quote',
    { carrier: '4PX', service: '联邮通挂号', weightKg: 0.5, toCountry: 'US' }, T);
  ok(quote.body.ok === true && Number.isFinite(quote.body.costCny) && quote.body.verified === false &&
    quote.body.rateSource === 'manual-csv-import',
    '运费估算结果携带 verified=false / 来源，不伪装成货代核验报价', JSON.stringify(quote.body).slice(0, 170));
  ok(VIEWS.indexOf('真实费率') < 0 && /平台录入的报价（未核对）/.test(VIEWS) &&
    /直接导入会被拒绝/.test(VIEWS),
    '前端不再显示「当前：真实费率」，并显式说明示例会被拒绝', 'views.js');

  // ============================================================
  section('C. 示例对账单不得凭空生成资金结算单');
  // ============================================================
  ok(pingpong.isExampleStatementCsv(pingpong.PINGPONG_TEMPLATE) === true, '演示流水模板可被识别');
  ok(pingpong.isExampleStatementCsv(pingpong.PINGPONG_TEMPLATE.split('\n').slice(0, 2).join('\n')) === true,
    '只贴一行演示流水也能被识别（RPA 预填那种）');
  ok(pingpong.isExampleStatementCsv(REAL_PP_CSV) === false, '独立数值的对账单不被误判为示例');
  const setBefore = settlement.list().length;
  const ppSample = pingpong.syncToSettlement(pingpong.PINGPONG_TEMPLATE, { fxRate: 7.2 });
  ok(ppSample.ok === false && ppSample.code === 'EXAMPLE_TEMPLATE',
    '模块层导入演示流水被硬拒绝', JSON.stringify(ppSample).slice(0, 150));
  ok(settlement.list().length === setBefore && !fs.existsSync(path.join(DATA, 'pingpong_imported.json')),
    '拒绝后零结算单、零幂等标记落盘（资金数据不被伪造）', settlement.list().length);
  const ppHttp = await request('POST', '/api/settlement/pingpong/import',
    { csv: pingpong.PINGPONG_TEMPLATE, fxRate: 7.2 }, T);
  ok(ppHttp.status === 400 && ppHttp.body.ok === false && ppHttp.body.code === 'EXAMPLE_TEMPLATE',
    'HTTP 导入演示流水返回 400 + EXAMPLE_TEMPLATE', ppHttp.status + ':' + ppHttp.body.code);
  const setListHttp = await request('GET', '/api/settlement/list', undefined, T);
  ok(setListHttp.body.settlements.length === setBefore,
    'HTTP 拒绝后结算单数量不变', setListHttp.body.settlements.length);
  const ppDry = await request('POST', '/api/settlement/pingpong/import',
    { csv: pingpong.PINGPONG_TEMPLATE, fxRate: 7.2, dryRun: true }, T);
  ok(ppDry.status === 200 && ppDry.body.dryRun === true && ppDry.body.exampleTemplate === true &&
    ppDry.body.verified === false && settlement.list().length === setBefore,
    'dryRun 预览仍可用，但显式标注为示例且零写入', JSON.stringify(ppDry.body).slice(0, 140));
  const ppReal = await request('POST', '/api/settlement/pingpong/import',
    { csv: REAL_PP_CSV, fxRate: 7.2 }, T);
  ok(ppReal.status === 200 && ppReal.body.ok === true && ppReal.body.imported === 1 &&
    ppReal.body.verified === false && ppReal.body.source === 'manual-csv-import',
    '真实对账单可导入，但如实标注人工导入·未核验', JSON.stringify(ppReal.body).slice(0, 180));
  const setRec = settlement.list().find(s => /TEST-STMT-A001/.test(s.note || ''));
  ok(!!setRec && /未与收款商接口核验/.test(setRec.note),
    '落盘结算单备注写明「未与收款商接口核验」，不冒充自动同步', setRec && setRec.note);
  ok(/演示流水/.test(VIEWS) && /直接导入会被拒绝/.test(VIEWS), '前端明确警示演示流水不可导入', 'views.js');

  // ============================================================
  section('D. 报关 submitted/released 只是本地人工标记');
  // ============================================================
  const cu = await request('POST', '/api/customs/add', {
    declareType: '清单核放', carrier: '4PX',
    domesticConsignor: '测试出口企业', domesticConsignorCode: '91360000TEST00001X', overseasConsignee: 'Test Buyer',
    tradeCountry: 'US', transportMode: '空运', tradeTerms: 'FOB', currency: 'USD', grossWeightKg: 1,
    packageCount: 1, packageType: '纸箱', invoiceNo: 'INV-003',
    items: [{ orderNo: 'E4', hsCode: '4202.92', nameCn: '羊毛手提包', nameEn: 'wool bag', qty: 1, unit: '件', weightKg: 0.6, amountUsd: 42, destCountry: 'US' }]
  }, T);
  const cid = cu.body && cu.body.batch && cu.body.batch.id;
  ok(!!cid, '真实创建报关批次', JSON.stringify(cu.body).slice(0, 130));
  const cuDisk0 = readJson('customs.json').find(b => b.id === cid);
  ok(cuDisk0.declarationSource === 'local-manual-state' && cuDisk0.officialReceipt === false &&
    cuDisk0.officialReceiptNo === null, '草稿落盘即带「人工标记 / 无官方回执」字段', JSON.stringify(cuDisk0).slice(0, 150));
  const sub = await request('POST', '/api/customs/submit', { id: cid }, T);
  ok(sub.status === 200 && sub.body.ok === true && sub.body.batch.status === 'submitted' &&
    sub.body.officialReceipt === false && sub.body.declarationSource === 'local-manual-state' &&
    /人工标记/.test(sub.body.note),
    '「提交」响应明确声明无官方申报回执', JSON.stringify(sub.body).slice(0, 200));
  const rel = await request('POST', '/api/customs/release', { id: cid }, T);
  ok(rel.status === 200 && rel.body.batch.status === 'released' && rel.body.officialReceipt === false &&
    rel.body.officialReceiptNo === null, '「放行」响应同样不声称取得官方放行回执', JSON.stringify(rel.body).slice(0, 180));
  const cuDisk1 = readJson('customs.json').find(b => b.id === cid);
  ok(cuDisk1.officialReceipt === false && /未取得官方/.test(cuDisk1.declarationNote),
    '磁盘批次保留人工标记（历史记录不会被误读成官方申报）');
  ok(/officialReceipt: false/.test(CUSTOMS_SRC) && /local-manual-state/.test(CUSTOMS_SRC),
    '后端源码显式固定人工状态语义');
  ok(/只有收到外部申报回执/.test(VIEWS) && /本地标记（非官方）/.test(VIEWS) &&
    /提交外部申报/.test(VIEWS) && /录入官方回执/.test(VIEWS) &&
    VIEWS.indexOf("'已申报'") < 0 && VIEWS.indexOf("'已放行'") < 0,
    '前端状态标签与醒目提示不冒充官方：仅官方回执才显示已申报/已放行，旧标记标为非官方', 'views.js');

  // ============================================================
  section('E. 「收入概览」不是银行流水');
  // ============================================================
  const cr = await request('POST', '/api/admin/users',
    { username: 'fake_probe_user', password: 'probe-pwd-123', displayName: '反假象探针' }, T);
  ok(cr.status === 200 && cr.body.ok === true, '真实创建一个付费用户', cr.status);
  const au = await request('POST', '/api/admin/authorize',
    { username: 'fake_probe_user', authorized: true, paymentAmount: 299, paymentMethod: '微信个人码', months: 12 }, T);
  ok(au.status === 200 && au.body.ok === true, '真实授权并手工登记金额', au.status);
  const rev = await request('GET', '/api/admin/revenue', undefined, T);
  ok(rev.body.source === 'manual-authorized-amount' && rev.body.verified === false &&
    /不是银行流水/.test(rev.body.note) && rev.body.totalRevenueCny === 299,
    '响应显式说明口径不是银行流水，金额确实来自手工登记', JSON.stringify(rev.body).slice(0, 240));
  ok(rev.body.unregisteredAmountUsers === 0 || Number.isFinite(rev.body.unregisteredAmountUsers),
    '未登记金额的用户数被如实统计');
  ok(/不是银行流水/.test(VIEWS) && /累计登记收款/.test(VIEWS) &&
    VIEWS.indexOf("kpi('累计收款'") < 0, '前端不再把手工登记金额叫「累计收款」', 'views.js');

  // ============================================================
  section('F. 轨迹更新是人工录入，不是承运商实时轨迹');
  // ============================================================
  const sh = await request('POST', '/api/logistics/add',
    { weightKg: 2.5, toCountry: 'US', destCountry: 'US', declaredValueUsd: 42, toName: 'Probe Buyer', orderNo: 'FAKE-PROBE-1' }, T);
  const sid = sh.body && sh.body.shipment && sh.body.shipment.id;
  ok(!!sid, '真实创建运单', JSON.stringify(sh.body).slice(0, 130));
  const tr = await request('POST', '/api/logistics/track',
    { id: sid, status: 'in_transit', location: '成都集运仓', note: '人工登记' }, T);
  ok(tr.status === 200 && tr.body.ok === true && tr.body.source === 'manual-status-update' &&
    tr.body.carrierApiSynced === false && /不是承运商实时轨迹/.test(tr.body.note),
    '响应明确声明未连接承运商轨迹接口', JSON.stringify(tr.body).slice(0, 200));
  const shDisk = readJson('logistics.json').find(s => s.id === sid);
  const lastEvt = shDisk.events[shDisk.events.length - 1];
  ok(shDisk.trackingSource === 'manual' && lastEvt.source === 'manual' && lastEvt.carrierApiSynced === false,
    '磁盘运单与事件都带人工来源标记', JSON.stringify(lastEvt).slice(0, 160));
  ok(/不是物流公司的实时轨迹/.test(VIEWS) && /没有传给物流公司/.test(VIEWS) &&
    VIEWS.indexOf("'轨迹已更新：'") < 0, '前端如实标注人工轨迹', 'views.js');

  // ============================================================
  section('G. 诚实边界未被破坏（反「修过头」）');
  // ============================================================
  const freight = fs.readFileSync(path.join(__dirname, 'freight-api.js'), 'utf8');
  const ppApi = fs.readFileSync(path.join(__dirname, 'pingpong-api.js'), 'utf8');
  ok(/NO_CREDENTIAL/.test(freight) && /NOT_IMPLEMENTED/.test(freight) &&
    /NO_CREDENTIAL/.test(ppApi) && /NOT_IMPLEMENTED/.test(ppApi),
    '外部接口骨架仍如实返回 NO_CREDENTIAL / NOT_IMPLEMENTED，没有被粉饰为已接通');
  ok(!!support.SCRIPTS.NO_CREDENTIAL && !!support.SCRIPTS.NOT_IMPLEMENTED,
    '两个诚实边界错误码仍有话术');

  server.close();
  console.log('\n反假象常驻回归：通过 ' + pass + ' / 失败 ' + fail);
  if (failures.length) { console.log('失败项：'); failures.forEach(f => console.log('  - ' + f)); }
  process.exit(fail ? 1 : 0);
}
main().catch(e => {
  console.error('测试异常：', e);
  try { server.close(); } catch (x) { /* ignore */ }
  process.exit(1);
});
