'use strict';
/* GEO / AEO / AIEO 写作质量与自动博客生成接入测试（离线，注入假模型）。 */
const fs = require('fs');
const path = require('path');
require('./test-setup');
const quality = require('./geo-content-quality');
const eng = require('./copy-engine');

let pass = 0, fail = 0;
function ok(cond, name, detail) {
  if (cond) { pass++; console.log('  ✅ ' + name); }
  else { fail++; console.log('  ❌ ' + name + (detail === undefined ? '' : ' → ' + String(detail).slice(0, 300))); }
}

const GOOD_ARTICLE = [
  'A stoneware tea bowl is a durable daily vessel for tea drinkers who want a simple cup for home use. The direct answer is to check the clay body, the listed measurements and the intended use before choosing a bowl.',
  '',
  '## What material is the stoneware tea bowl made of?',
  '',
  'The confirmed material is stoneware clay. The bowl is wheel thrown and hand finished, so the product page should state those exact production facts rather than generic claims.',
  '',
  '## What are the measurements of the stoneware tea bowl?',
  '',
  'The listed measurement is 12 cm in diameter. Check that number against your usual tea tray or shelf before ordering, and confirm the final shipping details at checkout.',
  '',
  '## What is the stoneware tea bowl used for?',
  '',
  'The confirmed use is daily tea service. Keep the description tied to that use case, explain the limitations that come from the provided facts and skip promises the product details do not support.'
].join('\n');

function fakeModel(text) {
  return async () => ({ ok: true, text, usage: { promptTokens: 10, completionTokens: 20 }, model: 'fake-geo-model', ps: null });
}

