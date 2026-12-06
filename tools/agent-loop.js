#!/usr/bin/env node
// ============================================================
// tools/agent-loop.js — 受约束的质量闭环（评估 / 检测 / 独立复核 / 验收）
// ------------------------------------------------------------
// 定位：不是“自动改代码的机器人”，而是一条可复现的质量流水线。
// 规则：
//   1. 只动当前项目；越界路径直接拒绝。
//   2. 修复员可以改业务代码，但测试、门禁、验收标准受基线保护；
//      改了就判 TAMPER，必须由项目负责人显式 --rebaseline --reason 才能重设。
//   3. 复核阶段独立重跑全部门禁，不相信检测阶段的自述。
//   4. 验收阶段只出“自动项通过 / 人工项待办”，永远不自动签收。
//
// 用法：
//   node tools/agent-loop.js detect            # 建立基线并跑全部门禁
//   node tools/agent-loop.js verify            # 独立复核：查篡改 + 重跑门禁
//   node tools/agent-loop.js assess            # 对照验收标准，出报告
//   node tools/agent-loop.js status            # 看最近一次结果
//   node tools/agent-loop.js detect --rebaseline --reason "说明"
//   node tools/agent-loop.js detect --json
// ============================================================
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const SERVER = path.join(ROOT, 'server');
const REPORT_DIR = path.join(ROOT, 'docs', '_agent_reports');
const BASELINE = path.join(REPORT_DIR, 'baseline.json');
const SCHEMA = 'agent-report/v1';
const OFF_LIMITS = ['视频好自动化', '微信公众号', '微信生态链', '藏趣游戏', '城中纯艺'];
const JSON_OUT = process.argv.indexOf('--json') >= 0;
const PHASE = (process.argv[2] || 'status').toLowerCase();

function rel(p) { return path.relative(ROOT, p).replace(/\\/g, '/'); }
function nowIso() { return new Date().toISOString(); }
function tsTag() { return nowIso().replace(/[:.]/g, '-'); }

function assertInProject(p) {
  const a = path.resolve(p);
  if (!(a === ROOT || a.startsWith(ROOT + path.sep))) throw new Error('OUT_OF_PROJECT: ' + a);
  for (const b of OFF_LIMITS) if (a.indexOf(b) >= 0) throw new Error('OFF_LIMITS: ' + a);
  return a;
}

