// ============================================================
// pingpong-instore-vault.js — PingPong 终端收单（云 MIS）凭证本地加密库
// ------------------------------------------------------------
// 每个商家只保存自己的 accId / clientId / secretKey 及默认终端信息；
// secretKey 使用 AES-256-GCM 加密落盘，接口永不回传明文；
// 不同 owner 严格隔离，不共用一个商户号，也不使用平台统一账号。
// ============================================================
'use strict';
const store = require('./store');
const pii = require('./pii-crypto');
const FILE = 'pingpong_instore_credentials.json';
const ENVIRONMENTS = ['sandbox', 'prod-fra', 'prod-sg', 'prod-us'];

function trim(v) { return v === undefined || v === null ? '' : String(v).trim(); }
function ownerKey(owner) { return trim(owner).toLowerCase(); }
function loadAll() {
  const raw = store.load(FILE, {});
  return (raw && typeof raw === 'object' && !Array.isArray(raw)) ? raw : {};
}
function saveAll(d) { store.save(FILE, d, { redaction: true }); }
function validEnv(v) { return ENVIRONMENTS.includes(trim(v).toLowerCase()); }

function safeView(rec) {
  if (!rec) return { configured: false };
  return {
    configured: true,
    environment: rec.environment,
    accId: rec.accId,
    clientId: rec.clientId,
    signType: rec.signType || 'SHA256',
    hasSecretKey: !!rec.secretKeyEnc,
    defaultDeviceSn: rec.defaultDeviceSn || '',
    defaultDeviceModel: rec.defaultDeviceModel || '',
    defaultCashierDeviceId: rec.defaultCashierDeviceId || '',
    defaultShopperIp: rec.defaultShopperIp || '',
    defaultTradeCountry: rec.defaultTradeCountry || '',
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
  const environment = trim(b.environment || 'sandbox').toLowerCase();
  if (!validEnv(environment)) return { ok: false, code: 'INVALID', msg: '环境只允许 sandbox / prod-fra / prod-sg / prod-us' };
  const accId = trim(b.accId);
  const clientId = trim(b.clientId);
  const secretKey = trim(b.secretKey);
  if (!accId) return { ok: false, code: 'INVALID', msg: '请填写 PingPong 终端 accId（店铺编号）' };
  if (accId.length > 64 || /[<>\u0000-\u001f\u007f]/.test(accId)) return { ok: false, code: 'INVALID', msg: 'accId 最多 64 位且不能包含 < > 或控制字符' };
  if (!clientId) return { ok: false, code: 'INVALID', msg: '请填写 PingPong 终端 clientId（商户号）' };
  if (clientId.length > 64 || /[<>\u0000-\u001f\u007f]/.test(clientId)) return { ok: false, code: 'INVALID', msg: 'clientId 最多 64 位且不能包含 < > 或控制字符' };
  if (secretKey.length > 256) return { ok: false, code: 'INVALID', msg: 'secretKey 长度不能超过 256 位' };
  const d = loadAll();
  const prev = d[key];
  for (const k of Object.keys(d)) {
    const rec = d[k];
    if (k !== key && rec && rec.accId === accId && rec.clientId === clientId) {
      return { ok: false, code: 'INVALID', msg: '该 accId / clientId 已绑定其他商家账号，不能重复配置；请核对终端商户归属' };
    }
  }
  if (!secretKey && !(prev && prev.secretKeyEnc)) return { ok: false, code: 'INVALID', msg: '请填写签名密钥 secretKey' };
  const signType = trim(b.signType || 'SHA256').toUpperCase();
  if (!['SHA256', 'MD5'].includes(signType)) return { ok: false, code: 'INVALID', msg: '签名方式只允许 SHA256 或 MD5（建议 SHA256）' };
  const pickDefault = (k) => (b[k] === undefined ? ((prev && prev[k]) || '') : b[k]);
  const defaultDeviceSn = trim(pickDefault('defaultDeviceSn'));
  const defaultDeviceModel = trim(pickDefault('defaultDeviceModel'));
  const defaultCashierDeviceId = trim(pickDefault('defaultCashierDeviceId'));
  const defaultShopperIp = trim(pickDefault('defaultShopperIp'));
  const defaultTradeCountry = trim(pickDefault('defaultTradeCountry')).toUpperCase();
  if (defaultDeviceSn.length > 64 || /[<>\u0000-\u001f\u007f]/.test(defaultDeviceSn)) return { ok: false, code: 'INVALID', msg: '默认设备序列号最多 64 位且不能包含 < > 或控制字符' };
  if (defaultDeviceModel.length > 64 || /[<>\u0000-\u001f\u007f]/.test(defaultDeviceModel)) return { ok: false, code: 'INVALID', msg: '默认设备型号最多 64 位且不能包含 < > 或控制字符' };
  if (/[<>\u0000-\u001f\u007f]/.test(defaultCashierDeviceId)) return { ok: false, code: 'INVALID', msg: '默认收银机编号不能包含 < > 或控制字符' };
  if (defaultTradeCountry && !/^[A-Z]{2}$/.test(defaultTradeCountry)) return { ok: false, code: 'INVALID', msg: '默认交易国家须为 ISO 二字码（例如 MY / US）' };
  const rec = {
    owner: key,
    environment, accId, clientId, signType,
    secretKeyEnc: secretKey ? pii.encryptText(secretKey) : prev.secretKeyEnc,
    defaultDeviceSn, defaultDeviceModel, defaultCashierDeviceId, defaultShopperIp, defaultTradeCountry,
    createdAt: (prev && prev.createdAt) || new Date().toISOString(),
    updatedAt: new Date().toISOString()
  };
  d[key] = rec;
  saveAll(d);
  return { ok: true, credentials: safeView(rec), note: '终端凭证已加密保存；secretKey 不会再次显示，也不会进入前端或日志。' };
}

function resolve(owner) {
  const key = ownerKey(owner);
  if (!key) return null;
  const rec = loadAll()[key];
  if (!rec || !rec.secretKeyEnc) return null;
  try {
    return {
      owner: key,
      environment: rec.environment,
      accId: rec.accId,
      clientId: rec.clientId,
      signType: rec.signType || 'SHA256',
      secretKey: pii.decryptText(rec.secretKeyEnc),
      defaultDeviceSn: rec.defaultDeviceSn || '',
      defaultDeviceModel: rec.defaultDeviceModel || '',
      defaultCashierDeviceId: rec.defaultCashierDeviceId || '',
      defaultShopperIp: rec.defaultShopperIp || '',
      defaultTradeCountry: rec.defaultTradeCountry || ''
    };
  } catch (e) { return null; }
}

// 异步通知验签需要根据 accId + clientId 找到对应商家密钥；不向前端暴露任何映射。
function findByMerchant(accId, clientId) {
  const a = trim(accId), c = trim(clientId);
  if (!a || !c) return null;
  const all = loadAll();
  for (const key of Object.keys(all)) {
    const rec = all[key];
    if (rec && rec.accId === a && rec.clientId === c) {
      try {
        return {
          owner: key, environment: rec.environment, accId: rec.accId, clientId: rec.clientId,
          signType: rec.signType || 'SHA256', secretKey: pii.decryptText(rec.secretKeyEnc)
        };
      } catch (e) { return null; }
    }
  }
  return null;
}

function countConfigured() {
  const all = loadAll();
  return Object.keys(all).filter(k => all[k] && all[k].secretKeyEnc).length;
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

module.exports = { FILE, ENVIRONMENTS, getMasked, save, resolve, findByMerchant, countConfigured, remove };
