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

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

test('health endpoint is public and returns the deployment health response', async () => {
  const response = await request(createApp({})).get('/health');

  expect(response.status).toBe(200);
  expect(response.body).toEqual({ success: true, message: 'Backend is running' });
});

test('CORS allows the configured frontend and development origins without allowing other origins', async () => {
  vi.stubEnv('FRONTEND_URL', 'https://website-audit-lead-follow-up.vercel.app/');
  const app = createApp({});
  const preflight = (origin) => request(app).options('/api/audits')
    .set('Origin', origin)
    .set('Access-Control-Request-Method', 'GET')
    .set('Access-Control-Request-Headers', 'authorization');

  const productionOrigin = await preflight('https://website-audit-lead-follow-up.vercel.app');
  expect(productionOrigin.status).toBe(204);
  expect(productionOrigin.headers['access-control-allow-origin']).toBe('https://website-audit-lead-follow-up.vercel.app');
  expect(productionOrigin.headers['access-control-allow-headers']).toContain('authorization');

  const developmentOrigin = await preflight('http://localhost:5173');
  expect(developmentOrigin.headers['access-control-allow-origin']).toBe('http://localhost:5173');

  const untrustedOrigin = await preflight('https://untrusted.example');
  expect(untrustedOrigin.headers['access-control-allow-origin']).toBeUndefined();
});

test('database schema errors are logged, return a safe service error, and retain allowed CORS headers', async () => {
  vi.stubEnv('FRONTEND_URL', 'https://website-audit-lead-follow-up.vercel.app');
  const error = Object.assign(new Error('The table `main.Audit` does not exist'), { code: 'P2021' });
  const log = vi.spyOn(console, 'error').mockImplementation(() => {});
  const response = await request(createApp({
    audit: { findMany: async () => { throw error; } },
  })).get('/api/audits').set('Origin', 'https://website-audit-lead-follow-up.vercel.app');

  expect(response.status).toBe(503);
  expect(response.body).toEqual({ success: false, message: 'Database unavailable or schema is not up to date' });
  expect(response.text).not.toContain('main.Audit');
  expect(response.headers['access-control-allow-origin']).toBe('https://website-audit-lead-follow-up.vercel.app');
  expect(log).toHaveBeenCalledWith('Request failed', expect.objectContaining({
    path: '/api/audits',
    errorCode: 'P2021',
    errorMessage: error.message,
  }));
});

test('existing audit list route remains available', async () => {
  const audits = [{ id: 1, websiteUrl: 'https://example.test', auditStatus: 'COMPLETED' }];
  const response = await request(createApp({
    audit: { findMany: async () => audits },
  })).get('/api/audits');

  expect(response.status).toBe(200);
  expect(response.body.data).toEqual(audits);
});

test('audit, order, activity, and lead list endpoints return successfully', async () => {
  vi.stubEnv('FRONTEND_URL', 'https://website-audit-lead-follow-up.vercel.app');
  const emptyList = async () => [];
  const app = createApp({
    audit: { findMany: emptyList },
    lead: { findMany: emptyList },
    emailMessage: { findMany: emptyList },
    order: { findMany: emptyList },
    payment: { findMany: emptyList },
  });

  for (const path of ['/api/audits', '/api/orders', '/api/activity', '/api/leads']) {
    const response = await request(app).get(path).set('Origin', 'https://website-audit-lead-follow-up.vercel.app');
    expect(response.status, path).toBe(200);
    expect(response.headers['access-control-allow-origin'], path).toBe('https://website-audit-lead-follow-up.vercel.app');
    expect(response.body.data, path).toEqual([]);
  }
});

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
