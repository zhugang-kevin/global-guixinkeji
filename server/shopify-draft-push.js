'use strict';
/* 内容工场 → Shopify：商品与文章只建草稿；集合只更新已有集合的搜索信息与描述，不新建集合。
   product → productCreate(status: DRAFT)；article → articleCreate(isPublished: false)；
   collection → 按 handle 查已有集合后 collectionUpdate（不存在时拒绝，不自动创建）。
   凭据走门户 vault（与 shopify-blog 同一链路）；不落盘任何凭据。 */
const core = require('./shopify-core');
const vault = require('./shopify-vault');
const clientLib = require('./shopify-client');
const languagePolicy = require('./language-policy');
const rulepacks = require('./rulepack-core');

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

function stripTags(html) {
  return String(html || '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
}

const PRODUCT_MUTATION = 'mutation DraftProduct($input: ProductCreateInput!) { productCreate(product: $input) { product { id handle title status seo { title description } } userErrors { field message } } }';
const BLOGS_QUERY = 'query DraftBlogs($after: String) { shop { name primaryDomain { url } } blogs(first: 100, after: $after) { nodes { id handle title } pageInfo { hasNextPage endCursor } } }';
const ARTICLE_MUTATION = 'mutation DraftArticle($article: ArticleCreateInput!) { articleCreate(article: $article) { article { id handle title isPublished blog { handle } } userErrors { field message } } }';
const COLLECTION_QUERY = 'query CollectionByHandle($handle: String!) { shop { name primaryDomain { url } } collectionByHandle(handle: $handle) { id handle title seo { title description } } }';
const COLLECTION_UPDATE = 'mutation UpdateCollectionSeo($input: CollectionUpdateInput!) { collectionUpdate(input: $input) { collection { id handle title seo { title description } descriptionHtml } userErrors { field message } } }';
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

async function writeMetafields(client, fields) {
  if (!fields.length) return { ok: true, written: 0 };
  const sr = await client.request('/graphql.json', { method: 'POST', body: JSON.stringify({ query: METAFIELDS_SET, variables: { metafields: fields } }) });
  const sp = sr.json && sr.json.data && sr.json.data.metafieldsSet;
  const se = (sp && sp.userErrors) || [];
  const ok = sr.status === 200 && !sr.json?.errors?.length && Array.isArray(sp?.metafields) && !se.length &&
    sp.metafields.length === fields.length &&
    fields.every(f => sp.metafields.some(m => m?.namespace === f.namespace && m.key === f.key && m.value === f.value));
  return { ok, written: ok ? fields.length : 0, error: ok ? '' : String((se[0] && se[0].message) || (sr.json && sr.json.errors && sr.json.errors[0] && sr.json.errors[0].message) || 'Shopify 未返回结果') };
}

function seoInput(f) {
  const seo = {};
  if (String(f.meta_title || '').trim()) seo.title = String(f.meta_title).trim().slice(0, 70);
  if (String(f.meta_description || '').trim()) seo.description = String(f.meta_description).trim().slice(0, 200);
  return seo;
}

async function pushCollection(client, shopDomain, slug, f, html, warnings) {
  const handle = String(f.collection_handle || f.handle || '').trim().toLowerCase();
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(handle)) {
    return { ok: false, code: 'COLLECTION_HANDLE_REQUIRED', msg: '请填写 Shopify 已有集合的 handle（只能是小写英文、数字和连字符）；平台不会自动新建集合。' };
  }
  const data = await gql(client, COLLECTION_QUERY, { handle });
  const c = data.collectionByHandle;
  if (!c || !/^gid:\/\/shopify\/Collection\/\d+$/.test(String(c.id || ''))) {
    return { ok: false, code: 'COLLECTION_NOT_FOUND', msg: '未找到 handle 为「' + handle + '」的已有 Shopify 集合；平台不会自动新建集合，请先在 Shopify 后台创建或核对 handle。' };
  }
  const seo = seoInput(f);
  const input = { id: c.id, descriptionHtml: html };
  if (Object.keys(seo).length) input.seo = seo;
  const upd = await gql(client, COLLECTION_UPDATE, { input });
  const payload = upd.collectionUpdate || {};
  const errs = payload.userErrors || [];
  if (errs.length) return { ok: false, code: 'SHOPIFY_USER_ERROR', msg: errs.map((e) => e.message).join('；').slice(0, 300) };
  const out = payload.collection;
  if (!out || out.id !== c.id || out.handle !== c.handle) {
    return { ok: false, code: 'SHOPIFY_GRAPHQL_FAILED', msg: '集合更新结果未核实，请在 Shopify 后台检查后再重试。' };
  }
  const seoWritten = Object.entries(seo).every(([k, v]) => out.seo?.[k] === v);
  if (Object.keys(seo).length && !seoWritten) warnings.push('集合搜索信息未完整回读，请在 Shopify 后台检查。');
  const base = String((data.shop && data.shop.primaryDomain && data.shop.primaryDomain.url) || ('https://' + shopDomain)).replace(/\/+$/, '');
  const shopName = (data.shop && data.shop.name) || 'Store';
  const title = seo.title || String(f.title || '').trim() || c.title || out.title || '';
  const description = seo.description || stripTags(html).slice(0, 300);
  const schema = {
    '@context': 'https://schema.org',
    '@type': 'CollectionPage',
    '@id': base + '/collections/' + encodeURIComponent(out.handle) + '#webpage',
    name: title,
    description,
    url: base + '/collections/' + encodeURIComponent(out.handle),
    isPartOf: { '@type': 'WebSite', name: shopName, url: base + '/' }
  };
  const fields = [{ ownerId: c.id, namespace: 'guixin_seo', key: 'structured_data', type: 'json', value: JSON.stringify(schema) }];
  const mf = await writeMetafields(client, fields);
  if (!mf.ok) warnings.push('集合结构化数据写入失败：' + mf.error + '；发布前请在 Shopify 后台检查');
  return {
    ok: true, type: 'collection', id: numericId(out.id), handle: out.handle, updatedExisting: true,
    status: 'updated', seoWritten, structuredDataWritten: mf.ok, metafieldsWritten: mf.written,
    seo: { title: seo.title || '', description: seo.description || '' },
    adminUrl: 'https://admin.shopify.com/store/' + slug + '/collections/' + numericId(out.id), warnings
  };
}

