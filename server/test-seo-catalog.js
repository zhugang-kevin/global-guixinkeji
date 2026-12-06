// ============================================================
// test-seo-catalog.js — 完整 SEO/GEO/AEO/AIEO 判据目录回归
// 反假象两条硬规则：
//   ① 每条「可判定」判据在空页面 {} 上必须判失败（杜绝空集恒真 / 恒真占位）
//   ② 每条「可判定」判据在一张真实完整页面上必须判通过（杜绝永远判失败的摆设）
//   ③ 需外部数据的项必须显式 verdict=unverifiable，pass=null，且带 requires/howToVerify
// ============================================================
require('./test-setup');
const seo = require('./seo-auditor');

let pass = 0, fail = 0; const failures = [];
function ok(name, cond, extra) {
  if (cond) { pass++; console.log('  ✅ ' + name); }
  else { fail++; failures.push(name); console.log('  ❌ ' + name + (extra === undefined ? '' : ' → ' + extra)); }
}
function section(t) { console.log('\n[' + t + ']'); }

const CANON = 'https://example.com/p/yak-wool-shawl';
const Q1 = 'Is it handmade?';
const Q2 = 'How is it shipped?';

// 一张真实、完整、可被所有静态判据满足的商品页（不是把布尔值直接喂给审计器）
const COMPLETE_PAGE = `<!doctype html><html lang="en-US"><head>
<meta charset="UTF-8">
<title>Handmade Yak Wool Shawl | Tibet Craft</title>
<meta name="description" content="Authentic handmade yak wool shawl woven by a highland family workshop in Lhasa, shipped worldwide with tracked delivery and careful packaging.">
<meta name="author" content="Tibetan Handcraft Workshop">
<meta name="robots" content="index,follow">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="theme-color" content="#2b6c6a">
<link rel="canonical" href="${CANON}">
<link rel="alternate" hreflang="x-default" href="${CANON}">
<link rel="alternate" hreflang="en" href="https://example.com/en/p/yak-wool-shawl">
<link rel="alternate" hreflang="zh" href="https://example.com/zh/p/yak-wool-shawl">
<link rel="icon" href="/favicon.ico">
<meta property="og:title" content="Handmade Yak Wool Shawl">
<meta property="og:description" content="Authentic handmade yak wool shawl from a highland workshop in Lhasa, Tibet.">
<meta property="og:image" content="https://example.com/img/shawl.jpg">
<meta property="og:image:alt" content="Folded hand woven yak wool shawl in natural cream">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:url" content="${CANON}">
<meta property="og:type" content="product">
<meta property="og:site_name" content="Tibetan Handcraft Workshop">
<meta property="og:locale" content="en_US">
<meta property="og:locale:alternate" content="zh_CN">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="Handmade Yak Wool Shawl">
<meta name="twitter:description" content="Hand woven yak wool shawl from Lhasa, shipped worldwide.">
<script type="application/ld+json">{"@context":"https://schema.org","@type":"Organization","name":"Tibetan Handcraft Workshop","url":"https://example.com","logo":"https://example.com/img/logo.png","description":"A highland family workshop weaving yak wool shawls in Lhasa.","sameAs":["https://example.org/workshop"],"contactPoint":{"@type":"ContactPoint","email":"hello@example.com"},"address":{"@type":"PostalAddress","addressLocality":"Lhasa","addressCountry":"CN"}}</script>
<script type="application/ld+json">{"@context":"https://schema.org","@type":"Product","name":"Handmade Yak Wool Shawl","description":"A hand woven yak wool shawl made by a highland family workshop.","offers":{"@type":"Offer","price":"45.00","priceCurrency":"USD","availability":"https://schema.org/InStock"}}</script>
<script type="application/ld+json">{"@context":"https://schema.org","@type":"BreadcrumbList","itemListElement":[{"@type":"ListItem","position":1,"name":"Home"}]}</script>
<script type="application/ld+json">{"@context":"https://schema.org","@type":"Article","headline":"How a yak wool shawl is woven","datePublished":"2026-01-12","dateModified":"2026-11-01","license":"https://creativecommons.org/licenses/by/4.0/","author":{"@type":"Person","name":"Drolma","sameAs":"https://example.org/drolma"}}</script>
<script type="application/ld+json">{"@context":"https://schema.org","@type":"FAQPage","mainEntity":[{"@type":"Question","name":"${Q1}","acceptedAnswer":{"@type":"Answer","text":"Yes. Every shawl is hand woven on a family loom in Lhasa, so no two pieces are identical."}},{"@type":"Question","name":"${Q2}","acceptedAnswer":{"@type":"Answer","text":"We ship worldwide with tracked delivery from our consolidation warehouse, usually within three business days."}}]}</script>
</head><body>
<nav><a href="/en/p/yak-wool-shawl">English version</a> <a href="/privacy">Privacy Policy</a> <a href="/contact">Contact the workshop</a> <a href="/shipping">Shipping and returns</a> <a href="https://example.org/about">About our cooperative</a></nav>
<main>
<h1>Handmade Yak Wool Shawl</h1>
<p>Yes. Every shawl is hand woven on a family loom in Lhasa by a small highland cooperative, using yak wool gathered during the spring combing season. The fibre is washed by hand, spun into a soft yarn, and woven over several days on a traditional backstrap loom. Because the process is entirely manual, each piece carries small variations in texture and shade that mark it as genuinely handmade rather than machine produced. We work directly with the weaving families, pay in advance for each batch, and record the artisan who made every shawl so that the origin of the piece can always be traced. The finished textile is light, warm, and unusually durable, and it is packed in a plain recycled cotton sleeve with a short note about the maker and the region where the wool was collected.</p>
<h2>${Q1}</h2>
<p>Each shawl is woven by hand, dried naturally, and inspected twice before it leaves the workshop. The edges are finished without machine stitching, and the natural cream colour comes from the wool itself rather than from bleaching.</p>
<h2>${Q2}</h2>
<p>Orders are consolidated in Lhasa and shipped worldwide with tracking. Delivery times vary by destination, and the shipping page lists current estimates for each region along with the returns policy and the steps to request an exchange.</p>
<h2>Materials and care</h2>
<p>Yak wool is naturally insulating and breathable. Hand wash in cool water, reshape while damp, and dry flat away from direct sunlight. Do not tumble dry. With basic care the textile keeps its shape for many seasons.</p>
<table><tr><th>Property</th><th>Detail</th></tr><tr><td>Material</td><td>100 percent yak wool</td></tr><tr><td>Origin</td><td>Lhasa, Tibet</td></tr></table>
<dl><dt>Backstrap loom</dt><dd>A traditional loom tensioned by the weaver, used for every shawl.</dd><dt>Spring combing</dt><dd>The seasonal collection of soft undercoat fibre.</dd></dl>
<img src="https://example.com/img/shawl.jpg" width="1200" height="630" alt="Folded hand woven yak wool shawl">
<img src="https://example.com/img/detail.jpg" width="800" height="600" alt="Close detail of the hand woven edge">
<h2>Source and attribution</h2>
<p>Workshop details are documented in <cite>the cooperative production log</cite>, and every claim on this page can be checked against that record.</p>
</main>
<footer><a href="/privacy">Privacy Policy</a> · <a href="/contact">Contact the workshop</a> · <a href="/shipping">Shipping and returns</a></footer>
</body></html>`;

