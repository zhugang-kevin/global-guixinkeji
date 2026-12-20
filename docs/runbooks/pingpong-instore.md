# PingPong Checkout 终端收单（云 MIS）接入说明

本系统按 PingPong Checkout V4 终端 API 的公开官方文档接入线下 POS / 扫码终端收款。  
官方文档入口（公开）：

- 云 MIS API 目录：`https://acquirer-api-docs-v4-en.pingpongx.com/notes/zh/api/services/InPersonPayments/unifiedPay/`
- 下单并支付：`/notes/zh/api/services/InPersonPayments/unifiedPay/`
- 申请退款：`/notes/zh/api/services/InPersonPayments/refund/`
- 单笔交易查询：`/notes/zh/api/services/InPersonPayments/paymentQuery/`
- 退款查询：`/notes/zh/api/services/InPersonPayments/refundQuery/`
- 订单取消：`/notes/zh/api/services/InPersonPayments/cancel/`
- 签名规约：`/notes/zh/onlinePayment/developer/sign/`
- 状态码：`/notes/zh/appendix/successCodeList/`
- 交易状态与幂等：`/notes/zh/guide/paystatus/`
- 异步通知：`/notes/zh/notify/`、`/notes/zh/notify/payment/notify/`

## 1. 范围与边界

已实现并测试（云 MIS 五个接口 + 异步通知）：

| 能力 | 官方路径 | 本系统接口 |
|---|---|---|
| 下单并支付 | `POST /onsiteAcquirer/payment/unifiedPay` | `POST /api/settlement/pingpong/instore/pay` |
| 单笔交易查询 | `POST /onsiteAcquirer/payment/query` | `POST /api/settlement/pingpong/instore/query` |
| 申请退款 | `POST /onsiteAcquirer/payment/refund` | `POST /api/settlement/pingpong/instore/refund` |
| 退款查询 | `POST /onsiteAcquirer/refund/query` | `POST /api/settlement/pingpong/instore/refund-query` |
| 订单取消 | `POST /onsiteAcquirer/payment/misCancel` | `POST /api/settlement/pingpong/instore/cancel` |
| 支付结果异步通知 | 商户 `notificationUrl` | `POST /api/settlement/pingpong/instore/notify`（公开、验签） |
| 凭证与记录 | — | `GET /api/settlement/pingpong/instore/credentials`、`GET /api/settlement/pingpong/instore/list` |

未纳入（不冒充已实现）：

- GMC 串口 API、`cmdDeclare` POS 功能指令接口未接入；本系统只覆盖云 MIS API。
- 预授权请款 Capture / Void 未接入；因此下单固定 `captureDelayHours=0`（立即扣款），`-1` 手动请款在本地直接拒绝并说明。
- 不根据终端收款自动生成结算回款记录；回款对账仍以官方查询结果与商家实际对账单为准。
- PingPongCheckout 官方对账服务通过 SFTP 下发 zip 对账文件（需申请 IP 白名单、RSA 公钥与 ClientId）；当前系统未配置 SFTP 账号/私钥，自动拉取未开通，商家端「PingPong 官方对账服务（SFTP）」卡片与平台管理支付卡片展示官方申请说明、目录/周期/工作表规则，并保留表格导入兜底。

## 2. 官方环境域名

| 环境 | 域名 |
|---|---|
| 沙箱 | `https://sandbox-acquirer-payment-instore-sg.pingpongx.com` |
| 生产 FRA | `https://acquirer-payment-instore.pingpongx.com` |
| 生产 SG | `https://acquirer-payment-instore-sg.pingpongx.com` |
| 生产 US | `https://acquirer-payment-instore-us.pingpongx.com` |

测试可通过 `PINGPONG_INSTORE_API_BASE` 指向本地签名桩，仅用于自动化测试，不改变生产默认域名。

## 3. 多租户凭证与密钥安全

- 每个商家在「收款与结汇 → PingPong 终端收款（云 MIS）」保存自己的 `accId`、`clientId`、`secretKey`、环境、签名方式（`SHA256`/`MD5`）和默认终端信息。
- 凭证独立加密保存在 `server/data/pingpong_instore_credentials.json`，`secretKey` 使用 AES-256-GCM（`pii-crypto.js`，密钥来自 `OPC_DATA_KEY` 或 `SSO_SECRET`）加密；任何接口、日志、测试输出都不回显明文密钥。
- `accId + clientId` 只能绑定一个商家账号，防止异步通知路由到错误商户；不同商家之间订单、退款、查询、取消、列表完全隔离。
- 留空密钥更新默认信息时保留原加密密钥；显式填写的默认信息未提交时保留原值，显式清空才清空。
- 生产环境必须通过服务器安全配置注入 `OPC_DATA_KEY`（或 `SSO_SECRET`）；缺失时拒绝降级。

主要接口：

