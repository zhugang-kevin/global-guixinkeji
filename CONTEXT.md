# DORJEA Context

Canonical terms for the OS 2.0 design and trust work.

## Browser profile rule — hard

- All DORJEA browser and Shopify Admin work uses **Google Chrome Profile 8: Dorjea** (`dorjea.design@gmail.com`).
- Never use Kevin / Profile 9, the default profile, any other Chrome profile, Qoder Browser Connector, or a Copilot window for DORJEA.
- Never run a Shopify CLI command that can open a browser or login under an unknown profile. Use the already-open Dorjea window with computer-use, or stop and ask.
- Confirm the window/profile before any input. Login, passkey, SMS, payment and passwords are completed by the user.
- Code-only work (Liquid, validators, packaging, local tests) must not open a browser.

## Visual direction

- **Craft Ritual** — chosen visual system: warm monastic maroon/terracotta fields, cloud-white typography, sacred gold and saffron light, lapis/turquoise accents, craft flat-lay imagery, monumental serif headlines, thangka-style gold rules, preserved footer.
- **Lamplight Monastery** — earlier dark night-lapis proposal; superseded by Craft Ritual.
- **Editorial Craft** — cream-paper letterpress alternative; not chosen.

## Trust terms

- **Maker & Provenance** — product-page module containing the Artisan Card, Trust Summary, Verification Index, Provenance Timeline and Evidence Gallery.
- **Artisan Card** — named maker with consent, region, years, craft, portrait.
- **Trust Summary** — four checks shown beside the buy box: Artisan, Workshop, Material, Method.
- **Verification Index** — five checks: Artisan identity, Workshop, Material source, Production method, Product photography.
- **Provenance State** — one of `missing`, `pending`, `documented`, `verified`. No `certified`.
- **Verification Level** — 1 Origin, 2 Artisan, 3 Workshop, 4 Process, 5 Fully Verified; assigned only after evidence review.
- **Evidence Gallery** — real workshop, material, process, packaging and dispatch images; no stock/AI as proof.
- **Provenance Center** — public explanation of what Dorjea verifies, what it does not, and how evidence is stored.

## Platform terms

- **OS 2.0 block** — reusable Shopify section with schema, used on at least two templates.
- **Template** — JSON file that only assembles blocks; no business logic or copy.
- **Design token** — single CSS variable source in `assets/dorjea-tokens.css`.
- **Feature Registry** — global settings toggles for prayer wall, verification, newsletter, wholesale, journal.
- **Live line** — theme 1.x, currently 1.5.x; untouched during OS2 build.
- **OS2 line** — theme 2.x, built in `dorjea-theme-os2`.
