import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'
import { userDocs } from './vite.user-docs.ts'

export default defineConfig({
  // As in vite.config.ts: the tests render the repo's docs/user/ (ESCSUITE-558).
  plugins: [react(), userDocs()],
  // As in vite.config.ts (ESCSUITE-555).
  define: { __BUILD_YEAR__: JSON.stringify(new Date().getFullYear()) },
  test: {
    globals: true,
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.ts'],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'json', 'json-summary', 'html'],
      include: ['src/**/*.{ts,tsx}'],
      exclude: [
        'node_modules/**',
        'src/test/**',
        '**/*.d.ts',
        '**/*.config.*',
        'src/main.tsx', // React bootstrap only; exercised by every Playwright suite
      ],
      // Coverage floors — these only go up. See CLAUDE.md's Testing section.
      thresholds: {
        lines: 100,
        statements: 100,
        branches: 100,
        functions: 100,
      },
    },
  },
})
