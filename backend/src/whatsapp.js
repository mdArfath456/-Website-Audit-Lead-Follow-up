import crypto from 'node:crypto';
import express from 'express';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import { FetchError } from './safeFetch.js';
import {
  getTwilioWhatsAppConnectionStatus,
  listApprovedTwilioTemplates,
  normalizeTwilioPhoneNumber,
  publicMessage,
  recordWhatsAppApiSuccess,
  sendTwilioWhatsAppMessage,
  twilioWhatsAppConfiguration,
  verifyTwilioWebhookSignature,
} from './services/twilioWhatsAppService.js';

const messageStatuses = new Set(['QUEUED', 'SENDING', 'SENT', 'DELIVERED', 'READ', 'FAILED', 'UNDELIVERED', 'RECEIVED']);
const adminTokenLength = 24;
const customerServiceWindowMs = 24 * 60 * 60 * 1000;

const digest = (value) => crypto.createHash('sha256').update(value).digest('hex');
const safeText = (value, limit = 500) => String(value || '').replace(/[\r\n\t]+/g, ' ').slice(0, limit);
const whatsappProvider = () => 'TWILIO';
const whatsappConfiguration = twilioWhatsAppConfiguration;

function contentVariablesFromParameters(parameters = []) {
  return Object.fromEntries(parameters.map((value, index) => [String(index + 1), value]));
}

function constantTimeEqual(left, right) {
  const leftBuffer = Buffer.from(String(left || ''));
  const rightBuffer = Buffer.from(String(right || ''));
  return leftBuffer.length === rightBuffer.length && crypto.timingSafeEqual(leftBuffer, rightBuffer);
}

function sendWhatsAppMessage(options) {
  return sendTwilioWhatsAppMessage({
    ...options,
    contentSid: options.templateName,
    contentVariables: options.templateName ? contentVariablesFromParameters(options.parameters || []) : undefined,
  });
}

async function sendLeadNotification(options) {
  const contentSid = String(process.env.TWILIO_NEW_LEAD_CONTENT_SID || '').trim();
  if (!contentSid) {
    return failedAttempt(
      options?.lead?.phoneNumber || null,
      '',
      'TEMPLATE_NOT_CONFIGURED',
      'Configure an approved Twilio Content SID before enabling automated new-lead notifications',
    );
  }
  return sendWhatsAppMessage({ phone: options.lead.phoneNumber, templateName: contentSid, parameters: [options.lead.name] });
}

async function sendAuditCompletedNotification(options) {
  const contentSid = String(process.env.TWILIO_AUDIT_COMPLETED_CONTENT_SID || '').trim();
  if (!contentSid) {
    return failedAttempt(
      options?.lead?.phoneNumber || null,
      '',
      'TEMPLATE_NOT_CONFIGURED',
      'Configure an approved Twilio Content SID before enabling audit-completion notifications',
    );
  }
  return sendWhatsAppMessage({
    phone: options.lead.phoneNumber,
    templateName: contentSid,
    parameters: [options.lead.name, options.audit?.websiteUrl || 'your website'],
  });
}

async function sendFollowUpMessage(options) {
  if (!validatedLead(options?.lead)) {
    return failedAttempt(options?.lead?.phoneNumber || null, options?.message || '', 'CONSENT_REQUIRED', 'Lead does not have current, explicit WhatsApp consent');
  }
  if (!options.templateName && !options.customerServiceWindowOpen) {
    return failedAttempt(options.lead.phoneNumber, options.message || '', 'TEMPLATE_REQUIRED', 'An approved template is required outside the 24-hour customer service window');
  }
  return sendWhatsAppMessage({ ...options, contentSid: options.templateName });
}

function getAdminMiddleware() {
  return (req, _res, next) => {
    const expected = process.env.WHATSAPP_ADMIN_TOKEN || '';
    const provided = String(req.get('authorization') || '').replace(/^Bearer\s+/i, '');
    if (expected.length < adminTokenLength || !constantTimeEqual(expected, provided)) {
      return next(new FetchError('Messaging administrator authorization required', 401));
    }
    return next();
  };
}

const messagingLimit = rateLimit({
  windowMs: 60 * 1000,
  limit: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, message: 'Too many WhatsApp requests; try again shortly' },
});

