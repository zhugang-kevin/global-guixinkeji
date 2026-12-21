/* ============================================================
   core.js — 桌面应用内核
   ------------------------------------------------------------
   职责：会话、API 客户端、错误归一、Toast、模态框、命令面板、
        焦点管理、视图状态持久化。
   原则：
   - **不静默失败**：任何后端错误都必须让操作者看见（含错误码）。
   - **不拼内联事件**：一律 data-act + 事件委托，杜绝字符串拼接注入。
   - **同源优先**：由后端托管前端时用同源地址，避免硬编码端口。
   ============================================================ */
(function (global) {
  'use strict';

  /* ---------------------------------------------------------
     API 基址：同源优先；file:// 打开时回落到本地端口。
     --------------------------------------------------------- */
  function resolveApiBase() {
    var loc = global.location || {};
    if (loc.protocol === 'http:' || loc.protocol === 'https:') return '';
    var override = readLs('opc.apiBase');
    return override || 'http://localhost:3001';
  }
  var API_BASE = resolveApiBase();

  /* ---------------------------------------------------------
     存储：会话用 sessionStorage，界面偏好用 localStorage
     --------------------------------------------------------- */
  function lsGet(k) { try { return global.localStorage.getItem(k); } catch (e) { return null; } }
  function lsSet(k, v) { try { global.localStorage.setItem(k, v); } catch (e) { /* 隐私模式：忽略 */ } }
  function lsDel(k) { try { global.localStorage.removeItem(k); } catch (e) { } }
  function readLs(k) { return lsGet(k); }
  function writeLs(k, v) { lsSet(k, v); }

  var memToken = '';
  var memUser = null;
  var memoryMode = false;
  var session = {
    get: function () { if (memoryMode) return memToken; try { return global.sessionStorage.getItem('opc_token') || ''; } catch (e) { return ''; } },
    set: function (token, user) {
      try {
        global.sessionStorage.setItem('opc_token', token);
        global.sessionStorage.setItem('opc_user', JSON.stringify(user));
        global.sessionStorage.removeItem('opc_verifying');
        global.sessionStorage.removeItem('opc_verify_kind');
        global.sessionStorage.removeItem('opc_pending');
      } catch (e) { }
    },
    setMemory: function (token, user) { memoryMode = true; memToken = token || ''; memUser = user && typeof user === 'object' ? Object.assign({}, user) : null; },
    clear: function () {
      memToken = ''; memUser = null; memoryMode = false;
      try {
        global.sessionStorage.removeItem('opc_token');
        global.sessionStorage.removeItem('opc_user');
        global.sessionStorage.removeItem('opc_pending');
        global.sessionStorage.removeItem('opc_verifying');
        global.sessionStorage.removeItem('opc_verify_kind');
      } catch (e) { }
    },
    user: function () {
      if (memoryMode) return memUser;
      try { return JSON.parse(global.sessionStorage.getItem('opc_user') || 'null'); } catch (e) { return null; }
    },
    updateUser: function (user) {
      if (!user || typeof user !== 'object') return;
      if (memoryMode) memUser = Object.assign({}, memUser || {}, user);
      try {
        var cur = session.user() || {};
        global.sessionStorage.setItem('opc_user', JSON.stringify(Object.assign({}, cur, user)));
      } catch (e) { }
    },
    pending: function () { try { return global.sessionStorage.getItem('opc_pending') || ''; } catch (e) { return ''; } },
    setPending: function (u) {
      try {
        global.sessionStorage.removeItem('opc_verifying');
        global.sessionStorage.removeItem('opc_verify_kind');
        if (u) global.sessionStorage.setItem('opc_pending', u);
        else global.sessionStorage.removeItem('opc_pending');
      } catch (e) { }
    },
    verifying: function () { try { return global.sessionStorage.getItem('opc_verifying') || ''; } catch (e) { return ''; } },
    verifyingByLink: function () { try { return global.sessionStorage.getItem('opc_verify_kind') === 'link'; } catch (e) { return false; } },
    setVerifying: function (email, kind) {
      try {
        global.sessionStorage.removeItem('opc_pending');
        global.sessionStorage.setItem('opc_verifying', email);
        global.sessionStorage.setItem('opc_verify_kind', kind === 'link' ? 'link' : 'code');
      } catch (e) { }
    }
  };

  /* ---------------------------------------------------------
     转义：**唯一** 定义。旧代码存在两份 esc 且行为不一致。
     --------------------------------------------------------- */
  function esc(s) {
    if (s === null || s === undefined) return '';
    return String(s).replace(/[&<>"'`]/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;', '`': '&#96;' }[c];
    });
  }
  /** 属性值转义（含引号），用于 title= 等场景 */
  function escAttr(s) { return esc(s); }

  /* ---------------------------------------------------------
     格式化
     --------------------------------------------------------- */
  function fmtNum(v, dp) {
    if (v === null || v === undefined || v === '') return '—';
    var n = Number(v);
    if (!isFinite(n)) return '—';
    return n.toLocaleString('zh-CN', { minimumFractionDigits: dp || 0, maximumFractionDigits: dp === undefined ? 2 : dp });
  }
  function fmtMoney(v, cur) {
    if (v === null || v === undefined || v === '') return '—';
    var n = Number(v);
    if (!isFinite(n)) return '—';
    return (cur || '¥') + n.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }
  function fmtInt(v) { return fmtNum(v, 0); }
  function fmtDate(v) { return v ? String(v).slice(0, 10) : '—'; }
  function fmtDateTime(v) {
    if (!v) return '—';
    var d = new Date(v);
    if (isNaN(d.getTime())) return String(v);
    var p = function (n) { return n < 10 ? '0' + n : '' + n; };
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) +
      ' ' + p(d.getHours()) + ':' + p(d.getMinutes()) + ':' + p(d.getSeconds());
  }
  function fmtBytes(b) {
    if (b === null || b === undefined) return '—';
    var u = ['B', 'KB', 'MB', 'GB'], i = 0, n = Number(b);
    while (n >= 1024 && i < u.length - 1) { n /= 1024; i++; }
    return n.toFixed(i === 0 ? 0 : 1) + ' ' + u[i];
  }
  /** 相对时间：桌面运维看"多久之前"比看时间戳更快 */
  function fmtAgo(v) {
    if (!v) return '—';
    var t = new Date(v).getTime();
    if (isNaN(t)) return String(v);
    var s = Math.floor((Date.now() - t) / 1000);
    if (s < 60) return s + ' 秒前';
    if (s < 3600) return Math.floor(s / 60) + ' 分钟前';
    if (s < 86400) return Math.floor(s / 3600) + ' 小时前';
    if (s < 2592000) return Math.floor(s / 86400) + ' 天前';
    return fmtDate(v);
  }

  /* ---------------------------------------------------------
     Toast：替代 alert()，不冻结界面、不阻塞流程
     --------------------------------------------------------- */
  var toastHost = null;
  function toast(msg, kind, ms) {
    if (!msg) return;
    if (!toastHost) {
      toastHost = document.createElement('div');
      toastHost.className = 'toasts';
      toastHost.setAttribute('role', 'status');
      toastHost.setAttribute('aria-live', 'polite');
      document.body.appendChild(toastHost);
    }
    var el = document.createElement('div');
    el.className = 'toast ' + (kind || '');
    var icon = kind === 'ok' ? '✓' : kind === 'err' ? '✕' : kind === 'warn' ? '!' : 'i';
    el.innerHTML = '<span class="ico">' + icon + '</span><div class="msg">' + esc(msg) + '</div>' +
      '<button class="close" type="button" aria-label="关闭">×</button>';
    toastHost.appendChild(el);
    var closeBtn = el.querySelector ? el.querySelector('.close') : null;
    if (closeBtn && closeBtn.addEventListener) closeBtn.addEventListener('click', function () { remove(); });
    var timer = setTimeout(remove, ms || (kind === 'err' ? 7000 : 3600));
    function remove() {
      clearTimeout(timer);
      if (el.parentNode) el.parentNode.removeChild(el);
    }
    return el;
  }
  function toastOk(m) { return toast(m, 'ok'); }
  function toastErr(m) { return toast(m, 'err'); }
  function toastWarn(m) { return toast(m, 'warn'); }

  /* ---------------------------------------------------------
     模态框 + 焦点陷阱
     --------------------------------------------------------- */
  var modalStack = [];
  function openModal(opts) {
    var back = document.createElement('div');
    back.className = 'modal-back';
    var title = esc(opts.title || '');
    back.innerHTML =
      '<div class="modal' + (opts.wide ? ' wide' : '') + '" role="dialog" aria-modal="true">' +
      '<header><h3>' + title + '</h3><button class="x" type="button" aria-label="关闭">×</button></header>' +
      '<div class="mbody"></div>' +
      (opts.footer === false ? '' : '<footer></footer>') +
      '</div>';
    var body = back.querySelector('.mbody');
    var footer = back.querySelector('footer');
    if (typeof opts.body === 'string') body.innerHTML = opts.body;
    else if (opts.body) body.appendChild(opts.body);

    var prevFocus = document.activeElement;
    function close(result) {
      var i = modalStack.indexOf(handle);
      if (i >= 0) modalStack.splice(i, 1);
      if (back.parentNode) back.parentNode.removeChild(back);
      if (prevFocus && prevFocus.focus) { try { prevFocus.focus(); } catch (e) { } }
      if (handle._resolve) handle._resolve(result);
    }
    var handle = { close: close, body: body, footer: footer, back: back };

    if (footer) {
      (opts.actions || []).forEach(function (a) {
        var b = document.createElement('button');
        b.type = 'button';
        b.className = 'btn ' + (a.kind || 'ghost');
        b.textContent = a.label;
        b.addEventListener('click', function () {
          if (a.onClick) a.onClick(handle);
          else close(a.value);
        });
        footer.appendChild(b);
      });
    }
    var x = back.querySelector('.x');
    if (x) x.addEventListener('click', function () { close(null); });
    back.addEventListener('mousedown', function (e) { if (e.target === back) close(null); });

    // 焦点陷阱：Tab 在模态内循环
    back.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') { e.stopPropagation(); close(null); return; }
      if (e.key !== 'Tab') return;
      var f = focusables(back);
      if (!f.length) return;
      var first = f[0], last = f[f.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    });

    document.body.appendChild(back);
    modalStack.push(handle);
    var target = back.querySelector('[autofocus]') || focusables(back)[0];
    if (target && target.focus) setTimeout(function () { try { target.focus(); } catch (e) { } }, 0);
    return handle;
  }
  function focusables(root) {
    var sel = 'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';
    if (!root.querySelectorAll) return [];
    return Array.prototype.slice.call(root.querySelectorAll(sel)).filter(function (el) {
      return el.offsetParent !== null || el === document.activeElement;
    });
  }
  /** Promise 化确认框（替代 window.confirm） */
  function confirmDialog(opts) {
    return new Promise(function (resolve) {
      var h = openModal({
        title: opts.title || '请确认',
        body: '<div style="font-size:13px;line-height:1.7">' + (opts.html || esc(opts.message || '')) + '</div>',
        actions: [
          { label: opts.cancelText || '取消', kind: 'ghost', value: false },
          { label: opts.okText || '确定', kind: opts.danger ? 'danger' : '', value: true }
        ]
      });
      h._resolve = function (r) { resolve(r === true); };
    });
  }

  /* ---------------------------------------------------------
     API 客户端：统一入口，错误归一，401 自动回登录
     --------------------------------------------------------- */
  function ApiError(code, msg, status, data) {
    this.name = 'ApiError'; this.code = code; this.msg = msg;
    this.status = status; this.data = data;
  }
  ApiError.prototype = Object.create(Error.prototype);

  var onUnauthorized = null;   // 由 app.js 注册：会话失效 → 回登录页
  function setUnauthorizedHandler(fn) { onUnauthorized = fn; }

  /* ---------------------------------------------------------
     人话翻译：内部代码不直接给用户看
     ------------------------------------------------------------
     这个系统给不懂电脑的人用。把 [CONTRACT_VIOLATION]
     body.priceUsd must be number 弹到屏幕上，等于让他放弃。
     规则：
       1) 认识的错误码 → 一句能指导下一步的人话；
       2) 原始说明本身是可读中文 → 用它（后端已写清楚原因）；
       3) 原始说明是技术话（带标识符 / must be / undefined）→ 丢弃，
          换成不指责用户、且告诉他下一步做什么的话。
     --------------------------------------------------------- */
  var EXPLAIN = {
    NETWORK: '连不上系统。请确认主程序已经打开，然后刷新页面。',
    BAD_RESPONSE: '系统回应异常。请刷新页面重试；一直这样请把这一步告诉平台负责人。',
    NO_SESSION: '登录已失效，请重新登录。',
    NOT_AUTHORIZED: '你的服务还没开通。请按登录页说明完成开通，再由平台负责人为你启用。',
    EXPIRED: '服务已到期。续期之后，原来的商品和记录都还在。',
    INVALID: '填写的内容不符合要求，请检查后重试。',
    CONTRACT_VIOLATION: '填写的内容不符合要求：请检查必填项、数字格式和下拉选项。',
    FORBIDDEN: '你现在的账号没有做这件事的权限。',
    NOT_FOUND: '没有找到这条记录，可能已经被删除。',
    CONFLICT: '这条内容已经存在，不能重复添加。',
    ALREADY_EXISTS: '这条内容已经存在，不能重复添加。',
    DUPLICATE: '这条内容已经存在，不能重复添加。',
    EMPTY: '请先填写内容再提交。',
    TOO_LARGE: '内容太大，请拆小或精简后再试。',
    RATE_LIMITED: '操作太频繁了，请稍等一会儿再试。',
    STORE_CORRUPT: '这笔数据读取异常，系统已原样保护、没有覆盖。请联系平台负责人处理。',
    WEAK_PASSWORD: '新密码太简单，请至少 6 位。',
    SAME_PASSWORD: '新密码不能和当前密码一样。',
    BAD_OLD_PASSWORD: '当前密码不正确。',
    HOST_REQUIRED: '访问方式不正确，请从主程序里打开界面。',
    HOST_NOT_ALLOWED: '访问方式不正确，请从主程序里打开界面。',
    ORIGIN_NOT_ALLOWED: '访问来源不正确，请从主程序里打开界面。',
    NO_CREDENTIAL: '这项对外对接还没开通，所以系统没有去取真实数据，也没有编一个结果给你。',
    NOT_IMPLEMENTED: '这项功能还没接上，系统不会假装已经做完。',
    EXAMPLE_TEMPLATE: '你导入的是系统里的示例内容，不是你的真实数据，所以没有写入。请换成你自己的文件。',
    RULEPACK_NOT_FOUND: '没有这个规则包，设置没有改动。',
    RULEPACK_NOT_COVERED: '这批内容没有被生成：当前规则明确不包含这类商品的合规判断，系统不会在没有依据的情况下放行。',
    NO_RATE: '这条线路还没有报价。请先录入货代给你的书面报价。',
    LIMIT_EXCEEDED: '一次处理的内容太多了，请先减少数量再试。',
    MODEL_UNAVAILABLE: '内容生成服务暂时不可用，没有改动任何草稿。',
    TARGET_UNSUPPORTED: '这里只支持写入未发布文章草稿或隐藏落地页。',
    PUSH_UNAVAILABLE: '暂时连不上 Shopify 草稿写入服务，没有写入也没有生成回执。',
    PUBLISHED_UNEXPECTED: '远端状态显示内容可能已公开，请先到 Shopify 后台核对，不要当作草稿回执。',
    NOT_SUPPORTED: '当前版本还做不到这件事，系统不会给你一个假结果。',
    TIMEOUT: '这次操作等太久了，请重试一次。',
    FAILED: '这次操作没有成功，请检查填写内容后重试。'
  };

  // 判定一段说明是不是"技术话"：带对象属性、英文断言句、下划线大写常量
  var TECH_IN_MSG = /([A-Za-z]{3,}\.[A-Za-z]{2,})|\b(must be|is required|undefined|NaN|TypeError|ENOENT|Cannot read|SyntaxError|not a function)\b|\b[A-Z]{2,}_[A-Z0-9_]+\b/;

  function looksTechnical(s) {
    if (!s) return true;
    if (TECH_IN_MSG.test(s)) return true;
    if (!/[\u4e00-\u9fa5]/.test(s)) return true;   // 纯英文说明一律不给用户看
    return false;
  }

  /** 把 (错误码, 原始说明) 转成用户能看懂、且知道下一步做什么的话 */
  function explain(code, msg) {
    var key = code ? String(code).toUpperCase() : '';
    if (EXPLAIN[key]) return EXPLAIN[key];
    if (msg && !looksTechnical(msg)) return msg;
    return '这次操作没有成功。请检查填写内容后重试；反复失败请把操作步骤告诉平台负责人。';
  }

  function api(method, path, body, opts) {
    opts = opts || {};
    var headers = {};
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    var token = session.get();
    if (token && opts.auth !== false) headers['Authorization'] = 'Bearer ' + token;

    return global.fetch(API_BASE + path, {
      method: method || 'GET',
      headers: headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      cache: 'no-store'
    }).then(function (res) {
      return res.text().then(function (text) {
        var data;
        try { data = text ? JSON.parse(text) : {}; }
        catch (e) {
          throw new ApiError('BAD_RESPONSE', '系统回应异常，请刷新页面重试', res.status, text);
        }
        if (!res.ok) {
          var code = data && data.code ? data.code : ('HTTP_' + res.status);
          var msg = explain(code, data && data.msg);
          // 只有"带着令牌却收到 401"才是会话失效。
          // 登录接口本身返回 401（账号或密码错误）时并没有会话可失效，
          // 不应弹"会话已失效"并抹掉登录页状态。
          if (res.status === 401 && token && opts.auth !== false && token === session.get()) {
            session.clear();
            if (onUnauthorized) onUnauthorized(code, msg);
          }
          throw new ApiError(code, msg, res.status, data);
        }
        // 后端统一返回 {ok:true,...}；若缺 ok 则视为成功
        if (data && typeof data === 'object' && data.ok === false) {
          throw new ApiError(data.code || 'FAILED', explain(data.code, data.msg), res.status, data);
        }
        return data;
      });
    }).catch(function (e) {
      if (e instanceof ApiError) throw e;
      // 网络层失败：明确区分，不伪装成"空数据"
      throw new ApiError('NETWORK', EXPLAIN.NETWORK, 0, null);
    });
  }
  function apiGet(path, opts) { return api('GET', path, undefined, opts); }
  function apiPost(path, body, opts) { return api('POST', path, body === undefined ? {} : body, opts); }

  /* 刷新当前账号资料（授权/到期日/套餐可能已被平台负责人更新） */
  function refreshSession() {
    var token = session.get();
    if (!token) return Promise.resolve(null);
    return apiGet('/api/auth/session').then(function (r) {
      if (r && r.ok && r.user && token === session.get()) {
        session.updateUser(r.user);
        return r.user;
      }
      return null;
    }).catch(function () { return null; });
  }

  // ============================================================
  // 严格模式兜底：关键写要求「谁 / 为何 / 影响」显式留痕。
  // 旧行为：开启严格模式后，开通账号 / 续期 / 重置密码会直接失败，
  //        并让用户「先去建一条变更上下文再回来粘 ID」—— 界面上根本没有这个入口。
  // 现在：遇到 CONTEXT_REQUIRED 就地弹出两个输入框，建好上下文后自动重试一次。
  // ============================================================
  function askChangeContext(title) {
    return new Promise(function (resolve, reject) {
      var h = openModal({
        title: '这次操作要写清原因',
        body: '<div class="hint" style="margin-bottom:10px">平台负责人开启了「关键操作必须写清原因」。写两句就行，会记进操作记录，事后查得到。</div>' +
          '<div class="field"><label>为什么做这件事</label><input id="ctx_why" placeholder="例如：客户已对公转账，核对回单后开通"></div>' +
          '<div class="field" style="margin-top:10px"><label>会影响到什么</label><input id="ctx_impact" placeholder="例如：只影响这个账号的登录与使用，不动别人的数据"></div>',
        actions: [
          {
            label: '先不做', kind: 'ghost', onClick: function (hh) {
              hh.close();
              reject(new ApiError('CANCELLED', '已取消', 0, null));
            }
          },
          {
            label: '填好了，继续', kind: 'primary', onClick: function (hh) {
              var why = (document.getElementById('ctx_why') || {}).value || '';
              var impact = (document.getElementById('ctx_impact') || {}).value || '';
              if (!why.trim() || !impact.trim()) { toastWarn('两项都要写'); return; }
              var u = session.user() || {};
              apiPost('/api/changes', {
                title: title || '关键操作',
                why: why.trim(), impact: impact.trim(),
                author: u.username || 'owner'
              }).then(function (r) {
                hh.close();
                resolve(r && r.change && r.change.id);
              }).catch(function (e) {
                toastErr(explain(e && e.code, e && e.msg));
              });
            }
          }
        ]
      });
      return h;
    });
  }

  /** 写请求 + 严格模式兜底：只在 CONTEXT_REQUIRED 时补上下文，其它错误照常抛 */
  function apiPostCtx(path, body, title) {
    return apiPost(path, body).catch(function (e) {
      if (!e || e.code !== 'CONTEXT_REQUIRED') throw e;
      return askChangeContext(title).then(function (ctxId) {
        return apiPost(path, Object.assign({}, body, { changeContextId: ctxId }));
      });
    });
  }

  /** 包一层：把异常转成 toast，绝不静默吞掉 */
  function guard(promise, onError, silent) {
    return promise.then(function (r) { return r; }).catch(function (e) {
      if (!silent) toastErr(explain(e && e.code, e && e.msg));
      if (onError) onError(e);
      return null;
    });
  }

  /* ---------------------------------------------------------
     连接探活
     --------------------------------------------------------- */
  var connected = false;
  function checkApi() {
    return global.fetch(API_BASE + '/health', { cache: 'no-store' })
      .then(function (r) { return r.json(); })
      .then(function (j) { connected = !!(j && j.ok); return connected; })
      .catch(function () { connected = false; return false; });
  }
  function isConnected() { return connected; }
  function apiBase() { return API_BASE; }

  /* ---------------------------------------------------------
     准实时跟进：轮询数据版本号
     后台一改数据（平台负责人开通账号、改授权、商家在别处改价…），
     当前页面 8 秒内自动重载当前视图；用户正在填表/开弹窗时改为
     右下角提示条，点了才刷新，绝不吞掉用户输入。
     --------------------------------------------------------- */
  var rt = { timer: null, rev: null, bar: null, started: false };

  function rtTyping() {
    var ae = document.activeElement;
    if (ae && (ae.tagName === 'INPUT' || ae.tagName === 'TEXTAREA' || ae.tagName === 'SELECT' || ae.isContentEditable)) return true;
    var inputs = document.querySelectorAll('#content input, #content textarea, #content select');
    for (var i = 0; i < inputs.length; i++) {
      var el = inputs[i];
      if (el.type === 'hidden' || el.type === 'checkbox' || el.type === 'radio' || el.type === 'button') continue;
      if (el.value !== el.defaultValue && el.value !== '') return true;
    }
    return false;
  }
  function rtBusy() {
    if (rtTyping()) return true;
    var backs = document.querySelectorAll('.modal-back, .cmdk-back');
    for (var i = 0; i < backs.length; i++) if (backs[i].parentNode) return true;
    return false;
  }

  function rtBanner(show) {
    if (!show) {
      if (rt.bar && rt.bar.parentNode) rt.bar.parentNode.removeChild(rt.bar);
      rt.bar = null;
      return;
    }
    if (rt.bar && rt.bar.parentNode) return;
    var el = document.createElement('div');
    el.setAttribute('role', 'status');
    el.style.cssText = 'position:fixed;right:16px;bottom:16px;z-index:9999;background:#0f766e;color:#fff;' +
      'padding:10px 12px;border-radius:8px;font-size:13px;box-shadow:0 6px 20px rgba(0,0,0,.25);display:flex;gap:10px;align-items:center';
    el.innerHTML = '<span>后台数据有更新</span>';
    var b = document.createElement('button');
    b.type = 'button';
    b.textContent = '立即刷新';
    b.style.cssText = 'background:#fff;color:#0f766e;border:0;border-radius:6px;padding:4px 10px;cursor:pointer;font-size:13px';
    b.addEventListener('click', function () { global.location.reload(); });
    el.appendChild(b);
    document.body.appendChild(el);
    rt.bar = el;
  }

  function rtTick() {
    if (!rt.started || document.hidden) return;
    var token = session.get();
    if (!token) return;
    global.fetch(API_BASE + '/api/system/rev', {
      headers: { Authorization: 'Bearer ' + token },
      cache: 'no-store'
    }).then(function (r) {
      // 这个轮询同时是授权复查：门户撤销授权后，这里会先拿到 401/403。
      // 刷新一次让用户回到登录页/门禁页，而不是停在一个已经无权的界面上。
      if (!rt.started || token !== session.get()) return null;
      if (r.status === 401 || r.status === 403) {
        if (!rt.kicked) { rt.kicked = true; global.location.reload(); }
        return null;
      }
      return r.ok ? r.json() : null;
    }).then(function (j) {
      if (!j || !j.ok || !rt.started || token !== session.get()) return;
      if (rt.rev === null) { rt.rev = j.rev; return; }
      if (j.rev === rt.rev) return;
      rt.rev = j.rev;
      if (rtBusy()) { rtBanner(true); return; }
      rtBanner(false);
      // 直接重渲染当前视图：不弹整页刷新，不打断导航位置
      if (global.OPCShell && global.OPCShell.refresh) global.OPCShell.refresh();
    }).catch(function () { /* 后端暂时不可达：下次轮询再试，不打扰用户 */ });
  }

  function rtStart() {
    if (rt.started) return;
    rt.started = true;
    rt.rev = null;
    rt.kicked = false;
    rtTick();
    if (typeof setInterval === 'function') rt.timer = setInterval(rtTick, 8000);
    if (rt.bound) return;
    rt.bound = true;
    if (document && document.addEventListener) {
      document.addEventListener('visibilitychange', function () {
        if (!document.hidden) rtTick();
      });
    }
    if (global.addEventListener) {
      global.addEventListener('focus', function () { rtTick(); });
    }
  }
  function rtStop() {
    rt.started = false;
    if (rt.timer) clearInterval(rt.timer);
    rt.timer = null;
    rtBanner(false);
  }

  /* ---------------------------------------------------------
     事件委托：全局 data-act 处理器（替代内联 onclick 拼接）
     --------------------------------------------------------- */
  var handlers = {};
  function on(act, fn) { handlers[act] = fn; }
  function emit(act, payload, evt) {
    var fn = handlers[act];
    if (!fn) { toastWarn('未注册的操作：' + act); return; }
    try { fn(payload, evt); }
    catch (e) { toastErr('操作执行异常：' + (e && (e.msg || e.message) ? (e.msg || e.message) : String(e))); }
  }
  function bindDelegates(root) {
    (root || document).addEventListener('click', function (e) {
      var t = e.target;
      while (t && t !== document) {
        var act = t.getAttribute && t.getAttribute('data-act');
        if (act) {
          e.preventDefault();
          emit(act, t.getAttribute('data-arg') || '', e);
          return;
        }
        t = t.parentNode;
      }
    });
    (root || document).addEventListener('keydown', function (e) {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      var t = e.target;
      if (!t || !t.getAttribute) return;
      var act = t.getAttribute('data-act');
      if (!act || t.tagName === 'BUTTON' || t.tagName === 'A') return;
      e.preventDefault();
      emit(act, t.getAttribute('data-arg') || '', e);
    });
  }

  /* ---------------------------------------------------------
     DOM 小工具
     --------------------------------------------------------- */
  function $(id) { return document.getElementById(id); }
  function setText(id, v) { var el = $(id); if (el) el.textContent = (v === null || v === undefined) ? '' : String(v); }
  function setHtml(id, h) { var el = $(id); if (el) el.innerHTML = h; }
  function show(id, yes) { var el = $(id); if (el) el.classList.toggle('hidden', !yes); }
  function clear(el) { while (el && el.firstChild) el.removeChild(el.firstChild); }
  function onInput(id, fn) { var el = $(id); if (el && el.addEventListener) el.addEventListener('input', fn); }
  /* ---------------------------------------------------------
     规则包与品牌：默认包文案与既有静态 HTML 完全一致（零回归），
     切换到其它规则包后由运行时接口驱动，不再写死「藏区手作」。
     --------------------------------------------------------- */
  var DEFAULT_BRAND = {
    mark: '贸', title: '外贸系统',
    logo: '/assets/logo-300.png',
    subtitle: '国际贸易独立站', fullTitle: '外贸系统 · 国际贸易独立站'
  };
  var DEFAULT_TAGLINE = {
    slogan: '不懂电商，也能把货卖到国外',
    bottomLine: '一步一步来，先把第一单做出来'
  };
  var DEFAULT_COMPANY = '规芯科技';
  var currentBrand = DEFAULT_BRAND;
  var currentTagline = DEFAULT_TAGLINE;
  var currentCompany = DEFAULT_COMPANY;
  var currentRulepack = null;

  function brand() { return currentBrand; }
  function company() { return currentCompany; }
  function tagline() { return currentTagline; }
  function rulepack() { return currentRulepack; }

  // 公司主体独立于产品品牌：公司名可在备案信息里改，产品名保持不变。
  function applyLegal(l) {
    if (!l || typeof l !== 'object') return;
    currentCompany = String(l.companyName || DEFAULT_COMPANY);
    try {
      var els = document.querySelectorAll('[data-company-name]');
      for (var i = 0; i < els.length; i++) els[i].textContent = currentCompany;
      if (global.OPCShell && global.OPCShell.rebuildNav) global.OPCShell.rebuildNav();
    } catch (e) { /* 沙箱无 document 时只更新内存状态 */ }
  }

  // 一句话定位：登录页与页脚共用同一份，改品牌时一起变
  function applyTagline(t) {
    if (!t || typeof t !== 'object') return;
    currentTagline = {
      slogan: String(t.slogan || DEFAULT_TAGLINE.slogan),
      bottomLine: String(t.bottomLine || DEFAULT_TAGLINE.bottomLine)
    };
    try {
      var els = document.querySelectorAll('[data-tagline="slogan"]');
      for (var i = 0; i < els.length; i++) els[i].textContent = currentTagline.slogan;
      var el2 = document.querySelectorAll('[data-tagline="bottomLine"]');
      for (var j = 0; j < el2.length; j++) el2[j].textContent = currentTagline.bottomLine;
    } catch (e) { /* 沙箱无 document 时只更新内存状态 */ }
  }

  // 公开配置里的品牌：登录页还没会话时也要显示正确的名字与标语
  function loadPublicBrand() {
    if (!global.fetch) return Promise.resolve(null);
    return apiGet('/api/config/public', { auth: false }).then(function (cfg) {
      if (cfg && cfg.brand) applyBrand(cfg.brand);
      if (cfg && cfg.tagline) applyTagline(cfg.tagline);
      if (cfg && cfg.legal) applyLegal(cfg.legal);
      return cfg || null;
    }).catch(function () { return null; });
  }

  function applyBrand(b) {
    if (!b || typeof b !== 'object') return;
    currentBrand = {
      mark: String(b.mark || DEFAULT_BRAND.mark),
      title: String(b.title || DEFAULT_BRAND.title),
      logo: String(b.logo || DEFAULT_BRAND.logo),
      subtitle: String(b.subtitle || DEFAULT_BRAND.subtitle),
      fullTitle: String(b.fullTitle || DEFAULT_BRAND.fullTitle)
    };
    try {
      document.title = currentBrand.fullTitle || currentBrand.title;
      var t = document.getElementById('page_title');
      // 登录后 page_title 是当前视图名，不能被晚到的品牌配置覆盖成产品名
      if (t && !session.get()) t.textContent = currentBrand.title;
      // 登录页已经渲染出来时，品牌配置可能才到 —— 直接改标题文字，不重绘表单
      var hs = document.querySelectorAll('[data-brand-title]');
      for (var k = 0; k < hs.length; k++) hs[k].textContent = currentBrand.title;
      var fs = document.querySelectorAll('[data-brand-full]');
      for (var n = 0; n < fs.length; n++) fs[n].textContent = currentBrand.fullTitle;
      var ls = document.querySelectorAll('[data-brand-logo]');
      for (var m = 0; m < ls.length; m++) ls[m].setAttribute('src', currentBrand.logo);
      if (global.OPCShell && global.OPCShell.rebuildNav) global.OPCShell.rebuildNav();
    } catch (e) { /* 沙箱无 document 时仅更新内存状态 */ }
  }

  function loadRulepack() {
    if (!global.fetch) return Promise.resolve(null);
    return apiGet('/api/system/rulepack').then(function (r) {
      currentRulepack = r || null;
      if (r && r.current && r.current.brand) applyBrand(r.current.brand);
      return r;
    }).catch(function (e) {
      toastWarn('暂时读不到规则设置，界面沿用默认内容；这不影响你已经录入的数据。');
      return null;
    });
  }

  function onChange(id, fn) { var el = $(id); if (el && el.addEventListener) el.addEventListener('change', fn); }
  function onClick(id, fn) { var el = $(id); if (el && el.addEventListener) el.addEventListener('click', fn); }
  function value(id) { var el = $(id); return el ? String(el.value || '').trim() : ''; }
  function num(id) { var v = value(id); return v === '' ? null : Number(v); }

  global.OPC = {
    API_BASE: API_BASE,
    api: api, apiGet: apiGet, apiPost: apiPost, apiPostCtx: apiPostCtx, guard: guard,
    refreshSession: refreshSession,
    explain: explain, looksTechnical: looksTechnical, EXPLAIN: EXPLAIN,
    ApiError: ApiError, setUnauthorizedHandler: setUnauthorizedHandler,
    checkApi: checkApi, isConnected: isConnected, apiBase: apiBase,
    realtime: { start: rtStart, stop: rtStop, tick: rtTick },
    esc: esc, escAttr: escAttr,
    fmtNum: fmtNum, fmtInt: fmtInt, fmtMoney: fmtMoney, fmtDate: fmtDate,
    fmtDateTime: fmtDateTime, fmtBytes: fmtBytes, fmtAgo: fmtAgo,
    toast: toast, toastOk: toastOk, toastErr: toastErr, toastWarn: toastWarn,
    brand: brand, company: company, tagline: tagline, rulepack: rulepack, applyLegal: applyLegal,
    applyBrand: applyBrand, applyTagline: applyTagline,
    loadRulepack: loadRulepack, loadPublicBrand: loadPublicBrand,
    openModal: openModal, confirmDialog: confirmDialog,
    session: session,
    lsGet: lsGet, lsSet: lsSet, lsDel: lsDel, writeLs: writeLs, readLs: readLs,
    on: on, emit: emit, bindDelegates: bindDelegates,
    $: $, setText: setText, setHtml: setHtml, show: show, clear: clear,
    onInput: onInput, onChange: onChange, onClick: onClick,
    value: value, num: num
  };
})(typeof window !== 'undefined' ? window : globalThis);
