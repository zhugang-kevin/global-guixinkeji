'use strict';
/* 把本地已复核的 OS2 主题包推到 DORJEA 店铺，只建未发布草稿。
   存在理由：theme push 的 --publish / --allow-live 会当场换掉线上主题，
   所以危险旗标必须在代码里封死，而不是靠人记得。默认干跑，加 --confirm 才发请求。
   --verify-only <ID|名称> [--allow-missing <path>]...：只读回读，把远端实际存下来的文件
   拉回临时目录逐文件比对。非 JSON 文件要求逐字节相同；JSON 文件允许 Shopify 上传归一化
   （剥掉文件头注释、丢弃 null 值的键）造成的差异——否则真实主题永远验不过。
   --allow-missing 只用于平台确实不保存的文件（如后台 Import 会静默丢弃
   templates/robots.txt.liquid），必须逐个点名，不做任何隐式豁免。 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');
const { requireDorjeaShop, DORJEA_SHOP } = require('./lib/dorjea-shop');

const REPO = path.resolve(__dirname, '..');
const THEME_DIRS = ['assets', 'config', 'layout', 'locales', 'sections', 'snippets', 'templates'];
const FORBIDDEN_FLAGS = ['--publish', '-p', '--allow-live', '-a', '--live', '-l'];
const LIVE_ROLES = ['live', 'main'];

function walk(dir, base) {
  const root = base || dir;
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(full, root));
    else out.push(path.relative(root, full).split(path.sep).join('/'));
  }
  return out;
}

function themeNameFor(version) {
  return 'dorjea-os2-' + String(version).replace(/\./g, '-');
}

function assertSafeName(name) {
  if (!/^[a-z0-9][a-z0-9._-]{1,49}$/.test(String(name))) {
    throw new Error('THEME_NAME_INVALID: 主题名只能是小写字母/数字/._-，且必须是英文：' + name);
  }
  return String(name);
}

function assertNoPublish(requested) {
  const args = Array.isArray(requested) ? requested : [String(requested)];
  const hit = FORBIDDEN_FLAGS.filter((flag) => args.includes(flag));
  if (hit.length) {
    const error = new Error('PUBLISH_BLOCKED: 本脚本禁止发布线上主题，检测到旗标 ' + hit.join(' '));
    error.code = 'PUBLISH_BLOCKED';
    throw error;
  }
}

function collectThemeFiles(themeDir) {
  return THEME_DIRS
    .filter((folder) => fs.existsSync(path.join(themeDir, folder)))
    .flatMap((folder) => walk(path.join(themeDir, folder), themeDir))
    .sort();
}

/* Shopify 在上传/导入主题时会改写 JSON 文件：剥掉文件头的注释块、丢弃值为 null 的键。
   所以远端回读对 .json 文件允许"语义等价"，其余文件仍要求逐字节相同。 */
function stripJsonHeaderComments(text) {
  let t = String(text).trimStart();
  while (t.startsWith('/*')) {
    const end = t.indexOf('*/');
    if (end < 0) break;
    t = t.slice(end + 2).trimStart();
  }
  return t;
}

function jsonDeepEqual(a, b) {
  if (a === b) return true;
  if (a == null || b == null) return a == null && b == null;
  if (typeof a !== typeof b || typeof a !== 'object') return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) {
    if (a.length !== b.length) return false;
    return a.every((v, i) => jsonDeepEqual(v, b[i]));
  }
  const ka = Object.keys(a).filter((k) => a[k] !== null);
  const kb = Object.keys(b).filter((k) => b[k] !== null);
  if (ka.length !== kb.length) return false;
  return ka.every((k) => Object.prototype.hasOwnProperty.call(b, k) && jsonDeepEqual(a[k], b[k]));
}

function jsonEquivalent(aBuf, bBuf) {
  let a, b;
  try {
    a = JSON.parse(stripJsonHeaderComments(aBuf.toString('utf8')));
    b = JSON.parse(stripJsonHeaderComments(bBuf.toString('utf8')));
  } catch (e) {
    return false;
  }
  return jsonDeepEqual(a, b);
}

