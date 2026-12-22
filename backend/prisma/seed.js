import { PrismaClient } from '@prisma/client';

const db = new PrismaClient();

async function createOrUpdateAudit(where, data) {
  const existing = await db.audit.findFirst({ where });
  if (existing) return db.audit.update({ where: { id: existing.id }, data });
  return db.audit.create({ data });
}

async function createOrUpdateLead(auditId) {
  const existing = await db.lead.findFirst({ where: { auditId, name: 'Fictional Opted-In Lead' } });
  const data = {
    auditId,
    name: 'Fictional Opted-In Lead',
    phoneNumber: '+10000000000',
    whatsappOptIn: true,
    consentTimestamp: new Date(),
  };
  if (existing) return db.lead.update({ where: { id: existing.id }, data });
  return db.lead.create({ data });
}

{
  const completed = await createOrUpdateAudit(
    { websiteUrl: 'https://example.com', pageTitle: 'Example Domain (seed data)' },
    {
      websiteUrl: 'https://example.com',
      finalUrl: 'https://example.com/',
      httpStatus: 200,
      pageTitle: 'Example Domain (seed data)',
      metaDescription: 'Example seed description',
      canonicalUrl: 'https://example.com/',
      firstH1: 'Example Domain',
      ogTitle: null,
      ogDescription: null,
      auditStatus: 'COMPLETED',
    },
  );

  await createOrUpdateAudit(
    { websiteUrl: 'https://no-such-site.invalid' },
    {
      websiteUrl: 'https://no-such-site.invalid',
      auditStatus: 'FAILED',
      errorMessage: 'DNS lookup failed (seed data)',
    },
  );

  const optedInLead = await createOrUpdateLead(completed.id);

  const noConsent = await db.lead.findFirst({ where: { auditId: completed.id, name: 'Fictional No-Consent Lead' } });
  if (!noConsent) {
    await db.lead.create({
      data: {
        auditId: completed.id,
        name: 'Fictional No-Consent Lead',
        phoneNumber: '+10000000001',
        whatsappOptIn: false,
      },
    });
  }

  const mockMessage = await db.message.findFirst({ where: { providerMessageId: 'mock-seed' } });
  if (!mockMessage) {
    await db.message.create({
      data: {
        leadId: optedInLead.id,
        auditId: completed.id,
        recipient: optedInLead.phoneNumber,
        messageTemplate: 'hello_world',
        messageStatus: 'ACCEPTED',
        executionMode: 'MOCK',
        providerMessageId: 'mock-seed',
      },
    });
  }

  let pendingOrder = await db.order.findFirst({ where: { auditId: completed.id, leadId: optedInLead.id, productName: 'Extended Audit' } });
  if (!pendingOrder) {
    pendingOrder = await db.order.create({
      data: {
        auditId: completed.id,
        leadId: optedInLead.id,
        productName: 'Extended Audit',
        amount: 1000,
        currency: 'QAR',
      },
    });
  }

  const pendingPayment = await db.payment.findUnique({ where: { providerReference: 'sim-seed-pending' } });
  if (!pendingPayment) {
    await db.payment.create({
      data: {
        orderId: pendingOrder.id,
        provider: 'SKIPCASH',
        providerReference: 'sim-seed-pending',
        transactionId: `seed-order-${pendingOrder.id}`,
        paymentStatus: 'PENDING',
        executionMode: 'MOCK',
      },
    });
  }

  let failedOrder = await db.order.findFirst({ where: { auditId: completed.id, leadId: optedInLead.id, productName: 'Extended Audit (seed failed)' } });
  if (!failedOrder) {
    failedOrder = await db.order.create({
      data: {
        auditId: completed.id,
        leadId: optedInLead.id,
        productName: 'Extended Audit (seed failed)',
        amount: 1000,
        currency: 'QAR',
        orderStatus: 'FAILED',
      },
    });
  }

  const failedPayment = await db.payment.findUnique({ where: { providerReference: 'sim-seed-failed' } });
  if (!failedPayment) {
    await db.payment.create({
      data: {
        orderId: failedOrder.id,
        provider: 'SKIPCASH',
        providerReference: 'sim-seed-failed',
        transactionId: `seed-failed-order-${failedOrder.id}`,
        paymentStatus: 'FAILED',
        executionMode: 'MOCK',
        verifiedAt: new Date(),
      },
    });
  }
}

await db.$disconnect();
