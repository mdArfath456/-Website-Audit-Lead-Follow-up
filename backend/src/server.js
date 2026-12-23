import { PrismaClient } from '@prisma/client';
import { createApp } from './app.js';
import { validateSkipCashEnvironment } from './services/skipcash.service.js';
const PORT = process.env.PORT || 3000;
const localEmailAdmin = process.argv.includes('--local-email-admin');
if (!String(process.env.DATABASE_URL || '').trim().startsWith('file:')) {
  console.error('DATABASE_URL must be configured as a SQLite file URL.');
  process.exit(1);
}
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
const host = localEmailAdmin ? '127.0.0.1' : '0.0.0.0';
const onListening = () => console.log(`Server running on port ${PORT}${localEmailAdmin ? ' (local-only email admin)' : ''}`);
app.listen(PORT, host, onListening);
