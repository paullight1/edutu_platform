# RevenueCat production setup — 2026-11-03

## Completed

- Inspected the signed-in Edutu RevenueCat project `db794563`. Initially it contained only Test Store configuration, four generic Test Store products, a three-package `default` offering, and the legacy `pro` / `edutu Pro` entitlement definitions.
- Created missing `lite` (`entl84c2dd7db8`, Edutu Lite) and `scholar` (`entla0e196a899`, Edutu Scholar) definitions. Existing `pro` (`entl29f4629e76`) was retained. No customer entitlement was granted.
- Created Google Play app `app6b5b6a2f57`, package `com.edutu.com`. Its service-account credentials are still absent; this configuration alone cannot validate transactions.
- Saved all nine canonical Google product entries and associated each with its matching tier. They use subscription IDs `edutu_{lite|pro|scholar}_v1` and base-plan IDs `{weekly|monthly|yearly}-auto`, yielding RevenueCat product IDs such as `edutu_lite_v1:monthly-auto`. Store status remains **Could not check** because RevenueCat cannot connect to Google Play without credentials. These entries do not create or price products in Play Console.
- Set each Google product to modern, non-backwards-compatible base-plan selection. The installed mobile SDK is `react-native-purchases` 10.12.2 and supports this flow. No legacy fallback products were assigned.
- Saved offering `edutu_plans` (`ofrng2d39d75493`, display name Edutu Lite, Pro and Scholar), with exactly nine custom package identifiers `{lite|pro|scholar}_{weekly|monthly|yearly}`. Each package points to the matching Google product. The previous `default` offering was preserved. The offering list independently reported **9 packages**.
- Replaced the EAS production `EXPO_PUBLIC_REVENUECAT_API_KEY_ANDROID` Test Store key with the new app's real `goog_…` public SDK key on project `@edutu/hanaedutu`; read-back matched. The staging file and clipboard were cleared. No SDK key is recorded in this report or committed to source.
- Updated mobile selection to use exact platform store bindings: Apple `edutu_{tier}_{period}_v1`, Google `edutu_{tier}_v1:{period}-auto`. It rejects generic products, another tier, another base plan, and web as a native store. Apple mappings are the canonical database bindings; actual App Store products remain unverified until its connection is available.
- Applied the tested price-catalogue migration in production. The preflight verified the only drift was `lite_yearly` at 10000 USD minor units versus web 9999. After migration all nine native rows matched the corresponding live web rows, including **Lite yearly $99.99**. Balances, grants, provider price settings, store bindings, and web prices were not modified. No backend restart was needed for this database catalogue change.

## Price catalogue after migration (USD)

| Tier | Weekly | Monthly | Yearly |
| --- | ---: | ---: | ---: |
| Lite | 3.99 | 10.00 | 99.99 |
| Pro | 5.00 | 15.00 | 150.00 |
| Scholar | 7.99 | 24.99 | 200.00 |

The backend catalogue is aligned. Actual Apple/Google charge prices are **not verified or changed**: these must be set in their stores once credentials provide access. The mobile guard continues requiring actual store amount/currency parity; non-USD storefronts remain outside the present USD catalogue.

## External gates

1. **Apple:** Attempting to save bundle `com.tegm.edutuios` was rejected by RevenueCat: In-App Purchase Key ID required; Issuer ID required/valid UUID. The app was not created. The form remains open for the owner's `SubscriptionKey_*.p8`, Key ID and Issuer ID. No matching files were found in the workspace or Downloads. The real Apple SDK key consequently does not exist in this project yet; iOS EAS production is unchanged.
2. **Google:** Supply the Edutu Play service-account credentials with the required store permissions. Store status and all actual base plans/prices must then be verified. The Google app settings tab remains available for this step.
3. **Webhooks:** The active connection `Edutu Supabase Pro Sync` still targets the old hosted project `sioxocmrjmdevsdlzjns` at `/functions/v1/revenuecat-webhook`. It was not removed before a tested replacement exists.
4. The user subsequently approved the scoped webhook setup. Both Nest integrations are saved with separate authorization/HMAC credentials; commit `fd930f0e` is deployed. Both real signed dashboard TEST deliveries returned HTTP 202 and reached durable `processed` state on attempt 1, with zero billing effects. The fix handles synthetic TEST metadata after credential/app validation; paid lifecycle event allowlists remain restricted to the Edutu Play app and PLAY_STORE. See `docs/verification/2026-11-03-revenuecat-webhook-activation.md` for the full evidence.
5. Server-only RevenueCat subscriber-read credentials are still needed for reconciliation. No broad secret API key was created or exposed.
6. After store connections and signed webhook TEST deliveries pass, verify sandbox purchase/restore and lifecycle processing, retire the legacy webhook registration, then build and release native apps. Mobile code changes remain local; no native build/update was published and no real payment was made.

## Verification

- Mobile billing routing, subscription catalogue and SDK identity suites: **3 suites, 18 tests passed**.
- Mobile TypeScript and focused ESLint: **passed**.
- Executed the exact SQL in PGlite: nine-plan price parity, Lite yearly 99.99, only changed catalogue row version incremented, repeat-run idempotency, unrelated credit-product isolation and incomplete-catalogue rollback **passed**.
- Production read-back: `SYNC {"checked":9,"matching":9}`.
- Backend readiness after the migration: ready, database up in 2 ms at `2026-11-03T05:19:32.949Z`.
- `git diff --check`: passed.

The SQL was recorded through the Supabase CLI-generated migration `supabase/migrations/20261103052220_sync_native_subscription_prices_to_web.sql`. Identical SQL content was used for the local test and production update. It was applied manually through the authenticated Dokploy container; no migration-history row was inserted. The script is idempotent if the normal deployment process later runs it.

## Evidence artifacts

- `output/billing/revenuecat-offering-saved.jpg`
- `output/billing/revenuecat-nine-google-packages.jpg`
- `output/billing/revenuecat-three-tier-definitions.jpg`
- `output/billing/revenuecat-google-app-configured.jpg`
- `output/billing/revenuecat-apple-key-required.jpg`
- `output/billing/revenuecat-sandbox-webhook-prepared.jpg`
- `output/billing/native-price-parity-live.jpg`
- `output/billing/revenuecat-prepared-google-catalog.json` (public IDs only)

Official references: [store connections](https://www.revenuecat.com/docs/projects/connect-a-store), [product import and store-owned pricing](https://www.revenuecat.com/docs/offerings/products-overview), [webhook configuration](https://www.revenuecat.com/docs/integrations/webhooks).
