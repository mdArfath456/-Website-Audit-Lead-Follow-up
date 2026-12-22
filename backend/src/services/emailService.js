import nodemailer from 'nodemailer';

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const maskAddress = (value) => {
  const [name, domain] = String(value || '').split('@');
  if (!name || !domain) return null;
  return `${name.slice(0, 1)}***@${domain}`;
};

export class EmailServiceError extends Error {
  constructor(message, status = 503, code = 'EMAIL_SERVICE_ERROR') {
    super(message);
    this.status = status;
    this.code = code;
  }
}

function readConfig(env = process.env) {
  const host = String(env.SMTP_HOST || 'smtp.gmail.com').trim();
  const port = Number(env.SMTP_PORT || 587);
  const username = String(env.SMTP_USER || '').trim();
  const password = String(env.SMTP_PASSWORD || env.SMTP_PASS || '');
  const fromAddress = String(env.SMTP_FROM_EMAIL || username).trim();
  const fromName = String(env.SMTP_FROM_NAME || 'Website Audit').trim();
  const secure = env.SMTP_SECURE === undefined || env.SMTP_SECURE === ''
    ? port === 465
    : String(env.SMTP_SECURE).toLowerCase() === 'true';
  const missing = [];
  const invalid = [];

  if (!host) missing.push('SMTP_HOST');
  if (!username) missing.push('SMTP_USER');
  if (!password) missing.push('SMTP_PASSWORD');
  if (!fromAddress) missing.push('SMTP_FROM_EMAIL');
  if (username && !EMAIL_PATTERN.test(username)) invalid.push('SMTP_USER');
  if (fromAddress && !EMAIL_PATTERN.test(fromAddress)) invalid.push('SMTP_FROM_EMAIL');
  if (!Number.isInteger(port) || port < 1 || port > 65535) invalid.push('SMTP_PORT');
  if (env.SMTP_SECURE && !['true', 'false'].includes(String(env.SMTP_SECURE).toLowerCase())) invalid.push('SMTP_SECURE');

  return { host, port, secure, username, password, fromAddress, fromName, missing, invalid };
}

export function emailConfiguration(env = process.env) {
  const config = readConfig(env);
  return {
    configured: config.missing.length === 0 && config.invalid.length === 0,
    missing: config.missing,
    invalid: config.invalid,
    host: config.host,
    port: config.port,
    secure: config.secure,
    username: maskAddress(config.username),
    fromAddress: config.fromAddress || null,
    fromName: config.fromName,
  };
}

function createTransport(config) {
  return nodemailer.createTransport({
    host: config.host,
    port: config.port,
    secure: config.secure,
    requireTLS: !config.secure,
    auth: { user: config.username, pass: config.password },
    connectionTimeout: 10000,
    greetingTimeout: 10000,
    socketTimeout: 20000,
  });
}

function assertConfigured(config) {
  if (config.missing.length || config.invalid.length) {
    const issues = [...config.missing.map((key) => `missing ${key}`), ...config.invalid.map((key) => `invalid ${key}`)];
    throw new EmailServiceError(`Email configuration incomplete: ${issues.join(', ')}`, 503, 'EMAIL_CONFIGURATION');
  }
}

function safeSmtpError(error) {
  const code = /^[A-Z0-9_]{1,32}$/.test(String(error?.code || '')) ? ` (${error.code})` : '';
  const responseCode = Number.isInteger(error?.responseCode) ? `; SMTP response ${error.responseCode}` : '';
  return `SMTP request failed${code}${responseCode}. Check the server-side SMTP settings.`;
}

export async function verifyEmailConnection({ env = process.env, transportFactory = createTransport } = {}) {
  const config = readConfig(env);
  assertConfigured(config);
  const transporter = transportFactory(config);
  try {
    await transporter.verify();
    return { connected: true };
  } catch (error) {
    throw new EmailServiceError(safeSmtpError(error), 502, 'SMTP_CONNECTION_FAILED');
  } finally {
    transporter.close?.();
  }
}

export async function sendEmail({ to, subject, text, html, env = process.env, transportFactory = createTransport }) {
  const config = readConfig(env);
  assertConfigured(config);
  if (typeof to !== 'string' || !EMAIL_PATTERN.test(to)) {
    throw new EmailServiceError('A valid recipient email address is required', 400, 'INVALID_RECIPIENT');
  }
  const transporter = transportFactory(config);
  try {
    const result = await transporter.sendMail({
      from: { name: config.fromName, address: config.fromAddress },
      to,
      subject,
      text,
      ...(html ? { html } : {}),
    });
    return { messageId: String(result.messageId || '') || null };
  } catch (error) {
    throw new EmailServiceError(safeSmtpError(error), 502, 'SMTP_SEND_FAILED');
  } finally {
    transporter.close?.();
  }
}
