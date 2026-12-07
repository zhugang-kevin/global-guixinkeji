'use strict';

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const {
  evaluateSchedule,
  nextRun,
  normalizeSpec,
  nextRetryAt,
  RETRY_DELAY_MINUTES,
  SchedulerLock
} = require('../agents/lib/report-scheduler');
const { requireDorjeaShop } = require('./lib/dorjea-shop');
const { refreshShopifyToken } = require('../agents/lib/shopify-token-refresh');
const JOBS = require('../agents/lib/report-jobs');

const ROOT = path.resolve(__dirname, '..');
const STATE_FILE = path.join(ROOT, 'docs', '_agent_reports', 'report-scheduler-state.json');
const HISTORY_FILE = path.join(ROOT, 'docs', '_agent_reports', 'report-scheduler-history.jsonl');
const LOCK_FILE = path.join(ROOT, 'docs', '_agent_reports', 'report-scheduler.lock');
const SHOP = requireDorjeaShop(process.env);
const CLIENT_ID = process.env.SHOPIFY_CLIENT_ID || 'f02a3f792a5a714d283f79d0aefb6dde';

function loadState() {
  if (!fs.existsSync(STATE_FILE)) return { schema: 'dorjea.report-scheduler.v1', jobs: {} };
  try {
    return JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
  } catch (error) {
    return { schema: 'dorjea.report-scheduler.v1', jobs: {} };
  }
}

function saveState(state) {
  fs.mkdirSync(path.dirname(STATE_FILE), { recursive: true });
  fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 2) + '\n');
}

function appendHistory(entry) {
  fs.mkdirSync(path.dirname(HISTORY_FILE), { recursive: true });
  fs.appendFileSync(HISTORY_FILE, JSON.stringify(entry) + '\n');
}

function runCommand(spec) {
  const result = spawnSync(spec.command, spec.args, {
    cwd: ROOT,
    env: process.env,
    encoding: 'utf8',
    timeout: 300000,
    maxBuffer: 8 * 1024 * 1024
  });
  return {
    command: [spec.command].concat(spec.args).join(' '),
    ok: result.status === 0,
    exitCode: result.status,
    stdout: String(result.stdout || '').slice(-2000),
    stderr: String(result.stderr || '').slice(-2000)
  };
}

function runJob(job) {
  const commands = [];
  for (const spec of job.commands) commands.push(runCommand(spec));
  return { ok: commands.every((c) => c.ok), commands };
}

function safeTokenResult(result) {
  if (result.ok) return { ok: true, length: result.length };
  return { ok: false, code: result.code || null, status: result.status || null, error: result.error || null, message: result.message || null };
}

async function acquireToken() {
  if (!process.env.SHOPIFY_ACCESS_TOKEN) {
    const refreshed = await refreshShopifyToken({ shop: SHOP, clientId: CLIENT_ID });
    if (!refreshed.ok) return { ok: false, result: safeTokenResult(refreshed) };
    process.env.SHOPIFY_ACCESS_TOKEN = refreshed.accessToken;
    return { ok: true, result: safeTokenResult(refreshed) };
  }
  if (!process.env.SHOPIFY_CLIENT_SECRET && !process.env.SHOPIFY_CLIENT_SECRET_FILE) {
    return { ok: true, result: { ok: false, code: 'CLIENT_SECRET_MISSING', warning: 'using existing access token' } };
  }
  const refreshed = await refreshShopifyToken({ shop: SHOP, clientId: CLIENT_ID });
  if (refreshed.ok) {
    process.env.SHOPIFY_ACCESS_TOKEN = refreshed.accessToken;
    return { ok: true, result: safeTokenResult(refreshed) };
  }
  return { ok: true, result: safeTokenResult(refreshed) };
}

