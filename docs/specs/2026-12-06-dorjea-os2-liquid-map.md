# DORJEA OS2 Liquid / Metafield Map

**Date:** 2026-12-06  
**Theme:** `dorjea-theme-os2`  
**Version:** `2.0.2` (unpublished)  
**Live rollback:** `dorjea-theme` / 1.5.0 — untouched

## 1. Section inventory

| Section | Domain | Used on | Data source |
|---|---|---|---|
| `dorjea-hero` | brand | Home, collection | section settings; optional collection context |
| `dorjea-mission` | brand | Home, collection | section settings |
| `dorjea-values` | brand | Home, heritage page | block settings |
| `dorjea-cta` | brand | Home, collection, article, page, wholesale | section settings |
| `dorjea-community-waitlist` | community | Home, product | real Shopify customer form; `waitlist` tag |
| `dorjea-commerce-product-grid` | commerce | Home, product related, cart related | Shopify collection + product cards |
| `dorjea-collection-hero` | commerce | Collection | Shopify collection + section settings |
| `dorjea-blog-hero` | content | Blog index | Shopify blog + section settings |
| `dorjea-blog-grid` | content | Blog index | Shopify blog articles + pagination |
| `dorjea-article-hero` | content | Article | Shopify article + tags + metafields |
| `dorjea-article-content` | content | Article | `article.content` + TOC + author/evidence sidebar |
| `dorjea-page-hero` | content | Page | Shopify page + page record |
| `dorjea-page-content` | content | Page | `page.content` + TOC + standard sidebar |
| `dorjea-artisan-card` | artisan | Home, product | `dorjea.*` metafields; consent-gated portrait |
| `dorjea-trust-verification-index` | trust | Home, product, provenance page | `dorjea.*` metafields; five checks |
| `dorjea-trust-provenance-timeline` | trust | Product, provenance page | `dorjea.*` metafields; five states |
| `dorjea-trust-evidence-gallery` | trust | Product, provenance page | `dorjea.*` images and custom image blocks |
| `dorjea-content-faq` | content | Product, collection, article, page | question/answer blocks; optional FAQ schema |
| `dorjea-product-main` | commerce | Product | Shopify product + media; buy box snippet |
| `dorjea-product-specs` | commerce | Product | `dorjea.*` metafields |
| `dorjea-commerce-cart-trust` | commerce | Cart | section blocks |

Shared snippets:

- `snippets/dorjea-commerce-buy-box.liquid`
- `snippets/dorjea-trust-summary.liquid`

## 2. Metafield map

Namespace: `dorjea` only. Full definition list: `tools/os2/metafields.json`.

Key product fields:

- Maker: `artisan_name`, `artisan_name_tibetan`, `artisan_region`, `artisan_years`, `artisan_specialty`, `artisan_bio`, `artisan_image`, `artisan_consent`
- Workshop: `workshop_name`, `workshop_image`, `workshop_images`, `workshop_address`
- Material: `material_origin`, `material_source` (legacy alias), `materials` (legacy alias), `material_image`
- Method: `craft_method`, `method` (legacy alias), `process_image`
- Batch: `batch`, `production_date`, `packaging_image`, `shipping_image`, `photography_documented`
- Verification: `verification_method`, `verification_status`, `verification_level`
- Origin: `origin_region`, `origin_county`, `origin_town`, `origin_country`

Collection fields: `collection_story`, `collection_verification`, `featured_artisan`.

Article fields: `author_role`, `source_location`, `heritage_category`.

## 3. Verification state logic

A check is **Missing** when the required value is blank.

A check is **Pending** when a text claim exists but the supporting record/image is absent.

A check is **Documented** when the claim and the supporting image/record exist. The workshop check also requires `workshop_address` and `artisan_consent`; product photography requires `photography_documented`.

A check becomes **Verified** only when `verification_status == verified` and `verification_level` is assigned. There is no Certified state.

Maker portrait is rendered only when `artisan_consent` is true. The evidence gallery applies the same consent gate.

## 4. Template composition

- Home: `hero → mission → values → product grid → artisan → verification → waitlist → CTA`
- Blog: `blog hero → blog grid → CTA`
- Collection: `collection hero → main collection → collection standard → FAQ → CTA`
- Article: `article hero → article content (TOC/author/evidence) → FAQ → CTA`
- Page: `page hero → page content (TOC/page record) → optional FAQ/values/contact → CTA`
- Product: `product main → artisan → verification → timeline → evidence → specs → FAQ → waitlist → related`
- Cart: `main cart → cart trust → related products`

## 5. Automation

- `tools/os2/validate-dorjea-os2.js` — schema, settings, template references, token/hex, Chinese copy, forbidden origin claims, snippet references, JS syntax.
- `tools/os2/check-os2-templates.js` — template composition, section settings, block settings, reuse checks, CSVs.
- `tools/os2/pack-theme.js` — ZIP, per-file SHA-256, manifest fingerprint.
- `tools/os2/build.js` — full gate: validator → template checker → Shopify Theme Check → package.
- `tools/os2/metafields-plan.js` — dry-run by default; `--apply` requires environment credentials.
- `tools/os2/README.md` — commands and safety rules.

## 6. Current acceptance evidence

- OS2 validator: 0 errors, 0 warnings (1,819 checks; 115 files, 37 sections).
- Template checker: 0 errors (1,259 checks; 23 templates, 37 sections, 121 composed section rows).
- Shopify Theme Check: 93 files, no offenses.
- Package: `shopify-dorjea/dorjea-os2-2.0.2.zip` + `dorjea-os2.manifest.json`.
- Theme diff: 75 files changed vs live 1.5.0 (41 added, 18 modified, 16 removed).
- Live 1.5.0 remains untouched.

## 7. Known gaps / next

- Collection, blog, article and page now have designed Craft Ritual hero/content sections. The product page uses the designed product-main + trust sections.
- `dorjea-product-main` composes media and buy box in one section because Shopify templates cannot wrap two adjacent sections in a shared layout without fragile CSS. The buy box itself is a reusable snippet.
- No real product, maker, workshop or batch evidence has been entered. All trust blocks therefore render Missing/Pending.
- No upload, publish or theme activation was performed.
- Next: enter a fixture product, preview the OS2 theme, run the human 3-second/30-second tests, then implement the remaining collection/article/page visual blocks.
