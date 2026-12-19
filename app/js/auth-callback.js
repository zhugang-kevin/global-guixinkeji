(function () {
  'use strict';
  function parseTokens() {
    var hash = String(location.hash || '').replace(/^#/, '');
    var hp = new URLSearchParams(hash);
    var qp = new URLSearchParams(location.search || '');
    return {
      accessToken: hp.get('access_token') || qp.get('access_token') || '',
      code: qp.get('code') || '',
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
  function finishLogin(r) {
    if (r.ok && r.token && r.user) {
      try {
        sessionStorage.setItem('opc_user', JSON.stringify(r.user));
        sessionStorage.setItem('opc_token', r.token);
        ['opc_verifying', 'opc_verify_kind', 'opc_pending'].forEach(function (k) { sessionStorage.removeItem(k); });
      } catch (e) { show('无法保存登录状态', '请允许本站使用浏览器会话存储后重新登录。', 'danger'); return; }
      location.replace(r.mfa_setup_required ? '/mfa-setup.html' : '/');
      return;
    }
    if (r.code === 'NOT_AUTHORIZED' || r.code === 'EXPIRED') {
      try { if (r.user && r.user.email) sessionStorage.setItem('opc_pending', r.user.email); } catch (e) { /* optional */ }
      show('账号未开通或已到期', '请返回登录页查看开通方式，也可以先免登录体验。', 'warn');
      return;
    }
    if (r.code === 'MFA_REQUIRED' && r.mfaToken) {
      show('二次验证', '请填写验证器动态码或恢复码后继续。', 'info');
      var form = document.createElement('form');
      form.innerHTML = '<label for="check">动态码 / 恢复码</label><input id="check" autocomplete="one-time-code" required>' +
        '<button type="submit" class="btn primary">验证并登录</button><p role="alert"></p>';
      document.getElementById('result').appendChild(form);
      form.onsubmit = function (ev) {
        ev.preventDefault();
        var button = form.querySelector('button'), error = form.querySelector('p');
        if (button.disabled) return;
        button.disabled = true;
        fetch('/api/auth/mfa/verify', { method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ mfaToken: r.mfaToken, code: document.getElementById('check').value.trim() })
        }).then(function (response) { return response.json(); }).then(function (out) {
          if (out.ok && out.token) finishLogin(out);
          else error.textContent = out.msg || '验证未完成，请重试。';
        }).catch(function () { error.textContent = '连接失败，请重试。'; }).finally(function () { button.disabled = false; });
      };
      return;
    }
    show('登录链接未生效', r.msg || '请回到原浏览器重新申请登录链接。', 'warn');
  }
  function boot() {
    var p = parseTokens();
    if (p.type === 'recovery' && p.accessToken) {
      location.replace('/reset-password.html#' + location.hash.replace(/^#/, ''));
      return;
    }
    try { history.replaceState(null, '', location.pathname); } catch (e) { /* ignore */ }
    if (p.error) {
      show('邮箱确认未完成', '链接无效或已过期，请返回登录页重新申请。', 'danger');
      return;
    }
    if (!p.accessToken && !p.code) {
      show('确认链接不完整', '请从邮箱重新打开确认链接，或返回登录页重新发送确认邮件。', 'warn');
      return;
    }
    fetch('/api/auth/supabase/exchange', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(p.code ? { code: p.code } : { accessToken: p.accessToken })
    }).then(function (r) {
      return r.json().then(function (j) { return { status: r.status, body: j || {} }; });
    }).then(function (out) {
      if (p.code) { finishLogin(out.body); return; }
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
