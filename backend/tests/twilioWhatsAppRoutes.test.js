import { afterEach, expect, test, vi } from 'vitest';
import request from 'supertest';

const twilioMocks = vi.hoisted(() => ({
  send: vi.fn(),
  verify: vi.fn(),
  status: vi.fn(),
  templates: vi.fn(),
  recordSuccess: vi.fn(async () => {}),
  normalize: (value) => typeof value === 'string'
    ? value.trim().replace(/^whatsapp:/i, '').replace(/[()\s.-]/g, '')
    : null,
}));

vi.mock('../src/services/twilioWhatsAppService.js', () => ({
  getTwilioWhatsAppConnectionStatus: twilioMocks.status,
  listApprovedTwilioTemplates: twilioMocks.templates,
  normalizeTwilioPhoneNumber: twilioMocks.normalize,
  publicMessage: (message) => message,
  recordWhatsAppApiSuccess: twilioMocks.recordSuccess,
  sendTwilioWhatsAppMessage: twilioMocks.send,
  twilioWhatsAppConfiguration: () => ({
    provider: 'TWILIO',
    configured: true,
    canSend: true,
    canReceiveWebhooks: true,
    missing: [],
    invalid: [],
    senderConfigured: true,
  }),
  verifyTwilioWebhookSignature: twilioMocks.verify,
}));

import { createApp } from '../src/app.js';

const adminToken = 'synthetic-twilio-admin-token-long-enough';
const accountSid = `AC${'a'.repeat(32)}`;
const sender = '+15005550006';
const recipient = '+97455123456';
const messageSid = `SM${'b'.repeat(32)}`;
const lead = {
  id: 2,
  auditId: 7,
  name: 'Test Lead',
  phoneNumber: recipient,
  whatsappOptIn: true,
  consentTimestamp: new Date(),
  whatsappOptOutAt: null,
};

function configureTwilio() {
  vi.stubEnv('WHATSAPP_MODE', 'TWILIO');
  vi.stubEnv('WHATSAPP_ADMIN_TOKEN', adminToken);
  vi.stubEnv('TWILIO_ACCOUNT_SID', accountSid);
  vi.stubEnv('TWILIO_AUTH_TOKEN', 'synthetic-twilio-auth-token');
  vi.stubEnv('TWILIO_WHATSAPP_NUMBER', sender);
  vi.stubEnv('TWILIO_INCOMING_WEBHOOK_URL', 'https://example.test/api/whatsapp/webhook');
  vi.stubEnv('TWILIO_STATUS_CALLBACK_URL', 'https://example.test/api/whatsapp/status');
}

function fakeDb(initialMessages = []) {
  const leads = [{ ...lead }];
  const messages = [...initialMessages];
  const events = [];
  const history = [];
  let nextId = messages.length + 1;
  const matches = (item, where = {}) => Object.entries(where).every(([key, value]) => item[key] === value);
  const db = {
    lead: {
      findUnique: async ({ where }) => leads.find((item) => matches(item, where)) || null,
      findMany: async ({ where = {} } = {}) => leads.filter((item) => matches(item, where)),
      updateMany: async ({ where, data }) => {
        const found = leads.filter((item) => matches(item, where));
        found.forEach((item) => Object.assign(item, data));
        return { count: found.length };
      },
    },
    message: {
      findUnique: async ({ where }) => messages.find((item) => matches(item, where)) || null,
      findMany: async ({ where = {} } = {}) => messages.filter((item) => matches(item, where)),
      create: async ({ data }) => {
        const saved = { id: nextId++, createdAt: new Date(), updatedAt: new Date(), ...data };
        messages.push(saved);
        return saved;
      },
      update: async ({ where, data }) => {
        const found = messages.find((item) => matches(item, where));
        Object.assign(found, data, { updatedAt: new Date() });
        return found;
      },
      updateMany: async ({ where, data }) => {
        const found = messages.find((item) => matches(item, where));
        if (!found) return { count: 0 };
        Object.assign(found, data, { updatedAt: new Date() });
        return { count: 1 };
      },
    },
    whatsAppWebhookEvent: {
      findUnique: async ({ where }) => events.find((item) => matches(item, where)) || null,
      findMany: async ({ where = {} } = {}) => events.filter((item) => matches(item, where)),
      create: async ({ data }) => {
        const saved = { id: events.length + 1, createdAt: new Date(), ...data };
        events.push(saved);
        return saved;
      },
      update: async ({ where, data }) => {
        const found = events.find((item) => matches(item, where));
        Object.assign(found, data);
        return found;
      },
    },
    whatsAppMessageStatusHistory: {
      create: async ({ data }) => {
        const saved = { id: history.length + 1, createdAt: new Date(), ...data };
        history.push(saved);
        return saved;
      },
      findMany: async ({ where = {} } = {}) => history.filter((item) => matches(item, where)),
    },
    whatsAppIntegration: {
      findUnique: async () => ({ id: 1, lastSuccessfulApiRequest: null }),
      upsert: async ({ create, update }) => ({ ...(create || {}), ...(update || {}) }),
    },
    activity: { create: async () => ({}) },
    $transaction: async (operation) => operation(db),
  };
  return { db, leads, messages, events, history };
}

