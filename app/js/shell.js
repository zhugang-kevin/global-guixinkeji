/* ============================================================
   shell.js — 桌面应用外壳：导航 / 路由 / 顶栏 / 状态栏 / 命令面板
   ------------------------------------------------------------
   旧前端是"移动端页面堆叠"：每个视图各带一个 header，靠
   "返回仪表盘"按钮互跳，导航不可预期、没有全局位置感。
   本模块实现真正的桌面外壳：
   - 左侧**持久**分组导航（当前项高亮 + 快捷键提示）
   - 顶栏：面包屑 / 全局搜索入口 / 连接状态 / 用户
   - 底部状态栏：真实运行指标（后端、租户、数据量）
   - 命令面板 Ctrl+K：搜索视图与动作
   - 视图状态（当前视图、导航折叠）持久化到 localStorage
   ============================================================ */
(function (global) {
  'use strict';
  var OPC = global.OPC;

  /* ---------------------------------------------------------
     视图注册表：导航结构 = 真实可用模块，不做装饰
     --------------------------------------------------------- */
  var VIEWS = [
    { group: '总览', items: [
      { id: 'dash',       icon: '◧', label: '仪表盘',       key: '1', desc: '做到哪一步、下一步做什么' },
      { id: 'retrospective', icon: '↺', label: '经营复盘',  key: '',  desc: '按真实数据找缺口、原因和下一步动作' },
      { id: 'plan',       icon: '◎', label: '套餐与用量',   key: '',  desc: '查看当前套餐、服务内容和额度使用情况' },
      { id: 'console',    icon: '◉', label: '运行台',       key: '',  desc: '系统在干嘛、AI 用了哪个模型、花了多少钱', platform: true }
    ]},
    { group: '商品与内容', items: [
      { id: 'listings',   icon: '▤', label: '我的商品',     key: '2', desc: '所有商品的存放、改价与上架' },
      { id: 'copy',       icon: '✎', label: '内容工场',     key: '',  desc: '原图建品、商品与博客草稿、搜索预览、问答和推广复盘' },
      { id: 'batchcopy',  icon: '▥', label: '批量内容',     key: '',  desc: '选多个商品，批量生成英文文章、搜索和落地页草稿' },
      { id: 'aivisibility', icon: '◎', label: 'AI 可见度',    key: '',  desc: '按商品真实资料检查地域、答案与 AI 引用准备度' },
      { id: 'blog',       icon: '▦', label: '博客',         key: '',  desc: '筛选店铺文章，找出值得补充的内容' },
      { id: 'landing',    icon: '▤', label: '落地页',       key: '',  desc: '选行业模板、填资料、生成并发布落地页' },
      { id: 'distribution', icon: '◈', label: '内容分发',   key: '',  desc: '把内容拆成多平台版本与排期' },
      { id: 'factory',    icon: '✦', label: '写商品介绍',   key: '3', desc: '把中文产品写成外国人看得懂的介绍' },
      { id: 'ai',         icon: '◆', label: '文案润色',     key: '4', desc: '让 AI 帮你改写，改了什么都有记录' }
    ]},
    { group: '贸易与履约', items: [
      { id: 'stores',     icon: '⌂', label: '我的店铺',     key: '',  desc: '一个平台可以有多家店，商品、订单、销量按店算' },
      { id: 'delivery',   icon: '◫', label: '建店交付',     key: '',  desc: '客户需求、自动检查、页面生成、上线门禁', both: true },
      { id: 'growth',     icon: '↗', label: '增长工作台',   key: '',  desc: '今天先做哪条咨询、哪款商品、哪份内容' },
      { id: 'logistics',  icon: '⇄', label: '发货与物流',   key: '5', desc: '算运费、记单号、查货到哪了' },
      { id: 'customs',    icon: '▣', label: '出口报关',     key: '6', desc: '把货合法送出中国需要的单据' },
      { id: 'settlement', icon: '¥', label: '收款与结汇',   key: '7', desc: '国外收到的钱，怎么变成人民币' }
    ]},
    { group: '更多工具', collapsed: true, items: [
      { id: 'select',     icon: '◎', label: '选品诊断',     key: '',  desc: '先算清楚这个品值不值得做' },
      { id: 'preflight',  icon: '◇', label: '出海预评估',   key: '',  desc: '产品能不能做出海项目：货源、成本、合规一起看' },
      { id: 'flowYiwu',   icon: '⇄', label: '义乌：报价流程', key: '', desc: '商品档案 → 混装询价 → 配置报价 → 买方确认' },
      { id: 'flowShenzhen', icon: '⌁', label: '深圳：规格确认', key: '', desc: '商品规格 → 询价拆解 → 兼容条件 → 变更影响' },
      { id: 'nodes',      icon: '⇅', label: '生意上下游',   key: '8', desc: '货源、商品、成交、回款一条线看清' },
      { id: 'rpa',        icon: '⚙', label: '自动跟单',     key: '9', desc: '一次设置，自动走完发货到结算' },
      { id: 'changes',    icon: '✎', label: '操作记录',     key: '',  desc: '谁在什么时候改了什么，事后查得到', platform: true },
      { id: 'eco',        icon: '◈', label: '经营数据体检', key: '0', desc: '数据是否完整、有没有出错', both: true },
      { id: 'support',    icon: '?', label: '学习与问答',   key: '',  desc: '怎么做生意，遇到问题怎么解决' }
    ]},
    { group: '平台管理', items: [
      { id: 'admin',      icon: '★', label: '平台管理',     key: '',  desc: '管理入驻商家、套餐、收款方式与安全状态（仅平台负责人）', superadmin: true, platform: true }
    ]}
  ];
  function allViews() {
    var out = [];
    VIEWS.forEach(function (g) { g.items.forEach(function (v) { out.push(v); }); });
    return out;
  }
  function visibleToUser(v, u) {
    if (u && u.authProvider === 'shopify' && (v.id === 'delivery' || v.id === 'console' || v.id === 'changes')) return false;
    if (v.both) return true;
    var platformUser = !!(u && u.role === 'superadmin');
    return platformUser ? !!v.platform : !v.platform;
  }
  function visibleViews() {
    var u = OPC.session.user();
    return allViews().filter(function (v) { return visibleToUser(v, u); });
  }
  function canSeeView(id) {
    var v = findView(id);
    return !!(v && visibleToUser(v, OPC.session.user()));
  }
  function findView(id) {
    var hit = null;
    VIEWS.forEach(function (g) {
      g.items.forEach(function (v) { if (v.id === id) hit = v; });
    });
    return hit;
  }

  /* ---------------------------------------------------------
     状态
     --------------------------------------------------------- */
  var state = {
    view: OPC.lsGet('opc.view') || 'dash',
    navCollapsed: OPC.lsGet('opc.navCollapsed') === '1',
    renderers: {}      // id -> function(container)
  };

  var els = {};

  function mount(shell) {
    els = shell;
    buildNav();
    applyNavState();
    bindTopbar();
    bindGlobalKeys();
    OPC.bindDelegates(document);
    return state;
  }

  function applyNavState() {
    var app = els.app;
    if (!app) return;
    app.classList.toggle('nav-collapsed', state.navCollapsed);
    var btn = els.navToggle;
    if (btn) {
      btn.innerHTML = state.navCollapsed ? '»' : '«';
      btn.setAttribute('aria-label', state.navCollapsed ? '展开导航' : '收起导航');
      btn.title = state.navCollapsed ? '展开导航' : '收起导航（Ctrl+B）';
    }
  }

  function buildNav() {
    var host = els.nav;
    if (!host) return;
    var b = OPC.brand ? OPC.brand() : { mark: '贸', title: '外贸系统', logo: '/assets/logo-300.png', subtitle: '国际贸易独立站' };
    var co = OPC.company ? OPC.company() : '规芯科技';
    var embedded = !!(global.OPCEmbedded && OPCEmbedded.state && OPCEmbedded.state.embedded);
    var brandTitle = embedded ? 'Guixin Connector' : b.title;
    var brandSub = embedded ? 'Guixin Technology' : co;
    var prevScroll = host.querySelector('.nav-scroll');
    var scrollTop = prevScroll ? prevScroll.scrollTop : 0;
    var html = '<div class="nav-brand"><div class="mark"><img data-brand-logo src="' + OPC.esc(b.logo || '/assets/logo-300.png') + '" alt=""></div><div class="txt">' +
      '<b>' + OPC.esc(brandTitle) + '</b><span data-company-name>' + OPC.esc(brandSub) + '</span></div></div>';
    html += '<div class="nav-scroll">';
    var nu = OPC.session.user();
    VIEWS.forEach(function (g) {
      var items = g.items.filter(function (v) { return visibleToUser(v, nu); });
      if (!items.length) return;
      var cur = items.some(function (v) { return v.id === state.view; });
      var open = !g.collapsed || cur;
      if (g.collapsed) {
        html += '<div class="nav-group collapsible" data-navgroup="' + OPC.esc(g.group) + '">' +
          '<button type="button" class="nav-group-title nav-group-toggle" data-toggle-group="' + OPC.esc(g.group) + '" aria-expanded="' + (open ? 'true' : 'false') + '">' +
          OPC.esc(g.group) + '<span class="chev">' + (open ? '▾' : '▸') + '</span></button>' +
          '<div class="nav-group-items"' + (open ? '' : ' hidden') + '>';
      } else {
        html += '<div class="nav-group"><div class="nav-group-title">' + OPC.esc(g.group) + '</div><div class="nav-group-items">';
      }
      items.forEach(function (v) {
        html += '<button type="button" class="nav-item" data-view="' + OPC.esc(v.id) + '" title="' +
          OPC.esc(v.label + '（' + (v.key ? 'Ctrl+' + v.key : '无快捷键') + '）') + '">' +
          '<span class="ico">' + v.icon + '</span><span class="lbl">' + OPC.esc(v.label) + '</span>' +
          (v.key ? '<span class="kbd-hint">⌃' + v.key + '</span>' : '') + '</button>';
      });
      html += '</div></div>';
    });
    html += '</div>';
    html += '<div class="nav-foot">' +
      '<button type="button" class="btn" id="nav_toggle" aria-label="收起或展开导航" title="收起或展开导航">«</button>' +
      '<button type="button" class="btn" data-act="cmd.open" title="命令面板（Ctrl+K）"><span class="ico">⌘</span><span class="lbl">命令</span></button>' +
      '<button type="button" class="btn" data-act="logout" title="退出登录"><span class="ico">⏻</span><span class="lbl">退出</span></button>' +
      '</div>';
    host.innerHTML = html;
    var nextScroll = host.querySelector('.nav-scroll');
    if (nextScroll && scrollTop) nextScroll.scrollTop = scrollTop;

    host.querySelectorAll('[data-view]').forEach(function (b) {
      b.addEventListener('click', function () { navigate(b.getAttribute('data-view')); });
    });
    host.querySelectorAll('[data-toggle-group]').forEach(function (b) {
      b.addEventListener('click', function () {
        var wrap = b.parentElement;
        var items = wrap && wrap.querySelector('.nav-group-items');
        if (!items) return;
        var willOpen = items.hasAttribute('hidden');
        if (willOpen) items.removeAttribute('hidden'); else items.setAttribute('hidden', '');
        var chev = b.querySelector('.chev');
        if (chev) chev.textContent = willOpen ? '▾' : '▸';
        b.setAttribute('aria-expanded', willOpen ? 'true' : 'false');
      });
    });
    var tg = host.querySelector('#nav_toggle');
    if (tg) tg.addEventListener('click', toggleNav);
  }

  function ensureGroupOpen(viewId) {
    for (var i = 0; i < VIEWS.length; i++) {
      var g = VIEWS[i];
      if (!g.collapsed) continue;
      if (!g.items.some(function (v) { return v.id === viewId; })) continue;
      var wrap = els.nav && els.nav.querySelector('[data-navgroup="' + g.group + '"]');
      if (!wrap) return;
      var items = wrap.querySelector('.nav-group-items');
      if (items && items.hasAttribute('hidden')) {
        items.removeAttribute('hidden');
        var b = wrap.querySelector('.nav-group-toggle');
        if (b) { b.setAttribute('aria-expanded', 'true'); var c = b.querySelector('.chev'); if (c) c.textContent = '▾'; }
      }
      return;
    }
  }

  function toggleNav() {
    state.navCollapsed = !state.navCollapsed;
    OPC.lsSet('opc.navCollapsed', state.navCollapsed ? '1' : '0');
    applyNavState();
  }

  function bindTopbar() {
    var logoutBtn = document.getElementById('btn_logout_top');
    if (logoutBtn) logoutBtn.addEventListener('click', function () { logout(); });
    if (els.omni) {
      els.omni.addEventListener('click', openCommand);
      els.omni.addEventListener('keydown', function (e) {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openCommand(); }
      });
    }
    if (els.conn) els.conn.addEventListener('click', refreshConn);
    if (els.userChip) els.userChip.addEventListener('click', openUserMenu);
    if (els.navToggle2) els.navToggle2.addEventListener('click', toggleNav);
  }

  /* ---------------------------------------------------------
     路由
     --------------------------------------------------------- */
  function navigate(viewId, opts) {
    var v = findView(viewId);
    if (!v) return;
    var u = OPC.session.user();
    if (!visibleToUser(v, u)) {
      OPC.toastWarn(v.platform ? '这个页面只有平台负责人能进' : '这个页面在商家账号里使用');
      return;
    }
    state.view = viewId;
    OPC.lsSet('opc.view', viewId);
    ensureGroupOpen(viewId);
    markActive(viewId);
    var fn = state.renderers[viewId];
    var host = els.content;
    if (!host) return;
    if (!fn) {
      host.innerHTML = '<div class="card"><div class="body"><div class="alert warn">「' +
        OPC.esc(v.label) + '」这个页面暂时还打不开。</div></div></div>';
      return;
    }
    try {
      host.scrollTop = 0;
      fn(host);
    } catch (e) {
      host.innerHTML = '<div class="card"><div class="body"><div class="alert danger">这个页面显示出了问题：' +
        OPC.esc(e && (e.msg || e.message) ? (e.msg || e.message) : String(e)) + '　请刷新页面重试；一直这样请联系平台负责人。</div></div></div>';
      OPC.toastErr('页面显示异常');
    }
    if (!opts || !opts.silent) updateTopbar();
  }

  function refresh() {
    var fn = state.renderers[state.view];
    var host = els.content;
    if (!fn || !host) return false;
    try { fn(host); return true; }
    catch (e) {
      host.innerHTML = '<div class="card"><div class="body"><div class="alert danger">这个页面显示出了问题：' +
        OPC.esc(e && (e.msg || e.message) ? (e.msg || e.message) : String(e)) + '　请刷新页面重试；一直这样请联系平台负责人。</div></div></div>';
      return false;
    }
  }

  function markActive(viewId) {
    if (!els.nav) return;
    els.nav.querySelectorAll('[data-view]').forEach(function (b) {
      b.classList.toggle('active', b.getAttribute('data-view') === viewId);
      if (b.getAttribute('data-view') === viewId) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
    });
  }

  function updateTopbar() {
    var v = findView(state.view);
    if (els.title) els.title.textContent = v ? v.label : '';
    if (els.subtitle) els.subtitle.textContent = v ? v.desc : '';
    var u = OPC.session.user();
    if (els.userName) els.userName.textContent = u ? (u.displayName || u.username) : '';
    if (els.userAvatar) els.userAvatar.textContent = u ? (u.displayName || u.username).slice(0, 1) : '';
    if (els.docTitle) {
      try { document.title = (v ? v.label + ' · ' : '') + (OPC.brand ? OPC.brand().fullTitle : '外贸系统 · 国际贸易独立站'); } catch (e) { }
    }
  }

  function refreshConn() {
    OPC.checkApi().then(function (ok) {
      paintConn(ok);
      if (!ok) OPC.toastErr('系统没有响应，请确认主程序已经打开');
    });
  }

  function paintConn(ok) {
    if (!els.conn) return;
    els.conn.innerHTML = '<span class="dot ' + (ok ? 'on' : 'off') + '"></span>' +
      (ok ? '系统运行正常' : '系统未启动');
    els.conn.title = ok ? '一切正常（点击可重新检查）' : '系统没有响应，点击重试';
  }

  function openUserMenu() {
    var u = OPC.session.user();
    if (!u) return;
    function datesHtml(x) {
      var act = x && x.authorized ? ((x.activatedAt || x.authorizedAt) ? OPC.fmtDate(x.activatedAt || x.authorizedAt) : '未记录') : '尚未激活';
      var exp = '—';
      if (x && x.authorized) {
        if (!x.expiresAt) exp = '长期';
        else if (x.expired) exp = OPC.fmtDate(x.expiresAt) + '（已到期）';
        else exp = OPC.fmtDate(x.expiresAt) + (x.daysLeft !== null && x.daysLeft !== undefined ? '（剩 ' + x.daysLeft + ' 天）' : '');
      }
      return '激活日期：<b>' + OPC.esc(act) + '</b><br>服务到期日：<b>' + OPC.esc(exp) + '</b>';
    }
    var html = '<div style="font-size:13px;line-height:1.9">' +
      '<div><b>' + OPC.esc(u.displayName || u.username) + '</b> <span class="muted">@' + OPC.esc(u.username) + '</span></div>' +
      '<div class="muted">身份：' + OPC.esc(u.role === 'superadmin' ? '平台负责人' : '商家') + '</div>' +
      '<div class="muted" id="user_plan_dates">' + datesHtml(u) + '</div>' +
      '<div class="muted" id="sess_ttl">登录状态：已登录</div></div>';
    var h = OPC.openModal({
      title: '我的账号',
      body: html,
      actions: [
        { label: '修改密码', kind: 'ghost', onClick: function (hh) { hh.close(); openPasswordModal(); } },
        { label: '退出登录', kind: 'danger', onClick: function (hh) { hh.close(); logout(); } }
      ]
    });
    // 会话有效期与账号日期来自服务端（平台负责人续期后无需重新登录即可看到最新日期）
    OPC.apiGet('/api/auth/session').then(function (r) {
      var box = document.getElementById('sess_ttl');
      if (box && r && r.ok && r.session) {
        box.textContent = '登录状态：已登录（约 ' + r.session.ttlMinutes + ' 分钟后过期，届时请重新登录）';
      }
      if (r && r.ok && r.user) {
        OPC.session.updateUser(r.user);
        var dates = document.getElementById('user_plan_dates');
        if (dates) dates.innerHTML = datesHtml(r.user);
        updateTopbar();
      }
    }).catch(function () { /* 服务端不可达时保留默认文案 */ });
    return h;
  }

  function openPasswordModal() {
    var html =
      '<div class="field"><label>当前密码</label><input id="pwd_old" type="password" autocomplete="current-password"></div>' +
      '<div class="field" style="margin-top:10px"><label>新密码（6–200 位）</label><input id="pwd_new" type="password" autocomplete="new-password"></div>' +
      '<div class="field" style="margin-top:10px"><label>确认新密码</label><input id="pwd_new2" type="password" autocomplete="new-password"></div>' +
      '<div id="pwd_msg" class="muted" style="margin-top:10px"></div>';
    return OPC.openModal({
      title: '修改登录密码',
      body: html,
      actions: [
        { label: '取消', kind: 'ghost', onClick: function (hh) { hh.close(); } },
        { label: '确认修改', kind: 'teal', onClick: function (hh) {
          var oldP = OPC.value('pwd_old'), n1 = OPC.value('pwd_new'), n2 = OPC.value('pwd_new2');
          var msg = document.getElementById('pwd_msg');
          function say(t) { if (msg) msg.textContent = t; }
          if (!oldP || !n1) return say('请填写当前密码与新密码');
          if (n1 !== n2) return say('两次输入的新密码不一致');
          if (n1.length < 6) return say('新密码至少 6 位');
          OPC.apiPost('/api/auth/password', { oldPassword: oldP, newPassword: n1 })
            .then(function (r) {
              if (!r || !r.ok) return say('没有改成：' + OPC.explain(r && r.code, r && r.msg));
              hh.close();
              // 本地存的用户状态也要更新：否则刷新后仍会按「临时密码」继续提醒
              try {
                var u0 = OPC.session.user() || {};
                u0.mustChangePassword = false;
                OPC.session.set(OPC.session.get(), u0);
              } catch (e) { /* 存储不可用时忽略，服务端状态才是准的 */ }
              OPC.toastOk('密码已修改；其它设备上的登录已失效');
            })
            .catch(function (e) { say('没有改成：' + OPC.explain(e && e.code, e && e.msg)); });
        } }
      ]
    });
  }

  function showLogin() {
    if (OPC.realtime) OPC.realtime.stop();
    state.view = 'dash';
    OPC.lsSet('opc.view', 'dash');
    if (global.OPCViews && global.OPCViews.onLogout) global.OPCViews.onLogout();
    if (els.app) els.app.classList.add('hidden');
    if (els.content) els.content.innerHTML = '';
    buildNav();
    setStatus([]);
    updateTopbar();
    if (global.OPCAuth) {
      global.OPCAuth.renderAuth();
      global.OPCAuth.showTab('login');
    }
  }

  function logout() {
    // 会话是持久化的（服务端落盘 + 12h 滑动续期），
    // 所以退出必须**显式通知服务端吊销令牌**，否则令牌在服务端仍然有效，
    // 光清本地 localStorage 是不够的。
    var p = OPC.apiPost('/api/auth/logout', {})
      .catch(function () { return null; });     // 后端不可达时也要能退出
    p.then(function () {
      OPC.session.clear();
      showLogin();
    });
  }

  /* ---------------------------------------------------------
     全局键盘
     --------------------------------------------------------- */
  function bindGlobalKeys() {
    document.addEventListener('keydown', function (e) {
      if (!OPC.session.get()) return;
      var tag = (e.target && e.target.tagName || '').toLowerCase();
      var typing = tag === 'input' || tag === 'textarea' || tag === 'select' || (e.target && e.target.isContentEditable);

      if (e.ctrlKey && e.key.toLowerCase() === 'k') { e.preventDefault(); openCommand(); return; }
      if (e.ctrlKey && e.key.toLowerCase() === 'b') { e.preventDefault(); toggleNav(); return; }
      if (e.ctrlKey && e.key.toLowerCase() === 'i') { e.preventDefault(); openCommand(); return; }
      if (typing) return;

      // 数字快捷键：Ctrl+1..9/0 切视图
      if (e.ctrlKey && /^[0-9]$/.test(e.key)) {
        var v = allViews().filter(function (x) { return x.key === e.key; })[0];
        if (v) { e.preventDefault(); navigate(v.id); }
        return;
      }
      // 单键：g 后接 d（Go to dashboard）
      if (e.key === 'g') {
        var once = function (ev) {
          document.removeEventListener('keydown', once, true);
          if (ev.key === 'd') { ev.preventDefault(); navigate('dash'); }
        };
        document.addEventListener('keydown', once, true);
        setTimeout(function () { document.removeEventListener('keydown', once, true); }, 1200);
      }
    });
  }

  /* ---------------------------------------------------------
     命令面板（Ctrl+K）
     --------------------------------------------------------- */
  var cmdk = null;
  function openCommand() {
    if (cmdk) return;
    var back = document.createElement('div');
    back.className = 'cmdk-back';
    back.innerHTML = '<div class="cmdk" role="dialog" aria-modal="true" aria-label="命令面板">' +
      '<input type="text" placeholder="想做什么？输入就能找到（Esc 关闭）" aria-label="搜索功能">' +
      '<div class="list"></div></div>';
    var input = back.querySelector('input');
    var list = back.querySelector('.list');

    var actions = visibleViews().map(function (v) {
      return { label: v.label, group: '去哪儿', icon: v.icon, run: function () { navigate(v.id); } };
    });
    actions.push({ label: '检查系统状态', group: '操作', icon: '◉', run: refreshConn });
    actions.push({ label: '收起 / 展开导航', group: '操作', icon: '«', run: toggleNav });
    actions.push({ label: '修改登录密码', group: '操作', icon: '⚿', run: function () { openPasswordModal(); } });
    actions.push({ label: '退出登录', group: '操作', icon: '⏻', run: function () { logout(); } });

    var active = 0;
    function paint(q) {
      var needle = (q || '').toLowerCase();
      var hits = actions.filter(function (a) {
        return !needle || a.label.toLowerCase().indexOf(needle) >= 0 || a.group.toLowerCase().indexOf(needle) >= 0;
      });
      if (active >= hits.length) active = 0;
      if (!hits.length) { list.innerHTML = '<div class="empty">没有匹配项</div>'; return; }
      list.innerHTML = hits.map(function (a, i) {
        return '<div class="item' + (i === active ? ' active' : '') + '" data-cmd="' + i + '">' +
          '<span class="ico">' + a.icon + '</span><span>' + OPC.esc(a.label) + '</span>' +
          '<span class="group">' + OPC.esc(a.group) + '</span></div>';
      }).join('');
      list.querySelectorAll('[data-cmd]').forEach(function (el) {
        el.addEventListener('click', function () {
          var a = hits[Number(el.getAttribute('data-cmd'))];
          close(); if (a) a.run();
        });
      });
    }
    function close() {
      if (back.parentNode) back.parentNode.removeChild(back);
      cmdk = null;
      document.removeEventListener('keydown', onKey, true);
    }
    function onKey(e) {
      if (e.key === 'Escape') { e.preventDefault(); close(); return; }
      var hits = list.querySelectorAll('.item');
      if (e.key === 'ArrowDown') { e.preventDefault(); active = Math.min(active + 1, hits.length - 1); paint(input.value); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); active = Math.max(active - 1, 0); paint(input.value); }
      else if (e.key === 'Enter') {
        e.preventDefault();
        var el = list.querySelectorAll('.item')[active];
        if (el) el.click();
      }
    }
    input.addEventListener('input', function () { active = 0; paint(input.value); });
    back.addEventListener('mousedown', function (e) { if (e.target === back) close(); });
    document.addEventListener('keydown', onKey, true);
    document.body.appendChild(back);
    cmdk = back;
    paint('');
    setTimeout(function () { try { input.focus(); } catch (e) { } }, 0);
  }

  /* ---------------------------------------------------------
     状态栏：真实指标
     --------------------------------------------------------- */
  function setStatus(items) {
    if (!els.status) return;
    els.status.innerHTML = (items || []).map(function (it) {
      return '<span class="sb">' + OPC.esc(it.k) + ' <b>' + OPC.esc(it.v) + '</b></span>';
    }).join('');
  }

  function register(id, fn) { state.renderers[id] = fn; }

  global.OPCShell = {
    VIEWS: VIEWS, allViews: allViews, findView: findView,
    mount: mount, navigate: navigate, markActive: markActive, refresh: refresh,
    updateTopbar: updateTopbar, paintConn: paintConn, refreshConn: refreshConn,
    rebuildNav: buildNav,
    canSeeView: canSeeView,
    openCommand: openCommand, openPasswordModal: openPasswordModal, setStatus: setStatus, register: register,
    logout: logout, showLogin: showLogin, toggleNav: toggleNav,
    state: state
  };
})(typeof window !== 'undefined' ? window : globalThis);
