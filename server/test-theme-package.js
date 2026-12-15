'use strict';

const path = require('path');
const fs = require('fs');
const os = require('os');
const crypto = require('crypto');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const validator = path.join(ROOT, 'tools', 'validate-dorjea-theme.js');
const packageVerifier = path.join(ROOT, 'tools', 'verify-dorjea-package.js');
const DORJEA_DIR = path.join(ROOT, 'shopify-dorjea');
const manifestFile = path.join(DORJEA_DIR, 'dorjea-editorial.manifest.json');
if (!fs.existsSync(manifestFile)) {
  console.log('跳过：缺少 shopify-dorjea/dorjea-editorial.manifest.json（本测试需在完整工作区运行，不能只拷贝 server 目录）');
  process.exit(0);
}
const manifest = JSON.parse(fs.readFileSync(manifestFile, 'utf8'));
const archiveFile = path.join(DORJEA_DIR, manifest.deployment.archive);
if (!fs.existsSync(archiveFile)) {
  console.log('跳过：缺少主题包 shopify-dorjea/' + manifest.deployment.archive + '（本测试需在完整工作区运行）');
  process.exit(0);
}
// Frozen archives must resolve their own imports, not imports added to main later.
// New builds must independently satisfy the current source tree, including data files.
const { readTarGz } = require('../tools/verify-dorjea-package');
const requiredRuntime = [
  'server/platform-api.js', 'server/shopify-webhook.js', 'server/shopify-service.js',
  'server/shopify-client.js', 'server/shopify-core.js', 'server/shopify-delivery-core.js',
  'server/package.json', 'app/index.html', 'app/js/core.js', 'app/js/shell.js',
  'app/js/views.js', 'app/js/app.js', 'tools/validate-dorjea-theme.js'
];
function checkRuntime(deployment, archive, fresh) {
  const files = readTarGz(fs.readFileSync(archive));
  const names = new Set(deployment.files.map(file => file.filename));
  const expected = fresh ? requiredRuntime.concat([
    'server/shopify-blog.js', 'server/copy-engine.js', 'docs/shopify-taxonomy-subset.json',
    'app/js/editorial.js', 'app/js/outcomes.js', 'app/js/photo.js', 'server/photo-workflow.js', 'server/photo-media.js', 'app/css/editorial.css'
  ]) : requiredRuntime;
  for (const filename of expected) {
    if (!names.has(filename) || !files.has(filename)) throw new Error('Deployment package missing runtime file: ' + filename);
  }
  const visited = new Set();
  function checkLocalRequires(filename) {
    if (visited.has(filename)) return;
    visited.add(filename);
    if (!names.has(filename) || !files.has(filename)) throw new Error('Deployment package missing local dependency: ' + filename);
    if (!filename.endsWith('.js')) return;
    const source = fresh ? fs.readFileSync(path.join(ROOT, filename), 'utf8') : files.get(filename).toString('utf8');
    const re = /\brequire\(\s*['"](\.[^'"]+)['"]\s*\)/g;
    let match;
    while ((match = re.exec(source))) {
      const base = path.posix.join(path.posix.dirname(filename), match[1]);
      const dependency = [base, base + '.js', base + '/index.js'].find(candidate => {
        if (!fresh) return files.has(candidate);
        const local = path.join(ROOT, candidate);
        return fs.existsSync(local) && fs.statSync(local).isFile();
      });
      if (!dependency) throw new Error('Unresolved local dependency in ' + filename + ': ' + match[1]);
      checkLocalRequires(dependency);
    }
  }
  checkLocalRequires('server/platform-api.js');
  console.log((fresh ? 'Fresh' : 'Frozen') + ' runtime completeness: PASS (' + visited.size + ' local modules)');
}

// 已发布产物是冻结的：只校验它与自身清单一致，不再要求等于当前源码。
// 源码在发布后继续演进是正常的；源码到产物的同步由下面的流水线构建验证。
function sha256(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}
const zipFile = path.join(DORJEA_DIR, manifest.theme.zip);
if (!fs.existsSync(zipFile)) throw new Error('Released theme ZIP missing: ' + manifest.theme.zip);
if (sha256(zipFile) !== manifest.theme.zipSha256) throw new Error('Released theme ZIP does not match manifest hash: ' + manifest.theme.zip);
if (sha256(archiveFile) !== manifest.deployment.archiveSha256) throw new Error('Released deployment archive does not match manifest hash: ' + manifest.deployment.archive);
checkRuntime(manifest.deployment, archiveFile, false);
console.log('Released package integrity: PASS (' + manifest.theme.zip + ', ' + manifest.deployment.archive + ')');