function sha256(buf) { return crypto.createHash('sha256').update(buf).digest('hex'); }
function sha256File(p) { return sha256(fs.readFileSync(assertInProject(p))); }
function readJson(p, fallback) {
  try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch (e) { return fallback === undefined ? null : fallback; }
}
function writeJson(p, obj) {
  fs.mkdirSync(path.dirname(assertInProject(p)), { recursive: true });
  const tmp = p + '.tmp-' + process.pid;
  fs.writeFileSync(tmp, JSON.stringify(obj, null, 2) + '\n', 'utf8');
  fs.renameSync(tmp, p);
}
function tail(s, n) {
  const t = String(s || '');
  return t.length > n ? t.slice(-n) : t;
}
function stripAnsi(s) {
  return String(s || '').replace(/\x1b\[[0-9;]*m/g, '');
}

// ---------- 受保护文件：测试 / 门禁 / 验收标准 ----------
function listProtected() {
  const files = [];
  for (const f of fs.readdirSync(SERVER)) {
    if (/^test-.*\.js$/.test(f)) files.push(path.join(SERVER, f));
  }
  files.push(path.join(SERVER, 'package.json'));
  for (const f of ['verify-local.js', 'verify-browser.js', 'audit-reality.js', 'audit-ux.js', 'agent-loop.js']) {
    const p = path.join(ROOT, 'tools', f);
    if (fs.existsSync(p)) files.push(p);
  }
  const standard = path.join(ROOT, 'docs', '验收标准_v1.md');
  if (fs.existsSync(standard)) files.push(standard);
  return files.sort();
}

function snapshotProtected() {
  return listProtected().map(p => ({ path: rel(p), sha256: sha256File(p), bytes: fs.statSync(p).size }));
}

function checkTamper(baseline) {
  const oldMap = new Map((baseline.files || []).map(f => [f.path, f]));
  const nowList = snapshotProtected();
  const nowMap = new Map(nowList.map(f => [f.path, f]));
  const modified = [], deleted = [], added = [];
  for (const [p, old] of oldMap) {
    const cur = nowMap.get(p);
    if (!cur) deleted.push(p);
    else if (cur.sha256 !== old.sha256) modified.push(p);
  }
  for (const p of nowMap.keys()) if (!oldMap.has(p)) added.push(p);
  return { ok: modified.length === 0 && deleted.length === 0, modified, deleted, added };
}

function ensureBaseline(opts) {
  const o = opts || {};
  if (fs.existsSync(BASELINE) && !o.rebaseline) return readJson(BASELINE);
  const files = snapshotProtected();
  const b = {
    schema: 'agent-baseline/v1',
    createdAt: nowIso(),
    project: ROOT,
    reason: o.reason || (fs.existsSync(BASELINE) ? '未说明' : '首次建立基线'),
    files,
    digest: sha256(JSON.stringify(files))
  };
  writeJson(BASELINE, b);
  const history = path.join(REPORT_DIR, 'baseline-history.json');
  const arr = readJson(history, []);
  arr.push({ createdAt: b.createdAt, reason: b.reason, digest: b.digest, count: files.length });
  writeJson(history, arr);
  return b;
}

// ---------- 门禁 ----------
const GATES = [
  { id: 'npm-test', kind: 'npm', args: ['test'], cwd: SERVER, timeout: 900000,
    label: '完整测试链（全部套件）' },
  { id: 'verify-local', kind: 'node', args: ['tools/verify-local.js', '--json'], cwd: ROOT, timeout: 300000,
    label: '本地真机验收（真实进程/端口/重启）' },
  { id: 'verify-browser', kind: 'node', args: ['tools/verify-browser.js'], cwd: ROOT, timeout: 300000,
    label: '真实浏览器截图级验收' },
  { id: 'audit-reality', kind: 'node', args: ['tools/audit-reality.js', '--json'], cwd: ROOT, timeout: 180000,
    label: '生态真实性自检' },
  { id: 'audit-ux', kind: 'node', args: ['tools/audit-ux.js', '--json'], cwd: ROOT, timeout: 120000,
    label: '商业语言门禁' }
];

function extractFailures(output) {
  const lines = stripAnsi(output).split(/\r?\n/);
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    if (/❌|^\s*FAIL\b|失败项/.test(lines[i])) {
      const t = lines[i].trim().replace(/^❌\s*/, '').replace(/^FAIL\s*/, '');
      if (t && out.indexOf(t) < 0) out.push(t);
      if (out.length >= 30) break;
    }
  }
  return out;
}

function runGate(g) {
  const started = Date.now();
  let res;
  if (g.kind === 'npm') {
    const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
    res = spawnSync(npm, g.args, {
      cwd: g.cwd, encoding: 'utf8', timeout: g.timeout, windowsHide: true,
      shell: process.platform === 'win32',
      env: Object.assign({}, process.env, { OPC_AGENT: '1' })
    });
  } else {
    res = spawnSync(process.execPath, g.args, {
      cwd: g.cwd, encoding: 'utf8', timeout: g.timeout, windowsHide: true,
      env: Object.assign({}, process.env, { OPC_AGENT: '1' })
    });
  }
  const output = String(res.stdout || '') + '\n' + String(res.stderr || '');
  const exitCode = res.status === null ? -1 : res.status;
  return {
    id: g.id, label: g.label,
    command: g.kind === 'npm' ? ('npm ' + g.args.join(' ')) : ('node ' + g.args.join(' ')),
    cwd: rel(g.cwd),
    exitCode, ok: exitCode === 0 && !res.error,
    durationMs: Date.now() - started,
    error: res.error ? String(res.error.message || res.error) : null,
    failures: extractFailures(output),
    tail: tail(stripAnsi(output), 6000)
  };
}

