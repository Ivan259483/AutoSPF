# AutoSPF+ AI Concierge and Sales Inbox

Engineering review · 20 December 2026 · `feature/intelligent-ai-human-concierge` · base `d96723b`

**Release decision — hold production rollout.** Local tests exercised the real web chat, Express routes, Socket.IO and MongoDB together. Native builds still need device acceptance, mobile lint has existing failures and the external provider and push paths need staging validation. No production deployment, environment change, live customer operation or migration was performed.

## Audit and decisions

The original customer widget, secondary floating chat, native screen and Sales panel had separate handling for the same conversation. The secondary chat could simulate a reply. Status normalization could fall back to AI, some clients used a default representative, and a check only at the beginning of an AI request could leave a late completion able to interrupt a handoff. Anonymous restoration of a linked thread, role-only write checks, retries and overlapping refreshes also required explicit ownership, ordering and deduplication rules. Polling alone left participants temporarily out of sync. Sales had no complete supervised transfer, explicit review and post-resolution feedback cycle.

The implementation extends the existing conversation, message, session, notification and booking services. The old floating component now uses the real widget. The existing mobile chat presentation work already present in the working tree was retained and extended. No new UI framework, second inbox or database collection was added. The supplied screenshots informed the interaction flow only. All screenshots below use synthetic people and conversations.

## Lifecycle and persistence

1. New conversations begin with AI. Legacy open threads remain compatible. Requests for a person, repeated difficulties and uncertain answers can produce an offer. No staff request is created until confirmation. Continue with AI dismisses the offer.
2. The authenticated customer uses the account identity. An anonymous user supplies the guest key and required contact information. Confirming creates a handoff event and enters `needs_sales`. The customer can append details and can cancel back to AI until someone accepts.
3. An eligible representative accepts or sends the first permitted reply. The server assigns a single owner and records the join. Review requires an explicit action. `in_conversation`, `waiting_customer` and `booking_created` stay human-managed. Unknown states do not authorize AI.
4. The current owner or administrator can transfer to another eligible account. The recipient owns subsequent replies, the prior owner loses write access, and earlier sender names remain on earlier messages. Disconnection alone does not silently change ownership. An administrator can transfer an unavailable owner's thread.
5. Resolution stops sending. Feedback is optional, one rating per thread from 1–5 plus up to 1,000 characters. Reopening an eligible previously escalated resolved or closed thread returns it to the queue without dropping its history. A new conversation gets a separate ID. Converted records stay terminal.

**Schema.** ChatConversation adds a lifecycle version, expiring write token and deadline, offer dismissal and review times, unread count, customer and Sales delivery/read timestamps, assignment events with actor and previous/new owner, generated summary and embedded feedback with time, customer and representative IDs. ChatMessage adds the helpful vote. Existing message IDs, client IDs, sender fields, session links and statuses remain in use. The transition filter checks the stored status and owner. A short per-conversation MongoDB lease serializes cooperating writes across workers. Contention times out after about three seconds and an abandoned lease expires after 30 seconds. No backfill is required. Never clear chat collections during rollout or rollback.

## Contracts, privacy and reliability

All paths below are relative to `/api/chat`.

| Surface | Behavior |
| --- | --- |
| Customer sessions and history | Existing `/session`, `/conversations`, `/conversations/:id` and `/conversations/:id/messages` support restoration and older history. The customer list and message pages use scoped cursors and deterministic time plus ID ordering. The message window is 100 rows. |
| Customer actions | Existing `POST /handoff` and message submission. Added `POST /conversations/:id/actions/:action` for continue, cancel, feedback and reopen, and `PATCH /conversations/:id/messages/:messageId/vote` with a boolean helpful value. |
| Sales | Added `GET /sales/agents` and `POST /sales/conversations/:id/transfer`, `/review` and `/assist`. Existing list, detail, assignment, reply, status, notes, booking and deletion paths remain. Transfer takes a target ID. Assistance takes a tool and optional draft. |
| Receipts | Both sides use their conversation's `PATCH .../read` with a message ID. Delivery-only acknowledgements do not clear unread state. Stale latest-message read attempts conflict. New clients suppress read acknowledgements when away from the relevant view. |
| AI | HTTP `/message`, SSE `/message/stream` and socket requests verify access and AI state. Requests carry the client message ID. Stream output is checked against status and lifecycle version in short batches and again before saving. A late completion is discarded even if a handoff was subsequently cancelled. |
| Socket.IO | Authorized `chat:subscribe` and `chat:unsubscribe` manage thread rooms. `chat:changed` carries an ID and event to trigger authorized refreshes. `chat:typing` is throttled, temporary and scoped. AI response and stream events are directed to the initiating socket. `chat:stream:activity` and SSE activity report work in progress. Reconnects reconcile against persisted messages. |
| Notifications | Queued requests target eligible staff, owned updates target the assignee, and customer notifications use the existing service category and conversation action. Event keys support deduplication. Web links target the corresponding dashboard and mobile routing passes the conversation ID. |

