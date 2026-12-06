// ============================================================
// test-handoff.js — 第十五轮「交付包（Handoff Pack）」常驻回归
// ------------------------------------------------------------
// 断言全部验证真实副作用：真实 HTTP、真实磁盘文件、真实 sha256、
// 快照不可变、篡改可检出、跨租户隔离、审计链留痕。
// 不用「返回 200 就算过」，不用空集恒真。
// ============================================================
require('./test-setup');
const { dataDir: DATA } = require('./test-isolate');
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { server } = require('./platform-api');
const contracts = require('./contracts');
const boundary = require('./boundary');
const bus = require('./ecosystem-bus');
const handoff = require('./handoff-core');
const bootstrap = require('./ecosystem-bootstrap');
const handoffSrc = fs.readFileSync(path.join(__dirname, 'handoff-core.js'), 'utf8');
const viewsSrc = fs.readFileSync(path.join(__dirname, '..', 'app', 'js', 'views.js'), 'utf8');
const PKG_FILE = path.join(DATA, 'handoff_packs.json');
const CHAIN = path.join(DATA, 'hashchain.ndjson');

let pass = 0, fail = 0;
const failures = [];
function ok(cond, msg, extra) {
  if (cond) { pass++; console.log('  ✅ ' + msg); }
  else { fail++; failures.push(msg); console.log('  ❌ ' + msg + (extra === undefined ? '' : ' → ' + extra)); }
}
function section(t) { console.log('\n[' + t + ']'); }
const sha = s => crypto.createHash('sha256').update(String(s), 'utf8').digest('hex');

