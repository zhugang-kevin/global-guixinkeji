/* ============================================================
   table.js — 桌面数据表组件
   ------------------------------------------------------------
   解决旧前端的根本问题：16 个视图各自手写 <table>，
   无排序、无筛选、无分页、无行选中、无列宽控制 —— 操作者
   一旦有几百条记录就只能靠肉眼扫。
   本组件提供：
   - 客户端排序（数字/字符串/日期三种比较）
   - 关键词筛选（多字段）
   - 分页 + 每页条数
   - 行悬浮 / 选中态 / 可点击行
   - 吸顶表头
   - 空态与"筛选后为空"的区分（不把"没搜到"说成"没有数据"）
   ============================================================ */
(function (global) {
  'use strict';
  var OPC = global.OPC;

  /* 状态按表实例独立保存到 localStorage（记住操作者的偏好） */
  function stateKey(id) { return 'opc.tbl.' + id; }

  function loadState(id) {
    try {
      var raw = global.localStorage.getItem(stateKey(id));
      return raw ? JSON.parse(raw) : {};
    } catch (e) { return {}; }
  }
  function saveState(id, st) {
    try { global.localStorage.setItem(stateKey(id), JSON.stringify(st)); } catch (e) { }
  }

  /** 通用比较：数字 > 日期 > 字符串 */
  function cmp(a, b) {
    if (a === null || a === undefined) a = '';
    if (b === null || b === undefined) b = '';
    var na = Number(a), nb = Number(b);
    var aNum = a !== '' && !isNaN(na), bNum = b !== '' && !isNaN(nb);
    if (aNum && bNum) return na - nb;
    var da = Date.parse(a), db = Date.parse(b);
    if (!isNaN(da) && !isNaN(db) && /\d{4}-\d{2}-\d{2}/.test(String(a)) && /\d{4}-\d{2}-\d{2}/.test(String(b))) {
      return da - db;
    }
    return String(a).localeCompare(String(b), 'zh-CN');
  }

  /**
   * columns: [{key,label,align?,width?,sortable?,render?(row)->html,value?(row)->raw}]
   * rows:    数据数组
   * opts:    {id, search?:[keys], pageSize?, onRowClick?, emptyText?, rowClass?}
   */
  function renderTable(opts) {
    var id = opts.id;
    var cols = opts.columns || [];
    var rows = opts.rows || [];
    var st = loadState(id);
    var q = st.q || '';
    var sortKey = st.sortKey || (!opts.keepOrder && cols[0] && cols[0].sortable !== false ? cols[0].key : null);
    var sortDir = st.sortDir || 'asc';
    var page = st.page || 1;
    var pageSize = st.pageSize || opts.pageSize || 25;

    /* ---- 筛选 ---- */
    var searched = rows;
    if (q) {
      var keys = opts.search || cols.map(function (c) { return c.key; });
      var needle = q.toLowerCase();
      searched = rows.filter(function (r) {
        return keys.some(function (k) {
          var v = colValue(cols, k, r);
          return v !== null && v !== undefined && String(v).toLowerCase().indexOf(needle) >= 0;
        });
      });
    }

    /* ---- 排序 ---- */
    if (sortKey) {
      searched = searched.slice().sort(function (a, b) {
        var r = cmp(colValue(cols, sortKey, a), colValue(cols, sortKey, b));
        return sortDir === 'desc' ? -r : r;
      });
    }

    var total = searched.length;
    var pages = Math.max(1, Math.ceil(total / pageSize));
    if (page > pages) page = pages;
    var start = (page - 1) * pageSize;
    var slice = searched.slice(start, start + pageSize);

    /* ---- 组装 HTML ---- */
    var h = '';

    /* 工具条 */
    h += '<div class="dt-toolbar">';
    h += '<div class="search"><span class="ico">⌕</span><input type="text" placeholder="' +
      OPC.esc(opts.searchPlaceholder || '搜索…') + '" value="' + OPC.esc(q) + '" data-tbl-search="' + OPC.esc(id) + '" aria-label="筛选表格"></div>';
    if (opts.toolbar) h += opts.toolbar;
    h += '<div class="count">共 <b>' + total + '</b> 条' + (q ? '（筛选自 ' + rows.length + ' 条）' : '') + '</div>';
    h += '</div>';

    /* 表体 */
    h += '<div class="table-wrap"><table class="dt"><thead><tr>';
    cols.forEach(function (c) {
      var sortable = c.sortable !== false;
      var isSorted = sortKey === c.key;
      var arrow = isSorted ? (sortDir === 'asc' ? '▲' : '▼') : '↕';
      h += '<th class="' + (sortable ? 'sortable ' : '') + (isSorted ? 'sorted' : '') + '"' +
        (sortable ? ' data-tbl-sort="' + OPC.esc(c.key) + '" data-tbl-id="' + OPC.esc(id) + '" tabindex="0" role="columnheader" aria-sort="' +
          (isSorted ? (sortDir === 'asc' ? 'ascending' : 'descending') : 'none') + '"' : '') +
        (c.width ? ' style="width:' + c.width + '"' : '') + '>' +
        OPC.esc(c.label) + (sortable ? '<span class="sort">' + arrow + '</span>' : '') + '</th>';
    });
    h += '</tr></thead><tbody>';

    if (!slice.length) {
      h += '<tr><td class="empty-cell" colspan="' + cols.length + '">';
      h += q
        ? '没有匹配「<b>' + OPC.esc(q) + '</b>」的记录（共 ' + rows.length + ' 条可筛选）'
        : OPC.esc(opts.emptyText || '暂无数据');
      h += '</td></tr>';
    } else {
      slice.forEach(function (r, i) {
        var cls = [];
        if (opts.onRowClick) cls.push('clickable');
        if (opts.rowClass) { var extra = opts.rowClass(r); if (extra) cls.push(extra); }
        h += '<tr' + (opts.onRowClick ? ' data-row-index="' + (start + i) + '" data-tbl-row="' + OPC.esc(id) + '"' : '') +
          (cls.length ? ' class="' + cls.join(' ') + '"' : '') + '>';
        cols.forEach(function (c) {
          var align = c.align ? ' class="' + c.align + (c.align === 'num' ? ' num' : '') + '"' : '';
          var v = c.render ? c.render(r) : OPC.esc(colValue(cols, c.key, r));
          h += '<td' + align + '>' + v + '</td>';
        });
        h += '</tr>';
      });
    }
    h += '</tbody></table></div>';

    /* 页脚 */
    h += '<div class="dt-foot">';
    h += '<span>第 ' + (total ? start + 1 : 0) + '–' + Math.min(start + pageSize, total) + ' 条 / 共 ' + total + ' 条</span>';
    h += '<select data-tbl-size="' + OPC.esc(id) + '" aria-label="每页条数">';
    [10, 25, 50, 100, 200].forEach(function (n) {
      h += '<option value="' + n + '"' + (n === pageSize ? ' selected' : '') + '>' + n + ' 条/页</option>';
    });
    h += '</select>';
    h += '<div class="pager">';
    h += '<button type="button" data-tbl-page="1" data-tbl-id="' + OPC.esc(id) + '"' + (page <= 1 ? ' disabled' : '') + '>«</button>';
    h += '<button type="button" data-tbl-page="' + (page - 1) + '" data-tbl-id="' + OPC.esc(id) + '"' + (page <= 1 ? ' disabled' : '') + '>‹</button>';
    var win = 2;
    for (var p = Math.max(1, page - win); p <= Math.min(pages, page + win); p++) {
      h += '<button type="button" class="' + (p === page ? 'current' : '') + '" data-tbl-page="' + p + '" data-tbl-id="' + OPC.esc(id) + '">' + p + '</button>';
    }
    h += '<button type="button" data-tbl-page="' + (page + 1) + '" data-tbl-id="' + OPC.esc(id) + '"' + (page >= pages ? ' disabled' : '') + '>›</button>';
    h += '<button type="button" data-tbl-page="' + pages + '" data-tbl-id="' + OPC.esc(id) + '"' + (page >= pages ? ' disabled' : '') + '>»</button>';
    h += '</div></div>';

    return h;
  }

  function colValue(cols, key, row) {
    for (var i = 0; i < cols.length; i++) {
      if (cols[i].key === key) {
        if (cols[i].value) return cols[i].value(row);
        var v = row[key];
        return v === undefined ? (row[cols[i].label] !== undefined ? row[cols[i].label] : '') : v;
      }
    }
    return row[key];
  }

  /**
   * 挂载表格并接管交互（排序 / 分页 / 每页条数 / 搜索 / 行点击）
   * container: DOM 元素
   */
  function mountTable(container, opts, rerender) {
    if (!container) return;
    container.innerHTML = renderTable(opts);

    var id = opts.id;

    // 排序
    container.querySelectorAll('[data-tbl-sort]').forEach(function (th) {
      var key = th.getAttribute('data-tbl-sort');
      var tid = th.getAttribute('data-tbl-id');
      function doSort() {
        var st = loadState(tid);
        if (st.sortKey === key) st.sortDir = st.sortDir === 'asc' ? 'desc' : 'asc';
        else { st.sortKey = key; st.sortDir = 'asc'; }
        st.page = 1;
        saveState(tid, st);
        rerender();
      }
      th.addEventListener('click', doSort);
      th.addEventListener('keydown', function (e) {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); doSort(); }
      });
    });

    // 分页
    container.querySelectorAll('[data-tbl-page]').forEach(function (b) {
      b.addEventListener('click', function () {
        var p = Number(b.getAttribute('data-tbl-page'));
        var tid = b.getAttribute('data-tbl-id');
        var st = loadState(tid);
        st.page = p;
        saveState(tid, st);
        rerender();
      });
    });

    // 每页条数
    container.querySelectorAll('[data-tbl-size]').forEach(function (sel) {
      sel.addEventListener('change', function () {
        var tid = sel.getAttribute('data-tbl-size');
        var st = loadState(tid);
        st.pageSize = Number(sel.value);
        st.page = 1;
        saveState(tid, st);
        rerender();
      });
    });

    // 搜索（防抖，避免每键重排整表）
    var timer = null;
    container.querySelectorAll('[data-tbl-search]').forEach(function (inp) {
      inp.addEventListener('input', function () {
        var tid = inp.getAttribute('data-tbl-search');
        clearTimeout(timer);
        timer = setTimeout(function () {
          var st = loadState(tid);
          st.q = inp.value;
          st.page = 1;
          saveState(tid, st);
          rerender();
          // 重绘后把焦点还给搜索框并保持光标位置
          var again = document.querySelector('[data-tbl-search="' + tid.replace(/"/g, '') + '"]');
          if (again && again.focus) {
            again.focus();
            try { again.setSelectionRange(again.value.length, again.value.length); } catch (e) { }
          }
        }, 180);
      });
    });

    // 行点击
    if (opts.onRowClick) {
      container.querySelectorAll('[data-tbl-row]').forEach(function (tr) {
        tr.addEventListener('click', function (e) {
          if (e.target && e.target.closest && e.target.closest('button,a,input,select')) return;
          var idx = Number(tr.getAttribute('data-row-index'));
          opts.onRowClick(opts.rows[idx], idx, tr);
        });
      });
    }
  }

  global.OPCTable = {
    render: renderTable,
    mount: mountTable,
    mountTable: mountTable,          // 同义别名，避免调用方与导出名不一致
    cmp: cmp, loadState: loadState, saveState: saveState
  };
})(typeof window !== 'undefined' ? window : globalThis);
