'use strict';
/* 运行：node tools/audit-ai-discoverability.js [--json]
   只检查本地公开页面、结构化数据与发现入口；不代表任何 AI 平台已收录或排名。 */
const path = require('path');
const audit = require(path.join(__dirname, '..', 'server', 'ai-discoverability'));

const report = audit.auditAll();
if (process.argv.includes('--json')) {
  console.log(JSON.stringify(report, null, 2));
} else {
  console.log('AI 搜索可发现性审计（本地页面与结构化数据，不代表真实收录/排名）');
  for (const site of report.sites) {
    console.log('\n' + site.name + ' — ' + site.url);
    console.log('  已缓解 ' + site.counts.mitigated + ' / 部分 ' + site.counts.partial + ' / 缺口 ' + site.counts.gap);
    for (const m of site.modes) {
      console.log('  [' + m.status + '] ' + m.reason + ' (' + m.id + ')');
      if (m.status !== 'mitigated') console.log('      → ' + m.action);
    }
    console.log('  边界：' + site.boundary);
  }
}
process.exit(report.ok ? 0 : 1);
