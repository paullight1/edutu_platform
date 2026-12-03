# Bachs account correction and backend redeploy — 2026-11-03

The user explicitly requested correcting the Bachs account ID and redeploying the Edutu backend.

## Change and deployment

- Target: Dokploy Edutu / production / BACKEND, application `p9EKpzRwm7hF0tFL841p9`, service `edutu-backend-ulcfhs`.
- Corrected `BACHS_EXPECTED_ORGANIZATION_ID` from `acct_5XeuSKXC1t1MrVx8` to `acct_5XeuSKXCIt1MrVx8` (digit 1 → capital I after XC).
- The environment editor was editable after switching off its masked display. Copied the editable full text, changed the exact single line, copied it back for validation, and confirmed the only difference was one character. Dokploy confirmed “Environments Added”; settings were masked again and the clipboard cleared.
- Manual redeploy reported **done**, duration **3m 59s**, commit `111ec77a83a94d3ce3e298afef04d4ae0b39c29d`.
- Screenshot proof: `output/ios/bachs-backend-redeployed-2026-11-03.jpg` (deployment row only; environment values and deploy webhook URL excluded).
- Verified the new running container `4fd1e2104d6a`, task `edutu-backend-ulcfhs.1.py02drlkaa3nrsfvxu6tmfsaw`.
- At `2026-11-03T04:26:20.741Z`, `https://backend.edutu.org/health/ready` returned ready, database up in 1 ms, process uptime 49 seconds.

## Read-only provider validation in the new container

The compiled production `loadBachsConfig()` reported live mode, checkout enabled, webhook enabled, and the corrected account pin. Bachs `GET /v1/accounts/me` returned account `edutu`, ID `acct_5XeuSKXCIt1MrVx8`; the pin matched.

The audit read the nine enabled live database mappings, then called the production `BachsClient.getProduct()` for each. Its existing organization guard remained enabled. Every product was active; currency, exact minor-unit price, and cadence matched its catalogue row.

| Product | USD price | Result |
| --- | ---: | --- |
| lite_weekly_pass | 3.99 | Pass |
| lite_monthly_pass | 10.00 | Pass |
| lite_yearly_pass | 99.99 | Pass |
| pro_weekly_pass | 5.00 | Pass |
| pro_monthly_pass | 15.00 | Pass |
| pro_yearly_pass | 150.00 | Pass |
| scholar_weekly_pass | 7.99 | Pass |
| scholar_monthly_pass | 24.99 | Pass |
| scholar_yearly_pass | 200.00 | Pass |

Audit summary: expected 9, checked 9, passed 9, allPass true. The account-ID blocker is resolved. No customer checkout session, payment, refund, balance change or entitlement grant was created; this is configuration/product validation, not a completed live transaction test.

## RevenueCat observations

- The new runtime contains no `REVENUECAT_` environment variables.
- Canonical store bindings and event-effects tables exist.
- There are nine live APP_STORE and nine live PLAY_STORE bindings. Zero store IDs match the current mobile selector's logical product IDs; real store catalogue access is needed to align the selector with the existing store bindings.
- Native `lite_yearly` is 10000 USD minor units versus web `lite_yearly_pass` at 9999. Other joined native/web amounts and currencies matched.
- The earlier EAS audit found Test Store SDK keys for both production platforms; no replacement was provided in this task.

See `docs/operations/2026-11-03-revenuecat-production-requirements.md` for the exact external inputs, backend variables, webhook URLs, and remaining validation.
