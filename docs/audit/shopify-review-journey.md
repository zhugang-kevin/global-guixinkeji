# Guixin Connector · Shopify 上架前交付核对

> **当前结论见 [connector10 生产交付与 Shopify 上架核对](shopify-connector10-release.md)。** GLOBAL 运行版 `23b8cd4` 已部署，生产配置和开发店只读复验通过，Shopify `published=false`。以下为历次记录；旧分支的未发布、配置门禁、套餐按钮和素材状态不适用于本次交付。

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

## 2026-12-20 最终上线前复核（Shopify 通用最佳实践 + 全流程 + 日志安全）

### 1. 对照 Shopify Best practices for apps（General requirements）

| 官方要求 | 本 App 的落地证据 | 结论 |
|---|---|---|
| 安装后立即授权，重装重新认证 | `embedded=true`；App Home 从 App Bridge 取得当次 ID token；`/api/shopify/app/session` 校验签名与 claims 后走 token exchange，自动绑定当前店铺，不要求 GLOBAL 注册或手填域名；伪造 ID token 返回 401。 | 已落实并由 HTTP/界面测试覆盖 |
| 仅请求必要权限 | `shopify.app.toml`、`deploy-bundle/manifest.json`、运行时默认 scope 均为 `write_products,read_publications,read_orders,read_locations,write_content`；不申请 `read_themes/write_themes`；不写主题文件。 | 已对齐，5 项权限 |
| 不使用弹出窗口完成关键功能 | 套餐管理使用 App Bridge 顶层跳转 `global.open(url, '_top')` 打开 Shopify App Pricing 托管页；OAuth 由 Shopify 安装流程发起。 | 已落实 |
| 收费必须走 Shopify App Pricing / Billing | 单套餐 `Guixin Monthly`：USD $5.00 / 30 天、30 天免费试用；Partner API `activeSubscription` 为权威门禁；不调用 `appSubscriptionCreate`；取消/管理/退款均在 Shopify 托管页处理；查询失败提示重试而非重复购买。 | 已落实并在真实开发店实测 TRIAL |
| 兼容 Chrome 无痕、SameSite 与 Cookie 限制 | 嵌入前端只把内部会话保存在内存，请求 `credentials: 'omit'`，不依赖第三方 Cookie 或 localStorage 作为认证来源；已在 Chrome 无痕桌面/移动视口验证。 | 已落实 |
| 性能：不影响独立站速度 | App 不注入 storefront 脚本或主题扩展；嵌入页资源仅为自有 CSS/JS（`embedded.js` 36.9KB、`embedded.css` 4.4KB，gzip 后约 13.1KB + 1.7KB），无外部字体依赖；写入 Shopify 的内容仅创建未发布草稿。 | 对店面 Lighthouse 无直接脚本影响 |
| 商店 Listing 内容准确 | 名称 `Guixin Connector`（品牌前置、16 字符）；Listing 已填写英文介绍、5 项功能、支持/隐私/条款、测试说明；外部 Listing 提交后处于审核状态，本轮未修改被锁定字段。 | 历史提交状态为 Submitted；结果由 Shopify 决定 |
| 帮助与支持入口 | App Home 页脚提供 Get help `/support`、Privacy `/privacy`、Terms `/terms`；生产均为 200；支持页含订阅、取消、评价与卸载说明。 | 已落实 |
| 隐私与数据最小化 | 3 个强制隐私 Webhook 保留；订单仅同步金额/退款/履约等必要字段；嵌入令牌 AES-GCM 加密，卸载清理令牌/会话/订阅/收藏；访问日志中的 `id_token` 现已脱敏。 | 已落实 |
| 审核准备 / English screencast | 现有英文演示视频 1920×1080、1 分 28 秒；本轮 49 张最终界面截图与走查清单补齐政策功能证据，供审核补件或后续版本更新使用。 | 已有视频与证据；不伪称已重新提交 |

### 2. 真实浏览器全流程与缺陷修复

- 隔离环境启动真实服务与真实 Chrome，完成 **49 张前端截图**、**13 项自动校验通过**，页面脚本错误、控制台错误、非预期 HTTP 4xx/5xx 与失败请求均为 **0**。覆盖：登录入口、注册与生产邀请页、免登录样品体验、等待开通、未开通登录拦截、平台后台开通、商家首次登录、真实表单建店、24 个商家主要视图、平台运行台/操作记录/管理台、4 个公开页面、5 张 Shopify App Home（概览/喜欢与筛选/订阅试用/中文/移动端）、3 张移动端页面及生产真实注册页。
- 本轮发现并修复真实契约缺陷：平台后台“开通/续期”把实收金额按字符串提交，而后端契约要求数字，填写金额会返回 400 `CONTRACT_VIOLATION`。已修复为显式数字转换并校验非负值，同时新增界面回归测试；真实浏览器开通返回 HTTP 200，状态 `authorized=true`、金额 1999、12 个月到期日落盘。
- 完整测试结果：`cd server && npm test` 退出码 0；`verify-local` 107 / 0；`test-endpoint-coverage.js` 155 / 0（236 条路由全部引用）；`test-branch-exhaustion.js` 206 / 0（236 条路由 × 1346 个声明分支）；新增界面回归测试通过。

### 3. 生产访问日志中的 id_token 泄漏修复

- 复核发现 Shopify Admin 打开内嵌页时会把 `id_token` 放在初始 URL 查询串，Nginx 默认 combined 日志会记录完整查询串；`/var/log/nginx/access.log` 命中 73 行。页面自身 `no-referrer` 只阻止后续请求外带 Referer，不能覆盖入口请求行。
- 修复：在 Nginx `http` 上下文增加 `map` 与 `log_format redacted`，对 `$request` 与 `$http_referer` 中的 `id_token` 参数值改写为 `[redacted]`；全局与 HTTPS 站点 access log 均使用脱敏格式；已通过 `nginx -t` 并重载 Nginx。使用测试参数请求 `/health?id_token=...` 验证日志落盘为 `id_token=[redacted]`。
- 历史清理：对 `/var/log/nginx` 下全部明文日志就地脱敏，共替换 73 处；复查全部明文与 `.gz` 轮转日志，原始 `id_token` 命中数为 0；恢复 `access.log` 属主为 `www-data:adm`。

### 4. 生产同步与交付物

- 代码修复与缓存版本 `20261220connector9` 已部署到 `47.93.122.222:/opt/guixin-global`，备份 `deploy-backups/pre-admin-amount-fix-20261220-code.tgz`；本地与生产 `app/js/views.js`、`app/index.html` 哈希一致，生产 `/health` 200，服务 active，Nginx 配置测试通过。
- 走查脚本：`tools/capture-e2e-presentation.js`；清单：`docs/presentations/e2e-run-manifest.json`；截图目录：`docs/presentations/screenshots/`（49 张）。
- 交付演示文稿：`docs/presentations/规芯跨境系统_全流程走查报告_20261220.pptx`（25 页）、`docs/presentations/规芯跨境系统_市场推广介绍_20261220.pptx`（12 页）。

### 5. 外部边界（不冒充完成）

- Shopify App Store 官方复审结果、PCD 最终访问批准、App Store 公开上架状态只能由 Shopify 官方决定；本轮未伪造审核结果，也未改动审核中锁定 Listing/配置。
- 现有英文演示视频仍是已提交版本；本轮新增最终界面证据可随审核补件或下一版本一并提交。
- 旧的 GLOBAL 门户外部令牌金库删除、第三方货代真实 API 对接仍属外部依赖；9610 出口清单已按公开的 **CEB603Message（InventoryHead/InventoryList/BaseTransfer）** 与 **CEB604Message（invtNo/returnStatus/returnTime/returnInfo）** 规范实现外部申报适配器（模式 A 报关行/外综服 HTTP、模式 B 单一窗口 HTTP + 电子签名服务、人工回执录入、待回执/退单/异常证据、重试与幂等）；PingPong 已按官方公开 token 协议接入授权验证（test/sandbox/production 域名、Bearer token 内存缓存、错误映射、`POST /api/settlement/pingpong/verify`、前端验证按钮），批量对账单在官方未公开下载接口前继续 CSV 兜底。未配置正式通道时继续导出清单/表格，真实服务商网关联调仍需外部测试地址、官方返回字段与凭据。详见 `docs/runbooks/customs-9610-adapter.md` 与 `docs/runbooks/pingpong-open-platform.md`。

### 6. PingPong Checkout 终端收单（云 MIS）全栈接入与校验（2026-12-20）

