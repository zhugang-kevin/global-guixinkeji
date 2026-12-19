'use strict';
/* 博客（Shopify Articles）只读读取：按 owner + 店铺域从门户凭据库取令牌，
   GraphQL 拉 blogs/articles，归一化给平台后台展示。60 秒内存缓存。
   本模块不写文章、不发布、不改任何 Shopify 数据。 */
const core = require('./shopify-core');
const vault = require('./shopify-vault');
const clientLib = require('./shopify-client');

const CACHE_TTL_MS = Number(process.env.SHOPIFY_BLOG_CACHE_MS || 60000);
const cache = new Map();

const QUERY = `query EditorialArticles($after: String) {
  shop { primaryDomain { url } }
  articles(first: 25, after: $after, reverse: true) {
    pageInfo { hasNextPage endCursor }
    nodes {
      id title handle isPublished createdAt updatedAt publishedAt
      body summary image { altText } blog { title handle }
    }
  }
}`;

function numericId(gid) {
  const m = String(gid || '').match(/(\d+)\s*$/);
  return m ? m[1] : '';
}

function adminStoreSlug(shopDomain) {
  return String(shopDomain || '').split('.')[0];
}

// Plain-text extracts for editorial review, never HTML to be re-published.
function plain(html) {
  return String(html || '').replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, '')
    .replace(/<\/(?:h[1-6]|p|li|div)>|<br\s*\/?>/gi, '\n').replace(/<[^>]*>/g, '')
    .replace(/&nbsp;/gi, ' ').replace(/&quot;/gi, '"').replace(/&#39;|&apos;/gi, "'").replace(/&amp;/gi, '&')
    .replace(/[ \t]+/g, ' ').replace(/\s*\n\s*/g, '\n').trim();
}

function normalize(data, shopDomain) {
  const d = data || {};
  const primary = d.shop && d.shop.primaryDomain && d.shop.primaryDomain.url;
  const storeUrl = /^https:\/\/[a-z0-9.-]+\/?$/i.test(primary) ? String(primary).replace(/\/+$/, '') : '';
  const slug = adminStoreSlug(shopDomain);
  const adminUrl = 'https://admin.shopify.com/store/' + slug + '/content/articles';
  const nodes = d.articles ? d.articles.nodes : (d.blogs?.nodes || []).flatMap(b =>
    (b.articles?.nodes || []).map(a => ({ ...a, blog: { handle: b.handle, title: b.title } })));
  const rows = nodes.map(a => {
    const blog = a.blog || {};
    const body = plain(a.body);
    const summary = plain(a.summary);
    const alt = String(a.image?.altText || '').trim();
    const issues = [];
    if (!summary) issues.push('补摘要');
    if (!a.image) issues.push('补封面');
    else if (!alt) issues.push('补图片说明');
    if (!body) issues.push('补正文');
    else if (!/<h[23]\b/i.test(a.body)) issues.push('检查小标题');
    if (!/<a\b[^>]*\bhref\s*=/i.test(a.body)) issues.push('检查延伸链接');
    const scheduled = Date.parse(a.publishedAt) > Date.now();
    const isPublished = !!a.isPublished && !scheduled;
    return {
      id: numericId(a.id), title: a.title, handle: a.handle, blogHandle: blog.handle, blogTitle: blog.title,
      isPublished, scheduled, createdAt: a.createdAt || null, updatedAt: a.updatedAt || null, publishedAt: a.publishedAt || null,
      publicUrl: isPublished && storeUrl && blog.handle && a.handle
        ? storeUrl + '/blogs/' + encodeURIComponent(blog.handle) + '/' + encodeURIComponent(a.handle) : '',
      adminUrl, summary: summary.slice(0, 1200), body: body.slice(0, 12000), truncated: body.length > 12000 || summary.length > 1200,
      alt: alt.slice(0, 500), issues,
    };
  });
  rows.sort((x, y) => String(y.updatedAt || y.createdAt).localeCompare(String(x.updatedAt || x.createdAt)));
  return rows;
}

async function listArticles(opts) {
  const o = opts || {};
  const shopDomain = core.normalizeShopDomain(o.shopDomain);
  const after = o.after || null;
  const key = JSON.stringify([o.owner, shopDomain, after]);
  const now = Date.now();
  for (const [k, v] of cache) if (now - v.at >= CACHE_TTL_MS) cache.delete(k);
  const hit = cache.get(key);
  if (hit && now - hit.at < CACHE_TTL_MS && !o.noCache) {
    return Object.assign({ ok: true, cached: true, shopDomain }, hit.value);
  }
  const resolve = o.vaultResolve || vault.resolve;
  const credential = await resolve(o.owner, shopDomain, { fetchImpl: o.fetchImpl, identityUrl: o.identityUrl });
  const client = (o.clientFactory || clientLib.createClient)({
    shopDomain,
    accessToken: credential.accessToken,
    onRefresh: credential.onRefresh,
    fetchImpl: o.fetchImpl,
  });
  const res = await client.request('/graphql.json', { method: 'POST', body: JSON.stringify({ query: QUERY, variables: { after } }) });
  const data = res?.json?.data;
  const info = data?.articles?.pageInfo;
  if (res?.status !== 200 || res.json?.errors?.length ||
      (!Array.isArray(data?.articles?.nodes) && !Array.isArray(data?.blogs?.nodes)) ||
      (data?.articles && (!info || (info.hasNextPage && (!info.endCursor || info.endCursor === after))))) {
    const e = new Error('Shopify 博客查询失败');
    e.code = 'SHOPIFY_BLOG_QUERY_FAILED';
    throw e;
  }
  const rows = normalize(data, shopDomain);
  const value = {
    articles: rows,
    nextCursor: info?.hasNextPage ? info.endCursor : null,
    counts: {
      total: rows.length,
      published: rows.filter((r) => r.isPublished).length,
      hidden: rows.filter((r) => !r.isPublished && !r.scheduled).length,
      scheduled: rows.filter((r) => r.scheduled).length,
    },
  };
  // The cache now holds bounded text extracts, not just titles.
  if (cache.size >= 32) cache.delete(cache.keys().next().value);
  cache.set(key, { at: now, value });
  return Object.assign({ ok: true, shopDomain }, value);
}

function clearCache() { cache.clear(); }

module.exports = { listArticles, normalize, numericId, adminStoreSlug, clearCache, CACHE_TTL_MS, QUERY };
