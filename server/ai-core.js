// ============================================================
// ai-core.js — AI 增强层（可插拔 provider + 输出强制校验 + 成本透明）
// ------------------------------------------------------------
// 反"假 AI"设计原则：
//   1) 没有大模型凭证时**不冒充**：明确返回 provider='rules'（规则模板），
//      并置 aiVerified=false，UI 与 API 都必须原样透出该标记。
//   2) 有凭证时走**真实 HTTP 调用**（零依赖 https），记录 usage 与
//      实际 token 数；成本单价必须由环境变量显式给出，否则 costCny=null
//      （不用"估算价"冒充实价）。
//   3) 大模型输出**不被信任**：必须重跑红线扫描（命中即丢弃 AI 结果），
//      并重跑 SEO 审计（只按实际已有字段计算，不给不存在的页面打满分）。
// 零依赖。
// ============================================================
const https = require('https');
const http = require('http');
const { URL } = require('url');
const store = require('./store');
const redline = require('./redline-core');
const rulepacks = require('./rulepack-core');
const seo = require('./seo-auditor');
const languagePolicy = require('./language-policy');

const RUNS_FILE = 'ai_runs.json';
function loadRuns() { return store.load(RUNS_FILE, []); }
function saveRuns(a) { store.save(RUNS_FILE, a); }

// AI 调用留痕（谁、哪个 Listing、用什么模型、多少 token、多少钱）
function recordRun(rec) {
  const r = Object.assign({
    id: 'AIR-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 5),
    createdAt: new Date().toISOString()
  }, rec || {});
  const a = loadRuns(); a.push(r); saveRuns(a);
  return r;
}
function listRuns(owner) {
  const a = loadRuns();
  if (!owner || owner === '*') return a.slice(-50).reverse();
  return a.filter(x => x.owner === owner).slice(-50).reverse();
}

function env(name, def) { const v = process.env[name]; return (v === undefined || v === null) ? (def || '') : String(v).trim(); }
function isProd() { return process.env.NODE_ENV === 'production'; }
function numOrNull(v) { if (v === '' || v === null || v === undefined) return null; const n = Number(v); return Number.isFinite(n) ? n : null; }

// ---------- 显式适配器（同一 OpenAI 兼容协议，独立 ID / 标签 / 测试）----------
const PROVIDER_META = {
  minimax: { label: 'MiniMax 大模型', base: 'https://api.minimax.io/v1', model: 'MiniMax-Text-01' },
  siliconflow: { label: '硅基流动 SiliconFlow', base: 'https://api.siliconflow.cn/v1', model: '' },
  stepfun: { label: '阶跃星辰 StepFun', base: 'https://api.stepfun.com/v1', model: 'step-2-16k' },
  deepseek: { label: 'DeepSeek', base: 'https://api.deepseek.com', model: 'deepseek-flash' },
  qwen: { label: '通义千问', base: 'https://dashscope.aliyuncs.com/compatible-mode/v1', model: 'qwen-plus' },
  glm: { label: '智谱 GLM', base: 'https://open.bigmodel.cn/api/paas/v4', model: 'glm-4-flash' },
  kimi: { label: 'Kimi / Moonshot', base: 'https://api.moonshot.cn/v1', model: 'moonshot-v1-8k' },
  doubao: { label: '豆包 / 火山方舟', base: 'https://ark.cn-beijing.volces.com/api/v3', model: '' },
  hunyuan: { label: '腾讯混元', base: 'https://api.hunyuan.cloud.tencent.com/v1', model: 'hunyuan-turbos-latest' },
  qianfan: { label: '百度千帆 / 文心', base: 'https://qianfan.baidubce.com/v2', model: '' },
  baichuan: { label: '百川智能', base: 'https://api.baichuan-ai.com/v1', model: '' },
  yi: { label: '零一万物 Yi', base: 'https://api.lingyiwanwu.com/v1', model: 'yi-lightning' },
  spark: { label: '讯飞星火', base: 'https://spark-api-open.xf-yun.com/v1', model: '' },
  openai_compatible: { label: '国内 OpenAI 兼容服务', base: '', model: '' }
};
const ADAPTERS = {
  minimax: { id: 'minimax', label: PROVIDER_META.minimax.label, protocol: 'openai_chat' },
  siliconflow: { id: 'siliconflow', label: PROVIDER_META.siliconflow.label, protocol: 'openai_chat' },
  stepfun: { id: 'stepfun', label: PROVIDER_META.stepfun.label, protocol: 'openai_chat' },
  deepseek: { id: 'deepseek', label: PROVIDER_META.deepseek.label, protocol: 'openai_chat' },
  qwen: { id: 'qwen', label: PROVIDER_META.qwen.label, protocol: 'openai_chat' },
  glm: { id: 'glm', label: PROVIDER_META.glm.label, protocol: 'openai_chat' },
  kimi: { id: 'kimi', label: PROVIDER_META.kimi.label, protocol: 'openai_chat' },
  doubao: { id: 'doubao', label: PROVIDER_META.doubao.label, protocol: 'openai_chat' },
  hunyuan: { id: 'hunyuan', label: PROVIDER_META.hunyuan.label, protocol: 'openai_chat' },
  qianfan: { id: 'qianfan', label: PROVIDER_META.qianfan.label, protocol: 'openai_chat' },
  baichuan: { id: 'baichuan', label: PROVIDER_META.baichuan.label, protocol: 'openai_chat' },
  yi: { id: 'yi', label: PROVIDER_META.yi.label, protocol: 'openai_chat' },
  spark: { id: 'spark', label: PROVIDER_META.spark.label, protocol: 'openai_chat' }
};
function adapterOf(provider) {
  return ADAPTERS[String(provider || '').toLowerCase()] || ADAPTERS.minimax;
}