- 依据用户提供的官方文档入口逐页核对公开规约：云 MIS `unifiedPay`、`payment/query`、`payment/refund`、`refund/query`、`payment/misCancel`、签名规约、状态码表、交易状态与幂等、异步通知及支付通知字段。
- 修正核对中发现的偏差并全链路落地：
  - 状态采用官方枚举，并兼容查询页 `IPROCESSING` 与状态页/通知 `PROCESSING` 两种官方写法（统一归为 `PROCESSING`，保留 `upstreamStatus`）；`SUCCESS/CANCEL/CLOSED` 终态与 `AUTH_SUCCESS` 不回退。
  - `requestTime` 强制 13 位毫秒；`timeExpire` 10 位秒级，不传默认 3 天，低于 1 分钟/高于 3 天按官方规则收敛；`captureDelayHours` 仅支持 0（未接入 Capture/Void，不冒充支持手动请款）。
  - 签名严格按官方：剔除 `sign`/空值、ASCII 升序、`secretKey` 前置盐、SHA256/MD5 大写十六进制；请求、同步响应与异步通知均验签，响应缺少签名或 `accId/clientId` 不一致时拒绝落账。
  - 校验 `<`/`>` 与控制字符、官方字段长度与枚举；退款仅允许 `SUCCESS` 主交易、累计退款按微单位精确比较不超额、POS 设备字段必传、不发送官方未定义的 `remark`；响应/通知的 `merchantTransactionId`/`transactionId`/金额/币种/状态必须与本地一致，不一致明确标记或拒绝更新。
  - 每商家独立 AES-256-GCM 加密凭证库，明文密钥不落盘、不回显；`accId+clientId` 禁止跨商家重复绑定；`secretKey` 留空更新保留原密钥与默认信息；凭证库与订单/退款按 owner 严格隔离。
  - 公开异步通知 `POST /api/settlement/pingpong/instore/notify` 无需登录态但必须验签，按 `accId+clientId` 路由到对应商家；成功返回 200 JSON（符合官方非 `FAIL` 约定），失败返回 401/400/404 触发官方重试。
  - 前端「收款与结汇 → PingPong 终端收款（云 MIS）」提供凭证配置、发起收款、二维码展示、查询、退款、退款记录/退款查询与取消；货币改为任意三位 ISO 代码输入，避免前端清单遗漏官方支持币种。
- 自动化与真实浏览器验证：
  - `server/test-pingpong-instore.js`：**162 / 0**，覆盖签名算法、凭证加密隔离、20 项非法入参、下单/查询/退款/退款查询/取消/通知全链路、终态保护、字段一致性、错误映射、多租户隔离与 HTTP 全链路、密钥零泄露。
  - 完整 `cd server && npm test` 退出码 **0**；`test-branch-exhaustion.js` **228 / 0**（250 条路由 × 1427 声明分支，V8 块覆盖率 **60.28%**）；`test-endpoint-coverage.js` **155 / 0**；`test-ux-language.js` **18 / 0**；`test-reality-audit.js` **150 / 0**；`audit-platform-surface.js --check` 通过（90 写契约全部匹配，未匹配 0）。
  - 真实 Chrome 浏览器验收：商家账号进入收款与结汇，终端收款卡片可见，通过真实弹窗保存凭证后显示“终端凭证已配置”，页面无脚本异常/控制台错误/失败请求/4xx，密钥未出现在页面或接口响应。
- 生产部署：提交 `f912f06` 已推送；生产备份 `deploy-backups/pre-pingpong-instore-20261220151741-existing.tgz`；15 个文件本地与生产 SHA-256 全部一致（`HASH_MATCH_15_15`）；`guixin-global` active，公网 `/health` 200，`views.js?v=20261220instore1`，边界已注册 `pingpong_instore_payments`，公网公开通知入口返回结构化 JSON。生产已确认注入 `OPC_DATA_KEY`（未回显值）。
- 运营说明与上线检查见 `docs/runbooks/pingpong-instore.md`。真实交易联调仍需商家自己的 PingPong 终端商户凭证；系统不内置官方密钥、不伪造交易结果；GMC 串口 API 与预授权请款/撤销未纳入本次实现。

### 7. 云途物流（YunExpress）开放平台全栈接入与平台级通道校验（2026-12-20）

- **架构定位（按用户纠正落地）**：云途是平台统一接入并维护的共享货代物流通道，适用于全部入驻商家，不是单个商家的私有接入。平台负责人（超级管理员）在「平台管理 → 平台物流通道」维护平台级凭证与默认发件人，商家在「发货与物流 → 云途物流官方连接」只读看到平台开通状态并使用服务；各商家的本地运单、轨迹、订阅操作按 `owner` 严格隔离。架构支持后续在平台物流通道继续扩展 4PX、燕文等其他货代（`server/carrier-integrations.js` 的 `PROVIDERS`）。
- 通过官方开放平台公开文档接口（`open.yunexpress.cn` 的文档中心接口字典、公共文档、接口详情，需 `locale-language: zh-CN` 与 `businessLineCode: yt`）逐项核对官方认证与接口 schema，并将官方请求 schema 固化到 `server/yunexpress-schemas.json`。
- 官方认证与签名落地：
  - 沙盒 `https://openapi-sbx.yunexpress.cn`、生产 `https://openapi.yunexpress.cn`；令牌 `POST /openapi/oauth2/token`，请求体 `grantType=client_credentials` + `appId` + `appSecret` + `sourceKey`。
  - 业务请求头 `token`、`date`（13 位毫秒，官方 300 秒时钟偏差要求）、`sign`、`Content-Type`、`Accept-Language: zh-CN`。
  - 签名原文按 `body`、`date`、`method`、`uri` 字段名正序拼接（无请求体不带 `body`），HMAC-SHA256 后 Base64；GET 查询串按键排序编码，签名 URI 与实际请求完全一致。
  - 访问令牌只保存在服务进程内存并按平台通道环境/凭证摘要缓存；仅对 `0200401001`/`0200401002` 刷新令牌并重试一次；业务 POST 网络/5xx 不自动重试，避免重复下单。
- 已接入官方服务（共享平台级凭证，不内置官方密钥）：
  - 验证平台通道、查询物流产品、运费试算、单票寄件、查询运单详情、获取运单标签、撤销运单、查询运单轨迹/全程轨迹、按运单号订阅/取消订阅/查询订阅关系、按物流产品订阅/取消订阅/查询订阅关系。
  - 平台级凭证与默认发件人加密保存于独立的 `carrier_integrations.json`（AES-256-GCM），接口不回显 `appSecret`/`sourceKey` 明文；切换沙盒/生产环境强制重填该环境 `appId`/`appSecret`，避免混用；非法更新不会覆盖已有配置。
  - 权限控制：保存/验证平台通道仅超级管理员可用，普通商家 403；商家读取同一凭证入口只得到平台开通状态（无 `appId`/`appSecret`/`sourceKey`）；新增 `GET /api/admin/carriers` 仅平台负责人可读；合同 `logistics.yunexpress.credentials` 声明 `requireSuperAdmin: true`；物流边界由 `yunexpress_credentials` 调整为 `carrier_integrations`。
  - 验证状态与入口完善：平台通道持久化 `verifiedAt/verifiedBy/verifiedEnvironment`，验证成功才显示「平台已开通并验证」；未验证、验证失败或修改凭证后显示「尚未验证」并自动清除旧验证标记。平台管理新增「手动运费参考费率」卡片供平台负责人维护全局参考费率，商家端移除无法提交的费率导入卡片；手动轨迹卡片文案修正为指向云途官方轨迹入口；客服授权失败话术改指「平台管理 → 平台物流通道」。
  - 按官方 schema 递归校验必填、类型、长度、数值范围与枚举，多余项剔除后再发官方；补充校验多包裹时 `sku_code` 必填、订阅最多 50 个、订阅模式/查询类型枚举。
  - 核对并注明官方文档内部不一致：`declaration_info.unit_price/unit_weight` 的 schema 最小值写 1，而 constraint 与说明写 0.01/0.001，按说明精度执行；`sensitive_type` 枚举描述归一为 `W/D/F/L`；`label_type`/单位枚举按文档文字补足；试算 `LB/LBS` 与大小写单位归一。
