#!/usr/bin/env node
/* ============================================================
   audit-ux.js — 商业语言门禁（用户可见文案不得出现技术词汇）
   ------------------------------------------------------------
   为什么需要这个工具：
   这个系统服务的是不懂电商、不懂电脑的普通人。界面上一旦出现
   「契约 / 哈希链 / 租户 / 字段 / API / JSON / verified=false」，
   用户就看不懂、不敢用，产品就退回成"技术人员的后台"。
   所以语言本身必须是可机器判定的验收项，不能靠人自觉。

   判定规则（三条）：
   1) 禁止词：用户可见的中文字符串里出现 IT 技术词 → 直接不通过；
   2) 行业词：报关 / 结汇 / 9610 / CITES / HS / IPPC 等属商业与政策
      术语，允许保留，但纯英文缩写必须在同一句里带中文解释；
   3) 覆盖度：每个视图必须有标题与说明、每个空状态必须给出下一步，
      防止"把词删干净"变成"把内容删空"。

   自检不做假绿：
   - 断言扫描文件数、扫描到的中文串数、禁止词条数不低于门槛；
   - 任一门槛不满足即判失败，不允许空集恒真。
   ============================================================ */
'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const APP = path.join(ROOT, 'app');

/* ------------------------------------------------------------
   1. 禁止词（IT 技术词，用户不需要也看不懂）
   ------------------------------------------------------------ */
const FORBIDDEN = [
  // —— 系统结构类 ——
  'API', 'JSON', 'CSV', 'HTTP', 'HTTPS', 'UTF-8', 'localhost', '127.0.0.1', '端口',
  '后端', '前端', '服务端', '数据库', '实例', '进程', '部署', '运行时', '缓存', '轮询', '异步',
  '模块', '租户', '契约', '边界层', '路由', '端点', '字段', '参数', '接口', '调用', '鉴权',
  '校验', '回归', '套件', '断言', '降级', '写死', '渲染', '派发', '链路', '快照', '指纹',
  '错误码', '哈希链', '审计链', 'hashchain', 'sha256', 'SHA-256', 'MD5', 'schema', 'enum',
  'payload', 'token', 'session', 'scope', 'owner', 'tenant', 'provider', 'lifecycle', 'pipeline',
  'verified', 'officialReceipt', 'NO_CREDENTIAL', 'aiVerified', 'costCny', 'rulepack', 'packId',
  'handoff', 'RPA', 'SEO', 'GEO', 'AEO', 'AIEO', 'SDK', 'REST',
  // —— 本项目内部命名，绝不能出现在界面上 ——
  'platform-api', 'Listing'
];

/* ------------------------------------------------------------
   2. 行业词（允许，但纯英文缩写必须带中文解释）
   ------------------------------------------------------------ */
const GLOSSED = {
  '9610': ['跨境电商', '监管方式', '出口'],
  'CITES': ['濒危', '公约'],
  'IPPC': ['熏蒸', '木质', '标识'],
  'HS': ['商品编码', '编码', '税则'],
  'SKU': ['货号', '单品', '款式'],
  'MOQ': ['起订', '最小']
};

/* ------------------------------------------------------------
   3. 覆盖度要求（防止删词变成删内容）
   ------------------------------------------------------------ */
const REQUIRED_VIEWS = [
  'dash', 'listings', 'factory', 'ai', 'settlement', 'customs',
  'logistics', 'nodes', 'rpa', 'eco', 'changes', 'support', 'admin'
];
const REQUIRED_BUSINESS_WORDS = [
  '生意', '成本', '利润', '报关', '物流', '收款', '结算', '商品', '客户', '服务'
];

/* ------------------------------------------------------------
   扫描实现：只取字符串字面量，只取含中文的（用户真正看得见的）
   ------------------------------------------------------------ */