A guest key grants access only to an unowned matching guest thread. Once linked, the authenticated owner is required. Updated legacy tests retain the owner success path and assert anonymous denial. Staff access uses existing live role and authentication checks. Eligible accounts are active, verified, permitted, unlocked and unsuspended. The customer payload excludes private notes and internal summaries. AI draft tools require assignment. Web logout clears chat storage. Guest keys should be treated as secrets and redacted from proxy access logs.

## AI, interfaces and performance

- The concierge reuses existing Groq, service and package knowledge, vehicle and service memory, language handling, tracker and registration flows. It can ask for clarification or offer a handoff. A configured provider is needed to assess real English, Filipino and Taglish answer quality.
- Handoff summary generation runs outside the acceptance path. Staff retain the transcript and existing handoff details if generation fails. The prompt requests concern, vehicle, service, prior assistance, reason and next step. Context is limited to 16 recent messages, bounded excerpts, session details and an owner-matched linked booking. Common email and Philippine phone patterns are redacted. This is partial redaction. Review provider data handling before enabling it with real traffic.
- Staff can request a summary, suggested response, grammar correction, professional or friendly tone, shortening, or English, Filipino and Taglish variants. The representative reviews and sends the draft. Generated text requires human verification.
- Web customers get the branded home, history, grouped transcript, real dates, copy and vote controls, handoff choices, contact capture, live representative identity with initials fallback, resolution, feedback and reopening. The notification link selects the requested conversation.
- The Sales Inbox retains the dashboard and booking workflow. It includes queue filters, search, unread and waiting information, transcript and receipts, explicit acceptance, review, transfer, templates, AI tools, internal notes and responsive customer context. The context loads up to four recent bookings. The existing Sales list ceiling is 200.
- Native Expo uses a full-screen opaque route with safe areas, keyboard-aware scroll and sticky input, selectable text, grouped local dates, real action chips, a restrained typing state, dynamic Sales header, history, retry and lifecycle actions. Notification routing and foreground reconciliation reuse existing infrastructure. Chat attachments remain unavailable because the existing chat API has no supported attachment contract.
- History windows, coalesced invalidations, event listener cleanup, typing expiry, batched streaming and polling fallback bound work. No production throughput or memory claim follows from the local test times.

## Screenshots

Chrome with the actual widget and Sales panel in an isolated local harness. The narrow images show responsive web views. The names, numbers and records are fixtures. No native screenshots were captured.

[Welcome](concierge/welcome.png) · [Vehicle follow-up](concierge/follow-up.png) · [Taglish escalation](concierge/offer.png) · [Waiting](concierge/waiting.png) · [Review](concierge/review.png) · [Reply](concierge/reply.png) · [Transfer](concierge/transfer.png) · [Resolution and feedback](concierge/resolved.png) · [Small viewport](concierge/small.png) · [Sales Inbox](concierge/inbox.png)

![Sales Inbox with a reviewed conversation and reply](concierge/inbox.png)

## Validation evidence

Node 26.13.0. Backend runs used a local source copy, isolated environment and disposable MongoDB 7.0.14. Only synthetic identities were used. The browser harness mounted the actual customer and Sales components with fixture authentication, Express chat routes and Socket.IO on loopback. It used signed test tokens and staff second-factor claims. It did not exercise the external identity provider, actual OTP delivery or real staff. Provider interruption was controlled in the test process. Other local browser chat runs used the actual provider-unavailable path.

