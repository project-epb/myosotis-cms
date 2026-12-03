import { unzipSync } from 'fflate'

/** Export path → bytes. Paths use `/`, carry no leading `./`, and are NFC-normalised. */
export type ExportFiles = Map<string, Uint8Array>

export const normPath = (p: string) => p.replace(/\\/g, '/').replace(/^\.\//, '').normalize('NFC')

/** fflate reads names without the UTF-8 flag as latin1; Notion's names are UTF-8 either way. */
function fixName(name: string): string {
  if (!/[\u0080-ÿ]/.test(name) || /[^\u0000-ÿ]/.test(name)) return name
  try { return new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(name, c => c.charCodeAt(0))) } catch { return name }
}

/**
 * Unpack a Notion export. A large export arrives as a zip of zips (Part-1.zip, Part-2.zip, …): only when every
 * entry is a zip are they unpacked and merged. Otherwise an inner zip is an attachment and stays a file.
 */
export function readExportZip(bytes: Uint8Array): ExportFiles {
  const entries = Object.entries(unzipSync(bytes)).filter(([name]) => !name.endsWith('/') && !/(^|\/)(__MACOSX\/|\.DS_Store$)/.test(name))
  const out: ExportFiles = new Map()
  if (entries.length && entries.every(([name]) => name.toLowerCase().endsWith('.zip'))) {
    for (const [, data] of entries) for (const [k, v] of readExportZip(data)) out.set(k, v)
    return out
  }
  for (const [name, data] of entries) out.set(normPath(fixName(name)), data)
  return out
}
