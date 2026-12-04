# Operations

This document lists local development and verification commands for the `edutu-platform` repository boundary.

## Backend API

Path:

```bash
cd backend/services/services/api
```

Commands:

```bash
npm install
npm run dev
npm run build
npm run test
npm run test:e2e
npm run lint
npm run db:generate
npm run db:migrate
npm run db:push
npm run db:seed
```

Expected local port: `3000`.

## Standalone Admin

Path:

```bash
cd admin
```

Commands:

```bash
npm install
npm run dev
npm run build
npm run lint
npm run preview
```

Default Vite port is normally `5173` unless already in use.

## Main Web App

Path:

```bash
cd edutu-web-app
```

Commands:

```bash
npm install
npm run dev
npm run typecheck
npm run test
npm run build
npm run preview
npm run android
```

### Local public opportunity preview

If the local API is stopped or its database connection is unavailable, the web
UI can use the deployed public opportunity catalog. Put these overrides in
`edutu-web-app/.env.local` and restart Vite:

```env
VITE_API_URL=http://127.0.0.1:3010
VITE_BACKEND_URL=http://127.0.0.1:3010
VITE_DEV_OPPORTUNITIES_API_URL=/__api
VITE_LOCAL_API_PROXY_TARGET=https://backend.edutu.org
```

Use the port of your local Nest API for the first two values. The API must use the same Clerk development instance as the web app and a development database for profiles and plan entitlements.

This uses the existing Vite proxy so public reads do not depend on production
CORS allowing localhost. Opportunity reads omit cookies and authorization;
protected workflows continue using `VITE_BACKEND_URL` / `VITE_API_URL`.
The opportunity override is ignored by production builds. Refresh the public
catalog using its **Refresh** button to replace an old browser snapshot.
Remove the two overrides to return public browsing to the local API.
This preview does not repair the local API's database configuration.

### Run the signed-in tracker locally

The Nest API reads paginated applications with PostgreSQL and creates or edits
them through the Supabase Data API. Both connections in the existing macOS
development profile point to `edutu_web_dev`. Clerk authenticates the learner
and Nest applies ownership checks. The Data API token stays in the private
server profile. A hosted development Supabase project can provide the same
interface by setting `DATABASE_URL`, `SUPABASE_URL`, and
`SUPABASE_SERVICE_ROLE_KEY` together in that profile.

The local profile uses a JWT-authenticated PostgREST login and a dedicated
database role. The role can read opportunities and write application records,
history, events, outcome signals, and the development notification outbox.
The local schema includes the API migrations for application history,
tracking reliability, and the Auto Apply attempt tables referenced by tracker
reads and deletion.

Start these commands in separate terminals if the services are stopped. Run
the last block from the repository root.

```bash
cd "$HOME/Library/Application Support/Edutu/web-development-api"
postgrest postgrest.conf
```

```bash
cd "$HOME/Library/Application Support/Edutu/web-development-api"
caddy run --config Caddyfile
```

```bash
(cd backend/services/services/api && npm run build)
api_entry="$PWD/backend/services/services/api/dist/main.js"
(cd "$HOME/Library/Application Support/Edutu/web-development-api" && node "$api_entry")
```

Caddy serves `http://127.0.0.1:54321/rest/v1/` and forwards to PostgREST on
loopback port 54322. A request for `/rest/v1/opportunity_applications` without a
token should return 401. Check the Nest database connection at
`http://127.0.0.1:3010/health/ready`.

For a writable tracker preview, browse the local Nest catalog on port 3010.
Clear `VITE_DEV_OPPORTUNITIES_API_URL` in the web app's local overrides. To
add current verified opportunities to the development catalog, run this
command from the repository root. It reads the public feed and inserts missing
listings using their original IDs.

```bash
node backend/services/services/api/scripts/seed-dev-tracker-catalog.mjs
```

To verify, sign in locally, open an opportunity, and select **Track application**.
Change the status and reload the tracker. Tracking the same opportunity again
should reopen the saved record with its current status.

### Enable the CV editor on the local development API

From the repository root, provision the CV tables on the same local database.

```bash
psql -X -h /tmp -d edutu_web_dev -f backend/services/services/api/scripts/setup-dev-cv-storage.sql
```

The script can be rerun. It grants the private Nest API role access to CV
storage. Signed-in learners can verify persistence at `/app/cv` by creating a
CV, reloading, editing its summary, and reopening the saved version.

## Scholarship Engine Docs Site

Path:

```bash
cd edutu-web
```

Commands:

```bash
npm install
npm run dev
npm run build
npm run start
```