// ---------- provider 状态（完全透明）----------
function chatEndpoint(base) {
  const s = String(base || '').replace(/\/+$/, '');
  return /\/chat\/completions$/i.test(s) ? s : s + '/chat/completions';
}
function providerStatus(over) {
  const o = over || {};
  const provider = String(o.provider || 'minimax').toLowerCase();
  const meta = PROVIDER_META[provider] || PROVIDER_META.minimax;
  const adapter = adapterOf(provider);
  const apiKey = o.apiKey || (isProd() ? '' : env(provider.toUpperCase() + '_API_KEY') || env('MINIMAX_API_KEY'));
  const envBase = env(provider.toUpperCase() + '_BASE_URL') || (provider === 'minimax' ? env('MINIMAX_BASE_URL') : '');
  const baseUrl = o.baseUrl ? chatEndpoint(o.baseUrl) : (envBase ? chatEndpoint(envBase) : chatEndpoint(meta.base || 'https://api.minimax.io/v1'));
  const model = o.model || env(provider.toUpperCase() + '_MODEL') || meta.model || env('MINIMAX_MODEL', 'MiniMax-Text-01');
  const credentialed = !!apiKey;
  return {
    activeProvider: credentialed ? provider : 'rules',
    source: o.apiKey ? 'key-vault' : (credentialed ? 'env' : 'none'),
    adapter: adapter,
    minimax: {
      id: provider, name: credentialed ? adapter.label : '未配置模型', credentialed,
      baseUrl, model: credentialed ? model : '', keyEnv: provider.toUpperCase() + '_API_KEY',
      inputPricePerMillionCny: numOrNull(env(provider.toUpperCase() + '_INPUT_PRICE_PER_MILLION')),
      outputPricePerMillionCny: numOrNull(env(provider.toUpperCase() + '_OUTPUT_PRICE_PER_MILLION'))
    },
    rules: { id: 'rules', name: '规则模板（确定性，非大模型）', deterministic: true, aiVerified: false },
    note: credentialed
      ? (o.apiKey ? '已从规芯门户 Key 金库读取模型 Key：AI 增强将发起真实模型调用，token 与成本如实记录。' : '非生产环境使用本地测试 Key：AI 增强将发起真实模型调用，token 与成本如实记录。')
      : '未配置客户自己的模型 Key：AI 增强不使用平台共用 Key，返回 KEY_REQUIRED 或规则模板；不会冒充大模型结果。'
  };
}

