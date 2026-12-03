# Mobile performance foundation — 6 November 2026

Implementation is partial; this is not release acceptance.

## Backend

Production `/health/ready` still returned 503 with database `query_failed` during this run. No Docploy connector or authenticated deployment session was available. The dashboard URL has been requested. Do not change database credentials speculatively or mark readiness healthy without a successful database query.

Catalogue cursors now reject invalid UUIDs and unparseable dates before SQL. Catalogue query failures produce a sanitized 503; public cache headers are set only after success, with stale-if-error for an upstream cache that supports it. These changes do not repair the production database or configure Cloudflare caching.

## Mobile

- Feed requests and fallback queries request 40 rows instead of 160/250. Full cursor pagination and compact server card DTOs remain outstanding; reducing to 12 immediately would silently narrow current discovery.
- Background feed request timeout is 18 seconds; existing cached UI remains available while revalidation runs.
- Only the current account's latest 40-row snapshot is retained in the snapshot memory map.
- Added serialized managed cache with an 8 MiB estimated payload budget, 512 KiB per-entry limit, 160-entry limit, TTL and oldest-write eviction. It owns only indexed keys and never evicts drafts/outbox/auth storage. Index overhead and underlying storage overhead are additional.
- Feed snapshots migrate to managed v2 keys; large legacy snapshots are discarded before parsing. Detail cache uses a seven-day TTL. Old unindexed detail keys and other legacy feature caches still need cleanup/migration.
- Generic API cache excludes authenticated responses, including custom Authorization headers, until explicitly owner-scoped repositories replace it. Public responses use managed storage.
- Shared HTTP helper composes external cancellation with timeout. Requests with custom headers/signals are not coalesced across consumers.
- Community recovery refresh is limited to once a minute while foregrounded, with immediate resume reconciliation and no overlapping scheduled refreshes.

## Verification

Backend catalogue suites: 2 suites, 7 tests passed. Mobile cache/opportunity suites: 2 suites, 27 tests passed after updating changed timeout/payload contracts. Product API and opportunity loading hook suites passed in the initial run. Final build/typecheck/lint results are recorded in the chat.

## Outstanding acceptance

Restore production database through existing Docploy; build compact DTO/bootstrap contracts and cursor-based mobile discovery; migrate remaining caches and offline actions; implement adaptive request scheduling; enforce image cache budget; test account switch/logout and expired sessions; measure release-build cold starts, Android PSS/JS memory, cache directory/database/WAL size, packet loss and 2G profiles on physical low-end devices. No RAM or whole-app disk cap has been measured or guaranteed.
