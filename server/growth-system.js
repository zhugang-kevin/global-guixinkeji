'use strict';
/* /growth-system — public Global E-commerce Growth System blueprint.
   Extracts the useful operating model from the growth strategy brief:
   six growth centers, app stack, social roles, knowledge hub, AI workflows,
   metrics dashboard, 90-day plan and 3C/electronics execution focus. */

const BASE_URL = String(process.env.PUBLIC_BASE_URL || 'https://global.guixinkeji.cn').replace(/\/+$/, '');

function esc(s) {
  return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

const MODEL = {
  centers: [
    { icon: '01', title: '流量增长中心', desc: 'Google、社交媒体、广告、创作者与合作伙伴；先证明有人愿意买，再扩大有效渠道。', items: ['Google Search / Shopping', 'Instagram / Facebook', 'YouTube / TikTok', 'Reddit / Pinterest / LinkedIn', '创作者与联盟'] },
    { icon: '02', title: 'SEO / AI 搜索中心', desc: '技术 SEO、准确的商品数据、清晰的结构和原创内容；不依赖“GEO 黑科技”。', items: ['Search & Discovery', 'Search Console', 'Merchant Center', 'GA4 / Bing Webmaster', '结构化数据与 Canonical'] },
    { icon: '03', title: '内容生产中心', desc: '把 Blog 建成 Global Product Knowledge Hub，而不是定期凑文章数量。', items: ['购买指南', '产品比较', '使用教程', '专业评测', '行业知识 / FAQ'] },
    { icon: '04', title: '转化增长中心', desc: '原生能力优先，缺口再用 APP；真正形成差异化的能力由平台或商家自建。', items: ['智能站内搜索', '商品推荐', '比较与兼容性检查', '真实评价', 'A/B 测试'] },
    { icon: '05', title: '客户运营中心', desc: '先做基础自动化，不要在客户尚少时堆满客服和会员系统。', items: ['Klaviyo 邮件自动化', 'Judge.me 真实评价', 'Shopify Flow', 'Gorgias（订单增长后）', 'Smile.io（第二阶段）'] },
    { icon: '06', title: 'AI 自动化与数据中心', desc: '统一权限、人工审批、可追踪实验和可执行的增长数据面板。', items: ['内容增长工作流', '流量增长工作流', '转化优化工作流', '客户运营工作流', 'Global Growth Dashboard'] }
  ],
  firstStageTools: [
    ['Shopify Search & Discovery', '站内搜索、筛选、商品推荐', '优先使用'],
    ['Google & YouTube', 'Google Shopping、Merchant Center、YouTube 商品入口', '优先接入'],
    ['Facebook & Instagram', '商品目录、Meta 广告与再营销', '优先接入'],
    ['Google Search Console', '曝光、点击、索引情况', '必须接入'],
    ['Google Merchant Center', '商品搜索与 Shopping 数据', '必须配置'],
    ['Google Analytics 4', '流量、转化、渠道分析', '必须接入'],
    ['Klaviyo', '欢迎、弃购挽回、购买后跟进、客户分群', '重点候选'],
    ['Judge.me', '真实购买评价、图片评价', '建议接入'],
    ['Shopify Flow', '订单、库存、客户事件自动化', '优先使用'],
    ['Microsoft Clarity', '热图、点击和用户行为回放', '建议接入']
  ],
  channelRoles: [
    ['Google Search / Shopping', '有明确购买意图的客户', '最高'],
    ['Instagram / Facebook', '品牌曝光、广告、再营销', '最高'],
    ['YouTube', '深度内容、评测、信任', '高'],
    ['TikTok', '短视频传播、创作者营销', '高'],
    ['Reddit', '社区研究、真实口碑、专业讨论', '高'],
    ['Pinterest', '视觉发现、长尾内容流量', '视品类而定'],
    ['LinkedIn', 'B2B、行业合作、品牌专业形象', '视品类而定']
  ],
  blogTypes: [
    ['购买指南', '如何选择、购买前注意什么、适合什么人'],
    ['产品比较', '不同型号、功能、规格和价格的真实依据'],
    ['使用教程', '安装、使用、维护和常见问题'],
    ['专业评测', '测试方法、测量数据、优缺点和适用场景'],
    ['行业知识', '技术变化、材料、设计趋势和消费者知识'],
    ['FAQ & 排障', '直接、准确、容易理解的问题解答']
  ],
  articleTemplate: ['标题：真实搜索需求', '开篇：直接说明解决什么问题', '快速答案：先给出简明结论', '详细解释：逐层展开', '产品比较：数据与条件', '测试/专家信息：来源与方法', '图片/视频：真实相关并带说明', 'FAQ：回答后续问题', '商品链接：关联适合的产品', '资料来源：可验证的可靠资料', '作者与更新：真实责任人与更新时间'],
  appsChecks: ['当前 Shopify 兼容性', '定价与计费模式', '客户数据访问范围', 'API 权限', '对主题的影响', 'JavaScript 与性能影响', '数据导出能力', '卸载后的行为', '支持与更新历史', '避免多个 APP 功能重复'],
  skillChecks: ['GitHub 仓库真实、活跃并有明确维护者', 'License 允许商业使用和修改', 'SKILL.md 不含危险指令或索取密钥', '额外脚本、依赖、网络访问、执行权限可审计', '隔离环境测试通过后才允许部署'],
  agentRoles: [
    ['Market Research Agent', '市场、竞品、消费者研究', '只读数据'],
    ['Keyword Research Agent', '搜索词与搜索意图', '只读数据'],
    ['SEO Specialist', '页面 SEO 与技术检查', '只读并提出建议'],
    ['GEO / AEO Specialist', 'AI 搜索可见性与答案质量', '只读并提出建议'],
    ['Content Strategist', '主题规划与内容架构', '生成计划草稿'],
    ['Copywriting Specialist', '英文营销文案与文章初稿', '只生成草稿'],
    ['Technical Editor', '核对产品参数与技术准确性', '只审核不发布'],
    ['Content Editor', '语法、表达、逻辑、原创性', '只审核不发布'],
    ['CRO Specialist', '页面转化优化建议', '只提测试方案'],
    ['Distribution Agent', '拆分为社交内容与 Newsletter', '批准后分发'],
    ['Content Analytics Agent', '内容流量与订单表现', '只读数据']
  ],
  workflows: [
    ['工作流 A · 自动内容增长', ['收集搜索词、消费者问题、产品数据与竞品内容', 'AI 发现有价值的内容选题', 'Research Agent 收集资料与证据', 'Writing Agent 生成文章、指南和 FAQ', 'SEO / GEO Agent 检查内容质量', '人工审核后发布到 Shopify Blog', '自动生成社交帖子、短视频脚本与 Newsletter', '跟踪流量、商品点击和订单，决定更新哪些内容']],
    ['工作流 B · 自动流量增长', ['监测各渠道曝光、点击和访问', '识别增长和下降渠道', '为表现好的内容生成不同平台版本', '安排发布并检查链接和商品信息', '对比不同内容的访问质量和成交', '提出下一轮内容与广告测试建议']],
    ['工作流 C · 自动转化优化', ['监测浏览、加购、结账和购买', '发现高访问低转化商品', '分析价格、图片、文案、评价和配送', 'AI 提出页面修改与测试方案', '批准后执行 A/B 测试', '比较结果，保留真正有效的改动']],
    ['工作流 D · 自动客户运营', ['识别新客、老客、弃购和高价值客户', '按客户行为触发不同邮件流程', '发送购买后指导、评价邀请和相关推荐', '监控退订、投诉、送达和复购']]
  ],
  metrics: [
    ['Impressions', '被看到多少次'], ['CTR', '看到以后有多少人点击'], ['Qualified Sessions', '真正有价值的访问'],
    ['Add-to-Cart Rate', '加入购物车比例'], ['Checkout Conversion', '进入结账后的购买表现'], ['Conversion Rate', '最终购买转化率'],
    ['AOV', '平均订单金额'], ['CAC', '获得一个客户的成本'], ['ROAS', '广告支出回报'],
    ['Repeat Purchase Rate', '复购率'], ['Customer Lifetime Value', '客户长期价值'], ['Organic Revenue', '自然流量带来的收入']
  ],
  plan: [
    ['第 1–15 天', 'Shopify 基础、商品数据、Google、GA4、Search Console', '数据和搜索基础完整'],
    ['第 16–30 天', '社交账号、邮件、评价、基础自动化', '初始营销系统'],
    ['第 31–45 天', 'Blog 内容生产、GitHub Skills 审核和测试', '内容生产流水线'],
    ['第 46–60 天', '多平台内容分发、创作者合作、广告小规模测试', '多渠道获客'],
    ['第 61–75 天', 'CRO、商品推荐、客户分群和复购', '转化和留存优化'],
    ['第 76–90 天', '增长数据面板、自动分析和优化工作流', '初步 AI 增长系统']
  ],
  focus3c: [
    ['结构化产品数据', '接口（USB-C / Lightning / HDMI 等）、功率 W、速率 Gbps、视频规格、材质、长度、E-marker 等统一成属性字典，不用描述文本猜参数。'],
    ['兼容性引擎', '按设备类型、品牌、型号、协议与必需属性匹配；结果只分已核实兼容、有条件兼容、未核实，不用 AI“大概觉得兼容”。'],
    ['比较与选型', '2–4 款产品比较共同规格并高亮差异；筛选器与比较表只读取结构化属性。'],
    ['技术内容与评测', '优先做购买指南、接口/功率/速率科普、产品对比和实测方法，引用官方规格与真实测试，不编造认证或性能数据。'],
    ['信任与转化', '真实购买评价、清晰配送与退换说明、产品页兼容性提示和 FAQ；知识内容自然连接到对应商品与分类。']
  ]
};

function render() {
  const centers = MODEL.centers.map((c) => `<article class="gs-card"><div class="gs-num">${esc(c.icon)}</div><h3>${esc(c.title)}</h3><p>${esc(c.desc)}</p><ul>${c.items.map((x) => `<li>${esc(x)}</li>`).join('')}</ul></article>`).join('');
  const tools = MODEL.firstStageTools.map((x) => `<tr><td><strong>${esc(x[0])}</strong></td><td>${esc(x[1])}</td><td><span class="gs-pill">${esc(x[2])}</span></td></tr>`).join('');
  const channels = MODEL.channelRoles.map((x) => `<tr><td><strong>${esc(x[0])}</strong></td><td>${esc(x[1])}</td><td><span class="gs-pill">${esc(x[2])}</span></td></tr>`).join('');
  const blogTypes = MODEL.blogTypes.map((x) => `<div class="gs-mini"><b>${esc(x[0])}</b><span>${esc(x[1])}</span></div>`).join('');
  const articleSteps = MODEL.articleTemplate.map((x) => `<li>${esc(x)}</li>`).join('');
  const appChecks = MODEL.appsChecks.map((x) => `<li>${esc(x)}</li>`).join('');
  const skillChecks = MODEL.skillChecks.map((x) => `<li>${esc(x)}</li>`).join('');
  const agents = MODEL.agentRoles.map((x) => `<tr><td><strong>${esc(x[0])}</strong></td><td>${esc(x[1])}</td><td><span class="gs-pill">${esc(x[2])}</span></td></tr>`).join('');
  const workflows = MODEL.workflows.map((w) => `<article class="gs-card"><h3>${esc(w[0])}</h3><ol>${w[1].map((x) => `<li>${esc(x)}</li>`).join('')}</ol></article>`).join('');
  const metrics = MODEL.metrics.map((x) => `<div class="gs-metric"><b>${esc(x[0])}</b><span>${esc(x[1])}</span></div>`).join('');
  const plan = MODEL.plan.map((x) => `<tr><td><strong>${esc(x[0])}</strong></td><td>${esc(x[1])}</td><td>${esc(x[2])}</td></tr>`).join('');
  const focus3c = MODEL.focus3c.map((x) => `<div class="gs-mini"><b>${esc(x[0])}</b><span>${esc(x[1])}</span></div>`).join('');

  const faq = [
    ['安装更多 Shopify APP 就能自动带来流量吗？', '不能。Shopify 是交易基础设施，不是流量发动机。应当由 Shopify、专业 APP、AI 内容能力和自主自动化系统共同组成增长平台，并用真实数据验证每个渠道的成交质量。'],
    ['怎样选择第一阶段的 Shopify APP？', '先使用 Shopify 原生能力和免费工具（Search & Discovery、Flow、Search Console、Merchant Center、GA4），再按需接入 Google & YouTube、Facebook & Instagram、Klaviyo、Judge.me、Microsoft Clarity；不要一开始同时安装多个同类或 Feed APP。'],
    ['要如何让内容被 Google 和 AI 搜索理解？', '靠技术 SEO、准确的商品信息、清晰网站结构和真正有价值的原创内容。结构化数据必须与页面实际展示内容一致。没有任何 APP 能保证商品出现在 ChatGPT、Google AI Overviews 或 Perplexity 的答案中。'],
    ['AI 可以自动发布文章、改价格或投广告吗？', '默认不可以。Research 只读、Writing 只产草稿、审核通过后才发布；广告 Agent 初期只分析和提出预算建议；退款、投诉和争议由人工处理。通过统一自动化系统控制权限边界。'],
    ['Blog 应该怎样建设？', '把 Blog 做成 Global Product Knowledge Hub：购买指南、产品比较、使用教程、真实评测、行业知识和 FAQ；先建立约 20 篇真正有价值的核心文章，每篇解决明确问题，引用可靠来源并经过人工事实审核，不批量生成低原创内容。']
  ];
  const faqHtml = faq.map((x, i) => `<details${i === 0 ? ' open' : ''}><summary>${esc(x[0])}</summary><p>${esc(x[1])}</p></details>`).join('');
  const faqLd = JSON.stringify({ '@context': 'https://schema.org', '@type': 'FAQPage', mainEntity: faq.map((x) => ({ '@type': 'Question', name: x[0], acceptedAnswer: { '@type': 'Answer', text: x[1] } })) }).replace(/</g, '\\u003c');
  const pageLd = JSON.stringify({ '@context': 'https://schema.org', '@type': 'WebPage', name: '全球电商增长系统', description: '面向 Shopify 独立站与跨境商家的全球电商增长系统：六大增长中心、APP 选型、内容知识中心、AI 自动化工作流、增长数据面板与 90 天建设计划。', url: BASE_URL + '/growth-system', inLanguage: 'zh-CN' }).replace(/</g, '\\u003c');

  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>全球电商增长系统 · 规芯科技公共服务平台</title>
<meta name="description" content="全球电商增长系统：六大增长中心、Shopify APP 选型、Global Product Knowledge Hub、AI 自动化工作流、Global Growth Dashboard 与 90 天建设计划，面向 3C 电子与智能设备配件等独立站商家。">
<meta name="robots" content="index,follow">
<link rel="canonical" href="${BASE_URL}/growth-system">
<meta property="og:type" content="website">
<meta property="og:title" content="全球电商增长系统 · 规芯科技公共服务平台">
<meta property="og:description" content="Shopify 是交易中心，APP 是专业工具，自主开发的 AI 自动化系统负责把所有工具连接起来。">
<meta property="og:url" content="${BASE_URL}/growth-system">
<script type="application/ld+json">${pageLd}</script>
<script type="application/ld+json">${faqLd}</script>
<style>
:root{--bg:#070a18;--panel:#10152f;--panel2:#141b3a;--line:rgba(148,163,255,.18);--ink:#f3f6ff;--muted:#a8b3d6;--dim:#7f8bb3;--accent:#8be9ff;--violet:#a78bfa;--green:#5eead4}
*{box-sizing:border-box}html{scroll-behavior:smooth}
body{margin:0;background:radial-gradient(1100px 600px at 10% -8%,rgba(91,33,182,.32),transparent 58%),radial-gradient(900px 520px at 100% 0,rgba(34,211,238,.16),transparent 55%),var(--bg);color:var(--ink);font:15px/1.75 Inter,"Noto Sans SC","PingFang SC","Microsoft YaHei",system-ui,-apple-system,"Segoe UI",sans-serif}
a{color:var(--accent);text-decoration:none}a:hover{text-decoration:underline}
.gs-wrap{width:min(1180px,calc(100% - 40px));margin:0 auto}
.gs-nav{position:sticky;top:0;z-index:10;border-bottom:1px solid var(--line);background:rgba(7,10,24,.78);backdrop-filter:blur(14px)}
.gs-nav-in{display:flex;align-items:center;justify-content:space-between;gap:18px;min-height:68px}
.gs-brand{display:flex;align-items:center;gap:10px;font-weight:800;color:#fff;letter-spacing:.2px}
.gs-mark{width:34px;height:34px;border-radius:10px;background:linear-gradient(135deg,#1e1b4b,#5b21b6);display:grid;place-items:center;color:#a5f3fc;font-weight:900;border:1px solid rgba(165,243,252,.35)}
.gs-nav nav{display:flex;flex-wrap:wrap;gap:18px;font-size:13.5px}.gs-nav nav a{color:var(--muted)}.gs-nav nav a:hover{color:#fff}
.gs-btn{display:inline-flex;align-items:center;gap:8px;border-radius:12px;padding:12px 18px;font-weight:750;font-size:14px;border:1px solid transparent}
.gs-btn.primary{background:linear-gradient(135deg,#0ea5e9,#6d28d9);color:#fff;box-shadow:0 16px 34px rgba(79,70,229,.28)}
.gs-btn.ghost{border-color:var(--line);background:rgba(255,255,255,.04);color:var(--ink)}
.hero{padding:76px 0 58px}
.eyebrow{display:inline-flex;align-items:center;gap:8px;font-size:11.5px;letter-spacing:.16em;text-transform:uppercase;color:var(--accent);border:1px solid rgba(139,233,255,.28);background:rgba(139,233,255,.06);padding:6px 12px;border-radius:999px}
h1{font-size:clamp(34px,5.2vw,62px);line-height:1.08;letter-spacing:-.03em;margin:18px 0 16px;max-width:900px}
h1 em{font-style:normal;background:linear-gradient(90deg,#8be9ff,#c4b5fd,#f0abfc);-webkit-background-clip:text;background-clip:text;color:transparent}
.lead{font-size:18px;color:var(--muted);max-width:820px;margin:0 0 22px}
.hero-actions{display:flex;flex-wrap:wrap;gap:12px;margin-top:24px}
.hero-stats{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:14px;margin-top:42px}
.hero-stat{border:1px solid var(--line);background:linear-gradient(180deg,rgba(16,21,47,.92),rgba(11,15,36,.86));border-radius:18px;padding:18px 20px}
.hero-stat b{display:block;font-size:24px;color:#fff;letter-spacing:-.02em}.hero-stat span{font-size:12.5px;color:var(--muted)}
section.block{padding:64px 0;border-top:1px solid rgba(148,163,255,.12)}
.sec-head{max-width:820px;margin-bottom:28px}.sec-head h2{font-size:clamp(26px,3.4vw,38px);line-height:1.15;letter-spacing:-.02em;margin:12px 0 10px}.sec-head p{color:var(--muted);margin:0}
.grid3{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:16px}.grid2{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:16px}
.gs-card{border:1px solid var(--line);background:linear-gradient(180deg,rgba(16,21,47,.92),rgba(11,15,36,.82));border-radius:20px;padding:24px}
.gs-card .gs-num{font-size:12px;font-weight:800;color:var(--accent);letter-spacing:.12em;margin-bottom:12px}
.gs-card h3{margin:0 0 8px;font-size:19px;color:#fff}.gs-card p{margin:0 0 12px;color:var(--muted);font-size:13.8px}
.gs-card ul,.gs-card ol{margin:0;padding-left:20px;color:#c5cee9;font-size:13.5px}.gs-card li{margin:5px 0}
.callout{border-left:3px solid var(--accent);background:rgba(139,233,255,.06);padding:14px 18px;border-radius:0 14px 14px 0;color:#d7e0fa;margin:18px 0}
.tbl-wrap{overflow-x:auto;border:1px solid var(--line);border-radius:18px;background:rgba(11,15,36,.72)}
table{width:100%;border-collapse:collapse;font-size:13.8px}th{text-align:left;padding:13px 16px;font-size:11.5px;letter-spacing:.08em;text-transform:uppercase;color:#9fb0d8;background:rgba(255,255,255,.04);border-bottom:1px solid var(--line)}td{padding:13px 16px;border-bottom:1px solid rgba(148,163,255,.1);color:#cbd4ef;vertical-align:top}tr:last-child td{border-bottom:none}td strong{color:#fff}
.gs-pill{display:inline-flex;padding:4px 9px;border-radius:999px;font-size:12px;font-weight:700;background:rgba(139,233,255,.1);color:#a5f3fc;border:1px solid rgba(139,233,255,.22);white-space:nowrap}
.mini-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}.gs-mini{border:1px solid var(--line);background:rgba(255,255,255,.03);border-radius:14px;padding:14px 16px}.gs-mini b{display:block;color:#fff;font-size:14px;margin-bottom:4px}.gs-mini span{color:var(--muted);font-size:13px;line-height:1.65}
.steps-list{margin:0;padding-left:22px;color:#c5cee9;columns:2;column-gap:40px}.steps-list li{margin:7px 0;break-inside:avoid}
.metrics{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:12px}.gs-metric{border:1px solid var(--line);background:rgba(255,255,255,.03);border-radius:14px;padding:14px 16px}.gs-metric b{display:block;color:#fff;font-size:14px}.gs-metric span{color:var(--muted);font-size:12.5px}
.faq details{border:1px solid var(--line);border-radius:16px;background:rgba(16,21,47,.65);overflow:hidden;margin-bottom:10px}.faq summary{cursor:pointer;list-style:none;padding:16px 20px;font-weight:700;color:#fff}.faq summary::-webkit-details-marker{display:none}.faq summary::after{content:"+";float:right;color:var(--accent)}.faq details[open] summary::after{content:"−"}.faq p{margin:0;padding:0 20px 18px;color:var(--muted);font-size:13.8px}
.cta{margin:24px 0 64px;border:1px solid rgba(139,233,255,.25);border-radius:24px;padding:38px;background:linear-gradient(135deg,rgba(15,23,60,.95),rgba(46,16,88,.78));display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:22px}
.cta h2{margin:0 0 6px;font-size:28px}.cta p{margin:0;color:var(--muted);max-width:650px}
footer{border-top:1px solid var(--line);padding:24px 0 38px;color:var(--dim);font-size:13px}
.note{color:var(--dim);font-size:12.5px;margin-top:10px}
@media(max-width:960px){.grid3{grid-template-columns:repeat(2,minmax(0,1fr))}.hero-stats,.metrics{grid-template-columns:repeat(2,minmax(0,1fr))}.steps-list{columns:1}}
@media(max-width:640px){.grid3,.grid2,.mini-grid{grid-template-columns:1fr}.gs-nav-in{align-items:flex-start;flex-direction:column;padding:12px 0}.hero{padding:46px 0 38px}section.block{padding:48px 0}.cta{padding:26px}}
</style>
</head>
<body>
<header class="gs-nav"><div class="gs-wrap gs-nav-in"><a class="gs-brand" href="/"><span class="gs-mark">规</span>规芯科技 · 全球电商增长系统</a><nav><a href="/">外贸系统</a><a href="/lp">行业模板</a><a href="/growth-system">增长系统</a><a href="/site/cutetalkers">品牌官网示例</a><a href="/intake.html">提交需求</a></nav></div></header>
<main>
<section class="hero"><div class="gs-wrap">
<span class="eyebrow">GLOBAL E-COMMERCE GROWTH SYSTEM</span>
<h1>不只是装 APP，而是建立 <em>全球电商增长系统</em>。</h1>
<p class="lead">面向 Shopify 独立站与跨境商家：把 Shopify 交易中心、专业 APP、AI 内容能力和自主自动化系统连接起来。从流量、搜索、内容、转化、客户运营到数据与 AI 工作流，形成可持续、可验证、能积累的增长能力。</p>
<div class="hero-actions"><a class="gs-btn primary" href="/lp">查看行业模板</a><a class="gs-btn ghost" href="/">打开外贸系统</a><a class="gs-btn ghost" href="/intake.html">获取增长系统方案</a></div>
<div class="hero-stats"><div class="hero-stat"><b>6</b><span>增长中心，而不是堆叠 APP</span></div><div class="hero-stat"><b>90 天</b><span>从基础到自动化增长系统的建设路径</span></div><div class="hero-stat"><b>12</b><span>核心增长指标，用数据做判断</span></div><div class="hero-stat"><b>人工审批</b><span>AI 只做辅助，关键发布与投放保留权限边界</span></div></div>
</div></section>

<section class="block"><div class="gs-wrap">
<div class="sec-head"><span class="eyebrow">SIX GROWTH CENTERS</span><h2>六个相互连接的增长中心</h2><p>核心原则：<strong>Shopify 是交易中心，APP 是专业工具，自主开发的 AI 自动化系统负责把所有工具连接起来。</strong>将来更换某个 APP，不需要推倒整个系统重建。</p></div>
<div class="grid3">${centers}</div>
</div></section>

<section class="block"><div class="gs-wrap">
<div class="sec-head"><span class="eyebrow">APP STACK</span><h2>按价值分层的 Shopify APP 选型</h2><p>不是全部安装，而是先建立第一阶段基础；安装任何 APP 前先核对兼容性、成本、数据权限、主题与性能影响、导出与卸载行为，并避免功能重复。</p></div>
<div class="grid2"><div><div class="tbl-wrap"><table><thead><tr><th>第一阶段优先清单</th><th>用途</th><th>建议</th></tr></thead><tbody>${tools}</tbody></table></div><p class="note">具体套餐、地区可用性与账户权限仍需逐项确认；这只是候选与实施清单，不代表已全部安装。</p></div>
<div class="gs-card"><h3>安装前 10 项检查</h3><ol>${appChecks}</ol><div class="callout">先使用 Shopify 原生能力，缺少的功能再用 APP，真正有差异化的功能由商家或平台自己开发。</div></div></div>
</div></section>

<section class="block"><div class="gs-wrap">
<div class="sec-head"><span class="eyebrow">SOCIAL & TRAFFIC</span><h2>社交平台承担不同任务，不是批量发外链</h2><p>社交媒体是为了让真实用户看到品牌、讨论产品、引用专业内容并形成购买需求。公开内容可能被搜索引擎或 AI 系统参考，但不能保证每条帖子都提升排名或引用率。</p></div>
<div class="grid2"><div class="tbl-wrap"><table><thead><tr><th>渠道</th><th>主要目标</th><th>优先级</th></tr></thead><tbody>${channels}</tbody></table></div>
<div class="gs-card"><h3>新店流量建设顺序</h3><ol><li><strong>先证明有人愿意买：</strong>配置 Merchant Center / Search Console，完成重点商品与分类页，建立品牌账号，发布第一批演示与购买指南，建立邮件订阅与弃购挽回，找少量创作者测试。</li><li><strong>找到有效流量来源：</strong>小预算测试 Google Shopping、Meta 广告、TikTok 创作者内容，观察 Reddit 与细分社区真实问题，用 GA4 对比不同渠道带来的订单和新客。</li><li><strong>扩大有效渠道：</strong>增加表现好的预算，建立长期创作者合作，扩展有效内容主题，用邮件和会员提高复购，把高转化内容扩展为指南、比较页和专题页。</li></ol><div class="callout">Shopify 上线不会自动带来消费者。店铺是销售基础设施，不是流量发动机。</div></div></div>
</div></section>

<section class="block"><div class="gs-wrap">
<div class="sec-head"><span class="eyebrow">CONTENT & KNOWLEDGE HUB</span><h2>Blog 是 Global Product Knowledge Hub</h2><p>同时服务 Google 搜索用户、AI 搜索与助手用户、社交平台用户，以及真正准备购买的消费者。内容必须准确、有来源、有审核、有更新时间。</p></div>
<div class="mini-grid" style="margin-bottom:18px">${blogTypes}</div>
<div class="grid2"><div class="gs-card"><h3>每篇文章的固定结构</h3><ol class="steps-list" style="columns:1">${articleSteps}</ol></div><div class="gs-card"><h3>内容生产与质量门禁</h3><ol><li>关键词与搜索意图研究：Google、Reddit、YouTube 和社区里真实在问什么。</li><li>事实研究和资料收集：官方说明、产品规格、实际测试和可靠来源。</li><li>内容结构与 AI 初稿，专业编辑保证清楚、准确、有逻辑。</li><li>SEO / GEO / AEO / AIEO 检查：意图、实体、结构化数据、可引用答案、内链。</li><li>人工事实审核：参数、结论、图片授权、价格、引用来源。</li><li>发布与多平台分发：Shopify Blog、社交、Newsletter、视频脚本。</li><li>效果跟踪与内容更新：曝光、点击、阅读、商品访问、订单。</li></ol><div class="callout">不要用 AI 每天批量生成低原创文章。先建立约 20 篇真正有价值的核心文章，每篇解决一个明确问题，再扩展成系列。FAQ 与结构化数据必须和页面实际展示内容一致。</div></div></div>
</div></section>

<section class="block"><div class="gs-wrap">
<div class="sec-head"><span class="eyebrow">CONVERSION & RETENTION</span><h2>转化增长与客户运营：先基础，再智能</h2><p>转化功能比堆更多 SEO APP 更直接影响销售：智能站内搜索、商品推荐、商品比较、兼容性检查、组合套餐、真实评价、页面实验与行为分析。客户运营先建立 Klaviyo + 评价 + Shopify Flow 基础，不要在客户很少时同时安装复杂会员、客服和营销系统。</p></div>
<div class="grid3"><div class="gs-card"><h3>转化优化重点</h3><ul><li>智能站内搜索理解用户需求</li><li>搭配购买、相似与替代推荐</li><li>2–4 款商品比较，显示规格差异</li><li>3C 配件兼容性检查</li><li>真实购买评价与图片评价</li><li>A/B 测试标题、图片、价格展示与 CTA</li><li>观察访客在哪一步离开</li></ul></div><div class="gs-card"><h3>客户生命周期</h3><ul><li>订阅/购买 → 欢迎与品牌介绍</li><li>产品发现与教育</li><li>购买与订单更新</li><li>产品支持与评价邀请</li><li>复购与忠诚度</li><li>邮件自动化必须尊重同意、退订与地区营销法规</li></ul></div><div class="gs-card"><h3>价值判断</h3><ul><li>先追踪真实业务结果，而不是完成功能数量</li><li>Klaviyo 自动化邮件、Judge.me 真实评价、Shopify Flow 事件编排</li><li>Gorgias 在订单量增长后考虑</li><li>Smile.io 放在第二阶段</li><li>不要用假评价或未经验证的承诺换转化</li></ul></div></div>
</div></section>

<section class="block"><div class="gs-wrap">
<div class="sec-head"><span class="eyebrow">AI AUTOMATION & DATA</span><h2>AI 自动化系统与权限边界</h2><p>目标不是让每个 AI Agent 直接操作 Shopify，而是由统一自动化系统控制权限，形成“AI 研究 → AI 制作 → AI 检查 → 人工批准 → 自动分发 → 自动分析 → 优化建议”的闭环。</p></div>
<div class="grid3">${workflows}</div>
<div class="grid2" style="margin-top:16px"><div class="gs-card"><h3>AI 内容团队角色</h3><div style="overflow-x:auto"><table style="min-width:520px"><thead><tr><th>Agent / Skill</th><th>职责</th><th>权限边界</th></tr></thead><tbody>${agents}</tbody></table></div></div><div class="gs-card"><h3>GitHub Skills 安装前五项检查</h3><ol>${skillChecks}</ol><div class="callout">不要直接把 GitHub 上的 Skill 全部复制到生产环境。先进入隔离测试环境，审核许可、依赖、网络访问、脚本权限和实际运行结果；能操作 Shopify、发布文章、投放广告和发送邮件的 Agent 必须设置边界。</div></div></div>
</div></section>

<section class="block"><div class="gs-wrap">
<div class="sec-head"><span class="eyebrow">GROWTH DASHBOARD</span><h2>用数据而不是感觉判断增长</h2><p>第一阶段就追踪 12 个核心指标，把 Google、GA4、Search Console、Shopify Analytics 和邮件数据整理成可执行运营判断。</p></div>
<div class="metrics">${metrics}</div>
<div class="gs-card" style="margin-top:18px"><h3>每日自动回答的问题</h3><div class="grid2"><ul style="margin:0;padding-left:20px"><li>Google 自然搜索曝光增长了多少？</li><li>哪些产品访问量高但没有订单？</li><li>哪些 Blog 带来了实际购买？</li></ul><ul style="margin:0;padding-left:20px"><li>哪些社交渠道带来的用户质量最高？</li><li>哪些产品加入购物车多但结账失败？</li><li>哪些客户群体的复购率更高？</li></ul></div><p class="note">示例：每月 100,000 访问 × 2% 转化率 × $80 平均订单金额 = $160,000 月销售额。该数字仅用于演示计算方法，不是对任何店铺业绩的预测。访问量、转化率、订单金额必须一起优化。</p></div>
</div></section>

<section class="block"><div class="gs-wrap">
<div class="sec-head"><span class="eyebrow">90-DAY PLAN</span><h2>90 天建设计划与 3C 品类落地重点</h2><p>不建议第一天装几十个 APP 和十几个 Agent；按阶段建立基础、内容、获客、CRO、复购和数据面板。</p></div>
<div class="tbl-wrap" style="margin-bottom:20px"><table><thead><tr><th>时间</th><th>建设任务</th><th>最终成果</th></tr></thead><tbody>${plan}</tbody></table></div>
<div class="sec-head" style="margin-bottom:16px"><span class="eyebrow">CATEGORY FOCUS · 3C / ELECTRONICS</span><h3 style="font-size:24px;margin:10px 0 6px">3C / 电子与智能设备配件：把结构化和兼容性做成护城河</h3></div>
<div class="mini-grid">${focus3c}</div>
<p class="note">以上为建议建设方向与实施检查项，不构成对流量、排名、销量或平台审核结果的保证。AI 生成内容必须核实；没有证据的规格、认证、评价与兼容性不做承诺。</p>
</div></section>

<section class="block"><div class="gs-wrap faq"><div class="sec-head"><span class="eyebrow">FAQ</span><h2>常见问题</h2></div>${faqHtml}</div></section>

<div class="gs-wrap"><div class="cta"><div><h2>把增长系统落到你的独立站</h2><p>规芯科技公共服务平台把 Shopify 连接、商品与内容生产、SEO/GEO/AEO、增长工作台与交付流程放在同一个工作空间里。先从一个真实品类和一组真实数据开始。</p></div><div style="display:flex;flex-wrap:wrap;gap:10px"><a class="gs-btn primary" href="/intake.html">提交需求</a><a class="gs-btn ghost" href="/lp">查看模板库</a></div></div></div>
</main>
<footer><div class="gs-wrap">© ${new Date().getFullYear()} 规芯科技 · 全球电商增长系统 · <a href="/">外贸系统</a> · <a href="/lp">行业模板库</a> · <a href="https://guixinkeji.cn/privacy.html" target="_blank" rel="noopener">隐私政策</a></div></footer>
</body></html>`;
}

module.exports = { MODEL, render };
