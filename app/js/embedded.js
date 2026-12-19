'use strict';
/* Shopify App Home embedded bootstrap.
   Uses App Bridge ID tokens (never localStorage cookies) to obtain a scoped internal
   session for the current shop, checks Shopify App Pricing entitlement, and routes
   merchants without an active plan to Shopify's hosted plan selection page. */
(function (global) {
  'use strict';
  var state = { embedded: false, loading: false, token: '', user: null, shop: '', shopName: '', billing: null, error: null };

  function enabled() {
    if (global.location && /[?&]embedded=1(?:&|$)/.test(global.location.search || '')) return true;
    try { return global.top !== global.self; } catch (e) { return true; }
  }
  function waitForBridge(timeoutMs) {
    return new Promise(function (resolve, reject) {
      var started = Date.now();
      (function poll() {
        if (global.shopify && typeof global.shopify.idToken === 'function') { resolve(global.shopify); return; }
        if (Date.now() - started > (timeoutMs || 8000)) { reject(new Error('App Bridge 尚未加载，请在 Shopify 后台内重新打开应用')); return; }
        setTimeout(poll, 100);
      })();
    });
  }
  function injectStyle() {
    if (document.getElementById('embedded-style')) return;
    var st = document.createElement('style');
    st.id = 'embedded-style';
    st.textContent = '.shopify-embedded #btn_logout_top,.shopify-embedded #user_chip,.shopify-embedded .statusbar,.shopify-embedded .nav-foot [data-act="logout"]{display:none!important}' +
      '.shopify-embedded .main{grid-template-rows:var(--topbar-h) 1fr}' +
      '.shopify-embedded .content{padding-bottom:72px}' +
      '.shopify-embedded .topbar .sub{display:none!important}' +
      '.shopify-embedded .topbar{gap:10px;padding:0 12px;min-width:0;flex-wrap:nowrap}' +
      '.shopify-embedded .topbar .title{flex:0 0 auto;max-width:190px}' +
      '.shopify-embedded .topbar .spacer{flex:1 1 0;min-width:0}' +
      '.shopify-embedded .topbar .omni{flex:1 1 180px;min-width:0;max-width:360px}' +
      '.shopify-embedded .topbar .omni .txt{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}' +
      '.shopify-embedded .topbar .conn{flex:0 0 auto;white-space:nowrap}' +
      '.shopify-embedded .embedded-badge{max-width:300px;overflow:hidden;text-overflow:ellipsis;vertical-align:middle}' +
      '@media (max-width:1100px){.shopify-embedded .topbar .omni{display:none}.shopify-embedded .topbar .title{max-width:140px}}' +
      '.embedded-badge{display:inline-flex;align-items:center;gap:6px;font-size:12px;padding:4px 10px;border-radius:999px;background:#e6f4f1;color:#0e6f66;font-weight:700;white-space:nowrap}' +
      '.embedded-gate{max-width:760px;margin:24px auto;padding:0 4px}' +
      '.embedded-gate .card{background:#fff;border:1px solid #dfe6e9;border-radius:16px;padding:26px;box-shadow:0 10px 30px rgba(16,24,40,.06)}' +
      '.embedded-gate h1{margin:0 0 6px;font-size:24px;color:#102a2a}' +
      '.embedded-gate h2{margin:18px 0 8px;font-size:17px;color:#102a2a}' +
      '.embedded-gate p,.embedded-gate li{font-size:14px;line-height:1.7;color:#31424a}' +
      '.embedded-gate .price{font-size:34px;font-weight:800;color:#0e6f66;margin:12px 0 2px}' +
      '.embedded-gate .muted{color:#6b7c85;font-size:12.5px}' +
      '.embedded-gate .err{background:#fdebe9;color:#b42318;border:1px solid #f6c7c2;border-radius:10px;padding:10px 12px;margin-top:12px;font-size:13px}' +
      '.embedded-gate .ok{background:#e6f4ec;color:#146c43;border:1px solid #bfe3cd;border-radius:10px;padding:10px 12px;margin-top:12px;font-size:13px}' +
      '.embedded-gate .btn{font-size:15px;padding:11px 18px;margin-top:10px;cursor:pointer;display:inline-block;text-decoration:none}' +
      '.embedded-paywall #nav,.embedded-paywall #omni,.embedded-paywall #conn{pointer-events:none;opacity:.5}';
    document.head.appendChild(st);
  }

  function bootstrap() {
    if (!enabled()) return Promise.resolve({ embedded: false });
    if (state.token) return Promise.resolve(state);
    if (state.loading) return state.loading;
    state.embedded = true;
    injectStyle();
    document.documentElement.classList.add('shopify-embedded');
    state.loading = waitForBridge(9000).then(function (bridge) {
      return bridge.idToken();
    }).then(function (idToken) {
      if (!idToken) throw Object.assign(new Error('无法从 Shopify App Bridge 获取会话令牌'), { code: 'ID_TOKEN_MISSING' });
      return fetch('/api/shopify/app/session', {
        method: 'POST',
        referrerPolicy: 'no-referrer',
        headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + idToken },
        body: '{}'
      }).then(function (r) {
        return r.json().catch(function () { return {}; }).then(function (j) {
          if (!r.ok || !j.ok) {
            var e = new Error((j && j.msg) || ('应用会话建立失败（状态 ' + r.status + '）'));
            e.code = (j && j.code) || 'APP_SESSION_FAILED';
            throw e;
          }
          return j;
        });
      });
    }).then(function (j) {
      state.token = j.token || '';
      state.user = j.user || null;
      state.shop = j.shop || '';
      state.shopName = j.shopName || state.shop;
      state.billing = j.billing || null;
      state.error = null;
      state.loading = false;
      if (global.OPC && OPC.session) {
        if (OPC.session.setMemory) OPC.session.setMemory(state.token, state.user);
        else OPC.session.set(state.token, state.user);
      }
      return state;
    }).catch(function (e) {
      state.loading = false;
      state.error = { code: (e && e.code) || 'APP_SESSION_FAILED', message: (e && e.message) || '应用会话建立失败' };
      return state;
    });
    return state.loading;
  }

  function renderFatal(err) {
    var auth = document.getElementById('auth');
    var app = document.getElementById('app');
    if (app) app.classList.add('hidden');
    if (!auth) return;
    auth.classList.remove('hidden');
    auth.innerHTML = '<div class="embedded-gate"><div class="card">' +
      '<h1>Guixin Connector</h1>' +
      '<p>We could not open the embedded app session from Shopify. Close this window and open Guixin Connector again from your Shopify admin.</p>' +
      '<p>无法从 Shopify 建立嵌入式应用会话。请关闭此窗口，并从 Shopify 后台重新打开 Guixin Connector；若仍失败，请重新安装应用。</p>' +
      '<div class="err">' + (global.OPC && OPC.esc ? OPC.esc((err && err.code) + ' · ' + (err && err.message)) : ((err && err.message) || 'unknown')) + '</div>' +
      '<button type="button" class="btn primary" id="embedded_retry">Retry / 重试</button>' +
      '<p class="muted" style="margin-top:14px">Support: <a href="https://global.guixinkeji.cn/support" target="_blank" rel="noopener">global.guixinkeji.cn/support</a></p>' +
      '</div></div>';
    var retry = document.getElementById('embedded_retry');
    if (retry) retry.addEventListener('click', function () { global.location.reload(); });
  }

  function paywalled() {
    return !!(state.embedded && !(state.billing && state.billing.entitled));
  }

  function openPlan() {
    var url = (state.billing && state.billing.planSelectionUrl) || '';
    if (!url) return;
    try {
      if (typeof global.open === 'function') { global.open(url, '_top'); return; }
    } catch (e) { /* fall through to direct top navigation */ }
    try {
      if (global.top && global.top !== global.self) global.top.location.href = url;
      else global.location.href = url;
    } catch (e) { global.location.href = url; }
  }

  function renderPaywall() {
    var content = document.getElementById('content');
    var auth = document.getElementById('auth');
    var app = document.getElementById('app');
    if (auth) auth.classList.add('hidden');
    if (app) app.classList.remove('hidden');
    document.body.classList.add('embedded-paywall');
    if (!content) return;
    var esc = global.OPC && OPC.esc ? OPC.esc : function (v) { return String(v == null ? '' : v); };
    var b = state.billing || {};
    var planUrl = b.planSelectionUrl || '';
    var statusNote = state.error ? ('<div class="err">' + esc(state.error.message) + '</div>') :
      (b.status && b.status !== 'NONE' ? '<div class="muted" style="margin-top:8px">Current Shopify subscription status: <b>' + esc(b.status) + '</b></div>' : '');
    content.innerHTML = '<div class="embedded-gate"><div class="card">' +
      '<div class="embedded-badge">Shopify embedded app · ' + esc(state.shopName || state.shop) + '</div>' +
      '<h1 style="margin-top:14px">Guixin Connector</h1>' +
      '<p>Connect your Shopify store to the Guixin operations workspace: product facts and drafts, SEO/search metadata, landing pages, and storefront content updates.</p>' +
      '<p>将 Shopify 店铺连接到规芯运营工作台：商品资料与草稿、搜索信息、落地页和页面内容更新。</p>' +
      '<div class="price">$5.00 USD <span style="font-size:14px;font-weight:600;color:#31424a">/ month</span></div>' +
      '<div class="muted">After a 30-day free trial. Billed securely through Shopify. Price excludes applicable taxes and any other charges.</div>' +
      '<div class="muted">30 天免费试用，之后 $5.00 USD/月，通过 Shopify 扣费；不含适用税费及其他费用。</div>' +
      '<h2>Plan details / 订阅内容</h2><ul>' +
      '<li>30-day free trial; cancel anytime from Shopify admin before it ends. / 30 天免费试用，可在结束前随时在 Shopify 后台取消。</li>' +
      '<li>One recurring plan: USD $5.00 every 30 days after the trial. / 试用后每 30 天 $5.00 USD。</li>' +
      '<li>Plan selection and all app charges are handled by Shopify App Pricing. / 套餐选择与所有应用费用均由 Shopify App Pricing 处理。</li>' +
      '</ul>' +
      (planUrl
        ? '<button type="button" class="btn primary" id="embedded_subscribe">Choose plan in Shopify / 在 Shopify 中选择套餐</button>'
        : '<button type="button" class="btn primary" id="embedded_subscribe" disabled>Plan selection unavailable / 暂时无法打开套餐选择</button>') +
      '<div id="embedded_gate_msg" class="muted" role="status" style="margin-top:10px">' +
      'Choose the $5.00 USD/month plan with a 30-day free trial on Shopify\'s hosted plan selection page. You will not be charged during the 30-day trial.</div>' +
      statusNote +
      '<p class="muted" style="margin-top:16px">Need help? <a href="https://global.guixinkeji.cn/support" target="_blank" rel="noopener">Support</a> · ' +
      '<a href="https://global.guixinkeji.cn/privacy" target="_blank" rel="noopener">Privacy</a> · ' +
      '<a href="https://global.guixinkeji.cn/terms" target="_blank" rel="noopener">Terms</a></p>' +
      '</div></div>';
    var btn = document.getElementById('embedded_subscribe');
    if (btn && planUrl) btn.addEventListener('click', openPlan);
  }

  function afterBoot() {
    if (!state.embedded) return;
    if (document.body.classList.contains('embedded-paywall')) document.body.classList.remove('embedded-paywall');
    var brand = document.querySelector('.nav-brand .txt b');
    if (brand) brand.textContent = 'Guixin Connector';
    var brandSub = document.querySelector('.nav-brand .txt span');
    if (brandSub) brandSub.textContent = 'Guixin Technology';
    var top = document.querySelector('.topbar');
    if (top && !document.getElementById('embedded_badge')) {
      var badge = document.createElement('span');
      badge.id = 'embedded_badge';
      badge.className = 'embedded-badge';
      var b = state.billing || {};
      badge.textContent = (b.entitled ? (b.status === 'ACTIVE' ? 'Shopify active · $5/month' : 'Shopify subscription') : 'Shopify') + ' · ' + (state.shop || '');
      var spacer = top.querySelector('.spacer');
      if (spacer) top.insertBefore(badge, spacer.nextSibling); else top.appendChild(badge);
    }
  }

  global.OPCEmbedded = { enabled: enabled, bootstrap: bootstrap, paywalled: paywalled, renderPaywall: renderPaywall, renderFatal: renderFatal, afterBoot: afterBoot, state: state };
})(typeof window !== 'undefined' ? window : globalThis);
