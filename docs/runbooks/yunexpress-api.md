# 云途物流（YunExpress）开放平台对接说明

本系统按云途开放平台公开官方文档接入物流产品、运费试算、单票寄件、运单详情、面单、撤销、轨迹查询与轨迹订阅关系。

> **平台级定位（重要）**：云途是平台统一接入并维护的共享货代物流通道，不是某个商家的私有插件。由平台负责人（超级管理员）在「平台管理 → 平台物流通道」保存/更新平台级凭证与默认发件人，保存后对全部入驻商家生效；入驻商家在「发货与物流 → 云途物流官方连接」只读看到平台已开通状态并直接使用各项服务，不能查看或修改凭证。各商家的本地运单、轨迹事件、订阅操作等业务数据仍按商家账号严格隔离。平台后续可继续在「平台物流通道」扩展 4PX、燕文等其他货代，架构入口见 `server/carrier-integrations.js` 的 `PROVIDERS` 与 `platform-api.js` 的平台通道路由。

官方公开渠道（核对日期：2026-12-20）：

- 开放平台：`https://open.yunexpress.cn/`
- 文档中心接口字典（前端调用）：`https://open.yunexpress.cn/openapi/api/openapi-api/document/api/dictionary`
- 公共文档：`https://open.yunexpress.cn/openapi/api/openapi-api/document/commonConfig`
- 接口详情：`https://open.yunexpress.cn/openapi/api/openapi-api/document/detail?interfaceId=<接口ID>`
- 云途用户中心：`https://www.yunexpress.cn/`

> 请求上述文档数据时需带 `locale-language: zh-CN` 与 `businessLineCode: yt`。官方接口字段 schema 已固化到 `server/yunexpress-schemas.json`，字段名、必填、长度、数值范围与枚举均来自官方接口详情。

## 1. 账号注册、沙盒与生产密钥（外部步骤）

以下步骤由平台方操作云途账号，系统不代替注册、不代填验证码、不保存明文浏览器密钥：

1. 在 `open.yunexpress.cn` 右上角注册，角色选择「开发者」，完成邮箱验证。
2. 登录控制台 →「沙盒应用」→「申请沙盒应用」，系统会生成沙盒应用凭证；在「用户中心 → 用户信息」可查看该开放平台账号的 `sourceKey`。
3. 使用沙盒凭证在「沙盒测试 → 调试」联调；如需默认权限外的服务或接口，在「我的工单」说明原因申请。
4. 沙盒联调通过后，登录云途用户中心（`www.yunexpress.cn`）→「API」→ 输入开放平台账户的 `sourceKey` →「申请 API 密钥」，获得生产环境专用 `APPID` 与 `API 密钥`。
5. 沙盒与生产环境除 `sourceKey` 相同外，`APPID` 与应用密钥相互独立；沙盒凭证只能配沙盒环境，生产凭证只能配生产环境。系统凭证库在切换环境时强制要求重新填写该环境的 `appId` 与 `appSecret`，不会把另一环境密钥沿用过去。
6. 平台负责人登录后进入「平台管理 → 平台物流通道」：点击「配置云途物流（平台级）」填写环境、`appId`、`appSecret`、`sourceKey`，以及平台默认发件人（下单未传发件人时自动带入）；保存后点击「验证云途通道」确认令牌可换取。保存后的配置对全部入驻商家生效，历史运单归属不变。入驻商家无需也不能填写凭证，只需在「发货与物流 → 云途物流官方连接」查看平台开通状态并使用。

## 2. 环境地址与认证

| 环境 | 基础地址 |
|---|---|
| 沙盒 `sandbox` | `https://openapi-sbx.yunexpress.cn` |
| 生产 `production` | `https://openapi.yunexpress.cn` |

测试可用环境变量 `YUNEXPRESS_API_BASE` 指向本地签名桩；生产默认不使用该覆盖。

### 2.1 换取访问令牌

`POST /openapi/oauth2/token`，`Content-Type: application/json`：

