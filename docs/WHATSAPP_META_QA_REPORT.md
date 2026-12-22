# Meta WhatsApp Cloud API QA report

## Result

The Meta Cloud API implementation and local verification are complete. **Live integration acceptance remains incomplete and this integration is not certified production-ready.** Read-only requests using backend `.env` successfully queried the configured phone-number object and WABA template list. This establishes that the current token can access those Graph API endpoints, but not that sending or webhooks work. The template-list request returned zero approved templates. No real WhatsApp message or Meta-originated webhook was attempted. Automated provider tests use mocks only; their results are not evidence of live delivery.

The access token and App Secret were pasted into the chat. Treat both as compromised: revoke/rotate them in Meta, update only the backend secret store, and do not reuse the exposed values.

## Test matrix

| Test case | Expected result | Actual result | Status | Error details / required action |
|---|---|---|---|---|
| Meta environment validation | Configuration is reported without exposing secret values | Backend health reports `META`; this confirms configured/shape-valid values only | PASS | None for shape validation; live validity is unverified |
| Read-only Graph API connectivity | Server authenticates and queries phone-number metadata | Both phone-number metadata and WABA template-list requests succeeded | PASS | Credentials were exposed in chat; rotate them. The protected admin route itself was not tested |
| Valid text send | Graph API receives the correct Cloud API payload and the returned message ID is stored as `QUEUED` | Mocked Graph request and response passed | PASS | Mocked provider response only; not live delivery |
| Approved template send | Only a Meta-approved name/language is sent with provided parameters | Mocked template send passed; live template query returned zero approved templates | BLOCKED | Create/approve a template before live business-initiated sends |
| Invalid access token | Provider authentication failure is surfaced without logging/exposing the token | Mocked Meta auth error handled and token redaction verified; current token successfully queried read-only Graph endpoints | PASS | Rotate exposed credentials; invalid-token response remains mocked only |
| Invalid phone/message/template | Invalid input is rejected before an external send | Invalid phone, empty message, and invalid template cases passed | PASS | None |
| Meta throttling | Rate-limit response is mapped to HTTP 429 and stored as a failed attempt | Mocked Meta rate-limit response mapped to 429 | PASS | Live quota/rate policy not exercised |
| Network timeout | Timeout is recorded as a failure, not success | Mocked abort/timeout handled as `TIMEOUT` | PASS | Live network outage not induced |
| Webhook GET verification | Correct subscription token returns the challenge; incorrect token is rejected | Valid challenge returned; invalid token rejected | PASS | None |
| Webhook signature | Only HMAC-SHA256 signatures over the exact raw body are accepted | Valid raw-body signature accepted by utility; invalid/unsigned request rejected | PASS | Real Meta signature not observed |
| Incoming message | Signed message is stored with inbound direction, sender, content, and timestamp | Mocked signed inbound message persisted | PASS | Live inbound event is unverified |
| STOP / unsubscribe | Opt-out timestamp/source are saved and future sends are blocked | Mocked `STOP` event updated consent; duplicate event was ignored | PASS | No real customer message sent |
| Message statuses | Signed `SENT`, `DELIVERED`, `READ`, and `FAILED` updates are persisted and state does not downgrade | Mocked status events and history passed | PASS | Live delivery/read/failure notifications are unverified |
| Early status callback race | Status arriving before the send response is persisted is reconciled after the provider ID is stored | Mocked early `DELIVERED` event was reconciled; later `SENT` did not downgrade state | PASS | None |
| Duplicate callback | Repeated signed event creates no duplicate message/status history | Inbound and status idempotency tests passed | PASS | None |
| Consent and 24-hour window | No active consent blocks sends; free-form text is limited to the open customer-service window | Mocked backend consent/window tests passed | PASS | None |
| SQLite migration | New WhatsApp opt-out, status-history, webhook-event, and integration tables are available | Migration applied; Prisma validation and migration status passed | PASS | None |
| Persistence across restart | Message survives disconnecting and recreating the Prisma client | Temporary SQLite database test passed; temporary database was removed | PASS | No test data retained |
| Frontend management UI | Connection state, consented recipient, phone, message/template, history, inbound messages, and statuses are available | Leads & WhatsApp page loaded in integrated browser; production Vite build passed | PASS | Live connection state remains disconnected until configuration |
| Actual outbound WhatsApp delivery | Real message is sent and confirmed by a signed Meta status webhook | Not attempted; no recipient/message authorization or approved template was supplied | BLOCKED | Rotate credentials, configure approved template and permitted test recipient, then explicitly authorize a test send |
| Actual inbound Meta webhook | Meta delivers a real inbound message and it persists | Not attempted | BLOCKED | Requires subscribed WABA and reachable HTTPS callback |
| Actual delivery/read/failure webhook | Meta confirms delivered/read/failed status | Not attempted | BLOCKED | Requires a real provider message and reachable callback |
| Production readiness | Live auth, send, webhook, idempotency, and policy behavior are verified | Live API and webhook scenarios remain unverified | BLOCKED | Do not deploy as production-ready until all live checks pass |

