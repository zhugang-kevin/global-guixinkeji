'use strict';
/* 商家自助落地页：选行业模板 → 填真实资料 → 生成平台托管页 → 可发布到 Shopify 页面。
   页面 SEO/OG/FAQ JSON-LD 继承自模板渲染器；不编造商家产品参数或认证。 */
const crypto = require('crypto');
const store = require('./store');
const landingPages = require('./landing-pages');
const core = require('./shopify-core');
const vault = require('./shopify-vault');
const clientLib = require('./shopify-client');
const planLimits = require('./plan-limits');
const languagePolicy = require('./language-policy');
const BASE_URL = 'https://global.guixinkeji.cn';
const FILE = 'merchant_landings.json';

function loadAll() { const a = store.load(FILE, [], { throwOnCorrupt: true }); return Array.isArray(a) ? a : []; }
function saveAll(a) { store.save(FILE, a); }
function now() { return new Date().toISOString(); }
function clean(v) { return String(v == null ? '' : v).trim(); }
function cleanSlice(v, n) { return clean(v).slice(0, n); }
function esc(v) { return String(v == null ? '' : v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
function slugify(v) {
  return String(v || '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
}
function safeHttpUrl(v, allowLocalUpload) {
  const s = clean(v);
  if (!s) return '';
  if (allowLocalUpload && /^\/uploads\/[a-zA-Z0-9/_.-]+$/.test(s) && !s.split('/').includes('..')) return s;
  try { const u = new URL(s); return u.protocol === 'https:' && !u.username && !u.password ? u.href : ''; } catch (e) { return ''; }
}
function templates() { return landingPages.list(); }
function list(owner) { return loadAll().filter(x => x.owner === owner).slice().reverse(); }
function get(owner, id) { return loadAll().find(x => x.owner === owner && x.id === id) || null; }
function getPublic(slug) {
  const row = loadAll().find(x => x.status === 'published' && (x.live || x).publicSlug === slug);
  return row ? (row.live || row) : null;
}
function getPublicAny(slug) { return loadAll().find(x => x.publicSlug === slug) || null; }

function normalizeFaqs(input) {
  const rows = Array.isArray(input) ? input : [];
  return rows.map(x => ({ q: cleanSlice(x && x.q, 180), a: cleanSlice(x && x.a, 800) })).filter(x => x.q && x.a).slice(0, 12);
}

function save(owner, input) {
  return store.withFileLock(FILE, () => saveLocked(owner, input));
}
function saveLocked(owner, input) {
  if (!owner) return { ok: false, code: 'OWNER_REQUIRED', msg: '缺少商家账号' };
  const b = input || {};
  const tpl = landingPages.get(String(b.templateSlug || ''));
  if (!tpl) return { ok: false, code: 'LANDING_TEMPLATE_REQUIRED', msg: '请选择有效的行业模板' };
  const arr = loadAll();
  const existing = b.id ? arr.find(x => x.id === b.id && x.owner === owner) : null;
  if (b.id && !existing) return { ok: false, code: 'LANDING_NOT_FOUND', msg: '落地页不存在或不属于当前账号' };
  if (!existing) {
    const quota = planLimits.assertQuota(owner, 'landingPages', arr.filter(x => x.owner === owner).length);
    if (!quota.ok) return quota;
  }
  const rawLang = b.lang !== undefined ? clean(b.lang) : ((existing && existing.lang) || 'en');
  const lang = languagePolicy.normalizeLocale(rawLang, 'en');
  if (!lang) return { ok: false, code: 'LANGUAGE_UNSUPPORTED', msg: '仅支持联合国六种官方语言：阿拉伯语、中文、英语、法语、俄语、西班牙语' };
  const brandName = cleanSlice(b.brandName ?? existing?.brandName, 80);
  const title = cleanSlice(b.title ?? existing?.title, 140);
  const subtitle = cleanSlice(b.subtitle ?? existing?.subtitle, 600);
  if (!brandName || !title) return { ok: false, code: 'INVALID', msg: '请填写真实品牌名和页面主标题' };
  if (b.publicSlug && !slugify(b.publicSlug)) return { ok: false, code: 'LANDING_SLUG_INVALID', msg: '短名需包含英文字母或数字' };
  const explicitSlug = slugify(b.publicSlug || (existing && existing.publicSlug) || '');
  const brandSlug = slugify(brandName);
  const publicSlug = explicitSlug || ((brandSlug ? brandSlug + '-' : '') + tpl.slug + '-' + crypto.randomBytes(2).toString('hex')).slice(0, 60);
  if (!publicSlug) return { ok: false, code: 'LANDING_SLUG_INVALID', msg: '页面网址短名必须包含英文字母或数字' };
  if (arr.some(x => (x.publicSlug === publicSlug || x.live?.publicSlug === publicSlug) && x.id !== (existing && existing.id))) return { ok: false, code: 'LANDING_SLUG_TAKEN', msg: '这个页面网址已被使用，请换一个短名' };
  let shopDomain = existing && existing.shopDomain || '';
  if (b.shopDomain !== undefined) {
    const rawShop = clean(b.shopDomain);
    if (rawShop) {
      try { shopDomain = core.normalizeShopDomain(rawShop); }
      catch (e) { return { ok: false, code: 'INVALID_SHOP_DOMAIN', msg: 'Shopify 店铺域名必须是 xxx.myshopify.com' }; }
    } else shopDomain = '';
  }
  if (existing?.shopifyPage && existing.shopDomain !== shopDomain) return { ok: false, code: 'SHOPIFY_STORE_MISMATCH', msg: '已绑定的页面不能更换店铺，请新建页面' };
  const rawImage = clean(b.imageUrl !== undefined ? b.imageUrl : ((existing && existing.imageUrl) || ''));
  const imageUrl = safeHttpUrl(rawImage, true);
  if (rawImage && !imageUrl) return { ok: false, code: 'LANDING_URL_INVALID', msg: '主图地址必须是 https 公网地址或以 /uploads/ 开头' };
  const rawCta = clean(b.ctaUrl !== undefined ? b.ctaUrl : ((existing && existing.ctaUrl) || ''));
  const ctaUrl = safeHttpUrl(rawCta, false);
  if (rawCta && !ctaUrl) return { ok: false, code: 'LANDING_URL_INVALID', msg: '按钮链接必须是 https 公网地址，或留空使用默认留资表单' };
  const ctaLabel = cleanSlice(b.ctaLabel || (existing && existing.ctaLabel) || 'Contact us', 40);
  const seoTitle = cleanSlice(clean(b.seoTitle ?? existing?.seoTitle) || (title + ' | ' + brandName), 70);
  const seoDescription = cleanSlice(clean(b.seoDescription ?? existing?.seoDescription) || subtitle || title, 200);
  const faqs = b.faqs !== undefined ? normalizeFaqs(b.faqs) : (existing && existing.faqs) || [];
  const record = existing || { id: 'LDP-' + crypto.randomBytes(5).toString('hex'), owner, status: 'draft', createdAt: now() };
  if (existing?.status === 'published') {
    if (!existing.live) existing.live = { ...existing };
    record.unpublishedChanges = true;
  }
  Object.assign(record, {
    templateSlug: tpl.slug, publicSlug, lang, brandName, title, subtitle, imageUrl, ctaLabel, ctaUrl,
    seoTitle, seoDescription, faqs, shopDomain, status: existing ? existing.status : 'draft',
    updatedAt: now()
  });
  if (!existing) arr.push(record);
  saveAll(arr);
  return { ok: true, page: record, previewPath: '/l/' + record.publicSlug };
}

function publishLocal(owner, id) {
  return store.withFileLock(FILE, () => publishLocalLocked(owner, id));
}
function publishLocalLocked(owner, id) {
  const arr = loadAll();
  const rec = arr.find(x => x.owner === owner && x.id === id);
  if (!rec) return { ok: false, code: 'LANDING_NOT_FOUND', status: 404, msg: '落地页不存在或不属于当前账号' };
  rec.status = 'published';
  rec.publishedAt = now();
  rec.updatedAt = now();
  rec.unpublishedChanges = false;
  const { live, shopifyPage, ...snapshot } = rec;
  rec.live = snapshot;
  saveAll(arr);
  return { ok: true, page: rec, url: BASE_URL + '/l/' + rec.publicSlug };
}

function remove(owner, id) {
  return store.withFileLock(FILE, () => removeLocked(owner, id));
}
function removeLocked(owner, id) {
  const arr = loadAll();
  const i = arr.findIndex(x => x.owner === owner && x.id === id);
  if (i < 0) return { ok: false, code: 'LANDING_NOT_FOUND', status: 404, msg: '落地页不存在或不属于当前账号' };
  const [rec] = arr.splice(i, 1);
  saveAll(arr);
  return { ok: true, id: rec.id };
}

function buildConfig(rec) {
  const tpl = landingPages.get(rec.templateSlug);
  if (!tpl) return null;
  // Templates own the visual system, not the merchant's product facts.
  return {
    slug: rec.publicSlug, lang: rec.lang || 'en', layout: tpl.layout, palette: tpl.palette,
    brand: { name: rec.brandName, mark: Array.from(rec.brandName)[0] },
    hero: { title: rec.title, subtitle: rec.subtitle, art: tpl.hero?.art,
      image: rec.imageUrl, imageAlt: rec.title, ctaPrimary: { label: rec.ctaLabel, href: rec.ctaUrl || '#lead' } },
    seo: { title: rec.seoTitle || rec.title, description: rec.seoDescription || rec.subtitle },
    faqs: rec.faqs || [], faqTitle: 'Frequently asked questions'
  };
}

function render(rec) {
  const cfg = buildConfig(rec);
  if (!cfg) return null;
  const path = '/l/' + encodeURIComponent(rec.publicSlug);
  return landingPages.renderTemplate(cfg, { canonical: BASE_URL + path, path, homeHref: path, merchant: true, origin: canonicalFor(rec) });
}

function canonicalFor(rec) { return BASE_URL + '/l/' + encodeURIComponent(rec.publicSlug); }

function shopifyPageBody(rec) {
  const url = rec.status === 'published' ? canonicalFor(rec.live || rec) : '';
  const title = esc(rec.title || rec.brandName || '');
  const sub = esc(rec.subtitle || '');
  const ctaLabel = esc(rec.ctaLabel || 'Contact us');
  const ctaUrl = esc(safeHttpUrl(rec.ctaUrl, false) || url);
  const img = rec.imageUrl ? '<p><img src="' + esc(new URL(rec.imageUrl, BASE_URL).href) + '" alt="' + esc(rec.title || rec.brandName || '') + '"></p>' : '';
  const faqs = (rec.faqs || []).map(f => '<h3>' + esc(f.q) + '</h3><p>' + esc(f.a) + '</p>').join('');
  return '<div class="landing-page">' +
    '<h1>' + title + '</h1>' +
    '<p>' + sub + '</p>' + img +
    (ctaUrl ? '<p><a class="button" href="' + ctaUrl + '">' + ctaLabel + '</a></p>' : '') +
    faqs +
    (url && rec.ctaUrl ? '<p><a href="' + esc(url) + '" rel="noopener">View full interactive landing page</a></p>' : '') +
    '</div>';
}

const PAGES_QUERY = 'query LandingPagesLookup($cursor: String) { pages(first: 100, after: $cursor) { nodes { id handle isPublished } pageInfo { hasNextPage endCursor } } }';
const SELECTION = 'page { id handle title isPublished seoTitle: metafield(namespace: "global", key: "title_tag") { value } seoDescription: metafield(namespace: "global", key: "description_tag") { value } } userErrors { field message }';
const PAGE_CREATE = 'mutation CreateLandingPage($page: PageCreateInput!) { pageCreate(page: $page) { ' + SELECTION + ' } }';
const PAGE_UPDATE = 'mutation UpdateLandingPage($id: ID!, $page: PageUpdateInput!) { pageUpdate(id: $id, page: $page) { ' + SELECTION + ' } }';
const publishing = new Set();
function refused(msg) { return { ok: false, code: 'LANDING_PUBLISH_FAILED', status: 409, msg }; }
async function lookup(client, handle, boundId) {
  let cursor = null, existing = null;
  const seen = new Set();
  do {
    const r = await client.request('/graphql.json', { method: 'POST', body: JSON.stringify({ query: PAGES_QUERY, variables: { cursor } }) });
    const pages = r.json?.data?.pages;
    if (r.json?.errors?.length || !Array.isArray(pages?.nodes) || typeof pages.pageInfo?.hasNextPage !== 'boolean') throw Error('lookup');
    for (const page of pages.nodes) {
      if (page.id === boundId && boundId) existing = page;
      else if (page.handle === handle) return refused('店铺已有同名页面，未确认归属，不会覆盖。请先更换短名。');
    }
    if (!pages.pageInfo.hasNextPage) break;
    cursor = pages.pageInfo.endCursor;
    if (!cursor || seen.has(cursor)) throw Error('cursor');
    seen.add(cursor);
  } while (cursor);
  if (boundId && !existing) return refused('原页面已不存在或无法读取，请先核对店铺。');
  return { ok: true, existing };
}

async function publishShopify(owner, id, input, deps) {
  const o = input || {}, d = deps || {};
  const arr = loadAll();
  const rec = arr.find(x => x.owner === owner && x.id === id);
  if (!rec) return { ok: false, code: 'LANDING_NOT_FOUND', status: 404, msg: '落地页不存在或不属于当前账号' };
  let shopDomain;
  try { shopDomain = core.normalizeShopDomain(o.shopDomain || rec.shopDomain || ''); }
  catch (e) { return { ok: false, code: e.code || 'INVALID_SHOP_DOMAIN', status: 400, msg: '请填写正确的 Shopify 店铺域名，例如 xxx.myshopify.com' }; }
  if (rec.shopDomain && shopDomain !== rec.shopDomain) return refused('请先保存正确的目标店铺。');
  if (o.publish === true && !rec.ctaUrl && rec.status !== 'published') return refused('请填写咨询按钮网址或先发布平台联系页。');
  if (publishing.has(id)) return refused('页面正在推送，请勿重复提交。');
  publishing.add(id);
  try {
    const credential = await (d.vaultResolve || vault.resolve)(owner, shopDomain, { fetchImpl: d.fetchImpl });
    const client = (d.clientFactory || clientLib.createClient)({ shopDomain, accessToken: credential.accessToken, onRefresh: credential.onRefresh, fetchImpl: d.fetchImpl });
    const handle = ('landing-' + rec.publicSlug).slice(0, 250);
    const check = await lookup(client, handle, rec.shopifyPage?.id);
    if (!check.ok) return check;
    const existing = check.existing;
    if (existing?.isPublished && o.publish !== true) return refused('已公开的 Shopify 页面不会因推送草稿而下线，请新建页面或确认更新发布。');
    if (JSON.stringify(get(owner, id)) !== JSON.stringify(rec)) return refused('资料已变化，请刷新后重试。');
    const pageInput = {
      title: rec.title, handle, body: shopifyPageBody(rec), isPublished: o.publish === true,
      metafields: [
        { namespace: 'global', key: 'title_tag', type: 'single_line_text_field', value: rec.seoTitle || rec.title },
        { namespace: 'global', key: 'description_tag', type: 'single_line_text_field', value: rec.seoDescription || rec.subtitle || rec.title }
      ].map(m => ({ ...m, value: m.value.replace(/\s+/g, ' ').trim() }))
    };
    const mutation = existing ? PAGE_UPDATE : PAGE_CREATE;
    const variables = existing ? { id: existing.id, page: pageInput } : { page: pageInput };
    const res = await client.request('/graphql.json', { method: 'POST', body: JSON.stringify({ query: mutation, variables }) });
    const payload = res.json?.data?.[existing ? 'pageUpdate' : 'pageCreate'];
    const page = payload?.page;
    if (res.json?.errors?.length || !Array.isArray(payload?.userErrors) || payload.userErrors.length ||
        !/^gid:\/\/shopify\/Page\/\d+$/.test(page?.id) || (existing && page.id !== existing.id) ||
        page.handle !== handle || page.isPublished !== pageInput.isPublished || page.title !== pageInput.title ||
        page.seoTitle?.value !== pageInput.metafields[0].value || page.seoDescription?.value !== pageInput.metafields[1].value) {
      return refused('未核实页面、公开状态或搜索信息。远端可能已保存，重试前请在 Shopify 核对页面及内容权限。');
    }
    // Never overwrite concurrent work with a copy taken before external I/O.
    const latest = loadAll();
    const current = latest.find(x => x.owner === owner && x.id === id);
    if (!current || JSON.stringify(current) !== JSON.stringify(rec)) return refused('推送期间资料有变动。保留本地新版本，请核对 Shopify 后再操作。');
    current.shopDomain = shopDomain;
    current.shopifyPage = { id: page.id, shopDomain, handle, isPublished: page.isPublished,
      url: 'https://' + shopDomain + '/pages/' + handle,
      adminUrl: 'https://admin.shopify.com/store/' + shopDomain.split('.')[0] + '/pages/' + page.id.split('/').pop(), at: now() };
    current.updatedAt = now();
    saveAll(latest);
    return { ok: true, page: current, shopify: current.shopifyPage };
  } catch (e) {
    return { ...refused('无法核实 Shopify 页面，请检查店铺授权与内容读写权限。'), ...(e.code === 'SHOPIFY_NOT_READY' ? { code: e.code } : {}) };
  } finally { publishing.delete(id); }
}

module.exports = { FILE, templates, list, get, getPublic, getPublicAny, save, publishLocal, remove, buildConfig, render, shopifyPageBody, publishShopify, slugify };
