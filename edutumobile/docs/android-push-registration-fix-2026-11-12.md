# Android push registration recovery — 2026-11-12

## Evidence and scope

The user's own canonical account had two old iOS registrations and one browser
registration, but no Android registration after enabling Android notifications.
The phone uses Google Play internal testing. The installed build number and
physical-device logs were unavailable, so the exact failing stage on that binary
is not proven. Missing iOS APNs credentials observed in the previous send attempt
are unrelated to Android registration. Expo FCM delivery credentials must be
verified separately after Android registration succeeds.

Code inspection found a reproducible registration-recovery defect: the app shell
set registeredPushUserRef before registration completed and never cleared it on
permission denial, token failure or server failure. Returning from Android system
settings did not retry registration. Separately, the registration service returned
an Expo token even when its backend POST failed. A regression test demonstrated
that false-success behavior before the fix.

## Changes

- Background registration now returns null on backend sync failure.
- A focused hook replaces the app shell's one-shot attempt. It retries silently
  when the app resumes and every five minutes while active until success.
- Successful registration stops retries. Concurrent attempts are excluded.
- The hook respects local notification opt-out, uses the latest auth getter,
  restarts on account changes and removes listeners/timers on unmount.
- Existing explicit settings/setup registration continues to require server
  acceptance and report failure to the user. Existing API backoff is retained.

No native or credential changes, backend changes, new dependencies, Play upload
or OTA publication were made. Local edits do not update the user's installed app.

## Verification

Four Jest suites passed, 31 tests: notificationsRegistration,
pushRegistrationRecovery, firstRunNotificationSetup, mobileShellAndHome.
The rejected-backend regression failed before the service fix and passed after.
Changed-file ESLint with zero warnings passed; git diff --check passed.
The shell suite emitted existing React act/network mock warnings.

## Device acceptance still required

Deliver the reviewed source through the appropriate mobile release path. On the
internal-test Android build, confirm permission, backend registration with
platform=android, an Expo ticket and subsequent delivery receipt, visible banner
with app backgrounded, and tap routing. Inspect native token errors if registration
still fails. Do not infer physical delivery from a unit test or Expo ticket alone.

## Emulator attempt after cache cleanup

Cleared regenerable Chrome/Codex caches where removable, Python, npm/npx,
Homebrew/Prisma, Jest/Node/compiler caches, and an inactive Flutter project's
generated build directory. Active Flutter temporary files, database directories,
project sources, credentials, Downloads and emulator userdata were preserved.
Free space rose from about 1.5 GiB to 3.4 GiB before starting the emulator.

Edutu_Play_API35 (Google Play image, Android API 35 arm64) booted successfully.
Existing com.edutu.com was versionCode 22, versionName 1.0.0, installed as split
APKs. Notification permission was false and POST_NOTIFICATION app-op was ignore.
Launching MainActivity produced ReactNativeJS Running main; UIAutomator showed
startup-screen (ClerkLoading), and repeated launch remained at authentication
startup. No new Android registration or successful push receipt was established.

A current-source assembleDebug attempt downloaded Gradle and progressed through
plugin compilation, but was stopped when available disk space fell below 1 GiB.
It did not produce or install a debug APK. Emulator was stopped; a lower-resource
restart was refused by the emulator's disk-space check. Newly downloaded Gradle
caches/distribution were cleared afterward. No Play/OTA publication was performed.
The source fix has automated coverage; emulator end-to-end acceptance remains
blocked by storage capacity and the installed binary's authentication startup.

## Follow-up: auth startup and delayed registration

Additional safe cleanup included unused downloaded document-tool dependencies,
inactive Flutter compiler/build output, temporary APK/JDK inspection artifacts,
and regenerable build/browser caches. Active Flutter jobs, project source,
credentials, Downloads, emulator userdata, and temporary database files were
preserved. Peak observed free space was 6.4 GiB. Concurrent build/swap activity
subsequently consumed much of that space; free-space readings varied substantially.
The Mac has 8 GiB physical RAM; swap use exceeded 9 GiB during these checks.

Android/Chrome/System UI produced ANRs as well as the apparent app auth stall.
Clerk's native environment/client endpoints returned HTTP 200 from the host;
the environment endpoint also loaded over HTTPS in the emulator's Chrome.
With host GPU rendering, the installed build22 reached authenticated Home and
Settings, showing the user's existing my.edutu@gmail.com account. This disproves
an unconditional inability of that installed binary to initialize Clerk. Software
rendering and severe host resource pressure are material confounders. A later
host+GuestAngle run was attempted to avoid the API35 GLES compatibility warning.

Source changes added:
- AuthStartupScreen offers recovery after 20 seconds instead of an indefinite
  uninformative loading screen. Retry reloads the app; errors remain visible.
  Protected routes remain behind ClerkLoaded. No auth bypass or sign-out added.
- Push API timeout now starts AFTER Clerk supplies the fresh auth token. A test
  reproduced the old failure by delaying token retrieval 13 seconds before an
  otherwise healthy HTTP request; it passes after moving the timeout.
- Settings no longer persists an OS permission denial as a notification opt-out.
  The visible switch still reflects OS permission, while saved intent retains
  the server preference. The offline hydration path likewise preserves intent.
  This lets the registration hook retry after a system-settings permission
  change while respecting an actual in-app opt-out. Two regressions failed
  before the fix and passed afterward.

Final source verification: four suites / 27 tests passed with --testTimeout=30000
(notificationsRegistration, pushRegistrationRecovery, authStartupScreen,
mobileProfileRoutes). The ordinary five-second limit had caused two pre-existing
profile tests to time out under load. npm run typecheck and changed-file ESLint
with --max-warnings 0 passed. Git diff --check passed for changed tracked files.

Runtime limits: Android POST_NOTIFICATIONS was granted via adb for the
permission-granted-state test (this did not test the OS permission prompt).
Firebase client config matched edutu-mobile / sender779168587758 / com.edutu.com.
Installed APK inspection confirmed the backend.edutu.org API hostname. The own
account's server token records still contained only the two old iOS devices at
last check. No Android token, Expo ticket, provider receipt, or visible push was
claimed. Current-source APK assembly was canceled under resource pressure and
was not installed. No Play release, OTA publication, credential replacement or
new account was created. Other jobs were left running as explicitly requested.

Final isolated observation: after all source checks completed, the Play API35
emulator was restarted with `-gpu host -feature GuestAngle -cores 4` and no test
or build work from this chat competing with it. It reported boot complete after
176958 ms, then logged `detected a hanging thread 'QEMU2 CPU1 thread'. No response
for 25960 ms` and shut down. adb subsequently reported no emulator device. Host
swap allocation reached 10496 MiB (9726 MiB used), with 135 MiB free disk at that
observation. A final own-account lookup still found only the two old iOS Expo
registrations. No successful Android registration or push delivery was observed.
The actual failed token-creation/sync stage on installed build22 remains unknown;
source bug reproductions do not establish that this binary's failure is resolved.
This chat's canceled Gradle8.13 caches/distribution were cleared afterward; the
other active Gradle9.3.1 build and user-requested other jobs were left untouched.