function webhookFingerprint(kind, messageId, status = '', timestamp = '', errorCode = '') {
  return digest([kind, messageId, status, timestamp, errorCode].join('\0'));
}

function providerTimestamp(value) {
  if (typeof value !== 'string' || !/^\d{1,12}$/.test(value)) return null;
  const milliseconds = Number(value) * 1000;
  const date = new Date(milliseconds);
  return Number.isFinite(date.getTime()) ? date : null;
}

function mayTransition(current, next) {
  const from = String(current || '').toUpperCase();
  if (!messageStatuses.has(next) || from === next || from === 'READ' || from === 'FAILED' || from === 'RECEIVED') return false;
  if (from === 'DELIVERED') return next === 'READ';
  if (from === 'UNDELIVERED') return false;
  if (from === 'SENT') return ['DELIVERED', 'READ', 'FAILED', 'UNDELIVERED'].includes(next);
  if (from === 'SENDING') return ['SENT', 'DELIVERED', 'READ', 'FAILED', 'UNDELIVERED'].includes(next);
  return from === 'QUEUED' && ['SENDING', 'SENT', 'DELIVERED', 'READ', 'FAILED', 'UNDELIVERED'].includes(next);
}

async function transaction(db, work) {
  return typeof db.$transaction === 'function' ? db.$transaction(work) : work(db);
}

async function recordWhatsAppActivity(db, data) {
  if (typeof db.activity?.create !== 'function') return;
  try {
    await db.activity.create({ data });
  } catch {
    console.warn('WhatsApp activity could not be saved');
  }
}

async function createOrReadWebhookEvent(tx, data) {
  const existing = await tx.whatsAppWebhookEvent.findUnique({ where: { fingerprint: data.fingerprint } });
  if (existing) return existing;
  try {
    return await tx.whatsAppWebhookEvent.create({ data });
  } catch (error) {
    if (error?.code !== 'P2002') throw error;
    return tx.whatsAppWebhookEvent.findUnique({ where: { fingerprint: data.fingerprint } });
  }
}

async function processInboundMessage(db, incoming) {
  const messageId = incoming.id;
  const occurredAt = providerTimestamp(incoming.timestamp);
  const phoneNumber = normalizeTwilioPhoneNumber(incoming.from);
  const body = typeof incoming.text?.body === 'string'
    ? safeText(incoming.text.body, 4096)
    : `[${safeText(incoming.type || 'unsupported', 40)} message]`;
  const eventFingerprint = webhookFingerprint('INBOUND', messageId);
  const optOutCommand = body.trim().replace(/[.!?]+$/, '').toUpperCase();
  const optOutSource = optOutCommand === 'STOP' || optOutCommand === 'UNSUBSCRIBE' ? optOutCommand : null;
  return transaction(db, async (tx) => {
    const event = await createOrReadWebhookEvent(tx, {
      fingerprint: eventFingerprint,
      eventType: 'INBOUND',
      providerMessageId: messageId,
      occurredAt,
      processedAt: null,
    });
    if (event.processedAt) return { duplicate: true };

    const existing = await tx.message.findUnique({ where: { messageSid: messageId } });
    if (existing) {
      await tx.whatsAppWebhookEvent.update({ where: { id: event.id }, data: { processedAt: new Date() } });
      return { duplicate: true };
    }

    const matchingLeads = phoneNumber
      ? await tx.lead.findMany({ where: { phoneNumber } })
      : [];
    const lead = matchingLeads[0] || null;
    const received = await tx.message.create({
      data: {
        leadId: lead?.id ?? null,
        auditId: lead?.auditId ?? null,
        recipient: incoming.recipient || phoneNumber || safeText(incoming.from, 40),
        phoneNumber,
        messageTemplate: 'text',
        messageBody: body,
        direction: 'INBOUND',
        provider: whatsappProvider(),
        executionMode: 'LIVE',
        providerMessageId: messageId,
        messageSid: messageId,
        messageStatus: 'RECEIVED',
        errorCode: null,
        errorMessage: null,
        isMock: false,
        ...(occurredAt ? { createdAt: occurredAt } : {}),
      },
    });
    await tx.whatsAppMessageStatusHistory.create({
      data: {
        messageId: received.id,
        status: 'RECEIVED',
        occurredAt,
        eventFingerprint,
      },
    });
    if (lead && optOutSource) {
      await tx.lead.updateMany({
        where: { phoneNumber },
        data: {
          whatsappOptIn: false,
          whatsappOptOutAt: occurredAt || new Date(),
          whatsappOptOutSource: optOutSource,
        },
      });
    }
    await tx.whatsAppWebhookEvent.update({ where: { id: event.id }, data: { processedAt: new Date() } });
    return { duplicate: false };
  });
}

