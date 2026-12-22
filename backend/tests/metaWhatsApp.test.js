import crypto from 'node:crypto';
import { afterEach, expect, test, vi } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import {
  normalizePhoneNumber,
  sendWhatsAppMessage,
  verifyMetaWebhookSignature,
  whatsappConfiguration,
} from '../src/services/metaWhatsAppService.js';

const adminToken = 'a-test-administrator-token-long-enough';
const appSecret = 'test-meta-app-secret';
const providerMessageId = 'wamid.HBgLMTY1MDM4Nzk0MzkVAgASGBQzQTRBNjU5OUFFRTAzODEwMTQ0RgA=';
const lead = {
  id: 2,
  auditId: 7,
  name: 'Test Lead',
  phoneNumber: '+97455123456',
  whatsappOptIn: true,
  consentTimestamp: new Date(),
  whatsappOptOutAt: null,
};

function configureMeta() {
  vi.stubEnv('META_WHATSAPP_ACCESS_TOKEN', 'synthetic-meta-access-token');
  vi.stubEnv('META_WHATSAPP_PHONE_NUMBER_ID', '123456789012345');
  vi.stubEnv('META_WHATSAPP_BUSINESS_ACCOUNT_ID', '987654321098765');
  vi.stubEnv('META_WHATSAPP_APP_SECRET', appSecret);
  vi.stubEnv('META_WHATSAPP_VERIFY_TOKEN', 'synthetic-webhook-verify-token');
  vi.stubEnv('META_WHATSAPP_API_VERSION', 'v23.0');
  vi.stubEnv('WHATSAPP_ADMIN_TOKEN', adminToken);
}

function metaResponse(body, status = 200) {
  return { ok: status >= 200 && status < 300, status, json: async () => body };
}

function fakeDb({ leads: leadRecords = [lead], initialMessages = [] } = {}) {
  const leads = leadRecords.map((item) => ({ ...item }));
  const messages = [...initialMessages];
  const webhookEvents = [];
  const statusHistory = [];
  const integration = { id: 1, lastSuccessfulApiRequest: null };
  const findMatch = (item, where = {}) => Object.entries(where).every(([key, value]) => (
    value && typeof value === 'object' && 'in' in value
      ? value.in.includes(item[key])
      : item[key] === value
  ));
  const uniqueError = () => Object.assign(new Error('Unique constraint'), { code: 'P2002' });
  const db = {
    lead: {
      findUnique: async ({ where }) => leads.find((item) => findMatch(item, where)) || null,
      findMany: async ({ where = {} } = {}) => leads.filter((item) => findMatch(item, where)),
      updateMany: async ({ where, data }) => {
        const found = leads.filter((item) => findMatch(item, where));
        found.forEach((item) => Object.assign(item, data));
        return { count: found.length };
      },
    },
    audit: { findUnique: async () => ({ id: 7, auditStatus: 'COMPLETED', websiteUrl: 'https://example.test' }) },
    message: {
      findUnique: async ({ where }) => messages.find((item) => findMatch(item, where)) || null,
      findMany: async ({ where = {} } = {}) => messages.filter((item) => findMatch(item, where)),
      create: async ({ data }) => {
        if ((data.providerMessageId && messages.some((item) => item.providerMessageId === data.providerMessageId))
          || (data.messageSid && messages.some((item) => item.messageSid === data.messageSid))
          || (data.eventKey && messages.some((item) => item.eventKey === data.eventKey))) throw uniqueError();
        const saved = { id: messages.length + 1, createdAt: new Date(), updatedAt: new Date(), ...data };
        messages.push(saved);
        return saved;
      },
      update: async ({ where, data }) => {
        const found = messages.find((item) => item.id === where.id);
        Object.assign(found, data, { updatedAt: new Date() });
        return found;
      },
      updateMany: async ({ where, data }) => {
        const found = messages.find((item) => findMatch(item, where));
        if (!found) return { count: 0 };
        Object.assign(found, data, { updatedAt: new Date() });
        return { count: 1 };
      },
    },
    whatsAppWebhookEvent: {
      findUnique: async ({ where }) => webhookEvents.find((item) => findMatch(item, where)) || null,
      findMany: async ({ where = {} } = {}) => webhookEvents.filter((item) => findMatch(item, where)),
      create: async ({ data }) => {
        if (webhookEvents.some((item) => item.fingerprint === data.fingerprint)) throw uniqueError();
        const saved = { id: webhookEvents.length + 1, createdAt: new Date(), ...data };
        webhookEvents.push(saved);
        return saved;
      },
      update: async ({ where, data }) => {
        const found = webhookEvents.find((item) => item.id === where.id);
        Object.assign(found, data);
        return found;
      },
    },
    whatsAppMessageStatusHistory: {
      create: async ({ data }) => {
        const saved = { id: statusHistory.length + 1, createdAt: new Date(), ...data };
        statusHistory.push(saved);
        return saved;
      },
    },
    whatsAppIntegration: {
      findUnique: async () => integration,
      upsert: async ({ create, update }) => Object.assign(integration, integration.id ? update : create),
    },
    activity: { create: async () => ({}) },
    $transaction: async (operation) => operation(db),
  };
  return { db, leads, messages, webhookEvents, statusHistory, integration };
}

