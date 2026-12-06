# Edutu Auto Apply staging handoff

## 6 December 2026 staging verification

### Staging queue improvement

Dokploy acceptance container `c9aca62ade5c` ran the bounded worker batch from `23c49042` and exited 0. Each worker tick may drain four sequentially leased preparations. Both benchmark runs used 100 fictional learners, a 15-second worker interval, eight-second mobile polling, and a 1.5 CPU limit.

| Hosted metric | Previous | Batched worker |
| --- | ---: | ---: |
| Learners reaching manual handoff | 100 | 100 |
| Total run time | 50m 24s | 13m 05s |
| Median admission to handoff | 24m 59s | 6m 27s |
| 95th percentile admission to handoff | 46m 55s | 11m 24s |
| Automated provider writes | 0 | 0 |

The batched run recorded 4,598 status reads, 112 start retries, 33 transient verification 503s, and two transient preparation 503s. Chromium remained connected. Peak container memory was 835 MiB with zero out-of-memory kills. These are measurements on one synthetic staging fixture.

The temporary HTTPS gateway accepted the Mac’s single IPv4 address for the simulator rehearsal. A new fictional attempt, `a5ce543d-bf6d-4247-96ac-5ee76c4dc6dc`, selected **Practice Materials CV**, reached the protective-coating question at version 3 and queued one action notification. The earlier completed attempt below is separate.

Dokploy subsequently rebuilt the staging API from the staging release and reported a successful image build. The restricted gateway returned HTTP 200 with `status=ready` and 23 seconds of uptime after rollout. The mobile route helper resolved the fresh simulator payload to `/auto-apply/a5ce543d-bf6d-4247-96ac-5ee76c4dc6dc?notice=3`. The staging simulator launched, but its controls timed out and the Mac restarted with very little free disk space. An actual tap, on-device answer, and browser handoff for this attempt still need verification. Resume with the existing question. The dedicated simulator bundle contains the staging API and data URLs.

### Deployment

Dokploy deployed `d45897a3` to the staging API and sandboxed Chromium adapter. API container `c1fb6dcee46a` returned HTTP 200 for readiness. The adapter passed its health check. Its retired submission endpoint returned HTTP 409 to an authenticated empty request. The separately tested mobile source is `dde3a6f9`.

The staging API and Chromium adapter stayed in standby for other learners. The test process enabled only the fictional learner and listing. After the rehearsal the temporary practice listeners closed and the normal adapter remained healthy. The mobile changes are on the staging branch. The simulator still has the 2 December build.

### Saved CV, live drafting and learner review

The release rehearsal called the deployed Nest controller and worker inside the staging API container using Edutu’s own practice fellowship and the saved fictional **Practice Materials CV**. Attempt `0ac579a1-0432-4b42-851f-5505ff85ca15` paused at version 3 to ask “Which protective coating would you like to research?” Staging queued one in-app and push notification. The mobile handler resolved its payload to `/auto-apply/0ac579a1-0432-4b42-851f-5505ff85ca15?notice=3`.

After the learner answered, OpenAI `gpt-4.1-mini` drafted a 674-character statement. The usage log recorded 454 input tokens and 112 output tokens. The learner’s edit persisted at version 7. Entering browser handoff returned the practice URL and left the attempt in `needs_review`, the application in `draft`, the submission timestamp empty and the receipt empty. The sandbox recorded zero provider writes. Sandboxed Chromium displayed all four fields on the private copy of the practice form. Its response matched the staging gateway’s form byte for byte.

The staging database now accepts JPEG and PNG in its existing private CV bucket. A separate fictional call verified that both AI usage records receive provider-reported token counts after applying the missing `token_source` column migration.

### iPhone notification and public browser handoff

The live notification dispatcher completed both jobs. The fictional learner’s inbox contained exactly one answer request at version 3 and one review request at version 6. The dispatcher recorded one recipient and one inbox insertion for each. It deferred push delivery during quiet hours. The fictional account had zero registered push devices.

The iOS 26.5 simulator accepted an injected copy of the queued payload. SpringBoard saved notification `E3C9-6443` with alert content. A separate React Native screen test replayed that payload against a simulated API response. It displayed the protective-coating question and addressed the answer to the correct attempt at version 3. The simulator gateway returned HTTP 403 for this Mac, so the signed-in screen opening the live question and the learner opening the public practice form remain unverified. Actual APNs delivery to a physical iPhone was deferred at the operator’s request.

The temporary simulator gateway was stopped after testing and exited with code 0. To repeat the signed-in tap and public handoff, the gateway must allow the test Mac’s current address while the alert is still actionable. Its existing access rule was preserved.

### Hosted load test with 100 fictional learners