async function runCycle(now) {
  const lock = new SchedulerLock(LOCK_FILE);
  const acquired = lock.acquire(now);
  if (!acquired.ok) {
    return { ok: false, code: acquired.code, lock: LOCK_FILE, existing: acquired.existing || null };
  }
  const state = loadState();
  const schedule = evaluateSchedule(JOBS, now, state);
  const results = [];
  try {
    for (const job of schedule.due) {
      const ranAt = now;
      let tokenRefresh = null;
      let tokenBlocked = false;
      if (job.id === 'finance-weekly') {
        const token = await acquireToken();
        tokenRefresh = token.result;
        tokenBlocked = !token.ok;
      }
      const result = tokenBlocked
        ? { ok: false, commands: [], precondition: 'TOKEN_UNAVAILABLE' }
        : runJob(job);
      const finishAt = new Date().toISOString();
      const spec = normalizeSpec(JOBS.find((j) => j.id === job.id));
      if (result.ok) {
        state.jobs[job.id] = {
          lastRunAt: finishAt,
          lastStatus: 'success',
          lastExitCode: 0,
          lastCommands: result.commands,
          nextRunAt: nextRun(spec, finishAt, finishAt)
        };
      } else {
        const retryAt = nextRetryAt(finishAt, RETRY_DELAY_MINUTES);
        state.jobs[job.id] = {
          lastRunAt: finishAt,
          lastStatus: 'failed',
          lastExitCode: 1,
          lastCommands: result.commands,
          lastPrecondition: result.precondition || null,
          retryAfterAt: retryAt,
          nextRunAt: retryAt
        };
      }
      appendHistory({
        at: finishAt,
        startedAt: ranAt,
        jobId: job.id,
        ok: result.ok,
        precondition: result.precondition || null,
        tokenRefresh,
        exitCode: result.ok ? 0 : 1,
        commands: result.commands.map((c) => ({ command: c.command, ok: c.ok, exitCode: c.exitCode })),
        nextRunAt: state.jobs[job.id].nextRunAt
      });
      results.push({
        jobId: job.id,
        ok: result.ok,
        precondition: result.precondition || null,
        tokenRefresh,
        commands: result.commands,
        nextRunAt: state.jobs[job.id].nextRunAt
      });
    }
    saveState(state);
    return {
      ok: results.every((r) => r.ok),
      now,
      due: schedule.due.map((j) => j.id),
      notDue: schedule.notDue.map((j) => ({ id: j.id, nextRunAt: j.nextRunAt })),
      results,
      state: STATE_FILE,
      history: HISTORY_FILE
    };
  } finally {
    lock.release();
  }
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function runDaemon() {
  const pollMinutes = Math.max(1, Number(process.env.SCHEDULER_POLL_MINUTES || 5));
  let stopping = false;
  const stop = () => { stopping = true; };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
  console.log(JSON.stringify({ ok: true, mode: 'daemon', pollMinutes, state: STATE_FILE, history: HISTORY_FILE }, null, 2));
  while (!stopping) {
    const result = await runCycle(new Date().toISOString());
    if (result.code === 'LOCK_HELD' || result.code === 'LOCK_STALE') {
      console.error(JSON.stringify({ ok: false, mode: 'daemon', code: result.code, existing: result.existing || null }));
    } else {
      console.log(JSON.stringify({ ok: result.ok, mode: 'daemon', due: result.due, results: result.results || [] }));
    }
    if (stopping) break;
    await sleep(pollMinutes * 60000);
  }
  console.log(JSON.stringify({ ok: true, mode: 'daemon', stopped: true }));
}

async function main() {
  if (process.argv.includes('--refresh-token')) {
    const refreshed = await refreshShopifyToken({ shop: SHOP, clientId: CLIENT_ID });
    console.log(JSON.stringify(safeTokenResult(refreshed), null, 2));
    process.exitCode = refreshed.ok ? 0 : 1;
    return;
  }
  if (process.argv.includes('--daemon')) {
    await runDaemon();
    return;
  }
  const now = new Date().toISOString();
  if (process.argv.includes('--status')) {
    const state = loadState();
    const schedule = evaluateSchedule(JOBS, now, state);
    console.log(JSON.stringify({ now, due: schedule.due.map((j) => j.id), notDue: schedule.notDue, state: STATE_FILE }, null, 2));
    process.exitCode = 0;
    return;
  }
  const result = await runCycle(now);
  console.log(JSON.stringify(result, null, 2));
  process.exitCode = result.ok ? 0 : 1;
}

main().catch((error) => {
  console.error(JSON.stringify({ ok: false, code: error.code || null, message: String(error.message || error) }, null, 2));
  process.exitCode = 1;
});