- 本地系统联动：
  - 官方下单回执写入当前商家自己的本地运单（`carrier=云途`、运单号/跟踪号/客户订单号、`source=yunexpress-api`、`carrierApiSynced=true`），不估算运费（`costCny=null`，界面显示以官方账单为准），重复下单按运单/客户订单幂等更新，不重复追加事件。
  - 官方运单详情同步承运商状态；轨迹 `package_status` 映射本地状态 `N/F→created、T→in_transit、D→delivered、E/R→exception、C→cancelled`；已签收/已撤销终态不因后续在途回退；轨迹事件去重并明确区分官方事件与人工事件；撤销成功同步本地为已取消。
  - `POST /api/logistics/freight/quote` 对 `provider=云途` 使用平台级云途通道调用官方试算，返回官方金额/币种列表，不做汇率换算；4PX/燕文骨架保持诚实 `NO_CREDENTIAL`。
  - 明确不曲解订阅能力：官方 `subscribe-by-*/get` 返回订阅关系配置，不是轨迹明细；实际轨迹继续调用 `track-service/info/get` 或 `getAllForOPenApi`。
  - 前端：商家「发货与物流 → 云途物流官方连接」仅显示平台统一开通状态与全部业务操作按钮，无凭证配置/验证按钮；平台管理「平台物流通道」卡片提供配置云途物流（平台级）、验证云途通道、刷新通道状态，说明平台级配置作用于全部入驻商家且数据按商家隔离、后续可扩展其他货代。
- 验证结果：
  - `server/test-yunexpress.js`：**137 / 0**，覆盖官方常量、签名结果、官方 schema 合法/非法校验、平台级凭证加密/脱敏/环境切换/非法输入保护、验证状态标记/清除/修改凭证重置、角色权限差异、令牌缓存/过期刷新一次/错误映射、全部业务服务、本地运单同步/幂等/终态保护、两商家共享平台通道但运单/轨迹隔离、HTTP 全链路与密钥零泄露。
  - 完整 `cd server && npm test` 退出码 **0**；`server/test-branch-exhaustion.js` **252 / 0**（272 条路由 × 1554 声明分支，V8 块覆盖率 **60.15%**）；`test-endpoint-coverage.js` **155 / 0**（272 条路由全部被测试引用）；`test-ux-language.js` **18 / 0**；`test-reality-audit.js` **150 / 0**；`test-platform-services.js` **32 / 0**；`test-platform-surface.js` **14 / 0**；`audit-platform-surface.js --check` 通过（272 固定入口、98 写契约全部匹配、未匹配 0、未登记 0、专用入口测试引用缺失 0）。
- 生产部署：提交 `6441e18` 已推送；本轮备份 `deploy-backups/pre-logistics-verify-20261220171257-existing.tgz`；15 个文件本地与生产 SHA-256 全部一致（`HASH_MATCH_15_15`）；`guixin-global` active，公网 `/health` 200，资源版本 `views.js?v=20261220yunexpress3`；旧 `server/yunexpress-vault.js` 已从生产移除，物流边界已注册 `carrier_integrations` 与 `yunexpress_subscriptions`，未登录读取 `/api/logistics/yunexpress/credentials` 与 `/api/admin/carriers` 均返回 401；生产 `OPC_DATA_KEY` 已注入（未回显值）。此前提交 `bd4374e` 已部署平台级架构并被本轮提交覆盖（备份 `deploy-backups/pre-platform-carrier-20261220163111-existing.tgz`）。
- 真实浏览器验收：
  - 生产 KEVIN PROFILE Chrome（平台负责人「凯文」）：平台管理页显示「平台物流通道」与新增「手动运费参考费率」卡片；观察到平台负责人已在生产保存云途沙盒配置，但状态为「已配置（尚未验证）」，点击「验证云途通道」后云途官方返回 `0200412101：应用id或应用秘钥错误`，系统如实显示失败且未标记已验证；当前保存的来源标识脱敏为「云途 ***T团队」，与先前记录的沙盒来源标识不一致，需平台负责人重新核对并填写。
  - 本地隔离真实 Chrome：平台负责人页面保存凭证后显示「尚未验证」，点击验证（使用本地签名桩）后状态变为「已验证」并显示验证结果，「手动运费参考费率」卡片可用且示例模板可填入；商家页面显示「平台已开通并验证云途官方物流（沙盒）」，无配置/验证按钮、无密钥回显、无可误操作费率导入卡片；所有检查 14/14 通过，无脚本异常/控制台错误/失败请求/4xx/5xx。
- 当前外部边界：生产平台级云途配置已保存但尚未验证通过（官方返回 `0200412101`）。需平台负责人在云途开放平台核对当前沙盒应用的 appId、完整 appSecret 与 sourceKey（此前记录的 sourceKey 为 `dgsr3qaq`，当前生产脱敏显示不一致），在真实浏览器「平台管理 → 平台物流通道」重新填写保存后点击「验证云途通道」；敏感密钥由本人在浏览器输入，不发送到聊天，本轮未代填或回显密钥。此前商家级初版提交 `d701e74` 已被本轮平台级架构取代，不可再按商家级部署对待。真实沙盒/生产联调仍需平台方到 `open.yunexpress.cn` 注册/管理应用并申请权限、到云途用户中心申请生产 APPID/API 密钥；系统不代替账号注册或验证码操作。事件订阅加密回调（Encrypt Key）、B2B 大货、退件、异常工单、账单、IOSS/VAT/CPSC 与面单文件下载代理未纳入本次实现，不冒充已接通。

### 8. 超级管理员平台服务内容补齐：PingPong 与单一窗口（2026-12-20）

- 按官方公开页面核对并补齐平台管理缺失服务内容：
  - PingPong Checkout 官方文档（`acquirer-api-docs-v4-en.pingpongx.com/notes/zh/...`）公开列出云 MIS 终端、GMC 串口、在线支付多种接入方式、支付后处理/订阅/Tokenization/争议/Marketplaces 与 SFTP 对账服务。此前“官方未提供批量对账单下载”的表述不准确，实际官方通过 **SFTP 对账服务**下发 zip 文件：申请邮箱 `acq-tech-mc@pingpongx.com`（抄送 `acq-ts@pingpongx.com`），需提交服务器 IP 白名单、RSA 公钥、ClientId；测试地址 `test-ppsftp.pingpongx.com:22222`、生产 `ppsftp.pingpongx.com:22222`；目录规则 `clientId/登录名`、日 `YYYYMMDD`、周 `YYYYMMDD-YYYYMMDD`、月 `YYYYMM`；结算周期 CYCLE (D+N)/WEEKLY/MONTHLY（UTC+0）；对账单工作表含 Settlement Report / Purchase / Refund / Chargeback / Reserve / Deposit / Withdrawal / Other Fee / Adjustment。
  - 中国国际贸易单一窗口官方门户与公开办事指南（`www.singlewindow.cn`、`cq.singlewindow.cn`、`zj.singlewindow.cn`）核对：公开服务覆盖货物申报、舱单、运输工具、企业资质、监管证件、原产地证、税费、出口退税、跨境电商等 25 大类 1010 项服务；9610 需办理海关注册登记/跨境电商企业资质、电子口岸 IC 卡/数字证书、申报主体备案与传输 ID；清单核放后于次月 15 日前按“八同原则”汇总申报，综试区符合条件（单票 5000 元以内等）可清单核放、汇总统计；2024 年第 167 号公告明确 9610 零售出口无需传输收款单电子信息。
- 新增平台与服务能力：
  - 新增 `server/platform-service-catalog.js` 固化官方公开资料、官方链接、PingPong 服务目录与 SFTP 对账指南、单一窗口服务目录与 9610 办事要点。
  - 新增 `GET /api/admin/services/overview`（仅超级管理员）：汇总平台物流通道、PingPong 终端配置商家数/交易/退款数量与官方服务目录、报关通道状态与批次/提交尝试汇总、单一窗口指南；普通商家 403、未登录 401，不返回任何商家密钥或订单明细。
  - 新增 `GET /api/settlement/pingpong/reconciliation`（登录后）：返回 PingPong 官方 SFTP 对账指南并明确 `sftpConfigured:false` / `autoPullAvailable:false`；修正 `pingpong-api.js` 验证与同步提示，不再误称官方没有对账文件，自动 SFTP 拉取未开通时保持诚实 `NOT_IMPLEMENTED` 并继续表格导入兜底。
  - 新增 `GET /api/customs/guide`（登录后）：返回单一窗口官方服务目录、企业资质/备案、清单核放/汇总申报/汇总统计/八同原则/政策依据与当前 9610 通道状态。
  - 修复 PingPong 对账单导入入口：`POST /api/settlement/pingpong/import` 去掉仅平台负责人限制，普通商家可导入自己账号的对账单（若试图指定其他 owner 返回 403），商家「收款与结汇 → 批量导入回款」卡片重新可见可用；平台负责人仍可指定账号导入。
  - 平台管理新增「平台支付与对账服务（PingPong）」「平台报关服务（跨境电商 9610 / 单一窗口）」卡片与刷新按钮；商家「收款与结汇」新增「PingPong 官方对账服务（SFTP）」卡片并修正凭证验证说明；商家「出口报关」新增「单一窗口官方办事指南（跨境电商 9610）」卡片。
