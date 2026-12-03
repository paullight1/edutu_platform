# Application tracking implementation and verification

3 November 2026. Follow-up to `2026-11-03-applications-review.md`. The tracking database migration has been applied to the existing self-hosted server. Backend commit `3a59e918` is deployed through the existing Dokploy service. Commit `ec2db0d0` is deployed on the existing backend, admin and learner frontend services. The learner build completed in 8m 8s; the live HTML main bundle is `/assets/index-ODnTl8wi.js` and includes `ApplicationFollowUpPrompt-Cy3KXP9Q.js`. A redundant manual rebuild queued while autodeploy was still running was cancelled after the successful release; Dokploy lists that cancelled duplicate as Error. The released site remains active. Live authenticated API acceptance passed; complete browser/device acceptance is tracked below.

## Connection findings

The old hosted Supabase project is inactive. Ignored local environment overrides now use Edutu's existing self-hosted Supabase URL and corresponding server credentials. The HTTPS Data API returns 200 for an empty application query. No learner records were read as test fixtures or changed.

Direct PostgreSQL is private at `supabase-db:5432`; the existing backend already connects to it correctly. Local web and admin use development proxies to `https://backend.edutu.org`. No Mac-to-PostgreSQL connection is required. No database port or network access was exposed.

The user opened the authenticated self-hosted Supabase Studio in Chrome and authorized maintenance there. Live schema inspection found two compatibility issues that the initial fixtures missed: application user IDs are TEXT, and queue `created_by` is TEXT referencing `profiles.user_id`. Pagination now accepts the real column type; system-generated outbox/quiet-hour jobs use a null creator instead of an invalid profile reference. Drizzle's profile identity/queue creator declarations now match those live TEXT columns.

The migration `backend/services/services/api/supabase/migrations/20261103145625_applications_tracking_reliability.sql` was tested in a transaction on the real server with an isolated fake owner, rolled back, then applied through Studio. Existing queue function definitions/ACLs were saved first to `output/verification/self-hosted-queue-before-tracking.json`. The server has no Supabase migration-history table, so this was a manually applied migration; no artificial migration history was created.

Post-apply verification confirmed the version column, lifecycle event table, private push receipt table, and outbox trigger. Both version and event queries through the HTTPS Data API now return 200. There are zero leftover verification applications. Screenshots: `output/verification/self-hosted-application-transaction-pass.png` and `output/verification/self-hosted-tracking-installed.png`.

The existing backend at `https://backend.edutu.org/health/ready` returns 200 with database up. Both local proxies return the same ready result: `http://localhost:5173/__api/health/ready` and `http://localhost:5176/__api/health/ready`. The user rejected the proposed extra Cloudflare connection. That approach was cancelled and its two untracked proposal files removed; no tunnel, connector, hostname, firewall, SSH authorization, or access policy was created.

Local learner web remains on port 5173 and admin on 5176. The unused local Nest watcher on 3010 was stopped; the backend is the existing server. Clerk development identities on localhost are separate from the live Clerk instance accepted by the server. Local connectivity checks passing does not imply that an existing local test identity can authenticate to production.

The user explicitly directed this work to use their own server and stop Docker. Local provisioning processes were stopped, the added provisioning script/files were removed, and no further Docker operations were performed. Development scheduling now defaults off, including the scraper's manually registered cron and its startup cleanup; production behavior is retained. Opting into local scheduled jobs requires `DEV_SCHEDULED_JOBS_ENABLED=true`.

## Implemented

