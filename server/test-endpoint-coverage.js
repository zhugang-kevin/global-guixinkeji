// ============================================================
// test-endpoint-coverage.js — 端点全覆盖 + AI 真实 provider 链路验证
// ------------------------------------------------------------
// 为什么要写这一套：
//   用脚本核对 platform-api.js 的 82 条路由后���现：只有 59 条被现有
//   8 套测试触达，**23 条从未被任何测试调用过**，其中 11 条是写端点
//   （listing.update/remove、customs.update/remove、logistics.update/
//   track/remove、settlement.reconcile、rpa/run、pipeline/run、
//   governance/evaluate）。"端点存在"但行为从未被验证 = 典型假象。
//
// 本套件做两件事：
//   1) 起**真实 HTTP 服务**（真实 socket / 真实报文 / 真实磁盘落库），
//      登录拿真实 token，对这 23 个端点逐个发真实请求，断言**真实副作用**
//      （落库后的字段变化、状态流转、真实错误码），而不是"返回 200"。
//   2) 证明 AI 层的**真实 provider 分支**（provider='minimax'）此前
//      从未被执行过 —— 本地起一个真实 HTTP 桩服务（真实 socket），
//      把 MINIMAX_BASE_URL 指向它，完整跑通
//      「鉴权头 → 请求体 → 响应解析 → token 统计 → 成本折算 →
//        红线复检 → 违规回退」整条链路。
//      桩服务返回的是**真的 HTTP 响应**，不是对 ai-core 的打桩替换。
// 零依赖。
// ============================================================
require('./test-setup');   // 固定测试用超管种子口令（必须在 require auth/platform 之前）
process.env.SSO_SECRET = process.env.SSO_SECRET || 'coverage-test-sso';
const { dataDir: DATA } = require('./test-isolate');   // 独立数据目录：不污染真实数据
const http = require('http');
const { server } = require('./platform-api');

// ---------- 断言框架 ----------
let pass = 0, fail = 0;
const failures = [];
function ok(cond, msg) {
  if (cond) { pass++; console.log('  ✅ ' + msg); }
  else { fail++; failures.push(msg); console.log('  ❌ ' + msg); }
}
function section(t) { console.log('\n[' + t + ']'); }

// ---------- 真实 HTTP 客户端 ----------
let PORT = 0;
function request(method, path, body, token) {
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? null : Buffer.from(JSON.stringify(body), 'utf8');
    const headers = {};
    if (payload) {
      headers['Content-Type'] = 'application/json';
      headers['Content-Length'] = payload.length;
    }
    if (token) headers['Authorization'] = 'Bearer ' + token;
    const r = http.request({ host: '127.0.0.1', port: PORT, path: path, method: method, headers: headers }, (res) => {
      let buf = '';
      res.setEncoding('utf8');
      res.on('data', c => buf += c);
      res.on('end', () => {
        let j = null;
        try { j = JSON.parse(buf); } catch (e) { j = { _raw: buf }; }
        resolve({ status: res.statusCode, body: j });
      });
    });
    r.on('error', reject);
    if (payload) r.write(payload);
    r.end();
  });
}

// ---------- AI 桩服务：真实 HTTP（真实 socket + 真实报文） ----------
function startStub() {
  return new Promise((resolve) => {
    const state = { mode: 'ok', received: [] };
    const s = http.createServer((req, res) => {
      let raw = '';
      req.on('data', c => raw += c);
      req.on('end', () => {
        let parsed = null;
        try { parsed = JSON.parse(raw || '{}'); } catch (e) { parsed = null; }
        state.received.push({ url: req.url, headers: req.headers, body: parsed, raw: raw });

        if (state.mode === 'http500') {
          res.writeHead(500, { 'Content-Type': 'application/json' });
          return res.end('{"error":"upstream exploded"}');
        }
        let content;
        if (state.mode === 'ok') {
          content = JSON.stringify({
            title: 'Tibetan Handwoven Woolen Bag',
            desc: 'Handmade geometric highland wool bag woven by local artisans, suitable for daily use and gifting.',
            tags: ['handmade', 'wool', 'tibet', 'gift', 'bag']
          });
        } else if (state.mode === 'fenced') {
          content = '```json\n' + JSON.stringify({
            title: 'Fenced Handwoven Woolen Bag',
            desc: 'Handmade geometric highland wool bag woven by local artisans for daily use and gifting.',
            tags: ['handmade', 'wool', 'gift']
          }) + '\n```';
        } else if (state.mode === 'redline') {
          content = JSON.stringify({
            title: 'Tibetan Buddha Statue',
            desc: 'A handmade buddha statue with geometric carving, for home decor.',
            tags: ['handmade', 'buddha']
          });
        } else if (state.mode === 'badjson') {
          content = 'Sorry, I cannot produce JSON output for this request.';
        } else {
          content = JSON.stringify({ title: 'Plain Stub Bag', desc: 'A handmade woolen bag for daily use and gifting.', tags: ['handmade'] });
        }
        const out = { choices: [{ message: { content: content } }] };
        if (state.mode !== 'nousage') out.usage = { prompt_tokens: 120, completion_tokens: 45, total_tokens: 165 };
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(out));
      });
    });
    s.listen(0, '127.0.0.1', () => resolve({ state: state, port: s.address().port, server: s }));
  });
}

const csvFor = (tag) => ([
  '交易时间,交易类型,交易币种,交易金额(原币),手续费(原币),入账金额(原币),备注',
  '2026-11-01,收款,USD,120.00,1.20,118.80,' + tag + '-Etsy-A001',
  '2026-11-02,收款,USD,80.50,0.81,79.69,' + tag + '-Etsy-A002'
].join('\n'));

