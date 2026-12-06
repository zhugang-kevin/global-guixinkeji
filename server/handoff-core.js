'use strict';
// ============================================================
// handoff-core.js — 交付包（Handoff Pack）
// ------------------------------------------------------------
// 为什么需要：本系统刻意不接平台 / 货代 / 报关 API（无可信凭证时不伪造对接），
// 那么唯一能真正落到业务里的产物，就是「可被别人执行的文件」。
// 本模块把某个 Listing 及其关联的报关清单、HS 参考、物流报价、结算单、红线报告
// 打成一份**快照**（生成后不随源数据变化），每个部件带 sha256，并在包内显式声明：
//   verified=false / officialReceipt=false / 未调用任何外部 API / 缺失部件及原因。
//
// 设计红线（与全项目反假象门禁一致）：
//   1. 绝不把「本地生成」说成「官方回执」；报关清单只是待申报数据。
//   2. 绝不把占位费率、示例模板、人工导入当成已核验真实报价。
//   3. 缺失的部件必须写进 missing[] 并说明原因，不能静默省略。
//   4. 快照不可变：源 Listing 后续被改，已生成的包内容不变（测试有断言）。
//   5. 严格按 owner 隔离；读用 scope，写用实际操作账号。
// 零依赖（只用 Node 内置 crypto）。
// ============================================================
const crypto = require('crypto');
const store = require('./store');
const listing = require('./listing-core');
const customs = require('./customs-core');
const settlement = require('./settlement-core');
const logistics = require('./logistics-core');
const rulepacks = require('./rulepack-core');
const signoff = require('./signoff-core');

const FILE = 'handoff_packs.json';
const ALL = '*';                       // 平台主跨租户视图
const VERSION = 1;

function loadAll() { return store.load(FILE, []); }
function saveAll(arr) { store.save(FILE, arr); }

function visible(owner) {
  const arr = loadAll();
  if (!owner || owner === ALL) return arr;
  return arr.filter(x => x.owner === owner);
}
function canAccess(rec, owner) {
  if (!rec) return false;
  if (!owner || owner === ALL) return true;
  return rec.owner === owner;
}
function nextId() {
  return 'HOF-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 6);
}
function sha256(s) {
  return crypto.createHash('sha256').update(String(s), 'utf8').digest('hex');
}

// 一个部件 = 文件名 + MIME + 内容 + 长度 + 摘要。
// 摘要在这里算一次；读取时再算一次比对，任何篡改都会暴露。
function part(name, mime, content) {
  const text = String(content === undefined || content === null ? '' : content);
  return {
    name, mime,
    bytes: Buffer.byteLength(text, 'utf8'),
    sha256: sha256(text),
    content: text
  };
}

function summarizePack(p) {
  return {
    id: p.id, owner: p.owner, version: p.version, createdAt: p.createdAt,
    listingId: p.listingId, listingTitle: p.listingSnapshot ? p.listingSnapshot.title : '',
    rulepackId: p.rulepack ? p.rulepack.id : null,
    fileCount: (p.files || []).length,
    totalBytes: p.totalBytes || 0,
    missing: (p.missing || []).map(m => ({ part: m.part, code: m.code })),
    honest: p.honest,
    delivery: p.delivery ? {
      label: p.delivery.label, status: p.delivery.status, locked: p.delivery.locked,
      lockReason: p.delivery.lockReason, contentHash: p.delivery.contentHash,
      reviewer: p.delivery.reviewer, ownerSign: p.delivery.ownerSign
    } : null
  };
}

function list(owner) {
  return visible(owner).map(summarizePack).sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
}

