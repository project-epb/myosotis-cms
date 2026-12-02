import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { cloudflare } from '@cloudflare/vite-plugin'
import { fileURLToPath } from 'node:url'
import { execSync } from 'node:child_process'

/**
 * One id for the page and the Worker built together (see src/shared/build.ts). Workers Builds names the
 * commit; a local build asks git; the dev server is 'dev' and never compared.
 */
function buildVersion(command: 'build' | 'serve') {
  if (command === 'serve') return 'dev'
  if (process.env.WORKERS_CI_COMMIT_SHA) return process.env.WORKERS_CI_COMMIT_SHA
  try { return execSync('git rev-parse HEAD', { encoding: 'utf8' }).trim() } catch { return 'dev' }
}

export default defineConfig(({ command }) => ({
  define: { 'import.meta.env.BUILD_VERSION': JSON.stringify(buildVersion(command)) },
  plugins: [react(), tailwindcss(), cloudflare()],
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  server: { port: 5188 },
}))
