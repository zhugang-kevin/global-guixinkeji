#!/usr/bin/env node
'use strict';
/* DORJEA 博客草稿生成器。
   输入：docs/dorjea-blog-topics.json 里登记的选题（策展内容，非模型现编）。
   流程：生成 → 硬门禁（英文-only、禁用宣称、必须免责声明与内部链接、词数/结构）→
         默认只写本地草稿文件 docs/dorjea-blog-drafts/；
         --create-hidden <handle> 才通过 Admin API 建"隐藏"文章（isPublished=false）。
   永不发布：--publish/--visible/--live 等旗标直接拒绝。 */

const fs = require('fs');
const path = require('path');
const https = require('https');

const REPO = path.resolve(__dirname, '..');
const TOPICS_FILE = process.env.DORJEA_BLOG_TOPICS || path.join(REPO, 'docs', 'dorjea-blog-topics.json');
const DRAFTS_DIR = process.env.DORJEA_BLOG_DRAFTS || path.join(REPO, 'docs', 'dorjea-blog-drafts');
const API_VERSION = process.env.DORJEA_API_VERSION || '2026-10';
const PUBLISH_FLAGS = ['--publish', '--visible', '--live', '-p', '-l', '-a', '--allow-live'];

const BANNED = [
  [/made in tibet/i, '不能声称 Made in Tibet（缺记录）'],
  [/\bcertified\b/i, '不能声称 certified'],
  [/\bverified\b/i, '不能用 verified 作营销词'],
  [/\bguarantee/i, '不能承诺结果'],
  [/\b(cures?|heals?|treats? (diseases|illness))\b/i, '不能有医疗宣称'],
  [/\bmedical (benefit|claim|effect)/i, '不能有医疗宣称'],
  [/\b100%\s*(pure|natural|organic|handmade)\b/i, '不能有绝对化宣称'],
  [/\bin stock\b/i, '不能声称有货'],
  [/\bbuy now\b/i, '售前不能引导购买'],
  [/\baward[- ]?(winning|winner)\b/i, '不能声称获奖'],
  [/\b(best|number one|#1)\b/i, '不能有排名/最优宣称'],
  [/[$¥]\s?\d/, '不能出现价格'],
];

const LINK_WHITELIST = [
  /^\/$/, /^\/pages\/[a-z-]+$/, /^\/collections\/incense-[a-z]+$/,
  /^\/collections\/all$/, /^\/blogs\/journal$/,
];

function stripTags(html) {
  return String(html).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
}

function linkTargets(html) {
  const out = [];
  const re = /href="([^"#]+)"/g;
  let m;
  while ((m = re.exec(html))) out.push(m[1]);
  return out;
}

function gate(article, topics) {
  const problems = [];
  const body = article.body;
  const text = stripTags(body);
  if (/[\u4e00-\u9fff]/.test(article.title + article.summary + body)) problems.push('含中文字符（English-only）');
  for (const [re, why] of BANNED) if (re.test(text) || re.test(article.title) || re.test(article.summary)) problems.push(why);
  if (!/pre-launch/i.test(body)) problems.push('缺 pre-launch 状态说明');
  if (!/no medical/i.test(body)) problems.push('缺 "no medical" 免责声明');
  const words = text.split(/\s+/).filter(Boolean).length;
  if (words < 450 || words > 1000) problems.push('正文词数 ' + words + '，须在 450-1000');
  if (article.title.length > 70) problems.push('标题超过 70 字符');
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(article.handle)) problems.push('handle 不合规');
  if (/<h1[\s>]/i.test(body)) problems.push('正文里不能有 H1（标题由 Shopify 渲染）');
  const links = linkTargets(body);
  const bad = links.filter((l) => !LINK_WHITELIST.some((re) => re.test(l)));
  if (bad.length) problems.push('内部链接越界：' + bad.join(','));
  if (topics && Array.isArray(article.tags) && article.tags.length === 0) problems.push('缺 tags');
  return { ok: problems.length === 0, problems, words };
}

function assertNoPublish(argv) {
  for (const a of argv) {
    if (PUBLISH_FLAGS.includes(a)) {
      const err = new Error('PUBLISH_BLOCKED: 本工具只建隐藏草稿，不发布。');
      err.code = 'PUBLISH_BLOCKED';
      throw err;
    }
  }
}

function request(method, url, headers, payload) {
  return new Promise((resolve, reject) => {
    const body = payload === undefined ? null : JSON.stringify(payload);
    const req = https.request(url, {
      method,
      headers: Object.assign({ 'Content-Type': 'application/json' }, headers, body ? { 'Content-Length': Buffer.byteLength(body) } : {}),
      timeout: 30000,
    }, (res) => {
      let data = '';
      res.on('data', (c) => { data += c; });
      res.on('end', () => {
        let json = null;
        try { json = JSON.parse(data); } catch (e) { /* leave null */ }
        resolve({ status: res.statusCode, json, raw: data });
      });
    });
    req.on('timeout', () => req.destroy(new Error('请求超时')));
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
}

async function findBlogId(shop, token) {
  const url = 'https://' + shop + '/admin/api/' + API_VERSION + '/graphql.json';
  const q = 'query { blogs(first: 10) { nodes { id handle title } } }';
  const res = await request('POST', url, { 'X-Shopify-Access-Token': token }, { query: q });
  if (res.status !== 200 || !res.json || res.json.errors) {
    throw new Error('查询 blogs 失败（HTTP ' + res.status + '）：' + String(res.raw).slice(0, 300));
  }
  const blogs = res.json.data.blogs.nodes;
  const journal = blogs.find((b) => b.handle === 'journal') || blogs[0];
  if (!journal) throw new Error('店铺里没有 blog，先建一个 journal blog');
  return journal.id;
}

async function createHiddenArticle(shop, token, article) {
  const url = 'https://' + shop + '/admin/api/' + API_VERSION + '/graphql.json';
  const blogId = await findBlogId(shop, token);
  const q = 'mutation Create($article: ArticleCreateInput!) { articleCreate(article: $article) { article { id handle title isPublished } userErrors { field message } } }';
  const variables = {
    article: {
      blogId,
      title: article.title,
      handle: article.handle,
      body: article.body,
      summary: article.summary,
      tags: article.tags,
      isPublished: false,
      author: { name: process.env.DORJEA_BLOG_AUTHOR || 'DORJEA' },
    },
  };
  const res = await request('POST', url, { 'X-Shopify-Access-Token': token }, { query: q, variables });
  if (res.status !== 200 || !res.json || res.json.errors) {
    throw new Error('articleCreate 失败（HTTP ' + res.status + '）：' + String(res.raw).slice(0, 400));
  }
  const payload = res.json.data.articleCreate;
  if (payload.userErrors && payload.userErrors.length) {
    throw new Error('articleCreate userErrors：' + JSON.stringify(payload.userErrors).slice(0, 400));
  }
  return payload.article;
}

async function readbackArticle(shop, token, handle) {
  const url = 'https://' + shop + '/admin/api/' + API_VERSION + '/graphql.json';
  const q = 'query($q: String!) { articles(first: 5, query: $q) { nodes { id handle title isPublished blog { handle } } } }';
  const res = await request('POST', url, { 'X-Shopify-Access-Token': token }, { query: q, variables: { q: 'handle:' + handle } });
  if (res.status !== 200 || !res.json || res.json.errors) throw new Error('回读失败：' + String(res.raw).slice(0, 300));
  return res.json.data.articles.nodes;
}

function loadTopics() {
  if (!fs.existsSync(TOPICS_FILE)) throw new Error('缺少选题文件：' + TOPICS_FILE);
  return JSON.parse(fs.readFileSync(TOPICS_FILE, 'utf8'));
}

function writeLocal(article) {
  fs.mkdirSync(DRAFTS_DIR, { recursive: true });
  const jsonPath = path.join(DRAFTS_DIR, article.handle + '.json');
  const htmlPath = path.join(DRAFTS_DIR, article.handle + '.html');
  fs.writeFileSync(jsonPath, JSON.stringify(article, null, 2));
  fs.writeFileSync(htmlPath, '<!doctype html>\n<meta charset="utf-8">\n<title>' + article.title + '</title>\n<article>\n<h1>' + article.title + '</h1>\n' + article.body + '\n</article>\n');
  return { jsonPath, htmlPath };
}

async function main() {
  const argv = process.argv.slice(2);
  assertNoPublish(argv);
  const topics = loadTopics();
  const only = argv.includes('--create-hidden') ? argv[argv.indexOf('--create-hidden') + 1] : null;
  const all = topics.topics || [];
  const targets = only ? all.filter((t) => t.handle === only) : all;
  if (only && !targets.length) { console.error('选题不存在：' + only + '；可选：' + all.map((t) => t.handle).join(', ')); return 2; }

  let failed = 0;
  for (const topic of targets) {
    const article = { title: topic.title, handle: topic.handle, summary: topic.summary, tags: topic.tags || [], body: topic.body };
    const g = gate(article, topics);
    const files = writeLocal(article);
    console.log('[' + article.handle + '] 词数=' + g.words + ' 门禁=' + (g.ok ? 'PASS' : 'FAIL') + ' -> ' + path.relative(REPO, files.jsonPath));
    if (!g.ok) { failed += 1; for (const p of g.problems) console.error('  - ' + p); continue; }
    if (only) {
      const shop = process.env.SHOPIFY_STORE_DOMAIN || '';
      const token = String(process.env.SHOPIFY_ACCESS_TOKEN || '').trim();
      if (!shop || !token) { console.error('  --create-hidden 需要 SHOPIFY_STORE_DOMAIN 和 SHOPIFY_ACCESS_TOKEN'); return 3; }
      const created = await createHiddenArticle(shop, token, article);
      console.log('  已建隐藏文章: id=' + created.id + ' handle=' + created.handle + ' isPublished=' + created.isPublished);
      const back = await readbackArticle(shop, token, created.handle);
      const hit = back.find((a) => a.handle === created.handle);
      console.log('  回读: ' + (hit ? 'title=' + hit.title + ' / isPublished=' + hit.isPublished + ' / blog=' + (hit.blog && hit.blog.handle) : '未找到（异常）'));
      if (!hit || hit.isPublished !== false) { console.error('  回读不符合"隐藏"预期'); return 4; }
    }
  }
  return failed ? 1 : 0;
}

if (require.main === module) {
  main().then((code) => process.exit(code)).catch((e) => {
    console.error('失败：' + (e && e.message ? e.message : e));
    process.exit(e && e.code === 'PUBLISH_BLOCKED' ? 2 : 1);
  });
}

module.exports = { gate, assertNoPublish, stripTags, linkTargets, PUBLISH_FLAGS, BANNED, LINK_WHITELIST };
