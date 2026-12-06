// flow-service.js — 把 business-flow-core 接到 owner 隔离的持久化
"use strict";
const crypto = require('crypto');
const core = require('./business-flow-core');
const db = require('./flow-store');

function byOwner(list, owner) { return (list || []).filter((x) => x.owner === owner); }
function findOwner(list, owner, id) { return (list || []).find((x) => x.owner === owner && x.id === id) || null; }
function stamp(rec, owner) { return Object.assign({}, rec, { owner, createdAt: rec.createdAt || new Date().toISOString() }); }

function createProduct(owner, input) {
  const r = core.createProduct(Object.assign({}, input, { owner }));
  if (!r.ok) return { ok: false, code: 'PRODUCT_INVALID', issues: r.issues };
  const d = db.load();
  d.products.push(r.product);
  db.save(d);
  return { ok: true, product: r.product, issues: r.issues };
}
function listProducts(owner) { return byOwner(db.load().products, owner); }
function getProduct(owner, id) { return findOwner(db.load().products, owner, id); }

function createInquiry(owner, input) {
  const product = getProduct(owner, input.productId);
  if (!product) return { ok: false, code: 'PRODUCT_NOT_FOUND', msg: '商品不存在或不属于当前账号' };
  const parsed = core.parseInquiry(input, product);
  const rec = stamp(Object.assign({ id: 'inq-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 6), productId: product.id }, parsed), owner);
  const d = db.load(); d.inquiries.push(rec); db.save(d);
  require('./growth-service').addEvent(owner, { type: 'inquiry', productId: rec.productId, inquiryId: rec.id, source: 'system:flow' });
  return { ok: true, inquiry: rec };
}
function listInquiries(owner) { return byOwner(db.load().inquiries, owner); }
function getInquiry(owner, id) { return findOwner(db.load().inquiries, owner, id); }

function createQuote(owner, input) {
  const product = getProduct(owner, input.productId);
  if (!product) return { ok: false, code: 'PRODUCT_NOT_FOUND', msg: '商品不存在或不属于当前账号' };
  const inquiry = input.inquiryId ? getInquiry(owner, input.inquiryId) : null;
  if (input.inquiryId && !inquiry) return { ok: false, code: 'INQUIRY_NOT_FOUND', msg: '询价不存在或不属于当前账号' };
  const r = core.buildQuote(Object.assign({}, input, { product, inquiry: inquiry || input.inquiry || {} }));
  if (!r.ok) return { ok: false, code: 'QUOTE_BLOCKED', quote: r };
  const d = db.load();
  const rec = stamp(Object.assign({ id: r.quoteId, sendable: r.status === 'READY' }, r), owner);
  const prev = d.quotes.filter((q) => q.owner === owner && q.quoteId === r.quoteId);
  if (prev.some((q) => q.locked)) return { ok: false, code: 'QUOTE_LOCKED', msg: '这个报价版本已被买方接受，不能覆盖；请生成新的报价编号' };
  rec.version = prev.length + 1;
  // 只有 READY 的报价才产生买方确认链接；MANUAL 草稿只能内部保存
  if (rec.sendable) {
    rec.confirmToken = crypto.randomBytes(16).toString('hex');
    rec.confirmExpiresAt = new Date(Date.now() + 7 * 24 * 3600 * 1000).toISOString();
    rec.confirmUrl = '/flow-confirm.html?token=' + rec.confirmToken;
  }
  d.quotes.push(rec); db.save(d);
  require('./growth-service').addEvent(owner, { type: 'quote', productId: rec.productId, quoteId: rec.quoteId, source: 'system:flow' });
  return { ok: true, quote: rec };
}
function listQuotes(owner) { return byOwner(db.load().quotes, owner); }
function getByConfirmToken(token) { return (db.load().quotes || []).find((q) => q.confirmToken === token) || null; }
function confirmByToken(token, input) {
  const q = getByConfirmToken(token);
  if (!q) return { ok: false, code: 'CONFIRM_NOT_FOUND', msg: '确认链接无效' };
  if (!q.sendable || q.status !== 'READY') return { ok: false, code: 'QUOTE_NOT_SENDABLE', msg: '这份报价还不是可发送状态，不能确认' };
  if (q.confirmExpiresAt && Date.parse(q.confirmExpiresAt) < Date.now()) return { ok: false, code: 'CONFIRM_EXPIRED', msg: '确认链接已过期' };
  return recordAcceptance(q.owner, Object.assign({}, input, { quoteId: q.quoteId, quoteVersion: q.version, buyer: input.buyer || '买方', evidence: input.evidence || [] }));
}
function getQuote(owner, id) { return (db.load().quotes || []).find((q) => q.owner === owner && (q.id === id || q.quoteId === id)) || null; }

function addRefs(owner, refs) {
  const list = (Array.isArray(refs) ? refs : []).map((r, i) => Object.assign({}, r, { id: r.id || ('ref-' + Date.now().toString(36) + '-' + i), owner, createdAt: new Date().toISOString() }));
  const d = db.load(); d.refs = (d.refs || []).concat(list); db.save(d);
  return { ok: true, refs: list };
}
function listRefs(owner) { return byOwner(db.load().refs, owner); }

function changeImpact(owner, input) {
  const d = db.load();
  const auto = []
    .concat((d.quotes || []).filter((q) => q.owner === owner).map((q) => ({ id: q.id, type: 'quote', productId: q.productId, status: 'draft' })))
    .concat((d.orders || []).filter((o) => o.owner === owner).map((o) => ({ id: o.id, type: 'order', productId: o.productId || null, status: 'fulfilled' })));
  const refs = Array.isArray(input.refs) ? input.refs : byOwner(d.refs, owner).concat(auto);
  const r = core.changeImpact(Object.assign({}, input, { refs }));
  return { ok: true, impact: r };
}

function recordAcceptance(owner, input) {
  if (!input.quoteId) return { ok: false, code: 'QUOTE_REQUIRED', msg: '接受记录必须绑定报价编号' };
  const quote = getQuote(owner, input.quoteId);
  if (!quote) return { ok: false, code: 'QUOTE_NOT_FOUND', msg: '报价不存在或不属于当前账号' };
  if (input.decision === 'accept') {
    const already = (db.load().acceptances || []).find((a) => a.owner === owner && a.quoteId === quote.quoteId && a.quoteVersion === (Number(input.quoteVersion) || quote.version) && a.decision === 'accept');
    if (already) return { ok: false, code: 'ALREADY_ACCEPTED', msg: '这个报价版本已经被接受，不能重复接受' };
  }
  const r = core.recordAcceptance(Object.assign({}, input, { quote }));
  if (!r.ok) return r;
  const d = db.load();
  if (r.record.decision === 'accept') {
    d.quotes.forEach((q) => {
      if (q.owner === owner && q.quoteId === quote.quoteId && q.version === quote.version) {
        q.locked = true; q.lockedAt = new Date().toISOString();
      }
    });
  }
  d.acceptances.push(stamp(r.record, owner)); db.save(d);
  if (r.record.decision === 'accept') require('./growth-service').addEvent(owner, { type: 'accepted', productId: quote.productId, quoteId: quote.quoteId, source: 'system:flow' });
  return Object.assign({}, r, { record: stamp(r.record, owner) });
}
function listAcceptances(owner) { return byOwner(db.load().acceptances, owner); }

function orderResult(owner, input) {
  const r = core.orderResult(input);
  if (!r.ok) return r;
  const rec = stamp(Object.assign({ id: 'ord-' + Date.now().toString(36), productId: input.productId || null }, r), owner);
  const d = db.load(); d.orders.push(rec); db.save(d);
  require('./growth-service').addEvent(owner, { type: 'order', productId: rec.productId, quoteId: input.quoteId || null, source: 'system:flow' });
  return { ok: true, order: rec };
}
function listOrders(owner) { return byOwner(db.load().orders, owner); }

module.exports = {
  createProduct, listProducts, getProduct,
  createInquiry, listInquiries, getInquiry,
  createQuote, listQuotes, getQuote, getByConfirmToken, confirmByToken,
  addRefs, listRefs, changeImpact, recordAcceptance, listAcceptances,
  orderResult, listOrders,
};