// 读取时自校验完整性：不是「存了就算对」，而是每次读都重算 sha256。
function get(id, viewer) {
  const rec = loadAll().find(x => x.id === id);
  if (!rec || !canAccess(rec, viewer)) return { ok: false, code: 'NOT_FOUND', msg: '交付包不存在' };
  const mismatches = [];
  for (const f of rec.files || []) {
    if (sha256(f.content) !== f.sha256) mismatches.push(f.name);
  }
  return {
    ok: true,
    pack: rec,
    integrity: {
      ok: mismatches.length === 0,
      checked: (rec.files || []).length,
      mismatches,
      note: mismatches.length ? '部件摘要与内容不一致，包已被修改或损坏，不得对外使用' : '全部部件 sha256 与内容一致'
    }
  };
}

function findCustomsBatch(L, owner, orderNo) {
  const batches = customs.list(owner);
  for (const b of batches) {
    for (const it of b.items || []) {
      if (it.sku && it.sku === L.id) return b;
      if (orderNo && it.orderNo && it.orderNo === orderNo) return b;
      if (L.orderNo && it.orderNo && it.orderNo === L.orderNo) return b;
    }
  }
  return null;
}

function buildReadme(p) {
  const lines = [];
  lines.push('交付包 ' + p.id + '  v' + p.version);
  lines.push('生成时间：' + p.createdAt);
  lines.push('生成账号：' + p.owner);
  lines.push('来源：本地系统生成，未调用任何外部平台 / 货代 / 收款商 / 海关接口');
  lines.push('验收状态：' + p.delivery.label + '（' + p.delivery.reason + '）');
  lines.push('内容核对码：' + p.delivery.contentHash);
  lines.push('');
  lines.push('【验收状态】');
  lines.push('- 交付标签：' + p.delivery.label);
  lines.push('- 审稿人：' + (p.delivery.reviewer || '未签') + ' / 项目负责人：' + (p.delivery.ownerSign || '未签'));
  lines.push('- 状态说明：' + p.delivery.status + ' — ' + p.delivery.reason);
  if (p.delivery.locked) {
    lines.push('- **本包未通过双签，只能作为草稿使用，不得对外交付 / 上架 / 申报。**');
  } else {
    lines.push('- 双签齐全，且内容核对码与签收记录一致；源内容再改会生成新核对码，本包随之失效。');
  }
  lines.push('');
  lines.push('【这份包是什么】');
  lines.push('把一条 Listing 及其能关联到的后台作业产物固定成一份快照，便于交给外部角色执行。');
  lines.push('快照生成后不随源数据变化；源数据后续改动不会改写本包。');
  lines.push('');
  lines.push('【能交给谁】');
  lines.push('- 报关行 / 外综服：02 清单、03 报关要素');
  lines.push('- 货代：03 报关要素、04 运价');
  lines.push('- 平台运营 / 代运营：01 Listing 文案');
  lines.push('- 内部复盘：05 结算、06 红线报告');
  lines.push('');
  lines.push('【必须知道的限制】');
  lines.push('1. 所有部件 verified=false：系统无法核验外部规则、费率、汇率与官方回执，');
  lines.push('   请与报关行 / 货代 / 收款商书面确认后再用于申报或成本决策。');
  lines.push('2. 报关清单只是「待申报数据」，不是申报结果：officialReceipt=false，');
  lines.push('   没有海关回执号，也没有放行结论。');
  lines.push('3. 运价若标记 placeholder=true 或 source=manual-csv-import，说明是占位或人工导入，');
  lines.push('   不是货代实时报价，不能直接作为对外报价依据。');
  lines.push('4. 结算单来自人工录入 / 对账单导入，未与收款商接口核验。');
  lines.push('5. 红线报告只按当前规则包做静态词表判定，不代表平台审核结论；');
  lines.push('   规则包自身 verified=false，覆盖率以包内声明为准。');
  lines.push('6. 交付标签由服务端依据双签记录判定：只有「独立审稿人通过 + 项目负责人签收」');
  lines.push('   且内容核对码未变，才显示「已验收」；其余一律为「未验收版」或「禁止交付」。');
  lines.push('');
  lines.push('【缺失部件及原因】');
  if (!p.missing.length) {
    lines.push('（无）');
  } else {
    for (const m of p.missing) lines.push('- ' + m.part + '：' + m.code + ' — ' + m.reason);
  }
  lines.push('');
  lines.push('【文件清单（含 sha256，可用于核对是否被改动）】');
  for (const f of p.files) {
    lines.push(f.name + '  ' + f.bytes + ' bytes  sha256=' + f.sha256);
  }
  lines.push('');
  lines.push('【怎么用】');
  lines.push('把对应文件发给对应角色；对方如有修改，请回传新版并重新生成交付包，');
  lines.push('不要在旧包上直接改数字——那样会让摘要与内容不一致，包即失效。');
  return lines.join('\n');
}

