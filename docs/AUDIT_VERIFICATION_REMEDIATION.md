# Acceptance verifier correction — 16 October 2026

Scope: the product-catalog oracle failure and the runtime verifier's unbounded waits found in the 16 October audit. No owner-data repair, financial formula, inventory policy, reservation change, dependency or schema change is included.

## Product acceptance

The product-day fixture compared `{id,name,categoryId}` with seed entries that also contain `active`. The comparison failed even with a correctly initialized catalog and prevented the rest of the acceptance scenario from running.

Both sides now include `active`. Independent checks also require exactly 20 active products, only `KAFE-2` inactive, and the owner-approved coffee names. No assertion was removed. Both `verify:product-day` and `verify:production-db` must pass. The day scenario still exercises 120 sales, duplicate checkout rejection, five database reopens, exact inventory/cash reconciliation, backup/restore and a continued sale after restore.

## Runtime verifier failure safety

The initial audit run did not complete within the external five-minute limit; a repeat of unchanged source passed. Its last saved images were the empty-order views. This establishes an intermittent verification failure, not a proven freeze in normal POS use. The precise original graphics/event-loop cause was not established.

Developer-only runtime/order checks now record STARTED/PASSED/FAILED/TIMED_OUT steps in the marked QA directory. Renderer evaluations, frame waits and captures have a ten-second per-operation deadline. A late native completion cannot convert a failed step into a pass. Existing waits, screenshots, geometry assertions and restart comparisons are retained.

The runtime launcher uses an asynchronous child process with the existing 120-second budget per phase. A timeout returns failure and kills only that launched Windows process tree, including renderer/GPU descendants. It records both phase results in `runtime-process-result.json` and does not run restart acceptance after a failed first phase. It never retries a failure automatically. Exact stage diagnostics allow the next recurrence to be investigated without leaving the verifier waiting indefinitely.

Regression cases cover a never-settling paint, late completion, ordinary success/error, unsafe diagnostic directory rejection, real executable failure, nonzero exit and Windows process-tree cleanup. A production-bundle check proves the new verifier instrumentation/timeout marker is excluded when `FOX_RELEASE=true`.

## Evidence and remaining limits

Fresh verification logs are retained locally in `outputs/audit-remediation-2026-10-16/`; the audit's original failure logs remain unchanged in `outputs/full-audit-2026-10-16/`. New bounded failure behavior is tested independently from real Electron acceptance. Successful repeat runs do not prove the original intermittent graphics cause can never recur.

Local acceptance: 654 tests in 37 files PASS (eight new regressions); build/typecheck PASS; product-day and production-db PASS; three consecutive runtime/restart checks PASS. The third runtime log includes a receipt-jobs IPC rejection after the successful restart result during teardown; it was retained, not removed from the evidence. No incorrect financial/stock state was observed or inferred from that teardown message. Exact process phase results and step traces remain in each QA profile.

All operational mutations in acceptance use newly created marked QA profiles. The owner's running app and database are not changed by this work. Schema remains 6 and dependency versions are unchanged. Kapuçino cost/stock configuration, old reservations, report cost presentation, optional policy/features, CI, signing, current installer publication and physical hardware acceptance remain separate items in the audit. This change does not certify a signed production release or resolve those gates.
