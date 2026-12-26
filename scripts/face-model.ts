// Packs an OpenCV LBP cascade (.xml) into the file src/client/face/detect.ts reads:
//   bun scripts/face-model.ts lbpcascade_animeface.xml src/client/face/lbpcascade_animeface.bin
// The file opens with the cascade's licence notice, which has to go wherever the data goes, and ends it with a NUL.
// Then little-endian 32-bit words: the number of stages; for each stage its number of rules and its threshold (float);
// for each rule its cell (x, y, w, h as bytes), the 256-bit set of patterns that count as left, and the left and
// right values (floats).
import { readFileSync, writeFileSync } from 'node:fs'

const [from, to] = process.argv.slice(2)
const xml = readFileSync(from, 'utf8')
const notice = /<!--([\s\S]*?)-->/.exec(xml)![1].trim()
const numbers = (s: string) => s.trim().split(/\s+/).map(Number)
const all = (s: string, tag: string) => [...s.matchAll(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`, 'g'))].map(m => m[1])
const cells = all(xml.slice(xml.indexOf('<features>')), 'rect').map(numbers)
const stages = xml.slice(xml.indexOf('<stages>'), xml.indexOf('</stages>')).split('<stageThreshold>').slice(1)

const words: { int?: number, float?: number }[] = [{ int: stages.length }]
for (const s of stages) {
  const nodes = all(s, 'internalNodes').map(numbers), leaves = all(s, 'leafValues').map(numbers)
  words.push({ int: nodes.length }, { float: parseFloat(s) })
  nodes.forEach(([, , cell, ...set], i) => {
    const [x, y, w, h] = cells[cell]
    words.push({ int: x | y << 8 | w << 16 | h << 24 }, ...set.map(int => ({ int })), ...leaves[i].map(float => ({ float })))
  })
}
const head = Buffer.from(`${notice}\n`), data = Buffer.alloc(words.length * 4)
words.forEach((w, i) => w.int === undefined ? data.writeFloatLE(w.float!, i * 4) : data.writeInt32LE(w.int, i * 4))
writeFileSync(to, Buffer.concat([head, Buffer.from([0]), data]))
console.log(`${stages.length} stages, ${head.length + 1 + data.length} bytes`)