- Mobile dashboard cards use a maximum width of 206px; all six cards previously measured 206px at the reported 430px viewport.
- Initial application loading uses structured skeletons. Refresh retains existing rows/counts. Network/server failures no longer incorrectly imply that the device is offline. Reads have bounded timeouts and superseded requests are cancelled.
- Apply saves an authenticated draft and preserves an existing submission/outcome when reopened. Empty API responses cannot fabricate a saved record.
- Return confirmation waits for an explicit successful save. Delayed Apply responses and overlapping initial checks queue a recheck. Declining snoozes prompts for 24 hours with user-scoped IDs/timestamps only.
- Cursor pagination, literal server search, status filters, global stage counts, and tracked-opportunity exclusions cover histories larger than the Data API row cap. Cursor timestamps preserve PostgreSQL microseconds. Status changes support expected-version checks and HTTP 409 recovery. Pagination is blocked during writes.
- Reflection history has independent loading, error, and retry states. Saved reflections can be reopened; unsaved text survives list refresh.
- The migration commits lifecycle events and notification outbox entries in the application transaction. It supplies version increments, deduplication, delayed draft confirmation, status notifications, and indexes. Client telemetry accepts a fixed event whitelist and contains no application notes.
- Confirmation delivery rechecks ownership/current draft status, including quiet-hour redelivery. Application push failures enter bounded retries; accepted-device receipts prevent resending known accepted requests. Replays restore accepted-delivery telemetry. Quiet-hour jobs are deduplicated and recoverable.

Push transport and a PostgreSQL commit cannot be one transaction. A durable `sending` reservation left uncertain after a process restart is not automatically resent; bounded retries retain it for dead-letter review. While the original worker survives a receipt-write outage, it retries saving the accepted receipt without another provider request. This protects against duplicate interruptions but requires operator investigation for genuinely uncertain deliveries.

Legacy application records can contain raw Clerk subjects as well as derived UUID strings. Pagination/counts/exclusions and confirmation checks use the existing dual-key SQL matcher. Application routes retain the verified raw auth subject for REST ownership filters; get/update/delete/history/events accept that subject plus its derived ID. Reopening a legacy application checks both keys before insertion. No client-supplied owner is trusted.

The Drizzle CLI was aligned with the installed ORM and current database script syntax. No broad Drizzle schema push was run against the server.

## Verification and acceptance boundary

Final focused checks:

- API: 12 suites, 85 tests passed, including PostgreSQL-engine SQL and database-backed HTTP pagination tests. A further focused pagination/reminder rerun covers legacy raw Clerk IDs and another account.
- Web: 7 suites, 36 tests passed, including prompt/page timing, application transport/state, My Plan confirmation, and shared error rendering.
- API `npm run build`, web `npm run typecheck`, and web `npx --no-install vite build`: passed. Vite's existing ineffective dynamic import warning remains; the separate SEO pre/postbuild pipeline was not run.
- ESLint on changed API/web TypeScript files and `git diff --check`: passed.

Automated PostgreSQL tests use PGlite's PostgreSQL engine, without provisioning infrastructure. Separately, a real-server SQL transaction passed draft creation, atomic reminder, duplicate Apply, submission, stale-version rejection, lifecycle event, status-notification dedupe, owner filtering, and provider-failure retry checks before rollback. HTTP tests use a test-only identity fixture; the deployed Clerk guard is unchanged. Provider requests are stubbed; no actual learner notification was sent.

Database tests cover atomic draft/outbox commits and rollback, duplicate Apply, stale writes, notification dedupe/retries/dead-letter, worker lease recovery, quiet-hour retry safety, accepted-device checkpoints, restart uncertainty, and restored delivery telemetry. Pagination tests traverse 1,205 rows with no duplicates, literal wildcard search, aggregate counts, another account, invalid cursors/limits, and HTTP query validation.

Live authenticated HTTP acceptance on the deployed backend passed 14 checks with two disposable self-hosted Supabase Auth accounts (the existing supported auth path; no guard bypass): empty private trackers; draft persistence/version; reload/counts/exclusion; second-account read/update denial; one atomic confirmation reminder; explicit submitted confirmation/version increment; stale 409; idempotent reopen preserving submitted timestamp; private saved reflection/history; actual scheduled-worker inbox delivery and deep link; protected read state; suppression of a now-resolved confirmation reminder; saved outcome/filter/search; deletion. Both fixture accounts and their application, queue, notification, signal and profile rows were removed after the run. No external application was submitted and no real learner notification was sent.