```json
{
  "grantType": "client_credentials",
  "appId": "应用编号",
  "appSecret": "应用密钥",
  "sourceKey": "来源标识"
}
```

成功响应示例：

```json
{ "accessToken": "......", "expiresIn": 7200 }
```

- 令牌仅保存在服务进程内存中，按 `基础地址 + appId + sourceKey + 应用密钥摘要` 缓存平台通道令牌；到期前 60 秒失效。平台级凭证更新或验证前会清空令牌缓存。
- 令牌不返回给前端、不写日志、不落盘。
- 若业务请求返回 `0200401001`（缺少访问令牌）或 `0200401002`（访问令牌无效或过期），系统只刷新令牌并重试一次；其它 401/签名错误不盲目重试，避免重复下单。

### 2.2 公共请求头

| 头 | 说明 |
|---|---|
| `token` | 上一步获得的访问令牌 |
| `date` | 当前请求时间戳，精确到毫秒的 13 位数字；官方要求时钟偏差 300 秒内，服务器需保持 NTP 同步 |
| `sign` | 请求签名 |
| `Content-Type` | `application/json;charset=utf-8` |
| `Accept-Language` | `zh-CN` |

### 2.3 签名算法（与官方签名文档一致）

1. 参与签名字段：`date`、`method`、`uri`；有请求体时再加 `body`（请求体原文，紧凑 JSON）；GET 无请求体时不加 `body`。
2. 按字段名正序排序并用 `&` 连接：
   - POST 有请求体：`body={...}&date=13位毫秒&method=POST&uri=/v1/order/package/create`
   - GET 无请求体：`date=13位毫秒&method=GET&uri=/v1/basic-data/products/getlist?country_code=US`
3. 使用 `appSecret` 作为密钥对上述字符串做 HMAC-SHA256，结果 Base64（官方 Python / Java / PHP 示例一致）。
4. 实际发送的 URL（含查询串）与请求体字符串必须与签名时使用的完全一致。查询串按键名排序并标准 URL 编码。

## 3. 已接入的官方服务

| 能力 | 官方方法/路径 | 本系统入口 |
|---|---|---|
| 换取令牌/验证凭证 | `POST /openapi/oauth2/token` | `POST /api/logistics/yunexpress/verify` |
| 查询物流产品 | `GET /v1/basic-data/products/getlist` | `POST /api/logistics/yunexpress/products` |
| 运费试算 | `GET /v1/price-trial/get` | `POST /api/logistics/yunexpress/price`、`POST /api/logistics/freight/quote`（provider=云途） |
| 单票寄件 | `POST /v1/order/package/create` | `POST /api/logistics/yunexpress/order` |
| 查询运单详情 | `GET /v1/order/info/get` | `POST /api/logistics/yunexpress/order-info` |
| 获取运单标签 | `GET /v1/order/label/get` | `POST /api/logistics/yunexpress/label` |
| 撤销运单 | `POST /v1/order/cancel` | `POST /api/logistics/yunexpress/cancel` |
| 查询运单轨迹 | `GET /v1/track-service/info/get` | `POST /api/logistics/yunexpress/track` |
| 查询全程轨迹 | `GET /v1/track-service/getAllForOPenApi` | `POST /api/logistics/yunexpress/track`（`full: true`） |
| 按运单号订阅 | `POST /v1/track-service/subscribe-by-order` | `POST /api/logistics/yunexpress/subscribe/order` |
| 按运单号取消订阅 | `POST /v1/track-service/unsubscribe-by-order` | `POST /api/logistics/yunexpress/unsubscribe/order` |
| 查询运单订阅关系 | `GET /v1/track-service/subscribe-by-order/get` | `POST /api/logistics/yunexpress/subscription/order` |
| 按物流产品订阅 | `POST /v1/track-service/subscribe-by-shipping` | `POST /api/logistics/yunexpress/subscribe/shipping` |
| 按物流产品取消订阅 | `POST /v1/track-service/unsubscribe-by-shipping` | `POST /api/logistics/yunexpress/unsubscribe/shipping` |
| 查询物流产品订阅关系 | `GET /v1/track-service/subscribe-by-shipping/get` | `POST /api/logistics/yunexpress/subscription/shipping` |

