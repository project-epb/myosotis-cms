// Reads the rows of a mysqldump file without a MySQL server: CREATE TABLE gives the column names, INSERT INTO
// statements (plain or --complete-insert, one or many tuples each) give the rows. Values come back as strings,
// numbers or null; nothing else of the dump (indexes, charsets, triggers) is interpreted.

export type SqlValue = string | number | null
export type Row = Record<string, SqlValue>

const ESC: Record<string, string> = { '0': '\0', b: '\b', n: '\n', r: '\r', t: '\t', Z: '\x1a' }

/** Every table of the dump that has rows, by name. */
export function readDump(sql: string): Map<string, Row[]> {
  const columns = new Map<string, string[]>()
  const tables = new Map<string, Row[]>()
  const createRe = /CREATE TABLE `([^`]+)` \(\n([\s\S]*?)\n\)[^;]*;/g
  for (const m of sql.matchAll(createRe)) {
    columns.set(m[1], [...m[2].matchAll(/^\s+`([^`]+)`/gm)].map(c => c[1]))
  }
  const insertRe = /INSERT INTO `([^`]+)`\s*(?:\(([^)]*)\))?\s*VALUES\s*/g
  let m: RegExpExecArray | null
  while ((m = insertRe.exec(sql))) {
    const table = m[1]
    const cols = m[2] ? [...m[2].matchAll(/`([^`]+)`/g)].map(c => c[1]) : columns.get(table)
    if (!cols) throw new Error(`no columns known for table ${table}`)
    const rows = tables.get(table) ?? []
    tables.set(table, rows)
    let i = insertRe.lastIndex
    // Tuples until the statement's semicolon.
    for (;;) {
      while (/\s|,/.test(sql[i])) i++
      if (sql[i] === ';') { i++; break }
      if (sql[i] !== '(') throw new Error(`unexpected ${JSON.stringify(sql.slice(i, i + 20))} in INSERT INTO ${table}`)
      i++
      const values: SqlValue[] = []
      for (;;) {
        while (sql[i] === ' ' || sql[i] === '\n') i++
        if (sql[i] === "'") {
          let s = ''
          i++
          for (;;) {
            const c = sql[i]
            if (c === '\\') { const n = sql[i + 1]; s += ESC[n] ?? n; i += 2 }
            else if (c === "'" && sql[i + 1] === "'") { s += "'"; i += 2 }
            else if (c === "'") { i++; break }
            else if (c === undefined) throw new Error(`unterminated string in ${table}`)
            else { s += c; i++ }
          }
          values.push(s)
        } else {
          const start = i
          while (sql[i] !== ',' && sql[i] !== ')') i++
          const raw = sql.slice(start, i).trim()
          values.push(raw === 'NULL' ? null : /^-?\d+(\.\d+)?$/.test(raw) ? Number(raw) : raw)
        }
        while (sql[i] === ' ') i++
        if (sql[i] === ',') { i++; continue }
        if (sql[i] === ')') { i++; break }
        throw new Error(`unexpected ${JSON.stringify(sql.slice(i, i + 20))} in a row of ${table}`)
      }
      if (values.length !== cols.length) throw new Error(`${table}: row has ${values.length} values for ${cols.length} columns`)
      rows.push(Object.fromEntries(cols.map((c, k) => [c, values[k]])))
    }
    insertRe.lastIndex = i
  }
  return tables
}
