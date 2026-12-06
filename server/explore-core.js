'use strict';
// ============================================================
// explore-core.js — 探索模式（免费第一步）
// ------------------------------------------------------------
// 定位：本系统不做 ERP / CRM，做「没店之前」的第一站。
// 目标：让了解跨境但走不出第一步的人，**不注册、不付费**先拿到三样东西：
//   1) 一页纸诊断：可以先试 / 先补条件 / 现在不建议
//   2) 单品贡献毛利估算（含退款/退货回收与最大可承受广告费）
//   3) 按品类 / 目的国 / 平台的资质与合规清单
// 然后才谈「要不要往下走、找谁对接」。
//
// 反假象纪律（与全项目一致）：
//   - 所有输出 verified=false，basis='rules'，注明「不是法律意见、不是平台审核结论」。
//   - 不编造服务商、不编造价格、不承诺出单/回本。
//   - 缺输入就写进 assumptions / gaps，不静默按 0 计算还假装完整。
//   - 诊断是规则加权，不是预测模型；不给「成功率」这种假精度。
// 零依赖。
// ============================================================
const store = require('./store');
const { channelDiagnosis } = require('./channel-diagnosis');

const PROVIDER_FILE = 'providers.json';
const LEAD_FILE = 'explore_leads.json';
const ALL = '*';
let REVIEWER_CFG = null;
try { REVIEWER_CFG = require('./content/compliance-reviewer.json'); } catch (e) { REVIEWER_CFG = null; }

// ---------- 品类风险规则（可扩展；每条都写明为什么要小心） ----------
// risk: high = 先别做，先解决资质/认证；medium = 可做但要先确认；low = 相对简单
const CATEGORY_RULES = [
  { id: 'endangered', risk: 'high', match: ['红珊瑚', '玳瑁', '砗磲', '象牙', '犀牛角', '濒危', 'cites', '珊瑚'],
    reason: '涉及国家重点保护野生动物 / CITES 附录物种，非法买卖可能触刑（《刑法》341 条），不是普通商品',
    verifyWith: '海关 / 濒危物种进出口管理办公室', certs: ['CITES 允许进出口证明书'] },
  { id: 'religious', risk: 'high', match: ['佛像', '唐卡', '经轮', '经文', '念珠', '佛珠', '法器', '供品'],
    reason: '宗教 / 文物类商品在平台规则与目的国进口规则上都可能受限，且真伪与年代难证明',
    verifyWith: '平台类目规则 + 报关行', certs: ['平台类目准入', '文物/艺术品鉴定（如需）'] },
  { id: 'food', risk: 'high', match: ['食品', '零食', '茶叶', '保健', '口服', '酒', '调味'],
    reason: '食品 / 保健食品需要进口国食品资质与标签合规，个人卖家几乎无法独立完成',
    verifyWith: 'FDA / 欧盟食品接触材料法规 / 报关行', certs: ['FDA 注册（美）', 'CE/UKCA 相关', '中文标签与外文标签'] },
  { id: 'cosmetic', risk: 'high', match: ['化妆品', '护肤', '面膜', '口红', '香水', '精油'],
    reason: '化妆品在欧盟 / 美国 / 日本都需要责任人或备案，成分与标签要求严格',
    verifyWith: '认证机构 / 目的国法规', certs: ['CPNP（欧盟）', 'FDA 化妆品注册（美）'] },
  { id: 'medical', risk: 'high', match: ['医疗', '器械', '口罩', '体温计', '血压计', '药'],
    reason: '医疗器械属于强监管品类，无注册证不得销售',
    verifyWith: '药监局 / 目的国主管机构', certs: ['医疗器械注册证', 'FDA 510(k)（美）'] },
  { id: 'industrial', risk: 'medium', match: ['工业零部', '零部件', '机加工', '五金件', '模具', '轴承', '法兰', '注塑件'],
    reason: '工业品需确认材质、公差、用途与 HS 归类；部分目的国或平台要求检测/材质证明',
    verifyWith: '报关行 / 检测机构', certs: ['材质证明', '检测报告（按客户要求）'] },
  { id: 'battery', risk: 'high', match: ['电池', '带电', '充电', '锂电', '移动电源', '蓝牙'],
    reason: '带电产品运输需 UN38.3 / MSDS，空运限制多，货代常拒收',
    verifyWith: '货代 / 航空运输鉴定机构', certs: ['UN38.3', 'MSDS', '运输鉴定报告'] },
  { id: 'kids', risk: 'high', match: ['儿童', '婴儿', '玩具', '奶嘴', '童装'],
    reason: '儿童用品在欧美有强制安全标准与追溯要求，抽检不合格会被召回',
    verifyWith: '检测机构', certs: ['CPC（美）', 'EN71（欧）'] },
  { id: 'brand', risk: 'high', match: ['仿', '同款', '高仿', 'A货', '品牌'],
    reason: '品牌侵权是平台封店与海关扣货的高频原因',
    verifyWith: '商标权利人 / 平台', certs: ['商标授权书'] },
  { id: 'wood', risk: 'medium', match: ['木', '竹', '藤', '木碗', '木雕'],
    reason: '木竹藤制品出口通常需要 IPPC 熏蒸标识，部分目的国有植物检疫要求',
    verifyWith: '海关 / 熏蒸机构', certs: ['IPPC 熏蒸标识'] },
  { id: 'jewelry', risk: 'medium', match: ['首饰', '项链', '手链', '戒指', '银饰', '纯银', '金饰', '黄金', '纯金', '18k', '24k', '宝石'],
    reason: '贵金属 / 宝石需如实申报材质与价值，低报会被估价补税',
    verifyWith: '报关行', certs: ['材质检测报告（如需）'] },
  { id: 'apparel', risk: 'medium', match: ['服装', '鞋', '帽', '围巾', '披肩', '纺织'],
    reason: '尺码与退货率是主要风险，而非合规；纺织成分标签需符合目的国要求',
    verifyWith: '平台规则 / 检测机构', certs: ['成分标签'] },
  { id: 'fragile', risk: 'medium', match: ['陶瓷', '玻璃', '易碎', '摆件'],
    reason: '破损率与包装成本会吃掉利润，需先算退货与破损',
    verifyWith: '货代', certs: [] },
  { id: 'craft', risk: 'low', match: ['手工', '编织', '刺绣', '剪纸', '文具', '装饰', '家居'],
    reason: '相对低监管，但材质与用途仍需如实申报',
    verifyWith: '报关行', certs: [] }
];

