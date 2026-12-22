-- Preserve communication history while removing WhatsApp-specific active tables.
PRAGMA foreign_keys=OFF;

ALTER TABLE "Message" RENAME TO "LegacyMessage";
ALTER TABLE "WhatsAppMessageStatusHistory" RENAME TO "LegacyMessageStatusHistory";
ALTER TABLE "WhatsAppWebhookEvent" RENAME TO "LegacyWebhookEvent";
ALTER TABLE "WhatsAppIntegration" RENAME TO "LegacyIntegration";

DROP INDEX IF EXISTS "Message_direction_messageStatus_idx";
DROP INDEX IF EXISTS "Message_phoneNumber_idx";
DROP INDEX IF EXISTS "Message_auditId_createdAt_idx";
DROP INDEX IF EXISTS "Message_leadId_createdAt_idx";
DROP INDEX IF EXISTS "Message_eventKey_key";
DROP INDEX IF EXISTS "Message_messageSid_key";
DROP INDEX IF EXISTS "WhatsAppMessageStatusHistory_messageId_occurredAt_idx";
DROP INDEX IF EXISTS "WhatsAppMessageStatusHistory_eventFingerprint_key";
DROP INDEX IF EXISTS "WhatsAppWebhookEvent_providerMessageId_processedAt_idx";
DROP INDEX IF EXISTS "WhatsAppWebhookEvent_fingerprint_key";

CREATE UNIQUE INDEX "LegacyMessage_messageSid_key" ON "LegacyMessage"("messageSid");
CREATE UNIQUE INDEX "LegacyMessage_eventKey_key" ON "LegacyMessage"("eventKey");
CREATE INDEX "LegacyMessage_leadId_createdAt_idx" ON "LegacyMessage"("leadId", "createdAt");
CREATE INDEX "LegacyMessage_auditId_createdAt_idx" ON "LegacyMessage"("auditId", "createdAt");
CREATE INDEX "LegacyMessage_phoneNumber_idx" ON "LegacyMessage"("phoneNumber");
CREATE INDEX "LegacyMessage_direction_messageStatus_idx" ON "LegacyMessage"("direction", "messageStatus");
CREATE UNIQUE INDEX "LegacyMessageStatusHistory_eventFingerprint_key" ON "LegacyMessageStatusHistory"("eventFingerprint");
CREATE INDEX "LegacyMessageStatusHistory_messageId_occurredAt_idx" ON "LegacyMessageStatusHistory"("messageId", "occurredAt");
CREATE UNIQUE INDEX "LegacyWebhookEvent_fingerprint_key" ON "LegacyWebhookEvent"("fingerprint");
CREATE INDEX "LegacyWebhookEvent_providerMessageId_processedAt_idx" ON "LegacyWebhookEvent"("providerMessageId", "processedAt");

CREATE TABLE "LegacyContactConsent" (
    "leadId" INTEGER NOT NULL PRIMARY KEY,
    "optedIn" BOOLEAN NOT NULL,
    "consentAt" DATETIME,
    "optedOutAt" DATETIME,
    "optOutSource" TEXT
);
INSERT INTO "LegacyContactConsent" ("leadId", "optedIn", "consentAt", "optedOutAt", "optOutSource")
SELECT "id", "whatsappOptIn", "consentTimestamp", "whatsappOptOutAt", "whatsappOptOutSource"
FROM "Lead";

CREATE TABLE "new_Lead" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "auditId" INTEGER NOT NULL,
    "name" TEXT NOT NULL,
    "phoneNumber" TEXT,
    "email" TEXT,
    "emailOptIn" BOOLEAN NOT NULL DEFAULT false,
    "emailConsentTimestamp" DATETIME,
    "emailOptOutAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "Lead_auditId_fkey" FOREIGN KEY ("auditId") REFERENCES "Audit" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
INSERT INTO "new_Lead" ("id", "auditId", "name", "phoneNumber", "createdAt", "updatedAt")
SELECT "id", "auditId", "name", "phoneNumber", "createdAt", "updatedAt"
FROM "Lead";
DROP TABLE "Lead";
ALTER TABLE "new_Lead" RENAME TO "Lead";
CREATE INDEX "Lead_auditId_idx" ON "Lead"("auditId");
CREATE INDEX "Lead_email_idx" ON "Lead"("email");

CREATE TABLE "EmailMessage" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "leadId" INTEGER,
    "auditId" INTEGER,
    "recipient" TEXT NOT NULL,
    "sender" TEXT NOT NULL,
    "subject" TEXT NOT NULL,
    "textBody" TEXT NOT NULL,
    "htmlBody" TEXT,
    "messageId" TEXT,
    "status" TEXT NOT NULL,
    "errorMessage" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "EmailMessage_leadId_fkey" FOREIGN KEY ("leadId") REFERENCES "Lead" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "EmailMessage_auditId_fkey" FOREIGN KEY ("auditId") REFERENCES "Audit" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
CREATE INDEX "EmailMessage_leadId_createdAt_idx" ON "EmailMessage"("leadId", "createdAt");
CREATE INDEX "EmailMessage_status_createdAt_idx" ON "EmailMessage"("status", "createdAt");
CREATE INDEX "EmailMessage_recipient_idx" ON "EmailMessage"("recipient");

PRAGMA foreign_keys=ON;