Additional current checks: admin 25 tests across two suites, admin build and changed-file lint passed; web six focused suites/29 tests, typecheck and Vite bundle passed; backend six focused suites/63 tests passed followed by the final three-test application-creation suite after the legacy deadline-count fix. Earlier full suite counts above remain historical evidence.

The additional disposable Clerk browser account was stopped at the user’s request and deleted, along with its temporary key/password/ticket files. No Gmail inbox was opened or email alias created. The user signed into the existing production app instead; browser inspection confirmed two existing applications (one draft and one submitted) load correctly. Those existing records have not been edited.

Production browser acceptance completed in the user-provided signed-in Clerk session after activating the existing PWA update notice. The new confirmation dialog appeared for the existing draft. At a verified 430×932 viewport, its copy and controls fit correctly. Choosing “Review my applications” snoozed the prompt for 24 hours without changing the application status. The tracker loaded the same two existing records through the new paginated endpoint. Draft filtering showed only the draft; a unique search showed the recoverable no-results state; Clear filters restored both records. No existing status, note, reflection, notification read state, or application row was changed.

All six production mobile opportunity cards measured 206px at 430px width. Temporary browser viewport overrides were cleared after verification. The signed-in Applications page was left open. Screenshots: `output/verification/production-application-confirmation-mobile.png`, `output/verification/production-applications-mobile.png`, and `output/verification/production-dashboard-mobile-cards.png`.

The browser check confirms real Clerk loading, popup rendering/review/snooze, search/filter recovery and mobile widths. Actual confirmation writes, reflection persistence, notification delivery/read/deep-link payloads, deletion and account isolation were verified in the separate 14-check live API run before its disposable accounts were removed. React tests cover popup save/failure/return timing. No actual external opportunity application was submitted. Physical-device push permission and quiet-hour acceptance remain unverified; provider-failure/receipt/retry behavior is covered by automated tests.

## Follow-up recommendations

- Configure component watch paths in the existing Dokploy apps so web-only commits do not rebuild the unchanged API. The current server allows one concurrent build, and every app watches all paths. No build concurrency or watch settings were changed during this rollout.
- Keep a controlled Clerk test mailbox for repeatable browser acceptance. Local Clerk test identities are intentionally separate from production; they must not be accepted by weakening the live guard.
- Complete real-device push acceptance, including permission denial, quiet hours and resuming after an offline period. Server inbox delivery is already verified.
- Prioritize production dependency advisories: a fresh web `npm audit --omit=dev --json` identifies transitive `dompurify` (critical; affected <=3.4.16) and direct `zod` (high; affected <4.6.6), both with fixes available. Backend build output additionally reports nine production advisories, including six high severity. No forced upgrade was attempted during this tracking rollout; inspect affected call paths and validate compatible patched dependencies as a separate maintenance change.


## Dependency security and own-account push follow-up

The following is newer evidence than the recommendations above. No additional auth/test accounts or Docker commands were used in this follow-up. Existing application records were not edited. Local learner web and admin now run Vite 8.3.5 on 5173 and 5176, proxying the existing backend; all three ready checks return 200 with database up.

Full dependency audits (including development dependencies) now report zero vulnerabilities for API, learner web and admin, down from 43, 33 and 15. Compatible patches include DOMPurify, Zod, sanitize-html, multer, body-parser, follow-redirects, undici, Vite, Vitest, glob and minimatch. deepmerge has no published upstream fix: two identical MIT-licensed local backports use own-property writes to prevent prototype poisoning. The minimatch adapter delegates matching to patched upstream 11.0.4 and retains callable/default exports required by existing tools. Learner ESLint 9 removes the incompatible private glob 7 consumer. Original backend formatter/rule versions and admin react-hooks 7.0.1 are pinned to avoid unrelated policy changes.

