import { test, expect, vi, beforeEach, afterEach } from 'vitest';
import request from 'supertest';
import crypto from 'node:crypto';
import { createApp } from '../src/app.js';
import { createPayment, parsePaymentResponse, buildPaymentRequest, signWebhook, skipCashEnvironment, validateSkipCashEnvironment } from '../src/skipcash.js';

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});
beforeEach(() => {
  vi.stubEnv('SKIPCASH_MODE', 'SIMULATED');
  vi.stubEnv('SKIPCASH_ENVIRONMENT', 'simulated');
});
const order = { id: 7, amount: 1000, currency: 'QAR', payments: [], lead: { name: 'Test User', phoneNumber: '+97455123456' } };

test('the server controls the price', async () => {
  vi.stubEnv('EXTENDED_AUDIT_PRICE', '1');
  vi.stubEnv('EXTENDED_AUDIT_CURRENCY', 'USD');
  const create = vi.fn(async ({ data }) => data);
  const db = { audit: { findUnique: async () => ({ id: 1 }) }, order: { create } };
  const res = await request(createApp(db)).post('/api/orders').send({ auditId: 1, amount: 1, currency: 'USD' });
  expect(res.body.data).toMatchObject({ amount: 1000, currency: 'QAR' });
});

test('simulated initiation saves a reference', async () => {
  const upsert = vi.fn(async ({ create }) => create);
  const db = { order: { findUnique: async () => order }, payment: { upsert } };
  const res = await request(createApp(db)).post('/api/payments/skipcash/initiate').send({ orderId: 7 });
  expect(res.body.data).toMatchObject({ providerReference: 'sim-order-7', executionMode: 'MOCK' });
});

test('missing keys never call the provider', async () => {
  vi.stubEnv('SKIPCASH_ENVIRONMENT', 'sandbox');
  vi.stubEnv('SKIPCASH_KEY_ID', '');
  vi.stubEnv('SKIPCASH_SECRET_KEY', '');
  vi.stubEnv('SKIPCASH_KEY_SECRET', '');
  vi.stubEnv('SKIPCASH_CLIENT_ID', '');
  const fetchFn = vi.fn();
  await expect(createPayment(order, order.lead, { fetchFn })).rejects.toMatchObject({ status: 503 });
  expect(fetchFn).not.toHaveBeenCalled();
});

test('signs the request and calls the sandbox', async () => {
  vi.stubEnv('SKIPCASH_ENVIRONMENT', 'sandbox');
  vi.stubEnv('SKIPCASH_KEY_ID', 'key');
  vi.stubEnv('SKIPCASH_SECRET_KEY', '');
  vi.stubEnv('SKIPCASH_KEY_SECRET', 'secret');
  vi.stubEnv('SKIPCASH_CLIENT_ID', 'client');
  vi.stubEnv('SKIPCASH_SANDBOX_URL', 'https://skipcashtest.azurewebsites.net');
  vi.stubEnv('SKIPCASH_RETURN_URL', 'https://frontend.test/payment/result');
  const fetchFn = vi.fn(async () => ({ ok: true, json: async () => ({ resultObj: { id: 'abc', payUrl: 'https://skipcashtest.azurewebsites.net/pay/abc', amount: '10.00', currency: 'QAR' } }) }));
  await createPayment(order, order.lead, { fetchFn });
  const [url, options] = fetchFn.mock.calls[0];
  const p = JSON.parse(options.body);
  const text = `Uid=${p.Uid},KeyId=key,Amount=10.00,FirstName=Test,LastName=User,Phone=+97455123456,Email=97455123456@example.com,TransactionId=order7,Custom1=order7`;
  expect(url).toBe('https://skipcashtest.azurewebsites.net/api/v1/payments');
  expect(options.headers.Authorization).toBe(crypto.createHmac('sha256', 'secret').update(text).digest('base64'));
  expect(options.headers['Content-Type']).toBe('application/json');
  expect(p.Amount).toBe('10.00');
  expect(p.returnUrl).toContain('orderId=7');
  expect(p).not.toHaveProperty('Street');
});

test('builds the request and rejects a provider error', () => {
  expect(buildPaymentRequest(order, order.lead, {})).toMatchObject({ Amount: '10.00', TransactionId: 'order7' });
  expect(() => parsePaymentResponse({ hasError: true })).toThrow();
  expect(() => parsePaymentResponse({ resultObj: { id: 'x', payUrl: 'https://attacker.test/pay' } })).toThrow();
  expect(() => parsePaymentResponse({ resultObj: { id: 'x', payUrl: 'https://skipcashtest.azurewebsites.net/pay/x', amount: '9.00', currency: 'QAR' } })).toThrow();
  expect(() => parsePaymentResponse({ resultObj: { id: 'x', payUrl: 'https://skipcashtest.azurewebsites.net/pay/x', amount: '10.00', currency: 'USD' } })).toThrow();
});

