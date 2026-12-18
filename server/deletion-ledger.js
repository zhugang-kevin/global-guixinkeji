'use strict';
// 删除台账：记录商店/客户删除请求，备份恢复时重放，避免已删除资料复活。
// 只保存不敏感的标识（店铺域名、客户 ID / 哈希、订单编号），不保存邮箱、电话或地址。
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const store = require('./store');

const FILE = '_deletion-ledger.json';
const MAX_ENTRIES = 2000;

function backupDir() {
  return process.env.OPC_BACKUP_DIR || path.join(store.DATA_DIR, 'backups');
}
function rootLedgerPath() { return path.join(backupDir(), FILE); }

function normalize(raw) {
  const d = raw && typeof raw === 'object' && Array.isArray(raw.entries) ? raw : { entries: [] };
  return { entries: d.entries.filter(e => e && typeof e === 'object' && e.type) };
}
function load() {
  try { return normalize(store.load(FILE, { entries: [] })); }
  catch (e) { return { entries: [] }; }
}
function entryKey(e) {
  if (e.type === 'shop') return 'shop|' + String(e.shopDomain || '').toLowerCase();
  if (e.type === 'customer') {
    return 'customer|' + String(e.shopDomain || '').toLowerCase() + '|' + String(e.customerHash || '') + '|' + String(e.customerId || '') + '|' + (e.orderIds || []).map(String).join(',');
  }
  return String(e.type) + '|' + String(e.id || '');
}
function merge(...lists) {
  const map = new Map();
  for (const list of lists) {
    const entries = Array.isArray(list) ? list : (list && Array.isArray(list.entries) ? list.entries : []);
    for (const e of entries) {
      if (!e || typeof e !== 'object' || !e.type) continue;
      const key = entryKey(e);
      const prev = map.get(key);
      if (!prev || String(e.at || '') > String(prev.at || '')) map.set(key, Object.assign({}, e));
    }
  }
  return { entries: Array.from(map.values()).sort((a, b) => String(a.at || '').localeCompare(String(b.at || ''))).slice(-MAX_ENTRIES) };
}
function mirrorToBackup(doc) {
  const d = normalize(doc || load());
  try {
    const dir = backupDir();
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, FILE);
    const tmp = file + '.tmp-' + process.pid + '-' + Date.now();
    fs.writeFileSync(tmp, JSON.stringify(d, null, 2), 'utf8');
    fs.renameSync(tmp, file);
  } catch (e) { /* 备份目录不可写不阻断删除操作 */ }
  return d;
}
function append(entry) {
  const rec = Object.assign({
    id: 'del-' + Date.now().toString(36) + '-' + crypto.randomBytes(3).toString('hex'),
    at: new Date().toISOString()
  }, entry);
  if (rec.type === 'shop') rec.shopDomain = String(rec.shopDomain || '').toLowerCase();
  if (rec.type === 'customer') {
    rec.shopDomain = String(rec.shopDomain || '').toLowerCase();
    rec.customerId = String(rec.customerId || '');
    rec.customerHash = String(rec.customerHash || '');
    rec.orderIds = Array.isArray(rec.orderIds) ? rec.orderIds.map(String).filter(Boolean) : [];
  }
  const merged = merge(load(), [rec]);
  store.save(FILE, merged, { silent: true });
  mirrorToBackup(merged);
  return merged.entries.find(x => entryKey(x) === entryKey(rec)) || rec;
}
function readRootMirror() {
  try {
    if (!fs.existsSync(rootLedgerPath())) return { entries: [] };
    return normalize(JSON.parse(fs.readFileSync(rootLedgerPath(), 'utf8')));
  } catch (e) { return { entries: [] }; }
}
module.exports = { FILE, load, merge, append, mirrorToBackup, readRootMirror, backupDir, entryKey };
