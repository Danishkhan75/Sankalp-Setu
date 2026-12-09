import 'dotenv/config';
import { bootstrapAdminFromEnvironment } from '../src/backend/authAccounts.ts';

try {
  await bootstrapAdminFromEnvironment();
  console.log('The administrator account was bootstrapped successfully.');
} catch (error) {
  console.error(
    error instanceof Error ? error.message : 'Administrator bootstrap failed.'
  );
  process.exitCode = 1;
}
