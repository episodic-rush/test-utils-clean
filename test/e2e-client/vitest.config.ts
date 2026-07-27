import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    root: fileURLToPath(new URL('.', import.meta.url)),
    include: ['tests/**/*.spec.ts'],
    // building + booting the app happens in beforeAll
    testTimeout: 60_000,
    hookTimeout: 300_000,
    teardownTimeout: 30_000,
    // a single server is shared per file
    fileParallelism: false,
    reporters: ['default'],
  },
})
