import { afterEach, expect, test, vi } from 'vitest';
import request from 'supertest';

const twilioMocks = vi.hoisted(() => ({
  send: vi.fn(),
  normalize: (value) => typeof value === 'string'
    ? value.trim().replace(/^whatsapp:/i, '').replace(/[()\s.-]/g, '')
    : null,
}));

vi.mock('../src/services/twilioWhatsAppService.js', () => ({
  getTwilioWhatsAppConnectionStatus: vi.fn(),
  listApprovedTwilioTemplates: vi.fn(),
  normalizeTwilioPhoneNumber: twilioMocks.normalize,
  publicMessage: (message) => message,
  recordWhatsAppApiSuccess: vi.fn(async () => {}),
  sendTwilioWhatsAppMessage: twilioMocks.send,
  twilioWhatsAppConfiguration: () => ({ provider: 'TWILIO', configured: true, canSend: true }),
  verifyTwilioWebhookSignature: vi.fn(() => true),
}));

vi.mock('../src/safeFetch.js', () => ({
  safeFetch: vi.fn(async (url) => ({
    finalUrl: url,
    status: 200,
    body: '<html><head><title>Audit test</title></head><body></body></html>',
  })),
  FetchError: class FetchError extends Error {
    constructor(message, status = 500) {
      super(message);
      this.status = status;
    }
  },
}));

import { createApp } from '../src/app.js';

const lead = {
  id: 4,
  auditId: 3,
  name: 'Test Lead',
  phoneNumber: '+97455123456',
  whatsappOptIn: true,
  consentTimestamp: new Date(),
  whatsappOptOutAt: null,
};

function configureTwilio() {
  vi.stubEnv('WHATSAPP_MODE', 'TWILIO');
  vi.stubEnv('TWILIO_ACCOUNT_SID', `AC${'a'.repeat(32)}`);
  vi.stubEnv('TWILIO_AUTH_TOKEN', 'synthetic-twilio-token');
  vi.stubEnv('TWILIO_WHATSAPP_NUMBER', '+15005550006');
  vi.stubEnv('TWILIO_INCOMING_WEBHOOK_URL', 'https://example.test/api/whatsapp/webhook');
  vi.stubEnv('TWILIO_STATUS_CALLBACK_URL', 'https://example.test/api/whatsapp/status');
  vi.stubEnv('WHATSAPP_ADMIN_TOKEN', 'synthetic-whatsapp-administrator-token');
}

function workflowDb() {
  const savedMessages = [];
  const leads = [{ ...lead }];
  let nextLeadId = 5;
  const db = {
    audit: {
      create: async ({ data }) => ({ id: 3, ...data, createdAt: new Date(), updatedAt: new Date() }),
      findUnique: async () => ({ id: 3, auditStatus: 'COMPLETED', websiteUrl: 'https://example.test' }),
    },
    lead: {
      create: async ({ data }) => {
        const saved = { id: nextLeadId++, createdAt: new Date(), updatedAt: new Date(), ...data };
        leads.push(saved);
        return saved;
      },
      findMany: async ({ where = {} } = {}) => leads.filter((item) => (
        (where.auditId == null || item.auditId === where.auditId)
        && (where.whatsappOptIn == null || item.whatsappOptIn === where.whatsappOptIn)
      )),
      findUnique: async () => leads[0],
    },
    message: {
      findUnique: async ({ where }) => savedMessages.find((message) => (
        (where.eventKey && message.eventKey === where.eventKey)
        || (where.messageSid && message.messageSid === where.messageSid)
      )) || null,
      findMany: async () => savedMessages,
      create: async ({ data }) => {
        if (data.eventKey && savedMessages.some((message) => message.eventKey === data.eventKey)) {
          throw Object.assign(new Error('Unique constraint'), { code: 'P2002' });
        }
        const saved = { id: savedMessages.length + 1, createdAt: new Date(), updatedAt: new Date(), ...data };
        savedMessages.push(saved);
        return saved;
      },
      update: async ({ where, data }) => {
        const saved = savedMessages.find((message) => message.id === where.id);
        Object.assign(saved, data, { updatedAt: new Date() });
        return saved;
      },
    },
    whatsAppIntegration: {
      findUnique: async () => ({ id: 1, lastSuccessfulApiRequest: null }),
      upsert: async ({ create, update }) => ({ ...(create || {}), ...(update || {}) }),
    },
    whatsAppMessageStatusHistory: { create: async () => ({}) },
    whatsAppWebhookEvent: { findUnique: async () => null, create: async () => ({}) },
    activity: { create: async () => ({}) },
  };
  return { db, savedMessages, leads };
}

