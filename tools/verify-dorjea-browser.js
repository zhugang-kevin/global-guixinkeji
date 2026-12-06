'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const net = require('net');
const crypto = require('crypto');
const { spawn, spawnSync } = require('child_process');

const PROJECT_ROOT = path.resolve(__dirname, '..');
const PREVIEW_DIR = path.join(PROJECT_ROOT, 'docs', '_theme_preview');
const EVIDENCE_DIR = path.join(PROJECT_ROOT, 'docs', '_theme_evidence');
const TMP_PREFIX = 'dorjea-theme-browser-';
const WIDTHS = [360, 390, 412, 768, 1440];
const HEIGHT = 900;
let pass = 0;
let fail = 0;
const failures = [];
const screenshots = [];
const viewportChecks = [];
const interactions = [];

function ok(name, condition, detail) {
  if (condition) {
    pass += 1;
    console.log('  PASS ' + name);
  } else {
    fail += 1;
    failures.push(name);
    console.log('  FAIL ' + name + (detail === undefined ? '' : ' -> ' + detail));
  }
}

function section(name) {
  console.log('\n[' + name + ']');
}

function sha256(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const port = server.address().port;
      server.close(() => resolve(port));
    });
  });
}

function request(port, pathname) {
  return new Promise((resolve, reject) => {
    const req = http.get({ host: '127.0.0.1', port, path: pathname, timeout: 8000 }, res => {
      const chunks = [];
      res.on('data', chunk => chunks.push(chunk));
      res.on('end', () => resolve({
        status: res.statusCode,
        body: Buffer.concat(chunks).toString('utf8')
      }));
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
    } catch (error) {
      // A navigation can temporarily destroy the execution context.
    }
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
  const diagnostics = { exceptions: [], consoleErrors: [], failedRequests: [], httpErrors: [], http5xx: [] };
  let wsError = '';

  function handle(raw) {
    let message;
    try {
      message = JSON.parse(raw);
    } catch (error) {
      return;
    }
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
    } else if (message.method === 'Network.responseReceived') {
      const response = params.response || {};
      const url = String(response.url || '');
      if (response.status >= 500) diagnostics.http5xx.push(response.status + ' ' + url);
      else if (response.status >= 400 && !/favicon\.ico/.test(url)) diagnostics.httpErrors.push(response.status + ' ' + url);
    }
  }

  ws.addEventListener('message', event => {
    if (typeof event.data === 'string') handle(event.data);
    else if (event.data && typeof event.data.text === 'function') event.data.text().then(handle).catch(() => {});
    else handle(Buffer.from(event.data).toString('utf8'));
  });
  ws.addEventListener('error', () => { wsError = 'WebSocket error'; });
  ws.addEventListener('close', () => {
    for (const item of pending.values()) item.reject(new Error('CDP WebSocket closed'));
    pending.clear();
  });

  const ready = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('CDP WebSocket connection timeout')), 15000);
    ws.addEventListener('open', () => { clearTimeout(timer); resolve(); });
    ws.addEventListener('error', () => { clearTimeout(timer); reject(new Error('CDP WebSocket connection failed: ' + wsError)); });
  });

  function send(method, params, timeout) {
    return new Promise((resolve, reject) => {
      const id = sequence++;
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error('CDP timeout: ' + method));
      }, timeout || 25000);
      pending.set(id, {
        resolve: result => { clearTimeout(timer); resolve(result); },
        reject: error => { clearTimeout(timer); reject(error); }
      });
      try {
        ws.send(JSON.stringify({ id, method, params: params || {} }));
      } catch (error) {
        pending.delete(id);
        clearTimeout(timer);
        reject(error);
      }
    });
  }

  return { ws, ready, send, diagnostics };
}

function startStaticServer() {
  const mime = {
    '.html': 'text/html; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.png': 'image/png',
    '.svg': 'image/svg+xml',
    '.webp': 'image/webp'
  };
  const server = http.createServer((req, res) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405).end();
      return;
    }
    let pathname;
    try {
      pathname = decodeURIComponent(new URL(req.url, 'http://127.0.0.1').pathname);
    } catch (error) {
      res.writeHead(400).end();
      return;
    }
    const relative = pathname.replace(/^\/+/, '');
    const file = path.resolve(PROJECT_ROOT, relative || 'docs/_theme_preview/index.html');
    if (!file.startsWith(PROJECT_ROOT + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
      res.writeHead(404).end('Not found');
      return;
    }
    res.writeHead(200, {
      'Content-Type': mime[path.extname(file).toLowerCase()] || 'application/octet-stream',
      'Cache-Control': 'no-store'
    });
    if (req.method === 'HEAD') res.end();
    else fs.createReadStream(file).pipe(res);
  });
  return server;
}