- `POST /api/settlement/pingpong/instore/credentials`：保存/更新当前账号终端凭证。
- `GET /api/settlement/pingpong/instore/credentials`：返回脱敏配置（不含 `secretKey`）。
- `GET /api/settlement/pingpong/instore/list`：当前账号的终端订单、退款和脱敏凭证。

## 4. 签名规约（与官方一致）

公共请求字段：

```json
{
  "accId": "店铺唯一标识",
  "clientId": "PingPong 商户号",
  "signType": "SHA256 或 MD5",
  "sign": "签名值",
  "version": "1.0",
  "bizContent": "JSON 字符串"
}
```

待签名字符串：

1. 取全部顶层字段，剔除 `sign`；
2. 剔除 `null` / `undefined` / 空字符串（官方 Java 示例对空白值也跳过）；
3. 按 key 的 ASCII 升序排序；
4. 拼成 `key=value` 并用 `&` 连接；
5. 在最前面直接拼接 `secretKey`（盐），即 `secretKey + key1=value1&key2=value2`；
6. 按 `signType` 计算 SHA256 或 MD5，十六进制转大写。

验签：

- API 响应按同一规约验签（官方公共响应含 `accId/clientId/signType/sign/code/description/bizContent`）；缺少签名、签名不匹配或响应 `accId/clientId` 与当前凭证不一致时拒绝使用该响应，不落账。
- 异步通知必须验签；验签失败返回 HTTP 401 触发官方重试，不修改订单。
- 官方部分文档示例响应省略了 `sign`，但公共响应参数与签名规约明确所有参数参与签名；实现以规约要求为准，不采用无签名响应。

业务字段约束（官方文档）：

- `requestTime`：13 位毫秒时间戳。
- `timeExpire`：10 位秒级时间戳；不传默认 3 天；低于 1 分钟按 1 分钟、高于 3 天按 3 天处理。
- `amount`：字符串，最多 12 位，精度随币种。
- `paymentMethod`：`Card Purchase` / `QR-POSScan` / `QR Payment` / `Octopus`。
- `tradeCountry`：ISO 3166-1 alpha-2 二字码；`currency`：ISO 4217 三位币种。
- `<`、`>` 与控制字符会被本地拒绝（官方提示含 `<`/`>` 会触发 XSS 防护拦截）。
- 客户端可选 `customer`（姓名 24、邮箱 128、电话 20、生日 `YYYY-MM-DD`、证件类型/号码 20）与 `goods`（名称 128、描述/SKU/图片 255、单价/数量 12、虚拟商品 `Y/N`）。

## 5. 业务规则与字段一致性

下单：

- 本地先校验全部必填/长度/格式与公网 `notificationUrl`（拒绝 localhost 与内网地址）；非法输入不发请求。
- 默认 `notificationUrl`：`https://global.guixinkeji.cn/api/settlement/pingpong/instore/notify`，可用 `PINGPONG_INSTORE_NOTIFY_URL` 覆盖。
- 重复 `merchantTransactionId` 在本地拒绝，避免覆盖已有订单。
- 成功后本地状态为 `PROCESSING`，保存 `transactionId`、二维码 `qrCode`/`qrUrl`/`qrCodeExpired` 与 `remark`。
- 响应 `merchantTransactionId` 与请求不一致时拒绝落账。

查询与状态机：

- 请求至少提供 `transactionId` 或 `merchantTransactionId`；响应 `merchantTransactionId`/`transactionId` 必须与本地一致。
- 支持官方查询状态 `INIT`、`PROCESSING`/`IPROCESSING`（兼容官方文档两处写法，统一归一为 `PROCESSING`，同时保留原始 `upstreamStatus`）、`SUCCESS`、`FAILED`、`AUTH_SUCCESS`、`CANCEL`、`CLOSED`。
- 终态 `SUCCESS`/`CANCEL`/`CLOSED` 不回退为处理中或失败；`AUTH_SUCCESS` 不回退为处理中/失败；被忽略的后续状态记录在 `lastIgnoredStatus`。
- 保存官方全部 `cardTransinfo` 字段（收单行、终端号、商户号、RRN、STAN、返回码/描述、批次号、发票号、脱敏卡号、发卡行、持卡人、卡类型、发卡国、卡品牌）。
- 查询返回的金额/币种与本地不一致时保留本地值并写入 `upstreamAmountMismatch`/`upstreamCurrencyMismatch`，界面明确提示核对。

退款与退款查询：

