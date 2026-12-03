# Web/mobile plan and payment verification — 2026-11-02

## Scope and routing

The user requested identical Lite, Pro and Scholar pricing, plus functioning Bachs and native checkout. They explicitly selected Bachs on web/mobile browsers and RevenueCat in installed iOS/Android apps.

## Live catalogue

Read from the authenticated production API `/billing/user-catalog` in the signed-in development app. `checkoutEnabled` was true. Currency is USD; each listed plan is recurring.

| Tier | Weekly | Monthly | Yearly | Web keys | Required native IDs |
| --- | ---: | ---: | ---: | --- | --- |
| Lite | 3.99 | 10.00 | 99.99 | lite_{weekly,monthly,yearly}_pass | lite_{weekly,monthly,yearly} |
| Pro | 5.00 | 15.00 | 150.00 | pro_{weekly,monthly,yearly}_pass | pro_{weekly,monthly,yearly} |
| Scholar | 7.99 | 24.99 | 200.00 | scholar_{weekly,monthly,yearly}_pass | scholar_{weekly,monthly,yearly} |

A sanitized read-only runtime environment check confirmed live Bachs mode, checkout enabled, and configured API credentials, expected organization, product mappings and webhook secret. No RevenueCat-prefixed configuration was present in that running backend container. A separate EAS production environment lookup confirmed both iOS and Android SDK keys remain Test Store keys. Values were not printed or copied into source.

## Changes

- Mobile paywall reads the same authenticated catalogue as web. Missing products display no invented prices. Native purchases compare the actual store amount and currency with the web catalogue before starting a purchase. A discrepancy requires provider-side price alignment; it is not hidden by relabeling the UI.
- All three tier labels are Lite, Pro and Scholar. Store packages are collected across offerings with targeted packages preferred. Matching uses exact tier/period product IDs rather than legacy generic monthly/weekly/yearly IDs.
- Mobile subscription display and purchase/restore confirmation read server-owned billing state, without direct Supabase table fallback or SDK-only Pro status.
- The API returns active per-tier `paidEntitlements` and the correct expiry for web as well as native grants. Multiple active grants use the latest finite expiry or perpetual access if an unbounded grant exists. Revoked, expired, sandbox and other-account grants cannot confirm access.
- Browser checkout uses `/billing/consumer-checkout`, a server catalogue product key and an idempotency key. Amounts, currencies and purchaser IDs are never supplied by the client. Bachs confirmation requires its exact owned intent to be fulfilled; a redirect or merely paid intent is insufficient.
- Browser focus/app foreground resumes bounded confirmation. Store purchases retain RevenueCat and its server confirmation flow. Account changes invalidate pending confirmation through an account-scoped token getter.
- Web catalogue loading no longer restarts when Clerk changes only the token-getter function identity.
- The small upgrade sheet no longer advertises guessed fallback amounts before opening actual plans.

## Deployment

Backend contract and web catalogue fix were committed and pushed as `111ec77a` (five files). Dokploy auto-deployment was observed active. The public backend health check later returned ready, database up (3 ms), uptime 142 seconds at 17:49 UTC. That health check alone does not identify the deployed commit. Dokploy subsequently reported commit 111ec77a83a94d3ce3e298afef04d4ae0b39c29d done. The signed-in Expo app logged that the canonical subscription confirmation API is available.

Mobile changes remain in the local working tree; no store release was published. Expo was restarted on port 8081 for the iPhone 17 Pro simulator. A final full-reload UI check could not be completed because Simulator accessibility stopped exposing the app controls; the last screenshot still showed older copy. The latest source passed typecheck and focused lint, but the final tier-specific copy is not claimed as visually verified.

## Verified checks

- Backend billing status and tier suites: 32 passed.
- Backend checkout/controller/Bachs webhook/RevenueCat webhook/event/lifecycle suites: 84 passed.
- API production build and focused lint: passed.
- Local PostgreSQL-compatible PGlite execution of the actual compiled status query: maximum expiry, perpetual grant, revoked/expired/sandbox exclusions and account isolation passed.
- Web billing and plan picker suites: 27 passed; web typecheck, focused lint and production build passed.
- Final mobile typecheck and focused lint passed. Across the final focused runs, all 34 mobile checks passed: the six-suite run passed 33 checks and had one saved-list readiness timing failure; that assertion was fixed to await loaded data and passed in an isolated rerun. A separate offerings aggregation test passed. A disk-full test-cache error was resolved by clearing generated Jest cache; host resource delays later slowed verification.

## Remaining native activation requirements

1. Register/verify all nine native subscription products and their exact IDs in App Store Connect and Play Console, at the catalogue prices above for the same currency.
2. Configure corresponding RevenueCat iOS/Android apps and offerings; attach products to Lite/Pro/Scholar entitlements and configure the backend provider mappings for all nine products.
3. Replace EAS production Test Store keys with the matching existing app-specific Apple/Google public SDK keys.
4. Configure the production RevenueCat webhook delivery contract (allowed app IDs/store types and distinct authorization/HMAC secrets) to the existing backend route. See `src/billing/providers/revenuecat/revenuecat.config.ts`; do not enable TEST_STORE in production.
5. Verify a sandbox store purchase/restore and the canonical server grant, then issue a new native release.

No live payment, refund, balance repair, entitlement grant or provider-price change was performed. Read-only Bachs product probing found the organization-pin failure described below; no checkout session or charge was created.

## Confirmed Bachs production blocker: one-character organization typo

The deployed API expected `acct_5XeuSKXC1t1MrVx8` (digit 1 after XC). Bachs `GET /v1/accounts/me` returned the active account named `edutu`, ID `acct_5XeuSKXCIt1MrVx8` (capital I after XC), with USD card payments enabled. Every one of the nine product records belongs to that account, and its USD price matches the Edutu catalogue above.

The existing product/client and webhook organization checks correctly reject the mistyped configured ID. Do not remove or weaken those checks. Correct only `BACHS_EXPECTED_ORGANIZATION_ID=acct_5XeuSKXCIt1MrVx8`, then redeploy and repeat all nine product checks. The Dokploy editor exposed `contenteditable=false` and would not accept editor input in this browser session; no environment change was saved. The user was given the exact one-character correction to apply.

This Bachs blocker was resolved on 2026-11-03: the one-character correction was saved, the backend redeployed successfully, and all nine live product checks passed. See `docs/verification/2026-11-03-bachs-account-redeploy.md`. RevenueCat remains pending; the actual production store bindings differ from the mobile selector IDs, and native Lite yearly is 100.00 versus web 99.99. The logical IDs in the earlier table are not a verified list of actual Apple/Play product IDs. See `docs/operations/2026-11-03-revenuecat-production-requirements.md` for the corrected activation requirements.