/* 官方来源登记：只登记可定位的官方页面；拿不到正文或日期的字段写 null/待核，
   不允许把第三方解读页冒充官方法规。reviewBy 是强制复核截止，不是法规失效日。 */
const CERT_SOURCES = {
  'CITES': {
    title: 'CITES: How CITES works', publisher: 'CITES Secretariat',
    url: 'https://cites.org/eng/disc/how.php', publishedAt: '2025-05-08',
    scope: 'CITES 附录物种的进出口许可证要求', reviewedAt: '2026-11-19', reviewer: reviewerName(),
    reviewBy: '2027-03-31', status: 'official-link'
  },
  'CPC': {
    title: "Children's Product Certificate (CPC)", publisher: 'U.S. CPSC',
    url: 'https://www.cpsc.gov/Testing-Certification/Childrens-Product-Certificate-CPC', publishedAt: '2025-10-14',
    scope: '美国 12 岁及以下儿童产品；第三方检测与 CPC 证书', reviewedAt: '2026-11-19', reviewer: reviewerName(),
    reviewBy: '2027-03-31', status: 'content-checked'
  },
  'EN71': {
    title: 'Directive 2009/48/EC on the safety of toys', publisher: 'European Union (EUR-Lex)',
    url: 'https://eur-lex.europa.eu/eli/dir/2009/48/oj', publishedAt: '2009-06-30',
    scope: '欧盟玩具安全指令；EN71 为在其下协调的标准，需另查 OJ 协调标准清单', reviewedAt: '2026-11-19', reviewer: reviewerName(),
    reviewBy: '2027-03-31', status: 'official-link'
  },
  'UN38.3': {
    title: 'UN Manual of Tests and Criteria, Rev.8, section 38.3', publisher: 'UNECE',
    url: 'https://unece.org/transport/dangerous-goods', publishedAt: null,
    scope: '锂电池运输前测试（T.1–T.8）；版本与修正案需在 UNECE 页面核对', reviewedAt: '2026-11-19', reviewer: reviewerName(),
    reviewBy: '2027-03-31', status: 'official-link'
  },
  'FDA 注册': {
    title: 'Registration of Food Facilities and Other Submissions', publisher: 'U.S. FDA',
    url: 'https://www.fda.gov/food/guidance-regulation-food-and-dietary-supplements/registration-food-facilities-and-other-submissions', publishedAt: null,
    scope: '美国食品设施注册与相关提交；进口前要求以 FDA 当前页面为准', reviewedAt: '2026-11-19', reviewer: reviewerName(),
    reviewBy: '2027-03-31', status: 'official-link'
  },
  'FDA 化妆品': {
    title: 'Cosmetics & U.S. Law (MoCRA)', publisher: 'U.S. FDA',
    url: 'https://www.fda.gov/cosmetics/cosmetics-laws-regulations/cosmetics-us-law', publishedAt: '2026-08-17',
    scope: '美国化妆品设施注册、产品列名与 MoCRA 要求', reviewedAt: '2026-11-19', reviewer: reviewerName(),
    reviewBy: '2027-03-31', status: 'content-checked'
  },
  'CPNP': {
    title: 'Regulation (EC) No 1223/2009 on cosmetic products', publisher: 'European Union (EUR-Lex)',
    url: 'https://eur-lex.europa.eu/eli/reg/2009/1223/oj', publishedAt: '2009-11-30',
    scope: '欧盟化妆品法规；CPNP 通报与责任人要求', reviewedAt: '2026-11-19', reviewer: reviewerName(),
    reviewBy: '2027-03-31', status: 'official-link'
  },
  'CE/UKCA': {
    title: 'Regulation (EC) No 1935/2004 on food contact materials', publisher: 'European Union (EUR-Lex)',
    url: 'https://eur-lex.europa.eu/eli/reg/2004/1935/oj', publishedAt: '2004-10-27',
    scope: '欧盟食品接触材料与制品；具体材料另有实施细则', reviewedAt: '2026-11-19', reviewer: reviewerName(),
    reviewBy: '2027-03-31', status: 'official-link'
  },
  '医疗器械注册证': {
    title: 'Regulation (EU) 2017/745 on medical devices (MDR)', publisher: 'European Union (EUR-Lex)',
    url: 'https://eur-lex.europa.eu/eli/reg/2017/745/oj', publishedAt: '2017-04-05',
    scope: '欧盟医疗器械法规；中国注册证是另一套监管，不能互相替代', reviewedAt: '2026-11-19', reviewer: reviewerName(),
    reviewBy: '2027-03-31', status: 'official-link'
  },
  'FDA 510(k)': {
    title: 'Premarket Notification 510(k)', publisher: 'U.S. FDA',
    url: 'https://www.fda.gov/medical-devices/premarket-submissions-selecting-and-preparing-correct-submission/premarket-notification-510k', publishedAt: null,
    scope: '美国医疗器械 510(k) 上市前通知；是否适用取决于器械分类', reviewedAt: '2026-11-19', reviewer: reviewerName(),
    reviewBy: '2027-03-31', status: 'official-link'
  },
  'IPPC': {
    title: 'ISPM 15: Regulation of wood packaging material in international trade', publisher: 'IPPC / FAO',
    url: 'https://www.ippc.int/en/publications/640/', publishedAt: '2021-07-13',
    scope: '国际贸易中木质包装材料的植物检疫措施（含熏蒸/热处理标识）', reviewedAt: '2026-11-19', reviewer: reviewerName(),
    reviewBy: '2027-03-31', status: 'content-checked'
  }
};
function certSource(cert) {
  const key = Object.keys(CERT_SOURCES).find(k => String(cert).indexOf(k) >= 0);
  return key ? Object.assign({ key }, CERT_SOURCES[key]) : null;
}
function reviewerName() {
  const env = String(process.env.COMPLIANCE_REVIEWER || '').trim();
  if (env) return env;
  if (!REVIEWER_CFG || !REVIEWER_CFG.name) return '平台规则维护人（待指定）';
  return REVIEWER_CFG.name;
}

