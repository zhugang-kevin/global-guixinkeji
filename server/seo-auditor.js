// ============================================================
// seo-auditor.js — SEO / GEO / AEO / AIEO 真实可运行审计器
// 用户第 11 点：优化层此前是空壳。本模块用「可引用、可复核」的判据逐项核对页面，
// 输出通过/失败 + 理由 + 分类得分。诚实标注：覆盖的是**代表性、可引用子集**，
// 并非凭空声称已核对 400-500 项（那需要长期维护的规则集，此处不实构）。
// 零依赖。
// ============================================================

// 审计判据：每条都带可复核理由（基于公开 SEO/结构化数据/国际化/问答与 AI 检索常识）。
// check(page) 返回 { pass, detail }。page 为归一化页面对象（见 audit() 字段说明）。
const CHECKS = [
  // ---------- SEO ----------
  { id: 'seo.title', cat: 'SEO', sev: 'high', title: '标题存在且长度 10–60',
    rationale: '标题是搜索结果首要信号；过短/过长折损点击与相关性。',
    check: p => len(p.title) >= 10 && len(p.title) <= 60 },
  { id: 'seo.desc', cat: 'SEO', sev: 'high', title: '描述存在且长度 50–160',
    rationale: 'meta description 常作为摘要展示，影响点击率。',
    check: p => len(p.metaDescription) >= 50 && len(p.metaDescription) <= 160 },
  { id: 'seo.lang', cat: 'SEO', sev: 'high', title: 'lang 属性存在且有效',
    rationale: 'lang 帮助搜索引擎与读写器判定语言，影响相关性。',
    check: p => /^[a-z]{2}(-[A-Z]{2})?$/.test(p.lang || '') },
  { id: 'seo.canonical', cat: 'SEO', sev: 'med', title: '存在 canonical 规范链接',
    rationale: '避免重复内容分散权重。',
    check: p => !!p.canonical },
  { id: 'seo.robots', cat: 'SEO', sev: 'high', title: '未被 noindex 屏蔽',
    rationale: 'noindex 会使页面不出现在索引中。',
    check: p => !/noindex/i.test(p.robots || '') },
  { id: 'seo.h1', cat: 'SEO', sev: 'med', title: '恰有一个 H1',
    rationale: '清晰的主标题层级有助于主题判定。',
    check: p => Array.isArray(p.h1) && p.h1.length === 1 },
  { id: 'seo.viewport', cat: 'SEO', sev: 'med', title: '移动端 viewport 声明',
    rationale: '移动优先索引要求页面适配移动端。',
    check: p => p.viewport === true },
  { id: 'seo.https', cat: 'SEO', sev: 'high', title: '使用 HTTPS',
    rationale: 'HTTPS 是排名轻量信号且为用户安全要求；**无法确认时必须判失败，不得默认通过**。',
    check: p => p.https === true },
  { id: 'seo.alt', cat: 'SEO', sev: 'med', title: '图片具备 alt 文本',
    rationale: 'alt 提供图片上下文并提升可访问性/图片检索。',
    check: p => p.images.total === 0 || (p.images.withAlt / p.images.total) >= 0.9 },
  { id: 'seo.jsonld', cat: 'SEO', sev: 'med', title: '存在 JSON-LD 结构化数据',
    rationale: '结构化数据支撑富媒体结果（rich results）。',
    check: p => Array.isArray(p.jsonLd) && p.jsonLd.length > 0 },
  { id: 'seo.og', cat: 'SEO', sev: 'low', title: 'Open Graph 基础标签',
    rationale: '社交分享卡片质量影响传播。',
    check: p => p.og && p.og.title && p.og.description && p.og.image },

  // ---------- GEO（地理/国际化定向）----------
  { id: 'geo.hreflang', cat: 'GEO', sev: 'high', title: 'hreflang 含 x-default 且成对',
    rationale: '国际化页面需 hreflang 互指并含 x-default，避免错误地域定向。',
    check: p => {
      const hl = p.hreflang || [];
      if (hl.length < 2) return false;
      const hasX = hl.some(x => (x.hreflang || '').toLowerCase() === 'x-default');
      const selfRef = hl.every(x => x.href && x.href.length > 0);
      return hasX && selfRef;
    } },
  { id: 'geo.localSchema', cat: 'GEO', sev: 'med', title: '含本地/组织 Schema 与地址',
    rationale: '本地商家/组织结构化数据强化地域相关性。',
    check: p => p.orgSchema === true },
  { id: 'geo.locale', cat: 'GEO', sev: 'low', title: '语言与地域信号一致',
    rationale: 'lang 与 hreflang 应相互印证。',
    check: p => /^[a-z]{2}/.test(p.lang || '') && (p.hreflang || []).some(x => (x.hreflang || '').startsWith(p.lang.slice(0, 2))) },

  // ---------- AEO（答案引擎优化）----------
  { id: 'aeo.faqSchema', cat: 'AEO', sev: 'high', title: '含 FAQPage/QAPage Schema',
    rationale: '问答结构化数据提升被答案引擎直接引用的概率。',
    check: p => p.faqSchema === true },
  { id: 'aeo.snippet', cat: 'AEO', sev: 'med', title: '存在可直接引用的问答文本',
    rationale: '清晰的问题-答案段落更易被抽取为答案。',
    check: p => p.hasFaqText === true },
  { id: 'aeo.heading', cat: 'AEO', sev: 'low', title: '标题层级利于片段抽取',
    rationale: '规范 h1/h2/h3 便于答案引擎定位。',
    check: p => p.h1 && p.h1.length >= 1 },

  // ---------- AIEO（AI 引擎优化）----------
  { id: 'aieo.entity', cat: 'AIEO', sev: 'high', title: '实体清晰（组织/产品标识）',
    rationale: 'AI 检索依赖明确实体与标识符进行归并与引用。',
    check: p => p.orgSchema === true && !!p.author },
  { id: 'aieo.machineReadable', cat: 'AIEO', sev: 'med', title: '机器可读摘要',
    rationale: 'meta description + JSON-LD 提供可被 AI 直接消费的摘要。',
    check: p => len(p.metaDescription) > 0 && Array.isArray(p.jsonLd) && p.jsonLd.length > 0 },
  { id: 'aieo.citation', cat: 'AIEO', sev: 'med', title: '可引用署名/来源',
    rationale: 'AI 倾向引用带明确作者与来源的内容。',
    check: p => !!p.author },
  { id: 'aieo.multilingual', cat: 'AIEO', sev: 'low', title: '多语言可被发现',
    rationale: 'hreflang 让 AI 检索在不同语言查询下定位到正确版本。',
    check: p => (p.hreflang || []).length >= 1 }
];

