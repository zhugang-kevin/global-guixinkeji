# 规芯全球跨境电商平台 · 当前架构与质量链路（2026-12-17）

> 本文描述当前代码与生产实际结构，替代早期仅面向“藏区手作/出海帮”阶段的历史规格。历史文档保留用于追溯，不作为当前功能边界依据。

## 1. 分层与职责

| 层 | 代码位置 | 职责 |
|---|---|---|
| 桌面外壳/视图 | `app/index.html`、`app/js/{core,shell,views,editorial,photo,...}.js` | 登录后工作台、导航、内容工场、商品/店铺、增长、落地页、内容分发、客服/管理 |
| 公共页面（SSR） | `server/growth-system.js`、`landing-pages.js`、`official-sites.js`、`legal-pages.js`、`public-discovery.js` | `/growth-system`、`/lp*`、`/site/*`、`/l/*`、`/privacy|terms|support`、`/robots.txt`、`/sitemap.xml`、`/llms.txt` |
| API/鉴权/会话 | `server/platform-api.js`、`auth-core.js`、`security-core.js` | HTTP 路由、Host/Origin 隔离、CORS、会话、角色/租户边界 |
| 契约/执行/治理 | `contracts.js`、`exec.js`、`boundary.js`、`governance.js`、`change-context.js`、`lifecycle.js` | 入参契约、模块边界、变更上下文、治理门禁、执行留痕 |
| 生态可观测 | `ecosystem-bus.js`、`ecosystem-bootstrap.js`、`hashchain.js`、`observability.js`、`pipeline.js` | 模块注册、事件总线、哈希链、指标/日志、管道 |
| 领域服务 | `shopify-*.js`、`growth-*.js`、`merchant-landing.js`、`content-distribution.js`、`product-intelligence.js`、`product-schema.js`、`content-score.js`、`app-recommendations.js`、`listing/copy/flow/review/signoff` | 各业务域真实业务逻辑 |
| 数据层 | `store.js`、`pii-crypto.js`、`backup-core.js` | 原子写/隔离数据目录、完整性、加密、备份 |
| 外部集成 | `shopify-client.js`、`shopify-vault.js`、`shopify-oauth.js`、`shopify-webhook.js`、`shopify-compliance.js`、`ai-core.js`、`freight-api.js`、`pingpong-*` | Shopify Admin API/Webhook、门户金库、模型/物流/支付（无凭证诚实降级） |

## 2. 关键业务闭环

1. **Shopify 连接**：`stores` → `shopify/oauth/start` → Shopify 授权 → `/api/shopify/oauth/callback` → 金库加密保存 → 店铺/渠道/地点绑定 → 自动注册 11 个业务 Webhook；待绑定票据加密落盘 20 分钟 TTL；同店跨账号绑定拒绝。
2. **商品上传**：`listing` + 双签（`signoff`/`review` 内容指纹）→ `shopify-optimize.prepareQueue` → `shopify-jobs.enqueue` → `shopify-upload.upload`：`handle` 自动生成、`productSet`（含 `seo`）、`metafieldsSet`（`c3_specs`）+ 回读、图片/变体/库存/渠道校验；成功/失败/重放状态落盘。
3. **文章内容**：`copy-engine` → 内容工场/博客 → 发布前结构检查与 `content-score` → `shopify-draft-push` 建草稿（商品写 `seo`；文章写 `global.title_tag/description_tag`，失败 warning 不冒充成功）。
4. **落地页**：`landing-pages` 模板库 → `merchant-landing` 选模板/保存资料 → `/l/<slug>` SSR（canonical/OG/FAQPage JSON-LD）→ Shopify Page create/update（`seo`、可选草稿/发布）。
5. **内容分发**：`content-distribution` 多渠道文案 + UTM + 排期；人工复制/回填外部链接；不冒充自动登录第三方。
6. **增长**：`growth-service` 信号/内容/询盘/实验/回访/经营账/30 天营收任务；`growth-mission` 计算计划/贡献/ROAS/CAC 与每日看板；预算超贡献或非所有者提交走审批。
7. **合规**：`shopify-compliance` 处理三类强制 Webhook；`customers/redact` 清理服务/台账/嵌套地址/重放载荷；`shop/data_request` 导出仅归店铺 owner；`shop/redact` 全量清理并留审计摘要。

## 3. 契约与边界覆盖

- 核心写端点走 `doWrite`/`exec.write`（契约→边界→治理→执行→哈希链→可观测→事件）。
- 新模块边界归入已有域：`listing` 包含 `landing_pages`；`growth` 包含 `content_distributions`；`stores` 包含 `app_installations`。
- 新增错误码登记 `support-core.js` 客服话术，避免未知码落到无话术。

## 4. 数据与安全

- 生产数据目录 `/opt/guixin-global/server/data`（不进 Git）；租户字段 `owner` 全链路隔离。
- 订单 PII（`shopify.json`/`orders.json`）AES-256-GCM 静态加密；生产密钥通过 systemd drop-in `OPC_DATA_KEY` 注入（权限 600）。
- 合规审计不存明文客户邮箱；请求日志仅内存环形缓冲。
- 公共增长页/官网模板显式标注平台方法与商家数据边界。

## 5. 测试、CI 与部署

- `server/package.json`：`npm test` 覆盖全部 93 个 `test-*.js` 套件（含前端模拟、生态、契约、端点/分支穷举、PII、合规、落地页、分发、APP 推荐等）。
- `.github/workflows/ci.yml`：push/PR 运行 `cd server && npm test`。
- 专项：`npm run test:new-automation`；分支穷举从 `platform-api.js` 实时抽路由并统计 V8 覆盖率；`test-reality-audit.js`/`test-eight-fakes.js`/`test-ux-language.js` 守住真实性与用户文案。
- 部署：ECS `47.93.122.222` `/opt/guixin-global`，systemd `guixin-global`；修改后提交推送、同步文件哈希、重启并验证 `/health` 与关键公开路由。

## 6. 已知外部边界（不属于代码可保证项）

- Shopify App Store 审核结果与审核期间 Listing 锁定；第三方 APP 需商家在 Shopify 后台逐个确认安装。
- 真实商户品牌/商品事实/价格/图片/认证由商家提供；平台不编造。
- 流量/排名/AI 引用/销售额不能由系统保证；系统提供内容、着陆、分发、合规与增长基础设施。
