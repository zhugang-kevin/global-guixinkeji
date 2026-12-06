# ADR 0001 — Visual direction: Craft Ritual

- **Status:** Accepted
- **Date:** 2026-12-04
- **Deciders:** Founder + design/engineering
- **Supersedes:** Lamplight Monastery proposal

## Context

The live 1.5.0 design was rejected by the founder except for the footer. The site read as beige editorial / Chinese tea house / generic luxury when the logo was removed. References supplied: MotionSites dark immersive hero, Krafti arts & crafts (warm terracotta craft flat-lay, huge cream serif), craft beer / brewery themes (dark textured surface, 3D product, huge white type, gold micro-label).

The brand must feel unmistakably Tibetan Buddhist: monastic maroon, lapis, turquoise, saffron, sacred gold, cloud white; high-contrast text; strong typographic alignment; craft material, not travel poster.

## Decision

Adopt **Craft Ritual** as the OS 2.0 visual system:

- Warm monastic maroon/terracotta as the dominant background, with lapis and turquoise fields and gold/saffron light.
- Cloud-white text on dark fields; ink text on cloud fields.
- Monumental Cormorant Garamond headlines with saffron italic emphasis; Inter labels minimum 12px.
- Craft flat-lay / maker imagery in gold frames; split hero with editorial collage.
- Thangka-style double gold rules, prayer-flag strip once per page, preserved footer.
- No 90% beige, no Zen/Muji/tea-house minimalism, no fake Tibetan script.

## Alternatives considered

1. **Lamplight Monastery** — dark lapis/maroon, Potala full-bleed, cinematic. Rejected as too much travel poster / luxury night, not enough craft material.
2. **Editorial Craft** — cream paper, letterpress, black/maroon type. Rejected as too close to the old beige editorial failure.

## Consequences

- Colour tokens and section backgrounds change; the footer is preserved.
- Hero becomes a centered full-bleed craft image with one small material inset, an inline waitlist form and a two-line headline; not a split three-frame collage or a landmark poster.
- Product, collection, article, page and cart templates must reuse the same tokens and framing.
- All future blocks must pass the Craft Ritual check before build.
- Reversing this decision after templates are built would require re-theming every block; treat it as a one-way door for OS 2.0.