const UNIVERSAL_MUST_NOT = [  '不要先囤货：先用小单 / 代发验证有没有人买',
  '不要先投广告：listing 和报价没跑通前，广告只会加速亏损',
  '不要先买课 / 买软件：先用免费诊断把「能不能做」问清楚',
  '不要借钱包邮：跨境回款周期通常 1–3 个月，现金流断了会连带违约'
];

function loadProviders() { return store.load(PROVIDER_FILE, []); }
function saveProviders(a) { store.save(PROVIDER_FILE, a); }
function loadLeads() { return store.load(LEAD_FILE, []); }
function saveLeads(a) { store.save(LEAD_FILE, a); }

function num(v) { return (v === null || v === undefined || v === '') ? null : Number(v); }
function finite(v) { return typeof v === 'number' && Number.isFinite(v); }
function trim(v) { return v === null || v === undefined ? '' : String(v).trim(); }

function matchCategories(category) {
  const s = trim(category).toLowerCase();
  if (!s) return [];
  const rank = { high: 3, medium: 2, low: 1, unknown: 0 };
  return CATEGORY_RULES.filter((r) => r.match.some((k) => s.indexOf(String(k).toLowerCase()) >= 0))
    .sort((a, b) => rank[b.risk] - rank[a.risk]);
}
function matchCategory(category) {
  const list = matchCategories(category);
  return list.length ? list[0] : null;
}
function mergedCategoryRule(rules) {
  if (!rules.length) return null;
  const risk = rules[0].risk;
  return {
    risk,
    reason: rules.map((r) => r.reason).join('；'),
    verifyWith: Array.from(new Set(rules.map((r) => r.verifyWith).filter(Boolean))).join(' / '),
    certs: Array.from(new Set(rules.flatMap((r) => r.certs || []))),
  };
}

