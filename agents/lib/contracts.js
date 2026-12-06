'use strict';

const roles = require('../contracts/roles.json');

const HUMAN_ONLY = ['mandate.grant', 'kyc.manage', 'legal.sign', 'payment.manage', 'exception.approve'];

function roleMap() {
  const map = new Map();
  for (const role of roles.roles) map.set(role.id, role);
  return map;
}

function getRole(roleId) {
  const role = roleMap().get(roleId);
  if (!role) {
    const error = new Error('unknown role: ' + roleId);
    error.code = 'UNKNOWN_ROLE';
    throw error;
  }
  return role;
}

function can(roleId, action) {
  const role = getRole(roleId);
  return Array.isArray(role.can) && role.can.includes(action);
}

function assertCan(actor, action) {
  if (!actor || !actor.role) {
    const error = new Error('actor role is required');
    error.code = 'ROLE_REQUIRED';
    throw error;
  }
  if (!can(actor.role, action)) {
    const error = new Error(actor.role + ' cannot ' + action);
    error.code = 'FORBIDDEN';
    error.role = actor.role;
    error.action = action;
    throw error;
  }
}

function validateContracts() {
  const map = roleMap();
  if (map.size !== roles.roles.length) throw new Error('duplicate role ids');
  for (const role of roles.roles) {
    if (!role.id || !role.type || !Array.isArray(role.can) || !Array.isArray(role.cannot)) {
      throw new Error('invalid role contract: ' + role.id);
    }
    if (role.type === 'agent') {
      for (const action of HUMAN_ONLY) {
        if (role.can.includes(action)) throw new Error('agent role ' + role.id + ' cannot hold human-only action ' + action);
      }
    }
    if (role.type === 'human') {
      if (role.can.includes('release.publish')) throw new Error('human role must not publish directly');
      if (role.can.includes('artifact.author')) throw new Error('human role must not be a daily author');
    }
  }
  if (!can('release_manager', 'release.publish')) throw new Error('release_manager must publish');
  if (can('shopify_ops', 'release.publish')) throw new Error('shopify_ops must not publish');
  if (can('audit', 'artifact.fix')) throw new Error('audit must not fix');
  if (can('finance', 'finance.approve')) throw new Error('finance must not self-approve');
  return true;
}

module.exports = { roles, roleMap, getRole, can, assertCan, validateContracts, HUMAN_ONLY };
