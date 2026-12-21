/* Shopify editorial workspace. Drafts live only in this tab, never in shared storage.
   Store reads, model generation, and local handoff deliberately have different actions. */
(function (global) {
  'use strict';
  const OPC = global.OPC;
  const esc = OPC.esc;
  const el = id => document.getElementById(id);
  const clean = value => String(value || '').trim();
  const modes = { product: '商品页', collection: '集合页', article: '博客文章' };
  const fields = {
    title: ['标题', '让读者一眼认出主题', 2],
    excerpt: ['摘要', '一两句话，说明能解决什么问题', 3],
    content: ['正文', '先给结论，再写细节。用 ## 开头标记小标题', 10],
    answer: ['买家问答', '直接回答资料中的问题，写清依据和限制', 4],
    meta_title: ['搜索标题', '突出核心词，避免重复品牌名', 2],
    meta_description: ['搜索描述', '给出这页独有的细节，不要堆关键词', 3],
    alt_text: ['图片说明', '只描述看得见的内容，建议不超过 125 字符', 2],
    category: ['分类', '按 Shopify 分类表匹配；无法确定时请人工选择', 2]
  };
  const keys = kind => Object.keys(fields).filter(k => kind !== 'article' || k !== 'category');
  const languages = [['ar', '阿拉伯语'], ['zh-CN', '中文'], ['en', '英语'], ['fr', '法语'], ['ru', '俄语'], ['es', '西班牙语']];
  const languageOptions = selected => languages.map(([code, label]) => `<option value="${code}"${(selected || 'en') === code ? ' selected' : ''}>${label}</option>`).join('');
  const emptyDraft = () => ({ source: {}, output: {}, notes: {}, campaign: {}, shop: '', locale: 'en', revision: 0, status: '', origin: '' });
  const blankBlog = () => ({ shop: '', rows: [], next: null, filter: 'all', loaded: false, request: 0 });
  let kind, drafts, owner, blog, bridge, task, editor;
  let needsLoad = true;
  const persistTimers = {};
  const dirty = new WeakSet(), pushing = new WeakSet();
  const pendingSaves = new WeakMap();
  function reset() {
    for (const timer of Object.values(persistTimers)) clearTimeout(timer);
    if (global.OPCPhoto) global.OPCPhoto.reset();
    if (task) task.stop = true;
    task = null;
    editor = null;
    kind = 'product';
    owner = null;
    needsLoad = true;
    drafts = { product: emptyDraft(), collection: emptyDraft(), article: emptyDraft() };
    blog = blankBlog();
  }
  reset();
  function ensureUser() {
    const u = OPC.session.user() || {};
    const id = JSON.stringify([u.username, u.dataOwner, u.owner, u.tenantId]);
    if (owner !== id) { reset(); owner = id; }
  }
  function button(label, act, arg, style) {
    return `<button type="button" class="btn ${style || 'ghost sm'}" data-act="${act}" data-arg="${esc(arg || '')}">${esc(label)}</button>`;
  }
  function input(id, label, hint, lines, type) {
    const tag = lines ? `<textarea rows="${lines}"` : `<input type="${type || 'text'}"`;
    return `<div class="ed-field${lines ? ' ed-wide' : ''}"><label for="${id}">${label}</label>
      ${tag} id="${id}" placeholder="${esc(hint)}"${type === 'number' ? ' min="0" step="any"' : ''}>${lines ? '</textarea>' : ''}</div>`;
  }
  function tabs(items, active, action) {
    return Object.keys(items).map(k => `<button type="button" aria-pressed="${active === k}" data-act="${action}" data-arg="${k}">${esc(items[k])}</button>`).join('');
  }
  function heading(title, subtitle, actions) {
    return `<header class="ed-head"><div><small>SHOPIFY &nbsp; / &nbsp; CONTENT</small>
      <h1>${title}</h1><p>${subtitle}</p></div><div class="ed-actions">${actions}</div></header>`;
  }
  function sources(kind) {
    const article = kind === 'article';
    const collection = kind === 'collection';
    const titleLabel = article ? '文章主题' : (collection ? '集合名称' : '商品名称');
    const titleHint = article ? '例如：如何挑选合适的日常用品' : (collection ? '例如：Everyday Essentials' : '例如：Ceramic Tea Bowl');
    return [
      ['title', titleLabel, titleHint],
      ['audience', '目标读者', '例如：第一次选购的用户'],
      ['desc', '已知事实', '粘贴可核对的规格、记录或原文。不要填写隐私信息。', 4],
      ...(article || collection ? [] : [['material', '材质', '已确认的材质'], ['craft', '工艺', '实际制作方式'],
        ['measurements', '规格', '尺寸、重量与单位'], ['use', '使用场景', '适合的场景或使用限制']]),
      ['question', '买家最关心的问题', '例如：底座的直径是多少？'],
      ['alt_hint', '图片里有什么', '颜色、外观、数量和构图'],
      ['reference', '公开出处（不发给模型）', 'https://…', 0, 'url'],
      ['related', '关联页面（不发给模型）', '商品或指南网址', 0, 'url']
    ];
  }
  function output(k) {
    const [label, hint, lines] = fields[k];
    return `<section class="ed-output">
      <div class="ed-line"><label for="cp_out_${k}">${label}</label><small id="cp_size_${k}"></small>
        <div class="ed-actions">
          ${button(k === 'category' ? '匹配' : '生成', 'act.copy.gen', k, 'teal sm')}
          ${k === 'category' ? '' : button('润色', 'act.copy.polish', k)}
          ${button('复制', 'act.copy.clip', k)}
        </div></div>
      <textarea id="cp_out_${k}" rows="${lines}" placeholder="${hint}"></textarea>
      <div class="ed-note" id="cp_warn_${k}" role="status"></div></section>`;
  }

  async function loadShopDomains() {
    const dl = document.getElementById('shop_domains');
    if (!dl || !global.OPC || !OPC.apiGet) return;
    try {
      const r = await OPC.apiGet('/api/stores');
      const seen = new Set();
      const opts = [];
      for (const s of ((r && r.stores) || [])) {
        const d = clean(s.shopifyDomain || String(s.shopUrl || '').replace(/^https?:\/\//, '').replace(/\/.*$/, ''));
        if (/^[a-z0-9][a-z0-9-]*\.myshopify\.com$/i.test(d) && !seen.has(d.toLowerCase())) {
          seen.add(d.toLowerCase());
          opts.push('<option value="' + esc(d.toLowerCase()) + '">' + esc((s.name || '') + ' · ' + d.toLowerCase()) + '</option>');
        }
      }
      dl.innerHTML = opts.join('');
    } catch (_) { /* 店铺列表读取失败时仍可手动输入域名 */ }
  }
  function viewCopy(host) {
    ensureUser();
    editor = host;
    const d = drafts[kind];
    const spec = sources(kind);
    host.innerHTML = `<div class="ed" id="cp_workspace">
      ${heading('内容工场', '从资料到草稿。这里只生成和检查内容，不会覆盖店铺。', button('商品库', 'go.listings') + button('批量内容', 'go.batchcopy') + button('AI 可见度', 'go.aivisibility') + button('博客库', 'go.blog'))}
      <div class="ed-bar"><div class="ed-tabs">${tabs(modes, kind, 'act.copy.type')}</div>
        <div class="ed-actions">${button('清空本稿', 'act.copy.clear') + button('下载审稿包', 'act.copy.export', '', 'ghost')}</div>
      </div>
      <datalist id="shop_domains"></datalist>
      <div class="ed-push"><label for="cp_locale">写成什么语言（仅联合国六种官方语言）</label><select id="cp_locale">${languageOptions(d.locale)}</select></div>
      ${kind === 'collection'
        ? '<div class="ed-push">' + input('cp_shop', '店铺域名（更新已有集合用）', 'your-store.myshopify.com').replace('<input ', '<input list="shop_domains" ') + input('cp_collection_handle', '已有集合 handle', '例如 tea-bowls；不会新建集合') + button('更新已有集合', 'act.copy.push', '', 'ghost') + '<span id="cp_push_msg" role="status" class="ed-sub"></span></div><p class="ed-sub" id="cp_push_note">只更新 Shopify 中已存在集合的描述与搜索信息，不会新建集合，也不会把未发布内容直接上线。</p>'
        : '<div class="ed-push">' + input('cp_shop', '店铺域名（推送 Shopify 草稿用）', 'your-store.myshopify.com').replace('<input ', '<input list="shop_domains" ') + button('推送到 Shopify 草稿', 'act.copy.push', '', 'ghost') + '<span id="cp_push_msg" role="status" class="ed-sub"></span></div>'}
      ${kind === 'product' ? '<div id="cp_photos"></div>' : ''}
      <div id="cp_ai_image"></div>
      <div class="ed-layout"><div>
        <section class="ed-block"><div class="ed-line"><span class="ed-index">01</span><h2>整理资料</h2></div>
          <p class="ed-sub">${esc(d.origin || '可以用中文填写。只写能确认的事实，缺少的部分留空。')}</p>
          <div class="ed-grid">${spec.map(([key, ...opts]) => input('cp_' + key, ...opts)).join('')}</div>
          ${kind === 'article' ? '<div class="ed-grid"><div class="ed-field"><label for="cp_page_type">文章类型（AI 搜索写作结构）</label><select id="cp_page_type"><option value="">默认：操作指南</option><option value="guide">操作指南 guide</option><option value="comparison">对比/怎么选 comparison</option><option value="use_case">使用场景 use_case</option><option value="definition">概念/是什么 definition</option><option value="faq">问答/疑虑 faq</option></select></div>' + input('cp_target_prompt', '目标 AI 提问（只作写作目标，不作事实来源）', '例如：What should I check before choosing a daily tea bowl?', 2) + '</div>' : ''}
          <div class="ed-run"><div class="ed-line">
            ${button('补齐空白项', 'act.copy.fill', '', 'teal') + button('停止后续生成', 'act.copy.stop')}
            <span id="cp_calls"></span></div>
            <p id="cp_status" role="status"></p>
            <p>使用门户已配置的模型，按用量计费。分类匹配免费。切换页面会停止后续生成。</p>
          </div>
        </section>
        <section class="ed-block"><div class="ed-line"><span class="ed-index">02</span><h2>编辑草稿</h2></div>
          <p class="ed-sub">切换页面保留本次编辑。重要内容请下载审稿包，并核对保存状态。</p>
          ${kind === 'article' ? '<div class="ed-grid">' + input('cp_blog_handle', '博客栏目短名（可选）', '例如 news；默认 journal 或首个栏目') + input('cp_tags', '文章标签', '例如 Guides, Charging') + '</div>' : ''}
          ${keys(kind).map(output).join('')}
        </section>
      </div><aside>
        <section class="ed-block ed-review"><div class="ed-line"><span class="ed-index">03</span><h2>发布前检查</h2></div>
          <div id="cp_preview"></div><div id="cp_checks"></div>
          <p class="ed-sub">检查内容结构，不代表收录、排名或 AI 引用。发布前请人工核对事实、图片和出处。</p>
        </section>
        ${campaignPanel()}
      </aside></div></div>`;
    loadShopDomains();
    if (kind === 'product' && global.OPCPhoto) {
      global.OPCPhoto.mount(el('cp_photos'), (row, article) => {
        const text = [row.desc, ...row.bullets].join('\n');
        const source = { title: article ? row.facts.article : row.title, desc: text, material: row.material,
          craft: row.craft, measurements: row.size, use: row.use, alt_hint: row.shopifyImages[0].alt };
        const output = article ? {} : { title: row.title, excerpt: row.desc, content: row.desc + '\n\n## Details\n' + row.bullets.join('\n'),
          meta_title: row.title, meta_description: row.desc, category: row.facts.category, alt_text: source.alt_hint };
        replaceDraft(article ? 'article' : 'product', { ...emptyDraft(), origin: '图片识别稿 · 仅供编辑，非来源证明', source, output });
      }, bridge.download);
    }
    if (global.OPCImageAI) {
      global.OPCImageAI.mount(el('cp_ai_image'), {
        contextFn: () => {
          const cur = drafts[kind];
          const out = (cur && cur.output) || {};
          const src = (cur && cur.source) || {};
          return { title: out.title || out.meta_title || src.title || '', desc: out.desc || out.excerpt || out.meta_description || src.desc || '' };
        }
      });
    }
    const bind = (id, group, key) => {
      const node = el(id);
      node.value = d[group][key] || '';
      node.addEventListener('input', () => {
        d[group][key] = node.value;
        if (group === 'campaign') { updateCampaign(d); schedulePersist(kind); return; }
        if (group === 'output') d.notes[key] = node.value ? '手动编辑 · 待复核' : '';
        else {
          d.revision++;
          if (Object.values(d.output).some(clean)) d.status = '资料有变动，请核对已有内容；补齐不会改写已有文字。';
        }
        update(d);
        schedulePersist(kind);
      });
    };
    spec.forEach(([k]) => bind('cp_' + k, 'source', k));
    keys(kind).forEach(k => bind('cp_out_' + k, 'output', k));
    if (kind === 'article') {
      const ptNode = el('cp_page_type');
      if (ptNode) {
        ptNode.value = d.source.page_type || '';
        ptNode.addEventListener('change', () => { d.source.page_type = ptNode.value; d.revision++; update(d); schedulePersist(kind); });
      }
      bind('cp_target_prompt', 'source', 'target_prompt');
    }
    if (kind === 'article') ['blog_handle', 'tags'].forEach(k => bind('cp_' + k, 'output', k));
    if (kind === 'collection') bind('cp_collection_handle', 'output', 'collection_handle');
    const localeNode = el('cp_locale');
    if (localeNode) {
      localeNode.value = d.locale || 'en';
      localeNode.addEventListener('change', () => {
        d.locale = localeNode.value;
        d.status = '语言已切换；已有草稿请重新生成或人工修改。';
        update(d);
        persist(kind);
      });
    }
    campaignFields.forEach(([k]) => bind('cm_' + k, 'campaign', k));
    updateCampaign(d);
    const shopNode = el('cp_shop');
    if (shopNode) {
      shopNode.value = d.shop || '';
      shopNode.addEventListener('input', () => { d.shop = shopNode.value.trim(); schedulePersist(kind); });
    }
    if (needsLoad) { needsLoad = false; loadDrafts(); }
  }

  function httpsLink(link) {
    try {
      const url = new URL(clean(link));
      return url.protocol === 'https:' && !url.username && !url.password ? url : null;
    } catch (_) { return null; }
  }
  function scoreOf(d) {
    return global.OPCContentScore.scoreContent({ ...d.output, question: d.source.question, reference: d.source.reference });
  }
  function checks(d) {
    const focus = { question_answer: 'answer', headings: 'content' };
    return scoreOf(d).checks.map(c => [c.area, c.ok, c.label, c.label, focus[c.id] || c.id]);
  }
  function queue(d) {
    return keys(kind).filter(k => !clean(d.output[k]) && (k !== 'answer' || clean(d.source.question)) &&
      (k !== 'alt_text' || clean(d.source.alt_hint))).sort((a, b) => Number(b === 'category') - Number(a === 'category'));
  }
  function update(d) {
    if (!el('cp_workspace') || d !== drafts[kind]) return;
    const o = d.output;
    const review = checks(d);
    const count = review.filter(r => r[1]).length;
    const page = httpsLink(d.campaign.page);
    el('cp_preview').innerHTML = `<div class="ed-result"><small>搜索结果示意 · ${esc(page ? page.hostname : modes[kind])}</small>
      <strong lang="${esc(d.locale || 'en')}">${esc(clean(o.meta_title) || clean(o.title) || '搜索标题')}</strong>
      <p lang="${esc(d.locale || 'en')}">${esc(clean(o.meta_description) || clean(o.excerpt) || '写好描述后，在这里检查买家会看到的第一句话。')}</p></div>`;
    el('cp_checks').innerHTML = `<div class="ed-line"><b>结构评分 ${scoreOf(d).score} 分 · 已满足 ${count} / ${review.length} 项</b>
      <progress value="${count}" max="${review.length}" aria-label="已满足的结构检查"></progress></div>
      <p class="ed-sub">${httpsLink(d.source.related) ? '已关联下一步页面' : '建议补充相关商品或指南网址'} · ${clean(d.source.alt_hint) ? '请核对图片说明' : '请提供真实图片线索'}（不计入结构分）</p>` +
      review.map(([area, ok, done, action, key]) => `<button type="button" class="ed-check ${ok ? 'is-done' : ''}" data-act="act.copy.focus" data-arg="${key}">
        <b>${ok ? '✓' : '○'} ${area}</b><span>${ok ? done : action}</span></button>`).join('');
    for (const k of keys(kind)) {
      el('cp_size_' + k).textContent = Array.from(clean(o[k])).length + ' 字符';
      el('cp_warn_' + k).textContent = d.notes[k] || '';
    }
    el('cp_calls').textContent = '最多使用模型 ' + queue(d).filter(k => k !== 'category').length + ' 次';
    el('cp_status').textContent = d.status + (d.saveFailed ? ' · 草稿未保存，请检查网络或下载审稿包。' : '');
    const panel = el('cp_workspace');
    panel.querySelectorAll('[data-act="act.copy.gen"], [data-act="act.copy.polish"], [data-act="act.copy.fill"]').forEach(b => { b.disabled = !!task; });
    panel.querySelector('[data-act="act.copy.stop"]').hidden = !task || !task.batch;
  }

  async function generate(list, mode, batch) {
    const d = drafts[kind], root = el('cp_workspace');
    if (task || !root) return;
    if (!list.length) { d.status = '没有可补齐的空白项。问答和图片说明需要相应线索。'; update(d); return; }
    const { reference, related, ...source } = d.source;
    if (batch && !['title', 'desc', 'material', 'craft', 'measurements', 'use'].some(k => clean(source[k]))) {
      d.status = '请先填写主题或已知事实。'; update(d); return;
    }
    const job = { batch, stop: false };
    const revision = d.revision;
    const active = () => job === task && root === el('cp_workspace') && d === drafts[kind] && revision === d.revision;
    task = job;
    let filled = 0, errors = 0, processed = 0;
    try {
      for (const field of list) {
        if (!active() || job.stop) break;
        const before = d.output[field] || '';
        if (batch && clean(before)) continue;
        if (mode === 'polish' && !clean(before)) { d.notes[field] = '先写入或生成一版，再润色。'; break; }
        if (mode === 'write' && clean(before) && !global.confirm('重新生成会替换这一项，继续吗？')) break;
        d.status = '正在处理 ' + (++processed) + ' / ' + list.length + ' · ' + fields[field][0];
        d.notes[field] = '处理中…';
        update(d);
        try {
          const result = await OPC.apiPost('/api/copy/generate', { type: kind, field, mode, locale: d.locale || 'en',
            pageType: kind === 'article' ? (d.source.page_type || 'guide') : undefined,
            targetPrompt: kind === 'article' ? (d.source.target_prompt || '') : undefined,
            source: { ...source, existing: mode === 'polish' ? before : '' } });
          if (!result || result.ok === false) throw result || new Error('没有收到结果');
          if (!active() || (d.output[field] || '') !== before) {
            d.notes[field] = '资料或文字已变动，未覆盖原稿。';
            continue;
          }
          if (clean(result.text)) {
            el('cp_out_' + field).value = d.output[field] = result.text;
            filled++;
          }
          const label = field === 'category' ? '分类匹配' : '模型草稿 · 待复核';
          const cost = result.costCny == null ? '' : '¥' + result.costCny;
          const alternatives = (result.candidates || []).filter(x => x !== result.text);
          d.notes[field] = [label, result.model, cost, ...(result.warnings || []),
            alternatives.length ? '其他候选：' + alternatives.join(' / ') : ''].filter(Boolean).join(' · ');
        } catch (e) {
          errors++;
          d.notes[field] = '未生成：' + (e.msg || e.message || '请稍后重试');
          if (['KEY_REQUIRED', 'MODEL_FAILED', 'FORBIDDEN', 'NETWORK', 'LANGUAGE_UNSUPPORTED'].includes(e.code) || [401, 403, 429].includes(e.status)) break;
        }
      }
    } finally {
      if (task === job) {
        const stopped = job.stop || !active();
        task = null;
        d.status = (stopped || processed < list.length ? '已停止。' : '') +
          '已填入 ' + filled + ' 项' + (errors ? '，' + errors + ' 项未生成，请查看各项提示。' : '。');
        update(drafts[kind]);
        persist(kind);
      }
    }
  }

  const campaignFields = [
    ['page', '落地页', 'https://…', 0, 'url'], ['source', '来源', 'newsletter'],
    ['medium', '渠道', 'email'], ['campaign', '活动名', 'winter-guide'],
    ['visits', '访问次数', '会话数', 0, 'number'], ['orders', '成交订单', '订单数', 0, 'number'],
    ['net', '净销售额', '已扣折扣及退款', 0, 'number'], ['costs', '变动成本', '含货款、履约和手续费', 0, 'number'],
    ['spend', '广告花费', '不投放请填 0', 0, 'number']
  ];
  function campaignPanel() {
    const form = rows => rows.map(([k, ...opts]) => input('cm_' + k, ...opts)).join('');
    return `<section class="ed-block"><div class="ed-line"><span class="ed-index">04</span><h2>推广与复盘</h2></div>
      <p class="ed-sub">生成站外推广链接。店内链接使用原网址，以免影响来源统计。</p>
      <div class="ed-grid">${form(campaignFields.slice(0, 4))}</div>
      <div class="ed-share"><output id="cm_link"></output>${button('复制链接', 'act.copy.clip', 'link')}</div>
      <h3>这次投放赚了吗？</h3>
      <p class="ed-sub">手填同一活动、周期和币种的数据。未填项不按零计算。</p>
      <div class="ed-grid">${form(campaignFields.slice(4))}</div>
      <div id="cm_results" class="ed-results"></div>
      <p class="ed-sub">贡献额 = 净销售额 − 变动成本 − 广告花费，未扣固定成本与税费。广告回报按净销售额计算。</p>
    </section>`;
  }
  function campaignUrl(page, source, medium, campaign) {
    const url = httpsLink(page);
    if (!url || ![source, medium, campaign].every(clean)) return '';
    for (const [key, value] of Object.entries({ source, medium, campaign })) url.searchParams.set('utm_' + key, clean(value));
    return url.href;
  }
  function performance(input) {
    function value(key, integer) {
      const n = Number(input[key]);
      return input[key] != null && String(input[key]).trim() && Number.isFinite(n) &&
        (n >= 0 || key === 'net') && (!integer || Number.isSafeInteger(n)) ? n : null;
    }
    const visits = value('visits', true), orders = value('orders', true);
    const net = value('net'), costs = value('costs'), spend = value('spend');
    return {
      conversion: visits > 0 && orders != null ? orders * 100 / visits : null,
      roas: spend > 0 && net != null ? net / spend : null,
      cpa: orders > 0 && spend != null ? spend / orders : null,
      contribution: net != null && costs != null && spend != null ? Math.round((net - costs - spend) * 100) / 100 : null
    };
  }
  function share(d) {
    const c = d.campaign;
    return campaignUrl(c.page, c.source, c.medium, c.campaign);
  }
  function updateCampaign(d) {
    const p = performance(d.campaign);
    el('cm_link').textContent = share(d) || '填写完整的落地页网址、来源、渠道与活动名';
    el('cm_results').innerHTML = [['订单 / 访问', p.conversion, '%'], ['广告回报', p.roas, '×'],
      ['每单广告费', p.cpa, ''], ['贡献额', p.contribution, '']].map(([label, n, unit]) =>
      `<div>${label}<strong class="${n < 0 ? 'ed-loss' : ''}">${n == null ? '—' : n.toFixed(2) + unit}</strong></div>`).join('');
    update(d);
  }

  function packet(d) {
    const o = d.output;
    const lines = clean(o.content).split(/\n+/).map(clean).filter(Boolean);
    const body = lines.map(line => /^##\s+/.test(line) ? '<h2>' + esc(line.replace(/^##\s+/, '')) + '</h2>' : '<p>' + esc(line) + '</p>');
    if (clean(d.source.question) && clean(o.answer)) body.push('<h2>' + esc(d.source.question) + '</h2><p>' + esc(o.answer) + '</p>');
    for (const [key, label] of [['reference', 'Source'], ['related', 'Further reading']]) {
      const url = httpsLink(d.source[key]);
      if (url) body.push('<p><a href="' + esc(url.href) + '">' + label + ' · ' + esc(url.hostname) + '</a></p>');
    }
    return { type: kind, status: 'needs_review', origin: d.origin, source: d.source, fields: o, bodyHtml: body.join('\n'),
      notes: d.notes, review: checks(d).map(([area, ok, done, action]) => ({ area, ok, note: ok ? done : action })),
      campaign: { input: d.campaign, link: share(d), metrics: performance(d.campaign) } };
  }

  function viewBlog(host) {
    ensureUser();
    host.innerHTML = `<div class="ed" id="blog_workspace">
      ${heading('博客', '检查店铺文章的摘要、配图和阅读路径。编辑的是副本，原文保持不变。', button('写博客文章', 'act.copy.type', 'article', 'teal'))}
      <section class="ed-block"><div class="ed-shop">
      ${input('blog_shop', 'Shopify 店铺域名', 'your-store.myshopify.com').replace('<input ', '<input list="shop_domains" ')}
      <div class="ed-actions">${button('读取文章', 'act.blog.load', '', 'teal') + button('刷新', 'act.blog.refresh', '', 'ghost')}</div></div>
      <p id="blog_msg" class="ed-sub" role="status">使用门户已连接的店铺，只读。刷新会从第一页重新读取。</p>
      <div id="blog_kpis"></div><div id="blog_tbl"></div><div id="blog_next"></div></section></div>`;
    loadShopDomains();
    el('blog_shop').value = blog.shop;
    el('blog_shop').addEventListener('input', () => {
      if (clean(el('blog_shop').value) === blog.shop) return;
      blog = blankBlog();
      el('blog_msg').textContent = '请确认域名后读取文章。';
      drawBlog();
    });
    drawBlog();
  }
  function drawBlog() {
    if (!el('blog_workspace')) return;
    const rows = blog.rows;
    const labels = { all: '已读', live: '已发布', hidden: '隐藏', scheduled: '定时', gaps: '有待检查' };
    const filters = { all: () => true, live: r => r.isPublished, hidden: r => !r.isPublished && !r.scheduled,
      scheduled: r => r.scheduled, gaps: r => r.issues.length > 0 };
    for (const k of Object.keys(labels)) labels[k] += ' ' + rows.filter(filters[k]).length;
    el('blog_kpis').innerHTML = blog.loaded ? `<div class="ed-bar"><div class="ed-tabs">${tabs(labels, blog.filter, 'act.blog.filter')}</div>
      <span>${blog.next ? '还有文章未加载，统计仅含已读部分' : '已读到最后一页'}</span></div>` : '';
    el('blog_next').innerHTML = blog.next ? button('加载更多文章', 'act.blog.more', '', 'ghost') : '';
    if (!blog.loaded) { el('blog_tbl').innerHTML = ''; return; }
    global.OPCTable.mountTable(el('blog_tbl'), {
      id: 'blog', keepOrder: true, rows: rows.filter(filters[blog.filter]),
      search: ['title', 'handle', 'blogTitle', 'blogHandle'], searchPlaceholder: '搜索已读文章、栏目或网址…',
      emptyText: rows.length ? '这一组没有文章' : '还没有文章，可以先写一篇草稿。',
      columns: [
        { key: 'title', label: '标题 / 栏目', render: r => `<b>${esc(r.title)}</b><div class="ed-sub">${esc(r.blogTitle)} / ${esc(r.handle)}</div>` },
        { key: 'isPublished', label: '状态', render: r => `<span class="pill ${r.isPublished ? 'ok' : 'warn'}">${r.isPublished ? '已发布' : r.scheduled ? '定时' : '隐藏'}</span>` },
        { key: 'issues', label: '内容建议', sortable: false, render: r => `<div class="ed-gaps">${esc(r.issues.join(' · ') || '未发现结构缺项')}</div>` },
        { key: 'updatedAt', label: '最近修改', render: r => r.updatedAt ? esc(OPC.fmtDateTime(r.updatedAt)) : '—' },
        { key: 'publishedAt', label: '发布时间', render: r => r.publishedAt ? esc(OPC.fmtDateTime(r.publishedAt)) : '—' },
        { key: '_act', label: '操作', sortable: false, render: r => button('优化副本', 'act.blog.edit', r.id, 'teal sm') +
          ` <a class="btn ghost sm" href="${esc(r.adminUrl)}" target="_blank" rel="noopener">后台列表</a>` +
          (r.publicUrl ? ` <a class="btn ghost sm" href="${esc(r.publicUrl)}" target="_blank" rel="noopener">看页面</a>` : '') }
      ]
    }, drawBlog);
  }
  async function loadBlog(more, fresh) {
    const shop = clean(el('blog_shop').value);
    const root = el('blog_workspace');
    if (!shop) { el('blog_msg').textContent = '请先填写 Shopify 店铺域名。'; return; }
    if (shop !== blog.shop) { blog = blankBlog(); blog.shop = shop; drawBlog(); }
    const current = blog, request = ++blog.request;
    const active = () => current === blog && request === blog.request;
    const after = more && blog.next;
    const msg = el('blog_msg');
    msg.textContent = '正在读取文章…';
    try {
      const result = await OPC.apiGet('/api/shopify/blog/articles?shop=' + encodeURIComponent(shop) +
        (after ? '&after=' + encodeURIComponent(after) : '') + (fresh ? '&fresh=1' : ''));
      if (!active()) return;
      if (!result || !result.ok) throw result || new Error('未收到文章列表');
      const byId = new Map((after ? blog.rows : []).map(r => [r.id, r]));
      result.articles.forEach(r => byId.set(r.id, r));
      blog.rows = Array.from(byId.values()).sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
      blog.next = result.nextCursor;
      blog.loaded = true;
      if (!after) blog.filter = 'all';
      msg.textContent = (result.cached ? '已使用最近读取的结果。' : '已读取店铺文章。') + '内容建议仅检查结构，不能代替事实核对。';
      drawBlog();
    } catch (e) {
      if (active() && root === el('blog_workspace')) msg.textContent = '读取失败：' + (e.msg || e.message || '请重试') + (blog.loaded ? '，下方仍是上次读取的数据。' : '');
    }
  }

  function persist(type) {
    const d = drafts[type];
    if (!d || !bridge || typeof bridge.saveDrafts !== 'function') return;
    dirty.add(d);
    const snapshot = JSON.parse(JSON.stringify({ source: d.source, output: d.output, notes: d.notes, campaign: d.campaign,
      shop: d.shop, locale: d.locale || 'en', revision: d.revision, status: d.status, origin: d.origin }));
    const save = (pendingSaves.get(d) || Promise.resolve()).then(async () => {
      if (drafts[type] !== d) return;
      try {
        const res = await bridge.saveDrafts(type, snapshot);
        if (!res?.ok) throw Error();
        if (drafts[type] === d && d.saveFailed && pendingSaves.get(d) === save) {
          d.saveFailed = false;
          if (kind === type && el('cp_status')) el('cp_status').textContent = d.status;
        }
      } catch {
        if (drafts[type] !== d) return;
        d.saveFailed = true;
        if (kind === type && el('cp_status')) el('cp_status').textContent = '草稿未保存，请检查网络或下载审稿包。';
      }
    });
    pendingSaves.set(d, save);
  }
  function schedulePersist(type) {
    dirty.add(drafts[type]);
    if (!bridge || typeof bridge.saveDrafts !== 'function') return;
    clearTimeout(persistTimers[type]);
    persistTimers[type] = setTimeout(() => persist(type), 500);
  }
  async function loadDrafts() {
    if (!bridge || typeof bridge.loadDrafts !== 'function') return;
    const initial = drafts;
    try {
      const res = await bridge.loadDrafts();
      if (drafts !== initial || !res?.ok || !res.drafts) return;
      let redraw = false;
      for (const t of Object.keys(modes)) {
        const saved = res.drafts[t];
        if (!saved || typeof saved !== 'object' || dirty.has(drafts[t]) || (t === kind && task)) continue;
        drafts[t] = Object.assign(emptyDraft(), saved);
        if (kind === t) redraw = true;
      }
      if (redraw && el('cp_workspace')) viewCopy(editor);
    } catch (_) {
      if (drafts === initial && el('cp_status')) el('cp_status').textContent = '历史草稿读取失败，请先刷新核对。';
    }
  }

  function replaceDraft(type, next) {
    const prev = drafts[type];
    if (task) { OPC.toastWarn('请等待这一项处理完成'); return; }
    if ([prev.source, prev.output, prev.campaign].some(group => Object.values(group).some(clean)) &&
        !global.confirm('将替换当前' + modes[type] + '草稿和推广数据。尚未下载的修改会丢失，继续吗？')) return;
    drafts[type] = next;
    kind = type;
    persist(type);
    bridge.navigate('copy');
  }
  function install(actions) {
    bridge = actions;
    OPC.on('act.copy.type', type => {
      if (!Object.hasOwn(modes, type)) return;
      if (task) task.stop = true;
      kind = type;
      if (el('cp_workspace')) viewCopy(editor);
      else bridge.navigate('copy');
    });
    OPC.on('act.copy.clear', () => replaceDraft(kind, emptyDraft()));
    OPC.on('act.copy.listing', id => {
      ensureUser();
      const row = bridge.listing(id);
      if (!row) return OPC.toastWarn('请刷新商品清单后再试');
      replaceDraft('product', { ...emptyDraft(), origin: '商品副本 · ' + row.title + ' · 仅用于编辑，不改变上架状态',
        source: { title: row.title, desc: row.desc || row.description || '', material: row.material || '',
          craft: row.craft || '', measurements: row.size || '', use: row.use || '' },
        output: { title: row.title, content: row.desc || row.description || '' } });
    });
    OPC.on('act.copy.focus', key => {
      const node = el((fields[key] ? 'cp_out_' : 'cp_') + key);
      if (node) node.focus();
    });
    OPC.on('act.copy.gen', k => generate([k], 'write', false));
    OPC.on('act.copy.polish', k => generate([k], 'polish', false));
    OPC.on('act.copy.push', async () => {
      const d = drafts[kind];
      const msg = el('cp_push_msg');
      if (!d || pushing.has(d)) return;
      const type = kind;
      const shop = clean(d.shop || (el('cp_shop') && el('cp_shop').value));
      const o = d.output;
      if (!shop) { if (msg) msg.textContent = '请先填写店铺域名。'; return; }
      if (!clean(o.title)) { if (msg) msg.textContent = '请先写或生成标题。'; return; }
      if (!clean(o.content)) { if (msg) msg.textContent = '请先写或生成正文。'; return; }
      if (type === 'collection' && !clean(o.collection_handle)) { if (msg) msg.textContent = '请填写已有集合的 handle；平台不会自动新建集合。'; return; }
      const ask = type === 'collection'
        ? '将更新 Shopify 已有集合「' + clean(o.collection_handle) + '」的描述与搜索信息（不会新建集合）。继续吗？'
        : '将在 Shopify 新建一条草稿（不会发布）。继续吗？';
      if (global.confirm && !global.confirm(ask)) return;
      pushing.add(d);
      if (msg) msg.textContent = '正在推送…';
      try {
        const res = await OPC.apiPost('/api/copy/push-draft', { type: kind, shop, fields: {
          title: o.title || '', content: o.content || '', excerpt: o.excerpt || '',
          question: d.source.question || '', answer: o.answer || '',
          reference: d.source.reference || '', related: d.source.related || '',
          meta_title: o.meta_title || '', meta_description: o.meta_description || '', locale: d.locale || 'en',
          ...(kind === 'article' ? { blog_handle: o.blog_handle || '', tags: o.tags || '' } : {}),
          ...(kind === 'collection' ? { collection_handle: o.collection_handle || '' } : {}) } });
        if (!res || res.ok === false) throw res || new Error('没有收到结果');
        if (drafts[type] !== d) return;
        if (msg) msg.innerHTML = (kind === 'collection' ? '已更新已有集合：' : '已建草稿（未发布）：') + esc(res.id || '') + (res.handle ? ' · ' + esc(res.handle) : '') +
          (res.adminUrl ? ' <a href="' + esc(res.adminUrl) + '" target="_blank" rel="noopener">在 Shopify 后台查看 →</a>' : '') +
          (res.warnings && res.warnings.length ? ' · ' + esc(res.warnings.join('；')) : '');
        d.status = (kind === 'collection' ? '已更新已有集合' : '已推送为 Shopify 草稿') + (res.id ? ' ' + res.id : '') + (kind === 'collection' ? '（未新建）' : '（未发布）') + (res.warnings?.length ? ' · ' + res.warnings.join('；') : '');
        if (kind === type && el('cp_workspace')) update(d);
        persist(type);
      } catch (e) {
        if (msg) msg.textContent = '推送失败：' + (e.msg || e.message || '请稍后重试');
      } finally { pushing.delete(d); }
    });
    OPC.on('act.copy.fill', () => generate(queue(drafts[kind]), 'write', true));
    OPC.on('act.copy.stop', () => {
      if (task) task.stop = true;
      el('cp_status').textContent = '这一项完成后停止。';
    });
    OPC.on('act.copy.clip', async k => {
      const d = drafts[kind];
      const value = k === 'link' ? share(d) : d.output[k];
      if (!clean(value)) return OPC.toastWarn('没有可复制的内容');
      try { await navigator.clipboard.writeText(value); OPC.toastOk('已复制'); }
      catch (_) { global.prompt('请手动复制：', value); }
    });
    OPC.on('act.copy.export', () => {
      const d = drafts[kind];
      if (task) return OPC.toastWarn('请等待这一项处理完成');
      if (![d.source, d.output, d.campaign].some(group => Object.values(group).some(clean))) return OPC.toastWarn('请先填写资料');
      bridge.download('shopify-' + kind + '-review-' + Date.now() + '.json', JSON.stringify(packet(d), null, 2));
    });
    OPC.on('act.blog.load', () => loadBlog(false, false));
    OPC.on('act.blog.refresh', () => loadBlog(false, true));
    OPC.on('act.blog.more', () => loadBlog(true, false));
    OPC.on('act.blog.filter', k => { blog.filter = k; drawBlog(); });
    OPC.on('act.blog.edit', id => {
      ensureUser();
      const row = blog.rows.find(r => r.id === id);
      if (!row) return;
      replaceDraft('article', { ...emptyDraft(), origin: blog.shop + ' · ' + row.title +
        ' · 纯文字副本，不含原文格式和图片。' + (row.truncated ? '仅截取部分内容，请对照原文补全。' : ''),
        source: { title: row.title, desc: row.body }, output: { title: row.title, content: row.body, excerpt: row.summary, alt_text: row.alt },
        campaign: { page: row.publicUrl } });
    });
  }
  function netText(row) {
    const entries = Object.entries(row.netByCurrency || {}).filter(([, n]) => Number.isFinite(n));
    return entries.map(([currency, n]) => currency + ' ' + n.toFixed(2)).join(' / ') || '—';
  }

  // Rank by the action a merchant can take. No cross-currency totals or estimated uplift.
  function opportunities(rows) {
    const tasks = [];
    for (const row of rows) {
      if (row.status === 'archived') continue;
      const refunds = Object.values(row.refundedByCurrency || {}).some(n => n > 0);
      const gaps = [];
      if (clean(row.title).length < 10 || clean(row.title).length > 60) gaps.push('标题长度');
      if (clean(row.desc).length < 50 || clean(row.desc).length > 160) gaps.push('描述长度');
      if (refunds) {
        tasks.push({ row, rank: 0, reason: '有退款记录。先核对退款原因与商品承诺是否一致。' });
      } else if (gaps.length) {
        tasks.push({ row, rank: row.salesQty > 0 ? 1 : 2, reason: '检查' + gaps.join('与') + '，对照刊登要求补充或精简。' });
      }
    }
    return tasks.sort((a, b) => a.rank - b.rank || (b.row.salesQty || 0) - (a.row.salesQty || 0)).slice(0, 3);
  }

  function reviewQueue(rows) {
    const tasks = opportunities(rows);
    if (!tasks.length) return '';
    return `<section class="ed ed-priorities"><div class="ed-block"><h2>优先复核</h2>
      <p class="ed-sub">先看退款，再按销量检查刊登文案。仅统计关联订单，累计件数不含取消；净额已扣退款，各币种分开列示。</p>
      ${tasks.map(({ row, rank, reason }) => `<div class="ed-line">
        <div><b>${esc(row.title)}</b><p>${esc(reason)}</p></div>
        <span>${esc(row.salesQty || 0)} 件 · 净额 ${esc(netText(row))}</span>
        ${rank === 0 ? button('核对订单', 'act.listing.orders', row.id) : button('优化文案', 'act.copy.listing', row.id)}
      </div>`).join('')}</div></section>`;
  }

  global.OPCEditorial = { install, viewCopy, viewBlog, reset, campaignUrl, performance, netText, opportunities, reviewQueue, checks };
})(window);
