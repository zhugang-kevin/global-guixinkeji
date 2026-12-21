# Guixin Connector · Shopify App Store 审核整改与提交清单

> **先看 [connector10 生产交付与 Shopify 上架核对](../audit/shopify-connector10-release.md)。** GLOBAL 代码 `23b8cd4` 已上线；Shopify 只读查询 `published=false`，非公开上架。第 1–3 节是历史记录，不作为当前权限、计费或审核状态。另有 [英文测试说明和候选素材](../shopify-review/README.md)，尚未替换已提交内容。

本清单依据 Shopify 官方文档与当前代码对照整理，并记录 2026-12-20 已在浏览器/CLI/生产服务器完成的外部动作。审核结果仍由 Shopify 官方决定，不能把提交等同于通过。

## 0. 2026-12-21 商家主体与合规补正（本地）

- **公司主体统一**：按营业执照统一为 `江西规芯智能科技有限公司 (Jiangxi Guixin Intelligent Technology Co., Ltd.)`，注册地址 `江西省上饶市广信区三江西大道山茶湾公园管理用房106室`；已同步 `/privacy`、`/terms`、`/support`、Organization JSON-LD、`ai.json`、`llms.txt`、`ai.txt` 和 `docs/audit/ai-discoverability-contract.json`。
- **支持邮箱**：本地默认改为 `zhugang.kevin@gmail.com`（仍支持 `APP_SUPPORT_EMAIL` / `SUPPORT_EMAIL` 覆盖）。需要在 Shopify Partner / Dev Dashboard 联系邮箱、隐私政策 / 支持页与生产环境变量中同步为同一邮箱。
- **审核锁定项**：未修改 Shopify 已提交的 Listing、名称、视频和核心功能；未修改 Shopify 应用版本；未部署生产。
- **嵌入界面清理**：本地移除 App Home 中面向 GLOBAL 平台的“打开平台工作台 / 主题库增值服务 / 收款与结汇 / 物流与出口报关”宣传区块，并加回归测试锁定 App 内不出现 GLOBAL-only 物流、报关、收款、收益或排名承诺。
- **PCD 最终批准**：仍为外部待办；本地补充数据控制者、联系邮箱与未批准时的部分同步口径，需在 Dev Dashboard 查看审批/补充材料并等待 Shopify 决定。

## 1. 历史排查线索（并非 Shopify 官方拒审意见）

仓库里没有 Shopify 审核团队的原始拒信/Partner Dashboard 反馈，因此不能编造审核员给出的具体理由。按官方硬性要求与旧代码逐条对照，之前存在这些高风险阻断项：

