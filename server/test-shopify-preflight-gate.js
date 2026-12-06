'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const tmp = path.join(__dirname, '.test-preflight-gate-data');
fs.rmSync(tmp, { recursive: true, force: true });
process.env.OPC_DATA_DIR = tmp;
require('./test-setup');
const D = require('./shopify-delivery-core');
const { server } = require('./platform-api');
const owner = 'gate-owner@example.com';
const reportHash = 'a'.repeat(64);
const evidence = () => Object.fromEntries(['G1', 'G2', 'G3', 'G4'].map(g => [g, { passed: true, sha256: 'b'.repeat(64), checkedAt: new Date().toISOString() }]));
const input = () => ({ gates: evidence(), reportHash, confirmation: 'I_APPROVE_REAL_STORE_VALIDATION', expiresInHours: 24 });
function project() {
  const out = D.create(owner, { clientName: 'Gate ' + Date.now() + ' ' + Math.random(), shopDomain: 'gate-test.myshopify.com' });
  assert(out.ok);
  return out.project;
}
function denied(out, code) {
  assert.equal(out.ok, false);
  assert.equal(out.code, code);
}
function forbidden(out) {
  denied(out, 'PREPAYMENT_STAGE_BLOCKED');
}
(async () => {
  const p = project();
  let resolved = 0;
  const opts = { resolveCredential: async () => { resolved++; throw Error('must not resolve'); }, client: { request: async () => { throw Error('must not call Shopify'); } } };
  forbidden(await D.check(p.id, owner, opts));
  forbidden(await D.applyPages(p.id, owner, opts));
  forbidden(await D.applyNavigation(p.id, owner, opts));
  forbidden(await D.installThemeSection(p.id, owner, opts));
  forbidden(await D.installThemePackage(p.id, owner, Object.assign({}, opts, { themeRoot: path.join(tmp, 'missing-theme') })));
  assert.equal(resolved, 0, 'blocked actions must not resolve credentials');
  assert.equal(D.dueProjects(1, 50).some(x => x.id === p.id), false, 'scheduler must skip locked projects');
  assert.equal((await D.checkDue(1, opts)).total, 0);

  denied(D.authorizeRealStore(p.id, owner, 'admin', input()), 'SUPERADMIN_REQUIRED');
  denied(D.authorizeRealStore(p.id, owner, 'owner', input()), 'SUPERADMIN_REQUIRED');
  const partial = input(); delete partial.gates.G4;
  denied(D.authorizeRealStore(p.id, owner, 'superadmin', partial), 'PREPAYMENT_EVIDENCE_INCOMPLETE');
  const badHash = input(); badHash.reportHash = 'not-a-hash';
  denied(D.authorizeRealStore(p.id, owner, 'superadmin', badHash), 'REPORT_HASH_REQUIRED');
  const noConfirm = input(); noConfirm.confirmation = 'yes';
  denied(D.authorizeRealStore(p.id, owner, 'superadmin', noConfirm), 'EXPLICIT_CONFIRMATION_REQUIRED');
  const authorized = D.authorizeRealStore(p.id, owner, 'superadmin', input());
  assert(authorized.ok && authorized.project.realStoreAuthorization.status === 'active');
  assert.equal(D.dueProjects(1, 50).some(x => x.id === p.id), true);

  const revoked = D.revokeRealStore(p.id, owner, 'owner', 'local rejection');
  assert(revoked.ok && revoked.project.realStoreAuthorization.status === 'revoked');
  forbidden(await D.check(p.id, owner, opts));
  const reauthorized = D.authorizeRealStore(p.id, owner, 'superadmin', input());
  assert(reauthorized.ok);
  const expired = D.authorizeRealStore(p.id, owner, 'superadmin', input());
  assert(expired.ok);
  const raw = JSON.parse(fs.readFileSync(path.join(tmp, 'shopify-deliveries.json'), 'utf8'));
  const stored = raw.find(x => x.id === p.id);
  stored.realStoreAuthorization.expiresAt = new Date(Date.now() - 1000).toISOString();
  fs.writeFileSync(path.join(tmp, 'shopify-deliveries.json'), JSON.stringify(raw));
  forbidden(await D.check(p.id, owner, opts));

  const active = D.authorizeRealStore(p.id, owner, 'superadmin', input());
  assert(active.ok);
  const changed = D.update(p.id, owner, { shopDomain: 'changed-test.myshopify.com' });
  assert(changed.ok && changed.project.realStoreAuthorization.status === 'revoked');
  forbidden(await D.check(p.id, owner, opts));

  const views = fs.readFileSync(path.join(__dirname, '../app/js/views.js'), 'utf8').replace(/\r\n/g, '\n');
  ['act.delivery.check', 'act.delivery.pages', 'act.delivery.nav', 'act.delivery.theme', 'act.delivery.themePackage'].forEach(action => {
    assert(views.includes("'" + action + "', function (id) {\n      if (!dlvRealStoreAllowed(id)) return;"), 'UI action must enforce backend lock: ' + action);
  });
  assert(views.includes('function dlvRealStoreAllowed(id)'));
  assert(views.includes("auth.status !== 'active'"));
  assert(views.includes("dlvRealStoreButton('自动检查', 'act.delivery.check', r.id)"));
  assert(views.includes(' disabled title="G1–G4 验收并授权后解锁"'));
  const api = fs.readFileSync(path.join(__dirname, 'platform-api.js'), 'utf8');
  assert(api.includes("action === 'authorize-real-store'"));
  assert(api.includes("action === 'revoke-real-store'"));
  assert(api.includes('shopifyDelivery.authorizeRealStore(id, b && b.owner || ctxBase.owner, ctxBase.role, b, ctxBase.owner)'));

  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = 'http://127.0.0.1:' + server.address().port;
  const call = async (method, route, body, token) => {
    const r = await fetch(base + route, { method, headers: Object.assign({ 'Content-Type': 'application/json' }, token ? { Authorization: 'Bearer ' + token } : {}), body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: r.status, body: await r.json() };
  };
  try {
    const username = 'gate_user_' + Date.now().toString(36);
    const admin = await call('POST', '/api/auth/login', { username: 'superadmin', password: process.env.SUPERADMIN_PWD });
    assert(admin.body.ok && admin.body.token);
    assert((await call('POST', '/api/auth/register', { username, password: 'gate-test-password', displayName: 'Gate test' })).body.ok);
    assert((await call('POST', '/api/admin/authorize', { username, authorized: true, paymentMethod: 'manual', months: 1 }, admin.body.token)).body.ok);
    const user = await call('POST', '/api/auth/login', { username, password: 'gate-test-password' });
    assert(user.body.ok && user.body.token);
    const created = await call('POST', '/api/shopify/delivery', { clientName: 'HTTP Gate', shopDomain: 'http-gate.myshopify.com' }, user.body.token);
    assert(created.status === 201 && created.body.ok);
    const id = created.body.project.id;
    for (const action of ['check', 'pages', 'navigation', 'theme', 'theme-package']) {
      const blocked = await call('POST', '/api/shopify/delivery/' + encodeURIComponent(id) + '/' + action, {}, user.body.token);
      assert.equal(blocked.status, 403);
      assert.equal(blocked.body.code, 'PREPAYMENT_STAGE_BLOCKED');
    }
    const userAuth = await call('POST', '/api/shopify/delivery/' + encodeURIComponent(id) + '/authorize-real-store', input(), user.body.token);
    assert.equal(userAuth.status, 403);
    assert.equal(userAuth.body.code, 'SUPERADMIN_REQUIRED');
    const adminAuth = await call('POST', '/api/shopify/delivery/' + encodeURIComponent(id) + '/authorize-real-store', Object.assign(input(), { owner: username }), admin.body.token);
    assert.equal(adminAuth.status, 200);
    assert.equal(adminAuth.body.project.realStoreAuthorization.status, 'active');
    const revokedApi = await call('POST', '/api/shopify/delivery/' + encodeURIComponent(id) + '/revoke-real-store', { reason: 'HTTP rejection' }, user.body.token);
    assert.equal(revokedApi.status, 200);
    assert.equal(revokedApi.body.project.realStoreAuthorization.status, 'revoked');
    const afterRevoke = await call('POST', '/api/shopify/delivery/' + encodeURIComponent(id) + '/check', {}, user.body.token);
    assert.equal(afterRevoke.status, 403);
    assert.equal(afterRevoke.body.code, 'PREPAYMENT_STAGE_BLOCKED');
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log('Prepayment G4 gates: PASS (blocked-before-IO, role/evidence/expiry/revocation/scheduler/UI/API)');
})().catch(e => { console.error(e); process.exitCode = 1; });
