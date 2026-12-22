import { test, expect, vi, beforeEach, afterEach } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { signWebhook } from '../src/skipcash.js';

beforeEach(() => { vi.stubEnv('SKIPCASH_MODE', 'LIVE'); vi.stubEnv('SKIPCASH_WEBHOOK_KEY', 'hook'); });
afterEach(() => vi.unstubAllEnvs());

function setup() {
  const payment = { id: 1, orderId: 7, providerReference: 'abc', executionMode: 'LIVE', paymentStatus: 'PENDING', order: { amount: 1000, currency: 'QAR' } };
  const events = new Map();
  const order = { id: 7, amount: 1000, currency: 'QAR', orderStatus: 'PENDING' };
  let orderUpdates = 0;
  const db = {
    payment: {
      findUnique: async ({ where }) => (where.providerReference === 'abc' ? { ...payment } : null),
      updateMany: async ({ where, data }) => {
        if (payment.paymentStatus !== where.paymentStatus) return { count: 0 };
        Object.assign(payment, data);
        return { count: 1 };
      },
    },
    paymentWebhook: {
      findUnique: async ({ where }) => events.get(where.fingerprint) || null,
      create: async ({ data }) => {
        if (events.has(data.fingerprint)) throw Object.assign(new Error('duplicate'), { code: 'P2002' });
        events.set(data.fingerprint, data);
        return data;
      },
    },
    order: { update: async ({ data }) => { orderUpdates += 1; return Object.assign(order, data); } },
    $transaction: (fn) => fn(db),
  };
  const app = createApp(db);
  const post = (body, header = signWebhook(body, 'hook')) => request(app).post('/api/payments/skipcash/webhook').set('Authorization', header).send(body);
  return { payment, order, events, post, getOrderUpdates: () => orderUpdates };
}
const event = { PaymentId: 'abc', Amount: '10.00', StatusId: 2, TransactionId: 'order7', Custom1: null, VisaId: 'v1' };

test('marks PAID once and never downgrades', async () => {
  const { payment, post, getOrderUpdates } = setup();
  expect((await post(event)).body.data.changed).toBe(true);
  expect((await post(event)).body.data.duplicate).toBe(true);
  expect((await post({ ...event, StatusId: 4 })).status).toBe(200);
  expect(payment.paymentStatus).toBe('PAID');
  expect(getOrderUpdates()).toBe(1);
});

test('marks FAILED from a failed status', async () => {
  const { payment, post } = setup();
  await post({ ...event, StatusId: 4 });
  expect(payment.paymentStatus).toBe('FAILED');
});

test('rejects invalid signatures without blocking the later valid event', async () => {
  const { payment, post } = setup();
  expect((await post(event, 'wrong')).status).toBe(401);
  expect((await post(event)).body.data.changed).toBe(true);
  expect(payment.paymentStatus).toBe('PAID');
});

test('rejects amount and transaction mismatches, ignores unknown and pending events', async () => {
  const { payment, events, post } = setup();
  expect((await post({ ...event, Amount: '1.00' })).status).toBe(400);
  expect((await post({ ...event, TransactionId: 'other-order' })).status).toBe(400);
  expect((await post({ ...event, PaymentId: 'other' })).status).toBe(200);
  expect((await post({ ...event, StatusId: 1 })).status).toBe(200);
  expect(events.size).toBeGreaterThan(0);
  expect(payment.paymentStatus).toBe('PENDING');
});

test('uses only signed StatusId and maps cancellation; refund failure is not payment failure', async () => {
  const forgedText = setup();
  expect((await forgedText.post({ ...event, StatusId: 4, Status: 'PAID' })).status).toBe(200);
  expect(forgedText.payment.paymentStatus).toBe('FAILED');

  const cancelled = setup();
  expect((await cancelled.post({ ...event, StatusId: 3 })).body.data.changed).toBe(true);
  expect(cancelled.payment.paymentStatus).toBe('CANCELLED');

  const refundFailure = setup();
  expect((await refundFailure.post({ ...event, StatusId: 8 })).body.data.ignored).toBe(true);
  expect(refundFailure.payment.paymentStatus).toBe('PENDING');

  const unknownStatus = setup();
  expect((await unknownStatus.post({ ...event, StatusId: 9 })).body.data.ignored).toBe(true);
  expect(unknownStatus.payment.paymentStatus).toBe('PENDING');
});

test('rejects a supplied currency mismatch and preserves cancelled terminal state', async () => {
  const mismatch = setup();
  expect((await mismatch.post({ ...event, Currency: 'USD' })).status).toBe(400);
  expect(mismatch.payment.paymentStatus).toBe('PENDING');

  const cancelled = setup();
  await cancelled.post({ ...event, StatusId: 3 });
  await cancelled.post(event);
  expect(cancelled.payment.paymentStatus).toBe('CANCELLED');
});

test('only a previously paid payment can transition to refunded', async () => {
  const payment = setup();
  await payment.post(event);
  const refunded = await payment.post({ ...event, StatusId: 6, VisaId: 'refund-visa' });
  expect(refunded.body.data.changed).toBe(true);
  expect(payment.payment.paymentStatus).toBe('REFUNDED');

  const unpaid = setup();
  const ignored = await unpaid.post({ ...event, StatusId: 6 });
  expect(ignored.body.data.protected).toBe(true);
  expect(unpaid.payment.paymentStatus).toBe('PENDING');
});
