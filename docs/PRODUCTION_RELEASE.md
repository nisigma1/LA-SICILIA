# FOX production release procedure

STATUS: CURRENT — `0.7.2-rc.4` development, schema **6**. This is the procedure for a future explicitly approved release, not an instruction to publish now. [Delivery evidence](GITHUB_DELIVERY.md) separates corrected local source from the older published unsigned QA artifact.

## Gates before packaging

1. Review clean, committed source and the intended version in `package.json` / `package-lock.json`. Do not move a published tag or replace its assets.
2. Install locked dependencies with `npm ci`. Run the complete suite and current checks:

```powershell
npm test
npm run typecheck
npm run build
npm run verify:runtime
npm run verify:checkout
npm run verify:protection
npm run verify:finance
npm run verify:reservations
```

Receipt-specific checks and their owned disposable printer requirement are in [Receipt printing](RECEIPT_PRINTING.md). QA profiles must be separate from owner data. Existing installed-upgrade and crash verifiers must be run for the actual candidate; old artifacts' evidence is not transferable.

The [acceptance-verifier correction](AUDIT_VERIFICATION_REMEDIATION.md) documents the catalog oracle, bounded runtime diagnostics and process cleanup. A timed-out verification is a failure, even when a later run passes; preserve both results.

3. Review dependency findings, native recovery-patch provenance, source/private-data exclusion and release contents using existing checks. A previous audit is not a fresh security clearance. Record findings; do not apply an unreviewed forced dependency update. The scoped [SECURITY-01 decision](DEPENDENCY_SECURITY_REVIEW.md) records the unchanged tooling chain and its required future requalification.
4. Complete the [go-live gates](GO_LIVE_CHECKLIST.md). Local PASS is not hosted CI PASS. Current GitHub CI jobs did not start because account payments failed or the spending limit requires increase; retain that status until new execution evidence exists.

## Trusted signing and packaging

**Windows trusted signing: PENDING EXTERNAL CREDENTIAL.** RC/production packaging requires legitimate signing credentials, timestamp configuration, exact signer identity and an immutable `v<package version>` tag. Keep Windows security enabled. Do not use a self-signed certificate as a production substitute.

`scripts/signing-config.mjs` supports the existing certificate and Azure providers. Certificate secrets use `CSC_LINK`/`WIN_CSC_LINK` and password counterparts, or a legitimately installed certificate thumbprint. Azure uses the configured account/profile/endpoint and provider-native identity. Configure provider, expected signer and timestamp through the supported environment/secret store; never commit or print secret values.

Only after authorization and all gates:

```powershell
npm run release:scan
npm run package:win
./scripts/verify-release.ps1
```

`package:win` requires clean committed source and legitimate signing; official packaging also requires the matching exact tag. It builds the release bundle, packages x64 NSIS, independently verifies signatures and generates the SBOM. Release verification produces/checks the final installer checksum and manifest. Signatures must be independently valid and timestamped, including own executables, uninstaller and packaged native binaries. Final hashes are calculated **after** signing.

An explicitly authorized QA-only package uses `npm run package:win -- --qa` and stays channel QA / UNSIGNED. It cannot become a trusted release by renaming files or editing metadata. This documentation lot performs no packaging.

## Artifact identity and acceptance

Manifest v2 records version, schema 6, appId `com.foxkafeteri.pos`, platform/x64, source commit, actual tag/CI provenance, channel, signing status, installer SHA-256 and SBOM hash. Installer name: `FOX-Setup-<version>-x64.exe`. Keep stable product/userData name `FOX Kafeteri` and retain business data outside binaries.

Verify actual clean install and A-to-B upgrade, open-order/data preservation, uninstall/reinstall, offline operation, single instance, CASH/stock/receipt invariants, backup/restore and process restart. Installed verification takes explicit old/new installer paths; do not substitute a source-run test. Physical laptop/reboot and real thermal paper remain separate evidence.

Review the private release draft, actual asset list, downloaded hashes, signatures and operational evidence before any publication. Assets may include installer/checksum, manifest, SBOM, signature evidence and clearly identified supplemental source. No owner DB, WAL, logs, backups, keys, environment files or QA data may be shipped. No automatic publication is authorized here.

Deployment and rollback: [Deployment](DEPLOYMENT.md). Owner handover: [Go-live checklist](GO_LIVE_CHECKLIST.md).
