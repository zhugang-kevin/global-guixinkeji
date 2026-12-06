'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { refreshShopifyToken, loadClientSecret } = require('../agents/lib/shopify-token-refresh');

let pass = 0;
let fail = 0;
function ok(name, fn) {
  return Promise.resolve()
    .then(fn)
    .then(() => {
      pass += 1;
      console.log('  PASS ' + name);
    })
    .catch((error) => {
      fail += 1;
      console.error('  FAIL ' + name + ': ' + error.message);
    });
}

(async () => {
  console.log('[Token refresh]');

  await ok('missing secret fails closed without a network call', async () => {
    let called = false;
    const result = await refreshShopifyToken({
      env: {},
      fetchImpl: async () => { called = true; return { ok: true, status: 200, json: async () => ({ access_token: 'x' }) }; }
    });
    assert.strictEqual(result.ok, false);
    assert.strictEqual(result.code, 'CLIENT_SECRET_MISSING');
    assert.strictEqual(called, false);
  });

  await ok('reads the secret from a file outside the repo and refreshes', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dorjea-secret-'));
    const file = path.join(dir, 'shopify.env');
    fs.writeFileSync(file, 'SHOPIFY_CLIENT_SECRET=shpss_test_value\n');
    let seenBody = '';
    const result = await refreshShopifyToken({
      shop: 'example.myshopify.com',
      clientId: 'client-id',
      env: { SHOPIFY_CLIENT_SECRET_FILE: file },
      fetchImpl: async (url, options) => {
        seenBody = String(options.body);
        return { ok: true, status: 200, json: async () => ({ access_token: 'shpat_example_token' }) };
      }
    });
    assert.strictEqual(result.ok, true);
    assert.strictEqual(result.accessToken, 'shpat_example_token');
    assert.strictEqual(result.length, 19);
    assert.strictEqual(seenBody.includes('grant_type=client_credentials'), true);
    assert.strictEqual(seenBody.includes('shpss_test_value'), true);
    assert.strictEqual(JSON.stringify(result).includes('shpss_test_value'), false);
    fs.rmSync(dir, { recursive: true, force: true });
  });

  await ok('missing secret file fails closed', async () => {
    const result = await refreshShopifyToken({
      env: { SHOPIFY_CLIENT_SECRET_FILE: path.join(os.tmpdir(), 'dorjea-missing-secret-' + Date.now()) },
      fetchImpl: async () => { throw new Error('must not be called'); }
    });
    assert.strictEqual(result.ok, false);
    assert.strictEqual(result.code, 'CLIENT_SECRET_FILE_MISSING');
  });

  await ok('HTTP rejection returns status and error without leaking the secret', async () => {
    const result = await refreshShopifyToken({
      shop: 'example.myshopify.com',
      clientId: 'client-id',
      env: { SHOPIFY_CLIENT_SECRET: 'shpss_bad_value', SHOPIFY_CLIENT_ID: 'client-id' },
      fetchImpl: async () => ({
        ok: false,
        status: 400,
        json: async () => ({ error: 'invalid_request', error_description: 'Missing or invalid client secret' })
      })
    });
    assert.strictEqual(result.ok, false);
    assert.strictEqual(result.code, 'TOKEN_REFRESH_FAILED');
    assert.strictEqual(result.status, 400);
    assert.strictEqual(result.error, 'invalid_request');
    assert.strictEqual(JSON.stringify(result).includes('shpss_bad_value'), false);
  });

  await ok('network failure is reported, not retried blindly', async () => {
    const result = await refreshShopifyToken({
      shop: 'example.myshopify.com',
      clientId: 'client-id',
      env: { SHOPIFY_CLIENT_SECRET: 'shpss_network_value' },
      fetchImpl: async () => { throw new Error('ECONNRESET'); }
    });
    assert.strictEqual(result.ok, false);
    assert.strictEqual(result.code, 'TOKEN_REFRESH_NETWORK');
    assert.strictEqual(JSON.stringify(result).includes('shpss_network_value'), false);
  });

  await ok('loadClientSecret prefers the environment value', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dorjea-secret-'));
    const file = path.join(dir, 'shopify.env');
    fs.writeFileSync(file, 'SHOPIFY_CLIENT_SECRET=from_file\n');
    const loaded = loadClientSecret({ SHOPIFY_CLIENT_SECRET: 'from_env', SHOPIFY_CLIENT_SECRET_FILE: file });
    assert.strictEqual(loaded.ok, true);
    assert.strictEqual(loaded.secret, 'from_env');
    fs.rmSync(dir, { recursive: true, force: true });
  });

  console.log('==========================================================');
  console.log('Token refresh: PASS ' + pass + ' / FAIL ' + fail);
  if (fail) process.exitCode = 1;
})();
