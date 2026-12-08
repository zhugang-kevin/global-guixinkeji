# DORJEA OS2 theme and Liquid pipeline

Parallel theme: `dorjea-theme-os2/`  
Live line: `dorjea-theme/` — do not edit during OS2 work  
Theme version: read from `dorjea-theme-os2/config/settings_schema.json` → `theme_version` (currently `2.0.5`)

## Commands

```bash
# Schema, settings, token and claim checks
node tools/os2/validate-dorjea-os2.js

# Template composition, block inventory and evidence CSVs
node tools/os2/check-os2-templates.js

# Shopify Theme Check only
shopify theme check --path dorjea-theme-os2

# Full gate: validate -> templates -> Theme Check -> ZIP + manifest
node tools/os2/build.js

# Package only
node tools/os2/pack-theme.js

# Metafield plan (dry run; no store writes)
node tools/os2/metafields-plan.js

# Optional: create definitions with env credentials
SHOPIFY_ACCESS_TOKEN=... node tools/os2/metafields-plan.js --apply
```

Do not put the access token in this file, a commit, or a chat message. The apply command is intentionally manual.
The target shop is pinned to `n6x12s-7p.myshopify.com` by `tools/lib/dorjea-shop.js`; a `SHOPIFY_STORE_DOMAIN`,
`SHOPIFY_SHOP_DOMAIN` or `SHOPIFY_SHOP` pointing at any other store makes the script exit before it calls the API.

## 1.5.1 hotfix

```bash
shopify theme check --path dorjea-theme-1.5.1
node tools/os2/pack-151.js
node tools/os2/diff-151.js
```

Output: `shopify-dorjea/dorjea-editorial-1.5.1.zip` + manifest. This is a separate hotfix line, not the OS2 line and not a publish.

## Outputs

- `shopify-dorjea/dorjea-os2-2.0.2.zip`
- `shopify-dorjea/dorjea-os2.manifest.json`
- `docs/evidence/os2/block-inventory.csv`
- `docs/evidence/os2/template-inventory.csv`
- `docs/evidence/os2/theme-diff.csv`
- `docs/evidence/os2/theme-1.5.1-diff.csv`

## Theme composition

- Tokens: `assets/dorjea-tokens.css`
- Shared blocks: `assets/dorjea-components.css`
- Behaviour: `assets/dorjea-theme.js` (reveal only; commerce behaviour stays in `assets/theme.js`)
- Header/footer: existing `header.liquid` and `dorjea-footer.liquid`, migrated to tokens; footer copy is settings-driven.
- Product main: media + buy box composition, with `snippets/dorjea-commerce-buy-box.liquid` and `snippets/dorjea-trust-summary.liquid`.
- Trust blocks: artisan card, verification index, provenance timeline, evidence gallery.
- Content: FAQ with optional FAQ schema.
- Commerce: product grid, cart trust.

## Templates

- `index.json`: hero → mission → values → product grid → artisan → verification → waitlist → CTA
- `product.incense.json` and `product.json`: product main → artisan → verification → timeline → evidence → specs → FAQ → waitlist → related
- `collection.incense.json`, `collection.cultural.json`, `collection.campaign.json`
- `article.education.json`, `article.story.json`, `article.founder.json`
- `page.standard.json`, `page.heritage.json`, `page.provenance.json`, `page.wholesale.json`
- `cart.json`: cart → cart trust → related products

## Safety rules

- No publish, upload or theme activation is performed by these scripts.
- No `custom.*` metafields; use `dorjea.*`.
- No hardcoded hex outside `assets/dorjea-tokens.css` in OS2 blocks.
- No “Verified” without a record; Missing and Pending stay visible.
- No stock/AI image is accepted as maker, workshop or batch evidence.
- The live 1.5.0 theme remains the rollback baseline.
