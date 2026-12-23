import { defineConfig } from 'vitest/config';
import { testEnv } from './tests/env';

export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    globalSetup: ['tests/global-setup.ts'],
    env: testEnv,
    // Integration tests share one Postgres, Redis and RabbitMQ.
    fileParallelism: false,
    testTimeout: 60_000,
    hookTimeout: 60_000,
  },
});
