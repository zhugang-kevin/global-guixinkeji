'use strict';
/* 品牌官网模板（独立于 Shopify 电商站，商品与购买链接跳转 Shopify）。
   服务端渲染多页官网：首页 / 产品系列 / 工厂品控 / 合作场景 / 新闻 / 联系询盘。 */
const fs = require('fs');
const path = require('path');
const DIR = path.join(__dirname, 'official-sites');
const BASE_URL = 'https://global.guixinkeji.cn';

function esc(v) {
  return String(v == null ? '' : v)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}
function safeUrl(v, fallback) {
  const s = String(v == null ? '' : v).trim();
  if (/^(https:\/\/|\/(?!\/)|#)/i.test(s)) return s;
  return fallback || '#';
}
function loadAll() {
  try { const a = JSON.parse(fs.readFileSync(path.join(DIR, 'official-sites-catalog.json'), 'utf8')); return Array.isArray(a) ? a : []; }
  catch (e) { return []; }
}
function list() { return loadAll().map(s => ({ slug: s.slug, name: s.name, industry: s.industry, summary: s.seo && s.seo.description })); }
function get(slug) { return loadAll().find(s => s.slug === slug) || null; }
function basePath(site) { return '/site/' + encodeURIComponent(site.slug); }
function pageUrl(site, page) { return basePath(site) + (page ? '/' + page : ''); }
function absHttp(v) {
  const s = String(v == null ? '' : v).trim();
  if (/^https:\/\//i.test(s)) return s;
  if (/^\/[^/]/.test(s)) return BASE_URL + s;
  return '';
}
function keywordsOf(site) {
  const raw = (site && ((site.seo && site.seo.keywords) || (site.brand && site.brand.keywords))) || [];
  const out = [];
  for (const k of Array.isArray(raw) ? raw : [raw]) {
    const s = String(k || '').trim();
    if (s && out.indexOf(s) < 0) out.push(s);
  }
  return out;
}
function brandName(site) { return (site && site.brand && site.brand.name) || (site && site.name) || ''; }
function jsonLdScript(obj) {
  return '<script type="application/ld+json">' + JSON.stringify(obj).replace(/</g, '\\u003c') + '</script>';
}
function productGraph(site) {
  const orgUrl = BASE_URL + basePath(site);
  const orgName = brandName(site);
  const canonical = BASE_URL + pageUrl(site, 'products');
  const listId = canonical + '#product-list';
  const brandId = orgUrl + '#brand';
  const shopRoot = absHttp((site.brand || {}).shopUrl);
  const products = Array.isArray(site.products) ? site.products : [];
  const rows = products.map((p, i) => {
    const sku = String(p.sku || ('item-' + (i + 1)));
    const localUrl = canonical + '#' + encodeURIComponent(sku);
    const shopUrl = absHttp(p.shopUrl) || shopRoot;
    const url = shopUrl || localUrl;
    const image = absHttp(p.image);
    const node = {
      '@type': 'Product', '@id': url + '#product', name: p.title, sku,
      description: p.desc || '', category: p.category || site.industry || 'Products',
      brand: { '@type': 'Brand', '@id': brandId, name: orgName },
      url
    };
    if (image) node.image = image;
    const keywords = [p.title, p.series, p.spec].filter(Boolean);
    if (keywords.length) node.keywords = keywords.join(', ');
    if (p.spec) node.additionalProperty = { '@type': 'PropertyValue', name: 'Specification', value: p.spec };
    return { node, localUrl };
  });
  return {
    listId,
    brandNode: Object.assign({ '@type': 'Brand', '@id': brandId, name: orgName, url: orgUrl }, shopRoot ? { sameAs: [shopRoot] } : {}),
    productNodes: rows.map(r => r.node),
    itemList: {
      '@type': 'ItemList', '@id': listId, name: orgName + ' product catalogue',
      numberOfItems: rows.length,
      itemListElement: rows.map((r, i) => {
        const item = { '@type': 'ListItem', position: i + 1, name: r.node.name, url: r.node.url, item: { '@id': r.node['@id'] } };
        return item;
      })
    }
  };
}
function orgNode(site, description) {
  const orgUrl = BASE_URL + basePath(site);
  const orgName = brandName(site);
  const br = site.brand || {};
  const lang = site.lang || 'zh-CN';
  const node = {
    '@type': 'Organization', '@id': orgUrl + '#organization', name: orgName, url: orgUrl,
    description: (site.seo && site.seo.description) || description || '', inLanguage: lang,
    contactPoint: { '@type': 'ContactPoint', contactType: 'sales', url: orgUrl + '/contact' }
  };
  if (br.legalName) node.legalName = String(br.legalName);
  if (br.alternateName) node.alternateName = br.alternateName;
  const logo = absHttp(br.logo);
  if (logo) node.logo = { '@type': 'ImageObject', url: logo };
  const sameAs = [];
  const shopUrl = absHttp(br.shopUrl);
  if (shopUrl) sameAs.push(shopUrl);
  for (const u of Array.isArray(br.sameAs) ? br.sameAs : [br.sameAs]) {
    const a = absHttp(u);
    if (a && sameAs.indexOf(a) < 0) sameAs.push(a);
  }
  if (sameAs.length) node.sameAs = sameAs;
  const keywords = keywordsOf(site);
  if (keywords.length) node.knowsAbout = keywords;
  const series = Array.isArray(site.series) ? site.series : [];
  if (series.length) {
    node.hasOfferCatalog = {
      '@type': 'OfferCatalog', '@id': orgUrl + '#catalog', name: orgName + ' product catalogue', url: orgUrl + '/products',
      itemListElement: series.map(s => ({
        '@type': 'OfferCatalog', name: s.title, description: s.desc || '',
        url: orgUrl + '/products#series-' + encodeURIComponent(String(s.key || ''))
      }))
    };
  }
  return node;
}

const PAGES = [
  { key: '', label: 'Home' },
  { key: 'products', label: 'Products' },
  { key: 'manufacturing', label: 'Quality' },
  { key: 'scenarios', label: 'Partners' },
  { key: 'news', label: 'Journal' },
  { key: 'contact', label: 'Contact' }
];
function labelOf(site, key) { const m = (site && site.pageLabels) || {}; return m[key] || (PAGES.find(p => p.key === key) || {}).label || key; }

const CSS = `
*,*::before,*::after{box-sizing:border-box}html{scroll-behavior:smooth;-webkit-text-size-adjust:100%}
body{margin:0;background:var(--os-bg);color:var(--os-ink);font-family:"Inter","Segoe UI","PingFang SC","Microsoft YaHei",sans-serif;line-height:1.65;overflow-x:hidden}
img{max-width:100%;display:block}a{color:inherit;text-decoration:none}button,input,textarea,select{font:inherit}
.os-serif{font-family:Georgia,"Noto Serif SC","Songti SC",serif}
.os-wrap{width:min(1240px,100% - 48px);margin:0 auto}
.os-topline{background:#050608;color:#8f96a3;font-size:11px;letter-spacing:.08em}
.os-topline-in{display:flex;justify-content:space-between;gap:16px;padding:9px 0;text-transform:uppercase}
.os-header{position:sticky;top:0;z-index:40;background:color-mix(in srgb,var(--os-bg) 86%,transparent);backdrop-filter:blur(18px);border-bottom:1px solid var(--os-line)}
.os-header-in{display:flex;align-items:center;gap:28px;min-height:78px}
.os-brand{display:flex;align-items:center;gap:11px;font-weight:850;letter-spacing:.14em;font-size:17px;color:#fff;white-space:nowrap}
.os-brand-mark{width:34px;height:34px;border-radius:50%;border:1px solid var(--os-accent);display:inline-flex;align-items:center;justify-content:center;color:var(--os-accent);font-size:15px;font-family:Georgia,serif}
.os-nav{display:flex;align-items:center;gap:25px;margin-left:14px}
.os-nav a{font-size:13px;color:var(--os-muted);padding:5px 0;position:relative;transition:color .2s}
.os-nav a:hover,.os-nav a.active{color:#fff}
.os-nav a.active::after{content:"";position:absolute;left:0;right:0;bottom:-3px;height:1px;background:var(--os-accent)}
.os-header-cta{margin-left:auto;display:flex;align-items:center;gap:10px}
.os-btn{display:inline-flex;align-items:center;justify-content:center;gap:8px;border:1px solid transparent;border-radius:2px;padding:12px 20px;font-size:13px;font-weight:750;letter-spacing:.03em;cursor:pointer;transition:background .2s,color .2s,border-color .2s,transform .2s}
.os-btn:hover{transform:translateY(-1px)}
.os-btn.gold{background:var(--os-accent);color:#0a0c10}
.os-btn.gold:hover{background:#fff}
.os-btn.line{border-color:var(--os-line);color:var(--os-ink);background:transparent}
.os-btn.line:hover{border-color:var(--os-accent);color:var(--os-accent)}
.os-btn.dark{background:#0b0d12;color:var(--os-ink);border-color:rgba(255,255,255,.16)}
.os-burger{display:none;width:40px;height:38px;border:1px solid var(--os-line);background:transparent;color:var(--os-ink);font-size:18px;cursor:pointer}
@media(max-width:980px){.os-nav{display:none;position:absolute;left:0;right:0;top:100%;background:var(--os-bg);border-bottom:1px solid var(--os-line);flex-direction:column;align-items:stretch;gap:0;padding:8px 24px 16px}.os-nav.open{display:flex}.os-nav a{padding:12px 0;border-bottom:1px solid var(--os-line);font-size:14px}.os-burger{display:inline-flex;align-items:center;justify-content:center}.os-header-cta .os-btn.line{display:none}}
.os-hero{position:relative;padding:78px 0 74px;overflow:hidden}
.os-hero::before{content:"";position:absolute;width:640px;height:640px;right:-190px;top:-230px;border-radius:50%;background:radial-gradient(circle,rgba(215,179,106,.16),transparent 66%);pointer-events:none}
.os-hero::after{content:"";position:absolute;left:-180px;bottom:-260px;width:520px;height:520px;border-radius:50%;background:radial-gradient(circle,rgba(101,230,255,.11),transparent 66%);pointer-events:none}
.os-hero-grid{position:relative;display:grid;grid-template-columns:1.04fr .96fr;gap:56px;align-items:center}
.os-kicker{display:inline-flex;align-items:center;gap:9px;font-size:10.5px;font-weight:800;letter-spacing:.18em;text-transform:uppercase;color:var(--os-accent);margin-bottom:22px}
.os-kicker::before{content:"";width:26px;height:1px;background:var(--os-accent)}
.os-hero h1{font-family:Georgia,"Noto Serif SC",serif;font-weight:500;font-size:clamp(2.7rem,5.5vw,5rem);line-height:1.03;letter-spacing:-.025em;margin:0 0 22px;color:#fff}
.os-hero h1 em{font-style:italic;color:var(--os-accent)}
.os-hero p.lead{color:var(--os-muted);font-size:16px;line-height:1.8;max-width:560px;margin:0 0 30px}
.os-actions{display:flex;flex-wrap:wrap;gap:12px}
.os-metrics{display:flex;flex-wrap:wrap;gap:28px;margin-top:42px;padding-top:24px;border-top:1px solid var(--os-line)}
.os-metric strong{display:block;font-family:Georgia,serif;font-size:26px;color:#fff;line-height:1.1;margin-bottom:4px}
.os-metric span{font-size:11px;color:var(--os-muted);letter-spacing:.04em}
.os-visual{position:relative;min-height:560px}
.os-visual-main{position:absolute;right:0;top:0;width:76%;aspect-ratio:4/5;border-radius:4px;overflow:hidden;background:#f3e6d8;border:1px solid var(--os-line);box-shadow:0 30px 80px rgba(0,0,0,.45)}
.os-visual-main img{width:100%;height:100%;object-fit:cover}
.os-visual-sub{position:absolute;left:0;bottom:0;width:44%;aspect-ratio:4/4.7;border-radius:4px;overflow:hidden;background:#f3e6d8;border:1px solid rgba(255,255,255,.18);box-shadow:0 24px 60px rgba(0,0,0,.5)}
.os-visual-sub img{width:100%;height:100%;object-fit:cover}
.os-visual-tag{position:absolute;left:50%;top:48%;transform:translate(-15%,0);z-index:2;background:rgba(10,12,16,.84);backdrop-filter:blur(12px);border:1px solid rgba(215,179,106,.45);padding:13px 17px;border-radius:2px}
.os-visual-tag strong{display:block;font-family:Georgia,serif;font-size:22px;color:#fff;line-height:1.1}
.os-visual-tag span{font-size:10.5px;color:var(--os-muted);letter-spacing:.06em}
.os-strip{border-top:1px solid var(--os-line);border-bottom:1px solid var(--os-line);background:rgba(255,255,255,.018)}
.os-strip-in{display:grid;grid-template-columns:repeat(4,minmax(0,1fr))}
.os-strip-item{padding:22px 20px;border-right:1px solid var(--os-line);font-size:12px;color:var(--os-muted);display:flex;gap:10px;align-items:center}
.os-strip-item:last-child{border-right:0}
.os-strip-item b{display:block;color:#fff;font-size:12.5px;letter-spacing:.03em}
.os-strip-num{font-family:Georgia,serif;color:var(--os-accent);font-size:18px;flex:none}
.os-sec{padding:92px 0}
.os-sec.soft{background:rgba(255,255,255,.018);border-top:1px solid var(--os-line);border-bottom:1px solid var(--os-line)}
.os-sec-head{display:flex;justify-content:space-between;align-items:flex-end;gap:30px;margin-bottom:42px}
.os-sec-head h2{font-family:Georgia,"Noto Serif SC",serif;font-weight:500;font-size:clamp(2rem,3.7vw,3.1rem);line-height:1.08;letter-spacing:-.025em;margin:0;color:#fff;max-width:650px}
.os-sec-head p{color:var(--os-muted);font-size:14px;line-height:1.75;max-width:390px;margin:0}
.os-series{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:16px}
.os-series-card{display:flex;flex-direction:column;border:1px solid var(--os-line);border-radius:3px;overflow:hidden;background:var(--os-panel);transition:border-color .25s,transform .25s}
.os-series-card:hover{border-color:rgba(215,179,106,.55);transform:translateY(-4px)}
.os-series-media{aspect-ratio:1/1.05;background:#f3e6d8;overflow:hidden}
.os-series-media img{width:100%;height:100%;object-fit:cover;transition:transform .5s}
.os-series-card:hover .os-series-media img{transform:scale(1.045)}
.os-series-body{padding:20px;display:flex;flex-direction:column;gap:9px;flex:1}
.os-series-body small{font-size:10px;font-weight:800;letter-spacing:.16em;text-transform:uppercase;color:var(--os-accent)}
.os-series-body h3{font-family:Georgia,serif;font-weight:500;font-size:21px;margin:0;color:#fff}
.os-series-body p{font-size:12.5px;line-height:1.65;color:var(--os-muted);margin:0;flex:1}
.os-arrow{font-size:11.5px;font-weight:750;letter-spacing:.06em;color:var(--os-accent)}
.os-story{display:grid;grid-template-columns:.95fr 1.05fr;gap:64px;align-items:center}
.os-story-img{position:relative;aspect-ratio:4/4.6;overflow:hidden;border-radius:3px;background:#f3e6d8;border:1px solid var(--os-line)}
.os-story-img img{width:100%;height:100%;object-fit:cover}
.os-story-badge{position:absolute;left:18px;bottom:18px;background:rgba(10,12,16,.82);border:1px solid var(--os-line);padding:12px 15px;font-size:11px;color:var(--os-muted);backdrop-filter:blur(10px)}
.os-story-badge strong{display:block;color:#fff;font-size:15px;font-family:Georgia,serif}
.os-story h2{font-family:Georgia,serif;font-weight:500;font-size:clamp(2rem,3.4vw,2.9rem);line-height:1.12;margin:0 0 18px;color:#fff}
.os-story p{color:var(--os-muted);font-size:14.5px;line-height:1.8;margin:0 0 14px;max-width:560px}
.os-checks{display:grid;grid-template-columns:1fr 1fr;gap:14px 20px;margin:24px 0 28px}
.os-check{display:flex;gap:10px;font-size:12.5px;color:#cdd5e0;line-height:1.55}
.os-check::before{content:"—";color:var(--os-accent);flex:none}
.os-process{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:0;border:1px solid var(--os-line);border-radius:3px;overflow:hidden;background:var(--os-panel)}
.os-step{padding:24px 20px;border-right:1px solid var(--os-line)}
.os-step:last-child{border-right:0}
.os-step em{font-style:normal;font-family:Georgia,serif;color:var(--os-accent);font-size:14px;display:block;margin-bottom:20px}
.os-step h3{font-size:14.5px;margin:0 0 8px;color:#fff}
.os-step p{font-size:11.5px;line-height:1.65;color:var(--os-muted);margin:0}
.os-quality-grid{display:grid;grid-template-columns:1fr 1fr;gap:18px;margin-top:22px}
.os-quality-card{border:1px solid var(--os-line);padding:24px;background:rgba(255,255,255,.018)}
.os-quality-card h3{font-family:Georgia,serif;font-weight:500;font-size:20px;margin:0 0 10px;color:#fff}
.os-quality-card p{font-size:13px;line-height:1.75;color:var(--os-muted);margin:0}
.os-quote{border-left:1px solid var(--os-accent);padding:8px 0 8px 22px;margin:26px 0 0;font-family:Georgia,serif;font-size:19px;line-height:1.5;color:#fff;max-width:680px}
.os-scenes{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:16px}
.os-scene{border:1px solid var(--os-line);padding:26px 22px;background:var(--os-panel);display:flex;flex-direction:column;gap:10px;min-height:230px}
.os-scene small{font-size:10px;letter-spacing:.14em;color:var(--os-accent);font-weight:800;text-transform:uppercase}
.os-scene h3{font-family:Georgia,serif;font-weight:500;font-size:22px;margin:0;color:#fff}
.os-scene p{font-size:12.5px;line-height:1.7;color:var(--os-muted);margin:0;flex:1}
.os-news{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:18px}
.os-news-card{border:1px solid var(--os-line);padding:26px 22px;background:var(--os-panel);display:flex;flex-direction:column;gap:11px;transition:border-color .2s,transform .2s}
.os-news-card:hover{border-color:rgba(215,179,106,.5);transform:translateY(-3px)}
.os-news-meta{font-size:10.5px;letter-spacing:.1em;color:var(--os-accent);text-transform:uppercase;font-weight:750}
.os-news-card h3{font-family:Georgia,serif;font-weight:500;font-size:21px;line-height:1.25;margin:0;color:#fff}
.os-news-card p{font-size:12.5px;line-height:1.7;color:var(--os-muted);margin:0;flex:1}
.os-cta-band{padding:72px 0;border-top:1px solid var(--os-line);border-bottom:1px solid var(--os-line);background:linear-gradient(120deg,rgba(215,179,106,.12),transparent 55%)}
.os-cta-in{display:flex;align-items:center;justify-content:space-between;gap:30px;flex-wrap:wrap}
.os-cta-in h2{font-family:Georgia,serif;font-weight:500;font-size:clamp(2rem,3.4vw,2.9rem);line-height:1.12;margin:0;color:#fff}
.os-cta-in p{color:var(--os-muted);font-size:13.5px;margin:8px 0 0;max-width:520px}
.os-page-hero{padding:76px 0 58px;border-bottom:1px solid var(--os-line);position:relative;overflow:hidden}
.os-page-hero::before{content:"";position:absolute;width:520px;height:520px;right:-160px;top:-240px;border-radius:50%;background:radial-gradient(circle,rgba(215,179,106,.14),transparent 66%)}
.os-page-hero h1{font-family:Georgia,serif;font-weight:500;font-size:clamp(2.4rem,5vw,4.2rem);line-height:1.04;letter-spacing:-.025em;margin:0 0 16px;color:#fff}
.os-page-hero p{color:var(--os-muted);font-size:15.5px;line-height:1.8;max-width:640px;margin:0}
.os-filter{display:flex;flex-wrap:wrap;gap:9px;margin-top:24px}
.os-chip{border:1px solid var(--os-line);border-radius:999px;padding:7px 13px;font-size:11.5px;color:var(--os-muted)}
a.os-chip:hover{border-color:var(--os-accent);color:var(--os-accent)}
.os-dir-list{list-style:none;margin:8px 0 0;padding:0;display:flex;flex-direction:column;gap:6px}
.os-dir-list a{font-size:12px;color:var(--os-accent)}
.os-dir-list a:hover{color:#fff}
.os-prod-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:18px}
.os-prod{display:flex;flex-direction:column;border:1px solid var(--os-line);background:var(--os-panel);overflow:hidden;border-radius:3px;transition:border-color .2s,transform .2s}
.os-prod:hover{border-color:rgba(215,179,106,.5);transform:translateY(-4px)}
.os-prod-media{aspect-ratio:4/4.4;background:#f3e6d8;overflow:hidden}
.os-prod-media img{width:100%;height:100%;object-fit:cover}
.os-prod-body{padding:18px 19px 20px;display:flex;flex-direction:column;gap:8px;flex:1}
.os-prod-body small{font-size:10px;font-weight:800;letter-spacing:.14em;color:var(--os-accent);text-transform:uppercase}
.os-prod-body h2{font-family:Georgia,serif;font-weight:500;font-size:19px;line-height:1.25;margin:0;color:#fff}
.os-prod-body p{font-size:12.5px;line-height:1.65;color:var(--os-muted);margin:0;flex:1}
.os-prod-foot{display:flex;justify-content:space-between;align-items:center;gap:10px;padding-top:12px;border-top:1px solid var(--os-line);margin-top:6px;font-size:11.5px;color:var(--os-muted)}
.os-prod-foot a{color:var(--os-accent);font-weight:750}
.os-contact-grid{display:grid;grid-template-columns:.85fr 1.15fr;gap:54px;align-items:start}
.os-contact-info h2{font-family:Georgia,serif;font-weight:500;font-size:clamp(1.9rem,3.3vw,2.7rem);line-height:1.12;margin:0 0 16px;color:#fff}
.os-contact-info p{color:var(--os-muted);font-size:14px;line-height:1.8;margin:0 0 14px}
.os-contact-list{display:flex;flex-direction:column;gap:13px;margin-top:24px}
.os-contact-list div{border-top:1px solid var(--os-line);padding-top:13px;font-size:12.5px;color:var(--os-muted)}
.os-contact-list b{display:block;color:#fff;font-size:12.5px;margin-bottom:3px}
.os-form{border:1px solid var(--os-line);background:var(--os-panel);padding:26px;border-radius:3px}
.os-form-grid{display:grid;grid-template-columns:1fr 1fr;gap:13px}
.os-field{display:flex;flex-direction:column;gap:6px}.os-field.full{grid-column:1/-1}
.os-field label{font-size:11.5px;color:var(--os-muted);font-weight:700;letter-spacing:.02em}
.os-field input,.os-field textarea,.os-field select{width:100%;border:1px solid var(--os-line);border-radius:2px;background:#0b0e14;color:var(--os-ink);padding:11px 12px;outline:none}
.os-field input:focus,.os-field textarea:focus,.os-field select:focus{border-color:var(--os-accent)}
.os-field textarea{min-height:120px;resize:vertical}
.os-hp{position:absolute;left:-9999px;width:1px;height:1px;opacity:0;overflow:hidden}
.os-consent{display:flex;gap:8px;align-items:flex-start;font-size:11.5px;color:var(--os-muted);margin:12px 0 4px}
.os-form-msg{display:none;margin-top:12px;border:1px solid var(--os-line);padding:11px 13px;font-size:12.5px}
.os-form-msg.ok{display:block;border-color:rgba(120,220,150,.5);color:#b9f6c9}
.os-form-msg.bad{display:block;border-color:rgba(255,120,140,.5);color:#ffc4cf}
.os-footer{border-top:1px solid var(--os-line);padding:58px 0 0;background:#060709}
.os-footer-grid{display:grid;grid-template-columns:1.4fr .8fr .8fr 1fr;gap:36px;padding-bottom:36px}
.os-footer h4{font-size:11px;letter-spacing:.14em;text-transform:uppercase;color:#fff;margin:0 0 14px}
.os-footer p{font-size:12px;line-height:1.75;color:var(--os-muted);margin:0 0 12px;max-width:330px}
.os-footer ul{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:8px;font-size:12px;color:var(--os-muted)}
.os-footer a:hover{color:var(--os-accent)}
.os-footer-bottom{border-top:1px solid var(--os-line);padding:16px 0 22px;display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap;font-size:10.5px;color:#747c8a}
@media(max-width:1020px){.os-series,.os-prod-grid{grid-template-columns:repeat(2,minmax(0,1fr))}.os-scenes,.os-news{grid-template-columns:repeat(2,minmax(0,1fr))}.os-hero-grid,.os-story,.os-contact-grid{grid-template-columns:1fr;gap:36px}.os-visual{min-height:480px;max-width:520px;width:100%}.os-process{grid-template-columns:repeat(3,minmax(0,1fr))}.os-step{border-bottom:1px solid var(--os-line)}.os-footer-grid{grid-template-columns:repeat(2,minmax(0,1fr))}}
@media(max-width:620px){.os-wrap{width:min(100% - 30px,1240px)}.os-hero{padding:48px 0 44px}.os-sec{padding:58px 0}.os-sec-head{flex-direction:column;align-items:flex-start;gap:12px;margin-bottom:28px}.os-series,.os-prod-grid,.os-scenes,.os-news,.os-quality-grid,.os-form-grid,.os-process{grid-template-columns:1fr}.os-step{border-right:0}.os-metrics{gap:18px 22px}.os-topline-in span:last-child{display:none}.os-strip-in{grid-template-columns:repeat(2,minmax(0,1fr))}.os-strip-item:nth-child(2){border-right:0}.os-visual{min-height:360px}.os-visual-main{width:80%}.os-visual-sub{width:46%}.os-actions .os-btn{width:100%}.os-checks{grid-template-columns:1fr}.os-footer-grid{grid-template-columns:1fr}.os-cta-in{align-items:flex-start}}
@media(prefers-reduced-motion:reduce){*,*::before,*::after{animation-duration:.001ms!important;transition-duration:.001ms!important;scroll-behavior:auto!important}}
`;

function themeVars(site) {
  const p = site.palette || {};
  return `--os-bg:${esc(p.bg || '#0a0c10')};--os-panel:${esc(p.panel || '#12151c')};--os-ink:${esc(p.ink || '#f3efe6')};--os-muted:${esc(p.muted || '#98a0ae')};--os-accent:${esc(p.accent || '#d7b36a')};--os-accent2:${esc(p.accent2 || '#65e6ff')};--os-line:${esc(p.line || 'rgba(243,239,230,.14)')};`;
}

function header(site, active) {
  const b = basePath(site);
  const links = PAGES.map(p => `<a href="${b + (p.key ? '/' + p.key : '')}"${p.key === active ? ' class="active"' : ''}>${esc(labelOf(site, p.key))}</a>`).join('');
  return `<div class="os-topline"><div class="os-wrap os-topline-in"><span>${esc(site.topline || '')}</span><span>${esc(site.toplineRight || '')}</span></div></div>
<header class="os-header"><div class="os-wrap os-header-in">
<a class="os-brand" href="${b}"><span class="os-brand-mark">${esc((site.brand || {}).mark || 'C')}</span>${esc((site.brand || {}).name || site.name)}</a>
<nav class="os-nav" id="osNav">${links}</nav>
<div class="os-header-cta"><a class="os-btn line" href="${esc(safeUrl((site.brand || {}).shopUrl, '#'))}" target="_blank" rel="noopener">${esc((site.brand || {}).shopLabel || 'Shop Online')}</a><button class="os-burger" type="button" aria-label="Open menu" id="osBurger">☰</button></div>
</div></header>`;
}

function footer(site) {
  const b = basePath(site);
  const br = site.brand || {};
  return `<footer class="os-footer"><div class="os-wrap">
<div class="os-footer-grid">
<div><a class="os-brand" href="${b}" style="margin-bottom:14px"><span class="os-brand-mark">${esc(br.mark || 'C')}</span>${esc(br.name || site.name)}</a><p>${esc(site.footerDesc || '')}</p><p><a class="os-btn line" href="${esc(safeUrl(br.shopUrl, '#'))}" target="_blank" rel="noopener">${esc(br.shopLabel || 'Shop Online')} →</a></p></div>
<div><h4>Official Site</h4><ul>${PAGES.map(p => `<li><a href="${b + (p.key ? '/' + p.key : '')}">${esc(labelOf(site, p.key))}</a></li>`).join('')}</ul></div>
<div><h4>Product Series</h4><ul>${(site.series || []).map(s => `<li><a href="${b}/products#${esc(s.key)}">${esc(s.title)}</a></li>`).join('')}</ul></div>
<div><h4>Shop & Enquiries</h4><ul><li><a href="${esc(safeUrl(br.shopUrl, '#'))}" target="_blank" rel="noopener">Online Store (Shopify)</a></li><li><a href="${b}/contact">Business & Channel Enquiries</a></li><li><a href="/lp">More Landing Page Templates</a></li></ul></div>
</div>
<div class="os-footer-bottom"><span>© ${new Date().getFullYear()} ${esc(br.name || site.name)} · ${esc(site.industry || '')}</span><span>${esc(site.footerNote || '')}</span><span style="font-size:11px;opacity:.72">Website template by Guixin Technology platform · brand, product facts and prices belong to the merchant.</span></div>
</div></footer>`;
}

function pageShell(site, pageKey, title, description, bodyHtml, options) {
  const br = site.brand || {};
  const opts = options || {};
  const canonical = BASE_URL + pageUrl(site, pageKey);
  const orgUrl = BASE_URL + basePath(site);
  const orgName = br.name || site.name;
  const lang = site.lang || 'zh-CN';
  const pageType = pageKey === 'products' ? 'CollectionPage' : (pageKey === 'contact' ? 'ContactPage' : (pageKey === 'news' ? 'Blog' : (pageKey === 'manufacturing' ? 'AboutPage' : 'WebPage')));
  const keywords = keywordsOf(site);
  const pageNode = Object.assign({
    '@type': pageType, '@id': canonical + '#webpage', url: canonical, name: title, description, inLanguage: lang,
    isPartOf: { '@id': orgUrl + '#website' }, about: { '@id': orgUrl + '#organization' }
  }, keywords.length ? { keywords: keywords.join(', ') } : {}, opts.pageNode || {});
  const graph = [
    orgNode(site, description),
    { '@type': 'WebSite', '@id': orgUrl + '#website', name: orgName, url: orgUrl, inLanguage: lang, publisher: { '@id': orgUrl + '#organization' } },
    pageNode,
    { '@type': 'BreadcrumbList', '@id': canonical + '#breadcrumb', itemListElement: [
      { '@type': 'ListItem', position: 1, name: 'Home', item: orgUrl },
      { '@type': 'ListItem', position: 2, name: labelOf(site, pageKey), item: canonical }
    ] }
  ];
  for (const node of Array.isArray(opts.extraGraph) ? opts.extraGraph : []) {
    if (node) graph.push(node);
  }
  const ld = jsonLdScript({ '@context': 'https://schema.org', '@graph': graph });
  const heroImage = site.hero && site.hero.image;
  const fallbackImage = (site.products && site.products[0] && site.products[0].image) || (site.manufacturing && site.manufacturing.image);
  const ogImage = heroImage || fallbackImage ? new URL(safeUrl(heroImage || fallbackImage), BASE_URL).href : '';
  const js = `<script>(function(){var b=document.getElementById('osBurger'),n=document.getElementById('osNav');if(b&&n){b.addEventListener('click',function(){n.classList.toggle('open');});}})();</script>`;
  return `<!doctype html><html lang="${esc(lang)}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title><meta name="description" content="${esc(description)}">${keywords.length ? `<meta name="keywords" content="${esc(keywords.join(', '))}">` : ''}<meta name="robots" content="index,follow,max-image-preview:large"><meta name="author" content="${esc(orgName)}"><link rel="canonical" href="${canonical}">
<link rel="alternate" hreflang="${esc(lang)}" href="${canonical}"><link rel="alternate" hreflang="x-default" href="${canonical}">
<meta property="og:site_name" content="${esc(orgName)}"><meta property="og:title" content="${esc(title)}"><meta property="og:description" content="${esc(description)}"><meta property="og:type" content="${pageKey === 'news' ? 'article' : 'website'}"><meta property="og:url" content="${canonical}"><meta name="twitter:card" content="${ogImage ? 'summary_large_image' : 'summary'}"><meta name="twitter:title" content="${esc(title)}"><meta name="twitter:description" content="${esc(description)}">${ogImage ? `<meta property="og:image" content="${esc(ogImage)}"><meta name="twitter:image" content="${esc(ogImage)}">` : ''}<meta name="theme-color" content="${esc((site.palette || {}).bg || '#0a0c10')}">
${ld}<style>${CSS}</style></head><body style="${themeVars(site)}">${header(site, pageKey)}<main>${bodyHtml}</main>${footer(site)}${js}</body></html>`;
}

function renderHome(site) {
  const h = site.hero || {}, br = site.brand || {};
  const series = (site.series || []).map(s => `<a class="os-series-card" href="${basePath(site)}/products#series-${esc(s.key)}"><div class="os-series-media"><img src="${esc(safeUrl(s.image))}" alt="${esc(s.imageAlt || s.title)}" loading="lazy"></div><div class="os-series-body"><small>${esc(s.eyebrow || '')}</small><h3>${esc(s.title)}</h3><p>${esc(s.desc || '')}</p><span class="os-arrow">Explore series →</span></div></a>`).join('');
  const strip = (site.strip || []).map((x, i) => `<div class="os-strip-item"><span class="os-strip-num">0${i + 1}</span><span><b>${esc(x.title)}</b>${esc(x.desc)}</span></div>`).join('');
  const process = (site.process || []).map((x, i) => `<div class="os-step"><em>0${i + 1}</em><h3>${esc(x.title)}</h3><p>${esc(x.desc)}</p></div>`).join('');
  const scenes = (site.scenarios || []).map(s => `<div class="os-scene"><small>${esc(s.tag || '')}</small><h3>${esc(s.title)}</h3><p>${esc(s.desc)}</p></div>`).join('');
  const news = (site.news || []).slice(0, 3).map(n => `<a class="os-news-card" href="${basePath(site)}/news#${esc(n.id)}"><span class="os-news-meta">${esc(n.date)} · ${esc(n.tag)}</span><h3>${esc(n.title)}</h3><p>${esc(n.excerpt)}</p><span class="os-arrow">Read article →</span></a>`).join('');
  const productCount = (site.products || []).length;
  const body = `
<section class="os-hero"><div class="os-wrap os-hero-grid">
<div><span class="os-kicker">${esc(h.eyebrow || '')}</span><h1>${esc(h.title || '')}<br><em>${esc(h.accent || '')}</em></h1><p class="lead">${esc(h.subtitle || '')}</p>
<div class="os-actions"><a class="os-btn gold" href="${esc(safeUrl(h.primaryUrl, '#products'))}">${esc(h.primaryLabel || 'Explore the range')}</a><a class="os-btn line" href="${basePath(site)}/manufacturing">${esc(h.secondaryLabel || 'Quality & process')}</a></div>
<div class="os-metrics">${(h.metrics || []).map(m => `<div class="os-metric"><strong>${esc(m.value)}</strong><span>${esc(m.label)}</span></div>`).join('')}</div></div>
<div class="os-visual"><div class="os-visual-main"><img src="${esc(safeUrl(h.image))}" alt="${esc(h.imageAlt || '')}" fetchpriority="high"></div><div class="os-visual-sub"><img src="${esc(safeUrl(h.image2))}" alt="${esc(h.image2Alt || '')}" loading="lazy"></div><div class="os-visual-tag"><strong>${esc(h.tagValue || '240W')}</strong><span>${esc(h.tagLabel || 'PD 3.1 Fast Charging')}</span></div></div>
</div></section>
<section class="os-strip"><div class="os-wrap os-strip-in">${strip}</div></section>
<section class="os-sec" id="series"><div class="os-wrap"><div class="os-sec-head"><div><span class="os-kicker">PRODUCT SERIES</span><h2>Four focused ranges,<br>built around real routines.</h2></div><div><p>${esc(site.seriesIntro || '')}</p><p style="margin-top:12px"><a class="os-arrow" href="${basePath(site)}/products">View all ${productCount} models →</a></p></div></div><div class="os-series">${series}</div></div></section>
<section class="os-sec soft"><div class="os-wrap os-story"><div class="os-story-img"><img src="${esc(safeUrl((site.story || {}).image))}" alt="${esc((site.story || {}).imageAlt || '')}" loading="lazy"><div class="os-story-badge"><strong>${esc((site.story || {}).badgeTitle || '')}</strong>${esc((site.story || {}).badgeText || '')}</div></div><div><span class="os-kicker">BRAND STATEMENT</span><h2>${esc((site.story || {}).title || '')}</h2>${((site.story || {}).paragraphs || []).map(p => `<p>${esc(p)}</p>`).join('')}<div class="os-checks">${((site.story || {}).checks || []).map(c => `<div class="os-check">${esc(c)}</div>`).join('')}</div><a class="os-btn gold" href="${basePath(site)}/products">${esc((site.story || {}).ctaLabel || 'View all products')} →</a></div></div></section>
<section class="os-sec"><div class="os-wrap"><div class="os-sec-head"><div><span class="os-kicker">MANUFACTURING & QUALITY</span><h2>Quality in every step,<br>from material to dispatch.</h2></div><a class="os-btn line" href="${basePath(site)}/manufacturing">Explore quality →</a></div><div class="os-process">${process}</div></div></section>
<section class="os-sec soft"><div class="os-wrap"><div class="os-sec-head"><div><span class="os-kicker">WHO WE WORK WITH</span><h2>Built for these partners.</h2></div><p>${esc(site.scenariosIntro || '')}</p></div><div class="os-scenes">${scenes}</div></div></section>
<section class="os-sec"><div class="os-wrap"><div class="os-sec-head"><div><span class="os-kicker">JOURNAL</span><h2>Practical guides to<br>charging and data cables.</h2></div><a class="os-btn line" href="${basePath(site)}/news">All articles →</a></div><div class="os-news">${news}</div></div></section>
<section class="os-cta-band"><div class="os-wrap os-cta-in"><div><h2>${esc(site.ctaTitle || 'Ready to work together?')}</h2><p>${esc(site.ctaDesc || '')}</p></div><div class="os-actions"><a class="os-btn gold" href="${basePath(site)}/contact">${esc(site.ctaLabel || 'Contact us')} →</a><a class="os-btn line" href="${esc(safeUrl(br.shopUrl, '#'))}" target="_blank" rel="noopener">${esc(br.shopLabel || 'Shop Online')}</a></div></div></section>`;
  return pageShell(site, '', (site.seo && site.seo.title) || (site.name + ' Official Site'), (site.seo && site.seo.description) || '', body);
}

function renderProducts(site) {
  const products = Array.isArray(site.products) ? site.products : [];
  const seriesList = Array.isArray(site.series) ? site.series : [];
  const orgName = brandName(site);
  const shopRoot = safeUrl((site.brand || {}).shopUrl, '#');
  const graph = productGraph(site);
  const list = products.map(p => {
    const sku = String(p.sku || '');
    const link = safeUrl(p.shopUrl, shopRoot);
    return `<article class="os-prod" id="${esc(sku)}"><div class="os-prod-media"><img src="${esc(safeUrl(p.image))}" alt="${esc(p.imageAlt || p.title)}" loading="lazy"></div><div class="os-prod-body"><small>${esc(p.series || '')}${sku ? ' · ' + esc(sku) : ''}</small><h2>${esc(p.title)}</h2><p>${esc(p.desc)}</p><div class="os-prod-foot"><span>${esc(p.spec || '')}</span><a href="${esc(link)}" target="_blank" rel="noopener" aria-label="View ${esc(p.title)} in store">View ${esc(p.title)} in store →</a></div></div></article>`;
  }).join('');
  const seriesNav = seriesList.map(s => `<a class="os-chip" href="#series-${esc(s.key)}">${esc(s.title)}</a>`).join('');
  const seriesDirectory = seriesList.map(s => {
    const matching = products.filter(p => String(p.series || '').indexOf(String(s.title || '')) >= 0);
    const links = matching.map(p => `<li><a href="#${esc(p.sku)}">${esc(p.title)}</a></li>`).join('');
    return `<article class="os-quality-card" id="series-${esc(s.key)}"><h3>${esc(s.title)}</h3><p>${esc(s.desc || '')}</p>${links ? `<ul class="os-dir-list">${links}</ul>` : ''}</article>`;
  }).join('');
  const faq = [];
  if (seriesList.length) faq.push({ q: `What ${orgName} product series are available?`, a: seriesList.map(s => `${s.title}: ${String(s.desc || '').replace(/[.]+$/, '')}`).join('. ') + '.' });
  if (products.length) faq.push({ q: `Where can I buy ${orgName} products?`, a: `Retail orders, payment and shipping are handled by the separate ${orgName} Shopify store. Each of the ${products.length} models on this page links to its store listing.` });
  if (site.manufacturing && site.manufacturing.quote) faq.push({ q: `Does ${orgName} claim certifications?`, a: site.manufacturing.quote });
  if (Array.isArray(site.scenarios) && site.scenarios.length) faq.push({ q: `Does ${orgName} support wholesale, distribution or project enquiries?`, a: site.scenarios.map(s => `${s.title}: ${String(s.desc || '').replace(/[.]+$/, '')}`).join('. ') + '. See the Partners page for details.' });
  const faqHtml = faq.length ? `<section class="os-sec soft" id="faq"><div class="os-wrap"><div class="os-sec-head"><div><span class="os-kicker">QUICK ANSWERS</span><h2>Product questions, answered.</h2></div><p>Short answers based on the product and quality information on this site.</p></div><div class="os-quality-grid">${faq.map(x => `<div class="os-quality-card"><h3>${esc(x.q)}</h3><p>${esc(x.a)}</p></div>`).join('')}</div></div></section>` : '';
  const faqLd = faq.length ? { '@type': 'FAQPage', '@id': BASE_URL + pageUrl(site, 'products') + '#faq', mainEntity: faq.map(x => ({ '@type': 'Question', name: x.q, acceptedAnswer: { '@type': 'Answer', text: x.a } })) } : null;
  const extraGraph = [graph.brandNode, graph.itemList].concat(graph.productNodes, faqLd ? [faqLd] : []);
  const body = `<section class="os-page-hero"><div class="os-wrap"><span class="os-kicker">PRODUCTS</span><h1>Product series and models.</h1><p>Use this official site to explore positioning, specifications and materials. Orders, payment, shipping and after-sales are handled by the separate Shopify store — click “View in store” on any model to continue. <a href="${basePath(site)}/manufacturing" style="color:var(--os-accent)">Quality process</a> · <a href="${basePath(site)}/scenarios" style="color:var(--os-accent)">Wholesale &amp; partners</a> · <a href="${basePath(site)}/news" style="color:var(--os-accent)">Cable guides</a></p><div class="os-filter">${seriesNav}</div></div></section>
<section class="os-sec" style="padding-bottom:42px"><div class="os-wrap"><div class="os-sec-head"><div><span class="os-kicker">FIND BY SERIES</span><h2>Browse the range by use.</h2></div><p>Charging power, digital display, USB4 data and portable formats are grouped so buyers can compare categories before picking a model.</p></div><div class="os-quality-grid">${seriesDirectory}</div></div></section>
<section class="os-sec" id="all-products" style="padding-top:36px"><div class="os-wrap"><div class="os-sec-head"><div><span class="os-kicker">ALL MODELS</span><h2>${products.length} models in the range.</h2></div><p>Every model lists its series, key specification and direct link to the Shopify store.</p></div><div class="os-prod-grid">${list}</div></div></section>${faqHtml}`;
  return pageShell(site, 'products', 'Products | ' + orgName, site.productsSeo || 'Explore phone data cables: 240W fast charging, digital display, USB4 and travel-ready designs.', body, {
    pageNode: { mainEntity: { '@id': graph.listId } },
    extraGraph
  });
}

function renderManufacturing(site) {
  const m = site.manufacturing || {};
  const process = (m.steps || []).map((x, i) => `<div class="os-step"><em>0${i + 1}</em><h3>${esc(x.title)}</h3><p>${esc(x.desc)}</p></div>`).join('');
  const cards = (m.cards || []).map(c => `<div class="os-quality-card"><h3>${esc(c.title)}</h3><p>${esc(c.desc)}</p></div>`).join('');
  const checks = (m.checks || []).map(c => `<div class="os-check">${esc(c)}</div>`).join('');
  const body = `<section class="os-page-hero"><div class="os-wrap"><span class="os-kicker">MANUFACTURING & QUALITY</span><h1>${esc(m.title || 'Quality & Process')}</h1><p>${esc(m.subtitle || '')}</p></div></section>
<section class="os-sec"><div class="os-wrap"><div class="os-sec-head"><div><span class="os-kicker">PROCESS</span><h2>A clear standard at every step.</h2></div><p>${esc(m.processIntro || '')}</p></div><div class="os-process">${process}</div></div></section>
<section class="os-sec soft"><div class="os-wrap os-story"><div class="os-story-img"><img src="${esc(safeUrl(m.image))}" alt="${esc(m.imageAlt || '')}" loading="lazy"><div class="os-story-badge"><strong>${esc(m.badgeTitle || '')}</strong>${esc(m.badgeText || '')}</div></div><div><span class="os-kicker">QUALITY CONTROL</span><h2>${esc(m.qualityTitle || 'Details you can inspect.')}</h2><p>${esc(m.qualityDesc || '')}</p><div class="os-checks">${checks}</div><blockquote class="os-quote">${esc(m.quote || '')}</blockquote></div></div></section>
<section class="os-sec"><div class="os-wrap"><div class="os-sec-head"><div><span class="os-kicker">DOCUMENTS & TRUST</span><h2>Documents you can verify.</h2></div><p>${esc(m.docsIntro || '')}</p></div><div class="os-quality-grid">${cards}</div></div></section>`;
  return pageShell(site, 'manufacturing', 'Quality | ' + ((site.brand || {}).name || site.name), m.seo || m.subtitle || '', body);
}

function renderScenarios(site) {
  const list = (site.scenarios || []).map(s => `<div class="os-scene"><small>${esc(s.tag || '')}</small><h3>${esc(s.title)}</h3><p>${esc(s.desc)}</p><span class="os-arrow" style="margin-top:8px">${esc(s.note || '')}</span></div>`).join('');
  const body = `<section class="os-page-hero"><div class="os-wrap"><span class="os-kicker">SCENARIOS</span><h1>${esc(site.scenariosTitle || 'Partnership scenarios')}</h1><p>${esc(site.scenariosIntro || '')}</p></div></section>
<section class="os-sec"><div class="os-wrap"><div class="os-scenes">${list}</div></div></section>
<section class="os-cta-band"><div class="os-wrap os-cta-in"><div><h2>Have a specific project or sourcing need?</h2><p>Share your market, product interest and expected volume. We will reply with practical next steps based on verified information.</p></div><a class="os-btn gold" href="${basePath(site)}/contact">Send an enquiry →</a></div></section>`;
  return pageShell(site, 'scenarios', 'Partners | ' + ((site.brand || {}).name || site.name), site.scenariosIntro || '', body);
}

function renderNews(site) {
  const canonical = BASE_URL + pageUrl(site, 'news');
  const orgUrl = BASE_URL + basePath(site);
  const orgName = brandName(site);
  const lang = site.lang || 'zh-CN';
  const articles = (site.news || []).map(n => `<article class="os-news-card" id="${esc(n.id)}" style="gap:14px"><span class="os-news-meta">${esc(n.date)} · ${esc(n.tag)}</span><h3>${esc(n.title)}</h3><p style="font-size:13.5px">${esc(n.excerpt)}</p>${(n.body || []).slice(1).map(b => `<p style="font-size:13px">${esc(b)}</p>`).join('')}</article>`).join('');
  const posts = (site.news || []).map(n => ({
    '@type': 'BlogPosting', '@id': canonical + '#' + encodeURIComponent(String(n.id || '')), url: canonical + '#' + encodeURIComponent(String(n.id || '')),
    headline: n.title, description: n.excerpt || '', articleBody: [n.excerpt || ''].concat(Array.isArray(n.body) ? n.body : []).filter(Boolean).join('\n\n'),
    datePublished: n.date || undefined, inLanguage: lang, articleSection: n.tag || undefined,
    author: { '@type': 'Organization', '@id': orgUrl + '#organization', name: orgName, url: orgUrl },
    publisher: { '@id': orgUrl + '#organization' }, isPartOf: { '@id': canonical + '#webpage' }, mainEntityOfPage: canonical + '#' + encodeURIComponent(String(n.id || ''))
  }));
  const body = `<section class="os-page-hero"><div class="os-wrap"><span class="os-kicker">JOURNAL</span><h1>News & buying guides.</h1><p>Practical cable knowledge for buyers and consumers: charging standards, data rates, materials and use cases. Content is based on published specifications and does not replace test reports or certification documents.</p><div class="os-filter"><a class="os-chip" href="${basePath(site)}/products">View product catalogue →</a><a class="os-chip" href="${basePath(site)}/manufacturing">Quality & documents →</a></div></div></section>
<section class="os-sec"><div class="os-wrap"><div class="os-news" style="grid-template-columns:1fr;gap:18px">${articles}</div></div></section>
<section class="os-cta-band"><div class="os-wrap os-cta-in"><div><h2>Need the matching model?</h2><p>Compare the full ${orgName} range and open the Shopify store listing for the model you need.</p></div><a class="os-btn gold" href="${basePath(site)}/products">Browse all products →</a></div></section>`;
  return pageShell(site, 'news', 'Journal | ' + orgName, 'Phone data cable buying guides and industry notes.', body, { extraGraph: posts });
}

function renderContact(site) {
  const c = site.contact || {};
  const formJs = `<script>(function(){var f=document.getElementById('osLeadForm');if(!f)return;var msg=document.getElementById('osLeadMsg'),btn=document.getElementById('osLeadBtn');f.addEventListener('submit',function(e){e.preventDefault();var body={name:f.name.value.trim(),email:f.email.value.trim(),market:f.market.value.trim(),category:f.category.value,shopDomain:f.shopDomain.value.trim(),needs:f.needs.value.trim(),consent:f.consent.checked,website:f.website.value};if(!body.consent){msg.className='os-form-msg bad';msg.textContent='Please tick the consent box first.';return;}btn.disabled=true;btn.textContent='Sending…';fetch('/api/delivery/intake',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}).then(function(r){return r.json().then(function(j){return {s:r.status,b:j};});}).then(function(r){if(r.s===201&&r.b&&r.b.ok){f.reset();msg.className='os-form-msg ok';msg.textContent='Enquiry submitted. We will reply within 1 business day.';}else{msg.className='os-form-msg bad';msg.textContent=(r.b&&(r.b.msg||r.b.code))||'Submission failed. Please try again.';}}).catch(function(){msg.className='os-form-msg bad';msg.textContent='Network error. Please try again.';}).then(function(){btn.disabled=false;btn.textContent='Send enquiry';});});})();</script>`;
  const body = `<section class="os-page-hero"><div class="os-wrap"><span class="os-kicker">CONTACT</span><h1>${esc(c.title || 'Contact us')}</h1><p>${esc(c.subtitle || '')}</p></div></section>
<section class="os-sec"><div class="os-wrap os-contact-grid"><div class="os-contact-info"><h2>Business, distribution and sample enquiries.</h2><p>${esc(c.desc || '')}</p><div class="os-contact-list">${(c.points || []).map(p => `<div><b>${esc(p.title)}</b>${esc(p.desc)}</div>`).join('')}</div><p style="margin-top:22px;font-size:12px">${esc(site.footerNote || '')}</p></div>
<form class="os-form" id="osLeadForm" novalidate><div class="os-form-grid">
<div class="os-field"><label for="os_name">Name / Company *</label><input id="os_name" name="name" maxlength="80" required placeholder="e.g. Alex / Acme Trading"></div>
<div class="os-field"><label for="os_email">Email *</label><input id="os_email" name="email" type="email" maxlength="120" required placeholder="name@company.com"></div>
<div class="os-field"><label for="os_market">Target Market *</label><input id="os_market" name="market" maxlength="80" required placeholder="e.g. United States / Europe"></div>
<div class="os-field"><label for="os_interest">Product interest</label><select id="os_interest" name="interest">${(site.series || []).map(s => `<option value="${esc(s.title)}">${esc(s.title)}</option>`).join('')}<option value="Other / General">Other / General</option></select></div>
<div class="os-field full"><label for="os_needs">Requirements</label><textarea id="os_needs" name="needs" maxlength="2000" placeholder="Products, target market, estimated quantity or partnership model"></textarea></div>
</div><input type="hidden" name="category" value="${esc(c.category || site.industry || '3C / Phone Cables')}"><div class="os-hp"><label>Website<input name="website" tabindex="-1" autocomplete="off"></label></div>
<label class="os-consent"><input type="checkbox" name="consent" id="os_consent"><span>I agree that Guixin Technology may contact me by email about this product or partnership enquiry. My information is used only for this conversation.</span></label>
<button class="os-btn gold" id="osLeadBtn" type="submit" style="width:100%;margin-top:10px">Send enquiry</button><div class="os-form-msg" id="osLeadMsg" role="status"></div></form></div></section>${formJs}`;
  return pageShell(site, 'contact', 'Contact | ' + ((site.brand || {}).name || site.name), c.subtitle || '', body);
}

function renderPage(site, page) {
  const key = String(page || '').replace(/^\/+|\/+$/g, '');
  if (key === '') return renderHome(site);
  if (key === 'products') return renderProducts(site);
  if (key === 'manufacturing') return renderManufacturing(site);
  if (key === 'scenarios') return renderScenarios(site);
  if (key === 'news') return renderNews(site);
  if (key === 'contact') return renderContact(site);
  return null;
}

function renderGallery() {
  const rows = list();
  const cards = rows.map(site => {
    const full = get(site.slug);
    const p = (full && full.palette) || {};
    return `<a class="osg-card" href="/site/${esc(site.slug)}" style="--card-bg:${esc(p.bg || '#090b10')};--card-accent:${esc(p.accent || '#d7b36a')};--card-ink:${esc(p.ink || '#f3efe6')};--card-muted:${esc(p.muted || '#98a0ae')}">
      <span class="osg-tag">${esc(site.industry || 'Brand official site')}</span>
      <h3>${esc(site.name || site.slug)}</h3>
      <p>${esc(site.summary || '')}</p>
      <b>Preview template →</b>
    </a>`;
  }).join('');
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>品牌官网模板库 · 规芯科技</title>
<meta name="description" content="规芯科技品牌官网模板库：多页品牌官网模板示例，商品购买链接跳转商家 Shopify 店铺。">
<meta name="robots" content="index,follow,max-image-preview:large">
<meta name="author" content="规芯科技">
<link rel="canonical" href="${BASE_URL}/site">
<link rel="alternate" hreflang="zh-CN" href="${BASE_URL}/site">
<link rel="alternate" hreflang="x-default" href="${BASE_URL}/site">
<meta property="og:title" content="品牌官网模板库 · 规芯科技"><meta property="og:description" content="规芯科技品牌官网模板库：多页品牌官网模板示例，商品购买链接跳转商家 Shopify 店铺。"><meta property="og:type" content="website"><meta property="og:url" content="${BASE_URL}/site"><meta property="og:image" content="${BASE_URL}/assets/logo-300.png"><meta name="twitter:card" content="summary">
<script type="application/ld+json">${JSON.stringify({ '@context': 'https://schema.org', '@graph': [
  { '@type': 'Organization', '@id': BASE_URL + '/#organization', name: '规芯科技', legalName: '江西规芯智能科技有限公司', url: BASE_URL + '/', description: '面向 Shopify 独立站的第三方跨境电商服务平台。', alternateName: ['上饶规芯科技', 'Guixin Technology', 'Jiangxi Guixin Intelligent Technology Co., Ltd.'], knowsAbout: ['Shopify app development', 'cross-border e-commerce', 'product content operations', 'search and AI visibility', 'logistics', 'payment and settlement', 'China 9610 customs declaration'], sameAs: ['https://guixinkeji.cn'] },
  { '@type': 'CollectionPage', '@id': BASE_URL + '/site#webpage', url: BASE_URL + '/site', name: '品牌官网模板库', description: '规芯科技品牌官网模板库。', isPartOf: { '@id': BASE_URL + '/#website' } }
] }).replace(/</g, '\\u003c')}</script>
<style>
*{box-sizing:border-box}body{margin:0;background:#080b10;color:#eef2f6;font-family:Inter,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif;line-height:1.65}
a{color:inherit;text-decoration:none}.osg-wrap{width:min(1180px,100% - 32px);margin:0 auto}.osg-head{padding:56px 0 26px}.osg-kicker{font:700 12px/1 ui-monospace,monospace;letter-spacing:.14em;color:#d7b36a;text-transform:uppercase}.osg-head h1{font-size:clamp(30px,5vw,52px);line-height:1.08;margin:14px 0 12px}.osg-head p{color:#9aa6b2;max-width:720px}.osg-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:18px;padding-bottom:60px}
.osg-card{display:flex;flex-direction:column;gap:10px;min-height:260px;border:1px solid rgba(255,255,255,.14);border-radius:18px;padding:24px;background:linear-gradient(150deg,var(--card-bg),#111821);color:var(--card-ink)}
.osg-card:hover{border-color:var(--card-accent);transform:translateY(-2px)}.osg-card .osg-tag{font:700 11px/1 ui-monospace,monospace;letter-spacing:.1em;text-transform:uppercase;color:var(--card-accent)}.osg-card h3{font-size:22px;margin:0}.osg-card p{color:var(--card-muted);font-size:13px;margin:0;flex:1}.osg-card b{font-size:13px;color:var(--card-accent)}
.osg-note{margin:18px 0 0;padding:14px 16px;border:1px solid rgba(255,255,255,.12);border-radius:10px;color:#9aa6b2;font-size:12px}.osg-foot{border-top:1px solid rgba(255,255,255,.1);padding:22px 0 34px;color:#7f8b99;font-size:12px}
@media(max-width:820px){.osg-grid{grid-template-columns:1fr}}
</style></head><body><main class="osg-wrap"><section class="osg-head"><span class="osg-kicker">BRAND OFFICIAL SITE TEMPLATES</span><h1>品牌官网模板库</h1><p>多页品牌官网模板示例：展示品牌、产品系列、品控流程、合作场景与联系询盘；商品购买链接跳转商家 Shopify 店铺。</p><div class="osg-note">模板示例中的品牌、产品与价格属于对应商家；平台提供模板与建站能力，不代替商家作产品声明。</div></section>
<section class="osg-grid">${cards || '<p>当前还没有官网模板。</p>'}</section></main><footer class="osg-foot"><div class="osg-wrap">© ${new Date().getFullYear()} 规芯科技 · <a href="/lp">行业落地页模板</a> · <a href="/growth-system">增长系统</a> · <a href="/">外贸系统</a></div></footer></body></html>`;
}

module.exports = { list, get, renderPage, renderGallery, pageUrl, PAGES };
