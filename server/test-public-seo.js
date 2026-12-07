'use strict';

const fs = require('fs');
const path = require('path');

const SITE_ROOT = path.resolve(__dirname, '..', '..', 'www.guixinkeji.cn');
const THEME_ROOT = path.resolve(__dirname, '..', 'dorjea-theme');
const IDENTITY_ROOT = path.resolve(__dirname, '..', '..', '..', 'apps', 'identity');
const IDENTITY_FILES = ['blog-core.js', 'server.js'].map((f) => path.join(IDENTITY_ROOT, f));
const missingIdentity = IDENTITY_FILES.filter((f) => !fs.existsSync(f));
if (missingIdentity.length) {
  console.log('跳过：缺少 apps/identity 前置文件（' +
    missingIdentity.map((f) => path.relative(path.resolve(__dirname, '..', '..', '..'), f)).join('、') +
    '）。本测试需在完整工作区运行，不能只拷贝 global 目录。');
  process.exit(0);
}
const blog = require(IDENTITY_FILES[0]);
const identityServer = fs.readFileSync(IDENTITY_FILES[1], 'utf8');
let pass = 0;
let fail = 0;
function ok(cond, name, detail) {
  if (cond) { pass += 1; console.log('  ✓ ' + name); }
  else { fail += 1; console.log('  ✗ ' + name + (detail === undefined ? '' : '   [' + String(detail).slice(0, 300) + ']')); }
}
function walk(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith('.')) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(full));
    else if (entry.name.endsWith('.html')) out.push(full);
  }
  return out;
}