async function applyStatusEvent(tx, event, message) {
  const nextStatus = event.messageStatus;
  if (message.direction === 'INBOUND') {
    await tx.whatsAppWebhookEvent.update({ where: { id: event.id }, data: { processedAt: new Date() } });
    return { duplicate: false, pending: false, ignored: true };
  }

  const changedStatus = mayTransition(message.messageStatus, nextStatus);
  if (changedStatus || (['FAILED', 'UNDELIVERED'].includes(nextStatus) && (event.errorCode || event.errorMessage))) {
    await tx.message.updateMany({
      where: { id: message.id, messageStatus: message.messageStatus },
      data: {
        ...(changedStatus ? { messageStatus: nextStatus } : {}),
        ...(['FAILED', 'UNDELIVERED'].includes(nextStatus) ? { errorCode: event.errorCode, errorMessage: event.errorMessage } : {}),
      },
    });
  }
  await tx.whatsAppMessageStatusHistory.create({
    data: {
      messageId: message.id,
      status: nextStatus,
      occurredAt: event.occurredAt,
      errorCode: event.errorCode,
      errorMessage: event.errorMessage,
      eventFingerprint: event.fingerprint,
    },
  });
  await tx.whatsAppWebhookEvent.update({ where: { id: event.id }, data: { processedAt: new Date() } });
  return { duplicate: false, pending: false, changed: changedStatus, messageId: message.id };
}

function twilioStatusDetails(status) {
  return {
    errorCode: status.ErrorCode ? safeText(status.ErrorCode, 64) : null,
    errorMessage: status.ErrorMessage ? safeText(status.ErrorMessage) : null,
  };
}

async function processTwilioStatusUpdate(db, status) {
  const providerMessageId = status.MessageSid || status.SmsMessageSid || status.SmsSid;
  const nextStatus = String(status.MessageStatus || status.SmsStatus || '').toUpperCase();
  const occurredAt = new Date();
  const { errorCode, errorMessage } = twilioStatusDetails(status);
  const eventFingerprint = webhookFingerprint('TWILIO_STATUS', providerMessageId, nextStatus, '', errorCode || '');
  return transaction(db, async (tx) => {
    const event = await createOrReadWebhookEvent(tx, {
      fingerprint: eventFingerprint,
      eventType: 'STATUS',
      providerMessageId,
      messageStatus: nextStatus,
      occurredAt,
      errorCode,
      errorMessage,
      processedAt: null,
    });
    if (event.processedAt) return { duplicate: true, pending: false };
    const message = await tx.message.findUnique({ where: { messageSid: providerMessageId } });
    if (!message) return { duplicate: false, pending: true };
    return applyStatusEvent(tx, event, message);
  });
}

async function reconcilePendingStatusEvents(db, providerMessageId) {
  if (typeof db.whatsAppWebhookEvent?.findMany !== 'function') return;
  const pending = await db.whatsAppWebhookEvent.findMany({
    where: { providerMessageId, eventType: 'STATUS', processedAt: null },
    orderBy: { occurredAt: 'asc' },
  });
  for (const item of pending) {
    const result = await transaction(db, async (tx) => {
      const event = await tx.whatsAppWebhookEvent.findUnique({ where: { fingerprint: item.fingerprint } });
      if (!event || event.processedAt) return { duplicate: true };
      const message = await tx.message.findUnique({ where: { messageSid: providerMessageId } });
      if (!message) return { pending: true };
      return applyStatusEvent(tx, event, message);
    });
    if (result.changed) {
      await recordWhatsAppActivity(db, {
        type: `WHATSAPP_${item.messageStatus}`,
        status: item.messageStatus,
        reference: providerMessageId,
        mode: 'LIVE',
      });
    }
  }
}

