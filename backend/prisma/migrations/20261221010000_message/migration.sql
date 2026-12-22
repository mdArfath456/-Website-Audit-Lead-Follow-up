CREATE TABLE "Message" (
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
  CONSTRAINT "Message_leadId_fkey" FOREIGN KEY ("leadId") REFERENCES "Lead" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "Message_auditId_fkey" FOREIGN KEY ("auditId") REFERENCES "Audit" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX "Message_leadId_idx" ON "Message"("leadId");
CREATE INDEX "Message_auditId_idx" ON "Message"("auditId");