- 验证：
  - `server/test-platform-services.js` **34 / 0**；`test-pingpong-api.js` **33 / 0**；完整 `npm test` 退出码 **0**；`test-branch-exhaustion.js` **252 / 0**（272 条路由 × 1554 声明分支，V8 覆盖率 **60.15%**）；`test-endpoint-coverage.js` **155 / 0**（272 条路由全部引用）；`test-ux-language.js` **18 / 0**；`audit-platform-surface.js --check` 通过（272 固定入口、98 写契约全部匹配）。
  - 本地真实 Chrome 隔离验收 **8 / 8**（`server/test-new-views-ui.js` 5 / 0 额外覆盖商家端 PingPong 官方对账指南与对账单导入卡片可见性）：平台管理显示 PingPong 服务目录/终端汇总/SFTP 官方说明与单一窗口 9610 办事指南，不泄露终端密钥；商家收款页显示官方 SFTP 对账指南且无旧错误说法；商家报关页显示单一窗口官方指南与官方入口；无脚本异常/控制台错误/失败请求/4xx/5xx。
- 生产部署：提交 `722f476` 已推送；生产备份 `deploy-backups/pre-platform-services-20261220174203-existing.tgz`；16 个文件本地与生产 SHA-256 全部一致（`HASH_MATCH_16_16`）；`guixin-global` active，公网 `/health` 200，资源版本 `views.js?v=20261220platformservices1`；未登录访问 `/api/admin/services/overview`、`/api/settlement/pingpong/reconciliation`、`/api/customs/guide` 均返回 401；生产已有 `server/data/carrier_integrations.json` 予以保留、未被部署覆盖。
- 补充部署：提交 `2db01d2` 已推送（商家自助导入 PingPong 对账单权限/可见性修复）；生产备份 `deploy-backups/pre-pingpong-import-20261220175041-existing.tgz`；9 个文件本地与生产 SHA-256 全部一致（`HASH_MATCH_9_9`）；`guixin-global` active，公网 `/health` 200，资源版本 `views.js?v=20261220platformservices2`；`server/data/carrier_integrations.json` 保留未覆盖。
- 外部边界（不冒充完成）：PingPong 在线收银台、GMC 串口、订阅/Tokenization/争议与自动 SFTP 对账拉取尚未接入，需官方凭据/开通或另行接入；PingPong SFTP 需先按官方指南申请开通；单一窗口实际自动申报仍需企业资质、电子口岸卡介质/数字证书与所在地电子口岸或报关行网关联调，未配置时仅导出清单与人工录入官方回执。

### 9. 主题设计体系升级：Signal Grid 2.0 与全链路电商 UX（2026-12-20）

- 公开资料核对：读取 Shopify 官方设计页、Shopify Theme Store、Shrine、Qualimero、Sledge 与 MotionSites.ai 公开页面正文，提炼 15 条设计原则与页面模式，沉淀到 `docs/specs/theme-design-principles-2026.md`，并更新 `docs/specs/3c-brand-v1.md` 与 `docs/architecture/platform-current.md`。ThemeForest 页面返回 403 / 人机验证，未绕过验证，仅作为二手背景资料。
- `shopify-3c-v1` 从骨架升级为 Signal Grid 2.0（0.4.0）：
  - 重写 `assets/theme.css`：深石墨夜间场 + 可配置主色派生高光 + 64px 网格、展示级大标题、等宽规格排版、深/浅场交替；保留焦点环、减少动画、RTL、移动断点。
  - 首页：重写 `main-hero`（支持真实 featured_product / hero_image / 事实 rail），新增 `editorial-story`、`collection-showcase`、`compatibility-band`，保留并升级价值主张、精选集合与 FAQ。
  - 商品发现：商品卡支持悬停第二图、srcset、划线价、单规格真实快速加购与多规格选择入口；集合页加入真实 `collection.filters`、`sort_by` 与移动筛选开关。
  - 商品页：主图图库+缩略图切换、规格高亮、更多 metafields 规格行、政策链接、移动端吸底加购。
  - 搜索/购物车：Header 搜索面板；新增 `sections/cart-drawer.liquid` 与原生 `/cart.js`、`/cart/add.js`、`/cart/change.js` 抽屉购物车、Toast、渐进增强回退。
  - 无障碍与性能：`data-reveal` 仅在 JS 生效后启用（无 JS 保持可见）、Esc/焦点返回/aria 展开状态、响应式图片首屏高优先级与懒加载、无第三方库。
- 验证与部署：
  - `shopify theme check --path shopify-3c-v1`：**34 files inspected, no offenses**。
  - `server/test-3c-theme-skeleton.js`：**79 / 0**；完整 `cd server && npm test` 退出码 **0**。
  - 本地 Chrome 静态预览：1440 桌面与 512 移动断点截图检查，修复移动网格 min-width 溢出，无横向滚动/无脚本错误。
  - 提交 `7a5dd2c` 已推送；生产 `/opt/guixin-global/shopify-3c-v1`、设计规范与相关服务文件已同步，主题 37 个文件 SHA-256 全部一致（`THEME_HASH_MATCH_37_FILES`），备份 `deploy-backups/pre-theme-signal-20261220221049-existing.tgz`，`guixin-global` active，公网 `/health` 200。
- 边界：以上为本地与服务端主题包交付验证；未在未获明确发布授权与回滚锚点前上传/替换 Shopify 线上 MAIN 主题，真实店铺预览验收仍需店铺授权后执行。

### 10. 跨系统闭环修复：PingPong 凭证与单一窗口/9610 报关（2026-12-20）

- 按“官方资料 ↔ 后端适配器/金库 ↔ 契约/路由 ↔ 超级管理员界面 ↔ 商家界面 ↔ 身份门户 ↔ 测试/文档 ↔ 生产配置”逐项对照修复：
  - **PingPong 门户状态不同步**：GLOBAL 验证成功后原先未回写身份门户收款账户状态，后续 `fetchStatements` 检查门户 `account.status === 'verified'` 会误报 `ACCOUNT_UNVERIFIED`。现 `verifyAccount` 官方 token 验证通过后调用门户 `/api/collections/verify` 并返回 `portalSynced/portalError`；新增 `saveAccount/getAccountStatus`，通过 `account-client.importCollection` 写入门户 `/api/collections/import` 加密金库（不要求商家手工跳转门户），随即调用官方验证并同步门户状态。
  - **PingPong 凭证接口/前端**：新增 `GET/POST /api/settlement/pingpong/account` 与 `settlement.pingpong.account` 写入契约（`pingpong_credentials`）；GET 只返回脱敏环境/appId/clientId/验证状态，POST 校验环境/appId/appSecret/clientId，验证失败保留 `saved:true` 并返回官方错误码，密钥与 access_token 不回显、不落盘 GLOBAL。商家「收款与结汇 → PingPong 开放平台凭证」卡片显示脱敏状态并提供「配置开放平台凭证」弹窗与「验证 PingPong 凭证」按钮；补充 `IDENTITY_NOT_CONFIGURED/IDENTITY_UNAVAILABLE/IDENTITY_ERROR` 客服话术。
  - **单一窗口通道只能靠环境变量**：新增 `server/customs-channel-config.js` 平台级加密金库 `customs_channel.json`（AES-256-GCM，`pii-crypto`），支持 `manual/broker_http/single_window_http`、`xml/json`、`gateway/signer_http`、dxpId/copCode/copName、报关行/单一窗口/独立签名服务地址与访问令牌，校验非法模式/格式/地址/不安全字符并支持留空保留原令牌；新增 `GET/POST /api/customs/channel`（仅超级管理员；POST 走 `customs.channel.save` 契约与审计上下文）。适配器与核心在已保存金库配置时以其为运行时配置，否则回退环境变量。
  - **CEB603/CEB604/八同汇总闭环**：新增 `GET /api/customs/ceb603`（生成/查看 CEB603 XML 与 JSON，不改变批次状态、不伪造提交）、`POST /api/customs/receipt-import`（`customs.receiptImport` 契约，导入 CEB604 XML/兼容 JSON：120/300/500/399→submitted、800/899→released、3→202 pending、100→400 rejected、无效→400 invalid，已申报只可补放行、已放行不可重复，记录 `ceb604-import` 来源与原始回执）、`GET /api/customs/summary-declaration?month=YYYY-MM`（仅已放行+官方回执+B 业务类型，按公开八同原则分组并输出按币种合计/来源批次/排除数量，不代替正式申报）。修复测试中发现的问题：适配器 `submitDeclaration` 未消费运行时 `runtime`、汇总分组缺 `digits` 辅助、导入无效回执 HTTP 状态应为 400、汇总月份不应按本地导入回执时间漂移（`declarationReceiptAt` 已从月份归属移除）。
  - **前端与后台界面**：商家「出口报关」新增「汇总申报（八同原则）」卡片、批次操作「看 CEB603」「导入 CEB604 回执」弹窗与回执结果刷新；平台管理「平台报关服务」卡片显示平台金库脱敏状态并提供「配置平台报关通道」弹窗（令牌框只提示已加密保存/留空保持，不回显）；`app/index.html` 资源版本更新为 `views.js?v=20261220crosssystems1`。
  - **文档与审计**：更新 `docs/runbooks/pingpong-open-platform.md`、`docs/runbooks/customs-9610-adapter.md`；重新生成 `docs/audit/2026-12-19-routes.md`（`audit-platform-surface.js --check`：279 固定入口、101 契约/写契约全部匹配、未匹配 0）。
