import crypto from 'node:crypto';

const META_PROVIDER = 'META_WHATSAPP';
const GRAPH_API_ORIGIN = 'https://graph.facebook.com';
const PHONE_NUMBER_PATTERN = /^\+[1-9]\d{7,14}$/;
const TEMPLATE_NAME_PATTERN = /^[a-z0-9_]{1,512}$/;
const LANGUAGE_PATTERN = /^[a-z]{2,3}(?:_[A-Z]{2})?$/;
const REQUEST_TIMEOUT_MS = 10000;

export function normalizePhoneNumber(value) {
  if (typeof value !== 'string') return null;
  const phone = value.trim().replace(/[()\s.-]/g, '');
  return PHONE_NUMBER_PATTERN.test(phone) ? phone : null;
}

export function normalizeMetaPhoneNumber(value) {
  if (typeof value !== 'string') return null;
  const normalized = value.trim().replace(/[()\s.-]/g, '');
  if (PHONE_NUMBER_PATTERN.test(normalized)) return normalized;
  return /^\d{8,15}$/.test(normalized) && normalized[0] !== '0' ? `+${normalized}` : null;
}

export function whatsappConfiguration(env = process.env) {
  const missing = [];
  const invalid = [];
  const required = [
    'META_WHATSAPP_ACCESS_TOKEN',
    'META_WHATSAPP_PHONE_NUMBER_ID',
    'META_WHATSAPP_BUSINESS_ACCOUNT_ID',
    'META_WHATSAPP_APP_SECRET',
    'META_WHATSAPP_VERIFY_TOKEN',
    'META_WHATSAPP_API_VERSION',
  ];
  for (const name of required) {
    if (!String(env[name] || '').trim()) missing.push(name);
  }

  const phoneNumberId = String(env.META_WHATSAPP_PHONE_NUMBER_ID || '').trim();
  const businessAccountId = String(env.META_WHATSAPP_BUSINESS_ACCOUNT_ID || '').trim();
  const apiVersion = String(env.META_WHATSAPP_API_VERSION || '').trim();
  if (phoneNumberId && !/^\d{6,30}$/.test(phoneNumberId)) invalid.push('META_WHATSAPP_PHONE_NUMBER_ID');
  if (businessAccountId && !/^\d{6,30}$/.test(businessAccountId)) invalid.push('META_WHATSAPP_BUSINESS_ACCOUNT_ID');
  if (apiVersion && !/^v\d+\.\d+$/.test(apiVersion)) invalid.push('META_WHATSAPP_API_VERSION');
  if (String(env.META_WHATSAPP_ACCESS_TOKEN || '').trim().length > 4096) invalid.push('META_WHATSAPP_ACCESS_TOKEN');
  if (String(env.META_WHATSAPP_VERIFY_TOKEN || '').trim().length > 256) invalid.push('META_WHATSAPP_VERIFY_TOKEN');

  const sendReady = Boolean(
    String(env.META_WHATSAPP_ACCESS_TOKEN || '').trim()
      && phoneNumberId && /^\d{6,30}$/.test(phoneNumberId)
      && apiVersion && /^v\d+\.\d+$/.test(apiVersion),
  );
  const webhookReady = Boolean(
    String(env.META_WHATSAPP_APP_SECRET || '').trim()
      && String(env.META_WHATSAPP_VERIFY_TOKEN || '').trim(),
  );
  return {
    provider: META_PROVIDER,
    configured: missing.length === 0 && invalid.length === 0,
    canSend: sendReady && !invalid.includes('META_WHATSAPP_PHONE_NUMBER_ID') && !invalid.includes('META_WHATSAPP_API_VERSION'),
    canReceiveWebhooks: webhookReady,
    canManageTemplates: sendReady && Boolean(businessAccountId) && !invalid.includes('META_WHATSAPP_BUSINESS_ACCOUNT_ID'),
    missing,
    invalid,
    phoneNumberIdConfigured: Boolean(phoneNumberId),
    apiVersion: apiVersion && /^v\d+\.\d+$/.test(apiVersion) ? apiVersion : null,
  };
}

function redactSecrets(value, env) {
  let safe = String(value || '');
  for (const secret of [env.META_WHATSAPP_ACCESS_TOKEN, env.META_WHATSAPP_APP_SECRET]) {
    if (secret?.trim()) safe = safe.split(secret.trim()).join('[redacted]');
  }
  return safe.replace(/[\r\n\t]+/g, ' ').slice(0, 500);
}

