'use strict';

const fs = require('fs');
const path = require('path');
const http = require('http');
const net = require('net');
const crypto = require('crypto');
const { spawn } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const EVIDENCE_DIR = path.join(ROOT, 'docs', '_theme_evidence');
const WORK_DIR = fs.mkdtempSync(path.join(ROOT, 'server', '.verify-g4-browser-'));
const DATA_DIR = path.join(WORK_DIR, 'data');
const PROFILE_DIR = path.join(WORK_DIR, 'chrome-profile');
const ACTIONS = ['act.delivery.check', 'act.delivery.pages', 'act.delivery.nav', 'act.delivery.themePackage', 'act.delivery.theme'];
const failures = [];
const checks = [];
const screenshots = [];
const diagnostics = { exceptions: [], consoleErrors: [], failedRequests: [], httpErrors: [], http5xx: [] };
let revokeStatus = null;
let browserProcess = null;
let cdp = null;
let server = null;

process.env.OPC_DATA_DIR = DATA_DIR;
process.env.DATA_DIR = DATA_DIR;
process.env.OPC_PORT = '0';
process.env.HOST = '127.0.0.1';
process.env.SUPERADMIN_PWD = crypto.randomBytes(32).toString('hex');

function check(name, condition, detail) {
  checks.push({ name, pass: Boolean(condition), detail: detail === undefined ? null : detail });
  if (!condition) failures.push(name);
  console.log((condition ? 'PASS ' : 'FAIL ') + name + (condition || detail === undefined ? '' : ' -> ' + detail));
}

function sha256(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

function cleanupTemporaryFiles() {
  try {
    const cached = require.cache[require.resolve(path.join(ROOT, 'server', 'hashchain'))];
    if (cached && cached.exports && typeof cached.exports.closeChainFd === 'function') cached.exports.closeChainFd();
  } catch (error) {}
  let clean = true;
  for (const target of [DATA_DIR, PROFILE_DIR, WORK_DIR]) {
    let removed = false;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        fs.rmSync(target, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
        removed = true;
        break;
      } catch (error) {}
    }
    if (!removed && fs.existsSync(target)) clean = false;
  }
  return clean;
}

function freePort() {
  return new Promise((resolve, reject) => {
    const listener = net.createServer();
    listener.on('error', reject);
    listener.listen(0, '127.0.0.1', () => {
      const port = listener.address().port;
      listener.close(() => resolve(port));
    });
  });
}

function request(port, pathname) {
  return new Promise((resolve, reject) => {
    const req = http.get({ host: '127.0.0.1', port, path: pathname, timeout: 8000 }, res => {
      const chunks = [];
      res.on('data', chunk => chunks.push(chunk));
      res.on('end', () => resolve({ status: res.statusCode, body: Buffer.concat(chunks).toString('utf8') }));
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', reject);
  });
}

async function waitFor(fn, timeout, label) {
  const started = Date.now();
  while (Date.now() - started < timeout) {
    try {
      if (await fn()) return;
    } catch (error) {}
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error('WAIT_TIMEOUT: ' + label);
}

function findBrowser() {
  const candidates = [
    ['Chrome', 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'],
    ['Chrome', 'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe'],
    ['Edge', 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'],
    ['Edge', 'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe']
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate[1])) return { name: candidate[0], exe: candidate[1] };
  }
  return null;
}

function createCdp(wsUrl) {
  const ws = new WebSocket(wsUrl);
  let sequence = 1;
  const pending = new Map();
  const requests = new Map();
  function handle(raw) {
    let message;
    try { message = JSON.parse(raw); } catch (error) { return; }
    if (message.id && pending.has(message.id)) {
      const item = pending.get(message.id);
      pending.delete(message.id);
      if (message.error) item.reject(new Error(message.error.code + ': ' + message.error.message));
      else item.resolve(message.result || {});
      return;
    }
    if (!message.method) return;
    const params = message.params || {};
    if (message.method === 'Runtime.exceptionThrown') {
      const details = params.exceptionDetails || {};
      diagnostics.exceptions.push((details.exception && details.exception.description) || details.text || 'unknown');
    } else if (message.method === 'Runtime.consoleAPICalled' && params.type === 'error') {
      diagnostics.consoleErrors.push((params.args || []).map(arg => String(arg.value === undefined ? (arg.description || '') : arg.value)).join(' '));
    } else if (message.method === 'Log.entryAdded' && params.entry && params.entry.level === 'error') {
      diagnostics.consoleErrors.push(String(params.entry.text || '') + (params.entry.url ? ' @ ' + params.entry.url : ''));
    } else if (message.method === 'Network.loadingFailed') {
      diagnostics.failedRequests.push(String(params.errorText || '') + ' ' + String(params.type || ''));
    } else if (message.method === 'Network.requestWillBeSent') {
      requests.set(params.requestId, { method: params.request && params.request.method, url: params.request && params.request.url });
    } else if (message.method === 'Network.responseReceived') {
      const response = params.response || {};
      const request = requests.get(params.requestId) || {};
      const url = String(response.url || request.url || '');
      if (/\/revoke-real-store$/.test(url) && (response.requestMethod || request.method) === 'POST') revokeStatus = response.status;
      if (response.status >= 500) diagnostics.http5xx.push(response.status + ' ' + url);
      else if (response.status >= 400 && !/favicon\.ico/.test(url)) diagnostics.httpErrors.push(response.status + ' ' + url);
    }
  }
  ws.addEventListener('message', event => {
    if (typeof event.data === 'string') handle(event.data);
    else if (event.data && typeof event.data.text === 'function') event.data.text().then(handle).catch(() => {});
    else handle(Buffer.from(event.data).toString('utf8'));
  });
  const ready = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('CDP WebSocket connection timeout')), 15000);
    ws.addEventListener('open', () => { clearTimeout(timer); resolve(); });
    ws.addEventListener('error', () => { clearTimeout(timer); reject(new Error('CDP WebSocket connection failed')); });
  });
  function send(method, params, timeout) {
    return new Promise((resolve, reject) => {
      const id = sequence++;
      const timer = setTimeout(() => { pending.delete(id); reject(new Error('CDP timeout: ' + method)); }, timeout || 25000);
      pending.set(id, {
        resolve: result => { clearTimeout(timer); resolve(result); },
        reject: error => { clearTimeout(timer); reject(error); }
      });
      try { ws.send(JSON.stringify({ id, method, params: params || {} })); }
      catch (error) { pending.delete(id); clearTimeout(timer); reject(error); }
    });
  }
  return { ws, ready, send };
}