| 官方要求 | 旧实现 | 处理 |
|---|---|---|
| 1.1.1 / 2.2.2 / 2.2.3：嵌入式 App 必须用最新 App Bridge、一致嵌入体验，并在 Chrome 无痕模式可用，不依赖第三方 Cookie/localStorage | `shopify.app.toml` `embedded=false`，App URL 指向外部营销/登录页；无 App Bridge、无 Session/ID Token | 改为 `embedded=true`，`application_url=https://global.guixinkeji.cn/shopify/app`；页面首个脚本加载 `https://cdn.shopify.com/shopifycloud/app-bridge.js` 与 `meta shopify-api-key`；CSP `frame-ancestors` 允许 Shopify 后台；嵌入页面加 `no-referrer`，会话请求显式 `referrerPolicy: 'no-referrer'` |
| 2.2.4 / 3.1.2：新公开 App 只用 GraphQL；必须使用短期离线访问令牌 | 订单/商品读取曾走 REST `/orders.json`；已有 expiring offline token 但缺少服务端刷新 | 订单/商品改为 GraphQL 游标分页；新增 `refresh_token` 刷新与 401 单次重试；使用 token exchange 的 `expiring=1` 短期令牌 |
| 2.3.1–2.3.4：必须从 Shopify 发起安装，安装后立即 OAuth/进入 UI，不要求手填 myshopify 域名，重装也要重新认证 | 安装后回到外部 GLOBAL 登录/邀请白名单页，需另建账号，无法让审核员直接进入 | 新增 `/api/shopify/app/session`：校验 App Bridge ID token 的严格 JWS + claims，token exchange，自动创建独立店铺租户/店铺绑定，直接进入嵌入式工作台；不再要求 GLOBAL 登录或手填域名 |
| 1.2.1–1.2.3：所有 App 收费必须走 Shopify App Pricing 或 Billing API，30 天试用/$5 月费需真实创建订阅，批准/拒绝/重装重批都要可用 | 没有 Billing 实现，条款还写了免费/线下服务 | 已启用 **Shopify App Pricing**：Partner Dashboard 公开计划 `guixin-monthly`（显示名 `Guixin Monthly`）为 USD $5.00/30 天、30 天免费试用、默认月付；嵌入式 App 不再调用 `appSubscriptionCreate`（App Pricing 启用后该 mutation 会被 Shopify 禁止），未订阅时展示价格/试用说明并通过 App Bridge `window.open(url, '_top')` 跳转 Shopify 托管套餐页；后端核实 `ACTIVE` 订阅并返回 402 门禁 |
| 3.1.3：GitHub/Dev Dashboard 中配置 IP allowlist | 仓库无法验证 Partner/Dev Dashboard 设置 | 已启用 allowlist 模式，仅允许生产出网 IP `47.93.122.222/32` |
| 3.2：只请求必要 scope；5.1.1：在线商店主题修改必须使用 Theme App Extensions，不能直接写主题文件 | 旧配置请求 `read_themes,write_themes` 并支持直接上传完整主题包 | 公共 App 的 TOML/manifest/default scopes 移除 `read_themes,write_themes`；嵌入式商家导航隐藏直接主题安装入口；保留商品/订单/库存/地点/文件/内容/导航权限；履约 Webhook 改用 `orders/fulfilled`、`orders/partially_fulfilled`（无需额外 `read_fulfillments`） |
| Protected Customer Data：`read_orders` 及姓名/邮箱/电话/地址字段需在 Dev Dashboard 申请 Level 2 并通过审核 | 之前没有在仓库中体现申请状态；GraphQL 遇未批准字段错误会整单同步失败 | 已在 Dev Dashboard 完成 PCD 访问请求与数据保护详情（Level 1 + Level 2 姓名/邮箱/电话/地址），订单 GraphQL 对受保护字段允许部分数据继续同步；最终批准仍由 Shopify 决定 |
| 4.5：提交需完整 Listing、英文/英文字幕 screencast、测试凭据/测试说明、应急联系人 | 仓库无法验证 Dev Dashboard 字段 | 应急联系人已添加；Listing 已更新并保存，测试说明改为嵌入式安装/套餐选择流程；screencast 仍为既有演示链接 |
| 1.1.1/隐私：卸载、数据删除、GDPR Webhooks | 旧卸载只标记本地连接，令牌仍在外部金库；嵌入式新租户无外部金库删除 | 嵌入式令牌保存在 AES-256-GCM 本地加密库；`app/uninstalled` 立即删除本地令牌、取消订阅、停用连接；外部遗留门户金库删除仍由门户接口处理 |

## 2. 初次安装与开发店验证（历史版本）

