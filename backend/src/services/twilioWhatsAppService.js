import twilio from 'twilio';

const TWILIO_PROVIDER = 'TWILIO';
const PHONE_NUMBER_PATTERN = /^\+[1-9]\d{7,14}$/;
const CONTENT_SID_PATTERN = /^HX[a-f\d]{32}$/i;

export function normalizeTwilioPhoneNumber(value) {
  if (typeof value !== 'string') return null;
  const phone = value.trim().replace(/^whatsapp:/i, '').replace(/[()\s.-]/g, '');
  return PHONE_NUMBER_PATTERN.test(phone) ? phone : null;
}

function validCallbackUrl(value) {
  if (!value) return false;
  try {
    const url = new URL(value);
    return url.protocol === 'https:'
      || (url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname));
  } catch {
    return false;
  }
}

function validCallbackEndpoint(value, path) {
  if (!validCallbackUrl(value)) return false;
  try {
    return new URL(value).pathname.replace(/\/+$/, '') === path;
  } catch {
    return false;
  }
}

export function twilioWhatsAppConfiguration(env = process.env) {
  const missing = [];
  const invalid = [];
  const accountSid = String(env.TWILIO_ACCOUNT_SID || '').trim();
  const authToken = String(env.TWILIO_AUTH_TOKEN || '').trim();
  const sender = normalizeTwilioPhoneNumber(env.TWILIO_WHATSAPP_NUMBER);
  const incomingUrl = String(env.TWILIO_INCOMING_WEBHOOK_URL || '').trim();
  const statusUrl = String(env.TWILIO_STATUS_CALLBACK_URL || '').trim();
  const serviceSid = String(env.TWILIO_MESSAGING_SERVICE_SID || '').trim();
  const callbackUrlsConfigured = validCallbackEndpoint(incomingUrl, '/api/whatsapp/webhook')
    && validCallbackEndpoint(statusUrl, '/api/whatsapp/status');

  if (String(env.WHATSAPP_MODE || '').trim().toUpperCase() !== 'TWILIO') invalid.push('WHATSAPP_MODE');
  if (!accountSid) missing.push('TWILIO_ACCOUNT_SID');
  else if (!/^AC[a-f\d]{32}$/i.test(accountSid)) invalid.push('TWILIO_ACCOUNT_SID');
  if (!authToken) missing.push('TWILIO_AUTH_TOKEN');
  if (!String(env.TWILIO_WHATSAPP_NUMBER || '').trim()) missing.push('TWILIO_WHATSAPP_NUMBER');
  else if (!sender) invalid.push('TWILIO_WHATSAPP_NUMBER');
  if (!incomingUrl) missing.push('TWILIO_INCOMING_WEBHOOK_URL');
  else if (!validCallbackEndpoint(incomingUrl, '/api/whatsapp/webhook')) invalid.push('TWILIO_INCOMING_WEBHOOK_URL');
  if (!statusUrl) missing.push('TWILIO_STATUS_CALLBACK_URL');
  else if (!validCallbackEndpoint(statusUrl, '/api/whatsapp/status')) invalid.push('TWILIO_STATUS_CALLBACK_URL');
  if (serviceSid && !/^MG[a-f\d]{32}$/i.test(serviceSid)) invalid.push('TWILIO_MESSAGING_SERVICE_SID');

  const canSend = Boolean(
    String(env.WHATSAPP_MODE || '').trim().toUpperCase() === 'TWILIO'
      && /^AC[a-f\d]{32}$/i.test(accountSid) && authToken && sender
      && callbackUrlsConfigured
      && !invalid.includes('TWILIO_ACCOUNT_SID')
      && !invalid.includes('TWILIO_WHATSAPP_NUMBER'),
  );
  const canReceiveWebhooks = Boolean(authToken && callbackUrlsConfigured);
  return {
    provider: TWILIO_PROVIDER,
    configured: missing.length === 0 && invalid.length === 0,
    canSend,
    canReceiveWebhooks,
    canManageTemplates: canSend,
    missing,
    invalid,
    senderConfigured: Boolean(sender),
    callbackUrlsConfigured,
  };
}

function maskedAccountSid(value) {
  const accountSid = String(value || '').trim();
  return accountSid.length > 8 ? `${accountSid.slice(0, 4)}…${accountSid.slice(-4)}` : null;
}

export function publicMessage(message) {
  if (!message) return message;
  const phoneNumber = message.phoneNumber || message.recipient || '';
  const masked = typeof phoneNumber === 'string' ? `****${phoneNumber.slice(-4)}` : null;
  return { ...message, recipient: masked, phoneNumber: masked };
}

export async function recordWhatsAppApiSuccess(db, at = new Date()) {
  if (typeof db.whatsAppIntegration?.upsert !== 'function') return;
  await db.whatsAppIntegration.upsert({
    where: { id: 1 },
    create: { id: 1, lastSuccessfulApiRequest: at },
    update: { lastSuccessfulApiRequest: at },
  });
}

