# Edutu on WhatsApp and Telegram

## Implementation plan

Learners should be able to find an opportunity, act on it, and see the result in their existing Edutu account while staying in a private chat. The November WhatsApp pilot already has a durable inbox, Clerk linking, and handlers for opportunities, CVs, applications, study, goals, events, community, marketplace, and account settings.

1. Route verified Meta messages and private Telegram messages into the same inbox and learner workflows. Keep each bot's sender identity, link, recent results, confirmations, coach thread, and reminder consent independent. Edutu's profile, bookmarks, applications, and other learner records are shared.
2. Link from the chat with a ten-minute challenge. The learner signs into Edutu, requests a code, and returns it to the originating chat. The API resolves the profile and Clerk subject from that binding for each turn. Disconnecting one chat revokes its access immediately.
3. Handle common requests such as “save the second scholarship” directly. Give the existing metered coach a bounded menu of Edutu actions for other phrasing. Show the learner any inferred change before execution. Keep prices, permissions, document ownership, and confirmations in the existing services.
4. Deliver text, voice notes, CV files, and opted-in deadline reminders through the appropriate provider. Keep checkout and account security in their supported flows. Start each channel behind its own configuration switch.
5. Verify the same learner journey on both channels and test duplicate updates, two different learners, refused permissions, and disconnection. For a live pilot, measure successful links and the first saved or tracked opportunity per connected account. Check provider acceptance separately from receipt on a device.

## Pilot setup

1. Apply the canonical API migrations in timestamp order before switching on the workers. The inbox baseline supports installations with the November pilot already present. The assistant migration adds bound action confirmations, shared usage limits, scheduled reminders and short-lived call signaling. [Inbox baseline](../../backend/services/services/api/supabase/migrations/20261206085900_chat_inbox_baseline.sql), [assistant migration](../../backend/services/services/api/supabase/migrations/20261206090000_chat_assistant.sql) and [WhatsApp application updates](../../backend/services/services/api/supabase/migrations/20261207090000_whatsapp_application_updates.sql)
2. Deploy the API and web app together through Docploy. Set `EDUTU_PUBLIC_APP_URL` to the web app that uses the target Clerk environment. The web app must serve `/whatsapp` and `/telegram`. The API needs its normal database and AI configuration. In local development, enable `DEV_SCHEDULED_JOBS_ENABLED=true` on the test database so the inbox drains.
3. Configure Meta's business number, signature secret, verification token and webhook subscription using the WhatsApp pilot runbook. In the API service environment, set `WHATSAPP_BUSINESS_ACCOUNT_ID` and `WHATSAPP_APP_ID` for the operator checks. Give each utility template a separate name and set its locale. The management commands require a Meta token with WhatsApp business management access. [WhatsApp setup and real-device checks](edutu-whatsapp.md)
4. Create the Telegram bot through BotFather. Set `TELEGRAM_BOT_USERNAME`, `TELEGRAM_BOT_TOKEN`, `TELEGRAM_WEBHOOK_SECRET`, and `TELEGRAM_ENABLED=true` in the API service. Use a separate random webhook secret and the bot's public username. From the API package in that environment, run the registration command below with the real API base URL. Registration preserves pending updates. The check command reads back the registered URL and queue size. [Telegram webhook API](https://core.telegram.org/bots/api#setwebhook)

```sh
node scripts/telegram-webhook.mjs register https://your-api-origin
node scripts/telegram-webhook.mjs check https://your-api-origin
node scripts/whatsapp-setup.mjs check https://your-api-origin
```

