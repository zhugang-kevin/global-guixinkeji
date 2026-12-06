'use strict';
// ============================================================
// rulepack-core.js — 可配置「合规 / 文案规则包」核心
// ------------------------------------------------------------
// 目的：把原先硬编码在 redline-core / customs-core / ai-core 里的
//       「藏区手作」垂直知识抽成可装载规则包，使同一套通用能力层
//       可服务全国不同品类的小微卖家。
//
// 三条不可违背的约束（否则就是新的假象）：
//  1. 默认包 tibet-handcraft 复用 redline-core 的原函数与原常量，
//     产出逐字节不变 —— 保证既有全链回归不退化。
//  2. 每个包必须带 coverage 显式声明；verified 恒为 false。
//     通用包 enforce=true，命中未覆盖类目必须硬拒绝，绝不静默放行。
//  3. 包偏好按 owner 存储，A 租户切换绝不影响 B 租户。
//
// 依赖方向单向：rulepack-core → redline-core / customs-core / store。
// redline-core 不 require 本模块，避免循环依赖。
// ============================================================
const store = require('./store');
const redline = require('./redline-core');
const customs = require('./customs-core');

// 两个常量承担两件事，不能合并：
//   DEFAULT_PACK_ID —— 新用户默认选中的包（全国化后是通用包）
//   LEGACY_PACK_ID  —— 走原始 redline-core 的包（保证藏区包逐字节零回归）
const DEFAULT_PACK_ID = 'general-cn';
const LEGACY_PACK_ID = 'tibet-handcraft';

// 平台品牌：固定为「外贸系统」，不随规则包变化。
// 规则包只决定合规词库与文案风格，不该改变平台叫什么 —— 否则用户切一次品类，
// 整个系统换个名字，等于告诉他这是个行业专用工具而不是通用平台。
// 出厂值。真正的品牌文案从 data/brand.json 读（没有就用这份），
// 平台负责人可以在「平台管理 → 平台名称与标语」里改，不必动代码。
const DEFAULT_BRAND = {
  mark: '贸',
  title: '外贸系统',
  subtitle: '国际贸易独立站',
  fullTitle: '外贸系统 · 国际贸易独立站'
};

// 一句话定位（登录页与页脚共用同一份，避免两处文案打架）
const DEFAULT_TAGLINE = {
  slogan: '不懂电商，也能把货卖到国外',
  bottomLine: '一步一步来，先把第一单做出来'
};

// 兼容旧引用：默认值就是出厂值
const PLATFORM_BRAND = DEFAULT_BRAND;
const PLATFORM_TAGLINE = DEFAULT_TAGLINE;

const BRAND_FILE = 'brand.json';
// 每个字段的长度上限：品牌文案是给别人看的短句，不接长文
const BRAND_FIELDS = {
  mark: 2, title: 24, subtitle: 40, fullTitle: 40,
  slogan: 60, bottomLine: 60
};

function cleanBrandField(v, fallback, max) {
  if (typeof v !== 'string') return fallback;
  const t = v.trim();
  if (!t) return fallback;
  return t.slice(0, max);
}

function loadBrandOverride() {
  // 文件不存在 → 落回出厂值，不会因为缺文件而启动失败
  const raw = store.load(BRAND_FILE, null);
  return (raw && typeof raw === 'object' && !Array.isArray(raw)) ? raw : {};
}

/** 当前平台品牌（出厂值 + 配置文件覆盖） */
function brand() {
  const o = loadBrandOverride();
  return {
    mark: cleanBrandField(o.mark, DEFAULT_BRAND.mark, BRAND_FIELDS.mark),
    title: cleanBrandField(o.title, DEFAULT_BRAND.title, BRAND_FIELDS.title),
    subtitle: cleanBrandField(o.subtitle, DEFAULT_BRAND.subtitle, BRAND_FIELDS.subtitle),
    fullTitle: cleanBrandField(o.fullTitle, DEFAULT_BRAND.fullTitle, BRAND_FIELDS.fullTitle)
  };
}

/** 当前一句话定位（slogan / bottom line） */
function tagline() {
  const o = loadBrandOverride();
  return {
    slogan: cleanBrandField(o.slogan, DEFAULT_TAGLINE.slogan, BRAND_FIELDS.slogan),
    bottomLine: cleanBrandField(o.bottomLine, DEFAULT_TAGLINE.bottomLine, BRAND_FIELDS.bottomLine)
  };
}

/** 改品牌文案：只接受已知字段，空值保留原值 */
function setBrand(input) {
  const cur = Object.assign({}, brand(), tagline());
  const next = {};
  for (const k of Object.keys(BRAND_FIELDS)) {
    const v = input ? input[k] : undefined;
    next[k] = (typeof v === 'string' && v.trim()) ? v.trim().slice(0, BRAND_FIELDS[k]) : cur[k];
  }
  if (!next.title) return { ok: false, code: 'INVALID', msg: '平台名称不能为空' };
  store.save(BRAND_FILE, next);
  return { ok: true, brand: brand(), tagline: tagline(), saved: next };
}
const PREFS_FILE = 'rulepack_prefs.json';
const CUSTOM_FILE = 'rulepack_custom.json';

