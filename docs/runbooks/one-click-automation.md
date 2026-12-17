# 商家一站式自动化能力说明（2026-12-17）

> 本文件说明商家登录 `global.guixinkeji.cn` 后各自动化入口的真实能力与边界；不能由平台单方面完成的环节明确标注。

## 1. 安装与连接 Shopify

- 入口：我的店铺 → Shopify 一键连接。
- 流程：输入 `xxx.myshopify.com` → 跳转 Shopify 官方 OAuth 授权 → 回调自动校验签名 → 保存加密凭证到门户金库 → 绑定店铺/Online Store 渠道/库存地点 → 自动注册 11 个业务 Webhook → 合规 Webhook 由 App 配置接管。
- 限制：**Shopify 不允许平台替商家静默安装第三方 APP**。推荐清单（我的店铺 → 推荐 Shopify APP 安装清单）记录商家在 Shopify 后台逐个确认后的安装状态，不伪造自动安装。
- 前提：公共 App「Guixin Connector」通过 Shopify App Store 审核前，外部商家只能通过审核链接安装；审核通过后公开安装。

## 2. 上传产品到 Shopify（SEO / Metafields / Schema）

- 入口：我的商品 → 上传 Shopify（或原图建品双签后自动入队）。
- 已实现：
  - handle 可自动由标题/SKU 生成（用户填写优先）；
  - 标题、正文 HTML、标签、商品类型、变体、SKU、价格、图片/Alt、库存、目标渠道；
  - **SEO 标题 / SEO 描述**：支持列表字段或商家输入，缺省自动从标题/描述生成并随 `productSet.seo` 提交（最长 70/200 字符）；
  - **c3_specs Metafields**：从商品事实里的 `c3_specs`/`attributes` 经 `product-intelligence.js` 校验后，用 `metafieldsSet` 写入并回读确认（类型/取值不合法拒绝上传）；
  - 商品结构化数据预览：`GET /api/seo/product-schema?listingId=...` 生成不含虚假评分/评论的 Product JSON-LD；3C 主题骨架内也输出 Product JSON-LD；
  - 回读校验标题/handle/变体/图片/metafields；双签与红线/SEO 门禁保持不变。
- 边界：Shopify 商品页最终 JSON-LD 仍由商家当前主题输出，平台不能保证任意第三方主题的 schema；建议使用平台 3C 主题或核对主题结构化数据。

## 3. 商家自助落地页

- 入口：落地页（导航）。
- 流程：选行业模板 → 填品牌名/主副标题/主图/按钮/FAQ/搜索标题与描述 → 保存 → “发布到平台域名” 生成 `/l/短名`（SSR，含 canonical/OG/FAQPage JSON-LD） → “发布到 Shopify 页面” 通过店铺凭证创建/更新 Shopify Page（含 SEO title/description，可选发布或草稿）。
- 限制：模板示例品牌/示例产品图会被替换，不冒充商家产品；商家必须填写真实事实；第三方 Shopify 主题外观仍由主题决定；AIEO/GEO 需要真实内容与外部传播，不保证 AI 引用。

## 4. 博客与内容生产

- 入口：内容工场 / 博客。
- 已实现：商品/文章/集合字段生成与润色、红线约束、发布前结构检查（SEO/AEO/GEO/AI 可读性/图片/转化）、内容评分接口 `POST /api/copy/seo-score`。
- 推送 Shopify 草稿：
  - 商品草稿写入 SEO title/description；
  - 文章草稿创建后尝试用 `metafieldsSet` 写入 `global.title_tag`/`global.description_tag`，失败会明确 warning，不谎称已写；不自动发布。

## 5. 内容分发中心

- 入口：内容分发（导航）。
- 功能：输入文章/商品标题、原文链接、摘要、要点、活动名、渠道与计划时间 → 生成 LinkedIn / X / Facebook / Pinterest / Reddit / Email / 短视频脚本版本 + UTM 来源链接 → 可复制文案并回填外部发布链接。
- 边界：系统不自动登录第三方社交账号或代发；Reddit/邮件等必须遵守社区规则、同意与退订要求。

## 6. 错误与支持

- 新增错误码均已登记客服话术（`support-core.js`）；自动化失败会明确提示原因与重试/人工处理路径。
