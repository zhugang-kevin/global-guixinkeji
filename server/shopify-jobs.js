'use strict';
const crypto = require('crypto');
const store = require('./store');
const upload = require('./shopify-upload');
const vault = require('./shopify-vault');
const { createClient } = require('./shopify-client');
const listing = require('./listing-core');
const signoff = require('./signoff-core');
const FILE = 'shopify_jobs.json';
const ALERT_FILE = 'shopify_alert_state.json';
const DRIFT_QUERY = `query Drift($id: ID!) { product(id: $id) { id handle title status variants(first: 100) { nodes { sku price } pageInfo { hasNextPage } } } }`;
const CHANNEL_DRIFT_QUERY = DRIFT_QUERY.replace('$id: ID!', '$id: ID!, $publicationId: ID!')
  .replace('status variants', 'status publishedOnPublication(publicationId: $publicationId) variants');
const BLOCKED = ['awaiting_credentials', 'needs_reconciliation', 'awaiting_media', 'manual_review', 'approval_expired', 'published_stale'];
let running = false;
function all() { return store.load(FILE, []); }
function save(rows) { store.save(FILE, rows); }
function publicJob(j) { const { product, ...safe } = j; return safe; }
function list(owner) { return all().filter(j => j.owner === owner).map(publicJob); }
function enqueue(owner, listingId, shopDomain, product, contentHash) {
  const errors = upload.validate(product);
  if (errors.length) return { ok: false, code: 'UPLOAD_INVALID', errors };
  return store.withFileLock(FILE, () => {
    const rows = all();
    const key = owner + '|' + shopDomain + '|' + listingId;
    const digest = crypto.createHash('sha256').update(JSON.stringify({ product, contentHash })).digest('hex');
    const existing = rows.find(j => j.key === key);
    if (existing && existing.digest === digest && ['queued', 'running', 'published'].includes(existing.status)) return { ok: true, unchanged: true, job: publicJob(existing) };
    if (existing && existing.status === 'running') return { ok: false, code: 'SHOPIFY_JOB_RUNNING', msg: '此商品正在上传，请等待当前任务完成后再修改' };
    if (!existing && rows.filter(j => j.owner === owner && ['queued', 'awaiting_credentials', 'needs_reconciliation', 'awaiting_media'].includes(j.status)).length >= 100) return { ok: false, code: 'SHOPIFY_QUEUE_FULL', msg: '待处理任务已到上限，请先处理失败或等待任务完成' };
    const job = existing || { id: 'SHJ-' + crypto.randomUUID(), key, owner, listingId, shopDomain, createdAt: new Date().toISOString(), attempts: 0 };
    Object.assign(job, { digest, product, handle: product.handle, contentHash, status: 'queued', paused: false, nextAttemptAt: null, updatedAt: new Date().toISOString(), lastError: null });
    if (!existing) rows.push(job);
    save(rows);
    return { ok: true, job: publicJob(job) };
  });
}
function targetUnchanged(job, source) {
  if (!source?.storeId) return false;
  const shop = require('./store-core').get(source.storeId, job.owner);
  if (!shop || shop.platform !== 'Shopify' || shop.status !== 'active') return false;
  let domain;
  try { domain = require('./shopify-core').normalizeShopDomain(shop.shopifyDomain || shop.shopUrl); }
  catch { return false; }
  return domain === job.shopDomain &&
    (shop.shopifyAutoPublish === true) === (job.product.autoPublish === true) &&
    String(shop.shopifyPublicationId || '').trim() === job.product.publicationId &&
    job.product.variants.every(v => (v.inventoryQuantities || []).every(q =>
      q.locationId === String(shop.shopifyLocationId || '').trim()));
}
async function processOne(job, deps) {
  const d = deps || {};
  let current = null;
  store.withFileLock(FILE, () => {
    const rows = all(), found = rows.find(j => j.id === job.id);
    if (!found || found.paused) return;
    if (!['queued', 'awaiting_credentials', 'needs_reconciliation', 'awaiting_media'].includes(found.status)) return;
    found.status = 'running'; found.attempts++; found.updatedAt = new Date().toISOString();
    save(rows);
    current = found;
  });
  if (!current) return null;
  const updateCurrent = (patch) => store.withFileLock(FILE, () => {
    const latest = all();
    const idx = latest.findIndex(j => j.id === current.id);
    if (idx < 0) return;
    Object.assign(latest[idx], patch, { updatedAt: new Date().toISOString() });
    Object.assign(current, latest[idx], patch, { updatedAt: latest[idx].updatedAt });
    save(latest);
  });
  try {
    const source = listing.get(current.listingId, current.owner);
    const approval = source && signoff.statusFor(current.owner, source, current.listingId);
    const photoAuthorized = () => require('./photo-workflow').authorized(current.owner, current.shopDomain);
    if (source?.source === 'merchant-photos' && (!current.product.photo || !photoAuthorized())) {
      updateCurrent({ status: 'manual_review', lastError: '需要核对真实店铺授权' });
      return publicJob(current);
    }
    if (!source || source.platform !== 'Shopify' || !approval || approval.deliveryLocked || approval.contentHash !== current.contentHash || !targetUnchanged(current, source)) {
      updateCurrent({ status: 'approval_expired', lastError: 'Listing 已变更或双签失效，必须重新批准' });
      return publicJob(current);
    }
    const credentials = await (d.resolve || vault.resolve)(current.owner, current.shopDomain);
    const client = (d.createClient || createClient)({ shopDomain: current.shopDomain, accessToken: credentials.accessToken });
    const checkApproval = () => {
      const pending = all().find(j => j.id === current.id);
      if (!pending || pending.paused || pending.status !== 'running' || pending.digest !== current.digest) return false;
      const latest = listing.get(current.listingId, current.owner);
      if (!targetUnchanged(current, latest)) return false;
      if (latest.source === 'merchant-photos' &&
          (!photoAuthorized() || !require('./photo-workflow').matches(latest, require('./store-core').get(latest.storeId, current.owner)))) return false;
      const status = latest.platform === 'Shopify' && signoff.statusFor(current.owner, latest, current.listingId);
      return !!(status && !status.deliveryLocked && status.contentHash === current.contentHash);
    };
    const result = checkApproval()
      ? await (d.upload || upload.upload)(current.owner, current.shopDomain, current.product, client, {
          listingId: current.listingId, checkApproval
        })
      : { ok: false, code: 'APPROVAL_EXPIRED', record: { status: 'approval_expired' }, msg: '任务已暂停或店铺及商品资料已变化，请重新核对' };
    current.status = result.ok ? (result.record && result.record.status || 'verified')
      : (result.code === 'LIVE_CHANGE_REVIEW_REQUIRED' ? 'manual_review' : (result.record && result.record.status || 'needs_reconciliation'));
    if (current.status === 'credential_error') current.status = 'awaiting_credentials';
    current.shopifyId = result.record && result.record.shopifyId || null;
    current.lastError = result.ok ? null : (result.msg || result.code);
    if (result.ok && current.status === 'published') {
      const latest = listing.get(current.listingId, current.owner);
      if (latest && checkApproval()) listing.update(current.listingId, { status: 'listed' }, current.owner);
      else { current.status = 'published_stale'; current.lastError = '远端已发布，但本地内容在上传期间变更，必须人工核对并处理远端商品'; }
    }
  } catch (e) {
    current.status = 'awaiting_credentials';
    current.lastError = /SSO_SECRET|凭证|HTTP 404|HTTP 503/.test(String(e.message)) ? '等待有效 Shopify 店铺凭证' : '连接 Shopify 失败，需检查权限或网络';
  }
  if (['awaiting_credentials', 'needs_reconciliation', 'awaiting_media'].includes(current.status)) {
    const delay = current.status === 'awaiting_credentials' ? 20000
      : Math.min(30 * 60 * 1000, 20000 * Math.pow(2, Math.min(current.attempts - 1, 6)));
    current.nextAttemptAt = new Date(Date.now() + delay).toISOString();
  } else current.nextAttemptAt = null;
  current.updatedAt = new Date().toISOString();
  // Jobs may have been added while the network request was in flight.
  store.withFileLock(FILE, () => {
    const latestRows = all();
    const index = latestRows.findIndex(j => j.id === current.id);
    if (index >= 0 && latestRows[index].status === 'running' && latestRows[index].digest === current.digest) {
      current.paused = latestRows[index].paused;
      latestRows[index] = current;
      save(latestRows);
    }
  });
  return publicJob(current);
}
async function tick(deps) {
  if (running) return [];
  running = true;
  try {
    const selected = store.withFileLock(FILE, () => {
      const rows = all();
      const list = rows.filter(j => !deps?.owner || j.owner === deps.owner);
      let recovered = false;
      for (const j of list) if (j.status === 'running') { j.status = 'needs_reconciliation'; j.lastError = '进程中断，先核对 Shopify 远端状态'; j.nextAttemptAt = null; recovered = true; }
      if (recovered) save(rows);
      return list;
    });
    const out = [];
    for (const j of selected.filter(x => !x.paused && ['queued', 'awaiting_credentials', 'needs_reconciliation', 'awaiting_media'].includes(x.status) && (!x.nextAttemptAt || Date.parse(x.nextAttemptAt) <= Date.now())).slice(0, 10)) {
      const result = await processOne(j, deps);
      if (result) out.push(result);
    }
    return out;
  } finally { running = false; }
}
function pause(owner, id) {
  return store.withFileLock(FILE, () => {
    const rows = all(), j = rows.find(x => x.id === String(id || '') && x.owner === owner);
    if (!j) return { ok: false, code: 'NOT_FOUND' };
    if (j.status === 'published') return { ok: false, code: 'SHOPIFY_JOB_NOT_PAUSABLE', msg: '已发布的任务不能暂停；要改商品请走变更审核' };
    j.paused = true; j.updatedAt = new Date().toISOString(); save(rows);
    return { ok: true, job: publicJob(j) };
  });
}

