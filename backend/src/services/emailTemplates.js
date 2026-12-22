import { createHmac } from 'node:crypto';

const escapeHtml = (value) => String(value ?? '')
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;')
  .replace(/'/g, '&#39;');

function layout(heading, paragraphs, unsubscribeUrl) {
  const body = paragraphs.map((paragraph) => `<p>${escapeHtml(paragraph).replace(/\n/g, '<br>')}</p>`).join('');
  const footer = unsubscribeUrl
    ? `<hr><p><a href="${escapeHtml(unsubscribeUrl)}">Unsubscribe from email follow-ups</a></p>`
    : '';
  return `<!doctype html><html><body><main><h1>${escapeHtml(heading)}</h1>${body}${footer}</main></body></html>`;
}

export function renderEmailTemplate(template, { name, websiteUrl, message, unsubscribeUrl } = {}) {
  const recipientName = String(name || 'there').trim();
  if (template === 'lead-follow-up') {
    const text = `Hello ${recipientName},\n\n${String(message || '').trim()}\n\nYou are receiving this follow-up because you opted in to email communication.${unsubscribeUrl ? `\n\nUnsubscribe: ${unsubscribeUrl}` : ''}`;
    return {
      subject: 'Following up on your website audit',
      text,
      html: layout('Website audit follow-up', [`Hello ${recipientName},`, String(message || '').trim(), 'You are receiving this follow-up because you opted in to email communication.'], unsubscribeUrl),
    };
  }
  if (template === 'audit-completed') {
    const text = `Hello ${recipientName},\n\nThe metadata review for ${websiteUrl || 'your website'} is complete. Reply to this email if you would like to discuss the results.${unsubscribeUrl ? `\n\nUnsubscribe: ${unsubscribeUrl}` : ''}`;
    return {
      subject: 'Your website audit is ready',
      text,
      html: layout('Your website audit is ready', [`Hello ${recipientName},`, `The metadata review for ${websiteUrl || 'your website'} is complete.`, 'Reply to this email if you would like to discuss the results.'], unsubscribeUrl),
    };
  }
  if (template === 'welcome') {
    const text = `Hello ${recipientName},\n\nThank you for your interest in a website audit. Reply to this email if you have any questions.${unsubscribeUrl ? `\n\nUnsubscribe: ${unsubscribeUrl}` : ''}`;
    return {
      subject: 'Thanks for your interest',
      text,
      html: layout('Thanks for your interest', [`Hello ${recipientName},`, 'Thank you for your interest in a website audit.', 'Reply to this email if you have any questions.'], unsubscribeUrl),
    };
  }
  throw new TypeError('Unknown email template');
}

export function addUnsubscribeLink(content, unsubscribeUrl) {
  const htmlBody = content.html
    ? content.html
    : `<p>${escapeHtml(content.text).replace(/\n/g, '<br>')}</p>`;
  return {
    ...content,
    text: `${content.text}\n\nUnsubscribe: ${unsubscribeUrl}`,
    html: `${htmlBody}<hr><p><a href="${escapeHtml(unsubscribeUrl)}">Unsubscribe from email follow-ups</a></p>`,
  };
}

export function createUnsubscribeUrl(leadId, env = process.env) {
  const secret = String(env.EMAIL_UNSUBSCRIBE_SECRET || '');
  const configuredUrl = String(env.BACKEND_URL || '');
  if (secret.length < 32 || !configuredUrl) return null;
  let baseUrl;
  try {
    const url = new URL(configuredUrl);
    const localHttp = url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
    if ((!localHttp && url.protocol !== 'https:')
      || url.username
      || url.password
      || url.pathname !== '/'
      || url.search
      || url.hash) return null;
    baseUrl = url.origin;
  } catch {
    return null;
  }
  const token = createHmac('sha256', secret).update(`email-unsubscribe:${leadId}`).digest('hex');
  return `${baseUrl}/api/email/unsubscribe?leadId=${encodeURIComponent(leadId)}&token=${token}`;
}

