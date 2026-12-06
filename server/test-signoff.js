// ============================================================
// test-signoff.js — 第二步「审稿 + 负责人签收 + 交付锁」常驻回归
// ------------------------------------------------------------
// 只认真实副作用：
//   - 独立审稿人必须存在、已开通、且不能是执行人；
//   - 审稿人只能处理指派给自己的内容；负责人签收只认超管；
//   - 双签绑定内容核对码，内容一改旧签收立刻失效；
//   - 导出与交付包的「已验收 / 未验收版 / 禁止交付」由服务端判定；
//   - 跨租户隔离；未登录 401；非超管签收 403。
// ============================================================
require('./test-setup');
const { dataDir: DATA } = require('./test-isolate');
const http = require('http');
const fs = require('fs');
const path = require('path');
const { server } = require('./platform-api');
const signoff = require('./signoff-core');
const handoff = require('./handoff-core');
const csvCore = require('./csv-core');
const contracts = require('./contracts');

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
    if (payload) { headers['Content-Type'] = 'application/json'; headers['Content-Length'] = payload.length; }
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
const SIGN_FILE = path.join(DATA, 'listing_signoffs.json');
const readSignoffs = () => fs.existsSync(SIGN_FILE) ? JSON.parse(fs.readFileSync(SIGN_FILE, 'utf8')) : [];
function failed(r) { return r.status >= 400 || (r.body && r.body.ok === false); }
function csvHas(csv, needle) { return String(csv || '').indexOf(needle) >= 0; }