| Check | Observed result |
| --- | --- |
| Backend `node --test --test-concurrency=4 --test-timeout=180000 tests/*.test.js` | 689 passed, 0 failed, 0 skipped in 118.2 seconds. |
| Backend `node --test tests/chatSalesRoutes.test.js` | 20 passed, including the provider-free vehicle follow-up and the multi-owner test. Also included in the full run. |
| Web `npm run type-check` and `npm run lint` | TypeScript exited 0. ESLint exited 0 with 1,036 warnings. |
| Web `node --experimental-strip-types --test tests/*.test.ts tests/*.test.mjs` | 183 passed, 18 opt-in browser cases skipped in the default run. |
| Web `npm run build` | Production build succeeded in 6.54 seconds with a temporary output directory. Vite warned about chunks over 600 kB. |
| Web Chrome tests on local production preview | With CUSTOMER_PAYMENT_TEST_URL, DASHBOARD_TEST_URL, POS_TEST_URL and SALES_TRANSACTIONS_TEST_URL set to the preview origin, `node --test --test-concurrency=1 tests/*browser.test.mjs` passed 17. The separate pre-change Transactions screenshot baseline is disabled by the suite in after mode. An earlier concurrent run timed out on the cash PDF test. It passed individually and on the final serial run without changing its assertions or timeout. |
| Native `npm run typecheck` and `npm run test:chat-screen-state` | TypeScript exited 0 and all 6 chat state tests passed. |
| Native `node --experimental-strip-types --test --test-concurrency=2 tests/*.test.ts tests/*.test.mjs` | 201 passed, including chat state. |
| Native `npm run test:navigation -- --watchman=false` | 7 Jest suites, 63 passed including mounted React Native chat tests with mocked native and service boundaries. |
| Native `npm run lint` | Failed with 93 errors and 98 warnings. A clean archive of the base commit with the same dependencies reported 94 errors and 100 warnings. Comparing paths, lines and diagnostics found no added errors. The old ChatOverlay effect error disappeared. Targeted ESLint across all seven changed native files exited 0 with no output. |
| Native `expo export --platform ios --platform android` | Both offline production JS/Hermes exports succeeded. No native binaries were built. |

An early isolated backend run hit EISDIR because a test scanned a temporary dependency symlink as a source file. Removing that link from the temporary harness and resyncing the sources fixed the run without changing the assertion. Three implementation problems emerged during verification. Optimistic messages could inherit an earlier read timestamp under client clock skew. Receipts now require a persisted message and the regression test uses a deliberately advanced server clock. The provider-free response to a premium package follow-up could ask for the vehicle again. It now reuses the session vehicle in the existing package comparison. Finally, a rapid reopen followed by cancellation triggered a stale staff detail request and an expected access denial. The inbox now checks the refreshed queue before fetching details. The repeated browser flow finished without those 404s. An isolated restart without the local CORS_ORIGIN produced a 403 socket handshake. Setting the correct localhost origin restored real-time updates without relaxing application security.

### Coverage of the requested scenarios

Numbers refer to the 70 requested checks. A component or route check is evidence for that layer only.

| Scenarios | Evidence and outstanding work |
| --- | --- |
| 1–4 | Chrome opened a new conversation and exercised SPF pricing, a Toyota Vios and a premium follow-up. An HTTP integration test asserts the vehicle, SPF 99 and absence of a repeated vehicle-type question. |
| 5–9 | English, Taglish and Filipino inputs exercised locally. Language, context, unavailable-provider behavior and low-confidence handling have automated coverage. Live model quality and factual accuracy across a representative corpus remain unverified. |
| 10–17 | Chrome exercised offer, continue, confirmation, additional detail, cancellation and renewed escalation. Parallel handoffs returned one creation and one existing record. HTTP, SSE and socket guards plus an interrupted controlled stream were tested. No stale final answer after a handoff and cancellation. |
| 18–24, 27 | Three fixture representatives handled four threads concurrently, one taking two threads. One account was created after queue entry. A separate three-way race returned one success and two conflicts. A non-owner reply was denied. |
| 25–26, 28–29 | Two independent Sales browsers accepted and transferred the customer in sequence. Header identity and initials changed. The first reply retained its prior author after transfer and refresh. |
| 30 | Client reconnection and persisted ownership have coverage. Abrupt termination of the assigned staff device and administrator recovery still need a staging exercise. |
| 31–36 | Real local browser send, Sales reply, typing, read state, reload, minimize and resume. The route suite verified delivery without a read, followed by read. A delayed POST showed Sending before acknowledgement and Sent after HTTP 201. |
| 37–40 | Two authenticated customer browser contexts resumed the same thread. One went offline, exposed Retry, reconnected and received the next reply. Both contained the retried message once. Tests also verify client-ID reuse. This does not guarantee offline draft survival after process termination. |
| 41–48 | Native code compiled and exported for both platforms. Component tests exercise keyboard events and chat state. Routing tests verify the notification target. Actual iOS and Android launch, keyboard geometry, backgrounding, web-to-native continuation and incoming OS push taps remain unverified. No simctl or adb was available. |
| 49–53 | Browser resolution, five stars and comment, receipt of feedback, reopen and return to AI. Parallel feedback produced one success and one conflict. Native test exercises the new conversation action. |
| 54–58 | Cross-account and guest denials, linked-thread privacy, non-owner attempts and customer responses without notes or generated summaries were checked by the integration suite. |
| 59 | Web storage cleanup and native account-scoped session selection reviewed. Full logout, account switching and stale notification taps across physical devices remain open. |
| 60–66 | Automated regression coverage includes registration, OTP boundaries, package pricing, slots, booking, receipt and payment flows, tracking and verified Sales booking creation. No real payment, OTP delivery or end-to-end live quotation was attempted. |
| 67–70 | Automated damage-processing contracts, AR state and launch guards, POS browser flows and existing notification tests ran. Live detection, rendered AR, complete inventory operations and external push delivery remain unverified. |

