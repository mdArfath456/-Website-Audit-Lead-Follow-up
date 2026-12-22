import twilio from 'twilio';
import { expect, test } from 'vitest';
import {
  normalizeTwilioPhoneNumber,
  getTwilioWhatsAppConnectionStatus,
  sendTwilioWhatsAppMessage,
  twilioWhatsAppConfiguration,
  verifyTwilioWebhookSignature,
} from '../src/services/twilioWhatsAppService.js';

const authToken = 'synthetic-twilio-auth-token';
const contentSid = `HX${'a'.repeat(32)}`;
const env = {
  WHATSAPP_MODE: 'TWILIO',
  TWILIO_ACCOUNT_SID: `AC${'b'.repeat(32)}`,
  TWILIO_AUTH_TOKEN: authToken,
  TWILIO_WHATSAPP_NUMBER: '+15005550006',
  TWILIO_INCOMING_WEBHOOK_URL: 'https://example.test/api/whatsapp/webhook',
  TWILIO_STATUS_CALLBACK_URL: 'https://example.test/api/whatsapp/status',
};

test('Twilio configuration requires credentials, sender, and callback URLs without exposing secrets', () => {
  const missing = twilioWhatsAppConfiguration({});
  expect(missing.canSend).toBe(false);
  expect(missing.missing).toContain('TWILIO_AUTH_TOKEN');
  expect(JSON.stringify(missing)).not.toContain(authToken);
  expect(twilioWhatsAppConfiguration({
    ...env,
    TWILIO_INCOMING_WEBHOOK_URL: 'https://example.test/not-the-incoming-route',
  }).invalid).toContain('TWILIO_INCOMING_WEBHOOK_URL');
  expect(twilioWhatsAppConfiguration({
    ...env,
    TWILIO_STATUS_CALLBACK_URL: '',
  }).canSend).toBe(false);
  expect(normalizeTwilioPhoneNumber('whatsapp:+974 (5512) 3456')).toBe('+97455123456');
  expect(normalizeTwilioPhoneNumber('97455123456')).toBeNull();
});

test('does not make API requests when Twilio credentials are missing', async () => {
  const create = async () => {
    throw new Error('Should not call Twilio');
  };
  const result = await sendTwilioWhatsAppMessage({
    phone: '+97455123456',
    message: 'Hello',
    env: { ...env, TWILIO_AUTH_TOKEN: '' },
    client: { messages: { create } },
  });
  expect(result).toMatchObject({ messageStatus: 'FAILED', errorCode: 'CONFIGURATION', httpStatus: 503 });
});

test('reports Twilio connectivity with a masked Account SID only', async () => {
  const accountSid = env.TWILIO_ACCOUNT_SID;
  const db = {
    whatsAppIntegration: {
      findUnique: async () => ({ id: 1, lastSuccessfulApiRequest: null }),
      upsert: async () => ({}),
    },
  };
  const status = await getTwilioWhatsAppConnectionStatus({
    env,
    db,
    client: { api: { accounts: () => ({ fetch: async () => ({ sid: accountSid, status: 'active' }) }) } },
  });

  expect(status).toMatchObject({
    provider: 'TWILIO',
    connected: true,
    accountSid: `${accountSid.slice(0, 4)}…${accountSid.slice(-4)}`,
    phoneNumber: env.TWILIO_WHATSAPP_NUMBER,
    configuration: { configured: true },
  });
  expect(JSON.stringify(status)).not.toContain(accountSid);
});

test('sends an E.164 WhatsApp message and records Twilio acceptance without claiming delivery', async () => {
  const create = async () => ({
    sid: `SM${'c'.repeat(32)}`,
    status: 'queued',
  });
  const client = { messages: { create } };
  const result = await sendTwilioWhatsAppMessage({
    phone: '+97455123456',
    message: 'Audit complete',
    env,
    client,
  });

  expect(result).toMatchObject({
    provider: 'TWILIO',
    messageStatus: 'QUEUED',
    providerMessageId: `SM${'c'.repeat(32)}`,
    isMock: false,
  });
  expect(result.messageStatus).not.toBe('DELIVERED');
});

