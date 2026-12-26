// One-off (spec: 2026-12-27-upload-refs): rename `file:<id>` to `upload:<id>` in everything stored, history and trash
// included, and note the files that stored bodies name as `/files/<id>`. Delete it once every instance is through.
//
//   bunx tsx scripts/upload-refs.ts dump  <dir>/before --remote   the tables it touches, as JSON; reads only
//   bunx tsx scripts/upload-refs.ts plan  <dir>/before            what would change, and <dir>/before/migrate.sql
//   bunx wrangler d1 execute DB --remote --yes --file <dir>/before/migrate.sql
//   bunx tsx scripts/upload-refs.ts dump  <dir>/after --remote
//   bunx tsx scripts/upload-refs.ts check <dir>/before <dir>/after
//
// Nothing may write to the instance between the first dump and the check: a save in between brings back a content this
// removes, and a page's room holds its own copy of the body. Everything after `dump <dir>` goes to wrangler as it is.
// The dumps hold every page of the instance: keep them private and delete them afterwards.
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { UPLOAD, fileIdsIn } from '../src/shared/file-ref'

type Row = Record<string, string | number | null>
/** Each table with its key. `setting` is narrowed: other keys may hold secrets, and only this one holds a reference. */
const TABLES: Record<string, { key: string[], where?: string }> = {
  content: { key: ['sha1'] }, slot: { key: ['rev_id', 'role'] }, revision: { key: ['id'] }, page: { key: ['id'] },
  file: { key: ['id'] }, file_ref: { key: ['content_sha1', 'file_id'] }, code_approval: { key: ['page_id'] },
  prop_value: { key: ['page_id', 'property_id'] }, page_text: { key: ['page_id'] }, page_fts: { key: ['page_id'] },
  workspace: { key: ['id'] }, log: { key: ['id'] }, setting: { key: ['key'], where: "key = 'icon'" }, meta: { key: ['key'] },
}
/** Columns, besides content.body, whose text may hold a reference. */
const TEXTS: [string, string[]][] = [
  ['page', ['title', 'icon']], ['prop_value', ['value_json', 'value_text']], ['page_text', ['text', 'excerpt']], ['page_fts', ['title', 'body']],
  ['workspace', ['icon', 'site']], ['setting', ['value']], ['revision', ['comment']], ['log', ['title', 'comment', 'detail']],
]
type Tables = Record<string, Row[]>

const ID = '[0-9A-HJKMNP-TV-Z]{26}'
// Not the end of a longer word (`profile:`). In JSON a line break before the reference is written `\n`, a letter.
const OLD = new RegExp(String.raw`(?:(?<![\w-])|(?<=(?<!\\)(?:\\\\)*\\[bfnrt]))file:(?=${ID}(?![0-9A-Za-z]))`, 'g')
const rename = (s: string) => s.replace(OLD, UPLOAD)
/** Wider than OLD on purpose: whatever is left has to be looked at. */
const LEFT = new RegExp(`file:${ID}`, 'i')
const sha1 = (s: string) => createHash('sha1').update(s).digest('hex')
const keyOf = (table: string, r: Row) => TABLES[table].key.map(k => r[k]).join(' ')

// ---- dump ----

