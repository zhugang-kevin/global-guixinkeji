'use strict';
/* copy-engine — 内容写作引擎：类型 × 字段 × 生成/润色。
   反假 AI 原则（沿用 ai-core）：
   1) 没有 BYOK Key 或模型失败 → ok:false + KEY_REQUIRED/MODEL_FAILED，绝不冒充 AI；
   2) AI 输出重跑红线与禁用宣称扫描，命中即丢弃；
   3) 分类只能来自 docs/shopify-taxonomy-subset.json，AI/规则只做匹配，不发明分类；
   4) 长度是警告不是硬闸（SEO 技能：阈值因设备/语言而异），空输出才是错误。
   写作规则来源：docs/skills/vendor/kostja94-marketing-skills（MIT，pin ac823a1）。 */
const fs = require('fs');
const path = require('path');
const core = require('./ai-core');
const rulepacks = require('./rulepack-core');

const TAXONOMY_FILE = path.join(__dirname, '..', 'docs', 'shopify-taxonomy-subset.json');
const MODES = ['write', 'polish'];

/* 字段契约：min/max 只是合理范围（超出给警告），label 用于界面与提示。 */
const CONTRACTS = {
  product: {
    title: { label: '商品标题', min: 10, max: 70, hint: '核心词前置、不堆砌；品牌后缀（| DORJEA）不计入主体' },
    content: { label: '商品正文', min: 120, max: 6000, hint: '只写已提供的事实（材质/工艺/规格/用途）；不编造认证、产地、价格、库存' },
    excerpt: { label: '商品摘要', min: 40, max: 200, hint: '一句话卖点摘要，可作卡片与列表文案' },
    meta_title: { label: 'SEO 标题', min: 10, max: 70, hint: '约 60 字符内；可带品牌后缀但不得与模板后缀重复' },
    meta_description: { label: 'SEO 描述', min: 80, max: 200, hint: '约 120–160 字符；Swap Test：换成同类页面仍成立则不合格' },
    category: { label: '商品分类', min: 1, max: 200, hint: '只能从分类注册表选择；匹配不到就返回空并说明' },
    alt_text: { label: '图片 Alt 文本', min: 5, max: 125, hint: '≤125 字符；描述图中实际可见内容；禁止文件名占位/泛化词/关键词堆砌' },
  },
};

