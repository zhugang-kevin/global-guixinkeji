'use strict';
/* GEO / AEO / AIEO 写作质量检查（确定性、离线）。
   参考公开 MIT 资料的写作原则后自行实现，不复制第三方代码：
   - Answer-first / quick answer：开头 40–60 词直接回答，不要空泛开场；
   - 问题式 H2 + 可独立引用的回答块（至少 2 个）；
   - 每个 H2 段落自成一体，长短适中，段落紧凑；
   - 具体事实、单位、限制与步骤优先，避免空话、套话和 AI 腔；
   - 不编造数字、来源、专家观点、认证或评论。
   只给出结构与表达建议，不代表搜索排名或 AI 引用保证。 */

const PAGE_TYPES = ['guide', 'comparison', 'use_case', 'definition', 'faq'];
const PAGE_LABELS = {
  guide: '操作指南', comparison: '对比/怎么选', use_case: '使用场景', definition: '概念/是什么', faq: '问答/疑虑'
};
const FILLER = [
  [/in today's (?:fast[- ]paced|digital|modern|ever[- ]changing) world/i, '空泛开场'],
  [/\b(?:ever[- ]evolving|rapidly evolving|fast[- ]paced)\b/i, '行业套话'],
  [/\b(?:delve into|dive deep into|unlock the power of|game[- ]changer|cutting[- ]edge|revolutioniz\w*|seamless(?:ly)?|elevate your|take (?:it|your \w+) to the next level|look no further|whether you(?:'| a)re a .* or a .*)\b/i, '空泛营销词'],
  [/\b(?:in conclusion|to sum up|needless to say|it is important to note that|when it comes to)\b/i, '填充连接语'],
  [/\b(?:experts (?:say|believe)|studies show|research shows|industry reports? (?:show|suggest)|many teams find)\b/i, '无来源归因']
];
const STOP = new Set(['the', 'and', 'for', 'with', 'from', 'your', 'our', 'that', 'this', 'into', 'about', 'what', 'when', 'where', 'which', 'how', 'why', 'are', 'is', 'to', 'of', 'a', 'an', 'in', 'on', 'or', 'by', 'as', 'at', 'be', 'it']);

function clean(v) { return String(v == null ? '' : v).trim(); }
function words(s) { return clean(s).split(/\s+/).filter(Boolean); }
function wc(s) { return words(s).length; }
function len(s) { return Array.from(clean(s)).length; }
function tokens(s) {
  return Array.from(new Set(clean(s).toLowerCase().replace(/[^a-z0-9\u4e00-\u9fa5\s-]/g, ' ').split(/\s+/).filter(w => w.length >= 4 && !STOP.has(w))));
}
function normalizePageType(v) {
  const s = clean(v).toLowerCase();
  return PAGE_TYPES.includes(s) ? s : '';
}
function isQuestionHeading(line) {
  const h = clean(line).replace(/^##\s+/, '');
  if (!h) return false;
  if (/[?？]\s*$/.test(h)) return true;
  return /^(what|how|why|which|when|who|where|is|are|can|do|does|should|will)\b/i.test(h) && /[?？]/.test(h);
}
function parseSections(content) {
  const lines = clean(content).split(/\r?\n/);
  const sections = [];
  let cur = null;
  for (const line of lines) {
    const m = /^(#{2,6})\s+(.+)$/.exec(line.trim());
    if (m) {
      cur = { level: m[1].length, heading: m[2].trim(), lines: [] };
      sections.push(cur);
    } else if (cur) cur.lines.push(line);
    else {
      if (!sections.length) { cur = { level: 0, heading: '', lines: [] }; sections.push(cur); }
      else sections[0].lines.push(line);
    }
  }
  return sections.map(s => Object.assign({}, s, { body: s.lines.join('\n').trim(), wc: wc(s.lines.join(' ')) }));
}
function qualityReport(content, opts) {
  const text = clean(content);
  const o = opts || {};
  const title = clean(o.title);
  const sections = parseSections(text);
  const h2 = sections.filter(s => s.level === 2);
  const headings = sections.filter(s => s.level >= 2);
  const paras = text.split(/\n{2,}/).map(p => p.replace(/^#{1,6}\s+.*$/gm, '').trim()).filter(Boolean);
  const firstPara = paras.find(p => wc(p) > 0) || '';
  const firstWords = words(firstPara).slice(0, 60).join(' ');
  const first100 = words(text).slice(0, 100).join(' ').toLowerCase();
  const checks = [];
  const add = (id, area, label, ok, detail) => checks.push({ id, area, label, ok: !!ok, detail: detail || '' });
  const fillerHits = [];
  for (const [re, label] of FILLER) {
    const m = re.exec(text);
    if (m) fillerHits.push(label + '：' + m[0].slice(0, 60));
  }
  const fillerFirst = FILLER.some(([re]) => re.test(firstWords));
  add('answer_first', 'AEO', '开头 60 词内直接进入主题，没有空泛铺垫', wc(firstWords) >= 12 && !fillerFirst && firstWords.split(/[.!?。！？]/).some(s => wc(s) >= 8), fillerFirst ? '开头出现空泛开场/套话' : (wc(firstWords) < 12 ? '开头过短或缺少完整句子' : ''));
  const questions = h2.filter(s => isQuestionHeading('## ' + s.heading)).length;
  add('question_headings', 'AEO', '至少 1 个问句式 H2 小标题', questions >= 1, questions ? ('问句小标题 ' + questions + ' 个') : '把至少一个 H2 写成读者会问的问题');
  const goodChunks = h2.filter(s => s.wc >= 25);
  add('standalone_answers', 'AEO', '至少 2 个可独立引用的回答块（H2 段 ≥25 词）', goodChunks.length >= 2, '合格回答块 ' + goodChunks.length + ' 个');
  const maxPara = paras.reduce((m, p) => Math.max(m, wc(p)), 0);
  add('short_paragraphs', 'AEO', '段落简短（单段不超过 150 词）', paras.length > 0 && maxPara <= 150, '最长段落 ' + maxPara + ' 词');
  const levels = headings.map(h => h.level);
  let hierarchy = levels.length > 0 && levels[0] === 2;
  for (let i = 1; i < levels.length; i++) if (levels[i] - levels[i - 1] > 1) hierarchy = false;
  add('heading_hierarchy', 'SEO', '标题层级从 H2 开始且不跳级', hierarchy, hierarchy ? '' : '正文从 ## 开始，H2 后再用 ###，不要从 H2 直接跳到 H4');
  const titleTokens = tokens(title);
  const entityHit = !title || titleTokens.length === 0 || titleTokens.some(t => first100.includes(t));
  add('entity_early', 'GEO', '标题主题在开头 100 词内出现', entityHit, entityHit ? '' : '开头 100 词内补充标题主题词，帮助读者和引擎确认页面实体');
  add('no_filler', 'AIEO', '没有空泛套话或 AI 腔填充词', fillerHits.length === 0, fillerHits.join('；'));
  const attributionHits = fillerHits.filter(h => /无来源归因/.test(h));
  add('no_unsupported_attribution', 'AIEO', '没有无来源的专家/研究归因', attributionHits.length === 0, attributionHits.join('；'));
  const sentences = text.split(/(?<=[.!?。！？])\s+|\n+/).map(s => s.trim()).filter(s => wc(s) >= 6);
  const seen = new Set(), duplicates = [];
  for (const s of sentences) {
    const k = s.toLowerCase().replace(/\s+/g, ' ');
    if (seen.has(k)) duplicates.push(k.slice(0, 60));
    seen.add(k);
  }
  add('no_repetition', 'SEO', '没有重复堆砌的句子', duplicates.length === 0, duplicates.length ? duplicates.slice(0, 3).join('；') : '');
  const pageType = normalizePageType(o.pageType);
  if (pageType) {
    const hasTable = /\|.+\|[\s\S]*\n\|?\s*:?-{2,}/.test(text);
    const hasList = /(^|\n)\s*(?:[-*]|\d+[.)])\s+\S/m.test(text);
    const ptOk = pageType === 'comparison' ? (hasTable || goodChunks.length >= 2) : (pageType === 'guide' ? goodChunks.length >= 2 : (pageType === 'faq' ? questions >= 1 || /^##\s+.*\?/m.test(text) : goodChunks.length >= 2 || hasList));
    add('page_type_structure', 'AEO', '内容结构匹配所选文章类型', ptOk, ptOk ? '' : '文章类型结构不完整；按对应模板补充回答块/步骤/对比表');
  }
  const passed = checks.filter(c => c.ok).length;
  const score = Math.round(passed / checks.length * 100);
  const warnings = checks.filter(c => !c.ok).map(c => c.label + (c.detail ? '（' + c.detail + '）' : ''));
  return {
    ok: true, score, passed, total: checks.length, checks, warnings, fillerHits,
    wordCount: wc(text), headingCount: h2.length, questionHeadings: questions, pageType: pageType || 'guide',
    note: '只检查结构与表达质量，不代表搜索排名、收录或 AI 引用；发布前仍需核对事实与来源。'
  };
}

module.exports = { PAGE_TYPES, PAGE_LABELS, FILLER, qualityReport, normalizePageType, parseSections, isQuestionHeading };