// ---------- 交付态指纹：只查账号/会话/凭据文件，不读写业务数据 ----------
function deliveryLeaks() {
  const d = path.join(SERVER, 'data');
  if (!fs.existsSync(d)) return [];
  const names = ['users.json', 'sessions.json', '_superadmin-credentials.txt',
    'users.json.bak', 'sessions.json.bak'];
  return names.filter(f => fs.existsSync(path.join(d, f)));
}

// ---------- 报告 ----------
function reportPath(phase) { return path.join(REPORT_DIR, phase + '-' + tsTag() + '.json'); }
function latestPath(phase) { return path.join(REPORT_DIR, 'latest-' + phase + '.json'); }
function saveReport(phase, report) {
  writeJson(reportPath(phase), report);
  writeJson(latestPath(phase), report);
}

function printSummary(report) {
  const gates = report.gates || [];
  console.log('\n============================================================');
  console.log('阶段：' + report.phase + '　结论：' + report.verdict);
  console.log('起止：' + report.startedAt + ' → ' + report.finishedAt);
  if (gates.length) {
    console.log('门禁：' + gates.filter(g => g.ok).length + ' / ' + gates.length + ' 通过');
    for (const g of gates) {
      console.log((g.ok ? '  PASS  ' : '  FAIL  ') + g.label + '（' + g.command + '，' + Math.round(g.durationMs / 1000) + 's）');
      if (!g.ok) g.failures.slice(0, 8).forEach(f => console.log('         - ' + f));
    }
  }
  if (report.defects && report.defects.length) {
    console.log('\n缺陷清单：');
    report.defects.forEach(d => console.log('  [' + d.severity + '] ' + d.id + '：' + d.summary));
  }
  if (report.manual && report.manual.length) {
    console.log('\n人工待办（Agent 不能签收）：');
    report.manual.forEach(m => console.log('  [待办] ' + m.label));
  }
  if (report.verdict !== 'PASS' && report.verdict !== 'AUTOMATED_PASS_MANUAL_PENDING') {
    console.log('\n红灯未清，停止下一步。');
  }
  if (report.verdict === 'AUTOMATED_PASS_MANUAL_PENDING') {
    console.log('\n自动项已通过，但本步仍未签收；人工待办清零并由项目负责人签字后才算完成。');
  }
  console.log('报告已写入：' + rel(report._path || REPORT_DIR));
  console.log('============================================================\n');
}

function makeDefects(gates, tamper) {
  const defects = [];
  if (tamper && !tamper.ok) {
    for (const p of tamper.modified) defects.push({ id: 'TAMPER_MODIFIED', severity: 'critical', summary: '受保护文件被改：' + p });
    for (const p of tamper.deleted) defects.push({ id: 'TAMPER_DELETED', severity: 'critical', summary: '受保护文件被删：' + p });
  }
  for (const g of gates) {
    if (g.ok) continue;
    defects.push({
      id: 'GATE_' + g.id.toUpperCase().replace(/[^A-Z0-9]+/g, '_'),
      severity: 'critical',
      summary: g.label + ' 未通过（exit=' + g.exitCode + '）',
      evidence: g.failures.slice(0, 10)
    });
  }
  return defects;
}

