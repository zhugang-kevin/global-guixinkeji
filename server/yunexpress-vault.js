// ============================================================
// yunexpress-vault.js — 云途物流开放平台凭证本地加密库
// ------------------------------------------------------------
// 每个商家只保存自己的 environment / appId / appSecret / sourceKey
// 以及可选默认发件人；appSecret 与 sourceKey 使用 AES-256-GCM 加密落盘，
// 接口永不回传明文；不同商家严格隔离，同一应用凭证不可跨商家重复绑定。
// ============================================================
'use strict';
const crypto = require('crypto');
const store = require('./store');
const pii = require('./pii-crypto');

const FILE = 'yunexpress_credentials.json';
const ENVIRONMENTS = ['sandbox', 'production'];
const SENDER_STRING_KEYS = [
  'first_name', 'last_name', 'company', 'country_code', 'province', 'city',
  'postal_code', 'phone_number', 'email', 'certificate_code', 'certificate_type',
  'usci_code', 'house_number'
];

function trim(v) { return v === undefined || v === null ? '' : String(v).trim(); }
function hasUnsafe(v) { return /[<>\u0000-\u001f\u007f]/.test(v === undefined || v === null ? '' : String(v)); }
function ownerKey(owner) { return trim(owner).toLowerCase(); }
function loadAll() {
  const raw = store.load(FILE, {});
  return (raw && typeof raw === 'object' && !Array.isArray(raw)) ? raw : {};
}
function saveAll(d) { store.save(FILE, d, { redaction: true }); }
function validEnv(v) { return ENVIRONMENTS.includes(trim(v).toLowerCase()); }
function maskValue(v) {
  const s = trim(v);
  if (!s) return '';
  if (s.length <= 6) return '***';
  return s.slice(0, 3) + '***' + s.slice(-3);
}
function accountFingerprint(environment, appId, sourceKey) {
  return crypto.createHash('sha256').update([trim(environment).toLowerCase(), trim(appId), trim(sourceKey)].join('|'), 'utf8').digest('hex');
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
function safeView(rec) {
  if (!rec) return { configured: false };
  let sender = null;
  if (rec.defaultSenderEnc) {
    try { sender = JSON.parse(pii.decryptText(rec.defaultSenderEnc)); } catch (e) { sender = null; }
  }
  return {
    configured: true,
    environment: rec.environment,
    appId: rec.appId,
    sourceKeyMasked: rec.sourceKeyPreview || maskValue(rec.sourceKey),
    hasAppSecret: !!rec.appSecretEnc,
    hasSourceKey: !!rec.sourceKeyEnc,
    defaultSender: sender,
    updatedAt: rec.updatedAt || ''
  };
}
function getMasked(owner) {
  const key = ownerKey(owner);
  if (!key) return { ok: true, configured: false };
  const rec = loadAll()[key];
  return Object.assign({ ok: true }, safeView(rec));
}
function save(owner, input) {
  const key = ownerKey(owner);
  if (!key) return { ok: false, code: 'OWNER_REQUIRED', msg: '缺少当前账号' };
  const b = input || {};
  const all = loadAll();
  const prev = all[key];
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
  const fp = accountFingerprint(environment, appId, sourceKey);
  for (const k of Object.keys(all)) {
    if (k === key) continue;
    const r = all[k];
    if (r && r.accountFingerprint === fp) {
      return { ok: false, code: 'INVALID', msg: '该环境、appId 与 sourceKey 已绑定其他商家账号，不能重复配置' };
    }
  }
  let senderEnc = prev ? prev.defaultSenderEnc : '';
  if (Object.prototype.hasOwnProperty.call(b, 'defaultSender')) {
    const cleaned = sanitizeSender(b.defaultSender);
    if (cleaned && cleaned.error) return { ok: false, code: 'INVALID', msg: cleaned.error };
    senderEnc = cleaned ? pii.encryptText(JSON.stringify(cleaned)) : '';
  }
  const rec = {
    owner: key,
    environment,
    appId,
    accountFingerprint: fp,
    sourceKeyEnc: newSourceKey ? pii.encryptText(sourceKey) : (prev && prev.sourceKeyEnc),
    appSecretEnc: newAppSecret ? pii.encryptText(newAppSecret) : (prev && prev.appSecretEnc),
    defaultSenderEnc: senderEnc,
    sourceKeyPreview: maskValue(sourceKey),
    createdAt: (prev && prev.createdAt) || new Date().toISOString(),
    updatedAt: new Date().toISOString()
  };
  all[key] = rec;
  saveAll(all);
  return { ok: true, credentials: safeView(rec), note: '云途凭证已加密保存；appSecret 与 sourceKey 不会再次显示，也不会进入前端或日志。' };
}
function resolve(owner) {
  const key = ownerKey(owner);
  if (!key) return null;
  const rec = loadAll()[key];
  if (!rec || !rec.appSecretEnc || !rec.sourceKeyEnc) return null;
  try {
    let defaultSender = null;
    if (rec.defaultSenderEnc) {
      try { defaultSender = JSON.parse(pii.decryptText(rec.defaultSenderEnc)); } catch (e) { defaultSender = null; }
    }
    return {
      owner: key,
      environment: rec.environment,
      appId: rec.appId,
      appSecret: pii.decryptText(rec.appSecretEnc),
      sourceKey: pii.decryptText(rec.sourceKeyEnc),
      defaultSender
    };
  } catch (e) { return null; }
}
function remove(owner) {
  const key = ownerKey(owner);
  if (!key) return { ok: false, code: 'OWNER_REQUIRED' };
  const d = loadAll();
  if (!d[key]) return { ok: true, removed: 0 };
  delete d[key];
  saveAll(d);
  return { ok: true, removed: 1 };
}

module.exports = { FILE, ENVIRONMENTS, SENDER_STRING_KEYS, getMasked, save, resolve, remove, maskValue, accountFingerprint };
