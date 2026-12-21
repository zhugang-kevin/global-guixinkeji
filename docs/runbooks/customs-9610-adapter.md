# 9610 出口清单 CEB603/CEB604 外部申报适配器

## 1. 官方公开依据与边界

本模块按中国海关/国际贸易单一窗口公开的 9610 出口清单报文与回执口径实现：

- 海关总署公告 2018 年第 194 号：9610 出口商品由电商企业或其代理人提交《中华人民共和国海关跨境电子商务零售进出口商品申报清单》，采用“清单核放、汇总申报”或综试区“清单核放、汇总统计”；电子信息应施加电子签名；汇总申报按“八同原则”。
- 海关总署公告 2024 年第 167 号：9610 零售出口无需传输收款单电子信息，进一步简化单证。
- 单一窗口公开的 **CEB603Message**（出口清单报文）：根节点 `ceb:CEB603Message`，含 `ceb:Inventory/InventoryHead`、`ceb:InventoryList`、`ceb:BaseTransfer`、`ds:Signature`。
- 单一窗口公开的 **CEB604Message**（出口清单回执）：`ceb:InventoryReturn` 含 `invtNo`、`returnStatus`、`returnTime`、`returnInfo` 等字段；官方状态码见下表。
- 海关 JGS/20 常用代码：币制（142 人民币 / 502 美元 / 300 欧元 / 303 英镑 / 116 日元等）、国别地区（142 中国 / 502 美国 / 303 英国 / 304 德国 / 305 法国 / 116 日本等）、运输方式（1 水运 / 2 铁路 / 3 公路 / 4 航空 / 5 邮政 / 9 其他）、包装种类、计量单位（007 个 / 011 件 / 035 千克等）。

边界（模式 A：第三方平台/技术服务商）：

- 平台不拥有货物、不签贸易合同，不作为进出口货物收发货人、报关企业、跨境电商交易平台或 9610 申报主体；商品、交易与货权属于商家；
- 小件可以直接通过具备资质的物流公司走，也可以通过外贸公司/代理出口企业走；两条路径的实际运输与申报主体分别是物流公司或外贸公司（及其报关代理/报关行）；
- 平台只做商家授权下的授权对接、单证准备、资料流转与回执留存，不冒用任何申报主体身份，也不以平台名义向海关申报；
- 未配置外部通道时不发起请求，不伪造 CEB604 回执；
- 9610 清单报文要求 `appStatus=2` 时带电子签名。本模块提供 `gateway`（由实际申报主体授权的报关行/单一窗口 HTTP 网关加签）和 `signer_http`（调用实际申报主体授权的独立电子签名服务，返回含 `ds:Signature` 的完整 XML）两种方式；没有可用签名能力时不会把未签名报文发送给海关通道；
- 不承诺所有报关行/单一窗口接入网关的 URL、认证、传输层加密、证书与加签算法完全相同；具体网关由实际申报主体/授权服务商联调确认，但报文结构采用 CEB603/CEB604；
- `/api/customs/manifest` 继续作为无通道时的清单导出兜底；旧人工标记接口保留兼容但明确 `officialReceipt=false`。

## 1.1 官方公开入口与办事要点（核对日期：2026-12-20）

- 官方门户：`https://www.singlewindow.cn`（国家口岸管理办公室主办、中国电子口岸数据中心运行维护）；公开服务覆盖货物申报、舱单申报、运输工具、企业资质、监管证件、原产地证、税费办理、出口退税、跨境电商、加工贸易、检验检疫、物品通关、口岸物流、公共查询、金融服务等；公开介绍为与 30 个部门系统对接、提供 25 大类 1010 项服务。
- 官方公开参考：
  - “单一窗口”标准版服务目录：`http://cq.singlewindow.cn/UserHelper/Info.aspx?KEY=757a795f663646d89cca27bffcc40bc1`
  - 中央标准应用——跨境电商进出口申报办事指南（浙江单一窗口）：`https://zj.singlewindow.cn/pen-portal/guide/basic.jspa?id=149`
  - 开展 9610 业务需哪些准备操作（浙江单一窗口）：`https://zj.singlewindow.cn/pen-portal/gov/detail.jspa?id=165043`
  - 海关总署公告 2018 年第 113 号（修订跨境电子商务统一版信息化系统企业接入报文规范，单一窗口转发）：`https://sd.singlewindow.cn/shouye/tonggao/2018/0905/3429.html`
  - 海关总署公告 2018 年第 194 号、2018 年第 219 号、2024 年第 167 号（9610 零售出口无需传输收款单电子信息）。