const validation = spawnSync(process.execPath, [validator], { encoding: 'utf8' });
if (validation.stdout) process.stdout.write(validation.stdout);
if (validation.stderr) process.stderr.write(validation.stderr);
if (validation.status !== 0) {
  console.error('Theme package validation FAILED: ' + path.basename(validator));
  process.exit(1);
}

function runVerifier(cwd, args) {
  return spawnSync(process.execPath, [path.join(cwd, 'tools', 'verify-dorjea-package.js')].concat(args || []), { cwd, encoding: 'utf8' });
}
function expectVerifier(cwd, args, label) {
  const result = runVerifier(cwd, args);
  if (result.stdout) process.stdout.write(result.stdout);
  if (result.stderr) process.stderr.write(result.stderr);
  if (result.status !== 0) {
    console.error('Theme package validation FAILED: ' + label);
    process.exit(1);
  }
  return result;
}

// 在临时目录用当前源码完整走一遍“打包 → 校验 → 解包运行 → 篡改拒绝”，
// 这样既验证流水线，又不改写已发布的 1.5.0 冻结产物。
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'guixin-package-pipeline-'));
try {
  fs.mkdirSync(path.join(scratch, 'shopify-dorjea'));
  fs.cpSync(path.join(ROOT, 'dorjea-theme'), path.join(scratch, 'dorjea-theme'), { recursive: true });
  fs.cpSync(path.join(ROOT, 'tools'), path.join(scratch, 'tools'), { recursive: true });
  fs.cpSync(path.join(ROOT, 'agents'), path.join(scratch, 'agents'), { recursive: true });
  const sourceFilter = source => {
    const name = path.basename(source);
    return name !== '.env' && name !== 'data' && !name.startsWith('.test-') && !name.startsWith('.final-verify-') && !name.startsWith('.verify-') && !/^test-.*\.js$/.test(name) && !/\.log$/.test(name) && !/\.bak$/.test(name);
  };
  fs.cpSync(path.join(ROOT, 'server'), path.join(scratch, 'server'), { recursive: true, filter: sourceFilter });
  fs.cpSync(path.join(ROOT, 'app'), path.join(scratch, 'app'), { recursive: true });
  fs.mkdirSync(path.join(scratch, 'docs'));
  fs.copyFileSync(path.join(ROOT, 'docs', 'shopify-taxonomy-subset.json'), path.join(scratch, 'docs', 'shopify-taxonomy-subset.json'));

  expectVerifier(scratch, ['--build'], 'verify-dorjea-package.js --build');
  expectVerifier(scratch, [], 'verify-dorjea-package.js');
  const built = JSON.parse(fs.readFileSync(path.join(scratch, 'shopify-dorjea', 'dorjea-editorial.manifest.json'), 'utf8'));
  checkRuntime(built.deployment, path.join(scratch, 'shopify-dorjea', built.deployment.archive), true);
  console.log('Fresh package build: PASS (' + built.theme.zip + ', ' + built.deployment.archive + ')');

  const extracted = path.join(scratch, 'extracted');
  fs.mkdirSync(extracted);
  const unpacked = spawnSync('tar', ['-xzf', path.join('shopify-dorjea', built.deployment.archive), '-C', 'extracted'], { cwd: scratch, encoding: 'utf8' });
  if (unpacked.status !== 0) throw new Error('Deployment archive extraction failed: ' + (unpacked.stderr || unpacked.error || ''));
  const smoke = spawnSync(process.execPath, ['-e', "const api = require('./server/platform-api'); const hook = require('./server/shopify-webhook'); if (!api.server || typeof hook.handle !== 'function') process.exit(1); const c = require('./server/copy-engine').fillCategory({ title: 'Juniper incense sticks' }); if (!c.category) process.exit(1);"], {
    cwd: extracted,
    encoding: 'utf8',
    env: Object.assign({}, process.env, { OPC_DATA_DIR: path.join(scratch, 'runtime-data'), DATA_DIR: path.join(scratch, 'runtime-data') })
  });
  if (smoke.status !== 0) throw new Error('Extracted deployment runtime smoke failed: ' + (smoke.stderr || smoke.stdout || smoke.error || ''));
  console.log('Extracted deployment runtime smoke: PASS');

  fs.appendFileSync(path.join(scratch, 'dorjea-theme', 'assets', 'base.css'), '\n/* tampered */\n');
  const tampered = runVerifier(scratch);
  if (tampered.status === 0 || !/Package consistency FAILED|FAIL /.test(tampered.stdout + tampered.stderr)) {
    throw new Error('Tampered package was not rejected');
  }
  console.log('Package tamper rejection: PASS');
} finally {
  fs.rmSync(scratch, { recursive: true, force: true });
}

console.log('Theme package validation: PASS');
