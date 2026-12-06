'use strict';

const assert = require('assert');
const jobs = require('../agents/lib/report-jobs');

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

const byId = {};
for (const job of jobs) byId[job.id] = job;

console.log('[A. Weekly ordering]');
ok('audit runs at 07:30 on Monday', () => {
  const job = byId['audit-refresh'];
  assert.ok(job, 'audit-refresh missing');
  assert.strictEqual(job.type, 'weekly');
  assert.strictEqual(job.weekday, 1);
  assert.strictEqual(job.time, '07:30');
});

ok('finance runs at 08:00 on Monday', () => {
  const job = byId['finance-weekly'];
  assert.ok(job, 'finance-weekly missing');
  assert.strictEqual(job.type, 'weekly');
  assert.strictEqual(job.weekday, 1);
  assert.strictEqual(job.time, '08:00');
});

ok('monitor runs at 08:30, after the finance report exists', () => {
  const job = byId['monitor-weekly'];
  assert.ok(job, 'monitor-weekly missing');
  assert.strictEqual(job.type, 'weekly');
  assert.strictEqual(job.weekday, 1);
  assert.strictEqual(job.time, '08:30');
  assert.ok(job.commands.some((c) => c.args.includes('tools/dorjea-monitor.js')), 'monitor command missing');
});

ok('audit no longer runs monitor before finance', () => {
  const audit = byId['audit-refresh'];
  assert.ok(!audit.commands.some((c) => c.args.includes('tools/dorjea-monitor.js')), 'monitor must not be in audit job');
});

console.log('[B. Interval job]');
ok('continuous monitor stays on a 360 minute interval', () => {
  const job = byId['continuous-monitor'];
  assert.ok(job, 'continuous-monitor missing');
  assert.strictEqual(job.type, 'interval');
  assert.strictEqual(job.intervalMinutes, 360);
});

console.log('[C. Job shape]');
ok('every job has an id and at least one command', () => {
  for (const job of jobs) {
    assert.ok(job.id, 'job id missing');
    assert.ok(Array.isArray(job.commands) && job.commands.length > 0, job.id + ' has no commands');
  }
});

console.log('==========================================================');
console.log('Report jobs: PASS ' + pass + ' / FAIL ' + fail);
if (fail) process.exitCode = 1;
