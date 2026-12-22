import { afterEach, expect, test, vi } from 'vitest';
import request from 'supertest';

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

function configureMeta() {
  vi.stubEnv('META_WHATSAPP_ACCESS_TOKEN', 'synthetic-meta-access-token');
  vi.stubEnv('META_WHATSAPP_PHONE_NUMBER_ID', '123456789012345');
  vi.stubEnv('META_WHATSAPP_BUSINESS_ACCOUNT_ID', '987654321098765');
  vi.stubEnv('META_WHATSAPP_APP_SECRET', 'synthetic-meta-app-secret');
  vi.stubEnv('META_WHATSAPP_VERIFY_TOKEN', 'synthetic-meta-verify-token');
  vi.stubEnv('META_WHATSAPP_API_VERSION', 'v23.0');
  vi.stubEnv('META_WHATSAPP_TEMPLATE_LANGUAGE', 'en_US');
}

function workflowDb() {
  const savedMessages = [];
  const leads = [{ ...lead }];
  const templates = [
    { name: 'lead_follow_up', language: 'en_US', status: 'APPROVED' },
    { name: 'audit_completed', language: 'en_US', status: 'APPROVED' },
  ];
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
  return { db, savedMessages, leads, templates };
}

function fakeMetaFetch(templates) {
  return vi.fn(async (url, options = {}) => {
    if (String(url).includes('/message_templates?')) {
      return { ok: true, status: 200, json: async () => ({ data: templates }) };
    }
    return {
      ok: true,
      status: 200,
      json: async () => ({ messages: [{ id: 'wamid.synthetic-provider-message-id' }] }),
    };
  });
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

test('new lead notification uses an approved Meta template and records Meta acceptance as QUEUED', async () => {
  configureMeta();
  vi.stubEnv('META_WHATSAPP_NEW_LEAD_TEMPLATE', 'lead_follow_up');
  vi.stubEnv('WHATSAPP_NOTIFY_NEW_LEADS', 'true');
  const { db, savedMessages, templates } = workflowDb();
  const fetch = fakeMetaFetch(templates);
  vi.stubGlobal('fetch', fetch);

  const response = await request(createApp(db))
    .post('/api/leads')
    .send({ auditId: 3, name: lead.name, phoneNumber: lead.phoneNumber, whatsappOptIn: true });

  expect(response.status).toBe(201);
  expect(savedMessages).toHaveLength(1);
  expect(savedMessages[0]).toMatchObject({
    leadId: 5,
    direction: 'OUTBOUND',
    provider: 'META_WHATSAPP',
    providerMessageId: 'wamid.synthetic-provider-message-id',
    messageStatus: 'QUEUED',
    messageTemplate: 'lead_follow_up',
    errorMessage: null,
    isMock: false,
  });
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(JSON.parse(fetch.mock.calls[1][1].body).template.name).toBe('lead_follow_up');
});

test('audit completion notification uses an approved template for business-initiated outreach', async () => {
  configureMeta();
  vi.stubEnv('META_WHATSAPP_AUDIT_COMPLETED_TEMPLATE', 'audit_completed');
  vi.stubEnv('WHATSAPP_NOTIFY_AUDIT_COMPLETED', 'true');
  const { db, savedMessages, templates } = workflowDb();
  const fetch = fakeMetaFetch(templates);
  vi.stubGlobal('fetch', fetch);

  const response = await request(createApp(db))
    .post('/api/audits')
    .send({ url: 'https://example.test' });

  expect(response.status).toBe(201);
  expect(response.body.data.auditStatus).toBe('COMPLETED');
  expect(savedMessages).toHaveLength(1);
  expect(savedMessages[0]).toMatchObject({
    leadId: 4,
    auditId: 3,
    provider: 'META_WHATSAPP',
    messageStatus: 'QUEUED',
    messageTemplate: 'audit_completed',
    direction: 'OUTBOUND',
  });
  expect(JSON.parse(fetch.mock.calls[1][1].body).template).toMatchObject({
    name: 'audit_completed',
    language: { code: 'en_US' },
  });
});

test('an opted-out lead never receives automated notification', async () => {
  configureMeta();
  vi.stubEnv('META_WHATSAPP_NEW_LEAD_TEMPLATE', 'lead_follow_up');
  vi.stubEnv('WHATSAPP_NOTIFY_NEW_LEADS', 'true');
  const { db, savedMessages } = workflowDb();
  db.lead.findMany = async () => [{ ...lead, whatsappOptIn: false, whatsappOptOutAt: new Date() }];
  const fetch = vi.fn();
  vi.stubGlobal('fetch', fetch);

  await request(createApp(db))
    .post('/api/audits')
    .send({ url: 'https://example.test' });

  expect(savedMessages).toHaveLength(0);
  expect(fetch).not.toHaveBeenCalled();
});

test('automation with no configured approved template records a failure instead of sending free-form text', async () => {
  configureMeta();
  vi.stubEnv('WHATSAPP_NOTIFY_NEW_LEADS', 'true');
  const { db, savedMessages } = workflowDb();
  const fetch = vi.fn();
  vi.stubGlobal('fetch', fetch);

  const response = await request(createApp(db))
    .post('/api/leads')
    .send({ auditId: 3, name: lead.name, phoneNumber: lead.phoneNumber, whatsappOptIn: true });

  expect(response.status).toBe(201);
  expect(savedMessages[0]).toMatchObject({
    messageStatus: 'FAILED',
    errorCode: 'TEMPLATE_NOT_CONFIGURED',
    provider: 'META_WHATSAPP',
  });
  expect(fetch).not.toHaveBeenCalled();
});
