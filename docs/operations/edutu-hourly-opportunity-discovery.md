# Hourly opportunity discovery

Edutu has two hourly jobs. The NestJS crawler on Dokploy checks configured sources and writes its results to `scrape_logs`. The Codex automation in the Edutu discovery chat searches public organizer sites to extend coverage. Its run history is in Codex.

## Search and verify

- Rotate queries, regions, and organizer domains. Cover scholarships, fellowships, internships, grants, accelerators, competitions, and training. Prioritize calls that African applicants can enter, including local and regional opportunities. Work through as many distinct candidates as the run permits.
- Use aggregators as leads. Read the organizer's current-cycle announcement and follow the organizer's application link. Verify the opening window, deadline and timezone, eligible applicants, funding or fees, documents, and application steps. Keep multiple deadlines labeled by round, region, or program. Leave unconfirmed values empty and ambiguous calls out of public view.
- Use a relevant image from the organizer's page if its use is permitted and the HTTPS URL serves an image. Skip generic logos, stale graphics, and unlicensed media. Keep the original image URL with the source evidence.
- Look for an existing record by organizer, program, cycle, URL variants, and title. Prefer updating a confirmed same-cycle match over adding another copy. Preserve editorial copy, metadata and saved listing IDs. Record ambiguous matches for review.

## Store and verify

- Confirm the production targets before writing. The API is `https://backend.edutu.org` and its catalog database is `https://supabase.edutu.org`. The backend's default local env can target a different database.
- Use the authenticated admin API where available. For maintenance that needs fields the API does not expose, use the existing trusted server-side production database connection, limited to the reviewed catalog rows. Keep secrets in the existing environment files and out of logs, prompts, and Git.
- Use the canonical opportunity fields and merge `metadata` with existing keys. Keep concise eligibility, benefits, and steps in `metadata.requirements`, `metadata.benefits`, and `metadata.application_process`. Record the organizer URL, exact deadline evidence, application URL, and date checked. Use `close_date` for the organizer's local calendar date. Store the published time with its offset in the evidence if one is provided.
- Queue new records as `pending_review` and `unverified` with verification due now. Check the row after writing and check the public API before reporting it as live. Leave publication and rechecks to the existing Edutu verification flow.
- Keep a dated record of substantive changes in the repo with organizer links and Edutu IDs. Report inserts, corrections, and blocked writes separately. A run with no verified additions or corrections needs no repository edit.

## 10 November 2026

The Codex job `find-and-verify-edutu-opportunities` was enabled for 15 minutes past every hour. Production logs showed five consecutive hourly runs of the existing crawler. The latest completed run discovered 138 URLs and saved zero listings.

The following production records entered the existing verification queue:

