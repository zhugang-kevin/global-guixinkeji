# 平台接口与契约核对表（本地工作树）

运行 `node tools/audit-platform-surface.js --write` 生成；不联网，模块在隔离临时目录内注册。入口行号均指 server/platform-api.js。
固定入口按 method 和路径字面量识别。表中列出全部固定非 GET、已知改变业务状态的 GET，以及手工识别的动态入口。未包含静态页面、会话续期、访问日志等通用副作用。
“计算/检查”仅为主要用途，可能附带日志；“专用”表示入口未直接调用统一写执行器，并非断言没有校验、没有下游审计或一定有风险。路径与契约匹配也不证明全部字段、权限或回执正确。

## 注册表与实际总线

|模块|声明能力数|有同名总线 handler|未找到同名 handler（可能由 API 直接调用）|声明写域|
|---|---:|---:|---|---|
|redline|3|3|—|redline_log|
|auth|5|0|register, login, authorize, renew, config|users, config|
|settlement|4|4|—|settlements|
|customs|4|4|—|customs|
|logistics|4|4|—|logistics, ratecard|
|listing|6|4|signoff, landing|listings, listing_signoffs, landing_pages|
|stores|5|0|add, update, remove, overview, recommendApps|stores, app_installations|
|backup|2|0|run, status|backups|
|supply|2|2|—|supply|
|downstream|2|2|—|orders|
|rpa|1|0|run|rpa_jobs|
|ai|1|1|—|ai_runs|
|change|2|0|create, trace|changes|
|handoff|4|0|build, list, get, verifyIntegrity|handoff_packs|
|explore|5|0|diagnose, cost, compliance, providers, leads|providers, explore_leads|
|flow|6|0|product, inquiry, quote, impact, acceptance, order|flow_products, flow_inquiries, flow_quotes, flow_acceptances, flow_orders, flow_refs|
|growth|8|0|signals, recipes, publish, events, inquiries, today, mission, distribution|growth_signals, growth_recipes, growth_publish, growth_events, growth_inquiries, growth_mission_plans, growth_mission_daily, content_distributions|

## 汇总

固定入口 224，其中 POST 124；另列动态模板 14。契约 77，其中写契约 77；入口 doWrite 75，直接 exec.write 2，ID、动作及路径均一致 77。
- 未找到匹配入口的写契约：无
- 注册表边界未直接列出该目标：无（需对照实际边界层的内建规则）。
- 统一入口契约不一致：无
- test-*.js 文件 97；npm test 未直接列名：test-setup.js。列名不代表运行结果，详见复验报告。

## 入口清单

