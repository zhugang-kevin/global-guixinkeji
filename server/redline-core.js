/**
 * redline-core.js —— 藏区手作跨境出海「单一事实源」规则核心
 *
 * 本文件是红线过滤 + Listing 生成的权威实现，后端 API 与（前端内嵌副本）都从这里派生。
 * 任何规则修改只在此处进行，避免前后端行为漂移。
 *
 * 设计原则（来自已核实方案）：
 *  - 宗教红线：佛像/Buddha、唐卡/Thangka、经轮/prayer wheel、经文/sutra、念珠/mala、
 *    藏香/incense、供品/offering、红珊瑚/red coral、濒危/endangered、CITES
 *    → 命中即 block，不输出 Listing。
 *  - 木制品：木碗/木盘/木盒/木作/核桃木/紫檀/黄杨木/车旋
 *    → 不拦截，但提示需 IPPC 熏蒸标识。
 *  - 仅做结构化英文文案产出；中文输入按词典英译，未命中词保留原文（下游过滤中文残留）。
 */

'use strict';

// ---------- 中英词典（覆盖常见藏区手作） ----------
const TYPE_EN = {
  '藏银吊坠': 'Tibetan Silver Pendant', '藏银项链': 'Tibetan Silver Necklace', '藏银手镯': 'Tibetan Silver Bangle',
  '藏银戒指': 'Tibetan Silver Ring', '藏银耳环': 'Tibetan Silver Earrings', '藏银胸针': 'Tibetan Silver Brooch',
  '牦牛绒围巾': 'Yak Wool Scarf', '牦牛绒披肩': 'Yak Wool Shawl', '牦牛绒帽子': 'Yak Wool Hat',
  '藏毯': 'Tibetan Rug', '氆氇': 'Tibetan Wool Fabric', '藏绣': 'Tibetan Embroidery',
  '木碗': 'Wooden Bowl', '木盘': 'Wooden Tray', '木盒': 'Wooden Box',
  '银壶': 'Silver Teapot', '铜器': 'Brass Ware', '骨雕': 'Bone Carving'
};
const MAT_EN = {
  '925银': '925 sterling silver', '藏银': 'Tibetan silver alloy', '纯银': 'fine silver',
  '牦牛绒': '100% yak down', '牦牛毛': 'yak wool', '羊毛': "lamb's wool", '核桃木': 'walnut wood',
  '紫檀': 'rosewood', '黄铜': 'brass', '绿松石': 'turquoise', '珊瑚': 'coral'
};
const CRAFT_EN = {
  '手工錾刻': 'hand-engraved', '手工锻造': 'hand-forged', '手工编织': 'hand-woven', '手工打造': 'handcrafted',
  '手工车旋': 'hand-turned on lathe', '天然染色': 'naturally dyed', '手工刺绣': 'hand-embroidered', '手工打磨': 'hand-polished'
};
const USE_EN = {
  '礼物': 'gift', '送礼': 'gift', '日常佩戴': 'everyday wear', '佩戴': 'wear', '保暖': 'warmth',
  '装饰': 'home decor', '餐具': 'tableware', '收藏': 'collectible', '旅行': 'travel'
};
const REGION = 'Lhasa, Tibet'; // 默认产地，可由子字段覆盖
const SEP = /[+、/,，]/; // 材质/工艺常见分隔符

// 红线词库（命中即拦截）
const FORBID = [
  { zh: '佛像', en: 'buddha' }, { zh: '唐卡', en: 'thangka' }, { zh: '经轮', en: 'prayer wheel' },
  { zh: '经文', en: 'sutra' }, { zh: '念珠', en: 'mala' }, { zh: '藏香', en: 'incense' },
  { zh: '供品', en: 'offering' }, { zh: '红珊瑚', en: 'red coral' }, { zh: '濒危', en: 'endangered' }, { zh: 'cites', en: 'cites' }
];
// 木制品提示词库（不拦截，仅提示 IPPC）
const WOOD_HINT = ['木碗', '木盘', '木盒', '木作', '核桃木', '紫檀', '黄杨木', '车旋'];

// ---------- 工具函数 ----------
function tEn(k, dict, fallback) { if (!k) return fallback || ''; if (dict[k]) return dict[k]; return k; }
function cap(s) { return s ? s.charAt(0).toUpperCase() + s.slice(1) : ''; }

