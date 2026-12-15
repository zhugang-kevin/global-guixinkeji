'use strict';
/* 把当前客户的 AI 用量上报门户；身份服务不可达时先落本地队列，下次自动补报。 */
const fs = require('fs');
const path = require('path');
const IDENTITY_URL = String(process.env.IDENTITY_URL || 'https://guixinkeji.cn').replace(/\/+$/, '');
const SSO_SECRET = process.env.SSO_SECRET || '';
const QUEUE = path.join(process.env.OPC_DATA_DIR || process.env.DATA_DIR || path.join(__dirname, 'data'), 'usage-outbox.json');

function loadQueue() { try { const a = JSON.parse(fs.readFileSync(QUEUE, 'utf8')); return Array.isArray(a) ? a : []; } catch { return []; } }
function saveQueue(a) {
  try { fs.mkdirSync(path.dirname(QUEUE), { recursive: true }); fs.writeFileSync(QUEUE, JSON.stringify(a.slice(-1000))); } catch (e) {}
}
async function send(payload) {
  const r = await fetch(IDENTITY_URL + '/api/usage/report', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-SSO-Secret': SSO_SECRET },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(4000)
  });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return await r.json();
}
async function flush() {
  const q = loadQueue();
  if (!q.length) return;
  const keep = [];
  for (const item of q) {
    try { await send(item); } catch { keep.push(item); }
  }
  saveQueue(keep);
}
async function reportUsage({ owner, system, kind, provider, model, units, costCny, ref }) {
  const email = String(owner || '').trim().toLowerCase();
  if (!email || !SSO_SECRET) return null;
  const payload = { email, system, kind, provider, model, units, costCny, ref };
  try {
    const out = await send(payload);
    flush();
    return out;
  } catch (e) {
    const q = loadQueue(); q.push({ ...payload, queuedAt: new Date().toISOString() }); saveQueue(q);
    return null;
  }
}
module.exports = { reportUsage, flush };
