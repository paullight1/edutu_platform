# Applications end-to-end implementation plan

**Goal:** Connect local development to Edutu's existing self-hosted server and complete recording, confirmation, reminder, and recovery flows, using disposable test records for acceptance.

**Architecture:** Use Edutu's existing self-hosted server for the development connection. Do not start Docker or provision a local Supabase stack. API-owned migrations provide durable reminder scheduling and versioned application updates; browser state uses those contracts for pagination, confirmation, and recovery.

**Spec:** `docs/verification/2026-11-03-applications-review.md` and the user's request to implement all remaining improvements.

**Constraints:** Keep Clerk authentication and server-side ownership checks. Never use production learner data as fixtures. Keep credentials in ignored local environment files. Preserve the historical migration trees and unrelated mobile edits.

## Execution

- [x] Use existing backend.edutu.org and supabase.edutu.org; verify server readiness and both local development proxies. Direct PostgreSQL access from the Mac is unnecessary.
- [x] Use a durable database outbox or recovery scheduler for application reminders; exercise retry, dedupe, stale-state suppression, and worker recovery against real PostgreSQL.
- [x] Add a paginated application endpoint with search/status filtering and aggregate counts, preserving the existing list contract for other consumers. Add optimistic concurrency to status changes and explicit client conflict recovery. Implemented; migration applied and existing backend deployed.
- [x] Add independent reflection loading/error/retry UI, confirmation snoozing, and shared application lifecycle analytics. Implemented; migration applied and existing backend deployed.
- [x] Run focused regression tests, typechecks, lint, builds, database-backed HTTP tests and 14 authenticated checks on the existing live server. Covered draft/reload, explicit confirmation, idempotent Apply, stale conflicts, outcome/reflection, inbox delivery/read/deep link, resolved-reminder suppression, deletion and second-account isolation. Disposable accounts/data were removed.
- [x] Complete visible popup/review/snooze, list, search/filter recovery and 430px card-width checks in the existing signed-in production session. Preserve existing application status and data. The extra disposable Clerk account and temporary credentials were removed at the user’s request.
- [ ] Physical-device push permission/quiet-hour acceptance remains a separately documented device check.
- [x] Record exact results, existing-server development connection and browser/device limits in the verification report.

## Review focus

Ruling: The user explicitly directed this task to use their own server and stop triggering Docker. Local provisioning was stopped, its startup script removed, and no further Docker operations are authorized for this task.

- A stopped or misconfigured database must produce a recoverable error rather than fake success.
- Repeated Apply and concurrent status updates must preserve the latest confirmed state.
- Queue outages/restarts must not lose or duplicate reminders; resolved applications must not be nudged.
- Pagination/filtering must cover more than the Data API's row cap without leaking another user's rows.
- Reflection errors and sign-out/account changes must preserve ownership and avoid silent loss.
