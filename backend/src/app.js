import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import { addPaymentRoutes } from './payments.js';
import { FIXED_EXTENDED_AUDIT_CURRENCY, FIXED_EXTENDED_AUDIT_MINOR, skipCashEnvironment } from './services/skipcash.service.js';
import { safeFetch, FetchError } from './safeFetch.js';
import { extractMetadata } from './audit.js';
import {
  addWhatsAppManagementRoutes,
  addWhatsAppWebhookRoutes,
  notifyLeadSafely,
  sendAuditCompletedNotification,
  sendLeadNotification,
  whatsappConfiguration,
} from './whatsapp.js';
import {
  normalizePhoneNumber,
  publicMessage,
} from './services/metaWhatsAppService.js';

export function createApp(db) {
const app = express();
const allowedOrigins = new Set([
  process.env.FRONTEND_URL || 'http://localhost:5173',
  'http://localhost:5173',
  'http://127.0.0.1:5173',
]);
const send = (res, data, status = 200, message = 'OK') => res.status(status).json({ success: true, message, data });
const wrap = (fn) => (req, res, next) => fn(req, res).catch(next);

app.use(helmet(), cors({ origin: (origin, callback) => callback(null, !origin || allowedOrigins.has(origin)) }));
addWhatsAppWebhookRoutes(app, db, { send, wrap });

app.use(express.json({ limit: '10kb' }));

app.get('/api/health', (_req, res) => {
  const whatsappConfig = whatsappConfiguration();
  return send(res, {
    status: 'up',
    whatsappMode: whatsappConfig.configured
      ? whatsappConfig.provider === 'TWILIO' ? 'TWILIO' : 'META'
      : 'DISCONNECTED',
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

addWhatsAppManagementRoutes(app, db, { send, wrap });

app.post('/api/audits', wrap(async (req, res) => {
  const websiteUrl = req.body?.url;
  if (typeof websiteUrl !== 'string' || websiteUrl.length > 2048) throw new FetchError('A URL is required', 400);
  try {
    const page = await safeFetch(websiteUrl);
    const data = { websiteUrl, finalUrl: page.finalUrl, httpStatus: page.status, auditStatus: 'COMPLETED', ...extractMetadata(page.body) };
    const audit = await db.audit.create({ data });
    if (process.env.WHATSAPP_NOTIFY_AUDIT_COMPLETED === 'true') {
      try {
        const leads = await db.lead.findMany({ where: { auditId: audit.id, whatsappOptIn: true } });
        for (const lead of leads) {
          await notifyLeadSafely(
            db,
            (recipient) => sendAuditCompletedNotification({ lead: recipient, audit }),
            lead,
            `audit-completed:${audit.id}:${lead.id}`,
          );
        }
      } catch {
        console.warn('WhatsApp audit notifications could not be processed; the completed audit will be returned');
      }
    }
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
  const audit = await db.audit.findUnique({ where: { id }, include: { leads: true, messages: { orderBy: { id: 'desc' } } } });
  if (!audit) throw new FetchError('Audit not found', 404);
  send(res, { ...audit, messages: audit.messages.map(publicMessage) });
}));

app.post('/api/leads', wrap(async (req, res) => {
  const { auditId, name, phoneNumber, whatsappOptIn } = req.body || {};
  const normalizedPhone = normalizePhoneNumber(phoneNumber);
  if (!Number.isInteger(auditId) || typeof name !== 'string' || !name.trim() || name.length > 100 || !normalizedPhone)
    throw new FetchError('auditId, name and a phone number like +10000000000 are required', 400);
  const audit = await db.audit.findUnique({ where: { id: auditId } });
  if (!audit) throw new FetchError('Audit not found', 404);
  const optIn = whatsappOptIn === true;
  const data = { auditId, name: name.trim(), phoneNumber: normalizedPhone, whatsappOptIn: optIn, consentTimestamp: optIn ? new Date() : null };
  const lead = await db.lead.create({ data });
  if (optIn && process.env.WHATSAPP_NOTIFY_NEW_LEADS === 'true') {
    await notifyLeadSafely(
      db,
      (recipient) => sendLeadNotification({ lead: recipient }),
      lead,
      `lead-created:${lead.id}`,
    );
  }
  if (optIn && audit.auditStatus === 'COMPLETED' && process.env.WHATSAPP_NOTIFY_AUDIT_COMPLETED === 'true') {
    await notifyLeadSafely(
      db,
      (recipient) => sendAuditCompletedNotification({ lead: recipient, audit }),
      lead,
      `audit-completed:${auditId}:${lead.id}`,
    );
  }
  send(res, lead, 201, 'Lead created');
}));

app.get('/api/leads', wrap(async (_req, res) => send(res, await db.lead.findMany({ orderBy: { id: 'desc' } }))));

app.get('/api/leads/:id', wrap(async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id < 1) throw new FetchError('Invalid lead id', 400);
  const lead = await db.lead.findUnique({ where: { id }, include: { audit: true, messages: { orderBy: { id: 'desc' } }, orders: true } });
  if (!lead) throw new FetchError('Lead not found', 404);
  send(res, {
    ...lead,
    messages: lead.messages.map(publicMessage),
    phoneNumber: `****${lead.phoneNumber.slice(-4)}`,
  });
}));

addPaymentRoutes(app, db, { send, wrap });

app.use((_req, res) => res.status(404).json({ success: false, message: 'Route not found' }));
app.use((error, _req, res, _next) => {
  const status = error.status || 500;
  res.status(status).json({ success: false, message: status === 500 ? 'Something went wrong' : error.message });
});
return app;
}
