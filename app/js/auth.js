/* ============================================================
   auth.js — 登录 / 注册 / 待激活（独立全屏，不套工作台外壳）
   ============================================================ */
(function (global) {
  'use strict';
  var OPC = global.OPC, Shell = global.OPCShell;

  var authRendered = false;
  var securityInfo = null;
  var legalInfo = null;
  var captchaState = {};   // kind -> {id, svg}

  /**
   * 渲染登录外壳。
   * 幂等：已渲染过就不重建 DOM —— 避免探活回调把用户正在输入的
   * 账号密码整体抹掉（真实缺陷）。
   */
  function renderAuth(refreshOnly) {
    var host = document.getElementById('auth');
    if (!host) return;
    host.classList.remove('hidden');
    if (authRendered) return;
    authRendered = true;
    var pending = OPC.session.pending();
    var brand = OPC.brand ? OPC.brand() : { title: '外贸系统', fullTitle: '外贸系统 · 国际贸易独立站' };
    var co = OPC.company ? OPC.company() : '规芯科技';
    var tg = OPC.tagline ? OPC.tagline() : { slogan: '', bottomLine: '' };
    var logo = OPC.esc(brand.logo || '/assets/logo-300.png');
    host.innerHTML =
      '<div class="auth-shell"><div class="auth-wrap"><div class="auth-card">' +
      '<div class="auth-head">' +
      '<div class="auth-logo"><img data-brand-logo src="' + logo + '" alt=""></div>' +
      '<div class="auth-head-txt">' +
      '<h2 data-brand-title>' + OPC.esc(brand.title) + '</h2>' +
      '<div class="auth-company" data-company-name>' + OPC.esc(co) + '</div>' +
      '<p class="lead" data-tagline="slogan">' + OPC.esc(tg.slogan) + '</p>' +
      '</div></div>' +
      '<div class="auth-start">' +
      '<div class="auth-start-t">先免费诊断：我的东西能不能卖到国外？</div>' +
      '<div class="auth-start-d">不用注册、不用付钱。填你能确定的资料，先拿到：①能不能做 ②还缺什么 ③卖一单赚不赚 ④要办哪些资质；缺的资料会明确标「待确认」。</div>' +
      '<button type="button" class="btn primary lg" id="btn_explore">开始免费诊断</button>' +
      '</div>' +
      '<div class="auth-tabs" id="auth_tabs">' +
      '<button type="button" data-tab="login" class="active">登录</button>' +
      '<button type="button" data-tab="register">注册</button>' +
      '<button type="button" data-tab="reset">找回密码</button>' +
      (pending ? '<button type="button" data-tab="pending">等待开通</button>' : '') +
      '</div>' +
      '<div id="auth_body"></div>' +
      '<div id="auth_firstrun" style="margin-top:14px"></div>' +
      '<div class="auth-tagline" data-tagline="bottomLine">' + OPC.esc(tg.bottomLine) + '</div>' +
      '</div>' +
      '<footer class="site-footer">' +
      '<div class="sf-brand"><img data-brand-logo src="' + logo + '" alt=""><div><b data-company-name>' + OPC.esc(co) + '</b><span data-brand-full>' + OPC.esc(brand.fullTitle || '外贸系统 · 国际贸易独立站') + '</span></div></div>' +
      '<div class="sf-meta">' +
      '<span>官网：<span data-legal-domain>guixinkeji.cn</span></span>' +
      '<a class="sf-icp" href="https://beian.miit.gov.cn/" target="_blank" rel="noopener">ICP备案号：<span data-legal-icp>待备案</span></a>' +
      '<a data-legal-email href="mailto:service@example.com">联系邮箱</a>' +
      '<a href="/about.html" target="_blank" rel="noopener">关于我们</a>' +
      '<a href="/privacy.html" target="_blank" rel="noopener">隐私政策</a>' +
      '<a href="/terms.html" target="_blank" rel="noopener">用户协议</a>' +
      '<a href="https://guixinkeji.cn/account-rules.html" target="_blank" rel="noopener">账号规则</a><a href="https://guixinkeji.cn/refund.html" target="_blank" rel="noopener">退款政策</a><a href="https://guixinkeji.cn/acceptable-use.html" target="_blank" rel="noopener">使用规范</a><a href="https://guixinkeji.cn/ai-content.html" target="_blank" rel="noopener">AI 说明</a><a href="https://guixinkeji.cn/cookies.html" target="_blank" rel="noopener">Cookie</a><a href="https://guixinkeji.cn/data-security.html" target="_blank" rel="noopener">数据安全</a><a href="https://guixinkeji.cn/contact.html" target="_blank" rel="noopener">联系与投诉</a>' +
      '</div>' +
      '</footer></div></div>';

    var tabs = document.getElementById('auth_tabs');
    tabs.querySelectorAll('[data-tab]').forEach(function (b) {
      b.addEventListener('click', function () { showTab(b.getAttribute('data-tab')); });
    });
    var exBtn = document.getElementById('btn_explore');
    if (exBtn) exBtn.addEventListener('click', function () {
      if (global.OPCExplore) global.OPCExplore.open();
      else OPC.toastErr('诊断页面没有打开，请刷新后重试');
    });
    showTab(pending ? 'pending' : 'login');
    loadFirstRun();
    loadSecurityInfo();
  }

  /**
   * 首次启动提示：**真实回读，绝不写死口令**。
   *
   * 后端未设置 SUPERADMIN_PWD 时会随机生成一次性 24 位强口令，每次全新部署都不同。
   * 这里曾经硬编码过一个 15 位的遗留口令，结果全新部署后登录页提示的密码
   * 永远登不进去 —— 一个"看起来有提示、实际把人锁在门外"的典型假象。
   * 现在改为向本机后端回读真实凭据；平台主记住后删除凭据文件，此提示自动消失。
   */
  function loadFirstRun() {
    var box = document.getElementById('auth_firstrun');
    if (!box) return;
    // 公网访问一律不显示初始凭据；本机桌面端才需要这条首次启动提示。
    if (!/^(127\.0\.0\.1|localhost)$/.test(location.hostname)) { box.innerHTML = ''; return; }
    // 已确认过就不再显示：明文口令不该每次打开登录页都摊在屏幕上。
    if (OPC.lsGet('opc.firstrunAck') === '1') { box.innerHTML = ''; return; }
    OPC.apiGet('/api/auth/initial-credentials', { auth: false }).then(function (c) {
      if (!c || !c.available) { box.innerHTML = ''; return; }
      box.innerHTML =
        '<div class="auth-firstrun">' +
        '<div class="auth-firstrun-t">这台电脑的管理员账号（只显示这一次）</div>' +
        '<div class="auth-firstrun-row">账号 <b>' + OPC.esc(c.username) + '</b></div>' +
        '<div class="auth-firstrun-row">密码 <b>' + OPC.esc(c.password) + '</b></div>' +
        '<div class="auth-firstrun-note">请现在抄下来。记住后点下面的按钮，以后就不会再显示；要改密码，登录后点右上角头像。</div>' +
        '<button type="button" class="btn ghost sm" id="btn_firstrun_ack">我已记下，不再显示</button>' +
        '</div>';
      var ack = document.getElementById('btn_firstrun_ack');
      if (ack) ack.addEventListener('click', function () {
        OPC.lsSet('opc.firstrunAck', '1');
        box.innerHTML = '';
        OPC.toastOk('已隐藏。账号和密码请妥善保存，丢了就只能重置。');
      });
    }).catch(function (e) {
      if (global.__OPC_AUTH_DEBUG) console.error('[pending config]', e && (e.code || e.message) || e);
      box.innerHTML = '';
    });
  }

  function renderLegal() {
    var l = legalInfo || {};
    var company = l.companyName || '规芯科技';
    try {
      if (OPC.applyLegal) OPC.applyLegal(l);
      var cs = document.querySelectorAll('[data-company-name]');
      for (var i = 0; i < cs.length; i++) cs[i].textContent = company;
      var icps = document.querySelectorAll('[data-legal-icp]');
      for (var j = 0; j < icps.length; j++) icps[j].textContent = l.icpNo || '待备案';
      var doms = document.querySelectorAll('[data-legal-domain]');
      for (var d = 0; d < doms.length; d++) doms[d].textContent = l.domain || 'guixinkeji.cn';
      var mails = document.querySelectorAll('[data-legal-email]');
      for (var k = 0; k < mails.length; k++) {
        if (l.contactEmail) { mails[k].textContent = l.contactEmail; mails[k].setAttribute('href', 'mailto:' + l.contactEmail); }
        else { mails[k].textContent = '联系邮箱待配置'; mails[k].removeAttribute('href'); }
      }
    } catch (e) { /* 沙箱无 document 时只更新内存 */ }
  }

  function loadSecurityInfo() {
    OPC.apiGet('/api/config/public', { auth: false }).then(function (c) {
      securityInfo = (c && c.security) || { captchaRequired: false };
      legalInfo = (c && c.legal) || null;
      if (OPC.applyLegal && legalInfo) OPC.applyLegal(legalInfo);
      renderLegal();
      ['reg', 'rs'].forEach(prepareCaptcha);
    }).catch(function () { securityInfo = { captchaRequired: false }; });
  }
  function captchaHtml(kind) {
    return '<div class="field" id="' + kind + '_captcha_wrap" style="display:none;margin-top:10px">' +
      '<label>人机验证（防止机器批量注册）</label>' +
      '<div class="captcha-row"><div class="captcha-img" id="' + kind + '_captcha_img">正在出题…</div>' +
      '<input id="' + kind + '_captcha_answer" inputmode="numeric" placeholder="算一下，填结果">' +
      '<button type="button" class="btn ghost sm" data-captcha="' + kind + '">换一题</button></div></div>';
  }
  function prepareCaptcha(kind) {
    var wrap = document.getElementById(kind + '_captcha_wrap');
    if (!wrap) return;
    if (!securityInfo || !securityInfo.captchaRequired) { wrap.style.display = 'none'; return; }
    wrap.style.display = '';
    var btn = wrap.querySelector('[data-captcha]');
    if (btn) btn.onclick = function () { refreshCaptcha(kind); };
    if (!captchaState[kind]) refreshCaptcha(kind);
  }
  function refreshCaptcha(kind) {
    var img = document.getElementById(kind + '_captcha_img');
    var ans = document.getElementById(kind + '_captcha_answer');
    delete captchaState[kind];
    if (img) { img.classList.remove('slider'); img.textContent = '正在出题…'; }
    OPC.apiGet('/api/auth/captcha', { auth: false }).then(function (r) {
      if (!r || !r.id || (!r.svg && !r.bg)) { if (img) img.textContent = '验证码加载失败，请点「换一题」'; return; }
      var box = document.getElementById(kind + '_captcha_img');
      if (!box) return;
      if (r.kind === 'slider') {
        captchaState[kind] = { id: r.id, type: 'slider', offset: 0, moved: false };
        box.classList.add('slider');
        if (ans) ans.style.display = 'none';
        box.innerHTML =
          '<div class="slide-stage" style="width:' + r.width + 'px;height:' + r.height + 'px">' +
          '<div class="slide-bg">' + r.bg + '</div>' +
          '<div class="slide-piece" id="' + kind + '_slide_piece" style="top:' + r.pieceTop + 'px;left:0">' + r.piece + '</div>' +
          '</div>' +
          '<input type="range" class="slide-range" id="' + kind + '_slide_range" min="0" max="' + r.maxX + '" value="0" aria-label="拖动拼图">' +
          '<div class="slide-hint">拖动滑块，把拼图块对准缺口</div>';
        var range = document.getElementById(kind + '_slide_range');
        var piece = document.getElementById(kind + '_slide_piece');
        if (range && piece) range.oninput = function () {
          piece.style.left = Number(range.value) + 'px';
          var st = captchaState[kind];
          if (st) { st.offset = Number(range.value); st.moved = true; }
        };
      } else {
        captchaState[kind] = { id: r.id, type: 'math' };
        box.classList.remove('slider');
        if (ans) ans.style.display = '';
        box.innerHTML = r.svg;
      }
    }).catch(function () { if (img) img.textContent = '验证码加载失败，请点「换一题」'; });
  }
  function captchaPayload(kind) {
    if (!securityInfo || !securityInfo.captchaRequired) return {};
    var st = captchaState[kind];
    if (!st) return null;
    if (st.type === 'slider') {
      if (!st.moved) return null;
      return { captchaId: st.id, captchaAnswer: st.offset };
    }
    var ans = OPC.value(kind + '_captcha_answer');
    if (!ans) return null;
    return { captchaId: st.id, captchaAnswer: ans };
  }
  function showVerifyEmail(box, email, note) {
    if (!box) return;
    box.style.display = 'block';
    box.className = 'alert info';
    box.innerHTML = '<b>还差一步：验证邮箱</b>' +
      '<div style="margin-top:6px">' + OPC.esc(note || '验证码已发到邮箱，请查收。') + '</div>' +
      '<div class="row" style="margin-top:10px;align-items:flex-end">' +
      '<div class="field" style="flex:1"><label>6 位验证码</label><input id="email_code" inputmode="numeric" maxlength="6" placeholder="邮箱里那 6 个数字"></div>' +
      '<button type="button" class="btn teal" id="btn_email_verify">验证邮箱</button></div>' +
      '<div class="row" style="margin-top:8px"><button type="button" class="btn ghost sm" id="btn_email_resend">没收到，再发一次</button>' +
      '<span class="hint" style="margin-left:8px">验证后再等平台负责人开通。</span></div>' +
      '<div id="email_msg" class="alert" style="display:none;margin-top:8px"></div>';
    var em = email || OPC.value('reg_user') || OPC.value('rs_email') || '';
    document.getElementById('btn_email_verify').addEventListener('click', function () {
      var code = OPC.value('email_code');
      if (!/^\d{6}$/.test(code)) { emailMsg('验证码是 6 位数字', 'warn'); return; }
      OPC.apiPost('/api/auth/email/verify', { email: em, code: code }).then(function () {
        emailMsg('邮箱验证好了。等平台负责人开通后就能登录。', 'ok');
        setTimeout(function () { showTab('pending'); }, 900);
      }).catch(function (e) { emailMsg(OPC.explain(e.code, e.msg), 'danger'); });
    });
    document.getElementById('btn_email_resend').addEventListener('click', function () {
      OPC.apiPost('/api/auth/email/resend', { email: em }).then(function (r) {
        emailMsg((r && r.note) || '如果这个邮箱已注册，验证码会再发一次。', 'info');
      }).catch(function (e) { emailMsg(OPC.explain(e.code, e.msg), 'danger'); });
    });
    function emailMsg(t, k) {
      var m = document.getElementById('email_msg');
      if (!m) return;
      m.style.display = 'block'; m.className = 'alert ' + (k || 'info'); m.textContent = t;
    }
  }
  function showMfaPanel(box, mfaToken) {
    if (!box) return;
    box.style.display = 'block';
    box.className = 'alert info';
    box.innerHTML = '<b>二次验证</b><div style="margin-top:6px">打开手机上的验证器，输入当前 6 位动态码；手机丢了就输入一枚恢复码。</div>' +
      '<div class="row" style="margin-top:10px;align-items:flex-end">' +
      '<div class="field" style="flex:1"><label>动态码 / 恢复码</label><input id="mfa_code" autocomplete="one-time-code" placeholder="6 位数字或 XXXXX-XXXXX"></div>' +
      '<button type="button" class="btn teal" id="btn_mfa_verify">验证并登录</button></div>' +
      '<div id="mfa_msg" class="alert" style="display:none;margin-top:8px"></div>';
    function msg(t, k) {
      var m = document.getElementById('mfa_msg');
      if (!m) return;
      m.style.display = 'block'; m.className = 'alert ' + (k || 'info'); m.textContent = t;
    }
    function submit() {
      var code = OPC.value('mfa_code');
      if (!code) { msg('请输入动态码', 'warn'); return; }
      OPC.apiPost('/api/auth/mfa/verify', { mfaToken: mfaToken, code: code }).then(function (res) {
        OPC.session.set(res.token, res.user);
        OPC.session.setPending('');
        global.OPCApp.enterApp();
      }).catch(function (e) { msg(OPC.explain(e.code, e.msg), 'danger'); });
    }
    document.getElementById('btn_mfa_verify').addEventListener('click', submit);
    document.getElementById('mfa_code').addEventListener('keydown', function (e) { if (e.key === 'Enter') submit(); });
  }

  function showTab(tab) {
    // 自足性：外壳可能尚未渲染（首次进入 / 异步探活后才进入），此时先补渲染，
    // 避免"调用方必须先 renderAuth"这种隐式前置条件导致空指针。
    if (!document.getElementById('auth_body')) renderAuth();
    var tabsEl = document.getElementById('auth_tabs');
    if (tabsEl) {
      tabsEl.querySelectorAll('[data-tab]').forEach(function (b) {
        b.classList.toggle('active', b.getAttribute('data-tab') === tab);
      });
    }
    var body = document.getElementById('auth_body');
    if (!body) return;
    if (tab === 'login') {
      body.innerHTML =
        '<div class="field"><label>邮箱</label><input id="login_user" type="email" autocomplete="username" placeholder="你注册时用的邮箱"></div>' +
        '<div class="field" style="margin-top:10px"><label>密码</label><input id="login_pwd" type="password" autocomplete="current-password" placeholder="输入密码"></div>' +
        '<div class="btnrow" style="margin-top:14px"><button type="button" class="btn submit" id="btn_login">登 录</button></div>' +
        '<div id="login_msg" class="alert" style="display:none;margin-top:10px"></div>';
      document.getElementById('btn_login').addEventListener('click', doLogin);
      var pwd = document.getElementById('login_pwd');
      pwd.addEventListener('keydown', function (e) { if (e.key === 'Enter') doLogin(); });
    } else if (tab === 'register') {
      body.innerHTML =
        '<div class="field"><label>邮箱</label><input id="reg_user" type="email" autocomplete="username" placeholder="常用的那个，以后登录和找回密码都用它"></div>' +
        '<div class="field" style="margin-top:10px"><label>密码（至少 6 位）</label><input id="reg_pwd" type="password" autocomplete="new-password" placeholder="自己想一个，别用生日"></div>' +
        '<div class="field" style="margin-top:10px"><label>店铺名（可以不填）</label><input id="reg_name" placeholder="例如：小林手作"></div>' +
        captchaHtml('reg') +
        '<div class="btnrow" style="margin-top:14px"><button type="button" class="btn submit" id="btn_reg">注 册</button></div>' +
        '<div id="reg_msg" class="alert" style="display:none;margin-top:10px"></div>';
      document.getElementById('btn_reg').addEventListener('click', doRegister);
      document.getElementById('reg_pwd').addEventListener('keydown', function (e) { if (e.key === 'Enter') doRegister(); });
      prepareCaptcha('reg');
    } else if (tab === 'reset') {
      renderReset();
    } else {
      body.innerHTML = '<div id="pending_box"></div>';
      renderPending();
    }
  }

  /* ---------------------------------------------------------
     找回密码：两步走
     ------------------------------------------------------------
     这一版没有接邮件服务，所以不假装「已发送邮件」。
     真实流程是：填邮箱 → 系统生成 6 位码存在本机 → 平台负责人转达 →
     用户填码设新密码。界面把这件事讲明白，不让人干等一封不会来的邮件。
     --------------------------------------------------------- */
  function renderReset() {
    var body = document.getElementById('auth_body');
    if (!body) return;
    body.innerHTML =
      '<div class="field"><label>你的邮箱</label>' +
      '<input id="rs_email" type="email" autocomplete="username" placeholder="注册时用的那个邮箱"></div>' +
      captchaHtml('rs') +
      '<div class="btnrow" style="margin-top:12px">' +
      '<button type="button" class="btn ghost" id="btn_rs_request">第一步：生成重置码</button></div>' +
      '<div id="rs_tip" class="alert info" style="display:none;margin-top:10px"></div>' +
      '<div style="margin-top:16px;border-top:1px solid var(--line);padding-top:14px">' +
      '<div class="field"><label>6 位重置码</label>' +
      '<input id="rs_code" inputmode="numeric" maxlength="6" placeholder="向平台负责人索取"></div>' +
      '<div class="field" style="margin-top:10px"><label>新密码（至少 6 位）</label>' +
      '<input id="rs_pwd" type="password" autocomplete="new-password" placeholder="换一个你没用过的"></div>' +
      '<div class="btnrow" style="margin-top:12px">' +
      '<button type="button" class="btn primary" id="btn_rs_confirm">第二步：设置新密码</button></div>' +
      '</div>' +
      '<div id="rs_msg" class="alert" style="display:none;margin-top:10px"></div>' +
      '<div class="btnrow" style="margin-top:12px">' +
      '<button type="button" class="btn ghost" id="btn_rs_back">回到登录</button></div>';

    document.getElementById('btn_rs_back').addEventListener('click', function () { showTab('login'); });
    prepareCaptcha('rs');

    document.getElementById('btn_rs_request').addEventListener('click', function () {
      var em = document.getElementById('rs_email').value.trim();
      var tip = document.getElementById('rs_tip');
      if (!em) { showResetMsg('先填你的邮箱', 'warn'); return; }
      var cap = captchaPayload('rs');
      if (cap === null) { showResetMsg('请先完成人机验证', 'warn'); return; }
      OPC.apiPost('/api/auth/password-reset/request', Object.assign({ email: em }, cap))
        .then(function (r) {
          tip.style.display = 'block';
          tip.className = 'alert info';
          tip.innerHTML = OPC.esc((r && r.note) || '如果这个邮箱已经注册，重置码已经生成。请联系平台负责人拿码。');
        })
        .catch(function (e) { showResetMsg(OPC.explain(e.code, e.msg), 'danger'); });
    });

    document.getElementById('btn_rs_confirm').addEventListener('click', function () {
      var em = document.getElementById('rs_email').value.trim();
      var code = document.getElementById('rs_code').value.trim();
      var pwd = document.getElementById('rs_pwd').value;
      if (!em) { showResetMsg('先填你的邮箱', 'warn'); return; }
      if (!/^\d{6}$/.test(code)) { showResetMsg('重置码是 6 位数字', 'warn'); return; }
      if (!pwd || pwd.length < 6) { showResetMsg('新密码至少 6 位', 'warn'); return; }
      OPC.apiPost('/api/auth/password-reset/confirm', { email: em, code: code, newPassword: pwd })
        .then(function () {
          showResetMsg('密码已经重设好了，现在用新密码登录。', 'ok');
          setTimeout(function () { showTab('login'); }, 1200);
        })
        .catch(function (e) { showResetMsg(OPC.explain(e.code, e.msg), 'danger'); });
    });
  }

  function showResetMsg(text, kind) {
    var box = document.getElementById('rs_msg');
    if (!box) return;
    box.style.display = 'block';
    box.className = 'alert ' + (kind || 'info');
    box.textContent = text;
  }

  function doLogin() {
    var msg = document.getElementById('login_msg');
    msg.style.display = 'none';
    var u = document.getElementById('login_user').value.trim();
    var p = document.getElementById('login_pwd').value;
    if (!u || !p) { msg.style.display = 'block'; msg.className = 'alert warn'; msg.textContent = '邮箱和密码都要填'; return; }
    OPC.apiPost('/api/auth/login', { email: u, password: p }).then(function (res) {
      OPC.session.set(res.token, res.user);
      OPC.session.setPending('');
      if (res.mfa_setup_required) { location.href = '/mfa-setup.html'; return; }
      global.OPCApp.enterApp();
    }).catch(function (e) {
      if (e.code === 'MFA_REQUIRED' && e.data && e.data.mfaToken) {
        showMfaPanel(msg, e.data.mfaToken);
        return;
      }
      if (e.code === 'EMAIL_NOT_VERIFIED') {
        showVerifyEmail(msg, u, e.msg || '邮箱还没验证，请先收验证码完成验证。');
        return;
      }
      if (e.code === 'NOT_AUTHORIZED' || e.code === 'EXPIRED') {
        OPC.session.setPending(u);
        showTab('pending');
        return;
      }
      msg.style.display = 'block';
      msg.className = 'alert danger';
      msg.textContent = OPC.explain(e.code, e.msg);
    });
  }

  function doRegister() {
    var msg = document.getElementById('reg_msg');
    msg.style.display = 'none';
    var u = document.getElementById('reg_user').value.trim();
    var p = document.getElementById('reg_pwd').value;
    var n = document.getElementById('reg_name').value.trim();
    if (!u || !p) { msg.style.display = 'block'; msg.className = 'alert warn'; msg.textContent = '邮箱和密码都要填'; return; }
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(u)) { msg.style.display = 'block'; msg.className = 'alert warn'; msg.textContent = '邮箱格式不对，检查一下 @ 和后面的域名'; return; }
    var cap = captchaPayload('reg');
    if (cap === null) { msg.style.display = 'block'; msg.className = 'alert warn'; msg.textContent = '请先完成人机验证'; return; }
    OPC.apiPost('/api/auth/register', Object.assign({ email: u, password: p, displayName: n }, cap)).then(function (res) {
      OPC.session.setPending(u);
      if (res && res.verificationRequired) {
        showVerifyEmail(msg, u, res.verificationNote || '验证码已发到邮箱，请查收。');
        return;
      }
      showTab('pending');
      OPC.toastOk('注册好了。按下面的方式开通后就能开始用。');
    }).catch(function (e) {
      msg.style.display = 'block';
      msg.className = 'alert danger';
      msg.textContent = OPC.explain(e.code, e.msg);
    });
  }

  function renderPending() {
    var u = OPC.session.pending();
    var box = document.getElementById('pending_box');
    if (!box) return;
    box.innerHTML =
      '<div class="alert info"><div>账号「<b>' + OPC.esc(u || '—') + '</b>」已经建好，还差最后一步：开通。</div></div>' +
      '<div class="open-steps">' +
      '<div class="ostep"><span class="n">1</span><div class="obody">' +
      '<b>到规芯门户查看对公账户</b>' +
      '<div id="pending_price" class="hint">登录规芯门户，管理员确认报价并勾选「付款」后可见对公账户。</div>' +
      '<div class="hint">只向公司对公账户转账；不会使用个人微信/支付宝收款码。付好后保留回单或流水号。</div>' +
      '<div class="btnrow" style="margin-top:8px"><a class="btn teal sm" href="https://guixinkeji.cn/portal.html" target="_blank" rel="noopener">打开规芯门户</a></div>' +
      '</div></div>' +
      '<div class="ostep"><span class="n">2</span><div class="obody">' +
      '<b>把付款截图发给负责人</b>' +
      '<div id="pending_note" class="hint">正在读取联系方式…</div>' +
      '<div class="btnrow" style="margin-top:8px"><button type="button" class="btn ghost sm" id="btn_copy_account">复制我的账号</button></div>' +
      '</div></div>' +
      '<div class="ostep"><span class="n">3</span><div class="obody">' +
      '<b>开通后回来登录</b>' +
      '<div class="hint">负责人核对后为你开通，开通后就能用全部功能；你的商品和账目只有你自己看得到。</div>' +
      '<div class="btnrow" style="margin-top:8px"><button type="button" class="btn teal sm" id="btn_back_login">去登录</button></div>' +
      '</div></div>' +
      '</div>';
    var bl = document.getElementById('btn_back_login');
    if (bl) bl.addEventListener('click', function () { showTab('login'); });
    var cp = document.getElementById('btn_copy_account');
    if (cp) cp.addEventListener('click', function () {
      var account = u || '';
      if (!account) { OPC.toastWarn('账号为空，请回到登录页重新注册'); return; }
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(account).then(function () { OPC.toastOk('账号已复制：' + account); })
          .catch(function () { OPC.toastWarn('复制没成功，请手动记下账号：' + account); });
      } else { OPC.toastWarn('请手动记下账号：' + account); }
    });

    OPC.guard(OPC.apiGet('/api/config/public', { auth: false })).then(function (cfg) {
      if (!cfg) return;
      var p = document.getElementById('pending_price');
      var n = document.getElementById('pending_note');
      if (p) p.textContent = cfg.paymentNote || '登录规芯门户，管理员确认报价并勾选「付款」后可见对公账户。';
      if (n) n.textContent = cfg.contactNote || '对公转账后把回单/流水号发给管理员，核对到账后开通。';
    });
  }

  global.OPCAuth = { renderAuth: renderAuth, showTab: showTab, renderPending: renderPending };
})(typeof window !== 'undefined' ? window : globalThis);