/* 远端回读：拉回的目录 vs 本地主题源目录（后者必须先被 verifyPackage 证明等于 manifest）。
   returns { ok, problems, byteSame, jsonSame, allowedMissing, fileCount, version } */
function comparePulled(opts) {
  const problems = [];
  const allowMissing = new Set((opts.allowMissing || []).map((s) => String(s).trim().replace(/\\/g, '/')));
  const allowedMissing = [];
  let byteSame = 0;
  let jsonSame = 0;
  if (!fs.existsSync(opts.manifestPath)) problems.push('缺少 manifest：' + opts.manifestPath);
  if (!fs.existsSync(opts.localDir)) problems.push('缺少本地主题目录：' + opts.localDir);
  if (!fs.existsSync(opts.pullDir)) problems.push('缺少拉取目录：' + opts.pullDir);
  if (problems.length) return { ok: false, problems, byteSame, jsonSame, allowedMissing, fileCount: 0 };
  const manifest = JSON.parse(fs.readFileSync(opts.manifestPath, 'utf8'));
  const expected = new Map((manifest.files || []).map((f) => [f.path, f]));
  const files = collectThemeFiles(opts.pullDir);
  for (const rel of files) {
    const remoteBytes = fs.readFileSync(path.join(opts.pullDir, rel));
    const record = expected.get(rel);
    if (!record) { problems.push('远端有、manifest 里没有：' + rel); continue; }
    const sha = crypto.createHash('sha256').update(remoteBytes).digest('hex');
    if (record.sha256 === sha && Number(record.bytes) === remoteBytes.length) { byteSame += 1; continue; }
    if (/\.json$/i.test(rel)) {
      const localPath = path.join(opts.localDir, rel);
      if (fs.existsSync(localPath) && jsonEquivalent(fs.readFileSync(localPath), remoteBytes)) { jsonSame += 1; continue; }
    }
    problems.push('内容不一致：' + rel);
  }
  for (const rel of expected.keys()) {
    if (files.includes(rel)) continue;
    if (allowMissing.has(rel)) allowedMissing.push(rel);
    else problems.push('远端缺失：' + rel);
  }
  const accounted = files.length + allowedMissing.length;
  if (accounted !== (manifest.file_count || -1)) {
    problems.push('文件数不符：远端 ' + files.length + ' + 允许缺失 ' + allowedMissing.length + ' / manifest ' + manifest.file_count);
  }
  return { ok: problems.length === 0, problems, byteSame, jsonSame, allowedMissing, fileCount: files.length, version: manifest.version };
}

/* manifest 是这次交付的凭据：磁盘文件必须逐字节等于打包时的 sha256，
   否则「上传的就是这份包」这句话没有证据。本地包闸门保持逐字节，不放宽。 */
function verifyPackage(themeDir, manifestPath) {
  const problems = [];
  if (!fs.existsSync(manifestPath)) problems.push('缺少 manifest：' + manifestPath);
  if (!fs.existsSync(themeDir)) problems.push('缺少主题目录：' + themeDir);
  if (problems.length) return { ok: false, problems };

  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  const files = collectThemeFiles(themeDir);
  const fingerprint = crypto.createHash('sha256').update(files.join('\n')).digest('hex').slice(0, 16);
  const expected = new Map((manifest.files || []).map((f) => [f.path, f]));

  for (const rel of files) {
    const bytes = fs.readFileSync(path.join(themeDir, rel));
    const sha = crypto.createHash('sha256').update(bytes).digest('hex');
    const record = expected.get(rel);
    if (!record) problems.push('磁盘上有、manifest 里没有：' + rel);
    else if (record.sha256 !== sha) problems.push('内容不一致：' + rel);
    else if (Number(record.bytes) !== bytes.length) problems.push('字节数不一致：' + rel);
  }
  for (const record of expected.keys()) {
    if (!files.includes(record)) problems.push('manifest 里有、磁盘上缺失：' + record);
  }
  if (files.length !== (manifest.file_count || -1)) {
    problems.push('文件数不符：磁盘 ' + files.length + ' / manifest ' + manifest.file_count);
  }
  if (fingerprint !== manifest.fingerprint) {
    problems.push('指纹不符：磁盘 ' + fingerprint + ' / manifest ' + manifest.fingerprint);
  }
  return {
    ok: problems.length === 0,
    problems,
    version: manifest.version,
    fileCount: files.length,
    fingerprint,
  };
}

