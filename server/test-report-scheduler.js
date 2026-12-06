'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { nextWeekly, previousWeekly, isDue, nextRun, evaluateSchedule, SchedulerLock, nextRetryAt, RETRY_DELAY_MINUTES } = require('../agents/lib/report-scheduler');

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

const weekly = {
  id: 'finance-weekly',
  type: 'weekly',
  weekday: 1,
  time: '08:00',
  offsetMinutes: 480,
  commands: [{ command: 'node', args: ['tools/dorjea-finance-weekly.js'] }]
};

console.log('[A. Weekly timezone math]');
ok('next run is Monday 08:00 Asia/Shanghai', () => {
  assert.strictEqual(nextWeekly(weekly, '2026-12-02T08:00:00.000Z'), '2026-12-07T00:00:00.000Z');
});

ok('previous run is Monday 08:00 Asia/Shanghai', () => {
  assert.strictEqual(previousWeekly(weekly, '2026-12-02T08:00:00.000Z'), '2026-11-30T00:00:00.000Z');
});

console.log('[B. Due and idempotency]');
ok('due when never run', () => {
  assert.strictEqual(isDue(weekly, '2026-12-07T00:01:00.000Z', null), true);
});

ok('not due after current occurrence has run', () => {
  assert.strictEqual(isDue(weekly, '2026-12-07T01:00:00.000Z', '2026-12-07T00:01:00.000Z'), false);
});

ok('due again after the next occurrence', () => {
  assert.strictEqual(isDue(weekly, '2026-12-14T00:01:00.000Z', '2026-12-07T00:01:00.000Z'), true);
});

ok('interval job respects last run', () => {
  const interval = { id: 'monitor', type: 'interval', intervalMinutes: 360 };
  assert.strictEqual(isDue(interval, '2026-12-02T05:59:00.000Z', '2026-12-02T00:00:00.000Z'), false);
  assert.strictEqual(isDue(interval, '2026-12-02T06:00:00.000Z', '2026-12-02T00:00:00.000Z'), true);
});

ok('nextRun reports the next weekly occurrence', () => {
  assert.strictEqual(nextRun(weekly, '2026-12-02T08:00:00.000Z', null), '2026-12-07T00:00:00.000Z');
});

console.log('[C. Schedule evaluation]');
ok('separates due and not-due jobs', () => {
  const result = evaluateSchedule([
    weekly,
    { id: 'monitor', type: 'interval', intervalMinutes: 360 }
  ], '2026-12-02T08:00:00.000Z', {
    jobs: {
      'finance-weekly': { lastRunAt: '2026-11-30T00:01:00.000Z' },
      monitor: { lastRunAt: '2026-12-02T03:00:00.000Z' }
    }
  });
  assert.strictEqual(result.due.length, 0);
  assert.strictEqual(result.notDue.length, 2);
});

console.log('[D. Failure retry]');
ok('retry is scheduled 30 minutes after a failure', () => {
  assert.strictEqual(RETRY_DELAY_MINUTES, 30);
  assert.strictEqual(nextRetryAt('2026-12-07T00:01:00.000Z'), '2026-12-07T00:31:00.000Z');
});

ok('failed job is not retried before retryAfterAt', () => {
  const result = evaluateSchedule([weekly], '2026-12-07T00:10:00.000Z', {
    jobs: {
      'finance-weekly': { lastRunAt: '2026-12-07T00:01:00.000Z', lastStatus: 'failed', retryAfterAt: '2026-12-07T00:31:00.000Z' }
    }
  });
  assert.strictEqual(result.due.length, 0);
});

ok('failed job is retried at retryAfterAt instead of waiting a week', () => {
  const result = evaluateSchedule([weekly], '2026-12-07T00:31:00.000Z', {
    jobs: {
      'finance-weekly': { lastRunAt: '2026-12-07T00:01:00.000Z', lastStatus: 'failed', retryAfterAt: '2026-12-07T00:31:00.000Z' }
    }
  });
  assert.strictEqual(result.due.length, 1);
  assert.strictEqual(result.due[0].id, 'finance-weekly');
});

ok('successful job ignores a stale retryAfterAt', () => {
  const result = evaluateSchedule([weekly], '2026-12-07T00:31:00.000Z', {
    jobs: {
      'finance-weekly': { lastRunAt: '2026-12-07T00:01:00.000Z', lastStatus: 'success', retryAfterAt: '2026-12-07T00:31:00.000Z' }
    }
  });
  assert.strictEqual(result.due.length, 0);
});

console.log('[E. Scheduler lock]');
ok('acquires and releases one lock', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dorjea-scheduler-'));
  const lock = new SchedulerLock(path.join(dir, 'scheduler.lock'));
  const now = new Date().toISOString();
  const first = lock.acquire(now);
  assert.strictEqual(first.ok, true);
  const second = lock.acquire(now);
  assert.strictEqual(second.ok, false);
  assert.strictEqual(second.code, 'LOCK_HELD');
  assert.strictEqual(lock.release(), true);
  fs.rmSync(dir, { recursive: true, force: true });
});

ok('stale lock is reported, not silently deleted', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dorjea-scheduler-'));
  const file = path.join(dir, 'scheduler.lock');
  fs.writeFileSync(file, JSON.stringify({ pid: 999, at: '2026-11-30T00:00:00.000Z' }) + '\n');
  const lock = new SchedulerLock(file);
  const result = lock.acquire('2026-12-02T00:00:00.000Z');
  assert.strictEqual(result.ok, false);
  assert.strictEqual(result.code, 'LOCK_STALE');
  fs.rmSync(dir, { recursive: true, force: true });
});

console.log('==========================================================');
console.log('Report scheduler: PASS ' + pass + ' / FAIL ' + fail);
if (fail) process.exitCode = 1;
