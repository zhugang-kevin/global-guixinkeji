// ============================================================
// test-review-core.js — 交付质检 / 编辑复检 / 导出字段常驻回归
// ------------------------------------------------------------
// 真实断言：三类词库产出、H01-H20 硬门禁、内容指纹、编辑后复检、
// 敏感词拦截、无凭证时 401、前端 CSV/质检单/编辑入口真实存在。
// ============================================================
require('./test-setup');
require('./test-isolate');
const http = require('http');
const fs = require('fs');
const path = require('path');
const { server } = require('./platform-api');
const rulepacks = require('./rulepack-core');
const review = require('./review-core');

let pass = 0, fail = 0;
const failures = [];
function ok(cond, msg, extra) {
  if (cond) { pass++; console.log('  ✅ ' + msg); }
  else { fail++; failures.push(msg); console.log('  ❌ ' + msg + (extra === undefined ? '' : ' → ' + extra)); }
}
function section(t) { console.log('\n[' + t + ']'); }

let PORT = 0;
function request(method, p, body, token) {
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? null : Buffer.from(JSON.stringify(body), 'utf8');
    const headers = {};
    if (payload) {
      headers['Content-Type'] = 'application/json';
      headers['Content-Length'] = payload.length;
    }
    if (token) headers['Authorization'] = 'Bearer ' + token;
    const r = http.request({ host: '127.0.0.1', port: PORT, path: p, method, headers }, (res) => {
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

const PWD = process.env.SUPERADMIN_PWD;
const pack = rulepacks.defaultPack();
const cases = [
  { type: '发夹', material: '醋酸板材', craft: '手工打磨', size: '8cm', use: '日常', price: '12' },
  { type: '手账本', material: '道林纸', craft: '烫金', size: 'A5，200g', use: '学习', price: '15' },
  { type: '收纳袋', material: '帆布', craft: '车缝', size: '25×18cm，120g', use: '旅行', price: '10' }
];

async function main() {
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  PORT = server.address().port;
  console.log('真实服务已启动：http://127.0.0.1:' + PORT);

  // ============================================================
  section('A. 三类词库：发饰 / 文具 / 收纳');
  // ============================================================
  const built = cases.map(f => {
    const L = rulepacks.buildListing(pack, f);
    return { f, L, R: review.check(Object.assign({}, f, L)) };
  });
  ok(built[0].L.category === 'hair' && built[1].L.category === 'stationery' && built[2].L.category === 'storage',
    '三个品类分别命中 hair / stationery / storage',
    built.map(x => x.L.category).join(','));
  ok(built.every(x => x.L.title && !/[\u4e00-\u9fa5]/.test(x.L.title)), '三条英文标题都生成且不含中文');
  ok(built.every(x => x.L.bullets.length === 5), '每条 Listing 都是 5 条卖点');
  ok(built.every(x => x.L.tags.length >= 10 && x.L.tags.length <= 13), '每条标签在 10-13 个之间',
    built.map(x => x.L.tags.length).join(','));
  ok(built.every(x => x.L.tags.every(t => !/[\u4e00-\u9fa5]/.test(t))), '标签不含中文');
  ok(built.every(x => x.L.untranslated.length === 0), '三类常见材质/工艺全部有英文，不落进未翻译');
  ok(built.every(x => x.L.facts && x.L.facts.type && x.L.facts.material), '输出带英文事实字段，供质检复核');
  ok(built.every(x => x.R.ok && x.R.score <= 95), '三条都通过硬门禁，且分数不超过 95（满分只能人工签收）',
    built.map(x => x.R.score).join(','));

  // ============================================================
  section('B. 硬门禁：中文故事 / 缺价格 / 绝对化用语');
  // ============================================================
  const cnStory = rulepacks.buildListing(pack, Object.assign({}, cases[0], { story: '拉萨八廓街的小工作室' }));
  const cnR = review.check(Object.assign({}, cases[0], cnStory));
  ok(!cnR.hardFailures.some(h => h.id === 'H02') && cnR.warnings.some(w => w.id === 'H02'),
    '中文产地故事属于可选内容：不硬拦，只提醒并从英文页面省略');
  ok(cnStory.desc.indexOf('八廓街') < 0, '中文故事没有泄漏到英文描述');

  const cnMat = rulepacks.buildListing(pack, Object.assign({}, cases[0], { material: '未知材质' }));
  const cnMatR = review.check(Object.assign({}, cases[0], cnMat));
  ok(cnMatR.hardFailures.some(h => h.id === 'H02'), '中文材质属于主体信息，必须硬拦 H02');

  const noPrice = rulepacks.buildListing(pack, { type: '发夹', material: '醋酸板材', craft: '手工打磨', size: '8cm', use: '日常' });
  const noPriceR = review.check({ type: '发夹', material: '醋酸板材', craft: '手工打磨', size: '8cm', use: '日常', ...noPrice });
  ok(noPriceR.hardFailures.some(h => h.id === 'H07'), '没填价格被 H07 拦下');
  ok(noPriceR.hardFailures.some(h => h.id === 'H09'), '缺硬信息被 H09 拦下（不假装齐全）');

  const absR = review.check(Object.assign({}, cases[1], {
    title: 'The Best Journal', desc: built[1].L.desc, tags: built[1].L.tags, bullets: built[1].L.bullets
  }));
  ok(absR.hardFailures.some(h => h.id === 'H11'), '绝对化用语被 H11 拦下');
  ok(absR.aiReview.available === false && absR.aiReview.code === 'AI_REVIEW_UNAVAILABLE',
    '未接通审稿模型时明确返回 AI_REVIEW_UNAVAILABLE，不假装已审');

  // ============================================================
  section('C. 内容指纹与汇总');
  // ============================================================
  const h1 = review.contentHash(built[0].L);
  const h2 = review.contentHash(Object.assign({}, built[0].L));
  const h3 = review.contentHash(Object.assign({}, built[0].L, { title: built[0].L.title + ' XL' }));
  ok(/^sha256:[0-9a-f]{64}$/.test(h1), '内容指纹是 sha256 十六进制');
  ok(h1 === h2, '同样内容指纹稳定');
  ok(h1 !== h3, '改标题后指纹立刻变化（交付锁依据）');
  const sum = review.summarize(built.map(x => x.R));
  ok(sum.total === 3 && sum.pass === 3 && sum.avgScore === 95, '汇总：3 条全部通过、平均 95 分',
    JSON.stringify({ total: sum.total, pass: sum.pass, avg: sum.avgScore }));

  // ============================================================
  section('D. 真实 HTTP：生成带质检 / 编辑复检 / 敏感词拦截');
  // ============================================================
  const login = await request('POST', '/api/auth/login', { username: 'superadmin', password: PWD });
  const SA = login.body && login.body.token;
  ok(!!SA, '超管真实登录成功', login.status);

  const noAuth = await request('POST', '/api/listing/review', { listing: { title: 'X' } });
  ok(noAuth.status === 401, '未登录调用编辑复检被拒绝 401', noAuth.status);

  const build = await request('POST', '/api/listing/build', { items: cases }, SA);
  ok(build.status === 200 && build.body.ok === true, '生成接口成功', build.status);
  const listed = build.body.listings || [];
  ok(listed.length === 3 && listed.every(x => /^sha256:/.test(x.contentHash)), '生成结果每条都带内容指纹');
  ok(listed.every(x => x.review && x.review.rubricVersion === review.RUBRIC_VERSION), '生成结果每条都带规则质检');
  ok(build.body.reviewSummary && build.body.reviewSummary.total === 3, '生成响应带整批质检汇总');

  const edited = Object.assign({}, cases[0], listed[0], {
    title: listed[0].title + ' Gift Set'
  });
  const recheck = await request('POST', '/api/listing/review', { listing: edited }, SA);
  ok(recheck.status === 200 && recheck.body.ok === true && recheck.body.blocked === false,
    '编辑后复检成功且未被拦截', recheck.status);
  ok(recheck.body.review && recheck.body.review.ok === true, '改过的文案仍通过硬门禁');
  ok(recheck.body.contentHash && recheck.body.contentHash !== listed[0].contentHash,
    '编辑后返回新指纹，和旧版不同');

  const bad = await request('POST', '/api/listing/review', {
    listing: Object.assign({}, listed[0], { title: 'Replica Designer Hair Clip' })
  }, SA);
  ok(bad.status === 200 && bad.body.blocked === true, '编辑时加入仿牌词被实时拦下');
  ok(Array.isArray(bad.body.redline.hits) && bad.body.redline.hits.length > 0, '拦截时返回命中的词');

  // ============================================================
  section('E. 前端入口：编辑 / CSV / 质检单 / 公式注入防护');
  // ============================================================
  const views = fs.readFileSync(path.join(__dirname, '..', 'app', 'js', 'views.js'), 'utf8');
  const apiSrc = fs.readFileSync(path.join(__dirname, 'platform-api.js'), 'utf8');
  ok(views.indexOf('act.factory.editSave') > -1 && views.indexOf("id=\"ed_title\"") > -1,
    '商品卡片有编辑入口，可改标题/描述/标签');
  ok(views.indexOf('/api/listing/review') > -1, '编辑保存后会调用复检接口');
  ok(views.indexOf('/api/listing/delivery/export') > -1 && views.indexOf('function csvCell') < 0,
    'CSV 导出交给服务端，前端不再自己拼表格');
  ok(apiSrc.indexOf('csvCore.toCsv') > -1 && apiSrc.indexOf('审稿人（签字）') > -1,
    '服务端 CSV 有公式注入防护，并保留双签列');
  ok(views.indexOf('导出商品清单') > -1 && views.indexOf('导出质检单') > -1,
    '界面上有「导出商品清单」和「导出质检单」两个入口');
  ok(views.indexOf('act.signoff.submit') > -1 && views.indexOf('act.signoff.owner_sign') > -1 &&
    views.indexOf('act.signoff.approve') > -1, '界面有提交审稿、审稿通过/退回、负责人签收入口');
  ok(views.indexOf('未接通') > -1 && views.indexOf('自动检查通过不等于最终签收') > -1,
    '界面如实写明审稿模型未接通、自动通过不等于签收');

  server.close();
  console.log('\n交付质检与编辑复检：通过 ' + pass + ' / 失败 ' + fail);
  if (failures.length) {
    console.log('失败项：');
    failures.forEach(f => console.log('  - ' + f));
  }
  if (fail) process.exit(1);
}

main().catch(e => {
  console.error(e);
  try { server.close(); } catch (x) { }
  process.exit(1);
});
