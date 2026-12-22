# Application A QA Report

## 1. Application architecture

- Frontend: React 18, Vite 6, React Router.
- Backend: Node.js 20+, Express 4, ES modules.
- Database: SQLite with Prisma 6.2.
- Integrations: WhatsApp Cloud API and SkipCash Sandbox.
- Local WhatsApp state: disconnected until Meta credentials are configured; automated tests mock Graph API calls. SkipCash remains configured separately.

## 2. Requirement traceability and test results

| Area | Implementation | Automated result |
|---|---|---|
| Metadata audit | POST /api/audits, Cheerio extraction | PASS |
| Audit history/detail | GET /api/audits and /api/audits/:id | PASS runtime probe |
| Lead/consent | POST /api/leads, consent timestamp | PASS |
| Lead detail | GET /api/leads/:id | PASS |
| Meta WhatsApp send and templates | POST /api/whatsapp/send | PASS mocked API and consent tests |
| Meta signed inbound/status webhooks | GET/POST /api/whatsapp/webhook | PASS signature, opt-out, status and idempotency tests |
| WhatsApp history | GET /api/whatsapp/messages | PASS; protected by admin token |
| Extended Audit orders | POST/GET /api/orders | PASS |
| Fixed price | Server-side EXTENDED_AUDIT_PRICE | PASS |
| SkipCash simulation | Initiate and state transition endpoints | PASS |
| SkipCash live adapter | Signed create/retrieve and webhook code | BLOCKED without credentials |
| Activity | GET /api/activity | PASS runtime probe |
| Marketing drafts | Editable LinkedIn and WhatsApp drafts | PASS source review |
| CI | Backend tests and frontend build workflow | PASS configuration; remote execution not available |

## 3. Bugs identified and fixed

- **Local CORS mismatch:** agent-browser testing from http://127.0.0.1:5173 was blocked because the backend accepted only http://localhost:5173. The backend now allows both local frontend origins.

- **Seed safety:** the seed deleted all application records before reseeding. It now performs idempotent find/create/update operations and preserves unrelated records.
- **Seed failure:** the revised seed initially contained a syntax defect and was not repeat-safe. It was corrected and executed twice successfully.
- **Seed transaction timeout:** the seed no longer uses an interactive transaction with avoidable 5-second timeout risk.
- **Live WhatsApp recipient:** invalid configured recipients could reach the provider path. Live mode now rejects invalid recipient values before an HTTP call.
- **Lead detail API:** a lead detail route was absent. GET /api/leads/:id was added and masks the displayed phone number.
- **Activity status:** payment activity reported PENDING and SIMULATED even for later statuses or LIVE mode. Activity now uses the persisted payment status and execution mode.
- **Hard-coded frontend price:** AuditDetail displayed QAR 10.00 regardless of environment configuration. It now reads the backend health configuration.
- **Local secret exposure:** a previously pasted WhatsApp access token remained in backend/.env. It was removed, and mock mode was restored.
- **Legacy WhatsApp provider:** Twilio service/dependency and setup instructions were replaced with Meta Cloud API configuration, signed webhooks, approved-template checks, consent-aware sending, and status history.
- **Early provider status race:** a Meta status webhook may arrive before the send response is persisted. Early events are now retained and reconciled after the provider message ID is stored.
- **Consent display and management:** the Leads page now exposes Meta connection readiness, approved templates, manual consented sending, inbound messages, and delivery status without displaying provider credentials.

## 4. Automated test results

- 6 test files passed.
- 46 tests passed.
- Frontend Vite production build passed.
- Prisma schema validation passed.
- 10 Prisma migrations applied; database reports up to date.
- Generated Prisma client queried the new WhatsApp tables successfully.

## 5. Runtime API probes

Passed against http://localhost:5001:

- GET /api/health
- GET /api/audits
- GET /api/leads
- GET /api/orders
- GET /api/activity

## 6. Security test results

- PASS: private and loopback IP rejection.
- PASS: localhost, .local and unsupported protocols rejected.
- PASS: private redirect destination rejected.
- PASS: metadata fields show null/Missing without invented values.
- PASS: WhatsApp sending blocked by backend consent enforcement; outbound messaging is blocked for leads without active explicit consent.
- PASS: Meta webhook signatures are checked against the exact raw body; duplicate inbound and status events are idempotent.
- PASS: inbound STOP/UNSUBSCRIBE events persist opt-out timestamps and block later sends.
- PASS: statuses can arrive before provider-ID persistence and are reconciled without losing the event.
- PASS: fixed backend price ignores client-supplied order price/currency.
- PASS: webhook signatures and duplicate state transitions are tested.
- PASS: secret scan found no provider credential in source or frontend; `.env` is ignored.
- BLOCKED: genuine SSRF testing against a controlled external fixture was not needed for source-safe local cases, but no external public audit fixture was supplied.

## 7. External integration status

- WhatsApp: unit/workflow behavior is tested with mocked Meta responses. Live Cloud API connectivity, actual send/receive, and delivery confirmation are BLOCKED without valid Meta credentials, a permitted recipient, and a public HTTPS webhook.
- SkipCash: mock payment state transitions and signature/webhook fixtures are testable. Genuine Sandbox transactions are BLOCKED without organizer merchant credentials.
- No real payment or real WhatsApp message was made.

## 8. Remaining known limitations

- Live provider delivery cannot be verified.
- Live Meta API and webhook behavior have not been verified; local tests do not establish live delivery.
- Database persistence tests use the existing Vitest fakes plus a real SQLite runtime seed; not an isolated test database in every suite.
- Remote GitHub Actions execution was not observed; CI configuration is present and local commands pass.
- Desktop/mobile browser automation was not run; responsive layout uses existing CSS and should be reviewed manually.

## 9. Final readiness

**NOT PRODUCTION READY**

Local implementation checks pass, but genuine Meta API connectivity, message delivery, inbound webhook reception, and status confirmation are unverified. Do not treat provider acceptance or mocked responses as delivery. See [WHATSAPP_META_QA_REPORT.md](./WHATSAPP_META_QA_REPORT.md) for the detailed test matrix and blockers.