function resume(owner, id) {
  return store.withFileLock(FILE, () => {
    const rows = all(), j = rows.find(x => x.id === String(id || '') && x.owner === owner);
    if (!j) return { ok: false, code: 'NOT_FOUND' };
    j.paused = false; j.nextAttemptAt = null; j.updatedAt = new Date().toISOString(); save(rows);
    return { ok: true, job: publicJob(j) };
  });
}

function retry(owner, id) {
  return store.withFileLock(FILE, () => {
    const rows = all(), j = rows.find(x => x.id === String(id || '') && x.owner === owner);
    if (!j) return { ok: false, code: 'NOT_FOUND' };
    if (!['queued', 'awaiting_credentials', 'needs_reconciliation', 'awaiting_media', 'manual_review', 'approval_expired', 'published_stale'].includes(j.status)) {
      return { ok: false, code: 'SHOPIFY_JOB_NOT_RETRYABLE', msg: '这个任务当前状态不能重试' };
    }
    j.paused = false; j.status = 'queued'; j.attempts = 0; j.nextAttemptAt = null; j.lastError = null; j.updatedAt = new Date().toISOString();
    save(rows);
    return { ok: true, job: publicJob(j) };
  });
}

function alerts(owner) {
  const rows = all().filter(j => j.owner === owner);
  const blocked = rows.filter(j => BLOCKED.includes(j.status));
  const paused = rows.filter(j => j.paused);
  const drifted = rows.filter(j => j.drift);
  const counts = { total: rows.length, blocked: blocked.length, paused: paused.length, drifted: drifted.length, queued: rows.filter(j => j.status === 'queued').length, published: rows.filter(j => j.status === 'published').length };
  const oldest = blocked.slice().sort((a, b) => String(a.updatedAt).localeCompare(String(b.updatedAt)))[0] || null;
  return { ok: true, needsAttention: blocked.length > 0 || drifted.length > 0, counts, oldest: oldest ? publicJob(oldest) : null, items: blocked.concat(drifted).slice(0, 30).map(publicJob) };
}

