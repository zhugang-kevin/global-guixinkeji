'use strict';
/* 外部 AI 搜索 / 搜索索引可见度实测适配器。
   不使用抓取搜索引擎结果页的方式；只调用有官方 API 的服务。
   未配置密钥、接口失败或没有返回目标 URL 时，不会伪造“已收录/已引用”。
   注意：Google AI Overviews / ChatGPT 实际回答取决于账号、地区和模型版本；本模块只记录
   配置的官方 API 在本次查询中的真实返回，不代表所有用户或所有平台的结果。 */
const PROVIDERS = {
  perplexity: { label: 'Perplexity API', env: ['PERPLEXITY_API_KEY'], kind: 'ai-answer' },
  openai: { label: 'OpenAI Responses API（含 web_search 工具）', env: ['OPENAI_API_KEY'], kind: 'ai-answer' },
  bing: { label: 'Bing Web Search API（搜索索引）', env: ['BING_SEARCH_V2_KEY'], kind: 'search-index' },
  google: { label: 'Google Custom Search JSON API（搜索索引，不等同 AI Overviews）', env: ['GOOGLE_CSE_KEY', 'GOOGLE_CSE_CX'], kind: 'search-index' }
};
const BOUNDARY = '只记录通过官方 API 实际返回的答案/链接，不代表所有用户、地区或 Google AI Overviews 的展示；未配置或调用失败会如实标记，不伪造收录或引用。';

