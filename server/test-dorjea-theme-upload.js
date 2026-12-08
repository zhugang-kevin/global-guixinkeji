'use strict';

/* 主题上传器的契约测试：全部离线，不调 shopify、不发任何请求。
   重点是机器可验的"永不发布"——危险旗标、店铺钉死、包与 manifest 一致、回读角色。 */

const path = require('path');
const fs = require('fs');
const os = require('os');

let up;
try {
  up = require(path.resolve(__dirname, '..', 'tools', 'dorjea-theme-upload.js'));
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
function throws(fn) {
  try { fn(); return null; } catch (e) { return e; }
}

const SHOP = 'n6x12s-7p.myshopify.com';
const CANARY = 'shpat_CANARY_TOKEN_MUST_NEVER_LEAK';

console.log('1) 发布旗标封禁');
ok(throws(() => up.assertNoPublish(['theme', 'push', '--unpublished', '--theme', 'dorjea-os2-2-0-4'])) === null, '常规草稿推送不被误伤');
for (const flag of ['--publish', '-p', '--allow-live', '-a', '--live', '-l']) {
  const err = throws(() => up.assertNoPublish(['theme', 'push', flag]));
  ok(err && err.code === 'PUBLISH_BLOCKED', '禁止 ' + flag, err && err.code);
}
ok(up.FORBIDDEN_FLAGS.length === 6, '封禁清单共 6 个旗标', up.FORBIDDEN_FLAGS.join(','));
ok(!up.buildPushArgs({ shop: SHOP, token: CANARY, themeDir: '/tmp/x', name: 'dorjea-os2-2-0-4' })
  .some((a) => up.FORBIDDEN_FLAGS.includes(a)), 'buildPushArgs 本身不含危险旗标');

console.log('2) 主题命名（English-only）');
ok(up.themeNameFor('2.0.4') === 'dorjea-os2-2-0-4', '版本号小数点转横线', up.themeNameFor('2.0.4'));
ok(up.assertSafeName('dorjea-os2-2-0-4') === 'dorjea-os2-2-0-4', '合法英文草稿名');
ok(throws(() => up.assertSafeName('新主题 2.0.4')), '中文名被拒');
ok(throws(() => up.assertSafeName('a b')), '含空格被拒');
ok(throws(() => up.assertSafeName('x')), '过短名被拒');

console.log('3) 推送参数钉死');
const args = up.buildPushArgs({ shop: SHOP, themeDir: 'G:/x/dorjea-theme-os2', name: 'dorjea-os2-2-0-4' });
ok(args[0] === 'theme' && args[1] === 'push', '子命令为 theme push');
ok(args.includes('--unpublished'), '强制未发布');
ok(args[args.indexOf('--theme') + 1] === 'dorjea-os2-2-0-4', '主题名来自参数');
ok(args[args.indexOf('--store') + 1] === SHOP, '店铺钉死为 DORJEA');
ok(args.includes('--no-input'), '禁用交互与浏览器鉴权');
ok(!args.includes('--allow-live') && !args.includes('--publish'), '参数里没有发布通道');
ok(args.join(' ').indexOf(CANARY) === -1, '命令行参数里根本没有令牌');
ok(!args.includes('--password'), '不用 --password 传令牌');
ok(up.buildListArgs({ shop: SHOP }).join(' ').indexOf(CANARY) === -1, '回读命令同样不带令牌');
ok(up.cliEnv(CANARY).SHOPIFY_CLI_THEME_TOKEN === CANARY, '令牌改由环境变量传给 CLI');
process.env.DORJEA_TEST_SENTINEL = 'kept';
ok(up.cliEnv(CANARY).DORJEA_TEST_SENTINEL === 'kept', 'cliEnv 保留其余环境变量');
delete process.env.DORJEA_TEST_SENTINEL;
const savedBin = process.env.SHOPIFY_BIN;
try {
  process.env.SHOPIFY_BIN = 'G:/x/fake-shopify.cmd';
  ok(up.cliCommand() === 'G:/x/fake-shopify.cmd', 'SHOPIFY_BIN 可覆盖 CLI 路径');
} finally {
  if (savedBin === undefined) delete process.env.SHOPIFY_BIN; else process.env.SHOPIFY_BIN = savedBin;
}
const jsEntry = up.resolveCli({ SHOPIFY_BIN: 'C:/x/run.js' });
ok(jsEntry.cmd === process.execPath && jsEntry.prefix[0] === 'C:/x/run.js', '.js 入口改用当前 node 执行');
const noPath = up.resolveCli({ PATH: '' });
ok(noPath.cmd === 'shopify' && noPath.prefix.length === 0, 'PATH 里找不到时退回裸命令名');
const auto = up.resolveCli({ PATH: process.env.PATH });
ok(typeof auto.cmd === 'string' && auto.cmd.length > 0, '自动解析出 CLI 命令', auto.cmd);
ok(Array.isArray(auto.prefix), '自动解析出参数前缀');
ok(!/\.cmd$/i.test(auto.cmd), '绝不把 .cmd 垫片直接交给 spawn（Windows 会 EINVAL）', auto.cmd);

console.log('4) 角色判定');
ok(up.normalizeRole({ role: 'LIVE' }) === 'live', 'role 归一化');
ok(up.normalizeRole({ status: 'unpublished' }) === 'unpublished', 'status 回退');
ok(up.normalizeRole({}) === '', '缺失角色返回空串');
ok(up.LIVE_ROLES.includes('live') && up.LIVE_ROLES.includes('main'), '线上角色清单');
ok(!up.LIVE_ROLES.includes('unpublished'), '未发布不算线上');

console.log('5) JSON 解析容错');
ok(up.parseJson('{"themes":[{"id":1}]}', CANARY).themes[0].id === 1, '纯 JSON');
ok(up.parseJson('⚠ telemetry\n{"errors":[],"themes":[]}', CANARY).themes.length === 0, '前缀噪声行');
const leak = up.parseJson('plain text with ' + CANARY, CANARY);
ok(leak.__parseError && leak.__parseError.indexOf(CANARY) === -1, '解析失败时错误文本也不含令牌', leak.__parseError);

console.log('6) 真实主题包 vs manifest');
const repo = path.resolve(__dirname, '..');
const themeDir = path.join(repo, 'dorjea-theme-os2');
const manifestPath = path.join(repo, 'shopify-dorjea', 'dorjea-os2.manifest.json');
if (fs.existsSync(themeDir) && fs.existsSync(manifestPath)) {
  const pack = up.verifyPackage(themeDir, manifestPath);
  ok(pack.ok, '磁盘 115 文件与 manifest 逐字节一致', (pack.problems || []).slice(0, 3).join(' | '));
  ok(pack.fileCount === 115, '文件数 115', pack.fileCount);
  ok(pack.fingerprint === JSON.parse(fs.readFileSync(manifestPath, 'utf8')).fingerprint, '指纹与 manifest 相同', pack.fingerprint);
  const schemaVersion = JSON.parse(fs.readFileSync(path.join(themeDir, 'config', 'settings_schema.json'), 'utf8'))[0].theme_version;
  ok(pack.version === schemaVersion, 'manifest 版本等于 settings_schema 的 theme_version', pack.version + ' / ' + schemaVersion);
  ok(/^\d+\.\d+\.\d+$/.test(String(pack.version)), '版本号是 x.y.z 三段', pack.version);
} else {
  ok(false, '本地主题包或 manifest 缺失，无法校验');
}

console.log('7) 篡改必须被发现');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dorjea-pack-'));
try {
  const dir = path.join(tmp, 'theme');
  fs.mkdirSync(path.join(dir, 'layout'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'templates'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'layout', 'theme.liquid'), '<html>ok</html>');
  fs.writeFileSync(path.join(dir, 'templates', 'index.json'), '{"sections":{}}');
  const LIQ = '<html>ok</html>';
  const IDX = '{"sections":{}}';
  const crypto = require('crypto');
  const good = {
    version: '9.9.9',
    file_count: 2,
    fingerprint: crypto.createHash('sha256').update(up.collectThemeFiles(dir).join('\n')).digest('hex').slice(0, 16),
    files: [
      { path: 'layout/theme.liquid', bytes: Buffer.byteLength(LIQ), sha256: hashOf(LIQ) },
      { path: 'templates/index.json', bytes: Buffer.byteLength(IDX), sha256: hashOf(IDX) }
    ]
  };
  const mPath = path.join(tmp, 'manifest.json');
  fs.writeFileSync(mPath, JSON.stringify(good, null, 2));

  ok(up.verifyPackage(dir, mPath).ok, '自洽的小包通过校验');

  fs.writeFileSync(path.join(dir, 'layout', 'theme.liquid'), '<html>tampered</html>');
  const tam = up.verifyPackage(dir, mPath);
  ok(!tam.ok && tam.problems.some((p) => p.indexOf('内容不一致') === 0), '改过一个文件即被拒', tam.problems.join(' | '));

  fs.writeFileSync(path.join(dir, 'layout', 'theme.liquid'), '<html>ok</html>');
  fs.writeFileSync(path.join(dir, 'templates', 'extra.liquid'), 'x');
  const extra = up.verifyPackage(dir, mPath);
  ok(!extra.ok && extra.problems.some((p) => p.indexOf('磁盘上有、manifest 里没有') === 0), '多塞文件即被拒', extra.problems.join(' | '));

  fs.unlinkSync(path.join(dir, 'templates', 'extra.liquid'));
  fs.unlinkSync(path.join(dir, 'templates', 'index.json'));
  const gone = up.verifyPackage(dir, mPath);
  ok(!gone.ok && gone.problems.some((p) => p.indexOf('manifest 里有、磁盘上缺失') === 0), '少文件即被拒', gone.problems.join(' | '));
  ok(!gone.ok && gone.problems.some((p) => p.indexOf('文件数不符') === 0), '文件数闸门生效');

  ok(!up.verifyPackage(dir, path.join(tmp, 'nope.json')).ok, 'manifest 缺失直接失败');
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}

function hashOf(text) {
  return require('crypto').createHash('sha256').update(text).digest('hex');
}

console.log('8) 只读回读 --verify-only（全程假 CLI，不发任何请求）');
const LIQ2 = '<html>ok</html>';
const IDX2 = '{"sections":{}}';
const FP2 = require('crypto').createHash('sha256')
  .update(['layout/theme.liquid', 'templates/index.json'].join('\n')).digest('hex').slice(0, 16);

function fakeManifest(dir) {
  const manifestPath = path.join(dir, 'manifest.json');
  fs.writeFileSync(manifestPath, JSON.stringify({
    version: '9.9.9',
    file_count: 2,
    fingerprint: FP2,
    files: [
      { path: 'layout/theme.liquid', bytes: Buffer.byteLength(LIQ2), sha256: hashOf(LIQ2) },
      { path: 'templates/index.json', bytes: Buffer.byteLength(IDX2), sha256: hashOf(IDX2) }
    ]
  }));
  return manifestPath;
}

function materialize(dest, options) {
  const o = options || {};
  const tweak = o.tamper;
  fs.mkdirSync(path.join(dest, 'layout'), { recursive: true });
  fs.mkdirSync(path.join(dest, 'templates'), { recursive: true });
  fs.writeFileSync(path.join(dest, 'layout', 'theme.liquid'), tweak ? '<html>other</html>' : LIQ2);
  let idx = IDX2;
  if (o.jsonNormalized) idx = '/*\n * shopify strips this banner\n */\n{"sections":{},"favicon":null}';
  if (o.tamperJson) idx = '{"sections":{"changed":{}}}';
  fs.writeFileSync(path.join(dest, 'templates', 'index.json'), idx);
  if (o.robots && !(o.drop && o.drop.includes('templates/robots.txt.liquid'))) {
    fs.writeFileSync(path.join(dest, 'templates', 'robots.txt.liquid'), ROBOTS);
  }
}

const ROBOTS = 'User-agent: *\nAllow: /\n';

function fakeManifestRobots(dir) {
  const manifestPath = path.join(dir, 'manifest-robots.json');
  const files = [
    { path: 'layout/theme.liquid', bytes: Buffer.byteLength(LIQ2), sha256: hashOf(LIQ2) },
    { path: 'templates/index.json', bytes: Buffer.byteLength(IDX2), sha256: hashOf(IDX2) },
    { path: 'templates/robots.txt.liquid', bytes: Buffer.byteLength(ROBOTS), sha256: hashOf(ROBOTS) }
  ];
  fs.writeFileSync(manifestPath, JSON.stringify({
    version: '9.9.9',
    file_count: 3,
    fingerprint: require('crypto').createHash('sha256')
      .update(files.map((f) => f.path).join('\n')).digest('hex').slice(0, 16),
    files
  }));
  return manifestPath;
}

function makeRunner(themes, options) {
  const opts = options || {};
  const calls = [];
  const dests = [];
  const run = (args) => {
    calls.push(args.slice());
    const where = args.indexOf('--path');
    if (where >= 0) dests.push(args[where + 1]);
    if (args[0] === 'theme' && args[1] === 'list') {
      return opts.listFail
        ? { ok: false, exit: 1, data: null, msg: '令牌无效' }
        : { ok: true, exit: 0, msg: '', data: { themes } };
    }
    if (args[0] === 'theme' && args[1] === 'pull') {
      if (opts.pullFail) return { ok: false, exit: 1, data: null, msg: '拉取失败' };
      materialize(args[where + 1], opts);
      return { ok: true, exit: 0, msg: '', data: {} };
    }
    calls.push(['FORBIDDEN', args.join(' ')]);
    return { ok: false, exit: 1, data: null, msg: '回读不该发出这条命令' };
  };
  return { run, calls, dests };
}

const THEMES = [
  { id: 1, name: 'Dawn', role: 'live' },
  { id: 2, name: 'dorjea-os2-2-0-5', role: 'unpublished' },
  { id: 3, name: 'dorjea-os2-2-0-0', role: 'unpublished' }
];
const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), 'dorjea-verify-'));
const mPath = fakeManifest(sandbox);
const localThemeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dorjea-verify-local-'));
materialize(localThemeDir);
const sandboxRobots = fs.mkdtempSync(path.join(os.tmpdir(), 'dorjea-verify-robots-'));
const mPathRobots = fakeManifestRobots(sandboxRobots);
const localRobotsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dorjea-verify-local-robots-'));
materialize(localRobotsDir, { robots: true });
const badLocalDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dorjea-verify-bad-'));
materialize(badLocalDir, { tamper: true });

