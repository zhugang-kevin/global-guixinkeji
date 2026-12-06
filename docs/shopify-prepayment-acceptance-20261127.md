# Shopify 外贸站付款前验收报告

- 验收时间：2026-11-29 00:52 +08:00（最终全量回归、主题浏览器与 G4 浏览器复验后更新）
- 验收范围：仅 `sites/global.guixinkeji.cn` 的 Shopify 外贸站设计、交付器、基建与编排。
- 证据性质：**LOCAL / MOCK**。真实浏览器使用本地主题夹具与本地测试项目，不代表真实 Shopify 店铺已验收。
- 当前结论：**G1–G4 本地付款前闸门通过；本轮发现的本地问题已逐项修复并复验。本会话未付款、未部署生产、未读取或写入真实 Shopify 店铺。**

## 1. 阶段结论

| 阶段 | 结论 | 已验证内容 | 证据 |
|---|---|---|---|
| G1 前端与主题行为 | PASS | 商品变体、价格、库存、SKU、媒体、URL、数量、动态结账；360/390/412/768/1440px 响应式与真实键鼠交互 | 主题行为 9/0；结构检查 779 项、0 警告、0 错误；真实浏览器 84/0、10 张截图 |
| G2 后端与主题编排 | PASS | 官方 2026-10 GraphQL 契约、游标分页、未发布副本、每批不超过 50 文件、异步任务轮询、逐文件回读、失败收口、MAIN 写入阻断 | Shopify delivery 149/0；Shopify upload 22/0；Webhook 19/0；端点覆盖 141/0 |
| G3 基建与交付包 | PASS | Windows 原子替换、备份失败拒绝覆盖、零字节恢复、锁令牌、死进程临时文件清理、ZIP/TAR 校验、篡改拒绝、运行依赖完整、解压后运行冒烟 | store infrastructure 16 项全绿；62 个本地运行依赖齐全；154 个部署文件；package tamper rejection PASS；Errors: 0 |
| G4 付款前真实店铺闸门 | PASS | 默认阻断、超管授权、G1–G4 证据、报告防伪编号、明确确认、1–168 小时有效期、撤销、变更自动撤销、调度排除、API/UI 双重锁定 | preflight gate PASS；前端集成 83/0；G4 真实浏览器 24/0（锁定→LOCAL/MOCK 授权→撤销） |

## 2. 最终验证命令与结果

在 `G:\上饶规芯科技\sites\global.guixinkeji.cn\server` 执行：

| 命令 | 最终结果 |
|---|---|
| `npm test` | 退出码 0；完整测试链通过 |
| `node test-frontend-integration.js` | 83 通过 / 0 失败 |
| `node test-shopify-preflight-gate.js` | PASS：阻断先于凭证与 Shopify I/O，角色/证据/到期/撤销/调度/UI/API 均通过 |
| `node test-shopify-delivery.js` | 149 通过 / 0 失败 |
| `node test-shopify-webhook.js` | 19 通过 / 0 失败 |
| `node test-endpoint-coverage.js` | 141 通过 / 0 失败 |
| `node test-branch-exhaustion.js` | 141 通过 / 0 失败；193 条路由 × 1100 个声明分支 |
| V8 分支实测 | 块覆盖率 60.14%（3738 / 6216）；61 个业务模块；不声称 100% |
| `npm run verify:dorjea-theme` | 主题行为 9/0；67 文件、24 sections、11 templates；779 检查、0 警告、0 错误 |
| `npm run verify:dorjea-browser` | 真实浏览器 84/0；10 张不同截图；无未捕获异常、控制台错误或失败资源请求 |
| `node ../tools/verify-g4-browser.js` | G4 真实浏览器 24/0；临时 username 不含 `@`，符合 `server/auth-core.js:582`；3 张不同截图；撤销真实 POST 200；临时账号、数据与浏览器 Profile 清理证明齐全 |
| `npm run verify:dorjea-package` | PASS；62 个本地依赖完整；解压后入口与 Webhook 加载冒烟 PASS；篡改拒绝 PASS |
| `node ../tools/verify-dorjea-package.js --build` | 重建并验证主题 ZIP、部署 TAR.GZ、manifest；Errors: 0 |

