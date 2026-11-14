# Dependency security decision — SECURITY-01

STATUS: CURRENT REVIEW, 2026-10-15. Applies to the unchanged `0.7.2-rc.4` development dependency lock (schema 6), starting at `c934036ee043b33fe55f1c1f8d5a905845a05177`. This is a scoped advisory assessment, not a permanent security clearance or approval to release.

## Decision

**C — BUILD/DEV ONLY.** Retain the locked dependencies and add no overrides. Full npm audit reports eight moderate package findings in one tooling chain; production-dependency audit reports zero. Neither audit reports a high or critical finding. Absence from production audit alone is not the basis for this decision: dependency resolution, callers, the existing ASAR and the current release bundle were inspected independently.

The moderate build-tool risk remains explicitly accepted for this lot under its no-change acceptance criteria. It has not been patched or suppressed. Reassess before the next release, on an upstream fix, or if dependency resolution, packaging, proxy logging or application imports change.

## Resolved graph and classification

| Package | Installed version | Relationship and resolved parent | Context | In inspected app / normal POS path |
| --- | --- | --- | --- | --- |
| electron-builder | 26.15.3 | Direct dev dependency | Packaging entry point | No / no |
| app-builder-lib | 26.15.3 | Transitive: electron-builder; also dmg-builder and squirrel tooling | Packaging | No / no |
| dmg-builder | 26.15.3 | Transitive: electron-builder and app-builder-lib | macOS packaging tooling | No / no |
| electron-builder-squirrel-windows | 26.15.3 | Transitive: app-builder-lib | Squirrel tooling; FOX uses NSIS | No / no |
| @electron/get | 3.1.0 | Transitive: app-builder-lib, nested installation | Build artifact retrieval | No / no |
| global-agent | 3.0.0 | Transitive: nested @electron/get 3.1.0 | Retrieval proxy support | No / no |
| roarr | 2.15.4 | Transitive: global-agent | Proxy logging | No / no |
| sprintf-js | 1.1.3 | Transitive: roarr | Log formatting | No / no |

Main path: `electron-builder → app-builder-lib → @electron/get@3.1.0 → global-agent@3.0.0 → roarr@2.15.4 → sprintf-js@1.1.3`. The dmg/Squirrel branches refer back to app-builder-lib. These are propagated advisory findings, not eight demonstrated independent exploits. Electron 44.5.1 separately resolves **@electron/get 5.1.0**; do not attribute the vulnerable nested 3.1.0 dependency to that instance.

## Advisory and actual input boundary

