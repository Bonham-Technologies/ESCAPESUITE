import { readFileSync } from 'node:fs'
import { defineConfig, type Plugin } from 'vite'
import { analyticsSwitch } from '../../scripts/analytics-switch.mjs'
import react from '@vitejs/plugin-react'
import { visualizer } from 'rollup-plugin-visualizer'
import {
  NOT_FOUND_HTML_FILE,
  ROUTE_PATHS,
  applyNotFoundHead,
  applyRouteHead,
  hubPathFor,
  routeHtmlFile,
  suiteVersion,
} from './src/lib/routeMeta.ts'
import { buildSitemapXml, sitemapEntries } from './src/lib/sitemap.ts'
import { userDocs } from './vite.user-docs.ts'

/**
 * Serves each hub route its own head before any JavaScript runs (ESCSUITE-458).
 * The dev server gets the requested route's head in the `index.html` it serves;
 * the build sets `/`'s head in `index.html` and writes one more copy per route
 * (`privacy/index.html`, ...) with that route's title, description, canonical
 * and social tags, and the JSON-LD's softwareVersion. `vercel.json` rewrites each route to its file. It also writes
 * `404.html`, the page the hosting serves with status 404, with the not-found
 * head: noindex and no canonical or og:url (ESCSUITE-489). The heads come from
 * `src/lib/routeMeta.ts`, which `seo.ts` reads too.
 */
function routeHeads(): Plugin {
  // The JSON-LD's softwareVersion (ESCSUITE-556): the umbrella release's version,
  // from the same two package.json files standalone-release.yml names it from.
  const versionOf = (app: string) =>
    (JSON.parse(readFileSync(new URL(`../${app}/package.json`, import.meta.url), 'utf8')) as { version: string }).version
  const version = suiteVersion(versionOf('craft'), versionOf('artist'))
  return {
    name: 'escapeplan-route-heads',
    // Not in the pre-render bundle (`vite build --ssr`, ESCSUITE-555), which emits no HTML.
    apply: (_config, env) => !env.isSsrBuild,
    transformIndexHtml(html, ctx) {
      return applyRouteHead(html, hubPathFor(ctx.originalUrl), version)
    },
    generateBundle: {
      // After Vite's own HTML plugin has emitted the finished index.html.
      order: 'post',
      handler(_options, bundle) {
        const index = bundle['index.html']
        if (index?.type !== 'asset') {
          this.error('escapeplan-route-heads: the build emitted no index.html')
        }
        const html = String(index.source)
        for (const path of ROUTE_PATHS) {
          if (path === '/') continue
          this.emitFile({ type: 'asset', fileName: routeHtmlFile(path), source: applyRouteHead(html, path, version) })
        }
        this.emitFile({ type: 'asset', fileName: NOT_FOUND_HTML_FILE, source: applyNotFoundHead(html) })
      },
    },
  }
}

/**
 * Writes `sitemap.xml` into the build (ESCSUITE-457) from `src/lib/sitemap.ts`,
 * so every page the router serves is listed. A hub page's `lastmod` comes from
 * the committed `src/lib/sitemap-lastmod.json` (ESCSUITE-490), not from git,
 * whose history a shallow clone cuts off.
 */
function sitemap(): Plugin {
  return {
    name: 'escapeplan-sitemap',
    apply: (_config, env) => env.command === 'build' && !env.isSsrBuild,
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'sitemap.xml', source: buildSitemapXml(sitemapEntries()) })
    },
  }
}

// https://vite.dev/config/
export default defineConfig({
  // The year the footer's pre-rendered copyright line names (ESCSUITE-555):
  // the client bundle and the pre-render bundle are built together, so both
  // render the same year, and `CopyrightYear` moves it on in the browser.
  define: {
    __BUILD_YEAR__: JSON.stringify(new Date().getFullYear()),
    // As in ESCAPECRAFT's and ESCAPEARTIST's configs: both fold to literals, so
    // `ANALYTICS_ENABLED` (`@escapesuite/shared/config`) is a constant and the
    // intranet build (`VITE_ANALYTICS=off`, ESCSUITE-608) drops the
    // `@vercel/analytics` runtime from the hub's bundle. Not in
    // `vitest.config.ts`, so the tests can still stub both.
    'import.meta.env.VITE_BUILD_MODE': JSON.stringify(process.env.VITE_BUILD_MODE || 'saas'),
    'import.meta.env.VITE_ANALYTICS': JSON.stringify(analyticsSwitch()),
  },
  plugins: [
    react(),
    // `virtual:user-docs`, the /docs pages (ESCSUITE-558). In both builds: the
    // pre-render bundle renders those pages too.
    userDocs(),
    routeHeads(),
    sitemap(),
    // Run with ANALYZE=true to generate bundle-stats.html
    process.env.ANALYZE === 'true' && visualizer({
      filename: 'bundle-stats.html',
      open: true,
      gzipSize: true,
    }),
  ].filter(Boolean),
  build: {
    // Every page but Home is a chunk of its own (ESCSUITE-673). One stylesheet
    // all the same, linked in every page's head, so no page is ever shown, or
    // hydrated, before its styles are there.
    cssCodeSplit: false,
    // `tools/prerender.mjs` reads each page's script from it, then deletes it.
    manifest: true,
  },
  // Pinned so the port never depends on start order (ESCSUITE-252): a taken port
  // fails loudly instead of sliding to the next one.
  server: { port: 5173, strictPort: true },
  preview: { port: 5173, strictPort: true },
})