## Crawl4AI Scraper

Path:

```bash
cd crawl4ai-scraper
```

Commands:

```bash
pip install -r requirements.txt
python main.py --source opportunities_circle
python main.py --all
python main.py --all --save
python cli.py scrape --all
```

## Production deployment

The production API (`backend.edutu.org`), admin (`admin.edutu.org`), and web
app (`www.edutu.org`) are managed through Dokploy. Payments use Bachs hosted
checkout pages directly; there is no separate payment-shell service to deploy.
Use each Dokploy service's configuration for build settings, runtime
variables, deploy status, and rollback. Mobile releases use EAS Build,
TestFlight, and Play Store.

## Auto Apply staging

The [Auto Apply deployment handoff](operations/auto-apply-staging-handoff.md) records the deployed and verified state, the staging services and credentials needed, the release checks, and a task for the next Codex chat.

## Environment Checklist

Backend:

```env
PORT=3000
DATABASE_URL=postgresql://...
SUPABASE_URL=https://...
SUPABASE_SERVICE_ROLE_KEY=...
CLERK_SECRET_KEY=...
GEMINI_API_KEY=...
OPENROUTER_API_KEY=...
AI_KEY_ENCRYPTION_SECRET=...
ADMIN_EMAILS=admin@example.com
ADMIN_URL=http://localhost:5173
MOBILE_APP_URL=http://localhost:8081
```

Admin:

```env
VITE_SUPABASE_URL=...
VITE_SUPABASE_ANON_KEY=...
VITE_API_URL=https://backend.edutu.org
```

Main web app:

```env
VITE_SUPABASE_URL=...
VITE_SUPABASE_ANON_KEY=...
VITE_API_URL=https://backend.edutu.org
VITE_CLERK_PUBLISHABLE_KEY=...
```

## Verification Baseline

Run these before major releases:

```bash
cd backend/services/services/api && npm run test && npm run test:e2e && npm run build
cd admin && npm run build
cd edutu-web-app && npm run typecheck && npm run test && npm run build
cd edutu-web && npm run build
```

## Release Notes Checklist

- Backend routes changed
- Database schema or migration changed
- RLS policies changed
- AI route/provider changed
- Billing or webhook behavior changed
- Mobile control campaigns/flags changed
- Scraper source, rate limit, or quality threshold changed
- Environment variables added or renamed

## Incident Checklist

1. Identify impacted surface: backend, admin, web app, docs site, scraper, Supabase, or external provider.
2. Check recent deployments and migrations.
3. Check backend logs and AI usage logs if AI features are involved.
4. Check Supabase function logs for edge-function paths.
5. Disable risky mobile campaigns or feature flags if mobile behavior is involved.
6. Roll back migrations only with a reviewed rollback script.
7. Document root cause and add a regression test or operational guard.

### December 2026 annual pass offer

Each campaign product carries its fixed sale price throughout the hosted session. Configure Bachs sandbox and live independently.

1. Apply the API-owned migration `backend/services/services/api/supabase/migrations/20261204090000_year_end_annual_passes.sql` after the standard yearly plans exist. It seeds three disabled, one-time products at half the corresponding yearly price, rounded to the nearest minor unit.
2. Create a dedicated fixed-price Bachs product for each sale price and currency. Map the IDs to `lite_annual_pass_2026`, `pro_annual_pass_2026`, and `scholar_annual_pass_2026` in the matching environment. Keep these prices fixed while any checkout is open. If migrating from a coupon pilot, expire or let its outstanding hosted sessions close before activating these mappings.
3. Enable the three mapped rows and set `BACHS_YEAR50_ENABLED=true` in the sandbox API. The application stops issuing new promotional sessions at `2026-12-28T23:00:00Z` (midnight December 29 in Lagos). Issued fixed-price links keep their quote until their own session expires.
4. Run `python3 backend/services/services/api/test/annual_pass_postgres.py` with PostgreSQL 16 server tools available. It uses an isolated local database and simultaneous checkout transactions.
5. Verify a signed checkout and fulfillment for each tier, a second purchase on the same tier, and a webhook redelivery before enabling live collection. Finish one sandbox checkout across the cutoff. Confirm the quoted total and currency match the payment and each distinct payment adds 365 days to continuous coverage.

The migration ownership check currently flags two earlier root migrations, `20261103052220_sync_native_subscription_prices_to_web.sql` and `20261109150000_edutu_whatsapp.sql`. Compare their versions and contents against the deployed migration ledger before reconciling the frozen baseline. All three December changes are in the API-owned migration directory.
