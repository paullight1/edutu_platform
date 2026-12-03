# RevenueCat production inputs — 2026-11-03

The requested rails are Bachs on web/mobile browsers and RevenueCat in installed iOS/Android builds. This document lists the external inputs needed to finish native activation; it does not claim live store purchases work.

Progress update: the Google app, nine Google catalogue entries, matching tier associations and nine-package `edutu_plans` offering are saved. EAS production Android has its real public SDK key. Mobile selection matches the canonical platform IDs, and the production native price catalogue matches all nine web prices. Both scoped signed webhook receivers are deployed and verified with real provider TEST messages reaching `processed` state. Apple/Google validation credentials, real store price/purchase/restore verification, the reconciliation credential and final legacy-hook cutover remain pending. See `docs/verification/2026-11-03-revenuecat-production-setup.md` and `docs/verification/2026-11-03-revenuecat-webhook-activation.md` for current evidence; the initial audit findings below describe what was discovered before these corrections.

## What the owner needs to make available

1. Open the signed-in **Edutu RevenueCat project** in the browser and provide its project URL. Access must include Apps, Products/Offerings, API Keys and Integrations. Existing App Store Connect and Play Console sessions are also needed if store products or credentials are not yet configured. No passwords need to be pasted into chat.
2. The real app-specific **public SDK keys**, under RevenueCat Project Settings → API Keys: an Apple `appl_…` key for bundle `com.tegm.edutuios`, and a Google `goog_…` key for package `com.edutu.com`. These replace `EXPO_PUBLIC_REVENUECAT_API_KEY_IOS` and `EXPO_PUBLIC_REVENUECAT_API_KEY_ANDROID` in EAS production. The last audit found Test Store keys in both slots.
3. Working store connections in RevenueCat: Apple's In-App Purchase key (.p8, Key ID, Issuer ID) and any shared-secret field required by that app's setup; Google's service-account credentials with the required Play permissions. Private credentials should be entered directly into the intended provider console or supplied through a local secret-file location, never committed or pasted into chat.
4. The actual store product/base-plan IDs and RevenueCat app IDs. The latter are RevenueCat's app identifiers, not the bundle/package IDs. Verify the nine tier/period combinations below are available in each store and attached to the matching `lite`, `pro`, or `scholar` entitlement and offering packages.
5. A sandbox Apple tester and Google license tester/internal-test installation for purchase and restore verification. The account owner completes purchase confirmation. A store release is required after real SDK keys and product mappings are aligned.

| Tier | Weekly USD | Monthly USD | Yearly USD | Logical package IDs |
| --- | ---: | ---: | ---: | --- |
| Lite | 3.99 | 10.00 | 99.99 | lite_weekly, lite_monthly, lite_yearly |
| Pro | 5.00 | 15.00 | 150.00 | pro_weekly, pro_monthly, pro_yearly |
| Scholar | 7.99 | 24.99 | 200.00 | scholar_weekly, scholar_monthly, scholar_yearly |

These logical IDs must not be confused with actual store IDs. A read-only production database check confirmed nine Apple and nine Play bindings; none use the product IDs the current mobile selector expects. Examples are `edutu_lite_monthly_v1` and `edutu_lite_v1:monthly-auto`, while mobile searches for `lite_monthly` as a product ID. Inspect the real consoles first, then align the mobile selector and `billing_revenuecat_store_products` bindings together. Do not create duplicate store products merely to match an unverified assumption. The production native catalogue also has Lite yearly at 100.00 while the live web catalogue is 99.99; that native catalogue price needs alignment before activation. Do not replay the entire old migration blindly.

The current mobile price guard requires the actual store currency and amount to equal the server catalogue. The catalogue currently exposes USD. Non-USD storefronts require a matching currency catalogue/pricing design before they can pass that guard.

## Backend and webhook work that can be completed once the project is available

Configure two integrations, each scoped to the intended Edutu apps and environment:

- `https://backend.edutu.org/billing/webhooks/revenuecat/sandbox`
- `https://backend.edutu.org/billing/webhooks/revenuecat/production`

Enable HMAC signing and a static Authorization header. Store the exact signing secret and exact header value in Dokploy. The current backend requires both, at least 32 bytes each, with different values between sandbox and production. Do not rotate an existing active integration secret before confirming its consumers.

```dotenv
REVENUECAT_SANDBOX_WEBHOOK_ENABLED=true
REVENUECAT_SANDBOX_AUTHORIZATION_SECRET=<sandbox header value>
REVENUECAT_SANDBOX_HMAC_SECRET=<sandbox signing secret>
REVENUECAT_SANDBOX_ALLOWED_APP_IDS=<RevenueCat app IDs, comma separated>
REVENUECAT_SANDBOX_ALLOWED_STORES=APP_STORE,PLAY_STORE
REVENUECAT_PRODUCTION_WEBHOOK_ENABLED=true
REVENUECAT_PRODUCTION_AUTHORIZATION_SECRET=<different production header value>
REVENUECAT_PRODUCTION_HMAC_SECRET=<different production signing secret>
REVENUECAT_PRODUCTION_ALLOWED_APP_IDS=<RevenueCat app IDs, comma separated>
REVENUECAT_PRODUCTION_ALLOWED_STORES=APP_STORE,PLAY_STORE
REVENUECAT_SECRET_API_KEY=<server-only key for subscriber reconciliation>
```

Never enable TEST_STORE in production. Verify the server-only key's subscriber-read access; it must never be included in EAS public variables or app code. The last runtime audit found no RevenueCat-prefixed backend configuration.

The production database has `billing_revenuecat_store_products` and `billing_revenuecat_event_effects`; table existence alone does not prove the complete lifecycle migration or real store catalogue is ready. Verify the canonical functions and bindings before enabling delivery. Send TEST deliveries, verify durable event processing, then verify purchase, renewal, restore, cancellation, expiry and duplicate handling in sandbox. Remove any old Supabase webhook registration only after the Nest receiver is proven operational. Configure the production integration and release the native app after the checks succeed.

## Official references

- [RevenueCat SDK keys](https://www.revenuecat.com/docs/getting-started/configuring-sdk)
- [Connect App Store and Google Play](https://www.revenuecat.com/docs/projects/connect-a-store)
- [Webhook authorization and HMAC signing](https://www.revenuecat.com/docs/integrations/webhooks)

Implementation references: `backend/services/services/api/src/billing/providers/revenuecat/revenuecat.config.ts`, `docs/operations/revenuecat-webhook-runbook.md`, `supabase/migrations/20260830120000_revenuecat_subscription_authority.sql`, and `edutumobile/lib/billingRouting.ts`.
