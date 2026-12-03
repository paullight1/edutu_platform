# Mobile performance improvements — 2026-11-12

## Implemented

The root layout imports i18n during startup. Previously i18next received nine
languages and eleven namespaces each on every launch. The generated resource
module now uses literal-path loaders: only English is registered initially, then
the saved/device language is loaded before changing language. Language selection
loads its catalog before switching. English fallback and offline language access
remain available. The generator was updated so regeneration preserves this behavior.

Successful public GET responses in lib/api.ts previously awaited bounded-cache
persistence (including its serialized storage queue). They now return after JSON
parsing and persist in the background. Cache failures remain best effort. The
existing restrictions on persisting authenticated responses are preserved.

## Before / after evidence

| Metric | Before | After | Evidence |
| --- | --- | --- | --- |
| Catalogs registered at English initialization | 99 | 11 | Generator inspection and real i18next test |
| Languages registered before restoring preference | 9 | 1 | Resource-loading regression test |
| Source JSON bytes in initially registered catalogs | 1,465,158 | 171,571 | Sum of locale JSON source files; not heap or bundle measurement |
| Successful GET waits for disk persistence | Yes | No | Test holds cache write unresolved while asserting response returned |
| Added runtime dependencies | 0 | 0 | No manifest change in this work |
| Installed size, release bundle, startup milliseconds, frame timing, heap | Unmeasured | Unmeasured | No release/device benchmark performed |

All languages are still packaged. This reduces startup registration work; it does
not establish a smaller download. Selecting a new language evaluates its local
catalog on demand. Previously selected catalogs remain registered for later use;
this is bounded by the existing nine languages. Background cache writes can be
lost if the process exits immediately after a response; offline persistence was
already best effort.

## Verification

- npm run typecheck: passed.
- Targeted ESLint on changed source, generator and tests with --max-warnings 0: passed.
- Four focused suites: 10 tests passed (language loading/selection, API latency,
  bounded cache eviction/expiration).
- Seven related suites: 44 tests passed (includes the two new suites; totals overlap).
- Language-loading suite rerun after strengthening catalog equality assertion: passed.
- Existing opportunity-service tests emitted mocked-network fallback warnings but passed.

There was no booted iOS simulator, and adb was not on PATH. No physical-device,
release-build, slow-network UI, memory, battery or frame-rate result is claimed.

## Remaining measurements

Use the same release build configuration and a representative lower-end Android
phone for before/after runs. Record OS, device, network, account and cache state.
Measure cold startup, warm resume, home feed, opportunity detail, search, and back
navigation repeatedly. Include offline/timeout, sign-out/account switching, long
lists and repeated navigation; inspect memory growth, request count and bytes.
Measure release artifact size separately. Existing feed request sharing, bounded
cache storage, pagination and deferred widget work were already present in this
workspace and are not attributed to this change.
