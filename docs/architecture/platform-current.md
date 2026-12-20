# 规芯全球跨境电商平台 · 当前架构与质量链路（2026-12-17）

> 本文描述代码与目标架构，并非部署证明。以[本轮增量验收](../audit/2026-12-19-journey.md)及[入口逐项清单](../audit/2026-12-19-routes.md)为准；历史单一商家材料不能当作平台默认值或经营数据。

## 1. 分层与职责

| 层 | 代码位置 | 职责 |
|---|---|---|
| 桌面外壳/视图 | `app/index.html`、`app/js/{core,shell,views,editorial,photo,...}.js` | 登录后工作台、导航、内容工场、商品/店铺、增长、落地页、内容分发、客服/管理 |
| 数据与安全 | `server/pii-crypto.js`、`store.js`、`shopify-token.js` | 订单与交付联系人 PII 使用 AES-GCM 加密落盘；公开留资 64KB 上限、独立限流与短时去重；Shopify 短期令牌 401 自动刷新一次；卸载事件停用连接并停止后续 Webhook 处理 |
| 嵌入式 App Home | `server/shopify-id-token.js`、`shopify-embedded-store.js`、`shopify-billing.js`、`shopify-embedded-page.js`、`app/js/embedded.js` | `/shopify/app`（App Bridge 首脚本 + frame-ancestors CSP + no-referrer）；`/api/shopify/app/session` 会话交换；Shopify App Pricing 托管套餐页（`guixin-monthly`：30 天试用 + USD $5/30 天）经 App Bridge 顶层跳转，不调用 `appSubscriptionCreate`；未订阅 402 |
| 公共页面（SSR） | `server/growth-system.js`、`landing-pages.js`、`official-sites.js`、`legal-pages.js`、`public-discovery.js` | `/growth-system`、`/lp*`、`/site/*`、`/l/*`、`/privacy|terms|support`、`/robots.txt`、`/sitemap.xml`、`/llms.txt`、`/ai.json` |
| API/鉴权/会话 | `server/platform-api.js`、`auth-core.js`、`security-core.js` | HTTP 路由、Host/Origin 隔离、CORS、会话、角色/租户边界 |
| 契约/执行/治理 | `contracts.js`、`exec.js`、`boundary.js`、`governance.js`、`change-context.js`、`lifecycle.js` | 入参契约、模块边界、变更上下文、治理门禁、执行留痕 |
| 生态可观测 | `ecosystem-bus.js`、`ecosystem-bootstrap.js`、`hashchain.js`、`observability.js`、`pipeline.js` | 模块注册、事件总线、哈希链、指标/日志、管道 |
| 领域服务 | `shopify-*.js`、`growth-*.js`、`merchant-landing.js`、`content-distribution.js`、`product-intelligence.js`、`product-schema.js`、`content-score.js`、`app-recommendations.js`、`listing/copy/flow/review/signoff` | 各业务域真实业务逻辑 |
| 数据层 | `store.js`、`pii-crypto.js`、`backup-core.js`、`deletion-ledger.js`、`data-key-migration.js` | 原子写/跨进程文件锁与隔离数据目录、完整性、版本化加密与密钥环、备份恢复与删除台账重放 |
| 外部集成 | `shopify-client.js`、`shopify-vault.js`、`shopify-oauth.js`、`shopify-webhook.js`、`shopify-compliance.js`、`ai-core.js`、`freight-api.js`、`pingpong-*` | Shopify Admin API/Webhook、门户金库、模型/物流/支付（无凭证诚实降级）；合规删除写入删除台账并在恢复时重放 |

## 2. 关键业务闭环

