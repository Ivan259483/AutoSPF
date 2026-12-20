# AutoSPF+ customer concierge · Engineering and verification report

20 December 2026 · `feature/intelligent-ai-human-concierge` · starting commit `a9f7787`

**Release recommendation — hold production rollout for native device QA.** The white customer experience is implemented on the web and in Expo. Local browser tests exercised the application, API and database together. Both mobile platform exports completed. A native keyboard-open capture remains outstanding. The test accounts and photographs used for verification were isolated from production.

## Audit and implementation decisions

The checkout was clean at the start. I reviewed the six reference screens for their treatment of processing, replies, human selection, waiting, review and the composer. The new design uses a headlight motif, a vehicle line drawing on web, off-white secondary surfaces, peach customer messages and restrained burnt-orange controls. No reference branding, employee identities or example wait times were imported.

| Area at the starting commit | Change and reason |
| --- | --- |
| The public launcher deferred the React bundle. Customer chat and native chat had different visual systems. | Kept the launcher, added boundaries around the lazy widget and Expo route, and scoped the white styling to chat. The existing Sales dashboard retains its own visual system. |
| The durable session, chat messages, cursor history, guest key, provider fallback and socket subscriptions were already available. | Kept those services. Added stop handling to the existing transports and connected chat to customer-scoped reads. Earlier messages remain intact. Only new welcome messages use the shorter copy. |
| The lifecycle already supported exclusive ownership, transfers, review events, delivery/read markers, private assistance, feedback and reopening. | Kept the server as the source of truth. Refined the choice, waiting, review and resolution UI. Added private photo delivery to the current assignee. No second inbox or parallel conversation was created. |
| A pricing fallback reused knowledge text meant for the model. A vehicle supplied in response to an estimate question could get only an acknowledgement. | Render catalog fields directly and carry a pending pricing question into a vehicle reply. Added assertions for actual currency, model continuity and exclusion of prompt text. |
| The customer composer lacked the required private photo workflow. | Reused installed picker, image conversion, multipart and image processing dependencies. Preview, remove, progress, error and retry use a stable client ID. Photos are shared for review. The damage assessment flow is a separate, explicit action. |

## Customer experience

**Web.** The default desktop panel is 424 px wide where space allows. It expands for longer threads and has a full-screen mode. Phones use the visual viewport and safe-area spacing. History includes search over loaded pages, active/resolved filters, previews, names, unread state and relative time. The composer supports Enter, Shift+Enter and IME composition. The customer can copy text, vote on persisted AI replies and use browser dictation or read-aloud where supported. Speech permission is requested only on interaction. Replies render as text with limited emphasis and HTTPS links. There is no raw HTML rendering.

**Expo.** The existing opaque route renders React Native components with a dark status bar foreground on white. It retains measured footer spacing, keyboard-controller views, near-bottom scrolling, grouped timestamps, the 500-character draft limit, Philippine mobile-number validation, scan context, chat restoration and Sales synchronization. The header keeps chat history and reload. At narrow widths or larger text, new conversation remains in history. The composer supports camera and gallery selection, caption, progress, removal and retry. A saved photo opens on demand to avoid decoding all historical images together. Native voice entry relies on system keyboard dictation where available. There is no dedicated native speech engine or in-app read-aloud button.

**AI and data.** The server uses the existing language and vehicle context, Groq integration and deterministic fallback. Direct questions can use the existing published pricing matrix and its site defaults, authorized garage, booking and reservation records, customer-visible service stages, personal notification titles, prior scan summaries, shop hours and the slot availability service. Availability is a snapshot. The time query understands a date, today or tomorrow, including Filipino equivalents. A signed-in customer with one vehicle can receive a personalized suggestion. The server selects the customer from authentication. These lookups do not approve payments, change bookings, grant discounts or diagnose a photograph. Automated matching covers supported phrases and known vehicle classifications. A general natural-language guarantee would require more evaluation.

**Handoff.** A request for a human presents two choices. Continuing with AI dismisses the offer. Confirming Sales uses the current conversation and existing contact requirements. The existing lifecycle records the transition, requests an internal summary and notifies eligible staff. The active controls disappear after selection. Customers can send additional details, share photos or return to AI while eligible. A confirmed empty staff socket room supports the offline message. Connection alone is never treated as proof that somebody is ready to respond. Assignment and transfer use public account identity, with initials as a fallback. The review panel requires an actual review event. Previous messages keep their sender. Staff drafts still require explicit sending. Feedback and reopening reuse the existing lifecycle.

