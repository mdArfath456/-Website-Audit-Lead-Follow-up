# Backend SMTP email setup

> This documents the active email workflow. Email is not a replacement for the practical test's required WhatsApp Cloud API integration.

The application sends email directly through a configured SMTP server using Nodemailer. SMTP credentials are read by the backend only; they must never be placed in a `VITE_*` variable or returned by an API.

## Configure the backend

Copy `backend/.env.example` to `backend/.env` and set:

```dotenv
EMAIL_ADMIN_TOKEN=use-a-random-secret-at-least-32-characters-long
EMAIL_UNSUBSCRIBE_SECRET=use-a-different-random-secret-at-least-32-characters
BACKEND_URL=https://your-backend.example
SMTP_HOST=smtp.gmail.com
SMTP_PORT=587
SMTP_SECURE=false
SMTP_USER=your-mailbox@example.com
SMTP_PASSWORD=your-provider-app-password
SMTP_FROM_EMAIL=your-mailbox@example.com
SMTP_FROM_NAME=Website Audit
```

For Gmail, use an app password when required by the account; do not use or commit an account password. Port 587 uses STARTTLS. Port 465 uses implicit TLS (`SMTP_SECURE=true`). `SMTP_FROM_EMAIL` defaults to `SMTP_USER`. Existing local configuration using `SMTP_PASS` remains supported, but new configuration should use `SMTP_PASSWORD`.

Generate distinct, high-entropy values for the admin token and unsubscribe secret. A PowerShell example for each is:

```powershell
$rng = [Security.Cryptography.RandomNumberGenerator]::Create()
$bytes = New-Object byte[] 48
$rng.GetBytes($bytes)
[Convert]::ToBase64String($bytes)
$rng.Dispose()
```

In production, add `EMAIL_ADMIN_TOKEN` as a secret in the backend host's environment, redeploy, then enter the same value in the app's **Admin access** panel on Leads, Emails, or an audit detail page. The app verifies it against the backend and keeps it only in the current browser tab's session storage. Do not add this token to Vercel variables or any `VITE_*` setting.

The API only reports sanitized SMTP settings and a masked account address. It never returns the password or either application secret.

## Run and test

Run these commands from the repository root. Prefer `npm ci` to install the versions recorded in the lockfile.

```powershell
cd backend
npm ci
npx prisma migrate deploy
npm test
npm run dev
```

Run the frontend separately with `cd frontend; npm ci; npm run dev`, then open `http://localhost:5173`. Either `npm run dev` or `nodemon server.js` from the backend folder starts the backend in local-only email-admin mode: it binds to `127.0.0.1` and permits email management requests only from loopback clients and local HTTP origins, so the browser needs no token. The `server.js` entrypoint loads `backend/.env`; it refuses local-only access when `NODE_ENV=production`. `npm start` does not enable this mode and continues to require `EMAIL_ADMIN_TOKEN`. Never expose the local development server publicly. Use **Test connection** to verify SMTP authentication; this sends no email.

To deliberately send a test message outside the application, specify an approved test recipient:

```powershell
cd backend
node --env-file=.env src/emailTester.js test-recipient@example.com
```

That command sends a real email to the supplied address. Automated tests mock SMTP and do not send mail.

## API

Management routes require:

```http
Authorization: Bearer <EMAIL_ADMIN_TOKEN>
```

`POST /api/leads` also requires this authorization when `emailConsent` is `true`. Existing unauthenticated lead listing/detail endpoints mask email addresses; full contact details and the `emailConsent` / `emailConsentAt` fields are available through `GET /api/email/leads`.

- `GET /api/email/settings` — sanitized SMTP configuration and unsubscribe readiness.
- `POST /api/email/test-connection` — verify SMTP connection and credentials.
- `POST /api/email/send` — send a manual message with `to`, `subject`, and `text`; optional `html`, `leadId`, and `auditId` are supported.
- `POST /api/email/lead/:leadId/send` — send an allowlisted `lead-follow-up`, `audit-completed`, or `welcome` template to the email address saved on a lead with current explicit email consent.
- `GET /api/email/leads` — list lead contact details and consent for the authenticated management UI.
- `POST /api/email/lead/:leadId/contact` — update an existing lead's email address and record an explicit consent choice.
- `POST /api/email/lead/:leadId/opt-out` — record an administrator-confirmed opt-out.
- `GET /api/email/messages` and `GET /api/email/messages/:id` — review persisted submissions and errors.
- `GET /api/email/unsubscribe?leadId=...&token=...` — verify the signed unsubscribe link and record opt-out.

The lead template endpoint requires `BACKEND_URL` and a 32-character-or-longer `EMAIL_UNSUBSCRIBE_SECRET` so that consent-based outreach includes a verifiable opt-out link. Existing WhatsApp consent is not email consent. `emailConsent` defaults to `false`; `emailConsentAt` is set only when explicit email consent is recorded. Changing a lead's email address clears consent unless the checkbox is explicitly selected again, and opted-out leads cannot receive follow-ups.

## Message status and delivery

An email is initially saved as `PENDING`; after Nodemailer receives SMTP acceptance, it becomes `SENT` and the SMTP message ID is stored. SMTP acceptance does **not** prove inbox delivery, reading, or placement outside spam. Connection/send errors are stored as `FAILED` with sanitized details. The application does not fabricate delivery or read confirmations.

Email management and send endpoints are not rate limited. The public unsubscribe endpoint retains a limit of 30 requests per hour. Keep the admin token backend-only and never put it in a `VITE_*` variable. Local-only admin access is enabled only by the development start script; production remains token-protected.

## Database migration and retained history

`npx prisma migrate deploy` creates email-message storage, email consent fields, and a separate archive for existing WhatsApp messages, webhook events, and consent records. The email consent field rename migration preserves existing email consent values and does not convert legacy WhatsApp opt-in into email consent. Applied historical migration files remain unchanged.