完整回归的最终脱敏摘要：[server/verify-shopify-summary-20261129-final.log](../server/verify-shopify-summary-20261129-final.log)，SHA-256 `42df59adabfd19f298004a9389d8e76bcb93760d1b58d9da940f21888ec6cdb6`。本次摘要生成器的原始输出仅存在于内存，未持久化临时测试凭据。

## 3. 本轮发现并修复的问题

1. 商品变体数据曾位于产品根节点外，导致交互契约不完整；已移入 `[data-product]` 并补齐变体同步。
2. 空 SKU、售罄变体、无效选项组合与动态结账存在陈旧状态；已修复并加入真实浏览器键鼠回归。
3. 主题安装曾缺少官方输入类型、异步完成、逐文件回读与失败收口；已按 Shopify 官方契约修正。
4. Windows 重命名、备份失败、零字节恢复与锁令牌存在基建风险；已修复并注入失败验证。
5. 真实店铺操作曾可在 G1–G4 前解析凭证或调用 Shopify；已在核心函数、API、调度和 UI 同步阻断。
6. 确认弹窗关闭后 Promise 不返回，导致撤销授权不发请求；已修复，确认/取消测试通过。
7. 授权提示含用户看不懂的技术词；已改为商业语言，语言门禁 18/0。
8. 页面长时间打开时，授权到期后按钮可能仍显示可用；前端已按有效期实时重新计算，到期测试通过。
9. 主题、页面、菜单和 Webhook 清单曾只读第一页；现已统一按 `pageInfo.hasNextPage/endCursor` 分页，重复 ID、重复游标和超过安全上限均明确失败，见 `server/shopify-delivery-core.js:379`。
10. 第二页已有主题、页面或菜单时可能重复创建；现已完整查找后复用或更新，相关跨页回归通过。
11. 主题文件连接的 `userErrors` 曾被忽略；现读取失败会保存 `readErrors` 并拒绝标记完成，见 `server/shopify-delivery-core.js:1102`。
12. 页面或菜单 mutation 返回空对象时可能被误判成功；现必须返回有效远端 ID。
13. Webhook 默认订阅曾漏发货创建/更新，巡检漏商品删除，并使用已弃用的 `callbackUrl`；现使用官方 `uri` 且校验 `id/topic/uri`，见 `server/shopify-webhook.js:75`。
14. 主题处理中、处理失败或批次间角色变化时可能继续写入；现写入前、每批前和回读后均检查，失败立即停止并保留证据，见 `server/shopify-delivery-core.js:1423`。
15. 区块写入失败时可能保留上一次“已验证”状态；现所有区块失败路径都会撤销验证并持久化失败证据，见 `server/shopify-delivery-core.js:1218`。
16. 部署 TAR 曾遗漏 Webhook 等运行依赖和前端静态资源；现从服务入口递归收集本地依赖，并打包完整 `app`，解压后运行冒烟通过，见 `tools/verify-dorjea-package.js:221`。
17. G4 浏览器证据脚本曾使用与实际账号契约不一致的标识，且未关联 CDP 请求 ID，导致注册与撤销回执取证失败；现已采用不含 `@` 的临时 username 并关联 CDP 请求 ID，产品 `auth-core` 校验逻辑未改；新增“临时 username 至少 3 位且不含 @”回归断言，2026-11-29 00:52 再次重跑 24/0，未把失败证据算作通过，见 `tools/verify-g4-browser.js:192`。
18. 第二轮全量回归因两份历史零漂移 `diff` 证据为 0 字节而失败；已核对 218/218 与 208/208 manifest 均逐字节一致，改为带来源哈希、条目数和 PASS 结论的非空证据，真实性自检恢复 150/0，完整 `npm test` 退出码 0。
19. G4 临时目录曾被 `platform-api` 的进程退出 flush 重新创建，造成 manifest 与磁盘清理状态不一致；验收工具现先关闭哈希链句柄，并注册最后执行的同步清理钩子，重跑后磁盘残留为 0，见 `tools/verify-g4-browser.js`。
20. Windows 原子替换回退曾使用 PowerShell `Add-Type` 现场编译；编译失败会让 `/api/auth/register` 直接返回 500。现改为 rename 重试 + `Move-Item -Force` 回退，保留“备份失败不得覆盖主文件”的硬保证；store 基础设施 17/0、分支穷举恢复 141/0、全量 `npm test` 退出码 0。同工作区另一会话报告已同步该修复并重启生产；本会话未执行或验证该生产动作，因此不计入本次本地验收结论。
21. 最终回归曾因项目内中文 TEMP 路径触发 PowerShell 输出目录编码失败；测试环境改用项目内可逆 ASCII 盘符映射，产品逻辑未为测试环境改动，临时目录与盘符映射均已清理。
22. 交付包重建前 `server/store.js` 与部署 TAR 指纹不一致；已用 `--build` 重建主题 ZIP、部署 TAR.GZ 与 manifest，154 个部署文件逐字节校验通过，`Errors: 0`，解压运行冒烟与篡改拒绝均通过。
23. 最终回归曾因未引用的 0 字节运行时差异产物失败；该空产物已从交付树清除，真实性自检恢复 150/0，完整回归退出码 0。