function acceptedMessage(providerMessageId = 'SMsynthetic-message', templateName = null) {
  return {
    provider: 'TWILIO',
    executionMode: 'LIVE',
    phoneNumber: lead.phoneNumber,
    messageBody: '',
    templateName,
    messageStatus: 'QUEUED',
    providerMessageId,
    errorCode: null,
    errorMessage: null,
    isMock: false,
  };
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

test('new lead notification uses the configured Twilio Content SID and records the Twilio SID', async () => {
  configureTwilio();
  vi.stubEnv('TWILIO_NEW_LEAD_CONTENT_SID', `HX${'a'.repeat(32)}`);
  vi.stubEnv('WHATSAPP_NOTIFY_NEW_LEADS', 'true');
  const { db, savedMessages } = workflowDb();
  twilioMocks.send.mockResolvedValue(acceptedMessage('SMnew-lead-message', `HX${'a'.repeat(32)}`));

  const response = await request(createApp(db))
    .post('/api/leads')
    .send({ auditId: 3, name: lead.name, phoneNumber: lead.phoneNumber, whatsappOptIn: true });

  expect(response.status).toBe(201);
  expect(savedMessages).toHaveLength(1);
  expect(savedMessages[0]).toMatchObject({
    leadId: 5,
    direction: 'OUTBOUND',
    provider: 'TWILIO',
    providerMessageId: 'SMnew-lead-message',
    messageSid: 'SMnew-lead-message',
    messageStatus: 'QUEUED',
  });
  expect(twilioMocks.send).toHaveBeenCalledWith(expect.objectContaining({
    phone: lead.phoneNumber,
    contentSid: `HX${'a'.repeat(32)}`,
  }));
});

test('audit completion notification uses its approved Twilio Content SID', async () => {
  configureTwilio();
  vi.stubEnv('TWILIO_AUDIT_COMPLETED_CONTENT_SID', `HX${'b'.repeat(32)}`);
  vi.stubEnv('WHATSAPP_NOTIFY_AUDIT_COMPLETED', 'true');
  const { db, savedMessages } = workflowDb();
  twilioMocks.send.mockResolvedValue(acceptedMessage('SMaudit-message', `HX${'b'.repeat(32)}`));

  const response = await request(createApp(db))
    .post('/api/audits')
    .send({ url: 'https://example.test' });

  expect(response.status).toBe(201);
  expect(savedMessages).toHaveLength(1);
  expect(savedMessages[0]).toMatchObject({
    leadId: 4,
    auditId: 3,
    provider: 'TWILIO',
    messageStatus: 'QUEUED',
    messageTemplate: `HX${'b'.repeat(32)}`,
    direction: 'OUTBOUND',
  });
});

test('an opted-out lead never receives an automated Twilio notification', async () => {
  configureTwilio();
  vi.stubEnv('TWILIO_NEW_LEAD_CONTENT_SID', `HX${'c'.repeat(32)}`);
  vi.stubEnv('WHATSAPP_NOTIFY_NEW_LEADS', 'true');
  const { db, savedMessages } = workflowDb();
  db.lead.findMany = async () => [{ ...lead, whatsappOptIn: false, whatsappOptOutAt: new Date() }];

  await request(createApp(db))
    .post('/api/audits')
    .send({ url: 'https://example.test' });

  expect(savedMessages).toHaveLength(0);
  expect(twilioMocks.send).not.toHaveBeenCalled();
});

test('automation without a configured Content SID records failure and sends nothing', async () => {
  configureTwilio();
  vi.stubEnv('WHATSAPP_NOTIFY_NEW_LEADS', 'true');
  const { db, savedMessages } = workflowDb();

  const response = await request(createApp(db))
    .post('/api/leads')
    .send({ auditId: 3, name: lead.name, phoneNumber: lead.phoneNumber, whatsappOptIn: true });

  expect(response.status).toBe(201);
  expect(savedMessages[0]).toMatchObject({
    messageStatus: 'FAILED',
    errorCode: 'TEMPLATE_NOT_CONFIGURED',
    provider: 'TWILIO',
  });
  expect(twilioMocks.send).not.toHaveBeenCalled();
});
