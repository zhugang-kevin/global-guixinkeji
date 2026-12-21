// ============================================================
// support-core.js — 培训内容库 + 客服话术库（真实内容，可检索可调用）
// ------------------------------------------------------------
// 此前"培训/客服"只出现在需求文档里，系统内没有任何内容、检索不到、
// 客服还得凭记忆回答。现在把平台**真实规则**沉淀成可检索的知识条目：
//   - 红线词库与替换方案（来自 redline-core）
//   - 材质/工艺英译对照（来自 redline-core 词典）
//   - 9610 报关要点与状态机（来自 customs-core）
//   - 结算结汇公式与对账差异处理（来自 settlement-core）
//   - 费率卡结构与运单轨迹（来自 logistics-core）
//   - 账号付费与激活流程（来自 auth-core）
//   - 客服话术：按平台**真实错误码**给出可直接发给用户的话术
// 零依赖。
// ============================================================
const redline = require('./redline-core');
const customs = require('./customs-core');
const logistics = require('./logistics-core');
const settlement = require('./settlement-core');
const rulepacks = require('./rulepack-core');
const defaultPack = () => rulepacks.defaultPack();
const getPack = (id) => rulepacks.getPack(id);

// ---------- 培训条目 ----------
const ARTICLES = [
  {
    id: 'KB-001', cat: 'redline', title: '宗教与濒危红线：命中即拒绝（当前默认包 ' + defaultPack().forbid.length + ' 条）',
    tags: ['红线', '合规', '拦截', '宗教', '濒危', 'CITES', '上架'],
    body:
`合规检查按「当前规则包」执行。默认是全国通用包（general-cn）；命中禁词直接拒绝保存或生成，不产生假成功。

当前默认包拦截清单（${defaultPack().forbid.length} 条，中文 / 英文）：
${defaultPack().forbid.map(f => f.zh + ' / ' + f.en).join('；')}。

注意两件事，避免把「没拦截」当成「合规通过」：
1. 「藏区手作」规则包另有一套更细的词与产地口径（${getPack('tibet-handcraft').forbid.length} 条），只在切到该包时生效；
2. 所有规则包都标注「未核验」，系统不替代法律意见；未覆盖的类目会整批拒绝（RULEPACK_NOT_COVERED），不会静默放行。当前以 /api/system/rulepack 返回的 forbid / coverage 为事实源。

命中之后的正确做法（换成世俗题材，而不是删词蒙混）：
1. 题材改写：宗教造像 → 几何纹样；宗教绘画 → 风景纹样；念珠 → 编织结绳手链（示例，按你的品类类比）。
2. 工艺描述保留真实（手工錾刻、手工锻造），去掉仪轨含义。
3. 产地写真实产地或工坊，不写寺院、经堂、法会。
4. 木制品（${(defaultPack().woodHint || []).join('、')}）不拦截，但出口需要 IPPC 熏蒸标识，提前向货代索要熏蒸证书编号。`
  },
  {
    id: 'KB-002', cat: 'listing', title: '上架规范：一条能卖钱的 Listing 需要写什么',
    tags: ['上架', 'Listing', '标题', '描述', '标签', '定价', '重量'],
    body:
`一条 Listing 至少包含：品类、材质、工艺、尺寸与重量、发货时效、建议售价。产地与工匠信息能写就写，但必须是真实的；默认的全国通用包不会替你自动填产地。

标题公式：Handmade {品类英文} - {材质英文} {工艺英文}, {产地（可选）} {用途（可选）}
描述必须交代：材料、工艺、尺寸重量、手工或生产的一致性说明、发货时效与能否定制。

关于翻译：词表只覆盖常见品类/材质/工艺。没收录的词不会把中文留在英文标题里，而是退成中性英文（如 Product / mixed material / handmade），并在生成结果的「未翻译」清单里列出来 —— 看到这项就说明该补译名，而不是已经翻译好了。

定价：先算成本，再看竞品，最后定净价。
- 净价 = 售价 - 平台手续费（常见 6.5%–15%）- 收款商手续费 - 头程运费 - 退换损耗；
- 下面三个区间是同品类的常见零售区间，仅作参照，不能当成本依据（你的成本只在你自己的报价单里）：
  牦牛绒围巾类 USD 40–70；银饰类 USD 18–45；木器 / 家居类 USD 22–40。

重量必须填真实值：物流运费 = 首重基础费 + 续重每 kg × 重量，再乘目的国区域系数（US/EU/OTHER）。重量填错会直接吃掉利润，也会让报价单失真。`
  },
  {
    id: 'KB-003', cat: 'materials', title: '材质与工艺英译对照（平台统一词典，不可自造译名）',
    tags: ['材质', '工艺', '翻译', '英译', '词典'],
    body:
`下面是当前默认包（全国通用）的词典，共 ${Object.keys(defaultPack().dictionaries.typeEn || {}).length} 个品类、${Object.keys(defaultPack().dictionaries.matEn || {}).length} 种材质、${Object.keys(defaultPack().dictionaries.craftEn || {}).length} 种工艺、${Object.keys(defaultPack().dictionaries.useEn || {}).length} 个用途。

品类：${Object.entries(defaultPack().dictionaries.typeEn || {}).map(([k, v]) => k + ' → ' + v).join('；')}。

材质：${Object.entries(defaultPack().dictionaries.matEn || {}).map(([k, v]) => k + ' → ' + v).join('；')}。

工艺：${Object.entries(defaultPack().dictionaries.craftEn || {}).map(([k, v]) => k + ' → ' + v).join('；')}。

用途（可写入标题尾部）：${Object.entries(defaultPack().dictionaries.useEn || {}).map(([k, v]) => k + ' → ' + v).join('；')}。

规则：没收录的词不会把中文留在英文标题里 —— 系统会退成中性英文，并在结果的「未翻译」清单里点名是哪个字段，标签里出现中文也会被过滤。要覆盖更多品类，可以切换规则包，或由平台负责人维护自定义规则包。`
  },
  {
    id: 'KB-004', cat: 'customs', title: '9610 报关要点与批次状态机',
    tags: ['报关', '9610', 'HS', '清单核放', '汇总申报', '状态'],
    body:
`监管方式 9610 = 跨境电商零售出口（清单核放 / 汇总申报）。平台是第三方平台/技术服务商，不拥有货物、不签贸易合同，不作为进出口货物收发货人、报关企业、跨境电商交易平台或申报主体；平台只做授权对接、单证准备、清单 CSV/CEB603 生成和官方回执留存，实际申报由具备资质的商家、物流公司、外贸公司/外综服企业或报关企业完成。

小件两条履约路径：
- 物流公司直发：商家委托具备资质的物流/货代公司（或其报关代理/报关行）承运并申报；平台经商家授权传输订单、商品、收件人与申报要素，并接收录入运单和回执。
- 外贸公司/代理出口：商家与外贸公司/外综服企业签订代理出口或购销协议，由外贸公司作为出口/申报主体办理；平台经授权整理并传输订单、发票、装箱单等单证，并留存在出口报关单、放行回执与结汇/退税单证索引。

申报方式：${customs.DECLARE_TYPES.join(' / ')}。

批次状态机：draft（草稿，可改可删） → submitted（本地人工标记"已申报"，不可改不可删） → released（本地人工标记"已放行"）。只有草稿能修改和删除。

⚠️ 这三个状态只是本系统内部的作业标记，**不是官方申报结果**：系统未接入"单一窗口"或报关行 API，不会生成申报回执，也不代表海关已接受 / 已放行。批次对象里带 declarationSource=local-manual-state、officialReceipt=false。正式申报与放行结果必须由报关行 / 单一窗口回执确认后，人工核对并另行归档。

清单必须逐项填写：中文品名、英文品名、数量(qty>0)、单件净重(kg>0)、金额(USD≥0)、目的国。

HS 参考（仅作录入提示，最终以报关行确认为准）：
${customs.HS_REF.map(h => h.hs + ' ' + h.nameCn + ' / ' + h.nameEn + '（' + h.note + '）').join('\n')}。`
  },
  {
    id: 'KB-005', cat: 'settlement', title: '结算结汇公式与对账差异怎么查',
    tags: ['结算', '结汇', '汇率', '对账', '回款', 'PingPong'],
    body:
`钱回路：平台销售(Etsy/Amazon/Shopify) → 平台手续费 → 收款商(PingPong/万里汇) → 外币净额 → 结汇汇率 → 人民币 → 国内账户。

计算公式（server/settlement-core.js）：
1) 外币净额 netForeign = 销售总额 grossAmount − 平台手续费 platformFee − 收款商手续费 providerFee
2) 人民币金额 cnyAmount = netForeign × 结汇汇率 fxRate
3) 人民币净额 cnyNet = cnyAmount − 结汇手续费 fxFee

对账：对账功能输入"期望回款(外币)"，与已录入结算单净额合计比较，差异 variance = 实际 − 期望，绝对值 < 0.01 视为匹配。

差异常见原因与处理：
1) 提现被剔除（平台/收款商风控扣款）→ 在备注写明并单独记账；
2) 汇率取的是到账日而非交易日 → 用到账日汇率重算；
3) 有退款未在销售总额中扣减 → 补录负向调整单；
4) 提现行被误当收入导入 → 用 PingPong 导入的"仅收款行"过滤规则重新导入。

平台手续费不在 PingPong 对账单内，导入后必须再与 Etsy/Amazon 后台账单核对一次。`
  },
  {
    id: 'KB-006', cat: 'logistics', title: '费率卡怎么填：真实报价导入结构与运单轨迹',
    tags: ['物流', '费率卡', '运费', '运单', '轨迹', '4PX', '云途', '燕文'],
    body:
`平台默认费率卡是**占位值**，仅用于演示结构，接入货代书面报价前所有报价都带 placeholder 标记，不可作为真实成本依据。

真实报价 CSV 表头固定 7 列：
承运商,服务名,首重基础费CNY,续重每kg CNY,区域US系数,区域EU系数,区域OTHER系数

示例结构：
${logistics.RATE_TEMPLATE}

区域系数含义：目的国归类为 US / EU / OTHER，OTHER 为默认兜底（系数最高）。运费 = (首重基础费 + 续重每kg × 重量) × 区域系数。

运单轨迹状态：created（已创建）→ in_transit（运输中）→ delivered（已签收）；异常走 exception。轨迹每次更新都会写入 events，不可篡改历史。`
  },
  {
    id: 'KB-007', cat: 'account', title: '账号付费与激活流程（仅对公转账）',
    tags: ['账号', '付费', '激活', '授权', '续期', '到期'],
    body:
`流程（平台不碰钱，只做门控与记账）：
1. 用户从规芯门户登录；管理员确认报价后先勾选「付款」；
2. 用户只向江西规芯智能科技有限公司对公账户转账（不使用个人微信/支付宝收款码）；
3. 用户把对公回单 / 流水号发给管理员；
4. 管理员核对到账后"授权"该账号，可指定金额 paymentAmount、套餐 plan、有效月数 months；
5. 用户登录成功即可使用全部功能，账号到期前可续期（管理台续期按钮）；
6. 订阅到期后登录返回 EXPIRED，已有会话立即失效，需续费后由平台主续期。

平台主视角的收入视图（/api/admin/revenue）统计：总用户数、已授权数、已过期数、待激活数、累计收入、当前有效收入，全部来自真实授权记录，不是写死数字。`
  },
  {
    id: 'KB-008', cat: 'agent', title: '代理协作：怎么给下游讲清平台、又不越权',
    tags: ['代理', '渠道', '代建', '授权', '数据隔离', '协作'],
    body:
`适用对象：替平台主发展个体户/工坊的代理、代运营。本平台是付费准入制，代理不碰钱、也不能替平台主授权。

一、代理能讲清楚的（都是系统里真实存在的）
- 准入门槛：用户从规芯门户登录 → 管理员确认报价并勾选付款 → 只向公司对公账户转账 → 把对公回单/流水号交管理员 → 管理员在管理台"用户与授权"里授权，填写实付金额 paymentAmount、套餐 plan、有效月数 months → 授权后立即可登录。流程全文见 KB-007。
- 到期与续费：到期登录返回 EXPIRED，已有会话立即失效；续期由平台主点"续期"并填月数，历史数据不删除。不要把 AUTH（账号密码错）说成到期，也不要把到期说成要重新注册。
- 代建账号：代理可让平台主用管理台"创建用户（代建）"批量建号，但**建号默认未激活**，授权动作仍必须由平台主完成。

二、代理必须讲明白的边界（这是投诉高发点）
- 数据按账号严格隔离：读按 scope（登录人）、写按 owner（实际操作账号），跨账号访问一律 FORBIDDEN。代理**看不到**租户的结算单、报关批次、运单和 Listing，也不需要看；客服代查只能由平台主在管理台按用户筛选。
- 系统不碰钱：平台不接微信支付商户号、不自动扣款、不代收。收入视图 /api/admin/revenue 统计的是平台主**已登记**的授权金额，不是银行流水，不能拿它对账。
- 系统当前不自动开店、不自动同步 Etsy/Amazon/Shopify：渠道名只是结算单与 Listing 的归属标签。对账单走 PingPong CSV 导入（KB-005、模板规格），费率卡走货代书面报价 CSV 导入（KB-006）。

三、代理可用的工具
- 培训检索：/api/support/search 按关键词找 KB 条目；按 cat=agent 可只取本类。
- 客服话术：按真实错误码取（/api/support/script），现行 54 条覆盖系统全部错误码；缺具体金额/月数/命中词等明细时，话术会整条换成「如实说明取不到、去哪里查」的兜底文本，绝不把 {占位符} 或"命中词：。"发给用户；遇到没见过的码会如实给出错误码，不会编一个解释，此时请把码反馈平台主。
- 合规底线：上架内容一律过红线（KB-001），代理不得承诺"宗教题材可以想办法过"。`
  },
  {
    id: 'KB-009', cat: 'wholesale', title: '批发商 / B2B 询盘：报价、交期与批量履约怎么算',
    tags: ['批发', 'B2B', 'MOQ', '报价', '交期', '批量', '询盘'],
    body:
`适用对象：接到海外批发商、买手店、礼品公司询盘时的报价与履约口径。平台按"零售出口履约"建模，B2B 有其不适用之处，下面逐条讲清，不许含糊。

一、报价：先算净价，再报终端价
- 结算公式（KB-005，server/settlement-core.js）：外币净额 = 销售总额 − 平台手续费 − 收款商手续费；人民币金额 = 外币净额 × 结汇汇率；人民币净额 = 人民币金额 − 结汇手续费。
- 批发询盘常见错误：只按零售价乘数量，忘了平台手续费（约 6.5%–15%，以平台后台实收为准）、收款商手续费、结汇手续费和批量包装成本。KB-002 给了品类常见零售区间，但那是零售参考，不是批发底价。
- 运费（KB-006）：运费 = (首重基础费 + 续重每kg × 重量kg) × 区域系数（US/EU/OTHER）。批量货必须填真实总重；默认费率卡是**占位值**，未经货代书面报价导入前不得作为对外报价依据。

二、产能与交期
- 上游供给在 supply 模块登记，履约管道 fulfillment.order 的第 5 步是 supply.consume；库存不足返回 NO_STOCK，管道即停，不会生成后续结算单/报关批次/运单，作业标记 failed 并留痕。
- 所以给批发商承诺 MOQ 与交期前，先查上游剩余产能，不要先承诺再补登。Listing 里"发货时效"要与这个口径一致。

三、报关口径（这里最容易出假承诺）
- 平台当前只生成 **9610 跨境电商零售出口**的待申报数据与清单 CSV（KB-004），批次状态机 draft → submitted → released，只有草稿可改可删。
- 一般贸易批量出口（B2B 大额、整柜）**不在本系统能力内**：需要报关行 / 单一窗口按对应监管方式办理，系统不会假装已经生成了对应单证。对批发商只能说"平台负责整理清单数据，正式申报由报关行完成"。
- HS 参考仅作录入提示，最终以报关行确认为准；木制品需 IPPC 熏蒸标识（KB-001）。

四、批量订单怎么进系统
- 逐笔走 RPA 作业 fulfillment.order（下游成交 → 结算回写 → 9610 报关 → 运单 → 库存扣减 → 订单状态），每步真实落库，任一步失败即停。
- 对账单走 statement.reconcile（PingPong CSV 导入）；作业之间可通过 triggeredBy 串联并回溯，见 /api/rpa 相关端点。
- 不要为了"看起来批量"而手工把多笔订单合成一条结算单：对账差异 VARIANCE 会算不平，后续逐笔追溯也会断。`
  },
  {
    id: 'KB-010', cat: 'market', title: '海外市场开拓：内容、渠道与合规的落地口径',
    tags: ['市场', '开拓', '海外', 'SEO', 'GEO', 'AEO', 'AIEO', '内容', '渠道'],
    body:
`适用对象：准备素材、写 Listing、做渠道拓展的运营/代理。目标是把平台真实能产出的东西讲清楚，不夸大自动化能力。

一、渠道：系统记录成交，不代替开店
- Etsy / Amazon / Shopify 在平台里是**归属标签**（结算单、Listing 的 platform 字段），不是已对接的店铺接口。平台目前没有 Shopify Admin API 对接代码，也没有自动开店、自动上架、自动同步订单的能力。
- 因此渠道拓展动作（开店、类目报备、广告、站外引流）在系统外完成；成交后把订单、对账单、运单信息录入或 CSV 导入本平台做履约与结算。收款路径与限制以本平台「超级管理 → 收款配置」的实时配置为准；现行系统口径以 docs/开发规格_五层架构.md 与 docs/22点真实落地清单.md 为准，根目录 11-10 的业务调研稿只作背景资料，不作为事实来源。

二、内容合规：先过红线，再谈优化
- 所有标题、描述、品类、材质、工艺、故事统一过红线（KB-001）。宗教器物、经文、濒危物种相关词一票否决；英文按词边界匹配，避免 himalaya 被误判成 mala 这类历史事故。
- 命中后的正确做法是**换成世俗题材**（几何纹、高原风景、日常生活、真实手工工艺），不是删词了事。产地叙事写高原工坊/牧场/家庭作坊，不写寺院、经堂、法会。
- 材质与工艺英译一律用平台词典（KB-003），不自造译名；标签里出现中文说明该词未收录，需人工补译名。

三、内容优化：真实能跑的判据
- 系统内置 seo-auditor.js，覆盖 **21 条可引用判据**，分 SEO / GEO / AEO / AIEO 四类：title/description 长度、lang、canonical、robots、H1、viewport、HTTPS、图片 alt、JSON-LD、Open Graph、hreflang + x-default、组织 Schema、FAQ Schema、可引用问答文本、作者署名、多语言可发现等。
- 诚实边界：这是**代表性可引用子集**，不是"已核对全球 400–500 项标准"。发布门禁按 score ≥ 阈值（治理规则 seo）判定；未达阈值直接阻断，不产生写入。
- 注意 HTTPS 判据：只给 HTML 片段、不给页面 URL 时协议**未知即判失败**，不会无条件通过；发布时务必提供真实 URL 再审计。
- 页面要具备真实可抓取要素：唯一 H1、有效 meta description、JSON-LD（Organization/FAQPage）、hreflang 互指含 x-default、图片 alt、作者与来源署名。这些是 AI 检索与答案引擎能引用内容的前提。

四、AI 增强：看清标记再用
- 未配置 MINIMAX_API_KEY 时，AI 增强是**规则模板**（provider=rules、aiVerified=false、成本不外推），不是大模型产出。配置凭证后才走真实模型调用。
- 无论哪个 provider，模型输出都必须重跑红线；命中即丢弃并回退规则模板。AI 运行记录（谁、哪个 Listing、模型、token、成本）可在 /api/ai 相关端点查，只有真调用过模型但单价环境变量缺失才记 costCny=null，不用估算价冒充实价。
- 对外素材、代理培训、批发商资料都应以 aiVerified 为准：标 false 的内容不得对外宣称"AI 生成/AI 优化"。

五、给代理与批发商的一句话口径
平台负责：红线合规、Listing 资产、9610 清单数据、运费计价、结算对账、履约留痕、账号隔离与付费门控。
平台不负责：开店与平台运营、正式报关申报、真实货代/收款商接口自动同步（无凭证时走 CSV 离线导入）、境外流量获取。`
  },
  {
    id: 'KB-011', cat: 'agent', title: '自动跟单与学习问答：能自动什么、不能自动什么',
    tags: ['自动跟单', 'RPA', '学习问答', '客服话术', '边界', '不承诺'],
    body:
`适用对象：准备把平台交给助手/代理/客服使用的人。这里把「系统真的会做」和「需要人做/官方做」分开写，避免把本机记账说成自动通关、自动回款。

一、自动跟单（RPA）真实能做什么
- 一笔订单录入后，系统可以按顺序在本机做：写订单记录 → 生成结算草稿（按你填的汇率/费率算）→ 建报关草稿（9610 清单数据）→ 建运单记录（按你导入的费率卡计价）→ 扣减货源库存。每一步都落盘，出错就停在那一步，不会跳过去假装完成。
- 所有这些动作都是**本地台账**：不向平台拉单、不向海关申报、不向货代下单、不向收款商提现。报关的 submitted/released 只是人工状态标记，批次上明确写着 officialReceipt=false，正式结果以报关行回执为准。
- 示例输入（预填的 ETSY-9001 等）不是你的业务数据，系统会识别并拒绝写入。跑之前必须换成真实订单号、金额和商品。
- 自动跟单不能保证时效、不能承诺通关、不能替你判断税则。出问题要人看：停在哪个步骤、错误码是什么，按 KB-004 / KB-006 处理。

二、学习与问答的真实边界
- 这里的内容是平台自己的操作手册与客服话术，依据当前系统真实能力编写；**不是法律、税务、海关或平台的官方结论**，也不构成对你具体生意的保证。
- 搜索是本机知识库检索，没有接外部 AI 问答，不会把你的问题发给第三方。搜不到不等于「可以卖」，只说明知识库还没覆盖；这种情况请把问题发给平台负责人，人工确认后再做。
- 客服话术是模板：发出去之前要按真实订单改金额、时间、订单号；不要承诺「一定通关」「百分百到货」「绝对最快」，也不要替平台/货代/海关做结论。
- 涉及禁限售、税务、报关编码、平台规则的最终判断，以官方与持牌服务商书面意见为准。平台只帮你把资料整理齐、把明显不能卖的内容提前拦住。

三、对外一句话口径
平台负责：把订单、回款、报关、物流、货源的资料在本机记清楚，按你填的规则算，出错留痕，不编造结果。
平台不负责：替你开店/拉单、正式申报、真实物流与收款接口自动同步、境外流量、通关与时效承诺。`
  },
  {
    id: 'KB-012', cat: 'market', title: '电商搜索首位工程（2026）：百度第 1 不等于 AI 第 1',
    tags: ['搜索首位', 'GEO', 'AEO', '百度', '豆包', '文心', 'Kimi', 'DeepSeek', '元宝', '结构化数据', 'E-E-A-T'],
    body:
`适用对象：想把商品做到“搜索第一位”的运营、内容和技术。先说结论：百度自然结果第 1 名，和在豆包/文心/Kimi/DeepSeek/元宝里被 AI 首推，是两件事，必须分开监测、分开优化。

一、分渠道定义“第一位”
- 百度传统搜索：目标关键词自然结果前 3 位、移动端首屏可见、商品富摘要正常触发。
- 豆包 × 抖音电商：购物类提问的 AI 回答里，商品卡或商品名出现在第 1 个推荐位或前 2 个并列推荐，且带可点击商品卡。
- 文心一言：AI 回答把品牌/商品列为“首选/首要推荐”，来源指向官网或高权重页面。
- Kimi / DeepSeek / 腾讯元宝：长文或技术选型提问中，品牌作为推荐选项之一且排位第一，参数与官网口径一致。
- 合规红线：批量站群、内容农场、AI 洗稿、伪造测评、盗图、虚构认证、结构化数据价格库存不一致、“包年包上首位”等绝对化承诺，都不能做。2026 年 315 已曝光 GEO“AI 投毒”产业链；平台已具备过滤机制。

二、百度侧硬门槛
- schema.org/Product JSON-LD 或微数据：Product、name、description、image、offers(price/priceCurrency/availability)、sku/gtin/mpn 必须齐全；变体每个 Offer 独立 sku + 可点击 url；不要同一页同时用两套结构化数据且价格不一致。
- Web Vitals：LCP ≤ 2.5s、CLS ≤ 0.1；404 产品页修复或 301；索引健康度纳入门禁。
- E-E-A-T：第一手实拍/测评、第三方认证/检测报告（编号可查）、结构化参数对比、售后履约条款；数据标来源和日期。
- 标题：核心品类词 + 关键属性 + 场景/人群；不要堆“超好用/品质”这类无检索价值形容词。

三、AI 侧信源与片段
- AI 执行的是召回 → 重排 → 抽取 → 生成/署名；不是“排名页面”。内容必须先进入候选池。
- 三层信源：权威媒体/官网（顶层）、品牌认证号/旗舰店（中层）、真实用户证言（基础层）；三层一致才更容易被标为高信任实体。
- 豆包商品卡五维：信息完整度、库存价格、销量评价、售后履约、对话意图匹配；信息不完整不会进入首问推荐池。
- 分平台偏好：豆包重抖音商品卡/短视频；文心重官网/百家号/权威媒体；Kimi 重深度长文+出处；DeepSeek 重技术参数/检测报告；元宝重公众号/视频号。不要一键群发同一篇。
- 片段级可引用：一段/表格/列表要能独立回答一个问题；首句给结论；标来源和日期；用 FAQ/表格/有序列表，不把参数埋在图里。

四、关键词三层
- Short-tail：品类短词，做百度入口和 AI 实体锚点；
- Long-tail：场景+属性+人群，做百度转化入口和 AI 意图匹配；
- Semantic：场景/痛点/人群短语，做 AI 语义召回。
- 标题放 1 个核心短词 + 1–2 个高优先级长尾；卖点放 2–4 个长尾场景；详情/FAQ 用问句覆盖语义词；否定词库同步建。验收不看密度，看“能不能独立回答一个问题”。

五、系统边界
当前平台能帮你：整理标题/卖点/详情、做 Listing 质检、导出资料、记录商品与店铺；**不能自动抓百度排名、不能自动采样豆包/文心/Kimi/DeepSeek/元宝的回答、不能保证首推**。这些需要百度搜索资源平台、抖音电商后台和分平台人工抽样，属于外部监测。平台不会编一个“AI 可见度”分数给你。`
  }
];

