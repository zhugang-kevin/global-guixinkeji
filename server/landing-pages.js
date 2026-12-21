'use strict';
/* 多行业 Landing Page 模板库：配置驱动、服务端渲染、无外部依赖。 */
const fs = require('fs');
const path = require('path');
const DIR = path.join(__dirname, 'landing-pages');
const BASE_URL = 'https://global.guixinkeji.cn';

function esc(v) {
  return String(v == null ? '' : v)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}
function safeUrl(v, fallback) {
  const s = String(v == null ? '' : v).trim();
  if (/^(https:\/\/|\/(?!\/)|#[a-z][\w-]*$)/i.test(s)) return s;
  return fallback || '#';
}
function loadCatalog() {
  const file = path.join(DIR, 'landing-catalog.json');
  try {
    const arr = JSON.parse(fs.readFileSync(file, 'utf8'));
    return Array.isArray(arr) ? arr : [];
  } catch (e) { return []; }
}
function list() { return loadCatalog().map(t => ({ slug: t.slug, name: t.name, industry: t.industry, layout: t.layout, palette: t.palette, summary: t.seo && t.seo.description })); }
function get(slug) { return loadCatalog().find(t => t.slug === slug) || null; }

function artSvg(kind, p) {
  const a = p.accent || '#19e3ff', b = p.accent2 || '#7c5cff', panel = p.panel || '#101a2e', ink = p.ink || '#fff';
  const shapes = {
    beauty: `<ellipse cx="360" cy="555" rx="210" ry="42" fill="rgba(0,0,0,.14)"/><rect x="285" y="255" width="150" height="270" rx="34" fill="${panel}" stroke="${a}" stroke-opacity=".55" stroke-width="2"/><rect x="315" y="185" width="90" height="84" rx="18" fill="${b}" fill-opacity=".88"/><rect x="263" y="395" width="194" height="128" rx="24" fill="${ink}" fill-opacity=".92"/><circle cx="497" cy="255" r="54" fill="${a}" fill-opacity=".28"/><path d="M467 315c42-42 94-60 146-56-12 54-45 100-104 125" fill="${b}" fill-opacity=".55"/><path d="M514 266c-28 16-54 42-72 78" stroke="${a}" stroke-width="4" stroke-linecap="round"/>`,
    home: `<rect x="140" y="170" width="440" height="390" rx="40" fill="${panel}" fill-opacity=".92" stroke="${a}" stroke-opacity=".3" stroke-width="2"/><path d="M185 470h350" stroke="${b}" stroke-width="3" stroke-opacity=".6"/><rect x="205" y="315" width="140" height="155" rx="18" fill="${a}" fill-opacity=".32"/><rect x="365" y="265" width="170" height="205" rx="18" fill="${b}" fill-opacity=".38"/><circle cx="450" cy="215" r="44" fill="${a}" fill-opacity=".6"/><path d="M235 315c12-56 60-96 120-112" stroke="${a}" stroke-width="5" fill="none" stroke-linecap="round"/><path d="M610 510c30-100 52-190 62-270" stroke="${a}" stroke-width="7" stroke-linecap="round" fill="none"/><path d="M672 240c40 18 56 60 28 94" stroke="${b}" stroke-width="6" fill="none" stroke-linecap="round"/>`,
    factory: `<rect x="120" y="330" width="480" height="210" rx="18" fill="${panel}" stroke="${a}" stroke-opacity=".35" stroke-width="2"/><path d="M120 330 240 245l110 85 120-85 130 85v-100h60v320H120z" fill="${b}" fill-opacity=".25" stroke="${a}" stroke-width="2"/><rect x="180" y="380" width="80" height="80" rx="10" fill="${a}" fill-opacity=".35"/><rect x="300" y="380" width="80" height="80" rx="10" fill="${a}" fill-opacity=".22"/><rect x="420" y="380" width="80" height="80" rx="10" fill="${a}" fill-opacity=".35"/><circle cx="180" cy="185" r="36" fill="${a}" fill-opacity=".28"/><path d="M0 560h620" stroke="${ink}" stroke-opacity=".15" stroke-width="2"/><path d="M80 140h460" stroke="${a}" stroke-opacity=".25" stroke-width="2" stroke-dasharray="10 12"/>`,
    apparel: `<path d="M310 180 200 270l52 78 48-32v300h210V316l48 32 52-78-110-90-60 42h-70z" fill="${panel}" stroke="${a}" stroke-width="2.5" stroke-opacity=".7"/><path d="M305 182c20 48 90 48 110 0" fill="none" stroke="${b}" stroke-width="6"/><circle cx="510" cy="200" r="46" fill="${a}" fill-opacity=".25"/><path d="M70 520 170 405l70 70 92-128 120 173" fill="none" stroke="${b}" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/>`,
    food: `<circle cx="360" cy="350" r="190" fill="${panel}" stroke="${a}" stroke-width="2" stroke-opacity=".45"/><circle cx="360" cy="350" r="135" fill="${b}" fill-opacity=".36"/><circle cx="330" cy="330" r="58" fill="${a}" fill-opacity=".62"/><circle cx="410" cy="385" r="44" fill="${ink}" fill-opacity=".42"/><path d="M520 155c55 28 85 76 86 140M170 150c-45 40-68 88-70 146" stroke="${a}" stroke-width="5" fill="none" stroke-linecap="round"/><path d="M540 465c34-24 64-54 88-92" stroke="${b}" stroke-width="5" fill="none" stroke-linecap="round"/>`,
    saas: `<rect x="120" y="140" width="480" height="360" rx="26" fill="${panel}" stroke="${a}" stroke-opacity=".35" stroke-width="2"/><rect x="150" y="175" width="170" height="120" rx="14" fill="${a}" fill-opacity=".25"/><rect x="340" y="175" width="230" height="56" rx="12" fill="${b}" fill-opacity=".4"/><rect x="340" y="248" width="160" height="47" rx="12" fill="${ink}" fill-opacity=".12"/><rect x="150" y="325" width="420" height="16" rx="8" fill="${ink}" fill-opacity=".2"/><rect x="150" y="365" width="280" height="16" rx="8" fill="${a}" fill-opacity=".4"/><rect x="150" y="405" width="350" height="16" rx="8" fill="${ink}" fill-opacity=".14"/><circle cx="500" cy="440" r="28" fill="${a}" fill-opacity=".5"/>`,
    electronics: `<rect x="120" y="150" width="480" height="380" rx="32" fill="${panel}" fill-opacity=".92"/><rect x="170" y="220" width="120" height="230" rx="28" fill="${a}" fill-opacity=".3"/><rect x="320" y="220" width="120" height="230" rx="28" fill="${b}" fill-opacity=".35"/><circle cx="230" cy="200" r="48" fill="${a}" fill-opacity=".45"/><circle cx="380" cy="200" r="48" fill="${b}" fill-opacity=".45"/>`,
    handcraft: `<circle cx="360" cy="350" r="196" fill="${panel}" stroke="${a}" stroke-opacity=".4" stroke-width="2"/><path d="M230 430c40-120 150-190 270-190-16 86-62 155-136 198-42 25-88 39-134 42Z" fill="${a}" fill-opacity=".4"/><path d="M265 420c60-30 125-82 180-150M310 365c12-32 32-58 58-78" stroke="${b}" stroke-width="5" fill="none" stroke-linecap="round"/><circle cx="510" cy="220" r="42" fill="${b}" fill-opacity=".34"/><path d="M110 520c90-30 160-72 218-125" stroke="${b}" stroke-width="4" stroke-linecap="round" fill="none"/>`,
    jewelry: `<circle cx="360" cy="310" r="120" fill="none" stroke="${a}" stroke-width="18" stroke-opacity=".85"/><circle cx="360" cy="310" r="58" fill="${b}" fill-opacity=".45"/><path d="M360 170 430 235l-70 42-70-42 70-65Z" fill="${a}" fill-opacity=".55" stroke="${a}" stroke-width="2"/><circle cx="360" cy="310" r="150" fill="none" stroke="${b}" stroke-opacity=".35" stroke-width="2"/><path d="M180 500h360M240 535h240" stroke="${a}" stroke-opacity=".35" stroke-width="3" stroke-linecap="round"/>`,
    outdoor: `<path d="M70 500 230 220l95 155 68-105 170 230Z" fill="${panel}" stroke="${a}" stroke-width="3" stroke-opacity=".7"/><path d="M230 220 305 375l-75-20-58 51" fill="${b}" fill-opacity=".4"/><circle cx="500" cy="175" r="58" fill="${b}" fill-opacity=".5"/><path d="M510 480c50-80 114-148 190-202" stroke="${a}" stroke-width="5" fill="none" stroke-linecap="round"/><path d="M120 160h120M120 190h70" stroke="${a}" stroke-width="4" stroke-linecap="round" opacity=".65"/>`,
    pet: `<circle cx="360" cy="330" r="170" fill="${panel}" stroke="${a}" stroke-opacity=".35" stroke-width="2"/><circle cx="285" cy="300" r="34" fill="${a}" fill-opacity=".75"/><circle cx="435" cy="300" r="34" fill="${b}" fill-opacity=".7"/><path d="M250 430c0-75 52-120 110-120s110 45 110 120c0 48-52 78-110 78s-110-30-110-78Z" fill="${a}" fill-opacity=".36"/><path d="M510 235c40-25 78-25 114 2M548 275c25 12 43 33 55 61" stroke="${b}" stroke-width="5" fill="none" stroke-linecap="round"/>`
  };
  return `<svg class="lp-art" viewBox="0 0 720 720" role="img" aria-label="decorative visual">${shapes[kind] || shapes.saas}</svg>`;
}

function themeVars(p) {
  return `--lp-bg:${esc(p.bg || '#070b16')};--lp-panel:${esc(p.panel || '#101a2e')};--lp-ink:${esc(p.ink || '#f4f7ff')};--lp-muted:${esc(p.muted || '#9aa8c2')};--lp-accent:${esc(p.accent || '#19e3ff')};--lp-accent2:${esc(p.accent2 || '#7c5cff')};--lp-line:${esc(p.line || 'rgba(255,255,255,.14)')};`;
}

const CSS = `
*,*::before,*::after{box-sizing:border-box}html{scroll-behavior:smooth;-webkit-text-size-adjust:100%}
body{margin:0;background:var(--lp-bg);color:var(--lp-ink);font-family:"Inter","Segoe UI","PingFang SC","Microsoft YaHei",sans-serif;line-height:1.6;overflow-x:hidden}
body.layout-editorial{--lp-font-display:Georgia,"Times New Roman",serif}
img{max-width:100%;display:block}a{color:inherit;text-decoration:none}
button,input,select,textarea{font:inherit}
.lp-wrap{width:min(1180px,100% - 40px);margin:0 auto}
.lp-nav{position:sticky;top:0;z-index:30;background:color-mix(in srgb,var(--lp-bg) 82%,transparent);backdrop-filter:blur(18px);border-bottom:1px solid var(--lp-line)}
.lp-nav-inner{display:flex;align-items:center;gap:26px;min-height:72px}
.lp-brand{display:flex;align-items:center;gap:10px;font-weight:800;letter-spacing:.06em;font-size:16px;white-space:nowrap}
.lp-mark{width:32px;height:32px;border-radius:10px;background:linear-gradient(135deg,var(--lp-accent),var(--lp-accent2));display:inline-flex;align-items:center;justify-content:center;color:#06101f;font-weight:900;font-size:16px}
.lp-nav-links{display:flex;gap:22px;margin-left:12px;font-size:13.5px;font-weight:600;color:var(--lp-muted)}
.lp-nav-links a:hover{color:var(--lp-accent)}
.lp-nav-cta{margin-left:auto;display:flex;gap:10px;align-items:center}
.lp-btn{display:inline-flex;align-items:center;justify-content:center;gap:8px;padding:13px 21px;border-radius:999px;font-weight:800;font-size:14px;border:1px solid transparent;cursor:pointer;transition:transform .2s ease,box-shadow .2s ease,background .2s ease}
.lp-btn:hover{transform:translateY(-2px)}
.lp-btn.primary{background:linear-gradient(135deg,var(--lp-accent),var(--lp-accent2));color:#06101f;box-shadow:0 14px 34px color-mix(in srgb,var(--lp-accent) 26%,transparent)}
.lp-btn.ghost{border-color:var(--lp-line);color:var(--lp-ink);background:color-mix(in srgb,var(--lp-ink) 4%,transparent)}
.lp-btn.small{padding:9px 15px;font-size:12.5px}
.lp-hero{position:relative;padding:86px 0 64px;overflow:hidden}
.lp-hero::before,.lp-hero::after{content:"";position:absolute;border-radius:50%;filter:blur(12px);pointer-events:none;opacity:.7}
.lp-hero::before{width:560px;height:560px;right:-180px;top:-150px;background:radial-gradient(circle,color-mix(in srgb,var(--lp-accent2) 32%,transparent),transparent 68%)}
.lp-hero::after{width:460px;height:460px;left:-170px;bottom:-180px;background:radial-gradient(circle,color-mix(in srgb,var(--lp-accent) 20%,transparent),transparent 68%)}
.lp-hero-inner{position:relative;display:grid;grid-template-columns:1.04fr .96fr;gap:54px;align-items:center}
.lp-eyebrow{display:inline-flex;align-items:center;gap:8px;font-size:11px;font-weight:800;letter-spacing:.16em;text-transform:uppercase;color:var(--lp-accent);border:1px solid color-mix(in srgb,var(--lp-accent) 28%,transparent);background:color-mix(in srgb,var(--lp-accent) 8%,transparent);border-radius:999px;padding:7px 12px;margin-bottom:16px}
.lp-hero h1{font-family:var(--lp-font-display,"Inter","Segoe UI",sans-serif);font-size:clamp(2.5rem,5.1vw,4.6rem);line-height:1.03;letter-spacing:-.04em;font-weight:850;margin:0 0 20px}
.lp-hero h1 em{font-style:normal;background:linear-gradient(120deg,var(--lp-accent),var(--lp-accent2));-webkit-background-clip:text;background-clip:text;color:transparent}
.lp-hero-sub{color:var(--lp-muted);font-size:16px;line-height:1.75;max-width:560px;margin:0 0 28px}
.lp-actions{display:flex;flex-wrap:wrap;gap:12px;margin-bottom:30px}
.lp-badges{display:flex;flex-wrap:wrap;gap:8px}
.lp-badge{font-size:11px;font-weight:700;color:var(--lp-muted);border:1px solid var(--lp-line);border-radius:999px;padding:5px 10px;background:color-mix(in srgb,var(--lp-ink) 3%,transparent)}
.lp-visual{position:relative;min-height:480px;display:flex;align-items:center;justify-content:center}
.lp-visual-card{position:relative;width:100%;max-width:470px;aspect-ratio:1/1.06;border-radius:30px;overflow:hidden;border:1px solid color-mix(in srgb,var(--lp-accent) 25%,var(--lp-line));background:var(--lp-panel);box-shadow:0 30px 80px rgba(0,0,0,.35)}
.lp-visual-card img{width:100%;height:100%;object-fit:cover}
.lp-art{width:100%;height:100%;display:block;padding:8%}
.lp-float{position:absolute;z-index:2;background:color-mix(in srgb,var(--lp-panel) 88%,transparent);border:1px solid var(--lp-line);border-radius:16px;padding:12px 15px;backdrop-filter:blur(14px);box-shadow:0 16px 40px rgba(0,0,0,.3)}
.lp-float strong{display:block;font-size:18px;line-height:1.1}.lp-float span{font-size:10.5px;color:var(--lp-muted)}
.lp-float.left{left:-18px;bottom:52px}.lp-float.right{right:-14px;top:48px;border-color:color-mix(in srgb,var(--lp-accent) 40%,var(--lp-line))}
.lp-stats{border-top:1px solid var(--lp-line);border-bottom:1px solid var(--lp-line);background:color-mix(in srgb,var(--lp-panel) 45%,transparent)}
.lp-stats-inner{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:0}
.lp-stat{padding:24px 20px;border-right:1px solid var(--lp-line)}.lp-stat:last-child{border-right:0}
.lp-stat strong{display:block;font-size:24px;letter-spacing:-.02em;line-height:1.1;margin-bottom:4px}.lp-stat span{font-size:12px;color:var(--lp-muted)}
.lp-section{padding:84px 0}.lp-section.alt{background:color-mix(in srgb,var(--lp-panel) 42%,transparent)}
.lp-section-head{margin-bottom:36px;max-width:720px}
.lp-section-head h2{font-family:var(--lp-font-display,"Inter","Segoe UI",sans-serif);font-size:clamp(1.8rem,3.3vw,2.7rem);line-height:1.1;letter-spacing:-.035em;margin:0 0 12px}
.lp-section-head p{color:var(--lp-muted);font-size:15px;line-height:1.7;margin:0}
.lp-pains{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:16px}
.lp-pain{border:1px solid var(--lp-line);border-radius:20px;padding:22px;background:color-mix(in srgb,var(--lp-panel) 68%,transparent)}
.lp-pain b{display:block;font-size:16px;margin-bottom:8px}.lp-pain p{margin:0;color:var(--lp-muted);font-size:13.5px;line-height:1.65}
.lp-steps{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:16px}
.lp-step{position:relative;border:1px solid var(--lp-line);border-radius:20px;padding:22px;background:color-mix(in srgb,var(--lp-panel) 60%,transparent)}
.lp-step-no{font-size:11px;font-weight:800;letter-spacing:.12em;color:var(--lp-accent);margin-bottom:14px;display:block}
.lp-step h3{font-size:17px;margin:0 0 8px;letter-spacing:-.01em}.lp-step p{margin:0;color:var(--lp-muted);font-size:13px;line-height:1.65}
.lp-features{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:16px}
.lp-feature{border:1px solid var(--lp-line);border-radius:20px;padding:22px;background:color-mix(in srgb,var(--lp-panel) 58%,transparent);transition:transform .2s ease,border-color .2s ease}
.lp-feature:hover{transform:translateY(-4px);border-color:color-mix(in srgb,var(--lp-accent) 45%,var(--lp-line))}
.lp-feature-ico{width:38px;height:38px;border-radius:12px;display:flex;align-items:center;justify-content:center;background:color-mix(in srgb,var(--lp-accent) 14%,transparent);color:var(--lp-accent);font-weight:900;margin-bottom:14px}
.lp-feature h3{font-size:16px;margin:0 0 8px}.lp-feature p{margin:0;color:var(--lp-muted);font-size:13px;line-height:1.65}
.lp-showcase{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:16px}
.lp-show-card{overflow:hidden;border:1px solid var(--lp-line);border-radius:22px;background:color-mix(in srgb,var(--lp-panel) 72%,transparent);display:flex;flex-direction:column}
.lp-show-media{aspect-ratio:4/3;overflow:hidden;background:color-mix(in srgb,var(--lp-accent) 10%,var(--lp-panel));position:relative}
.lp-show-media img{width:100%;height:100%;object-fit:cover}
.lp-show-media .lp-art{padding:4%}
.lp-show-tag{position:absolute;left:12px;top:12px;font-size:10px;font-weight:800;letter-spacing:.08em;text-transform:uppercase;color:#06101f;background:var(--lp-accent);border-radius:999px;padding:4px 9px}
.lp-show-body{padding:18px 18px 20px}.lp-show-body h3{font-size:16px;margin:0 0 7px}.lp-show-body p{margin:0;color:var(--lp-muted);font-size:13px;line-height:1.6}
.lp-faq{display:flex;flex-direction:column;gap:10px;max-width:860px}
.lp-faq details{border:1px solid var(--lp-line);border-radius:16px;background:color-mix(in srgb,var(--lp-panel) 58%,transparent);overflow:hidden}
.lp-faq summary{cursor:pointer;list-style:none;padding:17px 20px;display:flex;align-items:center;justify-content:space-between;gap:16px;font-weight:700;font-size:14.5px}
.lp-faq summary::-webkit-details-marker{display:none}.lp-faq summary::after{content:"+";width:24px;height:24px;border:1px solid var(--lp-line);border-radius:50%;display:flex;align-items:center;justify-content:center;color:var(--lp-accent);flex:none}
.lp-faq details[open] summary::after{transform:rotate(45deg)}
.lp-faq p{padding:0 20px 18px;margin:0;color:var(--lp-muted);font-size:13.5px;line-height:1.7}
.lp-lead{border-top:1px solid var(--lp-line)}
.lp-lead-grid{display:grid;grid-template-columns:.9fr 1.1fr;gap:46px;align-items:start}
.lp-lead-copy h2{font-family:var(--lp-font-display,"Inter","Segoe UI",sans-serif);font-size:clamp(1.9rem,3.4vw,2.8rem);line-height:1.1;letter-spacing:-.035em;margin:0 0 14px}
.lp-lead-copy p{color:var(--lp-muted);font-size:14.5px;line-height:1.7;margin:0 0 16px}
.lp-lead-form{border:1px solid var(--lp-line);border-radius:24px;padding:24px;background:color-mix(in srgb,var(--lp-panel) 82%,transparent);box-shadow:0 24px 60px rgba(0,0,0,.22)}
.lp-form-grid{display:grid;grid-template-columns:1fr 1fr;gap:13px}
.lp-field{display:flex;flex-direction:column;gap:6px}.lp-field.full{grid-column:1/-1}
.lp-field label{font-size:12px;font-weight:700;color:var(--lp-muted);letter-spacing:.02em}
.lp-field input,.lp-field textarea{width:100%;border:1px solid var(--lp-line);border-radius:12px;background:color-mix(in srgb,var(--lp-bg) 55%,transparent);color:var(--lp-ink);padding:11px 12px;outline:none}
.lp-field input:focus,.lp-field textarea:focus{border-color:var(--lp-accent)}
.lp-field textarea{min-height:96px;resize:vertical}
.lp-hp{position:absolute;left:-9999px;width:1px;height:1px;opacity:0;overflow:hidden}
.lp-consent{display:flex;gap:8px;align-items:flex-start;font-size:12px;color:var(--lp-muted);margin:12px 0 4px}
.lp-form-msg{display:none;margin-top:12px;border-radius:12px;padding:11px 13px;font-size:13px}
.lp-form-msg.ok{display:block;background:color-mix(in srgb,#1fbf75 16%,transparent);border:1px solid color-mix(in srgb,#1fbf75 45%,transparent)}
.lp-form-msg.bad{display:block;background:color-mix(in srgb,#ff5c7a 14%,transparent);border:1px solid color-mix(in srgb,#ff5c7a 40%,transparent)}
.lp-footer{border-top:1px solid var(--lp-line);padding:28px 0 36px;color:var(--lp-muted);font-size:12px}
.lp-footer-inner{display:flex;flex-wrap:wrap;justify-content:space-between;gap:12px}
.lp-reveal{animation:lpRise .7s ease both}
@keyframes lpRise{from{opacity:0;transform:translateY(14px)}to{opacity:1;transform:none}}
/* layout variants */
body.layout-editorial{letter-spacing:.005em}
body.layout-editorial .lp-hero h1{letter-spacing:-.025em}
body.layout-editorial .lp-visual-card{border-radius:8px}
body.layout-editorial .lp-pain,body.layout-editorial .lp-step,body.layout-editorial .lp-feature{border-radius:8px}
body.layout-warm .lp-visual-card,body.layout-warm .lp-pain,body.layout-warm .lp-step,body.layout-warm .lp-feature,body.layout-warm .lp-show-card,body.layout-warm .lp-lead-form{border-radius:28px}
body.layout-bold .lp-hero h1{text-transform:uppercase;letter-spacing:-.05em}
body.layout-bold .lp-btn{border-radius:10px}
body.layout-bold .lp-pain,body.layout-bold .lp-step,body.layout-bold .lp-feature,body.layout-bold .lp-show-card{border-radius:12px}
body.layout-tech .lp-hero::before{opacity:.9}
.lp-gallery-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:18px}
.lp-tpl-card{border:1px solid var(--lp-line);border-radius:22px;overflow:hidden;background:var(--lp-panel);display:flex;flex-direction:column;transition:transform .2s ease,border-color .2s ease}
.lp-tpl-card:hover{transform:translateY(-4px);border-color:var(--lp-accent)}
.lp-tpl-preview{aspect-ratio:4/2.7;padding:22px;display:flex;flex-direction:column;justify-content:space-between;background:linear-gradient(135deg,var(--lp-bg),color-mix(in srgb,var(--lp-accent2) 26%,var(--lp-bg)))}
.lp-tpl-preview b{font-size:13px;letter-spacing:.12em;text-transform:uppercase;color:var(--lp-accent)}
.lp-tpl-preview h3{font-size:22px;line-height:1.1;margin:0;color:var(--lp-ink)}
.lp-tpl-body{padding:16px 18px 20px}.lp-tpl-body p{margin:0 0 12px;color:var(--lp-muted);font-size:12.5px;line-height:1.6}
.lp-skip{position:fixed;left:16px;top:-100px;z-index:100;background:#fff;color:#111827;padding:10px 16px;border-radius:8px;text-decoration:none;font-weight:700;box-shadow:0 8px 24px rgba(0,0,0,.2)}.lp-skip:focus{top:12px}
.lp-nav{position:sticky;top:0;z-index:50;background:color-mix(in srgb,var(--lp-bg) 88%,transparent);backdrop-filter:blur(16px);border-bottom:1px solid var(--lp-line)}
.lp-nav a:focus-visible,.lp-btn:focus-visible,.lp-faq summary:focus-visible,.lp-mobile-nav summary:focus-visible,.lp-field input:focus-visible,.lp-field textarea:focus-visible{outline:3px solid var(--lp-accent);outline-offset:3px}
.lp-mobile-nav{display:none;position:relative;margin-left:auto}
.lp-mobile-nav summary{list-style:none;cursor:pointer;border:1px solid var(--lp-line);border-radius:999px;padding:8px 13px;font-size:12px;font-weight:800;color:var(--lp-ink);background:color-mix(in srgb,var(--lp-panel) 70%,transparent)}
.lp-mobile-nav summary::-webkit-details-marker{display:none}
.lp-mobile-nav nav{position:absolute;right:0;top:calc(100% + 8px);min-width:210px;padding:8px;border:1px solid var(--lp-line);border-radius:16px;background:var(--lp-panel);box-shadow:0 20px 50px rgba(0,0,0,.28);display:flex;flex-direction:column;gap:2px}
.lp-mobile-nav nav a{text-decoration:none;color:var(--lp-ink);padding:10px 12px;border-radius:9px;font-size:13.5px;font-weight:600}
.lp-mobile-nav nav a:hover{background:color-mix(in srgb,var(--lp-ink) 7%,transparent)}
.lp-hero-copy h1,.lp-section-head h2,.lp-lead-copy h2{text-wrap:balance}
.lp-hero-sub,.lp-section-head p,.lp-pain p,.lp-step p,.lp-feature p,.lp-show-body p,.lp-faq p,.lp-lead-copy p{text-wrap:pretty}
@media(max-width:960px){.lp-mobile-nav{display:block}.lp-nav-cta .ghost{display:none}}
@media(max-width:960px){.lp-hero-inner,.lp-lead-grid{grid-template-columns:1fr;gap:34px}.lp-visual{min-height:380px}.lp-visual-card{max-width:400px}.lp-features,.lp-pains,.lp-showcase,.lp-gallery-grid{grid-template-columns:repeat(2,minmax(0,1fr))}.lp-steps{grid-template-columns:repeat(2,minmax(0,1fr))}.lp-nav-links{display:none}}
@media(max-width:620px){.lp-nav-cta{display:none}.lp-wrap{width:min(100% - 28px,1180px)}.lp-hero{padding:52px 0 44px}.lp-section{padding:56px 0}.lp-stats-inner{grid-template-columns:repeat(2,minmax(0,1fr))}.lp-stat{border-bottom:1px solid var(--lp-line)}.lp-stat:nth-child(2){border-right:0}.lp-features,.lp-pains,.lp-showcase,.lp-steps,.lp-gallery-grid,.lp-form-grid{grid-template-columns:1fr}.lp-float.left{left:-6px}.lp-float.right{right:-6px}.lp-nav-cta .ghost{display:none}.lp-actions .lp-btn{width:100%}}
@media(prefers-reduced-motion:reduce){*,*::before,*::after{animation-duration:.001ms!important;transition-duration:.001ms!important;scroll-behavior:auto!important}}
`;

const FORM_JS = `
(function(){
  var f=document.getElementById('lp-lead-form'); if(!f) return;
  var msg=document.getElementById('lp-lead-msg'), btn=document.getElementById('lp-lead-submit');
  function show(kind,text){msg.className='lp-form-msg '+kind;msg.textContent=text;}
  f.addEventListener('submit',function(e){
    e.preventDefault();
    var body={
      name:f.name.value.trim(), email:f.email.value.trim(), market:f.market.value.trim(),
      category:f.category.value, shopDomain:f.shopDomain.value.trim(), needs:f.needs.value.trim(),
      consent:f.consent.checked, website:f.website.value
    };
    if(!body.consent){show('bad','请先勾选同意我们联系你。');return;}
    btn.disabled=true;btn.textContent='提交中…';show('','');
    fetch('/api/delivery/intake',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)})
      .then(function(r){return r.json().then(function(j){return {status:r.status,body:j};});})
      .then(function(r){
        if(r.status===201&&r.body&&r.body.ok){f.reset();show('ok',f.getAttribute('data-success')||'已提交，我们会尽快联系你。');}
        else{show('bad',(r.body&&(r.body.msg||r.body.code))||'提交失败，请稍后重试。');}
      })
      .catch(function(){show('bad','网络错误，请稍后重试。');})
      .then(function(){btn.disabled=false;btn.textContent=f.getAttribute('data-btn')||'提交需求';});
  });
})();
`;

function renderGallery() {
  const items = loadCatalog();
  const cards = items.map(t => {
    const p = t.palette || {};
    return `<a class="lp-tpl-card" href="/lp/${esc(t.slug)}" style="${themeVars(p)}">
      <div class="lp-tpl-preview"><b>${esc(t.industry || '')}</b><h3>${esc(t.name || t.slug)}</h3></div>
      <div class="lp-tpl-body"><p>${esc((t.seo && t.seo.description) || '')}</p><span class="lp-btn primary small">预览模板 →</span></div>
    </a>`;
  }).join('');
  const palette = { bg: '#070b16', panel: '#101a2e', ink: '#f4f7ff', muted: '#9aa8c2', accent: '#19e3ff', accent2: '#7c5cff', line: 'rgba(255,255,255,.14)' };
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>多行业 Landing Page 模板库 · 规芯科技</title>
<meta name="description" content="规芯科技多行业高端落地页模板库：更换图片、标题与联系方式即可生成行业独立站落地页。">
<meta name="robots" content="index,follow,max-image-preview:large">
<meta name="author" content="规芯科技">
<link rel="canonical" href="${BASE_URL}/lp">
<link rel="alternate" hreflang="zh-CN" href="${BASE_URL}/lp">
<link rel="alternate" hreflang="x-default" href="${BASE_URL}/lp">
<meta property="og:title" content="多行业 Landing Page 模板库 · 规芯科技"><meta property="og:description" content="规芯科技多行业高端落地页模板库：更换图片、标题与联系方式即可生成行业独立站落地页。"><meta property="og:type" content="website"><meta property="og:url" content="${BASE_URL}/lp"><meta property="og:image" content="${BASE_URL}/assets/logo-300.png"><meta name="twitter:card" content="summary">
<script type="application/ld+json">${JSON.stringify({ '@context': 'https://schema.org', '@graph': [
  { '@type': 'Organization', '@id': BASE_URL + '/#organization', name: '规芯科技', legalName: '江西规芯智能科技有限公司', url: BASE_URL + '/', description: '面向 Shopify 独立站的第三方跨境电商服务平台。', alternateName: ['上饶规芯科技', 'Guixin Technology', 'Jiangxi Guixin Intelligent Technology Co., Ltd.'], knowsAbout: ['Shopify app development', 'cross-border e-commerce', 'product content operations', 'search and AI visibility', 'logistics', 'payment and settlement', 'China 9610 customs declaration'], sameAs: ['https://guixinkeji.cn'] },
  { '@type': 'CollectionPage', '@id': BASE_URL + '/lp#webpage', url: BASE_URL + '/lp', name: '多行业 Landing Page 模板库', description: '规芯科技多行业高端落地页模板库。', isPartOf: { '@id': BASE_URL + '/#website' } }
] }).replace(/</g, '\\u003c')}</script>
<style>${CSS}</style></head>
<body class="layout-tech" style="${themeVars(palette)}">
<header class="lp-nav"><div class="lp-wrap lp-nav-inner"><a class="lp-brand" href="/lp"><span class="lp-mark">规</span>规芯模板库</a>
<nav class="lp-nav-links"><a href="/lp">模板总览</a><a href="/growth-system">增长系统蓝图</a><a href="/site">品牌官网模板</a><a href="/">返回外贸系统</a></nav>
<div class="lp-nav-cta"><a class="lp-btn ghost small" href="/intake.html">提交需求</a></div></div></header>
<main><section class="lp-hero"><div class="lp-wrap"><span class="lp-eyebrow">LANDING PAGE TEMPLATE LIBRARY</span>
<h1 style="max-width:820px">多行业 <em>高端落地页模板</em>，换图即可上线。</h1>
<p class="lp-hero-sub">每套模板包含完整的视觉风格、信息结构、FAQ 与留资表单；确认行业后只需替换图片、标题、Logo 和联系方式，即可生成可投放的 Landing Page。</p>
<div class="lp-actions"><a class="lp-btn primary" href="/lp/electronics">查看 3C 电子模板</a><a class="lp-btn ghost" href="/intake.html">定制行业模板</a></div></div></section>
<section class="lp-section"><div class="lp-wrap"><div class="lp-section-head"><h2>${items.length} 个行业模板</h2><p>模板配置驱动，所有文案、配色、图片槽位和 FAQ 均可替换。</p></div>
<div class="lp-gallery-grid">${cards}</div></div></section></main>
<footer class="lp-footer"><div class="lp-wrap lp-footer-inner"><span>© ${new Date().getFullYear()} 规芯科技 · Landing Page 模板库</span><span>不承诺流量、销量或平台审核结果</span></div></footer>
</body></html>`;
}

function merchantInquiry(t) {
  return `<section class="lp-lead" id="lead"><div class="lp-wrap lp-lead-grid">
<div class="lp-lead-copy"><span class="lp-eyebrow">CONTACT</span><h2>Ask ${esc(t.brand.name)}</h2>
<p>Send your question directly to the merchant.</p></div>
<form class="lp-lead-form" id="lp-lead-form" data-slug="${esc(t.slug)}">
<div class="lp-field"><label for="lp_email">Your email</label><input id="lp_email" name="email" type="email" maxlength="254" autocomplete="email" required></div>
<div class="lp-field"><label for="lp_message">Question</label><textarea id="lp_message" name="message" maxlength="2000" required></textarea></div>
<div class="lp-hp"><label>Website<input name="website" tabindex="-1" autocomplete="off"></label></div>
<label class="lp-consent"><input type="checkbox" name="consent" required><span>I agree to share my email and message with ${esc(t.brand.name)} for a reply.</span></label>
<button class="lp-btn primary" type="submit">Send question</button><p role="status" aria-live="polite"></p></form>
</div></section>`;
}

const MERCHANT_JS = `(function(){
  const form = document.getElementById('lp-lead-form');
  const status = form.querySelector('[role="status"]'), submit = form.querySelector('button');
  form.addEventListener('submit', async function(event) {
    event.preventDefault();
    if (submit.disabled) return;
    const data = new FormData(form);
    submit.disabled = true;
    status.textContent = 'Sending…';
    try {
      const r = await fetch('/api/landing/inquiry', { method: 'POST', headers: {'Content-Type':'application/json'},
        body: JSON.stringify({slug:form.dataset.slug, email:data.get('email'), message:data.get('message'),
          consent:data.has('consent'), website:data.get('website')}) });
      if (!r.ok || !(await r.json()).ok) throw Error();
      form.reset();
      status.textContent = 'Your question has been sent.';
    } catch (_) { status.textContent = 'Not sent. Please check your email and message, then try again.'; }
    finally { submit.disabled = false; }
  });
})();`;

function renderTemplate(t, opts) {
  const o = opts || {};
  const p = t.palette || {};
  const hero = t.hero || {};
  const layout = ['tech', 'editorial', 'warm', 'bold'].includes(t.layout) ? t.layout : 'tech';
  const artKind = hero.art || 'saas';
  const visualInner = hero.image ? `<img src="${esc(safeUrl(hero.image))}" alt="${esc(hero.imageAlt || t.name || '')}" loading="eager">` : artSvg(artKind, p);
  const stats = (t.stats || []).map(s => `<div class="lp-stat"><strong>${esc(s.value)}</strong><span>${esc(s.label)}</span></div>`).join('');
  const pains = (t.painPoints && t.painPoints.length) ? `<section class="lp-section alt"><div class="lp-wrap"><div class="lp-section-head"><span class="lp-eyebrow">${esc(t.painEyebrow || '为什么需要')}</span><h2>${esc(t.painTitle || '很多企业卡在这些地方')}</h2>${t.painDesc ? `<p>${esc(t.painDesc)}</p>` : ''}</div><div class="lp-pains">${t.painPoints.map(x => `<div class="lp-pain"><b>${esc(x.title)}</b><p>${esc(x.desc)}</p></div>`).join('')}</div></div></section>` : '';
  const steps = (t.steps && t.steps.length) ? `<section class="lp-section"><div class="lp-wrap"><div class="lp-section-head"><span class="lp-eyebrow">${esc(t.stepEyebrow || '合作流程')}</span><h2>${esc(t.stepTitle || '从需求到上线，路径清晰')}</h2>${t.stepDesc ? `<p>${esc(t.stepDesc)}</p>` : ''}</div><div class="lp-steps">${t.steps.map((x, i) => `<div class="lp-step"><span class="lp-step-no">0${i + 1}</span><h3>${esc(x.title)}</h3><p>${esc(x.desc)}</p></div>`).join('')}</div></div></section>` : '';
  const features = (t.features && t.features.length) ? `<section class="lp-section alt"><div class="lp-wrap"><div class="lp-section-head"><span class="lp-eyebrow">${esc(t.featureEyebrow || '模板能力')}</span><h2>${esc(t.featureTitle || '不仅好看，更能承接转化')}</h2>${t.featureDesc ? `<p>${esc(t.featureDesc)}</p>` : ''}</div><div class="lp-features">${t.features.map((x, i) => `<div class="lp-feature"><div class="lp-feature-ico">${esc(x.icon || String(i + 1).padStart(2, '0'))}</div><h3>${esc(x.title)}</h3><p>${esc(x.desc)}</p></div>`).join('')}</div></div></section>` : '';
  const showcase = (t.showcase && t.showcase.items && t.showcase.items.length) ? `<section class="lp-section"><div class="lp-wrap"><div class="lp-section-head"><span class="lp-eyebrow">${esc(t.showcase.eyebrow || '展示模块')}</span><h2>${esc(t.showcase.title || '把核心卖点变成可替换的展示位')}</h2>${t.showcase.desc ? `<p>${esc(t.showcase.desc)}</p>` : ''}</div><div class="lp-showcase">${t.showcase.items.map(x => `<div class="lp-show-card"><div class="lp-show-media">${x.image ? `<img src="${esc(safeUrl(x.image))}" alt="${esc(x.imageAlt || x.title || '')}" loading="lazy">` : artSvg(x.art || artKind, p)}${x.tag ? `<span class="lp-show-tag">${esc(x.tag)}</span>` : ''}</div><div class="lp-show-body"><h3>${esc(x.title)}</h3><p>${esc(x.desc)}</p></div></div>`).join('')}</div></div></section>` : '';
  const faqs = (t.faqs && t.faqs.length) ? `<section class="lp-section alt"><div class="lp-wrap"><div class="lp-section-head"><span class="lp-eyebrow">FAQ</span><h2>${esc(t.faqTitle || '常见问题')}</h2></div><div class="lp-faq">${t.faqs.map((x, i) => `<details${i === 0 ? ' open' : ''}><summary>${esc(x.q)}</summary><p>${esc(x.a)}</p></details>`).join('')}</div></div></section>` : '';
  const lead = t.lead || {};
  const brand = t.brand || {};
  const seo = t.seo || {};
  const publicPath = o.path || ('/lp/' + encodeURIComponent(t.slug));
  const canonical = o.canonical || (BASE_URL + publicPath);
  const brandHref = o.homeHref || ('/lp/' + esc(t.slug));
  const orgUrl = o.origin || BASE_URL;
  const faqLd = (t.faqs && t.faqs.length) ? `<script type="application/ld+json">${JSON.stringify({ '@context': 'https://schema.org', '@type': 'FAQPage', mainEntity: t.faqs.map(x => ({ '@type': 'Question', name: x.q, acceptedAnswer: { '@type': 'Answer', text: x.a } })) }).replace(/</g, '\\u003c')}</script>` : '';
  const orgLd = `<script type="application/ld+json">${JSON.stringify(Object.assign({ '@context': 'https://schema.org', '@type': 'Organization', name: brand.name || '规芯科技', url: orgUrl, description: seo.description || '' }, o.merchant ? {} : { logo: BASE_URL + '/assets/logo-300.png', legalName: '江西规芯智能科技有限公司', alternateName: ['上饶规芯科技', 'Guixin Technology', 'Jiangxi Guixin Intelligent Technology Co., Ltd.'], knowsAbout: ['Shopify app development', 'cross-border e-commerce', 'product content operations', 'search and AI visibility', 'logistics', 'payment and settlement', 'China 9610 customs declaration'], sameAs: ['https://guixinkeji.cn'], address: { '@type': 'PostalAddress', streetAddress: '广信区三江西大道山茶湾公园管理用房106室', addressLocality: '上饶', addressRegion: '江西', postalCode: '334000', addressCountry: 'CN' } })).replace(/</g, '\\u003c')}</script>`;
  const pageLang = t.lang || 'zh-CN';
  const pageLd = `<script type="application/ld+json">${JSON.stringify({
    '@context': 'https://schema.org',
    '@graph': [
      { '@type': 'WebPage', '@id': canonical + '#webpage', url: canonical, name: seo.title || t.name, description: seo.description || '', inLanguage: pageLang, isPartOf: { '@type': 'WebSite', url: orgUrl + '/' }, about: { '@type': 'Organization', name: brand.name || '规芯科技', url: orgUrl } },
      { '@type': 'BreadcrumbList', itemListElement: [
        { '@type': 'ListItem', position: 1, name: brand.name || '规芯科技', item: orgUrl + '/' },
        { '@type': 'ListItem', position: 2, name: seo.title || t.name, item: canonical }
      ] }
    ]
  }).replace(/</g, '\\u003c')}</script>`;
  const pageDir = /^(ar|fa|he|ur)(-|$)/i.test(pageLang) ? 'rtl' : 'ltr';
  const navHtml = (t.nav || []).map(x => `<a href="${esc(safeUrl(x.href))}">${esc(x.label)}</a>`).join('');
  return `<!doctype html><html lang="${esc(pageLang)}" dir="${pageDir}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(seo.title || t.name)}</title>
<meta name="description" content="${esc(seo.description || '')}">
<meta name="robots" content="index,follow,max-image-preview:large">
<meta name="author" content="${esc(o.merchant ? (brand.name || 'Merchant') : (brand.name || '规芯科技'))}">
<link rel="canonical" href="${canonical}">
<link rel="alternate" hreflang="${esc(pageLang)}" href="${canonical}">
<link rel="alternate" hreflang="x-default" href="${canonical}">
<meta property="og:title" content="${esc(seo.title || t.name)}"><meta property="og:description" content="${esc(seo.description || '')}"><meta property="og:type" content="website"><meta property="og:url" content="${canonical}"><meta property="og:site_name" content="${esc(brand.name || '规芯科技')}">
${hero.image || !o.merchant ? '<meta property="og:image" content="' + esc(hero.image ? new URL(safeUrl(hero.image), BASE_URL).href : BASE_URL + '/assets/logo-300.png') + '">' : ''}
<meta name="twitter:card" content="${hero.image || !o.merchant ? 'summary_large_image' : 'summary'}"><meta name="twitter:title" content="${esc(seo.title || t.name)}"><meta name="twitter:description" content="${esc(seo.description || '')}"><meta name="theme-color" content="${esc(p.bg || '#070b16')}">
${orgLd}${pageLd}${faqLd}
<style>${CSS}</style></head>
<body class="layout-${layout}" style="${themeVars(p)}">
<a class="lp-skip" href="#lp-main">Skip to content</a>
<header class="lp-nav"><div class="lp-wrap lp-nav-inner">
<a class="lp-brand" href="${esc(brandHref)}"><span class="lp-mark">${esc(brand.mark || '规')}</span>${esc(brand.name || '规芯科技')}</a>
<nav class="lp-nav-links" aria-label="Primary">${navHtml}</nav>
<details class="lp-mobile-nav">
  <summary aria-label="Open navigation">Menu</summary>
  <nav aria-label="Mobile navigation">${navHtml}</nav>
</details>
<div class="lp-nav-cta">${o.merchant ? '' : '<a class="lp-btn ghost small" href="#lead">获取方案</a>'}<a class="lp-btn primary small" href="${esc(safeUrl(hero.ctaPrimary && hero.ctaPrimary.href, '#lead'))}">${esc((hero.ctaPrimary && hero.ctaPrimary.label) || '立即咨询')}</a></div>
</div></header>
<main id="lp-main">
<section class="lp-hero"><div class="lp-wrap lp-hero-inner">
<div class="lp-reveal"><span class="lp-eyebrow">${esc(hero.eyebrow || '')}</span>
<h1>${esc(hero.title || '')} ${hero.accent ? `<em>${esc(hero.accent)}</em>` : ''}</h1>
<p class="lp-hero-sub">${esc(hero.subtitle || '')}</p>
<div class="lp-actions"><a class="lp-btn primary" href="${esc(safeUrl(hero.ctaPrimary && hero.ctaPrimary.href, '#lead'))}">${esc((hero.ctaPrimary && hero.ctaPrimary.label) || '立即咨询')}</a>${hero.ctaSecondary ? `<a class="lp-btn ghost" href="${esc(safeUrl(hero.ctaSecondary.href))}">${esc(hero.ctaSecondary.label)}</a>` : ''}</div>
<div class="lp-badges">${(hero.badges || []).map(x => `<span class="lp-badge">${esc(x)}</span>`).join('')}</div></div>
<div class="lp-visual"><div class="lp-visual-card">${visualInner}</div>${(hero.floats || []).map((x, i) => `<div class="lp-float ${i === 0 ? 'left' : 'right'}"><strong>${esc(x.value)}</strong><span>${esc(x.label)}</span></div>`).join('')}</div>
</div></section>
${stats ? `<section class="lp-stats"><div class="lp-wrap lp-stats-inner">${stats}</div></section>` : ''}
${pains}${steps}${features}${showcase}${faqs}
${o.merchant ? merchantInquiry(t) : `<section class="lp-lead" id="lead"><div class="lp-wrap lp-lead-grid">
<div class="lp-lead-copy"><span class="lp-eyebrow">${esc(lead.eyebrow || 'GET STARTED')}</span><h2>${esc(lead.title || '想用这套模板做你的行业落地页？')}</h2><p>${esc(lead.desc || '填写需求，我们会在 1 个工作日内联系你。我们会按你的行业替换图片、标题、案例与联系方式，并给出交付方案。')}</p><p style="font-size:12px">${esc(t.footerNote || '不承诺流量、销量或平台审核结果；具体交付以双方确认范围为准。')}</p></div>
<form class="lp-lead-form" id="lp-lead-form" data-success="${esc(lead.successText || '需求已提交，我们会在 1 个工作日内联系你。')}" data-btn="${esc(lead.submitLabel || '提交需求')}" novalidate>
<div class="lp-form-grid">
<div class="lp-field"><label for="lp_name">称呼 / 公司名 *</label><input id="lp_name" name="name" maxlength="80" required placeholder="例如：张三 / 某某贸易"></div>
<div class="lp-field"><label for="lp_email">邮箱 *</label><input id="lp_email" name="email" type="email" maxlength="120" required placeholder="name@company.com"></div>
<div class="lp-field"><label for="lp_market">目标市场 *</label><input id="lp_market" name="market" maxlength="80" required value="${esc(lead.marketDefault || '')}" placeholder="例如：美国 / 欧洲 / 东南亚"></div>
<div class="lp-field"><label for="lp_shop">已有 Shopify 域名（可空）</label><input id="lp_shop" name="shopDomain" maxlength="120" placeholder="your-store.myshopify.com"></div>
<div class="lp-field full"><label for="lp_needs">需求说明</label><textarea id="lp_needs" name="needs" maxlength="2000" placeholder="想做的行业、希望上线时间、现有素材、需要哪些模板或功能"></textarea></div>
</div>
<input type="hidden" name="category" value="${esc(lead.category || t.industry || '')}">
<div class="lp-hp"><label>Website<input name="website" tabindex="-1" autocomplete="off"></label></div>
<label class="lp-consent"><input type="checkbox" name="consent" id="lp_consent"><span>我同意规芯科技通过邮箱联系我，讨论本次落地页/独立站需求；我的信息只用于本次沟通。</span></label>
<button class="lp-btn primary" id="lp-lead-submit" type="submit" style="width:100%;margin-top:10px">${esc(lead.submitLabel || '提交需求')}</button>
<div class="lp-form-msg" id="lp-lead-msg" role="status"></div>
</form>
</div></section>`}
</main>
<footer class="lp-footer"><div class="lp-wrap lp-footer-inner"><span>© ${new Date().getFullYear()} ${esc(brand.name || '规芯科技')} · ${esc(t.industry || '')}</span><span>${o.footerHtml !== undefined ? o.footerHtml : (o.merchant ? 'Powered by Guixin Technology platform' : '<a href="/lp">更多行业模板</a> · <a href="/">外贸系统</a>')}</span></div></footer>
<script>${o.merchant ? MERCHANT_JS : FORM_JS}</script>
</body></html>`;
}

module.exports = { list, get, renderGallery, renderTemplate };