## Configuration and release risks

No new secret or dependency is required. Use the existing backend configuration including MONGODB_URI, JWT_SECRET, encryption keys, allowed origins and staff authentication. Set GROQ_API_KEY in the backend secret store for live generation and use the existing GROQ_CHAT_MODEL and timeout settings as appropriate. Configure VITE_API_URL, the development VITE_BACKEND_URL proxy and EXPO_PUBLIC_API_URL for the intended environment. The reverse proxy must support Socket.IO upgrades and unbuffered SSE. Use the existing Expo project, push credentials, registered device token, notification preferences and OS permission. Never embed server secrets in web or mobile configuration.

The following limitations affect the rollout.

- Legacy clients missing guest proof may need an update. Never restore a linked account thread by guest key alone. Coordinate app versions and check actual upgraded sessions.
- The MongoDB lease is not a multi-document transaction. A worker crash between a transition and a timeline append can require reconciliation. Notifications are best effort without a transactional outbox. Review failed jobs and delivery before expanding traffic.
- Read state uses acknowledged message times and client viewport signals. A receipt cannot prove a person read the text. Review clock synchronization and long, busy threads.
- Exercise production-size queues, simultaneous reconnects, long transcripts and process failure. Use an appropriate shared Socket.IO adapter and routing configuration before scaling beyond a single process. Authorization remains server-side.
- Complete physical device and accessibility checks including larger type, Reduce Motion, VoiceOver, TalkBack, zoom, keyboard focus and interactive dismissal. Clear or explicitly triage repository-wide lint debt. Review provider data handling, draft safety, real push and authentication before release.

## Manual acceptance guide

Use a staging database, synthetic records, a customer account, two eligible Sales accounts A and B, and separate browser profiles. Use test notification destinations. Keep production integrations disconnected.

1. Sign in with each account and its normal OTP or staff second factor. Open the Concierge Inbox in A and B. Start a new customer conversation and check that no agent is shown as assigned.
2. Ask about SPF packages and pricing, send Toyota Vios 2024, then ask “How about yung premium package?” Verify that the response uses the remembered vehicle. Compare any prices to the staging catalog. Repeat with the provider unavailable.
3. Request a person in Filipino. Choose Continue with AI first. Verify the queue does not change. Request again, confirm once, add more information while waiting, reload, then cancel. Verify removal from both queues and resumption of AI.
4. Repeat in a guest window. Try a missing or invalid phone number, then use a designated Philippine test number. Verify another guest cannot open that conversation. Check that an authenticated customer was never prompted to repeat account details.
5. Confirm a new handoff. Have A and B click Accept together. Verify a single assignment and a conflict or disabled action for the loser. Use a fresh thread if necessary to make A the owner for the next steps.
6. As A, start review, type, pause, and send. Check the customer's nameplate, review state, typing expiry and reply. Scroll the customer away from the end before another reply. Verify delivery without immediate read. Return to the end and verify read.
7. A adds a private note, reviews the summary and edits a suggested draft. Verify the customer receives neither note nor summary and receives the draft only after A sends it. Test a provider outage and confirm manual reply is still possible.
8. Transfer from A to B. Confirm the customer header changes to B, previous replies still show A, A cannot reply, and B can read history and continue. Disconnect B and check ownership persists. Use an administrator to transfer if unavailable.
9. As B, set waiting for customer. Reply as the customer, then test authorized booking creation with an isolated slot. Verify no AI takeover or duplicate booking. Cut the customer network, send one message, reconnect and retry. Count exactly one persisted copy.
10. Open the same account on iOS and Android. Check history, keyboard, scrolling, small screens, text scaling, background/foreground and screen readers. Test a permitted push while backgrounded. Verify the correct thread after authentication. Repeat with notifications disabled.
11. B resolves. Submit stars and a comment, retry once and verify a single stored rating. Reopen and check context. Start a separate chat, sign out and switch customers. Confirm the other account cannot see the old thread or follow its deep link.