section('A 目录完整性与声明真实性');
ok('门禁硬规则仍为 21 条（发布行为不变）', seo.CHECKS.length === 21, '实际 ' + seo.CHECKS.length);
ok('扩展可判定判据 ≥ 70 条', seo.EXTENDED.length >= 70, '实际 ' + seo.EXTENDED.length);
ok('外部不可判项 ≥ 20 条', seo.EXTERNAL.length >= 20, '实际 ' + seo.EXTERNAL.length);
ok('目录总数 = 门禁 + 扩展 + 外部',
  seo.CATALOG_COVERAGE === seo.CHECKS.length + seo.EXTENDED.length + seo.EXTERNAL.length,
  '总 ' + seo.CATALOG_COVERAGE);
const allIds = seo.CHECKS.map(c => c.id).concat(seo.EXTENDED.map(c => c.id), seo.EXTERNAL.map(c => c.id));
const dupIds = allIds.filter((x, i) => allIds.indexOf(x) !== i);
ok('目录内无重复判据 id', dupIds.length === 0, dupIds.slice(0, 5).join(','));
const filled = (s) => typeof s === 'string' && s.trim().length >= 2;
ok('每条扩展判据都有理由与来源', seo.EXTENDED.every(c => filled(c.rationale) && filled(c.source)),
  seo.EXTENDED.filter(c => !filled(c.rationale) || !filled(c.source)).map(c => c.id).join(','));
