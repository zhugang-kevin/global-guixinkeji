'use strict';
/* 供应商商品链接/页面 HTML 导入（1688 / Alibaba / 通用公开商品页）
   - 只解析公开页面中实际出现的数据（JSON-LD、Open Graph、meta、标题、图片）；
   - 抓取失败、登录墙、验证码、反爬时如实返回 FETCH_BLOCKED / PARSE_FAILED；
   - 支持用户自行粘贴页面 HTML 作为兜底，不绕过登录、验证码或付费墙；
   - 解析结果只是待商家核对的草稿，不伪造规格、认证、价格或库存。 */
const dns = require('node:dns').promises;
const net = require('node:net');

const MAX_HTML_BYTES = 2 * 1024 * 1024;
const MAX_REDIRECTS = 3;
const MAX_IMAGES = 8;
const USER_AGENT = 'GuixinSupplierImport/1.0 (+https://global.guixinkeji.cn)';

function decodeEntities(s) {
  return String(s == null ? '' : s)
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => { try { return String.fromCodePoint(parseInt(h, 16)); } catch { return ''; } })
    .replace(/&#(\d+);/g, (_, d) => { try { return String.fromCodePoint(parseInt(d, 10)); } catch { return ''; } })
    .replace(/&nbsp;/gi, ' ').replace(/&amp;/gi, '&').replace(/&lt;/gi, '<').replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"').replace(/&apos;|&#39;/gi, "'");
}
function cleanText(s, max) {
  const t = decodeEntities(String(s == null ? '' : s).replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' '))
    .replace(/\s+/g, ' ').trim();
  return max ? t.slice(0, max) : t;
}
function isIp(host) { return net.isIP(host) > 0; }
function isPrivateIp(ip) {
  if (!ip) return true;
  const v = String(ip).toLowerCase();
  if (v.startsWith('::ffff:')) return isPrivateIp(v.slice(7));
  if (net.isIPv4(v)) {
    const p = v.split('.').map(Number);
    if (p.length !== 4 || p.some(x => !Number.isInteger(x) || x < 0 || x > 255)) return true;
    return p[0] === 0 || p[0] === 10 || p[0] === 127 || (p[0] === 169 && p[1] === 254) ||
      (p[0] === 172 && p[1] >= 16 && p[1] <= 31) || (p[0] === 192 && p[1] === 168) ||
      (p[0] === 100 && p[1] >= 64 && p[1] <= 127) || p[0] >= 224;
  }
  if (net.isIPv6(v)) return v === '::1' || v === '::' || /^f[cd]/.test(v) || /^fe80:/.test(v) || /^ff/.test(v);
  return true;
}
async function validateUrl(raw, opts) {
  let u;
  try { u = new URL(String(raw || '').trim()); } catch { return { ok: false, code: 'INVALID_URL', msg: '请输入有效的商品链接（http/https）' }; }
  if (!/^https?:$/.test(u.protocol)) return { ok: false, code: 'INVALID_URL', msg: '只支持 http/https 商品链接' };
  if (u.username || u.password) return { ok: false, code: 'INVALID_URL', msg: '链接不能包含账号密码' };
  const host = u.hostname.toLowerCase().replace(/\.$/, '');
  if (!host || host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) {
    return { ok: false, code: 'SSRF_BLOCKED', msg: '不能抓取本机或内部网络地址' };
  }
  const o = opts || {};
  if (isIp(host)) {
    if (isPrivateIp(host)) return { ok: false, code: 'SSRF_BLOCKED', msg: '不能抓取私有网络地址' };
  } else if (!o.skipDns) {
    let addrs;
    try { addrs = await (o.lookup || dns.lookup)(host, { all: true }); }
    catch { return { ok: false, code: 'DNS_FAILED', msg: '无法解析供应商域名，请检查链接' }; }
    if (!Array.isArray(addrs) || !addrs.length || addrs.some(a => isPrivateIp(a && a.address))) {
      return { ok: false, code: 'SSRF_BLOCKED', msg: '域名解析到私有或不可访问地址，已拒绝' };
    }
  }
  return { ok: true, url: u };
}