(async () => {
  console.log('\n[质量检查：结构与表达]');
  const full = quality.qualityReport(GOOD_ARTICLE, { title: 'Stoneware Tea Bowl Guide', pageType: 'guide' });
  ok(full.ok && full.score >= 90 && full.passed === full.total, '回答优先、问句小标题与独立回答块全部满足', JSON.stringify(full.checks.filter(c => !c.ok)));
  ok(full.questionHeadings >= 3 && full.headingCount >= 3 && full.wordCount >= 80, '统计问句小标题、章节与词数');
  ok(full.checks.find(c => c.id === 'page_type_structure').ok === true && full.pageType === 'guide', '文章类型结构检查生效');
  const slop = [
    "In today's fast-paced world, many companies want to delve into the ever-evolving landscape of commerce.",
    'This is a seamless and cutting-edge solution that will elevate your workflow to the next level.',
    '',
    '## Overview',
    '',
    'Experts say this is a common approach. Experts say this is a common approach. Experts say this is a common approach.',
    '',
    '## Conclusion',
    '',
    'In conclusion, no matter what you choose, this overview should help your team understand the general idea and move forward with more confidence.'
  ].join('\n');
  const bad = quality.qualityReport(slop, { title: 'Stoneware Tea Bowl Guide', pageType: 'guide' });
  ok(bad.score < 60 && bad.checks.some(c => c.id === 'answer_first' && !c.ok), '空泛开场和无回答块被扣分');
  ok(bad.fillerHits.some(x => /空泛开场/.test(x)) && bad.fillerHits.some(x => /空泛营销词/.test(x)) && bad.fillerHits.some(x => /无来源归因/.test(x)), '空泛套话与无来源归因被识别');
  ok(bad.checks.find(c => c.id === 'question_headings' && !c.ok) && bad.checks.find(c => c.id === 'standalone_answers' && !c.ok), '缺少问句小标题与可独立引用回答块被标出');
  ok(bad.checks.find(c => c.id === 'no_repetition' && !c.ok), '重复句子被标出');
  const longPara = 'word '.repeat(170).trim();
  ok(quality.qualityReport(longPara, {}).checks.find(c => c.id === 'short_paragraphs' && !c.ok), '超长段落被提醒');
  ok(quality.qualityReport('## H2 only\n\n' + GOOD_ARTICLE, { title: 'Porcelain Teapot Guide' }).checks.find(c => c.id === 'entity_early' && !c.ok), '标题主题词未出现在开头 100 词被提醒');
  ok(quality.qualityReport('## Skip\n\n### Deep\n\nsome words here for testing the hierarchy check.', {}).checks.find(c => c.id === 'heading_hierarchy' && c.ok), 'H2→H3 层级合法');
  ok(quality.qualityReport('## Skip\n\n#### Deep\n\nsome words here for testing the hierarchy check.', {}).checks.find(c => c.id === 'heading_hierarchy' && !c.ok), 'H2→H4 跳级被提醒');
  ok(quality.normalizePageType('comparison') === 'comparison' && quality.normalizePageType('nope') === '', '文章类型白名单校验');
  ok(/只检查结构与表达质量/.test(full.note) && /不代表搜索排名/.test(full.note), '质量报告声明不代表排名或引用保证');

  console.log('\n[自动博客生成：prompt 与质量提醒]');
  const articlePrompt = eng.buildPrompt({ type: 'article', field: 'content', mode: 'write', locale: 'en', source: { title: 'Stoneware Tea Bowl', desc: 'Stoneware clay bowl for daily tea service.' }, pageType: 'comparison', targetPrompt: 'How do I compare stoneware tea bowls for daily use?' });
  ok(/GEO \/ AEO \/ AIEO answer-engine rules/.test(articlePrompt), '文章正文 prompt 携带 GEO/AEO/AIEO 写作规则');
  ok(/Put the direct answer in the first 40-60 words/.test(articlePrompt) && /question-style H2/.test(articlePrompt) && /Do not invent statistics/.test(articlePrompt), '回答优先、问句小标题、反编造写入 prompt');
  ok(/Page type: comparison/.test(articlePrompt) && /comparison table only from supplied facts/.test(articlePrompt), '文章类型框架进入 prompt');
  ok(/Target GEO user question \(context only, never evidence\): How do I compare/.test(articlePrompt), '目标 GEO 提问只作上下文而非事实来源');
  const productPrompt = eng.buildPrompt({ type: 'product', field: 'title', mode: 'write', source: { title: 'Bowl' } });
  ok(!/GEO \/ AEO \/ AIEO answer-engine rules/.test(productPrompt) && !/Page type:/.test(productPrompt), '非长文写作字段不被 GEO 长文规则干扰');
  const generated = await eng.generate({ owner: 'geo@example.test', type: 'article', field: 'content', mode: 'write', locale: 'en', pageType: 'guide', targetPrompt: 'What should I check before buying a stoneware tea bowl?', source: { title: 'Stoneware Tea Bowl', desc: 'A stoneware clay bowl for daily tea service.', material: 'stoneware clay', measurements: '12 cm', use: 'daily tea service' } }, { callModel: fakeModel(GOOD_ARTICLE) });
  ok(generated.ok && generated.quality && generated.quality.score >= 90 && generated.quality.pageType === 'guide', '文章生成返回结构与表达质量报告');
  const sloppy = await eng.generate({ owner: 'geo@example.test', type: 'article', field: 'content', mode: 'write', locale: 'en', pageType: 'guide', source: { title: 'Stoneware Tea Bowl', desc: 'A stoneware clay bowl for daily tea service.' } }, { callModel: fakeModel(slop) });
  ok(sloppy.ok && sloppy.warnings.some(w => /GEO\/AEO 写作提醒/.test(w)) && sloppy.quality.score < 60, '低质量输出给出 GEO/AEO 结构提醒而不是假称完美');
  const blocked = await eng.generate({ owner: 'geo@example.test', type: 'article', field: 'content', mode: 'write', locale: 'en', pageType: 'comparison', source: { title: 'Stoneware Tea Bowl', desc: 'A stoneware clay bowl.' } }, { callModel: fakeModel('Certified stoneware bowl with 99 cm size.') });
  ok(!blocked.ok && blocked.code === 'REDLINE_BLOCKED', 'GEO 规则不会绕过原有禁用词与编造检查');
  const apiSrc = fs.readFileSync(path.join(__dirname, 'platform-api.js'), 'utf8');
  ok(/pageType:\s*b\.pageType/.test(apiSrc) && /targetPrompt:\s*b\.targetPrompt/.test(apiSrc), 'copy 生成路由传递文章类型与目标提问');
  const uiSrc = fs.readFileSync(path.join(__dirname, '..', 'app', 'js', 'editorial.js'), 'utf8');
  ok(uiSrc.includes('cp_page_type') && uiSrc.includes('cp_target_prompt') && uiSrc.includes('pageType: kind'), '内容工场文章界面提供类型与目标提问并随生成提交');

  console.log('\n============================================');
  console.log('GEO/AEO/AIEO 写作质量：通过 ' + pass + ' / 失败 ' + fail);
  console.log('============================================');
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e && e.stack || e); process.exit(1); });
