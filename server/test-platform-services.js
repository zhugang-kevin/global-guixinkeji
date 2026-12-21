// ============================================================
// test-platform-services.js — 平台级支付/报关服务目录与官方指南
// ------------------------------------------------------------
// 验证：
//   · 超级管理员平台管理新增的 PingPong 与单一窗口服务总览
//   · 官方公开资料（SFTP 对账、单一窗口 9610 流程/政策）已固化且可查
//   · 权限边界：未登录 401、普通商家 403、超级管理员 200
//   · 商家端对账指南与单一窗口办事指南可读且不泄露任何凭据
// ============================================================
'use strict';
require('./test-setup');
process.env.SSO_SECRET = process.env.SSO_SECRET || 'platform-services-test-sso';
require('./test-isolate');
const fs = require('fs');
const path = require('path');
const http = require('http');
const catalog = require('./platform-service-catalog');
const rolePolicy = require('./platform-role-policy');
const pingpongApi = require('./pingpong-api');
const pingpongInStore = require('./pingpong-instore');

let pass = 0, fail = 0;
function ok(cond, name, extra) {
  if (cond) { pass++; console.log('  ✅ ' + name); }
  else { fail++; console.log('  ❌ ' + name + (extra === undefined ? '' : ' → ' + extra)); }
}
function section(name) { console.log('\n[' + name + ']'); }

function request(port, method, p, body, token) {
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? null : Buffer.from(JSON.stringify(body), 'utf8');
    const headers = {};
    if (payload) { headers['Content-Type'] = 'application/json'; headers['Content-Length'] = payload.length; }
    if (token) headers.Authorization = 'Bearer ' + token;
    const r = http.request({ host: '127.0.0.1', port, path: p, method, headers }, res => {
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        let json = null; try { json = JSON.parse(text); } catch (e) { json = { _raw: text }; }
        resolve({ status: res.statusCode, body: json });
      });
    });
    r.on('error', reject);
    if (payload) r.write(payload);
    r.end();
  });
}