const run = promisify(execFile)
async function query(sql: string, flags: string[]): Promise<Row[]> {
  const { stdout } = await run('bunx', ['wrangler', 'd1', 'execute', 'DB', '--json', '--command', sql, ...flags], { maxBuffer: 1 << 29 })
  return JSON.parse(stdout.slice(stdout.search(/^\[/m)))[0].results
}
async function dump(dir: string, flags: string[]) {
  mkdirSync(dir, { recursive: true })
  chmodSync(dir, 0o700)
  // One after another: local databases do not open twice at once.
  for (const [table, { key, where }] of Object.entries(TABLES)) {
    const rows: Row[] = [], size = table === 'content' ? 400 : 3000
    for (;;) {
      const got = await query(`select * from ${table} ${where ? `where ${where}` : ''} order by ${key.join(', ')} limit ${size} offset ${rows.length}`, flags)
      rows.push(...got)
      if (got.length < size) break
    }
    writeFileSync(join(dir, `${table}.json`), JSON.stringify(rows), { mode: 0o600 })
    console.log(table, rows.length)
  }
}
const load = (dir: string): Tables => Object.fromEntries(Object.keys(TABLES).map(t => [t, JSON.parse(readFileSync(join(dir, `${t}.json`), 'utf8'))]))

// ---- plan ----

/** The statements, and the tables as they should be once these have run. */
function plan(before: Tables) {
  const after: Tables = structuredClone(before), sql: string[] = [], counts: Record<string, number> = {}
  const q = (s: string) => `'${s.replace(/'/g, "''")}'`
  const count = (what: string, n = 1) => { counts[what] = (counts[what] ?? 0) + n }
  /** The rename in SQL. D1 takes statements up to 100 KB and bodies are longer, so the text is changed where it is. */
  const inSql = (col: string, old: string) => {
    if (old.replaceAll('file:0', `${UPLOAD}0`) !== rename(old)) throw new Error(`A plain replace of ${col} would change more, or less, than the references`)
    return `replace(${col}, 'file:0', '${UPLOAD}0')`
  }

  // Contents are named by their hash, so a changed one is a new row that everything pointing at the old one moves to.
  // It may exist already, or be what two old ones become.
  const moved = new Map<string, { sha: string, refs: number }>()
  const contents = new Map(before.content.map(c => [c.sha1 as string, c]))
  for (const c of before.content) {
    const old = c.sha1 as string, body = rename(c.body as string)
    if (body === c.body) continue
    const sha = sha1(body), refs = (body.length - (c.body as string).length) / (UPLOAD.length - 'file:'.length)
    moved.set(old, { sha, refs })
    if (contents.has(sha)) count('contents merged into one that exists')
    else contents.set(sha, { ...c, sha1: sha, body, size: body.length })
    contents.delete(old)
    count('contents'); count('references in contents', refs)
    sql.push(
      `INSERT OR IGNORE INTO content (sha1, size, body, created_at) SELECT '${sha}', ${body.length}, ${inSql('body', c.body as string)}, created_at FROM content WHERE sha1 = '${old}';`,
      `INSERT OR IGNORE INTO file_ref (content_sha1, file_id) SELECT '${sha}', file_id FROM file_ref WHERE content_sha1 = '${old}';`,
      `UPDATE page SET body_len = body_len + ${refs * (UPLOAD.length - 'file:'.length)} WHERE latest_rev_id IN (SELECT rev_id FROM slot WHERE content_sha1 = '${old}' AND role = 'main');`,
      `UPDATE slot SET content_sha1 = '${sha}' WHERE content_sha1 = '${old}';`,
      `UPDATE code_approval SET content_sha1 = '${sha}' WHERE content_sha1 = '${old}';`,
      `DELETE FROM file_ref WHERE content_sha1 = '${old}';`,
      `DELETE FROM content WHERE sha1 = '${old}';`,
    )
  }
  after.content = [...contents.values()]
  const to = (r: Row) => { const m = moved.get(r.content_sha1 as string); return m ? { ...r, content_sha1: m.sha } : r }
  const latest = new Map(before.slot.filter(s => s.role === 'main').map(s => [s.rev_id, s.content_sha1 as string]))
  after.page = after.page.map(p => { const m = moved.get(latest.get(p.latest_rev_id)!); return m ? { ...p, body_len: p.body_len as number + m.refs * (UPLOAD.length - 'file:'.length) } : p })
  after.slot = before.slot.map(to)
  after.code_approval = before.code_approval.map(to)
  const refs = new Map(before.file_ref.map(to).map(r => [keyOf('file_ref', r), r]))

  // Bodies stored before `/files/<id>` counted as a use: noted as a save would (core/pages.ts, indexFileRefs).
  const files = new Map(after.file.map(f => [f.id as string, f]))
  for (const sha of new Set(after.slot.filter(s => s.role === 'main').map(s => s.content_sha1 as string))) {
    for (const id of fileIdsIn(contents.get(sha)!.body as string)) {
      const file = files.get(id), r = { content_sha1: sha, file_id: id }
      if (!file || refs.has(keyOf('file_ref', r))) continue
      refs.set(keyOf('file_ref', r), r)
      count('uses noted')
      sql.push(`INSERT OR IGNORE INTO file_ref (content_sha1, file_id) VALUES ('${sha}', '${id}');`)
      if (file.orphan_since === null) continue
      file.orphan_since = null
      count('files no longer orphans')
      sql.push(`UPDATE file SET orphan_since = NULL WHERE id = '${id}';`)
    }
  }
  after.file_ref = [...refs.values()]

  for (const [table, cols] of TEXTS) for (const r of after[table]) for (const col of cols) {
    const old = r[col]
    if (typeof old !== 'string' || rename(old) === old) continue
    sql.push(`UPDATE ${table} SET ${col} = ${inSql(col, old)} WHERE ${TABLES[table].key.map(k => `${k} = ${q(String(r[k]))}`).join(' AND ')};`)
    r[col] = rename(old)
    count(`${table}.${col}`)
  }
  // Cached answers and ETags are keyed by the epoch (server/cache.ts).
  if (sql.length) {
    sql.push(`UPDATE meta SET value = value + 1 WHERE key = 'epoch';`)
    after.meta = after.meta.map(m => m.key === 'epoch' ? { ...m, value: m.value as number + 1 } : m)
  }
  return { sql, after, counts }
}

// ---- check ----

function check(before: Tables, now: Tables) {
  const problems: string[] = []
  const fail = (what: string, keys: string[]) => { if (keys.length) problems.push(`${what}: ${keys.length} (${keys.slice(0, 5).join('; ')}${keys.length > 5 ? '; …' : ''})`) }
  const bodies = (t: Tables) => new Map(t.content.map(c => [c.sha1 as string, c.body as string]))
  const was = bodies(before), is = bodies(now)

  // Every revision, role by role, straight from the two dumps.
  const slots = new Map(now.slot.map(s => [keyOf('slot', s), s.content_sha1 as string]))
  fail('revisions whose text is not the old one renamed', before.slot.filter(s => is.get(slots.get(keyOf('slot', s)) ?? '') !== rename(was.get(s.content_sha1 as string)!)).map(s => keyOf('slot', s)))
  fail('contents not named by their hash', now.content.filter(c => sha1(c.body as string) !== c.sha1).map(c => c.sha1 as string))
  fail('contents of the wrong size', now.content.filter(c => (c.body as string).length !== c.size).map(c => c.sha1 as string))
  for (const t of ['slot', 'code_approval', 'file_ref']) fail(`${t} rows without their content`, now[t].filter(r => !is.has(r.content_sha1 as string)).map(r => keyOf(t, r)))
  const main = new Map(now.slot.filter(s => s.role === 'main').map(s => [s.rev_id, is.get(s.content_sha1 as string) ?? '']))
  fail('pages with the wrong body length', now.page.filter(p => p.latest_rev_id && p.body_len !== Buffer.byteLength((main.get(p.latest_rev_id) ?? '').trim())).map(p => p.id as string))
  for (const [t, cols] of [['content', ['body']] as [string, string[]], ...TEXTS]) for (const col of cols) fail(`${t}.${col} still holding an old reference`, now[t].filter(r => LEFT.test(String(r[col] ?? ''))).map(r => keyOf(t, r)))

  // And every row of every table as planned, those nothing should have touched included.
  const { after } = plan(before)
  for (const t of Object.keys(TABLES)) {
    const line = (r: Row) => JSON.stringify(Object.entries(r).sort(([a], [b]) => a < b ? -1 : 1))
    const want = new Map(after[t].map(r => [keyOf(t, r), line(r)])), got = new Map(now[t].map(r => [keyOf(t, r), line(r)]))
    fail(`${t} rows missing`, [...want.keys()].filter(k => !got.has(k)))
    fail(`${t} rows too many`, [...got.keys()].filter(k => !want.has(k)))
    fail(`${t} rows not as planned`, [...want].filter(([k, v]) => got.has(k) && got.get(k) !== v).map(([k]) => k))
    console.log(`${t}: ${before[t].length} → ${now[t].length}`)
  }
  return problems
}

const [command, dir, ...rest] = process.argv.slice(2)
if (command === 'dump' && dir) await dump(dir, rest)
else if (command === 'plan' && dir) {
  const { sql, counts } = plan(load(dir))
  writeFileSync(join(dir, 'migrate.sql'), sql.join('\n') + '\n', { mode: 0o600 })
  console.log(counts, `\n${sql.length} statements, the longest ${Math.max(0, ...sql.map(s => Buffer.byteLength(s)))} bytes: ${join(dir, 'migrate.sql')}`)
} else if (command === 'check' && dir && rest[0]) {
  const problems = check(load(dir), load(rest[0]))
  console.log(problems.length ? `\nPROBLEMS\n${problems.join('\n')}` : '\nAll as planned; no old reference left.')
  if (problems.length) process.exitCode = 1
} else {
  console.error('usage: tsx scripts/upload-refs.ts dump <dir> (--remote | --local) | plan <dir> | check <before> <after>')
  process.exitCode = 1
}