## 4. 官方契约核对范围

本轮以 Shopify Admin GraphQL `2026-10` 为基准核对：Page、Menu、WebhookSubscription/Input/Create、themeFilesUpsert、Job、OnlineStoreTheme、themeUpdate、themeDuplicate、OnlineStoreThemeFilesUpsertFileInput、OnlineStoreThemeFileConnection/ReadResult、OnlineStoreThemeConnection、OnlineStoreThemeInput 和 job 查询。

关键边界：

- 所有连接按官方游标分页；达到上限仍未结束必须失败，不静默截断。
- `themeFilesUpsert` 每批最多 50 个文件，写入后必须等待异步 `job.done`，再逐文件回读。
- 文件连接出现 `userErrors`、回读缺文件或内容不一致，均不得标记完成。
- Webhook 注册使用 `WebhookSubscriptionInput.uri`；空订阅对象或缺少远端 ID 不得视为成功。
- 本地测试证明实现遵循契约，但不证明真实账号已获得 `write_themes` 调用许可或 Shopify 豁免。

## 5. 最终交付物与指纹

| 文件 | SHA-256 |
|---|---|
| `shopify-dorjea/dorjea-editorial-1.0.0.zip` | `da79c7844fd2263d5a86adcd7750640f4f479e230d71b7e48b126f7bb8d53b46` |
| `shopify-dorjea/global-theme-package-20261129.tar.gz` | `be285c04b915d2a8cca17524d99b4eb52bd297488d5cca2511040fd249b9da90` |
| `shopify-dorjea/dorjea-editorial.manifest.json` | `262402f03f3c48c23e2a21ab12a164214439ed96d915cd6bff8141479830a970` |
| `docs/_theme_evidence/manifest.json` | `4fe47c767146564f1be4bf3d9bda0fc9b33c5d6d59db3455d9cb41f8a2079137` |
| `docs/_theme_evidence/g4-browser-20261128.json` | `c6ece5975fd7b5ed5426f1b1c9f365755c423a896108daa95d9c8c119fba0dd1` |

- 主题文件：67；主题指纹：`1676a680db4c2c453a2d08eafdcf9d04b7c11119e1e856fd3dea4a4f2e4fa279`
- 部署文件：154；部署指纹：`a76d97583c94b5ba80f35cceaf4b4c93d9e20e9cff76e156016401e0810d9316`
- 本地运行依赖：62；解压后入口与 Webhook 模块加载冒烟：PASS。

