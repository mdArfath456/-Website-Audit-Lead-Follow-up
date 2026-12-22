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
    "provider" TEXT NOT NULL DEFAULT 'TWILIO',
    "errorMessage" TEXT,
    "errorCode" TEXT,
    "isMock" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "Message_leadId_fkey" FOREIGN KEY ("leadId") REFERENCES "Lead" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "Message_auditId_fkey" FOREIGN KEY ("auditId") REFERENCES "Audit" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

INSERT INTO "new_Message" (
    "id", "leadId", "auditId", "recipient", "messageTemplate", "messageStatus",
    "executionMode", "providerMessageId", "messageSid", "direction", "phoneNumber",
    "messageBody", "provider", "errorMessage", "isMock", "createdAt", "updatedAt"
)
SELECT
    "id", "leadId", "auditId", "recipient", "messageTemplate", "messageStatus",
    "executionMode", "providerMessageId", NULL, 'OUTBOUND', "recipient",
    "messageTemplate", 'META', "errorMessage", CASE WHEN "executionMode" = 'MOCK' THEN true ELSE false END,
    "createdAt", "updatedAt"
FROM "Message";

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
