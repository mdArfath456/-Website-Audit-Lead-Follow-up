import { afterEach, test, expect, vi } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { sign } from '../src/simulator.js';

function fakeDb() {
  const payment = { id: 1, orderId: 1, paymentStatus: 'PENDING', order: { amount: 1000, currency: 'QAR' } };
  const db = {
    lead: { findUnique: async () => ({ id: 1, auditId: 1, whatsappOptIn: false }) },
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

test('rejects WhatsApp sending without consent', async () => {
  vi.stubEnv('WHATSAPP_MODE', 'MOCK');
  vi.stubEnv('WHATSAPP_ADMIN_TOKEN', 'a-test-administrator-token-long-enough');
  const res = await request(createApp(fakeDb().db))
    .post('/api/whatsapp/send')
    .set('Authorization', 'Bearer a-test-administrator-token-long-enough')
    .send({ leadId: 1, message: 'Test message' });
  expect(res.status).toBe(403);
});

afterEach(() => vi.unstubAllEnvs());

test('retrieves lead detail and masks the phone number', async () => {
  const lead = { id: 1, auditId: 1, name: 'Test Lead', phoneNumber: '+97455123456', whatsappOptIn: true, audit: { id: 1 }, messages: [], orders: [] };
  const db = { lead: { findUnique: async () => lead } };
  const res = await request(createApp(db)).get('/api/leads/1');
  expect(res.status).toBe(200);
  expect(res.body.data.phoneNumber).toBe('****3456');
});

test('retrieves audit detail and masks associated WhatsApp message numbers', async () => {
  const audit = {
    id: 1,
    websiteUrl: 'https://example.com',
    leads: [],
    messages: [{ id: 1, recipient: '+97455123456', phoneNumber: '+97455123456', messageStatus: 'QUEUED' }],
  };
  const db = { audit: { findUnique: async () => audit } };
  const response = await request(createApp(db)).get('/api/audits/1');
  expect(response.status).toBe(200);
  expect(response.body.data.messages[0].phoneNumber).toBe('****3456');
});

test('webhook checks signature and amount, ignores duplicates and downgrades', async () => {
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