Registry lock entries retain HTTPS URLs and integrity checksums. Clean npm ci installs pass for all three apps. npm 11.13.0 is explicit in manifests, affected CI jobs and existing server build definitions; frontend Nixpacks install overrides bootstrap that installer because Nixpacks ignores npm packageManager versions. No server, hostname, tunnel or local infrastructure was added.

Verification: 13 dependency security regressions pass; API focused notification/auth/upload/content checks pass 82 tests across 9 suites; web push/tracking checks pass 37 tests across 6 suites; admin checks pass 25 tests across 2 suites. API, learner and admin builds pass; learner typecheck and full learner/admin lint pass. Backend lint compatibility was restored and two existing SEO files were formatted; SEO tests pass 17 tests across 3 suites. Final backend lint and release status are recorded below when complete.

Push acceptance used only the user's existing signed-in production Clerk account, matched to its canonical server identity before sending. Browser permission/subscription succeeded. The live queue accepted one browser push, kept exactly one accepted-device receipt across retries, and did not resend the browser delivery when iPhone delivery failed. The own-account inbox showed “Edutu push check”; opening it navigated to Applications and persisted its read state. Other pre-existing unread items and application rows were untouched. Screenshot: output/verification/own-account-push-inbox.png. Actual Mac banner visibility still needs user confirmation.

The existing worker also passed own-account quiet-hour acceptance: one routine check was budget-suppressed, then a system check with normal quiet-hour enforcement was deferred once with zero sends/accepted receipts. Previous quiet-hour values were restored in finally, diagnostic inbox items were marked read, and only the diagnostic deferred jobs were removed to prevent later alerts.

Two existing iOS registrations failed with InvalidCredentials. Expo's precise diagnosis is missing APNs credentials for the existing com.tegm.edutuios app in @edutu/hanaedutu. Read-only EAS inspection confirmed no push key set for that existing project/account. No new key/account was created and no mobile source changed. The Apple Developer sign-in page is open for the user to authenticate. The Mac is currently locked, so Apple credential setup and physical Mac/iPhone display acceptance remain blocked on user action. The existing failed check can be retried after APNs setup while preserving its accepted browser receipt.


### 4 November release and push acceptance update

Commit d5b63185 is deployed through the existing Dokploy apps: API Done (6m39s), learner Done (4m17s), admin Done (3m22s). Public ready returns200/databaseup. Live learner main bundle is /assets/index-Dlg5vBvO.js; admin is /assets/index-DPlMo2vd.js. Proof: output/verification/security-web-deployed.png and security-admin-deployed.png. No manual duplicate deploy was queued. GitHub architecture and SEO gates passed; core web/admin jobs passed. Broader CI exposed payment/voice advisories and unrelated/mobile test failures, tracked separately below.

The owner initially saw no Mac banner. Native macOS settings showed Google Chrome notifications Off. Enabled that application's notification switch, then queued exactly one new own-account system check, with bypassQuietHours only on that explicitly requested diagnostic payload. Browser accepted receipt count remained1 across the separate missing-iOS-credential retries. The owner explicitly confirmed “Yes, it appeared” and “Yes, Applications opened.” Physical Mac display and deep-link acceptance therefore pass. The server opened_at field remains unset for this diagnostic; engagement telemetry is still an open verification gap even though the visible route worked. No telemetry timestamp was manually fabricated.

At the owner's request, Apple setup was deferred and Android/Play Store was prioritized. The existing active Play internal track com.edutu.com / versioncode5 is available; the owner is already in its selected tester email list. Its existing installation URL is https://play.google.com/apps/internaltest/4699527667199538630. No tester list, Play release, account, signing key or app registration was changed. The owner had not installed the Android app; installation/sign-in was requested and is pending.