test('rejects credentials configured for the wrong environment endpoint', () => {
  expect(validateSkipCashEnvironment({
    SKIPCASH_ENVIRONMENT: 'sandbox',
    SKIPCASH_KEY_ID: 'key',
    SKIPCASH_SECRET_KEY: 'secret',
    SKIPCASH_CLIENT_ID: 'client',
    SKIPCASH_SANDBOX_URL: 'https://api.skipcash.app',
  })).toContain('SKIPCASH_SANDBOX_URL must use https://skipcashtest.azurewebsites.net');
});

test('explicit environment selection takes precedence over legacy mode', () => {
  expect(skipCashEnvironment({ SKIPCASH_ENVIRONMENT: 'sandbox', SKIPCASH_MODE: 'SIMULATED' })).toBe('sandbox');
  expect(skipCashEnvironment({ SKIPCASH_ENVIRONMENT: 'simulated', SKIPCASH_MODE: 'LIVE' })).toBe('simulated');
});

test('webhook signature uses the documented field order and excludes null optionals', () => {
  const body = { PaymentId: 'p-1', Amount: '10.00', StatusId: 2, TransactionId: 'o-1', Custom1: null, VisaId: 'visa-1' };
  const text = 'PaymentId=p-1,Amount=10.00,StatusId=2,TransactionId=o-1,VisaId=visa-1';
  expect(signWebhook(body, 'hook-secret')).toBe(
    crypto.createHmac('sha256', 'hook-secret').update(text).digest('base64'),
  );
});

test('maps provider errors and timeouts to a safe integration error', async () => {
  vi.stubEnv('SKIPCASH_ENVIRONMENT', 'sandbox');
  vi.stubEnv('SKIPCASH_KEY_ID', 'key');
  vi.stubEnv('SKIPCASH_SECRET_KEY', 'secret');
  vi.stubEnv('SKIPCASH_KEY_SECRET', '');
  vi.stubEnv('SKIPCASH_CLIENT_ID', 'client');
  const fetchFn = vi.fn(async () => ({ ok: false, status: 401 }));
  await expect(createPayment(order, order.lead, { fetchFn })).rejects.toMatchObject({
    status: 502,
    message: 'SkipCash rejected the payment request (HTTP 401)',
  });
  const timeoutFetch = vi.fn(async () => { throw new Error('timeout'); });
  await expect(createPayment(order, order.lead, { fetchFn: timeoutFetch })).rejects.toMatchObject({ status: 502 });
});

test('creates one fixed-price payment session and returns the saved checkout URL', async () => {
  vi.stubEnv('SKIPCASH_ENVIRONMENT', 'sandbox');
  vi.stubEnv('SKIPCASH_MODE', 'SIMULATED');
  vi.stubEnv('SKIPCASH_KEY_ID', 'key');
  vi.stubEnv('SKIPCASH_SECRET_KEY', 'secret');
  vi.stubEnv('SKIPCASH_KEY_SECRET', '');
  vi.stubEnv('SKIPCASH_CLIENT_ID', 'client');
  vi.stubEnv('SKIPCASH_SANDBOX_URL', 'https://skipcashtest.azurewebsites.net');
  vi.stubEnv('SKIPCASH_RETURN_URL', 'https://frontend.test/payment/result');
  let savedPayment = null;
  const providerFetch = vi.fn(async (_url, options) => {
    const sent = JSON.parse(options.body);
    expect(sent.Amount).toBe('10.00');
    expect(sent.TransactionId).toMatch(/^o7-/);
    return {
      ok: true,
      json: async () => ({
        resultObj: {
          id: 'provider-id',
          payUrl: 'https://skipcashtest.azurewebsites.net/pay/provider-id',
          amount: '10.00',
          currency: 'QAR',
        },
      }),
    };
  });
  vi.stubGlobal('fetch', providerFetch);
  const db = {
    order: {
      findUnique: async () => ({ ...order, amount: 1000, currency: 'QAR', payments: savedPayment ? [savedPayment] : [] }),
      update: vi.fn(),
    },
    paymentCreationLock: {
      deleteMany: vi.fn(async () => ({ count: 0 })),
      create: vi.fn(async () => ({})),
    },
    payment: {
      create: async ({ data }) => {
        savedPayment = { id: 8, paymentStatus: 'PENDING', ...data };
        return savedPayment;
      },
    },
  };
  const app = createApp(db);
  const body = { orderId: 7, firstName: 'Test', lastName: 'Customer', email: 'test@example.com', phoneNumber: '+97455123456', amount: 1, currency: 'USD' };
  const first = await request(app).post('/api/payments/skipcash/create').send(body);
  expect(first.status).toBe(201);
  expect(first.body.data).toMatchObject({
    paymentStatus: 'PENDING',
    checkoutUrl: 'https://skipcashtest.azurewebsites.net/pay/provider-id',
    transactionId: expect.stringMatching(/^o7-/),
  });
  expect(providerFetch).toHaveBeenCalledTimes(1);
  const duplicate = await request(app).post('/api/payments/skipcash/create').send(body);
  expect(duplicate.status).toBe(200);
  expect(providerFetch).toHaveBeenCalledTimes(1);
});

