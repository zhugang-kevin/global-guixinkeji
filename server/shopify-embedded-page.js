'use strict';
/* Dedicated App Home: do not bootstrap the unrelated GLOBAL account SPA. */

function escapeAttr(v) {
  return String(v == null ? '' : v).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
}

function render(_indexHtml, opts) {
  const o = opts || {};
  const apiKey = String(o.apiKey || '').trim();
  if (!apiKey) throw new Error('SHOPIFY_API_KEY_REQUIRED');
  const version = escapeAttr(o.version || 'connector10');
  const headTags = '<meta name="shopify-api-key" content="' + escapeAttr(apiKey) + '">' +
    '<meta name="referrer" content="no-referrer">' +
    '<base href="/">' +
    '<script src="https://cdn.shopify.com/shopifycloud/app-bridge.js"></script>';
  return '<!doctype html><html lang="en"><head><meta charset="utf-8">' + headTags +
    '<meta name="viewport" content="width=device-width,initial-scale=1">' +
    '<title>Guixin Connector</title><link rel="stylesheet" href="/css/embedded.css?v=' + version + '">' +
    '</head><body><main id="home" aria-busy="true"><p role="status">Connecting to Shopify…</p></main>' +
    '<script src="/js/embedded.js?v=' + version + '"></script></body></html>';
}

function csp(shop) {
  const domain = String(shop || '').trim().toLowerCase();
  const valid = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.myshopify\.com$/.test(domain);
  const origin = (valid ? 'https://' + domain + ' ' : '') + 'https://admin.shopify.com';
  return [
    "default-src 'self'",
    "script-src 'self' https://cdn.shopify.com",
    "style-src 'self' 'unsafe-inline' https://cdn.shopify.com",
    "img-src 'self' data: https:",
    "connect-src 'self' https://cdn.shopify.com https://*.myshopify.com https://admin.shopify.com",
    "font-src 'self' data:",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    'frame-ancestors ' + origin
  ].join('; ');
}

module.exports = { render, csp };
