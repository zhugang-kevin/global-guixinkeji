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
  - 官方验证通过后会调用门户 `/api/collections/verify`，把门户收款账户状态同步为 `verified`（返回 `portalSynced` / `portalError`）；否则后续自动对账会误报 `ACCOUNT_UNVERIFIED`
  - 返回 `{ok:true, verified:true, environment, expiresIn, portalSynced, note}`，不返回 access_token/appSecret
  - 未录入凭证返回 `NO_CREDENTIAL`
- `saveAccount(owner, input)` / `GET /api/settlement/pingpong/account`：
  - 商家可在 GLOBAL「收款与结汇 → PingPong 开放平台凭证」填写自己的 `environment/appId/appSecret/clientId`，不要求手工跳转门户；当前账号必须绑定有效邮箱才可写入门户金库（未绑定返回 `IDENTITY_EMAIL_REQUIRED` 且不发送密钥）
  - 保存时通过 `account-client.importCollection` 写入门户 `/api/collections/import`（`overwrite:true`）加密金库，随即调用 `verifyAccount` 做官方 token 验证并同步门户验证状态；密钥与 access_token 均不回显、不落盘到 GLOBAL
  - 门户 `/api/collections/import` 仅允许持有内部 `X-SSO-Secret` 的服务调用；即使该邮箱尚未注册门户登录账号也允许加密入库（之后注册/登录同邮箱门户即可看到并管理），不再返回 `USER_NOT_FOUND`；门户 PingPong 验证说明已同步更新为官方 SFTP 对账服务 + 表格导入兜底，不再误称“批量对账单公开 API 未提供”
  - `GET /api/settlement/pingpong/account` 只返回脱敏状态：是否已配置、环境、脱敏 appId、clientId、是否已验证、验证时间；不返回密钥
  - `POST /api/settlement/pingpong/account` 走 `settlement.pingpong.account` 契约写入与审计上下文（`pingpong_credentials`）；非法环境/缺失字段返回 400；验证失败返回 `saved:true` + 官方错误码，明确“已保存但未验证通过”
- POST/GET `/api/settlement/pingpong/account` 与 `POST /api/settlement/pingpong/verify` 都只作用于当前商家自己的门户账户，普通商家不能指定或读取其他商家。
- `GET /api/settlement/pingpong/reconciliation`：返回官方 SFTP 对账指南（申请邮箱、材料、地址、路径、周期、工作表、边界），并明确 `sftpConfigured:false` / `autoPullAvailable:false`，不冒充已开通自动对账。
- 平台管理新增「平台支付与对账服务（PingPong）」卡片：读取 `GET /api/admin/services/overview`（仅平台负责人），显示已配置终端收款商家数、终端交易/退款汇总数量、官方服务目录状态（已接入/需申请/未接入）、SFTP 官方说明与官方入口；不展示商家密钥或订单明细。
- `fetchStatements({owner,from,to,cycle,fxRate,platform,dryRun})`：
  - 先校验凭证存在、门户已验证、官方 token 验证成功
  - 官方对账单通过 **SFTP 对账服务**提供（需先申请开通白名单、RSA 公钥与 ClientId）。平台已实现 `pingpong-sftp.js`：使用系统 OpenSSH `sftp` 按官方目录规则（日 `YYYYMMDD` / 周 `YYYYMMDD-YYYYMMDD` / 月 `YYYYMM`）拉取官方 zip，解压读取 xlsx（`tools/xlsx-lite`），只把 `Purchase`/可入账流水转为结算单，退款/拒付/提现/保证金等表只统计不入账；同一文件按 owner + statementId 幂等跳过；支持 `dryRun`
  - 未配置 SFTP 账号/私钥时仍如实返回 `NOT_IMPLEMENTED` + `authVerified:true` + `officialChannel:'sftp'` + `sftpStatus`，不伪造下载结果；配置完整后自动拉取，并需要传入 `fxRate`（缺失返回 `FX_RATE_REQUIRED`）；目录无文件时如实返回 0 文件、不生成结算单；zip/xlsx 无法解析返回 `SFTP_ARCHIVE_INVALID`；账号环境与 SFTP 环境不一致返回 `SFTP_ENVIRONMENT_MISMATCH`
  - 批量对账继续保留商家从 PingPong 后台导出表格后在「收款与结汇 → 批量导入回款」导入（`/api/settlement/pingpong/import`；普通商家只能导入自己账号，平台负责人可指定账号），绝不编造下载结果或回款数据
  - `POST /api/settlement/pingpong/sync` 支持 `from/to/cycle/fxRate/platform/dryRun/domesticAccount`；商家端新增「拉取官方 SFTP 对账单」弹窗入口，仅在平台 SFTP 配置完成后可用
