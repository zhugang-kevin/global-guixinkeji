# PingPong 开放平台官方认证/验证接入

## 1. 官方公开依据

按 PingPong 开放平台公开文档《快速接入》：

- 环境：
  - `test`: `https://test-gateway.pingpongx.com`
  - `sandbox`: `https://sandbox-gateway.pingpongx.com`
  - `production`: `https://gateway.pingpongx.com`
- 获取授权：`GET {endpoint}/v2/token/get?app_id={app_id}&app_secret={app_secret}`
- 成功示例：`{ "code": 0, "message": "ok", "data": { "access_token": "...", "expires_in": 7200 } }`
- 后续请求头：`Authorization: Bearer <access_token>`
- 错误/限流：401 凭证错误、429 频繁请求、5xx 服务不可用；业务非 0 code 不是成功。
- 官方对账服务（PingPongCheckout 公开文档，核对日期 2026-12-20）：通过 SFTP 下发 zip 对账文件，不是公开 REST 下载地址；申请邮箱 `acq-tech-mc@pingpongx.com` 并抄送 `acq-ts@pingpongx.com`，需提交商户服务器 IP（白名单）、RSA 公钥、ClientId；测试 `test-ppsftp.pingpongx.com:22222`、生产 `ppsftp.pingpongx.com:22222`；目录按 `clientId/登录名`、日 `YYYYMMDD`、周 `YYYYMMDD-YYYYMMDD`、月 `YYYYMM`；周期含 CYCLE (D+N)、WEEKLY、MONTHLY（UTC+0）；工作表含 Settlement Report / Purchase / Refund / Chargeback / Reserve / Deposit / Withdrawal / Other Fee / Adjustment。

## 2. 当前已实现

[pingpong-api.js](../server/pingpong-api.js)：

- 每个商家使用自己的门户 `收款账户 → PingPong` 凭证（`environment/appId/appSecret/clientId`），不使用平台共用账号。
- `getAccessToken(account)`：
  - 按环境选择官方域名（未知环境回落 production，不拼造域名）
  - 调用官方 `GET /v2/token/get`
  - 解析 `code=0`、`data.access_token`、`data.expires_in`（默认 7200 秒）
  - access_token 只缓存在进程内存，带 60 秒安全提前量；不落盘、不写日志、不返回浏览器
  - 错误映射：`PINGPONG_AUTH_FAILED` / `PINGPONG_RATE_LIMITED` / `PINGPONG_UNAVAILABLE` / `NO_CREDENTIAL`
- `verifyAccount(owner)`：
  - 从门户取当前商家的 PingPong 凭证
  - 调官方 token 接口验证
  - 返回 `{ok:true, verified:true, environment, expiresIn, note}`，不返回 access_token/appSecret
  - 未录入凭证返回 `NO_CREDENTIAL`
- `GET /api/settlement/pingpong/reconciliation`：返回官方 SFTP 对账指南（申请邮箱、材料、地址、路径、周期、工作表、边界），并明确 `sftpConfigured:false` / `autoPullAvailable:false`，不冒充已开通自动对账。
- 平台管理新增「平台支付与对账服务（PingPong）」卡片：读取 `GET /api/admin/services/overview`（仅平台负责人），显示已配置终端收款商家数、终端交易/退款汇总数量、官方服务目录状态（已接入/需申请/未接入）、SFTP 官方说明与官方入口；不展示商家密钥或订单明细。
- `fetchStatements({owner,from,to})`：
  - 先校验凭证存在、门户已验证、官方 token 验证成功
  - 官方对账单通过 **SFTP 对账服务**提供（需先申请开通白名单、RSA 公钥与 ClientId）；当前系统尚未配置 SFTP 账号/私钥，因此验证成功后自动拉取仍如实返回 `NOT_IMPLEMENTED` + `authVerified:true` + `officialChannel:'sftp'`，并提示官方申请渠道；批量对账继续走商家从 PingPong 后台导出表格后在「收款与结汇 → 批量导入回款」导入（`/api/settlement/pingpong/import`；普通商家只能导入自己账号，平台负责人可指定账号），绝不编造下载结果或回款数据
- HTTP 接口：`POST /api/settlement/pingpong/verify`（已登记 dedicated-routes，登录且非只读成员可用）；只返回验证状态，不返回或落盘密钥。

## 3. 前端 / 后台 / 服务商全链路

- 商家前端「收款与结汇 → 批量导入回款」：
  - 新增 `验证 PingPong 凭证` 按钮，调用 `/api/settlement/pingpong/verify`
  - 成功后显示验证通过、环境、授权有效期和“对账继续表格导入”的说明
  - 失败展示明确中文提示（凭证错误 / 限流 / 服务不可用 / 未录入账户）
  - 不显示 appSecret 或 access_token
- 平台后台/门户：
  - 身份门户 `apps/identity/server.js` 的「收款账户 → PingPong」保存并加密凭证，门户验证同样调用官方 token 接口
  - GLOBAL 只读取当前账号自己的凭证并验证，不跨商家读取
- 服务商边界：
  - 调用 PingPong 官方 test/sandbox/production 域名
  - 不伪造 PingPong 交易明细、余额或回款
- 测试：`server/test-pingpong-api.js`（33 / 0）覆盖：
  - 官方域名/路径/有效期常量
  - token 成功、缓存、401/429/5xx/业务错误/缺字段/断网
  - 门户凭证读取
  - verifyAccount 成功/失败/缺失/未验证
  - fetchStatements 在验证成功后仍诚实返回 CSV 兜底
  - HTTP `/api/settlement/pingpong/verify` 各种状态码与不泄露密钥/token

## 4. 环境变量

- 生产/测试环境按商家在门户填写的 `environment` 自动选择官方域名，无需服务器变量。
- 测试/联调可用 `PINGPONG_API_BASE` 覆盖地址（仅用于本地桩测试，生产不要设置）。
- 门户凭证金库依赖 `IDENTITY_URL` 与 `SSO_SECRET`（生产已通过 systemd 安全注入，勿写入仓库/聊天/日志）。

## 5. 后续如要接入交易明细/余额 API

PingPong 开放平台不同签约产品与账号权限对应的交易/余额/对账接口需与 PingPong 客户经理/技术群确认并取得官方 API 文档（完整请求地址、请求方式、参数、签名/加密、异步通知和错误码）。在拿到正式文档和测试账号后：

1. 在 `pingpong-api.js` 里新增对应接口函数，并保持 access_token 仅内存缓存；
2. 为每个接口补本地 HTTP 桩测试与超时/限流/401 测试；
3. 交易记录写回结算单时必须带官方交易 ID 幂等键，保存官方原始回执（加密），不把估算当实际到账；
4. 通过一个真实商家小额对账逐笔核对后灰度启用，保留 CSV 导入兜底。

## 6. 验证命令

```bash
cd server
node test-pingpong-api.js
node test-fake-appearance.js
node test-ux-language.js
node test-branch-exhaustion.js
npm test
```
