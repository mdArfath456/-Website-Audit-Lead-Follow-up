import crypto from 'node:crypto';
import { Prisma } from '@prisma/client';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import { FetchError } from './safeFetch.js';
import { EmailServiceError, emailConfiguration, sendEmail, verifyEmailConnection } from './services/emailService.js';
import { addUnsubscribeLink, createUnsubscribeUrl, renderEmailTemplate } from './services/emailTemplates.js';

const messageSchema = z.object({
  to: z.string().trim().email().max(254),
  subject: z.string().trim().min(1).max(200),
  text: z.string().trim().min(1).max(10000),
  html: z.string().max(50000).optional(),
  leadId: z.number().int().positive().optional(),
  auditId: z.number().int().positive().optional(),
});
const leadMessageSchema = z.object({
  template: z.enum(['lead-follow-up', 'audit-completed', 'welcome']),
  message: z.string().trim().min(1).max(5000).optional(),
}).refine((value) => value.template !== 'lead-follow-up' || Boolean(value.message), {
  message: 'A follow-up message is required',
});
const contactSchema = z.object({
  email: z.string().trim().email().max(254),
  emailConsent: z.boolean(),
});

function constantTimeEqual(left, right) {
  const leftBuffer = Buffer.from(String(left || ''));
  const rightBuffer = Buffer.from(String(right || ''));
  return leftBuffer.length === rightBuffer.length && crypto.timingSafeEqual(leftBuffer, rightBuffer);
}

function isLoopbackAddress(address) {
  const normalized = String(address || '').toLowerCase().replace(/^::ffff:/, '');
  return normalized === '127.0.0.1' || normalized === '::1';
}

function isLocalOrigin(origin) {
  if (!origin) return true;
  try {
    const url = new URL(origin);
    return url.protocol === 'http:'
      && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname.toLowerCase());
  } catch {
    return false;
  }
}

function validateAdmin(req, { localOnlyAdmin = false } = {}) {
  if (localOnlyAdmin && isLoopbackAddress(req.socket?.remoteAddress) && isLocalOrigin(req.get('origin'))) return;
  const expected = String(process.env.EMAIL_ADMIN_TOKEN || '');
  if (expected.length < 32) throw new FetchError('Email administration is not configured', 503);
  const authorization = req.get('authorization') || '';
  if (!authorization.startsWith('Bearer ') || !constantTimeEqual(authorization.slice(7), expected)) {
    throw new FetchError('Email administrator authorization is required', 401);
  }
}

export function assertEmailAdmin(req, options) {
  validateAdmin(req, options);
}

function validateLeadConsent(lead) {
  return Boolean(
    lead
    && lead.email
    && lead.emailConsent === true
    && lead.emailConsentAt
    && !lead.emailOptOutAt,
  );
}

function assertLeadCanReceiveFollowUp(lead) {
  if (!lead?.email) {
    throw new FetchError('The selected lead has no saved email address. Add one before sending a follow-up.', 400);
  }
  if (lead.emailOptOutAt) {
    throw new FetchError('The selected lead has opted out of email follow-ups. Record explicit consent again before sending.', 403);
  }
  if (lead.emailConsent !== true || !lead.emailConsentAt) {
    throw new FetchError('The selected lead has not explicitly consented to email follow-ups.', 403);
  }
}

function validUnsubscribeSignature(leadId, token) {
  const secret = String(process.env.EMAIL_UNSUBSCRIBE_SECRET || '');
  if (secret.length < 32 || !/^[a-f0-9]{64}$/i.test(String(token || ''))) return false;
  const expected = crypto.createHmac('sha256', secret).update(`email-unsubscribe:${leadId}`).digest();
  const received = Buffer.from(token, 'hex');
  return received.length === expected.length && crypto.timingSafeEqual(received, expected);
}

async function storeAndSend(db, send, input) {
  const record = await db.emailMessage.create({
    data: {
      leadId: input.leadId ?? null,
      auditId: input.auditId ?? null,
      recipient: input.to,
      sender: input.sender,
      subject: input.subject,
      textBody: input.text,
      htmlBody: input.html ?? null,
      status: 'PENDING',
    },
  });
  try {
    const result = await send({
      to: input.to,
      subject: input.subject,
      text: input.text,
      html: input.html,
    });
    const saved = await db.emailMessage.update({
      where: { id: record.id },
      data: { status: 'SENT', messageId: result.messageId, errorMessage: null },
    });
    return saved;
  } catch (error) {
    const safeMessage = error instanceof EmailServiceError
      ? error.message
      : 'SMTP submission failed. Check the backend email service logs.';
    await db.emailMessage.update({
      where: { id: record.id },
      data: { status: 'FAILED', errorMessage: safeMessage },
    });
    throw error;
  }
}

