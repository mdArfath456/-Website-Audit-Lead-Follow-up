# SkipCash Integration QA Report

**Run date:** 2026-12-22  
**Environment:** SkipCash sandbox; no production requests were made.  
**Overall result:** **Not production-ready.** Sandbox checkout creation and mocked payment-status handling pass, but an actual completed payment/webhook and the post-payment Extended Audit activation workflow have not been verified.

> **Historical snapshot reconciliation:** A shorter historical payment report recorded 33 tests and said no sandbox credentials or real checkout attempt were available. This detailed report records 45 tests and a sandbox checkout page that remained pending. The reports reflect different or inconsistent local snapshots; neither documents a completed transaction or provider-delivered webhook. The shorter report's useful details are consolidated below. The latest local backend test run recorded in the root [README](../README.md) passed 42 tests. The example configuration currently defaults to simulated mode.

## Test results

| Test case | Expected result | Actual result | Status |
|---|---|---|---|
| Payment creation | A checkout session is created and saved | Sandbox API returned a hosted checkout URL; local payment record saved with provider reference and `PENDING` status | **PASS** |
| Hosted checkout redirect | Browser reaches the SkipCash sandbox hosted payment page | Orders UI created a fresh 10.00 QAR sandbox session and redirected to the sandbox-hosted checkout; page rendered the test merchant and 10.00 QAR amount | **PASS** |
| Fixed amount | Exactly 10.00 QAR, independent of browser input | Backend order and provider payload enforce 1000 minor units / `10.00`; manipulated request values are ignored | **PASS** |
| Currency | QAR | Order and sandbox response reported QAR; provider-response currency mismatch is rejected | **PASS** |
| Payment success | Verified and marked `PAID` | Synthetic signed webhook test transitions `PENDING → PAID`; no sandbox payment was completed | **BLOCKED** for real end-to-end success |
| Payment failure | Marked `FAILED`, never falsely paid | Synthetic, correctly signed status event transitions `PENDING → FAILED`; terminal states cannot later be changed by a failure event | **PASS** (mocked) |
| Payment cancellation | Marked `CANCELLED` | Synthetic, correctly signed status event transitions `PENDING → CANCELLED`; later paid event cannot reopen it | **PASS** (mocked) |
| Real sandbox outcomes and callbacks | Provider-confirmed success, decline, cancellation, and signed callback delivery | No authorized sandbox card/outcome procedure was available in the reviewed materials, and no public HTTPS webhook URL is configured; no payment was submitted | **BLOCKED** |
| Payment expiry | Remains unpaid and displays expiry | No expiry status is defined in the published SkipCash status list; unknown status IDs are ignored | **BLOCKED** |
| Callback verification | Invalid callbacks rejected | Wrong signature returns HTTP 401; only the documented HMAC-SHA256/Base64 authorization signature is used | **PASS** (mocked) |
| Duplicate callback | No duplicate processing | Valid callback fingerprints are unique; state and event persistence share a database transaction; duplicate requests are ignored | **PASS** (mocked) |
| Amount mismatch | Rejected without changing payment | Signed amount is parsed strictly and compared to stored minor units; mismatch test returns HTTP 400 | **PASS** (mocked) |
| Currency mismatch | Rejected without changing payment | Create-response currency is checked. SkipCash's documented webhook body has no currency field, so callback currency cannot be independently verified | **BLOCKED** for webhook-level verification |
| Payment persistence | Survives application restart | Sandbox checkout URL, reference, QAR order, and `PENDING` state were retrieved from SQLite after restarting the backend | **PASS** |
| Duplicate payment creation | One provider session per order | Sequential repeat returns the saved payment; simultaneous requests are serialized with a database reservation (second request receives HTTP 409) | **PASS** (mocked race test; session created once in sandbox) |
| Invalid customer details | Rejected before provider call | Zod validation rejects incomplete/invalid fields | **PASS** |
| Missing credentials | Provider is not called | Configuration validation returns HTTP 503 before network access | **PASS** (mocked) |
| Provider API rejection/timeout | Safe error; no false payment | HTTP errors and timeouts map to a sanitized 502 response; no payment is marked paid | **PASS** (mocked) |
| Return URL refresh | Browser return cannot prove payment | Return route reads backend state only; only a verified webhook can update a live payment | **PASS** (code path) |
| Extended Audit activation | Only after confirmed payment | No Extended Audit execution/activation handler exists; payment changes only update order/payment status | **FAIL** |
| Access control | Payment/order data restricted to authorized users | Payment history, order, and payment APIs have no application authentication/authorization layer | **FAIL** |

### Sandbox run

The Orders UI created a fresh sandbox checkout using synthetic QA data. The browser redirected to the configured SkipCash sandbox host, and the hosted checkout rendered the test merchant and **10.00 QAR**. The resulting local order/payment record was present in SQLite and remained `PENDING` with its provider reference and checkout URL. No card data was entered and no payment was completed.

An earlier sandbox checkout record (order `10`) was also re-read after restarting the backend and remained `PENDING`. The current browser run therefore confirms checkout creation and hosted-page rendering, but does **not** verify the webhook key, payment completion, provider callback delivery, or a successful transaction. The hosted payment form was left unsubmitted.

The configured backend has no public HTTPS webhook URL. SkipCash cannot currently deliver callbacks to this local instance. The merchant portal webhook endpoint also needs to be configured and reachable before a real sandbox status transition can be validated.

