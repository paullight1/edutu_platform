# Edutu on WhatsApp

Draft for review, November 9, 2026.

## Learner experience

A learner opens a conversation with Edutu’s business number and asks in ordinary language for help finding an opportunity, improving a CV, or progressing an application. Edutu answers in the chat and uses the same learner records and product rules as web and mobile. Existing work is available after linking an account. WhatsApp-originated work appears in Edutu as well.

Proposed first conversation: a learner asks for funded master’s programmes in a field and country, receives up to three currently published matches with deadlines and source links, and chooses one. They link their account through a one-time Edutu link, then ask to save the opportunity, send a CV, and get a tailored draft back in the chat. They can track the application and ask what to do next. A match explains its basis and distinguishes eligibility details the learner still needs to verify.

Before linking, Edutu can search the published catalog using filters the learner provides. It asks the learner to link before accepting a CV for processing, accessing private data, saving work, or using metered account features. The proposed public search uses the existing catalog with bounded input and volume. It requires no guest Edutu user record. Linked learners get the same personalization and entitlement rules as other Edutu clients.

## Integration choice

- **Direct WhatsApp Business Platform integration with the Edutu API.** This is the proposed approach. It gives Edutu control of account linking, permission checks, credit usage, chat continuity, and file handling. It requires operating a signed webhook, message worker, and outbound delivery.
- **Hosted WhatsApp automation with calls into Edutu.** This can simplify phone and inbox setup when a provider supports custom actions. It still needs the same Edutu identity and authorization boundary and adds a vendor that may handle learner messages and CVs. The connected iZap workspace has no WhatsApp number linked, and its suitability for these live workflows has not been established.

## Capability map

| Edutu capability | WhatsApp experience | Backend ownership |
| --- | --- | --- |
| Opportunity discovery and recommendations | Search in natural language, see eligibility and deadlines, ask follow-up questions, save and compare opportunities | Published catalog, recommender, coach tools, bookmarks |
| CVs, letters, and application documents | Send a CV, review changes, tailor to an opportunity, save and receive the document in chat | Upload text extraction, CV service, document rendering, coach |
| Applications and deadlines | Start tracking, ask for status or upcoming deadlines, attach a draft, record submission after confirmation | Application journeys and deadlines |
| Goals, roadmaps, learning tools, and voice | Create goals, adopt a roadmap, report progress, review flashcards or quiz questions, and ask using voice notes | Goals, roadmaps, flashcards, quiz, coach |
| Community, events, marketplace, and creators | Discover, join, RSVP, and perform supported role-scoped actions with confirmations. Open an authenticated Edutu page for a live room, call, or other interface that requires it. | Community and moderation, events, creator, marketplace |
| Profile, preferences, reminders, support, and billing | View or update supported settings, opt into reminders, reach support, view plan and credits, and open secure checkout | Profile, settings, notifications, support, and billing |

This is a delivery sequence. The first internal pilot covers the complete opportunity-to-CV-to-tracker journey. Subsequent releases cover the remaining learner and eligible creator actions. Each existing workflow needs either an in-chat interaction or an explicit handoff for a required external form, secure checkout, or rich interface. Admin and moderation authority remains governed by Edutu roles. Third-party application submission is subject to the opportunity’s actual submission flow. Recording a submission only changes Edutu’s tracking record.

## Identity and authorization

- Route public webhook requests through the NestJS API. Verify the Meta challenge and signature using the raw request body and check the destination business phone ID. Treat message text, media metadata, and model tool arguments as untrusted input.
- Resolve sender identity from the verified provider event and its destination. Link with a short-lived, single-use Edutu challenge scoped to that sender and business number. The learner authenticates in Edutu, then completes a proof of possession in the originating chat before the binding becomes active. Reject replays and account conflicts. Give linked users an unlink action in chat and in authenticated Edutu settings. Recheck the link on each private action and before sending private outputs. A verified sender ID establishes control of the chat, and a verified Edutu session establishes control of the Edutu account.
- For the pilot, use Clerk web sign-in and allow one active binding per Edutu account and sender on the business number. Require unlinking before linking a replacement number or account. Unlink revokes pending challenges and confirmations and prevents queued private replies from sending. Keep user-owned documents and application records under existing Edutu retention and deletion rules.
- Use the canonical Edutu user ID and auth subject where their respective services expect them. Enforce existing ownership, role, and metering policies in shared services. Existing `@AiMetered` and `WebPaidToolsGuard` controller protections do not run when a worker calls a service directly. The worker needs the same authorization and charge/refund behavior using the inbound message ID to prevent duplicate charges. Restrict the coach to the supported action set and require a scoped, expiring confirmation for destructive, paid, or externally visible mutations.
- Process uploads after linking and showing the privacy notice. The pilot accepts PDF, DOCX, and plain text. Fetch media from Meta’s authenticated API with size, type, and timeout limits. Reuse Edutu text extraction and renderers, keep files private, and expire temporary copies. If extraction finds no text, ask for an editable copy or pasted text. Avoid CV text, raw sender IDs, and message bodies in logs. Review provider data use, retention, deletion, and unlink behavior before onboarding learners.

## Message processing and release

Persist valid incoming events before acknowledging them. Dedupe by business phone and inbound message ID. Process one turn at a time per chat to preserve context and prevent concurrent state changes. Use durable records for outcomes and outbound sends. Handle transient failures with bounded retries and route uncertain send outcomes to reconciliation so a timeout cannot automatically repeat a document or account mutation. Reuse existing chat threads and message metadata, with WhatsApp-specific presentation of links, files, and follow-up actions. Treat failed delivery as distinct from failure to generate or save the work.

Start with learner-initiated chats from team-controlled test devices on a Meta test number. Register Edutu’s business number and deploy via Docploy for the production rollout. Public enablement depends on the intended markets and eligible audience, Meta’s treatment of the use case, and the channel-specific privacy notice. For reminders, record opt-in and opt-out, and use approved templates outside the 24-hour reply window. Offer a direct link to Edutu’s existing support page from chat. [WhatsApp Business Messaging Policy](https://whatsappbusiness.com/policy/) · [WhatsApp Business Solution Terms](https://www.whatsapp.com/legal/business-solution-terms?lang=pa&locale=ca_ES)

## Acceptance and verification

- Complete the pilot journey from a real WhatsApp device with an Edutu test account. Verify that opportunities are current, the tailored CV preserves the learner’s facts, the document arrives privately, and saves and application updates appear on web or mobile.
- Verify wrong-account linking, forwarded links, concurrent attempts, unlink during a queued turn, duplicate and out-of-order deliveries, provider timeouts, unsupported uploads, empty search results, and exhausted credits. Show short recovery instructions in chat when the learner can resolve the issue.
- Before declaring parity, verify each capability above against its existing Edutu entry point and exercise each in-chat action and authenticated handoff with its real permission and entitlement states. Verify opt-out and template delivery on the production configuration.
- Track the funnel from first inbound message to a useful match, successful link, completed document, and saved or tracked application. Measure delivery failures and support handoffs without storing message text in analytics.
