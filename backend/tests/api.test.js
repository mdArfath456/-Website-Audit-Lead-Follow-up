import { afterEach, test, expect, vi } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { sign } from '../src/simulator.js';

function fakeDb() {
  const payment = { id: 1, orderId: 1, paymentStatus: 'PENDING', order: { amount: 1000, currency: 'QAR' } };
  const db = {
    lead: { findUnique: async () => ({ id: 1, auditId: 1, emailConsent: false }) },
    payment: {
      findUnique: async () => ({ ...payment }),
      updateMany: async ({ data }) => {
        if (payment.paymentStatus !== 'PENDING') return { count: 0 };
        Object.assign(payment, data);
        return { count: 1 };
      },
    },
    order: { update: async () => {} },
    $transaction: (fn) => fn(db),
  };
  return { db, payment };
}

afterEach(() => vi.unstubAllEnvs());

test('retrieves lead detail and masks the phone number', async () => {
  const lead = { id: 1, auditId: 1, name: 'Test Lead', phoneNumber: '+97455123456', email: 'lead@example.test', audit: { id: 1 }, orders: [] };
  const db = { lead: { findUnique: async () => lead } };
  const res = await request(createApp(db)).get('/api/leads/1');
  expect(res.status).toBe(200);
  expect(res.body.data.phoneNumber).toBe('****3456');
  expect(res.body.data.email).toBe('l***@example.test');
});

test('retrieves audit detail and associated lead information', async () => {
  const audit = {
    id: 1,
    websiteUrl: 'https://example.com',
    leads: [{ id: 1, email: 'lead@example.test' }],
    orders: [],
  };
  const db = { audit: { findUnique: async () => audit } };
  const response = await request(createApp(db)).get('/api/audits/1');
  expect(response.status).toBe(200);
  expect(response.body.data.leads[0].email).toBe('l***@example.test');
});

test('requires email administrator authorization to record email opt-in', async () => {
  vi.stubEnv('EMAIL_ADMIN_TOKEN', 'synthetic-email-administrator-token-long-enough');
  const response = await request(createApp({})).post('/api/leads')
    .send({ auditId: 1, name: 'Test Lead', email: 'lead@example.test', emailConsent: true });
  expect(response.status).toBe(401);
});

test('new leads do not receive email consent unless explicitly opted in', async () => {
  let createdLead;
  const app = createApp({
    audit: { findUnique: async () => ({ id: 1 }) },
    lead: {
      create: async ({ data }) => {
        createdLead = data;
        return { id: 7, ...data };
      },
    },
  });
  const response = await request(app).post('/api/leads')
    .send({ auditId: 1, name: 'Test Lead', email: 'lead@example.test' });

  expect(response.status).toBe(201);
  expect(createdLead.emailConsent).toBe(false);
  expect(createdLead.emailConsentAt).toBeNull();
});

test('records email consent only after an authorized explicit opt-in', async () => {
  vi.stubEnv('EMAIL_ADMIN_TOKEN', 'synthetic-email-administrator-token-long-enough');
  let createdLead;
  const app = createApp({
    audit: { findUnique: async () => ({ id: 1 }) },
    lead: {
      create: async ({ data }) => {
        createdLead = data;
        return { id: 8, ...data };
      },
    },
  });
  const response = await request(app).post('/api/leads')
    .set('Authorization', 'Bearer synthetic-email-administrator-token-long-enough')
    .send({ auditId: 1, name: 'Consented Lead', email: 'lead@example.test', emailConsent: true });

  expect(response.status).toBe(201);
  expect(createdLead.emailConsent).toBe(true);
  expect(createdLead.emailConsentAt).toBeInstanceOf(Date);
});

test('webhook checks signature and amount, ignores duplicates and downgrades', async () => {
  vi.stubEnv('SKIPCASH_ENVIRONMENT', 'simulated');
  const { db, payment } = fakeDb();
  const app = createApp(db);
  const post = (event, signature = sign(event)) =>
    request(app).post('/api/payments/skipcash/webhook').set('x-simulated-signature', signature).send(event);
  const paid = { reference: 'sim-1', status: 'PAID', amount: 1000, currency: 'QAR' };
  expect((await post(paid, 'bad')).status).toBe(401);
  expect((await post({ ...paid, amount: 1 })).status).toBe(400);
  expect((await post(paid)).body.data.changed).toBe(true);
  expect((await post(paid)).body.data.changed).toBe(false);
  expect((await post({ ...paid, status: 'FAILED' })).body.data.changed).toBe(false);
  expect(payment.paymentStatus).toBe('PAID');
});
