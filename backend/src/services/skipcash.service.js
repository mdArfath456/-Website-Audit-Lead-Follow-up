import crypto from 'node:crypto';
import { FetchError } from '../safeFetch.js';

export const FIXED_EXTENDED_AUDIT_MINOR = 1000;
export const FIXED_EXTENDED_AUDIT_CURRENCY = 'QAR';
const SANDBOX_ORIGIN = 'https://skipcashtest.azurewebsites.net';
const PRODUCTION_ORIGIN = 'https://api.skipcash.app';

const PAYMENT_FIELDS = [
  'Uid',
  'KeyId',
  'Amount',
  'FirstName',
  'LastName',
  'Phone',
  'Email',
  'Street',
  'City',
  'State',
  'Country',
  'PostalCode',
  'TransactionId',
  'Custom1',
];

const WEBHOOK_FIELDS = ['PaymentId', 'Amount', 'StatusId', 'TransactionId', 'Custom1', 'VisaId'];

export function skipCashEnvironment(env = process.env) {
  const configured = String(env.SKIPCASH_ENVIRONMENT || '').toLowerCase();
  if (configured) return configured;
  return ['LIVE', 'SANDBOX', 'sandbox'].includes(env.SKIPCASH_MODE) ? 'sandbox' : 'simulated';
}

export function validateSkipCashEnvironment(env = process.env) {
  const environment = skipCashEnvironment(env);
  if (!['simulated', 'sandbox', 'live', 'production'].includes(environment)) return ['SKIPCASH_ENVIRONMENT'];
  if (environment === 'simulated') return [];
  const missing = [];
  if (!String(env.SKIPCASH_KEY_ID || '').trim()) missing.push('SKIPCASH_KEY_ID');
  if (!String(env.SKIPCASH_SECRET_KEY || env.SKIPCASH_KEY_SECRET || '').trim()) missing.push('SKIPCASH_SECRET_KEY');
  if (!String(env.SKIPCASH_CLIENT_ID || '').trim()) missing.push('SKIPCASH_CLIENT_ID');
  for (const [name, raw, expected] of [
    ['SKIPCASH_SANDBOX_URL', env.SKIPCASH_SANDBOX_URL || env.SKIPCASH_BASE_URL, SANDBOX_ORIGIN],
    ['SKIPCASH_PRODUCTION_URL', env.SKIPCASH_PRODUCTION_URL, PRODUCTION_ORIGIN],
  ]) {
    if (!raw) continue;
    try {
      const url = new URL(raw);
      if (url.protocol !== 'https:' || url.origin !== expected || url.pathname !== '/' || url.search || url.hash)
        missing.push(`${name} must use ${expected}`);
    } catch {
      missing.push(`${name} must be a valid HTTPS URL`);
    }
  }
  return missing;
}

function cleanName(value, fallback) {
  const cleaned = String(value || '').replace(/[^\p{L}\p{N} ]/gu, '').trim().slice(0, 60);
  return cleaned || fallback;
}

export function buildPaymentRequest(order, customer, env = process.env) {
  const name = String(customer?.name || customer?.customerName || '').trim();
  const suppliedFirst = customer?.firstName;
  const suppliedLast = customer?.lastName;
  const firstName = cleanName(suppliedFirst || name.split(/\s+/)[0], 'Customer');
  const lastName = cleanName(suppliedLast || name.split(/\s+/).slice(1).join(' '), 'Customer');
  const phone = String(customer?.phoneNumber || customer?.phone || '').trim();
  if (!phone) throw new FetchError('Customer phone number is required', 400);
  const email = String(customer?.email || '').trim() || `${phone.replace(/\D/g, '')}@${env.SKIPCASH_EMAIL_DOMAIN || 'example.com'}`;
  const transactionId = String(customer?.transactionId || `order${order.id}`).slice(0, 40);

  const payload = {
    Uid: crypto.randomUUID(),
    KeyId: env.SKIPCASH_KEY_ID,
    Amount: '10.00',
    FirstName: firstName,
    LastName: lastName,
    Phone: phone,
    Email: email,
    TransactionId: transactionId,
    Custom1: transactionId,
  };
  for (const [field, value] of Object.entries({
    Street: customer?.street,
    City: customer?.city,
    State: customer?.state,
    Country: customer?.country,
    PostalCode: customer?.postalCode,
  })) {
    if (String(value || '').trim()) payload[field] = String(value).trim();
  }
  const returnUrl = env.SKIPCASH_RETURN_URL
    || (env.FRONTEND_URL ? `${env.FRONTEND_URL.replace(/\/+$/, '')}/payment/result` : undefined);
  if (returnUrl) {
    const url = new URL(returnUrl);
    url.searchParams.set('orderId', String(order.id));
    payload.returnUrl = url.toString();
  }
  if (env.SKIPCASH_WEBHOOK_URL) payload.webhookUrl = env.SKIPCASH_WEBHOOK_URL;
  return payload;
}

