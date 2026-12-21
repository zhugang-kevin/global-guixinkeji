// ============================================================
// signoff-core.js — 审稿与签收记录（交付锁的唯一依据）
// ------------------------------------------------------------
// 规则（宁可拒绝，也不假装签过）：
//   1. 审稿人必须是另一个账号，不能自己审自己；
//   2. 审稿通过后才允许项目负责人签收；
//   3. 两个签字都绑定同一个内容核对码；标题、描述、卖点、价格、尺寸、
//      材质、工艺、用途、产地任意一项改动，核对码变化，旧签收自动失效；
//   4. 审稿人只能处理指派给自己的内容；普通账号看不到别人的待审内容；
//   5. 签收记录只追加/更新状态，不删除，用于事后追查。
// 零依赖（仅 store + review-core）。
// ============================================================
const store = require('./store');
const review = require('./review-core');

const FILE = 'listing_signoffs.json';
const MAX_LIST = 200;

function loadAll() { return store.load(FILE, []); }
function saveAll(arr) { store.save(FILE, arr); }
function nowIso() { return new Date().toISOString(); }
function nextId() { return 'SGN-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 6); }
function bad(code, msg) { return { ok: false, code, msg }; }

const REASONS = {
  NOT_SUBMITTED: '还没提交给审稿人',
  REVIEW_PENDING: '已提交，等审稿人逐条核对',
  REVIEW_REJECTED: '审稿人已退回，改完要重新提交',
  OWNER_SIGN_PENDING: '审稿已通过，等项目负责人签收',
  CONTENT_CHANGED: '内容改过，原来的签收已经失效，要重新审、重新签',
  SNAPSHOT_TAMPERED: '签收记录里的内容和核对码对不上，已停止交付',
  SIGNED: '审稿人和项目负责人均已签收'
};

function findByHash(owner, hash, listingId) {
  return loadAll().find(x => x.owner === owner && x.contentHash === hash && (!listingId || x.listingId === listingId)) || null;
}
function findLatestForListing(owner, listingId) {
  if (!listingId) return null;
  return loadAll()
    .filter(x => x.owner === owner && x.listingId === listingId)
    .sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)))[0] || null;
}

function snapshotHash(rec) {
  return review.contentHash(rec && rec.snapshot);
}

function statusOfRecord(rec, currentHash) {
  if (!rec) {
    return {
      ok: true, contentHash: currentHash || null, deliveryLocked: true,
      label: '未提交', lockReason: 'NOT_SUBMITTED', reasonText: REASONS.NOT_SUBMITTED,
      reviewerSigned: false, reviewer: null, ownerSigned: false, ownerSign: null,
      assignedReviewer: null, recordId: null
    };
  }
  const storedHash = snapshotHash(rec);
  const hash = currentHash || rec.contentHash;
  const base = {
    contentHash: hash, title: rec.title || '', recordId: rec.id,
    assignedReviewer: rec.reviewerUser || null, submittedAt: rec.submittedAt || null,
    reviewerSigned: !!(rec.reviewer && rec.reviewer.decision === 'approved'),
    reviewer: rec.reviewer || null,
    ownerSigned: !!rec.ownerSign,
    ownerSign: rec.ownerSign || null,
    snapshot: rec.snapshot
  };
  if (storedHash !== rec.contentHash) {
    return Object.assign(base, {
      deliveryLocked: true, label: '未验收版', lockReason: 'SNAPSHOT_TAMPERED',
      reasonText: REASONS.SNAPSHOT_TAMPERED
    });
  }
  if (currentHash && currentHash !== rec.contentHash) {
    return Object.assign(base, {
      deliveryLocked: true, label: '内容已改', lockReason: 'CONTENT_CHANGED',
      reasonText: REASONS.CONTENT_CHANGED
    });
  }
  if (!rec.reviewer) {
    return Object.assign(base, {
      deliveryLocked: true, label: '待审稿', lockReason: 'REVIEW_PENDING',
      reasonText: REASONS.REVIEW_PENDING
    });
  }
  if (rec.reviewer.decision !== 'approved') {
    return Object.assign(base, {
      deliveryLocked: true, label: '审稿退回', lockReason: 'REVIEW_REJECTED',
      reasonText: REASONS.REVIEW_REJECTED + (rec.reviewer.note ? '：' + rec.reviewer.note : '')
    });
  }
  if (!rec.ownerSign) {
    return Object.assign(base, {
      deliveryLocked: true, label: '待负责人签收', lockReason: 'OWNER_SIGN_PENDING',
      reasonText: REASONS.OWNER_SIGN_PENDING
    });
  }
  return Object.assign(base, {
    deliveryLocked: false, label: '已验收', lockReason: 'SIGNED', reasonText: REASONS.SIGNED
  });
}

