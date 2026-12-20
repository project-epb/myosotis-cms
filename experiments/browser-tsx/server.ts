import { brotliCompressSync, constants } from 'node:zlib'
import { resolve } from 'node:path'

// Only fixed dependencies are bundled here. Editor input never reaches the server.
const dir = 'node_modules/@oxc-transform/binding-wasm32-wasi/'
const assets = new Map<string, { body: Uint8Array; type: string }>()
function add(path: string, bytes: Uint8Array, type = 'text/javascript') {
  const body = brotliCompressSync(bytes, { params: { [constants.BROTLI_PARAM_QUALITY]: 6 } })
  assets.set('/' + path, { body, type })
  console.log(path, bytes.length, body.length)
}
for (const [path, entry] of Object.entries({
  'runtime.js': 'runtime.js',
  'oxc.js': dir + 'transform.wasi-browser.js',
  '@oxc-transform/binding-wasm32-wasi/wasi-worker-browser.mjs': dir + 'wasi-worker-browser.mjs',
})) {
  const [bundle] = (
    await Bun.build({
      entrypoints: [resolve(entry)],
      target: 'browser',
      format: 'esm',
      minify: true,
      define: { 'process.env.NODE_ENV': '"production"' },
    })
  ).outputs
  add(path, new Uint8Array(await bundle.arrayBuffer()))
}
const wasm = 'transform.wasm32-wasi.wasm'
add(wasm, await Bun.file(dir + wasm).bytes(), 'application/wasm')
for (const file of [
  'index.html',
  'worker.js',
  'app.js',
  'style.css',
  'preview.html',
  'Page.tsx',
  'Card.tsx',
]) {
  const source = Bun.file(file)
  add(file, await source.bytes(), file.endsWith('.tsx') ? 'text/plain' : source.type)
}
const server = Bun.serve({
  hostname: '127.0.0.1',
  port: Number(process.env.PORT ?? 0),
  fetch(req) {
    const path = new URL(req.url).pathname
    const asset = assets.get(path === '/' ? '/index.html' : path)
    if (!asset) return new Response(null, { status: 404 })
    console.log(path, asset.body.length)
    return new Response(asset.body, {
      headers: {
        'Content-Type': asset.type + (asset.type.startsWith('text/') ? '; charset=utf-8' : ''),
        'Content-Encoding': 'br',
        'Cache-Control': 'no-store',
        'Cross-Origin-Opener-Policy': 'same-origin',
        'Cross-Origin-Embedder-Policy': 'require-corp',
      },
    })
  },
})
console.log(server.url.href)
