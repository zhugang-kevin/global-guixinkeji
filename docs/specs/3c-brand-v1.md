# 3C / 电子与智能设备配件品牌 V1 规格

> 归属：规芯科技公共服务平台的方法与模板资产。本文是给商家品牌项目使用的 V1 规格与工程蓝图，不代表任何具体商家的产品参数、认证、价格或销量承诺。商家必须用自己的产品事实、授权素材与检测文件填充。

## 1. 目标与边界

- 市场：美国、欧盟（先英语，EU 多语言预留）。
- 品类：USB-C 线材/充电配件/移动电源/桌面与旅行智能配件等，目标 100–500 SKU。
- 体验：高级编辑感 + 高密度参数检索 + 兼容性判断 + 清晰转化路径。
- 数据边界：
  - 平台侧：方法模板、属性字典、兼容规则、SEO/GEO 检查、页面模板。
  - 商家侧：品牌名、Logo、产品事实、摄影、认证文件、售价、库存、税费/物流/支付账号。
- 非承诺：未经授权的认证、测试数据、兼容结论、评论与销量数据不得写入页面或结构化数据。

## 2. 三个设计概念

### A. Signal Grid（信号网格）
- 定位：极客、参数透明、可信赖的工程感。
- 视觉：深石墨底 + 电光青高光 + 细网格线；等宽数字与参数卡。
- 首页：左侧品牌主张与场景选择，右侧交互式接口/功率筛选矩阵。
- 适合：100+ SKU、SKU 参数差异大、需要表格与筛选的目录。
- 风险：容易偏冷；通过真实产品微距摄影与编辑式摄影图平衡。

### B. Soft Tech（柔和科技）
- 定位：生活方式、桌面美学、礼物与旅行场景。
- 视觉：暖白/浅灰底 + 低饱和钴蓝 + 大留白 + 圆角产品卡。
- 首页：生活场景故事 + 3–4 个精选系列 + 简洁兼容性查询条。
- 适合：设计与场景驱动、SKU 较少而客单价较高。
- 风险：参数深度弱；需要固定参数抽屉/对比模块承载信息。

### C. Field Case（随行装备）
- 定位：旅行、户外、通勤、EDC 装备感。
- 视觉：炭黑 + 安全橙 + 耐磨材质纹理 + 大号场景标题。
- 首页：旅行/通勤/户外三大使用任务入口 + 装备清单与视频。
- 适合：短线性、挂绳、防水/耐用卖点（仅在商家有依据时使用）。
- 风险：不能暗示防护等级或耐用测试，除非报告可核验。

**V1 推荐**：以 A 为信息架构骨架，吸收 B 的摄影节奏与留白；C 作为系列落地页主题。

## 3. 设计系统

令牌见 `docs/specs/3c-brand-v1/design-system.css`，核心：
- 颜色：背景 `#0b0f14`、表面 `#111821`、文字 `#eef2f6`、次文字 `#9aa6b2`、主强调 `#39e5d0`、次强调 `#5b8cff`、警示 `#f59e0b`、错误 `#ef4444`。浅色主题仅用于文档/政策页。
- 字体：无衬线为主（Inter/system-ui），数字与规格用等宽（ui-monospace）；中文回退 PingFang SC / Microsoft YaHei。
- 间距：4/8/12/16/24/32/48/64；圆角 4/8/16；阴影仅用于浮层。
- 组件：顶部公告条、品牌导航、系列下拉、搜索/兼容查询、参数表、对比抽屉、FAQ 折叠、合规信息块、页脚。
- 无障碍：键盘可达、对比度 ≥ 4.5:1、焦点可见、图片 alt 与真实产品一致、移动端无横向溢出。
- 性能：首屏 LCP 图片预加载并压缩为 AVIF/WebP，非首屏懒加载，CLS 预留宽高，第三方脚本延后。

## 4. 页面模板

1. **首页**：主张 + 兼容查询入口 + 精选系列 + 畅销/新品（真实库存驱动）+ 使用场景 + 证据/政策 + FAQ。
2. **系列页/集合页**：属性筛选（接口/功率/数据速率/线长/材质/设备类型）、排序、对比勾选、空状态与筛选解释。
3. **商品页**：标题/H1、主图视频、价格/变体、关键规格表、兼容设备查询、包装清单、认证/检测（仅商家已提供）、物流时效、FAQ、相关商品。
4. **兼容性中心**：按设备类型/接口/功率查询，输出 verified / conditional / unknown / not_compatible 与依据字段。
5. **对比页**：最多 4 个 SKU，缺失属性显示 “未提供”，不补猜测值。
6. **博客/知识中心**：选购指南、协议解释、设备兼容说明；文章带事实来源与更新日期。
7. **关于/联系**：品牌/公司主体、地址、客服邮箱、工作时间、批发询盘。
8. **法律页面**：Privacy、Terms、Shipping & Returns、Warranty（商家政策为准）、Accessibility；按 US/EU 市场补充所需信息。
9. **搜索页**：SKU/型号/关键词；无结果给出筛选建议。
10. **购物车/结账**：由 Shopify 结账承载，站点只做引导，不伪造支付图标或安全承诺。

