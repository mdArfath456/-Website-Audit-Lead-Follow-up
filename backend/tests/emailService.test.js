import { expect, test, vi } from 'vitest';
import { emailConfiguration, sendEmail, verifyEmailConnection } from '../src/services/emailService.js';
import { createUnsubscribeUrl, renderEmailTemplate } from '../src/services/emailTemplates.js';

const config = {
  SMTP_HOST: 'smtp.example.test',
  SMTP_PORT: '587',
  SMTP_SECURE: 'false',
  SMTP_USER: 'mailer@example.test',
  SMTP_PASSWORD: 'synthetic-password-never-returned',
  SMTP_FROM_EMAIL: 'mailer@example.test',
};

test('reports sanitized SMTP configuration and supports SMTP_PASS compatibility', () => {
  const missing = emailConfiguration({});
  expect(missing.configured).toBe(false);
  expect(missing.missing).toContain('SMTP_USER');
  const ready = emailConfiguration({ ...config, SMTP_PASSWORD: '', SMTP_PASS: 'compatibility-password' });
  expect(ready).toMatchObject({ configured: true, host: 'smtp.example.test', port: 587, secure: false });
  expect(JSON.stringify(ready)).not.toContain('compatibility-password');
  expect(JSON.stringify(ready)).not.toContain('synthetic-password');
});

test('verifies configured SMTP without exposing credentials', async () => {
  const verify = vi.fn().mockResolvedValue(true);
  const close = vi.fn();
  await expect(verifyEmailConnection({
    env: config,
    transportFactory: () => ({ verify, close }),
  })).resolves.toEqual({ connected: true });
  expect(verify).toHaveBeenCalledOnce();
  expect(close).toHaveBeenCalledOnce();
});

test('submits a valid email and retains SMTP acceptance message ID only', async () => {
  const sendMail = vi.fn().mockResolvedValue({ messageId: '<message@example.test>' });
  const close = vi.fn();
  const result = await sendEmail({
    to: 'recipient@example.test',
    subject: 'Audit update',
    text: 'The review is complete.',
    env: config,
    transportFactory: () => ({ sendMail, close }),
  });
  expect(sendMail).toHaveBeenCalledWith(expect.objectContaining({
    to: 'recipient@example.test',
    subject: 'Audit update',
    text: 'The review is complete.',
  }));
  expect(result).toEqual({ messageId: '<message@example.test>' });
  expect(close).toHaveBeenCalledOnce();
});

test('rejects invalid recipient and failed SMTP authentication with sanitized errors', async () => {
  const factory = vi.fn();
  await expect(sendEmail({ to: 'not-an-email', subject: 'Test', text: 'Test', env: config, transportFactory: factory }))
    .rejects.toMatchObject({ status: 400, code: 'INVALID_RECIPIENT' });
  await expect(verifyEmailConnection({ env: {}, transportFactory: factory }))
    .rejects.toMatchObject({ status: 503, code: 'EMAIL_CONFIGURATION' });
  expect(factory).not.toHaveBeenCalled();

  const verify = vi.fn().mockRejectedValue(new Error(`Authentication rejected ${config.SMTP_PASSWORD}`));
  await expect(verifyEmailConnection({ env: config, transportFactory: () => ({ verify, close() {} }) }))
    .rejects.toThrow('SMTP request failed');
  await expect(verifyEmailConnection({ env: config, transportFactory: () => ({ verify, close() {} }) }))
    .rejects.not.toThrow(config.SMTP_PASSWORD);
});

test('escapes template content and creates a signed unsubscribe link', () => {
  const template = renderEmailTemplate('lead-follow-up', {
    name: '<img src=x>',
    message: '<script>hello</script>',
    unsubscribeUrl: 'https://backend.example.test/unsubscribe?token=abc',
  });
  expect(template.text).toContain('<script>hello</script>');
  expect(template.html).not.toContain('<script>');
  expect(template.html).toContain('&lt;script&gt;hello&lt;/script&gt;');
  const url = createUnsubscribeUrl(42, {
    BACKEND_URL: 'https://backend.example.test/',
    EMAIL_UNSUBSCRIBE_SECRET: 's'.repeat(32),
  });
  expect(url).toMatch(/^https:\/\/backend\.example\.test\/api\/email\/unsubscribe\?leadId=42&token=[a-f0-9]{64}$/);
  expect(createUnsubscribeUrl(42, {})).toBeNull();
  expect(createUnsubscribeUrl(42, {
    BACKEND_URL: 'javascript:alert(1)',
    EMAIL_UNSUBSCRIBE_SECRET: 's'.repeat(32),
  })).toBeNull();
});
