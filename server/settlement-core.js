// ============================================================
// settlement-core.js — 结算结汇中台（钱回路对账）
// 业务回路：平台销售(Etsy/Amazon/Shopify) → 平台手续费 → 收款商(PingPong/万里汇)
//           → 外币净额 → 结汇(汇率) → 人民币 → 国内账户。
// 本模块做：结算单 CRUD、按平台/币种汇总、对账(期望回款 vs 实际回款)。
// 注：平台销售与收款商对账单的原始数据由用户录入/上传；本模块负责计算与核对。
// ============================================================
const store = require('./store');
const platforms = require('./platforms');
const storeCore = require('./store-core');
const FILE = 'settlements.json';

const ALL = '*';                 // ALL = 跨租户视图（仅平台主 Super Admin）

function loadAll() { return store.load(FILE, []); }
function saveAll(arr) { store.save(FILE, arr); }
// 可见性过滤：owner 为 undefined/'*' → 全部；否则仅该用户名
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
function list(owner) { return visible(owner); }
function nextId() { const a = loadAll(); return 'SET-' + (a.length + 1) + '-' + Date.now().toString(36); }

const PLATFORMS = platforms.PLATFORM_IDS;
const PROVIDERS = ['PingPong', '万里汇', 'PayPal', 'Other'];

function resolvePlatform(rec, owner, fallback) {
  const storeId = rec.storeId === undefined || rec.storeId === null ? '' : String(rec.storeId).trim();
  if (storeId) {
    const chk = storeCore.assertStore(storeId, owner);
    if (!chk.ok) return chk;
    return { ok: true, storeId, platform: chk.store.platform };
  }
  const raw = rec.platform === undefined || rec.platform === null || rec.platform === '' ? (fallback || '') : platforms.normalize(rec.platform);
  if (!raw) return { ok: true, storeId: '', platform: 'Other' };
  if (!platforms.isPlatform(raw)) return { ok: false, code: 'INVALID', msg: 'platform 不在支持清单内' };
  return { ok: true, storeId: '', platform: raw };
}

function addSettlement(rec, owner) {
  rec = rec || {};
  const own = resolvePlatform(rec, owner, 'Other');
  if (!own.ok) return own;
  const platform = own.platform;
  const provider = rec.paymentProvider === undefined || rec.paymentProvider === '' ? 'PingPong' : rec.paymentProvider;
  if (!PROVIDERS.includes(provider)) {
    return { ok: false, code: 'INVALID', msg: '收款方式只支持：' + PROVIDERS.join(' / ') };
  }
  const currency = (rec.currency || 'USD').toUpperCase();
  const gross = Number(rec.grossAmount);
  const pf = Number(rec.platformFee) || 0;
  const prf = Number(rec.providerFee) || 0;
  const fxRate = Number(rec.fxRate) || 0;
  const fxFeeRaw = Number(rec.fxFee) || 0;
  // NaN / Infinity / 负费率都会写坏派生金额（Infinity 经 JSON 落盘会变 null），
  // 不能靠 `|| 0` 静默吞掉。
  for (const [name, v] of [['grossAmount', gross], ['platformFee', pf], ['providerFee', prf], ['fxRate', fxRate], ['fxFee', fxFeeRaw]]) {
    if (!Number.isFinite(v)) return { ok: false, code: 'INVALID', msg: name + ' 必须是有限数值' };
  }
  if (gross < 0) return { ok: false, code: 'INVALID', msg: 'grossAmount 必须为非负数' };
  if (pf < 0 || prf < 0 || fxFeeRaw < 0) return { ok: false, code: 'INVALID', msg: '手续费不得为负数' };
  if (fxRate <= 0) return { ok: false, code: 'INVALID', msg: 'fxRate 必须为正数' };
  const netForeign = Math.round((gross - pf - prf) * 100) / 100;
  if (netForeign < 0) return { ok: false, code: 'INVALID', msg: '手续费合计超过销售总额' };
  const cnyAmount = Math.round(netForeign * fxRate * 100) / 100;
  const fxFee = Math.round(fxFeeRaw * 100) / 100;
  const cnyNet = Math.round((cnyAmount - fxFee) * 100) / 100;
  const r = {
    id: nextId(),
    owner: owner || 'unknown',
    storeId: own.storeId,
    date: rec.date || new Date().toISOString().slice(0, 10),
    orderNo: rec.orderNo || '',
    platform, currency, grossAmount: gross, platformFee: pf, paymentProvider: provider, providerFee: prf,
    netForeign, fxRate, cnyAmount, fxFee, cnyNet,
    domesticAccount: rec.domesticAccount || '',
    status: rec.status === 'reconciled' ? 'reconciled' : 'pending',
    note: rec.note || '',
    createdAt: new Date().toISOString()
  };
  const arr = loadAll(); arr.push(r); saveAll(arr);
  return { ok: true, settlement: r };
}

