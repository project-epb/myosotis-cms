// Usage: bunx tsx scripts/wordpress/convert.ts <export.xml> <bundle.json> [--uploads=<wp-content/uploads dir>]
//
// WordPress WXR export → import bundle, uploaded with scripts/notion/upload.ts. The conversion itself is
// src/shared/wordpress/convert.ts, the same the admin's import tab runs in the browser.
import { readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { convertWxr } from '../../src/shared/wordpress/convert'

const args = process.argv.slice(2)
const [xmlPath, outPath] = args.filter(a => !a.startsWith('--'))
const uploadsArg = args.find(a => a.startsWith('--uploads='))?.slice('--uploads='.length)
if (!xmlPath || !outPath) {
  console.error('usage: convert.ts <export.xml> <bundle.json> [--uploads=<dir>]')
  process.exit(1)
}
const uploadsDir = uploadsArg ? resolve(uploadsArg) : null
const uploads = uploadsDir
  ? new Set(readdirSync(uploadsDir, { recursive: true, withFileTypes: true }).filter(e => e.isFile())
    .map(e => join(e.parentPath, e.name).slice(uploadsDir.length + 1).split('\\').join('/')))
  : null

const { pages, files, report } = convertWxr(readFileSync(xmlPath, 'utf8'), uploads)
writeFileSync(outPath, JSON.stringify({ pages, files: files.map(f => ({ ...f, path: join(uploadsDir!, f.path) })) }, null, 2))
console.log(JSON.stringify(report, null, 2))