function redactSecrets(value, env) {
  let safe = String(value || '');
  for (const secret of [env.TWILIO_AUTH_TOKEN, env.TWILIO_ACCOUNT_SID]) {
    if (typeof secret === 'string' && secret.trim()) safe = safe.split(secret.trim()).join('[redacted]');
  }
  return safe.replace(/[\r\n\t]+/g, ' ').slice(0, 500);
}

function failure(phoneNumber, messageBody, errorCode, errorMessage, templateName = null, env = process.env, httpStatus = null) {
  return {
    provider: TWILIO_PROVIDER,
    executionMode: 'LIVE',
    phoneNumber,
    messageBody,
    templateName,
    messageStatus: 'FAILED',
    providerMessageId: null,
    errorCode: errorCode == null ? null : String(errorCode).slice(0, 64),
    errorMessage: redactSecrets(errorMessage, env) || 'Twilio WhatsApp request failed',
    httpStatus,
    isMock: false,
  };
}

function normalizeContentVariables(parameters) {
  if (!Array.isArray(parameters) || parameters.length > 100
    || parameters.some((value) => typeof value !== 'string' || value.length > 1024)) return null;
  return Object.fromEntries(parameters.map((value, index) => [String(index + 1), value]));
}

function normalizeStatus(value) {
  const status = String(value || '').toUpperCase();
  if (['QUEUED', 'SENDING', 'SENT', 'DELIVERED', 'READ', 'FAILED', 'UNDELIVERED'].includes(status)) return status;
  if (['ACCEPTED', 'SCHEDULED'].includes(status)) return 'QUEUED';
  return 'QUEUED';
}

function configurationFailure(configuration, phoneNumber, messageBody, templateName, env) {
  const fields = [...configuration.missing.map((key) => `missing ${key}`), ...configuration.invalid.map((key) => `invalid ${key}`)];
  return failure(phoneNumber, messageBody, 'CONFIGURATION', `Twilio WhatsApp configuration is incomplete: ${fields.join(', ')}`, templateName, env, 503);
}

export async function listApprovedTwilioTemplates({ env = process.env, client } = {}) {
  const configuration = twilioWhatsAppConfiguration(env);
  if (!configuration.canManageTemplates) {
    return {
      success: false,
      templates: [],
      errorCode: 'CONFIGURATION',
      errorMessage: `Twilio WhatsApp template configuration is incomplete: ${configuration.missing.join(', ')}`,
    };
  }

  try {
    const twilioClient = client || twilio(env.TWILIO_ACCOUNT_SID.trim(), env.TWILIO_AUTH_TOKEN.trim());
    const contents = await twilioClient.content.v1.contentAndApprovals.list({ limit: 100 });
    const templates = contents
      .filter((content) => String(content.approvalRequests?.whatsapp?.status || '').toLowerCase() === 'approved')
      .map((content) => ({
        sid: content.sid,
        name: content.friendlyName || content.sid,
        language: content.language || '',
        status: 'APPROVED',
      }));
    return { success: true, templates };
  } catch (error) {
    return {
      success: false,
      templates: [],
      errorCode: error?.code || 'TWILIO_API',
      httpStatus: error?.status || error?.statusCode || null,
      errorMessage: redactSecrets(error?.message || 'Twilio template lookup failed', env),
    };
  }
}

