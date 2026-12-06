# DORJÉA Visual Direction — Craft Ritual

**Date:** 2026-12-04
**Status:** Chosen direction (2026-12-04); prototype in progress
**Decision:** Adopt **Craft Ritual** as the OS 2.0 visual system. Lamplight Monastery is superseded. The existing footer is the anchor and is preserved.

---

## 1. Why 1.5.0 failed

The current site is a **beige editorial site with Tibetan content**. It reads as Aesop / Muji / Chinese tea house when the logo is removed. Colour is used as a tint, not as architecture. Typography is polite, not monumental. Sections are stacked cards, not composed spaces.

The rejection is not about one hero image or one palette. It is about **identity, hierarchy, contrast, rhythm and motion**.

The only element that already works is the footer: dark field, large wordmark, seal, gold rules, editorial columns. It becomes the visual anchor.

## 2. North star: Craft Ritual

The site should feel like a Tibetan craft house at work, not a travel poster:

- Warm monastic maroon / terracotta fields as the dominant background, with lapis and turquoise sections and gold/saffron light.
- Craft flat-lay and maker imagery: incense, juniper, brass, thangka painting, paper, tools, hands.
- Cloud-white text on dark fields; ink text on cloud fields.
- Thangka-frame borders: thin gold rules, corner marks, quiet geometry.
- Prayer-flag colour as a structural accent, once per page maximum.
- Monumental serif headlines with saffron italic emphasis; small, precise sans labels; one alignment axis per section.
- Split editorial hero: type on the left, framed craft collage on the right; not a full-bleed landmark.
- Motion is slow and weighted: image reveal, hover scale, gold rule draw. No bouncy startup animation.

One sentence: **a working Tibetan craft house, lit by butter lamps — not a luxury travel brochure.**

## 3. Colour roles

| Role | Token | Use |
|---|---|---|
| Night lapis | `#0B1B33` | Page/hero background, large fields |
| Monastic maroon | `#4A1416` / `#6B1F1F` | Alternate fields, footer, buttons |
| Lapis | `#1F4E8C` | Active fields, links, verified state |
| Cloud | `#F5F1E8` | Text on dark, reading sections |
| Sacred gold | `#D7A441` | Rules, frames, seals, primary accents |
| Saffron | `#E2AA2C` | Hero emphasis, waitlist band, one CTA |
| Turquoise | `#1B7F86` | Documented/verified ticks, secondary accent |
| Ink | `#151210` | Text on cloud |

Dominance target: **45% deep lapis/maroon, 25% cloud, 15% maroon, 10% gold/saffron, 5% turquoise.** Not 90% beige.

Contrast: body text on dark must be `#F5F1E8` or lighter; body text on cloud must be `#151210`. Gold is never body text. Minimum label size 12px.

## 4. Typography

- Display: **Cormorant Garamond** (or one equivalent high-contrast serif). Weights 400/500/600. Italic used for one emphasised phrase per headline, in saffron.
- Body/UI: **Inter** (or one equivalent grotesk). 16px minimum body; 12px minimum label.
- Scale: 12 / 14 / 16 / 18 / 24 / 32 / 44 / 64 / 88 / 112.
- Headline tracking: -0.03em to -0.04em. Labels: 0.16em uppercase.
- Alignment: one axis per section. Centered for monumental statements; left for editorial reading. Never mix centered and left in the same block.
- Line length: 62–72 characters for body; 16–22 characters per line for display.
- Baseline: 8px rhythm; section spacing in 8px multiples.

## 5. Grid and framing

- 12-column grid, max width 1360px, 24px gutters, 40px side padding desktop / 20px mobile.
- Asymmetric splits: 7/5, 8/4, 5/7. Avoid equal card grids for narrative sections.
- Full-bleed image bands with a 24px inset gold frame and corner marks.
- Prayer-flag strip: 5 equal colour blocks, 10–14px tall, used once per page maximum.
- Thangka frame: 1px gold outer rule + 1px inner rule 8px apart; corner squares 6×6px.
- Overlap: one image may overlap a colour field by 40–80px; no floating cards everywhere.
- No rounded cards except form fields and gallery tiles; 0–4px radius.

## 6. Header

- Transparent over hero; solid night lapis after 80px scroll.
- Left: DORJEA wordmark; center: Incense / Craft / Journal / Provenance / About; right: Search / Account / Cart.
- Desktop mega menu: full-width night panel, one large image, two link columns, one "View all" link.
- Mobile: full-screen night drawer, large serif links, one clear close.
- Announcement bar: thin maroon strip, one sentence, no thangka references.
- No duplicated custom header inside `<main>`; one header only.

## 7. Page direction

### Home

