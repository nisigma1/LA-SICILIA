# FOX Windows deployment

STATUS: CURRENT — documentation for schema **6** and the `0.7.2-rc.4` development line. The [published rc.4 installer](GITHUB_DELIVERY.md) is older, unsigned QA and lacks post-audit fixes. A trusted production release is still pending; these instructions do not approve that QA installer for live use.

## Install / update an approved artifact

The target Windows x64 laptop needs no Node, npm, Git, Python or build tools. Obtain the approved installer, matching checksum and manifest from the private release or a controlled USB transfer. Compare `Get-FileHash -Algorithm SHA256` with both checksum and manifest; verify the required signature and source/version identity. Internet is needed for download, not normal POS operation.

Create a verified application backup, retain its companion file outside the laptop, close FOX, then install under the same Windows account. Installation is per user, with Desktop and Start Menu shortcuts. After launch check the expected version, 27 positions, existing orders/sales, stock and printer settings. Follow [owner setup](OWNER_SETUP.md); never import test data or clear existing history to make a handover appear clean.

## Data location and persistence

Main sets app name `FOX Kafeteri` before resolving Electron userData. On a normal Windows account data is under `%APPDATA%\FOX Kafeteri`; the database is `fox.sqlite`. QA uses separate guarded temporary profiles. appId remains `com.foxkafeteri.pos`.

Data is separate from binaries. NSIS is configured to retain userData on uninstall; reinstall uses it again. Installing binaries does not replace or reset the database. Existing corrupt, foreign, empty or newer-schema data fails closed; no blank replacement is silently created. A previously initialized missing database is detected by its identity marker.

## Migration, backup and restore are different

Startup validates existing data and automatically applies supported migrations. For a valid existing file with an older applied schema, `openDatabase` supplies `createMigrationBackup` **before required schema changes**. It uses SQLite `VACUUM INTO`, verifies the snapshot and writes its checksum/metadata companion under `userData\backups` as `FOX-before-vN-...sqlite`. Backup failure stops migration. The latest five verified owned automatic migration backups are retained; manual/pre-restore backups are not removed by this retention.

This is **not** a backup at every launch: fresh initialization and already-current schema do not trigger it. It protects the pre-migration committed state, not later daily transactions, hardware failure or an off-device copy. Continue regular owner backups and take one before each upgrade.

Use **Cilësimet → Të dhënat → Krijo backup** for supported live backup. Keep `.sqlite` and `.sqlite.json` together. Restore replaces current state with the selected backup and requires validation/confirmation; normal restore blocks open orders and active print work. See [owner backup/restore](DATA_PROTECTION.md), [technical details](DATA_PROTECTION_TECHNICAL.md) and [disaster recovery](DISASTER_RECOVERY.md).

A support-only manual folder copy requires FOX fully closed and the entire data directory, including any WAL/SHM files. Never copy only the live database. Do not delete, rename, reset or manually edit data to fix installation. Rollback needs an earlier compatible application **and** its compatible database backup; review later transactions before restoring. An older binary may reject a newer schema.

## Security and external acceptance

Trusted signing is **PENDING EXTERNAL CREDENTIAL**. Current QA is UNSIGNED. Do not disable SmartScreen, Defender or Application Control; if Windows blocks the artifact, stop and obtain support/an approved signed artifact. PDF spooler testing does not verify a physical thermal printer.

No auto-update, telemetry, cloud backup, startup task, firewall rule or runtime network listener is installed. Only one operational FOX instance is allowed; a second launch focuses it. Final laptop, physical printer and Windows-reboot acceptance use the [go-live checklist](GO_LIVE_CHECKLIST.md).

Release engineers use [Production release](PRODUCTION_RELEASE.md), not a separate deployment packaging recipe. The optional `scripts/install-fox.ps1` helper requires authenticated GitHub CLI and accepts only approved published **stable** releases; it rejects the current prerelease. Do not use remote-script execution shortcuts or embedded credentials.
