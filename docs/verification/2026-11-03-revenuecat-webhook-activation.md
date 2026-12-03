# RevenueCat webhook activation — 2026-11-03

The user explicitly approved creating separate sandbox/production webhook credentials for Edutu Play app `app6b5b6a2f57`, delivering events to the matching Nest routes at `backend.edutu.org`, and storing credentials in RevenueCat and Dokploy.

## Configured

| Scope | RevenueCat integration | Endpoint | Provider event filter |
| --- | --- | --- | --- |
| Sandbox | Edutu Nest Sandbox (`whintgr30e2674ad9`) | `https://backend.edutu.org/billing/webhooks/revenuecat/sandbox` | Sandbox only; Edutu Play app; all event types |
| Production | Edutu Nest Production (`whintgr4dfa054b0a`) | `https://backend.edutu.org/billing/webhooks/revenuecat/production` | Production only; Edutu Play app; all event types |

HMAC signing is enabled for both. Both have independent random authorization credentials and distinct provider-generated HMAC secrets. Exact signing secrets were staged privately for transfer, not printed, committed, or included in screenshots.

Dokploy received ten new `REVENUECAT_{SANDBOX|PRODUCTION}_*` variables. Both receivers are enabled, each app-ID allowlist contains only `app6b5b6a2f57`, and each store allowlist contains only `PLAY_STORE`. No APP_STORE or TEST_STORE paid lifecycle events are authorized by this configuration. Authenticated TEST diagnostics use the metadata exception described below. Fresh page-load read-back matched all ten intended values and confirmed the corrected Bachs organization pin remained intact. All other backend settings were preserved.

The in-app browser control was unavailable during this turn; work continued in a new authenticated Edutu Chrome tab at the same Dokploy application. No access controls were bypassed.

## Verification

- The exact staged configuration passed local compiled configuration validation.
- Initial local signature checks passed before the dashboard compatibility correction. Current authentication and lifecycle isolation are covered by the 78 regression tests and running-container verification below. Local checks made no network or database writes.
- The settings redeployment completed successfully at commit `111ec77a`, duration 3m 15s. Health returned ready with database up in 2 ms and process uptime 78 seconds at `2026-11-03T05:56:47.778Z`.

### Dashboard TEST compatibility correction

Real signed dashboard TEST deliveries reached both receivers but were rejected with HTTP 400 after credential validation:

- Sandbox TEST `B9069263-D9A1-4325-BBCE-8A743166203A` used the correct Edutu Play app ID but synthetic `APP_STORE` metadata. Response: store does not match this integration.
- Production TEST `F6D3A147-2776-45B9-AE4A-209838706023` used the correct app ID and PLAY_STORE, but RevenueCat generated `environment=SANDBOX` even for the production-only integration. Response: environment does not match this integration.

Implemented a narrow TEST diagnostic exception **after authorization, exact-body HMAC and app-allowlist validation**, before environment/store checks. Every non-TEST lifecycle event still runs the original environment/store checks. The existing processor completes TEST before identity resolution or any billing effects; regression verification now explicitly asserts neither identity resolution nor lifecycle application is called. No purchase events were used to test the production receiver.

The new regressions initially failed in the expected four acceptance cases. After the correction, four focused suites passed **78 tests**, including credential checks for TEST, wrong/missing app rejection, and continued rejection of wrong environment/APP_STORE/TEST_STORE purchase events by a Play-only integration. Production build, focused lint and diff checks passed.

The four-file fix was committed as `fd930f0ee058e792c978edc6c03aa3db2a877ce5` (`Handle authenticated RevenueCat dashboard test events`) and pushed. A manual Dokploy deployment was then initiated and observed running at that exact hash. Final provider retry and durable processing verification follow when observed.

A direct workstation Python POST probe was blocked by Cloudflare with HTTP 403 / code 1010 before reaching Nest. It is not counted as receiver-level authorization verification. Real RevenueCat-signed requests reached the receiver, and internal/local verification is used for receiver rejection checks.

### Final observed result: verified

- Dokploy reported commit `fd930f0ee058e792c978edc6c03aa3db2a877ce5` **done**, duration **3m 17s**.
- Runtime container: `f9e435f7e16d`, task `edutu-backend-ulcfhs.1.1y53wct8zkkq70qucw55ytylm`.
- Health at `2026-11-03T06:13:00.225Z`: ready, database up in 4 ms, uptime 74 seconds.
- Retried RevenueCat's signed dashboard tests after deployment. Both returned **HTTP 202**, `accepted: true`, `duplicate: false`.

| Receiver | Event ID | Durable state | Attempts | Last error |
| --- | --- | --- | ---: | --- |
| Sandbox | `98A681E1-EF7F-4065-A7F0-2DCA8DE3C243` | processed (sandbox) | 1 | null |
| Production | `9EA510A4-6934-496C-A32C-74150440FF93` | processed (live) | 1 | null |

Read-only production queries confirmed two TEST inbox records and **zero `billing_revenuecat_event_effects` rows** for their IDs. The running configuration confirmed both receivers enabled, exact app/store allowlists, and different authorization/HMAC credentials between environments. Four loopback HTTP rejection probes (missing authorization and invalid signature for both receivers) all returned **401**; no valid event was submitted by those probes.

Temporary credential staging was deleted after successful verification, and clipboard and secret-bearing working variables were cleared. Secrets remain in the approved RevenueCat/Dokploy configuration stores.

Proof artifacts:

- `output/billing/revenuecat-production-hmac-enabled.jpg`
- `output/billing/revenuecat-sandbox-test-accepted.jpg`
- `output/billing/revenuecat-production-test-accepted.jpg`
- `output/billing/revenuecat-receivers-processed.jpg`
- `output/billing/revenuecat-webhook-activation.json` (public IDs/statuses only)

## Remaining boundaries

The old `Edutu Supabase Pro Sync` connection is retained pending real store lifecycle testing and final cutover; it was not deleted or changed under this scoped webhook approval. No store purchase, refund, subscriber grant or native release was performed by webhook activation. Apple/Google store validation credentials and the server-only subscriber-read reconciliation credential remain separate prerequisites for full native production readiness.

See `docs/verification/2026-11-03-revenuecat-production-setup.md` for the already prepared catalogue, offering, Android public SDK key, exact mobile product bindings, and nine-plan price parity.