// 英文红线词采用**词边界**匹配（允许复数 s），避免子串误伤：
//   历史缺陷：朴素子串匹配会让 himalaya 命中 mala（念珠）、
//   excites 命中 cites（CITES）、himalayan 出现在正常文案里就被误拦。
//   修复后：himalaya / himalayan 不再误伤，buddha / thangka / incense
//   等真实命中仍被拦截（复数 budddhas / thangkas / incenses 同样命中）。
const EN_WORD_BOUNDARY = /[a-z0-9]/;
function enHit(text, term) {
  const esc = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp('(^|[^a-z0-9])' + esc + '(s)?([^a-z0-9]|$)', 'i');
  return re.test(text);
}
function hitTerm(t, f) {
  const zhCjk = /[\u4e00-\u9fa5]/.test(f.zh);
  const enCjk = /[\u4e00-\u9fa5]/.test(f.en);
  // 中文按子串匹配（中文无词边界）；非中文一律按词边界匹配
  if (zhCjk) { if (t.includes(f.zh)) return true; }
  else if (enHit(t, f.zh)) return true;
  if (enCjk) { if (t.includes(f.en)) return true; }
  else if (enHit(t, f.en)) return true;
  // 兼容带点写法：C.I.T.E.S. → cites
  if (f.en.includes('.')) return enHit(t.replace(/\./g, ''), f.en.replace(/\./g, ''));
  return false;
}

// 组合词按分隔符拆分逐段翻译（如 "925银+藏银" → "925 sterling silver + Tibetan silver alloy"）
function multiEn(k, dict) {
  if (!k) return '';
  if (dict[k]) return dict[k];
  const parts = k.split(SEP).map(p => p.trim()).filter(Boolean);
  if (parts.length > 1) return parts.map(p => dict[p] || p).join(' + ');
  return k; // 未命中，保留原文（下游 tags 会过滤中文）
}

/**
 * 红线扫描（核心）
 * @param {string} text 待扫描文本（会统一转小写比对）
 * @returns {{block:boolean, hits:string[], wood:boolean}}
 */
function scanRedline(text) {
  const t = (text || '').toLowerCase();
  let block = false, hits = [], wood = false;
  FORBID.forEach(f => {
    if (hitTerm(t, f)) { block = true; hits.push(f.zh + '/' + f.en); }
  });
  WOOD_HINT.forEach(w => { if (t.includes(w.toLowerCase()) || t.includes(w)) wood = true; });
  return { block, hits, wood };
}

/**
 * 给出整改建议（命中红线时调用）
 */
function suggestionFor(hits) {
  if (!hits || !hits.length) return '';
  return '命中红线词：' + hits.join('、') + '。请替换为世俗题材（几何纹、自然、日常生活），移除任何宗教/濒危物种内容后再生成。';
}

/**
 * 构建单条英文 Listing
 * @param {{type,material,craft,size,artisan,story,use,price}} f
 * @returns {{title:string,desc:string,tags:string[]}}
 */
function buildListing(f) {
  f = f || {};
  const typeEn = tEn(f.type, TYPE_EN, 'Tibetan Handcraft');
  const matEn = multiEn(f.material, MAT_EN) || (f.material || 'mixed material');
  const craftEn = multiEn(f.craft, CRAFT_EN) || (f.craft || 'handmade');
  const story = f.story || 'a small workshop in the highlands';
  const useEn = USE_EN[(f.use || '').trim()] || ''; // 未命中则不在标题出现中文
  const price = f.price ? ('$' + f.price) : '[出价待填]';

  const title = `Handmade ${typeEn} – ${cap(matEn)} ${craftEn}, ${REGION}${useEn ? (' ' + useEn) : ''}`.trim();

  const desc =
`Authentic handmade ${typeEn.toLowerCase()}, crafted by ${f.artisan || 'local artisans'} in ${REGION}.

Made of ${matEn.toLowerCase()}, finished with traditional ${craftEn.toLowerCase()} technique passed down through generations of Tibetan makers.

Size & weight: ${f.size || 'see photos'}. Each piece is slightly unique because it is made by hand.

From ${story} — a secular Himalayan craft tradition celebrating geometry, nature and daily life (no religious ritual involved).

Ships in 7–15 days via tracked international parcel. Custom orders welcome. Listed price ${price}.`;

  const matTag = matEn.toLowerCase().split(' ').filter(w => /^[a-z]/i.test(w)).pop() || '';
  const tags = ['handmade', 'Tibetan', 'Himalaya', typeEn.split(' ').pop().toLowerCase(), matTag, 'gift', 'ethnic', 'bohemian'].filter(Boolean);
  return { title, desc, tags };
}

/**
 * 扫描一组字段（与前端字段对齐）：任一字段命中即拦截
 */
function scanFields(f) {
  f = f || {};
  return scanRedline([f.title, f.desc, f.type, f.material, f.craft, f.story, f.use, f.name].join(' '));
}

module.exports = {
  TYPE_EN, MAT_EN, CRAFT_EN, USE_EN, REGION, SEP,
  FORBID, WOOD_HINT,
  tEn, cap, multiEn, scanRedline, suggestionFor, buildListing, scanFields,
  enHit, hitTerm
};
