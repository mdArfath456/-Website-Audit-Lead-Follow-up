# AI work log

## Tools and approach

- Tools: GitHub Copilot in VS Code, PowerShell, Git, Vitest, Vite, and Prisma.
- Scope: Application A in this repository. Application B is not included.
- Approach: inspect the practical-test requirements and existing implementation, make targeted changes, run the relevant build/tests, and review the documentation against the actual source. Work was handled directly; no agents were delegated.

## Representative prompts

- "Inspect my entire Application A repository. I have generated new final submission documentation. Please organize all README and documentation files professionally."
- "redesign this ui is not well"

## Correction and rejected results

- A previous AI-generated work-log entry claimed that active WhatsApp send-test and webhook routes, Meta signature verification, and test-recipient handling had been added. Source inspection found no active WhatsApp Cloud API implementation; the active outreach feature is SMTP email and the WhatsApp tables are legacy records. This documentation corrects that claim. Do not present email as satisfying the WhatsApp requirement.
- No provider credentials, successful real payment, or delivered message were fabricated. Automated email and payment tests use mocks/simulated mode.

## Verification

- Backend: `npm test` passed with 42 tests across 6 test files in the latest local run.
- Frontend: `npm run build` passed in the latest local build.
- CI configuration is present in `.github/workflows/ci.yml`; a remote CI execution was not verified during this documentation update.
- Historical provider checks and their limitations are documented in [the SkipCash QA report](./SKIPCASH_QA_REPORT.md) and [the general QA report](./QA_REPORT.md).

## Time and external blockers

- Approximate active time: not recorded; complete this value before submission.
- WhatsApp Cloud API: no organizer-provided Meta test setup or approved recipient is documented in this repository, and the active integration is not implemented.
- SkipCash: historical reports disagree about sandbox credential/session availability. No completed payment or provider-delivered webhook is confirmed.