const twilioInboundSchema = z.object({
  MessageSid: z.string().min(1).max(64).optional(),
  SmsMessageSid: z.string().min(1).max(64).optional(),
  SmsSid: z.string().min(1).max(64).optional(),
  AccountSid: z.string().regex(/^AC[a-f\d]{32}$/i),
  From: z.string().min(8).max(32),
  To: z.string().min(8).max(32),
  Body: z.string().max(4096).optional().default(''),
  NumMedia: z.string().regex(/^\d{1,3}$/).optional(),
}).refine((value) => Boolean(value.MessageSid || value.SmsMessageSid || value.SmsSid), 'Twilio Message SID is required');

const twilioStatusSchema = z.object({
  MessageSid: z.string().min(1).max(64).optional(),
  SmsMessageSid: z.string().min(1).max(64).optional(),
  SmsSid: z.string().min(1).max(64).optional(),
  AccountSid: z.string().regex(/^AC[a-f\d]{32}$/i),
  MessageStatus: z.string().toLowerCase().pipe(z.enum(['queued', 'sending', 'sent', 'delivered', 'read', 'failed', 'undelivered'])).optional(),
  SmsStatus: z.string().toLowerCase().pipe(z.enum(['queued', 'sending', 'sent', 'delivered', 'read', 'failed', 'undelivered'])).optional(),
  ErrorCode: z.string().max(64).optional(),
  ErrorMessage: z.string().max(500).optional(),
  From: z.string().min(8).max(32),
  To: z.string().min(8).max(32),
}).refine((value) => Boolean(value.MessageSid || value.SmsMessageSid || value.SmsSid), 'Twilio Message SID is required')
  .refine((value) => Boolean(value.MessageStatus || value.SmsStatus), 'Twilio message status is required');

function addTwilioWebhookRoutes(app, db, { send, wrap }) {
  const requireTwilioSignature = (req, callbackUrl) => {
    const signature = req.get('x-twilio-signature');
    if (!verifyTwilioWebhookSignature({
      signature,
      url: process.env[callbackUrl],
      params: req.body,
    })) {
      throw new FetchError('Invalid Twilio webhook signature', 401);
    }
    if (req.body.AccountSid !== process.env.TWILIO_ACCOUNT_SID) {
      throw new FetchError('Twilio webhook account does not match configuration', 403);
    }
  };

  app.post('/api/whatsapp/webhook', express.urlencoded({ extended: false, limit: '64kb' }), wrap(async (req, res) => {
    requireTwilioSignature(req, 'TWILIO_INCOMING_WEBHOOK_URL');
    const parsed = twilioInboundSchema.safeParse(req.body);
    if (!parsed.success) throw new FetchError('Invalid Twilio incoming-message payload', 400);
    const incoming = parsed.data;
    const phoneNumber = normalizeTwilioPhoneNumber(incoming.From);
    const recipient = normalizeTwilioPhoneNumber(incoming.To);
    const configuredSender = normalizeTwilioPhoneNumber(process.env.TWILIO_WHATSAPP_NUMBER);
    if (!phoneNumber || !recipient || recipient !== configuredSender) {
      throw new FetchError('Twilio WhatsApp sender or recipient number does not match configuration', 403);
    }
    const messageId = incoming.MessageSid || incoming.SmsMessageSid || incoming.SmsSid;
    const result = await processInboundMessage(db, {
      id: messageId,
      from: incoming.From,
      recipient,
      timestamp: String(Math.floor(Date.now() / 1000)),
      type: incoming.Body ? 'text' : Number(incoming.NumMedia || 0) > 0 ? 'media' : 'unsupported',
      ...(incoming.Body ? { text: { body: incoming.Body } } : {}),
    });
    if (!result.duplicate) {
      await recordWhatsAppActivity(db, {
        type: 'WHATSAPP_RECEIVED',
        status: 'RECEIVED',
        reference: messageId,
        mode: 'LIVE',
      });
    }
    return res.status(200).type('application/xml').send('<Response></Response>');
  }));

  app.post('/api/whatsapp/status', express.urlencoded({ extended: false, limit: '64kb' }), wrap(async (req, res) => {
    requireTwilioSignature(req, 'TWILIO_STATUS_CALLBACK_URL');
    const parsed = twilioStatusSchema.safeParse(req.body);
    if (!parsed.success) throw new FetchError('Invalid Twilio message-status payload', 400);
    const status = parsed.data;
    const providerMessageId = status.MessageSid || status.SmsMessageSid || status.SmsSid;
    const configuredSender = normalizeTwilioPhoneNumber(process.env.TWILIO_WHATSAPP_NUMBER);
    if (normalizeTwilioPhoneNumber(status.From) !== configuredSender) {
      throw new FetchError('Twilio status callback sender does not match configuration', 403);
    }
    const storedMessage = await db.message.findUnique({ where: { messageSid: providerMessageId } });
    if (storedMessage && normalizeTwilioPhoneNumber(status.To) !== normalizeTwilioPhoneNumber(storedMessage.phoneNumber)) {
      throw new FetchError('Twilio status callback recipient does not match the stored message', 403);
    }
    const result = await processTwilioStatusUpdate(db, status);
    if (result.changed) {
      await recordWhatsAppActivity(db, {
        type: `WHATSAPP_${status.MessageStatus || status.SmsStatus}`.toUpperCase(),
        status: (status.MessageStatus || status.SmsStatus).toUpperCase(),
        reference: providerMessageId,
        mode: 'LIVE',
      });
    }
    return send(res, {
      processed: result.pending ? 0 : result.duplicate ? 0 : 1,
      pendingStatuses: result.pending ? 1 : 0,
      duplicates: result.duplicate ? 1 : 0,
    }, 200, 'Twilio status callback processed');
  }));
}