function failure(phoneNumber, messageBody, errorMessage, errorCode = null, templateName = null, env = process.env, httpStatus = null) {
  return {
    provider: META_PROVIDER,
    executionMode: 'LIVE',
    phoneNumber,
    messageBody,
    templateName,
    messageStatus: 'FAILED',
    providerMessageId: null,
    errorCode: errorCode == null ? null : String(errorCode).slice(0, 64),
    errorMessage: redactSecrets(errorMessage, env) || 'Meta WhatsApp request failed',
    httpStatus,
    isMock: false,
  };
}

async function graphRequest(path, {
  env = process.env,
  fetchImpl = globalThis.fetch,
  method = 'GET',
  body,
} = {}) {
  const config = whatsappConfiguration(env);
  if (!config.canSend) {
    const missing = config.missing.filter((name) => [
      'META_WHATSAPP_ACCESS_TOKEN',
      'META_WHATSAPP_PHONE_NUMBER_ID',
      'META_WHATSAPP_API_VERSION',
    ].includes(name));
    const invalid = config.invalid.filter((name) => [
      'META_WHATSAPP_PHONE_NUMBER_ID',
      'META_WHATSAPP_API_VERSION',
    ].includes(name));
    return {
      success: false,
      errorCode: 'CONFIGURATION',
      errorMessage: `Meta WhatsApp sending configuration is incomplete${missing.length ? `: missing ${missing.join(', ')}` : ''}${invalid.length ? `: invalid ${invalid.join(', ')}` : ''}`,
    };
  }
  if (typeof fetchImpl !== 'function') {
    return { success: false, errorCode: 'NETWORK', errorMessage: 'Node fetch is unavailable' };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const response = await fetchImpl(`${GRAPH_API_ORIGIN}/${config.apiVersion}/${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${String(env.META_WHATSAPP_ACCESS_TOKEN).trim()}`,
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
      signal: controller.signal,
    });
    let data;
    try {
      data = await response.json();
    } catch {
      data = {};
    }
    if (!response.ok) {
      const error = data?.error || {};
      const code = Number(error.code);
      const isRateLimit = response.status === 429 || [4, 17, 32, 613, 80004].includes(code);
      return {
        success: false,
        errorCode: error.code ?? response.status,
        errorMessage: redactSecrets(error.message || `Meta Graph API returned HTTP ${response.status}`, env),
        httpStatus: isRateLimit ? 429 : response.status,
      };
    }
    return { success: true, data };
  } catch (error) {
    return {
      success: false,
      errorCode: error?.name === 'AbortError' ? 'TIMEOUT' : 'NETWORK',
      errorMessage: error?.name === 'AbortError'
        ? 'Meta Graph API request timed out'
        : redactSecrets(error?.message || 'Meta Graph API network request failed', env),
    };
  } finally {
    clearTimeout(timer);
  }
}

async function fetchApprovedTemplates({ env = process.env, fetchImpl = globalThis.fetch } = {}) {
  const config = whatsappConfiguration(env);
  if (!config.canManageTemplates) {
    return {
      success: false,
      templates: [],
      errorCode: 'CONFIGURATION',
      errorMessage: 'Meta WhatsApp business account configuration is required to verify approved templates',
    };
  }
  const templates = [];
  let after = '';
  for (let page = 0; page < 20; page += 1) {
    const query = new URLSearchParams({ fields: 'name,status,language', limit: '100' });
    if (after) query.set('after', after);
    const result = await graphRequest(
      `${String(env.META_WHATSAPP_BUSINESS_ACCOUNT_ID).trim()}/message_templates?${query.toString()}`,
      { env, fetchImpl },
    );
    if (!result.success) return { ...result, templates: [] };
    if (!Array.isArray(result.data?.data)) {
      return { success: false, templates: [], errorCode: 'INVALID_RESPONSE', errorMessage: 'Meta returned an invalid template list' };
    }
    templates.push(...result.data.data.filter((item) => (
      typeof item?.name === 'string'
      && typeof item?.language === 'string'
      && typeof item?.status === 'string'
    )));
    const next = result.data?.paging?.cursors?.after;
    if (!result.data?.paging?.next || !next || next === after) break;
    after = next;
  }
  return { success: true, templates };
}

