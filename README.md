# Website Audit & Lead Follow-up

Application A prototype for the full-stack practical test. It provides server-side website metadata audits, lead records, SMTP email follow-up, and SkipCash order/payment flows.

> **Submission status:** This repository covers Application A only. It does not contain the Rust Application B. The active outreach integration is email, not WhatsApp Cloud API; this does not meet the brief's required WhatsApp send and consent workflow. Do not present this version as fully compliant until that gap is resolved.

## What is implemented

- Server-side HTTP(S) metadata inspection with final URL, response status, page title, description, canonical URL, first H1, and Open Graph fields.
- Audit history/detail, durable SQLite records, seed data, and lead management.
- Explicit email consent (`emailConsent` and `emailConsentAt`), opt-out, SMTP message history, and allowlisted email templates.
- Fixed-price 10.00 QAR Extended Audit orders with simulated payment mode by default and a SkipCash sandbox integration path.
- Payment webhook signature verification and guarded payment-state transitions.
- Activity history and editable LinkedIn/email drafts.

## Known gaps and limits

- **WhatsApp:** There is no active WhatsApp Cloud API send or webhook integration, no current WhatsApp opt-in workflow, and no WhatsApp outreach draft. Legacy WhatsApp records are retained only as historical data. Email is not a substitute for this requirement.
- **SkipCash:** The local example configuration defaults to simulated mode. Historical QA reports document a sandbox checkout-page attempt, but no completed payment or provider-delivered webhook has been verified. See the QA reports for the differing historical snapshots.
- **Access control:** There is no general user login or authorization layer for audit, order, and payment APIs. Do not expose this prototype publicly.
- **Other limits:** The audit is a basic metadata inspection, not a full SEO analysis. The fetcher does not support compressed responses; non-UTF-8 pages may decode incorrectly; DNS resolution time is outside the request timeout.
- **Submission evidence:** App screenshots are included below. No demo video is included, and active time is not recorded here.

## Requirements

- Node.js 20.19 or newer and npm.
- PowerShell for the commands below.

## Run locally

Open two PowerShell terminals from the repository root.

### Backend

```powershell
Set-Location backend
if (-not (Test-Path .env)) { Copy-Item .env.example .env }
npm ci
npx prisma generate
npx prisma migrate deploy
npm run seed
npm test
npm run dev
```

The development server binds to loopback and enables local-only email administration. The example configuration uses simulated payments and empty SMTP credentials. To use SMTP or SkipCash sandbox features, configure the corresponding backend-only values in `backend/.env`; never commit that file or expose secrets through frontend variables.

### Frontend

In the second terminal:

```powershell
Set-Location frontend
npm ci
npm run dev
```

Open <http://localhost:5173>. Vite proxies `/api` requests to the local backend at `http://127.0.0.1:5000`.

### Seed data

`npm run seed` creates or updates:

- A completed `https://example.com` audit and a failed `.invalid` audit.
- Fictional leads with no email consent; explicitly record consent in Leads before sending a follow-up.
- One pending and one failed simulated 10.00 QAR payment.

The seeded addresses use the reserved `.test` domain. Do not use seed data as real customer data.

## Tests and CI

Latest local verification in this workspace:

- Backend: `npm test` — 42 tests passed across 6 test files.
- Frontend: `npm run build` — passed.

The GitHub Actions workflow runs backend dependency installation, Prisma generation/migrations and tests, plus frontend dependency installation and production build, on pull requests and pushes to `main`. A remote CI run was not verified as part of this documentation pass.

Automated provider tests use mocks. They do not send email or complete a SkipCash payment.

## Deploy the backend to Render

Create a Render Web Service using `backend` as the **Root Directory**:

- **Build Command:** `npm ci && npx prisma generate`
- **Start Command:** `npm start` (runs `prisma migrate deploy` first via the `prestart` script)
- **Health Check Path:** `/health`

