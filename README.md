# Website Audit & Lead Follow-up
Basic HTML metadata inspection only. Not a full SEO audit.
Built: health, secure audit, history, detail, leads with consent. See docs/SDLC_PLAN.md for the rest.

The React dashboard includes an overview, website audit form, searchable audit history, lead and WhatsApp management, Extended Audit orders/payments, editable marketing drafts, and an activity log. Navigation is responsive and uses Lucide icons. Dashboard summaries are calculated from backend API records.

## Run (Node 20.19+, PowerShell)
    cd backend
    Copy-Item .env.example .env
    npm install
    npx prisma migrate deploy
    npm run seed
    npm run dev
    npm test

## API
- GET /api/health
- POST /api/audits {"url":"https://example.com"}
- GET /api/audits, GET /api/audits/:id
- POST /api/leads {"auditId":1,"name":"Test","phoneNumber":"+10000000000","whatsappOptIn":true}
- GET /api/leads

## Security and limits
HTTP/S only; every resolved IP must be public; the connection is pinned to the checked IP; max 5 redirects; 9s per request; 2 MB; HTML only. WhatsApp send actions are rate limited and require the backend `WHATSAPP_ADMIN_TOKEN`. This application does not provide general user login; do not expose its other administrative APIs publicly.
Other audit limits: no compressed responses, non-UTF-8 pages may decode wrongly, DNS lookup time is outside the timeout.

## Meta WhatsApp Cloud API

See [WHATSAPP_META_SETUP.md](./WHATSAPP_META_SETUP.md) for Meta app setup, credentials, webhook registration, templates, and testing. The current validation and live-test blockers are in [docs/WHATSAPP_META_QA_REPORT.md](./docs/WHATSAPP_META_QA_REPORT.md). Meta credentials belong only in `backend/.env`; never place them in Vite variables or frontend code.

The backend sends through Meta's Graph API. A successful send response is stored as `QUEUED`, not as delivered. Signed Meta webhook updates advance messages through `SENT`, `DELIVERED`, `READ`, or `FAILED`. Incoming messages and status events are verified with `X-Hub-Signature-256` over the raw body and deduplicated.

All management APIs require `Authorization: Bearer <WHATSAPP_ADMIN_TOKEN>`. The frontend keeps that administrative token in tab-scoped session storage and sends it only to WhatsApp APIs. Outbound messages require a saved lead with explicit, current WhatsApp consent. `STOP` and `UNSUBSCRIBE` inbound messages record opt-out and block later sends. Free-form text is limited to the 24-hour customer-service window; outside it, use an approved template.

- `GET /api/whatsapp/health` — check Graph API connectivity and configuration without exposing credentials.
- `GET /api/whatsapp/templates` — retrieve Meta-approved templates.
- `POST /api/whatsapp/send` — send `{ "leadId": 1, "message": "..." }` or `{ "leadId": 1, "templateName": "approved_template", "languageCode": "en_US", "parameters": ["..."] }`.
- `POST /api/whatsapp/lead/:leadId/notify` and `/follow-up` — consent-checked lead outreach.
- `GET /api/whatsapp/messages` and `/lead/:leadId/messages` — view stored history and status.
- `GET /api/whatsapp/webhook` — Meta subscription verification; `POST /api/whatsapp/webhook` — signed inbound messages and delivery/read/failure notifications.

Automated tests mock Graph API calls and never send real messages. Live delivery requires valid Meta credentials, a publicly reachable HTTPS webhook, a recipient that can receive messages, and an actual Meta status webhook.

## Milestone 2: WhatsApp and UI
    cd frontend
    npm install
    npm run dev

Then open http://localhost:5173. Run `npx prisma migrate deploy` in backend again first.

## SkipCash Sandbox Payment Integration
- `SKIPCASH_MODE=sandbox` enables the real SkipCash Sandbox integration.
- `SKIPCASH_MODE=SIMULATED` keeps an explicit local-only simulator for development.
- Use `SKIPCASH_SECRET_KEY` and `SKIPCASH_WEBHOOK_SECRET` for the credentials named in the implementation brief.
- Set `SKIPCASH_KEY_ID`, `SKIPCASH_KEY_SECRET`, `SKIPCASH_WEBHOOK_KEY`, and optionally `SKIPCASH_CLIENT_ID` for real Sandbox use.
- `EXTENDED_AUDIT_PRICE` is the backend-controlled price in minor units (1000 = 10.00).
- `EXTENDED_AUDIT_CURRENCY` and `FRONTEND_URL`/`BACKEND_URL` configure the service and return URLs.
- Authorization: Base64 HMAC-SHA256 of the sent fields in the order of SkipCash's Node.js sample.
- Source: Create Payment page and Node.js sample from SkipCash. Not yet tested against the sandbox.
- Webhook: POST /api/payments/skipcash/webhook. Set SKIPCASH_WEBHOOK_KEY and configure the public URL under Sandbox - Credentials.
- Status 2 is PAID; 3, 4, 5 are FAILED; others are ignored. Unknown payment IDs get HTTP 200 and no change.
- Only PENDING can change. A later PAID after FAILED is logged and ignored.
- The webhook has no currency field, so the order's currency is assumed. Source: SkipCash Webhooks page.

## Known gaps
SkipCash is not tested against the real sandbox; WhatsApp live delivery is not testable without organizer credentials; no deployment configuration or demo video is included.

## Application A acceptance checklist
- [x] Public HTTP(S) page metadata audit with server-side fetching
- [x] Private, local and loopback destinations blocked
- [x] Redirect DNS addresses rechecked
- [x] Durable SQLite audit, lead, message and order records
- [x] Lead consent before WhatsApp follow-up
- [x] Meta WhatsApp Cloud API service and signed webhook integration
- [x] Fixed server-controlled Extended Audit price
- [x] Clearly labeled simulated SkipCash adapter
- [x] Real SkipCash Sandbox service module retained for supplied credentials
- [x] Webhook signature verification and idempotent state transitions
- [x] LinkedIn and WhatsApp drafts with audience, CTA and metric
- [x] Activity/history view
- [x] Pull-request CI for backend tests and frontend build
- [ ] Live WhatsApp delivery (requires Meta credentials and a reachable webhook)
- [ ] Real SkipCash Sandbox checkout (organizer credentials required)

## Mock versus live behavior
The default local WhatsApp configuration is disconnected until Meta credentials are configured; automated tests mock provider calls. `SKIPCASH_MODE=SIMULATED` avoids external payment requests. Live modes require credentials in backend environment variables only. A WhatsApp API acceptance is never presented as an actual delivery, and a simulated payment is never presented as a real SkipCash payment.

## Deployment (not done)
Netlify: base frontend, publish dist, set VITE_API_URL, add an SPA redirect. Render: persistent disk, DATABASE_URL on that disk, run prisma migrate deploy at start, set FRONTEND_URL. There is no user login, so do not expose this publicly as it is.
