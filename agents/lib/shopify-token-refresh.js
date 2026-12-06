'use strict';

const fs = require('fs');

function parseSecretText(text) {
  const lines = String(text || '').split(/\r?\n/);
  for (const raw of lines) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    const key = eq >= 0 ? line.slice(0, eq).trim() : '';
    const value = eq >= 0 ? line.slice(eq + 1).trim() : line;
    if (key && key !== 'SHOPIFY_CLIENT_SECRET') continue;
    const unquoted = value.replace(/^['"]|['"]$/g, '').trim();
    if (unquoted) return unquoted;
  }
  return '';
}

function loadClientSecret(env, deps) {
  const source = env || process.env;
  const direct = String(source.SHOPIFY_CLIENT_SECRET || '').trim();
  if (direct) return { ok: true, secret: direct, source: 'env' };
  const file = String(source.SHOPIFY_CLIENT_SECRET_FILE || '').trim();
  if (!file) return { ok: false, code: 'CLIENT_SECRET_MISSING' };
  const read = (deps && deps.readFileSync) || fs.readFileSync;
  let text;
  try {
    text = read(file, 'utf8');
  } catch (error) {
    const code = error && error.code === 'ENOENT' ? 'CLIENT_SECRET_FILE_MISSING' : 'CLIENT_SECRET_FILE_UNREADABLE';
    return { ok: false, code };
  }
  const secret = parseSecretText(text);
  if (!secret) return { ok: false, code: 'CLIENT_SECRET_FILE_EMPTY' };
  return { ok: true, secret, source: 'file' };
}

async function refreshShopifyToken(options) {
  const opts = options || {};
  const env = opts.env || process.env;
  const loaded = loadClientSecret(env, opts);
  if (!loaded.ok) return loaded;

  const shop = String(opts.shop || env.SHOPIFY_SHOP_DOMAIN || env.SHOPIFY_SHOP || '').trim();
  const clientId = String(opts.clientId || env.SHOPIFY_CLIENT_ID || '').trim();
  if (!shop) return { ok: false, code: 'SHOP_DOMAIN_MISSING' };
  if (!clientId) return { ok: false, code: 'CLIENT_ID_MISSING' };

  const body = new URLSearchParams({
    client_id: clientId,
    client_secret: loaded.secret,
    grant_type: 'client_credentials'
  });
  const fetchImpl = opts.fetchImpl || fetch;
  let response;
  try {
    response = await fetchImpl('https://' + shop + '/admin/oauth/access_token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body
    });
  } catch (error) {
    return { ok: false, code: 'TOKEN_REFRESH_NETWORK', message: String((error && error.message) || error) };
  }

  let json = null;
  try { json = await response.json(); } catch (error) { json = null; }
  const accessToken = json && json.access_token ? String(json.access_token) : '';
  if (!response.ok || !accessToken) {
    return {
      ok: false,
      code: 'TOKEN_REFRESH_FAILED',
      status: response.status,
      error: (json && (json.error || json.error_description)) || null
    };
  }
  return { ok: true, accessToken, length: accessToken.length };
}

module.exports = { parseSecretText, loadClientSecret, refreshShopifyToken };
