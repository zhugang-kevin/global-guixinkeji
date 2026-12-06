'use strict';

const fs = require('fs');
const path = require('path');
const { validateLogistics, toMetafields } = require('../agents/lib/logistics');

const file = process.argv[2];
if (!file) {
  console.error('Usage: node tools/dorjea-logistics-check.js <logistics.json>');
  process.exit(2);
}
let input;
try {
  input = JSON.parse(fs.readFileSync(path.resolve(file), 'utf8'));
} catch (error) {
  console.error('JSON_READ_FAILED ' + error.message);
  process.exit(2);
}
const result = validateLogistics(input);
const output = {
  ok: result.ok,
  errors: result.errors,
  warnings: result.warnings,
  normalized: result.normalized,
  metafields: result.ok ? toMetafields(input) : []
};
console.log(JSON.stringify(output, null, 2));
if (!result.ok) process.exit(1);
