(function () {
  'use strict';
  function parseToken() {
    var hash = String(location.hash || '').replace(/^#/, '');
    var hp = new URLSearchParams(hash);
    var qp = new URLSearchParams(location.search || '');
    return {
      accessToken: hp.get('access_token') || qp.get('access_token') || '',
      error: hp.get('error_description') || qp.get('error_description') || qp.get('error') || ''
    };
  }
  function message(text, kind) {
    var box = document.getElementById('reset_body');
    box.textContent = '';
    var d = document.createElement('div');
    d.className = 'alert ' + (kind || 'info');
    d.textContent = text;
    box.appendChild(d);
  }
  function showError(text) {
    var box = document.getElementById('reset_body');
    box.textContent = '';
    var d = document.createElement('div');
    d.className = 'alert danger';
    d.textContent = text;
    box.appendChild(d);
    var row = document.createElement('div');
    row.className = 'btnrow';
    row.style.marginTop = '14px';
    var a = document.createElement('a');
    a.className = 'btn primary';
    a.href = '/';
    a.textContent = '返回登录';
    row.appendChild(a);
    box.appendChild(row);
  }
  function boot() {
    var p = parseToken();
    try { history.replaceState(null, '', location.pathname); } catch (e) { /* ignore */ }
    if (p.error) return showError('重设链接无效或已过期：' + p.error + '。请返回登录页重新申请找回密码。');
    if (!p.accessToken) return showError('重设链接不完整，请返回登录页重新申请找回密码。');
    var box = document.getElementById('reset_body');
    box.textContent = '';
    box.innerHTML =
      '<div class="field"><label for="rp_pwd">新密码（至少 6 位）</label>' +
      '<input id="rp_pwd" type="password" autocomplete="new-password" maxlength="200" placeholder="设置一个新密码"></div>' +
      '<div class="field" style="margin-top:10px"><label for="rp_pwd2">再输入一次新密码</label>' +
      '<input id="rp_pwd2" type="password" autocomplete="new-password" maxlength="200" placeholder="两次保持一致"></div>' +
      '<div class="btnrow" style="margin-top:14px">' +
      '<button type="button" class="btn primary" id="btn_rp">保存新密码</button>' +
      '<a class="btn ghost" href="/">返回登录</a></div>' +
      '<div id="rp_msg" class="alert" style="display:none;margin-top:10px" role="status"></div>';
    var btn = document.getElementById('btn_rp');
    function msg(t, k) {
      var m = document.getElementById('rp_msg');
      m.style.display = 'block';
      m.className = 'alert ' + (k || 'info');
      m.textContent = t;
    }
    btn.addEventListener('click', function () {
      if (btn.disabled) return;
      var a = document.getElementById('rp_pwd').value;
      var b = document.getElementById('rp_pwd2').value;
      if (!a || a.length < 6) return msg('新密码至少 6 位', 'warn');
      if (a !== b) return msg('两次输入的密码不一致', 'warn');
      btn.disabled = true;
      fetch('/api/auth/password-reset/confirm', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ accessToken: p.accessToken, newPassword: a })
      }).then(function (r) {
        return r.json().then(function (j) { return { status: r.status, body: j || {} }; });
      }).then(function (out) {
        if (out.body && out.body.ok) {
          box.textContent = '';
          var d = document.createElement('div');
          d.className = 'alert ok';
          d.textContent = '密码已重设成功，请用新密码登录。';
          box.appendChild(d);
          var row = document.createElement('div');
          row.className = 'btnrow';
          row.style.marginTop = '14px';
          var link = document.createElement('a');
          link.className = 'btn primary';
          link.href = '/';
          link.textContent = '去登录';
          row.appendChild(link);
          box.appendChild(row);
        } else {
          msg((out.body && out.body.msg) || '密码重设失败，请重新申请找回密码。', 'danger');
          btn.disabled = false;
        }
      }).catch(function () {
        msg('暂时连不上服务，请稍后重试。', 'danger');
        btn.disabled = false;
      });
    });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
