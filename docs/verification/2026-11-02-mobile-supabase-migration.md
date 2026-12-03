# Edutu mobile production migration verification — 2026-11-02

## Verified production target

- Dokploy management console: https://console.edutu.org.
- Edutu BACKEND service: `p9EKpzRwm7hF0tFL841p9`, application `edutu-backend-ulcfhs`.
- Source: `paullight1/edutu_platform`, `main`, Docker context `backend/services/services/api`.
- API: https://backend.edutu.org.
- Production Supabase: https://supabase.edutu.org; private database host `supabase-db`, database `postgres`.
- Production Clerk: `clerk.edutu.org`.

The earlier Top100 Supabase dashboard was a different instance. Its public key is rejected by Edutu Supabase. SQL applied manually in Top100 does not establish an Edutu production migration. Do not replay it blindly. Both mobile environment files now contain the existing Edutu public Supabase URL/anon-key pair and production Clerk publishable key. No service-role or Clerk secret was copied to mobile. The test Clerk key in `.env.local` previously overrode the production key and caused authenticated API requests to fail.

## Deployed backend

Commit `a37c30a906b9424890373034eef5f20b364e504a` contains only six backend auth/wallet implementation and test files. Dokploy reports this deployment done. The deployed health endpoint returned `ready`, database `up`, database response time 4 ms, uptime 58 seconds at 16:32 UTC. This database check is not an app loading benchmark.

- `GET /billing/wallet`: account balance, streak and last 50 scoped ledger entries.
- `POST /billing/wallet/daily-claim`: locks the profile and atomically updates balance, timestamp, streak and ledger; repeated claims within 24 hours earn zero.
- `POST /billing/wallet/engagement-claim`: profile completeness or recent completed-goal evidence, with serialized deduplication. Referral/application/review reasons are rejected until verified domain-event paths exist.
- Clerk guard retains token verification and uses the existing safe profile-lookup fallback when SQL lookup fails.

Push-triggered builds also ran for repository-linked admin/frontend services. Two duplicate pending manual backend jobs were canceled; the automatic backend job completed. No deployment/environment setting was changed.

## Mobile implementation and live verification

The mobile changes are in the local working tree and running in the Expo development client on iPhone 17 Pro. They are not an App Store/Play Store release.

- Wallet/reward helpers use authenticated API routes rather than database tables/RPCs. Product APIs own pricing/debits; arbitrary client debit helpers do not authorize charges.
- Subscription reads use `/billing/status`. Purchase fulfillment requires canonical server entitlements. RevenueCat remains a display input and currently uses an existing test-store configuration.
- Notification list/read/delete use API routes with no database fallback. Timestamp mapping handles API field names.
- Shared product API transport receives ordinary Clerk tokens through the root bridge. Hooks guard against stale responses after account changes.
- Home categories display defaults/local state immediately; opportunity fetching uses cache and bounded network waiting.
- Live category and header deadline request loops were reproduced in regression tests: unstable Clerk getter identity restarted their effects. Both now read the getter through refs without restarting fetches on each render.
- Wallet raw SQL timestamps are normalized to ISO for Hermes/iOS. Debit entries retain their negative sign.

After the user signed in to production Clerk:

- Home displayed personalized and recommended opportunities from the production API.
- Notifications displayed existing history, correct dates and three unread items.
- Wallet displayed 14 credits, a one-day streak and historical transactions. The app's normal daily-claim flow recorded a +1 daily entry on Nov 2; revisiting/reloading retained 14 credits. No manual balance repair or purchase was performed.
- Dates initially displayed Invalid Date because PostgreSQL returned `2026-11-02 16:33:12.00838+00`; after normalization, the UI displayed Nov 2, 2026 and historical dates correctly. A historical roadmap debit displayed −10 cr.

## Data inventory and limits

A read-only production SQL audit before the app's daily claim returned 451 profiles, 22 credit ledger rows and zero canonical entitlement grant rows. Required wallet profile columns and canonical billing source tables already exist in Edutu production. Existing historical wallet records are visible in the signed-in app.

No backup/export or authoritative historical paid-subscription reconciliation source was supplied. Zero canonical grants does not prove no historical subscribers exist. No historical import or entitlement creation was performed. Verify provider records, transaction references and expiry dates before restoring any missing paid access.

Account isolation is covered locally; a second real account was not exercised. Real PostgreSQL concurrent-claim/rollback testing, notification mutation verification and real paid-provider fulfillment remain unverified. No real purchase was initiated.

## Checks

- Backend build passed; auth/wallet unit suites: 18 passed.
- Final mobile typecheck, focused lint and whitespace checks passed.
- Final shell/home, wallet, categories, notification and entitlement regression suites: 32 passed across five suites. Jest emitted existing async act/open-handle warnings but exited successfully.
- The new category-loop, header-loop and timestamp tests failed before their fixes and passed afterward. After the final full reload, app logs contained no product API failures, notification-load failures or errors during the observed session.
- Broader earlier mobile regression set: 52 passed; focused lint/whitespace checks recorded in chat.
- Expo running on port 8081 with the production-aligned public configuration.

One public search request returned 20 rows with HTTP 200 in 3.45 seconds from this machine. This is a single network sample, not an app-start benchmark; no measured speedup percentage is claimed.