平台级凭证管理（全部入驻商家共享同一套平台通道配置）：

- `GET /api/logistics/yunexpress/credentials`：按登录角色返回不同内容。平台负责人（超级管理员）返回完整脱敏配置（环境、`appId`、脱敏 `sourceKey`、是否已保存密钥、默认发件人、最近修改人/时间）；入驻商家只返回只读状态（是否开通、环境、`platformManaged: true`），不包含 `appId`/`appSecret`/`sourceKey`/`sourceKeyMasked`。
- `POST /api/logistics/yunexpress/credentials`：仅平台负责人（超级管理员）可写，普通商家 403；保存/更新平台级云途通道凭证与默认发件人，写入 `carrier_integrations` 并记录操作日志；成功后清空令牌缓存。
- `POST /api/logistics/yunexpress/verify`：仅平台负责人可执行，普通商家 403；验证平台通道凭证能否换取官方访问令牌。
- `GET /api/admin/carriers`：仅平台负责人可读，返回平台货代通道列表（当前含云途的脱敏配置与接入状态，后续扩展 4PX/燕文等在此列出），普通商家 403。
- 加密与落盘：`appSecret`、`sourceKey`、默认发件人 JSON 使用 AES-256-GCM 加密保存于 `carrier_integrations.json`（`pii-crypto.js`，密钥来自 `OPC_DATA_KEY` / `SSO_SECRET`；生产使用 `NODE_ENV=production` 时必须有 `OPC_DATA_KEY`）。明文密钥不落盘、不回显日志或响应。
- 验证状态：平台负责人点击「验证云途通道」成功后，系统在平台通道记录 `verifiedAt/verifiedBy/verifiedEnvironment`，脱敏状态返回 `verified: true`；验证失败或修改了环境/appId/appSecret/sourceKey 时自动清除验证标记，商家端与平台端分别显示「尚未验证」与「已验证」，不会把仅保存凭证误报成已开通。仅修改默认发件人且凭证未变时保留原验证状态。
- 权限与契约：`logistics.yunexpress.credentials` 契约声明 `requireSuperAdmin: true`；`ecosystem-bootstrap.js` 物流边界将原 `yunexpress_credentials` 更新为 `carrier_integrations`。
- 手动运费参考费率：平台管理页新增「手动运费参考费率」卡片，平台负责人可查看示例格式并导入货代书面报价（调用既有 `POST /api/logistics/ratecard/import`，仅超级管理员可写）。商家端只看到当前费率来源提示，不再看到无法提交的费率导入卡片；未导入真实报价前明确显示「示例数字（不是报价）」。

## 4. 校验规则与官方文档差异处理

- 请求体：按 `server/yunexpress-schemas.json` 中的官方 JSON schema 递归校验对象/数组/必填/类型/长度/数值范围/枚举，未在官方 schema 中的多余项会被剔除后再发送。
- 查询：按官方 `reqQuery` 校验必填、类型、国家二字码、重量范围、枚举、件数整数与 50 个上限。
- 官方文档内部不一致的处理（已在代码与测试注明）：
  1. `declaration_info.unit_price` / `unit_weight` 的 schema `minimum` 写成 1，但同一文档的 constraint 与说明写 0.01 / 0.001；按说明的精度范围执行（`unit_price >= 0.01`、`unit_weight >= 0.001`）。
  2. `sensitive_type` 的 schema 枚举带中文说明（如 `W 包裹`），实际示例值为 `W/D`；系统按官方说明接受 `W/D/F/L` 并规范大写。
  3. `label_type`、`weight_unit`、`size_unit`、`fabric_creation_method` 在官方 schema 中只有文字约束枚举，系统按文档枚举补足本地校验（`PDF/ZPL/PNG`、`KG/G/LBS`、`CM/INCH`、`K/W`）。
  4. 运费试算 `weight_unit` 文档示例出现 `LB`、枚举写 `LBS`，系统两者都接受并统一发送 `LBS`；`size_unit` 示例小写 `cm`，系统规范为 `CM`。
