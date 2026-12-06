'use strict';

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..', '..');
const THEME = path.resolve(ROOT, process.env.DORJEA_OS2_THEME_DIR || 'dorjea-theme-os2');
const skipShopify = process.argv.includes('--skip-shopify-check');
const shopifyRunner = process.platform === 'win32'
  ? path.join(process.env.APPDATA || '', 'npm', 'node_modules', '@shopify', 'cli', 'bin', 'run.js')
  : null;

const run = (label, command, args, options = {}) => {
  console.log(`\n== ${label} ==`);
  const result = spawnSync(command, args, { cwd: ROOT, stdio: 'inherit', ...options });
  if (result.status !== 0) {
    console.error(`\nFAIL ${label}`);
    process.exit(result.status || 1);
  }
};

run('OS2 schema and token validation', process.execPath, [path.join(ROOT, 'tools/os2/validate-dorjea-os2.js')]);
run('OS2 template and block inventory', process.execPath, [path.join(ROOT, 'tools/os2/check-os2-templates.js')]);
run('Live vs OS2 theme diff', process.execPath, [path.join(ROOT, 'tools/os2/diff-theme.js')]);

if (!skipShopify) {
  if (shopifyRunner && fs.existsSync(shopifyRunner)) {
    run('Shopify Theme Check', process.execPath, [shopifyRunner, 'theme', 'check', '--path', THEME]);
  } else {
    run('Shopify Theme Check', 'shopify', ['theme', 'check', '--path', THEME], { shell: process.platform === 'win32' });
  }
}

run('Package OS2 theme', process.execPath, [path.join(ROOT, 'tools/os2/pack-theme.js')]);

console.log('\nPASS: OS2 validation, theme check and package build completed.');
