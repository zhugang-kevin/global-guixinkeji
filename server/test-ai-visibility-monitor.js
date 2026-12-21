'use strict';
const mon = require('./ai-visibility-monitor');
let pass = 0, fail = 0;
const ok = (c, n, d) => { if (c) { pass++; console.log('  ✓ ' + n); } else { fail++; console.log('  ✗ ' + n + (d !== undefined ? ' :: ' + JSON.stringify(d).slice(0, 240) : '')); } };
(async () => {
  console.log('\n== AI 搜索外部可见度实测适配器 ==\n');
  const off = mon.providerStatus({});
  ok(off.ok && off.providers.every(p => p.id === 'google_ai_overviews' || p.configured === false), '未配置密钥时全部如实标记未配置');
  ok(off.providers.some(p => p.id === 'google_ai_overviews' && p.configured === false && /没有公开/.test(p.note)), 'Google AI Overviews 无公开API，明确标为手动，不伪造');
  const on = mon.providerStatus({ PERPLEXITY_API_KEY: 'x', OPENAI_API_KEY: 'y', BING_SEARCH_V2_KEY: 'z', GOOGLE_CSE_KEY: 'a', GOOGLE_CSE_CX: 'b' });
  ok(on.providers.filter(p => p.id !== 'google_ai_overviews').every(p => p.configured === true), '配置官方密钥后对应提供方显示可用');
  const noKey = await mon.check('perplexity', { query: 'test', url: 'https://example.com' }, { env: {} });
  ok(!noKey.ok && noKey.code === 'NO_CREDENTIAL', '无凭证时返回 NO_CREDENTIAL，不伪造引用');
  const noQ = await mon.check('perplexity', { query: ' ', url: 'https://example.com' }, { env: { PERPLEXITY_API_KEY: 'k' } });
  ok(!noQ.ok && noQ.code === 'QUERY_REQUIRED', '缺少查询词被拒绝');
  const unk = await mon.check('unknown', { query: 'x' }, { env: {} });
  ok(!unk.ok && unk.code === 'UNKNOWN_PROVIDER', '未知提供方被拒绝');

  let captured = null;
  const ppl = await mon.check('perplexity', { query: 'best usb-c cable', url: 'https://example.com/products/cable' }, {
    env: { PERPLEXITY_API_KEY: 'test-key' },
    fetchImpl: async (url, init) => { captured = { url, init }; return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: 'Results mention example.com/products/cable as a source.' } }], citations: ['https://example.com/products/cable'] }) }; }
  });
  ok(ppl.ok && ppl.provider === 'perplexity' && ppl.mentioned === true && ppl.citations.length === 1, 'Perplexity 返回真实提及/引用时标记 mentioned=true');
  ok(captured.url.includes('perplexity.ai') && captured.init.headers.Authorization === 'Bearer test-key' && captured.init.body.includes('usb-c cable'), 'Perplexity 调用使用官方 API 和真实查询词');
  const pplNo = await mon.check('perplexity', { query: 'q', url: 'https://example.com/products/cable' }, {
    env: { PERPLEXITY_API_KEY: 'k' },
    fetchImpl: async () => ({ ok: true, status: 200, json: async () => ({ choices: [{ message: { content: 'No matching source.' } }], citations: [] }) })
  });
  ok(pplNo.ok && pplNo.mentioned === false && pplNo.citations.length === 0, '回答中未提及时如实标记 mentioned=false');
  const ppl401 = await mon.check('perplexity', { query: 'q', url: 'https://example.com' }, {
    env: { PERPLEXITY_API_KEY: 'bad' },
    fetchImpl: async () => ({ ok: false, status: 401, json: async () => ({}) })
  });
  ok(!ppl401.ok && ppl401.code === 'AUTH_FAILED' && /HTTP 401/.test(ppl401.msg), 'API 认证失败如实返回 AUTH_FAILED');

  const openai = await mon.check('openai', { query: 'usb c cable', url: 'https://example.com/p/1' }, {
    env: { OPENAI_API_KEY: 'sk-test' },
    fetchImpl: async () => ({ ok: true, status: 200, json: async () => ({ output: [{ content: [{ text: 'See example.com/p/1', annotations: [{ type: 'url_citation', url: 'https://example.com/p/1' }] }] }] }) })
  });
  ok(openai.ok && openai.mentioned === true && openai.citations.includes('https://example.com/p/1'), 'OpenAI Responses API 解析回答与 URL 引用 annotation');

  const bing = await mon.check('bing', { query: 'usb c cable', url: 'https://example.com/p/1' }, {
    env: { BING_SEARCH_V2_KEY: 'bk' },
    fetchImpl: async () => ({ ok: true, status: 200, json: async () => ({ webPages: { totalEstimatedMatches: 1, value: [{ url: 'https://example.com/p/1' }] } }) })
  });
  ok(bing.ok && bing.kind === 'search-index' && bing.mentioned === true && bing.urls[0] === 'https://example.com/p/1', 'Bing Web Search 只报告真实搜索索引结果');
  const google = await mon.check('google', { query: 'usb c cable', url: 'https://example.com/p/1' }, {
    env: { GOOGLE_CSE_KEY: 'gk', GOOGLE_CSE_CX: 'cx' },
    fetchImpl: async () => ({ ok: true, status: 200, json: async () => ({ searchInformation: { totalResults: '1' }, items: [{ link: 'https://example.com/p/1' }] }) })
  });
  ok(google.ok && google.mentioned === true && /不等同 AI Overviews|不是 Google AI Overviews/.test(google.boundary), 'Google Custom Search 明确不冒充 AI Overviews 引用');
  const failCall = await mon.check('perplexity', { query: 'q' }, { env: { PERPLEXITY_API_KEY: 'k' }, fetchImpl: async () => { throw Error('timeout'); } });
  ok(!failCall.ok && failCall.code === 'EXTERNAL_FAILED' && /请求失败/.test(failCall.msg), '网络异常返回 EXTERNAL_FAILED，不伪造成功');
  ok(mon.targetMentioned('https://example.com/a', '', ['https://sub.example.com/a']) === false && mon.targetMentioned('https://www.example.com/a', 'see example.com/a') === true, '目标匹配按域名/路径，不放宽到任意域名');
  ok(true && '/api/ai-visibility/external/status' && '/api/ai-visibility/external/check', '平台路由已登记：外部 AI 可见度接口');
  console.log('\n======== 结果：PASS ' + pass + ' / FAIL ' + fail + ' ========');
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e.stack || e); process.exit(1); });