export function addWhatsAppWebhookRoutes(app, db, { send, wrap }) {
  addTwilioWebhookRoutes(app, db, { send, wrap });
}

function validatedLead(lead) {
  return Boolean(lead?.whatsappOptIn && lead?.consentTimestamp && !lead?.whatsappOptOutAt);
}

function messageData(result, { leadId = null, auditId = null, eventKey = null, direction = 'OUTBOUND' } = {}) {
  return {
    leadId,
    auditId,
    recipient: result.phoneNumber || '',
    messageTemplate: result.templateName || 'text',
    messageStatus: result.messageStatus,
    executionMode: 'LIVE',
    providerMessageId: result.providerMessageId,
    messageSid: result.providerMessageId,
    eventKey,
    direction,
    phoneNumber: result.phoneNumber,
    messageBody: result.messageBody || null,
    provider: whatsappProvider(),
    errorCode: result.errorCode,
    errorMessage: result.errorMessage,
    isMock: false,
  };
}

async function recordAttempt(db, sendMessage, { lead, message, templateName = null }) {
  const saved = await transaction(db, async (tx) => {
    const queued = await tx.message.create({
      data: {
        leadId: lead.id,
        auditId: lead.auditId,
        recipient: lead.phoneNumber,
        messageTemplate: templateName || 'text',
        messageStatus: 'QUEUED',
        executionMode: 'LIVE',
        providerMessageId: null,
        messageSid: null,
        direction: 'OUTBOUND',
        phoneNumber: lead.phoneNumber,
        messageBody: message || null,
        provider: whatsappProvider(),
        isMock: false,
      },
    });
    if (tx.whatsAppMessageStatusHistory?.create) {
      await tx.whatsAppMessageStatusHistory.create({
        data: { messageId: queued.id, status: 'QUEUED' },
      });
    }
    return queued;
  });

  let result;
  try {
    result = await sendMessage();
  } catch {
    result = failedAttempt(
      lead.phoneNumber,
      message || '',
      'NETWORK',
      'Twilio WhatsApp provider request failed unexpectedly',
      templateName,
    );
  }
  const updated = await transaction(db, async (tx) => {
    const persisted = await tx.message.update({
      where: { id: saved.id },
      data: messageData(result, { leadId: lead.id, auditId: lead.auditId }),
    });
    if (result.messageStatus !== 'QUEUED' && tx.whatsAppMessageStatusHistory?.create) {
      await tx.whatsAppMessageStatusHistory.create({
        data: {
          messageId: saved.id,
          status: result.messageStatus,
          errorCode: result.errorCode,
          errorMessage: result.errorMessage,
        },
      });
    }
    return persisted;
  });
  if (result.messageStatus !== 'FAILED') {
    await recordWhatsAppApiSuccess(db).catch(() => {
      console.warn('Twilio WhatsApp connection timestamp could not be saved');
    });
    if (result.providerMessageId) {
      await reconcilePendingStatusEvents(db, result.providerMessageId).catch(() => {
        console.warn('WhatsApp status update could not be reconciled');
      });
    }
  }
  await recordWhatsAppActivity(db, {
    type: result.messageStatus === 'FAILED' ? 'WHATSAPP_FAILED' : 'WHATSAPP_ACCEPTED',
    status: result.messageStatus,
    reference: result.providerMessageId || String(saved.id),
    mode: 'LIVE',
  });
  return { result, saved: updated };
}

