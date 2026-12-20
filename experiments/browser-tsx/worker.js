const options = { lang: 'tsx', jsx: { runtime: 'automatic' } }
const db = new Promise((resolve, reject) => {
  const req = indexedDB.open('myo-tsx-lab', 1)
  req.onupgradeneeded = () => req.result.createObjectStore('esm')
  req.onsuccess = () => resolve(req.result)
  req.onerror = () => reject(req.error)
})
async function cache(key, value) {
  const store = (await db)
    .transaction('esm', value === undefined ? 'readonly' : 'readwrite')
    .objectStore('esm')
  const req = value === undefined ? store.get(key) : store.put(value, key)
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}
self.onmessage = async ({ data }) => {
  const modules = {}
  let hits = 0
  try {
    for (const [file, source] of Object.entries(data)) {
      const input = JSON.stringify(['oxc@0.163.0', options, file, source])
      const key = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input))
      let code = await cache(key)
      if (code === undefined) {
        const { transformSync } = await import('./oxc.js')
        const result = transformSync(file, source, options)
        if (result.errors.length)
          throw Error(file + ' · ' + result.errors.map((e) => e.message).join('\n'))
        code = result.code
        await cache(key, code)
      } else hits++
      modules[file] = code
    }
    const bytes = performance.getEntriesByType('resource').reduce((sum, r) => sum + r.encodedBodySize, 0)
    postMessage({ modules, hits, bytes })
  } catch (e) {
    postMessage({ error: String(e) })
  }
}