function len(s) { return s && typeof s === 'string' ? s.trim().length : 0; }

function audit(page) {
  const items = CHECKS.map(c => {
    let pass = false, detail = '';
    try { const r = c.check(page); pass = !!r; detail = pass ? '通过' : ('未满足：' + c.rationale); }
    catch (e) { pass = false; detail = '检查异常：' + e.message; }
    return { id: c.id, cat: c.cat, sev: c.sev, title: c.title, pass, detail };
  });
  const byCat = {};
  for (const c of ['SEO', 'GEO', 'AEO', 'AIEO']) {
    const sub = items.filter(i => i.cat === c);
    const passed = sub.filter(i => i.pass).length;
    byCat[c] = { total: sub.length, passed, score: sub.length ? Math.round(passed / sub.length * 100) : 0 };
  }
  const passed = items.filter(i => i.pass).length;
  return {
    ok: true,
    total: items.length,
    passed,
    failed: items.length - passed,
    score: Math.round(passed / items.length * 100),
    byCategory: byCat,
    items,
    note: '覆盖为可引用代表性子集（' + items.length + ' 项判据），非凭空声称已核对 400–500 项。'
  };
}

const catalog = require('./seo-catalog');
const { has, arr, abs, httpsOnly, words } = catalog;

// 归一化：只补「缺失」语义（0 / false / ''），绝不补出能让判据通过的假值。
// 反假绿要求：空页面 {} 经过 normalize 后，所有扩展判据仍必须判失败。
function normalize(page) {
  const p = Object.assign({}, page || {});
  p.images = Object.assign({ total: 0, withAlt: 0, withDimensions: 0, httpCount: 0, emptySrc: 0 }, p.images || {});
  p.semantic = Object.assign({ main: false, nav: false, footer: false }, p.semantic || {});
  p.og = Object.assign({ title: '', description: '', image: '' }, p.og || {});
  p.h1 = arr(p.h1); p.headings = arr(p.headings); p.links = arr(p.links);
  p.hreflang = arr(p.hreflang); p.jsonLd = arr(p.jsonLd);
  p.schemaTypes = arr(p.schemaTypes);
  return p;
}

