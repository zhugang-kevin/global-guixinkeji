'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.resolve(__dirname, '..', '..');
const LIVE = path.join(ROOT, 'dorjea-theme');
const OS2 = path.join(ROOT, 'dorjea-theme-os2');
const EVIDENCE = path.join(ROOT, 'docs', 'evidence', 'os2');

const walk = (dir, base = dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
  const full = path.join(dir, entry.name);
  if (entry.isDirectory()) return walk(full, base);
  return [path.relative(base, full).replace(/\\/g, '/')];
});
const sha = (file) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const list = (dir) => new Set(walk(dir).filter((file) => !file.endsWith('.DS_Store')));

const liveFiles = list(LIVE);
const os2Files = list(OS2);
const all = [...new Set([...liveFiles, ...os2Files])].sort();
const rows = [];
for (const file of all) {
  const inLive = liveFiles.has(file);
  const inOs2 = os2Files.has(file);
  const liveHash = inLive ? sha(path.join(LIVE, file)) : '';
  const os2Hash = inOs2 ? sha(path.join(OS2, file)) : '';
  let status = 'same';
  if (inLive && !inOs2) status = 'removed';
  else if (!inLive && inOs2) status = 'added';
  else if (liveHash !== os2Hash) status = 'modified';
  if (status !== 'same') rows.push({ status, file, liveHash, os2Hash });
}

fs.mkdirSync(EVIDENCE, { recursive: true });
const csv = rows.map((row) => [row.status, row.file, row.liveHash, row.os2Hash].map((value) => `"${value}"`).join(',')).join('\n');
fs.writeFileSync(path.join(EVIDENCE, 'theme-diff.csv'), '"status","file","live_sha256","os2_sha256"\n' + csv + '\n');

const counts = rows.reduce((acc, row) => {
  acc[row.status] = (acc[row.status] || 0) + 1;
  return acc;
}, {});
console.log(`Live files: ${liveFiles.size}`);
console.log(`OS2 files: ${os2Files.size}`);
console.log(`Changed files: ${rows.length}`);
console.log(`Added: ${counts.added || 0}`);
console.log(`Modified: ${counts.modified || 0}`);
console.log(`Removed: ${counts.removed || 0}`);
console.log(`Diff: ${path.join(EVIDENCE, 'theme-diff.csv')}`);
