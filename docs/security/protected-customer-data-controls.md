# 受保护客户数据控制说明（Protected Customer Data）

> 适用：Guixin Connector（Shopify 公共应用）及其平台服务。本文只描述已在本仓库与生产实现的控制，不代替律师意见。

## 1. 数据范围与用途

- 访问范围：订单（姓名、邮箱、电话、收货地址、商品/金额/币种）、店铺基本信息与商品信息。
- 用途限定：商家在平台内查看订单、与商品/店铺台账关联、售后与对账；不用于出售数据、跨商家广告画像或与 Shopify 服务无关的用途。
- 隔离：所有业务读写按 `owner`（商家账号）隔离；Shopify Webhook 按店铺域名唯一定位商家；同一店铺不允许跨账号重复绑定。

## 2. 已实现的技术控制

1. **凭证加密**：Shopify access/refresh token、webhook secret 等存放在账号门户金库（加密存储）；平台不落明文 Token。
2. **订单 PII 静态加密**：
   - `shopify.json` 中订单 PII（email/phone/name/address/note/shippingAddress）与失败重放载荷使用 AES-256-GCM 加密为 `piiEnc` / `replayPayloadEnc`，磁盘与备份不含明文。
   - `orders.json` 订单台账同样加密 PII 字段。
   - 密钥来自 `OPC_DATA_KEY`（或 `SSO_SECRET` 派生）；进程内仅在授权读取时透明解密；密钥不匹配时标记 `piiDecryptError` 而不泄露密文。
   - 测试：`server/test-pii-encryption.js`（13 项）。
3. **待绑定安装票据加密**：安装会话票据落盘前用 AES-256-GCM 加密，20 分钟过期，完成绑定后清除；测试 `server/test-shopify-pending-install.js`。
4. **传输**：公网 HTTPS/TLS；Webhook 使用 App Client Secret 对原始请求体做 HMAC-SHA256 校验，拒绝无签名/错签名。
5. **删除与导出**：
   - `customers/data_request`：按商家隔离生成导出包，记录状态，仅对应商家可读/导出。
   - `customers/redact`：清除服务层（含嵌套收货地址）、台账、订单重放载荷中的 PII；删除关联导出包。
   - `shop/redact`：清理店铺连接、商品、订单、Webhook、列表/交付/上传/优化/签收/草稿/增长/AI 记录；保留加密审计摘要（不含明文邮箱）。
   - 测试：`server/test-shopify-compliance.js`（25 项）。
6. **备份**：平台每日自动备份数据目录（保留 14 份）；由于订单 PII 在磁盘已加密，备份同样为密文。
7. **日志最小化**：哈希链只记录结构/哈希；合规审计不保存明文客户邮箱；请求日志仅内存环形缓冲。
8. **访问控制**：只读成员不能修改业务数据/发起或完成 OAuth；平台接口需要登录会话；OAuth state 带签名与过期时间。

## 3. 运营与人员控制

- 生产服务器仅通过 SSH 密钥登录；平台管理员账号启用二次验证；App Store 审核使用独立账号。
- 变更通过 Git 提交 + 测试 + 部署；关键写走平台契约/边界/治理与哈希链审计。
- 事件处理：发现异常访问/泄露立即轮换 App Client Secret、撤销令牌、检查日志与受影响商家，并通知受影响方/Shopify（按适用要求）。

## 4. 待 Shopify 审核通过后需要同步的事项

- App Store 审核期间 Listing 与 Data access 问卷被锁定。审核结束后需按实际控制核对并修正问卷中关于：
  - 独立 staging 环境（当前测试使用隔离临时数据目录与本地/生产分离部署，但不是完整独立预发集群）；
  - DLP/正式书面事故响应流程（当前有管理员流程与文档，需补齐正式审批/演练记录）；
  - 访问日志留存策略（当前请求日志为内存 200 条环形缓冲，哈希链/审计落盘）。
- 不得在未实现前向 Shopify 声明已具备的控制；如问卷某项与现状不符，审核结束后应按实际如实更正。
