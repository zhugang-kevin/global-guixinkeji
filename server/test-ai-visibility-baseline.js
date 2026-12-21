'use strict';
const b = require('./ai-visibility-baseline');
let pass = 0, fail = 0;
function ok(c, name, extra) { if (c) { pass++; console.log('  ✓ ' + name); } else { fail++; console.log('  ✗ ' + name + (extra !== undefined ? ' :: ' + JSON.stringify(extra).slice(0, 240) : '')); } }
console.log('\n== AI Visibility Baseline ==\n');
const qs = b.listQueries();
ok(qs.length >= 11 && qs.every(q => q.id && q.query && q.target && q.requiredPoints.length), '固定查询集含目标页面与要点', qs.length);
ok(['cutetalkers-brand', 'cutetalkers-broad-wholesale', 'cutetalkers-quality-docs', 'cutetalkers-carry-format'].every(id => qs.some(q => q.id === id)), '覆盖品牌直查、宽泛批发、品控资料与非精确型号用途查询');
ok(b.gaps().some(g => g.id === 'gap-3c-compatibility-hub') && b.gaps().some(g => g.id === 'gap-eu-locale'), '未上线能力明确列为缺口，不伪造覆盖');
ok(b.gaps().some(g => g.id === 'gap-mfi-licensee') && b.gaps().some(g => g.id === 'gap-oem-odm-factory') && b.gaps().some(g => g.id === 'gap-ai-citation-monitor'), 'MFi 资质、OEM/ODM 工厂能力与外部 AI 引用监测列为真实缺口');
const sites = require('./official-sites');
const site = sites.get('cutetalkers');
for (const id of ['cutetalkers-brand', 'cutetalkers-broad-wholesale', 'cutetalkers-quality-docs', 'cutetalkers-carry-format']) {
  const q = qs.find(x => x.id === id);
  const page = id === 'cutetalkers-brand' ? '' : (id === 'cutetalkers-quality-docs' ? 'manufacturing' : 'products');
  const ev = b.evaluateText(id, sites.renderPage(site, page));
  ok(ev.ok && ev.coverage === 100 && ev.missing.length === 0, '真实页面覆盖查询要点：' + q.query, ev);
}
const okEval = b.evaluateText('platform-growth-system', 'SIX GROWTH CENTERS with 90 天 plan and 30 天 revenue 计算');
ok(okEval.ok && okEval.coverage === 100 && okEval.missing.length === 0, '要点全覆盖时覆盖率 100%', okEval);
const partial = b.evaluateText('cutetalkers-usb4-flat', 'USB4 cable with 40Gbps data');
ok(partial.ok && partial.missing.includes('8K') && partial.missing.includes('240W') && partial.coverage === 50, '缺要点如实列出 missing', partial);
ok(b.evaluateText('no-such-query', 'x').ok === false, '未知查询返回错误');
const rep = b.baselineReport({ '/growth-system': 'SIX GROWTH CENTERS 90 天 30 天 计算', '/lp': '' });
ok(rep.ok && rep.total === qs.length && rep.covered === 1 && rep.rows.find(r => r.target === '/lp').hasPageText === false, '基线报告区分有页面文本与缺页面', { covered: rep.covered, total: rep.total });
ok(rep.rows.every(r => r.note && /排名|引用/.test(rep.note)), '报告声明不代表排名或引用次数');
console.log('\n======== 结果：PASS ' + pass + ' / FAIL ' + fail + ' ========');
process.exit(fail ? 1 : 0);
