import { defineConfig, configDefaults } from 'vitest/config'

export default defineConfig({
  test: {
    globals: true,
    environment: 'node',
    clearMocks: true,
    fileParallelism: false,
    // The service refuses to start without ENVIRONMENT (BD18). Metrics go
    // to the console, as `npm run dev` sends them, rather than looking for
    // CloudWatch's agent, which a test run doesn't have
    env: { ENVIRONMENT: 'local', AWS_EMF_ENVIRONMENT: 'Local' },
    coverage: {
      provider: 'v8',
      reportsDirectory: './coverage',
      reporter: ['text', 'lcov'],
      // The local seed's code is measured too, though it isn't in the
      // container image (BD11)
      include: ['src/**/*.js', 'scripts/**/*.js'],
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
