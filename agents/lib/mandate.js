'use strict';

const { sha256 } = require('./canonical');

const HUMAN_CONFIRMATION = 'I_AUTHORIZE_AGENT_TEAM';
const TASK_TYPES = ['product', 'page', 'blog', 'collection', 'theme'];

function fail(code, message) {
  const error = new Error(message);
  error.code = code;
  throw error;
}

function grantMandate(actor, input) {
  if (!actor || actor.role !== 'human_principal') fail('HUMAN_PRINCIPAL_REQUIRED', 'only the human principal can grant a mandate');
  if (!input || input.confirmation !== HUMAN_CONFIRMATION) fail('EXPLICIT_CONFIRMATION_REQUIRED', 'explicit human confirmation is required');
  if (!Array.isArray(input.taskTypes) || !input.taskTypes.length) fail('TASK_TYPES_REQUIRED', 'taskTypes is required');
  for (const type of input.taskTypes) if (!TASK_TYPES.includes(type)) fail('TASK_TYPE_INVALID', 'invalid task type: ' + type);
  const expires = Date.parse(input.expiresAt);
  if (!Number.isFinite(expires) || expires <= Date.now()) fail('EXPIRY_INVALID', 'mandate expiry must be in the future');
  const maxPriceCny = Number(input.maxPriceCny);
  if (!Number.isFinite(maxPriceCny) || maxPriceCny < 0) fail('MAX_PRICE_INVALID', 'maxPriceCny must be a non-negative number');
  const mandate = {
    id: 'MDT-' + sha256({ actor: actor.id, at: new Date().toISOString(), taskTypes: input.taskTypes, expiresAt: input.expiresAt }).slice(0, 12),
    status: 'active',
    grantedBy: actor.id,
    grantedAt: new Date().toISOString(),
    expiresAt: new Date(expires).toISOString(),
    taskTypes: input.taskTypes.slice(),
    collections: Array.isArray(input.collections) ? input.collections.slice() : [],
    maxPriceCny,
    allowPublish: input.allowPublish === true,
    allowPriceChange: input.allowPriceChange === true,
    allowRefund: input.allowRefund === true,
    confirmation: HUMAN_CONFIRMATION
  };
  return mandate;
}

function validateMandate(mandate, input) {
  if (!mandate || mandate.status !== 'active') fail('MANDATE_REQUIRED', 'active mandate is required');
  const now = input.now ? new Date(input.now).getTime() : Date.now();
  if (Date.parse(mandate.expiresAt) <= now) fail('MANDATE_EXPIRED', 'mandate has expired');
  if (!mandate.taskTypes.includes(input.taskType)) fail('MANDATE_SCOPE', 'task type is outside the mandate');
  if (input.collection && Array.isArray(mandate.collections) && mandate.collections.length && !mandate.collections.includes(input.collection)) {
    fail('MANDATE_COLLECTION', 'collection is outside the mandate');
  }
  if (input.priceCny !== null && input.priceCny !== undefined && Number(input.priceCny) > Number(mandate.maxPriceCny)) {
    fail('MANDATE_PRICE_LIMIT', 'price exceeds the mandate limit');
  }
  if (input.action === 'publish' && !mandate.allowPublish) {
    fail('MANDATE_PUBLISH_DENIED', 'mandate does not allow publishing');
  }
  if (input.action === 'price_change' && !mandate.allowPriceChange) {
    fail('MANDATE_PRICE_CHANGE_DENIED', 'mandate does not allow price changes');
  }
  if (input.action === 'refund' && !mandate.allowRefund) {
    fail('MANDATE_REFUND_DENIED', 'mandate does not allow refunds');
  }
  return true;
}

module.exports = { HUMAN_CONFIRMATION, TASK_TYPES, grantMandate, validateMandate };
