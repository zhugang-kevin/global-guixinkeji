# GEO / AEO / AIEO 内容写作与博客自动生成规则

> 用途：`server/copy-engine.js`、`server/geo-content-quality.js`、`server/ai-visibility-center.js` 的写作与检查规则来源。
> 边界：以下规则只提升内容被搜索与 AI 答案读取、解析、引用的**可能性**，不保证任何平台收录、排名或引用。

## 1. 来源评估结论

评估了 GitHub 上主流 SEO / GEO / AEO 写作与审计项目（完整清单、许可证与固定版本见 [SOURCES.md](SOURCES.md)）：

| 项目 | 许可证 | 价值 | 采用方式 |
|---|---|---|---|
| `AgriciDaniel/claude-seo` | MIT | 内容 brief、E-E-A-T、结构化数据、GEO/AEO、Shopify 扩展最全面 | 采用内容 brief、页面类型、结构化数据与 E-E-A-T 原则 |
| `Illyism/seo-skills` | MIT | `unslop-seo` 的反空话、回答前置、问句标题、可独立引用段落；`blitz-copy` 的转化文案方法 | 采用事实先行、去 AI 腔、回答块与文案钩子原则 |
| `onvoyage-ai/gtm-engineer-skills` | MIT | `write-seo-geo-content` 的页面类型框架、研究前置、GEO 写作要求与质量清单 | 采用页面类型框架、quick answer 与质量清单 |
| `Auriti-Labs/geo-optimizer-skill` | MIT | GEO 就绪度审计、可引用性、schema、llms 与引用监测思路 | 作为审计检查思路参考；不复制其 Python 实现 |
| `mverab/eGEOagents` | MIT | 内容优化与 AI 引用监测工具思路 | 作为补充参考，不引入其运行时 |

未采用许可证缺失或不清楚的仓库（例如无 LICENSE 的 GEO 内容优化 skill / AEO 库），也不采用任何“保证被所有 AI 推荐/排名第一”的承诺。

## 2. 自动博客写作规则（提示词 + 确定性检查）

### 2.1 事实与实体
- 只用商品/商家提供的 SOURCE 事实；不得编造数字、认证、评论、评分、销量、作者、研究、专家引语或来源。
- 不写“Experts say / Studies show”等无来源归因；没有证据就删掉该说法。
- 商品、品类、品牌实体名称保持一致；开头 100 词内出现标题主题。

### 2.2 SEO
- 标题 10–85 字符，搜索标题 10–70，搜索描述 50–200；描述使用 Swap Test，不套模板。
- 正文有清晰 `##` 小标题，层级从 H2 开始、不跳级；段落简短。
- 内容匹配搜索意图与页面类型：指南、对比/怎么选、使用场景、概念/是什么、问答/疑虑。

### 2.3 GEO（生成式引擎优化）
- 开头 40–60 词直接进入主题，回答读者问题；不要 “In today's fast-paced world...” 等铺垫。
- 以读者会问的问题作为写作目标（target GEO prompt），但目标问题只是上下文，不是事实来源。
- 具体事实、单位、步骤、限制与区别优先于形容词；只在事实足够时做对比。
- 每个 H2 回答块自成一体，能被单独引用而不丢失主语。

### 2.4 AEO（答案引擎优化）
- 至少 2 个 H2 回答块，每个不少于 25 词；至少 1 个问句 H2。
- 问句 H2 后先直接回答，再给依据、例子或限制。
- 常见问答需要真实展示在页面可见正文；不能只把不可见内容写进 FAQ 结构化数据。

### 2.5 AIEO（AI 引擎引用准备）
- 不出现空泛套话和 AI 腔：`ever-evolving`、`delve into`、`unlock`、`game-changer`、`seamless`、`cutting-edge`、`revolutionize`、`elevate`、`take it to the next level`、`in conclusion`、`when it comes to` 等。
- 不重复堆砌句子；短段落；结构化数据与可见正文一致。
- 商品 AI 资料中心可生成可引用回答块、Product / FAQ 结构化数据预览与 AI 资料下载；只基于真实商品事实。

## 3. 系统落点

- 提示词：`server/copy-engine.js` 的 `GEO_RULES`、`PAGE_FRAMEWORKS`、`buildPrompt()`。
- 质量检查：`server/geo-content-quality.js` 的 `qualityReport()`，作为文章正文生成的 `quality` 与 `warnings` 返回，不冒充排名。
- 界面：内容工场文章模式新增「文章类型（GEO 写作结构）」与「目标 GEO 提问」；商品 AI 可见度中心提供商品级回答块与结构化资料。
- 验收：`server/test-geo-content-quality.js`、`server/test-copy-engine.js`、`server/test-ai-visibility-center.js`、`server/test-new-views-ui.js`。
