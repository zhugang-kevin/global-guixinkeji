'use strict';
/* Protected customer data at rest: encrypt order PII fields with AES-256-GCM.
   Public/production deployments require a separate OPC_DATA_KEY. Plaintext is only
   materialized in process memory for authorized API reads. */
const crypto = require('crypto');

const PII_FIELDS = ['buyerName', 'email', 'phone', 'shippingName', 'shippingAddress', 'address1', 'address2', 'city', 'province', 'zip', 'country', 'note',
  'customerId', 'customer', 'shipping_address', 'billing_address', 'billingAddress', 'trackingNumbers', 'trackingUrls'];

function secretRequired() {
  if ((process.env.NODE_ENV === 'production' || /^(1|true|yes|on)$/i.test(process.env.OPC_PUBLIC_MODE || '')) &&
      !String(process.env.OPC_DATA_KEY || '').trim()) throw new Error('PII_KEY_REQUIRED');
  return process.env.OPC_DATA_KEY || process.env.SSO_SECRET || 'guixin-local-pii-dev-key';
}
function deriveKey(secret) {
  return crypto.createHash('sha256').update('guixin-shopify-pii:' + secret, 'utf8').digest();
}
function key() { return deriveKey(secretRequired()); }
function keyVersion() {
  return String(process.env.OPC_DATA_KEY_VERSION || 'v1').trim() || 'v1';
}
function keyRing() {
  const out = new Map();
  const raw = String(process.env.OPC_DATA_KEY_RING || '').trim();
  if (raw) {
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        for (const [v, s] of Object.entries(parsed)) if (s !== undefined && s !== null && String(s) !== '') out.set(String(v), String(s));
      }
    } catch (e) { throw new Error('PII_KEY_RING_INVALID'); }
  }
  return out;
}
function candidateSecrets(version) {
  const list = [];
  const add = (s) => { if (s && !list.includes(s)) list.push(s); };
  const cur = keyVersion();
  const curSecret = secretRequired();
  const ring = keyRing();
  if (!version || version === cur) add(curSecret);
  if (version && ring.has(version)) add(ring.get(version));
  add(curSecret);
  for (const s of ring.values()) add(s);
  return list;
}
function decryptWith(secret, ivB64, tagB64, bodyB64) {
  const decipher = crypto.createDecipheriv('aes-256-gcm', deriveKey(secret), Buffer.from(ivB64, 'base64'));
  decipher.setAuthTag(Buffer.from(tagB64, 'base64'));
  return Buffer.concat([decipher.update(Buffer.from(bodyB64, 'base64')), decipher.final()]).toString('utf8');
}
function parseCipher(enc) {
  const parts = String(enc || '').split('.');
  if (parts[0] === 'v1' && parts.length === 4) return { version: 'v1', iv: parts[1], tag: parts[2], body: parts[3] };
  if (parts[0] === 'v2' && parts.length === 5) return { version: parts[1], iv: parts[2], tag: parts[3], body: parts[4] };
  return null;
}
function encryptText(text) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key(), iv);
  const body = Buffer.concat([cipher.update(String(text), 'utf8'), cipher.final()]);
  const version = keyVersion();
  if (version === 'v1') return ['v1', iv.toString('base64'), cipher.getAuthTag().toString('base64'), body.toString('base64')].join('.');
  return ['v2', version, iv.toString('base64'), cipher.getAuthTag().toString('base64'), body.toString('base64')].join('.');
}
function decryptText(enc) {
  const parsed = parseCipher(enc);
  if (!parsed) throw new Error('PII_CIPHER_INVALID');
  for (const secret of candidateSecrets(parsed.version)) {
    try { return decryptWith(secret, parsed.iv, parsed.tag, parsed.body); }
    catch (e) { /* 尝试密钥环中的下一把历史密钥 */ }
  }
  throw new Error('PII_DECRYPT_FAILED');
}
function isEncryptedWithCurrent(enc) {
  const parsed = parseCipher(enc);
  if (!parsed || parsed.version !== keyVersion()) return false;
  try { decryptWith(secretRequired(), parsed.iv, parsed.tag, parsed.body); return true; }
  catch (e) { return false; }
}
function rekeyText(enc) {
  if (isEncryptedWithCurrent(enc)) return enc;
  return encryptText(decryptText(enc));
}
function cipherVersion(enc) {
  const parsed = parseCipher(enc);
  return parsed ? parsed.version : null;
}
function encryptJson(value) { return encryptText(JSON.stringify(value === undefined ? null : value)); }
function decryptJson(enc) { return JSON.parse(decryptText(enc)); }

function sealOrder(order) {
  if (!order || typeof order !== 'object' || Array.isArray(order)) return order;
  const out = Object.assign({}, order);
  if (out.piiDecryptError) throw new Error('PII_DECRYPT_FAILED');
  if (out.piiEnc) {
    if (PII_FIELDS.some(f => out[f] != null && out[f] !== '')) throw new Error('PII_MIXED_STORAGE');
    return out;
  }
  const pii = {};
  let has = false;
  for (const f of PII_FIELDS) {
    if (out[f] !== undefined && out[f] !== null && out[f] !== '') {
      pii[f] = out[f]; has = true; delete out[f];
    }
  }
  if (has) out.piiEnc = encryptJson(pii);
  return out;
}

function unsealOrder(order) {
  if (!order || typeof order !== 'object' || Array.isArray(order) || !order.piiEnc) return order;
  const out = Object.assign({}, order);
  try {
    const pii = decryptJson(out.piiEnc);
    for (const f of PII_FIELDS) if (pii && pii[f] !== undefined) out[f] = pii[f];
  } catch (e) {
    for (const f of PII_FIELDS) delete out[f];
    out.piiMissing = true;
    out.piiDecryptError = true;
  }
  delete out.piiEnc;
  return out;
}

function redactOrder(order) {
  for (const f of PII_FIELDS) {
    if (f in order) order[f] = Array.isArray(order[f]) ? [] : f === 'shippingAddress' ? {} : '';
  }
  order.piiMissing = true;
  order.updatedAt = order.piiRedactedAt = new Date().toISOString();
}
module.exports = { PII_FIELDS, encryptText, decryptText, encryptJson, decryptJson, sealOrder, unsealOrder, redactOrder, keyVersion, cipherVersion, rekeyText, isEncryptedWithCurrent };
