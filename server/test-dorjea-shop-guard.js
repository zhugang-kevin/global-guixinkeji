'use strict';
/* DORJEA 运维脚本只允许连 DORJEA 店。本机 env 里可能残留别的商户域名
   （SHOPIFY_STORE_DOMAIN 曾被解析成 mfifactory.myshopify.com），所以每个入口都必须
   经 tools/lib/dorjea-shop.js 解析店铺，外来域名在发出任何请求之前直接退出。 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { DORJEA_SHOP, resolveDorjeaShop } = require('../tools/lib/dorjea-shop');

let pass = 0;
let fail = 0;
function ok(name, fn) {
  try {
    fn();
    pass += 1;
    console.log('  PASS ' + name);
  } catch (error) {
    fail += 1;
    console.error('  FAIL ' + name + ': ' + error.message);
  }
}

const ROOT = path.resolve(__dirname, '..');
const FOREIGN = 'other-merchant.myshopify.com';

ok('守卫常量钉在 DORJEA 店', () => {
  assert.strictEqual(DORJEA_SHOP, 'n6x12s-7p.myshopify.com');
});

ok('无 env 时解析到 DORJEA 店', () => {
  assert.strictEqual(resolveDorjeaShop({}), DORJEA_SHOP);
});

ok('DORJEA 域名原样通过', () => {
  assert.strictEqual(resolveDorjeaShop({ SHOPIFY_STORE_DOMAIN: 'n6x12s-7p.myshopify.com' }), DORJEA_SHOP);
});

ok('裸 slug 也认作 DORJEA', () => {
  assert.strictEqual(resolveDorjeaShop({ SHOPIFY_SHOP_DOMAIN: 'n6x12s-7p' }), DORJEA_SHOP);
});

ok('带协议/大写/尾斜杠归一后通过', () => {
  assert.strictEqual(resolveDorjeaShop({ SHOPIFY_STORE_DOMAIN: 'https://N6X12S-7P.MyShopify.com//' }), DORJEA_SHOP);
});

ok('空字符串 env 不误拦', () => {
  assert.strictEqual(resolveDorjeaShop({ SHOPIFY_STORE_DOMAIN: '   ', SHOPIFY_SHOP: '' }), DORJEA_SHOP);
});

['SHOPIFY_STORE_DOMAIN', 'SHOPIFY_SHOP_DOMAIN', 'SHOPIFY_SHOP'].forEach((name) => {
  ok(name + ' 指向外店时拒绝', () => {
    let code = null;
    let message = '';
    try {
      resolveDorjeaShop({ [name]: FOREIGN });
    } catch (error) {
      code = error.code;
      message = error.message;
    }
    assert.strictEqual(code, 'DORJEA_SHOP_MISMATCH', 'expected DORJEA_SHOP_MISMATCH, got ' + code);
    assert(message.includes(name), 'message must name the offending variable: ' + message);
    assert(message.includes(FOREIGN), 'message must show the offending value: ' + message);
  });
});

ok('三个变量同时给出时全部列出', () => {
  let message = '';
  try {
    resolveDorjeaShop({ SHOPIFY_STORE_DOMAIN: FOREIGN, SHOPIFY_SHOP_DOMAIN: 'a.myshopify.com', SHOPIFY_SHOP: 'n6x12s-7p' });
  } catch (error) {
    message = error.message;
  }
  assert(message.includes('SHOPIFY_STORE_DOMAIN'), message);
  assert(message.includes('SHOPIFY_SHOP_DOMAIN'), message);
  assert(!message.includes('SHOPIFY_SHOP='), 'matching SHOPIFY_SHOP must not be reported: ' + message);
});

const SCRIPTS = [
  { rel: 'tools/dorjea-set-draft.js', args: [] },
  { rel: 'tools/dorjea-sync-pages.js', args: [] },
  { rel: 'tools/dorjea-sync-policies.js', args: [] },
  { rel: 'tools/dorjea-logistics-locations.js', args: [] },
  { rel: 'tools/dorjea-finance-weekly.js', args: [] },
  { rel: 'tools/dorjea-phase3-live.js', args: [] },
  { rel: 'tools/dorjea-report-scheduler.js', args: ['--status'] },
  { rel: 'tools/os2/metafields-plan.js', args: [] }
];

SCRIPTS.forEach((entry) => {
  ok(entry.rel + ' 外店 env 下先拒绝再发请求', () => {
    const env = Object.assign({}, process.env, {
      SHOPIFY_STORE_DOMAIN: FOREIGN,
      SHOPIFY_SHOP_DOMAIN: FOREIGN,
      SHOPIFY_SHOP: FOREIGN
    });
    // 令牌一并清掉：万一守卫失效，也不可能在测试里写出真东西
    delete env.SHOPIFY_ACCESS_TOKEN;
    const res = spawnSync(process.execPath, [path.join(ROOT, entry.rel)].concat(entry.args), {
      cwd: ROOT,
      env,
      encoding: 'utf8',
      timeout: 30000
    });
    const out = String(res.stdout || '') + String(res.stderr || '');
    assert(res.status !== null, 'process did not finish (timeout?)');
    assert(res.status !== 0, 'exit code must be non-zero, got ' + res.status + '\n' + out);
    assert(out.includes('DORJEA_SHOP_MISMATCH'), 'must report DORJEA_SHOP_MISMATCH:\n' + out);
    assert(!out.includes('Invalid API key'), 'must abort before calling the Admin API:\n' + out);
  });
});

ok('tools/ 下不再散落写死的 DORJEA 域名字面量', () => {
  const offenders = [];
  const walk = (dir) => {
    for (const name of fs.readdirSync(dir)) {
      const full = path.join(dir, name);
      if (fs.statSync(full).isDirectory()) {
        if (name !== 'lib') walk(full);
        continue;
      }
      if (!name.endsWith('.js')) continue;
      if (fs.readFileSync(full, 'utf8').includes("'n6x12s-7p.myshopify.com'")) offenders.push(path.relative(ROOT, full));
    }
  };
  walk(path.join(ROOT, 'tools'));
  assert.strictEqual(offenders.length, 0, 'still hardcoded in: ' + offenders.join(', '));
});

console.log('==========================================================');
console.log('Dorjea shop guard: PASS ' + pass + ' / FAIL ' + fail);
if (fail) process.exitCode = 1;
