'use strict';
const assert = require('assert');
const growth = require('./growth-system');
let pass = 0, fail = 0;
const ok = (c, n, d) => {
  if (c) { pass++; console.log('  ✓ ' + n); }
  else { fail++; console.log('  ✗ ' + n + (d !== undefined ? ' [' + JSON.stringify(d).slice(0, 220) + ']' : '')); }
};
const html = growth.render();
console.log('\n== 全球电商增长系统公开蓝图 ==\n');
ok(growth.MODEL.centers.length === 6, '六大增长中心数据完整');
ok(html.includes('全球电商增长系统') && html.includes('六个相互连接的增长中心'), '页面覆盖核心定位与六大中心');
ok(html.includes('Shopify 是交易中心，APP 是专业工具，自主开发的 AI 自动化系统负责把所有工具连接起来'), '保留核心增长原则');
ok(html.includes('Shopify Search &amp; Discovery'), '包含第一阶段 APP 清单');
ok(html.includes('Klaviyo') && html.includes('Judge.me') && html.includes('Shopify Flow'), '包含客户运营与自动化候选');
ok(html.includes('Global Product Knowledge Hub') && html.includes('购买指南') && html.includes('产品比较'), '包含内容知识中心与内容类型');
ok(html.includes('工作流 A') && html.includes('工作流 D'), '包含四类自动化工作流');
ok(html.includes('Global Growth Dashboard') || html.includes('12 个核心指标'), '包含增长数据面板');
ok(html.includes('Add-to-Cart Rate') && html.includes('ROAS') && html.includes('Customer Lifetime Value'), '包含核心指标');
ok(html.includes('第 1–15 天') && html.includes('第 76–90 天'), '包含 90 天建设计划');
ok(html.includes('3C / 电子与智能设备配件') && html.includes('兼容性引擎'), '包含 3C 品类落地重点');
ok(html.includes('不构成对流量、排名、销量或平台审核结果的保证'), '保留风险与效果声明');
ok(html.includes('application/ld+json') && html.includes('FAQPage'), '包含 WebPage 与 FAQPage 结构化数据');
ok(html.includes('href="/lp"') && html.includes('href="/intake.html"') && html.includes('href="/"'), '包含平台内链');
ok(html.includes('30 天收入冲刺') && html.includes('gs_orders') && html.includes('收入 / 流量情景计算器'), '包含 30 天收入情景计算器');
ok(html.includes('投放前贡献') && html.includes('投放后贡献') && html.includes('Test</strong>') && html.includes('Protect'), '包含单位经济学与预算护栏');
ok(html.includes('启动前 7 天：商业作战室') && html.includes('30 天销售执行节奏') && html.includes('Day-7 上线审批清单'), '包含 7 天准备、30 天节奏与上线门槛');
ok(html.includes('六类获客引擎的初始预算组合') && html.includes('付费搜索与 Shopping') && html.includes('SEO 与 AI 发现'), '包含六类获客预算组合');
ok(html.includes('广告钩子') && html.includes('竞品情报评分卡') && html.includes('SEO / GEO / AEO / AIEO 验收测试'), '包含创意钩子、竞品评分与搜索验收');
ok(!/Shopfiy/.test(html), '无拼写错误');
console.log('\n======== 结果：PASS ' + pass + ' / FAIL ' + fail + ' ========');
process.exit(fail ? 1 : 0);