async function notifyAlerts(owner, deps) {
  const d = deps || {};
  const a = alerts(owner);
  if (!a.needsAttention) return { ok: true, sent: false, alerts: a };
  const url = d.webhookUrl || process.env.SHOPIFY_ALERT_WEBHOOK || '';
  if (!url) return { ok: false, code: 'ALERT_WEBHOOK_NOT_CONFIGURED', alerts: a };
  const state = store.load(ALERT_FILE, {});
  const sig = JSON.stringify(a.counts) + '|' + (a.oldest && a.oldest.id || '');
  const prev = state[owner];
  if (prev && prev.sig === sig && Date.now() - Date.parse(prev.at) < 6 * 3600 * 1000) {
    return { ok: true, sent: false, coolingDown: true, alerts: a };
  }
  try {
    const r = await (d.fetchImpl || global.fetch)(url, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ owner, alerts: a, at: new Date().toISOString() })
    });
    if (!r || !r.ok) return { ok: false, code: 'ALERT_SEND_FAILED', status: r && r.status, alerts: a };
    state[owner] = { sig, at: new Date().toISOString() };
    store.save(ALERT_FILE, state);
    return { ok: true, sent: true, status: r.status, alerts: a };
  } catch (e) {
    return { ok: false, code: 'ALERT_SEND_FAILED', msg: String(e.message || e), alerts: a };
  }
}

