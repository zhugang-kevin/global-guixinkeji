'use strict';

const STATES = [
  'draft',
  'content_review',
  'culture_review',
  'finance_review',
  'audit_review',
  'approved',
  'scheduled',
  'publish_ready',
  'published',
  'verified',
  'rejected',
  'frozen'
];

const TRANSITIONS = {
  draft: ['content_review', 'rejected', 'frozen'],
  content_review: ['culture_review', 'rejected', 'frozen'],
  culture_review: ['finance_review', 'audit_review', 'rejected', 'frozen'],
  finance_review: ['audit_review', 'rejected', 'frozen'],
  audit_review: ['approved', 'rejected', 'frozen'],
  approved: ['scheduled', 'frozen'],
  scheduled: ['publish_ready', 'published', 'frozen'],
  publish_ready: ['verified', 'frozen'],
  published: ['verified', 'frozen'],
  verified: ['frozen'],
  rejected: ['draft', 'frozen'],
  frozen: ['audit_review', 'rejected']
};

const REQUIRED_REVIEWS = {
  product: ['content', 'culture', 'finance'],
  page: ['content', 'culture'],
  blog: ['content', 'culture'],
  collection: ['content', 'culture'],
  theme: ['content', 'culture']
};

function requiresFinance(taskType) {
  return (REQUIRED_REVIEWS[taskType] || []).includes('finance');
}

function assertTransition(from, to) {
  if (!STATES.includes(from) || !STATES.includes(to)) {
    const error = new Error('unknown transition state: ' + from + ' -> ' + to);
    error.code = 'STATE_UNKNOWN';
    throw error;
  }
  if (!(TRANSITIONS[from] || []).includes(to)) {
    const error = new Error('illegal transition: ' + from + ' -> ' + to);
    error.code = 'STATE_TRANSITION_DENIED';
    throw error;
  }
  return true;
}

module.exports = { STATES, TRANSITIONS, REQUIRED_REVIEWS, requiresFinance, assertTransition };
