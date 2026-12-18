'use strict';
/* 内容工场 → Shopify 草稿：只建草稿，不发布。
   product → productCreate(status: DRAFT)；article → articleCreate(isPublished: false)。
   collection 不支持：Shopify 集合没有草稿状态，创建即可能对访客可见，拒绝推送。
   凭据走门户 vault（与 shopify-blog 同一链路）；不落盘任何凭据。 */
const core = require('./shopify-core');
const vault = require('./shopify-vault');
const clientLib = require('./shopify-client');

function esc(s) {
  return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function bodyToHtml(content) {
  const lines = String(content || '').split(/\n+/).map((x) => x.trim()).filter(Boolean);
  return lines.map((line) => (/^##\s+/.test(line)
    ? '<h2>' + esc(line.replace(/^##\s+/, '')) + '</h2>'
    : '<p>' + esc(line) + '</p>')).join('\n');
}

function numericId(gid) {
  const m = String(gid || '').match(/(\d+)\s*$/);
  return m ? m[1] : '';
}

const PRODUCT_MUTATION = 'mutation DraftProduct($input: ProductCreateInput!) { productCreate(product: $input) { product { id handle title status seo { title description } } userErrors { field message } } }';
const BLOGS_QUERY = 'query DraftBlogs($after: String) { shop { name } blogs(first: 100, after: $after) { nodes { id handle title } pageInfo { hasNextPage endCursor } } }';
const ARTICLE_MUTATION = 'mutation DraftArticle($article: ArticleCreateInput!) { articleCreate(article: $article) { article { id handle title isPublished blog { handle } } userErrors { field message } } }';
const METAFIELDS_SET = 'mutation DraftSeo($metafields: [MetafieldsSetInput!]!) { metafieldsSet(metafields: $metafields) { metafields { id namespace key value } userErrors { field message code } } }';

async function gql(client, query, variables) {
  const res = await client.request('/graphql.json', { method: 'POST', body: JSON.stringify({ query, variables }) });
  if (res.status !== 200 || !res.json || (Array.isArray(res.json.errors) && res.json.errors.length)) {
    const first = res.json && res.json.errors && res.json.errors[0];
    const e = new Error('Shopify 请求失败：' + String((first && first.message) || ('HTTP ' + res.status)).slice(0, 200));
    e.code = 'SHOPIFY_GRAPHQL_FAILED';
    throw e;
  }
  return res.json.data || {};
}

async function pushDraft(opts) {
  const o = opts || {};
  const type = String(o.type || '');
  if (type === 'collection') {
    return { ok: false, code: 'COLLECTION_NO_DRAFT', msg: 'Shopify 集合没有草稿状态，推送后可能直接对访客可见；本功能只建草稿，暂不支持集合，请在 Shopify 后台手动创建。' };
  }
  if (type !== 'product' && type !== 'article') {
    return { ok: false, code: 'TYPE_UNSUPPORTED', msg: '只支持推送商品或文章的草稿' };
  }
  const shopDomain = core.normalizeShopDomain(o.shopDomain);
  const slug = shopDomain.split('.')[0];
  const f = o.fields || {};
  const title = String(f.title || '').trim();
  const content = String(f.content || '').trim();
  if (!title) return { ok: false, code: 'TITLE_REQUIRED', msg: '请先写或生成标题' };
  if (!content) return { ok: false, code: 'CONTENT_REQUIRED', msg: '请先写或生成正文' };
  if (String(f.meta_title || '').trim().length > 70 || String(f.meta_description || '').trim().length > 200) {
    return { ok: false, code: 'SHOPIFY_USER_ERROR', msg: '搜索标题最多 70 字符，搜索描述最多 200 字符。请精简后再推送。' };
  }

  const resolve = o.vaultResolve || vault.resolve;
  const credential = await resolve(o.owner, shopDomain, { fetchImpl: o.fetchImpl });
  const client = (o.clientFactory || clientLib.createClient)({ shopDomain, accessToken: credential.accessToken, fetchImpl: o.fetchImpl });
  const warnings = [];
  let html = bodyToHtml(content);
  const question = String(f.question || '').trim(), answer = String(f.answer || '').trim();
  if (question && answer) html += '\n<h2>' + esc(question) + '</h2><p>' + esc(answer) + '</p>';
  for (const [field, label] of [['reference', 'Source'], ['related', 'Further reading']]) {
    if (!String(f[field] || '').trim()) continue;
    try {
      const link = new URL(f[field]);
      if (link.protocol !== 'https:' || link.username || link.password) throw Error();
      html += '\n<p><a href="' + esc(link.href).replace(/"/g, '&quot;') + '">' + label + ' · ' + esc(link.hostname) + '</a></p>';
    } catch { warnings.push('未加入无效的' + (field === 'related' ? '关联' : '出处') + '链接，请核对后再发布。'); }
  }

  if (type === 'product') {
    const input = { title, descriptionHtml: html, status: 'DRAFT' };
    const seo = {};
    if (String(f.meta_title || '').trim()) seo.title = String(f.meta_title).trim().slice(0, 70);
    if (String(f.meta_description || '').trim()) seo.description = String(f.meta_description).trim().slice(0, 200);
    if (Object.keys(seo).length) input.seo = seo;
    if (String(f.excerpt || '').trim()) warnings.push('商品没有独立摘要字段：摘要未写入 Shopify（保留在草稿里）');
    const data = await gql(client, PRODUCT_MUTATION, { input });
    const payload = data.productCreate;
    const errs = (payload && payload.userErrors) || [];
    if (errs.length) return { ok: false, code: 'SHOPIFY_USER_ERROR', msg: errs.map((e) => e.message).join('；').slice(0, 300) };
    const p = payload?.product;
    if (!/^gid:\/\/shopify\/Product\/\d+$/.test(p?.id) || p.status !== 'DRAFT') {
      return { ok: false, code: 'SHOPIFY_GRAPHQL_FAILED', msg: '未确认商品处于草稿状态，请先核对 Shopify 后台，不要重复创建。' };
    }
    const seoWritten = !!input.seo && Object.entries(seo).every(([k, v]) => p.seo?.[k] === v);
    if (input.seo && !seoWritten) warnings.push('商品搜索信息未核实，请在发布前检查 Shopify 后台。');
    return { ok: true, type, id: numericId(p.id), handle: p.handle, status: p.status, seoWritten, adminUrl: 'https://admin.shopify.com/store/' + slug + '/products/' + numericId(p.id), warnings };
  }

  const requested = String(f.blog_handle || '').trim().toLowerCase();
  const tags = [...new Set(String(f.tags || '').split(/[,，]/).map(t => t.trim()).filter(Boolean))];
  if (tags.length > 250 || tags.some(t => t.length > 255)) return { ok: false, code: 'SHOPIFY_USER_ERROR', msg: '标签过多或过长，请精简。' };
  const cursors = new Set();
  let after = null, blogsData, first, blog;
  do {
    blogsData = await gql(client, BLOGS_QUERY, { after });
    const blogs = blogsData.blogs?.nodes || [];
    first ||= blogs[0];
    blog = blogs.find(b => b.handle === (requested || 'journal'));
    if (blog || !blogsData.blogs?.pageInfo?.hasNextPage) break;
    after = blogsData.blogs.pageInfo.endCursor;
    if (!after || cursors.has(after)) return { ok: false, code: 'SHOPIFY_GRAPHQL_FAILED', msg: '博客栏目未读取完整，请重试。' };
    cursors.add(after);
  } while (after);
  if (!requested && !blog) blog = first;
  if (!blog?.id) return { ok: false, code: 'BLOG_NOT_FOUND', msg: '未找到对应博客栏目，请核对 Shopify 后台的栏目短名。' };
  const shopName = (blogsData.shop && blogsData.shop.name) || 'Store';
  const articleInput = { blogId: blog.id, title, body: html, isPublished: false, author: { name: shopName } };
  if (tags.length) articleInput.tags = tags;
  if (String(f.excerpt || '').trim()) articleInput.summary = String(f.excerpt).trim().slice(0, 300);
  const data = await gql(client, ARTICLE_MUTATION, { article: articleInput });
  const payload = data.articleCreate;
  const errs = (payload && payload.userErrors) || [];
  if (errs.length) return { ok: false, code: 'SHOPIFY_USER_ERROR', msg: errs.map((e) => e.message).join('；').slice(0, 300) };
  const a = payload?.article;
  if (!/^gid:\/\/shopify\/Article\/\d+$/.test(a?.id) || a.isPublished !== false || !blog.handle || a.blog?.handle !== blog.handle) {
    return { ok: false, code: 'SHOPIFY_GRAPHQL_FAILED', msg: '文章栏目或草稿状态未核实，请先检查 Shopify 后台，不要重复创建。' };
  }
  let seoWritten = false;
  const seoFields = [];
  if (String(f.meta_title || '').trim()) seoFields.push({ ownerId: a.id, namespace: 'global', key: 'title_tag', type: 'single_line_text_field', value: String(f.meta_title).trim().slice(0, 70) });
  if (String(f.meta_description || '').trim()) seoFields.push({ ownerId: a.id, namespace: 'global', key: 'description_tag', type: 'single_line_text_field', value: String(f.meta_description).trim().slice(0, 200) });
  if (seoFields.length) {
    try {
      const sr = await client.request('/graphql.json', { method: 'POST', body: JSON.stringify({ query: METAFIELDS_SET, variables: { metafields: seoFields } }) });
      const sp = sr.json && sr.json.data && sr.json.data.metafieldsSet;
      const se = (sp && sp.userErrors) || [];
      if (sr.status !== 200 || sr.json?.errors?.length || !Array.isArray(sp?.metafields) || se.length ||
          sp.metafields.length !== seoFields.length ||
          !seoFields.every(f => sp.metafields.some(m => m?.namespace === f.namespace && m.key === f.key && m.value === f.value))) {
        warnings.push('SEO 标题/描述写入失败：' + String((se[0] && se[0].message) || (sr.json && sr.json.errors && sr.json.errors[0] && sr.json.errors[0].message) || 'Shopify 未返回结果') + '；发布前请在后台补充');
      } else {
        seoWritten = true;
      }
    } catch (e) {
      warnings.push('SEO 标题/描述写入未确认；发布前请在后台补充');
    }
  }
  return { ok: true, type, id: numericId(a.id), handle: a.handle, isPublished: a.isPublished === true, hidden: a.isPublished === false, blog: blog.handle, adminUrl: 'https://admin.shopify.com/store/' + slug + '/content/articles', seoWritten, seo: { title: String(f.meta_title || '').trim().slice(0, 70), description: String(f.meta_description || '').trim().slice(0, 200) }, warnings };
}

module.exports = { pushDraft, bodyToHtml, numericId, PRODUCT_MUTATION, ARTICLE_MUTATION, BLOGS_QUERY };
