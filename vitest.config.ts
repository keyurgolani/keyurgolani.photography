import path from 'node:path';
import { configDefaults, defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    alias: {
      '@': path.resolve(import.meta.dirname, '.'),
      // Empty under Next's react-server condition, which Vitest doesn't set. See test/stubs/server-only.ts.
      'server-only': path.resolve(import.meta.dirname, 'test/stubs/server-only.ts'),
    },
  },
  test: {
    environment: 'jsdom',
    globals: true,
    // Every temp folder the suite makes goes in one of the run's own, removed when it ends.
    globalSetup: ['./test/helpers/runTemp.ts'],
    setupFiles: ['./vitest.setup.ts'],
    // e2e/ is Playwright's, and .next/ is Next's build output, which may hold copies of the sources.
    exclude: [...configDefaults.exclude, 'e2e/**', '.next/**'],
  },
});
