// ============================================================
// carrier-integrations.js — 平台级货代物流通道接入配置（加密）
// ------------------------------------------------------------
// 服务平台统一接入货代开放平台（当前：云途），凭证归平台所有、
// 加密保存在平台配置中，所有入驻商家共享该物流通道；
// 商家的运单、轨迹、报价使用记录仍按商家 owner 严格隔离。
// 后续新增 4PX / 燕文等货代时，在 PROVIDERS 注册并接对应适配器。
// ============================================================
'use strict';
const crypto = require('crypto');
const store = require('./store');
const pii = require('./pii-crypto');

const FILE = 'carrier_integrations.json';
const ENVIRONMENTS = ['sandbox', 'production'];
const SENDER_STRING_KEYS = [
  'first_name', 'last_name', 'company', 'country_code', 'province', 'city',
  'postal_code', 'phone_number', 'email', 'certificate_code', 'certificate_type',
  'usci_code', 'house_number'
];
const PROVIDERS = {
  yunexpress: {
    id: 'yunexpress',
    name: '云途物流',
    vendor: '云途开放平台',
    implemented: true,
    note: '平台统一接入的云途开放平台官方物流服务，适用于全部入驻商家'
  }
};

function trim(v) { return v === undefined || v === null ? '' : String(v).trim(); }
function hasUnsafe(v) { return /[<>\u0000-\u001f\u007f]/.test(v === undefined || v === null ? '' : String(v)); }
function providerOf(id) { return PROVIDERS[trim(id || 'yunexpress').toLowerCase()] || null; }
function loadAll() {
  const raw = store.load(FILE, { providers: {} });
  if (!raw || typeof raw !== 'object') return { providers: {} };
  if (raw.providers && typeof raw.providers === 'object') return raw;
  return { providers: raw };
}
function saveAll(d) { store.save(FILE, d, { redaction: true }); }
function validEnv(v) { return ENVIRONMENTS.includes(trim(v).toLowerCase()); }
function maskValue(v) {
  const s = trim(v);
  if (!s) return '';
  if (s.length <= 6) return '***';
  return s.slice(0, 3) + '***' + s.slice(-3);
}
function sanitizeSender(s) {
  if (s === undefined || s === null) return null;
  if (typeof s !== 'object' || Array.isArray(s)) return { error: '默认发件人必须是对象' };
  const out = {};
  for (const k of SENDER_STRING_KEYS) {
    if (s[k] === undefined || s[k] === null) continue;
    const v = trim(s[k]);
    if (!v) continue;
    if (v.length > 200 || hasUnsafe(v)) return { error: '默认发件人 ' + k + ' 不合法（最多 200 位且不含 < > 或控制字符）' };
    out[k] = v;
  }
  if (s.address_lines !== undefined) {
    const arr = Array.isArray(s.address_lines) ? s.address_lines : [s.address_lines];
    const lines = [];
    for (const line of arr) {
      const v = trim(line);
      if (!v) continue;
      if (v.length > 200 || hasUnsafe(v)) return { error: '默认发件人 address_lines 不合法' };
      lines.push(v);
    }
    if (lines.length > 3) return { error: '默认发件人地址最多 3 行' };
    if (lines.length) out.address_lines = lines;
  }
  return Object.keys(out).length ? out : null;
}
function safeView(rec, meta) {
  const p = (meta && meta.provider) || null;
  if (!rec) return {
    configured: false, platformManaged: true,
    providerId: p ? p.id : 'yunexpress', providerName: p ? p.name : '云途物流'
  };
  let sender = null;
  if (rec.defaultSenderEnc) {
    try { sender = JSON.parse(pii.decryptText(rec.defaultSenderEnc)); } catch (e) { sender = null; }
  }
  return {
    configured: true,
    platformManaged: true,
    providerId: p ? p.id : 'yunexpress',
    providerName: p ? p.name : '云途物流',
    environment: rec.environment,
    appId: rec.appId,
    sourceKeyMasked: rec.sourceKeyPreview || maskValue(rec.sourceKey),
    hasAppSecret: !!rec.appSecretEnc,
    hasSourceKey: !!rec.sourceKeyEnc,
    defaultSender: sender,
    verified: !!(rec.verifiedAt && rec.verifiedEnvironment === rec.environment),
    verifiedAt: (rec.verifiedAt && rec.verifiedEnvironment === rec.environment) ? rec.verifiedAt : '',
    verifiedBy: (rec.verifiedAt && rec.verifiedEnvironment === rec.environment) ? (rec.verifiedBy || '') : '',
    updatedBy: rec.updatedBy || '',
    updatedAt: rec.updatedAt || ''
  };
}
function getMasked(providerId) {
  const p = providerOf(providerId);
  if (!p) return { ok: true, configured: false, platformManaged: true, providerId: trim(providerId), providerName: '' };
  const rec = loadAll().providers[p.id];
  return Object.assign({ ok: true }, safeView(rec, { provider: p }));
}
function listMasked() {
  return {
    ok: true,
    providers: Object.keys(PROVIDERS).map(id => {
      const p = PROVIDERS[id];
      const rec = loadAll().providers[id];
      return Object.assign({ id: p.id, implemented: p.implemented, note: p.note }, safeView(rec, { provider: p }));
    })
  };
}
function save(providerId, input, meta) {
  const p = providerOf(providerId);
  if (!p) return { ok: false, code: 'INVALID', msg: '不支持的物流服务商' };
  if (!p.implemented) return { ok: false, code: 'NOT_IMPLEMENTED', msg: p.name + ' 平台通道尚未接入，不能保存无效配置' };
  const b = input || {};
  const all = loadAll();
  const prev = all.providers[p.id];
  const environment = trim(b.environment || (prev && prev.environment) || 'sandbox').toLowerCase();
  if (!validEnv(environment)) return { ok: false, code: 'INVALID', msg: '环境只允许 sandbox 或 production' };
  const envChanged = !!(prev && prev.environment !== environment);
  const newSourceKey = trim(b.sourceKey);
  const newAppSecret = trim(b.appSecret);
  const appId = trim(b.appId) || (envChanged ? '' : ((prev && prev.appId) || ''));
  if (envChanged && (!trim(b.appId) || !newAppSecret)) {
    return { ok: false, code: 'INVALID', msg: '切换沙盒/生产环境时请重新填写该环境的 appId 与 appSecret，不能沿用另一环境的应用凭证' };
  }
  let sourceKey = newSourceKey;
  if (!sourceKey && prev && prev.sourceKeyEnc) {
    try { sourceKey = pii.decryptText(prev.sourceKeyEnc); } catch (e) { sourceKey = ''; }
  }
  if (!appId) return { ok: false, code: 'INVALID', msg: '请填写云途开放平台应用编号 appId' };
  if (appId.length > 128 || hasUnsafe(appId)) return { ok: false, code: 'INVALID', msg: 'appId 最多 128 位且不能包含 < > 或控制字符' };
  if (!sourceKey) return { ok: false, code: 'INVALID', msg: '请填写来源标识 sourceKey' };
  if (sourceKey.length > 256 || hasUnsafe(sourceKey)) return { ok: false, code: 'INVALID', msg: 'sourceKey 最多 256 位且不能包含 < > 或控制字符' };
  if (newAppSecret.length > 256) return { ok: false, code: 'INVALID', msg: '应用密钥 appSecret 长度不能超过 256 位' };
  if (newAppSecret && hasUnsafe(newAppSecret)) return { ok: false, code: 'INVALID', msg: '应用密钥 appSecret 不能包含 < > 或控制字符' };
  if (!newAppSecret && !(prev && prev.appSecretEnc)) return { ok: false, code: 'INVALID', msg: '请填写应用密钥 appSecret' };
  let senderEnc = prev ? prev.defaultSenderEnc : '';
  if (Object.prototype.hasOwnProperty.call(b, 'defaultSender')) {
    const cleaned = sanitizeSender(b.defaultSender);
    if (cleaned && cleaned.error) return { ok: false, code: 'INVALID', msg: cleaned.error };
    senderEnc = cleaned ? pii.encryptText(JSON.stringify(cleaned)) : '';
  }
  let prevSourceKey = '';
  let prevAppSecret = '';
  try { if (prev && prev.sourceKeyEnc) prevSourceKey = pii.decryptText(prev.sourceKeyEnc); } catch (e) { prevSourceKey = ''; }
  try { if (prev && prev.appSecretEnc) prevAppSecret = pii.decryptText(prev.appSecretEnc); } catch (e) { prevAppSecret = ''; }
  const credsChanged = !prev || envChanged || appId !== prev.appId || sourceKey !== prevSourceKey || (!!newAppSecret && newAppSecret !== prevAppSecret);
  const keepVerified = !credsChanged && prev && prev.verifiedAt && prev.verifiedEnvironment === environment;
  const rec = {
    provider: p.id,
    environment,
    appId,
    accountFingerprint: crypto.createHash('sha256').update([environment, appId, sourceKey].join('|'), 'utf8').digest('hex'),
    sourceKeyEnc: newSourceKey ? pii.encryptText(sourceKey) : (prev && prev.sourceKeyEnc),
    appSecretEnc: newAppSecret ? pii.encryptText(newAppSecret) : (prev && prev.appSecretEnc),
    defaultSenderEnc: senderEnc,
    sourceKeyPreview: maskValue(sourceKey),
    verifiedAt: keepVerified ? prev.verifiedAt : '',
    verifiedEnvironment: keepVerified ? prev.verifiedEnvironment : '',
    verifiedBy: keepVerified ? (prev.verifiedBy || '') : '',
    updatedBy: (meta && meta.actor) || (prev && prev.updatedBy) || 'platform',
    createdAt: (prev && prev.createdAt) || new Date().toISOString(),
    updatedAt: new Date().toISOString()
  };
  all.providers[p.id] = rec;
  saveAll(all);
  return {
    ok: true, provider: p.id,
    credentials: safeView(rec, { provider: p }),
    note: '平台级云途凭证已加密保存，将统一用于全部入驻商家；appSecret 与 sourceKey 不会回显，也不会进入日志。'
  };
}
function resolve(providerId) {
  const p = providerOf(providerId);
  if (!p) return null;
  const rec = loadAll().providers[p.id];
  if (!rec || !rec.appSecretEnc || !rec.sourceKeyEnc) return null;
  try {
    let defaultSender = null;
    if (rec.defaultSenderEnc) {
      try { defaultSender = JSON.parse(pii.decryptText(rec.defaultSenderEnc)); } catch (e) { defaultSender = null; }
    }
    return {
      provider: p.id,
      environment: rec.environment,
      appId: rec.appId,
      appSecret: pii.decryptText(rec.appSecretEnc),
      sourceKey: pii.decryptText(rec.sourceKeyEnc),
      defaultSender
    };
  } catch (e) { return null; }
}
function markVerified(providerId, meta) {
  const p = providerOf(providerId);
  if (!p) return { ok: false, code: 'INVALID', msg: '不支持的物流服务商' };
  const d = loadAll();
  const rec = d.providers[p.id];
  if (!rec) return { ok: false, code: 'NO_CREDENTIAL', msg: '尚未配置该物流通道' };
  const env = (meta && meta.environment) || rec.environment;
  if (env !== rec.environment) return { ok: false, code: 'INVALID', msg: '验证环境与当前配置环境不一致' };
  rec.verifiedAt = new Date().toISOString();
  rec.verifiedEnvironment = rec.environment;
  rec.verifiedBy = (meta && meta.actor) || 'platform';
  d.providers[p.id] = rec;
  saveAll(d);
  return { ok: true, verifiedAt: rec.verifiedAt };
}
function clearVerification(providerId) {
  const p = providerOf(providerId);
  if (!p) return { ok: false, code: 'INVALID', msg: '不支持的物流服务商' };
  const d = loadAll();
  const rec = d.providers[p.id];
  if (!rec) return { ok: true, cleared: false };
  rec.verifiedAt = '';
  rec.verifiedEnvironment = '';
  rec.verifiedBy = '';
  d.providers[p.id] = rec;
  saveAll(d);
  return { ok: true, cleared: true };
}
function remove(providerId) {
  const p = providerOf(providerId);
  if (!p) return { ok: false, code: 'INVALID', msg: '不支持的物流服务商' };
  const d = loadAll();
  if (!d.providers[p.id]) return { ok: true, removed: 0 };
  delete d.providers[p.id];
  saveAll(d);
  return { ok: true, removed: 1 };
}

module.exports = {
  FILE, ENVIRONMENTS, PROVIDERS, SENDER_STRING_KEYS,
  providerOf, getMasked, listMasked, save, resolve, remove, markVerified, clearVerification, maskValue
};
