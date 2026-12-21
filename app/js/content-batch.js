/* 批量内容 / 搜索草稿工作区（平台端商家视图）。
   只生成与保存草稿；写入 Shopify 前必须由商家逐条确认，只写未发布草稿或隐藏页面。 */
(function (global) {
  'use strict';
  var OPC = global.OPC;
  var esc = OPC.esc;
  var LISTING_FIELDS = [
    ['article', 'title', '文章标题', 2],
    ['article', 'excerpt', '文章摘要', 2],
    ['article', 'content', '文章正文', 8],
    ['seo', 'meta_title', '搜索标题', 2],
    ['seo', 'meta_description', '搜索描述', 3],
    ['landing', 'brandName', '落地页品牌名', 1],
    ['landing', 'title', '落地页主标题', 2],
    ['landing', 'subtitle', '落地页副标题', 3],
    ['landing', 'ctaLabel', '按钮文字', 1],
    ['landing', 'seoTitle', '落地页搜索标题', 2],
    ['landing', 'seoDescription', '落地页搜索描述', 3]
  ];
  var TARGET_NAMES = { article: '文章草稿', seo: '搜索文案', landing: '隐藏落地页' };
  var state = { listings: [], items: [], loaded: false, dirty: false, busy: false, status: '', selectedItems: {}, selectedListings: {}, targets: { article: true, seo: true, landing: true } };
  var hostEl = null;
  var ownerKey = null;

  function reset() {
    state = { listings: [], items: [], loaded: false, dirty: false, busy: false, status: '', selectedItems: {}, selectedListings: {}, targets: { article: true, seo: true, landing: true } };
    hostEl = null; ownerKey = null;
  }
  function ensureUser() {
    var u = (OPC.session && OPC.session.user && OPC.session.user()) || {};
    var key = JSON.stringify([u.username, u.dataOwner, u.owner, u.tenantId]);
    if (ownerKey && ownerKey !== key) reset();
    ownerKey = key;
  }
  function value(id) {
    var node = document.getElementById(id);
    return node ? String(node.value || '').trim() : '';
  }
  function checked(id) {
    var node = document.getElementById(id);
    return !!(node && node.checked);
  }
  function btn(label, act, arg, cls) {
    return '<button type="button" class="btn ' + (cls || 'ghost sm') + '" data-act="' + act + '" data-arg="' + esc(arg || '') + '">' + esc(label) + '</button>';
  }
  function findItem(id) {
    for (var i = 0; i < state.items.length; i++) if (String(state.items[i].id) === String(id)) return state.items[i];
    return null;
  }
  function selectedItemIds() {
    var out = [];
    if (!hostEl) return out;
    var nodes = hostEl.querySelectorAll('.bc-item-check');
    for (var i = 0; i < nodes.length; i++) if (nodes[i].checked) out.push(nodes[i].getAttribute('data-item-id'));
    return out;
  }
  function selectedListingIds() {
    var out = [];
    if (!hostEl) return out;
    var nodes = hostEl.querySelectorAll('.bc-listing-check');
    for (var i = 0; i < nodes.length; i++) if (nodes[i].checked) out.push(nodes[i].getAttribute('data-listing-id'));
    return out;
  }
  function selectedTargets() {
    var out = [];
    if (checked('bc_t_article')) out.push('article');
    if (checked('bc_t_seo')) out.push('seo');
    if (checked('bc_t_landing')) out.push('landing');
    return out;
  }
  function fmtAt(v) {
    if (!v) return '—';
    try { return OPC.fmtDateTime ? OPC.fmtDateTime(v) : String(v).slice(0, 16); } catch (_) { return String(v).slice(0, 16); }
  }
  function errText(e) {
    try { return OPC.explain ? OPC.explain(e && e.code, e && e.msg) : ((e && e.msg) || (e && e.message) || '请稍后重试'); }
    catch (_) { return (e && e.msg) || '请稍后重试'; }
  }
  function request(method, url, body) {
    var fn = method === 'GET' ? OPC.apiGet(url) : OPC.apiPost(url, body || {});
    return fn.then(function (r) {
      if (!r || r.ok === false) {
        var err = new Error((r && r.msg) || '请求未成功');
        err.code = r && r.code; err.msg = r && r.msg; err.status = r && r.status;
        throw err;
      }
      return r;
    });
  }

  function renderListings() {
    var box = document.getElementById('bc_listings');
    if (!box) return;
    var count = document.getElementById('bc_count');
    if (count) count.textContent = '共 ' + state.listings.length + ' 个商品；最多导入 50 个';
    if (!state.listings.length) {
      box.innerHTML = '<div class="alert info" style="margin:0">还没有商品。请先到「我的商品」保存商品，再回来批量生成草稿。</div>';
      return;
    }
    box.innerHTML = '<div class="table-wrap"><table class="dt"><thead><tr><th>选择</th><th>商品</th><th>平台</th><th>状态</th></tr></thead><tbody>' +
      state.listings.map(function (L) {
        var st = L.status === 'listed' ? '在卖' : (L.status === 'archived' ? '已下架' : '草稿');
        return '<tr><td><input type="checkbox" class="bc-listing-check" data-listing-id="' + esc(L.id) + '"' + (state.selectedListings[L.id] ? ' checked' : '') + ' aria-label="选择商品 ' + esc(L.title) + '"></td>' +
          '<td><b>' + esc(L.title || '未命名商品') + '</b><div class="hint">' + esc(L.id) + '</div></td>' +
          '<td>' + esc(L.platform || '—') + '</td><td>' + esc(st) + '</td></tr>';
      }).join('') + '</tbody></table></div>';
  }

  function renderAnalysis(a) {
    if (!a) return '';
    var c = a.completeness || {};
    var p = a.preview || {};
    var scores = ['article', 'seo', 'landing'].map(function (k) {
      var label = k === 'article' ? '文章' : (k === 'seo' ? '搜索' : '落地页');
      return label + ' ' + ((c[k] && c[k].score) || 0) + '%';
    }).join(' · ');
    var missing = [];
    ['article', 'seo', 'landing'].forEach(function (k) {
      var m = (a.missing && a.missing[k]) || [];
      if (m.length) missing.push((k === 'article' ? '文章' : (k === 'seo' ? '搜索' : '落地页')) + '缺：' + m.join('、'));
    });
    var issues = (a.bannedHits || []).length
      ? '<div class="alert danger" style="margin:8px 0"><span class="ico">!</span><div>命中禁用词或防编造检查：' + esc(a.bannedHits.join('；')) + '</div></div>'
      : '';
    var warns = (a.warnings || []).length ? '<div class="hint">' + esc(a.warnings.join('；')) + '</div>' : '';
    return '<div class="ed-result"><small>搜索结果预览 · ' + esc(p.host || '当前店铺') + '</small>' +
      '<strong>' + esc(p.title || '搜索标题') + '</strong>' +
      '<p>' + esc(p.description || '搜索描述写好会显示在这里。') + '</p>' +
      '<div class="hint">标题 ' + esc(String(p.titleLength || 0)) + ' 字 · 描述 ' + esc(String(p.descriptionLength || 0)) + ' 字</div></div>' +
      '<div class="hint">完整度：' + esc(scores) + (missing.length ? '；' + esc(missing.join('；')) : '') + '</div>' +
      issues + warns + '<div class="hint">只基于商品资料检查和生成，不代表搜索排名、收录或转化结果。</div>';
  }

  function renderReceipts(item) {
    var list = Array.isArray(item.receipts) ? item.receipts : [];
    if (!list.length) return '<div class="hint">还没有写入 Shopify 的回执。写入前会先保存当前草稿。</div>';
    return list.slice().reverse().map(function (r) {
      var label = r.fresh ? '当前回执有效' : '旧回执（内容已改动，需重新写入）';
      var cls = r.fresh ? 'ok' : 'warn';
      return '<div class="hint" style="margin-top:4px"><span class="pill ' + cls + '">' + esc(label) + '</span> ' +
        esc(TARGET_NAMES[r.target] || r.target) + ' · ' + esc(r.shopDomain || '') + ' · ' + esc(fmtAt(r.at)) +
        (r.adminUrl ? ' · <a href="' + esc(r.adminUrl) + '" target="_blank" rel="noopener">在 Shopify 查看</a>' : '') +
        (r.hidden ? ' · 未公开' : '') + '</div>';
    }).join('');
  }

  function renderItem(it) {
    var out = it.outputs || {};
    var fields = LISTING_FIELDS.map(function (spec) {
      var area = spec[0], key = spec[1], label = spec[2], lines = spec[3];
      var val = (out[area] && out[area][key]) || '';
      var id = 'bc_' + it.id + '_' + area + '_' + key;
      var tag = lines > 1
        ? '<textarea id="' + esc(id) + '" rows="' + lines + '" data-bc-edit="1" data-id="' + esc(it.id) + '" data-area="' + area + '" data-key="' + key + '">' + esc(val) + '</textarea>'
        : '<input id="' + esc(id) + '" value="' + esc(val) + '" data-bc-edit="1" data-id="' + esc(it.id) + '" data-area="' + area + '" data-key="' + key + '">';
      return '<div class="ed-field' + (lines > 2 ? ' ed-wide' : '') + '"><label for="' + esc(id) + '">' + esc(label) + '</label>' + tag + '</div>';
    }).join('');
    var vers = Array.isArray(it.versions) ? it.versions : [];
    var lastVer = vers.length ? vers[vers.length - 1] : null;
    return '<article class="ed-block bc-item" data-item-id="' + esc(it.id) + '">' +
      '<div class="ed-line"><label><input type="checkbox" class="bc-item-check" data-item-id="' + esc(it.id) + '"' + (state.selectedItems[it.id] ? ' checked' : '') + ' aria-label="选择草稿 ' + esc(it.title) + '"> <b>' + esc(it.title || '未命名商品') + '</b></label>' +
      '<span class="hint">已保存 ' + esc(String(it.revision || 1)) + ' 版 · ' + vers.length + ' 个历史版本' +
      (lastVer ? ' · 最近：' + esc(fmtAt(lastVer.at)) : '') + (it.shopDomain ? ' · ' + esc(it.shopDomain) : '') + '</span></div>' +
      '<div class="hint" style="margin-bottom:8px">商品资料：' + esc(it.source && it.source.title || '—') +
      (it.source && it.source.material ? ' · 材质：' + esc(it.source.material) : '') +
      (it.source && it.source.measurements ? ' · 规格：' + esc(it.source.measurements) : '') + '</div>' +
      '<div class="ed-grid">' + fields + '</div>' +
      renderAnalysis(it.analysis) +
      '<div style="margin-top:8px">' + renderReceipts(it) + '</div>' +
      '<div class="ed-actions" style="margin-top:10px">' +
      '<label style="font-size:12px"><input type="checkbox" id="bc_confirm_' + esc(it.id) + '"> 我确认只写入未发布草稿或隐藏页面，不公开发布</label>' +
      btn('写入文章草稿', 'act.bc.push', it.id + '|article', 'teal sm') +
      btn('写入隐藏落地页', 'act.bc.push', it.id + '|landing', 'ghost sm') +
      btn('只生成这一条', 'act.bc.genOne', it.id, 'ghost sm') +
      '</div></article>';
  }

  function bindEdits() {
    if (!hostEl) return;
    hostEl.querySelectorAll('[data-bc-edit]').forEach(function (node) {
      node.addEventListener('input', function () {
        var item = findItem(node.getAttribute('data-id'));
        if (!item) return;
        var area = node.getAttribute('data-area'), key = node.getAttribute('data-key');
        if (!item.outputs[area]) item.outputs[area] = {};
        item.outputs[area][key] = node.value;
        state.dirty = true;
        var msg = document.getElementById('bc_ws_status');
        if (msg) msg.textContent = '有未保存修改，请先点击「保存全部草稿」。';
      });
    });
  }

  function renderItems() {
    var box = document.getElementById('bc_items');
    if (!box) return;
    if (!state.items.length) {
      box.innerHTML = '<div class="alert info" style="margin:0">批量工作区还没有内容。请先在上方选择商品并导入。</div>';
    } else {
      box.innerHTML = state.items.map(renderItem).join('');
      bindEdits();
    }
    var status = document.getElementById('bc_ws_status');
    if (status) status.textContent = state.status || (state.dirty ? '有未保存修改，请先保存。' : ('共 ' + state.items.length + ' 条草稿，所有修改需点击保存后才会保留。'));
  }

  function captureSelections() {
    if (!hostEl) return;
    hostEl.querySelectorAll('.bc-listing-check').forEach(function (n) { var id = n.getAttribute('data-listing-id'); if (id) state.selectedListings[id] = !!n.checked; });
    hostEl.querySelectorAll('.bc-item-check').forEach(function (n) { var id = n.getAttribute('data-item-id'); if (id) state.selectedItems[id] = !!n.checked; });
    ['article', 'seo', 'landing'].forEach(function (t) { var n = document.getElementById('bc_t_' + t); if (n) state.targets[t] = !!n.checked; });
  }
  function restoreSelections() {
    if (!hostEl) return;
    hostEl.querySelectorAll('.bc-listing-check').forEach(function (n) { var id = n.getAttribute('data-listing-id'); if (id) n.checked = !!state.selectedListings[id]; });
    hostEl.querySelectorAll('.bc-item-check').forEach(function (n) { var id = n.getAttribute('data-item-id'); if (id) n.checked = !!state.selectedItems[id]; });
    ['article', 'seo', 'landing'].forEach(function (t) { var n = document.getElementById('bc_t_' + t); if (n) n.checked = state.targets[t] !== false; });
  }
  function renderAll() {
    ensureUser();
    if (!hostEl) return;
    captureSelections();
    hostEl.innerHTML = '<div class="ed" id="bc_workspace">' +
      '<header class="ed-head"><div><small>SHOPIFY &nbsp; / &nbsp; CONTENT</small><h1>批量内容与搜索草稿</h1>' +
      '<p>一次选多个商品，按真实资料批量生成英文文章、搜索标题与描述、落地页草稿；先保存，再由你确认写入未发布草稿或隐藏页面，不会自动公开发布。</p></div>' +
      '<div class="ed-actions">' + btn('刷新', 'act.bc.reload', '', 'ghost') + btn('返回内容工场', 'go.copy', '', 'ghost') + '</div></header>' +
      '<section class="ed-block"><div class="ed-line"><h2>① 选择商品</h2><span class="ed-sub" id="bc_count"></span></div>' +
      '<div id="bc_listings">正在读取商品…</div>' +
      '<div class="ed-actions" style="margin-top:8px">' + btn('全选商品列表', 'act.bc.selectListings', '', 'ghost sm') + btn('导入所选商品', 'act.bc.import', '', 'teal') + '</div>' +
      '<p id="bc_import_msg" class="ed-sub" role="status"></p></section>' +
      '<section class="ed-block"><div class="ed-line"><h2>② 批量工作区</h2><span class="ed-sub" id="bc_ws_status"></span></div>' +
      '<div class="ed-grid">' +
      '<div class="ed-field"><label for="bc_batch_shop">店铺域名（写入草稿用）</label><input id="bc_batch_shop" placeholder="your-store.myshopify.com"></div>' +
      '<div class="ed-field"><label for="bc_batch_brand">落地页品牌名</label><input id="bc_batch_brand" placeholder="填真实品牌名"></div>' +
      '<div class="ed-field"><label for="bc_batch_cta">按钮文字</label><input id="bc_batch_cta" placeholder="Contact us"></div>' +
      '<div class="ed-field"><label for="bc_batch_locale">写作语言</label><select id="bc_batch_locale"><option value="en">英语</option><option value="zh-CN">中文</option></select></div>' +
      '</div>' +
      '<div class="ed-actions" style="margin-top:8px;flex-wrap:wrap;gap:8px">' +
      '<label style="font-size:12px"><input type="checkbox" id="bc_t_article" checked> 文章草稿</label>' +
      '<label style="font-size:12px"><input type="checkbox" id="bc_t_seo" checked> 搜索标题与描述</label>' +
      '<label style="font-size:12px"><input type="checkbox" id="bc_t_landing" checked> 落地页文案</label>' +
      btn('批量应用到选中商品', 'act.bc.apply', '', 'teal sm') +
      btn('生成选中商品空白项', 'act.bc.generate', '', 'teal') +
      btn('重新生成选中商品', 'act.bc.regen', '', 'ghost') +
      btn('保存全部草稿', 'act.bc.save', '', 'teal') +
      btn('全选工作区条目', 'act.bc.selectItems', '', 'ghost sm') +
      '</div><div id="bc_generate_msg" class="ed-sub" role="status"></div>' +
      '<div id="bc_items" style="margin-top:10px"></div></section></div>';
    var imp = document.getElementById('bc_import_msg');
    if (imp) imp.textContent = state.status || '';
    renderListings();
    renderItems();
    restoreSelections();
  }

  function load() {
    var rootHost = hostEl;
    if (!rootHost) return;
    Promise.all([
      request('GET', '/api/content/batch'),
      request('GET', '/api/listing/list')
    ]).then(function (arr) {
      if (rootHost !== hostEl) return;
      var ws = arr[0].workspace || {};
      state.items = ws.items || [];
      state.listings = arr[1].listings || [];
      state.loaded = true; state.dirty = false; state.status = '';
      renderAll();
    }).catch(function (e) {
      var box = document.getElementById('bc_items');
      if (box) box.innerHTML = '<div class="alert danger">读取批量草稿失败：' + esc(errText(e)) + '</div>';
      try { OPC.toastErr(errText(e)); } catch (_) { /* noop */ }
    });
  }

  function saveItems(reason) {
    if (state.busy) return Promise.resolve(false);
    state.busy = true;
    var payload = { items: state.items.map(function (it) {
      return { id: it.id, source: it.source, outputs: it.outputs, locale: it.locale || 'en', shopDomain: it.shopDomain || '', note: it.note || '' };
    }) };
    return request('POST', '/api/content/batch/save', payload).then(function (r) {
      state.busy = false;
      state.items = (r.workspace && r.workspace.items) || state.items;
      state.dirty = false;
      state.status = '已保存 ' + (r.changed || 0) + ' 条修改' + (reason ? '（' + reason + '）' : '') + '，共保留 ' + state.items.length + ' 条草稿。';
      renderAll();
      try { OPC.toastOk(state.status); } catch (_) { /* noop */ }
      return true;
    }).catch(function (e) {
      state.busy = false;
      try { OPC.toastErr(errText(e)); } catch (_) { /* noop */ }
      return false;
    });
  }

  function runGenerate(overwrite) {
    var ids = selectedItemIds();
    if (!ids.length) { OPC.toastWarn('请先勾选要生成的草稿'); return; }
    var targets = selectedTargets();
    if (!targets.length) { OPC.toastWarn('请选择至少一种生成内容'); return; }
    if (state.dirty) { OPC.toastWarn('请先点击「保存全部草稿」，再批量生成'); return; }
    if (state.busy) return;
    state.busy = true;
    var msg = document.getElementById('bc_generate_msg');
    if (msg) msg.textContent = '正在处理 ' + ids.length + ' 条草稿，请稍候…';
    request('POST', '/api/content/batch/generate', { itemIds: ids, targets: targets, overwrite: overwrite === true }).then(function (r) {
      state.busy = false;
      state.items = (r.workspace && r.workspace.items) || state.items;
      state.status = '已更新 ' + (r.changed || 0) + ' 条草稿（' + (r.results || []).length + ' 项处理结果）。';
      renderAll();
      if (msg) msg.textContent = state.status;
      try { OPC.toastOk(state.status); } catch (_) { /* noop */ }
    }).catch(function (e) {
      state.busy = false;
      if (msg) msg.textContent = '生成未完成：' + errText(e);
      try { OPC.toastErr(errText(e)); } catch (_) { /* noop */ }
    });
  }

  function importSelected() {
    var ids = selectedListingIds();
    if (!ids.length) { OPC.toastWarn('请先勾选要导入的商品'); return; }
    if (state.busy) return;
    state.busy = true;
    var locale = value('bc_batch_locale') || 'en';
    request('POST', '/api/content/batch/import', { listingIds: ids, locale: locale }).then(function (r) {
      state.busy = false;
      state.items = (r.workspace && r.workspace.items) || state.items;
      state.dirty = false;
      state.status = '已导入 ' + (r.added || 0) + ' 个商品' + (r.skipped ? '，跳过 ' + r.skipped + ' 个' : '') + '。';
      renderAll();
      var msg = document.getElementById('bc_import_msg');
      if (msg) msg.textContent = state.status;
      try { OPC.toastOk(state.status); } catch (_) { /* noop */ }
    }).catch(function (e) {
      state.busy = false;
      var msg = document.getElementById('bc_import_msg');
      if (msg) msg.textContent = '导入未完成：' + errText(e);
      try { OPC.toastErr(errText(e)); } catch (_) { /* noop */ }
    });
  }

  function applyBulk() {
    var ids = selectedItemIds();
    if (!ids.length) { OPC.toastWarn('请先勾选要批量修改的草稿'); return; }
    var shop = value('bc_batch_shop'), brand = value('bc_batch_brand'), cta = value('bc_batch_cta'), locale = value('bc_batch_locale') || 'en';
    var localeChanged = ids.some(function (id) { var it = findItem(id); return it && String(it.locale || 'en') !== locale; });
    if (!shop && !brand && !cta && !localeChanged) { OPC.toastWarn('请填写要批量应用的商品设置'); return; }
    ids.forEach(function (id) {
      var item = findItem(id);
      if (!item) return;
      if (shop) item.shopDomain = shop;
      if (!item.outputs.landing) item.outputs.landing = {};
      if (brand) item.outputs.landing.brandName = brand;
      if (cta) item.outputs.landing.ctaLabel = cta;
      if (locale) item.locale = locale;
    });
    state.dirty = true;
    saveItems('批量应用');
  }

  function pushOne(arg) {
    var parts = String(arg || '').split('|');
    var id = parts[0], target = parts[1];
    var item = findItem(id);
    if (!item) { OPC.toastWarn('未找到这条草稿'); return; }
    var confirmBox = document.getElementById('bc_confirm_' + id);
    if (!confirmBox || !confirmBox.checked) { OPC.toastWarn('请先勾选确认：只写入未发布草稿或隐藏页面，不公开发布'); return; }
    if (state.dirty) { OPC.toastWarn('请先保存修改，再写入 Shopify'); return; }
    var shop = item.shopDomain || value('bc_batch_shop');
    if (!shop) { OPC.toastWarn('请先填写店铺域名，例如 xxx.myshopify.com'); return; }
    if (state.busy) return;
    state.busy = true;
    state.status = '正在写入 Shopify（' + (TARGET_NAMES[target] || target) + '），不会公开发布…';
    var msg = document.getElementById('bc_ws_status');
    if (msg) msg.textContent = state.status;
    request('POST', '/api/content/batch/push', { itemId: id, target: target, shopDomain: shop, confirmed: true }).then(function (r) {
      state.busy = false;
      state.items = (r.workspace && r.workspace.items) || state.items;
      state.status = (r.reused ? '已有相同内容的有效回执，未重复写入。' : '已写入 Shopify：' + (TARGET_NAMES[target] || target) + '，未公开发布。');
      renderAll();
      try { OPC.toastOk(state.status); } catch (_) { /* noop */ }
    }).catch(function (e) {
      state.busy = false;
      state.status = '写入未完成：' + errText(e);
      renderAll();
      try { OPC.toastErr(state.status); } catch (_) { /* noop */ }
    });
  }

  function view(host) {
    ensureUser();
    hostEl = host;
    renderAll();
    load();
  }
  function install() {
    OPC.on('act.bc.reload', function () { load(); });
    OPC.on('act.bc.selectListings', function () {
      if (!hostEl) return;
      var nodes = hostEl.querySelectorAll('.bc-listing-check');
      var all = true; for (var i = 0; i < nodes.length; i++) if (!nodes[i].checked) all = false;
      for (var j = 0; j < nodes.length; j++) nodes[j].checked = !all;
    });
    OPC.on('act.bc.selectItems', function () {
      if (!hostEl) return;
      var nodes = hostEl.querySelectorAll('.bc-item-check');
      var all = true; for (var i = 0; i < nodes.length; i++) if (!nodes[i].checked) all = false;
      for (var j = 0; j < nodes.length; j++) nodes[j].checked = !all;
    });
    OPC.on('act.bc.import', importSelected);
    OPC.on('act.bc.save', function () { saveItems(); });
    OPC.on('act.bc.apply', applyBulk);
    OPC.on('act.bc.generate', function () { runGenerate(false); });
    OPC.on('act.bc.regen', function () { runGenerate(true); });
    OPC.on('act.bc.genOne', function (id) {
      var item = findItem(id); if (!item) return;
      if (state.dirty) { OPC.toastWarn('请先保存修改，再生成'); return; }
      var targets = selectedTargets();
      if (!targets.length) { OPC.toastWarn('请选择至少一种生成内容'); return; }
      if (state.busy) return;
      state.busy = true;
      request('POST', '/api/content/batch/generate', { itemIds: [id], targets: targets, overwrite: false }).then(function (r) {
        state.busy = false;
        state.items = (r.workspace && r.workspace.items) || state.items;
        state.status = '已更新这条草稿的空白项。';
        renderAll();
        try { OPC.toastOk(state.status); } catch (_) { /* noop */ }
      }).catch(function (e) {
        state.busy = false;
        try { OPC.toastErr(errText(e)); } catch (_) { /* noop */ }
      });
    });
    OPC.on('act.bc.push', pushOne);
  }

  global.OPCContentBatch = { install: install, view: view, reset: reset };
})(window);
