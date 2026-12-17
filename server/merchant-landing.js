'use strict';
/* 商家自助落地页：选行业模板 → 填真实资料 → 生成平台托管页 → 可发布到 Shopify 页面。
   页面 SEO/OG/FAQ JSON-LD 继承自模板渲染器；不编造商家产品参数或认证。 */
const crypto = require('crypto');
const store = require('./store');
const landingPages = require('./landing-pages');
const core = require('./shopify-core');
const vault = require('./shopify-vault');
const clientLib = require('./shopify-client');
const BASE_URL = 'https://global.guixinkeji.cn';
const FILE = 'merchant_landings.json';

function loadAll() { const a = store.load(FILE, []); return Array.isArray(a) ? a : []; }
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
  if (allowLocalUpload && /^\/uploads\/[a-zA-Z0-9/_.-]+$/.test(s)) return s;
  try { const u = new URL(s); return u.protocol === 'https:' && !u.username && !u.password ? u.href : ''; } catch (e) { return ''; }
}
function templates() { return landingPages.list(); }
function list(owner) { return loadAll().filter(x => x.owner === owner).slice().reverse(); }
function get(owner, id) { return loadAll().find(x => x.owner === owner && x.id === id) || null; }
function getPublic(slug) {
  const row = loadAll().find(x => x.publicSlug === slug && x.status === 'published');
  return row || null;
}
function getPublicAny(slug) { return loadAll().find(x => x.publicSlug === slug) || null; }

function normalizeFaqs(input) {
  const rows = Array.isArray(input) ? input : [];
  return rows.map(x => ({ q: cleanSlice(x && x.q, 180), a: cleanSlice(x && x.a, 800) })).filter(x => x.q && x.a).slice(0, 12);
}

function save(owner, input) {
  if (!owner) return { ok: false, code: 'OWNER_REQUIRED', msg: '缺少商家账号' };
  const b = input || {};
  const tpl = landingPages.get(String(b.templateSlug || ''));
  if (!tpl) return { ok: false, code: 'LANDING_TEMPLATE_REQUIRED', msg: '请选择有效的行业模板' };
  const arr = loadAll();
  const existing = b.id ? arr.find(x => x.id === b.id && x.owner === owner) : null;
  if (b.id && !existing) return { ok: false, code: 'LANDING_NOT_FOUND', msg: '落地页不存在或不属于当前账号' };
  const brandName = cleanSlice(b.brandName || (existing && existing.brandName) || tpl.brand && tpl.brand.name || 'Your Brand', 80);
  const title = cleanSlice(b.title || (existing && existing.title) || tpl.hero && tpl.hero.title || 'Your headline', 140);
  const subtitle = cleanSlice(b.subtitle || (existing && existing.subtitle) || tpl.hero && tpl.hero.subtitle || '', 600);
  const explicitSlug = slugify(b.publicSlug || (existing && existing.publicSlug) || '');
  const brandSlug = slugify(brandName);
  const publicSlug = explicitSlug || ((brandSlug ? brandSlug + '-' : '') + tpl.slug + '-' + crypto.randomBytes(2).toString('hex')).slice(0, 60);
  if (!publicSlug) return { ok: false, code: 'LANDING_SLUG_INVALID', msg: '页面网址短名必须包含英文字母或数字' };
  if (arr.some(x => x.publicSlug === publicSlug && x.id !== (existing && existing.id))) return { ok: false, code: 'LANDING_SLUG_TAKEN', msg: '这个页面网址已被使用，请换一个短名' };
  let shopDomain = existing && existing.shopDomain || '';
  if (b.shopDomain !== undefined) {
    const rawShop = clean(b.shopDomain);
    if (rawShop) {
      try { shopDomain = core.normalizeShopDomain(rawShop); }
      catch (e) { return { ok: false, code: 'INVALID_SHOP_DOMAIN', msg: 'Shopify 店铺域名必须是 xxx.myshopify.com' }; }
    } else shopDomain = '';
  }
  const rawImage = clean(b.imageUrl !== undefined ? b.imageUrl : ((existing && existing.imageUrl) || ''));
  const imageUrl = safeHttpUrl(rawImage, true);
  if (rawImage && !imageUrl) return { ok: false, code: 'LANDING_URL_INVALID', msg: '主图地址必须是 https 公网地址或以 /uploads/ 开头' };
  const rawCta = clean(b.ctaUrl !== undefined ? b.ctaUrl : ((existing && existing.ctaUrl) || ''));
  const ctaUrl = safeHttpUrl(rawCta, false);
  if (rawCta && !ctaUrl) return { ok: false, code: 'LANDING_URL_INVALID', msg: '按钮链接必须是 https 公网地址，或留空使用默认留资表单' };
  const ctaLabel = cleanSlice(b.ctaLabel || (existing && existing.ctaLabel) || 'Contact us', 40);
  const seoTitle = cleanSlice(b.seoTitle || (existing && existing.seoTitle) || (title + ' | ' + brandName), 70);
  const seoDescription = cleanSlice(b.seoDescription || (existing && existing.seoDescription) || subtitle || tpl.seo && tpl.seo.description || '', 200);
  const faqs = b.faqs !== undefined ? normalizeFaqs(b.faqs) : (existing && existing.faqs) || [];
  const record = existing || { id: 'LDP-' + crypto.randomBytes(5).toString('hex'), owner, status: 'draft', createdAt: now() };
  Object.assign(record, {
    templateSlug: tpl.slug, publicSlug, brandName, title, subtitle, imageUrl, ctaLabel, ctaUrl,
    seoTitle, seoDescription, faqs, shopDomain, status: existing ? existing.status : 'draft',
    updatedAt: now()
  });
  if (!existing) arr.push(record);
  saveAll(arr);
  return { ok: true, page: record, previewPath: '/l/' + record.publicSlug };
}

