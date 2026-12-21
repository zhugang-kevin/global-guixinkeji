'use strict';
const fs = require('fs');
const path = require('path');
const legal = require('./legal-pages');
const discovery = require('./public-discovery');
let pass = 0, fail = 0;
function ok(c, name, extra) { if (c) { pass++; console.log('  ✓ ' + name); } else { fail++; console.log('  ✗ ' + name + (extra !== undefined ? ' :: ' + JSON.stringify(extra).slice(0, 260) : '')); } }
function nodesOf(html) {
  const out = [];
  for (const m of String(html).matchAll(/<script[^>]+application\/ld\+json[^>]*>([\s\S]*?)<\/script>/g)) {
    const obj = JSON.parse(m[1]);
    for (const n of (obj['@graph'] || [obj])) out.push(n);
  }
  return out;
}
console.log('\n== Shopify 商家主体、App 范围与审核边界 ==\n');
const oldSupport = process.env.APP_SUPPORT_EMAIL, oldSupport2 = process.env.SUPPORT_EMAIL;
delete process.env.APP_SUPPORT_EMAIL;
delete process.env.SUPPORT_EMAIL;

const zhName = '江西规芯智能科技有限公司';
const enName = 'Jiangxi Guixin Intelligent Technology Co., Ltd.';
const email = 'zhugang.kevin@gmail.com';
const addressBits = ['Room 106, Management Building', 'Guangxin District', '江西省上饶市广信区三江西大道山茶湾公园管理用房106室'];
const pages = { privacy: legal.privacy(), terms: legal.terms(), support: legal.support() };
for (const [name, html] of Object.entries(pages)) {
  ok(html.includes(zhName) && html.includes(enName), name + ' 页面使用营业执照主体名称（中英文）');
  ok(addressBits.every(x => html.includes(x)), name + ' 页面使用执照注册地址');
  ok(html.includes(email) && !html.includes('cutetalkers@gmail.com'), name + ' 页面使用新支持邮箱并移除旧 Gmail');
  ok(!/Jiangxi Guixin AI Technology Limited Company|Xinzhou District/i.test(html), name + ' 页面不再残留旧英文主体/信州区地址');
}
const org = nodesOf(pages.privacy).find(n => n['@type'] === 'Organization') || {};
ok(org.legalName === zhName && org.name.includes(zhName) && org.name.includes(enName), 'Privacy Organization 的 legalName 与名称匹配执照', { name: org.name, legalName: org.legalName });
ok(org.address && org.address.streetAddress && org.address.streetAddress.includes('Guangxin District') && org.address.addressLocality === 'Shangrao', 'Organization 注册地址到街道级且属于广信区', org.address);
ok(org.email === email && org.contactPoint && org.contactPoint.email === email, 'Organization 与联系点使用新支持邮箱', { email: org.email, cp: org.contactPoint });
ok(Array.isArray(org.alternateName) && org.alternateName.includes('上饶规芯科技') && org.alternateName.includes(enName) && org.alternateName.includes('Guixin Technology'), 'Organization 保留已核实中英文别名');
ok(Array.isArray(org.sameAs) && org.sameAs.includes('https://guixinkeji.cn') && Array.isArray(org.knowsAbout) && org.knowsAbout.length >= 5, 'Organization 保留官方域名与业务主题');
ok(legal.EMAIL === email && legal.COMPANY.includes(zhName) && legal.ADDRESS.includes('Guangxin District'), '法律页导出常量与页面主体一致');

const ai = JSON.parse(discovery.aiJson());
const llms = discovery.llms();
const aiTxt = discovery.aiTxt();
ok(ai.operatorLegalName.includes(zhName) && ai.operatorLegalName.includes(enName) && ai.operatorLegalNameZh === zhName && ai.operatorLegalNameEn === enName, 'ai.json 记录执照中文主体与规范英文名');
ok(ai.supportEmail === email && llms.includes(zhName) && llms.includes(email) && aiTxt.includes(zhName) && aiTxt.includes(email), 'ai.json/llms.txt/ai.txt 的主体与支持邮箱一致');
ok(!/Jiangxi Guixin AI Technology Limited Company|cutetalkers@gmail.com/i.test(discovery.aiJson() + llms + aiTxt), '发现文件不含旧主体或旧邮箱');

