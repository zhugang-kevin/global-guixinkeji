'use strict';

/* 店铺侧只读冒烟测试的契约。全部用假 fetch 跑，不发任何真实请求。
   这份测试存在的意义：把"冒烟=只读"从口头承诺变成机器能验的断言。 */

const path = require('path');

let smoke;
try {
  smoke = require(path.resolve(__dirname, '..', 'tools', 'dorjea-smoke.js'));
} catch (e) {
  console.error('加载失败：' + e.message);
  process.exit(1);
}

let pass = 0;
let fail = 0;
function ok(cond, name, detail) {
  if (cond) { pass += 1; console.log('  PASS ' + name); }
  else { fail += 1; console.log('  FAIL ' + name + (detail === undefined ? '' : '   [' + String(detail).slice(0, 240) + ']')); }
}

const SHOP = 'n6x12s-7p.myshopify.com';
const CANARY = 'shpat_CANARY_TOKEN_MUST_NEVER_LEAK';

const goodPayloads = {
  '/shop.json': { shop: { name: 'DORJEA', myshopify_domain: SHOP, currency: 'USD', primary_locale: 'en' } },
  '/themes.json': {
    themes: [
      { id: 1, name: 'dorjea-os2-2-0-3', role: 'main' },
      { id: 2, name: 'dorjea-os2-2.0.4', role: 'unpublished' },
      { id: 3, name: 'dorjea-editorial-1.5.0', role: 'unpublished' }
    ]
  },
  '/products.json': { products: [] },
  '/custom_collections.json': { custom_collections: [{ id: 9, title: 'frontpage', handle: 'frontpage' }] },
  '/pages.json': { pages: [{ id: 5, title: 'Refund Policy', handle: 'refund-policy' }] },
  '/articles.json': { articles: [{ id: 7, title: 'x', handle: '藏香是什么' }, { id: 8, title: 'y', handle: 'incense-ritual' }] }
};

function makeFetch(overrides) {
  const calls = [];
  const table = Object.assign({}, goodPayloads, overrides || {});
  const fetchImpl = async (url, opts) => {
    calls.push({ url, opts });
    for (const [key, payload] of Object.entries(table)) {
      if (url.includes(key)) {
        const status = typeof payload === 'object' && payload && '__status' in payload ? payload.__status : 200;
        if (status !== 200) return { ok: false, status, async json() { return payload; } };
        return { ok: true, status, async json() { return payload; } };
      }
    }
    return { ok: true, status: 200, async json() { return {}; } };
  };
  fetchImpl.calls = calls;
  return fetchImpl;
}

const baseEnv = { SHOPIFY_ACCESS_TOKEN: CANARY };