// ---------- 规则 provider（确定性改进，非大模型）----------
function rulesEnhance(l) {
  l = l || {};
  const warnings = [];
  const title = String(l.title || '').trim();
  const desc = String(l.desc || '').trim();
  const material = String(l.material || '').trim();
  const craft = String(l.craft || '').trim();

  // 标题：只使用客户已提供的事实；不足 10 字符时警告，不补“Handmade”等无来源事实
  let t = title;
  if (t.length > 60) {
    t = t.slice(0, 60);
    const cut = t.lastIndexOf(' ');
    if (cut > 20) t = t.slice(0, cut);
    t = t.replace(/[,\-–]\s*$/, '').trim();
  }
  if (t.length < 10) {
    const extra = [material, craft].filter(Boolean).join(' ');
    if (extra) t = (t + ' ' + extra).trim().slice(0, 60);
    if (t.length < 10) warnings.push('标题过短，缺少可用的材质/工艺/卖点；未编造内容补齐');
  }

  // 描述：只追加客户提供的材质/工艺；不足 50 字符时警告，不编造手工、发货时效
  let d = desc;
  if (d.length < 50) {
    const facts = [
      material ? ('Material: ' + material + '.') : '',
      craft ? ('Craft: ' + craft + '.') : '',
    ].filter(Boolean).join(' ');
    if (facts) d = (d + '\n\n' + facts).trim();
    if (d.length < 50) warnings.push('描述过短，缺少可用的材质/工艺/规格/交期；未编造内容补齐');
  }

  // 标签：只保留客户提供的 ASCII 标签；不补 handmade/tibetan/himalaya/gift
  let tags = Array.isArray(l.tags) ? l.tags.slice() : [];
  tags = tags.map(x => String(x).trim()).filter(Boolean);
  tags = tags.filter(x => /^[ -~]+$/.test(x));
  tags = Array.from(new Set(tags.map(x => x.toLowerCase()))).slice(0, 10);
  if (!tags.length) warnings.push('没有可用标签；未用产地/工艺默认词补齐');

  return { title: t, desc: d, tags, warnings };
}

// ---------- 真实模型调用（零依赖 https）----------
function httpPostJson(urlStr, body, headers, timeoutMs) {
  return new Promise((resolve) => {
    let u;
    try { u = new URL(urlStr); } catch (e) { return resolve({ ok: false, code: 'BAD_URL', msg: 'AI 端点地址非法' }); }
    const lib = u.protocol === 'http:' ? http : https;
    const payload = Buffer.from(JSON.stringify(body), 'utf8');
    const req = lib.request({
      protocol: u.protocol, hostname: u.hostname, port: u.port || (u.protocol === 'http:' ? 80 : 443),
      path: u.pathname + u.search, method: 'POST',
      headers: Object.assign({ 'Content-Type': 'application/json', 'Content-Length': payload.length }, headers || {})
    }, (res) => {
      let buf = '';
      res.setEncoding('utf8');
      res.on('data', c => buf += c);
      res.on('end', () => {
        if (res.statusCode < 200 || res.statusCode >= 300) {
          return resolve({ ok: false, code: 'HTTP_' + res.statusCode, msg: '模型接口返回 ' + res.statusCode, raw: buf.slice(0, 400) });
        }
        let j = null;
        try { j = JSON.parse(buf); } catch (e) { return resolve({ ok: false, code: 'BAD_JSON', msg: '模型响应非 JSON', raw: buf.slice(0, 400) }); }
        resolve({ ok: true, json: j });
      });
    });
    req.setTimeout(timeoutMs || 45000, () => { req.destroy(); resolve({ ok: false, code: 'TIMEOUT', msg: '模型调用超时' }); });
    req.on('error', e => resolve({ ok: false, code: 'NETWORK', msg: '模型调用失败：' + e.message }));
    req.write(payload); req.end();
  });
}

// 兼容多种响应结构（OpenAI 兼容 / MiniMax 原生）
function extractText(j) {
  if (!j) return '';
  if (Array.isArray(j.choices)) {
    const c = j.choices[0] || {};
    if (c.message && typeof c.message.content === 'string') return c.message.content;
    if (typeof c.text === 'string') return c.text;
    if (typeof c.delta === 'string') return c.delta;
  }
  if (typeof j.reply === 'string') return j.reply;
  if (typeof j.output === 'string') return j.output;
  return '';
}
function extractUsage(j) {
  const u = (j && (j.usage || j.meta && j.meta.tokens)) || {};
  const pick = (a, b) => (typeof a === 'number' ? a : (typeof b === 'number' ? b : null));
  return {
    promptTokens: pick(u.prompt_tokens, u.total_tokens),
    completionTokens: pick(u.completion_tokens, u.total_tokens),
    totalTokens: pick(u.total_tokens, u.total_tokens)
  };
}