- 业务补充规则：官方说明多个包裹时 `declaration_info[].sku_code` 必填，系统在本地强制校验；`packages` 至少 1 项；运单订阅单次最多 50 个、产品订阅最多 50 个；订阅模式枚举 `A/F/L/N/EL/ANC`，可查询类型 `C/Y/T`。
- 下单未传 `sender` 时，自动带入平台在「平台物流通道」保存的默认发件人；显式传入 `sender` 时以传入为准。平台默认发件人属于平台通道配置，不与某个商家的业务数据混记。

## 5. 本地运单与官方回执联动

- 云途官方下单成功后，把官方回执写入当前商家自己的本地运单（`logistics.json`）：
  - `carrier=云途`、`service=product_code`、`orderNo=customer_order_number`、`waybillNumber`、`trackingNumber`、`trackingNo=运单号`、`source=yunexpress-api`、`carrierApiSynced=true`。
  - 运费不估算，`costCny=null`，界面显示“以官方账单为准”；`summarize` 将 `null` 按 0 计入汇总而不报错。
  - 事件带 `source: 'yunexpress-api'`、`carrierApiSynced: true`，与人工轨迹（`source: 'manual'`）严格区分。
- 同一客户订单/运单重复创建时按运单号或客户订单号幂等更新本地记录，不重复建单、不重复追加相同事件。
- 运单详情只更新当前商家自己匹配的本地运单的官方状态/计费重，不修改其他商家；轨迹查询把官方 `package_status` 映射为本地状态：`N/F → created`、`T → in_transit`、`D → delivered`、`E/R → exception`、`C → cancelled`。
- 本地已签收/已撤销终态不会被后续在途/初始状态回退，被忽略状态记录到 `lastIgnoredCarrierStatus`。
- 轨迹事件按 `ts + location + note + status` 去重，保留人工事件与官方事件各自来源。
- 撤销运单成功后本地状态置为 `cancelled` 并追加官方撤销事件；若本地没有该运单，仍返回官方结果但明确 `shipment:null`，不伪造本地记录。
- 查询/撤销非本账号创建的运单时只返回官方读取结果，不写入任何其他商家的本地记录。

## 6. 轨迹订阅说明（不曲解官方能力）

- 官方 `subscribe-by-order/get` 与 `subscribe-by-shipping/get` 返回的是**订阅关系配置**（运单号/产品、国家、订阅模式、查询类型、订阅时间），不是轨迹明细；本系统如实命名为订阅关系，不把它冒充成轨迹。
- 实际轨迹通过 `GET /v1/track-service/info/get`（当前轨迹）或 `GET /v1/track-service/getAllForOPenApi`（全程轨迹）主动查询；系统未假设存在被动推送轨迹接口。
- 官方控制台的“事件订阅/Encrypt Key 加密推送”属于另一套事件能力，本次未接入回调接收；如需事件推送可后续按其官方文档单独实现。

## 7. 错误映射与安全边界

| 上游/本地情况 | 本系统 code | HTTP |
|---|---|---|
| 上游 429 或 `0200429001` | `YUNEXPRESS_RATE_LIMITED` | 429 |
| 上游 5xx / `02005...` / 超时 / 断连 / 非 JSON | `YUNEXPRESS_UNAVAILABLE` | 502 |
| 凭证/令牌/签名失败（401/412 或 `0200401001/1002/1101/1102` 等） | `YUNEXPRESS_AUTH_FAILED` | 400（通知类无） |
| 403 IP 白名单（`0200403001`）、接口权限（`0200403101`）、其它业务错误 | `YUNEXPRESS_API_ERROR` | 400 |
| 平台尚未开通云途通道（无平台级凭证） | `NO_CREDENTIAL` | 412 |
| 本地 schema/范围/状态校验失败 | `INVALID` | 400 |