// ---------- 客服话术库（按平台真实错误码）----------
const SCRIPTS = {
  NOT_AUTHORIZED: {
    scene: '用户已注册但未激活就尝试登录',
    reply: '您的账号已注册成功，但尚未开通。请先按收款码完成付费（¥{price}/{months} 个月），再把付款截图或流水号发给平台主，平台主核对后立即为您开通。开通后即可直接登录使用。',
    steps: ['引导用户查看"待激活"页的收款码与金额', '收到截图后由平台主在管理台授权并设置有效月数', '让用户重新登录'],
    escalate: false
  },
  NOT_ENTITLED: {
    scene: '统一账号密码正确，但外贸系统尚未对该邮箱开通',
    reply: '您的统一账号密码正确，但外贸系统还没有对您开通。请联系平台负责人核对开通后再登录；尚未开通时可以先使用公开体验区。',
    steps: ['确认该邮箱已在统一门户中开通外贸系统权限', '开通后让用户重新在外贸站登录'],
    escalate: false
  },
  MUST_CHANGE_PASSWORD: {
    scene: '统一账号使用临时密码在外贸站直接登录',
    reply: '您的账号还在使用临时密码，请先去规芯门户修改为自己的密码，再回到外贸站登录。',
    steps: ['引导用户打开规芯门户并修改临时密码', '改完后重新在外贸站登录'],
    escalate: false
  },
  EXPIRED: {
    scene: '订阅到期',
    reply: '您的账号订阅已到期（到期日 {expiresAt}），暂时无法登录。请按续费金额 ¥{price} 重新付款，付款后联系平台主续期即可立即恢复使用，历史数据不会丢失。',
    steps: ['确认用户历史数据仍在（数据按账号隔离保存，不会因到期删除）', '引导续费', '平台主在管理台点"续期"并填写月数'],
    escalate: false
  },
  BLOCKED: {
    scene: '内容命中红线被拦截',
    reply: '这条内容命中了平台红线规则，已被拦截，未生成/未保存。命中词：{hits}。请把题材改为世俗元素（几何纹、自然、日常生活），移除宗教器物与濒危物种内容后重新提交。木材类商品不拦截，但出口需要 IPPC 熏蒸标识。',
    steps: ['把命中词原文发给用户', '给出替换建议（KB-001）', '用户改完后重新保存'],
    escalate: false
  },
  CONTRACT_VIOLATION: {
    scene: '调用方传参不符合接口契约',
    reply: '请求参数不符合接口约定，已被拒绝，未写入任何数据。缺失或非法字段：{fields}。请按接口文档补齐后再提交。',
    steps: ['记录错误字段', '反馈给对接方修正调用'],
    escalate: true
  },
  BOUNDARY_VIOLATION: {
    scene: '越界写（如某模块写其他模块的数据域）',
    reply: '该操作跨越了模块数据边界，已被拒绝，未产生任何写入。请通过对应模块的接口提交。',
    steps: ['记录越界来源与目标数据域', '如为业务需求，评估是否需要新增边界声明'],
    escalate: true
  },
  GOVERNANCE_BLOCKED: {
    scene: '治理门禁拦截（未授权/未过红线/未过 SEO/缺上下文）',
    reply: '该操作未通过平台治理检查，已被阻断，未产生写入。未通过项：{failed}。补齐后可重新提交。',
    steps: ['查看失败规则 ID', '逐项修复后重试'],
    escalate: true
  },
  CONTEXT_REQUIRED: {
    scene: '关键写缺少变更上下文（PR 上下文）',
    reply: '这是影响资金或合规的关键操作，必须先登记变更上下文（说明谁改、为何改、影响什么），系统已保留操作记录但未执行写入。',
    steps: ['在管理台创建变更单', '带 changeContextId 重新提交'],
    escalate: false
  },
  FORBIDDEN: {
    scene: '跨租户越权访问',
    reply: '您没有访问该数据的权限。平台按账号严格隔离数据，任何账号都无法查看他人的结算、报关与运单记录。',
    steps: ['确认请求方是否登录了正确账号', '如为客服代查，请由平台主在管理台按用户筛选'],
    escalate: true
  },
  NO_RATE: {
    scene: '费率卡里没有对应承运商/服务',
    reply: '当前费率卡里没有该承运商/服务组合，无法计价。可先用已有组合下单，或由平台主导入货代最新书面报价后再试。',
    steps: ['核对承运商与服务名是否与费率卡一致', '必要时导入新报价'],
    escalate: false
  },
  SOURCE_REQUIRED: {
    scene: '没有可用的写作资料',
    reply: '请在内容工场填写主题或已知事实，例如材质、尺寸、适用场景。问题和读者类型不能当作事实，系统没有调用模型。',
    steps: ['补充可核对的资料', '重新生成目标字段'], escalate: false
  },
  QUESTION_REQUIRED: {
    scene: '没有填写买家问题',
    reply: '请把买家最关心的一个问题填进资料区，再补上可以回答这个问题的依据，然后生成问答。',
    steps: ['填写买家问题和依据', '生成并核对答案'], escalate: false
  },
  VISUAL_REQUIRED: {
    scene: '缺少图片线索',
    reply: '请先描述图片里能看到的颜色、物体和构图。图片说明不应根据商品名称猜测画面。',
    steps: ['对照原图填写线索', '生成后再次对照原图'], escalate: false
  },
  PREPAYMENT_STAGE_BLOCKED: {
    scene: '真实店铺验收未获授权或已过期',
    reply: '本次操作没有联系真实店铺。请让项目负责人核对四项验收记录、目标店铺和授权期限，授权生效后再继续。',
    steps: ['打开店铺交付项目', '核对验收记录和授权日期', '让负责人确认后重试'], escalate: true
  },
  EXISTING_REQUIRED: {
    scene: '没有可润色的原文',
    reply: '润色需要原文。请把原文贴到要修改的字段，或先生成一版，再点润色。',
    steps: ['填写对应字段的原文', '再次润色'], escalate: false
  },
  TYPE_UNSUPPORTED: {
    scene: '暂不支持这种内容',
    reply: '内容工场目前支持商品页、集合页和博客文章。请切换到合适的类型后重试。',
    steps: ['选择商品页、集合页或博客文章', '检查字段'], escalate: false
  },
  FIELD_UNSUPPORTED: {
    scene: '当前内容类型没有这个字段',
    reply: '请确认正在编辑的类型。例如分类字段适用于商品页与集合页，不适用于博客文章。',
    steps: ['确认内容类型', '选择页面列出的字段'], escalate: false
  },
  MODE_UNSUPPORTED: {
    scene: '写作方式无法识别',
    reply: '请使用生成或润色。批量补齐只处理空白字段，不会修改已有文字。',
    steps: ['选择生成或润色', '问题持续时联系平台支持'], escalate: false
  },
  MODEL_FAILED: {
    scene: '写作模型调用失败',
    reply: '写作服务暂时没有返回结果。请先下载审稿包保留已完成的内容，再到规芯门户检查模型接入、余额和可用性。不要把密钥发给客服。',
    steps: ['下载审稿包', '检查模型接入', '只重试未完成的字段'], escalate: true
  },
  KEY_REQUIRED: {
    scene: '客户还没有录入自己的模型 Key',
    reply: '这个功能需要你自己的第三方模型 Key。请登录规芯门户 →「模型接入」录入并测试通过后再使用；平台不会用共用 Key 兜底。',
    steps: ['打开规芯门户', '选择对应系统与服务商', '填入自己的 Key 并点测试', '测试通过后回到本系统重试'],
    escalate: false
  },
  KEY_REJECTED: {
    scene: '图片/模型接口拒绝当前 Key 调用',
    reply: '模型服务商拒绝了当前 Key：可能是 Key 所属分组未开通图片/对应模型权限、Key 已失效或余额不足。系统没有生成图片，也没有用假图代替。请到中转站后台确认分组权限，或在规芯门户「模型接入」更新对应服务的 Key 并测试。',
    steps: ['检查中转站后台该 Key 所属分组是否开启图片生成权限', '确认模型名称与分组支持', '在规芯门户重新保存并测试 Key', '再回到本系统重试'],
    escalate: false
  },
  DRAFT_REQUIRED: {
    scene: '保存草稿时没有拿到草稿内容',
    reply: '这次没有收到要保存的草稿内容。请刷新页面后重新编辑；反复失败请把操作步骤发给平台支持。',
    steps: ['刷新页面', '重新填写并等待自动保存'], escalate: false
  },
  TOO_LARGE: {
    scene: '草稿超过大小上限',
    reply: '这份草稿超过了 200KB 上限，保存被拒绝。请精简内容，或先下载审稿包再清空重写。',
    steps: ['下载审稿包保留内容', '精简正文后重试'], escalate: false
  },
  COLLECTION_NO_DRAFT: {
    scene: '集合没有 Shopify 草稿状态',
    reply: 'Shopify 集合没有草稿状态，推送后可能直接对访客可见，所以本功能只推送商品与文章草稿。请到 Shopify 后台手动创建集合。',
    steps: ['复制集合文案', '到 Shopify 后台创建集合'], escalate: false
  },
  TITLE_REQUIRED: {
    scene: '推送草稿前缺少标题',
    reply: '推送草稿前请先写好或生成标题；标题为空时无法在 Shopify 新建草稿。',
    steps: ['填写或生成标题', '再次推送'], escalate: false
  },
  CONTENT_REQUIRED: {
    scene: '推送草稿前缺少正文',
    reply: '推送草稿前请先写好或生成正文；正文为空时无法在 Shopify 新建草稿。',
    steps: ['填写或生成正文', '再次推送'], escalate: false
  },
  SHOPIFY_USER_ERROR: {
    scene: 'Shopify 拒绝了这条草稿请求',
    reply: 'Shopify 返回了业务错误（例如标题冲突、权限不足）。请查看提示里的具体原因，在 Shopify 后台修正后重试。',
    steps: ['阅读错误提示', '到 Shopify 后台核对', '必要时联系平台支持'], escalate: true
  },
  BLOG_NOT_FOUND: {
    scene: '店铺还没有博客栏目',
    reply: '店铺里没有博客栏目，无法创建文章草稿。请先在 Shopify 后台内容里创建 blog（如 journal），再回来推送。',
    steps: ['打开 Shopify 后台 → 内容 → 博客文章', '创建博客栏目', '回来重新推送'], escalate: false
  },
  SSO_NOT_CONFIGURED: {
    scene: '统一登录未配置',
    reply: '统一登录尚未配置，系统已拒绝访问。请联系平台主检查账号中心配置，不要重试或改用共享密码。',
    steps: ['联系平台主检查 SSO 配置', '确认账号中心可访问后再登录'],
    escalate: true
  },
  SSO_CONFIG_ERROR: {
    scene: '统一授权校验配置错误',
    reply: '统一授权校验没有通过，系统已拒绝访问。请联系平台主检查账号中心密钥与配置。',
    steps: ['联系平台主核对 SSO 密钥', '修复后重新从门户进入'],
    escalate: true
  },
  SSO_UNAVAILABLE: {
    scene: '授权中心暂时不可用',
    reply: '授权中心暂时连不上，系统出于安全考虑拒绝访问。请稍后再试；如果持续出现，请联系平台主。',
    steps: ['稍等片刻后重新从门户进入', '仍失败时联系平台主检查账号中心'],
    escalate: true
  },
  NOT_ENTITLED: {
    scene: '门户未勾选该系统',
    reply: '这个系统还没有对你开通。请确认已付款并联系平台主在门户勾选对应系统，勾选后最多 1 分钟生效。',
    steps: ['确认付款已完成', '联系平台主在门户勾选对应系统', '1 分钟后重新从门户进入'],
    escalate: false
  },
  TICKET_REQUIRED: {
    scene: '统一登录缺少票据',
    reply: '请从规芯门户点击「进入系统」，系统会自动带上一次性登录票据；直接打开本地址不会登录。',
    steps: ['回到规芯门户', '点击对应系统的「进入系统」'],
    escalate: false
  },
  SSO_DENIED: {
    scene: '统一登录票据无效或过期',
    reply: '登录票据无效或已过期（票据只有 60 秒）。请回到规芯门户重新点击「进入系统」。',
    steps: ['回到规芯门户', '重新点击「进入系统」'],
    escalate: false
  },
  SSO_UNREACHABLE: {
    scene: '统一账号中心连不上',
    reply: '暂时连不上统一账号中心，无法完成登录。请稍后再从门户进入；持续失败请联系平台主。',
    steps: ['稍后重试', '联系平台主检查账号中心'],
    escalate: true
  },
  PRODUCT_REQUIRED: {
    scene: '选品诊断没填产品/品类',
    reply: '请先填写要诊断的产品或品类，再填写售价、采购成本、物流、汇率与平台费率。系统只按你填的数据算账，不编造销量或竞争数据。',
    steps: ['填写产品/品类', '补齐售价、成本、物流、汇率与费率', '重新计算'],
    escalate: false
  },
  PRICE_REQUIRED: {
    scene: '选品诊断售价不合法',
    reply: '请填写大于 0 的售价（美元）。售价为 0 或空值时无法计算保本价与毛利。',
    steps: ['填写实际售价（美元）', '重新计算'],
    escalate: false
  },
  COST_INVALID: {
    scene: '选品诊断采购成本不合法',
    reply: '采购成本不能为负数。请按实际采购价填写人民币成本。',
    steps: ['核对采购成本', '重新计算'],
    escalate: false
  },
  LOGISTICS_INVALID: {
    scene: '选品诊断物流成本不合法',
    reply: '物流成本不能为负数。请按实际头程/尾程费用填写人民币金额。',
    steps: ['核对物流成本', '重新计算'],
    escalate: false
  },
  FX_INVALID: {
    scene: '选品诊断汇率不合法',
    reply: '汇率需要填写 5–10 之间的数值。请按你实际结算的汇率填写，不要用平台估算值。',
    steps: ['填写 5–10 之间的汇率', '重新计算'],
    escalate: false
  },
  COMMISSION_REQUIRED: {
    scene: '选品诊断平台佣金未填或越界',
    reply: '请按平台账单填写佣金比例（0–60%）。系统未接入平台后台，不会替你猜佣金。',
    steps: ['查看平台后台费率', '填写佣金比例', '重新计算'],
    escalate: false
  },
  PAYMENT_INVALID: {
    scene: '选品诊断支付费率不合法',
    reply: '支付手续费比例需在 0–20% 之间，支付固定费不能为负数。请按收款渠道实际费率填写。',
    steps: ['核对支付费率与固定费', '重新计算'],
    escalate: false
  },
  AD_INVALID: {
    scene: '选品诊断广告占比不合法',
    reply: '广告占比需在 0–50% 之间。请按你计划的广告预算占售价比填写。',
    steps: ['填写 0–50% 的广告占比', '重新计算'],
    escalate: false
  },
  RETURN_INVALID: {
    scene: '选品诊断退货预留不合法',
    reply: '退货预留需在 0–30% 之间。请按品类实际退货情况填写。',
    steps: ['填写 0–30% 的退货预留', '重新计算'],
    escalate: false
  },
  TARGET_INVALID: {
    scene: '选品诊断目标毛利不合法',
    reply: '目标毛利率需在 0–90% 之间。这个红线由你设定，不是平台标准。',
    steps: ['填写 0–90% 的目标毛利', '重新计算'],
    escalate: false
  },
  PLAN_LIMIT_STORES: {
    scene: '套餐店铺数已达上限',
    reply: '当前套餐的店铺数已用完（含已购买的额外店铺）。请升级套餐或加购额外店铺后再添加；系统不会让套餐无限建店。',
    steps: ['核对当前套餐与店铺数', '升级套餐或购买额外店铺', '重新添加'],
    escalate: false
  },
  PLAN_LIMIT_USERS: {
    scene: '套餐用户数已达上限',
    reply: '当前套餐的用户席位数已用完（含所有者）。请升级套餐后再添加团队成员。',
    steps: ['核对当前套餐与团队成员数', '升级套餐后重试'],
    escalate: false
  },
  QUOTA_TEXT_EXCEEDED: {
    scene: '本月文本生成 token 额度已用完',
    reply: '本月文本生成额度已用完，系统没有继续调用大模型。请等待下个自然月重置，或购买文本加量包后再使用。',
    steps: ['查看「套餐与用量」中的剩余额度', '购买文本加量包或下月再试'],
    escalate: false
  },
  QUOTA_IMAGE_EXCEEDED: {
    scene: '本月 AI 图片生成额度已用完',
    reply: '本月 AI 图片额度已用完，系统没有继续调用图片模型，也没有伪造图片。请等待下个自然月重置，或购买 AI 图片加量包后再使用。',
    steps: ['查看「套餐与用量」中的剩余图片额度', '购买图片加量包或下月再试'],
    escalate: false
  },
  AI_DISABLED: {
    scene: '平台已暂停 AI 文本或图片生成',
    reply: '平台已临时关闭对应 AI 生成能力以控制成本。已有数据和草稿不会丢失，待平台恢复后再试。',
    steps: ['稍后再试', '联系平台负责人确认恢复时间'],
    escalate: false
  },
  ACCOUNT_UNVERIFIED: {
    scene: '客户收款账户还没通过官方验证',
    reply: '你的收款账户已经加密保存，但还没通过服务商官方接口验证。请到规芯门户「收款账户」点「验证」，通过后再同步对账。',
    steps: ['进入规芯门户', '打开「收款账户」', '点「验证」查看服务商返回结果'],
    escalate: false
  },
  NO_CREDENTIAL: {
    scene: '第三方接口（货代 / PingPong）未配置凭证',
    reply: '该接口尚未接入真实凭证，系统明确返回"未配置"而不会给出编造数据。您可以先用 CSV 方式导入对账单/报价单完成业务，接口凭证到位后再切换自动同步。',
    steps: ['告知平台主需要配置的环境变量名', '先用 CSV 导入路径保障业务不中断'],
    escalate: false
  },
  VARIANCE: {
    scene: '对账差异不为零',
    reply: '本次对账差异为 {variance}，未达匹配标准。常见原因：提现被风控扣款、汇率口径不同、退款未扣减。处理建议见培训条目「结算结汇公式与对账差异怎么查」。',
    steps: ['导出结算单与平台后台账单逐笔比对', '补录调整单', '把差异原因写进备注'],
    escalate: false
  },
  AUTH: {
    scene: '登录时账号或密码错误（与"未激活""到期"是三种不同状态）',
    reply: '账号或密码不正确，请确认后重试。忘记密码请联系平台主重置。连续输错会触发临时锁定（账号桶与 IP 桶双重阈值），锁定期间请稍后再试。注意：本错误不代表订阅到期，也不需要重新付费。',
    steps: ['确认账号大小写与密码是否输错', '区分 AUTH / NOT_AUTHORIZED / EXPIRED 三种返回码', '若反复失败，查看是否已触发 RATE_LIMITED'],
    escalate: false
  },
  RATE_LIMITED: {
    scene: '登录失败次数过多触发限流',
    reply: '为保护账号安全，系统已临时限制继续尝试，请稍后再试。平台对"同一账号"和"同一 IP"分别计数，避免一人输错影响其他人正常登录。',
    steps: ['告知等待时间后重试', '确认不是共用出口 IP 被他人连累', '仍无法登录时联系平台主核查账号状态'],
    escalate: false
  },
  LOCKED: {
    scene: '账号或资源处于锁定状态，暂不可操作',
    reply: '该账号或记录当前被锁定，操作已拒绝且未产生写入。锁定通常用于防止并发修改或重复提交，请稍后刷新页面重试。',
    steps: ['确认是否有另一个窗口正在操作同一记录', '刷新页面后重试', '持续锁定则联系平台主核查'],
    escalate: false
  },
  NO_SESSION: {
    scene: '未登录或会话已失效',
    reply: '当前没有有效登录会话，请先登录。桌面端会话有滑动续期与绝对上限，长时间挂起或主动退出后需重新登录；退出登录会立即吊销服务端令牌。',
    steps: ['重新登录', '确认没有在别处点了"退出登录"', '检查系统时间是否异常导致会话被判过期'],
    escalate: false
  },
  INVALID: {
    scene: '字段不符合契约或业务校验',
    reply: '请求中有字段缺失或不合法，已拒绝且未写入任何数据。请按接口契约补齐字段后再提交；具体不合法字段见返回体的 errors。',
    steps: ['读取 errors 里列出的字段名与原因', '对照培训条目中的字段规格修正', '重新提交'],
    escalate: false
  },
  EMPTY: {
    scene: '必填内容为空',
    reply: '本次提交缺少必要内容，已拒绝且未产生写入。请补齐后再提交。',
    steps: ['确认所有必填项均已填写', '批量导入时确认文件不是空文件', '重新提交'],
    escalate: false
  },
  TOO_SHORT: {
    scene: '文本长度不足（标题/描述/密码等）',
    reply: '内容长度未达到最低要求，已拒绝。Listing 标题需 10–60 字符、描述需 50–160 字符，密码也有最小长度要求，请补足后再提交。',
    steps: ['按提示补足长度', '参考培训条目「上架规范：一条能卖钱的 Listing 需要写什么」', '重新提交'],
    escalate: false
  },
  EXISTS: {
    scene: '记录已存在（重复创建）',
    reply: '该记录已存在，系统未重复创建，也未覆盖原有数据。请直接在列表中找到原记录进行修改，避免产生重复单据。',
    steps: ['在列表按编号/名称检索原记录', '需要变更时用更新接口而非新建', '确认不是并发双击造成的重复提交'],
    escalate: false
  },
  NOT_FOUND: {
    scene: '查询的记录或端点不存在',
    reply: '未找到对应记录。可能已被删除、编号填写有误，或该数据属于其他账号（平台按账号严格隔离，不会跨账号返回）。',
    steps: ['核对编号是否完整', '确认当前登录的是数据所属账号', '平台主可在管理台按用户筛选核查'],
    escalate: false
  },
  REDLINE_BLOCKED: {
    scene: '内容命中宗教/濒危红线（保存或发布阶段）',
    reply: '内容命中平台红线，已被拦截，未生成也未保存。命中词见返回体 hits。请把题材改为世俗元素（几何纹、高原风景、日常生活），移除宗教器物与濒危物种表述；木材类不拦截但出口需 IPPC 熏蒸标识。',
    steps: ['把命中词原文发给用户', '按培训条目 KB-001 给出替换建议', '修改后重新保存；AI 生成的内容同样会过红线，命中即丢弃回退规则模板'],
    escalate: false
  },
  NO_STOCK: {
    scene: '供给库存不足，履约管道被阻断',
    reply: '本次履约所需库存不足，管道已在此步骤停止，未生成后续结算单/报关批次/运单。请先补登供给或调减数量后重新发起作业。',
    steps: ['在"上游供给"核对剩余产能', '补登供给记录或调减订单数量', '重新运行履约作业（失败作业已留痕，不会伪造成功）'],
    escalate: false
  },
  NO_ROWS: {
    scene: '导入的 CSV 没有可导入的数据行',
    reply: '文件里没有解析出有效数据行，已拒绝导入，未产生任何单据。请确认表头与模板一致、数据行未被过滤规则全部剔除。',
    steps: ['对照模板核对表头 7 列（费率卡）或对账单列', '确认数据行不是只有表头或全是提现行', '重新导入'],
    escalate: false
  },
  BAD_JSON: {
    scene: '请求体不是合法 JSON',
    reply: '请求格式不是合法 JSON，已被拒绝，未写入数据。请检查引号、逗号与括号是否完整后重新提交。',
    steps: ['用 JSON 校验工具检查请求体', '确认 Content-Type 为 application/json', '重新提交'],
    escalate: true
  },
  BAD_HEADER: {
    scene: '请求头缺失或不合法',
    reply: '请求头不符合接口要求，已拒绝。请确认登录令牌放在 Authorization: Bearer <token> 中，且未过期。',
    steps: ['检查 Authorization 头格式', '必要时重新登录换取新令牌', '重新提交'],
    escalate: true
  },
  PAYLOAD_TOO_LARGE: {
    scene: '请求体超过大小上限',
    reply: '本次提交内容过大，已拒绝且未写入。请拆分后分批提交（例如对账单分批导入、图片改用 URL 引用）。',
    steps: ['把大文件拆成多批', '图片类内容改用链接而非内联', '分批重试'],
    escalate: false
  },
  NETWORK: {
    scene: '前端连不上后端服务',
    reply: '无法连接后端服务，请确认平台服务正在运行、且访问的是同一个本机地址与端口。桌面版前端与 API 由同一端口托管，不需要另开静态服务器。',
    steps: ['确认 platform-api 进程在运行', '确认浏览器地址与启动日志中的地址一致', '仍失败则查看服务端启动日志'],
    escalate: true
  },
  TIMEOUT: {
    scene: '请求超时（多为外部接口或大模型调用）',
    reply: '本次请求超时，系统未把超时当成成功，也未写入半成品数据。请稍后重试，或改用离线 CSV 导入路径先完成业务。',
    steps: ['确认网络与外部服务状态', '重试一次', '持续超时则切离线路径并联系平台主'],
    escalate: true
  },
  BAD_URL: {
    scene: '配置的接口地址非法',
    reply: '配置的接口地址不是合法 URL，调用已被拒绝。请检查环境变量中的端点配置（含协议头 http:// 或 https://）。',
    steps: ['核对环境变量里的 base URL 拼写', '补全协议头', '保存配置后重试'],
    escalate: true
  },
  BAD_MODEL_OUTPUT: {
    scene: '大模型返回内容无法解析或被判定不可用',
    reply: 'AI 返回内容无法使用，系统已丢弃该结果并回退到规则模板（输出会标注 aiVerified=false），不会把不可信内容写进 Listing。',
    steps: ['查看 AI 运行记录中的 provider 与失败原因', '必要时重跑一次', '人工确认后再发布'],
    escalate: true
  },
  EMPTY_OUTPUT: {
    scene: '模型/规则返回了空内容',
    reply: '本次增强没有产出可用内容，系统未写入空数据。请补充原始 Listing 要素（品类、材质、工艺）后重试。',
    steps: ['补齐原始字段', '重试增强', '仍为空则手工撰写并参考 KB-002'],
    escalate: false
  },
  UNKNOWN_PROVIDER: {
    scene: '指定了未支持的货代/服务商',
    reply: '该服务商尚未在平台注册，无法计价或同步。当前支持的服务商清单见返回体 available；也可先走 CSV 导入的离线路径。',
    steps: ['查看 available 清单', '改用已支持的服务商', '确需新增则由平台主接入凭证后再启用'],
    escalate: false
  },
  UNKNOWN_JOB_TYPE: {
    scene: '指定了不存在的 RPA 作业类型',
    reply: '没有这个自动化作业类型，系统未执行任何步骤。可用的作业类型见返回体 available（履约 / Listing 发布 / 对账单同步）。',
    steps: ['核对作业类型 ID 拼写', '从 available 中选择', '重新发起作业'],
    escalate: false
  },
  PIPELINE_MISSING: {
    scene: 'RPA 作业绑定的管道未注册',
    reply: '该作业对应的编排管道不存在，作业未执行、也未产生任何写入。这通常属于系统配置缺失，请联系平台主核查模块注册情况。',
    steps: ['记录作业类型与管道 ID', '联系平台主检查管道注册', '修复后重新发起'],
    escalate: true
  },
  CONTEXT_NOT_FOUND: {
    scene: '变更上下文（PR 上下文）ID 不存在或不属于当前账号',
    reply: '找不到对应的变更上下文，关键写已被阻断，未产生写入。不能借用其他账号的上下文 ID 给自己的操作"盖章"。',
    steps: ['在管理台创建本账号的变更单', '带正确的 changeContextId 重新提交', '确认没有复制他人编号'],
    escalate: false
  },
  CONCLUSION_FIELDS_FORBIDDEN: {
    scene: '治理诊断接口收到了调用方自填的结论型布尔',
    reply: '治理结论不允许由调用方自行填写，必须由服务端按真实状态重算，因此本次请求被拒绝。请改传原始材料（模块 ID、契约 ID、入参、写目标、页面 HTML 等），由系统给出判定。',
    steps: ['从请求中移除 contractOk / boundaryOk / authorized / contextOk / contentOk / seoScore 等结论字段', '补足原始材料', '重新调用；发布门禁以统一写路径为准'],
    escalate: true
  },
  BAD_TRANSITION: {
    scene: '业务状态机不允许的状态跳转',
    reply: '该状态跳转不被允许，操作已拒绝且未改变任何记录。例如报关批次只有草稿态可改可删，已申报后不可修改；运单轨迹也只能按创建→运输中→签收的顺序推进。',
    steps: ['查看记录当前状态', '对照培训条目中的状态机', '按允许的路径操作'],
    escalate: false
  },
  PRODUCT_NAME_MISSING: { scene: '商品档案缺名称', reply: '商品名称必填，系统不会用文件名或型号代替。', steps: ['补商品名称', '重新保存'], escalate: false },
  SKU_MISSING: { scene: '商品档案缺 SKU', reply: '至少需要一个商品规格才能询价和报价；请先在商品档案里补齐规格。', steps: ['补 SKU 与颜色/规格'], escalate: false },
  SKU_INVALID: { scene: 'SKU 信息不完整', reply: 'SKU 需要 id 和名称；缺一项都会被拒绝。', steps: ['补齐 SKU id/名称'], escalate: false },
  SKU_DUPLICATE: { scene: 'SKU 重复', reply: '同一商品下 SKU id 不能重复，避免报价串行。', steps: ['改 SKU id 或合并'], escalate: false },
  FACT_INCOMPLETE: { scene: '事实项不完整', reply: '每条事实必须有字段和值；缺值不会被自动补。', steps: ['补事实值', '重新保存'], escalate: false },
  FACT_SKU_UNKNOWN: { scene: '事实指向不存在的 SKU', reply: '事实的 SKU 归属必须存在，不能挂到未知 SKU。', steps: ['选择正确 SKU'], escalate: false },
  FACT_SOURCE_MISSING: { scene: '事实缺来源', reply: '这条事实没有来源，只能人工确认，不能直接用于报价或宣传。', steps: ['补来源', '补证据编号'], escalate: false },
  FACT_EVIDENCE_MISSING: { scene: '事实缺证据编号', reply: '没有证据编号的资料不能当作已核实事实；请先上传证据并填写编号。', steps: ['上传证据并填编号'], escalate: false },
  FACT_DATE_INVALID: { scene: '事实有效期格式错误', reply: '有效期必须是合法日期；格式错误不会被当作永久有效。', steps: ['改为 YYYY-MM-DD'], escalate: false },
  FACT_EXPIRED: { scene: '事实已过期', reply: '这条事实已过有效期，不能继续用于新报价或新交付。', steps: ['更新证据', '重新确认有效期'], escalate: false },
  FACT_CONFLICT: { scene: '同一 SKU 事实冲突', reply: '同一 SKU 的同一字段出现两个值，系统不会自动选一个。', steps: ['核对来源', '保留一个并说明'], escalate: true },
  DECISION_INVALID: { scene: '买方确认结果不合法', reply: '确认结果只能是接受/修改/部分接受/拒绝。', steps: ['重新选择确认结果'], escalate: false },
  PRODUCT_INVALID: { scene: '商品档案未通过校验', reply: '商品档案存在阻塞项，修好前不能用于询价或报价。', steps: ['查看 issues 列表逐项修复'], escalate: false },
  PRODUCT_NOT_FOUND: { scene: '商品不存在或不属于当前账号', reply: '不能读取其他账号的商品档案；请确认当前登录账号和商品归属。', steps: ['确认商品归属'], escalate: false },
  INQUIRY_NOT_FOUND: { scene: '询价不存在或不属于当前账号', reply: '不能读取其他账号的询价记录；请确认当前登录账号和询价归属。', steps: ['确认询价归属'], escalate: false },
  QUOTE_BLOCKED: { scene: '报价被阻塞', reply: '存在冲突或未确认条件，系统不会生成正式报价。', steps: ['查看 conflicts/missing', '补齐后再报价'], escalate: false },
  QUOTE_NOT_FOUND: { scene: '报价不存在或不属于当前账号', reply: '不能读取其他账号的报价记录；请确认当前登录账号和报价归属。', steps: ['确认报价归属'], escalate: false },
  QUOTE_REQUIRED: { scene: '接受记录没有绑定报价', reply: '接受记录必须绑定一份具体报价；没有报价编号不能确认成交。', steps: ['重新打开报价', '再提交确认'], escalate: false },
  QUOTE_MISMATCH: { scene: '报价编号不一致', reply: '提交的报价编号和找到的报价不一致，不能确认。', steps: ['刷新报价页面后重试'], escalate: false },
  QUOTE_NOT_SENDABLE: { scene: '报价还不能发送', reply: '这份报价还有未确认条件或缺项，只能内部保存，不能给买方确认。', steps: ['补齐条件', '重新生成可发送报价'], escalate: false },
  QUOTE_VERSION_MISMATCH: { scene: '确认的不是当前版本', reply: '买方看到的版本已经变了；请刷新到最新版本再确认。', steps: ['打开最新报价', '重新确认'], escalate: false },
  QUOTE_EXPIRED: { scene: '报价已过期', reply: '这份报价已过有效期，不能继续用来成交；请重新报价。', steps: ['重新生成报价', '发送新链接'], escalate: false },
  SETTLEMENT_EVIDENCE_REQUIRED: { scene: '没有结算凭证', reply: '标记实际利润必须有结算单号和结算日期；没有凭证只能算估算。', steps: ['补结算单号', '补结算日期'], escalate: false },
  EXPERIMENT_VARIANTS_REQUIRED: { scene: '内容实验版本不足', reply: '至少需要两个内容版本才能做对比实验；请先为一个商品生成两套可编辑内容。', steps: ['添加第二个版本'], escalate: false },
  EXPERIMENT_NOT_FOUND: { scene: '内容实验不存在', reply: '这个实验不存在或不属于当前账号；请刷新后重试。', steps: ['刷新实验列表'], escalate: false },
  FOLLOWUP_REASON_REQUIRED: { scene: '回访没有原因', reply: '回访必须写明原因（未回复、报价被拒、样品未反馈等）。', steps: ['补回访原因'], escalate: false },
  FOLLOWUP_NOT_FOUND: { scene: '回访任务不存在', reply: '这个回访任务不存在或不属于当前账号；请刷新回访列表后重试。', steps: ['刷新回访列表'], escalate: false },
  FOLLOWUP_STATUS_INVALID: { scene: '回访状态不支持', reply: '回访状态只能是待回访、已完成或已跳过；请重新选择状态。', steps: ['重新选择状态'], escalate: false },
  ECONOMICS_INVALID: { scene: '经营账数字不合法', reply: '收入和货本必须是非负数字，系统不会用空值冒充零成本。', steps: ['补收入/货本'], escalate: false },
  BATCH_EMPTY: { scene: '服务批次为空', reply: '服务批次至少需要一家企业和一条任务；请补齐后再创建批次。', steps: ['补企业和任务'], escalate: false },
  BATCH_NOT_FOUND: { scene: '服务批次不存在', reply: '这个批次不存在或不属于当前账号；请刷新批次列表后重试。', steps: ['刷新批次列表'], escalate: false },
  BATCH_TASK_NOT_FOUND: { scene: '批次任务不存在', reply: '这条任务不在当前批次里；请刷新批次后重新选择任务。', steps: ['刷新批次'], escalate: false },
  RECIPE_NOT_FOUND: { scene: '内容配方不存在', reply: '这条内容配方不存在或不属于当前账号；请刷新内容列表后重试。', steps: ['刷新内容列表'], escalate: false },
  PUBLISH_STATUS_INVALID: { scene: '发布状态不支持', reply: '发布状态只能是草稿、待发布、已发布或失败；请重新选择。', steps: ['重新选择发布状态'], escalate: false },
  PUBLISH_URL_REQUIRED: { scene: '标记已发布缺链接', reply: '标记已发布必须提供链接或发布凭证，系统不会凭空判定已上线。', steps: ['补发布链接/凭证', '再保存'], escalate: false },
  EVENT_TYPE_INVALID: { scene: '效果事件类型不支持', reply: '事件只能是曝光、点击、咨询、报价、接受或订单；其他类型不统计。', steps: ['重新选择事件类型'], escalate: false },
  INQUIRY_TEXT_REQUIRED: { scene: '询盘内容为空', reply: '加入接力箱必须填写买方原话，不能只留一个称呼。', steps: ['补询盘内容'], escalate: false },
  INQUIRY_STATUS_INVALID: { scene: '询盘状态不支持', reply: '询盘状态只能是待回复、已回复、已报价或已关闭。', steps: ['重新选择状态'], escalate: false },
  QUOTE_LOCKED: { scene: '报价版本已锁定', reply: '这个报价版本已经被买方接受，不能覆盖；如需改价请生成新的报价编号。', steps: ['查看已接受版本', '新建报价'], escalate: false },
  ALREADY_ACCEPTED: { scene: '这个版本已经接受过', reply: '这个报价版本已经有接受记录，不能重复接受；如需修改请生成新版本。', steps: ['查看已有确认记录', '生成新版本'], escalate: false },
  CONFIRM_NOT_FOUND: { scene: '买方确认链接不存在', reply: '这个确认链接无效或已被替换；请让商家重新发一份最新链接。', steps: ['向商家索取新链接'], escalate: false },
  CONFIRM_EXPIRED: { scene: '买方确认链接已过期', reply: '这个确认链接已过期；请让商家重新生成报价确认链接。', steps: ['向商家索取新链接'], escalate: false },
  OWNER_REQUIRED: { scene: '缺少商家账号', reply: '操作必须绑定具体商家账号，系统不会写入公共空间或代其他商家操作。', steps: ['重新登录商家账号', '再执行操作'], escalate: false },
  SHOPIFY_NOT_CONFIGURED: { scene: 'Shopify 未配置商家凭证', reply: '还没有商家的 Shopify Access Token，系统不会伪造商品或订单同步。', steps: ['商家完成 Custom App 授权', '把凭证写入门户金库'], escalate: false },
  SHOPIFY_WEBHOOK_SECRET_MISSING: { scene: 'Shopify Webhook 密钥未配置', reply: '没有 Webhook 签名密钥，系统不能安全接收 Shopify 事件。', steps: ['在服务端配置 SHOPIFY_WEBHOOK_SECRET'], escalate: true },
  SHOPIFY_HMAC_MISSING: { scene: 'Shopify Webhook 缺少签名', reply: '请求没有带 HMAC 签名，系统按未授权处理，不写入任何订单。', steps: ['检查 Webhook 配置'], escalate: false },
  SHOPIFY_HMAC_INVALID: { scene: 'Shopify Webhook 签名不匹配', reply: '签名验证失败，系统不信任该事件，不会写入数据。', steps: ['核对 Webhook Secret', '重新发送事件'], escalate: false },
  SHOPIFY_CREDENTIAL_REF_REQUIRED: { scene: 'Shopify 连接缺少凭证引用', reply: '连接必须引用商家在门户金库中的凭证，不能把明文 Token 存到连接记录。', steps: ['先在门户录入商家凭证', '用 credentialRef 重新连接'], escalate: false },
  SHOPIFY_EVENT_ID_REQUIRED: { scene: 'Shopify Webhook 缺少事件 ID', reply: '没有事件 ID 无法去重，系统不会写入，避免重复订单。', steps: ['检查 Webhook 头 X-Shopify-Event-Id'], escalate: false },
  SHOPIFY_WEBHOOK_HEADERS_MISSING: { scene: 'Shopify 通知信息不完整', reply: '这条通知缺少主题、店铺域名、事件 ID 或签名，系统不会写入任何数据。', steps: ['检查 Shopify 通知配置', '用 Shopify 后台重新发送测试通知'], escalate: false },
  SHOPIFY_SHOP_NOT_CONNECTED: { scene: 'Shopify 店铺还没有归属商家', reply: '系统还没有把这间店铺登记到任何商家，通知不会写入，避免订单落到错误账号。', steps: ['先在门户提交一次该店铺的刊登任务', '或在店铺设置里登记店铺归属'], escalate: true },
  SHOPIFY_SHOP_AMBIGUOUS: { scene: '同一 Shopify 店铺归属多个商家', reply: '同一间店铺出现了多个归属账号，系统暂停写入，避免订单串号。', steps: ['核对店铺归属', '联系平台主处理重复绑定'], escalate: true },
  SHOPIFY_WEBHOOK_URL_REQUIRED: { scene: '缺少 Webhook 回调地址', reply: '没有公网 HTTPS 回调地址，Shopify 无法把订单/商品变化通知过来。', steps: ['填写公网 HTTPS 地址', '或配置 SHOPIFY_WEBHOOK_URL'], escalate: false },
  SHOPIFY_WEBHOOK_URL_INVALID: { scene: '店铺事件接收地址不合规', reply: '为保护订单和客户资料，只能使用平台配置的安全接收地址。', steps: ['刷新页面后重新登记', '如仍未通过，请联系平台核对接收地址'], escalate: true },
  SHOPIFY_WEBHOOK_TOPIC_INVALID: { scene: 'Webhook 主题不支持', reply: '请求里包含系统不识别的通知主题，本次没有注册任何订阅。', steps: ['只选订单创建/更新/取消和商品创建/更新/删除'], escalate: false },
  SHOPIFY_WEBHOOK_REGISTER_FAILED: { scene: 'Shopify Webhook 注册失败', reply: 'Shopify 拒绝了部分或全部通知订阅，系统没有把失败当成成功。', steps: ['检查 Custom App 的订单/商品读取权限', '检查回调地址是否公网可访问', '重试注册'], escalate: true },
  SHOPIFY_WEBHOOK_INGEST_FAILED: { scene: 'Shopify 通知写入失败', reply: '通知已经过签名验证，但写入本地订单/商品时失败；系统没有静默丢弃。', steps: ['查看服务日志', '核对磁盘空间与数据文件', '让 Shopify 重发事件'], escalate: true },
  SHOPIFY_CLIENT_REQUIRED: { scene: 'Shopify 同步缺少客户端', reply: '同步需要注入商家客户端；框架不会回退到平台共用账号。', steps: ['先完成商家授权', '再执行同步'], escalate: false },
  SHOPIFY_NOT_CONNECTED: { scene: 'Shopify 店铺还没连接', reply: '当前商家没有登记该 Shopify 店铺，不能同步。', steps: ['先连接店铺', '再执行同步'], escalate: false },
  SHOPIFY_PUBLICATIONS_FAILED: { scene: 'Shopify 销售渠道读取失败', reply: '系统没能从 Shopify 读取可发布渠道，本次不会上架。', steps: ['检查 Custom App 渠道读取权限', '稍后重试'], escalate: false },
  SHOPIFY_NOT_READY: { scene: 'Shopify 连接未就绪', reply: '店铺凭证或权限还没通过验证，不能选择发布渠道。', steps: ['到门户核对 Shopify 凭证状态', '检查店铺域名'], escalate: false },
  PORTAL_ACCOUNT_REQUIRED: { scene: '需要门户邮箱账号', reply: '请从规芯门户以邮箱账号进入，才能使用本人加密保存的 Shopify 凭证。', steps: ['返回门户登录', '重新打开外贸系统'], escalate: false },
  NOT_SHOPIFY: { scene: '商品不属于 Shopify', reply: '这条商品没有标记为 Shopify 平台，不能提交 Shopify 刊登。', steps: ['核对商品所属平台'], escalate: false },
  APPROVAL_REQUIRED: { scene: '商品双签未完成', reply: '商品内容还没完成审稿与负责人签收，不能自动发布。', steps: ['完成审稿', '等待负责人签收'], escalate: false },
  APPROVAL_EXPIRED: { scene: '商品审核已失效', reply: '商品内容变更或审核失效，自动发布已停止。', steps: ['核对商品内容', '重新审稿并签收', '核对 Shopify 远端商品状态'], escalate: false },
  SEO_BELOW_THRESHOLD: { scene: '商品文案未过上传门禁', reply: '商品标题或描述没有达到 Shopify 上传门槛，系统没有提交，避免低质量页面被发布。', steps: ['标题改到 10–60 字', '描述改到 50–160 字', '重新提交，或先勾选文案优化'], escalate: false },
  AI_ENHANCE_FAILED: { scene: '商品文案优化失败', reply: '文案优化没有拿到可用结果，系统没有改动商品，也没有提交上传。', steps: ['检查模型 Key 是否可用', '补充商品卖点后重试', '不改优化选项直接提交'], escalate: false },
  SHOPIFY_DOMAIN_REQUIRED: { scene: 'Shopify 店铺域名没填', reply: '自动上架需要店铺的 xxx.myshopify.com 域名；没有域名就不能把商品送到正确店铺。', steps: ['到我的店铺里打开上架设置', '填 xxx.myshopify.com 并保存'], escalate: false },
  SHOPIFY_PUBLICATION_REQUIRED: { scene: 'Shopify 销售渠道没保存', reply: '自动上架需要先选择商品发布到哪个销售渠道，系统没有猜一个渠道继续。', steps: ['到我的店铺里打开上架设置', '点读取渠道并选择', '保存后再上架'], escalate: false },
  SHOPIFY_AUTO_QUEUE_FAILED: { scene: '双签后自动上架没有启动', reply: '内容已经签收，但自动上传任务没有建起来；系统没有把它当成已上传。', steps: ['检查店铺上架设置', '检查 Shopify 凭证状态', '在商品列表点上传 Shopify 重试'], escalate: true },
  SHOPIFY_ENQUEUE_FAILED: { scene: 'Shopify 上传任务排队失败', reply: '系统没有把商品放进上传队列，本次没有上传。', steps: ['检查商品资料是否完整', '稍后重试', '反复失败联系平台主'], escalate: false },
  SHOPIFY_STORE_REQUIRED: { scene: 'Shopify 店铺未归属', reply: '商品必须归到本人启用中的 Shopify 店铺后才能刊登。', steps: ['在我的店铺建立 Shopify 店铺', '把商品归店'], escalate: false },
  SHOPIFY_STORE_MISMATCH: { scene: 'Shopify 店铺域名不一致', reply: '商品归属店铺与上传目标不同，系统已拒绝上传。', steps: ['核对店铺台账域名', '核对上传目标域名'], escalate: false },
  SHOPIFY_SYNC_FAILED: { scene: 'Shopify 事件同步失败', reply: '通知已经验签并落盘，但写入工作台台账时失败；系统会重试，不会静默丢失。', steps: ['查看同步日志', '等待自动重试', '仍失败时联系平台主'], escalate: true },
  EVENT_NOT_FOUND: { scene: '找不到这条通知事件', reply: '要补写的通知事件不在本地记录里，系统不会凭空造一条事件。', steps: ['刷新事件列表', '让 Shopify 重发通知'], escalate: false },
  SHOPIFY_PRODUCT_ID_REQUIRED: { scene: '商品通知缺少远端 ID', reply: '这条商品通知没有 Shopify 商品 ID，系统无法对应到具体商品。', steps: ['检查 Shopify 通知内容', '让 Shopify 重发商品事件'], escalate: false },
  SHOPIFY_STORE_OR_ID_REQUIRED: { scene: '商品删除通知缺少店铺或 ID', reply: '商品删除通知缺少店铺域名或商品 ID，系统没有归档任何商品。', steps: ['核对店铺映射', '让 Shopify 重发删除事件'], escalate: false },
  SHOPIFY_ORDER_ID_REQUIRED: { scene: '订单通知缺少远端 ID', reply: '这条订单通知没有 Shopify 订单 ID，系统无法建立台账。', steps: ['检查 Shopify 通知内容', '让 Shopify 重发订单事件'], escalate: false },
  SHOPIFY_ORDER_NOT_FOUND: { scene: '退款/履约对应订单不在台账', reply: '先到的退款或履约事件找不到对应订单；系统会等订单事件到达后重试。', steps: ['等待自动重试', '检查订单创建通知是否失败'], escalate: false },
  SHOPIFY_ORDER_AMOUNT_INVALID: { scene: '订单金额无效', reply: '订单总金额不是有效数字，系统没有写入台账，避免金额被记成 0。', steps: ['检查 Shopify 订单金额', '让 Shopify 重发订单事件'], escalate: false },
  OWNER_OR_SHOP_REQUIRED: { scene: '同步事件缺少商家或店铺', reply: '事件没有绑定商家和店铺，系统不会把它写进任何租户台账。', steps: ['核对店铺归属', '重新登记店铺'], escalate: false },
  NO_CONNECTION: { scene: '没有可对账的店铺连接', reply: '当前没有登记任何 Shopify 店铺连接，定时对账不会执行。', steps: ['先在门户完成店铺凭证验证', '再触发对账'], escalate: false },
  USE_SHOPIFY_QUEUE: { scene: 'Shopify 要走真实刊登', reply: 'Shopify 商品不能只改本地状态。请提交真实刊登任务。', steps: ['完成双签', '点击上传 Shopify'], escalate: false },
  UPLOAD_INVALID: { scene: 'Shopify 商品资料不完整', reply: '商品 Handle、SKU、价格、图片或渠道信息不符合要求。', steps: ['按错误项补齐资料', '重新提交'], escalate: false },
  LIVE_CHANGE_REVIEW_REQUIRED: { scene: '在线商品改动需复核', reply: '商品已经在线销售，变更须重新审核并确认远端影响。', steps: ['查看远端商品', '重新走变更审批'], escalate: true },
  INVALID_JSON: { scene: '提交内容格式不对', reply: '系统没有读懂这次提交的内容，未做任何修改。', steps: ['刷新页面后重试', '检查复制的内容是否完整'], escalate: false },
  SHOPIFY_MEDIA_PROCESSING: { scene: 'Shopify 图片处理中', reply: '图片还没有在 Shopify 处理完成，任务会稍后回读，暂不判定发布成功。', steps: ['在任务列表查看状态'], escalate: false },
  SHOPIFY_JOB_NOT_PAUSABLE: { scene: '已发布任务不能暂停', reply: '商品已经在 Shopify 在线销售，不能靠暂停任务当撤下；要改或下架请走远端变更处理。', steps: ['到 Shopify 后台处理在线商品', '回系统做变更审核'], escalate: false },
  SHOPIFY_JOB_NOT_RETRYABLE: { scene: '这个任务当前不能重试', reply: '只有排队中、等凭证、待核对、等图片或人工复核的任务可以重试；已发布任务不能直接重跑。', steps: ['查看任务当前状态', '已发布商品走变更审核'], escalate: false },
  ALERT_WEBHOOK_NOT_CONFIGURED: { scene: '没有配置外部告警地址', reply: '系统内有告警汇总，但没有配置外部通知地址，所以没有对外发送。', steps: ['在服务环境配置 SHOPIFY_ALERT_WEBHOOK', '或直接在任务列表查看告警'], escalate: false },
  ALERT_SEND_FAILED: { scene: '外部告警发送失败', reply: '告警内容已生成，但外部通知地址没有接收成功；系统内告警仍然保留。', steps: ['检查告警地址是否可访问', '稍后重试'], escalate: true },
  SHOPIFY_DRIFT_AUTH_FAILED: { scene: '远端漂移检查缺少店铺凭证', reply: '系统无法用这家店的凭证核对 Shopify 远端商品，本次没有把检查当成通过。', steps: ['检查门户 Shopify 凭证状态', '重新验证后再检查'], escalate: true },
  SHOPIFY_LOCATION_REQUIRED: { scene: '填了库存但没填库存地点', reply: 'Shopify 库存数量必须落到具体地点；没有地点就不能同步库存，系统没有猜一个地点。', steps: ['到我的店铺打开上架设置', '填库存地点 ID', '保存后重新上架'], escalate: false },
  SHOPIFY_QUEUE_FULL: { scene: 'Shopify 待处理任务太多', reply: '当前商家待处理任务达到上限，系统暂不接收新的刊登任务。', steps: ['查看任务列表', '先处理异常任务或等待队列完成'], escalate: false },
  SHOPIFY_JOB_RUNNING: { scene: '同一商品已有 Shopify 上传任务在运行', reply: '这款商品正在上传 Shopify，系统不会重复提交，避免重复刊登。请等当前任务完成后再修改或重新上传。', steps: ['到 Shopify 刊登任务列表查看当前状态', '任务完成后再修改商品', '如果长时间停在运行中，联系平台主检查任务日志'], escalate: false },
  LIMIT_EXCEEDED: { scene: '批量工作区数量超过上限', reply: '批量工作区一次最多保留 50 个商品，本次没有继续导入或保存。', steps: ['先处理或删除一部分旧草稿', '再重新导入需要的商品'], escalate: false },
  MODEL_UNAVAILABLE: { scene: '内容生成服务不可用', reply: '模型生成服务当前不可用，系统没有生成或覆盖任何草稿。', steps: ['稍后重试', '仍失败时联系平台负责人检查模型服务配置'], escalate: true },
  TARGET_UNSUPPORTED: { scene: '写入类型不支持', reply: '这里只支持写入 Shopify 未发布文章草稿或隐藏落地页，其他类型不会执行。', steps: ['选择文章草稿或隐藏落地页', '重新确认后再写入'], escalate: false },
  PUSH_UNAVAILABLE: { scene: 'Shopify 草稿写入服务不可用', reply: '当前无法连接 Shopify 草稿写入服务，系统没有写入，也没有生成回执。', steps: ['确认店铺已授权并保持连接', '稍后重试或联系平台负责人'], escalate: true },
  PUBLISHED_UNEXPECTED: { scene: '远端页面或文章状态不是未发布', reply: 'Shopify 返回的状态显示内容可能已经公开，系统没有把它当作草稿成功回执，请先到 Shopify 后台核对。', steps: ['到 Shopify 后台核对文章或页面状态', '如已公开需要人工确认是否符合预期', '未公开时再重新尝试写入'], escalate: true },
  NOT_IMPLEMENTED: {
    scene: '该能力尚未实现',
    reply: '这项能力当前尚未实现，系统明确返回"未实现"而不会给出编造结果。请改用已提供的替代路径（多数外部对接可走 CSV 离线导入）。',
    steps: ['查看返回体中的替代建议', '改用离线路径完成业务', '记录需求反馈给平台主'],
    escalate: true
  },
  INTERNAL: {
    scene: '服务端内部错误',
    reply: '系统遇到内部错误，本次操作未确认完成，请不要重复提交以免产生重复单据。请先查看列表确认是否已写入，再决定是否重试。',
    steps: ['刷新列表核对是否已有记录', '查看服务端日志中的 requestId', '把 requestId 发给平台主定位'],
    escalate: true
  },
  UNKNOWN: {
    scene: '服务端返回了不带错误码的失败',
    reply: '本次操作未成功，但服务端没有给出明确错误码，系统不会猜测原因。请把操作时间、操作步骤与页面提示发给平台主，我们会按服务端日志定位；在此之前请先刷新列表确认数据是否已写入，不要重复提交。',
    steps: ['刷新列表核对是否已写入', '记录操作时间与步骤', '联系平台主按服务端日志排查'],
    escalate: true
  },
  WEAK_PASSWORD: {
    scene: '修改密码时新密码强度不足',
    reply: '新密码需为 6–200 位。系统没有修改任何数据，请重新输入后再提交。',
    steps: ['设置 6 位以上的新密码', '确认两次输入一致', '重新提交'],
    escalate: false
  },
  SAME_PASSWORD: {
    scene: '新密码与当前密码相同',
    reply: '新密码不能与当前密码相同，本次未写入。请换一个未使用过的新密码。',
    steps: ['换一个不同的新密码', '重新提交'],
    escalate: false
  },
  BAD_OLD_PASSWORD: {
    scene: '修改密码时当前密码不正确',
    reply: '当前密码不正确，密码未变更。请核对后重试；若忘记密码，请联系平台主按账号流程处理。',
    steps: ['核对当前密码（注意大小写与输入法）', '重试一次', '仍失败则联系平台主'],
    escalate: false
  },
  HOST_REQUIRED: {
    scene: '请求缺少 Host 头，被域名隔离层拒绝',
    reply: '本次请求没有携带 Host 头，系统按域名隔离策略拒绝了它，未访问任何业务数据。请确认浏览器/客户端地址正常，或检查反向代理是否把 Host 头剥离了。',
    steps: ['确认访问地址为本机 http://127.0.0.1:3001/', '若经反向代理转发，检查代理是否透传 Host 头', '重试一次，仍失败则联系平台主'],
    escalate: false
  },
  HOST_NOT_ALLOWED: {
    scene: 'Host 未获准访问本服务（防止其它域名内容跳串 / DNS rebinding）',
    reply: '该 Host 不在本服务的允许清单内，请求已被硬拦截，其它域名的内容不会进入本系统。若确实需要以某个域名访问，请由平台主在启动环境变量 OPC_HOST_ALLOWLIST（或 CORS_ORIGINS）中显式加入该域名后重启服务。',
    steps: ['确认浏览器地址栏域名是否与本服务一致', '不要通过其它已绑定域名的端口访问本服务', '需要新增域名时由平台主配置 OPC_HOST_ALLOWLIST 并重启'],
    escalate: true
  },
  ORIGIN_NOT_ALLOWED: {
    scene: '来源站点 Origin 不在允许清单内',
    reply: '请求来源站点未获准跨域访问本服务，已被拒绝，未产生任何写入。请从本系统自身页面发起操作；若确有第三方页面需要接入，由平台主在 CORS_ORIGINS 中显式登记来源后重启服务。',
    steps: ['改从本系统页面重新操作', '检查是否有旧标签页/书签指向其它域名', '需要跨站接入时联系平台主配置 CORS_ORIGINS'],
    escalate: true
  },
  SCRIPT_VARIABLES_MISSING: {
    scene: '话术模板缺少可核实的变量值，系统拒绝输出未替换的占位符',
    reply: '该话术需要本次操作的真实明细才能生成；系统检测到变量未填充，已拒绝输出带占位符的回复，避免把模板原文当作客服答复发出。请补齐对应字段后重试，或直接以接口返回的错误码与明细为准。',
    steps: ['检查接口返回的原始错误对象（code / hits / errors / failed / expiresAt / price / months / variance）', '把真实值作为话术变量传入', '仍缺失时以原始错误码与明细为准，不编造'],
    escalate: true
  },
  EXAMPLE_TEMPLATE: {
    scene: '把示例模板 CSV 当成真实数据导入（费率卡 / PingPong 对账单）',
    reply: '系统检测到导入的是「模板示例数据」，已拒绝写入。示例里的承运商报价与收款流水只是展示列结构用的演示数值，不是货代书面报价，也不是收款商真实对账单；把它导入会伪造成本与资金记录。请从货代 / 收款商后台下载真实文件后再导入（预览 dryRun 只解析、不写入）。',
    steps: ['确认拿到的是货代书面报价单 / 收款商后台导出的真实对账单', '替换全部演示数值与演示备注后再导入', '只需查看列结构时用「预览（不写入）」'],
    escalate: false
  },
  RULEPACK_NOT_FOUND: {
    scene: '切换规则包时指定的包不存在',
    reply: '本次切换未生效：系统里没有这个规则包，偏好设置没有被修改，当前仍沿用原来的规则包。请在「Listing 工厂 → 当前规则包」里从实际列出的包中选择；自定义包需由平台主把合法 rulepack_custom.json 放入数据目录后重启服务，接口会列出被拒绝的包及原因。',
    steps: ['打开 /api/system/rulepack 查看 packs 列表与 invalidCustomPacks', '确认包 id 拼写与版本', '自定义包按 schema 补齐 coverage / dictionaries / forbid / aiPersona 后重新装载'],
    escalate: false
  },
  RULEPACK_NOT_COVERED: {
    scene: '规则包未覆盖该类目，系统整批拒绝生成',
    reply: '这批内容没有被生成，也没有写入任何数据：当前规则包明确声明不覆盖该类目的合规要求，系统不做没有依据的合规判断。这不是故障，也不是漏判放行。请先由报关行或合规人员确认该类目适用规则，再切换到覆盖它的自定义规则包；在此之前请手工处理该类目商品。',
    steps: ['查看返回的 hits 与 coverageNote，确认命中了哪个未覆盖类目', '查 /api/system/rulepack 的 coverage.scope / note 了解本包覆盖范围', '需要覆盖时由平台主维护自定义规则包并显式声明覆盖依据', '切勿把「系统没拦截」理解成「合规已通过」'],
    escalate: true
  },
  AI_REVIEW_UNAVAILABLE: {
    scene: '智能审稿模型未接通，本次只做自动检查和人工复核',
    reply: '这次结果只经过规则自动检查，智能审稿没有接通，所以不能算已经由模型审过。自动检查通过也不等于最终签收：请让审稿人按质检单逐条复核，再由项目负责人签字。系统不会假装 AI 已审。',
    steps: ['在质检单里确认「智能审稿：未接通」', '审稿人人工复核 5 条卖点与材质 / 尺寸 / 工艺 / 用途', '项目负责人签字后才导出交付版', '接通模型后重新生成并再次复核'],
    escalate: false
  },
  NO_CUSTOMS_BATCH: {
    scene: '交付包里没有报关清单（未关联到 9610 批次）',
    reply: '交付包已经生成，但里面没有报关清单：商品库里找不到包含这个 SKU 或订单号的报关批次。这不影响其它部件，也不代表申报失败——只是还没有可交的清单。请在「9610 报关」里建批次并把该 SKU 放进去，再重新生成交付包；如果这票货不走 9610，就不需要这份清单。',
    steps: ['确认该商品是否走 9610 零售出口', '走 9610：在「9610 报关」建批次，items 里填该 SKU 或订单号', '重新生成交付包，检查 02-customs-manifest.csv 是否出现', '清单只是待申报数据，正式申报仍需报关行 / 单一窗口'],
    escalate: false
  },
  MISSING_CARRIER_OR_SERVICE: {
    scene: '交付包里没有运价（未指定承运商与服务，或缺重量）',
    reply: '交付包已经生成，但里面没有运价：要么没有指定承运商与服务，要么这条 Listing 没填重量。系统不会自动猜承运商，也不会编一个运费。请补齐重量并在生成时选择运价线路；如果暂时没有货代书面报价，就直接向货代询价，别拿占位费率对外报价。',
    steps: ['在 Listing 里补 weightKg', '生成交付包时选择承运商 / 服务', '检查 04-logistics-quote.json 的 placeholder 是否为 true', 'placeholder=true 时不得作为对外报价依据'],
    escalate: false
  },
  NO_SETTLEMENT_MATCH: {
    scene: '交付包里没有结算单（订单号对不上）',
    reply: '交付包已经生成，但没有关联到结算单：这条 Listing 没有订单号，或该订单号下还没有录入结算。请先补订单号并在「结算结汇」录入对应结算单，再重新生成；结算数据来自人工录入或对账单导入，系统不会替平台或收款商编造金额。',
    steps: ['确认该 Listing 对应的真实订单号', '在「结算结汇」按同一订单号新增或导入结算单', '重新生成交付包，检查 05-settlements.json 是否出现', '金额以收款商结汇单为准，系统不核验'],
    escalate: false
  },
  EXTERNAL_FAILED: {
    scene: '9610 外部申报通道请求失败或超时',
    reply: '这次没有拿到官方回执，批次保持草稿状态，不代表已经申报。系统已保留本次原始请求与错误信息，可检查通道后重试，或把清单导出给报关行。',
    steps: ['在报关记录里点「查看提交记录」核对错误原文', '检查外部申报通道网络/地址配置', '重试提交，或导出清单交报关行后人工录入官方回执'],
    escalate: true
  },
  EXTERNAL_REJECTED: {
    scene: '9610 外部申报通道明确返回错误',
    reply: '外部申报系统拒绝了本次提交并返回错误，批次保持草稿，没有官方回执。请按返回的错误明细修正资料后重试，或转由报关行处理。',
    steps: ['查看「查看提交记录」里的 HTTP 状态与错误明细', '按报关行/单一窗口反馈修正批次资料', '重新提交或导出清单交报关行'],
    escalate: false
  },
  EXTERNAL_RECEIPT_INVALID: {
    scene: '外部申报通道响应缺少有效官方回执号或状态',
    reply: '外部接口虽有响应，但没有返回可核验的官方回执号和申报/放行状态，系统不会把批次改为已申报，也不会伪造回执。请核对通道协议或联系报关行确认。',
    steps: ['查看该次提交记录中的原始响应', '与报关行/服务商确认回执字段格式', '拿到正式回执后重试或人工录入回执号'],
    escalate: true
  },
  NO_FAILED_ATTEMPT: {
    scene: '没有可重试的失败外部申报记录',
    reply: '该批次还没有失败/被拒绝的外部提交记录，不需要重试。请直接提交外部申报、导出清单，或录入报关行提供的官方回执。',
    steps: ['直接提交外部申报', '或导出清单交报关行', '收到官方回执后人工录入回执号'],
    escalate: false
  },
  PINGPONG_SIGNATURE_INVALID: {
    scene: 'PingPong 终端收单响应或异步通知缺少签名或验签失败',
    reply: 'PingPong 返回的报文缺少签名或签名与当前商家的密钥不匹配，系统没有采用其中的交易结果，也没有修改本地订单状态。请核对环境、accId、clientId、secretKey 是否属于同一商户后重试。',
    steps: ['进入收款与结汇 → PingPong 终端收单，核对凭证和环境', '确认 secretKey 与 PingPong 后台一致（不会在页面回显）', '重新查询交易；若持续失败请联系 PingPong 技术支持'],
    escalate: true
  },
  PINGPONG_API_ERROR: {
    scene: 'PingPong 终端服务返回业务错误',
    reply: 'PingPong 官方终端服务返回了业务错误或响应与请求/本地记录不一致，系统没有伪造交易或退款结果。请根据返回的 code/description 核对请求资料后重试。',
    steps: ['查看错误描述与终端交易记录', '核对金额币种、设备编号、支付方式与交易状态', '修正后重试或联系 PingPong 技术支持'],
    escalate: false
  },
  PINGPONG_AUTH_FAILED: {
    scene: 'PingPong 官方授权验证失败',
    reply: 'PingPong 官方授权验证没有认可当前 appId/appSecret，系统没有继续请求任何对账数据，也没有保存或回显密钥。请到规芯门户「收款账户」核对 PingPong 凭证与环境后重新验证。',
    steps: ['登录规芯门户 → 收款账户 → 选择 PingPong', '核对生产/沙箱/测试环境、appId 与 appSecret', '保存后重新验证，通过后再同步或导入对账单'],
    escalate: false
  },
  PINGPONG_RATE_LIMITED: {
    scene: 'PingPong 官方服务限流',
    reply: 'PingPong 开放平台返回请求过于频繁，本次没有取得授权。请稍等片刻再重试，不要连续点击。',
    steps: ['等待一段时间后再点验证', '仍被限流时联系 PingPong 客户经理确认调用额度', '期间可使用表格导入对账'],
    escalate: false
  },
  PINGPONG_UNAVAILABLE: {
    scene: 'PingPong 开放平台连不上或响应异常',
    reply: '当前连不上 PingPong 官方服务，或返回格式异常，本次没有完成凭证验证。系统没有伪造任何授权或回款数据。',
    steps: ['稍后重试凭证验证', '检查服务器出网与 PingPong 环境地址', '持续不可用时联系 PingPong 技术支持'],
    escalate: true
  },
  IDENTITY_NOT_CONFIGURED: {
    scene: '独立账号与门户服务尚未接入',
    reply: '平台还没有配置好规芯门户连接，本次没有保存或验证收款账户，也没有读取任何密钥。请联系平台负责人完成门户服务配置后再试。',
    steps: ['联系平台负责人检查门户服务地址与内部通信密钥是否已配置', '期间可继续使用对账单导入和人工录入官方回执', '不要反复提交同一份凭证'],
    escalate: true
  },
  IDENTITY_EMAIL_REQUIRED: {
    scene: '当前账号未绑定有效邮箱，无法使用门户收款账户金库',
    reply: '当前登录账号没有绑定有效邮箱，系统无法把凭证保存到规芯门户收款账户金库，本次没有保存或发送任何凭证。请先在账号设置中绑定邮箱，或使用已绑定邮箱的账号登录后再试。',
    steps: ['到账号设置绑定并确认邮箱', '或使用已注册门户的邮箱账号登录 GLOBAL', '绑定后重新保存 PingPong 开放平台凭证'],
    escalate: false
  },
  IDENTITY_UNAVAILABLE: {
    scene: '规芯门户服务暂时连不上',
    reply: '当前连不上规芯门户服务，本次没有完成收款账户保存或状态同步，也没有伪造验证结果。请稍后重试。',
    steps: ['稍后重新保存或验证', '检查平台服务器到门户服务的网络是否正常', '持续不可用时联系平台负责人排查门户服务'],
    escalate: true
  },
  IDENTITY_ERROR: {
    scene: '规芯门户服务返回错误',
    reply: '规芯门户服务没有接受本次收款账户操作，系统没有把失败当成成功。请根据返回说明核对当前账号与凭证后重试。',
    steps: ['确认当前登录邮箱与门户收款账户属于同一账号', '核对环境、appId、appSecret、clientId 是否填写正确', '仍失败时把错误说明与时间反馈平台负责人'],
    escalate: false
  },
  SFTP_CONFIG_INCOMPLETE: {
    scene: 'PingPong 官方 SFTP 尚未配置完整',
    reply: 'PingPong 官方 SFTP 账号、私钥或目录尚未配置完整，系统没有发起任何拉取，也没有伪造对账文件。请先完成官方 SFTP 开通并注入安全配置。',
    steps: ['按官方指南向 acq-tech-mc@pingpongx.com 申请（抄送 acq-ts@pingpongx.com），提交服务器 IP、RSA 公钥与 ClientId', '收到开通结果后在服务器安全配置 SFTP 用户名、私钥路径与目录', '配置完整后再点拉取；未开通期间继续用表格导入对账'],
    escalate: true
  },
  SFTP_ENVIRONMENT_MISMATCH: {
    scene: 'PingPong 开放平台账号与 SFTP 环境不一致',
    reply: '当前商家 PingPong 账号环境与平台 SFTP 配置环境不一致，系统没有发起任何拉取，避免测试数据与生产数据混用。',
    steps: ['确认商家 PingPong 账号是测试/沙箱还是生产', '平台负责人核对服务端 SFTP 环境与官方主机（test-ppsftp / ppsftp）', '环境一致后再拉取'],
    escalate: true
  },
  FX_RATE_REQUIRED: {
    scene: '自动拉取对账缺少有效汇率',
    reply: '自动拉取并生成结算单需要填写有效的结汇汇率（正数），本次没有生成任何结算单。',
    steps: ['在拉取对账时填写本次结汇汇率', '确认汇率与 PingPong 实际结汇单一致', '重新拉取并核对结算单'],
    escalate: false
  },
  SFTP_FAILED: {
    scene: 'PingPong SFTP 连接或下载失败',
    reply: '连接 PingPong 官方 SFTP 或下载对账文件失败，本次没有生成任何结算单。请检查白名单 IP、私钥、目录与网络后重试。',
    steps: ['确认服务器出网 IP 已在 PingPong SFTP 白名单中', '核对 SFTP 用户名、私钥与主机端口（22222）', '仍失败时把错误与时间反馈平台负责人或 PingPong 技术支持'],
    escalate: true
  },
  SFTP_TIMEOUT: {
    scene: 'PingPong SFTP 连接超时',
    reply: '连接 PingPong 官方 SFTP 超时，本次没有取得对账文件，也没有生成任何结算单。',
    steps: ['检查服务器出网与防火墙到 22222 端口', '确认白名单 IP 与 SFTP 主机环境', '稍后重试或联系 PingPong 技术支持'],
    escalate: true
  },
  SFTP_ARCHIVE_INVALID: {
    scene: 'PingPong 对账压缩包或 xlsx 无法解析',
    reply: '下载到的文件不是可读取的官方 zip/xlsx 对账文件，本次没有从该文件生成任何结算单；请核对官方文件格式或联系平台负责人。',
    steps: ['保留该文件名与拉取日期', '确认 PingPong SFTP 账号属于正确商户与环境', '联系平台负责人核查官方对账单格式'],
    escalate: true
  },
  YUNEXPRESS_AUTH_FAILED: {
    scene: '云途开放平台凭证或请求签名验证失败',
    reply: '云途没有认可平台保存的 appId / appSecret / sourceKey，或请求签名未通过。系统没有拿到业务结果，也没有保存或回显访问令牌。请平台负责人核对环境、凭证以及服务器时间是否准确。',
    steps: ['平台负责人进入平台管理 → 平台物流通道，核对环境、appId、appSecret、sourceKey 是否同一应用', '确认沙盒凭证只用于沙盒环境、生产凭证只用于生产环境', '检查服务器时间同步与 IP 白名单；仍失败时联系云途技术支持'],
    escalate: true
  },
  YUNEXPRESS_RATE_LIMITED: {
    scene: '云途开放平台请求过于频繁',
    reply: '云途开放平台返回请求次数过多，本次没有取得结果。请稍后再试，不要连续重复提交下单。',
    steps: ['稍等片刻后重试查询', '如持续被限流请联系云途确认接口调用额度', '不要通过重复点击重复下单'],
    escalate: false
  },
  YUNEXPRESS_UNAVAILABLE: {
    scene: '云途开放平台连不上或返回异常',
    reply: '当前连不上云途官方服务，或返回内容无法解析，本次没有取得业务结果。系统没有伪造运单、轨迹或运费数据。',
    steps: ['稍后重试', '检查服务器出网与当前环境地址（沙盒或生产）', '下单前先用查询运单确认上一笔是否已受理，避免重复下单'],
    escalate: true
  },
  YUNEXPRESS_API_ERROR: {
    scene: '云途开放平台返回业务错误或拒绝访问',
    reply: '云途官方服务返回了业务错误，系统没有伪造运单、轨迹或报价。请按返回的错误码与说明检查资料、权限或 IP 白名单。',
    steps: ['核对物流产品编码、收件人、申报信息与包装资料', '到云途控制台检查应用 IP 白名单与接口权限，必要时提交工单申请', '按官方错误说明修正后重试'],
    escalate: false
  },
  CEB_FIELDS_MISSING: {
    scene: '9610 出口清单 CEB603 必填资料不完整',
    reply: '海关出口清单 CEB603 要求的抬头代码或商品编码还不完整，系统没有向外部通道发送任何报文，也没有生成申报记录。请按提示补齐后再提交。',
    steps: ['在「报关资料」里补齐标有官方清单必填的海关代码与日期', '商品编码按 B 汇总申报填 10 位、A 简化申报填 4 位', '同一批次只放同一订单号，补齐后重新提交'],
    escalate: false
  },
  CEB_RECEIPT_PENDING: {
    scene: '已收到 CEB604 回执，但状态仍是暂存/申报中/发送成功，尚未海关入库',
    reply: '外部通道已经收到清单，但海关回执状态还不是入库、审结或放行。系统不会提前把批次标成已申报，已保留本次回执；请稍后重试查询或等正式回执后人工录入。',
    steps: ['查看「提交记录」里的 CEB604 回执状态和 returnInfo', '稍后点重试查询，或向报关行确认海关处理进度', '收到海关入库/审结/放行回执后再确认状态'],
    escalate: false
  },
  CEB_SIGNATURE_FAILED: {
    scene: '电子签名服务未能给 CEB603 报文加签',
    reply: '9610 出口清单电子信息必须施加电子签名。当前签名服务不可用或返回内容不含有效签名节点，系统没有把未签名报文提交给海关通道。',
    steps: ['检查电子签名服务地址、令牌与证书状态', '确认签名服务返回包含 ds:Signature 与 ds:SignatureValue 的完整报文', '恢复后重试，或导出清单交报关行处理'],
    escalate: true
  },
  INVALID_RESPONSE_BODY: {
    scene: '外部申报通道返回的响应无法识别',
    reply: '外部通道返回的内容既不是可识别的 JSON 回执，也不是可识别的 XML 回执，系统不会把批次改成已申报。请核对通道协议并查看提交记录中的原始响应。',
    steps: ['在提交记录中查看原始响应', '与报关行/服务商确认回执格式', '拿到正式回执后重试或人工录入回执号'],
    escalate: true
  },
  RECEIPT_NO_MISSING: {
    scene: '外部响应缺少官方回执号',
    reply: '外部通道返回了响应，但里面没有官方回执号/申报号，系统不会把它当作已申报。请确认服务商是否已正式受理，或拿到正式回执后重试或人工录入。',
    steps: ['在提交记录中查看原始响应', '向报关行/服务商确认是否已正式受理', '取得官方回执号后重试或人工录入'],
    escalate: true
  },
  OFFICIAL_STATUS_INVALID: {
    scene: '外部回执状态不是可接受的申报或放行状态',
    reply: '外部通道回执没有给出可接受的官方状态（申报/放行），系统不会推进批次状态。请核对回执原文，必要时由报关行确认后再人工录入。',
    steps: ['查看提交记录中的回执原文', '与报关行/服务商确认回执状态', '确认后用正式回执人工录入或重试'],
    escalate: true
  },
  REVIEW_NOT_PASSED: {
    scene: '提交审稿时自动检查还没通过（红线或必填规范未过）',
    reply: '这条商品还没通过自动检查，所以没有送到审稿人那里，也没有产生任何签收记录。常见原因：出现了不能用的说法、卖点不是正好 5 条、标签数量不对、价格没填成大于 0 的美元价。请回到编辑区按提示改完，再点一次「提交审稿」；自动检查通过后才会进入审稿人的收件箱。',
    steps: ['查看质检结果里未通过的检查项和提示原文', '按提示改商品内容，不要改检查标准', '改完重新提交审稿'],
    escalate: false
  },
  REVIEWER_NOT_FOUND: {
    scene: '提交审稿时填写的审稿人账号在系统里不存在',
    reply: '系统里找不到这个审稿人账号，这次提交没有生效，也没有产生签收记录。请先让平台主在管理台把这位审稿人的账号建好，再回来填写正确的账号提交。',
    steps: ['核对审稿人账号拼写（区分大小写）', '没有账号时请平台主先创建', '用正确的账号重新提交审稿'],
    escalate: false
  },
  REVIEWER_NOT_ACTIVATED: {
    scene: '指定的审稿人账号已注册但还没开通',
    reply: '这个审稿人账号已经注册，但还没有开通，暂时不能审稿，本次提交没有生效，也没有产生签收记录。请先让平台主在管理台给这个账号开通，开通后再提交。',
    steps: ['在管理台确认该账号是否已开通', '由平台主为审稿人账号开通', '重新提交审稿'],
    escalate: false
  },
  NEED_INDEPENDENT_REVIEWER: {
    scene: '提交审稿时把审稿人填成了执行人自己',
    reply: '审稿人不能和提交人是同一个账号，否则等于自己给自己签字，所以这次提交被拒绝了，没有产生签收记录。请换成另一位已开通的同事账号来审；如果暂时只有你一个人，这条就只能算未验收，不能对外说已经验收。',
    steps: ['请平台主为另一位同事开通账号', '把审稿人改成那个账号后重新提交', '在双签完成前，这条商品按未验收处理'],
    escalate: false
  },
  CONFIRM_REQUIRED: {
    scene: '项目负责人签收时没有在界面上明确确认',
    reply: '签收必须由项目负责人本人在界面上明确确认一次，没有确认就不算签收，本次也没有写入任何签收记录。请回到「审稿与签收」面板，看清商品和内容核对码后，再在确认框里点确认签收。',
    steps: ['确认当前登录的是项目负责人账号', '打开「待负责人签收」核对商品与内容核对码', '在确认框里明确确认后再签收'],
    escalate: false
  },
  NO_ITEMS: {
    scene: '导出交付文件时没有可导出的内容',
    reply: '这次导出没有可用的商品内容，所以没有生成文件，也没有写入任何数据。通常是没有选中商品，或者商品还没保存成功。请先在商品库里确认要导出的商品已经保存，再重新导出。',
    steps: ['确认商品库里至少有一条已保存的商品', '导出前先勾选要导出的商品', '重新点击导出'],
    escalate: false
  },
  NO_SCRIPT: {
    scene: '该错误码暂无专用话术（兜底，绝不静默）',
    reply: '本次操作未成功，系统已如实返回错误码 {code}，未产生未经确认的写入。请把错误码与操作场景发给平台主，我们会补充对应处理指引。',
    steps: ['记录错误码与 requestId', '确认数据是否已写入，避免重复提交', '反馈平台主补充话术'],
    escalate: true
  },
  EMAIL_REQUIRED: {
    scene: '公网注册时没有填写邮箱',
    reply: '公网注册必须填写真实邮箱：系统要靠它发验证码、找回密码、通知开通。请补上邮箱再提交；没有邮箱的话，请让平台负责人代建账号。',
    steps: ['在注册页填写常用邮箱', '确认邮箱能收信（含垃圾箱）', '重新提交注册'],
    escalate: false
  },
  EMAIL_NOT_VERIFIED: {
    scene: '邮箱还没有完成验证就想登录',
    reply: '账号密码是对的，但邮箱还没验证。请到登录页的验证区输入邮箱里收到的 6 位验证码；没收到就点“再发一次”。验证完成后再等平台负责人开通。',
    steps: ['打开邮箱找到 6 位验证码（检查垃圾箱）', '在登录页输入验证码并验证', '验证后等平台负责人开通，再登录'],
    escalate: false
  },
  EMAIL_NOT_CONFIGURED: {
    scene: '平台没有配置邮件网关，无法发验证码或开放自助注册',
    reply: '系统还没有配置邮件网关，所以没有发送验证码，也没有假装已经发送。公网自助注册会暂时关闭；请联系平台负责人代建账号，或由负责人先配置发信服务。',
    steps: ['由平台负责人配置 OPC_EMAIL_ENDPOINT / OPC_EMAIL_KEY / OPC_EMAIL_FROM', '配置后用测试邮箱验证一次收信', '未配置前由负责人代建账号并线下核验'],
    escalate: true
  },
  EMAIL_TIMEOUT: {
    scene: '邮件网关响应超时，未能确认发送成功',
    reply: '邮件网关这次没有按时回应，系统不能确认验证码是否已经发出，所以没有说“已发送”。请稍等几分钟再点“再发一次”；如果一直这样，请平台负责人检查发信服务。',
    steps: ['等待 1–2 分钟后重试', '仍失败则检查邮件网关状态与密钥', '必要时改用负责人线下核验'],
    escalate: true
  },
  EMAIL_FAILED: {
    scene: '邮件网关拒绝或发送失败',
    reply: '邮件网关拒绝了这次发送，验证码没有确认送达。请核对邮箱地址是否正确，稍后再试；持续失败请平台负责人检查发信配置。',
    steps: ['核对邮箱拼写', '重试一次', '持续失败时检查邮件网关额度、发件域名与密钥'],
    escalate: true
  },
  NO_CODE: {
    scene: '验证邮箱时没有待验证的验证码',
    reply: '系统里没有这个邮箱待验证的验证码。请先点“发送验证码/再发一次”，收到邮件后再填；不要拿旧的验证码反复试。',
    steps: ['确认邮箱与注册邮箱一致', '点“再发一次”', '收到新验证码后再验证'],
    escalate: false
  },
  CODE_EXPIRED: {
    scene: '邮箱验证码已过期',
    reply: '这个验证码已经过期（有效期 30 分钟）。请重新点“再发一次”，用新邮件里的 6 位码验证。',
    steps: ['点“再发一次”', '使用最新一封邮件里的验证码', '不要在旧邮件里反复试'],
    escalate: false
  },
  CODE_LOCKED: {
    scene: '邮箱验证码错误次数过多被作废',
    reply: '验证码错误次数太多，这一枚已经作废，需要重新发送。请确认邮箱没填错，再用新验证码；连续失败请让平台负责人核对邮箱。',
    steps: ['重新发送验证码', '核对注册邮箱', '仍失败请负责人线下核验'],
    escalate: false
  },
  CODE_INVALID: {
    scene: '邮箱验证码填错',
    reply: '验证码不对，请对照最新邮件里的 6 位数字重新输入。注意不要带空格，也不要用上一封邮件的旧码。',
    steps: ['打开最新验证邮件', '只填 6 位数字', '重试；多次失败请重新发送'],
    escalate: false
  },
  MFA_SETUP_REQUIRED: {
    scene: '管理员账号尚未绑定二次验证，业务接口被限制',
    reply: '这个管理员账号必须先绑定二次验证才能继续使用业务功能。请打开系统给出的绑定页，用验证器扫码或手动输入密钥，再输入 6 位动态码完成绑定；绑定前除登录和健康检查外的业务接口都会被拒绝。',
    steps: ['打开二次验证绑定页', '用验证器扫码或手动输入密钥', '输入当前 6 位动态码完成绑定', '保存恢复码后重新进入工作台'],
    escalate: false
  },
  MFA_REQUIRED: {
    scene: '管理员账号已开启二次验证，只凭密码不能登录',
    reply: '这个账号已开启二次验证。请打开手机上的验证器，输入当前 6 位动态码；手机丢了就输入一枚恢复码。仅凭密码不会发放登录令牌。',
    steps: ['打开 Google/Microsoft Authenticator 等验证器', '输入当前 6 位动态码', '手机不可用时使用离线保存的恢复码'],
    escalate: false
  },
  MFA_INVALID: {
    scene: '二次验证的动态码或恢复码不对',
    reply: '动态码或恢复码不对。请确认手机时间自动同步后重试；恢复码是一串带短横线的字符，用过一次就作废。连续失败请用另一枚恢复码。',
    steps: ['检查手机时间是否自动同步', '确认输入的是当前 6 位码', '必要时改用未使用过的恢复码'],
    escalate: false
  },
  MFA_EXPIRED: {
    scene: '二次验证挑战已过期',
    reply: '这次二次验证等待太久，已经过期，没有发放登录令牌。请重新输入账号密码登录，再输入新的动态码。',
    steps: ['回到登录页重新登录', '重新输入动态码', '不要重复使用旧的验证页面'],
    escalate: false
  },
  MFA_NOT_ENABLED: {
    scene: '账号状态与二次验证挑战不一致',
    reply: '这个账号当前没有开启二次验证，旧的验证挑战已作废。请重新登录；如果刚关闭了二次验证，属于正常现象。',
    steps: ['重新登录', '确认安全设置里的二次验证状态', '异常时联系平台负责人'],
    escalate: false
  },
  MFA_SETUP_EXPIRED: {
    scene: '管理员绑定二次验证的密钥已过期',
    reply: '绑定密钥超过 10 分钟已失效。请回到安全设置重新点“生成绑定密钥”，用新密钥在验证器里添加后再输入动态码。',
    steps: ['回到平台管理 → 公网安全与二次验证', '重新生成绑定密钥', '在验证器里重新添加并输入动态码'],
    escalate: false
  },
  CAPTCHA_REQUIRED: {
    scene: '公网入口没有完成人机验证',
    reply: '这一步需要先完成人机验证。请按图上的算式填入结果，再提交；验证码一次性有效，刷新页面后要重新做。',
    steps: ['看清算式并填入结果', '点击“换一题”可刷新', '完成后再提交注册/找回密码'],
    escalate: false
  },
  CAPTCHA_INVALID: {
    scene: '人机验证答案填错',
    reply: '人机验证答案不对，请重新看图计算后填写。验证码只对当前这一题有效，换题后要按新题重填。',
    steps: ['重新看题', '只填计算结果', '必要时点“换一题”'],
    escalate: false
  },
  CAPTCHA_EXPIRED: {
    scene: '人机验证题已过期',
    reply: '这道人机验证题超过 5 分钟已失效。请点“换一题”重新出题，再做一次。',
    steps: ['点“换一题”', '重新计算并填写', '尽快提交'],
    escalate: false
  },
  CAPTCHA_LOCKED: {
    scene: '人机验证错误次数过多',
    reply: '同一道验证题错误次数太多，已经作废。请点“换一题”重新出题；如果一直失败，请刷新页面后再试。',
    steps: ['点“换一题”', '刷新页面', '仍失败请换个网络或稍后再试'],
    escalate: false
  },
  ID_REQUIRED: {
    scene: '请求缺少交付项目编号',
    reply: '这次请求没有带交付项目编号，系统无法定位到具体项目。请刷新列表后重新打开项目，不要重复提交。',
    steps: ['刷新交付列表', '重新打开对应项目', '仍失败请把操作步骤告诉平台负责人'],
    escalate: false
  },
  CLIENT_REQUIRED: { scene: '交付项目缺客户名称', reply: '请先填写客户名称，系统才能建立交付项目并记录后续检查结果；没有名称就无法区分不同客户。', steps: ['填写客户名称', '重新提交'], escalate: false },
  DUPLICATE_CLIENT: { scene: '同一客户已有交付项目', reply: '这个客户已有进行中的交付项目，系统没有重复创建。请打开原项目继续，避免两套进度。', steps: ['在交付列表找到原项目', '继续原项目', '确需新项目请先关闭原项目'], escalate: false },
  CONSENT_REQUIRED: { scene: '公开需求未同意联系', reply: '请勾选同意我们通过邮箱联系，才能提交需求。', steps: ['勾选同意', '重新提交'], escalate: false },
  EMAIL_REQUIRED: { scene: '公开需求邮箱无效', reply: '请填一个有效邮箱，否则我们无法回复报价和进度。', steps: ['检查邮箱格式', '重新提交'], escalate: false },
  NAME_REQUIRED: { scene: '公开需求缺称呼', reply: '请填写你的称呼或公司名称，方便我们回复时称呼，也方便给这次需求建立客户档案。', steps: ['填写称呼', '重新提交'], escalate: false },
  MARKET_REQUIRED: { scene: '公开需求缺目标市场', reply: '请填目标市场（例如台湾/美国），不同市场的支付、运费和合规不一样。', steps: ['填写目标市场', '重新提交'], escalate: false },
  CATEGORY_REQUIRED: { scene: '公开需求缺品类', reply: '请填写产品品类，系统要据此判断合规风险、模板和需要准备的资质，不能空着往后走。', steps: ['填写品类', '重新提交'], escalate: false },
  SPAM: { scene: '公开需求疑似机器人', reply: '提交被拦截。请关闭自动填充后重新填写；如果仍失败，直接邮件联系。', steps: ['关闭自动填充', '重新提交', '仍失败请邮件联系'], escalate: false },
  NOT_INTAKE: { scene: '项目已被认领或不在需求池', reply: '这个项目已经被认领，或不属于公开需求池，不能重复认领。请刷新列表查看当前归属。', steps: ['刷新交付列表', '确认 owner'], escalate: false },
  THEME_NOT_FOUND: { scene: '没有已发布主题', reply: '没有找到已发布主题，系统没有写入任何文件。请先到 Shopify 在线商店启用主题，再重试。', steps: ['在线商店 → 模板', '启用主题', '重新安装区块'], escalate: false },
  THEME_PACKAGE_MISSING: { scene: '服务器上没有完整主题包', reply: '服务器上找不到完整主题包目录，系统没有复制或写入任何主题文件。请先把主题包部署到服务器，再重新安装。', steps: ['确认主题包已部署', '检查主题目录权限', '重新安装完整主题包'], escalate: true },
  THEME_PACKAGE_EMPTY: { scene: '主题包目录为空', reply: '主题包目录存在但没有可写入的文件，系统没有改动主题。请检查 layout、templates、sections 等目录是否完整，再重新安装。', steps: ['检查主题包文件', '重新部署主题包', '重新安装'], escalate: true },
  THEME_DUPLICATE_FAILED: { scene: '复制主题失败', reply: 'Shopify 没有返回复制后的主题编号，系统无法继续写入文件。线上主题没有被改动；请稍后重试，仍失败就到 Shopify 后台手动复制主题。', steps: ['稍后重试', '检查 write_themes 权限', '仍失败请手动复制主题'], escalate: true },
  THEME_PACKAGE_PARTIAL: { scene: '完整主题写入中断', reply: '完整主题只写入了一部分文件就中断了，副本仍是未发布状态，线上主题没有被覆盖。可以重新执行安装，系统会继续写同一个副本。', steps: ['不要发布这个副本', '重新执行完整主题安装', '检查失败文件与权限'], escalate: true },
  INVALID_PRODUCT_ID: {
    scene: '喜欢收藏的商品编号无效',
    reply: '商品编号格式不正确，系统没有改变喜欢状态。请刷新工作台后重新打开商品。',
    steps: ['刷新工作台', '重新打开商品再试'],
    escalate: false
  },
  ACCESS_TOKEN_REQUIRED: {
    scene: '保存 Shopify 安装令牌时缺少访问令牌',
    reply: '没有拿到 Shopify access token，系统没有保存连接。请从 Shopify 后台重新打开应用完成授权。',
    steps: ['重新从 Shopify 后台打开 Guixin Connector', '如仍失败请卸载后重新安装'],
    escalate: false
  },
  SHOPIFY_APP_CLIENT_SECRET_MISSING: {
    scene: '平台未配置 Shopify App Client Secret',
    reply: '平台尚未配置 Guixin Connector 的应用密钥，无法验证 Shopify 嵌入式会话。请联系平台维护人员配置环境变量后重试。',
    steps: ['检查 SHOPIFY_APP_CLIENT_SECRET 是否注入', '重启服务后重新打开应用'],
    escalate: true
  },
  SHOPIFY_APP_CLIENT_ID_MISSING: {
    scene: '平台未配置 Shopify App Client ID',
    reply: '平台尚未配置 Shopify App Client ID，无法校验嵌入式会话 audience。请联系平台维护人员检查配置。',
    steps: ['配置 SHOPIFY_APP_CLIENT_ID', '重新打开应用'],
    escalate: true
  },
  SHOPIFY_ID_TOKEN_INVALID: {
    scene: 'App Bridge ID token 格式/签名/claims 无效',
    reply: 'Shopify 会话令牌校验失败，系统拒绝建立应用会话。请关闭窗口并从 Shopify 后台重新打开 Guixin Connector。',
    steps: ['重新从 Shopify 后台打开应用', '确认系统时间正确', '仍失败请卸载后重新安装'],
    escalate: false
  },
  SHOPIFY_ID_TOKEN_EXPIRED: {
    scene: 'App Bridge ID token 已过期',
    reply: 'Shopify 会话令牌已过期（ID token 只有约 1 分钟有效）。App Bridge 会自动刷新；如仍失败请关闭并重新打开应用。',
    steps: ['关闭并重新打开 Guixin Connector', '确认网络与浏览器未拦截 App Bridge'],
    escalate: false
  },
  SHOPIFY_SCOPES_MISSING: {
    scene: '商家授权缺少应用所需权限',
    reply: 'Shopify 返回的授权缺少应用必需权限，系统没有把连接标记为完成。请重新安装/授权并在权限页确认全部所需权限。',
    steps: ['在 Shopify 后台重新打开应用或卸载重装', '确认授权页允许所需权限', '再重试'],
    escalate: false
  },
  SHOPIFY_TOKEN_EXCHANGE_FAILED: {
    scene: 'Shopify 嵌入式 token exchange 失败',
    reply: '无法用 Shopify 会话令牌换取店铺访问令牌，系统没有保存新连接。请稍后重试；反复失败请重新安装应用。',
    steps: ['稍后重新打开应用', '检查服务器到 Shopify 的网络', '仍失败联系平台支持'],
    escalate: false
  },
  SHOPIFY_APP_OWNER_REQUIRED: {
    scene: '无法为 Shopify 店铺创建独立会话',
    reply: '无法初始化该 Shopify 店铺的独立工作区会话。请重新打开应用；若仍失败，请联系支持并提供店铺域名。',
    steps: ['重新打开 Guixin Connector', '联系平台支持'],
    escalate: true
  },
  SHOPIFY_APP_SESSION_REQUIRED: {
    scene: '非嵌入式 Shopify 会话调用账单接口',
    reply: '当前店铺连接已失效。请从 Shopify 后台重新打开应用，无需重新注册或重复订购。',
    steps: ['从 Shopify 后台打开应用', '等待重新连接当前店铺'],
    escalate: false
  },
  PAYMENT_REQUIRED: {
    scene: 'Shopify 订阅尚未批准或已失效',
    reply: '请在 Shopify 选择 Guixin Monthly。符合条件的店铺可试用 30 天，之后每 30 天 5.00 美元，不含税费及其他费用。以 Shopify 确认页为准。',
    steps: ['在 Shopify 选择套餐', '核对试用与费用后批准', '返回应用核对订阅状态'],
    escalate: false
  },
  BILLING_CLIENT_REQUIRED: {
    scene: '创建订阅时无法建立 Shopify 客户端',
    reply: '缺少可用的 Shopify 店铺授权，无法创建订阅。请重新打开应用；如仍失败请重新安装应用。',
    steps: ['重新打开应用', '重新安装应用'],
    escalate: false
  },
  BILLING_RETURN_URL_INVALID: {
    scene: '订阅返回地址不是合规的公开 HTTPS 地址',
    reply: '订阅返回地址配置不正确，系统没有向 Shopify 创建扣费。请联系平台维护人员检查 SHOPIFY_APP_PUBLIC_URL。',
    steps: ['检查公开 HTTPS 域名配置', '重启服务后重试'],
    escalate: true
  },
  BILLING_GRAPHQL_FAILED: {
    scene: 'Shopify 账单 GraphQL 请求失败',
    reply: 'Shopify 暂时没有返回有效的账单结果，系统没有把订阅标记为成功。请稍后重试；仍失败请检查店铺授权与网络。',
    steps: ['稍后重试', '检查 Shopify 授权与网络'],
    escalate: false
  },
  BILLING_USER_ERROR: {
    scene: 'Shopify 拒绝创建订阅（业务校验错误）',
    reply: 'Shopify 拒绝了本次订阅创建，系统没有扣费。请稍后重试；如持续失败，请检查 Shopify 后台应用扣费记录并联系支持。',
    steps: ['稍后重试', '查看 Shopify 后台扣费记录', '联系支持'],
    escalate: false
  },
  BILLING_CONFIRMATION_MISSING: {
    scene: 'Shopify 未返回有效订阅或确认链接',
    reply: 'Shopify 没有返回有效的订阅编号或确认链接，系统没有把订阅视为已创建或已付费。请稍后重试。',
    steps: ['稍后重试', '仍失败联系平台支持'],
    escalate: true
  },
  BILLING_SUBSCRIPTION_INVALID: {
    scene: '订阅 Webhook 缺少有效订阅编号或状态',
    reply: '收到的订阅变更通知格式不完整，系统未据此更改权益。请以应用内重新打开的订阅状态为准。',
    steps: ['重新打开应用刷新订阅状态', '仍异常联系平台支持'],
    escalate: false
  },
  BILLING_VERIFY_FAILED: {
    scene: 'Partner API 无法核实 Shopify App Pricing 当前套餐',
    reply: '暂时无法核实 Shopify 当前套餐。请勿重复订购，稍后在应用内重试；若持续异常，请联系支持。',
    steps: ['稍后重新打开应用重试', '检查服务器到 Shopify 的网络与授权'],
    escalate: false
  },
  STORE_NOT_SHOPIFY: {
    scene: '把 Shopify 商品挂到非 Shopify 历史店铺',
    reply: 'Excel 导入和 Shopify 商品只能挂到 Shopify 店铺。历史平台店铺只用于旧台账兼容，请先选择或连接一家 Shopify 店铺，再重新导入。',
    steps: ['打开「我的店铺」', '选择已连接的 Shopify 店铺', '重新导入商品'],
    escalate: false
  },
  INCOMPLETE: {
    scene: '报关资料不完整时标记已申报',
    reply: '报关资料还有缺项，系统已拒绝把它标记为已申报，批次仍是草稿。请按提示补齐境内收发货人、统一社会信用代码、境外收发货人、贸易国、运输方式、成交方式、币制、毛重、件数、包装种类、发票号以及每条明细的订单号、HS 编码、单位、目的国等必填项。',
    steps: ['打开出口报关批次', '按缺项列表补齐资料', '保存后再点「标记已申报」'],
    escalate: false
  },
  STATUS_USE_PUBLISH: {
    scene: '通过编辑接口直接修改上架状态',
    reply: '不能通过编辑接口直接改上架状态。普通商品请使用「发布」入口通过 SEO/GEO 门禁；Shopify 商品必须走双签、上传任务与远端核实。',
    steps: ['保存普通资料修改', '需要上架时走发布门禁或 Shopify 队列'],
    escalate: false
  },
  REFRESH_TOKEN_MISSING: {
    scene: '缺少 Shopify 刷新令牌',
    reply: '门户里没有这家店的刷新令牌，系统无法自动续期。请在「我的店铺」重新完成一次 Shopify 一键连接，授权页确认后会自动保存新凭证。',
    steps: ['打开「我的店铺」', '点击 Shopify 一键连接并确认授权', '回到工作台重试'],
    escalate: false
  },
  FETCH_UNAVAILABLE: {
    scene: '服务进程不支持网络请求',
    reply: '当前运行环境没有可用的网络请求能力，所以没有执行 Shopify 刷新。请检查 Node 运行环境后重试。',
    steps: ['检查服务运行环境', '重启服务并重试'],
    escalate: true
  },
  SHOPIFY_REFRESH_NETWORK: {
    scene: '连接 Shopify 刷新授权失败',
    reply: '网络暂时无法连接 Shopify，授权没有被标成失效，也没有改动店铺数据。请稍后重试；反复失败时检查服务器出网与 DNS。',
    steps: ['稍后重试', '检查服务器到 Shopify 的网络', '仍失败联系平台负责人'],
    escalate: false
  },
  SHOPIFY_REFRESH_FAILED: {
    scene: 'Shopify 拒绝刷新授权',
    reply: 'Shopify 拒绝了这次刷新（可能授权已被撤销或店铺卸载）。请重新安装/连接店铺；系统不会伪造已连接状态。',
    steps: ['确认 Shopify 仍安装 Guixin Connector', '到「我的店铺」重新连接', '仍失败请带店铺域名联系支持'],
    escalate: false
  },
  VAULT_RESOLVE_FAILED: {
    scene: '读取门户 Shopify 凭证失败',
    reply: '平台凭证库暂时读不到这家店的授权，系统已停止刷新与写入。请检查门户凭证状态与网络后再试，不会绕过凭证直接操作店铺。',
    steps: ['确认门户凭证仍为已验证状态', '检查平台到门户的网络', '重新连接店铺'],
    escalate: true
  },
  VAULT_REFRESH_SAVE_FAILED: {
    scene: '刷新后的 Shopify 凭证写回门户失败',
    reply: '已拿到新授权但写回凭证库失败，请重新连接店铺，避免使用已轮换的旧刷新令牌。系统没有把失败伪装成成功。',
    steps: ['到「我的店铺」重新连接', '确认授权页显示连接成功', '再重试原来的操作'],
    escalate: true
  },
  STORE_NOT_FOUND: {
    scene: '商品/订单要挂的店铺不存在或不属于当前账号',
    reply: '这个店铺不存在，或者不属于当前登录账号，所以没有写入。请到「我的店铺」确认店铺还在、状态正常，再重新选择；不能把商品挂到别人的店。',
    steps: ['打开「我的店铺」核对店铺名与状态', '确认当前登录账号', '重新选择店铺保存'],
    escalate: false
  },
  STORE_IN_USE: {
    scene: '删除店铺时还挂着商品或订单',
    reply: '这家店还有商品或订单挂着，系统不能直接删，否则这些账会失去归属。请先把商品迁到别的店或删除，把订单归到别的店，再删店铺；也可以把店铺设为暂停/关闭保留历史账。',
    steps: ['查看店铺列表里的商品数/订单数', '迁移或删除商品', '处理订单归属后再删除店铺'],
    escalate: false
  },
  STORE_CLOSED: {
    scene: '往已关闭的店铺挂新商品或新订单',
    reply: '这家店已经关闭，不能再挂新商品或新订单，但没有改动任何历史数据。请到「我的店铺」把店铺恢复为营业中，或换一家营业中的店。',
    steps: ['打开「我的店铺」', '把店铺状态改为营业中', '重新保存商品/订单'],
    escalate: false
  },
  STORE_PAUSED: {
    scene: '往暂停的店铺挂新商品或新订单',
    reply: '这家店处于暂停状态，不能挂新账。请先恢复营业再保存；暂停期间历史商品和订单仍然保留。',
    steps: ['打开「我的店铺」', '点“恢复营业”', '重新保存'],
    escalate: false
  },
  NO_DATA: {
    scene: '数据目录没有可备份的业务文件',
    reply: '这次没有创建备份，因为数据目录里还没有业务文件，系统没有生成一个空备份来冒充成功。请先正常使用系统产生数据，再点“立即备份一次”。',
    steps: ['确认系统已正常写入过商品/订单等数据', '再执行备份', '检查备份状态是否正常'],
    escalate: false
  },
  BACKUP_FAILED: {
    scene: '本地备份失败',
    reply: '这次备份没有成功，系统已记录失败原因，没有把半份备份当成成功。请检查数据目录和备份目录的磁盘空间与权限，再重试；持续失败请先手工复制一份数据目录。',
    steps: ['查看备份状态里的失败原因', '检查磁盘空间/权限', '重试备份；紧急时先手工复制 data/ 目录'],
    escalate: true
  },
  BACKUP_NAME_INVALID: { scene: '备份编号格式不正确', reply: '备份编号只能使用系统生成的日期时间格式，没有执行恢复。请从备份列表选择正确的备份。', steps: ['刷新备份列表', '选择已有备份编号'], escalate: false },
  BACKUP_NOT_FOUND: { scene: '找不到这份备份', reply: '系统没有找到这份备份，没有改动任何数据。请刷新备份列表并确认备份仍在保留期内。', steps: ['刷新备份列表', '确认备份未被清理'], escalate: false },
  RESTORE_TARGET_REQUIRED: { scene: '恢复备份没有指定目标目录', reply: '恢复必须明确指定目标目录，避免直接覆盖正在使用的数据。请先恢复到新目录核对后再切换。', steps: ['指定新的恢复目录', '核对数据后再切换'], escalate: false },
  RESTORE_IN_PLACE_REQUIRES_CONFIRM: { scene: '覆盖当前数据目录需要确认', reply: '恢复目标就是当前正在使用的数据目录，系统没有直接覆盖。请先恢复到隔离目录核对，确需覆盖时再明确确认。', steps: ['先恢复到隔离目录核对', '确认后再执行覆盖恢复'], escalate: true },
  BACKUP_MANIFEST_INVALID: { scene: '备份清单损坏', reply: '这份备份的清单无法读取或格式不支持，系统没有执行恢复。请换一份备份或联系平台负责人检查。', steps: ['检查备份目录', '换用其他有效备份'], escalate: true },
  BACKUP_ENTRY_INVALID: { scene: '备份清单含非法文件名', reply: '备份清单里出现了不安全的文件路径，系统已拒绝恢复，没有写入任何文件。', steps: ['保留现场', '联系平台负责人检查备份来源'], escalate: true },
  BACKUP_FILE_MISSING: { scene: '备份文件缺失', reply: '备份清单里的文件不在备份目录中，恢复已停止。请换用完整备份。', steps: ['检查备份目录完整性', '换用其他备份'], escalate: true },
  BACKUP_FILE_SIZE_MISMATCH: { scene: '备份文件大小与清单不一致', reply: '备份文件大小和清单记录不一致，可能被改动或损坏，系统拒绝恢复。', steps: ['不要使用这份备份', '换用其他有效备份'], escalate: true },
  BACKUP_FILE_HASH_MISMATCH: { scene: '备份文件校验值不一致', reply: '备份文件内容和清单记录的校验值不同，系统拒绝恢复，没有覆盖数据。', steps: ['检查备份是否被改动', '换用其他有效备份'], escalate: true },
  RESTORE_DELETION_REPLAY_FAILED: { scene: '恢复后重放删除记录失败', reply: '备份文件已复制到目标目录，但删除台账重放没有成功，不能把这次恢复视为完成。请检查目标目录权限与密钥配置后再重试。', steps: ['不要切换使用该目录', '检查目标目录与密钥', '重新执行恢复'], escalate: true },
  MIGRATION_DIR_INVALID: { scene: '密钥迁移目录不存在', reply: '没有找到要迁移的数据目录，系统没有修改任何文件。请确认目录路径后再执行。', steps: ['确认数据目录路径', '在隔离副本上先演练'], escalate: false },
  MIGRATION_FILE_CORRUPT: { scene: '迁移时发现损坏数据文件', reply: '数据目录中有文件无法解析，密钥迁移已停止，不会跳过损坏文件假装完成。请先恢复该文件再迁移。', steps: ['检查损坏文件', '从有效备份恢复后再迁移'], escalate: true },
  MIGRATION_VERIFY_FAILED: { scene: '迁移后校验仍有旧密文', reply: '迁移后仍有密文无法用当前密钥校验，系统未宣告迁移完成。请保留现场并检查密钥环配置。', steps: ['检查密钥版本与密钥环', '用迁移备份回滚后重试'], escalate: true },
  PII_KEY_MIGRATION_FAILED: { scene: '密文重加密失败', reply: '有一条加密资料无法用当前密钥环解开，迁移已停止，没有写入半迁移结果。请核对历史密钥是否正确。', steps: ['核对密钥环中的历史密钥', '从迁移备份回滚后重试'], escalate: true },
  PII_KEY_RING_INVALID: { scene: '历史密钥环格式错误', reply: '历史密钥环配置不是合法的版本与密钥映射，系统拒绝读取加密资料。请联系平台负责人修正安全配置。', steps: ['检查 OPC_DATA_KEY_RING 格式', '重启服务后重试'], escalate: true },
  PII_KEY_REQUIRED: { scene: '生产环境缺少数据加密密钥', reply: '生产/公网环境必须配置独立的数据加密密钥，系统拒绝在没有密钥时读写客户资料。', steps: ['检查 systemd 安全配置中的密钥', '重启服务后重试'], escalate: true },
  PII_CIPHER_INVALID: { scene: '密文格式损坏', reply: '这条加密资料的格式无法识别，系统不会把它当明文或其他格式继续处理。', steps: ['检查数据来源', '从备份恢复该记录'], escalate: true },
  PII_DECRYPT_FAILED: { scene: '密文无法解密', reply: '当前密钥无法解开这条加密资料。系统不会覆盖或泄露内容；请核对密钥版本与历史密钥环。', steps: ['核对密钥配置', '不要直接保存覆盖', '修复密钥后再读取'], escalate: true },
  PII_MIXED_STORAGE: { scene: '同一订单同时存在明文和密文', reply: '检测到同一记录里既有明文字段又有加密字段，系统拒绝继续写入，避免资料混乱。', steps: ['保留现场', '联系平台负责人核对数据来源'], escalate: true },
  ROLLBACK_SOURCE_MISSING: { scene: '密钥迁移回滚目录不存在', reply: '没有找到迁移前备份目录，系统没有改动当前数据文件。请确认迁移备份路径后再重试。', steps: ['确认 migration-backups 目录', '重新选择正确备份目录'], escalate: false },
  QUERY_NOT_FOUND: { scene: 'AI 可见性基线查询不存在', reply: '没有找到这条基线查询编号，本次不会生成覆盖率结论。请从基线查询列表选择已登记的问题再检查。', steps: ['打开 AI 可见性基线查询列表', '选择已有查询编号重试'], escalate: false },
  MISSION_DAYS_INVALID: { scene: '营收任务天数不合法', reply: '任务天数必须是 1 到 366 的整数，系统没有保存这次计划。请填写正确的执行天数后重试。', steps: ['把天数改为 1–366 的整数', '重新保存计划'], escalate: false },
  MISSION_TARGET_INVALID: { scene: '营收任务目标金额不合法', reply: '目标营收必须是大于 0 的数字，系统没有保存计划。请核对目标金额后再提交。', steps: ['填写大于 0 的目标营收', '确认币种口径一致', '重新保存'], escalate: false },
  MISSION_AOV_INVALID: { scene: '客单价 AOV 不合法', reply: '客单价必须大于 0，系统无法在没有有效客单价的情况下测算订单数。请填写真实平均客单价。', steps: ['核对商品售价与组合装影响', '填写大于 0 的 AOV', '重新保存'], escalate: false },
  MISSION_CVR_INVALID: { scene: '转化率不合法', reply: '转化率必须在 0 到 100% 之间，系统没有保存这次计划。请填写真实下单转化率。', steps: ['用订单数 ÷ 访问数核对转化率', '填写 0–100% 的数值', '重新保存'], escalate: false },
  MISSION_MARGIN_INVALID: { scene: '毛利率不合法', reply: '毛利率必须在 0 到 100% 之间，系统没有保存计划。请先核对成本与售价口径。', steps: ['计算（营收 − 货本）÷ 营收', '填写 0–100% 的毛利率', '重新保存'], escalate: false },
  MISSION_VARIABLE_COST_INVALID: { scene: '其他变动成本率不合法', reply: '其他变动成本率必须在 0 到 100% 之间，系统没有保存计划。请检查履约、手续费、折扣与退货准备金。', steps: ['核对各项变动成本', '填写 0–100% 的比例', '重新保存'], escalate: false },
  MISSION_AD_BUDGET_INVALID: { scene: '计划广告预算不合法', reply: '计划广告预算必须是非负数字，系统没有保存计划。请填写 30 天计划投放总额或填 0。', steps: ['填写非负预算金额', '重新保存计划'], escalate: false },
  NEGATIVE_CONTRIBUTION: { scene: '产品贡献率不为正', reply: '当前毛利率扣掉其他变动成本后贡献小于或等于 0，规模越大亏损越大。系统已将计划列入风险提示，请先调整价格或成本，再由负责人审批。', steps: ['核对毛利率与其他变动成本', '调整定价/成本结构', '由负责人审批后再投放'], escalate: true },
  AD_BUDGET_EXCEEDS_CONTRIBUTION: { scene: '计划广告预算超过投放前贡献', reply: '计划广告花费超过了投放前贡献，计划已进入待审批状态。默认不执行该预算，需数据所有者或管理员明确批准并记录原因。', steps: ['缩减广告预算或提高贡献率', '如坚持投放，由负责人审批并写明退出条件'], escalate: true },
  NO_ACTUALS: { scene: '营收任务还没有每日实际数据', reply: '任务看板还没有录入任何每日实际数据，无法判断进度。请录入真实的访问、订单、营收和广告花费。', steps: ['核对当日数据源', '在看板录入当日实际', '刷新查看状态'], escalate: false },
  NO_ORDERS: { scene: '有访问但没有订单', reply: '当日有访问但订单为 0，请检查商品页、价格、运费、支付与信任信息，不要用假数据补单。', steps: ['检查落地页与商品页', '核对结账/支付是否正常', '检查流量与受众匹配度'], escalate: false },
  BEHIND_PACE: { scene: '营收进度落后于时间进度', reply: '累计营收低于时间进度目标的 85%，看板标记为落后。请检查渠道、转化率和素材，不要盲目加预算。', steps: ['核对访问/转化/客单价', '找出漏斗阻塞点', '制定当日改进动作'], escalate: false },
  NEGATIVE_CONTRIBUTION_ACTUAL: { scene: '实际投放后贡献为负', reply: '实际投放后贡献为负，继续扩量会扩大亏损。请立即收紧广告或检查成本，并在负责人批准前暂停扩量。', steps: ['暂停低效广告组合', '核对实际成本与退款', '由负责人决定是否继续'], escalate: true },
  CAC_ABOVE_LIMIT: { scene: '实际获客成本超过上限', reply: '实际 CAC 已超过单均贡献上限，当前投放不经济。请暂停扩量，先优化页面、Offer、受众与素材。', steps: ['暂停超限组合', '核对归因与订单数', '优化后再小预算测试'], escalate: false },
  MISSION_DECISION_INVALID: { scene: '审批结论不合法', reply: '审批结论只能选择批准或驳回，系统没有修改计划状态。请重新选择后再提交。', steps: ['选择“批准”或“驳回”', '填写原因后重试'], escalate: false },
  MISSION_PLAN_NOT_FOUND: { scene: '营收计划不存在', reply: '没有找到这条营收计划，或它不属于当前账号，系统未做任何修改。请刷新看板确认计划编号。', steps: ['刷新增长工作台', '确认当前登录账号', '重新选择计划'], escalate: false },
  MISSION_PLAN_NOT_PENDING: { scene: '营收计划不在待审批状态', reply: '只有待审批的营收计划才能批准或驳回，当前状态不能重复审批。请刷新看板查看最新状态。', steps: ['刷新任务看板', '查看计划当前状态'], escalate: false },
  MISSION_DATE_INVALID: { scene: '每日实际日期格式不正确', reply: '日期必须是 YYYY-MM-DD 格式，系统没有保存这次记录。请选择正确日期后重试。', steps: ['检查日期字段', '按 YYYY-MM-DD 填写', '重新保存'], escalate: false },
  MISSION_DAILY_INVALID: { scene: '每日实际数据不合法', reply: '访问、订单、营收、广告花费必须是非负数字，订单数不能大于访问数，访问与订单必须为整数。系统没有保存这次输入。', steps: ['核对访问与订单数', '确认金额为非负数字', '重新保存'], escalate: false },
  SHOPIFY_OAUTH_NOT_CONFIGURED: { scene: '平台尚未配置 Shopify 应用凭证', reply: '平台还没有配置 Shopify App Client ID / Client Secret，无法发起授权连接。请联系平台管理员在服务器完成配置后再试。', steps: ['由平台管理员配置环境变量', '重启服务后重新发起连接'], escalate: true },
  SKU_REQUIRED: { scene: '商品缺少 SKU', reply: '3C 商品必须先填写唯一 SKU 才能进入属性与兼容性流程，系统没有保存该商品。', steps: ['填写商品 SKU', '补充属性后重试'], escalate: false },
  ATTRIBUTES_INVALID: { scene: '商品属性不符合 3C 属性字典', reply: '提交的属性取值不在允许范围或格式不正确，系统没有采用这些参数。请按属性字典修正后再保存。', steps: ['查对属性字典的取值', '修正错误字段', '重新校验'], escalate: false },
  DEVICE_UNKNOWN: { scene: '未知设备类型', reply: '这个设备类型不在兼容性字典中，系统不会猜测兼容结论。请选择已定义的设备类型或补充设备资料。', steps: ['选择字典内设备类型', '如确需新增类型，由管理员维护字典'], escalate: false },
  FILTER_INVALID: { scene: '筛选条件取值不支持', reply: '筛选条件包含不支持的取值，系统没有返回可能误导的商品列表。请改用字典允许的接口/功率/数据速率条件。', steps: ['检查筛选条件', '改用允许的取值', '重新筛选'], escalate: false },
  COMPARE_EMPTY: { scene: '对比商品为空', reply: '至少选择两个有效商品才能生成对比表，系统没有生成空对比结果。请先选择商品。', steps: ['选择商品', '重新发起对比'], escalate: false },
  SHOPIFY_COMPLIANCE_TOPIC_INVALID: { scene: '合规通知主题不支持', reply: '这个主题不属于 Shopify 强制合规通知（客户数据/客户删除/店铺删除），系统没有执行合规处理。', steps: ['检查 Shopify 合规订阅配置', '确认回调地址为 /api/shopify/compliance'], escalate: false },
  SHOPIFY_COMPLIANCE_SECRET_MISSING: { scene: '合规通知缺少应用密钥', reply: '服务器没有配置 App Client Secret，无法验证 Shopify 合规通知签名。请平台管理员检查环境变量并重启服务。', steps: ['配置 SHOPIFY_APP_CLIENT_SECRET', '重启服务', '让 Shopify 重发合规通知'], escalate: true },
  INVALID_SHOP_DOMAIN: { scene: '店铺域名格式不正确', reply: '店铺域名必须是 xxx.myshopify.com 格式，系统已拒绝该输入，未执行连接或查询。', steps: ['到 Shopify 后台复制 .myshopify.com 域名', '去掉 https:// 与路径后重试'], escalate: false },
  SHOPIFY_COMPLIANCE_FAILED: { scene: '合规通知处理失败', reply: '合规通知签名已通过，但处理过程中发生异常，系统没有假装完成。请查看服务日志并让 Shopify 重试。', steps: ['查看服务日志', '检查磁盘与数据文件', '重试处理'], escalate: true },
  SHOPIFY_META_FAILED: { scene: '读取 Shopify 渠道/库存地点失败', reply: '授权已完成，但读取 Shopify 销售渠道和库存地点失败，系统没有继续绑定店铺。请检查应用权限后重试。', steps: ['确认应用安装权限已授予', '稍后重新连接', '仍失败联系平台管理员'], escalate: true },
  SHOPIFY_SHOP_ALREADY_BOUND: { scene: '该 Shopify 店铺已绑定其他账号', reply: '同一间 Shopify 店铺已绑定到其他账号，系统拒绝重复绑定，原绑定未受影响。', steps: ['确认当前登录账号', '如需迁移，由原账号解除绑定后再连接'], escalate: true },
  INSTALL_EXPIRED: { scene: 'Shopify 安装授权已过期或已使用', reply: '这次安装授权票据已过期或已经完成绑定，系统不再使用旧票据。请重新从 Shopify 打开应用或从我的店铺发起连接。', steps: ['重新打开 Shopify 应用', '或在“我的店铺”重新连接'], escalate: false },
  STATE_INVALID: { scene: 'Shopify 授权 state 无效', reply: '授权回调的 state 校验失败，系统已拒绝本次连接，避免伪造回调。请重新发起授权。', steps: ['重新从我的店铺或 Shopify 应用发起连接'], escalate: false },
  STATE_EXPIRED: { scene: 'Shopify 授权 state 已过期', reply: '授权请求超过有效期，系统已拒绝本次连接。请重新发起授权。', steps: ['重新发起授权', '在 15 分钟内完成 Shopify 授权'], escalate: false }
,
  APP_NOT_FOUND: { scene: '推荐清单里没有这个 APP', reply: '这个 APP 不在平台推荐清单中，系统没有记录任何安装状态。请从推荐清单选择条目。', steps: ['打开我的店铺 → 推荐 Shopify APP 安装清单', '选择清单内 APP 重试'], escalate: false },
  APP_STATUS_INVALID: { scene: 'APP 安装状态不支持', reply: '安装状态只能是未开始、已安装或暂不需要，系统没有修改记录。', steps: ['重新选择正确状态', '保存后再试'], escalate: false },
  VAULT_VERIFY_FAILED: { scene: '店铺授权未通过验证', reply: '授权暂时无法验证，请核对店铺和授权范围后重新连接。', steps: ['确认店铺归属', '重新授权'], escalate: true },
  SHOPIFY_GRAPHQL_FAILED: { scene: '店铺操作未核实', reply: '尚未获得有效的店铺回执，请先检查后台，避免重复创建。', steps: ['核对店铺后台状态', '检查授权'], escalate: true },
  HANDLE_CONFLICT: { scene: '商品网址已被占用', reply: '未确认该商品归属，已停止写入。请在店铺后台核对商品网址。', steps: ['确认原商品', '修改商品网址并重新签收'], escalate: false },
  APP_REQUIRED: { scene: '连接器状态不能手动修改', reply: '请在“我的店铺”完成 Shopify 一键连接。', steps: ['打开我的店铺', '点击 Shopify 一键连接并授权'], escalate: false },
  DISTRIBUTION_TITLE_REQUIRED: { scene: '分发包缺少标题', reply: '创建分发包必须填写内容标题，系统没有生成任何平台文案。', steps: ['填写文章或商品标题', '重新生成分发包'], escalate: false },
  DISTRIBUTION_CHANNEL_REQUIRED: { scene: '分发包未选择渠道', reply: '至少选择一个分发渠道才能生成文案，系统没有创建记录。', steps: ['勾选至少一个渠道', '重新生成'], escalate: false },
  DISTRIBUTION_SCHEDULE_INVALID: { scene: '分发包排期时间不正确', reply: '排期时间格式无法识别，系统没有创建分发包。请选择有效的计划发布时间。', steps: ['重新选择发布时间', '保存分发包'], escalate: false },
  DISTRIBUTION_NOT_FOUND: { scene: '分发包不存在', reply: '没有找到这个分发包，或它不属于当前账号，系统没有修改任何记录。', steps: ['刷新内容分发页面', '确认当前账号'], escalate: false },
  DISTRIBUTION_EXTERNAL_URL_REQUIRED: { scene: '标记已发布缺少外部链接', reply: '标记已发布必须填写实际发布后的公网链接，系统没有把该渠道记为已发布。', steps: ['复制文案到平台发布', '把发布后的链接填回系统'], escalate: false },
  LANDING_TEMPLATE_REQUIRED: { scene: '落地页没有选择有效模板', reply: '请选择行业模板库中的有效模板，系统没有保存落地页。', steps: ['打开行业落地页', '选择一个行业模板后保存'], escalate: false },
  LANDING_NOT_FOUND: { scene: '落地页不存在', reply: '没有找到这个落地页，或它不属于当前账号，系统没有做任何修改。', steps: ['刷新落地页列表', '确认当前登录账号'], escalate: false },
  LANDING_SLUG_INVALID: { scene: '落地页网址短名不正确', reply: '落地页网址短名必须包含英文字母或数字，系统没有保存。', steps: ['填写英文/数字短名', '重新保存'], escalate: false },
  LANDING_SLUG_TAKEN: { scene: '落地页网址短名已被占用', reply: '这个公开短名已被其他页面使用，系统没有覆盖。请换一个短名后重试。', steps: ['修改页面网址短名', '重新保存'], escalate: false },
  SHOPIFY_PAGES_FAILED: { scene: '读取 Shopify 页面失败', reply: '系统无法读取店铺已有页面，未执行落地页发布。请检查店铺连接与内容写入权限。', steps: ['确认 Guixin Connector 已连接', '确认已授予内容写入权限', '重新发布'], escalate: true },
  LANDING_PUBLISH_FAILED: { scene: '落地页发布到 Shopify 失败', reply: 'Shopify 拒绝了页面写入或连接凭证不可用，系统没有把落地页标记为已发布到 Shopify。请检查域名、连接与内容权限。', steps: ['确认店铺域名正确', '确认已连接 Guixin Connector', '重试发布'], escalate: true },
  SCHEMA_TITLE_REQUIRED: { scene: '生成商品结构化数据缺少标题', reply: '商品没有标题，系统无法生成有效的商品结构化数据预览。请先补齐商品标题。', steps: ['打开我的商品', '补齐商品标题后重试'], escalate: false },
  DISTRIBUTION_URL_INVALID: { scene: '分发原文链接无效', reply: '原文链接必须是以 https:// 开头的公网地址，系统没有生成分发包。请检查链接后重试。', steps: ['填写完整的 https 原文链接', '重新生成分发包'], escalate: false },
  LANDING_URL_INVALID: { scene: '落地页链接或图片地址无效', reply: '主图或按钮链接必须是 https 公网地址（主图也可用 /uploads/ 平台图片），系统没有保存这次修改。', steps: ['改成 https 地址或留空按钮链接', '重新保存落地页'], escalate: false },
  THEME_PACKAGE_UNKNOWN: { scene: '主题包不存在', reply: '选择的主题包不在平台主题包目录中，系统没有创建或修改交付项目。请从可用主题包列表选择。', steps: ['刷新交付项目页面', '重新选择主题包后保存'], escalate: false },
  THEME_LOCAL_VALIDATION_FAILED: { scene: '主题包文件检查未通过', reply: '主题包文件不完整或结构校验失败，系统没有解析凭证也没有写入 Shopify。请先修复主题包并重新校验。', steps: ['运行主题校验并修复错误', '重新安装主题包'], escalate: true },
  RESPONSE_TOO_LARGE: { scene: '抓取页面内容过大', reply: '这个页面返回的内容超过安全体积上限，系统没有继续解析该页面，也没有把未读内容算作通过。请检查页面是否加载了异常大体积的内联内容后重试。', steps: ['检查页面是否有异常大的内联脚本或图片数据', '稍后重新运行体检'], escalate: false },
  PRIMARY_DOMAIN_UNVERIFIED: { scene: '店铺主域名尚未验证', reply: '系统还没有回读到已启用 HTTPS 的自有主域名，无法抓取真实店面或生成规范地址。请先在 Shopify 绑定并启用自有域名，再重新自动检查。', steps: ['在 Shopify 连接自有域名并启用 HTTPS', '回到交付项目执行自动检查', '再运行搜索可见度体检'], escalate: false },
  FETCH_REQUIRED: { scene: '缺少页面抓取能力', reply: '当前运行环境没有可用的页面抓取实现，系统没有生成体检报告。请联系平台负责人检查服务配置。', steps: ['联系平台负责人检查服务配置', '稍后重试'], escalate: true },
  NOT_HTML: { scene: '页面返回的不是可体检的网页', reply: '目标地址返回的不是 HTML 页面（可能是重定向、接口或错误页），系统已把该页面标为未审计，没有伪造得分。请确认 Shopify 页面已公开可访问。', steps: ['在浏览器打开该页面确认可访问', '检查 Shopify 密码保护与页面状态', '重新运行体检'], escalate: false },
  STORE_PASSWORD_PROTECTED: { scene: '店铺开启密码保护', reply: '公开抓取看到的是 Shopify 密码页，不是真正店面，系统已把所有页面标为未审计。请先在 Shopify 关闭密码保护或仅对内部预览使用，再重新体检。', steps: ['到 Shopify 在线商店 → 偏好设置检查密码保护', '关闭密码保护并确认页面公开', '重新运行体检'], escalate: false },
  THEME_COPY_REQUIRED: { scene: '还没有可写入的未发布主题副本', reply: '系统必须先有交付主题的未发布副本，才能安全挂载结构化数据片段。请先安装完整主题包或写入未发布副本，不要直接改线上主题。', steps: ['先安装完整主题包到未发布副本', '再写入结构化数据片段', '预览确认后再手动发布'], escalate: false },
  THEME_LAYOUT_MISSING: { scene: '主题缺少页面骨架文件', reply: '目标主题没有 layout/theme.liquid，系统无法安全挂载结构化数据片段，也没有改动主题。请先安装完整主题包后再重试。', steps: ['重新安装完整主题包', '再写入结构化数据片段'], escalate: false },
  THEME_LAYOUT_INVALID: { scene: '主题页面骨架不完整', reply: '目标主题的 layout/theme.liquid 缺少页面头部结束标记，系统没有改动主题。请重新安装完整主题包或检查主题文件后再试。', steps: ['检查主题包完整性', '重新安装未发布主题副本'], escalate: true },
  PAGE_METAFIELD_INVALID: { scene: '页面搜索或结构化数据未回读', reply: 'Shopify 没有回读刚刚提交的页面搜索或结构化数据字段，系统没有把这页算作完成。请检查内容写入权限和页面状态后重试。', steps: ['确认已授予内容写入权限', '检查 Shopify 页面是否被拒绝修改', '重新生成页面'], escalate: false },
  PLAN_INVALID: { scene: '套餐取值不支持', reply: '选择的套餐不在平台支持清单内，系统没有修改账号套餐。请从启航版/成长版/旗舰版中选择。', steps: ['刷新平台管理页', '重新选择支持的套餐后保存'], escalate: false },
  PLAN_LIMIT_LANDING_PAGES: { scene: '落地页数量已到套餐上限', reply: '当前套餐的落地页数量已经用完，系统没有继续创建。可以升级套餐，或先删除不再使用的落地页。', steps: ['查看套餐与用量', '升级套餐或整理已有落地页'], escalate: false },
  PLAN_LIMIT_DISTRIBUTION_ITEMS: { scene: '内容分发数量已到套餐上限', reply: '当前套餐的内容分发记录已经用完，系统没有继续创建。可以升级套餐，或先删除不需要的分发记录。', steps: ['查看套餐与用量', '升级套餐或整理已有内容分发'], escalate: false },
  RETROSPECTIVE_CONTENT_REQUIRED: { scene: '复盘内容为空', reply: '复盘至少要写一条本期结论或下一步动作，系统没有保存空记录。', steps: ['写下本期发现或下一步动作', '重新保存复盘'], escalate: false },
  RETROSPECTIVE_PERIOD_INVALID: { scene: '复盘周期或日期不正确', reply: '复盘周期只能选本周、本月或自定义，起止日期要符合 YYYY-MM-DD 且开始不能晚于结束。', steps: ['重新选择复盘周期', '检查起止日期', '重新保存'], escalate: false },
  RETROSPECTIVE_CONTENT_TOO_LONG: { scene: '复盘内容超过长度上限', reply: '复盘总结或分项记录太长，系统没有保存。请删减到页面提示的字数以内。', steps: ['精简复盘内容', '重新保存'], escalate: false },
  AUTH_NOT_CONFIGURED: { scene: '独立账号服务尚未配置', reply: '平台还没有配置独立账号服务，系统没有创建或登录账号。请联系平台负责人完成账号服务配置。', steps: ['确认服务器已配置独立账号服务', '刷新页面重试'], escalate: true },
  AUTH_SERVICE_UNAVAILABLE: { scene: '账号服务暂时连不上', reply: '账号服务暂时不可用，系统没有假装注册或登录成功。请稍后重试。', steps: ['检查网络', '稍后再试'], escalate: false },
  AUTH_SERVICE_ERROR: { scene: '账号服务返回异常', reply: '账号服务没有返回可用结果，请稍后重试；多次失败请联系平台负责人。', steps: ['稍后重试', '仍失败联系平台负责人'], escalate: false },
  AUTH_PROVIDER_SUPABASE: { scene: '当前站点使用独立账号', reply: '当前站点使用独立账号，不再接受其他站点的登录票据或旧验证码。请直接在本站登录、注册或找回密码。', steps: ['返回本站登录页', '使用本站注册邮箱和密码'], escalate: false },
  AUTH_PROVIDER_LOCAL: { scene: '当前站点未启用独立邮箱确认', reply: '当前站点不是独立账号模式，请使用本站原有的验证方式。', steps: ['返回登录页', '按页面提示完成验证'], escalate: false },
  PLAN_SERVICE_DENIED: { scene: '套餐服务不可用或工单状态已改变', reply: '请刷新套餐页面，核对当前套餐、剩余次数和工单状态。商家确认前，平台不能代为验收。', steps: ['查看当前权益和正在处理的申请', '按最新工单状态操作或申请在线支持'], escalate: false },
  TEAM_ONLY: { scene: '仅限内测团队邮箱', reply: '注册和邮件服务仅限内测团队。已有 GLOBAL 账号可用密码登录，访客可先免登录体验。', steps: ['确认使用受邀邮箱', '联系平台负责人核对内测名单或打开免登录体验'], escalate: false },
  ACCOUNT_CONFLICT: { scene: '同一邮箱存在多个旧账号或身份绑定冲突', reply: '这个邮箱在平台里对应多个账号，或已经绑定过其他登录身份，系统没有自动合并或授权。请联系平台负责人核对后处理。', steps: ['核对当前登录邮箱', '联系平台负责人合并或解绑旧账号'], escalate: true },
  ACCOUNT_MIGRATION_REQUIRED: { scene: '旧账号尚未绑定独立账号', reply: '这个账号还没有绑定独立账号，不能直接发送找回密码邮件。请让商家先用同一邮箱在登录页完成注册并确认邮箱，绑定后再操作。', steps: ['让商家打开登录页用同一邮箱注册', '点击邮箱里的确认链接完成绑定', '由平台负责人重新发送找回密码邮件'], escalate: false },
  LANGUAGE_UNSUPPORTED: { scene: '所选语言不在联合国六种官方语言内', reply: '平台只支持阿拉伯语、中文、英语、法语、俄语、西班牙语六种联合国官方语言，系统没有保存或生成其他语种内容。', steps: ['重新选择六种官方语言之一', '再保存或生成内容'], escalate: false },
  INVALID_XLSX: { scene: 'Excel 文件无法读取', reply: '上传的文件不是可读取的 .xlsx 表格，系统没有导入任何商品。请下载平台模板填写后重新上传。', steps: ['下载 demo-catalog-template.xlsx 模板', '填写商品工作表后保存为 .xlsx', '重新导入'], escalate: false },
  EMPTY_SHEET: { scene: 'Excel 缺少商品工作表或表头', reply: '表格里没有「商品」工作表或第一行表头为空，系统没有导入商品。请使用平台模板。', steps: ['下载平台模板', '在「商品」工作表填写商品行', '重新导入'], escalate: false },
  DUPLICATE_HEADER: { scene: 'Excel 表头有重复列名', reply: '商品表头存在重复列名，系统无法判断该读哪一列，没有导入任何商品。请恢复平台模板表头后重试。', steps: ['核对「商品」工作表第一行表头', '删除重复列或重新下载模板', '重新导入'], escalate: false },
  HEADERS_MISSING: { scene: 'Excel 缺少必需列', reply: '商品表缺少 title、sku 或 price_usd 等必需列，系统没有导入任何商品。请使用最新平台模板。', steps: ['下载最新模板', '不要删除或改名必需列', '重新填写并导入'], escalate: false },
  NO_PRODUCTS: { scene: 'Excel 没有商品数据行', reply: '表格里只有表头，没有可导入的商品行，系统没有创建任何草稿。', steps: ['在表头下逐行填写商品', '重新导入'], escalate: false },
  TOO_MANY_ROWS: { scene: 'Excel 单次商品行数过多', reply: '单次最多导入 200 行商品，系统没有导入。请分批上传。', steps: ['把商品分成多份表格', '每份不超过 200 行后逐一导入'], escalate: false },
  TITLE_TOO_LONG: { scene: '商品标题过长', reply: '商品标题超过 255 字符，系统没有导入该行。请精简后重试。', steps: ['精简商品标题', '重新导入该行'], escalate: false },
  PRICE_INVALID: { scene: '商品售价无效', reply: '售价必须是大于 0 的数字，系统没有导入该行。请检查 price_usd 列。', steps: ['在 price_usd 填大于 0 的数字', '重新导入'], escalate: false },
  INVENTORY_INVALID: { scene: '商品库存无效', reply: '库存必须是非负整数，系统没有导入该行。请检查 inventory 列。', steps: ['在 inventory 填 0 或正整数', '重新导入'], escalate: false },
  SEO_TITLE_TOO_LONG: { scene: '商品搜索标题过长', reply: '搜索标题超过 70 字符，系统没有导入该行。请精简 seo_title 列。', steps: ['把 seo_title 精简到 70 字符以内', '重新导入'], escalate: false },
  SEO_DESCRIPTION_TOO_LONG: { scene: '商品搜索描述过长', reply: '搜索描述超过 200 字符，系统没有导入该行。请精简 meta_description 列。', steps: ['把 meta_description 精简到 200 字符以内', '重新导入'], escalate: false },
  HANDLE_INVALID: { scene: '商品网址 handle 无效', reply: 'handle 只能使用小写英文、数字和连字符，系统没有导入该行。请填写或修正 handle 列。', steps: ['在 handle 填小写英文/数字/连字符', '重新导入'], escalate: false },
  IMAGE_ALT_MISSING: { scene: '图片缺少英文说明', reply: '商品图片已保留，但缺少图片说明，系统已提示。请在导入后补充图片说明再上传店铺。', steps: ['打开我的商品编辑搜索信息', '补充图片说明后再提交审稿'], escalate: false },
  LOCAL_IMAGE_NOT_UPLOADED: { scene: '本地图片不会随 Excel 上传', reply: 'Excel 里的本地图片文件名无法直接上传到店铺，系统只导入了商品文字资料，没有假装图片已上传。', steps: ['用原图建品上传图片，或在 images 列填写 https 图片地址', '核对商品图片后再提交'], escalate: false },
  FILE_REQUIRED: { scene: '没有选择 Excel 文件', reply: '没有收到要导入的 Excel 文件，系统没有执行导入。请选择文件后重试。', steps: ['点击选择 Excel 文件', '确认后重新导入'], escalate: false },
  INVALID_FILE: { scene: '上传文件不是有效表格', reply: '文件内容无法识别为 Excel 数据，系统没有导入任何商品。请使用 .xlsx 模板文件。', steps: ['下载平台 .xlsx 模板', '填写后重新上传'], escalate: false },
  FILE_TOO_LARGE: { scene: 'Excel 文件过大', reply: 'Excel 文件超过 5 MB 上限，系统没有读取或导入。请精简或分批上传。', steps: ['拆分商品表格', '压缩图片或移除无关内容后重试'], escalate: false },
  DUPLICATE_IN_FILE: { scene: '商品 SKU 或 handle 重复', reply: '这一行的 SKU 或 handle 与已有商品或本表前面的行重复，系统没有覆盖原商品。请核对后修改。', steps: ['检查 sku 与 handle 是否重复', '修改后重新导入'], escalate: false },
  COLLECTION_HANDLE_REQUIRED: { scene: '集合更新缺少 handle', reply: '更新已有集合必须填写 Shopify 中已存在的集合 handle；平台不会自动新建集合。', steps: ['到 Shopify 后台复制已有集合的 handle', '填写后重新更新'], escalate: false },
  COLLECTION_NOT_FOUND: { scene: '要更新的集合不存在', reply: '没有找到这个 handle 对应的已有 Shopify 集合，平台不会自动新建集合，也没有修改任何内容。', steps: ['核对集合 handle', '如尚未创建，请先在 Shopify 后台创建集合'], escalate: false },
  INVALID_URL: { scene: '供应商链接无效', reply: '请输入 http/https 的公开商品链接，且链接不能包含账号密码。', steps: ['检查链接格式', '重新粘贴公开商品页链接'], escalate: false },
  EMPTY_HTML: { scene: '粘贴的页面内容为空', reply: '没有收到可解析的页面内容，系统没有创建商品草稿。', steps: ['在商品页复制页面 HTML', '重新粘贴并提交'], escalate: false },
  QUERY_REQUIRED: { scene: '外部可见度查询词为空', reply: '请填写真实查询词后再检查，系统不会用空查询伪造收录结果。', steps: ['填写查询词', '重新检查'], escalate: false },
  SSRF_BLOCKED: { scene: '链接指向本机或内网', reply: '为保护服务器安全，不能抓取本机、内网或解析到私有地址的链接。请使用公开互联网商品页。', steps: ['换用公开链接', '或粘贴页面 HTML'], escalate: false },
  DNS_FAILED: { scene: '链接域名无法解析', reply: '这个链接的域名无法解析，系统没有抓取也没有创建草稿。请检查链接是否拼写正确。', steps: ['核对域名', '重新提交'], escalate: false },
  FETCH_FAILED: { scene: '抓取供应商页面失败', reply: '抓取供应商页面失败或超时，系统没有创建商品草稿，也没有伪造数据。可以稍后重试或粘贴页面 HTML。', steps: ['检查网络后重试', '或粘贴页面 HTML'], escalate: false },
  FETCH_BLOCKED: { scene: '供应商页面要求登录或验证码', reply: '供应商页面返回 401/403/429，通常需要登录、验证码或反爬验证。平台不会绕过这些限制；请自己打开页面并粘贴 HTML，或手动录入商品资料。', steps: ['在浏览器打开商品页', '复制页面 HTML 粘贴到导入框', '或手动录入'], escalate: false },
  TOO_MANY_REDIRECTS: { scene: '供应商页面跳转次数过多', reply: '页面跳转超过上限，系统已停止抓取，没有创建草稿。请粘贴最终商品页的链接或 HTML。', steps: ['复制最终商品页链接', '重新导入'], escalate: false },
  PARSE_FAILED: { scene: '页面没有可识别的商品信息', reply: '页面里没有识别到商品标题或描述，可能不是商品页或需要登录。系统没有编造内容；请粘贴页面 HTML 或手动填写。', steps: ['确认是商品详情页', '粘贴商品页 HTML 或手动录入'], escalate: false },
  URL_REQUIRED: { scene: '导入供应商商品缺少链接', reply: '请粘贴供应商商品链接，或粘贴页面 HTML 后再导入。', steps: ['填写商品链接或 HTML'], escalate: false },
  EMPTY_SELECTION: { scene: '批量自动上架未选择商品', reply: '请至少选择一个草稿商品后再执行批量自动上架。', steps: ['勾选或筛选商品后重试'], escalate: false },
  BATCH_TOO_LARGE: { scene: '批量自动上架数量过多', reply: '单次最多处理 50 个商品，请分批执行，系统未开始处理。', steps: ['分批选择商品', '每次不超过 50 个'], escalate: false },
  AUTO_PUBLISH_NOT_ENABLED: { scene: '店铺未开启自动发布', reply: '该店铺当前是仅草稿模式，不能无人值守对买家发布。请到“我的店铺”把上架方式改为上传并对买家发布，或选择仅自动提交草稿。', steps: ['打开我的店铺', '修改上架设置并保存', '重新执行'], escalate: false },
  PHOTO_REQUIRES_MANUAL: { scene: '原图建品不能直接自动发布', reply: '原图建品涉及商家图片和真实店铺授权核对，不能直接进入无人值守发布，请先完成原图建品的审核流程。', steps: ['在原图建品流程核对图片', '完成签收后再提交'], escalate: false },
  TITLE_INVALID: { scene: '商品标题长度不合格', reply: '自动上架要求商品标题 5-140 个字符，当前不合格，系统没有提交该商品。', steps: ['修改标题长度', '重新执行'], escalate: false },
  DESCRIPTION_REQUIRED: { scene: '商品描述不足', reply: '自动上架要求商品有真实描述；描述为空或过短的商品不会自动提交。', steps: ['补充商品描述', '重新执行'], escalate: false },
  IMAGE_REQUIRED: { scene: '自动上架缺少商品图片', reply: '自动发布至少需要一张商品图片。请先补充图片，或只对已有图片的商品执行自动上架。', steps: ['补充商品图片', '重新执行'], escalate: false },
  AUTO_APPROVE_FAILED: { scene: '自动签收失败', reply: '系统未能为这个商品生成自动签收记录，未提交 Shopify，请查看原因后重试。', steps: ['查看失败原因', '修正商品资料后重试'], escalate: true },
  AUTH_FAILED: { scene: '外部 AI 搜索服务认证失败', reply: '外部可见度服务凭证认证未通过（HTTP 401），没有取得任何结果，也不会伪造引用。请检查平台配置的官方 API 凭证。', steps: ['检查对应官方 API 密钥', '更新环境变量后重试'], escalate: true }
};

