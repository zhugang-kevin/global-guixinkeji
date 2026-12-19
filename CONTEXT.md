# Global Platform Context

## Identity and roles

- 平台域名：`https://global.guixinkeji.cn`（服务端 `platform-api`，生产 ECS `/opt/guixin-global`）。
- GLOBAL 独立身份：密码登录、邮件链接、注册确认、找回均走本站与独立 Supabase Auth；主站账号、密码及 SSO 票据不通用。内置发信只供受邀团队内测，公众使用 `/#experience`，不开放自助注册。主站可选的模型/Shopify 金库不是 GLOBAL 登录来源。
- 角色：规芯科技是服务商 + 平台方；入驻商家是第三方租户。平台公开内容不得冒充任何商家经营数据。

## Current product surface

- **Shopify 连接**：Guixin Connector 公共 App（App Store 审核中）；OAuth 授权/刷新、凭证金库、店铺绑定、自动业务 Webhook 与合规 Webhook。
- **商品与内容**：Listing 资产、AI/规则内容工场、审稿双签、红线与 SEO 门禁、Shopify 草稿/刊登队列、文章 SEO 元数据写回、内容评分。
- **3C / 商品情报**：`product-intelligence.js` 属性字典与兼容性/筛选/对比；`product-schema.js` Product JSON-LD 预览；`shopify-3c-v1/` Shopify OS 2.0 主题骨架。
- **落地页**：`/lp` 行业模板库 + 登录后“落地页”自助创建、平台 `/l/<slug>` 发布、Shopify 页面创建/更新。
- **增长与分发**：`/growth-system` 公共方法页、增长工作台 30 天营收任务计划/每日看板/审批、内容分发中心（多渠道文案/UTM/排期）。
- **套餐服务**：启航、成长、旗舰均按当前有效套餐限制新增；商家在「套餐与用量」申请，负责人在「平台管理」接单并交付，由商家验收。续期按合同选择月付/年付；非自动扣费。
- **引导与复盘**：五阶段全部补齐才计完成。复盘按 UTC 选周期、对比等长上期并记录带结果的行动，缺数据不当成销售为零。
- **公共入口**：`/site/cutetalkers` 品牌官网模板、`/privacy` `/terms` `/support`、`/robots.txt` `/sitemap.xml` `/llms.txt`。

## Data and security boundaries

- 租户数据按 `owner` 隔离；Shopify 店铺域名唯一绑定账号。
- 受保护客户数据（订单 PII）在 `shopify.json` / `orders.json` 使用 AES-256-GCM 静态加密；密钥由生产 `OPC_DATA_KEY` 注入。
- 合规 Webhook：`customers/data_request`、`customers/redact`、`shop/redact`；审计摘要不存明文客户邮箱。
- 公共 `/growth-system` 是平台方法库与计算示例；商家实际经营数据只在登录后工作台隔离展示。
- CUTETALKERS 是第三方商家独立站（Shopify 店铺 `1veziq-va.myshopify.com`），官网模板是其公开页面之一，品牌/商品/价格归商家。

## Architecture layers

1. 表现层：`app/`（桌面壳、视图、编辑器、落地页/分发界面）与 SSR 公共页面。
2. API/编排层：`server/platform-api.js`、`contracts.js`、`exec.js`、`boundary.js`、`governance.js`、生态总线/哈希链/可观测。
3. 领域服务：`shopify-*`、`growth-*`、`merchant-landing.js`、`content-distribution.js`、`product-intelligence.js`、`listing/copy/flow` 等。
4. 数据层：`store.js`（原子写/隔离）、加密与备份；生产数据目录不在 Git。
5. 外部集成：Shopify Admin API、身份门户金库、AI Provider（BYOK）、可选货代/支付接口（未配置时诚实降级）。

## Verification

- 全量测试：`cd server && npm test`（含单元、集成、端点/分支穷举、前端模拟、UX/商业语言、错误话术、生态真实性门禁）。
- 新增模块专项：`test:new-automation`（商品 SEO/Metafields、落地页、分发、APP 推荐、PII 加密、AI 基线、3C 主题骨架、Shopify OAuth/待绑定安装等）。
- 生产部署后需核对服务健康、公开路由与关键文件哈希。
