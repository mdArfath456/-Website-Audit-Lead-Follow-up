import { afterEach, expect, test, vi } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { createUnsubscribeUrl } from '../src/services/emailTemplates.js';

const adminToken = 'synthetic-email-administrator-token-long-enough';
const consentedLead = {
  id: 2,
  auditId: 7,
  name: 'Test Lead',
  email: 'lead@example.test',
  emailOptIn: true,
  emailConsentTimestamp: new Date('2026-01-01T00:00:00Z'),
  emailOptOutAt: null,
  audit: { websiteUrl: 'https://example.test' },
};

function fakeDb(initialLead = consentedLead) {
  const lead = { ...initialLead };
  const records = [];
  let nextId = 1;
  const db = {
    lead: {
      findUnique: async () => ({ ...lead }),
      findMany: async () => [{ ...lead }],
      update: async ({ data }) => Object.assign(lead, data),
      updateMany: async ({ where, data }) => {
        if (where.id !== lead.id || where.emailOptIn !== lead.emailOptIn) return { count: 0 };
        Object.assign(lead, data);
        return { count: 1 };
      },
    },
    $queryRaw: async (query) => query.values?.[0]?.toLowerCase() === lead.email?.toLowerCase()
      ? [{ ...lead }]
      : [],
    emailMessage: {
      create: async ({ data }) => {
        const saved = { id: nextId++, createdAt: new Date(), updatedAt: new Date(), ...data };
        records.push(saved);
        return saved;
      },
      update: async ({ where, data }) => {
        const saved = records.find((item) => item.id === where.id);
        Object.assign(saved, data, { updatedAt: new Date() });
        return saved;
      },
      findUnique: async ({ where }) => records.find((item) => item.id === where.id) || null,
      findMany: async ({ skip = 0, take = 20 } = {}) => records.slice(skip, skip + take).reverse(),
      count: async () => records.length,
    },
  };
  return { db, lead, records };
}

function authorized(builder) {
  return builder.set('Authorization', `Bearer ${adminToken}`);
}

function setup(initialLead, appOptions = {}) {
  vi.stubEnv('EMAIL_ADMIN_TOKEN', adminToken);
  vi.stubEnv('EMAIL_UNSUBSCRIBE_SECRET', 'synthetic-unsubscribe-secret-32-chars-minimum');
  vi.stubEnv('BACKEND_URL', 'https://backend.example.test');
  const fake = fakeDb(initialLead);
  const sendEmail = vi.fn(async () => ({ messageId: '<accepted@example.test>' }));
  const verifyEmailConnection = vi.fn(async () => ({ connected: true }));
  const app = createApp(fake.db, {
    ...appOptions,
    emailService: {
      emailConfiguration: () => ({
        configured: true,
        missing: [],
        invalid: [],
        host: 'smtp.example.test',
        port: 587,
        secure: false,
        username: 'm***@example.test',
        fromAddress: 'mailer@example.test',
        fromName: 'Website Audit',
      }),
      sendEmail,
      verifyEmailConnection,
    },
  });
  return { ...fake, app, sendEmail, verifyEmailConnection };
}

afterEach(() => vi.unstubAllEnvs());

test('protects management APIs and verifies SMTP only on explicit administrator request', async () => {
  const { app, verifyEmailConnection } = setup();
  const access = await request(app).get('/api/email/access');
  expect(access.status).toBe(200);
  expect(access.body.data.localOnly).toBe(false);
  expect((await request(app).get('/api/email/settings')).status).toBe(401);
  const settings = await authorized(request(app).get('/api/email/settings'));
  expect(settings.status).toBe(200);
  expect(settings.body.data.configured).toBe(true);
  expect(JSON.stringify(settings.body)).not.toContain('synthetic-unsubscribe-secret');
  const checked = await authorized(request(app).post('/api/email/test-connection').send({}));
  expect(checked.status).toBe(200);
  expect(verifyEmailConnection).toHaveBeenCalledOnce();
  const leads = await authorized(request(app).get('/api/email/leads'));
  expect(leads.status).toBe(200);
  expect(leads.body.data[0].email).toBe('lead@example.test');
});

test('allows email administration without a browser token only in loopback development mode', async () => {
  const { app, verifyEmailConnection, sendEmail } = setup(consentedLead, { emailAdminLocalOnly: true });
  vi.stubEnv('EMAIL_ADMIN_TOKEN', '');

  const access = await request(app).get('/api/email/access');
  expect(access.body.data.localOnly).toBe(true);

  const settings = await request(app).get('/api/email/settings').set('Origin', 'http://localhost:5173');
  expect(settings.status).toBe(200);

  const checked = await request(app).post('/api/email/test-connection')
    .set('Origin', 'http://localhost:5173')
    .send({});
  expect(checked.status).toBe(200);
  expect(verifyEmailConnection).toHaveBeenCalledOnce();

  const sent = await request(app).post('/api/email/send')
    .set('Origin', 'http://localhost:5173')
    .send({ to: 'person@example.test', subject: 'Local test', text: 'Approved local test.' });
  expect(sent.status).toBe(201);
  expect(sendEmail).toHaveBeenCalledOnce();

  vi.stubEnv('EMAIL_ADMIN_TOKEN', adminToken);
  const denied = await request(app).get('/api/email/settings').set('Origin', 'https://untrusted.example');
  expect(denied.status).toBe(401);
});

