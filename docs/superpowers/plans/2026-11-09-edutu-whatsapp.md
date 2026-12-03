# Edutu on WhatsApp Implementation Plan

> **For agentic workers:** Use superpowers:executing-plans to implement the tasks in order.

**Goal** — Deliver the approved search-first WhatsApp pilot and extend it to the remaining Edutu workflows.

**Architecture** — The NestJS API receives signed Meta events and stores them in a private Postgres inbox. A worker runs Edutu's existing services and sends replies using the official Cloud API. Clerk authenticates account linking in the web app and a message from the original sender completes the link.

**Tech stack** — NestJS, Postgres, Clerk, React, WhatsApp Cloud API.

**Spec** — `docs/superpowers/specs/2026-11-09-edutu-whatsapp-design.md`.

## Pilot

- [x] Implement `src/whatsapp/whatsapp-meta.ts` and verify raw-body signatures and business phone filtering.
- [x] Add the private Postgres inbox, durable replies and account bindings. Deduplicate message IDs and hold uncertain work for reconciliation.
- [x] Wire the webhook, worker, Clerk-authenticated claim and unlink endpoints, and web settings. Require the linking code in the originating chat.
- [x] Connect the public catalog, linked coach, saved opportunities, applications and deadlines, and confirmed CV tailoring using the existing Edutu services.
- [ ] Configure a Meta test number and run the pilot on a real device before enabling production.

Ruling — `SAVE` and `TRACK` are explicit, reversible commands that affect only the learner's own Edutu records. CV tailoring and recording submission require a scoped confirmation.

## Remaining Edutu workflows

- [x] Add commands to create and update goals, browse and adopt roadmaps, and check off roadmap steps.
- [x] Add public event discovery and confirmed registration from a linked Edutu account.
- [x] Add flashcard creation and review, and quiz generation, question display, and scoring.
- [x] Add profile edits, opportunity and notification preferences, plan and credit balance, and secure checkout handoffs.
- [x] Add community discovery, recent posts, and confirmed joins, leaves, and text posts. Route join forms to their existing Edutu screen.
- [x] Add public marketplace discovery, enrollment with price confirmation, creator and mentor application status, creator dashboard, and listing submission for review.
- [x] Add voice note consent, transcription using Edutu's existing OpenAI credential, and coach replies.
- [ ] Verify voice notes and the creator application handoff on a real device.
- [x] Add WhatsApp reminder opt-in, immediate opt-out, and delivery using a configured Meta template. Link support requests to Edutu's existing support form.
- [ ] Approve the reminder template in Meta, validate the target markets and eligible audience, then verify parity and production delivery through Docploy.
