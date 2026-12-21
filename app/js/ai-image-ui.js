/* 内容工场 AI 图片：内容配图/封面、基于真实原图换背景、图片文字翻译（AI 辅助，需人工核对）。
   只调用平台服务端 /api/image-ai/*；Key 不进入浏览器存储或日志。 */
(function (root) {
  'use strict';
  var state = { status: null, loading: false, lastImage: '' };

  function esc(v) {
    return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function q(sel) { return document.querySelector(sel); }
  var DEFAULTS = {
    cover: '专业电商内容配图，干净背景，主体清晰，真实光影，不添加文字、Logo、认证标志或不存在的东西。',
    background: '保持商品主体、形状、颜色、标签、文字和比例完全不变，只替换背景为干净自然的浅色影棚背景，保留真实阴影，不添加任何文字或标志。',
    translate: '识别图片中的全部文字，翻译成自然准确的英文，保持原有版式、字体大小、商品主体、颜色和比例不变；不要添加原文没有的卖点、认证、价格、品牌或承诺。'
  };

  function render(host) {
    host.innerHTML = '<div class="ed-block" id="ai_img_card">' +
      '<div class="ed-line"><span class="ed-index">AI</span><h2>AI 配图 / 换背景 / 图片翻译</h2></div>' +
      '<p class="ed-sub">使用门户已配置的图片模型。生成/编辑图仅供内容配图与辅助编辑，必须人工核对，不得冒充商品实拍、检测报告、认证或原文；不会自动发布到 Shopify。</p>' +
      '<div id="ai_img_status" class="alert info" style="margin-bottom:10px">正在读取图片模型状态…</div>' +
      '<div class="form-grid c2">' +
      '<div class="field"><label for="ai_img_purpose">用途</label><select id="ai_img_purpose">' +
      '<option value="cover">内容配图 / 封面（文生图）</option>' +
      '<option value="background">换背景（基于真实原图）</option>' +
      '<option value="translate">图片文字翻译（基于真实原图，AI 辅助）</option>' +
      '</select></div>' +
      '<div class="field"><label for="ai_img_size">尺寸</label><select id="ai_img_size"><option value="1024x1024">1024 × 1024</option><option value="1024x1536">1024 × 1536（竖图）</option><option value="1536x1024">1536 × 1024（横图）</option></select></div>' +
      '</div>' +
      '<div class="field" id="ai_img_file_wrap" style="display:none"><label for="ai_img_file">上传真实原图（JPG/PNG/WebP，最大 10 MB）</label><input id="ai_img_file" type="file" accept="image/jpeg,image/png,image/webp"></div>' +
      '<div class="field"><label for="ai_img_prompt">提示词 / 修改要求</label><textarea id="ai_img_prompt" rows="4" maxlength="2000"></textarea></div>' +
      '<div class="row" style="align-items:center;margin-top:10px">' +
      '<button type="button" class="btn ghost" id="ai_img_use_context">用当前标题/描述生成提示词</button>' +
      '<button type="button" class="btn teal" id="ai_img_run">生成图片</button>' +
      '<span id="ai_img_msg" class="ed-sub"></span></div>' +
      '<div id="ai_img_result" style="margin-top:12px"></div></div>';
  }

  function setStatus(res) {
    state.status = res;
    var box = q('#ai_img_status');
    if (!box) return;
    if (!res || !res.ok) { box.className = 'alert warn'; box.textContent = '图片模型状态读取失败'; return; }
    if (!res.configured) {
      box.className = 'alert warn';
      box.textContent = '图片模型未配置：请到规芯门户「模型接入 → 套图工场图片模型」录入并测试通过后使用。';
      return;
    }
    var src = res.source === 'global_ai_fallback' ? '当前使用同账号中转站 Key 回退；若分组未开启图片生成，上游会返回 403。' : '已读取门户图片模型 Key。';
    box.className = res.fallbackTextKey ? 'alert warn' : 'alert ok';
    box.textContent = '图片模型：' + (res.provider || '') + ' · ' + (res.model || '') + '。' + src;
  }

  function syncPurpose() {
    var purpose = q('#ai_img_purpose') ? q('#ai_img_purpose').value : 'cover';
    var wrap = q('#ai_img_file_wrap');
    if (wrap) wrap.style.display = purpose === 'cover' ? 'none' : '';
    var prompt = q('#ai_img_prompt');
    if (prompt && (!prompt.value.trim() || Object.keys(DEFAULTS).some(function (k) { return prompt.value.trim() === DEFAULTS[k]; }))) {
      prompt.value = DEFAULTS[purpose] || DEFAULTS.cover;
    }
  }

  function readFileData(file) {
    return new Promise(function (resolve, reject) {
      if (!file) return reject(new Error('请选择一张真实原图'));
      if (!/^image\/(jpeg|png|webp)$/i.test(file.type)) return reject(new Error('只支持 JPG、PNG 或 WebP 图片'));
      if (file.size > 10 * 1024 * 1024) return reject(new Error('原图不能超过 10 MB'));
      var reader = new FileReader();
      reader.onload = function () { resolve(String(reader.result || '')); };
      reader.onerror = function () { reject(new Error('无法读取图片')); };
      reader.readAsDataURL(file);
    });
  }

  function showResult(res) {
    var box = q('#ai_img_result');
    var msg = q('#ai_img_msg');
    if (!box) return;
    if (!res || !res.ok) {
      if (msg) msg.textContent = '';
      box.innerHTML = '<div class="alert danger">' + esc((res && (res.code ? res.code + ': ' : '') + (res.msg || '生成失败')) || '生成失败') + '</div>';
      return;
    }
    var img = res.image || '';
    state.lastImage = img;
    var meta = res.meta || {};
    var dl = /^data:image\//i.test(img) ? 'download="ai-image.png"' : 'target="_blank" rel="noopener"';
    box.innerHTML = '<div class="alert info" style="margin-bottom:8px">' + esc(meta.note || 'AI 生成图，需人工核对。') + '</div>' +
      '<div style="max-width:520px"><img src="' + esc(img) + '" alt="AI 生成/编辑图" style="max-width:100%;border-radius:8px;border:1px solid #e5e7eb"></div>' +
      '<div class="row" style="margin-top:10px"><a class="btn ghost" href="' + esc(img) + '" ' + dl + '>' + (/^data:image\//i.test(img) ? '下载图片' : '打开图片') + '</a>' +
      '<span class="ed-sub">模型：' + esc((meta.provider || '') + ' · ' + (meta.model || '')) + ' · 用途：' + esc(res.purpose || '') + '</span></div>';
    if (msg) msg.textContent = '已生成，请人工核对后再使用。';
  }

  async function runGenerate(opts) {
    if (state.loading) return;
    var purpose = q('#ai_img_purpose') ? q('#ai_img_purpose').value : 'cover';
    var promptNode = q('#ai_img_prompt');
    var prompt = promptNode ? promptNode.value.trim() : '';
    var size = q('#ai_img_size') ? q('#ai_img_size').value : '1024x1024';
    var msg = q('#ai_img_msg');
    if (!prompt) { if (msg) msg.textContent = '请先填写提示词或修改要求'; return; }
    var payload = { purpose: purpose, prompt: prompt, size: size, n: 1 };
    if (purpose !== 'cover') {
      var fileNode = q('#ai_img_file');
      var file = fileNode && fileNode.files && fileNode.files[0];
      try { payload.image = await readFileData(file); }
      catch (e) { if (msg) msg.textContent = e.message; return; }
      payload.mode = 'edit';
    } else {
      payload.mode = 'generate';
      if (opts && typeof opts.contextFn === 'function') {
        var ctx = opts.contextFn() || {};
        if (ctx.title && prompt.indexOf(ctx.title) < 0 && purpose === 'cover') payload.target = '';
      }
    }
    state.loading = true;
    var btn = q('#ai_img_run');
    if (btn) { btn.disabled = true; btn.textContent = '生成中…'; }
    if (msg) msg.textContent = '正在生成图片，请稍候…';
    try {
      var res = await root.OPC.apiPostCtx('/api/image-ai/generate', payload, 'AI 生成图片');
      showResult(res);
    } catch (e) {
      showResult({ ok: false, code: e && e.code, msg: root.OPC.explain ? root.OPC.explain(e && e.code, e && e.msg) : (e && e.message) });
    } finally {
      state.loading = false;
      if (btn) { btn.disabled = false; btn.textContent = '生成图片'; }
    }
  }

  function mount(host, opts) {
    if (!host) return;
    render(host);
    var sel = q('#ai_img_purpose');
    if (sel) sel.addEventListener('change', syncPurpose);
    syncPurpose();
    var useCtx = q('#ai_img_use_context');
    if (useCtx) useCtx.addEventListener('click', function () {
      var p = q('#ai_img_prompt');
      var ctx = opts && typeof opts.contextFn === 'function' ? (opts.contextFn() || {}) : {};
      if (!p) return;
      var purpose = q('#ai_img_purpose') ? q('#ai_img_purpose').value : 'cover';
      var base = DEFAULTS[purpose] || DEFAULTS.cover;
      var extra = [ctx.title, ctx.desc].filter(Boolean).join('。');
      p.value = extra ? (base + '\n当前资料：' + extra) : base;
      p.focus();
    });
    var run = q('#ai_img_run');
    if (run) run.addEventListener('click', function () { runGenerate(opts); });
    root.OPC.apiGet('/api/image-ai/status').then(setStatus).catch(function () {
      var box = q('#ai_img_status');
      if (box) { box.className = 'alert warn'; box.textContent = '图片模型状态读取失败，请稍后刷新重试。'; }
    });
  }

  root.OPCImageAI = { mount: mount, DEFAULTS: DEFAULTS };
})(typeof window !== 'undefined' ? window : globalThis);