## API, storage and privacy

Paths are relative to `/api/chat`. Existing message, session, conversation and Sales endpoints remain in service.

| Endpoint | Access and behavior |
| --- | --- |
| `GET /welcome-actions` | A customer account receives a single vehicle label when unambiguous and an active-visit flag. |
| `POST /message/stop` | Checks the authenticated owner or matching guest proof and a client message ID. Records a bounded cancellation marker under the existing conversation write lease. Aborts local provider work when available. Guards check the lifecycle and cancellation during streaming and before the assistant write. |
| `POST /conversations/:id/photos` | Accepts one multipart photo, caption and client message ID with the required account or guest proof. Limits each photo to 5 MiB and 32 megapixels. Rejects invalid content and mismatched formats. Decodes JPEG, PNG or WebP, rotates, downsizes to fit 1440 px and re-encodes JPEG without EXIF. |
| `POST /conversations/:id/photos/:messageId` | Rechecks owner or guest proof. Returns only the matching image from that thread. |
| `POST /sales/conversations/:id/photos/:messageId` | Requires a permitted authenticated staff account and the current assignment. A transfer removes the previous owner's access to future reads. |

The optional `ChatConversation.stoppedReplies` array retains the latest 32 stop IDs. `ChatMessage.photoBytes` and `photoDigest` are excluded from ordinary database selections. The existing client ID and digest distinguish a repeat upload from a conflicting request. Ordinary history includes the message type and caption. These are additive schema changes with no bulk migration or deletion. Existing chat retention also applies to the stored images. Budget database and backup capacity accordingly. The bearer token, guest capability and API keys are absent from the evidence.

## Validation

The runs used Node 26.13.0. The backend ran in an isolated source copy without production environment files, with test secrets and disposable MongoDB 7.0.14. The browser used local Vite on port 5199, Express and Socket.IO on port 3199, headless Chrome and test identities. The Sales harness mounted the real inbox with fixture authentication. No request went to real Sales staff.

| Check | Result |
| --- | --- |
| Backend `node --test --test-concurrency=4 --test-timeout=180000 tests/*.test.js` | 693 passed, 0 failed, 0 skipped in the final run. The provider tests use controlled responses. |
| Web `npm run type-check` and production `npm run build` | Passed. Vite reported existing large chunks and module import warnings. |
| Web `node --experimental-strip-types --test tests/*.test.ts tests/*.test.mjs` | 183 passed, 18 existing opt-in browser cases skipped, 0 failed. No assertions or test selection rules were relaxed. The chat browser walkthroughs below ran separately. |
| Web `npm run lint` | 0 errors, 1,036 warnings, matching the earlier count. |
| Mobile `npm run test:chat-screen-state` | 6 passed. These cases are also included in the broader Node run. |
| Mobile `node --experimental-strip-types --test --test-concurrency=2 tests/*.test.ts tests/*.test.mjs` | 201 passed. |
| Mobile `npm run test:navigation -- --watchman=false` | 65 passed in 7 suites, including new stop and upload retry tests. |
| Mobile `npm run typecheck` and Expo offline export for iOS and Android | Passed. Exports validate JavaScript bundles and assets. Native binaries were not built. |
| Mobile `npm run lint` | Failed with 93 errors and 98 warnings. The output matched the existing baseline. Direct ESLint on the four changed mobile source files passed. |

### Scenario coverage