// ---------- 内置规则包 ----------
const TIBET_PACK = {
  id: LEGACY_PACK_ID,
  label: '藏区手作',
  builtin: true,
  // 这是「这套规则面向哪个行业」的标签，不是平台品牌（平台品牌恒为 PLATFORM_BRAND）
  brand: {
    mark: '藏',
    title: '藏区手作',
    subtitle: '高原手作工坊',
    fullTitle: '藏区手作'
  },
  dictionaries: {
    typeEn: redline.TYPE_EN, matEn: redline.MAT_EN,
    craftEn: redline.CRAFT_EN, useEn: redline.USE_EN
  },
  region: redline.REGION,
  fallbackType: 'Tibetan Handcraft',
  defaultStory: 'a small workshop in the highlands',
  defaultArtisan: 'local artisans',
  makerLine: 'Tibetan makers',
  traditionLine: 'a secular Himalayan craft tradition celebrating geometry, nature and daily life (no religious ritual involved)',
  tagsBase: ['handmade', 'Tibetan', 'Himalaya'],
  tagsTail: ['gift', 'ethnic', 'bohemian'],
  forbid: redline.FORBID,
  woodHint: redline.WOOD_HINT,
  hsRef: customs.HS_REF,
  aiPersona: 'You are a senior cross-border e-commerce copywriter for Tibetan secular handicrafts.',
  aiConstraints: [
    '1. Absolutely no religious objects, rituals, deities, scriptures, prayer tools, incense, offerings, coral, or endangered species.',
    '2. Keep it secular: geometry, nature, daily life, highland craft heritage.'
  ],
  coverage: {
    verified: false,
    enforce: false,
    scope: '仅藏传宗教器物 / 经文 / 濒危物种题材拦截（10 个词）+ 木制品 IPPC 提示；品类与产地词典仅覆盖藏区手作',
    coveredCategories: ['藏区手作', '银饰', '牦牛绒织物', '木器'],
    uncoveredKeywords: [],
    note: '这是垂直行业规则包，不代表全品类合规。非藏区手作类目请切换到通用包或自定义包；本包不启用类目外硬拦截，其适用范围已在接口与界面明示。',
    externalNote: 'HS 参考表为录入提示，须以《中华人民共和国进出口税则》或报关行确认为准；系统未连接海关数据源。'
  }
};

// 首批 3 个品类的「词库 + 标签 + 保养话术」。
// 只覆盖这 3 个品类，不冒充全品类；未命中的品类仍走通用兜底 + 未翻译披露。
const GENERAL_CATEGORY = {
  hair: {
    label: '发饰',
    types: ['发夹', '抓夹', '发圈', '发绳', '发带', '发箍', '刘海夹', '边夹', '鲨鱼夹', '一字夹', '弹簧夹', '香蕉夹', '发插', '发簪', '头绳'],
    keywords: ['发夹', '发圈', '发绳', '发带', '发箍', '抓夹', '发饰', '头饰'],
    defaultUse: 'everyday hair styling',
    care: 'Wipe with a soft dry cloth. Avoid prolonged contact with water, perfume, and hairspray.',
    tags: ['hair accessory', 'hair styling', 'everyday hair', 'minimalist hair', 'hair fashion', 'daily hair', 'hair design', 'hair ornament']
  },
  stationery: {
    label: '文具',
    types: ['手账本', '便签本', '书签', '贴纸', '明信片', '信纸', '信封', '笔袋', '笔盒', '文件夹', '资料册', '日程本', '练习本', '素描本', '胶带', '印章', '钢笔', '中性笔', '铅笔', '橡皮', '尺子'],
    keywords: ['笔记本', '手账', '书签', '贴纸', '文具', '明信片', '笔袋', '办公', '学习'],
    defaultUse: 'daily notes and planning',
    care: 'Keep dry and store flat to avoid bending, creasing, or ink smudges.',
    tags: ['stationery', 'paper goods', 'desk accessory', 'office supplies', 'school supplies', 'journaling', 'writing', 'paper lover', 'planner', 'minimalist stationery', 'desk styling']
  },
  storage: {
    label: '收纳',
    types: ['收纳袋', '收纳盒', '收纳篮', '收纳箱', '化妆包', '衣物收纳袋', '旅行收纳袋', '首饰盒', '桌面收纳盒', '抽屉分隔盒', '挂袋', '鞋袋', '洗衣袋', '证件包', '数据线收纳包', '耳机收纳盒'],
    keywords: ['收纳', '整理', '化妆包', '首饰盒', '挂袋', '储物'],
    defaultUse: 'home and travel organization',
    care: 'Wipe clean with a damp cloth. Keep away from sharp objects.',
    tags: ['storage', 'organizer', 'home organization', 'travel organizer', 'home storage', 'travel storage', 'gift for home', 'minimalist home', 'daily organization', 'storage accessory']
  }
};