export function buildAuthorization(payload, secret) {
  if (!secret) throw new FetchError('SkipCash secret key is not configured', 503);
  const data = PAYMENT_FIELDS
    .filter((key) => payload[key] !== undefined && payload[key] !== null && payload[key] !== '')
    .map((key) => `${key}=${payload[key]}`)
    .join(',');
  return crypto.createHmac('sha256', secret).update(data).digest('base64');
}

export function signWebhook(body, key) {
  if (!key) throw new FetchError('SkipCash webhook key is not configured', 503);
  const data = WEBHOOK_FIELDS
    .filter((key) => body[key] !== undefined && body[key] !== null && body[key] !== '')
    .map((key) => `${key}=${body[key]}`)
    .join(',');
  return crypto.createHmac('sha256', key).update(data).digest('base64');
}

export function verifyWebhook(body, header = '', env = process.env) {
  const key = env.SKIPCASH_WEBHOOK_KEY || env.SKIPCASH_WEBHOOK_SECRET;
  if (!key) throw new FetchError('SkipCash webhook key is not configured', 503);
  const expected = Buffer.from(signWebhook(body, key));
  const received = Buffer.from(String(header));
  if (expected.length !== received.length || !crypto.timingSafeEqual(expected, received))
    throw new FetchError('Invalid signature', 401);
}

export function parsePaymentResponse(body, { baseUrl = SANDBOX_ORIGIN } = {}) {
  const result = body?.resultObj;
  let validUrl = false;
  try {
    const url = new URL(result?.payUrl);
    validUrl = url.protocol === 'https:' && url.origin === new URL(baseUrl).origin;
  } catch {
    validUrl = false;
  }
  if (body?.hasError || body?.hasValidationError || !result?.id || !validUrl)
    throw new FetchError('SkipCash did not create the payment', 502);
  if (result.amount !== undefined) {
    const amount = String(result.amount);
    if (!/^\d+(?:\.\d{1,2})?$/.test(amount) || Math.round(Number(amount) * 100) !== FIXED_EXTENDED_AUDIT_MINOR)
      throw new FetchError('SkipCash returned an unexpected payment amount', 502);
  }
  if (result.currency !== undefined && String(result.currency).toUpperCase() !== FIXED_EXTENDED_AUDIT_CURRENCY)
    throw new FetchError('SkipCash returned an unexpected payment currency', 502);
  return { providerReference: result.id, providerPaymentId: result.id, checkoutUrl: result.payUrl };
}

export async function createPayment(order, customer, { fetchFn = fetch, env = process.env } = {}) {
  const missing = validateSkipCashEnvironment(env);
  if (missing.length) throw new FetchError(`SkipCash sandbox keys are not configured: ${missing.join(', ')}`, 503);
  const environment = skipCashEnvironment(env);
  if (environment === 'simulated') throw new FetchError('SkipCash provider calls are disabled in simulated mode', 501);
  const keyId = env.SKIPCASH_KEY_ID;
  const secret = env.SKIPCASH_SECRET_KEY || env.SKIPCASH_KEY_SECRET;
  const payload = buildPaymentRequest(order, { ...customer, transactionId: customer?.transactionId }, env);
  payload.KeyId = keyId;
  const authorization = buildAuthorization(payload, secret);
  const baseUrl = environment === 'production' || environment === 'live'
    ? (env.SKIPCASH_PRODUCTION_URL || PRODUCTION_ORIGIN)
    : (env.SKIPCASH_SANDBOX_URL || env.SKIPCASH_BASE_URL || SANDBOX_ORIGIN);
  try {
    const response = await fetchFn(`${baseUrl.replace(/\/+$/, '')}/api/v1/payments`, {
      method: 'POST',
      signal: AbortSignal.timeout(10000),
      headers: { Authorization: authorization, 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (!response.ok) throw new FetchError(`SkipCash rejected the payment request (HTTP ${response.status})`, 502);
    return parsePaymentResponse(await response.json(), { baseUrl });
  } catch (error) {
    if (error instanceof FetchError) throw error;
    throw new FetchError('SkipCash is unavailable', 502);
  }
}

export function mapSkipCashStatus(statusId) {
  const status = Number(statusId);
  if (status === 2) return 'PAID';
  if (status === 3) return 'CANCELLED';
  if (status === 4) return 'FAILED';
  if (status === 5) return 'REJECTED';
  if (status === 6) return 'REFUNDED';
  if ([0, 1, 7, 12].includes(status)) return 'PENDING';
  return null;
}
