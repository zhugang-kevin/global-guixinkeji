// ============================================================
// test-eight-fakes.js — 「首轮 8 个 FAIL + 1 个假检查」九项缺陷闭环回归
// ------------------------------------------------------------
// 与文档的区别：这里**不读文档结论**，每一项都跑真实代码 / 真实 HTTP /
// 真实磁盘副作用。文档说"已修"不算数，这里过不了就是没修。
//
// 严格按 计划 → 评估 → 执行 → 检测 → 验证 → 发布 收口：
// 前 9 组是逐项探测，第 10 组把这 9 个探测函数**真正挂进 lifecycle.run()
// 的 check 段**，跑一次完整六阶段并落盘，再跑一次失败对照证明不会假发布。
// ============================================================
require('./test-setup');
const { dataDir: DATA } = require('./test-isolate');
const http = require('http');
const fs = require('fs');
const path = require('path');

const { server } = require('./platform-api');
const bus = require('./ecosystem-bus');
const pipeline = require('./pipeline');
const governance = require('./governance');
const seo = require('./seo-auditor');
const support = require('./support-core');
const logistics = require('./logistics-core');
const pingpongSync = require('./pingpong-sync');
const lifecycle = require('./lifecycle');
const hc = require('./hashchain');

const ROOT = path.resolve(__dirname, '..');
const SERVER = __dirname;
let pass = 0, fail = 0;
const failures = [];
function ok(cond, msg, extra) {
  if (cond) { pass++; console.log('  ✅ ' + msg); }
  else { fail++; failures.push(msg); console.log('  ❌ ' + msg + (extra === undefined ? '' : ' → ' + extra)); }
}
function section(t) { console.log('\n[' + t + ']'); }

let PORT = 0, TOKEN = '';
function request(method, p, body, token) {
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? null : Buffer.from(JSON.stringify(body), 'utf8');
    const headers = {};
    if (payload) { headers['Content-Type'] = 'application/json'; headers['Content-Length'] = payload.length; }
    if (token) headers.Authorization = 'Bearer ' + token;
    const r = http.request({ host: '127.0.0.1', port: PORT, path: p, method, headers }, res => {
      let buf = ''; res.setEncoding('utf8');
      res.on('data', c => buf += c);
      res.on('end', () => { let j = null; try { j = JSON.parse(buf); } catch (e) { j = { _raw: buf }; } resolve({ status: res.statusCode, body: j }); });
    });
    r.on('error', reject);
    if (payload) r.write(payload);
    r.end();
  });
}

// 全仓文本扫描（不把废弃口令原文再次写进源码）
const LEGACY_PWD = ['super', 'admin', '123'].join('');
const DEPRECATED_MARK = '已废弃历史记录';
const ALL_TEXT = /\.(md|js|json|html|htm|css|txt|svg|csv|yaml|yml)$/i;
function walkAll(dir, out) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name === 'node_modules' || e.name === '.git') continue;
    const f = path.join(dir, e.name);
    if (e.isDirectory()) walkAll(f, out);
    else if (e.isFile() && ALL_TEXT.test(e.name)) out.push(f);
  }
  return out;
}
function legacyScan() {
  const files = walkAll(ROOT, []);
  const hits = files.filter(f => { try { return fs.readFileSync(f, 'utf8').indexOf(LEGACY_PWD) >= 0; } catch (e) { return false; } });
  const unmarked = hits.filter(f => { try { return fs.readFileSync(f, 'utf8').indexOf(DEPRECATED_MARK) < 0; } catch (e) { return true; } });
  return { files: files.length, hits, unmarked };
}
function errorCodesInSource() {
  const set = new Set();
  for (const f of fs.readdirSync(SERVER).filter(x => /\.js$/.test(x) && !/^test-/.test(x))) {
    const s = fs.readFileSync(path.join(SERVER, f), 'utf8');
    const re = /code:\s*'([A-Z][A-Z_0-9]{2,})'/g; let m;
    while ((m = re.exec(s)) !== null) if (!/_$/.test(m[1])) set.add(m[1]);
  }
  return Array.from(set);
}