EAS read-only inspection on the existing @edutu/hanaedutu app shows no FCMV1 key assigned, and selecting an existing key confirms none are stored anywhere in that EAS account. The native Firebase client config belongs to project edutu-mobile / sender779168587758, not the separate billing project edutu-3. Neither public google-services.json file is a server credential. No new service-account key or account was generated. Browser control became unavailable mid-turn, so the Firebase credential connection cannot currently be completed through the authenticated Google console. Android physical push acceptance remains incomplete.

Payment and voice follow-up changes patch Next15.5.28, Zod4.6.7 and Vitest4.1.12. Payment uses the same minimatch compatibility adapter and pinned installer; fresh-lock checksums and a clean npmci passed. Both full audits are0. Payment lint/typecheck/build and8tests pass. Voice build and29tests pass. Root dependency security regressions now15pass. The backend test fixture clock is frozen to its intended September2026 date and the chunked-body test awaits its ephemeral listener before streaming. All261backend suites/2636tests and4E2Esuites/12tests pass. The initial single-process full suite exhausted this Mac's default JavaScript heap; rerunning with two512MB-recycled workers passed the whole suite.

A separate mobile audit identifies additional findings in the existing SDK57/RN0.86 dependency tree. The existing high/critical policy currently blocks decode-uri-component, node-forge, re2js and Zod advisories; an existing scoped node-forge exception was retained. No exception was added or extended and no forced Expo downgrade/major SDK upgrade was performed. Mobile compatibility review is in progress; do not describe the entire workspace as vulnerability-free.


### Mobile security follow-up verification

Platform follow-up38670eb7 was pushed separately, containing the reviewed payment/voice patches and backend test-harness fixes. New CI confirms only the existing mobile test suites and mobile advisory policy failed on that revision; platform checks passed. Mobile follow-upead19a1f contains only the Android channel-order fix, its regression tests, four dependency overrides, exact-version/idempotent decoder interop postinstall patch, and CI compatibility guard. Other existing mobile changes remain unstaged.

A clean mobile npmci initially failed after the machine/network interruption. The retry completed1560packages; project postinstall was then run explicitly (the controlled install used ignore-scripts). Installed on-disk versions were checked: decode-uri-component0.5.1, node-forge1.4.3, re2js2.9.1, Zod4.6.7. The original stale on-disk decoder reproduced a stack overflow on malformed percent-encoded input; after clean installation and the callable default shim, that bounded child-process regression passes. The Expo CLI's actual plugin/MCP schema consumers pass valid, invalid-type, invalid-command and strict unknown-field checks. No SDK upgrade or exception changes were made.

Mobile high/critical policy passes with no accepted exceptions. The full mobile audit still contains68lower-severity findings (61moderate,7low), principally the existing framework/toolchain graph; do not call this a zero-vulnerability mobile release. Root backend/web/admin/payment/voice audits are zero.

Mobile validation: dependency compatibility2tests pass; focused push/shell/profile4suites31tests pass on a repeat after removing heavy concurrent load (the first profile run timed out under the concurrent bundle/lint workload). Typecheck and changed-file lint pass. Full mobile lint is blocked by the existing untracked hooks/useAnimatedValue.ts React refs finding; that file was not edited or staged by this task. Offline Android JavaScript export succeeds at /tmp/edutu-mobile-security-export (13MB bundle). The export was a verification artifact, not uploaded as a Play release or OTA update. The existing deployed Play internal binary has not been replaced.

The owner attempted the test with nigeriatop100@gmail.com, which was absent from the selected3-address tester list previously inspected. The owner added that existing address manually after computer-use became unavailable. The owner then reported the same unavailable/link error. Adding the account is not sufficient proof of successful enrollment/installation; the exact error URL and whether it fails before or after enrollment were requested. Google documents that an internal test can use a temporary unreviewed app name before its first review; that label alone is not an installation diagnosis.

No Android physical delivery was claimed. FCM credential setup remains blocked on access to the existing Firebase project, and computer-use controls remain unavailable in this chat. No service-account key, new test account, native app registration, new infrastructure, or Docker command was created/run.


