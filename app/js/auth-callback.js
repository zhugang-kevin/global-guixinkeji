(function () {
  'use strict';
  function parseTokens() {
    var hash = String(location.hash || '').replace(/^#/, '');
    var hp = new URLSearchParams(hash);
    var qp = new URLSearchParams(location.search || '');
    return {
      accessToken: hp.get('access_token') || qp.get('access_token') || '',
      type: hp.get('type') || qp.get('type') || '',
      error: hp.get('error_description') || qp.get('error_description') || qp.get('error') || ''
    };
  }
  function show(title, msg, kind) {
    var box = document.getElementById('result');
    if (!box) return;
    box.textContent = '';
    var h = document.createElement('div');
    h.className = 'alert ' + (kind || 'info');
    h.textContent = msg || '';
    box.appendChild(h);
    var t = document.querySelector('.auth-head h2');
    if (t) t.textContent = title;
  }
  function boot() {
    var p = parseTokens();
    if (p.type === 'recovery' && p.accessToken) {
      location.replace('/reset-password.html#' + location.hash.replace(/^#/, ''));
      return;
    }
    try { history.replaceState(null, '', location.pathname); } catch (e) { /* ignore */ }
    if (p.error) {
      show('邮箱确认未完成', '确认链接无效或已过期：' + p.error + '。请返回登录页重新发送确认邮件。', 'danger');
      return;
    }
    if (!p.accessToken) {
      show('确认链接不完整', '请从邮箱重新打开确认链接，或返回登录页重新发送确认邮件。', 'warn');
      return;
    }
    fetch('/api/auth/supabase/exchange', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ accessToken: p.accessToken })
    }).then(function (r) {
      return r.json().then(function (j) { return { status: r.status, body: j || {} }; });
    }).then(function (out) {
      if (out.status === 200 && out.body && out.body.ok && out.body.emailVerified === true) {
        try {
          var pending = sessionStorage.getItem('opc_verifying');
          if (pending && out.body.user && pending.toLowerCase() === String(out.body.user.email || '').toLowerCase()) {
            sessionStorage.removeItem('opc_verifying');
            sessionStorage.removeItem('opc_verify_kind');
          }
        } catch (e) { /* Storage may be disabled. Server confirmation still stands. */ }
        var authorized = out.body.user && out.body.user.authorized;
        show('邮箱验证成功', authorized
          ? '邮箱已验证。请返回登录页，用刚才设置的密码登录。'
          : '邮箱已验证。账号还需要平台负责人开通套餐，开通后回到登录页即可使用。', 'ok');
      } else {
        show('邮箱验证未完成', (out.body && out.body.msg) || '链接可能已过期，请返回登录页重新发送确认邮件。', 'danger');
      }
    }).catch(function () {
      show('暂时连不上服务', '请检查网络后重新打开邮箱中的链接，或返回登录页重新发送确认邮件。', 'danger');
    });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
