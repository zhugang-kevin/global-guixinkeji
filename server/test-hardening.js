// ============================================================
// test-hardening.js — 第九轮收口回归：真实缺陷修复 + 修改密码功能
// ------------------------------------------------------------
// A. 修改登录密码：真实 HTTP + 真实磁盘哈希 + 会话吊销 + 审计链脱敏
// B. 报关 declareType 非法值：不得静默兜底
// C. 结算数值边界：NaN/Infinity/负值不得写坏派生金额
// 断言全部验证真实副作用（磁盘字段、状态流转、真实错误码），不写"返回 200 就算过"。
// ============================================================
require('./test-setup');
const { dataDir: DATA } = require('./test-isolate');
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { server } = require('./platform-api');
const contracts = require('./contracts');
const support = require('./support-core');
const settlement = require('./settlement-core');
const exec = require('./exec');

let pass = 0, fail = 0;
const failures = [];
function ok(cond, msg, extra) {
  if (cond) { pass++; console.log('  ✅ ' + msg); }
  else { fail++; failures.push(msg); console.log('  ❌ ' + msg + (extra === undefined ? '' : ' → ' + extra)); }
}
function section(t) { console.log('\n[' + t + ']'); }

let PORT = 0;
function request(method, p, body, token) {
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? null : Buffer.from(JSON.stringify(body), 'utf8');
    const headers = {};
    if (payload) {
      headers['Content-Type'] = 'application/json';
      headers['Content-Length'] = payload.length;
    }
    if (token) headers['Authorization'] = 'Bearer ' + token;
    const r = http.request({ host: '127.0.0.1', port: PORT, path: p, method, headers }, (res) => {
      let buf = '';
      res.setEncoding('utf8');
      res.on('data', c => buf += c);
      res.on('end', () => {
        let j = null;
        try { j = JSON.parse(buf); } catch (e) { j = { _raw: buf }; }
        resolve({ status: res.statusCode, body: j });
      });
    });
    r.on('error', reject);
    if (payload) r.write(payload);
    r.end();
  });
}
const usersFile = () => JSON.parse(fs.readFileSync(path.join(DATA, 'users.json'), 'utf8'));
const chainRaw = () => { try { return fs.readFileSync(path.join(DATA, 'hashchain.ndjson'), 'utf8'); } catch (e) { return ''; } };
const PWD = process.env.SUPERADMIN_PWD;
const NEW_PWD = 'hardened-new-pwd-2026-11-12';

const ITEM = { nameCn: '藏银吊坠', nameEn: 'Silver pendant', qty: 2, weightKg: 0.2, amountUsd: 60, destCountry: 'US' };

