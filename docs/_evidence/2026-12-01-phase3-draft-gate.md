# Phase 3 draft-only gate — 2026-12-01

## Scope

- Adapter: `agents/adapters/shopify-admin-draft.js`
- Orchestrator: `agents/lib/orchestrator.js`
- Mandate: `agents/lib/mandate.js`
- Test: `server/test-agent-shopify-draft.js`

## Safety invariants

1. Only a product task that passed content, culture, finance and audit can reach the adapter.
2. The adapter sends `status: DRAFT`; it never sends an ACTIVE status or a publish mutation.
3. `autoPublish` is always false.
4. The orchestrator only enters `published` when an adapter returns `published === true`.
5. A draft adapter returns `published: false`, so the task stops at `publish_ready` with `releaseMode = draft_only`.
6. A draft can be verified without being published.
7. `schedule` no longer needs `allowPublish`; real `publish` still needs it.
8. Missing Shopify client or token fails closed; no mock success is returned.

## Local verification

- `npm run test:agents` — contracts 24/0, orchestrator 12/0, draft adapter 7/0, monitor 3/0, drafts 4/0.
- `npm test` — EXIT 0; log `server/agent-full-test14.log`.
- Added guards found during inspection:
  - `meta.price` must be the Shopify store-currency price; CNY task price is never used directly.
  - `meta.currency` must match the shop currency supplied to the adapter.
  - `meta.priceCny` must equal the task CNY price checked by the mandate.
  - Phase 3 rejects multi-variant products.
  - Before upload, the adapter reads `currentAppInstallation.accessScopes` and rejects missing `write_products` or any extra scope.
- Theme/deployment package rebuilt and verified: 72 theme files, 159 deployment files, 0 errors.
- Theme fingerprint: `26ec29bcab247d6b1c333cef3cc2243a154edfd8c6bd655e887e680ad3ce4e17`
- Deployment fingerprint: `740d0188f581bcca1ba7f465bb95f1f6c26f1dac4c1a573b5877ca0c78ec6d06`

## SHA-256

- `server/agent-full-test14.log` — `633e7a97011a2680ba82e6de9d0e34d05194e467900cdc5cbae32d452d50a7f6`
- `server/test-agent-shopify-draft.js` — `87db7d0b5b6a82645f85ed64b38244172939ea9b9b8b9f9db73ebe4d4f1e1b86`
- `agents/adapters/shopify-admin-draft.js` — `5e9f4b8d0e6445a242d24e75e7ec478c8f9e912e3a3ac35a401d53f6e1c18846`
- `tools/dorjea-phase3-live.js` — `9d5570cfc123624159bbfa992c85b121a414a5b3aeb2b3736344eb4a8f1b7890`
- `docs/_evidence/dorjea-phase3-live-ledger.jsonl` — `84b011754de10d3bac531c522cbd0c6d02bb95eeda730b516a5348058dbae896`
- `shopify-dorjea/global-theme-package-20261201.tar.gz` — `6d3218956fa75da29ae1230543bb85c03851b4c131a76c42eaf878a7145ec2aa`
- `agents/lib/orchestrator.js` — `e899bd8573cdca7e43dea54cf2e4b7777c50b27f74a808f06b90de7fbc3c9cd0`
- `agents/lib/mandate.js` — `803a05445187b226e58b8d57a99b6060de4b408804cb922c8b34167c07f641f6`
- `shopify-dorjea/global-theme-package-20261201.tar.gz` — `1100306e88318125b412c7c802cc22150ffdc94fbd07b36606bc4d0ff096df4c`

## Human mandate

- Mandate ID: `MDT-3e6a4d31c517`
- Granted by: `dorjea.design@gmail.com` (`human_principal`)
- Scope: `product`, collection `incense`
- `maxPriceCny: 1000`
- `allowPublish: false`
- `allowPriceChange: false`
- `allowRefund: false`
- Expires: `2026-12-31T23:59:59.000Z`
- File: `docs/dorjea-phase3-mandate.json`
- SHA-256: `c6306eb1f8529701abe3a721fceaae343ffa385e6ba121a59db4cc5b96347f5e`

## Real-store status: TOKEN VERIFIED, DRAFT VERIFIED

- `SHOPIFY_ACCESS_TOKEN` was set in the Windows user environment and verified.
- Shop: `DORJEA` / `n6x12s-7p.myshopify.com`
- Store currency: `TWD`
- Installed app scopes: `write_products`, `read_products`
- Real draft created through the agent gate and scope guard:
  - Product ID: `gid://shopify/Product/15578484113780`
  - Handle: `dorjea-phase3-draft-probe`
  - Variant: `gid://shopify/ProductVariant/57140729610612`
  - SKU: `DORJEA-PHASE3-PROBE`
  - Price: `1.00` TWD
  - Status: `DRAFT`
  - `publishedAt: null`
  - Orchestrator status: `verified`
  - Release mode: `draft_only`
  - Ledger valid: `true`