- **嵌入式入口**：`GET /shopify/app` 返回注入 App Bridge 的应用壳，CSP 仅允许 Shopify Admin 作为 iframe 祖先，并带 `meta referrer=no-referrer`；`app/js/embedded.js` 用 `shopify.idToken()` 调 `/api/shopify/app/session`，不依赖 sessionStorage/localStorage 作为认证来源。
- **Session Token 校验**：`server/shopify-id-token.js` 严格检查三段 compact JWS、HS256 签名、Client Secret 非空、`exp`/`nbf`/`aud`/`iss`/`dest`，并校验店铺域名。
- **Token exchange + 自动建店**：`/api/shopify/app/session` 使用 `grant_type=urn:ietf:params:oauth:grant-type:token-exchange`、`subject_token=ID token`、`requested_token_type=offline-access-token`、`expiring=1`；令牌不返回给浏览器；自动创建独立店铺租户、店铺绑定、读取 publication/location、注册 13 个业务 Webhook（`products/create|update|delete`、`orders/create|updated|cancelled|paid|edited|fulfilled|partially_fulfilled`、`refunds/create`、`app/uninstalled`、`app_subscriptions/update`）。
- **Webhook 权限修复**：真实验证发现 `fulfillments/create`、`fulfillments/update` 在未申请 `read_fulfillments` 时会返回 `You cannot create a webhook subscription with the specified topic`，导致 13 个主题只成功 11 个且 `webhooksReady=false`；已改用 `read_orders` 权限内可注册的 `orders/fulfilled`、`orders/partially_fulfilled` 并映射到订单同步。真实开发店铺重开会话后 13 个主题全部注册成功、`webhooksReady=true`。
- **Billing（Shopify App Pricing）**：`server/shopify-billing.js` 套餐为 `guixin-monthly` / `Guixin Monthly`、USD $5.00 / 30 天、30 天免费试用；不再调用 `appSubscriptionCreate`，返回 Shopify 托管套餐选择页 `https://admin.shopify.com/store/:shop/charges/guixin-connector/pricing_plans`；前端通过 App Bridge 顶层 `global.open(url, '_top')` 跳转。`currentAppInstallation.activeSubscriptions` 返回 ACTIVE 后才授予权益；`app_subscriptions/update` Webhook 更新状态；未批准/取消后业务接口返回 402 `PAYMENT_REQUIRED`。
- **真实开发店铺验证**：CLI 创建 `guixin-connector-qa.myshopify.com`（Guixin Connector QA），通过安装页批准权限；嵌入式 App Bridge 会话建立并加密存令牌；托管套餐页显示 `Guixin Monthly $5 / 30 days，30 trial days，Free to test`；批准测试套餐后跳回嵌入式应用，生产数据记录 `AppSubscription/76172165199` 为 ACTIVE、`entitled=true`；重新打开会话后 13 个 Webhook 全部注册成功。
- **前端订阅门槛**：`app/js/embedded.js` 在未生效时展示 $5.00/月、30 天免费试用、不含适用税费及其他费用说明，点击按钮通过 App Bridge 打开 Shopify 托管套餐页；生效后才进入业务界面；不显示 GLOBAL 退出/账号入口。
- **隐私与合规**：嵌入令牌 AES-GCM 加密存本地并在卸载时删除；`no-referrer` 防止 iframe URL 里的 `id_token` 通过 Referer 进入访问日志；3 个 GDPR 强制 Webhook 保持；订单 PII 仍 AES-GCM 加密。
- **回归测试**：`test-shopify-embedded-billing.js` 53 项（含真实 HTTP：`/shopify/app`、`/api/shopify/app/session`、402 门槛、App Pricing 套餐链接、active 解锁、取消 Webhook 重锁、伪造 ID token 401、无 `appSubscriptionCreate`、无 Referer 泄漏）；`test-shopify-app-hardening.js` 23 项；Webhook/OAuth/Sync/Delivery 测试均通过；全量 `npm test` 以最终结果为准。

## 3. 外部后台操作与完成状态（2026-12-20）