- 仅原交易 `SUCCESS` 时可退款（官方状态机）；未成功直接本地拒绝。
- `merchantRefundId` 重复在本地拒绝；累计退款按微单位整数精确比较，不超过原交易金额。
- 退款必传 POS 设备序列号/型号与收银机编号（未提交时使用订单记录值，显式清空则拒绝）。
- 退款响应必须包含匹配的 `merchantRefundId`、`transactionRefundId` 与合法 `status`（`ACCEPT_SUCCESS`/`FAILED`/`PROCESSING`）。
- 退款不改写原支付订单的 `SUCCESS` 状态。
- 退款请求不发送官方未定义的 `remark` 字段。
- 退款查询状态仅接受 `PROCESSING`/`SUCCESS`/`FAILED`；退款 `SUCCESS`/`FAILED` 终态不因后续 `PROCESSING` 回退；金额/币种不一致时保留本地值并标记。

取消：

- 响应 `merchantTransactionId` 必须与本地订单一致，`cancelStatus` 必须为 `CANCEL_SUCCESS`/`CANCEL_FAIL_PAID`/`CANCEL_PROCESSING`。
- `CANCEL_SUCCESS` 且原订单未成功时本地状态置为 `CLOSED`；`CANCEL_FAIL_PAID` 不改写支付成功；`CANCEL_PROCESSING` 保持原状态。

异步通知：

- 路由公开（无登录态），按 `accId + clientId` 定位商家密钥并验签。
- 只接受支付通知状态 `SUCCESS`/`FAILED`/`CANCEL`/`AUTH_SUCCESS`。
- 校验通知 `merchantTransactionId`、`transactionId`、`amount`、`currency` 与本地一致；不一致返回 HTTP 400 拒绝更新并触发官方重试。
- 合法通知更新状态（执行终态保护）、终态时间、备注、卡信息、发卡行与通知时间；返回 HTTP 200 `{"ok":true}`（符合官方 2xx 且响应体非 `FAIL` 约定，无需再对响应签名）。
- 重试周期由 PingPong 控制：`5s/5s/3m/10m/20m/30m/30m/30m/60m/3h/3h/3h`；官方要求不能只依赖通知，需配合主动查询。

## 6. 状态码与错误映射

| 上游/本地情况 | 本系统 code | HTTP |
|---|---|---|
| 上游 429 | `PINGPONG_RATE_LIMITED` | 429 |
| 上游 5xx、超时、断连、非 JSON | `PINGPONG_UNAVAILABLE` | 502 |
| 响应缺少签名或验签失败 | `PINGPONG_SIGNATURE_INVALID` | 502 / 通知 401 |
| 上游业务码非 `000000/001000/002000`、响应不一致 | `PINGPONG_API_ERROR` | 400 |
| 未配置凭证 | `NO_CREDENTIAL` | 412 / 通知 404 |
| 本地无记录 | `NOT_FOUND` | 404 |
| 本地资料/状态/金额校验失败 | `INVALID` | 400 |
| 服务端内部异常 | `PINGPONG_UNAVAILABLE`（网络类）或结构化错误 | 由统一错误层处理 |

官方成功码：`000000` 交易成功、`001000` 请求成功、`002000` 交易进行中。

## 7. 前端与运营

- 「收款与结汇 → PingPong 终端收款（云 MIS）」提供：配置终端凭证、刷新终端记录、发起终端收款、二维码展示、交易查询、退款、退款记录、退款查询、取消订单。
- 界面只显示脱敏凭证与交易结果；错误通过统一中文说明展示；终态回退与金额不一致会明确提示。
- 前端资源缓存版本见 `app/index.html`；本次发布版本需同步更新。

## 8. 自动化验证

- `server/test-pingpong-instore.js`：覆盖官方常量、签名算法、凭证加密/隔离/防重复绑定、20 项非法参数、下单/查询/退款/退款查询/取消/异步通知全链路、状态不回退、字段一致性、429/5xx/断连/坏签名/业务错误映射、HTTP 路由与多租户隔离、密钥零泄露。
- `server/test-branch-exhaustion.js`：新增路由逐条进入全路由分支矩阵，并包含终端收单主链路与异常分支真实执行。
- `server/test-endpoint-coverage.js`、`tools/audit-platform-surface.js --check`、`server/test-ux-language.js`、`server/test-reality-audit.js` 均纳入交付前检查。

## 9. 生产上线检查

1. 服务器安全配置中确认 `OPC_DATA_KEY`（或 `SSO_SECRET`）已注入；`NODE_ENV=production` 下缺失会导致加密参数拒绝。
2. 如需覆盖默认异步通知地址，设置 `PINGPONG_INSTORE_NOTIFY_URL=https://<公网域名>/api/settlement/pingpong/instore/notify`；确保 Nginx 将 `/api/settlement/pingpong/instore/notify` 反向代理到后端且不要求登录。
3. 部署后在商家页面填写对应环境的真实 `accId`/`clientId`/`secretKey`，先用沙箱完成一笔终端下单→查询/通知→退款→退款查询→取消联调。
4. 生产正式联调仍需商户自己的 PingPong 终端商户号与密钥；本系统不内置任何官方测试密钥，也不伪造交易结果。
