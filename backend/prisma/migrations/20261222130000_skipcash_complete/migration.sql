ALTER TABLE "Payment" ADD COLUMN "customerName" TEXT;
ALTER TABLE "Payment" ADD COLUMN "customerEmail" TEXT;
ALTER TABLE "Payment" ADD COLUMN "customerPhone" TEXT;
ALTER TABLE "Payment" ADD COLUMN "environment" TEXT;

ALTER TABLE "PaymentWebhook" ADD COLUMN "signatureValid" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "PaymentWebhook" ADD COLUMN "processingResult" TEXT;