test('does not rate-limit email management requests or sends', async () => {
  const { app, sendEmail } = setup();
  for (let index = 0; index < 31; index += 1) {
    const response = await authorized(request(app).get('/api/email/settings'));
    expect(response.status).toBe(200);
  }
  for (let index = 0; index < 6; index += 1) {
    const response = await authorized(request(app).post('/api/email/send'))
      .send({ to: `person${index}@example.test`, subject: 'Test', text: 'Test message.' });
    expect(response.status).toBe(201);
  }
  expect(sendEmail).toHaveBeenCalledTimes(6);
});

test('validates manual email payload and stores SMTP-accepted messages', async () => {
  const { app, records, sendEmail } = setup();
  const invalid = await authorized(request(app).post('/api/email/send'))
    .send({ to: 'bad', subject: 'Hi', text: 'Body' });
  expect(invalid.status).toBe(400);
  expect(records).toHaveLength(0);

  const response = await authorized(request(app).post('/api/email/send'))
    .send({ to: 'person@example.test', subject: 'Audit update', text: 'Report is ready.' });
  expect(response.status).toBe(201);
  expect(response.body.data).toMatchObject({ status: 'SENT', messageId: '<accepted@example.test>' });
  expect(records).toHaveLength(1);
  expect(sendEmail).toHaveBeenCalledWith(expect.objectContaining({ to: 'person@example.test' }));

  const leadMessage = await authorized(request(app).post('/api/email/send'))
    .send({ to: 'LEAD@example.test', subject: 'Consented follow-up', text: 'Checking in.' });
  expect(leadMessage.status).toBe(201);
  expect(records[1].htmlBody).toContain('Unsubscribe from email follow-ups');
  expect(records[1].textBody).toContain('/api/email/unsubscribe?leadId=2');
});

test('requires current explicit consent and records follow-up opt-out', async () => {
  const unconsented = { ...consentedLead, emailOptIn: false, emailConsentTimestamp: null };
  const { app, sendEmail } = setup(unconsented);
  const response = await authorized(request(app).post('/api/email/lead/2/send'))
    .send({ template: 'lead-follow-up', message: 'A quick update.' });
  expect(response.status).toBe(403);
  expect(sendEmail).not.toHaveBeenCalled();
});

test('allows an authorized administrator to update an existing lead email and record consent', async () => {
  const { app, lead } = setup({ ...consentedLead, email: null, emailOptIn: false, emailConsentTimestamp: null });
  const response = await authorized(request(app).post('/api/email/lead/2/contact'))
    .send({ email: 'new-address@example.test', emailOptIn: true });
  expect(response.status).toBe(200);
  expect(lead).toMatchObject({
    email: 'new-address@example.test',
    emailOptIn: true,
    emailOptOutAt: null,
  });
  expect(lead.emailConsentTimestamp).toBeInstanceOf(Date);
});

test('prevents a manual send from bypassing a known lead opt-out', async () => {
  const optedOut = { ...consentedLead, emailOptIn: false, emailOptOutAt: new Date() };
  const { app, records, sendEmail } = setup(optedOut);
  const response = await authorized(request(app).post('/api/email/send'))
    .send({ to: 'LEAD@example.test', subject: 'A message', text: 'Not permitted.' });
  expect(response.status).toBe(403);
  expect(records).toHaveLength(0);
  expect(sendEmail).not.toHaveBeenCalled();
});

test('sends an escaped consented lead template and persists SMTP failure', async () => {
  const { app, records, sendEmail } = setup();
  const sent = await authorized(request(app).post('/api/email/lead/2/send'))
    .send({ template: 'lead-follow-up', message: '<script>unsafe</script>' });
  expect(sent.status).toBe(201);
  expect(records[0].htmlBody).toContain('&lt;script&gt;unsafe&lt;/script&gt;');
  expect(records[0].htmlBody).not.toContain('<script>');

  sendEmail.mockRejectedValueOnce(Object.assign(new Error('secret SMTP token'), { status: 502, message: 'SMTP request failed (EAUTH)' }));
  const failed = await authorized(request(app).post('/api/email/send'))
    .send({ to: 'person@example.test', subject: 'Retry', text: 'A new attempt.' });
  expect(failed.status).toBe(502);
  expect(records[1].status).toBe('FAILED');
  expect(records[1].errorMessage).not.toContain('secret SMTP token');
});

test('signed unsubscribe is idempotent and invalid signatures are rejected', async () => {
  const { app, lead } = setup();
  const link = createUnsubscribeUrl(2, {
    EMAIL_UNSUBSCRIBE_SECRET: process.env.EMAIL_UNSUBSCRIBE_SECRET,
    BACKEND_URL: process.env.BACKEND_URL,
  });
  const url = new URL(link);
  const invalid = await request(app).get(`/api/email/unsubscribe?leadId=2&token=${'0'.repeat(64)}`);
  expect(invalid.status).toBe(400);
  const accepted = await request(app).get(`${url.pathname}${url.search}`);
  expect(accepted.status).toBe(200);
  expect(lead.emailOptIn).toBe(false);
  expect(lead.emailOptOutAt).toBeTruthy();
  expect((await request(app).get(`${url.pathname}${url.search}`)).status).toBe(200);
});