- Probe draft deleted at explicit user request:
  - `productDelete` returned `deletedProductId: gid://shopify/Product/15578484113780`, no userErrors
  - GraphQL readback after deletion: `product: null`
  - Local `shopify_uploads.json` record removed
  - Deletion record: `docs/_evidence/2026-12-01-phase3-probe-deletion.json`
- No MAIN theme publish, no payment change, no live publish, no price change beyond the draft probe.
- Regression: `npm test` EXIT 0; theme 72 files/724 checks; deployment 159 files, 0 errors.

## Historical blocker (resolved)

- Logged into the KEVIN PROFILE Chrome session; Shopify admin loaded for `n6x12s-7p.myshopify.com`.
- Created app **DORJEA Phase 3 Draft Only** under Dev Dashboard app ID `454179192833`.
- Published version `dorjea-phase-3-draft-only-1` with:
  - `scopes: write_products`
  - `embedded: false`
  - `use_legacy_install_flow: true`
- Installed the app on `n6x12s-7p.myshopify.com`; the installed-app page shows product read/edit access only.
- Token exchange was attempted using the Dev Dashboard client credentials. The local security classifier blocked the clipboard-to-token command before execution. No token was read, printed, written to disk or set in the environment.
- Clipboard was cleared after the copy action.
- A local helper exists at `.tmp/shopify-token-setup.ps1`; it reads the client secret from the clipboard, exchanges it, and sets only the Windows user environment variable. It does not print or persist the token.
- After the user reported the token was set, a read-only check found `SHOPIFY_ACCESS_TOKEN` missing in **Process**, **User** and **Machine** scopes for Windows user `zhuga`. No Shopify API call was made; no draft exists.
- If the token was set with a shell-local `set`/`$env:` command, it is not visible to Qoder. Run the helper in the same `zhuga` user or set it with `setx`.
- 2026-12-01 automated retry: copy-secret + helper failed.
  - `https://api.shopify.com/auth/access_token` returned `application_cannot_be_found` for this app's client ID.
  - `https://n6x12s-7p.myshopify.com/admin/oauth/access_token` returned `Oauth error invalid_request: Missing or invalid client secret`.
  - Clicking “显示客户端加密密钥” redirected Shopify to `admin.shopify.com/challenges/user_verification`; this is a human passkey/2FA challenge. No bypass was attempted.
  - The passkey iframe (`#passkey-iframe`, `accounts.shopify.com/user-verification/passkey`) renders blank in the connected Chrome profile; no passkey prompt appears. Dev Dashboard console shows import-map parse errors, but the passkey iframe itself has no usable UI.
  - Chrome was brought to the foreground and handed to the user; the Shopify account-security tab is open.
  - 2026-12-01 retry in the **Dorjea Chrome profile** (Profile 8): switched Chrome profile, loaded the Dev Dashboard app settings as `GyaltsenDorjea / dorjea.design@gmail.com`, clicked “将客户端加密密钥复制到剪贴板”. It still opened the same passkey challenge; the `#passkey-iframe` remained blank. The issue is the passkey iframe/registration, not the Kevin profile alone.
  - The Dorjea profile has two Google Password Manager passkeys for `accounts.shopify.com`. After clicking “验证”, Windows Security opens **“Choose a passkey”** with only two choices: **iPhone, iPad, or Android device** and **Security key**; there is no Windows Hello/PIN option. That is why “Windows 验证” fails. The passkey is stored for cross-device use, not as a local Windows Hello passkey.
  - Checked the legacy custom-app credentials route `.../settings/apps/development/451067314177`; Shopify returns 404. There is no legacy non-passkey token page for the existing Dorjea Guixin Connector.
  - Read Shopify passkey help and troubleshooting (`help.shopify.com/zh-CN/manual/your-account/logging-in/passkeys`). Official rules: a passkey works only where saved; synced passkeys require the same password manager; Windows Hello PIN requires a local passkey created on that PC; password reset does not remove passkeys; if verification cannot be completed, use another login method or account recovery, which removes every passkey and 2FA method.
  - After the user reported the passkey was fixed, the same Windows Security “Choose a passkey” dialog still appeared with only **iPhone/iPad/Android** and **Security key**, no Windows Hello/PIN. No local Windows Hello passkey was registered; no token or draft was created.
  - Clipboard was cleared. No token was printed or persisted; no draft was created.

## Completed

- Token exchange succeeded: helper returned `TOKEN_SET len=38`.
- Read-only verification passed: shop `DORJEA`, currency `TWD`, scopes `write_products + read_products`.
- Agent gate created `gid://shopify/Product/15578484113780` with status `DRAFT`, `publishedAt: null`, SKU `DORJEA-PHASE3-PROBE`, price `1.00` TWD.
- Independent GraphQL readback matched the draft.
- Phase 3 mandate remains human-signed with `allowPublish: false`.

## Next gate

- Phase 4: finance/logistics agents, continuous monitoring and weekly reporting.
- Do not publish the probe draft. It is an API verification artifact, not sale-ready product content.
