'use strict';

const fs = require('fs');
const path = require('path');
const { AuditMonitor } = require('../agents/lib/monitor');
const { EvidenceLedger } = require('../agents/lib/ledger');

const root = path.resolve(__dirname, '..');
const reportFile = path.join(root, 'docs', '_agent_reports', 'dorjea-audit-latest.json');
const findingsFile = path.join(root, 'docs', '_agent_reports', 'dorjea-findings-latest.json');
const ledgerFile = path.join(root, 'agents', 'data', 'audit-monitor-ledger.jsonl');

if (!fs.existsSync(reportFile)) {
  console.error('missing audit report: ' + reportFile);
  process.exit(1);
}

const monitor = new AuditMonitor({ ledger: new EvidenceLedger(ledgerFile) });
const result = monitor.ingestFile(reportFile);
fs.writeFileSync(findingsFile, JSON.stringify({
  generatedAt: new Date().toISOString(),
  summary: result.summary,
  findings: result.findings
}, null, 2) + '\n');
console.log('Audit monitor: ' + result.summary.pass + ' pass / ' + result.summary.warn + ' warn / ' + result.summary.fail + ' fail; findings=' + result.summary.findings);
console.log('findings: ' + findingsFile);
console.log('ledger valid: ' + monitor.ledger.verify());
process.exitCode = result.summary.fail > 0 ? 1 : 0;