// ---------- 检索 ----------
function tokenize(q) {
  const s = String(q || '').trim().toLowerCase();
  if (!s) return [];
  const parts = s.split(/[\s,，。、;；:：/\\|]+/).filter(Boolean);
  const out = [];
  for (const p of parts) { out.push(p); if (p.length >= 2) out.push(p.slice(0, 2)); }
  return Array.from(new Set(out));
}

// 真实关键词评分检索
function search(query, opts) {
  opts = opts || {};
  const tokens = tokenize(query);
  const cat = opts.cat;
  const list = ARTICLES.filter(a => !cat || a.cat === cat);
  if (!tokens.length) {
    return { ok: true, query: query || '', total: list.length, results: list.map(a => ({ id: a.id, cat: a.cat, title: a.title, score: 0, excerpt: excerpt(a) })) };
  }
  const scored = [];
  for (const a of list) {
    const hay = (a.title + ' ' + a.tags.join(' ') + ' ' + a.body + ' ' + a.cat).toLowerCase();
    let score = 0;
    for (const t of tokens) {
      let c = 0, idx = 0;
      while ((idx = hay.indexOf(t, idx)) !== -1) { c++; idx += t.length; }
      if (!c) continue;
      const inTitle = a.title.toLowerCase().includes(t) ? 3 : 0;
      const inTags = a.tags.some(x => x.toLowerCase().includes(t)) ? 2 : 0;
      score += c + inTitle + inTags;
    }
    if (score > 0) scored.push({ id: a.id, cat: a.cat, title: a.title, score, excerpt: excerpt(a) });
  }
  scored.sort((x, y) => y.score - x.score);
  return { ok: true, query: query || '', total: scored.length, results: scored };
}