function buildPrompt(l, locale, tone, pack) {
  const p = pack || rulepacks.defaultPack();
  return [
    p.aiPersona,
    'Rewrite the product listing for an overseas marketplace (Etsy/Amazon/Shopify). ' + languagePolicy.instruction(locale || 'en'),
    'Constraints:',
    (p.aiConstraints && p.aiConstraints[0]) || '1. Do not make claims that were not provided.',
    (p.aiConstraints && p.aiConstraints[1]) || '2. Keep the copy factual and neutral.',
    '3. Title 10–60 characters. Description 50–160 characters for the meta description plus a longer body.',
    '4. Return STRICT JSON only: {"title":"...","desc":"...","tags":["..."]} with 5–10 lowercase ascii tags.',
    '5. Do not invent certifications, awards, or origin claims that were not provided.',
    'Language code: ' + (locale || 'en') + '. Tone: ' + (tone || 'warm, factual, artisan-focused') + '.',
    'SOURCE LISTING:',
    JSON.stringify({
      title: l.title || '', desc: l.desc || '', type: l.type || '', material: l.material || '',
      craft: l.craft || '', artisan: l.artisan || '', story: l.story || '',
      priceUsd: l.price === undefined ? l.priceUsd : l.price, weightKg: l.weightKg || '', destCountry: l.destCountry || ''
    })
  ].join('\n');
}

async function callMinimax(l, locale, tone, pack, over) {
  const ps = providerStatus(over);
  const apiKey = over && over.apiKey ? over.apiKey : (isProd() ? '' : env('MINIMAX_API_KEY'));
  const r = await httpPostJson(ps.minimax.baseUrl, {
    model: ps.minimax.model,
    messages: [{ role: 'user', content: buildPrompt(l, locale, tone, pack) }],
    temperature: 0.4,
    max_tokens: 1200
  }, { Authorization: 'Bearer ' + apiKey }, 45000);
  if (!r.ok) return { ok: false, code: r.code, msg: r.msg, raw: r.raw };
  const text = extractText(r.json);
  if (!text) return { ok: false, code: 'EMPTY_OUTPUT', msg: '模型未返回可用文本' };
  const usage = extractUsage(r.json);
  // 解析模型返回的 JSON（容忍 ```json 包裹）
  let parsed = null;
  const cleaned = text.replace(/```json/gi, '').replace(/```/g, '').trim();
  try { parsed = JSON.parse(cleaned); } catch (e) {
    const m = cleaned.match(/\{[\s\S]*\}/);
    if (m) { try { parsed = JSON.parse(m[0]); } catch (e2) { parsed = null; } }
  }
  if (!parsed || !parsed.title) return { ok: false, code: 'BAD_MODEL_OUTPUT', msg: '模型输出无法解析为 JSON Listing', raw: text.slice(0, 300) };
  return { ok: true, listing: parsed, usage, model: ps.minimax.model };
}

function costOf(usage, ps) {
  const pin = ps.minimax.inputPricePerMillionCny;
  const pout = ps.minimax.outputPricePerMillionCny;
  if (pin === null && pout === null) return null;      // 没有实价 → 不编造
  const i = ((usage.promptTokens || 0) / 1000000) * (pin === null ? 0 : pin);
  const o = ((usage.completionTokens || 0) / 1000000) * (pout === null ? 0 : pout);
  return Math.round((i + o) * 10000) / 10000;
}

// ---------- SEO 页面（只按真实存在的字段构造，不给不存在的页面打高分）----------
function buildPage(l, url) {
  const title = String(l.title || '');
  const desc = String(l.desc || '');
  return {
    title,
    metaDescription: desc.slice(0, 160),
    lang: languagePolicy.getLanguage(l.locale)?.htmlLang || 'en',
    canonical: url || l.canonical || '',
    robots: 'index,follow',
    hreflang: Array.isArray(l.hreflang) ? l.hreflang : [],
    jsonLd: Array.isArray(l.jsonLd) ? l.jsonLd : [],
    orgSchema: !!l.orgSchema,
    faqSchema: !!l.faqSchema,
    viewport: true,
    images: { total: 0, withAlt: 0 },
    h1: title ? [title] : [],
    og: l.og || { title: '', description: '', image: '' },
    https: /^https:/i.test(url || l.canonical || 'https://'),
    author: l.author || '',
    hasFaqText: !!l.hasFaqText
  };
}

// ---------- 主入口 ----------
/**
 * @param {object} o { listing, locale, tone, html, url }
 */
