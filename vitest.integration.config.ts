import { resolve } from 'node:path'
import { defineConfig } from 'vitest/config'

/**
 * Integration tests drive the real `claude` CLI through a pseudo-terminal, so
 * they consume API usage and need a working CLI install. They are kept in a
 * separate config and never run as part of the default `npm test`.
 */
export default defineConfig({
  resolve: {
    alias: {
      '@shared': resolve(__dirname, 'src/shared'),
      '@renderer': resolve(__dirname, 'src/renderer/src'),
    },
  },
  test: {
    environment: 'node',
    include: ['src/**/*.integration.test.ts'],
    reporters: 'verbose',
    testTimeout: 180_000,
    hookTimeout: 60_000,
    // A PTY-driven session is stateful; keep files serial.
    fileParallelism: false,
    pool: 'forks',
  },
})