## 5. 商品数据模型与 Metafields

命名空间 `c3_specs`，由 `server/product-intelligence.js` 统一定义与校验：

| 字段 | 类型 | 说明 |
|---|---|---|
| connectorFrom | enum | USB-A / USB-C / Lightning / Micro-USB / HDMI |
| connectorTo | enum | 同上，设备端接口 |
| powerW | number (0–500) | 商家提供的最大充电功率，单位 W |
| protocols | list enum | PD 3.1 / PD 3.0 / PD 2.0 / QC 4+ / QC 3.0 / USB4 / Thunderbolt 4 / PPS |
| dataRateGbps | number (0–120) | 最大数据速率 |
| videoResolution | enum | none / 4K@60Hz / 8K@60Hz |
| lengthCm | number (1–1000) | 线长 |
| material | string | 材质描述（商家原文） |
| shielding | string | 屏蔽结构 |
| eMarker | boolean | 是否带 E-Marker 芯片 |
| waterproofRating | string | 仅商家已有测试/标准依据时填写 |
| deviceTypes | list enum | phone/tablet/laptop/handheld/monitor/dock/drive/audio |
| certifications | list enum | 仅填写商家已提供证书的认证 |

规则：
- 缺少 `connectorFrom` / `connectorTo` 进入 `missingEssential`，不进入兼容性 verified 结论。
- 超 240W 未声明 PD 3.1、或 E-Marker/高功率声明缺协议依据时给出 warnings，页面不得直接作为卖点展示。
- Shopify 商品 metafields 类型映射由 `METAFIELDS` 输出；写入前必须通过 `normalizeProduct`。

## 6. 兼容性引擎、筛选与对比

- 实现：`server/product-intelligence.js`；测试：`server/test-product-intelligence.js`。
- 兼容等级：
  - `verified`：所需连接器、功率、数据/视频字段齐全且满足设备类型配置。
  - `conditional`：接口匹配但功率低于常见快充要求，只能慢充，需要明确提示。
  - `unknown`：缺少必要属性或未知设备类型。
  - `not_compatible`：接口不匹配，或数据速率/视频能力低于用途要求。
- 筛选：只返回满足硬条件的商品；缺少属性不算满足；非法筛选值返回错误。
- 对比：最多 4 个 SKU；缺失值返回 null 并列入 `missingFacts`，不用推测值补齐。
- UI 要求：兼容结论旁必须显示依据字段（factsUsed）和“以设备与充电器实际规格为准”的说明。

## 7. 美国与欧盟市场配置

### 美国
- 税费：按 Shopify Tax / 商家税务顾问确认的 nexus 配置；页面不自行承诺“无税”。
- 物流：承运商、时效、运费与退货地址由商家填写；展示真实可核验运输政策。
- 法律：Privacy（含 CCPA/CPRA 适用说明）、Terms、Return/Refund、Warranty、FCC 合规仅在有依据时标注。
- 兼容：设备型号/功率说明避免绝对化承诺。

### 欧盟
- 多语言与货币：英语优先，预留 DE/FR；含税价展示与 VAT 配置由商家税代确认。
- 法律：GDPR 数据请求/删除入口、Cookie 同意（非必要脚本前加载同意）、14 天撤回权说明、欧代/EPR/WEEE/CE 等仅按商家实际注册与文件声明。
- 标签与文件：德语/法语包装与说明书需求由商家按其投放国确认。

## 8. SEO / GEO / AEO / AIEO

