# GitHub delivery and verification evidence

STATUS: CURRENT — reviewed 2026-10-15. Repository: [nisigma1/fox-pos](https://github.com/nisigma1/fox-pos) (private). This page owns release-specific identities and counts; general procedures are in [Production release](PRODUCTION_RELEASE.md).

## Current development source

Runtime baseline after Lot 4: `d3db518ba4c81949b673cd15a46c71b4e9668746`, version `0.7.2-rc.4` development, schema **6**. Local full suite: **646 tests / 35 files PASS**, plus typecheck/build, actual Electron runtime/checkout restarts, 106 financial checks and Windows spooler/crash recovery verification. This is local evidence, not GitHub CI. Lot 5 changes documentation only. Evidence is retained locally in `outputs/post-audit-remediation/`; it contains no deliverable owner database.

BUG-01–05 are corrected in this development source. No corrected installer, rc.5 or new release was produced by Lots 1–5. The existing installer below must not be presented as containing these fixes. Owner data decisions and external release gates remain separate.

## Published rc.4 artifact — earlier QA snapshot

[Private prerelease v0.7.2-rc.4](https://github.com/nisigma1/fox-pos/releases/tag/v0.7.2-rc.4), published 2026-10-14:

| Identity | Verified value |
|---|---|
| Installer | `FOX-Setup-0.7.2-rc.4-x64.exe` |
| Packaged source / tag target | `b1ee939aced60c4f54274c22a2b9b29eb378432a` |
| Schema / channel | `6` / `QA` |
| SHA-256 | `8ffa453d070b487900e3d82911a7b10058d3663536594dcbe7209e7b5c7cd179` |
| Authenticode | `NotSigned` / `UNSIGNED` |
| Manifest provenance | `tag:null`, `ciRun:null`: locally built before the distribution tag existed |

The unchanged local installer/manifest and GitHub asset digest agree; tag target was rechecked. Do not rewrite this manifest to describe later source commits. Original packaged acceptance recorded 562-test local runs, installed/visual/financial/reservation checks and restart/backup/reinstall evidence; those historical results are not tests of today's source or proof of physical café acceptance.

Seven assets exist: installer, checksum, blockmap, manifest, SBOM, supplemental source ZIP and ZIP checksum. The supplemental source ZIP is a delivery snapshot, not an assertion that its documentation equals the older packaged commit. GitHub's tag source archive identifies the exact packaged source. Its SBOM and hashes describe that artifact, not later development changes.

## External status

- **Windows trusted signing: PENDING EXTERNAL CREDENTIAL.** No signed production artifact is claimed. Keep SmartScreen, Application Control and other Windows security enabled.
- **GitHub Actions: BLOCKED BEFORE EXECUTION.** CI [38552709243](https://github.com/nisigma1/fox-pos/actions/runs/38552709243) and release [38552847362](https://github.com/nisigma1/fox-pos/actions/runs/38552847362) have zero executed steps. GitHub reports failed account payments or a spending limit requiring increase. This is neither CI PASS nor a test failure. The post-audit local branch has no new hosted CI acceptance.
- **Receipt software path: locally tested. Physical thermal-paper output: NOT YET VERIFIED.** PDF/spooler acceptance is not proof of paper, roll size or cutter behavior.
- Intended café laptop, second physical laptop and actual Windows-reboot/hardware acceptance remain external checks; see [go-live](GO_LIVE_CHECKLIST.md).

No owner database, private backup, reservation contact, signing secret or local data-maintenance record is part of these assets. Do not publish new artifacts until their own source, tests, signing and operational acceptance are established.
