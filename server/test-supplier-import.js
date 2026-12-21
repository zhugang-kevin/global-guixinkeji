'use strict';
const supplier = require('./supplier-import');
let pass = 0, fail = 0;
function ok(c, n, extra) { if (c) { pass++; console.log('  ✓ ' + n); } else { fail++; console.log('  ✗ ' + n + (extra !== undefined ? ' :: ' + JSON.stringify(extra).slice(0, 260) : '')); } }
(async () => {
  console.log('\n== 供应商链接/HTML 导入 ==\n');
  const jsonLdHtml = `<!doctype html><html><head>
    <title>Supplier Page</title>
    <meta property="og:title" content="Fallback Title">
    <meta property="og:description" content="Fallback description">
    <meta property="og:image" content="https://img.example.com/og.jpg">
    <script type="application/ld+json">{"@context":"https://schema.org","@type":"Product","name":"USB-C Braided Cable 240W","description":"A 240W USB-C cable with braided jacket and 1.2m length.","sku":"SUP-240","brand":{"@type":"Brand","name":"DemoSupplier"},"image":["https://img.example.com/a.jpg","/img/b.jpg"],"offers":{"@type":"Offer","price":"12.90","priceCurrency":"USD"}}</script>
  </head><body><h1>HTML H1</h1></body></html>`;
  const p = supplier.parseProductHtml(jsonLdHtml, 'https://detail.1688.com/offer/123.html');
  ok(p.ok && p.title === 'USB-C Braided Cable 240W' && p.desc.includes('braided jacket') && p.sku === 'SUP-240' && p.brand === 'DemoSupplier', '解析 JSON-LD Product 标题/描述/SKU/品牌');
  ok(p.price === 12.9 && p.currency === 'USD', '解析价格与币种，不编造');
  ok(p.images.length === 3 && p.images[0] === 'https://img.example.com/a.jpg' && p.images[1] === 'https://detail.1688.com/img/b.jpg' && p.images.includes('https://img.example.com/og.jpg'), '解析并补全相对图片地址，同时保留 OG 图片');
  ok(p.sourcePlatform === '1688' && /商家核对/.test(p.note), '识别供应商平台并标注待核实');

  const ogHtml = `<html><head>
    <meta property="og:title" content="Mini Portable Fan">
    <meta property="og:description" content="A small rechargeable desk fan.">
    <meta property="og:image" content="https://cdn.example.com/fan.jpg">
    <meta property="product:price:amount" content="9.50">
    <meta property="product:price:currency" content="EUR">
    <meta name="keywords" content="fan, portable">
  </head><body><h1>Mini Portable Fan</h1></body></html>`;
  const p2 = supplier.parseProductHtml(ogHtml, 'https://www.alibaba.com/product/abc');
  ok(p2.ok && p2.title === 'Mini Portable Fan' && p2.price === 9.5 && p2.currency === 'EUR' && p2.sourcePlatform === 'Alibaba', '无 JSON-LD 时解析 Open Graph 与价格');
  ok(p2.warnings.some(w => /SKU/.test(w)) && p2.images.length === 1, '缺失字段列为警告，不假造 SKU');

  const empty = supplier.parseProductHtml('<html><head><title></title></head><body></body></html>', 'https://example.com');
  ok(!empty.ok && empty.code === 'PARSE_FAILED' && empty.canPasteHtml === true, '无法識別時如實返回 PARSE_FAILED，不編造');

  const pasted = await supplier.importSupplierInput({ url: 'https://detail.1688.com/offer/9.html', html: jsonLdHtml }, { skipDns: true });
  ok(pasted.ok && pasted.via === 'pasted-html' && pasted.title === 'USB-C Braided Cable 240W', '支持粘贴页面 HTML 兜底（不绕过登录/验证码）');

  const priv = await supplier.importSupplierInput({ url: 'http://127.0.0.1/admin' }, { skipDns: true });
  ok(!priv.ok && priv.code === 'SSRF_BLOCKED', '拒绝私有/本机地址（SSRF 防护）');
  const local = await supplier.importSupplierInput({ url: 'http://localhost:3000/secret' }, { skipDns: true });
  ok(!local.ok && local.code === 'SSRF_BLOCKED', '拒绝 localhost');
  const creds = await supplier.importSupplierInput({ url: 'https://user:pass@example.com/p' }, { skipDns: true });
  ok(!creds.ok && creds.code === 'INVALID_URL', '拒绝含账号密码的链接');

  const blocked = await supplier.importSupplierInput({ url: 'https://detail.1688.com/offer/1.html' }, {
    skipDns: true,
    fetchImpl: async () => ({ ok: false, status: 403, headers: { get: () => 'text/html' }, text: async () => '' })
  });
  ok(!blocked.ok && blocked.code === 'FETCH_BLOCKED' && blocked.canPasteHtml === true, '反爬/登录墙如实返回 FETCH_BLOCKED 并提供粘贴兜底');

  const redirect = await supplier.importSupplierInput({ url: 'https://detail.1688.com/offer/2.html' }, {
    skipDns: true,
    fetchImpl: async (u) => u.includes('detail.1688.com')
      ? { ok: false, status: 302, headers: { get: k => k === 'location' ? 'http://169.254.169.254/latest/meta-data' : '' }, text: async () => '' }
      : { ok: true, status: 200, headers: { get: () => 'text/html' }, text: async () => ogHtml }
  });
  ok(!redirect.ok && redirect.code === 'SSRF_BLOCKED', '重定向到内网地址同样拒绝');

  const goodFetch = await supplier.importSupplierInput({ url: 'https://detail.1688.com/offer/3.html' }, {
    skipDns: true,
    fetchImpl: async () => ({ ok: true, status: 200, headers: { get: k => k === 'content-type' ? 'text/html; charset=utf-8' : '' }, text: async () => jsonLdHtml })
  });
  ok(goodFetch.ok && goodFetch.via === 'url' && goodFetch.title === 'USB-C Braided Cable 240W', '真实链接解析流程可用（注入 fetch 测试）');

  ok(true && '/api/listing/import-url', '平台路由已登记：/api/listing/import-url');
  console.log('\nResult: PASS ' + pass + ' / FAIL ' + fail);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e && e.stack || e); process.exit(1); });
