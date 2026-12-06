// ============================================================
// test-reality-audit.js — 把 tools/audit-reality.js 纳入全量测试链
// ------------------------------------------------------------
// 用户要求「计划 → 执行 → 检查 → 验证 → 发布」闭环：自检器必须常驻，
// 不能只在人工想起来时跑一次。本套件只做一件事：调用自检器并把 49 项
// 机器判定逐项转成断言；任一 FAIL 即让 npm test 非零退出（绝不假绿）。
// ============================================================
const { spawnSync } = require('child_process');
const path = require('path');

const tool = path.join(__dirname, '..', 'tools', 'audit-reality.js');
const r = spawnSync(process.execPath, [tool, '--json'], { encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 });

let report;
try { report = JSON.parse(r.stdout); }
catch (e) {
  console.error('❌ 真实性自检器未能返回合法 JSON');
  console.error('stdout:', String(r.stdout || '').slice(0, 600));
  console.error('stderr:', String(r.stderr || '').slice(0, 600));
  process.exit(1);
}

let pass = 0, fail = 0, last = '';
for (const it of report.results) {
  if (it.group !== last) { console.log('\n[' + it.group + ']'); last = it.group; }
  if (it.ok) { pass++; console.log('  ✅', it.name, it.detail ? '→ ' + it.detail : ''); }
  else { fail++; console.log('  ❌', it.name, '→', it.detail); }
}
console.log('\n' + '='.repeat(58));
console.log('生态真实性自检：' + pass + ' 通过 / ' + fail + ' 失败（共 ' + report.total + ' 项）');
console.log('='.repeat(58));
process.exit(fail ? 1 : 0);