|行|方法|路径|入口类型|写契约（方法、路径与 ID）|模块 → 目标|
|---:|---|---|---|---|---|
|730|POST|/api/shopify/compliance[/*]|合规回调|—|—|
|748|POST|/api/shopify/webhook|外部回调|—|—|
|788|GET|/api/shopify/oauth/callback|外部回调|—|—|
|839|GET|/api/auth/captcha|身份专用|—|—|
|843|GET|/api/auth/sso|身份专用|—|—|
|872|POST|/api/auth/register|exec.write|auth.register|auth → users|
|903|POST|/api/auth/login|身份专用|—|—|
|948|POST|/api/auth/mfa/verify|身份专用|—|—|
|959|POST|/api/auth/email/verify|身份专用|—|—|
|966|POST|/api/auth/email/resend|身份专用|—|—|
|980|POST|/api/auth/password-reset/request|身份专用|—|—|
|991|POST|/api/auth/password-reset/confirm|身份专用|—|—|
|998|POST|/api/auth/logout|身份专用|—|—|
|1031|POST|/api/flow/confirm/:ticket|买家一次性确认|—|—|
|1049|POST|/api/landing/inquiry|exec.write|growth.inquiry.landing|growth → growth_inquiries|
|1071|POST|/api/delivery/intake|专用路径|—|—|
|1084|POST|/api/explore/diagnose|计算/检查|—|—|
|1089|POST|/api/explore/preflight|计算/检查|—|—|
|1094|POST|/api/explore/cost|计算/检查|—|—|
|1099|POST|/api/explore/compliance|计算/检查|—|—|
|1108|POST|/api/select/diagnose|计算/检查|—|—|
|1116|POST|/api/auth/free-login|身份专用|—|—|
|1229|POST|/api/system/hashchain/verify|计算/检查|—|—|
|1232|POST|/api/system/hashchain/heal|专用路径|—|—|
|1251|POST|/api/system/boundary|专用路径|—|—|
|1269|POST|/api/system/governance/evaluate|计算/检查|—|—|
|1347|POST|/api/pipeline/run|专用路径|—|—|
|1383|POST|/api/seo/audit|计算/检查|—|—|
|1393|POST|/api/redline/scan|计算/检查|—|—|
|1415|POST|/api/listing/build|计算/检查|—|—|
|1452|POST|/api/listing/review|计算/检查|—|—|
|1520|POST|/api/shopify/delivery|专用路径|—|—|
|1536|POST|/api/shopify/delivery/:id/authorize-real-store|交付专用|—|—|
|1536|POST|/api/shopify/delivery/:id/revoke-real-store|交付专用|—|—|
|1544|POST|/api/shopify/delivery/:id/check|交付专用|—|—|
|1549|POST|/api/shopify/delivery/:id/pages|交付专用|—|—|
|1555|POST|/api/shopify/delivery/:id/navigation|交付专用|—|—|
|1561|POST|/api/shopify/delivery/:id/claim|交付专用|—|—|
|1566|POST|/api/shopify/delivery/:id/theme|交付专用|—|—|
|1571|POST|/api/shopify/delivery/:id/theme-package|交付专用|—|—|
|1576|POST|/api/shopify/delivery/:id/seo-pack|交付专用|—|—|
|1581|POST|/api/shopify/delivery/:id/manual|交付专用|—|—|
|1587|POST|/api/shopify/delivery/:id/update|交付专用|—|—|
|1601|POST|/api/shopify/jobs/pause|专用路径|—|—|
|1608|POST|/api/shopify/jobs/resume|专用路径|—|—|
|1615|POST|/api/shopify/jobs/retry|专用路径|—|—|
|1625|POST|/api/shopify/jobs/check-drift|专用路径|—|—|
|1630|POST|/api/shopify/jobs/replay|专用路径|—|—|
|1636|POST|/api/shopify/reconcile|专用路径|—|—|
|1646|GET|/api/shopify/compliance/requests/:id/export|导出并记状态|—|—|
|1657|POST|/api/shopify/oauth/start|专用路径|—|—|
|1680|POST|/api/shopify/oauth/complete|专用路径|—|—|
|1716|POST|/api/shopify/webhook/register|专用路径|—|—|
|1734|POST|/api/shopify/auto-queue|专用路径|—|—|
|1741|POST|/api/shopify/queue|专用路径|—|—|
|1846|POST|/api/flow/impact|计算/检查|—|—|
|1853|POST|/api/auth/password|doWrite|auth.password|auth → users|
|1863|POST|/api/system/rulepack/select|doWrite|system.rulepack.select|redline → redline_log|
|1872|POST|/api/growth/signals/analyze|doWrite|growth.signals.analyze|growth → growth_signals|
|1875|POST|/api/growth/recipes|doWrite|growth.recipe.create|growth → growth_recipes|
|1878|POST|/api/growth/publish|doWrite|growth.publish|growth → growth_publish|
|1881|POST|/api/growth/events|doWrite|growth.event|growth → growth_events|
|1884|POST|/api/growth/inquiries|doWrite|growth.inquiry.create|growth → growth_inquiries|
|1887|POST|/api/growth/experiments|doWrite|growth.experiment.create|growth → growth_events|
|1890|POST|/api/growth/followups|doWrite|growth.followup.create|growth → growth_inquiries|
|1893|POST|/api/growth/followups/update|doWrite|growth.followup.update|growth → growth_inquiries|
|1896|POST|/api/growth/economics|doWrite|growth.economics.add|growth → growth_events|
|1899|POST|/api/growth/batches|doWrite|growth.batch.create|growth → growth_events|
|1902|POST|/api/growth/batches/accept|doWrite|growth.batch.accept|growth → growth_events|
|1905|POST|/api/growth/inquiries/update|doWrite|growth.inquiry.update|growth → growth_inquiries|
|1908|POST|/api/growth/mission/plan|doWrite|growth.mission.plan|growth → growth_mission_plans|
|1911|POST|/api/growth/mission/approve|doWrite|growth.mission.approve|growth → growth_mission_plans|
|1914|POST|/api/growth/mission/daily|doWrite|growth.mission.daily|growth → growth_mission_daily|
|1919|POST|/api/flow/products|doWrite|flow.product.create|flow → flow_products|
|1926|POST|/api/flow/inquiries|doWrite|flow.inquiry.create|flow → flow_inquiries|
|1933|POST|/api/flow/quotes|doWrite|flow.quote.create|flow → flow_quotes|
|1940|POST|/api/flow/acceptances|doWrite|flow.acceptance.create|flow → flow_acceptances|
|1947|POST|/api/flow/refs|doWrite|flow.refs.add|flow → flow_refs|
|1954|POST|/api/flow/orders|doWrite|flow.order.result|flow → flow_orders|
|1971|POST|/api/admin/mfa/setup|专用路径|—|—|
|1976|POST|/api/admin/mfa/enable|doWrite|auth.mfa.enable|auth → users|
|1983|POST|/api/admin/mfa/disable|doWrite|auth.mfa.disable|auth → users|
|2012|POST|/api/admin/backup/run|doWrite|backup.run|backup → backups|
|2033|POST|/api/admin/user/email|doWrite|auth.email.set|auth → users|
|2041|POST|/api/admin/brand|doWrite|auth.brand.set|auth → config|
|2056|POST|/api/admin/user/reset-password|doWrite|auth.password.adminReset|auth → users|
|2066|POST|/api/admin/users|doWrite|auth.user.create|auth → users|
|2073|POST|/api/admin/authorize|doWrite|auth.authorize|auth → users|
|2083|POST|/api/admin/renew|doWrite|auth.renew|auth → users|
|2093|POST|/api/admin/config|doWrite|auth.config|auth → config|
|2108|POST|/api/handoff/export|doWrite|handoff.export|handoff → handoff_packs|
|2126|POST|/api/explore/lead|doWrite|explore.lead|explore → explore_leads|
|2134|POST|/api/explore/providers/import|doWrite|explore.providers.import|explore → providers|
|2172|POST|/api/stores/add|doWrite|store.add|stores → stores|
|2180|POST|/api/stores/update|doWrite|store.update|stores → stores|
|2187|POST|/api/stores/remove|doWrite|store.remove|stores → stores|
|2199|POST|/api/listing/save|doWrite|listing.save|listing → listings|
|2217|POST|/api/listing/update|doWrite|listing.update|listing → listings|
|2229|POST|/api/listing/remove|doWrite|listing.remove|listing → listings|
|2236|POST|/api/listing/publish|doWrite|listing.publish|listing → listings|
|2279|POST|/api/listing/signoff/submit|doWrite|listing.signoff.submit|listing → listing_signoffs|
|2333|POST|/api/listing/signoff/review|doWrite|listing.signoff.review|listing → listing_signoffs|
|2345|POST|/api/listing/signoff/owner|doWrite|listing.signoff.owner|listing → listing_signoffs|
|2371|POST|/api/listing/delivery/export|专用路径|—|—|
|2494|POST|/api/settlement/add|doWrite|settlement.add|settlement → settlements|
|2501|POST|/api/settlement/update|doWrite|settlement.update|settlement → settlements|
|2507|POST|/api/settlement/remove|doWrite|settlement.remove|settlement → settlements|
|2519|POST|/api/settlement/reconcile|专用路径|—|—|
|2528|POST|/api/settlement/pingpong/import|doWrite|settlement.pingpong.import|settlement → settlements|
|2541|POST|/api/settlement/pingpong/sync|专用路径|—|—|
|2552|POST|/api/customs/add|doWrite|customs.add|customs → customs|
|2559|POST|/api/customs/update|doWrite|customs.update|customs → customs|
|2565|POST|/api/customs/remove|doWrite|customs.remove|customs → customs|
|2571|POST|/api/customs/submit|doWrite|customs.submit|customs → customs|
|2578|POST|/api/customs/release|doWrite|customs.release|customs → customs|
|2609|POST|/api/logistics/quote|计算/检查|—|—|
|2613|POST|/api/logistics/add|doWrite|logistics.add|logistics → logistics|
|2620|POST|/api/logistics/update|doWrite|logistics.update|logistics → logistics|
|2626|POST|/api/logistics/track|doWrite|logistics.track|logistics → logistics|
|2632|POST|/api/logistics/remove|doWrite|logistics.remove|logistics → logistics|
|2654|POST|/api/logistics/ratecard/import|doWrite|logistics.ratecard.import|logistics → ratecard|
|2670|POST|/api/logistics/ratecard|doWrite|logistics.ratecard.set|logistics → ratecard|
|2689|POST|/api/changes|doWrite|change.create|change → changes|
|2746|POST|/api/nodes/supply/add|doWrite|supply.add|supply → supply|
|2753|POST|/api/nodes/order/update|doWrite|order.update|downstream → orders|
|2763|POST|/api/nodes/order|doWrite|order.create|downstream → orders|
|2813|POST|/api/rpa/run|doWrite|rpa.run|rpa → rpa_jobs|
|2828|POST|/api/ai/enhance|doWrite|ai.enhance|ai → ai_runs|
|2871|POST|/api/copy/generate|专用路径|—|—|
|2918|POST|/api/copy/drafts|专用路径|—|—|
|2924|POST|/api/copy/push-draft|专用路径|—|—|
|2951|POST|/api/landing/pages|doWrite|landing.save|listing → landing_pages|
|2954|POST|/api/landing/pages/publish-local|doWrite|landing.publish_local|listing → landing_pages|
|2957|POST|/api/landing/pages/remove|doWrite|landing.remove|listing → landing_pages|
|2960|POST|/api/landing/pages/publish-shopify|doWrite|landing.publish_shopify|listing → landing_pages|
|2970|POST|/api/distribution/create|doWrite|distribution.create|growth → content_distributions|
|2973|POST|/api/distribution/update|doWrite|distribution.update|growth → content_distributions|
|2976|POST|/api/distribution/remove|doWrite|distribution.remove|growth → content_distributions|
|2985|POST|/api/apps/recommendations/status|doWrite|apps.status|stores → app_installations|
|2990|POST|/api/copy/seo-score|计算/检查|—|—|
|3003|POST|/api/logistics/freight/quote|计算/检查|—|—|