| Opportunity | Edutu ID | Deadline evidence |
| --- | --- | --- |
| [Commonwealth Shared Scholarships 2027/28](https://cscuk.fcdo.gov.uk/scholarships/commonwealth-shared-scholarships-applications/) | `c5ca8e04-27d0-83d2-8156-1b6ba76b7677` | 8 December 2026, 16:00 GMT |
| [Hong Kong PhD Fellowship Scheme 2027/28](https://www.ugc.edu.hk/eng/rgc/funding_opport/hkpfs/) | `8edce7f1-8b4e-83f0-8614-110bbabf4e86` | 1 December 2026, noon HKT |
| [ETH Zurich Excellence Scholarship & Opportunity Programme 2027/28](https://ethz.ch/en/studies/master/application/dates.html) | `11a4e017-4803-835a-8bd2-48e758942527` | 30 November 2026, 11:59 a.m. CET per the admissions calendar. The portal displays noon. |
| [Durham University Inspiring Excellence Postgraduate Scholarship 2027](https://dur.ac.uk/study/scholarships/international/durham-inspiring-excellence-scholarships/postgraduate/) | `cf44913e-5e20-8a60-8cba-0f9193f4d72e` | 7 December 2026 first round, 15 March 2027 second round, 1 May 2027 final round. Each closes at 23:59 GMT. |
| [MENA Regenerative Agriculture Venture Programme 2026/27](https://goumbook.com/regenerative-agriculture/venture-programme/) | `e6bf9647-2a6c-83c8-8902-e5684f06cdc9` | 15 November 2026, date only |
| [NIMASA National Innovation Hackathon and Blue Economy Accelerator 2026/27](https://nimasa.gov.ng/nimasa-beap-portal-opens-to-all-nigerians-as-nimasa-removes-age-barrier/) | `0f3efc15-6a7a-8261-8858-7df29b0dc223` | 13 November 2026, date only. Updated announcement sets age eligibility at 18 or older. |

- [CrossCulture Programme Fellowships](https://applications-ccp.ifa.de/job-offers) now includes ifa as organizer, the country-specific application route, eligibility, funding, and the 8 December cutoff at 23:59 CET. The listing at `ac873bd9-c9a2-42c0-8fdb-e4245150d03b` had a bot-check message in its copy. Its details were repaired and it was linked to the canonical listing at `38db132f-9482-4310-bd11-6b451ce5ff08`.
- [Brookings Echidna Global Scholars Program](https://www.brookings.edu/echidna-global-scholars-program/) now has the official application route and corrected residency description on `d3c3ee7b-74c0-4a32-9ceb-12ccd88cf322`. The second record at `33a6707b-096c-401c-847d-804d1f6ddf87` was linked to it.
- The ETH Zurich and Goumbook image URLs returned JPEGs. They were recorded for image review. Durham's image URL returned HTML during the check. The new listings entered review without public image URLs.
- Production API search returned one record per corrected program. The four existing detail URLs returned the corrected details, including the two aliases. All six new rows were read back from production as `pending_review` and `unverified`.

### 10:15 WAT scheduled run

Eight production records entered review. Each was read back as `pending_review` and `unverified`.

| Opportunity | Edutu ID | Deadline evidence |
| --- | --- | --- |
| [UNESCO Priority Africa and External Relations internship pool](https://careers.unesco.org/job/Multiple-INTERNSHIP-Priority-Africa-and-External-Relations/1348535957/) | `ebdd501b-c024-8203-86ad-a6cb89c223a9` | 31 December 2026, midnight. No timezone stated. |
| [UNESCO Sciences internship pool](https://careers.unesco.org/job/Multiple-INTERNSHIP-Sciences/1348537457/) | `86aee549-e126-820b-89da-e3dd76f0512a` | 31 December 2026, midnight. No timezone stated. |
| [UNESCO Digital Business Solutions internship pool](https://careers.unesco.org/job/Multiple-INTERNSHIP-Digital-Business-Solutions/1347770857/) | `6dfdc651-c7da-8c42-882c-c4621bd10b6a` | 31 December 2026, midnight. No timezone stated. |
| [UNESCO Education Sector internship pool](https://careers.unesco.org/job/Multiple-INTERNSHIP-Education-Sector/1347773857/) | `aeba9e67-de9c-8423-82c1-2e79f3f6180b` | 31 December 2026, midnight. No timezone stated. |
| [ATF AI Challenge and AI School 2026/27](https://2026.atfchallenge.org/) | `f2b23e26-6040-8607-8886-e00b3964b168` | 30 November 2026 final enrollment. The second cohort closes 15 November. |
| [DAAD–UDS Agricultural Economics MPhil Scholarship](https://www.uds.edu.gh/announcements/call-for-daad-scholarship-applications-for-20272028-anc) | `c2ac6276-f1aa-8be2-8300-9e741e3effa9` | 12 November 2026, date only. The organizer’s announcement image returned a JPEG and was recorded for review. |
| [AfrikaBurn Part-Time Internships](https://www.afrikaburn.org/latest-news/afrikaburn-internships-part-time-5-month-duration/) | `3b31de02-467d-8f70-8ce3-8330dde7a9ef` | Rolling applications through 27 November 2026. Email instructions are on the official notice. |
| [German Missions Micro-Projects Grants](https://southafrica.diplo.de/sa-en/04-news/2738342-2738342) | `19b9fad9-ed02-8a2d-8ff6-fd9dec6ca8a7` | 30 November 2026, date only. The notice gives the official form and region-specific email instructions. |

- [Sciences Po Mastercard Foundation Scholars Program](https://www.sciencespo.fr/students/en/fees-funding/bursaries-financial-aid/mastercard-foundation-scholarships/graduate-study/) received its official eligibility and application process and both deadline rounds. The canonical ID is `70ca6ef5-0cb5-41fd-9f86-2efd68c28fa8`. The confirmed duplicate `f235ff4f-f6c8-4b47-a84c-274ebca018c6` kept its detail ID and received corrected copy. The separate record titled for 2026 was held for cycle review.
- [DAAD–MUBAS Scholarship](https://www.mubas.ac.mw/announcements/daad-scholarship-announcement-2027-cohort) at `85f6ef6c-c1ea-4f85-82e7-58177a567059` now links to the specific DAAD call and explains the separate university admission requirement.
- [Cambridge Mastercard Foundation Scholars Program](https://www.mastercardfoundation.fund.cam.ac.uk/apply/how-apply) at `93536faf-7266-4b1c-8b7d-b1ac756eff50` had a single December 2027 deadline. It now directs learners to each course’s funding deadline and separately notes the 20 November 2026 fee-waiver request cutoff.
- Held the Anzisha call because it closed on the day of the run and the current form could not be confirmed, UNCTAD vacancy 287492 because the official public notice returned 403, KijaniSpace because the programme and EU portal gave different deadlines, and two ECOWAS calls because current submission instructions could not be confirmed.

### 11:15 WAT scheduled run

Five new records entered production review.

| Opportunity | Edutu ID | Deadline evidence |
| --- | --- | --- |
| [EDSAFE AI Catalyst and Women in AI Fellowships](https://www.edsafeai.org/fellowship) | `7ab0b48a-cf0d-8e5b-8887-6a1e92b649d4` | 30 November 2026, 22:00 EST. Both nomination forms were verified. |
| [FES Cameroon Young Leaders Programme](https://kamerun.fes.de/e/jeunes-leaders-young-leaders-2027.html) | `1b97286f-adea-8d72-8c86-85d067563cdc` | 10 December 2026 at 18:00. No timezone stated. |
| [IEOx Climate Economics Essay Challenge](https://tools.ieo-official.org/essaychallenge) | `f62434e7-8b76-829d-8899-0167307a4100` | 15 December 2026 at 23:59 UTC. The event image returned 404. |
| [UNICEF Cameroon Education Unit National Internship](https://jobs.unicef.org/en-us/job/596796/national-internship-education-unit-yaound%C3%A9-cameroon-6months-cameroon-nationals-only) | `fdaecda4-557f-8b49-8418-65754f276e12` | 15 November 2026 at 23:55 West Central Africa Standard Time. |
| [Cambridge CRASSH Global South Visiting Fellowships](https://www.crassh.cam.ac.uk/research/fellowships/global-south-fellowships/) | `37100fbd-a38c-8c57-8bea-1dff02a732ba` | 22 January 2027 at noon UTC for visits in Lent Term 2028. |

- [Ibrahim Leadership Fellowships](https://mo.ibrahim.foundation/fellowships) received the foundation’s application route, eligibility and stipend information on `a1f5b54b-f3de-47f5-8bfb-5d7cf896922a`. The confirmed RSS duplicate `d39e4366-1c3a-42d5-8cc7-2d6b1283a761` was linked to the canonical row and its bot-check copy was replaced.
- [MOPGA Visiting Fellowship](https://campusfrance.smapply.io/prog/mopga_2027/) at `f63a55df-9896-46bc-91a4-9ab3686cea0c` now records its 15 December cutoff at 23:59 CET and its official opening date.
- Held the Global EbA grants because the application portal returned 403 and AFRICAI because its form required authentication. Held UNICEF Senegal because the vacancy closed that day, and COMAC’s Downstream Challenge because its published window had yet to open.
- Re-read all eight changed records in production. The public API returned the three corrected or linked details and all 14 opportunities queued in the previous two passes.

### Noon WAT discovery run

Four new records entered production review.

| Opportunity | Edutu ID | Deadline evidence |
| --- | --- | --- |
| [Ntha Foundation AI and Digital Skills Scholarship](https://kwathu.org/nf-ai-2027/) | `85d6199a-7360-8fda-8c21-42adb87a0bb4` | 1 December 2026, date only. The announcement image returned a PNG and was recorded for review. |
| [UNICEF Human Resources Internship in Bangui](https://jobs.unicef.org/fr/job/596669/stagiaires-en-ressources-humaines-02-mois-bangui) | `7af163a3-b6d3-847f-87d5-312c09d2885c` | 11 November 2026, West Central Africa Standard Time. The vacancy states no hour. |
| [Athenian Agora Archaeological Conservation Internships](https://www.ascsa.edu.gr/programs/summer-excavation-programs/agora-archaeological-conservation-summer-internships) | `1eabdf7f-91c7-8c48-8004-737784de2037` | 14 December 2026 for applications and recommendations, date only. |
| [Athenian Agora Excavation Volunteer Programme](https://ascsa.edu.gr/programs/summer-excavation-programs/agora-summer-volunteer-program) | `69a2e036-eba2-8bdb-890f-36aad0662d2e` | 7 December 2026 for applications and recommendations, date only. |

- [Oxford Weidenfeld-Hoffmann Scholarships](https://www.ox.ac.uk/admissions/graduate/fees-and-funding/fees-funding-and-scholarship-search/weidenfeld-hoffmann-scholarships-and-leadership-programme) at `025b07f8-75ee-4a8c-8f83-63b631e6a6a6` now links to Oxford’s instructions, including the course-specific funding deadline and the 2027/28 scholarship statement.
- [UNICEF Agora](https://agora.unicef.org/) at `7c5f756d-f215-4fa4-a3ad-8b5118ad31d3` now shows verified programme information and links to the official course catalogue. The prior copy showed a bot-check message. Registration is ongoing, and certificates depend on the course.
- Held Anzisha because the current form could not be confirmed on its closing day. Held the Solutions Journalism Network training and HBS Africa Business Club competition because their application forms required authentication. Held the UN journalism fellowship, Creative Development nomination, and ACE Innovate Lot B because the current submission terms could not be independently read. Excluded the West Africa Agri-Food Challenge because its application window closed in July.

### 13:00 WAT discovery run

Seven new records entered production review.

| Opportunity | Edutu ID | Deadline evidence |
| --- | --- | --- |
| [CEGA Visiting Fellowship for East and West Africa](https://cega.berkeley.edu/article/cega-fellowship-program-2027-2028-request-for-applications/) | `2a94a1c3-0021-8919-8651-2815c09a4c57` | 17 January 2027 at 17:00 GMT. The application portal confirms the date and time despite a conflicting weekday on the announcement. |
| [UNESCO Research Continuity Grants for Africa](https://www.unesco.org/en/articles/call-applications-science-crisis-response-and-solutions-research-continuity-grants-africa) | `feb9fa0d-ccdb-8ffe-8c79-7efa972ec196` | 15 November 2026 at 23:59 Paris time. The announcement’s stock image was omitted. |
| [Commonwealth Blue Charter Incubator Round II](https://thecommonwealth.org/commonwealth-blue-charter-incubator-round-2) | `ebf2c08a-71e7-8669-81d7-50af530ad6b6` | 11 December 2026 at 23:59 GMT. Government entities lead applications. |
| [Unearthodox Exploration Co-Lab](https://unearthodox.org/2026/09/open-call-edges-of-possibility-exploration-co-lab-2027/) | `9349305d-3808-8d4c-8f34-ce0071b60c65` | 16 November 2026 at 23:59 GMT+1, confirmed by YouNoodle. |
| [People Powered Climate Democracy Accelerator](https://www.peoplepowered.org/climate-democracy-accelerator) | `65da287b-2dec-889b-89a5-869d0b76d029` | 27 November 2026 at 23:59 UTC. A government and civil society partnership is required. |
| [ICTP–CCG Academic Writing Residency](https://indico.ictp.it/event/11414/) | `6345489b-6d0c-821b-827a-1352fb277a59` | 15 November 2026, date only. The linked application requires an ICTP login. |
| [ECMWF ArcX Climate Resilience Grants](https://www.ecmwf.int/en/about/grants/arcx-grants) | `173d70e3-07c3-8716-8b7d-9676cbc4ba81` | 9 December 2026 at 14:00 CET, equivalent to 13:00 UK time in the portal. |

- Held the [DAAD–Busitema climate change scholarship](https://news.busitema.ac.ug/index.php/busitema-universitys-climate-change-programme-selected-daad-scholarships) because the university confirmed the new cycle but the DAAD call located during this pass covered the previous cycle.

### 14:15 WAT discovery run

Four new records entered production review. The database readback confirmed organizer evidence and application details on all four.

| Opportunity | Edutu ID | Deadline evidence |
| --- | --- | --- |
| [MK-Africa #MyLittleBigThing Sustainability Challenge](https://mylittlebigthing.com/2026-2027) | `2ba14fb5-66f9-8660-893d-5539779107a3` | 30 November 2026, date only. The poster URL returned HTML during the media check, so the listing has no image. |
| [UNICEF Venture Fund Femtech Solutions, second edition](https://www.unicefventurefund.org/call/funding-femtech-solutions-second-edition) | `92479632-724d-84ae-8b54-50177ba5a9a1` | 11 November 2026 at 23:59 CET, confirmed by the application form. |
| [OceanHub Africa Acceleration Programme Cohort 8](https://oceanhub.africa/we-support/acceleration-program/) | `6b94cbca-3152-87e3-8b54-d571e6379d51` | 6 December 2026, date only. The organizer and VC4A call body agree. The VC4A summary widget displays 7 December. The image request was rate-limited. |
| [Amref International University Partial Undergraduate Scholarship](https://amref.ac.ke/scholarships-2/) | `86881ace-e8be-8a3a-8f05-8846116415d4` | 13 November 2026, date only. Amref links to the KoboToolbox submission form. |

- Corrected the fall [D-Prize Global Competition](https://d-prize.org/) row `a5a2dd15-9efa-4efb-954b-9416e3553f4a` to the 15 November regular deadline and sent it back through verification. The organizer labels the cutoff midnight Pacific Time and offers a 6 December extension with registration. The database rejected the shared packet URL, so the listing links to the organizer's application instructions and records the packet in its evidence.
- Linked the duplicate spring D-Prize row `2acfb1d6-f71d-4525-b558-59ab04d32633` to the original spring row `a0a5db29-14d2-45e3-9dcf-52d3a5ad8d31`. The database readback confirmed the link and public search omitted the duplicate. Its public detail URL still returned the row during the check.
- The public API returned all seven matching IDs from the 13:00 WAT run. The four new records and the corrected fall D-Prize row remained in review at readback.
- Held Hello Tomorrow because the organizer's application status conflicted with its published dates, Africa Business Accelerator because the current application could not be confirmed, and UN Global Compact's Business & Human Rights Accelerator because the linked form's questions and availability could not be read. Excluded KILN because its organizer marked applications closed.

### 10 November 2026 Dixcover Hub catalog pass

Used the [Dixcover Hub current feed](https://jobs.smartyacad.com/) and [archive](https://new.smartyacad.com/opportunities) to find leads. The evidence and application URLs come from the organizers and their application platforms. The new listings entered the production review queue.

| Opportunity | Edutu ID | Deadline evidence |
| --- | --- | --- |
| [Obama Foundation Leaders Africa](https://www.obama.org/programs/leaders/africa/) | `79903e93-6d06-8e77-8f78-0c0aac90625f` | Priority 23 November. Final 4 December 2026 at noon US Central Time. The organizer's Submittable page confirms both. |
| [EMMIR Erasmus Mundus master's](https://www.emmir.org/application-procedures) | `c9606157-645e-82ad-895b-36d48df4ca83` | Scholarship and non-fee-paying deadline 20 December 2026 at 23:59 CET. |
| [Erasmus Mundus PlantHealth](https://www.planthealth.upv.es/web/apply/calendar-deadlines/) | `aa9bd781-c2ec-8397-849b-21dda386ab94` | First call and scholarship consideration close 31 December 2026, date only. |
| [AfDB–Shanghai Ocean University undergraduate scholarship](https://afdb.jobs2web.com/job/Bourses-d%26apos%3Betudes-Groupe-de-la-Banque-Africaine-de-Developpement-Shanghai-Ocean-University-2027/1454705333/) | `350fd937-4adf-8c80-8aab-ef768258973a` | The AfDB undergraduate vacancy identifies 12 November 2026, date only, and links to its application portal. |
| [SAIS Livestock Investment Readiness Programme](https://sais-accelerator.com/livestock-apply-now-for-2027/) | `ea91f4e1-54db-834f-8658-aaf28a17d5a8` | 15 November 2026, date only. |
| [UNTH Enugu one-year clinical internships](https://unth.edu.ng/unth-enugu-invites-applications-for-one-year-internship-programme/) | `7421950f-a554-8d30-8941-af3620ccb0c2` | 7 December 2026, date only. The official notice links to the application form, which requires sign-in. |

- Added [GLOCAL's official application instructions](https://globallocal-erasmusmundus.eu/how-to-apply/) and the 13:00 UK cutoff to `fef1141e-8e7a-487e-8dd9-f2fc8e127a9b`. Glasgow's application portal requires cookies. The public detail API returned the updated link.
- Updated [Edinburgh's Mastercard Foundation Scholars Program](https://mcfspedinburgh.smapply.io/) at `3e80751c-4b2b-4ee2-addc-8385a37457f9` to the verified 19 November main-application deadline at 17:00 GMT and requeued it. Only applicants who complete the earlier eligibility stage can submit. The portal and university timeline list conflicting earlier dates, so the record explains the distinction. Other previously closed Edinburgh rows were kept out of the queue.
- Added the [official NNPC–SNEPCo application](https://candidate.scholastica.ng/schemes/NNPCLTDSNEPCo26) to `0af49075-119b-411e-881f-679b8df153ac`. The public detail API returned the updated link and the existing 30 November deadline.
- Existing matches included Airtel Africa Tech Fellowship, NOHA, ARSO, Female Scholars Foundation, Jim Leech, Yenching, WAAW and Commonwealth Foundation. No additional copies were inserted. The AfDB graduate tracks were held because official pages disagreed on the deadline. MENA Junior Fellowship, UCL African Graduate Scholarship and Get Set for Business lacked an independently confirmed current application window. SEO Africa and Open Doors had closed.
- Attached six Edutu-generated flyers with the opportunity name and deadline. Compared their text against the organizer evidence, verified each public JPEG against its local file, and re-read all six catalog rows. The listings remained in review and did not appear in the public detail API. The final files are in `output/opportunity-covers/2026-11-10/`.


### 15:18 WAT discovery run

Four records entered production review and passed database readback. Organizer image reuse permissions were unconfirmed.

| Opportunity | Edutu ID | Deadline evidence |
| --- | --- | --- |
| [NESR Art Foundation residency](https://www.nesrartfoundation.com/) | `e653648b-c1c6-8567-8ec6-96c3370b28df` | 20 November 2026 at 23:30 Angola time, UTC+01:00. The linked 2027 form returned HTTP 200. |
| [Studio Voltaire residency for DRC artists](https://studiovoltaire.org/whats-on/open-call-democratic-republic-of-congo/) | `8a87c339-b774-8f62-8fd3-e83f8950279a` | 13 December 2026 at 23:59 GMT. The downloadable application is submitted by email. |
| [International Crisis Group Sahel and West Africa internship](https://jobs.crisisgroup.org/o/intern-sahel-and-west-africa-projects-3) | `722f96c8-148d-8a97-87e5-49264ff0ab8a` | 16 November 2026, date only. The employer may close the vacancy early. |
| [ILRI Supply Chain Internship](https://ilri.simplicant.com/jobs/62924-ilri-internship-position-supply-chain/detail) | `e1527dc8-b02e-8018-8bdf-19a88d334020` | 13 November 2026, date only. The employer links directly to its application. |

- The [EPFL Master Excellence Fellowship](https://www.epfl.ch/education/master/master-excellence-fellowships/how-to-apply/) at `4513734c-25bf-4cdb-8844-27dfb1aa79a8` showed December 2027. Corrected it to 15 December 2026 for external applicants for the 2027 intake. The public API returned the corrected date and instructions.
- Matched Commonwealth Shared Scholarships and FES Cameroon Young Leaders to existing rows. Held UNDP Ocean Innovation Challenge, JournalismAI Strategy Lab, SYFoA, AUDA-NEPAD Agribusiness Accelerator and AfCEN West Africa AI because the linked form or submission window could not be independently verified.
- The public API confirmed five records from 14:15 WAT are live, including the corrected D-Prize listing. The six Dixcover Hub listings were still in review.
- The local volume initially rejected writes. Removing temporary copies of superseded illustrations allowed production writes to proceed.

### 16:23 WAT discovery run

Screened 14 current-cycle leads across fellowships, scholarships, master’s admissions, internships and competitions. Five new records entered the production review queue; three existing listings were corrected and requeued; one confirmed same-cycle duplicate was linked. All affected rows were read back from production. Public catalog searches returned no rows for the eight new or corrected items, so none are reported live.

| Opportunity | Edutu ID | Deadline evidence |
| --- | --- | --- |
| [John S. Knight Journalism Fellowships 2027–28](https://jsk.stanford.edu/become-a-fellow) | `15aac421-dbe3-4138-8b0b-86b6beab5a26` | 2 December 2026 at 1:00 p.m. Pacific Time (UTC−08:00). The official application portal confirms the time. |
| [BIM A+ European Master in Building Information Modelling 2027–28](https://bimaplus.org/application/) | `df2bf9ed-982a-4526-9b4d-81702ce35086` | First call closes 31 January 2027 at 23:59 UTC; later calls have separate dates and eligibility. |
| [Mundus MAPP Erasmus Mundus Master in Public Policy 2027–29](https://www.mundusmapp.org/admissions-calendar/) | `d71eadb2-29c5-4c9c-8ce1-2e78417e5059` | Scholarship and early self-funded deadline: 1 December 2026 at 23:59 CET. |
| [IAHR Water Innovation Showcase 2026](https://www.iahr.org/index/detail/2588) | `d4e02106-23e1-44d4-93f9-bdd3086f7811` | 15 November 2026, date only. Applicants email a two-slide proposal using the stated subject. |
| [West Africa AI Youth Innovation Challenge 2026](https://mocti.gov.sl/west-africa-ai-youth-innovation-challenge/) | `501670f7-29dc-433e-8558-b5f024633480` | 10 November 2026, date only; the linked AfCEN portal confirms the submission window and required materials. |

- Corrected [Young Africa Innovates Cohort 2](https://www.youngafricainnovates.ng/) at `4d8fbfdd-cd86-42ea-8146-36ad772df7c2` to the 18 November deadline, seven eligible Nigerian states, age range, official apply page and published programme support. The existing ID and editorial description were preserved.
- Corrected [Euroculture 2027–29](https://www.euroculturemaster.eu/application-procedure) at `cc19caa7-0371-4f21-ae99-7f908dcce2a7` with the official online application tool, reference process and current requirements. Its 15 January scholarship deadline was retained.
- Corrected the [Cambridge Mastercard Foundation Scholars Program](https://www.mastercardfoundation.fund.cam.ac.uk/apply/how-apply) at `93536faf-7266-4b1c-8b7d-b1ac756eff50`: the 20 November date applies to fee-waiver requests, while funding deadlines vary by course. Removed the misleading single close date and requeued the row for review.
- Linked `645ff90f-95ab-441a-b880-2f6482b06c0f`, an OpportunityPool copy of the 2027 [Mo Ibrahim Leadership Fellowship](https://mo.ibrahim.foundation/fellowships), to the existing canonical record `a1f5b54b-f3de-47f5-8bfb-5d7cf896922a` without changing either saved ID.
- Blocked Harvard Scholars at Risk and Field Museum African Visiting Scholars from insertion because their organizer-linked application documents/forms could not be inspected in this pass. Umoja’s linked page showed its 2026 application closed; Princeton in Africa and several innovation calls in the search results had also closed. Existing UNESCO and other catalog matches were not duplicated.
- No organizer image with reuse permission was confirmed for the new entries, so image URLs were left empty. The public API catalog returned no results for the five additions or three corrected listings; all eight remain in `pending_review` and `unverified`.

### 17:12 WAT discovery run

Screened current scholarship, fellowship, internship, grant, accelerator, competition and training leads with an Africa-first focus. Four new rows were added to the production review queue and two existing same-cycle listings were enriched in place. Three exact current-cycle matches were found; no duplicate rows were created. Eight leads were held from insertion pending conflicting or inaccessible application details. Production readbacks confirmed all affected rows and generated flyer URLs; the public catalog shows the two existing active listings, while the four new review rows remain unpublished.

| New opportunity | Edutu ID | Official deadline and applicant details |
| --- | --- | --- |
| [University of Dundee Global Excellence Scholarship Undergraduate (January 2027)](https://www.dundee.ac.uk/scholarships/global-excellence-scholarship-undergraduate-january-2027) | `c8a82c28-8fcb-464e-9f75-e566ec93760e` | 30 January 2027 at 23:59 UK time (GMT/UTC+00:00, inferred from the January date). £7,500/year; international students from the organizer’s eligible countries, including the listed African countries; eligible on-campus bachelor’s programmes only. |
| [Heriot-Watt University Diwali Community Scholarship](https://www.hw.ac.uk/study/fees-and-funding/scholarships-and-bursaries/diwali-community-scholarship-award) | `af605044-5c5b-4db7-8d09-f4d07e17efbd` | Applications close 27 November 2026; organizer gives no cutoff time or timezone. £2,000–£5,000 for eligible international postgraduate taught students starting in January 2027. |
| [MassChallenge Sustainable Food Challenge 2027](https://apply.masschallenge.org/en-us/mcch-sustainable-food-challenge-2027) | `6e24bbf3-d416-4861-9cf8-b41f3cf72312` | Official application page says “November 25” without year or time; 2026 is inferred from the open 2027 cycle and flagged for review. Worldwide startups/scaleups with data-backed prototypes; no fee or equity; potential corporate pilots/partnerships, not guaranteed. |
| [Heriot-Watt International Merit Scholarship (2027 entry)](https://www.hw.ac.uk/study/fees-and-funding/scholarships-and-bursaries/international-merit-scholarship) | `4d490caa-3217-4381-8370-98c97891ea7b` | Open for January and September 2027 UK-campus intake. Deadline is not published; award amount and eligibility vary by region. For overseas-resident international non-EU students in full-time taught undergraduate or postgraduate programmes. |

- Updated the existing [UNICEF Femtech Ventures call](https://www.unicef.org/innovation/FemTechCall), ID `92479632-724d-84ae-8b54-50177ba5a9a1`, with details from its linked English Jotform and an Edutu text flyer. The form confirms the deadline is 11 November 2026 at 11:59 p.m. CET (UTC+01:00), asks for company/team and solution information, repository and two-minute real-team/product video, and requires registration in a UNICEF programme country, a working prototype and open-source commitment. Existing ID and editorial copy were preserved. The verified active row is present in the public catalog.
- Updated the existing [UN Global Compact Business & Human Rights Accelerator 2027](https://unglobalcompact.org/take-action/business-and-human-rights), ID `ca4f5c87-2f5a-4d73-b71e-dc9422b040c5`, to use the organizer as its source and attached an Edutu text flyer. Kept its saved ID and editorial copy. The official deadline is 30 November 2026; no closing time or timezone is published, and applicants should confirm timing with their Country Network. Its verified active row is present in the public catalog.
- Matched [AfDB–Shanghai Ocean University undergraduate scholarship 2027](https://afdb.jobs2web.com/job/Bourses-d%26apos%3Betudes-Groupe-de-la-Banque-Africaine-de-Developpement-Shanghai-Ocean-University-2027/1454705333/) to existing row `350fd937-4adf-8c80-8aab-ef768258973a` and did not add another copy. The existing undergraduate row already uses the linked application’s 12 November date; AfDB’s call article separately states 17 November, so graduate-track leads with the conflicting date were held.
- Held eight leads from insertion: two AfDB–SHOU graduate/foreign-language master’s calls because the official notice gives 17 November while linked job applications give 12 November; three Pan African Youth Institute roles/fellowship because current role-specific eligibility and application windows were not visible; NIMASA Blue Economy Accelerator because its official portal did not expose readable application/document details; AUDA-NEPAD Home-Grown Solutions because its EAC-linked page returned 502 and the official application portal could not be confirmed; and Orange Corners Nigeria Cohort 16 because the organizer page showed “Application Closed” while third-party listings said open.
- Excluded Anzisha’s 2027 call as closed on the organizer’s 10 November date, the Somalia Business Plan Competition as closed 6 November, and Wales and Africa grants from African individual listings because the lead applicant must be based in Wales.
- Generated six Edutu flyers with opportunity names and verified deadlines/conditions, uploaded them to the existing `opportunities_images` storage flow and kept local JPEG/PNG sources in `output/opportunity-covers/2026-11-10/`. Organizer image reuse permission was not confirmed, so the flyers are Edutu-generated artwork rather than organizer assets.
- Production readbacks confirmed four new rows as `pending_review` / `unverified`; their flyer URLs returned HTTP 200 and public catalog searches returned no listing. The UNICEF and UN Global Compact rows remained `active` / `verified`, and exact-title searches returned each in the public catalog. All changed IDs were preserved.

- Follow-up against the [Dixcover Hub current fellowship feed](https://jobs.smartyacad.com/category/fellowship/) found the [Gates Foundation AI Fellow – Africa Regional Offices](https://gatesfoundation.wd1.myworkdayjobs.com/en-US/Gates/job/AI-Fellow---Africa-Regional-Offices_B021830-1), whose official Workday posting says apply by 11 November, requires existing right to work in a listed host country without visa sponsorship, and describes a 12-month paid full-time role. Held it from insertion because the production catalog duplicate check could not be completed: the public API returned 403 and the connected Supabase account listed only an inactive project, not the documented production catalog. Other Dixcover Hub leads Airtel Africa Tech Fellowship, MENA Junior Fellowship and AFRITRAC were not added where the official current application window or the linked application details could not be confirmed. No extra rows or flyers were written in this follow-up.

### 18:19 WAT discovery run

Screened 12 leads from Dixcover Hub and rotated African grant, training, scholarship and regional volunteer searches. Four current calls have sufficiently detailed official application materials to prepare for review, but none was inserted because an exact/near-duplicate check against the full production catalog was unavailable. The production API search returned HTTP 403; the documented Supabase REST endpoint returned HTTP 401 with the configured key, and the connected Supabase account exposes only an inactive project. Public Edutu searches returned no verified listings for the queried titles, which does not check pending review rows. No production records were changed, no duplicate was confirmed, and no flyers were generated for uninserted records.

| Verified current call held before writing | Official application-window evidence | Key eligibility, funding and requirements |
| --- | --- | --- |
| [Don Jazzy Tech Scholarship 2027](https://donjazzy.tsacademyonline.com/) | Linked TS Academy Google Form says applications close 30 December 2026; no time or timezone is stated. | Applicants can choose a country (Nigeria, Ghana, Kenya, UK, US, Canada or Other) and one beginner-friendly digital-skills course, in online, in-person or hybrid mode. Tuition discount up to 100% / ₦447,000; a discounted application fee remains payable if selected. Form collects contact, location, education/work status, course/mode/start date and experience; laptop/data support is optional and not guaranteed. |
| [CITAD Sixth Nigeria School of Community Networks](https://citad.org.ng/6nscn/) | Organizer-hosted application form is live; no closing date or time appears on the official form. A third-party date was not treated as official deadline evidence. | Applicants must be at least 18, hold a secondary-school certificate, belong to a community association and commit to full attendance in Kano. CITAD provides feeding; transport and accommodation are the participant's responsibility. Application asks for community association/referee, experience and motivation; education certificate or association recommendation is optional. |
| [CODESRIA Research Grants on University Ecosystems](https://codesria.org/call-for-proposals-research-grants-on-university-ecosystems/) | Official call closes 16 January 2027; no time or timezone is stated. | Researchers affiliated with recognized African higher-education or research institutions; African diaspora scholars must collaborate with an Africa-based institution. Fifteen-month research support with a USD 5,000–15,000 proposed budget. Apply online with CV(s), a proposal synopsis up to 4,000 words, draft budget and institutional affiliation/endorsement letter. |
| [Africa-UniNet 7th Call for Research Cooperation Projects](https://africa-uninet.at/en/activities/the-7th-call-2026) | Official call closes 30 November 2026 at 13:00 CET (UTC+01:00); submission through StipOnline. | An active Austrian member institution must coordinate and at least one active African member institution must partner; all institutions must have paid 2026 membership. Coordinator must hold a PhD; participants must be PhD students or holders. Up to EUR 40,000 per 24-month project. Upload project proposal, abstract, financing plan, coordinator CV and endorsement letters from all partner institutions. |

- Held six other leads from insertion: Gates Foundation AI Fellow because the production duplicate check failed; Airtel Africa Tech Fellowship and MENA Junior Fellowship because current organizer application windows were not established; AFRITRAC because the official linked application documents could not be inspected; Murtala Muhammed Foundation Scholarship because no current official application source was confirmed; and WAAW STEM Scholarship because its organizer page still said applications were closed and to check back in November without showing an open form. Excluded AU-YVC cohort 13 and ARC–GSSP 2026/27 as their official deadlines had passed.
- Counts for this run: 12 leads screened, 0 inserted, 0 corrected, 0 confirmed duplicates, 10 blocked before insertion (four verified calls pending a full production duplicate check plus six evidence/access holds), and two closed calls excluded. No credentials were printed or added to Git.
- The Edutu admin page also opened at its sign-in screen; no authenticated session was available to complete the production catalog review or write step.
