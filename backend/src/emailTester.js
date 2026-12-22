import dotenv from 'dotenv';
import nodemailer from 'nodemailer';

dotenv.config();

const recipient = process.argv[2]?.trim();
const username = process.env.SMTP_USER?.trim();
const password = process.env.SMTP_PASSWORD || process.env.SMTP_PASS;
const fromAddress = process.env.SMTP_FROM_EMAIL?.trim() || username;
const fromName = process.env.SMTP_FROM_NAME?.trim() || 'Website Audit';

if (!recipient || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipient)) {
  console.error('Usage: node --env-file=.env src/emailTester.js <approved-test-recipient>');
  process.exitCode = 1;
} else if (!username || !password) {
  console.error('SMTP_USER and SMTP_PASSWORD (or legacy SMTP_PASS) must be set in backend/.env.');
  process.exitCode = 1;
} else {
  const port = Number(process.env.SMTP_PORT || 587);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    console.error('SMTP_PORT must be a valid TCP port.');
    process.exitCode = 1;
  } else {
    const transporter = nodemailer.createTransport({
      host: process.env.SMTP_HOST?.trim() || 'smtp.gmail.com',
      port,
      secure: process.env.SMTP_SECURE
        ? process.env.SMTP_SECURE.toLowerCase() === 'true'
        : port === 465,
      auth: { user: username, pass: password },
      connectionTimeout: 10000,
      greetingTimeout: 10000,
      socketTimeout: 20000,
    });

    try {
      console.log('Checking SMTP connection...');
      await transporter.verify();
      console.log('SMTP connection and authentication succeeded.');

      const result = await transporter.sendMail({
        from: { name: fromName, address: fromAddress },
        to: recipient,
        subject: 'Website Audit app - SMTP test',
        text: 'This is a test email from the Website Audit application.',
      });

      console.log(`Test email sent to ${recipient}. Message ID: ${result.messageId}`);
    } catch (error) {
      const code = error?.code ? ` (${String(error.code).slice(0, 40)})` : '';
      const status = error?.responseCode ? `; SMTP response code ${Number(error.responseCode)}` : '';
      console.error(`SMTP test failed${code}${status}. Check your SMTP host, port, and app-password settings.`);
      process.exitCode = 1;
    } finally {
      transporter.close();
    }
  }
}