export function addEmailRoutes(app, db, { send, wrap }, service = {}, authOptions = {}) {
  const sendMail = service.sendEmail || sendEmail;
  const verifyConnection = service.verifyEmailConnection || verifyEmailConnection;
  const config = service.emailConfiguration || emailConfiguration;
  const localOnlyAdmin = authOptions.localOnlyAdmin === true;
  const requireAdmin = (req, res, next) => {
    try {
      validateAdmin(req, { localOnlyAdmin });
      next();
    } catch (error) {
      next(error);
    }
  };
  const unsubscribeLimit = rateLimit({
    windowMs: 60 * 60 * 1000,
    limit: 30,
    standardHeaders: true,
    legacyHeaders: false,
    message: 'Too many unsubscribe requests; try again later',
  });
  app.get('/api/email/unsubscribe', unsubscribeLimit, wrap(async (req, res) => {
    const leadId = Number(req.query.leadId);
    if (!Number.isSafeInteger(leadId) || leadId < 1 || !validUnsubscribeSignature(leadId, req.query.token)) {
      throw new FetchError('Invalid unsubscribe link', 400);
    }
    const lead = await db.lead.findUnique({ where: { id: leadId } });
    if (!lead) throw new FetchError('Lead not found', 404);
    if (lead.emailConsent) {
      await db.lead.update({
        where: { id: leadId },
        data: { emailConsent: false, emailOptOutAt: new Date() },
      });
    }
    res.type('text').send('Your email follow-up preference has been updated. You can close this page.');
  }));

  app.get('/api/email/access', (_req, res) => send(res, { localOnly: localOnlyAdmin }));
  app.get('/api/email/settings', requireAdmin, wrap(async (_req, res) => {
    const status = config();
    return send(res, {
      ...status,
      unsubscribeConfigured: Boolean(createUnsubscribeUrl(1)),
      deliveryNote: 'SENT means the SMTP server accepted the message; it does not confirm inbox delivery.',
    });
  }));
  app.post('/api/email/test-connection', requireAdmin, wrap(async (_req, res) => {
    await verifyConnection();
    return send(res, { connected: true }, 200, 'SMTP connection verified');
  }));
  app.get('/api/email/leads', requireAdmin, wrap(async (_req, res) => {
    const leads = await db.lead.findMany({
      where: { email: { not: null } },
      orderBy: { id: 'desc' },
      select: {
        id: true,
        auditId: true,
        name: true,
        email: true,
        emailConsent: true,
        emailConsentAt: true,
        emailOptOutAt: true,
        createdAt: true,
      },
    });
    return send(res, leads);
  }));
  app.post('/api/email/lead/:leadId/contact', requireAdmin, wrap(async (req, res) => {
    const leadId = Number(req.params.leadId);
    if (!Number.isSafeInteger(leadId) || leadId < 1) throw new FetchError('Invalid lead id', 400);
    const parsed = contactSchema.safeParse(req.body);
    if (!parsed.success) throw new FetchError('Provide a valid email address and consent choice', 400);
    const lead = await db.lead.findUnique({ where: { id: leadId } });
    if (!lead) throw new FetchError('Lead not found', 404);
    const emailChanged = lead.email?.toLowerCase() !== parsed.data.email.toLowerCase();
    const data = parsed.data.emailConsent
      ? { email: parsed.data.email, emailConsent: true, emailConsentAt: new Date(), emailOptOutAt: null }
      : {
        email: parsed.data.email,
        emailConsent: false,
        ...(emailChanged ? { emailConsentAt: null, emailOptOutAt: null } : {}),
        ...(!emailChanged && lead.emailConsent ? { emailOptOutAt: new Date() } : {}),
      };
    const updated = await db.lead.update({ where: { id: leadId }, data });
    return send(res, updated, 200, parsed.data.emailConsent ? 'Email consent recorded' : 'Email contact updated');
  }));
  app.post('/api/email/send', requireAdmin, wrap(async (req, res) => {
    if (typeof req.body?.to !== 'string' || !req.body.to.trim()) {
      throw new FetchError('Recipient email address is required', 400);
    }
    const parsed = messageSchema.safeParse(req.body);
    if (!parsed.success) {
      const invalidRecipient = parsed.error.issues.some((issue) => issue.path[0] === 'to');
      throw new FetchError(invalidRecipient
        ? 'Recipient email address is invalid'
        : 'A subject and plain-text message are required', 400);
    }
    const data = parsed.data;
    let matchedLead = null;
    if (data.leadId) {
      matchedLead = await db.lead.findUnique({ where: { id: data.leadId } });
      if (!matchedLead) throw new FetchError('Selected lead was not found', 404);
      if (!matchedLead.email) {
        throw new FetchError('The selected lead has no saved email address. Add one before sending a follow-up.', 400);
      }
      if (matchedLead.email.toLowerCase() !== data.to.toLowerCase()) {
        throw new FetchError("Recipient email must match the selected lead's saved email address", 400);
      }
      assertLeadCanReceiveFollowUp(matchedLead);
    } else {
      [matchedLead] = await db.$queryRaw(Prisma.sql`
        SELECT "id", "auditId", "name", "email", "emailConsent", "emailConsentAt", "emailOptOutAt"
        FROM "Lead"
        WHERE lower("email") = lower(${data.to})
        LIMIT 1
      `);
      if (matchedLead) assertLeadCanReceiveFollowUp(matchedLead);
    }
    let messageContent = data;
    if (matchedLead) {
      const unsubscribeUrl = createUnsubscribeUrl(matchedLead.id);
      if (!unsubscribeUrl) throw new FetchError('Configure EMAIL_UNSUBSCRIBE_SECRET and BACKEND_URL before sending consent-based email', 503);
      messageContent = addUnsubscribeLink(data, unsubscribeUrl);
    }
    const result = await storeAndSend(db, sendMail, {
      ...data,
      ...messageContent,
      to: matchedLead?.email ?? data.to,
      leadId: matchedLead?.id ?? data.leadId,
      auditId: matchedLead?.auditId ?? data.auditId,
      sender: config().fromAddress || '',
    });
    return send(res, result, 201, 'SMTP server accepted the message; delivery is not confirmed');
  }));
  app.post('/api/email/lead/:leadId/send', requireAdmin, wrap(async (req, res) => {
    const leadId = Number(req.params.leadId);
    if (!Number.isSafeInteger(leadId) || leadId < 1) throw new FetchError('Invalid lead id', 400);
    const parsed = leadMessageSchema.safeParse(req.body);
    if (!parsed.success) throw new FetchError(parsed.error.issues[0]?.message || 'Invalid email request', 400);
    const lead = await db.lead.findUnique({ where: { id: leadId }, include: { audit: true } });
    if (!lead) throw new FetchError('Lead not found', 404);
    assertLeadCanReceiveFollowUp(lead);
    const unsubscribeUrl = createUnsubscribeUrl(lead.id);
    if (!unsubscribeUrl) throw new FetchError('Configure EMAIL_UNSUBSCRIBE_SECRET and BACKEND_URL before sending consent-based email', 503);
    const content = renderEmailTemplate(parsed.data.template, {
      name: lead.name,
      websiteUrl: lead.audit?.websiteUrl,
      message: parsed.data.message,
      unsubscribeUrl,
    });
    const result = await storeAndSend(db, sendMail, {
      leadId: lead.id,
      auditId: lead.auditId,
      to: lead.email,
      sender: config().fromAddress || '',
      ...content,
    });
    return send(res, result, 201, 'SMTP server accepted the message; delivery is not confirmed');
  }));
  app.post('/api/email/lead/:leadId/opt-out', requireAdmin, wrap(async (req, res) => {
    const leadId = Number(req.params.leadId);
    if (!Number.isSafeInteger(leadId) || leadId < 1) throw new FetchError('Invalid lead id', 400);
    const result = await db.lead.updateMany({
      where: { id: leadId, emailConsent: true },
      data: { emailConsent: false, emailOptOutAt: new Date() },
    });
    if (!result.count) throw new FetchError('Lead was not found or has already opted out', 404);
    return send(res, { leadId, emailConsent: false }, 200, 'Email opt-out recorded');
  }));
  app.get('/api/email/messages', requireAdmin, wrap(async (req, res) => {
    const page = Math.max(1, Number(req.query.page) || 1);
    const pageSize = Math.min(50, Math.max(1, Number(req.query.pageSize) || 20));
    const where = {};
    if (req.query.status && ['PENDING', 'SENT', 'FAILED'].includes(String(req.query.status))) where.status = String(req.query.status);
    if (req.query.leadId && Number.isSafeInteger(Number(req.query.leadId))) where.leadId = Number(req.query.leadId);
    const [items, total] = await Promise.all([
      db.emailMessage.findMany({ where, orderBy: { createdAt: 'desc' }, skip: (page - 1) * pageSize, take: pageSize }),
      db.emailMessage.count({ where }),
    ]);
    return send(res, { items, total, page, pageSize });
  }));
  app.get('/api/email/messages/:id', requireAdmin, wrap(async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id < 1) throw new FetchError('Invalid email message id', 400);
    const message = await db.emailMessage.findUnique({ where: { id } });
    if (!message) throw new FetchError('Email message not found', 404);
    return send(res, message);
  }));
}
