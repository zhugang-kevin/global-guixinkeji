# DORJEA finance weekly — implemented 2026-12-02

## Implementation

- Pure aggregation: `agents/lib/finance-weekly.js`
- Real Shopify query CLI: `tools/dorjea-finance-weekly.js`
- Tests: `server/test-finance-weekly.js`

The report is built only from Shopify `shopMoney` order fields. It never mixes currencies and never invents COGS, expenses, gross margin or net profit.

## Metrics

Per currency:

- order count
- gross sales
- product sales (subtotal)
- discounts
- shipping
- tax
- refunds
- net sales = gross sales - refunds
- gross AOV and net AOV
- fulfilled / partially fulfilled / unfulfilled counts
- financial and fulfillment status distributions

## Real run

- Period: `2026-11-24T16:03:59.049Z` → `2026-12-01T16:03:59.049Z`
- Local report date: `2026-12-02`
- Shop: `n6x12s-7p.myshopify.com`
- Shop currency: `TWD`
- Data status: `NO_ORDERS`
- Orders scanned: `0`
- Revenue/profit claimed: none
- COGS/expenses/gross margin/net profit: `NOT_AVAILABLE`

Reports:

- `docs/_evidence/finance-weekly-2026-12-02.json`
- `docs/_evidence/finance-weekly-2026-12-02.md`

## Verification

- Finance weekly tests: 6/0
- Agent tests: draft 12/0, monitor 3/0, drafts 4/0, contracts 24/0
- Full `npm test`: EXIT 0 (`server/agent-full-test16.log`)
- Deployment package rebuilt: 159 files, 0 errors

## SHA-256

- `agents/lib/finance-weekly.js` — `7861fa7e3ed26e42971358e97165916607eabe1255db0a8f0c82254400acbdd1`
- `tools/dorjea-finance-weekly.js` — `a822269fe366973905eb77fc819440a693b0c3afc6424cb99ed3682490dd872d`
- `server/test-finance-weekly.js` — `aa65c3906fcfee1031faacfcbdfb930b9f60c07d6016d06159a80a24652e31f6`
- `docs/_evidence/finance-weekly-2026-12-02.json` — `d0edb66235339ab0a55403f463e6ed1746db6a91f4f0141bfcb7103140d68f51`
- `docs/_evidence/finance-weekly-2026-12-02.md` — `5821371e85447fc895e6cd7ecbd6b02348f1df6581c6b7d1cba1d7532136adbe`
- `server/agent-full-test16.log` — `86a71564c5663bc9c12e742c5cfa07cfc736ea26894ef646fcd401011ed7481f`