- 实际履约/申报主体资质与备案（官方公开口径；平台自身不办理也不冒用这些身份）：
  - **平台定位（模式 A）**：第三方平台/技术服务商，不拥有货物、不签贸易合同，不注册为进出口货物收发货人、报关企业或跨境电商交易平台，也不以平台名义作为 9610 申报主体。
  - **路径一 物流公司直发**：商家委托具备资质的物流/货代公司（或其报关代理/报关行）承运并申报；该主体通过单一窗口办理其海关注册登记/备案、电子口岸卡介质/数字证书、传输 ID（dxpId、copCode/copName），并授权平台传输订单/商品/收件人/申报要素。
  - **路径二 外贸公司/代理出口**：商家与外贸公司/外综服企业签订代理出口或购销协议，由外贸公司作为出口/申报主体完成其海关、外汇/退税等资质与申报；平台只经授权整理并传输订单、发票、装箱单等单证。
  - **商家自行申报**：由商家使用自己的进出口货物收发货人/跨境电商企业等资质备案并取得电子口岸卡介质或传输 ID；平台只提供工具与授权连接，不冒用商家身份。
  - **报文接入**：按《海关跨境统一版系统企业对接报文规范（试行）》由实际申报主体或其授权服务商完成电子签名与网关联调；dxpId、copCode/copName、数字证书与签名凭据归属于实际申报主体或其授权服务商。
- 9610 出口申报规则：
  - **清单核放**：电商企业或其代理人、物流企业通过单一窗口或跨境电商通关服务平台传输交易、物流等电子信息并提交申报清单；海关审核/查验后放行。
  - **汇总申报**：清单结关后于次月 15 日前（节假日顺延）按“八同原则”（同一收发货人、同一运输方式、同一生产销售单位、同一运抵国、同一出境关别、清单表体同一最终目的国、同一 10 位海关商品编码、同一币制）归并形成出口货物报关单向海关申报；未提交汇总申请的，每月 16 日系统按规则自动汇总生成报关单发送至单一窗口，由企业提取确认申报。
  - **汇总统计**：综试区内符合条件（不涉及出口征税、出口退税、许可证件管理，且单票价值人民币 5000 元以内）的零售出口可采取“清单核放、汇总统计”，不再汇总形成出口货物报关单；清单业务类型 A 的商品编码前 4 位按税则归类、后 6 位补 0，第一法定计量单位按千克；B 汇总申报填写 10 位海关编码。
- 平台服务入口：
  - `GET /api/customs/guide`（登录后）：返回单一窗口官方办事指南与当前通道状态；
  - `GET /api/admin/services/overview`（仅平台负责人）：返回平台报关通道状态、平台级通道脱敏配置、报关批次/提交尝试汇总数量、单一窗口官方指南与 PingPong 支付/对账服务目录；
  - 平台管理与商家「出口报关」页面新增单一窗口官方办事指南卡片；平台管理新增平台报关服务卡片与「配置平台报关通道」弹窗。

## 1.2 平台级通道加密配置（优先于环境变量）

`customs-channel-config.js` 提供平台级报关/单一窗口授权通道配置，数据保存在 `customs_channel.json`，敏感访问令牌使用 AES-256-GCM 加密（`pii-crypto`），只加密落盘、不回显。该配置只用于实际申报主体授权的系统集成，平台自身不由此成为申报主体：