ok('每个外部项都写明 requires + howToVerify',
  seo.EXTERNAL.every(c => filled(c.requires) && filled(c.howToVerify)),
  seo.EXTERNAL.filter(c => !filled(c.requires) || !filled(c.howToVerify)).map(c => c.id).join(','));
ok('四类 SEO/GEO/AEO/AIEO 在扩展目录中都有判据',
  ['SEO', 'GEO', 'AEO', 'AIEO'].every(k => seo.EXTENDED.some(c => c.cat === k)));

section('B 反假绿：空页面上每条可判定判据都必须失败');
const empty = seo.normalize({});
const vacuousExt = [], vacuousGate = [];
for (const c of seo.EXTENDED) {
  let r = false; try { r = !!c.check(empty); } catch (e) { r = false; }
  if (r) vacuousExt.push(c.id);
}
for (const c of seo.CHECKS) {
  let r = false; try { r = !!c.check(empty); } catch (e) { r = false; }
  if (r) vacuousGate.push(c.id);
}
ok('扩展判据中无任何「空集恒真」通过', vacuousExt.length === 0, vacuousExt.join(','));
// 门禁 21 条里有 2 条的语义是「缺失即合规」，这是 SEO 的真实规则，不是假绿：
//   seo.robots —— 没有 robots meta 时默认可索引（不写 noindex 就是合规）
//   seo.alt    —— 页面没有图片时，图片 alt 要求自然不适用
// 这里把它们显式列入白名单并断言**有且仅有这两条**，防止以后有人偷偷往里塞恒真判据。
const ABSENCE_OK = ['seo.alt', 'seo.robots'];
ok('门禁中「缺失即合规」的判据有且仅有明确登记的 2 条',
  vacuousGate.length === ABSENCE_OK.length && vacuousGate.every(id => ABSENCE_OK.indexOf(id) >= 0),
  vacuousGate.join(','));
ok('这 2 条在真实完整页面上确实通过（非永远恒真）',
  ABSENCE_OK.every(id => seo.auditHtmlFull(COMPLETE_PAGE, CANON).gate.items.find(i => i.id === id).pass === true));
const emptyReport = seo.auditFull({});
ok('空页面 gate 通过数极低（不假绿）', emptyReport.gate.passed <= 2, 'passed=' + emptyReport.gate.passed);
ok('空页面扩展判据全部判失败', emptyReport.extended.passed === 0, 'passed=' + emptyReport.extended.passed);
ok('空页面 full.score 很低', emptyReport.full.score < 10, 'score=' + emptyReport.full.score);
ok('空页面 https 未知仍判失败（不默认通过）',
  seo.auditHtmlFull('<html></html>').gate.items.find(i => i.id === 'seo.https').pass === false);

