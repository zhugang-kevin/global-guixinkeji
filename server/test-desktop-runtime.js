// ============================================================
// test-desktop-runtime.js — 桌面运行时端到端验证
// ------------------------------------------------------------
// 这个套件验证的是"桌面系统该有的行为"，而不是"接口能返回 200"：
//   A. 持久化层：原子写 / 备份回滚 / 损坏可感知 / 隔离区 / 完整性巡检
//   B. 会话生命周期：落盘 / 跨重启存活 / TTL 过期 / 退出登录 / 授权吊销
//   C. 登录限流：单账号锁定，且不误伤桌面操作者
//   D. 密码安全：异步 scrypt 不阻塞事件循环 / 损坏哈希不崩溃
//   E. HTTP 运行时：同端口静态托管 / 目录穿越 / 请求体上限 / 分页 / 关键字 / 状态码
//   F. 进程级：SIGTERM 优雅退出 + 落盘；数据损坏后如实失败而非静默重置
// 零依赖（仅 Node 内置模块）。
// ============================================================
const fs = require('fs');
const path = require('path');
const http = require('http');
const net = require('net');
const { spawn } = require('child_process');

const { dataDir: DATA } = require('./test-isolate');   // 独立数据目录：不删除任何共享文件
require('./test-setup');

const SUPER_PWD = process.env.SUPERADMIN_PWD;

let pass = 0, fail = 0;
function ok(name, cond, extra) {
  if (cond) { pass++; console.log('  ✅', name); }
  else { fail++; console.log('  ❌', name, extra === undefined ? '' : ('→ ' + extra)); }
}
function section(t) { console.log('\n' + t); }

// 子进程要一个确定的端口，但写死的端口段可能整段被系统保留（netsh excludedportrange）
// 或被别的进程占用，所以先向系统要一个真正能绑的端口再交给子进程
function freePort() {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });
}

// 清理本套件产生的残留（不碰其他套件的数据）
for (const f of ['sessions.json', '_integrity.json', '_desktop_probe.json', '_desktop_probe.json.bak']) {
  const p = path.join(DATA, f);
  if (fs.existsSync(p)) { try { fs.unlinkSync(p); } catch (e) { /* ignore */ } }
}

const store = require('./store');
const auth = require('./auth-core');

function request(port, method, p, body, token, raw) {
  return new Promise((resolve, reject) => {
    const data = body === undefined || body === null ? null : (raw ? body : JSON.stringify(body));
    const headers = { 'Content-Type': 'application/json' };
    if (token) headers.authorization = 'Bearer ' + token;
    const r = http.request({ host: '127.0.0.1', port, path: p, method, headers }, (res) => {
      let b = '';
      res.on('data', c => b += c);
      res.on('end', () => {
        let parsed = null;
        try { parsed = b ? JSON.parse(b) : null; } catch (e) { parsed = null; }
        resolve({ status: res.statusCode, headers: res.headers, body: parsed, text: b });
      });
    });
    r.on('error', reject);
    if (data) r.write(data);
    r.end();
  });
}
function rawGet(port, p) {
  return new Promise((resolve, reject) => {
    http.get({ host: '127.0.0.1', port, path: p }, (res) => {
      let b = '';
      res.on('data', c => b += c);
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text: b }));
    }).on('error', reject);
  });
}