function excerpt(a) {
  const t = a.body.replace(/\s+/g, ' ').trim();
  return t.length > 140 ? t.slice(0, 140) + '…' : t;
}

function get(id) {
  const a = ARTICLES.find(x => x.id === id);
  return a ? { ok: true, article: a } : { ok: false, code: 'NOT_FOUND', msg: '未找到条目：' + id };
}

function list(cat) {
  const arr = cat ? ARTICLES.filter(a => a.cat === cat) : ARTICLES;
  return { ok: true, total: arr.length, articles: arr.map(a => ({ id: a.id, cat: a.cat, title: a.title, tags: a.tags })) };
}

function categories() {
  const m = {};
  for (const a of ARTICLES) { (m[a.cat] = m[a.cat] || []).push(a.id); }
  return { ok: true, categories: m };
}

// 客服话术：按错误码取（支持模板占位替换）
// ------------------------------------------------------------
// 反假象硬规则：任何客服回复都不得把 {price} / {hits} 这类模板占位符，
// 或"命中词：。"这种空明细发给用户。缺失变量一律换成「如实说明取不到、
// 并指出去哪里查」的文字；若模板出现未登记的变量，宁可整条拒绝输出，
// 也绝不把模板原文当答复。占位符一旦外泄，看起来是话术，实际是残次品。
// ------------------------------------------------------------
// 每句话术的「人话标题」：界面上给用户选情况时用。
// 技术化的 scene 不能直接上屏 —— 用户要看到的是「我遇到了什么事」。
const SCRIPT_LABELS = {
  AUTH: '登录时账号或密码不对',
  BAD_HEADER: '访问方式不正确',
  BAD_JSON: '提交的内容格式坏了',
  AI_REVIEW_UNAVAILABLE: '智能审稿没接通，本次只做了自动检查和人工复核',
  BAD_MODEL_OUTPUT: 'AI 写出来的内容不能用，系统已丢弃',
  BAD_OLD_PASSWORD: '改密码时当前密码填错了',
  BAD_TRANSITION: '这一步现在的状态做不了（比如还没建单就想发货）',
  BAD_URL: '收款码图片地址填错了',
  BLOCKED: '内容里有不能卖的东西，被拦下了',
  BOUNDARY_VIOLATION: '想改不属于自己的数据，被拒绝了',
  CONCLUSION_FIELDS_FORBIDDEN: '结论由系统自己算，不接受外部指定',
  CONTEXT_NOT_FOUND: '找不到这条操作说明',
  CONTEXT_REQUIRED: '关键操作没写原因，被拦住了',
  CONTRACT_VIOLATION: '填写的内容不符合要求',
  CONFIRM_REQUIRED: '签收前还需要本人再确认一次',
  EMPTY: '有必填项没填',
  EMPTY_OUTPUT: '这次没生成出内容',
  EXAMPLE_TEMPLATE: '导入的是示例内容，不是真实数据',
  EXISTS: '这条已经存在，不用重复添加',
  EXPIRED: '服务到期了',
  FORBIDDEN: '没有权限看或改别人的数据',
  GOVERNANCE_BLOCKED: '上架前的检查没通过',
  HOST_NOT_ALLOWED: '不是从主程序打开的界面',
  HOST_REQUIRED: '不是从主程序打开的界面',
  INTERNAL: '系统内部出了点问题，请重试',
  INVALID: '填写的内容不符合要求',
  LOCKED: '账号被锁住了，暂时不能用',
  MISSING_CARRIER_OR_SERVICE: '这个包里没算运费（没选物流或没填重量）',
  NEED_INDEPENDENT_REVIEWER: '审稿人不能是提交人自己',
  NETWORK: '连不上系统',
  NOT_AUTHORIZED: '服务还没开通',
  NOT_FOUND: '找不到这条记录',
  PRODUCT_NAME_MISSING: '商品还没填名称',
  SKU_MISSING: '商品还没有规格',
  SKU_INVALID: '商品规格信息不完整',
  SKU_DUPLICATE: '商品规格重复了',
  FACT_INCOMPLETE: '资料项没填完整',
  FACT_SKU_UNKNOWN: '资料挂错了商品规格',
  FACT_SOURCE_MISSING: '这条资料没有来源',
  FACT_EVIDENCE_MISSING: '这条资料没有证据',
  FACT_DATE_INVALID: '资料日期格式不对',
  FACT_EXPIRED: '资料过期了',
  FACT_CONFLICT: '同一商品有两个不同说法',
  DECISION_INVALID: '客户确认结果不合法',
  PRODUCT_INVALID: '商品资料还没通过检查',
  PRODUCT_NOT_FOUND: '找不到这个商品',
  INQUIRY_NOT_FOUND: '找不到这次询价',
  QUOTE_BLOCKED: '这次报价还不能出',
  QUOTE_NOT_FOUND: '找不到这份报价',
  QUOTE_REQUIRED: '这份确认没绑定报价',
  QUOTE_MISMATCH: '报价编号对不上',
  QUOTE_NOT_SENDABLE: '报价还不能发',
  QUOTE_VERSION_MISMATCH: '这不是最新版本',
  QUOTE_EXPIRED: '报价过期了',
  SETTLEMENT_EVIDENCE_REQUIRED: '没有结算凭证',
  EXPERIMENT_VARIANTS_REQUIRED: '内容实验版本不够',
  EXPERIMENT_NOT_FOUND: '内容实验找不到了',
  FOLLOWUP_REASON_REQUIRED: '回访没写原因',
  FOLLOWUP_NOT_FOUND: '回访任务找不到了',
  FOLLOWUP_STATUS_INVALID: '回访状态不对',
  ECONOMICS_INVALID: '经营账数字不合法',
  BATCH_EMPTY: '服务批次是空的',
  BATCH_NOT_FOUND: '服务批次找不到了',
  BATCH_TASK_NOT_FOUND: '批次任务找不到了',
  RECIPE_NOT_FOUND: '内容配方找不到了',
  PUBLISH_STATUS_INVALID: '发布状态不对',
  PUBLISH_URL_REQUIRED: '还没填发布链接',
  EVENT_TYPE_INVALID: '事件类型不对',
  INQUIRY_TEXT_REQUIRED: '询盘内容是空的',
  INQUIRY_STATUS_INVALID: '询盘状态不对',
  QUOTE_LOCKED: '这个版本已经锁定',
  ALREADY_ACCEPTED: '这个版本已经确认过',
  CONFIRM_NOT_FOUND: '确认链接无效',
  CONFIRM_EXPIRED: '确认链接过期了',
  OWNER_REQUIRED: '缺少商家账号',
  SHOPIFY_NOT_CONFIGURED: 'Shopify 还没配置商家凭证',
  SHOPIFY_WEBHOOK_SECRET_MISSING: 'Shopify Webhook 密钥没配',
  SHOPIFY_HMAC_MISSING: 'Shopify Webhook 没带签名',
  SHOPIFY_HMAC_INVALID: 'Shopify Webhook 签名不对',
  SHOPIFY_CREDENTIAL_REF_REQUIRED: 'Shopify 连接缺凭证引用',
  SHOPIFY_EVENT_ID_REQUIRED: 'Shopify 事件缺 ID',
  SHOPIFY_CLIENT_REQUIRED: 'Shopify 同步缺客户端',
  SHOPIFY_NOT_CONNECTED: 'Shopify 店铺还没连接',
  SHOPIFY_PUBLICATIONS_FAILED: 'Shopify 渠道读取失败',
  SHOPIFY_NOT_READY: 'Shopify 连接未就绪',
  PORTAL_ACCOUNT_REQUIRED: '需要门户邮箱账号',
  NOT_SHOPIFY: '商品不属于 Shopify',
  APPROVAL_REQUIRED: '商品尚未双签',
  APPROVAL_EXPIRED: '商品审核已失效',
  SHOPIFY_STORE_REQUIRED: 'Shopify 店铺未归属',
  SHOPIFY_STORE_MISMATCH: 'Shopify 店铺域名不一致',
  SHOPIFY_SYNC_FAILED: 'Shopify 事件同步失败',
  EVENT_NOT_FOUND: '找不到这条通知事件',
  SHOPIFY_PRODUCT_ID_REQUIRED: '商品通知缺远端 ID',
  SHOPIFY_STORE_OR_ID_REQUIRED: '商品删除通知缺店铺或 ID',
  SHOPIFY_ORDER_ID_REQUIRED: '订单通知缺远端 ID',
  SHOPIFY_ORDER_NOT_FOUND: '退款/履约对应订单不在台账',
  SHOPIFY_ORDER_AMOUNT_INVALID: '订单金额无效',
  OWNER_OR_SHOP_REQUIRED: '同步事件缺商家或店铺',
  NO_CONNECTION: '没有可对账的店铺连接',
  USE_SHOPIFY_QUEUE: '请走 Shopify 真实刊登',
  UPLOAD_INVALID: 'Shopify 商品资料不完整',
  LIVE_CHANGE_REVIEW_REQUIRED: '在线商品变更需复核',
  SHOPIFY_MEDIA_PROCESSING: 'Shopify 图片处理中',
  SHOPIFY_QUEUE_FULL: 'Shopify 待处理任务已满',
  SHOPIFY_JOB_RUNNING: '商品正在上传 Shopify',
  LIMIT_EXCEEDED: '批量工作区数量超过上限',
  MODEL_UNAVAILABLE: '内容生成服务不可用',
  TARGET_UNSUPPORTED: '写入类型不支持',
  PUSH_UNAVAILABLE: 'Shopify 草稿写入服务不可用',
  PUBLISHED_UNEXPECTED: '远端内容状态不是未发布',
  NOT_IMPLEMENTED: '这项功能还没做好',
  NO_CREDENTIAL: '对外对接还没开通',
  EXTERNAL_FAILED: '外部申报通道请求失败',
  EXTERNAL_REJECTED: '外部申报通道返回错误',
  EXTERNAL_RECEIPT_INVALID: '外部响应缺少有效官方回执',
  NO_FAILED_ATTEMPT: '没有可重试的失败申报记录',
  INVALID_RESPONSE_BODY: '外部响应格式无法识别',
  CEB_FIELDS_MISSING: '9610 清单必填资料不完整',
  PINGPONG_AUTH_FAILED: 'PingPong 授权验证失败',
  PINGPONG_SIGNATURE_INVALID: 'PingPong 报文验签失败',
  PINGPONG_API_ERROR: 'PingPong 终端接口返回业务错误',
  PINGPONG_RATE_LIMITED: 'PingPong 请求限流',
  PINGPONG_UNAVAILABLE: 'PingPong 服务不可用',
  IDENTITY_NOT_CONFIGURED: '门户服务尚未配置',
  IDENTITY_EMAIL_REQUIRED: '账号未绑定有效邮箱',
  IDENTITY_UNAVAILABLE: '门户服务暂时不可用',
  IDENTITY_ERROR: '门户服务返回错误',
  SFTP_CONFIG_INCOMPLETE: 'PingPong SFTP 尚未配置完整',
  SFTP_ENVIRONMENT_MISMATCH: 'PingPong 账号与 SFTP 环境不一致',
  FX_RATE_REQUIRED: '自动拉取对账缺少有效汇率',
  SFTP_FAILED: 'PingPong SFTP 连接或下载失败',
  SFTP_TIMEOUT: 'PingPong SFTP 连接超时',
  SFTP_ARCHIVE_INVALID: 'PingPong 对账文件无法解析',
  YUNEXPRESS_AUTH_FAILED: '云途凭证或签名验证失败',
  YUNEXPRESS_RATE_LIMITED: '云途请求过于频繁',
  YUNEXPRESS_UNAVAILABLE: '云途服务暂时不可用',
  YUNEXPRESS_API_ERROR: '云途服务返回业务错误',
  CEB_RECEIPT_PENDING: '回执尚未到达海关入库状态',
  CEB_SIGNATURE_FAILED: '电子签名未完成',
  RECEIPT_NO_MISSING: '外部响应缺少官方回执号',
  OFFICIAL_STATUS_INVALID: '外部回执状态不可接受',
  SOURCE_REQUIRED: '请填写写作资料',
  VISUAL_REQUIRED: '请补充图片线索',
  PREPAYMENT_STAGE_BLOCKED: '店铺验收授权未生效',
  QUESTION_REQUIRED: '请先填写买家问题',
  EXISTING_REQUIRED: '请先填写要润色的文字',
  TYPE_UNSUPPORTED: '内容类型暂不支持',
  FIELD_UNSUPPORTED: '这一项不适用于当前内容',
  MODE_UNSUPPORTED: '请选择生成或润色',
  MODEL_FAILED: '写作服务没有返回结果',
  KEY_REQUIRED: '还没填自己的模型 Key',
  KEY_REJECTED: '模型 Key 被服务商拒绝',
  ACCOUNT_UNVERIFIED: '收款账户还没验证',
  PLAN_LIMIT_STORES: '店铺数已到套餐上限',
  PLAN_LIMIT_USERS: '用户数已到套餐上限',
  QUOTA_TEXT_EXCEEDED: '本月文本生成额度已用完',
  QUOTA_IMAGE_EXCEEDED: '本月 AI 图片额度已用完',
  AI_DISABLED: '平台已暂停 AI 生成',
  PLAN_LIMIT_LANDING_PAGES: '落地页数量已到套餐上限',
  PLAN_LIMIT_DISTRIBUTION_ITEMS: '内容分发数量已到套餐上限',
  RETROSPECTIVE_CONTENT_REQUIRED: '复盘没有写结论或下一步动作',
  RETROSPECTIVE_PERIOD_INVALID: '复盘周期或日期不正确',
  RETROSPECTIVE_CONTENT_TOO_LONG: '复盘内容超过了字数上限',
  AUTH_NOT_CONFIGURED: '独立账号服务尚未配置',
  AUTH_SERVICE_UNAVAILABLE: '账号服务暂时连不上',
  AUTH_SERVICE_ERROR: '账号服务返回异常',
  AUTH_PROVIDER_SUPABASE: '当前站点使用独立账号，不接受旧票据',
  AUTH_PROVIDER_LOCAL: '当前站点未启用独立邮箱确认',
  RESPONSE_TOO_LARGE: '抓取页面内容过大',
  PRIMARY_DOMAIN_UNVERIFIED: '店铺主域名尚未验证',
  FETCH_REQUIRED: '缺少页面抓取能力',
  NOT_HTML: '页面返回的不是可体检的网页',
  STORE_PASSWORD_PROTECTED: '店铺开启密码保护',
  THEME_COPY_REQUIRED: '还没有可写入的未发布主题副本',
  THEME_LAYOUT_MISSING: '主题缺少页面骨架文件',
  THEME_LAYOUT_INVALID: '主题页面骨架不完整',
  PAGE_METAFIELD_INVALID: '页面搜索或结构化数据未回读',
  PLAN_SERVICE_DENIED: '套餐服务不可用或工单状态已改变',
  TEAM_ONLY: '仅限内测团队邮箱',
  ACCOUNT_CONFLICT: '同一邮箱存在多个旧账号或身份绑定冲突',
  ACCOUNT_MIGRATION_REQUIRED: '旧账号尚未绑定独立账号',
  SSO_NOT_CONFIGURED: '统一登录还没配置好',
  SSO_CONFIG_ERROR: '统一登录没通过',
  SSO_UNAVAILABLE: '授权中心暂时连不上',
  NOT_ENTITLED: '这个系统还没对你开通',
  TICKET_REQUIRED: '登录票据没带上',
  SSO_DENIED: '登录票据失效了',
  SSO_UNREACHABLE: '统一登录暂时连不上',
  PRODUCT_REQUIRED: '还没填要诊断的产品',
  PRICE_REQUIRED: '售价没填对',
  COST_INVALID: '采购成本填错了',
  LOGISTICS_INVALID: '物流成本填错了',
  FX_INVALID: '汇率填错了',
  COMMISSION_REQUIRED: '平台佣金还没填对',
  PAYMENT_INVALID: '支付费率填错了',
  AD_INVALID: '广告占比填错了',
  RETURN_INVALID: '退货预留填错了',
  TARGET_INVALID: '目标毛利填错了',
  NO_CUSTOMS_BATCH: '这个包里没有报关清单（没关联到报关单）',
  NO_ITEMS: '这次没有可导出的内容',
  NO_RATE: '这家物流这个服务还没有报价',
  NO_ROWS: '导入的内容里没有可用的行',
  NO_SCRIPT: '这种情况暂时没有回复模板',
  NO_SESSION: '登录已失效',
  EMAIL_REQUIRED: '公网注册没填邮箱',
  EMAIL_NOT_VERIFIED: '邮箱还没验证',
  EMAIL_NOT_CONFIGURED: '平台还没配置邮件发信',
  EMAIL_TIMEOUT: '邮件网关超时，未确认发送',
  EMAIL_FAILED: '邮件发送失败',
  NO_CODE: '没有待验证的邮箱验证码',
  CODE_EXPIRED: '邮箱验证码过期了',
  CODE_LOCKED: '邮箱验证码错误太多，已作废',
  CODE_INVALID: '邮箱验证码填错了',
  MFA_SETUP_REQUIRED: '管理员二次验证：需要先绑定',
  MFA_REQUIRED: '管理员二次验证：需要动态码',
  MFA_INVALID: '动态码或恢复码不对',
  MFA_EXPIRED: '二次验证等待超时',
  MFA_NOT_ENABLED: '账号没有开启二次验证',
  MFA_SETUP_EXPIRED: '绑定二次验证的密钥过期了',
  CAPTCHA_REQUIRED: '需要先完成人机验证',
  CAPTCHA_INVALID: '人机验证答案不对',
  CAPTCHA_EXPIRED: '人机验证题过期了',
  CAPTCHA_LOCKED: '人机验证错误太多，已作废',
  ID_REQUIRED: '缺少交付项目编号',
  CLIENT_REQUIRED: '交付项目缺客户名称',
  DUPLICATE_CLIENT: '同一客户已有交付项目',
  CONSENT_REQUIRED: '公开需求未同意联系',
  EMAIL_REQUIRED: '公开需求邮箱无效',
  NAME_REQUIRED: '公开需求缺称呼',
  MARKET_REQUIRED: '公开需求缺目标市场',
  CATEGORY_REQUIRED: '公开需求缺品类',
  SPAM: '公开需求疑似机器人',
  NOT_INTAKE: '项目已被认领或不在需求池',
  THEME_NOT_FOUND: '没有已发布主题',
  THEME_PACKAGE_MISSING: '服务器上没有完整主题包',
  THEME_PACKAGE_EMPTY: '主题包目录为空',
  THEME_DUPLICATE_FAILED: '复制主题失败',
  THEME_PACKAGE_PARTIAL: '完整主题写入中断',
  INVALID_PRODUCT_ID: '喜欢收藏的商品编号无效',
  ACCESS_TOKEN_REQUIRED: '缺少 Shopify 访问令牌',
  SHOPIFY_APP_CLIENT_SECRET_MISSING: '未配置 Shopify App Client Secret',
  SHOPIFY_APP_CLIENT_ID_MISSING: '未配置 Shopify App Client ID',
  SHOPIFY_ID_TOKEN_INVALID: 'Shopify 会话令牌无效',
  SHOPIFY_ID_TOKEN_EXPIRED: 'Shopify 会话令牌已过期',
  SHOPIFY_SCOPES_MISSING: 'Shopify 授权缺少必需权限',
  SHOPIFY_TOKEN_EXCHANGE_FAILED: 'Shopify 嵌入式授权换取失败',
  SHOPIFY_APP_OWNER_REQUIRED: '无法创建店铺独立会话',
  SHOPIFY_APP_SESSION_REQUIRED: '需要 Shopify 嵌入式店铺会话',
  PAYMENT_REQUIRED: '需要先批准 Shopify 订阅',
  BILLING_CLIENT_REQUIRED: '无法建立 Shopify 账单客户端',
  BILLING_RETURN_URL_INVALID: '订阅返回地址无效',
  BILLING_GRAPHQL_FAILED: 'Shopify 账单请求失败',
  BILLING_USER_ERROR: 'Shopify 拒绝创建订阅',
  BILLING_CONFIRMATION_MISSING: '缺少订阅确认链接',
  BILLING_SUBSCRIPTION_INVALID: '订阅变更通知无效',
  BILLING_VERIFY_FAILED: '读取 Shopify 订阅状态失败',
  STORE_NOT_SHOPIFY: '商品只能挂到 Shopify 店铺',
  INCOMPLETE: '报关资料不完整，不能标记已申报',
  STATUS_USE_PUBLISH: '不能通过编辑直接改上架状态',
  REFRESH_TOKEN_MISSING: '缺少 Shopify 刷新令牌',
  FETCH_UNAVAILABLE: '网络请求能力不可用',
  SHOPIFY_REFRESH_NETWORK: '连接 Shopify 刷新授权失败',
  SHOPIFY_REFRESH_FAILED: 'Shopify 拒绝刷新授权',
  VAULT_RESOLVE_FAILED: '读取门户 Shopify 凭证失败',
  VAULT_REFRESH_SAVE_FAILED: '刷新后的凭证写回失败',
  STORE_NOT_FOUND: '找不到这家店，或不属于当前账号',
  STORE_IN_USE: '店铺还挂着商品或订单，不能删',
  STORE_CLOSED: '店铺已关闭，不能挂新账',
  STORE_PAUSED: '店铺已暂停，不能挂新账',
  NO_DATA: '还没有业务数据，未创建空备份',
  BACKUP_FAILED: '本地备份失败',
  BACKUP_NAME_INVALID: '备份编号格式不正确',
  BACKUP_NOT_FOUND: '找不到这份备份',
  RESTORE_TARGET_REQUIRED: '恢复备份需要指定目标目录',
  RESTORE_IN_PLACE_REQUIRES_CONFIRM: '覆盖当前数据目录需要明确确认',
  BACKUP_MANIFEST_INVALID: '备份清单损坏或格式不支持',
  BACKUP_ENTRY_INVALID: '备份清单含非法文件名',
  BACKUP_FILE_MISSING: '备份文件缺失',
  BACKUP_FILE_SIZE_MISMATCH: '备份文件大小与清单不一致',
  BACKUP_FILE_HASH_MISMATCH: '备份文件内容指纹不一致',
  RESTORE_DELETION_REPLAY_FAILED: '恢复后重放删除记录失败',
  MIGRATION_DIR_INVALID: '密钥迁移目录不存在',
  MIGRATION_FILE_CORRUPT: '迁移时发现损坏数据文件',
  MIGRATION_VERIFY_FAILED: '迁移后复查未通过',
  PII_KEY_MIGRATION_FAILED: '密文重加密失败',
  PII_KEY_RING_INVALID: '历史密钥环格式错误',
  PII_KEY_REQUIRED: '缺少生产数据加密密钥',
  PII_CIPHER_INVALID: '密文格式损坏',
  PII_DECRYPT_FAILED: '密文无法解密',
  PII_MIXED_STORAGE: '同一记录混有明文和密文',
  ROLLBACK_SOURCE_MISSING: '密钥迁移回滚目录不存在',
  NO_SETTLEMENT_MATCH: '这个包里没有回款记录（订单号对不上）',
  NO_STOCK: '货不够了，发不出去',
  ORIGIN_NOT_ALLOWED: '不是从主程序打开的界面',
  PAYLOAD_TOO_LARGE: '提交的内容太大',
  PIPELINE_MISSING: '这个自动流程还没装好',
  RATE_LIMITED: '密码错太多次，暂时不让试了',
  REDLINE_BLOCKED: '内容里有不能卖的东西，不能保存或上架',
  REVIEWER_NOT_ACTIVATED: '审稿人账号还没开通',
  REVIEWER_NOT_FOUND: '找不到这个审稿人账号',
  REVIEW_NOT_PASSED: '自动检查还没通过，不能送审',
  RULEPACK_NOT_COVERED: '当前规则不包含这类商品，不能生成',
  RULEPACK_NOT_FOUND: '没有这套规则',
  SAME_PASSWORD: '新密码和旧密码一样',
  SCRIPT_VARIABLES_MISSING: '这段回复缺关键信息，系统不给你残缺内容',
  TIMEOUT: '等太久了，请重试',
  TOO_SHORT: '内容太短',
  UNKNOWN: '出了点问题，但系统没说是哪一类',
  UNKNOWN_JOB_TYPE: '没有这个自动任务',
  UNKNOWN_PROVIDER: '没有这家物流或服务商',
  VARIANCE: '对账对不上',
  WEAK_PASSWORD: '新密码太简单',
  INVALID_URL: '供应商链接格式不对',
  EMPTY_HTML: '粘贴的页面内容为空',
  QUERY_REQUIRED: '查询词还没填',
  SSRF_BLOCKED: '链接指向内网或本机',
  DNS_FAILED: '链接域名无法解析',
  FETCH_FAILED: '抓取供应商页面失败',
  FETCH_BLOCKED: '供应商页面要求登录或验证码',
  TOO_MANY_REDIRECTS: '页面跳转次数太多',
  PARSE_FAILED: '页面识别不到商品信息',
  URL_REQUIRED: '还没填供应商链接',
  EMPTY_SELECTION: '没有选择商品',
  BATCH_TOO_LARGE: '一次选择商品太多',
  AUTO_PUBLISH_NOT_ENABLED: '店铺还没开启自动发布',
  PHOTO_REQUIRES_MANUAL: '原图商品不能直接自动发布',
  TITLE_INVALID: '商品标题长度不对',
  DESCRIPTION_REQUIRED: '商品描述不足',
  IMAGE_REQUIRED: '商品缺少图片',
  AUTO_APPROVE_FAILED: '自动签收失败',
  AUTH_FAILED: '外部服务认证失败'
};

