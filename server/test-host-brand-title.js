// ============================================================
// test-host-brand-title.js — 静态 <title> 按域名服务端注入
// ------------------------------------------------------------
// 验证：ecom 域名下 HTML 源码里的 <title> 直接是“出海帮”，
//       global 域名保持“外贸系统”；HEAD 的 Content-Length 一致；
//       后台品牌文案里的 HTML 会被转义，不被注入成标签。
// ============================================================
require('./test-setup');
require('./test-isolate');
process.env.OPC_HOST_ALLOWLIST = 'global.guixinkeji.cn,ecom.guixinkeji.cn';
const http = require('http');
const rulepacks = require('./rulepack-core');
const { server } = require('./platform-api');

let pass = 0, fail = 0;
const failures = [];
function ok(cond, msg, extra) {
  if (cond) { pass++; console.log('  ✅ ' + msg); }
  else { fail++; failures.push(msg); console.log('  ❌ ' + msg + (extra === undefined ? '' : ' → ' + extra)); }
}
function section(t) { console.log('\n[' + t + ']'); }

let PORT = 0;
function get(p, host, method) {
  return new Promise((resolve, reject) => {
    const r = http.request({
      host: '127.0.0.1', port: PORT, path: p, method: method || 'GET',
      headers: host ? { Host: host } : {}
    }, (res) => {
      let buf = '';
      res.setEncoding('utf8');
      res.on('data', c => buf += c);
      res.on('end', () => resolve({ status: res.statusCode, body: buf, headers: res.headers }));
    });
    r.on('error', reject);
    r.end();
  });
}
function titleOf(html) {
  const m = /<title>([\s\S]*?)<\/title>/i.exec(html);
  return m ? m[1] : null;
}

async function main() {
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  PORT = server.address().port;

  section('A. ecom 域名：源码标题即出海帮');
  const ecomHome = await get('/', 'ecom.guixinkeji.cn');
  ok(ecomHome.status === 200, '首页 200');
  ok(titleOf(ecomHome.body) === '出海帮 · 跨境电商系统', '首页标题为 出海帮 · 跨境电商系统', titleOf(ecomHome.body));
  ok(ecomHome.body.indexOf('外贸系统') < 0, 'ecom 首页不再出现“外贸系统”默认文案');
  for (const [p, expect] of [
    ['/about.html', '关于我们 · 出海帮'],
    ['/privacy.html', '隐私政策 · 出海帮'],
    ['/terms.html', '用户协议 · 出海帮'],
    ['/mfa-setup.html', '管理员二次验证绑定 · 出海帮']
  ]) {
    const r = await get(p, 'ecom.guixinkeji.cn');
    ok(r.status === 200 && titleOf(r.body) === expect, p + ' 标题为 ' + expect, titleOf(r.body));
  }

  section('B. HEAD 与实际响应长度一致');
  const ecomHead = await get('/', 'ecom.guixinkeji.cn', 'HEAD');
  ok(ecomHead.status === 200 && !ecomHead.body, 'HEAD 无响应体');
  ok(Number(ecomHead.headers['content-length']) === Buffer.byteLength(ecomHome.body, 'utf8'),
    'HEAD Content-Length 与 GET 实际字节数一致',
    ecomHead.headers['content-length'] + ' vs ' + Buffer.byteLength(ecomHome.body, 'utf8'));

  section('C. global 域名：标题保持原品牌');
  const globalHome = await get('/', 'global.guixinkeji.cn');
  ok(globalHome.status === 200, '首页 200');
  ok(titleOf(globalHome.body) === '外贸系统 · 国际贸易独立站', 'global 标题不变', titleOf(globalHome.body));
  const globalTerms = await get('/terms.html', 'global.guixinkeji.cn');
  ok(titleOf(globalTerms.body) === '用户协议 · 外贸系统', 'global 用户协议标题不变', titleOf(globalTerms.body));

  section('D. 未授权 Host 仍被拒绝');
  const evil = await get('/', 'evil.example.com');
  ok(evil.status === 403, '未列入白名单的 Host 返回 403', String(evil.status));

  section('E. 品牌字段中的 HTML 被转义');
  rulepacks.setBrand({ title: '<img src=x onerror=alert(1)>', fullTitle: '<script>alert(1)</script>' });
  const xssHome = await get('/', 'global.guixinkeji.cn');
  ok(xssHome.body.indexOf('<script>alert(1)</script>') < 0, '品牌字段未原样注入 <script>');
  ok(xssHome.body.indexOf('&lt;script&gt;') > 0, '品牌字段中的尖括号被转义');
  const xssTerms = await get('/terms.html', 'global.guixinkeji.cn');
  ok(xssTerms.body.indexOf('<img src=x onerror') < 0, '品牌字段未原样注入 <img onerror>');

  server.close();
  console.log('\n静态标题按域名注入：通过 ' + pass + ' / 失败 ' + fail);
  if (failures.length) { console.log('失败项：'); failures.forEach(f => console.log('  - ' + f)); }
  process.exit(fail ? 1 : 0);
}
main().catch(e => {
  console.error('测试异常：', e);
  try { server.close(); } catch (x) { /* ignore */ }
  process.exit(1);
});
