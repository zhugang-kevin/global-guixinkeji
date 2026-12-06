'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { evaluateMonitor, ContinuousMonitor } = require('../agents/lib/continuous-monitor');
const { EvidenceLedger } = require('../agents/lib/ledger');

let pass = 0;
let fail = 0;
function ok(name, fn) {
  try {
    fn();
    pass += 1;
    console.log('  PASS ' + name);
  } catch (error) {
    fail += 1;
    console.error('  FAIL ' + name + ': ' + error.message);
  }
}

const now = '2026-12-02T08:00:00.000Z';
function audit(overrides) {
  return Object.assign({
    generatedAt: '2026-12-02T07:00:00.000Z',
    checks: [{ category: 'seo', name: 'canonical', status: 'pass' }]
  }, overrides || {});
}
function finance(overrides) {
  return Object.assign({
    generatedAt: '2026-12-02T02:00:00.000Z',
    period: { start: '2026-11-25T00:00:00.000Z', end: '2026-12-02T00:00:00.000Z' },
    dataStatus: 'NO_ORDERS',
    cogsStatus: 'NOT_AVAILABLE',
    expensesStatus: 'NOT_AVAILABLE'
  }, overrides || {});
}
function locations(overrides) {
  return Object.assign({
    generatedAt: '2026-12-01T00:00:00.000Z',
    origins: [{ countryCode: 'TW' }]
  }, overrides || {});
}

console.log('[A. Healthy sources]');
ok('fresh sources with no orders are ok, with known limitations', () => {
  const r = evaluateMonitor({ audit: audit(), finance: finance(), locations: locations(), ledgerValid: true }, { now });
  assert.strictEqual(r.status, 'ok');
  assert.strictEqual(r.summary.findings, 0);
  assert(r.knownLimitations.some((x) => x.includes('NO_ORDERS')));
  assert(r.knownLimitations.some((x) => x.includes('COGS_NOT_AVAILABLE')));
  assert(r.knownLimitations.some((x) => x.includes('EXPENSES_NOT_AVAILABLE')));
});

console.log('[B. Stale and missing sources]');
ok('stale audit fails closed', () => {
  const r = evaluateMonitor({ audit: audit({ generatedAt: '2026-11-30T00:00:00.000Z' }), finance: finance(), locations: locations(), ledgerValid: true }, { now });
  assert.strictEqual(r.status, 'fail');
  assert(r.findings.some((f) => f.code === 'AUDIT_REPORT_STALE'));
});

ok('missing audit and finance fail closed', () => {
  const r = evaluateMonitor({ locations: locations(), ledgerValid: true }, { now });
  assert.strictEqual(r.status, 'fail');
  assert(r.findings.some((f) => f.code === 'AUDIT_REPORT_MISSING'));
  assert(r.findings.some((f) => f.code === 'FINANCE_REPORT_MISSING'));
});

ok('missing locations is a warning, not ok', () => {
  const r = evaluateMonitor({ audit: audit(), finance: finance(), ledgerValid: true }, { now });
  assert.strictEqual(r.status, 'warn');
  assert(r.findings.some((f) => f.code === 'LOCATIONS_MISSING'));
});

console.log('[C. Audit checks and ledger]');
ok('audit fail and warn become high and medium findings', () => {
  const r = evaluateMonitor({
    audit: audit({ checks: [{ name: 'bad', status: 'fail', detail: 'x' }, { name: 'warn', status: 'warn', detail: 'y' }] }),
    finance: finance(), locations: locations(), ledgerValid: true
  }, { now });
  assert.strictEqual(r.status, 'fail');
  assert(r.findings.some((f) => f.code === 'AUDIT_CHECK_FAIL' && f.severity === 'high'));
  assert(r.findings.some((f) => f.code === 'AUDIT_CHECK_WARN' && f.severity === 'medium'));
});

ok('invalid ledger fails closed', () => {
  const r = evaluateMonitor({ audit: audit(), finance: finance(), locations: locations(), ledgerValid: false }, { now });
  assert.strictEqual(r.status, 'fail');
  assert(r.findings.some((f) => f.code === 'LEDGER_INVALID'));
});

console.log('[D. State and history]');
ok('writes state and history without fixing or publishing', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dorjea-monitor-'));
  const stateFile = path.join(dir, 'state.json');
  const historyFile = path.join(dir, 'history.jsonl');
  const ledgerFile = path.join(dir, 'ledger.jsonl');
  const monitor = new ContinuousMonitor({
    stateFile,
    historyFile,
    ledger: new EvidenceLedger(ledgerFile),
    now: () => now
  });
  const input = { audit: audit(), finance: finance(), locations: locations(), ledgerValid: true };
  const r1 = monitor.run(input);
  const r2 = monitor.run(input);
  assert.strictEqual(r1.status, 'ok');
  assert.strictEqual(r2.status, 'ok');
  const state = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
  assert.strictEqual(state.lastRunAt, now);
  assert.strictEqual(state.previousRunAt, now);
  assert.strictEqual(fs.readFileSync(historyFile, 'utf8').trim().split('\n').length, 2);
  assert(fs.existsSync(ledgerFile));
  fs.rmSync(dir, { recursive: true, force: true });
});

console.log('==========================================================');
console.log('Continuous monitor: PASS ' + pass + ' / FAIL ' + fail);
if (fail) process.exitCode = 1;
