'use strict';

/* copy-engine 契约测试：全部离线（注入假模型），不发任何外部请求。
   要点：类型/字段/模式校验、润色需已有文本、分类只来自注册表、
   AI 输出命中禁用宣称必须丢弃、长度与 alt 规则给警告、prompt 携带技能规则。 */

const path = require('path');
let eng;
try {
  eng = require(path.resolve(__dirname, 'copy-engine.js'));
} catch (e) {
  console.error('加载失败：' + e.message);
  process.exit(1);
}

let pass = 0;
let fail = 0;
function ok(cond, name, detail) {
  if (cond) { pass += 1; console.log('  PASS ' + name); }
  else { fail += 1; console.log('  FAIL ' + name + (detail === undefined ? '' : '   [' + String(detail).slice(0, 240) + ']')); }
}

function fakeModel(text) {
  return async () => ({ ok: true, text, usage: {}, model: 'fake-model', ps: null });
}

(async () => {
  const base = { owner: 'm@example.com', type: 'product', field: 'title', mode: 'write', source: { title: 'Tibetan incense sticks', material: 'juniper' } };

  console.log('1) 入参校验');
  ok((await eng.generate(Object.assign({}, base, { type: 'video' }))).code === 'TYPE_UNSUPPORTED', '未知内容类型被拒');
  ok((await eng.generate(Object.assign({}, base, { field: 'subtitle' }))).code === 'FIELD_UNSUPPORTED', '未知字段被拒');
  ok((await eng.generate(Object.assign({}, base, { mode: 'translate' }))).code === 'MODE_UNSUPPORTED', '未知模式被拒');
  ok((await eng.generate(Object.assign({}, base, { mode: 'polish', source: {} }))).code === 'EXISTING_REQUIRED', '润色缺现有文本被拒');

  console.log('2) 分类只来自注册表');
  {
    const r = await eng.generate({ owner: 'm@example.com', type: 'product', field: 'category', mode: 'write', source: { title: 'Tibetan incense sticks in a holder', desc: 'incense' } });
    ok(r.ok && /Incense/.test(r.text) && r.aiVerified === false, '命中注册表分类', r.text || JSON.stringify(r));
    const taxo = require(path.resolve(__dirname, '..', 'docs', 'shopify-taxonomy-subset.json'));
    ok(taxo.categories.some((c) => c.name === r.text), '结果是注册表里的完整分类名');
  }
  {
    const r = await eng.generate({ owner: 'm@example.com', type: 'product', field: 'category', mode: 'write', source: { title: 'Acme widget turbo', desc: 'zzz qqq' } });
    ok(r.ok && r.text === '' && /未自动填充/.test((r.warnings || []).join(' ')), '匹配不到就空着并说明', JSON.stringify(r.warnings));
  }

  console.log('3) 生成成功与警告');
  {
    const r = await eng.generate(base, { callModel: fakeModel('Juniper Tibetan Incense Sticks | DORJEA') });
    ok(r.ok && r.aiVerified === true && /Juniper/.test(r.text), 'AI 文本返回');
    ok(r.contract && r.contract.label === '商品标题', '携带字段契约');
  }
  {
    const r = await eng.generate(base, { callModel: fakeModel('short') });
    ok(r.ok && r.warnings.some((w) => w.includes('偏短')), '长度警告生效', JSON.stringify(r.warnings));
  }

  console.log('4) 禁用宣称必须丢弃');
  {
    const r = await eng.generate(base, { callModel: fakeModel('This incense is certified pure.') });
    ok(!r.ok && r.code === 'REDLINE_BLOCKED' && r.aiVerified === false, 'certified 被拦截', r.code);
  }
  {
    const r = await eng.generate(base, { callModel: fakeModel('Buy now and feel the calm of the himalayas.') });
    ok(!r.ok && r.code === 'REDLINE_BLOCKED', 'Buy now 被拦截', r.code);
  }

  console.log('5) prompt 携带技能规则与源事实');
  {
    const p = eng.buildPrompt({ type: 'product', field: 'meta_description', mode: 'polish', source: { existing: 'Old text', material: 'juniper' }, locale: 'en-US' });
    ok(/Swap Test/.test(p), 'meta 描述含 Swap Test 规则');
    ok(/Write the final output in English \(en\)/.test(p), '语言约束使用联合国六种语言白名单');
    ok(eng.buildPrompt({ type: 'product', field: 'meta_description', mode: 'write', source: { title: 'X' }, locale: 'zh-CN' }).includes('Chinese (zh-CN)'), '中文生成提示');
    ok(/Old text/.test(p), '润色携带现有文本');
    ok(/MODE: polish/.test(p), '润色模式声明');
    const p2 = eng.buildPrompt({ type: 'product', field: 'content', mode: 'write', source: { title: 'X' } });
    ok(/invent/i.test(p2) && /certified/.test(p2), '反编造与禁用词清单在 prompt 中');
  }

  console.log('5b) 语言白名单只允许联合国六种官方语言');
  {
    for (const code of ['ar', 'zh-CN', 'en', 'fr', 'ru', 'es']) {
      const p = eng.buildPrompt({ type: 'product', field: 'title', mode: 'write', source: { title: 'X' }, locale: code });
      ok(/Write the final output in/.test(p), '支持 ' + code);
    }
    const bad = await eng.generate(Object.assign({}, base, { locale: 'ja-JP' }), { callModel: fakeModel('hello') });
    ok(!bad.ok && bad.code === 'LANGUAGE_UNSUPPORTED', '日语被拒绝', bad.code);
    const alias = await eng.generate(Object.assign({}, base, { locale: 'en-US' }), { callModel: fakeModel('Juniper sticks for daily use') });
    ok(alias.ok && alias.locale === 'en', '旧英语别名规范到 en', alias.locale);
  }

  console.log('6) 模型输出解析');
  {
    ok(eng.parseModelText('{"text":"Hello"}') === 'Hello', '严格 JSON');
    ok(eng.parseModelText('```json\n{"text":"Hello2"}\n```') === 'Hello2', '带围栏 JSON');
    ok(eng.parseModelText('plain words') === 'plain words', '纯文本兜底');
  }

  console.log('7) alt 规则');
  {
    ok(eng.altWarnings('DSC_0123.JPG').some((w) => w.includes('文件名')), '文件名占位被标');
    ok(eng.altWarnings('photo').some((w) => w.includes('泛化')), '泛化词被标');
    ok(eng.altWarnings('x'.repeat(130)).some((w) => w.includes('125')), '超长被标');
    ok(eng.altWarnings('incense incense incense incense incense incense incense').some((w) => w.includes('堆砌')), '堆砌被标');
    ok(eng.altWarnings('Crimson incense sticks in a brass holder').length === 0, '合格 alt 无警告');
  }

  console.log('8) 无 Key 不冒充 AI');
  {
    const r = await eng.generate(base); // 未注入 callModel 且无 keyCfg
    ok(!r.ok && r.code === 'KEY_REQUIRED', '缺模型 Key 明确报错', r.code);
  }

  console.log('9) 平台路由接线');
  {
    const fs = require('fs');
    const apiSrc = fs.readFileSync(path.resolve(__dirname, 'platform-api.js'), 'utf8');
    ok(apiSrc.includes("p === '/api/copy/generate'"), '路由 POST /api/copy/generate 已挂载');
    ok(/copyEngine\.generate\(/.test(apiSrc), '路由调用 copy-engine.generate');
    ok(/require\('\.\/copy-engine'\)/.test(apiSrc), 'platform-api 已引入 copy-engine');
    ok(/aiKey\.resolveAiKey\(ctxBase\.owner\)/.test(apiSrc), '路由走门户 BYOK Key 解析');
  }

  console.log('\nChecks: ' + (pass + fail) + '  PASS: ' + pass + '  FAIL: ' + fail);
  if (fail) process.exit(1);
})().catch((e) => {
  console.error('测试自身异常：' + (e && e.stack));
  process.exit(1);
});
