'use strict';

const fs = require('fs');
const { EvidenceLedger } = require('./ledger');
const { sha256 } = require('./canonical');

class AuditMonitor {
  constructor(options) {
    const opts = options || {};
    this.ledger = opts.ledger || new EvidenceLedger();
    this.now = opts.now || (() => new Date().toISOString());
  }

  ingest(report) {
    if (!report || !Array.isArray(report.checks)) {
      const error = new Error('audit report with checks is required');
      error.code = 'AUDIT_REPORT_INVALID';
      throw error;
    }
    const findings = [];
    for (const check of report.checks) {
      if (check.status !== 'fail' && check.status !== 'warn') continue;
      const finding = {
        id: 'FIND-' + sha256({ name: check.name, detail: check.detail, at: this.now() }).slice(0, 12),
        severity: check.status === 'fail' ? 'high' : 'medium',
        category: check.category || 'audit',
        name: check.name,
        detail: check.detail || '',
        status: 'open',
        source: 'audit-monitor',
        createdAt: this.now()
      };
      findings.push(finding);
      this.ledger.append({
        taskId: null,
        action: 'audit.finding.create',
        actor: 'audit-monitor',
        role: 'audit',
        detail: finding
      });
    }
    return {
      ok: true,
      findings,
      summary: {
        pass: report.checks.filter((c) => c.status === 'pass').length,
        warn: report.checks.filter((c) => c.status === 'warn').length,
        fail: report.checks.filter((c) => c.status === 'fail').length,
        findings: findings.length
      }
    };
  }

  ingestFile(file) {
    return this.ingest(JSON.parse(fs.readFileSync(file, 'utf8')));
  }
}

module.exports = { AuditMonitor };