(async function main() {
  const generatedAt = new Date().toISOString();
  const browser = findBrowser();
  ok('installed Chrome or Edge is available', Boolean(browser), browser ? browser.exe : 'not found');
  ok('Node built-in WebSocket is available', typeof WebSocket === 'function', typeof WebSocket);
  if (!browser || typeof WebSocket !== 'function') throw new Error('real browser acceptance cannot run');

  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), TMP_PREFIX));
  const profileDir = path.join(tempDir, 'chrome-profile');
  fs.mkdirSync(profileDir, { recursive: true });
  fs.mkdirSync(EVIDENCE_DIR, { recursive: true });
  const server = startStaticServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  const base = 'http://127.0.0.1:' + port;
  const cdpPort = await freePort();
  const browserProcess = spawn(browser.exe, [
    '--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check',
    '--disable-background-networking', '--disable-extensions', '--disable-sync',
    '--disable-breakpad', '--disable-crash-reporter', '--remote-debugging-port=' + cdpPort,
    '--remote-allow-origins=*', '--user-data-dir=' + profileDir,
    '--window-size=1440,900', 'about:blank'
  ], { stdio: 'ignore', windowsHide: true });

  let cdp = null;
  const manifest = {
    generatedAt,
    tool: 'tools/verify-dorjea-browser.js',
    node: process.version,
    scope: 'LOCAL/MOCK theme fixtures; not Shopify rendering, deployment, payment, or checkout',
    browser: null,
    assets: {},
    viewportChecks,
    interactions,
    screenshots,
    checks: { pass: 0, fail: 0, failures },
    diagnostics: null
  };

  try {
    await waitFor(async () => (await request(cdpPort, '/json/version')).status === 200, 25000, 'CDP endpoint');
    const version = await request(cdpPort, '/json/version');
    const pageList = await request(cdpPort, '/json/list');
    const page = (JSON.parse(pageList.body) || []).find(target => target.type === 'page' && target.webSocketDebuggerUrl);
    ok('real browser exposes a page target', Boolean(page));
    if (!page) throw new Error('no browser page target');
    manifest.browser = { name: browser.name, exe: browser.exe, product: JSON.parse(version.body).Browser };

    cdp = createCdp(page.webSocketDebuggerUrl);
    await cdp.ready;
    const send = (method, params, timeout) => cdp.send(method, params, timeout);
    const evaluate = async expression => {
      const result = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
      if (result.exceptionDetails) {
        const details = result.exceptionDetails;
        throw new Error('EVAL: ' + ((details.exception || {}).description || details.text));
      }
      return result.result && result.result.value;
    };
    const click = async selector => {
      const point = await evaluate(`(() => {
        const element = document.querySelector(${JSON.stringify(selector)});
        if (!element) return null;
        element.scrollIntoView({ behavior: 'instant', block: 'center', inline: 'nearest' });
        const rect = element.getBoundingClientRect();
        return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
      })()`);
      if (!point) throw new Error('click target not found: ' + selector);
      await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: point.x, y: point.y, button: 'left', clickCount: 1 });
      await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: point.x, y: point.y, button: 'left', clickCount: 1 });
    };
    const key = async (name, code, keyCode) => {
      await send('Input.dispatchKeyEvent', { type: 'keyDown', key: name, code, windowsVirtualKeyCode: keyCode, nativeVirtualKeyCode: keyCode });
      await send('Input.dispatchKeyEvent', { type: 'keyUp', key: name, code, windowsVirtualKeyCode: keyCode, nativeVirtualKeyCode: keyCode });
    };
    const screenshot = async name => {
      const result = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false }, 40000);
      const buffer = Buffer.from(result.data || '', 'base64');
      const file = path.join(EVIDENCE_DIR, name);
      fs.writeFileSync(file, buffer);
      const record = {
        name,
        bytes: buffer.length,
        sha256: crypto.createHash('sha256').update(buffer).digest('hex'),
        png: buffer.slice(0, 8).toString('hex') === '89504e470d0a1a0a'
      };
      screenshots.push(record);
      return record;
    };
    const navigate = async (url, marker) => {
      await send('Page.navigate', { url });
      await waitFor(async () => await evaluate(`document.readyState === 'complete' && !!document.querySelector(${JSON.stringify(marker)})`), 20000, url);
      await waitFor(async () => await evaluate(`Array.from(document.images).every(image => image.complete && image.naturalWidth > 0)`), 20000, 'images ' + url);
    };
    const layoutProbe = () => evaluate(`(() => {
      const width = innerWidth;
      const bad = [];
      const clipped = element => {
        let parent = element.parentElement;
        while (parent && parent !== document.body) {
          const overflow = getComputedStyle(parent).overflowX;
          if (overflow === 'hidden' || overflow === 'auto' || overflow === 'scroll' || overflow === 'clip') return true;
          parent = parent.parentElement;
        }
        return false;
      };
      for (const element of document.querySelectorAll('body *')) {
        const rect = element.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0 || clipped(element)) continue;
        if (rect.right > width + 2 || rect.left < -2) {
          bad.push({ tag: element.tagName.toLowerCase(), className: String(element.className || '').slice(0, 50), left: Math.round(rect.left), right: Math.round(rect.right) });
          if (bad.length >= 5) break;
        }
      }
      const buttons = Array.from(document.querySelectorAll('button')).filter(element => {
        const rect = element.getBoundingClientRect();
        return rect.width > 0 && rect.height > 0 && getComputedStyle(element).visibility !== 'hidden';
      }).map(element => {
        const rect = element.getBoundingClientRect();
        return { label: element.getAttribute('aria-label') || element.textContent.trim().slice(0, 30), width: Math.round(rect.width), height: Math.round(rect.height) };
      });
      const grid = document.querySelector('.product-page__grid');
      return {
        width,
        scrollWidth: document.documentElement.scrollWidth,
        scrollHeight: document.documentElement.scrollHeight,
        overflow: bad,
        smallButtons: buttons.filter(button => button.width < 44 || button.height < 44),
        menuToggleDisplay: getComputedStyle(document.querySelector('[data-menu-toggle]')).display,
        desktopNavDisplay: getComputedStyle(document.querySelector('.header__nav')).display,
        productColumns: grid ? getComputedStyle(grid).gridTemplateColumns.split(' ').length : null,
        placeholderLinks: Array.from(document.querySelectorAll('a[href="#"]')).length,
        localLabel: document.querySelector('.local-fixture-note').textContent
      };
    })()`);

    await send('Page.enable');
    await send('Runtime.enable');
    await send('Network.enable');
    await send('Log.enable');

    section('A asset identity');
    const assetFiles = [
      'dorjea-theme/assets/base.css',
      'dorjea-theme/assets/theme.js',
      'dorjea-theme/sections/main-product.liquid',
      'docs/_theme_preview/index.html',
      'docs/_theme_preview/product.html'
    ];
    for (const relative of assetFiles) manifest.assets[relative] = sha256(path.join(PROJECT_ROOT, relative));
    ok('acceptance manifest fingerprints theme assets and fixtures', Object.keys(manifest.assets).length === assetFiles.length);

    section('B responsive matrix');
    for (const width of WIDTHS) {
      await send('Emulation.setDeviceMetricsOverride', { width, height: HEIGHT, deviceScaleFactor: 1, mobile: width < 750 });
      for (const fixture of ['index.html', 'product.html']) {
        await navigate(base + '/docs/_theme_preview/' + fixture, fixture === 'index.html' ? '#MainContent' : '[data-product]');
        const layout = await layoutProbe();
        viewportChecks.push({ viewport: width + 'x' + HEIGHT, fixture, ...layout });
        const tag = width + 'px ' + fixture;
        ok(tag + ' has no page-level horizontal overflow', layout.scrollWidth <= width + 1 && layout.overflow.length === 0, JSON.stringify(layout.overflow));
        ok(tag + ' labels the local fixture', /LOCAL\/MOCK/.test(layout.localLabel), layout.localLabel);
        ok(tag + ' has no placeholder links', layout.placeholderLinks === 0, layout.placeholderLinks);
        ok(tag + ' keeps visible buttons at least 44px', layout.smallButtons.length === 0, JSON.stringify(layout.smallButtons));
        ok(tag + ' uses the expected navigation breakpoint', width >= 990 ? layout.desktopNavDisplay !== 'none' && layout.menuToggleDisplay === 'none' : layout.desktopNavDisplay === 'none' && layout.menuToggleDisplay !== 'none', JSON.stringify({ nav: layout.desktopNavDisplay, toggle: layout.menuToggleDisplay }));
        if (fixture === 'product.html') {
          ok(tag + ' uses the expected product grid', layout.productColumns === (width >= 990 ? 2 : 1), layout.productColumns);
        }
        const shot = await screenshot('dorjea-' + fixture.replace('.html', '') + '-' + width + 'x' + HEIGHT + '.png');
        ok(tag + ' screenshot is a nonblank PNG', shot.png && shot.bytes > 8000, shot.bytes + ' bytes');
      }
    }

    section('C real keyboard and mouse interactions at 390px');
    await send('Emulation.setDeviceMetricsOverride', { width: 390, height: HEIGHT, deviceScaleFactor: 1, mobile: true });
    await navigate(base + '/docs/_theme_preview/product.html', '[data-product]');
    const state = () => evaluate(`(() => ({
      id: document.querySelector('[data-variant-id]').value,
      price: document.querySelector('[data-price]').textContent,
      compare: document.querySelector('[data-compare-price]').textContent,
      compareHidden: document.querySelector('[data-compare-price]').hidden,
      buttonDisabled: document.querySelector('[data-add-to-cart]').disabled,
      buttonText: document.querySelector('[data-add-to-cart-text]').textContent.trim(),
      stock: document.querySelector('[data-stock]').textContent.trim(),
      sku: document.querySelector('[data-sku]').textContent.trim(),
      media: (document.querySelector('[data-media-id].is-active') || {}).getAttribute ? document.querySelector('[data-media-id].is-active').getAttribute('data-media-id') : null,
      search: location.search,
      quantity: document.querySelector('[data-qty-input]').value
    }))()`);

    await evaluate("document.querySelector('[data-option-position=\"0\"]').focus()");
    await key('ArrowDown', 'ArrowDown', 40);
    let current = await state();
    interactions.push({ action: 'keyboard Color Tortoise', state: current });
    ok('real ArrowDown selects Tortoise and updates the full variant', current.id === '103' && current.price === '$64.00' && current.compare === '$84.00' && !current.compareHidden && !current.buttonDisabled && current.sku === 'Product code: D8-TOR-S' && current.media === '203' && current.search === '?variant=103', JSON.stringify(current));

    await evaluate("document.querySelector('[data-option-position=\"1\"]').focus()");
    await key('ArrowDown', 'ArrowDown', 40);
    current = await state();
    interactions.push({ action: 'keyboard unavailable Tortoise Large', state: current });
    ok('unavailable combination clears stale identity and disables purchase', current.id === '' && current.sku === '' && current.buttonDisabled && current.buttonText === 'Unavailable' && current.stock === 'Unavailable', JSON.stringify(current));

    await key('ArrowUp', 'ArrowUp', 38);
    current = await state();
    interactions.push({ action: 'keyboard restore Tortoise Small', state: current });
    ok('returning to an available combination restores purchase state', current.id === '103' && !current.buttonDisabled && current.buttonText === 'Add to cart', JSON.stringify(current));

    await evaluate("document.querySelector('[data-option-position=\"0\"]').focus()");
    await key('ArrowUp', 'ArrowUp', 38);
    await evaluate("document.querySelector('[data-option-position=\"1\"]').focus()");
    await key('ArrowDown', 'ArrowDown', 40);
    current = await state();
    interactions.push({ action: 'keyboard sold-out Black Large', state: current });
    ok('sold-out variant updates price and disables purchase', current.id === '102' && current.price === '$62.00' && current.compareHidden && current.buttonDisabled && current.buttonText === 'Sold out' && current.stock === 'Out of stock' && current.sku === 'Product code: D8-BLK-L', JSON.stringify(current));

    await key('ArrowUp', 'ArrowUp', 38);
    await click('[data-qty-plus]');
    current = await state();
    interactions.push({ action: 'mouse increase quantity', state: current });
    ok('real mouse click increases quantity', current.id === '101' && current.quantity === '2', JSON.stringify(current));

    await click('[data-media-thumb="204"]');
    current = await state();
    interactions.push({ action: 'mouse select detail media', state: current });
    ok('real mouse click changes product media', current.media === '204', JSON.stringify(current));

    await click('[data-add-to-cart]');
    const localMessage = await evaluate("document.getElementById('local-checkout-note').textContent");
    interactions.push({ action: 'mouse submit local form', message: localMessage });
    ok('local checkout reports that no order was created', /no order was created/.test(localMessage), localMessage);

    await click('[data-menu-toggle]');
    await waitFor(async () => await evaluate("document.querySelector('[data-mobile-menu]').classList.contains('is-open') && !document.querySelector('[data-mobile-menu]').hidden"), 5000, 'mobile menu open');
    ok('real mouse click opens the mobile menu', await evaluate("document.querySelector('[data-menu-toggle]').getAttribute('aria-expanded') === 'true' && document.body.classList.contains('menu-open')"));
    await key('Escape', 'Escape', 27);
    await waitFor(async () => await evaluate("document.querySelector('[data-mobile-menu]').hidden && !document.body.classList.contains('menu-open')"), 5000, 'mobile menu close');
    ok('real Escape key closes the mobile menu and restores scrolling', await evaluate("document.querySelector('[data-menu-toggle]').getAttribute('aria-expanded') === 'false' && !document.body.classList.contains('menu-open')"));

    section('D diagnostics and evidence');
    const clean = values => values.filter(value => !/favicon\.ico/.test(value));
    const exceptions = clean(cdp.diagnostics.exceptions);
    const consoleErrors = clean(cdp.diagnostics.consoleErrors);
    const failedRequests = clean(cdp.diagnostics.failedRequests);
    const httpErrors = clean(cdp.diagnostics.httpErrors);
    const http5xx = clean(cdp.diagnostics.http5xx);
    manifest.diagnostics = { exceptions, consoleErrors, failedRequests, httpErrors, http5xx };
    ok('no uncaught browser exceptions', exceptions.length === 0, exceptions.slice(0, 3).join(' | '));
    ok('no browser console errors', consoleErrors.length === 0, consoleErrors.slice(0, 3).join(' | '));
    ok('no failed resource requests', failedRequests.length === 0, failedRequests.slice(0, 3).join(' | '));
    ok('no HTTP 4xx resource errors', httpErrors.length === 0, httpErrors.slice(0, 3).join(' | '));
    ok('no HTTP 5xx responses', http5xx.length === 0, http5xx.slice(0, 3).join(' | '));
    ok('ten responsive screenshots are present and distinct', screenshots.length === 10 && screenshots.every(shot => shot.png && shot.bytes > 8000) && new Set(screenshots.map(shot => shot.sha256)).size === 10, screenshots.length + ' screenshots');
  } finally {
    manifest.checks = { pass, fail, failures };
    fs.writeFileSync(path.join(EVIDENCE_DIR, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n', 'utf8');
    if (cdp) {
      try { cdp.ws.close(); } catch (error) { /* best effort */ }
    }
    if (browserProcess.pid) {
      try {
        if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(browserProcess.pid), '/T', '/F'], { stdio: 'ignore' });
        else browserProcess.kill('SIGKILL');
      } catch (error) {
        // Best effort process cleanup.
      }
      await Promise.race([
        new Promise(resolve => { try { browserProcess.once('exit', resolve); } catch (error) { resolve(); } }),
        new Promise(resolve => setTimeout(resolve, 6000))
      ]);
    }
    await new Promise(resolve => server.close(resolve));
    let cleaned = false;
    let lastError = null;
    for (let attempt = 0; attempt < 20; attempt += 1) {
      try {
        fs.rmSync(tempDir, { recursive: true, force: true, maxRetries: 8, retryDelay: 250 });
        cleaned = true;
        break;
      } catch (error) {
        lastError = error;
        await new Promise(resolve => setTimeout(resolve, 400));
      }
    }
    if (!cleaned) console.error('Temporary profile cleanup failed: ' + tempDir + ' :: ' + lastError.message);
  }

  console.log('\nDORJEA real-browser acceptance: PASS ' + pass + ' / FAIL ' + fail + '; screenshots ' + screenshots.length);
  if (failures.length) {
    console.log('Failures: ' + failures.join(' | '));
    process.exitCode = 1;
  }
})().catch(error => {
  console.error(error && error.stack ? error.stack : String(error));
  process.exit(1);
});