console.log('=== 公开站 SEO 标签 ===');
const skip = /(blog-admin|login|register|forgot|reset|portal|mfa)/;
function declaresNoindex(html) {
  const re = /<meta\s[^>]*name=["']robots["'][^>]*>/gi;
  let m;
  while ((m = re.exec(html))) {
    const content = /content=["']([^"']*)["']/i.exec(m[0]);
    if (content && /\bnoindex\b/i.test(content[1])) return true;
  }
  return false;
}
ok(
  declaresNoindex('<meta name="robots" content="noindex">')
    && declaresNoindex('<meta content="noindex, nofollow" name="robots">')
    && !declaresNoindex('<meta name="robots" content="index,follow">')
    && !declaresNoindex('<meta name="description" content="noindex">'),
  'noindex 判定本身有效（用坏样本自检）'
);
const scannedFiles = walk(SITE_ROOT).filter((f) => !skip.test(path.basename(f)));
// noindex 页面按定义就不参与搜索，SEO 标签要求只对可索引页面成立
const noindexFiles = scannedFiles.filter((f) => declaresNoindex(fs.readFileSync(f, 'utf8')));
const htmlFiles = scannedFiles.filter((f) => !noindexFiles.includes(f));
const relOf = (f) => path.relative(SITE_ROOT, f).replace(/\\/g, '/');
if (noindexFiles.length) console.log('  · 不计入 SEO 要求（robots noindex）：' + noindexFiles.map(relOf).join('、'));
let tagFail = 0;
for (const file of htmlFiles) {
  const html = fs.readFileSync(file, 'utf8');
  const rel = relOf(file);
  const counts = {
    canonical: (html.match(/rel="canonical"/g) || []).length,
    description: (html.match(/name="description"/g) || []).length,
    og: (html.match(/property="og:title"/g) || []).length,
    twitter: (html.match(/name="twitter:card"/g) || []).length,
    jsonld: (html.match(/application\/ld\+json/g) || []).length
  };
  let jsonOk = true;
  const re = /<script[^>]+application\/ld\+json[^>]*>([\s\S]*?)<\/script>/g;
  let m;
  while ((m = re.exec(html))) {
    try { JSON.parse(m[1]); } catch (e) { jsonOk = false; }
  }
  const good = counts.canonical === 1 && counts.description === 1 && counts.og === 1 && counts.twitter === 1 && counts.jsonld === 1 && jsonOk;
  if (!good) { tagFail += 1; console.log('  ✗ ' + rel + ' ' + JSON.stringify(counts)); }
}
ok(htmlFiles.length >= 35, '扫描到 35+ 个公开页面', htmlFiles.length);
ok(tagFail === 0, '每个公开页面都有唯一 canonical/description/OG/Twitter 和有效 JSON-LD', tagFail);
const pricing = ['pricing-independent-site.html', 'pricing-crossborder.html', 'pricing-image.html', 'pricing-miniprogram-game.html', 'pricing-miniprogram-mall.html'];
ok(pricing.every((f) => fs.readFileSync(path.join(SITE_ROOT, f), 'utf8').includes('"@type":"FAQPage"')), '5 个定价页都输出 FAQPage');

console.log('=== 博客内容中心 ===');
const posts = [
  { id: '1', handle: 'seo-content', title: '外贸独立站内容结构', excerpt: '先做结构。', content: '## 结构\n\n内容。\n\n### 页面\n\n- 首页', category: '独立站', tags: ['SEO', 'GEO'], writerName: '规芯科技', publishDate: '2026-11-24', updatedAt: '2026-11-25', status: 'published' },
  { id: '2', handle: 'aeo-answer', title: 'AEO 答案结构', excerpt: '直接回答。', content: '## 答案\n\n内容。', category: 'AI 搜索', tags: ['AEO', 'AIEO'], writerName: '规芯科技', publishDate: '2026-11-23', status: 'published' }
];
const indexHtml = blog.indexPage(posts, { query: '内容' });
const postHtml = blog.postPage(posts[0], posts);
ok(indexHtml.includes('"@type":"ItemList"') && indexHtml.includes('"@type":"Blog"'), '博客首页输出 Blog + ItemList');
ok(indexHtml.includes('blog-search') && indexHtml.includes('/blog?tag=SEO'), '博客首页有搜索与标签入口');
ok(postHtml.includes('"@type":"BlogPosting"') && postHtml.includes('"@type":"BreadcrumbList"'), '文章输出 BlogPosting + BreadcrumbList');
ok(postHtml.includes('article-toc') && postHtml.includes('本文要点') && postHtml.includes('继续阅读'), '文章有目录、要点和相关阅读');
ok(postHtml.includes('article-share') && postHtml.includes('article-nav'), '文章有分享与上下篇');
ok(postHtml.includes('<article class="post-card">') && !postHtml.includes('<a class="post-card"'), '文章卡片不再嵌套整卡链接');
ok(blog.rssXml(posts).includes('<item>') && blog.rssXml(posts).includes('/blog/seo-content'), 'RSS 输出文章');
ok(blog.llmsTxt(posts).includes('## 博客') && blog.llmsTxt(posts).includes('/blog/seo-content'), 'llms.txt 输出博客');
ok(blog.aiJson(posts).posts.length === 2 && blog.sitemapXml(posts).includes('/blog/seo-content'), 'ai.json 与 sitemap 输出文章');

console.log('=== 路由与主题 ===');
for (const route of ['/blog/rss.xml', '/llms.txt', '/ai.txt', '/ai.json', '/sitemap.xml', '/robots.txt']) {
  ok(identityServer.includes(route), 'identity 路由存在 ' + route);
}
ok(identityServer.includes('GPTBot') && identityServer.includes('PerplexityBot'), 'robots 包含 AI 爬虫规则');
ok(fs.existsSync(path.join(THEME_ROOT, 'templates', 'robots.txt.liquid')), 'Shopify 主题包含 robots.txt.liquid');
for (const snippet of ['structured-data-article.liquid', 'structured-data-collection.liquid', 'structured-data-page.liquid']) {
  ok(fs.existsSync(path.join(THEME_ROOT, 'snippets', snippet)), '主题 snippet 存在 ' + snippet);
}
ok(fs.readFileSync(path.join(THEME_ROOT, 'sections', 'main-article.liquid'), 'utf8').includes("structured-data-article"), '文章模板引用 BlogPosting');
ok(fs.readFileSync(path.join(THEME_ROOT, 'sections', 'main-collection.liquid'), 'utf8').includes("structured-data-collection"), '集合模板引用 CollectionPage');
ok(fs.readFileSync(path.join(THEME_ROOT, 'sections', 'main-page.liquid'), 'utf8').includes("structured-data-page"), '页面模板引用 WebPage');

console.log('\n公开站 SEO/博客/主题回归：通过 ' + pass + ' / 失败 ' + fail);
if (fail) process.exitCode = 1;
