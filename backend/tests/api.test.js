import { afterEach, test, expect, vi } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { sign } from '../src/simulator.js';

function fakeDb() {
  const payment = { id: 1, orderId: 1, paymentStatus: 'PENDING', order: { amount: 1000, currency: 'QAR' } };
  const db = {
    lead: { findUnique: async () => ({ id: 1, auditId: 1, emailOptIn: false }) },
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
    .send({ auditId: 1, name: 'Test Lead', email: 'lead@example.test', emailOptIn: true });
  expect(response.status).toBe(401);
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