function get(id, owner) {
  const rec = loadAll().find(x => x.id === id);
  return canAccess(rec, owner) ? rec : null;
}
function update(id, patch, owner) {
  const arr = loadAll(); const i = arr.findIndex(x => x.id === id);
  if (i < 0) return { ok: false, code: 'NOT_FOUND', msg: '结算单不存在' };
  if (!canAccess(arr[i], owner)) return { ok: false, code: 'FORBIDDEN', msg: '无权操作他人结算单' };
  // 只允许改非派生字段；派生字段重新计算
  const r = arr[i];
  if (patch.date !== undefined) r.date = patch.date;
  if (patch.orderNo !== undefined) r.orderNo = patch.orderNo;
  if (patch.storeId !== undefined || patch.platform !== undefined) {
    const own = resolvePlatform({
      storeId: patch.storeId !== undefined ? patch.storeId : r.storeId,
      platform: patch.platform !== undefined ? patch.platform : r.platform
    }, owner, r.platform);
    if (!own.ok) return own;
    r.storeId = own.storeId;
    r.platform = own.platform;
  }
  if (patch.paymentProvider !== undefined) {
    if (!PROVIDERS.includes(patch.paymentProvider)) return { ok: false, code: 'INVALID', msg: '收款方式只支持：' + PROVIDERS.join(' / ') };
    r.paymentProvider = patch.paymentProvider;
  }
  if (patch.currency) r.currency = patch.currency.toUpperCase();
  // 更新路径同样要守数值边界：旧实现 `Number(x) || 0` 会把 Infinity/NaN 静默写成 0，
  // 进而把 cnyAmount 清零或写成 Infinity。先校验，再一次性赋值。
  const numericPatch = {};
  for (const k of ['grossAmount', 'platformFee', 'providerFee', 'fxRate', 'fxFee']) {
    if (patch[k] === undefined) continue;
    const v = Number(patch[k]);
    if (!Number.isFinite(v)) return { ok: false, code: 'INVALID', msg: k + ' 必须是有限数值' };
    if (k === 'fxRate' && v <= 0) return { ok: false, code: 'INVALID', msg: 'fxRate 必须为正数' };
    if (v < 0) return { ok: false, code: 'INVALID', msg: k + ' 不得为负数' };
    numericPatch[k] = v;
  }
  Object.assign(r, numericPatch);
  if (patch.domesticAccount !== undefined) r.domesticAccount = patch.domesticAccount;
  if (patch.note !== undefined) r.note = patch.note;
  if (patch.status === 'reconciled' || patch.status === 'pending') r.status = patch.status;
  const netForeign = Math.round((r.grossAmount - r.platformFee - r.providerFee) * 100) / 100;
  if (netForeign < 0) return { ok: false, code: 'INVALID', msg: '手续费合计超过销售总额' };
  r.netForeign = netForeign;
  r.cnyAmount = Math.round(r.netForeign * r.fxRate * 100) / 100;
  r.cnyNet = Math.round((r.cnyAmount - r.fxFee) * 100) / 100;
  arr[i] = r; saveAll(arr);
  return { ok: true, settlement: r };
}
function remove(id, owner) {
  const arr = loadAll(); const i = arr.findIndex(x => x.id === id);
  if (i < 0) return { ok: false, code: 'NOT_FOUND', msg: '结算单不存在' };
  if (!canAccess(arr[i], owner)) return { ok: false, code: 'FORBIDDEN', msg: '无权删除他人结算单' };
  arr.splice(i, 1); saveAll(arr); return { ok: true };
}

