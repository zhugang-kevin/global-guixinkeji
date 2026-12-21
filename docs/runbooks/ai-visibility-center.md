# 商品级 AI 可见度资料中心（GEO / AEO / AIEO）

## 1. 定位

第三方服务平台需要帮助所有入驻 Shopify 商家把商品事实整理成 AI 搜索与问答可读取的资料。本功能只做“资料准备度与可引用内容生成”，**不承诺也不伪造任何 AI 引擎的收录、排名、引用或“全球所有模型都展示”**；各平台是否抓取、索引和展示由其自身规则决定。

## 2. 商家可用能力

GLOBAL「商品与内容 → AI 可见度」或「内容工场 → AI 可见度」：

- 列出当前账号商品的综合、地域定向（GEO）、答案问答（AEO）、AI 引用（AIEO）评分、待补资料和禁用宣称状态。
- 查看单商品 AI 资料：可引用回答块、可复制到商品页展示的回答块文本、Product / FAQ 结构化数据预览、完整 AI 资料下载。
- 回答块只根据商品真实事实生成（标题、描述、材质、工艺、规格、用途、品牌、价格币种、产地等）；缺失项逐条列出，不编造价格、认证、评论、销量或尺寸。
- 禁用宣称与无来源数字会标记并阻断直接展示/发布。
- 列出 OpenAI、Anthropic、Perplexity、Google、Bing/Copilot、Apple、Meta、Common Crawl 等常见爬虫名称与通用准备要求；仅作准备清单，不是收录保证。

## 3. 结构化资料边界

- Product 结构化数据包含名称、描述、图片、SKU、品牌、材质、真实价格/币种、商户提供的用途/规格/工艺等；**不生成评论、评分或未提供参数**。
- FAQ 结构化数据与回答块一一对应；只有商家把回答块真实展示在商品页可见正文时才能使用，不能把未展示内容只写进不可见结构化数据。
- 没有任何“全平台收录开关”或“包上所有 AI”的承诺。

## 4. 接口

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/api/ai-visibility/engines` | 常见 AI 平台/爬虫与通用准备要求、边界说明 |
| GET | `/api/ai-visibility/products` | 当前账号商品的可见度摘要（最多 100 条） |
| GET | `/api/ai-visibility/product?id=` | 单商品完整资料（按账号隔离；支持可选公开链接/市场/品牌/币种参数） |

服务模块：[server/ai-visibility-center.js](../../server/ai-visibility-center.js)；前端：[app/js/ai-visibility.js](../../app/js/ai-visibility.js)。原有页面级 `seo-auditor.js` / `seo-catalog.js` / `shopify-seo-audit.js` / 交付 SEO-AI 资料包继续保留。

## 5. 验证

- `server/test-ai-visibility-center.js`：26 项（平台清单与边界、事实提取、回答块、结构化数据不编造评论评分、缺失资料、禁用宣称、HTTP 权限与账号隔离）。
- `server/test-new-views-ui.js`：AI 可见度页面展示评分、回答块、复制资料与边界提示。
- `server/test-branch-exhaustion.js`：包含商品 AI 可见度分支覆盖，V8 块覆盖率维持 ≥ 60%。
- 商业语言门禁、完整 `npm test` 与真实 Chrome `tools/verify-browser.js` 均通过后才允许后续发布。
