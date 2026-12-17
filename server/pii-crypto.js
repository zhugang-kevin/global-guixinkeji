'use strict';
/* Protected customer data at rest: encrypt order PII fields with AES-256-GCM.
   Key comes from OPC_DATA_KEY (recommended) or SSO_SECRET; plaintext is only
   materialized in process memory for authorized API reads. */
const crypto = require('crypto');

const PII_FIELDS = ['buyerName', 'email', 'phone', 'shippingName', 'shippingAddress', 'address1', 'address2', 'city', 'province', 'zip', 'country', 'note'];

function key() {
  const secret = process.env.OPC_DATA_KEY || process.env.SSO_SECRET || 'guixin-local-pii-dev-key';
  return crypto.createHash('sha256').update('guixin-shopify-pii:' + secret, 'utf8').digest();
}
function encryptText(text) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key(), iv);
  const body = Buffer.concat([cipher.update(String(text), 'utf8'), cipher.final()]);
  return ['v1', iv.toString('base64'), cipher.getAuthTag().toString('base64'), body.toString('base64')].join('.');
}
function decryptText(enc) {
  const parts = String(enc || '').split('.');
  if (parts.length !== 4 || parts[0] !== 'v1') throw new Error('PII_CIPHER_INVALID');
  const decipher = crypto.createDecipheriv('aes-256-gcm', key(), Buffer.from(parts[1], 'base64'));
  decipher.setAuthTag(Buffer.from(parts[2], 'base64'));
  return Buffer.concat([decipher.update(Buffer.from(parts[3], 'base64')), decipher.final()]).toString('utf8');
}
function encryptJson(value) { return encryptText(JSON.stringify(value === undefined ? null : value)); }
function decryptJson(enc) { return JSON.parse(decryptText(enc)); }

function sealOrder(order) {
  if (!order || typeof order !== 'object' || Array.isArray(order)) return order;
  const out = Object.assign({}, order);
  if (out.piiEnc) return out;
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
    out.piiMissing = true;
    out.piiDecryptError = true;
  }
  delete out.piiEnc;
  return out;
}

module.exports = { PII_FIELDS, encryptText, decryptText, encryptJson, decryptJson, sealOrder, unsealOrder };
