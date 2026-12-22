import { defineConfig } from 'vitest/config';
import { config } from 'dotenv';
import { resolve } from 'node:path';

// Load server/.env so integration tests (RLS gate) can reach Postgres.
config({ path: resolve(process.cwd(), '.env') });

export default defineConfig({
  test: {
    environment: 'node',
    include: ['src/__tests__/**/*.test.js'],
    setupFiles: ['src/test-setup.js'],
    testTimeout: 30000,
    hookTimeout: 30000,
    // The live-DB suites run against Supabase (free tier caps concurrent
    // connections). 27 parallel workers each opening a Prisma pool blows past
    // that limit and 500s randomly, so run files sequentially to keep the
    // gate deterministic.
    fileParallelism: false,
    coverage: {
      provider: 'v8',
      reporter: ['text', 'json-summary'],
      include: ['src/lib/**'],
      // External-service SDK adapters are integration-tested only against
      // live third-party creds; excluding them keeps the gate meaningful for
      // the business-logic layer the unit tests actually exercise.
      exclude: ['src/lib/stripe.js'],
      thresholds: {
        statements: 70,
        branches: 50,
        functions: 55,
        lines: 70,
      },
    },
  },
});
