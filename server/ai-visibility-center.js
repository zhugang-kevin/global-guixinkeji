'use strict';
/* 商品级 AI 可见度资料中心（GEO / AEO / AIEO）
   - 只基于商品真实资料生成可引用的规格与问答，不编造认证、评价、销量、价格或产地；
   - 输出可复核评分、缺失资料、回答块（Markdown）、Product / FAQ 结构化数据预览与 AI 资料 JSON；
   - 不承诺任何 AI 引擎的收录、排名或引用结果；外部抓取、索引与模型回答需由真实平台单独验证。 */
const productSchema = require('./product-schema');
const copyEngine = require('./copy-engine');
const rulepacks = require('./rulepack-core');
const languagePolicy = require('./language-policy');

const AI_ENGINES = [
  { id: 'openai', name: 'OpenAI / ChatGPT Search', agents: ['GPTBot', 'OAI-SearchBot', 'ChatGPT-User'], needs: ['公开可抓取商品页', '清晰商品实体、价格与规格', '可引用回答块'] },
  { id: 'anthropic', name: 'Anthropic / Claude', agents: ['ClaudeBot', 'Claude-SearchBot', 'Claude-User'], needs: ['公开可抓取页面', '事实一致的可见正文', '结构化数据与来源'] },
  { id: 'perplexity', name: 'Perplexity', agents: ['PerplexityBot', 'Perplexity-User'], needs: ['公开可抓取页面', '可引用的直接答案', '稳定的规范地址'] },
  { id: 'google', name: 'Google AI Overviews / Gemini', agents: ['Googlebot', 'Google-Extended'], needs: ['搜索索引覆盖', '结构化数据与 Merchant 商品资料', '清晰可见问答'] },
  { id: 'bing', name: 'Microsoft Bing / Copilot', agents: ['Bingbot'], needs: ['Bing 索引与站点地图', '结构化数据', '可引用页面文本'] },
  { id: 'apple', name: 'Apple Intelligence / Siri', agents: ['Applebot', 'Applebot-Extended'], needs: ['可抓取页面', '本地化与结构化资料', '清晰商品实体'] },
  { id: 'meta', name: 'Meta AI', agents: ['meta-externalagent'], needs: ['公开可抓取页面', '稳定 URL 与品牌实体', '真实商品事实'] },
  { id: 'commoncrawl', name: 'Common Crawl（多家模型数据来源）', agents: ['CCBot'], needs: ['robots 未屏蔽', '公开静态可解析内容', '清晰页面结构'] }
];
const CATS = ['GEO', 'AEO', 'AIEO'];
const BASE_BOUNDARY = '本资料只检查和生成 AI 可读取的商品事实，不代表任何 AI 引擎已收录、已引用或排名靠前；各平台是否抓取、索引与展示由其自身规则决定，不能承诺“全球所有模型都收录”。';