1. **Shopify 连接**：`stores` → `shopify/oauth/start` → Shopify 授权 → `/api/shopify/oauth/callback` → 金库加密保存 → 店铺/渠道/地点绑定 → 自动注册 11 个业务 Webhook；待绑定票据加密落盘 20 分钟 TTL；同店跨账号绑定拒绝。
2. **商品上传**：`listing`（含 `demo-catalog-template.xlsx` 通用 Excel 导入草稿）→ 双签（`signoff`/`review` 内容指纹）→ `shopify-optimize.prepareQueue` → `shopify-jobs.enqueue` → `shopify-upload.upload`：`handle` 自动生成、`productSet`（含 `seo`）、`metafieldsSet`（`c3_specs` 与可选商品 FAQPage JSON-LD）+ 回读、图片/变体/库存/渠道校验；原图暂存按 SKU/handle 生成 `<SKU>-main.jpg` 等语义文件名并保留高质量压缩；成功/失败/重放状态落盘。
3. **文章内容**：`copy-engine` → 内容工场/博客（只允许联合国六种官方语言：阿拉伯语、中文、英语、法语、俄语、西班牙语）→ 发布前结构检查与 `content-score` → `shopify-draft-push` 建草稿：商品写 `seo` 与可选 FAQPage 结构化数据；文章写 `global.title_tag/description_tag` 与 `guixin_seo.structured_data`（BlogPosting）；集合只按 handle 更新已有集合的描述、SEO 与 CollectionPage 结构化数据，不新建集合；失败 warning 不冒充成功。
4. **落地页**：`landing-pages` → `merchant-landing`。平台 SSR 仅展示已发布快照；有真实问答才输出 FAQPage。表单进入对应商家询盘。落地页语言标识只允许联合国六种官方语言并校验；正文由商家填写，不假装自动翻译。Shopify Page 为独立发布通道，通过 `metafields` 写 global.title_tag/description_tag 并核实字段，不查询不存在的 Page.seo。
5. **内容分发**：`content-distribution` 多渠道文案 + UTM + 排期；人工复制/回填外部链接；不冒充自动登录第三方。
6. **增长**：`growth-service` 信号/内容/询盘/实验/回访/经营账/30 天营收任务；`growth-mission` 计算计划/贡献/ROAS/CAC 与每日看板；预算超贡献或非所有者提交走审批。效果链直接汇总 `growth.json`、`business_flow.json`、`orders.json`、`settlements.json` 与任务自报，系统镜像事件只作对账、不重复计数。
7. **账号与套餐**：独立 Supabase 认证负责注册/登录/找回/邮箱确认；账号首次激活日期 `activatedAt` 与到期日期 `expiresAt` 在仪表盘、套餐页与账号菜单实时刷新；三档套餐配额在服务端强制。`plan-service` 按登录身份创建、排队、交付和验收服务。登录链接用 PKCE，注册确认不直接签发业务会话；受邀名单与已有账号规则见[独立身份手册](../runbooks/independent-auth-supabase.md)。
8. **合规**：`shopify-compliance` 处理三类强制 Webhook；`customers/redact` 清理已识别的嵌套客户资料及重放载荷；`customers/data_request` 白名单导出；`shop/redact` 清理可定位的关联数据；删除记录写入 `deletion-ledger`，备份恢复时自动重放，避免已删除资料复活。
9. **搜索可见度与结构化数据**：`shopify-seo-audit` 只抓取已验证 HTTPS 主域名的公开页面与根路径文件，用 `seo-auditor.auditHtmlFull` 汇总 SEO/GEO/AEO/AIEO；密码保护、404、非 HTML 和抓取失败标 `blocked`，不计分、不保存原始 HTML。`shopify-delivery-core.applyPages` 写入页面 SEO 与 `guixin_seo.structured_data` 字段并回读；`installStructuredData` 只在未发布主题副本写入 `snippets/guixin-structured-data.liquid` 并挂载布局，输出真实 Product / Organization / 页面 / FAQ 结构化数据，不触碰 MAIN 主题，不编造外部排名或 AI 引用。`shopify-3c-v1` 主题包已升级为 Signal Grid 2.0 视觉与 UX 系统：深色沉浸 Hero、价值主张 rail、编辑叙事、场景系列 bento、兼容性引导、商品卡快速加购/第二图、商品图库/规格高亮/吸底加购、集合筛选排序、搜索面板、抽屉购物车、FAQ、商品/集合/博客/文章/页面模板与全局结构化数据；`theme.css`/`theme.js` 提供焦点环、减少动画、RTL、移动断点与主色配置（详见 `docs/specs/theme-design-principles-2026.md`）；`applyNavigation` 同步生成 Shop/About 子菜单。落地页模板新增跳转正文、移动端导航抽屉、焦点环、RTL 与长文本平衡，修复窄屏头部按钮溢出。

