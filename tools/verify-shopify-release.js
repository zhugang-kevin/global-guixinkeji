'use strict';
// This command never deploys. Do not print identifiers, environment values,
// customer data, token fragments, or whole CLI configuration objects.
const fs = require('node:fs');
const path = require('node:path');
const oauth = require('../server/shopify-oauth');
const home = 'https://global.guixinkeji.cn/shopify/app';
const endpoint = 'https://global.guixinkeji.cn/api/shopify/compliance';
const version = '2026-10';
const permissions = value => String(value || '').split(',').map(s => s.trim()).sort().join(',');
function check(toml, manifest, env) {
  const issues = [];
  const expect = (value, label) => { if (!value) issues.push(label); };
  const modules = manifest?.modules;
  const config = name => (Array.isArray(modules) ? modules.find(m => m.type === name)?.config : null) || {};
  const expected = permissions(oauth.DEFAULT_SCOPES);
  expect(permissions(toml.match(/^scopes\s*=\s*"([^"]+)"/m)?.[1]) === expected, 'TOML_SCOPES');
  expect(/^embedded\s*=\s*true/m.test(toml) && toml.includes('application_url = "' + home + '"'), 'TOML_HOME');
  expect(toml.includes('api_version = "' + version + '"') && toml.includes(oauth.DEFAULT_REDIRECT) &&
    toml.includes(endpoint) && ['shop/redact', 'customers/redact', 'customers/data_request'].every(t => toml.includes('"' + t + '"')), 'TOML_CALLBACKS');
  if (!Array.isArray(modules)) issues.push('CLI_BUNDLE_MISSING');
  else {
    const access = config('app_access');
    const app = config('app_home');
    const privacy = config('privacy_compliance_webhooks');
    expect(permissions(access.scopes) === expected, 'BUNDLE_SCOPES');
    expect(access.redirect_url_allowlist?.includes(oauth.DEFAULT_REDIRECT), 'BUNDLE_REDIRECT');
    expect(app.embedded === true && app.app_url === home, 'BUNDLE_HOME');
    expect(config('webhooks').api_version === version && privacy.api_version === version, 'BUNDLE_API_VERSION');
    expect(['shop_redact_url', 'customers_redact_url', 'customers_data_request_url'].every(k => privacy[k] === endpoint), 'BUNDLE_PRIVACY');
  }
  expect(!env.SHOPIFY_APP_SCOPES || permissions(env.SHOPIFY_APP_SCOPES) === expected, 'RUNTIME_SCOPES');
  expect(/^[1-9]\d*$/.test(env.SHOPIFY_PARTNER_ORG_ID || '') && !!env.SHOPIFY_PARTNER_API_ACCESS_TOKEN?.trim(), 'PARTNER_CONFIGURATION');
  expect(!env.SHOPIFY_APP_GID || /^gid:\/\/shopify\/App\/\d+$/.test(env.SHOPIFY_APP_GID), 'PARTNER_APP_GID');
  return { ok: !issues.length, issues, version, checks: 'configuration only; not live API or App Store approval' };
}
module.exports = { check };
if (require.main === module) {
  const dir = path.join(__dirname, '..', 'shopify-connector');
  const toml = fs.readFileSync(path.join(dir, 'shopify.app.toml'), 'utf8');
  let manifest;
  try { manifest = JSON.parse(fs.readFileSync(path.join(dir, '.shopify/deploy-bundle/manifest.json'), 'utf8')); }
  catch (_) { manifest = null; }
  const result = check(toml, manifest, process.env);
  console.log(JSON.stringify(result));
  if (!result.ok) process.exitCode = 1;
}
