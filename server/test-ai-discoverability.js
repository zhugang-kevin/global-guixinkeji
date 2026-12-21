'use strict';
const fs = require('fs');
const path = require('path');
const audit = require('./ai-discoverability');
const legalPages = require('./legal-pages');
const growthSystem = require('./growth-system');
const landingPages = require('./landing-pages');
const discovery = require('./public-discovery');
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

const contractPath = path.resolve(__dirname, '..', 'docs', 'audit', 'ai-discoverability-contract.json');
const contract = JSON.parse(fs.readFileSync(contractPath, 'utf8'));
ok(contract.failureModes.length === 7 && contract.failureModes.every(m => {
  const match = audit.FAILURE_MODES.find(x => x.id === m.id);
  return match && match.reason === m.reason && m.requirement;
}), '可执行契约与审计器的 7 类失败原因一致');
ok(contract.discoveryFiles.singleSourceOfTruth === true && contract.discoveryFiles.generator === 'server/public-discovery.js' && /Markdown link/i.test(contract.discoveryFiles.llmsLinkPolicy), '契约锁定发现文件单一来源与 llms.txt Markdown 链接格式');
ok(/17/.test(contract.discoveryFiles.robotsPolicy) && /\/api\//.test(contract.discoveryFiles.robotsPolicy), '契约锁定 17 个爬虫名单与 /api/ 禁止抓取');
ok(contract.entityRequirements.platformOrganization.alternateNames.includes('上饶规芯科技') && contract.entityRequirements.merchantOfficialSite.verifiedAliasesOnly === true, '契约要求公司别名且禁止编造未核实商家别名');
ok(/verified/i.test(contract.entityRequirements.merchantOfficialSite.externalEvidencePolicy) && /conflict/i.test(contract.entityRequirements.merchantOfficialSite.externalEvidencePolicy), '契约定义外部证据与冲突处理口径');
ok(Array.isArray(contract.knownVerifiedGaps) && contract.knownVerifiedGaps.length >= 4 && contract.knownVerifiedGaps.some(g => g.id === 'mfi-certificate') && contract.knownVerifiedGaps.some(g => g.id === 'external-ai-citation-monitor'), '契约明确记录 MFi/工厂/别名/外部 AI 引用四类未核实缺口');
ok(contract.qa.tests.every(t => fs.existsSync(path.resolve(__dirname, '..', t))), '契约引用的 QA 测试文件真实存在');

function orgNodesOf(html) {
  const out = [];
  for (const m of String(html).matchAll(/<script[^>]+application\/ld\+json[^>]*>([\s\S]*?)<\/script>/g)) {
    const obj = JSON.parse(m[1]);
    for (const n of (obj['@graph'] || [obj])) if (n && n['@type'] === 'Organization') out.push(n);
  }
  return out;
}
const legalOrg = orgNodesOf(legalPages.privacy())[0];
const growthOrg = orgNodesOf(growthSystem.render())[0];
const landingOrg = orgNodesOf(landingPages.renderGallery())[0];
ok(legalOrg && growthOrg && landingOrg && legalOrg['@id'] === 'https://global.guixinkeji.cn/#organization' && growthOrg['@id'] === legalOrg['@id'] && landingOrg['@id'] === legalOrg['@id'], '中英文平台页面共享同一 Organization @id');
ok(legalOrg.name === legalPages.COMPANY && growthOrg.name.includes('上饶规芯科技') && legalOrg.alternateName.includes('上饶规芯科技') && legalOrg.alternateName.includes('Guixin Technology'), '英文/中文页面使用对应实体名称并共享已核实别名');
ok([legalOrg, growthOrg, landingOrg].every(o => Array.isArray(o.sameAs) && o.sameAs.includes('https://guixinkeji.cn') && Array.isArray(o.knowsAbout) && o.knowsAbout.length >= 5), '平台 Organization 一致包含官方域名 sameAs 与业务主题 knowsAbout');
const platformApiSrc = fs.readFileSync(path.join(__dirname, 'platform-api.js'), 'utf8');
ok(platformApiSrc.includes("p === '/ai.txt'") && discovery.aiTxt().includes('[llms.txt](') && JSON.parse(discovery.aiJson()).aiTxt === discovery.BASE_URL + '/ai.txt', '公开服务同时提供 ai.txt/ai.json/llms.txt 且彼此链接');
console.log('\n======== 结果：PASS ' + pass + ' / FAIL ' + fail + ' ========');
process.exit(fail ? 1 : 0);