- 技术 SEO：唯一 title/H1/meta、canonical、sitemap、robots、面包屑 JSON-LD、Product + Offer + BreadcrumbList + Organization + FAQPage（仅真实问答）。
- 商品结构化数据：SKU、品牌、价格、币种、库存状态、图片、属性（additionalProperty）；不得填虚假 review/aggregateRating。
- GEO（生成式搜索）：清晰的实体信息（品牌、主体、产品系列、属性表、证据来源、更新日期），可引用的定义与对比段落。
- AEO（答案引擎）：每个重要问题给 40–60 字直接答案 + 依据 + 下一步；FAQ 与页面正文一致。
- AIEO（AI 引用优化）：机器可读表格、Fact 块带 source/evidenceId/复核日期；禁止无法验证的“第一/最强/唯一”等极限词。
- 基线查询集与页面内容映射见 `docs/geo-audit/ai-visibility-baseline-20261217.md`。

## 9. App 生态与自动化

- Shopify 模板优先：Theme App Extensions 或受控主题模板；不留下不可卸载的脚本。
- 必要应用：Guixin Connector（商品/订单/合规）、Shopify Search & Discovery、Judge.me/Loox 等评价（仅真实评价）、Klaviyo/Shopify Email（需同意）、GA4 + Shopify 官方集成、Google Merchant Center。
- AI 工作流：AI 只产出草稿，不得自动改价、改库存、发广告预算或发布声明；所有写入需人工审批并留痕。
- 社交/内容：复用商品事实卡生成短视频脚本/标题，禁止虚构参数。

## 10. QA 与上线门禁

- 代码：`node --test`/专项测试全部通过；`node --check` 无语法错误。
- 数据：所有上架 SKU 通过 `normalizeProduct`；缺失关键属性清单为空或有明确“未提供”展示。
- 页面：桌面 1440 / 移动 390 无横向溢出；键盘可完成筛选/对比/加购；图片 alt 完整。
- 性能：LCP < 2.5s、CLS < 0.1（目标，以现场测量为准）。
- 搜索：sitemap 可访问、Product/FAQ/Organization schema 无错误、无重复 title/description。
- 市场：US/EU 税费、运费、退货政策、隐私/Cookie 同意、联系主体均已配置。
- 上线：预览域名/草稿主题验收 → 备份主题 → 替换主主题 → 冒烟下单（测试支付/沙盒）→ 监控 24h。
- 回滚：保留上一版主题与商品导出；任何门禁失败停止发布。

## 11. 交付物清单

- [x] 属性字典、Metafields 映射、兼容性/筛选/对比引擎与测试。
- [x] 设计系统令牌：`docs/specs/3c-brand-v1/design-system.css`。
- [x] 概念预览页：`docs/specs/3c-brand-v1/index.html`。
- [x] 本规格文档。
- [x] Shopify OS 2.0 主题骨架：`shopify-3c-v1/`（首页/商品/集合/兼容性页，metafields 规格表与兼容脚本，测试 `server/test-3c-theme-skeleton.js`）。
- [ ] 商家品牌名/Logo/产品事实/摄影/认证（商家提供后填充）。
- [ ] 真实店铺主题发布（需商家 Store 授权、主题备份锚点与商户确认）。

## 12. 2026-12-20 设计升级：Signal Grid 2.0 与全链路 UX

依据 `docs/specs/theme-design-principles-2026.md` 对公开主题市场/设计指南的核对，`shopify-3c-v1` 从基础骨架升级为完整主题（0.4.0）：

- 视觉系统：深石墨/夜间场 + 可配置主色派生高光 + 64px 网格背景 + 大字号展示标题 + 等宽规格字体；深色 Hero/价值带/叙事/页脚与纸面内容交替，避免通用浅色卡片模板感。
- 首页：Hero 支持真实 featured_product / hero_image / 事实 rail；新增编辑叙事 `editorial-story`、场景系列 bento `collection-showcase`、兼容性引导带 `compatibility-band`；保留并升级价值主张、精选商品、FAQ。
- 商品发现：Header 搜索面板、增强子菜单、集合页真实 Shopify filters + sort_by + 移动筛选开关；商品卡支持第二图悬浮、划线价、单规格快速加购/多规格选择。
- 商品页：主图图库 + 缩略图切换、规格高亮（缺失显示 Not provided）、更多 metafields 规格行、政策链接、移动端吸底加购。
- 购物车：原生 Ajax 加购/改单 + 滑出购物车（`/cart.js`、`/cart/add.js`、`/cart/change.js`），无 JS 仍回退原生表单/购物车页。
- 性能与无障碍：响应式图片、首屏 eager/high-priority、非首屏 lazy、零第三方库、`:focus-visible`、`prefers-reduced-motion`、Esc/焦点返回/aria 状态；Shopify Theme Check 0 offenses。
- 测试：`server/test-3c-theme-skeleton.js` 升级为 79 项断言全通过。
