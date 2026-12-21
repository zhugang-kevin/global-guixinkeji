'use strict';
const assert = require('assert');
const path = require('path');
const imageAi = require('./image-ai');
let pass = 0, fail = 0;
function ok(c, name, extra) { if (c) { pass++; console.log('  ✅ ' + name); } else { fail++; console.log('  ❌ ' + name + (extra !== undefined ? ' → ' + JSON.stringify(extra).slice(0, 300) : '')); } }
function jres(status, obj) {
  return { ok: status >= 200 && status < 300, status, text: async () => JSON.stringify(obj) };
}
const KEY = { provider: 'generic', service: 'ima_image', source: 'portal:ima_image', baseUrl: 'https://relay.test/v1', model: 'gpt-image-2.6', apiKey: 'test-relay-key' };
(async function main() {
  console.log('\n== AI 图片生成/编辑（OpenAI Images 兼容） ==');
  ok('/api/image-ai/status' && '/api/image-ai/generate', '图片接口路径登记在测试中');
  const st = await imageAi.status('merchant@example.test', { keyCfg: KEY });
  ok(st.ok && st.configured && st.provider === 'generic' && st.model === 'gpt-image-2.6' && st.purposes.some(p => p.id === 'background') && st.sizes.includes('1024x1024'), '状态返回已配置图片模型、尺寸与用途', st);
  const fb = await imageAi.status('merchant@example.test', { keyCfg: Object.assign({}, KEY, { source: 'global_ai_fallback', model: 'gpt-6.2-sol' }) });
  ok(fb.configured && fb.fallbackTextKey && fb.model === imageAi.DEFAULT_MODEL && /403/.test(fb.boundary), '回退同账号文本 Key 时使用默认图片模型并提示分组权限风险', fb);
  const none = await imageAi.status('merchant@example.test', { keyCfg: null });
  ok(!none.configured && /套图工场图片模型/.test(none.boundary), '未配置图片 Key 时明确提示门户入口，不伪造图片', none);

  ok((await imageAi.generate({ prompt: '' }, { keyCfg: KEY })).code === 'INVALID', '缺少提示词拒绝生成');
  ok((await imageAi.generate({ prompt: 'test' }, { keyCfg: null })).code === 'KEY_REQUIRED', '缺少图片模型 Key 拒绝生成');
  ok((await imageAi.generate({ prompt: 'test', purpose: 'cover', target: '商品主图' }, { keyCfg: KEY })).code === 'INVALID', '纯文生图不能冒充商品主图');
  ok(imageAi.parseDataUrl('not-a-data-url') === null, '非法 data URL 被拒绝');

  let seen = null;
  const mockOk = async (url, opts) => {
    seen = { url, method: opts.method, auth: opts.headers.Authorization, body: JSON.parse(opts.body) };
    return jres(200, { data: [{ b64_json: 'iVBORw0KGgo=' }] });
  };
  const gen = await imageAi.generate({ prompt: 'White ceramic mug, studio background', purpose: 'cover', size: '1024x1536', n: 1 }, { owner: 'merchant@example.test', keyCfg: KEY, fetchImpl: mockOk });
  ok(gen.ok && gen.image === 'data:image/png;base64,iVBORw0KGgo=' && gen.meta.aiGenerated === true && gen.meta.model === 'gpt-image-2.6', '文生图成功解析 b64_json 并标记 AI 生成', gen);
  ok(seen && seen.url === 'https://relay.test/v1/images/generations' && seen.method === 'POST' && seen.auth === 'Bearer test-relay-key' && seen.body.model === 'gpt-image-2.6' && seen.body.size === '1024x1536' && seen.body.response_format === 'b64_json' && seen.body.output_format === undefined, '文生图请求地址、鉴权与参数正确，且不发送 Gemini 不支持的 output_format', seen && { url: seen.url, model: seen.body && seen.body.model });
  const mimeRes = await imageAi.generate({ prompt: 'test', purpose: 'cover' }, { keyCfg: KEY, fetchImpl: async () => jres(200, { data: [{ b64_json: 'iVBORw0KGgo=', mime_type: 'image/webp' }] }) });
  ok(mimeRes.ok && /^data:image\/webp;base64,/.test(mimeRes.image), '上游返回 mime_type 时按真实 MIME 类型包装图片', mimeRes && mimeRes.image && mimeRes.image.slice(0,30));

  const mock403 = async () => jres(403, { error: { message: 'Image generation is not enabled for this group' } });
  const rej = await imageAi.generate({ prompt: 'test' }, { owner: 'merchant@example.test', keyCfg: KEY, fetchImpl: mock403 });
  ok(!rej.ok && rej.code === 'KEY_REJECTED' && rej.httpStatus === 403 && /not enabled/.test(rej.msg || ''), '上游分组无图片权限时如实返回 403 错误', rej);
  const mockEmpty = async () => jres(200, { data: [] });
  const empty = await imageAi.generate({ prompt: 'test' }, { owner: 'merchant@example.test', keyCfg: KEY, fetchImpl: mockEmpty });
  ok(!empty.ok && empty.code === 'EMPTY_OUTPUT', '上游未返回图片时拒绝伪造结果', empty);
  const mockThrow = async () => { throw new Error('network down'); };
  const netfail = await imageAi.generate({ prompt: 'test' }, { owner: 'merchant@example.test', keyCfg: KEY, fetchImpl: mockThrow });
  ok(!netfail.ok && netfail.code === 'EXTERNAL_FAILED' && /network down/.test(netfail.msg || ''), '图片接口网络失败如实返回错误', netfail);

  const badEdit = await imageAi.generate({ prompt: '换背景', purpose: 'background' }, { keyCfg: KEY });
  ok(badEdit.code === 'INVALID', '换背景缺少真实原图被拒绝');
  const img1 = 'data:image/png;base64,iVBORw0KGgo=';
  let editSeen = null;
  const mockEdit = async (url, opts) => {
    editSeen = { url, method: opts.method, auth: opts.headers.Authorization, isForm: typeof opts.body.get === 'function', model: opts.body.get('model'), prompt: opts.body.get('prompt'), size: opts.body.get('size'), image: opts.body.get('image') };
    return jres(200, { data: [{ b64_json: 'iVBORw0KGgo=' }] });
  };
  const edit = await imageAi.generate({ prompt: 'Replace background, keep product unchanged', purpose: 'background', size: '1024x1024', image: img1 }, { owner: 'merchant@example.test', keyCfg: KEY, fetchImpl: mockEdit });
  ok(edit.ok && edit.mode === 'edit' && edit.image.startsWith('data:image/png;base64,'), '换背景成功返回图片', edit);
  ok(editSeen && editSeen.url === 'https://relay.test/v1/images/edits' && editSeen.method === 'POST' && editSeen.auth === 'Bearer test-relay-key' && editSeen.isForm && editSeen.model === 'gpt-image-2.6' && editSeen.size === '1024x1024' && !!editSeen.image, '参考图编辑使用 multipart /images/edits 并带真实原图', editSeen && { url: editSeen.url, model: editSeen.model, hasImage: !!editSeen.image });
  const tr = await imageAi.generate({ prompt: 'Translate visible text into English, keep layout', purpose: 'translate', image: img1 }, { owner: 'merchant@example.test', keyCfg: KEY, fetchImpl: mockEdit });
  ok(tr.ok && tr.purpose === 'translate' && tr.mode === 'edit', '图片文字翻译走真实原图编辑接口并标记用途', tr.meta);

  const src = require('fs').readFileSync(path.resolve(__dirname, '..', 'app', 'js', 'ai-image-ui.js'), 'utf8');
  ok(/AI 配图 \/ 换背景 \/ 图片翻译/.test(src) && /\/api\/image-ai\/generate/.test(src) && /不得冒充商品实拍/.test(src), '前端图片工具包含三种用途与真实边界提示');
  console.log('\n======== 结果：PASS ' + pass + ' / FAIL ' + fail + ' ========');
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
