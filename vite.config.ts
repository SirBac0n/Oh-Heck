/// <reference types="vitest/config" />
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  base: './',
  test: {
    globals: true,
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.ts'],
    coverage: {
      provider: 'v8',
      include: ['src/**/*.{ts,tsx}', 'server/*.ts'],
      exclude: ['src/main.tsx', 'src/test/**', '**/*.test.{ts,tsx}', 'server/dev.ts'],
      thresholds: {
        'src/engine/**': { statements: 100, branches: 95, functions: 100, lines: 100 },
        'src/state/**': { statements: 90, branches: 85, functions: 90, lines: 90 },
        'src/history/**': { statements: 95, branches: 90, functions: 95, lines: 95 },
        'src/stats/**': { statements: 95, branches: 85, functions: 95, lines: 95 },
        'src/cards/**': { statements: 97, branches: 92, functions: 100, lines: 97 },
        'src/practice/**': { statements: 95, branches: 90, functions: 95, lines: 95 },
        'src/online/**': { statements: 90, branches: 85, functions: 90, lines: 90 },
      },
    },
  },
});
