'use strict';
// 版本化数据密钥迁移：把数据文件中的 PII 密文从旧密钥重加密为当前密钥。
// 需要进程环境同时提供当前密钥与历史密钥环（OPC_DATA_KEY + OPC_DATA_KEY_RING）。
const fs = require('fs');
const path = require('path');
const pii = require('./pii-crypto');

const CIPHER_FIELDS = new Set(['piiEnc', 'replayPayloadEnc', 'ordersEnc', 'contactEnc']);
const SKIP_FILES = new Set(['_integrity.json', '_deletion-ledger.json']);
const SKIP_DIRS = new Set(['backups', 'quarantine', 'migration-backups']);

function stamp() {
  const d = new Date();
  const p = n => String(n).padStart(2, '0');
  return d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + '-' + p(d.getHours()) + p(d.getMinutes()) + p(d.getSeconds());
}

function migrateValue(value, stats, trail) {
  if (Array.isArray(value)) return value.map((v, i) => migrateValue(v, stats, trail + '[' + i + ']'));
  if (!value || typeof value !== 'object') return value;
  let changed = false;
  for (const key of Object.keys(value)) {
    const v = value[key];
    if (CIPHER_FIELDS.has(key) && typeof v === 'string' && pii.cipherVersion(v)) {
      try {
        const next = pii.rekeyText(v);
        if (next !== v) { value[key] = next; stats.values++; changed = true; }
      } catch (e) {
        const err = new Error('PII_KEY_MIGRATION_FAILED: ' + trail + '.' + key);
        err.code = 'PII_KEY_MIGRATION_FAILED';
        err.field = trail + '.' + key;
        throw err;
      }
    } else if (v && typeof v === 'object') {
      value[key] = migrateValue(v, stats, trail + '.' + key);
    }
  }
  return value;
}

function migrateDir(dir, opts) {
  const o = opts || {};
  const target = path.resolve(String(dir || ''));
  if (!fs.existsSync(target) || !fs.statSync(target).isDirectory()) return { ok: false, code: 'MIGRATION_DIR_INVALID', msg: '数据目录不存在' };
  const files = fs.readdirSync(target).filter(name => name.endsWith('.json') && !SKIP_FILES.has(name) && !name.startsWith('.') && fs.statSync(path.join(target, name)).isFile());
  const backupDir = o.backupDir ? path.resolve(o.backupDir) : path.join(target, 'migration-backups', stamp());
  const stats = { values: 0, filesChanged: 0, filesScanned: 0 };
  const changedFiles = [];
  for (const name of files) {
    const file = path.join(target, name);
    const raw = fs.readFileSync(file, 'utf8');
    let data;
    try { data = JSON.parse(raw); }
    catch (e) { return { ok: false, code: 'MIGRATION_FILE_CORRUPT', file: name }; }
    stats.filesScanned++;
    const before = JSON.stringify(data);
    const next = migrateValue(data, stats, name);
    if (JSON.stringify(next) === before) continue;
    if (o.dryRun) { changedFiles.push(name); stats.filesChanged++; continue; }
    fs.mkdirSync(backupDir, { recursive: true });
    fs.copyFileSync(file, path.join(backupDir, name));
    const tmp = file + '.key-tmp-' + process.pid;
    fs.writeFileSync(tmp, JSON.stringify(next, null, 2), 'utf8');
    fs.renameSync(tmp, file);
    stats.filesChanged++;
    changedFiles.push(name);
  }
  if (!o.dryRun) {
    // 二次校验：任何仍无法用当前密钥解开的密文都说明迁移没有完成
    for (const name of files) {
      const file = path.join(target, name);
      const data = JSON.parse(fs.readFileSync(file, 'utf8'));
      const verify = { values: 0, bad: 0 };
      verifyValues(data, verify, name);
      if (verify.bad > 0) return { ok: false, code: 'MIGRATION_VERIFY_FAILED', file: name, bad: verify.bad };
    }
  }
  return {
    ok: true, keyVersion: pii.keyVersion(), dryRun: !!o.dryRun,
    filesScanned: stats.filesScanned, filesChanged: stats.filesChanged,
    valuesRekeyed: stats.values, changedFiles, backupDir: o.dryRun ? null : backupDir
  };
}

function verifyValues(value, stats, trail) {
  if (Array.isArray(value)) { value.forEach((v, i) => verifyValues(v, stats, trail + '[' + i + ']')); return; }
  if (!value || typeof value !== 'object') return;
  for (const key of Object.keys(value)) {
    const v = value[key];
    if (CIPHER_FIELDS.has(key) && typeof v === 'string' && pii.cipherVersion(v)) {
      try {
        if (!pii.isEncryptedWithCurrent(v)) pii.decryptText(v);
        if (!pii.isEncryptedWithCurrent(v)) stats.bad++;
      } catch (e) { stats.bad++; }
    } else if (v && typeof v === 'object') verifyValues(v, stats, trail + '.' + key);
  }
}

function rollback(backupDir, targetDir) {
  const from = path.resolve(String(backupDir || ''));
  const to = path.resolve(String(targetDir || ''));
  if (!fs.existsSync(from)) return { ok: false, code: 'ROLLBACK_SOURCE_MISSING' };
  let restored = 0;
  for (const name of fs.readdirSync(from)) {
    if (!name.endsWith('.json')) continue;
    fs.copyFileSync(path.join(from, name), path.join(to, name));
    restored++;
  }
  return { ok: true, restored };
}

module.exports = { CIPHER_FIELDS, migrateDir, rollback };