- 验证结果：
  - `server/test-customs-channel.js` **73 / 0**（金库校验/加密落盘/不回显、权限 401/403、运行时提交真实 HTTP 桩、CEB603 导出、CEB604 各状态导入、重复/跨租户边界、八同汇总分组与月份/模式/租户隔离）；`server/test-customs-declaration.js` **59 / 0**；`server/test-pingpong-api.js` **43 / 0**（门户验证状态回写、`GET/POST /api/settlement/pingpong/account` 脱敏/保存/失败、零密钥泄露与未绑定邮箱保护）；`server/test-platform-services.js` **34 / 0**。
  - `server/test-branch-exhaustion.js` **253 / 0**（279 条路由 × 1592 声明分支，V8 块覆盖率 **60.40%**）；`test-endpoint-coverage.js` **155 / 0**（279 条路由全部引用）；`test-ux-language.js` **18 / 0**；`test-reality-audit.js` **150 / 0**；`test-platform-surface.js` **14 / 0**；`test-fake-appearance.js` **55 / 0**；`test-new-views-ui.js` **6 / 0**（新增商家界面 PingPong 弹窗、CEB603 查看、CEB604 导入、八同汇总联动）；完整 `cd server && npm test` 退出码 **0**。
  - 真实 Chrome/CDP 验收 `node tools/verify-browser.js`：**71 / 0**，覆盖平台管理真实渲染并打开平台报关通道配置弹窗、切换真实商家会话验证收款页 PingPong 开放平台凭证卡片与配置弹窗；无未捕获 JS 异常、无 console.error、无失败请求、无 4xx/5xx，截图 4 张已更新。
- 门户跨项目补齐（`apps/identity`，生产 `/opt/guixin-identity`）：
  - 复核身份门户 `/api/collections/import` 发现其要求 `db.users` 必须已有该邮箱门户账号，GLOBAL 本地商家保存 PingPong 凭证会被 404 `USER_NOT_FOUND` 阻断；门户 PingPong 验证说明仍写“批量对账单公开 API 未提供，请继续用 CSV 导入”，与官方 SFTP 对账指南及 GLOBAL 文案冲突。
  - 门户修复：内部导入端点（仅 `X-SSO-Secret`）不再要求先有门户登录账号，仍按 `normalizeCollectionFields` 校验并 AES 加密落库，后续注册/登录同邮箱门户即可看到；`verifyCollection` 的 PingPong 说明改为官方 SFTP 对账服务 + 表格导入兜底。`test-portal-audit.js` 新增无门户账号内部导入/解析/密文落盘/无密钥 403 用例，门户测试 **40 / 0**；生产备份 `deploy-backups/pre-cross-system-20261220222953-existing.tgz`，`server.js` 本地与生产 SHA-256 一致（`23be8e11…`），`guixin-identity` active，`https://guixinkeji.cn/` 200。
  - GLOBAL 同步增加邮箱校验：`account-client` 对未绑定有效邮箱的账号保存/同步门户凭证返回 `IDENTITY_EMAIL_REQUIRED`（不发送密钥到门户），补充对应客服话术；`test-pingpong-api.js` 更新为 **43 / 0**。提交 `c4883bd` 已推送；生产备份 `deploy-backups/pre-email-sync-20261220222944-existing.tgz`，`account-client.js`、`support-core.js`、`test-pingpong-api.js` 哈希全部一致，`guixin-global` active。
- 生产部署：
  - 提交 `cb40a6e` 已推送；生产 `/opt/guixin-global` 同步本轮 25 个文件，本地与生产 SHA-256 **25 / 25 一致**（`HASH_RC=0`）；`guixin-global` active，公网 `/health` 200，首页资源版本 `views.js?v=20261220crosssystems1`。
  - 回滚锚点：`deploy-backups/pre-cross-system-20261220222656-existing.tgz`（部署前备份文件清单受 Windows `sha256sum` 的 `*` 前缀影响首次生成空包，已立即用 Git 上一版本 `1e7d816` 中当时存在的 23 个文件重建为有效归档并覆盖，SHA-256 `071c3a5de2249c8c1658bef329c39c84271018b8bbdf7ac67c4d70512020ad3e`；新增文件 `server/customs-channel-config.js`、`server/test-customs-channel.js` 部署前不存在，回滚时需移除）。部署过程只覆盖本轮文件，未触碰 `server/data`。
  - 生产边界复核：未登录访问 `GET/POST /api/customs/channel`、`GET/POST /api/settlement/pingpong/account`、`GET /api/customs/ceb603`、`POST /api/customs/receipt-import`、`GET /api/customs/summary-declaration` 均返回 401；生产已有 `server/data/carrier_integrations.json` 保留未覆盖；`server/data/customs_channel.json` 尚未创建（平台尚未在真实后台保存报关通道令牌，符合不填假凭证原则）。
- 外部边界（不冒充完成）：PingPong 企业 KYC 仍待官方审核，官方 SFTP 自动对账仍需按官方流程申请白名单/RSA/ClientId，当前继续以表格导入兜底；单一窗口自动申报仍需企业资质备案、电子口岸 IC 卡/数字证书、传输 ID 与所在地电子口岸/报关行网关联调，平台保存通道配置后才会真实调用网关，未配置时继续走 CEB603 导出与 CEB604 回执导入/人工录入，不伪造任何官方回执或放行状态。

### 11. 外部通道攻坚：PingPong SFTP 自动拉取落地 + 申请材料与单一窗口清单（2026-12-21）

- **PingPong SFTP 自动拉取已实现（不再只是 NOT_IMPLEMENTED 文案）**：
  - 新增 `server/pingpong-sftp.js`：使用生产系统 OpenSSH `sftp`（BatchMode、私钥认证、默认端口 22222、strict known_hosts / 首次 accept-new），按官方目录规则生成日 `YYYYMMDD` / 周 `YYYYMMDD-YYYYMMDD` / 月 `YYYYMM` 目录；支持默认 `clientId/登录名` 根目录；逐目录列出并下载官方 zip，使用项目内置 `tools/xlsx-lite` 解压读取 xlsx，只将 `Purchase`/可入账流水转为结算单，Refund/Chargeback/Withdrawal/Reserve/Deposit/Other Fee/Settlement Report 只统计不入账；同一文件按 `owner + statementId` 幂等跳过；支持 `dryRun`；临时文件用后即删，不落业务目录。
  - `fetchStatements` / `POST /api/settlement/pingpong/sync` 已支持 `from/to/cycle/fxRate/platform/dryRun/domesticAccount`：未配置 SFTP 时保持诚实 `NOT_IMPLEMENTED` + `authVerified:true` + `sftpStatus`；配置完整后真实拉取，缺汇率返回 `FX_RATE_REQUIRED`；账号环境与 SFTP 环境不一致返回 `SFTP_ENVIRONMENT_MISMATCH`；zip/xlsx 无法解析返回 `SFTP_ARCHIVE_INVALID`；目录为空如实返回 0 文件；`/api/settlement/pingpong/reconciliation` 与平台服务总览返回脱敏 `sftpStatus`（不暴露私钥/账号明文）。
  - 商家收款页新增「拉取官方 SFTP 对账单」弹窗，填写日期、周期、结汇汇率与销售平台；补充 `SFTP_CONFIG_INCOMPLETE / SFTP_ENVIRONMENT_MISMATCH / FX_RATE_REQUIRED / SFTP_FAILED / SFTP_TIMEOUT / SFTP_ARCHIVE_INVALID` 客服话术；`app/index.html` 资源版本更新为 `views.js?v=20261220sftpsync1`。
  - 测试：新增 `server/test-pingpong-sftp.js` **19 / 0**（目录规则、zip/xlsx 解析、退款表排除、未配置/缺汇率不发请求、官方路径拉取、幂等跳过、dryRun、空目录诚实返回）；`test-pingpong-api.js` **43 / 0**；`test-new-views-ui.js` **6 / 0**；`test-reality-audit.js` **150 / 0**；`test-ux-language.js` **18 / 0**；完整 `npm test` 退出码 **0**。
