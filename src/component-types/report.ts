// Type errors in few words, for an agent that has just saved the components (spec: 2026-12-27-agent-type-check).
// One mistake is often reported dozens of times, and what is said here takes room from the agent's own work.

/** An error as TypeScript words it: each cause on a line of its own, indented further than what it explains. */
export interface Found { line: number, message: string, /** The source cannot be parsed there. */ syntax?: boolean }

const PER_PAGE = 8, PER_CALL = 20, LINES = 5, LENGTH = 300

const clip = (text: string, length: number) => {
  const chars = [...text]
  return chars.length > length ? chars.slice(0, length - 1).join('') + '…' : text
}

/** What is wrong and its innermost cause, which names the actual spot; what lies between only leads from one to the other. */
function essence(message: string): [string, string] {
  const [outer, ...causes] = message.split('\n')
  const depth = (line: string) => line.length - line.trimStart().length
  return [outer.trim(), causes.reduce((a, b) => depth(b) >= depth(a) ? b : a, '').trim()]
}

function entry(lines: number[], outer: string, inner: string) {
  const shown = lines.slice(0, LINES).join(', '), more = lines.length - LINES
  const where = `${lines.length > 1 ? 'lines' : 'line'} ${shown}${more > 0 ? ` and ${more} more` : ''}: `
  const room = LENGTH - where.length
  // The cause is the more useful of the two, so a long type in the first line must not push it out.
  const first = inner ? clip(outer, Math.max(room - inner.length - 1, Math.floor(room / 2))) : outer
  return where + clip(inner ? `${first} ${inner}` : first, room)
}

function merged(found: Found[]): string[] {
  const syntax = found.find(f => f.syntax)
  const same = new Map<string, { lines: Set<number>, outer: string, inner: string }>()
  // Past a syntax error the parser guesses, and everything else it says may be about code nobody wrote.
  for (const f of syntax ? [syntax] : [...found].sort((a, b) => a.line - b.line)) {
    const [outer, inner] = f.syntax ? [`syntax error: ${f.message}`, 'The rest is checked once this is fixed.'] : essence(f.message), key = `${outer}\n${inner}`
    const known = same.get(key)
    if (known) known.lines.add(f.line)
    else same.set(key, { lines: new Set([f.line]), outer, inner })
  }
  return [...same.values()].map(e => entry([...e.lines], e.outer, e.inner))
}

/** What to tell of each page saved in one call, in the order given. */
export function report(pages: Found[][]): string[][] {
  let room = PER_CALL
  return pages.map(found => {
    const all = merged(found), shown = all.slice(0, Math.min(PER_PAGE, room)), rest = all.length - shown.length
    room -= shown.length
    return rest ? [...shown, `${rest} more error${rest > 1 ? 's' : ''} not shown`] : shown
  })
}
