# Guixin Connector · Shopify 上架前交付核对

**范围**：基于 `2b2441e` 的独立修复分支，只改 GLOBAL，不代替 Shopify 审核团队作决定。上一轮部署、开发店批准测试套餐和重新提交是历史证据，不是此次分支已在线的证明。历史记录最后为 `Submitted / We're assigning a reviewer to your submission`，此次桌面连接未建立，未看到实时状态或拒审原文。下面是核实到的工程问题，不是对拒审原因的猜测。

## 实测问题与变更

| 环节 | 原问题 → 本分支 | 复核位置 |
|---|---|---|
| 安装、重装 | GLOBAL 曾允许输入域名发起授权，且登录后混入 GLOBAL 主工作台。现转交 Shopify 官方入口；未提供已上架页面时只提供 Admin 入口。App Home 独立加载，App Bridge 是首个脚本，每个请求取得当次 ID token，校验店铺、用户和内存会话。旧绑定冲突不覆盖，授权失败可重试。 | `server/test-endpoint-coverage.js`、`test-shopify-embedded-billing.js` |
| 嵌入 | 生产公开页面本轮只读检查仍见通配 frame-ancestors。分支改为当前合法店铺和 Shopify Admin，缺店铺只允许 Admin。页面和请求均不发 Referer。 | `shopify-embedded-page.js`、HTTP 响应头断言 |
| 收费 | Admin 查询与通知不等于商家当前付费套餐。由 Admin 识别应用与商店，Partner API 的 activeSubscription 核实当前项目、周期和试用。缓存最长 120 秒，且不超过本期截止时间。通知使缓存失效，不决定开通/停用；预定取消和未来变更保留本期权益。只有确认无订阅才返回 402，查询失败不发购买链接，提示重试。 | `shopify-partner.js`、`shopify-billing.js`、会话和 HTTP 测试 |
| 对账与经营显示 | 纠正 Order 的 displayFinancialStatus / displayFulfillmentStatus；分页补齐规格和订单行。订单权限异常不冒充成功零单，不妨碍商品同步。未付不当作已付款，已退金额及退款编号随订单进入台账；按币种展示非取消订单扣除退款后的金额，不等于实收或利润。首次自动拉取，后续保留五分钟增量重叠，部分失败不推进成功时间。 | `test-shopify-framework.js`、`test-shopify-reconcile.js`、`test-shopify-sync.js` |
| 商家操作 | 独立英/中界面、店铺连接进度、按事实补空白搜索信息、草稿完整度、同步重试、隐私请求。支持商品主图（公开链接或 ≤4 MB 的 PNG/JPG/WebP）、商品 / 博客栏目和标签 / 落地页。文字保存在工作区；选择的本地原图仅在发送时上传。仅创建未发布稿，最终发布留给商家在 Shopify 完成。相同商品或文章请求合并并复用已确认回执（24 小时窗口）。 | `app/js/embedded.js`、`app/css/embedded.css`、`test-shopify-home-journey.js` |
| 隐私与退出 | 不再依赖主站凭据。App Home 订单列表只给订单和金额等必要信息。卸载吊销工作区会话、移除授权、停止后续对账；shop/redact 补清独立用户、账单快照、嵌入凭据和草稿回执。 | `test-shopify-compliance.js`、安装→卸载→重装 HTTP 用例 |
| 交付 | 原回归直接读取未入 Git 的 CLI 产物，且字段验收仍写死 11 个通知。现在源码测试与真实部署清单校验分开，缺清单的发布检查必定失败；13 个业务主题与 3 类隐私回调分开核对。 | `tools/verify-shopify-schema.js`、`tools/verify-shopify-release.js` |

**边界**：测试使用真实本地 HTTP、隔离文件数据和可执行的界面交互，App Bridge、上传接收方、Admin GraphQL 和 Partner GraphQL 使用受控响应。校验返回的 ID、提交状态、搜索信息等不代表已从真实开发店独立回读；商品媒体异步处理也不等于图片已展示。没有拿模拟利润、订单、浏览器像素或审核结论冒充生产效果。GLOBAL 的其他服务、正式付费、物流与报关不属于 Shopify 套餐。这里的完整度是已填项比例，不是对内容质量、搜索排名或销售增长的承诺。

## 本地验收记录（独立分支，未发布）

