(function () {
'use strict';
// Shared by the article editor and the server-side content-score adapter.
/* 内容 SEO / GEO / AEO / AIEO 发布前评分。只检查结构与可读性，不保证收录、排名或 AI 引用。 */
function len(v) { return Array.from(String(v == null ? '' : v).trim()).length; }
function hasHeading(content) { return /(^|\n)##\s+\S/m.test(String(content || '')); }
function isPublicReference(value) {
  try {
    const url = new URL(value);
    return /^https:\/\//i.test(value) && url.protocol === 'https:' && !url.username && !url.password && !/\s/.test(value);
  } catch { return false; }
}
function scoreContent(input) {
  const o = input || {};
  const title = String(o.title || '').trim();
  const content = String(o.content || '').trim();
  const excerpt = String(o.excerpt || '').trim();
  const metaTitle = String(o.meta_title || o.metaTitle || '').trim();
  const metaDesc = String(o.meta_description || o.metaDescription || '').trim();
  const answer = String(o.answer || '').trim();
  const alt = String(o.alt_text || o.altText || '').trim();
  const question = String(o.question || '').trim();
  const reference = String(o.reference || '').trim();
  const checks = [
    { id: 'title', area: '基础', ok: len(title) >= 10 && len(title) <= 85, weight: 10, label: '标题长度合理（10–85 字符）' },
    { id: 'content', area: '基础', ok: len(content) >= 300 && len(content) <= 6000, weight: 15, label: '正文 300–6000 字符' },
    { id: 'excerpt', area: '基础', ok: len(excerpt) >= 40 && len(excerpt) <= 240, weight: 10, label: '摘要 40–240 字符' },
    { id: 'meta_title', area: 'SEO', ok: len(metaTitle) >= 10 && len(metaTitle) <= 70, weight: 10, label: '搜索标题 10–70 字符' },
    { id: 'meta_description', area: 'SEO', ok: len(metaDesc) >= 50 && len(metaDesc) <= 200, weight: 15, label: '搜索描述 50–200 字符' },
    { id: 'question_answer', area: 'AEO', ok: !!question && len(answer) >= 30 && len(answer) <= 320, weight: 15, label: '有明确问答且回答 30–320 字符' },
    { id: 'reference', area: 'GEO', ok: isPublicReference(reference), weight: 10, label: '关键事实附有安全的公开出处' },
    { id: 'headings', area: 'AIEO', ok: hasHeading(content), weight: 10, label: '正文含 ## 小标题结构' },
    { id: 'alt_text', area: '图片', ok: len(alt) >= 5 && len(alt) <= 125 && !/\.(jpg|jpeg|png|webp)$/i.test(alt), weight: 5, label: '图片说明 5–125 字符且非文件名' }
  ];
  const total = checks.reduce((s, c) => s + c.weight, 0);
  const got = checks.reduce((s, c) => s + (c.ok ? c.weight : 0), 0);
  const score = Math.round(got / total * 100);
  return { ok: true, score, passed: checks.filter(c => c.ok).length, total: checks.length, checks, note: '仅检查内容结构，不代表搜索收录、排名或 AI 引用；发布前仍需人工核对事实。' };
}
if (typeof module === 'object' && module.exports) module.exports = { scoreContent };
else window.OPCContentScore = { scoreContent };
})();
