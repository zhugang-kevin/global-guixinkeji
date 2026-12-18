'use strict';
const crypto = require('crypto');
// ============================================================
// review-core.js — Listing 交付质检（规则审稿器）
// ------------------------------------------------------------
// 定位：不联网、不读凭证、不写数据，只做「按公开标准打分」这一件事。
// 依据：docs/验收标准_v1.md（H01-H20 硬门禁 + 7 维质量分）。
// 诚实边界：本模块是规则估分，不是绝对质量结论；AI 审稿未接通时
//           明确返回 AI_REVIEW_UNAVAILABLE，绝不假装已审。
// ============================================================

const RUBRIC_VERSION = 'v1.0';
const SCORE_METHOD = 'rules-heuristic-v1';
const PASS_SCORE = 90;

const ABSOLUTE = [
  'best ', 'the best', 'perfect', '100%', 'guaranteed', 'guarantee',
  'cure', 'cures', 'heal', 'heals', 'treats', 'fda', 'antibacterial',
  'sterilized', 'medical grade', 'no.1', '#1', 'number one'
];
const BRANDS = [
  'nike', 'adidas', 'apple', 'disney', 'gucci', 'chanel', 'lv', 'louis vuitton',
  'prada', 'rolex', 'starbucks', 'hello kitty', 'marvel', 'pokemon', 'barbie'
];
const PROHIBITED = [
  'ivory', 'rhino horn', 'endangered', 'cites', 'replica', 'counterfeit',
  'weapon', 'ammunition', 'explosive', 'narcotic', 'drug', 'poison'
];
const CONTACT = [
  /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/i,
  /https?:\/\//i, /www\./i,
  /\+?\d[\d\s-]{7,}\d/,
  /wechat|whatsapp|telegram|instagram|facebook|tiktok/i,
  /二维码|扫码|加微信|联系我/
];
const SHIP_CLAIM = [
  /guaranteed delivery/i, /worldwide in \d+/i, /\b[1-3][ -]?days? (worldwide|delivery|shipping)\b/i,
  /100% (on[- ]time|refund|delivery)/i
];

function str(v) { return String(v == null ? '' : v); }
function clean(s) { return str(s).replace(/\s+/g, ' ').trim(); }
function textOf(l) {
  return [l.title, l.desc, (l.tags || []).join(' ')].map(str).join('\n');
}
function bulletsOf(l) {
  if (Array.isArray(l.bullets) && l.bullets.length) return l.bullets.map(str).map(clean).filter(Boolean);
  const desc = str(l.desc);
  return desc.split(/\n/).filter(x => /^\s*-\s+/.test(x)).map(x => clean(x.replace(/^\s*-\s+/, ''))).filter(Boolean);
}
function tagsOf(l) {
  return Array.isArray(l.tags) ? l.tags.map(x => clean(x).toLowerCase()).filter(Boolean) : [];
}
function missingOf(l) {
  return Array.isArray(l.missing) ? l.missing : [];
}
function untranslatedOf(l) {
  return Array.isArray(l.untranslated) ? l.untranslated : [];
}
function hasUnit(s) { return /\d/.test(str(s)) && /(cm|mm|m|g|kg|oz|lb|inch|in)\b/i.test(str(s)); }
function num(v) { const n = Number(v); return Number.isFinite(n) ? n : NaN; }

function aiReviewStub() {
  return {
    available: false,
    code: 'AI_REVIEW_UNAVAILABLE',
    note: '未接通审稿模型；本次仅规则质检 + 人工审稿，不假装 AI 已审。'
  };
}