- **外部门户申请材料已实际准备**：
  - 生产服务器已生成 PingPong SFTP 专用 RSA 4096 密钥对：私钥 `/etc/guixin/pingpong-sftp/id_rsa`（权限 600 root，不进仓库/聊天）；公钥 `/etc/guixin/pingpong-sftp/id_rsa.pub`；服务器实测出网 IP `47.93.122.222`。
  - 已写入 `docs/runbooks/pingpong-sftp-application.md`：官方收件人 `acq-tech-mc@pingpongx.com`、抄送 `acq-ts@pingpongx.com`、可发送邮件正文、OpenSSH 与 PKCS#8 两种公钥格式、获批后服务端环境变量配置与验收步骤；**仍需您补充 ClientId 与商户登录名**（PingPong 后台登录会话已过期，浏览器当前跳到登录页，按安全约束未代填密码/验证码）。
  - 已写入 `docs/runbooks/single-window-9610-onboarding.md`：单一窗口官方入口、海关注册登记/跨境电商备案、电子口岸 IC 卡/数字证书、dxpId/copCode/copName、报关行/单一窗口/签名服务三种通道所需材料、平台已具备能力与联调验收步骤；代码与测试已就绪，但真实自动申报仍必须等企业提供资质、卡介质/数字证书与正式网关/报关行地址令牌后，由平台负责人在「平台管理 → 平台报关服务 → 配置平台报关通道」保存。
- **生产部署**：提交 `ceb2749` 已推送；备份 `deploy-backups/pre-sftp-pull-20261221072549-existing.tgz`；17 个文件生产 SHA-256 全部一致（`HASH_OK=17`）；`guixin-global` active，公网 `/health` 200，首页资源版本 `views.js?v=20261220sftpsync1`；生产 `server/data/customs_channel.json` 仍未创建（没有真实网关令牌，不填假值），PingPong SFTP 环境变量尚未配置（等待官方审核/账号与 ClientId）。
- **真实边界（未冒充）**：PingPong 企业 KYC、SFTP 白名单、RSA 公钥与 ClientId 仍需官方审核；当前浏览器会话过期，需要您本人在真实 Chrome 登录 PingPong 后台或提供 ClientId/商户登录名，我们才能发送 SFTP 申请邮件并在获批后配置环境变量、跑真实测试与实际拉取。单一窗口自动申报仍需企业资质备案、电子口岸 IC 卡/数字证书、传输 ID 及正式网关/报关行地址令牌；在此之前系统继续使用 CEB603 导出、CEB604 回执导入与人工回执，不伪造任何官方回执。

### 12. 多行业主题库、页面级定制与中文卖家体验升级（2026-12-21）

- **问题盘点（对照 Shopify 主题规范与中文商家实际使用）**：
  - 原平台只有 `3c-v1` 一个可用平台主题，无法覆盖家居、服饰珠宝、户外宠物、手工艺、工厂 B2B 等行业；
  - 原 `collection-grid` / `product-specs` / `main-page` / `main-blog` / `main-article` 的 schema `settings` 为空，集合页、商品页、页面几乎无法在 Shopify Theme Editor 定制；`header` / `footer` 也没有 schema；
  - 原集合/商品/页面模板过于单薄（各只有 1 个 section），缺少可增删内容区块与页面模板；
  - 原主题编辑器 schema 标签几乎全是英文，中文运营人员难以独立配置；
  - 原 GLOBAL 建店交付只有主题下拉框，没有行业主题卡片、没有 UI/UX 增值服务选择；嵌入式 App 首页缺少主题库与中国卖家出海清单。
- **本次修复与新增**：
  - 新增 5 个行业主题并保留 `3c-v1`，共 **6 个平台主题**：`3c-v1`（3C 数码 · Signal Grid）、`home-living-v1`（家居木作 · Warm Craft）、`apparel-jewelry-v1`（服饰珠宝 · Atelier）、`outdoor-pet-v1`（户外宠物 · Trail & Paws）、`handmade-art-v1`（手工艺文创 · Studio Craft）、`b2b-factory-v1`（工厂精品 B2B · Factory Direct）。由 `tools/build-industry-themes.js` 从通过校验的 OS 2.0 基础主题生成，各自拥有独立配色、字体、圆角、内容宽度、首页/集合/商品/页面默认内容。
  - 全局定制：`accent_color / background_color / surface_color / text_color / muted_color / border_color / night_color / heading_font（无衬线/杂志衬线/人文无衬线）/ corner_radius / content_width`；`layout/theme.liquid` 输出 CSS 变量驱动全站。
  - 集合页定制（`collection-grid.liquid`）：面包屑、眉题、标题/描述覆盖、商品计数、筛选显隐与文案、排序显隐与文案、每行列数 2/3/4、每页 12–48、商品卡品牌/类型/摘要/快速加购/悬停第二图、空集合文案；模板包含主区块 + 可编辑叙事区块。
  - 商品页定制（`product-specs.liquid`）：面包屑/眉题、品牌/SKU、图库布局（标准/宽图）/缩略图、三项规格亮点及标签、描述与标题、库存/售罄/变体/数量/加购文案、可增删购买说明区块（最多 6 个）、规格表/兼容检查/吸底加购开关；商品模板包含主区块 + 可编辑 FAQ 区块。
  - 页面/博客/文章定制：`main-page.liquid`（面包屑、标题、眉题覆盖、宽度窄/标准/宽、底色纸面/浅强调/深色、上下留白、页尾按钮）；`main-blog.liquid`（每页文章数、列数、封面/日期/摘要、阅读按钮、空态）；`main-article.liquid`（面包屑、作者/日期/封面/标签）；新增 `page.about.json`、`page.faq.json`、`page.contact.json`；`header` / `footer` 新增可配置菜单、吸顶、公告/搜索/账号开关、信任说明、订阅区文案与显隐。
  - 关键 section schema 标签改为中文 / English 双语（如「每行列数 / Columns」「购买说明 / Assurance」），中文运营可直接在 Shopify 主题编辑器配置。
  - GLOBAL「建店交付」新增行业主题**卡片画廊**（含行业、适合品类、风格、配色色块，点击选中并同步主题包选择）及 **UI/UX 增值服务**选择：`先看方案再定服务 / 标准主题包（自助配置）/ 品牌视觉定制（主题与视觉代调）/ 高级 UI/UX 陪跑（页面动线与转化优化）`，写入交付项目并校验非法值。
  - 嵌入式 App「Guixin Connector」新增「主题库 / Theme library」面板（6 大行业主题与 UI/UX 增值服务说明、Shopify Theme Editor 定制提示）和「中国卖家出海清单 / China seller essentials」面板（收款结汇、物流与 9610 报关、多语言内容、税务与产品合规、隐私退货与客服、主题与页面体验，仅作清单不构成税务/法律意见）。
  - 文档：新增 `docs/runbooks/theme-library.md`。
- **验证结果**：6 个主题逐一执行 `npx shopify theme check --path <dir>` 全部 **37 files / 0 offenses**；`server/test-theme-library.js` **82 / 0**（主题目录/元数据、全局与页面 schema、模板结构、交付服务校验）；`test-3c-theme-skeleton.js` **79 / 0**；`test-shopify-embedded-billing.js` **127 / 0**；`test-new-views-ui.js` **7 / 0**（新增主题画廊与 UI/UX 选项）；完整 `cd server && npm test` 退出码 **0**；真实 Chrome `tools/verify-browser.js` **73 / 0**（新增建店交付主题画廊与卡片点击验收，无脚本/网络/控制台错误）。
- **生产部署**：提交 `0111cda` 已推送；备份 `deploy-backups/pre-theme-library-20261221074551-existing.tgz`；252 个文件生产 SHA-256 全部一致（`HASH_OK=252`）；`guixin-global` active，公网 `/health` 200，资源版本 `views.js?v=20261220themes2`；生产 `/opt/guixin-global` 已存在 6 个行业主题目录（`3c-v1` 与 5 个新行业主题），主题安装仍受 G1–G4 真实店铺授权闸门保护，未自动替换任何线上 MAIN 主题。

