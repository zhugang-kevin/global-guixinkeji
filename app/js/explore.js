/* ============================================================
   explore.js — 免费第一步（不注册、不付费）
   ------------------------------------------------------------
   产品定位：免费准备评估与已开店商家的渠道核查资料清单。
   这里只做四件事：诊断 → 成本试算 → 合规清单 → 找服务商。
   刻意不进入作业台：第一步不需要账号，也不需要付款。
   所有结果都来自后端 /api/explore/*，前端不本地编造结论。
   ============================================================ */
(function (global) {
  'use strict';

  var S = null;

  function base() {
    if (global.OPC && OPC.apiBase) return OPC.apiBase();
    return '';
  }
  var esc = global.OPC.esc;

  function call(method, path, body, token) {
    var headers = {};
    if (body) headers['Content-Type'] = 'application/json';
    if (token) headers['Authorization'] = 'Bearer ' + token;
    return fetch(base() + path, {
      method: method, headers: headers, body: body ? JSON.stringify(body) : undefined
    }).then(function (r) {
      return r.json().then(function (j) {
        if (j && j.ok === false) {
          var e = new Error(j.msg || j.code || '请求失败');
          e.code = j.code; e.status = r.status; e.body = j;
          throw e;
        }
        return j;
      });
    });
  }

  function field(label, html, hint) {
    return '<div class="field"><label>' + esc(label) + '</label>' + html +
      (hint ? '<div class="hint" style="margin-top:4px">' + esc(hint) + '</div>' : '') + '</div>';
  }
  function input(id, ph, type) {
    return '<input id="' + id + '" type="' + (type || 'text') + '" placeholder="' + esc(ph || '') + '">';
  }
  function val(id) {
    var el = document.getElementById(id);
    return el ? String(el.value || '').trim() : '';
  }
  function checked(id) {
    var el = document.getElementById(id);
    return !!(el && el.checked);
  }
  function numOrNull(v) { return v === '' ? null : Number(v); }

  function close() {
    var b = document.querySelector('.modal-back[data-explore]');
    if (b && b.parentNode) b.parentNode.removeChild(b);
    S = null;
  }

  function open() {
    close();
    if (!global.fetch) { if (global.OPC) OPC.toastErr('当前浏览器不支持 fetch，无法使用免费诊断'); return; }
    S = { step: 1, pre: null, diag: null, cost: null, comp: null, providers: [], token: null, lead: null, busy: false };
    var back = document.createElement('div');
    back.className = 'modal-back';
    back.setAttribute('data-explore', '1');
    back.innerHTML =
      '<div class="modal wide" role="dialog" aria-modal="true">' +
      '<header><h3>免费出海诊断 · 不注册 / 不付费</h3>' +
      '<button class="x" type="button" aria-label="关闭">×</button></header>' +
      '<div class="mbody" id="ex_body"></div>' +
      '</div>';
    document.body.appendChild(back);
    back.querySelector('.x').addEventListener('click', close);
    back.addEventListener('mousedown', function (e) { if (e.target === back) close(); });
    render();
  }

  function head() {
    return '<div class="alert info" style="margin-bottom:12px"><div>' +
      '<b>这一步不收钱，也不用注册。</b> 填你能确定的，缺的资料会明确列为「待确认」；' +
      '准备评估来自通用规则；已开店商家看到的是渠道核查计划，不是店铺经营结果。不承诺出单，也不是法律意见。' +
      '</div></div>' +
      '<div class="hint" style="margin-bottom:10px">第 ' + stepNo() + ' / 4 步</div>';
  }

  // 4 个步骤 = 诊断（表单+结果）/ 成本 / 资质 / 服务商；
  // 内部 S.step 为了区分表单与结果用了 5 个值，展示时必须映射回 4 步。
  function stepNo() {
    if (S.step <= 2) return 1;
    if (S.step === 3) return 2;
    if (S.step === 4) return 3;
    return 4;
  }
  function render() {
    var box = document.getElementById('ex_body');
    if (!box || !S) return;
    if (S.step === 1) box.innerHTML = step1();
    else if (S.step === 2) box.innerHTML = step2();
    else if (S.step === 3) box.innerHTML = step3();
    else if (S.step === 4) box.innerHTML = step4();
    else box.innerHTML = step5();
    fillFromDiagnosis();
    bind();
  }
  function setV(id, v) { var e = document.getElementById(id); if (e && v !== undefined && v !== null && v !== '') e.value = String(v); }
  function fillFromDiagnosis() {
    var d = S.diagInput || {};
    if (S.step === 3 && !S.cost) {
      setV('ex_factory', d.factoryPriceCny); setV('ex_price', d.priceUsd); setV('ex_fx', d.fxRate);
      setV('ex_freight', (S.costInput && S.costInput.freightCny));
    }
    if (S.step === 4 && !S.comp) {
      setV('ex_ccat', d.category); setV('ex_dest', d.destCountry); setV('ex_plat', d.platform || d.channel);
    }
  }

  /* ---------- 第 1 步：诊断表单 ---------- */
  function step1() {
    return head() +
      '<div class="alert info"><div><b>先选诊断对象。</b>准备开店：评估产品、成本及准入资料。已经经营：生成对应渠道的核查清单；真实转化和利润需要后台数据。当前不会自动读取链接或后台。</div></div>' +
      '<div class="form-grid c2">' +
      field('当前阶段', '<select id="ex_stage"><option value="planning">准备开店</option><option value="operating">已经在经营</option></select>') +
      field('诊断渠道', '<select id="ex_plat"><option value="">尚未确定渠道</option><option value="independent">独立站</option><option value="amazon">Amazon</option><option value="shein">SHEIN</option><option value="ebay">eBay</option><option value="etsy">Etsy</option><option value="tiktok_shop">TikTok Shop（跨境）</option><option value="douyin">抖音电商（中国境内）</option><option value="walmart">Walmart Marketplace</option><option value="aliexpress">AliExpress</option></select>') +
      field('店铺公开链接（已开店选填）', input('ex_store_url', 'https://...'), '仅登记待核查链接，当前不会自动抓取') +
      field('代表性商品链接（已开店选填）', input('ex_product_url', 'https://...')) +
      '</div>' +
      '<label class="hint"><input type="checkbox" id="ex_metrics" style="width:auto;margin-right:6px">我能提供近 30 天后台流量、订单和费用数据（当前不上传）</label>' +
      '<div class="explore-expect">' +
      '<div><b>1. 准备评估</b><span>可以先小单试 / 先补条件 / 现在不建议投入</span></div>' +
      '<div><b>2. 依据</b><span>货源、资金、时间、主体、品类风险 5 项</span></div>' +
      '<div><b>3. 下一步</b><span>渠道核查项、待补资料、当地可用资源</span></div>' +
      '</div>' +
      '<div class="form-grid c2">' +
      field('你打算卖什么（品类 / 产品）', input('ex_cat', '如：手工编织围巾 / 木碗 / 银饰'), '越具体越准；不确定就填材质与用途') +
      field('你在哪个省 / 市', input('ex_prov', '如：云南 大理')) +
      field('可投入资金（人民币）', input('ex_budget', '如：20000', 'number'), '只算你亏得起、不影响生活的钱') +
      field('每周能投入多少小时', input('ex_hours', '如：20', 'number')) +
      field('最先想卖到哪（目的国）', input('ex_dest', '如：US / DE'), '不填就只能给「待确认」清单，不能判断认证') +
      field('预计售价（USD）', input('ex_price', '如：20', 'number'), '可留空；缺成本和售价时报告会写「无法判断能否赚钱」') +
      field('出厂价（CNY）', input('ex_factory', '如：30', 'number'), '可留空') +
      field('汇率', input('ex_fx', '7.2', 'number'), '按你现在能结汇的汇率填；可留空') +
      '</div>' +
      '<div class="row" style="margin-top:10px;gap:18px">' +
      '<label class="hint"><input type="checkbox" id="ex_supply" style="width:auto;margin-right:6px">我有稳定货源 / 能自己生产</label>' +
      '<label class="hint"><input type="checkbox" id="ex_entity" style="width:auto;margin-right:6px">我已有营业执照 / 个体户</label>' +
      '</div>' +
      '<div class="alert warn" style="margin-top:12px"><div>没有主体也能先诊断；但没有货源就没法履约，这一项是硬条件。</div></div>' +
      '<div class="row" style="margin-top:14px"><button type="button" class="btn primary" id="ex_go">生成诊断</button></div>' +
      '<div id="ex_err" class="alert danger" style="display:none;margin-top:10px"></div>';
  }

  function step2() {
    var d = S.diag || {};
    var p = S.pre || {};
    var map = { go: 'try', caution: 'prepare', no_go: 'not_yet' };
    var v = map[p.verdict] || d.verdict || 'prepare';
    var okCount = (d.factors || []).filter(function (f) { return f.ok; }).length;
    var factorCards = (d.factors || []).map(function (f) {
      return '<div class="diag-factor ' + (f.ok ? 'ok' : 'warn') + '">' +
        '<div class="diag-factor-mark">' + (f.ok ? '✓' : '!') + '</div>' +
        '<div><div class="diag-factor-label">' + esc(f.label) + '</div>' +
        '<div class="diag-factor-detail">' + esc(f.detail) + '</div></div></div>';
    }).join('');
    var must = (d.mustDo || []).map(function (x) { return '<li>' + esc(x) + '</li>'; }).join('');
    var not = (d.mustNot || []).map(function (x) { return '<li>' + esc(x) + '</li>'; }).join('');
    var res = (d.resources || []).map(function (r) {
      return '<li><b>' + esc(r.name) + '</b><span>' + esc(r.note) + '</span></li>';
    }).join('');
    var riskLabel = { high: '高风险', medium: '中风险', low: '低风险', unknown: '待确认' }[d.categoryRisk] || '待确认';
    var riskCls = d.categoryRisk === 'high' ? 'danger' : (d.categoryRisk === 'medium' ? 'warn' : (d.categoryRisk === 'low' ? 'ok' : 'info'));
    var blockHtml = (p.blockers || []).map(function (x) { return '<li>' + esc(x) + '</li>'; }).join('');
    var cautionHtml = (p.cautions || []).map(function (x) { return '<li>' + esc(x) + '</li>'; }).join('');
    var taskHtml = (p.tasks || []).map(function (x) {
      return '<li>' + esc(x.action) + '（' + esc(x.owner || '') + '；凭证：' + esc(x.evidence || '') + '）</li>';
    }).join('');
    var ch = p.channelReview || {};
    var checkHtml = (ch.checks || []).map(function (x) { return '<li>' + esc(x) + '</li>'; }).join('');
    var missingHtml = (ch.missing || []).map(function (x) { return '<li>' + esc(x) + '</li>'; }).join('');
    return head() +
      '<div class="alert info"><div><b>渠道诊断：' + esc(ch.name || '待选择') + '</b> · ' + (ch.stage === 'operating' ? '已经营' : '准备开店') + '<br>' +
      '本次依据：' + esc(({ self_report: '商家自报', link_submitted_unchecked: '商家提供链接，尚未检查', merchant_claimed_backend_data: '商家表示可提供后台数据，尚未读取' })[ch.evidenceLevel] || '商家自报') + '。' +
      (checkHtml ? '<p>渠道专属核查项：</p><ul>' + checkHtml + '</ul>' : '') +
      (missingHtml ? '<p>下一步需要：</p><ul>' + missingHtml + '</ul>' : '') +
      '<p>' + esc(ch.note || '当前只能提供通用准备评估，尚无该渠道专属诊断。') + '</p></div></div>' +
      '<div class="diag-report">' +
      '<div class="diag-hero ' + v + '">' +
      '<div class="diag-kicker">通用出海准备评估 · 规则版 · 不是店铺审计或成功率预测</div>' +
      '<h3>' + esc(p.label || d.verdictLabel || '') + '</h3>' +
      '<div class="diag-sub">' +
      '<span class="diag-chip ' + riskCls + '">品类：' + esc(riskLabel) + '</span>' +
      '<span class="diag-chip">' + (d.factors || []).length + ' 项判断中满足 ' + okCount + ' 项</span>' +
      '</div>' +
      '<div class="diag-note">' + esc(d.categoryNote || '') + '</div>' +
      (p.financialConclusion ? '<div class="diag-note">' + esc(p.financialConclusion) + '</div>' : '') +
      '</div>' +
      (blockHtml ? '<div class="alert danger"><div><b>阻断项（先解决，未解决前不要备货/投广告）</b><ul>' + blockHtml + '</ul></div></div>' : '') +
      (cautionHtml ? '<div class="alert warn"><div><b>待确认项</b><ul>' + cautionHtml + '</ul></div></div>' : '') +
      (taskHtml ? '<div class="alert info"><div><b>任务单</b><ul>' + taskHtml + '</ul></div></div>' : '') +
      '<div class="diag-grid">' + factorCards + '</div>' +
      '<div class="diag-split">' +
      '<section><h4>接下来必须做</h4><ol>' + must + '</ol></section>' +
      '<section><h4>现在不要做</h4><ul>' + not + '</ul></section>' +
      '</div>' +
      (res ? '<div class="diag-resources"><h4>本地可用资源</h4><ul>' + res + '</ul></div>' : '') +
      '<div class="diag-foot">' + esc(d.note || '') + '</div>' +
      '</div>' +
      '<div class="row" style="margin-top:14px">' +
      '<button type="button" class="btn primary" id="ex_next">下一步：算一算卖一单赚不赚</button>' +
      '<button type="button" class="btn ghost" id="ex_restart">重新填</button></div>';
  }

  /* ---------- 第 2 步：成本试算 ---------- */
  function costForm() {
    return '<div class="form-grid c3">' +
      field('出厂价 / 件（CNY）', input('ex_factory', '30', 'number')) +
      field('头程运费 / 件（CNY）', input('ex_freight', '8', 'number')) +
      field('包装 / 件（CNY）', input('ex_pack', '2', 'number')) +
      field('目标售价（USD）', input('ex_price', '10', 'number')) +
      field('汇率', input('ex_fx', '7.2', 'number'), '按你现在能结汇的汇率填') +
      field('平台佣金（%）', input('ex_pf', '10', 'number')) +
      field('收款手续费（%）', input('ex_prf', '1', 'number')) +
      field('广告费 / 单（CNY）', input('ex_ad', '16', 'number')) +
      field('退货率（%）', input('ex_return', '5', 'number')) +
      field('退货可再销售比例（%）', input('ex_recover', '0', 'number'), '退回的货还能卖多少；不确定填 0') +
      field('退货运费/单（CNY）', input('ex_ret_ship', '0', 'number')) +
      field('退款时平台/收款费退回比例（%）', input('ex_fee_refund', '0', 'number'), '平台不退就填 0') +
      '</div>';
  }

  function step3() {
    var c = S.cost;
    var body;
    if (!c) {
      body = costForm() +
        '<div class="row" style="margin-top:14px"><button type="button" class="btn primary" id="ex_cost">估算每单贡献毛利</button></div>' +
        '<div id="ex_err" class="alert danger" style="display:none;margin-top:10px"></div>';
    } else {
      var sens = (c.sensitivity || []).map(function (s) {
        return '<li>' + esc(s.variable) + '：<b>' + (s.deltaCny >= 0 ? '+' : '') + s.deltaCny + ' 元/件</b></li>';
      }).join('');
      var asm = (c.assumptions || []).map(function (x) { return '<li>' + esc(x) + '</li>'; }).join('');
      var incomplete = S.pre && S.pre.canJudgeProfit === false;
      body = '<div class="alert ' + (incomplete ? 'warn' : (c.profit >= 0 ? 'info' : 'danger')) + '"><div style="width:100%">' +
        '<div style="font-size:17px;font-weight:700">' + (incomplete ? '按已填数据估算，暂不能判断是否赚钱' : ('估算每单贡献毛利：' + (c.profit >= 0 ? '赚 ' : '亏 ') + Math.abs(c.profit) + ' 元')) + '</div>' +
        (incomplete ? '<div class="hint" style="color:#8A5A00;margin-top:4px">缺：' + esc((S.pre.missingCostFields || []).join('、')) + '。下面数字只按已填项和默认值 0 计算，不能当实际利润。请点“改数字重算”补齐。</div>' : '') +
        (c.incomplete ? '<div class="hint" style="color:#8A5A00;margin-top:4px">退货回收/退运费/费用退回未填，按 0 计；这是未完成估算，不是结算利润。</div>' : '') +
        '<div class="cost-grid">' +
        '<div><span>确认收入</span><b>¥' + c.recognizedRevenue + '</b></div>' +
        '<div><span>退款冲减</span><b>¥' + c.refundedRevenue + '</b></div>' +
        '<div><span>货本</span><b>¥' + c.goodsCost + '</b></div>' +
        '<div><span>平台费</span><b>¥' + c.platformFee + '</b></div>' +
        '<div><span>收款费</span><b>¥' + c.paymentFee + '</b></div>' +
        '<div><span>退货损耗</span><b>¥' + c.returnLoss + '</b></div>' +
        '<div><span>广告</span><b>¥' + c.adCnyPerOrder + '</b></div>' +
        '</div>' +
        '<div class="cost-kpis"><span>毛利率 <b>' + (c.margin === null ? '—' : c.margin + '%') + '</b></span>' +
        '<span>最大可承受广告费/单 <b>¥' + c.maxAdCnyPerOrder + '</b></span></div>' +
        '</div></div>' +
        '<h4 style="margin:14px 0 6px">哪个变量最要命</h4><ul style="font-size:12.5px;line-height:1.9">' + sens + '</ul>' +
        (asm ? '<h4 style="margin:14px 0 6px">这些是按默认值算的</h4><ul style="font-size:12.5px;line-height:1.9">' + asm + '</ul>' : '') +
        '<div class="hint" style="margin-top:10px">' + esc(c.note || '') + '</div>' +
        '<div class="row" style="margin-top:14px">' +
        '<button type="button" class="btn primary" id="ex_next">下一步：看要办哪些资质</button>' +
        '<button type="button" class="btn ghost" id="ex_recost">改数字重算</button></div>';
    }
    return head() + body;
  }

  /* ---------- 第 3 步：合规清单 ---------- */
  function step4() {
    var q = S.comp;
    var body;
    if (!q) {
      body = '<div class="form-grid c2">' +
        field('品类', input('ex_ccat', '同第一步') ) +
        field('目的国', input('ex_dest', '如：US / DE')) +
        field('计划平台', input('ex_plat', '如：Etsy / Amazon / TikTok Shop')) +
        '</div>' +
        '<div class="row" style="margin-top:14px"><button type="button" class="btn primary" id="ex_comp">生成资质清单</button></div>' +
        '<div id="ex_err" class="alert danger" style="display:none;margin-top:10px"></div>';
    } else {
      var items = (q.items || []).map(function (i) {
        var tag = i.level === 'mandatory' ? '强制' : (i.level === 'conditional' ? '条件性' : '待确认');
        var cls = i.level === 'mandatory' ? 'danger' : (i.level === 'conditional' ? 'warn' : 'info');
        var status = i.sourceStatus === 'content-checked' ? '正文已核' : (i.sourceStatus === 'official-link' ? '官方链接已登记，正文待复核' : '待核');
        var ownerLine = i.providedBy === 'merchant'
          ? '材料责任：商家提供证照/检测/授权/标签；平台只维护规则来源，不替商家背书。'
          : '材料责任：平台维护规则，商家确认自身适用性。';
        var src = i.sourceUrl
          ? '<div class="hint">来源：<a href="' + esc(i.sourceUrl) + '" target="_blank" rel="noopener noreferrer">' + esc(i.source || i.sourceUrl) + '</a>' +
            ' · 发布：' + esc(i.publishedAt || '待核') + ' · 适用：' + esc(i.sourceScope || '待核') +
            ' · 核验人：' + esc(i.reviewer || '待指定') + ' · 复核截止：' + esc(i.reviewBy || '待定') + ' · ' + esc(status) + '</div>'
          : '<div class="hint">来源：' + esc(i.source || '未登记') + ' · 发布：待核 · 适用：' + esc(i.sourceScope || '待核') +
            ' · 核验人：' + esc(i.reviewer || '待指定') + ' · 复核截止：' + esc(i.reviewBy || '待定') + ' · ' + esc(status) + '</div>';
        return '<div class="alert ' + cls + '" style="margin-bottom:8px"><div>' +
          '<div><b>[' + tag + '] ' + esc(i.title) + '</b></div>' +
          '<div class="hint">' + ownerLine + '</div>' +
          '<div class="hint">为什么：' + esc(i.why) + '</div>' +
          '<div class="hint">怎么办：' + esc(i.howTo) + '　找谁核：' + esc(i.verifyWith) + '</div>' +
          src +
          '</div></div>';
      }).join('');
      body = (q.responsibilities ? '<div class="alert info"><div><b>平台与商家的责任边界</b><br>平台：' +
        esc((q.responsibilities.platform || []).join('；')) + '<br>商家：' +
        esc((q.responsibilities.merchant || []).join('；')) + '</div></div>' : '') +
        '<div class="hint" style="margin-bottom:10px">强制 ' + q.summary.mandatory + ' 项 · 条件性 ' +
        q.summary.conditional + ' 项 · 待确认 ' + q.summary.unconfirmed + ' 项</div>' + items +
        '<div class="hint">' + esc(q.note || '') + '</div>' +
        '<div class="row" style="margin-top:14px">' +
        '<button type="button" class="btn primary" id="ex_next">下一步：看谁能帮你做</button>' +
        '<button type="button" class="btn ghost" id="ex_recomp">重新生成</button></div>';
    }
    return head() + body;
  }

  /* ---------- 第 4 步：服务商 + 线索 ---------- */
  function step5() {
    if (!S.providers.length) {
      return head() +
        '<div class="alert warn"><div><b>平台还没有录入服务商。</b>这不是故障：服务商目录由平台主人工维护，' +
        '不做预置、不编造。你可以先按上面的清单直接联系当地报关行 / 综试区公共服务平台。</div></div>' +
        '<div class="row" style="margin-top:14px"><button type="button" class="btn ghost" id="ex_close">先看到这里</button>' +
        ' <a class="btn" href="/support" target="_blank" rel="noopener">去平台支持页咨询</a></div>';
    }
    var list = S.providers.map(function (p) {
      return '<div class="alert info" style="margin-bottom:8px"><div style="width:100%">' +
        '<div><b>' + esc(p.name) + '</b> · ' + esc(p.category) + '</div>' +
        '<div class="hint">服务：' + esc((p.services || []).join(' / ') || '—') +
        '　覆盖：' + esc((p.coverage || []).join(' / ') || '—') + '</div>' +
        '<div class="hint">价格：' + esc(p.priceRange || '需询价') + '（' + esc(p.priceNote || '未核验') + '）</div>' +
        '<div class="hint">' + esc(p.note || '') + '</div>' +
        (S.lead && S.lead.providerId === p.id
          ? '<div class="alert info" style="margin-top:8px"><div>已提交，单号 ' + esc(S.lead.id) + '。平台会转给该服务商。</div></div>'
          : '<div class="row" style="margin-top:8px"><button type="button" class="btn sm" data-lead="' + esc(p.id) + '">让这家联系我</button></div>') +
        '</div></div>';
    }).join('');
    return head() + list +
      '<div class="hint">平台不代收费用、不担保服务结果；价格与资质请自行核对。</div>' +
      '<div class="row" style="margin-top:14px"><button type="button" class="btn ghost" id="ex_close">关闭</button></div>';
  }

  function leadForm(providerId) {
    S.leadTarget = providerId;
    var box = document.getElementById('ex_body');
    box.innerHTML = head() +
      '<div class="alert info"><div>留下需求后，平台会转给服务商；<b>平台不代收费用、不担保成交</b>。</div></div>' +
      '<div class="form-grid c2">' +
      field('怎么联系你（微信 / 手机 / 邮箱）', input('ex_contact', '必填')) +
      field('预计重量 / 件（kg）', input('ex_w', '0.3', 'number')) +
      field('首批数量', input('ex_qty', '100', 'number')) +
      field('预算（CNY）', input('ex_b', '20000', 'number')) +
      '</div>' +
      field('想先问什么（可选）', '<textarea id="ex_msg" rows="3" placeholder="如：头程报价、能不能做跨境电商出口、要不要认证"></textarea>') +
      '<div id="ex_account"></div>' +
      '<div id="ex_err" class="alert danger" style="display:none;margin-top:10px"></div>' +
      '<div class="row" style="margin-top:14px"><button type="button" class="btn primary" id="ex_submit">提交需求</button>' +
      '<button type="button" class="btn ghost" id="ex_cancel">返回</button></div>';
    var logged = !!(S.token || (global.OPC && OPC.session && OPC.session.get && OPC.session.get()));
    if (!logged) {
      document.getElementById('ex_account').innerHTML =
        '<div class="alert warn" style="margin-top:10px"><b>提交需求需要登录 GLOBAL 账号。</b>' +
        '登录只用于接收平台回复和防止垃圾线索，这里不再要求填写原外贸账号密码。' +
        ' <button type="button" class="btn ghost sm" id="ex_go_login">去登录 / 注册</button></div>';
      var gl = document.getElementById('ex_go_login');
      if (gl) gl.addEventListener('click', function () {
        close();
        if (global.OPCAuth && global.OPCAuth.showTab) global.OPCAuth.showTab('login');
      });
    }
    bind();
  }

  function bind() {
    var el;
    if ((el = document.getElementById('ex_go'))) el.addEventListener('click', submitDiagnose);
    if ((el = document.getElementById('ex_next'))) el.addEventListener('click', nextStep);
    if ((el = document.getElementById('ex_restart'))) el.addEventListener('click', function () { S.step = 1; S.pre = null; S.diag = null; S.cost = null; S.comp = null; render(); });
    if ((el = document.getElementById('ex_cost'))) el.addEventListener('click', submitCost);
    if ((el = document.getElementById('ex_recost'))) el.addEventListener('click', function () { S.cost = null; render(); });
    if ((el = document.getElementById('ex_comp'))) el.addEventListener('click', submitCompliance);
    if ((el = document.getElementById('ex_recomp'))) el.addEventListener('click', function () { S.comp = null; render(); });
    if ((el = document.getElementById('ex_close'))) el.addEventListener('click', close);
    if ((el = document.getElementById('ex_submit'))) el.addEventListener('click', submitLead);
    if ((el = document.getElementById('ex_cancel'))) el.addEventListener('click', function () { S.step = 5; render(); });
    var btns = document.querySelectorAll('[data-lead]');
    for (var i = 0; i < btns.length; i++) {
      btns[i].addEventListener('click', function () { leadForm(this.getAttribute('data-lead')); });
    }
  }

  function err(msg) {
    if (global.OPC && OPC.explain) msg = OPC.explain(null, msg);
    var e = document.getElementById('ex_err');
    if (e) { e.style.display = 'block'; e.textContent = msg; }
    else if (global.OPC) OPC.toastErr(msg);
  }

  function submitDiagnose() {
    var body = {
      category: val('ex_cat'), province: val('ex_prov'),
      budgetCny: numOrNull(val('ex_budget')), hoursPerWeek: numOrNull(val('ex_hours')),
      hasSupply: checked('ex_supply'), hasEntity: checked('ex_entity'),
      destCountry: val('ex_dest'), platform: val('ex_plat'), channel: val('ex_plat'),
      storeStage: val('ex_stage'), storeUrl: val('ex_store_url'), productUrl: val('ex_product_url'),
      hasBackendMetrics: checked('ex_metrics'),
      priceUsd: numOrNull(val('ex_price')), factoryPriceCny: numOrNull(val('ex_factory')), fxRate: numOrNull(val('ex_fx'))
    };
    if (!body.category) { err('先填写你打算卖什么'); return; }
    call('POST', '/api/explore/preflight', body).then(function (r) {
      S.pre = r; S.diag = r.diagnosis; S.diagInput = body;
      S.cost = (r.cost && r.cost.ok) ? r.cost : null;
      S.comp = r.compliance || null;
      S.step = 2; render();
    }).catch(function (e) { err((e && e.message) || '请求失败，请稍后重试'); });
  }

  function nextStep() {
    // 诊断结果 → 成本试算
    if (S.step === 2) {
      S.step = 3; render();
      return;
    }
    // 成本结果 → 资质清单（这里不能要求 S.comp，资质还没生成）
    if (S.step === 3) {
      S.step = 4; render();
      if (S.diagInput) {
        var c = document.getElementById('ex_ccat'); if (c) c.value = S.diagInput.category || '';
      }
      return;
    }
    // 资质结果 → 服务商目录
    if (S.step === 4) {
      if (!S.comp) { err('先生成资质清单'); return; }
      S.step = 5;
      call('GET', '/api/explore/providers').then(function (r) {
        S.providers = r.providers || []; render();
      }).catch(function (e) { S.providers = []; render(); err('服务商目录读取失败：' + e.message); });
      return;
    }
  }

  function submitCost() {
    var body = {
      factoryPriceCny: numOrNull(val('ex_factory')), freightCny: numOrNull(val('ex_freight')),
      packagingCny: numOrNull(val('ex_pack')), priceUsd: numOrNull(val('ex_price')),
      fxRate: numOrNull(val('ex_fx')), platformFeeRate: numOrNull(val('ex_pf')),
      paymentFeeRate: numOrNull(val('ex_prf')), adCnyPerOrder: numOrNull(val('ex_ad')),
      returnRate: numOrNull(val('ex_return')),
      recoverableRate: numOrNull(val('ex_recover')),
      returnShippingCny: numOrNull(val('ex_ret_ship')),
      feeRefundRate: numOrNull(val('ex_fee_refund'))
    };
    S.costInput = body;
    call('POST', '/api/explore/cost', body).then(function (r) {
      S.cost = r; render();
    }).catch(function (e) { err((e && e.message) || '请求失败，请稍后重试'); });
  }

  function submitCompliance() {
    var body = { category: val('ex_ccat'), destCountry: val('ex_dest'), platform: val('ex_plat') };
    call('POST', '/api/explore/compliance', body).then(function (r) {
      S.comp = r; S.compInput = body; render();
    }).catch(function (e) { err((e && e.message) || '请求失败，请稍后重试'); });
  }

  function ensureToken() {
    if (S.token) return Promise.resolve(S.token);
    var existing = (global.OPC && OPC.session && OPC.session.get && OPC.session.get()) || '';
    if (existing) { S.token = existing; return Promise.resolve(existing); }
    var e = new Error('请先登录 GLOBAL 账号，再提交需求');
    e.code = 'LOGIN_REQUIRED';
    return Promise.reject(e);
  }

  function submitLead() {
    var contact = val('ex_contact');
    if (!contact) { err('请留一个能联系到你的方式'); return; }
    var body = {
      providerId: S.leadTarget, contact: contact,
      category: (S.diagInput && S.diagInput.category) || (S.compInput && S.compInput.category) || '',
      destCountry: (S.compInput && S.compInput.destCountry) || '',
      weightKg: numOrNull(val('ex_w')), qty: numOrNull(val('ex_qty')),
      budgetCny: numOrNull(val('ex_b')), message: val('ex_msg')
    };
    ensureToken().then(function (t) {
      return call('POST', '/api/explore/lead', body, t);
    }).then(function (r) {
      S.lead = { id: r.lead.id, providerId: body.providerId };
      S.step = 5; render();
    }).catch(function (e) {
      err((e && e.message) || '请求失败，请稍后重试');
    });
  }

  global.OPCExplore = { open: open, close: close };
})(typeof window !== 'undefined' ? window : globalThis);
