# DORJÉA Shopify OS 2.0 — Architecture Specification

**Date:** 2026-12-04
**Status:** Draft for architecture approval
**Scope:** Theme architecture and migration only. No production theme rewrite in this spec.

**Naming:** `docs/specs/naming-conventions.md`
**Versioning:** `docs/specs/versioning.md`

> DORJÉA OS 2.0 is not a Shopify theme project. It is a modular cultural-commerce operating system. The objective is not page design; it is long-term operational scalability. Every component must be reusable, composable, configurable, testable and replaceable without an architectural rewrite.

---

## 1. Problem Statement

DORJÉA has outgrown its current theme architecture.

The live theme (1.5.0) works as a brand site, but it is still a **page-built theme**, not a **block-built platform**:

- `sections/dorjea-incense-home.liquid` is **1,893 lines / 69 KB** and is the entire homepage. It has **zero configurable section settings**.
- `sections/dorjea-provenance.liquid` is **239 lines** with hardcoded CSS and metafield logic, mounted once on the product template.
- The homepage is one section: `templates/index.json` contains only `incense_home`.
- The product template has one variant (`product.json`), not incense / thangka / jewelry / generic variants.
- There are **14 templates** for the whole store; collection, article and page experiences reuse generic templates.
- The palette is duplicated in **5 files** (theme layout, settings, homepage, provenance, footer) rather than one token source.
- Five sections carry inline `<style>` blocks; every new trust or campaign block would add another one.
- Five `dorjea.*` product metafield definitions exist, but image/evidence fields, collection metafields and article metafields do not.

The result is predictable: every future requirement — a founder block, a prayer wall, a provenance upgrade, a seasonal campaign — requires editing a monolith or copying a section. That is the maintenance trap the brief explicitly rejects.

**What must be true instead:** a merchant can assemble, reorder, enable and configure every page from reusable Shopify OS 2.0 blocks, backed by metafields, without a developer. The theme becomes a **Commerce OS + Cultural OS + Trust OS + Community OS**, not a collection of pages.

---

## 2. Solution Overview

Adopt a four-layer architecture:

```
Design Tokens
    ↓
Global Settings
    ↓
Reusable Blocks (sections with schema + blocks)
    ↓
Templates (JSON composition only)
    ↓
Pages (merchant-assembled)
```

**Golden rule:** every business change is achievable through theme settings, metafields or block configuration — never through code.

The theme is migrated in a **parallel theme**, not by rewriting the live 1.5.0 theme in place. Live 1.5.0 stays published and becomes the rollback baseline until the OS 2.0 theme passes the acceptance standard.

### 2.1 Layer 1 — Design tokens

Single source: `assets/dorjea-tokens.css`.

Tokens:

- Colour: `--dj-cloud`, `--dj-lapis`, `--dj-turquoise`, `--dj-maroon`, `--dj-gold`, `--dj-saffron`, `--dj-ochre`, `--dj-ink`.
- Typography: display serif, body sans, scale steps.
- Spacing: `--dj-space-1` … `--dj-space-8`.
- Radius, border, shadow, motion duration.
- Trust/verification colours: documented, missing, verified, pending.

No section may hardcode a hex value. All sections consume tokens. Shopify theme settings expose the same values for merchant override.

### 2.2 Layer 2 — Global settings

In `config/settings_schema.json`:

- Brand identity: wordmark, logo, tagline.
- Season/campaign: active campaign name, campaign banner, campaign accent.
- Feature toggles: verification enabled, evidence gallery enabled, origin map enabled, prayer wall enabled, waitlist enabled, wholesale enabled.
- Newsletter provider: Shopify / Klaviyo / none.
- Trust defaults: verification label language, evidence image minimum.
- Social links.

### 2.3 Layer 3 — Reusable blocks

Every block is a section with a schema and, where appropriate, nested blocks. A block must be usable on at least two page types; otherwise it is a page-specific composition, not a block.

#### Brand blocks