### 13. 跨平台交叉核验（2026-12-21，外部站点 + 生产配置 + 浏览器标签）

- **清单与真实核验范围**：用户提供的 Copilot、ChatGPT、Google Search Console（`sc-domain:dorjea.com`）、云途开放平台个人中心、PingPong `loyalty/myZhiPlus`、Shopify App Store 搜索 `connector` 六个入口；同时交叉核对生产配置、公开 HTTP 页面、本仓库审核记录与浏览器已打开标签。桌面当前检测到 `LockApp.exe`（Windows 锁屏），按安全规则停止桌面输入；未伪造任何登录态或平台数据。
- **云途开放平台（已发现并修复真实问题）**：
  - 生产 `/opt/guixin-global/server/data/carrier_integrations.json` 中 `yunexpress` 配置原为 `configured=true, verified=false`，appId `85e338f10089`、环境 `sandbox`，sourceKey 脱敏为 `云途 ***T团队`，与此前用户提供的 `dgsr3qaq` 不一致。
  - 使用生产进程环境解密后仅做布尔比对/官方授权测试（不输出密钥）：当前 sourceKey 调用官方 token 接口返回 `0200412101 应用id或应用秘钥错误`；将 sourceKey 改为 `dgsr3qaq` 后官方授权成功（`ok:true`）。
  - 已先备份 `server/data/carrier_integrations.json.bak-pre-yunexpress-sourcekey-20261221075234`，再保存修正后的 sourceKey（继续加密，不落明文、不回显），调用官方 `verifyAccount` 成功并标记 `verifiedAt=2026-12-20T23:52:35.201Z`；复核脱敏状态：`configured=true, appId=85e338f10089, environment=sandbox, sourceKeyMasked=dgs***qaq, verified=true`。
- **Shopify App Store（交叉核对公开结果与审核记录）**：
  - 公网 `https://apps.shopify.com/search?q=connector&locale=zh-CN` 页面可访问（HTTP 200，约 1,073 个结果），未出现 Guixin Connector；`https://apps.shopify.com/guixin-connector` 返回 HTTP 404；`site:apps.shopify.com "Guixin Connector"` 无收录。
  - 浏览器 CUTETALKERS Profile 已打开 Gmail 标签标题为“Guixin Connector withdrawn from review - cutetalkers@gmail.com”；与本仓库 `docs/runbooks/shopify-app-store-submission.md` 记录的“已按用户确认撤回当前审核至 Draft，保留 Listing 草稿与配置”一致，属于已知审核状态而非新故障。公开上架状态仍为 `published=false`，需修复/确认后再由有权限账号在 Shopify Partner 后台重新提交；本轮未伪造上架或审核结果。
- **Google Search Console（DORJEA，第三方资产，只读核对）**：
  - 浏览器已打开 `search.google.com/search-console?...resource_id=sc-domain:dorjea.com` 的 Overview 标签（DORJEA 专属，需按 Profile 8 规则独立处理）；因桌面锁屏未读取登录后 GSC 数据。
  - 公开端交叉检查：`https://dorjea.com/robots.txt` 200（含 AI 爬虫规则）、`https://dorjea.com/sitemap.xml` 200（索引到 agentic/pages/collections/blogs 四个子 sitemap，共 21 个 URL）、首页 200；脚本快速访问四个 collection URL 时被站点/WAF 返回 HTTP 429（浏览器与 GSC 侧仍需解锁后在真实会话复核，不据此断言站点故障）。
- **PingPong（登录态 + 外部审核依赖）**：
  - `https://us.pingpongx.com/loyalty/myZhiPlus` 公网可达 HTTP 200；浏览器已打开 PingPong 账户页/消息页/`loyalty/myZhiPlus` 标签；桌面锁屏与浏览器连接器队列卡住，无法继续读取登录后的 KYC/等级/消息页面，因此不把该平台写成已核验通过。
  - 生产 GLOBAL 尚未配置 PingPong SFTP 环境变量（等待官方审核、ClientId 与商户登录名）；`loyalty/myZhiPlus` 不等同于 SFTP 开通。
- **Copilot / ChatGPT**：
  - `https://copilot.com/chat?...` 未登录请求 302 跳转 `/login?...`；浏览器已打开 Copilot 与 ChatGPT 标签，但桌面锁屏无法操作；未读取或改写任何会话内容，不把聊天工具页当作产品事实来源。
- **需要用户解锁桌面后继续的核验**：解锁 Windows 桌面并确认 Qoder Browser Connector 恢复后，可继续在真实浏览器中核对 Google Search Console 的索引/抓取/核心网页指标、PingPong 的 KYC/消息/智+权益、云途个人中心应用权限与 IP 白名单、以及 Shopify Partner 重新提交审核状态；这些登录态证据不能在锁屏状态下伪造或推断。 

### 14. 第三方服务平台统一接入中心与全服务接入流程（2026-12-21）

- **定位纠偏（用户再次明确并已记录长期项目规则）**：规芯是第三方服务平台/服务商，不是商家；必须帮助入驻商家把平台提供的全部服务接入同一平台，不能单方向修补或让商家自行猜测，也不能把未配置、待官方审核或缺资质能力说成已接通。
- **新增统一接入中心**：
  - 后端 `server/integration-center.js` + `GET /api/services/integration-center`（登录后按角色读取；未登录 401）：聚合 10 项服务真实状态、负责方（平台统一/商家自助/外部审批）、接入步骤、外部条件与下一步入口；不返回任何密钥/令牌/私钥。
  - 覆盖服务：`theme_library`（6 个行业主题与页面定制）、`design_service`（UI/UX 增值服务）、`shopify`（店铺与 Guixin Connector）、`ai_content`（内容工场/落地页/分发与商家自有模型 Key）、`logistics_yunexpress`（平台级共享云途通道）、`pingpong_open_platform`、`pingpong_terminal`、`pingpong_sftp`、`customs_9610`、`identity_portal`。
  - GLOBAL「仪表盘」新增「服务接入中心」卡片：显示接入概览（已可用/待配置待验证/待官方审核资质），每项服务列出当前状态、平台统一或商家自助、外部条件、接入步骤和跳转按钮；商家不会被引导到平台专属页面（如 console），平台负责人看到平台级配置入口。
  - 新增文档 `docs/runbooks/service-integration-center.md`：商家接入顺序（选主题与 UI/UX → 连接 Shopify → 配置门户与模型 Key → 配置 PingPong 与对账 → 使用云途 → 9610 资质/网关或兜底 → 持续复盘）与真实性边界。
- **验证结果**：`server/test-integration-center.js` **20 / 0**（角色权限、10 项服务覆盖、状态随真实配置变化、零密钥泄露）；`test-frontend-integration.js` **96 / 0**（发现并修复商家仪表盘误引导到 console 平台页问题）；`test-new-views-ui.js` **7 / 0**；`test-branch-exhaustion.js` **253 / 0**（280 条路由 × 1597 声明分支）；`test-ux-language.js` **18 / 0**；完整 `npm test` 退出码 **0**；真实 Chrome `verify-browser.js` **73 / 0**。
- **生产部署**：提交 `8906b1f` 已推送；备份 `deploy-backups/pre-integration-center-20261221091201-existing.tgz`；10 个文件生产 SHA-256 全部一致（`HASH_OK=10`）；`guixin-global` active，公网 `/health` 200，资源版本 `views.js?v=20261220integration1`；未登录访问 `/api/services/integration-center` 返回 401。
- **交叉验证补充**：云途生产通道已由 platform-cross-verify 修正 sourceKey 并通过官方验证（详见第 13 节，`verified=true`）；该状态会在接入中心向商家如实显示为平台级已可用。PingPong SFTP、9610 自动申报等外部依赖项在接入中心明确标注外部条件与兜底路径，不伪装完成。

### 15. 桌面解锁后的真实浏览器交叉核验结果（2026-12-21）

- 浏览器连接已恢复，直接读取真实登录页面（不是公共占位文本），不再让用户代为操作；登录密码/验证码/Cookie 未读取或输出。
- **云途开放平台（已验证并修复）**：
  - 个人中心可见：公司名称江西规芯智能科技有限公司、联系人朱钢、`sourcekey: dgsr3qaq`；与生产配置修正一致。
  - 生产 `verifyAccount` 已成功（`verified=true`）；进一步通过生产进程环境执行只读业务查询 `listProducts({country_code:"US"})`，官方返回 `ok:true`，共 **598** 个物流产品（样例 `SMT-XSA`），证明凭据、签名、token 与产品查询接口权限/IP 白名单已实际打通；其余下单/面单/轨迹/取消接口未逐项真实下单。
