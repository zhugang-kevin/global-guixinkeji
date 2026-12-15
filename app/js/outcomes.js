/* One store, one currency, two complete 28-day windows. No customer records. */
(function (root) {
  'use strict';
  const amounts = {
    gross: '商品原销售额', discounts: '折扣', returns: '退货金额', shippingIncome: '实收运费',
    cogs: '已售商品成本', fulfillment: '履约与售后成本', fees: '平台与支付费', ads: '广告费',
    overhead: '其他经营支出（含工具费）', hourly: '综合时薪', tools: '自动化增量费用', avoided: '实际少支付的人工费'
  };
  const counts = { sessions: '总会话', purchased: '完成购买的会话', orders: '订单量', joined: '登记候补的会话', inquiries: '询盘量', tasks: '完成的同类任务数' };
  const fields = { ...amounts, ...counts, manual: '手工每件分钟', assisted: '自动化每件人工分钟（含审核）' };
  const indicators = {
    netSales: '净销售额', operatingProfit: '经营利润', purchaseRate: '购买转化率', cashSavings: '实际净节支', grossSales: '商品原销售额（折扣及退货前）',
    hoursReleased: '释放工时', laborValue: '释放工时价值', automationValue: '扣费后工时价值', salesPerOrder: '每单净销售额',
    signupRate: '候补转化率', inquiries: '询盘量'
  };
  const round = v => Math.sign(v) * Math.round(Math.abs(v) * 100 + 1e-8) / 100;
  function parse(v, key) {
    if (v == null || (typeof v === 'string' && !v.trim())) return null;
    const s = String(v).trim();
    const integer = key in counts || key === 'listed';
    if (!['string', 'number'].includes(typeof v) || !(integer ? /^\d+$/ : /^\d+(\.\d{1,2})?$/).test(s) || Number(s) > 1e11) {
      throw Error((fields[key] || '在售商品数') + (integer ? '请填非负整数' : '请填非负数，最多两位小数'));
    }
    return key in amounts ? Math.round(Number(s) * 100) : Number(s);
  }
  function measure(input) {
    const v = {};
    for (const k of Object.keys(fields)) v[k] = parse(input[k], k);
    const ready = (...values) => values.every(n => n !== null);
    const rate = n => {
      if (ready(n, v.sessions) && n > v.sessions) throw Error('完成购买或登记候补的会话不能超过总会话');
      return n !== null && v.sessions ? round(n / v.sessions * 100) : null;
    };
    const net = ready(v.gross, v.discounts, v.returns) ? v.gross - v.discounts - v.returns : null;
    const costs = [v.cogs, v.fulfillment, v.fees, v.ads, v.overhead];
    const profit = ready(net, v.shippingIncome, ...costs) ? (net + v.shippingIncome - costs.reduce((a, b) => a + b, 0)) / 100 : null;
    const hours = ready(v.manual, v.assisted, v.tasks) ? (v.manual - v.assisted) * v.tasks / 60 : null;
    const labor = ready(hours, v.hourly) ? round(hours * v.hourly / 100) : null;
    if (labor !== null && Math.abs(labor) > 1e13) throw Error('工时或时薪超出可核算范围');
    return {
      grossSales: v.gross === null ? null : v.gross / 100, netSales: net === null ? null : net / 100, operatingProfit: profit,
      purchaseRate: rate(v.purchased), signupRate: rate(v.joined), inquiries: v.inquiries,
      salesPerOrder: net !== null && v.orders ? round(net / 100 / v.orders) : null,
      hoursReleased: hours === null ? null : round(hours), laborValue: labor,
      automationValue: ready(labor, v.tools) ? round(labor - v.tools / 100) : null,
      cashSavings: ready(v.avoided, v.tools) ? (v.avoided - v.tools) / 100 : null
    };
  }
  function dates(end) {
    const ms = Date.parse(end + 'T00:00:00Z');
    const day = n => new Date(ms - n * 86400000).toISOString().slice(0, 10);
    if (!Number.isFinite(ms) || day(0) !== end) throw Error('请选店铺当地的完整截止日');
    return { previous: [day(55), day(28)], current: [day(27), day(0)] };
  }
  function compare({ shop, currency, end, previous, current }) {
    if (typeof shop !== 'string' || !shop.trim() || typeof currency !== 'string' || !/^[A-Z]{3}$/.test(currency)) throw Error('请先填写店铺和三位币种代码');
    const periods = dates(end);
    const report = { shop, currency, periods, change: {} };
    for (const [key, v] of Object.entries({ previous, current })) {
      if (!v || typeof v !== 'object' || Array.isArray(v) || (v.shop != null && v.shop !== shop) || (v.currency != null && v.currency !== currency)) throw Error('只能比较同一店铺、同一币种的两期数据');
      if ((v.start != null && v.start !== periods[key][0]) || (v.end != null && v.end !== periods[key][1])) throw Error('汇总日期与两个完整周期不一致');
      report[key] = measure(v);
    }
    for (const k of Object.keys(indicators)) {
      const a = report.previous[k], b = report.current[k];
      report.change[k] = a === null || b === null ? null : round(b - a);
    }
    return report;
  }
  function recordTime(state, action, nowMs, mode) {
    if (!Number.isFinite(nowMs) || nowMs < 0) throw Error('时间无效');
    if (action === 'start' && (!state || state.done) && ['assisted', 'manual'].includes(mode)) {
      return { mode, elapsed: 0, at: nowMs, running: true };
    }
    if (!state || state.done || nowMs < state.at) throw Error('本次计时已结束或时间无效');
    const elapsed = state.elapsed + (state.running ? nowMs - state.at : 0);
    const next = { mode: state.mode, at: nowMs, elapsed, running: false };
    if (action === 'finish') return { ...next, done: true, minutes: round(elapsed / 60000) };
    if (state.running && action === 'pause') return next;
    if (!state.running && action === 'resume') return { ...next, running: true };
    throw Error('请检查当前计时状态');
  }

  let state;
  function reset() { state = null; }
  function mount(host, download) {
    if (!host) return;
    const user = root.OPC.session.user() || {};
    const owner = JSON.stringify([user.username, user.dataOwner, user.owner, user.tenantId]);
    const today = new Date();
    const yesterday = new Date(Date.UTC(today.getFullYear(), today.getMonth(), today.getDate() - 1)).toISOString().slice(0, 10);
    if (!state || state.owner !== owner) state = {
      owner, shop: '', currency: 'USD', end: yesterday, listed: '', previous: { ads: '0' }, current: { ads: '0' }
    };
    const draft = state;
    const node = id => root.document.getElementById('oc_' + id);
    const field = (id, title, type = 'text') => `<label class="ed-field">${title}<input id="oc_${id}" type="${type}" autocomplete="off"></label>`;
    const period = key => `<section><h3 id="oc_${key}"></h3><div class="ed-grid">${Object.keys(fields).map(k => field(key + '_' + k, fields[k])).join('')}</div></section>`;
    host.innerHTML = `<section class="ed"><div class="ed-head"><div><small>OUTCOMES / 28 DAYS</small>
      <h1>经营结果</h1><p>同店同币种 · 对比两个完整 28 天。未提供的数据不推算。</p></div>
      <button class="btn ghost" id="oc_export">导出汇总</button></div>
      <div class="ed-block"><div class="ed-grid">${field('shop', '店铺标识')}${field('currency', '币种')}${field('end', '本期截止日 · 按店铺当地时间核对', 'date')}${field('listed', '在售商品数')}</div>
      <div id="oc_results" class="ed-results"></div><div class="ed-run" id="oc_action" role="status"></div>
      <details class="oc-detail"><summary>导入两期汇总或补充成本</summary>
      <p class="ed-sub">仅在本页使用汇总，不需要买家资料。可按已导出的格式导入。空白表示未知，未投放广告默认填 0。销售额不含税费和运费，退货只扣一次。工具费计入经营支出一次，节省的工时不计入利润。</p>
      <input id="oc_import" type="file" accept="application/json,.json" aria-label="导入经营汇总">
      <div class="ed-run"><div class="ed-actions"><button class="btn ghost" id="oc_manual">计时 · 手工</button><button class="btn ghost" id="oc_assisted">计时 · 自动化人工部分</button>
      <button class="btn ghost" id="oc_pause">暂停</button><button class="btn teal" id="oc_finish">结束并填入本期</button></div><p id="oc_timer"></p></div>
      <div class="ed-grid oc-periods">${period('current')}${period('previous')}</div></details></div></section>`;
    function draw() {
      const out = node('results'), action = node('action');
      node('export').disabled = true;
      try {
        const windows = dates(draft.end);
        for (const key of ['current', 'previous']) node(key).textContent = (key === 'current' ? '本期 ' : '上期 ') + windows[key].join(' — ');
        const listed = parse(draft.listed, 'listed');
        const report = compare(draft);
        const m = report.current;
        out.innerHTML = Object.entries(indicators).map(([k, label]) => {
          const rate = k.endsWith('Rate'), v = m[k], change = report.change[k];
          const unit = rate ? '%' : k === 'hoursReleased' ? ' 小时' : k === 'inquiries' ? '' : ' ' + draft.currency;
          return `<div>${label}<strong class="${v < 0 ? 'ed-loss' : ''}">${v === null ? '—' : v.toFixed(2) + unit}</strong>${change === null ? '暂无可比数据' : '较上期 ' + (change > 0 ? '+' : '') + change.toFixed(2) + (rate ? ' 个百分点' : unit)}</div>`;
        }).join('');
        action.textContent = listed === 0 ? '尚未开售：先看候补登记和批发询盘，不把空目录当作购买转化失败。'
          : m.operatingProfit < 0 ? '本期亏损：先核对货款、履约和退货成本，再考虑增加流量。'
          : m.automationValue < 0 ? '自动化暂未节省成本：检查重复生成和返工时间。'
          : report.change.purchaseRate < 0 ? '购买转化率下降：按来源检查商品页、运费展示和结账流失。'
          : m.operatingProfit === null || m.purchaseRate === null ? '待接入真实销售、成本和完成购买的会话汇总。未核实的利润与转化率留空。'
          : '持续核对利润与转化率。释放的工时是产能，只有实际少付的人工费才算节支。';
        node('export').disabled = false;
      } catch (e) {
        out.textContent = '尚无可核对的结果';
        action.textContent = e.message;
      }
    }
    function bind(id, obj, k) {
      const input = node(id);
      input.value = obj[k] == null ? '' : String(obj[k]);
      input.addEventListener('input', () => {
        obj[k] = k === 'currency' ? input.value.trim().toUpperCase() : input.value.trim();
        draw();
      });
    }
    for (const key of ['shop', 'currency', 'end', 'listed']) bind(key, draft, key);
    for (const key of ['previous', 'current']) for (const k of Object.keys(fields)) bind(key + '_' + k, draft[key], k);
    node('export').onclick = () => {
      if (state !== draft || node('export').disabled) return;
      const { shop, currency, end, listed, previous, current } = draft;
      const report = compare(draft);
      const dated = (values, range) => ({ ...values, shop, currency, start: range[0], end: range[1] });
      download('outcomes-' + end + '.json', JSON.stringify({ shop, currency, end, listed,
        previous: dated(previous, report.periods.previous), current: dated(current, report.periods.current), results: report }, null, 2), 'application/json');
    };
    node('import').onchange = async e => {
      const file = e.target.files[0];
      if (!file) return;
      try {
        if (file.size > 65536) throw Error();
        const data = JSON.parse(await file.text());
        if (state !== draft) return;
        compare(data);
        parse(data.listed, 'listed');
        const pick = v => Object.fromEntries(Object.keys(fields).map(k => [k, v[k] ?? '']));
        state = { owner, shop: data.shop, currency: data.currency, end: data.end, listed: data.listed ?? '', previous: pick(data.previous), current: pick(data.current) };
        mount(host, download);
      } catch (_) {
        if (state === draft) node('action').textContent = '无法导入。请使用同店同币种的两期汇总，核对日期与数值。';
      }
    };
    function clock(action, mode) {
      if (action) draft.timer = recordTime(draft.timer, action, Date.now(), mode);
      const t = draft.timer, active = t && !t.done;
      node('manual').disabled = node('assisted').disabled = !!active;
      node('pause').disabled = node('finish').disabled = !active;
      node('pause').textContent = active && !t.running ? '继续' : '暂停';
      node('timer').textContent = !t ? '对同一类任务计时，包含准备原图和最终审核，等待模型时暂停。' :
        (t.mode === 'manual' ? '手工：' : '自动化人工：') + (t.done ? t.minutes + ' 分钟' : t.running ? '计时中，可切换到内容工场' : '已暂停');
      if (action === 'finish') {
        draft.current[t.mode] = String(t.minutes);
        node('current_' + t.mode).value = String(t.minutes);
        draw();
      }
    }
    for (const k of ['manual', 'assisted']) node(k).onclick = () => clock('start', k);
    node('pause').onclick = () => clock(draft.timer.running ? 'pause' : 'resume');
    node('finish').onclick = () => clock('finish');
    clock();
    draw();
  }
  const api = { measure, compare, dates, recordTime, mount, reset };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.OPCOutcomes = api;
})(typeof window === 'object' ? window : globalThis);
