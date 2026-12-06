'use strict';
/* Set two known D8 products to Draft. Reads SHOPIFY_ACCESS_TOKEN from env only.
   Usage: node tools/dorjea-set-draft.js           (dry run)
          node tools/dorjea-set-draft.js --confirm (apply) */
const API_VERSION = '2026-10';
const SHOP = (process.env.SHOPIFY_STORE_DOMAIN || 'n6x12s-7p.myshopify.com').replace(/^https?:\/\//, '').replace(/\/+$/, '');
const TOKEN = String(process.env.SHOPIFY_ACCESS_TOKEN || '').trim();
const HANDLES = ['d8-smart-bluetooth-glasses-uv400', 'd8-1-5m-mfi-certified-usb-a-to-lightning-cable'];
const confirm = process.argv.includes('--confirm');

if (!TOKEN) {
  console.error('缺少环境变量 SHOPIFY_ACCESS_TOKEN（不要写入文件，只在终端会话里设置）');
  process.exit(2);
}

async function call(path, init) {
  const res = await fetch('https://' + SHOP + '/admin/api/' + API_VERSION + path, Object.assign({
    headers: { 'X-Shopify-Access-Token': TOKEN, 'Content-Type': 'application/json', Accept: 'application/json' },
  }, init || {}));
  const text = await res.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch (e) { json = null; }
  if (!res.ok) throw new Error('HTTP ' + res.status + ' ' + path + ' ' + (json && json.errors ? JSON.stringify(json.errors) : ''));
  return json;
}

(async () => {
  const data = await call('/products.json?limit=250&fields=id,handle,title,status');
  const found = (data.products || []).filter((p) => HANDLES.includes(p.handle));
  if (found.length !== HANDLES.length) {
    console.error('只找到 ' + found.length + '/' + HANDLES.length + ' 件目标商品，停止。');
    for (const p of found) console.log('  found:', p.handle, p.status);
    process.exit(3);
  }
  console.log('店铺:', SHOP);
  for (const p of found) console.log('目标:', p.id, p.handle, p.title, '当前状态=' + p.status);
  if (!confirm) { console.log('\n试运行，未修改。加 --confirm 执行。'); return; }
  for (const p of found) {
    const out = await call('/products/' + p.id + '.json', { method: 'PUT', body: JSON.stringify({ product: { id: p.id, status: 'draft' } }) });
    console.log('已修改:', p.handle, '->', out.product && out.product.status);
  }
  const after = await call('/products.json?limit=250&fields=id,handle,status');
  for (const p of after.products.filter((x) => HANDLES.includes(x.handle))) console.log('复核:', p.handle, p.status);
})().catch((e) => { console.error('失败:', e.message); process.exit(1); });
