# Web tablet and release-notice production rollout

4 November 2026. User authorized production rollout through Docploy and live verification.

## Release evidence

- Web fix commit: `285e53cf79478ba45019fb9f5ab96a2ceec539bf` (`Fix Edutu release notice and tablet dashboard layout`), committed and pushed to `main`.
- The frontend autodeploy was observed running in Edutu / production / FRONTEND, application `Zcls8xTuMUI3PNyHnd46U`, service `edutu-frontend-aineac`.
- Docploy subsequently reported **Done**, duration **6m 31s**, for `ead19a1ffe34c1424d686648616458935f7685a2`. That concurrent mobile commit has the web fix commit as its direct parent, confirmed locally and through GitHub. The web files were preserved.
- Live release metadata changed from `4b238089-f7fa-4277-ab95-a5b3f9ee7c57` to `a9197f99-fc19-4486-93a1-cf24f7d273af`.
- Live main bundle: `/assets/index-BNEJhWwm.js`; dashboard bundle: `/assets/Dashboard-_SOrsO0l.js`.
- Public HTTP inspection confirmed the new Edutu notification text, absence of the Top100 notification text from the entry bundle, the compact toast class, container queries, bounded banner CSS, the dashboard layout classes, and a promotion call that omits the stretching option.
- `version.json` returns HTTP 200 with `no-store, no-cache, must-revalidate, proxy-revalidate, max-age=0`.
- Artifact details: `output/verification/edutu-web-tablet-production-artifacts-2026-11-04.json`.

## Checks

Before pushing this release, web TypeScript and 33 focused release/dashboard/banner/next-step tests passed. The preceding implementation run passed all 762 web tests and the production build. GitHub web lint, tests, TypeScript/build/PWA validation and architecture governance passed for the fix commit. The broader CI run failed Mobile Tests and the mobile security audit; those packages were not changed by the web fix commit. A subsequent concurrent mobile patch was deployed as noted above; its CI status is outside this verification record.

## Remaining live acceptance

The existing authenticated Chrome dashboard was observed before rollout with the old Top100 notice and a populated profile/activity/calendar feed. After the deployment completed, browser control disconnected during the attempted Refresh now interaction. Neither completion of that click nor a refreshed rendered dashboard was observed. Chrome subsequently became unavailable to the browser integration and unresponsive to native control. The user was asked to reconnect Chrome. The fallback in-app browser loaded the live origin but did not share the signed-in session.

**Live rendered acceptance remains pending.** Public asset checks are deployment evidence, not proof of responsive rendering or the update transition.

When browser access is restored:

1. Load the deployed signed-in dashboard and verify actual geometry and images at 540, 717, 768, 820 and 1024 CSS-pixel widths; check overflow and readable profile/shortcut labels.
2. Keep a session of the new code open and rebuild only the existing FRONTEND app through Docploy. Builds emit a unique release ID even for the same source revision; no additional code change is required.
3. Resume the older session, confirm the actual Edutu notice at the bottom right above smaller-screen navigation, and capture a screenshot.
4. Click Refresh now and confirm the latest app loads and the notice disappears. Check dismissal and keyboard access without changing learner data.
5. Reset the temporary viewport override and record the live results and screenshot paths.

No second frontend rebuild was initiated before browser access was lost. No production environment, database or migration settings were changed by this work.