export async function sendTwilioWhatsAppMessage({
  phone,
  message,
  templateName,
  parameters = [],
  contentSid,
  contentVariables,
  env = process.env,
  client,
} = {}) {
  const phoneNumber = normalizeTwilioPhoneNumber(phone);
  const messageBody = typeof message === 'string' ? message.trim() : '';
  const resolvedContentSid = String(contentSid || templateName || '').trim();
  if (!phoneNumber) return failure(null, messageBody, 'INVALID_PHONE', 'A valid international E.164 WhatsApp number is required', resolvedContentSid || null, env, 400);
  if (!resolvedContentSid && (!messageBody || messageBody.length > 1600)) {
    return failure(phoneNumber, messageBody, 'INVALID_MESSAGE', 'Message text must contain 1 to 1600 characters', null, env, 400);
  }
  if (resolvedContentSid && !CONTENT_SID_PATTERN.test(resolvedContentSid)) {
    return failure(phoneNumber, '', 'INVALID_TEMPLATE', 'Twilio templates require a valid Content SID beginning with HX', resolvedContentSid, env, 400);
  }
  const variables = contentVariables || normalizeContentVariables(parameters);
  if (resolvedContentSid && (!variables || typeof variables !== 'object' || Array.isArray(variables)
    || Object.values(variables).some((value) => typeof value !== 'string' || value.length > 1024))) {
    return failure(phoneNumber, '', 'INVALID_TEMPLATE', 'Template variables must be a valid map of text values', resolvedContentSid, env, 400);
  }

  const configuration = twilioWhatsAppConfiguration(env);
  if (!configuration.canSend) return configurationFailure(configuration, phoneNumber, messageBody, resolvedContentSid || null, env);

  let twilioClient;
  try {
    twilioClient = client || twilio(env.TWILIO_ACCOUNT_SID.trim(), env.TWILIO_AUTH_TOKEN.trim());
    if (resolvedContentSid) {
      const approval = await twilioClient.content.v1.contents(resolvedContentSid).approvalFetch().fetch();
      if (String(approval.whatsapp?.status || '').toLowerCase() !== 'approved') {
        return failure(phoneNumber, '', 'TEMPLATE_NOT_APPROVED', 'The requested Twilio WhatsApp template is not approved', resolvedContentSid, env, 400);
      }
    }

    const messagingServiceSid = env.TWILIO_MESSAGING_SERVICE_SID?.trim();
    const created = await twilioClient.messages.create({
      ...(messagingServiceSid
        ? { messagingServiceSid }
        : { from: `whatsapp:${normalizeTwilioPhoneNumber(env.TWILIO_WHATSAPP_NUMBER)}` }),
      to: `whatsapp:${phoneNumber}`,
      ...(resolvedContentSid
        ? {
          contentSid: resolvedContentSid,
          ...(Object.keys(variables).length ? { contentVariables: JSON.stringify(variables) } : {}),
        }
        : { body: messageBody }),
      ...(env.TWILIO_STATUS_CALLBACK_URL?.trim()
        ? { statusCallback: env.TWILIO_STATUS_CALLBACK_URL.trim() }
        : {}),
    });
    if (typeof created?.sid !== 'string' || !created.sid.trim()) {
      return failure(phoneNumber, messageBody, 'INVALID_RESPONSE', 'Twilio returned no trackable Message SID', resolvedContentSid || null, env);
    }
    return {
      provider: TWILIO_PROVIDER,
      executionMode: 'LIVE',
      phoneNumber,
      messageBody,
      templateName: resolvedContentSid || null,
      messageStatus: normalizeStatus(created.status),
      providerMessageId: created.sid,
      errorCode: null,
      errorMessage: null,
      isMock: false,
    };
  } catch (error) {
    return failure(
      phoneNumber,
      messageBody,
      error?.code || 'TWILIO_API',
      error?.message || 'Twilio WhatsApp request failed',
      resolvedContentSid || null,
      env,
      error?.status || error?.statusCode || null,
    );
  }
}

export async function getTwilioWhatsAppConnectionStatus({ db, env = process.env, client } = {}) {
  const configuration = twilioWhatsAppConfiguration(env);
  const previous = await db?.whatsAppIntegration?.findUnique?.({ where: { id: 1 } });
  if (!configuration.canSend) {
    return {
      provider: TWILIO_PROVIDER,
      connected: false,
      accountSid: maskedAccountSid(env.TWILIO_ACCOUNT_SID),
      phoneNumber: normalizeTwilioPhoneNumber(env.TWILIO_WHATSAPP_NUMBER),
      configuration,
      lastSuccessfulApiRequest: previous?.lastSuccessfulApiRequest || null,
    };
  }
  try {
    const twilioClient = client || twilio(env.TWILIO_ACCOUNT_SID.trim(), env.TWILIO_AUTH_TOKEN.trim());
    const account = await twilioClient.api.accounts(env.TWILIO_ACCOUNT_SID.trim()).fetch();
    const checkedAt = new Date();
    if (typeof db?.whatsAppIntegration?.upsert === 'function') {
      await db.whatsAppIntegration.upsert({
        where: { id: 1 },
        create: { id: 1, lastSuccessfulApiRequest: checkedAt },
        update: { lastSuccessfulApiRequest: checkedAt },
      });
    }
    return {
      provider: TWILIO_PROVIDER,
      connected: Boolean(account?.sid),
      accountSid: maskedAccountSid(account.sid),
      phoneNumber: normalizeTwilioPhoneNumber(env.TWILIO_WHATSAPP_NUMBER),
      accountStatus: account?.status || null,
      configuration,
      lastSuccessfulApiRequest: checkedAt,
    };
  } catch (error) {
    return {
      provider: TWILIO_PROVIDER,
      connected: false,
      accountSid: maskedAccountSid(env.TWILIO_ACCOUNT_SID),
      phoneNumber: null,
      configuration,
      lastSuccessfulApiRequest: previous?.lastSuccessfulApiRequest || null,
      error: redactSecrets(error?.message || 'Twilio connection check failed', env),
      errorCode: error?.code || null,
      httpStatus: error?.status || error?.statusCode || null,
    };
  }
}

export function verifyTwilioWebhookSignature({ signature, url, params, env = process.env } = {}) {
  const authToken = String(env.TWILIO_AUTH_TOKEN || '').trim();
  if (!authToken || !signature || !url || !params || typeof params !== 'object') return false;
  try {
    return twilio.validateRequest(authToken, signature, url, params);
  } catch {
    return false;
  }
}