test('rejects invalid customer fields and orders outside the fixed QAR price', async () => {
  const storedOrders = [
    { ...order, amount: 900, currency: 'QAR', payments: [] },
    { ...order, amount: 1000, currency: 'USD', payments: [] },
  ];
  const db = {
    order: { findUnique: async () => storedOrders.shift() },
    payment: { create: vi.fn() },
  };
  const app = createApp(db);
  const invalidCustomer = await request(app).post('/api/payments/skipcash/create').send({ orderId: 7, email: 'bad' });
  expect(invalidCustomer.status).toBe(400);
  const wrongStoredAmount = await request(app).post('/api/payments/skipcash/create').send({
    orderId: 7, firstName: 'Test', lastName: 'User', email: 'test@example.com', phoneNumber: '+97455123456',
  });
  expect(wrongStoredAmount.status).toBe(400);
  const wrongStoredCurrency = await request(app).post('/api/payments/skipcash/create').send({
    orderId: 7, firstName: 'Test', lastName: 'User', email: 'test@example.com', phoneNumber: '+97455123456',
  });
  expect(wrongStoredCurrency.status).toBe(400);
  expect(db.payment.create).not.toHaveBeenCalled();
});

test('concurrent payment creation requests reserve only one provider session', async () => {
  vi.stubEnv('SKIPCASH_ENVIRONMENT', 'sandbox');
  vi.stubEnv('SKIPCASH_MODE', 'SIMULATED');
  vi.stubEnv('SKIPCASH_KEY_ID', 'key');
  vi.stubEnv('SKIPCASH_SECRET_KEY', 'secret');
  vi.stubEnv('SKIPCASH_CLIENT_ID', 'client');
  vi.stubEnv('SKIPCASH_SANDBOX_URL', 'https://skipcashtest.azurewebsites.net');
  let releaseProvider;
  let providerStarted;
  const started = new Promise((resolve) => { providerStarted = resolve; });
  const waitForProvider = new Promise((resolve) => { releaseProvider = resolve; });
  const providerFetch = vi.fn(async () => {
    providerStarted();
    await waitForProvider;
    return {
      ok: true,
      json: async () => ({
        resultObj: { id: 'provider-id', payUrl: 'https://skipcashtest.azurewebsites.net/pay/provider-id' },
      }),
    };
  });
  vi.stubGlobal('fetch', providerFetch);
  let reserved = false;
  let savedPayment = null;
  const db = {
    order: {
      findUnique: async () => ({ ...order, amount: 1000, currency: 'QAR', payments: savedPayment ? [savedPayment] : [] }),
      update: vi.fn(),
    },
    paymentCreationLock: {
      deleteMany: async ({ where }) => {
        if (!where.createdAt) reserved = false;
        return { count: 0 };
      },
      create: async () => {
        if (reserved) throw Object.assign(new Error('duplicate reservation'), { code: 'P2002' });
        reserved = true;
      },
    },
    payment: {
      create: async ({ data }) => {
        savedPayment = { id: 8, paymentStatus: 'PENDING', ...data };
        return savedPayment;
      },
    },
  };
  const app = createApp(db);
  const body = { orderId: 7, firstName: 'Test', lastName: 'Customer', email: 'test@example.com', phoneNumber: '+97455123456' };
  const firstRequest = request(app).post('/api/payments/skipcash/create').send(body).then((response) => response);
  await started;
  const concurrent = await request(app).post('/api/payments/skipcash/create').send(body);
  releaseProvider();
  const first = await firstRequest;
  expect(concurrent.status).toBe(409);
  expect(first.status).toBe(201);
  expect(providerFetch).toHaveBeenCalledTimes(1);
});

test('payment verification endpoint only reports backend-recorded confirmation', async () => {
  const payment = { paymentStatus: 'PENDING', verifiedAt: null, executionMode: 'LIVE' };
  const db = {
    order: { findUnique: async () => ({ ...order, orderStatus: 'PENDING', payments: [payment] }) },
  };
  const result = await request(createApp(db)).post('/api/payments/skipcash/verify').send({ orderId: 7 });
  expect(result.status).toBe(200);
  expect(result.body.data).toMatchObject({
    changed: false,
    paymentStatus: 'PENDING',
    verifiedAt: null,
    confirmationSource: 'SIGNED_WEBHOOK',
  });
});
