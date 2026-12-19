'use strict';

require('./test-isolate');
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, spawnSync } = require('child_process');
const store = require('./store');

let pass = 0;
function ok(condition, message) {
  assert.ok(condition, message);
  pass++;
  console.log('PASS ' + message);
}
function isolated(run) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'guixin-store-g3-'));
  const env = Object.assign({}, process.env, { OPC_DATA_DIR: dir });
  try {
    const result = spawnSync(process.execPath, ['-e', run], { env, encoding: 'utf8', timeout: 15000 });
    assert.strictEqual(result.status, 0, result.stderr || result.stdout);
    return JSON.parse(result.stdout.trim().split('\n').pop());
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
function waitForReady(child) {
  return new Promise((resolve, reject) => {
    let output = '';
    const timer = setTimeout(() => reject(new Error('lock child readiness timeout')), 10000);
    child.stdout.on('data', chunk => {
      output += chunk.toString();
      if (output.includes('READY\n')) { clearTimeout(timer); resolve(); }
    });
    child.once('error', reject);
    child.once('exit', code => reject(new Error('lock child exited early: ' + code)));
  });
}
function stopChild(child) {
  return new Promise(resolve => {
    if (child.exitCode !== null) return resolve();
    child.once('exit', resolve);
    child.kill();
  });
}

async function main() {
  const target = path.join(store.DATA_DIR, 'atomic.json');
  fs.writeFileSync(target, JSON.stringify({ value: 'old' }));
  store.save('atomic.json', { value: 'new' });
  ok(JSON.parse(fs.readFileSync(target, 'utf8')).value === 'new', '原子替换后主文件是新内容');
  ok(JSON.parse(fs.readFileSync(target + '.bak', 'utf8')).value === 'old', '上一版备份内容可解析');

  if (process.platform === 'win32') {
    const realNative = isolated(`
      const fs = require('fs');
      const path = require('path');
      const target = path.join(process.env.OPC_DATA_DIR, 'atomic.json');
      fs.writeFileSync(target, 'OLD');
      fs.renameSync = () => { const e = new Error('forced native fallback'); e.code = 'EPERM'; throw e; };
      const store = require(${JSON.stringify(path.join(__dirname, 'store.js'))});
      let error = null;
      try { store.atomicWriteFile(target, 'NEW'); } catch (e) { error = e.message; }
      process.stdout.write(JSON.stringify({ error, content: fs.readFileSync(target, 'utf8'), temps: fs.readdirSync(process.env.OPC_DATA_DIR).filter(x => x.includes('.tmp-')) }));
    `);
    ok(realNative.error === null && realNative.content === 'NEW' && realNative.temps.length === 0,
      '真实 Windows PowerShell Move-Item 原子替换通过');
    ok(fs.readFileSync(path.join(__dirname, 'store.js'), 'utf8').indexOf('Add-Type -TypeDefinition') < 0,
      '原子替换回退不再依赖 Add-Type 现场编译');
  }

  const backupFailure = isolated(`
    const fs = require('fs');
    const path = require('path');
    const originalRename = fs.renameSync;
    const cp = require('child_process');
    const target = path.join(process.env.OPC_DATA_DIR, 'atomic.json');
    fs.writeFileSync(target, JSON.stringify({ value: 'old' }));
    fs.renameSync = (from, to) => { if (to === target + '.bak') { const e = new Error('backup denied'); e.code = 'EACCES'; throw e; } return originalRename(from, to); };
    cp.spawnSync = () => ({ status: 1, stdout: '', stderr: 'backup denied' });
    Object.defineProperty(process, 'platform', { value: 'win32' });
    const store = require(${JSON.stringify(path.join(__dirname, 'store.js'))});
    let error = null;
    try { store.save('atomic.json', { value: 'new' }); } catch (e) { error = e.code; }
    process.stdout.write(JSON.stringify({ error, content: fs.readFileSync(target, 'utf8') }));
  `);
  console.log('Backup failure evidence ' + JSON.stringify(backupFailure));
  ok(backupFailure.error === 'BACKUP_FAILED' && JSON.parse(backupFailure.content).value === 'old',
    '上一版备份失败时拒绝覆盖主文件');

  const backupAtomic = isolated(`
    const fs = require('fs');
    const path = require('path');
    const cp = require('child_process');
    const originalRename = fs.renameSync;
    const originalSpawn = cp.spawnSync;
    const target = path.join(process.env.OPC_DATA_DIR, 'atomic.json');
    fs.writeFileSync(target, JSON.stringify({ value: 'old' }));
    let nativeCalls = 0, nativeDone = false;
    fs.renameSync = (from, to) => {
      if (to === target + '.bak' && !nativeDone) { const e = new Error('backup rename blocked'); e.code = 'EPERM'; throw e; }
      return originalRename(from, to);
    };
    cp.spawnSync = () => {
      nativeCalls++;
      const temp = fs.readdirSync(process.env.OPC_DATA_DIR).find(x => x.startsWith('.atomic.json.bak.tmp-'));
      originalRename(path.join(process.env.OPC_DATA_DIR, temp), target + '.bak');
      nativeDone = true;
      return { status: 0, stdout: '', stderr: '' };
    };
    Object.defineProperty(process, 'platform', { value: 'win32' });
    const store = require(${JSON.stringify(path.join(__dirname, 'store.js'))});
    store.save('atomic.json', { value: 'new' });
    process.stdout.write(JSON.stringify({ nativeCalls, nativeDone, backup: fs.readFileSync(target + '.bak', 'utf8'), content: fs.readFileSync(target, 'utf8') }));
  `);
  ok(backupAtomic.nativeCalls === 1 && backupAtomic.nativeDone && JSON.parse(backupAtomic.backup).value === 'old' && JSON.parse(backupAtomic.content).value === 'new',
    '备份自身也走原子替换且保留完整旧内容');

  const replaced = isolated(`
    const fs = require('fs');
    const path = require('path');
    const cp = require('child_process');
    const originalRename = fs.renameSync;
    const originalUnlink = fs.unlinkSync;
    const originalSpawn = cp.spawnSync;
    const target = path.join(process.env.OPC_DATA_DIR, 'atomic.json');
    fs.writeFileSync(target, 'OLD');
    let renames = 0, targetUnlinks = 0, nativeCalls = 0, nativeDone = false;
    fs.renameSync = (from, to) => {
      renames++;
      if (!nativeDone) { const e = new Error('simulated Windows rename failure'); e.code = renames % 2 ? 'EPERM' : 'EACCES'; throw e; }
      return originalRename(from, to);
    };
    fs.unlinkSync = file => { if (file === target) targetUnlinks++; return originalUnlink(file); };
    cp.spawnSync = () => {
      nativeCalls++;
      const temp = fs.readdirSync(process.env.OPC_DATA_DIR).find(x => x.startsWith('.atomic.json.tmp-'));
      originalRename(path.join(process.env.OPC_DATA_DIR, temp), target);
      nativeDone = true;
      return { status: 0, stdout: '', stderr: '' };
    };
    Object.defineProperty(process, 'platform', { value: 'win32' });
    const store = require(${JSON.stringify(path.join(__dirname, 'store.js'))});
    let error = null;
    try { store.atomicWriteFile(target, 'NEW'); } catch (e) { error = e.code; }
    const targetExists = fs.existsSync(target);
    const content = targetExists ? fs.readFileSync(target, 'utf8') : null;
    const temps = fs.readdirSync(process.env.OPC_DATA_DIR).filter(x => x.startsWith('.atomic.json.tmp-'));
    process.stdout.write(JSON.stringify({ error, targetExists, content, temps, targetUnlinks, nativeCalls, nativeDone, renames }));
  `);
  console.log('Atomic failure evidence ' + JSON.stringify(replaced));
  ok(replaced.targetExists && replaced.targetUnlinks === 0, 'Windows rename 失败时不删除旧目标');
  ok(replaced.nativeCalls === 1 && replaced.nativeDone && replaced.renames >= 1, 'Windows rename 失败时使用原生 Move-Item 兜底');
  ok(replaced.error === null && replaced.content === 'NEW' && replaced.temps.length === 0, '原生替换成功后内容完整且无临时文件');

  const nativeFailed = isolated(`
    const fs = require('fs');
    const path = require('path');
    const cp = require('child_process');
    const originalRename = fs.renameSync;
    const target = path.join(process.env.OPC_DATA_DIR, 'atomic.json');
    fs.writeFileSync(target, 'OLD');
    fs.renameSync = () => { const e = new Error('blocked'); e.code = 'EPERM'; throw e; };
    cp.spawnSync = () => ({ status: 1, stdout: '', stderr: 'native denied' });
    Object.defineProperty(process, 'platform', { value: 'win32' });
    const store = require(${JSON.stringify(path.join(__dirname, 'store.js'))});
    let error = null;
    try { store.atomicWriteFile(target, 'NEW'); } catch (e) { error = e.code; }
    process.stdout.write(JSON.stringify({ error, content: fs.readFileSync(target, 'utf8'), temps: fs.readdirSync(process.env.OPC_DATA_DIR).filter(x => x.includes('.tmp-')) }));
  `);
  ok(nativeFailed.error === 'ATOMIC_REPLACE_FAILED' && nativeFailed.content === 'OLD' && nativeFailed.temps.length === 0,
    '原生替换也失败时保留旧文件并清理临时文件');

  store.save('recovery.json', { value: 1 });
  store.save('recovery.json', { value: 2 });
  fs.writeFileSync(path.join(store.DATA_DIR, 'recovery.json'), '{broken');
  const recovered = store.load('recovery.json', { value: 0 });
  ok(recovered.value === 1, '主文件损坏时从上一版备份恢复');
  ok(store.integrity().historicalCorruptions.length >= 1, '恢复事件跨重启写入完整性记录');

  store.save('empty.json', { value: 7 });
  store.save('empty.json', { value: 8 });
  fs.writeFileSync(path.join(store.DATA_DIR, 'empty.json'), '');
  ok(store.load('empty.json', { value: 0 }).value === 7, '零字节中断文件从备份恢复而不是静默清空');

  const stale = path.join(store.DATA_DIR, '.interrupted.json.tmp-99999999-0');
  const live = path.join(store.DATA_DIR, '.interrupted.json.tmp-' + process.pid + '-0');
  fs.writeFileSync(stale, 'partial');
  fs.writeFileSync(live, 'active');
  store.ensure();
  ok(!fs.existsSync(stale) && fs.existsSync(live), '启动清理死亡进程临时文件且不碰活跃进程写入');
  fs.unlinkSync(live);

  const lock = store.acquireLock('g3');
  const staleLock = path.join(lock.file);
  fs.writeFileSync(staleLock, JSON.stringify({ pid: 99999999, token: 'stale-token' }));
  const replacement = store.acquireLock('g3');
  lock.release();
  ok(fs.existsSync(staleLock), '旧锁释放不能误删新进程接管的锁');
  replacement.release();

  const child = spawn(process.execPath, ['-e', `
    const store = require(${JSON.stringify(path.join(__dirname, 'store.js'))});
    store.acquireLock('g3-child');
    process.stdout.write('READY\\n');
    setInterval(() => {}, 1000);
  `], { env: Object.assign({}, process.env, { OPC_DATA_DIR: store.DATA_DIR }), stdio: ['ignore', 'pipe', 'pipe'] });
  await waitForReady(child);
  let locked = null;
  try { store.acquireLock('g3-child'); } catch (e) { locked = e.code; }
  ok(locked === 'INSTANCE_LOCKED', '存活进程持有锁时第二个进程被拒绝');
  await stopChild(child);
  const afterChild = store.acquireLock('g3-child');
  afterChild.release();
  ok(true, '持有锁进程退出后可重新取得锁');

  // 锁文件刚创建但内容尚未写完时，新鲜期内不能被误判为陈旧锁抢走
  const partialLock = path.join(store.DATA_DIR, '.file-partial.json.lock');
  fs.writeFileSync(partialLock, '');
  let partialTimeout = null;
  try { store.withFileLock('partial.json', () => {}, { lockTimeoutMs: 250 }); } catch (e) { partialTimeout = e.code; }
  ok(partialTimeout === 'STORE_FILE_LOCK_TIMEOUT' && fs.existsSync(partialLock), '新鲜的空/半写入锁文件不会被误判为陈旧锁');
  const oldLockTime = new Date(Date.now() - 5000);
  fs.utimesSync(partialLock, oldLockTime, oldLockTime);
  store.withFileLock('partial.json', () => {});
  ok(!fs.existsSync(partialLock), '长期未写入的陈旧锁文件可被清理并继续');

  // 文件级跨进程锁：两个独立进程同时做读改写，不丢更新
  store.save('concurrent.json', { count: 0 });
  const workerCode = `
    const path = require('path');
    const store = require(${JSON.stringify(path.join(__dirname, 'store.js'))});
    for (let i = 0; i < 25; i++) store.update('concurrent.json', { count: 0 }, d => { d.count = (Number(d.count) || 0) + 1; return d; });
  `;
  function runWorker() {
    return new Promise((resolve, reject) => {
      const p = spawn(process.execPath, ['-e', workerCode], { env: Object.assign({}, process.env, { OPC_DATA_DIR: store.DATA_DIR }), stdio: ['ignore', 'pipe', 'pipe'] });
      let err = '';
      p.stderr.on('data', c => { err += c.toString(); });
      p.on('close', code => code === 0 ? resolve() : reject(new Error('worker exit ' + code + ': ' + err.slice(0, 300))));
      p.on('error', reject);
    });
  }
  await Promise.all([runWorker(), runWorker()]);
  ok(JSON.parse(fs.readFileSync(path.join(store.DATA_DIR, 'concurrent.json'), 'utf8')).count === 50,
    '两个进程并发 25 次读改写，文件级锁保证 50 次不丢失');

  const staleFileLock = path.join(store.DATA_DIR, '.file-concurrent.json.lock');
  fs.writeFileSync(staleFileLock, JSON.stringify({ pid: 99999999, token: 'dead', at: Date.now() }));
  store.update('concurrent.json', { count: 0 }, d => { d.count = 51; return d; });
  ok(!fs.existsSync(staleFileLock) && JSON.parse(fs.readFileSync(path.join(store.DATA_DIR, 'concurrent.json'), 'utf8')).count === 51,
    '死亡进程遗留的文件锁可自动清理并完成更新');

  console.log('Store infrastructure G3: PASS ' + pass);
}
main().catch(error => { console.error(error.stack); process.exit(1); });