function supplierPlatformOf(url) {
  const host = String(url || '').toLowerCase();
  if (/1688\.com/.test(host)) return '1688';
  if (/alibaba\.com/.test(host)) return 'Alibaba';
  if (/aliexpress\./.test(host)) return 'AliExpress';
  if (/taobao\.com/.test(host) || /tmall\.com/.test(host)) return 'Taobao/Tmall';
  if (/made-in-china\.com/.test(host)) return 'Made-in-China';
  return 'generic';
}

function parseJsonLd(html) {
  const out = [];
  const re = /<script\b[^>]*type\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let m;
  while ((m = re.exec(html))) {
    try {
      const parsed = JSON.parse(m[1].replace(/^\s*<!--|-->\s*$/g, ''));
      const walk = v => {
        if (!v) return;
        if (Array.isArray(v)) return v.forEach(walk);
        if (typeof v === 'object') {
          out.push(v);
          if (v['@graph']) walk(v['@graph']);
          if (v.mainEntity) walk(v.mainEntity);
          if (v.itemListElement) walk(v.itemListElement);
        }
      };
      walk(parsed);
    } catch { /* 非法 JSON-LD 忽略，不编造 */ }
  }
  return out;
}
function typeOf(v) {
  const t = v && v['@type'];
  return Array.isArray(t) ? t.map(String) : (t ? [String(t)] : []);
}
function findProduct(nodes) {
  const products = nodes.filter(n => typeOf(n).some(t => /^product$/i.test(t)) || (n && n.offers && n.name));
  if (!products.length) return null;
  // 优先有 name + offers/images 的节点；否则第一个。
  return products.find(p => p.name && (p.offers || p.image)) || products[0];
}
function attrMap(tag) {
  const out = {};
  const re = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g;
  let m;
  while ((m = re.exec(tag))) out[m[1].toLowerCase()] = decodeEntities(m[2] !== undefined ? m[2] : (m[3] !== undefined ? m[3] : m[4]));
  return out;
}
function parseMetas(html) {
  const out = [];
  const re = /<meta\b[^>]*>/gi;
  let m;
  while ((m = re.exec(html))) out.push(attrMap(m[0]));
  return out;
}
function absoluteUrl(v, base) {
  const s = String(v == null ? '' : v).trim();
  if (!s || /^data:/i.test(s)) return '';
  try { const u = new URL(s, base); return /^https?:$/.test(u.protocol) ? u.href : ''; } catch { return ''; }
}
function firstMeta(metas, keys) {
  for (const k of keys) {
    const hit = metas.find(x => String(x.property || x.name || x.itemprop || '').toLowerCase() === k.toLowerCase() && x.content);
    if (hit) return String(hit.content).trim();
  }
  return '';
}
function imageList(value, base) {
  const out = [];
  const push = v => {
    if (!v) return;
    if (typeof v === 'string') { const u = absoluteUrl(v, base); if (u && out.indexOf(u) < 0) out.push(u); return; }
    if (Array.isArray(v)) return v.forEach(push);
    if (typeof v === 'object') return push(v.url || v.contentUrl || v['@id'] || '');
  };
  push(value);
  return out;
}
function extractOffer(product) {
  let offers = product && product.offers;
  if (Array.isArray(offers)) offers = offers[0];
  if (offers && typeof offers === 'object') {
    const priceRaw = offers.price !== undefined ? offers.price : (offers.lowPrice !== undefined ? offers.lowPrice : (offers.priceSpecification && offers.priceSpecification.price));
    const cur = offers.priceCurrency || (offers.priceSpecification && offers.priceSpecification.priceCurrency) || '';
    if (priceRaw !== undefined && priceRaw !== null && priceRaw !== '' && Number.isFinite(Number(priceRaw)) && Number(priceRaw) > 0) {
      return { price: Number(priceRaw), currency: String(cur || '').toUpperCase().slice(0, 3) || null };
    }
  }
  return { price: null, currency: String(product && product.priceCurrency || '').toUpperCase().slice(0, 3) || null };
}
function metaPrice(metas) {
  const raw = firstMeta(metas, ['product:price:amount', 'og:price:amount', 'twitter:data1', 'price']);
  const n = Number(String(raw || '').replace(/[^0-9.]/g, ''));
  const cur = firstMeta(metas, ['product:price:currency', 'og:price:currency', 'twitter:data2', 'priceCurrency']);
  if (Number.isFinite(n) && n > 0) return { price: n, currency: String(cur || '').toUpperCase().slice(0, 3) || null };
  return null;
}