The WhatsApp check verifies the business number, subscribed app, signed and unsigned empty callbacks, and approval and parameter counts for both reminder templates and the configured application update template. To submit missing English templates, run `node scripts/whatsapp-setup.mjs submit-templates https://your-api-origin` from the API service. Existing templates retain their content. Meta approval and receipt on a test device are separate steps. For other languages, submit localized copy through WhatsApp Manager. [Meta template management](https://developers.facebook.com/docs/graph-api/reference/whats-app-business-account/message_templates/)

Telegram registration first checks the bot identity, current callback and the API’s handling of unsigned and authenticated empty updates. To move an existing bot, append `--replace-from` and its exact previous webhook URL. The account holder can disconnect a chat from Edutu Settings while the bot is disabled or after its number or bot identity changes.

Open Settings → Apps in Edutu or send LINK directly in a private chat. Telegram also accepts `/start` and `/help`. A signed-in learner requests the proof on the Edutu page and returns it to the originating chat. The proof expires after ten minutes. [Telegram private-chat deep links](https://core.telegram.org/bots/features#deep-linking)

## Learner journeys

A linked learner who says “Hi” gets a greeting using their given name and field of study from their Edutu profile. They can change their profile name with “change my name to …”. Both chats read the same learner record. Each chat keeps its own recent results and short-lived confirmations.

**Scheduled reminders.** After MATCHES, ask “remind me to apply for this opportunity by next month”. If multiple results are in play, the bot asks for a number. It previews the listing, local date, time and timezone. “Next month” means 09:00 on the first day of the next calendar month. “In a month” keeps the day where possible. An absent or invalid profile timezone yields an explicit UTC preview. The learner can specify a different time, confirm, list, move or cancel. STOP cancels pending reminders on that channel. The worker checks quiet hours, the current link, notification preferences and the listing before delivery.

Telegram can send these reminders directly. For WhatsApp, configure an approved utility template using `WHATSAPP_SCHEDULED_REMINDER_TEMPLATE` and `WHATSAPP_SCHEDULED_REMINDER_TEMPLATE_LANGUAGE`. Its two positional body parameters are the opportunity title and the Edutu listing URL. A separate template continues to serve the existing daily deadline digest.

**Auto Apply.** “Auto apply for the second one” checks the same provider pilot, application profile and monthly allowance as the platform. The confirmation names the listing and the allowance. AUTO CVS lists owned CVs. AUTO APPLY 2 WITH CV followed by the CV ID selects one. AUTO STATUS shows the current attempt. AUTO ANSWER previews the learner’s answer to a specific version of the provider’s question. The learner uses the app for files and detailed review and completes final submission on the provider’s website.

**WhatsApp application updates.** Set `WHATSAPP_APPLICATION_UPDATE_TEMPLATE` and `WHATSAPP_APPLICATION_UPDATE_TEMPLATE_LANGUAGE` in Dokploy. If Auto Apply is installed after this migration, run `select private.attach_whatsapp_attempt_trigger();` after creating the attempt table to enable its status events. Tracker updates work independently. The approved utility template takes the opportunity title, new status and Edutu applications URL, in that order. In a linked chat, type UPDATES ON to receive future tracker and Auto Apply status changes. UPDATES shows the setting. UPDATES OFF ends these messages. STOP also cancels reminders. A new link requires fresh consent. The worker respects quiet hours and limits delivery to six updates per learner in 24 hours. Pending events expire after a day. A provider message ID records acceptance. Verify receipt on the handset.

**Voice notes.** VOICE HELP describes transcription and plan use. After VOICE ON, a learner can speak the same requests, including selecting a result and setting a reminder. They receive a text reply they can review and confirm. Linking codes, confirmation codes and consent settings require a typed message. Voice notes use the account’s existing voice allowance. A deterministic request such as a reminder needs no additional coach turn.

## WhatsApp coaching calls

An eligible learner sends CALL ME and confirms the one-time code. Edutu checks Meta’s current permission and action limits for that recipient. If WhatsApp requests native approval, the learner grants it in WhatsApp and asks for a call again. The call can address the learner by name and discuss up to three upcoming Edutu deadlines. Account changes go through the linked chat. A rejected or unanswered call opens no paid AI session. [Meta business-initiated calls](https://developers.facebook.com/documentation/business-messaging/whatsapp/calling/business-initiated-calls) and [user call permissions](https://developers.facebook.com/documentation/business-messaging/whatsapp/calling/user-call-permissions)

Enable Calling API on the eligible WhatsApp business phone number, select Graph signaling and subscribe the existing signed webhook to the `calls` field. Configure `WHATSAPP_CALLING_ENABLED=true`, `OPENAI_API_KEY` and `WHATSAPP_CALL_BIND_IP` in Docploy. The bind address must belong to the API host or container. Allow UDP 41000–41100 and a reachable return path from both providers. A NAT deployment may configure `WHATSAPP_CALL_STUN_URL` with its STUN server and forward that port range. Calls need bidirectional Opus media. Use an opted-in WhatsApp test number to verify ringing, acceptance, audio in both directions, hangup and credit accounting on the production network. [Meta calling setup](https://developers.facebook.com/documentation/business-messaging/whatsapp/calling)

## Fair use and delivery

| Boundary | Enforcement |
| --- | --- |
| Inbound traffic | Up to 24 ordinary messages per sender per server-clock minute enter the durable queue. Privacy controls remain available above that threshold. |
| Linked chat | Up to 10 requests per UTC minute and 150 per UTC day per learner across both channels. Existing tier entitlements, daily AI and voice allowances and credit reservations still apply. |
| Scheduled reminders | Up to 12 pending across channels and three reminders per UTC delivery date. Delivery reservations survive relinking. Rate-limited sends can retry. Ambiguous provider results are retained as uncertain. |
| Auto Apply | The platform’s current plan, pilot, monthly counter and versioned attempt own admission. Replaying a confirmation cannot start another application. |
| Calls | Two dial attempts and one native permission request per learner in a rolling 24 hours. One active call per learner, four active requests across replicas, and 200 call or permission attempts per deployment in 24 hours. Each coaching call lasts up to 55 seconds and uses the existing one-minute reservation. |

Check pending, failed and uncertain rows in `edutu_chat_reminders` and provider delivery status before troubleshooting an unreceived reminder. A sent receipt indicates that the provider accepted the message. An uncertain send needs reconciliation before any manual reissue.

## Acceptance on a test device

Run `npm run test:chat:postgres` from the API package for the account-linking, replay, reminder and call journeys. It creates and removes a private Unix-socket PostgreSQL database. `npm run test:chat:setup` exercises provider setup against simulated Meta and Telegram responses. Both checks also run in backend CI.

| Learner action | Expected result |
| --- | --- |
| Ask for a scholarship before linking, then ask to see the profile. | The catalog works for a guest. The profile request prompts for linking. |
| Link both chats to one account. Change the major in WhatsApp and ask to see the profile in Telegram. | Both show the same major as the web profile. A second learner sees their own profile. |
| Ask for matching opportunities and say “save the second scholarship.” | The chosen listing appears once in Saved. An expired or missing result prompts a fresh search. |
| Ask to track a result, to apply, or to record an already-submitted application. | Tracking creates a draft. Applying opens the listing's instructions. Recording a submission requires confirmation in chat. |
| Ask for CV help, consent, upload a test CV and request tailoring. | The usual allowance applies after confirmation. The learner receives the PDF and can open it in Edutu Documents. |
| Enable voice notes and send an Ogg Opus note under 60 seconds. | A spoken reminder shows the correct listing and local time. Consent and the existing voice allowance apply. |
| Turn on deadline reminders and then send STOP. | Each channel honors its own opt-in and the learner's quiet hours. A new opt-in applies to future reminders. |
| On a linked test handset, type UPDATES ON, start Auto Apply on an eligible test listing and confirm the named listing. Trigger a status change on the test application. | AUTO STATUS agrees with Edutu. The handset receives the new status and a working applications link. Type UPDATES OFF, change status again and verify no further message arrives. |
| Disconnect Telegram, then ask both chats for the profile. | Telegram asks to reconnect. WhatsApp keeps its existing connection. |

Telegram supports current Edutu plan and credit balances, existing marketplace enrollments, and confirmed free enrollments. Selling digital plans, credits, or paid listings inside Telegram requires a Stars checkout. [Telegram digital-goods payments](https://core.telegram.org/bots/payments-stars)

The inbox retains provider message IDs for 30 days. A rejected send can retry its saved reply. An ambiguous send or interrupted action is marked `uncertain` for reconciliation. Verify delivery on the test device after checking callback registration. Disable the relevant channel flag in Docploy to stop its worker and callback independently.
