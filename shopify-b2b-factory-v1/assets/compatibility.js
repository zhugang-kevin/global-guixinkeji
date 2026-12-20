(function () {
  'use strict';
  var PROFILES = {
    phone: { connector: 'USB-C', minPowerW: 20, needsData: false, needsVideo: false },
    tablet: { connector: 'USB-C', minPowerW: 20, needsData: false, needsVideo: false },
    laptop: { connector: 'USB-C', minPowerW: 65, needsData: false, needsVideo: false },
    handheld: { connector: 'USB-C', minPowerW: 15, needsData: false, needsVideo: false },
    monitor: { connector: 'USB-C', minPowerW: 15, needsData: true, needsVideo: true, minDataRateGbps: 5, requiredVideo: '4K@60Hz' },
    dock: { connector: 'USB-C', minPowerW: 60, needsData: true, needsVideo: true, minDataRateGbps: 5, requiredVideo: '4K@60Hz' },
    drive: { connector: 'USB-C', minPowerW: 5, needsData: true, needsVideo: false, minDataRateGbps: 5 }
  };
  function videoRank(v) { return v === '8K@60Hz' ? 2 : (v === '4K@60Hz' ? 1 : 0); }
  function evaluate(el, key) {
    var p = PROFILES[key];
    var out = el.querySelector('[data-c3-result]');
    el.classList.remove('is-verified', 'is-conditional', 'is-no');
    if (!p) { if (out) out.textContent = 'Select a device type.'; return; }
    var to = el.getAttribute('data-to') || '';
    var power = el.getAttribute('data-power');
    var rate = el.getAttribute('data-rate');
    var video = el.getAttribute('data-video');
    var level = 'unknown'; var reasons = [];
    if (!to) { reasons.push('Connector specs are not provided.'); }
    else if (to !== p.connector) { level = 'no'; reasons.push('Device-side connector is ' + to + '; device needs ' + p.connector + '.'); }
    else {
      level = 'verified';
      if (power === '') { level = 'unknown'; reasons.push('Max power not provided.'); }
      else if (Number(power) < p.minPowerW) { level = 'conditional'; reasons.push('Cable max ' + power + 'W is below typical fast-charging ' + p.minPowerW + 'W; may charge slowly.'); }
      else { reasons.push('Power ' + power + 'W covers typical charging range.'); }
      if (p.needsData) {
        if (rate === '') { level = level === 'verified' ? 'unknown' : level; reasons.push('Data rate not provided.'); }
        else if (Number(rate) < p.minDataRateGbps) { level = 'no'; reasons.push('Data rate ' + rate + 'Gbps is below ' + p.minDataRateGbps + 'Gbps required.'); }
        else { reasons.push('Data rate ' + rate + 'Gbps meets minimum.'); }
      }
      if (p.needsVideo) {
        if (video === '') { level = level === 'verified' ? 'unknown' : level; reasons.push('Video output not provided.'); }
        else if (videoRank(video) < videoRank(p.requiredVideo)) { level = 'no'; reasons.push('Video output ' + video + ' is below ' + p.requiredVideo + '.'); }
        else { reasons.push('Video output ' + video + ' meets minimum.'); }
      }
    }
    el.classList.add('is-' + (level === 'not_compatible' ? 'no' : level === 'unknown' ? 'unknown' : level));
    var label = level === 'verified' ? 'verified' : level === 'conditional' ? 'conditional' : level === 'no' ? 'not compatible' : 'unknown';
    if (out) out.textContent = label + ' — ' + reasons.join(' ');
  }
  function init(root) {
    var nodes = (root || document).querySelectorAll('[data-c3-compat]');
    var preset = '';
    try { preset = new URLSearchParams(window.location.search).get('device') || ''; } catch (e) { preset = ''; }
    for (var i = 0; i < nodes.length; i++) {
      (function (el) {
        var sel = el.querySelector('[data-c3-device]');
        if (!sel) return;
        sel.addEventListener('change', function () { evaluate(el, sel.value); });
        if (preset && PROFILES[preset]) { sel.value = preset; evaluate(el, preset); }
      })(nodes[i]);
    }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', function () { init(document); });
  else init(document);
})();