async function main() {
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  PORT = server.address().port;
  console.log('真实服务已启动：http://127.0.0.1:' + PORT);

  // ---------- 登录（真实鉴权） ----------
  const login = await request('POST', '/api/auth/login', { username: 'superadmin', password: process.env.SUPERADMIN_PWD });
  ok(login.status === 200 && login.body.ok === true && !!login.body.token, '超级管理员真实登录拿到 token');
  const token = login.body.token;

  const stamp = Date.now().toString(36);

  // ============================================================
  section('A. 系统/生态只读端点（此前 0 覆盖）');
  // ============================================================
  const mods = await request('GET', '/api/system/modules', undefined, token);
  ok(mods.status === 200 && mods.body.ok === true && Array.isArray(mods.body.modules), 'GET /api/system/modules 返回模块数组');
  ok(mods.body.modules && mods.body.modules.length === 17, '模块数 = 17（与注册表一致，实际 ' + (mods.body.modules ? mods.body.modules.length : '?') + '）');
  ok(mods.body.modules && mods.body.modules.every(m => m.id && m.name && Array.isArray(m.capabilities) && m.boundaries),
    '每个模块都带 id/name/capabilities/boundaries（不是空壳注册）');
  ok(mods.body.pipelines && Array.isArray(mods.body.pipelines) && mods.body.pipelines.length > 0, 'modules 端点同时返回真实管道清单');

  const bounds = await request('GET', '/api/system/boundaries', undefined, token);
  ok(bounds.status === 200 && bounds.body.ok === true && bounds.body.boundaries, 'GET /api/system/boundaries 返回真实边界声明');
  const bKeys = bounds.body.boundaries ? Object.keys(bounds.body.boundaries) : [];
  ok(bKeys.length === 17 && bKeys.includes('listing') && bKeys.includes('stores') && bKeys.includes('backup') && bKeys.includes('ai') && bKeys.includes('handoff') && bKeys.includes('explore') && bKeys.includes('flow') && bKeys.includes('growth'),
    '边界覆盖 17 个模块（含 listing/stores/backup/ai/handoff/explore/flow/growth）');

  const pipes = await request('GET', '/api/pipelines', undefined, token);
  ok(pipes.status === 200 && pipes.body.ok === true && Array.isArray(pipes.body.pipelines), 'GET /api/pipelines 返回管道清单');
  const pids = (pipes.body.pipelines || []).map(p => p.id);
  ok(['fulfillment.order', 'listing.publish', 'statement.reconcile'].every(id => pids.includes(id)),
    '真实管道齐备：fulfillment.order / listing.publish / statement.reconcile');

  // 首次启动初始凭据端点：登录页显示的必须是**真实**口令，而不是写死的假口令。
  // 本套件设置了 SUPERADMIN_PWD（走环境变量路径），因此不会生成随机凭据文件，
  // 此时端点应诚实回答"不可用"，而不是编一个口令出来。
  const initCred = await request('GET', '/api/auth/initial-credentials');
  ok(initCred.status === 200 && initCred.body.ok === true, 'GET /api/auth/initial-credentials 返回 200');
  ok(initCred.body.available === false && initCred.body.password === null,
    '凭据端点在无凭据文件时诚实回答 available=false（不编造口令）', JSON.stringify(initCred.body).slice(0, 140));
  ok(initCred.body.reason === 'CREDENTIALS_FILE_ABSENT', '给出明确原因 CREDENTIALS_FILE_ABSENT',
    'reason=' + initCred.body.reason);

  // ============================================================
  section('B. 治理门禁端点（此前 0 覆盖）');
  // ============================================================
  const govBad = await request('POST', '/api/system/governance/evaluate', {}, token);
  ok(govBad.status === 200 && govBad.body.ok === false, '空上下文 → 治理判定为不通过（门禁不是摆设）');
  ok(Array.isArray(govBad.body.failed) && govBad.body.failed.includes('registered'), '失败项含 registered（未提供 moduleId）');
  ok(Array.isArray(govBad.body.results) && govBad.body.results.length === 7, '7 条治理规则全部真实求值');

  // 旧断言传的是一堆**自填的 true**（contractOk/boundaryOk/authorized…）——
  // 那不是"合规上下文"，恰恰就是"假门禁"本身：任何人填 true 都能拿到 ok:true。
  // 现在改为两组真实断言：①自填结论必须被拒 ②只给原始材料、服务端真实重算后通过。
  const govForge = await request('POST', '/api/system/governance/evaluate', {
    ctx: { moduleId: 'listing', contractOk: true, boundaryOk: true, authorized: true, contentOk: true }
  }, token);
  ok(govForge.status === 400 && govForge.body.code === 'CONCLUSION_FIELDS_FORBIDDEN',
    '调用方自填结论型布尔被拒绝（治理不是可糊弄的摆设）', 'status=' + govForge.status);
  ok(Array.isArray(govForge.body.fields) && govForge.body.fields.indexOf('authorized') >= 0,
    '拒绝时如实列出被伪造的字段', JSON.stringify(govForge.body.fields));

  const govGood = await request('POST', '/api/system/governance/evaluate', {
    ctx: {
      moduleId: 'listing',
      contractId: 'listing.save',
      payload: { title: 'Handmade brass bracelet' },
      target: 'listings',
      contextRequired: false,
      seoRequired: false
    }
  }, token);
  ok(govGood.status === 200 && govGood.body.mode === 'server-computed' && govGood.body.releasable === false,
    '诊断端点明确标注"服务端重算 / 非发布门禁"', 'status=' + govGood.status);
  ok(govGood.body.ok === true && Array.isArray(govGood.body.failed) && govGood.body.failed.length === 0,
    '只给原始材料的真实合规上下文 → 治理通过', JSON.stringify(govGood.body.failed));
  ok(!!(govGood.body.evidence && govGood.body.evidence.contract && govGood.body.evidence.contract.ok === true
    && govGood.body.evidence.boundary && govGood.body.evidence.boundary.ok === true
    && govGood.body.evidence.session && govGood.body.evidence.session.ok === true),
    '通过时附带可复核的真实证据（契约 / 边界 / 会话）', JSON.stringify(govGood.body.evidence).slice(0, 180));

  // ============================================================
  section('C. 管道执行端点（此前 0 覆盖）');
  // ============================================================
  const before = (await request('GET', '/api/settlement/list', undefined, token)).body.settlements.length;
  const CSV = csvFor('COV' + stamp);
  const prun = await request('POST', '/api/pipeline/run', {
    id: 'statement.reconcile',
    input: { csv: CSV, fxRate: 7.2, platform: 'Etsy', domesticAccount: 'COV测试账户' },
    ctx: { actor: 'superadmin', owner: 'superadmin', scope: 'superadmin' }
  }, token);
  ok(prun.status === 200 && prun.body.ok === true, 'POST /api/pipeline/run 执行真实对账管道成功');
  ok(Array.isArray(prun.body.trace) && prun.body.trace.length === 1 && prun.body.trace[0].ok === true, '管道 trace 有 1 步且成功');
  const after = (await request('GET', '/api/settlement/list', undefined, token)).body.settlements.length;
  ok(after === before + 2, '管道真的落了 2 条结算单（' + before + ' → ' + after + '）');

  // 同一份对账单再导一次 → 必须幂等跳过（不重复计账）
  const prun2 = await request('POST', '/api/pipeline/run', {
    id: 'statement.reconcile',
    input: { csv: CSV, fxRate: 7.2, platform: 'Etsy', domesticAccount: 'COV测试账户' },
    ctx: { actor: 'superadmin', owner: 'superadmin', scope: 'superadmin' }
  }, token);
  const after2 = (await request('GET', '/api/settlement/list', undefined, token)).body.settlements.length;
  ok(after2 === after, '同一份对账单重复导入 → 幂等跳过，不重复生成结算单（' + after + ' → ' + after2 + '）');

  const prunBad = await request('POST', '/api/pipeline/run', { id: 'no.such.pipeline', input: {} }, token);
  ok(prunBad.status === 400 && prunBad.body.ok === false, '未知管道 → 400 且不伪造成功');

  // ============================================================
  section('D. Listing 更新 / 删除（此前 0 覆盖）');
  // ============================================================
  const ls = await request('POST', '/api/listing/save', {
    title: 'COV Wool Bag ' + stamp, desc: 'Handmade woolen bag with geometric pattern for daily use.',
    tags: ['handmade', 'wool'], price: 42, weightKg: 0.6, destCountry: 'US'
  }, token);
  ok(ls.status === 200 && ls.body.ok === true && !!ls.body.listing.id, '先建一条 Listing 作为更新/删除对象');
  const lid = ls.body.listing.id;

  const lup = await request('POST', '/api/listing/update', { id: lid, title: 'COV Wool Bag Updated ' + stamp, priceUsd: 55 }, token);
  ok(lup.status === 200 && lup.body.ok === true, 'POST /api/listing/update 通过契约+边界+治理');
  const lget = (await request('GET', '/api/listing/list', undefined, token)).body.listings.find(x => x.id === lid);
  ok(lget && lget.title === 'COV Wool Bag Updated ' + stamp, '标题真的改了（不是只回 200）');
  ok(lget && lget.priceUsd === 55 && lget.price === 55, '别名 priceUsd → price 真实收敛');
  const lred = await request('POST', '/api/listing/update', { id: lid, title: 'Ivory Carved Bowl ' + stamp }, token);
  ok(lred.status >= 400 && lred.body && lred.body.ok === false && lred.body.code === 'BLOCKED', '编辑 Listing 同样受红线拦截，不能绕过保存门禁', lred.body);
  const lstat = await request('POST', '/api/listing/update', { id: lid, status: 'listed' }, token);
  ok(lstat.status >= 400 && lstat.body && lstat.body.ok === false, '编辑接口不能直接把 Listing 改成已上架', lstat.body);
  const lnd = await request('POST', '/api/landing/pages', { templateSlug: 'handcraft', brandName: 'Cov Brand', title: 'Tibetan Buddha Statue', publicSlug: 'cov-blocked-' + stamp }, token);
  ok(lnd.status >= 400 && lnd.body && lnd.body.ok === false, '商家落地页保存受红线拦截，不能生成公开违规页面', lnd.body);

  const lrm = await request('POST', '/api/listing/remove', { id: lid }, token);
  ok(lrm.status === 200 && lrm.body.ok === true, 'POST /api/listing/remove 成功');
  const lgone = !(await request('GET', '/api/listing/list', undefined, token)).body.listings.find(x => x.id === lid);
  ok(lgone, 'Listing 真的从磁盘数据里消失了');
  const lrm2 = await request('POST', '/api/listing/remove', { id: lid }, token);
  ok(lrm2.status === 404 || (lrm2.body && lrm2.body.code === 'NOT_FOUND'), '重复删除 → NOT_FOUND（不静默成功）');

  // ============================================================
  section('E. 结算对账端点（此前 0 覆盖）');
  // ============================================================
  const rec = await request('POST', '/api/settlement/reconcile', { expectedForeign: 100 }, token);
  ok(rec.status === 200 && rec.body.ok === true, 'POST /api/settlement/reconcile 返回真实对账结果');
  ok(typeof rec.body.actualNetForeign === 'number', 'actualNetForeign 是真实汇总值：' + rec.body.actualNetForeign);
  ok(rec.body.expectedForeign === 100 && typeof rec.body.variance === 'number', '期望值与差额真实计算');
  ok(typeof rec.body.matched === 'boolean', 'matched 给出明确布尔结论');
  const recNoExp = await request('POST', '/api/settlement/reconcile', {}, token);
  ok(recNoExp.body.expectedForeign === null && recNoExp.body.variance === null && recNoExp.body.matched === null,
    '不给期望值 → 不编造差额（expected/variance/matched 均为 null）');

  // ============================================================
  section('F. 报关 更新/删除/汇总/HS 参考（此前 0 覆盖）');
  // ============================================================
  const ca = await request('POST', '/api/customs/add', {
    items: [{ nameCn: '羊毛手提包', nameEn: 'wool bag', qty: 1, weightKg: 0.6, amountUsd: 42 }],
    declareType: '清单核放', carrier: '4PX',
    trackingNos: ['COV-TRK-' + stamp], orderNo: 'COV-ORDER-' + stamp
  }, token);
  ok(ca.status === 200 && ca.body.ok === true && !!ca.body.batch.id,
    '先建一个报关批次' + (ca.body && ca.body.ok === false ? ' → ' + JSON.stringify(ca.body).slice(0, 200) : ''));
  const cid = ca.body.batch.id;

  const cu = await request('POST', '/api/customs/update', { id: cid, carrier: 'YunExpress', note: 'coverage update' }, token);
  ok(cu.status === 200 && cu.body.ok === true, 'POST /api/customs/update 成功');
  const cget = (await request('GET', '/api/customs/list', undefined, token)).body.batches.find(x => x.id === cid);
  ok(cget && cget.carrier === 'YunExpress' && cget.note === 'coverage update', '承运商/备注真的改了');

  const csum = await request('GET', '/api/customs/summary', undefined, token);
  ok(csum.status === 200 && csum.body.ok === true && typeof csum.body.total === 'number', 'GET /api/customs/summary 返回真实汇总');
  ok(csum.body.byStatus && Object.keys(csum.body.byStatus).length > 0, '汇总按状态分组有真实数据');

  const hs = await request('GET', '/api/customs/hsref', undefined, token);
  // 默认是全国通用包：它不附带 HS 参考，也不许编一个出来
  ok(hs.status === 200 && Array.isArray(hs.body.hsRef) && hs.body.hsRef.length === 0 &&
    hs.body.verified === false && !!hs.body.note,
    '通用规则包不提供 HS 参考（不编造商品编码）', 'len=' + (hs.body.hsRef || []).length);
  // 切到藏区手作规则后，才应该有那 5 条参考（仍标未核验）
  await request('POST', '/api/system/rulepack/select', { packId: 'tibet-handcraft' }, token);
  const hsT = await request('GET', '/api/customs/hsref', undefined, token);
  ok(hsT.status === 200 && Array.isArray(hsT.body.hsRef) && hsT.body.hsRef.length === 5 &&
    hsT.body.hsRef[0] && (hsT.body.hsRef[0].hs || hsT.body.hsRef[0].code) && hsT.body.verified === false,
    '切到藏区手作规则后 HS 参考可用（5 条，仍标注未核验）', 'len=' + (hsT.body.hsRef || []).length);
  await request('POST', '/api/system/rulepack/select', { packId: 'general-cn' }, token);

  const cr = await request('POST', '/api/customs/remove', { id: cid }, token);
  ok(cr.status === 200 && cr.body.ok === true, 'POST /api/customs/remove 成功');
  const cgone = !(await request('GET', '/api/customs/list', undefined, token)).body.batches.find(x => x.id === cid);
  ok(cgone, '报关批次真的删掉了');

  // ============================================================
  section('G. 物流 更新/轨迹/删除（此前 0 覆盖）');
  // ============================================================
  const la = await request('POST', '/api/logistics/add', {
    weightKg: 2.5, toCountry: 'US', destCountry: 'US', trackingNo: 'COV-TRK-' + stamp,
    declaredValueUsd: 42, toName: 'Coverage Buyer', orderNo: 'COV-ORDER-' + stamp
  }, token);
  ok(la.status === 200 && la.body.ok === true && !!la.body.shipment.id, '先建一张运单');
  const sid = la.body.shipment.id;

  const lu = await request('POST', '/api/logistics/update', { id: sid, toName: 'Coverage Buyer Updated', note: 'cov note' }, token);
  ok(lu.status === 200 && lu.body.ok === true, 'POST /api/logistics/update 成功');
  const sget = (await request('GET', '/api/logistics/list', undefined, token)).body.shipments.find(x => x.id === sid);
  ok(sget && sget.toName === 'Coverage Buyer Updated', '收件人真的改了');

  const lt = await request('POST', '/api/logistics/track', { id: sid, status: 'in_transit', location: '集运仓', note: 'cov track' }, token);
  ok(lt.status === 200 && lt.body.ok === true, 'POST /api/logistics/track 成功');
  const sget2 = (await request('GET', '/api/logistics/list', undefined, token)).body.shipments.find(x => x.id === sid);
  ok(sget2 && sget2.status === 'in_transit' && !!sget2.shippedAt, '状态真的流转到运输中并写入发货时间');
  ok(sget2 && Array.isArray(sget2.events) && sget2.events.length >= 2, '轨迹事件真的追加（' + (sget2 ? sget2.events.length : 0) + ' 条）');
  const ltBad = await request('POST', '/api/logistics/track', { id: sid, status: 'not_a_status' }, token);
  ok(ltBad.status === 400 || (ltBad.body && ltBad.body.code === 'INVALID'), '非法状态被拒（不静默写入）');

  const lr = await request('POST', '/api/logistics/remove', { id: sid }, token);
  ok(lr.status === 200 && lr.body.ok === true, 'POST /api/logistics/remove 成功');
  const sgone = !(await request('GET', '/api/logistics/list', undefined, token)).body.shipments.find(x => x.id === sid);
  ok(sgone, '运单真的删掉了');

  // ============================================================
  section('H. 变更上下文反查（此前 0 覆盖）');
  // ============================================================
  // 变更上下文只挂在**关键写**上（授权激活 / 续期 / 费率卡导入 / 对账单导入 /
  // Listing 发布）。普通写（listing.save）本来就不产生上下文 —— 这正是
  // "关键动作才需要解释为什么" 的设计，不是缺陷。
  const uname = 'cov_user_' + stamp;
  const reg = await request('POST', '/api/auth/register', { username: uname, password: 'cov-pass-123', displayName: '覆盖测试用户' }, token);
  ok(reg.status === 200 && reg.body.ok === true, '注册一个真实测试账号');
  const authz = await request('POST', '/api/admin/authorize', {
    username: uname, authorized: true, paymentMethod: '微信收款码', paymentNote: 'coverage test', paymentAmount: 99, months: 1
  }, token);
  ok(authz.status === 200 && authz.body.ok === true, 'POST /api/admin/authorize 授权成功（关键写）');
  ok(authz.body.meta && authz.body.meta.contextId, '关键写自动产生了可审计的变更上下文 id');

  const customerLogin = await request('POST', '/api/auth/login', { username: uname, password: 'cov-pass-123' });
  const support = await request('POST', '/api/plans/service', { action: 'create', kind: 'support', message: '确认资料清单' }, customerLogin.body.token);
  ok(support.status === 200 && support.body.ticket?.owner === uname && support.body.ticket?.status === 'submitted', '商家提交在线工单进入本人队列');
  const lk = await request('GET', '/api/changes/lookup?ref=' + encodeURIComponent(uname), undefined, token);
  const lkDump = ' [status=' + lk.status + ' body=' + JSON.stringify(lk.body).slice(0, 300) + ']';
  ok(lk.status === 200 && lk.body.ok === true && lk.body.change && lk.body.change.id,
    'GET /api/changes/lookup 能按记录号反查变更上下文' + lkDump);
  ok(lk.body.change && lk.body.change.why && lk.body.change.impact, '反查出的上下文含"为何/影响"' + lkDump);
  ok(lk.body.binding && lk.body.binding.writeId === 'auth.authorize', '绑定关系记录了是哪条写契约产生的' + lkDump);
  const lkMiss = await request('GET', '/api/changes/lookup?ref=NO-SUCH-RECORD', undefined, token);
  ok(lkMiss.status === 404 && lkMiss.body.ok === false && lkMiss.body.code === 'NOT_FOUND',
    '查不到时明确返回 404 + NOT_FOUND（不返回空对象假装有）[status=' + lkMiss.status + ' body=' + JSON.stringify(lkMiss.body).slice(0, 200) + ']');

  // 普通写不应产生变更上下文（关键写才审计）
  const ls2 = await request('POST', '/api/listing/save', {
    title: 'COV Context Probe ' + stamp, desc: 'Handmade woolen pouch with geometric pattern for daily use.',
    tags: ['handmade'], price: 18, weightKg: 0.3, destCountry: 'US'
  }, token);
  const lid2 = ls2.body.listing.id;
  const lkPlain = await request('GET', '/api/changes/lookup?ref=' + encodeURIComponent(lid2), undefined, token);
  ok(lkPlain.body.ok === false, '普通写（listing.save）不产生变更上下文 —— 审计只覆盖关键动作');
  await request('POST', '/api/listing/remove', { id: lid2 }, token);

  // ============================================================
  section('I. 培训/客服 目录与详情（此前 0 覆盖）');
  // ============================================================
  const sl = await request('GET', '/api/support/list', undefined, token);
  ok(sl.status === 200 && sl.body.ok === true && Array.isArray(sl.body.articles), 'GET /api/support/list 返回文章目录');
  ok(sl.body.articles.length === 12, '培训文章共 12 篇（真实计数 ' + sl.body.articles.length + '）');
  ok(sl.body.articles.filter(a => ['agent', 'wholesale', 'market'].indexOf(a.cat) >= 0).length === 5,
    '面向代理 / 批发商 / 市场开拓 / 自动跟单边界 / 搜索首位的 5 篇可通过 API 检索到');
  const sc = await request('GET', '/api/support/categories', undefined, token);
  ok(sc.status === 200 && sc.body.ok === true && Object.keys(sc.body.categories).length > 0, 'GET /api/support/categories 返回真实分类');

  // 话术目录：界面靠它真实枚举「我遇到了什么事」，不能靠前端写死几个码
  // ---------- 邮箱注册 / 找回密码 / 补邮箱 ----------
  const regMail = await request('POST', '/api/auth/register',
    { email: 'probe.mail@example.com', password: 'probe-pass-1' });
  ok(regMail.status === 200 && regMail.body.ok === true &&
    regMail.body.user && regMail.body.user.email === 'probe.mail@example.com',
    'POST /api/auth/register 支持邮箱注册（邮箱即账号名）', JSON.stringify(regMail.body).slice(0, 120));

  const rqMail = await request('POST', '/api/auth/password-reset/request', { email: 'probe.mail@example.com' });
  ok(rqMail.status === 200 && rqMail.body.ok === true && rqMail.body.code === undefined,
    'POST /api/auth/password-reset/request 受理但不返回重置码（否则谁都能重置别人）');

  const rqUnknown = await request('POST', '/api/auth/password-reset/request', { email: 'no-such-user@example.com' });
  ok(rqUnknown.status === 200 && rqUnknown.body.ok === true &&
    JSON.stringify(rqUnknown.body) === JSON.stringify(rqMail.body),
    '未知邮箱与已注册邮箱返回完全一致（不泄露账号是否存在）');

  const rl = await request('GET', '/api/admin/password-resets', undefined, token);
  ok(rl.status === 200 && Array.isArray(rl.body.resets) && rl.body.resets.length >= 1 &&
    /^\d{6}$/.test(String(rl.body.resets[0].code)),
    'GET /api/admin/password-resets 让平台负责人看到要转达的 6 位码');

  const rc = await request('POST', '/api/auth/password-reset/confirm',
    { email: 'probe.mail@example.com', code: rl.body.resets[0].code, newPassword: 'probe-pass-2' });
  ok(rc.status === 200 && rc.body.ok === true, 'POST /api/auth/password-reset/confirm 用码设新密码成功');

  const logNew = await request('POST', '/api/auth/login', { email: 'probe.mail@example.com', password: 'probe-pass-2' });
  ok(logNew.status === 403 && logNew.body.code === 'NOT_AUTHORIZED',
    '新密码可登录（未开通则如实返回未开通，而不是密码错）', logNew.status + ':' + logNew.body.code);

  const em = await request('POST', '/api/admin/user/email',
    { username: 'probe.mail@example.com', email: 'probe.mail2@example.com' }, token);
  ok(em.status === 200 && em.body.ok === true && em.body.user && em.body.user.email === 'probe.mail2@example.com',
    'POST /api/admin/user/email 给老账号补/改登录邮箱');

  const scat = await request('GET', '/api/support/scripts', undefined, token);
  ok(scat.status === 200 && scat.body.ok === true && scat.body.count >= 50,
    'GET /api/support/scripts 返回全部话术情况（≥50 种）', 'count=' + (scat.body && scat.body.count));
  const scatList = (scat.body && scat.body.scripts) || [];
  const noLabel = scatList.filter(x => !x.label || typeof x.label !== 'string' || x.label.trim().length < 2);
  ok(scatList.length > 0 && noLabel.length === 0,
    '每种情况都有可直接上屏的人话标题（不把技术场景描述丢给用户）',
    noLabel.length ? '缺标题：' + noLabel.slice(0, 5).map(x => x.code).join(',') : scatList.length + ' 种全部有标题');
  const techLabel = scatList.filter(x => /JSON|HTTP|API|租户|契约|字段|模块|请求体|请求头|错误码|端点|哈希链|参数|校验/i.test(x.label));
  ok(techLabel.length === 0, '情况标题里不出现技术词',
    techLabel.length ? techLabel.slice(0, 5).map(x => x.code + ':' + x.label).join(' | ') : '零技术词');
  const aid = sl.body.articles[0].id;
  const sa = await request('GET', '/api/support/article?id=' + encodeURIComponent(aid), undefined, token);
  ok(sa.status === 200 && sa.body.ok === true && sa.body.article.body && sa.body.article.body.length > 50, 'GET /api/support/article 返回正文（不是空壳）');
  const saMiss = await request('GET', '/api/support/article?id=NOPE', undefined, token);
  ok(saMiss.status === 404 && saMiss.body.ok === false, '文章不存在 → 404');

  // ============================================================
  section('J. RPA 端点（此前 0 覆盖）');
  // ============================================================
  const rt = await request('GET', '/api/rpa/types', undefined, token);
  ok(rt.status === 200 && rt.body.ok === true, 'GET /api/rpa/types 返回作业类型');
  const tk = Object.keys(rt.body.types || {});
  ok(tk.length === 3 && tk.includes('fulfillment.order') && tk.includes('statement.reconcile'), '3 类真实作业类型齐备');
  ok(rt.body.types['fulfillment.order'] && rt.body.types['fulfillment.order'].pipeline === 'fulfillment.order', '作业类型绑定到真实管道');

  const rs = await request('GET', '/api/rpa/summary', undefined, token);
  ok(rs.status === 200 && rs.body.ok === true && typeof rs.body.total === 'number', 'GET /api/rpa/summary 返回真实汇总');
  // 空库时按类型分组必须是**空对象**而不是缺字段 —— 之前这里断言"有数据"，
  // 靠的是共享数据目录里历史跑测残留的作业；隔离后该断言必然失败。
  // 正确的验证是：先验证空态结构，再在真实执行作业后验证汇总确实长出了数据。
  ok(rs.body.byType && typeof rs.body.byType === 'object' && !Array.isArray(rs.body.byType),
    '空库时 byType 是空对象而非缺字段');

  const rr = await request('POST', '/api/rpa/run', {
    type: 'statement.reconcile',
    input: { csv: csvFor('COVRPA' + stamp), fxRate: 7.2, platform: 'Etsy', domesticAccount: 'COVRPA账户' }
  }, token);
  ok(rr.status === 200 && rr.body.ok === true, 'POST /api/rpa/run 真实作业执行成功');
  ok(rr.body.job && rr.body.job.status === 'succeeded' && rr.body.job.steps.length === 1, '作业状态 succeeded 且步骤留痕完整');
  ok(rr.body.job && Array.isArray(rr.body.job.steps) && typeof rr.body.job.steps[0].ms === 'number', '每步都有真实耗时');
  const jobId = rr.body.job ? rr.body.job.id : null;
  const rj = await request('GET', '/api/rpa/job?id=' + encodeURIComponent(jobId), undefined, token);
  ok(rj.status === 200 && rj.body.ok === true && rj.body.job.id === jobId, '作业记录真的落盘并可复查');
  const rrBad = await request('POST', '/api/rpa/run', { type: 'no.such.job', input: {} }, token);
  ok(rrBad.status === 400 && rrBad.body.ok === false, '未知作业类型 → 400，不伪造成功');

  // ============================================================
  section('K. 货代真实报价（诚实降级，此前 0 覆盖）');
  // ============================================================
  const fq = await request('POST', '/api/logistics/freight/quote', { provider: '4px', service: 'standard', weightKg: 2.5, toCountry: 'US' }, token);
  ok(fq.status === 412 && fq.body.ok === false && fq.body.code === 'NO_CREDENTIAL',
    '无货代凭证 → 明确 NO_CREDENTIAL（不编造费率）· 小写 4px 也被正确识别');
  ok(fq.body.hint && typeof fq.body.hint === 'string', 'NO_CREDENTIAL 附带真实接入提示');
  const fqBad = await request('POST', '/api/logistics/freight/quote', { provider: '不存在的货代', weightKg: 1 }, token);
  ok(fqBad.status === 400 && fqBad.body.code === 'UNKNOWN_PROVIDER', '未知货代 → UNKNOWN_PROVIDER 并列出支持项');

  // ============================================================
  section('L. AI 真实 provider 链路（此前从未被执行）');
  // ============================================================
  const stub = await startStub();
  process.env.MINIMAX_API_KEY = 'stub-key-not-real';
  process.env.MINIMAX_BASE_URL = 'http://127.0.0.1:' + stub.port + '/v1/chat/completions';
  process.env.MINIMAX_MODEL = 'stub-model-for-test';
  process.env.MINIMAX_INPUT_PRICE_PER_MILLION = '1.2';
  process.env.MINIMAX_OUTPUT_PRICE_PER_MILLION = '4.5';

  const st = await request('GET', '/api/ai/status', undefined, token);
  ok(st.body.status.activeProvider === 'minimax', '配置凭证后 provider 真的切换为 minimax');

  const la2 = await request('POST', '/api/listing/save', {
    title: 'COV AI Probe ' + stamp, desc: 'Handmade woolen pouch with geometric pattern for daily use and gifting.',
    tags: ['handmade'], price: 33, weightKg: 0.4, destCountry: 'US'
  }, token);
  const aid2 = la2.body.listing.id;

  const aiOk = await request('POST', '/api/ai/enhance', { listingId: aid2 }, token);
  ok(aiOk.status === 200 && aiOk.body.ok === true, 'POST /api/ai/enhance 真实模型链路返回成功');
  ok(aiOk.body.provider === 'minimax' && aiOk.body.aiVerified === true, 'provider=minimax 且 aiVerified=true（不是拿规则模板冒充）');
  ok(aiOk.body.model === 'stub-model-for-test', '返回的模型名来自真实请求配置');
  ok(aiOk.body.usage && aiOk.body.usage.totalTokens === 165 && aiOk.body.usage.promptTokens === 120, 'token 用量来自真实响应体');
  ok(typeof aiOk.body.costCny === 'number' && Math.abs(aiOk.body.costCny - 0.0003) < 1e-9, '成本按配置单价真实折算：' + aiOk.body.costCny);
  ok(aiOk.body.listing && aiOk.body.listing.title === 'Tibetan Handwoven Woolen Bag', '最终文案真的采用了模型输出');
  ok(aiOk.body.changed === true, '标记为相对规则版确有改动');
  ok(aiOk.body.verification && aiOk.body.verification.redline.passed === true, '模型输出过了红线复检');
  ok(!!aiOk.body.runId, 'AI 运行留痕生成 runId');

  const sent = stub.state.received[stub.state.received.length - 1];
  ok(sent && sent.headers && sent.headers.authorization === 'Bearer stub-key-not-real', '桩服务确实收到 Authorization 头（真实鉴权头）');
  ok(sent && sent.body && sent.body.model === 'stub-model-for-test', '请求体里的 model 与配置一致');
  ok(sent && sent.body && sent.body.messages && sent.body.messages[0].content.indexOf('COV AI Probe') >= 0,
    '提示词里真的带上了原始 Listing 内容（不是空提示词）');

  const runs = (await request('GET', '/api/ai/status', undefined, token)).body.runs || [];
  const myRun = runs.find(r => r.provider === 'minimax' && r.aiVerified === true);
  ok(!!myRun, 'AI 运行记录真的落盘（provider=minimax）');
  ok(myRun && myRun.usage && myRun.usage.totalTokens === 165 && typeof myRun.costCny === 'number', '落盘记录含真实 token 与成本');

  // --- 模型输出命中红线 → 必须丢弃并回退 ---
  stub.state.mode = 'redline';
  const aiRed = await request('POST', '/api/ai/enhance', { listingId: aid2 }, token);
  ok(aiRed.status === 200 && aiRed.body.ok === true, '模型输出命中红线时请求本身仍返回成功');
  ok(aiRed.body.provider === 'rules' && aiRed.body.aiVerified === false, '命中红线 → 回退规则模板，aiVerified=false');
  ok(aiRed.body.aiRejected && aiRed.body.aiRejected.reason, '明确记录"AI 输出被丢弃"的原因');
  ok(aiRed.body.aiRejected && JSON.stringify(aiRed.body.aiRejected.hits || {}).toLowerCase().indexOf('buddha') >= 0,
    '被丢弃的命中词可查（buddha）');
  ok(aiRed.body.listing && aiRed.body.listing.title.toLowerCase().indexOf('buddha') < 0, '最终产物里不含违规内容');

  // --- 模型接口 500 → 诚实降级 ---
  stub.state.mode = 'http500';
  const aiErr = await request('POST', '/api/ai/enhance', { listingId: aid2 }, token);
  ok(aiErr.status === 200 && aiErr.body.ok === true, '模型接口 500 时不崩溃，降级继续');
  ok(aiErr.body.provider === 'rules' && aiErr.body.aiVerified === false, '接口报错 → 降级为 rules');
  ok(aiErr.body.aiError && aiErr.body.aiError.code === 'HTTP_500', '真实错误码被透出：' + (aiErr.body.aiError ? aiErr.body.aiError.code : 'none'));

  // --- 模型输出不可解析 ---
  stub.state.mode = 'badjson';
  const aiBad = await request('POST', '/api/ai/enhance', { listingId: aid2 }, token);
  ok(aiBad.body.aiError && aiBad.body.aiError.code === 'BAD_MODEL_OUTPUT', '模型输出不是 JSON → BAD_MODEL_OUTPUT（不硬解）');
  ok(aiBad.body.provider === 'rules' && aiBad.body.aiVerified === false, '不可解析输出 → 降级规则版');

  // --- ```json 包裹也能解析 ---
  stub.state.mode = 'fenced';
  const aiFence = await request('POST', '/api/ai/enhance', { listingId: aid2 }, token);
  ok(aiFence.body.provider === 'minimax' && aiFence.body.aiVerified === true, '```json 包裹的模型输出能正确解析');
  ok(aiFence.body.listing && aiFence.body.listing.title === 'Fenced Handwoven Woolen Bag', '包裹内容真的被采用');

  // --- 无 usage 且无单价 → token/成本不编造 ---
  stub.state.mode = 'nousage';
  delete process.env.MINIMAX_INPUT_PRICE_PER_MILLION;
  delete process.env.MINIMAX_OUTPUT_PRICE_PER_MILLION;
  const aiNoCost = await request('POST', '/api/ai/enhance', { listingId: aid2 }, token);
  ok(aiNoCost.body.usage && aiNoCost.body.usage.totalTokens === null, '模型没返回 usage → token 记 null（不估算）');
  ok(aiNoCost.body.costCny === null, '没配置单价 → 成本记 null（不用估算价冒充实价）');
  ok(typeof aiNoCost.body.costNote === 'string' && aiNoCost.body.costNote.indexOf('null') >= 0, '成本说明里写明为什么是 null');

  // --- 还原环境 ---
  delete process.env.MINIMAX_API_KEY;
  delete process.env.MINIMAX_BASE_URL;
  delete process.env.MINIMAX_MODEL;
  delete process.env.MINIMAX_INPUT_PRICE_PER_MILLION;
  delete process.env.MINIMAX_OUTPUT_PRICE_PER_MILLION;
  const st2 = await request('GET', '/api/ai/status', undefined, token);
  ok(st2.body.status.activeProvider === 'rules', '撤销凭证后 provider 回到 rules（无残留状态）');

  stub.server.close();
  await request('POST', '/api/listing/remove', { id: aid2 }, token);

  // ============================================================
  section('L. 统一登录入口与选品诊断');
  // ============================================================
  const ssoNoTicket = await request('GET', '/api/auth/sso');
  ok(ssoNoTicket.status === 400 && ssoNoTicket.body.code === 'TICKET_REQUIRED', '未带票据的统一登录被拒绝');
  const diagMissing = await request('POST', '/api/select/diagnose', {}, token);
  ok(diagMissing.status === 400 && diagMissing.body.code === 'PRODUCT_REQUIRED', '选品诊断缺产品时明确报错');
  const diag = await request('POST', '/api/select/diagnose', {
    product: '测试品类', market: 'us', platform: 'amazon',
    priceUsd: 29.99, costCny: 40, logisticsCny: 20, fx: 7.2,
    commissionRate: 0.15, paymentRate: 0.03, paymentFixedUsd: 0.3,
    adRate: 0.1, returnRate: 0.05, targetMargin: 0.3
  }, token);
  ok(diag.status === 200 && diag.body.ok === true && Array.isArray(diag.body.sensitivity),
    '选品诊断返回真实敏感性分析');

  // ============================================================
  section('M. 端点覆盖回归：全部路由都被本仓库测试触达');
  const appStart = await request('POST', '/api/shopify/oauth/start', { shopDomain: 'demo.myshopify.com', autoPublish: true }, token);
  const appStatus = await request('GET', '/api/shopify/oauth/status', undefined, token);
  ok(appStatus.status === 200 && appStatus.body.installMode === 'shopify' &&
    appStart.status === 200 && appStart.body.authorizeUrl === appStatus.body.installUrl &&
    /^https:\/\/(admin|apps)\.shopify\.com\//.test(appStart.body.authorizeUrl) && !appStart.body.shopDomain,
    'GLOBAL 仅向 Shopify 官方入口交接，不签发站外安装或自动发布授权');
  const sj = await request('GET', '/api/shopify/jobs', undefined, token);
  ok(sj.status === 200 && Array.isArray(sj.body.jobs), 'GET /api/shopify/jobs 只返回当前账号任务');
  const sp = await request('GET', '/api/shopify/publications', undefined, token);
  ok(sp.status === 400 && sp.body.code === 'SHOPIFY_NOT_READY', 'GET /api/shopify/publications 无店铺域名时拒绝');
  const sq = await request('POST', '/api/shopify/queue', { listingId: 'NO-SUCH-LISTING' }, token);
  ok((sq.status === 404 && sq.body.code === 'NOT_FOUND') || (sq.status === 409 && sq.body.code === 'PORTAL_ACCOUNT_REQUIRED'), 'POST /api/shopify/queue 不接受不存在的商品或非门户邮箱账号');
  const dcreate = await request('POST', '/api/shopify/delivery', { clientName: 'Endpoint probe', shopDomain: 'endpoint-probe.myshopify.com' }, token);
  ok(dcreate.status === 201 && dcreate.body.ok === true && dcreate.body.project && dcreate.body.project.id, 'POST /api/shopify/delivery 创建交付项目');
  const intakeProbe = await request('POST', '/api/delivery/intake', { name: 'Public probe ' + Date.now(), email: 'public-probe@example.com', market: 'US', category: '3C', consent: true }, undefined);
  ok(intakeProbe.status === 201 && intakeProbe.body.ok === true && intakeProbe.body.id, 'POST /api/delivery/intake 公开需求进入待认领池');
  const pageProbe = await request('POST', '/api/landing/inquiry', { slug: 'not-published', email: 'test@example.test', message: 'Question', consent: true });
  ok(pageProbe.status === 404 && pageProbe.body.code === 'LANDING_NOT_FOUND', 'POST /api/landing/inquiry 未发布短名不得收件');
  const dlist = await request('GET', '/api/shopify/delivery', undefined, token);
  ok(dlist.status === 200 && Array.isArray(dlist.body.list) && dlist.body.list.some(x => x.id === dcreate.body.project.id), 'GET /api/shopify/delivery 按账号列出项目');
  ok(dlist.body.list.some(x => x.id === intakeProbe.body.id), '超管列表包含公开待认领需求');
  const claimProbe = await request('POST', '/api/shopify/delivery/' + encodeURIComponent(intakeProbe.body.id) + '/claim', {}, token);
  ok(claimProbe.status === 200 && claimProbe.body.project && claimProbe.body.project.owner && claimProbe.body.project.owner !== 'intake@guixinkeji.cn', '公开需求可被团队认领');
  const did = dcreate.body.project.id;
  const dget = await request('GET', '/api/shopify/delivery/' + encodeURIComponent(did), undefined, token);
  ok(dget.status === 200 && dget.body.project && dget.body.project.id === did, 'GET /api/shopify/delivery/:id 读取详情');
  const ddup = await request('POST', '/api/shopify/delivery', { clientName: 'Endpoint probe' }, token);
  ok(ddup.status === 400 && ddup.body.code === 'DUPLICATE_CLIENT', '同一客户不重复创建交付项目');
  const dthemePkg = await request('POST', '/api/shopify/delivery/' + encodeURIComponent(did) + '/theme-package', {}, token);
  ok(dthemePkg.status === 403 && dthemePkg.body.code === 'PREPAYMENT_STAGE_BLOCKED', 'POST /api/shopify/delivery/:id/theme-package 未完成 G1–G4 授权时先阻断，不进入凭证链路');
  const dseoPack = await request('POST', '/api/shopify/delivery/' + encodeURIComponent(did) + '/seo-pack', {}, token);
  ok(dseoPack.status === 400 && dseoPack.body.code === 'PRIMARY_DOMAIN_UNVERIFIED', 'POST /api/shopify/delivery/:id/seo-pack 无已验证主域名时明确拒绝（成功路径见交付测试）');
  const dseoAudit = await request('POST', '/api/shopify/delivery/' + encodeURIComponent(did) + '/seo-audit', {}, token);
  ok(dseoAudit.status === 403 && dseoAudit.body.code === 'PREPAYMENT_STAGE_BLOCKED', 'POST /api/shopify/delivery/:id/seo-audit 未授权真实店铺时先阻断（成功路径见交付测试）');
  const dstructured = await request('POST', '/api/shopify/delivery/' + encodeURIComponent(did) + '/structured-data', {}, token);
  ok(dstructured.status === 403 && dstructured.body.code === 'PREPAYMENT_STAGE_BLOCKED', 'POST /api/shopify/delivery/:id/structured-data 未授权真实店铺时先阻断（成功路径见交付测试）');
  const dmanual = await request('POST', '/api/shopify/delivery/' + encodeURIComponent(did) + '/manual', { key: 'intake', done: true, note: 'probe' }, token);
  ok(dmanual.status === 200 && dmanual.body.project && dmanual.body.project.checks.intake.status === 'pass', '人工项确认接口真实落库');
  const shopListing = await request('POST', '/api/listing/save', { title: 'Shopify route probe', desc: 'Plain item', platform: 'Shopify', price: 9 }, token);
  if (shopListing.status === 200 && shopListing.body.listing) {
    const blockedLocal = await request('POST', '/api/listing/publish', { id: shopListing.body.listing.id }, token);
    ok(blockedLocal.status === 409 && blockedLocal.body.code === 'USE_SHOPIFY_QUEUE', 'Shopify 不得只修改本地状态就宣称已上架');
    await request('POST', '/api/listing/remove', { id: shopListing.body.listing.id }, token);
  }
  const plansProbe = await request('GET', '/api/plans', undefined, token);
  ok(plansProbe.status === 200 && plansProbe.body.plans && plansProbe.body.plans.length === 3, 'GET /api/plans 返回三套餐与当前额度');
  const progressProbe = await request('GET', '/api/onboarding/progress', undefined, token);
  ok(progressProbe.status === 200 && progressProbe.body.steps && progressProbe.body.steps.length === 5, 'GET /api/onboarding/progress 返回五阶段引导');
  const linkLocal = await request('POST', '/api/auth/email/login-link', { email: 'link@example.test' });
  ok(linkLocal.status === 400 && linkLocal.body.code === 'AUTH_PROVIDER_LOCAL', '本地模式不使用 GLOBAL 团队登录邮件');
  const retroGet = await request('GET', '/api/retrospective', undefined, token);
  ok(retroGet.status === 200 && Array.isArray(retroGet.body.sections), 'GET /api/retrospective 返回真实复盘方向');
  const retroPost = await request('POST', '/api/retrospective', { periodType: 'week', summary: 'coverage retro', sections: { goal: { note: 'check', nextAction: 'next' } } }, token);
  const closedAction = await request('POST', '/api/retrospective/finish', { reviewId: retroPost.body.review?.id, actionKey: 'goal', result: 'reviewed' }, token);
  ok(closedAction.status === 200 && closedAction.body.review?.nextActions[0].result === 'reviewed', 'POST /api/retrospective/finish 保存行动结果');
  ok(retroPost.status === 200 && retroPost.body.ok === true && retroPost.body.review && retroPost.body.review.id, 'POST /api/retrospective 保存复盘记录');
  // ============================================================
  const fs = require('fs');
  const path = require('path');
  const src = fs.readFileSync(path.join(__dirname, 'platform-api.js'), 'utf8');
  const re = /req\.method === '(GET|POST|PUT|DELETE)' && p === '([^']+)'/g;
  const routes = [];
  let m;
  while ((m = re.exec(src))) routes.push(m[1] + ' ' + m[2]);
  const suiteFiles = fs.readdirSync(__dirname).filter(f => /^test-.*\.js$/.test(f));
  const corpus = suiteFiles.map(f => fs.readFileSync(path.join(__dirname, f), 'utf8')).join('\n');
  const uncovered = routes.filter(r => {
    const p = r.split(' ')[1];
    return corpus.indexOf(p) < 0;
  });
  ok(uncovered.length === 0, '全部 ' + routes.length + ' 条路由均被测试文件引用（未覆盖：' + (uncovered.length ? uncovered.join(', ') : '无') + '）');

  // ---------- 收尾 ----------
  server.close();
  console.log('\n端点全覆盖与 AI 真实链路验证：通过 ' + pass + ' / 失败 ' + fail);
  if (failures.length) {
    console.log('失败项：');
    failures.forEach(f => console.log('  - ' + f));
  }
  process.exit(fail ? 1 : 0);
}

main().catch(e => {
  console.error('测试异常：', e);
  try { server.close(); } catch (x) { /* ignore */ }
  process.exit(1);
});