let PORT = 0;
function request(method, p, body, token) {
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? null : Buffer.from(JSON.stringify(body), 'utf8');
    const headers = {};
    if (payload) { headers['Content-Type'] = 'application/json'; headers['Content-Length'] = payload.length; }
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
const PWD = process.env.SUPERADMIN_PWD;
const readPacks = () => fs.existsSync(PKG_FILE) ? JSON.parse(fs.readFileSync(PKG_FILE, 'utf8')) : [];
const partOf = (pack, name) => (pack.files || []).find(f => f.name === name);

async function main() {
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  PORT = server.address().port;
  console.log('真实服务已启动：http://127.0.0.1:' + PORT);

  const SA = (await request('POST', '/api/auth/login', { username: 'superadmin', password: PWD })).body.token;
  ok(!!SA, '超管真实登录成功（后续断言全部走真实 HTTP）');

  // ============================================================
  section('A. 前置：两个真实租户，确保隔离断言不是空集');
  // ============================================================
  for (const u of ['alice', 'bob']) {
    const reg = await request('POST', '/api/auth/register', { username: u, password: 'hdpack207', displayName: u });
    ok(reg.body.ok === true, u + ' 真实注册成功', reg.status);
    const az = await request('POST', '/api/admin/authorize', {
      username: u, authorized: true, paymentMethod: 'wechat_qr',
      paymentNote: '交付包测试', paymentAmount: 299, months: 12
    }, SA);
    ok(az.body.ok === true, u + ' 真实授权激活成功', az.status);
  }
  const alice = (await request('POST', '/api/auth/login', { username: 'alice', password: 'hdpack207' })).body.token;
  const bob = (await request('POST', '/api/auth/login', { username: 'bob', password: 'hdpack207' })).body.token;
  ok(!!alice && !!bob, '两个租户均可真实登录');

  const save = await request('POST', '/api/listing/save', {
    title: 'Handmade Silver Pendant – Hand-engraved, Lhasa',
    desc: 'Handmade silver pendant from a Lhasa workshop.',
    tags: ['handmade', 'silver'], type: '藏银吊坠', material: '925银+藏银', craft: '手工錾刻',
    priceUsd: 32, weightKg: 0.4, destCountry: 'US', status: 'draft'
  }, alice);
  ok(save.status === 200 && save.body.ok === true && !!save.body.listing.id, 'alice 真实保存一条 Listing', save.status);
  const LID = save.body.listing && save.body.listing.id;
  const ORIGIN_TITLE = save.body.listing && save.body.listing.title;

  // ============================================================
  section('B. 最小交付包：部件齐全、摘要真实、缺失项如实列出');
  // ============================================================
  const e1 = await request('POST', '/api/handoff/export', { listingId: LID }, alice);
  ok(e1.status === 200 && e1.body.ok === true, 'POST /api/handoff/export 真实生成交付包', e1.status + ':' + (e1.body && e1.body.code));
  const P1 = e1.body.pack || {};
  ok(/^HOF-/.test(P1.id || ''), '交付包 id 为真实编号', P1.id);
  ok(P1.version === 1, '同一条 Listing 的首个包 version=1', P1.version);
  ok(P1.owner === 'alice', '包归属取自会话账号，不取请求体', P1.owner);
  const MIN_PARTS = ['00-README.txt', '01-listing.json', '03-customs-elements.json', '04-logistics-quote.json', '06-redline-report.json'];
  ok(Array.isArray(P1.files) && P1.files.length >= 5 && MIN_PARTS.every(n => !!partOf(P1, n)),
    '最小包至少 5 个部件，且必备件（README/Listing/要素/运价/红线）齐全', (P1.files || []).length);
  ok(P1.files[0] && P1.files[0].name === '00-README.txt', 'README 排在第一位，便于直接交给外部角色', P1.files[0] && P1.files[0].name);

  const readme = partOf(P1, '00-README.txt');
  ok(!!readme, '包内含 00-README.txt');
  ok(readme && readme.content.indexOf('verified=false') >= 0, 'README 明写 verified=false，不冒充已核验');
  ok(readme && readme.content.indexOf('officialReceipt=false') >= 0, 'README 明写 officialReceipt=false，不冒充官方回执');
  ok(readme && readme.content.indexOf('未调用任何外部') >= 0, 'README 明写未调用任何外部接口');
  ok(readme && readme.content.indexOf(P1.id) >= 0, 'README 带包号，能与文件名对应');

  const l1 = partOf(P1, '01-listing.json');
  ok(!!l1, '包内含 01-listing.json');
  const l1j = l1 ? JSON.parse(l1.content) : {};
  ok(l1j.listing && l1j.listing.title === ORIGIN_TITLE, 'Listing 快照内容与真实记录一致');
  ok(l1j.verified === false && /未与任何平台核对/.test(l1j.note || ''), 'Listing 部件标注未核验并说明原因');

  const hs = partOf(P1, '03-customs-elements.json');
  ok(!!hs, '包内含 03-customs-elements.json');
  const hsj = hs ? JSON.parse(hs.content) : {};
  ok(Array.isArray(hsj.hsRef) && hsj.hsRef.length === 0, '默认（全国通用）包不附带 HS 参考，也不编造编码', (hsj.hsRef || []).length);
  ok(hsj.hsVerified === false && hsj.officialReceipt === false, 'HS 与申报均标注未核验、无回执');
  ok(hsj.netWeightKg === 0.4 && hsj.amountUsd === 32, '报关要素带真实重量与金额，不是空壳', hsj.netWeightKg + '/' + hsj.amountUsd);

  const rl = partOf(P1, '06-redline-report.json');
  ok(!!rl, '包内含 06-redline-report.json');
  const rlj = rl ? JSON.parse(rl.content) : {};
  ok(rlj.packId === 'general-cn' && Array.isArray(rlj.hits) && rlj.clean === true && rlj.blocked === false,
    '红线报告带真实规则包与命中结果（且 clean 与 hits 不自相矛盾）');
  ok(rlj.packVerified === false && /不代表平台审核结论/.test(rlj.note || ''), '红线报告不把「没命中」说成「平台允许」');

  const q1 = partOf(P1, '04-logistics-quote.json');
  ok(!!q1, '包内含 04-logistics-quote.json（即使没有运价也如实记录原因）');
  const q1j = q1 ? JSON.parse(q1.content) : {};
  ok(q1j.ok === false && q1j.code === 'MISSING_CARRIER_OR_SERVICE', '未指定承运商时如实返回缺失原因，不编造运费', q1j.code);

  const missCodes = (P1.missing || []).map(m => m.code);
  ok(missCodes.indexOf('NO_CUSTOMS_BATCH') >= 0, '缺失报关批次被写进 missing[]');
  ok(missCodes.indexOf('NO_SETTLEMENT_MATCH') >= 0, '缺失结算单被写进 missing[]');
  ok(missCodes.indexOf('MISSING_CARRIER_OR_SERVICE') >= 0, '缺失承运商被写进 missing[]');

  ok((P1.files || []).every(f => f.sha256 === sha(f.content)), '每个部件的 sha256 与内容真实一致');
  ok((P1.files || []).every(f => f.bytes === Buffer.byteLength(f.content, 'utf8')), '每个部件的字节数与内容真实一致');
  ok(P1.totalBytes === (P1.files || []).reduce((n, f) => n + f.bytes, 0), '包总字节数等于各部件之和');
  ok(P1.honest && P1.honest.verified === false && P1.honest.officialReceipt === false && P1.honest.externalApiUsed === false,
    '包级 honest 声明三件事：未核验 / 无回执 / 未调用外部 API');

  const disk1 = readPacks();
  ok(disk1.length === 1 && disk1[0].id === P1.id && disk1[0].owner === 'alice', '交付包真实落盘 handoff_packs.json', disk1.length);

  // ============================================================
  section('C. 读取即自校验：篡改必须被检出（不能「存了就算对」）');
  // ============================================================
  const g1 = await request('GET', '/api/handoff/pack?id=' + encodeURIComponent(P1.id), undefined, alice);
  ok(g1.status === 200 && g1.body.integrity && g1.body.integrity.ok === true, '正常包读取时完整性校验通过');
  ok(g1.body.integrity.checked === P1.files.length, '校验数量等于部件数，不是空跑', g1.body.integrity.checked);

  const tampered = readPacks();
  const idx = tampered[0].files.findIndex(f => f.name === '01-listing.json');
  const originalContent = tampered[0].files[idx].content;
  tampered[0].files[idx].content = originalContent.replace(ORIGIN_TITLE, 'TAMPERED TITLE');
  fs.writeFileSync(PKG_FILE, JSON.stringify(tampered, null, 2), 'utf8');
  const g2 = await request('GET', '/api/handoff/pack?id=' + encodeURIComponent(P1.id), undefined, alice);
  ok(g2.status === 200 && g2.body.integrity.ok === false, '被篡改的包读取时明确判定为不一致');
  ok((g2.body.integrity.mismatches || []).indexOf('01-listing.json') >= 0, '不一致部件被点名，不是笼统报错');
  tampered[0].files[idx].content = originalContent;
  fs.writeFileSync(PKG_FILE, JSON.stringify(tampered, null, 2), 'utf8');
  const g3 = await request('GET', '/api/handoff/pack?id=' + encodeURIComponent(P1.id), undefined, alice);
  ok(g3.body.integrity.ok === true, '恢复原内容后校验重新通过（证明判定不是恒假）');

  // ============================================================
  section('D. 快照不可变：源 Listing 改了，旧包不能被改');
  // ============================================================
  const upd = await request('POST', '/api/listing/update', { id: LID, title: 'CHANGED AFTER EXPORT' }, alice);
  ok(upd.status === 200 && upd.body.ok === true, 'Listing 真实改名成功', upd.status);
  const g4 = await request('GET', '/api/handoff/pack?id=' + encodeURIComponent(P1.id), undefined, alice);
  const oldTitle = JSON.parse(partOf(g4.body.pack, '01-listing.json').content).listing.title;
  ok(oldTitle === ORIGIN_TITLE, '已生成的包仍保留导出时的标题（快照不可变）', oldTitle);

  const e2 = await request('POST', '/api/handoff/export', { listingId: LID }, alice);
  ok(e2.status === 200 && e2.body.pack.version === 2, '再次导出生成 version=2 的新包，不覆盖旧包', e2.body.pack && e2.body.pack.version);
  ok(JSON.parse(partOf(e2.body.pack, '01-listing.json').content).listing.title === 'CHANGED AFTER EXPORT',
    '新包带的是改动后的真实标题');

  const listRes = await request('GET', '/api/handoff/list', undefined, alice);
  ok(listRes.status === 200 && Array.isArray(listRes.body.packs) && listRes.body.packs.length === 2,
    '列表返回两条真实快照', (listRes.body.packs || []).length);
  ok((listRes.body.packs || []).every(p => p.files === undefined), '列表不返回部件正文（避免列表变重），只给摘要');

  // ============================================================
  section('E. 关联真实批次 / 结算 / 运价后，部件必须真的生成');
  // ============================================================
  const ORDER = 'ORD-HOF-0001';
  const cus = await request('POST', '/api/customs/add', {
    declareType: '清单核放', carrier: '4PX', orderNo: ORDER,
    items: [{
      orderNo: ORDER, sku: LID, hsCode: '7117.19', nameCn: '藏银吊坠', nameEn: 'Tibetan silver pendant',
      qty: 2, unit: '件', weightKg: 0.05, amountUsd: 64, destCountry: 'US'
    }]
  }, alice);
  ok(cus.status === 200 && cus.body.ok === true && !!cus.body.batch, '真实创建 9610 报关批次', cus.status);
  const BATCH_NO = cus.body.batch && cus.body.batch.batchNo;

  const set = await request('POST', '/api/settlement/add', {
    date: '2026-11-14', orderNo: ORDER, platform: 'Etsy', currency: 'USD',
    grossAmount: 64, platformFee: 4.16, paymentProvider: 'PingPong', providerFee: 0.64,
    fxRate: 7.1, fxFee: 2, domesticAccount: 'ICBC-****', note: '交付包测试'
  }, alice);
  ok(set.status === 200 && set.body.ok === true && Number.isFinite(set.body.settlement.cnyNet),
    '真实创建结算单并算出有限人民币净额', set.body.settlement && set.body.settlement.cnyNet);

  const e3 = await request('POST', '/api/handoff/export',
    { listingId: LID, orderNo: ORDER, carrier: '4PX', service: '联邮通挂号' }, alice);
  ok(e3.status === 200 && e3.body.pack.version === 3, '第三个包 version=3', e3.body.pack && e3.body.pack.version);
  const P3 = e3.body.pack;

  const csv = partOf(P3, '02-customs-manifest.csv');
  ok(!!csv, '关联到批次后真实生成 02-customs-manifest.csv');
  ok(csv && csv.content.indexOf(BATCH_NO) >= 0, '清单里带真实批次号', BATCH_NO);
  ok(csv && csv.content.indexOf('Tibetan silver pendant') >= 0, '清单里带真实品名');
  ok(csv && csv.content.indexOf('9610') >= 0, '清单标明监管方式 9610');
  ok(csv && csv.content.indexOf('人工标记') >= 0 || csv && csv.content.indexOf('待申报') >= 0,
    '清单不冒充官方回执（表头带人工/待申报口径）');

  const st = partOf(P3, '05-settlements.json');
  ok(!!st, '关联到订单后真实生成 05-settlements.json');
  const stj = st ? JSON.parse(st.content) : {};
  ok(stj.count === 1 && stj.settlements[0].orderNo === ORDER, '结算部件带真实订单号与条数');
  ok(stj.verified === false && /未与收款商接口核验/.test(stj.note || ''), '结算部件标注未与收款商核验');

  const q3 = partOf(P3, '04-logistics-quote.json');
  const q3j = q3 ? JSON.parse(q3.content) : {};
  ok(q3j.ok === true && Number.isFinite(q3j.costCny) && q3j.costCny > 0, '指定承运商后真实算出运价', q3j.costCny);
  ok(q3j.placeholder === true && q3j.verified === false && q3j.rateSource === 'built-in-placeholder',
    '默认费率卡被如实标为占位、未核验，不当真实报价', q3j.rateSource);
  ok(q3j.externalApiUsed === false, '运价部件声明未调用货代接口');

  const miss3 = (P3.missing || []).map(m => m.code);
  ok(miss3.length === 0, '三件都关联上后 missing 为空（证明缺失项是真实判定，不是固定文案）', miss3.join(','));
  ok(P3.customsBatch && P3.customsBatch.officialReceipt === false && P3.customsBatch.officialReceiptNo === null,
    '批次摘要同步披露无官方回执号');

  // ============================================================
  section('F. 跨租户隔离：B 看不到、也导不出 A 的包');
  // ============================================================
  const bobGet = await request('GET', '/api/handoff/pack?id=' + encodeURIComponent(P3.id), undefined, bob);
  ok(bobGet.status === 404 && bobGet.body.code === 'NOT_FOUND', 'bob 读取 alice 的包返回 404', bobGet.status + ':' + bobGet.body.code);
  const bobList = await request('GET', '/api/handoff/list', undefined, bob);
  ok(bobList.status === 200 && (bobList.body.packs || []).length === 0, 'bob 的列表为空，不串数据');
  const bobExport = await request('POST', '/api/handoff/export', { listingId: LID }, bob);
  ok(bobExport.status === 404 && bobExport.body.code === 'NOT_FOUND', 'bob 用 alice 的 Listing 导出被拒', bobExport.status + ':' + bobExport.body.code);
  const forge = await request('POST', '/api/handoff/export', { listingId: LID, owner: 'bob' }, alice);
  ok(forge.status === 200 && forge.body.pack.owner === 'alice', '请求体伪造 owner=bob 被忽略，仍记在 alice 名下');
  const diskAll = readPacks();
  ok(diskAll.length === 4 && diskAll.every(p => p.owner === 'alice'), '磁盘上没有任何 bob 的包（隔离是真实的，不是界面过滤）', diskAll.length);

  // ============================================================
  section('G. 契约 / 边界 / 审计链：交付包不是绕开统一写路径的旁路');
  // ============================================================
  const c = contracts.get('handoff.export');
  ok(!!c && c.write === true && c.module === 'handoff' && c.target === 'handoff_packs', 'handoff.export 是真实写契约且声明 module/target');
  ok(!!c && c.event === 'handoff.packed', '契约声明总线事件 handoff.packed');
  const st2 = contracts.selftest();
  ok(st2.ok === true && st2.count >= 46, '契约自检通过且总数 ≥ 46（含店铺/安全/备份/经营流程契约）', st2.count);
  const mods = bus.getModules();
  ok(mods.some(m => m.id === 'handoff' && m.capabilities.indexOf('verifyIntegrity') >= 0), 'handoff 已注册为真实模块并带能力声明');
  ok(boundary.assert('handoff', 'write', 'handoff_packs').ok === true, '边界层允许 handoff 写自己的域');
  ok(boundary.assert('handoff', 'write', 'listings').ok === false, '边界层拒绝 handoff 直接改 Listing（不能借打包越界）');
  const chain = fs.existsSync(CHAIN) ? fs.readFileSync(CHAIN, 'utf8') : '';
  ok(chain.indexOf('handoff.export') >= 0, '审计链留有 handoff.export 记录（写操作可追溯）');
  ok(chain.indexOf(P3.id) >= 0, '审计链记录里带真实包号引用');

  // ============================================================
  section('H. 反假象：模块自身不联网、不引外部凭证、前端真实接线');
  // ============================================================
  ok(!/require\('http'\)|require\("http"\)/.test(handoffSrc), 'handoff-core 不引入 http，不存在偷偷调外部接口');
  ok(!/freightApi|pingpongApi|MINIMAX|apiKey|API_KEY/.test(handoffSrc), 'handoff-core 不读取任何外部凭证');
  ok(/verified: false/.test(handoffSrc) && /officialReceipt: false/.test(handoffSrc), '源码级固定声明未核验 / 无回执');
  ok(/\/api\/handoff\/export/.test(viewsSrc) && /打成一个包/.test(viewsSrc), '前端真实调用交付包接口并有入口');
  ok(/核对码/.test(viewsSrc) && /f\.sha256/.test(viewsSrc), '前端展示每个部件的核对码，便于对方判断是否被改动');
  ok(handoff.build({}, 'alice').code === 'INVALID', '缺 listingId 时如实拒绝，不生成空包');
  ok(handoff.get('NO-SUCH-PACK', 'alice').code === 'NOT_FOUND', '不存在的包如实返回 NOT_FOUND');

  // ============================================================
  section('I. 六段闭环：交付包本身也要过 plan→assess→execute→check→verify→release');
  // ============================================================
  const lifecycle = require('./lifecycle');
  let hoExec = null;
  const hoLc = await lifecycle.run({
    subject: '交付包导出：可交给外部角色的本地快照',
    plan: {
      steps: ['确认 Listing 与关联数据', '生成交付包快照', '校验部件摘要与诚实声明', '发布'],
      owner: 'alice', note: 'P0-1 交付包'
    },
    assessCtx: {
      moduleId: 'handoff', contractId: 'handoff.export', boundaryOk: true,
      target: 'handoff_packs', authorized: true, actor: 'alice', contentOk: true
    },
    execute: () => {
      const r = handoff.build({ listingId: LID, orderNo: ORDER, carrier: '4PX', service: '联邮通挂号' }, 'alice');
      hoExec = r;
      return r;
    },
    checks: [
      { id: 'has-readme', run: (r) => ({ ok: !!(r.pack && r.pack.files.filter(f => f.name === '00-README.txt').length), detail: 'README' }) },
      { id: 'sha256-consistent', run: (r) => ({ ok: r.pack.files.every(f => sha(f.content) === f.sha256), detail: '摘要一致' }) },
      { id: 'honest-flags', run: (r) => ({ ok: r.pack.honest.verified === false && r.pack.honest.officialReceipt === false && r.pack.honest.externalApiUsed === false, detail: '诚实标记' }) },
      { id: 'no-missing', run: (r) => ({ ok: r.pack.missing.length === 0, detail: 'missing=' + r.pack.missing.length }) }
    ]
  }, { actor: 'alice', owner: 'alice', scope: 'alice' });
  ok(hoLc.ok === true && hoLc.released === true, '六段全部通过并真实发布', hoLc.stoppedAt || hoLc.ok);
  ok((hoLc.stages || []).map(s => s.stage).join('>') === 'plan>assess>execute>check>verify>release',
    '阶段顺序严格固定，未跳步', (hoLc.stages || []).map(s => s.stage).join('>'));
  ok(!!hoExec && hoExec.ok === true && hoExec.pack.files.length >= 5,
    'execute 阶段真的生成了交付包，不是空动作', hoExec && hoExec.pack.files.length);
  const lcDisk = JSON.parse(fs.readFileSync(path.join(DATA, 'lifecycle_runs.json'), 'utf8'));
  ok(lcDisk.some(r => r.id === hoLc.id && r.released === true), '六段运行真实落盘 lifecycle_runs.json');

  const hoFail = await lifecycle.run({
    subject: '交付包导出：故意让检测失败，验证不会假发布',
    plan: { steps: ['生成', '检测'], owner: 'alice' },
    assessCtx: {
      moduleId: 'handoff', contractId: 'handoff.export', boundaryOk: true,
      target: 'handoff_packs', authorized: true, actor: 'alice', contentOk: true
    },
    execute: () => handoff.build({ listingId: LID }, 'alice'),
    checks: [{ id: 'always-fail', run: () => false }]
  }, { actor: 'alice', owner: 'alice', scope: 'alice' });
  ok(hoFail.ok === false && hoFail.released === false && hoFail.stoppedAt === 'check',
    '检测失败即停，不会走到发布（无假发布）', hoFail.stoppedAt);
  ok((hoFail.stages || []).length === 4 && hoFail.stages[3].stage === 'check' &&
    hoFail.stages.every(s => s.stage !== 'release'),
    '失败运行停在 check（4 段），没有任何 release 阶段记录', (hoFail.stages || []).length);

  server.close();
  console.log('\n交付包常驻回归：通过 ' + pass + ' / 失败 ' + fail);
  if (failures.length) { console.log('失败项：'); failures.forEach(f => console.log('  - ' + f)); }
  process.exit(fail ? 1 : 0);
}
main().catch(e => {
  console.error('测试异常：', e);
  try { server.close(); } catch (x) { /* ignore */ }
  process.exit(1);
});