## Deployment and rollback procedure

1. Review this branch and the outstanding release checks. Snapshot staging and production data using the existing backup procedure before an approved rollout. Record the currently deployed API, web and native versions.
2. In staging, validate keys, allowed origins including exact scheme and port, provider budget and privacy, push delivery, authentication and WebSocket/SSE transport. Exercise the guide and test both old and updated clients before deciding the minimum supported mobile version.
3. After release approval, coordinate the compatible API and clients. Drain old writers before enabling new transitions. Roll out the API, production web build and signed Expo releases in a controlled window. Monitor claim conflicts, chat authorization denials, failed sends, processing latency, reconnects, notification duplicates and fallback rates.
4. If issues arise, pause rollout, preserve transcripts and drain in-flight writes. Revert the affected web and mobile distribution to compatible artifacts. Keep a compatible API for installed clients. Use a corrective release if reverting the server would restore anonymous access or break new-client requests. Reconcile ownership and timeline discrepancies using authorized audit tools. Do not delete additive fields, reset the database or restore a stale snapshot over new customer activity.

## File manifest against the base commit

### Modified files (33)

- `backend/controllers/chatSales.controller.js`
- `backend/controllers/chatbot.controller.js`
- `backend/controllers/notification.controller.js`
- `backend/models/chatConversation.model.js`
- `backend/models/chatMessage.model.js`
- `backend/routes/chatbot.routes.js`
- `backend/services/chatConversation.service.js`
- `backend/services/chatSalesHandoff.service.js`
- `backend/tests/chatSalesRoutes.test.js`
- `backend/utils/chatSalesHandoff.utils.js`
- `backend/utils/socket.utils.js`
- `frontend/src/AuthenticatedApp.tsx`
- `frontend/src/components/ChatWidget.tsx`
- `frontend/src/components/chat/ChatConversationScreen.tsx`
- `frontend/src/components/chat/ChatHomeScreen.tsx`
- `frontend/src/components/chat/ChatMessagesScreen.tsx`
- `frontend/src/components/chat/chat-utils.ts`
- `frontend/src/components/customer/FloatingChat.tsx`
- `frontend/src/components/sales/SalesTopbar.tsx`
- `frontend/src/components/sales/concierge/AiHandoffSummary.tsx`
- `frontend/src/components/sales/concierge/ConversationList.tsx`
- `frontend/src/components/sales/concierge/ConversationPanel.tsx`
- `frontend/src/components/sales/concierge/CustomerContextPanel.tsx`
- `frontend/src/components/sales/concierge/SalesConciergeInbox.tsx`
- `frontend/src/components/sales/concierge/conciergeApi.ts`
- `frontend/src/components/sales/concierge/conciergeTypes.ts`
- `frontend/src/contexts/AuthContext.tsx`
- `frontend/src/lib/chat-service.ts`
- `frontend/src/pages/SalesDashboard.tsx`
- `mobile/src/app/(screens)/ai-chat.tsx`
- `mobile/src/components/ChatOverlay.tsx`
- `mobile/src/services/api/chatbotService.ts`
- `mobile/src/utils/notificationNavigation.ts`

### New files (18)

- `backend/services/chatLifecycle.service.js`
- `docs/concierge/follow-up.png`
- `docs/concierge/inbox.png`
- `docs/concierge/offer.png`
- `docs/concierge/reply.png`
- `docs/concierge/resolved.png`
- `docs/concierge/review.png`
- `docs/concierge/small.png`
- `docs/concierge/transfer.png`
- `docs/concierge/waiting.png`
- `docs/concierge/welcome.png`
- `docs/intelligent-ai-human-concierge.md`
- `frontend/src/components/chat/concierge.css`
- `frontend/src/components/sales/concierge/ConciergeTools.tsx`
- `frontend/src/hooks/useConciergeSync.ts`
- `mobile/src/utils/chat-presentation.ts`
- `mobile/tests/chatOverlay.test.jsx`
- `mobile/tests/chatPresentation.test.mjs`
