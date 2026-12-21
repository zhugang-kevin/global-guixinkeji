/* Merchant photos -> one draft per matched group. No photos in browser storage.
   Only canvas JPEG copies and allowlisted product facts go to the model. */
(function (root) {
  'use strict';
  const OPC = root.OPC;
  const el = id => document.getElementById('ph_' + id);
  const esc = value => OPC.esc(String(value ?? ''));
  const fields = ['sku','priceUsd','inventory','size','material','craft','use'];
  const identity = () => {
    const u = OPC.session.user() || {};
    return JSON.stringify([u.username, u.owner, u.dataOwner, u.tenantId]);
  };
  let state;
  function reset() {
    if (state) state.stop = true;
    state = null;
  }
  function active(s) { return state === s && s.user === identity(); }
  function match(catalog, names, storeId) {
    const key = items => JSON.stringify(items.slice().sort());
    const rows = catalog.filter(r => r.storeId === storeId && Array.isArray(r.files) && key(r.files) === key(names));
    if (!names.length || new Set(names).size !== names.length || rows.length !== 1) {
      throw Error('无法唯一匹配店铺与完整图片组。请核对货品表和文件名。');
    }
    return Object.fromEntries(fields.filter(f => rows[0][f] != null).map(f => [f, rows[0][f]]));
  }
  function groups(catalog, files, storeId) {
    if (!files.length || files.length > 30) throw Error('每次请选择一至三十张图片');
    if (!catalog) {
      if (files.length > 5) throw Error('未接入货品表时，每次只选同一款商品的一至五张图');
      return [{ files, source: {} }];
    }
    const byName = new Map(files.map(f => [f.name, f]));
    if (byName.size !== files.length) throw Error('发现相同文件名，无法确定商品归属');
    const output = [];
    for (const row of catalog) {
      if (row.storeId !== storeId || !Array.isArray(row.files) || !row.files.some(f => byName.has(f))) continue;
      const source = match(catalog, row.files, storeId);
      if (row.files.length > 5 || row.files.some(f => !byName.has(f))) throw Error('有商品缺图或图片被重复使用，尚未开始生成');
      output.push({ source, files: row.files.map(f => byName.get(f)) });
    }
    const names = output.flatMap(x => x.files.map(f => f.name));
    if (names.length !== files.length || new Set(names).size !== names.length) throw Error('货品表与本次选择不一致，请核对店铺和文件名');
    return output;
  }
  async function prepare(file) {
    if (root.OPCImageOptimizer && typeof root.OPCImageOptimizer.optimizeFile === 'function') {
      return await root.OPCImageOptimizer.optimizeFile(file);
    }
    if (!['image/jpeg','image/png','image/webp'].includes(file.type) || file.size > 20 * 1024 * 1024) {
      throw Error('图片仅支持不超过 20 MB 的 JPG、PNG 或 WebP');
    }
    const bitmap = await root.createImageBitmap(file, { imageOrientation: 'from-image' });
    try {
      const ratio = Math.min(1, 2048 / Math.max(bitmap.width, bitmap.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(bitmap.width * ratio);
      canvas.height = Math.round(bitmap.height * ratio);
      if (Math.min(canvas.width, canvas.height) < 480) throw Error('请换用更清晰的照片，压缩后短边至少 480 像素');
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      let data;
      for (const quality of [.95, .92, .9, .85, .8, .75, .7, .65, .6]) {
        data = canvas.toDataURL('image/jpeg', quality);
        if (data.length <= 1100000) break;
      }
      if (!data.startsWith('data:image/jpeg;base64,') || data.length > 1100000) throw Error('图片过大，请缩小后重试');
      return { data, label: canvas.width + ' × ' + canvas.height };
    } finally { bitmap.close(); }
  }
  function preview(photos, captions = []) {
    return photos.map((x, i) => `<figure><img loading="lazy" src="${esc(x.data)}" alt="${esc(captions[i] || '商品图 ' + (i + 1))}"><figcaption>${esc(captions[i] || x.label)}</figcaption></figure>`).join('');
  }
  function product(d, photos) {
    const qty = d.shopifyVariants[0]?.inventoryQuantity, target = d.photoTarget;
    return `<section class="ph-proof"><h3>${esc(d.title)}</h3>
      <p>${esc(d.desc)}</p><ol>${d.bullets.map(x => `<li>${esc(x)}</li>`).join('')}</ol>
      <p>${esc(d.tags.join(' · '))}</p>
      <p><b>${esc(d.shopifySku)}</b> · ${d.priceUsd == null ? '价格待补' : 'USD ' + Number(d.priceUsd).toFixed(2)} · 库存 ${esc(qty ?? '待补')} · ${esc(d.size || '规格待补')}</p>
      <p>${esc([d.material, d.craft, d.use].filter(Boolean).join(' · '))}</p>
      <p>分类建议：${esc(d.facts.category || '暂未匹配')}<br>博客选题：${esc(d.facts.article || '待补')}</p>
      ${target ? `<p>${esc(target.domain || '未设置店铺域名')} · ${target.publish ? '签收后按店铺配置自动发布' : '签收后仅上传草稿'}<br>销售渠道：${esc(target.publication || '待补')} · 库存地点：${esc(target.location || '待补')}</p>` : ''}
      ${photos.length ? `<div class="ph-images">${preview(photos, d.shopifyImages.map(x => x.alt))}</div>`
        : `<p>图片说明：${esc(d.shopifyImages.map(x => x.alt).join(' / '))}</p>`}</section>`;
  }
  function message(s, text) {
    s.message = text;
    if (active(s) && el('status')) el('status').textContent = text;
  }
  function draw(s) {
    if (!active(s) || !el('root')) return;
    for (const k of ['files','shop','reviewer','feed','consent','clear']) el(k).disabled = s.busy;
    el('start').disabled = s.busy || !s.files.length || !s.consent || !s.shop;
    el('stop').hidden = !s.busy;
    el('status').textContent = s.message;
    el('images').innerHTML = preview(s.previews);
    el('history').innerHTML = s.results.map((row, i) => `<details class="oc-detail" ${i === s.results.length - 1 ? 'open' : ''}>
      <summary>${esc(row.draft.title)} · ${esc(row.status)}</summary>
      ${product(row.draft, [])}
      <div class="ed-actions"><button class="btn ghost sm" type="button" id="ph_edit_${i}">转为商品编辑副本</button>
      ${row.draft.facts.article ? `<button class="btn ghost sm" type="button" id="ph_article_${i}">带入博客选题</button>` : ''}</div></details>`).join('');
    s.results.forEach((r, i) => {
      el('edit_' + i).onclick = () => s.copy(r.draft, false);
      if (el('article_' + i)) el('article_' + i).onclick = () => s.copy(r.draft, true);
    });
  }
  async function run(s, start) {
    if (s.busy || !s.files.length || !active(s)) return;
    s.busy = true;
    s.stop = false;
    draw(s);
    let saved = 0, submitted = 0;
    const consent = s.consent && s.shop && start;
    try {
      const batch = groups(s.catalog, s.files, s.shop);
      for (const [i, group] of batch.entries()) {
        message(s, '整理图片 ' + (i + 1) + ' / ' + batch.length);
        const photos = new Map();
        for (const file of group.files) {
          if (!active(s) || s.stop) return;
          const image = await prepare(file);
          photos.set(image.data, image);
        }
        if (!active(s) || s.stop) return;
        s.previews = Array.from(photos.values());
        draw(s);
        if (!consent) {
          message(s, '只在本机预览 · ' + batch.length + ' 款。选择店铺并开启识图后即可建品。');
          return;
        }
        const files = Array.from(photos.keys());
        const fingerprint = await root.crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify([s.shop, group.source, files])));
        const key = Array.from(new Uint8Array(fingerprint)).join('-');
        if (!active(s) || s.stop) return;
        let row = s.results.find(r => r.key === key);
        if (!row) {
          message(s, '正在识别第 ' + (i + 1) + ' 款，生成英文稿、图片说明和博客选题…');
          const result = await OPC.apiPost('/api/copy/generate', {
            type: 'product', field: 'photo_bundle', storeId: s.shop, consent: 'deepseek/deepseek-flash', photos: files, source: group.source
          });
          if (!active(s)) return;
          row = { draft: result.draft, key, status: '已生成，未保存', review: result.review };
          if (result.reused && !result.rebind) {
            row.id = result.draft.id;
            row.submittedBefore = result.alreadySubmitted;
            row.status = row.submittedBefore ? '已有审核记录 · 未重复送审' : result.review.ok ? '已复用原稿 · 未重复计费' : '已复用原稿 · 资料待补';
          }
          s.results.push(row);
        }
        if (s.stop) return;
        if (!row.id) {
          message(s, '正在检查并存入商品库…');
          const savedDraft = await OPC.apiPost('/api/listing/save', { ...row.draft, storeId: s.shop, photoFiles: files });
          if (!active(s)) return;
          row.id = savedDraft.listing.id;
          row.draft = savedDraft.listing;
          const gaps = Array.from(new Set(row.review.hardFailures.map(x => x.id === 'H09' ? x.detail : x.name)));
          row.status = row.review.ok ? '已存草稿，待提交' : '已存草稿 · 待补 ' + (gaps.join('、') || '商品事实');
        }
        saved++;
        if (s.stop) return;
        if (row.review.ok && s.reviewer && !row.sent && !row.submittedBefore) {
          message(s, '自动质检已通过，正在送交最终审核…');
          await OPC.apiPost('/api/listing/signoff/submit', { listingId: row.id, reviewer: s.reviewer });
          row.sent = true;
          row.status = '已送审 · 尚未发布';
        }
        if (row.sent || row.submittedBefore) submitted++;
      }
      message(s, '已处理 ' + saved + ' 款 · 已送审 ' + submitted + ' 款。未通过或缺资料的商品仅保留草稿。');
    } catch (e) {
      if (active(s)) message(s, '已暂停，未自动重试。' + (e.data?.msg || e.msg || e.message || '请核对图片与店铺设置。'));
    } finally {
      s.busy = false;
      if (s.stop) message(s, '已停止后续处理，已存的草稿不会删除。');
      draw(s);
    }
  }
  function mount(host, copy, download) {
    if (!host) return;
    if (!state || state.user !== identity()) {
      reset();
      state = { user: identity(), shop: '', reviewer: '', consent: false, catalog: null, results: [],
        files: [], previews: [], busy: false, message: '图片来自商家，不用图库或生成图片替代实拍。' };
    }
    const s = state;
    s.copy = copy;
    host.innerHTML = `<section class="ed-block" id="ph_root">
      <div class="ed-line"><span class="ed-index">USD</span><h2>原图建品</h2><small>商品原图 → 英文草稿 → 自动检查 → 最终审核</small></div>
      <p class="ed-sub">同一款选 1–5 张原图。接入货品表后，可按文件名自动分组，一次最多 30 张。先在本机去重、缩图并去除拍摄信息。</p>
      <div class="ph-layout"><div><label class="ph-drop" for="ph_files"><b>选择商品原图</b>
        <span>JPG / PNG / WebP · 单张不超过 20 MB</span>
        <input type="file" id="ph_files" accept="image/jpeg,image/webp,image/png" multiple></label>
        <div class="ph-images" id="ph_images"></div></div>
        <div><label for="ph_shop">目标店铺</label><select id="ph_shop"><option value="">只在本机预览</option></select>
        <details class="oc-detail"><summary>自动分组与送审设置</summary>
        <p class="ed-sub">货品表只在本机匹配。货号、美元售价、库存不会发给模型。缺少规格、价格或库存时只保存草稿。</p>
        <button id="ph_template" type="button" class="btn ghost sm">下载货品表格式</button>
        <input type="file" id="ph_feed" accept=".json" aria-label="本机货品表">
        <p id="ph_feed_status" class="ed-sub"></p>
        <label>独立审稿人账号（可选）<input id="ph_reviewer" autocomplete="off" placeholder="质检通过后自动送审"></label></details>
        <label class="ph-allow"><input id="ph_consent" type="checkbox"><span>本次会话允许 DeepSeek Flash 处理商品图片副本和规格，按用量计费。开启后选图即自动建品。请勿提供含人脸、面单或私人资料的图片。</span></label>
        <div class="ed-actions"><button type="button" class="btn teal" id="ph_start">处理当前图片</button>
        <button type="button" class="btn ghost" id="ph_stop">停止后续处理</button>
        <button type="button" class="btn ghost" id="ph_clear">清空本机资料</button></div></div></div>
      <div id="ph_status" class="ed-run" role="status"></div><div id="ph_history"></div></section>`;
    const container = el('root');
    el('consent').checked = s.consent;
    el('reviewer').value = s.reviewer;
    el('feed_status').textContent = s.catalog ? '已读取 ' + s.catalog.length + ' 行' : '未接入货品表';
    el('reviewer').oninput = e => { s.reviewer = e.target.value.trim(); };
    el('shop').onchange = e => {
      if (s.shop) { s.files = []; s.previews = []; s.results = []; el('files').value = ''; }
      s.shop = e.target.value;
      message(s, '请选择该店铺的图片。');
      draw(s);
    };
    el('consent').onchange = e => { s.consent = e.target.checked; draw(s); };
    el('template').onclick = () => download('merchant-products.json', JSON.stringify([{
      storeId: s.shop, files: ['front.jpg','side.jpg'], sku: '', priceUsd: '', inventory: '', size: '', material: '', craft: '', use: ''
    }], null, 2), 'application/json');
    el('feed').onchange = async e => {
      const file = e.target.files[0];
      if (!file) return;
      s.busy = true; draw(s);
      s.catalog = [];
      try {
        if (file.size > 1048576) throw Error();
        const rows = JSON.parse((await file.text()).replace(/^\uFEFF/, ''));
        if (!Array.isArray(rows) || !rows.length || rows.some(r => !r?.storeId || !Array.isArray(r.files) || !r.files.length)) throw Error();
        s.catalog = rows;
        if (active(s) && el('feed_status')) el('feed_status').textContent = '已读取 ' + rows.length + ' 行';
      } catch (_) {
        if (active(s) && el('feed_status')) el('feed_status').textContent = '货品表不可用，请按下载格式重新选择';
      } finally { s.busy = false; draw(s); }
    };
    el('files').onchange = e => {
      s.files = Array.from(e.target.files); s.previews = []; e.target.value = '';
      return run(s, true);
    };
    el('start').onclick = () => run(s, true);
    el('stop').onclick = () => { s.stop = true; message(s, '本次处理结束后停止，不再发送后续图片。'); };
    el('clear').onclick = () => { reset(); mount(host, copy, download); };
    draw(s);
    if (OPC.apiGet) OPC.apiGet('/api/stores').then(r => {
      if (!active(s) || el('root') !== container) return;
      const stores = r.stores.filter(x => x.platform === 'Shopify' && x.status === 'active');
      const select = el('shop');
      select.innerHTML = '<option value="">只在本机预览</option>' + stores.map(x => `<option value="${esc(x.id)}">${esc(x.name)}</option>`).join('');
      s.shop = stores.some(x => x.id === s.shop) ? s.shop : (stores.length === 1 ? stores[0].id : '');
      select.value = s.shop;
      if (!stores.length) message(s, '可先本机预览。请到店铺管理添加 Shopify 店铺后再建品。');
      draw(s);
    }).catch(() => { if (active(s)) message(s, '无法读取店铺，请稍后重试。'); });
  }
  function inspect(id) {
    const user = identity();
    OPC.guard(OPC.apiGet('/api/listing/signoff/inbox?preview=' + encodeURIComponent(id))).then(r => {
      if (!r || user !== identity()) return;
      OPC.openModal({ title: '核对商品与发布目标', wide: true,
        body: product(r.snapshot, r.photos.map(data => ({ data }))),
        actions: [{ label: '关闭', kind: 'ghost' }] });
    });
  }
  root.OPCPhoto = { mount, match, groups, reset, inspect, prepare };
})(window);
