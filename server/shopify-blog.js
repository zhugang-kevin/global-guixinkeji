'use strict';
/* 博客（Shopify Articles）只读读取：按 owner + 店铺域从门户凭据库取令牌，
   GraphQL 拉 blogs/articles，归一化给平台后台展示。60 秒内存缓存。
   本模块不写文章、不发布、不改任何 Shopify 数据。 */
const core = require('./shopify-core');
const vault = require('./shopify-vault');
const clientLib = require('./shopify-client');

const CACHE_TTL_MS = Number(process.env.SHOPIFY_BLOG_CACHE_MS || 60000);
const cache = new Map();

const QUERY = `query {
  shop { primaryDomain { url } }
  blogs(first: 10) {
    nodes {
      id
      handle
      title
      articles(first: 100) {
        nodes { id title handle isPublished createdAt publishedAt }
      }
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

function normalize(data, shopDomain) {
  const d = data || {};
  const primary = d.shop && d.shop.primaryDomain && d.shop.primaryDomain.url;
  const storeUrl = primary ? String(primary).replace(/\/+$/, '') : '';
  const slug = adminStoreSlug(shopDomain);
  const adminUrl = 'https://admin.shopify.com/store/' + slug + '/content/articles';
  const rows = [];
  for (const blog of (d.blogs && d.blogs.nodes) || []) {
    for (const a of (blog.articles && blog.articles.nodes) || []) {
      rows.push({
        id: numericId(a.id),
        title: a.title,
        handle: a.handle,
        blogHandle: blog.handle,
        blogTitle: blog.title,
        isPublished: !!a.isPublished,
        createdAt: a.createdAt || null,
        publishedAt: a.publishedAt || null,
        publicUrl: a.isPublished && storeUrl ? storeUrl + '/blogs/' + blog.handle + '/' + a.handle : '',
        adminUrl,
      });
    }
  }
  rows.sort((x, y) => String(y.createdAt).localeCompare(String(x.createdAt)));
  return rows;
}

async function listArticles(opts) {
  const o = opts || {};
  const shopDomain = core.normalizeShopDomain(o.shopDomain);
  const key = String(o.owner) + '|' + shopDomain;
  const now = Date.now();
  const hit = cache.get(key);
  if (hit && now - hit.at < CACHE_TTL_MS && !o.noCache) {
    return Object.assign({ ok: true, cached: true, shopDomain }, hit.value);
  }
  const resolve = o.vaultResolve || vault.resolve;
  const credential = await resolve(o.owner, shopDomain, { fetchImpl: o.fetchImpl, identityUrl: o.identityUrl });
  const client = (o.clientFactory || clientLib.createClient)({
    shopDomain,
    accessToken: credential.accessToken,
    fetchImpl: o.fetchImpl,
  });
  const res = await client.request('/graphql.json', { method: 'POST', body: JSON.stringify({ query: QUERY }) });
  if (!res || res.status !== 200 || !res.json || (Array.isArray(res.json.errors) && res.json.errors.length)) {
    const e = new Error('Shopify 博客查询失败');
    e.code = 'SHOPIFY_BLOG_QUERY_FAILED';
    throw e;
  }
  const rows = normalize(res.json.data, shopDomain);
  const value = {
    articles: rows,
    counts: {
      total: rows.length,
      published: rows.filter((r) => r.isPublished).length,
      hidden: rows.filter((r) => !r.isPublished).length,
    },
  };
  cache.set(key, { at: now, value });
  return Object.assign({ ok: true, shopDomain }, value);
}

function clearCache() { cache.clear(); }

module.exports = { listArticles, normalize, numericId, adminStoreSlug, clearCache, CACHE_TTL_MS, QUERY };
