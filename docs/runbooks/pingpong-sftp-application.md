# PingPong 官方 SFTP 对账服务申请包（已生成 RSA 密钥）

> 官方依据：PingPong Checkout 公开文档《SFTP 对账服务》《对账单文件路径规则》《对账单工作表说明》（核对日期 2026-12-20）。
> 申请方式：发送邮件至 `acq-tech-mc@pingpongx.com`，并抄送 `acq-ts@pingpongx.com`。

## 1. 已为生产服务器准备的申请材料

- 生产服务器出网 IP：`47.93.122.222`（已从服务器实测 `ipinfo.io` / `ip.sb` / `ident.me` 返回一致）
- 生产服务器 RSA 密钥对（仅存在生产机，不进仓库）：
  - 私钥：`/etc/guixin/pingpong-sftp/id_rsa`（权限 600，root）
  - 公钥：`/etc/guixin/pingpong-sftp/id_rsa.pub`（可发给 PingPong）
- 公钥（OpenSSH 格式，供直接粘贴进邮件）：

```text
ssh-rsa AAAAB3NzaC1yc2EAAAADAQABAAACAQDSeuJ9maBblhRQvZ8dBi7d/ZfqP/uow3haGKLU6G0fWNdg4VcxcCGbYSCWFabcjHR2KgP/i9Gt35ES/kDGe+xOHZKrbZ839pifeEXVZiymcBb0R7hRIkz8uqyKnexvXij9hFoEbKrsgy/oNRVrNYj/2Smk3V7UwLC1KpsET/6daRge7MzNQIlpmH6/iYrv0R6cRCTked+wtKV0lsWnxtMueugTLFK2KrwpljLzRKwfu3lmsBvl86BG8kRRv2EaXIOUEhmsT9Cu2xbgJ0bGzyrbKOmx7tpn0yB7m6p9rlpiZaoxno2P8YcP4JPf7fzgSgm9qfdzBuCN6jc8Sd4SkATjGKzWMuso2K6hthU8MBNICVTmRFnCCoMdxrSnSsJQh77TCztFgeh9agn/Mg7YtDL3j6tCqWFzNmJsdzmkVY4TcIBi9nMln4lLEJiY8KWPP4pA70RjJHuG6rAPovfkhfXnU5LUvfdw6K20+c0xgpqHyG+VfaARF6v4s8UZ9tCADiNpx3qzrWeoWgjZ1WzYEDzAQRJcjitOF+Txn1X6lIOOURLcxTyzj5urlnIxw4XTnAVPNEX5ynENmDWHucArrJnwOARZnYILREXVGRJKRITI7/Xk3vaL2GP8A6R4fdWN/Zy6OJYXVw/ujcAe3XwVHwDJHB+lb7MIbYF975DaTvzEQ== guixin-global-sftp@global.guixinkeji.cn
```

- 公钥（PKCS#8 PEM 格式，供金融客户/网关界面使用）：

```text
-----BEGIN PUBLIC KEY-----
MIICIjANBgkqhkiG9w0BAQEFAAOCAg8AMIICCgKCAgEA0nrifZmgW5YUUL2fHQYu
3f2X6j/7qMN4Whii1OhtH1jXYOFXMXAhm2EglhWm3Ix0dioD/4vRrd+REv5Axnvs
Th2Sq22fN/aYn3hF1WYspnAW9Ee4USJM/Lqsip3sb14o/YRaBGyq7IMv6DUVazWI
/9kppN1e1MCwtSqbBE/+nWkYHuzMzUCJaZh+v4mK79EenEQk5HnfsLSldJbFp8bT
LnroEyxStiq8KZYy80SsH7t5ZrAb5fOgRvJEUb1dhGlyDlBIZrE/QrtsW4CdGxs8
q2yjpse7aZ9Mge5uqfa5aYmWqMZ6Nj/GHD+CT3+384EoJvan3cwbgjeo3PEneEpA
E4xis1jLrKNiuobYVPDATSAlU5kRZwgqDHca0p0rCUIe+0ws7RYHofWoJ/zIO2LQ
y94+rQqlhczZibHc5pFWOE3CAYvZzJZ+JSxCYmPCljz+KQO9EYyR7huqwD6L35IX
151OS1L33cOittPnNMYKah8hvlX2gERer+LPFGfbQgA4jacd6s61nqFoI2dVs2BA
8wEESXI4rThfk8Z9V+pSDjlES3MU8s4+bq5ZyMcOF05wFTzRF+cpxDZg1h7nAK6y
Z8DgEWZ2CC0RF1RkSSkSEyO/15N72i9hj/AOkeH3Vjf2cujiWF1cP7o3AHt18FR8
AyRwfpW+zCG2Bfe+Q2k78xECAwEAAQ==
-----END PUBLIC KEY-----
```

## 2. 仍需您补充的两项信息

官方申请必须带上商户 **ClientId** 与商户登录名/联系人信息；目前 PingPong 后台登录会话在浏览器中已过期，无法读取 ClientId。请在真实 Chrome 的 PingPong 标签页手动登录后，把以下两项抄到邮件里（不要把密码/验证码发给聊天）：