const GENERAL_PACK = {
  id: 'general-cn',
  version: '1.0.0',
  label: '通用小微卖家（全国默认）',
  builtin: true,
  brand: {
    mark: '跨',
    title: '跨境后台作业系统',
    subtitle: '小微卖家履约工作台',
    fullTitle: '跨境后台作业系统'
  },
  dictionaries: {
    typeEn: {
      '手机壳': 'Phone Case', '帆布包': 'Canvas Tote Bag', '托特包': 'Tote Bag', '陶瓷杯': 'Ceramic Mug',
      '棉T恤': 'Cotton T-Shirt', '钥匙扣': 'Keychain', '笔记本': 'Notebook',
      '收纳袋': 'Storage Pouch', '杯垫': 'Coaster',
      '水杯': 'Water Bottle', '保温杯': 'Insulated Tumbler', '餐具': 'Cutlery Set',
      '餐盘': 'Plate', '围裙': 'Apron', '抱枕': 'Cushion Cover', '毛巾': 'Towel',
      '浴巾': 'Bath Towel', '袜子': 'Socks', '帽子': 'Hat', '围巾': 'Scarf',
      '手套': 'Gloves', '耳环': 'Earrings', '项链': 'Necklace', '手链': 'Bracelet',
      '戒指': 'Ring', '发夹': 'Hair Clip', '钱包': 'Wallet', '卡包': 'Card Holder',
      '背包': 'Backpack', '手提袋': 'Handbag', '化妆包': 'Makeup Bag',
      '手机支架': 'Phone Stand', '数据线': 'Cable', '充电宝': 'Power Bank',
      '台灯': 'Desk Lamp', '香薰蜡烛': 'Scented Candle', '香皂': 'Soap Bar',
      '护手霜': 'Hand Cream', '冰箱贴': 'Fridge Magnet', '明信片': 'Postcard',
      '书签': 'Bookmark', '贴纸': 'Sticker Sheet', '毛绒玩具': 'Plush Toy',
      '拼图': 'Jigsaw Puzzle', '积木': 'Building Blocks', '花瓶': 'Vase',
      '花盆': 'Plant Pot', '相框': 'Photo Frame', '挂钟': 'Wall Clock', '镜子': 'Mirror',
      // 发饰
      '抓夹': 'Hair Claw', '发圈': 'Hair Tie', '发绳': 'Hair Tie', '发带': 'Headband',
      '发箍': 'Headband', '刘海夹': 'Bangs Clip', '边夹': 'Side Clip', '鲨鱼夹': 'Hair Claw',
      '一字夹': 'Hair Clip', '弹簧夹': 'Hair Clip', '香蕉夹': 'Banana Clip',
      '发插': 'Hair Stick', '发簪': 'Hair Stick', '头绳': 'Hair Tie',
      // 文具
      '手账本': 'Journal', '便签本': 'Notepad', '信纸': 'Letter Paper', '信封': 'Envelope',
      '笔袋': 'Pencil Case', '笔盒': 'Pencil Box', '文件夹': 'Folder', '资料册': 'Document Folder',
      '日程本': 'Planner', '练习本': 'Exercise Book', '素描本': 'Sketchbook',
      '胶带': 'Washi Tape', '印章': 'Stamp', '钢笔': 'Fountain Pen', '中性笔': 'Gel Pen',
      '铅笔': 'Pencil', '橡皮': 'Eraser', '尺子': 'Ruler',
      // 收纳
      '收纳盒': 'Storage Box', '收纳篮': 'Storage Basket', '收纳箱': 'Storage Box',
      '衣物收纳袋': 'Clothes Storage Bag', '旅行收纳袋': 'Travel Organizer',
      '首饰盒': 'Jewelry Box', '桌面收纳盒': 'Desk Organizer', '抽屉分隔盒': 'Drawer Divider',
      '挂袋': 'Hanging Organizer', '鞋袋': 'Shoe Bag', '洗衣袋': 'Laundry Bag',
      '证件包': 'Document Pouch', '数据线收纳包': 'Cable Organizer', '耳机收纳盒': 'Earbud Case'
    },
    matEn: {
      '棉': 'cotton', '帆布': 'canvas', '陶瓷': 'ceramic', '不锈钢': 'stainless steel',
      'PU皮': 'PU leather', '硅胶': 'silicone', '纸': 'paper',
      '玻璃': 'glass', '亚克力': 'acrylic', '木': 'wood', '木头': 'wood',
      '竹': 'bamboo', '黄铜': 'brass', '铜': 'copper', '铁': 'iron', '铝': 'aluminum',
      '真丝': 'silk', '亚麻': 'linen', '羊毛': 'wool', '涤纶': 'polyester',
      '尼龙': 'nylon', '皮革': 'leather', '橡胶': 'rubber', '树脂': 'resin',
      '石': 'stone', '玛瑙': 'agate', '贝壳': 'shell', '再生纸': 'recycled paper',
      '棉麻': 'cotton-linen', '牛津布': 'oxford fabric', '绒布': 'fleece',
      // 发饰 / 文具 / 收纳常见材质
      '醋酸板材': 'acetate', '醋酸': 'acetate', '板材': 'acetate sheet',
      '合金': 'alloy', '锌合金': 'zinc alloy', '珍珠': 'pearl', '仿珍珠': 'faux pearl',
      '水钻': 'rhinestone', '布艺': 'fabric', '棉布': 'cotton fabric', '纸质': 'paper',
      '硬纸板': 'cardboard', '牛皮纸': 'kraft paper', 'PP': 'PP plastic', 'PET': 'PET plastic',
      '搪瓷': 'enamel', '珐琅': 'enamel', '毛毡': 'felt', '无纺布': 'non-woven fabric',
      '道林纸': 'woodfree paper', '铜版纸': 'coated paper', '白卡纸': 'white cardstock',
      '瓦楞纸': 'corrugated board', '特种纸': 'specialty paper', '宣纸': 'rice paper',
      '海绵': 'foam', 'EVA': 'EVA foam', '缎面': 'satin'
    },
    craftEn: {
      '印刷': 'printed', '刺绣': 'embroidered', '手工缝制': 'hand-stitched',
      '注塑': 'injection-molded', '激光雕刻': 'laser-engraved', '手工打磨': 'hand-polished',
      '手绘': 'hand-painted', '手编': 'hand-woven', '编织': 'woven', '针织': 'knitted',
      '缝制': 'sewn', '热转印': 'heat-transfer', '电镀': 'plated', '喷漆': 'spray-painted',
      '抛光': 'polished', '雕刻': 'carved', '焊接': 'welded', '吹制': 'hand-blown',
      '压铸': 'die-cast', '丝印': 'screen-printed', '水洗': 'garment-washed',
      // 发饰 / 文具 / 收纳常见工艺
      '打磨': 'polished', '手工抛光': 'hand-polished', '包边': 'bound edges',
      '压花': 'embossed', '烫金': 'gold-stamped', '滴胶': 'epoxy-coated', '珐琅': 'enameled',
      '印花': 'printed', '激光切割': 'laser-cut', '模压': 'molded', '组装': 'assembled',
      '手工组装': 'hand-assembled', '车旋': 'hand-turned', '做旧': 'distressed',
      '喷涂': 'spray-coated', '阳极氧化': 'anodized', '植绒': 'flocked', '梭织': 'woven',
      '车缝': 'sewn', '缝线': 'stitched', '热压': 'heat-pressed', '覆膜': 'laminated',
      '装订': 'bound', '胶装': 'perfect-bound', '骑马钉': 'saddle-stitched', '线装': 'thread-bound',
      '数码印刷': 'digitally printed', 'UV印刷': 'UV-printed', '冲压': 'stamped', '压印': 'embossed'
    },
    useEn: Object.assign({}, redline.USE_EN, {
      '日常': 'everyday use', '日常使用': 'everyday use', '通勤': 'commuting',
      '办公': 'office use', '学习': 'study', '收纳': 'storage', '居家': 'home use',
      '厨房': 'kitchen use', '浴室': 'bathroom use', '户外': 'outdoor use',
      '派对': 'party', '婚礼': 'wedding', '搭配': 'styling', '整理': 'organization',
      '化妆': 'makeup', '首饰': 'jewelry storage', '桌面': 'desk', '随身': 'on the go'
    })
  },
  categorySets: GENERAL_CATEGORY,
  // 通用包不代填产地：产地只能来自使用者填写的 region 字段，系统不编造来源。
  region: '',
  fallbackType: 'Product',
  defaultStory: '',
  defaultArtisan: '',
  makerLine: 'independent small-batch makers',
  traditionLine: 'a practical everyday product made for daily use',
  tagsBase: [],
  tagsTail: [],
  // 通用包的禁词不追求全，但要覆盖两类跨平台普遍受限的东西：
  //   ① 濒危动植物制品（法律风险，任何类目都不能碰）
  //   ② 宗教用品（主流跨境平台普遍限制，不是藏区专属问题）
  // 不在这个表里的类目，用 uncoveredKeywords 整批拒绝，而不是默默放过。
  forbid: [
    { zh: '象牙', en: 'ivory' }, { zh: '犀牛角', en: 'rhino horn' },
    { zh: '濒危', en: 'endangered' }, { zh: 'cites', en: 'cites' },
    { zh: '仿牌', en: 'replica' }, { zh: '假冒', en: 'counterfeit' },
    { zh: '佛像', en: 'buddha' }, { zh: '唐卡', en: 'thangka' },
    { zh: '经书', en: 'sutra' }, { zh: '念珠', en: 'mala beads' },
    { zh: '转经轮', en: 'prayer wheel' }, { zh: '舍利', en: 'relic' },
    { zh: '宗教用品', en: 'religious item' }, { zh: '庙宇', en: 'temple' }
  ],
  woodHint: ['木碗', '木盘', '木盒', '木作', '核桃木', '紫檀', '黄杨木', '车旋'],
  hsRef: [],
  aiPersona: 'You are a senior cross-border e-commerce copywriter for general consumer goods sold by small independent sellers.',
  aiConstraints: [
    '1. Do not use brand names, trademarks, or protected marks that the seller does not own.',
    '2. Do not make medical, food-safety, certification, or origin claims that were not provided.'
  ],
  coverage: {
    verified: false,
    enforce: true,
    scope: '提供约 50 类常见日用品的英文词典与文案模板 + 14 个禁词（濒危动植物制品与宗教用品一律拦截）；不含任何类目级合规规则、不提供 HS 编码参考；未收录的词不会被硬翻成英文，系统会如实告诉你哪几项没翻出来',
    coveredCategories: ['通用日用消费品的英文文案生成（仅文案）'],
    uncoveredKeywords: [
      '食品', '保健品', '化妆品', '药品', '医疗', '器械', '带电', '电池', '锂电池',
      '儿童', '玩具', '液体', '粉末', '磁性', '刀具', '激光', '品牌', '商标', '仿牌',
      'food', 'cosmetic', 'battery', 'lithium', 'medical', 'children', 'toy'
    ],
    note: '本规则包未覆盖上述类目的合规要求，命中即整批拒绝生成（RULEPACK_NOT_COVERED），系统不做无依据的合规判断。6 个禁词是代表性子集，不是全量合规库。',
    externalNote: '通用包不提供 HS 编码参考（hsRef 为空）。请以《进出口税则》或报关行确认为准；系统未连接海关数据源。'
  }
};