| Block | Used on | Key settings |
|---|---|---|
| `dorjea-hero` | Home, collection, product, article, page | eyebrow, title, subtitle, desktop image, mobile image, overlay, height, CTA text/url, secondary CTA |
| `dorjea-mission` | Home, about, collection | eyebrow, heading, body, link |
| `dorjea-values` | Home, about | heading, intro, value blocks (title, body, icon) |
| `dorjea-founder` | Home, about, article | name, role, portrait, bio, quote, link |
| `dorjea-cause` | Home, about, collection | heading, body, commitment blocks, link |

#### Cultural blocks

| Block | Used on | Key settings |
|---|---|---|
| `dorjea-heritage` | Home, about, article | heading, body, image, timeline items |
| `dorjea-knowledge` | Home, journal | heading, article cards (title, excerpt, url, image) |
| `dorjea-quote` | Home, article, product | quote, attribution, context |

#### Trust blocks

| Block | Used on | Key settings / data |
|---|---|---|
| `dorjea-verification-index` | Product, collection, home | five checks, labels, metafield source, verified threshold |
| `dorjea-provenance-timeline` | Product, collection, home | source, workshop, production, review, distribution; metafield source |
| `dorjea-evidence-gallery` | Product, collection, article | image/video/document blocks, captions, source |
| `dorjea-origin-map` | Product, collection, provenance | region, county, town, coordinates, map provider |
| `dorjea-artisan-card` | Product, collection, home | name, Tibetan name, region, years, craft, bio, portrait, consent flag |
| `dorjea-workshop-evidence` | Product, collection | workshop name, address, image blocks (minimum 6), capacity note |

#### Commerce blocks

| Block | Used on | Key settings |
|---|---|---|
| `dorjea-buy-box` | Product | price, variants, quantity, CTA, trust note |
| `dorjea-product-specs` | Product | spec rows (label/value) or metafield source |
| `dorjea-product-grid` | Collection, home, search | collection, count, columns, card style |
| `dorjea-related-products` | Product, cart | collection, count |
| `dorjea-cart-trust` | Cart | verification reminder, shipping note, returns note |

#### Community and growth blocks

| Block | Used on | Key settings |
|---|---|---|
| `dorjea-prayer-wall` | Home, prayer-wall page | intro, feed source, submission CTA, moderation note |
| `dorjea-newsletter` | Home, article, footer | heading, body, provider, consent text |
| `dorjea-waitlist` | Home, product, campaign | heading, body, tag, success message |
| `dorjea-cta` | All templates | heading, body, primary/secondary CTA |

#### Content blocks

| Block | Used on | Key settings |
|---|---|---|
| `dorjea-rich-content` | Page, article, product | heading, body, width |
| `dorjea-faq` | Product, collection, page | question blocks, schema toggle |
| `dorjea-gallery` | Product, article, page | image blocks, captions |
| `dorjea-video` | Product, article, page | video URL, poster, caption |

### 2.4 Layer 4 — Templates

Templates contain **only** section references and order. No business logic.

#### Homepage

`templates/index.json`:

```
hero → mission → values → founder → collections → artisans
→ provenance → prayer wall → knowledge → newsletter → cta
```

Every block can be reordered, enabled or disabled in the theme editor.

#### Product templates

| Template | Blocks |
|---|---|
| `product.incense.json` | product hero → buy box → story → artisan card → verification index → provenance timeline → evidence gallery → materials → how to use → FAQ → related |
| `product.thangka.json` | artwork hero → buy box → artist profile → creation method → verification index → evidence gallery → symbolism → care → FAQ → related |
| `product.jewelry.json` | product hero → buy box → maker → materials → verification → care → FAQ → related |
| `product.generic.json` | product hero → buy box → story → verification → FAQ → related |

#### Collection templates

| Template | Blocks |
|---|---|
| `collection.incense.json` | hero → story → filter bar → product grid → artisan spotlight → verification → newsletter |
| `collection.thangka.json` | hero → story → filter bar → product grid → artist spotlight → verification → newsletter |
| `collection.campaign.json` | campaign hero → story → product grid → evidence → CTA |

#### Article templates

| Template | Blocks |
|---|---|
| `article.education.json` | article hero → author → rich content → evidence → FAQ → related |
| `article.story.json` | story hero → author → rich content → gallery → related |
| `article.founder.json` | founder hero → author → rich content → quote → CTA |

#### Page templates