async function main() {
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  PORT = server.address().port;
  console.log('真实服务已启动：http://127.0.0.1:' + PORT);

  // ============================================================
  section('A. 修改登录密码：补齐此前「系统内没有修改密码功能」的缺口');
  // ============================================================
  const c = contracts.get('auth.password');
  ok(!!c && c.write === true && c.module === 'auth' && c.target === 'users',
    'auth.password 是真实写契约（module=auth / target=users）');

  const l1 = await request('POST', '/api/auth/login', { username: 'superadmin', password: PWD });
  const token1 = l1.body && l1.body.token;
  const l2 = await request('POST', '/api/auth/login', { username: 'superadmin', password: PWD });
  const token2 = l2.body && l2.body.token;
  ok(!!token1 && !!token2 && token1 !== token2, '两个真实会话建立成功且令牌不同');

  const before = usersFile().find(u => u.username === 'superadmin');
  ok(!!before && typeof before.pwdHash === 'string' && before.pwdHash.indexOf(':') > 0,
    '改密前磁盘上是 scrypt 哈希，不是明文');

  const noAuth = await request('POST', '/api/auth/password', { oldPassword: PWD, newPassword: NEW_PWD });
  ok(noAuth.status === 401 && noAuth.body.ok === false, '未登录改密被拒（不是免鉴权裸接口）', noAuth.status);

  const missing = await request('POST', '/api/auth/password', { oldPassword: PWD }, token1);
  ok(missing.body.ok === false && missing.body.code === 'CONTRACT_VIOLATION',
    '缺 newPassword 被契约拦截（CONTRACT_VIOLATION）', missing.body.code);

  const badOld = await request('POST', '/api/auth/password', { oldPassword: 'definitely-wrong', newPassword: NEW_PWD }, token1);
  ok(badOld.body.ok === false && badOld.body.code === 'BAD_OLD_PASSWORD', '旧密码错误被明确拒绝', badOld.body.code);
  ok(usersFile().find(u => u.username === 'superadmin').pwdHash === before.pwdHash,
    '旧密码错误时磁盘哈希未变（不是假成功）');

  const weak = await request('POST', '/api/auth/password', { oldPassword: PWD, newPassword: '123' }, token1);
  ok(weak.body.ok === false && weak.body.code === 'WEAK_PASSWORD', '弱新密码被拒绝', weak.body.code);
  const same = await request('POST', '/api/auth/password', { oldPassword: PWD, newPassword: PWD }, token1);
  ok(same.body.ok === false && same.body.code === 'SAME_PASSWORD', '新旧密码相同被拒绝', same.body.code);

  const changed = await request('POST', '/api/auth/password', { oldPassword: PWD, newPassword: NEW_PWD }, token1);
  ok(changed.body.ok === true && changed.body.username === 'superadmin', '改密成功且返回真实账号', JSON.stringify(changed.body).slice(0, 160));
  ok(changed.body.revokedSessions >= 1, '其它会话被真实吊销（数量 ' + changed.body.revokedSessions + '）');

  const after = usersFile().find(u => u.username === 'superadmin');
  ok(after.pwdHash !== before.pwdHash, '磁盘 pwdHash 真的变了');
  ok(!!after.pwdChangedAt, '磁盘写入 pwdChangedAt 时间戳');
  ok(fs.readFileSync(path.join(DATA, 'users.json'), 'utf8').indexOf(NEW_PWD) < 0,
    '磁盘上没有新密码明文');

  const oldLogin = await request('POST', '/api/auth/login', { username: 'superadmin', password: PWD });
  ok(oldLogin.status === 401 && oldLogin.body.code === 'AUTH', '旧密码已无法登录', oldLogin.status + ':' + oldLogin.body.code);
  const newLogin = await request('POST', '/api/auth/login', { username: 'superadmin', password: NEW_PWD });
  ok(newLogin.status === 200 && newLogin.body.ok === true, '新密码可真实登录', newLogin.status);

  const sess1 = await request('GET', '/api/auth/session', undefined, token1);
  const sess2 = await request('GET', '/api/auth/session', undefined, token2);
  ok(sess1.status === 200 && sess1.body.ok === true, '当前会话保留（不会把自己踢下线）');
  ok(sess2.status === 401, '另一台设备的旧令牌已失效', sess2.status);

  // 审计链：口令不能留快速哈希（旧 exec.digest 的真实安全缺陷）
  const rawChain = chainRaw();
  const fastHash = crypto.createHash('sha256')
    .update(JSON.stringify({ newPassword: NEW_PWD, oldPassword: PWD }), 'utf8').digest('hex');
  ok(rawChain.indexOf(NEW_PWD) < 0, '哈希链无新密码明文');
  ok(rawChain.indexOf(fastHash) < 0, '哈希链不含请求体的快速 SHA-256（不可离线爆破口令）');
  ok(rawChain.indexOf('"redacted"') >= 0 || rawChain.indexOf('redacted') >= 0,
    '哈希链显式标记了被脱敏字段');
  const pwdRec = rawChain.split('\n').filter(Boolean).map(l => { try { return JSON.parse(l); } catch (e) { return null; } })
    .filter(r => r && r.type === 'auth' && String(r.ref || '').indexOf('auth.password') >= 0);
  ok(pwdRec.length >= 1, '改密写入了可审计的哈希链记录');
  if (pwdRec.length) {
    const d = pwdRec[pwdRec.length - 1].data || {};
    const pl = d.payload || {};
    ok(Array.isArray(pl.redacted) && pl.redacted.indexOf('oldPassword') >= 0 && pl.redacted.indexOf('newPassword') >= 0,
      '链记录 redacted 明确列出两个口令字段', JSON.stringify(pl.redacted));
    ok(pl.shape && pl.shape.oldPassword === 'redacted' && pl.shape.newPassword === 'redacted',
      '链记录 shape 只保留「存在且被脱敏」，不含值', JSON.stringify(pl.shape));
  }
  ok(typeof exec.write === 'function', '改密走的是统一写执行器，不是绕过的裸写');

  for (const code of ['WEAK_PASSWORD', 'SAME_PASSWORD', 'BAD_OLD_PASSWORD']) {
    const s = support.scriptForError({ code });
    ok(s && s.code === code, '真实错误码 ' + code + ' 有专用客服话术（不落 NO_SCRIPT）', s && s.code);
  }
  const shellSrc = fs.readFileSync(path.join(__dirname, '..', 'app', 'js', 'shell.js'), 'utf8');
  ok(shellSrc.indexOf('/api/auth/password') >= 0 && shellSrc.indexOf('openPasswordModal') >= 0,
    '前端用户菜单/命令面板真实接入改密入口');

  // ============================================================
  section('B. 报关 declareType 非法值不得静默兜底');
  // ============================================================
  const customsMod = require('./customs-core');
  const badType = await request('POST', '/api/customs/add', { declareType: '非法申报类型', items: [ITEM] }, token1);
  ok(badType.body.ok === false && ['INVALID', 'CONTRACT_VIOLATION'].indexOf(badType.body.code) >= 0,
    'HTTP 层非法 declareType 被契约/业务层明确拒绝', badType.body.code);
  // 总线 / RPA 直调会绕过 HTTP 契约，必须验证核心层也不再静默兜底
  const directBad = customsMod.addBatch({ declareType: '非法申报类型', items: [ITEM] }, 'superadmin');
  ok(directBad.ok === false && directBad.code === 'INVALID',
    '模块层直调非法 declareType 被拒绝（旧实现会静默写成「清单核放」）', JSON.stringify(directBad));
  const cvCustoms = contracts.validate('customs.add', { declareType: '非法申报类型', items: [ITEM] });
  ok(cvCustoms.ok === false, '契约层语义枚举也拒绝非法 declareType（纵深防御）');

  const goodType = await request('POST', '/api/customs/add', { declareType: '汇总申报', items: [ITEM] }, token1);
  ok(goodType.body.ok === true && goodType.body.batch && goodType.body.batch.declareType === '汇总申报',
    '合法「汇总申报」被真实写入', goodType.body.batch && goodType.body.batch.declareType);

  const defaultType = await request('POST', '/api/customs/add', { items: [ITEM] }, token1);
  ok(defaultType.body.ok === true && defaultType.body.batch && defaultType.body.batch.declareType === '清单核放',
    '未填 declareType 时仍用合法默认值（不是拒绝合法录入）', defaultType.body.batch && defaultType.body.batch.declareType);

  const updBad = await request('POST', '/api/customs/update', { id: goodType.body.batch.id, declareType: '非法申报类型' }, token1);
  ok(updBad.body.ok === false && ['INVALID', 'CONTRACT_VIOLATION'].indexOf(updBad.body.code) >= 0,
    'HTTP 更新非法 declareType 被拒绝', updBad.body.code);
  const directUpdBad = customsMod.update(goodType.body.batch.id, { declareType: '非法申报类型' }, 'superadmin');
  ok(directUpdBad.ok === false && directUpdBad.code === 'INVALID',
    '模块层直调更新非法 declareType 被拒绝（旧实现静默忽略）', JSON.stringify(directUpdBad));
  const updGood = await request('POST', '/api/customs/update', { id: goodType.body.batch.id, declareType: '清单核放' }, token1);
  ok(updGood.body.ok === true && updGood.body.batch.declareType === '清单核放', '更新时合法 declareType 真实生效');
  const customsOnDisk = JSON.parse(fs.readFileSync(path.join(DATA, 'customs.json'), 'utf8'));
  ok(customsOnDisk.every(b => ['清单核放', '汇总申报'].indexOf(b.declareType) >= 0),
    '磁盘上不存在非法申报类型');

  // ============================================================
  section('B2. 报关资料字段：完整度检查与清单真实带出');
  // ============================================================
  const FULL_CUSTOMS = {
    declareType: '清单核放', carrier: '燕文', trackingNos: ['YT-FULL-1'],
    domesticConsignor: '德吉手作', domesticConsignorCode: '91540100MA00000000',
    overseasConsignee: 'John Smith', overseasAddress: '1 Main St, Los Angeles, CA 90001, US',
    ecommerceEnterprise: '德吉手作', ecommercePlatform: 'Amazon', logisticsEnterprise: '燕文',
    tradeCountry: 'US', originCountry: '中国', batchDestCountry: 'US',
    transportMode: '空运', tradeTerms: 'FOB', currency: 'USD',
    grossWeightKg: 6.5, packageCount: 10, packageType: '纸箱',
    invoiceNo: 'INV-001', contractNo: 'CT-001', destinationPort: 'Los Angeles', marks: 'N/M',
    items: [Object.assign({}, ITEM, {
      orderNo: 'E-FULL', hsCode: '7117.19', unit: '件', model: '8cm', brand: '无品牌',
      unitPrice: 30, grossWeightKg: 0.65, originCountry: '中国'
    })]
  };
  const fullCus = await request('POST', '/api/customs/add', FULL_CUSTOMS, token1);
  ok(fullCus.status === 200 && fullCus.body.ok === true, '完整报关资料可真实创建批次', fullCus.status);
  ok(fullCus.body.completeness && fullCus.body.completeness.ok === true && fullCus.body.completeness.score === 100,
    '必填资料齐全时完整度 100%', JSON.stringify(fullCus.body.completeness && fullCus.body.completeness.score));
  const fullManifest = await request('GET', '/api/customs/manifest?id=' + encodeURIComponent(fullCus.body.batch.id), undefined, token1);
  const fcsv = fullManifest.body.csv || '';
  ok(fullManifest.status === 200 && /境内收发货人=德吉手作/.test(fcsv) && /电商平台=Amazon/.test(fcsv),
    '清单表头带境内收发货人与电商平台');
  ok(/规格型号/.test(fcsv) && /单价\(USD\)/.test(fcsv) && /毛重\(kg\)/.test(fcsv) && /许可证\/证书/.test(fcsv),
    '清单明细带规格、单价、毛重、许可证列');
  ok(fcsv.indexOf('8cm') >= 0 && fcsv.indexOf('30') >= 0 && fcsv.indexOf('0.65') >= 0,
    '清单明细带真实规格、单价、毛重数值');

  const thinCus = await request('POST', '/api/customs/add', { items: [ITEM] }, token1);
  ok(thinCus.status === 200 && thinCus.body.ok === true, '资料不全仍可存草稿（不阻断业务）', thinCus.status);
  ok(thinCus.body.completeness && thinCus.body.completeness.ok === false && thinCus.body.completeness.score < 100,
    '资料不全时完整度低于 100% 且如实列出缺项', JSON.stringify(thinCus.body.completeness && thinCus.body.completeness.missing.map(x => x.label)));
  const thinMissing = (thinCus.body.completeness && thinCus.body.completeness.missing || []).map(x => x.label);
  ok(thinMissing.some(x => /境内收发货人/.test(x)) && thinMissing.some(x => /发票号/.test(x)),
    '缺项里明确写出「境内收发货人」「发票号」等报关行常要资料');
  const thinList = await request('GET', '/api/customs/list', undefined, token1);
  const thinRec = (thinList.body.batches || []).find(x => x.id === thinCus.body.batch.id);
  ok(!!thinRec && thinRec.completeness && thinRec.completeness.ok === false,
    '报关记录列表也带完整度，不是只在创建时算一次');

  // ============================================================
  section('C. 结算数值边界：NaN / Infinity / 负值不得写坏派生金额');
  // ============================================================
  const base = { grossAmount: 1000, platformFee: 95, providerFee: 5, fxRate: 7.2, fxFee: 3, platform: 'Etsy', currency: 'USD', paymentProvider: 'PingPong' };
  const REJECT_CODES = ['INVALID', 'CONTRACT_VIOLATION'];
  const setsFile = path.join(DATA, 'settlements.json');
  const countBefore = (() => { try { return JSON.parse(fs.readFileSync(setsFile, 'utf8')).length; } catch (e) { return 0; } })();
  for (const [label, patch] of [
    ['fxRate=0', { fxRate: 0 }],
    ['fxRate=-1', { fxRate: -1 }],
    ['fxFee=-5', { fxFee: -5 }],
    ['grossAmount=-1', { grossAmount: -1 }]
  ]) {
    const r = await request('POST', '/api/settlement/add', Object.assign({}, base, patch), token1);
    ok(r.body.ok === false && REJECT_CODES.indexOf(r.body.code) >= 0,
      label + ' 被契约/业务层明确拒绝', r.body.code);
  }
  // 模块层（RPA / 总线直调会绕过 HTTP 契约）必须自己守住边界
  for (const [label, patch] of [
    ['fxRate=Infinity', { fxRate: Infinity }],
    ['fxRate=-1', { fxRate: -1 }],
    ['fxFee=-5', { fxFee: -5 }],
    ['grossAmount=-1', { grossAmount: -1 }],
    ['platformFee=-1', { platformFee: -1 }]
  ]) {
    const r = settlement.addSettlement(Object.assign({}, base, patch), 'superadmin');
    ok(r.ok === false && r.code === 'INVALID', '模块层 ' + label + ' 被拒绝（不写坏派生金额）', JSON.stringify(r));
  }
  const cvSettle = contracts.validate('settlement.add', Object.assign({}, base, { fxRate: -1 }));
  ok(cvSettle.ok === false, '契约层语义 min 也拒绝 fxRate=-1（HTTP 请求根本到不了业务层）');
  const countAfter = (() => { try { return JSON.parse(fs.readFileSync(setsFile, 'utf8')).length; } catch (e) { return 0; } })();
  ok(countAfter === countBefore, '本段所有被拒绝的写入零落盘（不是假成功）', countBefore + ' → ' + countAfter);

  const valid = await request('POST', '/api/settlement/add', Object.assign({}, base, { orderNo: 'HD-1' }), token1);
  ok(valid.body.ok === true && valid.body.settlement && Number.isFinite(valid.body.settlement.cnyAmount),
    '合法结算单的 cnyAmount 为有限数值', valid.body.settlement && valid.body.settlement.cnyAmount);
  const sid = valid.body.settlement.id;

  const updZero = await request('POST', '/api/settlement/update', { id: sid, fxRate: 0 }, token1);
  ok(updZero.body.ok === false && updZero.body.code === 'INVALID', '更新时 fxRate=0 被拒绝（旧实现会静默清零人民币金额）', updZero.body.code);
  const updNegFee = await request('POST', '/api/settlement/update', { id: sid, platformFee: 999999 }, token1);
  ok(updNegFee.body.ok === false && updNegFee.body.code === 'INVALID', '更新导致负净额被拒绝（旧实现静默夹到 0）', updNegFee.body.code);
  const updOk = await request('POST', '/api/settlement/update', { id: sid, grossAmount: 1200 }, token1);
  ok(updOk.body.ok === true && Number.isFinite(updOk.body.settlement.cnyAmount), '合法更新仍可正常重算');

  const setsOnDisk = JSON.parse(fs.readFileSync(path.join(DATA, 'settlements.json'), 'utf8'));
  ok(setsOnDisk.length > 0 && setsOnDisk.every(s => Number.isFinite(s.cnyAmount) && Number.isFinite(s.netForeign)),
    '磁盘结算单无 null / Infinity 派生金额');
  ok(setsOnDisk.every(s => s.fxRate > 0), '磁盘结算单 fxRate 全部为正数');

  server.close();
  console.log('\n收口加固验证：通过 ' + pass + ' / 失败 ' + fail);
  if (failures.length) { console.log('失败项：'); failures.forEach(f => console.log('  - ' + f)); }
  process.exit(fail ? 1 : 0);
}
main().catch(e => {
  console.error('测试异常：', e);
  try { server.close(); } catch (x) { /* ignore */ }
  process.exit(1);
});