function parseProductHtml(html, sourceUrl) {
  const raw = String(html == null ? '' : html);
  if (!raw.trim()) return { ok: false, code: 'EMPTY_HTML', msg: '页面内容为空' };
  const base = sourceUrl || 'https://example.invalid/';
  const nodes = parseJsonLd(raw);
  const product = findProduct(nodes) || {};
  const metas = parseMetas(raw);
  const ogTitle = firstMeta(metas, ['og:title', 'twitter:title']);
  const ogDesc = firstMeta(metas, ['og:description', 'twitter:description', 'description']);
  const ogImages = [];
  for (const m of metas) {
    if (/^og:image(?::url|:secure_url)?$/i.test(String(m.property || '')) || /^twitter:image$/i.test(String(m.name || ''))) {
      imageList(m.content, base).forEach(u => { if (ogImages.indexOf(u) < 0) ogImages.push(u); });
    }
  }
  const h1Match = raw.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i);
  const titleTag = raw.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i);
  const descriptionTag = firstMeta(metas, ['description', 'description']);
  const keywords = firstMeta(metas, ['keywords']);
  const brandRaw = product.brand && (typeof product.brand === 'string' ? product.brand : product.brand.name);
  const offerLd = extractOffer(product);
  const offerMeta = metaPrice(metas);
  const price = offerLd.price || (offerMeta && offerMeta.price) || null;
  const currency = offerLd.currency || (offerMeta && offerMeta.currency) || null;
  const images = [];
  for (const u of [...imageList(product.image, base), ...ogImages]) {
    if (u && images.indexOf(u) < 0) images.push(u);
    if (images.length >= MAX_IMAGES) break;
  }
  const title = cleanText(product.name || ogTitle || (h1Match && h1Match[1]) || (titleTag && titleTag[1]) || '', 240);
  const desc = cleanText(product.description || ogDesc || descriptionTag || '', 2000);
  if (!title && !desc) return { ok: false, code: 'PARSE_FAILED', msg: '页面里没有找到可识别的商品标题或描述；可能需要登录/验证码，或页面不是商品页。可改为粘贴页面 HTML。', canPasteHtml: true };
  const warnings = [];
  if (!title) warnings.push('未识别到标题，请手动补充');
  if (!desc) warnings.push('未识别到描述，请手动补充真实商品说明');
  if (!images.length) warnings.push('未识别到商品图片链接，请手动上传/粘贴图片');
  if (price === null) warnings.push('未识别到价格，请不要直接上架前填写真实价格');
  const sku = cleanText(product.sku || product.mpn || product.productID || '', 120);
  if (!sku) warnings.push('未识别到源头 SKU，可后续自行填写');
  return {
    ok: true,
    sourceUrl: sourceUrl || '',
    sourcePlatform: supplierPlatformOf(sourceUrl || ''),
    fetchedAt: new Date().toISOString(),
    title, desc, images,
    price, currency: currency || null,
    sku,
    brand: cleanText(brandRaw || '', 120),
    keywords: keywords ? cleanText(keywords, 500) : '',
    warnings,
    note: '数据来自供应商公开页面的结构化/元标签内容，尚未由商家核对；禁止直接宣称认证、销量或价格，请在草稿中逐项核实。'
  };
}