// ---------- 1. 免费诊断 ----------
function diagnose(input) {
  const b = input || {};
  const category = trim(b.category);
  const province = trim(b.province);
  const hasSupply = b.hasSupply === true;
  const hasEntity = b.hasEntity === true;
  const budget = num(b.budgetCny);
  const hours = num(b.hoursPerWeek);

  if (!category) return { ok: false, code: 'INVALID', msg: '请填写你打算卖什么（品类 / 产品）' };
  if (!finite(budget) || budget < 0) return { ok: false, code: 'INVALID', msg: '可投入资金必须是非负数字' };
  if (!finite(hours) || hours < 0) return { ok: false, code: 'INVALID', msg: '每周可投入时间必须是非负数字' };

  const rules = matchCategories(category);
  const rule = mergedCategoryRule(rules);
  const risk = rule ? rule.risk : 'unknown';
  const factors = [];
  const gaps = [];

  factors.push({ factor: 'supply', ok: hasSupply, label: '有稳定货源 / 能自己生产', detail: hasSupply ? '能供货是前提' : '没有货源就无法履约，先把货源定下来' });
  if (!hasSupply) gaps.push('先确定货源：自己能做，还是能稳定拿到货');

  const budgetOk = budget >= 20000, budgetWeak = budget >= 5000 && budget < 20000;
  factors.push({ factor: 'budget', ok: budgetOk, label: '可投入资金', detail: budgetOk ? '可覆盖小单试错 + 头程 + 少量广告' : (budgetWeak ? '只够小单试错，必须严控库存与广告' : '低于 5000 元，抗风险能力很弱') });
  if (!budgetOk) gaps.push(budgetWeak ? '把首批备货压到最小，先跑通一单' : '先攒到至少 5000 元可支配试错资金，或先做代发');

  const timeOk = hours >= 20, timeWeak = hours >= 8 && hours < 20;
  factors.push({ factor: 'time', ok: timeOk, label: '每周可投入时间', detail: timeOk ? '够跑通选品 / 上架 / 客服' : (timeWeak ? '偏少，只能单平台单店' : '低于 8 小时，建议先当副业学习，不急着开店') });
  if (!timeOk) gaps.push(timeWeak ? '只做一个平台、一个店，别同时铺开' : '每周至少挤出 8 小时，否则客服与售后会崩');

  factors.push({ factor: 'entity', ok: hasEntity, label: '已有营业执照 / 个体户', detail: hasEntity ? '可直接做合规出口' : '没有主体也能先诊断，但正式出口 / 平台入驻前要办' });
  if (!hasEntity) gaps.push('办个体户或公司主体（多数平台与 9610 出口都需要）');

  factors.push({
    factor: 'category', ok: risk === 'low' || risk === 'medium', label: '品类合规风险',
    detail: rule ? (risk === 'high' ? '高：' + rule.reason : (risk === 'medium' ? '中：' + rule.reason : '低：' + rule.reason))
      : '未识别的品类：先确认归类和监管条件，别假设「没人管」'
  });
  if (risk === 'high') gaps.push('先解决该品类的资质 / 认证，再谈上架');
  if (risk === 'unknown') gaps.push('先找报关行确认 HS 归类与监管条件');

  const hardBlock = !hasSupply || risk === 'high' || risk === 'unknown';
  const weakCount = [budgetOk, timeOk, hasEntity].filter(x => !x).length;
  let verdict, verdictLabel;
  if (hardBlock) { verdict = 'prepare'; verdictLabel = '先补条件：现在还不到开店的时候'; }
  else if (weakCount >= 2) { verdict = 'not_yet'; verdictLabel = '现在不建议投入：先补两个以上短板'; }
  else if (weakCount === 1) { verdict = 'prepare'; verdictLabel = '先补条件：补掉最后一个短板再动手'; }
  else { verdict = 'try'; verdictLabel = '可以先小单试：按最小成本跑通一单'; }

  const mustDo = [];
  if (!hasSupply) mustDo.push('确定货源与成本价（能供货、能补货、能算清出厂价）');
  if (!hasEntity) mustDo.push('办理个体户 / 公司主体，并完成海关备案（走 9610 时必需）');
  if (risk === 'high' || risk === 'unknown') mustDo.push('找报关行 / 认证机构确认该品类的准入与认证要求');
  if (!budgetOk) mustDo.push('把首批备货压到 200–300 件以内，先验证有没有人买');
  mustDo.push('用「单品成本试算」估算贡献毛利，再决定要不要投广告');
  mustDo.push('先只做一个平台、一个店、一个主推款');
  mustDo.push('准备好产品图与英文文案（可先用 AI 生成，但必须人工校对，别直接发）');

  return {
    ok: true,
    verdict, verdictLabel,
    factors, gaps,
    mustDo, mustNot: UNIVERSAL_MUST_NOT.slice(),
    categoryRisk: risk,
    categoryNote: rule ? rule.reason : '未识别品类，需人工确认监管条件',
    resources: [
      { type: 'public-service', name: (province ? province + '跨境电商综试区公共服务平台' : '当地跨境电商综试区公共服务平台'), note: '多数综试区提供免费咨询、培训与备案指引；以当地官方公布为准', verified: false },
      { type: 'customs-broker', name: '报关行 / 外综服', note: '确认 HS 归类、监管条件与是否需要认证；本项目不替他们报价', verified: false }
    ],
    basis: 'rules',
    verified: false,
    notAdvice: true,
    note: '这是规则加权诊断，不是成功率预测，也不是法律意见；最终以报关行、认证机构、平台官方规则为准'
  };
}