| 检查 | 本次结果 | 证据边界 |
|---|---|---|
| 暂存文件导出至干净目录，进入 `server` 执行 `npm test` | 106 个测试命令，退出码 0，0 失败，6 跳过 | 导出目录没有相邻的主站仓库。`node --test test-portal-onboarding.js` 在导出目录复现 6 跳过，在完整工作区另跑 6/6 通过。主站依赖不计作线上通过。 |
| 计费、嵌入和商家交互 | `test-shopify-embedded-billing.js` 104/104；`test-shopify-home-journey.js` 通过；冷启动 `verify-local` 107/107 | HTTP 与文件读写为本地实测，界面使用 mini DOM，外部接口模拟；不等于 Chrome 视觉验收。 |
| 执行覆盖与路由 | V8 代码块覆盖 60.19%（6296/10460）；分支测试 206/206（236 条路由、1346 个声明分支）；`node tools/audit-platform-surface.js --check` 一致 | [路由清单](2026-12-19-routes.md)：236 个固定入口、16 个动态入口、81 个写契约。仍有 42 项未找到同名总线处理器，可能由 API 直接处理，不能据此判定缺失或全平台无误。 |
| 官方文档与 CLI | `node tools/verify-shopify-schema.js`：54 份文档、262 项检查、0 问题；Shopify CLI `app config validate` 与 `app build` 均退出 0 | 字段与配置静态核对，不代表真实商店授权或远程 API 已回读。 |
| 发布前门禁 | **未通过**：`node tools/verify-shopify-release.js` 返回 `BUNDLE_SCOPES`、`PARTNER_CONFIGURATION` | 现存本地 CLI 部署清单与源码权限不一致；本地没有注入 Partner 配置。不是对生产环境配置的断言。 |

## 发布前必须消除的阻塞

1. 仅在授权环境配置 Partner API 客户端（权限 **Manage apps**），注入 `SHOPIFY_PARTNER_ORG_ID`（Partner ID，不是 Dev Dashboard 组织号）及 `SHOPIFY_PARTNER_API_ACCESS_TOKEN`；`SHOPIFY_APP_GID` 可用于额外核对，默认从当前安装读取。不要写入仓库或聊天。缺配置时本分支不会把旧的 ACTIVE 记录当作有效套餐，**不可直接覆盖生产**。单进程按每秒 4 次限制排队；多进程扩容前需要共享限流。
2. 源码 TOML 与默认权限收敛到 `write_products,read_publications,read_orders,read_locations,write_content`。分别用于商品草稿和媒体、检查渠道、订单与履约、检查库存地点、文章与页面草稿。同步复核部署环境 `SHOPIFY_APP_SCOPES` 覆写、应用 handle、Webhook 地址、IP allowlist 与受保护客户数据审批。旧的 14 项授权清单仍与分支不一致；官方本地 build 成功不等于重新生成 deploy-bundle。**未执行 deploy、创建远程版本或改动审核中配置。** 在有权限的发布准备环境核对 CLI 新清单后，运行 `node tools/verify-shopify-release.js`。本地现有清单结果：`BUNDLE_SCOPES`、`PARTNER_CONFIGURATION`，不允许发布。通过配置检查也不能代替真实订阅核验。
3. 在已批准的隔离开发应用和开发店铺，用实际签发的凭据走下列用例；检查访问日志不记录 URL 里的票据、请求头或原图，更新前后均核对服务、前端资源、反向代理及回滚版本。历史 GLOBAL 门户金库中的旧记录需由授权维护方按留存策略单独处理，不能靠本地删除断言替代。
4. 按本次变化重新核对 Listing、帮助、测试步骤、语言、套餐与视频，特别是旧版中文侧栏和新增工作台的差异。只有收到已公开的正式页面链接并核实可安装后才设置 `SHOPIFY_APP_STORE_URL`。确认全球分发范围、审核和公开上架结果，不擅自撤回或重提。

## 开发店与审核用例（待授权与目检）