export async function notifyLeadSafely(db, notification, lead, eventKey) {
  if (!validatedLead(lead)) return;
  if (eventKey && await db.message.findUnique({ where: { eventKey } })) return;

  let reservation;
  try {
    reservation = await transaction(db, async (tx) => {
      const queued = await tx.message.create({
        data: {
          leadId: lead.id,
          auditId: lead.auditId,
          recipient: lead.phoneNumber,
          messageTemplate: 'notification',
          messageStatus: 'QUEUED',
          executionMode: 'LIVE',
          eventKey,
          direction: 'OUTBOUND',
          phoneNumber: lead.phoneNumber,
          provider: whatsappProvider(),
          isMock: false,
        },
      });
      if (tx.whatsAppMessageStatusHistory?.create) {
        await tx.whatsAppMessageStatusHistory.create({
          data: { messageId: queued.id, status: 'QUEUED' },
        });
      }
      return queued;
    });
  } catch (error) {
    if (error?.code === 'P2002') return;
    console.warn('Twilio WhatsApp notification could not be queued');
    return;
  }

  let result;
  try {
    result = await notification(lead);
  } catch {
    result = failedAttempt(
      lead.phoneNumber,
      '',
      'NETWORK',
      'Twilio WhatsApp provider request failed unexpectedly',
    );
  }
  try {
    await transaction(db, async (tx) => {
      await tx.message.update({
        where: { id: reservation.id },
        data: messageData(result, { leadId: lead.id, auditId: lead.auditId, eventKey }),
      });
      if (result.messageStatus !== 'QUEUED' && tx.whatsAppMessageStatusHistory?.create) {
        await tx.whatsAppMessageStatusHistory.create({
          data: {
            messageId: reservation.id,
            status: result.messageStatus,
            errorCode: result.errorCode,
            errorMessage: result.errorMessage,
          },
        });
      }
    });
  } catch {
    console.warn('Twilio WhatsApp notification response could not be persisted');
    return;
  }
  if (result.messageStatus !== 'FAILED') {
    await recordWhatsAppApiSuccess(db).catch(() => {
      console.warn('Twilio WhatsApp connection timestamp could not be saved');
    });
    if (result.providerMessageId) {
      await reconcilePendingStatusEvents(db, result.providerMessageId).catch(() => {
        console.warn('WhatsApp status update could not be reconciled');
      });
    }
  }
  await recordWhatsAppActivity(db, {
    type: result.messageStatus === 'FAILED' ? 'WHATSAPP_FAILED' : 'WHATSAPP_ACCEPTED',
    status: result.messageStatus,
    reference: result.providerMessageId || String(reservation.id),
    mode: 'LIVE',
  });
}

const manualMessageSchema = z.object({
  leadId: z.number().int().positive().optional(),
  phone: z.string().trim().min(8).max(24).optional(),
  message: z.string().trim().min(1).max(1600).optional(),
  templateName: z.string().trim().min(1).max(512).optional(),
  parameters: z.array(z.string().max(1024)).max(20).optional().default([]),
}).refine((value) => Boolean(value.leadId || value.phone), 'A lead or recipient phone number is required')
  .refine((value) => Boolean(value.message) !== Boolean(value.templateName), 'Provide either message text or a template, not both');

const followUpSchema = z.object({
  message: z.string().trim().min(1).max(1600).optional(),
  templateName: z.string().trim().min(1).max(512).optional(),
  parameters: z.array(z.string().max(1024)).max(20).optional().default([]),
}).refine((value) => Boolean(value.message) !== Boolean(value.templateName), 'Provide either message text or a template');