// ---------- 2. 单品成本试算 ----------
function cost(input) {
  const b = input || {};
  const factory = num(b.factoryPriceCny);
  const priceUsd = num(b.priceUsd);
  const fx = num(b.fxRate);
  if (!finite(factory) || factory < 0) return { ok: false, code: 'INVALID', msg: '出厂价必须是非负数字' };
  if (!finite(priceUsd) || priceUsd <= 0) return { ok: false, code: 'INVALID', msg: '目标售价（USD）必须是正数' };
  if (!finite(fx) || fx <= 0) return { ok: false, code: 'INVALID', msg: '汇率必须是正数' };

  const assumptions = [];
  const pick = (v, name, def) => {
    const n = num(v);
    if (n === null) { assumptions.push('未填 ' + name + '，按 ' + def + ' 计'); return def; }
    return n;
  };
  const freight = pick(b.freightCny, '头程运费/件', 0);
  const packaging = pick(b.packagingCny, '包装费/件', 0);
  const other = pick(b.otherCny, '其它成本/件', 0);
  const ad = pick(b.adCnyPerOrder, '广告费/单', 0);
  const platformRate = pick(b.platformFeeRate, '平台佣金率(%)', 0);
  const paymentRate = pick(b.paymentFeeRate, '收款手续费率(%)', 0);
  const returnRate = pick(b.returnRate, '退货率(%)', 0);
  const recoverableRate = pick(b.recoverableRate, '退货可再销售比例(%)', 0);
  const returnShipping = pick(b.returnShippingCny, '退货运费/单(CNY)', 0);
  const feeRefundRate = pick(b.feeRefundRate, '退款时平台/收款费退回比例(%)', 0);
  const orders = b.orders === undefined || b.orders === '' ? null : num(b.orders);

  for (const [n, v] of [['头程运费', freight], ['包装费', packaging], ['其它成本', other], ['广告费', ad], ['平台佣金率', platformRate], ['收款手续费率', paymentRate], ['退货率', returnRate], ['可再销售比例', recoverableRate], ['退货运费', returnShipping], ['费用退回比例', feeRefundRate]]) {
    if (!finite(v) || v < 0) return { ok: false, code: 'INVALID', msg: n + ' 必须是非负数字' };
  }
  if (platformRate > 100 || paymentRate > 100 || returnRate > 100 || recoverableRate > 100 || feeRefundRate > 100) {
    return { ok: false, code: 'INVALID', msg: '费率 / 退货率 / 可再销售比例不能超过 100%' };
  }
  if (orders !== null && (!finite(orders) || orders < 0)) return { ok: false, code: 'INVALID', msg: '订单数必须是非负数字' };

  const revenueCny = Math.round(priceUsd * fx * 100) / 100;
  const goodsCost = Math.round((factory + freight + packaging + other) * 100) / 100;
  const r = returnRate / 100;
  const rec = recoverableRate / 100;
  const kept = 1 - r;
  const refundedRevenue = Math.round(revenueCny * r * 100) / 100;
  const recognizedRevenue = Math.round(revenueCny * kept * 100) / 100;
  const keptGoodsCost = Math.round(goodsCost * kept * 100) / 100;
  const returnedGoodsCost = Math.round(goodsCost * r * (1 - rec) * 100) / 100;
  const recoverableGoodsValue = Math.round(goodsCost * r * rec * 100) / 100;
  const returnFreight = Math.round(returnShipping * r * 100) / 100;
  const feeBaseRefunded = refundedRevenue * (1 - feeRefundRate / 100);
  const platformFee = Math.round((recognizedRevenue * platformRate / 100 + feeBaseRefunded * platformRate / 100) * 100) / 100;
  const paymentFee = Math.round((recognizedRevenue * paymentRate / 100 + feeBaseRefunded * paymentRate / 100) * 100) / 100;
  const profitBeforeAd = Math.round((recognizedRevenue - keptGoodsCost - returnedGoodsCost - returnFreight - platformFee - paymentFee) * 100) / 100;
  const profit = Math.round((profitBeforeAd - ad) * 100) / 100;
  const margin = recognizedRevenue > 0 ? Math.round(profit / recognizedRevenue * 10000) / 100 : null;
  const incomplete = !!((returnRate > 0) && (b.recoverableRate === undefined || b.returnShippingCny === undefined || b.feeRefundRate === undefined));

  if (orders === 0) {
    return {
      ok: true, orders: 0, revenueCny: 0, recognizedRevenue: 0, profitBeforeAd: 0, profit: 0, margin: null,
      maxAdCnyPerOrder: 0, breakEven: 'no_orders', profitKind: 'estimate', incomplete: false,
      assumptions, sensitivity: [], verified: false,
      note: '订单数为 0：没有收入、没有利润；不要用单件模型推算未发生的销售'
    };
  }

  const sensitivity = [
    { variable: '售价 −10%', deltaCny: Math.round(-recognizedRevenue * 0.1 * (1 - (platformRate + paymentRate) / 100) * 100) / 100 },
    { variable: '头程 +20%', deltaCny: Math.round(-freight * 0.2 * (1 - r) * 100) / 100 },
    { variable: '出厂价 +10%', deltaCny: Math.round(-factory * 0.1 * (1 - r) * 100) / 100 },
    { variable: '退货率 +5 个点', deltaCny: Math.round(-((goodsCost + returnShipping) * 0.05) * 100) / 100 }
  ];

  return {
    ok: true, orders,
    revenueCny, recognizedRevenue, refundedRevenue,
    platformFee, paymentFee, goodsCost, keptGoodsCost,
    returnedGoodsCost, recoverableGoodsValue, returnFreight,
    profitBeforeAd, maxAdCnyPerOrder: profitBeforeAd,
    returnLoss: Math.round((returnedGoodsCost + returnFreight) * 100) / 100,
    adCnyPerOrder: ad, profit, margin,
    breakEven: profit >= 0 ? 'positive' : 'negative',
    profitKind: 'estimate',
    incomplete,
    sensitivity,
    assumptions,
    verified: false,
    note: '这是估算，不是结算后实际利润。不含关税/VAT/目的国消费税/汇损（未填即未计）；退货按“全额退款、货值按可再销售比例回收”模型；平台/收款费是否退回按你填的比例计算。'
  };
}