const BANNED_CLAIMS = [
  [/made in tibet/i, '不能声称 Made in Tibet'],
  [/\bcertified\b/i, '不能声称 certified'],
  [/\bverified\b/i, '不能用 verified 作营销词'],
  [/\b(cures?|heals?|treats? (diseases|illness))\b/i, '不能有医疗宣称'],
  [/\bmedical (benefit|claim|effect)/i, '不能有医疗宣称'],
  [/\b100%\s*(pure|natural|organic|handmade)\b/i, '不能有绝对化宣称'],
  [/\bin stock\b/i, '不能声称有货'],
  [/\bbuy now\b/i, '售前不能引导购买'],
  [/\b(best|number one|#1)\b/i, '不能有排名/最优宣称'],
  [/[$¥]\s?\d/, '不能出现价格'],
  [/\bguarantee/i, '不能承诺结果'],
];

let taxonomyCache = null;
function taxonomy() {
  if (taxonomyCache) return taxonomyCache;
  const j = JSON.parse(fs.readFileSync(TAXONOMY_FILE, 'utf8'));
  taxonomyCache = (j.categories || []).map((c) => ({
    id: c.id,
    name: c.name,
    leaf: String(c.name).split('>').map((s) => s.trim()).pop(),
  }));
  return taxonomyCache;
}

function tokens(s) {
  return String(s || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !['the', 'and', 'for', 'with', 'from', 'your', 'our'].includes(w));
}

function factText(source) {
  const s = source || {};
  return [s.title, s.desc, s.material, s.craft, s.use, s.story, s.existing, s.alt_hint].filter(Boolean).join(' ');
}

/* 分类：只从注册表按词面重叠打分，得分最高且唯一才采用；否则 null + 说明。 */
function fillCategory(source) {
  const list = taxonomy();
  const words = new Set(tokens(factText(source)));
  const scored = list
    .map((c) => {
      const ct = new Set(tokens(c.name));
      let hit = 0;
      for (const w of ct) {
        if (words.has(w)) hit += 1;
      }
      const leafTokens = tokens(c.leaf);
      const leafMatched = leafTokens.filter((w) => words.has(w)).length;
      const leafRatio = leafTokens.length ? leafMatched / leafTokens.length : 0;
      return { name: c.name, score: hit + 2 * leafRatio };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score);
  if (!scored.length) return { category: null, candidates: [], reason: '源资料与分类注册表没有可匹配的词；未编造分类' };
  if (scored.length > 1 && scored[0].score === scored[1].score) {
    return { category: null, candidates: scored.slice(0, 3).map((x) => x.name), reason: '多个分类同分，需要人工选择' };
  }
  return { category: scored[0].name, candidates: scored.slice(0, 3).map((x) => x.name), reason: '' };
}

const FIELD_RULES = {
  title: 'Write a descriptive, page-specific title. Primary concept early, natural language, no keyword stuffing. Keep the title body within ~60 characters; a " | DORJEA" suffix is allowed and excluded from the body target. Include only claims supported by the source. Swap Test: the title must not fit a sibling product unchanged.',
  content: 'Write product body copy using ONLY the facts in SOURCE (material, craft, use, story, measurements). Structure: short lead paragraph, then 2-4 factual detail paragraphs or a spec list. No invented certifications, origin claims, prices, stock, awards, or outcomes. No medical, spiritual or guaranteed-outcome claims.',
  excerpt: 'Write a one-to-two sentence excerpt (product card summary) grounded strictly in SOURCE facts. Specific, not generic; no hype adjectives without evidence.',
  meta_title: 'Write an SEO title (meta title). ~60 Latin characters for the body, optional " | DORJEA" suffix excluded from the target. Accurate to the page, primary search intent early, no keyword stuffing, no year/number/superlative unless present in SOURCE.',
  meta_description: 'Write a meta description candidate: accurate summary or pitch specific to THIS product, query-relevant language used naturally, no keyword list, CTA optional and only if suitable. Apply the Swap Test: it must not fit a sibling product unchanged. Include price/date/availability only if present in SOURCE.',
  alt_text: 'Write image alt text for accessibility and image SEO: describe what is actually visible, specific over generic (e.g. "crimson incense sticks in a brass holder"), max ~125 characters, no keyword stuffing, no file names or placeholders. If SOURCE lacks visual facts, describe only what the provided facts support and say nothing about unseen elements.',
};

function buildPrompt(o) {
  const contract = CONTRACTS[o.type][o.field];
  const pack = rulepacks.defaultPack();
  const persona = (pack && pack.aiPersona) || 'You are a careful ecommerce copywriter.';
  const modeRule = o.mode === 'polish'
    ? 'MODE: polish. Rewrite the EXISTING text. Keep every fact it contains; do not add new facts. Improve clarity, flow and fit to the contract.'
    : 'MODE: write. Produce new copy strictly from SOURCE facts.';
  return [
    persona,
    'Task: ' + (contract.label) + ' for a Shopify ' + o.type + ' page. Language: English only.',
    modeRule,
    'Field rules: ' + FIELD_RULES[o.field],
    'Global constraints:',
    '- Do not invent facts, certifications, awards, origin claims, prices, stock, shipping times or medical/spiritual outcomes.',
    '- Do not use the words: certified, verified, guarantee, best, #1, buy now, in stock, made in tibet.',
    '- Return STRICT JSON only: {"text": "..."} — no markdown fences, no commentary.',
    'Length guidance (warning, not a hard gate): ~' + contract.min + '-' + contract.max + ' characters. ' + contract.hint,
    o.locale ? 'Locale: ' + o.locale + '.' : '',
    o.tone ? 'Tone: ' + o.tone + '.' : 'Tone: warm, factual, artisan-focused.',
    'SOURCE:',
    JSON.stringify({
      title: o.source.title || '', desc: o.source.desc || '', material: o.source.material || '',
      craft: o.source.craft || '', use: o.source.use || '', story: o.source.story || '',
      measurements: o.source.measurements || '', existing: o.source.existing || '',
      alt_hint: o.source.alt_hint || '',
    }),
  ].filter(Boolean).join('\n');
}

function parseModelText(raw) {
  const t = String(raw || '').trim();
  if (!t) return '';
  const stripped = t.replace(/^```(json)?/i, '').replace(/```$/, '').trim();
  try {
    const j = JSON.parse(stripped);
    if (j && typeof j.text === 'string') return j.text.trim();
  } catch (e) { /* fallthrough */ }
  return stripped;
}

function scanBanned(text) {
  const hits = [];
  for (const [re, why] of BANNED_CLAIMS) if (re.test(text)) hits.push(why);
  return hits;
}

function lengthWarnings(contract, text) {
  const w = [];
  if (text.length < contract.min) w.push('偏短：' + text.length + ' 字符（参考 ' + contract.min + '-' + contract.max + '）');
  if (text.length > contract.max) w.push('偏长：' + text.length + ' 字符（参考 ' + contract.min + '-' + contract.max + '）');
  return w;
}

function altWarnings(text, source) {
  const w = [];
  const t = String(text || '');
  if (!t) return ['alt 为空'];
  if (t.length > 125) w.push('超过 125 字符，读屏器可能截断');
  if (/\.(jpe?g|png|webp|gif|avif)$/i.test(t) || /^img[_-]?\d/i.test(t) || /^dsc[_-]?\d/i.test(t)) w.push('像文件名占位，不是描述');
  if (/^(image|photo|picture|product image|看图)[\s.!]*$/i.test(t)) w.push('过于泛化，没有描述具体内容');
  if (source && source.imageUrl && t === String(source.imageUrl)) w.push('alt 与图片 URL 相同');
  const words = tokens(t);
  if (words.length > 6 && new Set(words).size < words.length * 0.6) w.push('疑似关键词堆砌/重复');
  return w;
}

async function callModel(o) {
  const ps = core.providerStatus(o.keyCfg);
  if (!o.keyCfg || !o.keyCfg.apiKey || ps.activeProvider === 'rules') {
    return { ok: false, code: 'KEY_REQUIRED', msg: '未配置模型 Key：请在规芯门户「模型接入」中录入并测试通过后使用' };
  }
  const r = await core.httpPostJson(
    ps.minimax.baseUrl,
    { model: ps.minimax.model, messages: [{ role: 'user', content: buildPrompt(o) }], temperature: 0.5, max_tokens: 1600 },
    { Authorization: 'Bearer ' + o.keyCfg.apiKey },
    45000
  );
  if (!r.ok) return { ok: false, code: 'MODEL_FAILED', msg: '模型调用失败：' + (r.msg || r.code) };
  const text = parseModelText(core.extractText(r.json));
  if (!text) return { ok: false, code: 'EMPTY_OUTPUT', msg: '模型没有返回可用文本' };
  return { ok: true, text, usage: core.extractUsage(r.json), model: ps.minimax.model, ps };
}

/* 统一入口。
   o = { owner, type, field, mode, source, keyCfg, connType, locale, tone }
   opts.callModel 可注入（离线测试用）。 */
async function generate(o, opts) {
  const options = Object.assign({}, o || {}, opts || {});
  const type = String(options.type || '').trim();
  const field = String(options.field || '').trim();
  const mode = String(options.mode || 'write').trim();
  if (!CONTRACTS[type]) return { ok: false, code: 'TYPE_UNSUPPORTED', msg: '暂不支持的内容类型：' + type };
  const contract = CONTRACTS[type][field];
  if (!contract) return { ok: false, code: 'FIELD_UNSUPPORTED', msg: '不支持的字段：' + field };
  if (!MODES.includes(mode)) return { ok: false, code: 'MODE_UNSUPPORTED', msg: '模式只支持 write / polish' };
  const source = options.source || {};
  if (mode === 'polish' && !String(source.existing || '').trim()) {
    return { ok: false, code: 'EXISTING_REQUIRED', msg: '润色模式需要提供现有文本（source.existing）' };
  }

  if (field === 'category') {
    const c = fillCategory(source);
    return {
      ok: true, type, field, mode, provider: 'rules', aiVerified: false,
      text: c.category || '', candidates: c.candidates, reason: c.reason,
      warnings: c.category ? [] : ['分类未自动填充：' + c.reason],
      contract, usage: { promptTokens: null, completionTokens: null, totalTokens: null }, costCny: 0,
    };
  }

  const runner = options.callModel || callModel;
  const r = await runner(Object.assign({}, options, { type, field, mode, source, contract }));
  if (!r.ok) return { ok: false, code: r.code, msg: r.msg, type, field, mode, contract };

  const hits = scanBanned(r.text);
  if (hits.length) {
    return { ok: false, code: 'REDLINE_BLOCKED', msg: '输出命中禁用宣称，已丢弃：' + hits.join('；'), hits, type, field, mode, contract, aiVerified: false };
  }
  const pack = rulepacks.defaultPack();
  const red = rulepacks.scanText(pack, r.text);
  if (red && red.block) {
    return { ok: false, code: 'REDLINE_BLOCKED', msg: '输出命中规则包红线，已丢弃', hits: red.hits, type, field, mode, contract, aiVerified: false };
  }

  const warnings = lengthWarnings(contract, r.text);
  if (field === 'alt_text') warnings.push(...altWarnings(r.text, source));

  return {
    ok: true, type, field, mode, provider: 'ai', aiVerified: true, model: r.model || null,
    text: r.text, warnings, contract,
    usage: r.usage || { promptTokens: null, completionTokens: null, totalTokens: null },
    costCny: r.ps ? core.costOf(r.usage || {}, r.ps) : null,
    redline: { block: false, hits: [] },
  };
}

module.exports = { generate, CONTRACTS, MODES, buildPrompt, parseModelText, fillCategory, altWarnings, lengthWarnings, tokens };