1. **审核反馈与撤回**：已按用户确认撤回当前审核至 Draft，保留 Listing 草稿与配置，更新后准备重新提交。
2. **生产部署**：`47.93.122.222:/opt/guixin-global` 已部署嵌入式/App Pricing/Webhook/no-referrer 代码；备份包括 `deploy-backups/pre-shopify-app-20261220024824-code.tgz`、`pre-app-pricing-20261220033717-code.tgz`、`pre-app-pricing-nav-*-code.tgz`、`pre-no-referrer-*-code.tgz`、`pre-webhook-topic-*-code.tgz` 等。线上 `/health`、`/shopify/app`（含 App Bridge、CSP、`no-referrer`、`embedded.js?v=20261220shopify4`）、`/terms`、`/privacy`、`/support`、`/ai.json` 均 200。
3. **Protected Customer Data**：Preliminary steps 显示“Completed request to access protected customer data”；Dev Dashboard PCD 配置已保存（Customer data + 姓名/邮箱/电话/地址 + 16/16 数据保护详情）。最终访问批准状态以 Shopify 后台后续通知为准。
4. **IP allowlist**：已启用 Enabled/allowlist 模式，范围 `47.93.122.222/32`。
5. **定价与 Listing**：
   - Shopify App Pricing 公开计划：`guixin-monthly`，显示名 `Guixin Monthly`，USD $5.00 / 30 天，30 天免费试用，Redirect URL `/shopify/app`，默认计费频率 Monthly；旧免费公开计划已删除，私有 `shopify-test` 保留为测试计划。
   - Listing 已填：App Introduction / App Details / 5 个 Features / 卡片副标题 / 搜索词 / Support / Privacy / Terms / 分类 / Online Store 要求 / 测试说明；Pricing details 显示名已填并保存，Listing 常见问题检查为 0 issue。
   - App 名称 `Guixin Connector`；分类 `Store management › Operations › Workflow automation`；语言 English；App 详情与测试说明已改为嵌入式自动连接 + Shopify 托管套餐页流程。
6. **测试凭据与 Screencast**：保留现有测试账号与说明；Screencast URL 指向 `https://global.guixinkeji.cn/demo/guixin-connector-demo.webm`，已替换为 2026-12-20 新版 1 分 28 秒英文说明产品演示（1920×1080 VP9 WebM，含真实开发店铺的 Shopify 托管套餐页、嵌入式首页、商品、店铺、内容工场、博客、落地页、分发、文案与增长界面截图；不含密码或客户隐私）。测试说明已注明嵌入式审核不依赖外部账号。
7. **应急联系人**：Preliminary steps 显示“Added an emergency contact for your account”。
8. **开发店铺实测**：`guixin-connector-qa.myshopify.com` 已创建并安装 Guixin Connector；测试套餐已批准；13 个 Webhook 已注册且 `webhooksReady=true`。部分 Shopify Admin 新路由在本自动化浏览器触发 Cloudflare 人工验证，未绕过验证码；这不属于 App 自身故障。
9. **重新提交**：Embedded app checks 已完成并显示 `Ready to submit`；已点击 `Submit for review`，Partner Dashboard 显示 **Submitted / We're assigning a reviewer to your submission**，并提示 `Success! We received your submission.`（通知邮箱 `cutetalkers@gmail.com`）。审核期间不得伪造修改 Listing/配置；后续按审核邮件处理。

## 4. 订阅政策、评价与安装卸载功能（connector10）