| Requested scenarios | Evidence and limits |
| --- | --- |
| 1–4 · Opening, detailing, Taglish, garage | Chrome opened the public launcher and returned Fortuner package pricing, scratch advice and a Vios follow-up. The authenticated empty garage and a date follow-up were exercised. Mongo fixtures verified the populated garage, quality check and reservation status against a second customer's records. |
| 5–9 · Human request, continue AI, photo, repeated request, offline staff | Browser tests exercised both choices, guest capture, a second request, the empty-room notice, a vehicle photo and a failed upload followed by retry and reload. Automated tests covered ten English, Filipino and misspelled requests, invalid photo data, upload deduplication and restricted reads. |
| 10–14 · Assignment, contention, transfer and refresh | Synthetic Ivan and Harry accounts accepted separate requests. The browser observed review, typing, replies, transfer and refresh. Mongo tests covered competing claims, simultaneous first replies, sender history and transfer authorization. |
| 15–18 · Cross-device, disconnection and provider failure | Two independent browser contexts with one customer restored the same thread. Customer offline retry reached both once. The Sales browser was cycled offline and online before a successful reply. Provider interruption and stale-completion rejection were controlled tests. Physical web-to-Expo switching, a forced server disconnect and a live provider outage remain unverified. |
| 19–22 · Feedback, reopening and access | Submitted a five-star rating and comment, reopened, then returned to AI. Route tests covered ownership, guest proof, private notes, duplicate feedback, unassigned writes and former-owner photo access. |
| 23–25 · Keyboard, multiline and switching identities | Native component tests exercised keyboard callbacks. Chrome checked a focused composer at 390 × 460 and sent a multiline message. A fixture swapped authenticated and guest credentials in the same browser, reloaded, and restored the original history on sign-in. Two real customers logging in successively on one phone remain unverified. |
| 26–28 · Closing, minimized reply and retry | Chrome retained a draft through minimization, reopened a closed thread from history, showed a Sales reply after restoration and retried an offline message without duplication. Stop was exercised with a controlled network hold and separately with a running server request. |
| 29–30 · Vite and surrounding application | Restarted Vite. Home, About, Contact and Services rendered. No uncaught page errors, 504 responses or failed React Router imports in the final pass. An early chat-only fixture lacked the slot schedule and service catalog endpoints. Mounting those actual routes resolved the fixture 404s. This was a smoke test of those pages. |

At widths **320, 375, 390, 430, 768, 1024, 1280, 1440 and 1920** the panel and transcript reported zero horizontal overflow and the panel stayed within the viewport. Visual inspection caught the site navigation covering the expanded chat and a stale jump control after resizing. The corrected stacking order, viewport tracking, reserved photo area and near-bottom handling were checked again. Live voice, VoiceOver, TalkBack, large system text, native photo permissions, notification delivery, device restart and long-running multi-server recovery remain release checks.

## Visual evidence

These are rendered screenshots. The browser fixture briefly held a request to capture the processing state. The application contains no delay for that screenshot. Ivan, Harry, the contact details and the vehicle in the QA flow are test data. The image used for upload came from the project's public transformation gallery.

| Stage | Captures |
| --- | --- |
| Entry | [Public homepage](concierge-white/web.png) · [Phone welcome](concierge-white/welcome.png) · [Expanded desktop](concierge-white/expanded.png) |
| AI | [Processing](concierge-white/processing.png) · [Taglish recommendations](concierge-white/recommendations.png) · [Damage conversation](concierge-white/damage.png) · [320 px](concierge-white/w320.png) |
| Handoff | [Two choices](concierge-white/offer.png) · [Offline waiting card](concierge-white/waiting.png) · [Preview](concierge-white/preview.png) · [Additional details](concierge-white/details.png) |
| Sales | [Assignment](concierge-white/assignment.png) · [Review](concierge-white/review.png) · [Human conversation](concierge-white/reply.png) · [Ivan to Harry](concierge-white/transfer.png) · [Inbox](concierge-white/inbox.png) |
| History and resolution | [Account history](concierge-white/account-history.png) · [Rating and comment](concierge-white/feedback.png) · [Feedback receipt](concierge-white/resolved.png) |
| Composer | [Multiline draft](concierge-white/multiline.png) · [Reduced browser viewport with focused input](concierge-white/reduced-viewport.png) |
| Expo component previews | [Introduction](concierge-white/rnwelcome.png) · [Reply](concierge-white/rnreply.png) · [Small phone width](concierge-white/rnsmall.png) · [Guest capture](concierge-white/rnform.png) |

The last row used React Native Web to render the actual Expo chat components with test adapters for platform modules, motion, keyboard, insets and the local API. No iOS simulator or Android SDK was available. The reduced browser viewport is a layout check only. **No native keyboard-open screenshot is available.**

## Manual validation and rollout

1. On isolated staging, provision two customers with distinct garages, bookings, payments and assessments, plus two eligible Sales users. Use an empty staff session first. Check the unavailable message, submit an additional photo and verify the caption and visibility after restoration.
2. Open one customer's thread on web, iPhone and Android. Exercise a long draft, selection, dictation, keyboard dismissal, large text and reduced motion. Capture the keyboard-open state on each device. Check photo cancellation, permission denial, camera, gallery, low connectivity and a retry.
3. Race both representatives for the same conversation. Verify the loser cannot reply or fetch the image. Start review, transfer, send a reply while the customer is away, then confirm delivery, read state, feedback, reopening and return to AI. Confirm the credential switch and app restart never expose the prior account.
4. Validate current catalog overrides, scan visibility, notification titles, holiday closures and live tracking with approved staging records. Test a slow provider and cancellation across separate workers. Check browser speech availability and privacy settings and verify the native push path.
5. Review photo retention, backup size, rate limits and replica-wide Socket.IO presence before releasing the server ahead of the clients. Monitor rejected uploads, duplicate sends, stuck requests and queue latency. Preserve all conversation documents on rollback. Resolve or explicitly triage existing mobile lint debt before production approval.

