'use strict';

const fs = require('fs');
const path = require('path');
const { ContinuousMonitor, loadJson, latestFile } = require('../agents/lib/continuous-monitor');
const { EvidenceLedger } = require('../agents/lib/ledger');

const ROOT = path.resolve(__dirname, '..');
const AUDIT_FILE = path.join(ROOT, 'docs', '_agent_reports', 'dorjea-audit-latest.json');
const FINANCE_DIR = path.join(ROOT, 'docs', '_evidence');
const LOCATIONS_DIR = path.join(ROOT, 'docs', '_evidence');
const STATE_FILE = path.join(ROOT, 'docs', '_agent_reports', 'dorjea-monitor-state.json');
const HISTORY_FILE = path.join(ROOT, 'docs', '_agent_reports', 'dorjea-monitor-history.jsonl');
const AUDIT_LEDGER = path.join(ROOT, 'agents', 'data', 'audit-monitor-ledger.jsonl');
const MONITOR_LEDGER = path.join(ROOT, 'agents', 'data', 'continuous-monitor-ledger.jsonl');

function arg(name, fallback) {
  const i = process.argv.indexOf('--' + name);
  return i >= 0 ? process.argv[i + 1] : fallback;
}

function safeLoad(file) {
  try { return loadJson(file); } catch (e) { return null; }
}

function ledgerValid(file) {
  if (!fs.existsSync(file)) return true;
  try { return new EvidenceLedger(file).verify(); } catch (e) { return false; }
}

const intervalSeconds = Math.max(0, Number(arg('interval-seconds', 0)) || 0);
const monitor = new ContinuousMonitor({
  stateFile: STATE_FILE,
  historyFile: HISTORY_FILE,
  ledger: new EvidenceLedger(MONITOR_LEDGER)
});

function runOnce() {
  const financeFile = latestFile(FINANCE_DIR, 'finance-weekly-', '.json');
  const locationsFile = latestFile(LOCATIONS_DIR, 'shopify-locations-', '.json');
  const input = {
    audit: safeLoad(AUDIT_FILE),
    finance: safeLoad(financeFile),
    locations: safeLoad(locationsFile),
    ledgerValid: ledgerValid(AUDIT_LEDGER) && ledgerValid(MONITOR_LEDGER)
  };
  const result = monitor.run(input);
  console.log(JSON.stringify({
    status: result.status,
    summary: result.summary,
    findings: result.findings.map((f) => ({ code: f.code, severity: f.severity, source: f.source, message: f.message })),
    knownLimitations: result.knownLimitations,
    sources: {
      audit: AUDIT_FILE,
      finance: financeFile,
      locations: locationsFile
    },
    state: STATE_FILE,
    history: HISTORY_FILE
  }, null, 2));
  return result;
}

if (!intervalSeconds) {
  const result = runOnce();
  process.exit(result.status === 'fail' ? 1 : 0);
} else {
  let running = false;
  const tick = () => {
    if (running) return;
    running = true;
    try { runOnce(); } catch (error) { console.error(JSON.stringify({ ok: false, message: String(error.message || error) })); } finally { running = false; }
  };
  tick();
  setInterval(tick, intervalSeconds * 1000);
}