const BUILTIN = [TIBET_PACK, GENERAL_PACK];

// ---------- 自定义包：从 data/rulepack_custom.json 装载 ----------
const REQUIRED_KEYS = ['id', 'version', 'label', 'brand', 'dictionaries', 'forbid', 'coverage', 'aiPersona'];
function assertPackShape(p) {
  const problems = [];
  if (!p || typeof p !== 'object' || Array.isArray(p)) return ['包不是对象'];
  for (const k of REQUIRED_KEYS) if (p[k] === undefined || p[k] === null) problems.push('缺字段 ' + k);
  if (typeof p.id !== 'string' || !/^[a-z0-9][a-z0-9-]{1,39}$/.test(p.id)) problems.push('id 非法');
  if (p.id === LEGACY_PACK_ID || p.id === 'general-cn') problems.push('id 与内置包冲突');
  if (!p.coverage || typeof p.coverage !== 'object') problems.push('coverage 必须是对象');
  else {
    if (p.coverage.verified !== false) problems.push('coverage.verified 必须为 false（系统无法核验外部规则）');
    if (typeof p.coverage.scope !== 'string' || !p.coverage.scope.trim()) problems.push('coverage.scope 缺失');
    if (typeof p.coverage.note !== 'string' || !p.coverage.note.trim()) problems.push('coverage.note 缺失');
    if (!Array.isArray(p.coverage.uncoveredKeywords)) problems.push('coverage.uncoveredKeywords 必须是数组');
  }
  if (!Array.isArray(p.forbid)) problems.push('forbid 必须是数组');
  if (!p.dictionaries || typeof p.dictionaries !== 'object') problems.push('dictionaries 缺失');
  return problems;
}

