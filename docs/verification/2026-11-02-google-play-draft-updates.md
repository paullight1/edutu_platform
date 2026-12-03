# Google Play draft updates — 2 November 2026

App: Edutu (`com.edutu.com`). Default language: English (United Kingdom), en-GB.

## Saved in Play Console

The default store listing is saved in Publishing overview under **Changes not yet submitted for review**. Nothing was sent for review or published during this pass. Production remains inactive; the existing internal-test release was left untouched.

The listing retains five screenshots: deadline onboarding, AI coach onboarding, More, Explore drawer and Goals. The CV screenshot with the visible error toast is absent. Existing AI asset declarations were preserved: feature graphic labelled, icon and app captures unlabelled.

Managed publishing is off. The Console rejected enabling it with “You can't turn on managed publishing at the moment”. Keep changes unsubmitted until the owner authorises the next release step.

### Short description

Find scholarships and internships, build your CV, and plan your next step.

### Full description

Turn your education and career goals into practical next steps with Edutu.

DISCOVER OPPORTUNITIES
Explore scholarships, internships, fellowships, grants and other programmes. Save relevant listings and keep track of application deadlines. Check each opportunity's official source for current eligibility, funding and dates.

PREPARE YOUR APPLICATIONS
Create and edit your CV, choose a template and tailor your experience to an opportunity. Use optional AI assistance to draft, refine and review application materials. Review AI suggestions before you submit.

PLAN YOUR NEXT STEP
Set goals, follow learning roadmaps and organise your application progress in one place.

LEARN WITH A COMMUNITY
Connect with other learners, share useful opportunities and exchange feedback as you work towards your goals.

Edutu supports your preparation. Each scholarship provider or employer makes its own selection decisions.

Create an account to save and sync your work. Some features require a paid plan or credits.

Explore your options. Build your application. Keep moving forward.

## Build status and remaining work

- Console's only active bundle is version code 5 / 1.0.0, on internal testing.
- EAS build 8 completed with the `production-apk` profile; it is an APK and predates the latest fixes. It was not uploaded.
- A fresh production AAB from the verified current source is needed before preparing a new release candidate.
- No cloud build, bundle upload, rollout or review submission was started in this pass.
- Existing content declarations were observed as complete, not independently audited or changed. This is not a compliance or release-readiness sign-off. Follow the outstanding native-device, privacy/deletion, AI consent and purchase verification work in the mobile readiness review.

Evidence: `output/playwright/google-play-unsubmitted-updates.png`.
