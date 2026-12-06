// ============================================================
// test-preflight.js — 出海可行性预评估（诊断+成本+合规合成）
// ============================================================
require('./test-setup');
const { dataDir: DATA } = require('./test-isolate');
const http = require('http');
const path = require('path');
const { server } = require('./platform-api');
const core = require('./explore-core');
let pass = 0, fail = 0;
function ok(c, msg, extra) { if (c) { pass++; console.log('  ✅ ' + msg); } else { fail++; console.log('  ❌ ' + msg + (extra === undefined ? '' : ' → ' + extra)); } }
let PORT = 0;
function req(method, p, body) {
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? null : Buffer.from(JSON.stringify(body), 'utf8');
    const headers = payload ? { 'Content-Type': 'application/json', 'Content-Length': payload.length } : {};
    const r = http.request({ host: '127.0.0.1', port: PORT, path: p, method, headers }, (res) => {
      let buf = ''; res.setEncoding('utf8'); res.on('data', c => buf += c); res.on('end', () => { let j = null; try { j = JSON.parse(buf); } catch { j = { _raw: buf }; } resolve({ status: res.statusCode, body: j }); });
    });
    r.on('error', reject); if (payload) r.write(payload); r.end();
  });
}
(async () => {
  await new Promise(r => server.listen(0, '127.0.0.1', r)); PORT = server.address().port;
  const base = { budgetCny: 30000, hoursPerWeek: 25, hasSupply: true, hasEntity: true, factoryPriceCny: 30, priceUsd: 20, fxRate: 7.2, freightCny: 8, packagingCny: 2, platformFeeRate: 10, paymentFeeRate: 1, adCnyPerOrder: 5, returnRate: 5, destCountry: 'US', platform: 'Etsy' };

  const high = await req('POST', '/api/explore/preflight', Object.assign({}, base, { productName: '锂电池音箱', category: '带电 锂电池 音箱' }));
  ok(high.status === 200 && high.body.ok && high.body.verdict === 'no_go' && high.body.blockers.some(x => /认证/.test(x)), '高监管品类缺认证判 no_go', JSON.stringify(high.body.blockers));

  const good = await req('POST', '/api/explore/preflight', Object.assign({}, base, { productName: '手工编织篮', category: '手工 编织 家居' }));
  ok(good.status === 200 && good.body.ok && good.body.verdict !== 'no_go' && good.body.cost && good.body.cost.profit > 0, '普通手作品可进入准备/小单试', good.body.verdict + ':' + (good.body.cost && good.body.cost.profit));
  const amazonReview = core.channelDiagnosis({ channel: 'amazon', storeStage: 'operating', storeUrl: 'https://example.com/item' });
  const etsyReview = core.channelDiagnosis({ channel: 'etsy', storeStage: 'operating', storeUrl: 'https://example.com/item' });
  ok(amazonReview.checks.join('|') !== etsyReview.checks.join('|') && amazonReview.checks.some(x => /ASIN/.test(x)), '不同渠道有独立核查项');
  ok(amazonReview.evidenceLevel === 'link_submitted_unchecked' && !amazonReview.canJudgeConversion && !amazonReview.canJudgeActualProfit && amazonReview.missing.some(x => /Business Reports/.test(x)), '只有链接不判断转化和实际利润');
  ok(core.channelDiagnosis({ channel: 'unknown' }).status === 'unsupported', '未知渠道不套用通用平台结论');
  ok(core.channelDiagnosis({ channel: '抖音' }).channel === 'douyin' && core.channelDiagnosis({ channel: 'TikTok Shop' }).channel === 'tiktok_shop', '抖音电商与 TikTok Shop 分开');
  ok(core.channelDiagnosis({ channel: 'shein', storeStage: 'operating' }).missing.length === 2, '经营资料缺失时明确列出补充材料');

  const loss = await req('POST', '/api/explore/preflight', Object.assign({}, base, { productName: '亏本杯', category: '手工 家居', priceUsd: 2 }));
  ok(loss.status === 200 && loss.body.verdict === 'no_go' && loss.body.blockers.some(x => /毛利/.test(x)), '负利润判 no_go', JSON.stringify(loss.body.blockers));

  const missing = await req('POST', '/api/explore/preflight', { category: '手工 编织', budgetCny: 30000, hoursPerWeek: 25, hasSupply: true, hasEntity: true, destCountry: 'US', platform: 'Etsy' });
  ok(missing.status === 200 && missing.body.verdict === 'caution' && missing.body.cautions.some(x => /成本/.test(x)), '缺成本数据只能 caution', JSON.stringify(missing.body.cautions));
  ok(missing.body.canJudgeProfit === false && /无法判断/.test(missing.body.financialConclusion || ''), '缺成本不给出能否赚钱结论', missing.body.financialConclusion);
  ok(missing.body.cautions.filter(x => /无法判断/.test(x)).length === 1, '缺成本提示不重复', JSON.stringify(missing.body.cautions));

  const industrialInput = { category: '工业零部件 机加工 五金件', budgetCny: 30000, hoursPerWeek: 25, hasSupply: true, hasEntity: true, destCountry: 'US', platform: 'Alibaba' };
  const industrialDiag = core.diagnose(industrialInput);
  const industrial = core.preflight(Object.assign({}, industrialInput, { factoryPriceCny: 30, priceUsd: 20, fxRate: 7.2, freightCny: 8, packagingCny: 2, platformFeeRate: 10, paymentFeeRate: 1, adCnyPerOrder: 5, returnRate: 5 }));
  ok(industrialDiag.categoryRisk === 'medium' && industrialDiag.verdict === 'try', '工业零部件已识别为中风险且可小单试', industrialDiag.categoryRisk + ':' + industrialDiag.verdict);
  ok(!/贵金属/.test(industrialDiag.categoryNote || ''), '「五金件」不被误判成贵金属首饰', industrialDiag.categoryNote);
  ok(industrial.verdict === 'go', '同等条件下预评估不再给冲突结论', industrial.verdict + ':' + JSON.stringify(industrial.cautions));
  ok(industrial.tasks.length > 0 && industrial.tasks.every(x => x.action && x.owner && x.evidence), '预评估输出可执行任务单', JSON.stringify(industrial.tasks));

  const toy = core.preflight({ category: '蓝牙儿童玩具', budgetCny: 30000, hoursPerWeek: 25, hasSupply: true, hasEntity: true, destCountry: 'US', platform: 'Amazon', factoryPriceCny: 30, priceUsd: 20, fxRate: 7.2 });
  const toyCerts = toy.compliance.items.filter(i => i.id.startsWith('cert-')).map(i => i.title).join('|');
  ok(toy.compliance.categoryRisk === 'high' && /UN38\.3|MSDS/.test(toyCerts) && /CPC|EN71/.test(toyCerts), '蓝牙儿童玩具合并带电与儿童安全要求', toyCerts);
  const toyItems = toy.compliance.items.filter(i => i.id.startsWith('cert-'));
  ok(toyItems.every(i => i.reviewer && i.sourceStatus), '每条认证都有核验人与来源状态');
  ok(toyItems.some(i => /UN38\.3/.test(i.title) && /^https:\/\//.test(i.sourceUrl || '')), 'UN38.3 登记官方来源链接');
  ok(toyItems.some(i => /CPC/.test(i.title) && /cpsc\.gov/.test(i.sourceUrl || '')), 'CPC 指向 CPSC 官方页面');
  ok(toy.compliance.responsibilities && toy.compliance.responsibilities.merchant.some(x => /检测报告/.test(x)), '明确材料由商家提供');
  ok(toyItems.every(i => i.providedBy === 'merchant'), '认证材料责任归商家，不转嫁平台');
  ok(toy.verdict === 'no_go', '高风险复合品类缺认证判 no_go', JSON.stringify(toy.blockers));

  const noDest = core.compliance({ category: '蓝牙儿童玩具' });
  const certItems = noDest.items.filter(i => i.id.startsWith('cert-'));
  ok(certItems.length > 0 && certItems.every(i => i.level === 'unconfirmed'), '未选目的国时认证项全部标待确认', certItems.map(i => i.id + ':' + i.level).join(','));
  ok(!noDest.items.some(i => i.id.startsWith('cert-') && i.level === 'mandatory'), '未选目的国不把认证写成强制');

  const badCost = core.preflight({ category: '手工 编织', budgetCny: 30000, hoursPerWeek: 25, hasSupply: true, hasEntity: true, destCountry: 'US', priceUsd: 20, fxRate: 7.2, factoryPriceCny: -1 });
  ok(badCost.verdict === 'caution' && badCost.canJudgeProfit === false && badCost.blockers.length === 0, '成本数据无效不误判为亏本', JSON.stringify(badCost.blockers));

  console.log(`\n出海预评估：${pass} 通过 / ${fail} 失败（共 ${pass + fail} 项）\n`);
  server.close(); process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); try { server.close(); } catch {} process.exit(1); });