function build(input, owner) {
  const b = input || {};
  const listingId = b.listingId === undefined || b.listingId === null ? '' : String(b.listingId).trim();
  if (!listingId) return { ok: false, code: 'INVALID', msg: 'listingId 必填' };

  const L = listing.get(listingId, owner);
  if (!L) return { ok: false, code: 'NOT_FOUND', msg: 'Listing 不存在或不属于当前账号' };

  const rp = rulepacks.packForOwner(owner);
  const pack = rp.pack;
  // 注意：scanFields 返回的是 { block, hits, wood } 对象，不是数组。
  // 早期实现按数组处理会让报告出现「clean=false 却没有任何命中项」的自相矛盾。
  const scan = rulepacks.scanFields(pack, L) || {};
  const hitList = Array.isArray(scan) ? scan : (Array.isArray(scan.hits) ? scan.hits : []);
  const blocked = !!(scan && scan.block);
  const woodHint = !!(scan && scan.wood);
  const suggestion = hitList.length ? rulepacks.suggestion(pack, hitList) : '';
  const orderNo = b.orderNo ? String(b.orderNo).trim() : (L.orderNo || '');

  // 交付锁：包能不能对外，不看是谁点导出，只看服务端的双签记录与内容核对码。
  const signState = signoff.statusFor(owner, L, L.id);
  const delivery = {
    label: blocked ? '禁止交付' : (signState.deliveryLocked ? '未验收版' : '已验收'),
    status: blocked ? '红线命中' : signState.label,
    locked: !!(blocked || signState.deliveryLocked),
    lockReason: blocked ? 'REDLINE_BLOCKED' : signState.lockReason,
    reason: blocked ? ('红线规则命中 ' + hitList.length + ' 项，禁止对外交付') : signState.reasonText,
    contentHash: signState.contentHash,
    recordId: signState.recordId || null,
    reviewer: signState.reviewer ? signState.reviewer.username : null,
    reviewerAt: signState.reviewer ? signState.reviewer.at : null,
    ownerSign: signState.ownerSign ? signState.ownerSign.username : null,
    ownerSignAt: signState.ownerSign ? signState.ownerSign.at : null
  };

  const files = [];
  const missing = [];

  // 01 Listing 快照（字段必须覆盖签收核对码的全部内容，否则对方看到的
  // 不是被签字的那一版）
  const snapshot = {
    id: L.id, title: L.title, desc: L.desc, tags: L.tags, type: L.type,
    material: L.material, craft: L.craft, priceUsd: L.priceUsd, weightKg: L.weightKg,
    size: L.size || '', use: L.use || '', region: L.region || '',
    bullets: L.bullets || [], facts: L.facts || null,
    destCountry: L.destCountry, status: L.status, orderNo: L.orderNo || '',
    createdAt: L.createdAt, updatedAt: L.updatedAt
  };
  files.push(part('01-listing.json', 'application/json', JSON.stringify({
    source: 'local-listing', verified: false,
    delivery: {
      label: delivery.label, status: delivery.status, locked: delivery.locked,
      reason: delivery.reason, contentHash: delivery.contentHash,
      reviewer: delivery.reviewer, reviewerAt: delivery.reviewerAt,
      ownerSign: delivery.ownerSign, ownerSignAt: delivery.ownerSignAt
    },
    note: 'Listing 文案与字段来自本地商品库，未与任何平台核对；标签与描述可能需按目标平台规则调整',
    listing: snapshot
  }, null, 2)));

  // 02 报关清单（仅在能关联到真实批次时生成）
  const batch = findCustomsBatch(L, owner, orderNo);
  let batchSummary = null;
  if (batch) {
    const mf = customs.generateManifest(batch.id, owner);
    if (mf.ok) {
      // 交付包里的 CSV 会被单独转发，所以免责声明必须写在文件里，
      // 不能只写在 README / JSON 里等对方去翻。
      files.push(part('02-customs-manifest.csv', 'text/csv',
        '# 待申报数据，非官方回执（officialReceipt=false）；请交报关行 / 单一窗口申报，正式结果以回执为准\n' + mf.csv));
      batchSummary = {
        id: batch.id, batchNo: batch.batchNo, declareType: batch.declareType,
        status: batch.status, totalQty: batch.totalQty, totalWeightKg: batch.totalWeightKg,
        totalAmountUsd: batch.totalAmountUsd, declarationSource: batch.declarationSource,
        officialReceipt: batch.officialReceipt, officialReceiptNo: batch.officialReceiptNo
      };
    } else {
      missing.push({ part: '02-customs-manifest.csv', code: mf.code || 'MANIFEST_FAILED', reason: mf.msg || '清单生成失败' });
    }
  } else {
    missing.push({
      part: '02-customs-manifest.csv', code: 'NO_CUSTOMS_BATCH',
      reason: '商品库里没有包含该 SKU / 订单号的报关批次；先在「9610 报关」建批次后再生成'
    });
  }

  // 03 报关要素（HS 参考 + 已知数量金额；明确标注未核验）
  const hs = rulepacks.hsRefFor(pack);
  files.push(part('03-customs-elements.json', 'application/json', JSON.stringify({
    verified: false,
    officialReceipt: false,
    hsVerified: false,
    packId: hs.packId,
    hsRefNote: hs.note,
    hsRef: hs.items,
    declareType: batch ? batch.declareType : null,
    declareTypeOptions: customs.DECLARE_TYPES,
    qty: batch ? batch.totalQty : null,
    netWeightKg: batch ? batch.totalWeightKg : (L.weightKg === null || L.weightKg === undefined ? null : Number(L.weightKg)),
    amountUsd: batch ? batch.totalAmountUsd : (L.priceUsd === null || L.priceUsd === undefined ? null : Number(L.priceUsd)),
    originRegion: (snapshot.material || '') ? '' : '',
    destCountry: L.destCountry || '',
    currency: 'USD',
    note: 'HS 编码只是录入参考，必须由报关行 / 税则确认；本系统未接单一窗口，不能据此申报'
  }, null, 2)));

  // 04 运价（有承运商+服务才计算；否则如实记录为什么没有）
  let quotePart;
  const carrier = b.carrier ? String(b.carrier).trim() : '';
  const service = b.service ? String(b.service).trim() : '';
  const w = Number(L.weightKg);
  if (carrier && service && Number.isFinite(w) && w > 0) {
    const q = logistics.quote({ carrier, service, weightKg: w, toCountry: L.destCountry });
    quotePart = Object.assign({ verified: false, externalApiUsed: false }, q, {
      note: q.ok
        ? '本地费率卡计算，未向货代实时询价；placeholder=true 时为占位费率，不得作为对外报价依据'
        : '该承运商 / 服务 / 目的国组合没有可用费率，未编造金额'
    });
  } else {
    quotePart = {
      ok: false, code: 'MISSING_CARRIER_OR_SERVICE', verified: false, externalApiUsed: false,
      msg: '未指定承运商与服务，或 Listing 缺重量，未计算运价',
      note: '本系统不自动猜承运商，也不编造运费；请填承运商+服务后重新生成，或直接向货代询价'
    };
    missing.push({
      part: '04-logistics-quote.json', code: 'MISSING_CARRIER_OR_SERVICE',
      reason: '未指定承运商与服务，或 Listing 缺重量（weightKg）'
    });
  }
  files.push(part('04-logistics-quote.json', 'application/json', JSON.stringify(quotePart, null, 2)));

  // 05 结算单（按订单号关联，未关联则不生成）
  const sets = settlement.list(owner).filter(s => {
    if (orderNo && s.orderNo === orderNo) return true;
    if (L.orderNo && s.orderNo === L.orderNo) return true;
    return false;
  });
  if (sets.length) {
    files.push(part('05-settlements.json', 'application/json', JSON.stringify({
      verified: false,
      note: '结算数据来自人工录入或对账单 CSV 导入，未与收款商接口核验；金额以收款商结汇单为准',
      count: sets.length,
      settlements: sets.map(s => ({
        id: s.id, date: s.date, orderNo: s.orderNo, platform: s.platform, currency: s.currency,
        grossAmount: s.grossAmount, platformFee: s.platformFee, paymentProvider: s.paymentProvider,
        providerFee: s.providerFee, netForeign: s.netForeign, fxRate: s.fxRate,
        cnyAmount: s.cnyAmount, fxFee: s.fxFee, cnyNet: s.cnyNet, status: s.status
      }))
    }, null, 2)));
  } else {
    missing.push({
      part: '05-settlements.json', code: 'NO_SETTLEMENT_MATCH',
      reason: orderNo ? ('没有订单号 ' + orderNo + ' 对应的结算单') : '该 Listing 没有关联订单号，无法匹配结算单'
    });
  }

  // 06 红线报告
  files.push(part('06-redline-report.json', 'application/json', JSON.stringify({
    packId: pack.id,
    packLabel: pack.label,
    packVerified: false,
    coverageNote: pack.coverage ? pack.coverage.note : '',
    hits: hitList,
    hitCount: hitList.length,
    blocked,
    woodHint,
    clean: hitList.length === 0 && !blocked,
    suggestion,
    note: '只按当前规则包的静态词表判定，不代表平台审核结论；「没命中」不等于「平台允许上架」'
  }, null, 2)));

  // 组装包体（README 最后生成，因为要列出其它部件的摘要）
  const prev = loadAll().filter(x => x.listingId === L.id && x.owner === owner);
  const packObj = {
    id: nextId(),
    owner,
    version: prev.length + 1,
    schemaVersion: VERSION,
    createdAt: new Date().toISOString(),
    listingId: L.id,
    listingSnapshot: snapshot,
    delivery,
    rulepack: {
      id: pack.id, label: pack.label, verified: false,
      coverageNote: pack.coverage ? pack.coverage.note : ''
    },
    customsBatch: batchSummary,
    files,
    missing,
    honest: {
      verified: false,
      officialReceipt: false,
      externalApiUsed: false,
      rulepackVerified: false,
      deliveryLocked: delivery.locked,
      note: '本地生成，未调用外部 API；所有部件均未与官方 / 服务商核验，不能当申报回执或对外报价依据；交付标签由服务端双签记录判定'
    },
    usage: delivery.locked
      ? '未通过「独立审稿 + 项目负责人签收」，只能内部流转；补签后重新生成才会变成已验收版'
      : '交报关行 / 货代 / 平台运营；对方修改后请回传并重新生成新版本'
  };
  packObj.files = [part('00-README.txt', 'text/plain', buildReadme(packObj))].concat(packObj.files);
  packObj.totalBytes = packObj.files.reduce((n, f) => n + f.bytes, 0);

  const arr = loadAll(); arr.push(packObj); saveAll(arr);
  return { ok: true, pack: packObj };
}

module.exports = {
  build, list, get, summarizePack, buildReadme, sha256,
  FILE, VERSION, ALL, visible, canAccess
};