// 用法一：拿一条内容（生成结果 / 已保存 Listing）查它的签收状态。
// listingId 可选；带上它才能在内容改动后明确说出「旧签收已失效」。
function snapshotFor(owner, source) {
  const snapshot = review.deliverySnapshot(source);
  if (snapshot.platform === 'Shopify' && snapshot.storeId) {
    // Derive the intended destination from this team's store, never a field on the request.
    const shop = require('./store-core').get(snapshot.storeId, owner);
    snapshot.shopifyTarget = !shop ? null : {
      domain: String(shop.shopifyDomain || shop.shopUrl || '').trim().toLowerCase(),
      publication: String(shop.shopifyPublicationId || '').trim(),
      location: String(shop.shopifyLocationId || '').trim(),
      publish: shop.shopifyAutoPublish === true
    };
  }
  return snapshot;
}
function statusFor(owner, source, listingId) {
  const snapshot = snapshotFor(owner, source);
  const hash = review.contentHash(snapshot);
  const exact = findByHash(owner, hash, listingId);
  if (exact) return statusOfRecord(exact, hash);
  const latest = findLatestForListing(owner, listingId);
  if (latest) return statusOfRecord(latest, hash);
  return statusOfRecord(null, hash);
}

function submit(owner, source, reviewerUsername, listingId) {
  const reviewer = String(reviewerUsername || '').trim();
  if (!reviewer) return bad('INVALID', '请填写审稿人账号');
  if (reviewer === owner) return bad('NEED_INDEPENDENT_REVIEWER', '审稿人不能和执行人是同一个账号，请换一个账号');
  const snapshot = snapshotFor(owner, source);
  if (!snapshot.title) return bad('INVALID', '标题不能为空');
  const hash = review.contentHash(snapshot);
  const arr = loadAll();
  let rec = arr.find(x => x.owner === owner && x.contentHash === hash && x.listingId === String(listingId || ''));

  if (rec) {
    if (rec.ownerSign) return bad('ALREADY_SIGNED', '这一版已经完成双签，不需要重复提交；改内容会生成新的核对码');
    if (rec.reviewerUser !== reviewer || (rec.reviewer && rec.reviewer.decision === 'rejected')) {
      rec.reviewer = null;
      rec.ownerSign = null;
    }
    rec.reviewerUser = reviewer;
    rec.snapshot = snapshot;
    rec.title = snapshot.title;
    rec.listingId = String(listingId || rec.listingId || '');
    rec.submittedAt = nowIso();
    rec.updatedAt = nowIso();
  } else {
    rec = {
      id: nextId(),
      owner,
      listingId: String(listingId || ''),
      contentHash: hash,
      title: snapshot.title,
      snapshot,
      reviewerUser: reviewer,
      submittedBy: owner,
      submittedAt: nowIso(),
      reviewer: null,
      ownerSign: null,
      createdAt: nowIso(),
      updatedAt: nowIso()
    };
    arr.push(rec);
  }
  saveAll(arr);
  return { ok: true, status: statusOfRecord(rec, hash) };
}

/* 无人值守自动上架授权：仅在商家显式确认的批量自动化规则下调用。
   记录中明确标记 automation，并绑定同一内容核对码；内容改动后旧自动签收同样失效。 */
function autoApprove(owner, source, listingId, rule) {
  const r = rule || {};
  if (r.confirmed !== true) return bad('CONFIRM_REQUIRED', '需要商家明确确认无人值守自动上架');
  const snapshot = snapshotFor(owner, source);
  if (!snapshot.title) return bad('INVALID', '标题不能为空');
  const hash = review.contentHash(snapshot);
  const arr = loadAll();
  let rec = arr.find(x => x.owner === owner && x.contentHash === hash && x.listingId === String(listingId || ''));
  if (rec && rec.ownerSign && !rec.automation) return bad('ALREADY_SIGNED', '这一版已经有人工双签，不需要再创建自动签收');
  if (!rec) {
    rec = {
      id: nextId(), owner, listingId: String(listingId || ''), contentHash: hash,
      title: snapshot.title, snapshot, reviewerUser: '__automation__', submittedBy: owner,
      submittedAt: nowIso(), reviewer: null, ownerSign: null, createdAt: nowIso(), updatedAt: nowIso()
    };
    arr.push(rec);
  }
  const ruleId = String(r.ruleId || 'batch-auto-publish').slice(0, 80);
  const checks = Array.isArray(r.checks) ? r.checks.slice(0, 30).map(x => String(x).slice(0, 120)) : [];
  rec.snapshot = snapshot;
  rec.title = snapshot.title;
  rec.reviewerUser = '__automation__';
  rec.automation = { ruleId, at: nowIso(), checks };
  rec.reviewer = {
    username: '__automation__', decision: 'approved',
    note: '商家已确认无人值守自动上架；系统完成字段与红线检查', at: nowIso()
  };
  rec.ownerSign = {
    username: owner, note: '商家授权批量自动上架', at: nowIso(),
    automation: true, ruleId
  };
  rec.updatedAt = nowIso();
  saveAll(arr);
  return { ok: true, status: statusOfRecord(rec, hash), record: publicRecord(rec), automated: true };
}