- HTTP 接口：`POST /api/settlement/pingpong/verify`、`GET/POST /api/settlement/pingpong/account`（`settlement.pingpong.account` 已登记契约与 dedicated-routes，登录且非只读成员可用）；只返回验证状态与脱敏信息，不返回或落盘密钥。

## 3. 前端 / 后台 / 服务商全链路

- 商家前端「收款与结汇 → PingPong 开放平台凭证」卡片：
  - 进入收款页自动读取 `GET /api/settlement/pingpong/account`，显示已配置/已验证状态（只显示脱敏 appId、环境、客户编号、验证时间）
  - 「配置开放平台凭证」弹窗填写环境/appId/appSecret/clientId，调用 `POST /api/settlement/pingpong/account` 保存并立即验证；失败在弹窗内明确显示原因
  - 「验证 PingPong 凭证」调用 `/api/settlement/pingpong/verify`，通过后自动刷新状态卡，并同步门户状态
  - 不显示 appSecret 或 access_token
- 商家前端「收款与结汇 → 批量导入回款」继续作为对账兜底：导入自己的 PingPong 对账单。
- 平台后台/门户：
  - 身份门户 `apps/identity/server.js` 的「收款账户 → PingPong」保存并加密凭证，门户验证同样调用官方 token 接口
  - GLOBAL 只读取当前账号自己的凭证并验证，不跨商家读取
- 服务商边界：
  - 调用 PingPong 官方 test/sandbox/production 域名
  - 不伪造 PingPong 交易明细、余额或回款
- 测试：`server/test-pingpong-api.js`（42 / 0）覆盖：
  - 官方域名/路径/有效期常量
  - token 成功、缓存、401/429/5xx/业务错误/缺字段/断网
  - 门户凭证读取
  - verifyAccount 成功/失败/缺失/未验证，以及验证通过后回写门户 `/api/collections/verify`、后续对账不再误报 `ACCOUNT_UNVERIFIED`
  - GLOBAL `GET/POST /api/settlement/pingpong/account`：未登录 401、脱敏状态、非法环境 400、保存写入门户加密金库并验证、验证失败保留 `saved:true`、任何响应不泄露密钥/令牌
  - fetchStatements 在验证成功后仍诚实返回 CSV 兜底
  - HTTP `/api/settlement/pingpong/verify` 各种状态码与不泄露密钥/token

## 4. 环境变量

- 生产/测试环境按商家在门户填写的 `environment` 自动选择官方域名，无需服务器变量。
- 测试/联调可用 `PINGPONG_API_BASE` 覆盖地址（仅用于本地桩测试，生产不要设置）。
- 门户凭证金库依赖 `IDENTITY_URL` 与 `SSO_SECRET`（生产已通过 systemd 安全注入，勿写入仓库/聊天/日志）。
- PingPong 官方 SFTP（仅在完成官方申请并取得账号/私钥后注入；只写变量名，值由生产安全配置提供）：
  - `PINGPONG_SFTP_ENVIRONMENT=test|production`（默认 test；`sandbox` 归一为 test）
  - `PINGPONG_SFTP_HOST`（默认 `test-ppsftp.pingpongx.com` / `ppsftp.pingpongx.com`）、`PINGPONG_SFTP_PORT`（默认 22222）
  - `PINGPONG_SFTP_USER`、`PINGPONG_SFTP_PRIVATE_KEY_PATH`（只读私钥文件，建议 `/etc/guixin/pingpong-sftp/id_rsa` 权限 600）
  - `PINGPONG_SFTP_CLIENT_ID`、`PINGPONG_SFTP_REMOTE_ROOT`（默认 `clientId/登录名`）、`PINGPONG_SFTP_KNOWN_HOSTS`（建议固定主机指纹；未提供时首次接受新主机密钥并写入数据目录 known_hosts）
  - `PINGPONG_SFTP_TIMEOUT_MS`（默认 60000）、`PINGPONG_SFTP_BIN`（默认系统 `sftp`）
  - 管理员服务总览与 `GET /api/settlement/pingpong/reconciliation` 会返回脱敏 `sftpStatus`，不返回私钥或账号明文。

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
node test-pingpong-sftp.js
node test-fake-appearance.js
node test-ux-language.js
node test-branch-exhaustion.js
npm test
```
