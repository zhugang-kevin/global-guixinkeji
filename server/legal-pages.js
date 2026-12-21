'use strict';
/* Public English legal & support pages for the Guixin Connector Shopify app. */
const COMPANY_ZH = '江西规芯智能科技有限公司';
const COMPANY_EN = 'Jiangxi Guixin Intelligent Technology Co., Ltd.';
const COMPANY = COMPANY_ZH + ' (' + COMPANY_EN + ')';
const ADDRESS_ZH = '江西省上饶市广信区三江西大道山茶湾公园管理用房106室';
const ADDRESS_EN = 'Room 106, Management Building, Shanchawan Park, Sanjiang West Avenue, Guangxin District, Shangrao, Jiangxi 334000, China';
const ADDRESS = ADDRESS_EN + ' (' + ADDRESS_ZH + ')';
const DEFAULT_EMAIL = 'zhugang.kevin@gmail.com';
const email = () => String(process.env.APP_SUPPORT_EMAIL || process.env.SUPPORT_EMAIL || DEFAULT_EMAIL).trim();
const UPDATED = 'December 20, 2026';
const BASE_URL = 'https://global.guixinkeji.cn';

function esc(s) {
  return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function layout(title, description, body, path) {
  const canonical = BASE_URL + (path || '/');
  const fullTitle = title + ' · Guixin Connector';
  const ld = JSON.stringify({
    '@context': 'https://schema.org',
    '@graph': [
      { '@type': 'Organization', '@id': BASE_URL + '/#organization', name: COMPANY, legalName: COMPANY_ZH, url: BASE_URL + '/', description: 'Guixin Technology operates the Guixin Connector Shopify app and the Guixin Global Commerce Platform.', alternateName: ['上饶规芯科技', 'Guixin Technology', 'Jiangxi Guixin Intelligent Technology Co., Ltd.'], knowsAbout: ['Shopify app development', 'cross-border e-commerce', 'product content operations', 'search and AI visibility', 'logistics', 'payment and settlement', 'China 9610 customs declaration'], sameAs: ['https://guixinkeji.cn'], logo: BASE_URL + '/assets/logo-300.png', address: { '@type': 'PostalAddress', streetAddress: 'Room 106, Management Building, Shanchawan Park, Sanjiang West Avenue, Guangxin District', addressLocality: 'Shangrao', addressRegion: 'Jiangxi', postalCode: '334000', addressCountry: 'CN' }, email: email(), contactPoint: { '@type': 'ContactPoint', contactType: 'customer support', email: email() } },
      { '@type': 'WebSite', '@id': BASE_URL + '/#website', url: BASE_URL + '/', name: 'Guixin Connector / Guixin Global Commerce Platform', publisher: { '@id': BASE_URL + '/#organization' } },
      { '@type': 'WebPage', '@id': canonical + '#webpage', url: canonical, name: fullTitle, description: description, inLanguage: 'en', isPartOf: { '@id': BASE_URL + '/#website' } },
      { '@type': 'BreadcrumbList', itemListElement: [ { '@type': 'ListItem', position: 1, name: 'Guixin Connector', item: BASE_URL + '/' }, { '@type': 'ListItem', position: 2, name: title, item: canonical } ] }
    ]
  }).replace(/</g, '\\u003c');
  let faqLd = '';
  if (title === 'Support') {
    const pairs = [];
    const re = /<h3[^>]*>([\s\S]*?)<\/h3>\s*<p>([\s\S]*?)<\/p>/gi;
    let m;
    while ((m = re.exec(body))) {
      const q = m[1].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
      const a = m[2].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
      if (q && a && /\?$/.test(q)) pairs.push({ q, a });
    }
    if (pairs.length) faqLd = '<script type="application/ld+json">' + JSON.stringify({ '@context': 'https://schema.org', '@type': 'FAQPage', mainEntity: pairs.map(x => ({ '@type': 'Question', name: x.q, acceptedAnswer: { '@type': 'Answer', text: x.a } })) }).replace(/</g, '\\u003c') + '</script>';
  }
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(fullTitle)}</title>
<meta name="description" content="${esc(description)}">
<meta name="robots" content="index,follow,max-image-preview:large">
<meta name="author" content="${esc(COMPANY)}">
<link rel="canonical" href="${esc(canonical)}">
<link rel="alternate" hreflang="en" href="${esc(canonical)}">
<link rel="alternate" hreflang="x-default" href="${esc(canonical)}">
<meta property="og:title" content="${esc(fullTitle)}">
<meta property="og:description" content="${esc(description)}">
<meta property="og:type" content="website">
<meta property="og:url" content="${esc(canonical)}">
<meta property="og:site_name" content="Guixin Connector">
<meta property="og:image" content="${BASE_URL}/assets/logo-300.png">
<meta name="twitter:card" content="summary">
<meta name="twitter:image" content="${BASE_URL}/assets/logo-300.png">
<script type="application/ld+json">${ld}</script>${faqLd}
<style>
:root{--bg:#070a18;--panel:#0f1530;--line:rgba(148,163,255,.18);--text:#eef2ff;--muted:#a8b3d6;--accent:#8be9ff;--violet:#8b5cf6}
*{box-sizing:border-box}html{scroll-behavior:smooth}
body{margin:0;background:radial-gradient(1200px 600px at 15% -10%,rgba(99,102,241,.28),transparent 60%),radial-gradient(900px 500px at 100% 0,rgba(56,189,248,.16),transparent 55%),var(--bg);color:var(--text);font:15px/1.75 Inter,ui-sans-serif,system-ui,-apple-system,"Segoe UI",Roboto,Arial,sans-serif}
a{color:var(--accent);text-decoration:none}a:hover{text-decoration:underline}
.wrap{max-width:900px;margin:0 auto;padding:0 24px}
header{border-bottom:1px solid var(--line);background:rgba(7,10,24,.72);backdrop-filter:blur(14px);position:sticky;top:0;z-index:5}
.nav{display:flex;align-items:center;justify-content:space-between;gap:18px;min-height:68px}
.brand{display:flex;align-items:center;gap:10px;font-weight:800;letter-spacing:.2px;color:#fff}
.mark{width:34px;height:34px;border-radius:10px;background:linear-gradient(135deg,#1e1b4b,#5b21b6);display:grid;place-items:center;color:#a5f3fc;font-weight:900;border:1px solid rgba(165,243,252,.35)}
.nav nav{display:flex;flex-wrap:wrap;gap:18px;font-size:13.5px}
.nav nav a{color:var(--muted)}
.nav nav a:hover{color:#fff}
main{padding:54px 0 70px}
.eyebrow{display:inline-flex;align-items:center;gap:8px;font-size:11.5px;letter-spacing:.16em;text-transform:uppercase;color:var(--accent);border:1px solid rgba(139,233,255,.28);background:rgba(139,233,255,.06);padding:6px 12px;border-radius:999px}
h1{font-size:clamp(32px,5vw,48px);line-height:1.12;letter-spacing:-.02em;margin:18px 0 12px}
.lead{color:var(--muted);font-size:16.5px;max-width:720px}
.meta{color:#7f8bb3;font-size:13px;margin-top:14px}
.card{margin-top:30px;background:linear-gradient(180deg,rgba(15,21,48,.92),rgba(11,15,36,.88));border:1px solid var(--line);border-radius:22px;padding:clamp(22px,4vw,38px);box-shadow:0 24px 70px rgba(0,0,0,.35)}
h2{font-size:20px;letter-spacing:-.01em;margin:30px 0 10px;color:#fff}
h2:first-child{margin-top:0}
h3{font-size:15.5px;margin:20px 0 6px;color:#dfe7ff}
p,li{color:#c5cee9}
ul,ol{padding-left:22px}
li{margin:6px 0}
strong{color:#fff}
.notice{border-left:3px solid var(--accent);background:rgba(139,233,255,.06);padding:12px 16px;border-radius:0 12px 12px 0;color:#d7e0fa;margin:18px 0}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(210px,1fr));gap:14px;margin-top:18px}
.tile{border:1px solid var(--line);background:rgba(255,255,255,.03);border-radius:16px;padding:16px 18px}
.tile b{display:block;color:#fff;margin-bottom:4px}
.tile span{color:var(--muted);font-size:13.5px}
footer{border-top:1px solid var(--line);padding:26px 0 40px;color:#7f8bb3;font-size:13px}
footer nav{display:flex;flex-wrap:wrap;gap:16px;margin-bottom:8px}
@media(max-width:640px){.nav{align-items:flex-start;padding:14px 0;flex-direction:column}.nav nav{gap:12px}main{padding-top:34px}}
</style>
</head>
<body>
<header><div class="wrap nav"><a class="brand" href="/"><span class="mark">G</span> Guixin Connector</a><nav><a href="/privacy">Privacy Policy</a><a href="/terms">Terms of Service</a><a href="/support">Support</a></nav></div></header>
<main><div class="wrap">${body}</div></main>
<footer><div class="wrap"><nav><a href="/privacy">Privacy Policy</a><a href="/terms">Terms of Service</a><a href="/support">Support</a></nav><div>© ${new Date().getFullYear()} ${esc(COMPANY)} · ${esc(ADDRESS)} · <a href="mailto:${esc(email())}">${esc(email())}</a></div></div></footer>
</body>
</html>`;
}

function privacy() {
  const body = `
<span class="eyebrow">Legal · Privacy</span>
<h1>Privacy Policy</h1>
<p class="lead">This Privacy Policy explains how ${esc(COMPANY)} ("Guixin", "we", "us", or "our") collects, uses, stores, shares, and protects information when you install or use the <strong>Guixin Connector</strong> Shopify app and related features at <a href="https://global.guixinkeji.cn">global.guixinkeji.cn</a> (the "App").</p>
<div class="meta">Last updated: ${UPDATED}</div>
<div class="card">
<h2>1. Scope and roles</h2>
<p>The App is a merchant-facing tool that helps Shopify merchants connect their store to the Guixin operations workspace, prepare private product and storefront drafts for review in Shopify, and keep order, fulfillment, and inventory data in sync. When a merchant installs the App, the merchant is the controller of its store and customer data, and Guixin acts as a processor or service provider on the merchant's behalf, except where We act as an independent controller for account, security, and service administration.</p>
<p>The App is not directed to consumers. If you are a customer of a merchant that uses the App, please contact that merchant first about your personal information. We support merchants in handling Shopify privacy requests as described in Section 8.</p>

<h2>2. Information we access and collect</h2>
<p>After a merchant installs and authorizes the App through Shopify OAuth, we access only the store data covered by the permissions the merchant grants, which may include:</p>
<ul>
<li><strong>Store and account information:</strong> shop domain, shop name, store currency, publication and sales-channel information, and location details.</li>
<li><strong>Product and catalog data:</strong> products, variants, SKUs, prices, inventory quantities, images, collections, and product metadata.</li>
<li><strong>Order and fulfillment data:</strong> order identifiers, order numbers, line items, totals, currency, payment and fulfillment status, refunds, fulfillment and tracking details, order notes, and customer or shipping details included in orders such as buyer name, email address, phone number, and shipping address.</li>
<li><strong>Storefront content data:</strong> blog articles, pages and product images the merchant chooses to send to Shopify.</li>
<li><strong>Technical and security data:</strong> OAuth tokens, token expiration and refresh metadata, webhook delivery identifiers, timestamps, audit logs, IP addresses, and basic request logs used to operate and secure the App.</li>
</ul>
<p>We do not ask for or store full payment card numbers. We do not intentionally collect special-category data, and the App is not designed for children's data.</p>

<h2>3. How we use information</h2>
<ul>
<li><strong>Provide the App and its features:</strong> connect the merchant's Shopify store, prepare product and storefront drafts, check the current plan with Shopify, and sync orders, refunds, fulfillments, products and stock counts.</li>
<li><strong>Maintain account and store bindings:</strong> associate stores with the correct merchant workspace and keep OAuth credentials working through secure token refresh.</li>
<li><strong>Protect the App:</strong> verify webhook signatures, prevent fraud and abuse, troubleshoot errors, and maintain audit and security logs.</li>
<li><strong>Support:</strong> respond to merchant support requests and service notices.</li>
<li><strong>Comply with law:</strong> meet legal, tax, accounting, and regulatory obligations and enforce our Terms of Service.</li>
</ul>
<p>We do not sell personal information, do not share it for cross-context behavioral advertising, and do not use Shopify customer data for marketing or advertising purposes unrelated to the App.</p>

<h2>4. Legal bases (EEA/UK)</h2>
<p>Where the GDPR or UK GDPR applies, we process personal data based on: (a) performance of a contract with the merchant; (b) our legitimate interests in operating, securing, and improving the App, balanced against data-protection rights; (c) compliance with legal obligations; and (d) consent where required by law. A merchant may withdraw consent at any time without affecting prior lawful processing.</p>

<h2>5. Storage, security, and international transfers</h2>
<p>OAuth access and refresh tokens, webhook secrets, and related credentials are stored in an encrypted credential vault with encryption at rest; embedded App Home installs are stored in an AES-256-GCM encrypted local vault and deleted when the App is uninstalled. Access is restricted to authorized personnel and service processes, and data is transmitted over encrypted HTTPS/TLS connections. We apply reasonable administrative, technical, and organizational safeguards appropriate to the risk.</p>
<p>The App is operated from servers hosted by Alibaba Cloud in mainland China. If the merchant or its customers are located outside China, their information may be transferred to and processed in China and other locations where our service providers operate. Where required, we rely on appropriate safeguards such as contractual data-protection commitments and standard contractual clauses, and merchants remain responsible for providing any required notices to their customers.</p>

<h2>6. Sharing and subprocessors</h2>
<p>We share information only as needed to run the App:</p>
<ul>
<li><strong>Shopify:</strong> as the ecommerce platform, to authenticate the merchant, call authorized Shopify APIs, and receive webhooks.</li>
<li><strong>Hosting and infrastructure providers:</strong> including Alibaba Cloud for servers, storage, and network security.</li>
<li><strong>Professional advisers and authorities:</strong> where required by law, regulation, legal process, or to protect rights, safety, and security.</li>
<li><strong>Business transactions:</strong> in connection with a merger, acquisition, financing, or sale of assets, subject to appropriate confidentiality and notice.</li>
</ul>
<p>We do not share personal information with third parties for their own independent marketing. We require service providers to protect information and use it only for the services they provide to us.</p>

<h2>7. Retention and deletion</h2>
<p>We retain store and order data for as long as the App is installed and the merchant's workspace remains active, plus a limited period needed for backup integrity, dispute resolution, security, and legal or accounting obligations. When the App is uninstalled, we stop processing new store data and delete or de-identify store data in accordance with our retention schedule and Shopify's privacy webhooks. Encrypted credentials are invalidated or deleted when the connection is removed.</p>

<h2>8. Shopify privacy webhooks and data subject rights</h2>
<p>We handle Shopify's mandatory compliance webhooks:</p>
<ul>
<li><strong>customers/data_request:</strong> we record the request, identify any customer personal data held in the merchant's workspace, and support providing it to the merchant within the period required by Shopify (normally 30 days).</li>
<li><strong>customers/redact:</strong> we remove or redact the identified customer's personal data (such as name, email, phone, and address) from stored order and ledger records within 30 days.</li>
<li><strong>shop/redact:</strong> after a merchant uninstalls the App and Shopify sends this webhook, we erase the shop's stored data, credentials, and related records within 30 days.</li>
</ul>
<p>Individuals in the EEA, UK, California, and other jurisdictions may have rights to access, correct, delete, restrict or object to processing, portability, and non-discrimination. Merchants can contact us at <a href="mailto:${esc(email())}">${esc(email())}</a>; customers should contact the merchant that sold to them. We may need to verify identity and authority before acting. You may also lodge a complaint with your local data-protection authority.</p>

<h2>9. Cookies and tracking</h2>
<p>Guixin Connector uses Shopify App Bridge for sign-in. The embedded workspace holds its session in memory and does not require third-party cookies or local storage. The App does not inject advertising trackers into a merchant's storefront and we do not use third-party advertising cookies on merchant stores through the App.</p>

<h2>10. Changes to this policy</h2>
<p>We may update this Privacy Policy from time to time. We will post the updated version with a new effective date and, for material changes, provide notice through the App or by email where appropriate. Continued use of the App after an update means the updated policy applies.</p>

<h2>11. Contact us</h2>
<p>${esc(COMPANY)}<br>${esc(ADDRESS)}<br>Email: <a href="mailto:${esc(email())}">${esc(email())}</a></p>
<div class="notice">For Shopify merchants: you can also uninstall the App at any time from your Shopify admin. Uninstalling stops new data access and triggers Shopify's shop/redact process after the applicable waiting period.</div>
</div>`;
  return layout('Privacy Policy', 'Privacy Policy for the Guixin Connector Shopify app operated by ' + COMPANY + '.', body, '/privacy');
}

function terms() {
  const body = `
<span class="eyebrow">Legal · Terms</span>
<h1>Terms of Service</h1>
<p class="lead">These Terms of Service ("Terms") govern your access to and use of the <strong>Guixin Connector</strong> Shopify app and related services at <a href="https://global.guixinkeji.cn">global.guixinkeji.cn</a> (the "App"), provided by ${esc(COMPANY)} ("Guixin", "we", "us").</p>
<div class="meta">Last updated: ${UPDATED}</div>
<div class="card">
<h2>1. Acceptance</h2>
<p>By installing, accessing, or using the App, you agree to these Terms on behalf of the merchant or organization you represent, and you confirm that you have authority to bind that entity. If you do not agree, do not install or use the App and uninstall it from your Shopify admin.</p>

<h2>2. The service</h2>
<p>The App helps merchants connect a Shopify store to the Guixin workspace, send unpublished products, articles and pages to Shopify for review, and sync order, fulfillment, refund, product and inventory information through Shopify APIs and webhooks. You control final publication in Shopify. Features may depend on Shopify permissions, store configuration, and plan availability. We may improve, modify, or discontinue features with reasonable notice where practicable.</p>

<h2>3. Merchant responsibilities</h2>
<ul>
<li>You must have a valid Shopify store and authority to install the App and grant the requested permissions.</li>
<li>You are responsible for the accuracy, legality, and quality of products, prices, claims, images, content, and storefront materials you publish through the App.</li>
<li>You must comply with Shopify's terms and policies, applicable consumer, advertising, import/export, tax, and privacy laws, and maintain your own backups where needed.</li>
<li>You are responsible for keeping your Shopify account credentials secure and for activity under your account. Notify us promptly of unauthorized use.</li>
</ul>

<h2>4. Acceptable use</h2>
<p>You must not: reverse engineer, disrupt, overload, or attempt to gain unauthorized access to the App or other tenants' data; upload malicious code; use the App to send spam or unlawful content; infringe intellectual-property or privacy rights; resell or sublicense the App without our written consent; or use the App in violation of sanctions or export-control laws.</p>

<h2>5. Fees and plans</h2>
<p>Guixin Monthly costs <strong>USD $5.00 every 30 days</strong>. The price excludes applicable taxes and other charges. Eligible stores can receive a <strong>30-day free trial</strong>. Shopify counts trial days used on plans started in the past 180 days. Reinstalling does not reset a trial. Check the available days before approving. The trial starts on approval when offered. Rely on Shopify's trial end date, not a new 30-day countdown. The plan renews automatically every 30 days until canceled.</p>
<p>All app charges use <strong>Shopify App Pricing</strong>. We do not collect payment outside Shopify. To unsubscribe, open Settings → Apps in Shopify admin and select Guixin Connector. Follow the cancellation or uninstall instructions and confirm in Shopify before the trial or billing period ends. Removing the app stops access immediately. Shopify normally schedules cancellation for the end of the current cycle. Reinstalling does not undo a scheduled cancellation. If Shopify confirms remaining access, you can use it through the displayed end date. To continue after that date, approve a plan again.</p>
<p>Check your Shopify bill for charges already incurred. Uninstalling does not automatically refund them. Contact <a href="/support">support</a> about an incorrect charge or to request a refund. Adjustments are handled through Shopify, subject to applicable law and Shopify's policies.</p>

<h2>6. Data protection</h2>
<p>Our handling of store and personal data is described in our <a href="/privacy">Privacy Policy</a>, which is incorporated into these Terms. You authorize us to access and process store data as needed to provide the App and to act on your instructions. Where you are a controller of customer data, you remain responsible for providing required notices and obtaining any required consents for your use of the App and Shopify.</p>

<h2>7. Intellectual property</h2>
<p>We and our licensors own the App, including software, designs, documentation, and trademarks. Subject to these Terms, we grant you a limited, non-exclusive, non-transferable, revocable right to use the App for your internal business during the term of your subscription or installation. You grant us a limited license to use your store data and content solely to provide the App. You retain ownership of your products, images, and content.</p>

<h2>8. Third-party services</h2>
<p>The App integrates with Shopify and may rely on hosting and infrastructure providers such as Alibaba Cloud. Shopify's platform and services are governed by Shopify's own terms and privacy policies. We are not responsible for third-party services, downtime, API changes, or data practices outside our reasonable control.</p>

<h2>9. Disclaimers</h2>
<p>TO THE MAXIMUM EXTENT PERMITTED BY LAW, THE APP IS PROVIDED "AS IS" AND "AS AVAILABLE". WE DISCLAIM ALL IMPLIED WARRANTIES, INCLUDING MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE, NON-INFRINGEMENT, AND UNINTERRUPTED OR ERROR-FREE OPERATION. We do not guarantee that storefront content, listings, or integrations will produce any particular commercial result, ranking, traffic, or sales.</p>

<h2>10. Limitation of liability</h2>
<p>TO THE MAXIMUM EXTENT PERMITTED BY LAW, NEITHER PARTY IS LIABLE FOR INDIRECT, INCIDENTAL, SPECIAL, CONSEQUENTIAL, OR PUNITIVE DAMAGES, OR FOR LOST PROFITS, REVENUE, OR DATA, ARISING FROM THE APP. OUR TOTAL LIABILITY FOR ANY CLAIM RELATING TO THE APP IS LIMITED TO THE FEES PAID BY YOU TO US FOR THE APP IN THE 12 MONTHS BEFORE THE EVENT GIVING RISE TO THE CLAIM, OR USD 100 IF NO FEES WERE PAID. Nothing in these Terms limits liability that cannot be limited by law.</p>

<h2>11. Indemnity</h2>
<p>You agree to defend, indemnify, and hold harmless Guixin from claims, damages, liabilities, and expenses arising from your store content, products, your violation of law or third-party rights, or your breach of these Terms, except to the extent caused by our gross negligence or willful misconduct.</p>

<h2>12. Suspension and termination</h2>
<p>You may stop using the App and uninstall it at any time. We may suspend or terminate access for breach of these Terms, security risks, legal requirements, or extended non-payment. Upon termination, the license ends, and we handle stored data in accordance with the Privacy Policy and Shopify's privacy webhooks.</p>

<h2>13. Changes to these Terms</h2>
<p>We may update these Terms from time to time. We will post the revised version with a new effective date and provide notice of material changes through the App or by email where appropriate. Changes apply prospectively; continued use after the effective date means you accept the updated Terms.</p>

<h2>14. Governing law and disputes</h2>
<p>These Terms are governed by the laws of the People's Republic of China, without regard to conflict-of-laws principles. The parties should first attempt in good faith to resolve any dispute through negotiation. If unresolved, the dispute shall be submitted to the competent court in Shangrao, Jiangxi, China, unless mandatory local consumer or data-protection law requires otherwise.</p>

<h2>15. Contact</h2>
<p>${esc(COMPANY)}<br>${esc(ADDRESS)}<br>Email: <a href="mailto:${esc(email())}">${esc(email())}</a></p>
</div>`;
  return layout('Terms of Service', 'Terms of Service for the Guixin Connector Shopify app provided by ' + COMPANY + '.', body, '/terms');
}

function support() {
  const body = `
<span class="eyebrow">Help · Support</span>
<h1>Support</h1>
<p class="lead">Connect your Shopify store, prepare unpublished drafts, and keep your store workspace in sync with Guixin Connector.</p>
<div class="grid">
<div class="tile"><b>Email support</b><span>Write to <a href="mailto:${esc(email())}">${esc(email())}</a>. We usually reply within 1–2 business days.</span></div>
<div class="tile"><b>Getting started</b><span>Install the app from the Shopify App Store, open Guixin Connector inside your Shopify admin, and choose the plan on Shopify's hosted plan selection page. The current store connects automatically. No separate sign-in is required.</span></div>
<div class="tile"><b>Permissions</b><span>The app reads orders, sales channels and locations, and works with product and store content drafts.</span></div>
<div class="tile"><b>Uninstall &amp; data deletion</b><span>Remove the app from your Shopify admin to stop access. See our <a href="/privacy">Privacy Policy</a> for deletion requests.</span></div>
</div>
<div class="card">
<h2>Frequently asked questions</h2>
<h3>How do I install Guixin Connector?</h3>
<p>Open Guixin Connector from Shopify admin → Apps after granting the requested permissions. Select “Subscribe in Shopify” to see the hosted plan selection page. Review the price and trial eligibility before approving. No separate signup, password, or store domain is needed. After approval, return to the app. If the plan is not visible yet, select “I approved it · Check again” instead of subscribing twice.</p>
<h3>What Shopify data does the app access?</h3>
<p>The app reads products and stock counts, eligible orders (normally the past 60 days), sales channels and locations. It can create product, blog and page drafts. It does not edit your theme or menus. See the <a href="/privacy">Privacy Policy</a> for details.</p>
<h3>How do I refresh or reconnect a store?</h3>
<p>Open Guixin Connector from your Shopify admin. The app uses Shopify App Bridge ID tokens, expiring offline access tokens, and securely refreshes access server-side when needed. After reinstalling, wait for Shopify to verify the current plan before selecting another one.</p>
<h3>How does billing, the free trial, and unsubscribing work?</h3>
<p>Eligible stores can receive a <strong>30-day free trial</strong>. Shopify subtracts days already used on plans started in the past 180 days. Reinstalling does not reset your trial. Check the remaining days on Shopify's hosted plan selection page. The app shows dates supplied by Shopify when available. After the trial, Guixin Monthly renews at <strong>USD $5.00 every 30 days</strong> unless canceled, excluding applicable taxes and other charges.</p>
<p>To unsubscribe, open Settings → Apps in Shopify admin, select Guixin Connector and follow the cancellation or uninstall instructions. Confirm in Shopify before renewal. Uninstalling stops app access; Shopify normally schedules cancellation for the end of the cycle. Reinstalling will not reverse a scheduled cancellation. To renew after that date, approve a plan again. If we cannot verify the subscription, retry rather than purchasing again.</p>
<p>Shopify App Pricing handles billing. Uninstalling does not automatically refund previous charges. Contact <a href="mailto:${esc(email())}">support</a> with the charge date and store domain for a billing review. Do not send passwords, payment details or access tokens. See the <a href="/terms">Terms of Service</a>.</p>
<h3>How do I review or uninstall the App?</h3>
<p>Use "Review this app" inside Guixin Connector to open Shopify's native review prompt when your store is eligible; Shopify controls review eligibility and rate limits, and we do not offer rewards or gate features on reviews. To uninstall, use "Manage or uninstall in Shopify" in the App Home footer or remove Guixin Connector from your Shopify admin Apps settings. Uninstalling stops access, deletes embedded credentials, and triggers our uninstall cleanup and Shopify privacy webhooks.</p>
<h3>How do I get help with a failed product or content upload?</h3>
<p>Save your draft, check the image link and blog handle, then choose Send unpublished draft. Before retrying an interrupted upload, look for the draft in Shopify to avoid duplicates. Review images, prices, stock, search text and sales channels before publishing. For support, share your shop domain, approximate time and the message shown, never passwords or customer information.</p>
<h3>Do you sell customer data or use it for advertising?</h3>
<p>No. We do not sell personal information or share it for behavioral advertising. Customer information is used only to provide the app features requested by the merchant.</p>
<h3>How do I request data access or deletion?</h3>
<p>Merchants can email <a href="mailto:${esc(email())}">${esc(email())}</a>. Customers should contact the merchant that sold to them. We also process Shopify's mandatory privacy webhooks for customer access, customer redaction, and shop redaction.</p>
<h3>Why was my store disconnected?</h3>
<p>The merchant may have uninstalled the app, revoked permissions, or the store may be frozen. Reopen Guixin Connector from Apps in Shopify admin. If you removed it, reinstall it from Shopify. If the issue persists, contact us with your shop domain.</p>
<h2>Contact</h2>
<p>${esc(COMPANY)}<br>${esc(ADDRESS)}<br>Email: <a href="mailto:${esc(email())}">${esc(email())}</a></p>
</div>`;
  return layout('Support', 'Support and FAQ for the Guixin Connector Shopify app.', body, '/support');
}

module.exports = { privacy, terms, support, COMPANY, COMPANY_ZH, COMPANY_EN, ADDRESS, ADDRESS_ZH, ADDRESS_EN, get EMAIL() { return email(); } };