function runCheck(c, page) {
  let pass = false, detail = '';
  try { const r = c.check(page); pass = !!r; detail = pass ? '通过' : ('未满足：' + c.rationale); }
  catch (e) { pass = false; detail = '检查异常：' + e.message; }
  return { id: c.id, cat: c.cat, sev: c.sev, title: c.title, rationale: c.rationale,
    source: c.source || '', tier: 'extended', pass, detail };
}

// 完整报告：21 条发布硬规则（门禁分不变）+ 全部可静态判定判据 + 显式「本地不可判」清单
function auditFull(page) {
  const p = normalize(page);
  const gate = audit(p);
  const items = catalog.EXTENDED.map(c => runCheck(c, p));
  const passed = items.filter(i => i.pass).length;
  const extScore = items.length ? Math.round(passed / items.length * 100) : 0;
  const byCat = {};
  for (const c of ['SEO', 'GEO', 'AEO', 'AIEO']) {
    const sub = items.filter(i => i.cat === c);
    byCat[c] = { total: sub.length, passed: sub.filter(i => i.pass).length,
      score: sub.length ? Math.round(sub.filter(i => i.pass).length / sub.length * 100) : 0 };
  }
  const unverifiable = catalog.EXTERNAL.map(e => ({
    id: e.id, cat: e.cat, title: e.title, rationale: e.requires,
    requires: e.requires, howToVerify: e.howToVerify,
    tier: 'external', verdict: 'unverifiable', pass: null,
    detail: '需外部数据才能判定，既不计通过也不计失败：' + e.requires
  }));
  const decidable = gate.total + items.length;
  const decidablePassed = gate.passed + passed;
  return {
    ok: true,
    // 兼容既有发布门禁：score 仍只由 21 条 gate 硬规则计算，行为不变
    score: gate.score, gateScore: gate.score,
    gate: { total: gate.total, passed: gate.passed, failed: gate.failed, items: gate.items, byCategory: gate.byCategory },
    extended: { total: items.length, passed, failed: items.length - passed, score: extScore, byCategory: byCat, items },
    full: { decidable, passed: decidablePassed, failed: decidable - decidablePassed,
      score: decidable ? Math.round(decidablePassed / decidable * 100) : 0 },
    unverifiable: { total: unverifiable.length, items: unverifiable },
    catalog: { gate: gate.total, extended: items.length, external: unverifiable.length,
      decidable, total: decidable + unverifiable.length },
    scoring: 'score/gateScore = 21 条发布硬规则；full.score = 全部可静态判定判据；external 项 verdict=unverifiable，不计分',
    note: '完整可判定目录 + 显式外部依赖清单；不是把 400–500 项凭空写成已核对。'
  };
}

