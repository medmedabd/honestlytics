import { Client } from 'pg';
import { migrate } from '../consumer/src/migrate';
import { adminPostgresUrl, testEnv } from './env';

export default async function setup(): Promise<void> {
  if (process.argv.some((a) => a.includes('unit'))) return; // unit tests need no services

  const admin = new Client({ connectionString: adminPostgresUrl });
  try {
    await admin.connect();
  } catch (err) {
    throw new Error('Integration tests need the services: docker compose up -d postgres redis rabbitmq', { cause: err });
  }
  await admin.query('DROP DATABASE IF EXISTS honestlytics_test WITH (FORCE)');
  await admin.query('CREATE DATABASE honestlytics_test');
  await admin.end();
  await migrate(testEnv.POSTGRES_URL, { seed: true });
}
