CREATE TABLE "Audit" (
  "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
  "websiteUrl" TEXT NOT NULL,
  "finalUrl" TEXT,
  "httpStatus" INTEGER,
  "pageTitle" TEXT,
  "metaDescription" TEXT,
  "canonicalUrl" TEXT,
  "firstH1" TEXT,
  "ogTitle" TEXT,
  "ogDescription" TEXT,
  "auditStatus" TEXT NOT NULL,
  "errorMessage" TEXT,
  "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" DATETIME NOT NULL
);
CREATE TABLE "Lead" (
  "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
  "auditId" INTEGER NOT NULL,
  "name" TEXT NOT NULL,
  "phoneNumber" TEXT NOT NULL,
  "whatsappOptIn" BOOLEAN NOT NULL DEFAULT false,
  "consentTimestamp" DATETIME,
  "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" DATETIME NOT NULL,
  CONSTRAINT "Lead_auditId_fkey" FOREIGN KEY ("auditId") REFERENCES "Audit" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX "Lead_auditId_idx" ON "Lead"("auditId");
