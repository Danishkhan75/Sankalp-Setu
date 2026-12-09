import 'dotenv/config';
import { readdir, readFile } from 'node:fs/promises';
import { pool, postgresConfigured } from '../src/db/index.ts';

if (!postgresConfigured) {
  throw new Error('SQL_HOST, SQL_USER, SQL_PASSWORD, and SQL_DB_NAME are required.');
}

const client = await pool.connect();
try {
  await client.query('BEGIN');
  const migrationDirectory = new URL('../src/db/migrations/', import.meta.url);
  const migrations = (await readdir(migrationDirectory))
    .filter((file) => /^\d+.*\.sql$/.test(file))
    .sort();
  for (const migrationName of migrations) {
    const migration = await readFile(new URL(migrationName, migrationDirectory), 'utf8');
    await client.query(migration);
  }
  await client.query('COMMIT');
  console.log('Database migrations applied.');
} catch (error) {
  await client.query('ROLLBACK');
  throw error;
} finally {
  client.release();
  await pool.end();
}
