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
  var configFailed = false;
  var officialSite = location.hostname === 'global.guixinkeji.cn';
  function isSupabaseAuth() { return !!(securityInfo && securityInfo.authProvider === 'supabase'); }

  function openExperience(focus) {
    if (global.OPCExperience) global.OPCExperience.open(focus);
    else OPC.toastWarn('体验页面未能加载，请刷新后重试。');
  }
  function openExplore() {
    if (global.OPCExplore) global.OPCExplore.open();
    else OPC.toastErr('诊断页面没有打开，请刷新后重试');
  }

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
      '<div class="auth-start-t">公开体验区 · 不用注册</div>' +
      '<div class="auth-start-d">用虚构样品直接试：看英文商品页与文案检查、改售价算单件贡献、试算省下的工时、检查原图，还可以做一次出海可行性诊断。不会写入任何店铺。</div>' +
      '<div class="exp-cards">' +
      '<button type="button" class="exp-card" id="exp_copy"><b>英文商品页与文案</b><span>标题、搜索摘要、买家问答、自动检查和博客选题</span></button>' +
      '<button type="button" class="exp-card" id="exp_margin"><b>单件贡献与工时试算</b><span>改售价和成本看每单留下多少，算算自动化能省多少工时</span></button>' +
      '<button type="button" class="exp-card" id="exp_photo"><b>商品原图本机检查</b><span>看尺寸是否合适并压成白底图，图片只在本机处理、不上传</span></button>' +
      '<button type="button" class="exp-card" id="exp_explore"><b>出海可行性诊断</b><span>先看能不能做、还缺什么，以及成本与合规清单</span></button>' +
      '</div>' +
      '<div class="btnrow" style="margin-top:12px"><button type="button" class="btn primary lg" id="btn_try">打开样品体验</button>' +
      '<button type="button" class="btn ghost" id="btn_explore">诊断我的商品能否出海</button></div>' +
      '<p class="auth-intro" style="margin-top:10px">需要多行业落地页？<a href="/lp">查看 Landing Page 模板库 →</a> · <a href="/growth-system">全球增长系统蓝图 →</a></p>' +
      '</div>' +
      '<div class="auth-tabs" id="auth_tabs">' +
      '<button type="button" data-tab="login" class="active">登录</button>' +
      '<button type="button" data-tab="register">注册</button>' +
      '<button type="button" data-tab="reset">找回密码</button>' +
      '<button type="button" data-tab="pending" hidden>等待开通</button>' +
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
    document.getElementById('btn_try').addEventListener('click', function () { openExperience(); });
    var exBtn = document.getElementById('btn_explore');
    if (exBtn) exBtn.addEventListener('click', openExplore);
    [['exp_copy', 'copy'], ['exp_margin', 'margin'], ['exp_photo', 'photo']].forEach(function (pair) {
      var card = document.getElementById(pair[0]);
      if (card) card.addEventListener('click', function () { openExperience(pair[1]); });
    });
    var exCard = document.getElementById('exp_explore');
    if (exCard) exCard.addEventListener('click', openExplore);
    var verifying = OPC.session.verifying();
    var requestedTab = '';
    try { requestedTab = new URLSearchParams(location.search || '').get('tab') || ''; } catch (e) { requestedTab = ''; }
    if (verifying && OPC.session.verifyingByLink()) showVerifySent(verifying);
    else if (verifying) showVerifyEmail(verifying);
    else if (pending) showTab('pending');
    else if (requestedTab === 'register' || requestedTab === 'reset') showTab(requestedTab);
    else showTab('login');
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
    configFailed = false;
    OPC.loadPublicBrand().then(function (c) {
      if (!c || !c.security || typeof c.security.captchaRequired !== 'boolean' ||
          typeof c.security.emailVerificationRequired !== 'boolean' || typeof c.security.publicMode !== 'boolean') {
        throw Error('注册配置不完整');
      }
      securityInfo = c.security;
      enableLinkLogin();
      legalInfo = (c && c.legal) || null;
      if (OPC.applyLegal && legalInfo) OPC.applyLegal(legalInfo);
      renderLegal();
    }).catch(function () {
      configFailed = true;
    }).then(function () {
      // 只更新加载占位，不打断已在登录、验证或填写资料的用户。
      var waiting = document.getElementById('auth_wait');
      if (waiting) {
        var legacy = document.getElementById('legacy_reset');
        if (legacy) renderReset(legacy);
        else showTab(waiting.getAttribute('data-for'));
      }
    });
  }
  function waitingForConfig(body, tab) {
    var unavailable = isSupabaseAuth() && (!securityInfo.emailConfigured || securityInfo.teamConfigured === false);
    if (securityInfo && !unavailable) return false;
    body.innerHTML = '<div id="auth_wait" role="status" data-for="' + tab + '">' +
      (unavailable && securityInfo.emailConfigured ? '内测名单尚未设置，注册和邮件服务暂未开放。已有 GLOBAL 账号可用密码登录，其他访客可先体验样品。' :
       unavailable ? '账号服务尚未就绪，暂时无法注册或找回密码。可以先打开上方样品体验，稍后重试或联系平台负责人。' :
        configFailed ? '暂时连不上账号服务。请检查网络后重试。' : '正在连接账号服务…') + '</div>' +
      (configFailed || unavailable ? '<button type="button" class="btn ghost" id="reg_retry">重新连接</button>' : '');
    var retry = document.getElementById('reg_retry');
    if (retry) retry.addEventListener('click', function () {
      securityInfo = null;
      loadSecurityInfo();
      waitingForConfig(body, tab);
    });
    return true;
  }
  function captchaHtml(kind) {
    return '<div class="field" id="' + kind + '_captcha_wrap" style="display:none;margin-top:10px">' +
      '<label>人机验证</label>' +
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
    refreshCaptcha(kind);
  }
  function refreshCaptcha(kind) {
    var img = document.getElementById(kind + '_captcha_img');
    var ans = document.getElementById(kind + '_captcha_answer');
    if (!img) return;
    if (ans) ans.value = '';
    var generation = img._generation = (img._generation || 0) + 1;
    delete captchaState[kind];
    if (img) { img.classList.remove('slider'); img.textContent = '正在出题…'; }
    OPC.apiGet('/api/auth/captcha', { auth: false }).then(function (r) {
      if (document.getElementById(kind + '_captcha_img') !== img || generation !== img._generation) return;
      if (!r || !r.id || (!r.svg && !r.bg)) { if (img) img.textContent = '验证码加载失败，请点「换一题」'; return; }
      var box = document.getElementById(kind + '_captcha_img');
      if (!box) return;
      if (r.kind === 'slider') {
        var state = captchaState[kind] = { id: r.id, type: 'slider', offset: 0, moved: false };
        function active() {
          return state === captchaState[kind] && generation === img._generation && img === document.getElementById(kind + '_captcha_img');
        }
        box.classList.add('slider');
        if (ans) ans.style.display = 'none';
        box.innerHTML =
          '<div class="slide-stage" style="width:100%;max-width:' + r.width + 'px;aspect-ratio:' + r.width + '/' + r.height + '">' +
          '<div class="slide-bg">' + r.bg + '</div>' +
          '<div class="slide-piece" id="' + kind + '_slide_piece" style="top:' + (100 * r.pieceTop / r.height) + '%;width:' + (100 * r.pieceSize / r.width) + '%;height:' + (100 * r.pieceSize / r.height) + '%;left:0">' + r.piece + '</div>' +
          '</div>' +
          '<input type="range" class="slide-range" id="' + kind + '_slide_range" min="0" max="' + r.maxX + '" value="0" aria-label="拖动拼图">' +
          '<div class="slide-hint">拖到缺口后提交。也可选中下方滑块，用方向键微调。</div>';
        var range = document.getElementById(kind + '_slide_range');
        var piece = document.getElementById(kind + '_slide_piece');
        var stage = box.querySelector('.slide-stage');
        function setSlider(x) {
          var st = captchaState[kind];
          if (!active()) return;
          var max = Number(r.maxX) || 0;
          var val = Math.max(0, Math.min(max, Number(x) || 0));
          val = Math.round(val);
          piece.style.left = (100 * val / r.width) + '%';
          if (range) range.value = String(val);
          st.offset = val; st.moved = true;
        }
        if (range && piece) range.oninput = function () { setSlider(Number(range.value)); };
        if (stage && piece) {
          var drag = null;
          piece.onpointerdown = function (ev) {
            if (!active() || drag || !ev || ev.isPrimary === false || (ev.button !== undefined && ev.button !== 0)) return;
            if (ev.preventDefault) ev.preventDefault();
            var st = captchaState[kind];
            if (!st) return;
            var rect = stage.getBoundingClientRect ? stage.getBoundingClientRect() : null;
            var scale = rect && rect.width ? (r.width / rect.width) : 1;
            drag = { id: ev.pointerId, clientX: Number(ev.clientX) || 0, start: Number(st.offset) || 0, scale: scale };
            if (piece.setPointerCapture && ev.pointerId !== undefined) { try { piece.setPointerCapture(ev.pointerId); } catch (e) { /* ignore */ } }
          };
          piece.onpointermove = function (ev) {
            if (!drag || drag.id !== ev.pointerId || !active()) return;
            if (ev.preventDefault) ev.preventDefault();
            setSlider(drag.start + ((Number(ev.clientX) || 0) - drag.clientX) * drag.scale);
          };
          var endDrag = function (ev) {
            if (!drag || ev.pointerId !== drag.id) return;
            drag = null;
            if (piece.releasePointerCapture && ev.pointerId !== undefined) {
              try { piece.releasePointerCapture(ev.pointerId); } catch (e) { /* 浏览器已释放 */ }
            }
          };
          piece.onlostpointercapture = function (ev) { if (drag && ev.pointerId === drag.id) drag = null; };
          piece.onpointerup = endDrag;
          piece.onpointercancel = endDrag;
        }
      } else {
        captchaState[kind] = { id: r.id, type: 'math' };
        box.classList.remove('slider');
        if (ans) ans.style.display = '';
        box.innerHTML = r.svg;
      }
    }).catch(function () { if (generation === img._generation) img.textContent = '验证码加载失败，请点「换一题」'; });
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
  function showVerifySent(email, note) {
    OPC.session.setVerifying(email, 'link');
    showTab('verify');
    var box = document.getElementById('auth_body');
    box.innerHTML = '<b>请打开邮箱里的确认链接</b>' +
      '<div class="auth-intro">待确认邮箱：<b>' + OPC.esc(email) + '</b>。<br>' +
      OPC.esc(note || '打开邮件里的确认链接，验证完成后回到这里登录。') + '</div>' +
      '<div class="btnrow" style="margin-top:10px"><button type="button" class="btn primary" id="btn_verify_try">等邮件时先体验自动化</button>' +
      '<button type="button" class="btn ghost" id="btn_email_resend">没收到，再发一次</button>' +
      '<button type="button" class="btn ghost" id="btn_email_back">已确认，返回登录</button></div>' +
      '<div id="email_msg" role="status" class="alert" style="display:none;margin-top:8px"></div>';
    var resend = document.getElementById('btn_email_resend');
    function msg(t, k) { var m = document.getElementById('email_msg'); if (!m) return; m.style.display = 'block'; m.className = 'alert ' + (k || 'info'); m.textContent = t; }
    document.getElementById('btn_verify_try').addEventListener('click', function () { openExperience(); });
    document.getElementById('btn_email_back').addEventListener('click', function () {
      showTab('login');
      document.getElementById('login_user').value = email;
      document.getElementById('login_pwd').focus();
    });
    resend.addEventListener('click', function () {
      if (resend.disabled) return;
      resend.disabled = true;
      OPC.apiPost('/api/auth/email/resend', { email: email }).then(function (r) {
        msg((r && r.note) || '已提交重发请求；这不代表邮件已送达。', r && (r.accepted === true || r.mailStatus === 'accepted') ? 'info' : 'warn');
      }).catch(function (e) { msg(OPC.explain(e.code, e.msg), 'danger'); }).finally(function () { resend.disabled = false; });
    });
  }
  function showVerifyEmail(email, note) {
    OPC.session.setVerifying(email);
    showTab('verify');
    var box = document.getElementById('auth_body');
    box.innerHTML = '<b>还差一步：验证邮箱</b>' +
      '<div class="auth-intro">' + OPC.esc(email) + '<br>' + OPC.esc(note || '请填写邮件中的验证码。如果没有收到，可以重新发送。') + '</div>' +
      '<div class="row" style="margin-top:10px;align-items:flex-end">' +
      '<div class="field" style="flex:1"><label for="email_code">6 位验证码</label><input id="email_code" autocomplete="one-time-code" inputmode="numeric" maxlength="6" placeholder="邮箱里那 6 个数字"></div>' +
      '<button type="button" class="btn teal" id="btn_email_verify">验证邮箱</button></div>' +
      '<div class="row" style="margin-top:8px"><button type="button" class="btn ghost sm" id="btn_email_resend">没收到，再发一次</button>' +
      '<button type="button" class="btn ghost sm" id="btn_email_back">用其他账号登录</button></div>' +
      '<div id="email_msg" role="status" class="alert" style="display:none;margin-top:8px"></div>';
    var verify = document.getElementById('btn_email_verify');
    var resend = document.getElementById('btn_email_resend');
    function current() { return document.getElementById('btn_email_verify') === verify; }
    function busy(b) { verify.disabled = resend.disabled = b; }
    document.getElementById('btn_email_back').addEventListener('click', function () { showTab('login'); });
    document.getElementById('email_code').addEventListener('keydown', function (e) { if (e.key === 'Enter') verify.click(); });
    verify.addEventListener('click', function () {
      if (verify.disabled) return;
      var code = OPC.value('email_code');
      if (!/^\d{6}$/.test(code)) { emailMsg('验证码是 6 位数字', 'warn'); return; }
      busy(true);
      OPC.apiPost('/api/auth/email/verify', { email: email, code: code }).then(function (r) {
        if (!current()) return;
        if (!r || !r.ok) { emailMsg('没有确认验证结果，请重试。', 'warn'); return; }
        enterPreview(email);
      }).catch(function (e) { emailMsg(OPC.explain(e.code, e.msg), 'danger'); }).finally(function () { busy(false); });
    });
    resend.addEventListener('click', function () {
      if (resend.disabled) return;
      busy(true);
      OPC.apiPost('/api/auth/email/resend', { email: email }).then(function (r) {
        emailMsg((r && r.note) || '没有确认发送结果，请稍后重试。', r && r.delivered ? 'info' : 'warn');
      }).catch(function (e) { emailMsg(OPC.explain(e.code, e.msg), 'danger'); }).finally(function () { busy(false); });
    });
    function emailMsg(t, k) {
      if (!current()) return;
      var m = document.getElementById('email_msg');
      if (!m) return;
      m.style.display = 'block'; m.className = 'alert ' + (k || 'info'); m.textContent = t;
    }
  }
  function enterPreview(email) {
    OPC.session.setPending(email);
    showTab('pending');
    openExperience();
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

  function enableLinkLogin() {
    var host = document.getElementById('login_link_box');
    if (!host || !isSupabaseAuth() || !securityInfo.emailConfigured || securityInfo.teamConfigured === false || document.getElementById('btn_login_link')) return;
    host.innerHTML = captchaHtml('link') +
      '<button type="button" class="btn ghost" id="btn_login_link">用邮件链接登录</button>';
    var btn = document.getElementById('btn_login_link');
    btn.addEventListener('click', function () {
      if (btn.disabled) return;
      var msg = document.getElementById('login_msg');
      var email = OPC.value('login_user').trim();
      msg.style.display = 'block'; msg.className = 'alert info';
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) { msg.textContent = '请先填写已注册的 GLOBAL 内测邮箱。'; return; }
      if (securityInfo.captchaRequired && !btn._challenged) {
        btn._challenged = true;
        prepareCaptcha('link');
        btn.textContent = '发送登录链接';
        msg.textContent = '先完成上方验证，再发送登录链接。无需填写密码。';
        return;
      }
      var cap = captchaPayload('link');
      if (!cap) { msg.textContent = '请先完成人机验证。'; return; }
      btn.disabled = true;
      msg.textContent = '正在请求登录链接…';
      OPC.apiPost('/api/auth/email/login-link', Object.assign({ email: email }, cap)).then(function (r) {
        if (!r || !r.ok || r.mailStatus !== 'accepted') throw { msg: '暂未确认发信，请重试。' };
        msg.textContent = r.note;
      }).catch(function (err) {
        msg.className = 'alert danger'; msg.textContent = OPC.explain(err.code, err.msg);
      }).finally(function () {
        btn.disabled = false;
        if (document.getElementById('btn_login_link') === btn && btn._challenged) {
          btn._challenged = false;
          btn.textContent = '用邮件链接登录';
          document.getElementById('link_captcha_wrap').style.display = 'none';
        }
      });
    });
  }

  function showTab(tab) {
    // 自足性：外壳可能尚未渲染（首次进入 / 异步探活后才进入），此时先补渲染，
    // 避免"调用方必须先 renderAuth"这种隐式前置条件导致空指针。
    if (!document.getElementById('auth_body')) renderAuth();
    if (tab !== 'verify' && OPC.session.verifying()) OPC.session.setPending('');
    var tabsEl = document.getElementById('auth_tabs');
    if (tabsEl) {
      tabsEl.querySelectorAll('[data-tab]').forEach(function (b) {
        var key = b.getAttribute('data-tab');
        if (key === 'pending') b.hidden = !OPC.session.pending();
        b.classList.toggle('active', key === (tab === 'verify' ? 'register' : tab));
      });
    }
    var body = document.getElementById('auth_body');
    if (!body) return;
    if (tab === 'verify') return;
    if ((tab === 'register' || (tab === 'reset' && !officialSite)) && waitingForConfig(body, tab)) return;
    if (tab === 'login') {
      body.innerHTML =
        '<div class="field"><label for="login_user">邮箱或账号</label><input id="login_user" type="text" autocomplete="username" placeholder="注册时使用的邮箱或账号"></div>' +
        '<div class="field" style="margin-top:10px"><label for="login_pwd">密码</label><input id="login_pwd" type="password" autocomplete="current-password" placeholder="输入密码"></div>' +
        '<div class="btnrow" style="margin-top:14px"><button type="button" class="btn submit" id="btn_login">登 录</button></div>' +
        '<div id="login_link_box" style="margin-top:8px"></div>' +
        '<div id="login_msg" role="alert" class="alert" style="display:none;margin-top:10px"></div>' +
        '<p class="auth-intro">GLOBAL 账号与主站分开。' + (officialSite || isSupabaseAuth() ? '当前仅限获邀内测团队注册；已有 GLOBAL 账号可直接登录，其他访客可使用免费体验区。' : '忘记密码请点「找回密码」。') + '</p>';
      document.getElementById('btn_login').addEventListener('click', doLogin);
      enableLinkLogin();
      var pwd = document.getElementById('login_pwd');
      pwd.addEventListener('keydown', function (e) { if (e.key === 'Enter') doLogin(); });
    } else if (tab === 'experience') {
      body.innerHTML = '<strong>免费体验区</strong>' +
        '<p class="auth-intro">可以反复换样品、检查原图和试算成本。样品不会保存到店铺。正式店铺仅向已开通的 GLOBAL 账号开放。</p>' +
        '<button type="button" class="btn primary" id="experience_login">返回登录 / 注册</button>';
      document.getElementById('experience_login').addEventListener('click', function () { showTab('login'); });
    } else if (tab === 'register') {
      body.innerHTML =
        (isSupabaseAuth() ? '<p class="alert info">当前仅限获邀内测团队注册；未获邀请也可先使用免费体验区，检查原图、试写内容和估算利润。已有账号请直接登录。</p>' : '') +
        '<div class="field"><label for="reg_user">邮箱</label><input id="reg_user" type="email" autocomplete="username" placeholder="用于登录和找回密码"></div>' +
        '<div class="field" style="margin-top:10px"><label for="reg_pwd">密码（至少 6 位）</label><input id="reg_pwd" type="password" autocomplete="new-password" maxlength="200" placeholder="自己想一个，别用生日"></div>' +
        '<div class="field" style="margin-top:10px"><label for="reg_name">店铺名（可以不填）</label><input id="reg_name" type="text" placeholder="例如：小林手作"></div>' +
        '<p class="auth-intro">注册并确认邮箱后，在「等待开通」页查看三档套餐与开通方式；平台负责人核对付款后为你开通账号和对应额度。</p>' +
        (officialSite && securityInfo && !securityInfo.emailConfigured
          ? '<p class="auth-intro" id="reg_note">邮箱验证暂未开启：提交后账号进入待开通状态，平台负责人核对后即可开通正式服务；未开通前可以先免费体验。</p>'
          : '') +
        captchaHtml('reg') +
        '<div class="btnrow" style="margin-top:14px"><button type="button" class="btn submit" id="btn_reg">注 册</button></div>' +
        '<div id="reg_msg" role="alert" class="alert" style="display:none;margin-top:10px"></div>';
      document.getElementById('btn_reg').addEventListener('click', doRegister);
      document.getElementById('reg_pwd').addEventListener('keydown', function (e) { if (e.key === 'Enter') doRegister(); });
      prepareCaptcha('reg');
    } else if (tab === 'reset') {
      renderReset(body);
    } else {
      body.innerHTML = '<div id="pending_box"></div>';
      renderPending();
    }
  }

  /* ---------------------------------------------------------
     找回密码：GLOBAL 独立模式由 Supabase 发送邮件；
     未配置独立账号的站点保留原两步重置码流程。
     --------------------------------------------------------- */
  function renderReset(body) {
    if (waitingForConfig(body, 'reset')) return;
    if (isSupabaseAuth()) {
      body.innerHTML =
        '<p class="auth-intro">仅限 GLOBAL 内测团队邮箱。主站密码不会改变。</p>' +
        '<div class="field"><label for="rs_email">注册时用的邮箱</label>' +
        '<input id="rs_email" type="email" autocomplete="username" placeholder="填写注册邮箱"></div>' +
        captchaHtml('rs') +
        '<div class="btnrow" style="margin-top:12px">' +
        '<button type="button" class="btn primary" id="btn_rs_request">发送找回密码邮件</button></div>' +
        '<div id="rs_tip" class="alert info" style="display:none;margin-top:10px"></div>' +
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
        var request = document.getElementById('btn_rs_request');
        if (request.disabled) return;
        request.disabled = true;
        OPC.apiPost('/api/auth/password-reset/request', Object.assign({ email: em }, cap))
          .then(function (r) {
            tip.style.display = 'block';
            tip.className = 'alert info';
            tip.innerHTML = OPC.esc((r && r.note) || '找回密码请求已受理，受理不代表已送达；请查收邮箱（含垃圾邮件）里的链接设置新密码。');
          })
          .catch(function (e) { if (document.getElementById('btn_rs_request') === request) showResetMsg(OPC.explain(e.code, e.msg), 'danger'); })
          .finally(function () {
            request.disabled = false;
            if (document.getElementById('btn_rs_request') === request) prepareCaptcha('rs');
          });
      });
      return;
    }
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
      var request = document.getElementById('btn_rs_request');
      if (request.disabled) return;
      request.disabled = true;
      OPC.apiPost('/api/auth/password-reset/request', Object.assign({ email: em }, cap))
        .then(function (r) {
          tip.style.display = 'block';
          tip.className = 'alert info';
          tip.innerHTML = OPC.esc((r && r.note) || '如果这个邮箱已经注册，重置码已经生成。请联系平台负责人拿码。');
        })
        .catch(function (e) { if (document.getElementById('btn_rs_request') === request) showResetMsg(OPC.explain(e.code, e.msg), 'danger'); })
        .finally(function () {
          request.disabled = false;
          if (document.getElementById('btn_rs_request') === request) prepareCaptcha('rs');
        });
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
    var btn = document.getElementById('btn_login');
    if (!btn || btn.disabled) return;
    var msg = document.getElementById('login_msg');
    msg.style.display = 'none';
    var u = document.getElementById('login_user').value.trim();
    var p = document.getElementById('login_pwd').value;
    if (!u || !p) { msg.style.display = 'block'; msg.className = 'alert warn'; msg.textContent = '邮箱和密码都要填'; return; }
    btn.disabled = true;
    OPC.apiPost('/api/auth/login', { email: u, password: p }).then(function (res) {
      if (document.getElementById('btn_login') !== btn) return;
      if (!res || !res.ok || !res.user || !res.token) throw { msg: '没有确认登录结果，请重试。' };
      document.getElementById('login_pwd').value = '';
      OPC.session.set(res.token, res.user);
      OPC.session.setPending('');
      if (res.mfa_setup_required) { location.href = '/mfa-setup.html'; return; }
      global.OPCApp.enterApp();
    }).catch(function (e) {
      if (document.getElementById('btn_login') !== btn) return;
      if (e.code === 'MFA_REQUIRED' && e.data && e.data.mfaToken) {
        document.getElementById('login_pwd').value = '';
        showMfaPanel(msg, e.data.mfaToken);
        return;
      }
      if (e.code === 'EMAIL_NOT_VERIFIED') {
        if (isSupabaseAuth()) showVerifySent((e.data && e.data.email) || u, e.msg || '请打开邮箱里的确认链接完成验证。');
        else showVerifyEmail((e.data && e.data.email) || u, e.msg || '邮箱还没验证，请先收验证码完成验证。');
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
    }).finally(function () { btn.disabled = false; });
  }

  function doRegister() {
    var btn = document.getElementById('btn_reg');
    if (!btn || btn.disabled || !securityInfo) return;
    var msg = document.getElementById('reg_msg');
    msg.style.display = 'none';
    var u = document.getElementById('reg_user').value.trim();
    var p = document.getElementById('reg_pwd').value;
    var n = document.getElementById('reg_name').value.trim();
    if (!u || !p) { msg.style.display = 'block'; msg.className = 'alert warn'; msg.textContent = '邮箱和密码都要填'; return; }
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(u)) { msg.style.display = 'block'; msg.className = 'alert warn'; msg.textContent = '邮箱格式不对，检查一下 @ 和后面的域名'; return; }
    if (p.length < 6 || p.length > 200) { msg.style.display = 'block'; msg.className = 'alert warn'; msg.textContent = '请使用 6–200 位密码'; return; }
    var cap = captchaPayload('reg');
    if (cap === null) { msg.style.display = 'block'; msg.className = 'alert warn'; msg.textContent = '请先完成人机验证'; return; }
    btn.disabled = true;
    btn.textContent = '正在创建账号…';
    OPC.apiPost('/api/auth/register', Object.assign({ email: u, password: p, displayName: n }, cap)).then(function (res) {
      if (document.getElementById('btn_reg') !== btn) return;
      if (!res || !res.ok || !res.user) throw { msg: '没有确认注册结果，请重试。' };
      if (res && res.verificationRequired) {
        if (res.authProvider === 'supabase' || isSupabaseAuth()) showVerifySent(u, res.verificationNote);
        else showVerifyEmail(u, res.verificationNote);
        return;
      }
      enterPreview(u);
    }).catch(function (e) {
      if (document.getElementById('btn_reg') !== btn) return;
      msg.style.display = 'block';
      msg.className = 'alert danger';
      msg.textContent = OPC.explain(e.code, e.msg);
      if (e.code === 'EXISTS') {
        var login = document.createElement('button');
        login.type = 'button';
        login.className = 'btn ghost';
        login.id = 'reg_login';
        login.textContent = '用这个账号登录';
        login.addEventListener('click', function () {
          showTab('login');
          document.getElementById('login_user').value = u;
          document.getElementById('login_pwd').focus();
        });
        msg.appendChild(login);
      }
      prepareCaptcha('reg');
    }).finally(function () {
      btn.disabled = false;
      btn.textContent = '注 册';
    });
  }

  function renderPending() {
    var u = OPC.session.pending();
    var box = document.getElementById('pending_box');
    if (!box) return;
    box.innerHTML =
      '<div class="alert info">账号「<b>' + OPC.esc(u || '—') + '</b>」尚未开通正式服务。请确认套餐并联系平台负责人开通，开通后回到本站登录。</div>' +
      '<button type="button" class="btn primary" id="pending_try">免费体验自动化</button>' +
      '<details class="auth-intro"><summary>如何开通正式服务？</summary>' +
      '<div class="open-steps">' +
      '<div class="ostep"><span class="n">1</span><div class="obody">' +
      '<b>确认套餐和服务内容</b>' +
      '<div id="pending_price" class="hint">登录后可在“套餐与用量”查看当前套餐；如需开通或升级，请联系平台负责人。</div>' +
      '<div class="hint">不向个人账户转账；对公付款方式与金额以平台负责人确认的合同/报价为准。</div>' +
      '</div></div>' +
      '<div class="ostep"><span class="n">2</span><div class="obody">' +
      '<b>把付款回单或账号信息发给平台负责人</b>' +
      '<div id="pending_note" class="hint">正在读取联系方式…</div>' +
      '<div class="btnrow" style="margin-top:8px"><button type="button" class="btn ghost sm" id="btn_copy_account">复制我的账号</button></div>' +
      '</div></div>' +
      '<div class="ostep"><span class="n">3</span><div class="obody">' +
      '<b>开通后回来登录</b>' +
      '<div class="hint">负责人核对后为你开通并设置套餐，开通后就能用对应功能；你的商品和账目只有你自己看得到。</div>' +
      '<div class="btnrow" style="margin-top:8px"><button type="button" class="btn teal sm" id="btn_back_login">去登录</button></div>' +
      '</div></div>' +
      '</div></details><button type="button" class="btn ghost" id="pending_login">已开通？返回登录</button>';
    document.getElementById('pending_try').addEventListener('click', openExperience);
    document.getElementById('pending_login').addEventListener('click', function () { showTab('login'); });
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
      if (p) {
        var plans = Array.isArray(cfg.plans) ? cfg.plans : [];
        var planHtml = plans.length ? '<div class="plan-grid" style="margin-top:8px">' + plans.map(function (pl) {
          var pr = pl.price ? ('<b>' + OPC.esc(pl.price.monthly) + ' 元/月</b> · ' + OPC.esc(pl.price.yearly) + ' 元/年') : '按合同报价';
          var lim = pl.limits || {};
          return '<div class="plan-card"><div class="plan-card-head"><h3>' + OPC.esc(pl.label || pl.id) + '</h3><span>' + pr + '</span></div>' +
            '<div class="hint">' + OPC.esc(pl.tagline || '') + '</div>' +
            '<div class="hint">店铺 ' + OPC.esc(lim.stores === undefined ? '—' : lim.stores) + ' · 落地页 ' + OPC.esc(lim.landingPages === undefined ? '—' : lim.landingPages) + ' · 内容分发 ' + OPC.esc(lim.distributionItems === undefined ? '—' : lim.distributionItems) + '</div>' +
            '<ul>' + (pl.services || []).map(function (item) { return '<li>' + OPC.esc(item) + '</li>'; }).join('') + '</ul>' +
            '<div class="hint">' + OPC.esc(pl.notes || '') + '</div></div>';
        }).join('') + '</div>' : '';
        p.innerHTML = (cfg.paymentNote ? '<div class="hint">' + OPC.esc(cfg.paymentNote) + '</div>' : '') + planHtml +
          '<div class="hint">不向个人账户转账；对公付款方式与金额以平台负责人确认的合同/报价为准。</div>';
      }
      if (n) n.textContent = cfg.contactNote || '对公转账后把回单/流水号发给管理员，核对到账后开通。';
    });
  }

  global.OPCAuth = { renderAuth: renderAuth, showTab: showTab, renderPending: renderPending };
})(typeof window !== 'undefined' ? window : globalThis);
