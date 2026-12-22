import { PrismaClient } from '@prisma/client';
import { createApp } from './app.js';
import { validateSkipCashEnvironment } from './services/skipcash.service.js';
const port = process.env.PORT || 5000;
const localEmailAdmin = process.argv.includes('--local-email-admin');
if (localEmailAdmin && process.env.NODE_ENV === 'production') {
  console.error('Refusing to enable local-only email administration in production.');
  process.exit(1);
}
const missingSkipCashKeys = validateSkipCashEnvironment(process.env);
if (missingSkipCashKeys.length) {
  console.error(`SkipCash configuration incomplete: ${missingSkipCashKeys.join(', ')}`);
  process.exit(1);
}
const app = createApp(new PrismaClient(), { emailAdminLocalOnly: localEmailAdmin });
const onListening = () => console.log(`API on http://localhost:${port}${localEmailAdmin ? ' (local-only email admin)' : ''}`);
if (localEmailAdmin) app.listen(port, '127.0.0.1', onListening);
else app.listen(port, onListening);