[GHSA-hp3w-g68c-fv3c / CVE-2026-97058](https://github.com/advisories/GHSA-hp3w-g68c-fv3c) covers sprintf-js through 1.1.3. The reviewed advisory lists no patched version. A format precision outside JavaScript's accepted numeric-format range can throw RangeError; an uncaught exception can disrupt its caller. A bounded local reproduction confirmed caught RangeError for `%.101f`, `%.101e`, `%.101g` and `%.0g`, while `%.2f` returned `1.00`. This confirms the dependency defect, not a POS exploit.

The installed roarr logger calls sprintf with its message/format argument. Its general multi-argument API can therefore reach the defect if that format is attacker controlled. app-builder-lib uses the nested retrieval module; that module enables global-agent proxy bootstrap through `ELECTRON_GET_USE_PROXY`. Inspected global-agent call sites use literal log messages with destination/proxy/error values in structured context. Those values are not the numeric precision format. A developer using this logger with a dynamic format would require a new assessment; build tooling is not categorically harmless.

FOX application imports and release bundle contributions contain none of these eight packages. Reservation/product names, notes, monetary values and receipt contents have no application route into this tooling logger. No installed offline POS path to the advisory was found. The residual exposure belongs to the build environment and would require control of a formatting call/input there, rather than normal café input.

## Packaging and bundle evidence

The existing published unsigned QA ASAR from source `b1ee939aced60c4f54274c22a2b9b29eb378432a` was inspected without rebuilding or modifying it. Its module contents and main/preload imports exclude all eight packages. No private/QA database, environment file, key, test/script directory or source map was found in that archive. Its unpacked native addon hash matches its own release manifest.

That artifact predates remediation and is not evidence that corrected source has been released. Separately, an in-memory esbuild inspection using the current release build options found zero affected module contributions/imports and zero verifier-module contributions or release-policy failure markers. Its 36 contributing main/preload modules use only Electron, better-sqlite3 and Node built-ins externally. Existing production database-isolation and hidden-window guards retain `FOX_VERIFY_DIR` strings; those guards are not executable QA verifier modules. The initial broad inspection rejected that string indiscriminately; the inspection was corrected after source review. No application code, test assertion or release policy was weakened.

## Fix options and why none was applied

- **sprintf-js patch:** installed/latest registry version is 1.1.3 and the advisory lists no fixed release. No proven safe patch-level update is available.
- **npm audit recommendation:** it proposes electron-builder 26.5.0 while the project pins 26.15.3. This is a downgrade, not a verified forward security update. It would change release tooling and require qualification. It was not applied.
- **global-agent 4.1.3 override:** removes the roarr dependency in its current registry graph, but crosses the installed consumer's major-version constraint. API/proxy/download/native packaging compatibility has not been qualified. No override was added.
- **@electron/get 5.1.0 override inside app-builder-lib:** the newer graph avoids global-agent, but crosses app-builder-lib's `^3.0.0` constraint. Its separate use by Electron does not prove compatibility with builder's caller. No override was added.
- **roarr 7.21.7 override:** its dependency graph differs, but crosses global-agent's `^2.15.4` constraint and multiple majors. It is not a proven compatible drop-in fix.
- **Broader Electron/builder modernization:** not justified by a moderate build-only finding with no proven POS path. Installed electron-builder is already the latest registry version at review time.

Future preferred path: use a reviewed upstream fixed sprintf release or a compatible builder release that removes/updates this chain. Verify actual resolved versions and advisory coverage. Any build-chain change requires clean `npm ci`, native patch verification, three consecutive complete test passes, current runtime/checkout/backup/finance/security checks, and a fresh x64 Windows NSIS QA package with offline startup, native database loading, artifact inspection and installation acceptance. Do not reuse this lot's unchanged-toolchain evidence for such an upgrade.

## Native and release safety

Clean npm ci reproduced the existing tracked SQLite correction automatically through the postinstall/rebuild workflow. No manual node_modules patch was used. Electron 44.5.1 / Node 24.21.0 loaded better-sqlite3 13.0.3 on Windows x64 with SQLite 3.53.4. Corrected amalgamation SHA-256 remained `3d451067f1dcf7a666f10be9b8b91760cb842e4bb866d43debd738d3b3956539`; the real Windows shared-memory recovery verifier passed. Recompilation changed native binary bytes; source/behavior and each artifact's own provenance, not bit-identical rebuilding, establish preservation.

No dependency, override, runtime logic, schema or owner-history change is part of this decision. No new installer is required for the unchanged dependency graph. Baseline, raw audits, dependency/ASAR and current main/preload/renderer bundle inspection, native evidence and regression outputs are retained locally under `outputs/post-audit-remediation/security-01/`; the detailed review is `outputs/post-audit-remediation/security-01-dependency-review.md`.

Local regression after clean install: 646 tests in 35 files passed; build/typecheck, runtime/restart, checkout/restart, protection/backup/restore and 106 finance UI checks passed. Existing artifact native loading and in-memory integrity checks also passed. One initial full-suite invocation stalled without a completion result and was terminated; its log was retained, then an unchanged verbose full run passed in 91.36 seconds. The stall's cause was not established; this is not evidence of three consecutive stable runs or a newly qualified toolchain. No dependencies were promoted, no tests were edited and no deadline was relaxed.

The existing [release procedure](PRODUCTION_RELEASE.md) and [delivery evidence](GITHUB_DELIVERY.md) remain authoritative for future release gates. This review does not resolve GitHub billing/CI execution, legitimate Windows signing credentials, physical thermal-paper testing, owner DATA decisions or optional product scope. No rc.5, publication or final production certification is implied.