export async function listApprovedWhatsAppTemplates(options = {}) {
  const result = await fetchApprovedTemplates(options);
  if (!result.success) return result;
  return {
    success: true,
    templates: result.templates
      .filter((item) => item.status.toUpperCase() === 'APPROVED')
      .map(({ name, language, status }) => ({ name, language, status: status.toUpperCase() })),
  };
}

function normalizeParameters(parameters) {
  if (!Array.isArray(parameters)) return null;
  if (parameters.length > 20 || parameters.some((value) => typeof value !== 'string' || value.length > 1024)) return null;
  return parameters;
}

export async function sendWhatsAppMessage({
  phone,
  message,
  templateName,
  languageCode,
  parameters = [],
  env = process.env,
  fetchImpl = globalThis.fetch,
} = {}) {
  const phoneNumber = normalizePhoneNumber(phone);
  const messageBody = typeof message === 'string' ? message.trim() : '';
  const resolvedTemplate = typeof templateName === 'string' ? templateName.trim() : '';
  if (!phoneNumber) return failure(null, messageBody, 'A valid international E.164 phone number is required', 'INVALID_PHONE', resolvedTemplate || null, env);
  if (resolvedTemplate) {
    if (!TEMPLATE_NAME_PATTERN.test(resolvedTemplate)
      || typeof languageCode !== 'string'
      || !LANGUAGE_PATTERN.test(languageCode)
      || normalizeParameters(parameters) === null) {
      return failure(phoneNumber, '', 'Invalid WhatsApp template name, language code, or parameters', 'INVALID_TEMPLATE', resolvedTemplate, env);
    }
    const approved = await fetchApprovedTemplates({ env, fetchImpl });
    if (!approved.success) return failure(phoneNumber, '', approved.errorMessage, approved.errorCode, resolvedTemplate, env, approved.httpStatus || null);
    const matched = approved.templates.some((item) => (
      item.name === resolvedTemplate
      && item.language === languageCode
      && item.status.toUpperCase() === 'APPROVED'
    ));
    if (!matched) return failure(phoneNumber, '', 'The requested WhatsApp template is not approved for this language', 'TEMPLATE_NOT_APPROVED', resolvedTemplate, env);
  } else if (!messageBody || messageBody.length > 1600) {
    return failure(phoneNumber, messageBody, 'Message text must contain 1 to 1600 characters', 'INVALID_MESSAGE', null, env);
  }

  const path = `${String(env.META_WHATSAPP_PHONE_NUMBER_ID || '').trim()}/messages`;
  const payload = resolvedTemplate
    ? {
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to: phoneNumber.slice(1),
      type: 'template',
      template: {
        name: resolvedTemplate,
        language: { code: languageCode },
        ...(parameters.length ? {
          components: [{
            type: 'body',
            parameters: parameters.map((text) => ({ type: 'text', text })),
          }],
        } : {}),
      },
    }
    : {
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to: phoneNumber.slice(1),
      type: 'text',
      text: { body: messageBody, preview_url: false },
    };
  const result = await graphRequest(path, { env, fetchImpl, method: 'POST', body: payload });
  if (!result.success) {
    return failure(phoneNumber, messageBody, result.errorMessage, result.errorCode, resolvedTemplate || null, env, result.httpStatus || null);
  }
  const providerMessageId = result.data?.messages?.[0]?.id;
  if (typeof providerMessageId !== 'string' || !providerMessageId.trim() || providerMessageId.length > 512) {
    return failure(phoneNumber, messageBody, 'Meta accepted no trackable message ID in its response', 'INVALID_RESPONSE', resolvedTemplate || null, env);
  }
  return {
    provider: META_PROVIDER,
    executionMode: 'LIVE',
    phoneNumber,
    messageBody,
    templateName: resolvedTemplate || null,
    messageStatus: 'QUEUED',
    providerMessageId,
    errorCode: null,
    errorMessage: null,
    isMock: false,
  };
}

function hasConsent(lead) {
  return Boolean(lead?.whatsappOptIn && lead?.consentTimestamp && !lead?.whatsappOptOutAt);
}