// 极简 HTML 提取（真实正则解析，非假）：抽取所有门禁与扩展判据所需字段
function extractMeta(html) {
  const H = String(html || '');
  const g = (re) => { const m = H.match(re); return m ? m[1] : ''; };
  const ga = (re) => {
    const flags = re.flags.includes('g') ? re.flags : re.flags + 'g';
    const r = new RegExp(re.source, flags);
    const out = []; let m;
    while ((m = r.exec(H)) !== null) {
      out.push(m[1] !== undefined ? m[1] : m[0]);
      if (m.index === r.lastIndex) r.lastIndex++;
    }
    return out;
  };
  const tagAttr = (tag, name) => {
    const m = tag.match(new RegExp(name + '\\s*=\\s*["\']([^"\']*)["\']', 'i'));
    return m ? m[1] : '';
  };
  // ---- 结构化数据 ----
  const ldRaw = ga(/<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/i);
  let jsonLdInvalid = 0;
  const jsonLd = ldRaw.map(s => { try { return JSON.parse(s.trim()); } catch (e) { jsonLdInvalid++; return null; } }).filter(Boolean);
  const flatten = (v, out) => {
    out = out || [];
    if (Array.isArray(v)) v.forEach(x => flatten(x, out));
    else if (v && typeof v === 'object') { out.push(v); Object.keys(v).forEach(k => { if (k === '@graph' || k[0] !== '@') flatten(v[k], out); }); }
    return out;
  };
  const nodes = flatten(jsonLd);
  const schemaTypes = [];
  for (const j of nodes) if (j['@type']) [].concat(j['@type']).forEach(t => schemaTypes.push(String(t)));
  const typeIs = (re) => schemaTypes.some(t => re.test(t));
  const orgSchema = nodes.some(j => /organization|localbusiness|ngo/i.test(String(j['@type'] || '')) && (j.address || j.location));
  const faqSchema = nodes.some(j => /faqpage|qapage/i.test(String(j['@type'] || '')));
  const orgNodes = nodes.filter(j => /organization|localbusiness/i.test((j['@type'] || '').toString()));
  const orgHasIdentity = orgNodes.some(j => has(j.url) && has(j.logo));
  const orgHasName = orgNodes.some(j => has(j.name));
  const orgHasLogo = orgNodes.some(j => has(j.logo));
  const orgSameAs = orgNodes.some(j => arr(j.sameAs).length > 0 || has(j.sameAs));
  const orgHasContact = orgNodes.some(j => has(j.contactPoint) || has(j.email) || has(j.telephone));
  const addressHasCountry = nodes.some(j => j.address && has(j.address.addressCountry));
  const offerNodes = nodes.filter(j => /^offer$/i.test(String(j['@type'] || '')) ||
    (j.offers && typeof j.offers === 'object'));
  const offerObjs = [];
  for (const j of nodes) {
    if (j['@type'] && /^offer$/i.test(String(j['@type']))) offerObjs.push(j);
    if (j.offers) [].concat(j.offers).forEach(o => { if (o && typeof o === 'object') offerObjs.push(o); });
  }
  const productHasOffer = typeIs(/^product$/i) && offerObjs.some(o => has(o.price) || has(o.lowPrice));
  const offerCurrency = offerObjs.some(o => has(o.priceCurrency));
  const articleHasDate = nodes.some(j => /article|blogposting|newsarticle/i.test(String(j['@type'] || '')) && has(j.datePublished));
  const datePublished = (nodes.find(j => has(j.datePublished)) || {}).datePublished || '';
  const dateModified = (nodes.find(j => has(j.dateModified)) || {}).dateModified || '';
  const schemaHasDescription = nodes.some(j => has(j.description));
  const ratingNodes = nodes.filter(j => /aggregaterating|rating/i.test(String(j['@type'] || '')));
  const ratingValid = ratingNodes.length > 0 && ratingNodes.every(j => has(j.ratingValue) && (has(j.reviewCount) || has(j.ratingCount)));
  const license = (nodes.find(j => has(j.license)) || {}).license || '';
  const authorSameAs = nodes.some(j => /person/i.test(String(j['@type'] || '')) && (has(j.sameAs) || has(j.url)));
  // FAQ 内容真实性
  const faqPairs = [];
  for (const j of nodes) {
    if (!/faqpage|qapage/i.test(String(j['@type'] || ''))) continue;
    for (const q of [].concat(j.mainEntity || [])) {
      if (q && q['@type'] && /question/i.test(String(q['@type'])))
        faqPairs.push({ q: String(q.name || ''), a: String((q.acceptedAnswer || {}).text || '') });
    }
  }
  const faqCount = faqPairs.length;
  const faqAnswersValid = faqCount >= 2 && faqPairs.every(x => x.q.length > 0 && x.a.length > 0);
  const faqSnippetOk = faqCount >= 2 && faqPairs.every(x => x.a.length > 0 && x.a.length <= 300);
  const faqVisibleInBody = faqCount >= 2 && faqPairs.filter(x => H.indexOf(x.q) >= 0).length === faqPairs.length;

  // ---- 链接 / 图片 / 标题 ----
  const linkTags = ga(/<a\b[^>]*>[\s\S]*?<\/a>/i);
  let canonicalHost = '';
  try { canonicalHost = new URL(g(/<link[^>]*rel=["']canonical["'][^>]*href=["']([^"']+)["']/i)).hostname; } catch (e) { /* 相对 canonical */ }
  const links = linkTags.map(t => {
    const href = tagAttr(t, 'href');
    let host = '';
    try { host = new URL(href).hostname; } catch (e) { /* 相对链接 */ }
    // 内部 = 相对路径，或与 canonical 同主机（真实主机名比对，不靠字符串猜）
    return { href, text: t.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim(),
      rel: tagAttr(t, 'rel'), internal: !host || (!!canonicalHost && host === canonicalHost) };
  });
  const imgTags = ga(/<img\b[^>]*>/i);
  let withAlt = 0, withDimensions = 0, httpCount = 0, emptySrc = 0;
  for (const t of imgTags) {
    const alt = tagAttr(t, 'alt');
    if (alt.trim()) withAlt++;
    if (tagAttr(t, 'width') && tagAttr(t, 'height')) withDimensions++;
    const src = tagAttr(t, 'src');
    if (!src) emptySrc++;
    if (/^http:\/\//i.test(src)) httpCount++;
  }
  const h1 = ga(/<h1[^>]*>([\s\S]*?)<\/h1>/i).map(s => s.replace(/<[^>]+>/g, '').trim());
  const headings = [];
  const hRe = /<h([1-6])[^>]*>([\s\S]*?)<\/h\1>/gi;
  let hm; while ((hm = hRe.exec(H)) !== null)
    headings.push({ level: Number(hm[1]), text: hm[2].replace(/<[^>]+>/g, '').trim() });
  const bodyText = H.replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' ');
  const para = H.match(/<p[^>]*>([\s\S]*?)<\/p>/i);
  const firstParagraph = para ? para[1].replace(/<[^>]+>/g, '').trim() : '';

  // ---- meta 映射（name / property 统一小写键）----
  const metaMap = {};
  for (const t of ga(/<meta\b[^>]*>/i)) {
    const k = tagAttr(t, 'name') || tagAttr(t, 'property');
    const v = tagAttr(t, 'content');
    if (k) metaMap[k.toLowerCase()] = v;
  }
  const meta = k => metaMap[k] || '';
  const og = {
    title: g(/<meta[^>]*property=["']og:title["'][^>]*content=["']([^"']*)["']/i),
    description: g(/<meta[^>]*property=["']og:description["'][^>]*content=["']([^"']*)["']/i),
    image: g(/<meta[^>]*property=["']og:image["'][^>]*content=["']([^"']*)["']/i)
  };
  const hreflang = [];
  const linkTagsAll = ga(/<link\b[^>]*>/i);
  for (const t of linkTagsAll) {
    const hl = tagAttr(t, 'hreflang');
    if (hl) hreflang.push({ hreflang: hl, href: tagAttr(t, 'href') });
  }
  const canonical = g(/<link[^>]*rel=["']canonical["'][^>]*href=["']([^"']+)["']/i);
  const viewportContent = g(/<meta[^>]*name=["']viewport["'][^>]*content=["']([^"']*)["']/i);
  const charsetMatch = H.match(/<meta[^>]*charset=["']?([^"'>\s]+)/i) ||
    H.match(/<meta[^>]*http-equiv=["']content-type["'][^>]*content=["'][^"']*charset=([^"';\s]+)/i);
  const charset = charsetMatch ? charsetMatch[1] : '';
  const charsetIdx = charsetMatch ? charsetMatch.index : -1;
  const favicon = (linkTagsAll.find(t => /rel=["'](?:icon|shortcut icon)["']/i.test(t)) || '') && tagAttr(linkTagsAll.find(t => /rel=["'](?:icon|shortcut icon)["']/i.test(t)) || '', 'href');
  const httpResources = ga(/(?:src|href)\s*=\s*["'](http:\/\/[^"']+)["']/i);
  const descRaw = g(/<meta[^>]*name=["']description["'][^>]*content=["']([^"']*)["']/i);
  const descHasRawQuote = /["']/.test(descRaw);

  return {
    title: g(/<title[^>]*>([\s\S]*?)<\/title>/i),
    metaDescription: descRaw,
    lang: g(/<html[^>]*lang=["']([^"']+)["']/i),
    canonical,
    robots: g(/<meta[^>]*name=["']robots["'][^>]*content=["']([^"']*)["']/i) || 'index,follow',
    hreflang,
    og, jsonLd, orgSchema, faqSchema,
    viewport: /<meta[^>]*name=["']viewport["']/i.test(H),
    images: { total: imgTags.length, withAlt, withDimensions, httpCount, emptySrc },
    h1, bodyText,
    // 诚实：HTML 里看不出协议。旧实现硬编码 https:true，导致 auditHtml(html)
    // 不带 url 时这一条**无条件通过** —— 一个没有依据的假验证。
    https: null,
    author: meta('author'),
    hasFaqText: /<h[23][^>]*>[^<]*\?<\/h[23]>/i.test(H),
    // ---- 扩展字段（全部真实解析，未填空值冒充通过）----
    doctype: /^\s*<!doctype html>/i.test(H),
    charset, charsetEarly: charsetIdx >= 0 && charsetIdx < 1024,
    descHasRawQuote, viewportContent,
    headings, links,
    favicon, themeColor: meta('theme-color'),
    metaRefresh: /<meta[^>]*http-equiv=["']refresh["']/i.test(H),
    frameCount: (H.match(/<(?:i?frame)\b/gi) || []).length,
    semantic: { main: /<main\b/i.test(H), nav: /<nav\b/i.test(H), footer: /<footer\b/i.test(H) },
    wordCount: words(bodyText).length,
    noscriptBlocker: /<noscript[^>]*>[\s\S]{80,}<\/noscript>/i.test(H),
    jsonLdInvalid, schemaTypes, productHasOffer, articleHasDate, orgHasIdentity,
    ratingBlocks: ratingNodes.length, ratingValid,
    ogUrl: meta('og:url'), ogType: meta('og:type'), ogSiteName: meta('og:site_name'),
    ogLocale: meta('og:locale'), ogLocaleAlternate: meta('og:locale:alternate'),
    ogImageAlt: meta('og:image:alt'), ogImageWidth: meta('og:image:width'), ogImageHeight: meta('og:image:height'),
    twitterCard: meta('twitter:card'), twitterTitle: meta('twitter:title'), twitterDesc: meta('twitter:description'),
    offerCurrency, addressHasCountry,
    faqCount, faqAnswersValid, faqSnippetOk, faqVisibleInBody,
    questionHeadings: headings.filter(x => x.level >= 2 && /\?|？/.test(x.text)).length,
    firstParagraph,
    tableWithHeader: (H.match(/<table\b[^>]*>[\s\S]*?<th\b/gi) || []).length,
    definitionTerms: (H.match(/<dt\b/gi) || []).length,
    citeCount: (H.match(/<cite\b/gi) || []).length,
    authorSameAs,
    orgSameAs, orgHasLogo, datePublished, dateModified, schemaHasDescription,
    paywallMarker: /paywall|订阅后可见|subscribe to read/i.test(H),
    license, orgHasName, orgHasContact,
    httpResourceCount: httpResources.length
  };
}

function auditHtml(html, url) {
  const page = extractMeta(html);
  if (url) page.https = /^https:/i.test(url);
  return audit(page);
}
function auditHtmlFull(html, url) {
  const page = extractMeta(html);
  if (url) page.https = /^https:/i.test(url);
  return auditFull(page);
}

const COVERAGE_NOTE = '21 条为发布门禁硬规则；完整可静态判定目录见 seo-catalog.js；需外部数据的项显式标 unverifiable。';
module.exports = {
  CHECKS, audit, auditFull, auditHtml, auditHtmlFull, extractMeta, normalize, len,
  COVERAGE: CHECKS.length,
  DECIDABLE_COVERAGE: CHECKS.length + catalog.EXTENDED.length,
  UNVERIFIABLE_COVERAGE: catalog.EXTERNAL.length,
  CATALOG_COVERAGE: CHECKS.length + catalog.EXTENDED.length + catalog.EXTERNAL.length,
  EXTENDED: catalog.EXTENDED, EXTERNAL: catalog.EXTERNAL, COVERAGE_NOTE
};
