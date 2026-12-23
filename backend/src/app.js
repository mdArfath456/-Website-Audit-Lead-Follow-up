import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import { addPaymentRoutes } from './payments.js';
import { FIXED_EXTENDED_AUDIT_CURRENCY, FIXED_EXTENDED_AUDIT_MINOR, skipCashEnvironment } from './services/skipcash.service.js';
import { safeFetch, FetchError } from './safeFetch.js';
import { extractMetadata } from './audit.js';
import { emailConfiguration } from './services/emailService.js';
import { addEmailRoutes, assertEmailAdmin } from './email.js';
import { z } from 'zod';

const maskEmail = (email) => {
  if (!email) return null;
  const [name, domain] = email.split('@');
  return `${name.slice(0, 1)}***@${domain}`;
};
const publicLead = (lead) => ({
  ...lead,
  email: maskEmail(lead.email),
  phoneNumber: lead.phoneNumber ? `****${lead.phoneNumber.slice(-4)}` : null,
});

export function createApp(db, options = {}) {
const app = express();
const normalizeOrigin = (origin) => {
  try {
    const url = new URL(origin);
    return ['http:', 'https:'].includes(url.protocol) ? url.origin : null;
  } catch {
    return null;
  }
};
const configuredOrigins = String(process.env.FRONTEND_URL || '')
  .split(',')
  .map((origin) => normalizeOrigin(origin.trim()))
  .filter(Boolean);
const allowedOrigins = new Set([
  ...configuredOrigins,
  'http://localhost:5173',
  'http://127.0.0.1:5173',
]);
const corsOptions = {
  origin: (origin, callback) => callback(null, !origin || allowedOrigins.has(normalizeOrigin(origin))),
};
const databaseUnavailableCodes = new Set([
  'P1000',
  'P1001',
  'P1002',
  'P1003',
  'P1008',
  'P1010',
  'P1011',
  'P1017',
  'P2021',
  'P2022',
]);
const send = (res, data, status = 200, message = 'OK') => res.status(status).json({ success: true, message, data });
const wrap = (fn) => (req, res, next) => fn(req, res).catch(next);

app.use(helmet(), cors(corsOptions));
app.use(express.json({ limit: '64kb' }));

app.get('/health', (_req, res) => {
  res.status(200).json({
    success: true,
    message: 'Backend is running',
  });
});

app.get('/api/health', (_req, res) => {
  const mailConfig = emailConfiguration();
  return send(res, {
    status: 'up',
    emailMode: mailConfig.configured ? 'SMTP' : 'DISCONNECTED',
    skipcashMode: ['live', 'production'].includes(skipCashEnvironment())
      ? 'LIVE'
      : skipCashEnvironment() === 'sandbox' ? 'SANDBOX' : 'SIMULATED',
    extendedAudit: {
      name: 'Extended Website Audit',
      amount: FIXED_EXTENDED_AUDIT_MINOR,
      currency: FIXED_EXTENDED_AUDIT_CURRENCY,
    },
  });
});

addEmailRoutes(app, db, { send, wrap }, options.emailService, {
  localOnlyAdmin: options.emailAdminLocalOnly === true,
});

app.post('/api/audits', wrap(async (req, res) => {
  const websiteUrl = req.body?.url;
  if (typeof websiteUrl !== 'string' || websiteUrl.length > 2048) throw new FetchError('A URL is required', 400);
  try {
    const page = await safeFetch(websiteUrl);
    const data = { websiteUrl, finalUrl: page.finalUrl, httpStatus: page.status, auditStatus: 'COMPLETED', ...extractMetadata(page.body) };
    const audit = await db.audit.create({ data });
    send(res, audit, 201, 'Audit completed');
  } catch (error) {
    if (error instanceof FetchError && error.status !== 400)
      await db.audit.create({ data: { websiteUrl, auditStatus: 'FAILED', errorMessage: error.message } });
    throw error;
  }
}));

app.get('/api/audits', wrap(async (_req, res) => send(res, await db.audit.findMany({ orderBy: { id: 'desc' } }))));

app.get('/api/audits/:id', wrap(async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id < 1) throw new FetchError('Invalid audit id', 400);
  const audit = await db.audit.findUnique({ where: { id }, include: { leads: true, orders: true } });
  if (!audit) throw new FetchError('Audit not found', 404);
  send(res, { ...audit, leads: audit.leads.map(publicLead) });
}));

app.post('/api/leads', wrap(async (req, res) => {
  const parsed = z.object({
    auditId: z.number().int().positive(),
    name: z.string().trim().min(1).max(100),
    phoneNumber: z.string().trim().regex(/^\+[1-9]\d{7,14}$/).optional().or(z.literal('')),
    email: z.string().trim().email().max(254).optional().or(z.literal('')),
    emailConsent: z.boolean().optional().default(false),
  }).safeParse(req.body || {});
  if (!parsed.success) throw new FetchError('Provide a valid audit, lead name, and optional phone/email', 400);
  const { auditId, name, emailConsent } = parsed.data;
  const phoneNumber = parsed.data.phoneNumber || null;
  const leadEmail = parsed.data.email || null;
  if (emailConsent && !leadEmail) {
    throw new FetchError('An email address is required to record email consent', 400);
  }
  if (emailConsent) assertEmailAdmin(req, { localOnlyAdmin: options.emailAdminLocalOnly === true });
  const audit = await db.audit.findUnique({ where: { id: auditId } });
  if (!audit) throw new FetchError('Audit not found', 404);
  const lead = await db.lead.create({
    data: {
      auditId,
      name,
      phoneNumber,
      email: leadEmail,
      emailConsent,
      emailConsentAt: emailConsent ? new Date() : null,
    },
  });
  send(res, publicLead(lead), 201, 'Lead created');
}));

app.get('/api/leads', wrap(async (_req, res) => send(
  res,
  (await db.lead.findMany({ orderBy: { id: 'desc' } })).map(publicLead),
)));

app.get('/api/leads/:id', wrap(async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id < 1) throw new FetchError('Invalid lead id', 400);
  const lead = await db.lead.findUnique({ where: { id }, include: { audit: true, orders: true } });
  if (!lead) throw new FetchError('Lead not found', 404);
  send(res, { ...publicLead(lead), audit: lead.audit, orders: lead.orders });
}));

addPaymentRoutes(app, db, { send, wrap });

app.use((_req, res) => res.status(404).json({ success: false, message: 'Route not found' }));
app.use((error, req, res, _next) => {
  const databaseUnavailable = databaseUnavailableCodes.has(error.code);
  const status = error.status || (databaseUnavailable ? 503 : 500);
  if (status >= 500) {
    console.error('Request failed', {
      method: req.method,
      path: req.path,
      status,
      errorName: error.name,
      errorCode: error.code,
      errorMessage: error.message,
      stack: error.stack,
    });
  }
  const message = databaseUnavailable
    ? 'Database unavailable or schema is not up to date'
    : status === 500 ? 'Something went wrong' : error.message;
  res.status(status).json({ success: false, message });
});
return app;
}
