# Google Play production connection — 3 November 2026

## Confirmed in the signed-in Chrome UI

- Developer account: labX technologies, organisation account, ID `9149384899624621665`.
- Correct app: Edutu, package `com.edutu.com`, Play app ID `4974645204649364451`. The older `com.edutu.org` draft was not changed.
- Production is inactive. The latest active internal-test bundle is version code 5 / version 1.0.0, uploaded 1 November 2026. It predates the current billing changes.
- Payments profile does not exist: the account shows “Create a payments profile to get started.”
- The Subscriptions page explicitly blocks access until a Google Payments merchant account is set up. No Play subscription or base plan could be created or verified during this pass.
- Existing listing/content changes remain unsubmitted. Publishing overview's “Send app for review” control is disabled pending dashboard tasks.
- RevenueCat's existing Google app `app6b5b6a2f57` still has no service-account JSON. Google developer notifications cannot be connected until that credential is saved.
- Google Cloud project `edutu-3` (number `36956735687`) is accessible. Its service-account list contains the existing App Engine and Firebase identities, with no dedicated RevenueCat identity.

## Prepared, not submitted

- Google Cloud create-service-account form:
  - Name: Edutu RevenueCat
  - ID: `edutu-revenuecat`
  - Resulting identity: `edutu-revenuecat@edutu-3.iam.gserviceaccount.com`
  - Purpose: Edutu Play subscription validation and real-time notifications through RevenueCat.
- Google Play invitation draft for that identity, scoped only to `com.edutu.com`, with app information, financial data, order/subscription management and store/product management. Google automatically includes app-quality read access and policy-declaration access with the selected permissions.
- Administrator, release, testing-track management, review-response and deep-link permissions are not selected. No account-wide grant was selected.
- Neither the service account nor the Play invitation has been submitted. No key has been generated or transmitted.

The user was asked for action-time approval to create the dedicated identity/key, grant the stated Cloud/Play permissions, upload its JSON only to Edutu's RevenueCat Play app, enable required APIs and configure real-time notifications. This is a new sensitive billing connection and requires computer-use confirmation.

The merchant-account setup is handed to the owner because it opens a financial account and can include financial details and agreements. It cannot be completed by the agent under the computer-use handoff policy.

## Local verification

- `npm run typecheck`: passed.
- Focused Jest run: 5 suites, 27 tests passed (`billingRouting`, `paymentsIdentity`, `subscriptionCatalog`, `billingFulfillment`, `proStatusFulfillment`).
- Logs: `/tmp/edutu-google-release-typecheck.log`, `/tmp/edutu-google-release-billing-tests.log`.
- No new AAB build, upload, rollout, review submission, purchase or refund was performed.
- Existing USD-only native price validation remains a release limitation for non-USD storefronts.

## Evidence

- `output/billing/google-play-payments-profile-required.jpg`
- `output/billing/google-play-subscriptions-locked.jpg`
- `output/billing/google-revenuecat-service-account-prepared.jpg`
- `output/billing/google-revenuecat-play-grant-prepared.jpg`

The live merchant setup, service-account creation, Play invitation draft and RevenueCat app settings were preserved as handoff tabs.

## Resume after owner handoff

The owner replied “done, now takeover.” A fresh Play payments-profile reload still showed “Create a payments profile to get started”; merchant setup was not complete in this developer account. RevenueCat still showed no service-account JSON, and the Play invitation form had reset to empty after the Chrome session changed.

The Cloud account list now also contained the owner-created `edutu-879@edutu-3.iam.gserviceaccount.com` (display name `edutu`, description `edutu app technology`, no keys). It was not assigned new permissions by the agent.

The agent resumed creation of the separately scoped `edutu-revenuecat` identity. Its name and ID were read back from the native form, and the creation wizard subsequently showed step 1 complete and the permissions step in progress. However, Cloud/Chrome actions repeatedly timed out and observations lagged. The tab later navigated to the App Engine default account; no write was submitted there. Returning to the service-account list was followed by the browser debugger detaching, including on a fresh tab binding. Consequently the final persisted dedicated-account details and Cloud roles could not be verified. Do not create a duplicate or claim the key/connection is complete; inspect the account list first on the next resume.

No JSON key was generated/downloaded/uploaded, no Play invitation was submitted, and no actual store subscriptions, prices or release were changed during this resume. The merchant-account handoff remains pending. Browser control must reconnect before credential setup can safely continue.