- 配置字段：`mode`（`manual` / `broker_http` / `single_window_http`）、`format`（`xml` / `json`）、`signatureMode`（`gateway` / `signer_http`）、`dxpId`、`copCode`、`copName`、报关行网关地址/令牌/超时、单一窗口网关地址/令牌/超时、独立签名服务地址/令牌。
- 校验：非法模式/格式/签名方式、非 http(s) 地址、含 `< >` 或控制字符的令牌、启用对应模式但缺地址/令牌均拒绝保存；编辑时留空令牌会保留原加密令牌。
- 优先级：平台金库已保存配置时，`customs-core` / `customs-adapter` 运行时使用金库配置（包括提交、重试、CEB603 导出、适配器状态）；金库为空时回退到环境变量；两者都没有时仍为 `manual` 未配置。
- HTTP：`GET /api/customs/channel`（仅平台负责人，返回脱敏配置与适配器状态）、`POST /api/customs/channel`（`customs.channel.save` 契约、仅平台负责人、带审计上下文）；普通商家访问返回 403，未登录返回 401。
- 平台服务总览 `customs.channel` 只展示脱敏状态（模式、签名方式、是否已保存令牌），不返回令牌明文。

## 2. 支持模式与环境变量

| 模式 | `CUSTOMS_DECLARATION_MODE` | 用途 |
|---|---|---|
| 人工/清单导出 | `manual`（默认） | 不发送外部请求；导出清单交实际申报主体/报关行，取得官方回执后人工录入 |
| 模式 A：报关行/外综服/物流授权 HTTP 网关 | `broker_http` | 平台在授权范围内生成 CEB603 XML，POST 给实际申报主体授权的服务商网关，接收 CEB604 回执；申报主体不变 |
| 模式 B：实际申报主体授权的单一窗口/电子口岸 HTTP 网关 | `single_window_http` | 通过实际申报主体授权的网关/签名服务提交 CEB603 XML 并接收 CEB604 回执；平台不冒用申报主体 |

变量（只写名称，值通过生产 systemd/密钥管理注入）：

- 公共：`CUSTOMS_DECLARATION_MODE=manual|broker_http|single_window_http`
- 签名：
  - `CUSTOMS_CEB_SIGNATURE_MODE=gateway|signer_http`（默认 `gateway`）
  - `CUSTOMS_CEB_SIGNER_URL`、`CUSTOMS_CEB_SIGNER_TOKEN`（`signer_http` 时必填）
  - `CUSTOMS_CEB_DXP_ID`、`CUSTOMS_CEB_COP_CODE`、`CUSTOMS_CEB_COP_NAME`（可在批次里填写 `dxpId`/`copCode`/`copName` 覆盖）
- 模式 A：`CUSTOMS_BROKER_URL`、`CUSTOMS_BROKER_TOKEN`、`CUSTOMS_BROKER_FORMAT=xml`（默认 xml）、`CUSTOMS_BROKER_TIMEOUT_MS`
- 模式 B：`CUSTOMS_SINGLE_WINDOW_URL`、`CUSTOMS_SINGLE_WINDOW_TOKEN`、`CUSTOMS_SINGLE_WINDOW_FORMAT=xml`（默认 xml）、`CUSTOMS_SINGLE_WINDOW_TIMEOUT_MS`

## 3. 批次必填的 CEB603 资料

系统会把已有的 `domesticConsignor/domesticConsignorCode/ecommerceEnterprise` 作为部分默认值，但仍要求/校验以下海关代码与业务字段：

- 抬头：`customsCode` 4 位申报地海关代码、`portCode` 4 位出口口岸代码、`podCode` 3–4 位指运港代码、`ebpCode/ebpName` 电商平台海关代码/名称、`logisticsCode` 物流企业海关代码、`agentCode/agentName` 申报企业、`ebcCode/ebcName` 电商企业、`ownerCode/ownerName` 生产销售单位（未在海关登记填 `NO`）、`dxpId` 数据交换平台编号、`statisticsFlag`（`B` 汇总申报 / `A` 简化申报）。
- 运输/包装/费用：`transportMode` 或 `trafMode`、`packageType` 或 `wrapType`、`currency`、`batchDestCountry`/`destCountry`、`packageCount`、`grossWeightKg`、`freight`、`insuredFee`、`exportDate`（默认申报日期）。
- 商品明细：同一批次只能有一个 `orderNo`（9610 清单按订单申报，多订单需拆分批次）；每条要有 `sku/itemNo`、`nameCn`、`model/gmodel`、`hsCode`（B 汇总申报 10 位；A 简化申报 4 位）、`qty`、`unit`（或 `unitCode`）、`weightKg`、`amountUsd`、`destCountry`。

