-- AlterTable
ALTER TABLE "Lead" ADD COLUMN "whatsappOptOutAt" DATETIME;
ALTER TABLE "Lead" ADD COLUMN "whatsappOptOutSource" TEXT;

-- CreateTable
CREATE TABLE "WhatsAppMessageStatusHistory" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "messageId" INTEGER NOT NULL,
    "status" TEXT NOT NULL,
    "occurredAt" DATETIME,
    "errorCode" TEXT,
    "errorMessage" TEXT,
    "eventFingerprint" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "WhatsAppMessageStatusHistory_messageId_fkey" FOREIGN KEY ("messageId") REFERENCES "Message" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "WhatsAppWebhookEvent" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "fingerprint" TEXT NOT NULL,
    "eventType" TEXT NOT NULL,
    "providerMessageId" TEXT,
    "messageStatus" TEXT,
    "occurredAt" DATETIME,
    "errorCode" TEXT,
    "errorMessage" TEXT,
    "processedAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateTable
CREATE TABLE "WhatsAppIntegration" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT DEFAULT 1,
    "lastSuccessfulApiRequest" DATETIME,
    "updatedAt" DATETIME NOT NULL
);

-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_Message" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "leadId" INTEGER,
    "auditId" INTEGER,
    "recipient" TEXT NOT NULL,
    "messageTemplate" TEXT NOT NULL,
    "messageStatus" TEXT NOT NULL,
    "executionMode" TEXT NOT NULL,
    "providerMessageId" TEXT,
    "messageSid" TEXT,
    "eventKey" TEXT,
    "direction" TEXT NOT NULL DEFAULT 'OUTBOUND',
    "phoneNumber" TEXT,
    "messageBody" TEXT,
    "provider" TEXT NOT NULL DEFAULT 'META_WHATSAPP',
    "errorMessage" TEXT,
    "errorCode" TEXT,
    "isMock" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "Message_leadId_fkey" FOREIGN KEY ("leadId") REFERENCES "Lead" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "Message_auditId_fkey" FOREIGN KEY ("auditId") REFERENCES "Audit" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
INSERT INTO "new_Message" ("auditId", "createdAt", "direction", "errorCode", "errorMessage", "eventKey", "executionMode", "id", "isMock", "leadId", "messageBody", "messageSid", "messageStatus", "messageTemplate", "phoneNumber", "provider", "providerMessageId", "recipient", "updatedAt") SELECT "auditId", "createdAt", "direction", "errorCode", "errorMessage", "eventKey", "executionMode", "id", "isMock", "leadId", "messageBody", "messageSid", "messageStatus", "messageTemplate", "phoneNumber", "provider", "providerMessageId", "recipient", "updatedAt" FROM "Message";
DROP TABLE "Message";
ALTER TABLE "new_Message" RENAME TO "Message";
CREATE UNIQUE INDEX "Message_messageSid_key" ON "Message"("messageSid");
CREATE UNIQUE INDEX "Message_eventKey_key" ON "Message"("eventKey");
CREATE INDEX "Message_leadId_createdAt_idx" ON "Message"("leadId", "createdAt");
CREATE INDEX "Message_auditId_createdAt_idx" ON "Message"("auditId", "createdAt");
CREATE INDEX "Message_phoneNumber_idx" ON "Message"("phoneNumber");
CREATE INDEX "Message_direction_messageStatus_idx" ON "Message"("direction", "messageStatus");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;

-- CreateIndex
CREATE UNIQUE INDEX "WhatsAppMessageStatusHistory_eventFingerprint_key" ON "WhatsAppMessageStatusHistory"("eventFingerprint");

-- CreateIndex
CREATE INDEX "WhatsAppMessageStatusHistory_messageId_occurredAt_idx" ON "WhatsAppMessageStatusHistory"("messageId", "occurredAt");

-- CreateIndex
CREATE UNIQUE INDEX "WhatsAppWebhookEvent_fingerprint_key" ON "WhatsAppWebhookEvent"("fingerprint");

-- CreateIndex
CREATE INDEX "WhatsAppWebhookEvent_providerMessageId_processedAt_idx" ON "WhatsAppWebhookEvent"("providerMessageId", "processedAt");