/* Windows 上 npm 装的是 shopify.cmd 垫片，Node 直接 spawn 会 EINVAL；
   所以从 PATH 里找到垫片同目录的 @shopify/cli/bin/run.js，用当前 node 跑它。
   令牌走环境变量，不进 argv，避免出现在进程列表里。 */
function resolveCli(env) {
  const source = env || process.env;
  const explicit = String(source.SHOPIFY_BIN || '').trim();
  if (explicit) {
    if (/\.js$/i.test(explicit)) return { cmd: process.execPath, prefix: [explicit], label: 'node ' + explicit };
    return { cmd: explicit, prefix: [], label: explicit };
  }
  if (process.platform === 'win32') {
    for (const dir of String(source.PATH || '').split(path.delimiter)) {
      if (!dir) continue;
      const runner = path.join(dir, 'node_modules', '@shopify', 'cli', 'bin', 'run.js');
      if (fs.existsSync(path.join(dir, 'shopify.cmd')) && fs.existsSync(runner)) {
        return { cmd: process.execPath, prefix: [runner], label: 'node <@shopify/cli run.js>' };
      }
    }
  }
  return { cmd: 'shopify', prefix: [], label: 'shopify' };
}

function cliCommand(env) {
  return resolveCli(env).label;
}

function buildPushArgs(opts) {
  return [
    'theme', 'push',
    '--store', opts.shop,
    '--path', opts.themeDir,
    '--unpublished',
    '--theme', opts.name,
    '--no-input',
    '--json',
  ];
}

function buildListArgs(opts) {
  return ['theme', 'list', '--store', opts.shop, '--no-input', '--json'];
}

function buildPullArgs(opts) {
  /* CLI 3.x 的 theme pull 没有 --json 参数（theme list 有），带上会直接 abort。 */
  return ['theme', 'pull', '--store', opts.shop, '--theme', String(opts.theme), '--path', opts.dest, '--no-input'];
}

/* 目标既可以是草稿数字 ID，也可以是主题名。ID 优先；同名多个就停下让人看，
   不挑第一个——挑错一个就把「验的是我们传的那份」这句话变成了运气。 */
function pickTheme(themes, target) {
  const key = String(target == null ? '' : target).trim().toLowerCase();
  if (!key) return { error: 'NO_TARGET', matches: [] };
  let matches = themes.filter((t) => String(t.id) === key);
  if (!matches.length) matches = themes.filter((t) => String(t.name).toLowerCase() === key);
  if (!matches.length) {
    return { error: 'NOT_FOUND', matches: [] };
  }
  if (matches.length > 1) {
    return { error: 'AMBIGUOUS', matches };
  }
  return { theme: matches[0] };
}

/* 只读回读：把 Shopify 实际存下来的草稿拉回临时目录，和 manifest 逐字节比。
   人工 Import 之后只有这一步能把「我传上去了」变成「线上那份 = 我们复核的那份」。
   全程只有 list / pull 两个读操作，不 push、不 publish，也不写任何仓库文件。 */