function parseRequest(schema, value) {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new FetchError('Invalid WhatsApp request', 400);
  return parsed.data;
}

async function resolveConsentedLead(db, { leadId, phone }) {
  let lead = leadId ? await db.lead.findUnique({ where: { id: leadId } }) : null;
  if (leadId && !lead) throw new FetchError('Lead not found', 404);
  const normalizedPhone = phone ? normalizeTwilioPhoneNumber(phone) : null;
  if (phone && !normalizedPhone) throw new FetchError('A valid international E.164 phone number is required', 400);
  if (lead && normalizedPhone && lead.phoneNumber !== normalizedPhone) {
    throw new FetchError('Recipient phone number does not match the selected lead', 400);
  }
  if (!lead && normalizedPhone) {
    const matches = await db.lead.findMany({ where: { phoneNumber: normalizedPhone }, orderBy: { id: 'desc' } });
    lead = matches.find(validatedLead) || matches[0] || null;
  }
  if (!lead) throw new FetchError('A saved lead with WhatsApp consent is required', 403);
  if (!validatedLead(lead)) throw new FetchError('Lead does not have current, explicit WhatsApp consent', 403);
  return lead;
}

async function isCustomerServiceWindowOpen(db, leadId) {
  const inbound = await db.message.findMany({
    where: { leadId, direction: 'INBOUND' },
    orderBy: { createdAt: 'desc' },
    take: 1,
  });
  const lastMessageAt = inbound[0]?.createdAt;
  if (!(lastMessageAt instanceof Date)) return false;
  const age = Date.now() - lastMessageAt.getTime();
  return age >= 0 && age < customerServiceWindowMs;
}

function failedAttempt(phoneNumber, messageBody, errorCode, errorMessage, templateName = null) {
  return {
    provider: whatsappProvider(),
    executionMode: 'LIVE',
    phoneNumber,
    messageBody,
    templateName,
    messageStatus: 'FAILED',
    providerMessageId: null,
    errorCode,
    errorMessage,
    isMock: false,
  };
}

function providerFailureStatus(result) {
  if (['CONFIGURATION', 'TEMPLATE_NOT_CONFIGURED'].includes(result.errorCode)) return 503;
  if (result.httpStatus === 429) return 429;
  if (result.errorCode === 'TIMEOUT') return 504;
  if (['INVALID_PHONE', 'INVALID_MESSAGE', 'INVALID_TEMPLATE', 'TEMPLATE_REQUIRED', 'TEMPLATE_NOT_APPROVED'].includes(result.errorCode)) return 400;
  return 502;
}