function signedPayload(payload) {
  const rawBody = Buffer.from(JSON.stringify(payload));
  const signature = `sha256=${crypto.createHmac('sha256', appSecret).update(rawBody).digest('hex')}`;
  return { rawBody, signature };
}

function webhookEnvelope(value) {
  return {
    object: 'whatsapp_business_account',
    entry: [{
      id: '987654321098765',
      changes: [{ field: 'messages', value: { messaging_product: 'whatsapp', metadata: { phone_number_id: '123456789012345' }, ...value } }],
    }],
  };
}

function postWebhook(app, payload, signatureOverride) {
  const { rawBody, signature } = signedPayload(payload);
  return request(app)
    .post('/api/whatsapp/webhook')
    .set('content-type', 'application/json')
    .set('x-hub-signature-256', signatureOverride || signature)
    .send(rawBody.toString('utf8'));
}

function authorize(builder) {
  return builder.set('Authorization', `Bearer ${adminToken}`);
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

test('Meta configuration reports missing variables without exposing credentials', () => {
  const config = whatsappConfiguration({});
  expect(config.canSend).toBe(false);
  expect(config.missing).toContain('META_WHATSAPP_ACCESS_TOKEN');
  expect(JSON.stringify(config)).not.toContain('synthetic');
});

test('normalizes international phone numbers and rejects malformed recipients', () => {
  expect(normalizePhoneNumber('+974 (5512) 3456')).toBe('+97455123456');
  expect(normalizePhoneNumber('97455123456')).toBeNull();
  expect(normalizePhoneNumber('+012345678')).toBeNull();
});

test('sends a text message to the official Graph API and stores the returned message ID', async () => {
  configureMeta();
  const fetch = vi.fn().mockResolvedValue(metaResponse({ messages: [{ id: providerMessageId, message_status: 'accepted' }] }));
  vi.stubGlobal('fetch', fetch);

  const result = await sendWhatsAppMessage({ phone: '+97455123456', message: 'Audit complete' });

  expect(fetch).toHaveBeenCalledOnce();
  expect(fetch.mock.calls[0][0]).toBe('https://graph.facebook.com/v23.0/123456789012345/messages');
  expect(fetch.mock.calls[0][1].headers.Authorization).toBe('Bearer synthetic-meta-access-token');
  expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual({
    messaging_product: 'whatsapp',
    recipient_type: 'individual',
    to: '97455123456',
    type: 'text',
    text: { body: 'Audit complete', preview_url: false },
  });
  expect(result).toMatchObject({
    provider: 'META_WHATSAPP',
    messageStatus: 'QUEUED',
    providerMessageId,
    isMock: false,
  });
});

test('rejects invalid numbers and reports Meta authentication failures without leaking the token', async () => {
  configureMeta();
  const fetch = vi.fn().mockResolvedValue(metaResponse({ error: { code: 190, message: 'Invalid OAuth access token' } }, 401));
  vi.stubGlobal('fetch', fetch);

  expect((await sendWhatsAppMessage({ phone: '5551234', message: 'Hello' })).messageStatus).toBe('FAILED');
  expect(fetch).not.toHaveBeenCalled();
  const result = await sendWhatsAppMessage({ phone: '+97455123456', message: 'Hello' });
  expect(result.messageStatus).toBe('FAILED');
  expect(result.errorCode).toBe('190');
  expect(result.errorMessage).not.toContain('synthetic-meta-access-token');
});

test('maps Meta throttling, empty messages, and network timeouts to safe failures', async () => {
  configureMeta();
  const throttledFetch = vi.fn().mockResolvedValue(metaResponse({
    error: { code: 4, message: 'Application request limit reached' },
  }, 400));
  const throttled = await sendWhatsAppMessage({
    phone: '+97455123456',
    message: 'Hello',
    fetchImpl: throttledFetch,
  });
  expect(throttled).toMatchObject({ messageStatus: 'FAILED', httpStatus: 429, errorCode: '4' });

  const timeoutFetch = vi.fn().mockRejectedValue(Object.assign(new Error('timeout'), { name: 'AbortError' }));
  const timeout = await sendWhatsAppMessage({
    phone: '+97455123456',
    message: 'Hello',
    fetchImpl: timeoutFetch,
  });
  expect(timeout).toMatchObject({ messageStatus: 'FAILED', errorCode: 'TIMEOUT' });

  const invalidMessage = await sendWhatsAppMessage({
    phone: '+97455123456',
    message: '  ',
    fetchImpl: vi.fn(),
  });
  expect(invalidMessage).toMatchObject({ messageStatus: 'FAILED', errorCode: 'INVALID_MESSAGE' });
  expect(throttledFetch).toHaveBeenCalledOnce();
});

test('only sends templates that Meta reports as approved', async () => {
  configureMeta();
  const fetch = vi.fn()
    .mockResolvedValueOnce(metaResponse({ data: [{ name: 'audit_update', language: 'en_US', status: 'APPROVED' }] }))
    .mockResolvedValueOnce(metaResponse({ messages: [{ id: providerMessageId }] }));
  vi.stubGlobal('fetch', fetch);

  const result = await sendWhatsAppMessage({
    phone: '+97455123456',
    templateName: 'audit_update',
    languageCode: 'en_US',
    parameters: ['Amina', 'https://example.test'],
  });

  expect(result.messageStatus).toBe('QUEUED');
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(JSON.parse(fetch.mock.calls[1][1].body).template).toEqual({
    name: 'audit_update',
    language: { code: 'en_US' },
    components: [{
      type: 'body',
      parameters: [{ type: 'text', text: 'Amina' }, { type: 'text', text: 'https://example.test' }],
    }],
  });

  const rejectedFetch = vi.fn().mockResolvedValue(metaResponse({
    data: [{ name: 'audit_update', language: 'en_US', status: 'PENDING' }],
  }));
  vi.stubGlobal('fetch', rejectedFetch);
  const rejected = await sendWhatsAppMessage({
    phone: '+97455123456',
    templateName: 'audit_update',
    languageCode: 'en_US',
  });
  expect(rejected.messageStatus).toBe('FAILED');
  expect(rejectedFetch).toHaveBeenCalledOnce();
});

test('verifies Meta webhook signatures over the raw body', () => {
  const rawBody = Buffer.from('{"object":"whatsapp_business_account"}');
  const signature = `sha256=${crypto.createHmac('sha256', appSecret).update(rawBody).digest('hex')}`;
  expect(verifyMetaWebhookSignature({ rawBody, signature, appSecret })).toBe(true);
  expect(verifyMetaWebhookSignature({ rawBody: Buffer.from('{}'), signature, appSecret })).toBe(false);
  expect(verifyMetaWebhookSignature({ rawBody, signature: 'invalid', appSecret })).toBe(false);
});

test('GET webhook verifies subscription token and returns the challenge', async () => {
  configureMeta();
  const { db } = fakeDb();
  const app = createApp(db);
  const accepted = await request(app)
    .get('/api/whatsapp/webhook')
    .query({ 'hub.mode': 'subscribe', 'hub.verify_token': 'synthetic-webhook-verify-token', 'hub.challenge': 'challenge-123' });
  expect(accepted.status).toBe(200);
  expect(accepted.text).toBe('challenge-123');

  const rejected = await request(app)
    .get('/api/whatsapp/webhook')
    .query({ 'hub.mode': 'subscribe', 'hub.verify_token': 'wrong-token', 'hub.challenge': 'challenge-123' });
  expect(rejected.status).toBe(403);
});

test('rejects unsigned webhooks and stores incoming STOP messages idempotently as opt-outs', async () => {
  configureMeta();
  const { db, leads, messages, webhookEvents } = fakeDb();
  const app = createApp(db);
  const payload = webhookEnvelope({
    messages: [{
      from: '97455123456',
      id: providerMessageId,
      timestamp: String(Math.floor(Date.now() / 1000)),
      type: 'text',
      text: { body: 'STOP' },
    }],
    contacts: [{ wa_id: '97455123456', profile: { name: 'Test Lead' } }],
  });
  expect((await postWebhook(app, payload, 'sha256=invalid')).status).toBe(401);
  expect(messages).toHaveLength(0);

  const first = await postWebhook(app, payload);
  const duplicate = await postWebhook(app, payload);
  expect(first.status, JSON.stringify(first.body)).toBe(200);
  expect(first.body.data.processed).toBe(1);
  expect(duplicate.body.data.duplicates).toBe(1);
  expect(messages).toHaveLength(1);
  expect(messages[0]).toMatchObject({
    direction: 'INBOUND',
    provider: 'META_WHATSAPP',
    providerMessageId,
    phoneNumber: '+97455123456',
    messageBody: 'STOP',
    messageStatus: 'RECEIVED',
  });
  expect(leads[0].whatsappOptIn).toBe(false);
  expect(leads[0].whatsappOptOutAt).toBeInstanceOf(Date);
  expect(webhookEvents).toHaveLength(1);
});

test('updates SENT, DELIVERED, READ and FAILED statuses and persists history', async () => {
  configureMeta();
  const outbound = {
    id: 1,
    providerMessageId,
    messageSid: providerMessageId,
    messageStatus: 'QUEUED',
    direction: 'OUTBOUND',
    errorCode: null,
    errorMessage: null,
  };
  const { db, messages, statusHistory } = fakeDb({ initialMessages: [outbound] });
  const app = createApp(db);
  const sendStatus = (status, errors) => postWebhook(app, webhookEnvelope({
    statuses: [{
      id: providerMessageId,
      status,
      timestamp: String(Math.floor(Date.now() / 1000)),
      recipient_id: '97455123456',
      ...(errors ? { errors } : {}),
    }],
  }));

  for (const status of ['sent', 'delivered', 'read']) {
    const response = await sendStatus(status);
    expect(response.status, JSON.stringify(response.body)).toBe(200);
  }
  expect(messages[0].messageStatus).toBe('READ');
  expect(statusHistory.map((item) => item.status)).toEqual(['SENT', 'DELIVERED', 'READ']);
  await sendStatus('sent');
  expect(messages[0].messageStatus).toBe('READ');

  const failedMessage = {
    id: 2,
    providerMessageId: 'wamid.failed-test',
    messageSid: 'wamid.failed-test',
    messageStatus: 'QUEUED',
    direction: 'OUTBOUND',
    errorCode: null,
    errorMessage: null,
  };
  messages.push(failedMessage);
  await postWebhook(app, webhookEnvelope({
    statuses: [{
      id: failedMessage.providerMessageId,
      status: 'failed',
      timestamp: String(Math.floor(Date.now() / 1000)),
      errors: [{ code: 131047, title: 'Re-engagement message' }],
    }],
  }));
  expect(failedMessage).toMatchObject({ messageStatus: 'FAILED', errorCode: '131047' });
});

test('duplicate signed status callbacks do not create duplicate history entries', async () => {
  configureMeta();
  const outbound = {
    id: 1,
    providerMessageId,
    messageSid: providerMessageId,
    messageStatus: 'QUEUED',
    direction: 'OUTBOUND',
  };
  const { db, statusHistory, webhookEvents } = fakeDb({ initialMessages: [outbound] });
  const app = createApp(db);
  const payload = webhookEnvelope({
    statuses: [{
      id: providerMessageId,
      status: 'sent',
      timestamp: '1766000000',
    }],
  });

  const first = await postWebhook(app, payload);
  const duplicate = await postWebhook(app, payload);

  expect(first.body.data.processed).toBe(1);
  expect(duplicate.body.data.duplicates).toBe(1);
  expect(statusHistory.map((item) => item.status)).toEqual(['SENT']);
  expect(webhookEvents).toHaveLength(1);
});

test('reconciles an early signed status webhook after the send response stores its Meta ID', async () => {
  configureMeta();
  const { db, messages, statusHistory, webhookEvents } = fakeDb({
    initialMessages: [{
      id: 1,
      leadId: 2,
      direction: 'INBOUND',
      createdAt: new Date(Date.now() - 60 * 60 * 1000),
      messageStatus: 'RECEIVED',
    }],
  });
  const app = createApp(db);
  const fetch = vi.fn(async () => {
    const earlyStatus = await postWebhook(app, webhookEnvelope({
      statuses: [{
        id: providerMessageId,
        status: 'delivered',
        timestamp: String(Math.floor(Date.now() / 1000)),
      }],
    }));
    expect(earlyStatus.status).toBe(200);
    expect(earlyStatus.body.data.pendingStatuses).toBe(1);
    return metaResponse({ messages: [{ id: providerMessageId }] });
  });
  vi.stubGlobal('fetch', fetch);

  const response = await authorize(request(app).post('/api/whatsapp/send').send({
    leadId: 2,
    message: 'Your audit is ready',
  }));

  expect(response.status, JSON.stringify(response.body)).toBe(201);
  expect(messages.at(-1)).toMatchObject({
    providerMessageId,
    messageSid: providerMessageId,
    messageStatus: 'DELIVERED',
  });
  expect(statusHistory.map((item) => item.status)).toEqual(['QUEUED', 'DELIVERED']);
  expect(webhookEvents[0].processedAt).toBeInstanceOf(Date);
  const lateSent = await postWebhook(app, webhookEnvelope({
    statuses: [{
      id: providerMessageId,
      status: 'sent',
      timestamp: String(Math.floor(Date.now() / 1000) + 1),
    }],
  }));
  expect(lateSent.status).toBe(200);
  expect(messages.at(-1).messageStatus).toBe('DELIVERED');
});

test('manual text sends require a consented lead and an open 24-hour service window', async () => {
  configureMeta();
  const fetch = vi.fn().mockResolvedValue(metaResponse({ messages: [{ id: providerMessageId }] }));
  vi.stubGlobal('fetch', fetch);
  const { db, messages } = fakeDb({
    initialMessages: [{
      id: 1,
      leadId: 2,
      direction: 'INBOUND',
      createdAt: new Date(Date.now() - 60 * 60 * 1000),
      messageStatus: 'RECEIVED',
    }],
  });
  const app = createApp(db);
  const result = await authorize(request(app).post('/api/whatsapp/send').send({
    leadId: 2,
    message: 'Your audit is ready',
  }));
  expect(result.status, JSON.stringify(result.body)).toBe(201);
  expect(messages.at(-1)).toMatchObject({
    provider: 'META_WHATSAPP',
    providerMessageId,
    messageStatus: 'QUEUED',
    direction: 'OUTBOUND',
  });

  const optedOutDb = fakeDb({ leads: [{ ...lead, whatsappOptIn: false }] });
  const denied = await authorize(request(createApp(optedOutDb.db)).post('/api/whatsapp/send').send({
    leadId: 2,
    message: 'Please respond',
  }));
  expect(denied.status).toBe(403);
});

test('admin history and template endpoints require authorization', async () => {
  configureMeta();
  const { db } = fakeDb();
  const app = createApp(db);
  expect((await request(app).get('/api/whatsapp/messages')).status).toBe(401);
  expect((await request(app).get('/api/whatsapp/templates')).status).toBe(401);
  expect((await authorize(request(app).get('/api/whatsapp/messages'))).status).toBe(200);
});
