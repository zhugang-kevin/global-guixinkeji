'use strict';

const { assertCan } = require('./contracts');
const { canonical, sha256 } = require('./canonical');
const { EvidenceLedger } = require('./ledger');
const { assertTransition, REQUIRED_REVIEWS, requiresFinance } = require('./state-machine');
const { validateMandate } = require('./mandate');

function fail(code, message) {
  const error = new Error(message);
  error.code = code;
  throw error;
}

function newTaskId(input) {
  return 'TASK-' + sha256({ input, at: new Date().toISOString(), nonce: Math.random() }).slice(0, 12);
}

class AgentOrchestrator {
  constructor(options) {
    const opts = options || {};
    this.ledger = opts.ledger || new EvidenceLedger();
    this.adapter = opts.adapter || null;
    this.tasks = new Map();
    this.now = opts.now || (() => new Date().toISOString());
  }

  _task(taskId) {
    const task = this.tasks.get(taskId);
    if (!task) fail('TASK_NOT_FOUND', 'task not found: ' + taskId);
    return task;
  }

  _touch(task) {
    task.updatedAt = this.now();
  }

  _history(task, action, actor, extra) {
    task.history.push(Object.assign({ at: this.now(), action, actor: actor.id, role: actor.role }, extra || {}));
    this._touch(task);
  }

  _requireOpenReviews(task) {
    const required = REQUIRED_REVIEWS[task.type] || [];
    const missing = required.filter((kind) => !task.reviews[kind] || task.reviews[kind].decision !== 'approve');
    if (missing.length) fail('REVIEWS_INCOMPLETE', 'missing approved reviews: ' + missing.join(', '));
  }

  _assertDistinctReviewer(task, actor, kind) {
    if (task.author && task.author.id === actor.id) fail('SELF_REVIEW_DENIED', 'author cannot review their own work');
    if (task.author && task.author.role === actor.role) fail('ROLE_REVIEW_DENIED', 'author role cannot review the same artifact');
    for (const [otherKind, review] of Object.entries(task.reviews)) {
      if (otherKind === kind) continue;
      if (review.actorId === actor.id) fail('DUPLICATE_REVIEWER', 'the same reviewer cannot approve multiple review stages');
    }
    if (task.reviews[kind]) fail('REVIEW_ALREADY_DONE', 'review stage already decided: ' + kind);
  }

  createTask(actor, input) {
    assertCan(actor, 'task.create');
    if (!input || !input.type || !REQUIRED_REVIEWS[input.type]) fail('TASK_TYPE_INVALID', 'invalid task type');
    if (!input.title) fail('TASK_TITLE_REQUIRED', 'task title is required');
    const task = {
      id: newTaskId(input),
      type: input.type,
      title: input.title,
      collection: input.collection || null,
      priceCny: input.priceCny === undefined ? null : input.priceCny,
      status: 'draft',
      author: null,
      artifact: null,
      reviews: {},
      audit: null,
      findings: [],
      mandateId: null,
      createdAt: this.now(),
      updatedAt: this.now(),
      history: []
    };
    this.tasks.set(task.id, task);
    this._history(task, 'task.create', actor, { type: task.type, collection: task.collection, priceCny: task.priceCny });
    this.ledger.append({ taskId: task.id, action: 'task.create', actor: actor.id, role: actor.role, detail: { type: task.type } });
    return task;
  }

  submit(actor, taskId, artifact) {
    const task = this._task(taskId);
    if (task.status !== 'draft') fail('STATE_TRANSITION_DENIED', 'submit requires draft state');
    assertCan(actor, 'artifact.author:' + task.type);
    if (!artifact || !artifact.title || !artifact.body) fail('ARTIFACT_REQUIRED', 'artifact title and body are required');
    const meta = artifact.meta === undefined ? null : artifact.meta;
    const hash = sha256(canonical({ title: artifact.title, body: artifact.body, meta }));
    assertTransition(task.status, 'content_review');
    task.author = { id: actor.id, role: actor.role };
    task.artifact = { title: artifact.title, body: artifact.body, meta, hash, submittedAt: this.now() };
    task.status = 'content_review';
    this._history(task, 'artifact.submit', actor, { artifactHash: hash });
    this.ledger.append({ taskId, action: 'artifact.submit', actor: actor.id, role: actor.role, artifactHash: hash });
    return task;
  }