Set `NODE_ENV=production`, `FRONTEND_URL=https://website-audit-lead-follow-up.vercel.app` (exact origin, no path), and `DATABASE_URL=file:/var/data/production.db` if the persistent disk is mounted at `/var/data`. Prisma's local `file:./dev.db` URL is relative to `prisma/schema.prisma`, so it resolves to `backend/prisma/dev.db`; do not use that path for production persistence. Render supplies `PORT`; the server binds to `0.0.0.0`. Attach a persistent disk at `/var/data` because Render's default filesystem is ephemeral; SQLite is intended for a single service instance.

`npm start` runs `prisma migrate deploy` before starting Express. This applies committed pending migrations and never resets the database. Back up any existing production database before deployment, and do not use `prisma migrate reset` or `db push`. If startup fails, inspect Render logs and verify that `DATABASE_URL` points to the intended mounted disk. The `/health` endpoint only checks HTTP liveness; verify the database with `npx prisma migrate status` in the Render service environment and by checking the database-backed API routes.

Configure `EMAIL_ADMIN_TOKEN` and `EMAIL_UNSUBSCRIBE_SECRET` as separate random secrets of at least 32 characters. SMTP settings (`SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASSWORD`, and `SMTP_FROM_EMAIL`) are needed only to send email. For real payments, configure the appropriate SkipCash environment and its server-side credentials; simulated mode requires no provider secrets. Never put backend secrets in frontend variables.

Production lead-management and email actions require the backend `EMAIL_ADMIN_TOKEN`. After setting it in Render and redeploying, enter the same value in the app's **Admin access** panel; it is held only in that browser tab's session storage.

## Deploy the frontend to Vercel

Create a Vercel project using `frontend` as the **Root Directory**. Use `npm run build` as the build command and `dist` as the output directory. Set `VITE_API_BASE_URL` to the Render backend origin (for example, `https://your-render-backend.onrender.com`, without `/api`). This `VITE_` value is public in the browser and must contain only the backend URL, never credentials or secrets. Set the backend's `FRONTEND_URL` to the deployed Vercel origin so its CORS allowlist accepts browser requests. The Vercel rewrite in `frontend/vercel.json` sends nested client-side routes to `index.html`.

## Configuration and security

- Start from [`backend/.env.example`](backend/.env.example). Keep real credentials only in the ignored `backend/.env`.
- SMTP administration and unsubscribe signing use separate backend secrets. See [Email setup](docs/EMAIL_SETUP.md).
- SkipCash secrets are backend-only. Simulated mode makes no provider request; sandbox setup and webhook behavior are documented in [SkipCash integration](docs/PAYMENT_INTEGRATION.md).
- The audit fetcher accepts HTTP(S), blocks private/local destinations, rechecks redirect destinations, pins connections to checked addresses, and limits redirects, time, and response size.
- Email `SENT` means SMTP accepted the message, not that it was delivered or read.
- A browser payment return never marks an order paid; live payment status must come from the signed webhook.

## Documentation

- [Implementation overview and requirement status](docs/IMPLEMENTATION_OVERVIEW.md)
- [AI work log](docs/AI_WORK_LOG.md)
- [Email setup and API](docs/EMAIL_SETUP.md)
- [SkipCash integration and configuration](docs/PAYMENT_INTEGRATION.md)
- [General QA report](docs/QA_REPORT.md)
- [SkipCash QA report](docs/SKIPCASH_QA_REPORT.md)

## Screenshots

These are local app screenshots captured without customer contact details:

- [Website audit form](screenshots/01-website-audit.png)
- [Marketing drafts](screenshots/02-marketing-drafts.png)
- [Filtered audit history](screenshots/03-audit-history.png)
- [Example website audit results](screenshots/04-audit-results.png)

## Practical-test readiness

The audit, persistence, security-guard, tests, and CI foundations are present. Before claiming full Application A completion, implement or explicitly agree with the organizers on a documented WhatsApp Cloud API mock, add the required WhatsApp consent and draft, and complete an approved sandbox verification when credentials and test recipients are available. The separate Rust Application B is not part of this repository.
