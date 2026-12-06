# Phase 4 scope expansion — resolved 2026-12-01

## Goal

Add read-only scopes for real finance/logistics/weekly reporting:

- `read_orders`
- `read_fulfillments`
- `read_locations`

## Result: RESOLVED

- Dev Dashboard version `phase4-read-orders-1` is present in the Versions list and marked **Active**.
- Data access update was completed through Shopify's "Update data access" consent screen.
- Read-only `currentAppInstallation.accessScopes` now returns:
  - `write_products`
  - `read_products`
  - `read_orders`
  - `read_fulfillments`
  - `read_locations`
- The app redirect after consent landed on `dorjea.com/password` because the public storefront is password-protected; this is expected, not a scope failure.
- The draft adapter allowlist now accepts the three Phase 4 read scopes.
- Tests: adapter 12/0; full `npm test` EXIT 0.

## Evidence

- Token check command: `.tmp/shopify-verify.ps1`
- Full regression log: `server/agent-full-test15.log`
- Adapter: `agents/adapters/shopify-admin-draft.js`
- Test: `server/test-agent-shopify-draft.js`

## Historical blocker (resolved)

- Dev Dashboard intermittently returned `ERR_CONNECTION_CLOSED`.
- `accounts.shopify.com` showed `Too Many Requests` / hCaptcha after repeated verification attempts.
- Once the Dorjea profile window was used and verification completed, the version became Active and the scopes updated.

## Next

- Phase 4 can now read real orders, fulfillments and locations.
- Still required: finance/logistics agents, continuous monitoring, weekly report, and evidence-based data checks.
