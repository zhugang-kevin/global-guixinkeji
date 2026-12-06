# DORJÉA Theme Versioning

**Status:** Frozen for OS 2.0

## Version lines

| Version | Meaning | Location | Status |
|---|---|---|---|
| `1.x` | Live production theme | `dorjea-theme` | Published; frozen during OS2 build |
| `2.x` | OS 2.0 block architecture | `dorjea-theme-os2` | In development; unpublished until acceptance |
| `3.x` | Future platform line | not created | Reserved |

## Rules

1. Version lives in `config/settings_schema.json` → `theme_info.theme_version`.
2. OS 2.0 starts at `2.0.0`.
3. A version bump requires a successful validator and package build. The minimal validator (naming greps, schema presence, ZIP/manifest hash) must exist in ticket 000, not ticket 005.
4. No version bump without a change log entry in the theme package manifest.
5. Do not reuse a version number after a failed build.

## Build artefacts

- Live line: `dorjea-editorial-<version>.zip`.
- OS 2.0 line: `dorjea-os2-<version>.zip`.
- Manifest includes file count, SHA-256 and fingerprint.
- A build is not releasable if the manifest and ZIP hashes differ.

## Rollback

- Live `1.5.0` remains published and untouched during OS2 development.
- OS2 is uploaded as an unpublished theme.
- Before cutover, keep one prior OS2 version as rollback.
- Cutover requires:
  - all Phase 1 acceptance checks pass;
  - a verified OS2 preview on desktop and mobile;
  - a named rollback theme;
  - a one-click rollback rehearsal.
- If cutover fails, republish the previous live theme; do not patch live under pressure.

## Branch and directory policy

- A directory is not a history. Before OS2 build starts, either initialize a scoped git repository for `dorjea-theme-os2` or take a Shopify CLI theme pull snapshot. Do not commit secrets, `.env`, node_modules, ZIPs or store credentials.
- Check the store's theme limit before holding live 1.5.0, OS2 build and a prior OS2 rollback. If the limit is 4, keep exactly: live 1.5.0, OS2 current, OS2 previous, one spare.
- `dorjea-theme` is the live line.
- `dorjea-theme-os2` is the OS2 line.
- Do not edit the live line to test OS2 ideas.
- Do not publish an OS2 build from `dorjea-theme` by renaming it.

## Content and data versioning

- Theme version and metafield data version are separate.
- A theme version does not migrate product evidence; product data is migrated by its own checklist.
- If a metafield key changes, create the new key, dual-read during migration, then remove the old key.
