'use strict';
/* Shopify Admin API client. Credentials are injected per shop and never logged.
   baseUrl is overrideable only for tests/mock; production uses https://<shop>.myshopify.com. */
const core = require('./shopify-core');

function configuredError(what) {
  const e = new Error('Shopify 未配置：' + what);
  e.code = 'SHOPIFY_NOT_CONFIGURED';
  return e;
}

function createClient(opts) {
  const o = opts || {};
  const shopDomain = core.normalizeShopDomain(o.shopDomain);
  const accessToken = String(o.accessToken || '').trim();
  const apiVersion = String(o.apiVersion || '2026-10');
  const baseUrl = String(o.baseUrl || ('https://' + shopDomain)).replace(/\/+$/, '');
  const fetchImpl = o.fetchImpl || global.fetch;
  const timeoutMs = Number(o.timeoutMs || 15000);
  const maxRetries = Number(o.maxRetries == null ? 3 : o.maxRetries);
  const sleep = o.sleep || (ms => new Promise(r => setTimeout(r, ms)));
  if (!accessToken) throw configuredError('缺少商家 Access Token');
  if (typeof fetchImpl !== 'function') throw new Error('fetch 不可用');

  async function request(path, options) {
    const opt = options || {};
    const url = path.startsWith('http') ? path : baseUrl + '/admin/api/' + apiVersion + path;
    let lastErr = null;
    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), timeoutMs);
      let res;
      try {
        res = await fetchImpl(url, {
          method: opt.method || 'GET',
          headers: Object.assign({
            'X-Shopify-Access-Token': accessToken,
            'Content-Type': 'application/json',
            'Accept': 'application/json',
            'Connection': 'close',
          }, opt.headers || {}),
          body: opt.body,
          signal: ctrl.signal,
        });
      } finally { clearTimeout(timer); }
      if (res.status === 429 || res.status === 503) {
        const retryAfter = Number(res.headers.get('retry-after'));
        await sleep(Number.isFinite(retryAfter) && retryAfter >= 0 ? retryAfter * 1000 : core.backoffMs(attempt));
        lastErr = new Error('Shopify HTTP ' + res.status);
        lastErr.code = 'SHOPIFY_RATE_LIMITED';
        continue;
      }
      const text = await res.text();
      let json = null;
      try { json = text ? JSON.parse(text) : null; } catch (e) { json = null; }
      if (res.status < 200 || res.status >= 300) {
        const err = new Error('Shopify HTTP ' + res.status + '，请核对凭证、权限或请求内容');
        err.code = 'SHOPIFY_HTTP_ERROR';
        err.status = res.status;
        throw err;
      }
      return { status: res.status, json, headers: res.headers, text };
    }
    throw lastErr || new Error('Shopify 请求失败');
  }

  async function listAll(path) {
    const out = [];
    let next = path;
    const seen = new Set();
    while (next) {
      if (seen.has(next)) throw new Error('Shopify 分页出现循环：' + next);
      seen.add(next);
      const r = await request(next);
      const json = r.json || {};
      for (const key of Object.keys(json)) {
        if (Array.isArray(json[key])) { out.push(...json[key]); break; }
      }
      const link = r.headers && r.headers.get ? r.headers.get('link') : null;
      const n = core.parseNextLink(link);
      next = n || null;
      if (next && next.startsWith('http')) {
        // Shopify 的 next 是完整 URL；我们的 request 会原样使用。
      }
    }
    return out;
  }

  return {
    shopDomain,
    request,
    listAll,
    listOrders: () => listAll('/orders.json?status=any&limit=250'),
    listProducts: () => listAll('/products.json?limit=250'),
  };
}

module.exports = { createClient, configuredError };
