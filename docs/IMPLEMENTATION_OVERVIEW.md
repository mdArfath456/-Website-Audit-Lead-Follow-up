# Application A implementation overview

## Architecture

The React/Vite frontend calls an Express API. Backend routes use service modules for server-side website fetching, SMTP, and SkipCash, with Prisma and SQLite for persistent records. The frontend Vite development server proxies `/api` requests to `http://127.0.0.1:5000`.

## Implementation and test mapping

| Area | Current implementation | Evidence |
|---|---|---|
| Website audit and metadata | Server-side fetch, metadata extraction, audit history/detail | `backend/src/safeFetch.js`, `backend/src/audit.js`, `backend/tests/guard.test.js` |
| URL safety | Blocks non-public destinations, checks redirects, pins requests, applies response/time limits | `backend/src/safeFetch.js`, `backend/tests/guard.test.js` |
| Leads and email consent | Lead records, email-specific consent, timestamp and opt-out | `backend/src/app.js`, `backend/src/email.js`, email route tests |
| Email communication | SMTP send, allowlisted templates, persisted attempt status and unsubscribe | `backend/src/email.js`, `backend/src/services/emailService.js`, `backend/tests/emailRoutes.test.js` |
| Orders and payment | Fixed-price QAR order, simulated mode and SkipCash integration path | `backend/src/payments.js`, `backend/src/services/skipcash.service.js`, payment tests |
| Activity and UI | Audit, lead, email, order and payment activity; React dashboard and drafts | `frontend/src/pages/Activity.jsx`, frontend production build |
| CI | Backend tests and frontend production build | `.github/workflows/ci.yml` |

## Practical-test gaps

- The active communication workflow is email. There is no active WhatsApp Cloud API send/webhook flow or current WhatsApp consent field. Legacy WhatsApp tables are retained for historical records only.
- Current marketing drafts cover LinkedIn and email, not the required WhatsApp follow-up.
- SkipCash's local example configuration is simulated. Historical reports describe sandbox checkout attempts, but no completed payment or provider-delivered webhook is confirmed.
- There is no general login/authorization system for audit, order, and payment APIs. Do not expose the prototype publicly.
- This repository does not include the separate Rust Application B.

## Verification snapshot

The latest local checks recorded in the root [README](../README.md) are 42 passing backend tests and a successful frontend production build. Older QA reports retain their original test counts and dates as historical evidence.