// ---------- 硬门禁 ----------
function checkHard(l, opts) {
  const hard = [];
  const warn = [];
  const fail = (id, name, detail) => hard.push({ id, name, detail: str(detail) });
  const warning = (id, name, detail) => warn.push({ id, name, detail: str(detail) });
  const text = textOf(l);
  const desc = str(l.desc);
  const title = clean(l.title);
  const tags = tagsOf(l);
  const bullets = bulletsOf(l);
  const missing = missingOf(l);
  const untranslated = untranslatedOf(l);
  const price = priceValue(l);
  const size = clean(l.size);

  // H01 红线词（由调用方把规则包扫描结果传进来）
  const hits = Array.isArray(opts.redlineHits) ? opts.redlineHits : (Array.isArray(l.redlineHits) ? l.redlineHits : []);
  if (hits.length) fail('H01', '红线词', hits.join('、'));

  // H02 未翻译项：材质/工艺/用途是主体信息，必须硬拦；
  // 产地故事/工匠名是可选增强，中文时不进英文正文，只提醒补译。
  const OPTIONAL_UNTRANSLATED = ['产地故事', '工匠名'];
  const mustTranslate = untranslated.filter(x => OPTIONAL_UNTRANSLATED.indexOf(str(x.field)) < 0);
  const niceToTranslate = untranslated.filter(x => OPTIONAL_UNTRANSLATED.indexOf(str(x.field)) >= 0);
  if (mustTranslate.length) {
    fail('H02', '未翻译项', mustTranslate.map(x => str(x.field) + '「' + str(x.value) + '」').join('；'));
  }
  if (niceToTranslate.length) {
    warning('H02', '可选内容未翻译', niceToTranslate.map(x => str(x.field) + '「' + str(x.value) + '」').join('；') + '（已从英文页面省略）');
  }

  // H03 中文残留
  const cjk = text.match(/[\u4e00-\u9fa5]+/g);
  if (cjk) fail('H03', '中文残留', cjk.slice(0, 8).join('、'));

  // H04 标题
  if (title.length < 20 || title.length > 140) fail('H04', '标题长度', '当前 ' + title.length + ' 字符，要求 20-140');
  if (title && title === title.toUpperCase() && /[A-Z]{4,}/.test(title)) fail('H04', '标题全大写', title);
  if (/(\s*[|–-]\s*){2,}/.test(title)) fail('H04', '标题分隔符重复', title);
  const words = title.toLowerCase().split(/[^a-z0-9]+/).filter(w => w.length >= 3);
  const freq = {};
  words.forEach(w => { freq[w] = (freq[w] || 0) + 1; });
  const stuffed = Object.keys(freq).filter(w => freq[w] >= 4);
  if (stuffed.length) fail('H04', '标题关键词堆砌', stuffed.join('、'));

  // H05 卖点
  if (bullets.length !== 5) fail('H05', '卖点数量', '当前 ' + bullets.length + ' 条，要求正好 5 条');
  const seen = {};
  bullets.forEach((b, i) => {
    if (b.length < 60 || b.length > 220) fail('H05', '第 ' + (i + 1) + ' 条卖点长度', b.length + ' 字符（要求 60-220）');
    const k = b.toLowerCase();
    if (seen[k]) fail('H05', '卖点重复', '第 ' + (seen[k]) + ' 条与第 ' + (i + 1) + ' 条重复');
    seen[k] = i + 1;
  });

  // H06 标签
  if (tags.length < 10 || tags.length > 13) fail('H06', '标签数量', '当前 ' + tags.length + ' 个，要求 10-13');
  const tagSeen = {};
  tags.forEach(t => {
    if (t.length > 20) fail('H06', '标签过长', t + '（' + t.length + ' 字符）');
    if (tagSeen[t]) fail('H06', '标签重复', t);
    tagSeen[t] = 1;
  });

  // H07 价格
  if (!(price > 0)) fail('H07', '价格', '必须大于 0 的美元价；当前「' + str(l.price || l.priceUsd || '未填') + '」');
  if (/\[|待填|todo|tbd|placeholder/i.test(text)) fail('H07', '占位符', '标题/描述/标签里还有占位符');

  // H08 尺寸与重量
  if (!size || !hasUnit(size) || /see photos/i.test(size)) fail('H08', '尺寸重量', '要有数值和单位；当前「' + size + '」');

  // H09 事实缺失（构建器已经标出 hard 缺失项）
  const hardMissing = missing.filter(x => x && x.level === 'hard');
  if (hardMissing.length) {
    fail('H09', '事实缺失', hardMissing.map(x => str(x.label || x.field)).join('、'));
  }

  // H10 工匠与产地：没填工匠就不该出现 Made by
  if (!str(l.artisan).trim() && /made by\s+[a-z0-9]/i.test(desc)) {
    fail('H10', '工匠信息', '没有填工匠名，描述里却出现了 Made by');
  }

  // H11 绝对化 / 医疗用语（排除 Best for 这个卖点标签）
  const claimText = text.replace(/best for:/gi, ' ');
  const abs = ABSOLUTE.filter(w => claimText.toLowerCase().includes(w));
  if (abs.length) fail('H11', '绝对化/医疗用语', abs.join('、'));

  // H12 品牌 / 知识产权
  const brandHits = BRANDS.filter(w => new RegExp('(^|[^a-z0-9])' + w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '([^a-z0-9]|$)', 'i').test(text));
  if (brandHits.length) fail('H12', '品牌/知识产权', brandHits.join('、'));

  // H13 禁售 / 危险品
  const banned = PROHIBITED.filter(w => text.toLowerCase().includes(w));
  if (banned.length) fail('H13', '禁售/危险品', banned.join('、'));

  // H14 联系方式 / 外链
  if (CONTACT.some(re => re.test(text))) fail('H14', '联系方式/外链', '描述里不能放邮箱、网址、电话、社交账号或二维码');

  // H15 符号 / 乱码
  if (/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u.test(text)) fail('H15', '表情符号', '标题/描述/标签里不能有表情符号');
  if (/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/.test(text)) fail('H15', '控制字符', '存在不可见控制字符');

  // H16 物流时效承诺
  const shipHit = SHIP_CLAIM.find(re => re.test(text));
  if (shipHit) fail('H16', '物流时效承诺', '不要承诺无法保证的时效：' + shipHit);

  // H17 导出结构在导出时单独检查；这里只提醒
  warning('H17', '导出结构', 'CSV 字段、编码和公式注入在导出时检查');

  // H18 版本/哈希在签收时检查；这里只提醒
  warning('H18', '版本与哈希', '签收时校验内容哈希；内容一变就重审');

  // H19 宗教/政治敏感（规则包未覆盖时至少给出提醒）
  if (!hits.length && /宗教|政治|佛像|经文|寺庙|buddha|thangka|sutra|temple/i.test(text)) {
    fail('H19', '宗教/政治敏感', '命中敏感词；请切换对应规则包或移除相关内容');
  }

  // H20 重复与空段
  const sentences = desc.split(/[.!?]\s+/).map(clean).filter(Boolean);
  const sSeen = {};
  sentences.forEach(s => {
    const k = s.toLowerCase();
    if (sSeen[k]) fail('H20', '重复句', s.slice(0, 60));
    sSeen[k] = 1;
  });
  if (/\n\s*\n\s*\n/.test(desc)) warning('H20', '空段落', '描述里有连续空行');

  return { hard, warn };
}

// ---------- 质量分（规则估分，不是绝对结论） ----------
function scoreDimensions(l) {
  const text = textOf(l);
  const desc = str(l.desc);
  const tags = tagsOf(l);
  const bullets = bulletsOf(l);
  const title = clean(l.title);
  const size = clean(l.size);
  const price = priceValue(l);
  const missing = missingOf(l);
  const untranslated = untranslatedOf(l);
  const facts = l.facts || {};
  const typeFact = str(facts.type || l.type);
  const matFact = str(facts.material || l.material);
  const craftFact = str(facts.craft || l.craft);
  const useFact = str(facts.use || l.use);

  // 自然英文 25
  let natural = 25;
  if (/[\u4e00-\u9fa5]/.test(text)) natural -= 10;
  if (untranslated.length) natural -= 8;
  if (/[ \t]{2,}/.test(desc)) natural -= 3;
  const longSentences = desc.split(/[.!?]\s+/).filter(s => s.split(/\s+/).length > 40).length;
  natural -= Math.min(8, longSentences * 4);
  if (/\b(by hand-polished|finished with hand|made of mixed material)\b/i.test(desc)) natural -= 6;
  natural = Math.max(0, natural);

  // 具体性 20
  let specific = 0;
  if (matFact.trim()) specific += 5;
  if (size && hasUnit(size) && !/see photos/i.test(size)) specific += 5;
  if (craftFact.trim()) specific += 5;
  if (useFact.trim() || (bullets[3] && !/see photos/i.test(bullets[3]))) specific += 5;
  specific = Math.min(20, specific);

  // 关键词相关性 15
  let keyword = 15;
  const typeWords = clean(typeFact).toLowerCase().split(/[^a-z0-9]+/).filter(w => w.length >= 3);
  const titleLower = title.toLowerCase();
  const tagText = tags.join(' ');
  if (typeWords.length && !typeWords.every(w => titleLower.includes(w))) keyword -= 4;
  if (matFact.trim() && !tags.some(t => t.includes(matFact.toLowerCase().split(/\s+/)[0]))) keyword -= 3;
  if (useFact.trim() && !tagText.includes(useFact.toLowerCase().split(/\s+/)[0])) keyword -= 3;
  keyword = Math.max(0, keyword);

  // 卖点清晰 15
  let benefit = 15;
  if (bullets.length !== 5) benefit -= 5;
  bullets.forEach(b => { if (b.length < 60) benefit -= 2; });
  const dup = new Set(bullets.map(b => b.toLowerCase())).size !== bullets.length;
  if (dup) benefit -= 3;
  benefit = Math.max(0, benefit);

  // 一致性 10
  let consistency = 10;
  if (!(price > 0)) consistency -= 4;
  if (!size || !hasUnit(size) || /see photos/i.test(size)) consistency -= 3;
  if (str(l.handmade) === 'true' || l.handmade === true) {
    if (l.craftKind === 'machine') consistency = 0;
    if (l.craftKind === 'handfinished' && /\bhandmade\b/i.test(title)) consistency = 0;
  }
  consistency = Math.max(0, consistency);

  // 风险表达 10
  let risk = 10;
  const claimText = text.replace(/best for:/gi, ' ');
  if (ABSOLUTE.some(w => claimText.toLowerCase().includes(w))) risk -= 5;
  if (CONTACT.some(re => re.test(text))) risk -= 5;
  const brandHit = BRANDS.some(w => text.toLowerCase().includes(w));
  if (brandHit) risk -= 5;
  risk = Math.max(0, risk);

  // 可读性 5
  let readability = 5;
  const words = desc.split(/\s+/).filter(Boolean).length;
  if (words > 220) readability -= 2;
  if (/(.)\1{4,}/.test(desc)) readability -= 2;
  if (missing.filter(x => x && x.level === 'hard').length) readability -= 1;
  readability = Math.max(0, readability);

  return { natural, specific, keyword, benefit, consistency, risk, readability };
}

function summarizeScore(d) {
  return Object.keys(d).reduce((n, k) => n + d[k], 0);
}

function check(listing, opts) {
  const l = listing || {};
  const o = opts || {};
  const h = checkHard(l, o);
  const dims = scoreDimensions(l);
  const rawScore = summarizeScore(dims);
  const score = Math.min(95, rawScore);
  const ok = h.hard.length === 0 && score >= PASS_SCORE;
  return {
    ok,
    passScore: PASS_SCORE,
    score,
    rawScore,
    scoreCap: 95,
    scoreCapReason: '规则审稿最高 95 分；满分只能由人工签收。',
    dimensions: dims,
    hardFailures: h.hard,
    warnings: h.warn,
    scoreMethod: SCORE_METHOD,
    rubricVersion: RUBRIC_VERSION,
    aiReview: aiReviewStub(),
    scoreNote: '规则估分，不是绝对质量结论；最终以人工签收为准。',
    checkedAt: new Date().toISOString()
  };
}

function summarize(results) {
  const arr = Array.isArray(results) ? results : [];
  const total = arr.length;
  const pass = arr.filter(r => r && r.ok).length;
  const avgScore = total ? Math.round(arr.reduce((n, r) => n + (r && r.score || 0), 0) / total) : 0;
  const hard = {};
  arr.forEach(r => (r && r.hardFailures || []).forEach(f => { hard[f.id] = (hard[f.id] || 0) + 1; }));
  return { total, pass, fail: total - pass, avgScore, hard, aiAvailable: false, rubricVersion: RUBRIC_VERSION };
}

// 内容指纹：覆盖全部会被交付出去的字段。
// 只哈希标题/描述/标签是不够的：价格、尺寸、材质改了，旧的签收也必须失效。
// 生成、保存、导出、签收都调用同一个函数，保证同一份内容只有一个核对码。
function priceValue(l) {
  const o = l || {};
  let v = o.priceUsd;
  if (v === undefined || v === null || v === '') v = o.price;
  if (typeof v === 'number' && Number.isFinite(v)) return Math.round(v * 100) / 100;
  const n = Number(String(v == null ? '' : v).replace(/[^0-9.]/g, ''));
  return Number.isFinite(n) && String(v).trim() !== '' ? Math.round(n * 100) / 100 : null;
}

function deliverySnapshot(l) {
  const o = l || {};
  const f = o.facts && typeof o.facts === 'object' ? o.facts : {};
  return {
    title: clean(o.title),
    desc: str(o.desc).replace(/\r\n/g, '\n').trim(),
    ...((clean(o.metaTitle) || clean(o.metaDescription)) ? { metaTitle: clean(o.metaTitle), metaDescription: clean(o.metaDescription) } : {}),
    tags: tagsOf(o),
    bullets: bulletsOf(o),
    priceUsd: priceValue(o),
    size: clean(o.size),
    material: clean(f.material || o.material),
    craft: clean(f.craft || o.craft),
    use: clean(f.use || o.use),
    region: clean(f.region || o.region),
    type: clean(f.type || o.type),
    // All Shopify delivery inputs are approval-bound. Older, narrower signatures
    // intentionally require a new review. Generated defaults resolve identically
    // before and after the queue writes them back.
    ...(o.platform === 'Shopify' && o.source !== 'merchant-photos' ? {
      platform: o.platform, storeId: clean(o.storeId),
      shopifySku: clean(o.shopifySku) || require('./shopify-identity').defaultSku(o),
      shopifyHandle: clean(o.shopifyHandle) || require('./shopify-identity').defaultHandle(o),
      shopifyVariants: o.shopifyVariants || [], shopifyImages: o.shopifyImages || [],
      facts: { c3_specs: f.c3_specs || f.attributes || {} },
      shopifyTarget: o.shopifyTarget || null
    } : {}),
    ...(o.source === 'merchant-photos' ? {
      source: o.source, storeId: clean(o.storeId), photoTarget: o.photoTarget || null,
      shopifySku: clean(o.shopifySku), shopifyHandle: clean(o.shopifyHandle),
      shopifyImages: o.shopifyImages || [], shopifyVariants: o.shopifyVariants || [],
      facts: { category: clean(f.category), article: clean(f.article) }
    } : {})
  };
}

function contentHash(l) {
  const payload = JSON.stringify(deliverySnapshot(l));
  return 'sha256:' + crypto.createHash('sha256').update(payload, 'utf8').digest('hex');
}

module.exports = {
  RUBRIC_VERSION, SCORE_METHOD, PASS_SCORE,
  check, summarize, checkHard, scoreDimensions,
  bulletsOf, tagsOf, aiReviewStub, contentHash, deliverySnapshot, priceValue
};
