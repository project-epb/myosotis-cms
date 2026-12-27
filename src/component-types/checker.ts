import { libraries } from 'virtual:myo-type-libraries'
import { MAX_PAGES } from '../shared/model'
import { TypeEnvironment } from './environment'
import type { PageAnswer } from './pages'
import { report, type Found } from './report'

// The type environment as a Worker of its own, which the server loads when an agent saves components
// (server/core/type-check.ts). Bundled by vite.config.ts into public/myo-type-check/, with everything it needs inside:
// it has no network. Nothing may run at the top level but definitions: no random numbers, no I/O.

/** Components of one workspace, and the pages they lead to, both by page id. */
export interface CheckGroup { components: Record<string, string>, pages: Record<string, PageAnswer> }

let group: CheckGroup
/** Kept between requests: with the libraries parsed, a check takes a tenth of the first one. */
let environment: TypeEnvironment | undefined

// Only awaits what is at hand, so no other request gets in between and finds `group` and `environment` changed.
async function check(id: string, source: string): Promise<Found[]> {
  environment ??= new TypeEnvironment({
    libraries: new Map(Object.entries(libraries)), pageId: id,
    read: async page => group.pages[page] ?? (Object.hasOwn(group.components, page) ? { source: group.components[page], declaration: false } : null),
    tooManyPages: `A component may import at most ${MAX_PAGES} different pages, counting those its imports import. It does not run.`,
  })
  environment.open(id)
  environment.update(source)
  await environment.settled()
  return environment.problems().map(p => ({ line: source.slice(0, p.from).split('\n').length, message: p.message, syntax: p.syntax }))
}

export default {
  async fetch(request: Request) {
    const groups = await request.json<CheckGroup[]>()
    const ids: string[] = [], found: Found[][] = []
    try {
      for (group of groups) for (const [id, source] of Object.entries(group.components)) { ids.push(id); found.push(await check(id, source)) }
    } catch (e) {
      // TypeScript may have stopped halfway through an update.
      environment = undefined
      throw e
    }
    const told = report(found)
    return Response.json(Object.fromEntries(ids.map((id, i) => [id, told[i]])))
  },
}