| Template | Blocks |
|---|---|
| `page.standard.json` | hero → rich content → FAQ → CTA |
| `page.heritage.json` | hero → mission → values → timeline → cause → CTA |
| `page.artisan.json` | artisan hero → profile → workshop gallery → craft process → products → CTA |
| `page.provenance.json` | hero → verification explanation → evidence standards → timeline → FAQ |
| `page.prayer-wall.json` | hero → prayer feed → submit prayer → butter lamp wall → community note |
| `page.wholesale.json` | hero → offer → process → requirements → FAQ → CTA |

#### Cart

`cart.json`: cart items → verification reminder → shipping information → trust notice → related products → checkout CTA.

#### Checkout

Shopify-controlled. Only branding, colours, logo and trust copy.

---

## 3. User Stories

Each story is independently verifiable.

**US-01** As a merchant, I can reorder homepage blocks in the theme editor without editing code.

**US-02** As a merchant, I can enable or disable each homepage block.

**US-03** As a merchant, I can change the hero eyebrow, title, subtitle, desktop image, mobile image, overlay strength, height and both CTAs from section settings.

**US-04** As a merchant, I can reuse the same founder block on the homepage, About page and article pages.

**US-05** As a merchant, I can fill `dorjea.artisan_name`, `artisan_region`, `artisan_years`, `artisan_specialty`, `artisan_bio` and `artisan_image` and see the Artisan Card on the product page.

**US-06** As a buyer, I see five verification checks — Artisan, Workshop, Material, Method, Photography — each marked Documented, Missing or Verified, with no hidden gaps.

**US-07** As a buyer, I see the Verification Level only when it has been assigned after evidence review; otherwise I see “Not yet assigned”.

**US-08** As a buyer, I can open an evidence gallery with workshop, material, process, packaging and dispatch images, each with a caption and source.

**US-09** As a buyer, I see a provenance timeline: Material Source → Workshop → Crafting → Verification → Distribution, with pending states when data is absent.

**US-10** As a merchant, I can choose a product template for incense, thangka, jewelry or generic products without code changes.

**US-11** As a merchant, I can choose a collection template for incense, thangka or campaign.

**US-12** As a merchant, I can choose an article template for education, story or founder content.

**US-13** As a merchant, I can choose a page template for standard, heritage, artisan, provenance, prayer wall or wholesale pages.

**US-14** As a merchant, I can toggle verification, evidence gallery, origin map, prayer wall and waitlist globally.

**US-15** As a merchant, I can change the active season/campaign accent and banner without editing CSS.

**US-16** As a developer, I can change a design token in one file and have all blocks update.

**US-17** As a reviewer, I can run a schema check and confirm every section has a valid schema and no hardcoded brand copy.

**US-18** As a reviewer, I can run a template check and confirm each JSON template contains only section references and order.

**US-19** As a reviewer, I can perform the 3-second Tibetan recognition test on the homepage with the logo hidden.

**US-20** As a reviewer, I can find who made the product, where and how within 30 seconds on a product page.

**US-21** As a reviewer, I can confirm every “Verified” label is backed by a metafield or evidence record.

**US-22** As a merchant, I can add a new campaign block to the homepage without a developer.

**US-23** As a developer, I can add a new block once and use it on at least two templates without duplicating Liquid.

**US-24** As a buyer, I can see a cart trust block with verification reminder, shipping note and returns note.

**US-25** As a reviewer, I can publish the OS 2.0 theme only after all acceptance tests pass; live 1.5.0 remains the rollback.

---

## 4. Decisions Already Made

**D-01 — Block architecture, not page architecture.** Pages are composed from reusable blocks. A single-use section is rejected unless it is a template-specific composition with no reusable content.

**D-02 — Parallel migration.** Build the OS 2.0 theme as a new theme package (`dorjea-os2`). Do not rewrite live 1.5.0 in place. Publish only after acceptance. Keep 1.5.0 as rollback.

**D-03 — Namespace `dorjea`, not `custom`.** The brief uses `custom.*` as an example. DORJÉA uses a dedicated `dorjea` namespace because it is brand-specific, avoids collision with app-owned `custom` fields, and five definitions already exist: `artisan_name`, `artisan_region`, `workshop_name`, `material_origin`, `verification_level`. Field names match the brief; only the namespace differs. If a future integration requires `custom`, an adapter layer maps it.

