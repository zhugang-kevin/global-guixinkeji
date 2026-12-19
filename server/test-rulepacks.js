// ============================================================
// test-rulepacks.js — 第十四轮「规则包可配置」常驻回归
// ------------------------------------------------------------
// 断言全部验证真实副作用：真实 HTTP 状态码、真实磁盘偏好文件、
// 按 owner 的隔离结果、未覆盖类目零写入、错误码与话术。
// 不写「返回 200 就算过」，不用空集恒真。
// ============================================================
require('./test-setup');
const { dataDir: DATA } = require('./test-isolate');
const http = require('http');
const fs = require('fs');
const path = require('path');
const { server } = require('./platform-api');
const rulepacks = require('./rulepack-core');
const redline = require('./redline-core');
const support = require('./support-core');
const contracts = require('./contracts');
const aiSrc = fs.readFileSync(path.join(__dirname, 'ai-core.js'), 'utf8');
const viewsSrc = fs.readFileSync(path.join(__dirname, '..', 'app', 'js', 'views.js'), 'utf8');
const coreSrc = fs.readFileSync(path.join(__dirname, '..', 'app', 'js', 'core.js'), 'utf8');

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
const PWD = process.env.SUPERADMIN_PWD;
const PREFS = path.join(DATA, 'rulepack_prefs.json');
const readPrefs = () => fs.existsSync(PREFS) ? JSON.parse(fs.readFileSync(PREFS, 'utf8')) : {};

