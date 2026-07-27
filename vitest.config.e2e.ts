import { defineConfig } from 'vitest/config'

// Standalone config for the environment-injectable HTTP test suite in `tests/`.
// Runs against a locally booted Nuxt app, or a deployed one when APP_URL is set.
export default defineConfig({
  test: {
    include: ['tests/**/*.spec.ts'],
    globalSetup: ['./tests/utils/global-setup.ts'],
    // Booting/So the Nuxt dev server has time to compile on a cold cache.
    testTimeout: 60_000,
    hookTimeout: 320_000,
    teardownTimeout: 30_000,
    // One server is shared across files, so keep execution serial & predictable.
    fileParallelism: false,
    reporters: ['default'],
  },
})