## Changed source and test files

- [`backend/controllers/chatMedia.controller.js`](<../backend/controllers/chatMedia.controller.js>)
- [`backend/controllers/chatSales.controller.js`](<../backend/controllers/chatSales.controller.js>)
- [`backend/controllers/chatbot.controller.js`](<../backend/controllers/chatbot.controller.js>)
- [`backend/models/chatConversation.model.js`](<../backend/models/chatConversation.model.js>)
- [`backend/models/chatMessage.model.js`](<../backend/models/chatMessage.model.js>)
- [`backend/routes/chatbot.routes.js`](<../backend/routes/chatbot.routes.js>)
- [`backend/services/chatConversation.service.js`](<../backend/services/chatConversation.service.js>)
- [`backend/services/chatCustomerAnswers.service.js`](<../backend/services/chatCustomerAnswers.service.js>)
- [`backend/services/chatSalesHandoff.service.js`](<../backend/services/chatSalesHandoff.service.js>)
- [`backend/tests/chatSalesRoutes.test.js`](<../backend/tests/chatSalesRoutes.test.js>)
- [`backend/utils/chatSalesHandoff.utils.js`](<../backend/utils/chatSalesHandoff.utils.js>)
- [`frontend/src/App.tsx`](<../frontend/src/App.tsx>)
- [`frontend/src/AuthenticatedApp.tsx`](<../frontend/src/AuthenticatedApp.tsx>)
- [`frontend/src/components/ChatWidget.tsx`](<../frontend/src/components/ChatWidget.tsx>)
- [`frontend/src/components/chat/ChatAgentAvatar.tsx`](<../frontend/src/components/chat/ChatAgentAvatar.tsx>)
- [`frontend/src/components/chat/ChatConversationScreen.tsx`](<../frontend/src/components/chat/ChatConversationScreen.tsx>)
- [`frontend/src/components/chat/ChatHomeScreen.tsx`](<../frontend/src/components/chat/ChatHomeScreen.tsx>)
- [`frontend/src/components/chat/ChatMessagesScreen.tsx`](<../frontend/src/components/chat/ChatMessagesScreen.tsx>)
- [`frontend/src/components/chat/ChatPhoto.tsx`](<../frontend/src/components/chat/ChatPhoto.tsx>)
- [`frontend/src/components/chat/ChatSpeech.tsx`](<../frontend/src/components/chat/ChatSpeech.tsx>)
- [`frontend/src/components/chat/ConciergeIdentity.tsx`](<../frontend/src/components/chat/ConciergeIdentity.tsx>)
- [`frontend/src/components/chat/chat-utils.ts`](<../frontend/src/components/chat/chat-utils.ts>)
- [`frontend/src/components/chat/concierge.css`](<../frontend/src/components/chat/concierge.css>)
- [`frontend/src/components/sales/concierge/ConversationPanel.tsx`](<../frontend/src/components/sales/concierge/ConversationPanel.tsx>)
- [`frontend/src/components/sales/concierge/conciergeApi.ts`](<../frontend/src/components/sales/concierge/conciergeApi.ts>)
- [`frontend/src/components/sales/concierge/conciergeTypes.ts`](<../frontend/src/components/sales/concierge/conciergeTypes.ts>)
- [`frontend/src/lib/chat-service.ts`](<../frontend/src/lib/chat-service.ts>)
- [`mobile/src/app/(screens)/ai-chat.tsx`](<../mobile/src/app/(screens)/ai-chat.tsx>)
- [`mobile/src/components/ChatOverlay.tsx`](<../mobile/src/components/ChatOverlay.tsx>)
- [`mobile/src/components/ConciergeMedia.tsx`](<../mobile/src/components/ConciergeMedia.tsx>)
- [`mobile/src/services/api/chatbotService.ts`](<../mobile/src/services/api/chatbotService.ts>)
- [`mobile/tests/chatOverlay.test.jsx`](<../mobile/tests/chatOverlay.test.jsx>)