function stripComments(src) {
  const noBlock = src.replace(/\/\*[\s\S]*?\*\//g, m => m.replace(/[^\n]/g, ' '));
  return noBlock.split('\n').map(line => {
    let inStr = null;
    for (let i = 0; i < line.length; i++) {
      const c = line[i];
      if (inStr) {
        if (c === '\\') { i++; continue; }
        if (c === inStr) inStr = null;
        continue;
      }
      if (c === '"' || c === "'" || c === '`') { inStr = c; continue; }
      if (c === '/' && line[i + 1] === '/') return line.slice(0, i);
    }
    return line;
  });
}

function collectStrings(file) {
  const out = [];
  const lines = stripComments(fs.readFileSync(file, 'utf8'));
  lines.forEach((line, idx) => {
    const re = /(['"`])((?:\\.|(?!\1)[\s\S])*?)\1/g;
    let m;
    while ((m = re.exec(line))) {
      // URL / mailto 不是用户可见文案，先剔除再判禁词；
      // 否则 href="https://beian.miit.gov.cn/" 会被误报成技术词。
      const s = m[2].replace(/https?:\/\/[^\s"'<>]+/gi, '').replace(/mailto:[^\s"'<>]+/gi, '');
      if (!/[\u4e00-\u9fa5]/.test(s)) continue;
      out.push({ file, line: idx + 1, text: s });
    }
  });
  return out;
}

function walk(dir, acc) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, acc);
    else if (/\.(js|html)$/.test(e.name)) acc.push(p);
  }
  return acc;
}

function wordHit(text, word) {
  // 英文词用词边界，中文词直接包含判断
  if (/^[A-Za-z0-9_\-. ]+$/.test(word)) {
    const esc = word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp('(^|[^A-Za-z0-9_])' + esc + '([^A-Za-z0-9_]|$)', 'i').test(text);
  }
  return text.indexOf(word) >= 0;
}

function run() {
  const files = walk(APP, []);
  const results = [];
  const issues = [];

  function check(group, name, ok, detail) {
    results.push({ group, name, ok, detail });
    if (!ok) issues.push({ group, name, detail });
  }

  /* —— 门槛 1：扫描范围非空 —— */
  check('扫描', '扫描到前端文件 ≥ 6 个', files.length >= 6, '实际 ' + files.length + ' 个');

  const all = [];
  files.forEach(f => all.push(...collectStrings(f)));

  /* —— 门槛 2：扫描到的中文串非空（否则空集恒真） —— */
  check('扫描', '扫描到用户可见中文文案 ≥ 300 条', all.length >= 300, '实际 ' + all.length + ' 条');

  /* —— 门槛 3：禁止词表非空 —— */
  check('标准', '禁止词表 ≥ 50 条', FORBIDDEN.length >= 50, '实际 ' + FORBIDDEN.length + ' 条');

  /* —— 规则 1：禁止词零命中 —— */
  const violations = [];
  for (const s of all) {
    for (const w of FORBIDDEN) {
      if (wordHit(s.text, w)) {
        violations.push({
          file: path.relative(ROOT, s.file).replace(/\\/g, '/'),
          line: s.line, word: w, text: s.text.slice(0, 120)
        });
      }
    }
  }
  check('禁止词', '用户可见文案零技术词',
    violations.length === 0,
    violations.length === 0
      ? '共扫描 ' + all.length + ' 条文案，全部通过'
      : violations.length + ' 处违规：' + violations.slice(0, 6).map(v => v.file + ':' + v.line + '[' + v.word + ']').join(' / '));

  /* —— 规则 2：行业缩写必须带中文解释 —— */
  const badGloss = [];
  for (const s of all) {
    for (const abbr of Object.keys(GLOSSED)) {
      if (!wordHit(s.text, abbr)) continue;
      const glosses = GLOSSED[abbr];
      const hasGloss = glosses.some(g => s.text.indexOf(g) >= 0);
      if (!hasGloss) badGloss.push({ file: s.file, line: s.line, abbr, text: s.text.slice(0, 120) });
    }
  }
  check('行业词', '行业缩写均带中文解释（9610/CITES/HS/IPPC/SKU/MOQ）',
    badGloss.length === 0,
    badGloss.length === 0
      ? '全部带解释'
      : badGloss.length + ' 处缺解释：' + badGloss.slice(0, 5).map(b => b.abbr + '@' + b.line).join(' / '));

  /* —— 规则 3a：导航覆盖全部业务视图，且用商业语言命名 —— */
  const shellSrc = fs.readFileSync(path.join(APP, 'js', 'shell.js'), 'utf8');
  const missingViews = REQUIRED_VIEWS.filter(id => shellSrc.indexOf("id: '" + id + "'") < 0);
  check('覆盖度', '导航覆盖全部 ' + REQUIRED_VIEWS.length + ' 个业务视图',
    missingViews.length === 0,
    missingViews.length === 0 ? '全部覆盖' : '缺：' + missingViews.join(','));

  /* —— 规则 3b：导航标签不含技术词（单独再查一遍，防止拼装绕过字符串扫描） —— */
  const labelMatches = shellSrc.match(/label:\s*'([^']+)'/g) || [];
  const badLabels = labelMatches.filter(l => FORBIDDEN.some(w => wordHit(l, w)));
  check('覆盖度', '导航标签全部为商业语言',
    labelMatches.length >= 13 && badLabels.length === 0,
    '标签 ' + labelMatches.length + ' 个，含技术词 ' + badLabels.length + ' 个' +
    (badLabels.length ? '：' + badLabels.join(',') : ''));

  /* —— 规则 3c：每个视图都有标题与说明 —— */
  const viewsSrc = fs.readFileSync(path.join(APP, 'js', 'views.js'), 'utf8');
  const heads = (viewsSrc.match(/pageHead\(/g) || []).length;
  check('覆盖度', '每个视图都渲染标题与说明（pageHead ≥ 13）',
    heads >= 13, '实际 ' + heads + ' 处');
  check('覆盖度', '每个 pageHead 都带说明文案',
    /pageHead\('[^']+',\s*'[^']{8,}'/.test(viewsSrc) &&
    (viewsSrc.match(/pageHead\('[^']+',\s*'[^']{8,}'/g) || []).length >= 12,
    '带说明的 pageHead ' + (viewsSrc.match(/pageHead\('[^']+',\s*'[^']{8,}'/g) || []).length + ' 处');

  /* —— 规则 3d：关键商业词必须真实存在（防删空） —— */
  const joined = all.map(s => s.text).join('\n');
  const missingBiz = REQUIRED_BUSINESS_WORDS.filter(w => joined.indexOf(w) < 0);
  check('覆盖度', '关键商业词全部出现（' + REQUIRED_BUSINESS_WORDS.length + ' 个）',
    missingBiz.length === 0,
    missingBiz.length === 0 ? '全部出现' : '缺：' + missingBiz.join(','));

  /* —— 规则 3e：错误提示必须翻译成人话（不能把内部代码直接弹给用户） —— */
  const coreSrc = fs.readFileSync(path.join(APP, 'js', 'core.js'), 'utf8');
  check('错误提示', '前端有人话翻译表（EXPLAIN）且被使用',
    /var\s+EXPLAIN\s*=/.test(coreSrc) && /EXPLAIN\[/.test(coreSrc),
    /var\s+EXPLAIN\s*=/.test(coreSrc) ? '已接入' : '缺少翻译表');
  check('错误提示', '不再把内部错误码拼进用户提示',
    !/toastErr\(\s*\(e && e\.code \? '\[' \+ e\.code \+ '\] '/.test(coreSrc),
    /toastErr\(\s*\(e && e\.code \? '\[' \+ e\.code \+ '\] '/.test(coreSrc) ? '仍在拼接 [CODE]' : '已移除');

  /* —— 品牌全国化：文字与配色都要换，不能只换字 ——
     第十八轮踩过的坑：品牌名改成「外贸系统」，但 CSS 主色还是藏区琥珀 #b45309，
     登录按钮仍是橙棕色，警告色与品牌色同值 —— 这就是「片面的修改」。
     下面三项把这件事变成机器可判定，防止下次又只改一半。 */
  const CSS = fs.readFileSync(path.join(APP, 'css', 'app.css'), 'utf8');
  const varOf = (name) => {
    const m = CSS.match(new RegExp('--' + name + ':\\s*(#[0-9a-fA-F]{3,8})'));
    return m ? m[1].toLowerCase() : null;
  };
  const hexRgb = (h) => {
    let s = h.replace('#', '');
    if (s.length === 3) s = s.split('').map(c => c + c).join('');
    return [parseInt(s.slice(0, 2), 16), parseInt(s.slice(2, 4), 16), parseInt(s.slice(4, 6), 16)];
  };
  const brand = varOf('brand');
  const warn = varOf('warn');
  const navBrand = varOf('nav-brand');
  const LEGACY_BRAND = ['#b45309', '#92400e', '#e8a33d', '#7c3f06'];
  const brandRgb = brand ? hexRgb(brand) : null;

  check('品牌', '品牌主色已换成青色系（不再用藏区琥珀棕）',
    !!brand && LEGACY_BRAND.indexOf(brand) < 0 && brandRgb[1] > brandRgb[0] && brandRgb[1] > brandRgb[2],
    'brand=' + brand + ' rgb=' + (brandRgb ? brandRgb.join(',') : '?'));

  check('品牌', '警告色与品牌色分离（同一个值会让提示看起来像品牌强调）',
    !!warn && warn !== brand && LEGACY_BRAND.indexOf(warn) >= 0,
    'warn=' + warn + ' brand=' + brand);

  check('品牌', '导航品牌标不再用旧金色',
    !!navBrand && LEGACY_BRAND.indexOf(navBrand) < 0,
    'nav-brand=' + navBrand);

  // 默认按钮必须是「白底描边」的次操作，否则每个按钮都是一块实心色，主操作被淹没
  check('品牌', '默认按钮为次操作（白底描边）、主操作为实心渐变',
    /\.btn\s*\{[^}]*background:\s*var\(--surface\)/.test(CSS) &&
    /\.btn\.primary\s*\{[^}]*linear-gradient/.test(CSS),
    '默认=' + (/\.btn\s*\{[^}]*background:\s*var\(--surface\)/.test(CSS) ? '描边' : '实心') +
    ' 主操作=' + (/\.btn\.primary\s*\{[^}]*linear-gradient/.test(CSS) ? '渐变' : '缺失'));

  // 品牌文案：标题、slogan、bottom line 必须都在前端真实存在，且默认品牌不含地域词
  const brandBlock = (coreSrc.match(/var DEFAULT_BRAND = \{[\s\S]*?\};/) || [''])[0];
  const taglineBlock = (coreSrc.match(/var DEFAULT_TAGLINE = \{[\s\S]*?\};/) || [''])[0];
  check('品牌', '品牌名 / slogan / bottom line 三件都在前端真实存在',
    /外贸系统/.test(brandBlock) && /把货卖到国外/.test(taglineBlock) && /第一单/.test(taglineBlock),
    'brand=' + (/外贸系统/.test(brandBlock) ? '有' : '缺') +
    ' slogan=' + (/把货卖到国外/.test(taglineBlock) ? '有' : '缺') +
    ' bottomLine=' + (/第一单/.test(taglineBlock) ? '有' : '缺'));

  check('品牌', '默认品牌里不含地域限定词（不能只在全国化文档里说，代码也要干净）',
    !!brandBlock && !/藏区|藏族|西藏|拉萨|Tibet/i.test(brandBlock) &&
    !/藏区|藏族|西藏|拉萨|Tibet/i.test(taglineBlock),
    brandBlock ? '已检查 DEFAULT_BRAND / DEFAULT_TAGLINE' : '未找到品牌常量');

  /* —— 输出 —— */
  const pass = results.filter(r => r.ok).length;
  const bad = results.filter(r => !r.ok);

  if (process.argv.indexOf('--json') >= 0) {
    console.log(JSON.stringify({ ok: bad.length === 0, pass, total: results.length, results, issues, violations }, null, 2));
    process.exit(bad.length === 0 ? 0 : 1);
  }

  results.forEach(r => {
    console.log((r.ok ? '  ✅ ' : '  ❌ ') + '[' + r.group + '] ' + r.name +
      (r.detail ? ' → ' + r.detail : ''));
  });
  if (violations.length) {
    console.log('\n—— 违规明细（前 60 条）——');
    violations.slice(0, 60).forEach(v => {
      console.log('  ' + v.file + ':' + v.line + '  [' + v.word + ']  ' + v.text);
    });
    if (violations.length > 60) console.log('  … 另有 ' + (violations.length - 60) + ' 处');
  }

  console.log('\n商业语言门禁：通过 ' + pass + ' / 失败 ' + bad.length + '（共 ' + results.length + ' 项）');
  process.exit(bad.length === 0 ? 0 : 1);
}

run();