test('rejects invalid numbers and safely reports authentication failures', async () => {
  const messages = { create: async () => { throw Object.assign(new Error(`Invalid token ${authToken}`), { code: 20003, status: 401 }); } };
  const invalidPhone = await sendTwilioWhatsAppMessage({
    phone: '5551234',
    message: 'Hello',
    env,
    client: { messages },
  });
  expect(invalidPhone).toMatchObject({ messageStatus: 'FAILED', errorCode: 'INVALID_PHONE' });

  const authFailure = await sendTwilioWhatsAppMessage({
    phone: '+97455123456',
    message: 'Hello',
    env,
    client: { messages },
  });
  expect(authFailure).toMatchObject({ messageStatus: 'FAILED', httpStatus: 401 });
  expect(authFailure.errorMessage).not.toContain(authToken);
});

test('only sends an approved Twilio Content template', async () => {
  let payload;
  const client = {
    content: {
      v1: {
        contents: () => ({ approvalFetch: () => ({ fetch: async () => ({ whatsapp: { status: 'approved' } }) }) }),
      },
    },
    messages: {
      create: async (request) => {
        payload = request;
        return { sid: `SM${'d'.repeat(32)}`, status: 'accepted' };
      },
    },
  };
  const result = await sendTwilioWhatsAppMessage({
    phone: '+97455123456',
    contentSid,
    parameters: ['Lead name'],
    env,
    client,
  });

  expect(payload).toMatchObject({
    from: 'whatsapp:+15005550006',
    to: 'whatsapp:+97455123456',
    contentSid,
    contentVariables: '{"1":"Lead name"}',
    statusCallback: env.TWILIO_STATUS_CALLBACK_URL,
  });
  expect(result).toMatchObject({ messageStatus: 'QUEUED', templateName: contentSid });
});

test('rejects a template that Twilio has not approved', async () => {
  const create = async () => {
    throw new Error('Unapproved template must not be sent');
  };
  const client = {
    content: {
      v1: {
        contents: () => ({ approvalFetch: () => ({ fetch: async () => ({ whatsapp: { status: 'pending' } }) }) }),
      },
    },
    messages: { create },
  };
  const result = await sendTwilioWhatsAppMessage({
    phone: '+97455123456',
    contentSid,
    env,
    client,
  });
  expect(result).toMatchObject({ messageStatus: 'FAILED', errorCode: 'TEMPLATE_NOT_APPROVED' });
});

test('uses a configured Messaging Service without also passing a sender number', async () => {
  let payload;
  const client = {
    content: {
      v1: {
        contents: () => ({ approvalFetch: () => ({ fetch: async () => ({ whatsapp: { status: 'approved' } }) }) }),
      },
    },
    messages: {
      create: async (request) => {
        payload = request;
        return { sid: `SM${'e'.repeat(32)}`, status: 'queued' };
      },
    },
  };
  const result = await sendTwilioWhatsAppMessage({
    phone: '+97455123456',
    contentSid,
    env: { ...env, TWILIO_MESSAGING_SERVICE_SID: `MG${'f'.repeat(32)}` },
    client,
  });
  expect(result.messageStatus).toBe('QUEUED');
  expect(payload.messagingServiceSid).toBe(`MG${'f'.repeat(32)}`);
  expect(payload).not.toHaveProperty('from');
});

test('verifies Twilio signatures against the configured URL and form parameters', () => {
  const url = env.TWILIO_INCOMING_WEBHOOK_URL;
  const params = { AccountSid: env.TWILIO_ACCOUNT_SID, Body: 'Hello', From: 'whatsapp:+97455123456' };
  const signature = twilio.getExpectedTwilioSignature(authToken, url, params);

  expect(verifyTwilioWebhookSignature({ signature, url, params, env })).toBe(true);
  expect(verifyTwilioWebhookSignature({ signature: 'invalid', url, params, env })).toBe(false);
  expect(verifyTwilioWebhookSignature({ signature, url: `${url}/wrong`, params, env })).toBe(false);
});