let customCache = null;
function loadCustomPacks() {
  if (customCache) return customCache;
  const raw = store.load(CUSTOM_FILE, []);
  const good = [], bad = [];
  const arr = Array.isArray(raw) ? raw : (raw && Array.isArray(raw.packs) ? raw.packs : []);
  for (const p of arr) {
    const problems = assertPackShape(p);
    if (problems.length) bad.push({ id: p && p.id ? p.id : '(无 id)', problems });
    else good.push(Object.assign({}, p, {
      builtin: false,
      region: typeof p.region === 'string' ? p.region : '',
      tagsBase: Array.isArray(p.tagsBase) ? p.tagsBase : [],
      tagsTail: Array.isArray(p.tagsTail) ? p.tagsTail : [],
      woodHint: Array.isArray(p.woodHint) ? p.woodHint : [],
      hsRef: Array.isArray(p.hsRef) ? p.hsRef : [],
      fallbackType: p.fallbackType || 'Product',
      defaultStory: p.defaultStory || '',
      defaultArtisan: p.defaultArtisan || '',
      makerLine: p.makerLine || 'independent makers',
      traditionLine: p.traditionLine || 'an everyday product',
      aiConstraints: Array.isArray(p.aiConstraints) && p.aiConstraints.length === 2
        ? p.aiConstraints
        : ['1. Do not make claims that were not provided.', '2. Keep the copy factual and neutral.'],
      dictionaries: Object.assign({ typeEn: {}, matEn: {}, craftEn: {}, useEn: {} }, p.dictionaries)
    }));
  }
  customCache = { packs: good, invalid: bad };
  return customCache;
}
function resetCustomCache() { customCache = null; }

function allPacks() { return BUILTIN.concat(loadCustomPacks().packs); }
function getPack(id) { return allPacks().find(p => p.id === id) || null; }
function defaultPack() { return getPack(DEFAULT_PACK_ID) || GENERAL_PACK; }

function packSummary(p) {
  return {
    id: p.id, version: p.version, label: p.label, builtin: !!p.builtin,
    // 界面用这个：平台品牌固定，不随包变（可在平台管理里改）
    brand: brand(),
    // 参考用这个：这套规则面向哪个行业
    industryBrand: p.brand,
    coverage: {
      verified: p.coverage.verified, enforce: !!p.coverage.enforce,
      scope: p.coverage.scope,
      coveredCategories: p.coverage.coveredCategories || [],
      uncoveredKeywords: p.coverage.uncoveredKeywords || [],
      note: p.coverage.note, externalNote: p.coverage.externalNote || ''
    },
    forbidCount: p.forbid.length,
    forbid: p.forbid.map(f => ({ zh: f.zh, en: f.en })),
    hsRefCount: p.hsRef.length,
    dictionaryCount: Object.keys(p.dictionaries.typeEn || {}).length,
    region: p.region
  };
}

// ---------- 按 owner 的偏好（多租户隔离的关键） ----------
function loadPrefs() {
  const m = store.load(PREFS_FILE, {});
  return (m && typeof m === 'object' && !Array.isArray(m)) ? m : {};
}
function setPreference(owner, packId) {
  if (!owner || typeof owner !== 'string') return { ok: false, code: 'INVALID', msg: '缺少操作账号' };
  const pack = getPack(packId);
  if (!pack) return { ok: false, code: 'RULEPACK_NOT_FOUND', msg: '规则包不存在：' + String(packId), available: allPacks().map(p => p.id) };
  const prefs = loadPrefs();
  prefs[owner] = { packId: pack.id, updatedAt: new Date().toISOString() };
  store.save(PREFS_FILE, prefs);
  return { ok: true, owner, packId: pack.id, label: pack.label, verified: false, coverageNote: pack.coverage.note };
}
function packForOwner(owner) {
  const prefs = loadPrefs();
  const pref = owner && prefs[owner];
  if (!pref) return { pack: defaultPack(), source: 'default', warning: null };
  const p = getPack(pref.packId);
  if (p) return { pack: p, source: 'owner-preference', warning: null };
  return {
    pack: defaultPack(), source: 'fallback-invalid-preference',
    warning: '原偏好指向的规则包已不存在（' + String(pref.packId) + '），已回退默认包；原偏好未删除'
  };
}

