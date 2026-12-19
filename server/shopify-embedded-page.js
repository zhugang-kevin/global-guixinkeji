'use strict';
/* Renders the existing App Home SPA inside Shopify admin with App Bridge loaded first. */

function escapeAttr(v) {
  return String(v == null ? '' : v).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
}

function render(indexHtml, opts) {
  const o = opts || {};
  const apiKey = String(o.apiKey || '').trim();
  if (!apiKey) throw new Error('SHOPIFY_API_KEY_REQUIRED');
  let html = String(indexHtml || '');
  const headTags = '<meta name="shopify-api-key" content="' + escapeAttr(apiKey) + '">' +
    '<meta name="referrer" content="no-referrer">' +
    '<base href="/">' +
    '<script src="https://cdn.shopify.com/shopifycloud/app-bridge.js"></script>';
  if (/<head[^>]*>/i.test(html)) html = html.replace(/<head([^>]*)>/i, '<head$1>' + headTags);
  else html = headTags + html;
  const embeddedTag = '<script src="/js/embedded.js?v=' + escapeAttr(o.version || '20261220shopify6') + '"></script>\n';
  if (/<script[^>]+src=["'](?:\.\/|\/)?js\/app\.js[^"']*["'][^>]*><\/script>/i.test(html)) {
    html = html.replace(/(<script[^>]+src=["'](?:\.\/|\/)?js\/app\.js[^"']*["'][^>]*><\/script>)/i, embeddedTag + '$1');
  } else {
    html = html.replace(/<\/body>/i, embeddedTag + '</body>');
  }
  return html;
}

function csp(shop) {
  const origin = 'https://*.myshopify.com https://admin.shopify.com https://*.shopify.com';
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