export async function sendLeadNotification({ lead, env = process.env, fetchImpl = globalThis.fetch } = {}) {
  if (!hasConsent(lead)) {
    return failure(lead?.phoneNumber || null, '', 'Lead does not have current, explicit WhatsApp consent', 'CONSENT_REQUIRED', null, env);
  }
  const templateName = String(env.META_WHATSAPP_NEW_LEAD_TEMPLATE || '').trim();
  if (!templateName) {
    return failure(lead.phoneNumber, '', 'Configure an approved new-lead WhatsApp template before enabling automated notifications', 'TEMPLATE_NOT_CONFIGURED', null, env);
  }
  return sendWhatsAppMessage({
    phone: lead.phoneNumber,
    templateName,
    languageCode: env.META_WHATSAPP_TEMPLATE_LANGUAGE || 'en_US',
    parameters: [lead.name],
    env,
    fetchImpl,
  });
}

export async function sendAuditCompletedNotification({ lead, audit, env = process.env, fetchImpl = globalThis.fetch } = {}) {
  if (!hasConsent(lead)) {
    return failure(lead?.phoneNumber || null, '', 'Lead does not have current, explicit WhatsApp consent', 'CONSENT_REQUIRED', null, env);
  }
  const templateName = String(env.META_WHATSAPP_AUDIT_COMPLETED_TEMPLATE || '').trim();
  if (!templateName) {
    return failure(lead.phoneNumber, '', 'Configure an approved audit-completed WhatsApp template before enabling automated notifications', 'TEMPLATE_NOT_CONFIGURED', null, env);
  }
  return sendWhatsAppMessage({
    phone: lead.phoneNumber,
    templateName,
    languageCode: env.META_WHATSAPP_TEMPLATE_LANGUAGE || 'en_US',
    parameters: [lead.name, audit?.websiteUrl || 'your website'],
    env,
    fetchImpl,
  });
}

export async function sendFollowUpMessage({
  lead,
  message,
  templateName,
  languageCode,
  parameters = [],
  customerServiceWindowOpen = false,
  env = process.env,
  fetchImpl = globalThis.fetch,
} = {}) {
  if (!hasConsent(lead)) {
    return failure(lead?.phoneNumber || null, message || '', 'Lead does not have current, explicit WhatsApp consent', 'CONSENT_REQUIRED', templateName || null, env);
  }
  if (!templateName && !customerServiceWindowOpen) {
    return failure(lead.phoneNumber, message || '', 'An approved template is required outside the 24-hour customer service window', 'TEMPLATE_REQUIRED', null, env);
  }
  return sendWhatsAppMessage({
    phone: lead.phoneNumber,
    message,
    templateName,
    languageCode,
    parameters,
    env,
    fetchImpl,
  });
}

export function verifyMetaWebhookSignature({ rawBody, signature, appSecret } = {}) {
  if (!Buffer.isBuffer(rawBody) || typeof signature !== 'string' || !appSecret) return false;
  const match = /^sha256=([a-f\d]{64})$/i.exec(signature.trim());
  if (!match) return false;
  const expected = crypto.createHmac('sha256', appSecret).update(rawBody).digest();
  const received = Buffer.from(match[1], 'hex');
  return received.length === expected.length && crypto.timingSafeEqual(received, expected);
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

export async function getWhatsAppConnectionStatus({ db, env = process.env, fetchImpl = globalThis.fetch } = {}) {
  const configuration = whatsappConfiguration(env);
  const previous = await db.whatsAppIntegration?.findUnique?.({ where: { id: 1 } });
  if (!configuration.canSend) {
    return {
      connected: false,
      phoneNumber: null,
      verifiedName: null,
      configuration,
      lastSuccessfulApiRequest: previous?.lastSuccessfulApiRequest || null,
    };
  }
  const result = await graphRequest(
    `${String(env.META_WHATSAPP_PHONE_NUMBER_ID).trim()}?fields=display_phone_number,verified_name`,
    { env, fetchImpl },
  );
  if (!result.success) {
    return {
      connected: false,
      phoneNumber: null,
      verifiedName: null,
      configuration,
      lastSuccessfulApiRequest: previous?.lastSuccessfulApiRequest || null,
      error: result.errorMessage,
    };
  }
  const checkedAt = new Date();
  await recordWhatsAppApiSuccess(db, checkedAt);
  return {
    connected: true,
    phoneNumber: result.data?.display_phone_number || null,
    verifiedName: result.data?.verified_name || null,
    configuration,
    lastSuccessfulApiRequest: checkedAt,
  };
}

export function isMetaConfigurationReady(env = process.env) {
  return whatsappConfiguration(env).canSend;
}
