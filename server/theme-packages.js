'use strict';
/* 平台主题包目录：交付模块按项目选择主题包，不再把某一个商家主题写死为平台默认。
   现有包：3c-v1（平台 3C 骨架）、dorjea（历史包，保留兼容）。 */
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const PACKAGES = {
  '3c-v1': {
    id: '3c-v1', name: '3C 数码配件 · Signal Grid', dir: 'shopify-3c-v1', validator: 'generic',
    industry: '3C / 数码配件', bestFor: '手机配件、充电线、耳机、智能硬件', style: '深色科技网格 + 数据化规格',
    palette: { accent: '#39e5d0', background: '#f4f7f5', surface: '#ffffff', night: '#06100f' },
    customizable: ['首页', '集合页', '商品页', '内容页', '博客/文章', '页头/页脚', '颜色/字体/圆角/宽度'],
    description: '3C / 电子与智能设备配件主题：Signal Grid 视觉系统、Hero/故事/系列首页、商品图库与规格、筛选排序、搜索、快速加购与抽屉购物车、兼容性页与 JSON-LD。',
    legacy: false
  },
  'home-living-v1': {
    id: 'home-living-v1', name: '家居木作 · Warm Craft', dir: 'shopify-home-living-v1', validator: 'generic',
    industry: '家居 / 木作 / 手工', bestFor: '家具、木制餐具、家居饰品、生活方式品牌', style: '暖纸色 + 杂志衬线 + 手作质感',
    palette: { accent: '#b4532a', background: '#f7f2e8', surface: '#fffdf8', night: '#231812' },
    customizable: ['首页', '集合页', '商品页', '内容页', '博客/文章', '页头/页脚', '颜色/字体/圆角/宽度'],
    description: '暖纸色家居木作主题：材料与尺寸优先、手作工坊叙事、集合筛选、商品图库、FAQ 与完整页面定制。',
    legacy: false
  },
  'apparel-jewelry-v1': {
    id: 'apparel-jewelry-v1', name: '服饰珠宝 · Atelier', dir: 'shopify-apparel-jewelry-v1', validator: 'generic',
    industry: '服饰 / 珠宝 / 配饰', bestFor: '服装、首饰、箱包、时尚配饰', style: '杂志感衬线 + 秀场留白 + 四列商品墙',
    palette: { accent: '#b3536e', background: '#f8f3f4', surface: '#ffffff', night: '#201017' },
    customizable: ['首页', '集合页', '商品页', '内容页', '博客/文章', '页头/页脚', '颜色/字体/圆角/宽度'],
    description: '服饰珠宝主题：尺码与材质优先、画册式叙事、四列商品墙、FAQ 与完整页面定制。',
    legacy: false
  },
  'outdoor-pet-v1': {
    id: 'outdoor-pet-v1', name: '户外宠物 · Trail & Paws', dir: 'shopify-outdoor-pet-v1', validator: 'generic',
    industry: '户外 / 运动 / 宠物', bestFor: '户外装备、运动用品、宠物用品', style: '自然绿 + 人文无衬线 + 耐用功能感',
    palette: { accent: '#c96a16', background: '#f4f7f1', surface: '#ffffff', night: '#0c1a13' },
    customizable: ['首页', '集合页', '商品页', '内容页', '博客/文章', '页头/页脚', '颜色/字体/圆角/宽度'],
    description: '户外宠物主题：尺寸/材质/使用场景优先、深色场景叙事、筛选排序与完整页面定制。',
    legacy: false
  },
  'handmade-art-v1': {
    id: 'handmade-art-v1', name: '手工艺文创 · Studio Craft', dir: 'shopify-handmade-art-v1', validator: 'generic',
    industry: '手工艺 / 文创 / 艺术', bestFor: '手工艺品、文创礼品、茶器、香品、艺术衍生品', style: '暖金 + 衬线 + 双列画册节奏',
    palette: { accent: '#b8892d', background: '#f8f4ec', surface: '#fffdf9', night: '#1b1610' },
    customizable: ['首页', '集合页', '商品页', '内容页', '博客/文章', '页头/页脚', '颜色/字体/圆角/宽度'],
    description: '手工艺文创主题：小批量手作叙事、材料与工艺说明、画册式双列商品墙与完整页面定制。',
    legacy: false
  },
  'b2b-factory-v1': {
    id: 'b2b-factory-v1', name: '工厂精品 B2B · Factory Direct', dir: 'shopify-b2b-factory-v1', validator: 'generic',
    industry: '工厂 / B2B / 批发', bestFor: '工厂直供、OEM/ODM、批发询盘、工业品', style: '商务蓝 + 人文无衬线 + 能力型首页',
    palette: { accent: '#2563eb', background: '#f2f6fb', surface: '#ffffff', night: '#0b1526' },
    customizable: ['首页', '集合页', '商品页', '内容页', '博客/文章', '页头/页脚', '颜色/字体/圆角/宽度'],
    description: '工厂精品 B2B 主题：工厂能力与资质叙事、产品规格、询盘引导、四列产品墙与完整页面定制。',
    legacy: false
  },
  'dorjea': {
    id: 'dorjea', name: 'DORJEA 主题包（历史）', dir: 'dorjea-theme', validator: 'dorjea',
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
    return { id: p.id, name: p.name, dir: p.dir, legacy: p.legacy, description: p.description, exists: p.exists,
      industry: p.industry || '', bestFor: p.bestFor || '', style: p.style || '', palette: p.palette || null,
      customizable: p.customizable || [] };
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
