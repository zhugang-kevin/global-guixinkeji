// ============================================================
// test-ux-language.js — 把 tools/audit-ux.js 纳入全量测试链
// ------------------------------------------------------------
// 为什么这条必须常驻：
// 这个系统服务的是不懂电商、不懂电脑的普通人。界面上只要冒出一个
// 「契约 / 哈希链 / 租户 / JSON / verified=false」，用户就看不懂、不敢用，
// 产品立刻退回成"技术人员的后台"。语言标准必须像测试一样被机器守住，
// 不能靠下次改代码的人自觉。
//
// 本套件只做一件事：调用语言门禁，把每项机器判定转成断言；
// 任一 FAIL 即让 npm test 非零退出。同时打印违规明细，便于直接定位。
// ============================================================
const { spawnSync } = require('child_process');
const path = require('path');

const tool = path.join(__dirname, '..', 'tools', 'audit-ux.js');
const r = spawnSync(process.execPath, [tool, '--json'], { encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 });

let report;
try { report = JSON.parse(r.stdout); }
catch (e) {
  console.error('❌ 商业语言门禁未能返回合法 JSON');
  console.error('stdout:', String(r.stdout || '').slice(0, 600));
  console.error('stderr:', String(r.stderr || '').slice(0, 600));
  process.exit(1);
}

let pass = 0, fail = 0, last = '';

// 反空集恒真：门禁自身检查项若被删空，pass 会变成 0 而 fail 也是 0，
// 看起来「全绿」其实什么都没查。这里先卡一个下限。
if (!(report.total >= 15) || !Array.isArray(report.results) || report.results.length === 0) {
  console.log('  ❌ 门禁检查项数量异常（total=' + report.total + '）：疑似检查被删空，不能算通过');
  process.exit(1);
}

for (const it of report.results) {
  if (it.group !== last) { console.log('\n[' + it.group + ']'); last = it.group; }
  if (it.ok) { pass++; console.log('  ✅', it.name, it.detail ? '→ ' + it.detail : ''); }
  else { fail++; console.log('  ❌', it.name, '→', it.detail); }
}

const vs = report.violations || [];
if (vs.length) {
  console.log('\n—— 违规明细（前 40 条）——');
  vs.slice(0, 40).forEach(v => {
    console.log('  ' + v.file + ':' + v.line + '  [' + v.word + ']  ' + v.text);
  });
  if (vs.length > 40) console.log('  … 另有 ' + (vs.length - 40) + ' 处');
}

console.log('\n' + '='.repeat(58));
console.log('商业语言门禁：' + pass + ' 通过 / ' + fail + ' 失败（共 ' + report.total + ' 项）');
console.log('='.repeat(58));
process.exit(fail ? 1 : 0);