section('C 反摆设：真实完整页面必须让每条可判定判据都通过');
const full = seo.auditHtmlFull(COMPLETE_PAGE, CANON);
const gateFails = full.gate.items.filter(i => !i.pass).map(i => i.id);
const extFails = full.extended.items.filter(i => !i.pass).map(i => i.id + '(' + i.detail.slice(0, 24) + ')');
ok('完整页面 21 条门禁硬规则 100% 通过', gateFails.length === 0, gateFails.join(','));
ok('完整页面全部扩展判据 100% 通过', extFails.length === 0, extFails.slice(0, 12).join(' | '));
ok('完整页面 gateScore = 100', full.gateScore === 100, String(full.gateScore));
ok('完整页面 extended.score = 100', full.extended.score === 100, String(full.extended.score));
ok('完整页面 full.score = 100', full.full.score === 100, String(full.full.score));
ok('完整页面四类扩展得分均为 100',
  ['SEO', 'GEO', 'AEO', 'AIEO'].every(k => full.extended.byCategory[k].score === 100),
  JSON.stringify(full.extended.byCategory));
ok('真实 HTML 解析出的正文词数 ≥ 120', seo.extractMeta(COMPLETE_PAGE).wordCount >= 120,
  String(seo.extractMeta(COMPLETE_PAGE).wordCount));
ok('JSON-LD 全部可解析（无静默丢弃）', seo.extractMeta(COMPLETE_PAGE).jsonLdInvalid === 0);
ok('FAQ 问题在可见正文中真实存在', seo.extractMeta(COMPLETE_PAGE).faqVisibleInBody === true);

section('D 外部依赖项：既不假通过也不假失败');
ok('外部项数量与目录一致', full.unverifiable.total === seo.EXTERNAL.length, String(full.unverifiable.total));
ok('外部项全部 verdict=unverifiable',
  full.unverifiable.items.every(i => i.verdict === 'unverifiable' && i.tier === 'external'));
ok('外部项 pass=null（不计分）', full.unverifiable.items.every(i => i.pass === null));
ok('外部项不计入 decidable 分母',
  full.full.decidable === seo.CHECKS.length + seo.EXTENDED.length,
  'decidable=' + full.full.decidable);
ok('报告显式说明计分口径', /21 条发布硬规则/.test(full.scoring) && /unverifiable/.test(full.scoring));
ok('报告显式声明未冒充 400–500 项全量核对', /不是把 400–500 项凭空写成已核对/.test(full.note));
ok('外部项覆盖索引 / CWV / 外链 / GSC / AI 爬虫等关键缺口',
  ['ext.indexCoverage', 'ext.cruxVitals', 'ext.backlinks', 'ext.aiCrawlerLogs', 'ext.llmCitations']
    .every(id => seo.EXTERNAL.some(e => e.id === id)));

section('E 既有发布门禁行为未被改变');
const legacy = seo.auditHtml(COMPLETE_PAGE, CANON);
ok('auditHtml 仍返回 21 条 items', legacy.total === 21 && legacy.items.length === 21, String(legacy.total));
ok('auditHtml 得分与 auditFull.gateScore 完全一致', legacy.score === full.gateScore,
  legacy.score + ' vs ' + full.gateScore);
ok('auditHtml 完整页面得分 100', legacy.score === 100, String(legacy.score));
ok('COVERAGE 仍等于门禁数（旧调用方不受影响）', seo.COVERAGE === 21);
ok('新增目录计数对外可读', seo.DECIDABLE_COVERAGE > 21 && seo.UNVERIFIABLE_COVERAGE > 0 && seo.CATALOG_COVERAGE > seo.DECIDABLE_COVERAGE,
  'decidable=' + seo.DECIDABLE_COVERAGE + ' unverifiable=' + seo.UNVERIFIABLE_COVERAGE + ' total=' + seo.CATALOG_COVERAGE);

console.log('\n完整 SEO 判据目录验证：通过 ' + pass + ' / 失败 ' + fail);
if (failures.length) { console.log('失败项：' + failures.join(' | ')); process.exit(1); }
