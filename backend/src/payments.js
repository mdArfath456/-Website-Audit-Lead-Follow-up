import { sign, verify } from './simulator.js';
import crypto from 'node:crypto';
import { z } from 'zod';
import { rateLimit } from 'express-rate-limit';
import { createPayment, verifyWebhook, mapStatus } from './skipcash.js';
import { FIXED_EXTENDED_AUDIT_CURRENCY, FIXED_EXTENDED_AUDIT_MINOR, skipCashEnvironment } from './services/skipcash.service.js';
import { FetchError } from './safeFetch.js';

const live = () => ['sandbox', 'live', 'production'].includes(skipCashEnvironment());
const recordActivity = async (db, data) => {
  if (typeof db.activity?.create === 'function') await db.activity.create({ data });
};
const fixedPrice = () => FIXED_EXTENDED_AUDIT_MINOR;
const fixedCurrency = () => FIXED_EXTENDED_AUDIT_CURRENCY;
const paymentCreationLimit = rateLimit({
  windowMs: 60 * 1000,
  limit: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, message: 'Too many payment creation attempts; try again shortly' },
});
const parseAmountMinor = (value) => {
  if (typeof value !== 'string' || !/^\d+(?:\.\d{1,2})?$/.test(value)) return null;
  const amount = Number(value);
  return Number.isFinite(amount) ? Math.round(amount * 100) : null;
};
async function apply(db, event, alreadyInTransaction = false) {
  if (!['PENDING', 'PAID', 'FAILED', 'CANCELLED', 'REJECTED', 'REFUNDED'].includes(event.status)) throw new FetchError('Invalid status', 400);
  const update = async (tx) => {
    const payment = await tx.payment.findUnique({ where: { providerReference: event.reference }, include: { order: true } });
    if (!payment) throw new FetchError('Payment not found', 404);
    if (event.amount !== payment.order.amount || event.currency !== payment.order.currency) throw new FetchError('Amount or currency mismatch', 400);
    const now = new Date();
    const transitions = {
      PENDING: new Set(['PAID', 'FAILED', 'CANCELLED', 'REJECTED']),
      PAID: new Set(['REFUNDED']),
    };
    if (!transitions[payment.paymentStatus]?.has(event.status)) return { changed: false, protected: true };
    const changed = await tx.payment.updateMany({
      where: { id: payment.id, paymentStatus: payment.paymentStatus },
      data: { paymentStatus: event.status, providerStatus: event.providerStatus || event.status, providerStatusId: event.statusId ?? null, verifiedAt: now, ...(event.status === 'PAID' ? { paidAt: now } : {}) },
    });
    if (!changed.count) {
      if (payment.paymentStatus !== event.status) console.warn(`Conflicting event ignored for payment ${payment.id}`);
      return { changed: false };
    }
    await tx.order.update({ where: { id: payment.orderId }, data: { orderStatus: event.status } });
    return { changed: true };
  };
  return alreadyInTransaction ? update(db) : db.$transaction(update);
}

