CREATE TABLE "new_Message" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "leadId" INTEGER NOT NULL,
    "auditId" INTEGER NOT NULL,
    "recipient" TEXT NOT NULL,
    "messageTemplate" TEXT NOT NULL,
    "messageStatus" TEXT NOT NULL,
    "executionMode" TEXT NOT NULL,
    "providerMessageId" TEXT,
    "errorMessage" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "Message_leadId_fkey" FOREIGN KEY ("leadId") REFERENCES "Lead" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "Message_auditId_fkey" FOREIGN KEY ("auditId") REFERENCES "Audit" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
INSERT INTO "new_Message" ("id", "leadId", "auditId", "recipient", "messageTemplate", "messageStatus", "executionMode", "providerMessageId", "errorMessage", "createdAt", "updatedAt")
SELECT "id", "leadId", "auditId", "recipient", "messageTemplate", "messageStatus", "executionMode", "providerMessageId", "errorMessage", "createdAt", "createdAt" FROM "Message";
DROP TABLE "Message";
ALTER TABLE "new_Message" RENAME TO "Message";
CREATE INDEX "Message_leadId_idx" ON "Message"("leadId");
CREATE INDEX "Message_auditId_idx" ON "Message"("auditId");

ALTER TABLE "Payment" ADD COLUMN "providerStatus" TEXT;
ALTER TABLE "Payment" ADD COLUMN "providerStatusId" INTEGER;

CREATE TABLE "PaymentWebhook" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "fingerprint" TEXT NOT NULL,
    "paymentId" INTEGER,
    "statusId" INTEGER,
    "receivedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX "PaymentWebhook_fingerprint_key" ON "PaymentWebhook"("fingerprint");

CREATE TABLE "Activity" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "type" TEXT NOT NULL,
    "status" TEXT,
    "reference" TEXT,
    "mode" TEXT,
    "details" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);