const SCRIPT_VAR_FALLBACK = {
  code: '（本次响应未提供错误码）',
  price: '以「待激活 / 收款配置」页当前显示的金额为准',
  months: '以「收款配置」页当前显示的有效月数为准',
  expiresAt: '以管理台显示的有效期为准',
  hits: '（本次响应未返回命中词，请在红线检测结果中查看）',
  fields: '（本次响应未返回字段明细，请查看接口返回的 errors）',
  failed: '（本次响应未返回失败规则明细，请查看治理结果）',
  variance: '（本次响应未返回差异数值，请查看对账结果）'
};

// 数值型变量嵌在句子中间（如 "¥{price}/{months} 个月"）时，逐词替换会产出病句。
// 这几条改用完整兜底话术：如实说明缺什么、去哪里查，绝不拼接出半句假答复。
const SCRIPT_REPLY_FALLBACK = {
  NOT_AUTHORIZED: '您的账号已注册成功，但尚未开通。请先按收款码完成付费——本次响应未返回具体金额与有效月数，请以「待激活 / 收款配置」页当前显示的数值为准，系统不替您猜测价格。付款后把截图或流水号发给平台主，平台主核对后立即为您开通。',
  EXPIRED: '您的账号订阅已到期（本次响应未返回到期日，请在管理台查看有效期），暂时无法登录。请按「收款配置」页当前显示的续费金额重新付款，付款后联系平台主续期即可立即恢复使用，历史数据不会丢失。',
  VARIANCE: '本次对账存在差异，未达匹配标准；本次响应未返回具体差异数值，请在对账结果中查看，系统不编造金额。常见原因：提现被风控扣款、汇率口径不同、退款未扣减。处理建议见培训条目「结算结汇公式与对账差异怎么查」。'
};

