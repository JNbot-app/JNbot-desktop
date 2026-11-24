import { defineWorkersConfig } from '@cloudflare/vitest-pool-workers/config';

export default defineWorkersConfig({
  test: {
    poolOptions: {
      workers: {
        // Isolated storage trips over SQLite -shm files; each test uses its own installation id.
        isolatedStorage: false,
        wrangler: { configPath: './wrangler.test.jsonc' },
        miniflare: { compatibilityDate: '2025-09-06' },
      },
    },
  },
});
