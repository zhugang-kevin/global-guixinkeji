// ============================================================
// test-pingpong-api.js — PingPong 开放平台官方认证/验证全链路
// ============================================================
'use strict';
require('./test-setup');
const { dataDir: DATA } = require('./test-isolate');
const http = require('http');

let pass = 0, fail = 0;
function ok(cond, msg, extra) {
  if (cond) { pass++; console.log('  ✅ ' + msg); }
  else { fail++; console.log('  ❌ ' + msg + (extra === undefined ? '' : ' → ' + JSON.stringify(extra))); }
}
function section(t) { console.log('\n[' + t + ']'); }

function request(port, method, p, body, token) {
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? null : Buffer.from(JSON.stringify(body), 'utf8');
    const headers = {};
    if (payload) { headers['Content-Type'] = 'application/json'; headers['Content-Length'] = payload.length; }
    if (token) headers.Authorization = 'Bearer ' + token;
    const r = http.request({ host: '127.0.0.1', port, path: p, method, headers }, res => {
      let buf = '';
      res.setEncoding('utf8');
      res.on('data', c => buf += c);
      res.on('end', () => {
        let j = null; try { j = JSON.parse(buf); } catch (e) { j = { _raw: buf }; }
        resolve({ status: res.statusCode, body: j });
      });
    });
    r.on('error', reject);
    if (payload) r.write(payload);
    r.end();
  });
}

function startIdentityStub() {
  return new Promise(resolve => {
    const state = { requests: [] };
    const s = http.createServer((req, res) => {
      let raw = '';
      req.on('data', c => raw += c);
      req.on('end', () => {
        if (req.url !== '/api/collections/resolve') { res.writeHead(404); return res.end('{}'); }
        if (req.headers['x-sso-secret'] !== 'pp-test-sso') { res.writeHead(403); return res.end('{"error":"forbidden"}'); }
        let b = {}; try { b = JSON.parse(raw || '{}'); } catch (e) { b = {}; }
        state.requests.push({ email: b.email, system: b.system, provider: b.provider });
        const accounts = {
          'pp.ok@example.test': { id: 'col-ok', system: 'global', provider: 'pingpong', status: 'verified', fields: { environment: 'sandbox', appId: 'app-ok', appSecret: 'secret-ok', clientId: 'client-ok' } },
          'pp.bad@example.test': { id: 'col-bad', system: 'global', provider: 'pingpong', status: 'verified', fields: { environment: 'sandbox', appId: 'app-bad', appSecret: 'secret-bad' } },
          'pp.rate@example.test': { id: 'col-rate', system: 'global', provider: 'pingpong', status: 'verified', fields: { environment: 'sandbox', appId: 'app-429', appSecret: 'x' } },
          'pp.down@example.test': { id: 'col-down', system: 'global', provider: 'pingpong', status: 'verified', fields: { environment: 'sandbox', appId: 'app-500', appSecret: 'x' } },
          'pp.code@example.test': { id: 'col-code', system: 'global', provider: 'pingpong', status: 'verified', fields: { environment: 'sandbox', appId: 'app-code', appSecret: 'x' } },
          'pp.empty@example.test': { id: 'col-empty', system: 'global', provider: 'pingpong', status: 'verified', fields: { environment: 'sandbox', appId: 'app-empty', appSecret: 'x' } },
          'pp.unverified@example.test': { id: 'col-unv', system: 'global', provider: 'pingpong', status: 'unverified', fields: { environment: 'sandbox', appId: 'app-ok', appSecret: 'secret-ok' } }
        };
        const account = accounts[String(b.email || '').toLowerCase()];
        if (!account) { res.writeHead(404, { 'Content-Type': 'application/json' }); return res.end('{"ok":false,"code":"ACCOUNT_REQUIRED"}'); }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, account }));
      });
    });
    s.listen(0, '127.0.0.1', () => resolve({ state, port: s.address().port, server: s }));
  });
}

function startPingPongStub() {
  return new Promise(resolve => {
    const state = { tokenRequests: [], sawAuthHeader: false };
    const s = http.createServer((req, res) => {
      if (req.headers.authorization) state.sawAuthHeader = true;
      const u = new URL(req.url, 'http://127.0.0.1');
      if (u.pathname !== '/v2/token/get') { res.writeHead(404); return res.end('{}'); }
      const appId = u.searchParams.get('app_id'), secret = u.searchParams.get('app_secret');
      state.tokenRequests.push({ appIdPresent: !!appId, secretPresent: !!secret, appId: appId || '' });
      const json = (status, obj) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj)); };
      if (appId === 'app-ok' && secret === 'secret-ok') return json(200, { code: 0, message: 'ok', data: { access_token: 'pp-token-1', expires_in: 7200 } });
      if (appId === 'app-bad') return json(401, { code: 401, message: 'invalid credentials' });
      if (appId === 'app-429') return json(429, { code: 429, message: 'too many requests' });
      if (appId === 'app-500') return json(500, { code: 500, message: 'service unavailable' });
      if (appId === 'app-code') return json(200, { code: 10009, message: 'data_not_found' });
      if (appId === 'app-empty') return json(200, { code: 0, message: 'ok', data: {} });
      if (appId === 'app-close') { req.socket.destroy(); return; }
      return json(400, { code: 400, message: 'bad request' });
    });
    s.listen(0, '127.0.0.1', () => resolve({ state, port: s.address().port, server: s }));
  });
}