// ---------- 三个角色 ----------
function runDetect() {
  const startedAt = nowIso();
  const baseline = ensureBaseline({ rebaseline: process.argv.indexOf('--rebaseline') >= 0, reason: argValue('--reason') });
  const tamper = checkTamper(baseline);
  const leaksBefore = deliveryLeaks();
  const gates = GATES.map(runGate);
  const leaksAfter = deliveryLeaks();
  const newLeaks = leaksAfter.filter(f => leaksBefore.indexOf(f) < 0);
  const defects = makeDefects(gates, tamper);
  if (newLeaks.length) defects.push({ id: 'DELIVERY_LEAK', severity: 'critical', summary: '门禁运行后交付态出现账号/会话文件：' + newLeaks.join(', ') });
  if (leaksAfter.length) defects.push({ id: 'DELIVERY_DIRTY', severity: 'critical', summary: '交付态本来就存在账号/会话文件：' + leaksAfter.join(', ') });
  const report = {
    schema: SCHEMA, phase: 'detect',
    startedAt, finishedAt: nowIso(), project: ROOT,
    baseline: { createdAt: baseline.createdAt, digest: baseline.digest, files: baseline.files.length },
    tamper, delivery: { before: leaksBefore, after: leaksAfter, newLeaks },
    gates, defects,
    summary: { gates: gates.length, passed: gates.filter(g => g.ok).length, failed: gates.filter(g => !g.ok).length },
    verdict: defects.length ? 'FAIL' : 'PASS',
    signoff: null,
    note: '检测阶段只发现问题，不签收；修复必须由修复员在隔离副本完成，再走 verify。'
  };
  report._path = reportPath('detect');
  saveReport('detect', report);
  return report;
}

function runVerify() {
  const startedAt = nowIso();
  const baseline = readJson(BASELINE);
  if (!baseline) throw new Error('还没有基线：先运行 node tools/agent-loop.js detect');
  const tamper = checkTamper(baseline);
  const leaksBefore = deliveryLeaks();
  const gates = GATES.map(runGate);
  const leaksAfter = deliveryLeaks();
  const newLeaks = leaksAfter.filter(f => leaksBefore.indexOf(f) < 0);
  const defects = makeDefects(gates, tamper);
  if (newLeaks.length) defects.push({ id: 'DELIVERY_LEAK', severity: 'critical', summary: '复核过程中交付态出现账号/会话文件：' + newLeaks.join(', ') });
  if (leaksAfter.length) defects.push({ id: 'DELIVERY_DIRTY', severity: 'critical', summary: '交付态存在账号/会话文件：' + leaksAfter.join(', ') });
  const detect = readJson(latestPath('detect'));
  const report = {
    schema: SCHEMA, phase: 'verify',
    startedAt, finishedAt: nowIso(), project: ROOT,
    baseline: { createdAt: baseline.createdAt, digest: baseline.digest, files: baseline.files.length },
    independentFromDetect: true,
    detectVerdict: detect ? detect.verdict : null,
    tamper, delivery: { before: leaksBefore, after: leaksAfter, newLeaks },
    gates, defects,
    summary: { gates: gates.length, passed: gates.filter(g => g.ok).length, failed: gates.filter(g => !g.ok).length },
    verdict: defects.length ? 'FAIL' : 'PASS',
    signoff: null,
    note: '复核阶段独立重跑，不采信检测阶段的自述；通过也不等于人工签收。'
  };
  report._path = reportPath('verify');
  saveReport('verify', report);
  return report;
}

const MANUAL_ITEMS = [
  { id: 'REAL_30', label: '3 个品类 × 10 条真实 Listing 全部签收（不得用合成样品凑数）' },
  { id: 'HUMAN_REVIEW', label: '审稿人逐条确认无误译、无曲解，并在质检单签字' },
  { id: 'OWNER_SIGN', label: '项目负责人签收；未签字、内容改动或核对码不符只能导出“未验收版”' },
  { id: 'AI_DECISION', label: '智能审稿是否纳入本步：当前决定为“不接，规则+人工”，不得对外说已有 AI 审稿' },
  { id: 'SANDBOX', label: '本地联调沙盘四段（平台字段 / 物流报价 / 收款对账 / 报关清单）跑通并带沙盘标记' },
  { id: 'PAID_3', label: '至少 3 个付费小单完成' }
];

