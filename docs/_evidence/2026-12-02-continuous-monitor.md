# Continuous monitoring — implemented 2026-12-02

## Implementation

- Pure evaluator and state writer: `agents/lib/continuous-monitor.js`
- CLI: `tools/dorjea-continuous-monitor.js`
- Tests: `server/test-continuous-monitor.js`

## Policy

- Audit report max age: 26 hours
- Finance weekly report max age: 192 hours
- Location evidence max age: 720 hours
- Fail closed on missing/stale audit or finance reports
- Fail closed on invalid evidence ledger
- Location evidence missing/stale is a warning
- Audit fail checks become high findings; audit warnings become medium findings
- `NO_ORDERS`, missing COGS and missing expenses are recorded as known limitations, not fabricated results

## State outputs

- `docs/_agent_reports/dorjea-monitor-state.json`
- `docs/_agent_reports/dorjea-monitor-history.jsonl`
- `agents/data/continuous-monitor-ledger.jsonl`

The monitor only reads and records. It does not fix, publish, change prices or change scopes.

## Real run

- Status: `warn`
- Summary: 4 pass / 1 warn / 0 fail / 2 info / 5 findings
- Findings are the 5 current audit warnings:
  - local taxonomy/product mapping not all written to Shopify
  - llms/ai discovery files are local drafts
  - rankings are not guaranteed
  - payment gateway/KYC not live
  - Shopify Basic checkout customization is limited
- Known limitations:
  - no orders in the period
  - COGS unavailable
  - operating expenses unavailable
- Audit after adapter check fix: 61 pass / 5 warn / 0 fail
- Ledger: valid hash chain

## Verification

- Continuous monitor tests: 7/0
- Full `npm test`: EXIT 0 (`server/agent-full-test18.log`)
- Deployment package rebuilt: 159 files, 0 errors

## SHA-256

- `agents/lib/continuous-monitor.js` — `b66855115680fcc7a5ea813be64fbfbd5cc04954191d199da4c2a2d144b8a1d3`
- `tools/dorjea-continuous-monitor.js` — `b2e0e4b18f4faa6de93dd8c2349ce8d7f3052b642542b070292aaa8d08fa2b00`
- `server/test-continuous-monitor.js` — `9f5f64756008a4a263169787f799a3e21e0268afb5a1de03786791145eeec9e8`
- `docs/_agent_reports/dorjea-monitor-state.json` — `f38313a4186849e228ac2a73af3bc135a152927c606906716f0594489d578e44`
- `docs/_agent_reports/dorjea-monitor-history.jsonl` — `43169900e6464d0d45ff209bf4195d956bf121462bb86ee25e2d7df4c166a068`
- `agents/data/continuous-monitor-ledger.jsonl` — `d26e508a9a8a0e603d148ead998941384ea112eee7377eab06e924b4a575316f`
- `server/agent-full-test18.log` — `03cd9514c454087986790e0c121b0294889c002c2eb033697ba0813c88a46d98`
