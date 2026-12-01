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
      exclude: [...configDefaults.exclude, 'coverage']
    },
    globalSetup: ['.vite/mongo-memory-server.js'],
    setupFiles: ['.vite/setup-files.js']
  }
})