ok(up.buildPullArgs({ shop: 'n6x12s-7p.myshopify.com', theme: 2, dest: 'C:\\x' }).join(' ').includes('--no-input'),
  'pull 命令带 --no-input，不会弹交互登录');
ok(!up.buildPullArgs({ shop: 's', theme: 2, dest: 'd' }).some((a) => up.FORBIDDEN_FLAGS.includes(a)),
  'pull 参数里没有发布通道');
ok(up.buildPullArgs({ shop: 's', theme: 2, dest: 'd' }).join(' ').indexOf(CANARY) === -1,
  'pull 命令行里不带令牌');
ok(up.pickTheme(THEMES, 2).theme.name === 'dorjea-os2-2-0-5', '按数字 ID 命中草稿');
ok(up.pickTheme(THEMES, 'DORJEA-OS2-2-0-5').theme.id === 2, '按名称命中，大小写无关');
ok(up.pickTheme(THEMES, 'nope').error === 'NOT_FOUND', '找不到就说找不到');
ok(up.pickTheme(THEMES, '').error === 'NO_TARGET', '空目标被拒');
ok(up.pickTheme([{ id: 1, name: 'a' }, { id: 2, name: 'a' }], 'a').error === 'AMBIGUOUS', '同名不猜第一个');

(async () => {
  {
    const f = makeRunner(THEMES);
    const res = await up.runVerifyOnly({ shop: 'n6x12s-7p.myshopify.com', token: CANARY, target: 2, manifestPath: mPath, run: f.run, cli: { cmd: 'fake', prefix: [] }, localDir: localThemeDir });
    ok(res.ok === true && res.problems.length === 0, '回读逐字节一致 → 通过', JSON.stringify(res.problems));
    ok(res.role === 'unpublished' && res.roleLive === false, '草稿角色判定正确', res.role);
    ok(res.fileCount === 2 && res.fingerprint === FP2, '文件数与指纹回读一致', res.fileCount + '/' + res.fingerprint);
    ok(f.calls.length === 2 && f.calls.every((c) => c[0] === 'theme' && ['list', 'pull'].includes(c[1])),
      '只发了 list + pull 两条读命令', f.calls.map((c) => c.slice(0, 2).join(' ')).join(' ; '));
    ok(f.dests.every((d) => !fs.existsSync(d)), '临时目录跑完就删掉');
    ok(f.calls.every((c) => c.join(' ').indexOf(CANARY) === -1), '令牌没进任何一条命令行');
  }
  {
    const f = makeRunner(THEMES);
    const res = await up.runVerifyOnly({ shop: 's', token: CANARY, target: 1, manifestPath: mPath, run: f.run, cli: { cmd: 'fake', prefix: [] }, localDir: localThemeDir });
    ok(res.ok === true && res.roleLive === true, '线上主题内容一致但被标成非草稿', res.role);
  }
  {
    const f = makeRunner(THEMES, { tamper: true });
    const res = await up.runVerifyOnly({ shop: 's', token: CANARY, target: 2, manifestPath: mPath, run: f.run, cli: { cmd: 'fake', prefix: [] }, localDir: localThemeDir });
    ok(res.ok === false && res.problems.some((p) => p.indexOf('内容不一致') === 0),
      '远端文件被改过 → 不一致', res.problems.join(' | '));
  }
  {
    const f = makeRunner(THEMES, { listFail: true });
    const res = await up.runVerifyOnly({ shop: 's', token: CANARY, target: 2, manifestPath: mPath, run: f.run, cli: { cmd: 'fake', prefix: [] }, localDir: localThemeDir });
    ok(res.ok === false && res.stage === 'list' && f.calls.length === 1, '清单失败就停下，不再发第二条', res.stage);
  }
  {
    const f = makeRunner(THEMES, { pullFail: true });
    const res = await up.runVerifyOnly({ shop: 's', token: CANARY, target: 2, manifestPath: mPath, run: f.run, cli: { cmd: 'fake', prefix: [] }, localDir: localThemeDir });
    ok(res.ok === false && res.stage === 'pull', 'pull 失败报在 pull 阶段', res.stage);
    ok(f.dests.every((d) => !fs.existsSync(d)), 'pull 失败也要清理临时目录');
  }
  {
    const f = makeRunner(THEMES);
    const res = await up.runVerifyOnly({ shop: 's', token: CANARY, target: 'ghost', manifestPath: mPath, run: f.run, cli: { cmd: 'fake', prefix: [] }, localDir: localThemeDir });
    ok(res.ok === false && res.stage === 'pick' && res.available.length === 3,
      '目标找不到时把店铺现有主题列出来', res.message);
    ok(f.calls.length === 1, '找不到目标不会去 pull');
  }
  {
    const f = makeRunner(THEMES);
    const res = await up.runVerifyOnly({ shop: 's', token: CANARY, target: 2, manifestPath: path.join(sandbox, 'nope.json'), run: f.run, cli: { cmd: 'fake', prefix: [] }, localDir: localThemeDir });
    ok(res.ok === false && res.problems.length > 0, 'manifest 缺失时判不一致而不是假装通过', JSON.stringify(res.problems.slice(0, 1)));
  }
  {
    const f = makeRunner(THEMES, { jsonNormalized: true });
    const res = await up.runVerifyOnly({ shop: 's', token: CANARY, target: 2, manifestPath: mPath, run: f.run, cli: { cmd: 'fake', prefix: [] }, localDir: localThemeDir });
    ok(res.ok === true && res.tiers && res.tiers.byteSame === 1 && res.tiers.jsonSame === 1,
      'Shopify JSON 归一化（剥注释头、丢 null 键）判等价通过', JSON.stringify(res.tiers || res.problems));
  }
  {
    const f = makeRunner(THEMES, { tamperJson: true });
    const res = await up.runVerifyOnly({ shop: 's', token: CANARY, target: 2, manifestPath: mPath, run: f.run, cli: { cmd: 'fake', prefix: [] }, localDir: localThemeDir });
    ok(res.ok === false && res.problems.some((p) => p.indexOf('内容不一致：templates/index.json') === 0),
      'JSON 真内容改动仍被判不一致', res.problems.join(' | '));
  }
  {
    const f = makeRunner(THEMES, { robots: true, drop: ['templates/robots.txt.liquid'] });
    const res = await up.runVerifyOnly({ shop: 's', token: CANARY, target: 2, manifestPath: mPathRobots, run: f.run, cli: { cmd: 'fake', prefix: [] }, localDir: localRobotsDir });
    ok(res.ok === false && res.problems.some((p) => p.indexOf('远端缺失：templates/robots.txt.liquid') === 0),
      '远端缺文件不点名就失败', res.problems.join(' | '));
  }
  {
    const f = makeRunner(THEMES, { robots: true, drop: ['templates/robots.txt.liquid'] });
    const res = await up.runVerifyOnly({ shop: 's', token: CANARY, target: 2, manifestPath: mPathRobots, run: f.run, cli: { cmd: 'fake', prefix: [] }, localDir: localRobotsDir, allowMissing: ['templates/robots.txt.liquid'] });
    ok(res.ok === true && res.tiers.allowedMissing.length === 1 && res.tiers.allowedMissing[0] === 'templates/robots.txt.liquid',
      '点名允许缺失后通过并留清单', JSON.stringify(res.tiers && res.tiers.allowedMissing) || JSON.stringify(res.problems));
  }
  {
    const f = makeRunner(THEMES, { robots: true, drop: ['templates/robots.txt.liquid'] });
    const res = await up.runVerifyOnly({ shop: 's', token: CANARY, target: 2, manifestPath: mPathRobots, run: f.run, cli: { cmd: 'fake', prefix: [] }, localDir: localRobotsDir, allowMissing: ['templates/not-the-file.txt'] });
    ok(res.ok === false && res.problems.some((p) => p.indexOf('远端缺失：templates/robots.txt.liquid') === 0),
      '允许清单文件名对不上就仍失败', res.problems.join(' | '));
  }
  {
    const f = makeRunner(THEMES);
    const res = await up.runVerifyOnly({ shop: 's', token: CANARY, target: 2, manifestPath: mPath, run: f.run, cli: { cmd: 'fake', prefix: [] }, localDir: badLocalDir });
    ok(res.ok === false && res.stage === 'local' && f.calls.length === 1,
      '本地包与 manifest 不一致时在 local 阶段停下、不拉取', res.stage);
  }
  fs.rmSync(sandbox, { recursive: true, force: true });
  fs.rmSync(localThemeDir, { recursive: true, force: true });
  fs.rmSync(sandboxRobots, { recursive: true, force: true });
  fs.rmSync(localRobotsDir, { recursive: true, force: true });
  fs.rmSync(badLocalDir, { recursive: true, force: true });
})().then(() => {
  console.log('\nChecks: ' + (pass + fail) + '  PASS: ' + pass + '  FAIL: ' + fail);
  if (fail) process.exit(1);
}).catch((e) => {
  console.error('回读测试自身异常:', e && e.stack);
  fs.rmSync(sandbox, { recursive: true, force: true });
  process.exit(1);
});