async function main() {
  const ident = await startIdentityStub();
  const pp = await startPingPongStub();
  const saved = { IDENTITY_URL: process.env.IDENTITY_URL, SSO_SECRET: process.env.SSO_SECRET, PINGPONG_API_BASE: process.env.PINGPONG_API_BASE };
  process.env.IDENTITY_URL = 'http://127.0.0.1:' + ident.port;
  process.env.SSO_SECRET = 'pp-test-sso';
  process.env.PINGPONG_API_BASE = 'http://127.0.0.1:' + pp.port;
  let server, pingpongApi, account;
  try {
    pingpongApi = require('./pingpong-api');
    account = require('./account-client');
    const { server: srv } = require('./platform-api');
    server = srv;
    await new Promise(r => server.listen(0, '127.0.0.1', r));
    const PORT = server.address().port;
    const sa = await request(PORT, 'POST', '/api/auth/login', { username: 'superadmin', password: process.env.SUPERADMIN_PWD });
    const saToken = sa.body.token;

    section('A. 官方环境与常量');
    ok(pingpongApi.ENDPOINTS.production === 'https://gateway.pingpongx.com' &&
      pingpongApi.ENDPOINTS.sandbox === 'https://sandbox-gateway.pingpongx.com' &&
      pingpongApi.ENDPOINTS.test === 'https://test-gateway.pingpongx.com', '三个官方环境域名与公开文档一致');
    ok(pingpongApi.TOKEN_PATH === '/v2/token/get' && pingpongApi.TOKEN_TTL_DEFAULT === 7200, '官方 token 路径与 7200 秒默认有效期一致');
    ok(pingpongApi.endpointFor('production', {}) === 'https://gateway.pingpongx.com' &&
      pingpongApi.endpointFor('sandbox', {}) === 'https://sandbox-gateway.pingpongx.com' &&
      pingpongApi.endpointFor('test', {}) === 'https://test-gateway.pingpongx.com' &&
      pingpongApi.endpointFor('weird', {}) === 'https://gateway.pingpongx.com', '未知环境回落生产，不拼不存在的域名');
    ok(!pingpongApi.hasCreds({ fields: {} }) && pingpongApi.hasCreds({ fields: { appId: 'a', appSecret: 'b' } }), 'appId/appSecret 缺一即视为无凭证');

    section('B. 官方 token 接口：成功、缓存与错误映射');
    pingpongApi.clearTokenCache();
    const before = pp.state.tokenRequests.length;
    const a1 = await pingpongApi.getAccessToken({ fields: { environment: 'sandbox', appId: 'app-ok', appSecret: 'secret-ok' } }, {});
    ok(a1.ok && typeof a1.accessToken === 'string' && a1.accessToken.length > 0 && a1.expiresIn === 7200 && a1.environment === 'sandbox', '用 appId/appSecret 调用 /v2/token/get 成功并返回 7200 秒有效期');
    ok(pp.state.tokenRequests.length === before + 1 && pp.state.tokenRequests[pp.state.tokenRequests.length - 1].appId === 'app-ok' && pp.state.tokenRequests[pp.state.tokenRequests.length - 1].secretPresent && !pp.state.sawAuthHeader, 'token 请求带 app_id/app_secret 查询参数，且无需提前带 Authorization');
    const a2 = await pingpongApi.getAccessToken({ fields: { environment: 'sandbox', appId: 'app-ok', appSecret: 'secret-ok' } }, {});
    ok(a2.ok && a2.cached === true && pp.state.tokenRequests.length === before + 1, '同凭证二次调用命中内存缓存，不重复请求官方 token');
    pingpongApi.clearTokenCache();
    const bad = await pingpongApi.getAccessToken({ fields: { environment: 'sandbox', appId: 'app-bad', appSecret: 'x' } }, {});
    ok(!bad.ok && bad.code === 'PINGPONG_AUTH_FAILED' && bad.httpStatus === 401, '401 凭证错误映射为 PINGPONG_AUTH_FAILED');
    const rate = await pingpongApi.getAccessToken({ fields: { environment: 'sandbox', appId: 'app-429', appSecret: 'x' } }, {});
    ok(!rate.ok && rate.code === 'PINGPONG_RATE_LIMITED' && rate.httpStatus === 429, '429 限流映射为 PINGPONG_RATE_LIMITED');
    const down = await pingpongApi.getAccessToken({ fields: { environment: 'sandbox', appId: 'app-500', appSecret: 'x' } }, {});
    ok(!down.ok && down.code === 'PINGPONG_UNAVAILABLE' && down.httpStatus === 500, '5xx 映射为 PINGPONG_UNAVAILABLE');
    const biz = await pingpongApi.getAccessToken({ fields: { environment: 'sandbox', appId: 'app-code', appSecret: 'x' } }, {});
    ok(!biz.ok && biz.code === 'PINGPONG_AUTH_FAILED' && biz.providerCode === 10009, '业务 code!=0 不当作成功');
    const empty = await pingpongApi.getAccessToken({ fields: { environment: 'sandbox', appId: 'app-empty', appSecret: 'x' } }, {});
    ok(!empty.ok && empty.code === 'PINGPONG_UNAVAILABLE' && /缺少授权凭证/.test(empty.msg), '响应缺少 access_token 明确失败');
    const net = await pingpongApi.getAccessToken({ fields: { environment: 'sandbox', appId: 'app-close', appSecret: 'x' } }, {});
    ok(!net.ok && net.code === 'PINGPONG_UNAVAILABLE', '连接中断映射为 PINGPONG_UNAVAILABLE');
    const noCred = await pingpongApi.getAccessToken({ fields: {} }, {});
    ok(!noCred.ok && noCred.code === 'NO_CREDENTIAL', '缺凭证不发请求，返回 NO_CREDENTIAL');

    section('C. 商家自助验证与对账单边界');
    pingpongApi.clearTokenCache();
    const okAccount = (await account.resolveCollection('pp.ok@example.test', 'global', 'pingpong'));
    ok(!!okAccount && okAccount.status === 'verified' && okAccount.fields.appId === 'app-ok', '从门户金库读取当前商家自己的 PingPong 账户');
    const v1 = await pingpongApi.verifyAccount('pp.ok@example.test');
    ok(v1.ok && v1.verified === true && v1.environment === 'sandbox' && v1.expiresIn > 0 && !('accessToken' in v1), 'verifyAccount 返回已验证状态，不向前端返回 access_token');
    ok(/官方授权验证/.test(v1.note || '') && /SFTP/.test(v1.note || '') && /表格导入/.test(v1.note || ''), '验证成功说明官方对账通过 SFTP 提供且当前以表格导入兜底');
    const vBad = await pingpongApi.verifyAccount('pp.bad@example.test');
    ok(!vBad.ok && vBad.code === 'PINGPONG_AUTH_FAILED', '错误凭证验证失败，不报成功');
    const vNone = await pingpongApi.verifyAccount('pp.none@example.test');
    ok(!vNone.ok && vNone.code === 'NO_CREDENTIAL', '未录入 PingPong 账户返回 NO_CREDENTIAL');
    const syncOk = await pingpongApi.fetchStatements({ owner: 'pp.ok@example.test', from: '2026-12-01', to: '2026-12-20' });
    ok(!syncOk.ok && syncOk.code === 'NOT_IMPLEMENTED' && syncOk.authVerified === true && syncOk.officialChannel === 'sftp' && /SFTP/.test(syncOk.msg || ''), '已通过官方凭证验证后，自动 SFTP 拉取未开通仍诚实返回 NOT_IMPLEMENTED 并指向官方 SFTP 服务');
    const syncUnv = await pingpongApi.fetchStatements({ owner: 'pp.unverified@example.test' });
    ok(!syncUnv.ok && syncUnv.code === 'ACCOUNT_UNVERIFIED', '门户未验证账户不允许同步');
    const syncNone = await pingpongApi.fetchStatements({ owner: 'pp.none@example.test' });
    ok(!syncNone.ok && syncNone.code === 'NO_CREDENTIAL', '无账户同步返回 NO_CREDENTIAL');
    const syncBad = await pingpongApi.fetchStatements({ owner: 'pp.bad@example.test' });
    ok(!syncBad.ok && syncBad.code === 'PINGPONG_AUTH_FAILED', '凭证失效时同步返回 PINGPONG_AUTH_FAILED，不伪造回款');

    section('D. HTTP：商家验证接口 /api/settlement/pingpong/verify');
    for (const email of ['pp.ok@example.test', 'pp.bad@example.test', 'pp.rate@example.test', 'pp.down@example.test', 'pp.unverified@example.test', 'pp.none@example.test']) {
      const pwd = 'PingPongTest!2026';
      await request(PORT, 'POST', '/api/auth/register', { email, password: pwd, displayName: 'PingPong 测试' });
      await request(PORT, 'POST', '/api/admin/authorize', { username: email, authorized: true, paymentMethod: '演示对公', paymentAmount: 1999, plan: 'starter', months: 12 }, saToken);
    }
    const login = async email => (await request(PORT, 'POST', '/api/auth/login', { email, password: 'PingPongTest!2026' })).body.token;
    const okToken = await login('pp.ok@example.test');
    const badToken = await login('pp.bad@example.test');
    const rateToken = await login('pp.rate@example.test');
    const downToken = await login('pp.down@example.test');
    const noneToken = await login('pp.none@example.test');
    const unvToken = await login('pp.unverified@example.test');
    const hOk = await request(PORT, 'POST', '/api/settlement/pingpong/verify', {}, okToken);
    ok(hOk.status === 200 && hOk.body.ok && hOk.body.verified === true && hOk.body.environment === 'sandbox', 'HTTP 验证接口对合法凭证返回 200 已验证');
    ok(JSON.stringify(hOk.body).indexOf('pp-token-1') < 0 && JSON.stringify(hOk.body).indexOf('secret-ok') < 0, '验证响应不泄露 access_token/appSecret');
    const hBad = await request(PORT, 'POST', '/api/settlement/pingpong/verify', {}, badToken);
    ok(hBad.status === 400 && hBad.body.code === 'PINGPONG_AUTH_FAILED', 'HTTP 错误凭证返回 400 PINGPONG_AUTH_FAILED', hBad.status + ':' + hBad.body.code);
    const hRate = await request(PORT, 'POST', '/api/settlement/pingpong/verify', {}, rateToken);
    ok(hRate.status === 429 && hRate.body.code === 'PINGPONG_RATE_LIMITED', 'HTTP 限流返回 429 PINGPONG_RATE_LIMITED');
    const hDown = await request(PORT, 'POST', '/api/settlement/pingpong/verify', {}, downToken);
    ok(hDown.status === 502 && hDown.body.code === 'PINGPONG_UNAVAILABLE', 'HTTP 上游异常返回 502 PINGPONG_UNAVAILABLE');
    const hNone = await request(PORT, 'POST', '/api/settlement/pingpong/verify', {}, noneToken);
    ok(hNone.status === 412 && hNone.body.code === 'NO_CREDENTIAL', 'HTTP 无账户返回 412 NO_CREDENTIAL');
    const hUnv = await request(PORT, 'POST', '/api/settlement/pingpong/verify', {}, unvToken);
    ok(hUnv.status === 200 && hUnv.body.verified === true, '未标记已验证但凭证仍有效的商家也可先做官方授权验证');
    const hSyncOk = await request(PORT, 'POST', '/api/settlement/pingpong/sync', {}, okToken);
    ok(hSyncOk.status === 400 && hSyncOk.body.code === 'NOT_IMPLEMENTED' && hSyncOk.body.authVerified === true, 'HTTP 同步在凭证验证后仍明确返回 NOT_IMPLEMENTED（CSV 兜底）', hSyncOk.status + ':' + hSyncOk.body.code);
    const hSyncBad = await request(PORT, 'POST', '/api/settlement/pingpong/sync', {}, badToken);
    ok(hSyncBad.status === 400 && hSyncBad.body.code === 'PINGPONG_AUTH_FAILED', 'HTTP 同步遇到错误凭证返回 PINGPONG_AUTH_FAILED');
    ok(!/secret-ok|pp-token-1/.test(JSON.stringify(hOk.body) + JSON.stringify(hSyncOk.body)), '任何 HTTP 响应都不回显密钥或授权令牌');
  } catch (e) {
    fail++;
    console.log('  ❌ 未捕获异常：' + (e && e.stack || e));
  } finally {
    pingpongApi = pingpongApi || {};
    try { if (pingpongApi.clearTokenCache) pingpongApi.clearTokenCache(); } catch (e) {}
    try { if (server) server.closeAllConnections(); if (server) server.close(); } catch (e) {}
    try { ident.server.closeAllConnections(); ident.server.close(); } catch (e) {}
    try { pp.server.closeAllConnections(); pp.server.close(); } catch (e) {}
    for (const k of Object.keys(saved)) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
  }
  console.log('\n============================================');
  console.log('PingPong 官方认证/验证：通过 ' + pass + ' / 失败 ' + fail);
  console.log('============================================');
  if (fail) process.exitCode = 1;
}
main();