// ---------- 覆盖率硬门禁 ----------
function coverageFields(f) {
  f = f || {};
  return [f.type, f.material, f.craft, f.story, f.use, f.title, f.desc, f.category, f.name]
    .filter(Boolean).join(' ').toLowerCase();
}
function checkCoverage(pack, f) {
  if (!pack || !pack.coverage || !pack.coverage.enforce) {
    return { ok: true, covered: true, packId: pack ? pack.id : null, note: pack ? pack.coverage.note : '' };
  }
  const text = coverageFields(f);
  const hits = (pack.coverage.uncoveredKeywords || []).filter(k => text.indexOf(String(k).toLowerCase()) >= 0);
  if (!hits.length) return { ok: true, covered: true, packId: pack.id, note: pack.coverage.note };
  return {
    ok: false, code: 'RULEPACK_NOT_COVERED', covered: false, packId: pack.id,
    hits, msg: '当前规则包未覆盖该类目，已拒绝生成，系统不做无依据的合规判断',
    note: pack.coverage.note,
    hint: '请切换到覆盖该类目的自定义规则包，或先由报关行 / 合规人员确认适用规则后自行维护规则包'
  };
}

// ---------- 按包调度：默认包直接复用原函数，逐字节不变 ----------
function scanText(pack, text) {
  if (!pack || pack.id === LEGACY_PACK_ID) return redline.scanRedline(text);
  const t = (text || '').toLowerCase();
  let block = false, hits = [], wood = false;
  (pack.forbid || []).forEach(f => {
    if (redline.hitTerm(t, f)) { block = true; hits.push(f.zh + '/' + f.en); }
  });
  (pack.woodHint || []).forEach(w => { if (t.includes(String(w).toLowerCase())) wood = true; });
  return { block, hits, wood };
}
function scanFields(pack, f) {
  f = f || {};
  if (!pack || pack.id === LEGACY_PACK_ID) return redline.scanFields(f);
  return scanText(pack, [f.title, f.desc, f.type, f.material, f.craft, f.story, f.use, f.name, f.category].join(' '));
}
function suggestion(pack, hits) {
  if (!pack || pack.id === LEGACY_PACK_ID) return redline.suggestionFor(hits);
  return '命中当前规则包禁词：' + (hits || []).join('、') + '。请移除后再生成。' +
    '注意：' + pack.coverage.note;
}
function cap(s) { return s ? s.charAt(0).toUpperCase() + s.slice(1) : ''; }

// ---------- 通用包：3 品类词库 + 可验收的英文模板 ----------
// 目标不是「写得很花」，而是每条都能过 H01-H20 硬门禁：
// 不编造材质/工匠/产地，不把机器货写成 handmade，标签能凑够 10-13 个。
// 手工分三档，避免把「机器做的、只是手工抛光」写成 Handmade：
//   handmade     = 手工制作 / 手作 / 手工缝制 / 手工编织 / 手工打造 / 手工组装
//   handfinished = 手工打磨 / 手工抛光 / 手绘 / 手工雕刻（只在收尾/装饰环节手工）
//   machine      = 注塑 / 模压 / 印花 / 电镀等
function craftKind(f) {
  const s = String((f && f.craft) || '');
  if (f && f.handmade === true) return 'handmade';
  if (/手工制作|纯手工|手作|手工缝制|手工编织|手工打造|手工组装|hand[- ]?made|hand[- ]?craft/i.test(s)) return 'handmade';
  if (/手工|手缝|手绘|手雕|hand[- ]?(polished|painted|engraved|stitched|woven|finished)/i.test(s)) return 'handfinished';
  return 'machine';
}
function findCategory(pack, f) {
  const sets = (pack && pack.categorySets) || {};
  const raw = String((f && (f.category || f.type)) || '').trim();
  if (!raw) return { id: 'generic', set: null };
  const ids = Object.keys(sets);
  for (const id of ids) {
    const set = sets[id];
    if (Array.isArray(set.types) && set.types.includes(raw)) return { id, set };
  }
  for (const id of ids) {
    const set = sets[id];
    const kws = Array.isArray(set.keywords) ? set.keywords : [];
    if (kws.some(k => raw.includes(k) || String(k).includes(raw))) return { id, set };
  }
  return { id: 'generic', set: null };
}
const TAG_STOP = { a: 1, an: 1, and: 1, for: 1, from: 1, in: 1, of: 1, on: 1, the: 1, to: 1, with: 1, your: 1, our: 1, by: 1, or: 1, at: 1, as: 1, is: 1, are: 1, use: 1 };
function tagToken(s) {
  return String(s || '').toLowerCase().replace(/[^a-z0-9\s-]/g, ' ').replace(/\s+/g, ' ').trim();
}
function pushTag(out, s) {
  const t = tagToken(s);
  if (!t || t.length > 20) return;
  if (out.some(x => x.toLowerCase() === t)) return;
  out.push(t);
}
function addTagWords(out, phrase) {
  const t = tagToken(phrase);
  if (!t) return;
  if (t.length <= 20) pushTag(out, t);
  t.split(' ').forEach(w => {
    if (w.length >= 3 && w.length <= 20 && !TAG_STOP[w]) pushTag(out, w);
  });
}
function buildGeneralTags(o) {
  const out = [];
  addTagWords(out, o.typeEn);
  addTagWords(out, o.matEn);
  addTagWords(out, o.craftEn);
  addTagWords(out, o.useEn);
  addTagWords(out, o.region);
  ((o.catSet && o.catSet.tags) || []).forEach(t => pushTag(out, t));
  if (o.handmade) pushTag(out, 'handmade');
  const safe = ['gift', 'everyday', 'minimalist', 'modern', 'daily', 'design', 'style', 'home', 'office', 'travel', 'accessory'];
  for (const t of safe) { if (out.length >= 10) break; pushTag(out, t); }
  return out.slice(0, 13);
}
function trimTitle(s, max) {
  s = String(s || '').replace(/\s+/g, ' ').trim();
  if (s.length <= max) return s;
  return s.slice(0, max).replace(/\s+\S*$/, '').replace(/\s*[|–-]\s*$/, '').trim();
}
function normalizeMeasure(s) {
  return String(s || '')
    .replace(/，/g, ', ').replace(/×/g, ' x ')
    .replace(/千克/g, 'kg').replace(/公斤/g, 'kg').replace(/克/g, 'g')
    .replace(/厘米/g, 'cm').replace(/毫米/g, 'mm')
    .replace(/\s+/g, ' ').trim();
}
function article(noun) { return /^[aeiou]/i.test(noun) ? 'An ' : 'A '; }
function titleCase(s) { return String(s || '').replace(/(^|[\s-])([a-z])/g, (m, p, c) => p + c.toUpperCase()); }

