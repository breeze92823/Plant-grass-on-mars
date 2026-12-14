import { readFileSync } from 'node:fs'
import { defineConfig } from 'vite'

// Relative asset paths so the zipped dist/ runs from any Bloxity host path.
// es2022 for top-level await in main.js (Rapier's wasm init).
// Boxity "local" environment for a dev server run on its own (docs.bloxity.io): only when
// BOXITY_LOCAL=true, for people running Boxity's local platform. Never part of a build.
const LOCAL_ENV = { env: 'local', apiUrl: 'http://localhost:4000', playUrl: 'http://localhost:2567', portalUrl: 'http://localhost:3000', staticUrl: 'https://static.bloxity.io' }
const boxityLocal = {
  name: 'boxity-local-env',
  apply: 'serve',
  transformIndexHtml: () => [{ tag: 'script', children: `window.BLOXITY_ENV = ${JSON.stringify(LOCAL_ENV)}`, injectTo: 'head-prepend' }],
}

// The build GameAnalytics reports (config.js ANALYTICS.build): package version + commit (CI sets
// GITHUB_SHA), at most 32 characters.
const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8'))
const sha = (process.env.GITHUB_SHA || '').slice(0, 7)
const GAME_BUILD = `${pkg.version}${sha ? `-${sha}` : '-local'}`.slice(0, 32)

export default defineConfig({
  define: { __GAME_BUILD__: JSON.stringify(GAME_BUILD) },
  plugins: process.env.BOXITY_LOCAL === 'true' ? [boxityLocal] : [],
  base: './',
  build: { target: 'es2022', chunkSizeWarningLimit: 4000 }, // rapier3d-compat inlines its wasm
  optimizeDeps: { esbuildOptions: { target: 'es2022' } },
})
