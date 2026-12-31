import { expect, test } from 'bun:test'
import { backTo, loginPath } from '@/client/signInPath'

const origin = 'https://cms.example'
const back = (to: string) => backTo({ origin, search: `?to=${encodeURIComponent(to)}` })
const at = (href: string) => new URL(href, origin)

test('signing in comes back to the same address, with its query and hash', () => {
  for (const here of ['/p/01ABC?mode=split', '/p/01ABC?mode=split&peek=01DEF#小标题', '/settings/me/account']) {
    const { pathname, search, hash } = at(here)
    expect(backTo(at(loginPath({ pathname, search, hash })))).toBe(pathname + search + hash)
  }
  expect(backTo(at(loginPath(at('/login?to=%2Fp%2F01ABC'))))).toBe('/')
})

test('an address outside this site is not followed', () => {
  for (const to of ['https://evil.example', '//evil.example', '/\\evil.example', '/\t/evil.example', '/.//evil.example', '/x/..//evil.example', '/\t/[', 'javascript:alert(1)', '/login?to=/login'])
    expect(back(to)).toBe('/')
})