function authorized(builder) {
  return builder.set('Authorization', `Bearer ${adminToken}`);
}

function signedForm(builder, body) {
  return builder
    .set('x-twilio-signature', 'valid-signature')
    .type('form')
    .send(body);
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

test('requires a valid signature and persists an incoming Twilio message idempotently', async () => {
  configureTwilio();
  twilioMocks.verify.mockImplementation(({ signature, url }) => (
    signature === 'valid-signature' && url === process.env.TWILIO_INCOMING_WEBHOOK_URL
  ));
  const { db, messages, leads } = fakeDb();
  const app = createApp(db);
  const payload = {
    MessageSid: messageSid,
    AccountSid: accountSid,
    From: `whatsapp:${recipient}`,
    To: `whatsapp:${sender}`,
    Body: 'STOP',
    NumMedia: '0',
  };

  const rejected = await request(app).post('/api/whatsapp/webhook')
    .set('x-twilio-signature', 'invalid')
    .type('form')
    .send(payload);
  expect(rejected.status).toBe(401);

  const accepted = await signedForm(request(app).post('/api/whatsapp/webhook'), payload);
  const duplicate = await signedForm(request(app).post('/api/whatsapp/webhook'), payload);
  expect(accepted.status).toBe(200);
  expect(accepted.text).toContain('<Response>');
  expect(duplicate.status).toBe(200);
  expect(messages).toHaveLength(1);
  expect(messages[0]).toMatchObject({
    provider: 'TWILIO',
    messageSid,
    direction: 'INBOUND',
    messageBody: 'STOP',
  });
  expect(leads[0].whatsappOptIn).toBe(false);
  expect(leads[0].whatsappOptOutSource).toBe('STOP');
});

test('applies signed delivery callbacks once and retains Twilio failures', async () => {
  configureTwilio();
  twilioMocks.verify.mockImplementation(({ signature }) => signature === 'valid-signature');
  const seed = {
    id: 1,
    messageSid,
    providerMessageId: messageSid,
    direction: 'OUTBOUND',
    phoneNumber: recipient,
    messageStatus: 'SENT',
  };
  const { db, messages, history } = fakeDb([seed]);
  const app = createApp(db);

  const delivered = await signedForm(request(app).post('/api/whatsapp/status'), {
    MessageSid: messageSid,
    AccountSid: accountSid,
    MessageStatus: 'delivered',
    From: `whatsapp:${sender}`,
    To: `whatsapp:${recipient}`,
  });
  const repeated = await signedForm(request(app).post('/api/whatsapp/status'), {
    MessageSid: messageSid,
    AccountSid: accountSid,
    MessageStatus: 'delivered',
    From: `whatsapp:${sender}`,
    To: `whatsapp:${recipient}`,
  });
  expect(delivered.status).toBe(200);
  expect(messages[0].messageStatus).toBe('DELIVERED');
  expect(history.filter((entry) => entry.status === 'DELIVERED')).toHaveLength(1);
  expect(repeated.body.data.duplicates).toBe(1);
});

test('stores failure callback details and rejects a callback for another Twilio account', async () => {
  configureTwilio();
  twilioMocks.verify.mockImplementation(({ signature }) => signature === 'valid-signature');
  const seed = {
    id: 1,
    messageSid,
    providerMessageId: messageSid,
    direction: 'OUTBOUND',
    phoneNumber: recipient,
    messageStatus: 'SENT',
  };
  const { db, messages, history } = fakeDb([seed]);
  const app = createApp(db);
  const wrongAccount = await signedForm(request(app).post('/api/whatsapp/status'), {
    MessageSid: messageSid,
    AccountSid: `AC${'f'.repeat(32)}`,
    MessageStatus: 'failed',
    From: `whatsapp:${sender}`,
    To: `whatsapp:${recipient}`,
  });
  expect(wrongAccount.status).toBe(403);
  const wrongRecipient = await signedForm(request(app).post('/api/whatsapp/status'), {
    MessageSid: messageSid,
    AccountSid: accountSid,
    MessageStatus: 'failed',
    From: `whatsapp:${sender}`,
    To: 'whatsapp:+97455120000',
  });
  expect(wrongRecipient.status).toBe(403);

  const failed = await signedForm(request(app).post('/api/whatsapp/status'), {
    MessageSid: messageSid,
    AccountSid: accountSid,
    MessageStatus: 'failed',
    ErrorCode: '63016',
    ErrorMessage: 'Outside customer service window',
    From: `whatsapp:${sender}`,
    To: `whatsapp:${recipient}`,
  });
  expect(failed.status).toBe(200);
  expect(messages[0]).toMatchObject({
    messageStatus: 'FAILED',
    errorCode: '63016',
    errorMessage: 'Outside customer service window',
  });
  expect(history).toContainEqual(expect.objectContaining({ status: 'FAILED', errorCode: '63016' }));
});

test('records accepted Twilio message IDs for a consented lead using an approved template', async () => {
  configureTwilio();
  const providerId = `SM${'c'.repeat(32)}`;
  twilioMocks.send.mockResolvedValue({
    provider: 'TWILIO',
    phoneNumber: recipient,
    messageBody: 'Hello',
    templateName: null,
    messageStatus: 'QUEUED',
    providerMessageId: providerId,
    errorCode: null,
    errorMessage: null,
    isMock: false,
  });
  const { db, messages } = fakeDb();
  const app = createApp(db);
  const response = await authorized(request(app).post('/api/whatsapp/send'))
    .send({ leadId: lead.id, phone: recipient, templateName: `HX${'d'.repeat(32)}` });

  expect(response.status).toBe(201);
  expect(twilioMocks.send).toHaveBeenCalledWith(expect.objectContaining({
    phone: recipient,
    templateName: `HX${'d'.repeat(32)}`,
  }));
  expect(messages[0]).toMatchObject({
    provider: 'TWILIO',
    messageSid: providerId,
    messageStatus: 'QUEUED',
  });
});

test('blocks free-form Twilio messages outside the customer-service window', async () => {
  configureTwilio();
  const { db, messages } = fakeDb();
  const response = await authorized(request(createApp(db)).post('/api/whatsapp/send'))
    .send({ leadId: lead.id, phone: recipient, message: 'Hello' });

  expect(response.status).toBe(400);
  expect(response.body.message).toMatch(/template/i);
  expect(twilioMocks.send).not.toHaveBeenCalled();
  expect(messages[0]).toMatchObject({ provider: 'TWILIO', messageStatus: 'FAILED', errorCode: 'TEMPLATE_REQUIRED' });
});

test('refuses to send a template to a lead without active WhatsApp consent', async () => {
  configureTwilio();
  const { db, leads } = fakeDb();
  leads[0].whatsappOptIn = false;
  leads[0].whatsappOptOutAt = new Date();
  const response = await authorized(request(createApp(db)).post('/api/whatsapp/send'))
    .send({ leadId: lead.id, phone: recipient, templateName: `HX${'e'.repeat(32)}` });

  expect(response.status).toBe(403);
  expect(twilioMocks.send).not.toHaveBeenCalled();
});