- **PingPong（真实账户状态，修正此前“KYC 待审核”的过时判断）**：
  - 账户：江西规芯智能科技有限公司；首页显示三项首次平台收款步骤：
    1. 提交实名认证信息：**已完成**（消息中心 2026/12/20 有实名认证任务奖励通知，说明实名认证已通过）
    2. 申请一次收款服务：未完成（入口“立即前往”）
    3. 添加第一个提现账户：未完成；收到一笔入账：未完成
  - 余额 `≈0.00 USD`，无近一年交易；「我的智+」页面可访问：白银会员、0 加币；任务列出“首次申请收款账号 +10 加币 / 首笔入账 +50 加币”等未完成。
  - 因此真实阻塞不是企业实名 KYC，而是：尚未申请收款服务/添加提现账户/产生首笔入账，且尚未取得 SFTP 申请所需 ClientId/登录名；SFTP 邮件尚未发送，生产 SFTP 环境变量未配置。
- **Google Search Console（`dorjea.com`，DORJEA 第三方资产，只读）**：
  - Overview：过去 3 个月 **0 次搜索点击**；索引 **6 个已收录 / 37 个未收录**；Core Web Vitals 无数据；HTTPS 1 / 非 HTTPS 0；Enhancements：**No enhancements yet**（未识别到结构化数据增强）；Messages 7。
  - Pages 报告未收录原因：Page with redirect **7**；Blocked by robots.txt **4**；Not found (404) **2**；Discovered - currently not indexed **16**；Crawled - currently not indexed **7**；Duplicate, Google chose different canonical **1**。
  - Sitemap：`https://dorjea.com/sitemap.xml` 已提交且状态 Success，last read 12/19/26，discovered pages 21（4 个子 sitemap）。公开 `robots.txt`/`sitemap.xml`/首页 200；脚本访问 4 个 collection URL 返回 429，需要在真实浏览器与 GSC URL Inspection 复核。以上为 DORJEA 站点 SEO 问题，不与 GLOBAL 平台数据混用，也尚未修改 DORJEA 线上内容。
- **Copilot / ChatGPT**：
  - Copilot 已登录 Zhugang（Microsoft 365 免费版），主页可加载，无进行中会话，未发送/修改任何消息。
  - ChatGPT 已登录 `dorjea.design`（免费版），可加载历史会话列表（含 Shopify Store Blueprint、App Development Issues Fix 等），未改写任何会话；二者仅作为工具/资料，不作为产品事实来源。
- **Shopify App Store 浏览器实测**：
  - 在中文 App Store 实际搜索 `Guixin Connector`：页面显示约 **1,054 个应用**结果，列表中未出现 Guixin Connector；`https://apps.shopify.com/guixin-connector` 404；CUTETALKERS 邮箱标签标题“Guixin Connector withdrawn from review”，与仓库记录（已撤回至 Draft）一致；仍非公开可安装状态。

- **补记（同轮继续）**：点击 PingPong 首页「申请一次收款服务 → 立即前往」跳转到 `/store/apply/normal/amazon-na`（随后被要求登录 `/entrance/signin?redirecturl=...`，属于金融申请前的重新认证）；其他已登录标签（消息中心/我的智+）仍可读取，说明账号会话未丢失，但金融申请步骤必须由用户在真实浏览器输入登录凭据完成，Agent 未读取/填写密码或验证码。PingPong 收款服务/提现账户与 SFTP ClientId 仍待此步完成后继续。

- **补记（用户称已登录后复测）**：在受 Qoder Browser Connector 控制的 KEVIN Chrome 中新建标签访问 `https://us.pingpongx.com/dashboard/account` 与 `/store/apply/normal/amazon-na` 均被 PingPong 重定向到 `/entrance/signin?redirecturl=...`；消息中心/我的智+标签为先前已加载页面，重新点击菜单也跳登录，说明当前受控窗口的 PingPong 登录会话已过期/未生效。未读取或代填密码，已将标签保留在申请跳转登录地址；在带 Browser Connector 提示条的 KEVIN Chrome 中重新输入登录后即可继续收款服务申请与 ClientId 获取。

### 16. 三条待收口线真实验收：物流、9610 报关、PingPong 收款（2026-12-21）

- **云途物流（生产真实只读 smoke）**：
  - 生产 `carrier_integrations.json` 保持 `configured=true, verified=true, environment=sandbox, appId=85e338f10089, sourceKeyMasked=dgs***qaq`；未再改动任何密钥。
  - `listProducts({})` 生产只读返回 `ok:true`、**635** 个产品条目（`PK00012`、`BPA`、`TKBKZX`、`AYPZXR` 等）；说明签名、token、接口权限与 IP 白名单已打通。
  - `trialFreight` 按官方 schema 测试 8 组合法参数（US/GB/CA/AU，0.1–1.3kg/KG 或 500g/G，C/E 包裹类型，含/不含 `product_group_code`），全部为云途业务错误 `02060015` 或 `02060012`：`Sorry, we could not recommend a suitable price to you. please contact customer service.` 未创建任何运单、未伪造运费。当前阻塞是云途沙盒账号未配置可报价线路/价格，需云途客户经理开通后复测试算与后续下单/面单/轨迹接口。
- **9610 / 单一窗口（平台侧离线交付闭环补齐）**：
  - 前端 `app/js/views.js`：CEB603 弹窗新增「复制 XML / 下载 XML」；报关清单弹窗新增「复制清单 / 下载清单」；八同原则汇总结果新增「下载汇总明细表 / 复制汇总明细表」。
  - 服务端 `server/customs-core.js` 的 `summaryGroups` 新增 `csv` 字段，统一调用 `server/csv-core.js` 生成（UTF-8 BOM、全字段引号与公式注入防护），前端不再自行拼 CSV；`app/index.html` 资源版本更新为 `views.js?v=20261221customsexport1`。
  - 测试：`test-customs-channel.js` **74 / 0**（新增服务端汇总表格断言）、`test-customs-declaration.js` **59 / 0**、`test-new-views-ui.js` **7 / 0**（真实点击下载/复制按钮并捕获 Blob/剪贴板内容）、`test-review-core.js` **37 / 0**（前端不拼 CSV）、`test-frontend-integration.js` **96 / 0**、`test-ux-language.js` **18 / 0**、完整 `npm test` 退出码 **0**。运行文档已补充 `docs/runbooks/single-window-9610-onboarding.md` 第 8 节。
  - 外部阻塞不变：生产未创建 `customs_channel.json`，仍缺企业海关注册/跨境电商备案、电子口岸 IC 卡/数字证书、传输 ID、正式网关/报关行地址与令牌；未宣称已自动申报。
- **PingPong 支付 / 收款服务（真实登录态复核，不代替用户提交金融申请）**：
  - KEVIN Chrome 中已恢复可用的 PingPong 登录会话（`loyalty/myZhiPlus` → `/dashboard/account`）：企业主体「江西规芯智能科技有限公司」，实名认证 **已完成**；仍余 3 步：**申请一次收款服务 / 添加第一个提现账户 / 收到一笔入账**；总资产 `≈0.00 USD`，近一年无交易。
  - 已实际进入 `/storeBind/group` → 选择平台 `Shopify` → 站点列表包含 `Shopify 欧洲` 与 `Shopify`（选择通用 `Shopify`）：表单显示 `剩余可申请：2`；申请记录为空（`共 0 条`）；持有人管理列表为空（`共 0 条`）。表单要求真实资料：Shopify 名称、`https://____.myshopify.com`、自定义域名（可空）、收款账户地区/币种/支付服务商、持有人（需与平台侧注册主体一致）及持有人资料。上述属于真实主体/店铺业务信息，未经用户确认不擅自填写或提交，因此申请记录仍为 0。
  - 运营商侧准备已就绪：生产机 `/etc/guixin/pingpong-sftp/id_rsa`（600）与公钥已生成，出口 IP `47.93.122.222` 已确认；SFTP 申请邮件模板与配置说明在 `docs/runbooks/pingpong-sftp-application.md`。待真实收款服务申请完成并取得 ClientId/商户登录名后再发送申请并配置生产 SFTP 环境变量；当前接入中心与对账页如实显示 `待官方开通与平台配置`，不伪造对账文件。
  - 云途开放平台浏览器标签在核对时回到 `/openApi/login`，未读取或代填凭据；生产接口凭证与验证状态已由服务器侧只读 smoke 独立确认。
