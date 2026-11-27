import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    pool: 'threads',
    maxWorkers: 2,
    hookTimeout: 30000,
    setupFiles: ['./tests/setup.js'],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'html'],
      include: [
        'src/modules/risk/**/*.js',
        'src/modules/alerts/**/*.js',
        'src/modules/ai/**/*.js',
        'src/modules/auth/**/*.js',
      ],
      thresholds: {
        'src/modules/risk/**/*.js': { lines: 80 },
        'src/modules/alerts/**/*.js': { lines: 80 },
        'src/modules/ai/**/*.js': { lines: 80 },
        'src/modules/auth/**/*.js': { lines: 80 },
      },
    },
  },
});