async function main() {
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  PORT = server.address().port;
  console.log('真实服务已启动：http://127.0.0.1:' + PORT);

  // ---------- 账号与付费状态 ----------
  const SA = (await request('POST', '/api/auth/login', { username: 'superadmin', password: PWD })).body.token;
  for (const u of [
    { username: 'alice', password: 'alice-pass-1', displayName: '执行人 Alice' },
    { username: 'bob', password: 'bob-pass-1', displayName: '审稿人 Bob' },
    { username: 'dave', password: 'dave-pass-1', displayName: '无关账号 Dave' },
    { username: 'carol', password: 'carol-pass-1', displayName: '未开通 Carol' }
  ]) {
    await request('POST', '/api/auth/register', u);
  }
  for (const u of ['alice', 'bob', 'dave']) {
    await request('POST', '/api/admin/authorize', { username: u, authorized: true, paymentAmount: 299, months: 12 }, SA);
  }
  const A = (await request('POST', '/api/auth/login', { username: 'alice', password: 'alice-pass-1' })).body.token;
  const B = (await request('POST', '/api/auth/login', { username: 'bob', password: 'bob-pass-1' })).body.token;
  const D = (await request('POST', '/api/auth/login', { username: 'dave', password: 'dave-pass-1' })).body.token;
  ok(!!SA && !!A && !!B && !!D, '超管 / 执行人 / 审稿人 / 无关账号均可登录');

  // ---------- 造一条真实可交付的 Listing ----------
  const seed = { type: '发夹', material: '醋酸板材', craft: '手工打磨', size: '8cm', use: '日常', price: 12 };
  const built = await request('POST', '/api/listing/build', { items: [seed] }, A);
  const L0 = built.body && built.body.listings && built.body.listings[0];
  ok(built.status === 200 && !!L0 && L0.review && L0.review.ok === true, '执行人生成一条通过硬门禁的 Listing');
  const saved = await request('POST', '/api/listing/save', Object.assign({}, seed, L0, { price: 12, priceUsd: 12 }), A);
  const LID = saved.body && saved.body.listing && saved.body.listing.id;
  ok(saved.status === 200 && !!LID, 'Listing 真实入库', saved.status + ':' + (saved.body && saved.body.code));
  const listingNow = async () => (await request('GET', '/api/listing/list', undefined, A)).body.listings.find(x => x.id === LID);

  section('A. 提交审稿：独立、存在、已开通');
  const noAuth = await request('POST', '/api/listing/signoff/submit', { listingId: LID, reviewer: 'bob' });
  ok(noAuth.status === 401, '未登录提交审稿被拒绝 401', noAuth.status);

  const self = await request('POST', '/api/listing/signoff/submit', { listingId: LID, reviewer: 'alice' }, A);
  ok(failed(self) && self.body.code === 'NEED_INDEPENDENT_REVIEWER', '执行人不能自己审自己', JSON.stringify(self.body).slice(0, 100));

  const ghost = await request('POST', '/api/listing/signoff/submit', { listingId: LID, reviewer: 'nobody-here' }, A);
  ok(failed(ghost) && ghost.body.code === 'REVIEWER_NOT_FOUND', '审稿人不存在时如实拒绝', ghost.body.code);

  const notActivated = await request('POST', '/api/listing/signoff/submit', { listingId: LID, reviewer: 'carol' }, A);
  ok(failed(notActivated) && notActivated.body.code === 'REVIEWER_NOT_ACTIVATED', '未开通账号不能审稿', notActivated.body.code);

  const sub = await request('POST', '/api/listing/signoff/submit', { listingId: LID, reviewer: 'bob' }, A);
  const REC = sub.body && sub.body.status && sub.body.status.recordId;
  ok(sub.status === 200 && sub.body.ok === true && !!REC, '提交给 bob 成功并返回签收单号', JSON.stringify(sub.body).slice(0, 120));
  ok(sub.body.status.deliveryLocked === true && sub.body.status.lockReason === 'REVIEW_PENDING', '提交后仍是待审稿，不能交付');

  section('B. 谁能看到 / 谁能审');
  const aliceList = await request('GET', '/api/listing/signoff/list', undefined, A);
  ok(aliceList.body.records.length === 1 && aliceList.body.records[0].id === REC, '执行人能看到自己的签收单');
  ok(aliceList.body.summary.reviewPending === 1 && aliceList.body.summary.signed === 0, '汇总如实显示待审稿 1、已验收 0');

  const bobInbox = await request('GET', '/api/listing/signoff/inbox', undefined, B);
  ok(bobInbox.body.records.length === 1 && bobInbox.body.records[0].id === REC, '被指名的审稿人能看到待审内容');
  const daveInbox = await request('GET', '/api/listing/signoff/inbox', undefined, D);
  ok(daveInbox.body.records.length === 0, '没被指名的账号看不到待审内容');
  const bobList = await request('GET', '/api/listing/signoff/list', undefined, B);
  ok(bobList.body.records.length === 0, '审稿人看不到执行人的签收台账（租户隔离）');

  const aliceApprove = await request('POST', '/api/listing/signoff/review', { id: REC, decision: 'approved' }, A);
  ok(failed(aliceApprove) && aliceApprove.body.code === 'FORBIDDEN', '执行人不能替审稿人点通过', aliceApprove.body.code);
  const daveApprove = await request('POST', '/api/listing/signoff/review', { id: REC, decision: 'approved' }, D);
  ok(failed(daveApprove) && daveApprove.body.code === 'FORBIDDEN', '没被指名的账号不能审', daveApprove.body.code);

  section('C. 未双签时导出只能是「未验收版」');
  const before = await request('POST', '/api/listing/delivery/export', { kind: 'catalog', items: [await listingNow()] }, A);
  ok(before.status === 200 && before.body.versionLabel === '未验收版', '审稿前导出：未验收版', before.body.versionLabel);
  ok(/^未验收版_商品清单_/.test(before.body.filename), '文件名带「未验收版」前缀', before.body.filename);
  ok(csvHas(before.body.csv, 'delivery_status') && csvHas(before.body.csv, '未验收版'), 'CSV 带交付状态列且值为未验收版');
  ok(before.body.deliveryLocked === true && before.body.counts.unsigned === 1, '响应明确告知交付被锁');

  const qaBefore = await request('POST', '/api/listing/delivery/export', { kind: 'qa', items: [await listingNow()] }, A);
  ok(/^未验收版_质检单_/.test(qaBefore.body.filename), '质检单同样带未验收版前缀', qaBefore.body.filename);
  ok(csvHas(qaBefore.body.csv, '审稿人（签字）') && csvHas(qaBefore.body.csv, '项目负责人（签字）'), '质检单保留双签列');

  const unsignedPack = handoff.build({ listingId: LID }, 'alice').pack;
  ok(unsignedPack.delivery.label === '未验收版' && unsignedPack.delivery.locked === true, '交付包在未双签时标「未验收版」');
  const unsignedReadme = unsignedPack.files.find(f => f.name === '00-README.txt').content;
  ok(/交付标签：未验收版/.test(unsignedReadme) && /不得对外交付/.test(unsignedReadme), 'README 明写未验收版与不得对外交付');
  ok(!unsignedPack.delivery.ownerSign && !unsignedPack.delivery.reviewer, '未双签的包不伪造签字人');

  section('D. 审稿通过 → 负责人签收（只认超管 + 显式确认）');
  const approve = await request('POST', '/api/listing/signoff/review', { id: REC, decision: 'approved', note: '逐条核对过' }, B);
  ok(approve.status === 200 && approve.body.status.lockReason === 'OWNER_SIGN_PENDING', '审稿人通过后进入待负责人签收', approve.body.status && approve.body.status.lockReason);
  ok(approve.body.status.deliveryLocked === true, '审稿通过但未签收时仍不能交付');

  const bobOwner = await request('POST', '/api/listing/signoff/owner', { id: REC, confirm: true }, B);
  ok(bobOwner.status === 403, '非超管不能代替项目负责人签收（403）', bobOwner.status);
  const noConfirm = await request('POST', '/api/listing/signoff/owner', { id: REC }, SA);
  ok(failed(noConfirm) && (noConfirm.body.code === 'CONTRACT_VIOLATION' || noConfirm.body.code === 'CONFIRM_REQUIRED'),
    '缺少 confirm 被契约层拒绝', noConfirm.body.code);
  const falseConfirm = await request('POST', '/api/listing/signoff/owner', { id: REC, confirm: false }, SA);
  ok(failed(falseConfirm) && falseConfirm.body.code === 'CONFIRM_REQUIRED', 'confirm=false 时处理器再次拒绝', falseConfirm.body.code);

  const saPending = await request('GET', '/api/listing/signoff/pending-owner', undefined, SA);
  ok(saPending.body.records.some(x => x.id === REC), '超管能看到待签收列表');
  const bobPending = await request('GET', '/api/listing/signoff/pending-owner', undefined, B);
  ok(bobPending.status === 403, '非超管不能看全平台待签收列表', bobPending.status);

  const signed = await request('POST', '/api/listing/signoff/owner', { id: REC, confirm: true, note: '同意交付' }, SA);
  ok(signed.status === 200 && signed.body.status.lockReason === 'SIGNED' && signed.body.status.deliveryLocked === false,
    '超管签收后状态为已验收、交付解锁', signed.body.status && signed.body.status.lockReason);
  const sameContent = await listingNow();
  ok(signoff.statusFor('alice', sameContent, 'different-listing-id').deliveryLocked === true,
    '相同内容的另一商品不能复用签收');
  const separate = signoff.submit('alice', sameContent, 'bob', 'different-listing-id');
  ok(separate.ok && separate.status.recordId !== REC, '相同内容的另一商品可独立提交审批');
  const signedAgain = await request('POST', '/api/listing/signoff/owner', { id: REC, confirm: true }, SA);
  ok(failed(signedAgain) && signedAgain.body.code === 'ALREADY_SIGNED', '同一版不能重复签收', signedAgain.body.code);
  const submitAgain = await request('POST', '/api/listing/signoff/submit', { listingId: LID, reviewer: 'bob' }, A);
  ok(failed(submitAgain) && submitAgain.body.code === 'ALREADY_SIGNED', '已双签内容不能重复提交', submitAgain.body.code);

  section('E. 双签齐全后导出才是「已验收版」');
  const after = await request('POST', '/api/listing/delivery/export', { kind: 'catalog', items: [await listingNow()] }, A);
  ok(after.body.versionLabel === '已验收版' && after.body.deliveryLocked === false, '导出：已验收版、交付解锁', after.body.versionLabel);
  ok(/^已验收版_商品清单_/.test(after.body.filename), '文件名带「已验收版」前缀', after.body.filename);
  ok(csvHas(after.body.csv, '已验收') && csvHas(after.body.csv, 'bob') && csvHas(after.body.csv, 'superadmin'),
    'CSV 真实写入审稿人与负责人账号');

  const signedPack = handoff.build({ listingId: LID }, 'alice').pack;
  ok(signedPack.delivery.label === '已验收' && signedPack.delivery.reviewer === 'bob' && signedPack.delivery.ownerSign === 'superadmin',
    '交付包：已验收，且带真实双签账号');
  const signedReadme = signedPack.files.find(f => f.name === '00-README.txt').content;
  ok(/交付标签：已验收/.test(signedReadme) && /双签齐全/.test(signedReadme), 'README 写明已验收与双签齐全');
  const listingJson = JSON.parse(signedPack.files.find(f => f.name === '01-listing.json').content);
  ok(listingJson.delivery.label === '已验收' && listingJson.listing.size === '8cm', '01 Listing 快照带交付状态与签收覆盖字段');

  section('F. 内容一改，旧签收立刻失效');
  const updated = await request('POST', '/api/listing/update', { id: LID, title: (await listingNow()).title + ' XL' }, A);
  ok(updated.status === 200 && updated.body.ok === true, '执行人修改标题成功');
  const changed = await request('POST', '/api/listing/delivery/export', { kind: 'catalog', items: [await listingNow()] }, A);
  ok(changed.body.versionLabel === '未验收版', '改内容后导出退回未验收版', changed.body.versionLabel);
  ok(csvHas(changed.body.csv, '内容改过'), 'CSV 明说旧签收已失效', changed.body.csv.slice(0, 200));
  const changedStatus = signoff.statusFor('alice', await listingNow(), LID);
  ok(changedStatus.lockReason === 'CONTENT_CHANGED' && changedStatus.deliveryLocked === true, '状态判定：CONTENT_CHANGED');

  section('G. 篡改签收记录会被检出');
  const all = readSignoffs();
  const rec = all.find(x => x.id === REC);
  const originalSnapshot = JSON.parse(JSON.stringify(rec.snapshot));
  rec.snapshot.title = 'TAMPERED TITLE';
  fs.writeFileSync(SIGN_FILE, JSON.stringify(all, null, 2));
  const tampered = await request('POST', '/api/listing/delivery/export', { kind: 'catalog', items: [await listingNow()] }, A);
  ok(csvHas(tampered.body.csv, '未验收版') || tampered.body.versionLabel === '未验收版',
    '签收记录被改后导出不再显示已验收版');
  const tamperedStatus = signoff.statusFor('alice', Object.assign({}, await listingNow(), { title: (await listingNow()).title }), LID);
  ok(tamperedStatus.lockReason === 'SNAPSHOT_TAMPERED' || tamperedStatus.lockReason === 'CONTENT_CHANGED',
    '状态判定为记录不一致 / 内容已改，不冒充已验收', tamperedStatus.lockReason);
  rec.snapshot = originalSnapshot;
  fs.writeFileSync(SIGN_FILE, JSON.stringify(all, null, 2));

  section('H. 审计与契约');
  ok(contracts.selftest().ok === true, '契约自检通过');
  const c = contracts.get('listing.signoff.submit');
  ok(!!c && c.write === true && c.entity === 'listingSignoff' && c.target === 'listing_signoffs', '提交契约声明实体/目标/写操作');
  ok(contracts.get('listing.signoff.review').body.decision.enum.join(',') === 'approved,rejected', '审稿结论枚举只允许 approved / rejected');
  ok(contracts.get('listing.signoff.owner').requireSuperAdmin === true, '负责人签收契约只允许超管');
  ok(contracts.get('listing.signoff.owner').body.confirm.required === true, 'confirm 是必填布尔');
  ok(/^"'=/.test(csvCore.cell('=1+1')) && /^"'\+/.test(csvCore.cell('+cmd')),
    'CSV 公式注入在服务端被转义');
  const chain = fs.existsSync(path.join(DATA, 'hashchain.ndjson'))
    ? fs.readFileSync(path.join(DATA, 'hashchain.ndjson'), 'utf8') : '';
  ok(/listing\.signoff\.submit/.test(chain) && /listing\.signoff\.review/.test(chain) && /listing\.signoff\.signed/.test(chain),
    '三次签字动作都进了审计链');

  await new Promise(r => server.close(r));
  console.log('\n签收与交付锁回归：通过 ' + pass + ' / 失败 ' + fail);
  if (failures.length) console.log('失败项：\n  - ' + failures.join('\n  - '));
  process.exit(fail ? 1 : 0);
}

main().catch(e => { console.error('测试异常', e); process.exit(1); });