**D-04 — Evidence before claims.** No “Verified” badge without a named record, document or tester. Missing evidence is rendered as Missing or Pending. No stock/AI imagery is used as proof of origin or maker.

**D-05 — One token source.** `assets/dorjea-tokens.css` owns colour, type, spacing, radius, shadow and motion. Sections consume tokens; no hex values in section CSS.

**D-06 — Section naming.** Reusable blocks use `dorjea-<block>.liquid`; shared UI pieces use `snippets/dorjea-<component>.liquid`; templates use `<type>.<variant>.json`.

**D-07 — Template variants.** Product: incense / thangka / jewelry / generic. Collection: incense / thangka / campaign. Article: education / story / founder. Page: standard / heritage / artisan / provenance / prayer-wall / wholesale. Cart: one. Checkout: Shopify-controlled.

**D-08 — Homepage composition.** Hero → Mission → Values → Founder → Collections → Artisans → Provenance → Prayer Wall → Knowledge → Newsletter → CTA. All blocks reorderable and toggleable.

**D-09 — Checkout scope.** Only branding, logo, colours and trust copy. No checkout logic or payment changes.

**D-10 — Growth layer deferred.** Prayer wall backend/moderation, email automation and statistical A/B testing are later phases. The blocks and settings hooks are designed now; the services are not built in this migration.

**D-11 — Acceptance standard.** A page is accepted only if it passes the five tests: Tibetan recognition, proof, 30-second provenance, reusability, admin configurability. A failed test means redesign, not exception.

---

## 5. Test Decisions

### Seams

1. **Schema seam:** every section file has a valid `{% schema %}` with settings and, where applicable, blocks. Test: parse schema JSON; assert no empty settings for content blocks; assert `presets` exist.
2. **Template seam:** every JSON template references only registered section types and contains no inline content. Test: parse JSON; assert `order` matches keys; assert section types exist.
3. **Metafield seam:** every provenance field read by Liquid has a matching definition or a documented fallback. Test: definition inventory vs Liquid references.
4. **Rendering seam:** a fixture product with complete metafields renders 5/5 Documented; a fixture with none renders 0/5 and all Missing. Test in theme preview with a draft product.
5. **Design-token seam:** no hex values in section CSS outside tokens; no `@import`; no inline `<style>` in new blocks except a scoped token-free block. Test: grep + CSS lint.
6. **Admin seam:** merchant can reorder, toggle and edit each homepage block in the theme editor. Test: manual editor pass with screenshots.

### Definition of done

- `node tools/validate-dorjea-theme.js` passes with zero errors.
- `node tools/verify-dorjea-package.js --build` passes with zero errors.
- Every new section has a schema; every content value is a setting or metafield.
- No hardcoded brand copy in templates; copy lives in section defaults or metafields.
- Homepage assembled from at least 8 blocks; product page from at least 6 blocks.
- Fixture product renders the five verification checks and the timeline.
- Empty-evidence fixture renders Missing/Pending, never Verified.
- 3-second Tibetan test and 30-second provenance test pass with screenshots.
- Merchant can reorder homepage blocks and change hero copy without code.
- Live 1.5.0 remains available as rollback.

### Test artefacts

- `docs/specs/2026-12-04-dorjea-os2-architecture.md` (this file).
- `docs/evidence/os2/` screenshots of editor, homepage, product fixture, empty fixture.
- `docs/evidence/os2/block-inventory.csv` and `template-inventory.csv`.
- Theme package `shopify-dorjea/dorjea-os2-<version>.zip`.

---

## 6. Explicitly Out of Scope

- Rewriting the live 1.5.0 theme in place.
- Checkout logic, payments, KYC, tax, shipping-rate configuration.
- Product data, artisan evidence, workshop documents or test reports.
- Prayer wall backend, moderation queue or user accounts.
- Email automation, Klaviyo/Shopify Email installation, deliverability.
- Statistical A/B testing engine; Shopify Rollouts and section settings only.
- Translation/localization beyond English.
- App installation or third-party subscription approval.
- Final product photography or AI image generation.
- SEO redirects for every future URL; handled per template migration.