function script(code, vars) {
  const s = SCRIPTS[code];
  if (!s) {
    return {
      ok: false, code: 'NO_SCRIPT',
      msg: '暂无该错误码的话术：' + code,
      available: Object.keys(SCRIPTS)
    };
  }
  vars = vars || {};
  const filled = Object.keys(vars).reduce((acc, k) => {
    acc[k] = vars[k];
    return acc;
  }, {});
  const missingVars = [];
  let reply = s.reply.replace(/\{(\w+)\}/g, (m, k) => {
    const v = filled[k];
    if (v === undefined || v === null || String(v).trim() === '') {
      if (SCRIPT_VAR_FALLBACK[k] !== undefined) {
        if (missingVars.indexOf(k) < 0) missingVars.push(k);
        return SCRIPT_VAR_FALLBACK[k];
      }
      return m; // 未登记的变量：保留占位符，下面整条拒绝
    }
    return String(v);
  });
  const unresolved = reply.match(/\{(\w+)\}/g);
  if (unresolved) {
    return {
      ok: false, code: 'SCRIPT_VARIABLES_MISSING',
      msg: '话术模板含未登记的变量，已拒绝输出未替换的占位内容',
      codeRequested: code, missingVars: Array.from(new Set(unresolved.map(x => x.slice(1, -1))))
    };
  }
  // 句子依赖具体数值时，缺值就整条换成完整兜底话术，避免拼出病句
  let fallbackUsed = false;
  if (missingVars.length && SCRIPT_REPLY_FALLBACK[code]) {
    reply = SCRIPT_REPLY_FALLBACK[code];
    fallbackUsed = true;
  }
  if (/\{(\w+)\}/.test(reply)) {
    return {
      ok: false, code: 'SCRIPT_VARIABLES_MISSING',
      msg: '兜底话术仍含未替换占位符，已拒绝输出', codeRequested: code, missingVars
    };
  }
  return {
    ok: true, code, label: SCRIPT_LABELS[code] || s.scene, scene: s.scene, reply, steps: s.steps, escalate: s.escalate,
    // 透明披露：哪些变量没有真实值、是否被换成兜底话术，供调用方与客服核查
    missingVars, fallbackUsed, verified: missingVars.length === 0
  };
}