function publishLocal(owner, id) {
  const arr = loadAll();
  const rec = arr.find(x => x.owner === owner && x.id === id);
  if (!rec) return { ok: false, code: 'LANDING_NOT_FOUND', status: 404, msg: '落地页不存在或不属于当前账号' };
  rec.status = 'published';
  rec.publishedAt = now();
  rec.updatedAt = now();
  saveAll(arr);
  return { ok: true, page: rec, url: BASE_URL + '/l/' + rec.publicSlug };
}

function remove(owner, id) {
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
  const cfg = JSON.parse(JSON.stringify(tpl));
  const brand = cfg.brand || {};
  brand.name = rec.brandName || brand.name;
  brand.mark = (rec.brandName || brand.name || 'B').slice(0, 1);
  cfg.brand = brand;
  cfg.slug = rec.publicSlug;
  const hero = cfg.hero || {};
  hero.title = rec.title || hero.title || '';
  hero.accent = '';
  hero.subtitle = rec.subtitle || '';
  if (rec.imageUrl) { hero.image = rec.imageUrl; hero.imageAlt = rec.brandName || rec.title || 'Product image'; }
  hero.ctaPrimary = { label: rec.ctaLabel || 'Contact us', href: rec.ctaUrl || '#lead' };
  cfg.hero = hero;
  cfg.seo = { title: rec.seoTitle || rec.title, description: rec.seoDescription || rec.subtitle || '' };
  const lead = cfg.lead || {};
  lead.title = 'Contact ' + (rec.brandName || 'us');
  lead.desc = rec.subtitle || lead.desc || '';
  cfg.lead = lead;
  if (rec.faqs && rec.faqs.length) cfg.faqs = rec.faqs;
  // 模板里的展示商品图片/具体型号属于示例品牌；商家未提供自己的图片时用图形占位，避免冒充商家产品。
  if (cfg.showcase && cfg.showcase.items) {
    cfg.showcase.items = cfg.showcase.items.map((item, i) => {
      if (i === 0 && rec.imageUrl) return Object.assign({}, item, { image: rec.imageUrl, imageAlt: rec.title || item.imageAlt, title: rec.title || item.title, desc: rec.subtitle || item.desc });
      return Object.assign({}, item, { image: '', imageAlt: rec.title || item.imageAlt, title: rec.title || item.title, desc: rec.subtitle || item.desc });
    });
  }
  return cfg;
}

function render(rec) {
  const cfg = buildConfig(rec);
  if (!cfg) return null;
  const path = '/l/' + encodeURIComponent(rec.publicSlug);
  return landingPages.renderTemplate(cfg, { canonical: BASE_URL + path, path, homeHref: path, merchant: true });
}

function shopifyPageBody(rec) {
  const url = BASE_URL + '/l/' + encodeURIComponent(rec.publicSlug);
  const title = esc(rec.title || rec.brandName || '');
  const sub = esc(rec.subtitle || '');
  const ctaLabel = esc(rec.ctaLabel || 'Contact us');
  const ctaUrl = esc(safeHttpUrl(rec.ctaUrl, false) || url);
  const img = rec.imageUrl ? '<p><img src="' + esc(rec.imageUrl) + '" alt="' + esc(rec.title || rec.brandName || '') + '"></p>' : '';
  const faqs = (rec.faqs || []).map(f => '<h3>' + esc(f.q) + '</h3><p>' + esc(f.a) + '</p>').join('');
  return '<div class="landing-page">' +
    '<h1>' + title + '</h1>' +
    '<p>' + sub + '</p>' + img +
    '<p><a class="button" href="' + ctaUrl + '">' + ctaLabel + '</a></p>' +
    faqs +
    '<p><a href="' + esc(url) + '" rel="noopener">View full interactive landing page</a></p>' +
    '</div>';
}

