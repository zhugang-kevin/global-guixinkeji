'use strict';

const fs = require('fs');
const path = require('path');
const { EvidenceLedger } = require('./ledger');
const { sha256 } = require('./canonical');

const DEFAULT_POLICY = {
  maxAuditAgeHours: 26,
  maxFinanceAgeHours: 192,
  maxLocationsAgeHours: 720
};

function text(value) {
  return String(value == null ? '' : value).trim();
}

function fail(code, message) {
  const error = new Error(message);
  error.code = code;
  throw error;
}

function ageHours(timestamp, nowMs) {
  const ts = Date.parse(timestamp);
  if (!Number.isFinite(ts)) return null;
  return Math.max(0, (nowMs - ts) / 3600000);
}

function finding(severity, code, source, message, now) {
  return {
    id: 'MON-' + sha256({ severity, code, source, message, at: now }).slice(0, 12),
    severity,
    code,
    source,
    message,
    status: 'open',
    createdAt: now
  };
}

function evaluateMonitor(input, options) {
  const i = input || {};
  const policy = Object.assign({}, DEFAULT_POLICY, (options && options.policy) || {});
  const now = text((options && options.now) || i.now || new Date().toISOString());
  const nowMs = Date.parse(now);
  if (!Number.isFinite(nowMs)) fail('NOW_INVALID', 'now must be a valid timestamp');
  const checks = [];
  const findings = [];
  const knownLimitations = [];

  function check(source, status, detail) {
    checks.push({ source, status, detail: detail || '' });
  }

  const audit = i.audit;
  if (!audit || !Array.isArray(audit.checks)) {
    check('audit', 'fail', 'missing or invalid audit report');
    findings.push(finding('high', 'AUDIT_REPORT_MISSING', 'audit', 'missing or invalid audit report', now));
  } else {
    const auditAge = ageHours(audit.generatedAt, nowMs);
    if (auditAge === null) {
      check('audit', 'fail', 'audit generatedAt missing');
      findings.push(finding('high', 'AUDIT_TIMESTAMP_MISSING', 'audit', 'audit generatedAt missing', now));
    } else if (auditAge > policy.maxAuditAgeHours) {
      check('audit', 'fail', 'audit is stale: ' + auditAge.toFixed(1) + 'h');
      findings.push(finding('high', 'AUDIT_REPORT_STALE', 'audit', 'audit is stale: ' + auditAge.toFixed(1) + 'h', now));
    } else {
      check('audit', 'pass', 'audit age ' + auditAge.toFixed(1) + 'h');
    }
    const failChecks = audit.checks.filter((c) => c.status === 'fail');
    const warnChecks = audit.checks.filter((c) => c.status === 'warn');
    for (const c of failChecks) findings.push(finding('high', 'AUDIT_CHECK_FAIL', c.category || 'audit', text(c.name) + ': ' + text(c.detail), now));
    for (const c of warnChecks) findings.push(finding('medium', 'AUDIT_CHECK_WARN', c.category || 'audit', text(c.name) + ': ' + text(c.detail), now));
    check('audit_checks', failChecks.length ? 'fail' : warnChecks.length ? 'warn' : 'pass', 'fail=' + failChecks.length + ' warn=' + warnChecks.length);
  }

  const finance = i.finance;
  if (!finance || !finance.period) {
    check('finance', 'fail', 'missing or invalid finance report');
    findings.push(finding('high', 'FINANCE_REPORT_MISSING', 'finance', 'missing or invalid finance report', now));
  } else {
    const financeAge = ageHours(finance.generatedAt, nowMs);
    if (financeAge === null) {
      check('finance', 'fail', 'finance generatedAt missing');
      findings.push(finding('high', 'FINANCE_TIMESTAMP_MISSING', 'finance', 'finance generatedAt missing', now));
    } else if (financeAge > policy.maxFinanceAgeHours) {
      check('finance', 'fail', 'finance is stale: ' + financeAge.toFixed(1) + 'h');
      findings.push(finding('high', 'FINANCE_REPORT_STALE', 'finance', 'finance is stale: ' + financeAge.toFixed(1) + 'h', now));
    } else {
      check('finance', 'pass', 'finance age ' + financeAge.toFixed(1) + 'h');
    }
    if (finance.dataStatus === 'INCOMPLETE' || finance.dataQualityIssues?.length) {
      check('finance_orders', 'fail', 'incomplete sales report');
      findings.push(finding('high', 'FINANCE_INCOMPLETE', 'finance', 'Incomplete order scan or amount mismatch; do not use as period totals', now));
    } else if (finance.dataStatus === 'NO_ORDERS') {
      check('finance_orders', 'info', 'no orders in period');
      knownLimitations.push('NO_ORDERS: no revenue reported for the period');
    } else {
      check('finance_orders', 'pass', 'orders present');
    }
    if (finance.cogsStatus === 'NOT_AVAILABLE') knownLimitations.push('COGS_NOT_AVAILABLE: gross margin and net profit are not claimed');
    if (finance.expensesStatus === 'NOT_AVAILABLE') knownLimitations.push('EXPENSES_NOT_AVAILABLE: operating costs are not claimed');
    check('finance_limits', 'info', 'COGS/expenses are not available');
  }

  const locations = i.locations;
  if (!locations || !Array.isArray(locations.origins)) {
    check('locations', 'warn', 'missing location evidence');
    findings.push(finding('medium', 'LOCATIONS_MISSING', 'logistics', 'missing location evidence', now));
  } else {
    const locationAge = ageHours(locations.generatedAt, nowMs);
    if (locationAge === null) {
      check('locations', 'warn', 'location generatedAt missing');
      findings.push(finding('medium', 'LOCATIONS_TIMESTAMP_MISSING', 'logistics', 'location generatedAt missing', now));
    } else if (locationAge > policy.maxLocationsAgeHours) {
      check('locations', 'warn', 'location evidence is stale: ' + locationAge.toFixed(1) + 'h');
      findings.push(finding('medium', 'LOCATIONS_STALE', 'logistics', 'location evidence is stale: ' + locationAge.toFixed(1) + 'h', now));
    } else {
      check('locations', 'pass', 'locations age ' + locationAge.toFixed(1) + 'h');
    }
  }

  if (i.ledgerValid === false) {
    check('ledger', 'fail', 'evidence ledger invalid');
    findings.push(finding('high', 'LEDGER_INVALID', 'audit', 'evidence ledger invalid', now));
  } else {
    check('ledger', 'pass', 'evidence ledger valid');
  }

  const summary = {
    pass: checks.filter((c) => c.status === 'pass').length,
    warn: checks.filter((c) => c.status === 'warn').length,
    fail: checks.filter((c) => c.status === 'fail').length,
    info: checks.filter((c) => c.status === 'info').length,
    findings: findings.length
  };
  return {
    schema: 'dorjea.continuous-monitor.v1',
    checkedAt: now,
    status: summary.fail ? 'fail' : summary.warn ? 'warn' : 'ok',
    summary,
    checks,
    findings,
    knownLimitations
  };
}