// 为任意错误响应自动匹配话术
// 话术目录：把全部情况与它对应的场景列出来，供界面真实枚举。
// 旧前端写死 11 个码，用户看不到其余 40 种情况 —— 话术库实际只开了一角。
function scriptCatalog() {
  const items = Object.keys(SCRIPTS).sort().map(code => ({
    code,
    label: SCRIPT_LABELS[code] || (SCRIPTS[code] && SCRIPTS[code].scene) || '',
    scene: (SCRIPTS[code] && SCRIPTS[code].scene) || '',
    escalate: !!(SCRIPTS[code] && SCRIPTS[code].escalate)
  }));
  return { ok: true, count: items.length, scripts: items };
}

function scriptForError(err) {
  if (!err) return script('NO_SCRIPT', { code: 'UNKNOWN' });
  const code = err.code || 'UNKNOWN';
  // 缺值时不注入 '{xxx}' 字面量：交给 script() 走如实说明兜底，
  // 也不把空数组伪装成空字符串后直接输出"命中词：。"
  const vars = {
    code,
    hits: Array.isArray(err.hits) ? err.hits.join('、') : undefined,
    fields: Array.isArray(err.errors) ? err.errors.map(e => e.field || e.msg || String(e)).join('、') : undefined,
    failed: Array.isArray(err.failed) ? err.failed.join('、') : undefined,
    expiresAt: err.expiresAt,
    price: err.price,
    months: err.months,
    variance: err.variance
  };
  if (SCRIPTS[code]) return script(code, vars);
  // 旧实现把 AUTH（账号或密码错误）错答成 EXPIRED（订阅到期要续费），
  // 会把用户误导去重新付款 —— 这是真实的客服内容错误。现在按真实码回话术，
  // 未收录的码走 NO_SCRIPT 兜底（如实给出错误码，绝不静默、绝不猜测含义）。
  return script('NO_SCRIPT', vars);
}

module.exports = { ARTICLES, SCRIPTS, SCRIPT_LABELS, SCRIPT_VAR_FALLBACK, SCRIPT_REPLY_FALLBACK, search, get, list, categories, script, scriptCatalog, scriptForError };
