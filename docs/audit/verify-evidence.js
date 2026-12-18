'use strict';
// Check closure source provenance only. A matching hash is not a test run, visual review or deployment.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const cp = require('node:child_process');
const base = path.resolve(__dirname, '../..');
const expected = require('./2026-12-18-closure-evidence.json');
const files = cp.execFileSync('git', ['-c', 'core.quotepath=false', 'ls-files', '-z',
  '--cached', '--others', '--exclude-standard'], { cwd: base, encoding: 'utf8' })
  .split('\0')
  .filter(f => f && !f.startsWith('docs/audit/'))
  .filter(f => !/(?:^|\/)(?:\.git|\.env.*|data|.*secret.*|.*private.*|.*credent.*|node_modules|\.npmrc|\.ssh|_evidence)(?:\/|$)|\.(?:pem|key|db|sqlite|zip|tar|gz|bin|enc|log|jsonl)$/i.test(f))
  .sort();
const hash = d => crypto.createHash('sha256').update(d).digest('hex');
const entries = files.map(f => {
  const src = path.resolve(base, f);
  if (!src.startsWith(base + path.sep) || !fs.lstatSync(src).isFile() ||
      !fs.realpathSync(src).startsWith(fs.realpathSync(base) + path.sep)) throw Error('Source layout changed');
  return [f, hash(fs.readFileSync(src))];
});
const digest = list => hash(list.map(([f, v]) => v + '  ' + f + '\n').join(''));
const code = entries.filter(([f]) => !f.startsWith('docs/'));
const actual = { count: entries.length, sha256: digest(entries), codeCount: code.length, codeSha256: digest(code) };
const s = expected.source;
const matches = actual.count === s.fileCount && actual.sha256 === s.sha256 &&
  actual.codeCount === s.codeFileCountExcludingDocs && actual.codeSha256 === s.codeSha256;
console.log(JSON.stringify({ matches, ...actual }));
if (!matches) process.exitCode = 1;
