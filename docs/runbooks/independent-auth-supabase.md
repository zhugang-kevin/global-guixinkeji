# GLOBAL.GUIXINKEJI.CN 独立账号（Supabase）上线手册

## 目标与边界

- `global.guixinkeji.cn` 的注册、登录、邮箱确认、忘记密码全部在 GLOBAL 站点完成。
- 身份与邮件由 Supabase Auth 负责；使用 Supabase 内置普通邮件发送能力，不接自定义 SMTP。
- 商品、订单、店铺、套餐、授权、内容、复盘等业务数据仍保存在本平台服务器，不写入 Supabase。
- 不使用 `guixinkeji.cn` 的账号、门户票据或密码校验；不再跳转 `guixinkeji.cn` 登录/注册/找回密码。
- 平台不能静默回退到旧登录方式：账号服务未配置或不可用时直接说明未就绪。

## 1. 在 Supabase 后台设置

1. 创建/进入独立项目，只使用 Authentication。
2. Authentication → URL Configuration：
   - Site URL：`https://global.guixinkeji.cn`
   - Redirect URLs：
     - `https://global.guixinkeji.cn/auth-callback.html`
     - `https://global.guixinkeji.cn/reset-password.html`
3. Authentication → Email：
   - 开启邮箱确认（Confirm email）。
   - 使用 Supabase 内置邮件服务，不配置自定义 SMTP。
   - 建议保持默认确认链接模板；如修改模板，确认链接必须回到上述回调地址。
4. **仅限团队内测，不开放公众注册。** [Supabase 默认发信限制](https://supabase.com/docs/guides/auth/auth-smtp)：只向项目所属组织的团队成员发信，有严格频率限制，没有生产投递保证。不要为公众试用而授予 Supabase 团队权限，访客可直接打开 [免登录样品](https://global.guixinkeji.cn/#experience)。
5. 仅对确属 Supabase 团队且获准参与 GLOBAL 内测的成员配置下方名单。本站不会查询 Supabase 管理接口同步团队，也不上传任何商家业务记录。独立项目需开启邮箱确认；注册/重发/找回/登录邮件使用服务端指定的本站回跳地址。不要添加主站为认证回调。

## 2. 服务器环境配置（只在服务器安全配置中填写）

在 `guixin-global` 的 systemd 环境文件中配置，文件权限保持 `600`，不要写入仓库、聊天或截图：

```text
SUPABASE_URL=https://<你的项目地址>
SUPABASE_ANON_KEY=<你的公开客户端密钥>
OPC_AUTH_PROVIDER=supabase
PUBLIC_BASE_URL=https://global.guixinkeji.cn
GLOBAL_TEAM_EMAILS=<获准内测且属于 Supabase 项目团队的完整邮箱，以逗号分隔>
OPC_BOOTSTRAP_ADMIN_EMAIL=<平台负责人要绑定管理员身份的邮箱>
```

说明：

- `SUPABASE_ANON_KEY` 只放服务端环境；前端不直接访问 Supabase。
- `OPC_BOOTSTRAP_ADMIN_EMAIL` 可选，只在需要把某个已验证邮箱设为平台管理员时设置；绑定完成后可移除或更换。
- 名单按完整邮箱、不区分大小写匹配，不允许通配。管理员引导邮箱在配置期间也属于内测名单。移除引导配置时，仍需要邮件的管理员须保留在团队名单中。未配置两者时，注册和邮件入口关闭，既有已绑定账号仍可用 GLOBAL 密码登录。移出名单不代表停用已绑定账号；彻底停用另在后台取消授权。
- GLOBAL 必须使用独立认证项目和业务数据目录；请勿与门户混用。为防旧会话混用，上线后原来没有身份来源标记的会话需重新登录。
- 配置完成后仅在生产发布另行获批、完成备份与回滚核对后重启服务。反代须保留 Host、Set-Cookie 和 HTTPS；禁止在访问日志中保留回调查询字符串。
- 未配置 `SUPABASE_URL` / `SUPABASE_ANON_KEY` 时，GLOBAL 注册/登录/找回会明确返回“账号服务尚未配置”，不会回退到 `guixinkeji.cn`。

## 3. 现有账号迁移

1. 保留现有 `users.json` 中的角色、套餐、授权、到期时间和业务数据。
2. 获邀的旧 GLOBAL 本地账号第一次在 GLOBAL 用**同一个邮箱**完成 Supabase 注册并确认邮箱后，系统自动把 Supabase 身份绑定到原账号，保留原角色/套餐/授权。
3. 旧门户 SSO 档案不参与合并、继承角色或套餐。同邮箱冲突需单独核对，禁止手改绑定。已绑定 GLOBAL 成员使用自己的 Supabase 密码；邮件找回仅限受邀团队。
4. 老账号没有邮箱的，先在平台管理台补齐邮箱，再让用户用该邮箱注册/确认并绑定。
5. 平台负责人必须用预留在本地的管理员邮箱完成注册和确认；验证后再登录管理台。不要把管理员身份自动分配给任意注册用户。
6. 旧门户 SSO 档案不自动合并、不手工修改 JSON 绑定；保留原账号记录、角色/套餐字段和业务数据，旧门户会话与票据继续被拒绝。发布前先核对是否有在线会话；如原商户确需独立访问，由平台负责人核对其身份后另行处理，未确认前不将其邮箱加入团队名单。

## 4. 上线前验收清单

- [ ] 未邀请邮箱不发信、不产生新档案；免登录体验无需任何账号。
- [ ] 获邀团队新邮箱注册后收到 Supabase 确认邮件，页面提示“请打开邮箱点确认链接”，不要求输入 6 位验证码。
- [ ] 未确认邮箱登录被拒绝，提示先确认邮箱。
- [ ] 点击邮件确认链接进入 `/auth-callback.html`，提示邮箱已验证，未开通账号不能直接进入工作台。
- [ ] 平台负责人在管理台为账号设置套餐并开通后，用户可登录，登录后看到正确套餐与用量。
- [ ] 申请邮件链接登录后在**同一浏览器配置**打开最新链接（15 分钟内，以上游剩余时限为准）。链接不创建账号；服务端用一次性授权码和仅本站可用的 HttpOnly Cookie 交换，沿用开通、有效期及二次验证。跨浏览器、失效或重复使用须拒绝，仍可用密码登录。
- [ ] 忘记密码能收到重置邮件，打开 `/reset-password.html` 设置新密码；旧密码失效、旧会话下线。
- [ ] GLOBAL 站点不再出现 `guixinkeji.cn` 的注册/登录/找回入口，也不接受门户票据。
- [ ] `guixinkeji.cn` 账号不能绕过 GLOBAL 独立账号直接登录。
- [ ] 管理台“重置密码”改为发送找回密码邮件，不再生成临时口令。
- [ ] 生产日志中不出现密码、Supabase 密钥、授权码或邮件令牌。邮件接口的 accepted 只代表请求受理，不是成功收件。内测验收以本人收信、点开、完成业务操作为准；不要转发真实链接给测试人员。

## 5. 失败与回退

- Supabase 不可用：页面明确显示账号服务未就绪/暂时连不上，不假装注册或登录成功。
- 不自动回退到旧门户登录，避免两套账号体系混用。
- 如需紧急停用独立认证，由运维显式调整 `OPC_AUTH_PROVIDER` 并评估影响；不要在未确认的情况下切换。