(async function main() {
  const { server } = require('./platform-api');
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  try {
    section('A. 官方资料目录已固化');
    const pp = catalog.PINGPONG;
    const rec = pp.reconciliation;
    ok(rec.sftp.test === 'test-ppsftp.pingpongx.com:22222' && rec.sftp.production === 'ppsftp.pingpongx.com:22222', 'PingPong SFTP 测试/生产地址与官方文档一致');
    ok(rec.applyTo === 'acq-tech-mc@pingpongx.com' && rec.applyCc === 'acq-ts@pingpongx.com', 'PingPong SFTP 申请邮箱与抄送邮箱与官方文档一致');
    ok(rec.materials.some(x => /服务器 IP/.test(x)) && rec.materials.some(x => /RSA 公钥/.test(x)) && rec.materials.some(x => /ClientId/.test(x)), 'SFTP 申请材料含服务器 IP、RSA 公钥与 ClientId');
    ok(rec.sheets.some(x => /Settlement Report/.test(x)) && rec.sheets.some(x => /Refund/.test(x)) && rec.sheets.some(x => /Adjustment/.test(x)), '官方对账单工作表清单完整');
    ok(rec.cycles.length === 3 && /UTC\+0/.test(rec.cyclesNote), '日/周/月结算周期与 UTC+0 规则已固化');
    ok(pp.services.some(s => s.id === 'instore' && s.state === 'implemented') &&
      pp.services.some(s => s.id === 'sftp-recon' && s.state === 'application_required') &&
      pp.services.some(s => s.id === 'online-checkout' && s.state === 'not_integrated'), 'PingPong 服务目录如实区分已接入、需申请与未接入');
    ok(pingpongApi.RECONCILIATION && pingpongApi.RECONCILIATION.sftp.production === rec.sftp.production, 'PingPong 适配器导出一致的官方对账指南');

    const sw = catalog.SINGLE_WINDOW;
    const ex = sw.export9610;
    ok(sw.website === 'https://www.singlewindow.cn' && sw.categories.includes('跨境电商') && sw.categories.includes('货物申报') && Array.isArray(sw.officialLinks) && sw.officialLinks.some(l => /singlewindow\.cn/.test(l.url)), '单一窗口官网、主要服务类别与官方入口已固化');
    ok(ex.eightSame.length === 8 && ex.eightSame.every(x => /同一/.test(x)), '9610 汇总申报“八同原则”八项齐全');
    ok(ex.statisticsModes.some(x => x.code === 'B' && /10 位/.test(x.rule)) && ex.statisticsModes.some(x => x.code === 'A' && /5000 元/.test(x.qualification || '') === false && /不再汇总/.test(x.rule)), '9610 业务类型 B 汇总申报与 A 简化申报口径已固化');
    ok(ex.declarationSteps.some(x => /次月 15 日前/.test(x)) && ex.declarationSteps.some(x => /无需传输收款单电子信息/.test(x)), '9610 汇总申报时限与 2024 年第 167 号简化规则已写明');
    ok(ex.policies.some(x => /2018 年第 194 号/.test(x)) && ex.policies.some(x => /2018 年第 113 号/.test(x)), '单一窗口官方政策依据（194/113 号公告）已固化');
    ok(sw.adapter && /CEB603Message/.test(sw.adapter.standard) && sw.adapter.modes.length === 3, '9610 CEB603/CEB604 适配器与三种通道模式说明已固化');
    ok(rolePolicy.ROLE.label === '第三方平台/技术服务商' && rolePolicy.ROLE.isMerchant === false && rolePolicy.ROLE.ownsGoods === false && rolePolicy.ROLE.isImportExportConsignee === false && rolePolicy.ROLE.isCustomsBroker === false && rolePolicy.ROLE.isCustomsDeclarant === false && rolePolicy.ROLE.isCrossBorderEcommercePlatformOperator === false && rolePolicy.ROLE.platformOwn9610RegistrationRequired === false && rolePolicy.ROLE.authorizedIntegrationOnly === true, '模式 A 角色边界：平台是第三方平台/技术服务商，不是商家、货主、收发货人、报关企业、跨境电商交易平台或申报主体');
    ok(rolePolicy.FULFILLMENT_PATHS.length === 2 && rolePolicy.FULFILLMENT_PATHS.some(p => p.id === 'logistics_direct' && /物流/.test(p.declaringParty || '')) && rolePolicy.FULFILLMENT_PATHS.some(p => p.id === 'foreign_trade_agent' && /外贸公司/.test(p.declaringParty || '')), '9610 双路径：物流公司直发与外贸公司/代理出口，并明确各自实际申报主体');
    ok(rolePolicy.FULFILLMENT_PATHS.every(p => Array.isArray(p.platformMustNot) && p.platformMustNot.length > 0 && Array.isArray(p.platformRole) && p.platformRole.length > 0), '双路径均写明平台职责与禁止事项');
    ok(ex.platformRole && ex.platformBoundary && ex.fulfillmentPaths && ex.fulfillmentPaths.length === 2 && ex.qualificationSteps.some(x => /物流公司直发/.test(x)) && ex.qualificationSteps.some(x => /外贸公司\/代理出口/.test(x)) && ex.qualificationSteps.some(x => /不注册为进出口货物收发货人/.test(x)) && !ex.qualificationSteps.some(x => /平台.*应.*注册为/.test(x)), '公开服务目录明确平台不注册为收发货人/报关企业，并覆盖物流直发与外贸代理出口双路径');
    const viewsSrc = fs.readFileSync(path.resolve(__dirname, '..', 'app', 'js', 'views.js'), 'utf8');
    ok(/cu_role_card/.test(viewsSrc) && /平台角色与两条履约路径/.test(viewsSrc) && /物流公司直发/.test(viewsSrc) && /外贸公司\/代理出口/.test(viewsSrc) && /平台不冒充任何申报主体/.test(viewsSrc), '商家「出口报关」页面展示平台角色与双履约路径，不把平台写成申报主体');

    section('B. 权限与平台服务总览');
    const sa = await request(port, 'POST', '/api/auth/login', { username: 'superadmin', password: process.env.SUPERADMIN_PWD });
    const saToken = sa.body && sa.body.token;
    ok(sa.status === 200 && !!saToken, '超级管理员登录成功');
    const email = 'services.merchant@example.test', pwd = 'Services!2026';
    await request(port, 'POST', '/api/auth/register', { email, password: pwd, displayName: '服务总览测试商家' });
    await request(port, 'POST', '/api/admin/authorize', { username: email, authorized: true, paymentMethod: '演示对公', paymentAmount: 1999, plan: 'starter', months: 12 }, saToken);
    const mLogin = await request(port, 'POST', '/api/auth/login', { email, password: pwd });
    const mToken = mLogin.body && mLogin.body.token;
    ok(!!mToken, '普通商家登录成功');

    const hUnauth = await request(port, 'GET', '/api/admin/services/overview', undefined, null);
    ok(hUnauth.status === 401, '未登录查看平台服务总览返回 401');
    const hMerchant = await request(port, 'GET', '/api/admin/services/overview', undefined, mToken);
    ok(hMerchant.status === 403 && hMerchant.body.code === 'FORBIDDEN', '普通商家不能查看平台服务总览');
    const hAdmin = await request(port, 'GET', '/api/admin/services/overview', undefined, saToken);
    const o = hAdmin.body || {};
    ok(hAdmin.status === 200 && o.ok === true && o.updatedAt === '2026-12-20', '超级管理员获取平台服务总览成功');
    ok(Array.isArray(o.logistics && o.logistics.providers) && o.logistics.providers.some(p => p.id === 'yunexpress'), '总览包含平台物流通道（云途）');
    ok(o.pingpong && o.pingpong.stats && typeof o.pingpong.stats.configuredMerchants === 'number' && typeof o.pingpong.stats.orders === 'number' && typeof o.pingpong.stats.refunds === 'number', '总览包含 PingPong 平台汇总数量且不含商家明细');
    ok(o.pingpong && Array.isArray(o.pingpong.services) && o.pingpong.services.length >= 5 && o.pingpong.reconciliation && o.pingpong.reconciliation.sftp && JSON.stringify(o.pingpong).indexOf('secretKey') < 0 && JSON.stringify(o.pingpong).indexOf('appSecret') < 0, '总览包含 PingPong 官方服务目录、SFTP 指南且无密钥');
    ok(o.customs && o.customs.adapter && o.customs.adapter.mode === 'manual' && o.customs.adapter.configured === false && o.customs.guide && o.customs.guide.export9610, '总览包含 9610 授权通道状态与单一窗口指南');
    ok(o.customs.adapter.authorizationOnly === true && o.customs.adapter.platformIsDeclarant === false && /平台不作为申报主体/.test(o.customs.adapter.hint || ''), '适配器状态明确仅限实际申报主体授权、平台不是申报主体');
    ok(o.customs && o.customs.stats && typeof o.customs.stats.batches === 'number' && typeof o.customs.stats.attempts === 'number', '总览包含报关批次与提交尝试汇总数量');
    const ps = pingpongInStore.platformStats();
    ok(ps && ps.configuredMerchants === o.pingpong.stats.configuredMerchants && ps.orders === o.pingpong.stats.orders && ps.refunds === o.pingpong.stats.refunds, 'PingPong 汇总数量来自真实本地台账统计');

    section('C. 商家端官方指南（不泄露凭据）');
    const sampleCsv = ['交易时间,交易类型,交易币种,交易金额(原币),手续费(原币),入账金额(原币),备注', '2026-12-20,收款,USD,55.00,0.55,54.45,商家自助导入订单S001'].join(String.fromCharCode(10));
    const imp = await request(port, 'POST', '/api/settlement/pingpong/import', { csv: sampleCsv, fxRate: 7.2, platform: 'Shopify' }, mToken);
    ok(imp.status === 200 && imp.body.ok === true && imp.body.imported === 1, '普通商家可导入自己账号的 PingPong 对账单', imp.status + ':' + JSON.stringify(imp.body).slice(0, 180));
    const crossCsv = ['交易时间,交易类型,交易币种,交易金额(原币),手续费(原币),入账金额(原币),备注', '2026-12-20,收款,USD,66.00,0.66,65.34,越权尝试订单S002'].join(String.fromCharCode(10));
    const crossImp = await request(port, 'POST', '/api/settlement/pingpong/import', { csv: crossCsv, fxRate: 7.2, platform: 'Shopify', owner: 'other@example.test' }, mToken);
    ok(crossImp.status === 403 && crossImp.body.ok === false && crossImp.body.code === 'FORBIDDEN', '普通商家不能把对账单导入到其他账号', crossImp.status + ':' + JSON.stringify(crossImp.body).slice(0, 160));
    const rUnauth = await request(port, 'GET', '/api/settlement/pingpong/reconciliation', undefined, null);
    const rMerchant = await request(port, 'GET', '/api/settlement/pingpong/reconciliation', undefined, mToken);
    ok(rUnauth.status === 401, '未登录读取 PingPong 对账指南返回 401');
    ok(rMerchant.status === 200 && rMerchant.body.ok === true && rMerchant.body.guide && rMerchant.body.guide.sftp && rMerchant.body.sftpConfigured === false && rMerchant.body.autoPullAvailable === false, '商家可读取 PingPong 官方对账指南并明确自动拉取未开通');
    ok(/SFTP/.test(rMerchant.body.note || '') && /表格导入/.test(rMerchant.body.note || ''), 'PingPong 对账说明不再误称官方没有对账文件，正确指向 SFTP 与表格导入兜底');
    const cUnauth = await request(port, 'GET', '/api/customs/guide', undefined, null);
    const cMerchant = await request(port, 'GET', '/api/customs/guide', undefined, mToken);
    ok(cUnauth.status === 401, '未登录读取单一窗口指南返回 401');
    ok(cMerchant.status === 200 && cMerchant.body.ok === true && cMerchant.body.guide && cMerchant.body.guide.export9610 && cMerchant.body.guide.export9610.eightSame.length === 8 && cMerchant.body.adapter && cMerchant.body.adapter.mode === 'manual', '商家可读取单一窗口官方指南与 9610 通道状态');
    ok(cMerchant.body.guide.export9610.platformRole && cMerchant.body.guide.export9610.platformRole.isCustomsDeclarant === false && cMerchant.body.guide.export9610.fulfillmentPaths.length === 2 && /平台只做授权对接/.test(cMerchant.body.guide.export9610.platformBoundary || ''), '商家端指南返回模式 A 角色边界与双履约路径');
    ok(JSON.stringify(rMerchant.body).indexOf('SSO_SECRET') < 0 && JSON.stringify(o).indexOf('SSO_SECRET') < 0, '服务总览与指南不泄露服务器密文/密钥配置');

    section('D. PingPong 适配器边界文案与官方资料一致');
    ok(/SFTP/.test(pingpongApi.RECONCILIATION.boundary) && /不会伪造/.test(pingpongApi.RECONCILIATION.boundary), 'PingPong 对账边界说明强调 SFTP 申请前不伪造下载结果');
    const noCred = await pingpongApi.fetchStatements({ owner: 'nobody@example.test' });
    ok(noCred.ok === false && noCred.code === 'NO_CREDENTIAL', '未配置 PingPong 账户仍返回 NO_CREDENTIAL，不伪造回款');
  } catch (e) {
    fail++;
    console.log('  ❌ 未捕获异常：' + (e && e.stack || e));
  } finally {
    try { server.closeAllConnections(); } catch (e) {}
    try { server.close(); } catch (e) {}
  }
  console.log('\n============================================================');
  console.log('平台支付/报关服务目录与官方指南：通过 ' + pass + ' / 失败 ' + fail);
  console.log('============================================================');
  if (fail) process.exitCode = 1;
})();