function buildListing(pack, f) {
  if (!pack || pack.id === LEGACY_PACK_ID) return redline.buildListing(f);
  f = f || {};
  const untranslated = [];
  const missing = [];
  const D = pack.dictionaries || {};
  const cat = findCategory(pack, f);
  const catSet = cat.set || {};

  let typeEn = redline.tEn(f.type, D.typeEn || {}, pack.fallbackType || 'Product');
  if (!String(f.type || '').trim()) missing.push({ field: 'type', label: '这是什么', level: 'hard' });
  if (/[\u4e00-\u9fa5]/.test(typeEn)) {
    untranslated.push({ field: '品类', value: String(f.type || '') });
    missing.push({ field: 'type', label: '这是什么', level: 'hard' });
    typeEn = pack.fallbackType || 'Product';
  }

  // 没翻译出来的中文不能上屏；回退空值并如实记录，绝不编造 "mixed material"。
  function safeEn(v, dict, label, field, level) {
    const raw = String(v == null ? '' : v).trim();
    if (!raw) { missing.push({ field, label, level }); return ''; }
    const t = redline.multiEn(raw, dict || {});
    if (t && !/[\u4e00-\u9fa5]/.test(t)) return t;
    if (/[\u4e00-\u9fa5]/.test(raw)) { untranslated.push({ field: label, value: raw }); return ''; }
    return t || '';
  }
  const matEn = safeEn(f.material, D.matEn, '材质', 'material', 'hard');
  const craftEn = safeEn(f.craft, D.craftEn, '工艺', 'craft', 'soft');

  const rawUse = String(f.use || '').trim();
  let useEn = (D.useEn || {})[rawUse] || '';
  if (!useEn && rawUse && /^[a-zA-Z0-9\s-]+$/.test(rawUse)) useEn = rawUse.toLowerCase();
  if (rawUse && !useEn && /[\u4e00-\u9fa5]/.test(rawUse)) {
    untranslated.push({ field: '用途', value: rawUse });
  }
  if (!useEn && !catSet.defaultUse) missing.push({ field: 'use', label: '用来干什么', level: 'soft' });
  const effectiveUse = useEn || catSet.defaultUse || '';

  const size = normalizeMeasure(f.size);
  if (!size) missing.push({ field: 'size', label: '多大多重', level: 'hard' });

  const priceNum = Number(f.price);
  const hasPrice = f.price !== undefined && f.price !== null && f.price !== '' && Number.isFinite(priceNum) && priceNum > 0;
  if (!hasPrice) missing.push({ field: 'price', label: '卖多少美元', level: 'hard' });
  const price = hasPrice ? ('$' + priceNum.toFixed(2)) : '';

  // 产地只能来自使用者填写；系统不编造来源地。
  const region = (f.region !== undefined && f.region !== null && String(f.region).trim())
    ? String(f.region).trim() : '';
  if (!region) missing.push({ field: 'region', label: '产地', level: 'soft' });

  const kind = craftKind(f);
  const handmade = kind === 'handmade';
  const handfinished = kind === 'handfinished';
  // 工匠名和产地故事必须是英文/拼音；中文不上屏，进 untranslated，等用户补。
  function englishOnly(v, label) {
    const raw = String(v || '').trim();
    if (!raw) return '';
    if (/[\u4e00-\u9fa5]/.test(raw)) { untranslated.push({ field: label, value: raw }); return ''; }
    return raw;
  }
  const story = englishOnly(f.story, '产地故事');
  const maker = englishOnly(f.artisan, '工匠名');

  // 标题：真手工写 Handmade，手工收尾写 Hand-finished，机器货不写手工。
  const prefix = handmade ? 'Handmade ' : (handfinished ? 'Hand-finished ' : '');
  const craftPart = craftEn && !/^hand[- ]/i.test(craftEn) && !(handmade && /^(handmade|handcrafted)$/i.test(craftEn))
    ? (titleCase(craftEn) + ' ') : '';
  const matPart = matEn ? (titleCase(matEn) + ' ') : '';
  const usePart = effectiveUse ? (' | ' + titleCase(effectiveUse)) : '';
  const regionPart = region ? (' | ' + region) : '';
  const title = trimTitle(prefix + craftPart + matPart + titleCase(typeEn) + usePart + regionPart, 140);

  // 5 条卖点：材质、尺寸、工艺、用途、保养。缺什么就写 see photos，同时进 missing。
  const care = String(catSet.care || 'Wipe clean with a soft dry cloth. Avoid prolonged contact with water and harsh cleaners.').trim();
  const bullets = [
    'Material: ' + (matEn ? titleCase(matEn) : 'See photos') + '. Please check the photos for the exact texture and color.',
    'Size: ' + (size || 'See photos') + '. Please check the photos for the exact measurements.',
    'Craft: ' + (craftEn ? titleCase(craftEn) : 'As shown in photos') + '. Small variations in color or finish are normal.',
    'Best for: ' + (effectiveUse ? titleCase(effectiveUse) : 'See photos') + '. A simple, useful piece for the occasion you have in mind.',
    'Care: ' + care
  ];

  const noun = (handmade ? 'handmade ' : (handfinished ? 'hand-finished ' : '')) +
    (matEn ? matEn.toLowerCase() + ' ' : '') + typeEn.toLowerCase();
  const intro = article(noun) + noun + (effectiveUse ? (' for ' + effectiveUse.toLowerCase()) : '') + '.';
  const materialLine = matEn
    ? ('Made from ' + matEn.toLowerCase() + (craftEn ? ('; ' + craftEn.toLowerCase()) : '') + '.')
    : (craftEn ? ('Craft: ' + craftEn.toLowerCase() + '.') : '');
  const storyText = story ? ('\n\nAbout this item: ' + story) : '';
  const makerText = maker ? ('\n\nMade by ' + maker + '.') : '';
  const noteText = (handmade || handfinished)
    ? '\n\nPlease note: each piece may vary slightly in color or finish because of the hand-finished details.'
    : '\n\nPlease note: colors may vary slightly between batches.';
  const shipText = (region ? ('\n\nShips from ' + region) : '\n\nShips') +
    ' via tracked international parcel. Delivery time varies by destination and customs.';
  const priceText = price ? ('\n\nListed price ' + price + '.') : '';
  const desc = intro +
    (materialLine ? ('\n\n' + materialLine) : '') +
    '\n\n' + bullets.map(b => '- ' + b).join('\n') +
    storyText + makerText + noteText + shipText + priceText;

  const tags = buildGeneralTags({
    typeEn, matEn, craftEn, useEn: effectiveUse, catSet, handmade, region
  });
  return {
    title, desc, bullets, tags, untranslated, missing,
    category: cat.id, craftKind: kind, handmade, handfinished,
    facts: { type: typeEn, material: matEn, craft: craftEn, use: effectiveUse, region }
  };
}
function hsRefFor(pack) {
  return {
    items: (pack && Array.isArray(pack.hsRef)) ? pack.hsRef : [],
    verified: false,
    packId: pack ? pack.id : null,
    note: (pack && pack.coverage && pack.coverage.externalNote) || 'HS 编码须以《进出口税则》或报关行确认为准'
  };
}

