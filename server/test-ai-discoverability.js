'use strict';
const audit = require('./ai-discoverability');
let pass = 0, fail = 0;
function ok(c, name, extra) { if (c) { pass++; console.log('  ✓ ' + name); } else { fail++; console.log('  ✗ ' + name + (extra !== undefined ? ' :: ' + JSON.stringify(extra).slice(0, 300) : '')); } }
console.log('\n== AI 搜索可发现性审计 ==\n');
ok(audit.FAILURE_MODES.length === 7, '登记 7 类被搜索遗漏的失败原因');
const ids = audit.FAILURE_MODES.map(x => x.id);
ok(['narrow-keyword-coverage', 'marketplace-bias', 'exact-sku-filtering', 'brand-name-bias', 'incomplete-mfi-verification', 'weak-manufacturer-discovery', 'premature-shortlist'].every(id => ids.includes(id)), '失败原因覆盖用户列出的全部 7 项');
ok(audit.auditOfficialSite('no-such-site').ok === false, '未知官网返回明确错误');

const r = audit.auditOfficialSite('cutetalkers');
ok(r.ok && r.name === 'CUTETALKERS' && r.counts.mitigated + r.counts.partial + r.counts.gap === 7, 'CUTETALKERS 审计输出 7 项结果', r.counts);
ok(r.counts.gap === 0 && r.counts.mitigated >= 4, '已消除严重缺口，至少 4 项达到缓解', r.counts);
const mode = id => r.modes.find(m => m.id === id);
ok(mode('narrow-keyword-coverage').status === 'mitigated' && mode('narrow-keyword-coverage').evidence.covered === mode('narrow-keyword-coverage').evidence.keywords, '宽泛品类关键词在公开页面全部可见覆盖');
ok(mode('marketplace-bias').status === 'mitigated' && mode('marketplace-bias').evidence.productEntities === 10 && mode('marketplace-bias').evidence.marketplaceLinks === false, '独立官网+完整 Product 实体连接自营商城，不依赖第三方 B2B 平台');
ok(mode('exact-sku-filtering').status === 'mitigated' && mode('exact-sku-filtering').evidence.seriesDirectory && mode('exact-sku-filtering').evidence.productsVisible && mode('exact-sku-filtering').evidence.itemListCount === 1, '按系列目录即可浏览全部型号，不依赖精确 SKU 搜索');
ok(mode('brand-name-bias').status === 'partial' && mode('brand-name-bias').evidence.alternateNameOrLegalName === false && /不要编造/.test(mode('brand-name-bias').action), '品牌别名/法定主体缺失如实标为 partial，不编造别名');
ok(mode('incomplete-mfi-verification').status === 'partial' && mode('incomplete-mfi-verification').evidence.honestyStatement === true && mode('incomplete-mfi-verification').evidence.unverifiedCertClaim === false, '无已核实 MFi/认证记录时不宣称，只说明按 SKU/批次可申请文件');
ok(mode('weak-manufacturer-discovery').status === 'partial' && mode('weak-manufacturer-discovery').evidence.qualityPage && mode('weak-manufacturer-discovery').evidence.processSteps >= 3 && mode('weak-manufacturer-discovery').evidence.verifiedCapabilitySignals.length === 0, '品控/资料页已连接，工厂/OEM/ODM 能力未经佐证不冒充');
ok(mode('premature-shortlist').status === 'mitigated' && mode('premature-shortlist').evidence.products === 10 && mode('premature-shortlist').evidence.productGraph === 10 && mode('premature-shortlist').evidence.aiJsonProducts === 10 && mode('premature-shortlist').evidence.llmsProducts === true && mode('premature-shortlist').evidence.sitemapAllPages === true, '全部 10 个型号同步出现在页面、结构化数据、ai.json、llms.txt 与 sitemap');
ok(r.modes.every(m => m.status && m.evidence && m.action), '每项结果都给出状态、证据与下一步动作');
ok(/不代表任何搜索引擎或 AI 大模型已经收录/.test(r.boundary), '审计明确不代表真实收录或排名');
const all = audit.auditAll();
ok(all.ok && all.sites.length >= 1 && all.sites[0].slug === 'cutetalkers' && all.failureModes.length === 7, '整站审计入口可用');
console.log('\n======== 结果：PASS ' + pass + ' / FAIL ' + fail + ' ========');
process.exit(fail ? 1 : 0);