系统会生成确定性的 `guid`/`copNo`（同批次重试复用）以及 `Idempotency-Key: guixin-9610-<batchNo>`；`appType=2`、`appStatus=2`、`ieFlag=E`、`tradeMode=9610`。

## 4. CEB604 回执状态映射

`parseReceipt` 支持 CEB604 XML（带或不带命名空间前缀）、CEB604 JSON，以及兼容报关行包装的简单 JSON 回执。

CEB604 `returnStatus`：

| returnStatus | 含义 | 系统动作 |
|---|---|---|
| 1 / 2 / 3 | 电子口岸已暂存 / 申报中 / 发送海关成功 | `CEB_RECEIPT_PENDING`（HTTP 202），批次保持草稿，记录尝试为 pending，可稍后重试/查询 |
| 120 / 300 / 500 / 399 | 海关入库 / 人工审核 / 海关查验 / 海关审结 | 批次变为 `submitted`，记录 `invtNo` 为官方回执号 |
| 800 / 899 | 放行 / 结关 | 批次变为 `released`，记录 `invtNo` |
| 4 / 100 / 小于 0 | 发送失败 / 海关退单 / 处理异常 | `EXTERNAL_REJECTED`，批次保持草稿，保留 `returnStatus` 与 `returnInfo` |
| 120/300/500/399/800/899 但缺 `invtNo` | 回执不完整 | `EXTERNAL_RECEIPT_INVALID`，不改状态 |

`returnTime` 按 `yyyyMMddHHmmssfff`（东八区）解析为 ISO 时间。

## 5. API 与提交历史

- `GET /api/customs/adapter`：返回模式、是否已配置、格式、签名模式、适配器版本与提示（不返回 URL/Token）；平台金库配置会即时生效。
- `POST /api/customs/declare`：`{ id }` 提交；未配置 412 `NO_CREDENTIAL`；缺 CEB 资料 400 `CEB_FIELDS_MISSING`；签名失败 502 `CEB_SIGNATURE_FAILED`；待回执 202 `CEB_RECEIPT_PENDING`；网络/超时 502 `EXTERNAL_FAILED`；上游拒绝/退单 400 `EXTERNAL_REJECTED`；无效回执 502 `EXTERNAL_RECEIPT_INVALID`。
- `GET /api/customs/ceb603?id=<批次>`：生成并查看/导出当前商家批次的 CEB603 出口清单 XML 与结构化 JSON；仅生成报文，不改变批次状态、不产生提交记录；资料不完整返回 400 `CEB_FIELDS_MISSING` 并列出缺项；其他商家查询返回 404。
- `POST /api/customs/receipt-import`：`{ id, raw }` 导入报关行/单一窗口提供的 CEB604 回执（XML/兼容 JSON，最多 64KB，走 `customs.receiptImport` 契约）。仅有效入库/放行回执推进状态：120/300/500/399 → `submitted`，800/899 → `released`；3 等待回执返回 202 `CEB_RECEIPT_PENDING`、退单返回 400 `EXTERNAL_REJECTED`、无法识别/缺清单号返回 400 `EXTERNAL_RECEIPT_INVALID`，均不伪造已申报或已放行；已申报只可补放行回执，已放行不可重复导入；资料不完整返回 400 `INCOMPLETE`；其他商家操作返回 403；提交历史记录 `ceb604-import` 与原始回执（截断 32KB）。
- `GET /api/customs/summary-declaration?month=YYYY-MM`：按公开“八同原则”对当前商家已放行、已取得官方回执且业务类型为 B 的 9610 批次归并，按（收发货人、运输方式、生产销售单位、运抵国、出境关别、最终目的国、10 位商品编码、币制）分组，返回行数、数量、净重、金额、来源批次与明细、按币种合计及被排除的 A 模式/未放行数量；仅生成汇总申报参考，不代替正式申报。月份按释放/申报时间与出口日期归属，不按本地导入回执时间漂移；租户严格隔离。
- `POST /api/customs/retry`：仅草稿批次且有失败/拒绝/待回执记录可重试；复用相同幂等键并追加尝试。
- `POST /api/customs/receipt`：人工录入官方回执号（`submitted` 或 `released`），明确标注 `manual-official-receipt`，不冒充自动核验。
- `declarationAttempts` 保存每次的原始 CEB603 请求、原始 CEB604 响应/错误、HTTP 状态、回执号、`returnStatus`、时间与错误；响应截断 32KB；认证 Token 不落盘、不进报文。

