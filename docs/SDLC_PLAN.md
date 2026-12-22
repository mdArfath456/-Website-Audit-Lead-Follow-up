# SDLC plan

## 1. Requirements (traceability)
| Requirement | API | Data | Test | Status |
|---|---|---|---|---|
| Secure audit, history | /api/audits | Audit | guard.test.js | Built |
| Leads, consent | /api/leads | Lead | manual | Built |
| Twilio WhatsApp | /api/whatsapp/* | Message, webhook event, status history | consent, signed webhooks, idempotency | Built (live delivery unverified) |
| Orders | /api/orders | Order | server price | Planned |
| SkipCash | /api/payments/skipcash/* | Payment | signature, idempotency | Planned (read official docs first) |
| Activity, drafts, React UI | /api/activity | all | build | Planned |

## 2. Architecture
React -> Express routes -> services -> Prisma -> SQLite. External calls stay inside services.

## 3. Database
Audit 1-n Lead now. Message, Order (integer minor units) and Payment (unique providerReference) arrive as new migrations.

## 4. UI
Sidebar layout: Audits, History, Detail, Leads and Twilio WhatsApp management, Orders, Activity, Drafts. Plain CSS per page.

## 5-7. Build and verify
Backend first, then frontend, then CI and demo.

## Risks
SkipCash contract and sandbox keys, Twilio account and public webhook configuration, SQLite on Render needs a persistent disk.
