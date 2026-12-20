// ============================================================
// customs-channel-config.js — 平台级单一窗口 / 报关通道加密配置
// ------------------------------------------------------------
// 平台负责人可在「平台管理 → 平台报关服务」统一配置单一窗口、
// 电子签名服务或报关行网关；敏感令牌使用 AES-256-GCM 加密保存，
// 不回显到前端或日志。未配置平台通道时，仍可回退到环境变量/手工导出。
// ============================================================
'use strict';
const store = require('./store');
const pii = require('./pii-crypto');

const FILE = 'customs_channel.json';
const MODES = ['manual', 'broker_http', 'single_window_http'];
const FORMATS = ['xml', 'json'];
const SIGNATURE_MODES = ['gateway', 'signer_http'];

function trim(v) { return v === undefined || v === null ? '' : String(v).trim(); }
function hasUnsafe(v) { return /[<>\u0000-\u001f\u007f]/.test(v === undefined || v === null ? '' : String(v)); }
function validUrl(v) { const s = trim(v); return /^https?:\/\/[^\s<>"']+$/i.test(s) && s.length <= 500; }
function validText(v, max) { const s = trim(v); return s.length <= max && !hasUnsafe(s); }
function validTimeout(v, fallback) { const n = Number(v); return Number.isFinite(n) && n >= 1000 && n <= 120000 ? Math.round(n) : fallback; }
function loadRecord() {
  const raw = store.load(FILE, {});
  return (raw && typeof raw === 'object' && !Array.isArray(raw) && raw.channel && typeof raw.channel === 'object') ? raw.channel : null;
}
function saveRecord(rec) { store.save(FILE, { channel: rec }, { redaction: true }); }

function safeView(rec) {
  if (!rec) return {
    configured: false, mode: 'manual', format: 'xml', signatureMode: 'gateway',
    hasBrokerToken: false, hasSingleWindowToken: false, hasSignerToken: false
  };
  return {
    configured: true,
    mode: rec.mode,
    format: rec.format || 'xml',
    signatureMode: rec.signatureMode || 'gateway',
    dxpId: rec.dxpId || '', copCode: rec.copCode || '', copName: rec.copName || '',
    brokerUrl: rec.brokerUrl || '', hasBrokerToken: !!rec.brokerTokenEnc, brokerTimeoutMs: rec.brokerTimeoutMs || 15000,
    singleWindowUrl: rec.singleWindowUrl || '', hasSingleWindowToken: !!rec.singleWindowTokenEnc, singleWindowTimeoutMs: rec.singleWindowTimeoutMs || 20000,
    signerUrl: rec.signerUrl || '', hasSignerToken: !!rec.signerTokenEnc,
    updatedBy: rec.updatedBy || '', updatedAt: rec.updatedAt || ''
  };
}
function getMasked() { return Object.assign({ ok: true }, safeView(loadRecord())); }

function save(input, meta) {
  const b = input || {};
  const prev = loadRecord();
  const mode = trim(b.mode || (prev && prev.mode) || 'manual').toLowerCase();
  if (!MODES.includes(mode)) return { ok: false, code: 'INVALID', msg: '报关通道模式只允许 manual / broker_http / single_window_http' };
  const format = trim(b.format || (prev && prev.format) || 'xml').toLowerCase();
  if (!FORMATS.includes(format)) return { ok: false, code: 'INVALID', msg: '报文格式只允许 xml 或 json' };
  const signatureMode = trim(b.signatureMode || (prev && prev.signatureMode) || 'gateway').toLowerCase();
  if (!SIGNATURE_MODES.includes(signatureMode)) return { ok: false, code: 'INVALID', msg: '签名方式只允许 gateway 或 signer_http' };
  const pick = (key, prevKey) => (b[key] !== undefined ? trim(b[key]) : trim(prev && prev[prevKey || key]));
  const dxpId = pick('dxpId');
  const copCode = pick('copCode');
  const copName = pick('copName');
  for (const [label, val] of [['dxpId', dxpId], ['copCode', copCode], ['copName', copName]]) {
    if (!validText(val, 120)) return { ok: false, code: 'INVALID', msg: label + ' 最多 120 位且不能包含不安全字符' };
  }
  const brokerUrl = pick('brokerUrl');
  const singleWindowUrl = pick('singleWindowUrl');
  const signerUrl = pick('signerUrl');
  for (const [label, val, present] of [['报关行网关地址', brokerUrl, b.brokerUrl !== undefined], ['单一窗口网关地址', singleWindowUrl, b.singleWindowUrl !== undefined], ['电子签名服务地址', signerUrl, b.signerUrl !== undefined]]) {
    if (present && trim(val) && !validUrl(val)) return { ok: false, code: 'INVALID', msg: label + ' 必须是 http/https 合法地址且最多 500 位' };
  }
  const brokerTokenNew = pick('brokerToken');
  const singleWindowTokenNew = pick('singleWindowToken');
  const signerTokenNew = pick('signerToken');
  for (const [label, val] of [['报关行访问令牌', brokerTokenNew], ['单一窗口访问令牌', singleWindowTokenNew], ['电子签名访问令牌', signerTokenNew]]) {
    if (val.length > 500 || hasUnsafe(val)) return { ok: false, code: 'INVALID', msg: label + ' 最多 500 位且不能包含不安全字符' };
  }
  const brokerToken = brokerTokenNew || (() => { try { return prev && prev.brokerTokenEnc ? pii.decryptText(prev.brokerTokenEnc) : ''; } catch (e) { return ''; } })();
  const singleWindowToken = singleWindowTokenNew || (() => { try { return prev && prev.singleWindowTokenEnc ? pii.decryptText(prev.singleWindowTokenEnc) : ''; } catch (e) { return ''; } })();
  const signerToken = signerTokenNew || (() => { try { return prev && prev.signerTokenEnc ? pii.decryptText(prev.signerTokenEnc) : ''; } catch (e) { return ''; } })();
  if (signatureMode === 'signer_http' && (!signerUrl || !signerToken)) {
    return { ok: false, code: 'INVALID', msg: '选择独立电子签名服务时，请填写电子签名服务地址和访问令牌' };
  }
  if (mode === 'broker_http' && (!brokerUrl || !brokerToken)) {
    return { ok: false, code: 'INVALID', msg: '启用报关行通道时，请填写报关行网关地址和访问令牌' };
  }
  if (mode === 'single_window_http' && (!singleWindowUrl || !singleWindowToken)) {
    return { ok: false, code: 'INVALID', msg: '启用单一窗口通道时，请填写单一窗口网关地址和访问令牌' };
  }
  const rec = {
    mode, format, signatureMode,
    dxpId, copCode, copName,
    brokerUrl, brokerTokenEnc: brokerToken ? pii.encryptText(brokerToken) : '', brokerTimeoutMs: validTimeout(b.brokerTimeoutMs, (prev && prev.brokerTimeoutMs) || 15000),
    singleWindowUrl, singleWindowTokenEnc: singleWindowToken ? pii.encryptText(singleWindowToken) : '', singleWindowTimeoutMs: validTimeout(b.singleWindowTimeoutMs, (prev && prev.singleWindowTimeoutMs) || 20000),
    signerUrl, signerTokenEnc: signerToken ? pii.encryptText(signerToken) : '',
    updatedBy: (meta && meta.actor) || (prev && prev.updatedBy) || 'platform',
    createdAt: (prev && prev.createdAt) || new Date().toISOString(),
    updatedAt: new Date().toISOString()
  };
  saveRecord(rec);
  return { ok: true, config: safeView(rec), note: '平台报关通道配置已保存；敏感访问令牌只加密保存，不回显。' };
}

function resolve() {
  const rec = loadRecord();
  if (!rec) return null;
  const dec = (enc) => { try { return enc ? pii.decryptText(enc) : ''; } catch (e) { return ''; } };
  return {
    mode: rec.mode || 'manual', format: rec.format || 'xml', signatureMode: rec.signatureMode || 'gateway',
    dxpId: rec.dxpId || '', copCode: rec.copCode || '', copName: rec.copName || '',
    brokerUrl: rec.brokerUrl || '', brokerToken: dec(rec.brokerTokenEnc), brokerTimeoutMs: rec.brokerTimeoutMs || 15000,
    singleWindowUrl: rec.singleWindowUrl || '', singleWindowToken: dec(rec.singleWindowTokenEnc), singleWindowTimeoutMs: rec.singleWindowTimeoutMs || 20000,
    signerUrl: rec.signerUrl || '', signerToken: dec(rec.signerTokenEnc)
  };
}
function remove() {
  if (!loadRecord()) return { ok: true, removed: false };
  store.save(FILE, { channel: null }, { redaction: true });
  return { ok: true, removed: true };
}

module.exports = { FILE, MODES, FORMATS, SIGNATURE_MODES, getMasked, save, resolve, remove };
