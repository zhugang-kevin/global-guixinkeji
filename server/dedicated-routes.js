'use strict';
// 未走 doWrite/exec.write 的固定 POST 入口必须在此逐条登记分类、原因与守护测试，
// 防止“专用路径”成为未审计的黑箱；tools/audit-platform-surface.js 强制检查完整性。
module.exports = {
  '/api/delivery/intake': {
    category: 'public-intake', auth: 'public-with-consent',
    reason: '未登录需求入口：蜜罐/同意/限流后由交付模块创建待认领项目，不读取现有租户数据',
    tests: ['test-shopify-delivery.js', 'test-platform-evidence.js']
  },
  '/api/system/hashchain/heal': {
    category: 'platform-maintenance', auth: 'superadmin',
    reason: '平台运维修复哈希链，仅平台负责人可执行，返回修复摘要；不改业务资料',
    tests: ['test-security.js']
  },
  '/api/system/boundary': {
    category: 'platform-maintenance', auth: 'session',
    reason: '模块边界能力查询，只读计算；不构成业务写入',
    tests: ['test-middlewares.js', 'test-ecosystem.js']
  },
  '/api/pipeline/run': {
    category: 'orchestration', auth: 'paid-session-nonviewer',
    reason: '统一管道运行器：内部逐步走模块边界/契约/治理/审计，专用返回逐步执行证据',
    tests: ['test-integrations.js', 'test-platform-evidence.js']
  },
  '/api/shopify/delivery': {
    category: 'delivery-state', auth: 'paid-session-nonviewer',
    reason: '交付项目状态机：配额、归属、查重、真实店铺授权门禁由交付模块与接口共同校验',
    tests: ['test-shopify-delivery.js', 'test-platform-evidence.js']
  },
  '/api/shopify/jobs/pause': {
    category: 'job-control', auth: 'paid-session-nonviewer',
    reason: '任务队列状态控制：任务归属校验 + 文件锁写回，防止在途任务被并发覆盖',
    tests: ['test-shopify-jobs.js']
  },
  '/api/shopify/jobs/resume': {
    category: 'job-control', auth: 'paid-session-nonviewer',
    reason: '恢复任务队列控制：按账号归属与文件锁修改任务状态',
    tests: ['test-shopify-jobs.js']
  },
  '/api/shopify/jobs/retry': {
    category: 'job-control', auth: 'paid-session-nonviewer',
    reason: '失败任务重试：仅允许可重试状态，重置尝试计数并重新排队',
    tests: ['test-shopify-jobs.js']
  },
  '/api/shopify/jobs/check-drift': {
    category: 'shopify-sync', auth: 'paid-session-nonviewer',
    reason: '读取 Shopify 远端商品状态核对漂移，结果按任务版本合并回写，不直接发布商品',
    tests: ['test-shopify-jobs.js', 'test-shopify-upload.js']
  },
  '/api/shopify/jobs/replay': {
    category: 'shopify-sync', auth: 'paid-session-nonviewer',
    reason: '重放失败 Webhook/任务，内部校验范围与归属并保留幂等标记',
    tests: ['test-shopify-reconcile.js']
  },
  '/api/shopify/reconcile': {
    category: 'shopify-sync', auth: 'paid-session-nonviewer',
    reason: 'Shopify 对账修复操作：显式范围、试运行不写业务、真实调用由 Shopify 模块处理',
    tests: ['test-shopify-reconcile.js']
  },
  '/api/shopify/app/session': {
    category: 'shopify-embedded-auth', auth: 'public-app-id-token',
    reason: '校验 App Bridge ID token（HS256/clients secret/claims），token exchange 换取短期离线令牌，加密保存并自动绑定当前店铺与合成租户会话；不读取已有 GLOBAL 账号权限',
    tests: ['test-shopify-embedded-billing.js']
  },
  '/api/shopify/app/billing/subscribe': {
    category: 'shopify-billing', auth: 'shopify-embedded-session',
    reason: '仅允许 Shopify App Home 会话获取本店铺的 Shopify App Pricing 托管套餐选择页链接（$5 USD/月、30 天试用，不在代码内创建账单）',
    tests: ['test-shopify-embedded-billing.js']
  },
  '/api/shopify/app/likes': {
    category: 'shopify-home-state', auth: 'shopify-embedded-session',
    reason: '仅允许已订阅的 Shopify App Home 会话为本店铺商品切换本地喜欢收藏；只保存商品数字 ID，不写 Shopify、不记录客户个人资料，卸载与店铺删除时清理',
    tests: ['test-shopify-embedded-billing.js', 'test-shopify-home-journey.js']
  },
  '/api/shopify/oauth/start': {
    category: 'external-oauth', auth: 'paid-session-nonviewer',
    reason: '兼容旧调用，只返回 Shopify 官方入口，不使用手填店铺域名发起授权，也不接受自动发布参数',
    tests: ['test-shopify-oauth.js', 'test-endpoint-coverage.js', 'test-platform-evidence.js']
  },
  '/api/shopify/oauth/complete': {
    category: 'external-oauth', auth: 'paid-session-nonviewer',
    reason: '完成待绑定加密安装票据，校验票据有效期、归属与金库凭证后绑定店铺',
    tests: ['test-shopify-pending-install.js', 'test-shopify-oauth.js']
  },
  '/api/shopify/webhook/register': {
    category: 'external-sync', auth: 'paid-session-nonviewer',
    reason: '向 Shopify 注册平台固定回调地址并回读订阅，校验地址/主题/编号，不接受客户端任意地址',
    tests: ['test-shopify-webhook.js', 'test-platform-evidence.js']
  },
  '/api/shopify/auto-queue': {
    category: 'shopify-sync', auth: 'paid-session-nonviewer',
    reason: '自动入队商品上传任务：受配额、履约签收、任务去重和锁控制',
    tests: ['test-shopify-auto.js', 'test-shopify-jobs.js']
  },
  '/api/shopify/queue': {
    category: 'shopify-sync', auth: 'paid-session-nonviewer',
    reason: '商品上传队列：先校验商品归属、双签与店铺授权，再创建任务，不直接发布',
    tests: ['test-shopify-jobs.js', 'test-platform-evidence.js']
  },
  '/api/admin/mfa/setup': {
    category: 'identity-mfa', auth: 'superadmin',
    reason: '管理员二次验证绑定初始化：只生成待绑定一次性密钥，不返回或记录已有凭证',
    tests: ['test-security.js']
  },
  '/api/listing/delivery/export': {
    category: 'export-audit', auth: 'paid-session-or-superadmin',
    reason: '导出交付清单/质检单：按双签状态生成版本标签并记录导出审计；本质为读+审计事件',
    tests: ['test-signoff.js', 'test-platform-evidence.js']
  },
  '/api/settlement/reconcile': {
    category: 'finance-compute', auth: 'paid-session',
    reason: '回款对账计算：只读汇总期望与实收差额，不修改结算单',
    tests: ['test-middlewares.js', 'test-store.js']
  },
  '/api/settlement/pingpong/sync': {
    category: 'finance-external', auth: 'paid-session',
    reason: 'PingPong 外部对账单同步：缺少凭证明确降级，不伪造回款；写回走结算模块校验',
    tests: ['test-integrations.js', 'test-platform-evidence.js']
  },
  '/api/settlement/pingpong/verify': {
    category: 'finance-external', auth: 'paid-session',
    reason: '按 PingPong 开放平台公开 token 接口验证当前商家自己的 appId/appSecret；只返回验证状态，不返回/不落盘 token',
    tests: ['test-pingpong-api.js']
  },
  '/api/settlement/pingpong/instore/notify': {
    category: 'finance-webhook', auth: 'public-signature',
    reason: 'PingPong 终端收单异步通知：无登录会话，只按对应商家自己的 accId/clientId 找到加密密钥并验证全报文签名后更新本地交易状态，成功返回 HTTP 200 JSON（非 FAIL）',
    tests: ['test-pingpong-instore.js']
  },
  '/api/logistics/yunexpress/verify': {
    category: 'logistics-external', auth: 'paid-session',
    reason: '平台负责人验证平台级云途开放平台 appId/appSecret/sourceKey；只返回验证状态，不返回或落盘访问令牌',
    tests: ['test-yunexpress.js']
  },
  '/api/logistics/yunexpress/products': {
    category: 'logistics-external', auth: 'paid-session',
    reason: '只读查询云途官方物流产品列表，使用平台级加密配置签名请求，全部入驻商家共享，不写业务数据',
    tests: ['test-yunexpress.js']
  },
  '/api/logistics/yunexpress/price': {
    category: 'logistics-external', auth: 'paid-session',
    reason: '只读调用云途官方运费试算，使用平台级加密配置，金额与币种以官方返回为准，不写业务数据或估算汇率',
    tests: ['test-yunexpress.js']
  },
  '/api/logistics/yunexpress/order-info': {
    category: 'logistics-external', auth: 'paid-session',
    reason: '只读查询云途官方运单详情，使用平台级加密配置并按当前商家只读同步本地匹配运单',
    tests: ['test-yunexpress.js']
  },
  '/api/logistics/yunexpress/label': {
    category: 'logistics-external', auth: 'paid-session',
    reason: '只读获取云途官方面单地址或字符流，使用平台级加密配置，不落盘面单文件，不修改业务订单',
    tests: ['test-yunexpress.js']
  },
  '/api/logistics/yunexpress/subscription/order': {
    category: 'logistics-external', auth: 'paid-session',
    reason: '只读查询云途官方按运单号轨迹订阅关系（不是轨迹明细），不写业务数据',
    tests: ['test-yunexpress.js']
  },
  '/api/logistics/yunexpress/subscription/shipping': {
    category: 'logistics-external', auth: 'paid-session',
    reason: '只读查询云途官方按物流产品轨迹订阅关系（不是轨迹明细），不写业务数据',
    tests: ['test-yunexpress.js']
  },
  '/api/copy/generate': {
    category: 'content-generation', auth: 'paid-session-nonviewer',
    reason: '内容候选稿生成：不写店铺；模型调用走 BYOK/规则降级并记录用量与审计',
    tests: ['test-copy-engine.js', 'test-ai-adapters.js']
  },
  '/api/copy/drafts': {
    category: 'content-drafts', auth: 'paid-session-nonviewer',
    reason: '草稿箱保存候选文本：按 owner 隔离、长度限制、不发布到外部系统',
    tests: ['test-copy-drafts.js']
  },
  '/api/copy/push-draft': {
    category: 'shopify-sync', auth: 'paid-session-nonviewer',
    reason: '把候选稿推送为 Shopify 草稿/页面并逐字段回读；不冒充正式发布，失败不报成功',
    tests: ['test-shopify-blog.js', 'test-platform-evidence.js']
  }
};
