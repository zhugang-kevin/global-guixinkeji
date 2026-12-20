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
  let accessToken = String(o.accessToken || '').trim();
  const onRefresh = typeof o.onRefresh === 'function' ? o.onRefresh : null;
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
    // A 503 after a write does not tell us whether the merchant's change
    // committed. Only retry ambiguous failures for positively identified reads.
    const method = String(opt.method || 'GET').toUpperCase();
    let readOnly = method === 'GET' || method === 'HEAD';
    if (method === 'POST' && path === '/graphql.json') {
      try {
        const query = JSON.parse(opt.body).query || '';
        readOnly = /^\s*(?:query\b|\{)/.test(query) && !/\bmutation\b/.test(query);
      } catch (_) { /* Unrecognized payloads are not safe to replay. */ }
    }
    let lastErr = null;
    let refreshed = false;
    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), timeoutMs);
      let res, text;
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
        text = await res.text();
      } finally { clearTimeout(timer); }
      if (res.status === 401 && !refreshed && onRefresh) {
        refreshed = true;
        let rr = null;
        try { rr = await onRefresh(); } catch (e) { rr = null; }
        if (rr && rr.ok && rr.accessToken) { accessToken = String(rr.accessToken); continue; }
        const err = new Error('Shopify 授权已过期，自动刷新失败，请重新连接店铺');
        err.code = 'SHOPIFY_AUTH_REFRESH_FAILED'; err.status = 401;
        throw err;
      }
      let json = null;
      try { json = text ? JSON.parse(text) : null; } catch (e) { json = null; }
      const throttled = res.status === 200 && readOnly && !json?.data &&
        Array.isArray(json?.errors) && json.errors.length > 0 &&
        json.errors.every(error => error.extensions?.code === 'THROTTLED');
      if (res.status === 429 || (readOnly && res.status === 503) || throttled) {
        lastErr = new Error('Shopify ' + (throttled ? 'THROTTLED' : 'HTTP ' + res.status));
        lastErr.code = 'SHOPIFY_RATE_LIMITED';
        if (attempt === maxRetries) break;
        const header = res.headers?.get?.('retry-after');
        const cost = json?.extensions?.cost;
        const bucket = cost?.throttleStatus;
        const recovery = ((cost?.requestedQueryCost - bucket?.currentlyAvailable) / bucket?.restoreRate) * 1000;
        const delay = header != null && header !== '' && Number.isFinite(+header) && +header >= 0
          ? +header * 1000 : core.backoffMs(attempt);
        const wait = Math.max(delay, Number.isFinite(recovery) ? Math.ceil(recovery) : 0);
        if (wait > 30000) break;
        await sleep(wait);
        continue;
      }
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

  async function graphql(query, variables) {
    const r = await request('/graphql.json', { method: 'POST', body: JSON.stringify({ query, variables: variables || {} }) });
    const hasErrors = !r.json || (Array.isArray(r.json.errors) && r.json.errors.length);
    if (hasErrors) {
      // A null connection or field error is not evidence of an empty store.
      const first = r.json && r.json.errors && r.json.errors[0];
      const err = new Error('Shopify GraphQL 失败：' + String((first && first.message) || '未知错误').slice(0, 200));
      err.code = 'SHOPIFY_GRAPHQL_FAILED';
      throw err;
    }
    return r.json.data || {};
  }
  function gidNum(gid) {
    const m = String(gid || '').match(/(\d+)\s*$/);
    return m ? m[1] : String(gid || '');
  }
  const ORDERS_QUERY = 'query GuixinOrders($first: Int!, $after: String, $query: String) { orders(first: $first, after: $after, query: $query) { nodes { id legacyResourceId name createdAt currencyCode totalPriceSet { shopMoney { amount currencyCode } } displayFinancialStatus displayFulfillmentStatus totalRefundedSet { shopMoney { amount currencyCode } } refunds { id } cancelledAt lineItems(first: 40) { pageInfo { hasNextPage endCursor } nodes { id sku title quantity originalUnitPriceSet { shopMoney { amount currencyCode } } } } fulfillments(first: 10) { id status displayStatus trackingInfo(first: 10) { number url company } } } pageInfo { hasNextPage endCursor } } }';
  const PRODUCTS_QUERY = 'query GuixinProducts($first: Int!, $after: String, $query: String) { products(first: $first, after: $after, query: $query) { nodes { id legacyResourceId title handle status updatedAt descriptionHtml productType tags images(first: 12) { nodes { url altText } } variants(first: 40) { pageInfo { hasNextPage endCursor } nodes { id sku price inventoryQuantity taxable selectedOptions { name value } } } } pageInfo { hasNextPage endCursor } } }';
  const MORE_LINES = 'query OrderLines($id: ID!, $after: String!) { node(id: $id) { ... on Order { lineItems(first: 100, after: $after) { nodes { id sku title quantity originalUnitPriceSet { shopMoney { amount currencyCode } } } pageInfo { hasNextPage endCursor } } } } }';
  const MORE_VARIANTS = 'query ProductVariants($id: ID!, $after: String!) { node(id: $id) { ... on Product { variants(first: 100, after: $after) { nodes { id sku price inventoryQuantity taxable selectedOptions { name value } } pageInfo { hasNextPage endCursor } } } } }';
  function mapOrderNode(n) {
    const money = (set) => (set && set.shopMoney && set.shopMoney.amount != null ? String(set.shopMoney.amount) : null);
    const addr = n.shippingAddress || {};
    const cust = n.customer || {};
    const defAddr = cust.defaultAddress || {};
    return {
      id: String(n.legacyResourceId || gidNum(n.id)),
      name: n.name || '',
      created_at: n.createdAt || null,
      currency: n.currencyCode || null,
      total_price: money(n.totalPriceSet),
      financial_status: n.displayFinancialStatus ? String(n.displayFinancialStatus).toLowerCase() : null,
      total_refunded: money(n.totalRefundedSet),
      refund_ids: (n.refunds || []).map(r => gidNum(r.id)),
      fulfillment_status: n.fulfillmentStatus ? String(n.fulfillmentStatus).toLowerCase()
        : (n.displayFulfillmentStatus ? String(n.displayFulfillmentStatus).toLowerCase() : null),
      email: n.email || null,
      phone: n.phone || null,
      note: n.note || null,
      cancelled_at: n.cancelledAt || null,
      customer: {
        id: cust.id ? gidNum(cust.id) : '',
        email: cust.email || '', phone: cust.phone || '',
        first_name: cust.firstName || '', last_name: cust.lastName || '',
        default_address: { country_code: defAddr.countryCodeV2 || '' }
      },
      shipping_address: {
        name: addr.name || '', address1: addr.address1 || '', address2: addr.address2 || '',
        city: addr.city || '', province: addr.province || '', province_code: addr.provinceCode || '',
        zip: addr.zip || '', country: addr.countryCodeV2 || '', country_code: addr.countryCodeV2 || '', phone: addr.phone || ''
      },
      line_items: ((n.lineItems && n.lineItems.nodes) || []).map(li => ({
        id: gidNum(li.id), sku: li.sku || '', title: li.title || '', quantity: Number(li.quantity) || 0,
        price: money(li.originalUnitPriceSet)
      })),
      fulfillments: ((n.fulfillments) || []).map(f => {
        const info = Array.isArray(f.trackingInfo) ? f.trackingInfo : [];
        return {
          id: gidNum(f.id), status: f.status ? String(f.status).toLowerCase() : null,
          shipment_status: f.displayStatus ? String(f.displayStatus).toLowerCase() : null,
          tracking_numbers: info.map(t => t.number).filter(Boolean),
          tracking_urls: info.map(t => t.url).filter(Boolean)
        };
      })
    };
  }
  function mapProductNode(n) {
    return {
      id: String(n.legacyResourceId || gidNum(n.id)),
      title: n.title || '',
      handle: n.handle || '',
      status: n.status ? String(n.status).toLowerCase() : 'unknown',
      updated_at: n.updatedAt || null,
      body_html: n.descriptionHtml, product_type: n.productType, tags: n.tags,
      images: n.images?.nodes,
      options: n.variants?.nodes?.[0]?.selectedOptions?.map(o => ({ name: o.name })),
      variants: (((n.variants && n.variants.nodes) || []).map(v => ({
        id: gidNum(v.id), sku: v.sku || '', taxable: v.taxable,
        option1: v.selectedOptions?.[0]?.value, option2: v.selectedOptions?.[1]?.value, option3: v.selectedOptions?.[2]?.value,
        price: v.price == null ? null : String(v.price),
        inventory_quantity: v.inventoryQuantity != null && Number.isFinite(Number(v.inventoryQuantity)) ? Number(v.inventoryQuantity) : null
      })))
    };
  }
  function nextPage(conn, seen) {
    const cursor = conn?.pageInfo?.endCursor;
    if (!Array.isArray(conn?.nodes) || (conn.pageInfo?.hasNextPage && (!cursor || seen.has(cursor)))) {
      throw Object.assign(Error('Shopify 数据缺失或分页中断'), { code: 'SHOPIFY_GRAPHQL_FAILED' });
    }
    if (!conn.pageInfo?.hasNextPage) return null;
    seen.add(cursor);
    return cursor;
  }
  async function complete(node, name, selection) {
    const conn = node[name];
    if (!conn?.pageInfo?.hasNextPage) return;
    const seen = new Set();
    let after = nextPage(conn, seen);
    while (after) {
      const data = await graphql(selection, { id: node.id, after });
      const part = data.node?.[name];
      after = nextPage(part, seen);
      conn.nodes.push(...part.nodes);
    }
  }
  async function listPages(resource, query, variables, map) {
    const out = [], seen = new Set();
    let after = null;
    do {
      const data = await graphql(query, { first: 8, ...variables, after });
      const conn = data[resource];
      after = nextPage(conn, seen);
      for (const node of conn.nodes) {
        if (!node?.id) throw Object.assign(Error('Shopify 数据不完整'), { code: 'SHOPIFY_GRAPHQL_FAILED' });
        if (resource === 'orders') await complete(node, 'lineItems', MORE_LINES);
        else await complete(node, 'variants', MORE_VARIANTS);
        out.push(map(node));
      }
    } while (after);
    return out;
  }
  function listOrders(opts = {}) {
    const query = opts.updatedAtMin ? "updated_at:>'" + String(opts.updatedAtMin).replace(/'/g, '') + "'" : null;
    return listPages('orders', ORDERS_QUERY, { query }, mapOrderNode);
  }
  function listProducts(opts = {}) {
    const query = opts.updatedAtMin ? "updated_at:>'" + String(opts.updatedAtMin).replace(/'/g, '') + "'" : null;
    return listPages('products', PRODUCTS_QUERY, { query }, mapProductNode);
  }
  return { shopDomain, request, graphql, listAll, listOrders, listProducts };
}

module.exports = { createClient, configuredError };