All 100 learners reached the browser-handoff state in 50 minutes 24 seconds. Each selected a synthetic CV, answered a missing question and entered review with one allowance charge. The isolated fixture generated the drafts for this cohort. The separate single-learner rehearsal above used live OpenAI. Dokploy runner `de4c79b44c32` exited with code 0. [Staging acceptance service](https://console.edutu.org/dashboard/project/r0MTR0iWP-ZKSfLuq7E7X/environment/pOTw_lb6cKU2OyCRTh67d/services/compose/X0ZbD0as_GyO86jnKVO4x?tab=containers)

| Measurement | Observed result |
| --- | --- |
| Arrival pattern | 10 learners every 6 seconds, 15-second worker interval and 8-second client polls |
| Admission | Median 2.62 seconds, 95th percentile 6.52 seconds, 10 admission retries across the cohort |
| Admission to handoff | Median 24 minutes 59 seconds, 95th percentile 46 minutes 55 seconds, maximum 49 minutes 27 seconds |
| Provider activity | 0 applicants created, 0 writes, 0 duplicates |
| Runner health | Chromium stayed connected, peak container memory 591.5 MiB, 0 out-of-memory kills |

A separate local diagnostic on the Mac reached 80 handoffs before Chromium disconnected at 516 seconds. The local fixture used a one-second worker interval and recorded zero writes. The hosted result above uses the staging interval.

## Historical checks through 1 December 2026

Updated 1 December 2026. The current release policy reserves final submission for the learner on the provider website. Verify that the learner can review and edit, open the correct provider page, and explicitly record their own submission. The acceptance check must see zero automated writes to the provider. The receipt and load results below are historical evidence from the earlier policy.

## Auto Apply v2 staging release

Use the API, adapter and mobile staging branches. Apply the API migration `20261127084000_auto_apply_v2_alerts.sql` to the isolated staging database. It changes the action-notification trigger and adds a partial unique index limited to new v2 alerts. Check a synthetic transition to a missing document or exhausted provider retries, verify one queued alert with the correct attempt link, and ensure ordinary review edits stay quiet.

Dokploy deployed API and adapter revision `0a6e0f69`. The API returned HTTP 200 for readiness. The hosted worker returned HTTP 200 for health and 409 for a credentialed, empty call to the retired submission endpoint. The staging database received the v2 alert migration. A transaction-scoped test against an Edutu-owned practice listing generated one push/in-app queue item for an exhausted provider retry, verified its attempt URL, then rolled the test alert back.

The deployed worker produced a 352-character statement using live OpenAI `gpt-4.1-mini`, referencing the fictional learner's comparison of steel samples in saltwater. This test used an in-memory fictional job and simulated provider responses. It reached review and sent nothing to a provider. The mobile staging source is `26dc3e06`. Physical notification delivery on this version remains unverified.

The local handoff rehearsal used 100 synthetic learners, a one-second worker tick and eight-second client polling. All 100 reached handoff in 362 seconds overall with zero provider writes. From admission, median handoff time was 181 seconds and the 95th percentile was 264 seconds. The run encountered 250 admission retries. It exercises the hosted-service interfaces on loopback and uses fixture-generated statements. The separate browser smoke tests cover answer reuse and explicit conflict resolution.

## 1 December hosted practice application

The operator authorized one fictional submission to an Edutu-owned staging opportunity. The exercise invoked the deployed Nest controller and worker from the staging API container. It used the staging database, a private browser adapter listener, and a temporary Edutu form bound to loopback inside the adapter container. Mobile sign-in and the public opportunity page were outside this run.

| Record | Verified value |
| --- | --- |
| Listing | Edutu Materials Research Fellowship · Staging practice, `1bd5c95f-9d23-44ff-852e-cc631d9b6301` |
| Attempt | `0d2ecbbd-e25e-4c9a-a5c5-bd7d37ab2795` |
| Receipt | `EDUTU-PRACTICE-278feab3-880d-43bf-8e63-16cc74a48f65` |
| Receiver | Accepted one 5,604-byte PDF at `2026-12-01T09:09:51.524Z`. The received statement and the approved edit had the same SHA-256 digest, `e7e890e9ac3aa8b2fbfd85ff09cc37aa8f5a0732a174b9f1b6e2f7f1212535ac`. |
| Tracker | One attempt, `submitted`, with `manuallySubmitted=false` and the receiver's receipt. |

The first saved-CV lookup returned PostgREST `PGRST205` because the staging database lacked `public.user_cvs`. The practice run installed the template and saved-CV table definitions compatible with the staging text profile keys, enabled row-level security, and refreshed the PostgREST schema cache. Include the CV schema when provisioning a fresh staging database and verify the saved-CV list through the API.

The learner selected **Practice Materials CV**, answered the missing research-area question and reviewed an AI-generated statement. The deployment recorded a successful `docs.sop` call to OpenAI `gpt-4.1-mini`. Review removed an unsupported degree claim before approval. The worker submitted the approved revision. The practice listener was time-limited and the catalog URL is a test identifier.

The iOS simulator accepted an injected alert into Notification Center. The cold-start notification routing test passed separately. Xcode reported the paired physical iPhone 14 Pro Max offline on 1 December, and EAS listed zero iOS builds under the staging device profile. Physical delivery and the tap into the exact attempt still need verification with a signed staging build.

## Deployment inventory

The services below are in the [`auto-apply-staging` environment of the existing `edutu` Dokploy project](https://console.edutu.org/dashboard/project/r0MTR0iWP-ZKSfLuq7E7X/environment/pOTw_lb6cKU2OyCRTh67d).

| Service | Purpose and last verified state |
| --- | --- |
| Auto Apply Staging API | Service ID `9gzzWzlxzP8BuU_Jqbrmv`. Dokploy deployed revision `03c8b82d` to container `68cfe6e83e90`. Readiness returned HTTP 200 with the database up and OpenAI configured. The 1 December practice run used the deployed controller and the private staging adapter. The learner and listing were enabled only for the test process. |
| Auto Apply Staging Adapter | Service ID `5yRB9U6esp25gzeFFkBAO`. Dokploy deployed `43ed6638`. The TLS initializer `028fca5e99a7` exited 0 and worker `9226c25719ed` was healthy with sandbox-enabled Chromium, private TLS, and standby mapping. |
| Auto Apply Synthetic Acceptance | Hosted 100-learner replay `cfa40d9d` in runner `06eb05f9d900` exited 0 with 100 confirmed receipts and zero duplicate writes at the 15-second production worker cadence. |
| Auto Apply Staging Worker | Earlier standalone service. Its container exited with a Chromium sandbox error. Use the staging Compose adapter for the hosted test. |
| Auto Apply Staging Supabase | Service ID `IfvUKo6mvnVeSSVKm6BId`. PostgreSQL, Auth, REST, Storage, and the gateway are healthy. The services use staging-only named volumes, a private network, and no published ports or domains. The API database has the verified Edutu schema and a private `cv-files` bucket. |

- **API and adapter source** is [`paul/auto-apply-dokploy-staging`](https://github.com/paullight1/edutu_platform/tree/paul/auto-apply-dokploy-staging). The earlier hosted candidate was `7f945ec3`. The branch also carries the synthetic load test and worker fixes documented below.
- **Mobile source** is [`paul/auto-apply-device-staging` at `c84ec677`](https://github.com/paullight1/edutu_platform/commit/c84ec677b9f74baa8d9b1a190a1a68c2742b8d71). It has the `auto-apply-staging` internal device and `auto-apply-staging:simulator` EAS profiles. The published tree matches the locally tested mobile tree.
- **Private API–adapter network** is `edutu-auto-apply-staging-api`. Dokploy verified that it is an internal, attachable overlay. It is saved on the API and configured on the adapter as `AUTO_APPLY_STAGING_API_NETWORK`. The API's six private adapter endpoints are set, and both pilot lists are empty.
- **Worker standby** uses the internal overlay `edutu-auto-apply-staging-deny-egress` and the checked-in mapping under the reserved `.invalid` domain. The identical stage-only `AUTO_APPLY_PROVIDER_TOKEN` is saved in both services. The worker TLS private key lives in its named volume. The staging API has the public CA mounted at `/app/auto-apply-staging-ca.crt` with `NODE_EXTRA_CA_CERTS` pointing to it. Provider activation requires the approved mapping and filtered provider egress.
- **Private API–data network** is `edutu-auto-apply-staging-data`, an internal, attachable overlay. Dokploy deployed `dbf6f5dc` with PostgreSQL at `edutu-postgres-staging.internal:5432` and the Supabase gateway at `supabase-staging.internal:8000`. Both attachments, all five container health states, and persistence of the Edutu schema and private CV bucket were verified after redeploy. The API has the network saved and is configured with the staging database URL and Supabase service key. The adapter stays on its separate network.

## Earlier verification under the automatic-submission policy

- The local API went through the browser worker's HTTPS listener with Chromium sandboxing enabled. It selected one of two fake CVs, answered a prompt, edited a draft, rejected stale approval, approved the current version once, and received `SIMULATOR-CV-f008d200`. The simulator fixtures provide synthetic drafts and receipts.
- iPhone simulator journeys covered first-use setup, a supporting PDF upload, a returning learner, background progress, Pause and Resume, review, and notification links to the correct attempt. Simulator-injected push and Live Activity links exercised navigation. Physical APNs delivery remains pending.
- Targeted verification passed for 147 backend tests, 127 mobile tests, three mobile release configuration tests, and TypeScript. The Applied tracker distinguishes a learner-recorded submission from a provider-confirmed receipt.
- The adapter supports explicitly mapped forms. Google Forms support and a provider-approved live sandbox run remain unverified. Earlier staging checks found the API runtime still lacked staging database, Clerk, and OpenAI settings. A local live OpenAI attempt returned a quota or credit error. Check the actual OpenAI project and route during staging.

## Verify the learner handoff in staging

1. Use an Edutu-owned test listing, a fictional learner and a synthetic CV. Keep the staging API, database, adapter and Clerk configuration isolated.
2. Release the read-only adapter first. An authenticated call to the retired submission endpoint must return HTTP 409. Deploy the API and worker, then check readiness and the preparation mapping before enabling a staging learner.
3. From the staging app, select the CV, answer a missing field, review the draft and edit an answer. Open the provider link and return to Edutu. The draft should still be pending and the test form should have received zero submissions. Record an application in the tracker only after the learner explicitly confirms sending it.
4. Use the separate synthetic cohort to measure queue times, retries and handoffs. Check zero automated provider writes. Check push delivery separately on a signed staging build and verify the notification opens the exact attempt.

## 28 November staging recheck

| Gate | Evidence |
| --- | --- |
| Pinned API and mobile sources | The source recheck used the published API at `e052fdd6` and mobile at `c84ec677`. The files used for the recheck came from the published code and were extracted outside the shared checkout. |
| API behavior | 132 focused tests passed across Auto Apply controller, admin, worker, activity, and notification services. The API build TypeScript check passed. |
| Synthetic receipt | Published staging acceptance script, local PostgreSQL, and HTTPS adapter with Chromium sandboxing enabled. The selected research CV, missing answer and in-app notification link, edited draft, stale approval rejection, one provider-fixture write, and one allowance charge were verified. Synthetic receipt `SIMULATOR-CV-83d67bdb`. |
| Allowance and recovery | The browser-backed quota fixture passed the three-run limit, concurrent and duplicate starts, admin override, simulated paid entitlement, and UTC reset checks. An expired provider session paused before any portal write and resumed the same attempt. Post-approval pause returned to review and restored edits. Preflight blocked an unmapped required field before charging. Incomplete submit settings preserved the attempt and used no allowance until restored. |
| Submission and drafting recovery | Disabling the pilot blocked new starts and recovered an existing receipt without a second write. An interruption after the first POST of a multi-page form left the attempt unresolved and blocked replay. Entering provider-site submission mode preserved the draft and blocked Edutu approval until the learner switched back. A learner-recorded submission completed the original attempt and tracker without a second write. After a simulated drafting outage, one retry resumed the original attempt and reached review without another allowance charge. |
| Notification preference | Android fixture verified that disabling push preserved the in-app prompt and re-enabling it resumed progress delivery without rebinding. Expo transport was simulated. |
| Mobile build and tests | 132 tests passed across seven focused mobile suites, three release configuration tests passed separately, and mobile TypeScript passed. EAS returned no iOS builds for profile `auto-apply-staging`, and the device listing returned no Apple teams for account `edutu`. Shared EAS preview still uses a live Clerk publishable key. Xcode listed the paired iPhone 14 Pro Max as unavailable. |
| Hosted load and receipt | Dokploy completed 100 synthetic receipts with zero duplicates. One authorized external provider submission and receipt are still pending. |

The isolated staging database overrides `docs.sop` to OpenAI `gpt-4.1-mini` and uses `OPENAI_API_KEY` from Dokploy. On 29 November, Dokploy redeployed `03c8b82d` to API container `68cfe6e83e90`. Readiness returned HTTP 200 with PostgreSQL up and OpenAI configured. The deployed `AiService` ran one `docs.sop` request with a fictional fellowship and a fictional corrosion-testing class project using the Auto Apply statement JSON schema. The response reported provider `openai`, model `gpt-4.1-mini`, 196 tokens, and a valid 362-character draft grounded in the supplied facts. The smoke exited 0. It exercised drafting directly from the deployed API container without creating or submitting a provider application.

Run the fictional Auto Apply journey until its generated draft reaches review. Then run this read-only query in the staging database. Match the timestamp to the test window and confirm `provider = 'openai'`, `status = 'success'`, and `content_sampled = false`. The source marker identifies the Auto Apply worker request and excludes the admin route test. The query returns no learner content or credentials.

```sql
select created_at, provider, model, status,
       coalesce(request_metadata ? 'sampledContent', false) as content_sampled
from public.ai_usage_logs
where feature = 'docs.sop'
  and request_metadata ->> 'source' = 'auto-apply'
order by created_at desc
limit 5;
```

The sandbox owner needs to supply the exact approved form URL, approval reference for one fictional submission, and the matching Edutu staging listing ID or enough information to create it. Install the stage-only `DATABASE_URL`, `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `CLERK_SECRET_KEY`, and funded `OPENAI_API_KEY` under **Auto Apply Staging API → Environment → Environment Settings**, or identify existing staging secrets by reference. Confirm the test Clerk issuer and learner. The connected Edutu Supabase account showed no active staging project. Keep keys and database passwords in the staging secret stores.

The Dokploy API uses `NODE_ENV=production`, so its startup checks also require a stage-only `API_KEY_PEPPER` of at least 16 characters and an HTTPS Clerk issuer lock. Set `CLERK_ISSUER_URL` to the exact issuer of the isolated Clerk Development instance and use its matching `CLERK_PUBLISHABLE_KEY`. Set `CLERK_ALLOW_TEST_INSTANCE=true` only on this isolated staging API. The existing `supabase.edutu.org` endpoint is documented as production. Use a separate Supabase database and storage endpoint for this deployment.

For provider activation, the Compose host needs the approved mapping and a filtered egress network for the approved host. The API needs its mounted public CA and the same adapter token in Dokploy. Keep the pilot IDs empty until readiness and mapping verification pass. The iOS build needs the confirmed staging HTTPS API and Supabase endpoints, a staging Supabase public key, and a `pk_test_` Clerk publishable key in an isolated build configuration. Verify Apple signing and push credentials for the Edutu EAS project. The paired iPhone must be connected and unlocked for installation and the physical notification tap.

The published API runs preparation and approved submission on 15-second schedules, claiming at most one attempt per tick for each operation. A burst of 100 already-approved attempts takes at least 24 minutes 45 seconds from the first submission claim to the last on one API instance, even before adapter contention, receipt time, or retries. The local fixture polls every second. Use the deployed job cadence when measuring the staging pilot.

### Interrupted 100-learner local rehearsal

The loopback rehearsal used 100 fictional learners, one sandboxed Chromium instance, PostgreSQL, a synthetic drafting response, and a CV form with 150 ms of added portal latency. Ten waves of ten starts were spaced six seconds apart. All 100 were admitted by the 61-second sample after 45 HTTP 503 start retries. By the 145-second sample the worker had recorded 57 preparation deferrals and two submission deferrals.

Chromium disconnected during the run. The fixture had recorded three confirmed submissions and two unconfirmed attempts. The portal recorded three successful writes for three distinct fictional learners, with zero duplicate writes observed. A database snapshot showed that 16 failed attempts with no usable progress had restored their allowances and ten failed attempts with usable progress retained the charge. The Mac restarted before the timing percentiles and RSS summary were collected. The Compose runtime's restart, persistent receipt lookup, and recovery under replay need a separate hosted check.

### Completed 100-learner local rehearsal

The repeatable load fixture used the same loopback sandbox, one Chromium instance, ten waves of ten fictional learners, and synthetic drafting. It ran after the adapter change that waits for browser-context cleanup before sending a response. All 100 learners had a unique synthetic CV receipt and one allowance charge by **4 minutes 32 seconds**. The portal recorded 100 successful writes for 100 learners, with zero duplicates. Chromium remained connected.

| Metric | Result |
| --- | --- |
| Start admission | Median 1.15 seconds, p95 6.81 seconds, max 8.86 seconds |
| Admission to first question | Median 1 minute 45 seconds, p95 3 minutes 16 seconds, max 3 minutes 31 seconds |
| Approval to receipt | Median 2.03 seconds, p95 3.11 seconds, max 16.89 seconds |
| Retries and deferrals | 55 learner-start HTTP 503 retries. The adapter returned 16 verification, eight preparation, and four submission HTTP 503 responses. |
| Memory | Peak Node fixture RSS of 337 MiB. A separate host sample observed up to 771 MiB summed Chromium process RSS and 195 MiB summed PostgreSQL process RSS. Summed RSS can count shared memory more than once. |

The trial used a one-second local tick and did not measure hosted container memory. The production scheduler change was tested separately and makes preparation and submission share one 15-second schedule so both get a turn. To rerun the synthetic load test, set `AUTO_APPLY_TEST_LOAD_LEARNERS=100` on the isolated **Auto Apply Synthetic Acceptance** Compose job, or follow the local command in the [adapter runbook](../../edutu-web-app/scripts/auto-apply/README.md). Measure the real staging cadence separately before inviting learners.

### Hosted stress run and mobile-cadence replay

In Dokploy, **Auto Apply Synthetic Acceptance** was repointed to `paul/auto-apply-dokploy-staging`, with automatic deploys off and `AUTO_APPLY_TEST_LOAD_LEARNERS=100`. The build used the isolated Compose job with network mode `none`. The hosted one-second polling run at `d36ee152` ran in acceptance container `6c78f653832e` and exited with code 1 after the 12-minute cutoff. It admitted all 100 learners and completed **28 receipts**. There were 28 successful portal writes and zero duplicates. Chromium was still connected at the final sample.

- The hosted run logged 112 learner-start retries. The adapter returned 21 verification, 37 preparation, and two submission HTTP 503 responses.
- Admission p95 was 32.88 seconds for all 100 learners. First-question p95 was 11 minutes 1 second among the 29 learners who reached the question. Approval-to-receipt p95 was 36.58 seconds among the 28 completed learners. The latter two measurements describe completed steps only.
- The combined fixture had a 1.5 CPU quota and a 1.5 GiB memory limit. Dokploy observed about 151% CPU and 982 MiB memory in one sample. Peak Node-only RSS was about 366 MiB.
- The test now defaults to the mobile app's eight-second status interval. Locally, that driver completed 100 learners in **4 minutes 44 seconds**, with 100 unique receipts, one allowance charge per learner, 1,560 status reads, and zero duplicate writes. Its first-question p95 was 3 minutes 7 seconds.

The hosted mobile-cadence rerun started from `cba87352` in acceptance container `c9f0fb549267`. It reached the 720-second cutoff and exited with code 1. All 100 learners were admitted. It completed 29 unique receipts with zero duplicate writes and recorded 6,584 status reads and 288 start retries. Chromium stayed connected. Admission p95 was 43.72 seconds. First-question p95 was 10 minutes 15 seconds among the 31 learners who reached a question. Approval-to-receipt p95 was 50.27 seconds among the 29 completed learners. A live Linux cgroup sample showed 1,097 of 1,465 CPU periods throttled, a memory peak of about 1,001 MiB, and zero out-of-memory kills. Chromium processes led the CPU sample.

The acceptance image now uses the same Playwright-pinned headless Chromium installation as the staging adapter. The desktop fallback smoke completed two fictional applications in 26 seconds. In Dokploy, the two-learner smoke used sandboxed Chromium `156.0.8078.4` and acceptance container `24523e0661a5`. It produced two unique receipts in 37 seconds with zero duplicate writes and exited with code 0. Linux cgroup v2 reported a 1.5 CPU quota, 158 throttled periods out of 544, peak memory of about 490 MiB, and zero out-of-memory kills. This verifies the bundled browser and telemetry. Hosted capacity for 100 learners still needs a measured pass at the intended worker cadence.

The 100-learner replay with the pinned browser deployed `381d982d` to isolated acceptance container `bffe0fabe991`. It reached the cutoff at 721 seconds and exited with code 1. It admitted all 100 learners, recorded 64 unique receipts and zero duplicate writes, and measured about 589 MiB peak cgroup memory with zero out-of-memory kills. Chromium remained connected. There were 169 start retries and 5,448 status reads. Admission p95 was 17.61 seconds. First-question p95 was 10 minutes 55 seconds among 68 learners who reached a question. Approval-to-receipt p95 was 27.07 seconds among the 64 completed learners. Linux reported 3,140 throttled CPU periods out of 7,227 at the 1.5 CPU quota. The fixture used eight-second phone status polling and its one-second scheduler. This run measured the isolated fixture and the full capacity gate remains open.

For the next hosted replay, set these values only on **Auto Apply Synthetic Acceptance** and keep its network isolation and CPU/memory limits. The 90-minute observation window allows for 100 learners to queue through multiple preparation steps at the API's 15-second cadence. The harness reports actual timings and requires all 100 unique receipts, one allowance charge each, and zero duplicate portal writes to pass.

```dotenv
AUTO_APPLY_TEST_LOAD_LEARNERS=100
AUTO_APPLY_TEST_LOAD_POLL_MS=8000
AUTO_APPLY_TEST_LOAD_WORKER_TICK_MS=15000
AUTO_APPLY_TEST_LOAD_TIMEOUT_SECONDS=5400
```

The local two-learner smoke at the 15-second worker cadence and eight-second status polling completed in 83 seconds. It returned two unique receipts, one allowance charge per learner, and zero duplicate writes. Six preparation calls and two submission calls completed with Chromium connected.

The hosted cadence replay deployed `cfa40d9d` in acceptance container `06eb05f9d900` and exited 0 after **50 minutes 37 seconds**. It completed 100 confirmed applications and recorded 100 distinct portal writes with zero duplicates. The harness checked one allowance charge per learner. It ran at the 15-second worker interval and eight-second phone status interval. The sandboxed Chromium `156.0.8078.4` remained connected. Admission p95 was 8.77 seconds, first question p95 was 46 minutes 40 seconds, and approval-to-receipt p95 was 18.31 seconds. It logged 23 start retries and 17,746 status reads. The 1.5-CPU cgroup peaked at about 832 MiB and had zero out-of-memory kills. The run verifies completion capacity under this workload. The first-question queue wait is a usability limit for a simultaneous 100-learner burst.

### Staging environment provisioning

- The user confirmed `my-edutu's Org` for the isolated `edutu-auto-apply-staging` project. Creation in `eu-west-1` returned `PaymentRequiredException` because the organization has overdue invoices. A follow-up project listing confirmed creation did not leave a project behind. The organization owner needs to settle the invoices under **Billing → Invoices** before project creation can be retried.
- A self-hosted staging stack now runs in Dokploy, independently of the managed Supabase organization. Its source is [compose.staging-supabase.yaml](../../.dokploy/auto-apply/compose.staging-supabase.yaml). Dokploy tracks the staging branch with automatic deployments off. The PostgreSQL password, JWT secret, and staging API tokens are saved under **Auto Apply Staging Supabase → Environment**. On the new database, the three service roles were initialized with the stack's database password. Preserve these values while reusing its named volumes.
- The deployment from `79a91992` kept PostgreSQL container `cade860c54bf` and brought up Auth `20a0b83ce5d3`, REST `7ad656d38e1e`, Storage `c6472a73d35b`, and gateway `c32211c30a9d`. An internal PostgreSQL probe confirmed `auth.jwt()`, `auth.users`, and `storage.buckets`. Through the private gateway, the staging service role created a private test bucket and uploaded a fictional object. The anon token could not fetch it, a signed URL returned the same bytes, and cleanup removed the test object. Validate a complete Edutu schema baseline before connecting the staging API.
- Clerk Dashboard opened at its sign-in page. Once signed in to the Edutu workspace, create the separate `Edutu Auto Apply Staging` application and use its Development instance. Use test credentials for the fixture learner and staging clients.
- A fresh local PostgreSQL probe confirmed that `20251028081031_cv_storage_status.sql` expects `public.cv_records` to exist. A second replay loaded the checked-in `schema.sql` with local Auth and Storage metadata stubs, then stopped at `20260505000000_performance_indexes.sql` because `public.flashcard_reviews` was absent. Use a validated schema-only baseline and its migration history before applying release migrations to the new Supabase project. The local simulator's fixture schema was built for the acceptance harness.
- A follow-up local replay generated the flashcard tables and constraints from the checked-in Drizzle model. Both the performance-index migration and `20260505100000_roadmaps_system.sql` then applied. With a local stand-in for Supabase `auth.jwt()`, `20260513000000_rls_hardening.sql` exposed two further gaps in the checked-in snapshot, `profiles.role` and `public.creator_applications`. These probes used local PostgreSQL only. The checked-in SQL snapshot still needs a complete baseline before staging can run the migration sequence.
- After deploying `eba40055`, the staging PostgreSQL container `694a31e0b658` mounted the checked-in Edutu schema and migrations read-only at `/edutu-schema`. A schema-only copy of the new staging Supabase database and the checked-in Edutu SQL both restored successfully into `edutu_stage_rehearsal`. The first three migrations applied as shipped. With missing historical definitions from the checked-in Drizzle schema and the published credit table DDL restored in rehearsal, 29 backend migration files applied. The historical snapshot defines `profiles.user_id` as `uuid`, while the next migration and current Drizzle schema require `text`. Five version prefixes also occur twice in the backend folder, so preserve full filenames during rehearsal and reconcile the history before using a version-only migration tracker. The real staging `postgres` database was checked after rehearsal and remained empty of Edutu tables.
- In the rehearsal database, six dependency records resolved to four policies on `public.profiles`. One transaction changed `profiles.user_id` to `text` and re-created those policies. UUID and Clerk-subject fixtures each read and updated exactly one row, their own, while anonymous access returned zero rows. The fixture transaction rolled back. The pgvector migration then passed and the replay reached 32 files. `20260707150000_clerk_uuid_rls_alignment.sql` next failed on `public.current_app_user_id()`, whose definition is in the web migration stream. That migration also references `private.current_app_is_admin()` and compares text identity helpers to `user_opportunity_preferences.user_id`, which both the snapshot migration and current Drizzle source define as UUID. Reconcile these ownership-policy dependencies before applying a baseline to the API database.
- The next rehearsal used the checked-in web identity helper, delegated the compatibility admin helper to the existing `private.is_admin()` with an empty search path, and compared preference IDs in text form while retaining the UUID column. The earlier `20260427093000_opportunity_personalization.sql` created read policies for all authenticated sessions and broad `USING (true)` policies without `TO service_role`. The rehearsal confirmed that these policies exposed fictional preferences across accounts. In the rehearsal only, the broad authenticated read policies were removed and the named service policies restricted to `service_role` on both preferences and signals. The rerun proved a learner read and updated only their own preference, the administrator could read both, and anonymous reads returned zero. Fixture rows were rolled back. Carry this restriction forward into the reviewed staging baseline.
- With the shared `20260710180000_ai_usage_events.sql` and mobile `028_ai_documents.sql` prerequisites restored, the replay reached 56 backend files. `20260813074140_api_credit_contract_upgrade_guard.sql` correctly stopped because the direct PostgreSQL replay does not create Supabase's migration history. An ordered runner must record the actually applied `20260812090000` credit contract and preserve the upgrade guard. No migration history rows or attestations were inserted by the rehearsal. The API database remains separate from these changes.
- The opt-in `schema-rehearsal` Compose profile deployed `11665cca`. Its one-shot runner `01c3f1505883` used the checksummed Supabase CLI 3.4.0 to execute both `20260812090000` and `20260813074140` against the empty `edutu_stage_rehearsal` database. The runner verified both native migration history records and exited with code 0. `COMPOSE_PROFILES=schema-rehearsal` was removed afterward. The rehearsal reached 57 applied backend files. The verified filename list was saved in `private.staging_rehearsal_files` only in the rehearsal database. This list is separate from the two native CLI records. The existing database container's read-only source mount became empty when Dokploy replaced the checkout on redeployment. Use a fresh One-shot container with its own source mount for the remaining replay. The API's database was rechecked and still has no Edutu tables.
- The fresh runner at `9e66953f` used its own current read-only mount and Supabase's native history to apply six more backend migrations, reaching 63. Container `5e361688ab44` exited with code 1 at `20260820220940_harden_internal_function_acls_20260820.sql`. The latest native version is `20260820135200`. The ACL migration expects text overloads of three analytics helpers and `get_recommended_roadmaps`; the rehearsal only has the UUID overloads. Three referral functions are absent. The mobile migration stream contains `025_scope_get_recommended_roadmaps.sql` and `032_referral_system.sql`. The analytics definitions in the SQL snapshot are UUID-only. Reconcile those functions and verify the intended grants before rerunning the ACL migration. The runner profile was disabled again and the staging API database still has no Edutu tables.
- The runner at `bdc18f32` restored the mobile referral and caller-scoped roadmap definitions in rehearsal and added service-only text overloads for the legacy analytics functions. The ACL, application history, and notification queue migrations applied, reaching 66 files. Container `c981f66e04ea` stopped at `20260821002500_billing_admin_rpc_least_privilege.sql` because `public.admin_grant_credits(text,integer,text,text,text)` was missing. Mobile `023_reconcile_credit_ledger.sql` contains that definition. A separate analytics function invocation still failed because the old `analytics.user_id` foreign key requires a Supabase Auth row for a Clerk identity. Mobile `005_convert_user_id_to_text.sql` shows the intended refactor to text keys and removal of that legacy foreign key. The privilege probe confirmed service-only execute access on the new analytics overload, no client access to the legacy UUID roadmap function or reward RPC, and authenticated but no anonymous access to the text roadmap and referral functions. The runner profile was disabled after verification. The staging API database remained empty.
- The runner at `9c726257` installed the two checked-in billing admin function bodies with service-role-only execution and removed the legacy analytics-to-Supabase-Auth foreign key in rehearsal. The role probe returned false/false/true for anonymous/authenticated/service-role execution on both billing functions, and the fictional Clerk analytics write returned the expected mapped UUID before rollback. Four more native migrations applied, bringing the rehearsal to 70 files. Container `a5e8d4a31a7a` stopped at `20260821065924_marketplace_financial_core_20260821.sql`. Its seller backfill expects the text Clerk identity helper, but `marketplace_listings.user_id` in the legacy baseline is UUID. The latest native version is `20260821060000`. The staging API database still has no Edutu tables, and removal of the one-shot profile was verified after reloading the saved Dokploy settings.
- The runner at `b0acf069` supplied a service-role-only UUID overload that preserves existing UUID values through the seller backfill. The runtime verified the UUID result, its role grants, the non-null UUID `seller_id` column, and that the `cv-files` bucket was private. Three more native migrations applied, bringing the rehearsal to 73. Container `23eb1ff14fce` stopped at `20260828120000_community_post_engagement.sql` because `community_group_messages` was missing. The checked-in foundation is in the shared `supabase/migrations/20260803120000_community_groups.sql`. The latest native version is `20260823224500`. The staging API database remained empty and the saved rehearsal profile was disabled.
- The runner at `18cf5fc2` applied the shared community foundation through the Supabase CLI and two more backend migrations, reaching 75 backend files. The rehearsal also aligned `opportunity_applications.user_id` with the current text identity contract and updated the status check to accept `no_response`. A rollback-only test verified that one Clerk learner saw both their raw and derived-UUID records, the other learner saw only their own record, and anonymous access returned zero rows. Container `fb3814e0b130` stopped at `20260829190000_consolidate_scholarships_for_africa.sql` because the community groups schema was missing `trending_rank`. The checked-in prerequisite is `supabase/migrations/20260828153000_community_admin_management.sql`. The latest native backend version is `20260829165007`. The staging API database remains empty and the saved rehearsal profile was disabled after the run.

- The runner at `7bf20162` applied the shared community admin prerequisite and reached `20261127083000_auto_apply_manual_review.sql`. Container `af9b35684f6d` exited with code 0. The scratch database accounted for all 121 backend migration files and two additional shared community migrations. The runner's original count of 122 included one of the shared migrations.
- In `edutu_stage_rehearsal`, a fictional learner started a queued attempt with a fictional CV snapshot. Calling the same backend function again returned the same attempt and left usage at one. The authenticated database role had no direct execute access. The transaction rolled back with zero fixture attempts remaining. The API's `postgres` database still had no Edutu profile table. The one-shot migration profile was disabled in Dokploy and the persisted setting was verified after reload.
- The API's `postgres` database on staging container `694a31e0b658` now contains the rehearsed Edutu schema. A PostgreSQL schema-only archive supplied objects absent from the target catalog. The transfer excluded fixture bookkeeping and CLI migration history and copied no source rows. It first passed inside a rollback transaction, then committed with the checked-in private 10 MiB `cv-files` bucket settings. The API database passed the fictional CV snapshot, retry and single allowance, direct client denial, and fixture cleanup checks. All five staging data containers remained healthy. This is a schema baseline, so apply future migrations relative to `20261127083000` instead of replaying the historical migration stream on this database.
- The running API reported missing billing relations and `billing_provider_events.provider_reference`. The isolated staging database received the provider subscription and entitlement table definitions from shared migration `20260811120000`, the subscription lifecycle columns from `20260830120000`, and the indexed provider reference from `20261003120000`. The transaction verified empty subscription and entitlement tables, service-role access, removal of direct client grants, and the provider reference field before commit. It did not seed billing accounts or enable products.
- From staging adapter container `9226c25719ed`, private HTTPS returned 200 for health, 401 for unauthenticated capabilities, and 200 for authenticated standby capabilities. The leaf key permissions were `0600` and the container reported seccomp filter mode `2`. From redeployed API container `36cce78501e4`, the mounted CA and runtime token were available and the same private HTTPS checks passed using normal certificate validation. Both pilot lists were empty. No external provider submission was attempted.

The current authorization covers staging and synthetic learner data. A production deployment or real applicant rollout needs explicit authorization and a separate release decision after the staging checks pass.

## Paste into a new Codex chat

```text
Verify the learner-submit-only release in staging. Read AGENTS.md and this handoff. Use synthetic data and the staging branches. Exercise CV selection, drafting, review and editing, then the learner handoff to the correct provider URL. Verify that review, opening the browser, and app return leave the tracker pending. Only the learner's explicit confirmation may record a new submission. Verify zero automated provider writes, including from an older mobile client or an already-queued job. Keep historical provider receipts distinct from learner-recorded submissions. Verify the physical iPhone notification opens the exact attempt. Report which checks were observed on a simulator, physical device, or staging service. Keep production deployment subject to a separate release decision.
```