const PAGES_QUERY = 'query LandingPagesLookup { pages(first: 100) { nodes { id handle title } } }';
const PAGE_CREATE = 'mutation CreateLandingPage($page: PageCreateInput!) { pageCreate(page: $page) { page { id handle title isPublished seo { title description } } userErrors { field message } } }';
const PAGE_UPDATE = 'mutation UpdateLandingPage($id: ID!, $page: PageUpdateInput!) { pageUpdate(id: $id, page: $page) { page { id handle title isPublished seo { title description } } userErrors { field message } } }';

async function publishShopify(owner, id, input, deps) {
  const o = input || {}, d = deps || {};
  const arr = loadAll();
  const rec = arr.find(x => x.owner === owner && x.id === id);
  if (!rec) return { ok: false, code: 'LANDING_NOT_FOUND', status: 404, msg: '落地页不存在或不属于当前账号' };
  let shopDomain;
  try { shopDomain = core.normalizeShopDomain(o.shopDomain || rec.shopDomain || ''); }
  catch (e) { return { ok: false, code: e.code || 'INVALID_SHOP_DOMAIN', status: 400, msg: '请填写正确的 Shopify 店铺域名，例如 xxx.myshopify.com' }; }
  try {
    const credential = await (d.vaultResolve || vault.resolve)(owner, shopDomain, { fetchImpl: d.fetchImpl });
    const client = (d.clientFactory || clientLib.createClient)({ shopDomain, accessToken: credential.accessToken, fetchImpl: d.fetchImpl });
    const handle = ('landing-' + rec.publicSlug).slice(0, 250);
    const listRes = await client.request('/graphql.json', { method: 'POST', body: JSON.stringify({ query: PAGES_QUERY }) });
    if (listRes.json && listRes.json.errors) return { ok: false, code: 'SHOPIFY_PAGES_FAILED', msg: '读取 Shopify 页面失败' };
    const nodes = (listRes.json && listRes.json.data && listRes.json.data.pages && listRes.json.data.pages.nodes) || [];
    const existing = nodes.find(p => String(p.handle || '').toLowerCase() === handle);
    const pageInput = {
      title: rec.seoTitle || rec.title || rec.brandName || 'Landing page',
      handle,
      body: shopifyPageBody(rec),
      isPublished: o.publish === true,
      seo: { title: (rec.seoTitle || rec.title || rec.brandName || '').slice(0, 70), description: (rec.seoDescription || rec.subtitle || '').slice(0, 200) }
    };
    const mutation = existing ? PAGE_UPDATE : PAGE_CREATE;
    const variables = existing ? { id: existing.id, page: pageInput } : { page: pageInput };
    const res = await client.request('/graphql.json', { method: 'POST', body: JSON.stringify({ query: mutation, variables }) });
    const payload = res.json && res.json.data && (res.json.data.pageCreate || res.json.data.pageUpdate);
    if (res.json && res.json.errors || !payload || (payload.userErrors || []).length || !payload.page || !payload.page.id) {
      return { ok: false, code: 'LANDING_PUBLISH_FAILED', msg: 'Shopify 页面写入失败：' + String(((payload && payload.userErrors && payload.userErrors[0] && payload.userErrors[0].message) || (res.json && res.json.errors && res.json.errors[0] && res.json.errors[0].message) || '请检查 write_content 权限')).slice(0, 200) };
    }
    if (o.publish === true) {
      rec.status = 'published';
      rec.publishedAt = rec.publishedAt || now();
    }
    rec.shopDomain = shopDomain;
    const pageNum = String(payload.page.id || '').match(/(\d+)\s*$/);
    rec.shopifyPage = { id: payload.page.id, handle: payload.page.handle, isPublished: payload.page.isPublished === true, url: 'https://' + shopDomain + '/pages/' + payload.page.handle, adminUrl: pageNum ? ('https://admin.shopify.com/store/' + shopDomain.split('.')[0] + '/pages/' + pageNum[1]) : '', at: now() };
    rec.updatedAt = now();
    saveAll(arr);
    return { ok: true, page: rec, shopify: rec.shopifyPage };
  } catch (e) {
    return { ok: false, code: e.code === 'SHOPIFY_NOT_READY' ? 'SHOPIFY_NOT_READY' : 'LANDING_PUBLISH_FAILED', status: 409, msg: String(e.message || e).slice(0, 200) };
  }
}

module.exports = { FILE, templates, list, get, getPublic, getPublicAny, save, publishLocal, remove, buildConfig, render, shopifyPageBody, publishShopify, slugify };