  review(actor, taskId, kind, decision, notes) {
    const task = this._task(taskId);
    const required = REQUIRED_REVIEWS[task.type] || [];
    if (!required.includes(kind)) fail('REVIEW_KIND_INVALID', 'review kind not required for this task');
    if (!['approve', 'reject'].includes(decision)) fail('REVIEW_DECISION_INVALID', 'decision must be approve or reject');
    const expected = { content: 'content_review', culture: 'culture_review', finance: 'finance_review' }[kind];
    if (task.status !== expected) fail('STATE_TRANSITION_DENIED', 'review ' + kind + ' requires state ' + expected);
    assertCan(actor, 'artifact.review:' + kind);
    this._assertDistinctReviewer(task, actor, kind);
    task.reviews[kind] = { actorId: actor.id, role: actor.role, decision, notes: notes || '', at: this.now() };
    if (decision === 'reject') {
      assertTransition(task.status, 'rejected');
      task.status = 'rejected';
      this._history(task, 'review.reject', actor, { kind, notes: notes || '' });
      this.ledger.append({ taskId, action: 'review.reject', actor: actor.id, role: actor.role, detail: { kind, notes: notes || '' } });
      return task;
    }
    const next = kind === 'content' ? 'culture_review' : kind === 'culture' ? (requiresFinance(task.type) ? 'finance_review' : 'audit_review') : 'audit_review';
    assertTransition(task.status, next);
    task.status = next;
    this._history(task, 'review.approve', actor, { kind, notes: notes || '' });
    this.ledger.append({ taskId, action: 'review.approve', actor: actor.id, role: actor.role, detail: { kind, notes: notes || '' } });
    return task;
  }

  runAudit(actor, taskId) {
    const task = this._task(taskId);
    if (task.status !== 'audit_review') fail('STATE_TRANSITION_DENIED', 'audit requires audit_review state');
    assertCan(actor, 'audit.run');
    if (task.author && task.author.id === actor.id) fail('SELF_AUDIT_DENIED', 'author cannot audit their own work');
    if (Object.values(task.reviews).some((review) => review.actorId === actor.id)) fail('DUPLICATE_REVIEWER', 'reviewer cannot audit the same task');
    this._requireOpenReviews(task);
    const recomputed = sha256(canonical({ title: task.artifact.title, body: task.artifact.body, meta: task.artifact.meta === undefined ? null : task.artifact.meta }));
    if (recomputed !== task.artifact.hash) {
      task.status = 'frozen';
      this.addFinding(actor, taskId, 'high', 'artifact hash mismatch');
      fail('AUDIT_HASH_MISMATCH', 'artifact hash mismatch');
    }
    if (!this.ledger.verify()) {
      task.status = 'frozen';
      fail('AUDIT_LEDGER_INVALID', 'evidence ledger is invalid');
    }
    task.audit = { actorId: actor.id, role: actor.role, result: 'pass', at: this.now(), artifactHash: recomputed };
    assertTransition(task.status, 'approved');
    task.status = 'approved';
    this._history(task, 'audit.pass', actor, { artifactHash: recomputed });
    this.ledger.append({ taskId, action: 'audit.pass', actor: actor.id, role: actor.role, artifactHash: recomputed });
    return task;
  }

  freeze(actor, taskId, reason) {
    const task = this._task(taskId);
    assertCan(actor, 'audit.freeze');
    assertTransition(task.status, 'frozen');
    task.status = 'frozen';
    this._history(task, 'audit.freeze', actor, { reason: reason || '' });
    this.ledger.append({ taskId, action: 'audit.freeze', actor: actor.id, role: actor.role, detail: { reason: reason || '' } });
    return task;
  }

  schedule(actor, taskId, mandate) {
    const task = this._task(taskId);
    if (task.status !== 'approved') fail('STATE_TRANSITION_DENIED', 'schedule requires approved state');
    assertCan(actor, 'release.schedule');
    if (task.type === 'product' && (task.priceCny === null || task.priceCny === undefined || !Number.isFinite(Number(task.priceCny)))) fail('PRICE_REQUIRED', 'product price must be set before scheduling');
    validateMandate(mandate, { taskType: task.type, collection: task.collection, priceCny: task.priceCny, action: 'schedule', now: this.now() });
    assertTransition(task.status, 'scheduled');
    task.status = 'scheduled';
    task.mandateId = mandate.id;
    this._history(task, 'release.schedule', actor, { mandateId: mandate.id });
    this.ledger.append({ taskId, action: 'release.schedule', actor: actor.id, role: actor.role, detail: { mandateId: mandate.id } });
    return task;
  }