// ---------- 3. 资质与合规清单 ----------
function compliance(input) {
  const b = input || {};
  const category = trim(b.category);
  const dest = trim(b.destCountry).toUpperCase();
  const platform = trim(b.platform);
  if (!category) return { ok: false, code: 'INVALID', msg: '请填写品类' };

  const rules = matchCategories(category);
  const rule = mergedCategoryRule(rules);
  const risk = rule ? rule.risk : 'unknown';
  const items = [];

  items.push({
    id: 'entity', level: 'mandatory', title: '经营主体（个体户 / 公司）',
    why: '个人无法以自己名义做 9610 出口合规申报，平台入驻也普遍要营业执照',
    howTo: '当地市场监管局办理；个体户成本最低', verifyWith: '市场监管局 / 平台招商', source: '《中华人民共和国市场主体登记管理条例》（国务院令第746号）',
    sourceUrl: 'https://www.hunan.gov.cn/zqt/zcsd/202108/t20210824_20393589.html', sourcePublisher: '国务院 / 湖南省人民政府转载',
    publishedAt: '2021-07-27', sourceScope: '中国境内市场主体登记；个体工商户属登记主体', sourceReviewedAt: '2026-11-19',
    reviewer: reviewerName(), reviewBy: '2027-03-31', sourceStatus: 'official-link',
    providedBy: 'merchant', platformProvides: 'rule-source'
  });
  items.push({
    id: 'customs-reg', level: 'mandatory', title: '海关备案 / 电子口岸',
    why: '走 9610 需要企业信息登记与报关注册，并通过单一窗口传输三单数据',
    howTo: '由报关行 / 外综服代办，或自行在单一窗口办理', verifyWith: '报关行 / 电子口岸', source: '海关总署公告2024年第167号（北京海关 9610 服务页）',
    sourceUrl: 'http://beijing.customs.gov.cn/beijing_customs/ztzl1/cjsfw58/kjdscjhfw/index.html', sourcePublisher: '北京海关',
    publishedAt: '2026-08-24', sourceScope: '跨境电商 9610 出口监管与单证简化', sourceReviewedAt: '2026-11-19',
    reviewer: reviewerName(), reviewBy: '2027-03-31', sourceStatus: 'official-link',
    providedBy: 'merchant', platformProvides: 'rule-source'
  });
  if (platform) {
    items.push({
      id: 'platform', level: 'conditional', title: platform + ' 入驻资质',
      why: '不同平台对主体、类目、保证金要求不同；部分类目仅限企业',
      howTo: '查平台官方招商页，逐项核对', verifyWith: platform + ' 官方', source: '平台官方招商规则（以官方为准）',
      sourceUrl: null, sourcePublisher: platform, publishedAt: null, sourceScope: '平台入驻与类目准入', sourceReviewedAt: null,
      reviewer: reviewerName(), reviewBy: null, sourceStatus: 'unverified',
      providedBy: 'merchant', platformProvides: 'platform-rule-link-pending'
    });
  }
  if (rule && rule.certs && rule.certs.length) {
    for (const c of rule.certs) {
      const universal = /CITES|允许进出口证明书/i.test(c);
      const src = certSource(c);
      items.push({
        id: 'cert-' + c, level: !dest ? 'unconfirmed' : (universal ? 'mandatory' : 'conditional'), title: c,
        why: rule.reason, howTo: '找有资质的检测 / 认证机构办理', verifyWith: rule.verifyWith,
        source: src ? src.title : '未登记官方来源，需人工确认',
        sourceUrl: src ? src.url : null,
        sourcePublisher: src ? src.publisher : null,
        publishedAt: src ? src.publishedAt : null,
        sourceScope: src ? src.scope : null,
        sourceReviewedAt: src ? src.reviewedAt : null,
        reviewer: reviewerName(),
        reviewBy: src ? src.reviewBy : null,
        sourceStatus: src ? src.status : 'unverified',
        providedBy: 'merchant', platformProvides: 'official-link',
        scope: dest || null,
      });
    }
  }
  if (risk === 'unknown') {
    items.push({
      id: 'unknown-class', level: 'unconfirmed', title: 'HS 归类与监管条件待确认',
      why: '未识别的品类可能涉及许可、检疫或禁限，不能假设「没人管」',
      howTo: '把产品材质 / 用途 / 图片给报关行，请其出归类意见', verifyWith: '报关行', source: '需人工确认',
      sourceUrl: null, sourcePublisher: null, publishedAt: null, sourceScope: 'HS 归类与监管条件', sourceReviewedAt: null,
      reviewer: reviewerName(), reviewBy: null, sourceStatus: 'unverified',
      providedBy: 'merchant', platformProvides: 'hs-guidance'
    });
  }
  if (!dest) {
    items.push({
      id: 'dest-missing', level: 'unconfirmed', title: '目的国未填：认证与标签要求无法判断',
      why: '同一产品在美 / 欧 / 日 / 东南亚的认证要求差别很大',
      howTo: '先确定首发市场，再按该国要求核对', verifyWith: '认证机构', source: '需补充目的国',
      sourceUrl: null, sourcePublisher: null, publishedAt: null, sourceScope: '目的国认证与标签要求', sourceReviewedAt: null,
      reviewer: reviewerName(), reviewBy: null, sourceStatus: 'unverified',
      providedBy: 'merchant', platformProvides: 'destination-check'
    });
  }

  return {
    ok: true,
    category, categoryRisk: risk, destCountry: dest || null, platform: platform || null,
    items,
    summary: {
      mandatory: items.filter(i => i.level === 'mandatory').length,
      conditional: items.filter(i => i.level === 'conditional').length,
      unconfirmed: items.filter(i => i.level === 'unconfirmed').length
    },
    responsibilities: {
      platform: ['维护官方规则来源、链接与复核日期', '提供清单位置与办理顺序', '不替商家判断其产品是否合规'],
      merchant: ['提供营业执照、产品检测报告、授权书、标签等真实材料', '指定本企业合规签署人并对材料真实性负责'],
    },
    verified: false,
    notAdvice: true,
    note: '清单是办理顺序提示，不是法律意见；强制 / 条件性 / 待确认三档必须由报关行或认证机构最终确认'
  };
}

