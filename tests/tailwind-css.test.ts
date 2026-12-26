import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { compile, Polyfills } from 'tailwindcss'
import { candidates, tailwindInput, tailwindOutput } from '../src/components/tailwind-css'

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8')
const themes = [read('node_modules/tailwindcss/theme.css'), read('src/shared/theme.css')]
const css = async (source: string, layered = true) =>
  tailwindOutput((await compile(tailwindInput(themes, read('src/shared/palette.css'), layered), { polyfills: Polyfills.None })).build(candidates(source)))

test('class names are found wherever a source writes them whole', () => {
  const found = candidates(`<p className="p-4 hover:p-2 before:content-['x'] w-[calc(100%-1rem)]" />
    cx('flex', { hidden: closed, "md:block": open }, ['m-1','m-2'], on?'gap-1':'gap-2', \`text-sm\${more} [&>p]:mt-0 \${on}\`)`)
  for (const name of ['p-4', 'hover:p-2', "before:content-['x']", 'w-[calc(100%-1rem)]', 'flex', 'hidden', 'md:block', 'm-1', 'm-2', 'gap-1', 'gap-2', 'text-sm', '[&>p]:mt-0'])
    expect(found).toContain(name)
})

// Anything else outside the scope would reach the admin's own elements.
test('only registrations and keyframes are outside the scope', async () => {
  for (const layered of [true, false]) {
    const out = await css('p-4 dark:hidden shadow-md translate-x-2 animate-spin bg-[var(--color-red-500)] space-y-2 backdrop:bg-black', layered)
    const top = out.replace(/\/\*[^]*?\*\//g, '').match(/^[^\s}].*(?= \{$)/gm)!.map(s => s.replace(/^(@property) .*/, '$1'))
    expect([...new Set(top)].sort()).toEqual(['@keyframes spin', '@layer myo-component', '@property', ...layered ? [] : ['@scope ([data-myo-component], [data-myo-preview], [data-myo-filled]) to ([data-myo-body])']].sort())
    expect(out).toMatch(/@layer myo-component \{\n@keyframes spin/)
    expect(out).toMatch(/:scope \{\s*--color-red-500/)
    expect(out).not.toContain(':root')
  }
})

test('theme colours fall back to our own values where a site has none', async () => {
  expect(await css('bg-surface text-ink/50')).toMatch(/background-color: var\(--myo-surface, light-dark\([^]*var\(--myo-ink, light-dark\(/)
})
