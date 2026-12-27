// Fails `bun run typecheck` when a declaration here no longer matches what components really get. Types only.
import type * as Context from '../../components/myo-context'
import type * as Query from '../../components/query'
import type * as ContextDeclared from './context'
import type * as QueryDeclared from './query'

/** Assignable both ways, with the same members: assignability alone lets an optional one go missing. */
type Same<A, B> = [A] extends [B] ? [B] extends [A] ? [keyof A] extends [keyof B] ? [keyof B] extends [keyof A] ? true : false : false : false : false
/** Compared by parameters and result: methods as such accept narrower parameters. */
type SameCall<A, B> = A extends (...a: infer P) => infer R ? B extends (...a: infer Q) => infer S ? [Same<P, Q>, Same<R, S>] extends [true, true] ? true : false : false : false
type Overloads<F> = F extends { (...a: infer A): infer R, (...a: infer B): infer S } ? [A, R, B, S] : never
type UsePage = Overloads<typeof Context.usePage>

/** Public in the class for the runtime's own use, and not for authors. */
type Internal = 'collection' | 'spec' | 'key' | 'fetch'
type Methods = Exclude<keyof Query.Query, Internal>
type Arguments<Q> = { [K in Methods & keyof Q]: Q[K] extends (...a: infer P) => unknown ? P : never }

type Check<T extends true[]> = T
export type Checks = Check<[
  Same<keyof typeof Context, keyof typeof ContextDeclared>,
  Same<typeof Context.site, typeof ContextDeclared.site>,
  SameCall<typeof Context.useViewingPage, typeof ContextDeclared.useViewingPage>,
  Same<UsePage[0][0] | UsePage[2][0], Parameters<typeof ContextDeclared.usePage>[0]>,
  Same<UsePage[1], ReturnType<typeof ContextDeclared.usePage<string>>>,
  Same<UsePage[3], ReturnType<typeof ContextDeclared.usePage<string[]>>>,
  Same<ReturnType<typeof Context.useViewingPage>, ContextDeclared.Page>,
  SameCall<typeof Context.href, typeof ContextDeclared.href>,

  Same<Exclude<keyof typeof Query, 'Query'>, keyof typeof QueryDeclared>,
  Same<Methods, keyof QueryDeclared.Query>,
  // `then` is generic and comes from PromiseLike on both sides.
  Same<Omit<Arguments<Query.Query>, 'then'>, Omit<Arguments<QueryDeclared.Query>, 'then'>>,
  Query.Query extends QueryDeclared.Query ? true : false,
  Same<Awaited<Query.Query>, Awaited<QueryDeclared.Query>>,
  Same<Query.Row, QueryDeclared.Row>,
  Same<Parameters<typeof Query.query>, Parameters<typeof QueryDeclared.query>>,
  Same<ReturnType<typeof Query.useQuery>, ReturnType<typeof QueryDeclared.useQuery>>,
]>