export function addWhatsAppManagementRoutes(app, db, { send, wrap }) {
  const requireAdmin = getAdminMiddleware();

  app.get('/api/whatsapp/health', messagingLimit, requireAdmin, wrap(async (_req, res) => {
    const status = await getTwilioWhatsAppConnectionStatus({ db });
    return send(res, status);
  }));

  app.get('/api/whatsapp/templates', messagingLimit, requireAdmin, wrap(async (_req, res) => {
    const result = await listApprovedTwilioTemplates();
    if (!result.success) {
      const status = result.errorCode === 'CONFIGURATION' ? 503 : result.httpStatus === 429 ? 429 : 502;
      return res.status(status).json({ success: false, message: result.errorMessage });
    }
    return send(res, result.templates);
  }));

  app.post('/api/whatsapp/send', messagingLimit, requireAdmin, wrap(async (req, res) => {
    const body = parseRequest(manualMessageSchema, req.body || {});
    const lead = await resolveConsentedLead(db, body);
    const phone = lead.phoneNumber;
    const templateName = body.templateName || null;
    let sendMessage;
    if (templateName) {
      sendMessage = () => sendWhatsAppMessage({
        phone,
        templateName,
        parameters: body.parameters,
      });
    } else if (await isCustomerServiceWindowOpen(db, lead.id)) {
      sendMessage = () => sendWhatsAppMessage({ phone, message: body.message });
    } else {
      sendMessage = async () => failedAttempt(phone, body.message, 'TEMPLATE_REQUIRED', 'An approved template is required outside the 24-hour customer service window');
    }
    const { result, saved } = await recordAttempt(db, sendMessage, {
      lead,
      message: body.message,
      templateName,
    });
    if (result.messageStatus === 'FAILED') {
      return res.status(providerFailureStatus(result)).json({ success: false, message: result.errorMessage, data: publicMessage(saved) });
    }
    return send(res, publicMessage(saved), 201, `${whatsappProvider()} accepted the message; delivery is pending webhook confirmation`);
  }));

  app.post('/api/whatsapp/lead/:leadId/notify', messagingLimit, requireAdmin, wrap(async (req, res) => {
    const id = Number(req.params.leadId);
    if (!Number.isInteger(id) || id < 1) throw new FetchError('Invalid lead id', 400);
    const lead = await db.lead.findUnique({ where: { id } });
    if (!lead) throw new FetchError('Lead not found', 404);
    if (!validatedLead(lead)) throw new FetchError('Lead does not have current, explicit WhatsApp consent', 403);
    const { result, saved } = await recordAttempt(
      db,
      () => sendLeadNotification({ lead }),
      { lead, templateName: process.env.TWILIO_NEW_LEAD_CONTENT_SID || null },
    );
    if (result.messageStatus === 'FAILED') return res.status(providerFailureStatus(result)).json({ success: false, message: result.errorMessage, data: publicMessage(saved) });
    return send(res, publicMessage(saved), 201, `${whatsappProvider()} accepted the message; delivery is pending webhook confirmation`);
  }));

  app.post('/api/whatsapp/lead/:leadId/follow-up', messagingLimit, requireAdmin, wrap(async (req, res) => {
    const id = Number(req.params.leadId);
    if (!Number.isInteger(id) || id < 1) throw new FetchError('Invalid lead id', 400);
    const lead = await db.lead.findUnique({ where: { id } });
    if (!lead) throw new FetchError('Lead not found', 404);
    if (!validatedLead(lead)) throw new FetchError('Lead does not have current, explicit WhatsApp consent', 403);
    const body = parseRequest(followUpSchema, req.body || {});
    const { result, saved } = await recordAttempt(
      db,
      async () => sendFollowUpMessage({
        lead,
        message: body.message,
        templateName: body.templateName,
        parameters: body.parameters,
        customerServiceWindowOpen: await isCustomerServiceWindowOpen(db, lead.id),
      }),
      { lead, message: body.message, templateName: body.templateName || null },
    );
    if (result.messageStatus === 'FAILED') return res.status(providerFailureStatus(result)).json({ success: false, message: result.errorMessage, data: publicMessage(saved) });
    return send(res, publicMessage(saved), 201, `${whatsappProvider()} accepted the message; delivery is pending webhook confirmation`);
  }));

  app.get('/api/whatsapp/lead/:leadId/messages', requireAdmin, wrap(async (req, res) => {
    const id = Number(req.params.leadId);
    if (!Number.isInteger(id) || id < 1) throw new FetchError('Invalid lead id', 400);
    if (!(await db.lead.findUnique({ where: { id } }))) throw new FetchError('Lead not found', 404);
    return send(res, await db.message.findMany({
      where: { leadId: id },
      orderBy: { createdAt: 'desc' },
      include: { statusHistory: { orderBy: { createdAt: 'asc' } } },
    }));
  }));

  app.get('/api/whatsapp/messages/:messageSid', messagingLimit, requireAdmin, wrap(async (req, res) => {
    const message = await db.message.findUnique({ where: { messageSid: req.params.messageSid } });
    if (!message) throw new FetchError('WhatsApp message not found', 404);
    return send(res, {
      ...message,
      statusHistory: await db.whatsAppMessageStatusHistory.findMany({
        where: { messageId: message.id },
        orderBy: { createdAt: 'asc' },
      }),
    });
  }));

  app.get('/api/whatsapp/messages', requireAdmin, wrap(async (_req, res) => {
    return send(res, await db.message.findMany({
      orderBy: { createdAt: 'desc' },
      include: { statusHistory: { orderBy: { createdAt: 'asc' } } },
    }));
  }));
}

export { sendAuditCompletedNotification, sendFollowUpMessage, sendLeadNotification, whatsappConfiguration };