- 访问令牌与应用密钥不出现在任何前端响应、错误消息、测试输出或落盘明文文件。
- 网络异常/5xx 对 POST 业务（如单票寄件）不自动重试，避免重复创建运单；只有明确的“访问令牌过期”才会刷新令牌并重试一次。下单前可先用 `order-info` 或 `track` 查询确认上一笔是否已受理。
- 不内置任何云途测试或生产密钥；真实联调需要平台方自己的沙盒/生产凭证，并由平台负责人在「平台管理 → 平台物流通道」配置。官方沙盒/生产账号注册、密钥申请、IP 白名单、接口权限工单属于外部步骤。

## 8. 自动化与上线检查

- `server/test-yunexpress.js`：**137 / 0**，覆盖官方常量、HMAC-SHA256 签名原文与结果、官方 schema 合法/非法校验、平台级凭证加密保存/脱敏/环境切换拒绝/非法输入不覆盖、验证状态标记/清除/改凭证重置、平台管理员与普通商家权限差异、令牌认证/缓存/过期刷新一次/错误映射、产品/试算/下单/详情/面单/轨迹/订阅/取消订阅/撤销全链路、本地运单同步与幂等、终态保护、多商家共享平台通道但运单/轨迹严格隔离、HTTP 全链路与密钥零泄露。
- `server/test-branch-exhaustion.js`：**252 / 0**（269 条路由 × 1539 声明分支，V8 块覆盖率 **60.16%**），并增加云途平台通道验证状态标记/清除分支实测。
- 上线前确认：
  1. 生产已注入 `OPC_DATA_KEY`（系统未回显值）。
  2. `Nginx` 不缓存 `/api/logistics/yunexpress/*`；登录后平台负责人可配置/验证，入驻商家可只读查看平台开通状态并使用业务服务。
  3. 由平台负责人用平台云途账号的沙盒凭证执行：平台管理保存平台级凭证 → 验证云途通道 → 商家视野确认平台已开通且无密钥回显 → 查询产品 → 官方试算 → 沙盒下单 → 查详情/轨迹 → 获取面单 → 撤销 → 订阅/取消订阅/查订阅 → 验证本地运单按商家隔离。
  4. 沙盒通过后再由平台负责人切换到生产环境并重新填写生产 `appId`/`appSecret`（同一 `sourceKey` 可保留），重新验证平台通道。
- 未纳入本次范围（不冒充已实现）：B2B 大货、退件服务、异常工单处理、费用账单明细、IOSS/VAT/CPSC 申报、事件订阅加密回调、官方标签文件下载代理。需要时按对应官方接口详情继续接入。

## 9. 生产真实接口 smoke（2026-12-21）

- 生产通道凭证已在平台金库修正并验证：`verifyAccount` 返回通过（`verified=true`，环境 `sandbox`）。
- 只读业务查询 `listProducts({})` 返回 `ok:true`、**635** 个产品条目（样例 `PK00012`、`BPA`、`TKBKZX`、`AYPZXR` 等）；此前按 `country_code=US` 查询返回 598 条。说明 HMAC 签名、access token、接口权限与服务器出口 IP 白名单（`47.93.122.222`）均已实际打通。
- 运费试算 `trialFreight` 使用官方 schema 合法参数测试 8 组组合（美国/英国/加拿大/澳大利亚，重量 0.1–1.3kg 或 500g，普货/带电，按产品组或包裹类型），均返回云途业务错误：
  - `02060015` / `02060012`：`Sorry, we could not recommend a suitable price to you. please contact customer service.`
- 结论：问题不在平台代码/签名/token（同一凭证的产品查询已成功），而是当前云途**沙盒应用未配置可报价的线路价格/协议**。需要在云途开放平台/客户经理处开通沙盒报价或申请正式应用与价格后，再复测运费试算、下单、面单、轨迹与撤销；在此之前平台如实把官方业务错误显示给商家，不编造运费。