- `ClientId`：PingPong 商户后台/合同中的客户编号
- 商户登录名（官方目录中的“登录名”，用于后续 `PINGPONG_SFTP_REMOTE_ROOT=<ClientId>/<登录名>`）

## 3. 可直接发送的申请邮件

**收件人：** `acq-tech-mc@pingpongx.com`
**抄送：** `acq-ts@pingpongx.com`
**主题：** 申请开通 PingPong Checkout SFTP 对账服务（[公司全称] / ClientId: [ClientId]）

**正文：**

您好 PingPong 团队：

我们拟为商户 `[公司全称]`（ClientId：`[ClientId]`，商户登录名：`[商户登录名]`，登录邮箱：`[PingPong 登录邮箱]`）开通 PingPong Checkout SFTP 对账服务，用于自动获取官方对账 zip 文件并对账。

申请材料如下：
1. 服务器出网 IP（请加入白名单）：`47.93.122.222`
2. 商户 RSA 公钥：见下方（同一公钥的 OpenSSH 与 PKCS#8 两种格式）
3. 商户 ClientId：`[ClientId]`

我们希望通过 SFTP 获取日/周/月对账文件（周期 CYCLE(D+N)、WEEKLY、MONTHLY，UTC+0），目录规则按官方 `clientId/登录名`、`YYYYMMDD` / `YYYYMMDD-YYYYMMDD` / `YYYYMM`。请先帮忙开通测试环境 `test-ppsftp.pingpongx.com:22222` 验证，测试通过后再开通生产 `ppsftp.pingpongx.com:22222`；并请提供 SFTP 用户名及主机密钥指纹/known_hosts，便于我们固定校验。

（RSA 公钥粘贴处：把上方 OpenSSH 公钥完整粘贴进来；如对方要求 PEM，也一并附上）

麻烦确认是否需要补充其他材料或表格。感谢支持！

顺祝商祺！
`[联系人姓名]`
`[公司全称]`
`[联系电话/邮箱]`

## 4. 获批后在服务器配置（勿把私钥发到聊天或提交到仓库）

```bash
# systemd 环境文件或安全密钥配置
PINGPONG_SFTP_ENVIRONMENT=test        # 验证通过后改 production
PINGPONG_SFTP_USER=<PingPong 提供的 SFTP 用户名>
PINGPONG_SFTP_PRIVATE_KEY_PATH=/etc/guixin/pingpong-sftp/id_rsa
PINGPONG_SFTP_CLIENT_ID=<ClientId>
PINGPONG_SFTP_REMOTE_ROOT=<ClientId>/<登录名>
PINGPONG_SFTP_HOST=test-ppsftp.pingpongx.com
PINGPONG_SFTP_PORT=22222
# 可选但推荐：PingPong 提供主机指纹后写入 known_hosts 并设置
PINGPONG_SFTP_KNOWN_HOSTS=/etc/guixin/pingpong-sftp/known_hosts
```

配置后重启 `guixin-global`；系统在“平台服务总览 / PingPong 对账指南”会显示脱敏 SFTP 状态，商家在「收款与结汇 → PingPong 开放平台凭证 → 拉取官方 SFTP 对账单」填写日期、周期和结汇汇率即可拉取并生成结算单。未配置前系统继续返回 `NOT_IMPLEMENTED` 或 `SFTP_CONFIG_INCOMPLETE`，不会伪造文件或结算单。

## 5. 安全注意

- 私钥只保存在生产机 `/etc/guixin/pingpong-sftp/id_rsa`（600），不要粘贴到邮件、聊天、文档或代码库；只有公钥可外发。
- 不要多人共用同一私钥；如需轮换，重新生成并通知 PingPong 更换公钥。
- 未通过官方测试前不要用生产商户号拉取；系统中账号环境与 SFTP 配置环境不一致会被拒绝。

## 6. 当前真实状态（2026-12-21 真实浏览器复核）

- PingPong 首页显示：企业实名认证 **已完成**；三项首次平台收款步骤仍未完成：**申请一次收款服务**、**添加第一个提现账户**、**收到一笔入账**。余额 `0.00 USD`，近一年无交易。
- 已进入 `店铺管理 → 申请收款账户 → Shopify` 表单，页面显示 `剩余可申请：2`，申请记录为空（`共 0 条`），持有人列表为空（`共 0 条`）。
- 表单当前要求填写：Shopify 店铺名称、`https://____.myshopify.com` 默认域名、自定义域名（可空）、收款账户所在地区/币种/支付服务商、持有人名称（需与平台侧注册主体一致）并完成持有人资料。上述均为真实业务资料，未擅自填值或提交申请。
- 三项步骤完成后才能在 PingPong 获得收款服务 ClientId/商户登录名，再按上文向 `acq-tech-mc@pingpongx.com` 发送 SFTP 申请邮件；生产服务器 sshd 与 `/etc/guixin/pingpong-sftp/id_rsa`（公钥已备好）已就绪，生产 SFTP 环境变量仍未配置。
