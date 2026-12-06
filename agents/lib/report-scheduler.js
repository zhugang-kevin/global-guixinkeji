'use strict';

const fs = require('fs');
const path = require('path');
const { sha256 } = require('./canonical');

const DEFAULT_TIMEZONE = 'Asia/Shanghai';
const DEFAULT_OFFSET_MINUTES = 480;
const RETRY_DELAY_MINUTES = 30;

function fail(code, message) {
  const error = new Error(message);
  error.code = code;
  throw error;
}

function parseTime(value) {
  const [h, m] = String(value || '00:00').split(':').map(Number);
  if (!Number.isInteger(h) || !Number.isInteger(m) || h < 0 || h > 23 || m < 0 || m > 59) fail('TIME_INVALID', 'invalid time: ' + value);
  return { hour: h, minute: m };
}

function localParts(date, offsetMinutes) {
  const d = new Date(date.getTime() + offsetMinutes * 60000);
  return {
    year: d.getUTCFullYear(),
    month: d.getUTCMonth(),
    day: d.getUTCDate(),
    weekday: d.getUTCDay(),
    hour: d.getUTCHours(),
    minute: d.getUTCMinutes()
  };
}

function localToUtc(year, month, day, hour, minute, offsetMinutes) {
  return new Date(Date.UTC(year, month, day, hour, minute, 0, 0) - offsetMinutes * 60000);
}

function normalizeSpec(spec) {
  const s = spec || {};
  const time = parseTime(s.time || '08:00');
  return {
    id: String(s.id || ''),
    type: s.type || 'weekly',
    timeZone: s.timeZone || DEFAULT_TIMEZONE,
    offsetMinutes: Number.isFinite(Number(s.offsetMinutes)) ? Number(s.offsetMinutes) : DEFAULT_OFFSET_MINUTES,
    weekday: Number.isInteger(Number(s.weekday)) ? Number(s.weekday) : 1,
    hour: time.hour,
    minute: time.minute,
    intervalMinutes: Number(s.intervalMinutes) || 0,
    commands: Array.isArray(s.commands) ? s.commands.slice() : []
  };
}

function nextWeekly(spec, from) {
  const s = normalizeSpec(spec);
  if (s.type !== 'weekly') fail('SPEC_TYPE_INVALID', 'weekly spec required');
  if (s.weekday < 0 || s.weekday > 6) fail('WEEKDAY_INVALID', 'weekday must be 0-6');
  const fromMs = Date.parse(from);
  if (!Number.isFinite(fromMs)) fail('FROM_INVALID', 'from must be a valid timestamp');
  const local = localParts(new Date(fromMs), s.offsetMinutes);
  for (let dayOffset = 0; dayOffset <= 14; dayOffset += 1) {
    const candidate = new Date(Date.UTC(local.year, local.month, local.day + dayOffset));
    const weekday = candidate.getUTCDay();
    if (weekday !== s.weekday) continue;
    const candidateUtc = localToUtc(candidate.getUTCFullYear(), candidate.getUTCMonth(), candidate.getUTCDate(), s.hour, s.minute, s.offsetMinutes);
    if (candidateUtc.getTime() > fromMs) return candidateUtc.toISOString();
  }
  fail('NEXT_RUN_NOT_FOUND', 'could not compute next weekly run');
}

function previousWeekly(spec, from) {
  const s = normalizeSpec(spec);
  const fromMs = Date.parse(from);
  if (!Number.isFinite(fromMs)) fail('FROM_INVALID', 'from must be a valid timestamp');
  const local = localParts(new Date(fromMs), s.offsetMinutes);
  for (let dayOffset = 0; dayOffset <= 14; dayOffset += 1) {
    const candidate = new Date(Date.UTC(local.year, local.month, local.day - dayOffset));
    if (candidate.getUTCDay() !== s.weekday) continue;
    const candidateUtc = localToUtc(candidate.getUTCFullYear(), candidate.getUTCMonth(), candidate.getUTCDate(), s.hour, s.minute, s.offsetMinutes);
    if (candidateUtc.getTime() <= fromMs) return candidateUtc.toISOString();
  }
  fail('PREVIOUS_RUN_NOT_FOUND', 'could not compute previous weekly run');
}

