# DORJÉA Naming Conventions

**Status:** Frozen for OS 2.0
**Applies to:** sections, snippets, templates, assets, metafields, JSON section IDs.

Naming drift is an architectural defect. A name must describe the block's domain and job, not its version or campaign.

## 1. Domains

Use one of these domains:

| Domain | Job | Examples |
|---|---|---|
| `brand` | identity, mission, values, founder, CTA | `dorjea-hero`, `dorjea-values`, `dorjea-founder` |
| `heritage` | culture, history, place, craft knowledge | `dorjea-heritage-timeline`, `dorjea-heritage-knowledge` |
| `trust` | verification, provenance, evidence | `dorjea-trust-verification-index`, `dorjea-trust-evidence-gallery` |
| `artisan` | maker, workshop, consent | `dorjea-artisan-card`, `dorjea-artisan-workshop` |
| `commerce` | buy box, grid, cart, related | `dorjea-commerce-buy-box`, `dorjea-commerce-product-grid` |
| `community` | prayer wall, submissions, newsletter | `dorjea-community-prayer-feed`, `dorjea-community-submit-prayer` |
| `content` | rich text, FAQ, gallery, video | `dorjea-content-faq`, `dorjea-content-gallery` |
| `layout` | header, footer, announcement, nav | `dorjea-layout-header`, `dorjea-layout-footer` |
| `trade` | wholesale, agency, private label | `dorjea-trade-hero`, `dorjea-trade-form` |

## 2. Sections

Pattern:

```
dorjea-<domain>-<component>.liquid
```

Brand blocks may omit the domain when the name is already unambiguous:

- `dorjea-hero`
- `dorjea-mission`
- `dorjea-values`
- `dorjea-founder`
- `dorjea-cta`

All other blocks must include the domain:

- `dorjea-trust-verification-index`
- `dorjea-trust-evidence-gallery`
- `dorjea-artisan-card`
- `dorjea-commerce-buy-box`
- `dorjea-community-prayer-feed`
- `dorjea-content-faq`
- `dorjea-layout-header`
- `dorjea-layout-footer`
- `dorjea-trade-hero`

### Waitlist ownership

Only one block owns the waitlist form: `dorjea-community-waitlist`. `dorjea-cta` is a generic call-to-action block and may link to the waitlist, but must not render a second form. Footer newsletter is owned by `dorjea-community-newsletter`; it is not a waitlist.

## 3. Snippets

Pattern:

```
dorjea-<domain>-<component>.liquid
```

Examples:

- `dorjea-trust-verification-badge.liquid`
- `dorjea-trust-evidence-item.liquid`
- `dorjea-commerce-price.liquid`

## 4. JSON section IDs

Use `<domain>-<component>` in `templates/*.json`:

```json
{
  "sections": {
    "brand-hero": { "type": "dorjea-hero" },
    "trust-verification": { "type": "dorjea-trust-verification-index" },
    "artisan-card": { "type": "dorjea-artisan-card" },
    "commerce-buy-box": { "type": "dorjea-commerce-buy-box" },
    "community-prayer": { "type": "dorjea-community-prayer-feed" }
  },
  "order": ["brand-hero", "commerce-buy-box", "artisan-card", "trust-verification", "community-prayer"]
}
```

## 5. Templates

Pattern:

```
<type>.<variant>.json
```

Examples:

- `product.incense.json`
- `product.thangka.json`
- `product.jewelry.json`
- `product.generic.json`
- `collection.incense.json`
- `collection.cultural.json`
- `collection.campaign.json`
- `article.education.json`
- `article.story.json`
- `article.founder.json`
- `page.standard.json`
- `page.heritage.json`
- `page.artisan.json`
- `page.provenance.json`
- `page.prayer-wall.json`
- `page.wholesale.json`

## 6. Assets

- `assets/dorjea-tokens.css` — colour, type, spacing, radius, shadow, motion.
- `assets/dorjea-components.css` — shared block styles.
- `assets/dorjea-theme.js` — shared behaviour.
- No per-section CSS unless a block has a genuinely unique interaction; prefer a shared component class.

## 7. Metafields

Namespace is always `dorjea`.

Pattern:

```
dorjea.<snake_case>
```

Product examples:

- `dorjea.artisan_name`
- `dorjea.artisan_region`
- `dorjea.workshop_name`
- `dorjea.material_origin`
- `dorjea.verification_level`
- `dorjea.verification_status`
- `dorjea.evidence_gallery`

Collection examples:

- `dorjea.collection_story`
- `dorjea.collection_verification`
- `dorjea.featured_artisan`

Article examples:

- `dorjea.author_role`
- `dorjea.source_location`
- `dorjea.heritage_category`

Never use `custom.*` for DORJÉA-owned data. If an app owns a field, document it and read it through an adapter.

## 8. Forbidden names

Never create:

- `hero-new`, `hero-v2`, `hero-final`
- `custom-hero`
- `dorjea-temp`, `dorjea-test`, `dorjea-copy`
- two sections with the same job but different names
- a section that only works on one template

## 9. Migration aliases

Old names may remain as aliases for one release only. The alias must be documented in the ticket and removed after migration. No new code may depend on an alias.
