'use strict';
/* 商家确认无人值守后的批量自动上架。
   - 默认仍走纯草稿；只有商家显式 confirmed 且店铺已开启 shopifyAutoPublish 才能自动发布；
   - 每个商品先过字段/价格/图片/规则红线检查，再生成带 automation 标记的签收记录并入 Shopify 队列；
   - 任意商品校验失败只影响自身，不伪造成功；内容变动后旧自动签收按 contentHash 自动失效。 */
const listingCore = require('./listing-core');
const storeCore = require('./store-core');
const signoff = require('./signoff-core');
const shopifyAuto = require('./shopify-auto');
const rulepacks = require('./rulepack-core');
const photoWorkflow = require('./photo-workflow');

const MAX_BATCH = 50;

function clean(v) { return String(v == null ? '' : v).trim(); }
function len(v) { return Array.from(clean(v)).length; }

async function runBatch(owner, input, deps) {
  const b = input || {};
  const d = Object.assign({
    listing: listingCore, store: storeCore, signoff, autoEnqueue: (o, id) => shopifyAuto.autoEnqueue(o, id),
    rulepacks
  }, deps || {});
  if (b.confirmed !== true) return { ok: false, code: 'CONFIRM_REQUIRED', msg: '批量自动上架必须由商家明确确认，请在页面勾选确认后再提交' };
  if (!Array.isArray(b.listingIds) || !b.listingIds.length) return { ok: false, code: 'EMPTY_SELECTION', msg: '请选择至少一个要处理的商品' };
  const ids = Array.from(new Set(b.listingIds.map(x => String(x || '').trim()).filter(Boolean)));
  if (!ids.length) return { ok: false, code: 'EMPTY_SELECTION', msg: '请选择至少一个要处理的商品' };
  if (ids.length > MAX_BATCH) return { ok: false, code: 'BATCH_TOO_LARGE', msg: '单次最多处理 ' + MAX_BATCH + ' 个商品，请分批执行' };
  const store = d.store.get(String(b.storeId || '').trim(), owner);
  if (!store || store.platform !== 'Shopify' || store.status !== 'active') return { ok: false, code: 'SHOPIFY_STORE_REQUIRED', msg: '请选择本账号营业中的 Shopify 店铺' };
  const publish = b.publish !== false;
  if (publish && store.shopifyAutoPublish !== true) {
    return { ok: false, code: 'AUTO_PUBLISH_NOT_ENABLED', msg: '店铺尚未开启“上传并对买家发布”。请到我的店铺把上架方式改为自动发布并保存，或改为仅自动提交草稿。' };
  }
  const packInfo = d.rulepacks && d.rulepacks.packForOwner ? d.rulepacks.packForOwner(owner) : { pack: null };
  const ruleId = clean(b.ruleId).slice(0, 80) || 'batch-auto-publish';
  const results = [];
  let queued = 0, failed = 0;
  for (const id of ids) {
    const L = d.listing.get(id, owner);
    const fail = (code, msg) => { failed++; results.push({ id, ok: false, code, msg }); };
    if (!L) { fail('NOT_FOUND', '商品不存在'); continue; }
    if (L.platform !== 'Shopify') { fail('NOT_SHOPIFY', '只有 Shopify 商品可以自动上架'); continue; }
    if (L.storeId && String(L.storeId) !== String(store.id)) { fail('SHOPIFY_STORE_MISMATCH', '商品不属于当前选择的店铺'); continue; }
    if (!L.storeId) {
      // 未归店商品不能自动上架；要求先绑定店铺，避免把商品发错店。
      fail('SHOPIFY_STORE_REQUIRED', '商品还没有归到当前店铺，请先保存归属后再自动上架'); continue;
    }
    if (L.source === photoWorkflow.sourceName) { fail('PHOTO_REQUIRES_MANUAL', '原图建品需要先核对图片与店铺授权，不能直接无人值守发布'); continue; }
    if (len(L.title) < 5 || len(L.title) > 140) { fail('TITLE_INVALID', '商品标题需要 5-140 个字符'); continue; }
    if (len(L.desc) < 10) { fail('DESCRIPTION_REQUIRED', '商品描述不足，不能自动发布'); continue; }
    const price = Number(L.priceUsd !== undefined && L.priceUsd !== null && L.priceUsd !== '' ? L.priceUsd : L.price);
    if (!Number.isFinite(price) || price <= 0) { fail('PRICE_INVALID', '商品需要大于 0 的美元售价'); continue; }
    if (!Array.isArray(L.shopifyImages) || !L.shopifyImages.length) { fail('IMAGE_REQUIRED', '自动发布至少需要一张商品图片'); continue; }
    let scan;
    try { scan = d.rulepacks.scanFields(packInfo.pack, L); }
    catch { scan = { block: true, hits: ['SCAN_FAILED'] }; }
    if (scan && scan.block) { fail('BLOCKED', '商品命中规则红线：' + ((scan.hits || []).join('、') || '请先修改内容')); continue; }
    const cfg = shopifyAuto.resolveConfig(L, store);
    if (!cfg.ok) { fail(cfg.code || 'SHOPIFY_CONFIG_INVALID', cfg.msg || '店铺或商品配置不完整'); continue; }
    const approval = d.signoff.autoApprove(owner, L, L.id, { confirmed: true, ruleId, checks: ['fields', 'price', 'images', 'rulepack'] });
    if (!approval || !approval.ok) { fail(approval && approval.code || 'AUTO_APPROVE_FAILED', approval && approval.msg || '自动签收失败'); continue; }
    let enq;
    try { enq = await d.autoEnqueue(owner, L.id, d.autoDeps); }
    catch (e) { fail('SHOPIFY_ENQUEUE_FAILED', String(e && e.message || e).slice(0, 160)); continue; }
    if (!enq || !enq.ok) { fail(enq && enq.code || 'SHOPIFY_ENQUEUE_FAILED', enq && enq.msg || '提交 Shopify 任务失败'); continue; }
    queued++;
    results.push({ id, ok: true, jobId: enq.job && enq.job.id || null, handle: enq.handle || cfg.handle, publish: publish && cfg.product.autoPublish === true });
  }
  return {
    ok: true, queued, failed, total: ids.length, publish,
    results,
    note: publish ? '已按商家确认提交自动发布队列；最终是否可见取决于 Shopify 执行结果和店铺渠道，请查看任务状态。' : '已按商家确认提交自动草稿队列；未向买家发布。'
  };
}

module.exports = { runBatch, MAX_BATCH };