### Installer consistency and Play enrollment stage

Fresh CI for ead19a1f passed the complete platform security job, including mobile clean install, decoder compatibility and high/critical policy under npm11.13.0. All backend/web/admin/payment/voice checks passed. The three dedicated mobile jobs still used npm10 and failed during npmci with missing optional peer entries (utf-8-validate5.0.10/typescript5.9.3). Follow-up02e1b1df pins npm11.13.0 before those three installs and documents the same requirement in mobile engines/packageManager. Its EAS pre-install hook selects that installer before the ordinary dependency install. The dependency graph is unchanged; only root installer metadata changed in the lock. npm11ci dry-run and YAML parsing pass; independent review found no P0–P2 issue. This does not claim that Play Store received a new binary.

The owner clarified that the Play link did display Become a tester, and they accepted enrollment; the error appears when proceeding to the Play download/listing. Therefore enrollment succeeds, while listing/device download availability remains unresolved. The exact download URL, Android model/version and currently selected Play Store account were requested; browser controls remain absent. Do not conflate the normal temporary unreviewed name with a confirmed cause of the download error.


The owner subsequently confirmed the Google Play link is now working. Enrollment/download access is considered user-confirmed after the existing tester email was added; no new Google account or Play release was created. Android app installation/sign-in/permission readiness was requested. The canonical existing Edutu owner account still has only2iOS/1web registrations at the last server check; no Android token is registered yet.


Latest CI02e1b1df confirms all17jobs completed, with16passing including every security audit, mobile lint/typecheck and backendproductionE2E/build. The only failing job is Mobile Tests; its specific failures are inspected before attributing them to the known baseline. No installer failure remains.


The latest3CIassertion failures were confirmed stale fixtures: communityAbout expected an open CTA with a now-expired fixed November2026 opportunity; ScreenState expected a failed request to imply offline. Follow-upbe0f2f74 changes only those2testfiles: a90-day-future fixture, explicitclosed-CTA test, correct network-error expectation and explicitoffline recovery cases. Productioncode is unchanged. The2focused suites/24tests andlintpass; independent review found noP0-P2issues.

A full local mobile run (including the existing unstaged/untracked feature work) ran139suites/944tests:136suites/939tests passed;5failures remain in goals/engagement workflows affected by the existing ongoing worktree changes. Those files were preserved and not staged by this maintenance task. The clean committed CI baseline previously failed only the3fixtureassertions now corrected; freshCI verifies the committed snapshot separately.


Fresh CI41862109921 for be0f2f74 finished SUCCESS. This confirms the clean committed baseline after the mobile fixture corrections. The additional local worktree workflow failures remain separately documented.


## 2026-11-04 Android installed-build diagnosis and setup prompt

- User confirmed Play installation works, app login is `my.edutu@gmail.com`, and toggling push off/on appeared successful. No Android push registration exists on the canonical production profile; do not send browser/iOS diagnostics and report Android success.
- Inspected the actual existing EAS store build 5 AAB (`ec841536-7bd0-4c00-9881-c03ea8b568b4`, SDK 56, runtime `1.0.0`). Its `base/assets/app.config` resolves API to `https://edutu-platform.onrender.com/` and Supabase to the legacy hosted project. The binary cannot exercise current own-server notification fixes.
- Existing EAS production configuration now resolves API `https://backend.edutu.org`, Supabase `https://supabase.edutu.org`, live Clerk publishable key, SDK57 and runtime `1.0.0-sdk57`. Native runtime differs: prepare a new Android AAB; do not OTA SDK57 code onto the SDK56 runtime. No new server/tunnel/project/account.
- Added explicit notification setup after first-run tour, with Enable notifications / Review settings / Not now. Defers promotional overlay; preserves email choices and quiet hours. Manual settings and contextual opt-ins now require server acknowledgement and show a failure instead of claiming success. Background registration remains quiet; manual retries bypass background cooldown.
- Added production build guard against retired API/Supabase hosts and development Clerk keys. Four focused Jest suites / 34 tests pass; typecheck and changed-file lint pass; four Node dependency/release regression tests pass. Wider local engagement tests still have an unrelated billing failure from existing dirty work.
- Android FCM v1 credential is still absent from the existing Expo account. Firebase project `edutu-mobile` is the matching project; do not reuse unrelated billing project credentials. No new private key generated/uploaded. User says browser is back; tool discovery still exposes no browser/computer-control tool in this session.
- Android banner/tap end-to-end verification remains pending updated Play build installation + FCM credential. Browser OS banner and Applications click were previously user-confirmed; browser opened_at telemetry remains a separate unverified gap.

