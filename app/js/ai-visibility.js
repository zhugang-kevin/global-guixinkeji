/* 商品级 AI 可见度资料中心（GEO / AEO / AIEO）。
   只展示基于商品事实生成的资料、评分与缺口；不承诺任何 AI 平台收录、排名或引用。 */
(function (global) {
  'use strict';
  var OPC = global.OPC;
  var esc = OPC.esc;
  var state = { products: [], engines: [], selectedId: '', profile: null, loaded: false, status: '' };
  var hostEl = null;

  function reset() { state = { products: [], engines: [], selectedId: '', profile: null, loaded: false, status: '' }; hostEl = null; }
  function btn(label, act, arg, cls) {
    return '<button type="button" class="btn ' + (cls || 'ghost sm') + '" data-act="' + act + '" data-arg="' + esc(arg || '') + '">' + esc(label) + '</button>';
  }
  function errText(e) {
    try { return OPC.explain ? OPC.explain(e && e.code, e && e.msg) : ((e && e.msg) || '请稍后重试'); }
    catch (_) { return (e && e.msg) || '请稍后重试'; }
  }
  function request(url) {
    return OPC.apiGet(url).then(function (r) {
      if (!r || r.ok === false) { var e = new Error((r && r.msg) || '请求未成功'); e.code = r && r.code; e.msg = r && r.msg; throw e; }
      return r;
    });
  }
  function scorePill(score) {
    var n = Number(score && typeof score === 'object' ? score.score : score) || 0;
    var cls = n >= 80 ? 'ok' : (n >= 50 ? 'info' : 'warn');
    return '<span class="pill ' + cls + '">' + esc(String(n)) + '%</span>';
  }
  function render() {
    if (!hostEl) return;
    var ps = state.products || [];
    var table = ps.length
      ? '<div class="table-wrap"><table class="dt"><thead><tr><th>商品</th><th>综合</th><th>地域定向</th><th>答案问答</th><th>AI 引用</th><th>待补资料</th><th>状态</th><th>操作</th></tr></thead><tbody>' +
        ps.map(function (p) {
          var s = p.scores || {};
          return '<tr><td><b>' + esc(p.title) + '</b><div class="hint">' + esc(p.listingId) + '</div></td>' +
            '<td>' + scorePill(s.overall) + '</td><td>' + scorePill(s.GEO) + '</td><td>' + scorePill(s.AEO) + '</td><td>' + scorePill(s.AIEO) + '</td>' +
            '<td>' + esc(String(p.missingCount || 0)) + ' 项' + ((p.missing || []).length ? '<div class="hint">' + esc(p.missing.slice(0, 4).join('、')) + '</div>' : '') + '</td>' +
            '<td>' + (p.blocked ? '<span class="pill danger">需修改</span>' : '<span class="pill ok">可生成资料</span>') + '</td>' +
            '<td>' + btn('查看 AI 资料', 'act.aiv.open', p.listingId, 'teal sm') + '</td></tr>';
        }).join('') + '</tbody></table></div>'
      : '<div class="alert info" style="margin:0">还没有商品。请先到「我的商品」保存或同步商品，再回来检查 AI 可见度资料。</div>';
    var engines = (state.engines || []).map(function (e) {
      return '<div class="hint" style="margin:4px 0"><b>' + esc(e.name) + '</b> · ' + esc((e.agents || []).join(' / ')) +
        '<div>' + esc((e.needs || []).join('；')) + '</div></div>';
    }).join('');
    var detail = '';
    var p = state.profile;
    if (p) {
      var sc = p.scores || {};
      var missing = (p.missing || []).length
        ? '<div class="alert warn" style="margin:8px 0"><b>待补资料：</b>' + esc(p.missing.map(function (m) { return m.label + '（' + m.why + '）'; }).join('；')) + '</div>'
        : '<div class="alert ok" style="margin:8px 0">关键商品资料齐全；仍需在主题中真实展示并确保页面可抓取。</div>';
      var blocked = p.blocked
        ? '<div class="alert danger" style="margin:8px 0"><b>发现禁用宣称或编造数字：</b>' + esc((p.bannedHits || []).join('；')) + '。请先修改商品资料，不要直接展示或发布这些回答。</div>' : '';
      var answers = (p.answers || []).length
        ? p.answers.map(function (a, i) {
          return '<div class="ed-block" style="margin-bottom:8px"><div class="ed-line"><b>' + esc(a.question) + '</b>' + btn('复制回答', 'act.aiv.copy', 'answer:' + i, 'ghost sm') + '</div>' +
            '<p>' + esc(a.answer) + '</p><div class="hint">依据：' + esc((a.factsUsed || []).join('、')) + '</div></div>';
        }).join('')
        : '<div class="alert info" style="margin:8px 0">商品事实不足，暂时没有可引用的回答块；不会编造内容。</div>';
      var checks = (p.checks || []).map(function (c) {
        var catLabel = { GEO: '地域定向', AEO: '答案问答', AIEO: 'AI 引用' }[c.cat] || c.cat;
        return '<li><span class="pill ' + (c.ok ? 'ok' : 'warn') + '">' + (c.ok ? '满足' : '待补') + '</span> ' + esc(catLabel + ' · ' + c.title) +
          (c.ok ? '' : '：' + esc(c.detail || '')) + '</li>';
      }).join('');
      detail = '<section class="ed-block" style="margin-top:12px" id="aiv_detail">' +
        '<div class="ed-line"><h2>' + esc(p.title || '商品') + ' · AI 可见度资料</h2><span>' +
        '综合 ' + scorePill(sc.overall) + ' · 地域定向 ' + scorePill(sc.GEO) + ' · 答案问答 ' + scorePill(sc.AEO) + ' · AI 引用 ' + scorePill(sc.AIEO) + '</span></div>' +
        '<p class="ed-sub">' + esc(p.boundary || '') + '</p>' + missing + blocked +
        '<h3>可引用回答块</h3>' + answers +
        '<div class="ed-actions" style="margin:8px 0;flex-wrap:wrap">' +
        btn('复制全部回答块', 'act.aiv.copy', 'answers', 'teal sm') +
        btn('复制商品结构化资料', 'act.aiv.copy', 'product', 'ghost sm') +
        btn('复制常见问答结构化资料', 'act.aiv.copy', 'faq', 'ghost sm') +
        btn('复制 AI 资料', 'act.aiv.copy', 'profile', 'ghost sm') +
        btn('下载 AI 资料', 'act.aiv.download', 'profile', 'ghost sm') + '</div>' +
        '<div class="hint">' + esc(p.faqNote || '') + '</div>' +
        '<details style="margin-top:8px"><summary>查看可展示回答块文本</summary><pre class="code">' + esc(p.answerMarkdown || '') + '</pre></details>' +
        '<details style="margin-top:8px"><summary>查看商品结构化数据预览</summary><pre class="code">' + esc(p.productSchema ? JSON.stringify(p.productSchema, null, 2) : '资料不足，未生成') + '</pre></details>' +
        '<details style="margin-top:8px"><summary>查看常见问答结构化数据预览</summary><pre class="code">' + esc(p.faqSchema ? JSON.stringify(p.faqSchema, null, 2) : '资料不足，未生成') + '</pre></details>' +
        '<h3>检查明细</h3><ul style="font-size:12.5px;line-height:1.9">' + checks + '</ul>' +
        (p.schemaWarnings && p.schemaWarnings.length ? '<div class="hint">结构化数据提醒：' + esc(p.schemaWarnings.join('；')) + '</div>' : '') +
        '</section>';
    }
    hostEl.innerHTML = '<div class="ed" id="aiv_workspace">' +
      '<header class="ed-head"><div><small>SHOPIFY &nbsp; / &nbsp; AI VISIBILITY</small><h1>AI 可见度（地域 / 答案 / AI 引用）</h1>' +
      '<p>按商品真实资料检查地域、答案与 AI 引用可用信息，生成可引用回答块与结构化数据预览。只代表资料准备度，不代表任何 AI 平台已收录、已引用或排名靠前。</p></div>' +
      '<div class="ed-actions">' + btn('刷新', 'act.aiv.reload', '', 'ghost') + btn('返回内容工场', 'go.copy', '', 'ghost') + '</div></header>' +
      '<section class="ed-block"><div class="ed-line"><h2>① 商品 AI 可见度</h2><span class="ed-sub">' + esc(state.status || ('共 ' + ps.length + ' 个商品')) + '</span></div>' +
      '<div id="aiv_products">' + table + '</div></section>' + detail +
      '<section class="ed-block" style="margin-top:12px"><div class="ed-line"><h2>② AI 平台与通用要求</h2></div>' +
      '<p class="ed-sub">不同平台的抓取、索引与回答由各自规则决定。下面是各平台常见爬虫名称与需要准备的公开资料，不是收录保证。</p>' +
      '<div id="aiv_engines">' + (engines || '<div class="hint">正在读取平台清单…</div>') + '</div></section></div>';
  }
  function load() {
    if (!hostEl) return;
    Promise.all([request('/api/ai-visibility/products'), request('/api/ai-visibility/engines')]).then(function (arr) {
      state.products = arr[0].products || [];
      state.engines = arr[1].engines || [];
      state.loaded = true;
      state.status = '共 ' + state.products.length + ' 个商品';
      render();
    }).catch(function (e) {
      var box = document.getElementById('aiv_products');
      if (box) box.innerHTML = '<div class="alert danger">读取 AI 可见度资料失败：' + esc(errText(e)) + '</div>';
      try { OPC.toastErr(errText(e)); } catch (_) { /* noop */ }
    });
  }
  function open(id) {
    state.selectedId = id;
    state.status = '正在读取商品资料…';
    render();
    request('/api/ai-visibility/product?id=' + encodeURIComponent(id)).then(function (r) {
      state.profile = r;
      state.status = '已生成：' + (r.title || id);
      render();
    }).catch(function (e) {
      state.status = '读取失败：' + errText(e);
      render();
      try { OPC.toastErr(errText(e)); } catch (_) { /* noop */ }
    });
  }
  function copyValue(arg) {
    var p = state.profile;
    if (!p) return;
    var text = '';
    if (String(arg).indexOf('answer:') === 0) {
      var a = (p.answers || [])[Number(String(arg).slice(7))];
      text = a ? a.question + '\n' + a.answer : '';
    } else if (arg === 'answers') text = p.answerMarkdown || '';
    else if (arg === 'product') text = p.productSchema ? JSON.stringify(p.productSchema, null, 2) : '';
    else if (arg === 'faq') text = p.faqSchema ? JSON.stringify(p.faqSchema, null, 2) : '';
    else if (arg === 'profile') text = JSON.stringify(p.aiProfile || {}, null, 2);
    if (!text) { OPC.toastWarn('没有可复制的资料'); return; }
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(function () { OPC.toastOk('已复制'); }, function () { global.prompt('请手动复制：', text); });
      } else global.prompt('请手动复制：', text);
    } catch (_) { global.prompt('请手动复制：', text); }
  }
  function downloadProfile() {
    var p = state.profile;
    if (!p) return;
    var text = JSON.stringify(p.aiProfile || {}, null, 2);
    var name = 'product-ai-profile-' + String(p.listingId || 'product').replace(/[^\w.-]+/g, '_') + '.json';
    try {
      var blob = new Blob([text], { type: 'application/json;charset=utf-8' });
      var url = URL.createObjectURL(blob);
      var a = document.createElement('a'); a.href = url; a.download = name; document.body.appendChild(a); a.click();
      if (a.parentNode) a.parentNode.removeChild(a);
      setTimeout(function () { try { URL.revokeObjectURL(url); } catch (_) { /* noop */ } }, 1500);
      OPC.toastOk('已下载商品 AI 资料');
    } catch (_) { global.prompt('请手动保存：', text); }
  }
  function view(host) { hostEl = host; render(); load(); }
  function install() {
    OPC.on('act.aiv.reload', function () { load(); });
    OPC.on('act.aiv.open', function (id) { open(id); });
    OPC.on('act.aiv.copy', function (arg) { copyValue(arg); });
    OPC.on('act.aiv.download', downloadProfile);
  }
  global.OPCAiVisibility = { install: install, view: view, reset: reset };
})(window);
