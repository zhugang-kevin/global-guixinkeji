// ============================================================
// test-agent-workflow.js — 质量闭环的边界与防伪回归
// ------------------------------------------------------------
// 只测可离线复核的纯函数与源码约束；不跑全部门禁（那由 agent:detect 做）。
// 重点：越界拒绝、受保护文件清单、篡改检测、缺陷提取、永不自动签收。
// ============================================================
require('./test-setup');
const fs = require('fs');
const path = require('path');
const agent = require('../tools/agent-loop');

let pass = 0, fail = 0;
const failures = [];
function ok(cond, msg, extra) {
  if (cond) { pass++; console.log('  ✅ ' + msg); }
  else { fail++; failures.push(msg); console.log('  ❌ ' + msg + (extra === undefined ? '' : ' → ' + extra)); }
}
function section(t) { console.log('\n[' + t + ']'); }

const ROOT = path.resolve(__dirname, '..');
const SRC = fs.readFileSync(path.join(ROOT, 'tools', 'agent-loop.js'), 'utf8');

section('A. 范围锁：只允许当前项目');
ok(agent.ROOT === ROOT, '项目根目录解析正确', agent.ROOT);
ok(agent.assertInProject(path.join(ROOT, 'server', 'platform-api.js')) === path.join(ROOT, 'server', 'platform-api.js'), '项目内路径放行');
let outside = '';
try { agent.assertInProject(path.join(ROOT, '..', '另一个项目')); } catch (e) { outside = e.message; }
ok(/OUT_OF_PROJECT/.test(outside), '项目外路径直接拒绝', outside);
let offLimits = '';
try { agent.assertInProject(path.join(ROOT, '微信公众号', 'x.js')); } catch (e) { offLimits = e.message; }
ok(/OFF_LIMITS/.test(offLimits), '历史禁区路径直接拒绝', offLimits);

section('B. 受保护文件：测试 / 门禁 / 验收标准');
const protectedFiles = agent.listProtected();
ok(protectedFiles.length >= 20, '受保护文件数量非空且覆盖全部测试套件', protectedFiles.length);
ok(protectedFiles.some(p => /test-review-core\.js$/.test(p)), '新增的交付质检套件也在保护清单里');
ok(protectedFiles.some(p => /package\.json$/.test(p)), 'npm test 链声明受保护（删测试会触发 TAMPER）');
ok(protectedFiles.some(p => /verify-browser\.js$/.test(p)), '浏览器验收工具受保护');
ok(protectedFiles.some(p => /验收标准_v1\.md$/.test(p)), '验收标准本身受保护（改标准必须显式重设基线）');
ok(protectedFiles.some(p => /agent-loop\.js$/.test(p)), '质量闭环自身受保护（不能偷偷削弱门禁）');

const snap = agent.snapshotProtected();
ok(snap.every(f => /^[0-9a-f]{64}$/.test(f.sha256)), '每个受保护文件都有 sha256');
ok(snap.every(f => f.bytes > 0), '受保护文件非空');

section('C. 篡改检测：改测试不能变绿');
const base = { files: snap.map(f => Object.assign({}, f)) };
ok(agent.checkTamper(base).ok === true, '原样快照判为未篡改');
const modified = { files: snap.map(f => Object.assign({}, f)) };
modified.files[0].sha256 = '0'.repeat(64);
const m = agent.checkTamper(modified);
ok(m.ok === false && m.modified.length === 1, '修改受保护文件被判 TAMPER', JSON.stringify(m));
const deleted = { files: snap.concat([{ path: 'server/test-不存在.js', sha256: '1'.repeat(64), bytes: 1 }]) };
const d = agent.checkTamper(deleted);
ok(d.ok === false && d.deleted.length === 1, '删除受保护文件被判 TAMPER');
const added = { files: snap.slice(0, -1) };
const a = agent.checkTamper(added);
ok(a.ok === true && a.added.length === 1, '新增文件只记为新增，不误判为篡改（允许补测试）');

section('D. 缺陷提取：不把红项吞掉');
const noise = '\x1b[31m❌ 客服话术缺 1 个：AI_REVIEW_UNAVAILABLE\x1b[0m\n  FAIL  交付态有账号文件\n全部通过';
const found = agent.extractFailures(noise);
ok(found.length === 2, '同时提取 ❌ 与 FAIL 两类红灯', found.length);
ok(found[0].indexOf('AI_REVIEW_UNAVAILABLE') > -1 && found[1].indexOf('交付态') > -1, '红灯文字保留，不被 ANSI 或前缀吞掉');

const defects = agent.makeDefects([
  { id: 'npm-test', label: '完整测试链', ok: false, exitCode: 1, failures: ['x'] },
  { id: 'verify-local', label: '本地验收', ok: true, exitCode: 0, failures: [] }
], { ok: false, modified: ['server/test-platform.js'], deleted: [] });
ok(defects.some(x => x.id === 'TAMPER_MODIFIED' && x.severity === 'critical'), '篡改被列入 critical 缺陷');
ok(defects.some(x => x.id === 'GATE_NPM_TEST' && x.severity === 'critical'), '门禁失败被列入 critical 缺陷');
ok(defects.length === 2, '通过的门禁不制造假缺陷', defects.length);

section('E. 永不自动签收');
ok(agent.SCHEMA === 'agent-report/v1', '报告 schema 固定');
ok(agent.MANUAL_ITEMS.some(x => x.id === 'REAL_30'), '30 条真实 Listing 是人工待办');
ok(agent.MANUAL_ITEMS.some(x => x.id === 'HUMAN_REVIEW'), '人工审稿是人工待办');
ok(agent.MANUAL_ITEMS.some(x => x.id === 'OWNER_SIGN'), '项目负责人签收是人工待办');
ok(agent.MANUAL_ITEMS.some(x => x.id === 'AI_DECISION'), '智能审稿是否接入必须由人决定');
ok(SRC.indexOf('approved: true') < 0, '源码里没有自动批准');
ok(SRC.indexOf('signoff: null') > -1, '所有报告签收位默认为空');
ok(SRC.indexOf('AUTOMATED_PASS_MANUAL_PENDING') > -1 && SRC.indexOf('approved: false') > -1,
  '自动项通过也只出“人工待办”，不写“已通过”');
ok(agent.GATES.some(g => g.id === 'npm-test') && agent.GATES.some(g => g.id === 'verify-browser'),
  '闭环包含完整测试链与真实浏览器验收');

const st = agent.runStatus();
ok(st.phase === 'status' && st.signoff === null, 'status 只读，不产生签收');

section('F. 交付态检查不碰业务数据');
const leaks = agent.deliveryLeaks();
ok(Array.isArray(leaks), '交付态检查只返回文件名数组，不读业务内容');
ok(leaks.every(f => /^(users|sessions|_superadmin-credentials)/.test(f)), '只盯账号/会话/凭据文件，不扫业务数据');

console.log('\n质量闭环边界：通过 ' + pass + ' / 失败 ' + fail);
if (failures.length) {
  console.log('失败项：');
  failures.forEach(f => console.log('  - ' + f));
}
if (fail) process.exit(1);