- Source fixes committed/pushed as `e6023a77` + `a7918759`. Reviewer found and verified the need for visible guidance after denied contextual permission; regression added. Final focused suite count: 4 suites / 35 tests passing, plus 4 Node checks; local clean source snapshot also typechecked and initial 34 tests passed before the final denied-permission regression.
- Existing EAS project Android store build **9**, `4a6ad8c5-6151-420e-8e68-257a61a52e5a`, started from the clean committed source archive with existing remote signing credentials and production environment. SDK57/runtime `1.0.0-sdk57`. Build does not include unrelated dirty API/billing/animation changes. First attempt failed locally on `/var` versus `/private/var` alias before a build was created; corrected physical path succeeded. Not submitted/released to Play yet.

- Independent mobile reviewer verified `a7918759`: no remaining P0–P2 findings; contextual opportunity suite13/13 passes. GitHub CI `41871906086` and architecture `41871906121` are running. EAS build9 is queued as of the latest check; no completed artifact or Play release claimed.

- Final committed-source CI `41871906086` and architecture governance `41871906121` both completed **success**. EAS build9 still queued. User action requested through async prompt because no browser-control tool is exposed: download JSON for existing Firebase `edutu-mobile` (never paste key contents).


### External Chrome connection retry

Found the installed official Chrome integration under `~/.codex/plugins/cache/openai-bundled/chrome/26.1029.61003/` even though it was absent from the skill catalog and direct browser tool list. Its skills directory is empty. Read the packaged browser safety, confirmations, API-use and Chrome troubleshooting docs; loaded the public `setupBrowserRuntime` entry point through the available Node REPL. The runtime returns the documented Agent interface (`browsers`, `documentation`). Its `browsers.list()` explicitly failed: **Local browser use is disabled in Work settings**. This is the concrete session policy blocker, rather than evidence that Chrome itself is not running. No CDP/AppleScript workaround or settings override attempted. Asked the user to enable local browser use in Work settings. The earlier claim that no integration could be used was based on incomplete discovery; corrected with this actual runtime result. Build9 moved to IN_PROGRESS at17:37:58UTC.


### Build9 completed and actual artifact verified

- EAS build `4a6ad8c5-6151-420e-8e68-257a61a52e5a` finished successfully at2026-11-04T17:56:31UTC. Downloaded109MiB AAB to `/Users/MAC/Downloads/Edutu-Android-9.aab` (0600), SHA256 `dd71a90ff13baa67262fabdab04f43b26a8ace08f504c025c2edd5ed5731531d`. Node fetch succeeded; Python downloader was refused403. EAS build:download downloaded the archive but failed its installable-app detection, as expected for a store AAB. No new build triggered.
- Verified actual `base/assets/app.config`: Android packagecom.edutu.com; APIhttps://backend.edutu.org; Supabasehttps://supabase.edutu.org; live Clerk key; public Supabase JWT roleanon; SDK57/runtime1.0.0-sdk57. Hermes bundle contains new first-run notification setup. Native manifest includes POST_NOTIFICATIONS; native Firebase resources match projectedutu-mobile and sender779168587758.
- Not submitted or published to Google Play. FCM credential and physical-device banner/tap checks remain pending.
- User could not find the internal-label Work setting. Official OpenAI help documents Settings > Browser (bundled plugin enablement), Settings > Computer Use > Google Chrome, and selecting Chrome through the composer @-mention menu. Opened documented codex://settings/browser-use. User confirmed Browser plugin already enabled; runtime still returned “Local browser use is disabled in Work settings.” Do not reinstall or override permission flags. Next try explicit Chrome selection for this chat; official troubleshooting also documents a fresh chat to clear session state if needed.


