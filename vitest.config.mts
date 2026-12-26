import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
  },
  test: {
    environment: 'node',
    // Tests start src/lib/server/page-worker.ts with plain Node; the app uses the bundled one.
    execArgv: ['--disable-warning=MODULE_TYPELESS_PACKAGE_JSON'],
    include: ['src/**/*.test.ts'],
  },
});
