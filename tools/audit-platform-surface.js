'use strict';
// Local source index. Not a route fuzzer, coverage counter or an authorization test.
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
require('../server/test-setup');
require('../server/test-isolate');
const contracts = require('../server/contracts');
const dedicatedRoutes = require('../server/dedicated-routes');
const bus = require('../server/ecosystem-bus');
const { bootstrap, MODULES } = require('../server/ecosystem-bootstrap');
bootstrap();
const source = fs.readFileSync(path.join(root, 'server/platform-api.js'), 'utf8');
const lines = source.split(/\r?\n/);
const all = contracts.list();
const writes = all.filter(c => c.write);
const line = n => source.slice(0, n).split('\n').length;
const rows = [];
const fixed = [...source.matchAll(/req\.method === '(GET|POST|PUT|PATCH|DELETE)' && p === '([^']+)'/g)];
const diagnostics = new Set(['explore/diagnose', 'explore/preflight', 'explore/cost', 'explore/compliance', 'select/diagnose',
  'system/hashchain/verify', 'system/governance/evaluate', 'seo/audit', 'redline/scan', 'listing/build',
  'listing/review', 'flow/impact', 'logistics/quote', 'copy/seo-score', 'logistics/freight/quote']);
for (const m of fixed) {
  const [, method, route] = m;
  const start = line(m.index);
  const indent = lines[start-1].match(/^ */)[0];
  const chunk = [lines[start-1]];
  if (chunk[0].trimEnd().endsWith('{')) {
    for (let i = start; i < lines.length; i++) {
      chunk.push(lines[i]);
      if (lines[i].startsWith(indent + '}')) break;
    }
  }
  const block = chunk.join('\n');
  const kind = block.includes('doWrite(') ? 'doWrite' : block.includes('exec.write(') ? 'exec.write'
    : diagnostics.has(route.replace(/^\/api\//, '')) ? '计算/检查'
    : /^\/api\/auth\//.test(route) ? '身份专用'
    : route.endsWith('/webhook') || route.endsWith('/oauth/callback') ? '外部回调'
    : dedicatedRoutes[route] ? '专用:' + dedicatedRoutes[route].category
    : '未登记专用';
  const id = block.match(/contractId:\s*'([^']+)'/)?.[1];
  const contract = all.find(c => c.method === method && c.path === route);
  const match = id && contract?.id === id;
  if (method !== 'GET' || route.endsWith('/oauth/callback') || ['/api/auth/captcha','/api/auth/sso'].includes(route) || contract?.write) {
    rows.push({method, route, start, kind, id, match, contract});
  }
}
function dynamic(method, route, anchor, kind) {
  const n = lines.findIndex(l => l.includes(anchor));
  if (n === -1) throw Error('Missing dynamic route: ' + route);
  rows.push({method, route, start: n + 1, kind, dynamic: true});
}
dynamic('POST', '/api/shopify/compliance[/*]', "p === '/api/shopify/compliance'", '合规回调');
dynamic('POST', '/api/flow/confirm/:ticket', 'if (confirmMatch)', '买家一次性确认');
dynamic('GET', '/api/shopify/compliance/requests/:id/export', 'const compExportMatch', '导出并记状态');
const delivery = source.slice(source.indexOf("if (p.indexOf('/api/shopify/delivery/"), source.indexOf("p === '/api/shopify/jobs'"));
for (const action of new Set([...delivery.matchAll(/action === '([^']+)'/g)].map(m => m[1]))) {
  dynamic('POST', '/api/shopify/delivery/:id/' + action, "action === '" + action + "'", '交付专用');
}
const covered = rows.filter(r => r.match);
const missing = writes.filter(c => !covered.some(r => r.id === c.id));
const boundaries = writes.filter(c => !MODULES.some(m => m.id === c.module && m.boundaries.write.includes(c.target)));
const inconsistent = rows.filter(r => (r.id || ['exec.write','doWrite'].includes(r.kind)) && !r.match);
const dedicatedRows = rows.filter(r => r.kind.startsWith('专用:') || r.kind === '未登记专用');
const unclassified = rows.filter(r => r.kind === '未登记专用');
const testFiles = fs.readdirSync(path.join(root, 'server')).filter(f => /^test-.*\.js$/.test(f));
const badDedicatedRefs = Object.entries(dedicatedRoutes).flatMap(([route, meta]) =>
  (!meta || !meta.category || !meta.reason || !Array.isArray(meta.tests) || !meta.tests.length || meta.tests.some(t => !testFiles.includes(t))) ? [route] : []);
const unusedDedicated = Object.keys(dedicatedRoutes).filter(route => !rows.some(r => r.route === route));
const files = testFiles;
const testScript = require('../server/package.json').scripts.test;
const notRun = files.filter(f => !testScript.split(/\s+/).includes(f));
const doc = [];
const put = s => doc.push(s);
put('# 平台接口与契约核对表（本地工作树）\n');
put('运行 ' + '\x60node tools/audit-platform-surface.js --write\x60' + ' 生成；不联网，模块在隔离临时目录内注册。入口行号均指 server/platform-api.js。');
put('固定入口按 method 和路径字面量识别。表中列出全部固定非 GET、已知改变业务状态的 GET，以及手工识别的动态入口。未包含静态页面、会话续期、访问日志等通用副作用。');
put('“计算/检查”仅为主要用途，可能附带日志；“专用”表示入口未直接调用统一写执行器，并非断言没有校验、没有下游审计或一定有风险。路径与契约匹配也不证明全部字段、权限或回执正确。\n');
const stats = {fixed: fixed.length, post: fixed.filter(r => r[1] === 'POST').length, dynamic: rows.filter(r => r.dynamic).length,
  modules: MODULES.length, contracts: all.length, writes: writes.length, doWrite: rows.filter(r => r.kind === 'doWrite').length,
  execWrite: rows.filter(r => r.kind === 'exec.write').length, contractMatches: covered.length,
  unmatched: missing.length, boundaryExceptions: boundaries.length, handlerMissing: 0, testFiles: files.length, notRun,
  dedicated: dedicatedRows.length, unclassified: unclassified.length, badDedicatedRefs: badDedicatedRefs.length, unusedDedicated: unusedDedicated.length};
const ids = arr => arr.map(x => x.id).join('、') || '无';
put('## 注册表与实际总线\n');
put('|模块|声明能力数|有同名总线 handler|未找到同名 handler（可能由 API 直接调用）|声明写域|');
put('|---|---:|---:|---|---|');
for (const m of MODULES) {
  const absent = m.capabilities.filter(c => !bus.hasHandler(m.id, c));
  stats.handlerMissing += absent.length;
  put('|'+[m.id,m.capabilities.length,m.capabilities.length - absent.length,absent.join(', ') || '—',m.boundaries.write.join(', ') || '—'].join('|')+'|');
}
put('\n## 汇总\n');
put('固定入口 '+stats.fixed+'，其中 POST '+stats.post+'；另列动态模板 '+stats.dynamic+'。契约 '+stats.contracts+'，其中写契约 '+stats.writes+'；入口 doWrite '+stats.doWrite+'，直接 exec.write '+stats.execWrite+'，ID、动作及路径均一致 '+stats.contractMatches+'。');
put('- 未找到匹配入口的写契约：' + ids(missing));
put('- 注册表边界未直接列出该目标：' + ids(boundaries) + '（需对照实际边界层的内建规则）。');
put('- 统一入口契约不一致：' + (inconsistent.map(r => r.route).join('、') || '无'));
put('- 未登记分类的专用入口：' + (unclassified.map(r => r.route).join('、') || '无'));
put('- 专用入口登记中测试引用缺失/无效：' + (badDedicatedRefs.join('、') || '无') + '；登记但未匹配源码入口：' + (unusedDedicated.join('、') || '无') + '。');
put('- test-*.js 文件 '+files.length+'；npm test 未直接列名：'+(notRun.join('、') || '无')+'。列名不代表运行结果，详见复验报告。');
put('\n## 入口清单\n');
put('|行|方法|路径|入口类型|写契约（方法、路径与 ID）|模块 → 目标|');
put('|---:|---|---|---|---|---|');
for (const r of rows.sort((a,b) => a.start-b.start)) {
  const c = r.contract;
  put('|'+[r.start,r.method,r.route,r.kind,r.match ? r.id : r.id ? '需核对 '+r.id : '—',c ? c.module+' → '+c.target : '—'].join('|')+'|');
}
const target = path.join(root, 'docs/audit/2026-12-19-routes.md');
const output = doc.join('\n')+'\n';
if (process.argv.includes('--write')) fs.writeFileSync(target, output);
if (process.argv.includes('--check') && (!fs.existsSync(target) || fs.readFileSync(target, 'utf8').replace(/\r\n/g,'\n') !== output)) {
  console.error('入口清单已变化，请重新生成并复核。');
  process.exitCode = 1;
}
console.log(JSON.stringify(stats));
if (!contracts.selftest().ok || inconsistent.length || missing.length || boundaries.length || unclassified.length || badDedicatedRefs.length || unusedDedicated.length || stats.dynamic !== 14 || notRun.some(f => f !== 'test-setup.js')) process.exitCode = 1;
