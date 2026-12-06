'use strict';

const fs = require('fs');
const path = require('path');
const { canonical, sha256 } = require('./canonical');

class EvidenceLedger {
  constructor(filePath) {
    this.filePath = filePath || null;
    this.entries = [];
    if (this.filePath && fs.existsSync(this.filePath)) this.load();
  }

  load() {
    const text = fs.readFileSync(this.filePath, 'utf8').trim();
    this.entries = text ? text.split(/\r?\n/).map((line) => JSON.parse(line)) : [];
    if (!this.verify()) throw new Error('evidence ledger hash chain is invalid');
  }

  append(input) {
    const prevHash = this.entries.length ? this.entries[this.entries.length - 1].hash : 'GENESIS';
    const base = {
      seq: this.entries.length + 1,
      at: new Date().toISOString(),
      taskId: input.taskId || null,
      action: input.action,
      actor: input.actor,
      role: input.role,
      artifactHash: input.artifactHash || null,
      detail: input.detail || null,
      prevHash
    };
    const entry = Object.assign({}, base, { hash: sha256(canonical(base)) });
    if (this.filePath) {
      fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
      fs.appendFileSync(this.filePath, JSON.stringify(entry) + '\n');
    }
    this.entries.push(entry);
    return entry;
  }

  verify() {
    let prevHash = 'GENESIS';
    for (const entry of this.entries) {
      if (entry.prevHash !== prevHash) return false;
      const base = {
        seq: entry.seq,
        at: entry.at,
        taskId: entry.taskId,
        action: entry.action,
        actor: entry.actor,
        role: entry.role,
        artifactHash: entry.artifactHash,
        detail: entry.detail,
        prevHash: entry.prevHash
      };
      if (sha256(canonical(base)) !== entry.hash) return false;
      prevHash = entry.hash;
    }
    return true;
  }

  entriesFor(taskId) {
    return this.entries.filter((entry) => entry.taskId === taskId);
  }
}

module.exports = { EvidenceLedger };