function describe(owner) {
  const cur = packForOwner(owner);
  const custom = loadCustomPacks();
  return {
    ok: true,
    current: packSummary(cur.pack),
    currentId: cur.pack.id,
    source: cur.source,
    warning: cur.warning,
    owner: owner || null,
    packs: allPacks().map(packSummary),
    customLoaded: custom.packs.length,
    invalidCustomPacks: custom.invalid,
    hsRef: hsRefFor(cur.pack),
    aiPersona: cur.pack.aiPersona,
    brand: brand(),
    tagline: tagline(),
    honestNote: '所有规则包 verified=false：系统不核验外部合规规则，覆盖率以 coverage.scope / note 明示；未覆盖类目由 checkCoverage 硬拒绝，不静默放行。平台品牌固定，不随规则包变化。'
  };
}

module.exports = {
  DEFAULT_PACK_ID, LEGACY_PACK_ID, PLATFORM_BRAND, PLATFORM_TAGLINE, BRAND_FILE, BRAND_FIELDS,
  DEFAULT_BRAND, DEFAULT_TAGLINE, brand, tagline, setBrand, PREFS_FILE, CUSTOM_FILE,
  BUILTIN, TIBET_PACK, GENERAL_PACK,
  allPacks, getPack, defaultPack, packSummary,
  loadCustomPacks, resetCustomCache, assertPackShape,
  loadPrefs, setPreference, packForOwner,
  checkCoverage, coverageFields,
  scanText, scanFields, suggestion, buildListing, hsRefFor,
  describe
};