async function api(base, method, route, body, token) {
  const response = await fetch(base + route, {
    method,
    headers: Object.assign({ 'Content-Type': 'application/json' }, token ? { Authorization: 'Bearer ' + token } : {}),
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  return { status: response.status, body: await response.json() };
}

async function evaluate(expression) {
  const out = await cdp.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (out.exceptionDetails) throw new Error(out.exceptionDetails.text || 'Browser evaluation failed');
  return out.result.value;
}

async function screenshot(name) {
  const out = await cdp.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
  const file = path.join(EVIDENCE_DIR, name);
  fs.writeFileSync(file, Buffer.from(out.data, 'base64'));
  screenshots.push({ name, bytes: fs.statSync(file).size, sha256: sha256(file), png: out.data.startsWith('iVBOR') });
}

async function buttonState() {
  return evaluate('JSON.stringify(' + JSON.stringify(ACTIONS) + '.map(function(action){var el=document.querySelector(\'[data-act="\'+action+\'"]\');return {action:action,exists:!!el,disabled:!el||el.disabled};}))').then(JSON.parse);
}

async function scrollToGate() {
  await evaluate("(function(){var el=Array.prototype.find.call(document.querySelectorAll('.alert'),function(x){return x.textContent.indexOf('真实店铺闸门')>=0;});if(el)el.scrollIntoView({block:'center'});return !!el;})()");
}

(async function main() {
  fs.mkdirSync(EVIDENCE_DIR, { recursive: true });
  fs.mkdirSync(PROFILE_DIR, { recursive: true });
  const browser = findBrowser();
  check('installed Chrome or Edge is available', Boolean(browser));
  check('Node built-in WebSocket is available', typeof WebSocket === 'function');
  if (!browser || typeof WebSocket !== 'function') throw new Error('G4 browser acceptance cannot run');

  const { server: platformServer } = require(path.join(ROOT, 'server', 'platform-api'));
  process.on('exit', cleanupTemporaryFiles);
  server = platformServer;
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = 'http://127.0.0.1:' + server.address().port;
  const username = 'g4_' + Date.now().toString(36) + '_' + crypto.randomBytes(6).toString('hex');
  const password = crypto.randomBytes(24).toString('hex');
  const displayName = 'LOCAL/MOCK G4 验收';
  check('temporary merchant username uses non-email account contract', username.length >= 3 && username.indexOf('@') < 0);
  const admin = await api(base, 'POST', '/api/auth/login', { username: 'superadmin', password: process.env.SUPERADMIN_PWD });
  check('temporary superadmin session is created', admin.body.ok === true && Boolean(admin.body.token));
  const registered = await api(base, 'POST', '/api/auth/register', { username, password, displayName });
  check('temporary merchant account is created', registered.body.ok === true);
  const authorized = await api(base, 'POST', '/api/admin/authorize', { username, authorized: true, paymentMethod: 'manual', months: 1 }, admin.body.token);
  check('temporary merchant is authorized', authorized.body.ok === true);
  const user = await api(base, 'POST', '/api/auth/login', { username, password });
  check('temporary merchant session is created', user.body.ok === true && Boolean(user.body.token));
  const created = await api(base, 'POST', '/api/shopify/delivery', { clientName: 'LOCAL/MOCK G4 验收', shopDomain: 'g4-local.myshopify.com', market: '本地验收' }, user.body.token);
  check('local delivery project is created', created.status === 201 && created.body.ok === true);
  const projectId = created.body.project.id;

  const cdpPort = await freePort();
  browserProcess = spawn(browser.exe, [
    '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    '--disable-background-networking', '--disable-extensions', '--disable-sync',
    '--disable-breakpad', '--disable-crash-reporter', '--remote-debugging-port=' + cdpPort,
    '--remote-allow-origins=*', '--user-data-dir=' + PROFILE_DIR,
    '--window-size=1440,1600', 'about:blank'
  ], { stdio: 'ignore', windowsHide: true });

  await waitFor(async () => (await request(cdpPort, '/json/version')).status === 200, 25000, 'CDP endpoint');
  const version = await request(cdpPort, '/json/version');
  const pageList = await request(cdpPort, '/json/list');
  const page = (JSON.parse(pageList.body) || []).find(target => target.type === 'page' && target.webSocketDebuggerUrl);
  check('real browser exposes a page target', Boolean(page));
  cdp = createCdp(page.webSocketDebuggerUrl);
  await cdp.ready;
  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');
  await cdp.send('Network.enable');
  await cdp.send('Log.enable');
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1600, deviceScaleFactor: 1, mobile: false });
  await cdp.send('Page.navigate', { url: base + '/' });
  await waitFor(() => evaluate("!!document.getElementById('login_user')"), 20000, 'login form');
  await evaluate("document.getElementById('login_user').value=" + JSON.stringify(username) + ";document.getElementById('login_pwd').value=" + JSON.stringify(password) + ";true");
  await evaluate("document.getElementById('btn_login').click();true");
  await waitFor(() => evaluate("!document.getElementById('app').classList.contains('hidden')"), 20000, 'authenticated app');
  await evaluate("document.querySelector('[data-view=\"delivery\"]').click();true");
  await waitFor(() => evaluate("!!document.querySelector('[data-act=\"act.delivery.check\"]')"), 20000, 'delivery actions');
  let state = await buttonState();
  check('five real-store actions exist', state.length === 5 && state.every(item => item.exists), state);
  check('five real-store actions are disabled before authorization', state.every(item => item.disabled), state);
  check('UI reports unconfigured authorization', await evaluate("document.getElementById('dlv_body').textContent.indexOf('真实店铺闸门：未授权')>=0"));
  await scrollToGate();
  await screenshot('g4-ui-locked-20261128.png');

  const reportFile = path.join(ROOT, 'docs', 'shopify-prepayment-acceptance-20261127.md');
  const evidence = {};
  for (const gate of ['G1', 'G2', 'G3', 'G4']) {
    const source = gate === 'G4' ? path.join(ROOT, 'server', 'test-shopify-preflight-gate.js') : reportFile;
    evidence[gate] = { passed: true, sha256: sha256(source), checkedAt: new Date().toISOString() };
  }
  const grant = await api(base, 'POST', '/api/shopify/delivery/' + encodeURIComponent(projectId) + '/authorize-real-store', {
    owner: username,
    gates: evidence,
    reportHash: sha256(reportFile),
    confirmation: 'I_APPROVE_REAL_STORE_VALIDATION',
    expiresInHours: 1
  }, admin.body.token);
  check('LOCAL/MOCK authorization API succeeds', grant.status === 200 && grant.body.ok === true && grant.body.project.realStoreAuthorization.status === 'active');
  await evaluate("document.querySelector('[data-act=\"act.delivery.reload\"]').click();true");
  await waitFor(async () => (await buttonState()).every(item => !item.disabled), 20000, 'authorized actions');
  state = await buttonState();
  check('five real-store actions are enabled after LOCAL/MOCK authorization', state.every(item => !item.disabled), state);
  check('UI reports active authorization', await evaluate("document.getElementById('dlv_body').textContent.indexOf('真实店铺闸门：已授权')>=0"));
  await scrollToGate();
  await screenshot('g4-ui-authorized-local-mock-20261128.png');

  await evaluate("document.querySelector('[data-act=\"act.delivery.revoke\"]').click();true");
  await waitFor(() => evaluate("Array.prototype.some.call(document.querySelectorAll('button'),function(b){return b.textContent.indexOf('确认撤销')>=0;})"), 10000, 'revoke confirmation');
  await evaluate("Array.prototype.find.call(document.querySelectorAll('button'),function(b){return b.textContent.indexOf('确认撤销')>=0;}).click();true");
  await waitFor(async () => (await buttonState()).every(item => item.disabled), 20000, 'revoked actions');
  state = await buttonState();
  check('revoke confirmation sends a real POST and receives 200', revokeStatus === 200, revokeStatus);
  check('five real-store actions are disabled after revocation', state.every(item => item.disabled), state);
  check('UI reports revoked authorization', await evaluate("document.getElementById('dlv_body').textContent.indexOf('真实店铺闸门：已撤销')>=0"));
  await scrollToGate();
  await screenshot('g4-ui-revoked-20261128.png');

  check('no uncaught browser exceptions', diagnostics.exceptions.length === 0, diagnostics.exceptions);
  check('no browser console errors', diagnostics.consoleErrors.length === 0, diagnostics.consoleErrors);
  check('no failed resource requests', diagnostics.failedRequests.length === 0, diagnostics.failedRequests);
  check('no HTTP 4xx resource errors', diagnostics.httpErrors.length === 0, diagnostics.httpErrors);
  check('no HTTP 5xx responses', diagnostics.http5xx.length === 0, diagnostics.http5xx);
  check('three G4 screenshots are present and distinct', screenshots.length === 3 && new Set(screenshots.map(item => item.sha256)).size === 3 && screenshots.every(item => item.png), screenshots);

  const manifest = {
    generatedAt: new Date().toISOString(),
    tool: 'tools/verify-g4-browser.js',
    node: process.version,
    scope: 'LOCAL/MOCK authorization UI and API; no Shopify credential resolution, Shopify network call, publish, payment, or production deployment',
    browser: { name: browser.name, product: JSON.parse(version.body).Browser },
    checks,
    screenshots,
    diagnostics,
    cleanup: { temporaryDataRemoved: false, temporaryProfileRemoved: false }
  };
  const manifestFile = path.join(EVIDENCE_DIR, 'g4-browser-20261128.json');
  fs.writeFileSync(manifestFile, JSON.stringify(manifest, null, 2) + '\n');
  console.log('G4 real-browser acceptance: PASS ' + checks.filter(item => item.pass).length + ' / FAIL ' + failures.length + '; screenshots ' + screenshots.length);
  console.log('Evidence manifest: ' + path.relative(ROOT, manifestFile));
  if (failures.length) process.exitCode = 1;
})().catch(error => {
  console.error('G4 browser acceptance FAILED: ' + error.message);
  process.exitCode = 1;
}).finally(async () => {
  if (cdp) { try { cdp.ws.close(); } catch (error) {} }
  if (browserProcess) {
    const exited = new Promise(resolve => browserProcess.once('exit', resolve));
    browserProcess.kill();
    await Promise.race([exited, new Promise(resolve => setTimeout(resolve, 5000))]);
  }
  if (server && server.listening) {
    await new Promise(resolve => server.close(resolve));
    if (server.closeIdleConnections) server.closeIdleConnections();
  }
  if (!cleanupTemporaryFiles()) {
    console.error('G4 temporary cleanup FAILED: ' + WORK_DIR);
    process.exitCode = 1;
  }
  const manifestFile = path.join(EVIDENCE_DIR, 'g4-browser-20261128.json');
  if (fs.existsSync(manifestFile)) {
    const manifest = JSON.parse(fs.readFileSync(manifestFile, 'utf8'));
    manifest.cleanup = {
      temporaryDataRemoved: !fs.existsSync(DATA_DIR),
      temporaryProfileRemoved: !fs.existsSync(PROFILE_DIR),
      temporaryWorkDirectoryRemoved: !fs.existsSync(WORK_DIR)
    };
    fs.writeFileSync(manifestFile, JSON.stringify(manifest, null, 2) + '\n');
  }
});