## Bugs discovered and fixed

1. A callback could use unsigned `Status` text to override the signed `StatusId`. Status now comes only from the documented signed numeric status.
2. Invalid-signature callback fingerprints could collide with a later valid callback. Invalid and valid events now use separate fingerprint namespaces.
3. Browser return handling attempted an undocumented provider payment-lookup endpoint. Status is now read from backend records; the documented signed webhook is the live confirmation mechanism.
4. The provider return URL omitted `orderId`. The order reference is now appended to the configured return URL.
5. Price/currency environment overrides could contradict the hard-coded 10.00 QAR provider request. Backend order creation and validation now use fixed constants.
6. Concurrent create requests could create multiple hosted sessions. A per-order SQLite reservation prevents the race; terminal failed/cancelled attempts can be retried.
7. Failure/cancellation status events could overwrite terminal states. Status transitions are now constrained; a paid payment can only transition to refunded.
8. Status 8 (“refund failed”) was incorrectly mapped to a failed payment. It is now ignored as a refund event, not treated as payment failure.
9. Sandbox and simulated settings could contradict each other. Explicit `SKIPCASH_ENVIRONMENT` now takes precedence; local configuration is aligned to sandbox and `.env.example` defaults to simulated mode.
10. Checkout responses now validate HTTPS origin, amount, and currency before redirecting or saving.

## Security/configuration review

- HMAC-SHA256/Base64 request authorization follows the official field ordering and signs only non-empty applicable fields.
- Webhook authentication follows the official order: `PaymentId, Amount, StatusId, TransactionId, Custom1, VisaId`, omitting empty optional fields.
- The provider's `Client ID` is required by startup configuration but is not sent in the create-payment payload; the published API/authentication documentation specifies Key ID and Key Secret for request authentication and does not specify Client ID as a request field.
- Secrets are read only by backend code. No SkipCash secret/key references were found in frontend source.
- `.gitignore` excludes `.env`; this workspace has no `.git` directory, so tracked-file status could not be checked.
- No card data is stored or logged. Provider errors do not include credentials or authorization values.
- Payment/order APIs remain unauthenticated. Do not expose this application publicly until application-level access controls are implemented.
- SkipCash webhooks do not document a currency field. The system enforces QAR from its stored fixed-price order and checks currency in the create response, but cannot independently compare webhook currency.
- The published status list does not define an expiry status. Expiry handling requires provider clarification; unknown status IDs are ignored.

## Validation executed

- `backend`: `npm test` — **45 tests passed**, 6 test files.
- `backend`: `npx prisma validate` — passed.
- `backend`: `npx prisma migrate deploy` — applied the payment-creation reservation migration.
- `backend`: `npx prisma migrate status` — database schema up to date (9 migrations).
- `backend`: `npx prisma generate` — passed after stopping the running Node process to release its Windows query-engine DLL.
- `frontend`: `npm run build` — passed.
- `frontend`: `npm run` — only `dev` and `build` scripts exist; no dedicated frontend test runner is configured.
- Runtime: backend health returned `up`, `SANDBOX`, fixed amount 1000 minor units/QAR; frontend return route returned HTTP 200.
- Runtime persistence: sandbox order/payment state was re-read after backend restart and remained `PENDING`.
- Sandbox: real session creation through the Orders UI and redirect to the official sandbox-hosted checkout; displayed amount was 10.00 QAR. No card details were entered; no payment or webhook was completed.

## Files changed for this QA pass

- `backend/.env` — aligned mode setting with the already configured sandbox environment; values were not included in this report.
- `backend/.env.example` — defaults to simulated mode.
- `backend/src/services/skipcash.service.js`
- `backend/src/skipcash.js`
- `backend/src/payments.js`
- `backend/src/app.js`
- `backend/tests/payments.test.js`
- `backend/tests/webhook.test.js`
- `backend/prisma/schema.prisma`
- `backend/prisma/migrations/20261222140000_payment_creation_lock/migration.sql`
- `frontend/src/pages/Orders.jsx`
- `docs/PAYMENT_INTEGRATION.md`
- `docs/SKIPCASH_QA_REPORT.md`

## Details retained from the former short report

- The short report recorded that the backend health endpoint returned `status: up`, the frontend payment-result route returned HTTP 200, and the local payment mode was `SIMULATED`.
- It recorded that no sandbox payment was completed and no payment was marked successful from a browser redirect.
- Its database migration and test count are historical and are not represented as the current verification state.

## Remaining requirements and production decision

1. Configure a public HTTPS webhook URL in backend environment and the SkipCash merchant portal; the current local configuration has no public callback URL.
2. Obtain authorized sandbox test-payment procedures from SkipCash, then complete success, decline, cancellation, and callback-retry scenarios; verify SQLite updates from provider-delivered callbacks. Do not use guessed card data.
3. Implement and verify the actual Extended Audit activation after a confirmed payment.
4. Add application authentication/authorization to payment, order, and history APIs.
5. Resolve/document expiry semantics with SkipCash; the official status list does not specify an expiry status.
6. Rotate any credentials that have been pasted into chat and update the local environment afterward.

**Production readiness: NO.** Successful sandbox session creation alone is not sufficient; payment completion/webhook delivery, Extended Audit activation, and access controls remain outstanding.