### Explicit Chrome mention still rejected

User confirmed Browser plugin enabled and sent explicit @Chrome for familychrome. The existing official runtime still returns “Local browser use is disabled in Work settings” on browsers.list(), before tabs can be read. No permission override, CDP fallback, or new account. Official browser-extension troubleshooting documents a fresh chat to clear chat-specific connection state.

Continuation: retain own server/no Docker/no test accounts. Source a7918759 pushed; CI41871906086 + architecture41871906121 success. EAS build9 (4a6ad8c5-6151-420e-8e68-257a61a52e5a) FINISHED; verified AAB at /Users/MAC/Downloads/Edutu-Android-9.aab, SHA256 dd71a90ff13baa67262fabdab04f43b26a8ace08f504c025c2edd5ed5731531d. Actual artifact uses backend.edutu.org, supabase.edutu.org, live Clerk, public anon role, SDK57/runtime1.0.0-sdk57, new setup prompt and Android notification permission; native Firebaseproject edutu-mobile/sender779168587758. Not submitted/released to Play. Remaining: connect existing Firebaseedutu-mobile FCMv1 credentials to Expo@edutu/hanaedutu, publish prepared AAB to existing internal track, user updates, confirm own-account Android registration then send/verify receipt/banner/Applications tap. Account my.edutu@gmail.com, canonical9d199deb-8800-4b2f-afa9-b9f1bf2c389b; Android0 at last check. Browser banner/tap already user-confirmed; APNs deferred. Browser key creation requires action-time confirmation under packaged confirmations.md. Preserve unrelated dirty mobile API/billing/animation work.


## 6 November 2026: connection and existing-server blockers

User reconnected Chrome extension and explicitly requested Firebase connection, build9 internal publication and own-account/server push check (no Docker or test accounts). Three CUA attempts (all-surface inventory, exact Firebase tab with previous Edutu browser id4, exact Firebase tab with browser namechrome) each timed out around31seconds and reset the CUA kernel before any UI state was returned. Official read-only Chrome diagnostics confirm Chrome running, extension installed/enabled, native-host manifest correct. No UI control fallback, permission override, credential creation or Play publication attempted. Requested restart of ChatGPT/Codex desktop app, leaving Edutu Chrome profile open.

New existing-server incident: backend.edutu.org/health/ready returns503, database down/query_failed in6ms; HTTP requestidfe39c2d9-4534-4d01-b746-bf4b4800b4b0 at2026-11-06T10:11:00UTC. Supabase management SELECT1 using existing ignored server credential returns400 EAI_AGAIN: getaddrinfo EAI_AGAIN db. Supabase REST zero-row profiles query returns503 PGRST002 (could not query database for schema cache). Learner frontend200 and console.edutu.org200. These show an internal existing-server database connectivity/DNS failure, not simply a Firebase credential problem. No server changes made; no existing SSH alias/deployment environment credential was found in the scoped checks. Inspect existing Supabase database service and network configuration in Dokploy after browser recovery; do not expose a database port, create a tunnel or run Docker.

Build9 remains the verified existing artifact at /Users/MAC/Downloads/Edutu-Android-9.aab (SHA256dd71a90ff13baa67262fabdab04f43b26a8ace08f504c025c2edd5ed5731531d). It has not been published in this task. Firebase credential setup and physical Android delivery/tap verification remain uncompleted. Preserve all unrelated dirty source files.
