# Twilio WhatsApp setup

The backend uses Twilio WhatsApp exclusively through the official Twilio Node.js SDK. Set `WHATSAPP_MODE=TWILIO`.

## Configure backend environment

Set these variables only in the backend environment (for local development, `backend/.env`):

```dotenv
WHATSAPP_MODE=TWILIO
TWILIO_ACCOUNT_SID=AC...
TWILIO_AUTH_TOKEN=...
TWILIO_WHATSAPP_NUMBER=+15005550006
TWILIO_INCOMING_WEBHOOK_URL=https://your-public-host/api/whatsapp/webhook
TWILIO_STATUS_CALLBACK_URL=https://your-public-host/api/whatsapp/status
```

Use the WhatsApp-enabled sender assigned to your Twilio account. The number above is an example, not a usable WhatsApp sender. Both callback URLs must be the exact public HTTPS URLs Twilio will call. Local HTTP URLs are accepted only for local development and are not reachable by Twilio without a secure tunnel. Never put credentials in the frontend or commit them to source control.

Optional variables:

```dotenv
# Needed only if your Twilio setup sends templates through a Messaging Service.
TWILIO_MESSAGING_SERVICE_SID=MG...

# Approved Twilio Content SIDs for the opt-in automated notifications.
TWILIO_NEW_LEAD_CONTENT_SID=HX...
TWILIO_AUDIT_COMPLETED_CONTENT_SID=HX...
```

The backend validates these required settings when it starts and reports missing or invalid variable names without printing secret values. Never expose the Auth Token in frontend configuration.

## Configure Twilio Sandbox or sender

1. In the Twilio Console, enable WhatsApp using the WhatsApp Sandbox for testing, or connect and verify an approved WhatsApp sender for production.
2. Set `TWILIO_WHATSAPP_NUMBER` to that sender's international number, without the `whatsapp:` prefix.
3. Configure the Sandbox's incoming message webhook to `https://your-public-host/api/whatsapp/webhook` using `POST`.
4. Outgoing requests include the status callback URL from `TWILIO_STATUS_CALLBACK_URL`; configure that exact URL as `POST https://your-public-host/api/whatsapp/status`.
5. Add the test recipient to the Sandbox using Twilio's join instructions. Sandbox messages can only be sent to joined participants.
6. Twilio signs both callbacks. The backend validates `X-Twilio-Signature` with the account auth token and the configured full URL; unsigned or incorrectly signed callbacks are rejected.

For local development, run `ngrok http 5000` to expose the backend through a temporary HTTPS tunnel. If ngrok returns `https://example.ngrok-free.app`, set:

```dotenv
TWILIO_INCOMING_WEBHOOK_URL=https://example.ngrok-free.app/api/whatsapp/webhook
TWILIO_STATUS_CALLBACK_URL=https://example.ngrok-free.app/api/whatsapp/status
```

In Twilio Sandbox Settings, set the **When a message comes in** URL to `https://example.ngrok-free.app/api/whatsapp/webhook` using `POST`. Outgoing status callbacks use the configured `/api/whatsapp/status` URL. Substitute your actual tunnel host; do not commit a temporary URL. Do not expose the auth token in tunnel logs or screenshots.

## Sending messages and templates

WhatsApp sends require a lead with explicit, current opt-in consent. The backend additionally enforces the 24-hour customer-service window for free-form text. Outside that window, select an approved Twilio Content template. Templates are listed from Twilio only when WhatsApp approval is reported as `approved`; requests use the Content SID and ordered parameters.

Automated lead and audit notifications remain disabled unless their existing `WHATSAPP_NOTIFY_*` flags are enabled and their corresponding Content SIDs are configured. Incoming `STOP` and `UNSUBSCRIBE` messages set the lead's opt-out timestamp; opted-out leads cannot be sent follow-ups.

Provider API acceptance is recorded as a queued/sent state, not as delivery. The message becomes `DELIVERED`, `READ`, `FAILED`, or `UNDELIVERED` only after a valid Twilio status callback. Duplicate callback events are deduplicated.

## Verify the configuration

Start the backend from `backend/`:

```powershell
npm run dev
```

In the existing Leads page, enter the backend `WHATSAPP_ADMIN_TOKEN` and check the connection, approved templates, and message history. The integration checks the Twilio account through the backend; it never returns the auth token. Use an opted-in test lead and a Sandbox-joined recipient for any manual send. Do not use a real customer number without documented consent.

Automated tests mock Twilio API calls and use synthetic credentials. They do not send messages.

A Twilio Trial account may authenticate successfully while denying Content API access. If template listing returns Twilio error 20003/401, upgrade the account or use a template configuration that Twilio allows for the account before testing out-of-window business-initiated messages.

## Troubleshooting HTTP 422

The prior HTTP 422 response body, Twilio error code, and request logs were not present in the available project artifacts, so its exact cause cannot be established. For a new failure, use the backend's sanitized error response and the Twilio Console error code to diagnose it. Common configuration checks include the sender number and environment variable name, Sandbox recipient enrollment, destination format, template approval/parameters, and the 24-hour window. Never share the auth token or full credential-bearing request logs.
