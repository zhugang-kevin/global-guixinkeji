# Agent rules — Global Commerce Platform

## Scope

- 本仓库当前工作范围为 `global.guixinkeji.cn`（规芯科技全球跨境电商平台），聚焦 Shopify 外贸独立站与平台服务。
- 角色：1) 我们是服务商；2) 我们是平台方；3) 使用平台的商家是第三方。不得把第三方商家的品牌、商品数据、价格或承诺混同为平台自有内容。
- `dorjea-theme*`、`shopify-dorjea` 及相关历史目录属于历史资产；仅当任务明确指向 DORJEA 时才应用 DORJEA 专属规则。
- 平台公开方法库（增长系统、模板库、3C V1 规格）与商家经营数据必须明确区分。

## Browser identity

- 当前平台 / CUTETALKERS 相关工作使用 **Google Chrome — CUTETALKERS PROFILE（Profile 10，cutetalkers@gmail.com）**。
- DORJEA 专属工作才使用 Profile 8（dorjea.design@gmail.com），不要混用其他 Chrome Profile。
- 登录、密码、验证码、支付、Passkey 等敏感字段由用户在真实浏览器完成；Agent 不读取、不粘贴、不日志化密钥。

## Security and credentials

- 令牌、Client Secret、密码、Authenticator secret 不得出现在聊天、截图、日志、提交或公开文档。
- 凭证只保存在仓库外/被忽略的环境变量或安全本地文件；生产密钥只通过服务器安全配置注入。
- 不编造费率、认证、评论、销量、平台审核结果或 API 回执；缺数据必须标明缺失。

## Shopify safety

- 未获得明确授权与回滚锚点前，不发布、替换、回滚线上主题。
- 平台不能替商家静默安装第三方 APP；第三方 APP 必须由商家在 Shopify 后台逐个确认。
- 商品事实、图片与价格属于商家；平台只基于已提供事实生成内容，不添加无法核验的声明。
- App Store 提交不等于通过；审核期间被锁定的 Listing/配置不得伪造修改。

## Engineering and verification

- 后端入口：`server/platform-api.js`；数据目录生产为 `/opt/guixin-global/server/data`（本地测试用隔离临时目录）。
- 写操作遵循契约/边界/治理与审计要求；新增接口需要测试、错误话术登记与部署验证。
- 全量回归：`cd server && npm test`。修改后至少运行受影响测试与 `test-endpoint-coverage.js`、`test-eight-fakes.js`、`test-reality-audit.js`、`test-branch-exhaustion.js`、`test-ux-language.js`。
- 部署前确认测试通过、提交推送，并核对生产文件哈希；敏感配置不得回显。
