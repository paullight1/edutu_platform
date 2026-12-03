# Applications workflow and mobile carousel review

Reviewed 3 November 2026. Scope: the learner web dashboard carousel, `/app/applications`, external Apply links, authenticated application storage, and related notification delivery. Production has not been deployed or modified.

## Implemented

- Every mobile opportunity carousel card now uses `clamp(168px, 48vw, 206px)`. At the reported 430px viewport all six opportunity cards measured 206px; the final View all tile remains 112px. Previously the `62vw` minimum forced about 267px despite the smaller maximum width.
- Initial loading uses three structured skeletons with accessible status text and reduced-motion support. Refresh keeps existing applications and pipeline counts visible.
- Application list reads use a single attempt and a 10-second fetch timeout. Superseded reads are aborted; mutation controls prevent overlapping status/delete writes within the page.
- A network failure no longer implies device offline. The page uses actual browser connectivity, compact application-specific error copy, sign-in recovery, filter clearing, and automatic retry on reconnect.
- External Apply creates a draft through the API. Reopening the same opportunity uses insert-on-conflict-do-nothing and returns the existing owner-scoped application without resetting its status, notes, or submission time. The browser preserves the server response and never fabricates a successful record from an empty response.
- A signed-in return prompt asks whether the learner actually submitted. It also checks older drafts on subsequent visits. Not yet snoozes that application's popup for 24 hours; only timestamps and IDs are stored in a user-scoped snooze entry. A failed confirmation keeps the dialog open with recovery text. Confirmation is recorded only after a successful authenticated PATCH.
- New external application drafts schedule one in-app/push follow-up for 24 hours later through the existing notification queue. Existing quiet hours, master push preferences, delivery budgets, and deduplication apply. The worker checks application ownership and current draft status immediately before delivery, including quiet-hour redelivery; submitted, closed, and deleted applications are suppressed.
- Application notifications use `/applied`, an existing route on both web and mobile, to land in the tracker rather than a nonexistent plural opportunity-detail route.
- Reflection history loads only when its card is expanded, removing the initial N history requests. Closed applications now offer Review reflection after revisiting the page. Unsaved reflection edits survive list refresh, and the textarea matches the API's 2,000-character limit.

No schema changes or client-side privileged database access were added. The conflict behavior follows the [Supabase upsert API](https://supabase.com/docs/reference/javascript/upsert), with an owner-scoped read when the insert is ignored. Zero-or-one results use [maybeSingle](https://supabase.com/docs/reference/javascript/maybesingle).

## Verification performed

- Web `npm run typecheck`: passed.
- Web `npx --no-install vite build`: passed, including PWA generation. This checks the frontend bundle; the separate SEO prebuild/postbuild pipeline was not run. Vite reported the existing ineffective dynamic import of the opportunities service.
- Backend `npm run build`: passed.
- ESLint on the changed web and API TypeScript files: passed.
- Nine focused frontend suites: 36 tests passed, covering state classification, persistence responses, request budgets, application loading/refresh/filter/auth recovery, reflection restoration, return prompts, journey confirmation, and StateView rendering.
- Five navigation/notification/card/frontend suites: 27 tests passed, including the page/prompt suites again.
- Five initial backend suites: 42 tests passed. The final creation/notification rerun passed 32 tests after additional draft-delivery coverage was added. The remaining existing application/history suites had already passed.
- Browser: verified the actual applications error screen and measured every carousel card at 430 × 932. Screenshots are under `output/verification/`.
- Runtime: web and admin returned HTTP 200; API liveness returned HTTP 200; API readiness still returned HTTP 503 with database down. Earlier startup logs identify the configured pooler connection as rejecting the tenant/user.

Tests use isolated API/database mocks for writes and notification transports. A real application was not submitted, no user notification was sent as a test, and real device delivery is not verified.

## Remaining recommendations, by priority

| Priority | Evidence and impact | Concrete next step | Missing verification |
| --- | --- | --- | --- |
| P1 | Local API readiness is 503 and database-backed application reads fail. The configured Supabase pooler rejects the tenant/user. UI fixes cannot repair unavailable storage. | Restore the correct development project URL, service credential, and database connection together. Verify the application-history migration is present. Use Dokploy for any later production rollout. | On a working development database, create a draft, reload, confirm submission, reopen Apply, change an outcome, save/reopen a reflection, and delete it. Repeat with two accounts to verify isolation. |
| P2 | `MeService.queueApplicationConfirmationReminder` logs scheduling failures after the application is already saved. `NotificationsService.processDueQueue` marks delivery exceptions failed; there is no automatic retry in that drain. A transient outage can lose a reminder. | Add a transactional outbox or bounded recovery sweep, plus capped retries and an actionable failed-queue alert. | Fail the queue/database during scheduling and delivery, restart workers, and prove one eventual notification without duplicates. |
| P2 | `MeService.fetchApplicationRows` reads the whole collection with `select('*')`, and the page renders and searches it locally. Large histories increase payload/render work and can exceed the Data API's configured row cap. | Add cursor pagination, server-side search/status filtering, and separate aggregate counts; share the fetched snapshot between the dashboard, tracker, and follow-up observer. | Seed more than the configured row cap and verify complete results, accurate counts, bounded requests, and responsiveness on a mid-range phone. |
| P2 | `MeService.updateApplication` scopes by owner but does not compare an expected version. The page now serializes its own writes, but two browsers can still overwrite one another's newer status. | Add an expected version or updated-at precondition and return HTTP 409 on conflict, with a client refresh/review flow. | Submit conflicting updates from two sessions and prove the newer status is not silently overwritten. |
| P2 | Optional reflection-history failures currently keep the application list usable but do not explain that saved reflection text could not be loaded. | Give the expanded reflection panel its own loading/error/retry state, independent of the application list. | Fail only the history endpoint and verify recovery without blanking applications or overwriting a local note. |
| P3 | My Plan records self-reported submission analytics, but the tracker and new return prompt do not yet share that event contract. Push transport configuration also needs actual device validation. | Unify application-opened, draft-saved, submission-confirmed, save-failed, prompt-snoozed, and reminder-delivered events without logging application notes. Validate web push and native deep links on test devices. | Trace the same application through all entry points; verify consent, quiet hours, denied push permissions, and delivery/open metrics. |

## Verdict

Approve with follow-up for the local UI and application-flow changes. Database-backed end-to-end acceptance and real push delivery remain blocked or unverified as listed above; this is not a production release sign-off.