(async () => {
  console.log('=== 缺凭据 / 外店必须零请求 ===');
  {
    const f = makeFetch();
    const r = await smoke.runSmoke({ env: {}, fetchImpl: f });
    ok(f.calls.length === 0, '没有令牌时一个请求都不发', f.calls.length);
    ok(r.summary.exitCode !== 0, '没有令牌时退出码非零');
    ok(r.checks.some((c) => c.name === 'Admin 令牌' && c.status === 'FAIL' && /AUTH_MISSING/.test(c.detail)),
      '缺令牌给出 AUTH_MISSING', JSON.stringify(r.checks[0]));
  }
  {
    const f = makeFetch();
    const r = await smoke.runSmoke({ env: Object.assign({ SHOPIFY_STORE_DOMAIN: 'mfifactory.myshopify.com' }, baseEnv), fetchImpl: f });
    ok(f.calls.length === 0, 'env 指向别人的店时一个请求都不发', f.calls.length);
    ok(r.checks.some((c) => /DORJEA_SHOP_MISMATCH/.test(c.detail)), '外店给出 DORJEA_SHOP_MISMATCH');
    ok(r.summary.exitCode !== 0, '外店退出码非零');
  }

  console.log('=== 只读性质（可被机器证明） ===');
  {
    const f = makeFetch();
    await smoke.runSmoke({ env: baseEnv, fetchImpl: f, publicFetch: async () => ({ ok: true, status: 200 }) });
    const methods = f.calls.map((c) => (c.opts && c.opts.method) || 'GET');
    ok(methods.every((m) => m === 'GET'), '所有 Admin 请求都是 GET', methods.join(','));
    ok(f.calls.every((c) => c.url.includes(SHOP)), '每个 Admin 请求都打到钉住的店',
      f.calls.map((c) => c.url).filter((u) => !u.includes(SHOP)).join(' '));
    ok(!f.calls.some((c) => /\/(themes|products|pages|articles|blogs)\/\d/.test(c.url)),
      '没有碰任何单资源写端点', f.calls.map((c) => c.url).join(' '));
    ok(!f.calls.some((c) => /mutation/i.test(JSON.stringify(c.opts && c.opts.body || ''))),
      '请求体里没有 mutation');
  }

  console.log('=== 店身份硬闸 ===');
  {
    const f = makeFetch({ '/shop.json': { shop: { name: 'MF', myshopify_domain: 'mfifactory.myshopify.com', currency: 'USD' } } });
    const r = await smoke.runSmoke({ env: baseEnv, fetchImpl: f, publicFetch: async () => ({ ok: true, status: 200 }) });
    const bad = r.checks.find((c) => c.name === '店铺身份');
    ok(bad && bad.status === 'FAIL' && /SHOP_IDENTITY_MISMATCH/.test(bad.detail),
      '令牌其实属于别的店时必须 FAIL', bad && bad.detail);
    ok(r.summary.exitCode !== 0, '店身份不符时退出码非零');
  }

  console.log('=== 主题与数据读数 ===');
  {
    const f = makeFetch();
    const r = await smoke.runSmoke({ env: baseEnv, fetchImpl: f, publicFetch: async () => ({ ok: true, status: 200 }) });
    const t = r.checks.find((c) => c.name === '主题');
    ok(t && t.status === 'PASS' && /dorjea-os2-2-0-3/.test(t.detail) && /draft 2/.test(t.detail),
      '主题项报出线上主题名与 draft 数', t && t.detail);
    ok(r.data.liveTheme === 'dorjea-os2-2-0-3' && r.data.drafts === 2, '结构化读数可用', JSON.stringify(r.data));
    ok(r.data.currency === 'USD', '币种从 shop.json 读出', r.data.currency);
  }
  {
    const f = makeFetch({ '/themes.json': { themes: [{ id: 2, name: 'only-draft', role: 'unpublished' }] } });
    const r = await smoke.runSmoke({ env: baseEnv, fetchImpl: f, publicFetch: async () => ({ ok: true, status: 200 }) });
    const t = r.checks.find((c) => c.name === '主题');
    ok(t && t.status === 'FAIL', '读不到线上主题时必须 FAIL（不是 GAP）', t && t.detail);
  }

  console.log('=== 数据缺口要报 GAP，不能报 FAIL ===');
  {
    const f = makeFetch();
    const r = await smoke.runSmoke({ env: baseEnv, fetchImpl: f, publicFetch: async () => ({ ok: true, status: 200 }) });
    const p = r.checks.find((c) => c.name === '商品');
    ok(p && p.status === 'GAP' && /0/.test(p.detail), '0 商品报 GAP 并报出数量', p && p.detail);
    ok(r.summary.exitCode === 0, '只有数据缺口时退出码仍为 0', r.summary.exitCode);
    const a = r.checks.find((c) => c.name === '博客');
    ok(a && a.status === 'GAP' && a.detail.indexOf('藏香是什么') >= 0, '中文 blog handle 被点名', a && a.detail);
  }
  {
    const f = makeFetch({ '/products.json': { products: [{ id: 1, title: 'A' }, { id: 2, title: 'B' }] } });
    const r = await smoke.runSmoke({ env: baseEnv, fetchImpl: f, publicFetch: async () => ({ ok: true, status: 200 }) });
    const p = r.checks.find((c) => c.name === '商品');
    ok(p && p.status === 'PASS' && /2/.test(p.detail), '有货时报 PASS', p && p.detail);
  }

  console.log('=== 公开站探活 ===');
  {
    const f = makeFetch();
    const seen = [];
    const pub = async (url) => { seen.push(url); return { ok: url.indexOf('llms.txt') < 0, status: url.indexOf('llms.txt') < 0 ? 200 : 404 }; };
    const r = await smoke.runSmoke({ env: baseEnv, fetchImpl: f, publicFetch: pub });
    const l = r.checks.find((c) => c.name === '公开站');
    ok(seen.length >= 4, '公开站至少探 4 个入口', seen.length);
    ok(l && l.status === 'GAP' && /llms\.txt/.test(l.detail), '公开站 404 记为 GAP 并点名路径', l && l.detail);
  }
  {
    const f = makeFetch();
    const r = await smoke.runSmoke({ env: baseEnv, fetchImpl: f, publicFetch: async () => ({ ok: false, status: 500 }) });
    const l = r.checks.find((c) => c.name === '公开站');
    ok(l && l.status === 'FAIL', '公开站 500 记为 FAIL', l && l.detail);
  }

  console.log('=== 令牌不得进入报告 ===');
  {
    const f = makeFetch();
    const r = await smoke.runSmoke({ env: baseEnv, fetchImpl: f, publicFetch: async () => ({ ok: true, status: 200 }) });
    const text = JSON.stringify(r) + smoke.formatSmoke(r);
    ok(text.indexOf(CANARY) < 0, '报告里不出现令牌明文');
    ok(!/Authorization/i.test(text), '报告里不出现 Authorization 头');
  }

  console.log('=== 汇总口径 ===');
  {
    const f = makeFetch();
    const r = await smoke.runSmoke({ env: baseEnv, fetchImpl: f, publicFetch: async () => ({ ok: true, status: 200 }) });
    ok(r.summary.pass + r.summary.gap + r.summary.fail === r.checks.length,
      'PASS+GAP+FAIL 等于检查项总数', JSON.stringify(r.summary) + ' vs ' + r.checks.length);
    ok(r.checks.every((c) => c.name && c.status && typeof c.detail === 'string'), '每项都有名称/状态/明细');
    ok(r.checks.length >= 8, '检查项不少于 8 个', r.checks.length);
    const line = smoke.formatSmoke(r);
    ok(/PASS \d+ \/ GAP \d+ \/ FAIL \d+/.test(line), '输出含三项计数行', line.split('\n').pop());
  }

  console.log('\nDorjea live smoke contract: PASS ' + pass + ' / FAIL ' + fail);
  if (fail) process.exitCode = 1;
})();