## 6. 浏览器证据

### G4 授权闸门（全部为 LOCAL/MOCK）

- [未授权：五个动作禁用](_theme_evidence/g4-ui-locked-20261128.png)
- [LOCAL/MOCK 授权：五个动作启用](_theme_evidence/g4-ui-authorized-local-mock-20261128.png)
- [撤销后：状态已撤销、五个动作重新禁用](_theme_evidence/g4-ui-revoked-20261128.png)
- [G4 浏览器检查、截图哈希与清理证明](_theme_evidence/g4-browser-20261128.json)

撤销流程真实发出了 `POST /revoke-real-store` 并返回 200；浏览器控制台 0 错误、0 警告。临时服务器、浏览器会话、测试账号、测试数据与日志已清理。

### G1 响应式主题证据

- [360px 首页](_theme_evidence/dorjea-index-360x900.png)、[360px 商品页](_theme_evidence/dorjea-product-360x900.png)
- [390px 首页](_theme_evidence/dorjea-index-390x900.png)、[390px 商品页](_theme_evidence/dorjea-product-390x900.png)
- [412px 首页](_theme_evidence/dorjea-index-412x900.png)、[412px 商品页](_theme_evidence/dorjea-product-412x900.png)
- [768px 首页](_theme_evidence/dorjea-index-768x900.png)、[768px 商品页](_theme_evidence/dorjea-product-768x900.png)
- [1440px 首页](_theme_evidence/dorjea-index-1440x900.png)、[1440px 商品页](_theme_evidence/dorjea-product-1440x900.png)

## 7. 尚未执行的外部验收与边界

以下项目**没有冒充已完成**，必须在用户确认本地报告后才进入下一阶段：

1. 真实 Shopify 店铺的凭据、权限与实际读取/写入。
2. Shopify 对 `themeFilesUpsert` 的实际调用许可/豁免；本地无法证明外部账号已获得该能力。
3. 真实店铺中的主题复制、文件写入、异步任务、逐文件回读与未发布主题预览。
4. 真实 iPhone/三星设备验收；当前响应式证据来自真实桌面浏览器视口，不是物理手机。
5. 真实付款、发布页面、发布 MAIN 主题与生产部署；本会话均未执行。

## 8. 审查限制与最终门禁

- 独立代码审查子代理被当前环境配置禁用，因此未声称完成独立审查；已由主代理逐段核对官方契约、授权、撤销、调度、安装器竞态、失败回执与证据口径。
- 当前本地验收没有激活任何真实店铺授权；本会话没有生产写入。
- **下一步不是付款。**先由用户审阅本报告并明确签字；签字后才可决定是否进入真实 Shopify 店铺验证，并另行处理上述外部验收项。

## 9. 官方依据

- [Admin GraphQL API 2026-10](https://shopify.dev/docs/api/admin-graphql/2026-10)
- [Page](https://shopify.dev/docs/api/admin-graphql/2026-10/objects/Page)
- [Menu](https://shopify.dev/docs/api/admin-graphql/2026-10/objects/Menu)
- [WebhookSubscriptionInput](https://shopify.dev/docs/api/admin-graphql/2026-10/input-objects/WebhookSubscriptionInput)
- [webhookSubscriptionCreate](https://shopify.dev/docs/api/admin-graphql/2026-10/mutations/webhookSubscriptionCreate)
- [themeFilesUpsert](https://shopify.dev/docs/api/admin-graphql/2026-10/mutations/themeFilesUpsert)
- [OnlineStoreTheme](https://shopify.dev/docs/api/admin-graphql/2026-10/objects/OnlineStoreTheme)
- [OnlineStoreThemeFileConnection](https://shopify.dev/docs/api/admin-graphql/2026-10/connections/OnlineStoreThemeFileConnection)
- [Job](https://shopify.dev/docs/api/admin-graphql/2026-10/objects/Job)
