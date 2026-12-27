import { build, type Plugin as EsbuildPlugin } from 'esbuild'
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { defineConfig, type Plugin } from 'vite'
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

/**
 * The component runtime and what components import (src/components/runtime.tsx), as plain ES modules in
 * public/myo-components/, sharing one React. Built when Vite starts: restart the dev server after editing them.
 * The admin app bundles its own React; components never use that one.
 */
function componentRuntime(): Plugin {
  const require = createRequire(import.meta.url)
  // React ships CommonJS; an ES module must name each export. Re-export them by name from the one bundled copy.
  const SHIMS: Record<string, string> = { 'react': 'react', 'jsx-runtime': 'react/jsx-runtime', 'react-dom': 'react-dom', 'react-dom-client': 'react-dom/client' }
  const shims: EsbuildPlugin = {
    name: 'myo-shims',
    setup(b) {
      b.onResolve({ filter: /^myo-shim:/ }, a => ({ path: a.path.slice('myo-shim:'.length), namespace: 'myo-shim' }))
      b.onLoad({ filter: /.*/, namespace: 'myo-shim' }, a => {
        const names = Object.keys(require(a.path)).filter(k => /^[A-Za-z_$][\w$]*$/.test(k) && k !== 'default')
        return { contents: `import * as M from ${JSON.stringify(a.path)}\nexport default M.default ?? M\nexport const { ${names.join(', ')} } = M\n`, resolveDir: process.cwd(), loader: 'js' }
      })
    },
  }
  // As in Vite: a file's text.
  const raw: EsbuildPlugin = {
    name: 'myo-raw',
    setup(b) {
      b.onResolve({ filter: /\?raw$/ }, async a => ({ path: (await b.resolve(a.path.slice(0, -'?raw'.length), { resolveDir: a.resolveDir, kind: 'import-statement' })).path, namespace: 'myo-raw' }))
      b.onLoad({ filter: /.*/, namespace: 'myo-raw' }, async a => ({ contents: await readFile(a.path, 'utf8'), loader: 'text' }))
    },
  }
  return {
    name: 'myo-component-runtime',
    async configResolved() {
      await build({
        entryPoints: {
          ...Object.fromEntries(Object.entries(SHIMS).map(([out, mod]) => [out, 'myo-shim:' + mod])),
          'runtime': 'src/components/runtime.tsx',
          'context': 'src/components/myo-context.ts',
          'query': 'src/components/query.ts',
        },
        outdir: 'public/myo-components', entryNames: '[name]', chunkNames: 'chunks/[name]-[hash]',
        bundle: true, splitting: true, format: 'esm', minify: true, platform: 'browser', jsx: 'automatic',
        define: { 'process.env.NODE_ENV': '"production"' }, plugins: [shims, raw], logLevel: 'warning',
      })
    },
  }
}

/** The public site's script (src/site/page.ts) as text, for the Worker to write into its pages. */
function siteScript(): Plugin {
  const NAME = 'virtual:myo-site-script'
  return {
    name: 'myo-site-script',
    resolveId: id => id === NAME ? '\0' + NAME : undefined,
    async load(id) {
      if (id !== '\0' + NAME) return
      const out = await build({ entryPoints: ['src/site/page.ts'], bundle: true, write: false, format: 'esm', minify: true, platform: 'browser', target: 'es2022', charset: 'utf8', metafile: true, logLevel: 'warning' })
      for (const file of Object.keys(out.metafile.inputs)) this.addWatchFile(resolve(file))
      // It goes inside a <script>.
      return `export default ${JSON.stringify(out.outputFiles[0].text.replace(/<\/script/gi, '<\\/script'))}`
    },
  }
}

export default defineConfig(({ command }) => ({
  define: {
    'import.meta.env.BUILD_VERSION': JSON.stringify(buildVersion(command)),
    'import.meta.env.BUILD_TIME': JSON.stringify(command === 'serve' ? 0 : Date.now()),
  },
  plugins: [componentRuntime(), siteScript(), react(), tailwindcss(), cloudflare()],
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  // The first versions with light-dark(). For older ones the build rewrites it into variables settled at :root, and a
  // canvas with a fixed theme would keep the reader's colours.
  build: { cssTarget: ['chrome123', 'edge123', 'firefox120', 'safari17.5'] },
  // Found only once a component's source is opened, which would then reload the page.
  optimizeDeps: { include: ['typescript-6'] },
  server: { port: 5188 },
}))