async function runVerifyOnly(opts) {
  const run = opts.run || runCli;
  const fsLib = opts.fsLib || fs;
  const os = require('os');
  const cli = opts.cli || resolveCli();
  const result = {
    ok: false, theme: null, role: '', roleLive: false,
    fileCount: 0, fingerprint: '', problems: [], stage: 'list',
  };

  const listed = run(buildListArgs({ shop: opts.shop }), opts.token, cli);
  if (!listed.ok) {
    result.stage = 'list';
    result.message = listed.msg || '回读主题清单失败';
    return result;
  }
  /* CLI 3.x 的 theme list 输出是裸数组，旧输出是 { themes: [] }，两种都认。 */
  const listedThemes = Array.isArray(listed.data) ? listed.data : (listed.data && listed.data.themes);
  const themes = Array.isArray(listedThemes) ? listedThemes : [];
  const picked = pickTheme(themes, opts.target);
  if (picked.error) {
    result.stage = 'pick';
    result.error = picked.error;
    result.available = themes.map((t) => t.id + ' ' + t.name + ' ' + normalizeRole(t));
    result.message = picked.error === 'AMBIGUOUS'
      ? '店铺里有 ' + picked.matches.length + ' 个同名主题，请改用数字 ID'
      : '店铺里找不到主题 ' + opts.target;
    return result;
  }

  const theme = picked.theme;
  result.theme = { id: theme.id, name: theme.name };
  result.role = normalizeRole(theme);
  result.roleLive = LIVE_ROLES.includes(result.role) || result.role === '';
  result.stage = 'local';
  const localDir = opts.localDir || process.env.DORJEA_OS2_THEME_DIR || path.join(REPO, 'dorjea-theme-os2');
  const localPack = verifyPackage(localDir, opts.manifestPath);
  if (!localPack.ok) {
    result.message = '本地主题目录与 manifest 不一致，没法拿它做语义比对';
    result.problems = localPack.problems;
    return result;
  }
  result.fingerprint = localPack.fingerprint || '';

  result.stage = 'pull';
  const dest = fsLib.mkdtempSync(path.join(os.tmpdir(), 'dorjea-readback-'));
  try {
    const pulled = run(buildPullArgs({ shop: opts.shop, theme: theme.id, dest }), opts.token, cli);
    if (!pulled.ok) {
      result.message = pulled.msg || 'theme pull 失败';
      return result;
    }
    const pack = comparePulled({ pullDir: dest, localDir, manifestPath: opts.manifestPath, allowMissing: opts.allowMissing });
    result.stage = 'compare';
    result.ok = pack.ok;
    result.fileCount = pack.fileCount || 0;
    result.remoteVersion = pack.version || '';
    result.problems = pack.problems || [];
    result.tiers = { byteSame: pack.byteSame || 0, jsonSame: pack.jsonSame || 0, allowedMissing: pack.allowedMissing || [] };
    if (!pack.ok && !result.problems.length) result.message = 'manifest 或拉下来的目录缺失';
  } finally {
    fsLib.rmSync(dest, { recursive: true, force: true });
  }
  return result;
}

function cliEnv(token) {
  return Object.assign({}, process.env, { SHOPIFY_CLI_THEME_TOKEN: token, SHOPIFY_FLAG_THEME_TOKEN: token });
}

function redact(text, token) {
  if (!token) return String(text);
  return String(text).split(token).join('[令牌已脱敏]');
}

function parseJson(raw, token) {
  try {
    return JSON.parse(raw);
  } catch (e) {
    const start = String(raw).indexOf('{');
    if (start >= 0) {
      try {
        return JSON.parse(String(raw).slice(start));
      } catch (e2) { /* fallthrough */ }
    }
    return { __parseError: redact(raw, token).slice(0, 800) };
  }
}

function normalizeRole(theme) {
  return String(theme && (theme.role || theme.status) || '').toLowerCase();
}

/* CLI 的 JSON 里 errors 数组可能非空但退出码仍是 0，两个都得看。 */
function runCli(args, token, resolved) {
  const cli = resolved || resolveCli();
  const res = spawnSync(cli.cmd, cli.prefix.concat(args), { encoding: 'utf8', maxBuffer: 8 * 1024 * 1024, env: cliEnv(token) });
  if (res.error) {
    return { ok: false, exit: -1, msg: '调用 shopify CLI 失败：' + res.error.message, data: null };
  }
  const stdout = String(res.stdout || '');
  const stderr = String(res.stderr || '');
  const data = parseJson(stdout, token);
  const cliErrors = Array.isArray(data.errors) ? data.errors : [];
  const ok = res.status === 0 && cliErrors.length === 0;
  return {
    ok,
    exit: res.status,
    data,
    msg: cliErrors.length
      ? cliErrors.map((e) => (typeof e === 'string' ? e : e.message || JSON.stringify(e))).join('；')
      : redact(stderr, token).trim().slice(0, 800),
  };
}

