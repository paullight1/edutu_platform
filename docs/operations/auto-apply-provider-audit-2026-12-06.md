# Auto Apply provider audit

On 6 December 2026, we traced the first 15 results returned by Edutu’s worldwide opportunity search and five additional public application routes. The sample covers different application systems. It does not measure what percentage of Edutu’s entire catalog can be automated.

## What an applicant encounters

| Opportunity | What we could establish while signed out | Implication for Edutu |
| --- | --- | --- |
| [LawAI summer fellowship](https://law-ai.org/srf-eu/) | The Airtable application asks for a CV, transcript and information about AI use. The institute describes two subsequent interviews. | Keep documents distinct, let the learner answer the disclosure, and track interviews separately from the initial form. |
| [Pharos Prize](https://pharosprize.org/faq/) | Registration and payment precede an emailed code and a separate, one-time essay upload. The rules prohibit AI drafting and rewriting. | The first form is only registration. The learner controls payment, authorship and the final upload. |
| [Learning to Be Heard](https://www.ted.immerse.education/public-speaking-challenge) | A one-minute video is the entry. The organizer requires an applicant-written script. | A CV or generated essay cannot fulfill the video requirement. |
| [Global Burden of Disease fellowship](https://healthdata.org/gbd-fellowship) | IHME directs applicants to Interfolio and permits writing assistance with accurate personal facts. Our signed-out visit reached Interfolio’s cookie dialog. | An account handoff can preserve the applicant’s own session. The authenticated questions were unverified. |
| [Africa Finance Corporation internship](https://www.africafc.org/careers) | The catalog’s SAP requisition link could not be verified. The employer’s careers page links to its SuccessFactors tenant. | Use the official careers directory to verify the requisition before enabling a mapping. |
| [IBM-certified training listing](https://www.icanstudent.com/free-ibm-certified-ai-and-cybersecurity-training/) | The catalog target is an article. Its Apply link goes through a shortener to a Google Form for a specific cohort. | A link on a publisher’s site alone establishes neither an IBM-operated form nor a currently open cohort. |
| [Rise Academy](https://www.risevest.com/academy) | The program page sends applicants to a separate Typeform. | Preserve the relationship between the listing and the form. The public landing page does not reveal every question. |
| [Technovation Challenge](https://technovationchallenge.org/submission-guidelines/) | Each participant needs a profile and team membership. The organizer specifies parental approval requirements for younger participants. | The participant, team and guardian have distinct roles. One account cannot supply everyone’s consent. |
| [Dubai Business Associates](https://dubaibusinessassociates.ae/apply-now/) | Applicants create an account and prepare a CV, a cover letter of up to 500 words and a video of up to 90 seconds. | Keep sign-in and video with the learner. Respect the different limits for each item. |
| [RFG Global Governance Leadership Lab](https://culturalvistas.jotform.com/262730593166865) | The Jotform starts with the applicant’s relationship to the foundation and has multiple sections and eligibility questions. | Show published questions as preparation. The learner chooses the applicable branch. |
| [Xi’an Shiyou University CSC scholarship catalog destination](https://www.campuschina.org/) | The catalog points to the national portal’s home page. We could not verify a program-specific form from that link. | University, intake and exact route still need verification before enabling automated preparation. |
| [Google software engineering internship](https://www.google.com/about/careers/applications/jobs/results/91436104816698054-software-engineering-intern/) and [Google software developer internship](https://www.google.com/about/careers/applications/jobs/results/112518690523488966-software-developer-intern-phd-summer-2027) | These are two distinct Google Careers job IDs. The software developer listing asks for a CV and a transcript in English in different sections. | Bind saved preparation to the specific vacancy and distinguish a transcript from a CV. |
| [IDOS Shaping Futures Academy](https://www.idos-research.de/en/ausbildung/shaping-futures-academy/applyfor2027/) | The official page has different forms for Kenya, Morocco, Togo, Zambia, Côte d’Ivoire and EU+ applicants. | Ask the learner to choose the route identified by the program. A browser location or inferred nationality is insufficient. |
| [SYNAPSE youth facilitators](https://synapse-africa.eu/form/) | The public application asks for contact and motivation details and describes the CV as optional. | A missing optional CV should not block an otherwise complete application. |

## Additional provider checks

| Opportunity | Live read-only result | Remaining applicant step |
| --- | --- | --- |
| [IIT Indore junior research fellowship](https://www.iiti.ac.in/uploads/career/2026/Dec/d4a12163f70dab4bfece04a3ed9739fa.pdf) | Edutu’s preview followed the published Google short link and reported an account requirement. A signed-out Chrome visit also showed Google sign-in. | Sign in on Google in the learner’s browser. Questions behind the gate remain unknown to Edutu. |
| [Human Impacts Institute job applications](https://docs.google.com/forms/d/e/1FAIpQLSfbFmNW--pv_UjMnJEvnPeOCOSjtZbZTinEdroaIVSS0xT9Tg/viewform) | Edutu read 19 public question labels and retained question-level instructions about original writing. The page has a Next control. | Choose one role per application and write personal answers. Subsequent pages can depend on earlier choices. |
| [Langan civil engineering internship](https://job-boards.greenhouse.io/langanengineeringandenvironmentalservicesllc/jobs/4337918009) | Edutu read 27 published questions from [Greenhouse’s Job Board API](https://docs.greenhouse.io/job-board.html) and identified file inputs for a CV, a cover letter and work samples. The form also asks about sponsorship. | The learner confirms employment eligibility. |
| [Veeva software engineering internship](https://jobs.lever.co/veeva/4738ae75-9f7b-4082-b129-69fb82f6d7b2/apply) | Edutu read 26 public Lever questions, detected separate CV and transcript uploads and found one explicit character limit. | Review any employer-side resume parsing and attach the requested originals. |
| [Ehime University MSc admission](https://www.ehime-u.ac.jp/wp-content/uploads/2026/03/rikou_M_202704-09E_tokubetsu_yoko.pdf) | The published guide separates Microsoft Forms pre-entry and graduate-school consent from the formal application. | Obtain the university’s consent before proceeding. A pre-entry acknowledgment is insufficient evidence of application submission. |

## What changed

- Signed-in learners can request a question preview for recognized public Google Forms, Jotform, Lever and Greenhouse links. Edutu reads only public information, sends no applicant data and creates no attempt. The RFG Jotform returned 35 question labels in the live check.
- The preview accepts a catalog listing ID. The API constructs a restricted provider URL, strips prefilled query values and limits requests, redirects, response size and displayed questions. Sign-in walls, closure notices and unreadable pages have separate outcomes.
- A mapped provider that presents an identifiable account wall during verification directs the learner to their browser before Edutu reserves an attempt. An account wall encountered during an existing attempt pauses it. Credentials remain with the provider.
- Auto Apply enforces learner-written responses for the reviewed Human Impacts Institute, Pharos and Learning to Be Heard entry URLs. An operator can also set a mapped form’s `writingPolicy` to `learner_only`. Its statement fields request the learner’s own answer, including when the attempt already contains an AI-generated answer for the same question. The public question preview does no writing.
- The mobile application packet exposes selectable contact details and education from the selected CV. The learner can reuse those facts and retrieve documents while completing a provider-controlled form.
- The public preview identifies file inputs, shows file types when the form lists them, and shows an explicit character limit for a single text input. A required question that accepts either a file or pasted text is labeled as accepting an upload.

## Verification

The public question reads above used live provider pages. An isolated local API, PostgreSQL and Chrome exercised CV selection, an editable draft and browser handoff using fictional data. The single-page and multi-page fixture runs recorded zero provider submissions. All 123 targeted API tests and 131 targeted mobile tests passed, as did both TypeScript checks. The mobile preview passed keyboard, focus order and width checks at 390 pixels in light and dark themes. Live model calls, authenticated partner portal steps, physical phone push and production deployment remain unverified in this audit.

## Interpreting these results

Question counts describe the public fields the reader returned during this audit. Private questions, country-specific routes, subsequent pages, optional disclosures and inputs generated by JavaScript can differ. Opening a portal, registering, paying a fee, passing an eligibility screen or previewing questions leaves the application unsubmitted. The learner reviews and submits in their own browser. Partner acceptance, email delivery, interview outcomes and awards were outside this test.
