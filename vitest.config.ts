import { resolve } from 'node:path'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  resolve: {
    alias: {
      '@shared': resolve(__dirname, 'src/shared'),
      '@renderer': resolve(__dirname, 'src/renderer/src'),
    },
  },
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts', 'src/**/*.test.tsx'],
    // Integration tests drive the real `claude` CLI, which costs real API
    // usage. They stay out of `npm test` and run via `npm run test:integration`.
    exclude: ['**/node_modules/**', '**/*.integration.test.ts'],
    reporters: 'default',
    testTimeout: 120_000,
  },
})
