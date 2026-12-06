/* legal.js — 在隐私政策/用户协议页填充实际备案主体与联系方式（不写死） */
(function () {
  'use strict';
  function set(sel, text) {
    var els = document.querySelectorAll(sel);
    for (var i = 0; i < els.length; i++) els[i].textContent = text;
  }
  fetch('/api/config/public', { cache: 'no-store' })
    .then(function (r) { return r.json(); })
    .then(function (j) {
      // 同一套应用挂 global/ecom 两个域名，品牌名跟着域名走
      var b = (j && j.brand) || {};
      if (b.title) {
        set('[data-brand-title]', b.title);
        if (b.fullTitle) set('[data-brand-full]', b.fullTitle);
        try { document.title = document.title.replace('外贸系统', b.title); } catch (e) { /* 忽略 */ }
      }
      var l = (j && j.legal) || {};
      if (l.companyName) { set('[data-legal-company]', l.companyName); set('[data-company-name]', l.companyName); }
      if (l.domain) set('[data-legal-domain]', l.domain);
      if (l.icpNo) set('[data-legal-icp]', l.icpNo);
      else set('[data-legal-icp]', '备案号以正式上线页面为准');
      if (l.contactEmail) {
        var links = document.querySelectorAll('[data-legal-email]');
        for (var i = 0; i < links.length; i++) {
          links[i].textContent = l.contactEmail;
          links[i].setAttribute('href', 'mailto:' + l.contactEmail);
        }
      }
    })
    .catch(function () { /* 保留页面上的默认文字，不伪装已读到配置 */ });
})();
