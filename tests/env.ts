import { existsSync } from 'fs';

if (existsSync('.env')) process.loadEnvFile('.env');

const { POSTGRES_USER = 'postgres', POSTGRES_PASSWORD = 'postgres' } = process.env;
const { RABBITMQ_USER = 'admin', RABBITMQ_PASSWORD = 'admin' } = process.env;

export const adminPostgresUrl = `postgresql://${POSTGRES_USER}:${POSTGRES_PASSWORD}@localhost:5432/postgres`;
export const rabbitManagement = {
  url: 'http://localhost:15672/api',
  auth: 'Basic ' + Buffer.from(`${RABBITMQ_USER}:${RABBITMQ_PASSWORD}`).toString('base64'),
};

// Everything the tests touch is separate from the development data:
// its own database, Redis db 15 and its own queues.
export const testEnv = {
  POSTGRES_URL: `postgresql://${POSTGRES_USER}:${POSTGRES_PASSWORD}@localhost:5432/honestlytics_test`,
  REDIS_URL: 'redis://localhost:6379/15',
  RABBITMQ_URL: `amqp://${RABBITMQ_USER}:${RABBITMQ_PASSWORD}@localhost:5672`,
  RABBITMQ_QUEUE: 'events_test',
  RABBITMQ_DEAD_QUEUE: 'events_test.dead',
};