## 6. 前端

「出口报关」页包含：“外部申报通道”状态卡、CEB603 必填资料区、「提交外部申报 / 重试或查询回执 / 录入官方回执 / 导入 CEB604 回执 / 看 CEB603 / 提交记录」操作，以及「汇总申报（八同原则）」卡片（可按月份生成分组表格与排除说明）；只有 `officialReceipt=true` 时显示“已申报（官方回执）/已放行（官方回执）”，旧本地标记显示为“本地标记（非官方）”。

平台管理「平台报关服务（跨境电商 9610 / 单一窗口授权通道）」卡片显示授权通道脱敏状态，并提供「配置平台报关通道」弹窗（通道模式、报文格式、签名方式、dxpId/copCode/copName、授权报关行/单一窗口/独立签名服务地址与访问令牌）；弹窗明确提示平台仅做授权对接、不是申报主体；令牌输入框只显示“已加密保存，留空保持”，不回显明文。商家「出口报关」页新增「平台角色与两条履约路径」卡片，明确物流公司直发/外贸公司代理出口双路径及平台禁止事项。

## 7. 上线切换步骤

1. 运行 `cd server && node test-customs-declaration.js`（59 项，覆盖 CEB603 XML、CEB604 状态、签名服务、待回执、退单、重试、幂等）、`node test-customs-channel.js`（覆盖授权通道加密/权限、金库运行时提交、CEB603 导出、CEB604 回执导入、八同汇总与租户隔离）与 `node test-platform-services.js`（覆盖平台服务总览、平台角色/双路径、单一窗口指南、商家对账导入权限边界）。
2. 向实际履约/申报主体（商家、物流公司、外贸公司或报关企业）取得其正式测试地址、Token、电子签名/证书接入方式与对应 CEB603/CEB604 网关封装规范，并取得其授权。
3. 由平台负责人在「平台管理 → 平台报关服务 → 配置平台报关通道」保存测试配置（或使用环境变量）；先用测试批次核对 CEB603 XML 和 CEB604 返回；确认字段代码（海关代码/口岸/指运港/币制/国别/单位）准确。平台不将自身登记为申报主体。
4. 用一条真实低风险订单由报关行人工复核后试点提交，核对 CEB604 `invtNo`、`returnStatus`、`returnInfo` 与官方系统一致。
5. 灰度单个商家并监控失败率、待回执与退单率；保留一键切回 `manual` 的兜底。
6. 失败时在「提交记录」查看原始请求/回执，按 `returnInfo` 修正后重试，或查看/导出 CEB603 交报关行处理，取得回执原件后通过「导入 CEB604 回执」或「录入官方回执」推进。
7. 次月汇总申报前使用「汇总申报（八同原则）」按月份生成参考分组，交报关行/单一窗口复核申报；系统不会自动代替正式申报。

## 8. 公开参考

- 海关总署公告 2018 年第 194 号（跨境电子商务零售进出口商品监管）
- 海关总署公告 2024 年第 167 号（进一步促进跨境电商出口发展）
- 中国国际贸易单一窗口公开资料：CEB603Message 出口清单报文描述、CEB604Message 出口清单回执
- 海关 JGS/20 代码表（币制、国别地区、运输方式、包装种类、计量单位）
- 海关总署公告 2026 年第 78 号（出口申报相关要求，自 2026 年 6 月 30 日起施行）

## 9. 验证命令

```bash
cd server
node test-customs-declaration.js
node test-customs-channel.js
node test-fake-appearance.js
node test-ux-language.js
node test-branch-exhaustion.js
npm test
```
