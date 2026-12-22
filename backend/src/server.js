import { PrismaClient } from '@prisma/client';
import { createApp } from './app.js';
import { validateSkipCashEnvironment } from './services/skipcash.service.js';
import { twilioWhatsAppConfiguration } from './services/twilioWhatsAppService.js';
const port = process.env.PORT || 5000;
const missingSkipCashKeys = validateSkipCashEnvironment(process.env);
if (missingSkipCashKeys.length) {
  console.error(`SkipCash configuration incomplete: ${missingSkipCashKeys.join(', ')}`);
  process.exit(1);
}
const whatsAppConfiguration = twilioWhatsAppConfiguration(process.env);
if (!whatsAppConfiguration.configured) {
  const issues = [...whatsAppConfiguration.missing.map((key) => `missing ${key}`), ...whatsAppConfiguration.invalid.map((key) => `invalid ${key}`)];
  console.error(`Twilio WhatsApp configuration incomplete: ${issues.join(', ')}`);
  process.exit(1);
}
createApp(new PrismaClient()).listen(port, () => console.log(`API on http://localhost:${port}`));
