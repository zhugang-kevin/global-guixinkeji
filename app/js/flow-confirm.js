(function(){
  var token = new URLSearchParams(location.search).get('token') || '';
  function esc(s){return String(s==null?'':s).replace(/[&<>"']/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];});}
  function showError(m){document.getElementById('loading').style.display='none';var e=document.getElementById('error');e.style.display='block';e.textContent=m;}
  if(!token){showError('链接缺少确认码，请向商家重新索取。');return;}
  fetch('/api/flow/confirm/'+encodeURIComponent(token)).then(function(r){return r.json().then(function(j){return {s:r.status,j:j};});}).then(function(o){
    if(!o.j||!o.j.ok){showError((o.j&&o.j.msg)||'确认链接无效或已过期。');return;}
    var q=o.j.quote;
    document.getElementById('loading').style.display='none';
    document.getElementById('quote').style.display='block';
    document.getElementById('meta').textContent='报价编号 '+q.quoteId+' · 版本 '+q.version+' · 状态 '+q.status+(q.validUntil?' · 有效期至 '+q.validUntil.slice(0,10):'');
    document.getElementById('lines').innerHTML=(q.lines||[]).map(function(x){return '<tr><td>'+esc(x.name)+'</td><td>'+esc(x.color||'')+'</td><td>'+esc(x.qty)+'</td><td>'+esc(x.unitPrice)+'</td><td>'+esc(x.lineTotal)+'</td></tr>';}).join('');
    document.getElementById('total').textContent='合计 '+q.totals.qty+' 件 · '+q.totals.cartons+' 箱 · '+q.totals.subtotal+' '+(q.totals.currency||'');
    document.getElementById('expires').textContent=q.expiresAt?'链接有效期至 '+q.expiresAt.slice(0,10):'';
    function submit(decision){
      var buyer=document.getElementById('buyer').value.trim();
      if(!buyer){document.getElementById('result').textContent='请先填写你的称呼。';return;}
      fetch('/api/flow/confirm/'+encodeURIComponent(token),{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({buyer:buyer,decision:decision,note:document.getElementById('note').value})}).then(function(r){return r.json().then(function(j){return {s:r.status,j:j};});}).then(function(o2){
        document.getElementById('result').textContent=o2.j&&o2.j.ok?('已记录：'+o2.j.record.decision+'。'+(o2.j.next||'')):((o2.j&&o2.j.msg)||'提交失败');
        if(o2.j&&o2.j.ok){document.getElementById('accept').disabled=true;document.getElementById('revise').disabled=true;}
      }).catch(function(){document.getElementById('result').textContent='网络错误，请稍后重试。';});
    }
    document.getElementById('accept').onclick=function(){submit('accept');};
    document.getElementById('revise').onclick=function(){submit('revise');};
  }).catch(function(){showError('读取失败，请检查网络或联系商家。');});
})();