- Open the app from Shopify Admin → Apps. No GLOBAL login, cookie, or shop-domain prompt. Expect an English workspace with a Chinese switch. Check Chrome incognito, desktop, narrow embedded widths, mobile and keyboard focus.
- With no plan, open the Shopify-hosted plan picker. Check **Guixin Monthly**, USD 5.00 per 30 days, eligible 30-day trial, taxes and charges as shown by Shopify. Approve only a no-charge development test. Verify the redirect, Partner contract, active trial and scheduled cancellation independently. A verification outage must show retry, not a second checkout.
- Review the 13 signed business webhook registrations, initial sync and a subsequent update. Compare one product with multiple variants, one partial refund, one fulfillment, and separately test an order access denial. Compare counts, currency and net order values with the store, not with demo values.
- Send a merchant-owned image with one product draft. Reopen the product in Shopify, verify media processing, description, draft state and SEO. Add a blog draft to an existing blog and a hidden page. Confirm exact content, tags, links and search metadata in Shopify. Do not publish. Retry the same draft and check for duplicates.
- Confirm support and privacy links, process a synthetic privacy request, uninstall, verify the old session and scheduled sync stop, reinstall and recheck billing. Confirm the three mandatory privacy topics including shop erasure with isolated fixtures; never replay deletion requests against merchant data.

## 2026-12-20 阻塞解除与生产实测

- **发布清单与版本对齐**：通过 CLI 创建版本 `review-5scopes`（`gid://shopify/Version/1303629496321`），重新生成 `.shopify/deploy-bundle/manifest.json`，权限与源码一致为 `read_locations,read_orders,read_publications,write_content,write_products`；随后已执行 `shopify app release --version=review-5scopes`，当前 active 版本为 `review-5scopes`，旧 `guixin-connector-4` 转为 inactive，消除激活版本 14 项权限与源码/部署清单 5 项权限的冲突。真实开发店重新打开已通过 5 项权限版本验证；Partner Dashboard 仍显示 Submitted。
- **Partner API**：在 Dev Dashboard 组织安全页创建仅含 `Manage apps` 权限的 Partner API 客户端（经用户明确授权），令牌只写入仓库外受限本地环境文件和服务器 systemd 600 drop-in，未进入聊天、日志、仓库或文档。用真实开发店铺 `guixin-connector-qa.myshopify.com` 的 Admin 安装令牌实测 `activeSubscription` 成功：`TRIAL`、`gid://shopify/AppSubscription/76172165199`、`trialEndsAt=2027-01-18T19:50:10Z`、`noCharge=true`、无待变更。
- **发布门禁**：注入真实配置后 `node tools/verify-shopify-release.js` 返回 `{"ok":true,"issues":[]}`；`test-shopify-embedded-billing.js` 104/104、`test-shopify-oauth.js` 26/26、全量 `npm test` 退出码 0。
- **生产部署**：`47.93.122.222:/opt/guixin-global` 已部署 34 个变更文件并重启，备份 `deploy-backups/pre-shopify-review-20261220054931-code.tgz`；`/health`、`/shopify/app`、`/css/embedded.css`、`/js/embedded.js`、`/terms`、`/privacy`、`/support`、`/ai.json` 均 200；生产进程环境已包含 `SHOPIFY_PARTNER_ORG_ID`、`SHOPIFY_PARTNER_API_ACCESS_TOKEN`、`SHOPIFY_APP_GID`。
- **真实开发店闭环**：新 App Home 在生产 iframe 正常加载，默认英文可切换中文；首次同步完成（3/3、17 商品、0 订单），业务数据与 Shopify 一致；修复多活跃库存地点时优先绑定 `Shop location`（此前两个活跃地点导致 `shopifyLocationId` 为空），重新开会话后渠道/库存警告消失；通过真实界面创建并回读：商品草稿 `gid://shopify/Product/15716196974671`（DRAFT，SEO 标题/描述已写入）、博客文章 `gid://shopify/Article/635760541775`（`isPublished=false`）、隐藏页面 `gid://shopify/Page/170338648143`（`isPublished=false`）。
- **Chrome 视觉/响应式/无痕验收**：用真实 Chrome 对生产实际 HTML/CSS/JS 在隔离无痕上下文分别以 1280×900 与 390×844 渲染核验：桌面/移动 Overview 与 Product draft 均 `overflow=false`、按钮高度桌面 37px/移动 44px、移动输入字号 16px、英中切换正确、`pageErrors=0`、`consoleErrors=0`、`badResponses=0`；截图存 `.tmp/screencast/audit-*.png`（未提交）。
- **最终完整同步**：额外核对生产全部受版本控制文件，补齐缺失的最新文档、`shopify-connector/shopify.app.toml`、`AGENTS.md`、`CONTEXT.md` 及最新 `server/store.js`/测试文件；备份 `deploy-backups/pre-final-files-20261220060541-code.tgz`。共 582 个受版本控制文件哈希与生产一致（排除运行时 data 目录与 `agents/data` 生产台账，不用本地数据覆盖生产数据）。服务重启后 `/health`、`/shopify/app`、`/css/embedded.css`、`/js/embedded.js`、`/terms`、`/privacy`、`/support`、`/ai.json`、`/demo/guixin-connector-demo.webm` 全部 200，Partner 环境变量在生产进程生效。
- **边界更新**：真实开发店的卸载→重装 UI 未在本轮完成（相关逻辑已由 HTTP 测试覆盖）；Shopify 官方审核结果、PCD 最终审批、旧 GLOBAL 门户金库删除与全平台非 Shopify 服务仍属外部边界，不冒充完成。

