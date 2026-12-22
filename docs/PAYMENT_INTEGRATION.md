# SkipCash Payment Integration

> The code supports simulated and configured sandbox payment flows. A real completed transaction and provider-delivered webhook have not been verified. See [the SkipCash QA report](./SKIPCASH_QA_REPORT.md) for historical test details.

## Configuration

Set backend variables in `backend/.env` using `backend/.env.example` as a template.

- `SKIPCASH_ENVIRONMENT=sandbox`
- `SKIPCASH_SECRET_KEY`
- `SKIPCASH_KEY_ID`
- `SKIPCASH_CLIENT_ID`
- `SKIPCASH_SANDBOX_URL=https://skipcashtest.azurewebsites.net`
- `SKIPCASH_PRODUCTION_URL=https://api.skipcash.app`
- `SKIPCASH_WEBHOOK_KEY`
- `SKIPCASH_RETURN_URL=http://localhost:5173/payment/result`
- `SKIPCASH_WEBHOOK_URL=https://your-public-host/api/payments/skipcash/webhook`

The backend always enforces 10.00 QAR and ignores any frontend amount.

## Payment creation

`POST /api/payments/skipcash/create`

Required fields:

- `orderId`
- `firstName`
- `lastName`
- `email`
- `phoneNumber` in E.164 format

The backend creates a unique transaction ID, signs the SkipCash payment request with HMAC-SHA256/Base64, saves the payment, and returns the provider checkout URL.

## Status and history

- `GET /api/payments/:orderId` - order and associated payment details
- `GET /api/orders` - existing order list
- `GET /api/payments/history` - payment history
- `POST /api/payments/skipcash/verify` - read-only view of the current backend-recorded status; it does not call an undocumented provider lookup endpoint or change payment state

## Webhooks

SkipCash posts to `POST /api/payments/skipcash/webhook`. The backend verifies the Authorization header using the webhook key, the documented field order, HMAC-SHA256, and Base64 encoding.

This signed webhook is the documented live confirmation mechanism. A browser return never proves payment. Unknown payments and unfinished status events are acknowledged with HTTP 200 and ignored. Duplicate events are deduplicated. Terminal payment states cannot be overwritten by later failure/cancellation events.

## Modes

`SKIPCASH_ENVIRONMENT` takes precedence over the legacy `SKIPCASH_MODE`. Use `SKIPCASH_ENVIRONMENT=simulated` for local tests; no provider call is made. Set `SKIPCASH_ENVIRONMENT=sandbox` and sandbox credentials for sandbox hosted checkout links. Sandbox testing must use SkipCash sandbox procedures and test cards.