10. **商品规则包与行业模板**：内置 5 套规则包（通用日用品、3C 电子、服饰纺织、家居木制品、手工艺与宗教文化用品专项），规则说明以结构化卡片展示，不冒充官方合规；行业落地页模板 11 套，新增手工艺、珠宝、户外、宠物，均支持独立配色/视觉/FAQ/结构化数据。店铺新建仅提供 Shopify 平台，商品/订单筛选只展示 Shopify 与当前账号已有历史店铺平台，回款录入仅提供 Shopify；其他平台只保留历史台账兼容。内容分发支持 7 个渠道文案、UTM、排期、编辑、人工发布链接登记与配额，不自动登录第三方账号。

11. **语言硬规则**：`language-policy.js` 是唯一语言白名单；所有可编辑语言字段、模型提示、内容草稿、落地页、集合/文章 push 均只接受阿拉伯语、中文、英语、法语、俄语、西班牙语六种联合国官方语言；旧 `en-US`/`zh-Hans` 等别名规范到六种代码，其他语种明确返回 `LANGUAGE_UNSUPPORTED`。

## 3. 契约与边界覆盖

- 核心写端点走 `doWrite`/`exec.write`（契约→边界→治理→执行→哈希链→可观测→事件）。
- 新模块边界归入已有域：`listing` 包含 `landing_pages`；`growth` 包含 `content_distributions` 和 `growth_retrospectives`；`auth` 包含 `service_requests`；`stores` 包含 `app_installations`。
- 新增错误码登记 `support-core.js` 客服话术，避免未知码落到无话术。

## 4. 数据与安全

- 生产数据目录约定 `/opt/guixin-global/server/data`（不进 Git）；租户按团队或个人 owner 隔离，所有旁路和迁移需单独复验。
- 订单 PII（`shopify.json`/`orders.json`）AES-256-GCM 静态加密；公网/生产需独立注入 `OPC_DATA_KEY`，本地测试不证明生产配置。
- 合规审计不存明文客户邮箱；请求日志仅内存环形缓冲。
- 公共增长页/官网模板显式标注平台方法与商家数据边界。

## 5. 测试、CI 与部署

- `server/package.json`：用 `node tools/audit-platform-surface.js --check` 核对脚本清单。测试文件、辅助文件、套件、断言与 V8 块范围不是同一口径。
- `.github/workflows/ci.yml` 配置主分支 push/PR 运行 `cd server && npm test`；门户联测在相邻仓库/身份服务存在时运行，单仓 checkout 时显式跳过并保留本仓库回归。远程 CI 以实际运行记录为准。
- 专项：`npm run test:new-automation`；分支穷举从 `platform-api.js` 实时抽路由并统计 V8 覆盖率；`test-reality-audit.js`/`test-eight-fakes.js`/`test-ux-language.js` 守住真实性与用户文案。
- 部署：ECS `47.93.122.222` `/opt/guixin-global`，systemd `guixin-global`；修改后提交推送、同步文件哈希、重启并验证 `/health` 与关键公开路由。

## 6. 已知外部边界（不属于代码可保证项）

- Shopify App Store 审核结果与审核期间 Listing 锁定；第三方 APP 需商家在 Shopify 后台逐个确认安装。
- 真实商户品牌/商品事实/价格/图片/认证由商家提供；平台不编造。
- 流量/排名/AI 引用/销售额不能由系统保证；系统提供内容、着陆、分发、合规与增长基础设施。