1. **Hero:** centered full-bleed craft image (maker/workshop), maroon gradient overlay, small origin label, 72–96px two-line serif headline, saffron italic phrase, inline waitlist form, one small gold-framed material inset, prayer-flag strip. No full-bleed landmark, no three-frame collage.
2. **Mission:** full-width night lapis field, centered 56–72px statement, gold rule above.
3. **Values:** four full-height colour blocks (maroon, lapis, turquoise, saffron), each with number, serif title, short body.
4. **Collections:** cloud field, asymmetric 7/5 grid, three large image cards with oversized index numbers.
5. **Provenance:** split lapis/cloud, five checks with turquoise ticks/gold warnings, framed workshop image.
6. **Artisan:** full-bleed portrait/workshop image with dark gradient and one quote card. If no real maker, label "Maker profile pending" — never invent a name.
7. **Journal:** cloud editorial grid, two large cards + one text list.
8. **Waitlist:** saffron full-width band, maroon text, one input + button, privacy line.
9. **Footer:** existing dark footer, aligned to tokens.

### Product

- Two-column first screen: gallery left (framed, thumbnails), buy box right.
- Buy box: eyebrow, title, price, variant, quantity, CTA, **Trust Summary** (4 checks max), shipping/returns line.
- Below: Maker Card (portrait, name, region, years, craft, consent state), Verification Index (5 checks), Evidence Gallery (masonry), Provenance Timeline, Materials, How to use, FAQ, Related.
- Maker & Provenance must be visible by the second screen, not bottom.
- Empty state: Missing/Pending, never Verified.

### Collection

- Editorial hero with collection story and one artisan/region image.
- Sticky filter bar; product grid 3/2/1 columns; hover reveals second image and trust tick.
- Artisan spotlight and verification note between grid rows, not after everything.
- Campaign template: one full-bleed campaign image, one statement, product grid, CTA.

### Article

- Magazine hero: category label, 64–88px serif title, author/date, one lead image.
- Body: 68ch, 18px, drop cap on first paragraph, gold pull quotes.
- Author card, evidence/source block, FAQ, related articles.
- Article/FAQ/Author schema.

### Page

- Standard: narrow 760px reading column, one side rail for links/credits.
- Heritage: full-bleed timeline, large year numerals, image bands.
- Artisan: portrait hero, workshop gallery, craft process, products.
- Provenance: verification explanation, 4 states, evidence standards, timeline.
- Prayer wall: night field, feed cards, submit form, butter-lamp wall; pre-approval and privacy notice.
- Wholesale: trade hero, offer, process, requirements, FAQ, contact.

### Cart

- Two-column: line items left, summary right; trust reminder; shipping note; returns note; related products; checkout CTA.

## 8. Components

- **Button primary:** saffron fill, ink text, 2px radius, 52px height; hover maroon fill/cloud text.
- **Button secondary:** transparent, 1px gold border, cloud text; hover gold fill/ink text.
- **Text link:** 1px gold underline, 4px offset.
- **Label:** 12px, 0.16em uppercase, gold or cloud at 70%.
- **Card:** image, index number, serif title, one-line body, arrow link; hover image scale 1.03 and gold rule draw.
- **Verification badge:** 4 states — Missing (maroon warning), Pending (gold), Documented (turquoise), Verified (lapis + gold seal).
- **Trust Summary:** 4 rows max, tick + label, link to evidence.
- **Evidence tile:** image, caption, source, type; no stock as proof.
- **Timeline:** vertical gold line, year/batch numerals, current step in saffron.
- **Accordion:** 1px rule, serif question, plus/minus; 44px min target.
- **Form:** 48px field, 1px gold rule, cloud background on dark; error text saffron; labels always visible.
- **Seal:** small maroon/gold stamp used once per viewport max.

## 9. Motion

- Reveal: opacity 0→1, translateY 24px→0, 600ms cubic-bezier(.2,.7,.2,1); stagger 80ms.
- Hero: slow image scale 1.06→1 over 8s, no bounce.
- Parallax: image 8–12% vertical only; disable on mobile.
- Hover: image scale 1.03, 400ms; gold rule width 0→100%, 300ms.
- Marquee: one line of real place/material names, 30s linear, pause on hover; no fake Tibetan script.
- Reduced motion: all transforms disabled; opacity only; marquee static.
- No animation may block LCP; hero text renders without JS.

## 10. Content rules

- Brand spelling: **DORJEA** everywhere (ASCII) unless a deliberate `DORJÉA` decision is made once.
- No fake Tibetan script. If Tibetan script is used, a native speaker supplies it and it is credited.
- No “documented” claim unless the record is visible or linked.
- No “Made in Tibet” in checkout/policy until customs/label advice confirms the wording.
- No stock/AI image as evidence. Illustrative images get a visible caption.
- Every product page must answer who / where / how within 30 seconds.

## 11. Acceptance

- 3-second test: 4/5 testers name Tibet with logo hidden.
- 30-second test: 4/5 testers find who/where/how.
- WCAG AA for body text; no text below 12px; focus states visible.
- No layout shift from hero image; width/height set.
- Mobile 390px: no horizontal scroll; hero CTA visible without scroll.
- Reduced-motion mode leaves all content readable.
- No hardcoded hex outside tokens; no duplicate form IDs.
- Footer preserved as the visual anchor.

## 12. Decision

**Craft Ritual** was chosen on 2026-12-04. Lamplight Monastery is superseded. The prototype uses warm maroon/terracotta fields, a split craft-collage hero, cream serif, gold rules and the preserved footer. Next prototypes: product, collection, article, page and cart, all using the same tokens.