async function pushDraft(opts) {
  const o = opts || {};
  const type = String(o.type || '');
  if (!['product', 'article', 'collection'].includes(type)) {
    return { ok: false, code: 'TYPE_UNSUPPORTED', msg: '只支持商品草稿、文章草稿，或更新已有集合' };
  }
  const shopDomain = core.normalizeShopDomain(o.shopDomain);
  const slug = shopDomain.split('.')[0];
  const f = o.fields || {};
  const locale = languagePolicy.normalizeLocale(f.locale, 'en');
  if (!locale) return { ok: false, code: 'LANGUAGE_UNSUPPORTED', msg: '仅支持联合国六种官方语言：阿拉伯语、中文、英语、法语、俄语、西班牙语' };
  const title = String(f.title || '').trim();
  const content = String(f.content || '').trim();
  if (!title) return { ok: false, code: 'TITLE_REQUIRED', msg: '请先写或生成标题' };
  if (!content) return { ok: false, code: 'CONTENT_REQUIRED', msg: '请先写或生成正文' };
  if (String(f.meta_title || '').trim().length > 70 || String(f.meta_description || '').trim().length > 200) {
    return { ok: false, code: 'SHOPIFY_USER_ERROR', msg: '搜索标题最多 70 字符，搜索描述最多 200 字符。请精简后再推送。' };
  }
  const pack = rulepacks.packForOwner(o.owner).pack;
  const scanContent = [title, content, f.meta_title, f.meta_description, f.question, f.answer, f.excerpt, f.tags, f.reference, f.related].join(' ');
  const redlineCheck = rulepacks.scanText(pack, scanContent);
  if (redlineCheck.block) {
    return { ok: false, code: 'REDLINE_BLOCKED', msg: rulepacks.suggestion(pack, redlineCheck.hits), hits: redlineCheck.hits };
  }

  const resolve = o.vaultResolve || vault.resolve;
  const credential = await resolve(o.owner, shopDomain, { fetchImpl: o.fetchImpl });
  const client = (o.clientFactory || clientLib.createClient)({ shopDomain, accessToken: credential.accessToken, onRefresh: credential.onRefresh, fetchImpl: o.fetchImpl });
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

  if (type === 'collection') return pushCollection(client, shopDomain, slug, f, html, warnings);

  if (type === 'product') {
    const input = { title, descriptionHtml: html, status: 'DRAFT', seo: seoInput(f) };
    if (!Object.keys(input.seo).length) delete input.seo;
    if (String(f.excerpt || '').trim()) warnings.push('商品没有独立摘要字段：摘要未写入 Shopify（保留在草稿里）');
    const data = await gql(client, PRODUCT_MUTATION, { input });
    const payload = data.productCreate;
    const errs = (payload && payload.userErrors) || [];
    if (errs.length) return { ok: false, code: 'SHOPIFY_USER_ERROR', msg: errs.map((e) => e.message).join('；').slice(0, 300) };
    const p = payload?.product;
    if (!/^gid:\/\/shopify\/Product\/\d+$/.test(p?.id) || p.status !== 'DRAFT') {
      return { ok: false, code: 'SHOPIFY_GRAPHQL_FAILED', msg: '未确认商品处于草稿状态，请先核对 Shopify 后台，不要重复创建。' };
    }
    const seoWritten = !!input.seo && Object.entries(input.seo).every(([k, v]) => p.seo?.[k] === v);
    if (input.seo && !seoWritten) warnings.push('商品搜索信息未核实，请在发布前检查 Shopify 后台。');
    let structuredDataWritten = false;
    if (question && answer) {
      const productUrl = 'https://' + shopDomain + '/products/' + encodeURIComponent(p.handle);
      const schema = {
        '@context': 'https://schema.org', '@type': 'FAQPage',
        '@id': productUrl + '#faq',
        mainEntity: [{ '@type': 'Question', name: question, acceptedAnswer: { '@type': 'Answer', text: answer } }]
      };
      try {
        const mf = await writeMetafields(client, [{ ownerId: p.id, namespace: 'guixin_seo', key: 'structured_data', type: 'json', value: JSON.stringify(schema) }]);
        structuredDataWritten = mf.ok;
        if (!mf.ok) warnings.push('商品问答结构化数据写入失败：' + mf.error + '；发布前请在后台检查');
      } catch (e) {
        warnings.push('商品问答结构化数据写入未确认；发布前请在后台检查');
      }
    }
    return { ok: true, type, id: numericId(p.id), handle: p.handle, status: p.status, seoWritten, structuredDataWritten, adminUrl: 'https://admin.shopify.com/store/' + slug + '/products/' + numericId(p.id), warnings };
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
  const seoFields = [];
  if (String(f.meta_title || '').trim()) seoFields.push({ ownerId: a.id, namespace: 'global', key: 'title_tag', type: 'single_line_text_field', value: String(f.meta_title).trim().slice(0, 70) });
  if (String(f.meta_description || '').trim()) seoFields.push({ ownerId: a.id, namespace: 'global', key: 'description_tag', type: 'single_line_text_field', value: String(f.meta_description).trim().slice(0, 200) });
  const base = String((blogsData.shop && blogsData.shop.primaryDomain && blogsData.shop.primaryDomain.url) || ('https://' + shopDomain)).replace(/\/+$/, '');
  const articleUrl = base + '/blogs/' + encodeURIComponent(blog.handle) + '/' + encodeURIComponent(a.handle);
  const schema = {
    '@context': 'https://schema.org',
    '@type': 'BlogPosting',
    '@id': articleUrl + '#article',
    headline: title,
    description: String(f.meta_description || f.excerpt || stripTags(html)).trim().slice(0, 300),
    url: articleUrl,
    mainEntityOfPage: articleUrl,
    inLanguage: languagePolicy.getLanguage(locale)?.htmlLang || 'en',
    author: { '@type': 'Organization', name: shopName },
    publisher: { '@type': 'Organization', name: shopName, url: base + '/' }
  };
  if (tags.length) schema.keywords = tags.join(', ');
  seoFields.push({ ownerId: a.id, namespace: 'guixin_seo', key: 'structured_data', type: 'json', value: JSON.stringify(schema) });
  let seoWritten = false, structuredDataWritten = false;
  try {
    const mf = await writeMetafields(client, seoFields);
    if (!mf.ok) {
      warnings.push('SEO 或结构化数据写入失败：' + mf.error + '；发布前请在后台补充');
    } else {
      seoWritten = seoFields.some(x => x.namespace === 'global');
      structuredDataWritten = true;
    }
  } catch (e) {
    warnings.push('SEO 或结构化数据写入未确认；发布前请在后台补充');
  }
  return { ok: true, type, id: numericId(a.id), handle: a.handle, isPublished: a.isPublished === true, hidden: a.isPublished === false, blog: blog.handle, adminUrl: 'https://admin.shopify.com/store/' + slug + '/content/articles', seoWritten, structuredDataWritten, seo: { title: String(f.meta_title || '').trim().slice(0, 70), description: String(f.meta_description || '').trim().slice(0, 200) }, warnings };
}

module.exports = { pushDraft, bodyToHtml, numericId, PRODUCT_MUTATION, ARTICLE_MUTATION, BLOGS_QUERY, COLLECTION_QUERY, COLLECTION_UPDATE };
