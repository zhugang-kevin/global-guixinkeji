'use strict';
/* 一条命令回读线上主题：读 server/.env 的客户端凭据 → 换 24h 令牌 →
   调 dorjea-theme-upload.js --verify-only 逐文件比对。
   令牌与 secret 都不打印；退出码：0=内容一致（含 live 角色，这正是本命令的用途），
   8=不一致，2=凭据/参数/网络问题。 */

const fs = require('fs');
const path = require('path');
const https = require('https');
const { spawnSync } = require('child_process');
const { requireDorjeaShop } = require('./lib/dorjea-shop');

const REPO = path.resolve(__dirname, '..');
const ENV_FILE = process.env.DORJEA_ENV_FILE || path.join(REPO, 'server', '.env');

function fail(msg) {
  console.error(msg);
  process.exit(2);
}

function loadEnv(file) {
  if (!fs.existsSync(file)) fail('缺少凭据文件：' + file);
  const out = {};
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const trimmed = line.trimStart();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (!m) continue;
    out[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
  return out;
}

function exchange(shopHost, clientId, clientSecret) {
  return new Promise((resolve, reject) => {
    const body = JSON.stringify({ client_id: clientId, client_secret: clientSecret, grant_type: 'client_credentials' });
    const req = https.request('https://' + shopHost + '/admin/oauth/access_token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) },
      timeout: 30000,
    }, (res) => {
      let data = '';
      res.on('data', (c) => { data += c; });
      res.on('end', () => {
        let j;
        try { j = JSON.parse(data); } catch (e) { reject(new Error('换取响应不是 JSON（HTTP ' + res.statusCode + '）')); return; }
        if (j.access_token) resolve(j);
        else reject(new Error('换取令牌失败（HTTP ' + res.statusCode + '）：' + String(JSON.stringify(j)).slice(0, 300)));
      });
    });
    req.on('timeout', () => req.destroy(new Error('换取令牌超时')));
    req.on('error', reject);
    req.write(body);
    req.end();
  });
}

(async () => {
  const shopHost = requireDorjeaShop(process.env);
  const env = loadEnv(ENV_FILE);
  const id = env.SHOPIFY_CLIENT_ID || '';
  const secret = env.SHOPIFY_CLIENT_SECRET || '';
  if (!/^[0-9a-f]{32}$/i.test(id)) fail('server/.env 的 SHOPIFY_CLIENT_ID 缺失或格式不对。');
  if (!secret || /REPLACE|^$/.test(secret)) fail('server/.env 的 SHOPIFY_CLIENT_SECRET 还没填。');
  const target = process.argv[2] || '209217978740';
  const extra = process.argv.slice(3);

  const tok = await exchange(shopHost, id, secret);
  console.log('已换取 24h 令牌（内容不显示），开始只读回读主题 ' + target + ' …');
  const child = spawnSync(process.execPath, [
    path.join(__dirname, 'dorjea-theme-upload.js'), '--verify-only', target, ...extra,
  ], {
    stdio: 'inherit',
    env: Object.assign({}, process.env, {
      SHOPIFY_ACCESS_TOKEN: tok.access_token,
      SHOPIFY_CLI_THEME_TOKEN: tok.access_token,
      SHOPIFY_STORE_DOMAIN: shopHost,
      SHOPIFY_SHOP_DOMAIN: '',
      SHOPIFY_SHOP: '',
    }),
  });
  if (child.error) fail('调用回读工具失败：' + child.error.message);
  const code = child.status;
  if (code === 9) {
    console.log('\n结论：主题内容与本地包一致；该主题当前是 live 角色（本命令验收的正是线上主题，属预期）。');
    process.exit(0);
  }
  if (code === 0) {
    console.log('\n结论：主题内容与本地包一致（草稿角色）。');
    process.exit(0);
  }
  process.exit(code === null ? 2 : code);
})().catch((e) => fail('失败：' + (e && e.message ? e.message : e)));
