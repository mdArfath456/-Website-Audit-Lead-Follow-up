import { PrismaClient } from '@prisma/client';
import { createApp } from './app.js';
import { validateSkipCashEnvironment } from './services/skipcash.service.js';
const port = process.env.PORT || 5000;
const missingSkipCashKeys = validateSkipCashEnvironment(process.env);
if (missingSkipCashKeys.length) {
  console.error(`SkipCash configuration incomplete: ${missingSkipCashKeys.join(', ')}`);
  process.exit(1);
}
createApp(new PrismaClient()).listen(port, () => console.log(`API on http://localhost:${port}`));