function envValue(env, name) { return String((env || process.env)[name] || '').trim(); }
function providerStatus(env) {
  const e = env || process.env;
  const rows = Object.keys(PROVIDERS).map(id => {
    const p = PROVIDERS[id];
    const configured = p.env.every(k => !!envValue(e, k));
    return { id, label: p.label, kind: p.kind, configured, envRequired: p.env.filter(k => !envValue(e, k)).length ? p.env : [] };
  });
  rows.push({ id: 'google_ai_overviews', label: 'Google AI Overviews', kind: 'manual-only', configured: false, note: 'Google 没有公开的 AI Overviews 引用查询 API，本系统不伪造该项结果；只能通过 Google Search Console/搜索索引与人工查询另行取证。' });
  return { ok: true, providers: rows, boundary: BOUNDARY };
}
function normalizeUrl(raw) {
  try { const u = new URL(String(raw || '').trim()); if (!/^https?:$/.test(u.protocol)) return null; return u; } catch { return null; }
}
function targetMentioned(targetUrl, text, citations) {
  const u = normalizeUrl(targetUrl);
  if (!u) return false;
  const host = u.hostname.toLowerCase().replace(/^www\./, '');
  const path = (u.pathname || '/').toLowerCase().replace(/\/+$/, '') || '/';
  const cites = Array.isArray(citations) ? citations : [];
  for (const raw of cites) {
    const c = normalizeUrl(raw);
    if (!c) continue;
    const ch = c.hostname.toLowerCase().replace(/^www\./, '');
    if (ch !== host) continue;
    const cp = (c.pathname || '/').toLowerCase();
    if (path === '/' || cp.indexOf(path) === 0) return true;
  }
  const hay = String(text || '').toLowerCase();
  if (path === '/') return new RegExp('(^|[^a-z0-9.-])' + host.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(/|\\b)', 'i').test(hay);
  return hay.indexOf(host + path) >= 0;
}
function parseAiText(data) {
  if (!data || typeof data !== 'object') return { text: '', citations: [] };
  if (Array.isArray(data.choices) && data.choices[0] && data.choices[0].message) {
    const content = data.choices[0].message.content;
    const text = typeof content === 'string' ? content : Array.isArray(content) ? content.map(x => x && x.text || '').join('\n') : '';
    const cites = [];
    if (Array.isArray(data.citations)) cites.push(...data.citations);
    if (Array.isArray(data.search_results)) cites.push(...data.search_results.map(x => x && x.url).filter(Boolean));
    return { text: String(text).slice(0, 4000), citations: Array.from(new Set(cites.map(String).filter(x => /^https?:\/\//i.test(x)))) };
  }
  if (Array.isArray(data.output)) {
    let text = '';
    const cites = [];
    for (const item of data.output) {
      if (item && typeof item.content === 'string') text += item.content + '\n';
      if (item && Array.isArray(item.content)) {
        for (const c of item.content) {
          if (!c) continue;
          if (typeof c.text === 'string') text += c.text + '\n';
          if (Array.isArray(c.annotations)) for (const a of c.annotations) {
            const u = a && a.url || (a && a.url_citation && a.url_citation.url);
            if (u && /^https?:\/\//i.test(u)) cites.push(u);
          }
        }
      }
    }
    return { text: text.trim().slice(0, 4000), citations: Array.from(new Set(cites)) };
  }
  if (typeof data.output_text === 'string') return { text: data.output_text.slice(0, 4000), citations: [] };
  return { text: '', citations: [] };
}

async function check(providerId, input, opts) {
  const id = String(providerId || '').trim().toLowerCase();
  const p = PROVIDERS[id];
  const o = opts || {};
  const env = o.env || process.env;
  const fetchImpl = o.fetchImpl || global.fetch;
  const query = String(input && input.query || '').trim().slice(0, 400);
  const targetUrl = String(input && input.url || '').trim();
  if (!p) return { ok: false, code: 'UNKNOWN_PROVIDER', msg: '未知外部可见度提供方: ' + providerId };
  if (!query) return { ok: false, code: 'QUERY_REQUIRED', msg: '请填写真实查询词' };
  if (!p.env.every(k => !!envValue(env, k))) return { ok: false, code: 'NO_CREDENTIAL', provider: id, msg: '未配置 ' + p.label + ' 的官方 API 凭证（需要环境变量：' + p.env.join(', ') + '）' };
  const timeout = Math.max(5000, Math.min(Number(o.timeoutMs) || 25000, 60000));
  try {
    if (id === 'perplexity') {
      const key = envValue(env, 'PERPLEXITY_API_KEY');
      const r = await fetchImpl('https://api.perplexity.ai/chat/completions', {
        method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key },
        body: JSON.stringify({ model: o.model || envValue(env, 'PERPLEXITY_MODEL') || 'sonar', messages: [{ role: 'user', content: query }], return_citations: true }),
        signal: AbortSignal.timeout(timeout)
      });
      if (!r.ok) return { ok: false, code: r.status === 401 ? 'AUTH_FAILED' : 'EXTERNAL_FAILED', provider: id, httpStatus: r.status, msg: p.label + ' 返回 HTTP ' + r.status + '，未取得可见度结果' };
      const data = await r.json();
      if (data && data.error) return { ok: false, code: 'EXTERNAL_FAILED', provider: id, msg: p.label + ' 返回业务错误' };
      const parsed = parseAiText(data);
      return { ok: true, provider: id, kind: p.kind, query, url: targetUrl, answer: parsed.text, citations: parsed.citations, mentioned: targetMentioned(targetUrl, parsed.text, parsed.citations), checkedAt: new Date().toISOString(), boundary: BOUNDARY };
    }
    if (id === 'openai') {
      const key = envValue(env, 'OPENAI_API_KEY');
      const model = o.model || envValue(env, 'OPENAI_VISIBILITY_MODEL') || 'gpt-4o-mini';
      const r = await fetchImpl('https://api.openai.com/v1/responses', {
        method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key },
        body: JSON.stringify({ model, input: query, tools: [{ type: 'web_search' }] }),
        signal: AbortSignal.timeout(timeout)
      });
      if (!r.ok) return { ok: false, code: r.status === 401 ? 'AUTH_FAILED' : 'EXTERNAL_FAILED', provider: id, httpStatus: r.status, msg: p.label + ' 返回 HTTP ' + r.status + '，未取得可见度结果' };
      const data = await r.json();
      if (data && data.error) return { ok: false, code: 'EXTERNAL_FAILED', provider: id, msg: p.label + ' 返回业务错误' };
      const parsed = parseAiText(data);
      return { ok: true, provider: id, kind: p.kind, query, url: targetUrl, model, answer: parsed.text, citations: parsed.citations, mentioned: targetMentioned(targetUrl, parsed.text, parsed.citations), checkedAt: new Date().toISOString(), boundary: BOUNDARY };
    }
    if (id === 'bing') {
      const key = envValue(env, 'BING_SEARCH_V2_KEY');
      const q = targetUrl ? ('site:' + (normalizeUrl(targetUrl) || {}).hostname + ' ' + query) : query;
      const r = await fetchImpl('https://api.bing.microsoft.com/v7.0/search?q=' + encodeURIComponent(q) + '&count=10&mkt=en-US', { headers: { 'Ocp-Apim-Subscription-Key': key }, signal: AbortSignal.timeout(timeout) });
      if (!r.ok) return { ok: false, code: r.status === 401 ? 'AUTH_FAILED' : 'EXTERNAL_FAILED', provider: id, httpStatus: r.status, msg: p.label + ' 返回 HTTP ' + r.status + '，未取得搜索索引结果' };
      const data = await r.json();
      const values = data && data.webPages && Array.isArray(data.webPages.value) ? data.webPages.value : [];
      const urls = values.map(x => String(x && x.url || '')).filter(Boolean);
      return { ok: true, provider: id, kind: p.kind, query: q, url: targetUrl, resultCount: Number(data && data.webPages && data.webPages.totalEstimatedMatches || urls.length), urls, mentioned: targetMentioned(targetUrl, '', urls), checkedAt: new Date().toISOString(), boundary: BOUNDARY };
    }
    if (id === 'google') {
      const key = envValue(env, 'GOOGLE_CSE_KEY'), cx = envValue(env, 'GOOGLE_CSE_CX');
      const q = targetUrl ? ('site:' + (normalizeUrl(targetUrl) || {}).hostname + ' ' + query) : query;
      const r = await fetchImpl('https://www.googleapis.com/customsearch/v1?key=' + encodeURIComponent(key) + '&cx=' + encodeURIComponent(cx) + '&q=' + encodeURIComponent(q) + '&num=10', { signal: AbortSignal.timeout(timeout) });
      if (!r.ok) return { ok: false, code: r.status === 401 || r.status === 403 ? 'AUTH_FAILED' : 'EXTERNAL_FAILED', provider: id, httpStatus: r.status, msg: p.label + ' 返回 HTTP ' + r.status + '，未取得搜索索引结果' };
      const data = await r.json();
      const items = data && Array.isArray(data.items) ? data.items : [];
      const urls = items.map(x => String(x && x.link || '')).filter(Boolean);
      return { ok: true, provider: id, kind: p.kind, query: q, url: targetUrl, resultCount: Number(data && data.searchInformation && data.searchInformation.totalResults || urls.length), urls, mentioned: targetMentioned(targetUrl, '', urls), checkedAt: new Date().toISOString(), boundary: BOUNDARY + ' Google Custom Search 不是 Google AI Overviews 引用接口。' };
    }
  } catch (e) {
    return { ok: false, code: 'EXTERNAL_FAILED', provider: id, msg: p.label + ' 请求失败或超时：' + String(e && e.message || e).slice(0, 140) };
  }
  return { ok: false, code: 'UNKNOWN_PROVIDER', provider: id, msg: '不支持的外部可见度提供方' };
}

module.exports = { PROVIDERS, BOUNDARY, providerStatus, check, targetMentioned, parseAiText };
