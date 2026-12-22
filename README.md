# Website Audit & Lead Follow-up
Basic HTML metadata inspection only. Not a full SEO audit.
Built: health, secure audit, history, detail, leads with consent. See docs/SDLC_PLAN.md for the rest.

The React dashboard includes an overview, website audit form, searchable audit history, lead and email management, Extended Audit orders/payments, editable marketing drafts, and an activity log. Navigation is responsive and uses Lucide icons. Dashboard summaries are calculated from backend API records.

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
- POST /api/leads {"auditId":1,"name":"Test","email":"test@example.com","emailOptIn":true}
- GET /api/leads
- GET /api/health

Creating a lead with `emailOptIn: true` requires administrator authorization; ordinary lead creation does not. The development server's email-admin access is restricted to loopback.

## Security and limits
HTTP/S only; every resolved IP must be public; the connection is pinned to the checked IP; max 5 redirects; 9s per request; 2 MB; HTML only. Email send actions are rate limited. The development server grants email-admin access only over loopback; other starts require backend `EMAIL_ADMIN_TOKEN`. Keep the token backend-only; do not expose administrative APIs publicly.
Other audit limits: no compressed responses, non-UTF-8 pages may decode wrongly, DNS lookup time is outside the timeout.

## SMTP email

See [EMAIL_SETUP.md](./EMAIL_SETUP.md) for SMTP credentials, Gmail app-password guidance, administrator access, consent and unsubscribe handling, endpoints, and local testing. SMTP credentials and application tokens belong only in `backend/.env`; never place them in Vite variables or frontend code.

Email messages are persisted with `PENDING`, `SENT`, and `FAILED` status. `SENT` means the SMTP server accepted submission; it does not prove delivery or reading. Lead templates are allowlisted, HTML-escaped, require explicit current email consent, and include a signed unsubscribe link. WhatsApp consent is retained only as historical data and is never copied into email consent.

- `GET /api/email/settings` — show sanitized SMTP readiness.
- `POST /api/email/test-connection` — check SMTP connectivity without sending an email.
- `POST /api/email/send` — send a manual message.
- `POST /api/email/lead/:leadId/send` — send an allowlisted template to a consented lead.
- `GET /api/email/leads` and `POST /api/email/lead/:leadId/contact` — manage email details and consent for existing leads.
- `GET /api/email/messages` and `/api/email/messages/:id` — view persisted SMTP submissions.
- `GET /api/email/unsubscribe` — process a signed opt-out link.

Automated tests mock Nodemailer; they never send actual email. See the setup guide for a deliberately explicit test-send command.

## Frontend
    cd frontend
    npm install
    npm run dev

Then open http://localhost:5173. Run `npx prisma migrate deploy` in backend first.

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
SkipCash is not tested against the real sandbox; live SMTP delivery has not been tested; no deployment configuration or demo video is included.

## Application A acceptance checklist
- [x] Public HTTP(S) page metadata audit with server-side fetching
- [x] Private, local and loopback destinations blocked
- [x] Redirect DNS addresses rechecked
- [x] Durable SQLite audit, lead, email-message and order records
- [x] Separate email consent, consent timestamp and opt-out state
- [x] Backend SMTP sending, allowlisted templates, signed unsubscribe links
- [x] Historic WhatsApp messages and consent retained in legacy tables
- [x] Fixed server-controlled Extended Audit price
- [x] Clearly labeled simulated SkipCash adapter
- [x] Real SkipCash Sandbox service module retained for supplied credentials
- [x] Webhook signature verification and idempotent state transitions
- [x] LinkedIn and email drafts with audience, CTA and metric
- [x] Activity/history view
- [x] Pull-request CI for backend tests and frontend build
- [ ] Live SMTP send to a controlled test recipient
- [ ] Real SkipCash Sandbox checkout (organizer credentials required)

## Mock versus live behavior
SMTP remains disconnected until the backend environment contains valid credentials. Automated email tests mock SMTP submission. `SKIPCASH_MODE=SIMULATED` avoids external payment requests. Live modes require credentials in backend environment variables only. SMTP acceptance is never presented as confirmed delivery, and a simulated payment is never presented as a real SkipCash payment.

## Deployment (not done)
Netlify: base frontend, publish dist, set VITE_API_URL, add an SPA redirect. Render: persistent disk, DATABASE_URL on that disk, run prisma migrate deploy at start, set FRONTEND_URL. There is no user login, so do not expose this publicly as it is.