const contract = JSON.parse(fs.readFileSync(path.resolve(__dirname, '..', 'docs', 'audit', 'ai-discoverability-contract.json'), 'utf8'));
const po = contract.entityRequirements.platformOrganization;
ok(po.legalNameZh === zhName && po.legalNameEn === enName && po.supportEmail === email && /Guangxin District/.test(po.registeredAddress || ''), 'AI 可发现性契约同步执照主体、注册地址与邮箱', po);

const embedded = fs.readFileSync(path.resolve(__dirname, '..', 'app', 'js', 'embedded.js'), 'utf8');
const embeddedForbidden = /payments?\s*&\s*fx|logistics\s*&\s*export|platform workbench|themeLibrary|chinaSellerToolkit|9610|pingpong|收款与结汇|物流与出口报关|开放平台|平台工作台|打开平台工作台|独立站建店交付/i;
const embeddedHits = embedded.match(embeddedForbidden) || [];
ok(embeddedHits.length === 0, '嵌入 App Home 不再出现 GLOBAL 平台专属物流/报关/收款/服务推广内容', embeddedHits.slice(0, 8));
ok(!embedded.includes('href="https://global.guixinkeji.cn/"'), '嵌入 App Home 不再外链 GLOBAL 平台工作台');
ok(!/guarantee(?:d)?\s+(?:ranking|sales|revenue|orders)|保证.{0,6}(?:排名|收益|销量)|包上首页/i.test(embedded), '嵌入 App Home 不作收益/排名保证承诺');
ok(embedded.includes('Send unpublished draft') && embedded.includes('Product draft') && embedded.includes('App Bridge'), '嵌入 App Home 保留 Listing 所列核心草稿与 App Bridge 功能');

const reviewKit = fs.readFileSync(path.resolve(__dirname, '..', 'docs', 'shopify-review', 'README.md'), 'utf8');
const start = reviewKit.indexOf('**App name:**');
const end = reviewKit.indexOf('## Images and alt text');
const listing = start >= 0 && end > start ? reviewKit.slice(start, end) : '';
const listingForbidden = /logistics|customs|9610|pingpong|settlement|revenue|earnings|profit|ranking|guarantee|payments?|payout|物流|报关|收款|结汇|收益|排名|保证/i;
const listingHits = listing.match(listingForbidden) || [];
ok(listing.length > 200 && listingHits.length === 0, 'App Store 建议 Listing 文案不宣传 GLOBAL 专属物流/报关/收款或收益/排名承诺', listingHits.slice(0, 8));
ok(listing.includes('Guixin Connector') && listing.includes('unpublished') && listing.includes('search title'), 'App Store Listing 文案聚焦真实草稿与搜索预览功能');
const pcdDoc = fs.readFileSync(path.resolve(__dirname, '..', 'docs', 'security', 'protected-customer-data-controls.md'), 'utf8');
ok(pcdDoc.includes(zhName) && pcdDoc.includes(email) && /最终批准仍为外部待办/.test(pcdDoc) && /部分同步/.test(pcdDoc), 'PCD 文档写明数据控制者、新邮箱、外部批准边界与部分同步口径');

if (oldSupport === undefined) delete process.env.APP_SUPPORT_EMAIL; else process.env.APP_SUPPORT_EMAIL = oldSupport;
if (oldSupport2 === undefined) delete process.env.SUPPORT_EMAIL; else process.env.SUPPORT_EMAIL = oldSupport2;
console.log('\n======== 结果：PASS ' + pass + ' / FAIL ' + fail + ' ========');
process.exit(fail ? 1 : 0);
