# CUTETALKERS 公开上线检查表（2026-12-17 实测）

> 店铺：`1veziq-va.myshopify.com`；官网模板：`/site/cutetalkers`。以下为实测状态；标“外部阻塞”的项不能由平台代码单方面完成。

## 1. 当前已核实状态

- 前台首页：`https://1veziq-va.myshopify.com/` 2026-12-17 实测 302 → `/password`；2026-12-21 再次实测店铺与 `/policies/*`、`/pages/*` 均返回 HTTP 402（商店不可用/账单状态需商家处理），**仍未公开**。主体与别名核验见 `docs/runbooks/cutetalkers-identity-verification.md`。
- 自定义域名：`https://cutetalkers.com/` DNS 无法解析（`Could not resolve host`），**未生效**。
- Shopify 后台提示：`Trial ends in 1 day · Subscribe for ¥8`，**商店仍处于试用/不可用状态，需商户本人完成订阅/付款**（支付信息由用户处理）。
- 平台官网示例 `/site/cutetalkers` 可访问，产品卡与商品链接指向 Shopify 店铺；官网模板与 Shopify 店铺是两套独立资产，不互相替代。

## 2. 上线前必须完成（商户侧/需外部操作）

1. **订阅与账单**：商户本人完成 Shopify 套餐订阅，避免试用到期冻结。
2. **域名**：购买/接入正式域名 → Shopify 后台连接域名 → DNS/A 记录/SSL 生效 → 检查 `https://<domain>/` 与 `www` 重定向。
3. **关闭密码页**：Online Store → Preferences → Password protection 关闭（或设置公开日期），并确认 robots/sitemap 可抓取。
4. **支付**：Shopify Payments 或商户选定的支付网关完成 KYC/银行/费率配置；下测试单并退款验证。
5. **税费**：按目标市场（US 各州 nexus / EU VAT/OSS）由商户与税代确认，配置 Shopify Tax。
6. **物流**：设置发货地、运费模板、承运商、时效、退货地址；测试结账运费计算。
7. **通知与客服**：订单确认/发货/退款邮件模板、客服邮箱/工作时间、退换货与保修政策。
8. **分析**：GA4、Google Search Console、Merchant Center、Meta/TikTok 像素（如使用）与同意管理；验证转化事件。
9. **搜索/结构化数据**：提交 sitemap；检查 Product/Offer/FAQ/Organization 结构化数据与政策页。
10. **种子/测试订单**：完成一笔测试支付与退款；确认 Webhook/订单同步/邮件正常。

## 3. 平台侧已就绪

- 官网模板与 50 张产品图已部署/入库（`app/uploads/cutetalkers/...`）。
- Shopify 公共应用 Guixin Connector 审核已提交；OAuth 绑定、自动 Webhook 注册、合规 Webhook/清理、加密存储均已部署。
- 平台公开页面：robots/sitemap/llms、增长系统、模板库、法律/支持页均 200。

## 4. 上线门禁

只有第 2 节全部完成并复核后，才执行：
- 备份当前主题 → 导入/确认正式主题 → 关闭密码保护 → 端到端测试下单 → 监控 24 小时。
- 任何支付/税费/物流未确认前不得对外投放广告或宣布上线。