async function enhance(o) {
  o = o || {};
  const locale = languagePolicy.normalizeLocale(o.locale, 'en');
  if (!locale) return { ok: false, code: 'LANGUAGE_UNSUPPORTED', msg: '仅支持联合国六种官方语言：阿拉伯语、中文、英语、法语、俄语、西班牙语', provider: 'rules', aiVerified: false };
  o.locale = locale;
  const l = o.listing || {};
  const pack = o.pack || rulepacks.defaultPack();
  const byokRequired = process.env.NODE_ENV === 'production' && process.env.REQUIRE_BYOK !== '0';
  if (byokRequired && !o.keyCfg && !o.allowRulesFallback) {
    return { ok: false, code: 'KEY_REQUIRED', msg: '请先在规芯门户「模型接入」中录入并测试通过你的模型 Key', provider: 'rules', aiVerified: false };
  }
  const ps = providerStatus(o.keyCfg);
  const baseline = rulesEnhance(l);

  let chosen = baseline;
  let provider = 'rules';
  let aiVerified = false;
  let usage = { promptTokens: null, completionTokens: null, totalTokens: null };
  let model = null;
  let aiRejected = null;
  let aiError = null;

  if (byokRequired && !o.keyCfg && o.allowRulesFallback) {
    aiError = { code: 'KEY_REQUIRED', msg: '未配置模型 Key，已使用规则模板优化（非 AI）' };
  }

  if (ps.activeProvider !== 'rules') {
    const r = await callMinimax(l, o.locale, o.tone, pack, o.keyCfg);
    if (r.ok) {
      provider = ps.activeProvider; model = r.model; usage = r.usage; aiVerified = true;
      // 大模型输出必须重跑当前规则包的红线扫描 —— 命中即丢弃 AI 结果
      const chk = rulepacks.scanText(pack, [r.listing.title, r.listing.desc, (r.listing.tags || []).join(' ')].join(' '));
      if (chk.block) {
        aiRejected = { reason: 'AI 输出命中红线，已丢弃并回退规则模板', hits: chk.hits };
        provider = 'rules'; aiVerified = false; chosen = baseline;
      } else {
        chosen = {
          title: String(r.listing.title || baseline.title),
          desc: String(r.listing.desc || baseline.desc),
          tags: Array.isArray(r.listing.tags) ? r.listing.tags.map(String).slice(0, 10) : baseline.tags
        };
      }
    } else {
      aiError = { code: r.code, msg: r.msg };
      provider = 'rules'; aiVerified = false; chosen = baseline;
    }
  }

  // 红线复检（最终产物）
  const red = rulepacks.scanText(pack, [chosen.title, chosen.desc, (chosen.tags || []).join(' ')].join(' '));
  if (red.block) {
    return {
      ok: false, code: 'REDLINE_BLOCKED', msg: rulepacks.suggestion(pack, red.hits), hits: red.hits,
      provider, aiVerified, providerStatus: ps
    };
  }

  // SEO 审计：有 html 用真实解析；否则按实际字段计算（缺的项就是缺）
  const seoReport = o.html ? seo.auditHtml(o.html, o.url) : seo.audit(buildPage(Object.assign({}, l, chosen), o.url));

  return {
    ok: true,
    locale,
    provider,
    aiVerified,
    model,
    usage,
    costCny: aiVerified ? costOf(usage, ps) : 0,
    costNote: aiVerified
      ? (ps.minimax.inputPricePerMillionCny === null && ps.minimax.outputPricePerMillionCny === null
        ? '未配置模型单价（MINIMAX_*_PRICE_PER_MILLION），成本按实价折算为 null，不使用估算价'
        : '按环境变量配置的单价折算')
      : '本次未调用大模型，无模型成本',
    listing: chosen,
    baseline,
    warnings: [].concat(baseline.warnings || [], (!aiVerified && locale !== 'en') ? ['未接上 AI：规则模板只提供英语，所选语言需要接入模型后重新生成'] : []),
    changed: JSON.stringify(chosen) !== JSON.stringify(baseline),
    aiRejected,
    aiError,
    verification: {
      redline: { block: red.block, hits: red.hits, wood: red.wood, passed: true },
      seo: { score: seoReport.score, passed: seoReport.passed, failed: seoReport.failed, byCategory: seoReport.byCategory, items: seoReport.items }
    },
    providerStatus: ps
  };
}

module.exports = { enhance, providerStatus, rulesEnhance, buildPage, extractText, extractUsage, costOf, recordRun, listRuns, ADAPTERS, adapterOf, callMinimax, httpPostJson };
