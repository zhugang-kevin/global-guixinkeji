(function(){
  var msg=document.getElementById('msg');
  var token=(function(){try{return sessionStorage.getItem('opc_token')||'';}catch(e){return '';}})();
  function authHeaders(extra){return Object.assign({'Authorization':'Bearer '+token}, extra||{});}
  function esc(s){return String(s==null?'':s).replace(/[&<>"']/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];});}
  function post(url,body){return fetch(url,{method:'POST',headers:authHeaders({'Content-Type':'application/json'}),body:JSON.stringify(body||{})}).then(function(r){return r.json().catch(function(){return{}}).then(function(j){if(!r.ok)throw new Error(r.status===401?'登录会话已失效，请重新登录':(j.msg||j.error||('HTTP '+r.status)));return j;});});}
  if(!token){msg.className='msg bad';msg.textContent='登录会话已失效，请重新登录后再绑定。';return;}
  fetch('/api/config/public',{cache:'no-store'}).then(function(r){return r.json();}).then(function(j){var b=j&&j.brand;if(b&&b.title)document.title='管理员二次验证绑定 · '+b.title;}).catch(function(){});
  fetch('/api/admin/mfa',{headers:authHeaders()}).then(function(r){return r.json()}).then(function(j){if(j&&j.enabled){msg.className='msg ok';msg.textContent='该账号已经开启二次验证。';}}).catch(function(){});
  document.getElementById('btnGen').onclick=function(){
    msg.className='msg';msg.textContent='';
    post('/api/admin/mfa/setup').then(function(j){
      var box=document.getElementById('secretBox');box.hidden=false;
      box.innerHTML='密钥：<code>'+esc(j.secret)+'</code><br><br>otpauth：<code>'+esc(j.otpauth)+'</code><br><br>在验证器中手动输入密钥，或复制 otpauth 链接导入。';
      document.getElementById('codeBox').hidden=false;
    }).catch(function(e){msg.className='msg bad';msg.textContent=e.message;});
  };
  document.getElementById('btnEnable').onclick=function(){
    var code=document.getElementById('code').value.trim();
    if(!code){msg.className='msg bad';msg.textContent='请先输入验证器上的 6 位动态码。';return;}
    post('/api/admin/mfa/enable',{code:code}).then(function(j){
      document.getElementById('step1').hidden=true;
      document.getElementById('done').hidden=false;
      document.getElementById('recovery').textContent=(j.recoveryCodes||[]).join('  ');
      msg.className='msg ok';msg.textContent='MFA 已开启，当前受限会话已解除。';
    }).catch(function(e){msg.className='msg bad';msg.textContent=e.message;});
  };
  document.getElementById('btnRelogin').onclick=function(){fetch('/api/auth/logout',{method:'POST',headers:authHeaders()}).finally(function(){try{sessionStorage.removeItem('opc_token');}catch(e){}location.href='/';});};
})();