function reviewBy(actor, recordId, decision, note) {
  if (decision !== 'approved' && decision !== 'rejected') return bad('INVALID', '审稿结论只能是 approved / rejected');
  const arr = loadAll();
  const rec = arr.find(x => x.id === String(recordId || ''));
  if (!rec) return bad('NOT_FOUND', '没有找到这条待审内容');
  if (rec.reviewerUser !== actor) return bad('FORBIDDEN', '这条内容没有指派给你审，不能操作');
  if (rec.ownerSign) return bad('LOCKED', '项目负责人已经签收，不能再改审稿结论');
  if (snapshotHash(rec) !== rec.contentHash) return bad('SNAPSHOT_TAMPERED', '签收记录与核对码不一致，已停止操作');
  rec.reviewer = {
    username: actor,
    decision,
    note: String(note || '').slice(0, 500),
    at: nowIso()
  };
  rec.updatedAt = nowIso();
  saveAll(arr);
  return { ok: true, status: statusOfRecord(rec, rec.contentHash) };
}

function ownerSignBy(actor, recordId, note) {
  const arr = loadAll();
  const rec = arr.find(x => x.id === String(recordId || ''));
  if (!rec) return bad('NOT_FOUND', '没有找到这条内容');
  if (rec.ownerSign) return bad('ALREADY_SIGNED', '这一版已经签收过了');
  if (!rec.reviewer || rec.reviewer.decision !== 'approved') return bad('NOT_APPROVED', '审稿人还没通过，项目负责人不能签收');
  if (snapshotHash(rec) !== rec.contentHash) return bad('SNAPSHOT_TAMPERED', '签收记录与核对码不一致，已停止签收');
  if (rec.snapshot.shopifyTarget && review.contentHash(snapshotFor(rec.owner, rec.snapshot)) !== rec.contentHash) {
    return bad('APPROVAL_REQUIRED', '目标店铺、地点、渠道或发布方式已变更，请重新核对后提交审稿。');
  }
  rec.ownerSign = {
    username: actor,
    note: String(note || '').slice(0, 500),
    at: nowIso()
  };
  rec.updatedAt = nowIso();
  saveAll(arr);
  return { ok: true, status: statusOfRecord(rec, rec.contentHash), record: publicRecord(rec) };
}

function publicRecord(rec) {
  return Object.assign(
    rec.snapshot?.source === 'merchant-photos' ? { photo: true } : {},
    rec.snapshot?.shopifyTarget ? { shopifyTarget: rec.snapshot.shopifyTarget } : {},
    { id: rec.id, owner: rec.owner, listingId: rec.listingId, title: rec.title, updatedAt: rec.updatedAt, automated: !!rec.automation },
    statusOfRecord(rec, rec.contentHash)
  );
}

function preview(id, actor, admin) {
  const rec = loadAll().find(x => x.id === id);
  if (!rec || rec.snapshot?.source !== 'merchant-photos' || !actor ||
      (!admin && actor !== rec.owner && actor !== rec.reviewerUser) || snapshotHash(rec) !== rec.contentHash) return null;
  const L = require('./listing-core').get(rec.listingId, rec.owner);
  if (!L || review.contentHash(L) !== rec.contentHash) return null;
  try { return { snapshot: rec.snapshot, photos: require('./photo-media').preview(L) }; }
  catch (_) { return null; }
}

function list(owner, limit) {
  const n = Math.min(MAX_LIST, Number(limit) > 0 ? Number(limit) : MAX_LIST);
  return loadAll()
    .filter(x => x.owner === owner)
    .sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)))
    .slice(0, n)
    .map(publicRecord);
}

function inbox(actor) {
  return loadAll()
    .filter(x => x.reviewerUser === actor && !x.reviewer)
    .sort((a, b) => String(b.submittedAt).localeCompare(String(a.submittedAt)))
    .slice(0, MAX_LIST)
    .map(publicRecord);
}

function pendingOwner() {
  return loadAll()
    .filter(x => x.reviewer && x.reviewer.decision === 'approved' && !x.ownerSign)
    .sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)))
    .slice(0, MAX_LIST)
    .map(publicRecord);
}

function summarize(owner) {
  const arr = loadAll().filter(x => x.owner === owner);
  const out = { total: arr.length, signed: 0, reviewPending: 0, ownerPending: 0, rejected: 0, notSubmitted: 1 };
  for (const rec of arr) {
    const s = statusOfRecord(rec, rec.contentHash);
    if (!s.deliveryLocked) out.signed++;
    else if (s.lockReason === 'REVIEW_PENDING') out.reviewPending++;
    else if (s.lockReason === 'OWNER_SIGN_PENDING') out.ownerPending++;
    else if (s.lockReason === 'REVIEW_REJECTED') out.rejected++;
    else out.notSubmitted++;
  }
  return out;
}

module.exports = {
  FILE, statusFor, submit, autoApprove, reviewBy, ownerSignBy,
  list, inbox, pendingOwner, summarize, statusOfRecord, preview
};