function inRange(d, from, to) { if (from && d < from) return false; if (to && d > to) return false; return true; }

function summarize(filter, owner) {
  filter = filter || {};
  let arr = visible(owner);
  if (filter.platform) arr = arr.filter(x => x.platform === filter.platform);
  if (filter.currency) arr = arr.filter(x => String(x.currency || '').toUpperCase() === String(filter.currency).trim().toUpperCase());
  if (filter.from || filter.to) arr = arr.filter(x => inRange(x.date, filter.from, filter.to));
  const byCurrency = {}; const byPlatform = {};
  for (const r of arr) {
    byCurrency[r.currency] = byCurrency[r.currency] || { count: 0, gross: 0, fee: 0, netForeign: 0, cnyNet: 0 };
    const c = byCurrency[r.currency];
    c.count++; c.gross += r.grossAmount; c.fee += r.platformFee + r.providerFee; c.netForeign += r.netForeign; c.cnyNet += r.cnyNet;
    byPlatform[r.platform] = byPlatform[r.platform] || { count: 0, cnyNet: 0 };
    byPlatform[r.platform].count++; byPlatform[r.platform].cnyNet += r.cnyNet;
  }
  return { ok: true, total: arr.length, byCurrency, byPlatform };
}

// 对账：按币种核对期望回款，不能把 USD、EUR 等不同币种的净额直接相加。
function reconcile(filter, owner) {
  filter = filter || {};
  const curFilter = filter.currency ? String(filter.currency).trim().toUpperCase() : '';
  const s = summarize(Object.assign({}, filter, curFilter ? { currency: curFilter } : {}), owner);
  const currencies = Object.keys(s.byCurrency || {});
  const expRaw = filter.expectedByCurrency && typeof filter.expectedByCurrency === 'object' ? filter.expectedByCurrency : null;
  if ((currencies.length > 1 && !curFilter) || expRaw) {
    const rows = {};
    let matchedAll = true;
    for (const cur of currencies) {
      const net = Math.round((s.byCurrency[cur].netForeign || 0) * 100) / 100;
      const rawExp = expRaw ? expRaw[cur] : null;
      const exp = rawExp === undefined || rawExp === null || rawExp === '' ? NaN : Number(rawExp);
      const hasExp = Number.isFinite(exp);
      const variance = hasExp ? Math.round((net - exp) * 100) / 100 : null;
      const matched = hasExp ? Math.abs(variance) < 0.01 : null;
      if (matched === false) matchedAll = false;
      rows[cur] = { netForeign: net, expectedForeign: hasExp ? exp : null, variance, matched };
    }
    const anyExp = Object.values(rows).some(r => r.expectedForeign !== null);
    return {
      ok: true, count: s.total, multiCurrency: true, currency: curFilter || null,
      actualNetForeign: null, expectedForeign: null, variance: null,
      matched: anyExp && currencies.every(c => rows[c].matched === true) ? true : (anyExp ? false : null),
      byCurrency: s.byCurrency, currencies: rows,
      msg: '存在多种币种，不能把不同币种净额直接相加；请按币种查看差异' + (expRaw ? '，或使用 expectedByCurrency 逐币种填写期望值' : '')
    };
  }
  const actual = Math.round(currencies.reduce((a, k) => a + (s.byCurrency[k].netForeign || 0), 0) * 100) / 100;
  const exp = Number(filter.expectedForeign);
  const hasExp = filter.expectedForeign !== undefined && filter.expectedForeign !== null && filter.expectedForeign !== '' && Number.isFinite(exp);
  const variance = hasExp ? Math.round((actual - exp) * 100) / 100 : null;
  return {
    ok: true,
    count: s.total,
    multiCurrency: false,
    currency: curFilter || (currencies[0] || null),
    actualNetForeign: actual,
    expectedForeign: hasExp ? exp : null,
    variance,
    matched: hasExp ? Math.abs(variance) < 0.01 : null,
    byCurrency: s.byCurrency
  };
}

module.exports = { addSettlement, get, update, remove, list, summarize, reconcile, PLATFORMS, PROVIDERS, FILE, ALL };