async function fetchHtml(rawUrl, opts) {
  const o = opts || {};
  let current = await validateUrl(rawUrl, o);
  if (!current.ok) return current;
  const fetchImpl = o.fetchImpl || global.fetch;
  const timeoutMs = Math.max(1000, Number(o.timeoutMs) || 12000);
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    let res;
    try {
      res = await fetchImpl(current.url.href, {
        method: 'GET', redirect: 'manual', signal: AbortSignal.timeout(timeoutMs),
        headers: { 'User-Agent': USER_AGENT, Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.5', 'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.7' }
      });
    } catch (e) {
      return { ok: false, code: 'FETCH_FAILED', msg: '抓取供应商页面失败或超时：' + String(e && e.message || e).slice(0, 120), canPasteHtml: true };
    }
    if ([301, 302, 303, 307, 308].includes(res.status)) {
      const loc = res.headers && res.headers.get ? res.headers.get('location') : '';
      if (!loc) return { ok: false, code: 'FETCH_FAILED', msg: '页面跳转缺少目标地址', canPasteHtml: true };
      if (hop === MAX_REDIRECTS) return { ok: false, code: 'TOO_MANY_REDIRECTS', msg: '页面跳转次数过多', canPasteHtml: true };
      let next;
      try { next = new URL(loc, current.url).href; } catch { return { ok: false, code: 'FETCH_FAILED', msg: '跳转地址无效', canPasteHtml: true }; }
      current = await validateUrl(next, o);
      if (!current.ok) return current;
      continue;
    }
    if (!res.ok) {
      const code = [401, 403, 429].includes(res.status) ? 'FETCH_BLOCKED' : 'FETCH_FAILED';
      return { ok: false, code, msg: '供应商页面返回 HTTP ' + res.status + '，可能需要登录、验证码或反爬验证；不会绕过，请使用粘贴页面 HTML 或手动录入。', status: res.status, canPasteHtml: true };
    }
    const ct = res.headers && res.headers.get ? String(res.headers.get('content-type') || '') : '';
    if (ct && !/text\/html|application\/xhtml\+xml/i.test(ct)) return { ok: false, code: 'NOT_HTML', msg: '链接不是 HTML 商品页，无法解析', canPasteHtml: false };
    const len = res.headers && res.headers.get ? Number(res.headers.get('content-length')) : 0;
    if (len && len > MAX_HTML_BYTES) return { ok: false, code: 'TOO_LARGE', msg: '页面超过 2MB 上限，已停止抓取' };
    const html = await res.text();
    if (Buffer.byteLength(html, 'utf8') > MAX_HTML_BYTES) return { ok: false, code: 'TOO_LARGE', msg: '页面超过 2MB 上限，已停止抓取' };
    return { ok: true, html, finalUrl: current.url.href, status: res.status };
  }
  return { ok: false, code: 'TOO_MANY_REDIRECTS', msg: '页面跳转次数过多', canPasteHtml: true };
}

async function importSupplierInput(input, opts) {
  const b = input || {};
  const url = String(b.url || '').trim();
  const htmlInput = typeof b.html === 'string' ? b.html.trim() : '';
  if (htmlInput) {
    if (htmlInput.length > MAX_HTML_BYTES) return { ok: false, code: 'TOO_LARGE', msg: '粘贴的页面内容超过 2MB 上限' };
    if (url) {
      const chk = await validateUrl(url, opts || {});
      if (!chk.ok) return chk;
    }
    const parsed = parseProductHtml(htmlInput, url || '');
    if (!parsed.ok) return parsed;
    return Object.assign({ ok: true, via: 'pasted-html' }, parsed);
  }
  if (!url) return { ok: false, code: 'URL_REQUIRED', msg: '请粘贴供应商商品链接，或选择粘贴页面 HTML' };
  const fetched = await fetchHtml(url, opts);
  if (!fetched.ok) return fetched;
  const parsed = parseProductHtml(fetched.html, fetched.finalUrl);
  if (!parsed.ok) return parsed;
  return Object.assign({ ok: true, via: 'url', finalUrl: fetched.finalUrl }, parsed);
}

module.exports = { parseProductHtml, fetchHtml, importSupplierInput, validateUrl, isPrivateIp, supplierPlatformOf, MAX_HTML_BYTES };
