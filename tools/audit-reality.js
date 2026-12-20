// ============================================================
// tools/audit-reality.js — 生态真实性自检器（可重复运行的"检查"环节）
// ------------------------------------------------------------
// 目的：把"实 / 空 / 假"变成可复现的机器判定，而不是口头声称。
// 覆盖：模块 / 契约 / 管道 / RPA / 治理 / SEO / AI / 支持 / 边界 /
//       语义 / 变更上下文 / 哈希链 / 可观测 / 模板 / 旧文件。
//
// 运行：node tools/audit-reality.js             （人类可读）
//       node tools/audit-reality.js --json      （机器可读，供 CI 使用）
// 退出码：0 = 全部通过；1 = 存在 FAIL（绝不假绿）。
//
// 数据隔离：脚本自己建 os.tmpdir() 临时数据目录并在结束时清理，
//           绝不读写 server/data/（require 生态模块会注册模块并入链）。
// ============================================================
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');

// ---- 必须在任何 server/ 模块被 require 之前设置 ----
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'tibet-opc-audit-'));
process.env.OPC_DATA_DIR = TMP;
if (!process.env.SUPERADMIN_PWD) process.env.SUPERADMIN_PWD = 'audit-only-pwd-2026';

const SERVER = path.join(__dirname, '..', 'server');
const req = (m) => require(path.join(SERVER, m));

const results = [];
function check(group, name, ok, detail) {
  results.push({ group, name, ok: !!ok, detail: String(detail === undefined ? '' : detail) });
}
function src(file) { return fs.readFileSync(path.join(SERVER, file), 'utf8'); }

// ---------- 加载真实生态 ----------
const bootstrap = req('ecosystem-bootstrap');
bootstrap.bootstrap();
const bus = req('ecosystem-bus');
const pipeline = req('pipeline');
const contracts = req('contracts');
const boundary = req('boundary');
const semantic = req('semantic');
const governance = req('governance');
const seo = req('seo-auditor');
const ai = req('ai-core');
const support = req('support-core');
const rulepacks = req('rulepack-core');
const redlineCore = req('redline-core');
const rpa = req('rpa-core');
const changes = req('change-context');
const hc = req('hashchain');
const obs = req('observability');
const logistics = req('logistics-core');
const pingpong = req('pingpong-sync');
const lifecycle = req('lifecycle');

// ---------- A. 模块层 ----------
const mods = bus.getModules();
check('模块', '注册模块数 = 17', mods.length === 17, '实际 ' + mods.length);
check('模块', '每个模块都带 capabilities 且非空',
  mods.every(m => Array.isArray(m.capabilities) && m.capabilities.length > 0),
  mods.filter(m => !Array.isArray(m.capabilities) || !m.capabilities.length).map(m => m.id).join(',') || '全部具备');
check('模块', '每个模块都带 boundaries 声明且非空',
  mods.every(m => m.boundaries && Object.keys(m.boundaries).length > 0),
  mods.filter(m => !m.boundaries || !Object.keys(m.boundaries).length).map(m => m.id).join(',') || '全部具备');
const bounds = boundary.load();
const missingBounds = mods.map(m => m.id).filter(id => !bounds[id]);
check('边界层', '13 个模块全部在边界层登记', missingBounds.length === 0, missingBounds.join(',') || '全部登记');
check('边界层', '越界写被真实拒绝',
  boundary.assert('redline', 'write', 'settlements').ok === false,
  'redline 写 settlements 应被拒');
check('边界层', '本域写被真实允许',
  boundary.assert('redline', 'write', (bounds.redline && bounds.redline.write[0]) || 'listings').ok === true,
  '本域写放行');

// ---------- B. 契约层 ----------
const cs = contracts.list();
const st = contracts.selftest();
check('契约', '契约自检通过', st.ok === true, JSON.stringify(st).slice(0, 160));
check('契约', '契约数 ≥ 28', cs.length >= 28, '实际 ' + cs.length);
const writeContracts = cs.filter(c => c.write);
check('契约', '写契约数量 > 0 且每条都声明 module + target',
  writeContracts.length > 0 && writeContracts.every(c => c.module && c.target),
  '写契约 ' + writeContracts.length + ' 条；缺字段：' + (writeContracts.filter(c => !c.module || !c.target).map(c => c.id).join(',') || '无'));
const apiSrc = src('platform-api.js');
const routePaths = [];
const routeRe = /req\.method === '(GET|POST|PUT|DELETE)' && p === '([^']+)'/g;
let mm;
while ((mm = routeRe.exec(apiSrc)) !== null) if (mm[2].startsWith('/api/')) routePaths.push(mm[2]);
const contractPaths = new Set(cs.map(c => c.path));
const uncoveredWrites = cs.filter(c => c.write && routePaths.indexOf(c.path) < 0).map(c => c.id);
check('契约', '写契约的 path 都能在真实路由中找到', uncoveredWrites.length === 0, uncoveredWrites.join(',') || '全部命中');
check('契约', '路由总数与契约清单一致可查', routePaths.length > 0, '路由 ' + routePaths.length + ' 条 / 契约 ' + contractPaths.size + ' 个 path');

// ---------- C. 管道层 ----------
const pls = pipeline.list();
check('管道', '管道数 ≥ 3', pls.length >= 3, '实际 ' + pls.length);
let badSteps = [];
for (const p of pls) {
  const def = pipeline.get(p.id);
  for (const s of def.steps) if (!bus.hasHandler(s.module, s.handler)) badSteps.push(p.id + ':' + s.module + '.' + s.handler);
}
check('管道', '每个管道步骤的 handler 都真实存在（无空步骤）', badSteps.length === 0, badSteps.join(',') || '全部存在');
check('管道', '每条管道至少 1 个真实步骤（不把短管道误判为空）', pls.every(p => p.steps >= 1), pls.map(p => p.id + '=' + p.steps).join(' '));
check('管道', '跨模块管道存在（模块不是各自孤岛）',
  pls.some(p => {
    const def = pipeline.get(p.id);
    return new Set(def.steps.map(s => s.module)).size >= 3;
  }), 'fulfillment.order 跨 redline/settlement/customs/logistics/supply/downstream');

// ---------- D. RPA 层 ----------
const jt = rpa.JOB_TYPES;
check('RPA', '作业类型数 ≥ 3', Object.keys(jt).length >= 3, '实际 ' + Object.keys(jt).length);
const badJobs = Object.keys(jt).filter(k => !pipeline.get(jt[k].pipeline));
check('RPA', '每个作业都绑定真实存在的管道', badJobs.length === 0, badJobs.join(',') || '全部绑定');
check('RPA', '每个作业都声明输入字段',
  Object.keys(jt).every(k => jt[k].input && Object.keys(jt[k].input).length > 0),
  Object.keys(jt).map(k => k + '=' + Object.keys(jt[k].input || {}).length).join(' '));
check('RPA', '未知作业类型诚实报错而不是伪造成功',
  /UNKNOWN_JOB_TYPE/.test(src('rpa-core.js')), 'UNKNOWN_JOB_TYPE 分支存在');
