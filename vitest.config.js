import { defineConfig, configDefaults } from 'vitest/config'

export default defineConfig({
  test: {
    globals: true,
    environment: 'node',
    clearMocks: true,
    fileParallelism: false,
    // The service refuses to start without ENVIRONMENT (BD18)
    env: { ENVIRONMENT: 'local' },
    coverage: {
      provider: 'v8',
      reportsDirectory: './coverage',
      reporter: ['text', 'lcov'],
      include: ['src/**/*.js'],
      exclude: [...configDefaults.exclude, 'coverage'],
      // Defra's minimum: coverage never drops below 90% (TODO-PLAN 3.3)
      thresholds: {
        statements: 90,
        branches: 90,
        functions: 90,
        lines: 90
      }
    },
    globalSetup: ['.vite/mongo-memory-server.js'],
    setupFiles: ['.vite/setup-files.js']
  }
})
