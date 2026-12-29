import { build, type Plugin as EsbuildPlugin } from 'esbuild'
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { defineConfig, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { cloudflare } from '@cloudflare/vite-plugin'
import { fileURLToPath } from 'node:url'
import { execSync } from 'node:child_process'
import { STYLE_PACKAGES, drawingsOf, emojiData, emojiMessages, everyEmoji, iconOf } from './src/client/ui/icons/build.ts'
import type { IconVariant } from './src/client/ui/icons/icons.ts'
import { ICON_GROUPS } from './src/client/ui/icons/list.ts'
import { emojiCode, emojiUrl, type EmojiStyle } from './src/shared/emoji-style.ts'

/**
 * One id for the page and the Worker built together (see src/shared/build.ts). Workers Builds names the
 * commit; a local build asks git; the dev server is 'dev' and never compared.
 */
function buildVersion(command: 'build' | 'serve') {
  if (command === 'serve') return 'dev'
  if (process.env.WORKERS_CI_COMMIT_SHA) return process.env.WORKERS_CI_COMMIT_SHA
  try { return execSync('git rev-parse HEAD', { encoding: 'utf8' }).trim() } catch { return 'dev' }
}

/** For esbuild, as in Vite: a file's text. */
const raw: EsbuildPlugin = {
  name: 'myo-raw',
  setup(b) {
    b.onResolve({ filter: /\?raw$/ }, async a => ({ path: (await b.resolve(a.path.slice(0, -'?raw'.length), { resolveDir: a.resolveDir, kind: 'import-statement' })).path, namespace: 'myo-raw' }))
    b.onLoad({ filter: /.*/, namespace: 'myo-raw' }, async a => ({ contents: await readFile(a.path, 'utf8'), loader: 'text' }))
  },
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

/** Type errors for agents (docs/deployment.md): needs a paid plan, so a build has them only when asked. */
const AGENT_TYPE_CHECK = process.env.AGENT_TYPE_CHECK === '1'

/**
 * The type checker the server loads as a Worker of its own (src/component-types/checker.ts), in public/myo-type-check/.
 * Built when Vite starts, like the component runtime.
 */
function typeChecker(): Plugin {
  const OUT = 'public/myo-type-check'
  const libraries: EsbuildPlugin = {
    name: 'myo-type-libraries',
    setup(b) {
      b.onResolve({ filter: /^virtual:myo-type-libraries$/ }, a => ({ path: a.path, namespace: 'myo-type-libraries' }))
      b.onLoad({ filter: /.*/, namespace: 'myo-type-libraries' }, async () => {
        const { default: ts } = await import('typescript-6')
        const lib = 'node_modules/typescript-6/lib/'
        // The same files as in src/client/component-types.worker.ts.
        const files = [
          ...(await readdir(lib)).filter(f => /^lib\.(es|dom|decorators).*\.d\.ts$/.test(f) && !f.endsWith('.full.d.ts')).map(f => [`/lib/${f}`, lib + f]),
          ...['@types/react/index', '@types/react/global', '@types/react/jsx-runtime', '@types/react-dom/index', '@types/react-dom/client', 'csstype/index'].map(f => [`/node_modules/${f}.d.ts`, `node_modules/${f}.d.ts`]),
        ]
        const printer = ts.createPrinter({ removeComments: true })
        // Without comments: nothing shows them here, and they are a fifth of the memory it takes. A file's references go
        // with them and are what loads the other files.
        const bare = (path: string, text: string) => [...text.matchAll(/^\/\/\/ *<reference .*$/gm)].map(m => m[0] + '\n').join('')
          + printer.printFile(ts.createSourceFile(path, text, ts.ScriptTarget.ESNext))
        const all = await Promise.all(files.map(async ([path, file]) => [path, bare(path, await readFile(file, 'utf8'))]))
        return { contents: `export const libraries = ${JSON.stringify(Object.fromEntries(all))}`, loader: 'js' }
      })
      // TypeScript asks for these only in Node.
      b.onResolve({ filter: /^(fs|path|os|inspector|perf_hooks|crypto|source-map-support)$/ }, a => ({ path: a.path, namespace: 'myo-none' }))
      b.onLoad({ filter: /.*/, namespace: 'myo-none' }, () => ({ contents: 'module.exports = {}' }))
    },
  }
  return {
    name: 'myo-type-checker',
    async configResolved() {
      // public/ is copied into every build, so one left there by an earlier build would go along.
      await rm(OUT, { recursive: true, force: true })
      if (!AGENT_TYPE_CHECK) return
      await build({
        entryPoints: ['src/component-types/checker.ts'], outdir: OUT,
        bundle: true, format: 'esm', minify: true, platform: 'browser', target: 'esnext', charset: 'utf8',
        // With a `process`, TypeScript takes the Worker for Node and calls what is not there.
        define: { process: 'undefined' }, plugins: [raw, libraries], logLevel: 'error',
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

/**
 * One file for each emoji a style draws (src/shared/emoji-style.ts), in public/myo-emoji/<style>/. There are thousands, so
 * they are written again only when what CREDITS.txt says has changed; it is written last.
 */
async function writeDrawings(style: EmojiStyle, name: string, all: string[]) {
  const dir = `public/myo-emoji/${style}`, from = `node_modules/${name}`
  const emoji = all.filter(e => emojiUrl(style, e))
  const read = async (file: string) => JSON.parse(await readFile(`${from}/${file}.json`, 'utf8'))
  const info = await read('info'), { version } = await read('package')
  const credits = `${info.name}, by ${info.author.name} and contributors: ${info.author.url}\nLicense: ${info.license.title}, ${info.license.url}\n`
    + `Converted by Iconify (${name} ${version}), and written here unchanged, ${emoji.length} drawings, one file for each emoji.\n`
  if (await readFile(`${dir}/CREDITS.txt`, 'utf8').catch(() => '') === credits) return
  await rm(dir, { recursive: true, force: true })
  await mkdir(dir, { recursive: true })
  const find = drawingsOf(await read('chars'), await read('icons'))
  await Promise.all(emoji.map(e => {
    const svg = find(e)
    if (!svg) throw new Error(`${name} has no drawing of ${e}: run \`bun scripts/emoji-drawn.ts\``)
    return writeFile(`${dir}/${emojiCode(e)}.svg`, svg)
  }))
  await writeFile(`${dir}/CREDITS.txt`, credits)
}

/**
 * What the icon picker chooses from: the icons of src/client/ui/icons/list.ts with their drawings, as a module, and the
 * emoji, as the files frimousse fetches, in public/myo-emoji/.
 */
function iconPicker(): Plugin {
  const NAME = 'virtual:myo-icons'
  return {
    name: 'myo-icon-picker',
    async configResolved() {
      const read = async (file: string) => JSON.parse(await readFile(`node_modules/emojibase-data/${file}.json`, 'utf8'))
      const zh = await read('zh/data')
      await mkdir('public/myo-emoji/zh', { recursive: true })
      await writeFile('public/myo-emoji/zh/data.json', JSON.stringify(emojiData(zh, await read('en/compact'))))
      await writeFile('public/myo-emoji/zh/messages.json', JSON.stringify(emojiMessages(await read('zh/messages'))))
      for (const [style, name] of Object.entries(STYLE_PACKAGES)) await writeDrawings(style as EmojiStyle, name, everyEmoji(zh))
    },
    resolveId: id => id === NAME ? '\0' + NAME : undefined,
    async load(id) {
      if (id !== '\0' + NAME) return
      const { icons: all } = await import('@phosphor-icons/core')
      const tags = new Map<string, readonly string[]>(all.map(i => [i.name, i.tags]))
      const drawing = (name: string, variant: IconVariant) => readFile(`node_modules/@phosphor-icons/core/assets/${variant}/${name}${variant === 'regular' ? '' : `-${variant}`}.svg`, 'utf8')
      const groups = await Promise.all(ICON_GROUPS.map(async ([label, icons]) => ({
        label,
        icons: await Promise.all(Object.entries(icons).map(async ([name, words]) => iconOf(name, words, tags.get(name)!, {
          regular: await drawing(name, 'regular'), fill: await drawing(name, 'fill'), duotone: await drawing(name, 'duotone'),
        }))),
      })))
      return `export default ${JSON.stringify(groups)}`
    },
  }
}

export default defineConfig(({ command }) => ({
  define: {
    'import.meta.env.BUILD_VERSION': JSON.stringify(buildVersion(command)),
    'import.meta.env.BUILD_TIME': JSON.stringify(command === 'serve' ? 0 : Date.now()),
  },
  plugins: [componentRuntime(), typeChecker(), siteScript(), iconPicker(), react(), tailwindcss(), cloudflare(AGENT_TYPE_CHECK ? { config: { worker_loaders: [{ binding: 'LOADER' }] } } : {})],
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  // The first versions with light-dark(). For older ones the build rewrites it into variables settled at :root, and a
  // canvas with a fixed theme would keep the reader's colours.
  build: { cssTarget: ['chrome123', 'edge123', 'firefox120', 'safari17.5'] },
  // Found only once a component's source is opened, which would then reload the page.
  optimizeDeps: { include: ['typescript-6'] },
  server: { port: 5188 },
}))
