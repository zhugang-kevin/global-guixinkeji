'use strict';

class ShopifyDryRunAdapter {
  constructor() {
    this.dryRun = true;
  }

  createDraft(task) {
    if (!task || !task.artifact || !task.artifact.hash) {
      return { ok: false, error: 'artifact hash required' };
    }
    return {
      ok: true,
      dryRun: true,
      id: 'dry-draft-' + task.artifact.hash.slice(0, 12),
      taskId: task.id,
      published: false
    };
  }

  publish(draft) {
    return {
      ok: true,
      dryRun: true,
      published: false,
      wouldPublish: true,
      draftId: draft.id
    };
  }
}

module.exports = { ShopifyDryRunAdapter };