- **订阅与取消**：无套餐时 `Subscribe in Shopify` 打开 Shopify App Pricing；已开通时 `Manage subscription in Shopify` 用于套餐管理，`How to unsubscribe` 展开取消说明，`Open Shopify app settings` 打开本店 Settings → Apps。取消必须在 Shopify 确认。已安排取消时显示截止状态与重新选购入口，不重复展示取消操作。
- **计费说明**：USD $5.00 / 30 天，不含适用税费及其他费用。符合资格时最多试用 30 天，过去 180 天内开始的套餐已使用的试用天数由 Shopify 折算，重装不重置。未取消时自动续费；只显示 Shopify 提供并匹配到该笔订阅的日期。扣款争议或退款请求联系支持，卸载不自动退还历史费用。
- **评价合规**：使用 Shopify App Bridge Reviews API（`shopify.reviews.request()`），不出售/不奖励评价、不以评价解锁功能、对 Shopify 的 rate limit/eligibility 拒绝码给出清晰说明；草稿创建成功后非阻塞触发，每会话最多一次。
- **喜欢/收藏**：商品支持本地 ♥ 喜欢/取消喜欢与只看已喜欢筛选；收藏只存本店商品数字 ID，不写 Shopify、不含客户个人资料，卸载/店铺删除时清理。
- **安装/卸载**：安装从 Shopify App Store/Admin 发起并自动绑定当前店铺；App Home footer 的 `Manage or uninstall in Shopify` 打开本店 Shopify 应用设置，卸载由商家在 Shopify 确认，`app/uninstalled` Webhook 吊销会话、清理加密令牌、订阅、收藏与相关数据。

## 5. 尚未由代码单独解决的真实边界

- **审核结果与上架**：只能由 Shopify 官方审核团队决定；任何本地/开发店铺测试都不能保证通过。
- **App Pricing 状态查询**：Shopify 官方推荐用 Partner API `activeSubscription` 做权威门禁（需 Partner API client 的 Manage apps token）。生产已通过 systemd 安全注入 `SHOPIFY_PARTNER_ORG_ID/SHOPIFY_PARTNER_API_ACCESS_TOKEN/SHOPIFY_APP_GID`，并已用真实开发店铺实测 `TRIAL` 订阅； Partner API 查询失败时不会引导重复购买。最终审批与线上可用状态仍由 Shopify 外部决定。
- **英文界面范围**：公开 Shopify App 的嵌入式 App Home 已提供英文默认界面与中文切换，覆盖安装后核心路径；GLOBAL 平台商家工作台属于内测运营系统（中文），不应作为 Shopify 公开 App 的界面能力进行宣传。若未来将 GLOBAL 工作台单独面向海外用户，需要另做完整 i18n 验收。
- **遗留外部金库删除**：嵌入式新租户令牌已本地加密并在卸载时删除；旧的 GLOBAL 门户金库需门户侧提供删除/撤销接口。
- **真实商业能力与外部服务**：真实商户订单/退款/履约投递、承运商查价/轨迹、9610 单一窗口回执、PingPong 自动对账仍依赖 PCD 最终批准、真实商户店铺与第三方官方接口；不能伪造。
- **历史日志中的令牌**：本轮修复前，生产 Nginx 访问日志曾因嵌入 URL Referer 记录过 `id_token`；现已阻止新增泄漏，并已将 `/var/log/nginx/access.log` 中所有 `id_token` 值就地脱敏为 `[redacted]`，复查所有 nginx access 日志无原始 JWT 参数（`files_with_raw_jwt=0`）。

## 6. 官方依据

- App Store requirements: https://shopify.dev/docs/apps/launch/shopify-app-store/app-store-requirements
- Pass app review: https://shopify.dev/docs/apps/launch/app-store-review/pass-app-review
- App Home / App Bridge: https://shopify.dev/docs/api/app-home
- App Bridge Navigation API: https://shopify.dev/docs/api/app-home/latest/apis/user-interface-and-interactions/navigation-api
- ID tokens: https://shopify.dev/docs/apps/build/authentication-authorization/id-tokens
- Access tokens / token exchange / expiring offline tokens: https://shopify.dev/docs/apps/build/authentication-authorization/access-tokens
- Shopify App Pricing: https://shopify.dev/docs/apps/launch/billing/shopify-app-pricing
- Redirect to plan selection page: https://shopify.dev/docs/apps/launch/billing/shopify-app-pricing/redirect-plan-selection-page
- Active Subscription API: https://shopify.dev/docs/api/partner/2026-07/active-subscription
- Protected customer data: https://shopify.dev/docs/apps/launch/protected-customer-data
- Webhook topics: https://shopify.dev/docs/api/webhooks/latest