async function main() {
  const shop = requireDorjeaShop(process.env);
  const confirm = process.argv.slice(2).includes('--confirm');
  assertNoPublish(process.argv.slice(2));

  const token = String(process.env.SHOPIFY_CLI_THEME_TOKEN || process.env.SHOPIFY_ACCESS_TOKEN || '').trim();
  if (!token) {
    console.error('缺少令牌：在终端里设 SHOPIFY_CLI_THEME_TOKEN（或 SHOPIFY_ACCESS_TOKEN）为 shpat_/主题访问口令。');
    console.error('不要把令牌贴进对话或写进文件；本脚本只读环境变量，也不会打印它。');
    return 2;
  }

  const cli = resolveCli();
  const probe = spawnSync(cli.cmd, cli.prefix.concat(['version']), { encoding: 'utf8' });
  if (probe.error || probe.status !== 0) {
    console.error('本机没有可用的 Shopify CLI（' + cli.label + ' version 失败：'
      + (probe.error ? probe.error.code : 'exit ' + probe.status) + '），停止。');
    return 4;
  }

  const manifestPath = path.resolve(process.env.DORJEA_OS2_MANIFEST || path.join(REPO, 'shopify-dorjea', 'dorjea-os2.manifest.json'));

  const verifyArg = process.argv.slice(2);
  const verifyIdx = verifyArg.indexOf('--verify-only');
  if (verifyIdx >= 0) {
    const target = verifyArg[verifyIdx + 1];
    if (!target || target.startsWith('--')) {
      console.error('--verify-only 后面要跟草稿的数字 ID 或主题名，例如 --verify-only dorjea-os2-2-0-5');
      return 2;
    }
    const allowMissing = [];
    for (let i = 0; i < verifyArg.length; i += 1) {
      if (verifyArg[i] !== '--allow-missing') continue;
      const p = verifyArg[i + 1];
      if (!p || p.startsWith('--') || path.isAbsolute(p) || p.split(/[\\/]/).includes('..')) {
        console.error('--allow-missing 后面要跟主题内的相对路径，例如 --allow-missing templates/robots.txt.liquid');
        return 2;
      }
      allowMissing.push(p.replace(/\\/g, '/'));
    }
    if (!fs.existsSync(manifestPath)) {
      console.error('没有 manifest，无法比对：' + manifestPath);
      return 3;
    }
    const verifyThemeDir = path.resolve(process.env.DORJEA_OS2_THEME_DIR || path.join(REPO, 'dorjea-theme-os2'));
    console.log('店铺:', shop, '/ 目标:', target, '（只读回读，不推送、不发布）');
    const res = await runVerifyOnly({ shop, token, target, manifestPath, cli, localDir: verifyThemeDir, allowMissing });
    if (res.theme) console.log('找到主题:', res.theme.id, res.theme.name, '/ 角色=' + (res.role || '(空)'));
    if (res.stage === 'list') { console.error('回读主题清单失败:', res.message || '无输出'); return 8; }
    if (res.stage === 'pick') {
      console.error('无法确定主题:', res.message);
      for (const line of res.available || []) console.log('  -', line);
      return 8;
    }
    if (res.stage === 'local') {
      console.error('本地主题目录与 manifest 不一致，未发起 pull：');
      for (const p of (res.problems || []).slice(0, 20)) console.error('  - ' + p);
      return 8;
    }
    if (res.stage === 'pull') { console.error('theme pull 失败:', res.message || '无输出'); return 8; }
    const tiers = res.tiers || { byteSame: 0, jsonSame: 0, allowedMissing: [] };
    console.log('拉取文件数:', res.fileCount, '/ manifest 版本:', res.remoteVersion, '/ 本地指纹:', res.fingerprint);
    console.log('比对分层: 逐字节一致 ' + tiers.byteSame + ' / JSON 归一化等价 ' + tiers.jsonSame + ' / 允许缺失 ' + tiers.allowedMissing.length);
    for (const p of tiers.allowedMissing) console.log('  允许缺失（平台不保存，已点名）:', p);
    if (res.problems.length) {
      console.error('回读与 manifest 不一致，共 ' + res.problems.length + ' 处（只列前 20 条）：');
      for (const p of res.problems.slice(0, 20)) console.error('  - ' + p);
      return 8;
    }
    if (res.roleLive) {
      console.error('内容一致（逐字节 ' + tiers.byteSame + ' + JSON 归一化 ' + tiers.jsonSame + '），但角色是 ' + (res.role || '(空)') + '，不是未发布草稿。别把它当成草稿验收结果。');
      return 9;
    }
    console.log('\n回读一致：远端草稿 = 本地 manifest 包（逐字节 ' + tiers.byteSame + ' + JSON 归一化 ' + tiers.jsonSame + ' + 允许缺失 ' + tiers.allowedMissing.length + '）。');
    console.log('这只证明「传上去的就是那份包」，不证明浏览器里渲染正常——下一步是草稿预览人工过一遍。');
    return 0;
  }

  const themeDir = path.resolve(process.env.DORJEA_OS2_THEME_DIR || path.join(REPO, 'dorjea-theme-os2'));
  const pack = verifyPackage(themeDir, manifestPath);
  if (!pack.ok) {
    console.error('本地主题包与 manifest 不一致，未发起任何网络请求：');
    for (const p of pack.problems.slice(0, 20)) console.error('  - ' + p);
    return 3;
  }

  let name;
  try {
    name = assertSafeName(process.env.DORJEA_OS2_THEME_NAME || themeNameFor(pack.version));
  } catch (e) {
    console.error(e.message);
    return 3;
  }

  console.log('店铺:', shop);
  console.log('主题目录:', themeDir);
  console.log('文件数:', pack.fileCount, '/ 指纹:', pack.fingerprint, '/ 版本:', pack.version);
  console.log('目标主题名:', name, '（新建未发布草稿）');
  console.log('CLI:', String(probe.stdout || '').trim());
  console.log('发布旗标: 已封禁', FORBIDDEN_FLAGS.join(' '));

  if (!confirm) {
    const pushArgs = buildPushArgs({ shop, themeDir, name });
    console.log('\n干跑，未发送任何请求。将执行（令牌只从环境变量读，不出现在命令行里）：');
    console.log('  ' + [cli.cmd].concat(cli.prefix, pushArgs).join(' '));
    console.log('\n确认无误后加 --confirm 执行。');
    return 0;
  }

  const push = runCli(buildPushArgs({ shop, themeDir, name }), token, cli);
  if (!push.ok) {
    console.error('theme push 失败（exit ' + push.exit + '）:', push.msg || '无输出');
    return 5;
  }

  const listed = runCli(buildListArgs({ shop }), token, cli);
  if (!listed.ok) {
    console.error('推送已完成但回读失败，请人工在后台确认，不要重复推送:', listed.msg || '无输出');
    return 6;
  }
  const listedThemes = Array.isArray(listed.data) ? listed.data : (listed.data && listed.data.themes);
  const themes = Array.isArray(listedThemes) ? listedThemes : [];
  const mine = themes.filter((t) => String(t.name) === name);
  if (mine.length !== 1) {
    console.error('回读找到 ' + mine.length + ' 个同名主题，未能确认结果。店铺现有主题:');
    for (const t of themes) console.log('  -', t.id, t.name, normalizeRole(t));
    return 6;
  }
  const role = normalizeRole(mine[0]);
  if (LIVE_ROLES.includes(role) || role === '') {
    console.error('危险：新主题的角色是 ' + role + '，不是未发布草稿。立即到后台核对线上主题是否被替换。');
    return 7;
  }
  console.log('\n回读通过:', mine[0].id, mine[0].name, '角色=' + role);
  console.log('后台地址: https://admin.shopify.com/store/' + DORJEA_SHOP.split('.')[0] + '/themes');
  console.log('未发布、未影响线上。发布需要单独授权和回滚演练。');
  return 0;
}

if (require.main === module) {
  main().then((code) => process.exit(code)).catch((e) => { console.error('失败:', e.message); process.exit(1); });
}

module.exports = {
  THEME_DIRS,
  FORBIDDEN_FLAGS,
  LIVE_ROLES,
  cliCommand,
  resolveCli,
  cliEnv,
  walk,
  collectThemeFiles,
  themeNameFor,
  assertSafeName,
  assertNoPublish,
  verifyPackage,
  comparePulled,
  jsonEquivalent,
  buildPushArgs,
  buildListArgs,
  buildPullArgs,
  pickTheme,
  runVerifyOnly,
  redact,
  parseJson,
  normalizeRole,
};
