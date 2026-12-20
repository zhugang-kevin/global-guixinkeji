'use strict';
/* 平台主题包目录：交付模块按项目选择主题包，不再把某一个商家主题写死为平台默认。
   现有包：3c-v1（平台 3C 骨架）、dorjea（历史包，保留兼容）。 */
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const PACKAGES = {
  '3c-v1': {
    id: '3c-v1', name: '3C 配件主题 V1', dir: 'shopify-3c-v1', validator: 'generic',
    description: '3C / 电子与智能设备配件主题：Signal Grid 视觉系统、Hero/故事/系列首页、商品图库与规格、筛选排序、搜索、快速加购与抽屉购物车、兼容性页与 JSON-LD。',
    legacy: false
  },
  'dorjea': {
    id: 'dorjea', name: 'DORJEA 主题包（历史）', dir: 'dorjea-theme', validator: 'dorjea',
    description: '历史 DORJEA 主题包；仅用于历史交付兼容，不作为平台新项目默认。',
    legacy: true
  }
};

function defaultId() {
  const env = String(process.env.GUIXIN_THEME_PACKAGE || '').trim();
  if (Object.hasOwn(PACKAGES, env) && !PACKAGES[env].legacy) return env;
  return '3c-v1';
}
function get(id) {
  const key = String(id || '').trim();
  if (!Object.hasOwn(PACKAGES, key)) return null;
  const pkg = PACKAGES[key];
  const dir = path.join(ROOT, pkg.dir);
  return Object.assign({}, pkg, { root: dir, exists: fs.existsSync(dir) });
}
function list() {
  return Object.keys(PACKAGES).map(id => {
    const p = get(id);
    return { id: p.id, name: p.name, dir: p.dir, legacy: p.legacy, description: p.description, exists: p.exists };
  });
}
function validateGeneric(root) {
  const errors = [];
  let checks = 0;
  const check = (cond, msg) => { checks++; if (!cond) errors.push(msg); };
  check(fs.existsSync(root), '主题包目录不存在');
  if (!fs.existsSync(root)) return { ok: false, checks, warnings: 0, errors: errors.length, output: errors.join('\n') };
  const required = ['layout/theme.liquid', 'config/settings_schema.json', 'templates/index.json'];
  for (const rel of required) {
    const full = path.join(root, rel);
    check(fs.existsSync(full) && fs.statSync(full).size > 0, '缺少或为空的必需文件：' + rel);
  }
  const scanDirs = ['config', 'templates', 'locales'];
  for (const d of scanDirs) {
    const dir = path.join(root, d);
    if (!fs.existsSync(dir)) continue;
    for (const name of fs.readdirSync(dir)) {
      if (!name.endsWith('.json')) continue;
      const full = path.join(dir, name);
      try { JSON.parse(fs.readFileSync(full, 'utf8')); checks++; }
      catch (e) { checks++; errors.push('JSON 无法解析：' + path.relative(root, full)); }
    }
  }
  const layout = fs.existsSync(path.join(root, 'layout/theme.liquid')) ? fs.readFileSync(path.join(root, 'layout/theme.liquid'), 'utf8') : '';
  check(/content_for_layout/.test(layout), 'layout/theme.liquid 缺少 content_for_layout');
  check(/content_for_header/.test(layout), 'layout/theme.liquid 缺少 content_for_header');
  const output = errors.length ? errors.join('\n') : 'Generic theme package checks passed: ' + checks;
  return { ok: errors.length === 0, checks, warnings: 0, errors: errors.length, output };
}
function validateLocal(id, root) {
  const pkg = get(id || defaultId());
  if (!pkg) return { ok: false, code: 'THEME_PACKAGE_UNKNOWN', msg: '请先选择已登记的主题包' };
  const target = root || (pkg && pkg.root);
  if (!target || !fs.existsSync(target)) return { ok: false, code: 'THEME_PACKAGE_MISSING', msg: '服务器上没有主题包目录', validation: { ok: false, checks: 0, warnings: 0, errors: 1, output: '目录不存在' } };
  if (pkg && pkg.validator === 'dorjea') {
    const validator = path.join(ROOT, 'tools', 'validate-dorjea-theme.js');
    let result;
    try {
      result = spawnSync(process.execPath, [validator], {
        env: Object.assign({}, process.env, { GUIXIN_THEME_DIR: target }),
        encoding: 'utf8', timeout: 30000, maxBuffer: 2 * 1024 * 1024
      });
    } catch (e) {
      return { ok: false, code: 'THEME_LOCAL_VALIDATION_FAILED', msg: String(e.message || e), validation: { ok: false, checks: 0, warnings: 0, errors: 1, output: String(e.message || e) } };
    }
    const output = String(result.stdout || '') + String(result.stderr || '');
    const count = /Checks:\s*(\d+)/.exec(output);
    const warnings = /Warnings:\s*(\d+)/.exec(output);
    const errors = /Errors:\s*(\d+)/.exec(output);
    const validation = {
      ok: result.status === 0 && !result.error,
      checks: count ? Number(count[1]) : 0,
      warnings: warnings ? Number(warnings[1]) : 0,
      errors: errors ? Number(errors[1]) : 0,
      output: output.slice(-2000)
    };
    if (!validation.ok) return { ok: false, code: 'THEME_LOCAL_VALIDATION_FAILED', msg: '本地主题校验未通过；修复前不解析凭证、不调用 Shopify', validation };
    return { ok: true, validation };
  }
  const validation = validateGeneric(target);
  if (!validation.ok) return { ok: false, code: 'THEME_LOCAL_VALIDATION_FAILED', msg: '本地主题校验未通过；修复前不解析凭证、不调用 Shopify', validation };
  return { ok: true, validation };
}

module.exports = { PACKAGES, defaultId, get, list, validateLocal, validateGeneric };