function clean(v) { return String(v == null ? '' : v); }
function trim(v, n) { return clean(v).trim().slice(0, n || 600); }
function len(v) { return Array.from(clean(v)).length; }
function num(v) {
  if (v === undefined || v === null || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}
function firstSentence(text, max) {
  const s = trim(text, 600);
  if (!s) return '';
  const m = s.match(/^.{1,240}?[.!?。！？](?:\s|$)/);
  const out = m ? m[0].trim() : s;
  return out.slice(0, max || 320);
}
function answerText(text) { return trim(text, 320); }

function factsOf(listing, opts) {
  const L = listing || {}, o = opts || {}, f = L.facts && typeof L.facts === 'object' ? L.facts : {};
  const images = Array.isArray(L.shopifyImages) ? L.shopifyImages : (Array.isArray(L.images) ? L.images : []);
  const imageUrls = images.map(x => typeof x === 'string' ? x : (x && x.url)).filter(Boolean);
  const altCount = images.filter(x => x && typeof x === 'object' && trim(x.alt)).length;
  const price = num(L.priceUsd !== undefined ? L.priceUsd : L.price);
  const currency = trim(o.currency || L.currency || 'USD', 8).toUpperCase() || 'USD';
  const locale = languagePolicy.normalizeLocale(o.locale || L.locale || 'en', 'en') || 'en';
  const market = trim(o.market || L.destCountry || L.toCountry || f.destCountry || f.market || '', 60).toUpperCase();
  const brand = trim(o.brand || f.brand || L.brand || L.vendor || '', 100);
  const sku = trim(L.shopifySku || L.sku || (Array.isArray(L.shopifyVariants) && L.shopifyVariants[0] && L.shopifyVariants[0].sku) || f.sku || '', 120);
  const url = trim(o.url || L.shopifyUrl || L.url || '', 500);
  return {
    title: trim(L.title || '', 300), description: trim(L.desc || L.description || '', 2000),
    brand, sku, material: trim(L.material || f.material || '', 300), craft: trim(L.craft || f.craft || '', 300),
    measurements: trim(L.size || L.measurements || f.size || f.measurements || '', 300),
    use: trim(L.use || f.use || '', 400), origin: trim(f.origin || f.countryOfOrigin || L.origin || '', 120),
    region: trim(L.region || f.region || '', 120), price, currency,
    availability: trim(L.availability || '', 60), images: imageUrls, imageAlts: altCount,
    url, locale, market
  };
}

function buildAnswers(facts) {
  const out = [];
  const push = (question, answer, used) => {
    const a = answerText(answer);
    if (!question || !a) return;
    out.push({ question, answer: a, factsUsed: used });
  };
  const f = facts;
  if (f.title && f.description) push('What is ' + f.title + '?', f.title + ': ' + firstSentence(f.description, 240), ['title', 'description']);
  else if (f.title && (f.material || f.use)) push('What is ' + f.title + '?', f.title + ' is described by the confirmed facts: ' + [f.material && 'material ' + f.material, f.use && 'use ' + f.use].filter(Boolean).join('; ') + '.', ['title']);
  if (f.material) push('What material is ' + f.title + ' made of?', 'The confirmed material is ' + f.material + '.', ['material']);
  if (f.measurements) push('What are the measurements of ' + f.title + '?', 'The listed measurements are ' + f.measurements + '.', ['measurements']);
  if (f.use) push('What is ' + f.title + ' used for?', 'The confirmed use is ' + f.use + '.', ['use']);
  if (f.craft) push('How is ' + f.title + ' made?', 'The confirmed production method is ' + f.craft + '.', ['craft']);
  if (f.brand) push('Who is the brand of ' + f.title + '?', 'The brand is ' + f.brand + '.', ['brand']);
  if (f.price !== null) push('What is the listed price of ' + f.title + '?', 'The listed price is ' + f.price + ' ' + f.currency + '. Confirm final price, taxes and shipping at checkout.', ['price', 'currency']);
  if (f.origin || f.region) push('Where is ' + f.title + ' from?', 'The merchant-provided origin or region is ' + (f.origin || f.region) + '.', ['origin']);
  return out;
}

function buildSchema(facts, answers) {
  const L = {
    title: facts.title, desc: facts.description, material: facts.material, type: '',
    shopifySku: facts.sku, sku: facts.sku, shopifyImages: facts.images.map(url => ({ url })),
    priceUsd: facts.price, currency: facts.currency, availability: facts.availability
  };
  const built = productSchema.buildProductSchema(L, { url: facts.url, currency: facts.currency });
  const schema = built.ok ? built.schema : null;
  const warnings = built.ok ? built.warnings.slice() : [built.msg || '商品资料不足，未生成商品结构化数据'];
  if (schema) {
    if (facts.brand) schema.brand = { '@type': 'Brand', name: facts.brand };
    if (Array.isArray(schema.image) && !schema.image.length) delete schema.image;
    const props = [];
    if (facts.measurements) props.push({ '@type': 'PropertyValue', name: 'Measurements', value: facts.measurements });
    if (facts.craft) props.push({ '@type': 'PropertyValue', name: 'Production method', value: facts.craft });
    if (facts.use) props.push({ '@type': 'PropertyValue', name: 'Use', value: facts.use });
    if (facts.origin) props.push({ '@type': 'PropertyValue', name: 'Origin', value: facts.origin });
    if (props.length) schema.additionalProperty = props;
    if (facts.url) schema.url = facts.url;
    if (schema.offers && facts.availability === 'in_stock') schema.offers.availability = 'https://schema.org/InStock';
    if (schema.offers && facts.availability === 'out_of_stock') schema.offers.availability = 'https://schema.org/OutOfStock';
  }
  const faq = answers.length ? {
    '@context': 'https://schema.org', '@type': 'FAQPage',
    '@id': (facts.url || '') ? facts.url + '#faq' : undefined,
    mainEntity: answers.map(x => ({ '@type': 'Question', name: x.question, acceptedAnswer: { '@type': 'Answer', text: x.answer } }))
  } : null;
  if (faq && !faq['@id']) delete faq['@id'];
  return { productSchema: schema, faqSchema: faq, warnings, faqNote: faq ? 'FAQ 结构化数据只能在回答块真实展示在商品页可见正文时使用；不要把未展示内容只写进不可见结构化数据。' : '资料不足，未生成问答结构化数据。' };
}

function answerMarkdown(facts, answers) {
  const lines = ['# ' + (facts.title || 'Product AI profile'), ''];
  if (facts.description) lines.push(firstSentence(facts.description, 320), '');
  for (const a of answers) lines.push('## ' + a.question, '', a.answer, '');
  if (facts.sku) lines.push('- SKU: ' + facts.sku);
  if (facts.brand) lines.push('- Brand: ' + facts.brand);
  if (facts.price !== null) lines.push('- Listed price: ' + facts.price + ' ' + facts.currency);
  if (facts.market) lines.push('- Target market: ' + facts.market);
  return lines.join('\n').trim() + '\n';
}

function buildProductProfile(listing, opts) {
  const o = opts || {};
  const L = listing || {};
  if (!trim(L.title)) return { ok: false, code: 'TITLE_REQUIRED', status: 400, msg: '商品缺少标题，无法生成 AI 可见度资料' };
  const facts = factsOf(L, o);
  const answers = buildAnswers(facts);
  const md = answerMarkdown(facts, answers);
  const schemaOut = buildSchema(facts, answers);
  const issues = [];
  const sourceForScan = { title: facts.title, desc: facts.description + (facts.price !== null ? ' ' + facts.price + ' ' + facts.currency : '') + (facts.origin ? ' ' + facts.origin : ''), material: facts.material, craft: facts.craft, use: facts.use, measurements: facts.measurements };
  const scanTexts = [facts.description, ...answers.map(a => a.answer)];
  for (const text of scanTexts) {
    const hits = copyEngine.scanBanned(text, sourceForScan);
    for (const h of hits) if (!issues.includes(h)) issues.push(h);
  }
  const pack = o.pack || rulepacks.defaultPack();
  const rule = rulepacks.scanText(pack, [facts.title, facts.description, ...answers.map(a => a.answer)].join(' '));
  if (rule && rule.block) for (const h of (rule.hits || [])) { const s = '规则禁词：' + clean(h); if (!issues.includes(s)) issues.push(s); }
  const missing = [];
  const need = [['description', '商品描述', '用于 AI 摘要与直接回答'], ['brand', '品牌', '帮助 AI 识别商品所属实体'], ['sku', 'SKU', '固定商品标识，避免与相似商品混淆'], ['material', '材质', '支撑材质问答'], ['measurements', '规格尺寸', '支撑尺寸问答'], ['use', '使用场景', '支撑用途问答'], ['images', '商品图片', '帮助图片与商品页面理解'], ['url', '商品公开链接', '让 AI 能回到规范商品页'], ['market', '目标市场', '明确目的国家/地区'], ['price', '价格', '支撑价格与 Offer 信息']];
  for (const [key, label, why] of need) {
    const present = key === 'images' ? facts.images.length > 0 : (key === 'price' ? facts.price !== null : !!facts[key]);
    if (!present) missing.push({ key, label, why });
  }
  const checks = [];
  const add = (id, cat, title, ok, sev, detail) => checks.push({ id, cat, title, ok: !!ok, sev, detail: detail || (ok ? '满足' : '待补充') });
  add('geo.market', 'GEO', '目标市场/目的国已提供', !!facts.market, 'med', facts.market || '补充目的国家/地区，避免 AI 无法判断适用市场');
  add('geo.currency', 'GEO', '价格与币种可机器读取', facts.price !== null && !!facts.currency, 'high', facts.price !== null ? facts.price + ' ' + facts.currency : '缺少价格或币种，Offer 不完整');
  add('geo.brand', 'GEO', '品牌/商家主体清晰', !!facts.brand, 'high', facts.brand || '缺少品牌名');
  add('geo.stableUrl', 'GEO', '规范商品链接可引用', /^https:\/\/[^/\s]+/i.test(facts.url), 'med', facts.url || '需要公开 HTTPS 商品链接');
  add('geo.localeConsistency', 'GEO', '商品语言标记有效', !!languagePolicy.normalizeLocale(facts.locale, null), 'low', facts.locale);
  add('aeo.answers', 'AEO', '至少生成 2 条可引用问答', answers.length >= 2, 'high', '当前 ' + answers.length + ' 条');
  add('aeo.direct', 'AEO', '回答可直接引用且长度适中', answers.length > 0 && answers.every(a => len(a.answer) <= 320), 'med', answers.length ? '全部回答不超过 320 字符' : '没有回答');
  add('aeo.questionHeadings', 'AEO', '回答块含可见问题标题', answers.length >= 1 && /^## .+/m.test(md), 'med', answers.length ? 'Markdown 已含问题标题' : '缺少回答块');
  add('aeo.factQuestions', 'AEO', '覆盖材质/尺寸/用途中的至少 2 项', [facts.material, facts.measurements, facts.use].filter(Boolean).length >= 2, 'med', '已提供 ' + [facts.material, facts.measurements, facts.use].filter(Boolean).length + ' 项');
  add('aeo.visibleReady', 'AEO', '回答块可复制到商品页可见正文', answers.length >= 2 && !!md.trim(), 'med', answers.length >= 2 ? '已生成可展示 Markdown，需商家在主题中可见展示' : '事实不足');
  add('aieo.entity', 'AIEO', '商品实体（名称 + 品牌/SKU）明确', !!facts.title && (!!facts.brand || !!facts.sku), 'high', (!facts.brand && !facts.sku) ? '至少补充品牌或 SKU' : '名称与标识可用');
  add('aieo.machineSummary', 'AIEO', '可机器读取的短摘要', len(facts.description) >= 40, 'med', facts.description ? ('描述 ' + len(facts.description) + ' 字') : '缺少商品描述');
  add('aieo.structuredData', 'AIEO', 'Product 结构化数据字段可用', !!schemaOut.productSchema && !!schemaOut.productSchema.name && !!schemaOut.productSchema.description && !!schemaOut.productSchema.offers, 'high', schemaOut.warnings.join('；') || '含名称、描述与 Offer');
  add('aieo.imagesAlt', 'AIEO', '商品图片具备替代说明', facts.images.length > 0 && facts.imageAlts > 0, 'low', facts.images.length ? (facts.imageAlts + '/' + facts.images.length + ' 张有说明') : '缺少商品图片');
  add('aieo.noUnsupportedClaims', 'AIEO', '未发现禁用宣称或编造数字', issues.length === 0, 'high', issues.length ? issues.join('；') : '未命中');
  add('aieo.updated', 'AIEO', '商品资料有更新时间', !!L.updatedAt, 'low', L.updatedAt || '缺少资料更新时间');

  const byCat = {}, counts = { passed: 0, total: checks.length };
  for (const cat of CATS) {
    const sub = checks.filter(c => c.cat === cat);
    const passed = sub.filter(c => c.ok).length;
    byCat[cat] = { passed, total: sub.length, score: sub.length ? Math.round(passed / sub.length * 100) : 0 };
    counts.passed += passed;
  }
  const blocked = issues.length > 0;
  const overall = Math.round(counts.passed / counts.total * 100);
  return {
    ok: true, listingId: String(L.id || ''), title: facts.title, locale: facts.locale, market: facts.market,
    facts, missing, answers, answerCount: answers.length, answerMarkdown: md,
    scores: Object.assign({ overall }, byCat), checks, blocked, bannedHits: issues,
    productSchema: schemaOut.productSchema, faqSchema: schemaOut.faqSchema, schemaWarnings: schemaOut.warnings, faqNote: schemaOut.faqNote,
    aiProfile: {
      schemaVersion: 1, type: 'product-ai-profile', generatedAt: new Date().toISOString(),
      product: facts, answers, structuredData: { product: schemaOut.productSchema, faq: schemaOut.faqSchema }, boundaries: [BASE_BOUNDARY]
    },
    engines: AI_ENGINES.map(e => ({ id: e.id, name: e.name, agents: e.agents })),
    boundary: BASE_BOUNDARY,
    generatedAt: new Date().toISOString()
  };
}

function summarize(listing, opts) {
  const p = buildProductProfile(listing, opts);
  if (!p.ok) return p;
  return {
    ok: true, listingId: p.listingId, title: p.title, status: listing.status || 'draft',
    scores: p.scores, missingCount: p.missing.length, missing: p.missing.map(m => m.label),
    answerCount: p.answerCount, blocked: p.blocked, bannedHits: p.bannedHits
  };
}

module.exports = { AI_ENGINES, CATS, BASE_BOUNDARY, buildProductProfile, summarize, factsOf, buildAnswers };