## App Store 政策功能补充（Like / 订阅 / 取消 / 评价 / 安装 / 卸载与订阅政策）

- **试用起止日期**：`shopify-partner.js` 从 Admin `currentAppInstallation.activeSubscriptions.createdAt` 读取订阅创建日期并与 Partner API `activeSubscription` 的 `trialEndsAt` 组合，`shopify-billing.js` 返回 `trialStartedAt`、`trialEndsAt`、`currentPeriodEnd`、`cancelAtEndOfCycle`、`pendingChange`；App Home 展示试用开始、试用结束、下个账期/可用截止、套餐状态。
- **订阅/取消订阅**：未订阅时按钮 `Subscribe in Shopify` 打开 Shopify App Pricing 托管套餐页；已订阅时同时提供 `Manage subscription in Shopify` 与 `Unsubscribe / cancel in Shopify`，均在 Shopify 托管页处理，不在应用内扣费；页面保留周期末取消权益与 Partner 失败不引导重复购买。
- **清晰订阅政策**：Gate 与 Overview 均写明 USD $5.00 / 30 天、30 天免费试用起止、自动续费、取消需在试用/周期结束前于 Shopify 操作、已安排取消保留至周期末、卸载取消订阅、价格不含适用税费及其他费用、账单/退款由 Shopify App Pricing 处理；Terms 第 5 节与 Support FAQ 同步。
- **评价（Review）**：遵循 App Bridge Reviews API，新增 `Review this app` 按钮与草稿成功后的非阻塞提示（每会话最多一次），不提供奖励、不将核心功能与评价绑定；对 `recently-installed`、`already-reviewed`、`cooldown-period`、`merchant-ineligible` 等降级代码展示友好说明。
- **喜欢（Like）**：新增 `server/shopify-app-likes.js` 与受订阅门禁保护的 `/api/shopify/app/likes`（仅保存本店商品数字 ID，不写 Shopify、不含客户个人资料）；Overview 商品支持 ♥ 喜欢/取消喜欢与“Only liked / 只看已喜欢”筛选；卸载与 shop/redact 清理收藏数据。
- **安装/卸载入口**：App Home footer 增加 `Manage or uninstall in Shopify` 直达本店 Shopify 应用安装详情页；安装仍由 Shopify App Store/Admin 发起，卸载由商家在 Shopify 确认，`app/uninstalled` Webhook 清理令牌、会话、订阅、收藏与相关数据。
- **验收**：嵌入界面静态与 mini DOM 测试覆盖试用起止、订阅/取消按钮、评价 API、喜欢过滤、卸载链接；新增 HTTP 收藏接口读写/校验/卸载清理测试；全量回归以最终 `npm test` 结果为准。

## 官方依据

- [App Store requirements — 1.1.1 / 1.2 / 2.2.3 / 2.3 / 3.1–3.2 / 4](https://shopify.dev/docs/apps/launch/shopify-app-store/app-store-requirements)
- [App Home](https://shopify.dev/docs/api/app-home)、[ID tokens](https://shopify.dev/docs/apps/build/authentication-authorization/id-tokens)、[iframe protection](https://shopify.dev/docs/apps/build/security/app-server/set-up-iframe-protection)
- [Shopify App Pricing](https://shopify.dev/docs/apps/launch/billing/shopify-app-pricing)、[Partner activeSubscription](https://shopify.dev/docs/api/partner/latest/queries/activeSubscription)
- [Shopify Order](https://shopify.dev/docs/api/admin-graphql/2026-10/objects/Order)、[stagedUploadsCreate](https://shopify.dev/docs/api/admin-graphql/2026-10/mutations/stagedUploadsCreate)
- [Access scopes](https://shopify.dev/docs/api/usage/access-scopes)、[protected customer data](https://shopify.dev/docs/apps/launch/protected-customer-data)、[privacy webhooks](https://shopify.dev/docs/apps/build/compliance/privacy-law-compliance)
