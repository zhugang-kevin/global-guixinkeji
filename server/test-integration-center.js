// ============================================================
// test-integration-center.js — 第三方服务平台统一接入中心
// ============================================================
'use strict';
require('./test-setup');
const { dataDir: DATA } = require('./test-isolate');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { server } = require('./platform-api');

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

(async function main() {
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const PORT = server.address().port;
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'guixin-integration-center-'));
  const keyFile = path.join(tmpDir, 'id_rsa');
  fs.writeFileSync(keyFile, 'test-key');
  const ENV_KEYS = ['PINGPONG_SFTP_USER', 'PINGPONG_SFTP_PRIVATE_KEY_PATH', 'PINGPONG_SFTP_REMOTE_ROOT', 'PINGPONG_SFTP_ENVIRONMENT'];
  const saved = Object.fromEntries(ENV_KEYS.map(k => [k, process.env[k]]));
  try {
    section('A. 权限与核心结构');
    const sa = await request(PORT, 'POST', '/api/auth/login', { username: 'superadmin', password: process.env.SUPERADMIN_PWD });
    const saToken = sa.body && sa.body.token;
    ok(sa.status === 200 && !!saToken, '超级管理员登录成功');
    const email = 'integration.merchant@example.test', pwd = 'Integration!2026';
    await request(PORT, 'POST', '/api/auth/register', { email, password: pwd, displayName: '接入中心测试商家' });
    await request(PORT, 'POST', '/api/admin/authorize', { username: email, authorized: true, paymentMethod: '演示对公', paymentAmount: 1999, plan: 'starter', months: 12 }, saToken);
    const mLogin = await request(PORT, 'POST', '/api/auth/login', { email, password: pwd });
    const mToken = mLogin.body && mLogin.body.token;
    ok(!!mToken, '普通商家登录成功');

    const unauth = await request(PORT, 'GET', '/api/services/integration-center', undefined, null);
    ok(unauth.status === 401, '未登录读取接入中心返回 401');

    const mres = await request(PORT, 'GET', '/api/services/integration-center', undefined, mToken);
    const services = (mres.body && mres.body.services) || [];
    const byId = Object.fromEntries(services.map(s => [s.id, s]));
    const ids = ['theme_library', 'design_service', 'shopify', 'ai_content', 'logistics_yunexpress', 'pingpong_open_platform', 'pingpong_terminal', 'pingpong_sftp', 'customs_9610', 'identity_portal'];
    ok(mres.status === 200 && mres.body.ok === true && mres.body.role === 'merchant', '商家读取接入中心成功');
    ok(ids.every(id => byId[id]), '接入中心覆盖主题、UI/UX、Shopify、内容 AI、物流、PingPong 开放平台/终端/SFTP、9610、门户全部服务', Object.keys(byId));
    ok(mres.body.summary && mres.body.summary.total === services.length && mres.body.summary.themeCount >= 6, '主题库数量与总服务数真实汇总', mres.body.summary);
    ok(byId.theme_library.state === 'ready' && /6 个行业主题/.test(byId.theme_library.stateLabel), '主题库状态如实显示 6 个行业主题可用');
    ok(byId.design_service.state === 'available' && /UI\/UX/.test(byId.design_service.name), 'UI/UX 增值服务作为可选服务出现在接入中心');
    ok(byId.shopify.state === 'not_configured' && byId.shopify.actionView === 'stores', '未连接 Shopify 店铺时状态为未配置并给出入口');
    ok(byId.pingpong_open_platform.state === 'not_configured' && byId.pingpong_open_platform.actionView === 'settlement', '未保存 PingPong 开放平台凭证时如实显示未配置');
    ok(byId.pingpong_sftp.state === 'external_required' && /官方/.test(byId.pingpong_sftp.externalRequirement || ''), 'PingPong SFTP 未配置时标为待官方开通并说明外部条件');
    ok(byId.customs_9610.state === 'manual_fallback' && /兜底/.test(byId.customs_9610.stateLabel), '单一窗口未配置时明确使用清单导出/回执导入兜底');
    ok(byId.customs_9610.platformIsDeclarant === false && byId.customs_9610.authorizationOnly === true && Array.isArray(byId.customs_9610.fulfillmentPaths) && byId.customs_9610.fulfillmentPaths.length === 2 && /物流公司/.test(byId.customs_9610.description || '') && /外贸公司/.test(byId.customs_9610.description || '') && /不作为.*申报主体/.test(byId.customs_9610.externalRequirement || ''), '9610 接入项明确平台非申报主体并覆盖物流直发与外贸代理出口双路径');
    ok(byId.logistics_yunexpress.scope === 'platform' && ['not_configured', 'pending_verification', 'verified'].includes(byId.logistics_yunexpress.state), '云途平台级共享通道状态来源真实');
    ok(mres.body.services.every(s => Array.isArray(s.guide) && s.guide.length > 0), '每项服务都给出可执行接入步骤');
    const dump = JSON.stringify(mres.body);
    ok(!/OPC_DATA_KEY|SSO_SECRET/i.test(dump) && !services.some(s => ['appSecret', 'secretKey', 'accessToken', 'privateKey', 'brokerToken', 'signerToken'].some(k => Object.prototype.hasOwnProperty.call(s, k))), '接入中心响应不泄露任何密钥/令牌字段');

    section('B. 状态随真实配置变化');
    const st = await request(PORT, 'POST', '/api/stores/add', { name: '接入中心 Shopify 店', platform: 'Shopify', status: 'active', shopDomain: 'integration-test.myshopify.com' }, mToken);
    ok(st.status === 200 && st.body.ok, '商家新增真实 Shopify 店铺', st.body);
    const mres2 = await request(PORT, 'GET', '/api/services/integration-center', undefined, mToken);
    const shop2 = (mres2.body.services || []).find(s => s.id === 'shopify');
    ok(shop2 && shop2.state === 'connected' && /1 家 Shopify 店铺/.test(shop2.stateLabel), '新增 Shopify 店铺后接入中心状态变为已连接');

    process.env.PINGPONG_SFTP_ENVIRONMENT = 'test';
    process.env.PINGPONG_SFTP_USER = 'sftp-user';
    process.env.PINGPONG_SFTP_PRIVATE_KEY_PATH = keyFile;
    process.env.PINGPONG_SFTP_REMOTE_ROOT = 'client/login';
    const mres3 = await request(PORT, 'GET', '/api/services/integration-center', undefined, mToken);
    const sf3 = (mres3.body.services || []).find(s => s.id === 'pingpong_sftp');
    ok(sf3 && sf3.state === 'configured' && /已配置/.test(sf3.stateLabel), '配置 SFTP 环境后接入中心如实变为已配置');

    const ares = await request(PORT, 'GET', '/api/services/integration-center', undefined, saToken);
    ok(ares.status === 200 && ares.body.ok && ares.body.role === 'superadmin' && (ares.body.services || []).some(s => s.id === 'customs_9610' && s.actionView === 'admin'), '平台负责人视角显示平台级配置入口');
    ok(!JSON.stringify(ares.body).includes('test-key'), '平台视角同样不泄露私钥内容');
  } catch (e) {
    fail++;
    console.log('  ❌ 未捕获异常：' + (e && e.stack || e));
  } finally {
    for (const k of ENV_KEYS) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (e) { /* ignore */ }
    try { server.closeAllConnections(); server.close(); } catch (e) { /* ignore */ }
  }
  console.log('\n============================================');
  console.log('平台统一服务接入中心：通过 ' + pass + ' / 失败 ' + fail);
  console.log('============================================');
  if (fail) process.exitCode = 1;
})();