function isDue(spec, now, lastRunAt) {
  const s = normalizeSpec(spec);
  const nowMs = Date.parse(now);
  if (!Number.isFinite(nowMs)) fail('NOW_INVALID', 'now must be a valid timestamp');
  if (s.type === 'interval') {
    if (!lastRunAt) return true;
    const lastMs = Date.parse(lastRunAt);
    if (!Number.isFinite(lastMs)) return true;
    return nowMs - lastMs >= s.intervalMinutes * 60000;
  }
  if (s.type !== 'weekly') fail('SPEC_TYPE_INVALID', 'unsupported schedule type: ' + s.type);
  const previous = previousWeekly(s, now);
  if (!lastRunAt) return true;
  return Date.parse(lastRunAt) < Date.parse(previous);
}

function nextRun(spec, now, lastRunAt) {
  const s = normalizeSpec(spec);
  if (s.type === 'interval') {
    if (!lastRunAt) return new Date(Date.parse(now)).toISOString();
    const next = new Date(Date.parse(lastRunAt) + s.intervalMinutes * 60000);
    return next.getTime() > Date.parse(now) ? next.toISOString() : new Date(Date.parse(now)).toISOString();
  }
  return nextWeekly(s, now);
}

function nextRetryAt(from, delayMinutes) {
  const fromMs = Date.parse(from);
  if (!Number.isFinite(fromMs)) fail('FROM_INVALID', 'from must be a valid timestamp');
  const minutes = Number.isFinite(Number(delayMinutes)) ? Number(delayMinutes) : RETRY_DELAY_MINUTES;
  return new Date(fromMs + minutes * 60000).toISOString();
}

function evaluateSchedule(specs, now, state) {
  const jobs = (specs || []).map(normalizeSpec);
  const st = state || {};
  const due = [];
  const notDue = [];
  for (const job of jobs) {
    if (!job.id) fail('JOB_ID_REQUIRED', 'job id is required');
    const previous = st.jobs && st.jobs[job.id] ? st.jobs[job.id] : {};
    const lastRunAt = previous.lastRunAt || null;
    const retryMs = previous.lastStatus === 'failed' && previous.retryAfterAt ? Date.parse(previous.retryAfterAt) : NaN;
    const retrying = Number.isFinite(retryMs);
    const jobDue = retrying ? Date.parse(now) >= retryMs : isDue(job, now, lastRunAt);
    const item = {
      id: job.id,
      type: job.type,
      lastRunAt,
      due: jobDue,
      retrying,
      nextRunAt: retrying ? previous.retryAfterAt : nextRun(job, now, lastRunAt),
      commands: job.commands
    };
    if (jobDue) due.push(item); else notDue.push(item);
  }
  return { now: new Date(now).toISOString(), due, notDue };
}

class SchedulerLock {
  constructor(file, options) {
    this.file = file;
    this.staleMs = Number((options && options.staleMs) || 2 * 3600000);
  }

  acquire(now) {
    const at = now || new Date().toISOString();
    try {
      const fd = fs.openSync(this.file, 'wx');
      fs.writeFileSync(fd, JSON.stringify({ pid: process.pid, at, token: sha256({ pid: process.pid, at }).slice(0, 16) }) + '\n');
      fs.closeSync(fd);
      return { ok: true, file: this.file, at };
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      let existing = null;
      try { existing = JSON.parse(fs.readFileSync(this.file, 'utf8')); } catch (e) { existing = null; }
      const age = existing && Number.isFinite(Date.parse(existing.at)) ? Date.now() - Date.parse(existing.at) : null;
      const code = age !== null && age > this.staleMs ? 'LOCK_STALE' : 'LOCK_HELD';
      return { ok: false, code, file: this.file, existing };
    }
  }

  release() {
    try { fs.unlinkSync(this.file); return true; } catch (e) { return false; }
  }
}

module.exports = {
  DEFAULT_TIMEZONE,
  DEFAULT_OFFSET_MINUTES,
  RETRY_DELAY_MINUTES,
  normalizeSpec,
  nextWeekly,
  previousWeekly,
  isDue,
  nextRun,
  nextRetryAt,
  evaluateSchedule,
  SchedulerLock
};