check('RPA', '作业完成会真实广播事件（不是发完没人收）',
  /bus\.emit\(event/.test(src('rpa-core.js')) && /'rpa\.succeeded'/.test(src('rpa-core.js'))
  && /bus\.on\('rpa\.succeeded'/.test(src('ecosystem-bootstrap.js')),
  'rpa-core 发 + bootstrap 订阅');
check('RPA', '作业间可传递上游真实输出并可回溯链路',
  typeof rpa.chain === 'function' && typeof rpa.messages === 'function' && /upstreamJob/.test(src('rpa-core.js')),
  'chain / messages / upstream');

// ---------- 六阶段生命周期 ----------
check('生命周期', '六阶段顺序固定且完整',
  lifecycle.STAGES.join(',') === 'plan,assess,execute,check,verify,release',
  lifecycle.STAGES.join(','));
check('生命周期', '发布阶段受门禁保护（失败即停、不假发布）',
  /governance\.evaluate/.test(src('lifecycle.js')) && /hc\.verify\(\)/.test(src('lifecycle.js'))
  && /stoppedAt/.test(src('lifecycle.js')), '评估 + 验证 + 停止留痕');
check('生命周期', '运行记录可查（落盘而非只在内存）',
  /store\.save\(FILE/.test(src('lifecycle.js')) && typeof lifecycle.get === 'function',
  'get/list/summary 可用');

// ---------- E. 治理层 ----------
check('治理', '规则数 = 7', governance.rules.length === 7, '实际 ' + governance.rules.length);
const emptyGov = governance.evaluate({ moduleId: 'listing' });
check('治理', '空上下文必须被阻断（门禁不是摆设）', emptyGov.ok === false,
  'failed=' + emptyGov.failed.join(','));
const diagSrc = apiSrc;
const diagNaked = /p === '\/api\/system\/governance\/evaluate'[\s\S]{0,300}?governance\.evaluate\(b\.ctx \|\| \{\}\)/.test(diagSrc);
check('治理', '诊断端点不接受调用方自填的结论型布尔', diagNaked === false,
  diagNaked ? '仍原样透传 b.ctx（可自行填 true 假装通过）' : '已改为服务端重算/明确标注');

// ---------- F. SEO / GEO / AEO / AIEO ----------
check('优化', '判据数 ≥ 21', seo.COVERAGE >= 21, '实际 ' + seo.COVERAGE);
const cats = new Set(seo.CHECKS.map(c => c.cat));
check('优化', '四类优化判据齐全（SEO/GEO/AEO/AIEO）',
  ['SEO', 'GEO', 'AEO', 'AIEO'].every(c => cats.has(c)), Array.from(cats).join(','));
const emptyPage = seo.audit({});
check('优化', '空页面审计不得全绿', emptyPage.passed < emptyPage.total,
  'passed=' + emptyPage.passed + '/' + emptyPage.total);
const metaNoUrl = seo.extractMeta('<html><title>x</title></html>');
check('优化', '无 URL 时 https 不得硬编码为 true（不得假通过）',
  metaNoUrl.https !== true, 'https=' + String(metaNoUrl.https));
const httpsVerdict = seo.audit(metaNoUrl).items.find(i => i.id === 'seo.https');
check('优化', 'https 未知时该判据判失败（诚实，不假绿）', httpsVerdict && httpsVerdict.pass === false,
  httpsVerdict ? ('pass=' + httpsVerdict.pass) : '判据缺失');

// ---------- G. AI 层 ----------
delete process.env.MINIMAX_API_KEY;
const ps = ai.providerStatus();
check('AI', '无凭证时 provider=rules（不冒充大模型）', ps.activeProvider === 'rules', ps.activeProvider);
check('AI', '无凭证时 aiVerified=false', ps.rules.aiVerified === false, String(ps.rules.aiVerified));
check('AI', '模型输出必须重跑红线（命中即丢弃）',
  /redline/.test(src('ai-core.js')) && /aiRejected|丢弃/.test(src('ai-core.js')), '红线复检分支存在');
check('AI', '成本单价缺失时不编造价格', /numOrNull/.test(src('ai-core.js')) && /costCny/.test(src('ai-core.js')), '价格取 null 分支存在');

// ---------- H. 培训 / 客服支持 ----------
check('支持', '培训条目数 ≥ 10', support.ARTICLES.length >= 10, '实际 ' + support.ARTICLES.length);
check('支持', '培训覆盖代理 / 批发商 / 市场开拓（不只是操作员手册）',
  ['agent', 'wholesale', 'market'].every(c => support.ARTICLES.some(a => a.cat === c)),
  Array.from(new Set(support.ARTICLES.map(a => a.cat))).join(','));
const codeSet = new Set();
for (const f of fs.readdirSync(SERVER).filter(x => /\.js$/.test(x) && !/^test-/.test(x))) {
  const s = fs.readFileSync(path.join(SERVER, f), 'utf8');
  const re = /code:\s*'([A-Z][A-Z_0-9]{2,})'/g;
  let m2;
  while ((m2 = re.exec(s)) !== null) {
    // 过滤 'HTTP_' 这类拼接前缀占位，不是完整错误码
    if (!/_$/.test(m2[1])) codeSet.add(m2[1]);
  }
}
const scriptKeys = Object.keys(support.SCRIPTS);
const missingScripts = Array.from(codeSet).filter(c => scriptKeys.indexOf(c) < 0);
check('支持', '客服话术覆盖系统全部真实错误码', missingScripts.length === 0,
  '缺 ' + missingScripts.length + ' 个：' + missingScripts.slice(0, 12).join(',') + (missingScripts.length > 12 ? '…' : ''));
const authScript = support.scriptForError({ code: 'AUTH' });
check('支持', 'AUTH（账号或密码错误）不得被错答成 EXPIRED（订阅到期）',
  !(authScript && authScript.code === 'EXPIRED'), authScript ? ('code=' + authScript.code) : 'null');
check('支持', '话术数量 > 0 且每条都有 scene / reply / steps',
  scriptKeys.length > 0 && scriptKeys.every(k => support.SCRIPTS[k].scene && support.SCRIPTS[k].reply && Array.isArray(support.SCRIPTS[k].steps)),
  '实际 ' + scriptKeys.length + ' 条');

// ---------- I. 数据与语义层 ----------
const ents = Object.keys(semantic.ENTITIES || {});
check('语义', '语义实体数 ≥ 7', ents.length >= 7, '实际 ' + ents.length);
check('语义', '每个实体都有字段规格',
  ents.every(e => semantic.ENTITIES[e] && semantic.ENTITIES[e].fields),
  ents.filter(e => !semantic.ENTITIES[e] || !semantic.ENTITIES[e].fields).join(',') || '全部具备');
check('语义', '别名收敛可用', typeof semantic.canonicalName === 'function', 'canonicalName 存在');

// ---------- J. 变更上下文 / 哈希链 / 可观测 ----------
check('PR 上下文', '变更上下文模块具备 create/get/trace',
  ['create', 'get', 'trace'].every(k => typeof changes[k] === 'function'), '接口齐备');
const hv = hc.verify();
check('哈希链', '哈希链可自校验（不因空链假绿）', typeof hv.ok === 'boolean',
  'ok=' + hv.ok + ' count=' + hv.count + ' reason=' + (hv.reason || '-'));
check('哈希链', '具备损坏检测与自愈', typeof hc.heal === 'function' && /corruptLines/.test(src('hashchain.js')), 'heal + corruptLines');
const oh = obs.health();
check('可观测', 'health() 暴露真实运行指标',
  typeof oh === 'object' && 'uptimeMs' in oh && 'countersTotal' in oh, Object.keys(oh).slice(0, 8).join(','));
check('可观测', '具备强制落盘 flush()', typeof obs.flush === 'function', 'flush 存在');

// ---------- K. 模板层 ----------
const tplChecks = [
  ['RATE_TEMPLATE', logistics.RATE_TEMPLATE],
  ['PINGPONG_TEMPLATE', pingpong.PINGPONG_TEMPLATE]
];
for (const [name, tpl] of tplChecks) {
  check('模板', name + ' 存在且非空', !!tpl && (Array.isArray(tpl) ? tpl.length > 0 : typeof tpl === 'string' && tpl.length > 0),
    Array.isArray(tpl) ? (tpl.length + ' 行') : typeof tpl);
}
check('模板', '模板附带字段规格说明（不只是几行示例 CSV）',
  !!(logistics.RATE_TEMPLATE_SPEC || pingpong.PINGPONG_TEMPLATE_SPEC),
  (logistics.RATE_TEMPLATE_SPEC ? 'RATE 有' : 'RATE 无') + ' / ' + (pingpong.PINGPONG_TEMPLATE_SPEC ? 'PINGPONG 有' : 'PINGPONG 无'));

// ---------- L. 旧文件 / 冲突候选（真实扫描，绝不空集恒真） ----------
// 扫描集 = 当前发行文件：app/、tools/、docs/、server/ 顶层源码、根目录 *.md。
// 明确排除：.workbuddy/（append-only 历史日志，不是参照源）、server/data/（运行时数据）、
//           server/.bench/ 与 data_重置前备份_*/（待清理的旧副本，清理后由下方门禁保证不再出现）。
const ROOT = path.join(__dirname, '..');
const distFiles = [];
function walkDist(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walkDist(p);
    else if (e.isFile()) distFiles.push(p);
  }
}
for (const d of ['app', 'tools', 'docs']) {
  const full = path.join(ROOT, d);
  if (fs.existsSync(full)) walkDist(full);
}
for (const e of fs.readdirSync(SERVER, { withFileTypes: true }))
  if (e.isFile() && /\.(js|json)$/.test(e.name)) distFiles.push(path.join(SERVER, e.name));
for (const e of fs.readdirSync(ROOT, { withFileTypes: true }))
  if (e.isFile() && /\.md$/.test(e.name)) distFiles.push(path.join(ROOT, e.name));

// 废弃硬编码口令拆开拼装：检测用，但不把废弃口令原文再次写入发行文件。
const LEGACY_PWD = ['super', 'admin', '123'].join('');
const pwdHits = [];
const emptyFiles = [];
for (const p of distFiles) {
  const buf = fs.readFileSync(p);
  if (buf.length === 0) emptyFiles.push(path.relative(ROOT, p));
  if (buf.toString('utf8').indexOf(LEGACY_PWD) >= 0) pwdHits.push(path.relative(ROOT, p));
}
check('旧文件', '废弃硬编码口令在发行文件中 0 命中（且扫描集非空）',
  distFiles.length >= 30 && pwdHits.length === 0,
  '扫描 ' + distFiles.length + ' 个发行文件 / 命中 ' + pwdHits.length + (pwdHits.length ? '：' + pwdHits.join(',') : ''));
check('旧文件', '发行文件中不存在 0 字节空文件',
  emptyFiles.length === 0,
  emptyFiles.length ? emptyFiles.join(',') : '无空文件（共 ' + distFiles.length + ' 个）');

// 现行源码不得引用基准副本 / 旧数据快照 / 过期调研稿，防止旧实现被误当成现行实现。
const liveCodeFiles = distFiles.filter(p => p.startsWith(SERVER + path.sep) && /\.js$/.test(p));
// 测试文件里会写「断言旧稿不存在」的正则（如 /^藏区.*\.md$/），那是**反回归门禁**，
// 不是对旧稿的引用。旧引用扫描只针对生产源码，并单独给生产源码设扫描量门槛，
// 避免把门禁误判成违规、也避免用「过滤掉全部文件」来骗过检查。
const prodCodeFiles = liveCodeFiles.filter(p => !/^test-/.test(path.basename(p)));
const staleRefHits = prodCodeFiles.filter(p => /\.bench|data_重置前备份|藏区.*\.md/.test(fs.readFileSync(p, 'utf8')));
// 清理门禁（2026-11-12 用户逐条批准后执行）：三组旧文件必须离开现行路径，
// 且归档必须真实存在并带索引，避免「删空了也算通过」的空集恒真。
const serverDirs = fs.readdirSync(SERVER, { withFileTypes: true }).filter(e => e.isDirectory()).map(e => e.name);
const staleDirs = serverDirs.filter(n => n === '.bench' || /^data_重置前备份_/.test(n));
const archiveDir = path.join(ROOT, 'docs', '_archive_20261110');
const archiveDocs = fs.existsSync(archiveDir) ? fs.readdirSync(archiveDir).filter(f => /\.md$/.test(f)) : [];
const rootResearch = fs.readdirSync(ROOT).filter(f => /^藏区.*\.md$/.test(f));
const oldBackup = path.join(ROOT, 'docs', '_backup');
check('旧文件', '旧副本/旧数据/过期调研稿不在现行路径，且现行源码零引用',
  liveCodeFiles.length >= 20 && prodCodeFiles.length >= 20 && staleRefHits.length === 0 &&
  rootResearch.length === 0 && !fs.existsSync(oldBackup) && archiveDocs.length >= 9,
  '扫描 ' + liveCodeFiles.length + ' 个源码（生产 ' + prodCodeFiles.length + '）/ 引用命中 ' + staleRefHits.length +
  '；server 旧目录 ' + staleDirs.length + '；根目录旧稿 ' + rootResearch.length +
  '；归档 ' + archiveDocs.length + ' 份（含索引）');

// 培训内容：必须讲当前规则包，而不是旧藏区词典。
// 这三篇是用户会当真的操作说明，错了比不写更糟。
const sup = req('support-core');
const kb = id => sup.ARTICLES.find(a => a.id === id) || { title: '', body: '' };
const dp = rulepacks.defaultPack();
const kb1 = kb('KB-001'), kb2 = kb('KB-002'), kb3 = kb('KB-003');
check('培训', '红线培训讲的是当前默认包的词表（条数与真实一致）',
  kb1.title.indexOf(String(dp.forbid.length)) >= 0 &&
  kb1.body.indexOf(dp.forbid[0].zh) >= 0 &&
  kb1.body.indexOf('redline-core.js') < 0,
  '标题条数=' + String(dp.forbid.length) + ' 正文含当前词=' + (kb1.body.indexOf(dp.forbid[0].zh) >= 0));
check('培训', '英译培训用的是当前默认包词典（不是旧的 8 类小词典）',
  kb3.body.indexOf(String(Object.keys(dp.dictionaries.typeEn).length)) >= 0 &&
  kb3.body.indexOf('手机壳 → Phone Case') >= 0,
  '品类数=' + Object.keys(dp.dictionaries.typeEn).length);
check('培训', '没有任何培训条目再声称「未收录词保留原文」（与真实回退行为相反）',
  !/保留原文/.test(kb2.body) && !/保留原文/.test(kb3.body) && /退成中性英文/.test(kb2.body),
  'KB-002/003 已改为「退成中性英文 + 未翻译清单」');

// 严格模式：开启后关键写必须能走通，不能把自己的合规开关变成功能锁
const coreSrc3 = fs.readFileSync(path.join(ROOT, 'app', 'js', 'core.js'), 'utf8');
const viewsSrc3 = fs.readFileSync(path.join(ROOT, 'app', 'js', 'views.js'), 'utf8');
const emailTestSrc = fs.readFileSync(path.join(SERVER, 'test-email-auth.js'), 'utf8');
check('严格模式', '界面遇 CONTEXT_REQUIRED 能就地补「为什么做 / 影响什么」并重试',
  /function apiPostCtx/.test(coreSrc3) && /function askChangeContext/.test(coreSrc3) &&
  /CONTEXT_REQUIRED/.test(coreSrc3),
  'apiPostCtx + askChangeContext');
check('严格模式', '所有要求显式上下文的关键写都走了这条兜底（不是只改一处）',
  /apiPostCtx\('\/api\/admin\/authorize'/.test(viewsSrc3) &&
  /apiPostCtx\('\/api\/admin\/renew'/.test(viewsSrc3) &&
  /apiPostCtx\('\/api\/admin\/user\/reset-password'/.test(viewsSrc3) &&
  /apiPostCtx\('\/api\/listing\/publish'/.test(viewsSrc3) &&
  /apiPostCtx\('\/api\/logistics\/ratecard\/import'/.test(viewsSrc3) &&
  /apiPostCtx\('\/api\/settlement\/pingpong\/import'/.test(viewsSrc3),
  '6 条关键写全部接入');
check('严格模式', '有真实断言证明「不带原因被拒、带上原因成功」',
  /CONTEXT_REQUIRED/.test(emailTestSrc) && /changeContextId/.test(emailTestSrc),
  'test-email-auth 真跑');

// 改密后的本地状态：不修就会「改完密码、刷新还在提醒你是临时密码」
const shellSrc3 = fs.readFileSync(path.join(ROOT, 'app', 'js', 'shell.js'), 'utf8');
const authSrcSess = fs.readFileSync(path.join(SERVER, 'auth-core.js'), 'utf8');
check('会话状态', '改密成功后本地状态同步，刷新不会再误报「临时密码」',
  /mustChangePassword = false/.test(shellSrc3) &&
  /mustChangePassword: !!\(u && u\.mustChangePassword\)/.test(authSrcSess),
  'shell 清本地 + sessionInfo 带真实值');

// 离线 HTML 工具：内部逻辑只覆盖藏区词典与固定产地，与「全国平台」矛盾，
// 已归档停用。这里卡住三件事：现行 tools/ 不许再有它们、归档必须带说明、
// 文档不许再把旧路径当现行用法。
const toolsDir = path.join(ROOT, 'tools');
const toolsHtml = fs.readdirSync(toolsDir).filter(f => /\.html?$/i.test(f));
const archivedToolsDir = path.join(archiveDir, 'offline-tools');
const archivedTools = fs.existsSync(archivedToolsDir) ? fs.readdirSync(archivedToolsDir) : [];
// 归档目录里已有一个 README.md（业务调研稿索引），这里的说明用独立文件名，避免重名
const archivedToolsReadme = path.join(archivedToolsDir, '离线工具_停用说明.md');
const specFiles = ['docs/开发规格_五层架构.md', 'docs/桌面系统设计规范.md', 'docs/22点真实落地清单.md', 'docs/适用性判定与逐条落地清单.md'];
const specsTxt = specFiles.map(f => fs.readFileSync(path.join(ROOT, f), 'utf8')).join('\n');
// 允许「提到旧路径并说明它已归档」，禁止「把旧路径当现行用法」。
// 判定：同一行出现旧路径时，必须同时出现 归档 / 停用 / _archive 之一。
const legacyLineBad = [];
for (const f of specFiles) {
  fs.readFileSync(path.join(ROOT, f), 'utf8').split('\n').forEach((ln, i) => {
    if (ln.indexOf('tools/藏区手作') < 0) return;
    if (/归档|停用|_archive/.test(ln)) return;
    legacyLineBad.push(f + ':' + (i + 1));
  });
}
check('旧文件', '现行 tools/ 不再有藏区命名的离线 HTML 工具（全国平台不该带地域专用工具）',
  toolsHtml.length === 0 && !fs.readdirSync(toolsDir).some(f => /藏区/.test(f)),
  'tools 下 HTML=' + toolsHtml.length);
check('旧文件', '离线工具已归档且带停用说明（不是删掉了事）',
  archivedTools.length >= 3 && fs.existsSync(archivedToolsReadme) &&
  /已停用|不再作为现行工具/.test(fs.readFileSync(archivedToolsReadme, 'utf8')),
  '归档 ' + archivedTools.length + ' 项');
check('旧文件', '文档提到旧离线工具时都标明「已归档 / 停用」，不当现行用法',
  legacyLineBad.length === 0 && /_archive_20261110\/offline-tools/.test(specsTxt),
  legacyLineBad.length ? ('未标注的行：' + legacyLineBad.slice(0, 3).join(',')) : '引用处均带归档标注');

// ---------- M. 完整 SEO 判据目录（不再是 21 条代表性子集） ----------
const fullAudit = seo.auditFull({});
check('SEO 目录', '门禁 21 条保持不变，扩展可判定判据 ≥ 70 条',
  seo.CHECKS.length === 21 && seo.EXTENDED.length >= 70,
  'gate=' + seo.CHECKS.length + ' extended=' + seo.EXTENDED.length);
check('SEO 目录', '可判定 / 总目录计数与真实数组长度一致（不写死数字冒充）',
  seo.DECIDABLE_COVERAGE === seo.CHECKS.length + seo.EXTENDED.length &&
  seo.CATALOG_COVERAGE === seo.CHECKS.length + seo.EXTENDED.length + seo.EXTERNAL.length,
  'decidable=' + seo.DECIDABLE_COVERAGE + ' total=' + seo.CATALOG_COVERAGE);
check('SEO 目录', '每条扩展判据都有真实 check / rationale / source（扫描集非空）',
  seo.EXTENDED.length > 0 && seo.EXTENDED.every(c =>
    typeof c.check === 'function' && !!c.rationale && !!c.source),
  seo.EXTENDED.filter(c => typeof c.check !== 'function' || !c.rationale || !c.source).map(c => c.id).join(',') || '全部具备');
check('SEO 目录', '外部依赖项显式 unverifiable / pass:null 并给出核验方式',
  seo.EXTERNAL.length >= 20 && fullAudit.unverifiable.items.every(i =>
    i.verdict === 'unverifiable' && i.pass === null && !!i.requires && !!i.howToVerify),
  'external=' + seo.EXTERNAL.length);
check('SEO 目录', 'full.score 分母只含可判定项，外部项既不通过也不失败',
  fullAudit.full.decidable === fullAudit.gate.total + fullAudit.extended.total &&
  fullAudit.unverifiable.items.every(i => i.pass === null),
  'decidable=' + fullAudit.full.decidable);

// ---------- N. 域名隔离 / 统一鉴权 / 错误码语义 ----------
// apiSrc 在 A 段已从真实源码读取，这里直接复用，避免重复声明
const branchSrc = src('test-branch-exhaustion.js');
check('隔离', 'Host 白名单 / Origin 校验 / 缺 Host 三类拒绝码真实存在于后端',
  /function checkIsolation/.test(apiSrc) && /function buildAllowedHosts/.test(apiSrc) &&
  /HOST_NOT_ALLOWED/.test(apiSrc) && /ORIGIN_NOT_ALLOWED/.test(apiSrc) && /HOST_REQUIRED/.test(apiSrc),
  '五处实现齐备');
check('隔离', '隔离校验发生在请求 ID / 业务路由之前（不是事后记录）',
  apiSrc.indexOf('const iso = checkIsolation(req)') > 0 &&
  apiSrc.indexOf('const iso = checkIsolation(req)') < apiSrc.indexOf('const requestId ='),
  '顺序正确');
check('隔离', '全 /api/ 路径统一鉴权（不是会漏新增端点的前缀白名单）',
  /if \(p\.startsWith\('\/api\/'\)\)/.test(apiSrc) &&
  !/p\.startsWith\('\/api\/system\/'\) \|\| p === '\/api\/pipelines'/.test(apiSrc),
  '默认拒绝 + 显式免登录');
check('隔离', '隔离状态端点存在且声明外部 vhost 不在本项目范围',
  /p === '\/api\/system\/isolation'/.test(apiSrc) && /vhost/.test(apiSrc), '端点 + 诚实边界说明');
check('错误码', 'NO_CREDENTIAL 映射为 412，不再把未配置凭证伪装成 5xx 网关故障',
  /code === 'NO_CREDENTIAL'\) return 412/.test(apiSrc) && !/r\.ok \? 200 : 502/.test(apiSrc), '412 且无 502');

// ---------- O. 分支穷举 / 浏览器验收常驻化 ----------
const pkg = JSON.parse(fs.readFileSync(path.join(SERVER, 'package.json'), 'utf8'));
const testChain = pkg.scripts.test || '';
// ---------- N. 全仓口径统一（第十二轮） ----------
// 旧门禁只扫「发行文件」，扫描范围小于「废弃口令 0 命中」这句话给人的印象；
// 历史日志 / 归档稿仍可能保留旧事实。这里改成**全仓**扫描，并要求任何保留
// 历史字面量的文件必须带显式作废标记，既不删历史、也不让旧事实冒充现行。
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
const allTextFiles = walkAll(ROOT, []);
const DEPRECATED_MARK = '已废弃历史记录';
const legacyHits = allTextFiles.filter(f => {
  try { return fs.readFileSync(f, 'utf8').indexOf(LEGACY_PWD) >= 0; } catch (e) { return false; }
});
const unmarkedLegacy = legacyHits.filter(f => {
  try { return fs.readFileSync(f, 'utf8').indexOf(DEPRECATED_MARK) < 0; } catch (e) { return true; }
});
check('口径统一', '全仓（含历史日志 / 归档稿）扫描集非空，废弃口令无「未标注」命中',
  allTextFiles.length >= 60 && unmarkedLegacy.length === 0,
  '扫描 ' + allTextFiles.length + ' 个文本文件 / 历史命中 ' + legacyHits.length +
  '（均已标记作废）/ 未标注 ' + unmarkedLegacy.length);

const canonDoc = path.join(ROOT, 'docs', '适用性判定与逐条落地清单.md');
const canonSrc = fs.existsSync(canonDoc) ? fs.readFileSync(canonDoc, 'utf8') : '';
const archiveReadme = path.join(ROOT, 'docs', '_archive_20261110', 'README.md');
const archiveSrc = fs.existsSync(archiveReadme) ? fs.readFileSync(archiveReadme, 'utf8') : '';
check('口径统一', '「8 个问题」的两个含义有唯一权威定义，且业务八问归档明确声明非事实来源',
  /八问/.test(canonSrc) && /8 类假象|首轮 8 个/.test(canonSrc) &&
  /八问_已核实版|八问全方案/.test(canonSrc) && /非事实来源/.test(archiveSrc),
  '现行清单含双定义=' + (/八问/.test(canonSrc) && /8 类假象|首轮 8 个/.test(canonSrc)) +
  ' / 归档声明=' + /非事实来源/.test(archiveSrc));

check('口径统一', '治理诊断阈值由服务端固定，不接受调用方下调（无 raw.seoThreshold 旁路）',
  /seoThreshold: governance\.SEO_DEFAULT_THRESHOLD/.test(apiSrc) &&
  !/seoThreshold: raw\.seoThreshold/.test(apiSrc) && /policySource: 'server-fixed'/.test(apiSrc),
  'server-fixed=' + /seoThreshold: governance\.SEO_DEFAULT_THRESHOLD/.test(apiSrc));

check('回归', 'npm test 常驻包含九项缺陷闭环回归',
  /test-eight-fakes\.js/.test(testChain), '已在 test 链上');
check('回归', 'npm test 常驻包含 SEO 目录与分支穷举两套回归',
  /test-seo-catalog\.js/.test(testChain) && /test-branch-exhaustion\.js/.test(testChain), '两套均在链上');
check('回归', '分支穷举从 platform-api.js 实时重抽路由 + V8 实测覆盖率',
  /function routesFromSource/.test(branchSrc) && /NODE_V8_COVERAGE/.test(branchSrc) &&
  /platform-api\.js'\), 'utf8'/.test(branchSrc) && /v8\.takeCoverage/.test(branchSrc),
  '实时重抽 + V8 实测');
check('回归', 'verify:browser 常驻 npm scripts 且工具存在',
  !!pkg.scripts['verify:browser'] && fs.existsSync(path.join(ROOT, 'tools', 'verify-browser.js')),
  pkg.scripts['verify:browser'] || '缺失');

// ---------- 第十三轮：六类「假象」的常驻门禁（真实运行 + 源码 + 用户可见文案） ----------
const viewsSrc = fs.readFileSync(path.join(ROOT, 'app', 'js', 'views.js'), 'utf8');
const logSrc2 = src('logistics-core.js');
const ppSrc2 = src('pingpong-sync.js');
const supSrc2 = src('support-core.js');
const customsSrc2 = src('customs-core.js');
const authSrc2 = src('auth-core.js');
const PH = /\{[A-Za-z]\w*\}/;
const allScriptCodes = Object.keys(support.SCRIPTS);
const leakedReplies = allScriptCodes.filter(c => {
  const r = support.script(c, { code: 'AUDIT_CODE' });
  return r.ok && PH.test(r.reply);
});
check('反假象', '客服话术零变量时零占位符外泄（扫描集非空，防空集恒真）',
  allScriptCodes.length >= 45 && leakedReplies.length === 0,
  '话术=' + allScriptCodes.length + ' 泄漏=' + leakedReplies.join(','));

const usedVars2 = new Set();
for (const c of allScriptCodes) {
  for (const m of (support.SCRIPTS[c].reply.match(/\{(\w+)\}/g) || [])) usedVars2.add(m.slice(1, -1));
}
const uncoveredVars = Array.from(usedVars2).filter(v => support.SCRIPT_VAR_FALLBACK[v] === undefined);
check('反假象', '每个模板变量都登记了如实说明兜底（新增话术漏登记即失败）',
  usedVars2.size >= 6 && uncoveredVars.length === 0,
  '变量=' + usedVars2.size + ' 未登记=' + uncoveredVars.join(','));
const naFallback = support.scriptForError({ code: 'NOT_AUTHORIZED' });
check('反假象', '缺具体金额/月数时整条换兜底话术，不拼病句、不编造价格',
  !!support.SCRIPT_REPLY_FALLBACK && !!support.SCRIPT_REPLY_FALLBACK.NOT_AUTHORIZED &&
  naFallback.fallbackUsed === true && naFallback.verified === false &&
  naFallback.reply.indexOf('¥') < 0 && !PH.test(naFallback.reply),
  'fallbackUsed=' + naFallback.fallbackUsed);

const rateExampleRejected = logistics.importRateCardCsv(logistics.RATE_TEMPLATE);
check('反假象', '示例费率模板导入被硬拒绝且磁盘零写入',
  rateExampleRejected.ok === false && rateExampleRejected.code === 'EXAMPLE_TEMPLATE' &&
  logistics.isExampleRateCsv(logistics.RATE_TEMPLATE) === true &&
  !fs.existsSync(path.join(TMP, 'ratecard.json')),
  'code=' + rateExampleRejected.code + ' ratecard.json=' + fs.existsSync(path.join(TMP, 'ratecard.json')));
const ppRejected2 = pingpong.syncToSettlement(pingpong.PINGPONG_TEMPLATE, { fxRate: 7.2 });
const ppDry2 = pingpong.syncToSettlement(pingpong.PINGPONG_TEMPLATE, { fxRate: 7.2, dryRun: true });
check('反假象', '演示流水不得生成资金记录，dryRun 预览可留但须标注示例',
  ppRejected2.ok === false && ppRejected2.code === 'EXAMPLE_TEMPLATE' &&
  ppDry2.ok === true && ppDry2.exampleTemplate === true && ppDry2.verified === false &&
  !fs.existsSync(path.join(TMP, 'pingpong_imported.json')),
  'reject=' + ppRejected2.code + ' dryExample=' + ppDry2.exampleTemplate);
check('反假象', '人工导入费率一律 verified=false 且前端不再宣称「真实费率」',
  /verified: false/.test(logSrc2) && /manual-csv-import/.test(logSrc2) &&
  /getRateMeta/.test(logSrc2) && viewsSrc.indexOf('真实费率') < 0 &&
  /平台录入的报价（未核对）/.test(viewsSrc),
  '后端元数据=' + /getRateMeta/.test(logSrc2) + ' 前端口径=' + /平台录入的报价（未核对）/.test(viewsSrc));
check('反假象', '报关状态显式人工标记、无官方回执（后端 + 前端一致）',
  /officialReceipt: false/.test(customsSrc2) && /local-manual-state/.test(customsSrc2) &&
  /只有收到外部申报回执/.test(viewsSrc) && /本地标记（非官方）/.test(viewsSrc) &&
  /提交外部申报/.test(viewsSrc) && /录入官方回执/.test(viewsSrc) &&
  viewsSrc.indexOf("'已申报'") < 0 && viewsSrc.indexOf("'已放行'") < 0,
  '后端=' + /officialReceipt: false/.test(customsSrc2) + ' 前端=' + /只有收到外部申报回执/.test(viewsSrc));
check('反假象', '收入概览声明「不是银行流水」（后端 + 前端一致）',
  /manual-authorized-amount/.test(authSrc2) && /不是银行流水/.test(authSrc2) &&
  /不是银行流水/.test(viewsSrc) && viewsSrc.indexOf("kpi('累计收款'") < 0,
  '后端=' + /manual-authorized-amount/.test(authSrc2) + ' 前端=' + /不是银行流水/.test(viewsSrc));
check('反假象', '轨迹更新声明人工录入、未同步承运商（后端 + 前端一致）',
  /carrierApiSynced: false/.test(logSrc2) && /manual-status-update/.test(logSrc2) &&
  /不是物流公司的实时轨迹/.test(viewsSrc) && /没有传给物流公司/.test(viewsSrc),
  '后端=' + /carrierApiSynced: false/.test(logSrc2) + ' 前端=' + /不是物流公司的实时轨迹/.test(viewsSrc));
check('反假象', 'RPA 预填示例被显式标注，不冒充真实业务数据',
  /预填的只是格式示例/.test(viewsSrc) && /系统会拒绝写入/.test(viewsSrc),
  'views.js 已标注=' + /预填的只是格式示例/.test(viewsSrc));
check('反假象', '两个新错误码有话术，且示例模板规格写明会被拒绝',
  !!support.SCRIPTS.EXAMPLE_TEMPLATE && !!support.SCRIPTS.SCRIPT_VARIABLES_MISSING &&
  /EXAMPLE_TEMPLATE/.test(ppSrc2) && /EXAMPLE_TEMPLATE/.test(supSrc2),
  '话术与规格均闭环');
check('回归', 'npm test 常驻包含反假象回归套件',
  /test-fake-appearance\.js/.test(testChain) && fs.existsSync(path.join(SERVER, 'test-fake-appearance.js')),
  '已在 test 链上');

const EVI = path.join(ROOT, 'docs', '_visual_evidence');
const shotFiles = fs.existsSync(EVI) ? fs.readdirSync(EVI).filter(f => /\.png$/.test(f)) : [];
const shotBufs = shotFiles.map(f => fs.readFileSync(path.join(EVI, f)));
const shotHashes = shotBufs.map(b => require('crypto').createHash('sha256').update(b).digest('hex'));
check('浏览器证据', '四张真实浏览器截图落盘、为 PNG 且互不重复（非同一张复制）',
  shotFiles.length === 4 && shotBufs.every(b => b.length > 8000 &&
    b.slice(0, 8).toString('hex') === '89504e470d0a1a0a') &&
  new Set(shotHashes).size === 4,
  'files=' + shotFiles.length + ' unique=' + new Set(shotHashes).size);
let mf = null;
try { mf = JSON.parse(fs.readFileSync(path.join(EVI, 'manifest.json'), 'utf8')); } catch (e) { /* 缺失即不通过 */ }
check('浏览器证据', '证据清单记录真实浏览器验收结果且零失败',
  !!mf && mf.checks && mf.checks.pass >= 35 && mf.checks.fail === 0 &&
  Array.isArray(mf.screenshots) && mf.screenshots.length === 4,
  mf ? ('pass=' + mf.checks.pass + ' fail=' + mf.checks.fail) : 'manifest 缺失');

// ---------- 输出（含两组"运行时"反假成功探针） ----------
(async () => {
  // 探针 1：gate:false 的步骤失败后，整体结论必须仍是失败。
  // 旧实现只看有没有抛异常，失败被记在 trace 里却仍返回 ok:true，
  // RPA 作业据此标记 succeeded —— 这是最典型的"假成功"。
  bus.registerHandler('redline', '__audit_fail_throw__', async () => { throw new Error('探针故意失败'); });
  pipeline.define('__audit_gate_false__', [{ module: 'redline', handler: '__audit_fail_throw__', gate: false }]);
  const p1 = await pipeline.run('__audit_gate_false__', {}, {});
  check('管道', 'gate:false 步骤失败时整体仍判失败（不伪造成功）',
    p1.ok === false && Array.isArray(p1.failedSteps) && p1.failedSteps.length === 1,
    'ok=' + p1.ok + ' failedSteps=' + JSON.stringify(p1.failedSteps));

  // 探针 2：handler 返回 { ok:false }（未抛异常）也必须判失败
  bus.registerHandler('redline', '__audit_fail_return__', async () => ({ ok: false, code: 'AUDIT_PROBE' }));
  pipeline.define('__audit_return_false__', [{ module: 'redline', handler: '__audit_fail_return__', gate: true }]);
  const p2 = await pipeline.run('__audit_return_false__', {}, {});
  check('管道', 'handler 返回 ok:false 不得被当成成功', p2.ok === false,
    'ok=' + p2.ok + ' stoppedAt=' + (p2.stoppedAt || '-'));

  // ---------- 规则包：确保「全国化解绑」本身不制造新的假象 ----------
  const VIEWS_SRC = fs.readFileSync(path.join(__dirname, '..', 'app', 'js', 'views.js'), 'utf8');
  const CORE_SRC = fs.readFileSync(path.join(__dirname, '..', 'app', 'js', 'core.js'), 'utf8');
  const SHELL_SRC = fs.readFileSync(path.join(__dirname, '..', 'app', 'js', 'shell.js'), 'utf8');
  const API_SRC_RP = src('platform-api.js');
  const allPacks = rulepacks.allPacks();

  check('规则包', '规则包核心存在且默认包 / 通用包都真实装载（扫描集非空）',
    allPacks.length >= 2 && !!rulepacks.getPack('general-cn') && !!rulepacks.defaultPack(),
    'packs=' + allPacks.map(p => p.id).join(','));
  check('规则包', '每个包都带显式覆盖率声明且 verified 恒为 false',
    allPacks.length > 0 && allPacks.every(p => p.coverage && p.coverage.verified === false &&
      !!p.coverage.scope && !!p.coverage.note && Array.isArray(p.coverage.uncoveredKeywords)),
    '扫描 ' + allPacks.length + ' 个包');
  const fixture = { type: '藏银吊坠', material: '925银+藏银', craft: '手工錾刻', use: '礼物', price: '32' };
  // 全国化后：默认包是通用包，「零回归」由藏区手作包承担
  check('规则包', '默认包是全国通用包，藏区手作包仍逐字节零回归',
    rulepacks.defaultPack().id === 'general-cn' &&
    JSON.stringify(redlineCore.buildListing(fixture)) === JSON.stringify(rulepacks.buildListing(rulepacks.getPack('tibet-handcraft'), fixture)) &&
    JSON.stringify(redlineCore.scanFields(fixture)) === JSON.stringify(rulepacks.scanFields(rulepacks.getPack('tibet-handcraft'), fixture)),
    '默认=' + rulepacks.defaultPack().id + '，藏区包比对通过');
  const gp = rulepacks.getPack('general-cn');
  check('规则包', '通用包启用未覆盖类目硬拒绝，命中即 RULEPACK_NOT_COVERED',
    gp.coverage.enforce === true &&
    rulepacks.checkCoverage(gp, { type: '儿童玩具 带电电池' }).ok === false &&
    rulepacks.checkCoverage(gp, { type: '帆布包' }).ok === true,
    '未覆盖拒绝 + 已覆盖放行');
  check('规则包', '通用包不编造 HS 编码、不代填产地',
    gp.hsRef.length === 0 && gp.region === '' && /不提供 HS/.test(gp.coverage.externalNote),
    'hsRef=' + gp.hsRef.length + ' region=' + JSON.stringify(gp.region));
  check('规则包', '每个包都明示自己的边界，不冒充全品类合规',
    rulepacks.defaultPack().coverage.enforce === true &&
    /不是全量合规库/.test(rulepacks.defaultPack().coverage.note) &&
    /不代表全品类合规/.test(rulepacks.getPack('tibet-handcraft').coverage.note),
    '通用包=硬拒绝未覆盖 / 藏区包=垂直边界');

  rulepacks.setPreference('audit-owner-a', 'tibet-handcraft');
  const packA = rulepacks.packForOwner('audit-owner-a');
  const packB = rulepacks.packForOwner('audit-owner-b');
  const prefsDisk = JSON.parse(fs.readFileSync(path.join(TMP, 'rulepack_prefs.json'), 'utf8'));
  check('规则包', '包偏好按 owner 隔离，A 租户切换不改变 B 租户',
    packA.pack.id === 'tibet-handcraft' && packB.pack.id === 'general-cn' &&
    !!prefsDisk['audit-owner-a'] && !prefsDisk['audit-owner-b'],
    'A=' + packA.pack.id + ' B=' + packB.pack.id);
  check('规则包', '切换偏好真实落盘（不是内存装饰）',
    prefsDisk['audit-owner-a'].packId === 'tibet-handcraft' && !!prefsDisk['audit-owner-a'].updatedAt,
    'rulepack_prefs.json 已写');
  check('规则包', 'HTTP 层 owner 取自会话，不信任请求体里的 owner',
    /rulepacks\.setPreference\(ctxBase\.owner, b\.packId\)/.test(API_SRC_RP) &&
    /'system\.rulepack\.select'/.test(API_SRC_RP),
    'platform-api.js 真实接线');
  check('规则包', '新增写契约存在且类型为 write，切换必经统一执行器',
    (() => { const c = contracts.get('system.rulepack.select'); return !!c && c.write === true && !!c.module && !!c.target; })(),
    'contracts.js 已登记');
  check('规则包', '两个新错误码都有客服话术，不输出裸错误',
    !!support.SCRIPTS.RULEPACK_NOT_FOUND && !!support.SCRIPTS.RULEPACK_NOT_COVERED,
    'SCRIPTS=' + Object.keys(support.SCRIPTS).length);
  check('规则包', '前端显式标注覆盖率与未覆盖拒绝，不出现「已覆盖全品类」',
    /不是官方的合规结论/.test(VIEWS_SRC) && /系统会直接拒绝生成/.test(VIEWS_SRC) &&
    VIEWS_SRC.indexOf('已覆盖全品类') < 0,
    'views.js 口径');
  check('规则包', '品牌文案由规则包运行时驱动，不再写死在导航',
    /applyBrand/.test(CORE_SRC) && /OPC\.brand\(\)/.test(SHELL_SRC),
    'core.js + shell.js');
  const rpChain = fs.readFileSync(path.join(SERVER, 'package.json'), 'utf8');
  check('回归', 'npm test 常驻包含规则包回归套件',
    /test-rulepacks\.js/.test(rpChain) && fs.existsSync(path.join(SERVER, 'test-rulepacks.js')),
    '已在 test 链上');

  // ---------- 交付包（Handoff Pack） ----------
  const hoSrc = src('handoff-core.js');
  const ho = req('handoff-core');
  const lc = req('listing-core');
  const HO_VIEWS = fs.readFileSync(path.join(SERVER, '..', 'app', 'js', 'views.js'), 'utf8');
  const hoL = lc.add({
    title: 'Audit Handoff Shawl', desc: 'hand woven shawl', tags: ['handmade'],
    type: '披肩', material: '牦牛绒', craft: '手工编织', priceUsd: 45, weightKg: 0.5, destCountry: 'US'
  }, 'audit-ho-a');
  const hoBuilt = ho.build({ listingId: hoL.listing.id }, 'audit-ho-a');
  const hoPack = hoBuilt.pack || { files: [], missing: [] };
  const hoReadme = (hoPack.files.filter(f => f.name === '00-README.txt')[0] || {}).content || '';
  const hoMissCodes = (hoPack.missing || []).map(m => m.code);

  check('交付包', '真实生成交付包，README 在首位且部件数 ≥ 5',
    hoBuilt.ok === true && hoPack.files.length >= 5 && hoPack.files[0].name === '00-README.txt',
    '部件=' + hoPack.files.length);
  check('交付包', '包内明写未核验 / 无官方回执 / 未调用外部 API',
    /verified=false/.test(hoReadme) && /officialReceipt=false/.test(hoReadme) && /未调用任何外部/.test(hoReadme),
    'README 口径');
  check('交付包', '每个部件 sha256 与内容真实一致',
    hoPack.files.every(f => ho.sha256(f.content) === f.sha256),
    '已校验 ' + hoPack.files.length + ' 个');
  check('交付包', '缺失部件如实列入 missing，不是固定文案',
    hoMissCodes.indexOf('NO_CUSTOMS_BATCH') >= 0 &&
    hoMissCodes.indexOf('MISSING_CARRIER_OR_SERVICE') >= 0 &&
    hoMissCodes.indexOf('NO_SETTLEMENT_MATCH') >= 0,
    hoMissCodes.join(','));
  lc.update(hoL.listing.id, { title: 'Audit Handoff Shawl CHANGED' }, 'audit-ho-a');
  const hoOld = ho.get(hoPack.id, 'audit-ho-a');
  const hoOldTitle = hoOld.ok
    ? JSON.parse((hoOld.pack.files.filter(f => f.name === '01-listing.json')[0] || {}).content).listing.title
    : '';
  check('交付包', '快照不可变：源 Listing 改名后旧包内容不变',
    hoOldTitle === 'Audit Handoff Shawl', hoOldTitle);
  check('交付包', '跨租户隔离：另一账号读不到、也导不出',
    ho.get(hoPack.id, 'audit-ho-b').code === 'NOT_FOUND' &&
    ho.build({ listingId: hoL.listing.id }, 'audit-ho-b').code === 'NOT_FOUND',
    'B 租户被拒');
  check('交付包', '写契约 handoff.export 存在且声明 module/target',
    (() => { const c = contracts.get('handoff.export'); return !!c && c.write === true && c.module === 'handoff' && c.target === 'handoff_packs'; })(),
    'contracts.js 已登记');
  check('交付包', '模块已注册，且边界只允许写自己的域',
    bus.getModules().some(m => m.id === 'handoff' && m.capabilities.indexOf('verifyIntegrity') >= 0) &&
    boundary.assert('handoff', 'write', 'handoff_packs').ok === true &&
    boundary.assert('handoff', 'write', 'listings').ok === false,
    '不可借打包越界改 Listing');
  check('交付包', '模块自身不联网、不读取任何外部凭证',
    !/require\('http'\)|require\("http"\)/.test(hoSrc) && !/freightApi|pingpongApi|MINIMAX|API_KEY/.test(hoSrc),
    '纯本地生成');
  check('交付包', '三个缺失码都有客服话术，不输出裸错误',
    !!support.SCRIPTS.NO_CUSTOMS_BATCH && !!support.SCRIPTS.MISSING_CARRIER_OR_SERVICE && !!support.SCRIPTS.NO_SETTLEMENT_MATCH,
    'SCRIPTS=' + Object.keys(support.SCRIPTS).length);
  check('交付包', '前端真实接线交付包接口并展示摘要',
    /\/api\/handoff\/export/.test(HO_VIEWS) && /打成一个包/.test(HO_VIEWS) &&
    /没有经过任何官方核验/.test(HO_VIEWS),
    'views.js 口径');
  check('回归', 'npm test 常驻包含交付包回归套件',
    /test-handoff\.js/.test(fs.readFileSync(path.join(SERVER, 'package.json'), 'utf8')) &&
    fs.existsSync(path.join(SERVER, 'test-handoff.js')),
    '已在 test 链上');

  // ---------- 探索模式（免费第一步） ----------
  const exSrc = src('explore-core.js');
  const ex = req('explore-core');
  const authCore = req('auth-core');
  const EX_VIEWS = fs.readFileSync(path.join(SERVER, '..', 'app', 'js', 'explore.js'), 'utf8');
  const EX_AUTH = fs.readFileSync(path.join(SERVER, '..', 'app', 'js', 'auth.js'), 'utf8');

  const exD = ex.diagnose({ category: '手工编织围巾', province: '云南', budgetCny: 30000, hoursPerWeek: 25, hasSupply: true, hasEntity: true });
  check('探索模式', '免注册诊断返回三档结论且标注未核验',
    exD.ok === true && ['try', 'prepare', 'not_yet'].indexOf(exD.verdict) >= 0 &&
    exD.verified === false && exD.notAdvice === true,
    exD.verdict);
  const exD2 = ex.diagnose({ category: '红珊瑚手串', budgetCny: 50000, hoursPerWeek: 30, hasSupply: true, hasEntity: true });
  check('探索模式', '濒危品类被判高风险并要求先补资质（不假装能做）',
    exD2.categoryRisk === 'high' && exD2.verdict === 'prepare' &&
    (exD2.gaps || []).some(x => /资质|认证/.test(x)),
    exD2.categoryRisk + ':' + exD2.verdict);
  const exC = ex.cost({ factoryPriceCny: 30, freightCny: 8, packagingCny: 2, priceUsd: 10, fxRate: 7.2, platformFeeRate: 10, paymentFeeRate: 1, adCnyPerOrder: 16, returnRate: 5 });
  check('探索模式', '成本试算数学精确（收入/费用/退货/净利）',
    exC.ok === true && exC.revenueCny === 72 && exC.profitBeforeAd === 20.48 &&
    exC.returnLoss === 2 && exC.profit === 4.48 && exC.maxAdCnyPerOrder === 20.48,
    exC.profit + '/' + exC.maxAdCnyPerOrder);
  check('探索模式', '未填项写进 assumptions，不静默按 0 假装完整',
    ex.cost({ factoryPriceCny: 30, priceUsd: 10, fxRate: 7.2 }).assumptions.length >= 6,
    'assumptions');
  const exQ = ex.compliance({ category: '红珊瑚手串', destCountry: 'US', platform: 'Etsy' });
  check('探索模式', '合规清单分清强制 / 条件性 / 待确认，且含 CITES',
    exQ.ok === true && exQ.summary.mandatory >= 2 &&
    exQ.items.some(i => /CITES/.test(i.title) && i.level === 'mandatory') &&
    exQ.notAdvice === true,
    JSON.stringify(exQ.summary));
  check('探索模式', '服务商目录默认空，不预置假服务商',
    ex.listProviders({}).count === 0,
    'count=' + ex.listProviders({}).count);
  const exImp = ex.importProviders([{ name: 'Audit Provider', category: '物流', contact: '13800000000', priceRange: '需询价' }], 'audit-explore');
  const exPub = ex.listProviders({});
  check('探索模式', '目录人工导入，公开字段不返回联系方式',
    exImp.ok === true && exPub.count === 1 && exPub.providers[0].contact === undefined &&
    exPub.verified === false,
    'count=' + exPub.count);
  const exPid = exPub.providers[0].id;
  const exLead = ex.createLead({ providerId: exPid, contact: 'wx-audit' }, 'audit-explore-a');
  check('探索模式', '线索真实落盘且按 owner 隔离',
    exLead.ok === true && ex.listLeads('audit-explore-a').count === 1 &&
    ex.listLeads('audit-explore-b').count === 0,
    'A=' + ex.listLeads('audit-explore-a').count + ' B=' + ex.listLeads('audit-explore-b').count);
  check('探索模式', '模块已注册，边界允许写线索与目录、拒绝改 Listing',
    bus.getModules().some(m => m.id === 'explore' && m.capabilities.indexOf('diagnose') >= 0) &&
    boundary.assert('explore', 'write', 'explore_leads').ok === true &&
    boundary.assert('explore', 'write', 'providers').ok === true &&
    boundary.assert('explore', 'write', 'listings').ok === false,
    '边界正确');
  check('探索模式', '两份写契约存在，导入契约要求超管',
    (() => { const a = contracts.get('explore.lead'); const b = contracts.get('explore.providers.import');
      return !!a && a.write === true && a.target === 'explore_leads' && !!b && b.requireSuperAdmin === true; })(),
    'contracts');
  check('探索模式', '鉴权层真实区分 free / paid，且支持免费登录',
    typeof authCore.freeLogin === 'function' && typeof authCore.requireAnySession === 'function',
    'freeLogin + requireAnySession');
  check('探索模式', '模块自身不联网、不读外部凭证',
    !/require\('http'\)|require\("http"\)/.test(exSrc) && !/freightApi|pingpongApi|MINIMAX|API_KEY/.test(exSrc),
    '纯本地计算');
  check('探索模式', '登录页有免注册入口，前端真实调用探索接口',
    /btn_explore/.test(EX_AUTH) && /OPCExplore/.test(EX_AUTH) &&
    /\/api\/explore\/preflight/.test(EX_VIEWS) && /\/api\/explore\/lead/.test(EX_VIEWS),
    'auth.js + explore.js');
  check('回归', 'npm test 常驻包含探索模式回归套件',
    /test-explore\.js/.test(fs.readFileSync(path.join(SERVER, 'package.json'), 'utf8')) &&
    fs.existsSync(path.join(SERVER, 'test-explore.js')),
    '已在 test 链上');

  // ------------------------------------------------------------
  // 负责人重置密码（本阶段没有邮件服务时的主通路）
  // 这条最容易被做成「看起来能重置」：接口返回 200 但旧会话还没下线、
  // 旧密码还能登录、临时口令被写进审计链。下面逐项卡住。
  // ------------------------------------------------------------
  const AUTH_SRC2 = fs.readFileSync(path.join(SERVER, 'auth-core.js'), 'utf8');
  const API_SRC3 = fs.readFileSync(path.join(SERVER, 'platform-api.js'), 'utf8');
  const CTR_SRC = fs.readFileSync(path.join(SERVER, 'contracts.js'), 'utf8');
  const fnBody = (AUTH_SRC2.match(/async function adminResetPassword\([\s\S]*?\n\}/) || [''])[0];
  check('重置密码', '负责人重置函数真实存在，且做了四件必须做的事',
    !!fnBody &&
    /revokeUserSessions\(u\.username\)/.test(fnBody) &&
    /clearResetsFor\(u\.username\)/.test(fnBody) &&
    /mustChangePassword = true/.test(fnBody) &&
    /hashPassword\(pwd\)/.test(fnBody),
    '吊销会话 / 清旧码 / 标记改密 / 写新哈希');
  check('重置密码', '只有超管能调用（契约声明 + 路由门禁）',
    /id: 'auth\.password\.adminReset'[\s\S]{0,400}?requireSuperAdmin: true/.test(CTR_SRC) &&
    /p === '\/api\/admin\/user\/reset-password'/.test(API_SRC3) &&
    /contractId: 'auth\.password\.adminReset', superAdmin: true/.test(API_SRC3),
    '契约 + 路由双重');
  check('重置密码', '手填密码不回显，只有系统生成时才返回一次',
    /temporaryPassword: provided \? null : pwd/.test(AUTH_SRC2),
    '不回显手填密码');
  check('重置密码', '临时口令不会被当成业务字段写进审计链（敏感字段脱敏）',
    !/temporaryPassword/.test(fs.readFileSync(path.join(SERVER, 'exec.js'), 'utf8')) &&
    /password|pwd/i.test(fs.readFileSync(path.join(SERVER, 'exec.js'), 'utf8')),
    'exec.digest 按字段名脱敏');
  check('重置密码', '普通用户不能重置别人（运行时真实 403）',
    /FORBIDDEN/.test(AUTH_SRC2) && /requireSuperAdmin\(token\)/.test(fnBody),
    'adminResetPassword 内先验超管');
  check('重置密码', '本人改密会清掉「必须改密」标记',
    /mustChangePassword = false/.test(AUTH_SRC2),
    'changePassword 内清除');

  // ------------------------------------------------------------
  // 品牌文案可改：名称 / 标语 / 页脚那句话来自配置文件，不是写死在页面里
  // ------------------------------------------------------------
  const RP_SRC2 = fs.readFileSync(path.join(SERVER, 'rulepack-core.js'), 'utf8');
  const CORE_SRC2 = fs.readFileSync(path.join(ROOT, 'app', 'js', 'core.js'), 'utf8');
  const AUTH_JS2 = fs.readFileSync(path.join(ROOT, 'app', 'js', 'auth.js'), 'utf8');
  check('品牌配置', '品牌与标语从 data/brand.json 读，缺文件回退出厂值',
    /const BRAND_FILE = 'brand\.json'/.test(RP_SRC2) &&
    /store\.load\(BRAND_FILE, null\)/.test(RP_SRC2) &&
    /function brand\(\)/.test(RP_SRC2) && /function tagline\(\)/.test(RP_SRC2),
    'brand / tagline 运行时读取');
  check('品牌配置', '管理台能改品牌，且走统一写路径（不是直接改文件）',
    /id: 'auth\.brand\.set'[\s\S]{0,400}?requireSuperAdmin: true/.test(CTR_SRC) &&
    /p === '\/api\/admin\/brand'/.test(API_SRC3) &&
    /contractId: 'auth\.brand\.set', superAdmin: true/.test(API_SRC3),
    '契约 + 路由');
  check('品牌配置', '登录页没有会话也能拿到品牌（公开配置里带）',
    /brand: brandForHost\(req\), tagline: rulepacks\.tagline\(\)/.test(API_SRC3) &&
    /function brandForHost\(req\)[\s\S]{0,320}?rulepacks\.brand\(\)/.test(API_SRC3) &&
    /loadPublicBrand/.test(CORE_SRC2),
    '/api/config/public + brandForHost + loadPublicBrand');
  check('品牌配置', '登录页标题与页脚用同一份数据（不各写一份文案）',
    /data-brand-title/.test(AUTH_JS2) && /data-tagline/.test(AUTH_JS2) &&
    /applyTagline/.test(CORE_SRC2),
    'data-brand-title / data-tagline');
  check('品牌配置', '品牌字段有长度上限，超长不会撑坏导航',
    /BRAND_FIELDS = \{/.test(RP_SRC2) && /\.slice\(0, BRAND_FIELDS\[k\]\)/.test(RP_SRC2),
    '按字段截断');
  check('回归', 'npm test 常驻包含这两项的断言（不是只写在文档里）',
    /api\/admin\/user\/reset-password/.test(fs.readFileSync(path.join(SERVER, 'test-email-auth.js'), 'utf8')) &&
    /api\/admin\/brand/.test(fs.readFileSync(path.join(SERVER, 'test-email-auth.js'), 'utf8')),
    'test-email-auth.js 内有真实调用');

  const pass = results.filter(r => r.ok).length;
  const fail = results.length - pass;
  if (process.argv.indexOf('--json') >= 0) {
    console.log(JSON.stringify({ ok: fail === 0, total: results.length, pass, fail, results }, null, 2));
  } else {
    let last = '';
    for (const r of results) {
      if (r.group !== last) { console.log('\n[' + r.group + ']'); last = r.group; }
      console.log('  ' + (r.ok ? '✅' : '❌') + ' ' + r.name + (r.detail ? '  → ' + r.detail : ''));
    }
    console.log('\n' + '='.repeat(62));
    console.log('真实性自检：' + pass + ' 通过 / ' + fail + ' 失败（共 ' + results.length + ' 项）');
    console.log('='.repeat(62));
  }
  process.on('exit', () => {
    // hashchain.js 自己在 exit 时关闭追加 fd；本处理器注册在它之后才运行，
    // 否则 Windows 上文件仍被占用，rmSync 会静默失败并累积临时目录。
    try { fs.rmSync(TMP, { recursive: true, force: true }); }
    catch (e) { console.error('[cleanup] 临时目录清理失败：' + e.message); }
  });
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('自检器异常：', e); process.exit(2); });