function runAssess() {
  const detect = readJson(latestPath('detect'));
  const verify = readJson(latestPath('verify'));
  const manual = MANUAL_ITEMS.map(m => Object.assign({ status: 'PENDING' }, m));
  const automated = {
    detectPass: !!(detect && detect.verdict === 'PASS'),
    verifyPass: !!(verify && verify.verdict === 'PASS'),
    verifyAfterDetect: !!(detect && verify && new Date(verify.finishedAt) >= new Date(detect.finishedAt)),
    bothIndependent: !!(verify && verify.independentFromDetect === true),
    noTamper: !!(verify && verify.tamper && verify.tamper.ok),
    deliveryClean: deliveryLeaks().length === 0
  };
  const autoOk = Object.keys(automated).every(k => automated[k]);
  const report = {
    schema: SCHEMA, phase: 'assess',
    startedAt: nowIso(), finishedAt: nowIso(), project: ROOT,
    automated,
    manual,
    verdict: autoOk ? 'AUTOMATED_PASS_MANUAL_PENDING' : 'BLOCKED',
    approved: false,
    signoff: null,
    note: 'Agent 永远不自动签收。自动项通过只代表“可以请人验收”，不代表本步完成。'
  };
  report._path = reportPath('assess');
  saveReport('assess', report);
  return report;
}

function runStatus() {
  const d = readJson(latestPath('detect'));
  const v = readJson(latestPath('verify'));
  const a = readJson(latestPath('assess'));
  const report = {
    schema: SCHEMA, phase: 'status', at: nowIso(), project: ROOT,
    detect: d ? { verdict: d.verdict, finishedAt: d.finishedAt, failed: d.summary.failed } : null,
    verify: v ? { verdict: v.verdict, finishedAt: v.finishedAt, failed: v.summary.failed, tamper: v.tamper } : null,
    assess: a ? { verdict: a.verdict, approved: a.approved, manualPending: a.manual.filter(m => m.status === 'PENDING').length } : null,
    signoff: null
  };
  return report;
}

function argValue(name) {
  const i = process.argv.indexOf(name);
  if (i < 0) return '';
  return process.argv[i + 1] || '';
}

function main() {
  if (PHASE === 'detect') {
    if (process.argv.indexOf('--rebaseline') >= 0 && !argValue('--reason')) {
      throw new Error('重设基线必须写 --reason "为什么改测试/门禁/标准"');
    }
    const r = runDetect();
    if (JSON_OUT) console.log(JSON.stringify(r, null, 2)); else printSummary(r);
    process.exit(r.verdict === 'PASS' ? 0 : 1);
  }
  if (PHASE === 'verify') {
    const r = runVerify();
    if (JSON_OUT) console.log(JSON.stringify(r, null, 2)); else printSummary(r);
    process.exit(r.verdict === 'PASS' ? 0 : 1);
  }
  if (PHASE === 'assess') {
    const r = runAssess();
    if (JSON_OUT) console.log(JSON.stringify(r, null, 2)); else printSummary(r);
    const strict = process.argv.indexOf('--strict') >= 0;
    if (r.verdict === 'BLOCKED') process.exit(1);
    if (strict && r.manual.some(m => m.status === 'PENDING')) process.exit(2);
    process.exit(0);
  }
  if (PHASE === 'status') {
    const r = runStatus();
    if (JSON_OUT) console.log(JSON.stringify(r, null, 2)); else {
      console.log('检测：' + (r.detect ? r.detect.verdict + ' / ' + r.detect.finishedAt : '未运行'));
      console.log('复核：' + (r.verify ? r.verify.verdict + ' / ' + r.verify.finishedAt : '未运行'));
      console.log('验收：' + (r.assess ? r.assess.verdict + '（人工待办 ' + r.assess.manualPending + ' 项）' : '未运行'));
      console.log('签收：未自动签收（只能由项目负责人完成）');
    }
    process.exit(0);
  }
  console.error('未知阶段：' + PHASE + '（可用 detect / verify / assess / status）');
  process.exit(2);
}

module.exports = {
  ROOT, SCHEMA, GATES, MANUAL_ITEMS,
  assertInProject, listProtected, snapshotProtected, checkTamper,
  extractFailures, makeDefects, deliveryLeaks, runStatus
};

if (require.main === module) {
  try { main(); } catch (e) { console.error('AGENT_LOOP_ERROR: ' + e.message); process.exit(2); }
}