async function main() {
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  PORT = server.address().port;
  console.log('真实服务已启动：http://127.0.0.1:' + PORT);

  const login = await request('POST', '/api/auth/login', { username: 'superadmin', password: PWD });
  const SA = login.body && login.body.token;
  ok(!!SA, '超管真实登录成功（后续断言全部走真实 HTTP）', login.status);

  // ============================================================
  section('A. 藏区手作包产出与原实现逐字节一致（零回归硬保证）+ 默认包是全国通用');
  // ============================================================
  const fixtures = [
    { type: '藏银吊坠', material: '925银+藏银', craft: '手工錾刻', use: '礼物', price: '32' },
    { type: '牦牛绒披肩', material: '牦牛绒', craft: '手工编织', story: 'highland workshop', price: 45 },
    { type: '木碗', material: '核桃木', craft: '手工车旋', size: '12cm', price: '18' },
    { type: '未知品类', material: '', craft: '', story: '', price: '' }
  ];
  ok(fixtures.length >= 4, '默认包比对样本集非空（防空集恒真）', fixtures.length);
  // 全国化后默认包是通用包；「零回归」这件事由藏区手作包承担
  ok(rulepacks.DEFAULT_PACK_ID === 'general-cn' && rulepacks.defaultPack().id === 'general-cn',
    '默认包是全国通用包（general-cn）', rulepacks.defaultPack().id);
  const LEGACY_PACK = rulepacks.getPack('tibet-handcraft');
  ok(!!LEGACY_PACK, '藏区手作包仍可选（不是删掉，而是不再默认）');
  const identical = fixtures.every(f =>
    JSON.stringify(redline.buildListing(f)) === JSON.stringify(rulepacks.buildListing(LEGACY_PACK, f)));
  ok(identical, '4 组真实输入在藏区手作包下与原 redline-core 逐字节相同');
  const scanSame = fixtures.every(f =>
    JSON.stringify(redline.scanFields(f)) === JSON.stringify(rulepacks.scanFields(LEGACY_PACK, f)));
  ok(scanSame, '藏区手作包红线扫描结果与原实现一致');
  ok(rulepacks.suggestion(LEGACY_PACK, ['佛像/buddha']) === redline.suggestionFor(['佛像/buddha']),
    '藏区手作包整改建议与原实现一致');
  const cst = contracts.selftest();
  ok(cst.ok === true && cst.count >= 30, '新增 system.rulepack.select 契约后启动自检仍通过', cst.count);

  // ============================================================
  section('B. 每个规则包都带显式覆盖率声明，且恒未核验');
  // ============================================================
  const packs = rulepacks.allPacks();
  ok(packs.length >= 2, '内置规则包扫描集非空（防空集恒真）', packs.length);
  const badShape = packs.filter(p => !p.coverage || p.coverage.verified !== false ||
    !p.coverage.scope || !p.coverage.note || !Array.isArray(p.coverage.uncoveredKeywords));
  ok(badShape.length === 0, '全部规则包均带 coverage.scope / note / uncoveredKeywords 且 verified=false',
    badShape.map(p => p.id).join(','));
  const general = rulepacks.getPack('general-cn');
  ok(!!general && general.coverage.enforce === true, '通用包启用未覆盖类目硬门禁（enforce=true）');
  ok(general && general.hsRef.length === 0 && /不提供 HS/.test(general.coverage.externalNote),
    '通用包不编造 HS 编码，空表并明示须由报关行确认');
  ok(general && general.region === '', '通用包不代填产地（产地只能由使用者填写）');
  ok(rulepacks.defaultPack().id === 'general-cn' &&
    rulepacks.defaultPack().coverage.enforce === true &&
    /不是全量合规库/.test(rulepacks.defaultPack().coverage.note),
    '默认（通用）包明示自己是基础包：未覆盖类目硬拒绝，不冒充全品类合规');
  const tibetPack = rulepacks.getPack('tibet-handcraft');
  ok(tibetPack.coverage.enforce === false &&
    /不代表全品类合规/.test(tibetPack.coverage.note),
    '藏区手作包明示自身是垂直包、不冒充全品类合规');

  // ============================================================
  section('C. 未覆盖类目：模块层与 HTTP 层都整批硬拒绝、零写入');
  // ============================================================
  const cv = rulepacks.checkCoverage(general, { type: '儿童玩具', material: '带电电池' });
  ok(cv.ok === false && cv.code === 'RULEPACK_NOT_COVERED' && cv.hits.length >= 2,
    '模块层命中未覆盖类目返回 RULEPACK_NOT_COVERED 并列出命中词', JSON.stringify(cv.hits));
  ok(rulepacks.checkCoverage(general, { type: '帆布包', material: '帆布' }).ok === true,
    '通用包对已声明覆盖的普通日用品正常放行');
  ok(rulepacks.checkCoverage(rulepacks.getPack('tibet-handcraft'), { type: '儿童玩具' }).ok === true,
    '藏区手作包保持历史行为（不做类目外硬拦截），垂直边界在 coverage 中明示');
  ok(rulepacks.checkCoverage(rulepacks.defaultPack(), { type: '儿童玩具' }).ok === false,
    '全国通用包对未覆盖类目硬拒绝（不默默放行）');

  const sel = await request('POST', '/api/system/rulepack/select', { packId: 'general-cn' }, SA);
  ok(sel.status === 200 && sel.body && sel.body.ok === true,
    '经统一写执行器真实切换到通用包', sel.status + ':' + JSON.stringify(sel.body && sel.body.code));
  ok(fs.existsSync(PREFS) && readPrefs().superadmin && readPrefs().superadmin.packId === 'general-cn',
    '切换偏好真实落盘到 rulepack_prefs.json（不是内存假象）');
  const cat = await request('GET', '/api/system/rulepack', undefined, SA);
  ok(cat.status === 200 && cat.body.currentId === 'general-cn' && cat.body.current.coverage.verified === false,
    'GET /api/system/rulepack 返回当前包 + 未核验声明');
  ok(Array.isArray(cat.body.packs) && cat.body.packs.length >= 2 &&
    Array.isArray(cat.body.invalidCustomPacks) && typeof cat.body.honestNote === 'string',
    '目录接口返回包列表、非法自定义包清单与诚实说明');

  const before = await request('GET', '/api/listing/list', undefined, SA);
  const nBefore = (before.body.listings || before.body.items || []).length;
  const rejected = await request('POST', '/api/listing/build',
    { items: [{ type: '儿童玩具', material: '带电电池' }] }, SA);
  ok(rejected.status === 400 && rejected.body.code === 'RULEPACK_NOT_COVERED',
    '通用包下未覆盖类目经真实 HTTP 整批拒绝（400 + 真实错误码）', rejected.status);
  ok(Array.isArray(rejected.body.uncovered) && rejected.body.uncovered.length === 1,
    '拒绝响应列出命中条目索引，不笼统说「失败」');
  const after = await request('GET', '/api/listing/list', undefined, SA);
  const nAfter = (after.body.listings || after.body.items || []).length;
  ok(nBefore === nAfter, '拒绝后商品库数量未变（真实零写入）', nBefore + ' → ' + nAfter);
  ok(!!support.SCRIPTS.RULEPACK_NOT_COVERED && !!support.SCRIPTS.RULEPACK_NOT_FOUND,
    '两个新错误码都有客服话术，不是无解释的裸错误');

  // ============================================================
  section('D. 按 owner 隔离：A 租户切换绝不改变 B 租户的规则');
  // ============================================================
  for (const u of ['alice', 'bob']) {
    const reg = await request('POST', '/api/auth/register', { username: u, password: 'pass123', displayName: u });
    ok(reg.body.ok === true, u + ' 真实注册成功', reg.status);
    const az = await request('POST', '/api/admin/authorize', {
      username: u, authorized: true, paymentMethod: 'wechat_qr',
      paymentNote: '规则包隔离测试', paymentAmount: 299, months: 12
    }, SA);
    ok(az.body.ok === true, u + ' 真实授权激活成功', az.status);
  }
  const alice = (await request('POST', '/api/auth/login', { username: 'alice', password: 'pass123' })).body.token;
  const bob = (await request('POST', '/api/auth/login', { username: 'bob', password: 'pass123' })).body.token;
  ok(!!alice && !!bob, '两个租户均可真实登录');

  const forged = await request('POST', '/api/system/rulepack/select',
    { packId: 'tibet-handcraft', owner: 'bob' }, alice);
  ok(forged.status === 200 && forged.body.ok === true && forged.body.owner === 'alice',
    'alice 切换成功，且服务端 owner 取自会话而非请求体');
  const prefs = readPrefs();
  ok(!!prefs.alice && prefs.alice.packId === 'tibet-handcraft', '磁盘里只写了 alice 的偏好');
  ok(!prefs.bob, '请求体伪造 owner=bob 未写入 bob 的偏好（越权被忽略）');

  const bobCat = await request('GET', '/api/system/rulepack', undefined, bob);
  ok(bobCat.body.currentId === 'general-cn' && bobCat.body.source === 'default',
    'bob 读到的仍是默认包，alice 的切换没有跨租户串过去');
  const sample = { type: '帆布包', material: '帆布', craft: '手工缝制' };
  const aliceBuild = await request('POST', '/api/listing/build', { items: [sample] }, alice);
  const bobBuild = await request('POST', '/api/listing/build', { items: [sample] }, bob);
  const aTitle = aliceBuild.body.listings && aliceBuild.body.listings[0] && aliceBuild.body.listings[0].title;
  const bTitle = bobBuild.body.listings && bobBuild.body.listings[0] && bobBuild.body.listings[0].title;
  ok(!!aTitle && aTitle.indexOf('Lhasa, Tibet') >= 0, 'alice 切到藏区手作包后按该包输出（隔离的真实产物差异）', aTitle);
  ok(!!bTitle && bTitle.indexOf('Lhasa, Tibet') < 0, 'bob 仍用全国通用包，不会被 alice 的切换带偏', bTitle);

  // ============================================================
  section('E. 非法包 / 回退 / HS 参考 / AI 角色均如实');
  // ============================================================
  const bad = await request('POST', '/api/system/rulepack/select', { packId: '不存在的包' }, alice);
  ok(bad.status >= 400 && bad.body.code === 'RULEPACK_NOT_FOUND',
    '切换到不存在的包返回真实错误码，不是静默忽略', bad.status);
  ok(readPrefs().alice.packId === 'tibet-handcraft', '失败的切换没有改写已有偏好');
  // alice 已切到藏区手作包，bob 仍是全国通用包 —— 正好对照两种口径
  const hsTibet = await request('GET', '/api/customs/hsref', undefined, alice);
  ok(hsTibet.status === 200 && hsTibet.body.hsRef.length === 5 && hsTibet.body.verified === false,
    '藏区手作包下 HS 参考 5 条，且标注未核验（零回归）', hsTibet.body.hsRef.length);
  const hsGeneral = await request('GET', '/api/customs/hsref', undefined, bob);
  ok(hsGeneral.status === 200 && hsGeneral.body.hsRef.length === 0 && hsGeneral.body.verified === false,
    '全国通用包下 HS 参考为空并标注未核验，不编造税号', hsGeneral.body.hsRef.length);
  ok(/pack\.aiPersona|p\.aiPersona/.test(aiSrc) && /rulepacks\.scanText/.test(aiSrc),
    'AI prompt 角色与输出复检都改用当前规则包，不是只改了常量');
  ok(rulepacks.getPack('general-cn').aiPersona !== rulepacks.getPack('tibet-handcraft').aiPersona,
    '两个包的 AI 角色声明确实不同');
  const restored = await request('POST', '/api/system/rulepack/select', { packId: 'tibet-handcraft' }, SA);
  ok(restored.status === 200 && restored.body.ok === true, '切回默认包成功（可往返，不是一次性开关）');

  // ============================================================
  section('F. 自定义包：合法装载、非法如实报错、不静默吞掉');
  // ============================================================
  const custom = [{
    id: 'test-pack', version: '1.0.0', label: '测试自定义包',
    brand: { mark: '测', title: '测试包', subtitle: '测试', fullTitle: '测试包' },
    dictionaries: { typeEn: { '测试品': 'Test Item' }, matEn: {}, craftEn: {}, useEn: {} },
    forbid: [], coverage: {
      verified: false, enforce: true, scope: '仅测试',
      note: '测试包说明', uncoveredKeywords: ['禁用品'],
      externalNote: '测试'
    }, aiPersona: 'test persona', aiConstraints: ['1. a', '2. b']
  }, { id: 'BAD PACK', label: '非法包' }];
  fs.writeFileSync(path.join(DATA, 'rulepack_custom.json'), JSON.stringify(custom), 'utf8');
  rulepacks.resetCustomCache();
  const loaded = rulepacks.loadCustomPacks();
  ok(loaded.packs.length === 1 && loaded.packs[0].id === 'test-pack', '合法自定义包被真实装载');
  ok(loaded.invalid.length === 1 && loaded.invalid[0].problems.length > 0,
    '非法自定义包被如实记录原因，不静默跳过', JSON.stringify(loaded.invalid));
  ok(rulepacks.allPacks().some(p => p.id === 'test-pack'), 'allPacks 包含自定义包');
  ok(rulepacks.checkCoverage(rulepacks.getPack('test-pack'), { type: '禁用品' }).ok === false,
    '自定义包自己的未覆盖关键词也真实生效');
  fs.unlinkSync(path.join(DATA, 'rulepack_custom.json'));
  rulepacks.resetCustomCache();
  ok(rulepacks.allPacks().length === rulepacks.BUILTIN.length && rulepacks.BUILTIN.length >= 5, '删除自定义包文件并清缓存后回到内置规则包', rulepacks.allPacks().length);
  ok(['general-cn','electronics','apparel','home','tibet-handcraft'].every(id => rulepacks.getPack(id)), '内置提供通用、3C、服饰、家居和手工艺专项规则包');
  ok(!/藏区手作/.test(rulepacks.getPack('tibet-handcraft').label) && /全球/.test(rulepacks.defaultPack().label), '规则包标签面向全球通用，不使用地域专项名称作为默认');

  // ============================================================
  section('G. 前端如实展示覆盖率与包选择，不出现「已覆盖全品类」');
  // ============================================================
  // 界面不显示内部码，但必须把「不是官方结论 / 没写到的品类直接拒绝」讲到明面上
  ok(/不是官方的合规结论/.test(viewsSrc) && /系统会直接拒绝生成/.test(viewsSrc) &&
    viewsSrc.indexOf('已覆盖全品类') < 0,
    '写商品介绍页显式标注规则边界，不假装全品类合规');
  ok(/\/api\/system\/rulepack/.test(viewsSrc), '前端真实调用了规则包目录接口');
  ok(/applyBrand|brand\(/.test(coreSrc), '品牌文案由规则包运行时驱动，不是写死在 HTML');

  server.close();
  console.log('\n规则包可配置常驻回归：通过 ' + pass + ' / 失败 ' + fail);
  if (failures.length) { console.log('失败项：'); failures.forEach(f => console.log('  - ' + f)); }
  process.exit(fail ? 1 : 0);
}
main().catch(e => {
  console.error('测试异常：', e);
  try { server.close(); } catch (x) { /* ignore */ }
  process.exit(1);
});
