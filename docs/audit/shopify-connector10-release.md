# Guixin Connector · connector10 生产交付与 Shopify 上架核对

**结论：GLOBAL 应用代码已发布并通过部署后复验；Shopify App Store 尚未公开上架。** 本文以版本为准，替代 [历史走查](shopify-review-journey.md) 和 [提交记录](../runbooks/shopify-app-store-submission.md) 中对当前发布状态的旧判断。

| 核对对象 | 结果 | 不能据此推断 |
| --- | --- | --- |
| GLOBAL 线上代码 | [23b8cd4](https://github.com/zhugang-kevin/global-guixinkeji/commit/23b8cd48b3178728a265dea3a6980a0179ce5c28)，仅部署 12 个运行文件，哈希 12/12 一致；线上载入 `embedded.js?v=connector10` | 仓库后续文档、工具和素材不是另一轮生产发布 |
| Shopify 现用配置 | CLI 只读版本列表为 `review-5scopes`。开发店实际授权 5/5，业务 Webhook 13/13 匹配；商品与订单 GraphQL 分页信息可读 | 不是重新部署 Shopify 配置、投递全部通知或获批全部客户数据 |
| 真实开发店套餐 | 上线前后 Partner `activeSubscription` 均为 `TRIAL`，试用开始时间能与同一订阅匹配，`noCharge=true` | 不是正式扣款、续费、退款或收入 |
| App Store | 发布前后 Admin GraphQL 均为 `published=false`、`appStoreAppUrl=null`、`publicCategory=PUBLIC`、`embedded=true`；候选公开链接返回 404 | PUBLIC 是类型，开发店能打开不代表全球商家可安装 |
| 审核后台 | 仓库最后一次 Dashboard 记录为 Submitted / assigning a reviewer。此次未取得实时审核页或拒绝通知 | 不能称为已批准、已拒绝，或把工程发现写成官方拒审原因 |

本轮没有撤回或重提审核，没有改变 Listing、套餐、主题或 Shopify 应用版本，未卸载演示店，未向真实店铺发送草稿、修改订单或导出客户资料。

## 对照官方要求修正和验证

对照 [通用最佳实践](https://shopify.dev/docs/apps/launch/shopify-app-store/best-practices#general-best-practices-for-all-apps) 与 [App Store 硬性要求](https://shopify.dev/docs/apps/launch/shopify-app-store/app-store-requirements)。以下为工程证据，不是 Shopify 的合规认证。

| 官方条目 | 交付与验证 | 剩余边界 |
| --- | --- | --- |
| 1.1、2.2、2.3 安装和身份 | 从 Shopify 入口安装，在 App Home 中使用 App Bridge 和会话令牌，不要求 GLOBAL 或主站账号。嵌入页 CSP、无 Referer、入口 GET/HEAD 已核。隔离 HTTP 测试覆盖卸载、清理、重装重新授权。 | 未卸载审核演示店；本轮没有用真实登录浏览器复演安装。 |
| 1.2 订阅 | Shopify App Pricing 托管选购，Partner 查当前权益，失败提示重试而非重复购买。按过去 180 天内开始的套餐所用试用天数折算。仅用匹配的 `legacySubscriptionId` 确认开始时间；不推算缺失日期。管理套餐和取消订阅是不同操作，后者指向 **Settings → Apps**，未承诺自动退款。 | 真实店只读查到试用；未变更计划或触发收费。 |
| 1.3 评价 | 评价为可选 App Bridge 操作，不换权益。评价不可用时不影响成功草稿回执。 | 未提交真实评价。 |
| 2.1 数据同步 | 规格分页覆盖 2,048 项；库存不完整或事件较旧时不冒充最新值；移除远端已删除商品。未知支付状态不算已付；结算退款核币种、去重、保留尾差及三位小数。GraphQL 读取限流按恢复速率等待，结果不明的写入不盲目重试。 | 边界用例为隔离回归。真实订单金额、利润、转化、节省工时未做商业归因。 |
| 2.1–2.2 工作台 | 商品、文章、页面均以未发布草稿交付。修改内容后旧回执不再有效，图片替换失败不会发送原图。自动搜索字段随事实更新，手动输入保留。替换文章有键盘可用的确认。修复价格分隔和错误加粗。 | 不是全站所有路由的逐屏人审；图片异步处理和实际草稿内容须在获授权的测试店回读。 |
| 3.1–3.2 权限与隐私 | HTTPS 入口通过；短期离线令牌刷新与三类强制隐私通知有隔离测试。实际权限与 [TOML](../../shopify-connector/shopify.app.toml) 的 `write_products,read_publications,read_orders,read_locations,write_content` 一致。业务通知与隐私通知分开计数。 | IP allowlist 已启用为上次后台记录，不从 API 成功反推当前开关。受保护客户数据（PCD）最终范围待 Dashboard 确认。 |
| 4.1–4.5 商店资料 | [英文审核包说明](../shopify-review/README.md)：一张主图、四张桌面截图、一张移动截图，英文文案、替代文字、测试步骤及带英文字幕的 87 秒隔离演示。仅展示嵌入应用，不宣传 GLOBAL 后台、物流服务或收益。 | 没有上传或替换审核中的视频。隔离演示不能代替真实安装、方案确认和草稿回读的完整录屏。 |
| 5.1 主题与性能 | 当前嵌入应用不改主题、不注入店面脚本。仅更新 GLOBAL 应用文件。 | 未执行店面安装前后 Lighthouse 差值测试，不能报成零影响实测。 |

## 可复核的验收结果

- `cd server; npm.cmd test`：106 个测试命令，退出码 0；本轮完整工作区日志未见失败或跳过标记。V8 代码块覆盖率 **60.20%（6335/10524）**，不等于 100% 覆盖。
- `verify-local` 107/107；嵌入计费 127/127，商品订单同步 41/41，框架 22/22，令牌刷新 6/6，合规 28/28，接口覆盖 155/155，分支校验 207/207。验收工具调整后又复核了接口和分支，缺陷回归 38/38、真实性检查 150/150、商业用语 18/18。以上为分项结果，不叠加成用户数量或交易量。
- [路由清单](2026-12-19-routes.md) 校验一致，236 个固定入口、16 个动态入口、81 个写契约。42 个能力名未匹配到同名总线处理器，可能直接走 API，不据此宣称缺失或全部闭环。
- Shopify CLI 配置验证、构建成功；按已缓存的官方架构文档核对 54 份、262 项，0 问题。用实际 CLI 清单中的对应字段和生产运行环境执行发布配置检查通过；不是执行 `shopify app deploy`。
- Chrome 159 独立上下文：1280、390、320 像素宽度，18 个状态，报告问题 0；覆盖键盘操作、中英文切换、订阅异常和已安排取消、草稿和搜索字段。使用真实前端资源，App Bridge、店铺及后端响应由测试夹具提供。未把隔离截图当作已登录审核店的证据。
- 复跑：从仓库根目录依次执行 `node tools/verify-shopify-home-browser.js --capture`、`node tools/capture-shopify-review.js`、`python tools/render-shopify-review.py`。需要本地 Chrome、tools/perf 的 playwright-core、Windows Segoe UI、Pillow 和 imageio-ffmpeg。仅重新生成本地材料，不更新 Shopify 或已提交视频。

## 英文材料交付核对

本次本地归档 `.tmp/connector-launch/Guixin-Connector-review-kit-en.zip` 共 9 个文件，已逐项解压比对；SHA-256 为 `693e718d6241f35826af9d4fbf21c482c1cb73c01eb01633c960db969044a3ef`。Git 中保留 [九个独立文件](../shopify-review/)，不重复提交压缩包。

- 文案：名称 16、副标题 51、简介 94、详情 363 字符；五项功能最长 68 字符。六张 PNG 均为 1600 × 900，内容去重并目检。
- 教学视频：检查时发现编码器重复保留最后一帧，实际 94 秒而字幕 87 秒。已修正输出帧数并在渲染脚本中加入实测校验。最终解码 1,044 帧、12 fps、87 秒；13 段开头及结尾均与预期字幕画面比对通过。不能把这段隔离教学视频当作真实 Shopify 操作证明。

## 部署、回滚和公开状态

- 运行包 `global-23b8cd48b317.tar` SHA-256：`86a52970341c2084e5ac0ba46a5034a03ad9865fafe7ef58aa8c6b7d77d794b8`。不包含经营数据、密钥、测试或本地材料。
- 服务器回滚目录 `/opt/guixin-global/deploy-backups/connector-23b8cd48b317/`，`previous.tgz` SHA-256：`123ba9591ccd15c597562ed6f920dea54a5eada6ea14a3fc47dfa99807ca38e9`。已试解压并验证旧文件哈希。只有该版本验证失败且线上仍是该批文件时，授权运维人员才在该目录执行 `bash rollout.sh restore`，复核服务、哈希和入口。新版本通过，未回滚；若已有新发布，不覆盖后续更改。
- 发布后 `guixin-global` 为 active/running，自动重启计数 0，Nginx 配置检查通过。11 个线上路径按预期响应，包括健康、嵌入入口、JS/CSS、支持、隐私、条款及视频 Range 请求（206）。校验在线静态文件、计费说明和嵌入安全响应头。
- 已授权环境可按 [App.published](https://shopify.dev/docs/api/admin-graphql/2026-10/objects/App#field-App.fields.published) 只读复核公开状态，不记录请求凭据：

```graphql
query ListingStatus {
  currentAppInstallation {
    app {
      title handle embedded publicCategory published appStoreAppUrl
      privacyPolicyUrl screenshots { width height } features
      failedRequirements { __typename }
    }
  }
}
```

本次 `failedRequirements` 为空，仅表示查询店铺未报告安装前提不满足，不是审核通过。公开元数据中的隐私链接为空、截图及功能列表为空；**未发布时不能由此判定后台草稿漏填**。需要授权人员在 Dashboard 对照真实提交字段、审核消息、PCD、应急联系人、地区及商家资格。只有 Shopify 显示已发布、实际链接可用且目标商家能从官方入口安装，才能确认对应范围可售。

计费依据：[Partner activeSubscription](https://shopify.dev/docs/api/partner/latest/queries/activeSubscription) · [试用折算](https://shopify.dev/docs/apps/launch/billing/shopify-app-pricing/subscription-billing/offer-free-trials#trial-proration) · [受保护客户数据](https://shopify.dev/docs/apps/launch/protected-customer-data)。