async function checkDrift(owner, deps) {
  const d = deps || {};
  const rows = all();
  const mine = rows.filter(j => j.owner === owner && j.status === 'published' && j.shopifyId);
  const byShop = Object.create(null);
  for (const j of mine) (byShop[j.shopDomain] = byShop[j.shopDomain] || []).push(j);
  const out = [];
  for (const shopDomain of Object.keys(byShop)) {
    let client;
    try {
      const credential = await (d.resolve || vault.resolve)(owner, shopDomain);
      client = (d.createClient || createClient)({ shopDomain, accessToken: credential.accessToken });
    } catch (e) {
      out.push({ shopDomain, ok: false, code: 'SHOPIFY_DRIFT_AUTH_FAILED' });
      continue;
    }
    for (const j of byShop[shopDomain]) {
      try {
        const publicationId = j.product?.publicationId || undefined;
        const query = publicationId ? CHANNEL_DRIFT_QUERY : DRIFT_QUERY;
        const r = await client.request('/graphql.json', { method: 'POST', body: JSON.stringify({ query, variables: { id: j.shopifyId, publicationId } }) });
        const p = r?.json?.data?.product;
        if (r?.json?.errors?.length || p === undefined || (p !== null && (p.id !== j.shopifyId || !p.status ||
            (publicationId && typeof p.publishedOnPublication !== 'boolean')))) throw Error('Shopify 远端查询失败');
        let drift = null;
        if (!p) drift = 'deleted';
        else if (p.status !== 'ACTIVE' || (publicationId && !p.publishedOnPublication)) drift = 'unpublished';
        else {
          const expected = j.product || {};
          const remote = p.variants.nodes;
          const remoteBySku = new Map(remote.map(v => [String(v.sku), v.price]));
          const changed = p.variants.pageInfo?.hasNextPage || remote.length !== expected.variants.length ||
            String(p.title) !== String(expected.title) || String(p.handle) !== String(expected.handle) ||
            expected.variants.some(v => !upload.equalPrice(remoteBySku.get(String(v.sku)), v.price));
          if (changed) drift = 'changed';
        }
        j.drift = drift;
        j.driftAt = new Date().toISOString();
        j.driftDetail = p ? { title: p.title, status: p.status } : { deleted: true };
        out.push({ id: j.id, shopifyId: j.shopifyId, drift });
      } catch (e) {
        j.drift = 'check_failed';
        j.driftAt = new Date().toISOString();
        j.driftDetail = { error: '未取得完整远端回执' };
        out.push({ id: j.id, shopifyId: j.shopifyId, drift: 'check_failed' });
      }
    }
  }
  const latest = all();
  const unavailable = new Set(out.filter(x => x.ok === false).map(x => x.shopDomain));
  const done = new Map(mine.filter(j => !unavailable.has(j.shopDomain)).map(j => [j.id, j]));
  if (done.size) store.withFileLock(FILE, () => {
    const currentRows = all();
    for (const j of currentRows) {
      const checked = done.get(j.id);
      if (!checked || j.owner !== owner || j.status !== 'published' || j.digest !== checked.digest ||
          j.shopifyId !== checked.shopifyId || (j.driftAt && j.driftAt > checked.driftAt)) continue;
      Object.assign(j, { drift: checked.drift, driftAt: checked.driftAt, driftDetail: checked.driftDetail });
    }
    save(currentRows);
  });
  const failed = out.some(x => x.ok === false || x.drift === 'check_failed');
  return { ok: !failed, checked: done.size, items: out,
    ...(failed ? { code: 'SHOPIFY_SYNC_FAILED', msg: '有店铺或商品未能完成核对，请检查授权并重试。' } : {}) };
}

module.exports = { FILE, all, list, enqueue, processOne, tick, pause, resume, retry, alerts, notifyAlerts, checkDrift };