---

## 7. Supplemental Notes

### Current audit (2026-12-04)

- Live theme: 1.5.0, 84 files, 27 sections, 14 templates.
- Homepage: one section, 1,893 lines / 69 KB, zero configurable settings.
- Provenance: one section, 239 lines, zero settings.
- Tokens duplicated in 5 files; 5 sections with inline `<style>`.
- Metafields: 5 `dorjea.*` definitions; image/evidence/collection/article fields missing.
- Content pages: About, FAQ, Craft, Materials & Compliance, People & Artisans, Our Cause, Shipping & Returns, Journal, Provenance Center, Wholesale, Agency.

### Migration phases (final backlog)

**Live hotfix — P0**
- HOTFIX-1.5.1: remove unverified “documented” claims, fix dead-end CTAs, unique form IDs, OG/Twitter, CITES notice.

**Phase 0 — P0**
- 000 Architecture Foundation: naming, namespace, versioning, section ID prefixes.
- 011 Evidence Collection (non-code, parallel): workshop/artisan/material/batch/test/consent pack; gates Verified status.
- 001 Token System + Settings Shell: tokens, feature registry, header/footer.

**Phase 1 — P0**
- 002 Homepage System: Hero/Mission/Values/CTA composition.
- 003 Trust Infrastructure: Artisan Card, Verification Index, Evidence Gallery, 4-state provenance.
- 004 Product Incense System: product template, Buy Box, Trust Summary, Maker & Provenance in first/second screen.
- 005 Acceptance Harness: design, trust, commerce, performance checks.

**Phase 2 — P1**
- 006 Collection System: collection.incense / collection.cultural / collection.campaign.
- 007 GEO Article System: article.education / article.story / article.founder + Article/FAQ schema.
- 008 Lightweight Commerce Layer: Mini Cart, Notify Me, Back In Stock placeholder. No wishlist/compare/advanced recommendation.

**Phase 3 — P2**
- 009 Prayer Wall Framework: page.prayer-wall, prayer feed, submit prayer. No moderation queue, scoring, merit engine or ranking.
- 010 Merchant Operations Layer: enable/disable/reorder/duplicate; operations manual; 90% via theme editor.

### Final design acceptance

Every ticket must pass these six standards before publish:

- **A. Tibetan Recognition:** logo hidden; a stranger identifies the brand as Tibetan within 3 seconds.
- **B. Provenance Discovery:** a buyer finds who made it, where and how within 30 seconds.
- **C. Evidence Rule:** no verification claim without a named record, document or tester.
- **D. Reusability Rule:** no single-use section; every block is usable on at least two templates.
- **E. Merchant Rule:** business users can add, hide, reorder and toggle content without code.
- **F. Rollback Rule:** live 1.5.0 untouched; OS2 isolated; one-click rollback available.

### Architecture principle

Designing architecture ahead is allowed. Implementing future features early is not. Prayer Wall schema may exist in Phase 3; moderation queue, merit scoring and reputation systems do not.

### Live 1.5.0 review corrections

Before OS2 build, fix the live trust and conversion gaps:

- Replace “documented” completion claims with “published before sale / pending until documented”.
- Move the waitlist into or next to the hero; make it the primary CTA.
- Connect `Apply to partner` to the contact form or demote it.
- Give every form a unique ID; no duplicate `contact_form`.
- Add CITES screening to Materials & Compliance; no batch ships before screening.
- Confirm customs/label wording (`Made in China` vs `Produced in Tibet Autonomous Region`) with a trade adviser before using it in checkout or policies.
- OG title, og:image and twitter:image must be set; no square-only OG image.
- Do not render English with a `tibetan` class; no fake Tibetan script.
- Human acceptance tests: 5 testers, 4/5 must name Tibet; 5 testers, 4/5 must find who/where/how in 30 seconds.
- Prayer wall submissions require pre-approval, spam control and a privacy basis.

### Next step

Proceed to implementation only after 000 and the revised ticket set are frozen. Build in `dorjea-theme-os2`; live 1.5.0 remains published and untouched. No production publish until Phase 1 pass and rollback is confirmed.
