# FOX Kafeteri

Offline Windows x64 POS: tables, persistent orders, telephone reservations, CASH checkout, stock, owner finance, non-fiscal receipts and backup/restore.

**Current source: 0.7.2-rc.4 development, schema 6.** Post-audit BUG-01–05 corrections are locally verified. The older published rc.4 QA installer does **not** contain those corrections. It is unsigned; this is not a production-release approval. Exact artifact/source identity and dated verification are in [GitHub delivery](docs/GITHUB_DELIVERY.md).

## Development

Use Windows x64, Node.js 22.12+ (pinned toolchain in `.nvmrc`) and the committed npm lockfile. Dependency installation needs internet; normal POS work is offline.

```powershell
npm ci
npm run dev
```

Build and launch source:

```powershell
npm run build
npm start
```

Checks:

```powershell
npm test
npm run typecheck
npm run build
npm run verify:runtime
npm run verify:checkout
```

Tests use Electron's Node runtime for the native SQLite ABI. Verification uses marked temporary profiles, never owner data. Development launch uses the normal data profile: do not run experiments there. See [deployment](docs/DEPLOYMENT.md) before using a café device.

## Current documentation

- [Release procedure and external gates](docs/PRODUCTION_RELEASE.md)
- [Delivery evidence and published artifact](docs/GITHUB_DELIVERY.md)
- [Windows deployment](docs/DEPLOYMENT.md)
- [Owner setup and daily finance](docs/OWNER_SETUP.md)
- [Short waiter guide](docs/OPERATOR_QUICK_GUIDE.md) and [reservations](docs/RESERVATIONS.md)
- [Backup/restore](docs/DATA_PROTECTION.md) and [disaster recovery](docs/DISASTER_RECOVERY.md)
- [Go-live checklist](docs/GO_LIVE_CHECKLIST.md)
- [Receipt engineering](docs/RECEIPT_PRINTING.md) and [technical table identity](docs/CANONICAL_SERVICE_POSITIONS.md)

[Earlier phase notes](docs/PHASE_HISTORY.md) and [earlier accounting review](docs/ACCOUNTING_REVIEW.md) are historical evidence, not current deployment instructions. No business database or owner backups belong in source control or release assets.