// ---------- 4. 服务商目录（公开字段） ----------
function publicProvider(p) {
  return {
    id: p.id, name: p.name, category: p.category, services: p.services || [],
    coverage: p.coverage || [], priceRange: p.priceRange || '', priceNote: p.priceNote || '',
    verified: false, source: p.source || 'manual-import',
    note: p.note || '平台未核验其资质与报价，请自行核对'
  };
}
function listProviders(filter) {
  const f = filter || {};
  let arr = loadProviders();
  if (f.category) arr = arr.filter(p => String(p.category).indexOf(f.category) >= 0 || (p.services || []).some(s => String(s).indexOf(f.category) >= 0));
  return { ok: true, providers: arr.map(publicProvider), count: arr.length, verified: false,
    note: '目录由平台主人工维护，未核验资质与报价；平台不代收费用、不担保服务结果' };
}
function importProviders(list, owner) {
  if (!Array.isArray(list) || !list.length) return { ok: false, code: 'INVALID', msg: 'providers 必须是非空数组' };
  const cur = loadProviders();
  const added = [], updated = [], rejected = [];
  for (const raw of list) {
    const p = raw || {};
    const name = trim(p.name);
    if (!name) { rejected.push({ name: '', reason: 'name 必填' }); continue; }
    const rec = {
      id: trim(p.id) || ('PRV-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 5)),
      name,
      category: trim(p.category) || '综合',
      services: Array.isArray(p.services) ? p.services.map(String) : [],
      coverage: Array.isArray(p.coverage) ? p.coverage.map(String) : [],
      priceRange: trim(p.priceRange),
      priceNote: trim(p.priceNote),
      contact: trim(p.contact),
      note: trim(p.note) || '人工录入，平台未核验',
      source: 'manual-import',
      verified: false,
      owner: owner || 'unknown',
      updatedAt: new Date().toISOString()
    };
    const i = cur.findIndex(x => x.name === name);
    if (i >= 0) { rec.id = cur[i].id; cur[i] = rec; updated.push(rec.id); }
    else { cur.push(rec); added.push(rec.id); }
  }
  saveProviders(cur);
  return { ok: true, added, updated, rejected, total: cur.length, verified: false,
    note: '已写入服务商目录；全部标记 verified=false，平台不核验资质与报价' };
}

// ---------- 5. 线索台账（免费账号也可提交） ----------
function createLead(input, owner) {
  const b = input || {};
  if (!owner || owner === ALL) return { ok: false, code: 'INVALID', msg: '缺少提交账号' };
  const providerId = trim(b.providerId);
  if (!providerId) return { ok: false, code: 'INVALID', msg: 'providerId 必填' };
  const p = loadProviders().find(x => x.id === providerId);
  if (!p) return { ok: false, code: 'NOT_FOUND', msg: '服务商不存在' };
  const contact = trim(b.contact);
  if (!contact) return { ok: false, code: 'INVALID', msg: '请留一个可联系到你的方式（微信 / 手机 / 邮箱）' };
  const weight = num(b.weightKg);
  const qty = num(b.qty);
  const budget = num(b.budgetCny);
  for (const [n, v] of [['weightKg', weight], ['qty', qty], ['budgetCny', budget]]) {
    if (v !== null && (!finite(v) || v < 0)) return { ok: false, code: 'INVALID', msg: n + ' 必须是非负数字' };
  }
  const rec = {
    id: 'LEAD-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 5),
    owner,
    providerId, providerName: p.name,
    category: trim(b.category),
    destCountry: trim(b.destCountry).toUpperCase(),
    weightKg: weight, qty, budgetCny: budget,
    message: trim(b.message),
    contact,
    status: 'new',
    createdAt: new Date().toISOString()
  };
  const arr = loadLeads(); arr.push(rec); saveLeads(arr);
  return { ok: true, lead: rec, verified: false,
    note: '线索已记录；平台会把需求转给该服务商，不代收费用、不担保成交' };
}
function listLeads(owner) {
  const arr = loadLeads();
  const v = (!owner || owner === ALL) ? arr : arr.filter(x => x.owner === owner);
  return { ok: true, leads: v, count: v.length };
}

function meta() {
  return {
    ok: true,
    free: [
      { id: 'diagnose', name: '出海可行性诊断', note: '不注册、不付费，填 4 项 + 2 个勾选给结论' },
      { id: 'cost', name: '单品成本试算', note: '估算贡献毛利与最大可承受广告费' },
      { id: 'compliance', name: '资质与合规清单', note: '按品类 / 目的国 / 平台列强制项' },
      { id: 'providers', name: '服务商目录', note: '人工维护，未核验资质与报价' }
    ],
    paid: [
      { id: 'listing', name: '保存 Listing 与作业数据' },
      { id: 'customs', name: '9610 清单与报关批次' },
      { id: 'settlement', name: '结算对账' },
      { id: 'handoff', name: '交付包与需求包' }
    ],
    dataPolicy: '诊断与试算不保存个人身份信息；只有你主动提交线索时才记录联系方式',
    disclaimers: [
      '所有结果 basis=rules / verified=false，不是法律意见，也不是平台审核结论',
      '不承诺出单、不承诺回本、不代收资金、不替服务商背书',
      '强制 / 条件性 / 待确认三档必须由报关行或认证机构最终确认'
    ],
    notAdvice: true
  };
}

// ---------- 4. 出海可行性预评估（把诊断/成本/合规合成一页结论） ----------
function preflight(input) {
  const b = input || {};
  const channelReview = channelDiagnosis(b);
  const category = trim(b.category);
  if (!category) return { ok: false, code: 'INVALID', msg: '请填写产品/品类' };
  const destCountry = trim(b.destCountry).toUpperCase();
  const platform = trim(b.platform);
  const diag = diagnose({
    category, province: b.province, budgetCny: b.budgetCny, hoursPerWeek: b.hoursPerWeek,
    hasSupply: b.hasSupply, hasEntity: b.hasEntity,
  });
  if (!diag.ok) return diag;
  const canCost = [b.factoryPriceCny, b.priceUsd, b.fxRate].every((v) => v !== undefined && v !== null && v !== '');
  const c = canCost ? cost(b) : null;
  const comp = compliance({ category, destCountry, platform });
  const certs = Array.isArray(b.certifications) ? b.certifications.filter(Boolean) : [];
  const requiredCerts = diag.categoryRisk === 'high'
    ? ((mergedCategoryRule(matchCategories(category)) || {}).certs || []) : [];
  const missingCerts = requiredCerts.filter((x) => !certs.some((c0) => String(c0).toLowerCase().includes(String(x).toLowerCase().split(' ')[0])));
  const blockers = [];
  const cautions = [];
  if (!b.hasSupply) blockers.push('没有稳定货源，无法履约');
  if (diag.categoryRisk === 'high' && missingCerts.length) blockers.push('高监管品类缺认证：' + missingCerts.join('、'));
  if (c && c.ok && c.profit <= 0) blockers.push('按当前成本/售价，单件贡献毛利不为正');
  if (c && !c.ok) cautions.push('成本数据无效：' + (c.msg || c.code || '请检查售价、成本与汇率'));
  if (c && c.ok && b.targetMarginRate && c.margin !== null && c.margin < Number(b.targetMarginRate)) blockers.push('毛利率低于你设定的底线');
  if (diag.categoryRisk === 'unknown') cautions.push('品类未识别，需报关行确认归类与监管条件');
  if (!b.hasEntity) cautions.push('没有经营主体，正式出口/平台入驻前需办理');
  if (comp && (comp.items || []).some((x) => x.level === 'unconfirmed')) cautions.push('有合规项待确认，不能当成已通过');
  const present = (v) => v !== undefined && v !== null && v !== '';
  const costRequired = [
    ['factoryPriceCny', '出厂价'], ['priceUsd', '售价（USD）'], ['fxRate', '汇率'],
    ['freightCny', '头程运费'], ['packagingCny', '包装费'],
    ['platformFeeRate', '平台佣金率'], ['paymentFeeRate', '收款费率'], ['returnRate', '退货率'],
  ];
  const missingCost = costRequired.filter(([k]) => !present(b[k])).map(([, name]) => name);
  const canJudgeProfit = !!(c && c.ok && missingCost.length === 0);
  if (c && c.ok && missingCost.length) cautions.push('成本资料不完整（缺 ' + missingCost.join('、') + '），暂不能判断是否赚钱');
  if (!canJudgeProfit && !c) cautions.push('目前无法判断能否赚钱：缺完整售价/成本/费用');
  const verdict = blockers.length ? 'no_go' : (cautions.length ? 'caution' : 'go');
  const label = verdict === 'no_go' ? '现在不建议投入：先解决阻断项' : (verdict === 'caution' ? '先补条件：先补齐待确认项' : '可以先小单试：按最小成本跑通一单');
  return {
    ok: true,
    channelReview,
    verdict, label,
    summary: {
      product: trim(b.productName) || category,
      category, destCountry, platform,
      categoryRisk: diag.categoryRisk,
      hasSupply: b.hasSupply === true, hasEntity: b.hasEntity === true,
      profitPerOrder: c ? c.profit : null,
      margin: c ? c.margin : null,
    },
    blockers, cautions,
    canJudgeProfit,
    missingCostFields: missingCost,
    financialConclusion: canJudgeProfit
      ? (c.profit <= 0 ? '按当前测算，单件贡献毛利不为正' : ('按当前测算，单件贡献毛利 ¥' + c.profit + '，毛利率 ' + (c.margin === null ? '—' : c.margin + '%') + '（未计关税/VAT/汇损，不等于实际利润）'))
      : (missingCost.length ? ('目前无法判断能否赚钱：缺 ' + missingCost.join('、')) : '目前无法判断能否赚钱：缺完整售价/成本/费用'),
    tasks: [
      ...blockers.map((x) => ({ action: x, owner: '商家/负责人', evidence: '解决方案与凭证', timing: '先处理' })),
      ...cautions.map((x) => ({ action: x, owner: '商家/报关行/认证机构', evidence: '补齐资料或确认记录', timing: '进入下一步前' })),
      { action: '用 1 个 SKU、1 个平台、1 个店做小单验证', owner: '商家', evidence: '真实询盘/订单记录', timing: '小单阶段' },
    ],
    diagnosis: diag,
    cost: c,
    compliance: comp,
    missingCertifications: missingCerts,
    nextSteps: [
      ...(blockers.length ? ['先解决阻断项；未解决前不要备货、不要投广告'] : []),
      ...(cautions.length ? ['把待确认项逐条确认，确认后再进入报价/上架'] : []),
      '用 1 个 SKU、1 个平台、1 个店做小单验证，不先囤货',
      '用真实询盘/订单复核成本、退货和回款，不用演示数据代替',
    ],
    assumptions: c ? c.assumptions : ['未填完整成本/售价，未做利润判断'],
    limits: ['这是规则评估，不是法律意见、不是平台审核结论', '不承诺出单、回款或利润', '认证/归类最终以报关行、认证机构、平台官方为准'],
    notAdvice: true,
    verified: false,
    basis: 'rules',
  };
}

module.exports = {
  diagnose, cost, compliance, preflight, channelDiagnosis, listProviders, importProviders, createLead, listLeads, meta,
  publicProvider, matchCategory,
  CATEGORY_RULES, UNIVERSAL_MUST_NOT,
  PROVIDER_FILE, LEAD_FILE, ALL
};