class ContinuousMonitor {
  constructor(options) {
    const opts = options || {};
    this.stateFile = opts.stateFile || null;
    this.historyFile = opts.historyFile || null;
    this.ledger = opts.ledger || null;
    this.policy = Object.assign({}, DEFAULT_POLICY, opts.policy || {});
    this.now = opts.now || (() => new Date().toISOString());
  }

  evaluate(input) {
    return evaluateMonitor(input, { policy: this.policy, now: this.now() });
  }

  run(input) {
    const result = this.evaluate(input);
    if (this.ledger) {
      for (const f of result.findings) {
        this.ledger.append({ taskId: null, action: 'monitor.finding.create', actor: 'continuous-monitor', role: 'audit', detail: f });
      }
      this.ledger.append({
        taskId: null,
        action: 'monitor.run',
        actor: 'continuous-monitor',
        role: 'audit',
        detail: { status: result.status, summary: result.summary }
      });
    }
    if (this.stateFile) {
      const previous = this._loadState();
      const state = {
        schema: result.schema,
        lastRunAt: result.checkedAt,
        status: result.status,
        summary: result.summary,
        findings: result.findings,
        knownLimitations: result.knownLimitations,
        policy: this.policy,
        previousRunAt: previous ? previous.lastRunAt : null
      };
      fs.mkdirSync(path.dirname(this.stateFile), { recursive: true });
      fs.writeFileSync(this.stateFile, JSON.stringify(state, null, 2) + '\n');
    }
    if (this.historyFile) {
      fs.mkdirSync(path.dirname(this.historyFile), { recursive: true });
      fs.appendFileSync(this.historyFile, JSON.stringify({
        at: result.checkedAt,
        status: result.status,
        summary: result.summary,
        findingCodes: result.findings.map((f) => f.code)
      }) + '\n');
    }
    return result;
  }

  _loadState() {
    if (!this.stateFile || !fs.existsSync(this.stateFile)) return null;
    try { return JSON.parse(fs.readFileSync(this.stateFile, 'utf8')); } catch (e) { return null; }
  }
}

function loadJson(file) {
  if (!file || !fs.existsSync(file)) return null;
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function latestFile(dir, prefix, suffix) {
  if (!dir || !fs.existsSync(dir)) return null;
  const files = fs.readdirSync(dir)
    .filter((name) => name.startsWith(prefix) && name.endsWith(suffix || ''))
    .sort();
  return files.length ? path.join(dir, files[files.length - 1]) : null;
}

module.exports = {
  DEFAULT_POLICY,
  evaluateMonitor,
  ContinuousMonitor,
  loadJson,
  latestFile
};