export function addPaymentRoutes(app, db, { send, wrap }) {
  const needSimulated = () => {
    if (live()) throw new FetchError('The simulator is not available in LIVE mode', 501);
  };
  const include = { payments: true, audit: true };

  app.post('/api/orders', wrap(async (req, res) => {
    const { auditId, leadId = null } = req.body || {};
    if (!Number.isInteger(auditId) || !(await db.audit.findUnique({ where: { id: auditId } }))) throw new FetchError('A valid auditId is required', 400);
    if (leadId !== null) {
      const lead = Number.isInteger(leadId) && (await db.lead.findUnique({ where: { id: leadId } }));
      if (!lead || lead.auditId !== auditId) throw new FetchError('Lead does not belong to this audit', 400);
    }
    const order = await db.order.create({ data: { productName: 'Extended Website Audit', amount: fixedPrice(), currency: fixedCurrency(), auditId, leadId }, include });
    await recordActivity(db, { type: 'ORDER_CREATED', status: 'PENDING', reference: String(order.id), mode: live() ? 'LIVE' : 'SIMULATED' });
    send(res, order, 201, 'Order created');
  }));

  const initiatePayment = async (req, res) => {
    if (live()) throw new FetchError('Customer details are required; use /api/payments/skipcash/create', 400);
    const order = await db.order.findUnique({ where: { id: Number(req.body?.orderId) || 0 }, include: { payments: true, lead: true } });
    if (!order) throw new FetchError('Order not found', 404);
    if (order.payments.length) return send(res, order.payments[0], 200, 'Payment already started');
    if (!order.lead) throw new FetchError('The order needs a lead to start payment', 400);
    const reference = `sim-order-${order.id}`;
    let data;
    if (live()) {
      const provider = await createPayment(order, order.lead);
      data = {
        ...provider,
        providerReference: provider.providerReference,
        providerPaymentId: provider.providerReference,
        transactionId: `order${order.id}`,
        executionMode: 'LIVE',
      };
    } else {
      data = { providerReference: reference, transactionId: `order${order.id}`, executionMode: 'MOCK' };
    }
    console.info(`Payment initiated for order ${order.id} (${data.executionMode})`);
    const payment = await db.payment.upsert({ where: { providerReference: data.providerReference }, update: {}, create: { orderId: order.id, ...data } });
    await recordActivity(db, { type: 'PAYMENT_CREATED', status: 'PENDING', reference: payment.providerReference, mode: payment.executionMode });
    send(res, payment, 201, 'Payment started');
  };
  app.post('/api/payments/skipcash/initiate', wrap(initiatePayment));
  app.post('/api/payments/create', wrap(initiatePayment));

  const createSchema = z.object({
    orderId: z.number().int().positive(),
    firstName: z.string().trim().min(1).max(60),
    lastName: z.string().trim().min(1).max(60),
    email: z.string().trim().email().max(255),
    phoneNumber: z.string().trim().regex(/^\+[1-9]\d{7,14}$/),
    street: z.string().trim().max(60).optional().default(''),
    city: z.string().trim().max(40).optional().default(''),
    state: z.string().trim().max(2).optional().default(''),
    country: z.string().trim().max(2).optional().default(''),
    postalCode: z.string().trim().max(5).optional().default(''),
  }).refine((value) => [value.street, value.city, value.state, value.country, value.postalCode].join('').length <= 50, {
    message: 'Billing address fields must total no more than 50 characters',
  });

  app.post('/api/payments/skipcash/create', paymentCreationLimit, wrap(async (req, res) => {
    const parsed = createSchema.safeParse(req.body);
    if (!parsed.success) throw new FetchError('Invalid customer information', 400);
    const customer = parsed.data;
    const order = await db.order.findUnique({
      where: { id: customer.orderId },
      include: { payments: true, lead: true },
    });
    if (!order) throw new FetchError('Order not found', 404);
    if (order.amount !== fixedPrice() || order.currency !== fixedCurrency())
      throw new FetchError('Payment amount or currency mismatch', 400);
    const paidPayment = order.payments.find((payment) => payment.paymentStatus === 'PAID');
    if (paidPayment) return send(res, paidPayment, 200, 'Order already paid');
    const pendingPayment = order.payments.find((payment) => payment.paymentStatus === 'PENDING');
    if (pendingPayment) return send(res, pendingPayment, 200, 'Payment already started');

    if (db.paymentCreationLock?.deleteMany && db.paymentCreationLock?.create) {
      await db.paymentCreationLock.deleteMany({
        where: { orderId: order.id, createdAt: { lt: new Date(Date.now() - 60_000) } },
      });
      try {
        await db.paymentCreationLock.create({ data: { orderId: order.id } });
      } catch (error) {
        if (error?.code === 'P2002') throw new FetchError('Payment creation is already in progress', 409);
        throw error;
      }
    }

    const prefix = `o${order.id}-`;
    const transactionId = `${prefix}${crypto.randomUUID().replace(/-/g, '').slice(0, 40 - prefix.length)}`;
    const customerName = `${customer.firstName} ${customer.lastName}`.trim();
    let payment;
    try {
      let data;
      if (live()) {
        const provider = await createPayment(order, { ...customer, name: customerName, phone: customer.phoneNumber, transactionId });
        data = {
          ...provider,
          providerReference: provider.providerReference,
          providerPaymentId: provider.providerPaymentId,
          transactionId,
          executionMode: 'LIVE',
        };
      } else {
        data = {
          providerReference: `sim-order-${order.id}-${crypto.randomUUID()}`,
          transactionId,
          executionMode: 'MOCK',
        };
      }
      payment = await db.payment.create({
        data: {
          orderId: order.id,
          provider: 'SKIPCASH',
          ...data,
          customerName,
          customerEmail: customer.email,
          customerPhone: customer.phoneNumber,
          environment: live() ? skipCashEnvironment() : 'simulated',
        },
      });
      await db.order.update({ where: { id: order.id }, data: { orderStatus: 'PENDING' } });
    } finally {
      if (db.paymentCreationLock?.deleteMany) {
        await db.paymentCreationLock.deleteMany({ where: { orderId: order.id } });
      }
    }
    await recordActivity(db, {
      type: 'PAYMENT_CREATED',
      status: 'PENDING',
      reference: payment.providerReference,
      mode: payment.executionMode,
    });
    send(res, payment, 201, 'Payment started');
  }));

  app.get('/api/payments/history', wrap(async (_req, res) => {
    send(res, await db.payment.findMany({
      include: { order: true },
      orderBy: { createdAt: 'desc' },
    }));
  }));

  app.get('/api/payments/:orderId', wrap(async (req, res) => {
    const id = Number(req.params.orderId) || 0;
    const order = await db.order.findUnique({ where: { id }, include });
    if (!order && typeof db.payment?.findUnique === 'function') {
      const payment = await db.payment.findUnique({ where: { id }, include: { order: true } });
      if (payment) return send(res, payment);
    }
    if (!order) throw new FetchError('Order not found', 404);
    send(res, order);
  }));

  app.get('/api/orders', wrap(async (_req, res) => send(res, await db.order.findMany({ include, orderBy: { id: 'desc' } }))));
  app.get('/api/orders/:id', wrap(async (req, res) => {
    const order = await db.order.findUnique({ where: { id: Number(req.params.id) || 0 }, include });
    if (!order) throw new FetchError('Order not found', 404);
    send(res, order);
  }));

  app.post('/api/payments/skipcash/verify', wrap(async (req, res) => {
    const orderId = Number(req.body?.orderId);
    if (!Number.isInteger(orderId) || orderId < 1) throw new FetchError('Valid orderId is required', 400);
    const order = await db.order.findUnique({ where: { id: orderId }, include });
    const payment = order?.payments?.[0];
    if (!order || !payment) throw new FetchError('Payment not found', 404);
    send(res, {
      changed: false,
      paymentStatus: payment.paymentStatus,
      verifiedAt: payment.verifiedAt,
      confirmationSource: payment.executionMode === 'LIVE' ? 'SIGNED_WEBHOOK' : 'SIMULATED',
    });
  }));

  app.post('/api/payments/webhook/skipcash', (req, _res, next) => {
    req.url = '/api/payments/skipcash/webhook';
    next();
  });

  app.post('/api/payments/skipcash/webhook', wrap(async (req, res) => {
    if (live()) {
      const body = req.body || {};
      const parsed = z.object({
        PaymentId: z.string().min(1).max(64),
        Amount: z.string().regex(/^\d+(?:\.\d{1,2})?$/),
        StatusId: z.union([z.number().int(), z.string().regex(/^\d+$/)]).transform(Number),
        TransactionId: z.string().max(40).nullable().optional(),
        Custom1: z.string().max(300).nullable().optional(),
        VisaId: z.string().min(1).max(100),
      }).safeParse(body);
      if (!parsed.success) throw new FetchError('Invalid SkipCash webhook fields', 400);
      try {
        verifyWebhook(body, req.get('authorization'));
      } catch (error) {
        if (typeof db.paymentWebhook?.create === 'function') {
          const invalidFingerprint = `invalid:${crypto.createHash('sha256').update(`${JSON.stringify(body)}:${req.get('authorization') || ''}`).digest('hex')}`;
          try {
            await db.paymentWebhook.create({
              data: { fingerprint: invalidFingerprint, statusId: Number(body.StatusId), signatureValid: false, processingResult: 'REJECTED_INVALID_SIGNATURE' },
            });
          } catch (recordError) {
            if (recordError?.code !== 'P2002') throw recordError;
          }
        }
        throw error;
      }
      const canonical = ['PaymentId', 'Amount', 'StatusId', 'TransactionId', 'Custom1', 'VisaId']
        .map((key) => [key, body[key] ?? null]);
      const fingerprint = `valid:${crypto.createHash('sha256').update(JSON.stringify(canonical)).digest('hex')}`;
      if (typeof db.paymentWebhook?.findUnique === 'function') {
        const existing = await db.paymentWebhook.findUnique({ where: { fingerprint } });
        if (existing) {
          await recordActivity(db, { type: 'PAYMENT_WEBHOOK_DUPLICATE', status: 'IGNORED', reference: fingerprint });
          return send(res, { changed: false, duplicate: true });
        }
      }
      const payment = await db.payment.findUnique({ where: { providerReference: String(body.PaymentId) }, include: { order: true } });
      const status = mapStatus(parsed.data.StatusId);
      // Failed retries arrive with new IDs, so unknown payments are acknowledged and ignored.
      if (!payment || payment.executionMode !== 'LIVE' || !status) {
        if (typeof db.paymentWebhook?.create === 'function') await db.paymentWebhook.create({
          data: { fingerprint, paymentId: payment?.id ?? null, statusId: parsed.data.StatusId, signatureValid: true, processingResult: 'IGNORED_UNKNOWN_OR_UNFINISHED' },
        });
        return send(res, { changed: false, ignored: true });
      }
      await recordActivity(db, { type: 'PAYMENT_WEBHOOK_RECEIVED', status: status, reference: body.PaymentId, mode: 'LIVE', details: `StatusId=${body.StatusId}` });
      const expectedTransactionId = payment.transactionId || `order${payment.orderId}`;
      if (body.TransactionId && body.TransactionId !== expectedTransactionId)
        throw new FetchError('Order mismatch', 400);
      if (payment.transactionId && body.TransactionId !== payment.transactionId)
        throw new FetchError('Transaction reference is required and must match', 400);
      if (body.Currency !== undefined && String(body.Currency).toUpperCase() !== payment.order.currency)
        throw new FetchError('Payment currency mismatch', 400);
      const amount = parseAmountMinor(body.Amount);
      if (amount === null) throw new FetchError('Invalid payment amount', 400);
      const event = { reference: payment.providerReference, status, amount, currency: payment.order.currency, statusId: parsed.data.StatusId, providerStatus: status };
      let result;
      if (typeof db.paymentWebhook?.create === 'function') {
        try {
          result = await db.$transaction(async (tx) => {
            const applied = await apply(tx, event, true);
            await tx.paymentWebhook.create({
              data: { fingerprint, paymentId: payment.id, statusId: parsed.data.StatusId, signatureValid: true, processingResult: applied.changed ? 'UPDATED' : 'IGNORED_DUPLICATE_OR_PROTECTED' },
            });
            return applied;
          });
        } catch (error) {
          if (error?.code === 'P2002') return send(res, { changed: false, duplicate: true });
          throw error;
        }
      } else {
        result = await apply(db, event);
      }
      console.info(`SkipCash webhook for payment ${payment.id}: ${status}, changed=${result.changed}`);
      return send(res, result);
    }
    if (!verify(req.body || {}, req.get('x-simulated-signature'))) throw new FetchError('Invalid signature', 401);
    send(res, await apply(db, req.body));
  }));

  app.post('/api/payments/skipcash/simulate', wrap(async (req, res) => {
    needSimulated();
    const order = await db.order.findUnique({ where: { id: Number(req.body?.orderId) || 0 }, include });
    if (!order?.payments[0]) throw new FetchError('Start the payment first', 400);
    const event = { reference: order.payments[0].providerReference, status: req.body.outcome, amount: order.amount, currency: order.currency };
    if (!verify(event, sign(event))) throw new FetchError('Invalid signature', 401);
    send(res, await apply(db, event));
  }));

  app.get('/api/activity', wrap(async (_req, res) => {
    const [audits, leads, messages, orders, payments] = await Promise.all([
      db.audit.findMany({ orderBy: { id: 'desc' }, take: 100 }),
      db.lead.findMany({ orderBy: { id: 'desc' }, take: 100 }),
      db.emailMessage.findMany({ orderBy: { id: 'desc' }, take: 100 }),
      db.order.findMany({ orderBy: { id: 'desc' }, take: 100 }),
      db.payment.findMany({ orderBy: { id: 'desc' }, take: 100 }),
    ]);
    const item = (type, id, at, status, link, mode) => ({ type, id, at, status, link, mode });
    send(res, [
      ...audits.map((a) => item('Audit', a.id, a.createdAt, a.auditStatus, `/audits/${a.id}`)),
      ...leads.map((l) => item('Lead created', l.id, l.createdAt, l.emailConsent ? 'EMAIL OPTED IN' : 'NO EMAIL CONSENT', `/audits/${l.auditId}`)),
      ...messages.map((m) => item('Email message', m.id, m.createdAt, m.status, `/emails/${m.id}`, 'SMTP')),
      ...orders.map((o) => item('Order created', o.id, o.createdAt, 'PENDING', '/orders')),
      ...payments.map((p) => item('Payment initialized', p.id, p.createdAt, 'PENDING', '/orders', p.executionMode)),
      ...payments.filter((p) => p.verifiedAt).map((p) => item('Payment status updated', p.id, p.verifiedAt, p.paymentStatus, '/orders', p.executionMode)),
    ].sort((a, b) => new Date(b.at) - new Date(a.at)));
  }));
}
