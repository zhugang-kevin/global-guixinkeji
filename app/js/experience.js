/* 本地交互样例。没有店铺、模型、保存或发布请求。 */
(function (root) {
  'use strict';
  const OPC = root.OPC;
  const examples = [
    {
      name: '帆布托特包', title: 'Canvas Tote Bag with Two Interior Pockets',
      fact: 'A canvas tote with two inside pockets keeps keys and smaller items separate from the main compartment.',
      question: 'Where can I keep small items?',
      answer: 'There are two inside pockets for keys, cards or a phone. The main compartment stays free for larger items.',
      alt: 'Natural canvas tote shown open with two interior pockets',
      article: 'How to organize your everyday tote without a bag insert', price: '36', cost: '21'
    },
    {
      name: '带盖陶瓷杯', title: 'Blue Ceramic Mug with a Matching Lid',
      fact: 'A blue ceramic mug with a matching removable lid. Lift the lid off before drinking and replace it between sips.',
      question: 'Can I carry it in a bag?',
      answer: 'This mug has a removable cover, not a sealed travel lid. Keep it upright on a desk or table.',
      alt: 'Blue ceramic mug next to its matching lid on a table',
      article: 'Desk mug or travel mug? A guide to choosing the right lid', price: '24', cost: '16'
    },
    {
      name: '手工香薰蜡烛', title: 'Hand-Poured Soy Wax Candle with Cedarwood',
      fact: 'A hand-poured soy wax candle in a clear glass jar, scented with cedarwood and a light note of orange peel.',
      question: 'How long does one candle burn?',
      answer: 'The listed burn time is about 35 hours when the wick is trimmed to 5 mm before each use and the candle is kept away from draughts.',
      alt: 'Clear glass jar candle with a wooden lid beside it on a plain table',
      article: 'How to make a soy candle last longer: trimming, storage and safety', price: '28', cost: '15'
    }
  ];
  const money = value => /^\d{1,9}(\.\d{1,2})?$/.test(value) ? Math.round(Number(value) * 100) : null;

  function open(focus) {
    if (document.getElementById('try_result')) return;
    const modal = OPC.openModal({
      title: '外贸自动化样品体验', wide: true, footer: false,
      body: `<div class="try-top"><div><strong id="try_name"></strong>
        <div>虚构样品 · 本机演练，不调用模型，不写入店铺</div></div>
        <button id="try_next" class="btn ghost" type="button">换一个样品</button></div>
        <div class="try-grid">
          <section>
            <label for="try_title">商品标题 · 修改后自动更新预览</label>
            <input id="try_title" type="text" lang="en" maxlength="120" autocomplete="off">
            <div class="try-pair">
              <label>售价（USD）<input id="try_price" type="text" inputmode="decimal" maxlength="12"></label>
              <label>单件成本（USD）<input id="try_cost" type="text" inputmode="decimal" maxlength="12"></label>
            </div>
            <div class="try-profit">单件贡献 <output id="try_value" aria-live="polite"></output></div>
            <p>售价减去你填的货款、履约和手续费等合计。不含未填的成本，不代表实际利润。</p>
            <div id="try_checks" role="status"></div>
          </section>
          <section id="try_result" class="try-page"></section>
        </div>
        <details class="try-photo">
          <summary>算算自动化能省多少工时</summary>
          <p>用同类商品对比，计入提供原图、复核和返工的时间。工时价值不等于实际少发的工资。</p>
          <div class="try-pair">
            <label>商品件数<input id="try_tasks" type="text" inputmode="numeric"></label>
            <label>时薪（USD）<input id="try_hourly" type="text" inputmode="decimal"></label>
            <label>手工每件分钟<input id="try_manual" type="text" inputmode="decimal"></label>
            <label>自动化后每件人工分钟<input id="try_assisted" type="text" inputmode="decimal"></label>
            <label>本批模型和工具费（USD）<input id="try_tools" type="text" inputmode="decimal"></label>
          </div>
          <output id="try_saving" aria-live="polite"></output>
        </details>
        <details class="try-photo">
          <summary>试试自己的商品原图 · 仅在本机检查和压缩</summary>
          <p>选择一张 JPG、PNG 或 WebP，最多 20 MB。图片不会上传，也不会替换上面的样品文案。</p>
          <input id="try_file" type="file" accept="image/jpeg,image/png,image/webp" aria-label="选择一张商品原图">
          <div id="try_image" role="status"></div>
        </details>
        <div class="try-end"><span>正式流程：提供原图与商品资料，系统生成并检查草稿，由你确认后再发布。</span>
          <button type="button" id="try_done" class="btn primary">完成体验</button>
        </div>`
    });
    const get = key => modal.body.querySelector('#try_' + key);
    const timeFields = ['tasks', 'manual', 'assisted', 'hourly', 'tools'];
    function updateTime() {
      const out = get('saving');
      try {
        const data = Object.fromEntries(timeFields.map(key => [key, get(key).value]));
        const m = root.OPCOutcomes.measure(data);
        out.textContent = m.hoursReleased == null ? '请先填写件数和两种用时。' :
          '释放工时 ' + m.hoursReleased.toFixed(2) + ' 小时 · ' + (m.automationValue == null ?
            '补齐时薪和费用即可估算价值。' : '扣费后工时价值 USD ' + m.automationValue.toFixed(2));
      } catch (e) { out.textContent = e.message; }
    }
    for (const key of timeFields) get(key).addEventListener('input', updateTime);
    updateTime();
    let index = 0;
    function updateMargin() {
      const price = money(get('price').value.trim());
      const cost = money(get('cost').value.trim());
      const valid = price !== null && cost !== null;
      const out = get('value');
      out.classList.toggle('loss', valid && price < cost);
      out.textContent = valid ? 'USD ' + ((price - cost) / 100).toFixed(2) : '请填写非负金额，最多两位小数';
    }
    function updateCopy() {
      const item = examples[index], title = get('title').value.trim();
      const source = { question: item.question, alt_hint: item.alt };
      const output = {
        title, excerpt: item.fact, content: item.fact + '\n\n## ' + item.question + '\n' + item.answer,
        meta_title: title, meta_description: item.fact, alt_text: item.alt, answer: item.answer
      };
      const checks = root.OPCEditorial.checks({ source, output });
      const issues = checks.filter(row => !row[1]);
      get('checks').innerHTML = '<b>自动检查 · ' + (checks.length - issues.length) + ' / ' + checks.length +
        ' 项通过</b><ul>' + issues.map(row => '<li>' + OPC.esc(row[3]) + '</li>').join('') + '</ul>';
      get('result').innerHTML = `<b>搜索预览 · 未发布</b>
        <h3 lang="en">${OPC.esc(title || '待补充标题')}</h3><p lang="en">${OPC.esc(item.fact)}</p>
        <b>买家问答</b><p lang="en"><strong>${OPC.esc(item.question)}</strong><br>${OPC.esc(item.answer)}</p>
        <b>图片说明</b><p lang="en">${OPC.esc(item.alt)}</p>
        <b>博客选题</b><p lang="en">${OPC.esc(item.article)}</p>`;
    }
    function choose(i) {
      index = i;
      const item = examples[i];
      get('name').textContent = item.name;
      for (const key of ['title', 'price', 'cost']) get(key).value = item[key];
      updateMargin();
      updateCopy();
    }
    get('next').addEventListener('click', () => choose((index + 1) % examples.length));
    get('title').addEventListener('input', updateCopy);
    for (const key of ['price','cost']) get(key).addEventListener('input', updateMargin);
    get('done').addEventListener('click', () => modal.close());
    const input = get('file'), image = get('image');
    input.addEventListener('change', async () => {
      const file = input.files[0];
      image.textContent = file ? '正在处理…' : '';
      if (!file) return;
      try {
        const photo = await root.OPCPhoto.prepare(file);
        if (file !== input.files[0] || !modal.back.parentNode) return;
        const img = document.createElement('img');
        img.src = photo.data;
        img.alt = '本机压缩预览';
        image.textContent = '压缩后 ' + photo.label + ' 像素 · JPEG';
        image.appendChild(img);
      } catch (e) {
        if (file === input.files[0]) image.textContent = /[\u4e00-\u9fff]/.test(e.message) ? e.message : '无法读取图片，请换一张清晰的原图。';
      }
    });
    choose(0);
    if (focus === 'margin') {
      const priceEl = get('price');
      if (priceEl) {
        if (priceEl.scrollIntoView) priceEl.scrollIntoView({ block: 'center' });
        if (priceEl.focus) priceEl.focus();
      }
    } else if (focus === 'photo') {
      const fileEl = get('file');
      const det = fileEl && fileEl.closest ? fileEl.closest('details') : null;
      if (det) det.open = true;
      if (fileEl && fileEl.scrollIntoView) fileEl.scrollIntoView({ block: 'center' });
    } else if (focus === 'copy') {
      const titleEl = get('title');
      if (titleEl && titleEl.focus) titleEl.focus();
    }
  }
  root.OPCExperience = { open };
})(window);