  async publish(actor, taskId, mandate) {
    const task = this._task(taskId);
    if (task.status !== 'scheduled') fail('STATE_TRANSITION_DENIED', 'publish requires scheduled state');
    assertCan(actor, 'release.publish');
    if (task.type === 'product' && (task.priceCny === null || task.priceCny === undefined || !Number.isFinite(Number(task.priceCny)))) fail('PRICE_REQUIRED', 'product price must be set before publishing');
    if (task.findings.some((finding) => finding.status !== 'resolved')) fail('OPEN_FINDINGS', 'task has open findings');
    if (!task.audit || task.audit.result !== 'pass') fail('AUDIT_REQUIRED', 'audit pass is required');
    const draftOnly = !!(this.adapter && this.adapter.draftOnly);
    validateMandate(mandate, { taskType: task.type, collection: task.collection, priceCny: task.priceCny, action: draftOnly ? 'draft' : 'publish', now: this.now() });
    if (!this.adapter) fail('ADAPTER_REQUIRED', 'Shopify adapter is required');
    let draft;
    try {
      draft = await this.adapter.createDraft(task);
    } catch (error) {
      this.ledger.append({ taskId, action: 'shopify.draft.failed', actor: actor.id, role: actor.role, detail: { message: String(error.message || error) } });
      fail('SHOPIFY_DRAFT_FAILED', String(error.message || error));
    }
    if (!draft || draft.ok !== true) {
      this.ledger.append({ taskId, action: 'shopify.draft.failed', actor: actor.id, role: actor.role, detail: { draft } });
      fail('SHOPIFY_DRAFT_FAILED', (draft && draft.error) || 'Shopify draft creation failed');
    }
    const result = await this.adapter.publish(draft, task);
    if (!result || result.ok !== true) {
      this.ledger.append({ taskId, action: 'release.publish.failed', actor: actor.id, role: actor.role, detail: { result } });
      fail('PUBLISH_FAILED', 'publish failed');
    }
    if (result.published !== true) {
      assertTransition(task.status, 'publish_ready');
      task.status = 'publish_ready';
      task.releaseMode = result.draftOnly === true ? 'draft_only' : 'dry_run';
      this._history(task, result.draftOnly === true ? 'release.publish.draft_only' : 'release.publish.dry_run', actor, { draftId: draft.id, mandateId: mandate.id, published: false });
      this.ledger.append({ taskId, action: result.draftOnly === true ? 'release.publish.draft_only' : 'release.publish.dry_run', actor: actor.id, role: actor.role, detail: { draftId: draft.id, mandateId: mandate.id, draftStatus: draft.status || null, published: false } });
      return task;
    }
    assertTransition(task.status, 'published');
    task.status = 'published';
    task.releaseMode = 'published';
    this._history(task, 'release.publish', actor, { draftId: draft.id, mandateId: mandate.id });
    this.ledger.append({ taskId, action: 'release.publish', actor: actor.id, role: actor.role, detail: { draftId: draft.id, mandateId: mandate.id, published: true } });
    return task;
  }

  verify(actor, taskId) {
    const task = this._task(taskId);
    if (!['published', 'publish_ready'].includes(task.status)) fail('STATE_TRANSITION_DENIED', 'verify requires published or publish_ready state');
    assertCan(actor, 'audit.run');
    const from = task.status;
    assertTransition(task.status, 'verified');
    task.status = 'verified';
    this._history(task, 'audit.verify', actor, { from, releaseMode: task.releaseMode || null });
    this.ledger.append({ taskId, action: 'audit.verify', actor: actor.id, role: actor.role, detail: { from, releaseMode: task.releaseMode || null } });
    return task;
  }

  addFinding(actor, taskId, severity, message) {
    const task = this._task(taskId);
    assertCan(actor, 'audit.finding.create');
    const finding = { id: 'FIND-' + sha256({ taskId, message, at: this.now() }).slice(0, 10), severity, message, status: 'open', by: actor.id, at: this.now() };
    task.findings.push(finding);
    this.ledger.append({ taskId, action: 'audit.finding.create', actor: actor.id, role: actor.role, detail: finding });
    return finding;
  }

  get(taskId) {
    return this._task(taskId);
  }

  list() {
    return Array.from(this.tasks.values());
  }

  health() {
    return {
      ledgerValid: this.ledger.verify(),
      tasks: this.tasks.size,
      openFindings: this.list().reduce((sum, task) => sum + task.findings.filter((finding) => finding.status === 'open').length, 0)
    };
  }
}

module.exports = { AgentOrchestrator };