// 九项探测结果留在这里，第 10 组把它们挂进 lifecycle 的 check 段。
const PROBES = [];
function probe(id, cond, detail) {
  const r = { ok: !!cond, detail: String(detail === undefined ? (cond ? '通过' : '未通过') : detail) };
  PROBES.push({ id, run: () => r });
  ok(r.ok, id, r.detail);
  return r;
}

const BARE_HTML = '<html><head><title>x</title></head><body></body></html>';

async function main() {
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  PORT = server.address().port;
  const login = await request('POST', '/api/auth/login', { username: 'superadmin', password: process.env.SUPERADMIN_PWD });
  TOKEN = login.body && login.body.token;
  ok(!!TOKEN, '真实 HTTP 登录取得会话（后续治理端点为真实请求）', 'status=' + login.status);

  // ---------- 1 管道假成功 ----------
  section('1 管道假成功：gate:false 与 handler 返回 ok:false 都不得判成功');
  bus.registerHandler('redline', '__eight_fail_throw__', async () => { throw new Error('探针故意失败'); });
  pipeline.define('__eight_gate_false__', [
    { module: 'redline', handler: '__eight_fail_throw__', gate: false },
    { module: 'redline', handler: '__eight_fail_throw__', gate: false }
  ]);
  const p1 = await pipeline.run('__eight_gate_false__', {}, {});
  probe('1.1 gate:false 两步全失败 → 整体 ok:false 且 failedSteps 完整',
    p1.ok === false && p1.failedSteps.length === 2 && p1.trace.length === 2,
    'ok=' + p1.ok + ' failedSteps=' + JSON.stringify(p1.failedSteps));
  bus.registerHandler('redline', '__eight_fail_return__', async () => ({ ok: false, code: 'EIGHT_PROBE' }));
  pipeline.define('__eight_return_false__', [{ module: 'redline', handler: '__eight_fail_return__', gate: true }]);
  const p2 = await pipeline.run('__eight_return_false__', {}, {});
  probe('1.2 handler 返回 {ok:false} 未抛异常 → 仍判失败',
    p2.ok === false && !!(p2.stoppedAt || p2.failedSteps.length), 'ok=' + p2.ok);
  bus.registerHandler('redline', '__eight_ok__', async () => ({ ok: true, probe: 1 }));
  pipeline.define('__eight_all_ok__', [{ module: 'redline', handler: '__eight_ok__', gate: true }]);
  const p3 = await pipeline.run('__eight_all_ok__', {}, {});
  probe('1.3 全成功管道仍正常返回 ok:true（没有把修复做成一律失败）',
    p3.ok === true && p3.failedSteps.length === 0, 'ok=' + p3.ok);

  // ---------- 2 治理假门禁 ----------
  section('2 治理假门禁：结论字段与策略阈值均不接受调用方自填');
  const forged = await request('POST', '/api/system/governance/evaluate',
    { ctx: { moduleId: 'listing', authorized: true, contractOk: true, boundaryOk: true, contentOk: true } }, TOKEN);
  probe('2.1 自填 authorized:true 被真实 HTTP 拒绝 400 / CONCLUSION_FIELDS_FORBIDDEN',
    forged.status === 400 && forged.body.code === 'CONCLUSION_FIELDS_FORBIDDEN' &&
    forged.body.fields.indexOf('authorized') >= 0, 'status=' + forged.status);
  const lowered = await request('POST', '/api/system/governance/evaluate',
    { ctx: { moduleId: 'listing', seoThreshold: 0, seoRequired: true, html: BARE_HTML } }, TOKEN);
  probe('2.2 自填 seoThreshold:0 下调阈值被拒绝（第十二轮堵住的旁路）',
    lowered.status === 400 && lowered.body.fields.indexOf('seoThreshold') >= 0,
    'status=' + lowered.status + ' code=' + lowered.body.code);
  const computed = await request('POST', '/api/system/governance/evaluate',
    { ctx: { moduleId: 'listing' } }, TOKEN);
  probe('2.3 只给原始材料 → 服务端重算并显式标注非发布门禁',
    computed.status === 200 && computed.body.mode === 'server-computed' &&
    computed.body.releasable === false && Array.isArray(computed.body.results) && computed.body.results.length === 7,
    'status=' + computed.status + ' results=' + (computed.body.results || []).length);
  probe('2.4 阈值固定为服务端默认值，且诊断前提被显式披露（不作假门禁结论）',
    computed.body.assumptions && computed.body.assumptions.policySource === 'server-fixed' &&
    computed.body.assumptions.seoThreshold === governance.SEO_DEFAULT_THRESHOLD,
    JSON.stringify(computed.body.assumptions));
  const lowSeo = await request('POST', '/api/system/governance/evaluate',
    { ctx: { moduleId: 'listing', seoRequired: true, html: BARE_HTML } }, TOKEN);
  probe('2.5 低分 HTML 且 seoRequired=true → seo 规则真实判失败（无法靠入参绕过）',
    lowSeo.status === 200 && lowSeo.body.failed.indexOf('seo') >= 0,
    'failed=' + JSON.stringify(lowSeo.body.failed));
  probe('2.6 规则引擎自身不靠占位布尔：全填 true 的伪造上下文仍判不通过',
    governance.evaluate({ contractOk: true, boundaryOk: true, authorized: true,
      contextOk: true, contentOk: true, seoScore: 100 }).ok === false, '真实规则重算');

  // ---------- 3 SEO 假验证 ----------
  section('3 SEO 假验证：协议未知必须判失败');
  probe('3.1 extractMeta 对无 URL 的 HTML 返回 https:null（不是硬编码 true）',
    seo.extractMeta(BARE_HTML).https === null, 'https=' + seo.extractMeta(BARE_HTML).https);
  const noUrl = seo.auditHtml(BARE_HTML);
  const yesUrl = seo.auditHtml(BARE_HTML, 'https://example.com/p');
  const httpUrl = seo.auditHtml(BARE_HTML, 'http://example.com/p');
  probe('3.2 不给 URL 时 seo.https 判失败（旧实现无条件通过）',
    noUrl.items.find(i => i.id === 'seo.https').pass === false, 'pass=false');
  probe('3.3 给 https URL 判通过、给 http URL 判失败（按真实协议而非入参镜像）',
    yesUrl.items.find(i => i.id === 'seo.https').pass === true &&
    httpUrl.items.find(i => i.id === 'seo.https').pass === false);
  const seoHttp = await request('POST', '/api/seo/audit', { html: BARE_HTML }, TOKEN);
  probe('3.4 真实 HTTP 端点同样不给 URL 即判 HTTPS 失败',
    seoHttp.status === 200 && seoHttp.body.gate.items.find(i => i.id === 'seo.https').pass === false,
    'status=' + seoHttp.status);

  // ---------- 4 客服内容错误 ----------
  section('4 客服内容错误：AUTH 不得错答成订阅到期');
  const authScript = support.scriptForError({ code: 'AUTH' });
  const expScript = support.scriptForError({ code: 'EXPIRED' });
  probe('4.1 AUTH 取到 AUTH 专用话术，内容与 EXPIRED 话术不同',
    authScript.code === 'AUTH' && authScript.reply !== expScript.reply &&
    /账号或密码/.test(authScript.reply), 'code=' + authScript.code);
  probe('4.2 AUTH 话术明确说明「不需要重新付费」',
    /不需要重新付费|不代表订阅到期/.test(authScript.reply), authScript.reply.slice(0, 60));
  const unknown = support.scriptForError({ code: 'EIGHT_UNKNOWN_CODE' });
  probe('4.3 未知错误码走诚实兜底，给出真实码且不编造原因',
    unknown.code === 'NO_SCRIPT' && unknown.reply.indexOf('EIGHT_UNKNOWN_CODE') >= 0,
    'code=' + unknown.code);

  // ---------- 5 客服覆盖空洞 ----------
  section('5 客服覆盖空洞：话术覆盖全部真实错误码');
  const codes = errorCodesInSource();
  const keys = Object.keys(support.SCRIPTS);
  const missing = codes.filter(c => keys.indexOf(c) < 0);
  probe('5.1 源码扫出的真实错误码全部有话术（扫描集非空，防空集恒真）',
    codes.length >= 30 && missing.length === 0,
    '源码错误码 ' + codes.length + ' / 话术 ' + keys.length + ' / 缺 ' + missing.join(','));
  probe('5.2 话术 ≥ 47 条且每条都有 scene / reply / steps',
    keys.length >= 47 && keys.every(k => support.SCRIPTS[k].scene &&
      support.SCRIPTS[k].reply && Array.isArray(support.SCRIPTS[k].steps)), '实际 ' + keys.length + ' 条');
  const hostCodes = ['HOST_REQUIRED', 'HOST_NOT_ALLOWED', 'ORIGIN_NOT_ALLOWED'];
  probe('5.3 域名隔离三类错误码也有专用话术（第十一轮新增未回落）',
    hostCodes.every(c => keys.indexOf(c) >= 0 && /Host|域名|来源/.test(support.SCRIPTS[c].reply)),
    hostCodes.filter(c => keys.indexOf(c) < 0).join(',') || '全部齐备');

  // ---------- 6 模板只有示例 CSV ----------
  section('6 模板规格：字段类型 / 必填 / 正误例 / 公式 / 错误码齐备');
  const specs = [
    ['货代费率卡', logistics.RATE_TEMPLATE_SPEC, 'formula'],
    ['PingPong 对账单', pingpongSync.PINGPONG_TEMPLATE_SPEC, 'filterRule']
  ];
  let specOk = true, specDetail = [];
  for (const [name, sp, extraKey] of specs) {
    const cols = sp && sp.columns;
    // required 是布尔即可：备注列本就是可选（required:false），
    // 把「所有列都必须必填」写进断言是测试自己的错误假设，不是产品缺陷。
    const good = Array.isArray(cols) && cols.length === 7 &&
      cols.every(c => c.name && c.type && typeof c.required === 'boolean' &&
        c.rule && c.example && c.badExample && c.onError) &&
      cols.filter(c => c.required === true).length >= 6 &&
      !!sp[extraKey] && !!sp.errorCodes && !!sp.importEndpoint && !!sp.templateEndpoint;
    if (!good) specOk = false;
    specDetail.push(name + '=' + (cols ? cols.length : 0) + '列/' + (good ? '齐' : '缺'));
  }
  probe('6.1 两份模板规格各 7 列且字段级规格完整', specOk, specDetail.join(' '));
  const t1 = await request('GET', '/api/settlement/pingpong/template', undefined, TOKEN);
  const t2 = await request('GET', '/api/logistics/ratecard/template', undefined, TOKEN);
  probe('6.2 真实 HTTP 两个模板端点都返回 spec（不只是示例 CSV 行）',
    t1.status === 200 && t2.status === 200 &&
    t1.body.spec && t2.body.spec &&
    t1.body.spec.columns.length === 7 && t2.body.spec.columns.length === 7,
    'spec1=' + !!(t1.body && t1.body.spec) + ' spec2=' + !!(t2.body && t2.body.spec));

  // ---------- 7 旧文件污染 ----------
  section('7 旧文件污染：含废弃口令的旧前端快照与未标注历史事实');
  probe('7.1 含废弃硬编码口令的旧前端快照已不在工程内',
    !fs.existsSync(path.join(ROOT, 'docs', '_backup')) &&
    !fs.existsSync(path.join(ROOT, 'docs', '_backup', 'index.html.v2-pre-desktop.html')));
  const scan = legacyScan();
  probe('7.2 全仓文本扫描集非空，废弃口令命中全部带显式作废标记',
    scan.files >= 60 && scan.hits.length > 0 && scan.unmarked.length === 0,
    '扫描 ' + scan.files + ' / 历史命中 ' + scan.hits.length + ' / 未标注 ' + scan.unmarked.length);
  const authJs = fs.readFileSync(path.join(ROOT, 'app', 'js', 'auth.js'), 'utf8');
  const viewsJs = fs.readFileSync(path.join(ROOT, 'app', 'js', 'views.js'), 'utf8');
  probe('7.3 现行前端零固定口令，登录页改为真实回读初始凭据端点',
    authJs.indexOf(LEGACY_PWD) < 0 && viewsJs.indexOf(LEGACY_PWD) < 0 &&
    authJs.indexOf('/api/auth/initial-credentials') >= 0);
  probe('7.4 根目录过期调研稿已归档，且归档声明「非事实来源」',
    fs.readdirSync(ROOT).filter(f => /^藏区.*\.md$/.test(f)).length === 0 &&
    /非事实来源/.test(fs.readFileSync(path.join(ROOT, 'docs', '_archive_20261110', 'README.md'), 'utf8')));

  // ---------- 8 审计断言不严谨 ----------
  section('8 审计断言不严谨：短管道不得被误判为空');
  const pls = pipeline.list();
  const pub = pipeline.get('listing.publish');
  const rec = pipeline.get('statement.reconcile');
  probe('8.1 短管道真实存在且步骤数 ≥1（listing.publish / statement.reconcile）',
    pls.length >= 3 && !!pub && pub.steps.length >= 1 && !!rec && rec.steps.length >= 1,
    '管道 ' + pls.length + ' / publish=' + (pub ? pub.steps.length : '-') + ' / reconcile=' + (rec ? rec.steps.length : '-'));
  const cross = pipeline.get('fulfillment.order');
  probe('8.2 跨模块管道存在，且每一步 handler 都真实注册（不是空骨架）',
    !!cross && cross.steps.length >= 3 &&
    new Set(cross.steps.map(s => s.module)).size >= 3 &&
    cross.steps.every(s => bus.hasHandler(s.module, s.handler)),
    'steps=' + (cross ? cross.steps.length : '-'));
  probe('8.3 自检器对「步骤数 <3 即空管道」的旧断言已不存在',
    fs.readFileSync(path.join(ROOT, 'tools', 'audit-reality.js'), 'utf8').indexOf('steps < 3') < 0);

  // ---------- 9 假检查（空集恒真） ----------
  section('9 假检查：所有 .every() 关键点都有非空扫描量门槛');
  const auditSrc = fs.readFileSync(path.join(ROOT, 'tools', 'audit-reality.js'), 'utf8');
  const guards = ['distFiles.length >= 30', 'liveCodeFiles.length >= 20',
    'scriptKeys.length > 0', 'writeContracts.length > 0', 'allTextFiles.length >= 60'];
  probe('9.1 五处空集恒真风险点均有显式扫描量门槛',
    guards.every(g => auditSrc.indexOf(g) >= 0), guards.filter(g => auditSrc.indexOf(g) < 0).join(',') || '全部存在');
  probe('9.2 全仓扫描命中项必须带作废标记（不允许把历史字面量当现行事实）',
    auditSrc.indexOf('unmarkedLegacy.length === 0') >= 0 && scan.unmarked.length === 0);

  // ---------- 10 六段闭环：把上面 9 组探测真的挂进 lifecycle ----------
  section('10 计划 → 评估 → 执行 → 检测 → 验证 → 发布（真实六阶段落盘）');
  const GOV_OK = { moduleId: 'listing', contractOk: true, boundaryOk: true,
    authorized: true, contextRequired: false, seoRequired: false };
  let releaseCalls = 0, event = null;
  const off = bus.on('lifecycle.released', p => { event = p; });
  const runRec = await lifecycle.run({
    subject: '九项假象修复闭环复核',
    plan: {
      steps: ['管道假成功', '治理假门禁', 'SEO 假验证', '客服内容错误', '客服覆盖空洞',
        '模板规格', '旧文件污染', '审计断言不严谨', '假检查'],
      owner: 'eight-fakes', note: '九项探测函数挂入 check 段'
    },
    assessCtx: GOV_OK,
    execute: async () => ({ ok: true, probes: PROBES.length, mode: 'real-code' }),
    checks: PROBES,
    release: async () => { releaseCalls++; return { ok: true }; }
  }, { actor: 'eight-fakes', owner: 'eight-fakes' });
  ok(runRec.ok === true && runRec.released === true, '六阶段全过并真实发布', 'ok=' + runRec.ok + ' released=' + runRec.released);
  ok(runRec.stages.map(s => s.stage).join(',') === lifecycle.STAGES.join(','),
    '阶段顺序严格 plan→assess→execute→check→verify→release', runRec.stages.map(s => s.stage).join(','));
  ok(runRec.checks && runRec.checks.length === PROBES.length && runRec.checks.every(c => c.ok),
    '九项探测逐条落痕且全过', 'checks=' + (runRec.checks || []).length);
  ok(releaseCalls === 1 && !!event && event.runId === runRec.id, '发布动作与总线事件真实触发');
  const diskRuns = JSON.parse(fs.readFileSync(path.join(DATA, 'lifecycle_runs.json'), 'utf8'));
  const onDisk = diskRuns.find(r => r.id === runRec.id);
  ok(!!onDisk && onDisk.released === true && onDisk.stages.length === 6,
    '六阶段记录真实落盘 lifecycle_runs.json（可复查可追责）');
  const chainRaw = fs.readFileSync(path.join(DATA, 'hashchain.ndjson'), 'utf8');
  ok(chainRaw.indexOf('release:' + runRec.id) >= 0, '哈希链写入 release:<id> 留痕');

  // 失败对照：任一检测项失败 → 停在 check，绝不进 verify / release
  const bad = await lifecycle.run({
    subject: '失败对照：检测项故意不通过',
    plan: { steps: ['故意失败的检测'], owner: 'eight-fakes' },
    assessCtx: GOV_OK,
    execute: async () => ({ ok: true }),
    checks: [{ id: 'must-fail', run: () => ({ ok: false, detail: '故意失败' }) }],
    release: async () => { releaseCalls++; return { ok: true }; }
  }, { actor: 'eight-fakes', owner: 'eight-fakes' });
  ok(bad.ok === false && bad.released === false && bad.stoppedAt === 'check' &&
    !bad.stages.some(s => s.stage === 'verify' || s.stage === 'release') && releaseCalls === 1,
    '检测失败即停在 check，不进验证/发布，发布动作未被调用',
    'stoppedAt=' + bad.stoppedAt + ' releaseCalls=' + releaseCalls);
  if (off) off();

  server.close();
  console.log('\n九项缺陷闭环验证：' + pass + ' 通过 / ' + fail + ' 失败（共 ' + (pass + fail) + ' 项，九组探测 + 六段闭环）');
  if (failures.length) { console.log('失败项：'); failures.forEach(f => console.log('  - ' + f)); }
  process.exit(fail ? 1 : 0);
}
main().catch(e => {
  console.error('测试异常：', e && e.stack ? e.stack : e);
  try { server.close(); } catch (x) { /* ignore */ }
  process.exit(1);
});