## Bugs discovered and fixed

- Removed the Twilio service and dependency; backend wiring, environment example, README, and SDLC documentation now describe Meta Cloud API.
- Added raw-body `X-Hub-Signature-256` verification and GET subscription verification.
- Added webhook event deduplication and status-history records.
- Added reconciliation for status webhooks arriving before the send response has stored Meta's message ID.
- Made status transitions monotonic so a late `SENT` callback cannot downgrade `DELIVERED` or `READ`.
- Persisted a queued message before calling Meta and grouped message/status-history writes in database transactions.
- Added opt-out timestamps and source; inbound `STOP` and `UNSUBSCRIBE` block later sends.
- Enforced active explicit consent and the 24-hour customer-service window in the backend.
- Added frontend connection status, approved templates, manual consented sending, message history, and inbound-message views.

## Files changed

- `backend/src/services/metaWhatsAppService.js`
- `backend/src/whatsapp.js`
- `backend/src/app.js`
- `backend/prisma/schema.prisma`
- `backend/prisma/migrations/20261222150000_meta_whatsapp_cloud_api/migration.sql`
- `backend/.env.example`
- `backend/package.json` and `backend/package-lock.json`
- `backend/tests/metaWhatsApp.test.js`
- `backend/tests/whatsappWorkflow.test.js`
- `backend/tests/api.test.js`
- `backend/src/services/whatsappService.js` (removed)
- `backend/tests/whatsapp.test.js` (removed)
- `frontend/src/pages/Leads.jsx`
- `frontend/src/styles/components.css`
- `README.md`
- `WHATSAPP_META_SETUP.md`
- `docs/SDLC_PLAN.md`
- `docs/QA_REPORT.md`

## Commands and checks

- `Set-Location backend; npm test` — PASS, 6 test files / 46 tests.
- `Set-Location frontend; npm run build` — PASS, Vite production build.
- `Set-Location backend; npx prisma validate` — PASS.
- `Set-Location backend; npx prisma migrate deploy` — PASS; 10 migrations applied.
- `Set-Location backend; npx prisma migrate status` — PASS; database up to date.
- `npx prisma generate` — PASS after briefly restarting the backend process that held the native engine.
- Temporary SQLite migration and Prisma reconnect check — PASS; the temporary database was removed.
- Backend `GET /api/health` — PASS (`status: up`, WhatsApp `META`; configuration status only).
- Read-only Graph API connectivity and template-list requests — PASS; phone-number metadata query succeeded; zero approved templates returned. Secrets were not printed.
- Protected `GET /api/whatsapp/health` — NOT RUN; no backend admin token was available to authorize it.
- Frontend `/leads` — HTTP 200; page opened and inspected in the integrated browser.
- Live Meta message/webhook tests — NOT RUN; no message was sent and no signed Meta webhook was received.
- No real WhatsApp message was sent; no delivery was claimed.

`npm uninstall twilio` reported 14 dependency advisories (5 moderate, 7 high, 2 critical). They were not investigated or remediated as part of this provider replacement; review them before production deployment.

## Remaining configuration

1. Revoke/rotate the exposed access token and App Secret; update them only in the backend secret store.
2. Configure `WHATSAPP_ADMIN_TOKEN`, then run `GET /api/whatsapp/health` with the rotated credentials.
3. Create and obtain approval for a WhatsApp template; the live template query currently found none.
4. Configure the Meta app callback URL at `https://YOUR_PUBLIC_BACKEND_HOST/api/whatsapp/webhook`, verify the token, and subscribe the correct WABA to `messages`.
5. Perform authorized live send, inbound message, status, failure, and duplicate-webhook checks using an approved test recipient.
6. Re-run the production dependency security review and resolve relevant advisories.

Read-only Meta API access was verified with the current credentials, but they must be rotated because they were exposed. A real WhatsApp message and signed Meta webhook have **not** been verified.
