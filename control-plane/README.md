# FOX control plane — U5-B isolated QA

Separate TypeScript/Node/PostgreSQL service. No Electron dependency, operational SQLite migration, device enrollment, license issuance, subscription, cloud deployment or real-document collection. This is not a production service.

## Verification

Requires the parent repository's existing TypeScript/Vitest tools, Node >=22.12 and portable PostgreSQL on Windows. Obtain a supported distribution from [PostgreSQL's vendor links](https://www.postgresql.org/download/windows/). This run used EDB PostgreSQL 17.11 portable binaries (without installer/service), under ignored `../work/u5b-postgres/pgsql/bin`. Alternatively set `FOX_CP_PG_BIN` to an existing trusted portable binary directory. Do not point tests at an existing database.

From this directory:

```text
npm ci --ignore-scripts
npm run typecheck
npm test
```

Tests create a fresh loopback-only SCRAM-authenticated PostgreSQL cluster in `fox-qa-u5b-pg-*` temporary storage with restricted Windows ACLs and random credentials. They provision separate migration owner/API roles and synthetic reviewers out of band, apply the migration explicitly, exercise HTTP/JWKS and real transactions, then stop the cluster. Test private keys exist in memory only. Temporary clusters retain synthetic data for diagnosis; no customer data is used. No Windows service or cloud resource is installed.

`npm run build` emits `dist/`; `npm start` refuses unspecified profiles, non-loopback/non-QA database names and missing/unapproved schema. Runtime needs FOX_CP_PROFILE=ISOLATED_QA, FOX_CP_DATABASE_URL, FOX_CP_ISSUER, FOX_CP_AUDIENCE, FOX_CP_CLIENT_ID and optional FOX_CP_PORT. Supply local QA secrets privately; no default password or reviewer bootstrap exists. HTTP binds only to 127.0.0.1. Production deployment is deliberately unavailable; a future host requires explicit authorization and security review.

## Identity contract

Auth0 candidate must use a dedicated FOX API audience, approved native public client IDs, RS256 and RFC9068 `at+jwt` access tokens. Default Auth0 JWT dialect, ID tokens and M2M tokens are rejected. Issuer/JWKS are fixed configuration, not request parameters. Human identity is issuer+subject; matching emails never link accounts.

Sensitive mutations additionally require fresh issuer-controlled `https://fox.example/authentication` containing `{methods:['mfa'],authenticated_at:<UTC seconds>}`. This namespace is the explicit FOX contract, not an existing automatic Auth0 feature. A future reviewed Auth0 Action must derive it from real authentication data, not editable user metadata. Current local issuer proves verifier behavior only; live Auth0, MFA/plan availability, provider region/privacy terms and PKCE remain unverified externally.

## Routes

All `/v1` routes require Bearer API access token. Exact DTOs reject extra actor/role/ownership fields. Mutation DTOs carry requestId UUID; existing-row changes require expectedRevision.

| Route | Purpose / authority |
|---|---|
| GET /v1/me; GET /v1/me/tenants | Stable account and own active memberships |
| POST /v1/claims | Synthetic `QA …` businessName + unique `qa-evidence:<UUID>`; remains pending |
| GET /v1/claims/:id | Applicant or independently authorized reviewer |
| POST /v1/claims/:id/review | Current platform claim.review grant, fresh step-up, no self-review; APPROVE/REJECT + qa-review reference |
| GET/POST /v1/tenants/:t/locations | Current locations.read/write capability |
| GET/PATCH /v1/tenants/:t/locations/:id | Same tenant/capability; identity immutable |
| GET/POST /v1/tenants/:t/memberships | Read grant; only ultimate OWNER delegates limited ADMIN |
| POST /v1/tenants/:t/memberships/:id/revoke | Ultimate OWNER; cannot revoke/change itself |
| GET /v1/tenants/:t/audit | Ultimate OWNER audit.read |

No DELETE, ownership-transfer, reviewer-provisioning, takeover, device, license or subscription route. Delegated capabilities are locations.read, locations.write and memberships.read; write requires read. No cloud role maps automatically to local POS staff roles.

## Database/transaction boundaries

Explicit migration: `migrations/001-control-plane.sql`, cloud schema version 1. API never migrates automatically. The separate owner credential applies DDL; API is neither owner, superuser, inherited schema-owner member nor BYPASSRLS. RLS is enabled/forced on locations, with fresh server membership checks on all tenant APIs. Other domain tables use explicit server scoping: do not claim universal RLS coverage. Session actor/tenant values are transaction-local and not accepted from HTTP.

Row locks require UPDATE privilege on a column. Accounts/tenants IDs and platform-grant account IDs have narrowly granted lock permissions but immutable-identity triggers prevent using them to change authority. Actual state/grant/reviewer provisioning remains unavailable to the API role. Migration owner/DB administrators remain privileged and outside application-level tamper resistance.

Sensitive mutation, audit events and idempotency outcome share one PostgreSQL transaction. Same actor/request ID + same canonical operation/body returns one committed outcome after fresh authorization; changed payload conflicts. QA records are retained for the disposable database lifetime, not expired while retries remain possible. Production retention/archival requires explicit policy. No claim of globally exactly-once HTTP delivery.

Critical-recovery assessment checks two distinct current authorized reviewers and expiry/revisions. It is read-only, exposes no HTTP route and cannot transfer ownership. It must not be used as a transferable approval token; any future recovery action must recheck atomically.
