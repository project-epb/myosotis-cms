import { afterAll } from 'bun:test'

/**
 * Puts stand-ins on the global object until the calling file's tests are over. Call it at the top of a test file.
 * All test files run in one process: a stand-in left behind is what the next file finds, and `typeof document` then says browser.
 */
export function stubGlobals(stubs: Record<string, unknown>) {
  const before = Object.keys(stubs).map(k => [k, Object.getOwnPropertyDescriptor(globalThis, k)] as const)
  Object.assign(globalThis, stubs)
  afterAll(() => {
    for (const [k, was] of before) {
      if (was) Object.defineProperty(globalThis, k, was)
      else delete (globalThis as Record<string, unknown>)[k]
    }
  })
}
