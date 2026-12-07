'use strict';
/* Single source of truth for which Shopify store the DORJEA ops scripts may touch.
   This machine's shell can carry another merchant's SHOPIFY_*_DOMAIN, and every script
   below accepts that env, so a foreign value has to abort before the first request. */

const DORJEA_SHOP = 'n6x12s-7p.myshopify.com';
const DORJEA_SLUG = DORJEA_SHOP.split('.')[0];
const SHOP_VARS = ['SHOPIFY_STORE_DOMAIN', 'SHOPIFY_SHOP_DOMAIN', 'SHOPIFY_SHOP'];

function normalizeDomain(value) {
  return String(value == null ? '' : value)
    .trim()
    .replace(/^[a-z][a-z0-9+.-]*:\/\//i, '')
    .replace(/\/+$/, '')
    .toLowerCase();
}

function isDorjea(candidate) {
  return candidate === DORJEA_SHOP || candidate === DORJEA_SLUG;
}

function resolveDorjeaShop(env) {
  const source = env || process.env;
  const foreign = [];
  for (const name of SHOP_VARS) {
    const value = normalizeDomain(source[name]);
    if (value && !isDorjea(value)) foreign.push(name + '=' + value);
  }
  if (foreign.length) {
    const error = new Error(
      'DORJEA_SHOP_MISMATCH: DORJEA 脚本只允许连 ' + DORJEA_SHOP + '，但环境变量指向别的店:\n  '
      + foreign.join('\n  ')
      + '\n先在本终端 unset 这些变量（或改成 DORJEA 店铺）再重跑。脚本不会替你改店铺。'
    );
    error.code = 'DORJEA_SHOP_MISMATCH';
    throw error;
  }
  return DORJEA_SHOP;
}

function requireDorjeaShop(env) {
  try {
    return resolveDorjeaShop(env);
  } catch (error) {
    console.error(error.message);
    process.exit(2);
  }
}

module.exports = { DORJEA_SHOP, DORJEA_SLUG, SHOP_VARS, normalizeDomain, resolveDorjeaShop, requireDorjeaShop };
