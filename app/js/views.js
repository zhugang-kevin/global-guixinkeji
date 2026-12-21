/* ============================================================
   views.js — 各业务页面（桌面版）
   ------------------------------------------------------------
   全部页面遵守同一套结构：
     ① 页头（标题 + 一句人话说明 + 主操作）
     ② 指标条（真实数据，不写死）
     ③ 工作卡（表单 / 表格）
   语言约定：界面只出现做生意的人看得懂的话，不出现技术词。
   技术名词一律翻译成「这对你的生意意味着什么」。
   所有表格统一走 OPCTable；所有写操作走 OPC.apiPost；
   所有渲染值经 OPC.esc；所有动作经 data-act 事件委托。
   ============================================================ */
(function (global) {
  'use strict';
  var OPC = global.OPC, T = global.OPCTable, Shell = global.OPCShell;

  /* ---------------------------------------------------------
     业务状态
     --------------------------------------------------------- */
  var S = {
    factory: { batch: [], lastSingle: null, editing: null, signoff: {} },
    listings: { rows: [], filter: { storeId: '', platform: '', status: '', from: '', to: '', sort: 'date' } },
    stores: { platforms: [], rows: [], unassigned: { products: 0, orders: 0 },
      filter: { storeId: '', platform: '', orderStatus: '', from: '', to: '', sort: 'date' } },
    ratecard: null,
    delivery: { list: [], selected: '', intakeOwner: '', themePackages: [] }
  };

  function pageHead(title, desc, actionsHtml) {
    return '<div class="page-head"><div><h1>' + OPC.esc(title) + '</h1>' +
      '<div class="desc">' + desc + '</div></div>' +
      '<div class="actions">' + (actionsHtml || '') + '</div></div>';
  }
  function card(title, desc, bodyHtml, toolsHtml) {
    return '<div class="card"><header><h2>' + OPC.esc(title) + '</h2>' +
      (desc ? '<span class="desc">' + desc + '</span>' : '') +
      (toolsHtml ? '<div class="tools">' + toolsHtml + '</div>' : '') +
      '</header><div class="body' + (toolsHtml ? ' tight' : '') + '">' + bodyHtml + '</div></div>';
  }
  function kpi(label, val, sub, mod) {
    return '<div class="kpi ' + (mod || '') + '"><div class="label">' + OPC.esc(label) + '</div>' +
      '<div class="val">' + OPC.esc(val) + '</div><div class="sub">' + (sub || '') + '</div></div>';
  }
  function field(label, inner, hint, span) {
    return '<div class="field' + (span ? ' span' + span : '') + '"><label>' + OPC.esc(label) + '</label>' +
      inner + (hint ? '<div class="hint">' + hint + '</div>' : '') + '</div>';
  }
  function input(id, ph, type) {
    return '<input id="' + id + '" type="' + (type || 'text') + '" placeholder="' + OPC.esc(ph || '') + '">';
  }
  function select(id, opts, ph) {
    return '<select id="' + id + '">' + (ph ? '<option value="">' + OPC.esc(ph) + '</option>' : '') +
      opts.map(function (o) {
        var v = Array.isArray(o) ? o[0] : o;
        var l = Array.isArray(o) ? o[1] : o;
        return '<option value="' + OPC.esc(v) + '">' + OPC.esc(l) + '</option>';
      }).join('') +
      '</select>';
  }
  function btn(label, act, kind, arg) {
    return '<button type="button" class="btn ' + (kind || '') + '" data-act="' + OPC.esc(act) + '"' +
      (arg !== undefined ? ' data-arg="' + OPC.esc(arg) + '"' : '') + '>' + OPC.esc(label) + '</button>';
  }
  function platformOptions(selected) {
    var list = S.stores.platforms || [];
    if (!list.length) return '<option value="">（平台清单加载中…）</option>';
    return list.map(function (p) {
      return '<option value="' + OPC.esc(p.id) + '"' + (p.id === selected ? ' selected' : '') + '>' + OPC.esc(p.label) + '</option>';
    }).join('');
  }
  function storePlatformOptions(selected) {
    var list = (S.stores.platforms || []).filter(function (p) { return p.id === 'Shopify'; });
    if (!list.length) list = [{ id: 'Shopify', label: 'Shopify' }];
    return list.map(function (p) {
      return '<option value="' + OPC.esc(p.id) + '"' + (p.id === selected || !selected ? ' selected' : '') + '>' + OPC.esc(p.label) + '</option>';
    }).join('');
  }
  function ledgerPlatformOptions(selected) {
    var used = { Shopify: true };
    (S.stores.rows || []).forEach(function (s) { if (s.platform) used[s.platform] = true; });
    if (selected) used[selected] = true;
    var list = (S.stores.platforms || []).filter(function (p) { return used[p.id]; });
    if (!list.length) return storePlatformOptions(selected);
    return list.map(function (p) {
      return '<option value="' + OPC.esc(p.id) + '"' + (p.id === selected ? ' selected' : '') + '>' + OPC.esc(p.label) + '</option>';
    }).join('');
  }
  function platformLabel(id) {
    var hit = (S.stores.platforms || []).filter(function (p) { return p.id === id; })[0];
    return hit ? hit.label : (id || '—');
  }
  function storeOptions(selected, withAll) {
    var rows = S.stores.rows || [];
    var html = withAll ? '<option value="">全部店铺</option>' : '<option value="">不归店（先不选）</option>';
    html += rows.map(function (s) {
      return '<option value="' + OPC.esc(s.id) + '"' + (s.id === selected ? ' selected' : '') + '>' +
        OPC.esc(s.name) + '（' + OPC.esc(s.platformLabel || s.platform) + '）</option>';
    }).join('');
    return html;
  }
  function loadStoresCache() {
    return OPC.apiGet('/api/platforms').then(function (p) {
      if (p && p.platforms) S.stores.platforms = p.platforms;
      return OPC.apiGet('/api/stores');
    }).then(function (r) {
      if (r) {
        S.stores.rows = r.stores || [];
        S.stores.unassigned = r.unassigned || { products: 0, orders: 0 };
      }
      return r;
    });
  }
  function el(tag, html) { var e = document.createElement(tag); e.innerHTML = html; return e; }

  function statusPill(s) {
    var map = { draft: ['warn', '还没上架'], listed: ['ok', '在卖'], archived: ['', '已下架'] };
    var m = map[s] || ['', s || '—'];
    return '<span class="pill ' + m[0] + '">' + OPC.esc(m[1]) + '</span>';
  }
  var SHOPIFY_JOB_STATUS = {
    queued: '排队中', running: '正在上传', manual_review: '待人工核对', approval_expired: '审批已失效',
    awaiting_credentials: '待核对店铺授权', awaiting_media: '待处理图片', needs_reconciliation: '待核对远端状态',
    published: '已发布', published_stale: '远端已发布待核对', verified: '已核验', failed: '失败', blocked: '已阻断'
  };
  function jobStatusLabel(s) { return SHOPIFY_JOB_STATUS[s] || s || '—'; }
  function statusPillText(s) {
    var map = { draft: '还没上架', listed: '在卖', archived: '已下架' };
    return map[s] || s || '—';
  }
  /* 把一组数字说成人话，不把原始结构摊到界面上 */
  function noteMetrics(m) {
    var parts = [];
    Object.keys(m || {}).forEach(function (k) {
      if (['gmvUsd', 'gmvByCurrency', 'gmvCurrency', 'mixedCurrency'].indexOf(k) >= 0) return;
      parts.push(k + '：' + m[k]);
    });
    if (m && m.gmvByCurrency) parts.push('成交额：' + moneyByCurrency(m.gmvByCurrency, m.gmvUsd));
    return parts.length ? parts.join('，') : '暂时没有数字';
  }
  function moneyText(amount, currency) {
    var cur = String(currency || 'USD').toUpperCase();
    var n = Number(amount) || 0;
    return cur + ' ' + (Math.round(n * 100) / 100).toFixed(2);
  }
  function moneyByCurrency(byCurrency, fallbackUsd) {
    var map = byCurrency || {};
    var keys = Object.keys(map);
    if (!keys.length) return '$' + (Math.round((Number(fallbackUsd) || 0) * 100) / 100).toFixed(2);
    if (keys.length === 1) return moneyText(map[keys[0]], keys[0]);
    return keys.map(function (k) { return moneyText(map[k], k); }).join(' / ') + '（多币种未折算）';
  }
  /* 预览结果按行展示，用户能一眼看懂 */
  function prettyPreview(rows) {
    if (!rows) return '';
    if (!Array.isArray(rows)) return String(rows);
    return rows.slice(0, 20).map(function (r, i) {
      if (r && typeof r === 'object') {
        return '第 ' + (i + 1) + ' 行：' + Object.keys(r).map(function (k) { return k + ' ' + r[k]; }).join('，');
      }
      return String(r);
    }).join('\n');
  }

  /* =========================================================
     页面 1：仪表盘（贸易导向：做到哪一步 / 下一步做什么）
     ========================================================= */
  function safeGet(path) {
    return OPC.apiGet(path).then(function (r) { return r; }).catch(function () { return null; });
  }

  function viewDash(host) {
    host.innerHTML = pageHead('仪表盘',
      '先看下一步该做什么；做完的会打勾。所有状态都来自你的真实数据。',
      btn('学习与问答', 'go.support', 'ghost') + btn('内容工场', 'go.copy', 'teal'));

    host.appendChild(el('div', '<div class="trade-hero" id="dash_hero"><div class="th-main"><small>下一步</small><h2 id="dash_next_title">读取中…</h2><p id="dash_next_desc"></p><div class="th-meta" id="dash_meta"></div></div>' +
      '<div class="th-side" id="dash_next_cta"></div></div>'));

    host.appendChild(el('div', '<div class="trade-progress" id="dash_progress"></div>'));
    host.appendChild(el('div', '<div class="trade-steps" id="dash_steps"></div>'));

    host.appendChild(el('div', '<div class="grid g4" id="dash_kpis" style="margin-top:14px">' +
      kpi('我的商品', '—', '读取中…') + kpi('结算单', '—', '读取中…') +
      kpi('累计回款', '—', '读取中…') + kpi('报关 / 待发', '—', '读取中…') + '</div>'));

    host.appendChild(el('div', '<div class="grid g2" style="margin-top:14px">' +
      '<div class="card"><header><h2>已完成</h2><span class="desc" id="dash_done_n"></span></header><div class="body" id="dash_done"></div></div>' +
      '<div class="card"><header><h2>还差这些</h2><span class="desc" id="dash_todo_n"></span></header><div class="body" id="dash_todo"></div></div>' +
      '</div>'));

    host.appendChild(el('div', '<div class="card" style="margin-top:14px" id="dash_integrations_card"><header><h2>服务接入中心</h2><span class="desc">平台统一接入 + 商家凭证 + 外部审批进度，全部如实展示</span></header><div class="body" id="dash_integrations">正在读取各服务接入状态…</div></div>'));

    host.appendChild(el('div', '<div class="card" style="margin-top:14px"><header><h2>快捷入口</h2></header><div class="body"><div class="dash-links">' +
      [['我的商品', 'listings'], ['内容工场', 'copy'], ['博客', 'blog'], ['文案润色', 'ai'], ['我的店铺', 'stores'], ['建店交付', 'delivery'], ['增长工作台', 'growth'], ['学习与问答', 'support']]
        .map(function (p) { return '<button type="button" class="dash-link" data-act="go.' + p[1] + '"><span>' + OPC.esc(p[0]) + '</span><b>→</b></button>'; }).join('') +
      '</div></div></div>'));

    host.appendChild(el('div', '<div class="company-foot" id="dash_company"></div>'));
    loadDashCompany();
    loadDash();
  }


  function renderIntegrationCenter(res) {
    var box = document.getElementById('dash_integrations');
    if (!box) return;
    if (!res || !res.ok || !Array.isArray(res.services)) {
      box.innerHTML = '<div class="alert warn" style="margin:0">服务接入中心暂不可用，请稍后刷新重试。</div>';
      return;
    }
    var sm = res.summary || {};
    var stateClass = function (st) { return (st === 'ready' || st === 'available' || st === 'connected' || st === 'verified' || st === 'configured') ? 'ok' : ((st === 'manual_fallback' || st === 'pending_verification' || st === 'action_required') ? 'warn' : 'info'); };
    var rows = (res.services || []).map(function (x) {
      var actions = x.actionView ? '<button type="button" class="btn ghost sm" data-act="go.' + OPC.esc(x.actionView) + '">' + OPC.esc(x.actionLabel || '去处理') + '</button>' : '';
      var guide = (x.guide || []).map(function (g) { return '<li>' + OPC.esc(g) + '</li>'; }).join('');
      return '<div style="border:1px solid var(--line,#d9e0da);border-radius:10px;padding:12px;margin-bottom:8px">' +
        '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">' +
        '<div><b>' + OPC.esc(x.name) + '</b> <span class="pill ' + stateClass(x.state) + '">' + OPC.esc(x.stateLabel || x.state) + '</span> ' +
        '<span class="hint">' + OPC.esc(x.group || '') + ' · ' + (x.scope === 'platform' ? '平台统一接入' : '商家自助接入') + '</span></div>' + actions + '</div>' +
        '<div class="hint" style="margin-top:6px">' + OPC.esc(x.description || '') + '</div>' +
        (x.externalRequirement ? '<div class="hint" style="margin-top:4px"><b>外部条件：</b>' + OPC.esc(x.externalRequirement) + '</div>' : '') +
        (guide ? '<ul style="margin:6px 0 0 18px;line-height:1.7;font-size:12.5px">' + guide + '</ul>' : '') + '</div>';
    }).join('');
    box.innerHTML = '<div class="alert info" style="margin:0 0 10px"><div><b>接入概览</b>　共 ' + OPC.esc(String(sm.total || 0)) + ' 项服务；已可用的 ' + OPC.esc(String(sm.ready || 0)) +
      ' 项；待配置/待验证 ' + OPC.esc(String(sm.actionRequired || 0)) + ' 项；待官方审核或资质 ' + OPC.esc(String(sm.externalPending || 0)) + ' 项。' +
      '未配置或待审核的服务不会被写成已接入。</div></div>' + rows +
      '<div class="hint" style="margin-top:8px">' + OPC.esc(res.note || '') + '</div>';
  }

  function loadDashCompany() {
    OPC.guard(OPC.apiGet('/api/config/public', { auth: false })).then(function (c) {
      var box = document.getElementById('dash_company');
      if (!box) return;
      var l = (c && c.legal) || {};
      var co = l.companyName || (OPC.company ? OPC.company() : '规芯科技');
      var logo = (OPC.brand && OPC.brand().logo) || '/assets/logo-300.png';
      var brandFull = (OPC.brand && OPC.brand().fullTitle) || '外贸系统 · 国际贸易独立站';
      var icp = l.icpNo || '待备案';
      box.innerHTML =
        '<div class="cf-brand"><img src="' + OPC.esc(logo) + '" alt=""><div><b>' + OPC.esc(co) + '</b><span>' + OPC.esc(brandFull) + '</span></div></div>' +
        '<div class="cf-meta">' +
        '<span>官网：' + OPC.esc(l.domain || 'guixinkeji.cn') + '</span>' +
        '<a href="https://beian.miit.gov.cn/" target="_blank" rel="noopener">ICP备案号：' + OPC.esc(icp) + '</a>' +
        (l.contactEmail ? '<a href="mailto:' + OPC.esc(l.contactEmail) + '">' + OPC.esc(l.contactEmail) + '</a>' : '<span>联系邮箱待配置</span>') +
        '<a href="/about.html" target="_blank" rel="noopener">关于我们</a>' +
        '<a href="/privacy.html" target="_blank" rel="noopener">隐私政策</a>' +
        '<a href="/terms.html" target="_blank" rel="noopener">用户协议</a>' +
        '</div>';
    });
  }

  function loadDash() {
    var u = OPC.session.user();
    var target = document.getElementById('dash_hero');
    Promise.all([
      safeGet('/api/dashboard/kpi'),
      safeGet('/api/stores'),
      safeGet('/api/onboarding/progress'),
      safeGet('/api/ai/status'),
      safeGet('/api/shopify/delivery'),
      OPC.refreshSession ? OPC.refreshSession() : Promise.resolve(null),
      safeGet('/api/services/integration-center')
    ]).then(function (all) {
      if (!target || target !== document.getElementById('dash_hero')) return;
      var kres = all[0] || {}, sres = all[1] || {}, pg = all[2] || {}, ares = all[3] || {}, dres = all[4] || {};
      var freshUser = all[5] || OPC.session.user() || u;
      var k = kres.kpi || {};
      var stores = sres.stores || [];
      var validProgress = pg.ok && Array.isArray(pg.steps) && pg.steps.length && pg.overall && Number.isFinite(pg.overall.percent);
      var steps = validProgress ? pg.steps : [];
      var overall = pg.overall || { percent: 0, color: 'red', label: '待启动 · 需重点完善' };
      var next = pg.next || null;
      var nextStep = next ? (steps.filter(function (s) { return s.key === next.key; })[0] || null) : null;
      var done = steps.filter(function (s) { return s.done; });
      var todo = steps.filter(function (s) { return !s.done; });

      var pr = document.getElementById('dash_progress');
      if (pr && !validProgress) pr.innerHTML = '<p role="alert">入驻进度暂不可用，没有更改你的记录。</p>';
      if (pr && validProgress) {
        pr.innerHTML =
          '<div class="qprog-head"><b>入驻进度 ' + OPC.esc(overall.percent) + '% · 已完成 ' + done.length + '/' + steps.length + ' 步</b>' +
          '<span class="qband qband-' + OPC.esc(overall.color) + '">' + OPC.esc(overall.label) + '</span></div>' +
          '<div class="qprog-bar" role="progressbar" aria-label="入驻完成质量" aria-valuemin="0" aria-valuemax="100" aria-valuenow="' + Number(overall.percent) + '"><span class="qbg-' + OPC.esc(overall.color) + '" style="width:' + Number(overall.percent || 0) + '%"></span></div>' +
          '<div class="qprog-legend">颜色代表完成质量：100% 绿色 · 80–99% 蓝绿色 · 50–79% 橙色 · 50% 以下红色。每一步补齐到 100% 才算完成；不代表销量或盈利。</div>';
      }
      var metaEl = document.getElementById('dash_meta');
      if (metaEl) {
        var uname = (freshUser && (freshUser.displayName || freshUser.username)) || '你';
        var isAuthorized = !!(freshUser && freshUser.authorized);
        var activated = freshUser && (freshUser.activatedAt || freshUser.authorizedAt);
        var activatedText = !isAuthorized ? '尚未激活' : (activated ? OPC.fmtDate(activated) : '未记录');
        var expiresText = '—';
        if (isAuthorized) {
          if (!freshUser.expiresAt) expiresText = '长期有效';
          else if (freshUser.expired) expiresText = OPC.fmtDate(freshUser.expiresAt) + '（已到期）';
          else expiresText = OPC.fmtDate(freshUser.expiresAt) + (freshUser.daysLeft !== null && freshUser.daysLeft !== undefined ? '（剩 ' + freshUser.daysLeft + ' 天）' : '');
        }
        metaEl.innerHTML = '<span class="dash-account-name">' + OPC.esc(uname) + '</span> · ' +
          '<span class="dash-account-date" data-account-date="activated">激活日期：<b>' + OPC.esc(activatedText) + '</b></span> · ' +
          '<span class="dash-account-date" data-account-date="expires">到期日期：<b>' + OPC.esc(expiresText) + '</b></span>';
      }

      var heroT = document.getElementById('dash_next_title');
      var heroD = document.getElementById('dash_next_desc');
      var heroC = document.getElementById('dash_next_cta');
      if (!validProgress || (!next && overall.percent !== 100)) {
        if (heroT) heroT.textContent = '正在等待进度数据';
        if (heroD) heroD.textContent = '暂时无法核对下一步，请重新读取。';
        if (heroC) {
          heroC.innerHTML = '<button type="button" class="btn primary" id="dash_retry">重新读取进度</button>';
          document.getElementById('dash_retry').addEventListener('click', loadDash);
        }
      } else if (next) {
        if (heroT) heroT.textContent = next.title;
        if (heroD) heroD.textContent = nextStep && nextStep.missing && nextStep.missing.length
          ? nextStep.missing.join('；')
          : (nextStep && nextStep.description) || '按下一步引导继续完善。';
        if (heroC) {
          heroC.innerHTML = btn(next.label || '去完成 →', 'go.' + next.view, 'primary') +
            (!stores.length && global.OPCExperience ? '<button type="button" class="btn ghost" id="dash_try">先用样品试一遍</button>' : '');
          var demo = heroC.querySelector('#dash_try');
          if (demo) demo.addEventListener('click', global.OPCExperience.open);
        }
      } else {
        if (heroT) heroT.textContent = '入驻流程全部完成';
        if (heroD) heroD.textContent = '继续保持：按经营复盘看真实数据，找出下一步最值得做的事。';
        if (heroC) heroC.innerHTML = btn('打开经营复盘', 'go.retrospective', 'primary');
      }

      var stepsBox = document.getElementById('dash_steps');
      if (stepsBox) {
        stepsBox.innerHTML = steps.map(function (s) {
          var isNext = next && s.key === next.key;
          var missingHtml = (s.missing || []).slice(0, 2).map(function (m) { return '<span class="step-miss">' + OPC.esc(m) + '</span>'; }).join('');
          return '<button type="button" class="step-card ' + (s.done ? 'done' : (isNext ? 'next' : 'todo')) + '" data-act="go.' + OPC.esc(s.nextAction && s.nextAction.view || 'dash') + '">' +
            '<span class="step-no qdot qbg-' + OPC.esc(s.color) + '" aria-hidden="true"></span>' +
            '<span class="step-t">' + OPC.esc(s.title) + '</span>' +
            '<span class="qband qband-' + OPC.esc(s.color) + '">' + OPC.esc(s.percent) + '% · ' + OPC.esc(s.label) + '</span>' +
            '<span class="step-d">' + OPC.esc(s.description) + '</span>' +
            (missingHtml ? '<span class="step-missing">' + missingHtml + '</span>' : '') +
            '<span class="step-go">' + OPC.esc((s.nextAction && s.nextAction.label) || (s.done ? '查看 →' : '去做 →')) + '</span>' +
            '</button>';
        }).join('');
      }

      var kh = document.getElementById('dash_kpis');
      var kOk = !!(kres && kres.ok && kres.kpi);
      if (kh) kh.innerHTML = kOk ?
        (kpi('我的商品', k.listingsTotal || 0, '在卖 ' + ((k.listingsByStatus || {}).listed || 0) + ' · 草稿 ' + ((k.listingsByStatus || {}).draft || 0)) +
        kpi('结算单', k.settlements || 0, '累计 ' + (k.settlements || 0) + ' 笔') +
        kpi('累计回款', '¥' + Math.round(k.cnyNet || 0).toLocaleString('zh-CN'), '国外回款换成人民币后的净额', 'money') +
        kpi('报关 / 待发', (k.customsBatches || 0) + ' / ' + (k.pendingShipments || 0), '已报关单数 / 待发货数', (k.pendingShipments || 0) > 0 ? 'todo' : '')) :
        (kpi('我的商品', '—', '读取失败，请刷新重试', 'danger') + kpi('结算单', '—', '读取失败，请刷新重试', 'danger') +
        kpi('累计回款', '—', '读取失败，请刷新重试', 'danger') + kpi('报关 / 待发', '—', '读取失败，请刷新重试', 'danger'));

      var dn = document.getElementById('dash_done'), dt = document.getElementById('dash_todo');
      if (dn) dn.innerHTML = !validProgress ? '待核对' : done.length
        ? done.map(function (s) { return '<div class="dash-row done"><span class="tick">✓</span><b>' + OPC.esc(s.title) + '</b><span class="sub">' + OPC.esc(s.percent + '% · ' + s.label) + '</span><button type="button" class="btn ghost sm" data-act="go.' + OPC.esc(s.nextAction && s.nextAction.view || 'dash') + '">查看</button></div>'; }).join('')
        : '<p class="hint">还没完成任何一步。从上面的「下一步」开始。</p>';
      if (dt) dt.innerHTML = !validProgress ? '待核对' : todo.length
        ? todo.map(function (s) { return '<div class="dash-row todo"><span class="tick">○</span><b>' + OPC.esc(s.title) + '</b><span class="sub">' + OPC.esc((s.missing || []).join('；') || s.description) + '</span><button type="button" class="btn ghost sm" data-act="go.' + OPC.esc(s.nextAction && s.nextAction.view || 'dash') + '">' + OPC.esc((s.nextAction && s.nextAction.label) || '去做 →') + '</button></div>'; }).join('')
        : '<p class="hint">全部阶段已完成。有新任务时这里会出现提醒。</p>';
      var dnn = document.getElementById('dash_done_n'), dtn = document.getElementById('dash_todo_n');
      if (dnn) dnn.textContent = validProgress ? done.length + ' 步' : '—';
      if (dtn) dtn.textContent = validProgress ? todo.length + ' 步' : '—';

      renderIntegrationCenter(all[6]);

      Shell.setStatus([
        { k: '当前', v: '仪表盘' },
        { k: '账号', v: (u && u.username) || '-' },
        { k: '入驻进度', v: overall.percent + '%' },
        { k: '商品', v: String(k.listingsTotal || 0) }
      ]);
    });
  }

  /* =========================================================
     运行台：系统在干嘛 + AI 费用（全部来自真实记录）
     ========================================================= */
  function fmtMoney(n) {
    if (n === null || n === undefined || isNaN(Number(n))) return '—';
    var v = Number(n);
    if (v === 0) return '¥0';
    return '¥' + (v < 1 ? v.toFixed(4) : v.toFixed(2));
  }

  function viewConsole(host) {
    host.innerHTML = pageHead('运行台',
      '系统现在在干嘛、AI 用了哪个模型、花了多少钱。数字全部来自真实运行记录；没接通就如实显示未接通。',
      btn('刷新', 'act.console.reload', 'ghost'));

    host.appendChild(el('div', '<div class="grid g4" id="con_kpis">' +
      kpi('模型状态', '—', '读取中…') + kpi('AI 累计花费', '—', '读取中…') + kpi('已处理请求', '—', '读取中…') + kpi('系统运行', '—', '读取中…') + '</div>'));

    host.appendChild(el('div', '<div class="card" style="margin-top:14px"><header><h2>AI 模型与费用</h2></header><div class="body" id="con_ai">正在读取…</div></div>'));
    host.appendChild(el('div', '<div class="card"><header><h2>最近 AI 使用记录</h2></header><div class="body tight" id="con_runs"></div></div>'));
    host.appendChild(el('div', '<div class="card"><header><h2>系统最近收到的请求</h2><span class="desc">真实请求日志（最近 30 条）</span></header><div class="body tight" id="con_reqs"></div></div>'));

    loadConsole();
  }

  function loadConsole() {
    Promise.all([safeGet('/api/ai/status'), safeGet('/api/system/health'), safeGet('/api/system/requests?n=30')]).then(function (all) {
      var a = all[0] || {}, h = all[1] || {}, r = all[2] || {};
      var st = a.status || {};
      var runs = a.runs || [];
      var keyOk = a.key_required === false && (st.activeProvider || 'rules') !== 'rules';
      var obs = h.observability || {};
      var counters = obs.counters || {};
      var totalReq = 0;
      for (var k in counters) if (k.indexOf('http.') === 0) totalReq += (counters[k] || 0);
      var upMs = NaN;
      try { upMs = new Date(obs.ts || Date.now()) - new Date(obs.startedAt || 0); } catch (e) { /* ignore */ }
      var upDays = (isFinite(upMs) && upMs > 0) ? (upMs / 86400000) : NaN;
      var costSum = 0, tokens = 0, counted = 0;
      runs.forEach(function (x) {
        if (typeof x.costCny === 'number') { costSum += x.costCny; counted += 1; }
        var u = x.usage || {};
        var tk = (typeof u.totalTokens === 'number') ? u.totalTokens : ((u.promptTokens || 0) + (u.completionTokens || 0));
        if (tk) tokens += tk;
      });
      var kh = document.getElementById('con_kpis');
      if (kh) kh.innerHTML =
        kpi('模型状态', keyOk ? ((st.minimax && st.minimax.name) || st.activeProvider) : '未接通',
          keyOk ? ('模型 ' + ((st.minimax && st.minimax.model) || '—')) : '去门户「模型接入」配置', keyOk ? '' : 'todo') +
        kpi('AI 累计花费', fmtMoney(counted ? costSum : null), counted ? ('按记录合计（' + counted + ' 条有成本）') : '没有带费用的使用记录', 'money') +
        kpi('已处理请求', totalReq || '—', '服务启动以来累计') +
        kpi('系统运行', isFinite(upDays) ? (upDays >= 1 ? upDays.toFixed(1) + ' 天' : Math.max(1, Math.round(upMs / 3600000)) + ' 小时') : '—', '自服务启动');

      var aiBox = document.getElementById('con_ai');
      if (aiBox) {
        var rows = '';
        rows += '<div class="con-line"><span class="k">状态</span><span class="v">' + (keyOk ? '<span class="pill ok">已接通</span>' : '<span class="pill warn">未接通</span>') + '</span></div>';
        rows += '<div class="con-line"><span class="k">服务商 / 模型</span><span class="v">' + OPC.esc((st.minimax && st.minimax.name) || st.activeProvider || '—') + ' / ' + OPC.esc((st.minimax && st.minimax.model) || '—') + '</span></div>';
        rows += '<div class="con-line"><span class="k">凭证来源</span><span class="v">' + (st.source === 'key-vault' ? '规芯门户 Key 金库（你自己的 Key）' : (st.source === 'env' ? '本地测试环境变量' : '无')) + '</span></div>';
        rows += '<div class="con-line"><span class="k">用量记录</span><span class="v">' + runs.length + ' 次使用 · 合计 ' + tokens + ' tokens</span></div>';
        if (!keyOk) rows += '<div class="alert warn" style="margin-top:8px">还没有接通你自己的模型 Key（DeepSeek 等）。请到 <a href="https://guixinkeji.cn/portal.html" target="_blank" rel="noopener">规芯门户「模型接入」</a> 录入并测试后，回到这里即可使用。</div>';
        rows += '<p class="hint" style="margin-top:8px">' + OPC.esc(st.note || '') + '</p>';
        aiBox.innerHTML = rows;
      }

      var runsBox = document.getElementById('con_runs');
      if (runsBox) {
        T.mountTable(runsBox, {
          id: 'con-runs', rows: runs, emptyText: '还没有 AI 使用记录。在内容工场或文案润色里用一次，这里就会出现。',
          searchPlaceholder: '搜服务商或模型…',
          columns: [
            { key: 'createdAt', label: '时间', render: function (x) { return '<span class="mono">' + OPC.esc(OPC.fmtDateTime ? OPC.fmtDateTime(x.createdAt) : String(x.createdAt || '').slice(0, 19)) + '</span>'; } },
            { key: 'kind', label: '用途', render: function (x) { return OPC.esc(x.kind === 'copy' ? (x.type + ' / ' + x.field + ' / ' + x.mode) : (x.listingId ? '商品 ' + x.listingId : '—')); } },
            { key: 'provider', label: '服务商', render: function (x) { return OPC.esc(x.provider || '—'); } },
            { key: 'model', label: '模型', render: function (x) { return OPC.esc(x.model || '—'); } },
            { key: 'aiVerified', label: '真用 AI', render: function (x) { return x.aiVerified ? '<span class="pill ok">是</span>' : '<span class="pill">否</span>'; } },
            { key: 'tokens', label: 'Tokens', align: 'num', render: function (x) { var u = x.usage || {}; var tk = (typeof u.totalTokens === 'number') ? u.totalTokens : ((u.promptTokens || 0) + (u.completionTokens || 0)); return tk ? String(tk) : '—'; } },
            { key: 'costCny', label: '费用', align: 'num', render: function (x) { return fmtMoney(x.costCny); } }
          ]
        });
      }

      var reqBox = document.getElementById('con_reqs');
      if (reqBox) {
        var reqs = (r.requests || []).slice().reverse();
        T.mountTable(reqBox, {
          id: 'con-reqs', rows: reqs, emptyText: '还没有请求记录。',
          searchPlaceholder: '搜路径…',
          columns: [
            { key: 'ts', label: '时间', render: function (x) { return '<span class="mono">' + OPC.esc(String(x.ts || '').replace('T', ' ').slice(0, 19)) + '</span>'; } },
            { key: 'method', label: '方法', render: function (x) { return '<span class="mono">' + OPC.esc(x.method) + '</span>'; } },
            { key: 'path', label: '路径', render: function (x) { return '<span class="mono">' + OPC.esc(x.path) + '</span>'; } },
            { key: 'status', label: '状态', render: function (x) { return '<span class="pill ' + (x.status < 300 ? 'ok' : (x.status < 400 ? 'info' : (x.status < 500 ? 'warn' : 'no'))) + '">' + OPC.esc(x.status) + '</span>'; } },
            { key: 'ms', label: '耗时(ms)', align: 'num' }
          ]
        });
      }
    });
  }

  /* =========================================================
     页面 2：我的商品
     ========================================================= */
  function viewListings(host) {
    host.innerHTML = pageHead('我的商品',
      '你所有商品的存放处。可以按店铺、平台、状态和日期筛，还能看每个商品卖了多少件。',
      btn('管理店铺', 'go.stores', 'ghost') + btn('写新商品', 'go.factory', 'teal') + btn('刷新', 'act.listings.reload', 'ghost'));

    host.appendChild(el('div', '<div class="card"><header><h2>商品清单</h2>' +
      '<span class="desc" id="lst_count"></span></header><div class="body">' +
      '<div class="form-grid c4">' +
      field('哪家店', '<select id="lf_store">' + storeOptions(S.listings.filter.storeId, true) + '</select>') +
      field('哪个平台', '<select id="lf_platform"><option value="">全部平台</option>' + ledgerPlatformOptions(S.listings.filter.platform) + '</select>') +
      field('上架状态', '<select id="lf_status">' +
        '<option value="">全部状态</option>' +
        '<option value="draft"' + (S.listings.filter.status === 'draft' ? ' selected' : '') + '>还没上架</option>' +
        '<option value="listed"' + (S.listings.filter.status === 'listed' ? ' selected' : '') + '>在卖</option>' +
        '<option value="archived"' + (S.listings.filter.status === 'archived' ? ' selected' : '') + '>已下架</option>' +
        '</select>') +
      field('排序', '<select id="lf_sort">' +
        '<option value="date"' + (S.listings.filter.sort !== 'sales' ? ' selected' : '') + '>最新建立</option>' +
        '<option value="sales"' + (S.listings.filter.sort === 'sales' ? ' selected' : '') + '>销量从高到低</option>' +
        '</select>') +
      field('从哪天起', '<input id="lf_from" type="date" value="' + OPC.esc(S.listings.filter.from || '') + '">') +
      field('到哪天', '<input id="lf_to" type="date" value="' + OPC.esc(S.listings.filter.to || '') + '">') +
      field('操作', '<div class="row">' + btn('按这个筛', 'act.listings.filter', 'teal') + btn('清空条件', 'act.listings.reset', 'ghost') + '</div>', '', 2) +
      '</div>' +
      '<div class="hint" id="lst_hint" style="margin-top:8px">Shopify 商品需双签后提交真实刊登任务；其余平台的“上架”是本地台账状态。</div>' +
      '<div class="row" style="margin-top:8px;align-items:center;gap:8px;flex-wrap:wrap">' +
      '<a class="btn ghost sm" href="/downloads/demo-catalog-template.xlsx" download>下载商品表格模板</a>' +
      '<label class="btn ghost sm" for="lst_import_file">导入 Excel 商品</label>' +
      '<input type="file" id="lst_import_file" accept=".xlsx" style="display:none">' +
      btn('导入供应商链接', 'act.listings.importUrl', 'ghost sm') +
      btn('批量自动上架', 'act.listings.autoPublish', 'teal sm') +
      '<span class="hint" id="lst_import_msg" role="status">导入后先成为商品草稿；自动上架需勾选确认，并在店铺设置开启自动发布。</span></div>' +
      '</div><div id="lst_priorities"></div><div class="body tight" id="lst_tbl"></div></div>' +
      '<div class="card"><header><h2>Shopify 刊登任务</h2></header><div class="body" id="sh_jobs">正在读取…</div></div>'));

    loadListings();
    var imp = document.getElementById('lst_import_file');
    if (imp) imp.onchange = function () {
      var file = imp.files && imp.files[0];
      if (!file) return;
      var msg = document.getElementById('lst_import_msg');
      var storeId = OPC.value('lf_store') || (S.listings.filter && S.listings.filter.storeId) || '';
      if (msg) msg.textContent = '正在读取并导入 ' + file.name + ' …';
      var reader = new FileReader();
      reader.onload = function () {
        OPC.apiPost('/api/listing/import', { fileBase64: String(reader.result || ''), fileName: file.name, storeId: storeId }).then(function (res) {
          var text = (res && res.msg) || '导入完成';
          if (res && res.errors && res.errors.length) {
            text += '；未导入：' + res.errors.slice(0, 3).map(function (e) {
              return '第 ' + e.line + ' 行 ' + ((e.errors || []).map(function (x) { return x.msg; }).join('、'));
            }).join('；');
          }
          if (msg) msg.textContent = text;
          if (res && res.imported) { OPC.toastOk('已导入 ' + res.imported + ' 条商品草稿'); loadListings(); }
          else OPC.toastWarn(text);
        }).catch(function (e) { if (msg) msg.textContent = '导入失败：' + ((e && (e.msg || e.message)) || '请检查文件后重试'); });
      };
      reader.readAsDataURL(file);
      imp.value = '';
    };
  }
  function openSupplierImportModal() {
    var storeId = OPC.value('lf_store') || (S.listings.filter && S.listings.filter.storeId) || '';
    OPC.openModal({
      title: '导入供应商商品链接', wide: true,
      body: '<p class="hint">只解析公开商品页里的标题、描述、图片和价格；需要登录、验证码或反爬时不会绕过，可把页面 HTML 粘贴到下方兜底。导入结果是待核对的商品草稿，不会自动发布。</p>' +
        field('商品链接', '<input id="sup_url" placeholder="https://…">') +
        field('或粘贴页面 HTML（可选）', '<textarea id="sup_html" rows="5" placeholder="在商品页查看源代码后粘贴部分/全部 HTML"></textarea>') +
        '<div class="hint">当前目标店铺：' + (storeId ? '已选择商品清单里的店铺' : '未选择，可在商品清单先选「哪家店」；也可先保存为未归店草稿') + '</div>',
      actions: [{ label: '取消', kind: 'ghost' }, { label: '解析并保存草稿', kind: 'primary', onClick: function (h) {
        var url = OPC.value('sup_url').trim();
        var html = OPC.value('sup_html');
        if (!url && !html.trim()) { OPC.toastWarn('请粘贴商品链接或页面 HTML'); return; }
        OPC.guard(OPC.apiPost('/api/listing/import-url', { url: url, html: html, storeId: storeId })).then(function (res) {
          if (!res || !res.ok) return;
          h.close();
          var warns = (res.parsed && res.parsed.warnings || []).slice(0, 3).join('；');
          OPC.toastOk('已保存商品草稿' + (warns ? '（' + warns + '）' : ''));
          loadListings();
        }).catch(function (e) { OPC.toastErr(OPC.explain(e && e.code, e && e.msg)); });
      } }]
    });
  }
  function openBatchAutoPublish() {
    var storeId = OPC.value('lf_store') || (S.listings.filter && S.listings.filter.storeId) || '';
    if (!storeId) { OPC.toastWarn('请先在「哪家店」里选择一个 Shopify 店铺，再点批量自动上架'); return; }
    var rows = (S.listings.rows || []).filter(function (r) { return r.platform === 'Shopify' && r.storeId === storeId && r.status === 'draft'; });
    if (!rows.length) { OPC.toastWarn('当前筛选下没有这个店的草稿商品'); return; }
    var ids = rows.slice(0, 50).map(function (r) { return r.id; });
    OPC.openModal({
      title: '批量自动上架确认', wide: true,
      body: '<p class="hint">将对当前店铺的 <b>' + ids.length + '</b> 个草稿商品逐个检查标题、描述、价格、图片和规则红线，通过后生成自动签收记录并进入 Shopify 队列；不通过的商品保持草稿并列出原因。</p>' +
        field('上架方式', '<select id="ap_mode"><option value="publish">自动上架并对买家发布（需店铺已开启自动发布）</option><option value="draft">仅自动提交为 Shopify 草稿</option></select>') +
        '<label style="display:block;margin-top:10px"><input id="ap_confirm" type="checkbox"> 我明确确认无人值守批量自动上架，并理解系统会在通过检查后按上述方式提交 Shopify</label>' +
        '<p class="hint">内容改动、红线命中或店铺未开启自动发布时不会强行发布。</p>',
      actions: [{ label: '取消', kind: 'ghost' }, { label: '确认执行', kind: 'primary', onClick: function (h) {
        var confirmBox = document.getElementById('ap_confirm'); if (!confirmBox || !confirmBox.checked) { OPC.toastWarn('请先勾选确认无人值守批量自动上架'); return; }
        var mode = OPC.value('ap_mode');
        OPC.guard(OPC.apiPost('/api/automation/batch-publish', { storeId: storeId, listingIds: ids, confirmed: true, publish: mode === 'publish' })).then(function (res) {
          if (!res || !res.ok) return;
          h.close();
          var bad = (res.results || []).filter(function (x) { return !x.ok; }).slice(0, 3).map(function (x) { return x.code || x.msg; }).join('；');
          OPC.toastOk('自动上架完成：入队 ' + res.queued + '，未通过 ' + res.failed + (bad ? '（' + bad + '）' : ''));
          loadListings();
        }).catch(function (e) { OPC.toastErr(OPC.explain(e && e.code, e && e.msg)); });
      } }]
    });
  }
  function listingFilterQuery() {
    var f = S.listings.filter;
    var p = [];
    if (f.storeId) p.push('storeId=' + encodeURIComponent(f.storeId));
    if (f.platform) p.push('platform=' + encodeURIComponent(f.platform));
    if (f.status) p.push('productStatus=' + encodeURIComponent(f.status));
    if (f.from) p.push('from=' + encodeURIComponent(f.from));
    if (f.to) p.push('to=' + encodeURIComponent(f.to));
    if (f.sort) p.push('sort=' + encodeURIComponent(f.sort));
    return p.length ? ('?' + p.join('&')) : '';
  }
  function loadListings() {
    OPC.guard(OPC.apiGet('/api/shopify/jobs')).then(function (res) {
      var box = document.getElementById('sh_jobs'); if (!box || !res) return;
      var jobs = (res.jobs || []).slice().reverse();
      var draw = function (a) {
        var head = '';
        if (a && a.needsAttention) {
          head = '<div class="alert warn" style="margin-bottom:8px">有 <b>' + (a.counts.blocked || 0) + '</b> 个任务需要处理，<b>' + (a.counts.drifted || 0) + '</b> 个已发布商品有远端变化。' +
            '<button type="button" class="btn ghost sm" data-act="act.shopify.drift" style="margin-left:8px">检查远端变化</button></div>';
        }
        box.innerHTML = head + (jobs.length ? jobs.map(function (j) {
          var acts = '';
          if (j.status !== 'published') {
            acts += j.paused ? btn('恢复', 'act.shopify.resume', 'ghost sm', j.id) : btn('暂停', 'act.shopify.pause', 'ghost sm', j.id);
            if (['awaiting_credentials', 'needs_reconciliation', 'awaiting_media', 'manual_review', 'approval_expired', 'published_stale'].indexOf(j.status) >= 0) {
              acts += btn('重试', 'act.shopify.retry', 'teal sm', j.id);
            }
          }
          return '<div class="row" style="margin:6px 0;align-items:center;gap:6px;flex-wrap:wrap"><b>' + OPC.esc(j.handle || j.listingId) + '</b>' +
            '<span class="pill">' + OPC.esc(jobStatusLabel(j.status)) + '</span>' +
            (j.paused ? '<span class="pill warn">已暂停</span>' : '') +
            (j.drift ? '<span class="pill no">远端' + OPC.esc(j.drift) + '</span>' : '') +
            '<span class="hint">' + OPC.esc(j.lastError || '') + '</span>' +
            '<span class="row" style="gap:6px;margin-left:auto">' + acts + '</span></div>';
        }).join('') : '<p class="hint">还没有 Shopify 刊登任务。</p>');
      };
      OPC.apiGet('/api/shopify/jobs/alerts').then(function (a) { draw(a); }).catch(function () { draw(null); });
    });
    OPC.guard(loadStoresCache()).then(function () {
      var st = document.getElementById('lf_store');
      if (st) st.innerHTML = storeOptions(S.listings.filter.storeId, true);
      var pf = document.getElementById('lf_platform');
      if (pf) pf.innerHTML = '<option value="">全部平台</option>' + ledgerPlatformOptions(S.listings.filter.platform);
      return OPC.apiGet('/api/stores/overview' + listingFilterQuery());
    }).then(function (res) {
      if (!res) return;
      var rows = res.products || [];
      S.listings.rows = rows;
      var box = document.getElementById('lst_tbl');
      if (!box) return;
      var priorities = document.getElementById('lst_priorities');
      if (priorities) priorities.innerHTML = S.listings.filter.sort === 'sales' && global.OPCEditorial
        ? global.OPCEditorial.reviewQueue(rows) : '';
      T.mountTable(box, {
        id: S.listings.filter.sort === 'sales' ? 'listings-sales' : 'listings',
        keepOrder: true,
        rows: rows,
        emptyText: '这个条件下没有商品',
        searchPlaceholder: '搜商品名、店铺、平台或标签…',
        columns: [
          { key: 'title', label: '商品名', render: function (r) { return '<b>' + OPC.esc(r.title) + '</b>'; } },
          { key: 'storeName', label: '哪家店', render: function (r) { return r.storeName ? OPC.esc(r.storeName) : '<span class="pill warn">未归店</span>'; } },
          { key: 'platform', label: '平台', render: function (r) { return OPC.esc(r.platformLabel || r.platform || '—'); } },
          { key: 'price', label: '售价（美元）', align: 'num', render: function (r) { return r.price === null || r.price === undefined ? '—' : '$' + OPC.esc(r.price); } },
          {
            key: 'status', label: '状态', render: function (r) {
              return statusPill(r.status) + (r.seoScore != null ? ' <span class="hint">内容检查 ' + r.seoScore + ' 分</span>' : '');
            }
          },
          { key: 'salesQty', label: '已卖（件）', align: 'num', render: function (r) { return String(r.salesQty || 0); } },
          { key: 'createdAt', label: '建立时间', render: function (r) { return '<span class="mono">' + OPC.esc(OPC.fmtDate(r.createdAt)) + '</span>'; } },
          {
            key: '_act', label: '操作', sortable: false, align: 'right', render: function (r) {
              return (!r.storeId ? btn('归店', 'act.listing.store', 'ghost sm', r.id) : '') +
                btn('优化文案', 'act.copy.listing', 'ghost sm', r.id) +
                btn('搜索信息', 'act.listing.edit', 'ghost sm', r.id) +
                btn(r.platform === 'Shopify' ? '上传 Shopify' : '上架', 'act.listing.publish', 'teal sm', r.id) +
                btn('删除', 'act.listing.remove', 'danger sm', r.id);
            }
          }
        ]
      }, loadListings);
      var c = document.getElementById('lst_count');
      if (c) c.textContent = '共 ' + rows.length + ' 个 · 只有你自己看得到';
      var hint = document.getElementById('lst_hint');
      if (hint) {
        var un = res.unassigned || S.stores.unassigned || {};
        hint.innerHTML = (un.products
          ? '<b>还有 ' + un.products + ' 个商品没有归店。</b>到「我的店铺」建店后，商品保存时选店铺即可归店；已有商品可在下方按未归店筛选后重新保存。'
          : '商品都已归店。') +
          ' Shopify 商品使用真实刊登任务；其它平台的上架是本地台账记录。';
      }
    });
  }

  /* =========================================================
     页面：我的店铺（店铺台账 + 订单筛选）
     ========================================================= */
  function viewStores(host) {
    var f = S.stores.filter;
    host.innerHTML = pageHead('我的店铺',
      '一个平台可以开多家店。商品、订单、回款都归到具体店铺，销量按店算；平台只是“在哪卖”的标签。Shopify 店铺可一键安装授权并自动绑定渠道与库存地点。',
      btn('在 Shopify 打开应用', 'act.shopify.connect', 'teal') + btn('写新商品', 'go.factory', 'teal') + btn('刷新', 'act.stores.reload', 'ghost'));

    host.appendChild(el('div', '<div class="grid g4" id="st_kpis"></div>'));

    host.appendChild(el('div', '<div class="card"><header><h2>① 我的店铺</h2>' +
      '<span class="desc">暂停的店不能再挂新商品；还挂着商品或订单的店不能删</span></header>' +
      '<div class="body tight" id="st_tbl"></div></div>'));

    host.appendChild(el('div', '<div class="card"><header><h2>② 新开一家店</h2>' +
      '<span class="desc">应用安装请在 Shopify 内完成。这里手工添加的店铺只用于本地记账，不会授权或发布商品。</span></header><div class="body">' +
      '<div class="form-grid c3">' +
      field('店铺名', input('st_name', '例如：你的品牌官网店')) +
      field('销售平台', '<select id="st_platform">' + storePlatformOptions('') + '</select>', '系统当前只支持 Shopify 店铺接入；其他平台仅保留历史台账兼容') +
      field('店铺状态', '<select id="st_status"><option value="active">营业中</option><option value="paused">暂停</option><option value="closed">已关闭</option></select>') +
      field('店铺链接（可以不填）', input('st_url', 'https://…')) +
      field('Shopify 店铺域名（Shopify 店才填）', input('st_shop_domain', 'xxx.myshopify.com')) +
      field('Shopify 销售渠道（点读取）', input('st_shop_pub', 'gid://shopify/Publication/…') + btn('读取', 'act.store.pubs_new', 'ghost sm') + '<div id="st_shop_channels" class="hint"></div>') +
      field('Shopify 库存地点（可选）', input('st_shop_loc', 'gid://shopify/Location/…')) +
      field('Shopify 最终签收后', '<select id="st_shop_mode"><option value="draft">仅上传草稿（试运行）</option><option value="publish">上传并对买家发布</option></select>') +
      field('主要卖给哪个国家（可以不填）', input('st_country', 'US')) +
      field('哪天开的（可以不填）', '<input id="st_opened" type="date">') +
      field('备注（可以不填）', input('st_note', '例如：公司主体 / 站点'), '', 2) +
      field('操作', '<div class="row">' + btn('开这家店', 'act.store.add', 'teal') + '</div>', '', 1) +
      '</div>' +
      '<div id="st_msg" class="hidden" style="margin-top:10px"></div></div></div>'));

    host.appendChild(el('div', '<div class="card"><header><h2>③ 订单：按店铺 / 平台 / 状态 / 日期筛</h2>' +
      '<span class="desc">只统计你自己的订单，取消的不算销量</span></header><div class="body">' +
      '<div class="form-grid c4">' +
      field('哪家店', '<select id="sf_store">' + storeOptions(f.storeId, true) + '</select>') +
      field('哪个平台', '<select id="sf_platform"><option value="">全部平台</option>' + ledgerPlatformOptions(f.platform) + '</select>') +
      field('订单状态', '<select id="sf_status">' +
        '<option value="">全部状态</option>' +
        [['paid', '已付款'], ['fulfilled', '已备货'], ['shipped', '已发货'], ['settled', '已回款'], ['cancelled', '已取消']].map(function (x) {
          return '<option value="' + x[0] + '"' + (f.orderStatus === x[0] ? ' selected' : '') + '>' + x[1] + '</option>';
        }).join('') +
        '</select>') +
      field('排序', '<select id="sf_sort">' +
        '<option value="date"' + (f.sort !== 'amount' ? ' selected' : '') + '>最新成交</option>' +
        '<option value="amount"' + (f.sort === 'amount' ? ' selected' : '') + '>金额从高到低</option>' +
        '</select>') +
      field('从哪天起', '<input id="sf_from" type="date" value="' + OPC.esc(f.from || '') + '">') +
      field('到哪天', '<input id="sf_to" type="date" value="' + OPC.esc(f.to || '') + '">') +
      field('操作', '<div class="row">' + btn('按这个筛', 'act.stores.filter', 'teal') + btn('清空条件', 'act.stores.reset', 'ghost') + '</div>', '', 2) +
      '</div></div><div class="body tight" id="st_orders"></div></div>'));

    host.appendChild(el('div', '<div class="card"><header><h2>④ 还没归店的记录</h2></header>' +
      '<div class="body" id="st_unassigned"></div></div>'));

    host.appendChild(el('div', '<div class="card"><header><h2>⑤ 推荐 Shopify APP 安装清单</h2>' +
      '<span class="desc">Shopify 不允许平台替商家静默安装第三方 APP；这里列出建议清单，你在 Shopify 后台逐个确认安装后回来标记。</span></header><div class="body">' +
      '<div class="form-grid c2">' +
      field('查看哪家 Shopify 店', '<select id="st_apps_shop"></select>') +
      field('操作', '<div class="row">' + btn('读取推荐清单', 'act.apps.load', 'teal') + '</div>') +
      '</div><div id="st_apps" class="hint" style="margin-top:8px">选择店铺后读取推荐 APP 清单。</div></div></div>'));

    loadStores();
  }
  function storeFilterQuery() {
    var f = S.stores.filter;
    var p = [];
    if (f.storeId) p.push('storeId=' + encodeURIComponent(f.storeId));
    if (f.platform) p.push('platform=' + encodeURIComponent(f.platform));
    if (f.orderStatus) p.push('orderStatus=' + encodeURIComponent(f.orderStatus));
    if (f.from) p.push('from=' + encodeURIComponent(f.from));
    if (f.to) p.push('to=' + encodeURIComponent(f.to));
    if (f.sort) p.push('sort=' + encodeURIComponent(f.sort));
    return p.length ? ('?' + p.join('&')) : '';
  }
  function loadStores() {
    OPC.guard(loadStoresCache()).then(function () {
      var sp = document.getElementById('st_platform');
      if (sp) sp.innerHTML = storePlatformOptions('');
      var fs = document.getElementById('sf_store');
      if (fs) fs.innerHTML = storeOptions(S.stores.filter.storeId, true);
      var fp = document.getElementById('sf_platform');
      if (fp) fp.innerHTML = '<option value="">全部平台</option>' + ledgerPlatformOptions(S.stores.filter.platform);
      return OPC.apiGet('/api/stores/overview' + storeFilterQuery());
    }).then(function (res) {
      if (!res) return;
      var total = res.total || {};
      var kh = document.getElementById('st_kpis');
      if (kh) {
        kh.innerHTML =
          kpi('店铺', total.stores || 0, '一个平台可以有多家', '') +
          kpi('商品', total.products || 0, '按当前筛选', '') +
          kpi('订单', total.orders || 0, '按当前筛选', '') +
          kpi('成交额', moneyByCurrency(total.salesByCurrency, total.salesUsd), '共 ' + (total.salesQty || 0) + ' 件（不含取消，原币未折算）', 'money');
      }
      var box = document.getElementById('st_tbl');
      if (box) {
        var rows = res.stores || [];
        S.stores.rows = rows;
        var appShop = document.getElementById('st_apps_shop');
        if (appShop) {
          var shopStores = rows.filter(function (x) { return x.platform === 'Shopify' && (x.shopifyDomain || x.shopUrl); });
          appShop.innerHTML = shopStores.length ? shopStores.map(function (x) {
            var domain = x.shopifyDomain || String(x.shopUrl || '').replace(/^https?:\/\//, '').replace(/\/.*$/, '');
            return '<option value="' + OPC.esc(domain) + '">' + OPC.esc(x.name + ' · ' + domain) + '</option>';
          }).join('') : '<option value="">还没有已登记的 Shopify 店铺</option>';
        }
        T.mountTable(box, {
          id: 'stores',
          rows: rows,
          emptyText: '还没有店铺。先在下面开第一家店，再把商品挂进去。',
          searchPlaceholder: '搜店铺名或平台…',
          columns: [
            { key: 'name', label: '店铺名', render: function (r) { return '<b>' + OPC.esc(r.name) + '</b>'; } },
            { key: 'platformLabel', label: '平台' },
            { key: 'status', label: '状态', render: function (r) { return '<span class="pill ' + (r.status === 'active' ? 'ok' : (r.status === 'paused' ? 'warn' : '')) + '">' + OPC.esc(r.statusLabel || r.status) + '</span>'; } },
            { key: 'productCount', label: '商品', align: 'num' },
            { key: 'orderCount', label: '订单', align: 'num' },
            { key: 'salesQty', label: '销量（件）', align: 'num' },
            { key: 'salesUsd', label: '成交额（原币）', align: 'num', render: function (r) { return moneyByCurrency(r.salesByCurrency, r.salesUsd); } },
            { key: 'lastOrderAt', label: '最近出单', render: function (r) { return r.lastOrderAt ? OPC.esc(OPC.fmtDate(r.lastOrderAt)) : '<span class="hint">还没出单</span>'; } },
            {
              key: '_act', label: '操作', sortable: false, align: 'right', render: function (r) {
                return (r.platform === 'Shopify' ? btn('上架设置', 'act.store.shopify', 'ghost sm', r.id) : '') +
                  (r.status === 'closed'
                  ? btn('恢复营业', 'act.store.status', 'teal sm', r.id + '|active')
                  : (r.status === 'paused'
                    ? btn('恢复营业', 'act.store.status', 'teal sm', r.id + '|active') + btn('关闭', 'act.store.status', 'ghost sm', r.id + '|closed')
                    : btn('暂停', 'act.store.status', 'ghost sm', r.id + '|paused') + btn('关闭', 'act.store.status', 'ghost sm', r.id + '|closed'))) +
                  btn('删除', 'act.store.remove', 'danger sm', r.id);
              }
            }
          ]
        }, loadStores);
      }
      var ob = document.getElementById('st_orders');
      if (ob) {
        var orders = res.orders || [];
        T.mountTable(ob, {
          id: 'store_orders',
          rows: orders,
          emptyText: '这个条件下没有订单。订单在「生意上下游」里记；记的时候选店铺，就会归到这里。',
          searchPlaceholder: '搜订单号、店铺或平台…',
          columns: [
            { key: 'orderNo', label: '订单号', render: function (r) { return '<span class="mono">' + OPC.esc(r.orderNo) + '</span>'; } },
            { key: 'storeName', label: '哪家店', render: function (r) { return r.storeName ? OPC.esc(r.storeName) : '<span class="pill warn">未归店</span>'; } },
            { key: 'platformLabel', label: '平台' },
            { key: 'listingTitle', label: '哪个商品', render: function (r) { return OPC.esc(r.listingTitle || '—'); } },
            { key: 'qty', label: '数量', align: 'num' },
            { key: 'amountUsd', label: '金额（原币）', align: 'num', render: function (r) { return moneyText(r.amountUsd, r.currency); } },
            { key: 'piiMissing', label: '客户资料', render: function (r) { return r.piiMissing ? '<span class="pill warn">缺邮箱/地址</span>' : '<span class="pill ok">完整</span>'; } },
            { key: 'status', label: '状态', render: function (r) { return orderStatusPill(r.status); } },
            { key: 'createdAt', label: '成交时间', render: function (r) { return '<span class="mono">' + OPC.esc(OPC.fmtDate(r.createdAt)) + '</span>'; } },
            { key: '_act', label: '操作', sortable: false, align: 'right', render: function (r) { return !r.storeId ? btn('归店', 'act.order.store', 'ghost sm', r.orderNo) : ''; } }
          ]
        }, loadStores);
        var cnt = document.getElementById('st_order_count');
        if (cnt) cnt.textContent = '共 ' + orders.length + ' 单';
      }
      var ub = document.getElementById('st_unassigned');
      if (ub) {
        var un = S.stores.unassigned || { products: 0, orders: 0 };
        ub.innerHTML = (un.products || un.orders)
          ? '<div class="alert warn"><b>还有 ' + un.products + ' 个商品、' + un.orders + ' 个订单没有归店。</b>' +
            '它们会出现在报表的“未归店”里，不会被算到任何一家店。' +
            '<div class="row" style="margin-top:8px">' + btn('去商品页处理', 'go.listings', 'ghost sm') + btn('去记订单', 'go.nodes', 'ghost sm') + '</div></div>'
          : '<div class="alert ok">所有商品和订单都已归店。</div>';
      }
    });
  }
  function orderStatusPill(s) {
    var map = { paid: ['info', '已付款'], fulfilled: ['warn', '已备货'], shipped: ['info', '已发货'], settled: ['ok', '已回款'], cancelled: ['', '已取消'] };
    var m = map[s] || ['', s || '—'];
    return '<span class="pill ' + m[0] + '">' + OPC.esc(m[1]) + '</span>';
  }

  /* =========================================================
     页面 3：写商品介绍
     ========================================================= */
  function viewFactory(host) {
    host.innerHTML = pageHead('写商品介绍',
      '把中文的产品信息填进去，系统写成外国人看得懂的英文介绍，并先做一遍能不能卖的检查。',
      '<span id="api_status" class="pill">正在检查…</span>');

    host.appendChild(el('div', '<div class="card"><header><h2>按品类选规则</h2>' +
      '<span class="desc">只影响你自己这个账号，不影响别人</span></header><div class="body">' +
      '<div class="form-grid c3">' +
      field('商品类型 / 适用规则', '<select id="pack_select"></select>') +
      field('操作', '<div class="row">' + btn('用这套规则', 'act.pack.select', 'teal') + '</div>') +
      '</div>' +
      '<div id="pack_coverage" class="alert warn" style="margin-top:10px">正在读取规则…</div>' +
      '<div class="hint"><b>先把话说清楚：</b>这些规则是帮你提前避开明显不能卖的东西，<b>不是官方的合规结论</b>。' +
      '遇到规则里没写到的品类，系统会直接拒绝生成，不会放过去 —— 因为「没拦住」不等于「可以卖」。</div>' +
      '</div></div>'));

    host.appendChild(el('div', '<div class="card"><header><h2>① 写一个商品</h2>' +
      '<span class="desc">填中文 → 系统写成英文 → 存进商品库</span></header><div class="body">' +
      '<div class="form-grid c3">' +
      field('这是什么', input('s_type', '帆布托特包')) +
      field('什么做的', input('s_material', '12安帆布')) +
      field('怎么做的', input('s_craft', '丝网印刷')) +
      field('多大多重', input('s_size', '38×42cm，260g')) +
      field('谁做的', input('s_artisan', '小林工作室')) +
      field('产地故事', input('s_story', '杭州周边的小工作室')) +
      field('用来干什么', input('s_use', '日常通勤')) +
      field('打算卖多少美元', input('s_price', '19')) +
      field('挂到哪家店（可以先不选）', '<select id="s_store">' + storeOptions('') + '</select>', '店铺决定商品算哪家店的销量；还没建店可先去「我的店铺」') +
      field('操作', '<div class="row">' + btn('写成英文介绍', 'act.factory.single', 'teal') + btn('清空', 'act.factory.clear', 'ghost') + '</div>', '', 3) +
      '</div>' +
      '<div id="singleOut" class="hidden" style="margin-top:14px"></div>' +
      '</div></div>'));

    host.appendChild(el('div', '<div class="card"><header><h2>② 一次写多个</h2>' +
      '<span class="desc">一行一个产品，用竖线 | 隔开 8 项</span></header><div class="body">' +
      '<div class="hint" style="margin-bottom:6px">这是什么 | 什么做的 | 怎么做的 | 多大多重 | 谁做的 | 产地故事 | 用来干什么 | 卖多少美元</div>' +
      '<textarea id="batch" rows="6" placeholder="帆布托特包|12安帆布|丝网印刷|38×42cm,260g|小林工作室|杭州周边的小工作室|日常通勤|19"></textarea>' +
      '<div class="row" style="margin-top:10px">' + btn('一起写成英文', 'act.factory.batch', 'teal') +
      btn('导出商品清单（表格）', 'act.factory.export', 'ghost') +
      btn('导出质检单', 'act.factory.qasheet', 'ghost') +
      btn('复制全部', 'act.factory.copy', 'ghost') + '</div>' +
      '<div class="hint" style="margin-top:6px">导出由系统判交付状态：审稿人和项目负责人双签齐全才写「已验收版」，' +
      '否则只能导出「未验收版」；红线命中的一律「禁止交付」。</div>' +
      '<div id="batchOut" class="hidden" style="margin-top:12px"></div>' +
      '</div></div>'));

    host.appendChild(el('div', '<div class="card"><header><h2>③ 哪些东西不能卖</h2></header><div class="body">' +
      '<div id="redline" class="alert info"></div>' +
      '<div id="pack_forbid_current" class="hint">正在读取当前规则…</div>' +
      '<div class="hint">通用规则会拦下这些：象牙、犀牛角、仿牌、假冒，以及任何濒危动植物制品。' +
      '木制品要做出境熏蒸处理并加 IPPC 标识（只提醒，不拦你）。' +
      '当前提供通用日用品、3C 电子、服饰纺织、家居木制品和手工艺/宗教文化用品等规则包；请按商品实际类型选择，规则包只做基础文案与红线提示，不代表官方合规结论。</div>' +
      '<div id="save_msg" class="hidden" style="margin-top:10px"></div>' +
      '</div></div>'));

    host.appendChild(el('div', '<div class="card"><header><h2>④ 打包交给合作方</h2>' +
      '<span class="desc">把一个商品的介绍、报关要素、运费、结算和检查结果打成一个包，直接发给报关行、货代或运营</span></header><div class="body">' +
      '<div class="form-grid c3">' +
      field('哪个商品', '<select id="ho_listing"></select>') +
      field('订单号（可以不填，填了能自动关联收款）', input('ho_order', '')) +
      field('发货线路（可以不选）', '<select id="ho_route"></select>') +
      '</div>' +
      '<div class="row" style="margin-top:10px">' + btn('打成一个包', 'act.handoff.build', 'teal') +
      btn('刷新列表', 'act.handoff.reload', 'ghost') + '</div>' +
      '<div class="alert warn" style="margin-top:10px"><b>先看清这个包能做什么、不能做什么：</b>' +
      '它是把你自己填的资料整理好，<b>没有经过任何官方核验，也不能当报关结果用</b>。' +
      '报关清单必须由报关行正式申报；运费如果是系统自带的示例数字，不能拿去对外报价。' +
      '缺哪一项，包里会写明缺什么、为什么缺，不会假装齐全。</div>' +
      '<div id="ho_result" class="hidden" style="margin-top:12px"></div>' +
      '<div id="ho_list" class="hint" style="margin-top:12px">正在读取最近打好的包…</div>' +
      '</div></div>'));

    host.appendChild(el('div', '<div class="card"><header><h2>⑤ 审稿与签收</h2>' +
      '<span class="desc">另一个账号审稿，项目负责人签收；签字绑定内容核对码，改一个字就失效</span></header><div class="body">' +
      '<div class="form-grid c3">' +
      field('审哪个已存商品', '<select id="sgn_listing"></select>') +
      field('交给谁审（必须是另一个账号）', input('sgn_reviewer', '审稿人账号')) +
      field('操作', '<div class="row">' + btn('提交审稿', 'act.signoff.submit', 'teal') +
        btn('刷新签收单', 'act.signoff.reload', 'ghost') + '</div>', '', 3) +
      '</div>' +
      '<div class="alert info" style="margin-top:10px"><b>为什么要两个人：</b>' +
      '执行的人不能自己审自己。审稿人逐条核对译文有没有漏、有没有错，通过后再由项目负责人签收。' +
      '两个签字都绑定同一串<b>内容核对码</b>：标题、描述、卖点、价格、尺寸、材质、工艺、用途、产地任一改动，' +
      '核对码就会变，旧签字自动失效，导出也只给「未验收版」。</div>' +
      '<div id="sgn_summary" class="hint" style="margin-top:10px">正在读取签收单…</div>' +
      '<div id="sgn_mine" style="margin-top:10px"></div>' +
      '<div id="sgn_inbox" style="margin-top:10px"></div>' +
      '<div id="sgn_owner" style="margin-top:10px"></div>' +
      '</div></div>'));

    OPC.checkApi().then(function (ok) {
      Shell.paintConn(ok);
      var s = document.getElementById('api_status');
      if (s) {
        s.className = 'pill ' + (ok ? 'ok' : 'no');
        s.textContent = ok ? '系统运行正常' : '系统没有响应（不会用假数据糊弄你）';
      }
      if (!ok) OPC.toastWarn('系统还没启动，暂时写不了商品介绍。请先打开主程序再刷新。');
      OPC.guard(loadStoresCache()).then(function () {
        var sel = document.getElementById('s_store');
        if (sel) sel.innerHTML = storeOptions(sel.value || '');
      });
      loadRulepackCard();
      loadHandoffCard();
      loadSignoff();
    });
  }

  function loadRulepackCard() {
    var sel = document.getElementById('pack_select');
    var cov = document.getElementById('pack_coverage');
    var forb = document.getElementById('pack_forbid_current');
    if (!sel || !cov) return;
    OPC.apiGet('/api/system/rulepack').then(function (r) {
      if (!r || !r.ok || !r.current) {
        cov.textContent = '暂时读不到规则设置。系统不会猜，也不会用默认规则替你做判断。';
        return;
      }
      sel.innerHTML = (r.packs || []).map(function (p) {
        return '<option value="' + OPC.esc(p.id) + '"' + (p.id === r.currentId ? ' selected' : '') + '>' +
          OPC.esc(p.label) + '</option>';
      }).join('');
      var c = r.current.coverage || {};
      cov.className = 'rulepack-overview';
      cov.innerHTML = '<div class="rp-head"><div><span class="rp-kicker">当前规则</span><b>' + OPC.esc(r.current.label) + '</b></div>' +
        '<span class="pill warn">未官方核验</span></div>' +
        '<div class="rp-grid">' +
        '<div class="rp-item"><span>官方核验</span><b>' + (c.verified ? '是' : '否') + '</b></div>' +
        '<div class="rp-item"><span>未覆盖品类处理</span><b>' + (c.enforce ? '直接拒绝生成' : '提醒后放行') + '</b></div>' +
        '<div class="rp-item"><span>覆盖范围</span><b>' + OPC.esc((c.coveredCategories || []).slice(0, 3).join('、') || '基础日用文案') + '</b></div>' +
        '</div>' +
        '<div class="rp-block"><h3>这套规则管什么</h3><p>' + OPC.esc(c.scope || '') + '</p></div>' +
        '<div class="rp-block rp-note"><h3>使用边界</h3><p>' + OPC.esc(c.note || '') + '</p>' +
        (c.externalNote ? '<p>' + OPC.esc(c.externalNote) + '</p>' : '') +
        (r.warning ? '<p>' + OPC.esc(r.warning) + '</p>' : '') +
        (r.invalidCustomPacks && r.invalidCustomPacks.length
          ? '<p>有 ' + OPC.esc(r.invalidCustomPacks.length) + ' 套自定义规则格式不对，已跳过不用</p>' : '') + '</div>';
      if (forb) {
        var words = (r.current.forbid || []).map(function (f) { return f.zh; }).join('、');
        forb.className = 'rulepack-forbid';
        forb.innerHTML = '<b>这套规则会拦下的词（' + (r.current.forbidCount || 0) + ' 个）</b><p>' +
          OPC.esc(words || '（没有）') + (c.enforce ? '。命中就整批不生成。' : '。') + '</p>';
      }
    }).catch(function () {
      cov.textContent = '暂时读不到规则设置，请刷新重试。系统不会猜，也不会用默认规则替你做判断。';
    });
  }

  /* ---------------------------------------------------------
     交付包
     --------------------------------------------------------- */
  var HO = { pack: null };

  function hoPick(name) {
    var list = (HO.pack && HO.pack.files) || [];
    for (var i = 0; i < list.length; i++) if (list[i].name === name) return list[i];
    return null;
  }

  function hoDownload(name, text, mime) {
    try {
      if (typeof Blob === 'undefined' || typeof URL === 'undefined' || !URL.createObjectURL) throw new Error('NO_BLOB');
      var blob = new Blob([text], { type: mime || 'application/json' });
      var url = URL.createObjectURL(blob);
      var a = document.createElement('a');
      a.href = url; a.download = name;
      document.body.appendChild(a); a.click();
      if (a.parentNode) a.parentNode.removeChild(a);
      setTimeout(function () { try { URL.revokeObjectURL(url); } catch (e) { } }, 1500);
      return true;
    } catch (e) {
      OPC.openModal({
        title: '这个窗口不能直接下载', wide: true,
        body: '<div class="hint">请全选下面的内容，复制到记事本，存成文件：<b>' + OPC.esc(name) + '</b></div>' +
          '<textarea rows="14" style="width:100%;font-size:12px">' + OPC.esc(text) + '</textarea>'
      });
      return false;
    }
  }

  function copyPlain(text, okMsg) {
    var s = String(text === undefined || text === null ? '' : text);
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        return navigator.clipboard.writeText(s).then(function () {
          OPC.toastOk(okMsg || '已复制');
          return true;
        }, function () {
          copyPlainFallback(s);
          return false;
        });
      }
    } catch (e) { /* fall through */ }
    copyPlainFallback(s);
    return false;
  }

  function copyPlainFallback(text) {
    OPC.openModal({
      title: '请手动复制', wide: true,
      body: '<div class="hint" style="margin-bottom:8px">当前窗口不能自动复制，请全选下面的内容复制：</div>' +
        '<textarea rows="12" style="width:100%;font-size:12px">' + OPC.esc(text) + '</textarea>',
      actions: [{ label: '关闭', kind: 'ghost' }]
    });
  }

  function renderHandoffResult(pack) {
    var box = document.getElementById('ho_result');
    if (!box || !pack) return;
    box.classList.remove('hidden');
    var files = pack.files || [];
    var rows = files.map(function (f) {
      return '<div class="row" style="justify-content:space-between;align-items:center;padding:6px 0;border-bottom:1px solid rgba(0,0,0,.06)">' +
        '<span style="font-size:12.5px">' + OPC.esc(f.name) + '</span>' +
        '<span class="hint">' + OPC.fmtBytes(f.bytes) + ' · 核对码 ' + OPC.esc(String(f.sha256).slice(0, 10)) + '</span>' +
        btn('下载', 'act.handoff.download', 'ghost sm', f.name) + '</div>';
    }).join('');
    var miss = (pack.missing || []).length
      ? '<ul style="font-size:12.5px;line-height:1.8">' + pack.missing.map(function (m) {
        return '<li><b>' + OPC.esc(m.part) + '</b>：' + OPC.esc(OPC.explain(m.code, m.reason)) + '</li>';
      }).join('') + '</ul>'
      : '<div class="hint">没有缺的，能关联上的都放进去了。</div>';
    var d = pack.delivery || { label: '未验收版', locked: true, reason: '这个旧包没有签收记录，只能当草稿' };
    var dcls = d.label === '已验收' ? 'ok' : (d.label === '禁止交付' ? 'danger' : 'warn');
    box.innerHTML =
      '<div class="alert info"><b>这个包：' + OPC.esc(pack.id) + '　第 ' + pack.version + ' 版</b>　共 ' +
      files.length + ' 份文件 · ' + OPC.fmtBytes(pack.totalBytes) + '　做好于 ' + OPC.esc(OPC.fmtDateTime(pack.createdAt)) + '</div>' +
      '<div class="alert ' + dcls + '" style="margin-top:8px"><b>交付状态：' + OPC.esc(d.label) + '</b>　' +
      OPC.esc(d.reason || '') +
      (d.locked ? '<br><b>未通过「独立审稿 + 项目负责人签收」，只能内部流转，不得对外交付 / 上架 / 申报。</b>' : '') + '</div>' +
      '<div class="alert warn" style="margin-top:8px"><b>它不是官方文件。</b>' +
      '没有被海关或任何机构核验，也不能当报关结果用。报关清单只是替你整理好的内容，必须由报关行正式申报。</div>' +
      '<div style="margin-top:8px">' + rows + '</div>' +
      '<div class="row" style="margin-top:10px">' + btn('下载整个包', 'act.handoff.download', 'teal', '__all__') +
      btn('下载使用说明', 'act.handoff.download', 'ghost', '00-README.txt') + '</div>' +
      '<div class="hint" style="margin-top:8px"><b>少了哪些、为什么少：</b></div>' + miss;
  }

  function loadHandoffPacks() {
    var box = document.getElementById('ho_list');
    if (!box) return;
    OPC.guard(OPC.apiGet('/api/handoff/list')).then(function (res) {
      if (!res) return;
      var packs = res.packs || [];
      if (!packs.length) { box.innerHTML = '还没打过包。选一个商品，打第一个包。'; return; }
      box.innerHTML = '<b>最近打好的包（' + packs.length + ' 个）：</b>' + packs.slice(0, 8).map(function (p) {
        var d = p.delivery || { label: '未验收版' };
        var cls = d.label === '已验收' ? 'ok' : (d.label === '禁止交付' ? 'no' : 'warn');
        return '<div class="row" style="justify-content:space-between;align-items:center;padding:4px 0">' +
          '<span style="font-size:12.5px">' + OPC.esc(p.id) + '　第 ' + p.version + ' 版 ' +
          '<span class="pill ' + cls + '">' + OPC.esc(d.label) + '</span></span>' +
          '<span class="hint">' + OPC.esc(p.listingTitle || '—') + ' · ' + (p.fileCount || 0) + ' 份文件</span>' +
          btn('查看', 'act.handoff.open', 'ghost sm', p.id) + '</div>';
      }).join('');
    });
  }

  function loadHandoffCard() {
    var sel = document.getElementById('ho_listing');
    if (!sel) return;
    OPC.guard(OPC.apiGet('/api/listing/list')).then(function (res) {
      if (!res) return;
      var rows = res.listings || [];
      sel.innerHTML = rows.length
        ? rows.map(function (r) {
          return '<option value="' + OPC.esc(r.id) + '">' + OPC.esc(r.title) + '</option>';
        }).join('')
        : '<option value="">（还没有商品，先去保存一个）</option>';
      if (rows.length === 1) sel.value = rows[0].id;
    });
    OPC.guard(OPC.apiGet('/api/logistics/ratecard')).then(function (res) {
      var route = document.getElementById('ho_route');
      if (!res || !route) return;
      var opts = ['<option value="">这次不算运费（以后能查到为什么没算）</option>'];
      var cardData = res.rateCard || {};
      Object.keys(cardData).forEach(function (carrier) {
        Object.keys(cardData[carrier] || {}).forEach(function (svc) {
          opts.push('<option value="' + OPC.esc(carrier + '|' + svc) + '">' + OPC.esc(carrier + ' / ' + svc) + '</option>');
        });
      });
      if (res.placeholder) opts.push('<option value="" disabled>（现在的运费是系统自带的示例数字，不能对外报价）</option>');
      route.innerHTML = opts.join('');
    });
    loadHandoffPacks();
  }

  /* ---------------------------------------------------------
     审稿与签收（服务端记录，前端只负责发起和展示）
     --------------------------------------------------------- */
  function signoffPill(st) {
    if (!st) return '<span class="pill warn">未提交</span>';
    var cls = !st.deliveryLocked ? 'ok'
      : ((st.lockReason === 'REVIEW_REJECTED' || st.lockReason === 'SNAPSHOT_TAMPERED') ? 'no' : 'warn');
    return '<span class="pill ' + cls + '">' + OPC.esc(st.label || '未验收版') + '</span>';
  }

  function signoffRow(r, actions) {
    if (r.photo) actions = btn('查看原图与发布目标', 'act.signoff.photo', 'ghost sm', r.id) + (actions || '');
    var who = '审稿人：' + (r.reviewer ? r.reviewer.username : '未签') +
      ' · 负责人：' + (r.ownerSign ? r.ownerSign.username : '未签');
    return '<div class="row" style="justify-content:space-between;align-items:flex-start;padding:7px 0;border-bottom:1px solid rgba(0,0,0,.06)">' +
      '<div style="min-width:0">' +
      '<div><b>' + OPC.esc(r.title || '—') + '</b> ' + signoffPill(r) + '</div>' +
      (r.shopifyTarget ? '<div class="hint" style="overflow-wrap:anywhere"><b>' +
        (r.shopifyTarget.publish ? '签收后公开发布' : '签收后仅上传草稿') + '</b> · ' +
        OPC.esc(r.shopifyTarget.domain || '未设置店铺') + ' · 渠道 ' + OPC.esc(r.shopifyTarget.publication || '未确认') +
        ' · 地点 ' + OPC.esc(r.shopifyTarget.location || '未确认') + '</div>' : '') +
      '<div class="hint">' + OPC.esc(r.reasonText || '') + '</div>' +
      '<div class="hint">' + OPC.esc(who) + ' · 核对码 ' +
      OPC.esc(String(r.contentHash || '').replace(/^sha256:/, '').slice(0, 10)) + '</div>' +
      '</div><div class="row">' + (actions || '') + '</div></div>';
  }

  function loadSignoffListings() {
    var sel = document.getElementById('sgn_listing');
    if (!sel) return;
    OPC.guard(OPC.apiGet('/api/listing/list')).then(function (res) {
      if (!res) return;
      var rows = res.listings || [];
      sel.innerHTML = rows.length
        ? rows.map(function (r) {
          return '<option value="' + OPC.esc(r.id) + '">' + OPC.esc(r.title) + '</option>';
        }).join('')
        : '<option value="">（还没有已存商品，先写一个并保存）</option>';
    });
  }

  function loadSignoff() {
    var summary = document.getElementById('sgn_summary');
    if (!summary) return;
    var session = OPC.session.get();
    function current() {
      return session === OPC.session.get() && summary === document.getElementById('sgn_summary');
    }
    loadSignoffListings();
    // Reviewer names belong to this form, not to the next account on this device.
    OPC.lsDel('opc.reviewer');

    OPC.guard(OPC.apiGet('/api/listing/signoff/list')).then(function (res) {
      if (!res || !current()) return null;
      var sum = res.summary || {};
      summary.innerHTML =
        '<b>我的签收单：</b>已验收 ' + (sum.signed || 0) +
        ' · 待审稿 ' + (sum.reviewPending || 0) +
        ' · 待负责人签收 ' + (sum.ownerPending || 0) +
        ' · 审稿退回 ' + (sum.rejected || 0);
      var mine = res.records || [];
      document.getElementById('sgn_mine').innerHTML = '<b>签收记录（' + mine.length + '）</b>' +
        (mine.length ? mine.map(function (r) { return signoffRow(r, ''); }).join('')
          : '<div class="hint">还没有提交过。先在下面「我的商品」里存好，再在这里选商品、填审稿人账号提交。</div>');
      return OPC.guard(OPC.apiGet('/api/listing/signoff/inbox'));
    }).then(function (res) {
      if (!res || !current()) return null;
      var recs = res.records || [];
      var inbox = document.getElementById('sgn_inbox');
      if (inbox) {
        inbox.innerHTML = '<b>待我审稿（' + recs.length + '）</b>' +
          (recs.length ? recs.map(function (r) {
            return signoffRow(r, btn('通过', 'act.signoff.approve', 'teal sm', r.id) +
              btn('退回', 'act.signoff.reject', 'danger sm', r.id));
          }).join('') : '<div class="hint">没有指派给你的审稿任务。只有被点名的审稿人账号才能处理。</div>');
      }
      if ((OPC.session.user() || {}).role !== 'superadmin') {
        var ownerBox = document.getElementById('sgn_owner');
        if (ownerBox) ownerBox.innerHTML = '';
        return null;
      }
      return OPC.guard(OPC.apiGet('/api/listing/signoff/pending-owner'));
    }).then(function (res) {
      if (!current()) return;
      var box = document.getElementById('sgn_owner');
      if (!box) return;
      if (!res) { box.innerHTML = ''; return; }
      var recs = res.records || [];
      box.innerHTML = '<b>待负责人签收（' + recs.length + '）</b>' +
        (recs.length ? recs.map(function (r) {
          return signoffRow(r, btn('确认签收', 'act.signoff.owner_sign', 'teal sm', r.id));
        }).join('') : '<div class="hint">没有等你签收的内容。审稿人通过后会出现在这里。</div>');
    });
  }

  function submitSignoff(listingId, card, target, i) {
    var reviewer = String(OPC.value('sgn_reviewer') || '').trim();
    if (!reviewer) { OPC.toastWarn('请先填审稿人账号（不能是你自己）'); return; }
    if (!listingId) { OPC.toastWarn('先把这条存进商品库，再提交审稿'); return; }
    var submittedInput = document.getElementById('sgn_reviewer');
    var submittingSession = OPC.session.get();
    OPC.guard(OPC.apiPost('/api/listing/signoff/submit', { listingId: listingId, reviewer: reviewer })).then(function (res) {
      if (!res || !res.ok || submittingSession !== OPC.session.get()) return;
      if (submittedInput && submittedInput === document.getElementById('sgn_reviewer') && submittedInput.value === reviewer) {
        submittedInput.defaultValue = reviewer;
      }
      if (card) card.signStatus = res.status;
      if (target !== undefined) refreshCard(target, i);
      loadSignoff();
      OPC.toastOk('已提交给 ' + reviewer + ' 审稿；审稿人通过后，还要项目负责人签收');
    });
  }

  // 导出统一走服务端：交付标签由双签记录决定，前端改不了。
  function exportDelivery(kind) {
    if (!S.factory.batch.length) { OPC.toastWarn('请先写好内容'); return; }
    OPC.guard(OPC.apiPost('/api/listing/delivery/export', { kind: kind, items: S.factory.batch })).then(function (res) {
      if (!res) return;
      if (!hoDownload(res.filename, res.csv, 'text/csv;charset=utf-8')) return;
      if (res.versionLabel === '已验收版') {
        OPC.toastOk('已导出已验收版：审稿人和项目负责人双签齐全');
      } else {
        OPC.toastWarn('已导出' + res.versionLabel + '：还有 ' + (res.counts && res.counts.unsigned || 0) +
          ' 条没有双签，不能当验收结果用');
      }
    });
  }

  /* ---------------------------------------------------------
     生成
     --------------------------------------------------------- */
  function factoryFields() {
    return {
      type: OPC.value('s_type'), material: OPC.value('s_material'), craft: OPC.value('s_craft'),
      size: OPC.value('s_size'), artisan: OPC.value('s_artisan'), story: OPC.value('s_story'),
      use: OPC.value('s_use'), price: OPC.value('s_price')
    };
  }

  function genSingle() {
    var f = factoryFields();
    if (!f.type) { OPC.toastWarn('请先填「这是什么」'); return; }
    var out = document.getElementById('singleOut');
    out.classList.remove('hidden');
    out.innerHTML = '<div class="row"><span class="spin"></span> 正在检查能不能卖，并写成英文…</div>';

    OPC.guard(OPC.apiPost('/api/listing/build', { items: [f] })).then(function (res) {
      if (!res) { out.innerHTML = '<div class="alert danger">没有生成成功，原因见右下角提示。</div>'; return; }
      var L = (res.listings || [])[0];
      if (!L) { out.innerHTML = '<div class="alert danger">系统没有返回结果，请重试一次。</div>'; return; }
      if (L.blocked) {
        out.innerHTML = '<div class="alert danger">⛔ 不能生成：' + OPC.esc(L.reason || '含有不能卖的内容') + '</div>';
        showRedline([L.reason || '含有不能卖的内容'], false);
        return;
      }
      S.factory.lastSingle = { ...f, ...L };
      S.factory.editing = null;
      renderSingleOut();
    });
  }

  function genBatch() {
    var raw = OPC.value('batch');
    if (!raw) { OPC.toastWarn('请先把要写的内容粘进来'); return; }
    var items = raw.split(/\n+/).filter(Boolean).map(function (ln) {
      var p = ln.split('|').map(function (s) { return s.trim(); });
      return { type: p[0], material: p[1], craft: p[2], size: p[3], artisan: p[4], story: p[5], use: p[6], price: p[7] };
    });
    var out = document.getElementById('batchOut');
    out.classList.remove('hidden');
    out.innerHTML = '<div class="row"><span class="spin"></span> 正在处理 ' + items.length + ' 个…</div>';

    OPC.guard(OPC.apiPost('/api/listing/build', { items: items })).then(function (res) {
      if (!res) { out.innerHTML = '<div class="alert danger">没有生成成功，请重试一次。</div>'; return; }
      var ls = res.listings || [];
      var ok = [], blocked = [];
      ls.forEach(function (L) { if (L.blocked) blocked.push(L); else ok.push({ ...items[L.index], ...L }); });
      S.factory.batch = ok;
      S.factory.editing = null;
      var html = '';
      if (blocked.length) {
        html += '<div class="alert danger"><div><b>' + blocked.length + ' 个不能卖，已拦下</b><br>' +
          blocked.map(function (L) { return '#' + (L.index + 1) + '：' + OPC.esc(L.reason || '含有不能卖的内容'); }).join('<br>') +
          '</div></div>';
      }
      if (res.reviewSummary) {
        html += '<div class="alert info">本批 ' + res.reviewSummary.total + ' 条：自动质检通过 ' +
          res.reviewSummary.pass + ' 条，平均 ' + res.reviewSummary.avgScore +
          ' 分。自动检查通过不等于最终签收。</div>';
      }
      html += ok.map(function (L, i) { return listingCard(L, i); }).join('');
      if (ok.length) html += '<div class="row" style="margin-top:10px">' + btn('全部存进商品库（' + ok.length + '）', 'act.factory.saveAll', 'teal') + '</div>';
      out.innerHTML = html || '<div class="alert warn">没有可以生成的内容，请检查上面填的信息。</div>';
    });
  }

  function reviewBlock(R) {
    if (!R) return '';
    var hard = R.hardFailures || [];
    var warn = (R.warnings || []).filter(function (w) { return w.id !== 'H17' && w.id !== 'H18'; });
    var cls = R.ok ? 'ok' : 'danger';
    var head = R.ok ? '自动质检通过' : '现在还不能交付';
    var html = '<div class="alert ' + cls + '" style="margin-top:8px">' +
      '<b>' + head + '</b>：' + R.score + ' 分（自动质检最高 95 分）。';
    if (hard.length) {
      html += '<br><b>必须改：</b>' + hard.map(function (f) {
        return OPC.esc(f.name) + '：' + OPC.esc(f.detail);
      }).join('；');
    }
    if (warn.length) {
      html += '<br><b>提醒：</b>' + warn.map(function (f) {
        return OPC.esc(f.name) + '：' + OPC.esc(f.detail);
      }).join('；');
    }
    html += '<br><span class="hint">智能审稿：' +
      (R.aiReview && R.aiReview.available ? '已接通' : '未接通，本次只做自动检查和人工复核') +
      '。自动检查通过不等于最终签收，导出和签收时还会再查一次。</span></div>';
    return html;
  }

  function bulletsFromDesc(desc) {
    return String(desc || '').split('\n').filter(function (ln) { return /^\s*-\s+/.test(ln); })
      .map(function (ln) { return ln.replace(/^\s*-\s+/, '').trim(); }).filter(Boolean);
  }

  function parseVariantLines(text) {
    return String(text || '').split(/\r?\n/).map(function (s) { return s.trim(); }).filter(Boolean).map(function (line) {
      var p = line.split('|');
      var opts = String(p[3] || '').split(';').map(function (x) { return x.trim(); }).filter(Boolean).map(function (x) {
        var i = x.indexOf('=');
        if (i < 0) return null;
        return { optionName: x.slice(0, i).trim(), name: x.slice(i + 1).trim() };
      }).filter(function (x) { return x && x.optionName && x.name; });
      var qty = String(p[2] || '').trim();
      return { sku: String(p[0] || '').trim(), price: String(p[1] || '').trim(), inventoryQuantity: qty === '' ? null : Number(qty), optionValues: opts };
    }).filter(function (x) { return x.sku; });
  }
  function parseImageLines(text) {
    return String(text || '').split(/\r?\n/).map(function (s) { return s.trim(); }).filter(Boolean).map(function (line) {
      var i = line.indexOf('|');
      return { url: (i >= 0 ? line.slice(0, i) : line).trim(), alt: (i >= 0 ? line.slice(i + 1) : '').trim() };
    }).filter(function (x) { return x.url; });
  }

  function editForm(L) {
    var vtext = (L.shopifyVariants || []).map(function (v) {
      return [v.sku, v.price, v.inventoryQuantity == null ? '' : v.inventoryQuantity,
        (v.optionValues || []).map(function (o) { return o.optionName + '=' + o.name; }).join(';')].join('|');
    }).join('\n');
    var itext = (L.shopifyImages || []).map(function (x) { return x.url + '|' + (x.alt || ''); }).join('\n');
    var shop = L.platform === 'Shopify'
      ? ('<div class="field" style="grid-column:1/-1"><label>商品网址短名（可空，系统会自动生成）</label>' +
        '<input id="ed_shop_handle" value="' + OPC.esc(L.shopifyHandle || '') + '" placeholder="d8-smart-glasses"></div>' +
        '<div class="field" style="grid-column:1/-1"><label>Shopify 货号（可空，系统会自动生成）</label>' +
        '<input id="ed_shop_sku" value="' + OPC.esc(L.shopifySku || '') + '" placeholder="D8-GLASSES"></div>' +
        '<div class="field" style="grid-column:1/-1"><label>规格（每行：货号|价格|库存|选项=值;选项=值）</label>' +
        '<textarea id="ed_shop_variants" rows="4" placeholder="D8-BLK|139.90|20|Color=Black\nD8-WHT|139.90|15|Color=White">' + OPC.esc(vtext) + '</textarea></div>' +
        '<div class="field" style="grid-column:1/-1"><label>商品图片（每行：图片网址|图片说明）</label>' +
        '<textarea id="ed_shop_images" rows="3" placeholder="https://…/front.jpg|正面图">' + OPC.esc(itext) + '</textarea></div>')
      : '';
    return '<div class="form-grid">' +
      '<div class="field" style="grid-column:1/-1"><label>英文标题</label>' +
      '<input id="ed_title" value="' + OPC.esc(L.title || '') + '"></div>' +
      '<div class="field" style="grid-column:1/-1"><label>英文描述（5 条卖点用「- 」开头，每条一行）</label>' +
      '<textarea id="ed_desc" rows="10">' + OPC.esc(L.desc || '') + '</textarea></div>' +
      '<div class="field" style="grid-column:1/-1"><label>英文标签（用逗号隔开）</label>' +
      '<input id="ed_tags" value="' + OPC.esc((L.tags || []).join(', ')) + '"></div>' +
      '<div class="field" style="grid-column:1/-1"><label>搜索标题（可空，保存时自动使用英文标题，最多 70 字符）</label>' +
      '<input id="ed_meta_title" maxlength="70" value="' + OPC.esc(L.metaTitle || '') + '"></div>' +
      '<div class="field" style="grid-column:1/-1"><label>搜索描述（可空，保存时自动使用英文描述，最多 200 字符）</label>' +
      '<textarea id="ed_meta_desc" rows="2" maxlength="200">' + OPC.esc(L.metaDescription || '') + '</textarea></div>' +
      shop +
      '</div>' +
      '<div class="row" style="margin-top:8px">' +
      btn('保存并重新检查', 'act.factory.editSave', 'teal') +
      btn('取消修改', 'act.factory.editCancel', 'ghost') + '</div>' +
      '<div class="hint">改完会重新做一次自动检查和敏感词扫描。标题和描述里不要写中文，也不要写「最好」「第一」这类绝对化说法。</div>' +
      '<div id="ed_msg" class="hidden" style="margin-top:8px"></div>';
  }

  function listingCard(L, i, target) {
    target = target || 'batch';
    var key = target + ':' + i;
    var editing = S.factory.editing === key;
    var body = editing ? editForm(L) :
      ('<h3>' + (i ? '#' + (i + 1) + ' ' : '') + OPC.esc(L.title) + '</h3>' +
        reviewBlock(L.review) +
        '<div class="hint">英文描述</div><pre class="code">' + OPC.esc(L.desc) + '</pre>' +
        '<div class="hint" style="margin-top:6px">英文标签</div>' +
        (L.tags || []).map(function (t) { return '<span class="tag">' + OPC.esc(t) + '</span>'; }).join('') +
        ((L.untranslated && L.untranslated.length)
          ? '<div class="alert warn" style="margin-top:8px">这些中文没有放进英文页面：<b>' +
            OPC.esc(L.untranslated.map(function (x) { return x.field + '「' + x.value + '」'; }).join('、')) +
            '</b>。主体信息（材质、工艺、用途）缺英文时会拦住不交付；产地故事、工匠名属于可选内容，不补也能交付，补上会更完整。</div>'
          : '') +
        (L.id
          ? '<div class="row" style="margin-top:8px">' +
            (L.signStatus ? signoffPill(L.signStatus) + '<span class="hint">' + OPC.esc(L.signStatus.reasonText || '') + '</span>' : '') +
            btn('提交这一条审稿', 'act.signoff.submit_item', 'ghost', key) + '</div>'
          : '') +
        '<div class="row" style="margin-top:8px">' + btn('编辑这条', 'act.factory.edit', 'ghost', key) + '</div>');
    return '<div class="goods-box" id="card_' + target + '_' + i + '" style="margin-bottom:10px">' + body + '</div>';
  }

  function renderSingleOut() {
    var out = document.getElementById('singleOut');
    if (!out) return;
    var L = S.factory.lastSingle;
    if (!L) { out.innerHTML = ''; out.classList.add('hidden'); return; }
    out.classList.remove('hidden');
    out.innerHTML = listingCard(L, 0, 'single') +
      '<div class="row" style="margin-top:10px">' + btn('存进商品库', 'act.factory.save1', 'teal') + '</div>';
  }

  function refreshCard(target, i) {
    if (target === 'single') { renderSingleOut(); return; }
    var L = S.factory.batch[i];
    var host = document.getElementById('card_batch_' + i);
    if (host && L) host.outerHTML = listingCard(L, i, 'batch');
  }

  function showRedline(hits, wood) {
    var e = document.getElementById('redline');
    if (!e) return;
    if (hits && hits.length) {
      e.className = 'alert danger';
      e.innerHTML = '<span class="ico">⛔</span><div>含有不能卖的词：<b>' + OPC.esc(hits.join('、')) + '</b>。这一个不会生成。</div>';
    } else if (wood) {
      e.className = 'alert warn';
      e.innerHTML = '<span class="ico">⚠</span><div>没有发现不能卖的内容。提醒：木制品出口要做 <b>熏蒸处理并加 IPPC 标识</b>，否则可能被扣。</div>';
    } else {
      e.className = 'alert ok';
      e.innerHTML = '<span class="ico">✓</span><div>没有发现不能卖的内容，可以生成。</div>';
    }
  }

  /* =========================================================
     页面 4：收款与结汇
     ========================================================= */
  function viewSettlement(host) {
    host.innerHTML = pageHead('收款与结汇',
      '国外卖出去的钱，经过收款商换成人民币，最后到你的银行卡。金额全部由系统按你填的汇率算，不会在页面上悄悄改数。',
      btn('刷新', 'act.settlement.reload', 'ghost'));

    host.appendChild(el('div', '<div class="card"><header><h2>汇总</h2></header><div class="body" id="se_summary"></div></div>'));

    host.appendChild(el('div', '<div class="card"><header><h2>① 记一笔回款</h2></header><div class="body">' +
      '<div class="form-grid c3">' +
      field('在哪家店卖的（可以不选）', '<select id="se_store">' + storeOptions('') + '</select>') +
      field('在哪个平台卖的', '<select id="se_plat">' + storePlatformOptions('') + '</select>') +
      field('收的是什么钱', input('se_cur', 'USD')) +
      field('哪天到账', '<input id="se_date" type="date">') +
      field('卖了多少（外币）', input('se_gross', '1000')) +
      field('平台扣了多少', input('se_pf', '95')) +
      field('通过谁收的', '<select id="se_prov"><option>PingPong</option><option>万里汇</option><option>PayPal</option></select>') +
      field('收款商扣了多少', input('se_prf', '5')) +
      field('换人民币的汇率', input('se_fx', '7.2')) +
      field('换汇手续费（元）', input('se_fxf', '0')) +
      field('打进哪张卡', input('se_acct', '工行***')) +
      field('备注', input('se_note', '本月回款'), '', 2) +
      field('操作', '<div class="row">' + btn('记下来', 'act.settlement.add', 'teal') + '</div>', '', 3) +
      '</div><div id="se_msg" class="hidden" style="margin-top:10px"></div></div></div>'));

    host.appendChild(el('div', '<div class="card"><header><h2>② 对一下账（应该收到多少 vs 实际记了多少）</h2></header><div class="body">' +
      '<div class="form-grid"><div class="field"><label>按理应该收到多少（外币）</label>' + input('se_exp', '900') + '</div>' +
      '<div class="field"><label>&nbsp;</label><div class="row">' + btn('对一下', 'act.settlement.recon', 'teal') + '</div></div></div>' +
      '<div id="se_recon" class="hidden" style="margin-top:10px"></div></div></div>'));

    host.appendChild(el('div', '<div class="card"><header><h2>③ 回款记录</h2></header><div class="body tight" id="se_tbl"></div></div>'));

    host.appendChild(el('div', '<div class="card" id="pp_verify_card"><header><h2>PingPong 开放平台凭证</h2>' +
      '<span class="desc">保存你自己的开放平台凭证并完成官方授权验证；密钥加密保存在门户金库，不回显</span></header><div class="body">' +
      '<div id="pp_account_status" class="hint" style="margin-bottom:8px">正在读取 PingPong 开放平台凭证状态…</div>' +
      '<div class="hint" style="margin-bottom:8px">可在此填写应用编号与应用密钥，或继续使用规芯门户「收款账户 → PingPong」已登记的凭证。验证通过后会自动同步门户状态。' +
      '官方对账单通过 SFTP 对账服务提供（需向 PingPong 申请开通），当前自动拉取未开通时仍使用表格导入，不会伪造交易或回款数据。</div>' +
      '<div class="row">' + btn('配置开放平台凭证', 'act.pp.accountConfig', 'teal') + btn('验证 PingPong 凭证', 'act.pp.verify', 'ghost') + btn('拉取官方 SFTP 对账单', 'act.pp.sftpSync', 'ghost') + '</div>' +
      '<div id="pp_verify_out" class="hidden" style="margin-top:10px"></div>' +
      '</div></div>'));

    host.appendChild(el('div', '<div class="card" id="pp_recon_card"><header><h2>PingPong 官方对账服务（SFTP）</h2>' +
      '<span class="desc">官方对账文件通过安全文件服务下发，需先向 PingPong 申请开通</span></header><div class="body">' +
      '<div id="pp_recon_status" class="hint" style="margin-bottom:8px">正在读取 PingPong 官方对账服务说明…</div>' +
      '<div id="pp_recon_guide"></div></div></div>'));

    host.appendChild(el('div', '<div class="card" id="pp_instore_card"><header><h2>PingPong 终端收款（云 MIS）</h2>' +
      '<span class="desc">按官方 V4 签名规范连接线下 POS / 扫码终端；每个商家使用自己的终端凭证</span></header><div class="body">' +
      '<div id="ppi_status" class="hint" style="margin-bottom:10px">正在读取终端收款配置…</div>' +
      '<div class="row" style="margin-bottom:10px">' + btn('配置终端凭证', 'act.ppi.config', 'ghost') + btn('刷新终端记录', 'act.ppi.reload', 'ghost') + '</div>' +
      '<div class="form-grid c3">' +
      field('金额', input('ppi_amount', '例如 121.23')) +
      field('币种（三位字母）', '<input id="ppi_currency" value="USD" maxlength="3" placeholder="例如 USD / MYR">') +
      field('支付方式', select('ppi_method', ['QR Payment', 'QR-POSScan', 'Card Purchase', 'Octopus'])) +
      field('交易国家（二字码）', input('ppi_country', '例如 MY')) +
      field('设备序列号', input('ppi_device_sn', '例如 NEC300067041')) +
      field('设备型号', input('ppi_device_model', '例如 N950S')) +
      field('收银机设备编号', input('ppi_cashier_id', '例如 111')) +
      field('用户下单 IPv4', input('ppi_ip', '例如 47.98.1.1')) +
      field('订单备注', input('ppi_remark', '可留空')) +
      '</div>' +
      '<div class="row" style="margin-top:10px">' + btn('发起终端收款', 'act.ppi.pay', 'teal') + '</div>' +
      '<div id="ppi_result" class="hidden" style="margin-top:10px"></div>' +
      '<div id="ppi_tbl" style="margin-top:12px"></div>' +
      '<div class="hint" style="margin-top:8px">终端收款和退款会按官方签名规则提交到 PingPong 云 MIS，并在本系统保存交易/退款台账；不会自动生成结算回款，请以官方查询结果和你实际对账为准。</div>' +
      '</div></div>'));

    host.appendChild(el('div', '<div class="card" id="pp_card"><header><h2>批量导入回款（从收款商后台导出）</h2>' +
      '<span class="desc">粘贴表格 → 先看一遍 → 确认再导入</span></header><div class="body">' +
      '<div class="hint" style="margin-bottom:8px">从收款商后台把对账单导出来（存成表格文件），粘贴到下面。需要这几列：交易时间、交易类型、交易币种、交易金额、手续费、入账金额、备注。' +
      '先点「先看一遍」只是检查格式、不会写进系统；确认没问题再点「确认导入」。<b>示例内容是演示流水，直接导入会被拒绝</b>，一定要换成你自己的账单。' +
      '导入后记为人工录入的回款，系统不会替你核对流水真假，请你自己跟后台账单对一遍。</div>' +
      '<div class="form-grid c2">' +
      field('换人民币的汇率', input('pp_fx', '7.2')) +
      field('算到哪个平台', '<select id="pp_plat">' + storePlatformOptions('') + '</select>') +
      field('对账单内容', '<textarea id="pp_csv" rows="5" placeholder="从收款商后台复制粘贴到这里"></textarea>', '', 2) +
      '</div>' +
      '<div class="row" style="margin-top:10px">' + btn('填入示例（只看格式）', 'act.pp.template', 'ghost') +
      btn('先看一遍（不写入）', 'act.pp.preview', 'ghost') + btn('确认导入', 'act.pp.import', 'teal') + '</div>' +
      '<div id="pp_msg" class="hidden" style="margin-top:10px"></div><div id="pp_out" class="hidden" style="margin-top:10px"></div>' +
      '</div></div>'));

    loadSettlements();
    loadPingPongInstore();
    loadPingPongReconciliation();
    loadPingPongAccount();
  }

  var lastInstoreOrders = [];
  var instoreCreds = { configured: false };
  function instoreStatusText(status) {
    var m = {
      INIT: '初始', PROCESSING: '处理中', SUCCESS: '支付成功',
      FAILED: '支付失败', AUTH_SUCCESS: '预授权成功', CANCEL: '已撤销', CLOSED: '已关闭'
    };
    return m[status] || status || '未知';
  }
  function instoreRefundStatusText(status) {
    var m = { ACCEPT_SUCCESS: '受理成功', PROCESSING: '处理中', SUCCESS: '退款成功', FAILED: '退款失败' };
    return m[status] || status || '未知';
  }
  function loadPingPongInstore() {
    var statusBox = document.getElementById('ppi_status');
    Promise.all([OPC.apiGet('/api/settlement/pingpong/instore/credentials'), OPC.apiGet('/api/settlement/pingpong/instore/list')]).then(function (arr) {
      var cred = arr[0] || { configured: false }, list = arr[1] || { orders: [] };
      instoreCreds = cred;
      lastInstoreOrders = list.orders || [];
      if (statusBox) {
        statusBox.innerHTML = cred.configured
          ? '<div class="alert ok" style="margin:0"><span class="ico">✓</span><div><b>终端凭证已配置</b>　环境：' + OPC.esc(cred.environment || '') +
            '；店铺编号 accId：' + OPC.esc(cred.accId || '') + '；商户号 clientId：' + OPC.esc(cred.clientId || '') +
            '；密钥：已加密保存（不显示）</div></div>'
          : '<div class="alert info" style="margin:0"><span class="ico">i</span><div><b>还没有配置终端凭证</b>　点击「配置终端凭证」填写 PingPong 云 MIS 的 accId、clientId 与 secretKey；密钥会加密保存且不再显示。</div></div>';
      }
      var setVal = function (id, v) { var e = document.getElementById(id); if (e && !e.value && v) e.value = v; };
      setVal('ppi_device_sn', cred.defaultDeviceSn); setVal('ppi_device_model', cred.defaultDeviceModel);
      setVal('ppi_cashier_id', cred.defaultCashierDeviceId); setVal('ppi_ip', cred.defaultShopperIp);
      setVal('ppi_country', cred.defaultTradeCountry);
      var box = document.getElementById('ppi_tbl');
      if (!box) return;
      T.mountTable(box, {
        id: 'pp_instore_payments',
        rows: lastInstoreOrders,
        emptyText: '还没有终端收款记录',
        searchPlaceholder: '搜终端订单号或交易流水号…',
        columns: [
          { key: 'createdAt', label: '时间', render: function (r) { return OPC.esc(OPC.fmtDateTime(r.createdAt)); } },
          { key: 'merchantTransactionId', label: '终端订单号', render: function (r) { return '<span class="mono">' + OPC.esc(r.merchantTransactionId) + '</span><div class="hint">' + OPC.esc(r.transactionId || '') + '</div>'; } },
          { key: 'amount', label: '金额', align: 'num', render: function (r) { return OPC.esc(r.amount + ' ' + r.currency); } },
          { key: 'paymentMethod', label: '支付方式' },
          { key: 'status', label: '状态', render: function (r) {
              var cls = r.status === 'SUCCESS' ? 'ok' : (r.status === 'FAILED' || r.status === 'CANCEL' ? 'no' : 'warn');
              return '<span class="pill ' + cls + '">' + OPC.esc(instoreStatusText(r.status)) + '</span>' +
                (r.cancelStatus ? '<div class="hint">取消：' + OPC.esc(r.cancelStatus) + '</div>' : '') +
                (r.refunds && r.refunds.length ? '<div class="hint">退款 ' + r.refunds.length + ' 笔</div>' : '') +
                (r.upstreamAmountMismatch || r.upstreamCurrencyMismatch ? '<div class="hint" style="color:#b45309">官方返回与本地金额币种不一致，请核对</div>' : '') +
                (r.lastIgnoredStatus ? '<div class="hint">已忽略终态回退：' + OPC.esc(r.lastIgnoredStatus) + '</div>' : '');
            } },
          { key: '_act', label: '操作', sortable: false, align: 'right', render: function (r) {
              var s = btn('查询', 'act.ppi.query', 'ghost sm', r.merchantTransactionId);
              if (r.status === 'SUCCESS') s += btn('退款', 'act.ppi.refund', 'ghost sm', r.merchantTransactionId);
              if (r.status === 'PROCESSING' || r.status === 'INIT' || r.status === 'AUTH_SUCCESS') s += btn('取消', 'act.ppi.cancel', 'ghost sm', r.merchantTransactionId);
              if (r.refunds && r.refunds.length) s += btn('退款记录', 'act.ppi.refunds', 'ghost sm', r.merchantTransactionId);
              return s;
            } }
        ]
      }, loadPingPongInstore);
    }).catch(function (e) {
      if (statusBox) statusBox.innerHTML = '<div class="alert warn" style="margin:0">终端收款配置读取失败：' + OPC.esc(OPC.explain(e && e.code, e && e.msg)) + '</div>';
    });
  }

  function loadSettlements() {
    OPC.guard(loadStoresCache()).then(function () {
      var st = document.getElementById('se_store');
      if (st) st.innerHTML = storeOptions(st.value || '');
      var sp = document.getElementById('se_plat');
      if (sp) sp.innerHTML = storePlatformOptions(sp.value || '');
      var pp = document.getElementById('pp_plat');
      if (pp) pp.innerHTML = storePlatformOptions(pp.value || '');
    });
    OPC.guard(OPC.apiGet('/api/settlement/summarize')).then(function (res) {
      if (!res) return;
      var sum = document.getElementById('se_summary');
      if (sum) {
        var byc = res.byCurrency || {};
        var lines = [];
        var cnyTotal = 0;
        for (var k in byc) {
          cnyTotal += Number(byc[k].cnyNet || 0);
          lines.push(OPC.esc(k) + '：' + byc[k].count + ' 单 / 净额 ' + byc[k].netForeign + ' / 人民币 ¥' + Math.round(byc[k].cnyNet * 100) / 100);
        }
        sum.innerHTML = '<div class="grid g3">' +
          kpi('回款笔数', res.total || 0, '你这个账号的全部记录') +
          kpi('收过几种钱', Object.keys(byc).length, lines.join('；') || '还没有记录') +
          kpi('到手人民币', '¥' + Math.round(cnyTotal).toLocaleString('zh-CN'), '扣完各种费用、换成人民币后的净额', 'money') +
          '</div>';
      }
      var box = document.getElementById('se_tbl');
      if (!box) return;
      T.mountTable(box, {
        id: 'settlements',
        rows: res.settlements || [],
        emptyText: '还没有回款记录',
        searchPlaceholder: '搜平台、账户或备注…',
        columns: [
          { key: 'date', label: '日期' },
          { key: 'platform', label: '平台' },
          { key: 'grossAmount', label: '卖了多少', align: 'num' },
          { key: 'netForeign', label: '扣完剩多少（外币）', align: 'num' },
          { key: 'fxRate', label: '汇率', align: 'num' },
          { key: 'cnyNet', label: '到手人民币', align: 'num', render: function (r) { return '¥' + OPC.esc(r.cnyNet); } },
          { key: 'status', label: '状态', render: function (r) { return '<span class="pill ' + (r.status === 'reconciled' ? 'ok' : 'warn') + '">' + (r.status === 'reconciled' ? '已对账' : '待对账') + '</span>'; } },
          { key: 'domesticAccount', label: '打进哪张卡' }
        ]
      }, loadSettlements);
    });
  }

  /* =========================================================
     页面 5：出口报关
     ========================================================= */
  function viewCustoms(host) {
    host.innerHTML = pageHead('出口报关（跨境电商 9610）',
      '平台只做授权对接、单证准备、资料流转与系统集成，不作为收发货人、报关企业、跨境电商交易平台或申报主体；实际申报由具备资质的商家、物流公司、外贸公司或报关企业完成。具体税则以报关行和海关确认结果为准。',
      btn('刷新', 'act.customs.reload', 'ghost'));

    host.appendChild(el('div', '<div class="alert warn" style="margin-bottom:12px"><span class="ico">!</span><div>' +
      '<b>只有收到外部申报回执，系统才会记为「已申报 / 已放行」。</b>' +
      '未开启授权申报通道时请导出清单交实际申报主体或报关行；拿到官方回执后点「录入官方回执」。旧的本地人工标记仅保留历史兼容，不代表官方结果。</div></div>'));

    host.appendChild(el('div', '<div class="card" id="cu_role_card"><header><h2>平台角色与两条履约路径</h2>' +
      '<span class="desc">小件可走物流公司直发，也可走外贸公司/代理出口；平台不冒充任何申报主体</span></header><div class="body">' +
      '<div id="cu_role" class="hint">正在读取平台角色边界与履约路径…</div></div></div>'));

    host.appendChild(el('div', '<div class="card"><header><h2>外部申报通道</h2>' +
      '<span class="desc" id="cu_adapter_desc">正在读取当前申报通道…</span></header><div class="body" id="cu_adapter"></div></div>'));

    host.appendChild(el('div', '<div class="card" id="cu_guide_card"><header><h2>单一窗口官方办事指南（跨境电商 9610）</h2>' +
      '<span class="desc">按中国国际贸易单一窗口与海关公开规则整理；具体以所在地电子口岸和海关确认结果为准</span></header><div class="body">' +
      '<div id="cu_guide_status" class="hint" style="margin-bottom:8px">正在读取单一窗口办事要点…</div>' +
      '<div id="cu_guide"></div></div></div>'));

    host.appendChild(el('div', '<div class="card"><header><h2>① 新建一票报关</h2></header><div class="body">' +
      '<div class="form-grid">' +
      '<div class="stack">' +
      field('申报方式', select('cu_type', ['清单核放', '汇总申报'])) +
      field('哪家物流', input('cu_carrier', '4PX')) +
      field('运单号（多个用逗号隔开，可以不填）', input('cu_track', 'LZ123,LZ124')) +
      '</div>' +
      '<div class="stack">' +
      field('这票里有什么（一行一个货，用竖线 | 隔开）',
        '<textarea id="cu_items" rows="5" placeholder="E1|P1|4202.92|帆布托特包|Canvas Tote Bag|2|件|0.5|38|US|38×42cm|无品牌|19|0.6|中国|"></textarea>',
        '订单号 | 货号 | HS编码 | 中文品名 | 英文品名 | 数量 | 单位 | 净重kg | 总价USD | 目的国；后面可选继续填：规格型号 | 品牌 | 单价USD | 毛重kg | 原产国 | 许可证/证书 | 运单号') +
      '</div>' +
      '</div>' +
      '<div class="row" style="margin-top:12px">' + btn('建好这一票', 'act.customs.add', 'teal') + '</div>' +
      '<div id="cu_msg" class="hidden" style="margin-top:10px"></div></div></div>'));

    host.appendChild(el('div', '<div class="card"><header><h2>② 报关资料（报关行/实际申报主体会要）</h2>' +
      '<span class="desc">缺了不会拦住草稿，但会在“资料完整度”里标出来；资料属于实际申报主体，正式申报仍以报关行/单一窗口为准</span></header><div class="body">' +
      '<div class="form-grid c3">' +
      field('境内收发货人', input('cu_consignor', '公司/个体户全称')) +
      field('统一社会信用代码', input('cu_consignor_code', '营业执照上的代码')) +
      field('境外收发货人', input('cu_consignee', '海外买家/公司')) +
      field('境外地址', input('cu_overseas_addr', '街道、城市、国家、邮编'), '', 2) +
      field('电商企业', input('cu_ecom', '店铺背后的企业')) +
      field('电商平台', input('cu_platform', '如 Shopify')) +
      field('物流企业', input('cu_logistics', '承运/货代公司')) +
      field('贸易国', input('cu_trade_country', '如 US')) +
      field('原产国', input('cu_origin', '中国')) +
      field('目的国', input('cu_dest', '如 US')) +
      field('运输方式', select('cu_transport', ['空运', '海运', '铁路', '公路', '邮政'])) +
      field('成交方式', select('cu_terms', ['FOB', 'CIF', 'CFR', 'EXW', 'DDP', 'DAP'])) +
      field('币制', select('cu_currency', ['USD', 'EUR', 'GBP', 'JPY', 'CNY'])) +
      field('毛重（kg）', input('cu_gross', '')) +
      field('件数', input('cu_pkg_count', '')) +
      field('包装种类', select('cu_pkg_type', ['纸箱', '编织袋', '木箱', '其他'])) +
      field('发票号', input('cu_invoice', '')) +
      field('合同号', input('cu_contract', '')) +
      field('目的港', input('cu_port', '')) +
      field('许可证/证书编号', input('cu_license', '没有就留空')) +
      field('标记唛码', input('cu_marks', '')) +
      field('申报地海关代码（4位）', input('cu_customs_code', '例如 1500')) +
      field('出口口岸代码（4位）', input('cu_port_code', '例如 1501')) +
      field('指运港代码（3–4位）', input('cu_pod_code', '例如 LAX')) +
      field('电商平台代码', input('cu_ebp_code', '平台海关登记编号或统一社会信用代码')) +
      field('电商平台名称', input('cu_ebp_name', '平台登记名称')) +
      field('物流企业代码', input('cu_logistics_code', '物流企业海关登记编号或统一社会信用代码')) +
      field('电商企业代码', input('cu_ebc_code', '不填默认取统一社会信用代码')) +
      field('申报企业代码', input('cu_agent_code', '不填默认取统一社会信用代码')) +
      field('申报企业名称', input('cu_agent_name', '不填默认取境内收发货人')) +
      field('生产销售单位代码', input('cu_owner_code', '未在海关登记填 NO')) +
      field('生产销售单位名称', input('cu_owner_name', '不填默认取境内收发货人')) +
      field('申报业务类型', select('cu_stats_flag', [['B', 'B 汇总申报（跨境电商出口 9610，商品编码 10 位）'], ['A', 'A 简化申报（跨境电商出口 9610，商品编码 4 位，不汇总报关单）']])) +
      field('数据交换平台编号', input('cu_dxp_id', 'dxpId；也可由平台统一配置')) +
      field('运费（CNY）', input('cu_freight', '0', 'number')) +
      field('保费（CNY）', input('cu_insured', '0', 'number')) +
      field('出口日期（YYYYMMDD）', input('cu_export_date', '不填取申报日期')) +
      field('清单备注', input('cu_note', '可留空')) +
      '</div>' +
      '<div class="hint">以上带“海关代码”的资料用于生成 9610 出口清单 CEB603 报文；提交外部申报时必填。资料应属于实际履约/申报主体（商家、物流公司、外贸公司或报关企业），平台不冒充收发货人、电商平台或申报企业。商品编码按 B 汇总申报填 10 位、A 简化申报填 4 位；同一批次只放同一订单号。系统不做税则判断，也不冒充官方申报。</div>' +
      '</div></div>'));

    host.appendChild(el('div', '<div class="card" id="cu_summary_card"><header><h2>汇总申报（八同原则）</h2>' +
      '<span class="desc">按已放行且有官方回执、业务类型 B 的跨境电商 9610 批次归并；供报关行/单一窗口汇总申报复核，系统不代替正式申报</span></header><div class="body">' +
      '<div class="form-grid c3" style="align-items:end">' +
      field('所属月份（可空，YYYY-MM）', '<input id="cu_sum_month" placeholder="例如 2026-12">') +
      '<div class="field"><label>&nbsp;</label><div class="row">' + btn('生成汇总申报参考', 'act.customs.summaryDecl', 'teal') + '</div></div>' +
      '</div><div id="cu_summary_out" class="hidden" style="margin-top:10px"></div></div></div>'));

    host.appendChild(el('div', '<div class="card"><header><h2>③ 报关记录</h2></header><div class="body tight" id="cu_tbl"></div></div>'));

    host.appendChild(el('div', '<div class="card"><header><h2>④ 海关商品编码参考（HS 编码）</h2>' +
      '<span class="desc">只是参考，最终以报关行和海关税则确认为准</span></header><div class="body tight" id="cu_hs_tbl"></div></div>'));

    loadCustoms();
    loadCustomsAdapter();
    loadHs();
    loadCustomsGuide();
  }

  var lastCustomsRows = [];
  var lastCustomsSummary = null;
  function loadCustomsAdapter() {
    OPC.apiGet('/api/customs/adapter').then(function (res) {
      var box = document.getElementById('cu_adapter');
      var desc = document.getElementById('cu_adapter_desc');
      if (!box || !res) return;
      if (desc) desc.textContent = '当前通道：' + (res.label || res.mode || '未知') + '（仅限实际申报主体授权）';
      box.innerHTML = '<div class="alert ' + (res.configured ? 'ok' : 'info') + '" style="margin:0"><span class="ico">i</span><div>' +
        '<b>' + (res.configured ? '授权申报通道已开启' : '当前未开启授权申报通道') + '</b>　' +
        OPC.esc(res.hint || '') +
        '<div class="hint" style="margin-top:6px">平台只做授权对接与单证流转，不作为收发货人、报关企业或申报主体。适配器版本：' + OPC.esc(res.version || '') + '；提交失败会保留原始请求与回执，可在「提交记录」里查看并重试或人工录入官方回执。</div></div></div>';
    }).catch(function () {
      var box = document.getElementById('cu_adapter');
      if (box) box.innerHTML = '<div class="alert warn" style="margin:0">自动申报通道状态读取失败，仍可导出清单交报关行并人工录入官方回执。</div>';
    });
  }

  function loadCustoms() {
    OPC.guard(OPC.apiGet('/api/customs/list')).then(function (res) {
      if (!res) return;
      var box = document.getElementById('cu_tbl');
      if (!box) return;
      lastCustomsRows = res.batches || [];
      T.mountTable(box, {
        id: 'customs',
        rows: lastCustomsRows,
        emptyText: '还没有报关记录',
        searchPlaceholder: '搜票号或物流公司…',
        columns: [
          { key: 'batchNo', label: '票号', render: function (r) { return '<span class="mono">' + OPC.esc(r.batchNo) + '</span>'; } },
          { key: 'declareType', label: '申报方式' },
          { key: 'totalQty', label: '件数', align: 'num' },
          { key: 'totalWeightKg', label: '重量 kg', align: 'num' },
          { key: 'totalAmountUsd', label: '金额 USD', align: 'num', render: function (r) { return '$' + OPC.esc(r.totalAmountUsd); } },
          {
            key: 'status', label: '状态', render: function (r) {
              if (r.officialReceipt) {
                if (r.status === 'released') return '<span class="pill ok">已放行（官方回执）</span>';
                if (r.status === 'submitted') return '<span class="pill info">已申报（官方回执）</span>';
              }
              if (r.status === 'draft') {
                var last = r.lastSubmission || {};
                if (last.status === 'failed' || last.status === 'rejected' || last.status === 'pending') {
                  return '<span class="pill warn">未申报</span><div class="hint">' + (last.status === 'pending' ? '等待海关回执' : '上次外部提交失败') + '</div>';
                }
                return '<span class="pill warn">未申报</span>';
              }
              return '<span class="pill">本地标记（非官方）</span>';
            }
          },
          {
            key: 'officialReceiptNo', label: '官方回执', render: function (r) {
              if (!r.officialReceipt || !r.officialReceiptNo) return '<span class="muted">—</span>';
              return '<span class="mono">' + OPC.esc(r.officialReceiptNo) + '</span>' +
                (r.declarationSource === 'manual-official-receipt' ? '<div class="hint">人工录入</div>' : '<div class="hint">外部回执</div>');
            }
          },
          {
            key: 'completeness', label: '资料完整度', sortable: false, render: function (r) {
              var c = r.completeness || {};
              var score = c.score === undefined ? '—' : c.score + '%';
              var cls = c.ok ? 'ok' : 'warn';
              return '<span class="pill ' + cls + '">' + OPC.esc(score) + '</span>' +
                (c.missing && c.missing.length ? '<div class="hint">缺 ' + c.missing.length + ' 项</div>' : '');
            }
          },
          {
            key: '_act', label: '操作', sortable: false, align: 'right', render: function (r) {
              var s = '';
              if (r.status === 'draft') {
                var last = r.lastSubmission || {};
                if (last.status === 'failed' || last.status === 'rejected' || last.status === 'pending') s += btn(last.status === 'pending' ? '重试/查询回执' : '重试外部申报', 'act.customs.retry', 'teal sm', r.id);
                else s += btn('提交外部申报', 'act.customs.declare', 'teal sm', r.id);
                s += btn('录入官方回执', 'act.customs.receipt', 'teal sm', r.id);
              }
              if (r.status === 'submitted' && r.officialReceipt) s += btn('录入放行回执', 'act.customs.receipt', 'teal sm', r.id);
              if (r.status !== 'released') s += btn('导入 CEB604 回执', 'act.customs.importReceipt', 'teal sm', r.id);
              s += btn('看 CEB603', 'act.customs.ceb603', 'ghost sm', r.id);
              s += btn('看清单', 'act.customs.manifest', 'ghost sm', r.id);
              if (r.declarationAttempts && r.declarationAttempts.length) s += btn('提交记录', 'act.customs.attempts', 'ghost sm', r.id);
              return s;
            }
          }
        ]
      }, loadCustoms);
    });
  }
  function loadHs() {
    OPC.guard(OPC.apiGet('/api/customs/hsref')).then(function (res) {
      if (!res) return;
      var box = document.getElementById('cu_hs_tbl');
      if (!box) return;
      var list = res.hsRef || [];
      box.innerHTML = list.length
        ? '<div class="table-wrap"><table class="dt"><thead><tr><th>商品编码</th><th>中文品名</th><th>英文品名</th><th>说明</th></tr></thead><tbody>' +
          list.map(function (h) {
            return '<tr><td class="mono">' + OPC.esc(h.hs) + '</td><td>' + OPC.esc(h.nameCn) + '</td><td>' + OPC.esc(h.nameEn) + '</td><td class="muted">' + OPC.esc(h.note) + '</td></tr>';
          }).join('') + '</tbody></table></div>'
        : '<div class="alert info">当前这套规则没有附带商品编码参考。报关时请让报关行按你的货给出编码，系统不会自己编一个。</div>';
    });
  }

  /* =========================================================
     页面 6：发货与物流
     ========================================================= */
  function viewLogistics(host) {
    host.innerHTML = pageHead('发货与物流',
      '算运费、建运单、记物流进度。云途官方物流由平台统一开通，全部入驻商家共享；其他货代与人工记录会如实标明来源，不会编造运费或轨迹。',
      btn('刷新', 'act.logistics.reload', 'ghost'));

    host.appendChild(el('div', '<div class="card" id="yx_card"><header><h2>云途物流官方连接</h2>' +
      '<span class="desc">平台统一开通并维护凭证，全部入驻商家共享；本商家的运单与轨迹数据独立保存</span></header><div class="body">' +
      '<div id="yx_status" class="hint" style="margin-bottom:10px">正在读取平台云途通道状态…</div>' +
      '<div class="row" style="margin-bottom:10px">' + btn('刷新云途状态', 'act.yx.reload', 'ghost') + '</div>' +
      '<div id="yx_msg" class="hidden" style="margin-bottom:10px"></div>' +
      '<div class="hint" style="margin-bottom:10px">云途官方物流由平台作为服务平台统一接入：平台负责在「平台管理 → 平台物流通道」维护凭证与默认发件人，入驻商家无需填写或查看密钥，可直接在下方查询物流产品、试算运费、创建运单、查轨迹、获取面单与撤销运单。每个商家只能看到和操作自己的运单记录。</div>' +
      '<h3>① 查询物流产品与官方运费试算</h3>' +
      '<div class="form-grid c4">' +
      field('目的国家（二字码）', input('yx_country', '例如 US')) +
      field('重量（kg）', input('yx_weight', '0.5')) +
      field('重量单位', '<select id="yx_wunit"><option value="KG">KG（千克）</option><option value="G">G（克）</option><option value="LBS">LBS（磅）</option></select>') +
      field('包裹类型', '<select id="yx_ptype"><option value="C">普货</option><option value="E">带电</option><option value="F">特货</option></select>') +
      field('邮编（可空）', input('yx_postal', '例如 90001')) +
      field('产品组（可空）', input('yx_pgroup', '例如 SP')) +
      field('长/宽/高（cm，可空）', '<div class="row"><input id="yx_len" placeholder="长"><input id="yx_wid" placeholder="宽"><input id="yx_hgt" placeholder="高"></div>') +
      field('件数（可空）', input('yx_pieces', '1')) +
      '</div>' +
      '<div class="row" style="margin-top:10px">' + btn('查询云途物流产品', 'act.yx.products', 'ghost') + btn('云途官方运费试算', 'act.yx.price', 'teal') + '</div>' +
      '<div id="yx_products_out" class="hidden" style="margin-top:10px"></div>' +
      '<div id="yx_price_out" class="hidden" style="margin-top:10px"></div>' +
      '<h3 style="margin-top:16px">② 通过云途官方创建运单</h3>' +
      '<div class="form-grid c3">' +
      field('物流产品编码', input('yx_product_code', '例如 THPHR')) +
      field('客户订单号（可空）', input('yx_cust_order', '例如 SHOP-1001')) +
      field('面单格式', '<select id="yx_label_type"><option value="PDF">PDF</option><option value="PNG">PNG</option><option value="ZPL">ZPL</option></select>') +
      field('收件人名字', input('yx_r_first', 'John')) +
      field('收件人姓氏（可空）', input('yx_r_last', '')) +
      field('收件国家（二字码）', input('yx_r_country', '例如 US')) +
      field('省/州（可空）', input('yx_r_province', '')) +
      field('城市', input('yx_r_city', '')) +
      field('邮编', input('yx_r_postal', '')) +
      field('联系电话', input('yx_r_phone', '')) +
      field('邮箱（可空）', input('yx_r_email', '')) +
      field('公司（可空）', input('yx_r_company', '')) +
      field('收件地址（每行一段，最多 3 行）', '<textarea id="yx_r_addr" rows="2" placeholder="街道地址"></textarea>', '', 2) +
      field('包裹重量（kg）', input('yx_pkg_w', '0.5')) +
      field('包裹长/宽/高（cm）', '<div class="row"><input id="yx_pkg_l" value="1" placeholder="长"><input id="yx_pkg_wd" value="1" placeholder="宽"><input id="yx_pkg_h" value="1" placeholder="高"></div>') +
      field('货物类型', '<select id="yx_sensitive"><option value="W">包裹</option><option value="D">文件</option><option value="F">分单</option><option value="L">信封</option></select>') +
      field('申报英文品名', input('yx_d_name_en', '例如 Incense')) +
      field('申报中文品名（可空）', input('yx_d_name_local', '')) +
      field('货号（SKU，可空；多包裹必填）', input('yx_d_sku', '填写货号，例如 SKU-001')) +
      field('申报数量', input('yx_d_qty', '1')) +
      field('申报单价', input('yx_d_price', '10')) +
      field('申报单重（kg）', input('yx_d_weight', '0.5')) +
      field('申报币种', input('yx_d_currency', 'USD')) +
      field('海关商品编码（HS，可空）', input('yx_d_hs', '')) +
      '</div>' +
      '<div class="hint" style="margin-top:6px">下单时会自动使用平台在「平台管理 → 平台物流通道」保存的默认发件人资料；如果默认发件人没有保存，云途可能拒绝收件。</div>' +
      '<div class="row" style="margin-top:10px">' + btn('提交云途官方下单', 'act.yx.order', 'teal') + '</div>' +
      '<div id="yx_order_out" class="hidden" style="margin-top:10px"></div>' +
      '<h3 style="margin-top:16px">③ 查询运单、轨迹、面单与撤销</h3>' +
      '<div class="form-grid c3">' +
      field('运单号 / 客户订单号 / 跟踪号', input('yx_lookup', '例如 YT2231431267000001')) +
      field('轨迹范围', '<select id="yx_track_full"><option value="0">当前轨迹</option><option value="1">全程轨迹</option></select>') +
      '</div>' +
      '<div class="row" style="margin-top:10px">' + btn('查运单详情', 'act.yx.orderinfo', 'ghost') + btn('查官方轨迹', 'act.yx.track', 'teal') + btn('获取面单', 'act.yx.label', 'ghost') + btn('撤销运单', 'act.yx.cancel', 'danger') + '</div>' +
      '<div class="hint" style="margin-top:6px">撤销运单请填写云途运单号；撤销前会再次确认。获取面单只显示官方返回的链接或字符流，不会把面单写入其他位置。</div>' +
      '<div id="yx_lookup_out" class="hidden" style="margin-top:10px"></div>' +
      '<h3 style="margin-top:16px">④ 轨迹订阅关系</h3>' +
      '<div class="form-grid c3">' +
      field('运单号（多个用英文逗号隔开，最多 50 个）', input('yx_sub_waybills', '例如 YT2231431267000001')) +
      field('订阅模式', '<select id="yx_sub_type"><option value="A">全程轨迹</option><option value="F">头程轨迹（国内）</option><option value="L">末端轨迹（国外派送）</option><option value="N">隐藏轨迹</option><option value="EL">电子预报加末端轨迹</option><option value="ANC">全程轨迹（不含下单）</option></select>') +
      field('可查询号码类型（C 订单号 / Y 运单号 / T 跟踪号，逗号分隔）', input('yx_sub_query', 'Y')) +
      field('物流产品编码', input('yx_sub_product', '例如 THPHR')) +
      field('产品订阅国家（可空，逗号分隔二字码）', input('yx_sub_countries', '例如 US,CA')) +
      '</div>' +
      '<div class="row" style="margin-top:10px">' +
      btn('按运单号订阅', 'act.yx.suborder', 'teal') + btn('取消运单订阅', 'act.yx.unsuborder', 'ghost') + btn('查询运单订阅', 'act.yx.getsuborder', 'ghost') +
      btn('按产品订阅', 'act.yx.subship', 'teal') + btn('取消产品订阅', 'act.yx.unsubship', 'ghost') + btn('查询产品订阅', 'act.yx.getsubship', 'ghost') +
      '</div>' +
      '<div class="hint" style="margin-top:6px">这里只登记或查询云途官方的轨迹订阅关系；实际轨迹请用上方「查官方轨迹」读取。系统不会把订阅配置冒充成轨迹明细。</div>' +
      '<div id="yx_sub_out" class="hidden" style="margin-top:10px"></div>' +
      '</div></div>'));

    host.appendChild(el('div', '<div class="card"><header><h2>① 算一下运费</h2><span id="rc_badge" class="pill">正在读取运价…</span></header><div class="body">' +
      '<div class="form-grid c4">' +
      field('走哪家', select('lo_carrier', ['4PX', '云途', '燕文'])) +
      field('哪种服务', '<select id="lo_service"></select>') +
      field('多重（kg）', input('lo_w', '0.5')) +
      field('寄到哪个国家', input('lo_country', '美国')) +
      field('操作', '<div class="row">' + btn('算运费', 'act.logistics.quote', 'teal') + '</div>', '', 4) +
      '</div><div id="lo_quote" class="hidden" style="margin-top:10px"></div></div></div>'));

    host.appendChild(el('div', '<div class="card"><header><h2>② 建一张运单</h2></header><div class="body">' +
      '<div class="form-grid c4">' +
      field('走哪家', select('lo_c2', ['4PX', '云途', '燕文'])) +
      field('哪种服务', '<select id="lo_s2"></select>') +
      field('多重（kg）', input('lo_w2', '0.5')) +
      field('寄到哪个国家', input('lo_country2', '美国')) +
      field('收件人', input('lo_name', 'John')) +
      field('订单号', input('lo_order', '例如：SHOP-1001')) +
      field('报关价值（美元）', input('lo_val', '60')) +
      field('从哪个仓发', input('lo_wh', '义乌/国内集运仓')) +
      field('操作', '<div class="row">' + btn('建运单', 'act.logistics.add', 'teal') + '</div>', '', 4) +
      '</div><div id="lo_msg" class="hidden" style="margin-top:10px"></div></div></div>'));

    host.appendChild(el('div', '<div class="card"><header><h2>③ 记一下货到哪了</h2>' +
      '<span class="desc">你自己记的进度，不是物流公司的实时轨迹</span></header><div class="body">' +
      '<div class="hint" style="margin-bottom:8px">这张卡片只是人工记录：改状态、写地点和备注，不会自动拉取物流公司轨迹，也不会把这里的改动传给物流公司。云途官方轨迹请使用上方「云途物流官方连接 → 查官方轨迹」。</div>' +
      '<div class="form-grid c4">' +
      field('哪张运单', input('lo_sid', 'SHP-...')) +
      field('现在到哪一步了', '<select id="lo_status"><option value="created">刚建好，还没交寄</option><option value="in_transit">在路上</option><option value="delivered">已签收</option><option value="exception">出问题了</option></select>') +
      field('现在在哪', input('lo_loc', '成都')) +
      field('备注', input('lo_note', '已交寄')) +
      field('操作', '<div class="row">' + btn('记下来', 'act.logistics.track', 'teal') + '</div>', '', 4) +
      '</div></div></div>'));

    host.appendChild(el('div', '<div class="card"><header><h2>④ 我的运单</h2></header><div class="body tight" id="lo_tbl"></div></div>'));

    loadYunexpress();
    loadRatecard();
    loadLogistics();
  }

  function serviceLinksHtml(links) {
    return (links || []).map(function (l) {
      return '<a href="' + OPC.esc(l.url || '') + '" target="_blank" rel="noopener">' + OPC.esc(l.label || '') + '</a>';
    }).join(' · ');
  }
  function renderServiceList(items) {
    return '<div style="display:grid;gap:8px;margin-bottom:8px">' + (items || []).map(function (s) {
      var cls = s.state === 'implemented' ? 'ok' : (s.state === 'application_required' ? 'warn' : '');
      return '<div><span class="pill ' + cls + '">' + OPC.esc(s.stateLabel || '') + '</span> <b>' + OPC.esc(s.name || '') + '</b>' +
        '<div class="hint">' + OPC.esc(s.desc || '') + '</div></div>';
    }).join('') + '</div>';
  }
  function pingpongReconHtml(guide) {
    if (!guide) return '';
    var html = '<details style="margin-top:8px"><summary>查看 PingPong 官方对账服务（SFTP）申请与账单说明</summary>' +
      '<div class="hint" style="margin-top:6px">' + OPC.esc(guide.applyNote || '') + '</div>' +
      '<div class="hint">申请材料：' + (guide.materials || []).map(OPC.esc).join('；') + '</div>' +
      '<div class="hint">测试地址：' + OPC.esc((guide.sftp && guide.sftp.test) || '') + '；生产地址：' + OPC.esc((guide.sftp && guide.sftp.production) || '') + '</div>' +
      '<div class="hint">目录规则：' + OPC.esc(guide.pathRule || '') + '</div>';
    if (guide.cycles && guide.cycles.length) {
      html += '<div class="hint">账单周期：' + guide.cycles.map(function (c) {
        return OPC.esc((c.type || '') + '（' + (c.when || '') + '，' + (c.range || '') + '）：' + (c.note || ''));
      }).join('；') + '</div>';
    }
    html += '<div class="hint">' + OPC.esc(guide.cyclesNote || '') + '</div>' +
      '<div class="hint">对账单包含：' + (guide.sheets || []).map(OPC.esc).join('；') + '</div>' +
      '<div class="hint">' + OPC.esc(guide.fieldNote || '') + '</div>' +
      '<div class="hint">' + OPC.esc(guide.boundary || '') + '</div></details>';
    return html;
  }
  function platformRoleHtml(ex) {
    var role = (ex && ex.platformRole) || {};
    var paths = (ex && ex.fulfillmentPaths) || [];
    var html = '<div class="hint"><b>' + OPC.esc(role.label || '第三方平台/技术服务商') + '</b>：' + OPC.esc((ex && ex.platformBoundary) || '') + '</div>';
    if (paths.length) {
      html += '<div class="hint" style="margin-top:8px"><b>两条履约路径（可并行，但每票订单只能有一个实际履约/申报主体）：</b><ul style="margin:4px 0 0 18px">';
      paths.forEach(function (p) {
        html += '<li><b>' + OPC.esc(p.name || '') + '</b>：' + OPC.esc(p.scene || '') +
          ' 申报主体：' + OPC.esc(p.declaringParty || '') +
          '；平台职责：' + OPC.esc((p.platformRole || []).join('；')) +
          '；平台禁止：' + OPC.esc((p.platformMustNot || []).join('；')) + '</li>';
      });
      html += '</ul></div>';
    }
    if (ex && ex.qualificationScopeNote) html += '<div class="hint">' + OPC.esc(ex.qualificationScopeNote) + '</div>';
    return html;
  }
  function singleWindowGuideHtml(guide) {
    if (!guide) return '';
    var ex = guide.export9610 || {};
    var html = '<details style="margin-top:8px"><summary>查看单一窗口官方服务目录与跨境电商 9610 办事要点</summary>' +
      '<div class="hint" style="margin-top:6px">' + OPC.esc(guide.summary || '') + '</div>' +
      '<div class="hint">公开服务类别：' + (guide.categories || []).map(OPC.esc).join('、') + '。' + OPC.esc(guide.scopeNote || '') + '</div>';
    if (ex.qualificationSteps && ex.qualificationSteps.length) {
      html += '<div class="hint"><b>实际履约/申报主体资质与备案（平台自身不作为申报主体）：</b><ul style="margin:4px 0 0 18px">' +
        ex.qualificationSteps.map(function (x) { return '<li>' + OPC.esc(x) + '</li>'; }).join('') + '</ul></div>';
    }
    if (ex.declarationSteps && ex.declarationSteps.length) {
      html += '<div class="hint"><b>申报流程：</b><ul style="margin:4px 0 0 18px">' +
        ex.declarationSteps.map(function (x) { return '<li>' + OPC.esc(x) + '</li>'; }).join('') + '</ul></div>';
    }
    if (ex.eightSame && ex.eightSame.length) {
      html += '<div class="hint"><b>“八同原则”：</b>' + ex.eightSame.map(OPC.esc).join('、') + '</div>';
    }
    if (ex.statisticsModes && ex.statisticsModes.length) {
      html += '<div class="hint"><b>业务类型：</b><ul style="margin:4px 0 0 18px">' +
        ex.statisticsModes.map(function (m) { return '<li>' + OPC.esc((m.label || '') + '：' + (m.rule || '')) + '</li>'; }).join('') + '</ul></div>';
    }
    if (ex.policies && ex.policies.length) {
      html += '<div class="hint"><b>公开政策依据：</b><ul style="margin:4px 0 0 18px">' +
        ex.policies.map(function (x) { return '<li>' + OPC.esc(x) + '</li>'; }).join('') + '</ul></div>';
    }
    if (ex.contacts && ex.contacts.length) {
      html += '<div class="hint"><b>官方联系方式：</b>' + ex.contacts.map(function (c) { return OPC.esc((c.name || '') + ' ' + (c.value || '')); }).join('；') + '</div>';
    }
    var ad = guide.adapter || {};
    if (ad.boundary) html += '<div class="hint">' + OPC.esc(ad.boundary) + '</div>';
    html += '</details>';
    return html;
  }
  function loadPlatformServices() {
    var ppStatus = document.getElementById('admin_pingpong_status');
    var cusStatus = document.getElementById('admin_customs_status');
    if (!ppStatus && !cusStatus) return;
    OPC.apiGet('/api/admin/services/overview').then(function (res) {
      if (!res || !res.ok) return;
      var pp = res.pingpong || {}, cus = res.customs || {};
      if (ppStatus) {
        var st = pp.stats || {};
        ppStatus.innerHTML = '<div class="alert info" style="margin:0"><span class="ico">i</span><div><b>PingPong 平台服务</b>　已配置终端收款的商家：' +
          OPC.esc(String(st.configuredMerchants || 0)) + ' 家；终端收款记录：' + OPC.esc(String(st.orders || 0)) + ' 笔；退款记录：' +
          OPC.esc(String(st.refunds || 0)) + ' 笔。' + OPC.esc(pp.note || '') + '</div></div>';
      }
      var ppBody = document.getElementById('admin_pingpong_body');
      if (ppBody) {
        var st2 = pp.stats || {}, by = st2.byStatus || {};
        ppBody.innerHTML = '<div class="hint" style="margin-bottom:8px">' + OPC.esc(pp.summary || '') + '</div>' +
          '<div class="hint" style="margin-bottom:8px">终端交易状态：成功 ' + OPC.esc(String(by.SUCCESS || 0)) + ' 笔；处理中 ' +
          OPC.esc(String(by.PROCESSING || 0)) + ' 笔；失败 ' + OPC.esc(String(by.FAILED || 0)) + ' 笔；已关闭或撤销 ' +
          OPC.esc(String((by.CLOSED || 0) + (by.CANCEL || 0))) + ' 笔。</div>' +
          renderServiceList(pp.services || []) +
          pingpongReconHtml(pp.reconciliation) +
          '<div class="hint" style="margin-top:8px">官方入口：' + serviceLinksHtml(pp.officialLinks || []) + '</div>';
      }
      if (cusStatus) {
        var ad = cus.adapter || {}, cs = cus.stats || {}, ch = cus.channel || {};
        var chMode = ch.mode === 'broker_http' ? '报关行/外综服/物流授权网关' : (ch.mode === 'single_window_http' ? '实际申报主体授权的单一窗口网关' : '人工/清单导出');
        var chSaved = ch.configured ? ('平台报关授权通道配置：' + chMode + '；签名：' + (ch.signatureMode === 'signer_http' ? '独立签名服务' : '由授权网关完成') + '；访问令牌：' + ((ch.hasBrokerToken || ch.hasSingleWindowToken || ch.hasSignerToken) ? '已加密保存' : '未保存')) : '尚未保存平台报关授权通道配置（可使用服务器环境配置或人工/清单导出）';
        cusStatus.innerHTML = '<div class="alert ' + (ad.configured ? 'ok' : 'info') + '" style="margin:0"><span class="ico">' + (ad.configured ? '✓' : 'i') + '</span><div><b>' +
          OPC.esc(ad.configured ? '授权申报通道已开启（平台不是申报主体）' : '当前未开启授权申报通道') + '</b>　通道：' + OPC.esc(ad.label || ad.mode || '') +
          '；申报程序版本：' + OPC.esc(ad.version || '') + '；平台报关批次：' + OPC.esc(String(cs.batches || 0)) +
          ' 票；提交尝试：' + OPC.esc(String(cs.attempts || 0)) + ' 次。' + OPC.esc(chSaved) + '。' + OPC.esc(cus.note || '') + '</div></div>';
      }
      var cusBody = document.getElementById('admin_customs_body');
      if (cusBody) {
        var ad2 = cus.adapter || {};
        cusBody.innerHTML = '<div class="hint" style="margin-bottom:8px">' + OPC.esc(ad2.hint || '') + '</div>' +
          singleWindowGuideHtml(cus.guide) +
          '<div class="hint" style="margin-top:8px">官方入口：' + serviceLinksHtml((cus.guide || {}).officialLinks || []) + '</div>';
      }
    }).catch(function (e) {
      var msg = OPC.explain(e && e.code, e && e.msg);
      if (ppStatus) ppStatus.innerHTML = '<div class="alert warn" style="margin:0">PingPong 平台服务状态读取失败：' + OPC.esc(msg) + '</div>';
      if (cusStatus) cusStatus.innerHTML = '<div class="alert warn" style="margin:0">平台报关服务状态读取失败：' + OPC.esc(msg) + '</div>';
    });
  }
  function loadPingPongAccount() {
    var box = document.getElementById('pp_account_status');
    if (!box) return;
    OPC.apiGet('/api/settlement/pingpong/account').then(function (res) {
      if (!res || !res.ok) return;
      if (!res.configured) {
        box.innerHTML = '<div class="alert info" style="margin:0"><span class="ico">i</span><div><b>还没有保存 PingPong 开放平台凭证</b>　点击「配置开放平台凭证」填写；密钥只加密保存，不回显。</div></div>';
        return;
      }
      var ok = res.verified === true;
      box.innerHTML = '<div class="alert ' + (ok ? 'ok' : 'warn') + '" style="margin:0"><span class="ico">' + (ok ? '✓' : '!') + '</span><div><b>' +
        (ok ? 'PingPong 开放平台凭证已验证' : 'PingPong 开放平台凭证已保存（尚未验证）') + '</b>　环境：' +
        OPC.esc(res.environment || '—') + '；应用编号：' + OPC.esc(res.appIdMasked || '已保存') +
        (res.clientId ? '；客户编号：' + OPC.esc(res.clientId) : '') +
        (res.verifiedAt ? '；验证时间：' + OPC.esc(OPC.fmtDateTime(res.verifiedAt)) : '') + '</div></div>';
    }).catch(function (e) {
      var msg = OPC.explain(e && e.code, e && e.msg);
      box.innerHTML = '<div class="alert warn" style="margin:0">PingPong 开放平台凭证状态读取失败：' + OPC.esc(msg) + '</div>';
    });
  }
  function loadPingPongReconciliation() {
    var box = document.getElementById('pp_recon_status');
    var guideBox = document.getElementById('pp_recon_guide');
    if (!box && !guideBox) return;
    OPC.apiGet('/api/settlement/pingpong/reconciliation').then(function (res) {
      if (!res || !res.ok) return;
      if (box) box.innerHTML = '<div class="alert info" style="margin:0"><span class="ico">i</span><div>' + OPC.esc(res.note || '') + '</div></div>';
      if (guideBox) guideBox.innerHTML = pingpongReconHtml(res.guide) +
        '<div class="hint" style="margin-top:8px">官方入口：' + serviceLinksHtml(res.officialLinks || []) + '</div>';
    }).catch(function (e) {
      var msg = OPC.explain(e && e.code, e && e.msg);
      if (box) box.innerHTML = '<div class="alert warn" style="margin:0">PingPong 对账服务说明读取失败：' + OPC.esc(msg) + '</div>';
    });
  }
  function loadCustomsGuide() {
    var box = document.getElementById('cu_guide_status');
    var guideBox = document.getElementById('cu_guide');
    var roleBox = document.getElementById('cu_role');
    if (!box && !guideBox && !roleBox) return;
    OPC.apiGet('/api/customs/guide').then(function (res) {
      if (!res || !res.ok) return;
      var g = res.guide || {};
      if (box) box.innerHTML = '<div class="alert info" style="margin:0"><span class="ico">i</span><div>' + OPC.esc(g.summary || '') + '</div></div>';
      if (roleBox) roleBox.innerHTML = platformRoleHtml(g.export9610 || {});
      if (guideBox) guideBox.innerHTML = singleWindowGuideHtml(g) +
        '<div class="hint" style="margin-top:8px">官方入口：' + serviceLinksHtml(g.officialLinks || []) + '</div>';
    }).catch(function (e) {
      var msg = OPC.explain(e && e.code, e && e.msg);
      if (box) box.innerHTML = '<div class="alert warn" style="margin:0">单一窗口办事要点读取失败：' + OPC.esc(msg) + '</div>';
      if (roleBox) roleBox.innerHTML = '<div class="alert warn" style="margin:0">平台角色与履约路径读取失败：' + OPC.esc(msg) + '</div>';
    });
  }

  var yunCreds = { configured: false };
  function loadYunexpress() {
    var mbox = document.getElementById('yx_status');
    var abox = document.getElementById('admin_carrier_status');
    if (!mbox && !abox) return;
    OPC.apiGet('/api/logistics/yunexpress/credentials').then(function (c) {
      yunCreds = c || { configured: false };
      if (mbox) {
        if (c && c.configured && c.verified) {
          mbox.innerHTML = '<div class="alert ok" style="margin:0"><span class="ico">✓</span><div><b>平台已开通并验证云途官方物流</b>　环境：' +
            OPC.esc(c.environment === 'production' ? '生产' : '沙盒') + '；由平台统一提供，全部入驻商家共享使用；本商家无需填写凭证。</div></div>';
        } else if (c && c.configured) {
          mbox.innerHTML = '<div class="alert warn" style="margin:0"><span class="ico">!</span><div><b>平台已配置云途官方物流（尚未完成通道验证）</b>　环境：' +
            OPC.esc(c.environment === 'production' ? '生产' : '沙盒') + '；请提醒平台负责人在「平台管理 → 平台物流通道」点击「验证云途通道」。验证通过前请先不要提交正式运单。</div></div>';
        } else {
          mbox.innerHTML = '<div class="alert info" style="margin:0"><span class="ico">i</span><div><b>平台暂未开通云途官方物流</b>　请联系平台负责人在「平台管理 → 平台物流通道」配置云途凭证后再使用。</div></div>';
        }
      }
      if (abox) {
        if (c && c.configured) {
          var vtxt = c.verified ? '已验证' : '尚未验证';
          abox.innerHTML = '<div class="alert ' + (c.verified ? 'ok' : 'warn') + '" style="margin:0"><span class="ico">' + (c.verified ? '✓' : '!') + '</span><div><b>平台云途通道已配置（' + vtxt + '）</b>　环境：' +
            OPC.esc(c.environment === 'production' ? '生产' : '沙盒') + '；应用编号：' + OPC.esc(c.appId || '') +
            '；来源标识：' + OPC.esc(c.sourceKeyMasked || '已保存') + '；应用密钥：已加密保存（不显示）' +
            (c.verified && c.verifiedAt ? '；验证时间：' + OPC.esc(String(c.verifiedAt).replace('T', ' ').slice(0, 16)) : '；尚未验证，请点击「验证云途通道」') +
            (c.defaultSender ? '；默认发件人：' + OPC.esc([c.defaultSender.first_name, c.defaultSender.last_name].filter(Boolean).join(' ') || '已保存') : '；尚未保存默认发件人') +
            (c.updatedBy ? '；最近修改：' + OPC.esc(c.updatedBy) : '') + '</div></div>';
        } else {
          abox.innerHTML = '<div class="alert info" style="margin:0"><span class="ico">i</span><div><b>平台尚未配置云途官方物流</b>　点击「配置云途物流（平台级）」填写沙盒或生产环境的应用编号、应用密钥、来源标识与默认发件人；保存后请点击「验证云途通道」，验证通过后全部入驻商家即可使用。</div></div>';
        }
      }
    }).catch(function (e) {
      var msg = OPC.explain(e && e.code, e && e.msg);
      if (mbox) mbox.innerHTML = '<div class="alert warn" style="margin:0">平台云途通道状态读取失败：' + OPC.esc(msg) + '</div>';
      if (abox) abox.innerHTML = '<div class="alert warn" style="margin:0">平台云途通道配置读取失败：' + OPC.esc(msg) + '</div>';
    });
  }

  function loadRatecard() {
    OPC.guard(OPC.apiGet('/api/logistics/ratecard')).then(function (res) {
      if (!res) return;
      S.ratecard = res.rateCard;
      S.rateMeta = res;
      var b = document.getElementById('rc_badge');
      if (b) {
        b.className = 'pill ' + (res.placeholder || !res.verified ? 'warn' : 'ok');
        b.textContent = res.placeholder ? '现在用的是示例数字（不是报价）'
          : (res.verified ? '现在用的是已核对的报价' : '现在用的是平台录入的报价（未核对）');
        b.title = res.note || '';
      }
      var ab = document.getElementById('admin_ratecard_status');
      if (ab) {
        ab.innerHTML = res.placeholder
          ? '<div class="alert warn" style="margin:0"><span class="ico">!</span><div><b>当前仍是系统示例数字（不是报价）</b>　商家页面「算一下运费」和手工建运单会显示示例费用；请导入货代书面报价后再作为成本参考。</div></div>'
          : '<div class="alert info" style="margin:0"><span class="ico">i</span><div><b>当前已保存手工录入的运费参考</b>　系统无法核对报价真伪，请与货代书面报价逐项核对；商家的费率估算按这份数据计算。</div></div>';
      }
      fillServices('lo_service', 'lo_carrier');
      fillServices('lo_s2', 'lo_c2');
    });
  }
  function fillServices(selId, carrierId) {
    var sel = document.getElementById(selId), car = document.getElementById(carrierId);
    if (!sel || !car) return;
    var c = car.value;
    var svc = (S.ratecard && S.ratecard[c]) ? Object.keys(S.ratecard[c]) : ['联邮通挂号', '联邮通平邮', '标准专线', '航空小包'];
    sel.innerHTML = svc.map(function (s) { return '<option value="' + OPC.esc(s) + '">' + OPC.esc(s) + '</option>'; }).join('');
  }

  function loadLogistics() {
    OPC.guard(OPC.apiGet('/api/logistics/list')).then(function (res) {
      if (!res) return;
      var box = document.getElementById('lo_tbl');
      if (!box) return;
      T.mountTable(box, {
        id: 'logistics',
        rows: res.shipments || [],
        emptyText: '还没有运单',
        searchPlaceholder: '搜运单号、物流公司或订单…',
        columns: [
          { key: 'id', label: '运单编号', render: function (r) { return '<span class="mono">' + OPC.esc(r.id) + '</span>'; } },
          { key: 'carrier', label: '物流 / 服务', render: function (r) { return OPC.esc(r.carrier) + ' / ' + OPC.esc(r.service || '—'); } },
          { key: 'trackingNo', label: '运单号', render: function (r) { return '<span class="mono">' + OPC.esc(r.trackingNo || '—') + '</span>' + (r.trackingSource === 'yunexpress-api' ? '<div class="hint">云途官方回执</div>' : ''); } },
          { key: 'weightKg', label: '重量 kg', align: 'num' },
          { key: 'toCountry', label: '寄到' },
          { key: 'costCny', label: '运费（元）', align: 'num', render: function (r) { return (typeof r.costCny === 'number' && Number.isFinite(r.costCny)) ? '¥' + OPC.esc(r.costCny) : '以官方账单为准'; } },
          {
            key: 'status', label: '状态', render: function (r) {
              var m = { created: ['warn', '待交寄'], in_transit: ['info', '在路上'], delivered: ['ok', '已签收'], exception: ['no', '出问题'], cancelled: ['', '已撤销'] };
              var x = m[r.status] || ['', r.status];
              return '<span class="pill ' + x[0] + '">' + OPC.esc(x[1]) + '</span>';
            }
          },
          { key: 'orderNo', label: '订单号' }
        ]
      }, loadLogistics);
    });
  }

  /* =========================================================
     页面 7：平台管理
     ========================================================= */
  function planLabel(id) {
    var map = { standard: '启航版', starter: '启航版', basic: '启航版', pro: '成长版', professional: '成长版', flagship: '专业版 / 服务机构版', 'platform-owner': '平台内部账号' };
    return map[id] || id;
  }
  function viewAdmin(host) {
    host.innerHTML = pageHead('平台管理',
      '管理入驻商家、平台物流、支付与对账、跨境电商 9610 报关、套餐、收款方式与安全状态；关键操作会自动留下记录，事后查得到。');

    host.appendChild(el('div', '<div class="card" id="admin_carrier_card"><header><h2>平台物流通道</h2>' +
      '<span class="desc">平台统一接入货代物流服务商，全部入驻商家共享；当前已接入云途物流</span></header><div class="body">' +
      '<div id="admin_carrier_status" class="hint" style="margin-bottom:10px">正在读取平台货代通道配置…</div>' +
      '<div id="yx_msg" class="hidden" style="margin-bottom:10px"></div>' +
      '<div class="row" style="margin-bottom:10px">' + btn('配置云途物流（平台级）', 'act.yx.config', 'teal') + btn('验证云途通道', 'act.yx.verify', 'ghost') + btn('刷新通道状态', 'act.yx.reload', 'ghost') + '</div>' +
      '<div class="hint">平台级配置会用于所有入驻商家的云途产品查询、运费试算、下单、轨迹与面单服务；各商家的运单与轨迹记录仍按商家账号隔离。后续可在此继续接入其他货代物流服务商。</div>' +
      '</div></div>'));

    host.appendChild(el('div', '<div class="card" id="admin_pingpong_card"><header><h2>平台支付与对账服务（PingPong）</h2>' +
      '<span class="desc">PingPong 官方公开服务目录与已接入状态；终端收款凭证由各商家自行保存，SFTP 官方对账需向 PingPong 申请开通</span></header><div class="body">' +
      '<div id="admin_pingpong_status" class="hint" style="margin-bottom:8px">正在读取 PingPong 平台服务状态…</div>' +
      '<div id="admin_pingpong_body"></div>' +
      '<div class="row" style="margin-top:10px">' + btn('刷新平台服务状态', 'act.admin.servicesRefresh', 'ghost') + '</div>' +
      '</div></div>'));

    host.appendChild(el('div', '<div class="card" id="admin_customs_card"><header><h2>平台报关服务（跨境电商 9610 / 单一窗口授权通道）</h2>' +
      '<span class="desc">平台只做授权对接、单证准备与回执流转，不作为收发货人、报关企业、跨境电商交易平台或申报主体；各商家报关资料按账号隔离</span></header><div class="body">' +
      '<div class="hint" style="margin-bottom:8px">小件可走物流公司直发，也可走外贸公司/代理出口；实际申报由具备资质的商家、物流公司、外贸公司或报关企业完成。</div>' +
      '<div id="admin_customs_status" class="hint" style="margin-bottom:8px">正在读取授权报关通道状态…</div>' +
      '<div id="admin_customs_body"></div>' +
      '<div class="row" style="margin-top:10px">' + btn('配置平台报关通道', 'act.customs.channelConfig', 'teal') + btn('刷新平台服务状态', 'act.admin.servicesRefresh', 'ghost') + '</div>' +
      '</div></div>'));

    host.appendChild(el('div', '<div class="card" id="admin_ratecard_card"><header><h2>手动运费参考费率</h2>' +
      '<span class="desc">平台统一维护，用于商家页面的「算一下运费」和手工建运单；系统不会把示例数字当成真实报价</span></header><div class="body">' +
      '<div id="admin_ratecard_status" class="hint" style="margin-bottom:8px">正在读取运价…</div>' +
      '<div class="hint" style="margin-bottom:8px">需要这七列：物流公司、服务名、首重基础费（元）、续重每公斤（元）、美国系数、欧洲系数、其它地区系数。' +
      '示例里的数字只是让你看清格式，<b>不是报价</b>，直接导入会被拒绝。请照着货代给你的书面报价填，录完也请再跟报价单逐项核对一遍。</div>' +
      '<textarea id="rc_csv" rows="4" placeholder="物流公司,服务名,首重基础费,续重每公斤,美国系数,欧洲系数,其它系数"></textarea>' +
      '<div class="row" style="margin-top:10px">' + btn('看示例格式', 'act.rc.template', 'ghost') + btn('保存这份报价', 'act.rc.import', 'teal') + '</div>' +
      '<div id="rc_msg" class="hidden" style="margin-top:10px"></div></div></div>'));

    host.appendChild(el('div', '<div class="card"><header><h2>收款概览（你自己登记的）</h2>' +
      '<span class="desc">不是银行流水，也没和收款账户核对过</span></header><div class="body" id="admin_rev"></div></div>'));

    host.appendChild(el('div', '<div class="card"><div class="body" id="admin_services">正在读取商家工单…</div></div>'));
    loadServiceQueue();

    host.appendChild(el('div', '<div class="card"><header><h2>找回密码请求</h2>' +
      '<span class="desc">独立账号模式由账号服务尝试发送找回邮件；是否收件以本人邮箱为准。未启用独立账号的站点才需要在这里转达重置码</span></header>' +
      '<div class="body tight" id="admin_resets"></div></div>'));

    host.appendChild(el('div', '<div class="card"><header><h2>商家账号</h2></header><div class="body tight" id="admin_users"></div></div>'));

    // 平台名称与标语：存在 data/brand.json，改完刷新即生效，不用改代码
    var bg = OPC.brand ? OPC.brand() : {};
    var tg = OPC.tagline ? OPC.tagline() : {};
    host.appendChild(el('div', '<div class="card"><header><h2>平台名称与一句话</h2>' +
      '<span class="desc">改完点保存立刻生效：登录页标题、左上角名字、页面标签、页脚那句话会一起变</span></header><div class="body">' +
      '<div class="form-grid c3">' +
      field('平台名称', '<input id="bg_title" value="' + OPC.esc(bg.title || '') + '" placeholder="外贸系统">') +
      field('左上角那个字', '<input id="bg_mark" value="' + OPC.esc(bg.mark || '') + '" maxlength="2" placeholder="海">') +
      field('副标题（名字下面一行小字）', '<input id="bg_sub" value="' + OPC.esc(bg.subtitle || '') + '" placeholder="把货卖到国外去">') +
      field('一句话介绍（登录页大标题下面那句）', '<input id="bg_slogan" value="' + OPC.esc(tg.slogan || '') + '" placeholder="不懂电商，也能把货卖到国外">', '', 2) +
      field('页脚那句话', '<input id="bg_bottom" value="' + OPC.esc(tg.bottomLine || '') + '" placeholder="一步一步来，先把第一单做出来">') +
      field('完整标题（浏览器标签与搜索结果里显示）', '<input id="bg_full" value="' + OPC.esc(bg.fullTitle || '') + '" placeholder="外贸系统 · 国际贸易独立站">', '', 3) +
      '</div>' +
      '<div class="row" style="margin-top:12px">' + btn('保存名称与标语', 'act.admin.savebrand', 'teal') + '</div>' +
      '<div class="hint" style="margin-top:10px">留空表示保持原来的。名称最多 24 个字，标语最多 60 个字。</div>' +
      '</div></div>'));

    host.appendChild(el('div', '<div class="card"><header><h2>公网安全与二次验证</h2>' +
      '<span class="desc">看现状、开管理员二次验证；应用内加固不替代专业防护服务</span></header>' +
      '<div class="body" id="admin_sec">正在读取安全状态…</div></div>'));

    // 先确定身份模式。配置异常时不得显示本地代建密码表单。
    OPC.apiGet('/api/config/public', { auth: false }).then(function (cfg) {
      var card = document.getElementById('admin_create_card');
      if (!card || !cfg || !cfg.security) return;
      if (cfg.security.authProvider === 'local' && location.hostname !== 'global.guixinkeji.cn') {
        card.innerHTML = '<header><h2>帮他建一个账号</h2></header><div class="body"><div class="form-grid c3">' +
          field('账号', input('c_user', '给对方想一个')) +
          field('密码', '<input id="c_pwd" type="password" placeholder="先给个临时密码">') +
          field('店铺名', input('c_name', '他店里的名字')) +
          field('操作', '<div class="row">' + btn('建好（先不开通）', 'act.admin.create', 'teal') + '</div>', '', 3) + '</div></div>';
      }
    }).catch(function () { /* 配置不可用时只显示独立账号说明 */ });

    host.appendChild(el('div', '<div class="card"><header><h2>数据备份与监控</h2>' +
      '<span class="desc">本机备份 + 健康检查；不是异地多机房备份</span></header><div class="body" id="admin_backup">正在读取备份状态…</div></div>'));

    host.appendChild(el('div', '<div class="card" id="admin_create_card"><header><h2>内测入驻方式</h2></header>' +
      '<div class="body">仅限获邀团队成员在 GLOBAL 自行注册并确认邮箱。请核对合同与到账信息后，选择对应套餐和月付或年付周期开通。后台不代建密码账号。</div></div>'));

    host.appendChild(el('div', '<div class="card"><header><h2>备案信息（上线前填）</h2>' +
      '<span class="desc">登录页底部会显示公司主体、备案号与联系邮箱</span></header><div class="body">' +
      '<div class="form-grid c2">' +
      field('公司主体全称（与营业执照一致）', input('cfg_company', '例如：江西规芯智能科技有限公司')) +
      field('ICP备案号（与工信部一致）', input('cfg_icp', '例如：赣ICP备2026xxxxxx号-1')) +
      field('联系邮箱', input('cfg_legal_email', '例如：service@example.com', 'email')) +
      field('正式域名（只填主域名）', input('cfg_domain', '例如：guixinkeji.cn')) +
      '</div>' +
      '<div class="row" style="margin-top:12px">' + btn('保存备案信息', 'act.admin.savelegal', 'teal') + '</div>' +
      '<div id="legal_msg" class="hidden" style="margin-top:10px"></div>' +
      '<div class="hint" style="margin-top:10px">备案号未下来前可以留空；正式上线必须填写并逐字核对。公司名称、备案号、域名三项不一致，备案审核会被退回。</div>' +
      '</div></div>'));

    host.appendChild(el('div', '<div class="card"><header><h2>对公付款说明</h2></header><div class="body">' +
      '<div class="hint" style="margin-bottom:10px">说明会在 GLOBAL 等待开通页展示。只接受公司对公付款，不要填写个人收款码、银行账号或敏感资料。</div>' +
      '<div class="form-grid">' +
      field('付款说明', '<textarea id="cfg_note" style="min-height:70px" placeholder="请只向公司对公账户转账，转账后把回单/流水号发给管理员。"></textarea>', '', 2) +
      field('默认服务价格（元，可空）', input('cfg_price', '例如：1999', 'number')) +
      field('默认服务周期（月，可空）', input('cfg_months', '例如：12', 'number')) +
      '</div>' +
      '<label class="check" style="margin-top:12px"><input id="cfg_strict" type="checkbox"> 关键操作必须写清原因（开启后：开通账号、上架、导入报价、导入对账单都要先写清楚为什么做；不写就不让做）</label>' +
      '<div class="row" style="margin-top:12px">' + btn('保存收款方式', 'act.admin.savecfg', 'teal') + '</div>' +
      '<div id="admin_msg" class="hidden" style="margin-top:10px"></div>' +
      '<div class="hint" style="margin-top:12px">商家登录密码和邮箱验证由独立账号服务管理；平台负责人账号密码与二次验证请妥善保管，不会在页面显示。</div>' +
      '</div></div>'));

    loadAdmin();
    loadAdminSecurity();
    loadYunexpress();
    loadRatecard();
    loadPlatformServices();
  }

  function loadAdminSecurity() {
    OPC.guard(OPC.apiGet('/api/admin/security/status')).then(function (res) {
      var box = document.getElementById('admin_sec');
      if (!box || !res) return;
      var sec = res.security || {};
      var b = sec.backup || {};
      var warn = (sec.warnings || []).length
        ? '<div class="alert warn" style="margin-bottom:10px"><b>还要处理的：</b><ul style="margin:6px 0 0 18px">' +
          sec.warnings.map(function (w) { return '<li>' + OPC.esc(w) + '</li>'; }).join('') + '</ul></div>'
        : (sec.publicMode
          ? '<div class="alert ok" style="margin-bottom:10px">公网关键安全项已开启。</div>'
          : '<div class="alert info" style="margin-bottom:10px"><b>当前是本地模式</b>：验证码和邮箱验证不强制，方便单机使用；挂公网前请先看项目文档里的《公网安全清单》。</div>');
      var badges = [
        ['运行模式', sec.publicMode ? '公网模式' : '本地模式', sec.publicMode ? 'info' : ''],
        ['加密访问', sec.httpsConfigured ? '已启用' : (sec.trustProxy ? '由入口加密' : '未启用'), (sec.httpsConfigured || sec.trustProxy) ? 'ok' : 'warn'],
        ['人机验证', sec.captchaRequired ? '强制' : '本地免打扰', sec.captchaRequired ? 'ok' : 'warn'],
        ['邮箱验证', sec.authProvider === 'supabase'
          ? (!sec.emailConfigured ? '账号服务未配置' : sec.teamConfigured ? '团队内测 · 收件待验证' : '内测名单未设置')
          : (sec.emailConfigured ? '能发验证码' : '还没配置发信'),
          sec.emailConfigured && sec.teamConfigured !== false ? 'info' : 'warn'],
        ['管理员二次验证', sec.admin2faRequired ? '要求开启' : '可选', sec.admin2faRequired ? 'ok' : 'warn'],
        ['备份健康', b.healthy ? '正常' : '要处理', b.healthy ? 'ok' : 'warn'],
        ['操作记录', sec.hashchain && sec.hashchain.ok ? '完好' : '有问题', sec.hashchain && sec.hashchain.ok ? 'ok' : 'no'],
        ['在线会话', String(sec.sessions || 0), 'info']
      ];
      box.innerHTML = warn + '<div class="row" style="flex-wrap:wrap;gap:8px;margin-bottom:10px">' +
        badges.map(function (x) { return '<span class="pill ' + x[2] + '">' + OPC.esc(x[0]) + '：' + OPC.esc(x[1]) + '</span>'; }).join('') +
        '</div><div id="mfa_box">正在读取二次验证状态…</div>' +
        '<div class="hint" style="margin-top:10px">挂公网请同时做：加密访问证书、系统防火墙、专业防护服务、异地备份。<b>应用内加固不能替代这些。</b></div>';
      loadMfaBox();
    });

    OPC.guard(OPC.apiGet('/api/admin/backup/status')).then(function (b) {
      var box = document.getElementById('admin_backup');
      if (!box || !b) return;
      var list = (b.backups || []).slice(0, 5);
      box.innerHTML = '<div class="alert ' + (b.healthy ? 'ok' : 'warn') + '"><b>备份状态：' + (b.healthy ? '正常' : '要处理') + '</b>　' +
        OPC.esc(b.reason || '') + '</div>' +
        '<div class="grid g4" style="margin-top:10px">' +
        kpi('最近备份', b.lastSuccessAt ? OPC.fmtDateTime(b.lastSuccessAt) : '还没有', b.ageHours === null ? '—' : ('约 ' + b.ageHours + ' 小时前')) +
        kpi('备份份数', String((b.backups || []).length), '保留最近 ' + b.keep + ' 份') +
        kpi('业务文件', String(b.dataFiles), '本次备份覆盖的文件数') +
        kpi('备份间隔', b.intervalHours + ' 小时', '超过 1.5 倍会报警', b.healthy ? '' : 'risk') +
        '</div>' +
        '<div class="row" style="margin-top:10px">' + btn('立即备份一次', 'act.backup.run', 'teal') + btn('刷新状态', 'act.sec.reload', 'ghost') + '</div>' +
        (list.length ? '<div class="hint" style="margin-top:10px"><b>最近的备份：</b>' +
          list.map(function (x) { return OPC.esc(x.name) + '（' + (x.fileCount || 0) + ' 个文件）'; }).join('、') + '</div>' : '') +
        '<div class="hint" style="margin-top:8px">' + OPC.esc(b.note || '') + '</div>';
    });
  }
  function loadMfaBox() {
    OPC.guard(OPC.apiGet('/api/admin/mfa')).then(function (m) {
      var box = document.getElementById('mfa_box');
      if (!box || !m) return;
      if (m.enabled) {
        box.innerHTML = '<div class="alert ok"><b>二次验证已开启</b>　剩余恢复码 ' + m.recoveryCodesLeft + ' 枚' +
          (m.required ? ' · 平台要求开启' : '') + '</div>' +
          '<div class="form-grid c3" style="margin-top:10px">' +
          field('当前密码', '<input id="mfa_off_pwd" type="password" autocomplete="current-password">') +
          field('动态码或恢复码', '<input id="mfa_off_code" autocomplete="one-time-code">') +
          field('操作', '<div class="row">' + btn('关闭二次验证', 'act.mfa.disable', 'danger') + '</div>') +
          '</div><div class="hint" style="margin-top:8px">关闭前必须同时验证密码与动态码/恢复码，防止别人拿到已登录的电脑就直接关掉。</div>';
        return;
      }
      box.innerHTML = '<div class="alert warn"><b>二次验证还未开启</b>　' +
        (m.required ? '公网模式已要求开启，请现在绑定。' : '建议开启，尤其是平台负责人账号。') + '</div>' +
        '<div class="row" style="margin-top:10px">' + btn('生成绑定密钥', 'act.mfa.setup', 'teal') + '</div>' +
        '<div id="mfa_setup_box" style="margin-top:10px"></div>';
    });
  }

  function loadAdmin() {
    OPC.guard(OPC.apiGet('/api/admin/users')).then(function (res) {
      if (!res) return;
      var box = document.getElementById('admin_users');
      if (!box) return;
      var allUsers = res.users || [];
      Shell.setStatus([
        { k: '当前', v: '平台管理' },
        { k: '账号', v: String(allUsers.length) },
        { k: '商家', v: String(allUsers.filter(function (x) { return x.role !== 'superadmin'; }).length) }
      ]);
      T.mountTable(box, {
        id: 'admin-users',
        rows: allUsers,
        emptyText: '还没有商家账号',
        searchPlaceholder: '搜账号或店铺名…',
        columns: [
          { key: 'username', label: '账号', render: function (r) { return '<span class="mono">' + OPC.esc(r.username) + '</span>'; } },
          { key: 'email', label: '邮箱', render: function (r) { return r.email ? OPC.esc(r.email) + (r.emailVerified ? ' <span class="pill ok">已验证</span>' : ' <span class="pill warn">未验证</span>') : '<span class="muted">未填</span>'; } },
          { key: 'displayName', label: '店铺名' },
          {
            key: 'status', label: '状态', sortable: false, render: function (r) {
              if (r.role === 'superadmin') return '<span class="pill info">平台负责人</span>';
              var tmp = r.mustChangePassword ? '<span class="pill warn">临时密码</span>' : '';
              if (r.authorized && r.expired) return '<span class="pill no">已到期</span>' + tmp;
              if (r.authorized) return '<span class="pill ok">已开通</span>' + tmp;
              return '<span class="pill warn">未开通</span>' + tmp;
            }
          },
          { key: 'plan', label: '套餐', render: function (r) { return r.plan ? OPC.esc(planLabel(r.plan)) : '<span class="muted">启航版</span>'; } },
          { key: 'paymentMethod', label: '怎么付的' },
          { key: 'paymentAmount', label: '付了多少（元）', align: 'num', render: function (r) { return r.paymentAmount === null || r.paymentAmount === undefined ? '—' : OPC.esc(r.paymentAmount); } },
          {
            key: 'expiresAt', label: '服务到期', render: function (r) {
              if (!r.expiresAt) return '<span class="muted">长期</span>';
              return OPC.esc(OPC.fmtDate(r.expiresAt)) + (r.daysLeft !== null && r.daysLeft !== undefined ? ' <span class="hint">剩' + r.daysLeft + '天</span>' : '');
            }
          },
          {
            key: '_act', label: '操作', sortable: false, align: 'right', render: function (r) {
              if (r.role === 'superadmin') return '—';
              var pay = '<input data-pay="' + OPC.esc(r.username) + '" placeholder="对公流水号/备注" style="width:96px;padding:3px 6px;font-size:11.5px">';
              var amt = '<input data-amt="' + OPC.esc(r.username) + '" placeholder="实收金额" style="width:76px;padding:3px 6px;font-size:11.5px">';
              var curPlan = r.plan === 'standard' || r.plan === 'basic' ? 'starter' : (r.plan === 'professional' ? 'pro' : (r.plan || 'starter'));
              var planSel = '<select data-plan="' + OPC.esc(r.username) + '" style="padding:3px 4px;font-size:11.5px">' + [['starter', '启航版'], ['pro', '成长版'], ['flagship', '专业版']].map(function (x) { return '<option value="' + x[0] + '"' + (curPlan === x[0] ? ' selected' : '') + '>' + x[1] + '</option>'; }).join('') + '</select>';
              var termSel = '<select aria-label="订阅周期" data-term="' + OPC.esc(r.username) + '"><option value="1">月付 · 1 个月</option><option value="12">年付 · 12 个月</option></select>';
              var addons = '<input data-extra="' + OPC.esc(r.username) + '" type="number" min="0" max="100" value="' + OPC.esc(String(r.extraStores || 0)) + '" title="额外店铺数（¥99/店/月）" style="width:52px;padding:3px 4px;font-size:11.5px">' +
                '<input data-tpack="' + OPC.esc(r.username) + '" type="number" min="0" max="100" value="' + OPC.esc(String(r.extraTextPacks || 0)) + '" title="文本加量包（¥99/100万 tokens）" style="width:52px;padding:3px 4px;font-size:11.5px">' +
                '<input data-ipack="' + OPC.esc(r.username) + '" type="number" min="0" max="100" value="' + OPC.esc(String(r.extraImagePacks || 0)) + '" title="图片加量包（¥99/50张）" style="width:52px;padding:3px 4px;font-size:11.5px">' +
                btn('存加购', 'act.admin.extraStores', 'ghost sm', r.username);
              var acts = (r.authorized
                ? btn('停用', 'act.admin.authorize', 'danger sm', r.username + '|0') + btn('续期', 'act.admin.renew', 'teal sm', r.username)
                : btn('开通', 'act.admin.authorize', 'teal sm', r.username + '|1')) +
                btn('重置密码', 'act.admin.resetpwd', 'ghost sm', r.username);
              return '<div class="row tight" style="justify-content:flex-end">' + planSel + termSel + addons + pay + amt + acts + '</div>';
            }
          }
        ]
      }, loadAdmin);
    });

    OPC.guard(OPC.apiGet('/api/admin/password-resets')).then(function (res) {
      var box = document.getElementById('admin_resets');
      if (!box || !res) return;
      if (res.mode === 'supabase') {
        box.innerHTML = '<div style="padding:14px 18px"><div class="alert info" style="margin:0">' + OPC.esc(res.note || '当前站点由独立账号服务提交找回密码请求，是否收件以本人邮箱为准，不需要人工转达重置码。') + '</div></div>';
        return;
      }
      var rows = res.resets || [];
      if (!rows.length) {
        box.innerHTML = '<div style="padding:14px 18px"><div class="alert info" style="margin:0">目前没有人申请找回密码。</div></div>';
        return;
      }
      box.innerHTML = '<div class="table-wrap"><table class="dt"><thead><tr><th>邮箱</th><th>6 位码</th><th>还剩多久</th></tr></thead><tbody>' +
        rows.map(function (r) {
          return '<tr><td>' + OPC.esc(r.email || r.username) + '</td>' +
            '<td><b style="font-size:15px;letter-spacing:2.5px">' + OPC.esc(r.code) + '</b></td>' +
            '<td>' + OPC.esc(r.minutesLeft) + ' 分钟</td></tr>';
        }).join('') + '</tbody></table></div>';
    });

    OPC.guard(OPC.apiGet('/api/admin/revenue')).then(function (res) {
      var rv = document.getElementById('admin_rev');
      if (!rv || !res) return;
      rv.innerHTML = '<div class="hint" style="margin-bottom:10px">' +
        '<b>这些数怎么来的：</b>' + OPC.esc(res.note || '按你手工登记的付款金额加总，不是银行流水，也不是收款平台的结算结果。') +
        '（已核验：' + (res.verified ? '是' : '否') +
        (res.unregisteredAmountUsers ? '；有 ' + OPC.esc(res.unregisteredAmountUsers) + ' 个商家没填金额，没有算进来' : '') + '）</div>' +
        '<div class="grid g4">' +
        kpi('累计登记收款', '¥' + OPC.esc(res.totalRevenueCny), '你自己登记的数，含已到期商家', 'money') +
        kpi('服务期内的收款', '¥' + OPC.esc(res.activeRevenueCny), '还在服务期内的商家贡献的') +
        kpi('商家总数', OPC.esc(res.totalUsers), '已开通 ' + res.authorizedUsers + ' · 已到期 ' + res.expiredUsers + ' · 等开通 ' + res.pendingUsers) +
        kpi('等开通', OPC.esc(res.pendingUsers), '等你确认收款后开通') +
        '</div>';
    });

    OPC.guard(OPC.apiGet('/api/admin/config')).then(function (res) {
      if (!res || !res.config) return;
      var c = res.config;
      var set = function (id, v) { var e = document.getElementById(id); if (e) e.value = v; };
      set('cfg_qr', c.paymentQrUrl || '');
      set('cfg_note', c.paymentNote || '');
      set('cfg_price', c.priceCny === undefined ? '' : c.priceCny);
      set('cfg_months', c.periodMonths === undefined ? '' : c.periodMonths);
      set('cfg_company', c.companyName || '');
      set('cfg_icp', c.icpNo || '');
      set('cfg_legal_email', c.contactEmail || '');
      set('cfg_domain', c.domain || '');
      var sc = document.getElementById('cfg_strict');
      if (sc) sc.checked = !!c.strictChangeContext;
    });
  }

  /* =========================================================
     页面 8：经营数据体检
     ========================================================= */
  function viewEco(host) {
    var platformUser = ((OPC.session.user() || {}).role === 'superadmin');
    host.innerHTML = pageHead('经营数据体检',
      platformUser ? '先看你的生意账缺什么、去哪里补；再看系统记录有没有断、规则有没有异常。' : '检查你的生意账缺什么、去哪里补；这里只读，不会修改你的业务数据。',
      (platformUser ? btn('检查记录有没有问题', 'act.eco.verify', 'ghost') + btn('修复记录', 'act.eco.heal', 'ghost') : '') + btn('刷新', 'act.eco.reload', 'ghost'));

    host.appendChild(el('div', '<div class="card"><header><h2>' + (platformUser ? '① ' : '') + '经营数据完整度</h2>' +
      '<span class="desc">缺什么就补什么，补完这里会变成“齐了”</span></header>' +
      '<div class="body" id="biz_health">正在检查生意账…</div></div>'));

    if (platformUser) {
      host.appendChild(el('div', '<div class="card"><header><h2>② 系统健康（记录 / 规则 / 功能）</h2>' +
        '<span class="desc">这里看的是系统有没有断链、规则是否正常，不是生意数据本身</span></header>' +
        '<div class="body"><div class="grid g4" id="eco_kpis"></div></div></div>'));

      host.appendChild(el('div', '<div class="card"><header><h2>各类操作做了多少次</h2>' +
        '<span class="desc">每次改动都会先检查、再记录，最后才生效</span></header>' +
        '<div class="body tight" id="eco_writes_tbl"></div></div>'));
      host.appendChild(el('div', '<div class="card"><header><h2>最近的操作记录</h2></header><div class="body tight" id="eco_chain_tbl"></div></div>'));
      host.appendChild(el('div', '<div class="card"><header><h2>系统里有哪些功能，各自能碰哪些数据</h2></header><div class="body tight" id="eco_mods_tbl"></div></div>'));
      host.appendChild(el('div', '<div class="card"><header><h2>每项操作对应哪条规则</h2></header><div class="body tight" id="eco_cts_tbl"></div></div>'));
      loadEco();
    }
    loadBizHealth();
  }

  // 经营数据完整度：只做“缺什么、去哪补”的提示，不替用户编数据。
  function loadBizHealth() {
    var box = document.getElementById('biz_health');
    if (!box) return;
    var safe = function (p) { return OPC.apiGet(p).catch(function () { return null; }); };
    Promise.all([
      safe('/api/listing/list'),
      safe('/api/settlement/list'),
      safe('/api/customs/list'),
      safe('/api/logistics/list'),
      safe('/api/nodes/supply'),
      safe('/api/stores/overview')
    ]).then(function (arr) {
      var listings = (arr[0] && arr[0].listings) || [];
      var settlements = (arr[1] && (arr[1].settlements || arr[1].list)) || [];
      var customs = (arr[2] && arr[2].batches) || [];
      var shipments = (arr[3] && (arr[3].shipments || arr[3].list)) || [];
      var supplies = (arr[4] && (arr[4].supply || arr[4].items)) || [];
      var ov = arr[5] || {};
      var stores = ov.stores || [];
      var un = ov.unassigned || S.stores.unassigned || {};
      var unProducts = un.products || 0;
      var unOrders = un.orders || 0;

      var noPrice = listings.filter(function (x) { return x.price === null || x.price === undefined || Number(x.price) <= 0; }).length;
      var noSize = listings.filter(function (x) { return !String(x.size || '').trim(); }).length;
      var fewTags = listings.filter(function (x) { return (x.tags || []).length < 10; }).length;
      var rows = [
        {
          name: '店铺与归属', ok: stores.length > 0 && unProducts === 0 && unOrders === 0,
          count: stores.length + ' 家店',
          detail: stores.length
            ? ('未归店商品 ' + unProducts + ' 个 · 未归店订单 ' + unOrders + ' 单；归店后销量才能按店算')
            : '还没有店铺；先开一家店，再把商品和订单挂进去',
          act: 'go.stores', label: stores.length ? '去处理归属' : '去开店铺'
        },
        {
          name: '商品资料', ok: listings.length > 0 && noPrice === 0 && noSize === 0 && fewTags === 0 && unProducts === 0,
          count: listings.length + ' 条',
          detail: listings.length
            ? ('缺价格 ' + noPrice + ' · 缺尺寸 ' + noSize + ' · 标签不足 ' + fewTags + ' · 未归店 ' + unProducts)
            : '还没有商品；先写第一件商品',
          act: 'go.factory', label: listings.length ? '去补商品' : '去写商品'
        },
        {
          name: '回款 / 结算', ok: settlements.length > 0,
          count: settlements.length + ' 笔',
          detail: settlements.length ? '已有回款记录；对账差异用「收款与结汇」里的对账' : '还没有回款；卖出去后先记一笔真实回款',
          act: 'go.settlement', label: '去记回款'
        },
        {
          name: '报关', ok: customs.length > 0,
          count: customs.length + ' 票',
          detail: customs.length ? '已有报关草稿/批次；缺资料看「资料完整度」' : '还没有报关草稿；先建一票看要填什么',
          act: 'go.customs', label: '去建报关'
        },
        {
          name: '物流', ok: shipments.length > 0,
          count: shipments.length + ' 单',
          detail: shipments.length ? '已有运单；轨迹是人工录入，不是承运商实时轨迹' : '还没有运单；先建一单并记单号',
          act: 'go.logistics', label: '去建运单'
        },
        {
          name: '货源', ok: supplies.length > 0,
          count: supplies.length + ' 条',
          detail: supplies.length ? '已有货源记录；成交后会尝试扣库存' : '还没有货源；先记一条能供多少、几天交货',
          act: 'go.nodes', label: '去记货源'
        }
      ];
      var done = rows.filter(function (r) { return r.ok; }).length;
      var score = Math.round(done / rows.length * 100);
      var html = '<div class="alert ' + (score === 100 ? 'ok' : 'warn') + '"><b>当前完整度：' + score + '%</b>　' +
        (score === 100 ? '六项都有数据了。' : '还差 ' + (rows.length - done) + ' 项：' + rows.filter(function (r) { return !r.ok; }).map(function (r) { return r.name; }).join('、')) +
        '</div>' +
        '<div class="table-wrap"><table class="dt"><thead><tr><th>要看什么</th><th>现在有多少</th><th>缺什么 / 怎么补</th><th>操作</th></tr></thead><tbody>' +
        rows.map(function (r) {
          return '<tr><td><b>' + OPC.esc(r.name) + '</b></td>' +
            '<td>' + OPC.esc(r.count) + ' ' + (r.ok ? '<span class="pill ok">齐了</span>' : '<span class="pill warn">待补</span>') + '</td>' +
            '<td class="muted">' + OPC.esc(r.detail) + '</td>' +
            '<td>' + btn(r.label, r.act, 'ghost sm') + '</td></tr>';
        }).join('') + '</tbody></table></div>' +
        '<div class="hint" style="margin-top:8px"><b>修补顺序：</b>先开店铺并让商品/订单归店 → 再补商品价格、尺寸、标签 → 记真实回款 → 建报关草稿和运单 → 最后看上下游是否连上。' +
        '成本/利润用「先免费诊断」里的单品成本试算，商品本身暂时不记成本。</div>';
      box.innerHTML = html;
    });
  }
  function loadEco() {
    OPC.guard(OPC.apiGet('/api/system/health')).then(function (h) {
      if (!h) return;
      var chain = h.hashchain || {}, cs = h.contracts || {};
      var kh = document.getElementById('eco_kpis');
      if (kh) {
        kh.innerHTML =
          kpi('操作记录', chain.ok ? '完好' : '有问题', '共 ' + (chain.count || 0) + ' 条' + (chain.ok ? '' : '，第 ' + chain.brokenAt + ' 条对不上'), chain.ok ? '' : 'danger') +
          kpi('操作规则', cs.ok ? '都正常' : '有异常', '已登记 ' + (cs.count || 0) + ' 条' + (cs.ok ? '' : '：' + (cs.problems || []).join('；')), cs.ok ? '' : 'danger') +
          kpi('检查关卡', (h.governanceRules || []).length, '每笔改动都要过这些关卡') +
          kpi('功能分区', Object.keys(h.boundaries || {}).length, '每个功能只碰自己该碰的数据');
      }
      var c = (h.observability && h.observability.counters) || {};
      var writes = 0;
      for (var k in c) if (k.indexOf('write.ok.') === 0) writes += c[k];
      Shell.setStatus([
        { k: '当前', v: '经营数据体检' },
        { k: '改动次数', v: String(writes) },
        { k: '操作记录', v: chain.ok ? '完好' : '有问题' },
        { k: '操作规则', v: cs.ok ? '都正常' : '有异常' }
      ]);
      paintEcoCounters(c);
    });
    OPC.guard(OPC.apiGet('/api/system/modules')).then(function (mods) {
      var box = document.getElementById('eco_mods_tbl');
      if (!box || !mods) return;
      box.innerHTML = '<div class="table-wrap"><table class="dt"><thead><tr><th>功能</th><th>系统里的名字</th><th>版本</th><th>能做什么</th><th>能碰哪些数据</th></tr></thead><tbody>' +
        (mods.modules || []).map(function (m) {
          return '<tr><td><b>' + OPC.esc(m.name) + '</b></td><td class="muted">' + OPC.esc(m.id) + '</td><td class="mono">' + OPC.esc(m.version) + '</td>' +
            '<td class="muted">' + OPC.esc((m.capabilities || []).join(', ')) + '</td>' +
            '<td class="muted">' + OPC.esc(((m.boundaries && m.boundaries.write) || []).join(', ')) + '</td></tr>';
        }).join('') + '</tbody></table></div>';
    });
    OPC.guard(OPC.apiGet('/api/system/hashchain?n=15')).then(function (cl) {
      var box = document.getElementById('eco_chain_tbl');
      if (!box || !cl) return;
      box.innerHTML = '<div class="table-wrap"><table class="dt"><thead><tr><th>第几条</th><th>时间</th><th>做了什么</th><th>对应单号</th><th>核对码</th></tr></thead><tbody>' +
        (cl.chain || []).slice().reverse().map(function (r) {
          return '<tr><td class="num">' + OPC.esc(r.index) + '</td><td class="mono">' + OPC.esc(OPC.fmtDateTime(r.ts)) + '</td>' +
            '<td>' + OPC.esc(r.type) + '</td><td class="mono">' + OPC.esc(String(r.ref || '')) + '</td>' +
            '<td class="mono">' + OPC.esc(String(r.hash || '').slice(0, 16)) + '</td></tr>';
        }).join('') + '</tbody></table></div>';
    });
    OPC.guard(OPC.apiGet('/api/contracts')).then(function (cts) {
      var box = document.getElementById('eco_cts_tbl');
      if (!box || !cts) return;
      box.innerHTML = '<div class="table-wrap"><table class="dt"><thead><tr><th>规则</th><th>方式</th><th>入口</th><th>归属功能</th><th>作用的数据</th><th>会改动</th><th>要写原因</th></tr></thead><tbody>' +
        (cts.contracts || []).map(function (c) {
          return '<tr><td class="mono">' + OPC.esc(c.id) + '</td><td>' + OPC.esc(c.method) + '</td><td class="mono">' + OPC.esc(c.path) + '</td>' +
            '<td>' + OPC.esc(c.module || '—') + '</td><td class="mono">' + OPC.esc(c.target || '—') + '</td>' +
            '<td>' + (c.write ? '是' : '否') + '</td><td>' + (c.requireContext ? '是' : '否') + '</td></tr>';
        }).join('') + '</tbody></table></div>';
    });
  }
  function paintEcoCounters(c) {
    var box = document.getElementById('eco_writes_tbl');
    if (!box) return;
    var keys = Object.keys(c).filter(function (k) {
      return k.indexOf('write.') === 0 || k.indexOf('bus.') === 0 || k.indexOf('pipeline.') === 0 || k.indexOf('rpa.') === 0;
    }).sort();
    box.innerHTML = '<div class="table-wrap"><table class="dt"><thead><tr><th>做的事</th><th class="num">次数</th></tr></thead><tbody>' +
      (keys.length ? keys.map(function (k) { return '<tr><td class="mono">' + OPC.esc(k) + '</td><td class="num">' + OPC.esc(c[k]) + '</td></tr>'; }).join('')
        : '<tr><td class="empty-cell" colspan="2">还没有任何操作</td></tr>') + '</tbody></table></div>';
  }

  /* =========================================================
     页面 9：自动跟单
     ========================================================= */
  function viewRpa(host) {
    host.innerHTML = pageHead('自动跟单',
      '一笔成交进来，系统在本机帮你走完记账、结算草稿、报关草稿、运单记录、扣库存。哪一步出错就停在哪一步，不会跳过。',
      btn('刷新', 'act.rpa.reload', 'ghost'));

    host.appendChild(el('div', '<div class="alert info"><b>先把边界说清楚：</b>' +
      '自动跟单只写<b>你自己的本机台账</b>，不会向平台拉订单、不会向海关申报、不会向货代下单、不会向收款商提现，也不承诺时效或通关。' +
      '报关的「已申报 / 已放行」是人工标记，正式结果以报关行回执为准；运费若还是系统示例数字，也不能拿去对外报价。</div>'));

    host.appendChild(el('div', '<div class="card"><header><h2>能自动做哪些事</h2>' +
      '<span class="desc">下面每一步都是本机动作；对外发送/申报一律不做</span></header><div class="body tight" id="rpa_types"></div></div>'));
    host.appendChild(el('div', '<div class="card"><header><h2>现在就跑一单</h2></header><div class="body">' +
      '<div class="form-grid c3">' +
      field('要做哪件事', '<select id="rpa_type"></select>') +
      field('哪个订单', input('rpa_order', '把订单号填这里')) +
      '</div>' +
      '<div class="field" style="margin-top:10px"><label>具体内容（不懂就保持原样，上面填了订单号就够）</label>' +
      '<textarea id="rpa_input" rows="8">{}</textarea></div>' +
      '<div class="row" style="margin-top:10px">' + btn('开始', 'act.rpa.run', 'teal') + '</div>' +
      '<div id="rpa_msg" class="hidden" style="margin-top:10px"></div>' +
      '<div class="hint" style="margin-top:8px">跑之前请确认上面填的是你自己真实的订单。' +
      '下面框里预填的只是格式示例，不是你的业务数据；如果拿示例内容去跑，系统会拒绝写入 —— 因为它不会把假数据记进你的账。</div>' +
      '</div></div>'));
    host.appendChild(el('div', '<div class="card"><header><h2>跑过的记录</h2></header><div class="body tight" id="rpa_jobs"></div></div>'));

    loadRpa();
  }
  function loadRpa() {
    OPC.guard(OPC.apiGet('/api/rpa/types')).then(function (t) {
      if (!t) return;
      var sel = document.getElementById('rpa_type');
      if (sel && !sel.options.length) {
        Object.keys(t.types || {}).forEach(function (k) {
          var o = document.createElement('option');
          o.value = k; o.textContent = t.types[k].desc;
          sel.appendChild(o);
        });
        var first = (t.types && t.types['statement.reconcile']) ? 'statement.reconcile' : (Object.keys(t.types || {})[0] || '');
        sel.value = first;
        var ta = document.getElementById('rpa_input');
        if (ta) ta.value = JSON.stringify(sampleInput(first), null, 2);
      }
      var box = document.getElementById('rpa_types');
      if (box) {
        box.innerHTML = '<div class="table-wrap"><table class="dt"><thead><tr><th>要做的事</th><th>说明</th><th>会依次经过</th><th>会不会对外发送</th></tr></thead><tbody>' +
          Object.keys(t.types || {}).map(function (k) {
            return '<tr><td>' + OPC.esc(t.types[k].desc) + '</td><td class="muted">' + OPC.esc(k) + '</td><td class="muted">' + OPC.esc(t.types[k].pipeline) + '</td>' +
              '<td><span class="pill ok">不会，只写本机</span></td></tr>';
          }).join('') + '</tbody></table></div>';
      }
    });
    OPC.guard(OPC.apiGet('/api/rpa/jobs')).then(function (j) {
      var box = document.getElementById('rpa_jobs');
      if (!box || !j) return;
      var jobs = j.jobs || [];
      box.innerHTML = '<div class="table-wrap"><table class="dt"><thead><tr><th>做了什么</th><th>结果</th><th>每一步</th><th>账号 / 用时</th></tr></thead><tbody>' +
        (jobs.length ? jobs.map(function (job) {
          var steps = (job.steps || []).map(function (s) {
            return '<span class="step-pill' + (s.ok ? '' : ' fail') + '">' + (s.ok ? '✔' : '✘') + ' ' + OPC.esc(s.step) +
              (s.ms != null ? ' (' + s.ms + 'ms)' : '') + '</span>';
          }).join(' ');
          var err = job.error ? ('<div class="alert danger" style="margin:4px 0">停在这一步：' + OPC.esc(job.error.stoppedAt) + ' —— ' + OPC.esc(OPC.explain(null, job.error.msg)) + '</div>') : '';
          return '<tr><td><b>' + OPC.esc(job.type) + '</b></td>' +
            '<td><span class="pill ' + (job.status === 'succeeded' ? 'ok' : 'no') + '">' + (job.status === 'succeeded' ? '已完成' : '没做完') + '</span></td>' +
            '<td><div class="steps">' + steps + '</div>' + err + '</td>' +
            '<td class="muted">' + OPC.esc(job.owner) + '<div class="hint">' + (job.ms || 0) + 'ms · ' + OPC.esc(OPC.fmtAgo(job.createdAt)) + '</div></td></tr>';
        }).join('') : '<tr><td class="empty-cell" colspan="4">还没有跑过</td></tr>') + '</tbody></table></div>';
    });
  }
  function sampleInput(type) {
    if (type === 'statement.reconcile') {
      return { csv: '交易时间,交易类型,交易币种,交易金额(原币),手续费(原币),入账金额(原币),备注\n2026-10-01,收款,USD,120.00,1.20,118.80,Shopify订单A001', fxRate: 7.2, platform: 'Shopify' };
    }
    if (type === 'listing.publish') return { listingId: '', html: '', url: 'https://example.com/p/item' };
    return { orderNo: 'SHOP-9001', listingId: '', supplyId: '', qty: 1, amountUsd: 90, currency: 'USD', platform: 'Shopify', destCountry: 'US', fxRate: 7.2, weightKg: 0.8 };
  }

  /* =========================================================
     页面 10：生意上下游
     ========================================================= */
  function viewNodes(host) {
    host.innerHTML = pageHead('生意上下游',
      '货源 → 商品 → 成交 → 回款，一条线看清。哪一段断了，系统会直接指出来。',
      btn('刷新', 'act.nodes.reload', 'ghost'));

    host.appendChild(el('div', '<div class="grid g4" id="nd_kpis"></div>'));
    host.appendChild(el('div', '<div class="card"><header><h2>你的生意链条</h2></header><div class="body" id="nd_graph"></div></div>'));

    host.appendChild(el('div', '<div class="card"><header><h2>① 我手上有什么货</h2></header><div class="body">' +
      '<div class="form-grid c4">' +
      field('什么东西', input('nd_sp_product', '棉麻收纳袋')) +
      field('有多少件', input('nd_sp_qty', '10')) +
      field('多久能做出来（天）', input('nd_sp_lead', '14')) +
      field('一件成本多少元', input('nd_sp_cost', '120')) +
      field('操作', '<div class="row">' + btn('记下来', 'act.nodes.supply', 'teal') + '</div>', '', 4) +
      '</div><div id="nd_msg" class="hidden" style="margin-top:10px"></div></div></div>'));

    host.appendChild(el('div', '<div class="card"><header><h2>② 卖出去了一单（会自动帮你走完发货和结算）</h2></header><div class="body">' +
      '<div class="form-grid c4">' +
      field('订单号', input('nd_o_no', '例如：SHOP-1001')) +
      field('卖了几件', input('nd_o_qty', '2')) +
      field('卖了多少钱（美元）', input('nd_o_amt', '90')) +
      field('汇率', input('nd_o_fx', '7.2')) +
      field('寄到哪个国家', input('nd_o_country', 'US')) +
      field('多重 kg', input('nd_o_weight', '0.8')) +
      field('对应哪个商品（可以不填）', input('nd_o_listing', '')) +
      field('用的是哪批货（可以不填）', input('nd_o_supply', '')) +
      field('哪家店卖的（可以不填）', '<select id="nd_o_store">' + storeOptions('') + '</select>') +
      field('操作', '<div class="row">' + btn('记下这单，自动走完下一步', 'act.nodes.order', 'teal') + '</div>', '', 3) +
      '</div></div></div>'));

    host.appendChild(el('div', '<div class="card"><header><h2>我的货</h2></header><div class="body tight" id="nd_supply_tbl"></div></div>'));
    host.appendChild(el('div', '<div class="card"><header><h2>卖出的单</h2></header><div class="body tight" id="nd_orders_tbl"></div></div>'));

    loadNodes();
  }

  function loadNodes() {
    OPC.guard(loadStoresCache()).then(function () {
      var sel = document.getElementById('nd_o_store');
      if (sel) sel.innerHTML = storeOptions(sel.value || '');
    });
    OPC.guard(OPC.apiGet('/api/nodes/graph')).then(function (g) {
      if (!g) return;
      var N = {};
      (g.nodes || []).forEach(function (n) { N[n.id] = n; });
      var kh = document.getElementById('nd_kpis');
      if (kh) {
        kh.innerHTML =
          kpi('我的货', N.upstream ? N.upstream.count : 0, N.upstream ? ('能卖 ' + ((N.upstream.metrics || {}).units || 0) + ' 件') : '—') +
          kpi('我的商品', N.midstream ? N.midstream.count : 0, N.midstream ? ('已上架 ' + ((N.midstream.metrics || {}).listed || 0) + ' · 草稿 ' + ((N.midstream.metrics || {}).draft || 0)) : '—') +
          kpi('卖出的单', N.downstream ? N.downstream.count : 0, N.downstream ? ('卖了 ' + moneyByCurrency((N.downstream.metrics || {}).gmvByCurrency, (N.downstream.metrics || {}).gmvUsd)) : '—') +
          kpi('回款记录', N.settlement ? N.settlement.count : 0, N.settlement ? ('到手 ¥' + ((N.settlement.metrics || {}).cnyNet || 0)) : '—', 'money');
      }
      var box = document.getElementById('nd_graph');
      if (box) {
        var gap = (g.gaps && g.gaps.ordersWithoutSettlement) || [];
        box.innerHTML = '<div class="tree">' +
          (g.nodes || []).map(function (n, i) {
            var edges = (g.edges || []).filter(function (e) { return e.from === n.id; });
            return '<div class="tree-node"><div class="tn-head">' + OPC.esc(n.label) +
              ' <span class="pill">' + OPC.esc(n.type) + '</span> <span class="pill info">' + n.count + ' 条</span></div>' +
              '<div class="tn-body">情况：' + OPC.esc(noteMetrics(n.metrics || {})) +
              (edges.length ? ('<br>流向：' + edges.map(function (e) { return OPC.esc(e.to) + '（' + e.count + ' 条）'; }).join('、')) : '') +
              '</div></div>' + (i < (g.nodes || []).length - 1 ? '<div class="tree-arrow">↓</div>' : '');
          }).join('') + '</div>' +
          (gap.length
            ? '<div class="alert warn" style="margin-top:12px"><span class="ico">⚠</span><div>有 ' + gap.length + ' 单卖了但还没记回款：' +
              OPC.esc(gap.map(function (o) { return o.orderNo; }).join(', ')) + '</div></div>'
            : '<div class="alert ok" style="margin-top:12px"><span class="ico">✓</span><div>每一单都记了回款，没有漏的</div></div>');
      }
    });
    OPC.guard(OPC.apiGet('/api/nodes/supply')).then(function (s) {
      var box = document.getElementById('nd_supply_tbl');
      if (!box || !s) return;
      T.mountTable(box, {
        id: 'supply', rows: s.supply || [], emptyText: '还没登记货',
        searchPlaceholder: '搜货名…',
        columns: [
          { key: 'product', label: '什么东西' },
          { key: 'qtyAvailable', label: '能卖几件', align: 'num' },
          { key: 'leadTimeDays', label: '多久能做（天）', align: 'num' },
          { key: 'unitCostCny', label: '一件成本（元）', align: 'num' },
          { key: 'status', label: '状态' },
          { key: 'id', label: '编号', render: function (r) { return '<span class="mono">' + OPC.esc(r.id) + '</span>'; } }
        ]
      }, loadNodes);
    });
    OPC.guard(OPC.apiGet('/api/nodes/orders')).then(function (o) {
      var box = document.getElementById('nd_orders_tbl');
      if (!box || !o) return;
      T.mountTable(box, {
        id: 'orders', rows: o.orders || [], emptyText: '还没卖出去过',
        searchPlaceholder: '搜订单号或平台…',
        columns: [
          { key: 'orderNo', label: '订单号' },
          { key: 'qty', label: '数量', align: 'num' },
          { key: 'amountUsd', label: '卖了多少（原币）', align: 'num', render: function (r) { return moneyText(r.amountUsd, r.currency); } },
          { key: 'platform', label: '平台' },
          { key: 'destCountry', label: '寄到' },
          { key: 'status', label: '状态' },
          { key: 'id', label: '编号', render: function (r) { return '<span class="mono">' + OPC.esc(r.id) + '</span>'; } }
        ]
      }, loadNodes);
    });
  }

  /* =========================================================
     页面 11：文案润色
     ========================================================= */
  function viewAi(host) {
    host.innerHTML = pageHead('文案润色',
      '让 AI 帮你把商品介绍写得更顺、更吸引人。用了哪个 AI、花了多少钱，全部写在下面；没接通就直接告诉你，不会假装用了。',
      btn('刷新', 'act.ai.reload', 'ghost'));

    host.appendChild(el('div', '<div class="card"><header><h2>用的是哪个 AI</h2></header><div class="body" id="ai_status"></div></div>'));
    host.appendChild(el('div', '<div class="card"><header><h2>润色我的商品介绍</h2></header><div class="body">' +
      '<div class="form-grid c3">' +
      field('润色哪个商品', '<select id="ai_listing"></select>') +
      field('写成什么语言（仅联合国六种官方语言）', '<select id="ai_locale">' +
        '<option value="ar">阿拉伯语</option>' +
        '<option value="zh-CN">中文</option>' +
        '<option value="en" selected>英语</option>' +
        '<option value="fr">法语</option>' +
        '<option value="ru">俄语</option>' +
        '<option value="es">西班牙语</option>' +
        '</select>') +
      field('想要什么感觉', '<select id="ai_tone">' +
        '<option value="warm, factual, artisan-focused">朴实、真实、讲手艺</option>' +
        '<option value="concise, professional">简洁、专业</option>' +
        '<option value="story-driven, emotional">讲故事、有感染力</option>' +
        '<option value="luxury, elegant">高端、精致</option>' +
        '</select>') +
      field('操作', '<div class="row">' + btn('开始润色', 'act.ai.run', 'teal') + '</div>', '', 3) +
      '</div><div id="ai_msg" class="hidden" style="margin-top:10px"></div><div id="ai_result" style="margin-top:12px"></div>' +
      '</div></div>'));
    host.appendChild(el('div', '<div class="card"><header><h2>润色记录</h2>' +
      '<span class="desc">谁用的、哪个 AI、用掉多少、花了多少钱</span></header><div class="body tight" id="ai_runs"></div></div>'));

    loadAi();
  }
  function loadAi() {
    OPC.guard(OPC.apiGet('/api/ai/status')).then(function (s) {
      if (!s) return;
      var st = s.status;
      var ready = !!(st && st.minimax && st.minimax.credentialed && st.activeProvider !== 'rules');
      var box = document.getElementById('ai_status');
      if (box) {
        box.innerHTML = '<div class="alert ' + (ready ? 'ok' : 'warn') + '">' +
          '<span class="ico">' + (ready ? '✓' : '!') + '</span><div><b>' +
          (ready
            ? ('已经接上你自己的模型 Key：' + OPC.esc(st.minimax.name || st.activeProvider) + '（' + OPC.esc(st.minimax.model || '') + '），可以真实润色')
            : (s.key_required ? '还没有接入你自己的模型 Key' : '还没接上 AI。现在点润色，系统会用固定模板帮你改写，不会假装是 AI 写的')) +
          '</b>' +
          (ready ? '' : (s.key_required ? '。请先到规芯门户「模型接入」录入并测试你的模型 Key；没有 Key 不会使用平台共用 Key。' : '。要让 AI 真写，需要先接入你自己的模型 Key。')) +
          (ready ? '' : (s.key_required ? ' <a href="https://guixinkeji.cn/portal.html" target="_blank" rel="noopener">去门户录入 →</a>' : '')) +
          '</div></div>' +
          '<div class="table-wrap"><table class="dt"><thead><tr><th>AI 服务商</th><th>有没有接通</th><th>用哪个模型</th><th>每百万字收费（元）</th><th>输出每百万字（元）</th></tr></thead><tbody><tr>' +
          '<td>' + OPC.esc(st.minimax.name) + '</td>' +
          '<td>' + (st.minimax.credentialed ? '<span class="pill ok">已接通</span>' : '<span class="pill warn">未接通</span>') + '</td>' +
          '<td class="mono">' + OPC.esc(st.minimax.model || '—') + '</td>' +
          '<td>' + (st.minimax.inputPricePerMillionCny == null ? '没设置，不估算价钱' : OPC.esc(st.minimax.inputPricePerMillionCny)) + '</td>' +
          '<td>' + (st.minimax.outputPricePerMillionCny == null ? '没设置，不估算价钱' : OPC.esc(st.minimax.outputPricePerMillionCny)) + '</td>' +
          '</tr></tbody></table></div>';
      }
      var sel = document.getElementById('ai_listing');
      if (sel) {
        var cur = sel.value;
        sel.innerHTML = '<option value="">（请先选一个商品）</option>';
        OPC.guard(OPC.apiGet('/api/listing/list')).then(function (lr) {
          if (!lr) return;
          (lr.listings || []).forEach(function (x) {
            var o = document.createElement('option');
            o.value = x.id; o.textContent = x.title + '（' + statusPillText(x.status) + '）';
            sel.appendChild(o);
          });
          if (cur) sel.value = cur;
        });
      }
      var rb = document.getElementById('ai_runs');
      if (rb) {
        var runs = s.runs || [];
        rb.innerHTML = '<div class="table-wrap"><table class="dt"><thead><tr><th>时间</th><th>商品</th><th>AI 服务商</th><th>模型</th><th>真的用了 AI</th><th>用掉字数</th><th>花了多少钱（元）</th><th>内容检查分</th></tr></thead><tbody>' +
          (runs.length ? runs.map(function (r) {
            return '<tr><td class="mono">' + OPC.esc(OPC.fmtDateTime(r.createdAt)) + '</td><td>' + OPC.esc(r.listingTitle || '—') + '</td>' +
              '<td>' + OPC.esc(r.provider) + '</td><td class="mono">' + OPC.esc(r.model || '—') + '</td>' +
              '<td>' + (r.aiVerified ? '<span class="pill ok">是</span>' : '<span class="pill warn">不是，用的模板</span>') + '</td>' +
              '<td class="num">' + (r.usage && r.usage.totalTokens != null ? OPC.esc(r.usage.totalTokens) : '—') + '</td>' +
              '<td class="num">' + (r.costCny == null ? '—' : OPC.esc(r.costCny)) + '</td>' +
              '<td class="num">' + (r.seoScore == null ? '—' : OPC.esc(r.seoScore)) + '</td></tr>';
          }).join('') : '<tr><td class="empty-cell" colspan="8">还没润色过</td></tr>') + '</tbody></table></div>';
      }
    });
  }

  /* =========================================================
     页面 12：操作记录
     ========================================================= */
  function viewChanges(host) {
    host.innerHTML = pageHead('操作记录',
      '谁在什么时候改了什么、为什么改。重要的操作都会自动留下记录，事后查得到，也改不回去。');

    host.appendChild(el('div', '<div class="card"><header><h2>补一条说明</h2></header><div class="body">' +
      '<div class="form-grid">' +
      field('这次做了什么', input('ch_title', '例如：开通 Lhamo 的账号')) +
      field('为什么这么做', input('ch_why', '例如：对方已按服务订单付款，流水号已核对')) +
      field('影响到谁', input('ch_impact', '例如：只开通了这个账号，别人的数据没动'), '', 2) +
      field('操作', '<div class="row">' + btn('记下来', 'act.change.create', 'teal') + '</div>', '', 2) +
      '</div><div id="ch_msg" class="hidden" style="margin-top:10px"></div></div></div>'));

    host.appendChild(el('div', '<div class="card"><header><h2>所有记录</h2></header><div class="body tight" id="ch_tbl"></div></div>'));

    loadChanges();
  }
  function loadChanges() {
    OPC.guard(OPC.apiGet('/api/changes')).then(function (r) {
      if (!r) return;
      var box = document.getElementById('ch_tbl');
      if (!box) return;
      T.mountTable(box, {
        id: 'changes', rows: r.changes || [], emptyText: '还没有记录',
        searchPlaceholder: '搜内容或操作人…',
        columns: [
          { key: 'id', label: '编号', render: function (x) { return '<span class="mono">' + OPC.esc(x.id) + '</span>'; } },
          { key: 'title', label: '做了什么' },
          { key: 'author', label: '谁做的' },
          { key: 'auto', label: '怎么来的', render: function (x) { return x.auto ? '<span class="pill info">系统自动记的</span>' : '<span class="pill ok">人写的</span>'; } },
          { key: 'records', label: '牵涉几条', align: 'num', render: function (x) { return String((x.records || []).length); } },
          { key: 'createdAt', label: '时间', render: function (x) { return '<span class="mono">' + OPC.esc(OPC.fmtDateTime(x.createdAt)) + '</span>'; } },
          { key: '_act', label: '', sortable: false, align: 'right', render: function (x) { return btn('看详情', 'act.change.trace', 'ghost sm', x.id); } }
        ]
      }, loadChanges);
    });
  }

  /* =========================================================
     页面 13：学习与问答
     ========================================================= */
  function viewSupport(host) {
    host.innerHTML = pageHead('学习与问答',
      '不会做就先来这里看。内容依据当前系统真实能力编写，是操作手册与客服话术，不是官方结论。');

    host.appendChild(el('div', '<div class="alert warn"><b>这里的话能用到哪一步：</b>' +
      '① 搜索是本机知识库，没有接外部 AI，不会把你的问题发给第三方；' +
      '② 内容不是法律、税务、海关或平台的官方结论，搜不到不等于「可以卖」；' +
      '③ 客服话术是模板，发之前按真实订单改金额/时间/订单号，不要承诺「一定通关」「百分百到货」；' +
      '④ 禁限售、税则、平台规则的最终判断，以官方和持牌服务商书面意见为准。</div>'));

    host.appendChild(el('div', '<div class="card"><header><h2>第一次用，先看零基础教程</h2></header><div class="body">' +
      '<div style="font-size:13px;line-height:1.9;color:var(--text-2)">从登录、出海预评估、选品诊断，到商品、报关、物流、收款，' +
      '每一步都写清“点哪里、看到什么算成功”。</div>' +
      '<div class="row" style="margin-top:10px"><a class="btn teal" href="https://guixinkeji.cn/guides/global.html" target="_blank" rel="noopener">打开外贸系统零基础教程 →</a></div></div></div>'));

    host.appendChild(el('div', '<div class="card"><header><h2>我想学什么</h2></header><div class="body">' +
      '<div class="row"><input id="sup_q" placeholder="比如：什么不能卖 / 报关怎么弄 / 汇率怎么算" style="flex:1">' +
      btn('搜一下', 'act.support.search', 'teal') + '</div>' +
      '<div id="sup_results" style="margin-top:12px"></div></div></div>'));
    host.appendChild(el('div', '<div class="card"><header><h2>内容</h2></header><div class="body" id="sup_article"></div></div>'));
    host.appendChild(el('div', '<div class="card"><header><h2>客户问起来，可以这样回</h2></header><div class="body">' +
      '<div class="row"><select id="sup_code" style="flex:1"></select>' + btn('看怎么回', 'act.support.script', 'teal') + '</div>' +
      '<div id="sup_script" style="margin-top:12px"></div></div></div>'));

    supSearch();
    supCodes();
  }
  function supCodes() {
    // 情况列表来自服务端真实枚举（54 种），不是前端写死的几个码。
    OPC.guard(OPC.apiGet('/api/support/scripts')).then(function (r) {
      var sel = document.getElementById('sup_code');
      if (!sel || sel.options.length) return;
      var items = (r && r.scripts) || [];
      if (!items.length) {
        sel.innerHTML = '<option value="">（暂时没有可用的情况）</option>';
        return;
      }
      sel.innerHTML = items.map(function (x) {
        return '<option value="' + OPC.esc(x.code) + '">' + OPC.esc(x.label) + '</option>';
      }).join('');
    });
  }
  function supSearch() {
    var q = OPC.value('sup_q');
    OPC.guard(OPC.apiGet('/api/support/search?q=' + encodeURIComponent(q))).then(function (r) {
      var box = document.getElementById('sup_results');
      if (!box || !r) return;
      if (!r.results || !r.results.length) {
        box.innerHTML = '<div class="alert warn">没找到相关内容。换个说法试试：不能卖 / 报关 / 对账 / 运费 / 开通</div>';
        return;
      }
      box.innerHTML = '<div class="hint" style="margin-bottom:6px">找到 ' + r.total + ' 条</div>' +
        '<div class="table-wrap"><table class="dt"><thead><tr><th>标题</th><th>分类</th><th>相关度</th><th>摘要</th><th></th></tr></thead><tbody>' +
        r.results.map(function (x) {
          return '<tr><td class="strong">' + OPC.esc(x.title) + '</td><td><span class="pill">' + OPC.esc(x.cat) + '</span></td>' +
            '<td class="num">' + OPC.esc(x.score) + '</td><td class="muted">' + OPC.esc(x.excerpt) + '</td>' +
            '<td class="actions">' + btn('查看', 'act.support.open', 'ghost sm', x.id) + '</td></tr>';
        }).join('') + '</tbody></table></div>';
    });
  }
  function supOpen(id) {
    OPC.guard(OPC.apiGet('/api/support/article?id=' + encodeURIComponent(id))).then(function (r) {
      var box = document.getElementById('sup_article');
      if (!box || !r || !r.article) return;
      var a = r.article;
      box.innerHTML = '<div style="font-size:14px;font-weight:700">' + OPC.esc(a.title) + '</div>' +
        '<div class="hint" style="margin:6px 0 10px">' + (a.tags || []).map(function (t) { return '<span class="tag">' + OPC.esc(t) + '</span>'; }).join('') + '</div>' +
        '<div style="white-space:pre-wrap;font-size:13px;line-height:1.8">' + OPC.esc(a.body) + '</div>';
    });
  }
  function supScript() {
    var code = OPC.value('sup_code');
    if (!code) { OPC.toastWarn('请先选一个情况'); return; }
    OPC.guard(OPC.apiGet('/api/support/script?code=' + encodeURIComponent(code))).then(function (r) {
      var box = document.getElementById('sup_script');
      if (!box || !r) return;
      if (!r.ok) { box.innerHTML = '<div class="alert warn">这种情况暂时还没有对应的回复模板</div>'; return; }
      box.innerHTML = '<div class="hint">什么时候用：' + OPC.esc(r.label || r.scene) + '</div>' +
        '<div class="goods-box" style="margin:8px 0;white-space:pre-wrap"><b>可以直接这样回：</b>' + OPC.esc(r.reply) + '</div>' +
        '<div class="hint">你要做的几步：</div><ol style="margin:4px 0 0 18px;font-size:12.5px">' +
        (r.steps || []).map(function (s) { return '<li>' + OPC.esc(s) + '</li>'; }).join('') + '</ol>' +
        (r.escalate ? '<div class="alert warn" style="margin-top:10px">这种情况要让平台负责人来处理</div>' : '');
    });
  }

  /* =========================================================
     动作注册（全部经事件委托）
     ========================================================= */
  function openStoreAssign(kind, key) {
    var stores = (S.stores.rows || []).filter(function (x) { return x.status === 'active'; });
    if (!stores.length) {
      OPC.toastWarn('还没有营业中的店铺，请先到「我的店铺」开店');
      Shell.navigate('stores');
      return;
    }
    OPC.openModal({
      title: kind === 'listing' ? '把这个商品归到哪家店' : '把这笔订单归到哪家店',
      body: '<div class="hint" style="margin-bottom:10px">选择后，平台与销量都会按这家店计算；历史数据不会丢。</div>' +
        '<div class="field"><label>选择店铺</label><select id="assign_store">' +
        stores.map(function (x) { return '<option value="' + OPC.esc(x.id) + '">' + OPC.esc(x.name) + '（' + OPC.esc(x.platformLabel || x.platform) + '）</option>'; }).join('') +
        '</select></div>',
      actions: [
        { label: '取消', kind: 'ghost' },
        {
          label: '保存归属', kind: 'primary', onClick: function (h) {
            var sid = OPC.value('assign_store');
            if (!sid) { OPC.toastWarn('请选择店铺'); return; }
            var url = kind === 'listing' ? '/api/listing/update' : '/api/nodes/order/update';
            var body = kind === 'listing' ? { id: key, storeId: sid } : { orderNo: key, storeId: sid };
            OPC.guard(OPC.apiPost(url, body)).then(function (r) {
              if (!r) return;
              h.close();
              OPC.toastOk('已归店');
              if (kind === 'listing') loadListings(); else loadStores();
            });
          }
        }
      ]
    });
  }

  function registerActions() {
    var A = function (name, fn) { OPC.on(name, fn); };
    A('act.console.reload', function () { loadConsole(); });
    A('act.plan.reload', function () { loadPlan(); });
    A('act.retro.reload', function () { loadRetrospective(); });
    A('act.retro.save', saveRetrospective);
    A('go.growth', function () { Shell.navigate('growth'); });
    A('act.listings.bySales', function () {
      T.saveState('listings-sales', {});
      S.listings.filter = { storeId: '', platform: 'Shopify', status: '', from: '', to: '', sort: 'sales' };
      Shell.navigate('listings');
    });
    A('act.listing.orders', function (id) {
      var row = S.listings.rows.find(function (r) { return String(r.id) === id; });
      if (!row) return;
      S.stores.filter = { storeId: row.storeId || '', platform: row.platform || '', orderStatus: '', from: '', to: '', sort: 'date' };
      Shell.navigate('stores');
    });
    if (global.OPCContentBatch) global.OPCContentBatch.install();
    if (global.OPCAiVisibility) global.OPCAiVisibility.install();
    if (global.OPCEditorial) global.OPCEditorial.install({
      navigate: Shell.navigate, download: hoDownload,
      listing: function (id) { return S.listings.rows.find(function (r) { return String(r.id) === id; }); },
      saveDrafts: function (type, draft) { return OPC.apiPost('/api/copy/drafts', { type: type, draft: draft }); },
      loadDrafts: function () { return OPC.apiGet('/api/copy/drafts'); }
    });

    /* 导航 */
    ['factory', 'listings', 'stores', 'settlement', 'customs', 'logistics', 'eco', 'rpa', 'support', 'changes', 'nodes', 'ai', 'admin', 'dash', 'console', 'copy', 'batchcopy', 'aivisibility', 'blog', 'landing', 'distribution', 'retrospective', 'plan']
      .forEach(function (id) { A('go.' + id, function () { Shell.navigate(id); }); });

    /* 规则切换（按当前登录账号，服务端不信任请求体里的身份） */
    A('act.pack.select', function () {
      var id = OPC.value('pack_select');
      if (!id) { OPC.toastWarn('请先选一套规则'); return; }
      OPC.guard(OPC.apiPost('/api/system/rulepack/select', { packId: id })).then(function (res) {
        if (!res) return;
        OPC.toastOk('已换成：' + (res.label || id) + '（只对你自己生效）');
        if (OPC.loadRulepack) OPC.loadRulepack().then(function () { loadRulepackCard(); });
        else loadRulepackCard();
      });
    });

    /* 写商品介绍 */
    A('act.factory.single', genSingle);
    A('act.factory.batch', genBatch);
    A('act.factory.clear', function () {
      ['s_type', 's_material', 's_craft', 's_size', 's_artisan', 's_story', 's_use', 's_price'].forEach(function (id) {
        var e = document.getElementById(id); if (e) e.value = '';
      });
      var o = document.getElementById('singleOut'); if (o) { o.classList.add('hidden'); o.innerHTML = ''; }
    });
    A('act.factory.save1', function () {
      if (!S.factory.lastSingle) { OPC.toastWarn('没有可保存的内容'); return; }
      saveListing(S.factory.lastSingle, 'factory');
    });
    A('act.factory.edit', function (arg) {
      var p = String(arg || '').split(':');
      var target = p[0], i = Number(p[1]);
      var L = target === 'single' ? S.factory.lastSingle : S.factory.batch[i];
      if (!L) { OPC.toastWarn('没有可编辑的内容'); return; }
      S.factory.editing = arg;
      refreshCard(target, i);
    });
    A('act.factory.editCancel', function () {
      var p = String(S.factory.editing || '').split(':');
      S.factory.editing = null;
      if (p[0]) refreshCard(p[0], Number(p[1]));
    });
    A('act.factory.editSave', function () {
      var p = String(S.factory.editing || '').split(':');
      var target = p[0], i = Number(p[1]);
      var L = target === 'single' ? S.factory.lastSingle : S.factory.batch[i];
      var msg = document.getElementById('ed_msg');
      if (!L) { OPC.toastWarn('没有可保存的内容'); return; }
      var title = OPC.value('ed_title').trim();
      var desc = OPC.value('ed_desc');
      var tags = OPC.value('ed_tags').split(/[,，;；\n]+/).map(function (s) { return s.trim(); }).filter(Boolean);
      var metaTitle = OPC.value('ed_meta_title').trim();
      var metaDesc = OPC.value('ed_meta_desc').trim();
      if (!title || !desc) {
        if (msg) { msg.className = 'alert danger'; msg.innerHTML = '标题和描述不能空着。'; }
        return;
      }
      if (metaTitle.length > 70 || metaDesc.length > 200) {
        if (msg) { msg.className = 'alert danger'; msg.innerHTML = '搜索标题最多 70 字符，搜索描述最多 200 字符。'; }
        return;
      }
      metaTitle = metaTitle || title.slice(0, 70);
      metaDesc = metaDesc || desc.replace(/\s+/g, ' ').trim().slice(0, 200);
      var shopifyFields = L.platform === 'Shopify' ? {
        shopifyHandle: OPC.value('ed_shop_handle'),
        shopifySku: OPC.value('ed_shop_sku'),
        shopifyVariants: parseVariantLines(OPC.value('ed_shop_variants')),
        shopifyImages: parseImageLines(OPC.value('ed_shop_images'))
      } : {};
      var edited = Object.assign({}, L, { title: title, desc: desc, tags: tags, bullets: bulletsFromDesc(desc), metaTitle: metaTitle, metaDescription: metaDesc }, shopifyFields);
      if (msg) { msg.className = 'alert info'; msg.innerHTML = '<span class="spin"></span> 正在重新检查…'; }
      OPC.guard(OPC.apiPost('/api/listing/review', { listing: edited })).then(function (res) {
        if (!res) return;
        if (res.blocked) {
          if (msg) {
            msg.className = 'alert danger';
            msg.innerHTML = '改完还是不能交付：含有不能卖的词 <b>' +
              OPC.esc((res.redline && res.redline.hits || []).join('、')) + '</b>。请改掉再保存。';
          }
          return;
        }
        edited.review = res.review;
        edited.contentHash = res.contentHash;
        var commit = function (next) {
          if (target === 'single') S.factory.lastSingle = next; else S.factory.batch[i] = next;
          S.factory.editing = null;
          refreshCard(target, i);
        };
        if (!edited.id) {
          commit(edited);
          OPC.toastOk('已保存修改，并重新检查过');
          return;
        }
        // 已经存进商品库的，修改必须落回服务端；否则签收的是旧内容，导出会显示「内容已改」。
        OPC.guard(OPC.apiPost('/api/listing/update', Object.assign({
          id: edited.id, title: title, desc: desc, tags: tags, metaTitle: metaTitle, metaDescription: metaDesc,
          size: edited.size || '', use: edited.use || '', region: edited.region || '',
          bullets: edited.bullets || [], facts: edited.facts || null
        }, shopifyFields))).then(function (up) {
          if (!up || !up.listing) return;
          var next = Object.assign({}, edited, up.listing);
          next.review = res.review;
          commit(next);
          loadSignoff();
          OPC.toastOk('已保存修改并重新检查；原来的签收已失效，需要重新提交审稿');
        });
      });
    });
    A('act.factory.saveAll', function () {
      if (!S.factory.batch.length) { OPC.toastWarn('没有可保存的内容'); return; }
      var ok = 0, bad = 0;
      S.factory.batch.reduce(function (p, it) {
        return p.then(function () {
          return OPC.apiPost('/api/listing/save', {
            title: it.title, desc: it.desc, metaTitle: it.metaTitle || '', metaDescription: it.metaDescription || '', tags: it.tags, type: it.type || '',
            material: (it.facts && it.facts.material) || it.material || '',
            craft: (it.facts && it.facts.craft) || it.craft || '',
            size: it.size || '', use: (it.facts && it.facts.use) || it.use || '',
            region: (it.facts && it.facts.region) || it.region || '',
            bullets: it.bullets || [], facts: it.facts || null,
            priceUsd: priceNumberOf(it), source: 'factory-batch',
            storeId: OPC.value('s_store') || ''
          }).then(function (res) {
            ok++;
            if (res && res.listing) { it.id = res.listing.id; it.contentHash = res.listing.contentHash; }
          }).catch(function () { bad++; });
        });
      }, Promise.resolve()).then(function () {
        S.factory.batch.forEach(function (_, i) { refreshCard('batch', i); });
        loadSignoffListings();
        OPC.toast(bad ? ('存好了 ' + ok + ' 个，有 ' + bad + ' 个没存上') : ('已存好 ' + ok + ' 个，可以提交审稿'), bad ? 'warn' : 'ok');
      });
    });
    A('act.factory.export', function () { exportDelivery('catalog'); });
    A('act.factory.qasheet', function () { exportDelivery('qa'); });

    /* 审稿与签收 */
    A('act.signoff.reload', loadSignoff);
    A('act.signoff.photo', function (id) { global.OPCPhoto.inspect(id); });
    A('act.signoff.submit', function () {
      submitSignoff(OPC.value('sgn_listing'), null);
    });
    A('act.signoff.submit_item', function (arg) {
      var p = String(arg || '').split(':');
      var target = p[0], i = Number(p[1]);
      var L = target === 'single' ? S.factory.lastSingle : S.factory.batch[i];
      if (!L) { OPC.toastWarn('没有可提交的内容'); return; }
      submitSignoff(L.id, L, target, i);
    });
    A('act.signoff.approve', function (arg) {
      OPC.confirmDialog({
        title: '确认审稿通过',
        message: '你确认逐条核对过译文，没有漏译、错译、夸大？通过后还要项目负责人签收，自动检查不算签收。',
        okText: '确认通过'
      }).then(function (yes) {
        if (!yes) return;
        OPC.guard(OPC.apiPost('/api/listing/signoff/review', { id: arg, decision: 'approved', note: '' })).then(function (res) {
          if (!res) return;
          OPC.toastOk('已记录审稿通过，下一步等项目负责人签收');
          loadSignoff();
        });
      });
    });
    A('act.signoff.reject', function (arg) {
      OPC.openModal({
        title: '退回给执行人', wide: true,
        body: '<div class="hint">写清楚哪里要改，执行人照着改完要重新提交审稿。</div>' +
          '<textarea id="sgn_note" rows="4" style="width:100%;margin-top:8px" placeholder="例如：第 3 条卖点漏译了材质"></textarea>',
        actions: [{
          label: '取消', kind: 'ghost'
        }, {
          label: '确认退回', kind: 'danger', onClick: function (h) {
            var note = String(OPC.value('sgn_note') || '').trim();
            if (!note) { OPC.toastWarn('退回要写清楚原因'); return; }
            h.close();
            OPC.guard(OPC.apiPost('/api/listing/signoff/review', { id: arg, decision: 'rejected', note: note })).then(function (res) {
              if (!res) return;
              OPC.toastWarn('已退回；执行人改完要重新提交审稿');
              loadSignoff();
            });
          }
        }]
      });
    });
    A('act.signoff.owner_sign', function (arg) {
      OPC.confirmDialog({
        title: '项目负责人签收',
        message: '确认已核对这一版的图片、售价、库存和目标店铺？Shopify 商品签收后会自动上传，已开启发布的店铺会对买家公开。内容再改需重新审核。',
        okText: '确认签收'
      }).then(function (yes) {
        if (!yes) return;
        OPC.guard(OPC.apiPost('/api/listing/signoff/owner', { id: arg, confirm: true, note: '' })).then(function (res) {
          if (!res) return;
          var aq = res.autoQueue;
          if (aq && aq.ok && !aq.skipped) {
            OPC.toastOk(aq.unchanged ? '已签收；该商品之前已在上传队列，没有重复建任务' : '已签收，并已自动提交 Shopify 上传任务');
          } else if (aq && !aq.skipped) {
            OPC.toastWarn('已签收，但自动上传没有启动：' + OPC.explain(aq.code, aq.msg));
          } else {
            OPC.toastOk('已签收：这一版现在才是「已验收」，导出才会显示已验收版');
          }
          loadSignoff();
        });
      });
    });
    A('act.factory.copy', function () {
      if (!S.factory.batch.length) { OPC.toastWarn('请先写好内容'); return; }
      var txt = S.factory.batch.map(function (L, i) {
        return '#' + (i + 1) + '\nTitle: ' + L.title + '\n\n' + L.desc + '\n\nTags: ' + (L.tags || []).join(', ');
      }).join('\n\n---\n\n');
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(txt).then(function () { OPC.toastOk('已全部复制，可以直接粘到平台上'); })
          .catch(function () { OPC.toastErr('复制没成功：浏览器不允许访问剪贴板，请手动选中复制'); });
      } else { OPC.toastErr('这个浏览器不支持一键复制，请手动选中复制'); }
    });

    /* 商品库 */
    A('act.listings.reload', loadListings);
    A('act.listings.filter', function () {
      S.listings.filter = {
        storeId: OPC.value('lf_store'), platform: OPC.value('lf_platform'), status: OPC.value('lf_status'),
        from: OPC.value('lf_from'), to: OPC.value('lf_to'), sort: OPC.value('lf_sort') || 'date'
      };
      loadListings();
    });
    A('act.listings.reset', function () {
      S.listings.filter = { storeId: '', platform: '', status: '', from: '', to: '', sort: 'date' };
      Shell.navigate('listings');
    });
    A('act.listings.importUrl', openSupplierImportModal);
    A('act.listings.autoPublish', openBatchAutoPublish);

    A('act.listing.store', function (id) { openStoreAssign('listing', id); });
    A('act.listing.edit', function (id) {
      var row = (S.listings.rows || []).find(function (x) { return x.id === id; });
      if (!row) { OPC.toastWarn('请刷新商品清单后再试'); return; }
      var fallbackTitle = String(row.metaTitle || row.title || '').slice(0, 70);
      var fallbackDesc = String(row.metaDescription || row.desc || '').replace(/\s+/g, ' ').trim().slice(0, 200);
      OPC.openModal({
        title: '编辑搜索信息',
        body: '<p class="hint">搜索标题最多 70 字符，搜索描述最多 200 字符；保存后会更新商品内容核对码，原有签收需要重新确认。原图建品的商品只允许改这两项搜索信息。</p>' +
          field('搜索标题', '<input id="ls_meta_title" maxlength="70" value="' + OPC.esc(fallbackTitle) + '">') +
          field('搜索描述', '<textarea id="ls_meta_desc" rows="3" maxlength="200">' + OPC.esc(fallbackDesc) + '</textarea>'),
        actions: [{ label: '取消', kind: 'ghost' }, { label: '保存', kind: 'primary', onClick: function (h) {
          var mt = OPC.value('ls_meta_title').trim();
          var md = OPC.value('ls_meta_desc').trim();
          if (!mt || !md) { OPC.toastWarn('搜索标题和搜索描述都要填写'); return; }
          if (mt.length > 70 || md.length > 200) { OPC.toastWarn('搜索标题最多 70 字符，搜索描述最多 200 字符'); return; }
          OPC.guard(OPC.apiPost('/api/listing/update', { id: row.id, metaTitle: mt, metaDescription: md })).then(function (res) {
            if (!res) return;
            h.close();
            OPC.toastOk('搜索信息已保存，内容核对码已更新');
            loadListings();
          });
        } }]
      });
    });
    A('act.order.store', function (orderNo) { openStoreAssign('order', orderNo); });

    /* 店铺 */
    A('act.shopify.connect', function () {
      var modal = OPC.openModal({
        title: '在 Shopify 打开 Guixin Connector', footer: false,
        body: '<p>已安装？在 Shopify 后台选择店铺，进入「应用 → Guixin Connector」。系统会识别当前店铺，不用手填店铺域名或再次注册。</p>' +
          '<p>应用与当前工作区分开。套餐在 Shopify 内确认，商品和文章先保存为草稿，发布由你决定。</p>' +
          '<div id="sc_msg" role="status" class="hint">正在检查官方安装入口…</div>' +
          '<div class="row" style="margin-top:14px"><a class="btn primary" href="https://admin.shopify.com/" target="_blank" rel="noopener noreferrer">打开 Shopify 后台</a>' +
          '<button id="sc_cancel" class="btn ghost" type="button">关闭</button></div>'
      });
      var msg = modal.body.querySelector('#sc_msg');
      OPC.apiGet('/api/shopify/oauth/status').then(function (st) {
        if (st && st.listed && /^https:\/\/apps\.shopify\.com\/[a-z0-9][a-z0-9-]*\/?$/.test(st.installUrl)) {
          msg.innerHTML = '<a target="_blank" rel="noopener noreferrer" href="' + st.installUrl + '">前往 Shopify App Store 查看并安装</a>';
        } else msg.textContent = '暂无确认的公开安装链接。已安装的店铺可直接打开 Shopify 后台。';
      }).catch(function () { msg.textContent = '暂时无法核对安装入口。已安装的店铺可从 Shopify 后台打开。'; });
      modal.body.querySelector('#sc_cancel').addEventListener('click', function () { modal.close(); });
    });
    A('act.stores.reload', loadStores);
    A('act.stores.filter', function () {
      S.stores.filter = {
        storeId: OPC.value('sf_store'), platform: OPC.value('sf_platform'), orderStatus: OPC.value('sf_status'),
        from: OPC.value('sf_from'), to: OPC.value('sf_to'), sort: OPC.value('sf_sort') || 'date'
      };
      loadStores();
    });
    A('act.stores.reset', function () {
      S.stores.filter = { storeId: '', platform: '', orderStatus: '', from: '', to: '', sort: 'date' };
      Shell.navigate('stores');
    });
    A('act.store.add', function () {
      var body = {
        name: OPC.value('st_name'), platform: OPC.value('st_platform'), status: OPC.value('st_status'),
        shopUrl: OPC.value('st_url'), country: OPC.value('st_country'),
        shopifyDomain: OPC.value('st_shop_domain'), shopifyPublicationId: OPC.value('st_shop_pub'),
        shopifyLocationId: OPC.value('st_shop_loc'),
        shopifyAutoPublish: OPC.value('st_shop_mode') === 'publish',
        openedAt: OPC.value('st_opened'), note: OPC.value('st_note')
      };
      OPC.guard(OPC.apiPost('/api/stores/add', body)).then(function (res) {
        if (!res) return;
        var box = document.getElementById('st_msg');
        if (box) { box.classList.remove('hidden'); box.className = 'alert ok'; box.innerHTML = '店铺已建好：' + OPC.esc(res.store.name); }
        OPC.toastOk('店铺已建好：' + res.store.name);
        var mode = document.getElementById('st_shop_mode'); if (mode) mode.value = 'draft';
        ['st_name', 'st_url', 'st_country', 'st_opened', 'st_note', 'st_shop_domain', 'st_shop_pub', 'st_shop_loc'].forEach(function (id) { var e = document.getElementById(id); if (e) e.value = ''; });
        loadStores();
      });
    });
    A('act.store.pubs_new', function () {
      var domain = String(OPC.value('st_shop_domain') || '').trim();
      if (!domain) { OPC.toastWarn('先填 Shopify 店铺域名'); return; }
      OPC.apiGet('/api/shopify/publications?shop=' + encodeURIComponent(domain)).then(function (res) {
        var box = document.getElementById('st_shop_channels'); if (!box) return;
        var rows = (res && res.publications) || [];
        box.innerHTML = rows.map(function (x) {
          return '<button type="button" class="btn ghost sm" data-act="act.store.choose_pub_new" data-arg="' + OPC.esc(x.id) + '">' + OPC.esc(x.title) + '</button>';
        }).join(' ') || '未读取到可发布渠道';
      }).catch(function (e) { OPC.toastErr(OPC.explain(e && e.code, e && e.msg)); });
    });
    A('act.store.choose_pub_new', function (id) {
      var el = document.getElementById('st_shop_pub'); if (el) el.value = id;
    });
    A('act.store.shopify', function (arg) {
      var s = (S.stores.rows || []).find(function (x) { return x.id === arg; });
      if (!s) { OPC.toastWarn('店铺不存在'); return; }
      OPC.openModal({ title: 'Shopify 上架设置', wide: true,
        body: '<p class="hint">店铺域名填 xxx.myshopify.com；销售渠道点“读取渠道”后选择。保存后，双签通过会自动上传。实时同步还需要先在门户 Shopify 凭证里保存 Webhook 签名密钥。</p>' +
          '<div class="form-grid c2">' +
          field('Shopify 店铺域名', '<input id="ss_domain" value="' + OPC.esc(s.shopifyDomain || '') + '" placeholder="xxx.myshopify.com">') +
          field('销售渠道', '<input id="ss_pub" value="' + OPC.esc(s.shopifyPublicationId || '') + '" placeholder="gid://shopify/Publication/…">' + btn('读取渠道', 'act.store.pubs', 'ghost sm') + '<div id="ss_channels" class="hint"></div>') +
          field('库存地点（可选）', '<input id="ss_loc" value="' + OPC.esc(s.shopifyLocationId || '') + '" placeholder="gid://shopify/Location/…">', '', 2) +
          field('最终签收后', '<select id="ss_mode"><option value="draft">仅上传草稿（试运行）</option><option value="publish"' +
            (s.shopifyAutoPublish === true ? ' selected' : '') + '>上传并对买家发布</option></select>', '', 2) +
          '</div>' +
          '<div class="hint" style="margin-top:6px">税率和运费属于 Shopify 店铺设置，商品资料只同步“是否可税”和库存；请在 Shopify 后台设置税率与运费模板。</div>' +
          '<div class="row" style="margin-top:8px">' + btn('启用订单/商品实时同步', 'act.store.webhook', 'ghost sm') + '</div>' +
          '<div id="ss_wh" class="hint" style="margin-top:6px"></div>' +
          '<div id="ss_msg" class="hint" style="margin-top:6px"></div>',
        actions: [{ label: '取消', kind: 'ghost' }, { label: '保存', kind: 'primary', onClick: function (h) {
          OPC.apiPost('/api/stores/update', {
            id: s.id,
            shopifyDomain: OPC.value('ss_domain'),
            shopifyPublicationId: OPC.value('ss_pub'),
            shopifyLocationId: OPC.value('ss_loc'),
            shopifyAutoPublish: OPC.value('ss_mode') === 'publish'
          }).then(function (res) {
            if (!res || !res.ok) return;
            h.close(); OPC.toastOk('上架设置已保存'); loadStores();
          }).catch(function (e) {
            var msg = document.getElementById('ss_msg');
            if (msg) { msg.className = 'alert danger'; msg.textContent = OPC.explain(e && e.code, e && e.msg); }
          });
        } }] });
    });
    A('act.store.pubs', function () {
      var domain = String(OPC.value('ss_domain') || '').trim();
      if (!domain) { OPC.toastWarn('先填 Shopify 店铺域名'); return; }
      OPC.apiGet('/api/shopify/publications?shop=' + encodeURIComponent(domain)).then(function (res) {
        var box = document.getElementById('ss_channels'); if (!box) return;
        var rows = (res && res.publications) || [];
        box.innerHTML = rows.map(function (x) {
          return '<button type="button" class="btn ghost sm" data-act="act.store.choose_pub" data-arg="' + OPC.esc(x.id) + '">' + OPC.esc(x.title) + '</button>';
        }).join(' ') || '未读取到可发布渠道';
      }).catch(function (e) { OPC.toastErr(OPC.explain(e && e.code, e && e.msg)); });
    });
    A('act.store.choose_pub', function (id) {
      var el = document.getElementById('ss_pub'); if (el) el.value = id;
    });
    A('act.store.webhook', function () {
      var domain = String(OPC.value('ss_domain') || '').trim();
      var box = document.getElementById('ss_wh');
      if (!domain) { OPC.toastWarn('先填 Shopify 店铺域名'); return; }
      if (location.protocol !== 'https:') {
        if (box) { box.className = 'alert warn'; box.textContent = '实时同步需要公网可访问的加密地址；本地预览不能注册。'; }
        return;
      }
      OPC.apiPost('/api/shopify/webhook/register', { shopDomain: domain }).then(function (res) {
        if (!box) return;
        if (!res || !res.ok) { box.className = 'alert warn'; box.textContent = '部分订阅没有注册成功：' + ((res && res.failed) || '') + ' 条，请检查权限后重试。'; return; }
        box.className = 'alert ok'; box.textContent = '已启用订单/商品实时同步。';
      }).catch(function (e) {
        if (box) { box.className = 'alert danger'; box.textContent = OPC.explain(e && e.code, e && e.msg); }
      });
    });
    A('act.store.status', function (arg) {
      var p = String(arg || '').split('|');
      OPC.guard(OPC.apiPost('/api/stores/update', { id: p[0], status: p[1] })).then(function (res) {
        if (!res) return;
        OPC.toastOk('店铺状态已改为：' + (res.store.statusLabel || res.store.status));
        loadStores();
      });
    });
    A('act.store.remove', function (arg) {
      OPC.confirmDialog({
        title: '删除店铺',
        message: '只有没挂商品、没挂订单的店才能删。还挂着的店请先迁移或删除商品/订单，系统不会替你擅自改归属。',
        okText: '确认删除'
      }).then(function (yes) {
        if (!yes) return;
        OPC.guard(OPC.apiPost('/api/stores/remove', { id: arg })).then(function (res) {
          if (!res || !res.ok) return;
          OPC.toastOk('店铺已删除');
          loadStores();
        });
      });
    });
    A('act.listing.remove', function (arg) {
      OPC.confirmDialog({ title: '删除商品', message: '真的要删掉这个商品吗？删了就找不回来了。', okText: '确认删除', danger: true })
        .then(function (yes) {
          if (!yes) return;
          OPC.guard(OPC.apiPost('/api/listing/remove', { id: arg })).then(function (res) {
            if (!res) return;
            OPC.toastOk('已删除');
            loadListings();
          });
        });
    });
    A('act.listing.publish', function (arg) {
      var item = (S.listings.rows || []).find(function (x) { return x.id === arg; });
      if (item && item.platform === 'Shopify') {
        var dest = (S.stores.rows || []).find(function (x) { return x.id === item.storeId; });
        if (!dest || !(dest.shopifyDomain || dest.shopUrl)) return OPC.toastWarn('请先在「我的店铺」核对该商品的 Shopify 店铺和发布设置。');
        var isLive = dest.shopifyAutoPublish === true;
        OPC.openModal({ title: isLive ? '确认提交并公开商品' : '提交 Shopify 草稿', wide: true,
          body: '<p class="hint">只提交已通过审核的商品资料。修改货号、图片、变体、库存、搜索信息和规格后，需要重新签收。</p>' +
            '<dl><dt>商品</dt><dd>' + OPC.esc(item.title) + '</dd><dt>店铺</dt><dd>' + OPC.esc(dest.shopifyDomain || dest.shopUrl) +
            '</dd><dt>变体 / 图片</dt><dd>' + ((item.shopifyVariants || []).length || 1) + ' / ' + (item.shopifyImages || []).length +
            '</dd><dt>提交方式</dt><dd>' + (isLive ? '核对通过后向买家公开 · ' + OPC.esc(dest.shopifyPublicationId || '未绑定渠道') : '仅创建或更新草稿，不向买家公开') + '</dd></dl>' +
            '<label><input type="checkbox" id="sh_optimize"> 先优化文案并写回商品（内容变化后须重新签收）</label>',
          actions: [{ label: '取消', kind: 'ghost' }, { label: isLive ? '确认发布' : '确认提交草稿', kind: 'primary', onClick: function (h) {
            var optEl = document.getElementById('sh_optimize');
            var payload = { listingId: arg, shopDomain: dest.shopifyDomain || dest.shopUrl, optimize: !!(optEl && optEl.checked) };
            OPC.apiPost('/api/shopify/queue', payload).then(function (res) {
              if (!res || !res.ok) return;
              h.close(); OPC.toastOk(res.optimized ? '内容已优化并通过门禁，已提交上传任务' : (res.reused ? '沿用上次优化结果，已提交上传任务' : '已提交 Shopify 刊登任务；系统会自动检查凭证并上传')); loadListings();
            }).catch(function (e) {
              var d = (e && e.data) || {};
              if (e && e.code === 'APPROVAL_REQUIRED') {
                h.close();
                OPC.openModal({ title: d.optimized ? '内容已优化，需要重新双签' : '还不能上传', wide: true,
                  body: '<div class="alert info"><div>' + OPC.esc(e.msg || d.msg || '商品尚未完成双签') + '</div></div>' +
                    (d.seo ? '<div style="margin-top:8px">商品文案门禁：<b>' + d.seo.score + '</b> 分（门槛 ' + d.seo.threshold + '）</div>' : '') +
                    (d.ai ? '<div class="hint" style="margin-top:6px">' + (d.ai.aiVerified ? ('AI 模型：' + OPC.esc(d.ai.model || d.ai.provider)) : '本次使用规则模板，不是大模型') + '</div>' : '') +
                    '<div class="hint" style="margin-top:8px">请回到商品签收流程，完成审稿人 + 负责人双签，再重新提交上传。</div>',
                  actions: [{ label: '知道了', kind: 'primary' }] });
                loadListings();
                return;
              }
              if (e && e.code === 'SEO_BELOW_THRESHOLD') {
                h.close();
                var items = ((d.seo && d.seo.items) || []).filter(function (i) { return !i.pass; }).map(function (i) { return '<li>' + OPC.esc(i.title || i.id) + '</li>'; }).join('');
                OPC.openModal({ title: '文案还没过搜索优化门禁', wide: true,
                  body: '<div class="alert warn"><div>商品文案门禁只有 <b>' + ((d.seo && d.seo.score) || 0) + '</b> 分，低于门槛 ' + ((d.seo && d.seo.threshold) || 70) + '，没有提交上传。</div></div>' +
                    (items ? '<div class="hint" style="margin-top:8px">还没通过的项：</div><ul style="font-size:12.5px;line-height:1.8">' + items + '</ul>' : '') +
                    '<div class="hint" style="margin-top:8px">标题要 10–60 字，描述要 50–160 字；补齐后再提交，或勾选“上传前先优化文案”。</div>',
                  actions: [{ label: '知道了', kind: 'primary' }] });
                return;
              }
              OPC.toastErr(OPC.explain(e && e.code, e && e.msg));
            });
          } }] });
        return;
      }
      OPC.guard(OPC.apiPostCtx('/api/listing/publish', { id: arg }, '商品上架')).then(function (res) {
        if (!res) return;
        if (res.code === 'GOVERNANCE_BLOCKED' || res.code === 'BLOCKED') {
          OPC.openModal({
            title: '现在还不能上架', wide: true,
            body: '<div class="alert danger"><div>' + OPC.esc(OPC.explain(res.code, res.msg)) + '</div></div>' +
              '<div class="hint">下面这几项还没过关，改好就能上架：</div><ul style="font-size:12.5px;line-height:1.8">' +
              ((res.meta && res.meta.seo && res.meta.seo.items) || []).filter(function (i) { return !i.pass; })
                .map(function (i) { return '<li>' + OPC.esc(i.title || i.id) + '</li>'; }).join('') +
              '</ul>'
          });
          return;
        }
        OPC.toastOk('已上架');
        loadListings();
      });
    });
    A('act.shopify.publications', function () {
      var domain = String(OPC.value('sh_domain') || '').trim();
      if (!domain) { OPC.toastWarn('先填写店铺域名'); return; }
      OPC.guard(OPC.apiGet('/api/shopify/publications?shop=' + encodeURIComponent(domain))).then(function (res) {
        if (!res) return;
        var box = document.getElementById('sh_channels');
        if (!box) return;
        var rows = res.publications || [];
        box.innerHTML = rows.map(function (x) { return '<button type="button" class="btn ghost sm" data-act="act.shopify.choose_publication" data-arg="' + OPC.esc(x.id) + '">' + OPC.esc(x.title) + '</button>'; }).join(' ') || '未读取到可发布渠道';
      });
    });
    A('act.shopify.choose_publication', function (id) {
      var el = document.getElementById('sh_publication'); if (el) el.value = id;
    });
    A('act.shopify.pause', function (id) {
      OPC.apiPost('/api/shopify/jobs/pause', { id: id }).then(function (r) {
        if (!r || !r.ok) return;
        OPC.toastOk('任务已暂停'); loadListings();
      }).catch(function (e) { OPC.toastErr(OPC.explain(e && e.code, e && e.msg)); });
    });
    A('act.shopify.resume', function (id) {
      OPC.apiPost('/api/shopify/jobs/resume', { id: id }).then(function (r) {
        if (!r || !r.ok) return;
        OPC.toastOk('任务已恢复'); loadListings();
      }).catch(function (e) { OPC.toastErr(OPC.explain(e && e.code, e && e.msg)); });
    });
    A('act.shopify.retry', function (id) {
      OPC.apiPost('/api/shopify/jobs/retry', { id: id }).then(function (r) {
        if (!r || !r.ok) return;
        OPC.toastOk('任务已重新排队'); loadListings();
      }).catch(function (e) { OPC.toastErr(OPC.explain(e && e.code, e && e.msg)); });
    });
    A('act.shopify.drift', function () {
      OPC.apiPost('/api/shopify/jobs/check-drift', {}).then(function (r) {
        if (!r || !r.ok) return;
        var changed = (r.items || []).filter(function (x) { return x.drift; });
        if (!r.checked) OPC.toastWarn('暂无可核对的已发布商品。');
        else if (!changed.length) OPC.toastOk('已核对 ' + r.checked + ' 件，未发现标题、短名、规格价格或上架状态变化。');
        else OPC.toastWarn('发现 ' + changed.length + ' 个远端变化，已在任务列表标出');
        loadListings();
      }).catch(function (e) { OPC.toastErr(OPC.explain(e && e.code, e && e.msg)); });
    });

    A('act.delivery.reload', loadDelivery);
    A('act.delivery.create', function () {
      var body = {
        clientName: OPC.value('dlv_client'), market: OPC.value('dlv_market'),
        category: OPC.value('dlv_category'), shopDomain: OPC.value('dlv_shop'), themePackage: OPC.value('dlv_theme_package'),
        designService: OPC.value('dlv_design_service'),
        supportEmail: OPC.value('dlv_email'), returnDays: OPC.value('dlv_days'),
        notes: OPC.value('dlv_notes')
      };
      if (!body.clientName) { OPC.toastWarn('先填客户名称'); return; }
      OPC.guard(OPC.apiPost('/api/shopify/delivery', body)).then(function (r) {
        if (!r || !r.ok) return;
        S.delivery.selected = r.project.id;
        OPC.toastOk('交付项目已创建');
        loadDelivery();
      });
    });
    A('act.delivery.open', function (id) {
      S.delivery.selected = id || '';
      dlvRender();
    });
    A('act.delivery.revoke', function (id) {
      if (!id) return;
      OPC.confirmDialog({ title: '撤销真实店铺授权', html: '撤销后，读取检查、页面、导航和主题写入会立即锁定。', okText: '确认撤销', danger: true }).then(function (ok) {
        if (!ok) return;
        OPC.guard(OPC.apiPost('/api/shopify/delivery/' + encodeURIComponent(id) + '/revoke-real-store', { reason: '负责人手动撤销' })).then(function (r) {
          if (!r || !r.ok) return;
          OPC.toastOk('真实店铺授权已撤销');
          loadDelivery();
        });
      });
    });
    A('act.delivery.check', function (id) {
      if (!dlvRealStoreAllowed(id)) return;
      OPC.toastOk('开始检查，读取真实店铺状态…');
      OPC.guard(OPC.apiPost('/api/shopify/delivery/' + encodeURIComponent(id) + '/check', {})).then(function (r) {
        if (!r || !r.ok) return;
        S.delivery.selected = id;
        OPC.toastOk('检查完成：' + (r.project && r.project.status === 'ready' ? '可交付' : (r.project && r.project.status === 'blocked' ? '有阻断项' : '还有待处理项')));
        loadDelivery();
      });
    });
    A('act.delivery.authorize', function (id) {
      if (!id) return;
      if ((OPC.session.user() || {}).role !== 'superadmin') { OPC.toastWarn('只有平台负责人可以授权真实店铺验收'); return; }
      var gateRow = function (g) {
        return '<div class="field"><label>G' + g + ' 证据防伪核对码（64 位）</label><input id="dlv_gate_' + g + '" placeholder="' + g + ' 验收证据的 64 位防伪核对码"></div>';
      };
      OPC.openModal({
        title: '授权真实店铺验收（仅平台负责人）',
        body: '<div class="alert warn"><div>只有在 G1–G4 验收全部通过、报告哈希已固定时才可授权；授权只用于本地验收，不等于允许发布页面或 MAIN 主题。</div></div>' +
          '<div class="form-grid c2">' +
          '<div class="field span2"><label>验收报告防伪核对码（64 位）</label><input id="dlv_auth_report" placeholder="64 位防伪核对码"></div>' +
          gateRow(1) + gateRow(2) + gateRow(3) + gateRow(4) +
          '<div class="field"><label>有效期（小时，1–168）</label><input id="dlv_auth_hours" type="number" value="24" min="1" max="168"></div>' +
          '</div><label class="check" style="margin-top:10px"><input id="dlv_auth_confirm" type="checkbox"> 我已核对 G1–G4 证据，确认授权本次真实店铺验收</label>',
        actions: [
          { label: '取消', kind: 'ghost' },
          { label: '确认授权', kind: 'primary', onClick: function (h) {
            var hash = OPC.value('dlv_auth_report');
            var gates = {};
            var bad = '';
            for (var g = 1; g <= 4; g++) {
              var sha = OPC.value('dlv_gate_' + g);
              if (!/^[a-f0-9]{64}$/i.test(sha)) { bad = 'G' + g + ' 证据核对码必须是 64 位防伪码'; break; }
              gates['G' + g] = { passed: true, sha256: sha, checkedAt: new Date().toISOString() };
            }
            if (!bad && !/^[a-f0-9]{64}$/i.test(hash)) bad = '验收报告核对码必须是 64 位防伪码';
            if (!bad && !document.getElementById('dlv_auth_confirm').checked) bad = '请勾选确认已核对证据';
            if (bad) { OPC.toastWarn(bad); return; }
            h.close();
            OPC.guard(OPC.apiPost('/api/shopify/delivery/' + encodeURIComponent(id) + '/authorize-real-store', {
              gates: gates, reportHash: hash, confirmation: 'I_APPROVE_REAL_STORE_VALIDATION',
              expiresInHours: Number(OPC.value('dlv_auth_hours') || 24)
            })).then(function (r) {
              if (!r || !r.ok) return;
              OPC.toastOk('真实店铺验收授权已生效');
              S.delivery.selected = id;
              loadDelivery();
            });
          } }
        ]
      });
    });
    A('act.delivery.claim', function (id) {
      if (!id) return;
      OPC.guard(OPC.apiPost('/api/shopify/delivery/' + encodeURIComponent(id) + '/claim', {})).then(function (r) {
        if (!r || !r.ok) return;
        OPC.toastOk('已认领，项目进入你的交付列表');
        S.delivery.selected = id;
        loadDelivery();
      });
    });
    A('act.delivery.mark', function (arg) {
      var seg = String(arg || '').split('|');
      var id = seg[0], key = seg[1];
      if (!id || !key) return;
      var rec = (S.delivery.list || []).filter(function (r) { return r.id === id; })[0];
      var item = rec && (rec.checklist || []).filter(function (c) { return c.key === key; })[0];
      var done = !(item && item.status === 'pass');
      OPC.guard(OPC.apiPost('/api/shopify/delivery/' + encodeURIComponent(id) + '/manual', { key: key, done: done })).then(function (r) {
        if (!r || !r.ok) return;
        OPC.toastOk(done ? '已确认完成' : '已撤销确认');
        S.delivery.selected = id;
        loadDelivery();
      });
    });
    A('act.delivery.pages', function (id) {
      if (!dlvRealStoreAllowed(id)) return;
      OPC.confirmDialog({
        title: '生成/更新 6 个英文页面',
        html: '将在 Shopify 创建或更新 About / FAQ / Shipping / Returns / Privacy / Terms，<b>默认保存为草稿，不会自动发布</b>。需要 write_content 权限；缺权限会明确报错，不会假装成功。',
        okText: '开始生成'
      }).then(function (ok) {
        if (!ok) return;
        OPC.guard(OPC.apiPost('/api/shopify/delivery/' + encodeURIComponent(id) + '/pages', { publish: false })).then(function (r) {
          if (!r) return;
          S.delivery.selected = id;
          if (r.ok) OPC.toastOk('6 个页面已写入 Shopify（草稿），搜索与结构化数据已回读');
          else OPC.toastWarn('部分页面未写入：' + ((r.msg || r.code) || '看清单结果'));
          loadDelivery();
        });
      });
    });

    A('act.delivery.nav', function (id) {
      if (!dlvRealStoreAllowed(id)) return;
      OPC.confirmDialog({
        title: '更新线上导航菜单',
        html: '会把主菜单改为 Home / Shop / About / FAQ（有 Contact 页时再加 Contact），并在 Shop 与 About 下写入子菜单。<b>这会覆盖当前主菜单</b>，需要 write_online_store_navigation 权限；3C 主题 Header 会读取该菜单并显示下拉子菜单。',
        okText: '确认更新',
        danger: true
      }).then(function (ok) {
        if (!ok) return;
        OPC.guard(OPC.apiPost('/api/shopify/delivery/' + encodeURIComponent(id) + '/navigation', { replace: true })).then(function (r) {
          if (!r) return;
          S.delivery.selected = id;
          if (r.ok) OPC.toastOk('导航菜单已更新');
          else OPC.toastWarn('菜单未更新：' + ((r.msg || r.code) || '看权限'));
          loadDelivery();
        });
      });
    });

    A('act.delivery.theme', function (id) {
      if (!dlvRealStoreAllowed(id)) return;
      OPC.confirmDialog({
        title: '安装内容区块到线上主题',
        html: '会向当前已发布主题写入一个「问答内容区块」，不会改现有模板。写入后仍需到「在线商店 → 模板 → 自定义」把区块加到页面。需要主题写入权限。',
        okText: '写入主题'
      }).then(function (ok) {
        if (!ok) return;
        OPC.guard(OPC.apiPost('/api/shopify/delivery/' + encodeURIComponent(id) + '/theme', {})).then(function (r) {
          if (!r) return;
          S.delivery.selected = id;
          if (r.ok) OPC.toastOk('区块已写入主题，请到模板编辑器添加');
          else OPC.toastWarn('主题未写入：' + ((r.msg || r.code) || '看权限'));
          loadDelivery();
        });
      });
    });

    A('act.delivery.themePackage', function (id) {
      if (!dlvRealStoreAllowed(id)) return;
      OPC.confirmDialog({
        title: '安装完整主题包',
        html: '会复制当前已发布主题为未发布副本，再写入完整的 layout / templates / sections / snippets / assets / config / locales（约 60 个文件）。<b>不会发布，也不会覆盖线上主题。</b>需要 write_themes 权限。',
        okText: '复制并写入'
      }).then(function (ok) {
        if (!ok) return;
        OPC.guard(OPC.apiPost('/api/shopify/delivery/' + encodeURIComponent(id) + '/theme-package', {})).then(function (r) {
          if (!r) return;
          S.delivery.selected = id;
          if (r.ok) OPC.toastOk('主题包已写入未发布副本，请先预览手机和商品页');
          else OPC.toastWarn('主题包未完成：' + ((r.msg || r.code) || '看权限'));
          loadDelivery();
        });
      });
    });

    A('act.delivery.seoPack', function (id) {
      if (!id) return;
      OPC.guard(OPC.apiPost('/api/shopify/delivery/' + encodeURIComponent(id) + '/seo-pack', {})).then(function (r) {
        if (!r) return;
        S.delivery.selected = id;
        if (r.ok) OPC.toastOk('搜索与 AI 资料包已生成：' + ((r.pack && r.pack.pageCount) || 0) + ' 页');
        else OPC.toastWarn('搜索资料包未生成：' + ((r.msg || r.code) || '看域名'));
        loadDelivery();
      });
    });

    A('act.delivery.seoAudit', function (id) {
      if (!id) return;
      OPC.guard(OPC.apiPost('/api/shopify/delivery/' + encodeURIComponent(id) + '/seo-audit', {})).then(function (r) {
        if (!r) return;
        S.delivery.selected = id;
        if (r.ok) OPC.toastOk('已抓取真实店铺并生成体检报告：' + ((r.report && r.report.auditedPages) || 0) + ' 页');
        else OPC.toastWarn('体检未完成：' + ((r.msg || r.code) || '请先完成主域名检查与真实店铺授权'));
        loadDelivery();
      });
    });

    A('act.delivery.structuredData', function (id) {
      if (!dlvRealStoreAllowed(id)) return;
      OPC.confirmDialog({
        title: '写入结构化数据片段',
        html: '会向当前未发布主题副本写入商品、组织信息与页面结构化数据片段，并在主题头部挂载；<b>不会覆盖线上 MAIN 主题，也不会自动发布。</b>需要主题读写权限。',
        okText: '写入并回读'
      }).then(function (ok) {
        if (!ok) return;
        OPC.guard(OPC.apiPost('/api/shopify/delivery/' + encodeURIComponent(id) + '/structured-data', {})).then(function (r) {
          if (!r) return;
          S.delivery.selected = id;
          if (r.ok) OPC.toastOk('结构化数据片段已写入未发布主题副本并回读确认');
          else OPC.toastWarn('结构化数据未写入：' + ((r.msg || r.code) || '看主题权限'));
          loadDelivery();
        });
      });
    });

    /* 交付包 */
    A('act.handoff.reload', loadHandoffPacks);
    A('act.handoff.build', function () {
      var id = OPC.value('ho_listing');
      if (!id) { OPC.toastWarn('请先选一个商品'); return; }
      var body = { listingId: id };
      var order = OPC.value('ho_order');
      if (order) body.orderNo = order;
      var route = OPC.value('ho_route');
      if (route) {
        var seg = route.split('|');
        if (seg[0] && seg[1]) { body.carrier = seg[0]; body.service = seg[1]; }
      }
      OPC.guard(OPC.apiPost('/api/handoff/export', body)).then(function (res) {
        if (!res || !res.pack) return;
        HO.pack = res.pack;
        renderHandoffResult(res.pack);
        OPC.toastOk('包打好了：' + res.pack.id + '（' + (res.pack.files || []).length + ' 份文件）');
        loadHandoffPacks();
      });
    });
    A('act.handoff.open', function (arg) {
      if (!arg) return;
      OPC.guard(OPC.apiGet('/api/handoff/pack?id=' + encodeURIComponent(arg))).then(function (res) {
        if (!res || !res.pack) return;
        HO.pack = res.pack;
        renderHandoffResult(res.pack);
        if (res.integrity && res.integrity.ok === false) {
          OPC.toastErr('这个包被人动过，内容已经对不上，不能拿出去用');
        }
      });
    });
    A('act.handoff.download', function (arg) {
      if (!arg) return;
      if (!HO.pack) { OPC.toastWarn('请先打开一个包'); return; }
      if (arg === '__all__') {
        hoDownload(HO.pack.id + '.json', JSON.stringify(HO.pack, null, 2), 'application/json');
        return;
      }
      var f = hoPick(arg);
      if (!f) { OPC.toastWarn('这个包里没有这份文件'); return; }
      hoDownload(f.name, f.content, f.mime);
    });

    /* 收款 */
    A('act.settlement.reload', function () { loadSettlements(); loadPingPongInstore(); loadPingPongReconciliation(); loadPingPongAccount(); });
    A('act.settlement.add', function () {
      function numOrUndef(id) { var v = OPC.value(id); return v === '' ? undefined : Number(v); }
      var gross = numOrUndef('se_gross');
      var fx = numOrUndef('se_fx');
      if (gross === undefined || !Number.isFinite(gross) || fx === undefined || !Number.isFinite(fx) || fx <= 0) {
        OPC.toastWarn('请填写卖了多少（外币）和换人民币的汇率，且都要是数字');
        return;
      }
      var body = {
        storeId: OPC.value('se_store') || '',
        platform: OPC.value('se_plat'), currency: OPC.value('se_cur') || 'USD', date: OPC.value('se_date'),
        grossAmount: gross, platformFee: numOrUndef('se_pf'), paymentProvider: OPC.value('se_prov'),
        providerFee: numOrUndef('se_prf'), fxRate: fx, fxFee: numOrUndef('se_fxf'),
        domesticAccount: OPC.value('se_acct'), note: OPC.value('se_note')
      };
      OPC.guard(OPC.apiPost('/api/settlement/add', body)).then(function (res) {
        if (!res) return;
        OPC.toastOk('记好了：' + res.settlement.id + '，到手 ¥' + res.settlement.cnyNet);
        loadSettlements();
      });
    });
    A('act.settlement.recon', function () {
      var exp = OPC.value('se_exp');
      if (!exp) { OPC.toastWarn('请先填「按理应该收到多少」'); return; }
      OPC.guard(OPC.apiPost('/api/settlement/reconcile', { expectedForeign: exp })).then(function (res) {
        var box = document.getElementById('se_recon');
        if (!box || !res) return;
        box.classList.remove('hidden');
        if (res.code === 'VARIANCE') {
          box.innerHTML = '<div class="alert warn"><span class="ico">⚠</span><div>对不上：实际记了 ' + OPC.esc(res.actualNetForeign) +
            '，你以为应该有 ' + OPC.esc(res.expectedForeign) + '，差了 ' + OPC.esc(res.variance) + '（共 ' + res.count + ' 笔）</div></div>';
          return;
        }
        box.innerHTML = '<div class="alert ok"><span class="ico">✓</span><div>对得上：实际记了 ' + OPC.esc(res.actualNetForeign) +
          '，跟预期一致（共 ' + res.count + ' 笔）</div></div>';
      });
    });

    /* PingPong 终端收款（云 MIS） */
    A('act.ppi.reload', loadPingPongInstore);
    A('act.ppi.config', function () {
      var c = instoreCreds || {};
      var signModern = 'SHA256', signLegacy = 'MD5';
      var curSign = (c.signType || signModern) === signLegacy ? signLegacy : signModern;
      OPC.openModal({
        title: '配置 PingPong 终端收单凭证',
        body: '<div class="hint" style="margin-bottom:10px">填写你与 PingPong 签约终端收单后获得的 accId、clientId 和签名密钥 secretKey；密钥只加密保存在本系统，不会显示或回传到页面。</div>' +
          '<div class="form-grid c2">' +
          field('环境', '<select id="ppi_c_env">' + [['sandbox', '沙箱 sandbox'], ['prod-fra', '生产 FRA'], ['prod-sg', '生产 SG'], ['prod-us', '生产 US']].map(function (x) { return '<option value="' + x[0] + '"' + ((c.environment || 'sandbox') === x[0] ? ' selected' : '') + '>' + x[1] + '</option>'; }).join('') + '</select>') +
          field('店铺编号 accId', '<input id="ppi_c_acc" value="' + OPC.esc(c.accId || '') + '" placeholder="PingPong 商户店铺编号">') +
          field('商户号 clientId', '<input id="ppi_c_client" value="' + OPC.esc(c.clientId || '') + '" placeholder="PingPong 商户号">') +
          field('签名密钥 secretKey', '<input id="ppi_c_secret" type="password" autocomplete="new-password" placeholder="' + (c.configured ? '留空表示保持原密钥' : '只加密保存，不回显') + '">') +
          field('签名方式', '<select id="ppi_c_sign"><option value="' + signModern + '"' + (curSign === signModern ? ' selected' : '') + '>官方推荐（默认）</option><option value="' + signLegacy + '"' + (curSign === signLegacy ? ' selected' : '') + '>兼容旧版</option></select>', '不确定时保持默认；只有 PingPong 要求旧版方式时才切换') +
          field('默认设备序列号', '<input id="ppi_c_dsn" value="' + OPC.esc(c.defaultDeviceSn || '') + '">') +
          field('默认设备型号', '<input id="ppi_c_dmodel" value="' + OPC.esc(c.defaultDeviceModel || '') + '">') +
          field('默认收银机编号', '<input id="ppi_c_cashier" value="' + OPC.esc(c.defaultCashierDeviceId || '') + '">') +
          field('默认用户 IPv4', '<input id="ppi_c_ip" value="' + OPC.esc(c.defaultShopperIp || '') + '">') +
          field('默认交易国家', '<input id="ppi_c_country" value="' + OPC.esc(c.defaultTradeCountry || '') + '" placeholder="例如 MY">') +
          '</div><div id="ppi_c_err" class="alert" style="display:none;margin-top:10px"></div>',
        actions: [
          { label: '取消', kind: 'ghost' },
          { label: '保存终端凭证', kind: 'primary', onClick: function (h) {
            var body = {
              environment: OPC.value('ppi_c_env'), accId: OPC.value('ppi_c_acc'), clientId: OPC.value('ppi_c_client'),
              secretKey: OPC.value('ppi_c_secret'), signType: OPC.value('ppi_c_sign'),
              defaultDeviceSn: OPC.value('ppi_c_dsn'), defaultDeviceModel: OPC.value('ppi_c_dmodel'),
              defaultCashierDeviceId: OPC.value('ppi_c_cashier'), defaultShopperIp: OPC.value('ppi_c_ip'),
              defaultTradeCountry: OPC.value('ppi_c_country')
            };
            OPC.apiPostCtx('/api/settlement/pingpong/instore/credentials', body, '保存 PingPong 终端收单凭证').then(function (res) {
              if (!res || !res.ok) return;
              h.close(); OPC.toastOk('终端凭证已加密保存'); loadPingPongInstore();
            }).catch(function (e) {
              var box = document.getElementById('ppi_c_err');
              if (box) { box.style.display = 'block'; box.className = 'alert danger'; box.textContent = OPC.explain(e && e.code, e && e.msg); }
            });
          } }
        ]
      });
    });
    A('act.ppi.pay', function () {
      var out = document.getElementById('ppi_result');
      var body = {
        amount: OPC.value('ppi_amount').trim(), currency: OPC.value('ppi_currency').trim().toUpperCase(),
        paymentMethod: OPC.value('ppi_method'), tradeCountry: OPC.value('ppi_country').trim().toUpperCase(),
        deviceSn: OPC.value('ppi_device_sn').trim(), deviceModel: OPC.value('ppi_device_model').trim(),
        cashierDeviceId: OPC.value('ppi_cashier_id').trim(), shopperIp: OPC.value('ppi_ip').trim(),
        remark: OPC.value('ppi_remark').trim()
      };
      OPC.apiPostCtx('/api/settlement/pingpong/instore/pay', body, 'PingPong 终端收款').then(function (res) {
        if (!res || !res.ok) return;
        var o = res.order || {};
        if (out) {
          out.classList.remove('hidden');
          var qr = '';
          if (/^https?:\/\//i.test(o.qrUrl || '')) qr = '<div>二维码地址：<a href="' + OPC.esc(o.qrUrl) + '" target="_blank" rel="noopener noreferrer">打开二维码页面</a></div>';
          else if (o.qrUrl) qr = '<div>二维码地址：<span class="mono">' + OPC.esc(o.qrUrl) + '</span></div>';
          out.innerHTML = '<div class="alert ok" style="margin:0"><span class="ico">✓</span><div><b>终端收款请求已受理</b>　终端订单号：' +
            OPC.esc(o.merchantTransactionId || '') + '；交易流水：' + OPC.esc(o.transactionId || '') +
            '；当前状态：' + OPC.esc(instoreStatusText(o.status)) + '（需查询/通知确认最终结果）' + qr + '</div></div>';
        }
        OPC.toastOk('终端收款请求已受理，请通过查询确认最终结果');
        loadPingPongInstore();
      }).catch(function (e) {
        var msg = OPC.explain(e && e.code, e && e.msg);
        if (out) { out.classList.remove('hidden'); out.innerHTML = '<div class="alert warn" style="margin:0">' + OPC.esc(msg) + '</div>'; }
        OPC.toastErr(msg);
      });
    });
    A('act.ppi.query', function (mid) {
      OPC.apiPost('/api/settlement/pingpong/instore/query', { merchantTransactionId: mid }).then(function (res) {
        if (!res || !res.ok) return;
        OPC.toastOk('已查询：' + instoreStatusText(res.order && res.order.status));
        loadPingPongInstore();
      }).catch(function (e) { OPC.toastErr(OPC.explain(e && e.code, e && e.msg)); });
    });
    A('act.ppi.refund', function (mid) {
      var o = (lastInstoreOrders || []).filter(function (x) { return x.merchantTransactionId === mid; })[0];
      if (!o) return;
      OPC.openModal({
        title: '申请终端退款 ' + mid,
        body: '<div class="hint" style="margin-bottom:10px">原交易金额：' + OPC.esc(o.amount + ' ' + o.currency) + '；退款会按官方签名规则提交并记录状态。</div>' +
          '<div class="form-grid c2">' +
          field('退款金额', '<input id="ppi_r_amount" value="' + OPC.esc(o.amount) + '">') +
          field('币种', '<input id="ppi_r_cur" value="' + OPC.esc(o.currency) + '" readonly>') +
          field('商户退款流水号（可留空自动生成）', '<input id="ppi_r_id" placeholder="留空自动生成">') +
          field('收银机编号', '<input id="ppi_r_cashier" value="' + OPC.esc(o.cashierDeviceId || '') + '">') +
          field('设备序列号', '<input id="ppi_r_dsn" value="' + OPC.esc(o.deviceSn || '') + '">') +
          field('设备型号', '<input id="ppi_r_dmodel" value="' + OPC.esc(o.deviceModel || '') + '">') +
          '</div><div id="ppi_r_err" class="alert" style="display:none;margin-top:10px"></div>',
        actions: [
          { label: '取消', kind: 'ghost' },
          { label: '提交退款', kind: 'primary', onClick: function (h) {
            var body = {
              merchantTransactionId: mid, amount: OPC.value('ppi_r_amount').trim(), currency: OPC.value('ppi_r_cur').trim(),
              merchantRefundId: OPC.value('ppi_r_id').trim(), cashierDeviceId: OPC.value('ppi_r_cashier').trim(),
              deviceSn: OPC.value('ppi_r_dsn').trim(), deviceModel: OPC.value('ppi_r_dmodel').trim()
            };
            OPC.apiPostCtx('/api/settlement/pingpong/instore/refund', body, 'PingPong 终端退款').then(function (res) {
              if (!res || !res.ok) return;
              h.close(); OPC.toastOk('退款请求已提交：' + instoreRefundStatusText(res.refund && res.refund.status)); loadPingPongInstore();
            }).catch(function (e) {
              var box = document.getElementById('ppi_r_err');
              if (box) { box.style.display = 'block'; box.className = 'alert danger'; box.textContent = OPC.explain(e && e.code, e && e.msg); }
            });
          } }
        ]
      });
    });
    A('act.ppi.cancel', function (mid) {
      OPC.openModal({
        title: '取消终端交易 ' + mid,
        body: '<div class="hint">将向 PingPong 提交订单取消请求；如果订单已支付完成，官方会返回 CANCEL_FAIL_PAID，系统会如实记录。</div>',
        actions: [
          { label: '不取消', kind: 'ghost' },
          { label: '确认取消', kind: 'danger', onClick: function (h) {
            OPC.apiPostCtx('/api/settlement/pingpong/instore/cancel', { merchantTransactionId: mid }, 'PingPong 终端取消').then(function (res) {
              if (!res || !res.ok) return;
              h.close(); OPC.toastOk('取消结果：' + (res.cancelStatus || '')); loadPingPongInstore();
            }).catch(function (e) { OPC.toastErr(OPC.explain(e && e.code, e && e.msg)); });
          } }
        ]
      });
    });
    A('act.ppi.refunds', function (mid) {
      var o = (lastInstoreOrders || []).filter(function (x) { return x.merchantTransactionId === mid; })[0];
      if (!o) return;
      var rows = (o.refunds || []).map(function (r) {
        return '<div class="card" style="margin-bottom:8px"><div class="body"><b>' + OPC.esc(r.merchantRefundId) + '</b>　' +
          OPC.esc(r.amount + ' ' + r.currency) + '　<span class="pill ' + (r.status === 'SUCCESS' ? 'ok' : (r.status === 'FAILED' ? 'no' : 'warn')) + '">' + OPC.esc(instoreRefundStatusText(r.status)) + '</span>' +
          '<div class="hint">官方退款流水：' + OPC.esc(r.transactionRefundId || '—') + '</div>' +
          (r.upstreamAmountMismatch || r.upstreamCurrencyMismatch ? '<div class="hint" style="color:#b45309">官方退款金额币种与本地不一致，请核对</div>' : '') +
          '<div class="row" style="margin-top:6px"><button type="button" class="btn ghost sm" data-act="act.ppi.rq" data-arg="' + OPC.esc(r.merchantRefundId) + '">查询退款状态</button></div></div></div>';
      }).join('');
      OPC.openModal({ title: '退款记录 ' + mid, wide: true, body: rows || '<div class="alert info">还没有退款记录。</div>' });
    });
    A('act.ppi.rq', function (rid) {
      OPC.apiPost('/api/settlement/pingpong/instore/refund-query', { merchantRefundId: rid }).then(function (res) {
        if (!res || !res.ok) return;
        OPC.toastOk('退款状态：' + instoreRefundStatusText(res.refund && res.refund.status));
        loadPingPongInstore();
      }).catch(function (e) { OPC.toastErr(OPC.explain(e && e.code, e && e.msg)); });
    });

    /* 批量导入回款 */
    A('act.pp.accountConfig', function () {
      OPC.openModal({
        title: '配置 PingPong 开放平台凭证',
        body: '<div class="hint" style="margin-bottom:10px">填写你自己的 PingPong 开放平台凭证；应用密钥只加密保存到门户收款账户金库，不回显、不进入日志。保存后系统会立即向 PingPong 官方验证并同步门户状态。</div>' +
          '<div class="form-grid c2">' +
          field('环境', '<select id="pp_a_env"><option value="production">生产（gateway.pingpongx.com）</option><option value="sandbox">沙箱（sandbox-gateway.pingpongx.com）</option><option value="test">测试（test-gateway.pingpongx.com）</option></select>') +
          field('开放平台应用编号 appId', '<input id="pp_a_appid" maxlength="120" placeholder="开放平台应用编号">') +
          field('开放平台应用密钥 appSecret', '<input id="pp_a_secret" type="password" autocomplete="new-password" maxlength="300" placeholder="只加密保存，不回显">') +
          field('PingPong 客户编号 clientId（可空）', '<input id="pp_a_client" maxlength="120" placeholder="可选">') +
          '</div><div id="pp_a_err" class="alert" style="display:none;margin-top:10px"></div>',
        actions: [
          { label: '取消', kind: 'ghost' },
          { label: '保存并验证', kind: 'primary', onClick: function (h) {
            var body = {
              environment: OPC.value('pp_a_env'), appId: OPC.value('pp_a_appid'),
              appSecret: OPC.value('pp_a_secret'), clientId: OPC.value('pp_a_client')
            };
            if (!body.appId || !body.appSecret) {
              var box0 = document.getElementById('pp_a_err');
              if (box0) { box0.style.display = 'block'; box0.className = 'alert danger'; box0.textContent = '请填写应用编号和应用密钥'; }
              return;
            }
            OPC.apiPostCtx('/api/settlement/pingpong/account', body, '保存 PingPong 开放平台凭证').then(function (res) {
              if (!res || !res.ok) return;
              h.close();
              OPC.toastOk('PingPong 开放平台凭证已保存并通过官方验证');
              loadPingPongAccount();
              var out = document.getElementById('pp_verify_out');
              if (out) {
                out.classList.remove('hidden');
                out.innerHTML = '<div class="alert ok" style="margin:0"><span class="ico">✓</span><div><b>PingPong 凭证已通过官方授权验证</b>　环境：' +
                  OPC.esc(res.environment || '—') + '；授权有效期约 ' + OPC.esc(String(res.expiresIn || '—')) + ' 秒。' + OPC.esc(res.note || '') + '</div></div>';
              }
            }).catch(function (e) {
              var box = document.getElementById('pp_a_err');
              if (box) { box.style.display = 'block'; box.className = 'alert danger'; box.textContent = OPC.explain(e && e.code, e && e.msg); }
            });
          } }
        ]
      });
    });
    A('act.pp.verify', function () {
      var out = document.getElementById('pp_verify_out');
      OPC.apiPost('/api/settlement/pingpong/verify', {}).then(function (res) {
        if (!res || !res.ok) return;
        if (out) {
          out.classList.remove('hidden');
          out.innerHTML = '<div class="alert ok" style="margin:0"><span class="ico">✓</span><div><b>PingPong 凭证已通过官方授权验证</b>　环境：' +
            OPC.esc(res.environment || '—') + '；授权有效期约 ' + OPC.esc(String(res.expiresIn || '—')) + ' 秒。' +
            OPC.esc(res.note || '') + '</div></div>';
        }
        OPC.toastOk('PingPong 凭证已通过官方授权验证');
        loadPingPongAccount();
      }).catch(function (e) {
        var msg = OPC.explain(e && e.code, e && e.msg);
        if (out) { out.classList.remove('hidden'); out.innerHTML = '<div class="alert warn" style="margin:0">' + OPC.esc(msg) + '</div>'; }
        OPC.toastErr(msg);
      });
    });
    A('act.pp.sftpSync', function () {
      OPC.openModal({
        title: '拉取 PingPong 官方 SFTP 对账单',
        body: '<div class="hint" style="margin-bottom:10px">仅当平台已完成 PingPong 官方 SFTP 开通并配置好账号与私钥时可用；系统按官方目录拉取 zip 对账单并解析，未配置或未找到文件时不会生成任何结算单。</div>' +
          '<div class="form-grid c2">' +
          field('开始日期', '<input id="pp_sf_from" type="date">') +
          field('结束日期', '<input id="pp_sf_to" type="date">') +
          field('账单周期', '<select id="pp_sf_cycle"><option value="daily">日账单</option><option value="weekly">周账单</option><option value="monthly">月账单</option></select>') +
          field('结汇汇率', '<input id="pp_sf_fx" placeholder="例如 7.2（生成结算单必填）">') +
          field('销售平台', '<select id="pp_sf_plat"><option value="Shopify">Shopify</option><option value="Etsy">Etsy</option><option value="Amazon">Amazon</option></select>') +
          '</div><div id="pp_sf_err" class="alert" style="display:none;margin-top:10px"></div>',
        actions: [
          { label: '取消', kind: 'ghost' },
          { label: '开始拉取并生成结算单', kind: 'primary', onClick: function (h) {
            var from = OPC.value('pp_sf_from'), to = OPC.value('pp_sf_to'), fxRaw = OPC.value('pp_sf_fx');
            var fx = Number(fxRaw);
            var err = document.getElementById('pp_sf_err');
            function fail(msg) { if (err) { err.style.display = 'block'; err.className = 'alert danger'; err.textContent = msg; } }
            if (!from || !to) { fail('请选择开始日期和结束日期'); return; }
            if (!fxRaw || !Number.isFinite(fx) || fx <= 0) { fail('请填写大于 0 的结汇汇率'); return; }
            OPC.apiPost('/api/settlement/pingpong/sync', {
              from: from, to: to, cycle: OPC.value('pp_sf_cycle'), fxRate: fx, platform: OPC.value('pp_sf_plat')
            }).then(function (res) {
              if (!res || !res.ok) return;
              h.close();
              OPC.toastOk(res.files && res.files.length ? ('已拉取并导入 ' + (res.imported || 0) + ' 笔结算单') : '所选日期没有找到官方对账单文件');
              var out = document.getElementById('pp_verify_out');
              if (out) {
                out.classList.remove('hidden');
                var warnings = (res.warnings || []).slice(0, 4).map(function (w) { return OPC.esc(w); }).join('；');
                out.innerHTML = '<div class="alert ' + (res.files && res.files.length ? 'ok' : 'info') + '" style="margin:0"><div><b>官方 SFTP 对账结果</b>　文件：' +
                  OPC.esc(String((res.files || []).length)) + ' 个；新导入结算单：' + OPC.esc(String(res.imported || 0)) + ' 笔；已导入跳过：' +
                  OPC.esc(String(res.skippedFiles || 0)) + ' 个。' + OPC.esc(res.note || '') +
                  (warnings ? '<div class="hint" style="margin-top:6px">提示：' + warnings + '</div>' : '') + '</div></div>';
              }
              loadSettlements();
            }).catch(function (e) {
              fail(OPC.explain(e && e.code, e && e.msg));
              loadPingPongReconciliation();
            });
          } }
        ]
      });
    });
    A('act.pp.template', function () {
      OPC.guard(OPC.apiGet('/api/settlement/pingpong/template')).then(function (r) {
        if (!r) return;
        var t = document.getElementById('pp_csv'); if (t) t.value = r.template;
        OPC.toastWarn('已填入示例内容：这只是给你看格式，不是真账单，直接导入会被拒绝');
      });
    });
    A('act.pp.preview', function () {
      var csv = OPC.value('pp_csv'), fxRaw = OPC.value('pp_fx');
      var fx = fxRaw === '' ? NaN : Number(fxRaw);
      if (!csv || !fxRaw) { OPC.toastWarn('请先粘贴对账单内容，并填上换人民币的汇率'); return; }
      if (!Number.isFinite(fx) || fx <= 0) { OPC.toastWarn('换人民币的汇率要填大于 0 的数字'); return; }
      OPC.guard(OPC.apiPostCtx('/api/settlement/pingpong/import', {
        csv: csv, fxRate: fx, platform: OPC.value('pp_plat'), dryRun: true
      }, '导入对账单（先预览）')).then(function (res) {
        var out = document.getElementById('pp_out');
        if (!out || !res) return;
        out.classList.remove('hidden');
        if (res.dryRun) {
          out.innerHTML = '<div class="alert info">检查完了：一共 ' + res.totalRows + ' 行，其中 ' + res.incomingCount + ' 笔是进账（这一步还没有写进系统）' +
            (res.exampleTemplate ? '<br><b>这是示例内容，不是你的真账单，别拿它对账。</b>' : '<br>这是按你粘贴的表格算的，系统没有跟收款商核对过。') + '</div>' +
            '<pre class="code">' + OPC.esc(prettyPreview(res.preview)) + '</pre>';
        } else out.innerHTML = '<div class="alert warn">' + OPC.esc(OPC.explain(res.code, res.msg)) + '</div>';
      });
    });
    A('act.pp.import', function () {
      var csv = OPC.value('pp_csv'), fxRaw = OPC.value('pp_fx');
      var fx = fxRaw === '' ? NaN : Number(fxRaw);
      if (!csv || !fxRaw) { OPC.toastWarn('请先粘贴对账单内容，并填上换人民币的汇率'); return; }
      if (!Number.isFinite(fx) || fx <= 0) { OPC.toastWarn('换人民币的汇率要填大于 0 的数字'); return; }
      OPC.guard(OPC.apiPostCtx('/api/settlement/pingpong/import', {
        csv: csv, fxRate: fx, platform: OPC.value('pp_plat')
      }, '导入对账单')).then(function (res) {
        if (!res) return;
        if (res.skipped) { OPC.toastWarn('这份对账单之前已经导入过了，没有重复记账'); return; }
        OPC.toastOk('已记入 ' + res.imported + ' 笔回款（你自己导入的，系统没跟收款商核对）' + (res.errors && res.errors.length ? ('；有 ' + res.errors.length + ' 行没能读出来') : ''));
        loadSettlements();
      });
    });

    /* 报关 */
    A('act.customs.reload', function () { loadCustoms(); loadCustomsAdapter(); loadCustomsGuide(); });
    A('act.customs.add', function () {
      var items = OPC.value('cu_items').split(/\n+/).filter(Boolean).map(function (ln) {
        var p = ln.split('|').map(function (s) { return s.trim(); });
        return {
          orderNo: p[0], sku: p[1], hsCode: p[2], nameCn: p[3], nameEn: p[4],
          qty: p[5], unit: p[6], weightKg: p[7], amountUsd: p[8], destCountry: p[9],
          model: p[10] || '', brand: p[11] || '', unitPrice: p[12] || '',
          grossWeightKg: p[13] || '', originCountry: p[14] || '',
          licenseNo: p[15] || '', trackingNo: p[16] || ''
        };
      });
      if (!items.length) { OPC.toastWarn('请先填这票里有什么'); return; }
      OPC.guard(OPC.apiPost('/api/customs/add', {
        declareType: OPC.value('cu_type'), carrier: OPC.value('cu_carrier'),
        trackingNos: OPC.value('cu_track').split(/[,，]/).map(function (s) { return s.trim(); }).filter(Boolean),
        domesticConsignor: OPC.value('cu_consignor'), domesticConsignorCode: OPC.value('cu_consignor_code'),
        overseasConsignee: OPC.value('cu_consignee'), overseasAddress: OPC.value('cu_overseas_addr'),
        ecommerceEnterprise: OPC.value('cu_ecom'), ecommercePlatform: OPC.value('cu_platform'),
        logisticsEnterprise: OPC.value('cu_logistics'),
        tradeCountry: OPC.value('cu_trade_country'), originCountry: OPC.value('cu_origin'),
        batchDestCountry: OPC.value('cu_dest'), transportMode: OPC.value('cu_transport'),
        tradeTerms: OPC.value('cu_terms'), currency: OPC.value('cu_currency'),
        grossWeightKg: OPC.value('cu_gross') === '' ? undefined : Number(OPC.value('cu_gross')),
        packageCount: OPC.value('cu_pkg_count') === '' ? undefined : Number(OPC.value('cu_pkg_count')),
        packageType: OPC.value('cu_pkg_type'), invoiceNo: OPC.value('cu_invoice'),
        contractNo: OPC.value('cu_contract'), destinationPort: OPC.value('cu_port'),
        licenseNo: OPC.value('cu_license'), marks: OPC.value('cu_marks'),
        customsCode: OPC.value('cu_customs_code'), portCode: OPC.value('cu_port_code'),
        podCode: OPC.value('cu_pod_code'), ebpCode: OPC.value('cu_ebp_code'), ebpName: OPC.value('cu_ebp_name'),
        logisticsCode: OPC.value('cu_logistics_code'), ebcCode: OPC.value('cu_ebc_code'),
        agentCode: OPC.value('cu_agent_code'), agentName: OPC.value('cu_agent_name'),
        ownerCode: OPC.value('cu_owner_code'), ownerName: OPC.value('cu_owner_name'),
        statisticsFlag: OPC.value('cu_stats_flag') || 'B', dxpId: OPC.value('cu_dxp_id'),
        freight: OPC.value('cu_freight') === '' ? undefined : Number(OPC.value('cu_freight')),
        insuredFee: OPC.value('cu_insured') === '' ? undefined : Number(OPC.value('cu_insured')),
        exportDate: OPC.value('cu_export_date'), note: OPC.value('cu_note'),
        items: items
      })).then(function (res) {
        if (!res) return;
        var c = res.completeness || {};
        var msg = document.getElementById('cu_msg');
        if (msg) {
          msg.classList.remove('hidden');
          msg.className = 'alert ' + (c.ok ? 'ok' : 'warn');
          msg.innerHTML = '<b>资料完整度：' + OPC.esc(c.score === undefined ? '—' : c.score + '%') + '</b>　' +
            OPC.esc(c.note || '') +
            (c.missing && c.missing.length
              ? '<br><b>还缺：</b>' + OPC.esc(c.missing.map(function (x) { return x.label; }).join('、'))
              : '');
        }
        OPC.toastOk('建好了：' + res.batch.batchNo + '（' + res.batch.totalQty + ' 件 / ' + res.batch.totalWeightKg + 'kg / $' + res.batch.totalAmountUsd + '）');
        loadCustoms();
      });
    });
    A('act.customs.submit', function (arg) { customsState(arg, 'submit'); });
    A('act.customs.release', function (arg) { customsState(arg, 'release'); });
    A('act.customs.declare', function (arg) { customsExternal(arg, 'declare'); });
    A('act.customs.retry', function (arg) { customsExternal(arg, 'retry'); });
    A('act.customs.receipt', function (id) {
      var row = (lastCustomsRows || []).filter(function (x) { return x.id === id; })[0] || {};
      var submitted = row.status === 'submitted' && row.officialReceipt;
      OPC.openModal({
        title: '录入官方回执 ' + (row.batchNo || ''),
        body: '<div class="hint" style="margin-bottom:10px">只有拿到报关行/单一窗口的正式回执号才可录入；这里保存的是回执记录，系统不会伪造官方核验。</div>' +
          '<div class="form-grid c2">' +
          field('官方回执号 / 申报号（必填）', '<input id="cu_r_no" maxlength="160" placeholder="例如：报关单号/清单编号">') +
          field('回执状态', '<select id="cu_r_status"' + (submitted ? ' disabled' : '') + '><option value="submitted">已申报</option><option value="released"' + (submitted ? ' selected' : '') + '>已放行</option></select>') +
          field('申报时间（可不填）', '<input id="cu_r_declared" placeholder="例如 2026-12-20 或 ISO 时间">') +
          field('放行时间（可不填）', '<input id="cu_r_released" placeholder="已放行时填写">') +
          field('备注', '<input id="cu_r_message" maxlength="500" placeholder="回执说明或留存位置">', '', 2) +
          '</div><div id="cu_r_err" class="alert" style="display:none;margin-top:10px"></div>',
        actions: [
          { label: '取消', kind: 'ghost' },
          { label: '保存官方回执', kind: 'primary', onClick: function (h) {
            var status = OPC.value('cu_r_status') || (submitted ? 'released' : 'submitted');
            var body = {
              id: id, receiptNo: OPC.value('cu_r_no'), status: status,
              declaredAt: OPC.value('cu_r_declared'), releasedAt: OPC.value('cu_r_released'),
              message: OPC.value('cu_r_message')
            };
            if (!body.receiptNo) { OPC.toastWarn('必须填写官方回执号'); return; }
            OPC.apiPost('/api/customs/receipt', body).then(function (res) {
              if (!res || !res.ok) return;
              h.close(); OPC.toastOk('已录入官方回执：' + res.officialReceiptNo); loadCustoms();
            }).catch(function (e) {
              var box = document.getElementById('cu_r_err');
              if (box) { box.style.display = 'block'; box.className = 'alert danger'; box.textContent = OPC.explain(e && e.code, e && e.msg); }
            });
          } }
        ]
      });
    });
    A('act.customs.attempts', function (id) {
      var row = (lastCustomsRows || []).filter(function (x) { return x.id === id; })[0];
      if (!row) return;
      var list = Array.isArray(row.declarationAttempts) ? row.declarationAttempts : [];
      var html = list.length ? list.slice().reverse().map(function (a) {
        return '<div class="card" style="margin-bottom:10px"><div class="body">' +
          '<b>#' + OPC.esc(String(a.attemptNo || '1')) + ' · ' + OPC.esc(a.mode || '') + ' · ' +
          (a.status === 'accepted' ? '<span class="pill ok">已获回执</span>' : '<span class="pill warn">' + OPC.esc(a.status || 'failed') + '</span>') + '</b>' +
          '<div class="hint">提交：' + OPC.esc(OPC.fmtDateTime(a.attemptedAt)) + '　完成：' + OPC.esc(OPC.fmtDateTime(a.finishedAt)) +
          (a.httpStatus ? '　返回状态 ' + OPC.esc(String(a.httpStatus)) : '') +
          (a.receiptNo ? '　回执：' + OPC.esc(a.receiptNo) : '') + '</div>' +
          (a.error ? '<div class="alert danger" style="margin-top:8px">' + OPC.esc((a.error.code || '') + '：' + (a.error.msg || '')) + '</div>' : '') +
          '<details style="margin-top:8px"><summary>原始请求</summary><pre class="code">' + OPC.esc(String(a.request || '（无）')) + '</pre></details>' +
          '<details style="margin-top:6px"><summary>原始回执 / 响应</summary><pre class="code">' + OPC.esc(String(a.response || '（无）')) + '</pre></details>' +
          '</div></div>';
      }).join('') : '<div class="alert info">还没有提交记录。</div>';
      OPC.openModal({ title: '提交记录 ' + (row.batchNo || ''), wide: true, body: html });
    });
    A('act.customs.ceb603', function (id) {
      OPC.guard(OPC.apiGet('/api/customs/ceb603?id=' + encodeURIComponent(id))).then(function (res) {
        if (!res) return;
        var xml = String(res.xml || '');
        var file = 'CEB603-' + String(res.batchNo || 'batch').replace(/[^\w.-]+/g, '_') + '.xml';
        OPC.openModal({
          title: 'CEB603 出口清单报文 ' + (res.batchNo || ''), wide: true,
          body: '<div class="hint" style="margin-bottom:8px">按公开 CEB603 规范生成，仅用于交给报关行或已授权网关提交；系统尚未向海关发送，不代表申报成功。</div>' +
            '<pre class="code">' + OPC.esc(xml) + '</pre>',
          actions: [
            { label: '关闭', kind: 'ghost' },
            { label: '复制 XML', kind: 'ghost', onClick: function () { copyPlain(xml, 'CEB603 XML 已复制'); } },
            { label: '下载 XML', kind: 'primary', onClick: function () { hoDownload(file, xml, 'application/xml;charset=utf-8'); } }
          ]
        });
      });
    });
    A('act.customs.importReceipt', function (id) {
      var row = (lastCustomsRows || []).filter(function (x) { return x.id === id; })[0] || {};
      OPC.openModal({
        title: '导入 CEB604 回执 ' + (row.batchNo || ''),
        body: '<div class="hint" style="margin-bottom:10px">粘贴报关行或单一窗口返回的 CEB604 回执内容。系统只按回执状态推进：待回执/退单/无法识别都不会伪造已申报或已放行；请留存回执原件。</div>' +
          '<textarea id="cu_ri_raw" rows="12" placeholder="粘贴 CEB604 回执内容"></textarea>' +
          '<div id="cu_ri_err" class="alert" style="display:none;margin-top:10px"></div>',
        actions: [
          { label: '取消', kind: 'ghost' },
          { label: '导入并核对回执', kind: 'primary', onClick: function (h) {
            var raw = OPC.value('cu_ri_raw');
            if (!raw) { OPC.toastWarn('请先粘贴 CEB604 回执内容'); return; }
            OPC.apiPostCtx('/api/customs/receipt-import', { id: id, raw: raw }, '导入 CEB604 回执').then(function (res) {
              if (!res || !res.ok) return;
              h.close();
              OPC.toastOk('已导入 CEB604 回执：' + (res.officialReceiptNo || '') + '（状态以回执为准）');
              loadCustoms();
            }).catch(function (e) {
              var box = document.getElementById('cu_ri_err');
              if (box) { box.style.display = 'block'; box.className = 'alert danger'; box.textContent = OPC.explain(e && e.code, e && e.msg); }
              loadCustoms();
            });
          } }
        ]
      });
    });
    A('act.customs.summaryDecl', function () {
      var month = OPC.value('cu_sum_month');
      var box = document.getElementById('cu_summary_out');
      OPC.apiGet('/api/customs/summary-declaration' + (month ? '?month=' + encodeURIComponent(month) : '')).then(function (res) {
        if (!res || !res.ok) return;
        if (!box) return;
        box.classList.remove('hidden');
        var groups = res.groups || [];
        var totals = res.totals || {};
        lastCustomsSummary = { month: res.month || month || '', groups: groups, totals: totals, csv: String(res.csv || '') };
        var amounts = Object.keys(totals.amountByCurrency || {}).map(function (c) { return c + ' ' + totals.amountByCurrency[c]; }).join('；') || '0';
        if (!groups.length) {
          box.innerHTML = '<div class="alert info" style="margin:0">当前没有符合条件的已放行、已取得官方回执的汇总申报批次。' + OPC.esc(res.note || '') + '</div>';
          return;
        }
        var rows = groups.map(function (g) {
          return '<tr><td>' + OPC.esc(g.consignor || '—') + '</td><td>' + OPC.esc(g.transportMode || '—') + '</td><td>' + OPC.esc(g.producer || '—') + '</td><td>' + OPC.esc(g.destCountry || '—') + '</td><td>' + OPC.esc(g.customsCode || '—') + '</td><td>' + OPC.esc(g.itemDestCountry || '—') + '</td><td class="mono">' + OPC.esc(g.hsCode || '—') + '</td><td>' + OPC.esc(g.currency || '') + '</td><td class="num">' + OPC.esc(String(g.lines)) + '</td><td class="num">' + OPC.esc(String(g.qty)) + '</td><td class="num">' + OPC.esc(String(g.weightKg)) + '</td><td class="num">' + OPC.esc(String(g.amount)) + '</td><td class="mono">' + OPC.esc((g.sourceBatches || []).join('、')) + '</td></tr>';
        }).join('');
        box.innerHTML = '<div class="alert ok" style="margin-bottom:10px"><span class="ico">✓</span><div><b>汇总申报参考已生成</b>　共 ' + OPC.esc(String(groups.length)) + ' 组，' + OPC.esc(String(totals.lines || 0)) + ' 行商品，件数 ' + OPC.esc(String(totals.qty || 0)) + '，净重 ' + OPC.esc(String(totals.weightKg || 0)) + 'kg，金额 ' + OPC.esc(amounts) + '。</div></div>' +
          '<div class="row" style="margin-bottom:10px">' + btn('下载汇总明细表', 'act.customs.summaryCsv', 'teal sm') + btn('复制汇总明细表', 'act.customs.summaryCopy', 'ghost sm') + '</div>' +
          '<div class="table-wrap"><table class="dt"><thead><tr><th>收发货人</th><th>运输方式</th><th>生产销售单位</th><th>运抵国</th><th>出境关别</th><th>最终目的国</th><th>商品编码</th><th>币制</th><th>行数</th><th>数量</th><th>净重 kg</th><th>金额</th><th>来源批次</th></tr></thead><tbody>' + rows + '</tbody></table></div>' +
          '<div class="hint" style="margin-top:8px">' + OPC.esc(res.note || '') + ' 排除：未放行/无官方回执 ' + OPC.esc(String((res.excluded && res.excluded.unreleased) || 0)) + ' 票；非 B 业务类型 ' + OPC.esc(String((res.excluded && res.excluded.nonB) || 0)) + ' 票。</div>';
      }).catch(function (e) {
        OPC.toastErr(OPC.explain(e && e.code, e && e.msg));
      });
    });
    function summaryCsvText() {
      return lastCustomsSummary && lastCustomsSummary.csv ? String(lastCustomsSummary.csv) : '';
    }
    A('act.customs.summaryCsv', function () {
      var csv = summaryCsvText();
      if (!csv) { OPC.toastWarn('请先生成汇总申报参考'); return; }
      var m = lastCustomsSummary && lastCustomsSummary.month ? lastCustomsSummary.month : 'all';
      hoDownload('summary-declaration-' + m + '.csv', csv, 'text/csv;charset=utf-8');
    });
    A('act.customs.summaryCopy', function () {
      var csv = summaryCsvText();
      if (!csv) { OPC.toastWarn('请先生成汇总申报参考'); return; }
      copyPlain(csv.replace(/^\ufeff/, ''), '汇总明细已复制');
    });
    A('act.customs.manifest', function (id) {
      OPC.guard(OPC.apiGet('/api/customs/manifest?id=' + encodeURIComponent(id))).then(function (res) {
        if (!res) return;
        var csv = String(res.csv || '');
        var file = 'manifest-' + String(res.batchNo || 'batch').replace(/[^\w.-]+/g, '_') + '.csv';
        OPC.openModal({
          title: '报关清单 ' + res.batchNo, wide: true,
          body: '<div class="hint" style="margin-bottom:8px">这张清单是给你交给报关行用的，不是申报结果。</div>' +
            '<pre class="code">' + OPC.esc(csv) + '</pre>',
          actions: [
            { label: '关闭', kind: 'ghost' },
            { label: '复制清单', kind: 'ghost', onClick: function () { copyPlain(csv, '报关清单已复制'); } },
            { label: '下载清单', kind: 'primary', onClick: function () { hoDownload(file, csv, 'text/csv;charset=utf-8'); } }
          ]
        });
      });
    });

    /* 物流 */
    A('act.logistics.reload', loadLogistics);
    A('act.logistics.quote', function () {
      OPC.guard(OPC.apiPost('/api/logistics/quote', {
        carrier: OPC.value('lo_carrier'), service: OPC.value('lo_service'),
        weightKg: OPC.value('lo_w'), toCountry: OPC.value('lo_country')
      })).then(function (res) {
        var box = document.getElementById('lo_quote');
        if (!box) return;
        box.classList.remove('hidden');
        if (!res) { box.innerHTML = '<div class="alert danger">没算出来，原因见右下角提示。</div>'; return; }
        var rateWarn = res.placeholder
          ? '，<b>这里用的是系统自带示例数字，不是货代给你的报价</b>'
          : (res.verified ? '' : '，<b>这是你自己录的报价，系统没核对过</b>，请跟货代书面报价对一遍');
        box.innerHTML = '<div class="alert ' + (res.placeholder || !res.verified ? 'warn' : 'ok') + '"><span class="ico">' + (res.placeholder || !res.verified ? '!' : '✓') + '</span><div>' +
          '运费大约 <b>¥' + OPC.esc(res.costCny) + '</b>（' + OPC.esc(res.carrier) + ' / ' + OPC.esc(res.service) +
          '，' + OPC.esc(res.weightKg) + 'kg，按 ' + OPC.esc(res.zone) + ' 区算' + rateWarn + '）</div></div>';
      });
    });
    A('act.logistics.add', function () {
      var wRaw = OPC.value('lo_w2');
      var w = wRaw === '' ? NaN : Number(wRaw);
      if (!Number.isFinite(w) || w <= 0) { OPC.toastWarn('请填写重量（kg），要大于 0'); return; }
      var vRaw = OPC.value('lo_val');
      var declared = vRaw === '' ? undefined : Number(vRaw);
      if (declared !== undefined && (!Number.isFinite(declared) || declared < 0)) { OPC.toastWarn('报关价值（美元）要填写非负数字'); return; }
      OPC.guard(OPC.apiPost('/api/logistics/add', {
        carrier: OPC.value('lo_c2'), service: OPC.value('lo_s2'), weightKg: w,
        toCountry: OPC.value('lo_country2'), toName: OPC.value('lo_name'), orderNo: OPC.value('lo_order'),
        declaredValueUsd: declared, fromWh: OPC.value('lo_wh')
      })).then(function (res) {
        if (!res) return;
        OPC.toastOk('运单建好了：' + res.shipment.id + '，运费 ¥' + res.shipment.costCny);
        loadLogistics();
      });
    });
    A('act.logistics.track', function () {
      var id = OPC.value('lo_sid');
      if (!id) { OPC.toastWarn('请先填是哪张运单'); return; }
      OPC.guard(OPC.apiPost('/api/logistics/track', {
        id: id, status: OPC.value('lo_status'), location: OPC.value('lo_loc'), note: OPC.value('lo_note')
      })).then(function (res) {
        if (!res) return;
        OPC.toastOk('记下了（只有你自己看得到，没有传给物流公司）');
        loadLogistics();
      });
    });
    A('act.rc.template', function () {
      OPC.guard(OPC.apiGet('/api/logistics/ratecard/template')).then(function (r) {
        if (!r) return;
        var t = document.getElementById('rc_csv'); if (t) t.value = r.template;
        OPC.toastWarn('已填入示例：只是让你看格式，直接导入会被拒绝，请换成货代给你的书面报价');
      });
    });
    A('act.rc.import', function () {
      var csv = OPC.value('rc_csv');
      if (!csv) { OPC.toastWarn('请先粘贴货代报价，或点「看示例格式」'); return; }
      OPC.guard(OPC.apiPostCtx('/api/logistics/ratecard/import', { csv: csv }, '导入物流报价')).then(function (res) {
        if (!res) return;
        OPC.toastOk('已保存 ' + res.imported + ' 条报价（你自己录的，请跟货代报价单对一遍）' + (res.errors && res.errors.length ? ('；有 ' + res.errors.length + ' 行没读出来') : ''));
        loadRatecard();
      });
    });

    /* 云途物流官方连接 */
    function yxCsv(v) { return String(v || '').split(/[,，\s]+/).map(function (x) { return x.trim(); }).filter(Boolean); }
    function yxNum(v) { var s = String(v === undefined || v === null ? '' : v).trim(); return s === '' ? undefined : Number(s); }
    function yxShow(id, kind, html) {
      var box = document.getElementById(id);
      if (!box) return;
      box.classList.remove('hidden');
      box.innerHTML = '<div class="alert ' + kind + '" style="margin:0">' + html + '</div>';
    }
    function yxFail(id, e) {
      var msg = OPC.explain(e && e.code, e && e.msg);
      if (id) yxShow(id, 'warn', OPC.esc(msg));
      OPC.toastErr(msg);
    }
    A('act.yx.reload', loadYunexpress);
    A('act.yx.config', function () {
      var c = yunCreds || {};
      var s = c.defaultSender || {};
      OPC.openModal({
        title: '平台管理 → 配置平台级云途物流通道', wide: true,
        body: '<div class="hint" style="margin-bottom:10px">这里保存的是平台级云途通道凭证，保存后对全部入驻商家生效；各商家的运单与轨迹数据仍按商家隔离。官方凭证分沙盒与生产两套，切换环境时必须重新填写该环境的应用编号与应用密钥，不能沿用另一环境的密钥。应用密钥与来源标识只加密保存，不回显。</div>' +
          '<div class="form-grid c2">' +
          field('环境', '<select id="yx_c_env"><option value="sandbox"' + ((c.environment || 'sandbox') === 'sandbox' ? ' selected' : '') + '>沙盒（先联调）</option><option value="production"' + (c.environment === 'production' ? ' selected' : '') + '>生产（正式使用）</option></select>') +
          field('应用编号 appId', '<input id="yx_c_app" value="' + OPC.esc(c.appId || '') + '" placeholder="开放平台应用编号">') +
          field('应用密钥 appSecret', '<input id="yx_c_secret" type="password" autocomplete="new-password" placeholder="' + (c.configured ? '留空表示保持原密钥（不回显）' : '只加密保存，不回显') + '">') +
          field('来源标识 sourceKey', '<input id="yx_c_source" type="password" autocomplete="new-password" placeholder="' + (c.configured ? '已保存（' + OPC.esc(c.sourceKeyMasked || '') + '），留空保持' : '请填写来源标识') + '">') +
          '</div><div class="hint" style="margin:12px 0 6px">默认发件人（下单时自动带入）</div>' +
          '<div class="form-grid c3">' +
          field('发件人名字', '<input id="yx_c_sf" value="' + OPC.esc(s.first_name || '') + '">') +
          field('发件人姓氏', '<input id="yx_c_sl" value="' + OPC.esc(s.last_name || '') + '">') +
          field('公司', '<input id="yx_c_sc" value="' + OPC.esc(s.company || '') + '">') +
          field('国家（二字码）', '<input id="yx_c_sco" value="' + OPC.esc(s.country_code || 'CN') + '">') +
          field('省/州', '<input id="yx_c_sp" value="' + OPC.esc(s.province || '') + '">') +
          field('城市', '<input id="yx_c_scity" value="' + OPC.esc(s.city || '') + '">') +
          field('邮编', '<input id="yx_c_spost" value="' + OPC.esc(s.postal_code || '') + '">') +
          field('电话', '<input id="yx_c_sphone" value="' + OPC.esc(s.phone_number || '') + '">') +
          field('邮箱', '<input id="yx_c_semail" value="' + OPC.esc(s.email || '') + '">') +
          field('统一社会信用代码', '<input id="yx_c_susci" value="' + OPC.esc(s.usci_code || '') + '">') +
          field('发件地址（每行一段，最多 3 行）', '<textarea id="yx_c_saddr" rows="2">' + OPC.esc((s.address_lines || []).join('\n')) + '</textarea>', '', 3) +
          '</div><div id="yx_c_err" class="alert" style="display:none;margin-top:10px"></div>',
        actions: [
          { label: '取消', kind: 'ghost' },
          { label: '保存平台云途配置', kind: 'primary', onClick: function (h) {
            var sender = {};
            var map = { first_name: 'yx_c_sf', last_name: 'yx_c_sl', company: 'yx_c_sc', country_code: 'yx_c_sco', province: 'yx_c_sp', city: 'yx_c_scity', postal_code: 'yx_c_spost', phone_number: 'yx_c_sphone', email: 'yx_c_semail', usci_code: 'yx_c_susci' };
            Object.keys(map).forEach(function (k) { var v = OPC.value(map[k]); if (v) sender[k] = v; });
            var addr = OPC.value('yx_c_saddr').split(/[\r\n]+/).map(function (x) { return x.trim(); }).filter(Boolean);
            if (addr.length) sender.address_lines = addr;
            var body = {
              environment: OPC.value('yx_c_env'), appId: OPC.value('yx_c_app'), appSecret: OPC.value('yx_c_secret'), sourceKey: OPC.value('yx_c_source'),
              defaultSender: Object.keys(sender).length ? sender : null
            };
            OPC.apiPostCtx('/api/logistics/yunexpress/credentials', body, '保存云途平台级物流通道凭证').then(function (res) {
              if (!res || !res.ok) return;
              h.close(); OPC.toastOk('平台云途物流通道已加密保存，已对全部入驻商家生效'); loadYunexpress();
            }).catch(function (e) {
              var box = document.getElementById('yx_c_err');
              if (box) { box.style.display = 'block'; box.className = 'alert danger'; box.textContent = OPC.explain(e && e.code, e && e.msg); }
            });
          } }
        ]
      });
    });
    A('act.yx.verify', function () {
      var out = document.getElementById('yx_msg');
      if (out) { out.classList.remove('hidden'); out.innerHTML = '<div class="alert info" style="margin:0">正在向云途官方验证平台通道凭证…</div>'; }
      OPC.apiPost('/api/logistics/yunexpress/verify', {}).then(function (r) {
        if (!r || !r.ok) return;
        if (out) out.innerHTML = '<div class="alert ok" style="margin:0"><span class="ico">✓</span><div><b>云途授权验证通过</b>　环境：' + OPC.esc(r.environment === 'production' ? '生产' : '沙盒') + '；官方地址：' + OPC.esc(r.baseHost || '') + '；有效期：' + OPC.esc(r.expiresIn || '') + ' 秒。' + OPC.esc(r.note || '') + '</div></div>';
        OPC.toastOk('云途授权验证通过');
        loadYunexpress();
      }).catch(function (e) {
        if (out) out.innerHTML = '<div class="alert warn" style="margin:0">' + OPC.esc(OPC.explain(e && e.code, e && e.msg)) + '</div>';
        OPC.toastErr(OPC.explain(e && e.code, e && e.msg));
      });
    });
    A('act.yx.products', function () {
      var body = { country_code: OPC.value('yx_country').trim().toUpperCase() };
      OPC.apiPost('/api/logistics/yunexpress/products', body).then(function (r) {
        if (!r || !r.ok) return;
        var rows = (r.products || []).map(function (p) {
          return '<tr><td><span class="mono">' + OPC.esc(p.product_code || '') + '</span></td><td>' + OPC.esc(p.product_name || '') + '</td></tr>';
        }).join('');
        yxShow('yx_products_out', 'info', '<b>云途官方物流产品（' + OPC.esc(r.count || 0) + ' 个）</b>' +
          (rows ? '<div class="table-wrap" style="margin-top:8px"><table class="dt"><thead><tr><th>物流产品编码</th><th>产品名称</th></tr></thead><tbody>' + rows + '</tbody></table></div>' : '　没有查到可用的物流产品'));
      }).catch(function (e) { yxFail('yx_products_out', e); });
    });
    A('act.yx.price', function () {
      var w = yxNum(OPC.value('yx_weight'));
      if (w === undefined || !Number.isFinite(w)) { OPC.toastWarn('请填写重量（kg），要填数字'); return; }
      var body = {
        country_code: OPC.value('yx_country').trim().toUpperCase(), weight: w,
        weight_unit: OPC.value('yx_wunit'), package_type: OPC.value('yx_ptype')
      };
      var postal = OPC.value('yx_postal').trim(); if (postal) body.postal_code = postal;
      var pg = OPC.value('yx_pgroup').trim(); if (pg) body.product_group_code = pg.toUpperCase();
      var len = yxNum(OPC.value('yx_len')), wid = yxNum(OPC.value('yx_wid')), hgt = yxNum(OPC.value('yx_hgt'));
      if (len !== undefined) body.length = len; if (wid !== undefined) body.width = wid; if (hgt !== undefined) body.height = hgt;
      var pieces = yxNum(OPC.value('yx_pieces')); if (pieces !== undefined) body.pieces = pieces;
      body.size_unit = 'CM';
      OPC.apiPost('/api/logistics/yunexpress/price', body).then(function (r) {
        if (!r || !r.ok) return;
        var rows = (r.quotes || []).map(function (q) {
          return '<tr><td><span class="mono">' + OPC.esc(q.product_code || '') + '</span><div class="hint">' + OPC.esc(q.product_name || '') + '</div></td>' +
            '<td>' + OPC.esc(q.fee_name || '') + '</td><td class="num">' + OPC.esc(q.calculate_amount !== undefined ? q.calculate_amount : '') + ' ' + OPC.esc(q.currency || '') + '</td>' +
            '<td class="num">' + OPC.esc(q.convert_amount !== undefined ? q.convert_amount : '') + ' ' + OPC.esc(q.convert_currency || '') + '</td>' +
            '<td>' + OPC.esc(q.interval_day || '') + '</td><td>' + OPC.esc(q.price_name || q.price_type || '') + '</td></tr>';
        }).join('');
        yxShow('yx_price_out', 'ok', '<b>云途官方运费试算（' + OPC.esc(r.count || 0) + ' 条）</b>　金额与币种以云途官方返回为准。' +
          (rows ? '<div class="table-wrap" style="margin-top:8px"><table class="dt"><thead><tr><th>物流产品</th><th>费用项</th><th class="num">试算金额</th><th class="num">换算金额</th><th>派送时效</th><th>价格类型</th></tr></thead><tbody>' + rows + '</tbody></table></div>' : '　没有查到可用试算结果'));
      }).catch(function (e) { yxFail('yx_price_out', e); });
    });
    A('act.yx.order', function () {
      var addr = OPC.value('yx_r_addr').split(/[\r\n]+/).map(function (x) { return x.trim(); }).filter(Boolean);
      var pkgW = yxNum(OPC.value('yx_pkg_w'));
      var pkgL = yxNum(OPC.value('yx_pkg_l')), pkgWd = yxNum(OPC.value('yx_pkg_wd')), pkgH = yxNum(OPC.value('yx_pkg_h'));
      var qty = yxNum(OPC.value('yx_d_qty')), price = yxNum(OPC.value('yx_d_price')), dW = yxNum(OPC.value('yx_d_weight'));
      var recv = {
        first_name: OPC.value('yx_r_first').trim(), last_name: OPC.value('yx_r_last').trim(),
        country_code: OPC.value('yx_r_country').trim().toUpperCase(), province: OPC.value('yx_r_province').trim(),
        city: OPC.value('yx_r_city').trim(), address_lines: addr, postal_code: OPC.value('yx_r_postal').trim(),
        phone_number: OPC.value('yx_r_phone').trim()
      };
      if (recv.last_name === '') delete recv.last_name; if (recv.province === '') delete recv.province;
      if (OPC.value('yx_r_company').trim()) recv.company = OPC.value('yx_r_company').trim();
      if (OPC.value('yx_r_email').trim()) recv.email = OPC.value('yx_r_email').trim();
      var decl = {
        name_en: OPC.value('yx_d_name_en').trim(), name_local: OPC.value('yx_d_name_local').trim(),
        sku_code: OPC.value('yx_d_sku').trim(), quantity: qty, unit_price: price, unit_weight: dW,
        currency: OPC.value('yx_d_currency').trim().toUpperCase() || 'USD', hs_code: OPC.value('yx_d_hs').trim()
      };
      if (!decl.name_local) delete decl.name_local; if (!decl.sku_code) delete decl.sku_code; if (!decl.hs_code) delete decl.hs_code;
      var body = {
        product_code: OPC.value('yx_product_code').trim(), receiver: recv,
        packages: [{ weight: pkgW, length: pkgL === undefined ? 1 : pkgL, width: pkgWd === undefined ? 1 : pkgWd, height: pkgH === undefined ? 1 : pkgH }],
        declaration_info: [decl], label_type: OPC.value('yx_label_type'), sensitive_type: OPC.value('yx_sensitive'),
        weight_unit: 'KG', size_unit: 'CM'
      };
      var cust = OPC.value('yx_cust_order').trim(); if (cust) body.customer_order_number = cust;
      OPC.apiPostCtx('/api/logistics/yunexpress/order', body, '提交云途官方下单').then(function (r) {
        if (!r || !r.ok) return;
        yxShow('yx_order_out', 'ok', '<b>云途官方已受理下单</b>　运单号：<span class="mono">' + OPC.esc(r.waybillNumber || '待分配') + '</span>；跟踪号：<span class="mono">' + OPC.esc(r.trackingNumber || '待更新') +
          '</span>；客户订单号：<span class="mono">' + OPC.esc(r.customerOrderNumber || '—') + '</span>' + (r.remoteArea ? '；偏远标记：' + OPC.esc(r.remoteArea) : '') + '<div class="hint">' + OPC.esc(r.note || '') + '</div>');
        OPC.toastOk('云途官方运单已创建：' + (r.waybillNumber || r.customerOrderNumber || ''));
        loadLogistics();
      }).catch(function (e) { yxFail('yx_order_out', e); });
    });
    A('act.yx.orderinfo', function () {
      var on = OPC.value('yx_lookup').trim();
      if (!on) { OPC.toastWarn('请先填写运单号、客户订单号或跟踪号'); return; }
      OPC.apiPost('/api/logistics/yunexpress/order-info', { order_number: on }).then(function (r) {
        if (!r || !r.ok) return;
        var o = r.order || {};
        yxShow('yx_lookup_out', 'info', '<b>云途官方运单详情</b><div style="margin-top:6px">运单号：' + OPC.esc(o.waybill_number || '—') + '；跟踪号：' + OPC.esc(o.tracking_number || '—') +
          '；客户订单号：' + OPC.esc(o.customer_order_number || '—') + '；物流产品：' + OPC.esc(o.product_code || '—') + '；官方状态：' + OPC.esc(o.status || '—') +
          '；件数：' + OPC.esc(o.pieces === undefined ? '—' : o.pieces) + '；计费重：' + OPC.esc(o.chargeWeight === undefined ? '—' : o.chargeWeight) + ' ' + OPC.esc(o.weight_unit || '') + '</div>');
      }).catch(function (e) { yxFail('yx_lookup_out', e); });
    });
    A('act.yx.track', function () {
      var on = OPC.value('yx_lookup').trim();
      if (!on) { OPC.toastWarn('请先填写运单号、客户订单号或跟踪号'); return; }
      OPC.apiPost('/api/logistics/yunexpress/track', { order_number: on, full: OPC.value('yx_track_full') === '1' }).then(function (r) {
        if (!r || !r.ok) return;
        var stMap = { N: '未找到订单', F: '电子预报信息接收', T: '运输中', D: '成功投递', E: '可能异常', R: '包裹退回', C: '订单取消' };
        var info = r.trackInfo || {};
        var evs = (r.events || []).map(function (e) {
          return '<tr><td>' + OPC.esc(e.ts || '') + '</td><td>' + OPC.esc(e.location || '') + '</td><td>' + OPC.esc(e.note || '') + '</td></tr>';
        }).join('');
        yxShow('yx_lookup_out', 'ok', '<b>云途官方轨迹</b>　单号：' + OPC.esc(r.orderNumber || '') + '；包裹状态：' + OPC.esc(stMap[r.packageStatus] || r.packageStatus || '未知') +
          (info.last_mile_name ? '；末端服务商：' + OPC.esc(info.last_mile_name) : '') +
          (evs ? '<div class="table-wrap" style="margin-top:8px"><table class="dt"><thead><tr><th>时间</th><th>地点</th><th>轨迹内容</th></tr></thead><tbody>' + evs + '</tbody></table></div>' : '　官方暂无轨迹节点') +
          (r.shipment ? '<div class="hint">已同步到本账号的本地运单记录。</div>' : '<div class="hint">本账号没有匹配的本地运单，已仅展示官方返回结果。</div>'));
        loadLogistics();
      }).catch(function (e) { yxFail('yx_lookup_out', e); });
    });
    A('act.yx.label', function () {
      var on = OPC.value('yx_lookup').trim();
      if (!on) { OPC.toastWarn('请先填写运单号、客户订单号或跟踪号'); return; }
      OPC.apiPost('/api/logistics/yunexpress/label', { order_number: on }).then(function (r) {
        if (!r || !r.ok) return;
        var html = '<b>云途官方运单标签</b>　单号：' + OPC.esc(r.orderNumber || '') + '；格式：' + OPC.esc(r.labelType || '—');
        if (/^https?:\/\//i.test(r.url || '')) html += '<div style="margin-top:6px">标签下载地址：<a href="' + OPC.esc(r.url) + '" target="_blank" rel="noopener noreferrer">打开官方标签</a></div>';
        else if (r.url) html += '<div style="margin-top:6px">标签地址：<span class="mono">' + OPC.esc(r.url) + '</span></div>';
        if (r.labelString) html += '<pre class="code" style="max-height:260px;overflow:auto;margin-top:8px">' + OPC.esc(r.labelString) + '</pre>';
        if (!r.url && !r.labelString) html += '<div class="hint">云途没有返回标签链接或字符流。</div>';
        yxShow('yx_lookup_out', 'info', html);
      }).catch(function (e) { yxFail('yx_lookup_out', e); });
    });
    A('act.yx.cancel', function () {
      var wn = OPC.value('yx_lookup').trim();
      if (!wn) { OPC.toastWarn('请先填写要撤销的云途运单号'); return; }
      OPC.openModal({
        title: '撤销云途运单 ' + wn,
        body: '<div class="hint">将向云途官方提交撤销运单请求，已交寄或已签收的运单可能被官方拒绝。确认继续吗？</div>',
        actions: [
          { label: '不撤销', kind: 'ghost' },
          { label: '确认撤销', kind: 'danger', onClick: function (h) {
            OPC.apiPostCtx('/api/logistics/yunexpress/cancel', { waybill_number: wn }, '撤销云途运单').then(function (r) {
              if (!r || !r.ok) return;
              h.close(); OPC.toastOk('云途已受理撤销：' + wn);
              yxShow('yx_lookup_out', 'ok', '<b>云途官方已受理撤销</b>　运单号：' + OPC.esc(r.waybillNumber || wn) + (r.shipment ? '；本账号本地运单状态已同步为已撤销' : '；本账号没有匹配的本地运单'));
              loadLogistics();
            }).catch(function (e) { yxFail('yx_lookup_out', e); });
          } }
        ]
      });
    });
    function yxSubOutput(kind, text) { yxShow('yx_sub_out', kind, text); }
    A('act.yx.suborder', function () {
      var ids = yxCsv(OPC.value('yx_sub_waybills'));
      if (!ids.length) { OPC.toastWarn('请先填写要订阅的运单号'); return; }
      var qs = yxCsv(OPC.value('yx_sub_query')).map(function (x) { return x.toUpperCase(); });
      var body = { waybill_numbers: ids, subscribe_type: OPC.value('yx_sub_type') };
      if (qs.length) body.query_type = qs;
      OPC.apiPostCtx('/api/logistics/yunexpress/subscribe/order', body, '订阅云途运单轨迹').then(function (r) {
        if (!r || !r.ok) return;
        yxSubOutput('ok', '<b>已向云途提交运单轨迹订阅</b>　提交 ' + OPC.esc((r.accepted || []).length) + ' 个；失败 ' + OPC.esc((r.failWaybillNumbers || []).length) + ' 个' + (r.failWaybillNumbers && r.failWaybillNumbers.length ? '：' + OPC.esc(r.failWaybillNumbers.join('、')) : ''));
      }).catch(function (e) { yxFail('yx_sub_out', e); });
    });
    A('act.yx.unsuborder', function () {
      var ids = yxCsv(OPC.value('yx_sub_waybills'));
      if (!ids.length) { OPC.toastWarn('请先填写要取消订阅的运单号'); return; }
      OPC.apiPostCtx('/api/logistics/yunexpress/unsubscribe/order', { waybill_numbers: ids }, '取消云途运单轨迹订阅').then(function (r) {
        if (!r || !r.ok) return;
        yxSubOutput('ok', '<b>已向云途提交取消运单轨迹订阅</b>　提交 ' + OPC.esc((r.removed || []).length) + ' 个；失败 ' + OPC.esc((r.failWaybillNumbers || []).length) + ' 个' + (r.failWaybillNumbers && r.failWaybillNumbers.length ? '：' + OPC.esc(r.failWaybillNumbers.join('、')) : ''));
      }).catch(function (e) { yxFail('yx_sub_out', e); });
    });
    A('act.yx.getsuborder', function () {
      var ids = yxCsv(OPC.value('yx_sub_waybills'));
      if (!ids.length) { OPC.toastWarn('请先填写要查询订阅关系的运单号'); return; }
      OPC.apiPost('/api/logistics/yunexpress/subscription/order', { waybill_numbers: ids.join(',') }).then(function (r) {
        if (!r || !r.ok) return;
        var list = r.subscriptions || [];
        var html = '<b>云途运单订阅关系（' + OPC.esc(r.count || 0) + ' 条）</b>';
        if (list.length) html += '<div class="table-wrap" style="margin-top:8px"><table class="dt"><thead><tr><th>运单号</th><th>客户订单号</th><th>跟踪号</th><th>订阅模式</th><th>可查类型</th><th>订阅时间</th></tr></thead><tbody>' +
          list.map(function (s) { return '<tr><td class="mono">' + OPC.esc(s.waybill_number || '') + '</td><td>' + OPC.esc(s.customer_order_id || '') + '</td><td>' + OPC.esc(s.tracking_number || '') + '</td><td>' + OPC.esc(s.subscribe_type || '') + '</td><td>' + OPC.esc(Array.isArray(s.query_type) ? s.query_type.join(',') : (s.query_type || '')) + '</td><td>' + OPC.esc(s.subscribe_time || '') + '</td></tr>'; }).join('') + '</tbody></table></div>';
        else html += '　云途没有返回订阅关系';
        yxSubOutput('info', html);
      }).catch(function (e) { yxFail('yx_sub_out', e); });
    });
    A('act.yx.subship', function () {
      var pc = OPC.value('yx_sub_product').trim();
      if (!pc) { OPC.toastWarn('请先填写物流产品编码'); return; }
      var cs = yxCsv(OPC.value('yx_sub_countries')).map(function (x) { return x.toUpperCase(); });
      var qs = yxCsv(OPC.value('yx_sub_query')).map(function (x) { return x.toUpperCase(); });
      var item = { product_code: pc }; if (cs.length) item.country_codes = cs;
      var body = { subscribe_products: [item], subscribe_type: OPC.value('yx_sub_type') };
      if (qs.length) body.query_type = qs;
      OPC.apiPostCtx('/api/logistics/yunexpress/subscribe/shipping', body, '订阅云途物流产品轨迹').then(function (r) {
        if (!r || !r.ok) return;
        yxSubOutput('ok', '<b>已向云途提交物流产品轨迹订阅</b>　产品：' + OPC.esc(pc) + '；失败产品 ' + OPC.esc((r.failProductCodes || []).length) + ' 个' + (r.failProductCodes && r.failProductCodes.length ? '：' + OPC.esc(r.failProductCodes.join('、')) : ''));
      }).catch(function (e) { yxFail('yx_sub_out', e); });
    });
    A('act.yx.unsubship', function () {
      var pc = OPC.value('yx_sub_product').trim();
      if (!pc) { OPC.toastWarn('请先填写物流产品编码'); return; }
      var cs = yxCsv(OPC.value('yx_sub_countries')).map(function (x) { return x.toUpperCase(); });
      var item = { product_code: pc }; if (cs.length) item.country_codes = cs;
      OPC.apiPostCtx('/api/logistics/yunexpress/unsubscribe/shipping', { subscribe_products: [item] }, '取消云途物流产品轨迹订阅').then(function (r) {
        if (!r || !r.ok) return;
        yxSubOutput('ok', '<b>已向云途提交取消物流产品轨迹订阅</b>　产品：' + OPC.esc(pc) + '；失败产品 ' + OPC.esc((r.failProductCodes || []).length) + ' 个' + (r.failProductCodes && r.failProductCodes.length ? '：' + OPC.esc(r.failProductCodes.join('、')) : ''));
      }).catch(function (e) { yxFail('yx_sub_out', e); });
    });
    A('act.yx.getsubship', function () {
      var pc = OPC.value('yx_sub_product').trim();
      if (!pc) { OPC.toastWarn('请先填写物流产品编码'); return; }
      OPC.apiPost('/api/logistics/yunexpress/subscription/shipping', { product_code: pc }).then(function (r) {
        if (!r || !r.ok) return;
        var list = r.subscriptions || [];
        var html = '<b>云途物流产品订阅关系（' + OPC.esc(r.count || 0) + ' 条）</b>';
        if (list.length) html += '<div class="table-wrap" style="margin-top:8px"><table class="dt"><thead><tr><th>物流产品编码</th><th>国家</th><th>订阅模式</th><th>可查类型</th><th>订阅时间</th></tr></thead><tbody>' +
          list.map(function (s) { return '<tr><td class="mono">' + OPC.esc(s.product_code || '') + '</td><td>' + OPC.esc(Array.isArray(s.country_codes) ? s.country_codes.join(',') : (s.country_codes || '')) + '</td><td>' + OPC.esc(s.subscribe_type || '') + '</td><td>' + OPC.esc(Array.isArray(s.query_type) ? s.query_type.join(',') : (s.query_type || '')) + '</td><td>' + OPC.esc(s.subscribe_time || '') + '</td></tr>'; }).join('') + '</tbody></table></div>';
        else html += '　云途没有返回订阅关系';
        yxSubOutput('info', html);
      }).catch(function (e) { yxFail('yx_sub_out', e); });
    });

    /* 平台管理 */
    A('act.admin.create', function () {
      var u = OPC.value('c_user'), p = document.getElementById('c_pwd') ? document.getElementById('c_pwd').value : '';
      if (!u || !p) { OPC.toastWarn('账号与密码都要填'); return; }
      OPC.guard(OPC.apiPost('/api/admin/users', { username: u, password: p, displayName: OPC.value('c_name') }))
        .then(function (res) {
          if (!res) return;
          OPC.toastOk('建好了：' + u + '（还没开通，确认收款后再开通）');
          loadAdmin();
        });
    });
    A('act.admin.authorize', function (arg) {
      var parts = String(arg).split('|');
      var username = parts[0], authorized = parts[1] === '1';
      var payEl = document.querySelector('[data-pay="' + username + '"]');
      var amtEl = document.querySelector('[data-amt="' + username + '"]');
      var planEl = document.querySelector('[data-plan="' + username + '"]');
      var body = {
        username: username, authorized: authorized,
        paymentMethod: payEl ? payEl.value.trim() : '',
        paymentNote: authorized ? '人工核对开通' : '已停用'
      };
      if (planEl && planEl.value) body.plan = planEl.value;
      if (authorized && amtEl && amtEl.value.trim() !== '') {
        var amt = Number(amtEl.value.trim());
        if (!Number.isFinite(amt) || amt < 0) { OPC.toastWarn('实收金额要填非负数字'); return; }
        body.paymentAmount = amt;
      }
      if (authorized) {
        var m = document.querySelector('[data-term="' + username + '"]');
        if (!m || !m.value) { OPC.toastWarn('请选择订阅周期'); return; }
        body.months = Number(m.value);
      }
      OPC.guard(OPC.apiPostCtx('/api/admin/authorize', body, '开通 / 停用账号')).then(function (res) {
        if (!res) return;
        OPC.toastOk('已' + (authorized ? '开通' : '停用') + '：' + username + (res.user && res.user.expiresAt ? ('，服务到 ' + OPC.fmtDate(res.user.expiresAt)) : ''));
        loadAdmin();
      });
    });
    A('act.admin.renew', function (username) {
      var amtEl = document.querySelector('[data-amt="' + username + '"]');
      var planEl = document.querySelector('[data-plan="' + username + '"]');
      var m = document.querySelector('[data-term="' + username + '"]');
      if (!m || !m.value) { OPC.toastWarn('请选择续期周期'); return; }
      var body = { username: username, months: Number(m.value) };
      if (planEl && planEl.value) body.plan = planEl.value;
      if (amtEl && amtEl.value.trim() !== '') {
        var amt = Number(amtEl.value.trim());
        if (!Number.isFinite(amt) || amt < 0) { OPC.toastWarn('实收金额要填非负数字'); return; }
        body.paymentAmount = amt;
      }
      OPC.guard(OPC.apiPostCtx('/api/admin/renew', body, '账号续期')).then(function (res) {
        if (!res) return;
        OPC.toastOk('已续期：' + username + '（服务到 ' + OPC.fmtDate(res.user.expiresAt) + '）');
        loadAdmin();
      });
    });
    A('act.admin.extraStores', function (username) {
      var eEl = document.querySelector('[data-extra="' + username + '"]');
      var tEl = document.querySelector('[data-tpack="' + username + '"]');
      var iEl = document.querySelector('[data-ipack="' + username + '"]');
      var body = { username: username, extraStores: eEl ? Number(eEl.value) : 0, extraTextPacks: tEl ? Number(tEl.value) : 0, extraImagePacks: iEl ? Number(iEl.value) : 0 };
      if ([body.extraStores, body.extraTextPacks, body.extraImagePacks].some(function (n) { return !Number.isFinite(n) || n < 0 || n > 100 || Math.floor(n) !== n; })) { OPC.toastWarn('加购数量请填 0–100 的整数'); return; }
      OPC.guard(OPC.apiPostCtx('/api/admin/extra-stores', body, '设置加购额度')).then(function (res) {
        if (!res) return;
        var lim = res.limits || {};
        OPC.toastOk('已保存加购：店铺上限 ' + (lim.stores || '—') + '，文本额度 ' + (lim.textTokens || '—') + '，图片额度 ' + (lim.imageGenerations || '—'));
        loadAdmin();
      });
    });
    A('act.customs.channelConfig', function () {
      OPC.guard(OPC.apiGet('/api/customs/channel')).then(function (res) {
        if (!res || !res.ok) return;
        var cfg = res.config || {};
        var fmtJson = 'json';
        var modeOpts = [['manual', '人工/清单导出（默认）'], ['broker_http', '报关行 / 外综服网关'], ['single_window_http', '单一窗口 / 电子口岸网关']].map(function (x) { return '<option value="' + x[0] + '"' + ((cfg.mode || 'manual') === x[0] ? ' selected' : '') + '>' + x[1] + '</option>'; }).join('');
        var sigOpts = [['gateway', '由网关完成电子签名'], ['signer_http', '使用独立电子签名服务']].map(function (x) { return '<option value="' + x[0] + '"' + ((cfg.signatureMode || 'gateway') === x[0] ? ' selected' : '') + '>' + x[1] + '</option>'; }).join('');
        OPC.openModal({
          title: '平台管理 → 配置平台级报关 / 单一窗口授权通道', wide: true,
          body: '<div class="alert info" style="margin-bottom:10px"><span class="ico">i</span><div>这里保存的是平台级报关授权通道配置，仅用于实际申报主体（商家、物流公司、外贸公司或报关企业）授权的系统集成；平台自身不作为收发货人、报关企业、跨境电商交易平台或申报主体。保存后对全部入驻商家生效，各商家的报关批次仍按账号隔离。访问令牌只加密保存，不回显。</div></div>' +
            '<div class="form-grid c2">' +
            field('通道模式', '<select id="cu_ch_mode">' + modeOpts + '</select>') +
            field('报文格式', '<select id="cu_ch_format"><option value="xml"' + ((cfg.format || 'xml') === 'xml' ? ' selected' : '') + '>标准格式（XML）</option><option value="' + fmtJson + '"' + (cfg.format === fmtJson ? ' selected' : '') + '>简化数据格式</option></select>') +
            field('电子签名方式', '<select id="cu_ch_sig">' + sigOpts + '</select>') +
            field('数据交换平台编号 dxpId', '<input id="cu_ch_dxp" value="' + OPC.esc(cfg.dxpId || '') + '" maxlength="120">') +
            field('传输企业代码 copCode', '<input id="cu_ch_copcode" value="' + OPC.esc(cfg.copCode || '') + '" maxlength="120">') +
            field('传输企业名称 copName', '<input id="cu_ch_copname" value="' + OPC.esc(cfg.copName || '') + '" maxlength="120">') +
            '</div><div class="hint" style="margin:12px 0 6px">独立电子签名服务（选择上方“使用独立电子签名服务”时填写）</div>' +
            '<div class="form-grid c2">' +
            field('签名服务地址', '<input id="cu_ch_signer_url" value="' + OPC.esc(cfg.signerUrl || '') + '" placeholder="https://...">') +
            field('签名服务访问令牌', '<input id="cu_ch_signer_token" type="password" autocomplete="new-password" placeholder="' + (cfg.hasSignerToken ? '已加密保存，留空保持' : '只加密保存，不回显') + '">') +
            '</div><div class="hint" style="margin:12px 0 6px">报关行 / 外综服 / 物流授权网关（由实际申报主体或其授权服务商提供）</div>' +
            '<div class="form-grid c2">' +
            field('授权报关行网关地址', '<input id="cu_ch_broker_url" value="' + OPC.esc(cfg.brokerUrl || '') + '" placeholder="https://...">') +
            field('授权报关行访问令牌', '<input id="cu_ch_broker_token" type="password" autocomplete="new-password" placeholder="' + (cfg.hasBrokerToken ? '已加密保存，留空保持' : '只加密保存，不回显') + '">') +
            '</div><div class="hint" style="margin:12px 0 6px">实际申报主体授权的单一窗口 / 电子口岸网关</div>' +
            '<div class="form-grid c2">' +
            field('授权单一窗口网关地址', '<input id="cu_ch_sw_url" value="' + OPC.esc(cfg.singleWindowUrl || '') + '" placeholder="https://...">') +
            field('授权单一窗口访问令牌', '<input id="cu_ch_sw_token" type="password" autocomplete="new-password" placeholder="' + (cfg.hasSingleWindowToken ? '已加密保存，留空保持' : '只加密保存，不回显') + '">') +
            '</div><div id="cu_ch_err" class="alert" style="display:none;margin-top:10px"></div>',
          actions: [
            { label: '取消', kind: 'ghost' },
            { label: '保存平台报关授权通道配置', kind: 'primary', onClick: function (h) {
              var body = {
                mode: OPC.value('cu_ch_mode'), format: OPC.value('cu_ch_format'), signatureMode: OPC.value('cu_ch_sig'),
                dxpId: OPC.value('cu_ch_dxp'), copCode: OPC.value('cu_ch_copcode'), copName: OPC.value('cu_ch_copname'),
                signerUrl: OPC.value('cu_ch_signer_url'), signerToken: OPC.value('cu_ch_signer_token'),
                brokerUrl: OPC.value('cu_ch_broker_url'), brokerToken: OPC.value('cu_ch_broker_token'),
                singleWindowUrl: OPC.value('cu_ch_sw_url'), singleWindowToken: OPC.value('cu_ch_sw_token')
              };
              OPC.apiPostCtx('/api/customs/channel', body, '保存平台报关授权通道配置').then(function (r) {
                if (!r || !r.ok) return;
                h.close();
                OPC.toastOk('平台报关授权通道配置已保存并加密存储（平台不是申报主体）');
                loadPlatformServices();
              }).catch(function (e) {
                var box = document.getElementById('cu_ch_err');
                if (box) { box.style.display = 'block'; box.className = 'alert danger'; box.textContent = OPC.explain(e && e.code, e && e.msg); }
              });
            } }
          ]
        });
      });
    });
    A('act.admin.servicesRefresh', loadPlatformServices);
    A('act.admin.savebrand', function () {
      var body = {
        title: OPC.value('bg_title'), mark: OPC.value('bg_mark'),
        subtitle: OPC.value('bg_sub'), fullTitle: OPC.value('bg_full'),
        slogan: OPC.value('bg_slogan'), bottomLine: OPC.value('bg_bottom')
      };
      OPC.guard(OPC.apiPost('/api/admin/brand', body)).then(function (res) {
        if (!res) return;
        if (res.brand && OPC.applyBrand) OPC.applyBrand(res.brand);
        if (res.tagline && OPC.applyTagline) OPC.applyTagline(res.tagline);
        OPC.toastOk('已保存：新的名称与标语已经生效');
      });
    });

    // 负责人重置账号密码：独立账号模式发送找回邮件；旧本地模式生成临时密码
    A('act.admin.resetpwd', function (username) {
      OPC.openModal({
        title: '重置「' + username + '」的密码',
        body: '<div class="alert warn"><div>操作后该账号所有已登录设备会立刻下线，旧登录凭证失效，需要重新验证。</div></div>' +
          '<div class="hint" style="margin-top:10px">当前站点启用独立账号服务时，系统会提交找回密码邮件请求，由本人查收邮箱并设置新密码；未启用时才生成一次性临时密码。</div>',
        actions: [
          { label: '取消', kind: 'ghost' },
          {
            label: '确认执行', kind: 'danger', onClick: function (h) {
              h.close();
              OPC.guard(OPC.apiPostCtx('/api/admin/user/reset-password', { username: username }, '重置账号密码')).then(function (res) {
                if (!res) return;
                if (res.mode === 'supabase-email') {
                  OPC.openModal({
                    title: '找回密码请求已受理',
                    body: '<div class="alert info">已向 <b>' + OPC.esc(res.email || '') + '</b> 提交找回密码请求（受理不代表邮件已送达），并让该账号旧登录会话下线。</div>' +
                      '<div class="hint" style="margin-top:10px">请让对方查收邮箱（含垃圾邮件）里的重置链接设置自己的新密码。</div>'
                  });
                  loadAdmin();
                  return;
                }
                OPC.openModal({
                  title: '临时密码（只显示这一次）',
                  body: '<div class="alert warn">' +
                    '<div><b>账号：</b>' + OPC.esc(res.username) + '</div>' +
                    '<div style="margin-top:8px"><b>临时密码：</b></div>' +
                    '<div style="margin-top:4px;font-size:17px;letter-spacing:1px;user-select:all;word-break:break-all">' + OPC.esc(res.temporaryPassword) + '</div>' +
                    '</div>' +
                    '<div class="hint" style="margin-top:10px">' + OPC.esc(res.note) + '</div>' +
                    '<div class="hint">已让 ' + res.revokedSessions + ' 个已登录设备下线；作废旧找回码 ' + res.clearedResets + ' 条。关掉这个窗口后就看不到这串密码了。</div>'
                });
                loadAdmin();
              });
            }
          }
        ]
      });
    });
    /* 安全与备份 */
    A('act.sec.reload', loadAdminSecurity);
    A('act.mfa.setup', function () {
      OPC.guard(OPC.apiPost('/api/admin/mfa/setup', {})).then(function (r) {
        if (!r) return;
        var box = document.getElementById('mfa_setup_box');
        if (!box) return;
        box.innerHTML = '<div class="alert info"><b>第 1 步：把密钥加进手机验证器</b>' +
          '<div class="hint" style="margin-top:6px">打开 Google Authenticator / Microsoft Authenticator / 1Password，选“手动输入密钥”，粘贴下面这串：</div>' +
          '<div class="mono" style="font-size:16px;letter-spacing:2px;margin:8px 0;user-select:all;word-break:break-all">' + OPC.esc(r.secret) + '</div>' +
          '<div class="hint">也可以复制这个链接导入：<span class="mono" style="word-break:break-all">' + OPC.esc(r.otpauth) + '</span></div></div>' +
          '<div class="form-grid c2" style="margin-top:10px">' +
          field('第 2 步：输入手机上的 6 位动态码', '<input id="mfa_enable_code" inputmode="numeric" autocomplete="one-time-code" placeholder="6 位数字">') +
          field('操作', '<div class="row">' + btn('确认开启', 'act.mfa.enable', 'teal') + '</div>') +
          '</div>';
      });
    });
    A('act.mfa.enable', function () {
      var code = OPC.value('mfa_enable_code');
      if (!code) { OPC.toastWarn('请输入手机上的 6 位动态码'); return; }
      OPC.guard(OPC.apiPost('/api/admin/mfa/enable', { code: code })).then(function (r) {
        if (!r) return;
        OPC.openModal({
          title: '二次验证已开启：恢复码只显示这一次',
          body: '<div class="alert warn">手机丢了、换手机时，用下面任意一枚恢复码登录。请现在抄到离线的地方；关掉窗口后系统不再显示。</div>' +
            '<div class="mono" style="font-size:16px;line-height:1.9;margin-top:10px">' +
            (r.recoveryCodes || []).map(function (c) { return OPC.esc(c); }).join('<br>') + '</div>' +
            '<div class="hint" style="margin-top:10px">' + OPC.esc(r.note || '') + '</div>'
        });
        loadMfaBox();
      });
    });
    A('act.mfa.disable', function () {
      var pwd = document.getElementById('mfa_off_pwd') ? document.getElementById('mfa_off_pwd').value : '';
      var code = OPC.value('mfa_off_code');
      if (!pwd || !code) { OPC.toastWarn('当前密码和动态码/恢复码都要填'); return; }
      OPC.confirmDialog({ title: '关闭二次验证', message: '关闭后，仅凭密码就能登录平台负责人账号。确认关闭？', okText: '确认关闭' })
        .then(function (yes) {
          if (!yes) return;
          OPC.guard(OPC.apiPostCtx('/api/admin/mfa/disable', { password: pwd, code: code }, '关闭管理员二次验证')).then(function (r) {
            if (!r) return;
            OPC.toastOk('二次验证已关闭');
            loadMfaBox();
          });
        });
    });
    A('act.backup.run', function () {
      OPC.guard(OPC.apiPostCtx('/api/admin/backup/run', { reason: 'manual' }, '立即创建数据备份')).then(function (r) {
        if (!r) return;
        OPC.toastOk('备份好了：' + r.backup.dir + '（' + r.backup.fileCount + ' 个文件）');
        loadAdminSecurity();
      });
    });

    A('act.admin.savelegal', function () {
      var body = {
        companyName: OPC.value('cfg_company'), icpNo: OPC.value('cfg_icp'),
        contactEmail: OPC.value('cfg_legal_email'), domain: OPC.value('cfg_domain')
      };
      OPC.guard(OPC.apiPost('/api/admin/config', body)).then(function (res) {
        if (!res) return;
        var msg = document.getElementById('legal_msg');
        if (msg) {
          msg.classList.remove('hidden');
          msg.className = 'alert ok';
          msg.innerHTML = '备案信息已保存。登录页底部会显示公司主体、备案号与联系邮箱。';
        }
        if (res.config && OPC.applyLegal) OPC.applyLegal(res.config);
        if (typeof loadDashCompany === 'function' && document.getElementById('dash_company')) loadDashCompany();
        OPC.toastOk('备案信息已保存');
      });
    });

    A('act.admin.savecfg', function () {
      var sc = document.getElementById('cfg_strict');
      var body = { paymentNote: OPC.value('cfg_note') };
      var qrEl = document.getElementById('cfg_qr');
      if (qrEl) body.paymentQrUrl = qrEl.value;
      var pRaw = OPC.value('cfg_price'), mRaw = OPC.value('cfg_months');
      if (pRaw !== '') {
        if (!Number.isFinite(Number(pRaw)) || Number(pRaw) < 0) { OPC.toastWarn('价格要填非负数字，或留空'); return; }
        body.priceCny = Number(pRaw);
      }
      if (mRaw !== '') {
        if (!Number.isFinite(Number(mRaw)) || Number(mRaw) <= 0) { OPC.toastWarn('周期月数要填大于 0 的数字，或留空'); return; }
        body.periodMonths = Number(mRaw);
      }
      if (sc) body.strictChangeContext = !!sc.checked;
      OPC.guard(OPC.apiPost('/api/admin/config', body)).then(function (res) {
        if (!res) return;
        OPC.toastOk('已保存，商家可在 GLOBAL 等待开通页查看付款说明。');
      });
    });

    /* 经营数据体检 */
    A('act.eco.reload', function () { if (((OPC.session.user() || {}).role === 'superadmin')) loadEco(); loadBizHealth(); });
    A('act.eco.verify', function () {
      OPC.guard(OPC.apiPost('/api/system/hashchain/verify', {})).then(function (r) {
        if (!r) return;
        OPC.toast(r.ok ? ('记录完好，' + r.count + ' 条全部对得上') : ('记录有问题：第 ' + r.brokenAt + ' 条对不上（已查 ' + r.checked + ' 条），请点「修复记录」'), r.ok ? 'ok' : 'err');
        loadEco();
      });
    });
    A('act.eco.heal', function () {
      OPC.confirmDialog({ title: '修复操作记录', message: '会把记录的核对码重新连起来。原来的内容不会丢，只是让记录重新变得一致。要继续吗？', okText: '开始修复' })
        .then(function (yes) {
          if (!yes) return;
          OPC.guard(OPC.apiPost('/api/system/hashchain/heal', {})).then(function (r) {
            if (!r) return;
            OPC.toastOk('修好了 ' + r.healed + ' 条记录，请再点「检查记录有没有问题」确认');
            loadEco();
          });
        });
    });

    /* 自动跟单 */
    A('act.rpa.reload', loadRpa);
    A('act.rpa.run', function () {
      var input;
      try { input = JSON.parse(document.getElementById('rpa_input').value || '{}'); }
      catch (e) { OPC.toastWarn('下面的内容格式不对，请点刷新恢复成默认再试'); return; }
      // 用户在上方填的订单号优先写入，避免让他去改下面那段内容
      var orderNo = OPC.value('rpa_order');
      if (orderNo) input.orderNo = orderNo;
      OPC.guard(OPC.apiPost('/api/rpa/run', { type: OPC.value('rpa_type'), input: input })).then(function (res) {
        if (!res) return;
        var job = res.job || {};
        OPC.toast(res.ok ? ('做完了：' + job.id + '（' + ((job.steps || []).length) + ' 步）') : ('没做完：' + OPC.explain(res.code, res.msg)), res.ok ? 'ok' : 'err');
        loadRpa();
      });
    });

    /* 生意上下游 */
    A('act.nodes.reload', loadNodes);
    A('act.nodes.supply', function () {
      OPC.guard(OPC.apiPost('/api/nodes/supply/add', {
        product: OPC.value('nd_sp_product'), qtyAvailable: Number(OPC.value('nd_sp_qty') || 0),
        leadTimeDays: Number(OPC.value('nd_sp_lead') || 0), unitCostCny: Number(OPC.value('nd_sp_cost') || 0)
      })).then(function (res) {
        if (!res) return;
        OPC.toastOk('记好了：' + res.supply.id);
        loadNodes();
      });
    });
    A('act.nodes.order', function () {
      OPC.guard(OPC.apiPost('/api/nodes/order', {
        orderNo: OPC.value('nd_o_no'), qty: Number(OPC.value('nd_o_qty') || 0),
        amountUsd: Number(OPC.value('nd_o_amt') || 0), fxRate: Number(OPC.value('nd_o_fx') || 0),
        destCountry: OPC.value('nd_o_country'), weightKg: Number(OPC.value('nd_o_weight') || 0),
        listingId: OPC.value('nd_o_listing'), supplyId: OPC.value('nd_o_supply'),
        storeId: OPC.value('nd_o_store') || ''
      })).then(function (res) {
        if (!res) return;
        var rpa = res.rpa || {};
        if (rpa.ok) OPC.toastOk('这单记好了，后面的回款、报关、发货、扣库存都自动走完了');
        else OPC.toastWarn('这单记下了，但后面的自动步骤没走完：' + OPC.explain(null, rpa.msg) + '（可以到「自动跟单」看停在哪一步）');
        loadNodes();
      });
    });

    /* 文案润色 */
    A('act.ai.reload', loadAi);
    A('act.ai.run', function () {
      var id = OPC.value('ai_listing');
      if (!id) { OPC.toastWarn('请先选一个要润色的商品'); return; }
      OPC.guard(OPC.apiPost('/api/ai/enhance', {
        listingId: id, locale: OPC.value('ai_locale'), tone: OPC.value('ai_tone')
      })).then(function (res) {
        if (!res) return;
        var msg = document.getElementById('ai_msg');
        if (msg) {
          msg.classList.remove('hidden');
          msg.className = 'alert ' + (res.aiVerified ? 'ok' : 'info');
          msg.innerHTML = '<span class="ico">' + (res.aiVerified ? '✓' : 'i') + '</span><div>' +
            (res.aiVerified
              ? ('这次是真用了 AI（' + OPC.esc(res.model || '') + '），用掉 ' + ((res.usage && res.usage.totalTokens != null) ? res.usage.totalTokens : '?') +
                ' 字，花了 ' + ((res.costCny == null) ? '（没设置单价，算不出钱）' : res.costCny + ' 元'))
              : '还没接上 AI，这次是用固定模板改写的，改完也检查过能不能卖、够不够吸引人') +
            (res.aiRejected ? ('；⚠️ ' + OPC.esc(OPC.explain(null, res.aiRejected.reason))) : '') + '</div>';
        }
        var v = res.verification || {};
        var box = document.getElementById('ai_result');
        if (box) {
          box.innerHTML = '<div class="grid g2">' +
            '<div class="goods-box"><h3>改好的介绍</h3><pre class="code">' + OPC.esc(res.listing.title) + '</pre>' +
            '<pre class="code">' + OPC.esc(res.listing.desc) + '</pre>' +
            '<div>' + (res.listing.tags || []).map(function (t) { return '<span class="tag">' + OPC.esc(t) + '</span>'; }).join('') + '</div></div>' +
            '<div class="goods-box"><h3>检查结果</h3>' +
            '<div>能不能卖：' + (v.redline && v.redline.passed ? '<span class="pill ok">没问题</span>' : '<span class="pill no">有问题</span>') + '</div>' +
            '<div style="margin-top:6px">能不能被搜到：<b>' + ((v.seo && v.seo.score) || '-') + ' 分</b>（合格 ' + ((v.seo && v.seo.passed) || '-') + ' 项 / 不合格 ' + ((v.seo && v.seo.failed) || '-') + ' 项）</div>' +
            '<div class="hint" style="margin-top:8px">' + (v.seo ? OPC.esc((v.seo.items || []).filter(function (i) { return !i.pass; }).map(function (i) { return i.title || i.id; }).join('；')) : '—') + '</div>' +
            '</div></div>';
        }
        loadAi();
      });
    });

    /* 操作记录 */
    A('act.change.create', function () {
      var body = {
        title: OPC.value('ch_title'), why: OPC.value('ch_why'), impact: OPC.value('ch_impact'),
        author: (OPC.session.user() || {}).username || 'unknown'
      };
      if (!body.title || !body.why || !body.impact) { OPC.toastWarn('做了什么、为什么、影响到谁，三项都要填'); return; }
      OPC.guard(OPC.apiPost('/api/changes', body)).then(function (res) {
        if (!res) return;
        OPC.toastOk('已记下 ' + res.change.id);
        ['ch_title', 'ch_why', 'ch_impact'].forEach(function (id) { var e = document.getElementById(id); if (e) e.value = ''; });
        loadChanges();
      });
    });
    A('act.change.trace', function (id) {
      OPC.guard(OPC.apiGet('/api/changes/trace?id=' + encodeURIComponent(id))).then(function (r) {
        if (!r || !r.change) { OPC.toastWarn('没找到这条记录'); return; }
        var c = r.change;
        OPC.openModal({
          title: '这条记录 ' + c.id, wide: true,
          body: '<div style="font-size:14px;font-weight:700">' + OPC.esc(c.title) + '</div>' +
            '<div class="hint" style="margin:6px 0">为什么：' + OPC.esc(c.why) + '</div>' +
            '<div class="hint">影响到：' + OPC.esc(c.impact) + '</div>' +
            '<div class="hint">谁做的：' + OPC.esc(c.author) + ' · ' + (c.auto ? '系统自动记的' : '人写的') + ' · ' + OPC.esc(c.createdAt) + '</div>' +
            '<div class="table-wrap" style="margin-top:10px"><table class="dt"><thead><tr><th>记录编号</th><th>做了什么</th><th>时间</th></tr></thead><tbody>' +
            ((r.records || []).map(function (x) {
              return '<tr><td class="mono">' + OPC.esc(x.ref) + '</td><td>' + OPC.esc(x.writeId) + '</td><td class="mono">' + OPC.esc(x.at) + '</td></tr>';
            }).join('') || '<tr><td class="empty-cell" colspan="3">这条还没有牵扯到具体记录</td></tr>') + '</tbody></table></div>'
        });
      });
    });

    /* 学习与问答 */
    A('act.support.search', supSearch);
    A('act.support.open', supOpen);
    A('act.support.script', supScript);

    A('act.landing.reload', loadLanding);
    A('act.landing.new', function () { S.landing.selected = ''; lndRenderForm(); });
    A('act.landing.edit', function (id) { S.landing.selected = String(id || ''); lndRenderForm(); var box = document.getElementById('lnd_form'); if (box && box.scrollIntoView) box.scrollIntoView({ behavior: 'smooth' }); });
    A('act.landing.save', function () {
      var v = function (id) { var e = document.getElementById(id); return e ? String(e.value || '').trim() : ''; };
      var faqs = v('lnd_faqs').split(/\r?\n/).map(function (line) { var i = line.indexOf('|'); return i > 0 ? { q: line.slice(0, i).trim(), a: line.slice(i + 1).trim() } : null; }).filter(function (x) { return x && x.q && x.a; });
      var body = { id: S.landing.selected || undefined, templateSlug: v('lnd_tpl'), lang: v('lnd_lang'), brandName: v('lnd_brand'), publicSlug: v('lnd_slug'), title: v('lnd_title'), subtitle: v('lnd_subtitle'), imageUrl: v('lnd_image'), ctaLabel: v('lnd_cta_label'), ctaUrl: v('lnd_cta_url'), seoTitle: v('lnd_seo_title'), seoDescription: v('lnd_seo_desc'), faqs: faqs, shopDomain: v('lnd_shop') };
      OPC.apiPost('/api/landing/pages', body).then(function (r) {
        if (!r || !r.ok) { OPC.toastWarn((r && (r.msg || r.code)) || '保存失败'); return; }
        S.landing.selected = r.page.id;
        OPC.toastOk('落地页已保存');
        loadLanding();
      }).catch(function (e) { OPC.toastErr('保存落地页失败：' + ((e && (e.msg || e.message)) || '请稍后重试')); });
    });
    A('act.landing.publish_local', async function () {
      if (!S.landing.selected) { OPC.toastWarn('先保存落地页'); return; }
      var saved = lndSelected();
      if (!saved || S.landing.dirty) return OPC.toastWarn('请先保存改动，再确认发布。');
      if (!await OPC.confirmDialog({ title: '确认公开平台页面', message: '将公开已保存的「' + saved.title + '」，网址为 /l/' + saved.publicSlug + '。不会同步到 Shopify。', okText: '确认公开' })) return;
      OPC.apiPost('/api/landing/pages/publish-local', { id: saved.id }).then(function (r) {
        if (!r || !r.ok) { OPC.toastWarn((r && (r.msg || r.code)) || '发布失败'); return; }
        OPC.toastOk('已发布到平台页面：' + (r.url || ''));
        loadLanding();
      }).catch(function (e) { OPC.toastErr('发布失败：' + ((e && (e.msg || e.message)) || '请稍后重试')); });
    });
    A('act.landing.publish_shopify', async function () {
      if (!S.landing.selected) { OPC.toastWarn('先保存落地页'); return; }
      var shopEl = document.getElementById('lnd_shop');
      var shop = shopEl ? String(shopEl.value || '').trim() : '';
      if (!shop) { OPC.toastWarn('请填写 Shopify 店铺域名'); return; }
      var pubEl = document.getElementById('lnd_shop_publish');
      var publish = !!(pubEl && pubEl.checked);
      var saved = lndSelected();
      if (!saved || S.landing.dirty) return OPC.toastWarn('请先保存改动，再确认推送。');
      if (!await OPC.confirmDialog({ title: publish ? '确认发布到 Shopify' : '确认推送 Shopify 草稿', message: '目标：' + shop + ' · ' + saved.title + (publish ? '，将对买家公开。' : '，不会对买家公开。'), okText: publish ? '确认发布' : '推送草稿' })) return;
      OPC.apiPost('/api/landing/pages/publish-shopify', { id: saved.id, shopDomain: shop, publish: publish }).then(function (r) {
        if (!r || !r.ok) { OPC.toastWarn((r && (r.msg || r.code)) || '发布到 Shopify 失败'); return; }
        OPC.toastOk(r.shopify && r.shopify.isPublished ? '已发布到 Shopify：' + r.shopify.url : 'Shopify 草稿已保存，尚未公开。');
        loadLanding();
      }).catch(function (e) { OPC.toastErr('发布到 Shopify 失败：' + ((e && (e.msg || e.message)) || '请稍后重试')); });
    });
    A('act.landing.remove', function () {
      if (!S.landing.selected) return;
      OPC.confirmDialog({ title: '删除落地页', message: '删除后 /l/短名 页面将不可访问，确定删除吗？', okText: '确认删除', danger: true }).then(function (yes) {
        if (!yes) return;
        OPC.apiPost('/api/landing/pages/remove', { id: S.landing.selected }).then(function (r) {
          if (!r || !r.ok) { OPC.toastWarn((r && (r.msg || r.code)) || '删除失败'); return; }
          S.landing.selected = '';
          OPC.toastOk('已删除');
          loadLanding();
        }).catch(function (e) { OPC.toastErr('删除失败：' + ((e && (e.msg || e.message)) || '请稍后重试')); });
      });
    });
    A('act.dist.reload', loadDistribution);
    A('act.dist.create', function () {
      var v = function (id) { var e = document.getElementById(id); return e ? String(e.value || '').trim() : ''; };
      var channels = Array.prototype.slice.call(document.querySelectorAll('.dist_ch:checked')).map(function (x) { return x.value; });
      if (!v('dist_title')) { OPC.toastWarn('请填写内容标题'); return; }
      if (!channels.length) { OPC.toastWarn('至少选择一个分发渠道'); return; }
      var schedule = v('dist_at');
      if (schedule && !Number.isFinite(Date.parse(schedule))) return OPC.toastWarn('请填写有效的当地日期与时间。');
      OPC.apiPost('/api/distribution/create', { shopDomain: v('dist_shop'), sourceType: v('dist_type'), title: v('dist_title'), summary: v('dist_summary'), points: v('dist_points'), sourceUrl: v('dist_url'), campaign: v('dist_campaign'), scheduledAt: schedule ? new Date(schedule).toISOString() : '', channels: channels }).then(function (r) {
        if (!r || !r.ok) { OPC.toastWarn((r && (r.msg || r.code)) || '生成失败'); return; }
        OPC.toastOk('分发包已生成');
        loadDistribution();
      }).catch(function (e) { OPC.toastErr('生成分发包失败：' + ((e && (e.msg || e.message)) || '请稍后重试')); });
    });
    A('act.dist.copy', function (arg) {
      var p = String(arg || '').split('|'); var d = (S.dist.rows || []).filter(function (x) { return x.id === p[0]; })[0];
      var v = d && (d.variants || []).filter(function (x) { return x.channel === p[1]; })[0];
      if (!v) return;
      var text = v.text || '';
      if (v.title && text.indexOf(v.title) < 0) text = v.title + '\n' + text;
      var done = function () { OPC.apiPost('/api/distribution/update', { id: d.id, channel: v.channel, copied: true }).then(loadDistribution).catch(function () {}); };
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(function () { OPC.toastOk('已复制'); done(); }).catch(function () { global.prompt('请手动复制：', text); });
      else global.prompt('请手动复制：', text);
    });
    A('act.dist.edit', function (arg) {
      var p = String(arg || '').split('|'); var d = (S.dist.rows || []).filter(function (x) { return x.id === p[0]; })[0];
      var v = d && (d.variants || []).filter(function (x) { return x.channel === p[1]; })[0];
      if (!d || !v) return;
      var limit = v.channel === 'x' ? 280 : 5000;
      OPC.openModal({
        title: '编辑 ' + (v.label || v.channel) + ' 文案',
        wide: true,
        body: '<p class="hint">修改后会清除已复制/已发布状态，发布前请重新核对事实与链接。最多 ' + limit + ' 字符。</p>' +
          '<textarea id="dist_edit_text" rows="10" maxlength="' + limit + '" style="width:100%;padding:10px;border:1px solid var(--line);border-radius:8px">' + OPC.esc(v.text || '') + '</textarea>' +
          '<div id="dist_edit_msg" class="hint" role="status"></div>',
        actions: [
          { label: '取消', kind: 'ghost' },
          { label: '保存文案', kind: 'primary', onClick: function (h) {
            var text = OPC.value('dist_edit_text');
            if (!text) { OPC.toastWarn('文案不能为空'); return; }
            OPC.apiPost('/api/distribution/update', { id: d.id, channel: v.channel, text: text }).then(function (r) {
              if (!r || !r.ok) { OPC.toastWarn((r && (r.msg || r.code)) || '保存失败'); return; }
              h.close(); OPC.toastOk('文案已更新'); loadDistribution();
            }).catch(function (e) { OPC.toastErr('保存失败：' + ((e && (e.msg || e.message)) || '请稍后重试')); });
          } }
        ]
      });
    });
    A('act.dist.published', function (arg) {
      var p = String(arg || '').split('|'); var d = (S.dist.rows || []).filter(function (x) { return x.id === p[0]; })[0];
      if (!d) return;
      OPC.openModal({
        title: '标记为已发布',
        body: '<p class="hint">请粘贴你实际发布后的公开加密网址；系统不会自动发布到第三方账号，也不会伪造链接。</p>' +
          '<div class="field"><label>已发布链接（公开加密网址）</label><input id="dist_pub_url" placeholder="https://..."></div>' +
          '<div id="dist_pub_msg" class="hint" role="status"></div>',
        actions: [
          { label: '取消', kind: 'ghost' },
          { label: '确认标记', kind: 'primary', onClick: function (h) {
            var url = OPC.value('dist_pub_url');
            if (!/^https:\/\/[^\s]+$/i.test(url)) { OPC.toastWarn('请填写公开加密网址'); return; }
            OPC.apiPost('/api/distribution/update', { id: d.id, channel: p[1], status: 'published', externalUrl: url }).then(function (r) {
              if (!r || !r.ok) { OPC.toastWarn((r && (r.msg || r.code)) || '更新失败'); return; }
              h.close(); OPC.toastOk('已标记发布');
              loadDistribution();
            }).catch(function (e) { OPC.toastErr('更新失败：' + ((e && (e.msg || e.message)) || '请稍后重试')); });
          } }
        ]
      });
    });
    A('act.dist.remove', function (id) {
      OPC.confirmDialog({ title: '删除分发包', message: '确定删除这个分发包吗？', okText: '确认删除', danger: true }).then(function (yes) {
        if (!yes) return;
        OPC.apiPost('/api/distribution/remove', { id: id }).then(function (r) {
          if (r && r.ok) { OPC.toastOk('已删除'); loadDistribution(); }
        }).catch(function (e) { OPC.toastErr('删除失败：' + ((e && (e.msg || e.message)) || '请稍后重试')); });
      });
    });
    A('act.apps.load', function () { loadStoreApps(OPC.value('st_apps_shop')); });
    A('act.apps.status', function (arg) {
      var p = String(arg || '').split('|');
      OPC.apiPost('/api/apps/recommendations/status', { shopDomain: p[0], appId: p[1], status: p[2] }).then(function (r) {
        if (!r || !r.ok) { OPC.toastWarn((r && (r.msg || r.code)) || '更新失败'); return; }
        loadStoreApps(p[0]);
      }).catch(function (e) { OPC.toastErr('更新失败：' + ((e && (e.msg || e.message)) || '请稍后重试')); });
    });

    A('logout', function () { Shell.logout(); });
    A('cmd.open', function () { Shell.openCommand(); });
  }

  function customsState(id, kind) {
    OPC.guard(OPC.apiPost('/api/customs/' + (kind === 'submit' ? 'submit' : 'release'), { id: id })).then(function (res) {
      if (!res) return;
      OPC.toastOk('已记下（这只是你自己的标记，不是官方结果）');
      loadCustoms();
    });
  }

  function customsExternal(id, kind) {
    OPC.apiPost('/api/customs/' + (kind === 'retry' ? 'retry' : 'declare'), { id: id }).then(function (res) {
      if (!res || !res.ok) return;
      OPC.toastOk('已取得官方回执：' + (res.officialReceiptNo || '') + '（状态以回执为准）');
      loadCustoms();
    }).catch(function (e) {
      var hint = e && e.data && e.data.hint ? ' ' + e.data.hint : '';
      OPC.toastErr(OPC.explain(e && e.code, e && e.msg) + hint);
      loadCustoms();
    });
  }

  function priceNumberOf(L) {
    var raw = (L.input && L.input.price) || L.priceUsd || L.price;
    var n = Number(String(raw == null ? '' : raw).replace(/[^0-9.]/g, ''));
    return Number.isFinite(n) && n > 0 ? n : undefined;
  }

  function saveListing(L, src) {
    if (!L || !L.title) { OPC.toastWarn('没有可保存的内容'); return; }
    return OPC.apiPost('/api/listing/save', {
      title: L.title, desc: L.desc, metaTitle: L.metaTitle || '', metaDescription: L.metaDescription || '', tags: L.tags || [], type: L.type || '',
      material: (L.facts && L.facts.material) || L.material || '',
      craft: (L.facts && L.facts.craft) || L.craft || '',
      size: L.size || '', use: (L.facts && L.facts.use) || L.use || '',
      region: (L.facts && L.facts.region) || L.region || '',
      bullets: L.bullets || [], facts: L.facts || null,
      priceUsd: priceNumberOf(L), source: src || 'factory',
      storeId: OPC.value('s_store') || '',
      shopifyHandle: L.shopifyHandle || '', shopifySku: L.shopifySku || '',
      shopifyVariants: L.shopifyVariants || [], shopifyImages: L.shopifyImages || []
    }).then(function (res) {
      if (res && res.listing) {
        L.id = res.listing.id;
        L.contentHash = res.listing.contentHash;
        L.priceUsd = res.listing.priceUsd;
      }
      OPC.toastOk('已存进商品库，只有你自己看得到');
      return res;
    }).catch(function (e) {
      OPC.toastErr('没存上：' + OPC.explain(e.code, e.msg));
      throw e;
    });
  }

  /* ---------------------------------------------------------
     选品诊断：只算账，不接平台数据
     --------------------------------------------------------- */
  function viewSelect(host) {
    host.innerHTML = pageHead('选品诊断',
      '把成本、售价和目标平台填进去，先算清楚这个品值不值得做。报告只基于你填的信息，不冒充平台数据。',
      '<button type="button" class="btn ghost" id="sel_print">打印 / 另存 PDF</button>');

    host.appendChild(el('div',
      '<div class="card"><header><h2>① 先填这几个数</h2>' +
      '<span class="desc">费率请照平台账单填。系统不内置固定费率，也不替你编销量或竞争数据。</span></header>' +
      '<div class="body">' +
      '<div class="grid g3">' +
      field('产品 / 品类', input('sel_product', '例如：牦牛绒围巾'), '', '') +
      field('目标市场', select('sel_market', [['us','美国'],['eu','欧盟'],['sea','东南亚'],['me','中东'],['jp','日本'],['other','其他市场']]), '', '') +
      field('平台', select('sel_platform', [['amazon','亚马逊'],['shopify','独立站'],['shopee','Shopee'],['tiktok','TikTok Shop'],['etsy','Etsy'],['other','其他平台']]), '佣金各品类不同，按账单填', '') +
      '</div>' +
      '<div class="hint" style="margin:2px 0 10px">亚马逊官方口径：佣金按品类，多数 8%–15%，最低 $0.30；Etsy / Shopee / TikTok 各国差异大，必须按卖家中心账单填。官方链接见报告底部。</div>' +
      '<div class="grid g3">' +
      field('售价（美元/件）', input('sel_price', '例如：39', 'number'), '', '') +
      field('采购成本（人民币/件）', input('sel_cost', '例如：45', 'number'), '', '') +
      field('头程 + 物流（人民币/件）', input('sel_logistics', '例如：38', 'number'), '不确定就先按现在的快递价填', '') +
      field('汇率（人民币兑美元）', input('sel_fx', '例如：7.2', 'number'), '按你实际结汇价填，不是系统预设', '') +
      field('平台佣金 %', input('sel_commission', '例如：15', 'number'), '必填；填 15 表示 15%', '') +
      field('支付手续费 %', input('sel_payment', '例如：3', 'number'), '信用卡/收款通道费，没有就填 0', '') +
      field('支付固定费（美元/单）', input('sel_payment_fixed', '例如：0.25', 'number'), '没有就填 0', '') +
      field('广告费占售价 %', input('sel_ad', '例如：8', 'number'), '按你的投放计划填，没有就填 0', '') +
      field('退货/售后预留 %', input('sel_return', '例如：3', 'number'), '按历史或计划填，没有就填 0', '') +
      field('目标毛利率 %', input('sel_target', '30', 'number'), '你的经营红线，可改；不是平台标准', '') +
      '</div>' +
      '<div class="grid g3" style="margin-top:10px">' +
      field('你判断的竞争程度', select('sel_competition', [['low','低'],['medium','中'],['high','高'],['unknown','不清楚']]), '这是你的判断，不是平台数据', '') +
      field('合规风险', select('sel_compliance', [['none','没有特殊要求'],['battery','含电池 / 带电'],['food','食品 / 食品接触'],['cosmetic','化妆品 / 护肤'],['children','儿童 / 婴幼儿'],['religious','宗教 / 文化敏感'],['other','其他（我再核实）']]), '', '') +
      '</div>' +
      '<div style="margin-top:14px"><button type="button" class="btn primary" id="sel_run">生成诊断报告</button>' +
      '<span class="hint" style="margin-left:10px">报告会列出每个数字的来源和“没有算进去的东西”。</span></div></div></div>'));

    host.appendChild(el('div',
      '<div class="card"><header><h2>② 诊断结果</h2>' +
      '<span class="desc">先看结论，再看每一项为什么。</span></header>' +
      '<div class="body" id="sel_report"><div class="empty">还没有报告。填完上面的数，点“生成诊断报告”。</div></div></div>'));

    var printBtn = document.getElementById('sel_print');
    if (printBtn) printBtn.addEventListener('click', function () { window.print(); });
    var run = document.getElementById('sel_run');
    if (run) run.addEventListener('click', function () {
      function rate(id) {
        var v = OPC.value(id);
        return v === '' ? undefined : Number(v) / 100;
      }
      var body = {
        product: OPC.value('sel_product'),
        market: OPC.value('sel_market'),
        platform: OPC.value('sel_platform'),
        priceUsd: OPC.value('sel_price'),
        costCny: OPC.value('sel_cost'),
        logisticsCny: OPC.value('sel_logistics') || 0,
        fx: OPC.value('sel_fx'),
        commissionRate: rate('sel_commission'),
        paymentRate: rate('sel_payment') || 0,
        paymentFixedUsd: OPC.value('sel_payment_fixed') || 0,
        adRate: rate('sel_ad') || 0,
        returnRate: rate('sel_return') || 0,
        targetMargin: rate('sel_target') === undefined ? 0.3 : rate('sel_target'),
        competition: OPC.value('sel_competition') || 'unknown',
        compliance: OPC.value('sel_compliance') || 'none'
      };
      if (!String(body.product || '').trim()) { OPC.toastWarn('先填产品/品类'); return; }
      if (!String(body.fx || '').trim()) { OPC.toastWarn('先填汇率'); return; }
      if (body.commissionRate === undefined) { OPC.toastWarn('先按平台账单填佣金比例'); return; }
      run.disabled = true;
      run.textContent = '正在算…';
      OPC.apiPost('/api/select/diagnose', body).then(function (r) {
        renderSelectReport(r);
      }).catch(function (e) {
        OPC.toastErr('没算成：' + OPC.explain(e.code, e.msg));
      }).then(function () {
        run.disabled = false;
        run.textContent = '生成诊断报告';
      });
    });
  }

  function pctText(n) { return Math.round(Number(n || 0) * 1000) / 10 + '%'; }
  function usd(n) { return n == null ? '—' : '$' + Number(n).toFixed(2); }

  function renderSelectReport(r) {
    var box = document.getElementById('sel_report');
    if (!box) return;
    if (!r || !r.ok) { box.innerHTML = '<div class="empty">' + OPC.esc((r && r.msg) || '没有拿到报告') + '</div>'; return; }
    var c = r.calc, v = r.verdict || {}, inp = r.input || {};
    var color = v.level === 'go' ? '#1d7a46' : (v.level === 'cautious' ? '#b45309' : '#b91c1c');
    var bg = v.level === 'go' ? '#eef8f1' : (v.level === 'cautious' ? '#fdf6ea' : '#fdeeee');
    var html = '';
    html += '<div style="border-left:4px solid ' + color + ';background:' + bg + ';padding:12px 14px;border-radius:8px;margin-bottom:14px">' +
      '<b style="color:' + color + '">' + OPC.esc(v.label || '') + '</b>' +
      '<div style="margin-top:4px;font-size:13px">' + OPC.esc(v.summary || '') + '</div></div>';

    html += '<div class="grid g4">' +
      kpi('单件毛利', usd(c.gross_profit_usd), '扣完货、运费、佣金、支付、广告和退货预留') +
      kpi('毛利率', pctText(c.gross_margin), '目标红线 ' + pctText(inp.target_margin)) +
      kpi('保本售价', usd(c.break_even_price_usd), '低于这个价就亏') +
      kpi('达到目标毛利所需售价', usd(c.target_price_usd), '按你填的费率和目标毛利') +
      '</div>';

    html += '<div style="margin-top:16px"><b>这笔账怎么算的</b>' +
      '<div class="hint" style="margin-top:6px">售价 ' + usd(c.revenue_usd) +
      ' − 货款 ' + usd(c.product_cost_usd) +
      ' − 运费 ' + usd(c.logistics_usd) +
      ' − 平台佣金 ' + usd(c.commission_usd) +
      ' − 支付手续费 ' + usd(c.payment_usd) +
      ' − 广告 ' + usd(c.ad_usd) +
      ' − 退货预留 ' + usd(c.returns_usd) +
      ' = ' + usd(c.gross_profit_usd) + '</div>' +
      '<div class="hint" style="margin-top:4px">要同时达到 ' + pctText(inp.target_margin) + ' 毛利：售价至少 ' + usd(c.target_price_usd) +
      '，或把“货款+运费”压到 ' + usd(c.max_product_cost_usd) + ' 以内。</div></div>';

    html += '<div style="margin-top:16px"><b>敏感度：哪个数变一点会怎样</b>' +
      '<table style="width:100%;border-collapse:collapse;margin-top:8px;font-size:13px">' +
      '<thead><tr style="text-align:left;color:#7a6a58"><th style="padding:6px 8px">情形</th><th style="padding:6px 8px">单件毛利</th><th style="padding:6px 8px">毛利率</th></tr></thead><tbody>' +
      (r.sensitivity || []).map(function (s) {
        var isWorst = s.key === 'worst';
        return '<tr style="border-top:1px solid #eee' + (isWorst ? ';background:#fdf6ea' : '') + '">' +
          '<td style="padding:6px 8px">' + OPC.esc(s.label) + '</td>' +
          '<td style="padding:6px 8px">' + usd(s.gross_profit) + '</td>' +
          '<td style="padding:6px 8px">' + pctText(s.margin) + '</td></tr>';
      }).join('') + '</tbody></table></div>';

    html += '<div style="margin-top:16px"><b>逐项检查</b>';
    (r.checks || []).forEach(function (x) {
      var col = x.level === 'ok' ? '#1d7a46' : (x.level === 'warn' ? '#b45309' : '#b91c1c');
      var mark = x.level === 'ok' ? '✓' : (x.level === 'warn' ? '!' : '×');
      html += '<div style="display:flex;gap:10px;padding:9px 0;border-bottom:1px solid #eee">' +
        '<span style="color:' + col + ';font-weight:700;width:16px">' + mark + '</span>' +
        '<div><b>' + OPC.esc(x.title) + '</b><div class="hint" style="margin-top:2px">' + OPC.esc(x.detail) + '</div></div></div>';
    });
    html += '</div>';

    html += '<div style="margin-top:16px"><b>下一步</b><div style="margin-top:8px">' +
      (r.next_steps || []).map(function (s) {
        return '<button type="button" class="btn" data-select-view="' + OPC.esc(s.view) + '" style="margin:0 8px 8px 0">' + OPC.esc(s.label) + '</button>';
      }).join('') + '</div></div>';

    html += '<div style="margin-top:16px;font-size:12px;color:#7a6a58"><b>依据与口径</b>' +
      '<div style="margin-top:4px">' + OPC.esc(r.method || '') + '</div>' +
      '<div style="margin-top:8px"><b>官方参考</b></div>' +
      (r.references || []).map(function (x) {
        var link = x.url ? ' <a href="' + OPC.esc(x.url) + '" target="_blank" rel="noopener">查看官方页</a>' : '';
        return '<div style="margin-top:4px">· ' + OPC.esc(x.label) + '：' + OPC.esc(x.note) + link + '</div>';
      }).join('') +
      '<div style="margin-top:8px"><b>这份报告没有算进去</b></div>' +
      (r.data_gaps || []).map(function (g) { return '<div style="margin-top:4px">· ' + OPC.esc(g) + '</div>'; }).join('') +
      '</div>';

    box.innerHTML = html;
    box.querySelectorAll('[data-select-view]').forEach(function (b) {
      b.addEventListener('click', function () { Shell.navigate(b.getAttribute('data-select-view')); });
    });
  }

  /* ---------------------------------------------------------
     装配
     --------------------------------------------------------- */
  /* ---------------------------------------------------------
     经营流程：商品档案 → 询价 → 报价 → 确认 / 变更
     --------------------------------------------------------- */
  function flowLines(text) {
    return String(text || '').split(/\r?\n/).map(function (x) { return x.trim(); }).filter(Boolean);
  }
  function flowSkus(text) {
    return flowLines(text).map(function (line) {
      var parts = line.split('|');
      var head = parts[0].split('=');
      return { id: (head[0] || '').trim(), name: (head[1] || head[0] || '').trim(), attributes: { color: (parts[1] || '').trim() } };
    }).filter(function (x) { return x.id && x.name; });
  }
  function flowFacts(text) {
    return flowLines(text).map(function (line) {
      var p = line.split('|');
      var kv = p[0].split('=');
      return {
        skuId: '*', key: (kv[0] || '').trim(), value: (kv[1] || '').trim(),
        source: (p[1] || '').trim(), evidenceId: (p[2] || '').trim(), validTo: (p[3] || '').trim() || null,
      };
    }).filter(function (x) { return x.key && x.value; });
  }
  function flowCreateCard(prefix, title, skuHint, factHint) {
    return card(title, '资料不完整不会被系统自动补；缺来源/证据会标人工确认。',
      '<div class="form-grid c2">' +
      field('商品名称', input(prefix + '_name', '如：收纳盒')) +
      field('规格（每行：编号=名称|颜色）', '<textarea id="' + prefix + '_skus" rows="3" placeholder="' + OPC.esc(skuHint || '编号=名称|颜色') + '"></textarea>') +
      field('商品资料（每行：项目=内容|来源|证据编号|有效期）', '<textarea id="' + prefix + '_facts" rows="4" placeholder="' + OPC.esc(factHint || '项目=内容|来源|证据编号|有效期') + '"></textarea>', '', 2) +
      '</div><div class="row" style="margin-top:10px"><button type="button" class="btn primary" data-flow="create" data-prefix="' + prefix + '">保存商品档案</button></div>' +
      '<div id="' + prefix + '_create_out" class="hint" style="margin-top:8px"></div>');
  }
  function flowProductSelect(prefix) {
    return '<label>选择商品<select id="' + prefix + '_product"></select></label>';
  }
  function flowLoadProducts(prefix, cb) {
    OPC.apiGet('/api/flow/products').then(function (r) {
      var sel = document.getElementById(prefix + '_product');
      if (!sel) return;
      var list = (r && r.products) || [];
      sel.innerHTML = list.length ? list.map(function (p) {
        return '<option value="' + OPC.esc(p.id) + '">' + OPC.esc(p.name) + '（' + OPC.esc(p.version || 1) + ' 版）</option>';
      }).join('') : '<option value="">还没有商品档案</option>';
      if (cb) cb(list);
    }).catch(function (e) { OPC.toastErr('读取商品失败：' + (e && (e.msg || e.message) || '请稍后重试')); });
  }
  function flowBindCreate(prefix) {
    var b = document.querySelector('[data-flow="create"][data-prefix="' + prefix + '"]');
    if (!b) return;
    b.onclick = function () {
      var name = (document.getElementById(prefix + '_name').value || '').trim();
      var skus = flowSkus(document.getElementById(prefix + '_skus').value);
      var facts = flowFacts(document.getElementById(prefix + '_facts').value);
      if (!name || !skus.length) { OPC.toastWarn('商品名称和至少一个规格必须填'); return; }
      OPC.apiPost('/api/flow/products', { name: name, skus: skus, facts: facts }).then(function (r) {
        var out = document.getElementById(prefix + '_create_out');
        if (!r || !r.ok) { out.innerHTML = '<span style="color:#b3261e">未保存：' + OPC.esc((r && (r.code || r.msg)) || '') + '</span>'; return; }
        out.innerHTML = '<span style="color:#15803d">已保存商品档案：' + OPC.esc(r.product.name) + '（' + OPC.esc(r.product.id) + '）</span>';
        flowLoadProducts(prefix);
      }).catch(function (e) { OPC.toastErr('保存失败：' + (e && (e.msg || e.message) || '请稍后重试')); });
    };
  }
  function flowCreateProductHtml(prefix, skuHint, factHint) {
    return flowCreateCard(prefix, '先建商品档案', skuHint, factHint);
  }
  function flowPrintQuote(q) {
    var w = window.open('', '_blank');
    if (!w) { OPC.toastWarn('浏览器拦截了新窗口，请允许弹窗后重试'); return; }
    var rows = (q.lines || []).map(function (x) {
      return '<tr><td>' + OPC.esc(x.name) + '</td><td>' + OPC.esc(x.color || '') + '</td><td>' + OPC.esc(x.qty) + '</td><td>' + OPC.esc(x.unitPrice) + '</td><td>' + OPC.esc(x.lineTotal) + '</td></tr>';
    }).join('');
    w.document.write('<!doctype html><title>报价单</title><body style="font-family:Arial,sans-serif;padding:32px"><h1>报价单</h1><p>编号：' + OPC.esc(q.quoteId) + ' · 版本：' + OPC.esc(q.version) + ' · 状态：' + OPC.esc(q.status) + '</p><table border="1" cellpadding="8" cellspacing="0" style="border-collapse:collapse;width:100%"><thead><tr><th>商品</th><th>颜色</th><th>数量</th><th>单价</th><th>小计</th></tr></thead><tbody>' + rows + '</tbody></table><p>合计数量：' + OPC.esc(q.totals.qty) + ' · 箱数：' + OPC.esc(q.totals.cartons) + ' · 金额：' + OPC.esc(q.totals.subtotal) + ' ' + OPC.esc(q.totals.currency || '') + '</p><p style="color:#666">未确认的兼容条件不写入正式报价；本页可打印或另存为 PDF。</p></body>');
    w.document.close(); w.focus(); setTimeout(function () { w.print(); }, 300);
  }
  function flowDownloadJson(name, obj) {
    var blob = new Blob([JSON.stringify(obj, null, 2)], { type: 'application/json' });
    var a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click(); a.remove();
  }
  function viewFlowYiwu(host) {
    host.innerHTML = pageHead('义乌：报价流程', '适合多颜色、混装、反复改数量/包装的小商品报价。所有资料先确认，再出报价。', '') +
      flowCreateProductHtml('fy', 'red=红色收纳盒|红\nblue=蓝色收纳盒|蓝', '材质=PP|供应商资料表|EV-001|2027-12-31\n起订量=300|供应商确认|EV-002|2027-12-31\n箱规=60|供应商确认|EV-003|2027-12-31') +
      card('1. 询价拆解', '先看买方条件缺什么、和商品资料冲突什么。', '<div class="form-grid c3">' + flowProductSelect('fy') +
        field('红色数量', input('fy_qty_red', '200', 'number')) + field('蓝色数量', input('fy_qty_blue', '200', 'number')) +
        field('允许混装', '<label><input id="fy_mix" type="checkbox" checked> 允许混装</label>') +
        field('箱规', input('fy_carton', '60', 'number')) + field('起订量', input('fy_moq', '300', 'number')) +
        field('贸易条件', input('fy_incoterm', 'FOB')) + field('目的地', input('fy_dest', 'US')) + field('币种', input('fy_currency', 'USD')) +
        '</div><div class="row" style="margin-top:10px"><button type="button" class="btn primary" id="fy_inq">拆解询价</button></div><div id="fy_inq_out" class="hint" style="margin-top:8px"></div>') +
      card('2. 配置报价', '混装、包装、箱规、起订量都确认后再出报价。', '<div class="form-grid c3">' +
        field('单价', input('fy_price', '12', 'number')) + field('包装费/件', input('fy_pack', '0.5', 'number')) +
        field('有效期（天）', input('fy_days', '7', 'number')) + '</div>' +
        '<div class="row" style="margin-top:10px"><button type="button" class="btn primary" id="fy_quote">生成报价</button></div><div id="fy_quote_out" class="hint" style="margin-top:8px"></div>') +
      card('3. 买方确认', '记录买方接受、修改或拒绝；修改不覆盖旧版。', '<div class="form-grid c3">' +
        field('买方', input('fy_buyer', '义乌客户')) + field('确认结果', '<select id="fy_decision"><option value="accept">接受</option><option value="revise">要修改</option><option value="partial">部分接受</option><option value="reject">拒绝</option></select>') +
        field('说明', input('fy_note', '如：蓝色改 300')) + '</div>' +
        '<div class="row" style="margin-top:10px"><button type="button" class="btn primary" id="fy_ack">记录确认</button></div><div id="fy_ack_out" class="hint" style="margin-top:8px"></div>');
    flowBindCreate('fy'); flowLoadProducts('fy');
    var st = { inquiryId: '', quoteId: '', quoteVersion: null };
    document.getElementById('fy_inq').onclick = function () {
      var productId = document.getElementById('fy_product').value;
      if (!productId) { OPC.toastWarn('先建商品档案'); return; }
      var items = [];
      var rq = OPC.num('fy_qty_red'); if (rq > 0) items.push({ skuId: 'red', color: '红', qty: rq });
      var bq = OPC.num('fy_qty_blue'); if (bq > 0) items.push({ skuId: 'blue', color: '蓝', qty: bq });
      OPC.apiPost('/api/flow/inquiries', {
        productId: productId, items: items, mix: document.getElementById('fy_mix').checked,
        cartonQty: OPC.num('fy_carton'), moq: OPC.num('fy_moq'),
        incoterm: document.getElementById('fy_incoterm').value, destination: document.getElementById('fy_dest').value, currency: document.getElementById('fy_currency').value,
      }).then(function (r) {
        var out = document.getElementById('fy_inq_out');
        if (!r || !r.ok) { out.innerHTML = '<span style="color:#b3261e">拆解失败：' + OPC.esc((r && (r.code || r.msg)) || '') + '</span>'; return; }
        st.inquiryId = r.inquiry.id;
        out.innerHTML = '<b>' + OPC.esc(r.inquiry.status) + '</b> · 缺 ' + (r.inquiry.missing || []).length + ' 项 · 冲突 ' + (r.inquiry.conflicts || []).length + ' 项<br>' +
          (r.inquiry.conflicts || []).map(function (x) { return '冲突：' + OPC.esc(x); }).join('<br>') +
          (r.inquiry.questions || []).map(function (x) { return '<br>待确认：' + OPC.esc(x); }).join('');
      }).catch(function (e) { OPC.toastErr('询价失败：' + (e && (e.msg || e.message) || '请稍后重试')); });
    };
    document.getElementById('fy_quote').onclick = function () {
      var productId = document.getElementById('fy_product').value;
      if (!productId || !st.inquiryId) { OPC.toastWarn('先拆解询价'); return; }
      OPC.apiPost('/api/flow/quotes', {
        productId: productId, inquiryId: st.inquiryId,
        pricing: { unitPrice: OPC.num('fy_price'), packagingFeePerUnit: OPC.num('fy_pack'), cartonQty: OPC.num('fy_carton'), moq: OPC.num('fy_moq'), currency: document.getElementById('fy_currency').value, validDays: OPC.num('fy_days') },
        compatibility: [{ key: '颜色', confirmed: true }],
      }).then(function (r) {
        var out = document.getElementById('fy_quote_out');
        if (!r || !r.ok) { out.innerHTML = '<span style="color:#b3261e">报价未生成：' + OPC.esc((r && (r.code || r.msg)) || '') + '</span>'; return; }
        st.quoteId = r.quote.quoteId; st.quoteVersion = r.quote.version;
        out.innerHTML = '<b>' + OPC.esc(r.quote.status) + '</b> · ' + OPC.esc(r.quote.totals.qty) + ' 件 · ' + OPC.esc(r.quote.totals.cartons) + ' 箱 · 合计 ' + OPC.esc(r.quote.totals.subtotal) + ' ' + OPC.esc(r.quote.totals.currency || '') + '<br>' +
          (r.quote.conflicts || []).map(function (x) { return '冲突：' + OPC.esc(x); }).join('<br>') +
          '<div style="margin-top:8px"><button type="button" class="btn" id="fy_pdf">打印 / 另存 PDF</button>' + (r.quote.confirmUrl ? ' <button type="button" class="btn" id="fy_link">复制买方确认链接</button>' : '') + '</div>';
        var pb = document.getElementById('fy_pdf'); if (pb) pb.onclick = function () { flowPrintQuote(r.quote); };
        var lb = document.getElementById('fy_link'); if (lb) lb.onclick = function () { var u = location.origin + (r.quote.confirmUrl || ''); if (!u) { OPC.toastWarn('未生成确认链接'); return; } if (navigator.clipboard) navigator.clipboard.writeText(u).then(function(){OPC.toastOk('确认链接已复制');}).catch(function(){window.prompt('复制这个链接给买方：',u);}); else window.prompt('复制这个链接给买方：',u); };
      }).catch(function (e) { OPC.toastErr('报价失败：' + (e && (e.msg || e.message) || '请稍后重试')); });
    };
    document.getElementById('fy_ack').onclick = function () {
      if (!st.quoteId) { OPC.toastWarn('先生成报价'); return; }
      OPC.apiPost('/api/flow/acceptances', { quoteId: st.quoteId, quoteVersion: st.quoteVersion || 1, buyer: document.getElementById('fy_buyer').value, decision: document.getElementById('fy_decision').value, note: document.getElementById('fy_note').value })
        .then(function (r) {
          var out = document.getElementById('fy_ack_out');
          out.innerHTML = r && r.ok ? '<span style="color:#15803d">已记录：' + OPC.esc(r.record.decision) + ' · ' + OPC.esc(r.next || '') + '</span><div style="margin-top:8px"><button type="button" class="btn" id="fy_evidence">下载交付证据包</button></div>' : '<span style="color:#b3261e">记录失败</span>';
          var eb = document.getElementById('fy_evidence'); if (eb) eb.onclick = function () { flowDownloadJson('交付证据包-' + r.record.quoteId + '.json', { quoteId: r.record.quoteId, quoteVersion: r.record.quoteVersion, buyer: r.record.buyer, decision: r.record.decision, acceptedAt: r.record.acceptedAt, evidence: r.record.evidence, pack: r.record.evidencePack }); };
        }).catch(function (e) { OPC.toastErr('确认失败：' + (e && (e.msg || e.message) || '请稍后重试')); });
    };
  }

  function viewFlowShenzhen(host) {
    host.innerHTML = pageHead('深圳：规格确认', '适合接线口、电压、公差等规格复杂的产品。先拆条件和缺口，再确认兼容性。', '') +
      flowCreateProductHtml('fs', 'm1=电源适配器 M1|', '输入电压=220V|规格书|EV-10|2027-12-31\n输出电压=12V|规格书|EV-11|2027-12-31\n起订量=50|供应商确认|EV-12|2027-12-31') +
      card('1. 询价拆解', '买方要什么、缺什么、和现有规格冲突什么。', '<div class="form-grid c3">' + flowProductSelect('fs') +
        field('数量', input('fs_qty', '100', 'number')) + field('箱规', input('fs_carton', '20', 'number')) + field('起订量', input('fs_moq', '50', 'number')) +
        field('贸易条件', input('fs_incoterm', 'EXW')) + field('目的地', input('fs_dest', 'DE')) + field('币种', input('fs_currency', 'EUR')) +
        '</div><div class="row" style="margin-top:10px"><button type="button" class="btn primary" id="fs_inq">拆解询价</button></div><div id="fs_inq_out" class="hint" style="margin-top:8px"></div>') +
      card('2. 兼容条件与报价', '未确认的兼容条件不会变成正式报价。', '<div class="form-grid c3">' +
        field('单价', input('fs_price', '80', 'number')) + field('包装费/件', input('fs_pack', '0', 'number')) + field('有效期（天）', input('fs_days', '7', 'number')) +
        field('兼容条件', '<label><input id="fs_compat" type="checkbox"> 输出电压 220V 已确认</label>', '', 2) + '</div>' +
        '<div class="row" style="margin-top:10px"><button type="button" class="btn primary" id="fs_quote">生成报价</button></div><div id="fs_quote_out" class="hint" style="margin-top:8px"></div>') +
      card('3. 规格变更影响', '改一个规格，看看哪些图片、文案、报价、订单要重做。', '<div class="form-grid c3">' + flowProductSelect('fs') +
        field('改哪个规格', input('fs_key', '输出电压')) + field('原值', input('fs_from', '12V')) + field('新值', input('fs_to', '24V')) +
        '</div><div class="row" style="margin-top:10px"><button type="button" class="btn primary" id="fs_impact">列出受影响对象</button></div><div id="fs_impact_out" class="hint" style="margin-top:8px"></div>');
    flowBindCreate('fs'); flowLoadProducts('fs');
    var st = { inquiryId: '', quoteId: '', quoteVersion: null };
    document.getElementById('fs_inq').onclick = function () {
      var productId = document.getElementById('fs_product').value;
      if (!productId) { OPC.toastWarn('先建商品档案'); return; }
      OPC.apiPost('/api/flow/inquiries', {
        productId: productId, items: [{ skuId: 'm1', qty: OPC.num('fs_qty') }],
        cartonQty: OPC.num('fs_carton'), moq: OPC.num('fs_moq'),
        incoterm: document.getElementById('fs_incoterm').value, destination: document.getElementById('fs_dest').value, currency: document.getElementById('fs_currency').value,
      }).then(function (r) {
        var out = document.getElementById('fs_inq_out');
        if (!r || !r.ok) { out.innerHTML = '<span style="color:#b3261e">拆解失败</span>'; return; }
        st.inquiryId = r.inquiry.id;
        out.innerHTML = '<b>' + OPC.esc(r.inquiry.status) + '</b> · 缺 ' + (r.inquiry.missing || []).length + ' 项 · 冲突 ' + (r.inquiry.conflicts || []).length + ' 项<br>' +
          (r.inquiry.questions || []).map(function (x) { return '待确认：' + OPC.esc(x); }).join('<br>');
      }).catch(function (e) { OPC.toastErr('询价失败：' + (e && (e.msg || e.message) || '请稍后重试')); });
    };
    document.getElementById('fs_quote').onclick = function () {
      var productId = document.getElementById('fs_product').value;
      if (!productId || !st.inquiryId) { OPC.toastWarn('先拆解询价'); return; }
      OPC.apiPost('/api/flow/quotes', {
        productId: productId, inquiryId: st.inquiryId,
        pricing: { unitPrice: OPC.num('fs_price'), packagingFeePerUnit: OPC.num('fs_pack'), cartonQty: OPC.num('fs_carton'), moq: OPC.num('fs_moq'), currency: document.getElementById('fs_currency').value, validDays: OPC.num('fs_days') },
        compatibility: [{ key: '输出电压 220V', confirmed: document.getElementById('fs_compat').checked }],
      }).then(function (r) {
        var out = document.getElementById('fs_quote_out');
        if (!r || !r.ok) { out.innerHTML = '<span style="color:#b3261e">报价未生成</span>'; return; }
        st.quoteId = r.quote.quoteId;
        out.innerHTML = '<b>' + OPC.esc(r.quote.status) + '</b> · 未确认兼容条件：' + OPC.esc((r.quote.unconfirmed_compatibility || []).join('、') || '无') + '<div style="margin-top:8px"><button type="button" class="btn" id="fs_pdf">打印 / 另存 PDF</button></div>';
        var pb = document.getElementById('fs_pdf'); if (pb) pb.onclick = function () { flowPrintQuote(r.quote); };
      }).catch(function (e) { OPC.toastErr('报价失败：' + (e && (e.msg || e.message) || '请稍后重试')); });
    };
    document.getElementById('fs_impact').onclick = function () {
      var productId = document.getElementById('fs_product').value;
      if (!productId) { OPC.toastWarn('先建商品档案'); return; }
      OPC.apiPost('/api/flow/impact', { change: { productId: productId, key: document.getElementById('fs_key').value, from: document.getElementById('fs_from').value, to: document.getElementById('fs_to').value } })
        .then(function (r) {
          var out = document.getElementById('fs_impact_out');
          if (!r || !r.ok) { out.innerHTML = '<span style="color:#b3261e">变更影响读取失败</span>'; return; }
          out.innerHTML = '受影响 ' + OPC.esc(r.impact.affected.length) + ' 项：<br>' +
            (r.impact.affected || []).map(function (x) { return OPC.esc(x.type + ' ' + x.id + ' → ' + x.action); }).join('<br>');
        }).catch(function (e) { OPC.toastErr('变更影响失败：' + (e && (e.msg || e.message) || '请稍后重试')); });
    };
  }

  /* ---------------------------------------------------------
     增长工作台：今天做什么、需求信号、内容、发布、效果、咨询
     --------------------------------------------------------- */
  function viewGrowth(host) {
    host.innerHTML = pageHead('增长工作台', '每天先看：哪条咨询要回、哪份报价要跟、哪个商品有真实需求。没有数据的项不编造。', '') +
      '<div id="growth_outcomes"></div>' +
      card('今日待办', '来自本系统已导入的询价、报价和咨询。', '<div id="gr_today" class="hint">读取中…</div>') +
      card('30 天营收任务看板', '目标 → 订单/访问要求 → 投放前后贡献 → 每日实际与门禁；超贡献预算或非所有者提交必须审批。', '<div class="form-grid c3">' +
        field('任务名称', input('gr_m_name', '30 天营收任务')) + field('开始日期', input('gr_m_start', new Date().toISOString().slice(0, 10), 'date')) + field('天数', input('gr_m_days', '30', 'number')) +
        field('目标营收 USD', input('gr_m_rev', '1000000', 'number')) + field('客单价 AOV', input('gr_m_aov', '150', 'number')) + field('转化率 %', input('gr_m_cvr', '2', 'number')) +
        field('毛利率 %', input('gr_m_gm', '35', 'number')) + field('其他变动成本 %', input('gr_m_other', '5', 'number')) + field('计划广告预算 USD', input('gr_m_ad', '180000', 'number')) +
        '</div><div class="row" style="margin-top:8px"><button type="button" class="btn primary" id="gr_m_save">保存/提交计划</button></div>' +
        '<div class="form-grid c3" style="margin-top:12px">' + field('实际日期', input('gr_m_date', new Date().toISOString().slice(0, 10), 'date')) + field('访问数', input('gr_m_visits', '0', 'number')) + field('订单数', input('gr_m_orders', '0', 'number')) +
        field('当日营收 USD', input('gr_m_revenue', '0', 'number')) + field('当日广告花费 USD', input('gr_m_adspend', '0', 'number')) + field('备注', input('gr_m_note', '如：Meta 首日')) +
        '</div><div class="row" style="margin-top:8px"><button type="button" class="btn" id="gr_m_daily">记录当日实际</button><button type="button" class="btn" id="gr_m_refresh">刷新看板</button></div>' +
        '<div id="gr_m_out" class="hint" style="margin-top:10px">读取中…</div>') +
      card('需求信号', '只分析你导入的询价、搜索词和客服问题，不是全网数据。', '<textarea id="gr_inq_text" rows="3" placeholder="每行一条真实询盘，如：红色收纳盒 300 件 FOB US"></textarea><div class="row" style="margin-top:8px"><button type="button" class="btn primary" id="gr_analyze">分析需求</button></div><div id="gr_sig" class="hint" style="margin-top:8px"></div>') +
      card('内容配方与发布', '同一商品事实生成可编辑图文；标记已发布必须有链接/凭证。', '<div class="form-grid c3">' +
        '<label>商品<select id="gr_product"></select></label>' +
        field('渠道', input('gr_channel', 'wechat')) + field('主题', input('gr_topic', '如：红色收纳盒批发')) +
        '</div><div class="row" style="margin-top:8px"><button type="button" class="btn primary" id="gr_recipe">生成内容配方</button></div><div id="gr_recipe_out" class="hint" style="margin-top:8px"></div>' +
        '<div class="form-grid c2" style="margin-top:12px"><label>已生成内容<select id="gr_recipe_sel"></select></label>' + field('发布链接/凭证', input('gr_pub_url', 'https://…')) + '</div>' +
        '<div class="row" style="margin-top:8px"><button type="button" class="btn" id="gr_publish">标记已发布</button></div><div id="gr_pub_out" class="hint" style="margin-top:8px"></div>') +
      card('效果链', '汇总增长事件、经营流程、订单台账和结算单；缺数据的段显示为空，系统镜像事件不重复计数。', '<button type="button" class="btn" id="gr_funnel">刷新效果链</button><div id="gr_funnel_out" class="hint" style="margin-top:8px">读取中…</div>') +
      card('内容实验 / 回访 / 经营账', '样本不足不下结论；经营账没有来源和期间只能算估算。', '<div class="form-grid c3">' +
        field('实验名称', input('gr_exp_name', '如：首图 A/B')) + field('版本 A', '<select id="gr_exp_a"></select>') + field('版本 B', '<select id="gr_exp_b"></select>') +
        '</div><div class="row" style="margin-top:8px"><button type="button" class="btn" id="gr_exp">创建实验</button></div><div id="gr_exp_out" class="hint" style="margin-top:6px"></div>' +
        '<div class="form-grid c3" style="margin-top:12px">' + field('回访哪条咨询', '<select id="gr_fu_inq"></select>') + field('原因', input('gr_fu_reason', '如：报价后 7 天未回复')) + field('回访日期', input('gr_fu_due', '2026-11-26', 'date')) +
        '</div><div class="row" style="margin-top:8px"><button type="button" class="btn" id="gr_fu">创建回访</button></div><div id="gr_fu_out" class="hint" style="margin-top:6px"></div>' +
        '<div class="form-grid c3" style="margin-top:12px">' + field('收入', input('gr_eco_rev', '1000', 'number')) + field('货本', input('gr_eco_cogs', '600', 'number')) + field('广告/素材', input('gr_eco_ad', '100', 'number')) +
        field('来源', input('gr_eco_src', '平台结算表')) + field('开始', input('gr_eco_from', '2026-11-01', 'date')) + field('结束', input('gr_eco_to', '2026-11-30', 'date')) +
        '</div><div class="row" style="margin-top:8px"><button type="button" class="btn" id="gr_eco">记一笔经营账</button></div><div id="gr_eco_out" class="hint" style="margin-top:6px"></div>') +
      card('咨询接力箱', '去重、归属负责人、超时提醒；每条都有下一步。', '<div class="form-grid c3">' +
        field('客户称呼', input('gr_buyer', '如：义乌客户')) + field('超时小时', input('gr_due', '4', 'number')) +
        field('咨询内容', '<textarea id="gr_text" rows="2" placeholder="买方原话"></textarea>', '', 2) +
        '</div><div class="row" style="margin-top:8px"><button type="button" class="btn primary" id="gr_add_inq">加入接力箱</button></div><div id="gr_inq_list" class="hint" style="margin-top:8px"></div>');
    if (global.OPCOutcomes) global.OPCOutcomes.mount(document.getElementById('growth_outcomes'), hoDownload);
    flowLoadProducts('gr', function () {
      var sel = document.getElementById('gr_product');
      if (sel) sel.onchange = refreshFunnel;
      refreshFunnel();
    });
    function refreshToday() {
      OPC.apiGet('/api/growth/today').then(function (r) {
        var out = document.getElementById('gr_today'); if (!out || !r || !r.ok) return;
        var parts = [];
        if ((r.overdue_inquiries || []).length) parts.push('<b style="color:#b3261e">超时咨询 ' + r.overdue_inquiries.length + ' 条</b>');
        if ((r.open_inquiries || []).length) parts.push('待回复 ' + r.open_inquiries.length + ' 条');
        if ((r.expiring_quotes || []).length) parts.push('3 天内到期报价 ' + r.expiring_quotes.length + ' 份');
        if ((r.top_signals || []).length) parts.push('需求信号 ' + r.top_signals.length + ' 条');
        out.innerHTML = parts.length ? parts.join(' · ') : '今天没有已导入的待办；先导入一条询盘或咨询。';
      }).catch(function () { var out = document.getElementById('gr_today'); if (out) out.innerHTML = '<span style="color:#b3261e">今日待办读取失败，请刷新重试（没有把失败显示成 0）。</span>'; });
    }
    function refreshRecipes() {
      OPC.apiGet('/api/growth/recipes').then(function (r) {
        var sel = document.getElementById('gr_recipe_sel'); if (!sel) return;
        var list = (r && r.recipes) || [];
        sel.innerHTML = list.length ? list.map(function (x) { return '<option value="' + OPC.esc(x.id) + '">' + OPC.esc(x.title) + '</option>'; }).join('') : '<option value="">还没有内容</option>';
        ['gr_exp_a','gr_exp_b'].forEach(function(id){ var e=document.getElementById(id); if(e) e.innerHTML=sel.innerHTML; });
      }).catch(function () { var sel = document.getElementById('gr_recipe_sel'); if (sel) sel.innerHTML = '<option value="">读取失败，请刷新重试</option>'; });
    }
    function refreshInquiries() {
      OPC.apiGet('/api/growth/inquiries').then(function (r) {
        var out = document.getElementById('gr_inq_list'); if (!out || !r || !r.ok) return;
        var list = r.inquiries || [];
        var fuSel = document.getElementById('gr_fu_inq'); if (fuSel) fuSel.innerHTML = list.length ? list.map(function(q){ return '<option value="' + OPC.esc(q.id) + '">' + OPC.esc(q.buyer || '未填') + ' · ' + OPC.esc(q.text).slice(0,30) + '</option>'; }).join('') : '<option value="">还没有咨询</option>';
        out.innerHTML = list.length ? list.slice(0, 20).map(function (q) {
          return '<div style="padding:5px 0;border-bottom:1px solid var(--line)">' + OPC.esc(q.buyer || '未填称呼') + ' · ' + OPC.esc(q.text).slice(0, 60) + ' · <b>' + OPC.esc(q.next || q.status) + '</b>' + (q.overdue ? ' · <span style="color:#b3261e">已超时</span>' : '') + '</div>';
        }).join('') : '还没有咨询。';
      }).catch(function () { var out = document.getElementById('gr_inq_list'); if (out) out.innerHTML = '<span style="color:#b3261e">咨询列表读取失败，请刷新重试。</span>'; });
    }
    function refreshMission() {
      var out = document.getElementById('gr_m_out'); if (!out) return;
      OPC.apiGet('/api/growth/mission').then(function (r) {
        if (!out || !r || !r.ok) { out.textContent = '读取失败'; return; }
        var p = r.plan, m = r.metrics, d = r.dashboard;
        if (!p) { out.innerHTML = '还没有计划；先填写上方目标与成本假设并保存。'; return; }
        var html = '<div style="margin-bottom:6px"><b>' + OPC.esc(p.name) + '</b> · 状态：<b>' + OPC.esc(p.status) + '</b> · ' + OPC.esc(p.startDate) + ' · ' + OPC.esc(p.days) + ' 天</div>';
        if (m) html += '目标 $' + OPC.esc(m.targetRevenue) + ' · 需订单 ' + OPC.esc(m.ordersRequired) + ' · 需访问 ' + OPC.esc(m.visitsRequired) + ' · 每日 $' + OPC.esc(m.requiredDailyRevenue) + ' / ' + OPC.esc(m.ordersPerDay) + ' 单<br>投放前贡献 $' + OPC.esc(m.contributionBeforeAd) + ' · 投放后贡献 $' + OPC.esc(m.contributionAfterAd) + ' · 盈亏平衡 ROAS ' + OPC.esc(m.breakEvenRoas === null ? '—' : m.breakEvenRoas) + ' · 单均贡献上限 $' + OPC.esc(m.maxCacPerOrder === null ? '—' : m.maxCacPerOrder);
        if (m && m.warnings && m.warnings.length) html += '<br><span style="color:#b3261e">⚠ ' + m.warnings.map(function (w) { return OPC.esc(w.msg); }).join('；') + '</span>';
        if (r.pending_plan && r.pending_plan.id !== p.id) html += '<div style="margin-top:8px;padding:8px;border:1px solid var(--line);border-radius:6px">待审批计划：<b>' + OPC.esc(r.pending_plan.name) + '</b> <button type="button" class="btn" data-mission-approve="' + OPC.esc(r.pending_plan.id) + '">批准</button> <button type="button" class="btn" data-mission-reject="' + OPC.esc(r.pending_plan.id) + '">驳回</button></div>';
        if (p.status === 'pending_approval') html += '<div style="margin-top:8px">当前计划待审批：<button type="button" class="btn" data-mission-approve="' + OPC.esc(p.id) + '">批准</button> <button type="button" class="btn" data-mission-reject="' + OPC.esc(p.id) + '">驳回</button></div>';
        if (d) {
          html += '<div style="margin-top:8px">看板：<b>' + OPC.esc(d.status) + '</b> · 已录 ' + OPC.esc(d.actual.daysRecorded) + ' 天 · 营收 $' + OPC.esc(d.actual.revenue) + ' / 进度目标 $' + OPC.esc(d.targetToDate) + ' (' + (d.pacePct === null ? '—' : OPC.esc(d.pacePct) + '%') + ')<br>订单 ' + OPC.esc(d.actual.orders) + ' · 访问 ' + OPC.esc(d.actual.visits) + ' · CAC ' + (d.actual.cac === null ? '—' : '$' + OPC.esc(d.actual.cac)) + ' · ROAS ' + (d.actual.roas === null ? '—' : OPC.esc(d.actual.roas)) + ' · 投放后贡献 $' + OPC.esc(d.actual.contribution) + '</div>';
          if (d.alerts && d.alerts.length) html += '<div style="color:#b3261e">' + d.alerts.map(function (a) { return '· ' + OPC.esc(a.msg); }).join('<br>') + '</div>';
          html += '<div style="margin-top:4px">门禁：' + d.gates.map(function (g) { return OPC.esc(g.label) + ' ' + (g.ok === null ? '—' : (g.ok ? '✓' : '✗')); }).join(' · ') + '</div>';
        }
        out.innerHTML = html;
      }).catch(function () { if (out) out.textContent = '读取失败'; });
    }
    var missionOut = document.getElementById('gr_m_out');
    if (missionOut) missionOut.addEventListener('click', function (e) {
      var btn = e.target.closest('[data-mission-approve],[data-mission-reject]'); if (!btn) return;
      var approve = btn.hasAttribute('data-mission-approve');
      var planId = btn.getAttribute(approve ? 'data-mission-approve' : 'data-mission-reject');
      OPC.apiPost('/api/growth/mission/approve', { planId: planId, decision: approve ? 'approve' : 'reject', note: '' }).then(function (r) {
        if (!r || !r.ok) { OPC.toastWarn((r && (r.msg || r.code)) || '审批失败'); return; }
        refreshMission();
      }).catch(function (e2) { OPC.toastErr('审批失败：' + (e2 && (e2.msg || e2.message) || '请稍后重试')); });
    });
    document.getElementById('gr_m_save').onclick = function () {
      var body = {
        name: document.getElementById('gr_m_name').value, startDate: document.getElementById('gr_m_start').value,
        days: OPC.num('gr_m_days'), targetRevenue: OPC.num('gr_m_rev'), aov: OPC.num('gr_m_aov'),
        conversionRatePct: OPC.num('gr_m_cvr'), grossMarginPct: OPC.num('gr_m_gm'),
        otherVariablePct: OPC.num('gr_m_other'), plannedAdSpend: OPC.num('gr_m_ad')
      };
      OPC.apiPost('/api/growth/mission/plan', body).then(function (r) {
        if (!r || !r.ok) { OPC.toastWarn((r && (r.msg || r.code)) || '计划保存失败'); return; }
        OPC.toastWarn(r.plan.status === 'pending_approval' ? '计划已提交，等待数据所有者审批' : '计划已生效');
        refreshMission();
      }).catch(function (e) { OPC.toastErr('计划保存失败：' + (e && (e.msg || e.message) || '请稍后重试')); });
    };
    document.getElementById('gr_m_daily').onclick = function () {
      OPC.apiPost('/api/growth/mission/daily', {
        date: document.getElementById('gr_m_date').value, visits: OPC.num('gr_m_visits'), orders: OPC.num('gr_m_orders'),
        revenue: OPC.num('gr_m_revenue'), adSpend: OPC.num('gr_m_adspend'), note: document.getElementById('gr_m_note').value
      }).then(function (r) {
        if (!r || !r.ok) { OPC.toastWarn((r && (r.msg || r.code)) || '记录失败'); return; }
        refreshMission();
      }).catch(function (e) { OPC.toastErr('记录失败：' + (e && (e.msg || e.message) || '请稍后重试')); });
    };
    document.getElementById('gr_m_refresh').onclick = refreshMission;
    document.getElementById('gr_analyze').onclick = function () {
      var lines = (document.getElementById('gr_inq_text').value || '').split(/\r?\n/).map(function (x) { return x.trim(); }).filter(Boolean);
      OPC.apiPost('/api/growth/signals/analyze', { inquiries: lines.map(function (t) { return { text: t, source: 'manual', missing: [] }; }) }).then(function (r) {
        var out = document.getElementById('gr_sig');
        if (!r || !r.ok) { out.textContent = '分析失败'; return; }
        out.innerHTML = (r.signals || []).length ? r.signals.map(function (s) { return '· ' + OPC.esc(s.topic) + '：' + s.count + ' 次' + (s.missing.length ? '；缺：' + OPC.esc(s.missing.join('、')) : ''); }).join('<br>') : OPC.esc(r.note || '样本不足');
        refreshToday();
      }).catch(function (e) { OPC.toastErr('分析失败：' + (e && (e.msg || e.message) || '请稍后重试')); });
    };
    document.getElementById('gr_recipe').onclick = function () {
      var productId = document.getElementById('gr_product').value;
      if (!productId) { OPC.toastWarn('先建商品档案'); return; }
      OPC.apiPost('/api/growth/recipes', { productId: productId, channel: document.getElementById('gr_channel').value, topic: document.getElementById('gr_topic').value }).then(function (r) {
        var out = document.getElementById('gr_recipe_out');
        if (!r || !r.ok) { out.innerHTML = '<span style="color:#b3261e">生成失败：' + OPC.esc((r && (r.code || r.msg)) || '') + '</span>'; return; }
        out.innerHTML = '<b>' + OPC.esc(r.recipe.title) + '</b><br>' + OPC.esc(r.recipe.body).replace(/\n/g, '<br>') + (r.recipe.missing.length ? '<br><span style="color:#8A5A00">缺：' + OPC.esc(r.recipe.missing.join('、')) + '</span>' : '');
        refreshRecipes();
      }).catch(function (e) { OPC.toastErr('生成失败：' + (e && (e.msg || e.message) || '请稍后重试')); });
    };
    document.getElementById('gr_publish').onclick = function () {
      var recipeId = document.getElementById('gr_recipe_sel').value;
      if (!recipeId) { OPC.toastWarn('先生成内容配方'); return; }
      OPC.apiPost('/api/growth/publish', { recipeId: recipeId, status: 'published', url: document.getElementById('gr_pub_url').value }).then(function (r) {
        var out = document.getElementById('gr_pub_out');
        out.innerHTML = r && r.ok ? '<span style="color:#15803d">已记录发布：' + OPC.esc(r.task.publishedAt || '') + '</span>' : '<span style="color:#b3261e">' + OPC.esc((r && (r.code || r.msg)) || '记录失败') + '</span>';
        refreshToday();
      }).catch(function (e) { OPC.toastErr('发布记录失败：' + (e && (e.msg || e.message) || '请稍后重试')); });
    };
    function refreshFunnel() {
      var out = document.getElementById('gr_funnel_out'); if (!out) return;
      var sel = document.getElementById('gr_product');
      var productId = sel ? sel.value : '';
      OPC.apiGet('/api/growth/funnel' + (productId ? '?productId=' + encodeURIComponent(productId) : '')).then(function (r) {
        if (!out || !document.getElementById('gr_funnel_out')) return;
        if (!r || !r.ok) { out.textContent = '读取失败'; return; }
        var c = r.counts || {}, rates = r.rates || {}, rev = r.revenue || {};
        function pct(v) { return (v === null || v === undefined) ? '—' : OPC.esc(v) + '%'; }
        out.innerHTML =
          '<div class="funnel-counts"><b>曝光</b> ' + OPC.esc(c.impression || 0) + ' · <b>点击</b> ' + OPC.esc(c.click || 0) +
          ' → <b>咨询</b> ' + OPC.esc(c.inquiry || 0) + ' → <b>报价</b> ' + OPC.esc(c.quote || 0) +
          ' → <b>接受</b> ' + OPC.esc(c.accepted || 0) + ' → <b>订单</b> ' + OPC.esc(c.order || 0) + '</div>' +
          '<div class="funnel-rates">点击率 ' + pct(rates.ctr) + ' · 咨询率 ' + pct(rates.inquiry_rate) +
          ' · 报价率 ' + pct(rates.quote_rate) + ' · 接受率 ' + pct(rates.accept_rate) + ' · 成单率 ' + pct(rates.order_rate) + '</div>' +
          '<div class="funnel-revenue">回款：结算单 ' + OPC.esc(rev.settlements || 0) + ' 笔 · 净结汇 ¥' + OPC.esc(OPC.fmtNum(rev.cnyNet || 0, 2)) +
          ' · 已回写订单 ' + OPC.esc(rev.settledOrders || 0) + ' · 未回写 ' + OPC.esc(rev.ordersWithoutSettlement || 0) +
          (rev.flowOrderRevenueCny ? (' · 流程订单收入 ¥' + OPC.esc(OPC.fmtNum(rev.flowOrderRevenueCny, 2))) : '') + '</div>' +
          '<div class="hint">数据来源：增长事件 / 经营流程 / 订单台账 / 结算单' +
          '（增长询盘 ' + OPC.esc((r.sources || {}).growthInquiries || 0) + ' · 流程询盘 ' + OPC.esc((r.sources || {}).flowInquiries || 0) +
          ' · 流程报价 ' + OPC.esc((r.sources || {}).flowQuotes || 0) + ' · 流程订单 ' + OPC.esc((r.sources || {}).flowOrders || 0) +
          ' · 台账订单 ' + OPC.esc((r.sources || {}).ledgerOrders || 0) + ' · 结算单 ' + OPC.esc((r.sources || {}).settlements || 0) + '）</div>' +
          (r.mission ? '<div class="hint">任务看板自报：' + OPC.esc(r.mission.daysRecorded) + ' 天 · 订单 ' + OPC.esc(r.mission.orders) + ' · 营收 $' + OPC.esc(r.mission.revenue) + '</div>' : '') +
          (r.note ? '<div class="hint">' + OPC.esc(r.note) + '</div>' : '');
      }).catch(function (e) { OPC.toastErr('效果链读取失败：' + (e && (e.msg || e.message) || '请稍后重试')); });
    }
    document.getElementById('gr_funnel').onclick = refreshFunnel;
    document.getElementById('gr_add_inq').onclick = function () {
      var text = (document.getElementById('gr_text').value || '').trim();
      if (!text) { OPC.toastWarn('先填咨询内容'); return; }
      OPC.apiPost('/api/growth/inquiries', { productId: document.getElementById('gr_product').value || null, buyer: document.getElementById('gr_buyer').value, text: text, source: 'manual', dueHours: OPC.num('gr_due') }).then(function (r) {
        if (!r || !r.ok) { OPC.toastWarn((r && (r.code || r.msg)) || '加入失败'); return; }
        document.getElementById('gr_text').value = '';
        refreshInquiries(); refreshToday(); refreshFunnel();
        if (r.deduped) OPC.toastWarn('已有相同询盘，未重复创建');
      }).catch(function (e) { OPC.toastErr('加入失败：' + (e && (e.msg || e.message) || '请稍后重试')); });
    };
    document.getElementById('gr_exp').onclick = function () {
      var a = document.getElementById('gr_exp_a').value, b2 = document.getElementById('gr_exp_b').value;
      if (!a || !b2) { OPC.toastWarn('先准备两个内容版本'); return; }
      OPC.apiPost('/api/growth/experiments', { name: document.getElementById('gr_exp_name').value, variants: [{ label: 'A', recipeId: a }, { label: 'B', recipeId: b2 }] }).then(function (r) {
        var out = document.getElementById('gr_exp_out');
        out.innerHTML = r && r.ok ? '<span style="color:#15803d">实验已创建；样本不足时不下结论</span>' : '<span style="color:#b3261e">创建失败</span>';
      }).catch(function (e) { OPC.toastErr('实验创建失败：' + (e && (e.msg || e.message) || '请稍后重试')); });
    };
    document.getElementById('gr_fu').onclick = function () {
      var q = document.getElementById('gr_fu_inq').value;
      if (!q) { OPC.toastWarn('先加入一条咨询'); return; }
      OPC.apiPost('/api/growth/followups', { inquiryId: q, reason: document.getElementById('gr_fu_reason').value, dueAt: document.getElementById('gr_fu_due').value }).then(function (r) {
        var out = document.getElementById('gr_fu_out');
        out.innerHTML = r && r.ok ? '<span style="color:#15803d">回访已创建：' + OPC.esc(r.followup.dueAt || '') + '</span>' : '<span style="color:#b3261e">创建失败</span>';
      }).catch(function (e) { OPC.toastErr('回访创建失败：' + (e && (e.msg || e.message) || '请稍后重试')); });
    };
    document.getElementById('gr_eco').onclick = function () {
      OPC.apiPost('/api/growth/economics', {
        productId: document.getElementById('gr_product').value || null, channel: document.getElementById('gr_channel').value,
        revenueCny: OPC.num('gr_eco_rev'), cogsCny: OPC.num('gr_eco_cogs'),
        adCny: OPC.num('gr_eco_ad'), source: document.getElementById('gr_eco_src').value,
        periodStart: document.getElementById('gr_eco_from').value, periodEnd: document.getElementById('gr_eco_to').value,
      }).then(function (r) {
        var out = document.getElementById('gr_eco_out');
          out.innerHTML = r && r.ok ? '<span>已记账，按已填项目估算的收支差额 ¥' + OPC.esc(r.economics.profitCny) + '，不代表完整利润。</span>' : '<span style="color:#b3261e">记录失败</span>';
      }).catch(function (e) { OPC.toastErr('经营账记录失败：' + (e && (e.msg || e.message) || '请稍后重试')); });
    };
    refreshToday(); refreshRecipes(); refreshInquiries(); refreshMission(); refreshFunnel();
  }

  function viewPreflight(host) {
    host.innerHTML = pageHead('出海可行性预评估', '先判断这个产品值不值得做出海项目：货源、主体、预算、时间、成本、合规一起看。报告只基于你填的信息。', '') +
      card('填写产品与条件', '不确定的项不要硬填；缺口会在报告里列出来。', '<div class="form-grid c3">' +
        field('产品/品类', input('pf_category', '如：手工编织篮')) + field('目的国', input('pf_dest', 'US')) + field('平台', input('pf_platform', 'Shopify')) +
        field('可投入资金（元）', input('pf_budget', '30000', 'number')) + field('每周可投入小时', input('pf_hours', '25', 'number')) +
        field('有稳定货源', '<label><input id="pf_supply" type="checkbox" checked> 有</label>') +
        field('有营业执照/个体户', '<label><input id="pf_entity" type="checkbox" checked> 有</label>') +
        field('售价（美元）', input('pf_price', '20', 'number')) + field('出厂价（元）', input('pf_factory', '30', 'number')) +
        field('头程+物流（元/件）', input('pf_freight', '8', 'number')) + field('包装（元/件）', input('pf_pack', '2', 'number')) +
        field('汇率', input('pf_fx', '7.2', 'number')) + field('平台佣金 %', input('pf_pf', '10', 'number')) +
        field('收款手续费 %', input('pf_prf', '1', 'number')) + field('广告费/单（元）', input('pf_ad', '5', 'number')) +
        field('退货率 %', input('pf_return', '5', 'number')) + field('目标毛利率 %', input('pf_target', '30', 'number')) +
        field('已有认证（每行一条）', '<textarea id="pf_certs" rows="2" placeholder="如：UN38.3"></textarea>', '', 2) +
        '</div><div class="row" style="margin-top:10px"><button type="button" class="btn primary" id="pf_run">生成预评估</button></div>') +
      card('评估结果', '先看能不能做，再看缺什么。', '<div id="pf_report" class="hint">还没有报告。</div>');
    document.getElementById('pf_run').onclick = function () {
      var certs = (document.getElementById('pf_certs').value || '').split(/\r?\n/).map(function (x) { return x.trim(); }).filter(Boolean);
      var body = {
        productName: document.getElementById('pf_category').value,
        category: document.getElementById('pf_category').value,
        destCountry: document.getElementById('pf_dest').value,
        platform: document.getElementById('pf_platform').value,
        budgetCny: OPC.num('pf_budget'),
        hoursPerWeek: OPC.num('pf_hours'),
        hasSupply: document.getElementById('pf_supply').checked,
        hasEntity: document.getElementById('pf_entity').checked,
        priceUsd: OPC.num('pf_price'),
        factoryPriceCny: OPC.num('pf_factory'),
        freightCny: OPC.num('pf_freight'),
        packagingCny: OPC.num('pf_pack'),
        fxRate: OPC.num('pf_fx'),
        platformFeeRate: OPC.num('pf_pf'),
        paymentFeeRate: OPC.num('pf_prf'),
        adCnyPerOrder: OPC.num('pf_ad'),
        returnRate: OPC.num('pf_return'),
        targetMarginRate: OPC.num('pf_target'),
        certifications: certs,
      };
      if (!body.category) { OPC.toastWarn('先填产品/品类'); return; }
      OPC.apiPost('/api/explore/preflight', body).then(function (r) {
        var out = document.getElementById('pf_report');
        if (!r || !r.ok) { out.innerHTML = '<span style="color:#b3261e">评估失败：' + OPC.esc((r && (r.code || r.msg)) || '') + '</span>'; return; }
        var color = r.verdict === 'go' ? '#15803d' : (r.verdict === 'caution' ? '#8A5A00' : '#b3261e');
        var h = '<div style="font-size:18px;font-weight:700;color:' + color + '">' + OPC.esc(r.label) + '</div>';
        if ((r.blockers || []).length) h += '<div style="margin-top:8px;color:#b3261e"><b>阻断项：</b><br>' + r.blockers.map(function (x) { return '· ' + OPC.esc(x); }).join('<br>') + '</div>';
        if ((r.cautions || []).length) h += '<div style="margin-top:8px;color:#8A5A00"><b>待确认：</b><br>' + r.cautions.map(function (x) { return '· ' + OPC.esc(x); }).join('<br>') + '</div>';
        h += '<div style="margin-top:8px">' + OPC.esc(r.financialConclusion || '') + '</div>';
        if ((r.tasks || []).length) h += '<div style="margin-top:8px"><b>任务单：</b><br>' + r.tasks.map(function (x) { return '· ' + OPC.esc(x.action) + '（' + OPC.esc(x.owner) + '，凭证：' + OPC.esc(x.evidence) + '）'; }).join('<br>') + '</div>';
        h += '<div style="margin-top:8px"><b>下一步：</b><br>' + (r.nextSteps || []).map(function (x) { return '· ' + OPC.esc(x); }).join('<br>') + '</div>';
        h += '<div class="hint" style="margin-top:8px">' + OPC.esc((r.limits || []).join('；')) + '</div>';
        out.innerHTML = h;
      }).catch(function (e) { OPC.toastErr('评估失败：' + (e && (e.msg || e.message) || '请稍后重试')); });
    };
  }

  /* =========================================================
     独立站建店交付（服务商模式）
     ---------------------------------------------------------
     客户只填需求；系统自动检查店铺、生成页面、留证；支付/域名/
     主题设计/上线确认仍由人完成。所有状态来自后端，不在前端编造。
     ========================================================= */
  function dlvPill(status) {
    var map = {
      pass: ['ok', '通过'], fail: ['no', '阻断'], warn: ['warn', '待处理'],
      manual: ['info', '人工'], skip: ['warn', '未检查']
    };
    var m = map[status] || map.skip;
    return '<span class="pill ' + m[0] + '">' + m[1] + '</span>';
  }
  function dlvMode(mode) {
    return mode === 'auto' ? '自动' : (mode === 'partial' ? '部分自动' : '人工');
  }
  function dlvProjectStatus(status) {
    if (status === 'ready') return '<span class="pill ok">可交付</span>';
    if (status === 'blocked') return '<span class="pill no">有阻断</span>';
    if (status === 'draft') return '<span class="pill info">待开始</span>';
    return '<span class="pill warn">进行中</span>';
  }
  function dlvAuthorizationView(rec, at) {
    var auth = rec && rec.realStoreAuthorization || {};
    if (auth.status !== 'active') return { status: auth.status || 'unconfigured', allowed: false, expiresAt: auth.expiresAt || null };
    var expires = Date.parse(auth.expiresAt);
    var expired = !Number.isFinite(expires) || expires <= (at || Date.now());
    return { status: expired ? 'expired' : 'active', allowed: !expired, expiresAt: auth.expiresAt || null };
  }
  function dlvRealStoreAllowed(id) {
    var rec = (S.delivery.list || []).filter(function (r) { return r.id === id; })[0];
    var allowed = dlvAuthorizationView(rec).allowed;
    if (!allowed) OPC.toastWarn('G1–G4 验收报告和平台负责人授权完成后，才能读取或写入真实 Shopify 店铺');
    return allowed;
  }
  function dlvRealStoreButton(label, action, id, kind) {
    var rec = (S.delivery.list || []).filter(function (r) { return r.id === id; })[0];
    var allowed = dlvAuthorizationView(rec).allowed;
    return '<button type="button" class="btn ' + (kind || 'sm') + '" data-act="' + action + '" data-arg="' + OPC.esc(id) + '"' +
      (allowed ? '' : ' disabled title="G1–G4 验收并授权后解锁"') + '>' + OPC.esc(label) + '</button>';
  }
  function dlvRender() {
    var box = document.getElementById('dlv_body');
    if (!box) return;
    var rows = S.delivery.list || [];
    var selected = rows.filter(function (r) { return r.id === S.delivery.selected; })[0];
    var autoTotal = 0, autoPass = 0, blocked = 0, ready = 0;
    rows.forEach(function (r) {
      (r.checklist || []).forEach(function (c) { if (c.mode !== 'manual') { autoTotal++; if (c.status === 'pass') autoPass++; } });
      if (r.status === 'blocked') blocked++;
      if (r.status === 'ready') ready++;
    });
    var h = '<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:10px;margin-bottom:12px">' +
      kpi('交付项目', String(rows.length), '客户数') +
      kpi('可交付', String(ready), '全部检查通过') +
      kpi('有阻断', String(blocked), '先处理红色项') +
      kpi('自动项通过', autoPass + '/' + autoTotal, '人工项不计入') +
      '</div>';

    h += card('新建交付项目', '客户只填需求；域名/支付/主题仍由人确认',
      '<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:10px">' +
      field('客户名称', input('dlv_client', '例如：你的品牌客户')) +
      field('目标市场', input('dlv_market', '例如：台湾 / 美国')) +
      field('品类', input('dlv_category', '例如：3C 配件')) +
      field('Shopify 域名', input('dlv_shop', 'xxx.myshopify.com')) +
      field('主题包', '<select id="dlv_theme_package"></select>') +
      field('UI/UX 增值服务', '<select id="dlv_design_service"><option value="not_sure">先看方案再定服务</option><option value="theme_only">标准主题包（自助配置）</option><option value="brand_visual">品牌视觉定制（主题与视觉代调）</option><option value="ux_plus">高级 UI/UX 陪跑（页面动线与转化优化）</option></select>') +
      field('客服邮箱', input('dlv_email', 'support@example.com')) +
      field('退货天数', input('dlv_days', '例如：7（没有就留空）', 'number')) +
      field('备注', input('dlv_notes', '发货方式、支付主体、特殊要求')) +
      '</div>' +
      '<div id="dlv_theme_gallery" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(210px,1fr));gap:10px;margin-top:10px"></div>' +
      '<div style="margin-top:10px">' + btn('创建交付项目', 'act.delivery.create', 'primary') + '</div>');

    h += card('交付项目（' + rows.length + '）', '点开看清单与下一步',
      rows.length ? rows.map(function (r) {
        var auto = (r.checklist || []).filter(function (c) { return c.mode !== 'manual'; });
        var passed = auto.filter(function (c) { return c.status === 'pass'; }).length;
        return '<div style="border:1px solid var(--line);border-radius:10px;padding:10px;margin-bottom:8px">' +
          '<div style="display:flex;justify-content:space-between;gap:8px;align-items:center;flex-wrap:wrap">' +
          '<div><b>' + OPC.esc(r.clientName) + '</b> ' + (r.owner === S.delivery.intakeOwner ? '<span class="pill info">公开需求 · 待认领</span> ' : '') + dlvProjectStatus(r.status) +
          '<div class="hint">' + OPC.esc(r.shopDomain || '未填 Shopify 域名') + ' · ' + OPC.esc(r.market || '未填市场') + ' · 主题包 ' + OPC.esc(dlvThemeName(r.themePackage)) + ' · 设计服务 ' + OPC.esc(dlvDesignLabel(r.designService)) + ' · 自动项 ' + passed + '/' + auto.length + (r.contactEmail ? ' · ' + OPC.esc(r.contactEmail) : '') + '</div></div>' +
          '<div>' + (r.owner === S.delivery.intakeOwner ? btn('认领', 'act.delivery.claim', 'primary sm', r.id) : '') + btn('查看', 'act.delivery.open', 'ghost sm', r.id) +
          dlvRealStoreButton('自动检查', 'act.delivery.check', r.id) +
          dlvRealStoreButton('生成页面', 'act.delivery.pages', r.id) +
          dlvRealStoreButton('生成导航', 'act.delivery.nav', r.id) +
          btn('生成搜索与 AI 资料包', 'act.delivery.seoPack', 'sm', r.id) +
          dlvRealStoreButton('AI 搜索可见度体检', 'act.delivery.seoAudit', r.id) +
          dlvRealStoreButton('写入结构化数据', 'act.delivery.structuredData', r.id) +
          dlvRealStoreButton('安装完整主题包', 'act.delivery.themePackage', r.id, 'primary sm') +
          dlvRealStoreButton('安装问答区块', 'act.delivery.theme', r.id) + '</div></div></div>';
      }).join('') : '<p class="hint">还没有交付项目。先在上方建一个。</p>');

    if (selected) {
      var checks = selected.checklist || [];
      var next = checks.filter(function (c) { return c.status === 'fail'; })[0] ||
        checks.filter(function (c) { return c.status === 'warn'; })[0] ||
        checks.filter(function (c) { return c.status === 'manual'; })[0];
      var th = selected.theme || {};
      var auth = dlvAuthorizationView(selected);
      var authInfo = '<div class="alert ' + (auth.status === 'active' ? 'ok' : 'warn') + '" style="margin-bottom:10px"><b>真实店铺闸门：</b>' +
        OPC.esc(auth.status === 'active' ? '已授权' : (auth.status === 'expired' ? '已过期' : (auth.status === 'revoked' ? '已撤销' : '未授权'))) +
        (auth.expiresAt ? ' · 有效期至 ' + OPC.esc(auth.expiresAt) : '') +
        '<div class="hint">只有 G1–G4 全部通过、报告防伪编号（64 位）已固定并由平台负责人明确授权后，真实店铺读取和写入按钮才会解锁。此授权不是发布许可，页面发布与 MAIN 主题发布仍禁止。</div>' +
        (auth.status === 'active' ? btn('撤销真实店铺授权', 'act.delivery.revoke', 'ghost sm', selected.id) :
          ((OPC.session.user() || {}).role === 'superadmin' ? btn('授权真实店铺验收', 'act.delivery.authorize', 'primary sm', selected.id) : '')) + '</div>';
      var themeInfo = '';
      if (th.themeId) {
        var partial = th.fileCount && th.written < th.fileCount;
        themeInfo = '<div class="alert ' + (partial ? 'warn' : 'ok') + '" style="margin-bottom:10px"><b>主题包：</b>' +
          OPC.esc(th.themeName || '未命名') + ' · 已写 ' + OPC.esc(String(th.written || 0)) + '/' + OPC.esc(String(th.fileCount || 0)) + ' 个文件 · ' +
          (th.requiresPublish ? '未发布' : '已处理') +
          (th.previewUrl ? ' · <a href="' + OPC.esc(th.previewUrl) + '" target="_blank" rel="noopener">预览</a>' : '') +
          (th.editorUrl ? ' · <a href="' + OPC.esc(th.editorUrl) + '" target="_blank" rel="noopener">编辑器</a>' : '') +
          '<div class="hint">先看手机首页、商品页、集合页、购物车和政策页；确认后再到 Shopify 发布这个主题。</div>' +
          (th.structuredData && th.structuredData.verified ? '<div class="hint">结构化数据片段已写入未发布主题副本并完成回读：' + (th.structuredData.includeProductSchema ? '商品页结构化数据已新增' : '沿用主题已有商品页结构化数据') + ' · ' + (th.structuredData.includeOrganizationSchema ? '组织信息结构化数据已新增' : '沿用主题已有组织信息结构化数据') + '。</div>' : '') +
          '</div>';
      }
      var seoInfo = '';
      if (selected.seoPack) {
        seoInfo = '<div class="alert ok" style="margin-bottom:10px"><b>搜索与 AI 资料包：</b>' +
          OPC.esc(selected.seoPack.domain || '') + ' · ' + OPC.esc(String(selected.seoPack.pageCount || 0)) + ' 页 · ' +
          (selected.seoPack.hasFaq ? '含常见问答结构化数据' : '常见问答未生成') +
          '<div class="hint">已生成页面标题与描述、站点结构、面包屑、常见问题、爬虫规则、站点地图和 AI 说明文件；资料包先生成在平台，根目录文件不会自动覆盖 Shopify 自带设置。生成时间 ' + OPC.esc(selected.seoPack.generatedAt || '') + '。</div></div>';
      }
      var seoAuditInfo = '';
      if (selected.seoAudit) {
        var sa = selected.seoAudit, ss = sa.summary || {}, sc = ss.byCategory || {};
        function catText(label, key) { var c = sc[key] || {}; return label + ' ' + OPC.esc(String(c.score == null ? '—' : c.score)) + '%'; }
        seoAuditInfo = '<div class="alert ' + (sa.status === 'ok' ? 'ok' : (sa.status === 'blocked' ? 'danger' : 'warn')) + '" style="margin-bottom:10px"><b>店铺 AI 搜索可见度体检：</b>' +
          OPC.esc(sa.baseUrl || '') + ' · 已审计 ' + OPC.esc(String(sa.auditedPages || 0)) + '/' + OPC.esc(String(sa.pageCount || 0)) + ' 页 · ' +
          '综合 ' + OPC.esc(String((ss.full && ss.full.score) || 0)) + '% · ' + catText('搜索', 'SEO') + ' · ' + catText('地域', 'GEO') + ' · ' + catText('答案', 'AEO') + ' · ' + catText('AI 引用', 'AIEO') +
          '<div class="hint">检查时间：' + OPC.esc(OPC.fmtDateTime ? OPC.fmtDateTime(sa.generatedAt) : sa.generatedAt || '') +
          ' · 根目录 robots.txt：' + (sa.files && sa.files['/robots.txt'] && sa.files['/robots.txt'].present ? '存在' : '缺失') +
          ' · sitemap：' + (sa.files && sa.files['/sitemap.xml'] && sa.files['/sitemap.xml'].present ? '存在' : '缺失') +
          ' · llms.txt：' + (sa.files && sa.files['/llms.txt'] && sa.files['/llms.txt'].present ? '存在' : '缺失') +
          ' · ai.json：' + (sa.files && sa.files['/ai.json'] && sa.files['/ai.json'].present ? '存在' : '缺失') +
          '。只审计公开页面；外部排名、索引和真实 AI 引用需另接官方数据源。</div>' +
          ((ss.topIssues || []).length ? '<div class="hint" style="margin-top:6px"><b>优先问题：</b>' + ss.topIssues.slice(0, 6).map(function (x) { return OPC.esc((x.title || x.id) + (x.pages > 1 ? ' ×' + x.pages : '')); }).join('；') + '</div>' : '') +
          ((sa.warnings || []).length ? '<div class="hint">' + OPC.esc(sa.warnings.join('；')) + '</div>' : '') +
          '</div>';
      }
      h += card('交付清单 · ' + selected.clientName, '每项都有真实状态与下一步',
        authInfo + themeInfo + seoInfo + seoAuditInfo +
        (next ? '<div class="alert info" style="margin-bottom:10px"><b>下一步：</b>' + OPC.esc(next.label) + ' — ' + OPC.esc(next.detail) + '<br><span class="hint">' + OPC.esc(next.guide) + '</span></div>' : '') +
        '<div class="table-wrap"><table class="dt"><thead><tr><th>环节</th><th>方式</th><th>状态</th><th>真实结果</th><th>怎么做</th></tr></thead><tbody>' +
        checks.map(function (c) {
          return '<tr><td><b>' + OPC.esc(c.label) + '</b><div class="hint">' + OPC.esc(c.group) + '</div></td>' +
            '<td>' + OPC.esc(dlvMode(c.mode)) + '</td>' +
            '<td>' + dlvPill(c.status) + (c.mode === 'manual' ? '<div style="margin-top:4px">' + btn(c.status === 'pass' ? '撤销确认' : '标记完成', 'act.delivery.mark', 'ghost sm', selected.id + '|' + c.key) + '</div>' : '') + '</td>' +
            '<td>' + OPC.esc(c.detail || '—') + (c.code ? '<div class="hint">' + OPC.esc(c.code) + '</div>' : '') + '</td>' +
            '<td class="hint">' + OPC.esc(c.guide) + (c.admin ? '<br><span style="color:var(--text-3)">操作位置：' + OPC.esc(c.admin) + '</span>' : '') + '</td></tr>';
        }).join('') + '</tbody></table></div>' +
        '<div class="hint" style="margin-top:8px">检查时间：' + OPC.esc(selected.lastCheckAt || '尚未检查') + '。系统能读到的都读；读不到的明确标“人工”，不写成已通过。</div>');
    }
    box.innerHTML = h;
    var tp = document.getElementById('dlv_theme_package');
    var gallery = document.getElementById('dlv_theme_gallery');
    var pkgs = (S.delivery.themePackages || []).filter(function (x) { return !x.legacy; });
    if (tp) {
      if (pkgs.length) {
        tp.innerHTML = pkgs.map(function (x) { return '<option value="' + OPC.esc(x.id) + '">' + OPC.esc(x.name) + '</option>'; }).join('');
        tp.value = pkgs.some(function (x) { return x.id === '3c-v1'; }) ? '3c-v1' : pkgs[0].id;
      } else tp.innerHTML = '<option value="">暂无主题包</option>';
    }
    function pickTheme(id) {
      if (tp && Array.from(tp.options).some(function (o) { return o.value === id; })) tp.value = id;
      if (gallery) gallery.querySelectorAll('[data-theme-card]').forEach(function (c) {
        var on = c.getAttribute('data-theme-card') === id;
        c.style.borderColor = on ? 'var(--teal, #0E8F7A)' : 'var(--line, #d9e0da)';
        c.style.boxShadow = on ? '0 0 0 2px color-mix(in srgb, var(--teal, #0E8F7A) 18%, transparent)' : 'none';
        c.setAttribute('aria-pressed', on ? 'true' : 'false');
      });
    }
    if (gallery) {
      gallery.innerHTML = pkgs.map(function (x) {
        var pal = x.palette || {};
        return '<button type="button" data-theme-card="' + OPC.esc(x.id) + '" aria-pressed="false" style="text-align:left;border:1px solid var(--line,#d9e0da);border-radius:10px;padding:10px;background:var(--card,#fff);cursor:pointer">' +
          '<div style="display:flex;gap:6px;margin-bottom:6px">' +
          '<span style="width:18px;height:18px;border-radius:50%;background:' + OPC.esc(pal.accent || '#0E8F7A') + ';display:inline-block"></span>' +
          '<span style="width:18px;height:18px;border-radius:50%;background:' + OPC.esc(pal.background || '#f4f7f5') + ';display:inline-block;border:1px solid #ccc"></span>' +
          '<span style="width:18px;height:18px;border-radius:50%;background:' + OPC.esc(pal.night || '#06100f') + ';display:inline-block"></span></div>' +
          '<b style="font-size:13px">' + OPC.esc(x.name) + '</b>' +
          '<div class="hint" style="margin-top:4px">' + OPC.esc(x.industry || '') + ' · ' + OPC.esc(x.style || '') + '</div>' +
          '<div class="hint" style="margin-top:4px">适合：' + OPC.esc(x.bestFor || '') + '</div></button>';
      }).join('');
      gallery.querySelectorAll('[data-theme-card]').forEach(function (card) {
        card.addEventListener('click', function () { pickTheme(card.getAttribute('data-theme-card')); });
      });
      if (tp) pickTheme(tp.value);
    }
    var ds = document.getElementById('dlv_design_service');
    if (ds && !ds.getAttribute('data-bound')) {
      ds.setAttribute('data-bound', '1');
    }
  }
  function dlvThemeName(id) {
    var hit = (S.delivery.themePackages || []).filter(function (x) { return x.id === id; })[0];
    return hit ? hit.name : (id || '未选择');
  }
  function dlvDesignLabel(key) {
    var map = { theme_only: '标准主题包（自助配置）', brand_visual: '品牌视觉定制（主题与视觉代调）', ux_plus: '高级 UI/UX 陪跑（页面动线与转化优化）', not_sure: '先看方案再定服务' };
    return map[key] || '先看方案再定服务';
  }
  function loadDelivery() {
    var packagesP = OPC.apiGet('/api/theme-packages').then(function (tp) {
      S.delivery.themePackages = (tp && tp.packages) || [];
    }).catch(function () {});
    var deliveryP = OPC.guard(OPC.apiGet('/api/shopify/delivery'), function (e) {
      var box = document.getElementById('dlv_body');
      if (box) box.innerHTML = '<div class="alert danger"><b>交付列表没有读出来</b>' +
        '<div class="hint">' + OPC.esc((e && (e.msg || e.message)) || '网络异常，请稍后刷新') + '</div></div>';
    });
    Promise.all([deliveryP, packagesP]).then(function (arr) {
      var r = arr[0]; if (!r) return;
      S.delivery.list = r.list || [];
      S.delivery.intakeOwner = r.intakeOwner || '';
      if (!S.delivery.selected && S.delivery.list.length) S.delivery.selected = S.delivery.list[0].id;
      dlvRender();
    });
  }
  function viewDelivery(c) {
    c.innerHTML = pageHead('独立站建店交付',
      '客户只填需求；系统自动检查店铺、生成页面、留证，支付/域名/主题设计由人确认。',
      btn('刷新', 'act.delivery.reload', 'ghost')) +
      '<div id="dlv_body"><p class="hint">正在读取…</p></div>';
    loadDelivery();
  }

  function lndEnsureState() {
    if (!S.landing) S.landing = { templates: [], pages: [], selected: '', shop: '' };
    if (!S.dist) S.dist = { rows: [], channels: {}, loaded: false };
  }
  function lndSelected() {
    lndEnsureState();
    return (S.landing.pages || []).filter(function (x) { return x.id === S.landing.selected; })[0] || null;
  }
  function lndRenderForm() {
    lndEnsureState();
    var box = document.getElementById('lnd_form');
    if (!box) return;
    S.landing.dirty = false;
    box.oninput = function (ev) { if (ev.target.id !== 'lnd_shop_publish') S.landing.dirty = true; };
    var tpls = S.landing.templates || [];
    if (!tpls.length) { box.innerHTML = '<div class="alert warn">当前没有可用行业模板。</div>'; return; }
    var p = lndSelected() || {};
    var opts = tpls.map(function (t) {
      return '<option value="' + OPC.esc(t.slug) + '"' + (p.templateSlug === t.slug || (!p.templateSlug && t.slug === 'electronics') ? ' selected' : '') + '>' + OPC.esc(t.name || t.industry || t.slug) + '</option>';
    }).join('');
    var faqText = (p.faqs || []).map(function (f) { return (f.q || '') + '|' + (f.a || ''); }).join('\n');
    box.innerHTML = '<div class="form-grid c3">' +
      field('行业模板', '<select id="lnd_tpl">' + opts + '</select>') +
      field('页面语言标识（仅联合国六种官方语言；文案需自行填写该语言）', '<select id="lnd_lang">' +
        [['ar', '阿拉伯语'], ['zh-CN', '中文'], ['en', '英语'], ['fr', '法语'], ['ru', '俄语'], ['es', '西班牙语']].map(function (x) {
          return '<option value="' + x[0] + '"' + ((p.lang || 'en') === x[0] ? ' selected' : '') + '>' + x[1] + '</option>';
        }).join('') + '</select>') +
      field('品牌名', '<input id="lnd_brand" value="' + OPC.esc(p.brandName || '') + '" placeholder="你的品牌名">') +
      field('页面网址短名', '<input id="lnd_slug" value="' + OPC.esc(p.publicSlug || '') + '" placeholder="例如 my-brand">') +
      field('主标题', '<input id="lnd_title" value="' + OPC.esc(p.title || '') + '" placeholder="首屏主标题">') +
      field('副标题', '<input id="lnd_subtitle" value="' + OPC.esc(p.subtitle || '') + '" placeholder="一句真实卖点与说明">') +
      field('主图网址', '<input id="lnd_image" value="' + OPC.esc(p.imageUrl || '') + '" placeholder="https://… 或 /uploads/…">') +
      field('按钮文字', '<input id="lnd_cta_label" value="' + OPC.esc(p.ctaLabel || 'Contact us') + '">') +
      field('按钮链接', '<input id="lnd_cta_url" value="' + OPC.esc(p.ctaUrl || '') + '" placeholder="https://…（可空，默认留资表单）">') +
      field('搜索标题（可空自动生成）', '<input id="lnd_seo_title" value="' + OPC.esc(p.seoTitle || '') + '">') +
      field('搜索描述（可空自动生成）', '<input id="lnd_seo_desc" value="' + OPC.esc(p.seoDescription || '') + '">') +
      field('常见问题（每行：问题|答案）', '<textarea id="lnd_faqs" rows="3" placeholder="问题|直接答案">' + OPC.esc(faqText) + '</textarea>', '', 2) +
      field('发布到 Shopify 的店铺域名', '<input id="lnd_shop" value="' + OPC.esc(p.shopDomain || S.landing.shop || '') + '" placeholder="your-store.myshopify.com">') +
      '</div>' +
      '<div class="row" style="margin-top:10px">' + btn('保存落地页', 'act.landing.save', 'primary') +
      btn('发布到平台域名', 'act.landing.publish_local', 'teal') +
      btn('推送到 Shopify', 'act.landing.publish_shopify', 'ghost') +
      (p.id ? btn('删除', 'act.landing.remove', 'danger') + btn('新建落地页', 'act.landing.new', 'ghost') : '') + '</div>' +
      '<label style="display:flex;gap:6px;align-items:center;margin-top:8px;font-size:12px"><input type="checkbox" id="lnd_shop_publish"> 确认时在 Shopify 公开页面（默认仅草稿；与平台发布分开）</label>' +
      '<p class="hint" id="lnd_msg" style="margin-top:8px">保存后可在下方点“编辑”；发布到平台域名后页面在 /l/短名 可访问；发布到 Shopify 需要该店已连接 Guixin Connector 且有内容写入权限。</p>';
  }
  function lndRenderList() {
    lndEnsureState();
    var box = document.getElementById('lnd_list');
    if (!box) return;
    var rows = S.landing.pages || [];
    if (!rows.length) { box.innerHTML = '<p class="hint">还没有落地页。填写上方资料并保存即可创建。</p>'; return; }
    box.innerHTML = rows.map(function (p) {
      var status = p.status === 'published' ? (p.unpublishedChanges ? '<span class="pill warn">平台有未发布修改</span>' : '<span class="pill ok">平台已发布</span>') : '<span class="pill warn">草稿</span>';
      var links = '';
      if (p.status === 'published') links += ' <a class="btn ghost sm" href="/l/' + OPC.esc((p.live || p).publicSlug) + '" target="_blank" rel="noopener">看平台页面</a>';
      if (p.shopifyPage && p.shopifyPage.isPublished && p.shopifyPage.url) links += ' <a class="btn ghost sm" href="' + OPC.esc(p.shopifyPage.url) + '" target="_blank" rel="noopener">看 Shopify 页面</a>';
      else if (p.shopifyPage && p.shopifyPage.adminUrl) links += ' <a class="btn ghost sm" href="' + OPC.esc(p.shopifyPage.adminUrl) + '" target="_blank" rel="noopener">Shopify 后台草稿</a>';
      return '<div style="border:1px solid var(--line);border-radius:10px;padding:10px;margin-bottom:8px">' +
        '<div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap"><b>' + OPC.esc(p.brandName || p.publicSlug) + '</b> ' + status +
        '<span class="hint">模板：' + OPC.esc(p.templateSlug) + ' · 短名：/l/' + OPC.esc(p.publicSlug) + '</span>' +
        '<span style="margin-left:auto">' + btn('编辑', 'act.landing.edit', 'ghost sm', p.id) + links + '</span></div>' +
        '<div class="hint" style="margin-top:4px">' + OPC.esc(p.title || '') + '</div></div>';
    }).join('');
  }
  function loadLanding() {
    lndEnsureState();
    var form = document.getElementById('lnd_form');
    if (form) form.innerHTML = '读取模板中…';
    Promise.all([OPC.apiGet('/api/landing/templates'), OPC.apiGet('/api/landing/pages')]).then(function (arr) {
      var t = arr[0], p = arr[1];
      S.landing.templates = (t && t.templates) || [];
      S.landing.pages = (p && p.pages) || [];
      if (S.landing.selected && !lndSelected()) S.landing.selected = '';
      if (!S.landing.selected && S.landing.pages.length) S.landing.selected = S.landing.pages[0].id;
      lndRenderForm(); lndRenderList();
    }).catch(function (e) {
      if (form) form.innerHTML = '<div class="alert danger">读取落地页失败：' + OPC.esc((e && e.msg) || '请稍后重试') + '</div>';
    });
  }
  function viewLanding(host) {
    lndEnsureState();
    host.innerHTML = pageHead('行业落地页',
      '选行业模板、填写真实品牌资料，生成带搜索与问答结构的落地页；可发布到平台页面或 Shopify 页面。',
      btn('刷新', 'act.landing.reload', 'ghost')) +
      '<div class="card"><header><h2>① 模板与内容</h2><span class="desc">模板里的示例图片和示例产品规格不会被当成你的产品；只发布你填写的真实信息。</span></header><div class="body" id="lnd_form">读取中…</div></div>' +
      '<div class="card"><header><h2>② 已保存的落地页</h2></header><div class="body" id="lnd_list">读取中…</div></div>';
    loadLanding();
  }
  function distRender() {
    lndEnsureState();
    var form = document.getElementById('dist_form');
    var list = document.getElementById('dist_list');
    if (!form || !list) return;
    var channels = S.dist.channels || {};
    if (!Object.keys(channels).length) { form.innerHTML = '<p class="hint">正在读取渠道配置…</p>'; return; }
    var checks = Object.keys(channels).map(function (k) {
      return '<label style="display:inline-flex;align-items:center;gap:4px;margin-right:12px;font-size:12px"><input type="checkbox" class="dist_ch" value="' + OPC.esc(k) + '" checked> ' + OPC.esc(channels[k].label || k) + '</label>';
    }).join('');
    form.innerHTML = '<div class="form-grid c3">' +
      field('所属店铺', '<select id="dist_shop"><option value="">不关联店铺</option>' + (S.dist.shops || []).map(function (s) {
        return '<option value="' + OPC.esc(s.shopDomain) + '">' + OPC.esc((s.name || '') + ' · ' + s.shopDomain) + '</option>';
      }).join('') + '</select>') +
      field('内容类型', '<select id="dist_type"><option value="article">博客文章</option><option value="product">商品</option><option value="manual">其他内容</option></select>') +
      field('内容标题', '<input id="dist_title" placeholder="文章或商品标题">') +
      field('原文链接', '<input id="dist_url" placeholder="https://你的网站/文章">') +
      field('活动名（用于来源统计）', '<input id="dist_campaign" placeholder="例如 spring-guide">') +
      field('计划时间（当地时间，不会自动发布）', '<input id="dist_at" type="datetime-local">') +
      field('分发渠道', '<div>' + checks + '</div>', '', 2) +
      field('摘要/核心事实', '<textarea id="dist_summary" rows="2" placeholder="只写可核对的事实，不编造"></textarea>', '', 2) +
      field('要点（每行一条）', '<textarea id="dist_points" rows="3" placeholder="要点一\n要点二"></textarea>', '', 2) +
      '</div><div class="row" style="margin-top:10px">' + btn('生成分发包', 'act.dist.create', 'primary') + '</div>' +
      '<p class="hint" id="dist_msg" style="margin-top:8px">系统会生成各平台文案与带来源追踪信息的链接；不会自动登录第三方社交账号，需人工核对后复制发布。</p>';
    var rows = S.dist.rows || [];
    if (!rows.length) { list.innerHTML = '<p class="hint">还没有分发包。</p>'; return; }
    list.innerHTML = rows.map(function (d) {
      var vs = (d.variants || []).map(function (v) {
        var key = d.id + '|' + v.channel;
        return '<div style="border-top:1px solid var(--line);padding:8px 0"><div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap"><b>' + OPC.esc(v.label || v.channel) + '</b>' +
          (v.published ? '<span class="pill ok">已手动登记发布</span>' : '') +
          '<span style="margin-left:auto">' + btn('编辑文案', 'act.dist.edit', 'ghost sm', key) + btn('复制文案', 'act.dist.copy', 'ghost sm', key) + (v.published ? '' : btn('标记已发布', 'act.dist.published', 'ghost sm', key)) + '</span></div>' +
          '<div class="hint" style="white-space:pre-wrap;margin-top:4px">' + OPC.esc(v.text || '') + '</div>' +
          (v.externalUrl ? '<div class="hint">发布链接：' + OPC.esc(v.externalUrl) + '</div>' : '') + '</div>';
      }).join('');
      return '<div style="border:1px solid var(--line);border-radius:10px;padding:10px;margin-bottom:10px"><div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap"><b>' + OPC.esc(d.title) + '</b><span class="pill">' + OPC.esc(d.status) + '</span>' +
        '<span class="hint">' + OPC.esc((d.shopDomain ? d.shopDomain + ' · ' : '') + (d.scheduledAt ? ('计划 ' + new Date(d.scheduledAt).toLocaleString()) : '未排期')) + '</span>' +
        '<span style="margin-left:auto">' + btn('删除', 'act.dist.remove', 'danger sm', d.id) + '</span></div>' + vs + '</div>';
    }).join('');
  }
  function loadDistribution() {
    lndEnsureState();
    OPC.apiGet('/api/distribution/list').then(function (r) {
      S.dist.channels = (r && r.channels) || {};
      S.dist.shops = (r && r.shops) || [];
      S.dist.rows = (r && r.distributions) || [];
      S.dist.loaded = true;
      distRender();
    }).catch(function (e) {
      var box = document.getElementById('dist_list');
      if (box) box.innerHTML = '<div class="alert danger">读取分发记录失败：' + OPC.esc((e && e.msg) || '请稍后重试') + '</div>';
    });
  }
  function viewDistribution(host) {
    lndEnsureState();
    host.innerHTML = pageHead('内容分发',
      '把文章或商品内容拆成多平台版本并生成带来源追踪的链接；系统不自动登录第三方账号，需人工核对后发布。',
      btn('刷新', 'act.dist.reload', 'ghost')) +
      '<div class="card"><header><h2>① 生成分发包</h2></header><div class="body" id="dist_form">读取中…</div></div>' +
      '<div class="card"><header><h2>② 分发记录</h2></header><div class="body" id="dist_list">读取中…</div></div>';
    loadDistribution();
  }
  function loadStoreApps(shop) {
    var box = document.getElementById('st_apps');
    if (!box) return;
    if (!shop) { box.innerHTML = '<p class="hint">先选择一家 Shopify 店铺。</p>'; return; }
    box.innerHTML = '读取推荐 APP 清单中…';
    OPC.apiGet('/api/apps/recommendations?shop=' + encodeURIComponent(shop)).then(function (r) {
      if (!r || !r.ok) { box.innerHTML = '<div class="alert warn">' + OPC.esc((r && r.msg) || '读取失败') + '</div>'; return; }
      var items = r.items || [];
      box.innerHTML = '<p class="hint">' + OPC.esc(r.note || '') + '</p>' + items.map(function (a) {
        var st = a.status === 'installed' ? '<span class="pill ok">' + (a.evidence === 'oauth' ? '曾授权连接' : '商家已确认') + '</span>' : (a.status === 'skipped' ? '<span class="pill warn">暂不需要</span>' : '<span class="pill">未开始</span>');
        return '<div style="border-bottom:1px solid var(--line);padding:8px 0"><div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap"><b>' + OPC.esc(a.name) + '</b>' + (a.required ? '<span class="pill info">必需</span>' : '') + st +
          '<span style="margin-left:auto">' + (a.required ? (a.evidence === 'oauth' ? (a.webhooksReady ? '已登记同步通知' : '同步通知待核对') : '请在我的店铺连接') : btn('我已安装', 'act.apps.status', 'teal sm', shop + '|' + a.id + '|installed')) +
          (a.required ? '' : btn('暂不需要', 'act.apps.status', 'ghost sm', shop + '|' + a.id + '|skipped')) + '</span></div>' +
          '<div class="hint">' + OPC.esc(a.purpose) + '</div><div class="hint">安装方式：' + OPC.esc(a.installHint) + '</div></div>';
      }).join('');
    }).catch(function (e) { box.innerHTML = '<div class="alert danger">读取推荐 APP 失败：' + OPC.esc((e && e.msg) || '请稍后重试') + '</div>'; });
  }

  function viewBlog(host) { global.OPCEditorial.viewBlog(host); }
  function viewCopy(host) { global.OPCEditorial.viewCopy(host); }
  function viewContentBatch(host) { if (global.OPCContentBatch) global.OPCContentBatch.view(host); }
  function viewAiVisibility(host) { if (global.OPCAiVisibility) global.OPCAiVisibility.view(host); }

  var serviceStates = { submitted: '待接单', claimed: '处理中', delivered: '待商家确认', confirmed: '已验收' };
  var serviceActions = { create: '提交申请', claim: '接单', deliver: '提交交付结果', reopen: '请补充', confirm: '确认验收' };
  var priorities = ['', '普通', '优先', '专属'];
  function renderServices(box, data, reload) {
    var options = data.options || [], tickets = data.tickets || [];
    var available = options.filter(function (o) { return o.available; });
    var title = data.admin ? '商家服务队列' : '申请服务';
    function ticketHtml(t, i) {
      var actions = [], needsText = false;
      if (data.admin && t.status === 'submitted') actions.push('claim');
      if (data.admin && t.status === 'claimed' && t.assignee === OPC.session.user().username) { actions.push('deliver'); needsText = true; }
      if (!data.admin && t.status === 'delivered') { actions.push('confirm', 'reopen'); needsText = true; }
      return '<article class="service-ticket"><div class="qprog-head"><b>' + OPC.esc(t.label) + ' · ' + priorities[t.priority] + '</b>' +
        '<span class="pill ' + (t.status === 'confirmed' ? 'ok' : 'warn') + '">' + OPC.esc(serviceStates[t.status]) + '</span></div>' +
        '<div class="hint">' + (data.admin ? OPC.esc(t.owner) + ' · ' : '') + OPC.esc(OPC.fmtDate(t.createdAt)) +
        (t.assignee ? ' · 对接人：' + OPC.esc(t.assignee) : '') + '</div>' +
        t.history.map(function (h) {
          return '<p><b>' + OPC.esc(serviceActions[h.action]) + '</b> ' + OPC.esc(h.message) + '</p>';
        }).join('') +
        (needsText ? '<textarea data-service-reply id="service_reply_' + i + '" rows="2" maxlength="1500" aria-label="处理说明" placeholder="' +
          (data.admin ? '填写实际交付内容或结果' : '如需补充，请说明缺少什么；验收时可留空') + '"></textarea>' : '') +
        '<div class="btnrow">' + actions.map(function (act) {
          return '<button type="button" class="btn ' + (act === 'reopen' ? 'ghost' : 'teal') + '" data-index="' + i +
            '" data-service-action="' + act + '">' + serviceActions[act] + '</button>';
        }).join('') + '</div></article>';
    }
    box.innerHTML = '<div class="qprog-head"><h3>' + title + '</h3>' +
      '<button type="button" class="btn ghost sm" id="service_reload">刷新工单</button></div>' +
      (data.admin ? '<p class="hint">先处理专属、优先工单，同级按提交时间排序。商家确认后才算验收。</p>' :
        '<p class="hint">每类服务同时处理一张申请。请勿提供密码、密钥、客户或订单个人信息。</p>' +
        '<ul>' + options.map(function (o) {
          return '<li>' + OPC.esc(o.label) + ' · ' + (o.activeId ? '已有工单' : o.remaining === 0 ? '已使用' :
            o.remaining === 1 ? '剩余 1 次' : '可申请') + '</li>';
        }).join('') + '</ul>' +
        (available.length ? '<div class="field"><label for="service_kind">选择服务</label>' +
          select('service_kind', available.map(function (o) { return [o.kind, o.label]; })) +
          '<div class="hint" id="service_detail"></div></div><div class="field"><label for="service_message">需要什么帮助？</label>' +
          '<textarea id="service_message" rows="3" maxlength="1500"></textarea></div>' +
          '<button type="button" class="btn primary" id="service_create">提交申请</button>' : '')) +
      '<div id="service_status" role="status"></div>' + (tickets.length ? tickets.map(ticketHtml).join('') : '<p class="hint">暂无工单。</p>');
    var kind = box.querySelector('#service_kind');
    var msg = box.querySelector('#service_status');
    function sendService(button, action, row) {
      if (button.disabled) return;
      var payload = { action: action };
      if (action === 'create') { payload.kind = kind.value; payload.message = OPC.value('service_message'); }
      else { payload.id = tickets[row].id; payload.message = OPC.value('service_reply_' + row); }
      if (['create', 'deliver', 'reopen'].indexOf(action) >= 0 && !payload.message) {
        msg.textContent = '请先填写说明。'; return;
      }
      button.disabled = true;
      OPC.apiPost('/api/plans/service', payload).then(function (r) {
        if (!r || !r.ok || !r.ticket) throw { msg: '未确认处理结果，请先刷新查看。' };
        if (document.getElementById(box.id) !== box) return;
        OPC.toastOk(r.duplicate ? '已显示原工单，未重复提交。' : '已更新：' + serviceStates[r.ticket.status]);
        reload();
      }).catch(function (err) {
        msg.textContent = err.msg || '操作未完成。请检查网络后重试。';
        OPC.toastErr(msg.textContent);
      }).finally(function () { button.disabled = false; });
    }
    box.querySelector('#service_reload').addEventListener('click', reload);
    if (kind) {
      kind.value = available[0].kind;
      function detail() {
        var item = available.filter(function (o) { return o.kind === kind.value; })[0];
        box.querySelector('#service_detail').textContent = item ? item.detail : '';
      }
      kind.addEventListener('change', detail); detail();
      var create = box.querySelector('#service_create');
      create.addEventListener('click', function () { sendService(create, 'create'); });
    }
    box.querySelectorAll('[data-service-action]').forEach(function (button) {
      button.addEventListener('click', function () { sendService(button, button.getAttribute('data-service-action'), Number(button.getAttribute('data-index'))); });
    });
  }
  function loadServiceQueue() {
    var box = document.getElementById('admin_services');
    if (!box) return;
    OPC.apiGet('/api/plans').then(function (r) {
      if (box !== document.getElementById('admin_services')) return;
      if (!r.service || !r.service.admin) throw Error();
      renderServices(box, r.service, loadServiceQueue);
    }).catch(function () {
      box.innerHTML = '<p role="alert">工单暂未载入。</p><button type="button" class="btn ghost">重新读取</button>';
      box.querySelector('button').addEventListener('click', loadServiceQueue);
    });
  }

  function viewPlan(host) {
    host.innerHTML = pageHead('套餐与用量',
      '查看当前套餐、服务内容和额度使用情况。价格与服务以合同为准，系统不会自动扣款。',
      btn('刷新', 'act.plan.reload', 'ghost'));
    host.appendChild(el('div', '<div id="plan_body" class="card"><div class="body">正在读取套餐…</div></div>'));
    loadPlan();
  }
  function usageRow(label, used, limit) {
    var lim = (limit === null || limit === undefined || limit === Infinity) ? '不限' : String(limit);
    var pct = (Number.isFinite(limit) && limit > 0) ? Math.min(100, Math.round(Number(used || 0) / limit * 100)) : 0;
    var color = pct >= 100 ? 'red' : (pct >= 80 ? 'amber' : 'teal');
    return '<div class="usage-row"><span class="usage-label">' + OPC.esc(label) + '</span>' +
      '<span class="usage-num">' + OPC.esc(used || 0) + ' / ' + OPC.esc(lim) + '</span>' +
      '<div class="qprog-bar"><span class="qbg-' + color + '" style="width:' + pct + '%"></span></div></div>';
  }
  function loadPlan() {
    var box = document.getElementById('plan_body');
    if (!box) return;
    OPC.apiGet('/api/plans').then(function (res) {
      if (box !== document.getElementById('plan_body')) return;
      if (!res || !res.current || !res.service) throw { msg: '套餐服务信息不完整，请刷新。' };
      var cur = res.current || {}, usage = res.usage || {}, plans = res.plans || [];
      var price = cur.price ? ('建议价 ' + cur.price.monthly + ' 元/月 或 ' + cur.price.yearly + ' 元/年') : '内部账号';
      var status = cur.authorized
        ? ('已开通' +
          (cur.activatedAt ? ' · 激活 ' + OPC.fmtDate(cur.activatedAt) : '') +
          (cur.expiresAt
            ? (' · 到期 ' + OPC.fmtDate(cur.expiresAt) + (cur.expired ? '（已到期）' : (cur.daysLeft !== null && cur.daysLeft !== undefined ? '（剩 ' + cur.daysLeft + ' 天）' : '')))
            : ' · 长期有效'))
        : '尚未开通，请联系平台负责人开通';
      var html =
        '<div class="plan-current"><div><div class="plan-kicker">当前套餐</div><h2>' + OPC.esc(cur.label || '启航版') + '</h2>' +
        '<div class="hint">' + OPC.esc(cur.tagline || '') + '</div></div>' +
        '<div class="plan-price"><b>' + OPC.esc(price) + '</b><span class="pill ' + (cur.authorized ? 'ok' : 'warn') + '">' + OPC.esc(status) + '</span></div></div>' +
        '<div class="plan-usage">' +
        usageRow('店铺', usage.stores || 0, (cur.limits || {}).stores) +
        usageRow('落地页', usage.landingPages || 0, (cur.limits || {}).landingPages) +
        usageRow('内容分发', usage.distributionItems || 0, (cur.limits || {}).distributionItems) +
        usageRow('文本 tokens（本月）', usage.textTokens || 0, (cur.limits || {}).textTokens) +
        usageRow('AI 图片（本月）', usage.imageGenerations || 0, (cur.limits || {}).imageGenerations) +
        '</div>' +
        '<div class="plan-services"><b>当前套餐包含的服务</b><ul>' + (cur.services || []).map(function (s) { return '<li>' + OPC.esc(s) + '</li>'; }).join('') + '</ul>' +
        (cur.notes ? '<div class="hint">' + OPC.esc(cur.notes) + '</div>' : '') + '</div>' +
        '<section class="service-desk" id="merchant_services"></section>' +
        '<div class="plan-grid">' + plans.map(function (p) {
          var pr = p.price ? ('<b>' + p.price.monthly + ' 元/月</b><span>或 ' + p.price.yearly + ' 元/年</span>') : '<b>内部账号</b>';
          var lim = p.limits || {};
          return '<div class="plan-card' + (p.id === cur.id ? ' current' : '') + '"><div class="plan-card-head"><h3>' + OPC.esc(p.label) + '</h3>' + pr + '</div>' +
            '<div class="hint">' + OPC.esc(p.tagline) + '</div>' +
            '<ul class="plan-limits"><li>店铺上限：' + OPC.esc(lim.stores) + '</li><li>用户上限：' + OPC.esc(lim.users) + '</li><li>文本 tokens/月：' + OPC.esc(lim.textTokens) + '</li><li>AI 图片/月：' + OPC.esc(lim.imageGenerations) + '</li><li>落地页上限：' + OPC.esc(lim.landingPages) + '</li><li>内容分发上限：' + OPC.esc(lim.distributionItems) + '</li></ul>' +
            '<ul>' + (p.services || []).map(function (s) { return '<li>' + OPC.esc(s) + '</li>'; }).join('') + '</ul>' +
            (p.notes ? '<div class="hint">' + OPC.esc(p.notes) + '</div>' : '') + '</div>';
        }).join('') + '</div>';
      box.innerHTML = html;
      renderServices(document.getElementById('merchant_services'), res.service, loadPlan);
    }).catch(function (e) {
      if (box) box.innerHTML = '<div class="alert danger">读取套餐失败：' + OPC.esc((e && e.msg) || '请稍后重试') + '</div>';
    });
  }

  var RETRO_STATUS = { critical: ['danger', '立即核对'], warning: ['warn', '需关注'], missing: ['warn', '缺数据'], ok: ['ok', '正常'] };
  function viewRetrospective(host) {
    host.innerHTML = pageHead('经营复盘', '先确定要解决的问题，记录一个具体行动。下次回来，用实际结果检查它有没有用。',
      btn('刷新', 'act.retro.reload', 'ghost'));
    host.appendChild(el('div', '<div class="row retro-period">' +
      '<div class="field"><label for="retro_period">复盘周期</label>' +
      select('retro_period', [['week', '本周'], ['month', '本月'], ['custom', '自定义']]) + '</div>' +
      '<div id="retro_dates" hidden><label>从 <input type="date" id="retro_from"></label> <label>至 <input type="date" id="retro_to"></label>' +
      '<button class="btn ghost sm" id="retro_query" type="button">查看这段时间</button></div></div>' +
      '<div id="retro_focus" aria-live="polite">正在读取真实数据…</div>' +
      '<div id="retro_form" style="margin-top:14px"></div><div id="retro_history" style="margin-top:14px"></div>'));
    var period = document.getElementById('retro_period');
    period.value = 'week';
    period.addEventListener('change', function () {
      document.getElementById('retro_dates').hidden = period.value !== 'custom';
      loadRetrospective();
    });
    document.getElementById('retro_query').addEventListener('click', function () { loadRetrospective(); });
    ['retro_from', 'retro_to'].forEach(function (name) {
      document.getElementById(name).addEventListener('change', function () { loadRetrospective(); });
    });
    loadRetrospective();
  }
  function retroEntries() {
    var sections = {};
    document.querySelectorAll('[data-retro-note]').forEach(function (note) {
      var key = note.getAttribute('data-retro-note');
      var field = document.querySelector('[data-retro-action="' + key + '"]');
      sections[key] = { note: note.value || '', nextAction: field ? field.value || '' : '' };
    });
    return { sections: sections, summary: OPC.value('retro_summary') };
  }
  function saveRetrospective() {
    var box = document.getElementById('retro_focus'), button = document.getElementById('retro_save');
    if (!box || !button || button.disabled || !box._period) return;
    var data = retroEntries();
    if (!data.summary && !Object.keys(data.sections).some(function (k) { return data.sections[k].note.trim() || data.sections[k].nextAction.trim(); })) {
      OPC.toastWarn('请至少写下一条复盘结论或下一步动作'); return;
    }
    var p = box._period;
    data.periodType = p.periodType; data.periodStart = p.periodStart; data.periodEnd = p.periodEnd;
    button.disabled = true;
    OPC.apiPost('/api/retrospective', data).then(function (res) {
      if (!res || !res.ok || !res.review || !res.review.id) throw { msg: '尚未确认保存结果，请刷新核对。' };
      if (button !== document.getElementById('retro_save')) return;
      OPC.toastOk(res.note || '复盘已保存');
      delete box._drafts[box._key];
      loadRetrospective(true);
    }).catch(function (err) { OPC.toastErr(err.msg || '未保存，请保留内容并重试。'); })
      .finally(function () { button.disabled = false; });
  }
  function retroHistory(history) {
    var hist = document.getElementById('retro_history');
    var pending = history.reduce(function (n, r) { return n + (r.nextActions || []).filter(function (a) { return !a.finishedAt; }).length; }, 0);
    hist.innerHTML = '<div class="card"><header><h2>历史复盘 · ' + pending + ' 项待复核</h2><span class="desc">全部周期，按保存时间倒序</span></header><div class="body">' +
      (history.length ? history.map(function (r, i) {
        return '<div class="retro-history-row"><b>' + OPC.esc(r.periodStart + ' 至 ' + r.periodEnd) + '</b> · ' + OPC.esc(r.summary || '未填写总结') +
          '<details><summary>查看保存时的事实和判断</summary>' + ((r.snapshot && r.snapshot.sections) || []).map(function (s) {
            var note = (r.sections || {})[s.key];
            return '<p><b>' + OPC.esc(s.title) + '</b> ' + OPC.esc((s.evidence || []).join('；')) + '</p>' +
              (note && note.note ? '<p>判断：' + OPC.esc(note.note) + '</p>' : '');
          }).join('') + '</details>' +
          (r.nextActions || []).map(function (a, j) {
            var id = 'retro_result_' + i + '_' + j;
            return '<div class="retro-follow"><b>' + OPC.esc(a.text) + '</b>' +
              (a.finishedAt ? '<p>已复核 · ' + OPC.esc(OPC.fmtDate(a.finishedAt)) + '：' + OPC.esc(a.result) + '</p>' :
                '<label for="' + id + '">实际做了什么，结果如何？</label><input id="' + id + '" data-retro-result="1" maxlength="1500">' +
                '<button class="btn ghost sm" type="button" data-retro-finish="' + id + '" data-review="' + i + '" data-item="' + j + '">记录复核结果</button>') + '</div>';
          }).join('') + '</div>';
      }).join('') : '<div class="alert info">还没有保存过复盘记录。先从上面的建议开始。</div>') + '</div></div>';
    hist.querySelectorAll('[data-retro-finish]').forEach(function (button) {
      button.addEventListener('click', function () {
        if (button.disabled) return;
        var review = history[Number(button.getAttribute('data-review'))];
        var action = review.nextActions[Number(button.getAttribute('data-item'))];
        var result = OPC.value(button.getAttribute('data-retro-finish'));
        if (!result) { OPC.toastWarn('请先写下实际结果。'); return; }
        button.disabled = true;
        OPC.apiPost('/api/retrospective/finish', { reviewId: review.id, actionKey: action.key, result: result }).then(function (r) {
          if (!r || !r.ok || !r.review) throw { msg: '没有确认保存结果。' };
          if (hist !== document.getElementById('retro_history') || !hist.contains(button)) return;
          var input = document.getElementById(button.getAttribute('data-retro-finish'));
          if (!input || !button.parentNode) return;
          button.parentNode.textContent = action.text + ' · 已复核：' + result;
          var h2 = hist.querySelector('h2');
          if (h2) h2.textContent = '历史复盘 · ' + (--pending) + ' 项待复核';
        }).catch(function (err) { OPC.toastErr(err.msg || '复核未保存，请重试。'); })
          .finally(function () { button.disabled = false; });
      });
    });
  }
  function loadRetrospective(clear) {
    var focusBox = document.getElementById('retro_focus'), form = document.getElementById('retro_form');
    if (!focusBox || !form) return;
    var generation = focusBox._generation = (focusBox._generation || 0) + 1;
    var drafts = focusBox._drafts = focusBox._drafts || {};
    if (clear !== true && focusBox._key && document.getElementById('retro_summary')) drafts[focusBox._key] = retroEntries();
    focusBox._key = '';
    focusBox._period = null;
    form.textContent = '';
    var type = OPC.value('retro_period') || 'week', query = '?periodType=' + encodeURIComponent(type);
    if (type === 'custom') {
      var start = OPC.value('retro_from'), end = OPC.value('retro_to');
      if (!start || !end || start > end) { focusBox.textContent = '请选择有效的开始和结束日期。'; return; }
      query += '&periodStart=' + encodeURIComponent(start) + '&periodEnd=' + encodeURIComponent(end);
    }
    focusBox.textContent = '正在核对记录…';
    function active() { return focusBox === document.getElementById('retro_focus') && generation === focusBox._generation; }
    OPC.apiGet('/api/retrospective' + query).then(function (res) {
      if (!active()) return;
      if (!res || !res.ok || !res.period || !res.suggestion || !res.sections || !res.sections.length) throw { msg: '缺少周期或复盘数据' };
      var p = focusBox._period = res.period;
      var key = focusBox._key = [p.periodType, p.periodStart, p.periodEnd].join(':');
      var draft = drafts[key] || { sections: {}, summary: '' };
      var first = res.focus[0] || res.sections[0];
      focusBox.innerHTML = '<div class="card"><header><h2>本期先看这些</h2><span class="desc">' + OPC.esc(p.periodStart + ' 至 ' + p.periodEnd) +
        ' · 对比 ' + OPC.esc(p.previousStart + ' 至 ' + p.previousEnd) + '</span></header><div class="body">' +
        '<div class="retro-lead"><b>先做这一件 · ' + OPC.esc(first.title) + '</b><p>' + OPC.esc(first.question) + '</p>' +
        '<div class="btnrow">' + btn(first.next.label, 'go.' + first.next.view, 'teal') +
        '<button type="button" class="btn ghost" id="retro_suggest">填入建议行动</button></div></div>' +
        '<p class="hint">日期按 UTC。目标取当前计划的日记录；订单按台账新增日期，回款按当前对账状态。商品、内容与履约显示当前情况，不是历史统计。</p>' +
        '<div class="retro-focus-grid">' + res.sections.map(function (s) {
          var st = RETRO_STATUS[s.status] || ['info', '待核对'];
          return '<div class="retro-focus-card"><div class="retro-focus-head"><span class="pill ' + st[0] + '">' + st[1] + '</span><b>' +
            OPC.esc(s.title) + '</b></div><ul>' + s.evidence.map(function (x) { return '<li>' + OPC.esc(x) + '</li>'; }).join('') +
            '</ul>' + btn(s.next.label, 'go.' + s.next.view, 'ghost sm') + '</div>';
        }).join('') + '</div></div></div>';
      form.innerHTML = '<div class="card"><header><h2>写下本期复盘</h2><span class="desc">可只填写重点项，保存时会同时记录数据</span></header><div class="body">' +
        '<div class="field"><label for="retro_summary">最重要的结论</label>' +
        '<textarea id="retro_summary" rows="2" maxlength="2000" placeholder="哪些变化有数据支持？还有哪些不能确定？"></textarea></div>' +
        res.sections.map(function (s) {
          return '<div class="retro-section"><b>' + OPC.esc(s.title) + '</b><div class="hint">' + OPC.esc(s.question) + '</div>' +
            '<div class="row retro-inputs"><label class="field">发现 / 原因<input maxlength="1500" data-retro-note="' + OPC.esc(s.key) + '"></label>' +
            '<label class="field">下一步动作<input maxlength="1500" data-retro-action="' + OPC.esc(s.key) + '" placeholder="谁在何时做什么，如何检查"></label></div></div>';
        }).join('') + '<button type="button" id="retro_save" class="btn primary">保存复盘</button></div></div>';
      document.getElementById('retro_summary').value = draft.summary;
      res.sections.forEach(function (s) {
        var entry = draft.sections[s.key];
        if (!entry) return;
        form.querySelector('[data-retro-note="' + s.key + '"]').value = entry.note;
        form.querySelector('[data-retro-action="' + s.key + '"]').value = entry.nextAction;
      });
      document.getElementById('retro_save').addEventListener('click', saveRetrospective);
      document.getElementById('retro_suggest').addEventListener('click', function () {
        var field = form.querySelector('[data-retro-action="' + res.suggestion.key + '"]');
        if (!field.value) field.value = res.suggestion.text;
        else OPC.toastWarn('已经有行动内容，已保留原文。');
        field.focus();
      });
      retroHistory(res.history || []);
    }).catch(function (err) {
      if (active()) focusBox.textContent = '读取复盘数据失败：' + (err.msg || '请点击刷新重试。');
    });
  }

  function install() {
    Shell.register('retrospective', viewRetrospective);
    Shell.register('plan', viewPlan);
    Shell.register('delivery', viewDelivery);
    Shell.register('select', viewSelect);
    Shell.register('preflight', viewPreflight);
    Shell.register('flowYiwu', viewFlowYiwu);
    Shell.register('growth', viewGrowth);
    Shell.register('flowShenzhen', viewFlowShenzhen);
    Shell.register('dash', viewDash);
    Shell.register('console', viewConsole);
    Shell.register('stores', viewStores);
    Shell.register('listings', viewListings);
    Shell.register('factory', viewFactory);
    Shell.register('settlement', viewSettlement);
    Shell.register('customs', viewCustoms);
    Shell.register('logistics', viewLogistics);
    Shell.register('admin', viewAdmin);
    Shell.register('eco', viewEco);
    Shell.register('rpa', viewRpa);
    Shell.register('nodes', viewNodes);
    Shell.register('ai', viewAi);
    Shell.register('changes', viewChanges);
    Shell.register('blog', viewBlog);
    Shell.register('copy', viewCopy);
    Shell.register('batchcopy', viewContentBatch);
    Shell.register('aivisibility', viewAiVisibility);
    Shell.register('landing', viewLanding);
    Shell.register('distribution', viewDistribution);
    Shell.register('support', viewSupport);
    registerActions();
  }

  global.OPCViews = {
    install: install,
    onLogout: function () {
      S.factory.batch = []; S.factory.lastSingle = null; S.listings.rows = [];
      if (global.OPCEditorial) global.OPCEditorial.reset();
      if (global.OPCContentBatch) global.OPCContentBatch.reset();
      if (global.OPCAiVisibility) global.OPCAiVisibility.reset();
      if (global.OPCOutcomes) global.OPCOutcomes.reset();
    },
    state: S
  };
})(typeof window !== 'undefined' ? window : globalThis);