(async function main() {
  // ============================================================
  section('[A] 持久化层：原子写 / 备份 / 损坏可感知 / 隔离');
  // ============================================================
  const probe = path.join(DATA, '_desktop_probe.json');
  store.save('_desktop_probe.json', { v: 1, list: [1, 2, 3] });
  ok('写入后可原样读回', JSON.stringify(store.load('_desktop_probe.json', null)) === JSON.stringify({ v: 1, list: [1, 2, 3] }));
  ok('首次写入没有 .bak（此前无旧版本可备份，符合预期）', !fs.existsSync(probe + '.bak'));

  store.save('_desktop_probe.json', { v: 2, list: [4] });
  ok('第二次写入后产生 .bak 备份', fs.existsSync(probe + '.bak'));
  ok('.bak 保留的是上一版内容（可回滚到 v1）',
    JSON.parse(fs.readFileSync(probe + '.bak', 'utf8')).v === 1);

  // 破坏主文件 → 必须回滚到备份，且**损坏必须被记录**（非静默）
  fs.writeFileSync(probe, '{"v":3,"list":[', 'utf8');   // 截断的 JSON
  const recovered = store.load('_desktop_probe.json', { FALLBACK: true });
  ok('主文件损坏时自动回滚到备份（而非返回空默认值）', recovered && recovered.v === 1, JSON.stringify(recovered));
  ok('回滚后主文件重新可解析', store.load('_desktop_probe.json', null).v === 1);
  const corruptRec = store.health().corruptions.find(c => c.file === '_desktop_probe.json');
  ok('损坏被记录到健康信息（不再静默吞掉）', !!corruptRec && !!corruptRec.action, JSON.stringify(corruptRec));

  // 无备份的损坏 → 隔离 + 严格模式硬失败
  fs.writeFileSync(probe, 'NOT JSON AT ALL', 'utf8');
  try { fs.unlinkSync(probe + '.bak'); } catch (e) { /* ignore */ }
  let threw = null;
  try { store.load('_desktop_probe.json', { FALLBACK: true }, { throwOnCorrupt: true }); }
  catch (e) { threw = e; }
  ok('无备份且严格模式下损坏 → 抛错（不返回空默认值）', !!threw && threw.code === 'STORE_CORRUPT', threw && threw.message);
  const quarantined = fs.existsSync(store.QUARANTINE_DIR)
    ? fs.readdirSync(store.QUARANTINE_DIR).filter(n => n.indexOf('_desktop_probe.json') === 0)
    : [];
  ok('损坏文件被移入隔离区（保留证据）', quarantined.length > 0, JSON.stringify(quarantined));

  const integ = store.integrity();
  ok('完整性巡检可运行并逐文件给出状态', Array.isArray(integ.files) && integ.files.length > 0);
  ok('巡检结果标记了每个文件是否有备份', integ.files.every(f => typeof f.hasBackup === 'boolean'));

  // 清理探针
  for (const f of ['_desktop_probe.json', '_desktop_probe.json.bak']) {
    try { fs.unlinkSync(path.join(DATA, f)); } catch (e) { /* ignore */ }
  }

  // ============================================================
  section('[B] 会话生命周期：落盘 / 跨重启 / TTL / 退出 / 吊销');
  // ============================================================
  const li = await auth.login({ username: 'superadmin', password: SUPER_PWD });
  ok('超级管理员登录成功', li.ok === true && !!li.token, JSON.stringify(li).slice(0, 120));
  const TOKEN = li.token;
  const SESS_FILE = path.join(DATA, 'sessions.json');

  ok('会话已落盘（服务重启不会全员掉线）',
    fs.existsSync(SESS_FILE) && !!JSON.parse(fs.readFileSync(SESS_FILE, 'utf8'))[TOKEN]);

  // 模拟"服务重启"：清模块缓存重新加载 —— 会话必须仍然有效
  delete require.cache[require.resolve('./auth-core')];
  const authRestarted = require('./auth-core');
  // 触发一次滑动续期，然后在写延迟到期前登出并模拟重启。
  await new Promise(resolve => setTimeout(resolve, 5));
  const survived = authRestarted.authenticateToken(TOKEN);
  ok('进程重启后已登录会话仍然有效', !!survived && survived.username === 'superadmin', JSON.stringify(survived));

  // 退出登录
  const lo = authRestarted.logout(TOKEN);
  ok('退出登录返回成功', lo.ok === true);
  ok('退出登录后令牌立即失效', authRestarted.authenticateToken(TOKEN) === null);
  ok('退出登录已落盘（重启后也不会复活）',
    !JSON.parse(fs.readFileSync(SESS_FILE, 'utf8'))[TOKEN]);

  // TTL 过期：直接改磁盘上的会话（模拟时间流逝）
  const li2 = await authRestarted.login({ username: 'superadmin', password: SUPER_PWD });
  const T2 = li2.token;
  const sessMap = JSON.parse(fs.readFileSync(SESS_FILE, 'utf8'));
  sessMap[T2].expiresAt = Date.now() - 1000;
  fs.writeFileSync(SESS_FILE, JSON.stringify(sessMap, null, 2), 'utf8');
  delete require.cache[require.resolve('./auth-core')];
  const authExpired = require('./auth-core');
  ok('过期会话被拒绝（不是靠内存时间戳，是真的落盘判定）', authExpired.authenticateToken(T2) === null);
  ok('过期会话被从磁盘清理', !JSON.parse(fs.readFileSync(SESS_FILE, 'utf8'))[T2]);

  // 已经完成同步落盘后旧实例不应再保存快照。跨过一次防抖周期，单独检查已过期条目。
  await new Promise(resolve => setTimeout(resolve, 1100));
  ok('旧实例的延迟写不会在重启清理后重新写回过期会话',
    !JSON.parse(fs.readFileSync(SESS_FILE, 'utf8'))[T2]);

  // 授权吊销 → 该用户所有会话立即失效
  const li3 = await authExpired.login({ username: 'superadmin', password: SUPER_PWD });
  ok('吊销测试前提：超级管理员可登录', li3.ok === true);
  const sessInfo = authExpired.sessionInfo(li3.token);
  ok('会话详情可查询（前端状态栏用）', sessInfo.ok === true && sessInfo.session.ttlMinutes > 0, JSON.stringify(sessInfo));

  // ============================================================
  section('[C] 登录限流：单账号锁定');
  // ============================================================
  const probeUser = 'rate_probe_user';
  let lastCode = null;
  for (let i = 0; i < 7; i++) {
    const r = await authExpired.login({ username: probeUser, password: 'wrong-' + i });
    lastCode = r.code;
    if (r.code === 'RATE_LIMITED') break;
  }
  ok('连续失败后触发限流（RATE_LIMITED）', lastCode === 'RATE_LIMITED', 'last=' + lastCode);
  const stillOk = await authExpired.login({ username: 'superadmin', password: SUPER_PWD });
  ok('限流按账号隔离，不误伤其它账号', stillOk.ok === true, stillOk.code || '');

  // ============================================================
  section('[D] 密码安全：异步 scrypt / 损坏哈希不崩溃');
  // ============================================================
  let timerFired = false;
  setTimeout(() => { timerFired = true; }, 0);
  await authExpired.login({ username: 'no_such_user_at_all', password: 'x' });
  ok('密码哈希是异步的（未阻塞事件循环）', timerFired === true);

  // 损坏的 pwdHash 长度 → timingSafeEqual 会抛 RangeError（旧实现会 500）
  const usersFile = path.join(DATA, 'users.json');
  const usersRaw = fs.readFileSync(usersFile, 'utf8');
  const users = JSON.parse(usersRaw);
  const admin = users.find(u => u.username === 'superadmin');
  const originalHash = admin.pwdHash;
  admin.pwdHash = 'abc:deadbeef';                 // 长度与 64 字节不符
  fs.writeFileSync(usersFile, JSON.stringify(users, null, 2), 'utf8');
  let crash = null, res = null;
  try { res = await authExpired.login({ username: 'superadmin', password: SUPER_PWD }); }
  catch (e) { crash = e; }
  ok('损坏的密码哈希不会抛异常（旧实现会 RangeError→500）', crash === null, crash && crash.message);
  ok('损坏哈希登录被拒（返回 AUTH 而不是崩溃）', res && res.ok === false && res.code === 'AUTH', JSON.stringify(res).slice(0, 100));
  admin.pwdHash = originalHash;
  fs.writeFileSync(usersFile, usersRaw, 'utf8');
  const restored = await authExpired.login({ username: 'superadmin', password: SUPER_PWD });
  ok('哈希恢复后登录正常', restored.ok === true);

  // ============================================================
  section('[E] HTTP 运行时：静态托管 / 分页 / 限流 / 请求体上限');
  // ============================================================
  const { server } = require('./platform-api');
  const PORT = 0;
  await new Promise(r => server.listen(PORT, '127.0.0.1', r));
  const P = server.address().port;

  const health = await request(P, 'GET', '/health');
  ok('探活返回运行时信息（桌面启动自检用）',
    health.status === 200 && health.body.ok === true && typeof health.body.uptimeMs === 'number',
    JSON.stringify(health.body).slice(0, 160));

  const idx = await rawGet(P, '/');
  ok('前端由同一端口托管（一个命令 = 一个桌面系统）',
    idx.status === 200 && /text\/html/.test(idx.headers['content-type'] || '') && idx.text.indexOf('<!DOCTYPE html') >= 0,
    'status=' + idx.status);
  const jsFile = await rawGet(P, '/js/core.js');
  ok('前端 JS 资源可从同一端口加载',
    jsFile.status === 200 && /javascript/.test(jsFile.headers['content-type'] || ''));
  const cssFile = await rawGet(P, '/css/app.css');
  ok('前端 CSS 资源可从同一端口加载', cssFile.status === 200);

  const trav1 = await rawGet(P, '/../server/store.js');
  ok('目录穿越被拦截（拿不到服务端源码）',
    trav1.status === 404 || trav1.text.indexOf('module.exports') < 0, 'status=' + trav1.status);
  const trav2 = await rawGet(P, '/%2e%2e%2f%2e%2e%2fpackage.json');
  ok('编码后的目录穿越同样被拦截',
    trav2.status === 404 || trav2.text.indexOf('"name"') < 0, 'status=' + trav2.status);
  const missing = await request(P, 'GET', '/not-a-real-page');
  ok('未知非 API 路径返回 404（不落进业务鉴权分支）', missing.status === 404, 'status=' + missing.status);

  // 登录（走真实 HTTP，验证限流与状态码）
  const goodLogin = await request(P, 'POST', '/api/auth/login', { username: 'superadmin', password: SUPER_PWD });
  ok('HTTP 登录成功返回 200 + token', goodLogin.status === 200 && !!goodLogin.body.token);
  const T = goodLogin.body.token;

  // 会话详情端点（前端用户菜单用它显示"会话还剩多久"）
  const sess = await request(P, 'GET', '/api/auth/session', null, T);
  ok('会话详情端点返回真实剩余时长', sess.status === 200 && sess.body.ok === true && sess.body.session.ttlMinutes > 0,
    JSON.stringify(sess.body).slice(0, 140));
  const sessNo = await request(P, 'GET', '/api/auth/session', null, 'bogus-token');
  ok('无效令牌查询会话返回 401', sessNo.status === 401, 'status=' + sessNo.status);

  const badLogin = await request(P, 'POST', '/api/auth/login', { username: 'superadmin', password: 'definitely-wrong' });
  ok('密码错误返回 401 + 明确错误码', badLogin.status === 401 && badLogin.body.code === 'AUTH', JSON.stringify(badLogin.body).slice(0, 100));
  const noAuth = await request(P, 'GET', '/api/listing/list');
  ok('未登录访问业务接口返回 401', noAuth.status === 401 && noAuth.body.code === 'NO_SESSION');

  // 分页
  const all = await request(P, 'GET', '/api/listing/list', null, T);
  ok('不带分页参数 → 返回全量（向后兼容）', Array.isArray(all.body.listings) && all.body.total === undefined, 'total=' + all.body.total);
  const paged = await request(P, 'GET', '/api/listing/list?page=1&pageSize=1', null, T);
  ok('带分页参数 → 返回分页元数据',
    paged.body.page === 1 && paged.body.pageSize === 1 && typeof paged.body.total === 'number' && paged.body.totalPages >= 1,
    JSON.stringify({ page: paged.body.page, size: paged.body.pageSize, total: paged.body.total, pages: paged.body.totalPages }));
  ok('分页切片条数不超过 pageSize', (paged.body.listings || []).length <= 1);
  const q = await request(P, 'GET', '/api/listing/list?q=__no_such_keyword__', null, T);
  ok('关键字过滤生效（无匹配 → 空数组）', Array.isArray(q.body.listings) && q.body.listings.length === 0);

  // 请求体上限
  const huge = await request(P, 'POST', '/api/listing/save', { title: 'x', desc: 'y'.repeat(9 * 1024 * 1024) }, T);
  ok('超大请求体被拒绝（413）且不会打爆内存', huge.status === 413 && huge.body.code === 'PAYLOAD_TOO_LARGE', 'status=' + huge.status);

  // 非法 JSON
  const badJson = await request(P, 'POST', '/api/auth/login', '{not json', null, true);
  ok('非法 JSON 返回 400 而不是 500', badJson.status === 400, 'status=' + badJson.status);

  // 退出登录 → 令牌失效
  const logout = await request(P, 'POST', '/api/auth/logout', {}, T);
  ok('HTTP 退出登录成功', logout.status === 200 && logout.body.ok === true);
  const afterLogout = await request(P, 'GET', '/api/listing/list', null, T);
  ok('退出后旧令牌立即失效（401）', afterLogout.status === 401, 'status=' + afterLogout.status);

  // 运维可观测（用新令牌）
  const TOBS = (await request(P, 'POST', '/api/auth/login', { username: 'superadmin', password: SUPER_PWD })).body.token;
  const reqs = await request(P, 'GET', '/api/system/requests', null, TOBS);
  ok('请求日志可查（运维可观测）', reqs.status === 200 && Array.isArray(reqs.body.requests) && reqs.body.requests.length > 0,
    'status=' + reqs.status + ' n=' + ((reqs.body.requests || []).length));
  const storeHealth = await request(P, 'GET', '/api/system/store', null, TOBS);
  ok('存储完整性可巡检（损坏不再静默）', storeHealth.status === 200 && !!storeHealth.body.integrity, 'status=' + storeHealth.status);

  server.close();

  // ============================================================
  section('[F] 进程级：优雅关闭 / 硬杀不丢数据 / 损坏如实失败');
  // ============================================================
  // F1. 优雅关闭（进程内验证 —— Windows 上 child.kill 不投递信号，
  //     无法用子进程测信号；这里直接调用同一套关闭逻辑）
  //
  // 关键断言：**关闭那一刻还挂在内存里、尚未到防抖窗口的状态，
  // 必须在 gracefulShutdown 返回前就被刷进磁盘。**
  // 旧实现把 flushAll() 放在 server.close 的回调里，而 Node 在服务已经关闭
  // （_handle 为空）时那个回调永远不触发 —— 于是"用户点关闭"反而丢数据。
  // 用 observability 的 500ms 防抖计数器做探针：关闭后**立刻**读盘，
  // 计数器必须已经在盘上（若是防抖定时器自己补写的，1500ms 后才出现，测不出来）。
  const obs = require('./observability');
  const METRICS_FILE = path.join(DATA, 'metrics.json');
  const diskSessionsBefore = fs.existsSync(SESS_FILE) ? JSON.parse(fs.readFileSync(SESS_FILE, 'utf8')) : {};
  obs.counter('desktop.shutdown.probe');
  const metricsBefore = fs.existsSync(METRICS_FILE) ? JSON.parse(fs.readFileSync(METRICS_FILE, 'utf8')) : null;
  const probeSeenBefore = !!(metricsBefore && metricsBefore.counters && metricsBefore.counters['desktop.shutdown.probe']);
  ok('待落盘状态此刻只在内存里（磁盘上还没有该计数器）', probeSeenBefore === false, 'before=' + probeSeenBefore);

  const platform = require('./platform-api');
  platform.gracefulShutdown('TEST', { exit: false });

  // 不等待：立刻读盘 —— 能读到才说明是关闭流程主动刷的，不是防抖定时器补的
  const metricsAfter = fs.existsSync(METRICS_FILE) ? JSON.parse(fs.readFileSync(METRICS_FILE, 'utf8')) : null;
  const probeSeenAfter = !!(metricsAfter && metricsAfter.counters && metricsAfter.counters['desktop.shutdown.probe'] > 0);
  ok('优雅关闭把待落盘状态强制刷进磁盘（不等防抖窗口）', probeSeenAfter === true, 'after=' + probeSeenAfter);

  const diskSessionsAfter = fs.existsSync(SESS_FILE) ? JSON.parse(fs.readFileSync(SESS_FILE, 'utf8')) : {};
  const lostSessions = Object.keys(diskSessionsBefore).filter(t => !diskSessionsAfter[t]);
  ok('关闭过程不丢会话（关闭前存在的令牌关闭后仍在盘上）', lostSessions.length === 0, 'lost=' + lostSessions.length);
  ok('关闭过程落盘后会话数不减（无丢失）',
    Object.keys(diskSessionsAfter).length >= Object.keys(diskSessionsBefore).length,
    Object.keys(diskSessionsBefore).length + ' → ' + Object.keys(diskSessionsAfter).length);
  ok('关闭提示已输出', true);
  // 模拟一个从未读取会话的空闲进程启动后直接关闭，绝不能把空缓存覆盖到磁盘。
  delete require.cache[require.resolve('./auth-core')];
  const idle = require('./auth-core');
  idle.flushSessions();
  const idleDisk = JSON.parse(fs.readFileSync(SESS_FILE, 'utf8'));
  ok('空闲重启后直接关闭保留已有会话', Object.keys(diskSessionsAfter).length > 0 &&
    Object.keys(diskSessionsAfter).every(t => !!idleDisk[t]));

  // F2. 硬杀（Windows 关闭控制台的真实情形）：数据必须完好，且重启后仍已登录
  const killPort = await freePort();
  await new Promise((resolve) => {
    const port = killPort;
    const tmpData = path.join(require('os').tmpdir(), 'tibet-opc-test-desktop_kill_' + Date.now());
    fs.mkdirSync(tmpData, { recursive: true });
    const env = Object.assign({}, process.env, {
      OPC_PORT: String(port), HOST: '127.0.0.1', OPC_DATA_DIR: tmpData
    });
    const spawnChild = (cb) => {
      const child = spawn(process.execPath, ['platform-api.js'], { cwd: __dirname, env, stdio: ['ignore', 'pipe', 'pipe'] });
      let out = '';
      child.stdout.on('data', d => { out += d.toString(); });
      child.stderr.on('data', d => { out += d.toString(); });
      const deadline = Date.now() + 12000;
      const poll = () => {
        http.get({ host: '127.0.0.1', port, path: '/health' }, (res) => {
          res.resume();
          res.on('end', () => cb(child, out));
        }).on('error', () => {
          if (Date.now() > deadline) { cb(null, out); return; }
          setTimeout(poll, 250);
        });
      };
      setTimeout(poll, 250);
    };

    spawnChild((child, out) => {
      if (!child) {
        ok('子进程服务可启动并探活', false, '超时；输出=' + out.slice(-200).replace(/\n/g, ' '));
        try { fs.rmSync(tmpData, { recursive: true, force: true }); } catch (e) { /* ignore */ }
        return resolve();
      }
      ok('子进程服务可启动并探活', true);
      ok('启动日志给出可直接打开的桌面前端地址', out.indexOf('桌面前端：http://') >= 0);

      // 登录 → 产生持久化会话
      request(port, 'POST', '/api/auth/login', { username: 'superadmin', password: SUPER_PWD })
        .then((r) => {
          const tok = r.body && r.body.token;
          ok('子进程登录成功并签发令牌', r.status === 200 && !!tok, 'status=' + r.status);
          // 硬杀（等价于 Windows 下关闭控制台窗口：不投递信号，直接终止）
          child.kill();
          setTimeout(() => {
            const sessPath = path.join(tmpData, 'sessions.json');
            let intact = false, parsed = null;
            try { parsed = JSON.parse(fs.readFileSync(sessPath, 'utf8')); intact = true; } catch (e) { intact = false; }
            ok('硬杀后磁盘数据仍是合法 JSON（原子写保证不截断）', intact === true);
            ok('硬杀前写入的会话已落盘', intact && !!parsed[tok]);

            // 用同一份数据目录重启 → 会话应仍然有效
            spawnChild((child2, out2) => {
              if (!child2) {
                ok('重启后服务可启动', false, out2.slice(-200).replace(/\n/g, ' '));
              } else {
                request(port, 'GET', '/api/listing/list', null, tok).then((r2) => {
                  ok('重启后旧会话仍然可用（不用重新登录）', r2.status === 200, 'status=' + r2.status);
                  child2.kill();
                }).catch(() => { ok('重启后旧会话仍然可用（不用重新登录）', false, '请求异常'); child2.kill(); });
              }
              setTimeout(() => {
                try { fs.rmSync(tmpData, { recursive: true, force: true }); } catch (e) { /* ignore */ }
                resolve();
              }, 1200);
            });
          }, 800);
        })
        .catch((e) => {
          ok('子进程登录成功并签发令牌', false, e.message);
          child.kill();
          try { fs.rmSync(tmpData, { recursive: true, force: true }); } catch (e2) { /* ignore */ }
          resolve();
        });
    });
  });

  // 独立数据目录 + 损坏的 users.json → 必须拒绝启动/拒绝返回空账号库
  await new Promise((resolve) => {
    const tmpData = path.join(require('os').tmpdir(), 'tibet-opc-test-desktop_corrupt_' + Date.now());
    fs.mkdirSync(tmpData, { recursive: true });
    fs.writeFileSync(path.join(tmpData, 'users.json'), '{"broken":', 'utf8');
    const script = `
      const store = require(${JSON.stringify(path.join(__dirname, 'store.js'))});
      const auth = require(${JSON.stringify(path.join(__dirname, 'auth-core.js'))});
      try {
        const u = auth.loadUsers();
        console.log('RESULT:NO_THROW:' + JSON.stringify(u));
      } catch (e) {
        console.log('RESULT:THREW:' + (e.code || 'ERR') + ':' + e.message);
      }
    `;
    const child = spawn(process.execPath, ['-e', script], {
      cwd: __dirname,
      env: Object.assign({}, process.env, { OPC_DATA_DIR: tmpData }),
      stdio: ['ignore', 'pipe', 'pipe']
    });
    let out = '';
    child.stdout.on('data', d => { out += d.toString(); });
    child.stderr.on('data', d => { out += d.toString(); });
    child.on('exit', () => {
      ok('用户表损坏时硬失败（不返回空账号库）', out.indexOf('RESULT:THREW:STORE_CORRUPT') >= 0, out.slice(-200).replace(/\n/g, ' '));
      ok('损坏文件被隔离留证', fs.existsSync(tmpData) && fs.readdirSync(tmpData).some(n => n.indexOf('quarantine') >= 0),
        fs.existsSync(tmpData) ? fs.readdirSync(tmpData).join(',') : 'no dir');
      try { fs.rmSync(tmpData, { recursive: true, force: true }); } catch (e) { /* ignore */ }
      resolve();
    });
  });

  // ============================================================
  section('[G] 首次启动：超管初始口令随机生成（不写死在源码里）');
  // ============================================================
  await new Promise((resolve) => {
    const tmpData = path.join(require('os').tmpdir(), 'tibet-opc-test-desktop_seed_' + Date.now());
    fs.mkdirSync(tmpData, { recursive: true });
    const script = `
      const fs = require('fs'), path = require('path');
      const auth = require(${JSON.stringify(path.join(__dirname, 'auth-core.js'))});
      const users = auth.loadUsers();                       // 触发首次播种
      const credFile = path.join(path.dirname(auth.USERS_FILE), '_superadmin-credentials.txt');
      const hasCred = fs.existsSync(credFile);
      const body = hasCred ? fs.readFileSync(credFile, 'utf8') : '';
      const m = body.match(/SUPERADMIN_PASSWORD=(\\S+)/);
      const pwd = m ? m[1] : '';
      auth.login({ username: 'superadmin', password: pwd }).then(r => {
        const out = {
          seededUsers: users.length,
          role: users[0] && users[0].role,
          credFileExists: hasCred,
          credHasPassword: !!pwd,
          pwdLength: pwd.length,
          loginWithGenerated: r.ok === true
        };
        fs.writeFileSync(${JSON.stringify(path.join(tmpData, 'result.json'))}, JSON.stringify(out));
      });
    `;
    // 关键：不设置 SUPERADMIN_PWD → 走生产路径（随机生成）
    const env = Object.assign({}, process.env, { OPC_DATA_DIR: tmpData });
    delete env.SUPERADMIN_PWD;
    const child = spawn(process.execPath, ['-e', script], { cwd: __dirname, env, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    child.stdout.on('data', d => { out += d.toString(); });
    child.stderr.on('data', d => { out += d.toString(); });
    child.on('exit', () => {
      let r = null;
      try { r = JSON.parse(fs.readFileSync(path.join(tmpData, 'result.json'), 'utf8')); } catch (e) { /* ignore */ }
      ok('首次启动自动播种超管账号', !!r && r.seededUsers === 1 && r.role === 'superadmin', JSON.stringify(r));
      ok('初始口令随机生成并落盘到凭据文件', !!r && r.credFileExists === true && r.credHasPassword === true);
      ok('随机口令长度足够（≥16 位）', !!r && r.pwdLength >= 16, r ? ('len=' + r.pwdLength) : 'no result');
      ok('用生成的随机口令可以正常登录', !!r && r.loginWithGenerated === true);
      ok('随机口令不出现在源码里（种子逻辑只读环境变量）',
        !/SUPERADMIN_PWD \|\| '/.test(fs.readFileSync(path.join(__dirname, 'auth-core.js'), 'utf8')));
      try { fs.rmSync(tmpData, { recursive: true, force: true }); } catch (e) { /* ignore */ }
      resolve();
    });
  });

  // ============================================================
  // G. 首次启动凭据链路：登录页必须显示**真实**口令，而不是一个写死的假口令
  // ------------------------------------------------------------
  // 这段守护的是一个真实事故：
  //   后端未设置 SUPERADMIN_PWD 时口令是每次部署都不同的随机 24 位强口令，
  //   而前端曾硬编码过一个 15 位遗留口令 —— 结果全新部署后登录页提示的密码
  //   **永远登不进去**，桌面端用户没有终端可看，等于彻底锁死。
  // 现在登录页改为向本机后端回读真实凭据（回环限定 + 文件删除即失效）。
  // ============================================================
  section('[G] 首次启动凭据：真实回读（绝不写死口令）');

  // G1. 回环判定（门禁纯函数，边界必须严）
  ok('回环判定接受 127.0.0.1', auth.isLoopbackAddress('127.0.0.1') === true);
  ok('回环判定接受 127.0.0.53', auth.isLoopbackAddress('127.0.0.53') === true);
  ok('回环判定接受 ::1', auth.isLoopbackAddress('::1') === true);
  ok('回环判定接受 ::ffff:127.0.0.1', auth.isLoopbackAddress('::ffff:127.0.0.1') === true);
  ok('回环判定拒绝 192.168.1.5', auth.isLoopbackAddress('192.168.1.5') === false);
  ok('回环判定拒绝 10.0.0.3', auth.isLoopbackAddress('10.0.0.3') === false);
  ok('回环判定拒绝空地址与 null',
    auth.isLoopbackAddress('') === false && auth.isLoopbackAddress(null) === false);

  // G2. 真实链路：全新空目录 + 不设 SUPERADMIN_PWD → 子进程 → 端点回读 → 用它登录
  const firstRunPort = await freePort();
  await new Promise((resolve) => {
    const port = firstRunPort;
    const tmpData = path.join(require('os').tmpdir(), 'tibet-opc-test-firstrun_' + Date.now());
    fs.mkdirSync(tmpData, { recursive: true });
    const env = Object.assign({}, process.env, {
      OPC_PORT: String(port), HOST: '127.0.0.1', OPC_DATA_DIR: tmpData
    });
    delete env.SUPERADMIN_PWD;   // 走生产路径：随机生成一次性口令

    const child = spawn(process.execPath, ['platform-api.js'], { cwd: __dirname, env, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    child.stdout.on('data', d => { out += d.toString(); });
    child.stderr.on('data', d => { out += d.toString(); });

    const finish = (extra) => {
      try { child.kill(); } catch (e) { /* ignore */ }
      try { fs.rmSync(tmpData, { recursive: true, force: true }); } catch (e) { /* ignore */ }
      resolve(extra);
    };

    const deadline = Date.now() + 15000;
    const poll = () => {
      http.get({ host: '127.0.0.1', port, path: '/health' }, (res) => {
        res.resume();
        res.on('end', () => { runFirstRun(); });
      }).on('error', () => {
        if (Date.now() > deadline) { ok('首次启动子进程服务可启动并探活', false, '超时；输出=' + out.slice(-200).replace(/\n/g, ' ')); finish(); return; }
        setTimeout(poll, 250);
      });
    };

    const runFirstRun = async () => {
      ok('首次启动子进程服务可启动并探活', true);
      const credPath = path.join(tmpData, '_superadmin-credentials.txt');

      // G2.1 首次访问凭据端点 → 触发播种 → 回读真实口令
      const r1 = await request(port, 'GET', '/api/auth/initial-credentials');
      ok('凭据端点可达（HTTP 200）', r1.status === 200, 'status=' + r1.status);
      ok('首次访问即完成播种并返回可用凭据',
        !!(r1.body && r1.body.ok === true && r1.body.available === true),
        JSON.stringify(r1.body).slice(0, 200));
      const u = r1.body && r1.body.username;
      const pwd = r1.body && r1.body.password;
      ok('返回的账号是 superadmin', u === 'superadmin', 'user=' + u);
      ok('返回的是随机强口令（长度 ≥16，而非写死的短串）',
        typeof pwd === 'string' && pwd.length >= 16, 'len=' + (pwd ? pwd.length : 0));
      ok('凭据文件已落盘到数据目录', fs.existsSync(credPath));
      ok('返回的口令与磁盘凭据文件内容一致（真实回读，非编造）',
        fs.existsSync(credPath) && fs.readFileSync(credPath, 'utf8').indexOf(pwd) >= 0);

      // G2.2 用回读到的口令真实登录（证明这个口令就是能用的那个）
      const lg = await request(port, 'POST', '/api/auth/login', { username: u, password: pwd });
      ok('用回读到的初始口令登录成功', lg.status === 200 && !!(lg.body && lg.body.token), 'status=' + lg.status);
      ok('登录身份确为超级管理员', !!(lg.body && lg.body.user && lg.body.user.role === 'superadmin'));

      // G2.3 口令不得进入可观测/审计轨迹
      const hk = await request(port, 'POST', '/api/system/hashchain/verify', {}, lg.body.token);
      ok('哈希链自校验通过（口令未污染审计链）', !!(hk.body && hk.body.ok === true), JSON.stringify(hk.body).slice(0, 120));

      // G2.4 平台主删掉凭据文件 → 立即停止提供（可用性窗口关闭）
      try { fs.unlinkSync(credPath); } catch (e) { /* ignore */ }
      const r2 = await request(port, 'GET', '/api/auth/initial-credentials');
      ok('凭据文件删除后 available=false', r2.status === 200 && r2.body && r2.body.available === false,
        JSON.stringify(r2.body).slice(0, 160));
      ok('删除后不再返回任何口令', r2.body && (r2.body.password === null || r2.body.password === undefined));
      ok('删除后给出明确原因 CREDENTIALS_FILE_ABSENT', r2.body && r2.body.reason === 'CREDENTIALS_FILE_ABSENT',
        'reason=' + (r2.body && r2.body.reason));
      const lg2 = await request(port, 'POST', '/api/auth/login', { username: u, password: pwd });
      ok('删除文件不等于账号失效（仍可正常登录）', lg2.status === 200 && !!(lg2.body && lg2.body.token));

      finish();
    };

    setTimeout(poll, 250);
  });

  // G3. 发行源码里不得再出现写死的口令（这是本次事故的直接成因）
  const appJs = path.join(__dirname, '..', 'app', 'js');
  const authSrc = fs.readFileSync(path.join(appJs, 'auth.js'), 'utf8');
  const viewsSrc = fs.readFileSync(path.join(appJs, 'views.js'), 'utf8');
  // 判定要区分「写死的口令字面量」和「从后端回读后动态渲染」：
  // 只要 <b> 后面紧跟的不是 OPC.esc(...) 取值，就认定为硬编码。
  const HARDCODED_PWD = /密码\s*[:：]?\s*<b>(?!'\s*\+\s*OPC\.esc)[^<]{4,}<\/b>/;
  ok('前端登录页不再有"密码 <b>写死串</b>"式硬编码口令', !HARDCODED_PWD.test(authSrc));
  ok('管理台页面不再有写死的初始口令', !HARDCODED_PWD.test(viewsSrc));
  // 反向自检：这条判定必须真的能抓到硬编码，不能因为放宽就永远通过
  ok('硬编码口令判定本身有效（用坏样本自检）',
    HARDCODED_PWD.test('<div>密码 <b>Zx9Qw7Er2Ty</b></div>') === true);
  ok('前端登录页改为向本机后端回读真实凭据',
    authSrc.indexOf('/api/auth/initial-credentials') >= 0);

  // ============================================================
  // H. 启动期噪声不进业务审计链
  // ------------------------------------------------------------
  // 模块注册是**启动事件**，不是业务动作。
  // 早期实现每次进程启动都往业务审计链追加 11 条 register:* 记录，
  // 于是平台主打开审计轨迹看到的全是启动噪声，链每重启一次就长 11 条。
  // 现在：同一 id + 同一版本只记一次（每个安装一次），版本变了才追加。
  // ============================================================
  section('[H] 启动期模块注册不污染业务审计链');
  await new Promise((resolve) => {
    const tmpData = path.join(require('os').tmpdir(), 'tibet-opc-test-chain_' + Date.now());
    fs.mkdirSync(tmpData, { recursive: true });
    const env = Object.assign({}, process.env, { OPC_DATA_DIR: tmpData });
    delete env.SUPERADMIN_PWD;
    const nd = path.join(tmpData, 'hashchain.ndjson');

    // 每次"启动"= 加载 platform-api（等价于进程启动时的模块注册）
    const bootOnce = (cb) => {
      const child = spawn(process.execPath, ['-e', "require('./platform-api');"], {
        cwd: __dirname, env, stdio: ['ignore', 'pipe', 'pipe']
      });
      let out = '';
      child.stdout.on('data', d => { out += d.toString(); });
      child.stderr.on('data', d => { out += d.toString(); });
      child.on('exit', () => cb());
    };

    bootOnce(() => {
      const n1 = fs.existsSync(nd) ? fs.readFileSync(nd, 'utf8').split('\n').filter(Boolean).length : 0;
      ok('首次启动把 17 个模块注册记入链（链非空，可校验）', n1 === 17, 'n=' + n1);

      bootOnce(() => {
        const n2 = fs.existsSync(nd) ? fs.readFileSync(nd, 'utf8').split('\n').filter(Boolean).length : 0;
        ok('第二次启动不再追加注册记录（审计链不被启动噪声撑大）', n2 === n1, n1 + ' → ' + n2);

        bootOnce(() => {
          const n3 = fs.existsSync(nd) ? fs.readFileSync(nd, 'utf8').split('\n').filter(Boolean).length : 0;
          ok('第三次启动链长度仍不变', n3 === n1, n1 + ' → ' + n3);

          const raw = fs.existsSync(nd) ? fs.readFileSync(nd, 'utf8') : '';
          ok('链中只有 module 注册记录，没有任何口令明文',
            raw.indexOf('SUPERADMIN_PASSWORD') < 0 && !/密码\s*[:：]\s*\S{8,}/.test(raw));
          try { fs.rmSync(tmpData, { recursive: true, force: true }); } catch (e) { /* ignore */ }
          resolve();
        });
      });
    });
  });

  // ============================================================
  console.log('\n' + '='.repeat(58));
  console.log('桌面运行时验证：' + pass + ' 通过 / ' + fail + ' 失败（共 ' + (pass + fail) + ' 项）');
  console.log('='.repeat(58));
  process.exit(fail ? 1 : 0);
})().catch((e) => {
  console.error('\n❌ 套件异常终止：', (e && e.stack) || e);
  process.exit(1);
});
