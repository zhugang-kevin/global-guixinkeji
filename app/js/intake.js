(function(){
  var f = document.getElementById('f');
  var msg = document.getElementById('msg');
  var btn = document.getElementById('submit');
  function show(kind, text) { msg.className = 'msg ' + kind; msg.textContent = text; }
  f.addEventListener('submit', function(e){
    e.preventDefault();
    var body = {
      name: f.name.value.trim(), email: f.email.value.trim(),
      market: f.market.value.trim(), category: f.category.value.trim(),
      shopDomain: f.shopDomain.value.trim(), returnDays: f.returnDays.value,
      needs: f.needs.value.trim(), consent: f.consent.checked,
      website: f.website.value
    };
    if (!body.consent) { show('bad', '请先勾选同意联系。'); return; }
    btn.disabled = true; show('', '');
    fetch('/api/delivery/intake', {
      method: 'POST', headers: { 'Content-Type':'application/json' }, body: JSON.stringify(body)
    }).then(function(r){ return r.json().then(function(j){ return { status:r.status, body:j }; }); })
      .then(function(r){
        if (r.status === 201 && r.body.ok) {
          f.reset();
          show('ok', r.body.message || '需求已提交，我们会尽快联系你。');
        } else {
          show('bad', (r.body && (r.body.msg || r.body.code)) || '提交失败，请稍后重试。');
        }
      })
      .catch(function(){ show('bad', '网络错误，请稍后重试。'); })
      .then(function(){ btn.disabled = false; });
  });
})();
