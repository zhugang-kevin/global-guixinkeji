# Logistics fields module — implemented 2026-12-02

## Implementation

- Pure validation/metafield mapping: `agents/lib/logistics.js`
- JSON checker CLI: `tools/dorjea-logistics-check.js`
- Real Shopify locations CLI: `tools/dorjea-logistics-locations.js`
- Tests: `server/test-logistics-fields.js`

## Fields

- status: `draft`, `reviewed`, `approved`
- SKU
- origin: country code, region, facility, Shopify location ID
- dispatch: min/max days, cutoff local time, timezone
- package: weight grams, length/width/height cm
- shipping: class and insurance flag
- customs: HS code, English description, incoterm
- care: storage, ventilation, safety
- destinations: allowed and restricted country codes
- delivery guarantee: must be explicitly `false`
- evidence: source, verifiedAt, verifiedBy

## Safety rules

- No delivery guarantee language.
- No `gift` / `sample` customs description.
- Approved records require HS code, customs description, incoterm, care fields, destinations and evidence.
- Draft records can omit approval-only fields but return warnings.
- Currency and country codes are normalized; invalid values fail closed.
- Metafields use namespace `dorjea.logistics`, including `delivery_guarantee: false`.

## Real Shopify locations

- Query succeeded.
- Location count: 1
- Origin candidate: `gid://shopify/Location/121884606836`, country `TW`, active.
- Location name is Shopify's default “商店地点”; it is only an origin candidate, not supplier provenance.

Evidence: `docs/_evidence/shopify-locations-2026-12-02.json`

## Verification

- Logistics tests: 12/0
- Finance weekly tests: 6/0
- Full `npm test`: EXIT 0 (`server/agent-full-test17.log`)
- Deployment package rebuilt: 159 files, 0 errors

## SHA-256

- `agents/lib/logistics.js` — `240e6f394acc31e98b31420606d9074692a219744b890f8ed22e0349b60c5cf8`
- `tools/dorjea-logistics-check.js` — `083e24f29ab22415c4bfad16a0c8a7112296aa6d4f342090fd6e6cae2830b343`
- `tools/dorjea-logistics-locations.js` — `a9dbb49b011c16464c1df11c634486fc03e6c5b45f9db79e25e655fec1f799ff`
- `server/test-logistics-fields.js` — `8aa8a8dc81c585e6df421fa107ea2b34b8a48712996f947d89e1de938aa26379`
- `docs/_evidence/shopify-locations-2026-12-02.json` — `2845402e72691b03915652581127a8f3623d2c89572bffcf6ff3cb6fd5fbc9d0`
- `server/agent-full-test17.log` — `1b1b2f0a70bd14655495023741028e9c8f96f3eaaded39862210323f606373ef`
