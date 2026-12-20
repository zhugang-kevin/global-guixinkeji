# 9610 外部申报适配器与官方回执闭环

## 1. 目的与边界

本模块把现有 9610 报关草稿/清单接入外部申报通道，但不伪造官方回执：

- 只有外部通道返回有效官方回执号与官方状态，或操作者人工录入真实官方回执号，批次才会变为 `submitted` / `released`。
- 未配置通道时保持原人工流程：导出清单给报关行，收到官方回执后再录入回执。
- 旧接口 `/api/customs/submit`、`/api/customs/release` 仅保留历史兼容，明确标记 `declarationSource=local-manual-state`、`officialReceipt=false`，前端不再把它们当作官方结果展示。
- 认证 Token 只从服务端环境变量读取，不进入报文、不落盘、不返回浏览器。

## 2. 支持模式

| 模式 | `CUSTOMS_DECLARATION_MODE` | 用途 | 默认格式 |
|---|---|---|---|
| 人工 / 清单导出 | `manual`（默认） | 没有外部账号或接口时，导出清单交报关行；收到回执后人工录入 | `json`（不发送） |
| 模式 A：报关行 / 外综服 HTTP | `broker_http` | 平台生成规范申报报文，POST 给报关行/外综服网关并接收官方回执 | `json` |
| 模式 B：单一窗口 / 电子口岸 HTTP 网关 | `single_window_http` | 通过已获授权的网关或报关行中转服务提交 XML 报文并接收回执 | `xml` |

### 环境变量（只写变量名，不在仓库保存值）

- 公共：`CUSTOMS_DECLARATION_MODE=manual|broker_http|single_window_http`
- 模式 A：
  - `CUSTOMS_BROKER_URL`
  - `CUSTOMS_BROKER_TOKEN`
  - `CUSTOMS_BROKER_FORMAT=json|xml`（默认 `json`）
  - `CUSTOMS_BROKER_TIMEOUT_MS`（默认 15000）
- 模式 B：
  - `CUSTOMS_SINGLE_WINDOW_URL`
  - `CUSTOMS_SINGLE_WINDOW_TOKEN`
  - `CUSTOMS_SINGLE_WINDOW_FORMAT=json|xml`（默认 `xml`）
  - `CUSTOMS_SINGLE_WINDOW_TIMEOUT_MS`（默认 20000）

生产密钥只通过 systemd 安全配置或等价密钥管理注入；不要把真实值写入仓库、聊天或日志。

## 3. 报文与回执

- 适配器版本：`guixin-9610-adapter-v1`
- 规范报文包含：监管方式 `9610`、批次号、申报日期/方式、抬头资料、合计、逐项商品。
- 报文不包含：平台账号、数据库 ID、认证 Token、密码。
- 请求头包含 `Idempotency-Key: guixin-9610-<batchNo>`、`X-Guixin-Adapter`、`Authorization: Bearer <token>`；Token 仅存在内存请求头。
- 回执识别字段支持常见别名：
  - 回执号：`receiptNo` / `officialReceiptNo` / `declarationNo` / `entryNo` / `declNo`
  - 状态：`accepted|declared|submitted` → `submitted`；`released|cleared|passed` → `released`
  - 时间：`declaredAt` / `submittedAt`；`releasedAt` / `releaseTime`
  - 响应可为 JSON，或简单 XML 标签（如单一窗口网关返回 XML）。
- **重要**：当前内置报文是规范适配层格式，不声称等同于某一家报关行/单一窗口的最终 XML Schema。正式接入前，必须按服务商提供的官方字段字典/示例确认映射；如不同，只调整序列化或回执别名，不改变状态机与“无回执不推进”的不变量。

## 4. API

- `GET /api/customs/adapter`：返回当前模式、是否已配置、格式、适配器版本与操作提示（不返回 URL/Token）。
- `POST /api/customs/declare`：`{ id }` 提交外部申报。
  - 未配置返回 `412 NO_CREDENTIAL`，不改状态。
  - 资料不完整返回 `400 INCOMPLETE`。
  - 网络/超时返回 `502 EXTERNAL_FAILED`；上游拒绝返回 `400 EXTERNAL_REJECTED`；响应缺有效回执返回 `502 EXTERNAL_RECEIPT_INVALID`。
  - 成功返回 `200`，带 `officialReceipt=true`、`officialReceiptNo`、`receipt` 与批次。
- `POST /api/customs/retry`：`{ id }` 仅重试草稿批次中上次状态为失败/拒绝的记录；复用同一批次幂等键并追加新尝试。
- `POST /api/customs/receipt`：`{ id, receiptNo, status:'submitted'|'released', declaredAt?, releasedAt?, message? }` 人工录入官方回执号；写入提交历史并明确标注 `manual-official-receipt`，不会冒充自动核验。
- `GET /api/customs/manifest`：原有清单导出，继续作为无通道时的兜底。

## 5. 失败与重试保留策略

每次外部提交都会把以下证据追加保存在批次的 `declarationAttempts` 中：

- 尝试编号、时间、模式、HTTP 状态、幂等键；
- 原始请求报文；
- 原始响应/错误响应（截断到 32KB，避免异常大响应拖垮数据文件）；
- 回执号、回执状态、错误代码/消息。

失败不会改变批次草稿状态，也不会写入 `officialReceipt=true`；成功后才推进状态并写入 `official_receipt_no`。相同批次重试复用 `Idempotency-Key`，避免上游重复申报。

## 6. 上线切换步骤

1. 在测试环境用 `server/test-customs-declaration.js` 跑通适配器（已包含真实本地 HTTP 桩、JSON/XML、拒绝/无效回执/断网/重试）。
2. 选定模式 A 或 B，向服务商取得正式接口文档、测试地址、测试账号、签名/IP 白名单说明。
3. 用测试地址配置环境变量，先在隔离环境用测试批次联调，核对原始请求和回执字段。
4. 若服务商字段与内置规范不同，只修改 `customs-adapter.js` 的序列化/回执别名，并补测试。
5. 用一条真实低风险订单做试点：导出清单给报关行人工复核 → 测试提交 → 对照官方回执号/时间/状态。
6. 切换到生产模式并灰度单个商家；运行台监控失败率、超时与回执异常；保留一键切回 `manual` 的兜底。
7. 失败时操作者可在「出口报关 → 提交记录」查看原始请求/响应后重试，或拿报关行回执原件人工录入回执号。

## 7. 验证命令

```bash
cd server
node test-customs-declaration.js
node test-fake-appearance.js
node test-ux-language.js
node test-branch-exhaustion.js
npm test
```
