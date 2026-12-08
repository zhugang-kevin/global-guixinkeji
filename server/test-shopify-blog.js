'use strict';

/* 博客只读模块的契约测试：全部离线（假 vault + 假 client），不发任何请求。
   契约要点：归一化字段/URL、隐藏文章不外链、60s 缓存、错误码、店铺域校验。 */

const path = require('path');
let blog;
try {
  blog = require(path.resolve(__dirname, 'shopify-blog.js'));
} catch (e) {
  console.error('加载失败：' + e.message);
  process.exit(1);
}

let pass = 0;
let fail = 0;
function ok(cond, name, detail) {
  if (cond) { pass += 1; console.log('  PASS ' + name); }
  else { fail += 1; console.log('  FAIL ' + name + (detail === undefined ? '' : '   [' + String(detail).slice(0, 240) + ']')); }
}
async function throws(fn) {
  try { await fn(); return null; } catch (e) { return e; }
}

const SHOP = 'n6x12s-7p.myshopify.com';

function sampleData() {
  return {
    shop: { primaryDomain: { url: 'https://dorjea.com/' } },
    blogs: {
      nodes: [
        {
          id: 'gid://shopify/Blog/1', handle: 'journal', title: 'Journal',
          articles: { nodes: [
            { id: 'gid://shopify/Article/1001', title: 'Hidden Draft', handle: 'hidden-draft', isPublished: false, createdAt: '2026-12-08T18:24:44Z', publishedAt: null },
            { id: 'gid://shopify/Article/1002', title: 'Old Post', handle: 'old-post', isPublished: true, createdAt: '2026-11-01T10:00:00Z', publishedAt: '2026-11-02T10:00:00Z' },
          ] },
        },
        {
          id: 'gid://shopify/Blog/2', handle: 'field-notes', title: 'Field Notes',
          articles: { nodes: [
            { id: 'gid://shopify/Article/1003', title: 'New Post', handle: 'new-post', isPublished: true, createdAt: '2026-12-01T09:00:00Z', publishedAt: '2026-12-02T09:00:00Z' },
          ] },
        },
      ],
    },
  };
}

function fakeClientFactory(state) {
  return function () {
    state.calls += 1;
    return {
      request: async () => ({ status: 200, json: { data: state.data || sampleData() } }),
    };
  };
}

(async () => {
  console.log('1) 基础工具');
  ok(blog.numericId('gid://shopify/Article/1006065647988') === '1006065647988', 'gid 转数字 ID');
  ok(blog.adminStoreSlug(SHOP) === 'n6x12s-7p', '店铺 admin slug');

  console.log('2) 归一化');
  {
    const rows = blog.normalize(sampleData(), SHOP);
    ok(rows.length === 3, '文章数量', rows.length);
    ok(rows[0].title === 'Hidden Draft', '按创建时间倒序', rows.map((r) => r.title).join(','));
    ok(rows[0].isPublished === false && rows[0].publicUrl === '', '隐藏文章没有公开链接');
    const oldPost = rows.find((r) => r.handle === 'old-post');
    ok(oldPost.publicUrl === 'https://dorjea.com/blogs/journal/old-post', '已发布文章有公开链接', oldPost.publicUrl);
    ok(oldPost.adminUrl === 'https://admin.shopify.com/store/n6x12s-7p/content/articles', '后台链接按店铺 slug', oldPost.adminUrl);
    ok(oldPost.id === '1002' && oldPost.blogHandle === 'journal', 'ID 与 blog handle 保留');
  }

  console.log('3) 缓存与关闭缓存');
  {
    const state = { calls: 0 };
    const opts = {
      owner: 'merchant@example.com', shopDomain: SHOP,
      vaultResolve: async () => ({ accessToken: 'shpat_TEST_ONLY' }),
      clientFactory: fakeClientFactory(state),
    };
    blog.clearCache();
    const r1 = await blog.listArticles(opts);
    ok(r1.ok === true && r1.counts.total === 3 && r1.counts.published === 2 && r1.counts.hidden === 1, '计数正确', JSON.stringify(r1.counts));
    const r2 = await blog.listArticles(opts);
    ok(r2.cached === true && state.calls === 1, '第二次命中缓存', 'calls=' + state.calls);
    await blog.listArticles(Object.assign({}, opts, { noCache: true }));
    ok(state.calls === 2, 'noCache 绕过缓存', 'calls=' + state.calls);
    await blog.listArticles(Object.assign({}, opts, { owner: 'other@example.com' }));
    ok(state.calls === 3, '不同 owner 不共享缓存', 'calls=' + state.calls);
  }

  console.log('4) 错误路径');
  {
    const badData = () => ({ calls: 0 });
    const e1 = await throws(() => blog.listArticles({
      owner: 'm@example.com', shopDomain: '',
      vaultResolve: async () => ({ accessToken: 'x' }),
      clientFactory: fakeClientFactory(badData()),
    }));
    ok(e1 !== null, '空店铺域被拒', e1 && e1.code);
  }
  {
    const state = { calls: 0 };
    const e2 = await throws(() => blog.listArticles({
      owner: 'm@example.com', shopDomain: SHOP,
      vaultResolve: async () => ({ accessToken: 'x' }),
      clientFactory: () => ({ request: async () => ({ status: 200, json: { errors: [{ message: 'denied' }] } }) }),
    }));
    ok(e2 && e2.code === 'SHOPIFY_BLOG_QUERY_FAILED', 'GraphQL 错误映射为查询失败', e2 && e2.code);
  }
  {
    const e3 = await throws(() => blog.listArticles({
      owner: 'm@example.com', shopDomain: SHOP,
      vaultResolve: async () => { throw new Error('门户 Shopify 凭证不可用（HTTP 502）'); },
      clientFactory: fakeClientFactory({ calls: 0 }),
    }));
    ok(e3 && /门户/.test(e3.message), '门户凭据错误原样上抛', e3 && e3.message);
  }

  console.log('5) 平台路由接线');
  {
    const fs = require('fs');
    const apiSrc = fs.readFileSync(path.join(__dirname, 'platform-api.js'), 'utf8');
    ok(apiSrc.includes("p === '/api/shopify/blog/articles'"), '路由 GET /api/shopify/blog/articles 已挂载');
    ok(/shopifyBlog\.listArticles\(/.test(apiSrc), '路由调用 shopify-blog.listArticles');
    ok(/require\('\.\/shopify-blog'\)/.test(apiSrc), 'platform-api 已引入 shopify-blog 模块');
  }

  console.log('\nChecks: ' + (pass + fail) + '  PASS: ' + pass + '  FAIL: ' + fail);
  if (fail) process.exit(1);
})().catch((e) => {
  console.error('测试自身异常：' + (e && e.stack));
  process.exit(1);
});
