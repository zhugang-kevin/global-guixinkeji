# 受保护客户数据控制说明（Protected Customer Data）

> 适用：Guixin Connector（Shopify 公共应用）及其平台服务。本文区分本地实现与运营要求，并非生产配置证明、审核结果或法律意见。以[复验记录](../audit/2026-12-18-retest.md)中的实测范围为准。

## 0. 数据控制者与审批边界

- 数据控制者：江西规芯智能科技有限公司（Jiangxi Guixin Intelligent Technology Co., Ltd.）。
- 注册地址：江西省上饶市广信区三江西大道山茶湾公园管理用房106室。
- 隐私与支持联系邮箱：`zhugang.kevin@gmail.com`（生产可通过 `APP_SUPPORT_EMAIL` / `SUPPORT_EMAIL` 覆盖，但应与 Shopify 后台及公开法律页面一致）。
- PCD 状态（2026-12-21 本地记录）：Dev Dashboard 中 Level 1 + Level 2（姓名、邮箱、电话、地址）访问请求与数据保护详情已填写；**Shopify 最终批准仍为外部待办**，本仓库不能代替审批。未获批准前，受保护字段缺失时应继续按“部分同步/如实告警”处理，不得伪造完整订单数据。
- 审核期间约束：不改 Shopify 已锁定的 Listing、应用名称和核心功能；不在 App Listing 或嵌入界面宣传 GLOBAL 平台才有的物流、报关、收款、收益或排名承诺；如审核要求补充，只按实际能力与官方邮件一次性修改。

## 1. 数据范围与用途

- 访问范围：订单（姓名、邮箱、电话、收货地址、商品/金额/币种）、店铺基本信息与商品信息。
- 用途限定：商家在平台内查看订单、与商品/店铺台账关联、售后与对账；不用于出售数据、跨商家广告画像或与 Shopify 服务无关的用途。
- 隔离：业务归属取团队 `dataOwner` 或个人账号；Webhook 归属缺失/多义时拒绝业务写入。上线前核对历史连接归属和多店资料关联，不能凭账号相同跨店合并。

## 2. 已实现的技术控制

1. **凭证加密**：Shopify access/refresh token、webhook secret 等存放在账号门户金库（加密存储）；平台不落明文 Token。
2. **订单 PII 静态加密**：
   - `shopify.json` 中已识别的订单 PII（字段清单见 `pii-crypto.js`）与失败重放载荷使用 AES-256-GCM 加密为 `piiEnc` / `replayPayloadEnc`。历史数据、自由文本和所有备份均需独立验证。
   - `orders.json` 订单台账同样加密 PII 字段。
   - 公网模式或生产环境必须独立配置 `OPC_DATA_KEY`；仅离线开发允许回退。缺钥不能作为空数据继续写，错钥订单禁止覆盖。已有数据若曾使用旧派生键，先在隔离副本中完成带密钥版本的迁移、恢复与回滚演练，再切换，不能直接替换配置。
   - 版本化轮换：`OPC_DATA_KEY_VERSION` + `OPC_DATA_KEY_RING` + `data-key-migration.js`；迁移前自动备份，迁移后二次校验；旧密钥单独不可解开新密文。操作步骤见[数据密钥轮换与恢复演练](../runbooks/data-key-rotation-restore.md)。
   - 测试：`server/test-pii-encryption.js`、`server/test-platform-evidence.js`、`server/test-data-recovery.js`；生产主机临时目录演练使用同一脚本，不触碰生产数据。
3. **待绑定安装票据加密**：安装会话票据落盘前用 AES-256-GCM 加密，20 分钟过期，完成绑定后清除；测试 `server/test-shopify-pending-install.js`。
4. **传输**：公网 HTTPS/TLS；Webhook 使用 App Client Secret 对原始请求体做 HMAC-SHA256 校验，拒绝无签名/错签名。
5. **删除与导出**：
   - `customers/data_request`：按店铺归属生成字段白名单包，加密存储，记录导出状态。拒绝跨团队和只读成员导出。不能以此代替对全部数据主体权利的法律核验。
   - `customers/redact`：清除服务层（含嵌套收货地址）、台账、订单重放载荷中的 PII；删除关联导出包；写入删除台账（仅存哈希/编号）。
   - `shop/redact`：按域名和已知关联 ID 清理连接、订单、任务、签收、页面、店铺分发等，详见 `purgeRelatedData`；写入删除台账。恢复备份时自动重放商店级/客户级删除，避免已删除资料复活；无归属历史记录、异地备份或外部系统仍需另行核对。
   - 测试：`server/test-shopify-compliance.js` 及 `server/test-data-recovery.js` 恢复演练。
6. **备份**：存在定时备份实现与 `backup-core.restore`（校验清单 SHA-256/大小后恢复到显式目标目录并重放删除台账）。保留期、实际可恢复性、备份访问策略、历史明文与擦除后再恢复须独立举证；生产主机临时目录已可执行隔离演练。
7. **日志最小化**：统一执行器对业务载荷做摘要，不能推论所有旁路、actor、ref 和异常信息都不含敏感值。请求列表为内存环形缓冲，错误事件另有持久化。买家确认链接在平台日志中掩码；代理日志需另验。
8. **访问控制**：只读成员不能修改业务数据/发起或完成 OAuth；平台接口需要登录会话；OAuth state 带签名与过期时间。

## 3. 运营与人员控制

- 要求（待生产核对）：生产服务器仅通过 SSH 密钥登录；平台管理员账号启用二次验证；App Store 审核使用独立账号。
- 变更通过 Git 提交 + 测试 + 部署；关键写走平台契约/边界/治理与哈希链审计。
- 事件处理：发现异常访问/泄露立即轮换 App Client Secret、撤销令牌、检查日志与受影响商家，并通知受影响方/Shopify（按适用要求）。

## 4. 待 Shopify 审核通过后需要同步的事项

- 若 App Store 审核期间 Listing 与 Data access 问卷锁定，待允许编辑后按实际控制核对并修正问卷中关于：
  - 独立 staging 环境（当前测试使用隔离临时数据目录与本地/生产分离部署，但不是完整独立预发集群）；
  - DLP/正式书面事故响应流程（当前有管理员流程与文档，需补齐正式审批/演练记录）；
  - 访问日志留存策略（当前请求日志为内存 200 条环形缓冲，哈希链/审计落盘）。
- 不得在未实现前向 Shopify 声明已具备的控制；如问卷某项与现状不符，审核结束后应按实际如实更正。
