/* ============================================================
   app.js — 应用启动引导
   ------------------------------------------------------------
   装配顺序：core → table → shell → views → auth
   启动流程：
     1. 探测后端连接（并把结果显式画在顶栏，不做静默降级）
     2. 有会话 → 进入工作台；无会话 → 登录页
     3. 会话失效（401）→ 自动回登录页并说明原因
   ============================================================ */
(function (global) {
  'use strict';
  var OPC = global.OPC, Shell = global.OPCShell;

  function enterApp() {
    var auth = document.getElementById('auth');
    var app = document.getElementById('app');
    if (auth) auth.classList.add('hidden');
    if (app) app.classList.remove('hidden');
    if (global.OPCEmbedded && OPCEmbedded.state && OPCEmbedded.state.embedded && OPCEmbedded.paywalled && OPCEmbedded.paywalled()) {
      OPCEmbedded.renderPaywall();
      return;
    }
    if (global.OPCEmbedded && OPCEmbedded.afterBoot) OPCEmbedded.afterBoot();
    if (OPC.realtime) OPC.realtime.start();

    if (Shell.rebuildNav) Shell.rebuildNav();
    Shell.updateTopbar();
    Shell.paintConn(OPC.isConnected());
    if (OPC.refreshSession) OPC.refreshSession().then(function (freshUser) {
      if (freshUser && Shell.updateTopbar && OPC.session.get()) Shell.updateTopbar();
    });

    var u = OPC.session.user();
    var isPlatform = !!(u && u.role === 'superadmin');
    var start = Shell.state.view || (isPlatform ? 'admin' : 'dash');
    // 商家工作台与平台管理后台彻底分开：进错角色的视图时回到各自首页
    if (!Shell.canSeeView || !Shell.canSeeView(start)) start = isPlatform ? 'admin' : 'dash';
    Shell.navigate(start);

    // Shopify OAuth 回调结果：显示结果并回到「我的店铺」
    try {
      var qp = new URLSearchParams(location.search);
      var sc = qp.get('shopify_connect');
      if (sc && sc !== 'pending') {
        var scShop = qp.get('shop') || '';
        var scMsg = qp.get('message') || '';
        history.replaceState(null, '', location.pathname);
        setTimeout(function () {
          if (sc === 'ok') {
            OPC.toastOk('Shopify 店铺已连接：' + scShop);
            if (qp.get('hooks') !== 'ready' || qp.get('target') !== 'ready') OPC.toastWarn('渠道、库存地点或同步通知尚未确认，请在店铺设置核对。');
          } else {
            OPC.toastErr('Shopify 连接失败：' + (scMsg || '请稍后重试'));
          }
          if (Shell.navigate) Shell.navigate('stores');
        }, 120);
      } else if (sc === 'pending') {
        history.replaceState(null, '', location.pathname);
      }
    } catch (e) { /* ignore */ }
    completeShopifyPendingInstall();

    // 规则包品牌 / 覆盖率：默认包文案与静态 HTML 完全一致，切包后由运行时驱动。
    if (OPC.loadRulepack) OPC.loadRulepack();

    // 用的是平台负责人给的临时密码：每次进来自动提醒改密，但不拦住人干活
    if (u && u.mustChangePassword) {
      OPC.toastWarn('你现在用的是临时密码，请尽快改成自己的密码（右上角头像 → 修改密码）');
      setTimeout(function () {
        if (Shell.openPasswordModal) Shell.openPasswordModal();
      }, 600);
    }

    OPC.checkApi().then(function (ok) {
      Shell.paintConn(ok);
      if (!ok) OPC.toastErr('系统还没启动，页面加载不出数据。请先打开主程序，然后刷新页面。');
    });
  }

  function completeShopifyPendingInstall() {
    var raw = '';
    try { raw = sessionStorage.getItem('opc_shopify_pending_install') || ''; } catch (e) { raw = ''; }
    if (!raw) return;
    var info = null;
    try { info = JSON.parse(raw); } catch (e) { info = null; }
    if (!info || !info.install) {
      try { sessionStorage.removeItem('opc_shopify_pending_install'); } catch (e) { /* ignore */ }
      return;
    }
    OPC.apiPost('/api/shopify/oauth/complete', { installId: info.install }).then(function (res) {
      try { sessionStorage.removeItem('opc_shopify_pending_install'); } catch (e) { /* ignore */ }
      try { history.replaceState(null, '', location.pathname); } catch (e) { /* ignore */ }
      if (res && res.ok) {
        OPC.toastOk('Shopify 店铺已连接：' + (res.shop || info.shop || '') + '，默认只上传草稿。');
        if (!res.webhooks?.ok || !res.meta?.publicationId || !res.meta?.locationId) OPC.toastWarn('请核对渠道、库存地点和同步通知。');
        if (Shell.navigate) Shell.navigate('stores');
      }
    }).catch(function (e) {
      var status = e && Number(e.status) || 0;
      // 5xx/断网等临时失败保留待绑定票据，刷新页面即可重试；4xx 明确失败则清理。
      if (status && status < 500) {
        try { sessionStorage.removeItem('opc_shopify_pending_install'); } catch (err) { /* ignore */ }
        try { history.replaceState(null, '', location.pathname); } catch (err) { /* ignore */ }
      }
      OPC.toastErr('Shopify 连接失败：' + ((e && e.msg) || '请刷新页面重试，或重新从我的店铺发起连接'));
    });
  }

  function bootMain() {
    // 从 Shopify App Store / 安装回调带回的一次性安装票据：登录后自动完成绑定
    try {
      var bootQp = new URLSearchParams(location.search);
      if (bootQp.get('shopify_connect') === 'pending' && bootQp.get('install')) {
        sessionStorage.setItem('opc_shopify_pending_install', JSON.stringify({
          install: bootQp.get('install'), shop: bootQp.get('shop') || ''
        }));
      }
    } catch (e) { /* ignore */ }
    // 装配
    global.OPCViews.install();
    Shell.mount({
      app: document.getElementById('app'),
      nav: document.getElementById('nav'),
      content: document.getElementById('content'),
      title: document.getElementById('page_title'),
      subtitle: document.getElementById('page_subtitle'),
      status: document.getElementById('statusbar_items'),
      omni: document.getElementById('omni'),
      conn: document.getElementById('conn'),
      userChip: document.getElementById('user_chip'),
      userName: document.getElementById('user_name'),
      userAvatar: document.getElementById('user_avatar')
    });

    // 会话失效 → 回登录页（不静默失败）
    OPC.setUnauthorizedHandler(function (code, msg) {
      if (global.OPCEmbedded && OPCEmbedded.state && OPCEmbedded.state.embedded) {
        location.reload();
        return;
      }
      OPC.toastWarn('会话已失效（' + (code || '') + '）：' + (msg || '请重新登录'));
      Shell.showLogin();
    });

    // 统一账号票据：从规芯门户跳进来时，用一次性票据换本地会话。
    // 票据只用一次，先清掉地址栏参数，避免刷新时重复核销。
    var ssoTicket = new URLSearchParams(location.search).get('ticket');
    if (ssoTicket && location.hostname === 'global.guixinkeji.cn') history.replaceState(null, '', location.pathname);
    if (ssoTicket && location.hostname !== 'global.guixinkeji.cn') {
      history.replaceState(null, '', location.pathname);
      if (global.OPCAuth) global.OPCAuth.renderAuth();
      fetch('/api/auth/sso?ticket=' + encodeURIComponent(ssoTicket)).then(function (r) {
        return r.json().then(function (res) { return { status: r.status, body: res }; });
      }).then(function (out) {
        if (out.body && out.body.ok && out.body.token) {
          OPC.session.set(out.body.token, out.body.user);
          enterApp();
        } else {
          OPC.toastErr((out.body && out.body.msg) || '统一登录失败，请重新从门户进入');
        }
      }).catch(function () {
        OPC.toastErr('连不上统一账号中心，请稍后再试');
      });
      return;
    }

    // 连接探测（先探活，再决定进入哪个界面）
    // 关键：**登录界面必须同步渲染**，不能等探活返回。
    // 否则用户在慢网络下刚开始输入账号密码，探活回调就会把整个表单重绘一遍，
    // 把已输入的内容全部抹掉（真实缺陷，不是测试问题）。
    var hasSession = !!(OPC.session.get() && OPC.session.user());
    if (hasSession) {
      // 登录页会一起读取品牌与注册方式。直接恢复工作台时才单独读取。
      if (OPC.loadPublicBrand) OPC.loadPublicBrand();
      enterApp();
    } else if (global.OPCAuth) {
      global.OPCAuth.renderAuth();
    }

    // 公开体验只打开本地样例，不代表登录成功或已开通。
    if (location.hash === '#experience' && global.OPCExperience) {
      if (!hasSession && !OPC.session.pending() && !OPC.session.verifying()) global.OPCAuth.showTab('experience');
      history.replaceState(null, '', location.pathname + location.search);
      global.OPCExperience.open();
    }

    OPC.checkApi().then(function (ok) {
      Shell.paintConn(ok);
      if (!ok) {
        OPC.toastWarn('系统还没启动：请先打开主程序，再刷新这个窗口。');
      } else if (!hasSession && !OPC.session.get() && global.OPCAuth) {
        // 探活成功：仅刷新连接状态，不重绘登录表单（避免抹掉用户输入）
        global.OPCAuth.renderAuth(true);
      }
    });
  }

  function boot() {
    if (global.OPCEmbedded && global.OPCEmbedded.enabled && global.OPCEmbedded.enabled()) {
      global.OPCEmbedded.bootstrap().then(function (st) {
        if (st && st.embedded && !st.token) {
          global.OPCEmbedded.renderFatal(st.error || { code: 'APP_SESSION_FAILED', message: '无法建立 Shopify 会话' });
          return;
        }
        bootMain();
      }).catch(function (e) {
        global.OPCEmbedded.renderFatal({ code: (e && e.code) || 'APP_SESSION_FAILED', message: (e && e.message) || '无法建立 Shopify 会话' });
      });
      return;
    }
    bootMain();
  }

  global.OPCApp = { enterApp: enterApp, boot: boot, completeShopifyPendingInstall: completeShopifyPendingInstall };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})(typeof window !== 'undefined' ? window : globalThis);
