'use strict';

const assert = require('assert');
const { AuditMonitor } = require('../agents/lib/monitor');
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

console.log('[Audit monitor / L3-L4]');
ok('failed and warned checks become open findings', () => {
  const ledger = new EvidenceLedger();
  const monitor = new AuditMonitor({ ledger });
  const result = monitor.ingest({
    checks: [
      { category: 'seo', name: 'pass check', status: 'pass' },
      { category: 'seo', name: 'warn check', status: 'warn', detail: 'needs review' },
      { category: 'content', name: 'fail check', status: 'fail', detail: 'blocked' }
    ]
  });
  assert.strictEqual(result.findings.length, 2);
  assert.strictEqual(result.findings[0].severity, 'medium');
  assert.strictEqual(result.findings[1].severity, 'high');
  assert(result.findings.every((f) => f.status === 'open'));
  assert.strictEqual(ledger.verify(), true);
  assert.strictEqual(ledger.entries.filter((e) => e.action === 'audit.finding.create').length, 2);
});

ok('invalid report is rejected', () => {
  const monitor = new AuditMonitor({ ledger: new EvidenceLedger() });
  let caught = null;
  try { monitor.ingest({}); } catch (error) { caught = error; }
  assert(caught && caught.code === 'AUDIT_REPORT_INVALID');
});

ok('monitor does not claim fix or publish authority', () => {
  const { can } = require('../agents/lib/contracts');
  assert.strictEqual(can('audit', 'artifact.fix'), false);
  assert.strictEqual(can('audit', 'release.publish'), false);
});

console.log('==========================================================');
console.log('Agent monitor: PASS ' + pass + ' / FAIL ' + fail);
process.exitCode = fail ? 1 : 0;
