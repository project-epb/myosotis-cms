// Usage: bunx tsx scripts/notion/convert-html.ts <export folder or .zip> <out.json>
//
// Convert a Notion "Export → HTML" into an import bundle for upload.ts (the same conversion the admin runs in
// the browser, src/shared/notion/html.ts). The files the bundle uses are copied next to it, into <out>.files/,
// so upload.ts reads them from disk like the crawler's (paths in the export may be NFD on macOS, keys are NFC).
import { mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { convertNotionHtml } from '../../src/shared/notion/html'
import { normPath, readExportZip, type ExportFiles } from '../../src/shared/notion/zip'

const [input, outPath] = process.argv.slice(2)
if (!input || !outPath) { console.error('usage: convert-html.ts <export folder or .zip> <out.json>'); process.exit(1) }

const files: ExportFiles = new Map()
const isZip = statSync(input).isFile()
if (isZip) {
  for (const [k, v] of readExportZip(readFileSync(input))) files.set(k, v)
} else {
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const full = join(dir, name)
      if (statSync(full).isDirectory()) walk(full)
      else if (name !== '.DS_Store') files.set(normPath(relative(input, full)), readFileSync(full))
    }
  }
  walk(input)
}

const { pages, files: used, report } = convertNotionHtml(files)
const filesDir = resolve(outPath + '.files')
mkdirSync(filesDir, { recursive: true })
const bundleFiles = used.map(f => {
  const path = join(filesDir, f.key)
  writeFileSync(path, files.get(f.path)!)
  return { key: f.key, path, name: f.name, mime: f.mime }
})
writeFileSync(outPath, JSON.stringify({ pages, files: bundleFiles }))
console.log(JSON.stringify(report, null, 1))
