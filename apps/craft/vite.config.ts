/// <reference types="vitest" />
import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'
import { viteSingleFile } from 'vite-plugin-singlefile'
import { visualizer } from 'rollup-plugin-visualizer'
import { readFileSync } from 'node:fs'
import { OFFLINE_CSP_EXTRA, offlineCspPlugin } from '../../scripts/offline-csp.mjs'
import { analyticsSwitch } from '../../scripts/analytics-switch.mjs'

// https://vite.dev/config/
export default defineConfig({
  plugins: [
    react(),
    viteSingleFile(),
    // The offline download only (ESCSUITE-467): a Content-Security-Policy
    // <meta> that admits no network source. The AudioWorklet module is loaded
    // from a blob: URL, or a data: URL where the browser refuses blob:null from
    // a file:// page (ESCSUITE-317), so script-src admits both local schemes.
    // Policy and rationale: scripts/offline-csp.mjs; what it does not cover:
    // docs/VERIFY.md.
    process.env.VITE_BUILD_MODE === 'standalone' &&
      offlineCspPlugin({
        htmlPath: 'dist/index.html',
        extra: OFFLINE_CSP_EXTRA.craft,
      }),
    // Run with ANALYZE=true to generate bundle-stats.html
    process.env.ANALYZE === 'true' && visualizer({
      filename: 'bundle-stats.html',
      open: true,
      gzipSize: true,
    }),
  ].filter(Boolean),
  // Pinned so the port never depends on start order (ESCSUITE-252): a taken port
  // fails loudly instead of sliding to the next one.
  server: { port: 5174, strictPort: true },
  preview: { port: 5174, strictPort: true },
  build: {
    target: 'esnext',
    cssCodeSplit: false,
  },
  define: {
    // Build mode: 'saas' (default) or 'standalone'
    'import.meta.env.VITE_BUILD_MODE': JSON.stringify(process.env.VITE_BUILD_MODE || 'saas'),
    // The analytics switch: 'on' (default) or 'off', the intranet build (ESCSUITE-608)
    'import.meta.env.VITE_ANALYTICS': JSON.stringify(analyticsSwitch()),
    // This app's own package.json version, shown in its help sheet (ESCSUITE-369).
    __APP_VERSION__: JSON.stringify(
      JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')).version
    ),
  },
  test: {
    globals: true,
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.ts'],
    include: ['src/**/*.{test,spec}.{js,ts,jsx,tsx}'],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'json', 'json-summary', 'html'],
      include: ['src/**/*.{ts,tsx}'],
      exclude: [
        'node_modules/',
        'src/test/**',
        '**/*.d.ts',
        '**/*.config.*',
        '**/types.ts',
        'src/main.tsx', // React bootstrap only; exercised by every Playwright suite
      ],
      // Coverage floors — these only go up. See CLAUDE.md's Testing section.
      thresholds: {
        lines: 100,
        statements: 99,
        branches: 98,
        functions: 100,
      },
    },
  },
})
